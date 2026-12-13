// Sample mode: a simulated market that runs in the browser, not a live one. Ported from the canvas's
// project/data.js (V58); the pricing follows the trading model note. Every number is a pure function
// of the clock, so reloads and other tabs see the same market and nothing drifts.
import { STOCKS } from "../stocks.ts";
import {
  type Amount,
  type CandleItem,
  type CandleQuery,
  type MarketData,
  type Position,
  type Price,
  type Quote,
  type QuoteRequest,
  type Snapshot,
  type SplitSummary,
  type StakePosition,
  TOO_SMALL,
  type TradeItem,
  type Wallet,
} from "./types.ts";

export const TICK_MS = 1200;
const N = 100; // Vertical tokens per stock token (note, equation 1).
const FEE = 0.005; // The one fee on every buy and sell (note, section 1.8).
const STAKER_FEE = 0.0025; // Half the fee goes to stakers, reinvested (note, section 2).
const MIN_ORDER = 0.001; // The pool's smallest order, in the Stock (note, section 1.6).
// The canvas uses $4M, which puts SPCX at 208.7% APY. The public app uses $40M, about 11.9%.
const POOL = 40_000_000;
const VOLUME_SHARE = 0.25; // Assumed share of each stock's 30D token volume that trades here.
const STOCK_DECIMALS = 8;
const VERTICAL_DECIMALS = 6;
const TAPE = 20; // Trades a snapshot carries.

const DAY = 86_400_000;
const YEAR = 365 * DAY;
const REF = Date.UTC(2026, 10, 6); // Prices at this moment equal the seed prices.
// [period in ms, size]: log moves stacked from minutes to months, so every timeframe has a shape.
const PRICE_LAYERS = [
  [6e4, 0.0012],
  [6e5, 0.004],
  [72e5, 0.012],
  [DAY, 0.05],
  [7 * DAY, 0.07],
  [30 * DAY, 0.14],
  [182 * DAY, 0.3],
] as const;
// The layers under a day are large on purpose: on a 1D chart a small move reads as flat.
const SHARE_LAYERS = [
  [6e4, 0.01],
  [6e5, 0.035],
  [72e5, 0.12],
  [216e5, 0.2],
  [DAY, 0.24],
  [7 * DAY, 0.06],
  [30 * DAY, 0.1],
  [182 * DAY, 0.2],
] as const;

const sum = <T>(list: readonly T[], of: (item: T) => number) =>
  list.reduce((total, item) => total + of(item), 0);

// A number from -0.5 to 0.5 that depends only on its inputs.
function hash(key: string, i: number) {
  let h = (2166136261 ^ i) >>> 0;
  for (let c = 0; c < key.length; c++) h = Math.imul(h ^ key.charCodeAt(c), 16777619);
  h = Math.imul(h ^ (h >>> 15), 1 | h);
  h ^= h + Math.imul(h ^ (h >>> 7), 61 | h);
  return ((h ^ (h >>> 14)) >>> 0) / 4294967296 - 0.5;
}

function noise(key: string, t: number) {
  const i = Math.floor(t);
  const f = t - i;
  const s = f * f * (3 - 2 * f);
  return hash(key, i) * (1 - s) + hash(key, i + 1) * s;
}

const layered = (key: string, ms: number, layers: readonly (readonly [number, number])[]) =>
  sum(layers, ([period, size]) => size * noise(key + period, ms / period));

// Each stock trades on its own beat, so the whole screen never changes at once.
const beat = (key: string) => (2 + Math.floor((hash(key, -1) + 0.5) * 3)) * TICK_MS;

// A vertical's dollar price is its share of the stock times the stock's price (note, equation 6).
const partPrice = (price: number, w: number) => (price * w) / 100 / N;

const ENGINE = STOCKS.map((seed) => {
  const vol30 = Number(seed.vol.replace(/[^0-9.]/g, "")) * 1e6;
  const volAvg = (vol30 / 30) * VOLUME_SHARE;
  const baseTotal = sum(seed.parts, (part) => part.w);
  return {
    seed,
    trend: (hash(seed.id, -2) + 0.5) * 0.5 - 0.05,
    priceRef: layered(seed.id + "p", REF, PRICE_LAYERS),
    shareRefs: seed.parts.map((part) => layered(part.id + "w", REF, SHARE_LAYERS)),
    openingWeights: seed.parts.map((part) => part.w / baseTotal),
    volAvg,
    apr: (STAKER_FEE * volAvg * 365) / POOL,
  };
});
type Engine = (typeof ENGINE)[number];

// The stock's price and every vertical's share of it, in percent.
function curve(stock: Engine, ms: number) {
  const { seed } = stock;
  const move =
    layered(seed.id + "p", ms, PRICE_LAYERS) + (stock.trend * (ms - REF)) / YEAR - stock.priceRef;
  // Note, equation 5: shares come from odds, so they always add to 100%.
  const odds = seed.parts.map(
    (part, i) => part.w * Math.exp(layered(part.id + "w", ms, SHARE_LAYERS) - stock.shareRefs[i]!),
  );
  const total = sum(odds, (each) => each);
  return { price: seed.price * Math.exp(move), w: odds.map((each) => (each / total) * 100) };
}

// The live value: the same curve, held still between trades, with a small move on each trade.
function live(stock: Engine, ms: number) {
  const size = beat(stock.seed.id);
  const t = Math.floor(ms / size) * size;
  const raw = curve(stock, t);
  const i = t / TICK_MS;
  const odds = raw.w.map((w, n) => w * Math.exp(hash(stock.seed.parts[n]!.id + "m", i) * 0.006));
  const total = sum(odds, (each) => each);
  return {
    t,
    price: raw.price * Math.exp(hash(stock.seed.id + "m", i) * 0.002),
    w: odds.map((each) => (each / total) * 100),
  };
}

const price = (value: number): Price => value.toFixed(18);
const amount = (value: number, decimals: number): Amount => ({
  amount: BigInt(Math.round(value * 10 ** decimals)),
  decimals,
});
const units = (value: Amount) => Number(value.amount) / 10 ** value.decimals;

