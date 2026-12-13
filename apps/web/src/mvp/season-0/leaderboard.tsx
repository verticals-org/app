"use client";

// The canvas's Season 0 Leaderboard page (Season0Leaderboard.dc.html): the public board from the
// deployed API, beside a Your Result card. The words follow the canvas and VER-82.
import { useEffect, useState, useSyncExternalStore } from "react";

import Link from "next/link";

import { ENV } from "@/env";

import { Footer, Nav, Tabs } from "../chrome";
import { openWallet, useNeedsWallet } from "../wallet";
import { seasonPolicy, seasonWindow } from "./policy.ts";
import { formatSeasonTime } from "./season-time.ts";
import {
  Leaderboard,
  type LeaderboardResponse,
  OwnScore,
  type OwnStandingResponse,
} from "./standings.tsx";
import { readPublicLeaderboard } from "./standings-http.ts";

// The approved trading window (VER-82): 14 Dec 2026 to 1 Jan 2027, both 12:00 SGT.
const { tradingOpens: OPENS, tradingEnds: ENDS } = seasonWindow;
const REFRESH_MS = 60_000;

// The canvas's sample standings (season.js), shown labelled Sample until the API answers.
const SAMPLE_ENTRIES: LeaderboardResponse["entries"] = [
  ["@tidewatcher", "4812.305127"],
  ["@kestrel_fi", "3961.880412"],
  ["@quietbid", "3407.112908"],
  ["@marlowtrades", "2954.600031"],
  ["@lumen_desk", "2610.247785"],
  ["@ferrousmind", "2287.019344"],
  ["@saltflats", "1998.450002"],
  ["@nightdesk", "1764.903118"],
  ["@ostrava_k", "1532.776540"],
  ["@ridgeline_", "1401.338209"],
  ["@papercuts", "1287.005613"],
  ["@vantagept", "1150.912477"],
  ["@mossgrown", "1043.660128"],
  ["@deltaskew", "968.214905"],
  ["@harbourlight", "901.477013"],
  ["@juno_spot", "842.090566"],
  ["@coldbrewcap", "780.315540"],
  ["@thinwick", "725.968801"],
  ["@orbitalbid", "671.402219"],
  ["@greyheron", "618.750034"],
  ["@longcandle", "566.127790"],
  ["@pinewood_tr", "520.884413"],
  ["@slowfill", "477.239006"],
  ["@meridian_v", "431.505872"],
  ["@capstone__", "398.661245"],
  ["@arcfield", "362.004918"],
  ["@lowtide_k", "331.870057"],
  ["@brightline", "304.115629"],
  ["@sable_desk", "277.493380"],
  ["@northwick", "251.020774"],
].map(([displayName, total], index) => ({
  displayName: displayName!,
  rank: index + 1,
  totalPnl: total!.replace(".", ""),
}));
const SAMPLE_RESULT: OwnStandingResponse = {
  status: "provisional",
  provisional: true,
  lagging: false,
  lastUpdateTime: 0,
  latestProcessedSlot: "0",
  disqualified: false,
  rank: 37,
  score: { realizedPnl: "302123456", unrealizedPnl: "-104500001", totalPnl: "197623455" },
  activity: [],
};

const noSubscribe = () => () => {};
const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const day = (ms: number) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(ms);

function left(ms: number) {
  const hours = Math.max(0, Math.floor(ms / 3_600_000));
  return hours >= 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${hours}h`;
}

/** The public board, read again every minute while the tab is open. Misses keep the last read. */
function usePublicBoard() {
  const [board, setBoard] = useState<LeaderboardResponse>();
  useEffect(() => {
    const controller = new AbortController();
    const read = () => {
      if (document.hidden) return;
      readPublicLeaderboard(ENV.API_URL, controller.signal).then(setBoard, () => {});
    };
    read();
    const timer = setInterval(read, REFRESH_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);
  return board;
}

function useNow() {
  const [now, setNow] = useState<number>();
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function SeasonLeaderboard() {
  const board = usePublicBoard();
  const now = useNow();
  const timeZone = useSyncExternalStore(noSubscribe, browserTimeZone, () => "UTC");
  const needsWallet = useNeedsWallet();
  const { prizeUsdc, prizeShares } = seasonPolicy;
  const pool = `${prizeUsdc.toLocaleString("en-US")} USDC`;

  const sample = !board;
  const before = now === undefined || now < OPENS;
  const ended = now !== undefined && now >= ENDS;
  const clock = before
    ? { key: "Trading Opens", value: day(OPENS) }
    : ended
      ? { key: "Trading Ended", value: day(ENDS) }
      : { key: "Ends In", value: left(ENDS - now) };

  return (
    <div className="vx-shell">
      <Nav active="leaderboard" />
      <main className="vx-page">
        <header className="vx-hero season-board-hero">
          <div
            style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 12 }}
          >
            <p className="season-badge">
              <span>{before ? "Soon" : ended ? "Ended" : "Live"}</span>Season 0 · Devnet
            </p>
            <h1>
              Season 0 <strong>Leaderboard</strong>.
            </h1>
            <p>
              The top five traders share {pool}. <Link href="/rules">See the rules</Link>.
            </p>
          </div>
          <div className="vx-earn-you">
            <span className="vx-stat">
              <span className="vx-stat-key">Prize Pool</span>
              <span className="vx-stat-value">{pool}</span>
            </span>
            <span className="vx-stat">
              <span className="vx-stat-key">Prizes For</span>
              <span className="vx-stat-value">Top {prizeShares.length}</span>
            </span>
            <span className="vx-stat">
              <span className="vx-stat-key">{clock.key}</span>
              <span className="vx-stat-value">{clock.value}</span>
            </span>
          </div>
        </header>
        <div className="vx-split">
          <aside className="vx-side" aria-label="Your result">
            <section className="season-entry season-result" aria-labelledby="season-result-title">
              <div className="season-board-head">
                <h2 id="season-result-title">
                  Your <strong>Result</strong>.
                </h2>
                {sample && !needsWallet && <span className="season-pill">Sample</span>}
              </div>
              {needsWallet ? (
                <>
                  <p className="season-muted">
                    Connect your entry wallet to see your rank and score.
                  </p>
                  <button type="button" className="vt-btn vx-cta season-cta" onClick={openWallet}>
                    Connect Wallet
                  </button>
                </>
              ) : sample ? (
                <OwnScore standing={SAMPLE_RESULT} />
              ) : (
                <p className="season-muted">
                  Your rank and score show here once standings are live.
                </p>
              )}
            </section>
          </aside>
          <div style={{ minWidth: 0 }}>
            <Leaderboard
              title="Standings."
              response={board}
              sample={{
                entries: SAMPLE_ENTRIES,
                note: before
                  ? `Sample standings. Real ones start when trading opens ${formatSeasonTime(OPENS / 1_000, timeZone)}.`
                  : "Sample standings. Real ones show here once they load.",
              }}
            />
          </div>
        </div>
      </main>
      <Footer />
      <Tabs active="leaderboard" />
    </div>
  );
}
