"use client";

// The canvas's Trade artboard; Desktop-Trade is the same component at 1440 wide.
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { readChartCandles } from "./candle-retry.ts";
import { type Mode, priceChart, type SharePart, shareChart, type ShareMode } from "./chart.ts";
import { Blank, Flash, Footer, LogoTile, Missing, Nav, PausedTag } from "./chrome";
import { useSparks } from "./discover";
import { market, useMarket } from "./data/index.ts";
import { StakeDialog } from "./earn";
import type { CandleItem } from "./data/types.ts";
import { Ticket } from "./ticket";
import {
  type Bar,
  chartBars,
  chartLists,
  liveBars,
  type Period,
  PERIODS,
  periodQuery,
  positionView,
  type ShareColumn,
  shareColumns,
  shareLegend,
  tapeRows,
  tradePage,
  tradeSnapshot,
  verticalRows,
} from "./view.ts";

const choice = (active: boolean) => ({
  background: active ? "var(--foreground)" : "transparent",
  color: active ? "var(--background)" : "var(--ink-soft)",
});

const pill = {
  border: 0,
  borderRadius: 9999,
  cursor: "pointer",
} as const;

const formatUsd = (value: number) => "$" + value.toFixed(4);

/**
 * The candles each chart last drew, and the bar they were fetched at. A chart shown again (a cover
 * slide, a trade page) draws them at once, and fetches nothing until that bar rolls over. Plain and
 * USD candles are kept apart: a chart that draws USD prices never gets plain ones.
 */
const drawn = new Map<string, { from: number; lists: CandleItem[][] }>();

/**
 * Candles for some of one split's verticals over a chart period. Fetched again only when the
 * period's newest bar rolls over, and then only the newest candles, joined to the ones held
 * (`chartLists`); the old ones stay on screen until the new ones arrive. A failed
 * fetch is asked again, for the verticals that failed, so a chart waits out a busy API instead of
 * shimmering for good. A chart that goes, or moves to other candles, stops its reads. A chart that
 * shows no USD value passes `usd` false, for plain candles. With `twoWindows`, a series longer
 * than one USD page is read as two windows at once (`chartLists`).
 */
export function useCandles(
  split: string,
  verticals: number[],
  period: Period,
  at: number | null,
  usd = true,
  twoWindows = false,
) {
  const id = `${split}/${verticals.join(",")}/${period}/${usd ? "usd" : "plain"}`;
  const from = at === null || !verticals.length ? null : periodQuery(period, at).from;
  const [state, setState] = useState<{ id: string; lists: CandleItem[][] } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (from === null) return;
    const at = market.getSnapshot().at;
    // The market can cross a bar boundary between render and the effect.
    const requestFrom = periodQuery(period, at).from;
    if (drawn.get(id)?.from === requestFrom) return;
    return readChartCandles(
      id,
      requestFrom,
      (signal) => chartLists(split, verticals, period, at, market.candles, signal, usd, twoWindows),
      (lists, signal) => {
        // Keep completed lists for remounts, without replacing a later bar.
        if (!((drawn.get(id)?.from ?? -Infinity) > requestFrom))
          drawn.set(id, { from: requestFrom, lists });
        if (!signal.aborted) setState({ id, lists });
      },
      () => setTries((n) => n + 1),
    );
    // `id` stands for `split`, `verticals`, `period` and `usd`.
  }, [id, from, tries, twoWindows]);
  return state?.id === id ? state.lists : (drawn.get(id)?.lists ?? null);
}

/** Until a chart's candles arrive, a shimmer covers it where its lines will land, not empty axes. */
export function ChartWait({
  waiting,
  className,
  children,
}: {
  waiting: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className} style={{ position: "relative" }} aria-busy={waiting}>
      {children}
      {waiting && <span className="vx-skel vx-tv-wait" aria-hidden="true" />}
    </div>
  );
}

