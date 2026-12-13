"use client";

// The canvas's Portfolio artboard; Desktop-Portfolio is the same component at 1440 wide.
import { ArrowDownToLine, Layers, Sprout, Wallet } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { ENV } from "@/env";

import { readChartCandles } from "./candle-retry.ts";
import { priceChart } from "./chart.ts";
import { Blank, Flash, Footer, LogoTile, type Look, Nav, PausedTag, Tabs } from "./chrome";
import { cashOf, isSample, market, useMarket, walletCash } from "./data/index.ts";
import type { CandleItem } from "./data/types.ts";
import { StakeDialog, Ticking } from "./earn";
import { SellAllDialog } from "./sell-all";
import {
  type Bar,
  type BalanceLeg,
  balanceBars,
  balanceLegs,
  earnRows,
  jupiterUrl,
  money,
  type Period,
  PERIODS,
  periodQuery,
  portfolioView,
} from "./view.ts";
import { openWallet, useWalletStage } from "./wallet.tsx";
import { solscanTxUrl } from "./wallets.ts";

const heading = {
  margin: 0,
  fontFamily: "var(--font-display)",
  fontSize: 24,
  lineHeight: 1.3,
  fontWeight: 400,
} as const;
const column = { display: "flex", flexDirection: "column", gap: 2 } as const;
const right = { ...column, alignItems: "flex-end" } as const;
/** Activity shows this many rows at a time; Show More adds as many again. */
const ACTIVITY_PAGE = 10;
/** Activity rows while the wallet's first activity read is under way. */
const ACTIVITY_BLANKS = [96, 120, 84, 108];
const muted = (fontSize: number) => ({ fontSize, color: "var(--ink-muted)" });
const tile = {
  padding: "12px 16px",
  display: "flex",
  flexDirection: "column",
  gap: 2,
  borderRadius: 18,
  background: "var(--card)",
} as const;
const outline = {
  fontSize: 14,
  background: "transparent",
  borderColor: "var(--nav-border)",
  color: "var(--foreground)",
} as const;
const cta = {
  fontSize: 14,
  backgroundColor: "var(--brand)",
  color: "var(--brand-foreground)",
} as const;
const note = { margin: 0, padding: "16px 0", fontSize: 15, color: "var(--ink-soft)" } as const;
const slotTitle = { ...heading, fontSize: 20, lineHeight: 1.25 } as const;
const slotText = {
  margin: 0,
  maxWidth: 300,
  fontSize: 14,
  lineHeight: 1.45,
  color: "var(--ink-soft)",
} as const;
const accent = { fontWeight: 600, color: "var(--brand)" } as const;
const mainnet = ENV.CLUSTER === "mainnet";