// The API's USD fields on trades and activity: an amount of the Stock at `each` USD per whole
// token, and null throughout with no price.
const valued = (each: number) => (stock: number) =>
  Number.isFinite(each) ? price(stock * each) : null;
const tradeUsd = (gross: number, inUsd: ReturnType<typeof valued>) => ({
  usd_per_backing: inUsd(1),
  gross_backing_usd: inUsd(gross),
  fee_total_usd: inUsd(gross * FEE),
  protocol_fee_usd: inUsd(gross * (FEE - STAKER_FEE)),
  staker_fee_usd: inUsd(gross * STAKER_FEE),
});

type Live = ReturnType<typeof live>;

function split(stock: Engine, now: Live, ms: number): SplitSummary {
  const { seed } = stock;
  const day = curve(stock, ms - DAY);
  const vol24 =
    stock.volAvg *
    Math.exp(
      layered(seed.id + "v", now.t, [
        [72e5, 0.1],
        [DAY, 0.3],
      ]),
    );
  const tvl =
    POOL *
    Math.exp(
      layered(seed.id + "t", now.t, [
        [72e5, 0.01],
        [DAY, 0.04],
      ]),
    );
  const backing = (usd: number) => amount(usd / now.price, STOCK_DECIMALS);
  const from = Math.floor(ms / 6e4) * 6e4 - DAY;
  return {
    id: seed.id,
    backing: {
      mint: seed.id,
      symbol: seed.ticker,
      name: seed.name,
      decimals: STOCK_DECIMALS,
      price_usd: { value: price(now.price), priceAsOf: ms, stale: false },
    },
    generation: "receipt",
    // The pool's APY, compounded, as the API gives it.
    fee_apy_pct: price((Math.exp(stock.apr) - 1) * 100),
    k: seed.parts.length,
    labels: [],
    listed: true,
    n_per_token: BigInt(N),
    statsAsOf: ms,
    stats_24h: {
      from,
      to: from + DAY,
      volume: backing(vol24),
      fees: backing(vol24 * FEE),
      protocol_fees: backing(vol24 * (FEE - STAKER_FEE)),
      // The canvas prices APY off the 30D average volume at a fixed pool, so it holds still while
      // TVL moves. Scaling by TVL keeps fees × 365 ÷ TVL on that same APR.
      staker_fees: backing((stock.apr * tvl) / 365),
      trade_count: BigInt(Math.round(vol24 / 900)),
    },
    stats_stale: false,
    status: { paused: false, phase: "open", staking_paused: false, trading_paused: false },
    tvl: { backing: backing(tvl), usd: { value: price(tvl), priceAsOf: ms, stale: false } },
    verticals: seed.parts.map((part, i) => {
      const w = now.w[i]!;
      const usd = partPrice(now.price, w);
      return {
        index: i,
        mint: part.id,
        name: part.name,
        symbol: part.id,
        opening_weight: price(stock.openingWeights[i]!),
        weight: price(w / 100),
        price_backing: price(w / 100 / N),
        price_usd: { value: price(usd), priceAsOf: ms, stale: false },
        change_24h_pct: ((usd / partPrice(day.price, day.w[i]!) - 1) * 100).toFixed(6),
        // An estimate: the stock's volume split by share.
        volume_24h: backing((vol24 * w) / 100),
      };
    }),
  };
}

// A trade tape from the same clock: a stock's beat is when it traded. One trade per tick at most,
// so the list slides one row at a time and the ages differ. `stocks` narrows it to one split's tape.
function tape(lives: Live[], ms: number, stocks = ENGINE): TradeItem[] {
  const tick = ms / TICK_MS;
  const trades: TradeItem[] = [];
  for (let back = 0; back < 80 && trades.length < TAPE; back++) {
    const i = tick - back;
    const due = stocks.filter((stock) => i % (beat(stock.seed.id) / TICK_MS) === 0);
    if (!due.length) continue;
    const stock = due[Math.floor((hash("tape", i) + 0.5) * due.length)]!;
    const { id, parts } = stock.seed;
    const k = Math.floor((hash(id + "pick", i) + 0.5) * parts.length);
    const now = lives[ENGINE.indexOf(stock)]!;
    // Priced at today's price, so a row's dollar amount holds still as it ages.
    const usd = 120 * Math.exp((hash(id + "size", i) + 0.5) * 6);
    const gross = usd / now.price;
    const backing = (value: number) => amount(value, STOCK_DECIMALS);
    const inUsd = valued(now.price);
    trades.push({
      block_time: i * TICK_MS,
      commitment: "finalized",
      event_index: 0,
      exact: "in",
      kind: "traded",
      side: hash(id + "side", i) >= 0 ? "buy" : "sell",
      signature: `sample-${id}-${i}`,
      slot: i,
      seq: i,
      split: id,
      trader: "sample",
      vertical: k,
      tokens: amount(usd / partPrice(now.price, now.w[k]!), VERTICAL_DECIMALS),
      price_before: price(now.w[k]! / 100 / N),
      price_after: price(now.w[k]! / 100 / N),
      gross_backing: backing(gross),
      fee_total: backing(gross * FEE),
      protocol_fee: backing(gross * (FEE - STAKER_FEE)),
      staker_fee: backing(gross * STAKER_FEE),
      sets: BigInt(Math.round(gross * (1 - FEE) * 1e6)),
      staker_sets: BigInt(Math.round(gross * STAKER_FEE * 1e6)),
      ...tradeUsd(gross, inUsd),
      price_before_usd: inUsd(now.w[k]! / 100 / N),
      price_after_usd: inUsd(now.w[k]! / 100 / N),
    });
  }
  return trades;
}

const STEPS = { "1m": 6e4, "5m": 3e5, "1h": 36e5, "1d": DAY };

