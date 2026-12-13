// Real mode's order flow against a stand-in API, wallet and RPC: one test per way an order ends
// (#22's error table).
import assert from "node:assert/strict";
import { setMaxListeners } from "node:events";
import { mock, type TestContext, test } from "node:test";

import type { TradePrint } from "@verticals/api-client";

import {
  closeBefore,
  createRealMarket,
  inUsd,
  lessExits,
  cursorTime,
  nothingNew,
  placeOrder,
  sendSigned,
  stakesOf,
  withCosts,
  withPool,
  withPrints,
  withWallet,
} from "./real.ts";
import {
  chartBars,
  chartLists,
  coverLists,
  coverStocks,
  current,
  discoverDrawn,
  discoverList,
  drawSparks,
  movers,
  overviewSparks,
  periodQuery,
  shareColumns,
  SLOW_MS,
  sparkPaths,
  sparksFor,
  splitStocks,
  ticketRequest,
  tradePage,
  tradeSnapshot,
  tradeView,
  type VerticalRow,
  verticalRows,
} from "../view.ts";
import { restartsOn } from "./receipt.ts";
import { starter, takeOver, tradeStarter } from "./starter.ts";
import {
  type CandleItem,
  type Gate,
  type MarketData,
  type Position,
  type QuoteRequest,
  type Snapshot,
  type SplitSummary,
  type StakeItem,
  TEST_USD,
} from "./types.ts";

// The app times its overviews by `performance.now`, which setting the computer's clock does not
// move. Mocked timers do not move it either: here it follows their clock, unless a test gives its own.
mock.method(performance, "now", () => Date.now());

const ORDER: QuoteRequest = {
  split: "91Mpvf6NDQ31cdvx1JXovEN7dyCiii4UzY2QfhK3Z25B",
  action: "buy",
  vertical: 1,
  amount: BigInt(1_000_000),
  exact: "in",
  slippage_bps: 50,
};

type Status = "pending" | "processed" | "confirmed" | "finalized" | "failed" | "expired";

/** What the stand-ins saw, and what they answer. Each answer runs once per call, in order. */
function stage({
  quote = () => ({}),
  build = () => ({}),
  sign = (tx: Uint8Array) => tx,
  send = () => "sig1",
  statuses = () => ["confirmed", "finalized"],
}: {
  quote?: (n: number) => object;
  build?: (n: number) => object;
  sign?: (tx: Uint8Array) => Uint8Array;
  send?: (n: number) => string;
  /** What the tx channel says about the nth order sent. */
  statuses?: (n: number) => (Status | { failed: string })[];
} = {}) {
  const seen = {
    quotes: 0,
    builds: 0,
    signs: 0,
    sends: 0,
    tracks: 0,
    steps: [] as string[],
    pins: [] as (boolean | undefined)[],
  };
  const rest = {
    quote: async () => {
      const n = seen.quotes++;
      return { data: { quote_id: `q${n}`, ...quote(n) } };
    },
    post: async (_path: string, init: { body: { pin_seq?: boolean } }) => {
      seen.pins.push(init.body.pin_seq);
      const n = seen.builds++;
      return {
        data: {
          transaction: btoa("unsigned"),
          last_valid_block_height: 100,
          quote: {},
          ...build(n),
        },
      };
    },
  };
  // The tx channel: walks through `statuses`, a tick apart.
  const tracker = {
    track: ({ signature }: { signature: string }) => {
      let data: object | undefined;
      const listeners = new Set<() => void>();
      const said = statuses(seen.tracks++);
      void (async () => {
        for (const each of said) {
          await new Promise((resolve) => setTimeout(resolve, 1));
          data =
            typeof each === "string"
              ? { signature, slot: 1, fills: [], status: each }
              : {
                  signature,
                  slot: 1,
                  fills: [],
                  status: "failed",
                  error: { name: each.failed, retryable: false },
                };
          listeners.forEach((listener) => listener());
        }
      })();
      return {
        getSnapshot: () => ({ status: "live", lastSeq: 1, data, error: null }),
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
    },
  };
  const deps = {
    rest,
    tracker,
    wallet: "8HWT15PRn5UKLNxj8po8zGANQqUN9nBv2q8PZCpc8A5K",
    sign: async (tx: Uint8Array) => {
      seen.signs++;
      return sign(tx);
    },
    send: async () => send(seen.sends++),
  } as unknown as Parameters<typeof placeOrder>[1];
  const run = () => placeOrder(ORDER, deps, (step) => seen.steps.push(step));
  return { seen, run };
}

const thrown = (code: string) => (error: unknown) => {
  assert.equal((error as { code?: string }).code, code);
  return true;
};
const throws = (code: string) => {
  throw Object.assign(new Error(code), { code });
};

test("an order asks the wallet, is sent once, and fills when the tx channel says confirmed", async () => {
  const { seen, run } = stage();
  // Its signature, for the explorer link (VER-19).
  assert.equal(await run(), "sig1");
  assert.deepEqual(seen.steps, ["sign", "sent"]);
  // Processed is not done: it waits on, and never sends again.
  assert.equal(seen.sends, 1);
  // Built without the seq pin (VER-23): the signed min out bounds the fill.
  assert.deepEqual(seen.pins, [false]);
});

test("done at confirmed, without waiting the slots to finalized", async () => {
  const { seen, run } = stage({ statuses: () => ["processed", "confirmed"] });
  assert.equal(await run(), "sig1");
  assert.equal(seen.sends, 1);
});

test("refused by the RPC's simulation for slippage: cancelled, nothing moved", async () => {
  const { seen, run } = stage({
    send: () => {
      throw Object.assign(new Error("simulation failed"), {
        rpc: {
          code: -32002,
          message: "",
          data: { err: { InstructionError: [2, { Custom: 6012 }] } },
        },
      });
    },
  });
  assert.equal(await run(), null);
  assert.deepEqual(seen.steps, ["sign"]);
});

test("failed on chain for slippage: cancelled", async () => {
  const { run } = stage({ statuses: () => ["processed", { failed: "SlippageExceeded" }] });
  assert.equal(await run(), null);
});

test("failed on chain: the error carries the signature, for the explorer link", async () => {
  const { run } = stage({ statuses: () => ["processed", { failed: "InstructionError" }] });
  await assert.rejects(run(), (error) => (error as { signature?: string }).signature === "sig1");
});

test("declined in the wallet: stops with declined, nothing sent", async () => {
  const { seen, run } = stage({
    sign: () => {
      throw new Error("User rejected the request.");
    },
  });
  await assert.rejects(run(), thrown("declined"));
  assert.equal(seen.sends, 0);
});

// VER-24: a refusal never opens the wallet again, and the price tells a block from a no.
const priced = {
  quote: () => ({ output_amount: { amount: "100", decimals: 6 } }),
  build: () => ({ quote: { min_out: { amount: "99", decimals: 6 } } }),
};
const userNo = () => {
  throw Object.assign(new Error("User rejected the request."), { code: 4001 });
};

test("blocked in the wallet once the price moved past the limit: stops with blocked, asked once", async () => {
  const { seen, run } = stage({
    ...priced,
    quote: (n) => ({ output_amount: { amount: n === 0 ? "100" : "98", decimals: 6 } }),
    // Closing the wallet's warning reads as a no.
    sign: userNo,
  });
  await assert.rejects(run(), thrown("blocked"));
  // The first quote and the check after the refusal.
  assert.deepEqual([seen.quotes, seen.signs, seen.sends], [2, 1, 0]);
});

test("declined in the wallet while the order still fills: stops with declined, asked once", async () => {
  const { seen, run } = stage({ ...priced, sign: userNo });
  await assert.rejects(run(), thrown("declined"));
  assert.deepEqual([seen.quotes, seen.signs, seen.sends], [2, 1, 0]);
});

test("a 4001 wallet-adapter wraps still reads as declined", async () => {
  const { run } = stage({
    ...priced,
    sign: () => {
      throw Object.assign(new Error("Unexpected error"), { error: { code: 4001 } });
    },
  });
  await assert.rejects(run(), thrown("declined"));
});

test("the wallet fails with no word from the user: stops with wallet_failed", async () => {
  const { run } = stage({
    ...priced,
    sign: () => {
      throw new Error("Internal JSON-RPC error.");
    },
  });
  await assert.rejects(run(), thrown("wallet_failed"));
});

test("simulation_failed: the wallet never opens", async () => {
  const { seen, run } = stage({ build: () => ({ simulation: { err: "InsufficientFunds" } }) });
  await assert.rejects(run(), thrown("simulation_failed"));
  assert.equal(seen.signs, 0);
  assert.deepEqual(seen.steps, []);
});

test("a quote that keeps expiring is quoted afresh twice, then stops", async () => {
  const { seen, run } = stage({ build: () => throws("quote_expired") });
  await assert.rejects(run(), thrown("quote_expired"));
  assert.equal(seen.quotes, 3);
  assert.equal(seen.signs, 0);
});

test("an expired blockhash starts again from the quote and signs fresh bytes", async () => {
  const { seen, run } = stage({
    statuses: (n) => (n === 0 ? ["expired"] : ["finalized"]),
    send: (n) => `sig${n}`,
  });
  assert.equal(await run(), "sig1");
  assert.deepEqual([seen.quotes, seen.signs, seen.sends], [2, 2, 2]);
});

test("no_route: stops at the quote, without retrying", async () => {
  const { seen, run } = stage({ quote: () => throws("no_route") });
  await assert.rejects(run(), thrown("no_route"));
  assert.equal(seen.quotes, 1);
});

test("the RPC's refusals: a missing blockhash or a stale pool rebuilds, a slipped order is told apart", async (t: TestContext) => {
  const answer = (err: unknown) =>
    t.mock.method(globalThis, "fetch", async () =>
      Response.json({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32002, message: "no", data: { err } },
      }),
    );
  answer("BlockhashNotFound");
  await assert.rejects(sendSigned("http://rpc", new Uint8Array([1])), thrown("blockhash_expired"));
  answer({ InstructionError: [2, { Custom: 6010 }] });
  await assert.rejects(sendSigned("http://rpc", new Uint8Array([1])), thrown("quote_expired"));
  answer({ InstructionError: [2, { Custom: 6012 }] });
  await assert.rejects(sendSigned("http://rpc", new Uint8Array([1])), (error) => {
    assert.equal((error as { code?: string }).code, undefined);
    return true;
  });
  // The Test USD program's "price moved" starts over an order that uses it, and no other.
  answer({ InstructionError: [3, { Custom: 6006 }] });
  const restarts = restartsOn({ ...ORDER, output_mint: TEST_USD.mint });
  await assert.rejects(
    sendSigned("http://rpc", new Uint8Array([1]), restarts),
    thrown("quote_expired"),
  );
  await assert.rejects(
    sendSigned("http://rpc", new Uint8Array([1]), restartsOn(ORDER)),
    (error) => (error as { code?: string }).code === undefined,
  );
});

// Costs, off the wallet's activity.

const amount = (value: number, decimals = 6) => ({
  amount: BigInt(Math.round(value * 10 ** decimals)),
  decimals,
});

/** One Buy or Sell of vertical 1, the nth thing the wallet did. */
const traded = (
  n: number,
  side: "buy" | "sell",
  tokens: number,
  gross: number,
  fee: number,
  usd: number | null,
) =>
  ({
    kind: "traded",
    side,
    exact: "in",
    split: ORDER.split,
    vertical: 1,
    trader: "8HWT15PRn5UKLNxj8po8zGANQqUN9nBv2q8PZCpc8A5K",
    seq: n,
    slot: n,
    block_time: n * 60_000,
    signature: `sig${n}`,
    event_index: 0,
    commitment: "finalized",
    tokens: amount(tokens),
    gross_backing: amount(gross),
    fee_total: amount(fee),
    protocol_fee: amount(0),
    staker_fee: amount(fee),
    sets: BigInt(0),
    staker_sets: BigInt(0),
    usd,
  }) as NonNullable<Snapshot["activity"]>[number];

const holding = (tokens: number): Position => ({
  split: ORDER.split,
  vertical: 1,
  tokens: amount(tokens),
  costUsd: null,
  costBacking: null,
  entryUsd: null,
});

const costed = (position: Position) => ({
  costUsd: position.costUsd === null ? null : Number(position.costUsd.toFixed(6)),
  costBacking:
    position.costBacking &&
    Number(position.costBacking.amount) / 10 ** position.costBacking.decimals,
  entryUsd: position.entryUsd === null ? null : Number(position.entryUsd.toFixed(6)),
});

test("two Buys and a part Sell: the Sell takes its share of the cost, the average stays", () => {
  // The Stock at $2 both times; newest first, as the API lists it.
  const activity = [
    traded(3, "sell", 50, 7.5, 0.0375, 14.925),
    traded(2, "buy", 100, 20.1, 0.1, 40.2),
    traded(1, "buy", 100, 10.05, 0.05, 20.1),
  ];
  const [position] = withCosts([holding(150)], activity);
  assert.deepEqual(costed(position!), {
    // 30.15 paid for 200, three quarters left.
    costBacking: 22.6125,
    costUsd: 45.225,
    // $60 before fees over 200 tokens, before and after the Sell.
    entryUsd: 0.3,
  });
});

test("devnet: no USD price, so the cost is in the Stock alone", () => {
  const activity = [
    traded(2, "sell", 50, 7.5, 0.0375, null),
    traded(1, "buy", 200, 30.15, 0.15, null),
  ];
  assert.deepEqual(costed(withCosts([holding(150)], activity)[0]!), {
    costBacking: 22.6125,
    costUsd: null,
    entryUsd: null,
  });
});

test("sold out, then bought again: the cost starts over", () => {
  const activity = [
    traded(3, "buy", 50, 5.025, 0.025, 10.05),
    traded(2, "sell", 100, 9, 0.045, null),
    traded(1, "buy", 100, 10.05, 0.05, null),
  ];
  assert.deepEqual(costed(withCosts([holding(50)], activity)[0]!), {
    costBacking: 5.025,
    costUsd: 10.05,
    entryUsd: 0.2,
  });
});

test("a position with no Buys on record keeps no cost", () => {
  assert.deepEqual(withCosts([holding(10)], []), [holding(10)]);
});

// Stakes: the API's figures, with the USD that went in off the wallet's activity.

/** A stake or unstake on the split, the nth thing the wallet did. */
const staking = (n: number, kind: "staked" | "unstaked", backing: number, usd: number | null) =>
  ({
    kind,
    split: ORDER.split,
    owner: "8HWT15PRn5UKLNxj8po8zGANQqUN9nBv2q8PZCpc8A5K",
    seq: n,
    slot: n,
    block_time: n * 60_000,
    signature: `sig${n}`,
    event_index: 0,
    commitment: "finalized",
    backing_amount: amount(backing),
    lp_amount: amount(backing),
    usd,
  }) as NonNullable<Snapshot["activity"]>[number];

const item = (lp: number, value: number, pnl: number, fees: number): StakeItem => ({
  split: ORDER.split,
  lp_balance: amount(lp),
  value: amount(value),
  total_pnl: amount(pnl),
  fee_earned: amount(fees),
  complete: true,
  receipt: [amount(0)],
});

test("devnet stake, as 8HWT reads: what went in is net of the unstake; no USD", () => {
  // Staked 2 GOOGLX, unstaked half: the API says 1.000014 now, +0.000014 in all, 0.000148 of it fees.
  const activity = [staking(2, "unstaked", 1, null), staking(1, "staked", 2, null)];
  const [stake] = stakesOf([item(0.999999, 1.000014, 0.000014, 0.000148)], activity);
  assert.deepEqual(
    {
      value: Number(stake!.value.amount) / 1e6,
      deposited: Number(stake!.deposited!.amount) / 1e6,
      fees: Number(stake!.fees!.amount) / 1e6,
      costUsd: stake!.costUsd,
      complete: stake!.complete,
    },
    { value: 1.000014, deposited: 1, fees: 0.000148, costUsd: null, complete: true },
  );
});

test("staking mode 1: a stake carries its receipt; LP from before mode 1 alone is left out", () => {
  const mode1 = { ...item(1.5, 1.6, 0, 0), receipt: [amount(0.2)], receipt_value: amount(0.1) };
  const [stake] = stakesOf([mode1], []);
  assert.equal(stake!.receipt!.amount, amount(0.1).amount);
  // No receipt, no position: `unstake_position` answers no_position, as 8HWT's devnet LP does.
  assert.deepEqual(stakesOf([{ ...item(1.5, 1.6, 0, 0), receipt: null }], []), []);
});

test("an exit the API has not counted yet comes off its stake, till the API's balance moves", () => {
  const mode1 = { ...item(1.5, 1.6, 0, 0), receipt: [amount(0.2)], receipt_value: amount(0.1) };
  const exits = new Map([[ORDER.split, { lp: amount(1.5).amount, burned: amount(0.5).amount }]]);
  const [less] = lessExits([mode1], exits);
  assert.equal(less!.lp_balance.amount, amount(1).amount);
  // 1.5 of value at the mark less a third, and the receipt kept: 1.0 + 0.1.
  assert.equal(less!.value.amount, amount(1.1).amount);
  // A full exit leaves nothing to show.
  exits.set(ORDER.split, { lp: amount(1.5).amount, burned: amount(1.5).amount });
  assert.deepEqual(stakesOf(lessExits([item(1.5, 1.6, 0, 0)], exits), []), []);
  // Counted: the API's balance moved, so the exit is forgotten and its figures shown as read.
  const counted = item(1, 1.1, 0, 0);
  assert.deepEqual(lessExits([counted], exits), [counted]);
  assert.equal(exits.size, 0);
});

test("only an exit from a mode-1 stake names the wallet in its quote", () => {
  const exit = {
    split: ORDER.split,
    action: "unstake_position" as const,
    amount: BigInt(1),
    slippage_bps: 50,
  };
  assert.equal(withWallet(exit, "me").wallet, "me");
  assert.equal(withWallet(exit, null).wallet, undefined);
  assert.equal(withWallet({ ...exit, action: "stake_position" }, "me").wallet, undefined);
});

test("a priced stake costs the USD staked in less the USD unstaked; unstaked in full, no stake", () => {
  const activity = [
    staking(2, "unstaked", 1.1, 2.25),
    staking(1, "staked", 2, 4),
    // A Buy, and a stake on another split, are not this stake's.
    traded(0, "buy", 100, 10.05, 0.05, 20.1),
    { ...staking(3, "staked", 5, 10), split: "other" },
  ];
  assert.equal(stakesOf([item(1, 1.1, 0.2, 0.1)], activity)[0]!.costUsd, 1.75);
  assert.deepEqual(stakesOf([item(0, 0, 0.1, 0.1)], activity), []);
});

// Candles, as the charts read them.

test("Real mode passes fill and usd on to the API, on the interval's bounds, and reads every page", async (t: TestContext) => {
  const HOUR = 3_600_000;
  const T = Date.UTC(2026, 10, 13);
  // A traded hour, then a quiet one: the API repeats the close and values it at the Stock's price then.
  const candle = (bucket: number, filled: boolean, close: string, usd: string) => ({
    bucket,
    open: close,
    high: close,
    low: close,
    close,
    filled,
    is_final: true,
    price_ts: bucket + HOUR - 1,
    trade_count: filled ? "0" : "3",
    usd_open: usd,
    usd_high: usd,
    usd_low: usd,
    usd_close: usd,
    usd_volume: filled ? "0" : "1.5",
    volume_backing: { amount: "0", decimals: 6 },
    volume_tokens: { amount: "0", decimals: 6 },
  });
  const pages: Record<string, object> = {
    first: { items: [candle(T, false, "0.0029", "0.406")], next_cursor: "second" },
    second: { items: [candle(T + HOUR, true, "0.0029", "0.4089")], next_cursor: null },
  };
  const asked: URL[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    asked.push(new URL(url));
    const data = pages[url.searchParams.get("cursor") ?? "first"];
    return Response.json({ success: true, data, asOf: { slot: 1, blockTime: T } });
  });
  const market = createRealMarket({
    api: "https://api.test",
    rpc: "http://rpc",
    cluster: "devnet",
    splits: [],
  });
  const candles = await market.candles({
    split: ORDER.split,
    vertical: 1,
    interval: "1h",
    from: T + 5 * 60_000,
    to: T + HOUR + 5 * 60_000,
    usd: true,
    fill: true,
  });
  assert.deepEqual(
    candles.map((each) => [each.bucket, each.filled, each.usd_close]),
    [
      [T, false, "0.406"],
      [T + HOUR, true, "0.4089"],
    ],
  );
  const query = { vertical: "1", interval: "1h", from: `${T}`, to: `${T + 2 * HOUR}` };
  assert.deepEqual(
    asked.map((url) => [url.pathname, Object.fromEntries(url.searchParams)]),
    [
      [`/v1/splits/${ORDER.split}/candles`, { ...query, usd: "true", fill: "true" }],
      [
        `/v1/splits/${ORDER.split}/candles`,
        { ...query, usd: "true", fill: "true", cursor: "second" },
      ],
    ],
  );
});

test("the cover reads each vertical's day as one plain page; the trade page's USD day still takes two", async (t: TestContext) => {
  const STEP = 5 * 60_000;
  const at = Date.UTC(2026, 10, 13, 4, 30);
  const asked: Record<string, string>[] = [];
  // The API's page caps: 192 candles with `usd`, 1,500 without. A cursor names the next bucket.
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    const params = Object.fromEntries(new URL(url).searchParams);
    asked.push(params);
    const start = Number(params.cursor ?? params.from);
    const end = Number(params.to);
    const usd = params.usd === "true" ? "0.4" : null;
    const cap = usd ? 192 : 1_500;
    const items = [];
    for (let bucket = start; bucket < end && items.length < cap; bucket += STEP)
      items.push({
        bucket,
        open: "0.003",
        high: "0.003",
        low: "0.003",
        close: "0.003",
        filled: true,
        is_final: true,
        price_ts: usd && bucket,
        trade_count: "0",
        usd_open: usd,
        usd_high: usd,
        usd_low: usd,
        usd_close: usd,
        usd_volume: usd,
        volume_backing: { amount: "0", decimals: 6 },
        volume_tokens: { amount: "0", decimals: 6 },
      });
    const next = start + items.length * STEP;
    const data = { items, next_cursor: next < end ? String(next) : null };
    return Response.json({ success: true, data, asOf: { slot: 1, blockTime: at } });
  });
  const market = createRealMarket({
    api: "https://api.test",
    rpc: "http://rpc",
    cluster: "devnet",
    splits: [],
  });
  const lists = await chartLists(ORDER.split, [0, 1], "1D", at, market.candles, undefined, false);
  // The whole day for each vertical: 95 quarter hours back to `at`, three buckets each.
  assert.deepEqual(
    lists.map((list) => list.length),
    [285, 285],
  );
  const day = (vertical: number, usd: boolean) => ({
    vertical: String(vertical),
    interval: "5m",
    from: String(periodQuery("1D", at).from),
    to: String(at),
    usd: String(usd),
    fill: "true",
  });
  assert.deepEqual(asked, [day(0, false), day(1, false)]);

  asked.length = 0;
  await chartLists(ORDER.split, [2], "1D", at, market.candles);
  assert.deepEqual(asked, [
    day(2, true),
    { ...day(2, true), cursor: String(periodQuery("1D", at).from + 192 * STEP) },
  ]);
});

test("at a rollover a Trade chart's USD day is one request for its newest candles, not two for the day (VER-131)", async (t: TestContext) => {
  const STEP = 5 * 60_000;
  const at = Date.UTC(2026, 11, 3, 4, 30, 5);
  const asked: Record<string, string>[] = [];
  // The API's USD page holds 192 candles. A cursor names the next bucket.
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    const params = Object.fromEntries(new URL(url).searchParams);
    asked.push(params);
    const start = Number(params.cursor ?? params.from);
    const end = Number(params.to);
    const items = [];
    for (let bucket = start; bucket < end && items.length < 192; bucket += STEP)
      items.push({
        bucket,
        open: "0.003",
        high: "0.003",
        low: "0.003",
        close: "0.003",
        filled: true,
        is_final: true,
        price_ts: bucket,
        trade_count: "0",
        usd_open: "0.4",
        usd_high: "0.4",
        usd_low: "0.4",
        usd_close: "0.4",
        usd_volume: "0",
        volume_backing: { amount: "0", decimals: 6 },
        volume_tokens: { amount: "0", decimals: 6 },
      });
    const next = start + items.length * STEP;
    const data = { items, next_cursor: next < end ? String(next) : null };
    return Response.json({ success: true, data, asOf: { slot: 1, blockTime: at } });
  });
  const market = createRealMarket({
    api: "https://api.test",
    rpc: "http://rpc",
    cluster: "devnet",
    splits: [],
  });
  // The Trade page's 1D chart: USD, as two windows at once.
  const day = (now: number) =>
    chartLists(ORDER.split, [3], "1D", now, market.candles, undefined, true, true);
  const first = await day(at);
  assert.equal(asked.length, 2);
  asked.length = 0;
  // A quarter hour on. The candle open at the first read began at 04:30: the short read goes back
  // two more, to the ones closed for under 10 minutes then, and on to the end of the candle now
  // open: 04:20 to 04:50.
  const [joined] = await day(at + 3 * STEP);
  assert.deepEqual(asked, [
    {
      vertical: "3",
      interval: "5m",
      from: String(Date.UTC(2026, 11, 3, 4, 20)),
      to: String(Date.UTC(2026, 11, 3, 4, 50)),
      usd: "true",
      fill: "true",
    },
  ]);
  // The day moved on a bar: three candles gone from its start, three more at its end.
  assert.equal(joined!.length, first[0]!.length);
  assert.equal(joined![0]!.bucket, first[0]![3]!.bucket);
  assert.equal(joined!.at(-1)!.bucket, Date.UTC(2026, 11, 3, 4, 45));
});

test("a candle page the API was too busy for is asked for again, a few times; a bad request is not", async (t: TestContext) => {
  const page = {
    success: true,
    data: { items: [], next_cursor: null },
    asOf: { slot: 1, blockTime: 0 },
  };
  const failure = (status: number, code: string, retryable: boolean) =>
    Response.json(
      { success: false, error: { code, message: code, retryable, details: null } },
      { status },
    );
  const busy = () => failure(503, "upstream_unavailable", true);
  const answers: Response[] = [];
  let asked = 0;
  t.mock.method(globalThis, "fetch", async () => {
    asked++;
    return answers.shift() ?? Response.json(page);
  });
  const market = createRealMarket({
    api: "https://api.test",
    rpc: "http://rpc",
    cluster: "devnet",
    splits: [],
  });
  const query = {
    split: ORDER.split,
    vertical: 1,
    interval: "1h",
    from: 0,
    to: 3_600_000,
    usd: true,
    fill: true,
  } as const;

  answers.push(busy(), busy());
  assert.deepEqual(await market.candles(query), []);
  assert.equal(asked, 3);

  asked = 0;
  answers.push(busy(), busy(), busy());
  await assert.rejects(market.candles(query), thrown("upstream_unavailable"));
  assert.equal(asked, 3);

  asked = 0;
  answers.push(failure(400, "bad_request", false));
  await assert.rejects(market.candles(query), thrown("bad_request"));
  assert.equal(asked, 1);
});