function Periods({ period, onPick }: { period: Period; onPick?: (period: Period) => void }) {
  return (
    <div
      role="group"
      aria-label="Chart period"
      // Nothing to chart yet: the periods show, and wait.
      className={onPick ? undefined : "vx-dim"}
      style={{
        display: "inline-flex",
        alignSelf: "flex-start",
        borderRadius: 9999,
        background: "var(--secondary)",
      }}
    >
      {(Object.keys(PERIODS) as Period[]).map((label) => {
        const active = label === period;
        return (
          <button
            key={label}
            type="button"
            className="vx-pill"
            aria-pressed={active}
            disabled={!onPick}
            onClick={() => onPick?.(label)}
            style={{
              height: 34,
              width: 36,
              padding: 0,
              border: 0,
              borderRadius: 9999,
              cursor: "pointer",
              fontFamily: "var(--font-sans)",
              fontSize: 12,
              background: active ? "var(--foreground)" : "transparent",
              color: active ? "var(--background)" : "var(--ink-soft)",
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** A list row whose values are not here yet. */
function BlankRow({ look, icon, a, b }: { look: Look; icon?: number; a: number; b: number }) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: icon ? `${icon}px minmax(0, 1fr) auto` : "minmax(0, 1fr) auto",
        alignItems: "center",
        gap: 12,
        minHeight: icon ? icon + 20 : 52,
        padding: "6px 0",
        boxSizing: "border-box",
        borderTop: "1px solid var(--rule)",
      }}
    >
      {icon && <Blank look={look} w={icon} h={icon} r={10} />}
      <span style={{ ...column, gap: 6 }}>
        <Blank look={look} w={a} h={13} />
        <Blank look={look} w={b} h={10} />
      </span>
      <span style={{ ...right, gap: 6 }}>
        <Blank look={look} w={76} h={14} />
        <Blank look={look} w={52} h={10} />
      </span>
    </div>
  );
}

/** What stands in the chart's place: a prompt, or the first steps for an empty wallet. */
function Slot({ children }: { children: ReactNode }) {
  return (
    <div className="vx-tv vx-tv-small vx-slot">
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 10,
          padding: 16,
          textAlign: "center",
        }}
      >
        {children}
      </div>
    </div>
  );
}

const circle = {
  display: "grid",
  placeItems: "center",
  width: 48,
  height: 48,
  borderRadius: 9999,
} as const;

/**
 * The page before the wallet's values are known. With no wallet they sit as still outlines and one
 * prompt takes the chart's place; on their way, each shimmers at its own size, never $0.00.
 */
function Blanks({ look, asking }: { look: Look; asking: string | null }) {
  return (
    <main className="vx-page vx-split">
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <h1 className="vt-sr-only">Portfolio</h1>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontSize: 14, color: "var(--ink-soft)" }}>Balance</span>
          <span style={{ margin: "2px 0" }}>
            <Blank look={look} w={200} h={44} />
          </span>
          <Blank look={look} w={96} h={14} />
        </div>
        {look === "skel" ? (
          <div
            className="vx-tv vx-tv-small vx-skel"
            role="status"
            aria-label="Loading balance history"
            style={{ borderRadius: 18 }}
          />
        ) : asking ? (
          <Slot>
            <span aria-hidden="true" style={{ ...circle, background: "var(--secondary)" }}>
              <span
                className="vx-spin"
                style={{ width: 22, height: 22, color: "var(--ink-soft)" }}
              />
            </span>
            <h2 role="status" style={slotTitle}>
              Approve In <span style={accent}>{asking}</span>.
            </h2>
            <p style={slotText}>{asking} is asking to connect. Nothing moves until you approve.</p>
          </Slot>
        ) : (
          <Slot>
            <span
              aria-hidden="true"
              style={{
                ...circle,
                background: "color-mix(in oklab, var(--brand) 12%, transparent)",
                color: "var(--brand)",
              }}
            >
              <Wallet size={22} strokeWidth={1.75} />
            </span>
            <h2 style={slotTitle}>
              Connect A <span style={accent}>Wallet</span>.
            </h2>
            <p style={slotText}>
              Your balance, liquidity and activity show here. Verticals sees only your public
              address.
            </p>
            <button
              type="button"
              className="vt-btn vt-btn-md vx-cta"
              onClick={openWallet}
              style={{ ...cta, marginTop: 4, padding: "0 20px" }}
            >
              Connect Wallet
            </button>
          </Slot>
        )}
        <Periods period="1D" />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
          {["Liquidity", "In Verticals", "Stock Tokens", walletCash.name].map((label, i) => (
            <span key={label} style={{ ...tile, gap: 6, minHeight: 66, boxSizing: "border-box" }}>
              <span style={muted(13)}>{label}</span>
              <Blank look={look} w={[72, 84, 92, 64][i]} h={16} />
            </span>
          ))}
        </div>
      </div>

      <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 style={heading}>Liquidity.</h2>
        <div
          style={{
            padding: 14,
            display: "flex",
            flexDirection: "column",
            gap: 14,
            borderRadius: 18,
            background: "var(--card)",
          }}
        >
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "36px minmax(0, 1fr) auto",
              alignItems: "center",
              gap: 10,
            }}
          >
            <Blank look={look} w={36} h={36} r={10} />
            <span style={{ ...column, gap: 6 }}>
              <Blank look={look} w={110} h={13} />
              <Blank look={look} w={140} h={10} />
            </span>
            <span style={{ ...right, gap: 6 }}>
              <Blank look={look} w={80} h={15} />
              <Blank look={look} w={64} h={10} />
            </span>
          </div>
          <Blank look={look} w={180} h={18} />
          <div
            style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}
          >
            <Blank look={look} h={40} r={9999} />
            <Blank look={look} h={40} r={9999} />
          </div>
        </div>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <h2 style={{ ...heading, paddingBottom: 8 }}>Stocks.</h2>
        <BlankRow look={look} icon={36} a={64} b={96} />
        <BlankRow look={look} icon={36} a={56} b={88} />
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <h2 style={{ ...heading, paddingBottom: 8 }}>Verticals.</h2>
        <BlankRow look={look} icon={40} a={92} b={120} />
        <BlankRow look={look} icon={40} a={76} b={132} />
        <BlankRow look={look} icon={40} a={100} b={110} />
      </section>

      <aside className="vx-side" aria-label="Activity">
        <section style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <h2 style={{ ...heading, paddingBottom: 8 }}>Activity.</h2>
          {[
            [120, 64],
            [104, 72],
            [128, 60],
            [96, 70],
            [112, 66],
          ].map(([a, b]) => (
            <BlankRow key={a} look={look} a={a!} b={b!} />
          ))}
        </section>
      </aside>
    </main>
  );
}

