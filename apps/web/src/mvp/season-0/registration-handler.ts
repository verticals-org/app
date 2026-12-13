import { ENV } from "../../env.ts";
import { isGeoBlocked } from "../../lib/geo-block.ts";
import { forwardRegistration, registrationUpstream } from "./forward-registration.ts";
import { registrationHost } from "./registration-paths.ts";

// Signup is on only when it is enabled and both the API origin and its token are set.
export function configuredRegistrationUpstream() {
  return registrationUpstream(
    ENV.SEASON_0_REGISTRATION_ENABLED,
    ENV.SEASON_0_REGISTRATION_UPSTREAM,
    ENV.SEASON_0_REGISTRATION_TOKEN,
  );
}

export function registrationHandler(request: Request) {
  return forwardRegistration(
    request,
    configuredRegistrationUpstream(),
    isGeoBlocked(request.headers),
  );
}

// The page exists only on app.verticals.trade with signup configured. Elsewhere it is a 404,
// whatever the visitor's country. The geo block applies after that.
export function registrationPageAccess(headers: Headers) {
  if (headers.get("host") !== registrationHost || !configuredRegistrationUpstream()) {
    return "not_found";
  }
  return isGeoBlocked(headers) ? "unavailable" : "open";
}
