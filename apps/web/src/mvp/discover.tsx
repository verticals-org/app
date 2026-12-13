"use client";

// The canvas's Main (Discover) artboard.
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Blank, Flash, Footer, LogoTile, Nav, Tabs } from "./chrome";
import { market, useMarket } from "./data/index.ts";
import type { Snapshot, SplitSummary } from "./data/types.ts";
import { ChartWait, ShareChart, useCandles } from "./trade";
import {
  coverLists,
  coverStocks,
  current,
  DISCOVER_ROWS,
  discoverDrawn,
  type DiscoverOrder,
  discoverList,
  drawSparks,
  movers,
  moveText,
  overviewSparks,
  priceText,
  shareColumns,
  tapeRows,
  topYield,
  tradeView,
  type VerticalRow,
  verticalRows,
} from "./view.ts";

// Rows re-rank every 30 seconds, so a row does not move under the finger.
const RANK_MS = 30_000;
/** Each blank mover's name and parent widths while the market has not answered. */
const BLANK_MOVERS = [
  [48, 64],
  [72, 56],
  [56, 72],
  [64, 60],
] as const;
/** Each blank row's name and parent widths while the market has not answered. */
const BLANK_ROWS = [
  [72, 96],
  [56, 88],
  [80, 92],
  [104, 84],
  [64, 90],
  [76, 86],
  [60, 94],
  [88, 80],
] as const;
const FILTERS = [
  ["all", "All"],
  ["ai", "AI"],
  ["bigtech", "Big Tech"],
  ["chips", "Chips"],
  ["space", "Space"],
  ["crypto", "Crypto"],
  ["consumer", "Consumer"],
] as const;

/** A day of hourly closes barely moves in a few minutes, so sparklines are fetched this often. */
const SPARKS_MS = 5 * 60_000;

/** What Discover lists: in Real mode, each market as soon as its prices are in. */
const discoverSplits = (snapshot: Snapshot) => snapshot.early ?? snapshot.splits;

/**
 * The sparklines of the rows a screen draws. A row whose market has an overview draws from it, with
 * no read, and again as each new one lands (VER-119). A row whose market has none to give, a split
 * or a market whose overview read answered 404, reads its candles: fetched every five minutes, and
 * once for Discover and Trade together. A row that comes into view later is fetched then. A row that
 * leaves every screen before its fetch asks is not fetched. Each draws as it lands; one that failed
 * is asked again 3 s later, then twice as long after each failure up to a minute, and the others stay.
 */
export function useSparks(
  rows: VerticalRow[],
  minute: number | null,
  overviews: Snapshot["overviews"],
) {
  const window = minute === null ? null : Math.floor((minute * 60_000) / SPARKS_MS);
  const { paths, read } = overviewSparks(rows, overviews);
  // Real mode starts with no rows and adds each market's as its prices come in. The same rows in
  // another order ask nothing.
  const ids = [...new Set(read.map((row) => row.id))].sort().join(",");
  const [sparks, setSparks] = useState<Record<string, string>>({});
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (window === null || !ids) return;
    // This run draws its rows till the next run, which draws the ones still shown.
    const drawing = new AbortController();
    const { at } = market.getSnapshot();
    drawSparks(
      window,
      read,
      at,
      market.candles,
      (id, drawn) => setSparks((known) => ({ ...known, [id]: drawn })),
      () => setTries((n) => n + 1),
      drawing.signal,
    );
    return () => drawing.abort();
    // `ids` stands for `read`.
  }, [window, ids, tries]);
  return { ...sparks, ...paths };
}

function SortHeader({
  label,
  name,
  sort,
  order,
  setOrder,
}: {
  label: string;
  name: string;
  sort: "change" | "vol";
  order: DiscoverOrder;
  setOrder: (order: DiscoverOrder) => void;
}) {
  const active = order.sort === sort;
  // High to low, then low to high, then back to the biggest move.
  const next: DiscoverOrder = !active
    ? { ...order, sort, dir: "desc" }
    : order.dir === "desc"
      ? { ...order, dir: "asc" }
      : { ...order, sort: "move", dir: "desc" };
  return (
    <button
      type="button"
      className="vx-pill"
      aria-pressed={active}
      aria-label={`Sort by ${name}`}
      onClick={() => setOrder(next)}
      style={{
        justifySelf: "end",
        padding: 0,
        border: 0,
        background: "transparent",
        cursor: "pointer",
        font: "inherit",
        fontSize: 12,
        color: active ? "var(--foreground)" : "var(--ink-muted)",
      }}
    >
      {label}
      <span aria-hidden="true">{active ? (order.dir === "asc" ? " ↑" : " ↓") : ""}</span>
    </button>
  );
}

