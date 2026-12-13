import { type NextRequest, NextResponse } from "next/server";

import { ENV } from "@/env";
import { isGeoBlocked } from "@/lib/geo-block";
import {
  isLoopbackHost,
  registrationPage,
  registrationPath,
} from "@/mvp/season-0/registration-paths";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === registrationPath || pathname.startsWith(`${registrationPath}/`)) {
    return;
  }
  const geoBlocked = isGeoBlocked(request.headers);
  if (geoBlocked && pathname !== registrationPage) {
    return NextResponse.rewrite(new URL("/unavailable", request.url));
  }
  if (
    process.env.NODE_ENV === "development" &&
    !geoBlocked &&
    ENV.SEASON_0_PREVIEW &&
    pathname === registrationPage &&
    isLoopbackHost(request.headers.get("host"))
  ) {
    const preview = request.nextUrl.clone();
    preview.pathname = "/season-0-preview";
    return NextResponse.rewrite(preview);
  }
}

export const config = {
  // Assets stay reachable for the unavailable page and link previews.
  matcher: ["/((?!_next/|unavailable|.*\\..*).*)"],
};
