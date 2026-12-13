// Run with: node --test apps/web/src/mvp/view.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { createSampleMarket } from "./data/sample.ts";
import {
  apy,
  balanceBars,
  balanceLegs,
  chartBars,
  chartLists,
  coverLists,
  coverStocks,
  discoverDrawn,
  discoverList,
  earnRows,
  estimate,
  heldSets,
  liveBars,
  money,
  movers,
  moveText,
  overviewSparks,
  pageVertical,
  type Period,
  PERIODS,
  qty,
  periodQuery,
  portfolioView,
  positionView,
  search,
  SLOW_MS,
  sellAllForm,
  sellAllRequest,
  shareColumns,
  shareLegend,
  splitStocks,
  sparkCloses,
  sparkPath,
  sparkPaths,
  sparksFor,
  stakeForm,
  stakeRequest,
  tapeRows,
  testUsdStop,
  amountText,
  ticketForm,
  ticketRequest,
  topYield,
  tradePage,
  tradeView,
  type VerticalRow,
  verticalRows,
} from "./view.ts";
import {
  type BackingQuote,
  type CandleQuery,
  type Gate,
  type Overview,
  type Position,
  type Snapshot,
  type SplitSummary,
  TEST_USD,
  USDC_MINT,
} from "./data/types.ts";

const T = Date.UTC(2026, 10, 9, 12);
const snapshot = createSampleMarket(() => T).getSnapshot();
const rows = verticalRows(snapshot.splits);
const ordered = (list: number[], dir: "asc" | "desc") =>
  list.every(
    (value, i) => i === 0 || (dir === "desc" ? list[i - 1]! >= value : list[i - 1]! <= value),
  );

test("Discover lists all 41 verticals, biggest 24H move first, up or down", () => {
  const list = discoverList(rows, { filter: "all", sort: "move", dir: "desc" });
  assert.equal(list.length, 41);
  assert.ok(
    ordered(
      list.map((row) => Math.abs(row.change)),
      "desc",
    ),
  );
});

test("Top Gainers and Top Losers hold only verticals that moved their way, biggest first", () => {
  const up = movers(rows, 1);
  const down = movers(rows, -1);
  assert.ok(up.length > 0 && up.length <= 4);
  assert.ok(down.length > 0 && down.length <= 4);
  assert.ok(up.every((row) => row.change > 0));
  assert.ok(down.every((row) => row.change < 0));
  assert.ok(
    ordered(
      up.map((row) => row.change),
      "desc",
    ),
  );
  assert.ok(
    ordered(
      down.map((row) => row.change),
      "asc",
    ),
  );
  // The top gainer is the biggest rise on the whole board.
  assert.equal(up[0]!.change, Math.max(...rows.map((row) => row.change)));
});

test("a mover reads as the price change, then the percent", () => {
  const row = { ...rows[0]!, price: 1.1, change: 10, unit: undefined };
  assert.equal(moveText(row), "+$0.1000 (10.0%)");
  assert.equal(moveText({ ...row, change: -20 }), "-$0.2750 (20.0%)");
});

test("the cover shows each stock once, led by its best vertical", () => {
  const cover = coverStocks(rows);
  assert.equal(new Set(cover.map((row) => row.split)).size, cover.length);
  assert.ok(
    ordered(
      cover.map((row) => row.change),
      "desc",
    ),
  );
  for (const top of cover)
    for (const row of rows) if (row.split === top.split) assert.ok(row.change <= top.change);
  assert.equal(coverStocks(rows, 1).length, 1);
});

test("the Space filter keeps SpaceX's three verticals", () => {
  const list = discoverList(rows, { filter: "space", sort: "move", dir: "desc" });
  assert.deepEqual(list.map((row) => row.label).sort(), ["LAUNCH", "STARLINK", "XAI"]);
});

test("24H and Vol 24H sort either way", () => {
  const change = (dir: "asc" | "desc") =>
    discoverList(rows, { filter: "all", sort: "change", dir }).map((row) => row.change);
  assert.ok(ordered(change("desc"), "desc"));
  assert.ok(ordered(change("asc"), "asc"));
  const volume = discoverList(rows, { filter: "all", sort: "vol", dir: "desc" });
  assert.ok(
    ordered(
      volume.map((row) => row.volume),
      "desc",
    ),
  );
  // SpaceX trades the most and Starlink is most of SpaceX.
  assert.equal(volume[0]!.label, "STARLINK");
});

test("the tape names each trade's vertical and how long ago it traded", () => {
  const trade = snapshot.trades[0]!;
  const aged = (ms: number) => ({ ...trade, block_time: T - ms });
  const tape = tapeRows([aged(0), aged(6000), aged(125_000)], rows, T);
  assert.deepEqual(
    tape.map((row) => row.ago),
    ["now", "6s", "2m"],
  );
  const vertical = rows.find((row) => row.split === trade.split && row.index === trade.vertical)!;
  assert.equal(tape[0]!.label, vertical.label);
  assert.equal(tape[0]!.side, trade.side === "buy" ? "Buy" : "Sell");
  assert.match(tape[0]!.amountText, /^\$[\d,]+\.\d\d$/);
});

test("search finds a vertical by its company, product or ticker", () => {
  const labels = (query: string) => search(rows, query).map((row) => row.label);
  assert.deepEqual(labels("rocket"), ["LAUNCH"]);
  assert.deepEqual(labels("  YouTube "), ["YOUTUBE", "OTHER"]);
  assert.deepEqual(labels("zzz"), []);
});

test("a sparkline spans its 64 by 24 box, the high at the top", () => {
  assert.equal(sparkPath([1, 2, 3]), "M0.0 22.0L32.0 12.0L64.0 2.0");
  assert.equal(sparkPath([5, 5]), "M0.0 2.0L64.0 2.0");
  assert.equal(sparkPath([5]), "M0.0 2.0L64.0 2.0");
});

test("a screen's sparklines each ask for a gap-free day of hourly USD candles, two rows at a time", async () => {
  const at = Date.UTC(2026, 10, 13, 4, 30);
  const asked: CandleQuery[] = [];
  let open = 0;
  let most = 0;
  const paths = await sparkPaths(rows, at, (query, each) =>
    each(async () => {
      asked.push(query);
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 2));
      open--;
      return [candle(at - HOUR, 0.4, 0.4, 0.4, 0.4)];
    }),
  );
  // One flat hour each: every row draws.
  assert.deepEqual(paths, Object.fromEntries(rows.map((row) => [row.id, "M0.0 2.0L64.0 2.0"])));
  const day = {
    interval: "1h",
    from: Date.UTC(2026, 10, 12, 4, 30),
    to: at,
    usd: true,
    fill: true,
  };
  assert.deepEqual(
    asked,
    rows.map((row) => ({ split: row.split, vertical: row.index, ...day })),
  );
  assert.equal(most, 2);
});

test("a sparkline that fails leaves its own row blank; the others draw as each lands", async () => {
  const at = Date.UTC(2026, 10, 13, 4, 30);
  const [slow, broken, ...rest] = rows.slice(0, 6);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const drawn: string[] = [];
  const paths = sparkPaths(
    [slow!, broken!, ...rest],
    at,
    async (query) => {
      if (query.split === broken!.split && query.vertical === broken!.index)
        throw new Error("upstream_unavailable");
      if (query.split === slow!.split && query.vertical === slow!.index) await held;
      return [candle(at - HOUR, 0.4, 0.4, 0.4, 0.4)];
    },
    (id) => drawn.push(id),
  );
  // The slow row holds no other: the rest draw while it is out.
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    drawn,
    rest.map((row) => row.id),
  );
  release();
  assert.deepEqual(Object.keys(await paths).sort(), [slow!, ...rest].map((row) => row.id).sort());
});

test("sparklines asked for by overlapping screens and arrivals share two reads at once", async () => {
  const at = Date.UTC(2026, 10, 13, 4, 30);
  let open = 0;
  let most = 0;
  const asked: string[] = [];
  // Each request goes through the gate sparkPaths hands over, as the market's candles do.
  const candles = (query: CandleQuery, each: Gate) =>
    each(async () => {
      asked.push(`${query.split}/${query.vertical}`);
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 2));
      open--;
      if (query.vertical === rows[1]!.index && query.split === rows[1]!.split)
        throw new Error("upstream_unavailable");
      return [candle(at - HOUR, 0.4, 0.4, 0.4, 0.4)];
    });
  // Markets arriving one after another, and a second screen asking while the first still reads.
  const first = sparkPaths(rows.slice(0, 4), at, candles);
  await new Promise((resolve) => setTimeout(resolve, 1));
  const later = [rows.slice(4, 7), rows.slice(7, 10), rows.slice(10, 14)].map((each) =>
    sparkPaths(each, at, candles),
  );
  const [paths, ...rest] = await Promise.all([first, ...later]);
  assert.equal(most, 2);
  assert.equal(asked.length, 14);
  // The failed row alone is left out.
  assert.deepEqual(
    Object.keys(paths!),
    rows.slice(0, 4).flatMap((row, i) => (i === 1 ? [] : [row.id])),
  );
  assert.equal(rest.map((each) => Object.keys(each).length).join(), "3,3,4");
});

test("a chart's reads share the sparklines' two at once, and go ahead of the sparklines still waiting", async () => {
  const at = Date.UTC(2026, 10, 13, 4, 30);
  let open = 0;
  let most = 0;
  const order: string[] = [];
  const holds: (() => void)[] = [];
  // Each read stays out until the test lets it land.
  const candles = (query: CandleQuery, each: Gate) =>
    each(async () => {
      order.push(`${query.interval} ${query.split.slice(0, 4)}/${query.vertical}`);
      most = Math.max(most, ++open);
      await new Promise<void>((resolve) => holds.push(resolve));
      open--;
      return [candle(at - HOUR, 0.4, 0.4, 0.4, 0.4)];
    });
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  const sparks = sparkPaths(rows.slice(0, 5), at, candles);
  await turn();
  const split = rows[0]!.split;
  const chart = chartLists(split, [0, 1], "1D", at, candles);
  await turn();
  assert.equal(order.length, 2);
  // Each read that lands hands its slot to the chart first.
  let done = false;
  void Promise.all([sparks, chart]).then(() => (done = true));
  while (!done) {
    holds.shift()?.();
    for (let i = 0; i < 5; i++) await turn();
  }
  const key = (row: (typeof rows)[number]) => `1h ${row.split.slice(0, 4)}/${row.index}`;
  assert.deepEqual(order, [
    key(rows[0]!),
    key(rows[1]!),
    `5m ${split.slice(0, 4)}/0`,
    `5m ${split.slice(0, 4)}/1`,
    key(rows[2]!),
    key(rows[3]!),
    key(rows[4]!),
  ]);
  assert.equal(most, 2);
});

test("a request out SLOW_MS hands its slot on and stays out; till it lands, its split's reads wait behind every other split's (VER-124)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const at = Date.UTC(2026, 10, 13, 5, 30);
  const x = rows[0]!.split;
  const [y0, y1] = rows.filter((row) => row.split !== x) as [VerticalRow, VerticalRow];
  const out = new Map<string, () => void>();
  const order: string[] = [];
  let most = 0;
  // Each read stays out until the test answers it.
  const candles = (query: CandleQuery, each: Gate) =>
    each(
      () =>
        new Promise<ReturnType<typeof candle>[]>((resolve) => {
          const kind = query.interval === "1h" ? "line" : "chart";
          const key = `${kind} ${query.split}/${query.vertical}`;
          order.push(key);
          out.set(key, () => resolve([candle(at - HOUR, 1, 1, 1, 1)]));
          most = Math.max(most, out.size);
        }),
    );
  const turn = async () => {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  const answer = async (key: string) => {
    out.get(key)!();
    out.delete(key);
    await turn();
  };
  const line = (row: VerticalRow) => `line ${row.split}/${row.index}`;
  // A chart of four of X's verticals, then the sparklines of two other splits' rows and of X's.
  const chart = chartLists(x, [0, 1, 2, 3], "1D", at, candles);
  const sparks = sparkPaths([y0, y1, rows[0]!], at, candles);
  await turn();
  assert.deepEqual(order, [`chart ${x}/0`, `chart ${x}/1`]);
  // Landing a moment inside SLOW_MS, X/0 hands its slot to X's next chart read, as before.
  t.mock.timers.tick(SLOW_MS - 1);
  await answer(`chart ${x}/0`);
  assert.deepEqual(order.slice(2), [`chart ${x}/2`]);
  // X/1 has been out SLOW_MS: it hands its slot on and stays out. Till it lands, X's reads wait
  // behind the other splits', so a sparkline goes ahead of X's last chart read.
  t.mock.timers.tick(1);
  await turn();
  assert.deepEqual(order.slice(3), [line(y0)]);
  assert.equal(out.size, 3);
  await answer(line(y0));
  assert.deepEqual(order.slice(4), [line(y1)]);
  // X/1 lands. It held no slot, so nothing more goes out, and X's reads are in line as usual: its
  // chart read before its sparkline.
  await answer(`chart ${x}/1`);
  assert.equal(order.length, 5);
  await answer(line(y1));
  await answer(`chart ${x}/2`);
  assert.deepEqual(order.slice(5), [`chart ${x}/3`, line(rows[0]!)]);
  await answer(`chart ${x}/3`);
  await answer(line(rows[0]!));
  assert.equal((await chart).length, 4);
  assert.equal(Object.keys(await sparks).length, 3);
  // Never more than two in the count: three out at most, one of them slow.
  assert.equal(most, 3);
});

