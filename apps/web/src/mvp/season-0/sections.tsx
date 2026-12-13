import { ChartPie, Check, Coins, Layers } from "lucide-react";
import type { ReactNode } from "react";

import { logoFile, logoFill } from "../logos.ts";
import { formatSeasonTime, seasonPolicy } from "./policy.ts";

// The Season 0 page from the MVP canvas (Season0.dc.html). The words are the approved copy in
// VER-82 (7 Dec 2026); the layout follows the canvas.

const marketLogos: Record<string, string> = {
  Alphabet: "google",
  SpaceX: "spacex",
  NVIDIA: "nvidia",
  Tesla: "tesla",
};

const amount = (n: number) => n.toLocaleString("en-US");

export function SeasonHero() {
  const { markets, testUsd, prizeUsdc, prizeShares } = seasonPolicy;
  return (
    <section className="season-hero" aria-labelledby="season-title">
      <div className="season-hero-in">
        <p className="season-badge">
          <span>Season 0</span>Devnet trading competition
        </p>
        <h1 id="season-title">
          <strong>Season 0</strong> Registration.
        </h1>
        <p className="season-lede">
          Prove control of one wallet and verify a unique X account to register. Test USD is a
          practice balance on Solana devnet. It has no monetary value and can't be redeemed.
        </p>
        <ul className="season-logos" aria-label="Markets in Season 0">
          {markets.map((market) => {
            const logo = marketLogos[market] ?? market.toLowerCase();
            return (
              <li key={market}>
                <span className="vt-tile vt-tile-shadow">
                  <img
                    src={`/logos/${logoFile(logo)}`}
                    alt=""
                    style={{ width: 44 * logoFill(logo), height: 44 * logoFill(logo) }}
                  />
                </span>
                {market}
              </li>
            );
          })}
        </ul>
        <a className="vt-btn vt-btn-lg vx-cta season-hero-cta" href="#season-entry">
          Register
        </a>
        <div className="vx-earn-stats season-stats">
          <span className="vx-stat">
            <span className="vx-stat-key">Start With</span>
            <span className="vx-stat-value">{amount(testUsd)} Test USD</span>
          </span>
          <span className="vx-stat">
            <span className="vx-stat-key">Prize Pool</span>
            <span className="vx-stat-value">{amount(prizeUsdc)} USDC</span>
          </span>
          <span className="vx-stat">
            <span className="vx-stat-key">Prizes For</span>
            <span className="vx-stat-value">Top {prizeShares.length}</span>
          </span>
        </div>
      </div>
    </section>
  );
}

export function SeasonDates({
  rows,
  timeZone,
  note,
}: {
  rows: { label: string; seconds: number | undefined }[];
  timeZone: string;
  note?: string;
}) {
  return (
    <section className="season-section" aria-labelledby="season-dates-title">
      <h2 id="season-dates-title">Key Dates.</h2>
      <dl className="season-dates">
        {rows.map(
          ({ label, seconds }) =>
            seconds !== undefined && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <time dateTime={new Date(seconds * 1_000).toISOString()}>
                    {formatSeasonTime(seconds, timeZone)}
                  </time>
                </dd>
              </div>
            ),
        )}
      </dl>
      <p className="season-note">
        Times shown in {timeZone}.{note && ` ${note}`}
      </p>
    </section>
  );
}

export function SeasonScore() {
  const items = [
    {
      Icon: Coins,
      title: "Total PnL",
      text: "Your score is total PnL in Test USD: realized plus unrealized. Fees count once.",
    },
    {
      Icon: Layers,
      title: "What Counts",
      text: "Only manual, finalized buys and sells in the Alphabet, SpaceX, NVIDIA and Tesla markets during the trading window count.",
    },
    {
      Icon: ChartPie,
      title: "Open Positions",
      text: "Open positions are valued at the last finalized pool price before the cutoff.",
    },
  ];
  return (
    <section className="season-section" aria-labelledby="season-score-title">
      <h2 id="season-score-title">How You Score.</h2>
      <ul className="season-icons">
        {items.map(({ Icon, title, text }) => (
          <li key={title}>
            <Icon size={22} strokeWidth={1.75} aria-hidden="true" />
            <span>
              <strong>{title}</strong>
              {text}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Checks({ id, title, items }: { id: string; title: string; items: string[] }) {
  return (
    <section className="season-section" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <ul className="season-checks">
        {items.map((item) => (
          <li key={item}>
            <Check size={18} strokeWidth={2} aria-hidden="true" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SeasonRules() {
  return (
    <Checks
      id="season-rules-title"
      title="Before You Register."
      items={[
        "You must be 18 or over.",
        "One entry per person. Use one competition wallet and one unique, verified X account.",
        "No late entry. There is no signup cap.",
        "After signup closes, each eligible entrant receives 10,000 Test USD and the same devnet SOL fee allowance. Wait for funding confirmation before you trade.",
        "Trading runs from 14 Dec 2026, 12:00 SGT to 1 Jan 2027, 12:00 SGT.",
      ]}
    />
  );
}

export function SeasonFairPlay() {
  return (
    <Checks
      id="season-fair-title"
      title="Fair Play."
      items={[
        "The audit window runs from just before the first official funding until the cutoff. A finalized Test USD send or receive with any outside wallet in that window disqualifies the entry. A transfer between two entrants disqualifies both. The official opening credit and eligible trade settlements are exempt. Moving stock tokens out of the entry wallet, or a trade we can't verify, removes that entry from the rankings, and everyone else keeps their place.",
        "Suspected duplicate, automated or colluding entries are reviewed privately.",
        "All decisions are final.",
      ]}
    />
  );
}

export function SeasonPrizes({ children }: { children?: ReactNode }) {
  const { prizeUsdc, prizeShares } = seasonPolicy;
  return (
    <section className="season-section" aria-labelledby="season-prizes-title">
      <h2 id="season-prizes-title">Prizes.</h2>
      <table className="season-prizes">
        <thead>
          <tr>
            <th scope="col">Place</th>
            <th scope="col">Share</th>
            <th scope="col">Prize</th>
          </tr>
        </thead>
        <tbody>
          {prizeShares.map((share, i) => (
            <tr key={share}>
              <th scope="row">{["1st", "2nd", "3rd", "4th", "5th"][i]}</th>
              <td>{share}%</td>
              <td>{amount((prizeUsdc * share) / 100)} USDC</td>
            </tr>
          ))}
        </tbody>
      </table>
      {children ?? (
        <>
          <p className="season-note">
            Paid on Solana. Tied eligible entrants share the combined prizes of their tied places.
            To be eligible for a prize you need at least 10,000 Test USD of finalized buys plus
            sells. If an entrant is ineligible, their place passes to the next eligible entrant.
          </p>
          <p className="season-note">
            Winners prove their payout address by signing a message. You have 7 days from the final
            results to claim. Unclaimed prizes aren't paid.
          </p>
        </>
      )}
    </section>
  );
}