// Five samples of the curve per bucket. The last bucket ends on the live price, so a chart and the
// price beside it always agree.
function candles(query: CandleQuery): CandleItem[] {
  const stock = ENGINE.find((each) => each.seed.id === query.split);
  const part = stock?.seed.parts[query.vertical];
  if (!stock || !part) return [];
  const k = query.vertical;
  const step = STEPS[query.interval];
  const point = (at: { price: number; w: number[] }) => ({
    usd: partPrice(at.price, at.w[k]!),
    backing: at.w[k]! / 100 / N,
  });
  const result: CandleItem[] = [];
  for (let bucket = Math.floor(query.from / step) * step; bucket < query.to; bucket += step) {
    const end = Math.min(bucket + step, query.to);
    // The bucket still open stops at `to`: no samples from the future.
    const points = [0, 1, 2, 3].map((f) =>
      point(curve(stock, Math.min(bucket + (f / 4) * step, query.to))),
    );
    points.push(point(end === query.to ? live(stock, end) : curve(stock, end)));
    const high = (of: "usd" | "backing") => Math.max(...points.map((each) => each[of]));
    const low = (of: "usd" | "backing") => Math.min(...points.map((each) => each[of]));
    const busy = hash(part.id + "vol" + query.interval, bucket / step) + 0.5;
    const usdVolume = ((stock.volAvg * step) / DAY) * (part.w / 100) * (0.3 + 1.7 * busy * busy);
    const close = points.at(-1)!;
    const usd = (value: number) => (query.usd ? price(value) : null);
    result.push({
      bucket,
      open: price(points[0]!.backing),
      high: price(high("backing")),
      low: price(low("backing")),
      close: price(close.backing),
      // Every simulated bucket trades.
      filled: false,
      is_final: bucket + step <= query.to,
      price_ts: end,
      trade_count: BigInt(Math.round(usdVolume / 900)),
      usd_open: usd(points[0]!.usd),
      usd_high: usd(high("usd")),
      usd_low: usd(low("usd")),
      usd_close: usd(close.usd),
      usd_volume: usd(usdVolume),
      volume_backing: amount((usdVolume / close.usd) * close.backing, STOCK_DECIMALS),
      volume_tokens: amount(usdVolume / close.usd, VERTICAL_DECIMALS),
    });
  }
  return result;
}

// The canvas's demo account (data.js `seed`). Buys, Sells and stakes change it from there.
const DEMO = {
  cash: 1881.18,
  wallet: { SPCX: 1.5, NVDA: 2.4, GOOGL: 1.2, TSLA: 0.6 } as Record<string, number>,
  positions: { STAR: 1400, AWS: 760, DC: 250 } as Record<string, number>,
  stakes: [
    { stock: "SPCX", tokens: 2, days: 30 },
    { stock: "NVDA", tokens: 1, days: 12 },
  ],
};
const USDC_DECIMALS = 6;

// What the vertical mix has done to one LP token; 1 at the opening weights (note, equation 20).
const mixFactor = (stock: Engine, w: number[]) =>
  w.reduce((total, each, i) => {
    const w0 = stock.openingWeights[i]!;
    return total * (each / 100 / w0) ** w0;
  }, 1);

// Stock per LP token: it grows by the reinvested fees and moves with the mix (note, section 2).
// Fees grow at the stock's APR, with volume held at its average.
const growth = (stock: Engine, ms: number) => Math.exp((stock.apr * (ms - REF)) / YEAR);
const nav = (stock: Engine, ms: number, w: number[]) => growth(stock, ms) * mixFactor(stock, w);

/**
 * A deposit, as the canvas's data.js `depositQuote`: `x` of the Stock splits into x × N of each
 * vertical. The pool holds each at its opening weight, so it takes full sets up to the vertical it is
 * shortest of; the rest comes straight back, in vertical tokens.
 */
function positionJoin(stock: Engine, x: number, w: number[], ms: number) {
  const fit = w.map((each, i) => each / 100 / stock.openingWeights[i]!);
  const active = Math.min(...fit);
  return {
    active,
    lp: (x * active) / nav(stock, ms, w),
    back: fit.map((each) => x * N * (1 - active / each)),
  };
}

/** Vertical tokens, per index, in the Stock at the weights `w`. */
const worth = (tokens: number[], w: number[]) =>
  tokens.reduce((total, each, i) => total + partPrice(1, w[i]!) * each, 0);

/** What `lots` hold at `ms`: shares at the pool's mark. */
function lotsValue(stock: Engine, lots: Lot[], ms: number, w: number[]) {
  const lp = sum(lots, (lot) => lot.lp);
  return { lp, pooled: lp * nav(stock, ms, w) };
}

/**
 * The Stock a deposit at `at` put in the pool, worth `usd` then, that now holds `lp` shares in it. A
 * withdrawal scales them all down.
 */
type Lot = { stock: string; tokens: number; at: number; lp: number; usd: number };
/** Whole vertical tokens held, and what they cost: USD with fees, and the Stock paid or its worth then. */
type Holding = {
  split: string;
  vertical: number;
  tokens: number;
  costUsd: number;
  costBacking: number;
};
type Activity = NonNullable<Snapshot["activity"]>[number];
/** `tokens` holds Stocks; `positions` the Verticals, newest first; `activity` newest first. */
type Account = {
  cash: number;
  tokens: Record<string, number>;
  stakes: Lot[];
  positions: Holding[];
  activity: Activity[];
};

// What the demo account paid for each position (data.js `seed`): USD with fees, the Stock's price
// then, and how many days ago.
const PAID: Record<string, { usd: number; stockPrice: number; days: number }> = {
  STAR: { usd: 1180.2, stockPrice: 146.2, days: 28 },
  AWS: { usd: 842.1, stockPrice: 247.6, days: 19 },
  DC: { usd: 470.3, stockPrice: 209, days: 16 },
};

/** The fields every activity entry carries about where and when it landed. */
type Stamp = "block_time" | "commitment" | "event_index" | "seq" | "signature" | "slot" | "split";
type Entry =
  | Omit<Extract<Activity, { kind: "traded" }>, Stamp>
  | Omit<Extract<Activity, { kind: "staked" | "unstaked" }>, Stamp>
  | Omit<Extract<Activity, { kind: "sold" }>, Stamp>;