test("asked again after one series failed, a chart reads that series alone; the ones that landed are kept", async () => {
  const at = Date.UTC(2026, 10, 14, 4, 30);
  const split = rows[3]!.split;
  const asked: number[] = [];
  let broken = true;
  const candles = async (query: CandleQuery) => {
    asked.push(query.vertical);
    if (query.vertical === 1 && broken) throw new Error("upstream_unavailable");
    return [candle(at - HOUR, query.vertical, query.vertical, query.vertical, query.vertical)];
  };
  await assert.rejects(chartLists(split, [0, 1, 2], "1D", at, candles), /upstream_unavailable/);
  assert.deepEqual(asked, [0, 1, 2]);
  broken = false;
  const lists = await chartLists(split, [0, 1, 2], "1D", at, candles);
  assert.deepEqual(asked, [0, 1, 2, 1]);
  // In the verticals' order, each its own series.
  assert.deepEqual(
    lists.map((list) => list.map((each) => each.usd_close)),
    [["0"], ["1"], ["2"]],
  );
  // The next bar reads every series again: its newest candles (VER-131).
  await chartLists(split, [0, 1, 2], "1D", at + 15 * MIN, candles);
  assert.deepEqual(asked, [0, 1, 2, 1, 0, 1, 2]);
});

test("a chart's reads carry its signal, so a chart that is gone stops asking", async () => {
  const at = Date.UTC(2026, 10, 15, 4, 30);
  const stop = new AbortController();
  const signals: (AbortSignal | undefined)[] = [];
  const candles = async (_query: CandleQuery, _each: Gate, signal?: AbortSignal) => {
    signals.push(signal);
    return [];
  };
  await chartLists(rows[5]!.split, [0, 1], "1W", at, candles, stop.signal);
  assert.deepEqual(signals, [stop.signal, stop.signal]);
});

test("a chart's older read that lands after a newer one never replaces it", async () => {
  const at = Date.UTC(2026, 10, 16, 4, 30);
  const split = rows[6]!.split;
  const later = at + 15 * MIN;
  let landOld!: () => void;
  const oldHeld = new Promise<void>((resolve) => (landOld = resolve));
  const asked: number[] = [];
  const candles = async (query: CandleQuery) => {
    asked.push(query.from);
    if (query.from === periodQuery("1D", at).from) await oldHeld;
    return [candle(query.from, 0, 0, 0, query.from)];
  };
  const old = chartLists(split, [0], "1D", at, candles);
  await new Promise((resolve) => setImmediate(resolve));
  // The bar rolls over and the newer read lands first.
  await chartLists(split, [0], "1D", later, candles);
  landOld();
  await old;
  // Still the newer series: asking at the newer bar reads nothing.
  const lists = await chartLists(split, [0], "1D", later, candles);
  assert.equal(asked.length, 2);
  assert.equal(lists[0]![0]!.usd_close, String(periodQuery("1D", later).from));
});

test("a chart read that lands after its chart is gone is not kept", async () => {
  const at = Date.UTC(2026, 10, 17, 4, 30);
  const split = rows[7]!.split;
  const stop = new AbortController();
  let asked = 0;
  const candles = async () => {
    asked++;
    // The answer was on its way as the chart went.
    stop.abort();
    return [candle(at - HOUR, 1, 1, 1, 1)];
  };
  await assert.rejects(chartLists(split, [0], "1D", at, candles, stop.signal), {
    name: "AbortError",
  });
  await chartLists(split, [0], "1D", at, candles);
  assert.equal(asked, 2);
});

test("a plain series is never handed to a USD chart of the same split, vertical and period", async () => {
  const at = Date.UTC(2026, 10, 18, 4, 30);
  const market = createSampleMarket(() => at);
  const asked: string[] = [];
  const candles = (query: CandleQuery) => {
    asked.push(`${query.vertical} ${query.usd ? "usd" : "plain"}`);
    return market.candles(query);
  };
  const priced = (lists: Awaited<ReturnType<typeof chartLists>>) =>
    lists[0]!.every((each) => each.usd_close !== null);
  // The cover first, then the trade page.
  assert.equal(priced(await chartLists("SPCX", [0], "1D", at, candles, undefined, false)), false);
  assert.equal(priced(await chartLists("SPCX", [0], "1D", at, candles)), true);
  // The trade page first, then the cover.
  assert.equal(priced(await chartLists("SPCX", [1], "1D", at, candles)), true);
  assert.equal(priced(await chartLists("SPCX", [1], "1D", at, candles, undefined, false)), false);
  assert.deepEqual(asked, ["0 plain", "0 usd", "1 usd", "1 plain"]);
  // Each is still kept for its own charts: asked again, nothing is read.
  assert.equal(priced(await chartLists("SPCX", [0], "1D", at, candles, undefined, false)), false);
  assert.equal(priced(await chartLists("SPCX", [1], "1D", at, candles)), true);
  assert.equal(asked.length, 4);
});

// A rollover reads only the newest candles (VER-131).

/** A moment 5 s into one of the period's bars, as a rollover's read is, and the period's sizes. */
function rollover(period: Period) {
  const step = { "1m": MIN, "5m": 5 * MIN, "1h": HOUR, "1d": 24 * HOUR }[PERIODS[period].interval];
  const bar = step * PERIODS[period].size;
  return { step, bar, at: Math.floor(Date.UTC(2026, 11, 1, 4, 30) / bar) * bar + 5_000 };
}

/**
 * A stand-in for the API's gap-free candles, as its OpenAPI states them: every bucket of the window
 * that has started has a candle, and one with no trade repeats the close before it, which may lie
 * before the window. A trade is in a candle only once the API serves it (`served`, when it is
 * final). `now` is the API's clock.
 */
function candleApi(step: number, trades: { at: number; price: number; served?: number }[] = []) {
  const api = {
    now: 0,
    asked: [] as CandleQuery[],
    broken: false,
    read(query: CandleQuery) {
      const items = [];
      const start = Math.floor(query.from / step) * step;
      for (let bucket = start; bucket < query.to && bucket <= api.now; bucket += step) {
        const seen = trades.filter(
          (each) => (each.served ?? each.at) <= api.now && each.at < bucket + step,
        );
        const own = seen.filter((each) => each.at >= bucket).map((each) => each.price);
        const open = seen.filter((each) => each.at < bucket).at(-1)?.price ?? 1;
        items.push({
          ...candle(
            bucket,
            open,
            Math.max(open, ...own),
            Math.min(open, ...own),
            own.at(-1) ?? open,
          ),
          filled: !own.length,
          is_final: bucket + step <= api.now,
        });
      }
      return items;
    },
    candles: async (query: CandleQuery) => {
      api.asked.push(query);
      if (api.broken) throw new Error("upstream_unavailable");
      return api.read(query);
    },
  };
  return api;
}

test("at a rollover a held series is read from its newest candles, back to the ones closed for 10 minutes, not from the period's start", async () => {
  // How many candles before the newest one held a short read starts: 10 minutes of them, one at least.
  const back = { "1H": 10, "1D": 2 } as Partial<Record<Period, number>>;
  for (const period of Object.keys(PERIODS) as Period[]) {
    const { step, bar, at } = rollover(period);
    const api = candleApi(step);
    api.now = at;
    await chartLists("ver131-short", [0], period, at, api.candles);
    api.now = at + bar;
    const [list] = await chartLists("ver131-short", [0], period, at + bar, api.candles);
    const { interval } = PERIODS[period];
    const query = { split: "ver131-short", vertical: 0, interval, usd: true, fill: true };
    // The first read held the candle open at `at`: the one that starts 5 s before it. A bar of 1W,
    // 1M, 1Y and ALL is 2 hours or more, past the hourly safety net: the whole period is read.
    const from =
      period in back ? at - 5_000 - back[period]! * step : periodQuery(period, at + bar).from;
    assert.deepEqual(
      api.asked,
      [
        { ...query, from: periodQuery(period, at).from, to: at },
        { ...query, from, to: at + bar },
      ],
      period,
    );
    // The series still starts at the period's first bar and ends in the bar now open.
    assert.equal(list![0]!.bucket, periodQuery(period, at + bar).from, period);
    assert.equal(list!.at(-1)!.bucket, at + bar - 5_000, period);
  }
});

test("a series joined from short reads is a full read of the same window, candle for candle", async () => {
  for (const period of ["1H", "1D"] as const) {
    const { step, bar, at } = rollover(period);
    const open = at - 5_000;
    const api = candleApi(step, [
      // The last trade before a stretch with none: four candles are filled before the first read.
      { at: open - 5 * step, price: 1.1 },
      // In the candle that had just closed at the first read, and served only after that read.
      { at: open - 2_000, price: 1.2, served: at + 10_000 },
      // In the candle still open at the first read, after that read.
      { at: at + 20_000, price: 1.3 },
      // A stretch with no trades follows: every later candle is filled.
    ]);
    const closes = (list: { bucket: number; usd_close: string | null }[]) =>
      Object.fromEntries(list.map((each) => [(each.bucket - open) / step, each.usd_close]));
    for (let roll = 0; roll <= 3; roll++) {
      api.now = at + roll * bar;
      const [joined] = await chartLists("ver131-join", [0], period, api.now, api.candles);
      const query = { split: "ver131-join", vertical: 0, ...periodQuery(period, api.now) };
      assert.deepEqual(joined, api.read(query), `${period}, rollover ${roll}`);
      // The last few candles up to the one open at the first read, by how many candles they are from it.
      const { [-2]: before, [-1]: closed, [0]: opened } = closes(joined!);
      assert.deepEqual(
        [before, closed, opened],
        roll ? ["1.1", "1.2", "1.3"] : ["1.1", "1.1", "1.1"],
        `${period}, rollover ${roll}`,
      );
    }
    // One full read, then a short one at each rollover.
    assert.deepEqual(
      api.asked.map((query) => query.from === periodQuery(period, query.to).from),
      [true, false, false, false],
      period,
    );
  }
});

test("a trade the API serves 9 minutes late is in the joined series at the next rollover", async () => {
  for (const period of ["1H", "1D"] as const) {
    const { step, bar, at } = rollover(period);
    const open = at - 5_000;
    // In the candle before the one that had just closed at the first read.
    const late = { at: open - step - 2_000, price: 1.2, served: open - step - 2_000 + 9 * MIN };
    const api = candleApi(step, [late]);
    const close = (list: { bucket: number; usd_close: string | null }[]) =>
      list.find((each) => each.bucket === open - 2 * step)!.usd_close;
    let roll = 0;
    for (; at + (roll - 1) * bar < late.served; roll++) {
      api.now = at + roll * bar;
      const [joined] = await chartLists("ver131-late", [0], period, api.now, api.candles);
      const query = { split: "ver131-late", vertical: 0, ...periodQuery(period, api.now) };
      assert.deepEqual(joined, api.read(query), `${period}, rollover ${roll}`);
      assert.equal(
        close(joined!),
        api.now < late.served ? "1" : "1.2",
        `${period}, rollover ${roll}`,
      );
    }
    // The 8th rollover on 1H, the 1st on 1D: every read after the first was a short one.
    assert.equal(roll - 1, period === "1H" ? 8 : 1);
    assert.deepEqual(
      api.asked.map((query) => query.from === periodQuery(period, query.to).from),
      [true, ...Array(roll - 1).fill(false)],
      period,
    );
  }
});

test("the whole period is read on first load, after a tab was hidden for long, and at every 15th bar or once an hour", async () => {
  /** The rollovers, of those from the first load to `last`, that read the whole period. */
  const fulls = async (period: Period, split: string, rolls: number[]) => {
    const { step, bar, at } = rollover(period);
    const api = candleApi(step);
    const full = [];
    for (const roll of rolls) {
      api.now = at + roll * bar;
      api.asked.length = 0;
      const [list] = await chartLists(split, [0], period, api.now, api.candles);
      assert.deepEqual(list, api.read({ ...api.asked[0]!, ...periodQuery(period, api.now) }));
      if (api.asked[0]!.from === periodQuery(period, api.now).from) full.push(roll);
    }
    return full;
  };
  const each = (last: number) => Array.from({ length: last + 1 }, (_, roll) => roll);
  // Left open: 1H reads the whole hour on first load and at every 15th bar, 15 minutes.
  assert.deepEqual(await fulls("1H", "ver131-net", each(31)), [0, 15, 30]);
  // 1D at every 4th bar, an hour. 1W at every bar: its bars are 2 hours.
  assert.deepEqual(await fulls("1D", "ver131-net", each(9)), [0, 4, 8]);
  assert.deepEqual(await fulls("1W", "ver131-net", each(2)), [0, 1, 2]);
  // A tab hidden from the 2nd bar to the 40th, or the 9th: the whole period is read as it is shown.
  assert.deepEqual(await fulls("1H", "ver131-gap", [0, 1, 2, 40, 41]), [0, 40]);
  assert.deepEqual(await fulls("1D", "ver131-gap", [0, 1, 2, 9, 10]), [0, 9]);
});

test("the scheduled read of the whole period repairs a candle that changed after its overlap", async () => {
  const { step, at } = rollover("1H");
  const open = at - 5_000;
  // Served 12 minutes late: by then its candle is 11 or more behind the newest one held.
  const late = { at: open - step - 2_000, price: 1.2, served: open - step - 2_000 + 12 * MIN };
  const api = candleApi(step, [late]);
  const closes = [];
  for (let roll = 0; roll <= 15; roll++) {
    api.now = at + roll * step;
    const [joined] = await chartLists("ver131-repair", [0], "1H", api.now, api.candles);
    closes.push(joined!.find((each) => each.bucket === open - 2 * step)!.usd_close);
    if (roll === 15)
      assert.deepEqual(
        joined,
        api.read({ split: "ver131-repair", vertical: 0, ...periodQuery("1H", api.now) }),
      );
  }
  // Missed by the short reads at the 11th to 14th bars, and right from the 15th bar's read on.
  assert.deepEqual(closes, [...Array(15).fill("1"), "1.2"]);
});