test("a candle read runs each request through its caller's gate, and waits out a retry outside it", async (t: TestContext) => {
  const answers = [
    Response.json(
      {
        success: false,
        error: { code: "upstream_unavailable", message: "busy", retryable: true, details: null },
      },
      { status: 503 },
    ),
  ];
  let inside = 0;
  let entered = 0;
  const outside: number[] = [];
  t.mock.method(globalThis, "fetch", async () => {
    if (!inside) outside.push(1);
    return (
      answers.shift() ??
      Response.json({
        success: true,
        data: { items: [], next_cursor: null },
        asOf: { slot: 1, blockTime: 0 },
      })
    );
  });
  const market = createRealMarket({
    api: "https://api.test",
    rpc: "http://rpc",
    cluster: "devnet",
    splits: [],
  });
  const gate = async <T>(read: () => Promise<T>) => {
    entered++;
    inside++;
    try {
      return await read();
    } finally {
      inside--;
    }
  };
  const query = {
    split: ORDER.split,
    vertical: 1,
    interval: "1h",
    from: 0,
    to: 3_600_000,
  } as const;
  assert.deepEqual(await market.candles(query, gate), []);
  // Two requests, each its own pass through the gate: the wait between them held nothing.
  assert.equal(entered, 2);
  assert.deepEqual(outside, []);
});

test("a candle read stops once its chart is gone: no retry, no next page, and the request in flight is dropped", async (t: TestContext) => {
  const page = (next_cursor: string | null) =>
    Response.json({
      success: true,
      data: { items: [], next_cursor },
      asOf: { slot: 1, blockTime: 0 },
    });
  const refused = () =>
    Response.json(
      {
        success: false,
        error: {
          code: "rate_limited",
          message: "busy",
          retryable: true,
          details: { reason: "receipt_history_busy" },
        },
      },
      { status: 429 },
    );
  let stop = new AbortController();
  let answer: (signal: AbortSignal) => Promise<Response> = async () => refused();
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, init: { signal?: AbortSignal }) => {
    asked.push(new URL(url).searchParams.get("cursor") ?? "first");
    return answer(init.signal!);
  });
  const market = createRealMarket({
    api: "https://api.test",
    rpc: "http://rpc",
    cluster: "devnet",
    splits: [],
  });
  const query = {
    split: ORDER.split,
    vertical: 1,
    interval: "5m",
    from: 0,
    to: 3_600_000,
    usd: true,
    fill: true,
  } as const;
  const gone = () =>
    assert.rejects(market.candles(query, undefined, stop.signal), { name: "AbortError" });

  // Refused, then the chart goes while it waits to ask again.
  const waiting = gone();
  await new Promise((resolve) => setTimeout(resolve, 10));
  stop.abort();
  await waiting;
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  assert.deepEqual(asked, ["first"]);

  // A first page that landed after the chart went: its next page is not asked for.
  asked.length = 0;
  stop = new AbortController();
  answer = async () => {
    stop.abort();
    return page("second");
  };
  await gone();
  assert.deepEqual(asked, ["first"]);

  // The request in flight is cancelled with the chart.
  asked.length = 0;
  stop = new AbortController();
  answer = (signal) =>
    new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  const flying = gone();
  await new Promise((resolve) => setTimeout(resolve, 10));
  stop.abort();
  await flying;
  assert.deepEqual(asked, ["first"]);
});

test("a candle read cancelled while it waits for its caller's gate never reaches the API", async (t: TestContext) => {
  let fetched = 0;
  t.mock.method(globalThis, "fetch", async () => {
    fetched++;
    return Response.json({
      success: true,
      data: { items: [], next_cursor: null },
      asOf: { slot: 1, blockTime: 0 },
    });
  });
  const market = createRealMarket({
    api: "https://api.test",
    rpc: "http://rpc",
    cluster: "devnet",
    splits: [],
  });
  let turn!: () => void;
  const held = new Promise<void>((resolve) => (turn = resolve));
  // The gate is full: this read waits behind another chart's.
  const gate = async <T>(read: () => Promise<T>) => {
    await held;
    return read();
  };
  const stop = new AbortController();
  const read = market.candles(
    { split: ORDER.split, vertical: 1, interval: "5m", from: 0, to: 3_600_000 },
    gate,
    stop.signal,
  );
  stop.abort();
  turn();
  await assert.rejects(read, { name: "AbortError" });
  assert.equal(fetched, 0);
});

/**
 * The API's answer to one candle request at `now`, its page cut as `CandlesQuery::window` cuts it: a
 * USD page holds 192 candles, or 48 a day, and a plain one 1,500. A page starts at `from`, or where
 * its cursor says, and ends with a cursor while the range goes on; `stop` ends it sooner, as the API
 * does when it stops a read early. Every bucket begun by `now` has a candle, and a candle's values
 * follow from its vertical and bucket alone, so two reads of a bucket always agree.
 */
function candlePage(url: URL, now: number, stop = Infinity) {
  const STEP = { "1m": 60_000, "5m": 300_000, "1h": 3_600_000, "1d": 86_400_000 } as const;
  const query = url.searchParams;
  const interval = query.get("interval") as keyof typeof STEP;
  const step = STEP[interval];
  const [vertical, from, to] = ["vertical", "from", "to"].map((key) => Number(query.get(key)));
  const usd = query.get("usd") === "true";
  if (from % step || to % step || from >= to) {
    const error = { code: "bad_request", message: "bad", retryable: false, details: null };
    return Response.json({ success: false, error }, { status: 400 });
  }
  const limit = !usd ? 1_500 : interval === "1d" ? 48 : 192;
  const start = Number(query.get("cursor")?.replace("at-", "") ?? from);
  const end = Math.min(start + Math.min(limit, stop) * step, to);
  const items = [];
  for (let bucket = start; bucket < end && bucket <= now; bucket += step) {
    const close = (0.25 + vertical / 100 + ((bucket / step) % 7) / 1_000).toFixed(6);
    const dollars = (Number(close) * 400).toFixed(6);
    items.push({
      bucket,
      open: close,
      high: close,
      low: close,
      close,
      filled: true,
      is_final: bucket + step <= now,
      price_ts: bucket,
      trade_count: "0",
      basket_trade_count: "0",
      usd_open: usd ? dollars : null,
      usd_high: usd ? dollars : null,
      usd_low: usd ? dollars : null,
      usd_close: usd ? dollars : null,
      usd_volume: usd ? "0" : null,
      volume_backing: { amount: "0", decimals: 6 },
      volume_tokens: { amount: "0", decimals: 6 },
    });
  }
  return Response.json({
    success: true,
    data: { items, next_cursor: end < to ? `at-${end}` : null },
    asOf: { slot: 1, blockTime: now },
  });
}

/**
 * The API's candle pages at `now`, as `candlePage` cuts them. `answer` may answer a request itself,
 * hold it first, or stop its page after that many buckets. Each answer comes a moment after its
 * request, so requests out together overlap; `most` is the most that were out at once.
 */
function candleApi(
  t: TestContext,
  now: number,
  answer: (url: URL, signal?: AbortSignal) => Response | Promise<void> | number | void = () => {},
) {
  const asked: URL[] = [];
  const seen = { asked, most: 0 };
  let open = 0;
  t.mock.method(globalThis, "fetch", async (input: URL, init?: RequestInit) => {
    const url = new URL(input);
    asked.push(url);
    seen.most = Math.max(seen.most, ++open);
    try {
      const given = answer(url, init?.signal ?? undefined);
      if (given instanceof Response) return given;
      if (given instanceof Promise) await given;
      await new Promise((resolve) => setTimeout(resolve, 1));
      return candlePage(url, now, typeof given === "number" ? given : undefined);
    } finally {
      open--;
    }
  });
  return seen;
}

/** Each request's window, and its cursor if it has one. */
const windowsOf = (asked: URL[]) =>
  asked.map((url) =>
    ["from", "to", "cursor"].flatMap((key) => url.searchParams.get(key) ?? []).join(" "),
  );

test("a USD day longer than one page goes out as two windows at once that meet exactly, and joins to what a page and its cursor give", async (t: TestContext) => {
  const at = Date.UTC(2026, 11, 4, 9, 7, 30);
  const api = candleApi(t, at);
  const market = createRealMarket({
    api: "https://api.test",
    rpc: "http://rpc",
    cluster: "devnet",
    splits: [],
  });
  // The 1D chart's day: 287 five-minute candles, from 09:15 the day before to the open 09:05 one.
  const day = { split: ORDER.split, vertical: 1, ...periodQuery("1D", at) };
  const from = Date.UTC(2026, 11, 3, 9, 15);
  const to = Date.UTC(2026, 11, 4, 9, 10);
  const first = from + 192 * 300_000;

  const paged = await market.candles(day);
  assert.equal(paged.length, 287);
  assert.deepEqual(windowsOf(api.asked.splice(0)), [`${from} ${to}`, `${from} ${to} at-${first}`]);
  assert.equal(api.most, 1);

  const windows = await market.candles(day, undefined, undefined, true);
  // The first page's 192 candles and the other 95, each its own window, out together.
  assert.deepEqual(windowsOf(api.asked), [`${from} ${first}`, `${first} ${to}`]);
  assert.equal(api.most, 2);
  assert.deepEqual(windows, paged);
});

test("a window the API stops early is followed by its cursor to its end", async (t: TestContext) => {
  const at = Date.UTC(2026, 11, 4, 9, 7, 30);
  const from = Date.UTC(2026, 11, 3, 9, 15);
  const to = Date.UTC(2026, 11, 4, 9, 10);
  const first = from + 192 * 300_000;
  const day = { split: ORDER.split, vertical: 1, ...periodQuery("1D", at) };
  const market = () =>
    createRealMarket({ api: "https://api.test", rpc: "http://rpc", cluster: "devnet", splits: [] });
  candleApi(t, at);
  const paged = await market().candles(day);
  t.mock.restoreAll();
  // Each window's first page stops early: after 100 candles of the first, 40 of the rest.
  const api = candleApi(t, at, (url) =>
    url.searchParams.has("cursor")
      ? undefined
      : url.searchParams.get("from") === `${from}`
        ? 100
        : 40,
  );
  const windows = await market().candles(day, undefined, undefined, true);
  const asked = windowsOf(api.asked);
  assert.deepEqual(asked.slice(0, 2), [`${from} ${first}`, `${first} ${to}`]);
  // Each cursor is followed to its window's end.
  assert.deepEqual(asked.slice(2).sort(), [
    `${from} ${first} at-${from + 100 * 300_000}`,
    `${first} ${to} at-${first + 40 * 300_000}`,
  ]);
  assert.deepEqual(windows, paged);
});

test("a window that fails stops the other, as a failed page stops the pages after it", async (t: TestContext) => {
  const at = Date.UTC(2026, 11, 4, 9, 7, 30);
  const from = Date.UTC(2026, 11, 3, 9, 15);
  let dropped = false;
  const api = candleApi(t, at, (url, signal) => {
    if (url.searchParams.get("from") === `${from}`) {
      const error = { code: "bad_request", message: "bad", retryable: false, details: null };
      return Response.json({ success: false, error }, { status: 400 });
    }
    // The rest is still out when the first window fails.
    return new Promise((_, reject) =>
      signal!.addEventListener("abort", () => {
        dropped = true;
        reject(signal!.reason);
      }),
    );
  });
  const market = createRealMarket({
    api: "https://api.test",
    rpc: "http://rpc",
    cluster: "devnet",
    splits: [],
  });
  const day = { split: ORDER.split, vertical: 1, ...periodQuery("1D", at) };
  await assert.rejects(market.candles(day, undefined, undefined, true), thrown("bad_request"));
  assert.ok(dropped);
  assert.equal(api.asked.length, 2);
});

test("a window that fails for good stops the other before its turn passes on: a window waiting for that turn never goes out", async (t: TestContext) => {
  const at = Date.UTC(2026, 11, 4, 9, 7, 30);
  const from = Date.UTC(2026, 11, 3, 9, 15);
  const api = candleApi(t, at, (url) => {
    if (url.searchParams.get("from") !== `${from}`) return;
    const error = { code: "bad_request", message: "bad", retryable: false, details: null };
    return Response.json({ success: false, error }, { status: 400 });
  });
  // One turn, handed on as each request settles, as the screens' gate hands on its two: the rest
  // waits for the first window's turn.
  let out = 0;
  const waiting: (() => void)[] = [];
  const oneAtATime: Gate = async (read) => {
    if (out < 1) out++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await read();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else out--;
    }
  };
  const market = createRealMarket({
    api: "https://api.test",
    rpc: "http://rpc",
    cluster: "devnet",
    splits: [],
  });
  const day = { split: ORDER.split, vertical: 1, ...periodQuery("1D", at) };
  await assert.rejects(market.candles(day, oneAtATime, undefined, true), thrown("bad_request"));
  assert.deepEqual(windowsOf(api.asked), [`${from} ${from + 192 * 300_000}`]);
});

test("a chart that goes stops both its windows: each request in flight is dropped", async (t: TestContext) => {
  const at = Date.UTC(2026, 11, 4, 9, 7, 30);
  let dropped = 0;
  const api = candleApi(
    t,
    at,
    (_url, signal) =>
      new Promise((_, reject) =>
        signal!.addEventListener("abort", () => {
          dropped++;
          reject(signal!.reason);
        }),
      ),
  );
  const market = createRealMarket({
    api: "https://api.test",
    rpc: "http://rpc",
    cluster: "devnet",
    splits: [],
  });
  const day = { split: ORDER.split, vertical: 1, ...periodQuery("1D", at) };
  const stop = new AbortController();
  const read = assert.rejects(market.candles(day, undefined, stop.signal, true), {
    name: "AbortError",
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  stop.abort();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(dropped, 2);
  await read;
  // Gone before it asks: nothing goes out.
  await assert.rejects(market.candles(day, undefined, stop.signal, true), { name: "AbortError" });
  assert.equal(api.asked.length, 2);
});

test("the 24H change is the USD price's: the backing change times what the Stock did", () => {
  const split = (usd: string | null) =>
    ({
      backing: { price_usd: { value: usd, priceAsOf: null, stale: false } },
      verticals: [{ change_24h_pct: "-10.000000" }, { change_24h_pct: null }],
    }) as unknown as SplitSummary;
  // Down 10% against the Stock while the Stock rose from $100 to $110: down 1% in USD.
  assert.deepEqual(
    inUsd(split("110"), 100).verticals.map((each) => each.change_24h_pct),
    ["-1.000000", null],
  );
  // No USD price now or at the window's open: the change stays the backing price's.
  assert.equal(inUsd(split(null), 100).verticals[0]!.change_24h_pct, "-10.000000");
  assert.equal(inUsd(split("110"), null).verticals[0]!.change_24h_pct, "-10.000000");
});

test("a socket update moves prices, weights, USD prices and the 24H change, with no read", () => {
  const vertical = (index: number, price: string | null, change: string | null) => ({
    index,
    price_backing: price,
    weight: null,
    price_usd: { value: null, priceAsOf: 1, stale: false },
    change_24h_pct: change,
  });
  const split = {
    n_per_token: BigInt(100),
    backing: { price_usd: { value: "146.45", priceAsOf: 1, stale: false } },
    status: { phase: "open", paused: false, trading_paused: false, staking_paused: false },
    verticals: [
      vertical(0, "0.005", "10.000000"),
      vertical(1, "0.003", null),
      vertical(2, null, "1"),
    ],
  } as unknown as SplitSummary;
  // As devnet's SPCX reads: the socket's prices are the REST read's `price_backing`.
  const next = withPool(split, {
    prices: ["0.0055", "0.0029", "0.0012"],
    paused: false,
    trading_paused: true,
    staking_paused: false,
  });
  assert.deepEqual(
    next.verticals.map((each) => [each.price_backing, Number(each.weight).toFixed(2)]),
    [
      ["0.0055", "0.55"],
      ["0.0029", "0.29"],
      ["0.0012", "0.12"],
    ],
  );
  assert.equal(Number(next.verticals[0]!.price_usd.value).toFixed(6), "0.805475");
  // Up 10%, then up 10% more since the last read: up 21%.
  assert.equal(next.verticals[0]!.change_24h_pct, "21.000000");
  assert.equal(next.verticals[1]!.change_24h_pct, null);
  // No price at the last read: nothing to move the change by.
  assert.equal(next.verticals[2]!.change_24h_pct, "1");
  assert.equal(next.status.trading_paused, true);
  assert.equal(next.status.phase, "open");
  // A split with no USD price keeps none.
  const noUsd = {
    ...split,
    backing: { ...split.backing, price_usd: { ...split.backing.price_usd, value: null } },
  };
  assert.equal(
    withPool(noUsd, {
      prices: ["0.0055"],
      paused: false,
      trading_paused: false,
      staking_paused: false,
    }).verticals[0]!.price_usd.value,
    null,
  );
});

test("the socket's newer Buys and Sells go on top of the tape, stamped when they arrive", () => {
  const amount = { amount: BigInt(1), decimals: 6 };
  const tape = [
    {
      seq: 5,
      block_time: 1_000,
      signature: "e",
      split: "S",
      vertical: 0,
      side: "buy" as const,
      gross_backing: amount,
    },
  ];
  const print = (seq: number, kind = "traded") =>
    ({
      seq,
      kind,
      signature: `p${seq}`,
      split: "S",
      vertical: 1,
      side: "sell",
      gross_backing: amount,
    }) as unknown as TradePrint;
  const next = withPrints(
    tape,
    [print(4), print(5), print(6), print(7, "staked"), print(8)],
    9_000,
  );
  // Seq 4 and 5 are on the tape already, and a stake is not a trade.
  assert.deepEqual(
    next.map((each) => [each.seq, each.block_time]),
    [
      [8, 9_000],
      [6, 9_000],
      [5, 1_000],
    ],
  );
  // Nothing new: the same tape, so nothing publishes.
  assert.equal(withPrints(next, [print(6), print(8)], 10_000), next);
});

test("one read of the Stock's prices serves the 24H window's next opens, each its own close", () => {
  const MIN = 60_000;
  const T = Date.UTC(2026, 10, 13);
  // 1m closes from 15 minutes before the window to 15 after, with a minute the feed missed.
  const items = [-15, -1, 0, 1, 3, 14].map((m) => ({ bucket: T + m * MIN, close: `${100 + m}` }));
  // The window opens at T: the last close before it.
  assert.equal(closeBefore(items, T), 99);
  // A minute later the open is T's own close; two minutes later the gap keeps T + 1's.
  assert.equal(closeBefore(items, T + MIN), 100);
  assert.equal(closeBefore(items, T + 3 * MIN), 101);
  assert.equal(closeBefore(items, T + 15 * MIN), 114);
  assert.equal(closeBefore(items, T - 15 * MIN), null);
});

test("a poll reads a split's activity only when the socket has printed past the last read", () => {
  const live = (lastSeq: number | null) => ({ status: "live", lastSeq });
  // Never read: the first read always goes ahead.
  assert.equal(nothingNew(undefined, live(10)), false);
  assert.equal(nothingNew(10, live(10)), true);
  assert.equal(nothingNew(10, live(11)), false);
  // A split with no prints yet, read once.
  assert.equal(nothingNew(0, live(null)), true);
  // A socket that is not live may have missed prints: read.
  assert.equal(nothingNew(10, { status: "resyncing", lastSeq: 10 }), false);
  assert.equal(nothingNew(10, undefined), false);
});

test("a wallet-activity cursor tells the block time its next page reads back from", () => {
  const cursor = btoa(
    JSON.stringify({ kind: "wallet", v: 1, position: { block_time: 1794706941001, seq: 1 } }),
  );
  assert.equal(cursorTime(cursor), 1794706941001);
  // A cursor of another shape is followed to its end.
  assert.equal(cursorTime("not-a-cursor"), Infinity);
  assert.equal(cursorTime(btoa("{}")), Infinity);
});

/** A promise the test resolves when it chooses: a response the API is slow to give. */
function held() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

/** Lets every answered read run through to its publish. */
async function settle() {
  for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
}

/**
 * Four receipt markets, 13 verticals, served at `now` through `fetch`, each with its overview (the
 * stats, and closes as `candlePage` gives them). `answer` may hold or fail a
 * read: given the market, what is read, and the request's URL and signal, it returns a Response, a
 * promise to wait on first (which may give fields to answer in place of the stand-in's, or a
 * Response), or nothing for the stand-in's own answer. Every URL asked is kept in `asked`. The
 * socket stays shut until the test opens it with `socket`. `splits` are the splits from before the
 * receipt markets that the app lists too: `answer` serves their reads.
 */
function receiptApi(
  t: TestContext,
  now: number,
  answer: (
    market: string,
    read: string,
    url: URL,
    signal?: AbortSignal,
  ) => Response | Promise<object | void> | undefined,
  splits: string[] = [],
  hasOpens?: (id: string) => boolean,
) {
  const MARKETS = {
    AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA: 4,
    BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB: 3,
    CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC: 3,
    DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD: 3,
  };
  const ids = Object.keys(MARKETS);
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const units = (amount: number) => ({ amount: String(amount), decimals: 6 });
  const detail = (market: string, k: number) => ({
    market,
    name: `STOCK${market[0]}`,
    backing: "0",
    backing_decimals: 6,
    backing_mint: "So11111111111111111111111111111111111111112",
    backing_token_program: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    creator: "So11111111111111111111111111111111111111112",
    vault: "So11111111111111111111111111111111111111112",
    atom_asset: "1",
    atom_v: "100",
    fee_bps: 50,
    staker_fee_bps: 25,
    listed: true,
    lp_fee_backing: "0",
    lp_locked: "0",
    lp_supply: "0",
    min_order: "1",
    paused: false,
    staking_paused: false,
    trading_paused: false,
    protocol_fees: "0",
    receipt_decimals: 6,
    seq: "7",
    slot: 1,
    version: 1,
    verticals: Array.from({ length: k }, (_, index) => ({
      index,
      name: `V${index}`,
      symbol: `V${index}`,
      price: (1 / k).toFixed(6),
      receipts: "0",
      reserves: "1000000000",
      weight_ppm: Math.round(1e6 / k),
    })),
  });
  // The 24H window's last complete minute and hour; each vertical's volume is its index's millions,
  // so the first is a real zero.
  const stats = (market: string, k: number) => {
    const to = hasOpens ? Math.floor(Date.now() / 60_000) * 60_000 : now;
    return {
      market,
      through_seq: "7",
      fee_apy_pct: "12.000000",
      stats_24h: {
        fees: units(0),
        protocol_fees: units(0),
        staker_fees: units(0),
        from: to - DAY,
        to,
        trade_count: "3",
        volume: units(9_000_000),
      },
      vertical_volume_window: {
        from: Math.floor(now / HOUR) * HOUR - DAY,
        to: Math.floor(now / HOUR) * HOUR,
      },
      verticals: Array.from({ length: k }, (_, index) => ({
        index,
        change_24h_pct: "10.000000",
        volume_backing: units(index * 1_000_000),
        ...(hasOpens?.(market) && {
          opens: [
            "0.200000000",
            "0.250000000",
            ...Array<string>(13).fill("0.125000000"),
            "0.100000000",
          ],
        }),
      })),
    };
  };
  // The overview (ADR-0016): the stats, a day of hourly closes to the end of the hour under way, in
  // the Stock and at $400 a Stock, and the last 288 five-minute closes in the Stock. Each close is
  // `candlePage`'s for its vertical and bucket.
  const overview = (market: string, k: number) => {
    const series = (step: number, count: number, to: number, usd: boolean) => {
      const buckets = Array.from({ length: count }, (_, i) => to - (count - i) * step);
      return {
        from: buckets[0]!,
        to,
        buckets,
        verticals: Array.from({ length: k }, (_, index) => {
          const close = buckets.map((bucket) =>
            (0.25 + index / 100 + ((bucket / step) % 7) / 1_000).toFixed(6),
          );
          const usd_close = close.map((each) => (Number(each) * 400).toFixed(6));
          return usd ? { index, close, usd_close } : { index, close };
        }),
      };
    };
    const hour = Math.floor(now / HOUR) * HOUR;
    const five = Math.floor(now / 300_000) * 300_000;
    return {
      stats: stats(market, k),
      // `[H − 24h, H + 1h)` and `[F + 5m − 24h, F + 5m)`, H and F the hour and five minutes under way.
      hourly: series(HOUR, 25, hour + HOUR, true),
      five_minute: series(300_000, 288, five + 300_000, false),
    };
  };
  const backingCandle = (bucket: number, close: string) => ({
    bucket,
    open: close,
    high: close,
    low: close,
    close,
    is_final: true,
  });
  const asked: URL[] = [];
  t.mock.method(globalThis, "fetch", async (input: URL, init?: RequestInit) => {
    const url = new URL(input);
    asked.push(url);
    const [, market = "", ...rest] = url.pathname.replace("/v1/receipt-markets", "").split("/");
    const k = MARKETS[market as keyof typeof MARKETS];
    const read = rest.join("/") || "detail";
    const name =
      read === "backing/candles"
        ? url.searchParams.get("interval") === "1h"
          ? "usd"
          : "open"
        : read;
    const given = answer(market, name, url, init?.signal ?? undefined);
    if (given instanceof Response) return given;
    const fields = await given;
    if (fields instanceof Response) return fields;
    const data =
      name === "detail"
        ? detail(market, k)
        : name === "usd"
          ? { items: [backingCandle(now - HOUR, "400")], next_cursor: null }
          : name === "open"
            ? { items: [backingCandle(now - DAY - 60_000, "380")], next_cursor: null }
            : name === "stats-24h"
              ? stats(market, k)
              : name === "overview"
                ? overview(market, k)
                : name === "activity"
                  ? { prints: [], through_seq: "7", next_seq: null }
                  : { items: [], next_cursor: null };
    return Response.json({
      success: true,
      data: { ...data, ...fields },
      asOf: { slot: 1, blockTime: now },
    });
  });
  // The socket stays shut, so the reads are REST's alone, unless the test opens it.
  const sockets: TestSocket[] = [];
  const { WebSocket } = globalThis;
  globalThis.WebSocket = class extends TestSocket {
    constructor() {
      super();
      sockets.push(this);
    }
  } as unknown as typeof WebSocket;
  t.after(() => void (globalThis.WebSocket = WebSocket));
  let seq = 7;
  const send = (frame: object) => sockets.at(-1)!.receive({ v: 1, ...frame });
  /** The market's subscription to `channel` for `id`. */
  const subscription = (channel: string, id: string) =>
    sockets.at(-1)!.sent.find((frame) => frame.channel === channel && frame.params?.market === id)!
      .id;
  const socket = {
    /** Opens the socket: it sends each market as REST reads it, with no prints. */
    open(serverTime = now, snapshots = true) {
      sockets.at(-1)!.readyState = 1;
      send({
        type: "hello",
        heartbeat_ms: 20_000,
        max_lifetime_ms: 3_600_000,
        server_time_ms: serverTime,
      });
      if (!snapshots) return;
      for (const [id, k] of Object.entries(MARKETS)) {
        const at = { seq, slot: 1 };
        send({
          type: "snapshot",
          id: subscription("receipt_market", id),
          ...at,
          data: detail(id, k),
        });
        send({
          type: "snapshot",
          id: subscription("receipt_activity", id),
          ...at,
          data: { market: id, prints: [] },
        });
      }
    },
    /** The market's first vertical trades at `price`. */
    price(id: string, price: string) {
      const data = { ...detail(id, MARKETS[id as keyof typeof MARKETS]), seq: String(++seq) };
      data.verticals[0]!.price = price;
      send({ type: "update", id: subscription("receipt_market", id), seq, slot: seq, data });
    },
    /** `owner` buys the market's first vertical. */
    buy(id: string, owner: string) {
      const legs = (first: string) =>
        Array.from({ length: MARKETS[id as keyof typeof MARKETS] }, (_, index) =>
          index ? "0" : first,
        );
      send({
        type: "update",
        id: subscription("receipt_activity", id),
        seq: ++seq,
        slot: seq,
        data: {
          market: id,
          owner,
          receipt_wallet: owner,
          seq: String(seq),
          slot: seq,
          signature: `buy${seq}`,
          event_index: 0,
          action: "buy_exact_in",
          execution: {
            backing_in: "1000000",
            backing_out: "0",
            complete_sets: "0",
            curve_sets: "0",
            fee_pot_in: "0",
            fee_pot_out: "0",
            fee_total: "5000",
            lp_fee_accrued: "0",
            protocol_fee: "0",
            receipt_credits: legs("1000000"),
            receipt_debits: legs("0"),
            shares_burned: "0",
            shares_minted: "0",
          },
          wallet_shares: "0",
          wallet_receipts: legs("1000000"),
        },
      });
    },
  };
  t.mock.method(console, "error", () => {});
  const market = createRealMarket({
    api: "https://api.test",
    rpc: "http://rpc",
    cluster: "devnet",
    splits,
    receipts: ids,
  });
  return { market, ids, asked, socket };
}

/** A socket the test drives: what the market sends is kept, and the test says what the API sends. */
class TestSocket {
  readyState = 0;
  sent: { type: string; id: string; channel?: string; params?: { market?: string } }[] = [];
  #heard: { listener: (event: { data: string }) => void; once?: boolean }[] = [];
  addEventListener(
    type: string,
    listener: (event: { data: string }) => void,
    options?: { once?: boolean },
  ) {
    if (type === "message") this.#heard.push({ listener, once: options?.once });
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.readyState = 3;
  }
  receive(frame: object) {
    const listeners = this.#heard;
    this.#heard = listeners.filter((each) => !each.once);
    for (const { listener } of listeners) listener({ data: JSON.stringify(frame) });
  }
}

/**
 * The browser tab the market runs in, as far as it looks: shown, until the test hides it. Each
 * change is told to the page as the browser tells it.
 */
function browserTab(t: TestContext) {
  const document = Object.assign(new EventTarget(), { hidden: false });
  // Each read a hidden tab holds waits on the page as a browser's does, with no warning past ten.
  setMaxListeners(0, document);
  globalThis.document = document as unknown as Document;
  t.after(() => void delete (globalThis as { document?: unknown }).document);
  const set = (hidden: boolean) => {
    document.hidden = hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  return { hide: () => set(true), show: () => set(false) };
}

/**
 * Discover and a trade page, as far as they read for markets with no overview to give, as before
 * VER-119: as the market's clock moves, each sparkline is fetched once per five minutes
 * (`SPARKS_MS`) and the day chart again as its newest bar rolls over, as `useSparks` and
 * `useCandles` do. As in `useCandles`, the chart's last read stops as it asks
 * for a new bar. The day chart reads as the trade page's does: USD candles, in two windows at once.
 */
function screens(t: TestContext, market: MarketData, ids: string[]) {
  // Each market is a Stock stocks.ts knows, with as many verticals: the screens list those alone.
  ids.forEach((id, i) => splitStocks.set(id, ["GOOGL", "SPCX", "AMZN", "COIN"][i]!));
  t.after(() => ids.forEach((id) => splitStocks.delete(id)));
  let window: number | undefined;
  let bar: number | undefined;
  let chart = new AbortController();
  market.subscribe(() => {
    const { at, splits } = market.getSnapshot();
    const rows = verticalRows(splits);
    if (!rows.length) return;
    if (Math.floor(at / 300_000) !== window) {
      window = Math.floor(at / 300_000);
      sparksFor(window, rows, at, market.candles);
    }
    const { from } = periodQuery("1D", at);
    if (from !== bar) {
      bar = from;
      chart.abort();
      chart = new AbortController();
      // After the signal, `usd` and `twoWindows`.
      chartLists(
        rows[0]!.split,
        [rows[0]!.index],
        "1D",
        at,
        market.candles,
        chart.signal,
        true,
        true,
      ).catch(() => {});
    }
  });
}

/**
 * The gated reads asked for so far: overviews, 24H stats and the verticals' candles, with the
 * screens' among the candles. The Stock's prices are not gated.
 */
function gatedReads(asked: URL[]) {
  const count = (pattern: RegExp, interval?: string) =>
    asked.filter(
      (url) =>
        pattern.test(url.pathname) && (!interval || url.searchParams.get("interval") === interval),
    ).length;
  return {
    overviews: count(/\/overview$/),
    stats: count(/\/stats-24h$/),
    candles: count(/^\/v1\/(splits|receipt-markets)\/\w+\/candles$/),
    sparklines: count(/^\/v1\/receipt-markets\/\w+\/candles$/, "1h"),
    charts: count(/^\/v1\/receipt-markets\/\w+\/candles$/, "5m"),
  };
}

const busy = () =>
  Response.json(
    {
      success: false,
      error: { code: "upstream_unavailable", message: "busy", retryable: true, details: null },
    },
    { status: 503 },
  );

test("Discover shows each receipt market once its detail and price are in; its 24H stats, the Stock's open and its charts each land on their own", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const slowB = held();
  const slowStatsA = held();
  const slowOpenA = held();
  const { market, ids, asked } = receiptApi(t, NOW, (id, read) => {
    const [a, b, c, d] = ids;
    if (id === b && read === "detail") return slowB.opened;
    if (id === a && read === "stats-24h") return slowStatsA.opened;
    if (id === a && read === "open") return slowOpenA.opened;
    // C's Stock has no USD price; D's stats are down.
    if (id === c && read === "usd") return busy();
    if (id === d && read === "stats-24h") return busy();
    if (id === c && read === "candles") return busy();
  });
  const [A, B, C, D] = ids as [string, string, string, string];
  market.subscribe(() => {});
  await settle();

  const early = () => market.getSnapshot().early ?? [];
  const row = (id: string) => early().find((split) => split.id === id)!;
  const volumes = (id: string) =>
    row(id).verticals.map((each) => each.volume_24h && Number(each.volume_24h.amount));
  const changes = (id: string) => row(id).verticals.map((each) => each.change_24h_pct);

  // B's detail is slow: A, C and D show anyway, in the order the markets are listed.
  assert.deepEqual(
    early().map((split) => split.id),
    [A, C, D],
  );
  assert.equal(row(A).verticals[0]!.price_usd.value, "100");
  // C has no USD price: it shows in the Stock, with the backing change and its volumes.
  assert.equal(row(C).backing.price_usd.value, null);
  assert.deepEqual(changes(C), ["10.000000", "10.000000", "10.000000"]);
  assert.deepEqual(volumes(C), [0, 1_000_000, 2_000_000]);
  // A's stats are slow and D's failed: their 24H change and volume are unknown, not zero.
  assert.deepEqual(volumes(A), [null, null, null, null]);
  assert.deepEqual(changes(A), [null, null, null, null]);
  assert.deepEqual(volumes(D), [null, null, null]);
  // The other screens wait for every market, as before.
  assert.deepEqual(market.getSnapshot().splits, []);

  // A's stats land: its volumes show, while its USD change waits for the Stock's price at the open.
  slowStatsA.open();
  await settle();
  assert.deepEqual(volumes(A), [0, 1_000_000, 2_000_000, 3_000_000]);
  assert.deepEqual(changes(A), [null, null, null, null]);
  slowOpenA.open();
  await settle();
  // Up 10% against the Stock, which rose from $380 to $400.
  assert.deepEqual(changes(A), Array(4).fill("15.789474"));

  // A chart reads on its own while B is still slow; C's chart fails alone, after its retries.
  assert.deepEqual(
    await market.candles({ split: A, vertical: 0, interval: "1h", from: 0, to: 3_600_000 }),
    [],
  );
  const failed = market.candles({ split: C, vertical: 0, interval: "1h", from: 0, to: 3_600_000 });
  const failure = assert.rejects(failed);
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(2_000);
    await settle();
  }
  await failure;
  assert.deepEqual(
    early().map((split) => split.id),
    [A, C, D],
  );

  // B lands: every market is in, and the other screens get them all at once.
  slowB.open();
  await settle();
  assert.deepEqual(
    market.getSnapshot().splits.map((split) => split.id),
    [A, B, C, D],
  );
  assert.equal(market.getSnapshot().early, null);
  assert.deepEqual(
    market.getSnapshot().splits.find((split) => split.id === A)!.verticals[3]!.change_24h_pct,
    "15.789474",
  );
  // The volumes came with the stats: the only candles asked for are the two charts'.
  const candles = asked.filter((url) => /^\/v1\/receipt-markets\/\w+\/candles$/.test(url.pathname));
  assert.deepEqual(
    candles.map((url) => url.pathname.split("/")[3]),
    [A, C, C, C],
  );
});

// VER-107: a cold trade page's reads against VER-98's receipt-history gate.

/** One gated request as the stand-in API saw it, in milliseconds from the page's open. */
type Gated = { url: URL; start: number; end?: number; status?: 200 | 429 | "dropped" };

/**
 * VER-98's receipt-history gate, as a stand-in: two candle or stats reads run at once, sixteen more
 * wait in arrival order, and one that waits two seconds is refused with the retryable 429. A read
 * the client drops gives its place back at once. A read takes `cost(url)` once it runs, network
 * included. Resolves once the read has run, or with the 429 that refused it.
 */
function receiptGate(cost: (url: URL) => number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  const refused = () =>
    Response.json(
      {
        success: false,
        error: {
          code: "rate_limited",
          message: "busy",
          retryable: true,
          details: { reason: "receipt_history_busy" },
        },
      },
      { status: 429, headers: { "retry-after": "1" } },
    );
  return async (url: URL, signal?: AbortSignal) => {
    if (running + waiting.length >= 18) return refused();
    if (running < 2) running++;
    else {
      const admitted = await new Promise<boolean>((resolve, reject) => {
        const turn = () => {
          clearTimeout(timer);
          resolve(true);
        };
        const leave = (dropped: boolean) => () => {
          if (!waiting.includes(turn)) return;
          waiting.splice(waiting.indexOf(turn), 1);
          clearTimeout(timer);
          if (dropped) reject(signal!.reason);
          else resolve(false);
        };
        const timer = setTimeout(leave(false), 2_000);
        waiting.push(turn);
        signal?.addEventListener("abort", leave(true), { once: true });
      });
      if (!admitted) return refused();
    }
    try {
      await new Promise<void>((resolve, reject) => {
        signal?.throwIfAborted();
        const timer = setTimeout(resolve, cost(url));
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(signal.reason);
        });
      });
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}

/**
 * A cold load of `/trade/{id}` on the four stand-in markets, asked for as `Trade` asks: its rows are
 * each market's as soon as its prices are in (`tradeSnapshot`), and once the page's vertical is in
 * them, its 1D chart asks and then the sparkline of every row listed so far, as the chart's hooks
 * run their effects before `useSparks`. As in `useSparks`, a row that arrives later is asked for on
 * its own. Read times are the VER-95 browser fixture's, from the 2 December API log. Reports when
 * the page showed and its chart drew, and every gated request; `VER107_REPORT=1` prints them.
 */
async function tradeStartup(t: TestContext, NOW: number, id: string) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  // The retries' spread, fixed.
  t.mock.method(Math, "random", () => 0.5);
  // A day of 5m candles is two USD pages: 192 candles, then the rest, which reads quicker.
  const gate = receiptGate((url) => {
    const query = url.searchParams;
    if (url.pathname.endsWith("stats-24h")) return 320;
    if (query.get("interval") === "1h") return 380;
    const candles = (Number(query.get("to")) - Number(query.get("from"))) / 300_000;
    return query.has("cursor") || candles <= 96 ? 330 : 380;
  });
  const gated: Gated[] = [];
  const { market, ids } = receiptApi(t, NOW, (split, read, url, signal) => {
    // Each market's detail and Stock prices land in listing order, 10 ms apart.
    const late = 10 * ids.indexOf(split);
    if (read === "detail") return new Promise((resolve) => setTimeout(resolve, 80 + late));
    if (read === "usd" || read === "open")
      return new Promise((resolve) => setTimeout(resolve, 120 + late));
    if (read !== "stats-24h" && read !== "candles") return;
    const each: Gated = { url, start: Date.now() - NOW };
    gated.push(each);
    return gate(url, signal).then(
      (refused) => {
        each.end = Date.now() - NOW;
        each.status = refused ? 429 : 200;
        return refused ?? (read === "candles" ? candlePage(url, Date.now()) : undefined);
      },
      (error) => {
        each.end = Date.now() - NOW;
        each.status = "dropped";
        throw error;
      },
    );
  });
  const [A, B, C, D] = ids as [string, string, string, string];
  for (const [split, stock] of [
    [A, "NVDA"],
    [B, "SPCX"],
    [C, "GOOGL"],
    [D, "TSLA"],
  ] as const)
    splitStocks.set(split, stock);
  t.after(() => ids.forEach((split) => splitStocks.delete(split)));

  const sparks = new Set<string>();
  const sparked = new Set<string>();
  let shown: number | null = null;
  let drawn: number | null = null;
  market.subscribe(() => {
    const snapshot = market.getSnapshot();
    const row = verticalRows(tradeSnapshot(snapshot).splits).find((each) => each.id === id);
    if (!row) return;
    if (shown === null) {
      shown = Date.now() - NOW;
      // As `useCandles` asks: with the signal its effect's cleanup would abort, for USD candles, and
      // as two windows at once.
      const stop = new AbortController();
      void chartLists(
        row.split,
        [row.index],
        "1D",
        snapshot.at,
        market.candles,
        stop.signal,
        true,
        true,
      ).then(() => (drawn = Date.now() - NOW));
    }
    const fresh = verticalRows(current(snapshot.early ?? snapshot.splits)).filter(
      (each) => !sparked.has(each.id),
    );
    fresh.forEach((each) => sparked.add(each.id));
    if (fresh.length)
      void sparkPaths(
        fresh,
        snapshot.at,
        (query, each) => market.candles(query, each),
        (each) => sparks.add(each),
      );
  });
  for (let ms = 0; ms < 6_000; ms += 10) {
    t.mock.timers.tick(10);
    await settle();
  }
  const candles = gated.filter((each) => each.url.pathname.endsWith("/candles"));
  const report = {
    shown,
    drawn,
    sparks: sparks.size,
    candles: candles.length,
    refused: gated.filter((each) => each.status === 429).length,
    // The most candle requests out at once, counted as each one starts.
    peak: Math.max(
      ...candles.map(
        (each) =>
          candles.filter((other) => other.start <= each.start && (other.end ?? 1e9) > each.start)
            .length,
      ),
    ),
  };
  if (process.env.VER107_REPORT) {
    console.log(JSON.stringify(report));
    for (const each of gated)
      console.log(
        [each.start, each.end, each.status, each.url.pathname.split("/").slice(4).join("/")]
          .concat(each.url.search)
          .join("\t"),
      );
  }
  return { report, candles };
}