// Puts one entry on top of the wallet's activity, as it lands at `ms`.
function record(account: Account, split: string, ms: number, entry: Entry) {
  const seq = account.activity.length + 1;
  account.activity.unshift({
    ...entry,
    block_time: ms,
    commitment: "finalized",
    event_index: 0,
    seq,
    signature: `sample-wallet-${seq}`,
    slot: Math.floor(ms / TICK_MS),
    split,
  });
}

// A Buy or Sell of `tokens` that put `gross` Stock through the pool, worth `usd` then: what a Buy
// paid, fees in, or what a Sell paid out, fees out.
const traded = (
  side: "buy" | "sell",
  vertical: number,
  tokens: Amount,
  gross: number,
  usd: number,
): Entry => ({
  kind: "traded",
  side,
  exact: "in",
  trader: "sample",
  vertical,
  tokens,
  gross_backing: amount(gross, STOCK_DECIMALS),
  fee_total: amount(gross * FEE, STOCK_DECIMALS),
  protocol_fee: amount(gross * (FEE - STAKER_FEE), STOCK_DECIMALS),
  staker_fee: amount(gross * STAKER_FEE, STOCK_DECIMALS),
  sets: amount(gross * (1 - FEE), STOCK_DECIMALS).amount,
  staker_sets: amount(gross * STAKER_FEE, STOCK_DECIMALS).amount,
  ...tradeUsd(gross, valued(usd / (side === "buy" ? gross : gross * (1 - FEE)))),
  usd,
});

// `backing` is the Stock deposited or paid back out, and `tokens` the verticals that came with it. The
// deposit's own side was worth `usd` then.
const staked = (
  kind: "staked" | "unstaked",
  backing: number,
  lp: number,
  usd: number,
  tokens: number[],
): Entry => {
  const inUsd = valued(usd / backing);
  const vertical6 = (value: number) => amount(value, VERTICAL_DECIMALS);
  return {
    kind,
    owner: "sample",
    backing_amount: amount(backing, STOCK_DECIMALS),
    lp_amount: amount(lp, STOCK_DECIMALS),
    usd_per_backing: inUsd(1),
    backing_amount_usd: inUsd(backing),
    usd,
    pro_rata: { tokens: tokens.map(vertical6) },
  };
};

function demoAccount(ms: number): Account {
  const account: Account = {
    cash: DEMO.cash,
    tokens: { ...DEMO.wallet },
    positions: Object.entries(DEMO.positions).flatMap(([id, tokens]) => {
      const stock = ENGINE.find((each) => each.seed.parts.some((part) => part.id === id));
      const paid = PAID[id];
      if (!stock || !paid) return [];
      return [
        {
          split: stock.seed.id,
          vertical: stock.seed.parts.findIndex((part) => part.id === id),
          tokens,
          costUsd: paid.usd,
          costBacking: paid.usd / paid.stockPrice,
        },
      ];
    }),
    stakes: DEMO.stakes.map(({ stock, tokens, days }) => {
      const engine = ENGINE.find((each) => each.seed.id === stock)!;
      const at = ms - days * DAY;
      const then = curve(engine, at);
      return { stock, tokens, at, usd: tokens * then.price, lp: tokens / nav(engine, at, then.w) };
    }),
    activity: [],
  };
  // The seed's Buys and stakes, oldest first so each lands on top. The canvas's "Added USDC" is a
  // deposit, which the API's activity does not list.
  const seeded = [
    ...account.positions.map((held) => {
      const stock = ENGINE.find((each) => each.seed.id === held.split)!;
      const tokens = amount(held.tokens, VERTICAL_DECIMALS);
      return {
        at: ms - PAID[stock.seed.parts[held.vertical]!.id]!.days * DAY,
        split: held.split,
        entry: traded("buy", held.vertical, tokens, held.costBacking, held.costUsd),
      };
    }),
    ...account.stakes.map((lot) => ({
      at: lot.at,
      split: lot.stock,
      entry: staked("staked", lot.tokens, lot.lp, lot.usd, []),
    })),
  ].sort((a, b) => a.at - b.at);
  for (const { at, split, entry } of seeded) record(account, split, at, entry);
  return account;
}

function accountTotal(account: Account, lives: Live[], ms: number) {
  let total = account.cash;
  ENGINE.forEach((stock, s) => {
    const { seed } = stock;
    const now = lives[s]!;
    total += (account.tokens[seed.id] ?? 0) * now.price;
    for (const held of account.positions) {
      if (held.split === seed.id)
        total += held.tokens * partPrice(now.price, now.w[held.vertical]!);
    }
    const { pooled } = lotsValue(
      stock,
      account.stakes.filter((lot) => lot.stock === seed.id),
      ms,
      now.w,
    );
    total += pooled * now.price;
  });
  return total;
}

function wallet(account: Account, lives: Live[], ms: number): Wallet {
  const tokens: Record<string, Amount> = {};
  for (const [id, held] of Object.entries(account.tokens)) {
    if (held) tokens[id] = amount(held, STOCK_DECIMALS);
  }
  const stakes = ENGINE.flatMap((stock, s): StakePosition[] => {
    const lots = account.stakes.filter((lot) => lot.stock === stock.seed.id);
    if (!lots.length) return [];
    const { lp, pooled } = lotsValue(stock, lots, ms, lives[s]!.w);
    const stake = (value: number) => amount(value, STOCK_DECIMALS);
    return [
      {
        split: stock.seed.id,
        lp: stake(lp),
        value: stake(pooled),
        deposited: stake(sum(lots, (lot) => lot.tokens)),
        costUsd: sum(lots, (lot) => lot.usd),
        fees: stake(
          sum(lots, (lot) => lot.tokens * (growth(stock, ms) / growth(stock, lot.at) - 1)),
        ),
        complete: true,
        receipt: null,
      },
    ];
  });
  return {
    usdc: amount(account.cash, USDC_DECIMALS),
    tokens,
    stakes,
    // data.js `hasAccount`.
    accounts: ENGINE.flatMap(({ seed }) =>
      account.stakes.some((lot) => lot.stock === seed.id) ||
      account.positions.some((held) => held.split === seed.id)
        ? [seed.id]
        : [],
    ),
  };
}