test("a short read never asks for more than 48 candles: a held series that ends too far back is read whole", async () => {
  const { step, bar, at } = rollover("1D");
  const open = at - 5_000;
  for (const [split, behind, candles] of [
    ["ver131-cap-a", 42, 48],
    ["ver131-cap-b", 43, 286],
  ] as const) {
    const api = candleApi(step);
    api.now = at;
    // The first read's answer stops `behind` candles before the one open: the API cut it short.
    const cut = async (query: CandleQuery) =>
      api.read({ ...query, to: open - (behind - 1) * step });
    await chartLists(split, [0], "1D", at, cut);
    api.now = at + bar;
    const [joined] = await chartLists(split, [0], "1D", api.now, api.candles);
    const [asked] = api.asked;
    assert.equal(Math.ceil((asked!.to - asked!.from) / step), candles);
    assert.deepEqual(joined, api.read({ ...asked!, ...periodQuery("1D", api.now) }));
  }
});

test("a series held from a later bar is not joined to: asked for at an earlier bar, the whole period is read", async () => {
  const { step, bar, at } = rollover("1H");
  const api = candleApi(step);
  api.now = at + bar;
  const [later] = await chartLists("ver131-back", [0], "1H", at + bar, api.candles);
  // The clock went back a bar, or a chart asks for the bar it was opened in.
  api.asked.length = 0;
  const [list] = await chartLists("ver131-back", [0], "1H", at, api.candles);
  const query = { split: "ver131-back", vertical: 0, ...periodQuery("1H", at) };
  assert.deepEqual(api.asked, [query]);
  assert.deepEqual(list, api.read(query));
  // The later series is still the one held.
  assert.equal((await chartLists("ver131-back", [0], "1H", at + bar, api.candles))[0], later);
  assert.equal(api.asked.length, 1);
});

test("a short read that fails leaves the held series as it was, and is asked again", async () => {
  const { step, bar, at } = rollover("1D");
  const api = candleApi(step, [{ at: at + 20_000, price: 1.3 }]);
  api.now = at;
  const [held] = await chartLists("ver131-fail", [0], "1D", at, api.candles);
  api.now = at + bar;
  api.broken = true;
  await assert.rejects(
    chartLists("ver131-fail", [0], "1D", at + bar, api.candles),
    /upstream_unavailable/,
  );
  // Still held, whole, for the chart that shows it: asked for at its own bar, nothing is read.
  api.asked.length = 0;
  assert.equal((await chartLists("ver131-fail", [0], "1D", at, api.candles))[0], held);
  assert.equal(api.asked.length, 0);
  // Asked again, 3 s later: the same short read, and the series is whole.
  api.broken = false;
  api.now = at + bar + 3_000;
  const [joined] = await chartLists("ver131-fail", [0], "1D", api.now, api.candles);
  assert.deepEqual(
    api.asked.map((query) => [query.from, query.to]),
    [[at - 5_000 - 2 * step, api.now]],
  );
  assert.deepEqual(
    joined,
    api.read({ split: "ver131-fail", vertical: 0, ...periodQuery("1D", api.now) }),
  );
});

test("Sample mode: a series joined from short reads is the one a full read gives", async () => {
  const { bar, at } = rollover("1D");
  let now = at;
  const market = createSampleMarket(() => now);
  const asked: number[] = [];
  const candles = (query: CandleQuery) => {
    asked.push(query.from);
    return market.candles(query);
  };
  for (let roll = 0; roll <= 2; roll++) {
    now = at + roll * bar;
    const [joined] = await chartLists("SPCX", [2], "1D", now, candles);
    const query = { split: "SPCX", vertical: 2, ...periodQuery("1D", now) };
    assert.deepEqual(joined, await market.candles(query), `rollover ${roll}`);
  }
  assert.deepEqual(asked, [
    periodQuery("1D", at).from,
    at - 5_000 - 10 * MIN,
    at + bar - 5_000 - 10 * MIN,
  ]);
});

// Four Stocks, 13 verticals. At T the three smallest 24H moves are CLD, DC and SRCH, so those are
// the three Discover does not list, and every Top Gainer is among the ten it does.
const thirteen = verticalRows(
  snapshot.splits.filter((split) => ["SPCX", "NVDA", "GOOGL", "AAPL"].includes(split.id)),
);

/** Each screen's sparkline reads, by vertical, and a way to wait for the ones it draws. */
function sparkReads(window: number) {
  const at = Date.UTC(2026, 10, 20, 4, 30) + window * 5 * MIN;
  const asked: string[] = [];
  const candles = async (query: CandleQuery) => {
    asked.push(
      thirteen.find((row) => row.split === query.split && row.index === query.vertical)!.id,
    );
    return [candle(at - HOUR, 0.4, 0.4, 0.4, 0.4)];
  };
  const draw = (rows: VerticalRow[]) =>
    Promise.all(sparksFor(window, rows, at, candles).map(([, path]) => path));
  return { asked, draw };
}

test("Discover reads the sparklines of the ten rows it lists and of its Top Gainers cards; View All reads the rest", async () => {
  const { asked, draw } = sparkReads(1);
  const ranked = discoverList(thirteen, { filter: "all", sort: "move", dir: "desc" });
  const gainers = movers(thirteen, 1);
  await draw(discoverDrawn(ranked, gainers, false).drawn);
  assert.deepEqual(asked.toSorted(), [
    "AOTH",
    "EDGE",
    "GOTH",
    "IPH",
    "LNCH",
    "MAC",
    "STAR",
    "SVC",
    "XAI",
    "YT",
  ]);
  // View All lists every row, by 24H change: the three not read yet are read, and nothing else.
  asked.length = 0;
  const all = discoverList(thirteen, { filter: "all", sort: "change", dir: "desc" });
  await draw(discoverDrawn(all, gainers, true).drawn);
  assert.deepEqual(asked.toSorted(), ["CLD", "DC", "SRCH"]);
});

test("filtered, Discover reads the sparklines of the rows it lists and of the Top Gainers cards beside them", async () => {
  const { asked, draw } = sparkReads(2);
  // Space lists SpaceX's three; the Top Gainers cards still show the board's best rises.
  const space = discoverList(thirteen, { filter: "space", sort: "move", dir: "desc" });
  await draw(discoverDrawn(space, movers(thirteen, 1), false).drawn);
  assert.deepEqual(asked.toSorted(), ["EDGE", "GOTH", "IPH", "LNCH", "STAR", "XAI"]);
});

test("a trade page reads the sparklines of its Stock's verticals alone; Discover then reuses them", async () => {
  const { asked, draw } = sparkReads(3);
  // In Real mode the page reads the early rows: every market whose prices are in.
  const page = tradePage({ ...snapshot, early: snapshot.splits }, "DC", null);
  assert.ok(typeof page !== "string");
  await draw(page.parts);
  assert.deepEqual(asked.toSorted(), ["DC", "EDGE"]);
  // Back on Discover in the same five minutes: EDGE is listed, and is not read again.
  asked.length = 0;
  const ranked = discoverList(thirteen, { filter: "all", sort: "move", dir: "desc" });
  await draw(discoverDrawn(ranked, movers(thirteen, 1), false).drawn);
  assert.equal(asked.length, 9);
  assert.ok(!asked.includes("EDGE"));
});

test("asked for in a later five minutes, a sparkline fetch from an earlier one that has not asked yet never asks, its row drawn or not", async () => {
  const at = Date.UTC(2026, 10, 20, 4, 30) + 8 * 5 * MIN;
  // A hidden tab: each read waits till the tab is shown, then asks unless it was stopped, as the
  // market's candles do.
  let show!: () => void;
  const shown = new Promise<void>((resolve) => (show = resolve));
  const asked: string[] = [];
  const candles = async (query: CandleQuery, _each: Gate, signal?: AbortSignal) => {
    await shown;
    signal?.throwIfAborted();
    asked.push(
      thirteen.find((row) => row.split === query.split && row.index === query.vertical)!.id,
    );
    return [candle(at - HOUR, 0.4, 0.4, 0.4, 0.4)];
  };
  const [a, b] = [thirteen[0]!, thirteen[1]!];
  // In the same five minutes a row is drawn, a second comes into view and leaves; then the tab is
  // shown in the next five.
  sparksFor(8, [a], at, candles);
  const earlier = sparksFor(8, [a, b], at, candles);
  sparksFor(8, [a], at, candles);
  const later = sparksFor(9, [a], at + 5 * MIN, candles);
  show();
  assert.deepEqual(await Promise.all(earlier.map(([, path]) => path)), [null, null]);
  assert.notEqual(await later[0]![1], null);
  assert.deepEqual(asked, [a.id]);
});

test("a vertical's 24H volume reads unavailable until it is known; a real zero reads $0", () => {
  const split = snapshot.splits.find((each) => verticalRows([each]).length)!;
  const volume = (volume_24h: SplitSummary["verticals"][number]["volume_24h"]) =>
    verticalRows([{ ...split, verticals: [{ ...split.verticals[0]!, volume_24h }] }])[0]!;
  assert.equal(volume(null).volText, "—");
  assert.equal(volume({ amount: BigInt(0), decimals: 6 }).volText, "$0");
  // Sorted by volume, an unknown one sits with the zeros, as before.
  assert.equal(volume(null).volume, 0);
});

test("a row reads like the canvas", () => {
  const star = rows.find((row) => row.id === "STAR")!;
  assert.equal(star.parent, "SPACEX");
  assert.equal(star.logoKey, "starlink");
  assert.equal(star.color, "var(--split-1)");
  assert.match(star.priceText, /^\$\d\.\d{4}$/);
  assert.match(star.changeText, /^[+-]\d+\.\d%$/);
  assert.match(star.volText, /^\$\d+(\.\d+)?[KM]$/);
});

test("Top Yield ranks stocks by APY, SPCX first at about 11.9% on a $40M pool", () => {
  const rows = topYield(snapshot.splits);
  assert.equal(rows.length, 5);
  assert.equal(rows[0]!.ticker, "SPCXX");
  assert.equal(rows[0]!.apyText, "11.9%");
  for (let i = 1; i < rows.length; i++) assert.ok((rows[i - 1]!.apy ?? 0) >= (rows[i]!.apy ?? 0));
  assert.match(rows[0]!.tvlText, /^\$(39|40|41|42)\.\d\dM$/);
});

test("APY shows a dash with no fees in the last 24H, and <0.1% for a pool earning a little", () => {
  // Devnet's shape: no fees in the last 24H, so the API's APY is zero.
  const quiet = { ...snapshot.splits[0]!, fee_apy_pct: "0.000000" };
  const row = earnRows({ ...snapshot, splits: [quiet] })[0]!;
  assert.equal(row.apy, null);
  assert.equal(row.apyText, "—");
  assert.equal(row.earned(T + 365 * 86_400_000), row.earned(T));
  assert.equal(topYield([quiet])[0]!.apyText, "—");
  const trickle = { ...quiet, fee_apy_pct: "0.004000" };
  assert.equal(topYield([trickle])[0]!.apyText, "<0.1%");
});

const earn = earnRows(snapshot);
const spcx = earn.find((row) => row.ticker === "SPCXX")!;

test("Earn lists every Stock's pool by APY, SPCX first at about 11.9% with the demo stake in it", () => {
  assert.equal(earn.length, 14);
  assert.equal(earn[0], spcx);
  for (let i = 1; i < earn.length; i++) assert.ok((earn[i - 1]!.apy ?? 0) >= (earn[i]!.apy ?? 0));
  assert.equal(spcx.apyText, "11.9%");
  assert.equal(spcx.wallet, 1.5);
  // 2 SPCX staked, give or take its fees and the mix effect.
  assert.match(spcx.stakedText, /^\d\.\d{4}$/);
  assert.ok(Math.abs(spcx.staked / 2 - 1) < 0.03, spcx.stakedText);
  assert.match(spcx.tvlTokensText, /^\d{3},\d{3} SPCXX$/);
  assert.match(spcx.changeText, /^[+-]\d+\.\d%$/);
  // The stakers' cut of the day, in dollars: about $40M × ln(1.119) ÷ 365 ≈ $12.3K.
  assert.match(spcx.fees24Text, /^\$1[12]\.\dK$/);
});

test("fees earned keep counting between ticks, at the APY", () => {
  const day = 86_400_000;
  const earned = (ms: number) => spcx.earned(ms)!;
  assert.ok(Math.abs(earned(snapshot.at) - Number(spcx.stake!.fees!.amount) / 1e8) < 1e-12);
  // About 2.02 SPCX at 11.9% a year: 2.02 × (1.119^(1/365) − 1) ≈ 0.00062 a day.
  const perDay = earned(snapshot.at + day) - earned(snapshot.at);
  assert.ok(perDay > 0.0006 && perDay < 0.00065, `${perDay}`);
  assert.equal(earn.find((row) => !row.stake)!.earned(snapshot.at + day), 0);
});

test("the 12-month estimate grows a stake by the APY", () => {
  const est = estimate(0.119, 1000, T);
  assert.equal(est.nowText, "Nov 2026");
  assert.equal(est.stakeText, "$1,000.00");
  assert.equal(est.bars.length, 12);
  // Half a year at 11.9%: 1000 × (1.119^0.5 − 1).
  assert.equal(est.bars[5]!.gainText, "+$57.83");
  assert.deepEqual(
    { ...est.bars[11]!, h: Number(est.bars[11]!.h) },
    { h: 100, endText: "Nov 2027", gainText: "+$119.00", balanceText: "$1,119.00" },
  );
});