test("a cold trade page asks for its 1D chart before any sparkline, as two windows out together, with two candle reads out at most (VER-107)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 5, 4, 32, 30);
  const { report, candles } = await tradeStartup(t, NOW, "STAR");
  const day = candles.filter((each) => each.url.searchParams.get("interval") === "5m");
  const sparks = candles.filter((each) => each.url.searchParams.get("interval") === "1h");
  // The chart asks the moment the page knows its vertical, ahead of every sparkline: its day as two
  // windows that meet, both out together, and nothing more.
  assert.equal(day.length, 2);
  assert.ok(
    day.every((each) => each.start === report.shown),
    `shown at ${report.shown}`,
  );
  assert.ok(
    Math.max(...day.map((each) => each.start)) < Math.min(...sparks.map((each) => each.start)),
  );
  const [head, tail] = day.map((each) => each.url.searchParams) as [
    URLSearchParams,
    URLSearchParams,
  ];
  assert.equal(head.get("to"), tail.get("from"));
  assert.ok(!head.has("cursor") && !tail.has("cursor"));
  assert.ok(day.every((each) => day.every((other) => each.end! > other.start)));
  // Every sparkline still loads, after the chart's reads; the API refused nothing, and never had
  // more than two candle reads at once.
  assert.equal(report.sparks, 13);
  assert.equal(sparks.length, 13);
  assert.equal(report.refused, 0);
  assert.equal(report.peak, 2);
  // Before this change (b7be559) the chart drew at 2,110 ms: sparklines held both slots from 120 ms,
  // and its cursor page waited behind two more. Now its windows go out at 130 ms and wait at the API
  // only behind the 24H stats.
  assert.ok(report.drawn! <= 1_100, `drawn at ${report.drawn}`);
});

// VER-124: a slow or broken market's candle reads against the screens' two candle slots.

/**
 * Each stand-in market's verticals' 24H change against the Stock, in percent, so Discover ranks
 * them apart.
 */
const MOVES = [
  [12, -3, 1, 0.5],
  [6, -8, 2],
  [-1, 0.2, 4],
  [9, 7, -0.5],
];

/** One candle request as it left the page, in milliseconds from the page's open. */
type Sent = { url: URL; split: string; start: number; end?: number; status?: number | "dropped" };

/** The VER-113 probe's wait before a request goes on to the API, cut short if it is dropped. */
const hold = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });

/**
 * A cold Discover load on the four stand-in markets, asked for as `Discover` asks when no market has
 * an overview to give: as before VER-119, or with every overview read answered 404. Its rows are
 * each market's as soon as its prices are in, ranked again as each market's 24H stats land
 * (`MOVES`). The cover reads the plain day of its first Stock's verticals, and when that Stock
 * changes stops the read and asks again, as `Cover`'s `useCandles` does. That effect runs before
 * `useSparks`, which asks for the sparklines of the rows Discover draws each time they change, and
 * asks again after one fails. The API is `tradeStartup`'s gate stand-in, with its read times.
 * `probe`, given the market's place in the listing, may answer a candle request, or hold it before
 * it goes on, as the VER-113 probe does in its browser. Runs `ms` of the page's life, then lets
 * every read still out land, and reports when the cover drew, when each sparkline drew, and every
 * candle request.
 */
async function discoverStartup(
  t: TestContext,
  NOW: number,
  probe: (
    market: number,
    url: URL,
    signal?: AbortSignal,
  ) => Response | Promise<void> | void = () => {},
  ms = 6_000,
) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  t.mock.method(Math, "random", () => 0.5);
  const gate = receiptGate((url) => {
    const query = url.searchParams;
    if (url.pathname.endsWith("stats-24h")) return 320;
    if (query.get("interval") === "1h") return 380;
    const candles = (Number(query.get("to")) - Number(query.get("from"))) / 300_000;
    return query.has("cursor") || candles <= 96 ? 330 : 380;
  });
  const sent: Sent[] = [];
  const { market, ids } = receiptApi(t, NOW, (split, read, url, signal) => {
    const late = 10 * ids.indexOf(split);
    if (read === "detail") return new Promise((resolve) => setTimeout(resolve, 80 + late));
    if (read === "usd" || read === "open")
      return new Promise((resolve) => setTimeout(resolve, 120 + late));
    if (read === "stats-24h") {
      const verticals = MOVES[ids.indexOf(split)]!.map((move, index) => ({
        index,
        change_24h_pct: move.toFixed(6),
        volume_backing: { amount: String(index * 1_000_000), decimals: 6 },
      }));
      return gate(url, signal).then((refused) => refused ?? { verticals });
    }
    if (read !== "candles") return;
    const each: Sent = { url, split, start: Date.now() - NOW };
    sent.push(each);
    const probed = probe(ids.indexOf(split), url, signal);
    const answer =
      probed instanceof Response
        ? Promise.resolve(probed)
        : Promise.resolve(probed)
            .then(() => gate(url, signal))
            .then((refused) => refused ?? candlePage(url, Date.now()));
    return answer.then(
      (response) => {
        each.end = Date.now() - NOW;
        each.status = response.status;
        return response;
      },
      (error) => {
        each.end = Date.now() - NOW;
        each.status = "dropped";
        throw error;
      },
    );
  });
  ids.forEach((split, i) => splitStocks.set(split, ["NVDA", "SPCX", "GOOGL", "TSLA"][i]!));
  t.after(() => ids.forEach((split) => splitStocks.delete(split)));

  const covers: { split: string; asked: number; drawn?: number; failed?: number }[] = [];
  const sparks = new Map<string, number>();
  let shown: VerticalRow[] = [];
  const ever = new Map<string, VerticalRow>();
  let coverKey = "";
  let cover = new AbortController();
  let sparkKey = "";
  let sparkRun = new AbortController();
  let open = true;
  // As `useSparks`: each run draws its rows till the next run, and asks again when `drawSparks`
  // says.
  const askSparks = () => {
    sparkRun.abort();
    const run = new AbortController();
    sparkRun = run;
    const { at } = market.getSnapshot();
    drawSparks(
      Math.floor(at / 300_000),
      shown,
      at,
      market.candles,
      (id) => sparks.has(id) || sparks.set(id, Date.now() - NOW),
      () => open && askSparks(),
      run.signal,
    );
  };
  market.subscribe(() => {
    const snapshot = market.getSnapshot();
    const rows = verticalRows(snapshot.early ?? snapshot.splits);
    if (!rows.length || !open) return;
    const top = coverStocks(rows)[0]!;
    const parts = rows.filter((row) => row.split === top.split).map((row) => row.index);
    if (`${top.split}/${parts}` !== coverKey) {
      coverKey = `${top.split}/${parts}`;
      cover.abort();
      cover = new AbortController();
      const shows: (typeof covers)[number] = { split: top.split, asked: Date.now() - NOW };
      covers.push(shows);
      chartLists(top.split, parts, "1D", snapshot.at, market.candles, cover.signal, false).then(
        () => (shows.drawn = Date.now() - NOW),
        () => (shows.failed = Date.now() - NOW),
      );
    }
    const order = { filter: "all", sort: "move", dir: "desc" } as const;
    shown = discoverDrawn(discoverList(rows, order), movers(rows, 1), false).drawn;
    for (const row of shown) ever.set(row.id, row);
    const key = [...new Set(shown.map((row) => row.id))].sort().join();
    if (key !== sparkKey) {
      sparkKey = key;
      askSparks();
    }
  });
  const run = async (until: number, step: number) => {
    while (Date.now() - NOW < until) {
      t.mock.timers.tick(step);
      await settle();
    }
  };
  await run(ms, 10);
  const rows = [...new Map(shown.map((row) => [row.id, row])).values()];
  // The page closes: nothing more is asked for, and every read still out lands or is dropped, so
  // no slot is left taken for the tests after.
  open = false;
  cover.abort();
  sparkRun.abort();
  await run(ms + 15_000, 100);
  const candles = sent.filter((each) => each.start <= ms);
  return {
    ids,
    covers,
    sparks,
    /** The rows Discover draws once loaded. */
    rows,
    /** Every row Discover drew at some time, as its rows changed. */
    ever: [...ever.values()],
    candles,
    // The most candle requests out at once, counted as each one starts: of every split's, or with
    // `split` left out.
    peak: (without?: string) => {
      const some = candles.filter((each) => each.split !== without);
      return Math.max(
        ...some.map(
          (each) =>
            some.filter((other) => other.start <= each.start && (other.end ?? 1e9) > each.start)
              .length,
        ),
      );
    },
  };
}

test("a cold Discover load with no slow read keeps to two candle reads at once, its cover's ahead of the sparklines waiting, as before (VER-124)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 7, 4, 32, 30);
  const load = await discoverStartup(t, NOW);
  const { candles, covers, sparks, rows } = load;
  const charts = candles.filter((each) => each.url.searchParams.get("interval") === "5m");
  const lines = candles.filter((each) => each.url.searchParams.get("interval") === "1h");
  // Every row Discover draws has its sparkline, and the cover its chart.
  assert.deepEqual(
    rows.filter((row) => !sparks.has(row.id)),
    [],
  );
  assert.ok(covers.at(-1)!.drawn! < 6_000);
  // Every read took under SLOW_MS, so never more than two out at once, and the API refused none.
  assert.ok(candles.every((each) => each.end! - each.start < SLOW_MS));
  assert.equal(load.peak(), 2);
  assert.ok(candles.every((each) => each.status === 200 || each.status === "dropped"));
  // Each cover read goes out ahead of every sparkline still waiting when it was asked for: no
  // sparkline starts between the cover's ask and its last read's start.
  assert.ok(charts.length >= 4);
  covers.forEach((each, i) => {
    const until = covers[i + 1]?.asked ?? Infinity;
    const own = charts.filter(
      (chart) => chart.split === each.split && chart.start >= each.asked && chart.start < until,
    );
    const last = Math.max(...own.map((chart) => chart.start));
    const ahead = lines.filter((line) => line.start > each.asked && line.start < last);
    assert.deepEqual(ahead, [], `the cover of ${each.split}, asked at ${each.asked}`);
  });
});

test("the VER-113 probe on a cold Discover load: one market's candles held 12 s and another's answered 503 cost those markets' own charts alone (VER-124)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 8, 4, 32, 30);
  // In this page only, as the probe's browser: the first market's candle requests wait 12 s before
  // they go on, and the last market's are answered 503. The first is the cover's Stock, and the
  // first whose rows show, so its reads are first in line.
  const load = await discoverStartup(
    t,
    NOW,
    (market, _url, signal) => {
      if (market === 0) return hold(12_000, signal);
      if (market === 3) return busy();
    },
    16_000,
  );
  const { ids, covers, sparks, rows, candles } = load;
  const [A, B, C, D] = ids as [string, string, string, string];
  const first = (split: string) =>
    Math.min(...candles.filter((each) => each.split === split).map((each) => each.start));
  // The cover asks for its four verticals at 120 ms; two go out and are held.
  assert.equal(covers[0]!.split, A);
  assert.equal(first(A), 120);
  // Once they have been out SLOW_MS, the other markets' reads go out ahead of the rest of the
  // held market's, and draw: every row of theirs Discover draws, within a second and a half.
  assert.equal(Math.min(first(B), first(C)), 120 + SLOW_MS);
  const others = rows.filter((row) => row.split === B || row.split === C);
  assert.ok(others.length >= 4);
  for (const row of others) assert.ok(sparks.get(row.id)! <= 120 + SLOW_MS + 1_500, row.id);
  // Never more than two of them out at once.
  assert.ok(load.peak(A) <= 2);
  // The two markets' own charts: the held market's cover and sparklines still load when the
  // window ends; the failing market's sparklines stay blank, every try answered 503.
  assert.ok(covers.every((each) => each.drawn === undefined));
  for (const row of rows.filter((each) => each.split === A))
    assert.ok(!sparks.has(row.id) || sparks.get(row.id)! > 12_000, row.id);
  assert.ok(rows.some((row) => row.split === D));
  for (const row of rows.filter((each) => each.split === D)) assert.ok(!sparks.has(row.id), row.id);
  assert.ok(candles.filter((each) => each.split === D).every((each) => each.status === 503));
});

