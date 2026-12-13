"use client";

// The page's side of src/mvp/release.ts: the watch every screen runs, and the hook a form holds
// reloads back with.
import { useEffect } from "react";

import { ENV } from "@/env";

import { holdReload, readBuildId, reloadHeld, watchRelease } from "./release.ts";

/** Holds reloads back while `on`: a form says so while it has input a reload would lose. */
export function useHoldReload(on: boolean) {
  useEffect(() => (on ? holdReload() : undefined), [on]);
}

/** Reloads the tab onto a new release when it comes back from being hidden. */
export function ReleaseWatch() {
  useEffect(
    () =>
      watchRelease({
        builtId: ENV.BUILD_ID,
        readDeployedId: () => readBuildId(fetch),
        reload: () => location.reload(),
        isHidden: () => document.hidden,
        onVisibilityChange(listener) {
          document.addEventListener("visibilitychange", listener);
          return () => document.removeEventListener("visibilitychange", listener);
        },
        isBusy: reloadHeld,
        // Asked for on each use: a browser that blocks storage throws here, and the watch then
        // leaves the tab alone.
        storage: {
          getItem: (key) => sessionStorage.getItem(key),
          setItem: (key, value) => sessionStorage.setItem(key, value),
        },
      }),
    [],
  );
  return null;
}
