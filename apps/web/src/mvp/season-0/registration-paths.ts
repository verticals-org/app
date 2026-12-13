export const registrationPage = "/season-0";
export const registrationPath = "/v1/season-0/registration";
export const registrationCallbackPath = `${registrationPath}/x/callback`;
export const registrationHost = "app.verticals.trade";
export const registrationOrigin = `https://${registrationHost}`;
// The main app's other host. Its rules page reads the canonical status across origins.
export const mvpHost = "mvp.verticals.trade";
export const mvpOrigin = `https://${mvpHost}`;

export const registrationPrivacyHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

export function isXAuthorization(url: URL) {
  return (
    url.origin === "https://x.com" &&
    url.pathname === "/i/oauth2/authorize" &&
    !url.username &&
    !url.password &&
    !url.hash
  );
}

export function isLoopbackHost(host: string | null) {
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host ?? "");
}