test("the Deposit button reads like the canvas in each state", () => {
  const cta = (staking: boolean, amount: number, row = spcx, cash = 1000) =>
    stakeForm({ row, staking, amount, cash, quote: null }).cta;
  assert.deepEqual(cta(true, 0, { ...spcx, wallet: 0 }), {
    label: `Buy 1 SPCXX · ${spcx.priceText}`,
    blocked: false,
    action: "buy",
  });
  assert.equal(cta(true, 0, { ...spcx, wallet: 0 }, 100).blocked, true);
  // Real mode has no stand-in Buy: Jupiter sells the Stock on mainnet, nothing does on devnet.
  const none = (buy: "jupiter" | "nowhere") =>
    stakeForm({ row: { ...spcx, wallet: 0 }, staking: true, amount: 0, cash: 0, quote: null, buy })
      .cta;
  assert.deepEqual(none("jupiter"), {
    label: "Buy SPCXX on Jupiter ↗",
    blocked: false,
    action: "jupiter",
  });
  assert.deepEqual(none("nowhere"), { label: "No SPCXX In Wallet", blocked: true, action: null });
  assert.equal(cta(true, 0).label, "Enter An Amount");
  assert.equal(cta(true, 2).label, "Not Enough SPCXX");
  assert.deepEqual(cta(true, 1), { label: "Deposit SPCXX", blocked: false, action: "send" });
  assert.equal(cta(false, 1, { ...spcx, stake: null, staked: 0 }).label, "Nothing Deposited Yet");
  assert.equal(cta(false, spcx.staked * 1.01).label, "More Than You Deposited");
  assert.deepEqual(cta(false, 1), { label: "Withdraw SPCXX", blocked: false, action: "send" });
});

test("an unstake asks for LP; MAX still takes all of it after the stake's value drifts", () => {
  const lp = spcx.stake!.lp.amount;
  assert.equal(stakeRequest(spcx, false, spcx.staked * 0.9995)!.amount, lp);
  const half = Number(stakeRequest(spcx, false, spcx.staked / 2)!.amount);
  assert.ok(Math.abs(half / Number(lp) - 0.5) < 1e-6);
  assert.deepEqual(stakeRequest(spcx, true, 1.5), {
    split: "SPCX",
    action: "stake_position",
    amount: BigInt(150_000_000),
    slippage_bps: 50,
  });
  assert.equal(stakeRequest(spcx, true, 0), null);
});

test("MAX puts the whole balance in the Ticket, to the last base unit; 50% never more than half", () => {
  // Balances one base unit short of a round number, so rounding up would overshoot.
  const usdc = BigInt(1_881_179_999);
  const spcxHeld = BigInt(199_999_999);
  const star = BigInt(1_400_129_999);
  const held = {
    ...snapshot,
    wallet: {
      ...snapshot.wallet!,
      usdc: { amount: usdc, decimals: 6 },
      tokens: { ...snapshot.wallet!.tokens, SPCX: { amount: spcxHeld, decimals: 8 } },
    },
    positions: snapshot.positions.map((each) =>
      each.split === "SPCX" && each.vertical === 0
        ? { ...each, tokens: { amount: star, decimals: 6 } }
        : each,
    ),
  };
  const cases = [
    { side: "buy", asset: "usdc", balance: usdc, max: "1881.179999", half: "940.589999" },
    { side: "buy", asset: "stock", balance: spcxHeld, max: "1.99999999", half: "0.99999999" },
    { side: "sell", asset: "usdc", balance: star, max: "1400.129999", half: "700.064999" },
  ] as const;
  for (const { side, asset, balance, max, half } of cases) {
    const input = { snapshot: held, id: "STAR", side, asset, slippage_bps: 50 } as const;
    const form = ticketForm({ ...input, text: "", quote: null })!;
    assert.deepEqual([form.max, form.half], [max, half], `${side} ${asset}`);
    if (side === "buy")
      assert.equal(
        form.blurb,
        "Rises when traders favor STARLINK over the rest of SPACEX, or when SPACEX rises.",
      );
    assert.equal(ticketForm({ ...input, text: max, quote: null })!.cta.blocked, false);
    assert.equal(ticketRequest({ ...input, text: max })!.amount, balance, `${side} ${asset}`);
  }
  // Selling what MAX shows sells every last token, so no dust is left behind.
  assert.equal(
    ticketRequest({ ...cases[2], snapshot: held, id: "STAR", slippage_bps: 50, text: "1400.12" })!
      .amount,
    star,
  );
});

test("paying or getting USDC names its mint on the side it moves; the Stock names none", () => {
  const request = (side: "buy" | "sell", asset: "usdc" | "stock") => {
    const { split, action, vertical, input_mint, output_mint, exact, slippage_bps } = ticketRequest(
      {
        snapshot,
        id: "STAR",
        side,
        asset,
        text: "1",
        slippage_bps: 10,
      },
    )!;
    return { split, action, vertical, input_mint, output_mint, exact, slippage_bps };
  };
  const base = { split: "SPCX", vertical: 0, exact: "in", slippage_bps: 10 };
  assert.deepEqual(request("buy", "usdc"), {
    ...base,
    action: "buy",
    input_mint: USDC_MINT,
    output_mint: undefined,
  });
  assert.deepEqual(request("sell", "usdc"), {
    ...base,
    action: "sell",
    input_mint: undefined,
    output_mint: USDC_MINT,
  });
  for (const side of ["buy", "sell"] as const)
    assert.deepEqual(request(side, "stock"), {
      ...base,
      action: side,
      input_mint: undefined,
      output_mint: undefined,
    });
});

test("the Ticket's button reads like the canvas, and the minimum it names clears the minimum", () => {
  const cta = (side: "buy" | "sell", asset: "usdc" | "stock", text: string) =>
    ticketForm({ snapshot, id: "STAR", side, asset, text, slippage_bps: 50, quote: null })!.cta;
  assert.deepEqual(cta("buy", "usdc", ""), { label: "Enter An Amount", blocked: true });
  assert.deepEqual(cta("buy", "usdc", "5000"), { label: "Not Enough USDC", blocked: true });
  assert.deepEqual(cta("buy", "stock", "2"), { label: "Not Enough SPCXX", blocked: true });
  assert.deepEqual(cta("sell", "usdc", "2000"), { label: "Not Enough STARLINK", blocked: true });
  assert.deepEqual(cta("buy", "usdc", "100"), { label: "Buy", blocked: false });
  assert.deepEqual(cta("sell", "stock", "100"), { label: "Sell", blocked: false });
  // 0.001 SPCX after the 0.5% fee takes 0.001005 in, so 0.0011 shown.
  assert.deepEqual(cta("buy", "stock", "0.001"), {
    label: "Minimum Order 0.0011 SPCXX",
    blocked: true,
  });
  assert.deepEqual(cta("buy", "stock", "0.0011"), { label: "Buy", blocked: false });
  for (const [side, asset, text, pattern] of [
    ["buy", "usdc", "0.10", /^Minimum Order \$(0\.\d\d)$/],
    ["sell", "usdc", "0.1", /^Minimum Order ([\d.]+) STARLINK$/],
  ] as const) {
    const { label, blocked } = cta(side, asset, text);
    assert.equal(blocked, true);
    const least = pattern.exec(label)![1]!;
    assert.deepEqual(cta(side, asset, least), {
      label: side === "buy" ? "Buy" : "Sell",
      blocked: false,
    });
  }
});

const MIN = 60_000;
const HOUR = 60 * MIN;
const candle = (bucket: number, open: number, high: number, low: number, close: number) => ({
  bucket,
  open: "0",
  high: "0",
  low: "0",
  close: "0",
  filled: false,
  is_final: true,
  price_ts: null,
  trade_count: BigInt(0),
  usd_open: String(open),
  usd_high: String(high),
  usd_low: String(low),
  usd_close: String(close),
  usd_volume: "10",
  volume_backing: { amount: BigInt(0), decimals: 8 },
  volume_tokens: { amount: BigInt(0), decimals: 6 },
});

test("1D asks for five-minute candles back to the 96th quarter hour, in USD and gap-free", () => {
  assert.deepEqual(periodQuery("1D", Date.UTC(2026, 10, 9, 12, 7, 30)), {
    interval: "5m",
    from: Date.UTC(2026, 10, 8, 12, 15),
    to: Date.UTC(2026, 10, 9, 12, 7, 30),
    usd: true,
    fill: true,
  });
});

test("every chart period asks for its candles in USD, with quiet periods filled in", () => {
  // The price, share and balance charts all ask with the period's query.
  const at = Date.UTC(2026, 10, 13, 4, 30);
  assert.deepEqual(
    Object.keys(PERIODS).map((period) => {
      const { usd, fill } = periodQuery(period as Period, at);
      return [period, usd, fill];
    }),
    [
      ["1H", true, true],
      ["1D", true, true],
      ["1W", true, true],
      ["1M", true, true],
      ["1Y", true, true],
      ["ALL", true, true],
    ],
  );
});

test("SpaceX's share chart has 96 quarter hours that add to 100%, ending on the live shares", async () => {
  const at = T + 7 * MIN + 1234;
  const market = createSampleMarket(() => at);
  const split = market.getSnapshot().splits.find((each) => each.id === "SPCX")!;
  const lists = await Promise.all(
    split.verticals.map((vertical) =>
      market.candles({ split: "SPCX", vertical: vertical.index, ...periodQuery("1D", at) }),
    ),
  );
  const columns = shareColumns(lists, split, "1D");
  assert.equal(columns.length, 96);
  assert.equal(columns[0]!.time, Date.UTC(2026, 10, 8, 12, 15));
  for (const column of columns) {
    const total = column.w.reduce((sum, w) => sum + w, 0);
    assert.ok(Math.abs(total - 100) < 1e-6, `${column.time} adds to ${total}`);
  }
  assert.deepEqual(
    columns.at(-1)!.w,
    split.verticals.map((vertical) => Number(vertical.weight) * 100),
  );
  const legend = shareLegend(columns, verticalRows([split]), "XAI");
  assert.deepEqual(
    legend.map((row) => [row.rank, row.label, row.background]),
    [
      ["#1", "STARLINK", "transparent"],
      ["#2", "XAI", "var(--row-active)"],
      ["#3", "LAUNCH", "transparent"],
    ],
  );
  assert.match(legend[0]!.shareText, /^\d\d\.\d%$/);
  assert.match(legend[0]!.moveText, /^[+-]\d+\.\d%$/);
});

test("the share chart draws the same columns from plain candles as from USD ones", async () => {
  const at = T + 7 * MIN + 1234;
  const market = createSampleMarket(() => at);
  const split = market.getSnapshot().splits.find((each) => each.id === "SPCX")!;
  const day = (usd: boolean) =>
    Promise.all(
      split.verticals.map((vertical) =>
        market.candles({
          split: "SPCX",
          vertical: vertical.index,
          ...periodQuery("1D", at),
          usd,
        }),
      ),
    );
  const [priced, plain] = await Promise.all([day(true), day(false)]);
  // The same buckets and closes; only the USD list has USD prices.
  const closes = (lists: typeof plain) =>
    lists.map((list) => list.map((each) => [each.bucket, each.close]));
  assert.deepEqual(closes(plain), closes(priced));
  assert.ok(plain.flat().every((each) => each.usd_close === null));
  assert.ok(priced.flat().every((each) => each.usd_close !== null));
  const columns = shareColumns(plain, split, "1D");
  assert.equal(columns.length, 96);
  assert.deepEqual(columns, shareColumns(priced, split, "1D"));
});

// VER-119: Discover and the trade page draw sparklines and the cover from each market's overview.

/**
 * One market's overview as the API answers it at `now` (ADR-0016), and its candle reads for the same
 * data. Each vertical's closes move from bucket to bucket, apart for each vertical. The hourly series
 * covers `[H − 24h, H + 1h)` in the Stock and in USD, with one hour the price feed missed; the
 * five-minute series is the last 288 buckets in the Stock. `candles` answers a read as the API does:
 * the buckets of its window on the interval's bounds, begun by `now`.
 */
function overviewAt(now: number, verticals: number[]) {
  const FIVE = 5 * MIN;
  const series = (step: number, count: number) => {
    const end = Math.floor(now / step) * step + step;
    return Array.from({ length: count }, (_, i) => end - (count - i) * step);
  };
  const hours = series(HOUR, 25);
  const fives = series(FIVE, 288);
  const close = (vertical: number, bucket: number) =>
    (0.25 + vertical / 100 + ((bucket / FIVE) % 7) / 1_000).toFixed(6);
  const usd = (vertical: number, bucket: number) =>
    bucket === hours[3] ? null : (Number(close(vertical, bucket)) * 400).toFixed(6);
  const overview: Overview = {
    hourly: {
      from: hours[0]!,
      to: hours.at(-1)! + HOUR,
      buckets: hours,
      verticals: verticals.map((index) => ({
        index,
        close: hours.map((bucket) => close(index, bucket)),
        usd_close: hours.map((bucket) => usd(index, bucket)),
      })),
    },
    five_minute: {
      from: fives[0]!,
      to: fives.at(-1)! + FIVE,
      buckets: fives,
      verticals: verticals.map((index) => ({
        index,
        close: fives.map((bucket) => close(index, bucket)),
      })),
    },
  };
  const candles = (query: CandleQuery, each: Gate) =>
    each(async () => {
      const step = query.interval === "1h" ? HOUR : FIVE;
      const from = Math.floor(query.from / step) * step;
      const to = Math.ceil(query.to / step) * step;
      return (step === HOUR ? hours : fives)
        .filter((bucket) => bucket >= from && bucket < to && bucket <= now)
        .map((bucket) => ({
          ...candle(bucket, 0, 0, 0, 0),
          close: close(query.vertical, bucket),
          usd_close: query.usd ? usd(query.vertical, bucket) : null,
        }));
    });
  return { overview, candles };
}

