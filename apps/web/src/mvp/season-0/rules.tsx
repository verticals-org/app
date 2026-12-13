"use client";

// The canvas's Season 0 page (Season0.dc.html and Season0Entry.dc.html) on the app's own host:
// the rules beside an entry card. Entering happens on the registration host. Once the registration
// API reports signup open, the card links there instead of running the wallet and X steps here.
import { ChartPie, Clock, Coins, Layers } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";

import { Footer, Nav, Tabs } from "../chrome";
import { logoFile, logoFill } from "../logos.ts";
import { EntryLink, useSignupOpen } from "./entry-link.tsx";
import { EntrySteps } from "./entry.tsx";
import { seasonPolicy, seasonWindow } from "./policy.ts";
import { Checks, SeasonPrizes } from "./sections.tsx";

const MARKETS = [
  { logo: "google", ticker: "GOOGLX" },
  { logo: "spacex", ticker: "SPCXX" },
  { logo: "nvidia", ticker: "NVDAX" },
  { logo: "tesla", ticker: "TSLAX" },
];
const MIN_VOLUME = 10_000;

const amount = (n: number) => n.toLocaleString("en-US");
const noSubscribe = () => () => {};
const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function local(ms: number, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    timeZone,
  }).format(ms);
}

function utc(ms: number) {
  const text = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(ms);
  return `${text} UTC`;
}