const step = {
  display: "grid",
  gridTemplateColumns: "24px minmax(0, 1fr) auto",
  alignItems: "center",
  gap: 12,
  minHeight: 56,
  borderTop: "1px solid var(--rule)",
  textAlign: "left",
} as const;
const stepLink = {
  display: "flex",
  alignItems: "center",
  minHeight: 44,
  padding: "0 4px",
  fontFamily: "var(--font-display)",
  fontSize: 14,
  color: "var(--brand)",
  textDecoration: "none",
} as const;

/** In the chart's place for a wallet that holds nothing: what to do first. */
function FirstSteps({ ticker, mint, cash }: { ticker: string; mint: string; cash?: string }) {
  const steps: [ReactNode, string, string, ReactNode][] = [
    [
      <ArrowDownToLine key="add" size={20} strokeWidth={1.5} />,
      cash ? `Add ${cash} or ${ticker}.` : `Add ${ticker}.`,
      mainnet
        ? "Get either on Jupiter, then come back."
        : `Send ${cash ? "either" : ticker} to this wallet.`,
      mainnet && (
        <a href={jupiterUrl(mint)} target="_blank" rel="noreferrer" style={stepLink}>
          Open Jupiter ↗
        </a>
      ),
    ],
    [
      <Layers key="buy" size={20} strokeWidth={1.5} />,
      "Buy a vertical.",
      "Pick the part of a company you believe in.",
      <Link href="/" style={stepLink}>
        Discover
      </Link>,
    ],
    [
      <Sprout key="stake" size={20} strokeWidth={1.5} />,
      "Deposit a stock.",
      "Hold the stock. Earn trading fees.",
      <Link href="/earn" style={stepLink}>
        Liquidity
      </Link>,
    ],
  ];
  return (
    <div className="vx-slot" style={{ placeItems: "stretch", padding: 20 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <h2 style={slotTitle}>
          Get Your First <span style={accent}>Vertical</span>.
        </h2>
        <ol style={{ margin: 0, padding: 0, listStyle: "none" }}>
          {steps.map(([icon, title, sub, action]) => (
            <li key={title} style={step}>
              <span aria-hidden="true" style={{ display: "flex", color: "var(--brand)" }}>
                {icon}
              </span>
              <span style={{ ...column, minWidth: 0 }}>
                <span style={{ fontSize: 15 }}>{title}</span>
                <span style={muted(13)}>{sub}</span>
              </span>
              {action}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/**
 * Each leg's candles over a chart period. Fetched again only when the legs or the period change,
 * or the period's newest bar rolls over. As on the trade chart, a chart that goes, or moves to
 * other candles, stops its reads.
 */
function useLegCandles(legs: BalanceLeg[], period: Period, at: number | null) {
  const id = `${period}/${legs.map((leg) => `${leg.split}:${leg.vertical}`).join(",")}`;
  const from = at === null ? null : periodQuery(period, at).from;
  const [state, setState] = useState<{ id: string; lists: CandleItem[][] } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (from === null) return;
    const query = periodQuery(period, market.getSnapshot().at);
    return readChartCandles(
      `portfolio/${id}`,
      query.from,
      (signal) =>
        Promise.all(
          legs.map((leg) =>
            market.candles(
              { split: leg.split, vertical: leg.vertical, ...query },
              undefined,
              signal,
            ),
          ),
        ),
      (lists, signal) => !signal.aborted && setState({ id, lists }),
      () => setTries((n) => n + 1),
    );
    // `id` stands for `legs` and `period`.
  }, [id, from, tries]);
  return state?.id === id ? { id, lists: state.lists } : null;
}

// The chart owns its own div: React never renders into it.
function BalanceChart({ dataKey, bars, unit }: { dataKey: string; bars: Bar[]; unit?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<ReturnType<typeof priceChart>>(null);
  useEffect(() => {
    const made = priceChart(box.current!, (value) => money(value, unit), 2, true);
    chart.current = made;
    return () => {
      made.remove();
      chart.current = null;
    };
  }, [unit]);
  // A new unit makes a new chart, which needs the bars again.
  useEffect(() => chart.current?.update(dataKey, bars, "line"), [dataKey, bars, unit]);
  return <div ref={box} className="vx-tv vx-tv-small" />;
}

export function Portfolio() {
  const snapshot = useMarket();
  const [period, setPeriod] = useState<Period>("1D");
  const [shown, setShown] = useState(ACTIVITY_PAGE);
  const [stake, setStake] = useState<{ split: string; mode: "stake" | "unstake" } | null>(null);
  const closeStake = useCallback(() => setStake(null), []);
  const [selling, setSelling] = useState<string | null>(null);
  const closeSell = useCallback(() => setSelling(null), []);
  const legs = snapshot ? balanceLegs(snapshot) : [];
  const candles = useLegCandles(legs, period, snapshot?.at ?? null);
  const { stage, asking } = useWalletStage();

  // The page is static, so the market fills it in once it starts in the browser.
  if (!snapshot || stage !== "ready") {
    const ghost = snapshot && (stage === "none" || stage === "connecting");
    return (
      <div className="vx-shell">
        <Nav active="portfolio" />
        <Blanks look={ghost ? "ghost" : "skel"} asking={ghost ? asking : null} />
        <Footer />
        <Tabs active="portfolio" />
      </div>
    );
  }

  const book = portfolioView(snapshot);
  const usdc = snapshot.wallet?.usdc;
  const cash = usdc ? Number(usdc.amount) / 10 ** usdc.decimals : 0;
  const bars = candles
    ? balanceBars(legs, candles.lists, {
        cash: book.unit ? 0 : cash,
        live: book.total,
        period,
        usd: !book.unit,
      })
    : [];
  const empty =
    cash === 0 && !book.stakes.length && !book.holdings.length && !book.positions.length;
  const first = earnRows(snapshot).find((row) => !row.old);

  return (
    <div className="vx-shell">
      <Nav active="portfolio" />
      <main className="vx-page vx-split">
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <h1 className="vt-sr-only">Portfolio</h1>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 4,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <span style={{ fontSize: 14, color: "var(--ink-soft)" }}>Balance</span>
            <span style={{ fontSize: 44, lineHeight: 1.1, fontWeight: 400 }}>{book.totalText}</span>
            {!empty && (
              <span style={{ fontSize: 15, color: book.todayColor }}>{book.todayText}</span>
            )}
          </div>
          {empty && first ? (
            <FirstSteps
              ticker={first.ticker}
              mint={first.mint}
              cash={cashOf(snapshot.splits.find((split) => split.id === first.id))?.name}
            />
          ) : (
            <BalanceChart dataKey={candles?.id ?? ""} bars={bars} unit={book.unit} />
          )}
          <Periods period={period} onPick={empty ? undefined : setPeriod} />
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
              gap: 8,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {[
              ["Liquidity", book.inStakesText],
              ["In Verticals", book.inPositionsText],
              ["Stock Tokens", book.inWalletText],
              [walletCash.name, book.cashText],
            ].map(([label, value]) => (
              <span key={label} style={tile}>
                <span style={muted(13)}>{label}</span>
                <span style={{ fontSize: 16 }}>{value}</span>
              </span>
            ))}
          </div>
        </div>

        <section
          aria-labelledby="staked-title"
          style={{ display: "flex", flexDirection: "column", gap: 12 }}
        >
          <h2 id="staked-title" style={heading}>
            Liquidity.
          </h2>
          {book.stakes.length === 0 && (
            <p style={{ margin: 0, padding: "8px 0", fontSize: 15, color: "var(--ink-soft)" }}>
              Nothing deposited yet.{" "}
              <Link href="/earn" style={{ color: "var(--brand)" }}>
                See what each stock pays
              </Link>
              .
            </p>
          )}
          {book.stakes.map((each) => (
            <section
              key={each.id}
              aria-label={`${each.ticker} liquidity`}
              style={{
                padding: 14,
                display: "flex",
                flexDirection: "column",
                gap: 12,
                borderRadius: 18,
                background: "var(--card)",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "36px minmax(0, 1fr) auto",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <LogoTile company={each.logo} size={36} shadow={false} />
                <span style={{ ...column, minWidth: 0 }}>
                  <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 14 }}>
                    <span style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.04em" }}>
                      {each.ticker}
                    </span>
                    <span style={{ fontSize: 13, fontWeight: 700, color: "var(--brand)" }}>
                      {each.apyText}
                    </span>
                    {each.paused && <PausedTag />}
                  </span>
                  <span style={muted(12)}>{each.lpText}</span>
                </span>
                <span style={right}>
                  <span style={{ fontSize: 16, fontWeight: 500 }}>{each.valueText}</span>
                  <span style={muted(12)}>{each.tokensText}</span>
                </span>
              </div>
              <>
                <div style={column}>
                  <span style={muted(12)}>Earned From Fees</span>
                  <span className="vx-earned">
                    <Ticking text={(ms) => each.earned(ms)?.toFixed(8) ?? "-"} /> {each.ticker}
                  </span>
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                    gap: 8,
                  }}
                >
                  {[
                    ["Fees", each.feesText, "var(--brand)"],
                    ["Mix Effect", each.mixText, each.mixColor],
                    ["Stock Price", each.moveText, each.moveColor],
                  ].map(([label, value, color]) => (
                    <span key={label} style={column}>
                      <span style={muted(12)}>{label}</span>
                      <span style={{ fontSize: 14, color }}>{value}</span>
                    </span>
                  ))}
                </div>
                <p style={{ margin: 0, fontSize: 12, lineHeight: 1.4, color: "var(--ink-muted)" }}>
                  Mix effect reverses if weights return. It can outweigh fees.
                  {each.lockedText && ` ${each.lockedText}`}
                  {each.partial &&
                    " Some of this deposit's history is missing, so these figures are partial."}
                </p>
                {each.paused && (
                  <p
                    role="status"
                    style={{ margin: 0, fontSize: 13, lineHeight: 1.45, color: "var(--ink-soft)" }}
                  >
                    The {each.ticker} pool is paused for now. Your deposit stays in the pool, and
                    you can withdraw once it reopens.
                  </p>
                )}
              </>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                  gap: 8,
                }}
              >
                <button
                  type="button"
                  className="vt-btn vt-btn-md vx-outline"
                  onClick={() => setStake({ split: each.id, mode: "unstake" })}
                  disabled={each.paused}
                  style={outline}
                >
                  Withdraw
                </button>
                {!each.old && (
                  <button
                    type="button"
                    className="vt-btn vt-btn-md vx-cta"
                    onClick={() => setStake({ split: each.id, mode: "stake" })}
                    disabled={each.paused}
                    style={cta}
                  >
                    Deposit More
                  </button>
                )}
              </div>
            </section>
          ))}
        </section>

        <section
          aria-labelledby="holdings-title"
          style={{ display: "flex", flexDirection: "column", gap: 4 }}
        >
          <h2 id="holdings-title" style={{ ...heading, paddingBottom: 8 }}>
            Stocks.
          </h2>
          {book.holdings.length === 0 && (
            <p style={{ ...note, borderTop: "1px solid var(--rule)" }}>
              No stocks in this wallet yet.
              {mainnet && first && (
                <>
                  {" "}
                  <a
                    href={jupiterUrl(first.mint)}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: "var(--brand)" }}
                  >
                    Get {first.ticker} on Jupiter ↗
                  </a>
                </>
              )}
            </p>
          )}
          {book.holdings.map((holding) => (
            <div
              key={holding.id}
              style={{
                display: "grid",
                gridTemplateColumns: "36px minmax(0, 1fr) auto",
                alignItems: "center",
                gap: "4px 10px",
                padding: "10px 0",
                borderTop: "1px solid var(--rule)",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              <LogoTile company={holding.logo} size={36} shadow={false} />
              <span style={{ ...column, minWidth: 0 }}>
                <span
                  style={{ fontFamily: "var(--font-mono)", fontSize: 14, letterSpacing: "0.04em" }}
                >
                  {holding.ticker}
                </span>
                <span style={muted(12)}>
                  <Flash
                    value={holding.price}
                    text={holding.priceText}
                    style={{ padding: "0 2px", borderRadius: 4 }}
                  />{" "}
                  <span style={{ color: holding.changeColor }}>{holding.changeText}</span>
                </span>
              </span>
              <span style={right}>
                <span style={{ fontSize: 15, fontWeight: 500 }}>{holding.valueText}</span>
                <span style={muted(12)}>{holding.qtyText}</span>
              </span>
              {!holding.old && (
                <span
                  style={{
                    gridColumn: "1 / -1",
                    display: "flex",
                    justifyContent: "flex-end",
                    gap: 6,
                    paddingTop: 6,
                  }}
                >
                  <Link
                    className="vt-btn vt-btn-md vx-outline"
                    href={`/trade/${holding.tradeId}`}
                    style={{ ...outline, height: 40, padding: "0 16px", textDecoration: "none" }}
                  >
                    Trade
                  </Link>
                  <button
                    type="button"
                    className="vt-btn vt-btn-md vx-cta"
                    onClick={() => setStake({ split: holding.id, mode: "stake" })}
                    disabled={holding.paused}
                    style={{ ...cta, height: 40, padding: "0 16px" }}
                  >
                    Deposit
                  </button>
                </span>
              )}
            </div>
          ))}
        </section>

        <section
          aria-labelledby="positions-title"
          style={{ display: "flex", flexDirection: "column", gap: 4 }}
        >
          <h2 id="positions-title" style={{ ...heading, paddingBottom: 8 }}>
            Verticals.
          </h2>
          {book.positions.length === 0 && (
            <p style={note}>
              No verticals yet.{" "}
              <Link href="/" style={{ color: "var(--brand)" }}>
                Discover a vertical
              </Link>
              .
            </p>
          )}
          {book.groups.map((group) => (
            <div
              key={group.id}
              style={{ display: "flex", flexDirection: "column", paddingBottom: 8 }}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1fr) auto auto",
                  alignItems: "center",
                  gap: 10,
                  minHeight: 52,
                  borderTop: "1px solid var(--rule)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <span style={{ ...column, minWidth: 0 }}>
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: 13,
                      letterSpacing: "0.04em",
                      textTransform: "uppercase",
                      color: "var(--ink-soft)",
                    }}
                  >
                    {group.name}
                  </span>
                  <span style={muted(12)}>{group.countText}</span>
                </span>
                <span style={{ fontSize: 15, fontWeight: 500 }}>{group.valueText}</span>
                {group.sells && (
                  <button
                    type="button"
                    className="vt-btn vt-btn-md vx-outline"
                    onClick={() => setSelling(group.id)}
                    disabled={group.paused}
                    style={{ ...outline, height: 36, padding: "0 14px", fontSize: 13 }}
                  >
                    Sell All
                  </button>
                )}
              </div>
              {group.positions.map((position) => (
                <Link
                  key={position.id}
                  className="vx-row"
                  href={`/trade/${position.id}`}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "40px minmax(0, 1fr) auto",
                    alignItems: "center",
                    gap: 12,
                    minHeight: 72,
                    padding: "10px 8px",
                    margin: "0 -8px",
                    boxSizing: "border-box",
                    borderRadius: 14,
                    color: "inherit",
                    textDecoration: "none",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  <LogoTile company={position.logoKey} size={40} shadow={false} />
                  <span style={{ ...column, minWidth: 0 }}>
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: 14,
                        letterSpacing: "0.04em",
                        textTransform: "uppercase",
                      }}
                    >
                      {position.name}
                    </span>
                    <span style={{ fontSize: 13, lineHeight: 1.35, color: "var(--ink-muted)" }}>
                      {position.sub}
                    </span>
                  </span>
                  <span style={right}>
                    <span style={{ fontSize: 16, fontWeight: 500 }}>{position.valueText}</span>
                    <span style={{ fontSize: 14, color: position.pnlColor }}>
                      {position.pnlText}
                    </span>
                    {position.stockPnlText && (
                      <span style={{ fontSize: 13, color: position.stockPnlColor }}>
                        {position.stockPnlText}
                      </span>
                    )}
                  </span>
                </Link>
              ))}
            </div>
          ))}
        </section>

        <aside className="vx-side" aria-label="Activity">
          <section
            aria-labelledby="activity-title"
            style={{ display: "flex", flexDirection: "column", gap: 4 }}
          >
            <h2 id="activity-title" style={{ ...heading, paddingBottom: 8 }}>
              Activity.
            </h2>
            {book.activityReading &&
              ACTIVITY_BLANKS.map((w, i) => (
                <div
                  key={i}
                  aria-hidden="true"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(0, 1fr) auto",
                    alignItems: "center",
                    gap: 12,
                    minHeight: 52,
                    padding: "6px 0",
                    borderTop: "1px solid var(--rule)",
                  }}
                >
                  <span style={column}>
                    <Blank look="skel" w={w} h={12} />
                    <Blank look="skel" w={64} h={10} />
                  </span>
                  <span style={right}>
                    <Blank look="skel" w={72} h={13} />
                    <Blank look="skel" w={44} h={10} />
                  </span>
                </div>
              ))}
            {!book.activityReading && book.activity.length === 0 && (
              <p style={{ ...note, lineHeight: 1.45, borderTop: "1px solid var(--rule)" }}>
                No activity yet. Your buys, sells and deposits show here.
              </p>
            )}
            {book.activity.slice(0, shown).map((item) => (
              // Real mode: each row opens its transaction on Solscan (VER-19). Sample mode sends none.
              <a
                key={item.key}
                // ph-no-capture: the Solscan link names the transaction, and so the wallet.
                className={isSample ? undefined : "vx-row ph-no-capture"}
                href={isSample ? undefined : solscanTxUrl(item.signature, ENV.CLUSTER)}
                target="_blank"
                rel="noreferrer"
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1fr) auto",
                  alignItems: "center",
                  gap: 12,
                  minHeight: 52,
                  padding: "6px 0",
                  borderTop: "1px solid var(--rule)",
                  fontVariantNumeric: "tabular-nums",
                  color: "inherit",
                  textDecoration: "none",
                }}
              >
                <span style={{ ...column, minWidth: 0 }}>
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: 13,
                      letterSpacing: "0.04em",
                      textTransform: "uppercase",
                    }}
                  >
                    {item.title}
                  </span>
                  <span style={muted(13)}>{item.sub}</span>
                </span>
                <span style={right}>
                  <span style={{ fontSize: 15, color: item.amountColor }}>{item.amountText}</span>
                  <span style={muted(13)}>{item.when}</span>
                </span>
              </a>
            ))}
            {book.activity.length > shown && (
              <button
                type="button"
                className="vt-btn vt-btn-md vx-outline"
                onClick={() => setShown(shown + ACTIVITY_PAGE)}
                style={{ ...outline, marginTop: 8 }}
              >
                Show More
              </button>
            )}
          </section>
        </aside>
      </main>
      {stake && (
        <StakeDialog
          snapshot={snapshot}
          split={stake.split}
          mode={stake.mode}
          onClose={closeStake}
        />
      )}
      {selling && <SellAllDialog snapshot={snapshot} split={selling} onClose={closeSell} />}
      <Footer />
      <Tabs active="portfolio" />
    </div>
  );
}
