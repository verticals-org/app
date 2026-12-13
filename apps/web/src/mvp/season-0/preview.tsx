"use client";

import { useCallback, useState, useSyncExternalStore, type ReactNode } from "react";

import { SeasonEntry } from "./preview-entry.tsx";
import { createFixtureRegistration, fixtureWallets } from "./fixture.ts";
import { SeasonHttpEntry } from "./http-entry.tsx";
import { seasonPolicy } from "./policy.ts";
import { SeasonDates } from "./sections.tsx";

const noSubscribe = () => () => {};
const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export type SeasonHttpMode = false | "status" | "x-fixture";

export function SeasonPreview({
  closed,
  http,
  children,
}: {
  closed: boolean;
  http: SeasonHttpMode;
  children: ReactNode;
}) {
  const { closesAt, tradingOpensAt, cutoffAt } = seasonPolicy.schedule;
  const [httpClosesAt, setHttpClosesAt] = useState<number>();
  const setHttpWindow = useCallback(
    ({ closesAt }: { closesAt: number }) => setHttpClosesAt(closesAt),
    [],
  );
  const [adapter] = useState(() => createFixtureRegistration(closed ? () => closesAt : undefined));
  const timeZone = useSyncExternalStore(noSubscribe, browserTimeZone, () => "UTC");

  return (
    <div className="vx-split">
      <SeasonDates
        timeZone={timeZone}
        note="Exact dates and times are pending."
        rows={[
          { label: "Registration Closes", seconds: http ? httpClosesAt : closesAt },
          { label: "Trading Opens", seconds: tradingOpensAt },
          { label: "Trading Cutoff", seconds: cutoffAt },
        ]}
      />
      {children}
      <aside id="season-entry" className="vx-side" aria-label="Your entry">
        {http ? (
          <SeasonHttpEntry onWindow={setHttpWindow} mode={http} />
        ) : (
          <SeasonEntry adapter={adapter} wallets={fixtureWallets} />
        )}
      </aside>
    </div>
  );
}