const COVER_TILE = 44;
/** Each blank cover row's name width while the market has not answered. */
const BLANK_COVER = [72, 48, 64] as const;

function CoverBlank() {
  return (
    <div className="vx-cover" role="status" aria-label="Loading featured stocks">
      <div className="vx-feature">
        <div className="vx-feature-head">
          <Blank look="skel" w={160} h={12} />
          <span style={{ display: "flex", gap: 8 }}>
            <Blank look="skel" w={44} h={44} r={9999} />
            <Blank look="skel" w={44} h={44} r={9999} />
          </span>
        </div>
        <div className="vx-feature-info">
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <Blank look="skel" w={COVER_TILE} h={COVER_TILE} r={12} />
            <span style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <Blank look="skel" w={80} h={14} />
              <Blank look="skel" w={128} h={11} />
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            {BLANK_COVER.map((w) => (
              <div key={w} className="vx-feature-row">
                <Blank look="skel" w={32} h={32} r={10} />
                <span style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <Blank look="skel" w={w} h={12} />
                  <Blank look="skel" w={48} h={3} r={0} />
                </span>
                <span
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-end",
                    gap: 6,
                  }}
                >
                  <Blank look="skel" w={64} h={13} />
                  <Blank look="skel" w={40} h={11} />
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="vx-feature-plot">
          <div className="vx-feature-chart">
            <span className="vx-skel vx-tv-wait" style={{ borderRadius: 12 }} />
          </div>
          <Blank look="skel" w={220} h={11} />
        </div>
      </div>
      <div className="vx-dots">
        <span
          className="vx-skel"
          style={{ width: 64, height: 6, margin: "9px 0", borderRadius: 9999 }}
        />
      </div>
    </div>
  );
}

/**
 * The Discover cover: one stock per slide, led by its best vertical. Its chart puts each
 * vertical's move against the stock on one axis, with the stock as a dashed 0% line.
 */
function Cover({
  tops,
  rows,
  splits,
  at,
  overviews,
}: {
  tops: VerticalRow[];
  rows: VerticalRow[];
  splits: SplitSummary[];
  at: number;
  overviews: Snapshot["overviews"];
}) {
  const [slide, setSlide] = useState(0);
  const n = slide % tops.length;
  const top = tops[n]!;
  const parts = rows.filter((row) => row.split === top.split);
  // Each slide draws its day from its market's overview, with no read (VER-119).
  const given = coverLists(
    overviews,
    top.split,
    parts.map((row) => row.index),
  );
  // A market with none to give reads its day. Plain candles: the chart shows no USD value, and a
  // plain day is one read per vertical, not two.
  const read = useCandles(
    top.split,
    parts.map((row) => row.index),
    "1D",
    given === undefined ? at : null,
    false,
  );
  const lists = given === undefined ? read : given;
  const split = splits.find((each) => each.id === top.split)!;
  const columns = lists ? shareColumns(lists, split, "1D") : [];
  const stock = tradeView(splits, top.id, null)!.stock;
  const show = (next: number) => setSlide((next + tops.length) % tops.length);

  return (
    <section aria-labelledby="feature-title" aria-roledescription="carousel" className="vx-cover">
      <div className="vx-feature">
        <div className="vx-feature-head">
          <p className="vx-feature-kicker">
            <span>{top.change > 0 ? `Top Gainer #${n + 1}` : "Top Mover"}</span>
            <span>
              {top.label} {top.changeText}
            </span>
          </p>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="vt-btn vt-btn-icon vt-btn-md"
              aria-label="Previous stock"
              onClick={() => show(n - 1)}
            >
              <ChevronLeft strokeWidth={1.75} />
            </button>
            <button
              type="button"
              className="vt-btn vt-btn-icon vt-btn-md"
              aria-label="Next stock"
              onClick={() => show(n + 1)}
            >
              <ChevronRight strokeWidth={1.75} />
            </button>
          </div>
        </div>
        <div className="vx-feature-info">
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <LogoTile company={stock.logo} size={COVER_TILE} shadow={false} />
            <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
              <h2
                id="feature-title"
                style={{
                  margin: 0,
                  overflow: "hidden",
                  whiteSpace: "nowrap",
                  textOverflow: "ellipsis",
                  fontFamily: "var(--font-mono)",
                  fontSize: 16,
                  lineHeight: 1.3,
                  fontWeight: 400,
                  letterSpacing: "0.04em",
                }}
              >
                {stock.name}
              </h2>
              <span
                style={{ fontSize: 13, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}
              >
                <span style={{ color: "var(--ink-muted)" }}>{stock.ticker}</span>{" "}
                {!top.unit && (
                  <>
                    <Flash
                      value={top.stockPrice}
                      text={priceText(top.stockPrice)}
                      style={{ padding: "0 3px", borderRadius: 4 }}
                    />{" "}
                  </>
                )}
                <span style={{ color: stock.changeColor }}>{stock.changeText}</span>
              </span>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            {[...parts]
              .sort((a, b) => b.share - a.share)
              .map((row) => (
                <Link
                  key={row.id}
                  className="vx-row vx-feature-row"
                  href={`/trade/${row.id}`}
                  style={{ background: row.id === top.id ? "var(--row-active)" : undefined }}
                >
                  <LogoTile company={row.logoKey} size={32} shadow={false} />
                  <span style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0 }}>
                    <span
                      style={{
                        overflow: "hidden",
                        whiteSpace: "nowrap",
                        textOverflow: "ellipsis",
                        fontFamily: "var(--font-mono)",
                        fontSize: 13,
                        letterSpacing: "0.04em",
                      }}
                    >
                      {row.label}
                    </span>
                    {/* The bar is the weight: the stock's verticals side by side, with no number. */}
                    <span
                      aria-hidden="true"
                      style={{
                        width: `${row.share}%`,
                        minWidth: 12,
                        height: 3,
                        background: row.color,
                      }}
                    />
                  </span>
                  <span
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "flex-end",
                      gap: 1,
                      whiteSpace: "nowrap",
                    }}
                  >
                    <Flash
                      value={row.price}
                      text={row.priceText}
                      style={{ padding: "0 3px", borderRadius: 4, fontSize: 14, fontWeight: 500 }}
                    />
                    <span style={{ fontSize: 12, color: row.changeColor }}>{row.changeText}</span>
                  </span>
                </Link>
              ))}
          </div>
        </div>
        <div className="vx-feature-plot">
          <ChartWait waiting={!lists} className="vx-feature-chart">
            <ShareChart
              dataKey={top.split + "1D"}
              parts={parts}
              columns={columns}
              selected={top.id}
              ticker={stock.ticker}
              mode="relative"
            />
          </ChartWait>
          <p className="vx-feature-note">
            0% is {stock.ticker} itself. A line above it beat the stock.
          </p>
        </div>
      </div>
      <div role="group" aria-label="Featured stocks" className="vx-dots">
        {tops.map((each, i) => (
          <button
            key={each.split}
            type="button"
            className="vx-dot"
            aria-label={`Show ${each.parent}`}
            aria-pressed={i === n}
            onClick={() => show(i)}
          >
            <span
              style={{
                width: i === n ? 24 : 8,
                background: i === n ? "var(--foreground)" : "var(--ink-muted)",
              }}
            />
          </button>
        ))}
      </div>
    </section>
  );
}