test("a trade chart whose reads are held without an answer shows its loading state, while the page's other chart and its sparklines go out within SLOW_MS and draw (VER-124)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 9, 4, 32, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const sent: { at: number; read: string }[] = [];
  let out = 0;
  let most = 0;
  const { market, ids } = receiptApi(t, NOW, (split, read, url, signal) => {
    if (read !== "candles" || split !== ids[1]) return;
    const query = url.searchParams;
    const hours = (Number(query.get("to")) - Number(query.get("from"))) / 3_600_000;
    const kind = query.get("interval") === "5m" ? "day" : hours > 48 ? "week" : "line";
    sent.push({ at: Date.now() - NOW, read: `${kind} ${query.get("vertical")}` });
    // The 1D chart's day: no answer, until the page goes.
    if (kind === "day")
      return new Promise((_, reject) =>
        signal!.addEventListener("abort", () => reject(signal!.reason)),
      );
    most = Math.max(most, ++out);
    return new Promise((resolve) => setTimeout(resolve, 300)).then(() => {
      out--;
      return candlePage(url, Date.now());
    });
  });
  asStocks(t, ids);
  market.subscribe(() => {});
  await settle();
  const { at, splits } = market.getSnapshot();
  const B = ids[1]!;
  const parts = verticalRows(splits).filter((row) => row.split === B);
  // The trade page of B's first vertical, as `Trade` asks: its 1D chart, a day as two windows at
  // once; its chart moved to 1W; and the sparklines of its Stock's verticals.
  const page = new AbortController();
  const drawn: Record<string, number> = {};
  const day = chartLists(B, [0], "1D", at, market.candles, page.signal, true, true).then(
    () => assert.fail("the day was answered"),
    (error: unknown) => error,
  );
  void chartLists(B, [0], "1W", at, market.candles, page.signal, true, true).then(
    () => (drawn.week = Date.now() - NOW),
  );
  for (const [id, path] of sparksFor(Math.floor(at / 300_000), parts, at, market.candles))
    void path.then((line) => line !== null && (drawn[id] = Date.now() - NOW));
  for (let ms = 0; ms < SLOW_MS + 1_000; ms += 10) {
    t.mock.timers.tick(10);
    await settle();
  }
  // The day's two windows hold both slots for SLOW_MS, then hand them on and stay out: the 1W
  // chart goes first, then the sparklines, and each draws.
  assert.deepEqual(sent.slice(0, 2), [
    { at: 0, read: "day 0" },
    { at: 0, read: "day 0" },
  ]);
  assert.deepEqual(
    sent.slice(2).map((each) => `${each.at} ${each.read}`),
    [
      `${SLOW_MS} week 0`,
      `${SLOW_MS} line 0`,
      `${SLOW_MS + 300} line 1`,
      `${SLOW_MS + 300} line 2`,
    ],
  );
  assert.deepEqual(drawn, {
    week: SLOW_MS + 300,
    ...Object.fromEntries(parts.map((row, i) => [row.id, SLOW_MS + (i ? 600 : 300)])),
  });
  // Never more than two of them out at once, beside the day's two.
  assert.equal(most, 2);
  // The 1D chart still waits, in its loading state, till the page goes.
  page.abort();
  assert.equal(((await day) as Error).name, "AbortError");
});

test("a chart whose series answer 503 on every try shows its error state, while the other charts and sparklines draw (VER-124)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 10, 4, 32, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  t.mock.method(Math, "random", () => 0.5);
  const asked = new Map<string, number>();
  let out = 0;
  let most = 0;
  const { market, ids } = receiptApi(t, NOW, (split, read, url) => {
    if (read !== "candles") return;
    asked.set(split, (asked.get(split) ?? 0) + 1);
    // Every try of C's candles is answered 503 at once.
    if (split === ids[2]) return busy();
    most = Math.max(most, ++out);
    return new Promise((resolve) => setTimeout(resolve, 300)).then(() => {
      out--;
      return candlePage(url, Date.now());
    });
  });
  asStocks(t, ids);
  market.subscribe(() => {});
  await settle();
  const { at, splits } = market.getSnapshot();
  const [, B, C] = ids as [string, string, string, string];
  const rows = verticalRows(splits);
  // Discover's cover on C's Stock, a trade chart of B, and every row's sparkline.
  const drawn: Record<string, number | null> = {};
  let failed: { at: number; error: unknown } | undefined;
  void chartLists(C, [0, 1, 2], "1D", at, market.candles, undefined, false).then(
    () => assert.fail("C's cover drew"),
    (error: unknown) => (failed = { at: Date.now() - NOW, error }),
  );
  void chartLists(B, [0], "1W", at, market.candles).then(() => (drawn.chart = Date.now() - NOW));
  for (const [id, path] of sparksFor(Math.floor(at / 300_000), rows, at, market.candles))
    void path.then((line) => (drawn[id] = line === null ? null : Date.now() - NOW));
  await settle();
  for (let ms = 0; ms < 5_000; ms += 10) {
    t.mock.timers.tick(10);
    await settle();
  }
  // C's cover shows its error state once each of its three series has failed three tries, the
  // retries' waits a second and a half, and its sparklines are left blank, for the screen to ask
  // again.
  assert.ok(failed && thrown("upstream_unavailable")(failed.error));
  assert.ok(failed.at <= 2_000, `failed at ${failed.at}`);
  assert.equal(asked.get(C), 3 * (3 + 3));
  for (const row of rows) assert.equal(drawn[row.id] === null, row.split === C, row.id);
  // Every other row draws, and B's chart, as soon as eleven reads two at a time allow: C's tries
  // take a turn each, but answer at once and wait out each retry outside it.
  const others = rows.filter((row) => row.split !== C);
  assert.equal(others.length, 10);
  assert.ok(drawn.chart! <= 300, `B's chart drew at ${drawn.chart}`);
  for (const row of others) assert.ok(drawn[row.id]! <= 6 * 300, `${row.id} at ${drawn[row.id]}`);
  assert.equal(most, 2);
});

// VER-123: a sparkline read whose row leaves every screen before the read goes out.

/**
 * The stand-in's markets, with each sparkline request kept by its row and held till the test
 * answers it. `draw` is one run of a screen's `useSparks`: it draws its rows till the next run,
 * and gives each row's path. `answer` lets a row's request land.
 */
async function sparkScreen(t: TestContext, NOW: number) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const sent: string[] = [];
  const answers = new Map<string, () => void>();
  let rows: VerticalRow[] = [];
  const { market, ids } = receiptApi(t, NOW, (split, read, url) => {
    if (read !== "candles") return;
    const vertical = Number(url.searchParams.get("vertical"));
    const { id } = rows.find((row) => row.split === split && row.index === vertical)!;
    sent.push(id);
    const { opened, open } = held();
    answers.set(id, open);
    return opened.then(() => candlePage(url, Date.now()));
  });
  asStocks(t, ids);
  market.subscribe(() => {});
  await settle();
  const { at, splits } = market.getSnapshot();
  rows = verticalRows(splits);
  let run = new AbortController();
  const draw = (drawn: VerticalRow[]) => {
    run.abort();
    run = new AbortController();
    return new Map(sparksFor(Math.floor(at / 300_000), drawn, at, market.candles, run.signal));
  };
  const answer = async (id: string) => {
    answers.get(id)!();
    await settle();
  };
  return { rows, sent, draw, answer };
}

test("a sparkline read still waiting for a slot when its row is replaced is never sent, and the read of the row drawn in its place is (VER-123)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 11, 4, 32, 30);
  const { rows, sent, draw, answer } = await sparkScreen(t, NOW);
  const [A, B, C, D] = rows as [VerticalRow, VerticalRow, VerticalRow, VerticalRow];
  // A, B and C are drawn: A's and B's reads hold both slots, and C's waits.
  const first = draw([A, B, C]);
  await settle();
  assert.deepEqual(sent, [A.id, B.id]);
  // C is replaced by D before C's read gets a slot.
  const next = draw([A, B, D]);
  await settle();
  assert.deepEqual(sent, [A.id, B.id]);
  // A slot frees up: C's turn passes without a request, and D's read goes out.
  await answer(A.id);
  assert.deepEqual(sent, [A.id, B.id, D.id]);
  await answer(B.id);
  await answer(D.id);
  assert.equal(await first.get(C.id), null);
  for (const row of [A, B, D]) assert.match((await next.get(row.id))!, /^M/);
  assert.deepEqual(sent, [A.id, B.id, D.id]);
});

test("a sparkline read already sent when its row leaves still lands, and the row draws from it when it comes back in the same five minutes (VER-123)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 12, 4, 32, 30);
  const { rows, sent, draw, answer } = await sparkScreen(t, NOW);
  const [A, B] = rows as [VerticalRow, VerticalRow];
  const first = draw([A]);
  await settle();
  assert.deepEqual(sent, [A.id]);
  // A leaves while its read is out, and B is drawn in its place.
  draw([B]);
  await settle();
  await answer(A.id);
  await answer(B.id);
  const landed = await first.get(A.id);
  assert.match(landed!, /^M/);
  // A comes back: it draws the path that landed, and nothing is read again.
  const back = draw([A, B]);
  assert.equal(await back.get(A.id), landed);
  assert.deepEqual(sent, [A.id, B.id]);
});

test("a row that leaves and comes back before its sparkline read is sent is read once; one that comes back after its turn passed is read then (VER-123)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 13, 4, 32, 30);
  const { rows, sent, draw, answer } = await sparkScreen(t, NOW);
  const [A, B, C, D, E] = rows as [VerticalRow, VerticalRow, VerticalRow, VerticalRow, VerticalRow];
  // C's read waits behind A's and B's. C leaves, and comes back before its turn.
  draw([A, B, C]);
  await settle();
  draw([A, B]);
  await settle();
  const back = draw([A, B, C]);
  await settle();
  // C's turn comes: its one read goes out, and it draws.
  await answer(A.id);
  assert.deepEqual(sent, [A.id, B.id, C.id]);
  await answer(C.id);
  assert.match((await back.get(C.id))!, /^M/);
  // D's read waits behind B's and E's. D leaves, and its turn passes without a request.
  draw([B, E, D]);
  await settle();
  assert.deepEqual(sent, [A.id, B.id, C.id, E.id]);
  draw([B, E]);
  await settle();
  await answer(B.id);
  assert.deepEqual(sent, [A.id, B.id, C.id, E.id]);
  // D comes back after that, in the same five minutes: it is read then, once.
  const later = draw([D, E]);
  await settle();
  assert.deepEqual(sent, [A.id, B.id, C.id, E.id, D.id]);
  await answer(E.id);
  await answer(D.id);
  assert.match((await later.get(D.id))!, /^M/);
});

test("a cold Discover load sends one sparkline request for each row it draws, though its rows change as prices land (VER-123)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 14, 4, 32, 30);
  const { rows, ever, sparks, candles } = await discoverStartup(t, NOW);
  // The rows change as each market's prices and 24H stats land: some are drawn for a while, and
  // leave before their sparkline's turn.
  assert.ok(ever.length > rows.length);
  assert.deepEqual(
    rows.filter((row) => !sparks.has(row.id)),
    [],
  );
  const lines = candles.filter((each) => each.url.searchParams.get("interval") === "1h");
  const read = lines.map((each) => `${each.split}/${each.url.searchParams.get("vertical")}`);
  assert.deepEqual(read.toSorted(), rows.map((row) => `${row.split}/${row.index}`).toSorted());
});

// VER-125: a sparkline whose candles keep failing is asked for again less and less often.

/**
 * The stand-in's markets at `NOW`. While `failing` holds, every request for the sparkline of `row`,
 * the last market's first vertical, is answered 503 at once. Every other candle request is answered
 * at once, but a request for a row in `holding` waits till `release` lets it land. Each row's id is
 * this test's own, so no sparkline another test fetched is reused. `screen` is one screen's
 * `useSparks` drawing `rows`: it asks again when `drawSparks` says, when the five minutes turn, and
 * when `draw` changes its rows, till it closes. `asks` gives when each ask for `row` went out and
 * when its last try did: its three tries go out within 1.5 s, and asks are 3 s apart or more.
 */
async function failingSpark(t: TestContext, NOW: number) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  t.mock.method(Math, "random", () => 0.5);
  const state = { failing: true, holding: new Set<string>() };
  const sent: number[] = [];
  const holds = new Map<string, () => void>();
  let rows: VerticalRow[] = [];
  const { market, ids } = receiptApi(t, NOW, (split, read, url) => {
    if (read !== "candles") return;
    const vertical = Number(url.searchParams.get("vertical"));
    if (split === ids[3] && vertical === 0) {
      sent.push(Date.now() - NOW);
      return state.failing ? busy() : candlePage(url, Date.now());
    }
    const { id } = rows.find((each) => each.split === split && each.index === vertical)!;
    if (!state.holding.has(id)) return candlePage(url, Date.now());
    const { opened, open } = held();
    holds.set(id, open);
    return opened.then(() => candlePage(url, Date.now()));
  });
  asStocks(t, ids);
  market.subscribe(() => {});
  await settle();
  rows = verticalRows(market.getSnapshot().splits).map((each) => ({
    ...each,
    id: `${each.id} ${NOW}`,
  }));
  const row = rows.find((each) => each.split === ids[3] && each.index === 0)!;
  const release = async (id: string) => {
    state.holding.delete(id);
    holds.get(id)?.();
    await settle();
  };
  const screens: AbortController[] = [];
  const screen = (shown: VerticalRow[]) => {
    let drawn = shown;
    const open = new AbortController();
    screens.push(open);
    const paths = new Map<string, number>();
    let run = new AbortController();
    let window = -1;
    const ask = () => {
      run.abort();
      if (open.signal.aborted) return;
      run = new AbortController();
      const { at } = market.getSnapshot();
      window = Math.floor(at / 300_000);
      drawSparks(
        window,
        drawn,
        at,
        market.candles,
        (id) => paths.set(id, Date.now() - NOW),
        ask,
        run.signal,
      );
    };
    market.subscribe(() => Math.floor(market.getSnapshot().at / 300_000) !== window && ask());
    open.signal.addEventListener("abort", () => run.abort());
    ask();
    const draw = (next: VerticalRow[]) => {
      drawn = next;
      ask();
    };
    return { paths, draw, close: () => open.abort() };
  };
  // Every wait here, the market's retries' and the screens', is a whole number of half seconds.
  const run = async (until: number) => {
    // What was asked for before the clock moves goes out first.
    await settle();
    while (Date.now() - NOW < until) {
      t.mock.timers.tick(500);
      await settle();
    }
  };
  const asks = () =>
    sent.reduce<{ start: number; end: number }[]>((all, at) => {
      if (all.length && at - all.at(-1)!.end < 2_000) all.at(-1)!.end = at;
      else all.push({ start: at, end: at });
      return all;
    }, []);
  t.after(() => screens.forEach((each) => each.abort()));
  return { state, sent, rows, row, screen, run, asks, release };
}

/** Each wait from an ask's last try to the next ask, in seconds to the tenth. */
const waits = (asks: { start: number; end: number }[]) =>
  asks.slice(1).map((each, i) => Math.round((each.start - asks[i]!.end) / 100) / 10);

test("a sparkline that fails on every try is asked for again after 3, 6, 12, 24 and 48 s, then every 60 s: nine asks in five minutes (VER-125)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 15, 4, 30);
  const { sent, rows, row, screen, run, asks } = await failingSpark(t, NOW);
  // Discover draws every row; only `row` fails.
  const { paths } = screen(rows);
  await run(299_500);
  assert.deepEqual(waits(asks()), [3, 6, 12, 24, 48, 60, 60, 60]);
  // Each ask is the market's three tries, so 27 requests in five minutes, where a steady 3 s
  // would have sent about 200.
  assert.equal(asks().length, 9);
  assert.equal(sent.length, 27);
  assert.deepEqual(
    rows.filter((each) => !paths.has(each.id)),
    [row],
  );
});

test("a sparkline that failed draws from the next ask that lands, and when it fails in a later five minutes it is asked for again from 3 s (VER-125)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 16, 4, 30);
  const { state, row, screen, run, asks } = await failingSpark(t, NOW);
  const { paths } = screen([row]);
  // Two asks fail, 3 s apart; the third, 6 s later, lands and draws the row.
  await run(10_000);
  state.failing = false;
  await run(20_000);
  assert.deepEqual(waits(asks()), [3, 6]);
  assert.equal(paths.get(row.id), asks()[2]!.start);
  // Nothing more is asked for in these five minutes.
  await run(299_500);
  assert.equal(asks().length, 3);
  // In the next five minutes, its first ask fails: it is asked for again 3 s later, then 6 s.
  state.failing = true;
  await run(320_000);
  assert.ok(asks()[3]!.start >= 300_000);
  assert.deepEqual(waits(asks().slice(3)), [3, 6]);
});

test("Discover and Trade drawing the same failing sparkline ask for it no more often than one screen alone (VER-125)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 17, 4, 30);
  const { sent, rows, row, screen, run, asks } = await failingSpark(t, NOW);
  // Discover draws every row. Its first ask for `row` fails by 1.5 s; at 2 s the trade page of
  // `row`'s Stock opens and draws its verticals.
  screen(rows);
  await run(2_000);
  const trade = screen(rows.filter((each) => each.split === row.split));
  await run(299_500);
  // The same nine asks of three tries as one screen alone, at the same waits.
  assert.equal(sent.length, 27);
  assert.deepEqual(waits(asks()), [3, 6, 12, 24, 48, 60, 60, 60]);
  // The trade page draws its other verticals, and leaves `row` blank.
  assert.deepEqual(
    rows.filter((each) => each.split === row.split && !trade.paths.has(each.id)),
    [row],
  );
});

test("a sparkline still failing when the five minutes turn is asked for again at once, then after 3 s, not after a minute (VER-125)", async (t: TestContext) => {
  // A minute before the five minutes turn.
  const NOW = Date.UTC(2026, 11, 18, 4, 34);
  const { row, screen, run, asks } = await failingSpark(t, NOW);
  screen([row]);
  await run(75_000);
  // Asks at 0, 4.5, 12, 25.5 and 51 s fail; the next would wait 48 s. At 60 s the market's poll
  // turns the five minutes: the row is asked for at once, and then from 3 s again.
  assert.equal(asks()[5]!.start, 60_000);
  assert.deepEqual(waits(asks()), [3, 6, 12, 24, 7.5, 3, 6]);
});

test("a sparkline whose next ask is dropped before it is sent, as its row left every screen, keeps its wait when the row comes back (VER-125)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 19, 4, 30);
  const { state, sent, rows, row, screen, run, asks, release } = await failingSpark(t, NOW);
  const [A, B] = rows.filter((each) => each.split !== row.split) as [VerticalRow, VerticalRow];
  const page = screen([row]);
  // Asks at 0 and 4.5 s fail: the next is due at 12 s.
  await run(10_000);
  assert.deepEqual(waits(asks()), [3]);
  // A and B come into view, and their reads hold both slots.
  state.holding = new Set([A.id, B.id]);
  page.draw([row, A, B]);
  await run(12_500);
  // The row's next ask waits for a slot. The row leaves before its turn: the ask is dropped,
  // unsent.
  page.draw([A, B]);
  await release(A.id);
  await release(B.id);
  assert.equal(sent.length, 6);
  // The row comes back at 15 s and is asked for at once, as its ask was due. That ask fails too,
  // the third: the next waits 12 s, not 3.
  await run(15_000);
  page.draw([row, A, B]);
  await run(40_000);
  assert.deepEqual(
    asks().map((each) => each.start),
    [0, 4_500, 15_000, 28_500],
  );
  assert.deepEqual(waits(asks()), [3, 9, 12]);
});

test("a poll's slow stats never overwrite a later poll's", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  let statsRead = 0;
  const slowFirst = held();
  const { market, ids } = receiptApi(t, NOW, (id, read) => {
    if (id !== ids[0] || read !== "stats-24h") return;
    // The second poll's stats come back after the third's, with another APY.
    if (++statsRead === 2) return slowFirst.opened.then(() => ({ fee_apy_pct: "11.000000" }));
  });
  const A = ids[0]!;
  market.subscribe(() => {});
  await settle();
  const apy = () => market.getSnapshot().splits.find((split) => split.id === A)?.fee_apy_pct;
  assert.equal(apy(), "12.000000");
  // The next poll's stats are held; the one after answers at once.
  t.mock.timers.tick(30_000);
  await settle();
  t.mock.timers.tick(30_000);
  await settle();
  assert.equal(statsRead, 3);
  slowFirst.open();
  await settle();
  assert.equal(apy(), "12.000000");
});

/** Names the stand-in's markets after Stocks with as many verticals, so the screens list them. */
function asStocks(t: TestContext, ids: string[]) {
  const stocks = ["GOOGL", "SPCX", "COIN", "AMZN"];
  ids.forEach((id, i) => splitStocks.set(id, stocks[i]!));
  t.after(() => ids.forEach((id) => splitStocks.delete(id)));
}

const stat = (page: ReturnType<typeof tradeView>, label: string) =>
  page!.stats.find((each) => each.label === label)!.value;

test("a market whose 24H stats fail shows its price on its trade page and the cover, with a dash for its change and volume", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const { market, ids } = receiptApi(t, NOW, (id, read) => {
    if (id === ids[3] && read === "stats-24h") return busy();
  });
  asStocks(t, ids);
  market.subscribe(() => {});
  await settle();
  const { splits } = market.getSnapshot();

  // AMZN's stats failed: a third of the Stock's $400 in each vertical, and no change or volume.
  const aws = tradeView(splits, "AWS", null)!;
  assert.equal(aws.current.priceText, "$133.33");
  assert.deepEqual(
    [aws.current.changeText, aws.shareChangeText, aws.stock.changeText, stat(aws, "Vol 24H")],
    ["—", "—", "—", "—"],
  );
  const slide = coverStocks(verticalRows(splits)).find((row) => row.split === ids[3])!;
  assert.equal(tradeView(splits, slide.id, null)!.stock.changeText, "—");
  // GOOGL's landed: up 10% against a Stock that rose from $380 to $400.
  const search = tradeView(splits, "SRCH", null)!;
  assert.deepEqual([search.stock.changeText, stat(search, "Vol 24H")], ["+15.8%", "$3.6K"]);
});

/** The stand-in's four markets as Stocks, with SPCX's 24H stats 5 s slow. */
async function slowSpcx(t: TestContext) {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const { market, ids } = receiptApi(t, NOW, (id, read) => {
    if (id === ids[1] && read === "stats-24h")
      return new Promise((resolve) => setTimeout(resolve, 5_000));
  });
  asStocks(t, ids);
  market.subscribe(() => {});
  await settle();
  const page = (id: string) => tradePage(market.getSnapshot(), id, null);
  const later = async () => {
    t.mock.timers.tick(5_000);
    await settle();
  };
  return { market, page, later };
}

test("a market's trade page shows as soon as its prices are in, while another market's stats take 5 s", async (t: TestContext) => {
  const { market, page, later } = await slowSpcx(t);
  // SPCX's stats are still out, so the other screens wait for it.
  assert.deepEqual(market.getSnapshot().splits, []);
  const search = page("SRCH");
  assert.ok(typeof search !== "string");
  assert.deepEqual(
    [search.current.priceText, search.stock.changeText, stat(search, "Vol 24H")],
    ["$100.00", "+15.8%", "$3.6K"],
  );
  // SPCX shows its price too; its change and volume fill in as its stats land.
  const star = page("STAR");
  assert.ok(typeof star !== "string");
  assert.deepEqual(
    [star.current.priceText, star.stock.changeText, stat(star, "Vol 24H")],
    ["$133.33", "—", "—"],
  );
  await later();
  const landed = page("STAR");
  assert.ok(typeof landed !== "string");
  assert.deepEqual([landed.stock.changeText, stat(landed, "Vol 24H")], ["+15.8%", "$3.6K"]);
});

test("a Buy past the wallet's Test USD is quoted off the Stock's price while another market's stats take 5 s", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const posted: string[] = [];
  const { market, ids } = receiptApi(t, NOW, (id, read) => {
    if (id === ids[1] && read === "stats-24h")
      return new Promise((resolve) => setTimeout(resolve, 5_000));
    if (read === "test-usd/quote" || read === "quote") posted.push(read);
    if (read === "test-usd/quote")
      return Response.json(
        {
          success: false,
          error: {
            code: "bad_request",
            message: "short",
            retryable: false,
            details: { reason: "insufficient_test_usd" },
          },
        },
        { status: 400 },
      );
    // $50 is 0.125 of the Stock at $400, which buys 40 of the first vertical.
    if (read === "quote")
      return Response.json({
        success: true,
        data: {
          quote_id: "q1",
          market: id,
          owner: "So11111111111111111111111111111111111111112",
          expected_seq: "7",
          expires_at_ms: NOW + 30_000,
          slot: 1,
          order: { action: "buy_exact_in", vertical: 0, amount_in: "125000" },
          execution: {
            backing_in: "125000",
            backing_out: "0",
            complete_sets: "0",
            curve_sets: "0",
            fee_pot_in: "0",
            fee_pot_out: "0",
            fee_total: "0",
            lp_fee_accrued: "0",
            protocol_fee: "0",
            receipt_credits: ["40000000", "0", "0", "0"],
            receipt_debits: ["0", "0", "0", "0"],
            shares_burned: "0",
            shares_minted: "0",
          },
        },
        asOf: { slot: 1, blockTime: NOW },
      });
  });
  asStocks(t, ids);
  market.subscribe(() => {});
  await settle();
  // SPCX's stats are still out; GOOGL's trade page shows, and its ticket asks for $50 of SRCH.
  const snapshot = tradeSnapshot(market.getSnapshot());
  assert.deepEqual(market.getSnapshot().splits, []);
  const request = ticketRequest({
    snapshot,
    id: "SRCH",
    side: "buy",
    asset: "usdc",
    cash: TEST_USD,
    text: "50",
    slippage_bps: 50,
  })!;
  const quote = await market.quote(request);
  assert.deepEqual(posted, ["test-usd/quote", "quote"]);
  assert.deepEqual(
    [quote.combined!.input_amount.amount, quote.combined!.output_amount.amount],
    [BigInt(50_000_000), BigInt(40_000_000)],
  );
});

test("an address no market lists stays blank until every market has answered, then shows missing", async (t: TestContext) => {
  const { page, later } = await slowSpcx(t);
  assert.equal(page("NOPE"), "blank");
  await later();
  assert.equal(page("NOPE"), "missing");
});

// VER-133: a connected wallet is first read once every market is known. It does not wait for the
// first poll's 24H stats.

const WALLET = "W".repeat(44);
const OTHER_WALLET = "X".repeat(44);
/** A split from before the receipt markets: its two verticals are tokens. */
const OLD = "L".repeat(44);
const OLD_MINTS = ["M".repeat(44), "N".repeat(44)] as const;
/** A split the app lists and the API has not opened yet: no screen shows it. */
const SHUT = "J".repeat(44);

/** What a test may change in the wallet `walletLoad` answers for. */
type WalletGiven = {
  /** The Test USD the wallet holds, by which wallet read is answered: the first sent is 1. */
  cash?: (nth: number) => number;
  /** Markets the API lists a stake in, besides the two splits. */
  stakes?: string[];
  /** The wallet's entries on receipt markets. */
  entries?: object[];
};

/**
 * A cold load of the four stand-in receipt markets and one split from before them, for a wallet
 * that holds 50 Test USD, 3 of the split's first vertical, which one Buy paid for, a stake in the
 * split, and 2 of market A's first vertical on its receipt. The API also lists a split that is not
 * open, and a stake in it: no screen shows either. Every wallet is answered the same, but for
 * what `wallet` changes. `hold` may hold or fail a read, as `receiptApi`'s `answer` does: a market's "detail",
 * "usd", "open" or "stats-24h", the list of splits ("splits"), the split's Stock prices
 * ("pricing"), or any of a wallet's reads ("wallet"). It is given the number of the wallet read
 * sent last, and the request's URL. `sent` is when each wallet read went out, in milliseconds from
 * the page's open, and `shows` every snapshot the screens were given. The test connects the wallet
 * and starts the market.
 */