// The staking pool, from the note's section 2. `phi` is its invariant.
const phi = (n: number[], w0: number[]) => n.reduce((total, each, i) => total * each ** w0[i]!, 1);

// The pool at its own prices: n_i = w0_i × H / w_i (note, equation 7), read off the split.
function poolOf(stock: Engine, split: SplitSummary, ms: number) {
  const H = units(split.tvl.backing);
  const w0 = stock.openingWeights;
  const n = split.verticals.map((vertical, i) => (w0[i]! * H) / Number(vertical.weight));
  return { n, w0, Q: phi(n, w0) / growth(stock, ms) };
}

// Equation 11: a buy pays `sets` full sets in and takes out the most of vertical k it can without
// lowering the invariant. Holdings and the result are in full sets, so vertical tokens are × N.
export function poolBuy(n: number[], w0: number[], k: number, sets: number) {
  const kept = n.reduce(
    (total, each, j) => (j === k ? total : total * (each / (each + sets)) ** (w0[j]! / w0[k]!)),
    n[k]!,
  );
  return n[k]! + sets - kept;
}

// The reverse of poolBuy: x of vertical k goes in, and the most full sets that keep the invariant
// merge back out as the Stock.
export function poolSell(n: number[], w0: number[], k: number, x: number) {
  const start = phi(n, w0);
  let low = 0;
  let high = x;
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (
      phi(
        n.map((each, j) => (j === k ? each + x - mid : each - mid)),
        w0,
      ) > start
    )
      low = mid;
    else high = mid;
  }
  return low;
}

// A Buy or Sell, exact in (data.js `quote` and `sellQuote`). The fee comes off the Stock going in on
// a Buy and off the Stock coming out on a Sell. USDC converts at the stock's price, with no Jupiter
// fee or slippage of its own, and `combined` then holds the whole order. Your own order does not
// move this market, so the prices after are the prices before.
function tradeQuote(stock: Engine, split: SplitSummary, ms: number, request: QuoteRequest): Quote {
  const k = request.vertical ?? -1;
  const vertical = split.verticals[k];
  if (!vertical || request.exact === "out")
    throw new Error(`Sample mode cannot quote ${request.action} ${k} exact out`);
  const buy = request.action === "buy";
  const usdc = Boolean(request.input_mint ?? request.output_mint);
  const usd = live(stock, ms).price;
  const keep = 1 - request.slippage_bps / 10_000;
  const mid = Number(vertical.price_backing); // Stock per whole vertical
  const pool = poolOf(stock, split, ms);
  const paid = {
    amount: request.amount,
    decimals: buy ? (usdc ? USDC_DECIMALS : STOCK_DECIMALS) : VERTICAL_DECIMALS,
  };
  // `gross` is the Stock that goes through the pool: in on a Buy, out on a Sell, before the fee.
  const gross = buy
    ? units(paid) / (usdc ? usd : 1)
    : poolSell(pool.n, pool.w0, k, units(paid) / N);
  const tokens = buy ? poolBuy(pool.n, pool.w0, k, gross * (1 - FEE)) * N : units(paid);
  const payout = buy ? 0 : gross * (1 - FEE);
  const backing = (value: number) => amount(value, STOCK_DECIMALS);
  const vertical6 = (value: number) => amount(value, VERTICAL_DECIMALS);
  const cash = (value: number) => amount(value * usd, USDC_DECIMALS);
  const prices = split.verticals.map((each) => each.price_backing ?? "0");
  return {
    fees: {
      dust: backing(0),
      fee_total: backing(gross * FEE),
      protocol: backing(gross * (FEE - STAKER_FEE)),
      protocol_accrual: backing(gross * (FEE - STAKER_FEE)),
      staker: backing(gross * STAKER_FEE),
    },
    hint: {},
    impact_bps: String(
      Math.round((buy ? 1 - (tokens * mid) / gross : 1 - payout / (tokens * mid)) * 10_000),
    ),
    input_amount: buy ? backing(gross) : paid,
    output_amount: buy ? vertical6(tokens) : backing(payout),
    min_out: buy ? vertical6(tokens * keep) : backing(payout * keep),
    payout: buy ? null : backing(payout),
    tokens: vertical6(tokens),
    prices_before: prices,
    prices_after: prices,
    program_amount: buy ? backing(gross).amount : BigInt(0),
    sets: backing(buy ? gross * (1 - FEE) : gross).amount,
    combined: usdc
      ? {
          backing_remainder: backing(0),
          input_amount: paid,
          output_amount: buy ? vertical6(tokens) : cash(payout),
          min_out: buy ? vertical6(tokens * keep) : cash(payout * keep),
        }
      : null,
  };
}

/**
 * Sell All (data.js `basketQuote`): whole sets turn back into the Stock at par with no fee, and only
 * the rest sells to the pool, for one minimum. The pool refuses a rest under its smallest order, so
 * then only the whole sets sell; with none, nothing can.
 */
