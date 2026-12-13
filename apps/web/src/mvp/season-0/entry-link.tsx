"use client";

import { useEffect, useState } from "react";

import { createHttpRegistration } from "./http.ts";
import type { SeasonRegistration } from "./registration.ts";
import { mvpHost, registrationOrigin, registrationPage } from "./registration-paths.ts";

type StatusReader = Pick<SeasonRegistration, "status">;

// The status route lives on app.verticals.trade. On mvp.verticals.trade the same-origin route is a
// 404, so the rules page reads the canonical one there. It needs only the window, so it never sends
// credentials. Other hosts read their own route, which answers 404 and keeps the link off.
export function signupStatus(
  host: string,
  request: typeof fetch = (...args) => fetch(...args),
): StatusReader {
  const origin = host === mvpHost ? registrationOrigin : "";
  return createHttpRegistration((url, init) =>
    request(origin + String(url), { ...init, credentials: "omit" }),
  );
}

const refreshMs = 60_000;

// Signup counts as open only when the registration API says so. While the status is loading,
// missing, paused or not yet open, the rules page offers no signup link. An open tab reads the
// status again every minute, at the returned closesAt and whenever the tab is shown again.
export function useSignupOpen(reader?: StatusReader) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const registration = reader ?? signupStatus(window.location.host);
    let stopped = false;
    let latest = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function read() {
      clearTimeout(timer);
      const request = ++latest;
      let next = false;
      let closesAt: number | undefined;
      try {
        const result = await registration.status();
        if (result.success) {
          next = result.data.window === "open";
          closesAt = result.data.closesAt;
        }
      } catch {
        // Unreachable or unexpected: keep the link off and try again later.
      }
      if (stopped || request !== latest) return;
      setOpen(next);
      const untilClose = closesAt === undefined ? 0 : closesAt * 1000 - Date.now();
      timer = setTimeout(read, untilClose > 0 ? Math.min(refreshMs, untilClose) : refreshMs);
    }

    function onVisible() {
      if (document.visibilityState === "visible") void read();
    }

    void read();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [reader]);
  return open;
}

export function EntryLink({ open }: { open: boolean }) {
  const className = "vt-btn vt-btn-lg vx-full vx-cta season-cta";
  return open ? (
    <a className={className} href={`${registrationOrigin}${registrationPage}`}>
      Enter Season 0
    </a>
  ) : (
    <button type="button" className={className} disabled>
      Entry Opens Soon
    </button>
  );
}