function walletLoad(
  t: TestContext,
  hold: (
    id: string,
    read: string,
    nth: number,
    url: URL,
  ) => Response | Promise<Response | void> | undefined = () => undefined,
  wallet: WalletGiven = {},
) {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const units = (amount: number) => ({ amount: String(amount), decimals: 6 });
  const usd = (value: string) => ({ value, priceAsOf: NOW, stale: false });
  const split = (id: string, phase: string) => ({
    id,
    backing: {
      mint: "P".repeat(44),
      decimals: 6,
      symbol: "OLDX",
      name: "Old",
      price_usd: usd("400"),
    },
    k: 2,
    n_per_token: "100",
    verticals: OLD_MINTS.map((mint, index) => ({
      index,
      name: `O${index}`,
      symbol: `O${index}`,
      uri: "",
      mint: id === OLD ? mint : null,
      opening_weight: "0.5",
      weight: "0.5",
      price_backing: "0.005",
      price_usd: usd("2"),
      change_24h_pct: "10.000000",
      volume_24h: units(0),
    })),
    tvl: { backing: units(1_000_000_000), usd: usd("400000") },
    staking_mode: "pro_rata",
    fee_apy_pct: null,
    labels: [],
    status: { paused: false, phase, staking_paused: false, trading_paused: false },
    stats_24h: {
      from: NOW - 24 * 3_600_000,
      to: NOW,
      volume: units(0),
      fees: units(0),
      staker_fees: units(0),
      protocol_fees: units(0),
      trade_count: "0",
    },
    statsAsOf: NOW,
    stats_stale: false,
    listed: true,
  });
  const stake = (market: string) => ({
    split: market,
    lp_balance: units(5_000_000),
    value: units(6_000_000),
    deposited: units(5_000_000),
    realized_proceeds: units(0),
    total_pnl: units(1_000_000),
    fee_earned: units(250_000),
    mix_pnl: units(750_000),
    as_of_seq: 9,
    complete: true,
    incomplete_reasons: [],
    tokens_received: [units(0), units(0)],
    tokens_value: units(0),
    receipt: [units(1), units(2)],
    receipt_value: units(3),
  });
  // 3 of the split's first vertical for 0.015 of its Stock, at $400 a Stock.
  const buy = (trader: string) => ({
    kind: "traded",
    side: "buy",
    exact: "in",
    vertical: 0,
    trader,
    tokens: units(3_000_000),
    gross_backing: units(15_000),
    gross_backing_usd: "6",
    fee_total: units(75),
    fee_total_usd: "0.03",
    protocol_fee: units(0),
    protocol_fee_usd: "0",
    staker_fee: units(75),
    staker_fee_usd: "0.03",
    sets: "0",
    staker_sets: "0",
    split: OLD,
    seq: 5,
    slot: 1,
    block_time: NOW - 3_600_000,
    signature: "buy5",
    event_index: 0,
    commitment: "finalized",
    usd_per_backing: "400",
  });
  const position = (market: string, owner: string) => ({
    market,
    receipt_wallet: owner,
    market_seq: "7",
    slot: 1,
    receipt_balances: ["2000000", "0", "0", "0"],
    receipt_value: units(500_000),
    lp_shares: units(0),
    lp_value: units(0),
    lp_fee_pot_value: units(0),
  });
  // Each token program lists these accounts, and the app sums them: the Test USD and 3 of the vertical.
  const account = (mint: string, amount: number) => ({
    account: { data: { parsed: { info: { mint, tokenAmount: units(amount) } } } },
  });
  const cash = wallet.cash ?? (() => 50);
  const page = (data: object) =>
    Response.json({ success: true, data, asOf: { slot: 1, blockTime: NOW } });
  const sent: number[] = [];
  // Each wallet read asks for its accounts first.
  let nth = 0;
  const api = receiptApi(
    t,
    NOW,
    (id, read, url) => {
      const rpc = url.host === "rpc";
      const [owner, part] = url.pathname.startsWith("/v1/wallets/")
        ? (url.pathname.split("/").slice(3) as [string, string])
        : [];
      if (part === "receipt-positions") nth++;
      if (part === "stakes") sent.push(Date.now() - NOW);
      const given = hold(
        id,
        rpc || owner
          ? "wallet"
          : url.pathname === "/v1/splits"
            ? "splits"
            : url.pathname === `/v1/splits/${OLD}/backing/candles`
              ? "pricing"
              : read,
        nth,
        url,
      );
      if (given instanceof Response) return given;
      const number = nth;
      return Promise.resolve(given).then((failed) => {
        if (failed) return failed;
        if (rpc)
          return Response.json({
            jsonrpc: "2.0",
            id: 1,
            result: {
              value: [
                account(TEST_USD.mint, cash(number) * 500_000),
                account(OLD_MINTS[0], 1_500_000),
              ],
            },
          });
        if (url.pathname === "/v1/splits")
          return page([split(SHUT, "mints_ready"), split(OLD, "open")]);
        if (part === "stakes")
          return page({
            items: [OLD, SHUT, ...(wallet.stakes ?? [])].map(stake),
            next_cursor: null,
          });
        if (part === "activity") return page({ items: [buy(owner!)], next_cursor: null });
        if (part === "receipt-activity")
          return page({ entries: wallet.entries ?? [], next_cursor: null });
        if (part === "receipt-positions")
          return page({ owner, positions: [position(api.ids[0]!, owner!)], next_market: null });
      });
    },
    [OLD, SHUT],
  );
  const shows: Snapshot[] = [];
  const start = () =>
    api.market.subscribe(() => {
      shows.push(api.market.getSnapshot());
    });
  const connect = (address: string | null = WALLET) =>
    api.market.setWallet!(address ? { address, sign: async (transaction) => transaction } : null);
  /** Runs mocked time on 10 ms at a time, letting each answered read land. */
  const run = async (ms: number) => {
    for (let gone = 0; gone < ms; gone += 10) {
      t.mock.timers.tick(10);
      await settle();
    }
  };
  return { ...api, sent, shows, start, connect, run };
}

/** How many of each of the wallet's reads were sent: the RPC's is one per token program. */
const walletReads = (asked: URL[]) => {
  const count = (path: string) => asked.filter((url) => url.pathname === path).length;
  return {
    balances: asked.filter((url) => url.host === "rpc").length,
    accounts: count(`/v1/wallets/${WALLET}/receipt-positions`),
    stakes: count(`/v1/wallets/${WALLET}/stakes`),
    activity: count(`/v1/wallets/${WALLET}/activity`),
    entries: count(`/v1/wallets/${WALLET}/receipt-activity`),
  };
};

/** One wallet read, in full. */
const ONE_READ = { balances: 2, accounts: 1, stakes: 1, activity: 1, entries: 1 };

/** The wallet's part of a snapshot: what a wallet read gives the screens. */
const walletShown = ({ wallet, positions, activity, totalUsd }: Snapshot) => ({
  wallet,
  positions,
  activity,
  totalUsd,
});

/** The Test USD the wallet shown holds; null with no wallet shown. */
const cashShown = (snapshot: Snapshot) =>
  snapshot.wallet && Number(snapshot.wallet.usdc.amount) / 1e6;

/** Each amount of Test USD the screens were shown, in order, without repeats. */
const cashSeen = (shows: Snapshot[]) => [
  ...new Set(shows.flatMap((shown) => cashShown(shown) ?? [])),
];

/** Each vertical held: its market, its index, how many, and what they cost in USD. */
const holdings = (snapshot: Snapshot) =>
  snapshot.positions.map((each) => [
    each.split,
    each.vertical,
    Number(each.tokens.amount),
    each.costUsd,
  ]);

test("with every 24H stats read held open, a connected wallet's first read is sent once every market's detail and the list of splits are in (VER-133)", async (t: TestContext) => {
  const { market, ids, asked, start, connect } = walletLoad(t, (_, read) =>
    read === "stats-24h" ? new Promise(() => {}) : undefined,
  );
  connect();
  start();
  await settle();
  assert.deepEqual(walletReads(asked), ONE_READ);
  // The poll has not ended: the screens still have the early rows, and no stats were answered.
  assert.deepEqual(
    market.getSnapshot().early?.map((split) => split.id),
    ids,
  );
  assert.deepEqual(market.getSnapshot().splits, []);
  assert.equal(gatedReads(asked).stats, 4);
});

test("while one market's detail is still out, a connected wallet is not read; its first read is sent when that detail lands (VER-133)", async (t: TestContext) => {
  const slowB = held();
  const { ids, asked, start, connect } = walletLoad(t, (id, read) => {
    if (read === "stats-24h") return new Promise(() => {});
    if (id === ids[1] && read === "detail") return slowB.opened;
  });
  connect();
  start();
  await settle();
  assert.deepEqual(walletReads(asked), {
    balances: 0,
    accounts: 0,
    stakes: 0,
    activity: 0,
    entries: 0,
  });
  slowB.open();
  await settle();
  assert.deepEqual(walletReads(asked), ONE_READ);
});

test("a market whose detail read fails counts as in: the wallet's first read is sent then, with the markets that are known (VER-133)", async (t: TestContext) => {
  const slowA = held();
  const slowStatsB = held();
  const { market, ids, asked, start, connect } = walletLoad(t, (id, read) => {
    if (id === ids[0] && read === "detail") return slowA.opened.then(busy);
    if (id === ids[1] && read === "stats-24h") return slowStatsB.opened;
  });
  const [A, B, C, D] = ids as [string, string, string, string];
  connect();
  start();
  await settle();
  assert.equal(walletReads(asked).stakes, 0);
  slowA.open();
  await settle();
  assert.deepEqual(walletReads(asked), ONE_READ);
  // The poll ends without A. The wallet has an account there, and what it holds there is not known.
  slowStatsB.open();
  await settle();
  const { splits, wallet } = market.getSnapshot();
  assert.deepEqual(
    splits.map((split) => split.id),
    [B, C, D, OLD],
  );
  assert.deepEqual(wallet!.accounts, [A]);
  assert.deepEqual(holdings(market.getSnapshot()), [[OLD, 0, 3_000_000, 6]]);
  assert.deepEqual(walletReads(asked), ONE_READ);
});

test("the wallet a first read sent ahead of the stats shows is the wallet a read sent after the poll shows, with a receipt holding, a split's tokens and a stake; it shows with the poll's rows, never before them (VER-133)", async (t: TestContext) => {
  const slowStats = held();
  const slowPricing = held();
  const { market, ids, asked, shows, start, connect } = walletLoad(t, (_, read) => {
    if (read === "stats-24h") return slowStats.opened;
    if (read === "pricing") return slowPricing.opened;
  });
  const A = ids[0]!;
  connect();
  start();
  await settle();
  // The wallet's reads have all answered, and the poll has not ended: no screen has a wallet yet.
  assert.deepEqual(walletReads(asked), ONE_READ);
  assert.deepEqual(walletShown(market.getSnapshot()), {
    wallet: null,
    positions: [],
    activity: [],
    totalUsd: null,
  });
  slowStats.open();
  await settle();
  // Nor while the split's 24H change waits for its Stock's price at the open.
  assert.equal(market.getSnapshot().wallet, null);
  slowPricing.open();
  await settle();

  // The poll has ended: its rows and the wallet show, and the wallet was read once.
  const first = market.getSnapshot();
  assert.deepEqual(
    first.splits.map((split) => split.id),
    [...ids, OLD],
  );
  assert.deepEqual(walletReads(asked), ONE_READ);
  assert.deepEqual(first.wallet!.usdc, { amount: BigInt(50_000_000), decimals: 6 });
  assert.deepEqual(first.wallet!.accounts, [A]);
  assert.deepEqual(
    first.wallet!.stakes.map((stake) => [
      stake.split,
      Number(stake.lp.amount),
      Number(stake.value.amount),
    ]),
    [[OLD, 5_000_000, 6_000_000]],
  );
  // 3 of the split's first vertical, bought for $6, and 2 of A's first on its receipt.
  assert.deepEqual(holdings(first), [
    [OLD, 0, 3_000_000, 6],
    [A, 0, 2_000_000, null],
  ]);
  assert.deepEqual(
    first.activity!.map((entry) => entry.signature),
    ["buy5"],
  );
  // No snapshot had a wallet before the poll's rows, or a wallet with part of what it holds.
  for (const shown of shows) {
    if (!shown.wallet) continue;
    assert.equal(shown.early, null);
    assert.equal(shown.splits.length, 5);
    assert.equal(shown.positions.length, 2);
    assert.equal(shown.wallet.stakes.length, 1);
  }

  // The same wallet, connected once the poll has ended: read at once, against the rows on screen.
  market.setWallet!(null);
  assert.equal(market.getSnapshot().wallet, null);
  connect();
  await settle();
  assert.equal(walletReads(asked).stakes, 2);
  assert.deepEqual(walletShown(market.getSnapshot()), walletShown(first));
});

test("while the list of splits is still out, a connected wallet is not read; its first read is sent when the list lands (VER-133)", async (t: TestContext) => {
  const slowList = held();
  const { asked, start, connect } = walletLoad(t, (_, read) => {
    if (read === "stats-24h") return new Promise(() => {});
    if (read === "splits") return slowList.opened;
  });
  connect();
  start();
  await settle();
  assert.equal(walletReads(asked).stakes, 0);
  slowList.open();
  await settle();
  assert.deepEqual(walletReads(asked), ONE_READ);
});

test("24H stats reads the gate refuses every time do not hold the wallet: its first read is sent before the first refusal, and it shows as the poll ends, not after the retries (VER-133)", async (t: TestContext) => {
  // Each stats read, the first and every retry, waits its two seconds at the gate and is refused.
  const { market, ids, sent, start, connect } = walletLoad(t, (_, read) =>
    read === "stats-24h"
      ? new Promise((resolve) => setTimeout(() => resolve(gateFull()), 2_000))
      : undefined,
  );
  connect();
  start();
  await settle();
  assert.deepEqual(sent, [0]);
  await wait(t, 1_999);
  assert.equal(market.getSnapshot().wallet, null);
  // The refusals end the poll: its rows show with no stats, and the wallet with them.
  await wait(t, 1);
  assert.equal(market.getSnapshot().early, null);
  assert.deepEqual(holdings(market.getSnapshot()), [
    [OLD, 0, 3_000_000, 6],
    [ids[0], 0, 2_000_000, null],
  ]);
  // The retries are refused too, and ask for no wallet read. The next poll reads it once, at its end.
  await wait(t, 28_000);
  assert.deepEqual(sent, [0]);
  await wait(t, 2_000);
  assert.deepEqual(sent, [0, 32_000]);
});

test("on an API whose stats reads take 1 s, the first wallet read is sent 200 ms after the poll starts, as the last detail and the list of splits land; the first poll reads the wallet once, and each later poll once, at its end (VER-133)", async (t: TestContext) => {
  const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  // A detail takes 100 ms, the list of splits 200 ms, a stats read 1 s, the split's Stock price at
  // the open 100 ms, and each of the wallet's reads 300 ms.
  const took: Record<string, number> = {
    detail: 100,
    splits: 200,
    "stats-24h": 1_000,
    pricing: 100,
    wallet: 300,
  };
  const { market, sent, start, connect, run } = walletLoad(t, (_, read) =>
    took[read] ? after(took[read]) : undefined,
  );
  const NOW = Date.now();
  let rows: number | null = null;
  let shown: number | null = null;
  market.subscribe(() => {
    const snapshot = market.getSnapshot();
    if (!snapshot.early) rows ??= Date.now() - NOW;
    if (snapshot.wallet) shown ??= Date.now() - NOW;
  });
  connect();
  start();
  await run(1_500);
  // Milliseconds from the poll's start: the wallet reads sent, the poll's rows, the wallet shown.
  // The poll ends at 1,100 ms. The wallet's reads landed at 500 ms, and it shows with the poll's rows.
  assert.deepEqual([sent, rows, shown], [[200], 1_100, 1_100]);
  // The second poll starts at 30 s and ends 1 s later; so the third.
  await wait(t, 28_500);
  assert.deepEqual(sent, [200]);
  await wait(t, 1_000);
  assert.deepEqual(sent, [200, 31_000]);
  await wait(t, 30_000);
  assert.deepEqual(sent, [200, 31_000, 61_000]);
});

test("a wallet that connects once the markets are known, before the first poll ends, is read at once and shows with the poll's rows; the poll does not read it again (VER-133)", async (t: TestContext) => {
  const slowStats = held();
  const { market, ids, asked, shows, start, connect } = walletLoad(t, (_, read) =>
    read === "stats-24h" ? slowStats.opened : undefined,
  );
  start();
  await settle();
  assert.equal(walletReads(asked).stakes, 0);
  connect();
  await settle();
  assert.deepEqual(walletReads(asked), ONE_READ);
  assert.equal(market.getSnapshot().wallet, null);
  slowStats.open();
  await settle();
  assert.deepEqual(holdings(market.getSnapshot()), [
    [OLD, 0, 3_000_000, 6],
    [ids[0], 0, 2_000_000, null],
  ]);
  assert.deepEqual(walletReads(asked), ONE_READ);
  assert.ok(shows.every((shown) => !shown.wallet || shown.early === null));
});

test("a first poll whose stats do not land in 30 s does not hold the wallet's read: the next poll's rows show first, and that poll reads the wallet as it ends; when the first poll's stats land after all, it shows no rows and reads no wallet (VER-133)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  const stuck = held();
  const { market, ids, sent, shows, start, connect } = walletLoad(
    t,
    (id, read) =>
      id === ids[0] && read === "stats-24h" && Date.now() === NOW ? stuck.opened : undefined,
    { cash: (nth) => nth },
  );
  connect();
  start();
  await settle();
  assert.deepEqual(sent, [0]);
  await wait(t, 29_999);
  assert.equal(market.getSnapshot().wallet, null);
  assert.deepEqual(market.getSnapshot().splits, []);
  await wait(t, 1);
  assert.deepEqual(
    market.getSnapshot().splits.map((split) => split.id),
    [...ids, OLD],
  );
  assert.deepEqual(holdings(market.getSnapshot()), [
    [OLD, 0, 3_000_000, 6],
    [ids[0], 0, 2_000_000, null],
  ]);
  assert.deepEqual(sent, [0, 30_000]);
  // The wallet read 30 s before never showed: the second read's did.
  assert.deepEqual(cashSeen(shows), [2]);
  const rows = market.getSnapshot().splits;
  stuck.open();
  await settle();
  assert.deepEqual(sent, [0, 30_000]);
  assert.equal(market.getSnapshot().splits, rows);
});

test("once the first poll's rows show, the wallet is read against the rows on screen: a split the next poll no longer lists leaves the wallet as that poll ends (VER-133)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  const { market, ids, start, connect } = walletLoad(t, (_, read) =>
    read === "splits" && Date.now() > NOW
      ? Response.json({ success: true, data: [], asOf: { slot: 1, blockTime: NOW } })
      : undefined,
  );
  connect();
  start();
  await settle();
  assert.equal(holdings(market.getSnapshot()).length, 2);
  assert.equal(market.getSnapshot().wallet!.stakes.length, 1);
  await wait(t, 30_000);
  assert.deepEqual(
    market.getSnapshot().splits.map((split) => split.id),
    ids,
  );
  assert.deepEqual(holdings(market.getSnapshot()), [[ids[0], 0, 2_000_000, null]]);
  assert.deepEqual(market.getSnapshot().wallet!.stakes, []);
});

test("when a later poll knows the markets first and an earlier poll's rows show first, each poll still reads the wallet against its own rows (VER-133)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  const slowDetail = held();
  const slowStats = held();
  const { market, ids, sent, start, connect } = walletLoad(t, (id, read) => {
    if (id !== ids[0]) return;
    // The first poll's detail of A is slow, and the second poll's stats for A.
    if (read === "detail" && Date.now() === NOW) return slowDetail.opened;
    if (read === "stats-24h" && Date.now() > NOW) return slowStats.opened;
  });
  connect();
  start();
  await wait(t, 29_000);
  assert.deepEqual(sent, []);
  // The second poll has every detail: it sends the wallet's first read.
  await wait(t, 1_000);
  assert.deepEqual(sent, [30_000]);
  assert.equal(market.getSnapshot().wallet, null);
  // The first poll ends first. The wallet shows with its rows, and it reads the wallet at its end.
  slowDetail.open();
  await settle();
  assert.equal(market.getSnapshot().early, null);
  assert.equal(holdings(market.getSnapshot()).length, 2);
  assert.deepEqual(sent, [30_000, 30_000]);
  // The second poll's rows replace them: it reads the wallet against those.
  slowStats.open();
  await settle();
  assert.deepEqual(sent, [30_000, 30_000, 30_000]);
  assert.equal(holdings(market.getSnapshot()).length, 2);
});

// VER-133: when the first poll ends, the read sent ahead of its rows is used only if it is still good.

const TIMED: Record<string, number> = {
  detail: 100,
  splits: 200,
  "stats-24h": 1_000,
  pricing: 100,
};
const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

for (const [what, down] of [
  ["balances", (url: URL) => url.host === "rpc"],
  ["accounts", (url: URL) => url.pathname.endsWith("/receipt-positions")],
  ["stakes", (url: URL) => url.pathname.endsWith("/stakes")],
] as const)
  test(`a read sent ahead whose ${what} read failed is let go: the wallet is read again as the first poll ends, and shows at 1,400 ms, as when it was first read then (VER-133)`, async (t: TestContext) => {
    const NOW = Date.UTC(2026, 10, 27, 4, 30);
    // Read times as in the measurement. This read is down for the first second.
    const { market, ids, sent, shows, start, connect, run } = walletLoad(t, (_, read, __, url) => {
      if (read !== "wallet") return TIMED[read] ? after(TIMED[read]) : undefined;
      if (!down(url) || Date.now() - NOW >= 1_000) return after(300);
      return after(50).then(() =>
        url.host === "rpc"
          ? Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "down" } })
          : busy(),
      );
    });
    let shown: number | null = null;
    market.subscribe(() => {
      if (market.getSnapshot().wallet) shown ??= Date.now() - NOW;
    });
    connect();
    start();
    await run(2_000);
    assert.deepEqual([sent, shown], [[200, 1_100], 1_400]);
    // No wallet with a part missing was shown: each one had its account, its stake and its holdings.
    for (const each of shows) {
      if (!each.wallet) continue;
      assert.deepEqual(each.wallet.accounts, [ids[0]]);
      assert.equal(each.wallet.stakes.length, 1);
      assert.equal(each.positions.length, 2);
    }
  });

test("a receipt market read after the wallet's read went out: the wallet is read again as the first poll ends, so its holding there shows with its cost and its Buy (VER-133)", async (t: TestContext) => {
  const A = "A".repeat(44);
  // The wallet's Buy on A: 2 of its first vertical for 1 of its Stock, at $400 a Stock.
  const bought = {
    market: A,
    owner: WALLET,
    receipt_wallet: WALLET,
    action: "buy_exact_in",
    execution: {
      backing_in: "1000000",
      backing_out: "0",
      complete_sets: "0",
      curve_sets: "0",
      fee_pot_in: "0",
      fee_pot_out: "0",
      fee_total: "5000",
      lp_fee_accrued: "0",
      protocol_fee: "0",
      receipt_credits: ["2000000", "0", "0", "0"],
      receipt_debits: ["0", "0", "0", "0"],
      shares_burned: "0",
      shares_minted: "0",
    },
    seq: "7",
    slot: 7,
    block_time: Date.UTC(2026, 10, 27, 4, 29),
    event_index: 0,
    signature: "buyA",
    wallet_shares: "0",
    wallet_receipts: ["2000000", "0", "0", "0"],
    backing_mint: "So11111111111111111111111111111111111111112",
    backing_decimals: 6,
    complete_set_backing: { amount: "0", decimals: 6 },
    receipt_cash_flow: "-1000000",
    lp_cash_flow: "0",
    usd_per_backing: "400",
    price_ts: Date.UTC(2026, 10, 27, 4, 29),
    backing_in_usd: "400",
    backing_out_usd: null,
    verticals: [0, 1, 2, 3].map((index) => ({
      index,
      mark_price: "0.25",
      mark_price_usd: "100",
      curve_backing: null,
      curve_backing_usd: null,
      credit: index ? "0" : "2000000",
      debit: "0",
    })),
  };
  // A's detail read fails, so the wallet's read goes out with three markets known.
  const { market, sent, shows, socket, start, connect, run } = walletLoad(
    t,
    (id, read) => {
      if (id === A && read === "detail") return after(100).then(busy);
      if (read === "wallet") return after(100);
      return TIMED[read] ? after(TIMED[read]) : undefined;
    },
    { entries: [bought] },
  );
  connect();
  start();
  await run(500);
  assert.deepEqual(sent, [200]);
  // The socket brings A before the poll ends.
  socket.open();
  await run(1_500);
  assert.deepEqual(sent, [200, 1_100]);
  assert.deepEqual(holdings(market.getSnapshot()), [
    [OLD, 0, 3_000_000, 6],
    [A, 0, 2_000_000, 400],
  ]);
  // No wallet was shown with its activity read and the Buy on A missing from it.
  const listed = shows.flatMap((each) =>
    each.wallet && each.activity ? [each.activity.map((entry) => entry.signature)] : [],
  );
  assert.ok(listed.length > 0);
  for (const signatures of listed) assert.deepEqual(signatures, ["buyA", "buy5"]);
});

for (const [ends, reads, seen] of [
  [5_000, [0], [1]],
  [5_010, [0, 5_010], [2]],
] as const)
  test(`a first poll that ends ${ends} ms after the wallet's read went out ${reads.length === 1 ? "shows that read and sends no other" : "lets that read go and reads the wallet as it ends"}: a read sent ahead is good for 5 s (VER-133)`, async (t: TestContext) => {
    const { sent, shows, start, connect, run } = walletLoad(
      t,
      (_, read) => (read === "stats-24h" ? after(ends) : undefined),
      { cash: (nth) => nth },
    );
    connect();
    start();
    await settle();
    await run(5_100);
    assert.deepEqual(sent, reads);
    assert.deepEqual(cashSeen(shows), seen);
  });

test("a read sent ahead that is too old when the first poll ends never shows, though it lands before the poll's own read (VER-133)", async (t: TestContext) => {
  // The poll ends at 6 s. The first wallet read takes 6.1 s, the poll's own 300 ms.
  const { sent, shows, start, connect, run } = walletLoad(
    t,
    (_, read, nth) => {
      if (read === "stats-24h") return after(6_000);
      if (read === "wallet") return after(nth === 1 ? 6_100 : 300);
    },
    { cash: (nth) => nth },
  );
  connect();
  start();
  await settle();
  await run(7_000);
  assert.deepEqual(sent, [0, 6_000]);
  assert.deepEqual(cashSeen(shows), [2]);
});

test("a read sent ahead that is still out as the first poll ends shows when it lands, and the poll sends no other (VER-133)", async (t: TestContext) => {
  const slow = held();
  const { market, sent, start, connect } = walletLoad(t, (_, read) =>
    read === "wallet" ? slow.opened : undefined,
  );
  connect();
  start();
  await settle();
  assert.equal(market.getSnapshot().early, null);
  assert.equal(market.getSnapshot().wallet, null);
  slow.open();
  await settle();
  assert.equal(holdings(market.getSnapshot()).length, 2);
  assert.deepEqual(sent, [0]);
});

test("a stake the API lists under a receipt market is kept by a read sent ahead of the rows, as by a read sent after them (VER-133)", async (t: TestContext) => {
  const A = "A".repeat(44);
  const slowStats = held();
  const { market, start, connect } = walletLoad(
    t,
    (_, read) => (read === "stats-24h" ? slowStats.opened : undefined),
    { stakes: [A] },
  );
  const staked = () => market.getSnapshot().wallet!.stakes.map((stake) => stake.split);
  connect();
  start();
  await settle();
  slowStats.open();
  await settle();
  assert.deepEqual(staked(), [OLD, A]);
  const ahead = walletShown(market.getSnapshot());
  connect(null);
  connect();
  await settle();
  assert.deepEqual(walletShown(market.getSnapshot()), ahead);
});

// VER-133: the guards that keep an older wallet read, or another wallet's, from showing. In each
// test the nth wallet read sent holds n Test USD.