function basketQuote(stock: Engine, split: SplitSummary, ms: number, request: QuoteRequest): Quote {
  const asked = request.receipts!;
  const { n: start, w0 } = poolOf(stock, split, ms);
  const least = asked.reduce((min, each) => (each < min ? each : min));
  const vertical6 = (value: bigint): Amount => ({ amount: value, decimals: VERTICAL_DECIMALS });
  const sets = units(vertical6(least)) / N;
  let n = start;
  let curve = 0;
  asked.forEach((each, k) => {
    const x = units(vertical6(each - least)) / N;
    if (!x) return;
    const out = poolSell(n, w0, k, x);
    n = n.map((held, j) => (j === k ? held + x - out : held - out));
    curve += out;
  });
  const small = curve > 0 && curve < MIN_ORDER;
  if (small && !least)
    throw Object.assign(new Error("Under the pool's smallest order"), { code: TOO_SMALL });
  if (small) curve = 0;
  const debits = small ? asked.map(() => least) : asked;
  const payout = sets + curve * (1 - FEE);
  const usd = live(stock, ms).price;
  const keep = 1 - request.slippage_bps / 10_000;
  const backing = (value: number) => amount(value, STOCK_DECIMALS);
  const cash = (value: number) => amount(value * usd, USDC_DECIMALS);
  const prices = split.verticals.map((each) => each.price_backing ?? "0");
  const sold = vertical6(debits.reduce((total, each) => total + each));
  const mid = debits.reduce(
    (total, each, i) => total + units(vertical6(each)) * Number(prices[i]),
    0,
  );
  return {
    fees: {
      dust: backing(0),
      fee_total: backing(curve * FEE),
      protocol: backing(curve * (FEE - STAKER_FEE)),
      protocol_accrual: backing(curve * (FEE - STAKER_FEE)),
      staker: backing(curve * STAKER_FEE),
    },
    hint: {},
    impact_bps: String(Math.round((1 - payout / mid) * 10_000)),
    input_amount: sold,
    output_amount: backing(payout),
    min_out: backing(payout * keep),
    payout: backing(payout),
    tokens: sold,
    prices_before: prices,
    prices_after: prices,
    program_amount: BigInt(0),
    sets: backing(sets + curve).amount,
    receipts: {
      debits: debits.map(vertical6),
      credits: debits.map(() => vertical6(BigInt(0))),
      sets: backing(sets),
      curve: backing(curve),
    },
    combined: request.output_mint
      ? {
          backing_remainder: backing(0),
          input_amount: sold,
          output_amount: cash(payout),
          min_out: cash(payout * keep),
        }
      : null,
  };
}

/**
 * A withdrawal of `lp` shares from `lots`, as the canvas's data.js `withdrawQuote`: it takes the same
 * fraction of the pool's holdings, with `uses` of the wallet's own verticals on top. Whole sets merge
 * back into the Stock; what can't make a whole set is paid in vertical tokens.
 */
function positionExit(
  stock: Engine,
  lots: Lot[],
  lp: number,
  ms: number,
  w: number[],
  uses: number[],
) {
  const held = lotsValue(stock, lots, ms, w);
  const fraction = held.lp > 0 ? Math.min(lp / held.lp, 1) : 0;
  const out = w.map(
    (each, i) =>
      (fraction * held.pooled * N * stock.openingWeights[i]!) / (each / 100) + (uses[i] ?? 0),
  );
  const payout = Math.min(...out) / N;
  return { payout, tokens: out.map((each) => each - payout * N) };
}

// Deposits and withdrawals have no fee and move no vertical prices. A withdrawal reads the wallet's
// own position, as the API's `unstake_position` quote does with `wallet`.
function quoteAt(snapshot: Snapshot, request: QuoteRequest, stakes: Lot[]): Quote {
  const stock = ENGINE.find((each) => each.seed.id === request.split);
  const split = snapshot.splits.find((each) => each.id === request.split);
  const { action } = request;
  if (stock && split && action === "sell" && request.receipts)
    return basketQuote(stock, split, snapshot.at, request);
  if (stock && split && (action === "buy" || action === "sell"))
    return tradeQuote(stock, split, snapshot.at, request);
  if (!stock || !split || (action !== "stake_position" && action !== "unstake_position"))
    throw new Error(`Sample mode cannot quote ${action} on ${request.split}`);
  const w = split.verticals.map((vertical) => Number(vertical.weight) * 100);
  const staking = action === "stake_position";
  // Share decimals equal backing decimals.
  const input = { amount: request.amount, decimals: STOCK_DECIMALS };
  const backing = (value: number) => amount(value, STOCK_DECIMALS);
  const vertical6 = (value: number) => amount(value, VERTICAL_DECIMALS);
  const zero = backing(0);
  const prices = split.verticals.map((vertical) => vertical.price_backing ?? "0");
  const uses = w.map((_, i) => ({
    amount: request.receipts?.[i] ?? BigInt(0),
    decimals: VERTICAL_DECIMALS,
  }));
  const join = staking ? positionJoin(stock, units(input), w, snapshot.at) : null;
  const exit = staking
    ? null
    : positionExit(
        stock,
        stakes.filter((lot) => lot.stock === request.split),
        units(input),
        snapshot.at,
        w,
        uses.map(units),
      );
  const out = join ? join.lp : exit!.payout;
  return {
    fees: { dust: zero, fee_total: zero, protocol: zero, protocol_accrual: zero, staker: zero },
    hint: {},
    input_amount: input,
    output_amount: backing(out),
    lp: join ? backing(out) : input,
    payout: join ? null : backing(out),
    min_out: backing(out * (1 - request.slippage_bps / 10_000)),
    prices_before: prices,
    prices_after: prices,
    program_amount: staking ? request.amount : BigInt(0),
    sets: BigInt(0),
    receipts: {
      debits: uses,
      credits: (join ? join.back : exit!.tokens).map(vertical6),
      sets: backing(join ? units(input) * join.active : out),
      curve: zero,
    },
  };
}

const positions = (account: Account): Position[] =>
  account.positions.map((held) => ({
    split: held.split,
    vertical: held.vertical,
    tokens: amount(held.tokens, VERTICAL_DECIMALS),
    costUsd: held.costUsd,
    costBacking: amount(held.costBacking, STOCK_DECIMALS),
    entryUsd: (held.costUsd * (1 - FEE)) / held.tokens,
  }));

const holding = (account: Account, request: QuoteRequest) =>
  account.positions.find(
    (each) => each.split === request.split && each.vertical === request.vertical,
  );