test("a sparkline drawn from its market's overview is the one its hourly candles draw, in USD and, without a USD price, in the Stock (VER-119)", async () => {
  // Inside the hour, the overview's 25 hours are the ones a sparkline reads to `at`.
  const at = Date.UTC(2026, 11, 3, 4, 32, 30);
  const { overview, candles } = overviewAt(at, [0, 1, 2]);
  const usd = rows.filter((row) => row.split === "SPCX");
  const inStock = usd.map((row) => ({ ...row, id: `${row.id} IN STOCK`, unit: "SPCXX" }));
  for (const drawn of [usd, inStock]) {
    const { paths, read } = overviewSparks(drawn, { SPCX: overview });
    assert.deepEqual(read, []);
    assert.deepEqual(paths, await sparkPaths(drawn, at, candles));
  }
  // Two lines apart: in USD the hour with no price is left out, in the Stock it is drawn.
  const points = (drawn: VerticalRow[]) =>
    overviewSparks(drawn, { SPCX: overview }).paths[drawn[0]!.id]!.split("L").length;
  assert.deepEqual([points(usd), points(inStock)], [24, 25]);
});

test("a row whose market's first overview is still out draws no sparkline yet, and reads no candles; a row whose market has none to give reads its candles (VER-119)", () => {
  const spcx = rows.filter((row) => row.split === "SPCX");
  const nvda = rows.filter((row) => row.split === "NVDA");
  // Sample mode lists no overviews: every row reads its candles, as before.
  assert.deepEqual(overviewSparks(spcx, undefined), { paths: {}, read: spcx });
  // SPCX's first overview is out. NVDA is not listed: it has none to give, as after a 404.
  assert.deepEqual(overviewSparks([...spcx, ...nvda], { SPCX: null }), { paths: {}, read: nvda });
  // The cover the same: lists from the overview, null while it is out, undefined to read candles.
  assert.equal(coverLists(undefined, "SPCX", [0, 1, 2]), undefined);
  assert.equal(coverLists({ SPCX: null }, "SPCX", [0, 1, 2]), null);
  assert.equal(coverLists({ SPCX: null }, "NVDA", [0, 1]), undefined);
});

test("the cover's day from its market's overview is the plain 1D read's: from its first quarter hour, with the buckets before it dropped and the bucket just begun kept (VER-119)", async () => {
  const spcx = snapshot.splits.find((split) => split.id === "SPCX")!;
  // The API's five minutes is the first, second or third of its quarter hour: its 288 buckets
  // start two, one or none before the cover's first bar.
  for (const [minute, dropped] of [
    [30, 2],
    [35, 1],
    [40, 0],
  ] as const) {
    // A second into the API's five minutes: that bucket has just begun.
    const at = Date.UTC(2026, 11, 3, 4, minute, 1);
    const { overview, candles } = overviewAt(at, [0, 1, 2]);
    // A split of its own each time, so no day read before is reused.
    const split = { ...spcx, id: `COVER ${minute}` };
    const today = await chartLists(split.id, [0, 1, 2], "1D", at, candles, undefined, false);
    const lists = coverLists({ [split.id]: overview }, split.id, [0, 1, 2])!;
    assert.deepEqual(
      lists,
      today.map((list) => list.map(({ bucket, close }) => ({ bucket, close }))),
    );
    assert.equal(overview.five_minute.buckets.length - lists[0]!.length, dropped);
    assert.equal(lists[0]!.at(-1)!.bucket, Date.UTC(2026, 11, 3, 4, minute));
    const columns = shareColumns(lists, split, "1D");
    assert.equal(columns.length, 96);
    assert.deepEqual(columns, shareColumns(today, split, "1D"));
  }
});

test("the Trade header reads the stock's move off its verticals", () => {
  // A worked SpaceX: 100 sets of $0.60 + $0.30 + $0.10 make a $100 stock. A day ago they were
  // $0.50 + $0.40 + $0.10, so the stock is flat and STARLINK's share rose from 50% to 60%.
  const split = structuredClone(snapshot.splits.find((each) => each.id === "SPCX")!);
  split.tvl = {
    backing: { amount: BigInt(40_000e8), decimals: 8 },
    usd: { value: "4000000", priceAsOf: T, stale: false },
  };
  split.stats_24h!.volume = { amount: BigInt(1_234_500e8), decimals: 8 };
  [
    ["0.6", "0.006", "20"],
    ["0.3", "0.003", "-25"],
    ["0.1", "0.001", "0"],
  ].forEach(([usd, backing, change], i) => {
    const vertical = split.verticals[i]!;
    vertical.weight = usd!;
    vertical.price_backing = backing!;
    vertical.price_usd = { value: usd!, priceAsOf: T, stale: false };
    vertical.change_24h_pct = change!;
  });
  const day = [
    { time: T - 2 * HOUR, open: 0.55, high: 0.58, low: 0.5, close: 0.57, volume: 1 },
    { time: T - HOUR, open: 0.57, high: 0.61, low: 0.56, close: 0.6, volume: 1 },
  ];
  const view = tradeView([split], "STAR", day)!;
  assert.equal(view.inStockText, "0.00600 SPCXX");
  assert.equal(view.shareChangeText, "+20.0%");
  assert.equal(view.stock.changeText, "+0.0%");
  assert.deepEqual(
    view.stats.map((stat) => [stat.label, stat.value]),
    [
      ["Stock Price", "$100.00"],
      ["24H High", "$0.6100"],
      ["24H Low", "$0.5000"],
      ["Vol 24H", "$123.45M"],
      ["Pool APY", view.stock.apyText],
    ],
  );
  assert.deepEqual(
    view.parts.map((part) => part.label),
    ["STARLINK", "XAI", "LAUNCH"],
  );
  assert.equal(tradeView([split], "NOPE", day), null);
});

test("a position card weighs what it paid against today's price and against holding the stock", () => {
  // 1,400 STARLINK at $0.90 is $1,260.00 against $1,180.20 paid. That $1,180.20 bought 8.0725 SPCX
  // at $146.20; at $150 the stock would now be worth $1,210.88, so holding STARLINK did 4.1% better.
  const split = structuredClone(snapshot.splits.find((each) => each.id === "SPCX")!);
  split.tvl = {
    backing: { amount: BigInt(40_000e8), decimals: 8 },
    usd: { value: "6000000", priceAsOf: T, stale: false },
  };
  split.verticals[0]!.price_usd = { value: "0.9", priceAsOf: T, stale: false };
  const star = snapshot.positions.find((each) => each.split === "SPCX" && each.vertical === 0)!;
  const card = positionView(star, [split])!;
  assert.deepEqual(
    [card.id, card.sub, card.holdText, card.valueText, card.pnlText, card.stockPnlText],
    [
      "STAR",
      "SPACEX · 1,400.0 tokens",
      "1,400.0 STARLINK",
      "$1,260.00",
      "+$79.80 (+6.8%)",
      "+0.3275 SPCXX (+4.1%)",
    ],
  );
  assert.equal(card.pnlColor, "var(--brand)");
  assert.equal(Number(card.entry!.toFixed(6)), 0.838785);
});

test("1D rolls three five-minute candles into each quarter-hour bar, in USD", () => {
  const t0 = Date.UTC(2026, 10, 9, 12);
  const bars = chartBars(
    [
      candle(t0, 1, 1.2, 0.9, 1.1),
      candle(t0 + 5 * MIN, 1.1, 1.5, 1.0, 1.4),
      candle(t0 + 10 * MIN, 1.4, 1.4, 0.8, 1.3),
      candle(t0 + 15 * MIN, 1.3, 1.3, 1.2, 1.25),
    ],
    "1D",
  );
  assert.deepEqual(bars, [
    { time: t0, open: 1, high: 1.5, low: 0.8, close: 1.3, volume: 30 },
    { time: t0 + 15 * MIN, open: 1.3, high: 1.3, low: 1.2, close: 1.25, volume: 10 },
  ]);
});

test("filled candles chart a quiet stretch with no gaps, at the Stock's price then, ending on the live price", () => {
  // A vertical traded at 0.0029 of its Stock in the first minute, then not again. The API fills
  // each quiet minute with that close, valued at the Stock's price as the minute ends: $141,
  // $139.50, $142. The vertical's live price is now $0.4121.
  const t0 = Date.UTC(2026, 10, 13, 4);
  const quiet = (minute: number, usd: number) => ({
    ...candle(t0 + minute * MIN, usd, usd, usd, usd),
    close: "0.0029",
    filled: true,
    usd_volume: "0",
  });
  const candles = [
    { ...candle(t0, 0.392, 0.42, 0.392, 0.406), close: "0.0029" },
    quiet(1, 0.4089),
    quiet(2, 0.40455),
    quiet(3, 0.4118),
  ];
  const bars = liveBars(chartBars(candles, "1H"), 0.4121);
  assert.deepEqual(bars, [
    { time: t0, open: 0.392, high: 0.42, low: 0.392, close: 0.406, volume: 10 },
    { time: t0 + MIN, open: 0.4089, high: 0.4089, low: 0.4089, close: 0.4089, volume: 0 },
    { time: t0 + 2 * MIN, open: 0.40455, high: 0.40455, low: 0.40455, close: 0.40455, volume: 0 },
    { time: t0 + 3 * MIN, open: 0.4118, high: 0.4121, low: 0.4118, close: 0.4121, volume: 0 },
  ]);
  // Each quiet bar opens at the vertical's last price in the Stock, times the Stock's price then.
  assert.deepEqual(
    bars.slice(1).map((bar) => Number((bar.open / 0.0029).toFixed(6))),
    [141, 139.5, 142],
  );
});

test("a sparkline of filled hours follows the Stock's price, and leaves out an hour with no USD price", () => {
  const t0 = Date.UTC(2026, 10, 12, 5);
  // Traded at 0.0029 of the Stock in the first hour only; the price feed missed the third.
  const hour = (n: number, usd: number) => ({
    ...candle(t0 + n * HOUR, usd, usd, usd, usd),
    close: "0.0029",
    filled: n > 0,
  });
  const candles = [
    hour(0, 0.406),
    hour(1, 0.4089),
    { ...hour(2, 0), usd_open: null, usd_high: null, usd_low: null, usd_close: null },
    hour(3, 0.4118),
  ];
  assert.deepEqual(sparkCloses(candles, true), [0.406, 0.4089, 0.4118]);
  // In the Stock, the quiet hours are flat.
  assert.deepEqual(sparkCloses(candles, false), [0.0029, 0.0029, 0.0029, 0.0029]);
});

test("a candle with no USD price is left off the USD chart, not drawn at $0", () => {
  const t0 = Date.UTC(2026, 10, 9, 12);
  const unpriced = {
    ...candle(t0, 0, 0, 0, 0),
    usd_open: null,
    usd_high: null,
    usd_low: null,
    usd_close: null,
  };
  const bars = chartBars([unpriced, candle(t0 + 15 * MIN, 0.8, 0.8, 0.8, 0.8)], "1D");
  assert.deepEqual(bars, [
    { time: t0 + 15 * MIN, open: 0.8, high: 0.8, low: 0.8, close: 0.8, volume: 10 },
  ]);
  const legs = [{ split: "S", vertical: 0, tokens: 100, stock: 0 }];
  const balance = balanceBars(legs, [[unpriced, candle(t0 + MIN, 1, 1, 1, 1)]], {
    cash: 0,
    live: 100,
    period: "1H",
  });
  assert.deepEqual(
    balance.map((each) => each.time),
    [t0 + MIN],
  );
});

test("the Portfolio's tiles add up to its balance, and its lists read like the canvas", () => {
  const book = portfolioView(snapshot);
  const dollars = (text: string) => Number(text.replace(/[$,+]/g, ""));
  const tiles = [book.inStakesText, book.inPositionsText, book.inWalletText, book.cashText];
  assert.equal(book.cashText, "$1,881.18");
  assert.equal(book.totalText, money(snapshot.totalUsd!));
  const sum = tiles.reduce((total, text) => total + dollars(text), 0);
  assert.ok(Math.abs(sum - snapshot.totalUsd!) <= 0.02, `tiles ${sum}`);

  assert.deepEqual(
    book.stakes.map((stake) => [stake.ticker, stake.tokensText.split(" ")[1]]),
    [
      ["SPCXX", "SPCXX"],
      ["NVDAX", "NVDAX"],
    ],
  );
  // A stake's fees, mix effect and stock price move are all it has made over what it cost.
  const spcx = book.stakes[0]!;
  const made = [spcx.feesText, spcx.mixText, spcx.moveText].reduce((t, x) => t + dollars(x), 0);
  const stake = snapshot.wallet!.stakes.find((each) => each.split === "SPCX")!;
  assert.ok(Math.abs(made - (dollars(spcx.valueText) - stake.costUsd!)) <= 0.02, `made ${made}`);
  assert.deepEqual(
    book.holdings.map((holding) => [holding.qtyText, holding.tradeId]),
    [
      ["1.5 SPCXX", "STAR"],
      ["2.4 NVDAX", "DC"],
      ["1.2 GOOGLX", "SRCH"],
      ["0.6 TSLAX", "CARS"],
    ],
  );
  assert.deepEqual(
    book.positions.map((position) => [position.name, position.logoKey, position.sub]),
    [
      ["STARLINK", "starlink", "SPACEX · 1,400.0 tokens"],
      ["AWS", "aws", "AMAZON · 760.0 tokens"],
      ["DATA CENTER", "nvidia", "NVIDIA · 250.0 tokens"],
    ],
  );

  const row = (each: (typeof book.activity)[number]) => [
    each.title,
    each.sub,
    each.amountText,
    each.amountColor,
  ];
  assert.deepEqual(book.activity.slice(0, 4).map(row).slice(1), [
    ["Bought DATA CENTER", "NVIDIA", "-$470.30", "var(--foreground)"],
    ["Bought AWS", "AMAZON", "-$842.10", "var(--foreground)"],
    ["Bought STARLINK", "SPACEX", "-$1,180.20", "var(--foreground)"],
  ]);
  assert.deepEqual(row(book.activity[0]!).slice(0, 2), ["Deposited NVDAX", "1 NVDAX"]);
  // DATA CENTER was bought 16 days before 9 Nov.
  assert.equal(book.activity[1]!.when, "24 Oct 2026");

  // What lands today says so; money back in reads green.
  const sold = structuredClone(snapshot);
  sold.activity!.unshift({
    ...structuredClone(snapshot.activity![1]!),
    side: "sell",
    block_time: T,
    usd: 99,
  } as NonNullable<typeof sold.activity>[number]);
  assert.deepEqual(
    [...row(portfolioView(sold).activity[0]!), portfolioView(sold).activity[0]!.when],
    ["Sold DATA CENTER", "NVIDIA", "+$99.00", "var(--brand)", "Today"],
  );
});