test("the wallet changes while its read sent ahead is out: only the new wallet's read ever shows (VER-133)", async (t: TestContext) => {
  const first = held();
  const second = held();
  const slowStats = held();
  const { market, sent, shows, start, connect } = walletLoad(
    t,
    (_, read, nth) =>
      read === "stats-24h"
        ? slowStats.opened
        : read === "wallet"
          ? [first, second][nth - 1]!.opened
          : undefined,
    { cash: (nth) => nth },
  );
  connect();
  start();
  await settle();
  connect(OTHER_WALLET);
  await settle();
  assert.deepEqual(sent, [0, 0]);
  // The new wallet's read lands first, then the old one's.
  second.open();
  await settle();
  first.open();
  await settle();
  assert.equal(market.getSnapshot().wallet, null);
  slowStats.open();
  await settle();
  assert.deepEqual(cashSeen(shows), [2]);
});

test("one wallet, then another, then the first again while the first poll is out: the other wallet's read never shows (VER-133)", async (t: TestContext) => {
  const slowStats = held();
  const { market, shows, start, connect } = walletLoad(
    t,
    (_, read) => (read === "stats-24h" ? slowStats.opened : undefined),
    { cash: (nth) => nth },
  );
  connect();
  start();
  await settle();
  connect(OTHER_WALLET);
  await settle();
  connect();
  await settle();
  assert.equal(market.getSnapshot().wallet, null);
  slowStats.open();
  await settle();
  // The first wallet's two reads show, the newer last. The second read was the other wallet's.
  assert.deepEqual(cashSeen(shows), [1, 3]);
  assert.equal(cashShown(market.getSnapshot()), 3);
});

test("a wallet that disconnects while its read sent ahead is held: no wallet shows with the poll's rows (VER-133)", async (t: TestContext) => {
  const slowStats = held();
  const { market, shows, start, connect } = walletLoad(t, (_, read) =>
    read === "stats-24h" ? slowStats.opened : undefined,
  );
  connect();
  start();
  await settle();
  connect(null);
  slowStats.open();
  await settle();
  assert.equal(market.getSnapshot().early, null);
  assert.ok(shows.every((shown) => shown.wallet === null));
});

test("a read sent ahead that lands after a later read does not cover it (VER-133)", async (t: TestContext) => {
  const first = held();
  const { market, shows, start, connect } = walletLoad(
    t,
    (_, read, nth) => (read === "wallet" && nth === 1 ? first.opened : undefined),
    { cash: (nth) => nth },
  );
  connect();
  start();
  await settle();
  // The poll's rows show with the read sent ahead still out.
  assert.equal(market.getSnapshot().early, null);
  assert.equal(market.getSnapshot().wallet, null);
  // The same wallet connects again: a second read, which lands at once.
  connect(null);
  connect();
  await settle();
  assert.equal(cashShown(market.getSnapshot()), 2);
  first.open();
  await settle();
  assert.deepEqual(cashSeen(shows), [2]);
});

test("two reads held for the first poll's rows, the later one landing first: the later one shows, the earlier never (VER-133)", async (t: TestContext) => {
  const first = held();
  const slowStats = held();
  const { market, shows, start, connect } = walletLoad(
    t,
    (_, read, nth) =>
      read === "stats-24h"
        ? slowStats.opened
        : read === "wallet" && nth === 1
          ? first.opened
          : undefined,
    { cash: (nth) => nth },
  );
  connect();
  start();
  await settle();
  connect(null);
  connect();
  await settle();
  first.open();
  await settle();
  assert.equal(market.getSnapshot().wallet, null);
  slowStats.open();
  await settle();
  assert.deepEqual(cashSeen(shows), [2]);
});

// VER-109: the page's starter sends each market's first reads while the app's scripts download.

/**
 * Runs the page's starter as the browser does: as the HTML is read, before the market starts.
 * Discover's sends each market's overview in place of its 24H stats.
 */
function runStarter(t: TestContext, ids: string[], overview = false) {
  new Function("window", starter("https://api.test", ids, overview))(globalThis);
  t.after(() => void delete (globalThis as { __vxStarted?: unknown }).__vxStarted);
}

const sameMarkets = (ids: string[]) =>
  createRealMarket({
    api: "https://api.test",
    rpc: "http://rpc",
    cluster: "devnet",
    splits: [],
    receipts: ids,
  });

test("with the starter's reads in place, the market sends none of them again and shows the same rows as today", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const { market: today, ids, asked } = receiptApi(t, NOW, () => undefined);
  today.subscribe(() => {});
  await settle();
  const todays = asked.splice(0).map(String).sort();

  runStarter(t, ids);
  // Each market's detail, its Stock's USD price and its 24H stats.
  assert.equal(asked.length, 12);
  const market = sameMarkets(ids);
  market.subscribe(() => {});
  await settle();
  // The requests today's start sends, and no other: each started read stands in for one of them.
  assert.deepEqual(asked.map(String).sort(), todays);
  // The market sent no stats or USD price read itself. Its tape still reads each market's detail,
  // as it does today.
  const own = asked.slice(12).map((url) => url.pathname + url.search);
  assert.deepEqual(
    own.filter((path) => path.endsWith("/stats-24h") || path.includes("interval=1h")),
    [],
  );
  assert.equal(market.getSnapshot().splits.length, 4);
  assert.deepEqual(market.getSnapshot().splits, today.getSnapshot().splits);
});

test("a started read that fails is replaced by the market's own at once: its stats show without waiting for the next poll", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  let dropped = false;
  const { market, ids, asked } = receiptApi(t, NOW, (id, read) => {
    // The starter's stats read for the first market never gets an answer.
    if (id !== ids[0] || read !== "stats-24h" || dropped) return;
    dropped = true;
    return Promise.reject(new TypeError("Failed to fetch"));
  });
  const A = ids[0]!;
  runStarter(t, ids);
  market.subscribe(() => {});
  await settle();
  const statsOf = (id: string) =>
    asked.filter((url) => url.pathname === `/v1/receipt-markets/${id}/stats-24h`).length;
  assert.deepEqual(
    ids.map((id) => statsOf(id)),
    [2, 1, 1, 1],
  );
  // No timer has run: the stats came with the start, not the next poll.
  const row = market.getSnapshot().splits.find((split) => split.id === A)!;
  assert.deepEqual(
    row.verticals.map((each) => each.volume_24h && Number(each.volume_24h.amount)),
    [0, 1_000_000, 2_000_000, 3_000_000],
  );
  assert.deepEqual(
    row.verticals.map((each) => each.change_24h_pct),
    Array(4).fill("15.789474"),
  );
});

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** Each read of a Stock's price at a 24H window's open: its market, and from when it reads. */
const openReads = (asked: URL[]) =>
  asked
    .filter(
      (url) =>
        url.pathname.endsWith("/backing/candles") && url.searchParams.get("interval") === "1m",
    )
    .map((url) => [url.pathname.split("/")[3], Number(url.searchParams.get("from"))]);

test("the Stock's price at the 24H window's open goes out with the stats, before they answer, and once per market", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30, 20);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const stats = held();
  const { market, ids, asked } = receiptApi(t, NOW, (_, read) =>
    read === "stats-24h" ? stats.opened : undefined,
  );
  market.subscribe(() => {});
  await settle();
  // The window opens a day before this minute; the read starts a minute earlier, for clock skew,
  // and reaches 15 minutes back for the last price before it.
  const guess = Date.UTC(2026, 10, 26, 4, 29);
  assert.deepEqual(
    openReads(asked),
    ids.map((id) => [id, guess - 15 * MIN]),
  );
  assert.deepEqual(market.getSnapshot().early?.[0]?.verticals[0]?.change_24h_pct, null);

  stats.open();
  await settle();
  // The stats' window opens inside what was read: no second read.
  assert.equal(openReads(asked).length, 4);
  for (const split of market.getSnapshot().splits)
    assert.ok(split.verticals.every((each) => each.change_24h_pct === "15.789474"));
});

// A clock 20 minutes behind the API's guesses a window that opened 21 minutes early; one 2 minutes
// ahead guesses one that opens a minute late.
for (const [clock, ahead] of [
  ["20 minutes behind", -20 * MIN],
  ["2 minutes ahead of", 2 * MIN],
] as const)
  test(`stats that name a window outside the guess have the open price read again, and the change shown is from that read: a clock ${clock} the API's`, async (t: TestContext) => {
    const NOW = Date.UTC(2026, 10, 27, 4, 30);
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW + ahead });
    const guess = NOW + ahead - DAY - MIN;
    const reads = new Map<string, number>();
    const { market, ids, asked } = receiptApi(t, NOW, (id, read) => {
      if (read !== "open") return;
      reads.set(id, (reads.get(id) ?? 0) + 1);
      // The guessed read finds another price before both windows: used for the API's, it would
      // show 12.820513.
      if (reads.get(id) === 1) {
        const close = "390";
        const bucket = Math.min(guess, NOW - DAY) - MIN;
        const candle = { bucket, open: close, high: close, low: close, close };
        return Promise.resolve({ items: [{ ...candle, is_final: true }] });
      }
    });
    const shown = new Set<string>();
    market.subscribe(() => {
      const { early, splits } = market.getSnapshot();
      for (const split of early ?? splits)
        for (const { change_24h_pct } of split.verticals)
          if (change_24h_pct !== null) shown.add(change_24h_pct);
    });
    await settle();
    // Each market's guess, and the window its stats name.
    assert.deepEqual(
      openReads(asked).sort(),
      ids
        .flatMap((id) => [
          [id, guess - 15 * MIN],
          [id, NOW - DAY - 15 * MIN],
        ])
        .sort(),
    );
    // Up 10% against the Stock, which rose from $380 to $400; the guessed $390 never showed.
    assert.deepEqual([...shown], ["15.789474"]);
    assert.equal(market.getSnapshot().splits.length, 4);
  });

test("reads the starter sent that the market does not take over are let go as it starts: here the hour turned between them", async (t: TestContext) => {
  // The starter reads the Stock's USD price up to 11:00. A second later the market reads up to 12:00.
  const NOW = Date.UTC(2026, 10, 27, 10, 59, 59, 500);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const { market, ids, asked } = receiptApi(t, NOW, () => undefined);
  runStarter(t, ids);
  t.mock.timers.setTime(NOW + 1_000);
  market.subscribe(() => {});
  await settle();
  const own = asked.slice(12).map((url) => url.pathname + url.search);
  // The market sent its own USD price reads, and took the starter's stats over.
  assert.equal(own.filter((path) => path.includes("interval=1h")).length, 4);
  assert.equal(own.filter((path) => path.endsWith("/stats-24h")).length, 0);
  // The page holds none of the starter's reads any more.
  assert.equal("__vxStarted" in globalThis, false);
});

test("started reads more than a minute old are not taken over: a tab that slept as the page loaded shows the market's own reads", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  // The page's HTML was read five minutes ago; then the tab slept until now.
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW - 5 * MIN });
  const stats = new Map<string, number>();
  const { market, ids, asked } = receiptApi(t, NOW, (id, read) => {
    if (id !== ids[0] || read !== "stats-24h") return;
    stats.set(id, (stats.get(id) ?? 0) + 1);
    // What the starter's stats read five minutes ago: other volumes.
    if (stats.get(id) === 1)
      return Promise.resolve({
        verticals: Array.from({ length: 4 }, (_, index) => ({
          index,
          change_24h_pct: "10.000000",
          volume_backing: { amount: "5000000", decimals: 6 },
        })),
      });
  });
  runStarter(t, ids);
  t.mock.timers.setTime(NOW);
  market.subscribe(() => {});
  await settle();
  // The market read each market's stats again itself.
  const own = asked.slice(12).filter((url) => url.pathname.endsWith("/stats-24h"));
  assert.equal(own.length, 4);
  const row = market.getSnapshot().splits.find((split) => split.id === ids[0])!;
  assert.deepEqual(
    row.verticals.map((each) => each.volume_24h && Number(each.volume_24h.amount)),
    [0, 1_000_000, 2_000_000, 3_000_000],
  );
});

test("only a plain read is taken over: one with a signal, or by another method, is sent as asked and leaves the started read in place", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { ids, asked } = receiptApi(t, NOW, () => undefined);
  runStarter(t, ids);
  const stats = new URL(`/v1/receipt-markets/${ids[0]}/stats-24h`, "https://api.test");
  await takeOver(stats, { method: "GET", signal: new AbortController().signal });
  await takeOver(stats, { method: "HEAD" });
  assert.equal(asked.length, 12 + 2);
  // A plain read still takes the started one over.
  await takeOver(stats, { method: "GET" });
  assert.equal(asked.length, 12 + 2);
});

test("the open price guess goes out with the first poll only: while the Stock's prices and the stats fail, later polls do not send it again", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const { market, asked } = receiptApi(t, NOW, (_, read) =>
    read === "open" || read === "stats-24h"
      ? Promise.reject(new TypeError("Failed to fetch"))
      : undefined,
  );
  market.subscribe(() => {});
  await settle();
  assert.equal(openReads(asked).length, 4);
  // Two more polls.
  for (let poll = 0; poll < 2; poll++) {
    t.mock.timers.tick(30_000);
    await settle();
  }
  assert.equal(openReads(asked).length, 4);
});

/** The API's history gate is full (VER-98): it says to ask again in a second. */
const gateFull = () =>
  Response.json(
    {
      success: false,
      error: {
        code: "rate_limited",
        message: "busy",
        retryable: true,
        details: { reason: "receipt_history_busy" },
      },
    },
    { status: 429, headers: { "retry-after": "1" } },
  );

/** Runs mocked time on a second at a time, letting each answered read land. */
async function wait(t: TestContext, ms: number) {
  for (let gone = 0; gone < ms; gone += 1_000) {
    t.mock.timers.tick(Math.min(1_000, ms - gone));
    await settle();
  }
}

test("a 24H stats read the gate refuses is asked again a second later and fills its row in; refused three times, it waits for the next poll", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  let refuseA = 1;
  const { market, ids, asked } = receiptApi(t, NOW, (id, read) => {
    if (read !== "stats-24h") return;
    if (id === ids[0] && refuseA-- > 0) return gateFull();
    if (id === ids[1]) return gateFull();
  });
  const [A, B] = ids as [string, string];
  const statsReads = (id: string) =>
    asked.filter((url) => url.pathname === `/v1/receipt-markets/${id}/stats-24h`).length;
  const volumes = (id: string) =>
    market
      .getSnapshot()
      .splits.find((split) => split.id === id)!
      .verticals.map((each) => each.volume_24h && Number(each.volume_24h.amount));
  market.subscribe(() => {});
  await settle();
  // Both refused: their rows show prices, with no 24H change or volume.
  assert.deepEqual(volumes(A), [null, null, null, null]);
  assert.deepEqual(volumes(B), [null, null, null]);

  // A is asked again a second or so later, and its figures show.
  await wait(t, 2_000);
  assert.equal(statsReads(A), 2);
  assert.deepEqual(volumes(A), [0, 1_000_000, 2_000_000, 3_000_000]);

  // B is refused three times in a row: no fourth read until the next poll.
  await wait(t, 27_999);
  assert.equal(statsReads(B), 3);
  assert.deepEqual(volumes(B), [null, null, null]);
  await wait(t, 1);
  assert.equal(statsReads(B), 4);
});

test("a 24H stats read that fails for good is not asked again before the next poll", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const { market, ids, asked } = receiptApi(t, NOW, (id, read) => {
    if (id === ids[0] && read === "stats-24h")
      return Response.json(
        {
          success: false,
          error: { code: "bad_request", message: "no", retryable: false, details: null },
        },
        { status: 400 },
      );
  });
  const statsReads = () =>
    asked.filter((url) => url.pathname === `/v1/receipt-markets/${ids[0]}/stats-24h`).length;
  market.subscribe(() => {});
  await settle();
  await wait(t, 29_999);
  assert.equal(statsReads(), 1);
  await wait(t, 1);
  assert.equal(statsReads(), 2);
});

test("a stats retry that lands after the next poll's stats never replaces them", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  let statsRead = 0;
  const slowRetry = held();
  const { market, ids } = receiptApi(t, NOW, (id, read) => {
    if (id !== ids[0] || read !== "stats-24h") return;
    statsRead++;
    if (statsRead === 1) return gateFull();
    // The retry is slow, and says another APY than the next poll's read.
    if (statsRead === 2) return slowRetry.opened.then(() => ({ fee_apy_pct: "13.000000" }));
  });
  const apy = () => market.getSnapshot().splits.find((split) => split.id === ids[0])?.fee_apy_pct;
  market.subscribe(() => {});
  await settle();
  await wait(t, 30_000);
  assert.equal(statsRead, 3);
  assert.equal(apy(), "12.000000");
  slowRetry.open();
  await settle();
  assert.equal(apy(), "12.000000");
});

test("a hidden tab reads nothing on a timer: ten minutes of socket updates ask for no 24H stats and no candles, and shown again it refreshes once, at once", async (t: TestContext) => {
  // The ten hidden minutes cross a sparkline window and a bar of the day chart.
  const NOW = Date.UTC(2026, 10, 27, 4, 37);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const tab = browserTab(t);
  let refused = false;
  const { market, ids, asked, socket } = receiptApi(t, NOW, (id, read) => {
    // B's first stats are refused: their retry is still waiting as the tab hides.
    if (id === ids[1] && read === "stats-24h" && !refused) {
      refused = true;
      return gateFull();
    }
  });
  const A = ids[0]!;
  const price = () =>
    market.getSnapshot().splits.find((split) => split.id === A)!.verticals[0]!.price_backing;
  screens(t, market, ids);
  socket.open();
  for (let i = 0; i < 3; i++) await settle();
  // The first read: every market's stats, B's refused, the screens' 13 sparklines, and the chart's
  // two windows.
  const first = gatedReads(asked);
  assert.deepEqual([first.stats, first.sparklines, first.charts], [4, 13, 2]);

  tab.hide();
  for (let i = 1; i <= 60; i++) {
    socket.price(A, `0.${300 + i}000`);
    await wait(t, 10_000);
  }
  assert.deepEqual(gatedReads(asked), first);
  // The socket's prices still apply, on a clock that stands still.
  assert.equal(price(), "0.360000");
  assert.equal(market.getSnapshot().at, NOW);

  // Shown again: one poll, a sparkline for each row and the chart's new bar in its two windows, with
  // no time passing. B's retry is dropped, since the poll reads its stats.
  tab.show();
  for (let i = 0; i < 3; i++) await settle();
  const shown = gatedReads(asked);
  assert.deepEqual(
    [shown.stats - first.stats, shown.sparklines - first.sparklines, shown.charts - first.charts],
    [4, 13, 2],
  );
  assert.equal(price(), "0.360000");
  assert.equal(market.getSnapshot().at, NOW + 600_000);
  // The next poll comes the usual 30 s later.
  await wait(t, 29_999);
  assert.equal(gatedReads(asked).stats, shown.stats);
  await wait(t, 1);
  assert.equal(gatedReads(asked).stats, shown.stats + 4);
});

test("a hidden tab still applies a socket update, and still reads the wallet after the user's own order prints", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 37);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const tab = browserTab(t);
  const OWNER = "EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE";
  const { market, ids, asked, socket } = receiptApi(t, NOW, (_, read) => {
    // The wallet holds nothing on these markets yet.
    if (read.startsWith(`wallets/${OWNER}/`))
      return Promise.resolve({ owner: OWNER, positions: [], next_market: null, entries: [] });
  });
  const A = ids[0]!;
  const walletReads = () =>
    asked.filter((url) => url.pathname === `/v1/wallets/${OWNER}/receipt-positions`).length;
  const price = () =>
    market.getSnapshot().splits.find((split) => split.id === A)!.verticals[0]!.price_backing;
  market.setWallet!({ address: OWNER, sign: async (transaction) => transaction });
  market.subscribe(() => {});
  socket.open();
  await settle();
  assert.equal(walletReads(), 1);

  // A mobile wallet hides the tab while the user signs.
  tab.hide();
  socket.price(A, "0.300000");
  await wait(t, 1_000);
  assert.equal(price(), "0.300000");
  // Someone else's order is not the user's.
  socket.buy(A, "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF");
  await wait(t, 1_000);
  assert.equal(walletReads(), 1);
  socket.buy(A, OWNER);
  await wait(t, 1_000);
  assert.equal(walletReads(), 2);
});

test("a tab shown again before its next poll is due fetches at once only what went stale, and polls on time", async (t: TestContext) => {
  // Hidden for 15 s across the start of a five-minute sparkline window: an hour after the
  // ten-minute test, so the sparklines it cached are of no use here.
  const NOW = Date.UTC(2026, 10, 27, 5, 39, 40);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const tab = browserTab(t);
  const { market, ids, asked } = receiptApi(t, NOW, () => undefined);
  const reads = () => {
    const { stats, sparklines } = gatedReads(asked);
    return { stats, sparklines };
  };
  screens(t, market, ids);
  for (let i = 0; i < 3; i++) await settle();
  assert.deepEqual(reads(), { stats: 4, sparklines: 13 });
  await wait(t, 10_000);
  tab.hide();
  await wait(t, 15_000);
  // Its sparklines are from the last window: fetched again at once. Its stats are 25 s old: the
  // poll waits its turn.
  tab.show();
  for (let i = 0; i < 3; i++) await settle();
  assert.deepEqual(reads(), { stats: 4, sparklines: 26 });
  await wait(t, 4_999);
  assert.equal(reads().stats, 4);
  await wait(t, 1);
  assert.equal(reads().stats, 8);
});

test("a hidden tab asks for no candles: a chart asking again on its timer waits till the tab is shown, in one window or two", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 37);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const tab = browserTab(t);
  const { market, ids, asked } = receiptApi(t, NOW, () => undefined);
  market.subscribe(() => {});
  await settle();
  const before = gatedReads(asked).candles;
  tab.hide();
  const read = market.candles({
    split: ids[0]!,
    vertical: 0,
    interval: "1h",
    from: 0,
    to: 3_600_000,
  });
  // The trade page's day chart: a day of USD five-minute candles, more than a page, so it is read
  // as two windows at once.
  const day = market.candles(
    { split: ids[0]!, vertical: 0, interval: "5m", from: NOW - DAY, to: NOW, usd: true },
    undefined,
    undefined,
    true,
  );
  // Shown again 20 s later, with no poll due.
  await wait(t, 20_000);
  assert.equal(gatedReads(asked).candles, before);
  tab.show();
  assert.deepEqual(await read, []);
  assert.deepEqual(await day, []);
  // The hour's one request, and one for each of the day's windows.
  assert.equal(gatedReads(asked).candles, before + 3);
});

test("a candle page the gate refuses as the tab hides is asked again once the tab is shown, not before", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 4, 37);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const tab = browserTab(t);
  let refused = false;
  const { market, ids, asked } = receiptApi(t, NOW, (_, read) => {
    // The chart's first try finds the history gate full.
    if (read === "candles" && !refused) {
      refused = true;
      return gateFull();
    }
  });
  market.subscribe(() => {});
  await settle();
  const before = gatedReads(asked).candles;
  const read = market.candles({
    split: ids[0]!,
    vertical: 0,
    interval: "1h",
    from: 0,
    to: 3_600_000,
  });
  await settle();
  assert.equal(gatedReads(asked).candles, before + 1);
  // Hidden before its retry comes due, under a second later.
  tab.hide();
  await wait(t, 20_000);
  assert.equal(gatedReads(asked).candles, before + 1);
  tab.show();
  assert.deepEqual(await read, []);
  assert.equal(gatedReads(asked).candles, before + 2);
});

test("a tab opened in the background and shown after its sparklines' five minutes reads each sparkline once, for the new window", async (t: TestContext) => {
  // Opened hidden and shown six minutes later, across a sparkline window and a bar of the day
  // chart: an hour after the other tests, so the sparklines they cached are of no use here.
  const NOW = Date.UTC(2026, 10, 27, 6, 41);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const tab = browserTab(t);
  tab.hide();
  const { market, ids, asked } = receiptApi(t, NOW, () => undefined);
  const reads = () => {
    const { stats, sparklines, charts } = gatedReads(asked);
    return { stats, sparklines, charts };
  };
  screens(t, market, ids);
  for (let i = 0; i < 3; i++) await settle();
  // Its first poll reads every market's stats. The screens' sparklines and chart wait for the tab.
  assert.deepEqual(reads(), { stats: 4, sparklines: 0, charts: 0 });
  await wait(t, 6 * 60_000);
  assert.deepEqual(reads(), { stats: 4, sparklines: 0, charts: 0 });

  // Shown: a poll, each sparkline for the new window, and the chart's two windows for the new bar.
  // What the screens asked for while hidden is out of date, and is never asked for.
  tab.show();
  for (let i = 0; i < 6; i++) await settle();
  assert.deepEqual(reads(), { stats: 8, sparklines: 13, charts: 2 });
});

test("a tab shown again after a poll came due polls at once, even if the computer's clock stepped back meanwhile", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 10, 27, 7, 0);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const tab = browserTab(t);
  const { market, asked } = receiptApi(t, NOW, () => undefined);
  // Each poll reads the four markets' 24H stats.
  const polls = () => gatedReads(asked).stats / 4;
  market.subscribe(() => {});
  await settle();
  assert.equal(polls(), 1);
  tab.hide();
  // The next poll comes due while the tab is hidden: skipped.
  await wait(t, 31_000);
  assert.equal(polls(), 1);
  // The clock is set back two seconds: by the clock, the last poll is 29 s old.
  t.mock.timers.setTime(Date.now() - 2_000);
  tab.show();
  await settle();
  assert.equal(polls(), 2);
  // Then every 30 s.
  await wait(t, 120_000);
  assert.equal(polls(), 6);
});

// VER-119: Discover and the trade page draw their sparklines, and Discover its cover, from one
// overview read per market every five minutes (ADR-0016).

/** The overview route is gone, as after an API rollback. */
const notFound = () =>
  Response.json(
    {
      success: false,
      error: { code: "not_found", message: "Resource not found", retryable: false, details: null },
    },
    { status: 404 },
  );

/** Each market's overview and 24H stats reads so far, `[overviews, stats]`, in the markets' order. */
const readsOf = (asked: URL[], ids: string[]) =>
  ids.map((id) =>
    ["overview", "stats-24h"].map(
      (read) => asked.filter((url) => url.pathname === `/v1/receipt-markets/${id}/${read}`).length,
    ),
  );

/** The stand-in's first and second markets, for an `answer` that runs before `receiptApi` returns. */
const [A, B] = ["A", "B"].map((letter) => letter.repeat(44)) as [string, string];

/**
 * A cold load of Discover at `now`, on `receiptApi`'s markets with its `answer`: the page's starter
 * sends each market's overview, and then, as their effects run, Discover's Nav subscribes, which
 * starts the market, and Discover names every market.
 */
async function discoverLoad(
  t: TestContext,
  now: number,
  answer: Parameters<typeof receiptApi>[2] = () => undefined,
) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
  const api = receiptApi(t, now, answer);
  asStocks(t, api.ids);
  runStarter(t, api.ids, true);
  api.market.subscribe(() => {});
  const leave = api.market.readOverviews!("all");
  await settle();
  return { ...api, leave };
}

/**
 * What Discover draws off the market as it stands, as `useSparks` and `Cover` do: each row's
 * sparkline from its market's overview, with `read` the rows that read candles for theirs, and each
 * cover slide's columns, undefined for a slide that reads its day from candles.
 */