// data.js `openPosition`: a Buy that filled takes what it paid from the wallet and adds to the
// position, one per vertical.
function openPosition(account: Account, request: QuoteRequest, fill: Quote, ms: number) {
  const usdc = Boolean(request.input_mint ?? request.output_mint);
  const paid = (fill.combined ?? fill).input_amount;
  const spent = units(paid);
  const stock = request.split;
  const balance = usdc ? account.cash : (account.tokens[stock] ?? 0);
  // The balance shown is rounded to base units, so MAX can be a hair over the one kept.
  if (spent > balance + 10 ** -paid.decimals)
    throw new Error(`Only ${balance} ${usdc ? "USDC" : stock} to pay with`);
  if (usdc) account.cash = Math.max(balance - spent, 0);
  else account.tokens[stock] = Math.max(balance - spent, 0);
  let held = holding(account, request);
  if (!held) {
    held = { split: stock, vertical: request.vertical!, tokens: 0, costUsd: 0, costBacking: 0 };
    account.positions.unshift(held);
  }
  held.tokens += units(fill.output_amount);
  const engine = ENGINE.find((each) => each.seed.id === stock)!;
  const usd = usdc ? spent : spent * live(engine, ms).price;
  held.costUsd += usd;
  // The Stock that went into the pool, either way.
  held.costBacking += units(fill.input_amount);
  record(
    account,
    stock,
    ms,
    traded("buy", held.vertical, fill.tokens!, units(fill.input_amount), usd),
  );
}

// data.js `takeTokens`: takes `tokens` of a vertical held, with its share of the cost.
function takeTokens(account: Account, split: string, vertical: number, tokens: number) {
  if (!tokens) return;
  const held = account.positions.find((each) => each.split === split && each.vertical === vertical);
  if (!held || tokens > held.tokens + 1e-6)
    throw new Error(`Only ${held?.tokens ?? 0} tokens to sell`);
  const keep = 1 - tokens / held.tokens;
  // Less than one base unit left is dust: the whole position is gone.
  if (held.tokens * keep < 1e-6) account.positions.splice(account.positions.indexOf(held), 1);
  else
    Object.assign(held, {
      tokens: held.tokens * keep,
      costUsd: held.costUsd * keep,
      costBacking: held.costBacking * keep,
    });
}

// data.js `addTokens`: verticals that can't make a whole Stock are the wallet's, at today's price.
function addTokens(account: Account, stock: string, credits: number[], now: Live) {
  credits.forEach((tokens, vertical) => {
    if (tokens <= 0) return;
    const usd = tokens * partPrice(now.price, now.w[vertical]!);
    const held = account.positions.find(
      (each) => each.split === stock && each.vertical === vertical,
    );
    if (held) {
      held.tokens += tokens;
      held.costUsd += usd;
      held.costBacking += usd / now.price;
    } else
      account.positions.unshift({
        split: stock,
        vertical,
        tokens,
        costUsd: usd,
        costBacking: usd / now.price,
      });
  });
}

// data.js `sellPosition` and `sellAll`: a Sell that filled takes from each position it sold, and pays
// the wallet in USDC or the Stock.
function sellPosition(account: Account, request: QuoteRequest, fill: Quote, ms: number) {
  const sold =
    fill.receipts?.debits.map(units) ??
    Array.from({ length: request.vertical! + 1 }, (_, i) =>
      i === request.vertical ? units(fill.input_amount) : 0,
    );
  sold.forEach((tokens, vertical) => takeTokens(account, request.split, vertical, tokens));
  const got = units((fill.combined ?? fill).output_amount);
  const usdc = Boolean(request.output_mint);
  if (usdc) account.cash += got;
  else account.tokens[request.split] = (account.tokens[request.split] ?? 0) + got;
  const engine = ENGINE.find((each) => each.seed.id === request.split)!;
  // A Sell's `sets` is the Stock that came out, before the fee.
  const gross = units({ amount: fill.sets, decimals: STOCK_DECIMALS });
  const usd = usdc ? got : got * live(engine, ms).price;
  const one = sold.findIndex(Boolean);
  record(
    account,
    request.split,
    ms,
    sold.filter(Boolean).length === 1
      ? traded("sell", one, fill.tokens!, gross, usd)
      : {
          kind: "sold",
          owner: "sample",
          tokens: fill.receipts!.debits,
          gross_backing: amount(gross, STOCK_DECIMALS),
          fee_total: fill.fees.fee_total,
          usd_per_backing: valued(usd / units(fill.output_amount))(1),
          usd,
        },
  );
}

function snapshotAt(account: Account, ms: number): Snapshot {
  const lives = ENGINE.map((stock) => live(stock, ms));
  return {
    at: ms,
    splits: ENGINE.map((stock, i) => split(stock, lives[i]!, ms)),
    trades: tape(lives, ms),
    positions: positions(account),
    totalUsd: accountTotal(account, lives, ms),
    wallet: wallet(account, lives, ms),
    activity: [...account.activity],
  };
}

// The account is kept in localStorage, as the canvas keeps its demo state, so a reload and every tab
// see the same one. JSON has no bigint, so each is written as `{ bigint: "…" }`.
// 3: a deposit hands back what the pool can't take, and keeps only what it can.
const KEY = "verticals-sample-3";
type Store = Pick<Storage, "getItem" | "setItem">;

function browserStorage(): Store | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined; // Storage blocked.
  }
}

const save = (account: Account) =>
  JSON.stringify(account, (_, value) =>
    typeof value === "bigint" ? { bigint: String(value) } : value,
  );

// The saved account, or null when it is missing or not one.
function load(text: string | null | undefined): Account | null {
  try {
    const saved = JSON.parse(text ?? "null", (_, value) =>
      typeof value?.bigint === "string" ? BigInt(value.bigint) : value,
    ) as Partial<Account> | null;
    const ok =
      typeof saved?.cash === "number" &&
      typeof saved.tokens === "object" &&
      [saved.stakes, saved.positions, saved.activity].every(Array.isArray);
    return ok ? (saved as Account) : null;
  } catch {
    return null;
  }
}

