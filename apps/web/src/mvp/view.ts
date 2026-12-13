// What the screens show: API-shaped data from the data layer, joined with the front-end metadata in
// stocks.ts and formatted the way the canvas formats it.
import type {
  Amount,
  BackingQuote,
  CandleItem,
  CandleQuery,
  Gate,
  Cash,
  Position,
  Price,
  Quote,
  QuoteRequest,
  Snapshot,
  SplitSummary,
  TapeItem,
} from "./data/types.ts";
import { moved, TEST_USD, USDC, USDC_MINT } from "./data/types.ts";
import { STOCKS } from "./stocks.ts";

const stockMeta = new Map(STOCKS.map((stock) => [stock.id, stock]));

/** Where a Stock is bought with USDC, on mainnet. */
export const jupiterUrl = (mint: string) => `https://jup.ag/swap?sell=${USDC_MINT}&buy=${mint}`;

/**
 * Real mode's split addresses, each with its Stock id in stocks.ts: data/index.ts fills it from
 * SPLITS. Sample splits are named by the Stock id itself.
 */
export const splitStocks = new Map<string, string>();

function stockOf(split: SplitSummary) {
  const stock = stockMeta.get(splitStocks.get(split.id) ?? split.id);
  // A receipt market on the same Stock replaced it, so its name says which one this is.
  return stock && split.generation === "old"
    ? { ...stock, name: `${stock.name} (Old)`, ticker: `${stock.ticker} (Old)` }
    : stock;
}

/** The splits open to new money: without those a receipt market replaced, which can only be left. */
export const current = (splits: SplitSummary[]) =>
  splits.filter((split) => split.generation !== "old");

/** A vertical's metadata, when stocks.ts lists the same number of verticals in the same order. */
const partOf = (split: SplitSummary, index: number) => {
  const stock = stockOf(split);
  return stock?.parts.length === split.verticals.length ? stock.parts[index] : undefined;
};

/** A token amount in whole tokens; nothing held reads 0. */
export const units = (value: Amount | undefined) =>
  value ? Number(value.amount) / 10 ** value.decimals : 0;
const num = (value: Price | null) => Number(value ?? 0);

/** A value in a Stock, for a split with no USD price. */
const inStock = (value: number, ticker: string) =>
  value.toLocaleString("en-US", { maximumSignificantDigits: 4 }) + " " + ticker;

/**
 * A token amount as Jupiter writes one: no trailing zeros, four significant digits under 1, and four or
 * more zeros after the point counted in subscript, so 0.00001234 reads "0.0₄1234".
 */
export function qty(value: number) {
  const abs = Math.abs(value);
  if (abs >= 1) return value.toLocaleString("en-US", { maximumFractionDigits: 4 });
  const [digits, exponent] = abs.toExponential(3).split("e");
  const zeros = -Number(exponent) - 1;
  if (zeros < 4)
    return abs === 0 ? "0" : value.toLocaleString("en-US", { maximumSignificantDigits: 4 });
  const small = String(zeros).replace(/\d/g, (d) => "₀₁₂₃₄₅₆₇₈₉"[Number(d)]);
  return `${value < 0 ? "-" : ""}0.0${small}${digits.replace(".", "").replace(/0+$/, "")}`;
}

/** `unit` is the Stock's ticker when the split has no USD price: the value is in that Stock. */
export function money(value: number, unit?: string) {
  if (unit) return inStock(value, unit);
  const text = Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return (value < 0 ? "-$" : "$") + text;
}

export function compact(value: number, unit?: string) {
  if (unit) {
    if (value >= 1e6) return (value / 1e6).toFixed(2) + "M " + unit;
    if (value >= 1e3) return (value / 1e3).toFixed(1) + "K " + unit;
    return inStock(value, unit);
  }
  if (value >= 1e9) return "$" + (value / 1e9).toFixed(2) + "B";
  if (value >= 1e6) return "$" + (value / 1e6).toFixed(2) + "M";
  if (value >= 1e3) return "$" + (value / 1e3).toFixed(1) + "K";
  return "$" + value.toFixed(0);
}

export function percent(value: number) {
  // Rounded first, so a tiny fall never reads "-0.0%".
  const rounded = Number(value.toFixed(1));
  return (rounded >= 0 ? "+" : "-") + Math.abs(rounded).toFixed(1) + "%";
}

export const tone = (value: number) => (value >= 0 ? "var(--brand)" : "var(--destructive)");

/** A 24H change, or a muted dash while it is not known: not a flat 0.0% (VER-13). */
const changeText = (value: number | null) => (value === null ? "—" : percent(value));
const changeColor = (value: number | null) => (value === null ? "var(--ink-muted)" : tone(value));

export const priceText = (value: number, unit?: string) =>
  unit
    ? inStock(value, unit)
    : value >= 10
      ? money(value)
      : "$" + (value < 0.0001 ? qty(value) : value.toFixed(4));

/**
 * What the split's prices show in. `per` is USD per whole Stock token, read off the TVL. With no USD
 * price, as on devnet, prices show in the Stock itself: `per` is 1 and `unit` is its ticker.
 */
function pricing(split: SplitSummary) {
  const usd = split.tvl.usd.value;
  const tvl = units(split.tvl.backing);
  if (usd !== null && tvl > 0) return { per: num(usd) / tvl, unit: undefined };
  return { per: 1, unit: stockOf(split)?.ticker };
}

/** A vertical's price in its split's pricing. */
const verticalPrice = (split: SplitSummary, vertical: SplitSummary["verticals"][number]) =>
  pricing(split).unit ? num(vertical.price_backing) : num(vertical.price_usd.value);

export type VerticalRow = ReturnType<typeof verticalRows>[number];

/** Every vertical with front-end metadata, in API order. Verticals stocks.ts does not know are left out. */
export function verticalRows(splits: SplitSummary[]) {
  return splits.flatMap((split) => {
    const stock = stockOf(split);
    if (!stock) return [];
    const { per, unit } = pricing(split);
    return split.verticals.map((vertical) => {
      const part = partOf(split, vertical.index);
      const price = verticalPrice(split, vertical);
      const change = num(vertical.change_24h_pct);
      const share = num(vertical.weight) * 100;
      const volume = vertical.volume_24h ? units(vertical.volume_24h) * per : 0;
      // The API's name is empty until it reads the mint's metadata.
      const name = vertical.name || part?.name || `${stock.ticker} ${vertical.index + 1}`;
      return {
        // A vertical stocks.ts does not describe is named by its Stock and place.
        id:
          (part?.id ?? `${stock.id}-${vertical.index + 1}`) +
          (split.generation === "old" ? "-old" : ""),
        split: split.id,
        /** Only a Sell goes through the app: a receipt market took its place. */
        old: split.generation === "old",
        index: vertical.index,
        stockPrice: per,
        unit,
        label: name.toUpperCase(),
        logoKey: part ? [part.logo].flat()[0]! : stock.logo,
        parent: stock.name.toUpperCase(),
        tags: stock.tags,
        search: [name, stock.name, stock.ticker, ...(part?.keys ?? []), ...(part?.inside ?? [])]
          .join(" ")
          .toLowerCase(),
        color: `var(--split-${vertical.index + 1})`,
        share,
        price,
        priceText: priceText(price, unit),
        change,
        // No 24h of history yet: no change to show, not a flat 0.0% (VER-13).
        open24hBacking: vertical.open_24h_backing,
        changeText: vertical.change_24h_pct === null ? "—" : percent(change),
        changeColor: vertical.change_24h_pct === null ? "var(--ink-muted)" : tone(change),
        volume,
        // Unread or unavailable: not a $0 day.
        volText: vertical.volume_24h ? compact(volume, unit) : "—",
      };
    });
  });
}

/**
 * The receipt market and vertical a trade page's id names, worked out before any market is read,
 * for the page's starter (VER-132). `receipts` pairs each market with its Stock, as RECEIPTS does.
 * The id is a vertical's own in stocks.ts (`STAR`) or its Stock's and place (`GOOGL-1`), read
 * without case, as `verticalRows` names them and the page reads them. Which of the two a market
 * uses depends on how many verticals it has, so this is a guess until the market is read: an id of
 * the form its market does not use shows no page. Null for any other id, an `-old` one included.
 */
export function pageVertical(
  id: string,
  receipts: readonly (readonly [market: string, stock: string])[],
) {
  const path = id.toLowerCase();
  for (const [market, name] of receipts) {
    const stock = stockMeta.get(name);
    if (!stock) continue;
    const own = stock.parts.findIndex((part) => part.id.toLowerCase() === path);
    if (own >= 0) return { market, vertical: own };
    const prefix = stock.id.toLowerCase() + "-";
    const place = path.startsWith(prefix) ? path.slice(prefix.length) : "";
    if (/^[1-9]\d?$/.test(place)) return { market, vertical: Number(place) - 1 };
  }
  return null;
}

export type DiscoverOrder = {
  filter: string;
  /** `move` is the biggest 24H move first, up or down. */
  sort: "move" | "change" | "vol";
  dir: "asc" | "desc";
};

export function discoverList(rows: VerticalRow[], { filter, sort, dir }: DiscoverOrder) {
  const list = rows.filter((row) => filter === "all" || row.tags.includes(filter));
  const value = (row: VerticalRow) =>
    sort === "move" ? Math.abs(row.change) : sort === "change" ? row.change : row.volume;
  const sign = sort === "move" || dir === "desc" ? -1 : 1;
  return list.sort((a, b) => sign * (value(a) - value(b)));
}

/** Top Gainers (`dir` 1) or Top Losers (-1): only verticals that moved that way in 24H, biggest first. */
export function movers(rows: VerticalRow[], dir: 1 | -1, limit = 4) {
  return rows
    .filter((row) => dir * row.change > 0)
    .sort((a, b) => dir * (b.change - a.change))
    .slice(0, limit);
}

/** All Verticals opens on this many rows, so Top Yield and Trades stay close on a phone. */
export const DISCOVER_ROWS = 10;

/**
 * What Discover draws of its ranked list and Top Gainers: the rows it lists, the first
 * `DISCOVER_ROWS` until the list is opened in full, and every row drawn with a sparkline, which are
 * those and the Top Gainers cards.
 */
export function discoverDrawn(list: VerticalRow[], gainers: VerticalRow[], expanded: boolean) {
  const shown = expanded ? list : list.slice(0, DISCOVER_ROWS);
  return { shown, drawn: [...shown, ...gainers] };
}

/** A mover's 24H move: the price change, then the percent, as in "+$0.0424 (32.5%)". */
export function moveText(row: VerticalRow) {
  const moved = row.price - row.price / (1 + row.change / 100);
  const sign = moved >= 0 ? "+" : "-";
  return `${sign}${priceText(Math.abs(moved), row.unit)} (${Math.abs(row.change).toFixed(1)}%)`;
}