test("the balance chart prices each Stock and vertical held back through time", () => {
  // Every vertical held, and the first vertical of a Stock held or staked with none, for its price.
  const legs = balanceLegs(snapshot);
  const stocks = (split: string) => {
    const wallet = snapshot.wallet!;
    const held = wallet.tokens[split];
    const stake = wallet.stakes.find((each) => each.split === split);
    return (held ? Number(held.amount) / 1e8 : 0) + (stake ? Number(stake.value.amount) / 1e8 : 0);
  };
  assert.deepEqual(
    legs.map((leg) => [leg.split, leg.vertical, leg.tokens, Number(leg.stock.toFixed(6))]),
    [
      ["SPCX", 0, 1400, Number(stocks("SPCX").toFixed(6))],
      ["NVDA", 0, 250, Number(stocks("NVDA").toFixed(6))],
      ["GOOGL", 0, 0, 1.2],
      ["TSLA", 0, 0, 0.6],
      ["AMZN", 0, 760, 0],
    ],
  );

  // $50 cash, 100 of a vertical and 2 of its Stock. At $1.00 a vertical is 1% of a $100 Stock,
  // then $1.10 and $110: $350, then $380. The last bar ends on the live balance, $385.
  const at = (bucket: number, usd: number) => ({
    ...candle(bucket, usd, usd, usd, usd),
    close: "0.01",
  });
  const t0 = Date.UTC(2026, 10, 9, 12);
  const bars = balanceBars(
    [{ split: "S", vertical: 0, tokens: 100, stock: 2 }],
    [[at(t0, 1), at(t0 + MIN, 1.1)]],
    { cash: 50, live: 385, period: "1H" },
  );
  assert.deepEqual(bars, [
    { time: t0, open: 350, high: 350, low: 350, close: 350, volume: 0 },
    { time: t0 + MIN, open: 350, high: 385, low: 350, close: 385, volume: 0 },
  ]);
});

/** Alphabet on devnet: six verticals, where stocks.ts lists four, and no USD anywhere. */
function devnetSplit(): SplitSummary {
  const googl = snapshot.splits.find((split) => split.id === "GOOGL")!;
  const none = { value: null, priceAsOf: null, stale: true };
  return {
    ...googl,
    generation: undefined,
    id: "91Mpvf6NDQ31cdvx1JXovEN7dyCiii4UzY2QfhK3Z25B",
    tvl: { ...googl.tvl, usd: none },
    verticals: ["Search", "Cloud", "YouTube", "Subscriptions", "Other Bets", "Network"].map(
      (name, index) => ({
        ...googl.verticals[0]!,
        index,
        name,
        price_backing: "0.005",
        price_usd: none,
      }),
    ),
  };
}

// VER-132: the trade page's starter is told the page's market and vertical before any market is read.

/** Two receipt markets as RECEIPTS pairs them: each address with its Stock. */
const LISTED = [
  ["MarketOfSpaceX", "SPCX"],
  ["MarketOfAlphabet", "GOOGL"],
] as const;

test("a trade page's id names its market and vertical before any market is read: a vertical's own id, or its Stock's id and place, read without case", () => {
  // stocks.ts lists SpaceX's verticals as STAR, XAI and LNCH.
  assert.deepEqual(pageVertical("XAI", LISTED), { market: "MarketOfSpaceX", vertical: 1 });
  assert.deepEqual(pageVertical("star", LISTED), { market: "MarketOfSpaceX", vertical: 0 });
  // A market with another number of verticals than stocks.ts lists names each by its place, from 1.
  assert.deepEqual(pageVertical("GOOGL-1", LISTED), { market: "MarketOfAlphabet", vertical: 0 });
  assert.deepEqual(pageVertical("googl-6", LISTED), { market: "MarketOfAlphabet", vertical: 5 });
});

test("an id that names no receipt market's vertical is not placed: an unknown one, a replaced market's `-old` one, a Stock with no receipt market, and a place that is not a count from 1", () => {
  // DC is Nvidia's, which has no receipt market here.
  for (const id of ["NOPE", "", "STAR-old", "GOOGL-1-old", "DC", "NVDA-1"])
    assert.equal(pageVertical(id, LISTED), null, id);
  for (const id of ["GOOGL", "GOOGL-", "GOOGL-0", "GOOGL-01", "GOOGL-1x", "GOOGL--1", "GOOGL-1.5"])
    assert.equal(pageVertical(id, LISTED), null, id);
});

test("devnet: a split named through SPLITS, with no USD price, shows the Stock as its unit", () => {
  const split = devnetSplit();
  splitStocks.set(split.id, "GOOGL");
  const list = verticalRows([split]);
  assert.deepEqual(
    list.map((row) => row.id),
    ["GOOGL-1", "GOOGL-2", "GOOGL-3", "GOOGL-4", "GOOGL-5", "GOOGL-6"],
  );
  assert.equal(list[4]!.label, "OTHER BETS");
  // Before the API has read a mint's metadata, its name is empty: the label falls back.
  const unnamed = { ...split, verticals: split.verticals.map((each) => ({ ...each, name: "" })) };
  assert.equal(verticalRows([unnamed])[0]!.label, "GOOGLX 1");
  assert.equal(list[0]!.priceText, "0.005 GOOGLX");
  const [pool] = topYield([split]);
  assert.match(pool!.tvlText, / GOOGLX$/);
  const view = tradeView([split], "GOOGL-2", [])!;
  assert.ok(view.stats.every((stat) => !stat.value?.includes("$") && !stat.value?.includes("NaN")));
  assert.ok(!view.stats.some((stat) => stat.label === "Stock Price"));
  splitStocks.delete(split.id);
});

test("devnet Portfolio: value, P&L and activity read in the Stock", () => {
  const split = devnetSplit();
  splitStocks.set(split.id, "GOOGL");
  const six = (value: number) => ({ amount: BigInt(Math.round(value * 1e6)), decimals: 6 });
  // 100 CLOUD at 0.004 GOOGLX, now 0.005.
  const position: Position = {
    split: split.id,
    vertical: 1,
    tokens: six(100),
    costUsd: null,
    costBacking: six(0.402),
    entryUsd: null,
  };
  const bought = {
    kind: "traded",
    side: "buy",
    split: split.id,
    vertical: 1,
    block_time: T,
    signature: "sig1",
    tokens: six(100),
    gross_backing: six(0.402),
    fee_total: six(0.002),
    usd: null,
  } as unknown as NonNullable<Snapshot["activity"]>[number];
  const book = portfolioView({
    ...snapshot,
    splits: [split],
    positions: [position],
    totalUsd: null,
    wallet: { usdc: six(0), tokens: { [split.backing.mint]: six(2) }, stakes: [], accounts: [] },
    activity: [bought],
  });
  const [card] = book.positions;
  assert.deepEqual(
    [card!.valueText, card!.pnlText, card!.stockPnlText],
    ["0.5 GOOGLX", "+0.098 GOOGLX (+24.4%)", null],
  );
  assert.equal(book.totalText, "2.5 GOOGLX");
  assert.equal(book.inWalletText, "2 GOOGLX");
  assert.equal(book.activity[0]!.amountText, "-0.402 GOOGLX");
  assert.ok(!book.todayText.includes("$"), book.todayText);
  splitStocks.delete(split.id);
});

test("devnet stake: fees, mix effect and price move in the Stock, and a partial one says so", () => {
  const split = devnetSplit();
  splitStocks.set(split.id, "GOOGL");
  const six = (value: number) => ({ amount: BigInt(Math.round(value * 1e6)), decimals: 6 });
  const book = portfolioView({
    ...snapshot,
    splits: [split],
    positions: [],
    totalUsd: null,
    wallet: {
      usdc: six(0),
      tokens: {},
      stakes: [
        {
          split: split.id,
          lp: six(1),
          value: six(1.01),
          deposited: six(1),
          costUsd: null,
          fees: six(0.02),
          complete: false,
          receipt: null,
        },
      ],
      accounts: [],
    },
    activity: [],
  });
  const [stake] = book.stakes;
  assert.deepEqual(
    [stake!.valueText, stake!.feesText, stake!.mixText, stake!.moveText, stake!.partial],
    ["1.01 GOOGLX", "+0.02 GOOGLX", "-0.01 GOOGLX", "+0 GOOGLX", true],
  );
  assert.equal(book.inStakesText, "1.01 GOOGLX");
  splitStocks.delete(split.id);
});

test("staking mode 1: the API's APY on a whole stake, a dash with no fees yet", () => {
  const split = { ...devnetSplit(), fee_apy_pct: "12.500000" };
  assert.equal(apy(split), 0.125);
  assert.equal(apy({ ...split, fee_apy_pct: null }), null);
  assert.equal(apy({ ...split, fee_apy_pct: "0.000000" }), null);
});

/** A devnet mode-1 stake of 1 share worth 1.01 GOOGLX, 0.1 of it in the receipt. */
function modeOne(activity: Snapshot["activity"] = []) {
  const devnet = devnetSplit();
  const split = {
    ...devnet,
    // Devnet's test Stocks have 6 decimals, and so do their shares.
    backing: { ...devnet.backing, decimals: 6 },
    fee_apy_pct: "12.000000",
  };
  splitStocks.set(split.id, "GOOGL");
  const six = (value: number) => ({ amount: BigInt(Math.round(value * 1e6)), decimals: 6 });
  const mode1: Snapshot = {
    ...snapshot,
    splits: [split],
    positions: [],
    totalUsd: null,
    wallet: {
      usdc: six(0),
      tokens: { [split.backing.mint]: six(5) },
      stakes: [
        {
          split: split.id,
          lp: six(1),
          value: six(1.01),
          deposited: six(1),
          costUsd: null,
          fees: six(0.02),
          complete: true,
          receipt: six(0.1),
        },
      ],
      accounts: [],
    },
    activity,
  };
  return { split, six, snapshot: mode1, row: earnRows(mode1)[0]! };
}

const quoteOf = (fields: Partial<BackingQuote>) =>
  ({ prices_after: ["0.5", "0.25"], ...fields }) as BackingQuote;

test("staking mode 1: before an amount, a deposit shows how it splits, and the rent to open it", () => {
  const { split, snapshot: mode1 } = modeOne();
  // The pool holds the first vertical at half its opening weight, so it takes half of a deposit.
  const uneven = {
    ...split,
    verticals: split.verticals.map((each, i) => ({
      ...each,
      opening_weight: "0.2",
      weight: i === 0 ? "0.1" : "0.2",
    })),
  };
  const row = earnRows({ ...mode1, splits: [uneven] })[0]!;
  assert.equal(row.takes, 0.5);
  const fresh = { ...row, opened: false };
  const form = stakeForm({ row: fresh, staking: true, amount: 0, cash: 0, quote: null });
  assert.deepEqual(
    form.rows.map((each) => [each.label, each.value]),
    [
      ["Into The Pool", "50%"],
      ["Kept Aside", "50%"],
      ["Share Of Pool", "—"],
      ["Account Rent", "0.0024 SOL"],
      ["Fee", "None"],
    ],
  );
  assert.match(form.explain, /The pool takes 50% and that part earns the fees\./);
  assert.match(form.explain, /The rent opens your deposit/);
  // A wallet that holds a position already pays no rent.
  const again = stakeForm({ row, staking: true, amount: 0, cash: 0, quote: null });
  assert.ok(!again.rows.some((each) => each.label === "Account Rent"));
  assert.doesNotMatch(again.explain, /rent/);
  splitStocks.delete(split.id);
});

