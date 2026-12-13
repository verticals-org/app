import { ENV } from "../env.ts";

// Vercel sets x-vercel-ip-country from the visitor's IP. Local dev has no such header.
export function isGeoBlocked(headers: Headers) {
  return ENV.GEO_BLOCK && headers.get("x-vercel-ip-country") === "US";
}