/** The Discover cover's slides: each stock once, led by its best vertical, best 24H move first. */
export function coverStocks(rows: VerticalRow[], limit = 5) {
  const seen = new Set<string>();
  return [...rows]
    .sort((a, b) => b.change - a.change)
    .filter((row) => !seen.has(row.split) && seen.add(row.split))
    .slice(0, limit);
}

export function search(rows: VerticalRow[], text: string) {
  const query = text.trim().toLowerCase();
  return rows.filter((row) => row.search.includes(query));
}

function ago(ms: number) {
  const seconds = Math.round(ms / 1000);
  if (seconds < 1) return "now";
  if (seconds < 60) return seconds + "s";
  if (seconds < 3600) return Math.floor(seconds / 60) + "m";
  return Math.floor(seconds / 3600) + "h";
}

/** `at` is the moment the ages count from: the snapshot's time. */
export function tapeRows(trades: TapeItem[], rows: VerticalRow[], at: number) {
  return trades.flatMap((trade) => {
    const row = rows.find((each) => each.split === trade.split && each.index === trade.vertical);
    if (!row) return [];
    const buy = trade.side === "buy";
    return [
      {
        key: trade.signature,
        id: row.id,
        side: buy ? "Buy" : "Sell",
        color: tone(buy ? 1 : -1),
        label: row.label,
        amountText: money(units(trade.gross_backing) * row.stockPrice, row.unit),
        ago: ago(at - trade.block_time),
      },
    ];
  });
}

/**
 * Chart and sparkline reads out at once, across every screen and every call: the API runs two candle
 * or stats reads at a time (VER-98) and refuses one that waits too long for its turn. A slow one is
 * let out of the count.
 */
const CANDLES_AT_ONCE = 2;
/**
 * A request still out this long is slow: it hands its slot on and goes on outside the count. The
 * API ends every read by 5 s, its wait for a turn included, so this lets out only a read the API
 * has already ended, such as one on a stalled connection: the API still runs no more than two of a
 * tab's reads at once. A shorter time would trip on a healthy but busy API, where a read can wait
 * 2 s for its turn and then run for more than 1 s, and each tab would put four reads at the API in
 * the five-minute bursts.
 */
export const SLOW_MS = 5_500;
let candlesOut = 0;
/** Reads waiting for one of those slots, in the order they asked, each with its split. */
const waiting: { chart: boolean; split: string; go: () => void }[] = [];
/** How many requests each split has out slow. */
const slowOut = new Map<string, number>();

/** Counts one more, or one fewer, of `split`'s requests out slow. */
function slowBy(split: string, by: 1 | -1) {
  const count = (slowOut.get(split) ?? 0) + by;
  if (count) slowOut.set(split, count);
  else slowOut.delete(split);
}

/**
 * Gives a slot to the next read waiting, or frees it. First come first served, a chart's read
 * before any sparkline's. While a split has a request out slow, its reads wait behind every other
 * split's: a busy or broken market holds up its own charts and sparklines alone.
 */
function handOn() {
  const rank = ({ chart, split }: (typeof waiting)[number]) =>
    (slowOut.has(split) ? 2 : 0) + (chart ? 0 : 1);
  let next = -1;
  waiting.forEach((each, i) => {
    if (next < 0 || rank(each) < rank(waiting[next]!)) next = i;
  });
  if (next < 0) candlesOut--;
  else waiting.splice(next, 1)[0]!.go();
}

/**
 * The gate for one split's chart or sparkline requests. Each request runs once a slot is free, and
 * hands the slot on as soon as it settles, or once it is slow. A retry's wait holds no slot: the
 * market's candles take a turn for each request.
 */
const slot =
  (chart: boolean) =>
  (split: string): Gate =>
  async (read) => {
    if (candlesOut < CANDLES_AT_ONCE) candlesOut++;
    else await new Promise<void>((go) => waiting.push({ chart, split, go }));
    let slow = false;
    const timer = setTimeout(() => {
      slow = true;
      slowBy(split, 1);
      handOn();
    }, SLOW_MS);
    try {
      return await read();
    } finally {
      clearTimeout(timer);
      if (slow) slowBy(split, -1);
      else handOn();
    }
  };
const chartSlot = slot(true);
const sparkSlot = slot(false);

/**
 * Each chart series fetched, by split, vertical, period and whether it is in USD: its first bar, its
 * candles, and `full`, the first bar of the last read of its whole period. A plain series has no
 * USD prices, so it is never handed to a chart that draws them.
 */
type Series = { from: number; full: number; list: CandleItem[] };
const chartSeries = new Map<string, Series>();

/**
 * How long a closed candle is still read again at each rollover. The API serves only finalized
 * trades and states no bound on how late one may be indexed: this is the allowance the wallet
 * activity read gives late events (`LATE` in `data/real.ts`).
 */
const SETTLE_MS = 10 * 60_000;
/** The most candles a short read asks for: one request at any interval, where the smallest USD page holds 48. */
const SHORT_READ_CANDLES = 48;
/** A series joined from short reads is read whole again once its first bar is this many bars on, */
const FULL_READ_BARS = 15;
/** or this long on, whichever comes sooner. */
const FULL_READ_MS = 3_600_000;

/**
 * Where a rollover's short read of a held series starts (VER-131): at the newest candle held, less
 * the overlap. Null when the whole period is to be read.
 *
 * The overlap is every candle that had not been closed for `SETTLE_MS` when it was last read: 10
 * candles on 1m, 2 on 5m, 1 on 1h and 1d. The newest candle held was still open then, and a trade
 * in a candle before it may not have been served yet. A candle closed for longer is taken as
 * settled. No extra candle is read for `fill`: the API gives every bucket of a window a candle, and
 * one with no trade repeats the close before it, from before the window too.
 *
 * The whole period is read when no candle is held, when the series held is from a later bar (the
 * clock went back), when the short read would ask for more than `SHORT_READ_CANDLES`, and as a
 * safety net at every `FULL_READ_BARS`th bar or once `FULL_READ_MS` has passed, whichever comes
 * sooner: for a candle the API changed later than the overlap covers, and for a tab hidden for
 * long. That is every 15 minutes on 1H and every hour, the 4th bar, on 1D. The longer periods'
 * bars are 2 hours or more, so they read the whole period at every bar.
 */
function shortFrom(held: Series | undefined, period: Period, query: CandleQuery) {
  const newest = held?.list.at(-1)?.bucket;
  if (newest === undefined || held!.from > query.from) return null;
  if (query.from - held!.full >= Math.min(FULL_READ_BARS * barMs(period), FULL_READ_MS))
    return null;
  const step = INTERVALS[query.interval];
  const from = newest - Math.max(1, Math.ceil(SETTLE_MS / step)) * step;
  return query.to - from > SHORT_READ_CANDLES * step ? null : from;
}

/**
 * A chart's candles over `period` to `at`, one list per vertical, in order. A series already read
 * from the same first bar is not read again, so asking again after a failure reads only the series
 * that failed. A series held from an earlier bar is read from its newest candles on and joined to
 * what is held (`shortFrom`): the candles a read of the whole period gives. A read that fails
 * changes nothing held. Rejects if any series failed; the others are kept for the next ask. A chart that
 * shows no USD value asks with `usd` false: one page of up to 1,500 candles, where USD pages hold 192.
 * With `twoWindows`, a series longer than one USD page is asked for as two windows at once, not a
 * page and then its cursor: the same candles. A 1D series is then two requests out together, with
 * no turn between them for a sparkline to take. A second window longer than a page (1M, 1Y and
 * ALL), or a window the API cuts short past 16,384 receipt events, is still read a page at a time:
 * long periods are VER-112 (https://linear.app/verticalstrade/issue/VER-112).
 */
export async function chartLists(
  split: string,
  verticals: number[],
  period: Period,
  at: number,
  candles: (
    query: CandleQuery,
    each: Gate,
    signal?: AbortSignal,
    twoWindows?: boolean,
  ) => Promise<CandleItem[]>,
  signal?: AbortSignal,
  usd = true,
  twoWindows = false,
) {
  const query = { ...periodQuery(period, at), usd };
  const settled = await Promise.allSettled(
    verticals.map(async (vertical) => {
      const key = `${split}/${vertical}/${period}/${usd ? "usd" : "plain"}`;
      const known = chartSeries.get(key);
      if (known?.from === query.from) return known.list;
      const series = { split, vertical, ...query };
      const short = shortFrom(known, period, series);
      const read = await candles(
        short === null ? series : { ...series, from: short },
        chartSlot(split),
        signal,
        twoWindows,
      );
      // Kept unless the chart went as it landed, or a read from a later bar landed first.
      signal?.throwIfAborted();
      // A short read is joined to the candles held: the ones before the period's new first bar
      // go, and the read takes the place of every candle from its own start on.
      const list =
        short === null
          ? read
          : [
              ...known!.list.filter((each) => each.bucket >= query.from && each.bucket < short),
              ...read,
            ];
      if (!((chartSeries.get(key)?.from ?? -Infinity) > query.from))
        chartSeries.set(key, {
          from: query.from,
          full: short === null ? query.from : known!.full,
          list,
        });
      return list;
    }),
  );
  return settled.map((each) => {
    if (each.status === "rejected") throw each.reason;
    return each.value;
  });
}

/**
 * Each row's sparkline: the day to `at`, hourly, in USD and gap-free like the charts, or in the
 * Stock when the split has no USD price. Asked for two at a time with every other call's and the
 * charts', in the order `handOn` gives, each handed to `onPath` as it lands. A row whose candles
 * fail is left out, so a screen can ask for it again. Once `signal` aborts, nothing more is asked
 * for.
 */
export async function sparkPaths(
  rows: VerticalRow[],
  at: number,
  candles: (query: CandleQuery, each: Gate, signal?: AbortSignal) => Promise<CandleItem[]>,
  onPath?: (id: string, path: string) => void,
  signal?: AbortSignal,
) {
  const day = { interval: "1h", from: at - 86_400_000, to: at, usd: true, fill: true } as const;
  const paths: Record<string, string> = {};
  await Promise.all(
    rows.map(async (row) => {
      try {
        // Each request takes a slot; a retry's wait leaves it for another row.
        const list = await candles(
          { split: row.split, vertical: row.index, ...day },
          sparkSlot(row.split),
          signal,
        );
        paths[row.id] = sparkPath(sparkCloses(list, !row.unit));
        onPath?.(row.id, paths[row.id]!);
      } catch {
        // Left out: the screen asks for this row again.
      }
    }),
  );
  return paths;
}

/**
 * Each row's last sparkline fetch: the five-minute window it was fetched in, its path (null once it
 * failed or was dropped) and its controller. `drawing` counts the screens that draw the row, and
 * `sent` says a request of the fetch has gone out. `fails` counts the fetches of the row in the
 * window that failed before this one, and once this one has failed too, `again` is when the row may
 * be fetched again. `before` is the failed fetch this one follows, till this one sends. Shared by
 * every screen that shows them.
 */
type Spark = {
  window: number;
  path: Promise<string | null>;
  stop: AbortController;
  drawing: number;
  sent: boolean;
  fails: number;
  again?: number;
  before?: Spark;
};
const sparkCache = new Map<string, Spark>();