function discoverDraws(market: MarketData) {
  const { splits, early, overviews } = market.getSnapshot();
  const shown = current(early ?? splits);
  const rows = verticalRows(shown);
  const { paths, read } = overviewSparks(rows, overviews);
  const slides = coverStocks(rows).map((top) => {
    const parts = rows.filter((row) => row.split === top.split).map((row) => row.index);
    const lists = coverLists(overviews, top.split, parts);
    const split = shown.find((each) => each.id === top.split)!;
    return { split: top.split, columns: lists && shareColumns(lists, split, "1D") };
  });
  return { rows, paths, read, slides };
}

const volumesOf = (market: MarketData, id: string) =>
  market
    .getSnapshot()
    .splits.find((split) => split.id === id)!
    .verticals.map((each) => each.volume_24h && Number(each.volume_24h.amount));

test("a cold Discover load is one gated read per market: the starter sends each overview in place of the 24H stats, the first poll takes it over, and it fills each row in and draws every sparkline with no candle read (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 20, 4, 32, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  // Today's start, for its rows.
  const { market: today, ids, asked } = receiptApi(t, NOW, () => undefined);
  asStocks(t, ids);
  today.subscribe(() => {});
  await settle();
  asked.splice(0);

  runStarter(t, ids, true);
  // Each market's detail, its Stock's USD price and its overview: no 24H stats.
  assert.equal(asked.length, 12);
  const one = { overviews: 4, stats: 0, candles: 0, sparklines: 0, charts: 0 };
  assert.deepEqual(gatedReads(asked), one);
  const market = sameMarkets(ids);
  market.subscribe(() => {});
  market.readOverviews!("all");
  await settle();
  // The first poll took each over: the load's gated reads are the starter's four overviews.
  assert.deepEqual(gatedReads(asked), one);
  // Each overview's stats fill its market's row in as today's stats read does.
  assert.deepEqual(market.getSnapshot().splits, today.getSnapshot().splits);
  // Every row's sparkline is drawn from its market's overview, with none left to read.
  const { rows, paths, read } = discoverDraws(market);
  assert.equal(rows.length, 13);
  assert.deepEqual(Object.keys(paths).sort(), rows.map((row) => row.id).sort());
  assert.deepEqual(read, []);
});

test("every cover slide draws from its market's overview: going through the slides sends no candle request (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 21, 4, 32, 30);
  const { market, asked } = await discoverLoad(t, NOW);
  const { slides } = discoverDraws(market);
  // Each of the four Stocks, its day of 96 quarter hours.
  assert.equal(slides.length, 4);
  for (const { columns } of slides) assert.equal(columns?.length, 96);
  assert.equal(gatedReads(asked).candles, 0);
});

test("on Discover each market's overview is read every five minutes, in place of that tick's 24H stats: one overview and nine stats reads in five minutes, never both on one tick (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 22, 4, 30);
  const reads: { id: string; read: string; at: number }[] = [];
  const { ids } = await discoverLoad(t, NOW, (id, read) => {
    if (read === "overview" || read === "stats-24h") reads.push({ id, read, at: Date.now() - NOW });
    return undefined;
  });
  const of = (id: string) =>
    reads.filter((each) => each.id === id).map(({ at, read }) => [at, read]);
  await wait(t, 299_999);
  // The starter's overview as the page loads, then one stats read on each tick.
  const ticks = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270].map((s) => [
    s * 1_000,
    s ? "stats-24h" : "overview",
  ]);
  for (const id of ids) assert.deepEqual(of(id), ticks);
  // Five minutes on, the overview again, in place of the stats.
  await wait(t, 1);
  for (const id of ids) assert.deepEqual(of(id), [...ticks, [300_000, "overview"]]);
});

test("on a trade page its market's overview is read on entry and every five minutes, in place of that tick's stats, and draws the page's sparklines; the other markets read their 24H stats alone (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 23, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const { market, ids, asked } = receiptApi(t, NOW, () => undefined);
  asStocks(t, ids);
  // A trade page whose id its starter could not place: the starter sends every market's 24H stats,
  // as before VER-132. The page knows its market once its rows are in.
  runStarter(t, ids);
  market.subscribe(() => {});
  await settle();
  const page = ids[1]!;
  market.readOverviews!([page]);
  await settle();
  // Its first poll read every market's stats, and entering read the page's market's overview.
  assert.deepEqual(readsOf(asked, ids), [
    [0, 1],
    [1, 1],
    [0, 1],
    [0, 1],
  ]);
  const parts = verticalRows(market.getSnapshot().splits).filter((row) => row.split === page);
  const { paths, read } = overviewSparks(parts, market.getSnapshot().overviews);
  assert.deepEqual(Object.keys(paths).sort(), parts.map((row) => row.id).sort());
  assert.deepEqual(read, []);
  // Each tick of the next five minutes reads every market's stats.
  await wait(t, 299_999);
  assert.deepEqual(readsOf(asked, ids), [
    [0, 10],
    [1, 10],
    [0, 10],
    [0, 10],
  ]);
  // Five minutes after entering, the page's market reads its overview in place of its stats; and
  // so on.
  await wait(t, 1);
  assert.deepEqual(readsOf(asked, ids), [
    [0, 11],
    [2, 10],
    [0, 11],
    [0, 11],
  ]);
  await wait(t, 300_000);
  assert.deepEqual(readsOf(asked, ids), [
    [0, 21],
    [3, 19],
    [0, 21],
    [0, 21],
  ]);
  assert.equal(gatedReads(asked).candles, 0);
});

// VER-132: the trade page's starter also sends the page's own reads: its market's overview, in
// place of its 24H stats, and its 1D chart's two windows.

/** Discover's starter script for two markets, as it was before the trade page got its own. */
const DISCOVER_STARTER = `(() => {
  const at = Date.now();
  const reads = {};
  window.__vxStarted = { at, reads };
  const hour = 3600000;
  const to = Math.ceil(at / hour) * hour;
  for (const market of ["AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"]) {
    const base = "/v1/receipt-markets/" + encodeURIComponent(market);
    const usd = "/backing/candles?interval=1h&from=" + (to - 7 * 24 * hour) + "&to=" + to;
    for (const path of [base, base + usd, base + "/overview"]) {
      const url = new URL(path, "https://api.test").href;
      (reads[url] = fetch(url, { headers: { accept: "application/json" } })).catch(() => {});
    }
  }
})();`;

test("Discover's starter script is unchanged, character for character (VER-132)", () => {
  assert.equal(starter("https://api.test", [A, B], true), DISCOVER_STARTER);
});

/** The Stocks the stand-in's markets stand for: stocks.ts lists as many verticals as each has. */
const STOCKS_AS_LISTED = ["GOOGL", "SPCX", "COIN", "AMZN"];
/** The first market, of four verticals, as SpaceX, which stocks.ts gives three: ids by place. */
const STOCKS_BY_PLACE = ["SPCX", "NVDA", "COIN", "AMZN"];

/** Names the stand-in's markets as `stocks`, and pairs them as RECEIPTS does. */
function listed(t: TestContext, ids: string[], stocks: string[]) {
  ids.forEach((id, i) => splitStocks.set(id, stocks[i]!));
  t.after(() => ids.forEach((id) => splitStocks.delete(id)));
  return ids.map((id, i) => [id, stocks[i]!] as const);
}

/**
 * Runs the starter of the trade page `path` as the browser does: as the HTML is read, before the
 * market starts. The tab is shown, unless the test has a tab of its own.
 */
function runTradeStarter(t: TestContext, pairs: (readonly [string, string])[], path: string) {
  const script = tradeStarter("https://api.test", pairs, path);
  new Function("window", "document", script)(globalThis, globalThis.document ?? { hidden: false });
  t.after(() => void delete (globalThis as { __vxStarted?: unknown }).__vxStarted);
}

const pathOf = (url: URL) => url.pathname + url.search;
/** The requests for a market's verticals' candles, among `asked`. */
const candleReads = (asked: URL[]) =>
  asked.filter((url) => /^\/v1\/receipt-markets\/\w+\/candles$/.test(url.pathname));

for (const { path, stocks, market, vertical } of [
  // SpaceX's second vertical, by its own id: its market has the three verticals stocks.ts lists.
  { path: "XAI", stocks: STOCKS_AS_LISTED, market: B, vertical: 1 },
  // A market of four verticals where stocks.ts lists three: its fourth, by its place.
  { path: "SPCX-4", stocks: STOCKS_BY_PLACE, market: A, vertical: 3 },
])
  test(`the starter of /trade/${path} sends its market's overview in place of its 24H stats, and its 1D chart's two windows at the URLs the chart asks for, ahead of the other markets' stats (VER-132)`, async (t: TestContext) => {
    // Inside a bar, on a bar's edge, and a millisecond before a day turns.
    for (const now of [
      Date.UTC(2027, 1, 1, 4, 32, 30),
      Date.UTC(2027, 1, 1, 4, 45),
      Date.UTC(2027, 1, 1, 23, 59, 59, 999),
    ]) {
      t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
      const { market: app, ids, asked } = receiptApi(t, now, () => undefined);
      runTradeStarter(t, listed(t, ids, stocks), path);
      const sent = asked.splice(0);
      // Every market's detail and its Stock's USD price, as before.
      assert.equal(sent.length, 14);
      for (const id of ids) {
        const reads = sent.filter((url) => url.pathname.split("/")[3] === id).map(pathOf);
        const tail = reads.map((read) => read.replace(`/v1/receipt-markets/${id}`, ""));
        assert.equal(tail[0], "");
        assert.match(tail[1]!, /^\/backing\/candles\?interval=1h&/);
        // One gated read for the stats: the page's market's overview, the others' 24H stats.
        assert.deepEqual(
          tail.filter((read) => read === "/overview" || read === "/stats-24h"),
          [id === market ? "/overview" : "/stats-24h"],
        );
        assert.equal(tail.length, id === market ? 5 : 3);
      }
      // What the 1D chart asks for at the same clock: USD candles, as two windows at once.
      delete (globalThis as { __vxStarted?: unknown }).__vxStarted;
      await app.candles(
        { split: market, vertical, ...periodQuery("1D", now) },
        undefined,
        undefined,
        true,
      );
      const charts = candleReads(asked).map(String);
      assert.equal(charts.length, 2);
      assert.deepEqual(candleReads(sent).map(String), charts);
      // They reach the API ahead of every other market's stats, and of the page's own overview.
      const gated = sent.map(pathOf).filter((read) => !/\/backing\/|\/\w{44}$/.test(read));
      assert.deepEqual(
        gated.map((read) => read.replace(/^.*\/(\w+(-24h)?)(\?.*)?$/, "$1")),
        ["candles", "candles", "overview", "stats-24h", "stats-24h", "stats-24h"],
      );
      t.mock.timers.reset();
    }
  });

test("a trade page's chart windows are worked out as the 1D chart's are: 96 quarter-hour bars back from the one under way, to the end of this five minutes, cut 16 hours in (VER-132)", (t: TestContext) => {
  // 04:32:30 on 2 February: the bar under way opened at 04:30, and the first of 96 a day less a
  // quarter hour before that. A USD page holds 192 five-minute candles: 16 hours.
  const now = Date.UTC(2027, 1, 2, 4, 32, 30);
  t.mock.timers.enable({ apis: ["Date"], now });
  const { ids, asked } = receiptApi(t, now, () => undefined);
  runTradeStarter(t, listed(t, ids, STOCKS_AS_LISTED), "xai");
  const [from, cut, to] = [
    Date.UTC(2027, 1, 1, 4, 45),
    Date.UTC(2027, 1, 1, 20, 45),
    Date.UTC(2027, 1, 2, 4, 35),
  ];
  const candles = `https://api.test/v1/receipt-markets/${B}/candles?vertical=1&interval=5m`;
  assert.deepEqual(candleReads(asked).map(String), [
    `${candles}&from=${from}&to=${cut}&usd=true&fill=true`,
    `${candles}&from=${cut}&to=${to}&usd=true&fill=true`,
  ]);
});

/** The vertical each of `list`'s candles is `candlePage`'s for: a hundredth over 0.25 for each place. */
const verticalsOf = (list: CandleItem[]) => [
  ...new Set(list.map((candle) => Math.floor((Number(candle.close) - 0.25) * 100 + 1e-6))),
];

/**
 * A cold load of the trade page `path` at `now`, on `receiptApi`'s markets named `stocks`, which
 * answers candles as `candlePage` does unless `answer` says otherwise. The page's starter runs as
 * the HTML is read, or the one every page had before with `starter` "before". `later` ms on, the
 * market starts and, as `Trade` does once its rows are in, the page finds its vertical by its id,
 * read without case, reads its 1D chart in USD as two windows at once, and names its market for
 * its overview. `sent` is what the starter asked for, `own` what the app then asked for itself.
 *
 * A cold page holds no chart. `chartLists` keeps each series it reads for as long as this file
 * runs, and reads only the newest candles of one it holds, a page at most (VER-131). So two loads
 * of one vertical are a day or more apart here: the later one holds no candle of its own day,
 * which is more than a page, and reads the whole of it, as a cold page does.
 */
async function tradeLoad(
  t: TestContext,
  now: number,
  path: string,
  {
    stocks = STOCKS_AS_LISTED,
    later = 0,
    starter: which = "trade",
    chart: opens = true,
    answer = () => undefined,
  }: {
    stocks?: string[];
    later?: number;
    starter?: "trade" | "before";
    /** False for a visitor who goes on before the page's chart has asked: `open` then says where. */
    chart?: boolean;
    answer?: Parameters<typeof receiptApi>[2];
  } = {},
) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
  const api = receiptApi(
    t,
    now,
    (id, read, url, signal) =>
      answer(id, read, url, signal) ??
      (read === "candles" ? candlePage(url, Date.now()) : undefined),
  );
  const pairs = listed(t, api.ids, stocks);
  if (which === "trade") runTradeStarter(t, pairs, path);
  else runStarter(t, api.ids);
  const sent = api.asked.length;
  t.mock.timers.setTime(now + later);
  api.market.subscribe(() => {});
  await settle();
  const page = new AbortController();
  /** The page's chart, as `Trade` reads it for the vertical `path` names; null with no such row. */
  const open = (id = path) => {
    const { at, splits } = api.market.getSnapshot();
    const row = verticalRows(splits).find((each) => each.id.toLowerCase() === id.toLowerCase());
    if (!row) return null;
    const lists = chartLists(
      row.split,
      [row.index],
      "1D",
      at,
      api.market.candles,
      page.signal,
      true,
      true,
    );
    api.market.readOverviews!([row.split]);
    return { row, lists };
  };
  const chart = opens ? open() : null;
  await settle();
  return {
    ...api,
    page,
    open,
    row: chart?.row,
    lists: chart?.lists,
    sent: () => api.asked.slice(0, sent),
    own: () => api.asked.slice(sent),
  };
}

test("a cold trade page load makes 6 gated reads, not 7: the starter's overview and two chart reads are each asked for once, taken over by the app, and draw the page's chart (VER-132)", async (t: TestContext) => {
  const NOW = Date.UTC(2027, 1, 3, 4, 32, 30);
  // Before: every market's stats from the starter, then the page's overview and chart reads from
  // the app, once the page has found its vertical. A day and an hour earlier, so the chart it
  // leaves held is no part of the next load's day (see `tradeLoad`).
  const before = await tradeLoad(t, NOW - 25 * 3_600_000, "XAI", { starter: "before" });
  assert.deepEqual(
    { ...gatedReads(before.asked), sparklines: undefined },
    { overviews: 1, stats: 4, candles: 2, charts: 2, sparklines: undefined },
  );
  assert.equal(candleReads(before.sent()).length, 0);
  const drawn = await before.lists!;
  t.mock.timers.reset();
  delete (globalThis as { __vxStarted?: unknown }).__vxStarted;

  const load = await tradeLoad(t, NOW, "XAI");
  // The starter sent the page's three reads: its market's overview and its chart's two windows.
  const three = [
    ...load.sent().filter((url) => url.pathname.endsWith("/overview")),
    ...candleReads(load.sent()),
  ].map(String);
  assert.equal(three.length, 3);
  assert.equal(gatedReads(load.sent()).stats, 3);
  // The app asked for none of them again, and for no other gated read.
  for (const url of three)
    assert.equal(load.asked.filter((each) => String(each) === url).length, 1);
  assert.deepEqual(
    { ...gatedReads(load.asked), sparklines: undefined },
    { overviews: 1, stats: 3, candles: 2, charts: 2, sparklines: undefined },
  );
  assert.deepEqual(
    { ...gatedReads(load.own()), sparklines: undefined },
    {
      overviews: 0,
      stats: 0,
      candles: 0,
      charts: 0,
      sparklines: undefined,
    },
  );
  // The chart is the page's vertical's: SpaceX's second, a day of 96 quarter-hour bars to now.
  assert.equal(load.row!.id, "XAI");
  const [list] = await load.lists!;
  assert.deepEqual(verticalsOf(list!), [1]);
  const bars = chartBars(list!, "1D");
  assert.equal(bars.length, 96);
  assert.deepEqual(
    [bars[0]!.time, bars.at(-1)!.time],
    [Date.UTC(2027, 1, 2, 4, 45), Date.UTC(2027, 1, 3, 4, 30)],
  );
  // As many candles as the chart read before the starter sent them: five minutes apart, to now.
  assert.equal(list!.length, drawn[0]!.length);
  // The page's market's rows are filled in from the overview's stats, and its sparklines drawn.
  assert.deepEqual(volumesOf(load.market, B), [0, 1_000_000, 2_000_000]);
  const parts = verticalRows(load.market.getSnapshot().splits).filter((row) => row.split === B);
  const { paths, read } = overviewSparks(parts, load.market.getSnapshot().overviews);
  assert.equal(Object.keys(paths).length, 3);
  assert.deepEqual(read, []);
});

test("a chart that goes while it waits on reads it took over from the starter stops them, asks for nothing more and leaves no rejection unhandled (VER-132)", async (t: TestContext) => {
  const NOW = Date.UTC(2027, 1, 4, 4, 32, 30);
  const unhandled: unknown[] = [];
  const note = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", note);
  t.after(() => void process.off("unhandledRejection", note));
  // The chart's candles get no answer until whoever asked goes.
  const held: AbortSignal[] = [];
  const load = await tradeLoad(t, NOW, "XAI", {
    answer: (_, read, __, signal) => {
      if (read !== "candles") return;
      held.push(signal!);
      return new Promise((_, reject) =>
        signal!.addEventListener("abort", () => reject(signal!.reason)),
      );
    },
  });
  // The chart waits on the starter's two reads: the app sent none of its own.
  assert.equal(candleReads(load.sent()).length, 2);
  assert.equal(candleReads(load.own()).length, 0);
  let ended = "still waiting";
  void load.lists!.then(
    () => (ended = "answered"),
    (error: Error) => (ended = error.name),
  );
  await settle();
  assert.equal(ended, "still waiting");
  // The page goes: its chart stops waiting at once.
  load.page.abort();
  await settle();
  assert.equal(ended, "AbortError");
  // The started reads are stopped, as the chart's own would be.
  assert.deepEqual(
    held.map((signal) => signal.aborted),
    [true, true],
  );
  // No retry and no read in their place, now or later.
  await wait(t, 10_000);
  assert.equal(candleReads(load.asked).length, 2);
  assert.deepEqual(unhandled, []);
});

// A wrong or stale start: the page behaves as before, and its chart draws from the app's own reads.

test("an id the starter cannot place gets the starter every page had before: one no market lists, an `-old` one, and a Stock with no receipt market (VER-132)", () => {
  const pairs = [
    [A, "SPCX"],
    [B, "GOOGL"],
  ] as const;
  const before = starter("https://api.test", [A, B]);
  // DC is Nvidia's, which has no receipt market here.
  for (const id of ["NOPE", "STAR-old", "GOOGL-1-old", "DC", "NVDA-1"])
    assert.equal(tradeStarter("https://api.test", pairs, id), before, id);
});

/** The page's chart once it has drawn: its candles' vertical, and its first and last bars and candle. */
async function chartOf(lists: Promise<CandleItem[][]>) {
  const [list] = await lists;
  const bars = chartBars(list!, "1D");
  return {
    verticals: verticalsOf(list!),
    bars: bars.length,
    from: bars[0]!.time,
    to: bars.at(-1)!.time,
    last: list!.at(-1)!.bucket,
  };
}

test("a market with another number of verticals than stocks.ts lists: the starter's guess for a vertical's own id is never drawn, the page is missing as before, and the vertical in that place by its real id draws from the app's own reads (VER-132)", async (t: TestContext) => {
  const NOW = Date.UTC(2027, 1, 5, 4, 32, 30);
  // The first market has four verticals and is SpaceX, of which stocks.ts lists three: its ids
  // are SPCX-1 to SPCX-4, and XAI names none of them.
  const stops: AbortSignal[] = [];
  const load = await tradeLoad(t, NOW, "XAI", {
    stocks: STOCKS_BY_PLACE,
    answer: (_, read, __, signal) => void (read === "candles" && stops.push(signal!)),
  });
  // The starter took XAI for the market's second vertical.
  assert.deepEqual(
    candleReads(load.sent()).map((url) => [
      url.pathname.split("/")[3],
      url.searchParams.get("vertical"),
    ]),
    [
      [A, "1"],
      [A, "1"],
    ],
  );
  assert.equal(load.row, undefined);
  assert.equal(tradePage(load.market.getSnapshot(), "XAI", null), "missing");
  assert.equal(candleReads(load.own()).length, 0);
  // The market's third vertical, opened from there: the app reads its chart itself.
  const third = load.open("SPCX-3")!;
  await settle();
  assert.deepEqual(
    candleReads(load.own()).map((url) => url.searchParams.get("vertical")),
    ["2", "2"],
  );
  assert.deepEqual(await chartOf(third.lists), {
    verticals: [2],
    bars: 96,
    from: Date.UTC(2027, 1, 4, 4, 45),
    to: Date.UTC(2027, 1, 5, 4, 30),
    last: Date.UTC(2027, 1, 5, 4, 30),
  });
  // The two reads no chart asked for are held until they are too old to take over, then stopped
  // and let go.
  const stopped = () => stops.slice(0, 2).map((signal) => signal.aborted);
  await wait(t, 59_000);
  assert.equal("__vxStarted" in globalThis, true);
  assert.deepEqual(stopped(), [false, false]);
  await wait(t, 1_000);
  assert.equal("__vxStarted" in globalThis, false);
  assert.deepEqual(stopped(), [true, true]);
});

/** The API's candle page with every USD close marked: drawn anywhere, it shows. */
async function marked(url: URL, now: number) {
  const body = (await candlePage(url, now).json()) as { data: { items: CandleItem[] } };
  for (const item of body.data.items) item.usd_close = MARK;
  return Response.json(body);
}
const MARK = "3996.000000";
const isMarked = (list: CandleItem[]) => list.map((candle) => candle.usd_close === MARK);

test("a chart read takes a started chart read over only at its exact URL: another market, vertical, window, interval or currency is the app's own read, and the started read waits for its own (VER-132)", async (t: TestContext) => {
  const NOW = Date.UTC(2027, 1, 20, 4, 32, 30);
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { ids, asked } = receiptApi(t, NOW, () => undefined);
  runTradeStarter(t, listed(t, ids, STOCKS_AS_LISTED), "XAI");
  const head = String(candleReads(asked)[0]);
  const sent = asked.length;
  const later = (key: string) =>
    head.replace(new RegExp(`${key}=(\\d+)`), (_, at) => `${key}=${Number(at) + 300_000}`);
  const near = [
    // The same place in another market, and its own market's other verticals.
    head.replace(B, A),
    head.replace("vertical=1", "vertical=0"),
    head.replace("vertical=1", "vertical=2"),
    head.replace("vertical=1", "vertical=11"),
    // A window that starts, or ends, one candle later.
    later("from"),
    later("to"),
    // Other candles of the same window.
    head.replace("interval=5m", "interval=1m"),
    head.replace("usd=true", "usd=false"),
    head.replace("&fill=true", ""),
    head + "&cursor=x",
  ];
  // As a chart asks: each read with a signal of its own.
  const ask = (url: string) => takeOver(url, { signal: new AbortController().signal });
  for (const url of near) await ask(url);
  assert.deepEqual(asked.slice(sent).map(String), near);
  // The exact URL takes the started read over, and asks for nothing.
  await ask(head);
  assert.equal(asked.length, sent + near.length);
  // Once: asked for again, it is the app's own read.
  await ask(head);
  assert.equal(asked.length, sent + near.length + 1);
});

test("a chart already gone as it asks stops the started read it would have taken over, and asks for nothing (VER-132)", async (t: TestContext) => {
  const NOW = Date.UTC(2027, 1, 22, 4, 32, 30);
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  // The starter's chart reads get no answer until they are stopped.
  const stops: AbortSignal[] = [];
  const { ids, asked } = receiptApi(t, NOW, (_, read, __, signal) => {
    if (read !== "candles") return;
    stops.push(signal!);
    return new Promise((_, reject) =>
      signal!.addEventListener("abort", () => reject(signal!.reason)),
    );
  });
  runTradeStarter(t, listed(t, ids, STOCKS_AS_LISTED), "XAI");
  const head = String(candleReads(asked)[0]);
  const sent = asked.length;
  let ended = "still waiting";
  void takeOver(head, { signal: AbortSignal.abort() }).then(
    () => (ended = "answered"),
    (error: Error) => (ended = error.name),
  );
  await settle();
  assert.equal(ended, "AbortError");
  assert.deepEqual(
    stops.map((signal) => signal.aborted),
    [true, false],
  );
  assert.equal(asked.length, sent);
});

test("five minutes turn between the starter and the chart's first read: the chart's later window is the app's own read, to the new end, and its earlier one the starter's (VER-132)", async (t: TestContext) => {
  // The starter runs a tenth of a second before 04:35, the app two tenths later.
  const NOW = Date.UTC(2027, 1, 6, 4, 34, 59, 900);
  const load = await tradeLoad(t, NOW, "XAI", { later: 200 });
  const own = candleReads(load.own());
  assert.deepEqual(
    own.map((url) => [Number(url.searchParams.get("from")), Number(url.searchParams.get("to"))]),
    [[Date.UTC(2027, 1, 5, 20, 45), Date.UTC(2027, 1, 6, 4, 40)]],
  );
  // The candle that opened at 04:35 is drawn: the starter's window ended before it.
  assert.deepEqual(await chartOf(load.lists!), {
    verticals: [1],
    bars: 96,
    from: Date.UTC(2027, 1, 5, 4, 45),
    to: Date.UTC(2027, 1, 6, 4, 30),
    last: Date.UTC(2027, 1, 6, 4, 35),
  });
});

test("a quarter hour turns between the starter and the chart's first read: the chart draws the new bar's day from the app's own two reads (VER-132)", async (t: TestContext) => {
  const NOW = Date.UTC(2027, 1, 8, 4, 44, 59, 900);
  const load = await tradeLoad(t, NOW, "XAI", { later: 200 });
  assert.equal(candleReads(load.own()).length, 2);
  assert.deepEqual(await chartOf(load.lists!), {
    verticals: [1],
    bars: 96,
    from: Date.UTC(2027, 1, 7, 5, 0),
    to: Date.UTC(2027, 1, 8, 4, 45),
    last: Date.UTC(2027, 1, 8, 4, 45),
  });
});