function Movers({
  id,
  title,
  empty,
  list,
  sparks,
  loading,
  onViewAll,
}: {
  id: string;
  title: string;
  empty: string;
  list: VerticalRow[];
  sparks: Record<string, string>;
  loading: boolean;
  onViewAll: () => void;
}) {
  return (
    <section aria-labelledby={id} className="vx-list" aria-busy={loading}>
      <div className="vx-sec-head">
        <h2 id={id} className="vx-h2">
          {title}
        </h2>
        <button type="button" className="vx-pill vx-view-all" onClick={onViewAll}>
          View All
        </button>
      </div>
      {loading &&
        BLANK_MOVERS.map(([a, b]) => (
          <div key={a} className="vx-mover-row" aria-hidden="true">
            <Blank look="skel" w={32} h={32} r={10} />
            <span style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <Blank look="skel" w={a} h={12} />
              <Blank look="skel" w={b} h={10} />
            </span>
            <span className="vx-skel vx-mover-spark" />
            <span
              style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6 }}
            >
              <Blank look="skel" w={64} h={13} />
              <Blank look="skel" w={96} h={11} />
            </span>
          </div>
        ))}
      {!loading && !list.length && (
        <p style={{ margin: 0, padding: "8px 0", fontSize: 13, color: "var(--ink-muted)" }}>
          {empty}
        </p>
      )}
      {list.map((row) => (
        <Link key={row.id} className="vx-row vx-mover-row" href={`/trade/${row.id}`}>
          <LogoTile company={row.logoKey} size={32} shadow={false} />
          <span style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
            <span
              style={{
                overflow: "hidden",
                whiteSpace: "nowrap",
                textOverflow: "ellipsis",
                fontFamily: "var(--font-mono)",
                fontSize: 13,
                letterSpacing: "0.04em",
              }}
            >
              {row.label}
            </span>
            <span
              style={{
                overflow: "hidden",
                whiteSpace: "nowrap",
                textOverflow: "ellipsis",
                fontSize: 12,
                color: "var(--ink-muted)",
              }}
            >
              {row.parent}
            </span>
          </span>
          <svg
            className="vx-mover-spark"
            viewBox="0 0 64 24"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path
              d={sparks[row.id] ?? ""}
              fill="none"
              stroke={row.changeColor}
              strokeWidth="1.5"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <span
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-end",
              gap: 1,
              whiteSpace: "nowrap",
            }}
          >
            <Flash
              value={row.price}
              text={row.priceText}
              style={{ padding: "0 3px", borderRadius: 4, fontSize: 14, fontWeight: 500 }}
            />
            <span style={{ fontSize: 12, color: row.changeColor }}>{moveText(row)}</span>
          </span>
        </Link>
      ))}
    </section>
  );
}