/**
 * Takes out `id`'s fetch `spark`, dropped before it sent or stopped, if it is still the row's. The
 * failed fetch it follows goes back in its place, so the row keeps its count of failures and its
 * wait: the next ask fetches again, at once, as the next fetch after that failure.
 */
function unfetch(id: string, spark: Spark) {
  if (sparkCache.get(id) !== spark) return;
  if (spark.before) sparkCache.set(id, spark.before);
  else sparkCache.delete(id);
}

/**
 * A row whose sparkline failed is fetched again this much later, and twice as much later after each
 * fetch in the same five minutes that fails again, up to `SPARKS_AGAIN_MAX_MS`. A refusal that
 * passes is soon over, while a broken market costs a few reads a minute.
 */
const SPARKS_AGAIN_MS = 3_000;
const SPARKS_AGAIN_MAX_MS = 60_000;

/**
 * The sparklines of the rows a screen draws, in `window`, each to `at`. Each row is fetched once per
 * window: a row that comes into view later is fetched alone, and one another screen fetched is reused.
 * A row whose fetch failed is fetched again once its `again` has come, by whichever screen asks
 * first; till then every screen reuses the failed fetch. The screen draws them till `drawing`
 * aborts, or for good without it. A fetch that has sent no request when its turn comes, while no
 * screen draws its row, is dropped there: the row is fetched again if it comes back. A fetch that
 * has sent one is left to land, and its path kept.
 */
export function sparksFor(
  window: number,
  rows: VerticalRow[],
  at: number,
  candles: (query: CandleQuery, each: Gate, signal?: AbortSignal) => Promise<CandleItem[]>,
  drawing?: AbortSignal,
) {
  return sparkFetches(window, rows, at, candles, drawing).map(
    ([id, spark]) => [id, spark.path] as const,
  );
}

/** `sparksFor`'s fetches, each with its row's id. */
function sparkFetches(
  window: number,
  rows: VerticalRow[],
  at: number,
  candles: (query: CandleQuery, each: Gate, signal?: AbortSignal) => Promise<CandleItem[]>,
  drawing?: AbortSignal,
) {
  // Every screen draws the same window, so a fetch from another is drawn nowhere: it asks for
  // nothing more. A hidden tab's fetches wait for the tab, so shown in a later window it asks for
  // each sparkline once, not once for each window.
  for (const known of sparkCache.values()) if (known.window !== window) known.stop.abort();
  const drawn = [...new Map(rows.map((row) => [row.id, row])).values()];
  const now = Date.now();
  const missing = drawn.filter((row) => {
    const known = sparkCache.get(row.id);
    return known?.window !== window || (known.again !== undefined && known.again <= now);
  });
  const landed = new Map<string, (path: string | null) => void>();
  for (const row of missing) {
    const known = sparkCache.get(row.id);
    const failed = known?.window === window && known.again !== undefined ? known : undefined;
    sparkCache.set(row.id, {
      window,
      path: new Promise((resolve) => landed.set(row.id, resolve)),
      stop: new AbortController(),
      drawing: 0,
      sent: false,
      fails: failed ? failed.fails + 1 : 0,
      before: failed,
    });
  }
  const sparks = drawn.map((row) => [row.id, sparkCache.get(row.id)!] as const);
  // Each row is drawn here before its fetch starts, since a fetch can get its turn at once.
  if (!drawing?.aborted)
    for (const [, spark] of sparks) {
      spark.drawing++;
      drawing?.addEventListener("abort", () => spark.drawing--, { once: true });
    }
  for (const row of missing) {
    const spark = sparkCache.get(row.id)!;
    const land = landed.get(row.id)!;
    // Each request of the fetch waits for its turn. The first asks only if a screen still draws
    // the row; else the fetch stops there, asks nothing, and hands the turn on.
    const ask: typeof candles = (query, each, signal) =>
      candles(
        query,
        (read) =>
          each(async () => {
            if (!spark.sent && !spark.drawing) {
              unfetch(row.id, spark);
              spark.stop.abort();
              throw spark.stop.signal.reason;
            }
            spark.sent = true;
            spark.before = undefined;
            return read();
          }),
        signal,
      );
    const landPath = (_: string, path: string) => {
      spark.fails = 0;
      land(path);
    };
    void sparkPaths([row], at, ask, landPath, spark.stop.signal).then((paths) => {
      if (row.id in paths) return;
      // A failed fetch is kept, with when the row may be fetched again. One stopped, as dropped or
      // for a later window, is not: the next ask fetches again.
      if (!spark.stop.signal.aborted)
        spark.again =
          Date.now() + Math.min(SPARKS_AGAIN_MS * 2 ** spark.fails, SPARKS_AGAIN_MAX_MS);
      else unfetch(row.id, spark);
      land(null);
    });
  }
  return sparks;
}

/**
 * One run of a screen's sparklines: `sparksFor`'s rows, each handed to `onPath` as it lands. Once a
 * row has failed, `again` is called once, when the soonest of the failed rows may be fetched again
 * (3 s after a fetch that was stopped). Nothing more is handed on, or called, once `drawing` aborts.
 */
export function drawSparks(
  window: number,
  rows: VerticalRow[],
  at: number,
  candles: (query: CandleQuery, each: Gate, signal?: AbortSignal) => Promise<CandleItem[]>,
  onPath: (id: string, path: string) => void,
  again: () => void,
  drawing: AbortSignal,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let soonest = Infinity;
  drawing.addEventListener("abort", () => clearTimeout(timer), { once: true });
  for (const [id, spark] of sparkFetches(window, rows, at, candles, drawing))
    void spark.path.then((drawn) => {
      if (drawing.aborted) return;
      if (drawn !== null) return onPath(id, drawn);
      const due = spark.again ?? Date.now() + SPARKS_AGAIN_MS;
      if (due >= soonest) return;
      soonest = due;
      clearTimeout(timer);
      timer = setTimeout(again, Math.max(0, due - Date.now()));
    });
}

/**
 * A sparkline's closes, oldest first: in USD, or in the Stock without `usd`. As on the charts, an
 * hour with no USD price is left out, not drawn at $0.
 */
export function sparkCloses(candles: CandleItem[], usd: boolean) {
  return candles.flatMap((candle) => {
    const close = usd ? candle.usd_close : candle.close;
    return close === null ? [] : [Number(close)];
  });
}

/**
 * The sparklines of `rows` drawn from their markets' overviews (ADR-0016): each is the path
 * `sparkPaths` draws from the same hours' candles, in USD, or in the Stock without a USD price, with
 * no read. `read` holds the rows whose market has no overview to give, which read their candles as
 * before. A row whose market's first overview is still out is in neither.
 */
export function overviewSparks(rows: VerticalRow[], overviews: Snapshot["overviews"]) {
  const paths: Record<string, string> = {};
  const read: VerticalRow[] = [];
  for (const row of rows) {
    const overview = overviews?.[row.split];
    if (overview === undefined) read.push(row);
    if (!overview) continue;
    const vertical = overview.hourly.verticals.find((each) => each.index === row.index);
    const closes = (row.unit ? vertical?.close : vertical?.usd_close) ?? [];
    paths[row.id] = sparkPath(closes.flatMap((close) => (close === null ? [] : [Number(close)])));
  }
  return { paths, read };
}

/**
 * A cover slide's day for `verticals` of `split`, from the market's overview (ADR-0016), with no
 * read: each vertical's five-minute closes from the first of its 96 quarter hours, which the
 * overview's own clock sets. The buckets before that bar are dropped. Null while the market's first
 * overview is out; undefined when it has none to give, and the cover reads candles as before.
 */
export function coverLists(
  overviews: Snapshot["overviews"],
  split: string,
  verticals: number[],
): Close[][] | null | undefined {
  const overview = overviews?.[split];
  if (!overview) return overview;
  const { to, buckets, verticals: series } = overview.five_minute;
  // The bar the API's current five minutes is in closes the day, as the chart's bar at `at` does.
  const { from } = periodQuery("1D", to - INTERVALS[PERIODS["1D"].interval]);
  return verticals.map((index) => {
    const closes = series.find((each) => each.index === index)?.close ?? [];
    return buckets.flatMap((bucket, i) =>
      bucket >= from && closes[i] !== undefined ? [{ bucket, close: closes[i] }] : [],
    );
  });
}