export function createSampleMarket(
  now: () => number = Date.now,
  storage: Store | undefined = browserStorage(),
): MarketData {
  const read = () => {
    try {
      return load(storage?.getItem(KEY));
    } catch {
      return null; // Storage blocked.
    }
  };
  let account = read() ?? demoAccount(now());
  let cached: Snapshot | undefined;
  let tapes = { at: NaN, bySplit: new Map<string, TradeItem[]>() };
  let clock: ReturnType<typeof setInterval> | undefined;
  const listeners = new Set<() => void>();
  const tick = () => Math.floor(now() / TICK_MS) * TICK_MS;
  // While watched, the snapshot moves only when the listeners hear of it: on the clock's tick or a
  // change (useSyncExternalStore's rule). Unwatched, it follows the clock.
  const getSnapshot = () => {
    if (!cached || (!listeners.size && cached.at !== tick())) cached = snapshotAt(account, tick());
    return cached;
  };
  // The account changed: every screen reads a new snapshot now, not at the next tick.
  const refresh = () => {
    cached = undefined;
    for (const each of listeners) each();
  };
  const changed = () => {
    try {
      storage?.setItem(KEY, save(account));
    } catch {
      // Blocked storage: the order still shows until the next reload.
    }
    refresh();
  };
  // Another tab changed the account. Cleared or unreadable, it starts from the demo again.
  if (typeof window !== "undefined")
    window.addEventListener("storage", (event) => {
      if (event.key !== KEY) return;
      account = load(event.newValue) ?? demoAccount(now());
      refresh();
    });
  return {
    // The market clock runs only while someone is watching.
    subscribe(listener) {
      listeners.add(listener);
      clock ??= setInterval(() => {
        if (typeof document !== "undefined" && document.hidden) return;
        if (cached?.at === tick()) return;
        cached = snapshotAt(account, tick());
        for (const each of listeners) each();
      }, TICK_MS);
      return () => {
        listeners.delete(listener);
        if (listeners.size) return;
        clearInterval(clock);
        clock = undefined;
      };
    },
    getSnapshot,
    async candles(query) {
      return candles(query);
    },
    // Worked out once per split per snapshot: screens read it on every render.
    trades(split) {
      const { at } = getSnapshot();
      if (tapes.at !== at) tapes = { at, bySplit: new Map() };
      let list = tapes.bySplit.get(split);
      if (!list) {
        const stock = ENGINE.filter((each) => each.seed.id === split);
        list = stock.length
          ? tape(
              ENGINE.map((each) => live(each, at)),
              at,
              stock,
            )
          : [];
        tapes.bySplit.set(split, list);
      }
      return list;
    },
    async quote(request) {
      return quoteAt(getSnapshot(), request, account.stakes);
    },
    // The canvas's stand-in for buying the Stock elsewhere: it fills at once, at the stock's price.
    buyStock(split, tokens) {
      const s = ENGINE.findIndex((each) => each.seed.id === split);
      const x = units({ amount: tokens, decimals: STOCK_DECIMALS });
      const cost = x * live(ENGINE[s]!, getSnapshot().at).price;
      if (cost > account.cash) throw new Error(`Only ${account.cash.toFixed(2)} USDC`);
      account.cash -= cost;
      account.tokens[split] = (account.tokens[split] ?? 0) + x;
      changed();
    },
    // Signs the floor now and lands a tick later on whatever the market is by then (note, section 2.3).
    async execute(request) {
      // With USDC, the order's floor and what it pays and gets are `combined`.
      const signed = quoteAt(getSnapshot(), request, account.stakes);
      const floor = units((signed.combined ?? signed).min_out!);
      await new Promise((resolve) => setTimeout(resolve, TICK_MS));
      const snapshot = getSnapshot();
      const fill = quoteAt(snapshot, request, account.stakes);
      const order = fill.combined ?? fill;
      const out = units(order.output_amount);
      if (out < floor) return null;
      if (request.action === "buy") openPosition(account, request, fill, snapshot.at);
      if (request.action === "sell") sellPosition(account, request, fill, snapshot.at);
      if (request.action === "buy" || request.action === "sell") {
        changed();
        return { signature: null };
      }
      const stock = request.split;
      const x = units(order.input_amount);
      const engine = ENGINE.find((each) => each.seed.id === stock)!;
      const now = live(engine, snapshot.at);
      const credits = fill.receipts!.credits.map(units);
      if (request.action === "stake_position") {
        const held = account.tokens[stock] ?? 0;
        if (x > held + 1e-7) throw new Error(`Only ${held} ${stock} to deposit`);
        account.tokens[stock] = Math.max(held - x, 0);
        const { active, lp } = positionJoin(engine, x, now.w, snapshot.at);
        const usd = x * active * now.price;
        account.stakes.push({ stock, tokens: x * active, at: snapshot.at, usd, lp });
        addTokens(account, stock, credits, now);
        record(account, stock, snapshot.at, staked("staked", x, lp, usd, credits));
      } else {
        const lots = account.stakes.filter((lot) => lot.stock === stock);
        const lp = sum(lots, (lot) => lot.lp);
        if (x > lp + 1e-8) throw new Error(`Only ${lp} ${stock} shares to withdraw`);
        const keep = Math.max(1 - x / lp, 0);
        account.stakes = account.stakes.flatMap((lot) => {
          if (lot.stock !== stock) return [lot];
          // Less than one base unit left is dust: the whole deposit is out.
          return lot.lp * keep < 1e-8
            ? []
            : [
                {
                  ...lot,
                  tokens: lot.tokens * keep,
                  lp: lot.lp * keep,
                  usd: lot.usd * keep,
                },
              ];
        });
        const uses = fill.receipts!.debits.map(units);
        uses.forEach((tokens, vertical) => takeTokens(account, stock, vertical, tokens));
        account.tokens[stock] = (account.tokens[stock] ?? 0) + out;
        addTokens(account, stock, credits, now);
        const usd = (out + worth(credits, now.w) - worth(uses, now.w)) * now.price;
        record(account, stock, snapshot.at, staked("unstaked", out, x, usd, credits));
      }
      changed();
      return { signature: null };
    },
  };
}