export function Discover() {
  const snapshot = useMarket();
  const splits = snapshot ? discoverSplits(snapshot) : [];
  const rows = verticalRows(current(splits));
  const [order, setOrder] = useState<DiscoverOrder>({ filter: "all", sort: "move", dir: "desc" });
  const [expanded, setExpanded] = useState(false);
  const [rank, setRank] = useState<{
    key: string;
    at: number;
    ids: string[];
    up: string[];
    cover: string[];
  } | null>(null);
  const [tape, setTape] = useState({ head: "", flip: false });

  // Which rows show and which have their 24H change and volume too: real mode adds each market as
  // its prices come in and fills those in after, ranking again as each lands.
  const known = rows
    .map((row) => (row.changeText === "—" ? "-" : "c") + (row.volText === "—" ? "-" : "v"))
    .join("");
  const key = order.filter + order.sort + order.dir + known;
  if (snapshot && (!rank || rank.key !== key || snapshot.at - rank.at > RANK_MS)) {
    const ids = (list: VerticalRow[]) => list.map((row) => row.id);
    setRank({
      key,
      at: snapshot.at,
      ids: ids(discoverList(rows, order)),
      up: ids(movers(rows, 1)),
      cover: ids(coverStocks(rows)),
    });
  }
  const byId = new Map(rows.map((row) => [row.id, row]));
  const ranked = (ids: string[] = []) => ids.flatMap((id) => byId.get(id) ?? []);
  const list = ranked(rank?.ids);
  // Live prices and moves, in the order ranked last.
  const gainers = ranked(rank?.up);
  const tops = ranked(rank?.cover);
  // While shown, Discover draws every market's sparklines and cover from its overview (VER-119).
  useEffect(() => market.readOverviews?.("all"), []);
  // Sparklines for the rows drawn alone: the ones listed, and the Top Gainers cards.
  const { shown, drawn } = discoverDrawn(list, gainers, expanded);
  const sparks = useSparks(
    drawn,
    snapshot && Math.floor(snapshot.at / 60_000),
    snapshot?.overviews,
  );
  // "View All" opens the full list, sorted by 24H change, and scrolls to it.
  const viewAll = () => {
    setOrder({ filter: "all", sort: "change", dir: "desc" });
    setExpanded(true);
    document.getElementById("verticals-title")?.scrollIntoView({ behavior: "smooth" });
  };

  const trades = snapshot ? tapeRows(snapshot.trades, rows, snapshot.at).slice(0, 6) : [];
  // A new first row slides the list down: the class flips only when the first row changes.
  const head = trades[0]?.key ?? "";
  if (head !== tape.head) setTape({ head, flip: !tape.flip });
  const yields = topYield(splits);
  const loading = rows.length === 0;

  return (
    <div className="vx-shell">
      <Nav active="discover" />
      <main className="vx-page">
        <div className="vx-hero">
          <h1
            style={{
              margin: 0,
              fontFamily: "var(--font-display)",
              fontSize: 22,
              lineHeight: 1.2,
              fontWeight: 400,
            }}
          >
            Discover <span style={{ fontWeight: 600, color: "var(--brand)" }}>Verticals</span>.
          </h1>
        </div>

        {loading || !snapshot ? (
          <CoverBlank />
        ) : (
          tops.length > 0 && (
            <Cover
              tops={tops}
              rows={rows}
              splits={splits}
              at={snapshot.at}
              overviews={snapshot.overviews}
            />
          )
        )}

        <div className="vx-discover">
          <section
            aria-labelledby="verticals-title"
            style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}
          >
            <h2 id="verticals-title" className="vx-h2" style={{ padding: 0 }}>
              All Verticals.
            </h2>
            <div
              role="group"
              aria-label="Filter verticals"
              className={loading ? "vx-chips vx-scroll vx-dim" : "vx-chips vx-scroll"}
            >
              {FILTERS.map(([id, label]) => {
                const active = id === order.filter;
                return (
                  <button
                    key={id}
                    type="button"
                    className="vx-pill"
                    aria-pressed={active}
                    onClick={() => setOrder({ ...order, filter: id })}
                    style={{
                      flex: "none",
                      height: 34,
                      padding: "0 12px",
                      border: 0,
                      borderRadius: 9999,
                      cursor: "pointer",
                      fontFamily: "var(--font-sans)",
                      fontSize: 13,
                      background: active ? "var(--brand)" : "var(--secondary)",
                      color: active ? "var(--brand-foreground)" : "var(--ink-soft)",
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <div aria-busy={loading}>
              <div className="vx-screen-grid vx-screen-head">
                <span>Vertical</span>
                <span style={{ textAlign: "right" }}>Price</span>
                <SortHeader
                  label="24H"
                  name="24H change"
                  sort="change"
                  order={order}
                  setOrder={setOrder}
                />
                <span>Trend</span>
                <SortHeader
                  label="Vol 24H"
                  name="24H volume"
                  sort="vol"
                  order={order}
                  setOrder={setOrder}
                />
              </div>
              {shown.map((row) => (
                <Link
                  key={row.id}
                  className="vx-row vx-screen-grid vx-screen-row"
                  data-open-24h-backing={row.open24hBacking ?? undefined}
                  href={`/trade/${row.id}`}
                >
                  <span className="vx-screen-main">
                    <LogoTile company={row.logoKey} size={32} shadow={false} />
                    <span style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                      <span
                        style={{
                          overflow: "hidden",
                          whiteSpace: "nowrap",
                          textOverflow: "ellipsis",
                          fontFamily: "var(--font-mono)",
                          fontSize: 13,
                          letterSpacing: "0.04em",
                        }}
                      >
                        {row.label}
                      </span>
                      <span
                        style={{
                          overflow: "hidden",
                          whiteSpace: "nowrap",
                          textOverflow: "ellipsis",
                          fontSize: 12,
                          color: "var(--ink-muted)",
                        }}
                      >
                        {row.parent}
                      </span>
                    </span>
                  </span>
                  <span className="vx-screen-price">
                    <span>
                      <Flash
                        value={row.price}
                        text={row.priceText}
                        style={{ padding: "0 3px", borderRadius: 4, fontSize: 14, fontWeight: 500 }}
                      />
                    </span>
                    <span style={{ fontSize: 13, color: row.changeColor }}>{row.changeText}</span>
                  </span>
                  <svg
                    className="vx-screen-spark"
                    viewBox="0 0 64 24"
                    width="64"
                    height="24"
                    aria-hidden="true"
                  >
                    <path
                      d={sparks[row.id] ?? ""}
                      fill="none"
                      stroke={row.changeColor}
                      strokeWidth="1.5"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <span className="vx-screen-more" style={{ textAlign: "right", fontSize: 13 }}>
                    {row.volText}
                  </span>
                </Link>
              ))}
              {loading &&
                BLANK_ROWS.map(([a, b]) => (
                  <div key={a} className="vx-screen-grid vx-screen-row" aria-hidden="true">
                    <span className="vx-screen-main">
                      <Blank look="skel" w={32} h={32} r={10} />
                      <span style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        <Blank look="skel" w={a} h={12} />
                        <Blank look="skel" w={b} h={10} />
                      </span>
                    </span>
                    <span className="vx-screen-price" style={{ gap: 6 }}>
                      <Blank look="skel" w={64} h={13} />
                      <Blank look="skel" w={40} h={11} />
                    </span>
                    <span className="vx-screen-spark">
                      <Blank look="skel" w={64} h={20} />
                    </span>
                    <span className="vx-screen-more">
                      <Blank look="skel" w={44} h={13} />
                    </span>
                  </div>
                ))}
              {!expanded && list.length > DISCOVER_ROWS && (
                <button
                  type="button"
                  className="vx-pill vx-show-more"
                  onClick={() => setExpanded(true)}
                >
                  Show All {list.length} Verticals
                </button>
              )}
            </div>
          </section>

          <div className="vx-lists">
            <Movers
              id="gainers-title"
              title="Top Gainers."
              empty="No vertical is up in the last 24H."
              list={gainers}
              sparks={sparks}
              loading={loading}
              onViewAll={viewAll}
            />
            <section aria-labelledby="yield-title" className="vx-list">
              <h2 id="yield-title" className="vx-h2">
                Top Yield.
              </h2>
              {loading &&
                [72, 64, 80].map((w) => (
                  <div key={w} className="vx-list-row" aria-hidden="true">
                    <Blank look="skel" w={28} h={28} r={8} />
                    <span style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <Blank look="skel" w={w} h={11} />
                      <Blank look="skel" w={72} h={10} />
                    </span>
                    <span
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "flex-end",
                        gap: 6,
                      }}
                    >
                      <Blank look="skel" w={44} h={13} />
                      <Blank look="skel" w={28} h={10} />
                    </span>
                  </div>
                ))}
              {yields.map((row) => (
                <Link key={row.id} className="vx-row vx-list-row" href="/earn">
                  <LogoTile company={row.logo} size={28} shadow={false} />
                  <span style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: 12,
                        letterSpacing: "0.04em",
                      }}
                    >
                      {row.ticker}
                    </span>
                    <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                      TVL {row.tvlText}
                    </span>
                  </span>
                  <span
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "flex-end",
                      gap: 1,
                    }}
                  >
                    <span style={{ fontSize: 14, fontWeight: 700, color: "var(--brand)" }}>
                      {row.apyText}
                    </span>
                    <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>APY</span>
                  </span>
                </Link>
              ))}
            </section>
            <section aria-labelledby="trades-title" className="vx-list">
              <h2 id="trades-title" className="vx-h2">
                Trades.
              </h2>
              <div className="vx-tape">
                {loading &&
                  [64, 52, 76, 58, 70, 60].map((w) => (
                    <div key={w} className="vx-tape-row" aria-hidden="true">
                      <Blank look="skel" w={28} h={12} />
                      <Blank look="skel" w={w} h={11} />
                      <Blank look="skel" w={56} h={12} />
                      <span style={{ justifySelf: "end" }}>
                        <Blank look="skel" w={20} h={10} />
                      </span>
                    </div>
                  ))}
                <div className={tape.flip ? "vx-tape-in-0" : "vx-tape-in-1"}>
                  {trades.map((trade) => (
                    <Link
                      key={trade.key}
                      className="vx-row vx-tape-row"
                      href={`/trade/${trade.id}`}
                    >
                      <span style={{ fontSize: 13, fontWeight: 700, color: trade.color }}>
                        {trade.side}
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
                        {trade.label}
                      </span>
                      <span style={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
                        {trade.amountText}
                      </span>
                      <span
                        style={{
                          fontSize: 12,
                          textAlign: "right",
                          fontVariantNumeric: "tabular-nums",
                          color: "var(--ink-muted)",
                        }}
                      >
                        {trade.ago}
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            </section>
          </div>
        </div>
      </main>
      <Footer />
      <Tabs active="discover" />
    </div>
  );
}