export function SeasonRulesPage() {
  const timeZone = useSyncExternalStore(noSubscribe, browserTimeZone, () => "UTC");
  const [now, setNow] = useState<number>();
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const closed = now !== undefined && now >= seasonWindow.entryCloses;
  const signupOpen = useSignupOpen();
  const { testUsd, prizeUsdc, prizeShares } = seasonPolicy;
  const start = amount(testUsd);
  const pool = `${amount(prizeUsdc)} USDC`;
  const day = (ms: number) =>
    new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone }).format(ms);

  return (
    <div className="vx-shell season-screen">
      <Nav active="leaderboard" />
      <main className="vx-page">
        <section className="season-hero" aria-labelledby="season-title">
          <div className="season-hero-in">
            <p className="season-badge">
              <span>
                {closed ? "Entry Closed" : signupOpen ? "Entry Open" : "Entry Opens Soon"}
              </span>
              Season 0 · Devnet
            </p>
            <h1 id="season-title">
              Trade With Test USD. Win Real <strong>Prizes</strong>.
            </h1>
            <p className="season-lede">
              Everyone starts with {start} Test USD. The top five traders share {pool}.
            </p>
            <ul className="season-logos" aria-label="Markets in Season 0">
              {MARKETS.map(({ logo, ticker }) => (
                <li key={ticker}>
                  <span className="vt-tile vt-tile-shadow">
                    <img
                      src={`/logos/${logoFile(logo)}`}
                      alt=""
                      style={{ width: 44 * logoFill(logo), height: 44 * logoFill(logo) }}
                    />
                  </span>
                  {ticker}
                </li>
              ))}
            </ul>
            {!closed && (
              <a className="vt-btn vt-btn-lg vx-cta season-hero-cta" href="#enter">
                Enter Season 0
              </a>
            )}
            <div className="vx-earn-stats season-stats">
              <span className="vx-stat">
                <span className="vx-stat-key">Start With</span>
                <span className="vx-stat-value">{start} Test USD</span>
              </span>
              <span className="vx-stat">
                <span className="vx-stat-key">Prize Pool</span>
                <span className="vx-stat-value">{pool}</span>
              </span>
              <span className="vx-stat">
                <span className="vx-stat-key">Prizes For</span>
                <span className="vx-stat-value">Top {prizeShares.length}</span>
              </span>
            </div>
            <p className="season-note season-hero-note">
              Test USD is practice money. It has no value and can’t be cashed out. Prizes are paid
              in real USDC.
            </p>
          </div>
        </section>

        <div className="vx-split">
          <section className="season-section" aria-labelledby="season-dates-title">
            <h2 id="season-dates-title">Key Dates.</h2>
            <dl className="season-dates">
              {(
                [
                  ["Entry Closes", seasonWindow.entryCloses],
                  ["Trading Opens", seasonWindow.tradingOpens],
                  ["Trading Ends", seasonWindow.tradingEnds],
                ] as const
              ).map(([label, ms]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    <time dateTime={new Date(ms).toISOString()}>{local(ms, timeZone)}</time>
                    <span className="season-utc">{utc(ms)}</span>
                  </dd>
                </div>
              ))}
            </dl>
            <p className="season-note">Shown in your time zone.</p>
          </section>

          <section className="season-section" aria-labelledby="season-score-title">
            <h2 id="season-score-title">How You Score.</h2>
            <ul className="season-icons">
              {[
                {
                  Icon: Coins,
                  title: "Same Start",
                  text: `Everyone gets ${start} Test USD and the same SOL for fees.`,
                },
                {
                  Icon: Layers,
                  title: "Buys And Sells Count",
                  text: "Only buys and sells in the Season 0 markets count. Depositing liquidity, staking or converting sets from your entry wallet removes your entry from the rankings.",
                },
                {
                  Icon: ChartPie,
                  title: "Total Profit Wins",
                  text: "Your score is your profit in Test USD from your own trades. What you still hold from them counts at the closing price. Stock tokens someone else sends you never count.",
                },
              ].map(({ Icon, title, text }) => (
                <li key={title}>
                  <Icon size={22} strokeWidth={1.75} aria-hidden="true" />
                  <span>
                    <strong>{title}</strong>
                    {text}
                  </span>
                </li>
              ))}
            </ul>
            <Link className="season-link" href="/leaderboard">
              See the leaderboard
            </Link>
          </section>

          <Checks
            id="season-rules-title"
            title="The Rules."
            items={[
              "One entry per person, wallet and X account. You can’t change your wallet later.",
              "Don’t send or receive Test USD. From just before funding until the cutoff, a Test USD transfer with any other wallet disqualifies you. Your opening Test USD and eligible trades are exempt.",
              "Moving stock tokens out of your entry wallet, even to another wallet of yours, removes your entry from the rankings. Stock tokens sent to you don’t count toward your score.",
              "Trade only through the Verticals app. If we can’t verify a trade from your entry wallet, your entry is removed from the rankings.",
              "Link your X account to enter. Only your handle shows on the leaderboard.",
              `To get a prize, buy and sell at least ${amount(MIN_VOLUME)} Test USD in total.`,
              "No bots, shared wallets or wash trading. We review entries before paying, and our decision is final.",
              "You must be 18 or older.",
            ]}
          />

          <SeasonPrizes>
            <p className="season-note">
              Tied traders split the prizes for their places. If a top-five trader doesn’t qualify,
              the prize passes to the next trader who does. Winners have 7 days to claim after the
              final results.
            </p>
          </SeasonPrizes>

          <aside id="enter" className="vx-side" aria-label="Your entry">
            <section className="season-entry" aria-labelledby="enter-title">
              {closed ? (
                <>
                  <h2 id="enter-title">
                    Entry <strong>Closed</strong>.
                  </h2>
                  <p className="season-muted">
                    Entry closed {local(seasonWindow.entryCloses, timeZone)}. Late entries aren’t
                    possible.
                  </p>
                </>
              ) : (
                <>
                  <div>
                    <h2 id="enter-title">
                      Enter <strong>Season 0</strong>.
                    </h2>
                    <p className="season-when">
                      <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
                      Entry closes {local(seasonWindow.entryCloses, timeZone)}
                    </p>
                  </div>
                  <EntrySteps
                    rows={[
                      ["Wallet", "todo", "Not connected"],
                      ["X Account", "todo", "Not linked"],
                      ["Entry", "todo", "Not entered"],
                      ["Test USD", "todo", start],
                      ["Trading", "todo", `Opens ${day(seasonWindow.tradingOpens)}`],
                    ]}
                  />
                  <p className="season-muted">
                    Connect the wallet you will trade with. One wallet per entry, and you can’t
                    change it later.
                  </p>
                  <EntryLink open={signupOpen} />
                </>
              )}
            </section>
          </aside>
        </div>
      </main>
      <Footer />
      <Tabs active="leaderboard" />
    </div>
  );
}