/** An SVG path for a 64 by 24 sparkline, 2px clear of the top and bottom. */
export function sparkPath(values: number[]) {
  // One candle, as on a quiet devnet day, draws a flat line.
  const points = values.length === 1 ? [values[0]!, values[0]!] : values;
  const max = Math.max(...points);
  const min = Math.min(...points);
  return points
    .map((value, i) => {
      const x = (i / (points.length - 1)) * 64;
      const y = 2 + ((max - value) / (max - min || 1)) * 20;
      return (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
    })
    .join("");
}

/**
 * The API's APY, compounded, on a whole stake, since the part kept aside earns nothing. Null while
 * the pool has earned no fees in the last 24H: there is no rate to show or project, and a zero
 * reads as broken. Every pool is staking mode 1.
 */
export function apy(split: SplitSummary) {
  return Number(split.fee_apy_pct ?? 0) / 100 || null;
}

function yieldText(value: number | null) {
  if (value === null) return "—";
  const text = (value * 100).toFixed(1);
  // A pool earning a little still earns.
  return text === "0.0" ? "<0.1%" : text + "%";
}

export function topYield(splits: SplitSummary[], limit = 5) {
  return current(splits)
    .flatMap((split) => {
      const stock = stockOf(split);
      if (!stock) return [];
      const value = apy(split);
      const { per, unit } = pricing(split);
      return [
        {
          id: split.id,
          ticker: stock.ticker,
          logo: stock.logo,
          apy: value,
          apyText: yieldText(value),
          tvlText: compact(units(split.tvl.backing) * per, unit),
        },
      ];
    })
    .sort((a, b) => (b.apy ?? 0) - (a.apy ?? 0))
    .slice(0, limit);
}

const YEAR = 365 * 86_400_000;

/** The Stock's 24H move, from its verticals: N of each make one Stock, then and now. */
function stockChange(split: SplitSummary) {
  let now = 0;
  let then = 0;
  for (const vertical of split.verticals) {
    const price = verticalPrice(split, vertical);
    now += price;
    then += price / (1 + num(vertical.change_24h_pct) / 100);
  }
  return then > 0 ? (now / then - 1) * 100 : 0;
}

/**
 * Staking mode 1: the share of a deposit's value the pool takes. The pool holds each vertical at its
 * opening weight, so it takes full sets up to the vertical it is shortest of, the one whose price
 * share has fallen furthest below its opening weight. Null while a weight is missing, as in an empty
 * pool, where the quote tells instead.
 */
function poolTakes(split: SplitSummary) {
  let take = 1;
  for (const vertical of split.verticals) {
    const opening = num(vertical.opening_weight);
    const weight = num(vertical.weight);
    if (!(opening > 0) || !(weight > 0)) return null;
    take = Math.min(take, weight / opening);
  }
  return take;
}

/**
 * What a split's pause flags stop, as the contract's guards read them: the whole-split pause stops
 * everything; `trading_paused` stops buys and sells, `staking_paused` deposits and withdrawals.
 */
export const pauses = ({ status }: SplitSummary) => ({
  all: status.paused,
  trades: status.paused || status.trading_paused,
  deposits: status.paused || status.staking_paused,
});

export type EarnRow = ReturnType<typeof earnRows>[number];

/** Every Stock's pool with the wallet's stake in it, highest APY first. */
export function earnRows(snapshot: Snapshot) {
  const stakes = new Map(snapshot.wallet?.stakes.map((stake) => [stake.split, stake]));
  return snapshot.splits
    .flatMap((split) => {
      const stock = stockOf(split);
      if (!stock) return [];
      const { per: price, unit } = pricing(split);
      const change = stockChange(split);
      const value = apy(split);
      const stake = stakes.get(split.id) ?? null;
      const staked = stake ? units(stake.value) : 0;
      const fees = stake?.fees ? units(stake.fees) : 0;
      // Fees grow on what went in; before that is counted, on what it is worth.
      const deposited = stake?.deposited ? units(stake.deposited) : staked;
      const receipt = stake?.receipt ? units(stake.receipt) : 0;
      const receipts = split.generation === "receipt";
      const shares = stake ? units(stake.lp) : 0;
      const held = snapshot.wallet?.tokens[split.backing.mint];
      const tvlTokens = units(split.tvl.backing);
      return [
        {
          id: split.id,
          name: stock.name,
          ticker: stock.ticker,
          logo: stock.logo,
          mint: split.backing.mint,
          decimals: split.backing.decimals,
          price,
          unit,
          priceText: priceText(price, unit),
          change,
          changeText: percent(change),
          changeColor: tone(change),
          apy: value,
          apyText: yieldText(value),
          tvlTokens,
          tvlText: compact(tvlTokens * price, unit),
          tvlTokensText:
            tvlTokens.toLocaleString("en-US", { maximumFractionDigits: 0 }) + " " + stock.ticker,
          vol24Text: compact(split.stats_24h ? units(split.stats_24h.volume) * price : 0, unit),
          // The stakers' cut only: the same fees the APY is worked out from.
          fees24Text: compact(
            split.stats_24h ? units(split.stats_24h.staker_fees) * price : 0,
            unit,
          ),
          wallet: held ? units(held) : 0,
          pause: pauses(split),
          /** Deposits and withdrawals are paused: the pool's Paused tag. */
          paused: pauses(split).deposits,
          /** The share of a deposit the pool takes; the rest is kept aside, or comes straight back. */
          takes: poolTakes(split),
          /** A receipt market: verticals and shares are balances in the wallet's one account there. */
          receipts,
          old: split.generation === "old",
          /** The wallet has an account, so a deposit pays no rent to open one. */
          opened: receipts
            ? Boolean(snapshot.wallet?.accounts.includes(split.id))
            : Boolean(stake?.receipt),
          labels: verticalRows([split]).map((vertical) => vertical.label),
          /** Vertical tokens of each kind in one Stock. */
          perToken: Number(split.n_per_token),
          stake,
          staked,
          /** The Stock the stake's receipt is worth at spot, inside `staked`. */
          receipt,
          shares,
          stakedText: qty(staked),
          stakedUsd: money(staked * price, unit),
          /** Fees earned by `ms`: they compound at the APY between snapshots. Null while untold. */
          earned: (ms: number) =>
            !stake
              ? 0
              : stake.fees &&
                // The screen's clock ticks behind a snapshot that just came in.
                (deposited + fees) * (1 + (value ?? 0)) ** (Math.max(ms - snapshot.at, 0) / YEAR) -
                  deposited,
        },
      ];
    })
    .sort((a, b) => (b.apy ?? 0) - (a.apy ?? 0));
}

const monthText = (ms: number) =>
  new Date(ms).toLocaleDateString("en-US", { month: "short", year: "numeric" });

/** Twelve months of fees on a stake worth `usd`, with the price and the mix held still. */
export function estimate(rate: number, usd: number, now: number, unit?: string) {
  const fmt = (value: number) => money(value, unit);
  const gain = (k: number) => usd * ((1 + rate) ** (k / 12) - 1);
  const end = gain(12);
  const bars = Array.from({ length: 12 }, (_, i) => ({
    h: (12 + (88 * gain(i + 1)) / (end || 1)).toFixed(1),
    endText: monthText(now + ((i + 1) * YEAR) / 12),
    gainText: "+" + fmt(gain(i + 1)),
    balanceText: fmt(usd + gain(i + 1)),
  }));
  return { bars, nowText: monthText(now), stakeText: fmt(usd) };
}

const tokenText = (row: EarnRow, value: number) => qty(value) + " " + row.ticker;

/** Vertical tokens: one decimal, till a balance that small would read 0.0. */
const countText = (tokens: number) => (tokens >= 0.1 ? number(tokens, 1) : qty(tokens));

/** The verticals a deposit or a withdrawal hands over, as the canvas lists them: never 0.0 of one. */
const partList = (row: EarnRow, amounts: (Amount | undefined)[]) =>
  amounts.flatMap((each, i) => {
    const tokens = units(each);
    return tokens >= 0.05 ? [`${tokens.toFixed(1)} ${row.labels[i] ?? row.ticker}`] : [];
  });

/** Verticals, per index, in the Stock at the quote's prices. */
function stockWorth(amounts: Amount[] | null | undefined, prices: Price[]) {
  return (amounts ?? []).reduce((sum, each, i) => sum + units(each) * Number(prices[i] ?? 0), 0);
}

/**
 * The order behind the Stake dialog's amount, which is in Stock. An unstake asks for LP: a staked
 * balance drifts with the mix, so anything within 0.1% of the whole stake takes all of it.
 */
export function stakeRequest(row: EarnRow, staking: boolean, amount: number): QuoteRequest | null {
  if (!(amount > 0)) return null;
  // LP and share decimals equal backing decimals.
  const base = (value: number) => BigInt(Math.round(value * 10 ** row.decimals));
  // The canvas's 0.5% limit, signed also as the most the price may move.
  const slippage_bps = 50;
  if (staking)
    return {
      split: row.id,
      action: "stake_position",
      amount: base(amount),
      slippage_bps,
    };
  const held = row.stake?.lp;
  let lp = BigInt(0);
  if (held) {
    const share = Math.min(amount / row.staked, 1);
    lp = share > 0.999 ? held.amount : base(units(held) * share);
  }
  return {
    split: row.id,
    action: "unstake_position",
    amount: lp,
    slippage_bps,
  };
}

type StakeCta = { label: string; blocked: boolean; action: "buy" | "jupiter" | "send" | null };

/**
 * The rent on a wallet's account with a market: a mode-1 position, paid back on a full exit, or a
 * receipt market's, which its first Buy or deposit there pays once.
 */
const ACCOUNT_RENT = "0.0024 SOL";

/** Less of the Stock than this shows as nothing: under half the canvas's 0.0001. */
const DUST = 0.00005;

/** A withdrawal finishing full sets with verticals the wallet holds, when that pays out more. */
export function heldSets(row: EarnRow, quote: BackingQuote, held: Amount[]) {
  const credits = quote.receipts?.credits ?? [];
  if (!row.receipts || !credits.length) return null;
  // Each vertical the withdrawal leaves over, with the wallet's own on top: the fewest makes sets.
  const sets = credits.reduce(
    (min, each, i) => {
      const total = each.amount + (held[i]?.amount ?? BigInt(0));
      return total < min ? total : min;
    },
    credits[0]!.amount + (held[0]?.amount ?? BigInt(0)),
  );
  const uses = credits.map((each) => ({
    ...each,
    amount: sets > each.amount ? sets - each.amount : BigInt(0),
  }));
  const more = units({ ...credits[0]!, amount: sets }) / row.perToken;
  if (more < DUST || !uses.some((each) => each.amount)) return null;
  return {
    receipts: uses.map((each) => each.amount),
    usesList: listText(partList(row, uses)),
    moreText: tokenText(row, more),
  };
}

/** "A", "A and B", "A, B and C". */
const listText = (items: string[]) =>
  items.length > 1 ? items.slice(0, -1).join(", ") + " and " + items.at(-1) : (items[0] ?? "");

/** What the Deposit dialog shows for an amount in Stock, given the quote for it once it is in. */
export function stakeForm({
  row,
  staking,
  amount,
  cash,
  quote,
  held = [],
  uses = null,
  buy = "here",
}: {
  row: EarnRow;
  staking: boolean;
  amount: number;
  cash: number;
  quote: BackingQuote | null;
  /** The verticals of this split the wallet already holds, by index: a token account each. */
  held?: number[];
  /** Receipt markets: the verticals the wallet holds that `quote` withdraws with. */
  uses?: { usesList: string } | null;
  /** Where a wallet with none of the Stock gets some: Sample mode's stand-in Buy, Jupiter, or nowhere on devnet. */
  buy?: "here" | "jupiter" | "nowhere";
}) {
  const available = staking ? row.wallet : row.staked;
  // A deposited balance drifts with the mix, so MAX pressed a moment ago must still count as MAX.
  const tooMuch = amount > (staking ? row.wallet + 1e-7 : row.staked * 1.001);
  const out = quote ? units(quote.output_amount) : 0;
  const min = quote?.min_out ? units(quote.min_out) : 0;
  const line = (label: string, value: string) => ({ label, value, color: "var(--foreground)" });
  const free = { label: "Fee", value: "None", color: "var(--brand)" };
  const prices = quote?.prices_after ?? [];
  // What a deposit keeps aside in its receipt, or on a receipt market hands straight back, and the
  // verticals a withdrawal pays besides the Stock.
  const aside = row.receipts ? quote?.receipts?.credits : quote?.pro_rata?.receipt;
  const receipt = stockWorth(aside, prices);
  const back = row.receipts && staking ? partList(row, aside ?? []) : [];
  const paid = row.receipts ? quote?.receipts?.credits : quote?.pro_rata?.tokens;
  const left = staking ? [] : (paid ?? []);
  // Before a quote, only what doesn't hang on the amount: the split, not a row of zeros.
  const blank = !quote;
  const takes = blank ? row.takes : amount > 0 ? Math.max(1 - receipt / amount, 0) : null;
  const pct = (value: number | null) => (value === null ? "—" : Math.round(value * 100) + "%");
  const pooled = amount - receipt;
  const all = !staking && amount >= row.staked * 0.999;
  // The verticals themselves, never their worth in the Stock, as the canvas lists them.
  const paidOut = partList(row, left);
  const leftList = listText(paidOut);
  const backList = listText(back);
  // An exit that pays any vertical passes every vertical's account, and the API opens each one the
  // wallet lacks, paid or not. A receipt market has none.
  const newAccounts =
    !row.receipts && left.some((each) => each.amount)
      ? left.filter((_, i) => !held.includes(i)).length
      : 0;
  const dash = "—";
  const rows = staking
    ? [
        line("Into The Pool", blank ? pct(takes) : `${tokenText(row, pooled)} · ${pct(takes)}`),
        line(
          row.receipts ? "Back To You" : "Kept Aside",
          blank
            ? pct(takes === null ? null : 1 - takes)
            : row.receipts && !back.length
              ? "None"
              : `${tokenText(row, receipt)} · ${pct(takes === null ? null : 1 - takes)}`,
        ),
        line(
          "Share Of Pool",
          blank ? dash : ((pooled / (row.tvlTokens + pooled)) * 100).toFixed(4) + "%",
        ),
        // The first deposit opens the wallet's account. A mode-1 position pays its rent back on a full
        // exit; a receipt market's needs a close of its own, so nothing is promised there.
        ...(row.opened
          ? []
          : [line(row.receipts ? "One-Time Setup" : "Account Rent", ACCOUNT_RENT)]),
        free,
      ]
    : [
        line("You Receive", blank ? dash : tokenText(row, out)),
        line("Plus Verticals", blank ? dash : paidOut.join(" + ") || "None"),
        ...(!blank && uses ? [line("From Your Verticals", uses.usesList)] : []),
        line("Minimum Received", blank ? dash : tokenText(row, min)),
        ...(!blank && all && !row.receipts
          ? [{ label: "Rent Back", value: "+" + ACCOUNT_RENT, color: "var(--brand)" }]
          : []),
        ...(!blank && newAccounts
          ? [line("New Token Accounts", `≈ ${newAccounts} × 0.002 SOL`)]
          : []),
        free,
      ];

  const stop = (label: string): StakeCta => ({ label, blocked: true, action: null });
  let cta: StakeCta;
  // A paused pool refuses deposits and withdrawals alike, so neither button can send.
  if (row.paused) cta = stop(staking ? "Deposits Paused" : "Withdrawals Paused");
  else if (staking && row.wallet <= 0)
    cta =
      buy === "here"
        ? {
            label: `Buy 1 ${row.ticker} · ${row.priceText}`,
            blocked: cash < row.price,
            action: "buy",
          }
        : buy === "jupiter"
          ? { label: `Buy ${row.ticker} on Jupiter ↗`, blocked: false, action: "jupiter" }
          : stop(`No ${row.ticker} In Wallet`);
  else if (!staking && !row.stake) cta = stop("Nothing Deposited Yet");
  else if (amount <= 0) cta = stop("Enter An Amount");
  else if (tooMuch) cta = stop(staking ? `Not Enough ${row.ticker}` : "More Than You Deposited");
  else
    cta = {
      label: `${staking ? "Deposit" : "Withdraw"} ${row.ticker}`,
      blocked: false,
      action: "send",
    };

  const T = row.ticker;
  const share = takes === null ? "What fits" : pct(takes);
  // Nearly all of it can go in and still leave some over.
  const allIn = share === "100%";
  const inPool = (blank ? allIn : !back.length)
    ? "All of it goes into the pool and earns fees."
    : `${allIn ? "Almost all of it" : share} goes into the pool and earns fees. The rest comes back to you as ${backList || "verticals"}.`;
  // With no amount, the estimate shows your deposit, or a $1,000 example when there is nothing to show.
  const example = amount <= 0 && !(!staking && row.stake);
  return {
    available,
    availableText: `${qty(available)} ${staking ? "in wallet" : "deposited"}`,
    estLabel: example ? "Example deposit" : "Your deposit",
    // With no USD price the example is 1 of the Stock.
    estUsd:
      amount > 0 ? amount * row.price : example ? (row.unit ? 1 : 1000) : row.staked * row.price,
    rows,
    explain: row.paused
      ? `${T} ${row.pause.all ? "is" : "deposits and withdrawals are"} paused for now. Your deposit stays in the pool until it reopens.`
      : row.receipts
        ? staking
          ? inPool
          : `You get ${T} back${leftList ? `, plus ${leftList} to hold or sell` : ""}.`
        : staking
          ? `Your ${T} splits into its verticals and joins the pool at today's mix, so no price moves. ` +
            (takes === null
              ? "The pool takes what fits its mix, and that part earns the fees. "
              : `The pool takes ${pct(takes)} and that part earns the fees. `) +
            "The rest is kept aside in your deposit, earns nothing, and comes back when you withdraw. " +
            "A deposit can't be sent to another wallet." +
            (row.opened
              ? ""
              : " The rent opens your deposit and comes back when you withdraw all of it.")
          : leftList
            ? `Whole sets merge back into ${T}. ${leftList} can't make a whole ${T}, so ${paidOut.length > 1 ? "they come" : "it comes"} back as verticals you can hold or sell.`
            : `Your share merges back into ${T}, never USDC.`,
    /** What the toast says once it fills. */
    doneText: staking
      ? `${tokenText(row, amount)}. ${back.length ? `${backList} back to you, to hold or sell.` : "Fees start adding up now."}`
      : !row.receipts
        ? leftList
          ? `${tokenText(row, out)}, plus ${leftList}.`
          : `${tokenText(row, out)}. No fee to withdraw.`
        : `${tokenText(row, out)}. ${
            uses
              ? `Used ${uses.usesList}.`
              : leftList
                ? `Plus ${leftList}, to hold or sell.`
                : "No fee to withdraw."
          }`,
    cta,
  };
}

const FEE = 0.005; // The one fee on every Buy and Sell (note, section 1.8).
const MIN_ORDER = 0.001; // The smallest order, in the Stock after the fee (note, section 1.6).

const number = (value: number, digits: number) =>
  value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

export type TicketInput = {
  snapshot: Snapshot;
  /** The vertical traded. */
  id: string;
  side: "buy" | "sell";
  /** What a Buy pays with and a Sell pays out. */
  asset: "usdc" | "stock";
  /** What "usdc" stands for: Test USD on devnet. */
  cash?: Cash | null;
  /** The amount box: USDC or the Stock on a Buy, the vertical on a Sell. */
  text: string;
  /** 10, 50 or 100: the 0.1%, 0.5% and 1% pills. */
  slippage_bps: number;
};

// The balances an order draws on, and the digits each shows: a Stock token is worth hundreds of
// dollars, so it shows four.
function ticketBalances({ snapshot, id, side, asset, cash }: TicketInput) {
  const row = verticalRows(snapshot.splits).find((each) => each.id === id);
  const split = snapshot.splits.find((each) => each.id === row?.split);
  const stock = split && stockOf(split);
  if (!row || !split || !stock) return null;
  const zero = (decimals: number): Amount => ({ amount: BigInt(0), decimals });
  const buy = side === "buy";
  const inStock = asset === "stock";
  const usdc = snapshot.wallet?.usdc ?? zero(6);
  const wallet = snapshot.wallet?.tokens[split.backing.mint] ?? zero(split.backing.decimals);
  // Vertical mints have 6 decimals; with no position there is nothing to sell anyway.
  const held =
    snapshot.positions.find((each) => each.split === split.id && each.vertical === row.index)
      ?.tokens ?? zero(6);
  const pay = inStock ? wallet : usdc;
  const payDigits = inStock ? 4 : 2;
  return {
    row,
    split,
    stock,
    buy,
    inStock,
    usdc,
    wallet,
    held,
    pay,
    balance: buy ? pay : held,
    cash: cash ?? USDC,
    payName: inStock ? stock.ticker : (cash ?? USDC).name,
    fromDigits: buy ? payDigits : 2,
    toDigits: buy ? 2 : payDigits,
  };
}

/** Price impact past this shows red (VER-7). */
export const IMPACT_HIGH = 0.05;
/** Price impact past this needs the user to confirm before the order goes (VER-9). */
export const IMPACT_CONFIRM = 0.15;

/**
 * What an amount box keeps of a keystroke or a paste: digits and one point, at most `decimals` places
 * and 12 whole digits. A comma is the point, or a thousands mark beside one. Null keeps the box as it
 * was, so `-5`, `abc` and `1e3` never get in (VER-8).
 */
export function amountText(raw: string, decimals: number) {
  const text = raw.trim().replace(/,/g, raw.includes(".") ? "" : ".");
  return new RegExp(`^\\d{0,12}(\\.\\d{0,${decimals}})?$`).test(text) ? text : null;
}

/** A typed amount in base units, exactly: no float on the way. Null unless it is above zero. */
export function baseUnits(text: string, decimals: number) {
  const [whole, part = "", ...more] = text.split(".");
  if (more.length || !/^\d*$/.test(whole + part) || part.length > decimals) return null;
  const amount = BigInt(whole + part.padEnd(decimals, "0") || "0");
  return amount > BigInt(0) ? amount : null;
}

/** A balance as MAX puts it in the box: all of it, so nothing is left behind. */
function exact({ amount, decimals }: Amount) {
  const digits = amount.toString().padStart(decimals + 1, "0");
  const part = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return digits.slice(0, digits.length - decimals) + (part ? "." + part : "");
}

/** The Ticket's order, exact in, or null with no amount. */
export function ticketRequest(input: TicketInput): QuoteRequest | null {
  const t = ticketBalances(input);
  let amount = t && baseUnits(input.text, t.balance.decimals);
  if (!t || !amount) return null;
  // A Sell of what MAX shows sells all of it: what is left is too small to show.
  const shown = BigInt(10) ** BigInt(Math.max(t.held.decimals - t.fromDigits, 0));
  if (!t.buy && amount < t.held.amount && t.held.amount - amount < shown) amount = t.held.amount;
  return {
    split: t.split.id,
    action: input.side,
    vertical: t.row.index,
    amount,
    exact: "in",
    // The Stock is the pool's own side: no mint. USDC goes in on a Buy and comes out on a Sell.
    ...(!t.inStock && { [t.buy ? "input_mint" : "output_mint"]: t.cash.mint }),
    slippage_bps: input.slippage_bps,
  };
}

/** The price an order converts Test USD at, and what a Sell may pay in the Stock past its limit. */
function testUsdText(quote: Quote | null, ticker: string) {
  const reference = quote?.reference;
  const plus = reference ? units(quote.combined?.backing_remainder) : 0;
  return {
    referenceText: reference ? money(reference.price) : null,
    plusText: plus > 0 ? `Up to ${number(plus, 4)} ${ticker}` : null,
  };
}

/** Why Test USD can't be used, by the code its quote or order stopped with, and the way around it. */
export function testUsdStop(code: unknown, side: "buy" | "sell", ticker: string) {
  const use = side === "buy" ? "Pay With" : "Receive";
  if (code === "no_price")
    return {
      note: `Test USD isn't available right now. ${side === "buy" ? "Pay with" : "Receive"} ${ticker}, or try again soon.`,
      label: `${use} ${ticker}`,
    };
  if (code === "no_payout")
    return {
      note: `Not enough Test USD to pay you. Sell less, or receive ${ticker}.`,
      label: `${use} ${ticker}`,
    };
  return null;
}

/** What the Ticket shows for its amount, given the quote for it once it is in. */
export function ticketForm(input: TicketInput & { quote: Quote | null }) {
  const t = ticketBalances(input);
  if (!t) return null;
  const { row, stock, buy, inStock, balance, payName, fromDigits, toDigits } = t;
  const payLabel = payName.toUpperCase();
  const T = stock.ticker;
  const amount = Number(input.text) || 0;
  const request = ticketRequest(input);
  const paused = pauses(t.split).trades;
  // A receipt market's first Buy opens the wallet's account there.
  const { wallet } = input.snapshot;
  const rent =
    buy &&
    t.split.generation === "receipt" &&
    wallet !== null &&
    !wallet.accounts.includes(t.split.id);
  const tooMuch = (request?.amount ?? 0) > balance.amount;
  const payPrice = inStock ? row.stockPrice : 1;
  // With USDC, what the user pays and gets is the whole order: `combined`.
  const order = input.quote && (input.quote.combined ?? input.quote);
  const out = order ? units(order.output_amount) : 0;
  const min = order?.min_out ? units(order.min_out) : 0;
  const fee = input.quote ? units(input.quote.fees.fee_total) * row.stockPrice : 0;
  // The API's impact counts the fee; the canvas shows the fee on its own line.
  const withFee = Number(input.quote?.impact_bps ?? 0) / 10_000;
  const impact = input.quote ? Math.max(1 - (1 - withFee) / (1 - FEE), 0) : 0;

  // The Stock that goes through the pool, at mid.
  const throughPool = (amount * (buy ? payPrice : row.price)) / row.stockPrice;
  const belowMin = throughPool * (1 - FEE) < MIN_ORDER;
  // The least that clears the minimum, rounded up to what the box shows.
  const least = MIN_ORDER / (1 - FEE);
  const up = (value: number, digits: number) => Math.ceil(value * 10 ** digits) / 10 ** digits;
  const minOrderText = !buy
    ? number(up((least * row.stockPrice) / row.price, 2), 2) + " " + row.label
    : inStock
      ? number(up(least, 4), 4) + " " + stock.ticker
      : money(up(least * row.stockPrice, 2), row.unit);

  const label =
    amount <= 0
      ? "Enter An Amount"
      : tooMuch
        ? `Not Enough ${buy ? payName : row.label}`
        : belowMin
          ? `Minimum Order ${minOrderText}`
          : buy
            ? "Buy"
            : "Sell";
  return {
    row,
    ticker: stock.ticker,
    logo: stock.logo,
    request,
    payLabel,
    usdcText: number(units(t.usdc), 2),
    stockText: number(units(t.wallet), 4),
    from: {
      balanceText: number(units(balance), fromDigits),
      usdText: money(amount * (buy ? payPrice : row.price), row.unit),
    },
    to: {
      balanceText: number(units(buy ? t.held : t.pay), toDigits),
      amountText: input.quote ? number(out, toDigits) : "0",
      amountColor: input.quote ? "var(--foreground)" : "var(--ink-muted)",
      usdText: money(out * (buy ? row.price : payPrice), row.unit),
    },
    // Nothing priced yet, or the amount has no fill: no figures to show.
    feeText: input.quote ? money(fee, row.unit) : "-",
    impactText: input.quote ? (impact * 100).toFixed(2) + "%" : "-",
    // Judged as shown: 5.00% stays plain, 5.01% is red.
    impactHigh: Math.round(impact * 10_000) > IMPACT_HIGH * 10_000,
    impactConfirm: Math.round(impact * 10_000) > IMPACT_CONFIRM * 10_000,
    decimals: balance.decimals,
    minText: input.quote ? number(min, toDigits) + " " + (buy ? row.label : payLabel) : "-",
    /** Test USD's, when the order converts it. */
    ...testUsdText(input.quote, T),
    /** The rent this order pays to open the wallet's account, if it does. */
    rentText: rent ? ACCOUNT_RENT : null,
    // A paused pool refuses every buy and sell, so the button says so before anyone signs.
    paused,
    blurb: paused
      ? `The ${stock.ticker} pool is paused for now, so buys and sells can't go through. What you hold stays in your wallet.`
      : buy
        ? `Rises when traders favor ${row.label} over the rest of ${row.parent}, or when ${row.parent} rises.`
        : !inStock && t.cash === TEST_USD
          ? `You get Test USD and a little ${T}. The fee is already taken out.`
          : `You get ${payLabel} back. The fee comes out of what you receive.`,
    max: exact(balance),
    half: exact({ ...balance, amount: balance.amount / BigInt(2) }),
    cta: paused
      ? { label: "Trading Paused", blocked: true }
      : { label, blocked: amount <= 0 || tooMuch || belowMin },
  };
}

const INTERVALS = { "1m": 60_000, "5m": 300_000, "1h": 3_600_000, "1d": 86_400_000 } as const;
// The canvas's chart periods, built from the API's candle intervals: `size` candles make one of
// `count` bars.
export const PERIODS = {
  "1H": { interval: "1m", size: 1, count: 60 },
  "1D": { interval: "5m", size: 3, count: 96 },
  "1W": { interval: "1h", size: 2, count: 84 },
  "1M": { interval: "1h", size: 6, count: 120 },
  "1Y": { interval: "1d", size: 3, count: 122 },
  ALL: { interval: "1d", size: 7, count: 130 },
} as const;
export type Period = keyof typeof PERIODS;

const barMs = (period: Period) => INTERVALS[PERIODS[period].interval] * PERIODS[period].size;

/**
 * The candles a chart period needs, up to `at`. The last bar is still open. In USD, and gap-free: a
 * stretch with no trades still moves with the Stock's price, so it still has a candle.
 */
export function periodQuery(period: Period, at: number) {
  const bar = barMs(period);
  const { interval, count } = PERIODS[period];
  const from = Math.floor(at / bar) * bar - (count - 1) * bar;
  return { interval, from, to: at, usd: true, fill: true };
}

export type Bar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

/** API candles, oldest first, rolled up into the period's bars: in USD, or in the Stock without `usd`. */
export function chartBars(candles: CandleItem[], period: Period, usd = true) {
  const bar = barMs(period);
  const bars: Bar[] = [];
  for (const candle of candles) {
    // A minute the price feed missed has no USD: skipped, not charted at $0.
    if (usd && candle.usd_close === null) continue;
    const time = Math.floor(candle.bucket / bar) * bar;
    const [open, high, low, close, volume] = (
      usd
        ? [candle.usd_open, candle.usd_high, candle.usd_low, candle.usd_close, candle.usd_volume]
        : [candle.open, candle.high, candle.low, candle.close, units(candle.volume_backing)]
    ).map(Number) as [number, number, number, number, number];
    const last = bars.at(-1);
    if (last?.time !== time) {
      bars.push({ time, open, high, low, close, volume });
      continue;
    }
    last.high = Math.max(last.high, high);
    last.low = Math.min(last.low, low);
    last.close = close;
    last.volume += volume;
  }
  return bars;
}

/** The newest bar ends on the live price, so the chart and the header always agree. */
export function liveBars(bars: Bar[], price: number) {
  const last = bars.at(-1);
  if (!last) return bars;
  return [
    ...bars.slice(0, -1),
    {
      ...last,
      close: price,
      high: Math.max(last.high, price),
      low: Math.min(last.low, price),
    },
  ];
}

/**
 * The Trade screen for one vertical, or null when no vertical has that id. `day` is the 1D chart's
 * bars, for the 24H high and low.
 */
/** `day` is null while the day's candles load. */
export function tradeView(splits: SplitSummary[], id: string, day: Bar[] | null) {
  const rows = verticalRows(splits);
  const current = rows.find((row) => row.id === id);
  const split = splits.find((each) => each.id === current?.split);
  const stock = split && stockOf(split);
  if (!current || !split || !stock) return null;
  const part = partOf(split, current.index);
  // A Stock is n of every vertical, so its 24H move is the sets' move: unknown while any one's is.
  const price = (at: (usd: number, change: number) => number) =>
    split.verticals.reduce(
      (total, each) => total + at(verticalPrice(split, each), num(each.change_24h_pct)),
      0,
    );
  const stockChange = split.verticals.every((each) => each.change_24h_pct !== null)
    ? (price((usd) => usd) / price((usd, ch) => usd / (1 + ch / 100)) - 1) * 100
    : null;
  const shareChange =
    stockChange === null ? null : ((1 + current.change / 100) / (1 + stockChange / 100) - 1) * 100;
  const vertical = split.verticals[current.index]!;
  // Unread or unavailable: not a zero day.
  const volume = split.stats_24h ? units(split.stats_24h.volume) * current.stockPrice : null;
  const apyText = yieldText(apy(split));
  const extreme = (pick: (...values: number[]) => number, of: "high" | "low") =>
    !day ? null : day.length ? priceText(pick(...day.map((bar) => bar[of])), current.unit) : "—";
  const plain = "var(--foreground)";
  return {
    current,
    inStockText: `${num(vertical.price_backing).toFixed(5)} ${stock.ticker}`,
    shareChangeText: changeText(shareChange),
    shareChangeColor: changeColor(shareChange),
    stock: {
      id: split.id,
      name: stock.name,
      ticker: stock.ticker,
      logo: stock.logo,
      changeText: changeText(stockChange),
      changeColor: changeColor(stockChange),
      apyText,
      paused: pauses(split).deposits,
    },
    stats: [
      // With no USD price the Stock is the unit, so its price says nothing.
      ...(current.unit
        ? []
        : [{ label: "Stock Price", value: priceText(current.stockPrice), color: plain }]),
      { label: "24H High", value: extreme(Math.max, "high"), color: plain },
      { label: "24H Low", value: extreme(Math.min, "low"), color: plain },
      {
        label: "Vol 24H",
        value: volume === null ? "—" : compact(volume, current.unit),
        color: plain,
      },
      { label: "Pool APY", value: apyText, color: "var(--brand)" },
    ],
    parts: rows.filter((row) => row.split === split.id),
    inside: part?.inside ?? [],
  };
}

/**
 * What the trade page reads. In Real mode that is each market as soon as its prices are in, so a
 * market that is slow or failing holds no other market's page. The wallet is read once every market
 * is in, so the wallet's parts of the page show their loading state until then.
 */
export const tradeSnapshot = (snapshot: Snapshot): Snapshot =>
  snapshot.early ? { ...snapshot, splits: snapshot.early } : snapshot;

/**
 * The trade page for vertical `id`. An address no market lists is "blank" until every market has
 * answered, then "missing".
 */
export function tradePage(snapshot: Snapshot, id: string, day: Bar[] | null) {
  return (
    tradeView(tradeSnapshot(snapshot).splits, id, day) ??
    (snapshot.splits.length ? ("missing" as const) : ("blank" as const))
  );
}

/** One position as its card reads, or null for a vertical stocks.ts does not know. */
export function positionView(position: Position, splits: SplitSummary[]) {
  const row = verticalRows(splits).find(
    (each) => each.split === position.split && each.index === position.vertical,
  );
  const split = splits.find((each) => each.id === position.split);
  const ticker = split && stockOf(split)?.ticker;
  if (!row || !ticker) return null;
  const { unit } = row;
  const tokens = units(position.tokens);
  const value = tokens * row.price;
  const { costUsd, costBacking } = position;
  // In the split's pricing: USD, or the Stock where it has no USD price.
  const cost = unit ? costBacking && units(costBacking) : costUsd;
  const pnl = cost === null ? null : value - cost;
  // In stock terms: did this beat simply holding the stock it was paid for?
  const vs =
    costBacking === null ? null : (value / (units(costBacking) * row.stockPrice) - 1) * 100;
  // The same P&L in the Stock: what it is worth in it now, less the Stock its cost bought then.
  const stockPnl = costBacking === null ? null : value / row.stockPrice - units(costBacking);
  const count = countText(tokens);
  return {
    id: row.id,
    name: row.label,
    logoKey: row.logoKey,
    tokensText: `${count} tokens`,
    sub: `${row.parent} · ${count} tokens`,
    /** On the vertical's own page the amount reads in its own unit: "1,400.0 STARLINK". */
    holdText: `${count} ${row.label}`,
    value,
    valueText: money(value, unit),
    // USD and the Stock sit together, each with its percent: no separate "vs stock" figure.
    pnlText:
      pnl === null || !cost ? "-" : `${signedMoney(pnl, unit)} (${percent((pnl / cost) * 100)})`,
    pnlColor: tone(pnl ?? 0),
    /** Null where the split has no USD price: `pnlText` is in the Stock already. */
    stockPnlText:
      unit || stockPnl === null || vs === null
        ? null
        : `${signedStock(stockPnl, ticker)} (${percent(vs)})`,
    // Rounded first, so a tiny fall never reads red at "-0.0000".
    stockPnlColor: tone(Number((stockPnl ?? 0).toFixed(4))),
    entry: position.entryUsd,
  };
}

/** "+0.0123 SPCXX", rounded first so a tiny fall never reads "-0". */
function signedStock(value: number, ticker: string) {
  const rounded = Number(value.toFixed(4));
  return (rounded >= 0 ? "+" : "-") + qty(Math.abs(rounded)) + " " + ticker;
}

function signedMoney(value: number, unit?: string) {
  return (value >= 0 ? "+" : "") + money(value, unit);
}

const dayText = (ms: number) =>
  new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** What the wallet holds of one Stock's verticals, per index in base units, and what makes whole sets. */
function heldIn(snapshot: Snapshot, id: string, skip: number[] = []) {
  const split = snapshot.splits.find((each) => each.id === id);
  const amounts = (split?.verticals ?? []).map(({ index }) => {
    const position = snapshot.positions.find(
      (each) => each.split === id && each.vertical === index,
    );
    return skip.includes(index) ? BigInt(0) : (position?.tokens.amount ?? BigInt(0));
  });
  const sets = amounts.reduce((min, each) => (each < min ? each : min), amounts[0] ?? BigInt(0));
  return { amounts, sets };
}

export type SellAllInput = {
  snapshot: Snapshot;
  split: string;
  /** The verticals kept back, by index. */
  skip: number[];
  asset: "usdc" | "stock";
  /** What "usdc" stands for: Test USD on devnet. */
  cash?: Cash | null;
};

/** Sell All's order for the verticals picked, or null with none. */
export function sellAllRequest({
  snapshot,
  split,
  skip,
  asset,
  cash,
}: SellAllInput): QuoteRequest | null {
  const { amounts } = heldIn(snapshot, split, skip);
  const amount = amounts.reduce((sum, each) => sum + each, BigInt(0));
  if (!amount) return null;
  return {
    split,
    action: "sell",
    amount,
    receipts: amounts,
    ...(asset === "usdc" && { output_mint: (cash ?? USDC).mint }),
    // The canvas's 0.5% limit.
    slippage_bps: 50,
  };
}

/**
 * What Sell All shows, given the quote for what is picked once it is in. `tooSmall` is the pool
 * refusing all of it: under its smallest order, with no whole set to sell on its own.
 */
export function sellAllForm({
  quote,
  tooSmall: refused,
  ...input
}: SellAllInput & { quote: Quote | null; tooSmall: boolean }) {
  const { snapshot, split: id, skip } = input;
  const split = snapshot.splits.find((each) => each.id === id);
  const stock = split && stockOf(split);
  if (!split || !stock) return null;
  const { per, unit } = pricing(split);
  const labels = verticalRows([split]);
  const parts = labels.flatMap((row) => {
    const position = snapshot.positions.find(
      (each) => each.split === id && each.vertical === row.index,
    );
    if (!position) return [];
    const tokens = units(position.tokens);
    return [
      {
        index: row.index,
        label: row.label,
        logoKey: row.logoKey,
        picked: !skip.includes(row.index),
        tokensText: `${countText(tokens)} tokens`,
        valueText: money(tokens * row.price, unit),
        held: position.tokens,
      },
    ];
  });
  const picked = parts.filter((part) => part.picked);
  const none = !picked.length;
  const T = stock.ticker;
  const paused = pauses(split).trades;
  const legs = quote?.receipts ?? null;
  const sets = units(legs?.sets);
  const curve = units(legs?.curve);
  // Every exit leaves dust of each vertical: the whole sets in it are not worth an order of their own.
  const tooSmall = refused || (!!legs && !curve && sets < DUST);
  // What is picked and not sold: a rest under the smallest order stays with the wallet.
  const rests = picked.flatMap((part) => {
    const sold = tooSmall ? BigInt(0) : (legs?.debits[part.index]?.amount ?? part.held.amount);
    const tokens = units({ ...part.held, amount: part.held.amount - sold });
    return tokens > 0 ? [{ tokens, label: part.label }] : [];
  });
  const small = tooSmall || rests.length > 0;
  // Dust is not listed beside more than dust.
  const more = rests.filter((each) => each.tokens >= 0.05);
  const stays = (more.length ? more : rests)
    .map((each) => `${countText(each.tokens)} ${each.label}`)
    .join(" + ");
  const inStock = input.asset === "stock";
  const show = (stocks: number) => (inStock ? `${qty(stocks)} ${T}` : money(stocks * per, unit));
  const order = quote && (quote.combined ?? quote);
  // Paid out in USDC, the order's own figures are already dollars.
  const paid = (amount: Amount | null | undefined) =>
    inStock || !quote?.combined
      ? show(units(amount ?? undefined))
      : money(units(amount ?? undefined));
  const fee = quote ? units(quote.fees.fee_total) : 0;
  const mid = stockWorth(legs?.debits, quote?.prices_before ?? []);
  const impact = mid > 0 && !tooSmall ? Math.max(1 - (sets + curve) / mid, 0) : 0;
  const ready = !none && (quote || tooSmall);
  const dash = "—";
  const rows = [
    { label: "You Receive", value: tooSmall ? show(0) : paid(order?.output_amount) },
    // Which part is free only matters when there are two parts.
    ...(sets >= DUST && curve > 0
      ? [
          { label: "No Fee On", value: show(sets) },
          { label: "0.5% Fee On", value: show(curve) },
        ]
      : []),
    { label: "Fee", value: curve > 0 ? show(fee) : "None" },
    { label: "Price Impact", value: (impact * 100).toFixed(2) + "%" },
    { label: "Minimum Received", value: tooSmall ? show(0) : paid(order?.min_out) },
  ].map((row) => (ready ? row : { ...row, value: dash }));
  const { referenceText, plusText } = testUsdText(quote, T);
  if (ready && referenceText) rows.push({ label: `${T} Price`, value: referenceText });
  if (ready && plusText) rows.push({ label: "You Also Get", value: plusText });
  if (ready && small) rows.push({ label: "You Keep", value: stays });

  const smallest = unit ? `${MIN_ORDER} ${T}` : money(MIN_ORDER * per);
  const explain = paused
    ? `${T} is paused for now, so you can't sell yet.`
    : tooSmall
      ? `Too small to sell. The smallest sale is ${smallest}. You keep it.`
      : small
        ? `The rest is too small to sell (under ${smallest}). You keep it.`
        : Number(heldIn(snapshot, id, skip).sets) / 10 ** 6 / Number(split.n_per_token) >= DUST
          ? "One of each vertical makes a full set, with no fee. If you can't get the minimum, nothing sells."
          : "All of it has the 0.5% fee. If you can't get the minimum, nothing sells.";
  const stop = (label: string) => ({ label, blocked: true });
  const sell = small
    ? "Sell Full Sets"
    : `Sell ${picked.length} ${picked.length === 1 ? "Vertical" : "Verticals"}`;
  return {
    name: stock.name,
    ticker: T,
    logo: stock.logo,
    parts,
    rows,
    explain,
    impactText: (impact * 100).toFixed(2) + "%",
    impactHigh: Math.round(impact * 10_000) > IMPACT_HIGH * 10_000,
    impactConfirm: Math.round(impact * 10_000) > IMPACT_CONFIRM * 10_000,
    gotText: paid(order?.output_amount),
    /** Exactly what `quote` sells, so nothing else goes out with it. */
    request: legs && {
      ...sellAllRequest(input)!,
      amount: legs.debits.reduce((sum, each) => sum + each.amount, BigInt(0)),
      receipts: legs.debits.map((each) => each.amount),
    },
    cta: paused
      ? stop("Trading Paused")
      : none
        ? stop("Pick A Vertical")
        : tooSmall
          ? stop("Too Small To Sell")
          : { label: sell, blocked: !quote },
  };
}

/** One activity entry as its row reads, or null for one stocks.ts cannot name. */
function activityRow(
  item: NonNullable<Snapshot["activity"]>[number],
  snapshot: Snapshot,
  rows: VerticalRow[],
) {
  const split = snapshot.splits.find((each) => each.id === item.split);
  const ticker = split && stockOf(split)?.ticker;
  if (!ticker) return null;
  let title: string;
  let sub: string;
  let paid: boolean;
  if (item.kind === "traded") {
    const row = rows.find((each) => each.split === item.split && each.index === item.vertical);
    if (!row) return null;
    paid = item.side === "buy";
    title = `${paid ? "Bought" : "Sold"} ${row.label}`;
    sub = row.parent;
  } else if (item.kind === "sold") {
    paid = false;
    title = `Sold ${stockOf(split!)!.name} Verticals`;
    sub = listText(
      item.tokens.flatMap((each, i) =>
        each.amount
          ? [
              `${countText(units(each))} ${rows.find((row) => row.split === item.split && row.index === i)?.label ?? ticker}`,
            ]
          : [],
      ),
    );
  } else {
    paid = item.kind === "staked";
    title = `${paid ? "Deposited" : "Withdrew"} ${ticker}`;
    sub = `${qty(units(item.backing_amount))} ${ticker}`;
    // Staking mode 1: a withdrawal may pay a remainder in verticals.
    if (!paid && item.pro_rata?.tokens?.some((each) => each.amount)) sub += " + verticals";
  }
  // Without a USD price, what it moved in the Stock.
  const worth = item.usd ?? units(moved(item));
  const amount = paid ? -worth : worth;
  const today = new Date(item.block_time).toDateString() === new Date(snapshot.at).toDateString();
  return {
    key: item.signature,
    signature: item.signature,
    title,
    sub,
    amountText: signedMoney(amount, item.usd === null ? ticker : undefined),
    amountColor: amount >= 0 ? "var(--brand)" : "var(--foreground)",
    when: today ? "Today" : dayText(item.block_time),
  };
}

/** The Portfolio screen: the balance and its parts, stakes, Stock held, positions and activity. */
export function portfolioView(snapshot: Snapshot) {
  const { splits } = snapshot;
  const rows = verticalRows(splits);
  const order = new Map(splits.map((split, i) => [split.id, i]));
  // In the stock list's order, as the canvas lists them, not by APY.
  const pools = earnRows(snapshot).sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  // ponytail: one unit for the page. Splits with no USD price are summed in the Stock, which holds
  // while devnet lists one split.
  const unit = pools.find((row) => row.unit)?.unit;
  const dayMove = (value: number, change: number) => (value * change) / (100 + change);

  const stakes = pools.flatMap((row) => {
    const { stake } = row;
    if (!stake) return [];
    // In the Stock where it has no USD price.
    const { deposited, fees } = stake;
    const cost = row.unit ? deposited && units(deposited) : stake.costUsd;
    // What the mix did is what is left once the deposit and the fees are taken out.
    const mix = deposited && fees && (row.staked - units(deposited) - units(fees)) * row.price;
    const move = cost === null || !deposited ? null : units(deposited) * row.price - cost;
    return [
      {
        id: row.id,
        ticker: row.ticker,
        logo: row.logo,
        apyText: row.apyText,
        paused: row.paused,
        old: row.old,
        // A receipt market keeps nothing aside: what the pool can't take came back at once.
        lpText: row.receipts ? "All earning fees" : `${qty(row.shares)} ${row.ticker} shares`,
        // Shares can't be transferred.
        lockedText: "A deposit can't be sent to another wallet.",
        valueText: row.stakedUsd,
        tokensText: `${row.stakedText} ${row.ticker}`,
        earned: row.earned,
        /** Some of the stake's history is missing, so the figures are partial. */
        partial: !stake.complete,
        feesText: fees ? signedMoney(units(fees) * row.price, row.unit) : "-",
        mixText: mix === null ? "-" : signedMoney(mix, row.unit),
        mixColor: tone(mix ?? 0),
        moveText: move === null ? "-" : signedMoney(move, row.unit),
        moveColor: tone(move ?? 0),
      },
    ];
  });

  const holdings = pools
    .filter((row) => row.wallet > 0)
    .map((row) => ({
      id: row.id,
      ticker: row.ticker,
      logo: row.logo,
      price: row.price,
      priceText: row.priceText,
      changeText: row.changeText,
      changeColor: row.changeColor,
      value: row.wallet * row.price,
      valueText: money(row.wallet * row.price, row.unit),
      qtyText: `${qty(row.wallet)} ${row.ticker}`,
      paused: row.paused,
      old: row.old,
      /** The Stock's first vertical: Trade opens on it. */
      tradeId: rows.find((each) => each.split === row.id)?.id ?? "",
    }));

  const positions = snapshot.positions.flatMap((position) => {
    const card = positionView(position, splits);
    const row = rows.find((each) => each.id === card?.id);
    return card && row ? [{ ...card, row, today: dayMove(card.value, row.change) }] : [];
  });

  // One Stock's verticals together: Sell All sells them in one order.
  const groups = pools.flatMap((row) => {
    const mine = positions.filter((each) => each.row.split === row.id);
    if (!mine.length) return [];
    const { sets } = heldIn(snapshot, row.id);
    const inSets = (Number(sets) / 10 ** 6 / row.perToken) * row.price;
    return [
      {
        id: row.id,
        name: row.name,
        countText:
          `${mine.length} ${mine.length === 1 ? "vertical" : "verticals"}` +
          // Dust makes a set worth nothing to read.
          (inSets >= 0.01 ? ` · ${money(inSets, row.unit)} in full sets` : ""),
        valueText: money(
          mine.reduce((total, each) => total + each.value, 0),
          row.unit,
        ),
        /** Sell All is a receipt market's. */
        sells: row.receipts,
        paused: row.pause.trades,
        positions: mine,
      },
    ];
  });

  const sum = <T>(list: T[], of: (item: T) => number) =>
    list.reduce((total, item) => total + of(item), 0);
  const inStakes = sum(pools, (row) => row.staked * row.price);
  const inPositions = sum(positions, (each) => each.value);
  const inWallet = sum(holdings, (each) => each.value);
  const cash = snapshot.wallet ? units(snapshot.wallet.usdc) : 0;
  const today =
    sum(positions, (each) => each.today) +
    sum(holdings, (each) => dayMove(each.value, pools.find((row) => row.id === each.id)!.change)) +
    sum(pools, (row) => dayMove(row.staked * row.price, row.change));
  // With no USD price the rest is in the Stock, which dollars can't be added to.
  const total = snapshot.totalUsd ?? (unit ? 0 : cash) + inPositions + inWallet + inStakes;
  return {
    total,
    unit,
    totalText: money(total, unit),
    todayText: signedMoney(today, unit) + " today",
    todayColor: tone(today),
    inStakesText: money(inStakes, unit),
    inPositionsText: money(inPositions, unit),
    inWalletText: money(inWallet, unit),
    cashText: money(cash),
    stakes,
    holdings,
    positions,
    groups,
    activity: (snapshot.activity ?? []).flatMap((item) => activityRow(item, snapshot, rows) ?? []),
    /** The wallet's first activity read is still under way. */
    activityReading: snapshot.activity === null,
  };
}

/** One line of what the balance chart prices back through time. */
export type BalanceLeg = {
  split: string;
  vertical: number;
  /** Vertical tokens held. */
  tokens: number;
  /** Stock held or staked, priced off this vertical's candles. */
  stock: number;
};

/**
 * Today's holdings, as the candles to price them by: every vertical held, and the Stock held or
 * staked on its split's first leg, or on its first vertical when none is held.
 */
export function balanceLegs(snapshot: Snapshot): BalanceLeg[] {
  const { wallet } = snapshot;
  return snapshot.splits.flatMap((split) => {
    const held = wallet?.tokens[split.backing.mint];
    const stake = wallet?.stakes.find((each) => each.split === split.id);
    const stock = (held ? units(held) : 0) + (stake ? units(stake.value) : 0);
    const legs = snapshot.positions
      .filter((position) => position.split === split.id)
      .map((position) => ({
        split: split.id,
        vertical: position.vertical,
        tokens: units(position.tokens),
        stock: 0,
      }));
    if (stock && legs[0]) legs[0].stock = stock;
    else if (stock) legs.push({ split: split.id, vertical: 0, tokens: 0, stock });
    return legs;
  });
}

/**
 * The balance over a chart period: today's holdings at each bar's close, with cash held still
 * (data.js `balanceHistory`). `lists` are each leg's candles, oldest first; the last bar ends on
 * `live`. In USD, or in the Stock without `usd`. A wallet holding only cash has nothing to chart.
 */
export function balanceBars(
  legs: BalanceLeg[],
  lists: CandleItem[][],
  { cash, live, period, usd = true }: { cash: number; live: number; period: Period; usd?: boolean },
): Bar[] {
  const bar = barMs(period);
  const totals = new Map<number, number>();
  // A bar where any leg has no USD would show only part of the balance, so it is left out.
  const gaps = new Set<number>();
  legs.forEach((leg, i) => {
    // The last candle in each bar is its close.
    const closes = new Map<number, CandleItem>();
    for (const candle of lists[i] ?? []) closes.set(Math.floor(candle.bucket / bar) * bar, candle);
    for (const [time, candle] of closes) {
      if (usd && candle.usd_close === null) gaps.add(time);
      const price = num(usd ? candle.usd_close : candle.close);
      // A vertical's backing price is its share of one Stock, so USD over backing is the Stock's.
      const stock = leg.stock && usd ? (leg.stock * price) / num(candle.close) : leg.stock;
      totals.set(time, (totals.get(time) ?? cash) + leg.tokens * price + stock);
    }
  });
  const times = [...totals.keys()].filter((time) => !gaps.has(time)).sort((a, b) => a - b);
  return times.map((time, i) => {
    const value = totals.get(time)!;
    const open = i ? totals.get(times[i - 1]!)! : value;
    const close = i === times.length - 1 ? live : value;
    return {
      time,
      open,
      high: Math.max(open, close),
      low: Math.min(open, close),
      close,
      volume: 0,
    };
  });
}

export type ShareColumn = { time: number; w: number[] };

/** A bucket's close in the Stock: all of a candle the share chart reads. */
type Close = Pick<CandleItem, "bucket" | "close">;

/**
 * Every vertical's share of its Stock per bar, in percent, from each vertical's candles in API
 * order: a vertical's backing price times `n_per_token`. The last column is the live shares.
 */
export function shareColumns(lists: Close[][], split: SplitSummary, period: Period) {
  const bar = barMs(period);
  const n = Number(split.n_per_token);
  const byTime = new Map<number, number[]>();
  lists.forEach((candles, i) => {
    for (const candle of candles) {
      const time = Math.floor(candle.bucket / bar) * bar;
      const w = byTime.get(time) ?? [];
      // Later candles in the bar overwrite earlier ones: the bar's close.
      w[i] = num(candle.close) * n * 100;
      byTime.set(time, w);
    }
  });
  const columns: ShareColumn[] = [...byTime]
    .map(([time, w]) => ({ time, w }))
    .sort((a, b) => a.time - b.time);
  const last = columns.at(-1);
  if (last) last.w = split.verticals.map((vertical) => num(vertical.weight) * 100);
  return columns;
}

/** The share chart's legend: biggest share first, with its move since the first bar. */
export function shareLegend(columns: ShareColumn[], rows: VerticalRow[], selected: string) {
  const first = columns[0]?.w ?? [];
  const last = columns.at(-1)?.w ?? [];
  return rows
    .map((row) => ({ row, w: last[row.index] ?? 0 }))
    .sort((a, b) => b.w - a.w)
    .map(({ row, w }, rank) => {
      const move = (w / (first[row.index] ?? w) - 1) * 100;
      return {
        rank: "#" + (rank + 1),
        id: row.id,
        label: row.label,
        color: row.color,
        shareText: w.toFixed(1) + "%",
        moveText: percent(move),
        moveColor: tone(move),
        background: row.id === selected ? "var(--row-active)" : "transparent",
      };
    });
}
