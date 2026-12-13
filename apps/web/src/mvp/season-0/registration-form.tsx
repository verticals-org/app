"use client";

import { useState, useSyncExternalStore } from "react";

import { SeasonHttpEntry } from "./http-entry.tsx";
import {
  SeasonDates,
  SeasonFairPlay,
  SeasonPrizes,
  SeasonRules,
  SeasonScore,
} from "./sections.tsx";

const subscribe = () => () => {};
const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function RegistrationForm() {
  const timeZone = useSyncExternalStore(subscribe, browserTimeZone, () => "UTC");
  const [window, setWindow] = useState<{ opensAt: number; closesAt: number }>();

  return (
    <div className="vx-split">
      {window && (
        <SeasonDates
          timeZone={timeZone}
          rows={[
            { label: "Registration Opens", seconds: window.opensAt },
            { label: "Registration Closes", seconds: window.closesAt },
          ]}
        />
      )}
      <SeasonScore />
      <SeasonRules />
      <SeasonPrizes />
      <SeasonFairPlay />
      <aside id="season-entry" className="vx-side" aria-label="Your entry">
        <SeasonHttpEntry onWindow={setWindow} mode="registration" />
      </aside>
    </div>
  );
}