test("staking mode 1: a deposit puts part in the pool and keeps the rest aside, never in the wallet", () => {
  const { split, six, row } = modeOne();
  assert.deepEqual(stakeRequest(row, true, 1.5), {
    split: split.id,
    action: "stake_position",
    amount: BigInt(1_500_000),
    slippage_bps: 50,
  });
  const quote = quoteOf({
    input_amount: six(1.5),
    output_amount: six(1.4),
    min_out: six(1.393),
    // 0.2 of the first vertical at 0.5, 0.4 of the second at 0.25: 0.2 GOOGLX.
    pro_rata: { tokens: [six(0), six(0)], receipt: [six(0.2), six(0.4)] },
  });
  const form = stakeForm({ row, staking: true, amount: 1.5, cash: 0, quote, buy: "nowhere" });
  assert.deepEqual(
    form.rows.map((each) => [each.label, each.value]),
    [
      ["Into The Pool", "1.3 GOOGLX · 87%"],
      ["Kept Aside", "0.2 GOOGLX · 13%"],
      ["Share Of Pool", form.rows[2]!.value],
      ["Fee", "None"],
    ],
  );
  assert.match(form.rows[2]!.value, /^0\.\d{4}%$/);
  assert.match(form.explain, /The pool takes 87%.*can't be sent to another wallet\.$/);
  splitStocks.delete(split.id);
});

test("staking mode 1: a withdrawal burns shares for the Stock, plus any remainder in verticals", () => {
  const { split, six, row } = modeOne();
  assert.equal(stakeRequest(row, false, row.staked)!.action, "unstake_position");
  assert.equal(stakeRequest(row, false, row.staked * 0.9995)!.amount, BigInt(1_000_000));
  assert.equal(stakeRequest(row, false, row.staked / 2)!.amount, BigInt(500_000));
  const quote = quoteOf({
    output_amount: six(0.5),
    min_out: six(0.4975),
    lp: six(0.5),
    // A remainder worth under 0.0001 GOOGLX reads as none.
    pro_rata: { tokens: [six(0.00002), six(0)], receipt: [six(0.1), six(0.2)] },
  });
  // The wallet holds both verticals already, so it needs no new token account.
  const form = stakeForm({ row, staking: false, amount: 0.505, cash: 0, quote, held: [0, 1] });
  assert.deepEqual(
    form.rows.map((each) => [each.label, each.value]),
    [
      ["You Receive", "0.5 GOOGLX"],
      ["Plus Verticals", "None"],
      ["Minimum Received", "0.4975 GOOGLX"],
      ["Fee", "None"],
    ],
  );
  assert.equal(form.explain, "Your share merges back into GOOGLX, never USDC.");
  // Before a quote, dashes rather than zeros.
  const blank = stakeForm({ row, staking: false, amount: 0, cash: 0, quote: null });
  assert.deepEqual(
    blank.rows.map((each) => each.value),
    ["—", "—", "—", "None"],
  );
  const extra = quoteOf({ ...quote, pro_rata: { tokens: [six(0.2), six(0)] } });
  const paid = stakeForm({ row, staking: false, amount: 0.505, cash: 0, quote: extra });
  assert.equal(paid.rows[1]!.value, "0.2 SEARCH");
  assert.equal(paid.doneText, "0.5 GOOGLX, plus 0.2 SEARCH.");
  assert.match(paid.explain, /0\.2 SEARCH can't make a whole GOOGLX/);
  // Paying SEARCH alone still opens both verticals' accounts, as the API does.
  assert.deepEqual(paid.rows[3], {
    label: "New Token Accounts",
    value: "≈ 2 × 0.002 SOL",
    color: "var(--foreground)",
  });
  const some = stakeForm({ row, staking: false, amount: 0.505, cash: 0, quote: extra, held: [1] });
  assert.equal(some.rows[3]!.value, "≈ 1 × 0.002 SOL");
  // All of it closes the position, and its rent comes back.
  const all = stakeForm({ row, staking: false, amount: row.staked, cash: 0, quote, held: [0] });
  assert.deepEqual(all.rows[3], {
    label: "Rent Back",
    value: "+0.0024 SOL",
    color: "var(--brand)",
  });
  splitStocks.delete(split.id);
});

test("staking mode 1: the Portfolio shows shares, the receipt, and that the stake stays put", () => {
  const entry = (kind: "staked" | "unstaked", pro_rata: object) =>
    ({
      kind,
      split: "91Mpvf6NDQ31cdvx1JXovEN7dyCiii4UzY2QfhK3Z25B",
      owner: "me",
      block_time: T,
      slot: 1,
      seq: 1,
      signature: kind,
      event_index: 0,
      commitment: "confirmed",
      backing_amount: { amount: BigInt(1_000_000), decimals: 6 },
      lp_amount: { amount: BigInt(990_000), decimals: 6 },
      usd_per_backing: null,
      backing_amount_usd: null,
      usd: null,
      pro_rata,
    }) as NonNullable<Snapshot["activity"]>[number];
  const coin = (amount: number) => ({ amount: BigInt(amount), decimals: 6 });
  const { split, snapshot: mode1 } = modeOne([
    entry("unstaked", { tokens: [coin(10), coin(0)] }),
    entry("staked", { tokens: [coin(0), coin(0)], receipt: [coin(3_882_742), coin(1)] }),
  ]);
  const book = portfolioView(mode1);
  const [stake] = book.stakes;
  assert.deepEqual(
    [stake!.lpText, stake!.valueText, stake!.lockedText],
    ["1 GOOGLX shares", "1.01 GOOGLX", "A deposit can't be sent to another wallet."],
  );
  assert.deepEqual(
    book.activity.map((each) => [each.title, each.sub]),
    [
      ["Withdrew GOOGLX", "1 GOOGLX + verticals"],
      ["Deposited GOOGLX", "1 GOOGLX"],
    ],
  );
  splitStocks.delete(split.id);
});

/** The same wallet on a receipt market: 80 CLOUD and 30 SEARCH beside its shares, and nothing kept aside. */
function receiptMarket() {
  const old = modeOne();
  const { six } = old;
  const split: SplitSummary = { ...old.split, generation: "receipt" };
  const held = (vertical: number, tokens: number): Position => ({
    split: split.id,
    vertical,
    tokens: six(tokens),
    costUsd: null,
    costBacking: null,
    entryUsd: null,
  });
  const wallet = old.snapshot.wallet!;
  const snapshot: Snapshot = {
    ...old.snapshot,
    splits: [split],
    positions: [held(1, 80), held(0, 30)],
    wallet: {
      ...wallet,
      stakes: wallet.stakes.map((each) => ({ ...each, receipt: null })),
      accounts: [split.id],
    },
  };
  return { split, six, snapshot, row: earnRows(snapshot)[0]! };
}
const receiptQuote = (
  six: (value: number) => BackingQuote["output_amount"],
  credits: number[],
  fields: Partial<BackingQuote> = {},
) =>
  quoteOf({
    output_amount: six(0.5),
    min_out: six(0.4975),
    receipts: {
      debits: credits.map(() => six(0)),
      credits: credits.map(six),
      sets: six(0),
      curve: six(0),
    },
    ...fields,
  });

test("receipt market: a deposit hands back what the pool can't take, and its rent is paid once", () => {
  const { split, six, snapshot: now, row } = receiptMarket();
  const quote = receiptQuote(six, [0.2, 0.4]);
  const form = stakeForm({ row, staking: true, amount: 1.5, cash: 0, quote, buy: "nowhere" });
  assert.deepEqual(
    form.rows.map((each) => [each.label, each.value]),
    [
      ["Into The Pool", "1.3 GOOGLX · 87%"],
      ["Back To You", "0.2 GOOGLX · 13%"],
      ["Share Of Pool", form.rows[2]!.value],
      ["Fee", "None"],
    ],
  );
  assert.equal(
    form.explain,
    "87% goes into the pool and earns fees. The rest comes back to you as 0.2 SEARCH and 0.4 CLOUD.",
  );
  assert.equal(form.doneText, "1.5 GOOGLX. 0.2 SEARCH and 0.4 CLOUD back to you, to hold or sell.");
  // Dust is not worth a line of its own.
  const dust = receiptQuote(six, [0.00001, 0]);
  const tiny = stakeForm({ row, staking: true, amount: 1.5, cash: 0, quote: dust });
  assert.equal(tiny.rows[1]!.value, "None");
  assert.equal(tiny.explain, "All of it goes into the pool and earns fees.");
  assert.equal(tiny.doneText, "1.5 GOOGLX. Fees start adding up now.");
  // Nearly all of it going in never reads as 100% beside a rest.
  const most = receiptQuote(six, [0.2, 0.4]);
  const nearly = stakeForm({ row, staking: true, amount: 150, cash: 0, quote: most });
  assert.match(nearly.explain, /^Almost all of it goes into the pool/);
  // The first Buy or deposit opens the account. It is never promised back.
  const fresh = earnRows({ ...now, wallet: { ...now.wallet!, accounts: [] } })[0]!;
  const first = stakeForm({ row: fresh, staking: true, amount: 1.5, cash: 0, quote });
  assert.equal(first.rows.find((each) => each.label === "One-Time Setup")!.value, "0.0024 SOL");
  const buy = { snapshot: now, id: "GOOGL-2", side: "buy", asset: "stock", text: "1" } as const;
  assert.equal(ticketForm({ ...buy, slippage_bps: 50, quote: null })!.rentText, null);
  const opening = { ...buy, snapshot: { ...now, wallet: { ...now.wallet!, accounts: [] } } };
  assert.equal(ticketForm({ ...opening, slippage_bps: 50, quote: null })!.rentText, "0.0024 SOL");
  splitStocks.delete(split.id);
});

test("receipt market: a withdrawal finishes full sets with verticals the wallet holds, when they pay", () => {
  const { split, six, row } = receiptMarket();
  // The withdrawal alone leaves 0 of the two verticals held and 20 of each other.
  const credits = [0, 0, 20, 20, 20, 20];
  const alone = receiptQuote(six, credits);
  const held = [30, 80, 0, 0, 0, 0].map(six);
  const uses = heldSets(row, alone, held)!;
  // 20 of each makes 0.2 GOOGLX more, with 20 each of SEARCH and CLOUD.
  assert.deepEqual(uses, {
    receipts: [20, 20, 0, 0, 0, 0].map((each) => six(each).amount),
    usesList: "20.0 SEARCH and 20.0 CLOUD",
    moreText: "0.2 GOOGLX",
  });
  // One vertical short of a set, dust, or a split that is no receipt market: nothing to offer.
  assert.equal(heldSets(row, alone, [30, 0, 0, 0, 0, 0].map(six)), null);
  assert.equal(heldSets(row, alone, [0.001, 0.001, 0, 0, 0, 0].map(six)), null);
  assert.equal(heldSets({ ...row, receipts: false }, alone, held), null);

  const quote = receiptQuote(six, [0, 0, 0, 0, 0, 0], { output_amount: six(0.7) });
  const form = stakeForm({ row, staking: false, amount: row.staked, cash: 0, quote, uses });
  // No rent back and no token accounts: there are none to open or close.
  assert.deepEqual(
    form.rows.map((each) => [each.label, each.value]),
    [
      ["You Receive", "0.7 GOOGLX"],
      ["Plus Verticals", "None"],
      ["From Your Verticals", "20.0 SEARCH and 20.0 CLOUD"],
      ["Minimum Received", "0.4975 GOOGLX"],
      ["Fee", "None"],
    ],
  );
  assert.equal(form.doneText, "0.7 GOOGLX. Used 20.0 SEARCH and 20.0 CLOUD.");
  const left = stakeForm({ row, staking: false, amount: row.staked, cash: 0, quote: alone });
  assert.match(left.doneText, /^0\.5 GOOGLX\. Plus 20\.0 .* to hold or sell\.$/);
  assert.equal(form.explain, "You get GOOGLX back.");
  assert.match(left.explain, /^You get GOOGLX back, plus 20\.0 .* to hold or sell\.$/);
  splitStocks.delete(split.id);
});

test("receipt market: the Portfolio groups a Stock's verticals under Sell All, and an untold figure is a dash", () => {
  const { split, snapshot: now } = receiptMarket();
  const book = portfolioView(now);
  const [group] = book.groups;
  assert.deepEqual(
    [group!.countText, group!.valueText, group!.sells, group!.positions.length],
    ["2 verticals", "0.55 GOOGLX", true, 2],
  );
  assert.equal(book.stakes[0]!.lpText, "All earning fees");
  const untold = {
    ...now,
    wallet: {
      ...now.wallet!,
      stakes: now.wallet!.stakes.map((each) => ({ ...each, deposited: null, fees: null })),
    },
  };
  const [stake] = portfolioView(untold).stakes;
  assert.deepEqual([stake!.feesText, stake!.mixText, stake!.moveText], ["-", "-", "-"]);
  assert.equal(stake!.earned(now.at), null);
  // A wallet with verticals and no shares still has its group.
  const none = { ...now, wallet: { ...now.wallet!, stakes: [] } };
  assert.deepEqual([portfolioView(none).stakes.length, portfolioView(none).groups.length], [0, 1]);
  // The market a receipt market replaced: named so, and left out of what is open to new money.
  const old = { ...split, generation: "old" as const };
  assert.equal(verticalRows([old])[0]!.parent, "ALPHABET (OLD)");
  assert.deepEqual(topYield([old]), []);
  splitStocks.delete(split.id);
});

test("Sell All sends exactly what its quote sells, and says what stays and why", () => {
  const { split, six, snapshot: now } = receiptMarket();
  const input = { snapshot: now, split: split.id, skip: [] as number[], asset: "stock" } as const;
  const request = sellAllRequest(input)!;
  assert.equal(request.action, "sell");
  assert.deepEqual(
    request.receipts,
    [30, 80, 0, 0, 0, 0].map((each) => six(each).amount),
  );
  assert.equal(request.output_mint, undefined);
  // Kept back verticals are not sold; with all of them kept, there is no order.
  const kept = { ...input, skip: [1] };
  assert.deepEqual(
    sellAllRequest(kept)!.receipts,
    [30, 0, 0, 0, 0, 0].map((each) => six(each).amount),
  );
  assert.equal(sellAllRequest({ ...input, skip: [0, 1] }), null);
  assert.equal(
    sellAllForm({ ...input, skip: [0, 1], quote: null, tooSmall: false })!.cta.label,
    "Pick A Vertical",
  );

  // 110 tokens at 0.005 is 0.55 GOOGLX at the mid; the pool pays 0.54 and takes 0.5% of it.
  const quote = {
    ...quoteOf({ output_amount: six(0.5373), min_out: six(0.5346) }),
    prices_before: Array.from({ length: 6 }, () => "0.005"),
    fees: { fee_total: six(0.0027) },
    receipts: {
      debits: [30, 80, 0, 0, 0, 0].map(six),
      credits: [0, 0, 0, 0, 0, 0].map(six),
      sets: six(0),
      curve: six(0.54),
    },
  } as unknown as Parameters<typeof sellAllForm>[0]["quote"];
  const form = sellAllForm({ ...input, quote, tooSmall: false })!;
  assert.deepEqual(
    form.rows.map((each) => [each.label, each.value]),
    [
      ["You Receive", "0.5373 GOOGLX"],
      ["Fee", "0.0027 GOOGLX"],
      ["Price Impact", "1.82%"],
      ["Minimum Received", "0.5346 GOOGLX"],
    ],
  );
  assert.deepEqual(form.cta, { label: "Sell 2 Verticals", blocked: false });
  assert.equal(form.impactHigh, false);
  // Only a sale with both parts says which one has no fee.
  const mixed = { ...quote!, receipts: { ...quote!.receipts!, sets: six(0.3), curve: six(0.24) } };
  assert.deepEqual(sellAllForm({ ...input, quote: mixed, tooSmall: false })!.rows.slice(1, 4), [
    { label: "No Fee On", value: "0.3 GOOGLX" },
    { label: "0.5% Fee On", value: "0.24 GOOGLX" },
    { label: "Fee", value: "0.0027 GOOGLX" },
  ]);

  // Only part of it sells: the order carries that part alone, and the rest is named.
  const sets = {
    ...quote!,
    receipts: {
      ...quote!.receipts!,
      debits: [30, 30, 0, 0, 0, 0].map(six),
      sets: six(0.3),
      curve: six(0),
    },
  };
  const some = sellAllForm({ ...input, quote: sets, tooSmall: false })!;
  assert.deepEqual(
    some.request!.receipts,
    sets.receipts.debits.map((each) => each.amount),
  );
  assert.equal(some.request!.amount, six(60).amount);
  assert.deepEqual(some.rows.at(-1), { label: "You Keep", value: "50.0 CLOUD" });
  assert.equal(some.cta.label, "Sell Full Sets");
  assert.match(some.explain, /^The rest is too small to sell \(under .*\)\. You keep it\.$/);

  // The dust every exit leaves makes full sets too, and none worth an order.
  const dust = {
    ...quote!,
    receipts: { ...quote!.receipts!, sets: six(0.000001), curve: six(0) },
  };
  const none = sellAllForm({ ...input, quote: dust, tooSmall: false })!;
  assert.deepEqual(none.cta, { label: "Too Small To Sell", blocked: true });
  assert.deepEqual(
    none.rows.map((each) => each.value),
    ["0 GOOGLX", "None", "0.00%", "0 GOOGLX", "30.0 SEARCH + 80.0 CLOUD"],
  );

  const small = sellAllForm({ ...input, quote: null, tooSmall: true })!;
  assert.deepEqual(small.cta, { label: "Too Small To Sell", blocked: true });
  assert.match(small.explain, /^Too small to sell\. The smallest sale is .*\. You keep it\.$/);
  // A paused pool says so before anything else.
  const paused = { ...split, status: { ...split.status, trading_paused: true } };
  const stopped = { ...input, snapshot: { ...now, splits: [paused] } };
  assert.deepEqual(sellAllForm({ ...stopped, quote, tooSmall: false })!.cta, {
    label: "Trading Paused",
    blocked: true,
  });
  splitStocks.delete(split.id);
});

test("Test USD: the ticket and Sell All name it, its price, and the Stock a sale may leave", () => {
  const { split, six, snapshot: now } = receiptMarket();
  const order = { snapshot: now, id: "GOOGL-2", asset: "usdc", cash: TEST_USD } as const;
  const reference = { price: 148.312 };
  const combined = {
    input_amount: six(20),
    output_amount: six(79.6),
    min_out: six(79.2),
    backing_remainder: six(0.0167),
  };
  const quote = {
    ...quoteOf({ output_amount: six(0.5), min_out: six(0.4975) }),
    fees: { fee_total: six(0.0025) },
    combined,
    reference,
  } as unknown as Parameters<typeof sellAllForm>[0]["quote"] & object;
  const ticket = (side: "buy" | "sell", text: string) =>
    ticketForm({ ...order, side, text, slippage_bps: 50, quote })!;

  const sell = ticket("sell", "20");
  assert.equal(sell.request!.output_mint, TEST_USD.mint);
  assert.deepEqual(
    [sell.payLabel, sell.referenceText, sell.plusText, sell.minText, sell.to.amountText],
    ["TEST USD", "$148.31", "Up to 0.0167 GOOGLX", "79.20 TEST USD", "79.60"],
  );
  assert.equal(sell.blurb, "You get Test USD and a little GOOGLX. The fee is already taken out.");
  const buy = ticket("buy", "20");
  assert.equal(buy.request!.input_mint, TEST_USD.mint);
  assert.match(buy.blurb, /^Rises when traders favor CLOUD /);
  assert.equal(ticket("buy", "1000000").cta.label, "Not Enough Test USD");

  const input = {
    snapshot: now,
    split: split.id,
    skip: [] as number[],
    asset: "usdc",
    cash: TEST_USD,
  } as const;
  const all = sellAllForm({
    ...input,
    quote: {
      ...quote,
      prices_before: Array.from({ length: 6 }, () => "0.005"),
      receipts: {
        debits: [30, 80, 0, 0, 0, 0].map(six),
        credits: [],
        sets: six(0),
        curve: six(0.5),
      },
    } as unknown as Parameters<typeof sellAllForm>[0]["quote"],
    tooSmall: false,
  })!;
  assert.equal(all.request!.output_mint, TEST_USD.mint);
  assert.deepEqual(all.rows.slice(-2), [
    { label: "GOOGLX Price", value: "$148.31" },
    { label: "You Also Get", value: "Up to 0.0167 GOOGLX" },
  ]);

  // What a stopped quote says, and the way around it.
  assert.equal(testUsdStop("no_price", "buy", "GOOGLX")!.label, "Pay With GOOGLX");
  assert.equal(testUsdStop("no_payout", "sell", "GOOGLX")!.label, "Receive GOOGLX");
  assert.equal(testUsdStop("too_small", "sell", "GOOGLX"), null);
  splitStocks.delete(split.id);
});

test("the amount box keeps plain decimals only: no minus, letters, exponents or a second point", () => {
  const kept = (raw: string) => amountText(raw, 6);
  for (const raw of ["-5", "abc", "1e3", "1e99", "1..2", "+1", "1.2345678", "1234567890123"])
    assert.equal(kept(raw), null, raw);
  assert.equal(kept("12.5"), "12.5");
  assert.equal(kept("1."), "1.");
  assert.equal(kept(".5"), ".5");
  // A comma is the point on its own, a thousands mark beside one.
  assert.equal(kept("1,5"), "1.5");
  assert.equal(kept("1,000.50"), "1000.50");
});

test("a typed amount goes out in base units exactly, with no float on the way", () => {
  const input = { snapshot, id: "STAR", side: "sell", asset: "usdc", slippage_bps: 50 } as const;
  const amount = (text: string) => ticketRequest({ ...input, text })?.amount ?? null;
  assert.equal(amount("999999999999.999999"), BigInt("999999999999999999"));
  assert.equal(amount("0.1"), BigInt(100_000));
  for (const text of ["", ".", "0", "0.000000", "-5", "1e3", "1.2.3"])
    assert.equal(amount(text), null, text);
});

test("price impact shows red past 5.00% and asks for a confirm past 15.00%", async () => {
  const input = { snapshot, id: "STAR", side: "buy", asset: "usdc", slippage_bps: 50 } as const;
  const quote = await createSampleMarket(() => T).quote(ticketRequest({ ...input, text: "100" })!);
  // The API's impact counts the 0.5% fee; the Ticket shows it without.
  const at = (impact: number) =>
    ticketForm({
      ...input,
      text: "100",
      quote: { ...quote, impact_bps: String((1 - (1 - impact) * 0.995) * 10_000) },
    })!;
  assert.deepEqual(
    [0.05, 0.0501, 0.15, 0.1501].map((impact) => [at(impact).impactHigh, at(impact).impactConfirm]),
    [
      [false, false],
      [true, false],
      [true, false],
      [true, true],
    ],
  );
  // No quote for the amount: no figures, not zeros.
  const unpriced = ticketForm({ ...input, text: "100", quote: null })!;
  assert.deepEqual([unpriced.feeText, unpriced.impactText, unpriced.minText], ["-", "-", "-"]);
});

test("24H High and Low wait for the day's candles, then read a dash when there are none", () => {
  const stat = (day: Parameters<typeof tradeView>[2], label: string) =>
    tradeView(snapshot.splits, "STAR", day)!.stats.find((each) => each.label === label)!.value;
  assert.equal(stat(null, "24H High"), null);
  assert.equal(stat([], "24H Low"), "—");
});

test("a vertical with no 24h of history shows a dash for its change, not 0.0%", () => {
  const split = snapshot.splits.find((each) => each.id === "SPCX")!;
  const fresh = {
    ...split,
    verticals: split.verticals.map((each) => ({ ...each, change_24h_pct: null })),
  };
  assert.deepEqual(
    verticalRows([fresh]).map((row) => row.changeText),
    split.verticals.map(() => "—"),
  );
});

test("the Trade header and the cover read a dash for a 24H change and volume not known, and a real zero as zero", () => {
  const split = snapshot.splits.find((each) => each.id === "SPCX")!;
  const read = (each: SplitSummary) => {
    const view = tradeView([each], "STAR", null)!;
    return {
      stock: [view.stock.changeText, view.stock.changeColor],
      share: [view.shareChangeText, view.shareChangeColor],
      volume: view.stats.find((stat) => stat.label === "Vol 24H")!.value,
    };
  };
  // No stats read: no change for any vertical, and no volume.
  const none = {
    ...split,
    stats_24h: null,
    verticals: split.verticals.map((each) => ({
      ...each,
      change_24h_pct: null,
      volume_24h: null,
    })),
  };
  assert.deepEqual(read(none), {
    stock: ["—", "var(--ink-muted)"],
    share: ["—", "var(--ink-muted)"],
    volume: "—",
  });
  // Stats that hold a flat day and no trades.
  const flat = {
    ...split,
    stats_24h: { ...split.stats_24h!, volume: { amount: BigInt(0), decimals: 8 } },
    verticals: split.verticals.map((each) => ({ ...each, change_24h_pct: "0" })),
  };
  assert.deepEqual(read(flat), {
    stock: ["+0.0%", "var(--brand)"],
    share: ["+0.0%", "var(--brand)"],
    volume: "$0",
  });
});

test("a paused pool: the whole pause stops everything, each half-pause only its own side", () => {
  const paused = (status: Partial<SplitSummary["status"]>) => {
    const splits = snapshot.splits.map((split) =>
      split.id === "SPCX" ? { ...split, status: { ...split.status, ...status } } : split,
    );
    const row = earnRows({ ...snapshot, splits }).find((each) => each.id === "SPCX")!;
    const form = (staking: boolean) =>
      stakeForm({ row, staking, amount: 1, cash: 1000, quote: null });
    const ticket = ticketForm({
      snapshot: { ...snapshot, splits },
      id: "STAR",
      side: "buy",
      asset: "usdc",
      text: "100",
      slippage_bps: 50,
      quote: null,
    })!;
    return { row, form, ticket, trade: tradeView(splits, "STAR", null)!.stock };
  };

  const all = paused({ paused: true });
  assert.equal(all.row.paused, true);
  assert.equal(all.trade.paused, true);
  assert.deepEqual(all.form(true).cta, { label: "Deposits Paused", blocked: true, action: null });
  assert.equal(all.form(false).cta.label, "Withdrawals Paused");
  assert.equal(
    all.form(true).explain,
    "SPCXX is paused for now. Your deposit stays in the pool until it reopens.",
  );
  assert.deepEqual(all.ticket.cta, { label: "Trading Paused", blocked: true });
  assert.match(all.ticket.blurb, /^The SPCXX pool is paused for now, so buys and sells can't/);

  const trades = paused({ trading_paused: true });
  assert.equal(trades.row.paused, false);
  assert.equal(trades.form(true).cta.label, "Deposit SPCXX");
  assert.equal(trades.ticket.cta.label, "Trading Paused");

  const deposits = paused({ staking_paused: true });
  assert.equal(deposits.row.paused, true);
  assert.match(deposits.form(true).explain, /^SPCXX deposits and withdrawals are paused for now\./);
  assert.equal(deposits.ticket.cta.label, "Buy");
});

test("a token amount drops trailing zeros and counts a long run of zeros in subscript", () => {
  assert.equal(qty(10), "10");
  assert.equal(qty(1234.56789), "1,234.5679");
  assert.equal(qty(0.5), "0.5");
  assert.equal(qty(0.0012345), "0.001235");
  assert.equal(qty(0.0001), "0.0001");
  assert.equal(qty(0.00001234), "0.0₄1234");
  assert.equal(qty(-0.000000123), "-0.0₆123");
  assert.equal(qty(0), "0");
});