test("started reads more than a minute old: the app reads the page's overview and chart itself, at the same URLs, and draws what those answer (VER-132)", async (t: TestContext) => {
  // The tab slept for 61 seconds as the page loaded, inside one five minutes.
  const NOW = Date.UTC(2027, 1, 10, 4, 30, 30);
  let candles = 0;
  const load = await tradeLoad(t, NOW, "XAI", {
    later: 61_000,
    // The starter's chart reads are answered with nothing: drawn, they would leave no chart.
    answer: (_, read) =>
      read === "candles" && ++candles <= 2
        ? Promise.resolve({ items: [], next_cursor: null })
        : undefined,
  });
  assert.deepEqual(candleReads(load.own()).map(String), candleReads(load.sent()).map(String));
  // Its market's overview too, still in place of its 24H stats.
  assert.deepEqual(readsOf(load.own(), [B]), [[1, 0]]);
  assert.deepEqual(await chartOf(load.lists!), {
    verticals: [1],
    bars: 96,
    from: Date.UTC(2027, 1, 9, 4, 45),
    to: Date.UTC(2027, 1, 10, 4, 30),
    last: Date.UTC(2027, 1, 10, 4, 30),
  });
});

test("a started chart read that fails with no answer is asked for again by the app at once, and the chart draws (VER-132)", async (t: TestContext) => {
  const NOW = Date.UTC(2027, 1, 12, 4, 32, 30);
  let candles = 0;
  const load = await tradeLoad(t, NOW, "XAI", {
    // The starter's two chart reads: the connection drops.
    answer: (_, read) =>
      read === "candles" && ++candles <= 2
        ? Promise.reject(new TypeError("Failed to fetch"))
        : undefined,
  });
  // No timer has run.
  assert.deepEqual(candleReads(load.own()).map(String), candleReads(load.sent()).map(String));
  assert.deepEqual(await chartOf(load.lists!), {
    verticals: [1],
    bars: 96,
    from: Date.UTC(2027, 1, 11, 4, 45),
    to: Date.UTC(2027, 1, 12, 4, 30),
    last: Date.UTC(2027, 1, 12, 4, 30),
  });
});

test("a started chart read the gate refuses is asked for again by the app a moment later, as its own refused read is, and the chart draws (VER-132)", async (t: TestContext) => {
  const NOW = Date.UTC(2027, 1, 14, 4, 32, 30);
  let candles = 0;
  const load = await tradeLoad(t, NOW, "XAI", {
    answer: (_, read) => (read === "candles" && ++candles <= 2 ? gateFull() : undefined),
  });
  // The refusals are the app's to handle: it waits before it asks again.
  assert.equal(candleReads(load.own()).length, 0);
  await wait(t, 1_000);
  // Each window again, in whichever order their waits ended.
  assert.deepEqual(
    candleReads(load.own()).map(String).sort(),
    candleReads(load.sent()).map(String).sort(),
  );
  assert.deepEqual(await chartOf(load.lists!), {
    verticals: [1],
    bars: 96,
    from: Date.UTC(2027, 1, 13, 4, 45),
    to: Date.UTC(2027, 1, 14, 4, 30),
    last: Date.UTC(2027, 1, 14, 4, 30),
  });
});

test("a trade page opened in a background tab: its starter sends no chart read, and once the tab is shown the app reads the chart itself (VER-132)", async (t: TestContext) => {
  const NOW = Date.UTC(2027, 1, 16, 4, 32, 30);
  const tab = browserTab(t);
  tab.hide();
  const load = await tradeLoad(t, NOW, "XAI");
  // The starter still sent the page's market's overview in place of its stats.
  assert.equal(load.sent().length, 12);
  assert.deepEqual(readsOf(load.sent(), [A, B]), [
    [0, 1],
    [1, 0],
  ]);
  assert.equal(candleReads(load.asked).length, 0);
  tab.show();
  await settle();
  assert.equal(candleReads(load.own()).length, 2);
  assert.deepEqual((await chartOf(load.lists!)).verticals, [1]);
});

test("a read the starter sent is never drawn for another vertical: the same place in another market, and its own market's other verticals, each draw from the app's own reads; its own vertical then draws it (VER-132)", async (t: TestContext) => {
  const NOW = Date.UTC(2027, 1, 18, 4, 32, 30);
  // The starter's two chart reads, for XAI, the second vertical of SpaceX's market, are answered
  // with marked candles. The visitor goes on before XAI's chart has asked.
  let candles = 0;
  const load = await tradeLoad(t, NOW, "XAI", {
    chart: false,
    answer: (_, read, url) => (read === "candles" && ++candles <= 2 ? marked(url, NOW) : undefined),
  });
  assert.equal(candleReads(load.sent()).length, 2);
  // Alphabet's second vertical, then SpaceX's first and third.
  let own = 0;
  for (const [id, market, vertical] of [
    ["CLD", A, 1],
    ["STAR", B, 0],
    ["LNCH", B, 2],
  ] as const) {
    const [list] = await load.open(id)!.lists;
    assert.deepEqual(
      candleReads(load.own())
        .slice(own)
        .map((url) => [url.pathname.split("/")[3], url.searchParams.get("vertical")]),
      [
        [market, String(vertical)],
        [market, String(vertical)],
      ],
      id,
    );
    own += 2;
    assert.equal(isMarked(list!).includes(true), false, id);
    assert.deepEqual(verticalsOf(list!), [vertical], id);
  }
  // Back on XAI inside the minute: its chart takes the starter's two reads over, and draws them.
  const [list] = await load.open("XAI")!.lists;
  assert.equal(candleReads(load.own()).length, own);
  assert.equal(isMarked(list!).includes(false), false);
});

test("an overview the gate refuses is asked again a second later, and its stats and charts then show; refused three times, the next tick reads it again in place of the stats (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 24, 4, 30);
  const refuse = new Map([
    [A, 1],
    [B, 3],
  ]);
  const { market, asked } = await discoverLoad(t, NOW, (id, read) => {
    const left = refuse.get(id) ?? 0;
    if (read !== "overview" || !left) return;
    refuse.set(id, left - 1);
    return gateFull();
  });
  const drawn = () => {
    const { rows, paths, slides } = discoverDraws(market);
    return [
      rows.filter((row) => row.split === A && row.id in paths).length,
      slides.find((each) => each.split === A)?.columns?.length,
    ];
  };
  // Both refused: their rows show prices, with no 24H change or volume, and no charts yet.
  assert.deepEqual(volumesOf(market, A), [null, null, null, null]);
  assert.deepEqual(volumesOf(market, B), [null, null, null]);
  assert.deepEqual(drawn(), [0, undefined]);
  // A's trade page, entered while the retry waits, asks for nothing more.
  market.readOverviews!([A]);
  await settle();
  assert.deepEqual(readsOf(asked, [A]), [[1, 0]]);

  // A is asked again a second or so later: its figures show, and its sparklines and cover draw.
  await wait(t, 2_000);
  assert.deepEqual(readsOf(asked, [A]), [[2, 0]]);
  assert.deepEqual(volumesOf(market, A), [0, 1_000_000, 2_000_000, 3_000_000]);
  assert.deepEqual(drawn(), [4, 96]);

  // B is refused three times in a row: no fourth read till the next tick, which reads its overview
  // again, not its stats.
  await wait(t, 27_999);
  assert.deepEqual(readsOf(asked, [B]), [[3, 0]]);
  await wait(t, 1);
  assert.deepEqual(readsOf(asked, [B]), [[4, 0]]);
  assert.deepEqual(volumesOf(market, B), [0, 1_000_000, 2_000_000]);
});

test("an overview read that answers 404 sends its market back to today's reads until the page loads again: its stats at once and on every tick, and its sparklines and cover from candles (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 25, 4, 32, 30);
  const { market, ids, asked } = await discoverLoad(t, NOW, (id, read) =>
    id === A && read === "overview" ? notFound() : undefined,
  );
  // A's stats were read at once, and fill its row in.
  assert.deepEqual(readsOf(asked, ids), [
    [1, 1],
    [1, 0],
    [1, 0],
    [1, 0],
  ]);
  assert.deepEqual(volumesOf(market, A), [0, 1_000_000, 2_000_000, 3_000_000]);
  // A has no overview to give: its rows' sparklines and its cover slide read candles, as before.
  // The other markets draw from theirs.
  const { rows, paths, read, slides } = discoverDraws(market);
  assert.deepEqual(
    read,
    rows.filter((row) => row.split === A),
  );
  assert.equal(Object.keys(paths).length, 9);
  assert.deepEqual(
    slides.map((each) => [each.split === A, each.columns?.length]),
    slides.map((each) => (each.split === A ? [true, undefined] : [false, 96])),
  );
  await sparkPaths(read, market.getSnapshot().at, (query, each) => market.candles(query, each));
  assert.equal(gatedReads(asked).sparklines, 4);
  // Ten minutes on, A has read its stats on every tick and its overview never again; the others
  // their overview every five minutes.
  await wait(t, 600_000);
  assert.deepEqual(readsOf(asked, ids), [
    [1, 21],
    [3, 18],
    [3, 18],
    [3, 18],
  ]);
});

test("an overview read that fails another way keeps what is shown and stays due: the next tick reads it again, in place of the stats (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 26, 4, 30);
  const state = { failing: false };
  const { market, asked } = await discoverLoad(t, NOW, (id, read) => {
    if (!state.failing || id !== A || read !== "overview") return;
    const error = { code: "bad_request", message: "no", retryable: false, details: null };
    return Response.json({ success: false, error }, { status: 400 });
  });
  const first = market.getSnapshot().overviews?.[A];
  const row = () => market.getSnapshot().splits.find((split) => split.id === A);
  const shown = row();
  assert.ok(first);
  // Five minutes on, A's overview read fails: its row and its charts stay as they were.
  state.failing = true;
  await wait(t, 300_000);
  assert.equal(market.getSnapshot().overviews?.[A], first);
  assert.deepEqual(row(), shown);
  assert.deepEqual(readsOf(asked, [A]), [[2, 9]]);
  // The next tick reads it again, in place of the stats, and it lands.
  state.failing = false;
  await wait(t, 30_000);
  assert.deepEqual(readsOf(asked, [A]), [[3, 9]]);
  assert.notEqual(market.getSnapshot().overviews?.[A], first);
});

test("an overview read still out at the next tick is not sent again: that tick reads the stats, and the overview lands without replacing them (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 31, 4, 30);
  const slow = held();
  let overviews = 0;
  const { market, asked } = await discoverLoad(t, NOW, (id, read) => {
    if (id !== A) return;
    // A's overview at five minutes is slow. The next tick's stats have another APY.
    if (read === "overview" && ++overviews === 2) return slow.opened;
    if (read === "stats-24h" && Date.now() - NOW >= 330_000)
      return Promise.resolve({ fee_apy_pct: "13.000000" });
  });
  const apy = () => market.getSnapshot().splits.find((split) => split.id === A)!.fee_apy_pct;
  const first = market.getSnapshot().overviews?.[A];
  await wait(t, 330_000);
  assert.deepEqual(readsOf(asked, [A]), [[2, 10]]);
  assert.equal(apy(), "13.000000");
  slow.open();
  await settle();
  // The overview draws, and the row keeps the later tick's stats.
  assert.notEqual(market.getSnapshot().overviews?.[A], first);
  assert.equal(apy(), "13.000000");
});

test("a hidden tab reads no overview or stats; shown again after five minutes it polls once, and that poll reads every overview in place of its stats (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 27, 4, 30);
  const tab = browserTab(t);
  const { ids, asked } = await discoverLoad(t, NOW);
  const each = (reads: number[]) => ids.map(() => reads);
  assert.deepEqual(readsOf(asked, ids), each([1, 0]));
  await wait(t, 10_000);
  tab.hide();
  await wait(t, 600_000);
  assert.deepEqual(readsOf(asked, ids), each([1, 0]));
  // Shown: one poll, which reads each market's overview, ten minutes old, and no stats.
  tab.show();
  await settle();
  assert.deepEqual(readsOf(asked, ids), each([2, 0]));
  // The next poll comes the usual 30 s later, and reads the stats.
  await wait(t, 29_999);
  assert.deepEqual(readsOf(asked, ids), each([2, 0]));
  await wait(t, 1);
  assert.deepEqual(readsOf(asked, ids), each([2, 1]));
});

test("a trade page opened in a background tab reads its market's overview as the tab is shown, not at the next poll (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 28, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const tab = browserTab(t);
  tab.hide();
  const { market, ids, asked } = receiptApi(t, NOW, () => undefined);
  runStarter(t, ids);
  market.subscribe(() => {});
  await settle();
  market.readOverviews!([ids[1]!]);
  await settle();
  // Its first poll read every market's stats; the page's overview waits for the tab.
  const before = [
    [0, 1],
    [0, 1],
    [0, 1],
    [0, 1],
  ];
  assert.deepEqual(readsOf(asked, ids), before);
  await wait(t, 10_000);
  assert.deepEqual(readsOf(asked, ids), before);
  tab.show();
  await settle();
  assert.deepEqual(readsOf(asked, ids), [
    [0, 1],
    [1, 1],
    [0, 1],
    [0, 1],
  ]);
});

test("a Discover page whose starter's reads are too old to take over reads each overview itself, still in place of the 24H stats (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 29, 4, 30);
  // The page's HTML was read five minutes ago; then the tab slept until now.
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW - 5 * MIN });
  const { market, ids, asked } = receiptApi(t, NOW, () => undefined);
  runStarter(t, ids, true);
  t.mock.timers.setTime(NOW);
  market.subscribe(() => {});
  market.readOverviews!("all");
  await settle();
  assert.deepEqual(
    readsOf(asked, ids),
    ids.map(() => [2, 0]),
  );
});

test("Earn, Launch and Portfolio read no overview: their starter sends the 24H stats, and with no screen naming a market every tick reads those; once Discover leaves, its markets' overviews are read no more (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2026, 11, 30, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const { market, ids, asked } = receiptApi(t, NOW, () => undefined);
  runStarter(t, ids);
  assert.deepEqual(
    readsOf(asked, ids),
    ids.map(() => [0, 1]),
  );
  market.subscribe(() => {});
  await settle();
  await wait(t, 600_000);
  assert.deepEqual(
    readsOf(asked, ids),
    ids.map(() => [0, 21]),
  );
  // A visit to Discover reads each market's overview at once. Once it leaves, every tick reads the
  // stats alone.
  const leave = market.readOverviews!("all");
  await settle();
  assert.deepEqual(
    readsOf(asked, ids),
    ids.map(() => [1, 21]),
  );
  leave();
  await wait(t, 600_000);
  assert.deepEqual(
    readsOf(asked, ids),
    ids.map(() => [1, 41]),
  );
});

test("an overview the gate refuses is asked again as the 24H stats once no screen names its market: Discover left for Earn while the retry waited (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2027, 0, 1, 4, 30);
  let refuse = true;
  const { market, asked, leave } = await discoverLoad(t, NOW, (id, read) => {
    if (id !== A || Date.now() - NOW < 300_000) return;
    // Five minutes on, A's overview is refused once, and its stats have another APY.
    if (read === "stats-24h") return Promise.resolve({ fee_apy_pct: "13.000000" });
    if (read === "overview" && refuse) {
      refuse = false;
      return gateFull();
    }
  });
  const apy = () => market.getSnapshot().splits.find((split) => split.id === A)!.fee_apy_pct;
  await wait(t, 300_000);
  assert.deepEqual(readsOf(asked, [A]), [[2, 9]]);
  // Discover leaves before the retry: it reads A's stats, not its overview, and they fill its row in.
  leave();
  await wait(t, 3_000);
  assert.deepEqual(readsOf(asked, [A]), [[2, 10]]);
  assert.equal(apy(), "13.000000");
});

test("a trade page entered while its market's refused 24H stats wait to be asked again reads its overview in their place: the stats are not asked again (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2027, 0, 2, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  let refuse = true;
  const { market, ids, asked } = receiptApi(t, NOW, (id, read) => {
    // The page's market's first stats read is refused.
    if (id !== B || read !== "stats-24h" || !refuse) return;
    refuse = false;
    return gateFull();
  });
  asStocks(t, ids);
  market.subscribe(() => {});
  await settle();
  market.readOverviews!([B]);
  await settle();
  // The page's overview carries that tick's stats: two gated reads for its market, not three.
  await wait(t, 3_000);
  assert.deepEqual(readsOf(asked, ids), [
    [0, 1],
    [1, 1],
    [0, 1],
    [0, 1],
  ]);
  assert.deepEqual(volumesOf(market, B), [0, 1_000_000, 2_000_000]);
});

test("on a trade page whose market's overview answers 404, a refused 24H stats read that the 404 sent is asked again, and the one refused before the overview is not (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2027, 0, 3, 4, 30);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  let refuse = 2;
  const { market, ids, asked } = receiptApi(t, NOW, (id, read) => {
    if (id !== B) return;
    if (read === "overview") return notFound();
    // The page's market's first two stats reads are refused.
    if (read === "stats-24h" && refuse-- > 0) return gateFull();
  });
  asStocks(t, ids);
  market.subscribe(() => {});
  await settle();
  market.readOverviews!([B]);
  await settle();
  // The first poll's stats were refused, the page's overview answered 404, and the stats read it
  // sent was refused too.
  assert.deepEqual(readsOf(asked, [B]), [[1, 2]]);
  // That last read is asked again a second or so later, and fills the row in. The first is not.
  await wait(t, 3_000);
  assert.deepEqual(readsOf(asked, [B]), [[1, 3]]);
  assert.deepEqual(volumesOf(market, B), [0, 1_000_000, 2_000_000]);
});

test("an overview comes due five minutes on by the clock the timers keep, even if the computer's clock is set back meanwhile (VER-119)", async (t: TestContext) => {
  const NOW = Date.UTC(2027, 0, 4, 4, 30);
  // As in a browser, setting the computer's clock moves `Date.now` alone: the timers and
  // `performance.now` keep going.
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const clock = { wall: NOW, since: 0 };
  t.mock.method(Date, "now", () => clock.wall);
  t.mock.method(performance, "now", () => clock.since);
  const run = async (ms: number) => {
    for (let gone = 0; gone < ms; gone += 1_000) {
      const step = Math.min(1_000, ms - gone);
      clock.wall += step;
      clock.since += step;
      t.mock.timers.tick(step);
      await settle();
    }
  };
  const { market, ids, asked } = receiptApi(t, NOW, () => undefined);
  asStocks(t, ids);
  runStarter(t, ids, true);
  market.subscribe(() => {});
  market.readOverviews!("all");
  await settle();
  await run(200_000);
  // The computer's clock is set back two seconds.
  clock.wall -= 2_000;
  await run(99_999);
  assert.deepEqual(
    readsOf(asked, ids),
    ids.map(() => [1, 9]),
  );
  // Five minutes after the page loaded, each overview is read again, in place of the stats.
  await run(1);
  assert.deepEqual(
    readsOf(asked, ids),
    ids.map(() => [2, 9]),
  );
});

test("the 24H open advances between :20 and :50 polls with no read", async (t) => {
  const minute = Date.UTC(2027, 0, 5, 4, 30);
  const now = minute + 20_000;
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
  const candle = (bucket: number, close: string) => ({
    bucket,
    open: close,
    high: close,
    low: close,
    close,
    is_final: true,
  });
  const { market, asked, socket } = receiptApi(
    t,
    now,
    (id, read) => {
      if (id === A && read === "open") {
        return Promise.resolve({
          items: [candle(minute - DAY - MIN, "380"), candle(minute - DAY, "400")],
        });
      }
    },
    [],
    () => true,
  );
  market.subscribe(() => {});
  await settle();

  const vertical = () => market.getSnapshot().splits[0]!.verticals[0]!;
  assert.equal(vertical().open_24h_backing, "0.200000000");
  assert.equal(vertical().change_24h_pct, "31.578947");
  await wait(t, 30_000);
  const reads = asked.length;
  const chartAt = market.getSnapshot().at;
  await wait(t, 11_000);
  assert.equal(asked.length, reads);
  assert.equal(market.getSnapshot().at, chartAt);
  assert.equal(vertical().open_24h_backing, "0.250000000");
  assert.equal(vertical().change_24h_pct, "0.000000");

  socket.open(Date.now());
  socket.price(A, "0.375000");
  await wait(t, 300);
  assert.equal(asked.length, reads);
  assert.equal(vertical().open_24h_backing, "0.250000000");
  assert.equal(vertical().change_24h_pct, "50.000000");
});

test("Discover uses four overviews for its 24H stats over five minutes", async (t) => {
  const now = Date.UTC(2027, 0, 5, 4, 30, 20);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
  const { market, ids, asked } = receiptApi(
    t,
    now,
    () => undefined,
    [],
    () => true,
  );
  runStarter(t, ids, true);
  market.subscribe(() => {});
  market.readOverviews!("all");
  await settle();
  const before = asked.length;
  await wait(t, 300_000);
  assert.deepEqual(
    readsOf(asked.slice(before), ids),
    ids.map(() => [1, 0]),
  );
});

for (const screen of ["Trade", "Earn", "Portfolio"] as const) {
  test(`${screen} uses eight reads per five minutes with its market in focus`, async (t) => {
    const now = Date.UTC(2027, 0, 5, 4, 30, 20);
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
    const { market, ids, asked } = receiptApi(
      t,
      now,
      () => undefined,
      [],
      () => true,
    );
    market.subscribe(() => {});
    const leave = screen === "Trade" ? market.readOverviews!([B]) : undefined;
    await settle();
    const ordinary = ids.map((id) => (id === B && leave ? [1, 4] : [0, 1]));

    const before = asked.length;
    await wait(t, 300_000);
    assert.deepEqual(readsOf(asked.slice(before), ids), ordinary);

    const close = market.readStakeStats!(B);
    await settle();
    const whileOpen = asked.length;
    await wait(t, 300_000);
    assert.deepEqual(
      readsOf(asked.slice(whileOpen), ids),
      ids.map((id) => (id === B ? (leave ? [1, 4] : [0, 5]) : [0, 1])),
    );
    close();
    leave?.();
    const after = asked.length;
    await wait(t, 300_000);
    assert.deepEqual(
      readsOf(asked.slice(after), ids),
      ids.map(() => [0, 1]),
    );
  });
}

test("Stake focus reads stale stats at once and reads again two ticks later, even if they fire early", async (t) => {
  const now = Date.UTC(2027, 0, 5, 4, 30, 20);
  t.mock.method(performance, "now", () => (Date.now() - now) * 0.999);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
  const { market, asked } = receiptApi(
    t,
    now,
    () => undefined,
    [],
    () => true,
  );
  market.subscribe(() => {});
  await settle();
  await wait(t, 95_000);
  const count = () => readsOf(asked, [B])[0]![1];
  assert.equal(count(), 1);
  const close = market.readStakeStats!(B);
  await settle();
  assert.equal(count(), 2);
  await wait(t, 54_999);
  assert.equal(count(), 2);
  await wait(t, 1);
  assert.equal(count(), 3);
  close();
  await wait(t, 120_000);
  assert.equal(count(), 3);
});

test("a hello rearms the minute timer and a late timer uses the current server minute", async (t) => {
  const edge = Date.UTC(2027, 0, 5, 4, 30);
  const now = edge + 20_000;
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
  const { market, asked, socket } = receiptApi(
    t,
    now,
    () => undefined,
    [],
    () => true,
  );
  market.subscribe(() => {});
  await settle();
  const open = () => market.getSnapshot().splits[0]!.verticals[0]!.open_24h_backing;
  assert.equal(open(), "0.200000000");

  socket.open(edge + 59_000, false);
  await settle();
  const reads = asked.length;
  await wait(t, 999);
  assert.equal(open(), "0.200000000");
  await wait(t, 1);
  assert.equal(open(), "0.250000000");
  assert.equal(asked.length, reads);

  t.mock.timers.setTime(now + 70_000);
  t.mock.timers.tick(0);
  await settle();
  assert.equal(open(), "0.125000000");
});

test("after an API rollback only the market without opens returns to 30-second stats polls", async (t) => {
  const now = Date.UTC(2027, 0, 5, 4, 30, 20);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
  let rolledBack = false;
  const { market, asked, ids } = receiptApi(
    t,
    now,
    () => undefined,
    [],
    (id) => id !== A || !rolledBack,
  );
  market.subscribe(() => {});
  await settle();
  const vertical = () => market.getSnapshot().splits[0]!.verticals[0]!;
  assert.equal(vertical().open_24h_backing, "0.200000000");

  rolledBack = true;
  await wait(t, 300_000);
  assert.equal(vertical().open_24h_backing, undefined);
  assert.equal(vertical().change_24h_pct, "15.789474");
  const before = asked.length;
  await wait(t, 90_000);
  assert.deepEqual(readsOf(asked.slice(before), ids), [
    [0, 3],
    [0, 0],
    [0, 0],
    [0, 0],
  ]);
  assert.equal(vertical().change_24h_pct, "15.789474");
});

test("40 minutes of refusals retry at each poll and hold the last open past minute 15", async (t) => {
  const now = Date.UTC(2027, 0, 5, 4, 30, 20);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
  let refuse = true;
  const polled = new Set<number>();
  const { market } = receiptApi(
    t,
    now,
    (id, read) => {
      if (id !== A || read !== "stats-24h" || Date.now() < now + 300_000 || !refuse) return;
      polled.add(Date.now() - now);
      return gateFull();
    },
    [],
    () => true,
  );
  market.subscribe(() => {});
  await settle();
  const open = () => market.getSnapshot().splits[0]!.verticals[0]!.open_24h_backing;
  await wait(t, 14 * 60_000);
  assert.equal(open(), "0.125000000");
  await wait(t, 60_000);
  assert.equal(open(), "0.100000000");
  await wait(t, 30 * 60_000);
  assert.equal(open(), "0.100000000");
  for (let tick = 10; tick <= 90; tick++) assert.ok(polled.has(tick * 30_000));

  refuse = false;
  await wait(t, 30_000);
  assert.equal(open(), "0.200000000");
});

test("a hidden tab pauses focus reads and resumes due stats when shown", async (t) => {
  const now = Date.UTC(2027, 0, 5, 4, 30, 20);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
  const tab = browserTab(t);
  const { market, asked, ids } = receiptApi(
    t,
    now,
    () => undefined,
    [],
    () => true,
  );
  market.subscribe(() => {});
  await settle();
  market.readStakeStats!(B);
  await wait(t, 40_000);
  tab.hide();
  const before = asked.length;
  await wait(t, 180_000);
  assert.equal(asked.length, before);
  tab.show();
  await settle();
  assert.deepEqual(readsOf(asked.slice(before), ids), [
    [0, 0],
    [0, 1],
    [0, 0],
    [0, 0],
  ]);
  const resumed = asked.length;
  await wait(t, 30_000);
  assert.deepEqual(
    readsOf(asked.slice(resumed), ids),
    ids.map(() => [0, 0]),
  );
  await wait(t, 30_000);
  assert.deepEqual(readsOf(asked.slice(resumed), ids), [
    [0, 0],
    [0, 1],
    [0, 0],
    [0, 0],
  ]);
});

test("stats just past the minute edge correct a lagging hello and rearm the minute timer", async (t) => {
  const edge = Date.UTC(2027, 0, 5, 4, 30);
  const now = edge + 20_000;
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
  const { market, asked, socket } = receiptApi(
    t,
    now,
    () => undefined,
    [],
    () => true,
  );
  market.subscribe(() => {});
  await settle();
  const close = market.readStakeStats!(B);
  // At the second tick, the stats server has passed the edge but the hello is still 500 ms behind.
  socket.open(edge - 500, false);
  const open = () => market.getSnapshot().splits[0]!.verticals[0]!.open_24h_backing;
  await wait(t, 59_999);
  assert.equal(open(), "0.200000000");
  await wait(t, 1);
  assert.equal(open(), "0.250000000");

  close();
  await wait(t, 59_999);
  const reads = asked.length;
  assert.equal(open(), "0.250000000");
  await wait(t, 1);
  assert.equal(open(), "0.125000000");
  assert.equal(asked.length - reads, 8); // Only the four details and four USD reads at this tick.
});