// The chart owns its own div: React never renders into it, so ticks only touch the newest bar.
function PriceChart({
  dataKey,
  bars,
  mode,
  entry,
}: {
  dataKey: string;
  bars: Bar[];
  mode: Mode;
  entry: number | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<ReturnType<typeof priceChart>>(null);
  useEffect(() => {
    const made = priceChart(box.current!, formatUsd, 4);
    chart.current = made;
    return () => {
      made.remove();
      chart.current = null;
    };
  }, []);
  useEffect(() => chart.current?.update(dataKey, bars, mode), [dataKey, bars, mode]);
  useEffect(() => chart.current?.setEntry(entry), [entry]);
  return <div ref={box} className="vx-tv" />;
}

export function ShareChart({
  dataKey,
  parts,
  columns,
  selected,
  ticker,
  mode,
}: {
  dataKey: string;
  parts: SharePart[];
  columns: ShareColumn[];
  selected: string;
  ticker: string;
  mode: ShareMode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<ReturnType<typeof shareChart>>(null);
  useEffect(() => {
    const made = shareChart(box.current!);
    chart.current = made;
    return () => {
      made.remove();
      chart.current = null;
    };
  }, []);
  useEffect(
    () => chart.current?.update(dataKey, parts, columns, selected, mode, ticker),
    [dataKey, parts, columns, selected, mode, ticker],
  );
  return (
    <div
      ref={box}
      className="vx-tv"
      role="img"
      aria-label={
        mode === "area"
          ? "Stacked areas, one per vertical, adding to 100% over time."
          : mode === "relative"
            ? `One line per vertical, showing its move against ${ticker} over time.`
            : `One line per vertical, showing its weight in ${ticker} over time.`
      }
    />
  );
}

const dimmed = {
  display: "inline-flex",
  borderRadius: 9999,
  background: "var(--secondary)",
} as const;
const dimChip = (active: boolean, extra: object) => ({
  display: "grid",
  placeItems: "center",
  height: 34,
  borderRadius: 9999,
  fontSize: 12,
  ...choice(active),
  ...extra,
});

/** The columns a list's heading shares with its rows. */
const LEGEND_COLUMNS = "24px 10px minmax(0, 1fr) 56px 56px";
const INSIDE_COLUMNS = "10px minmax(0, 1fr) auto 52px 50px";

/** The page while the market has not answered: every figure shimmers where it will land. */
function TradeBlank() {
  return (
    <div className="vx-shell">
      <Nav back />
      <main className="vx-page vx-split" aria-busy="true" aria-label="Loading this vertical">
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <Blank look="skel" w={40} h={40} r={10} />
            <span style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <Blank look="skel" w={96} h={15} />
              <Blank look="skel" w={120} h={12} />
            </span>
          </div>
          <span style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <Blank look="skel" w={150} h={30} />
            <Blank look="skel" w={170} h={12} />
          </span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
          <div className="vx-dim" style={{ display: "flex", justifyContent: "space-between" }}>
            <span style={dimmed}>
              {(Object.keys(PERIODS) as Period[]).map((label) => (
                <span key={label} style={dimChip(label === "1D", { width: 36 })}>
                  {label}
                </span>
              ))}
            </span>
            <span style={dimmed}>
              <span style={dimChip(true, { padding: "0 10px" })}>Line</span>
              <span style={dimChip(false, { padding: "0 10px" })}>Candles</span>
            </span>
          </div>
          <div className="vx-tv vx-skel" style={{ borderRadius: 18 }} />
        </div>
        <div className="vx-stats">
          {[72, 56, 80, 64, 60].map((w) => (
            <span key={w} className="vx-stat" style={{ gap: 6 }}>
              <Blank look="skel" w={64} h={10} />
              <Blank look="skel" w={w} h={14} />
            </span>
          ))}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <Blank look="skel" w={150} h={20} />
          <Blank look="skel" h={10} r={0} />
          <Blank look="skel" w={240} h={12} />
        </div>
        <aside className="vx-side" aria-label="Order ticket">
          <div className="vx-ticket">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                minHeight: 36,
              }}
            >
              <h2
                style={{
                  margin: 0,
                  fontFamily: "var(--font-display)",
                  fontSize: 17,
                  lineHeight: 1.3,
                  fontWeight: 600,
                }}
              >
                Buy
              </h2>
              <Blank look="skel" w={52} h={32} r={9999} />
            </div>
            {["From", "To"].map((box) => (
              <div key={box} className="vx-ticket-box">
                <div style={{ display: "flex", alignItems: "center", fontSize: 13 }}>
                  <span style={{ color: "var(--ink-soft)" }}>{box}</span>
                  <span style={{ marginLeft: "auto" }}>
                    <Blank look="skel" w={56} h={12} />
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <Blank look="skel" w={104} h={40} r={9999} />
                  <span
                    style={{
                      flex: 1,
                      textAlign: "right",
                      fontSize: 26,
                      fontWeight: 500,
                      color: "var(--ink-muted)",
                    }}
                  >
                    0
                  </span>
                </div>
              </div>
            ))}
            <Blank look="skel" h={48} r={9999} />
          </div>
        </aside>
      </main>
      <Footer />
    </div>
  );
}

export function Trade({ id: path }: { id: string }) {
  const full = useMarket();
  // Each market as soon as its prices are in.
  const snapshot = full && tradeSnapshot(full);
  const rows = snapshot ? verticalRows(snapshot.splits) : [];
  // `/trade/star` is STAR: the address is read without case.
  const id = rows.find((each) => each.id.toLowerCase() === path.toLowerCase())?.id ?? path;
  const [denom, setDenom] = useState<"usd" | "stock">("usd");
  const [period, setPeriod] = useState<Period>("1D");
  const [mode, setMode] = useState<Mode>("line");
  const [shareMode, setShareMode] = useState<ShareMode>("line");
  const [view, setView] = useState<"chart" | "trade">("chart");
  const [tape, setTape] = useState({ head: "", flip: false });
  const [staking, setStaking] = useState(false);
  const showChart = useCallback(() => setView("chart"), []);
  const closeStake = useCallback(() => setStaking(false), []);
  const at = snapshot?.at ?? null;

  const row = rows.find((each) => each.id === id);
  const split = row?.split ?? "";
  const siblings = rows.filter((each) => each.split === split).map((each) => each.index);
  // With no USD price, prices are already in the Stock: the share chart is the one view.
  const inStock = denom === "stock" || !!row?.unit;
  // The last two arguments, `usd` and `twoWindows`: each chart reads USD candles, and a range
  // longer than a page as two windows at once.
  const day = useCandles(split, row ? [row.index] : [], "1D", at, true, true);
  const own = useCandles(
    split,
    row ? [row.index] : [],
    period,
    inStock || period === "1D" ? null : at,
    true,
    true,
  );
  const all = useCandles(split, siblings, period, inStock ? at : null, true, true);

  // Null while the day's candles load: the 24H High and Low wait for them.
  const dayBars = day?.[0] ? liveBars(chartBars(day[0], "1D", !row!.unit), row!.price) : day && [];
  const trade = full ? tradePage(full, id, dayBars) : "blank";
  // While shown, the page draws its Stock's sparklines from its market's overview (VER-119): read as
  // the page finds its vertical, and every 5 minutes. The chart hooks above run their effects first
  // in that render, so the chart's reads go out ahead of it.
  useEffect(() => (split ? market.readOverviews?.([split]) : undefined), [split]);
  // Sparklines for this Stock's verticals alone: the rows the page draws, so none before the page
  // has found its vertical. A market with no overview to give reads them, and as above, every chart
  // read takes a slot or waits ahead of any sparkline.
  const sparks = useSparks(
    typeof trade === "string" ? [] : trade.parts,
    at && Math.floor(at / 60_000),
    full?.overviews,
  );
  // Null until the split's trades are read: then a list, or "No trades yet."
  const tapeItems = snapshot ? market.trades(split) : null;
  const trades = snapshot && tapeItems ? tapeRows(tapeItems, rows, snapshot.at).slice(0, 5) : [];
  // A new first row slides the list down: the class flips only when the first row changes.
  const head = trades[0]?.key ?? "";
  if (head !== tape.head) setTape({ head, flip: !tape.flip });

  // The page is static, so the market fills it in once it starts in the browser.
  if (!snapshot || typeof trade === "string" || !row)
    return trade === "missing" ? <Missing what="Vertical" /> : <TradeBlank />;

  const { current, stock } = trade;
  const candles = (period === "1D" ? day : own)?.[0];
  const bars = candles && liveBars(chartBars(candles, period, !current.unit), current.price);
  const columns =
    all &&
    shareColumns(
      all,
      snapshot.splits.find((each) => each.id === split)!,
      period,
    );
  const legend = columns ? shareLegend(columns, trade.parts, id) : [];
  const held = snapshot.positions.flatMap((position) => {
    const card = positionView(position, snapshot.splits);
    return card?.id === id ? [card] : [];
  });
  const shown = inStock
    ? {
        value: current.price / current.stockPrice,
        price: trade.inStockText,
        change: trade.shareChangeText,
        changeColor: trade.shareChangeColor,
        note: `24H vs ${stock.ticker}`,
      }
    : {
        value: current.price,
        price: current.priceText,
        change: current.changeText,
        changeColor: current.changeColor,
        note: `24H · ${stock.ticker} ${stock.changeText}`,
      };

  return (
    <div className="vx-shell">
      <Nav back />
      <main className={`vx-page vx-split vx-view-${view}`}>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <LogoTile company={current.logoKey} size={44} shadow={false} />
            <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
              <h1
                style={{
                  margin: 0,
                  fontFamily: "var(--font-mono)",
                  fontSize: 16,
                  lineHeight: 1.3,
                  fontWeight: 400,
                  letterSpacing: "0.04em",
                }}
              >
                {current.label}
              </h1>
              <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                Inside {current.parent}
              </span>
            </div>
          </div>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "flex-end",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 4,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {/* A new denomination is not a price move, so it does not flash. */}
              <Flash
                key={denom}
                value={shown.value}
                text={shown.price}
                style={{
                  alignSelf: "flex-start",
                  padding: "0 4px",
                  marginLeft: -4,
                  borderRadius: 6,
                  fontSize: 28,
                  lineHeight: 1.15,
                  fontWeight: 500,
                }}
              />
              <span style={{ fontSize: 13 }}>
                <span style={{ color: shown.changeColor }}>{shown.change}</span>{" "}
                <span style={{ color: "var(--ink-muted)" }}>{shown.note}</span>
              </span>
            </div>
            <div
              role="group"
              aria-label="Price in"
              style={{
                display: current.unit ? "none" : "inline-flex",
                borderRadius: 9999,
                background: "var(--secondary)",
              }}
            >
              {(
                [
                  ["usd", "USD"],
                  ["stock", stock.ticker],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className="vx-pill"
                  aria-pressed={value === denom}
                  onClick={() => setDenom(value)}
                  style={{
                    ...pill,
                    ...choice(value === denom),
                    height: 36,
                    padding: "0 12px",
                    fontFamily: "var(--font-mono)",
                    fontSize: 12,
                    letterSpacing: "0.04em",
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div
          className="vx-on-chart"
          style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <div
              role="group"
              aria-label="Chart period"
              style={{ display: "inline-flex", borderRadius: 9999, background: "var(--secondary)" }}
            >
              {(Object.keys(PERIODS) as Period[]).map((label) => (
                <button
                  key={label}
                  type="button"
                  className="vx-pill"
                  aria-pressed={label === period}
                  onClick={() => setPeriod(label)}
                  style={{
                    ...pill,
                    ...choice(label === period),
                    height: 34,
                    width: 36,
                    padding: 0,
                    fontFamily: "var(--font-sans)",
                    fontSize: 12,
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            {/* In the Stock, the toggle switches the share chart between lines and stacked areas. */}
            <div
              role="group"
              aria-label="Chart type"
              style={{
                display: "inline-flex",
                borderRadius: 9999,
                background: "var(--secondary)",
              }}
            >
              {(inStock
                ? ([
                    ["line", "Line"],
                    ["area", "Area"],
                  ] as const)
                : ([
                    ["line", "Line"],
                    ["candles", "Candles"],
                  ] as const)
              ).map(([value, label]) => {
                const active = value === (inStock ? shareMode : mode);
                return (
                  <button
                    key={value}
                    type="button"
                    className="vx-pill"
                    aria-pressed={active}
                    onClick={() =>
                      inStock ? setShareMode(value as ShareMode) : setMode(value as Mode)
                    }
                    style={{
                      ...pill,
                      ...choice(active),
                      height: 34,
                      padding: "0 10px",
                      fontFamily: "var(--font-sans)",
                      fontSize: 12,
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          {inStock ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
              <ChartWait waiting={!columns}>
                <ShareChart
                  dataKey={split + period}
                  parts={trade.parts}
                  columns={columns ?? []}
                  selected={id}
                  ticker={stock.ticker}
                  mode={shareMode}
                />
              </ChartWait>
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <div
                  aria-hidden="true"
                  style={{
                    display: "grid",
                    gridTemplateColumns: LEGEND_COLUMNS,
                    gap: 8,
                    padding: "0 10px 4px",
                    fontSize: 12,
                    color: "var(--ink-muted)",
                  }}
                >
                  <span style={{ gridColumn: 3 }}>Vertical</span>
                  <span style={{ textAlign: "right" }}>Weight</span>
                  <span style={{ textAlign: "right" }}>Change</span>
                </div>
                {legend.map((each) => (
                  <Link
                    key={each.id}
                    className="vx-row"
                    href={`/trade/${each.id}`}
                    aria-current={each.id === id ? "page" : undefined}
                    style={{
                      display: "grid",
                      gridTemplateColumns: LEGEND_COLUMNS,
                      alignItems: "center",
                      gap: 8,
                      width: "100%",
                      minHeight: 40,
                      padding: "6px 10px",
                      boxSizing: "border-box",
                      borderRadius: 12,
                      fontSize: 13,
                      fontVariantNumeric: "tabular-nums",
                      background: each.background,
                    }}
                  >
                    <span style={{ color: "var(--ink-muted)" }}>{each.rank}</span>
                    <span
                      aria-hidden="true"
                      style={{ width: 10, height: 10, borderRadius: "50%", background: each.color }}
                    />
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: 12,
                        letterSpacing: "0.04em",
                      }}
                    >
                      {each.label}
                    </span>
                    <span style={{ textAlign: "right" }}>{each.shareText}</span>
                    <span style={{ textAlign: "right", color: each.moveColor }}>
                      {each.moveText}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          ) : (
            <ChartWait waiting={!bars}>
              <PriceChart
                dataKey={id + period}
                bars={bars ?? []}
                mode={mode}
                entry={held[0]?.entry ?? null}
              />
            </ChartWait>
          )}
        </div>

        <dl className="vx-on-chart vx-stats">
          {trade.stats.map((stat) => (
            <div key={stat.label} className="vx-stat">
              <dt className="vx-stat-key">{stat.label}</dt>
              <dd className="vx-stat-value" style={{ margin: 0, fontSize: 14, color: stat.color }}>
                {stat.value ?? <Blank look="skel" w={56} h={14} />}
              </dd>
            </div>
          ))}
        </dl>

        <aside className="vx-side" aria-label={`Trade ${current.label}`}>
          <div className="vx-on-trade">
            <Ticket snapshot={snapshot} id={id} onDone={showChart} />
          </div>
          {held.map((position) => (
            <section
              key={position.id}
              aria-label="What you hold"
              style={{
                padding: 14,
                display: "flex",
                flexDirection: "column",
                gap: 12,
                borderRadius: 18,
                background: "var(--card)",
              }}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "36px minmax(0, 1fr)",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <LogoTile company={position.logoKey} size={36} shadow={false} />
                <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                  <span style={{ fontFamily: "var(--font-display)", fontSize: 15 }}>You Hold</span>
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: 13,
                      letterSpacing: "0.04em",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {position.holdText}
                  </span>
                </span>
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                  gap: 8,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>Value</span>
                  <span style={{ fontSize: 14 }}>{position.valueText}</span>
                </span>
                <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>P&L</span>
                  {/* Costs come off the wallet's activity, which is still being read. */}
                  {position.pnlText === "-" && snapshot.activity === null ? (
                    <Blank look="skel" w={56} h={14} />
                  ) : (
                    <>
                      <span style={{ fontSize: 14, color: position.pnlColor }}>
                        {position.pnlText}
                      </span>
                      {position.stockPnlText && (
                        <span style={{ fontSize: 14, color: position.stockPnlColor }}>
                          {position.stockPnlText}
                        </span>
                      )}
                    </>
                  )}
                </span>
              </div>
            </section>
          ))}

          {!current.old && (
            <button
              type="button"
              className="vx-row vx-on-chart"
              onClick={() => setStaking(true)}
              style={{
                display: "grid",
                gridTemplateColumns: "36px minmax(0, 1fr) auto 16px",
                alignItems: "center",
                gap: 10,
                width: "100%",
                padding: "12px 14px",
                boxSizing: "border-box",
                border: 0,
                borderRadius: 18,
                cursor: "pointer",
                textAlign: "left",
                fontFamily: "var(--font-sans)",
                color: "var(--foreground)",
                background: "var(--card)",
              }}
            >
              <LogoTile company={stock.logo} size={36} shadow={false} />
              <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontFamily: "var(--font-display)", fontSize: 15 }}>
                    Deposit {stock.ticker}
                  </span>
                  {stock.paused && <PausedTag />}
                </span>
                <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                  {stock.paused
                    ? "This pool is paused for now."
                    : "Hold the stock. Earn trading fees."}
                </span>
              </span>
              <span
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-end",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <span style={{ fontSize: 15, fontWeight: 700, color: "var(--brand)" }}>
                  {stock.apyText}
                </span>
                <span style={{ fontSize: 11, color: "var(--ink-muted)" }}>APY</span>
              </span>
              <ChevronRight
                size={16}
                strokeWidth={1.75}
                aria-hidden="true"
                style={{ color: "var(--ink-muted)" }}
              />
            </button>
          )}

          <section
            className="vx-on-chart"
            aria-label={`Inside ${current.parent}`}
            style={{ display: "flex", flexDirection: "column", gap: 10 }}
          >
            <h2
              style={{
                margin: 0,
                fontFamily: "var(--font-display)",
                fontSize: 18,
                fontWeight: 400,
              }}
            >
              Inside{" "}
              <span
                style={{ fontFamily: "var(--font-mono)", fontSize: 15, letterSpacing: "0.04em" }}
              >
                {current.parent}
              </span>
              .
            </h2>
            <div aria-hidden="true" style={{ height: 8, display: "flex", gap: 4 }}>
              {trade.parts.map((part) => (
                <span key={part.id} style={{ flex: `${part.share} 1 0`, background: part.color }} />
              ))}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <div
                aria-hidden="true"
                style={{
                  display: "grid",
                  gridTemplateColumns: INSIDE_COLUMNS,
                  gap: 8,
                  padding: "0 10px 4px",
                  fontSize: 12,
                  color: "var(--ink-muted)",
                }}
              >
                <span style={{ gridColumn: 2 }}>Vertical</span>
                <span style={{ textAlign: "right" }}>Price</span>
                <span>Trend</span>
                <span style={{ textAlign: "right" }}>24H</span>
              </div>
              {trade.parts.map((part) => {
                const active = part.id === id;
                return (
                  <Link
                    key={part.id}
                    className="vx-row"
                    href={`/trade/${part.id}`}
                    aria-current={active ? "page" : undefined}
                    data-open-24h-backing={part.open24hBacking ?? undefined}
                    style={{
                      display: "grid",
                      gridTemplateColumns: INSIDE_COLUMNS,
                      alignItems: "center",
                      gap: 8,
                      width: "100%",
                      minHeight: 44,
                      padding: "8px 10px",
                      boxSizing: "border-box",
                      borderRadius: 12,
                      background: active ? "var(--row-active)" : "transparent",
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{ width: 10, height: 10, borderRadius: "50%", background: part.color }}
                    />
                    <span
                      style={{
                        minWidth: 0,
                        overflow: "hidden",
                        whiteSpace: "nowrap",
                        textOverflow: "ellipsis",
                        fontFamily: "var(--font-mono)",
                        fontSize: 12,
                        letterSpacing: "0.04em",
                      }}
                    >
                      {part.label}
                    </span>
                    <span
                      style={{
                        textAlign: "right",
                        fontSize: 13,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {part.priceText}
                    </span>
                    <svg viewBox="0 0 64 24" width="52" height="20" aria-hidden="true">
                      <path
                        d={sparks[part.id] ?? ""}
                        fill="none"
                        stroke={part.changeColor}
                        strokeWidth="1.5"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span
                      style={{
                        textAlign: "right",
                        fontSize: 13,
                        fontVariantNumeric: "tabular-nums",
                        color: part.changeColor,
                      }}
                    >
                      {part.changeText}
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        </aside>

        <section
          className="vx-on-chart"
          aria-labelledby="trades-title"
          style={{ display: "flex", flexDirection: "column", minWidth: 0 }}
        >
          <h2
            id="trades-title"
            style={{
              margin: 0,
              paddingBottom: 8,
              fontFamily: "var(--font-display)",
              fontSize: 18,
              fontWeight: 400,
            }}
          >
            Trades.
          </h2>
          <div className="vx-tape" style={{ height: 180 }} aria-busy={!tapeItems}>
            {!tapeItems &&
              [0, 1, 2].map((each) => (
                <span key={each} className="vx-tape-row">
                  <Blank look="skel" w={28} h={12} />
                  <Blank look="skel" w={90} h={12} />
                  <Blank look="skel" w={56} h={12} />
                  <Blank look="skel" w={24} h={12} />
                </span>
              ))}
            {tapeItems && !trades.length && (
              <p style={{ margin: 0, padding: "8px", fontSize: 13, color: "var(--ink-muted)" }}>
                No trades yet.
              </p>
            )}
            <div className={tape.flip ? "vx-tape-in-0" : "vx-tape-in-1"}>
              {trades.map((each) => (
                <Link key={each.key} className="vx-row vx-tape-row" href={`/trade/${each.id}`}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: each.color }}>
                    {each.side}
                  </span>
                  <span
                    style={{
                      minWidth: 0,
                      overflow: "hidden",
                      whiteSpace: "nowrap",
                      textOverflow: "ellipsis",
                      fontFamily: "var(--font-mono)",
                      fontSize: 12,
                      letterSpacing: "0.04em",
                    }}
                  >
                    {each.label}
                  </span>
                  <span style={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
                    {each.amountText}
                  </span>
                  <span
                    style={{
                      fontSize: 12,
                      textAlign: "right",
                      fontVariantNumeric: "tabular-nums",
                      color: "var(--ink-muted)",
                    }}
                  >
                    {each.ago}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </section>

        <section
          className="vx-on-chart"
          aria-labelledby="what-title"
          style={{ display: "flex", flexDirection: "column", gap: 10 }}
        >
          <h2
            id="what-title"
            style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: 18, fontWeight: 400 }}
          >
            What Is In It.
          </h2>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {trade.inside.map((item) => (
              <span
                key={item}
                style={{
                  padding: "4px 12px",
                  borderRadius: 9999,
                  background: "var(--secondary)",
                  fontSize: 13,
                  color: "var(--ink-soft)",
                }}
              >
                {item}
              </span>
            ))}
          </div>
        </section>
      </main>
      <Footer />
      <div className="vx-cta-bar vx-mobile">
        <div className="vx-cta-row">
          {(
            [
              ["chart", "Chart"],
              ["trade", "Trade"],
            ] as const
          ).map(([value, label]) => {
            const active = value === view;
            return (
              <button
                key={value}
                type="button"
                className="vt-btn vt-btn-lg vx-cta"
                aria-pressed={active}
                onClick={() => setView(value)}
                style={{
                  height: 48,
                  backgroundColor: active ? "var(--brand)" : "var(--secondary)",
                  color: active ? "var(--brand-foreground)" : "var(--ink-soft)",
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
      {staking && <StakeDialog snapshot={snapshot} split={split} onClose={closeStake} />}
    </div>
  );
}
