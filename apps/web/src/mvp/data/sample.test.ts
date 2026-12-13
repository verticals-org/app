// Run with: node --test apps/web/src/mvp/data/sample.test.ts
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";

import { positionView } from "../view.ts";
import { createSampleMarket, poolBuy, poolSell } from "./sample.ts";
import { type Amount, type QuoteRequest, TOO_SMALL, USDC_MINT } from "./types.ts";

const T = Date.UTC(2026, 10, 9, 12);
const at = (ms: number) => createSampleMarket(() => ms);
const units = (value: Amount) => Number(value.amount) / 10 ** value.decimals;
const stockUsd = (split: { tvl: { backing: Amount; usd: { value: string | null } } }) =>
  Number(split.tvl.usd.value) / units(split.tvl.backing);

test("every split's verticals make up exactly one stock, at the price its backing shows", () => {
  for (let i = 0; i < 300; i += 7) {
    for (const split of at(T + i * 1000).getSnapshot().splits) {
      const weights = split.verticals.reduce((sum, v) => sum + Number(v.weight), 0);
      assert.ok(Math.abs(weights - 1) < 1e-9, `${split.id} weights add to ${weights}`);
      const sets = split.verticals.reduce((sum, v) => sum + Number(v.price_usd.value), 0);
      const n = Number(split.n_per_token);
      assert.ok(
        Math.abs((sets * n) / stockUsd(split) - 1) < 1e-6,
        `${split.id}: ${n} sets cost ${sets * n}, the stock ${stockUsd(split)}`,
      );
      // The API's rule: TVL in USD is the backing at the backing's own price.
      const own = Number(split.backing.price_usd.value);
      assert.ok(Math.abs(own / stockUsd(split) - 1) < 1e-9, `${split.id} backing at ${own}`);
    }
  }
});

test("the tape lists one trade per tick at most, newest first, and repeats for the same clock", () => {
  const { trades } = at(T).getSnapshot();
  assert.ok(trades.length >= 6, `only ${trades.length} trades`);
  for (let i = 1; i < trades.length; i++) {
    assert.ok(trades[i - 1]!.block_time > trades[i]!.block_time, "newest first, one per tick");
  }
  assert.ok(trades[0]!.block_time <= T);
  assert.deepEqual(at(T).getSnapshot().trades, trades);
});

test("a day of hourly candles runs oldest first and ends on the live price; none is filled", async () => {
  const market = at(T + 1234);
  const { splits } = market.getSnapshot();
  const star = splits.find((split) => split.id === "SPCX")!.verticals[0]!;
  const day = 86_400_000;
  const candles = await market.candles({
    split: "SPCX",
    vertical: 0,
    interval: "1h",
    from: T - day,
    to: T + 1234,
    usd: true,
    fill: true,
  });
  assert.equal(candles.length, 25);
  assert.equal(candles[0]!.bucket, T - day);
  for (let i = 1; i < candles.length; i++)
    assert.equal(candles[i]!.bucket - candles[i - 1]!.bucket, 3_600_000);
  // Every simulated hour trades, so asking for gap-free candles changes nothing.
  assert.ok(candles.every((candle) => !candle.filled));
  for (const candle of candles) {
    assert.ok(
      Number(candle.low) <= Number(candle.open) && Number(candle.open) <= Number(candle.high),
    );
    assert.ok(
      Number(candle.usd_low) <= Number(candle.usd_close) &&
        Number(candle.usd_close) <= Number(candle.usd_high),
    );
  }
  assert.equal(Number(candles.at(-1)!.usd_close), Number(star.price_usd.value));
});

test("the demo account starts worth about $6,333 at the seed prices", () => {
  // Worked by hand at the seed prices: $1,881.18 cash, $2,568.58 in STARLINK, AWS and DATA CENTER,
  // $1,365.43 of stock in the wallet, and $517.86 staked in SPCX and NVDA with their fees.
  const total = at(Date.UTC(2026, 10, 6)).getSnapshot().totalUsd!;
  assert.ok(Math.abs(total / 6333.05 - 1) < 0.01, `total ${total}`);
});

test("subscribers hear every tick until they leave", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let clock = T;
  const market = createSampleMarket(() => clock);
  let heard = 0;
  const leave = market.subscribe(() => heard++);
  const ticks = (n: number) => {
    for (let i = 0; i < n; i++) {
      clock += 1200;
      t.mock.timers.tick(1200);
    }
  };
  ticks(3);
  assert.equal(heard, 3);
  leave();
  ticks(3);
  assert.equal(heard, 3);
});

test("a trade's dollar amount holds still as it ages down the tape", () => {
  const usd = (ms: number) => {
    const { splits, trades } = at(ms).getSnapshot();
    const byId = new Map(splits.map((split) => [split.id, split]));
    return new Map(
      trades.map((trade) => [
        trade.signature,
        (units(trade.gross_backing) * stockUsd(byId.get(trade.split)!)).toFixed(2),
      ]),
    );
  };
  const before = usd(T);
  const after = usd(T + 6000);
  const both = [...before.keys()].filter((key) => after.has(key));
  assert.ok(both.length > 0, "some trades are on both tapes");
  for (const key of both) assert.equal(after.get(key), before.get(key), key);
});

const stakeOf = (market: ReturnType<typeof at>, split: string) =>
  market.getSnapshot().wallet!.stakes.find((stake) => stake.split === split);

test("the demo wallet holds 1.5 SPCX and a 2 SPCX deposit with 30 days of fees in it", () => {
  const market = at(T);
  const wallet = market.getSnapshot().wallet!;
  assert.equal(units(wallet.tokens.SPCX!), 1.5);
  assert.equal(units(wallet.usdc), 1881.18);
  const stake = stakeOf(market, "SPCX")!;
  assert.equal(units(stake.deposited!), 2);
  // About 11.9% a year for 30 days: 2 × (1.119^(30/365) − 1) ≈ 0.0186.
  const fees = units(stake.fees!);
  assert.ok(fees > 0.018 && fees < 0.019, `fees ${fees}`);
  assert.ok(units(stake.lp) > 0);
  assert.equal(stake.receipt, null);
  // The Stocks it holds verticals or LP shares of.
  assert.deepEqual([...wallet.accounts].sort(), ["AMZN", "NVDA", "SPCX"]);
});

const SPCX = (tokens: number) => BigInt(Math.round(tokens * 1e8));
const stakeQuote = (market: ReturnType<typeof at>, tokens: number) =>
  market.quote({ split: "SPCX", action: "stake_position", amount: SPCX(tokens), slippage_bps: 50 });
/** Vertical tokens, per index, in SPCX at the split's prices. */
const inStock = (market: ReturnType<typeof at>, tokens: Amount[]) => {
  const split = market.getSnapshot().splits.find((each) => each.id === "SPCX")!;
  return tokens.reduce(
    (sum, each, i) => sum + units(each) * Number(split.verticals[i]!.price_backing),
    0,
  );
};
/** SPCX per share: what the deposit holds in the pool. */
const perShare = (stake: NonNullable<ReturnType<typeof stakeOf>>) =>
  units(stake.value) / units(stake.lp);

test("a deposit joins the pool at its mix: its shares and what comes back are worth all of it", async () => {
  const market = at(T);
  const per = perShare(stakeOf(market, "SPCX")!);
  for (const tokens of [1, 50_000]) {
    const quote = await stakeQuote(market, tokens);
    assert.equal(units(quote.input_amount), tokens);
    const lp = units(quote.lp!);
    assert.equal(units(quote.output_amount), lp);
    const back = inStock(market, quote.receipts!.credits);
    assert.ok(back > 0 && back < tokens, `${back} back of ${tokens}`);
    // No price impact at any size: it joins at the mix.
    assert.ok(Math.abs((lp * per + back) / tokens - 1) < 1e-6, `worth ${lp * per + back}`);
    assert.ok(Math.abs(units(quote.min_out!) / lp - 0.995) < 1e-6);
  }
});

const unstakeQuote = (market: ReturnType<typeof at>, lp: bigint) =>
  market.quote({ split: "SPCX", action: "unstake_position", amount: lp, slippage_bps: 50 });

test("withdrawing all of a deposit pays its value: whole sets as SPCX, the rest as verticals", async () => {
  const market = at(T);
  const stake = stakeOf(market, "SPCX")!;
  const quote = await unstakeQuote(market, stake.lp.amount);
  assert.deepEqual(quote.lp, stake.lp);
  const payout = units(quote.output_amount);
  assert.equal(units(quote.payout!), payout);
  const left = inStock(market, quote.receipts!.credits);
  assert.ok(left > 0, "the mix leaves some verticals over");
  assert.ok(
    Math.abs((payout + left) / units(stake.value) - 1) < 1e-6,
    `${payout} + ${left} for ${units(stake.value)}`,
  );
  assert.ok(Math.abs(units(quote.min_out!) / payout - 0.995) < 1e-6);
});

test("a withdrawal may finish whole sets with the wallet's own verticals: more SPCX, the same worth", async () => {
  const market = at(T);
  const stake = stakeOf(market, "SPCX")!;
  const alone = await unstakeQuote(market, stake.lp.amount);
  // The STARLINK the pool is shortest of, and none of the others.
  const short = alone.receipts!.credits.findIndex((each) => !each.amount);
  const uses = alone.receipts!.credits.map((_, i) => (i === short ? STAR(1) : BigInt(0)));
  const quote = await market.quote({
    split: "SPCX",
    action: "unstake_position",
    amount: stake.lp.amount,
    slippage_bps: 50,
    receipts: uses,
  });
  assert.deepEqual(
    quote.receipts!.debits.map((each) => each.amount),
    uses,
  );
  // One more of the vertical it is short of makes 1/100 more of a Stock.
  assert.ok(Math.abs(units(quote.output_amount) - units(alone.output_amount) - 0.01) < 1e-6);
  const worth = units(quote.output_amount) + inStock(market, quote.receipts!.credits);
  const used = inStock(market, quote.receipts!.debits);
  assert.ok(Math.abs((worth - used) / units(stake.value) - 1) < 1e-6, `${worth} for ${used} more`);
});

// An order signs its floor now and lands on whatever the market is a tick later, at `later`.
async function land(
  t: TestContext,
  action: "stake_position" | "unstake_position",
  amount: (market: ReturnType<typeof at>) => bigint,
  later = T + 1200,
) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let clock = T;
  const market = createSampleMarket(() => clock);
  const before = market.getSnapshot();
  const pending = market.execute({
    split: "SPCX",
    action,
    amount: amount(market),
    slippage_bps: 50,
  });
  clock = later;
  t.mock.timers.tick(1200);
  return { market, before, filled: await pending };
}

/** Tokens of a vertical the wallet holds. */
const tokensOf = (snapshot: ReturnType<ReturnType<typeof at>["getSnapshot"]>, vertical: number) =>
  snapshot.positions
    .filter((each) => each.split === "SPCX" && each.vertical === vertical)
    .reduce((sum, each) => sum + units(each.tokens), 0);
/** What each vertical the wallet holds grew by between two snapshots, in SPCX. */
const grew = (
  before: ReturnType<ReturnType<typeof at>["getSnapshot"]>,
  after: ReturnType<ReturnType<typeof at>["getSnapshot"]>,
) =>
  after.splits
    .find((split) => split.id === "SPCX")!
    .verticals.reduce(
      (sum, vertical, i) =>
        sum + (tokensOf(after, i) - tokensOf(before, i)) * Number(vertical.price_backing),
      0,
    );

test("a deposit lands a tick later: the SPCX leaves the wallet for a position and verticals worth the same", async (t) => {
  const { market, before, filled } = await land(t, "stake_position", () => SPCX(1));
  assert.deepEqual(filled, { signature: null });
  const after = market.getSnapshot();
  assert.equal(units(after.wallet!.tokens.SPCX!), 0.5);
  const back = grew(before, after);
  assert.ok(back > 0, "some verticals came back");
  const stake = stakeOf(market, "SPCX")!;
  // Only the part the pool took counts as deposited.
  assert.ok(Math.abs(units(stake.deposited!) + back - 3) < 1e-3, `${units(stake.deposited!)}`);
  // The 2 SPCX already in have earned fees; the new one has none yet.
  const worth = units(stake.value) + back;
  assert.ok(worth > 3 * 0.99 && worth < 3.03, `${worth}`);
});

test("withdrawing all of a deposit ends it: SPCX back in the wallet, the rest as verticals", async (t) => {
  const { market, before, filled } = await land(
    t,
    "unstake_position",
    (m) => stakeOf(m, "SPCX")!.lp.amount,
  );
  assert.deepEqual(filled, { signature: null });
  assert.equal(stakeOf(market, "SPCX"), undefined);
  const after = market.getSnapshot();
  const value = units(before.wallet!.stakes.find((stake) => stake.split === "SPCX")!.value);
  const back = units(after.wallet!.tokens.SPCX!) - 1.5;
  // The verticals paid out join the wallet's positions, beside the STARLINK it held already.
  const left = grew(before, after);
  assert.ok(left > 0, "some verticals came back");
  assert.ok(Math.abs((back + left) / value - 1) < 0.005, `${back} + ${left} back for ${value}`);
  assert.equal(after.activity![0]!.kind, "unstaked");
});

test("withdrawing half the shares halves the deposit and what it cost", async (t) => {
  // The demo's 2 SPCX went in 30 days ago, at that day's price.
  const then = stockUsd(at(T - 30 * 86_400_000).getSnapshot().splits[0]!);
  const before = stakeOf(at(T), "SPCX")!;
  const cost = before.costUsd!;
  assert.ok(Math.abs(cost / (2 * then) - 1) < 0.003, `cost ${cost} at $${then}`);
  const { market, filled } = await land(
    t,
    "unstake_position",
    (m) => stakeOf(m, "SPCX")!.lp.amount / BigInt(2),
  );
  assert.deepEqual(filled, { signature: null });
  const stake = stakeOf(market, "SPCX")!;
  assert.equal(units(stake.deposited!), 1);
  // Half the shares in base units, so a hair off half the float.
  assert.ok(Math.abs(stake.costUsd! / (cost / 2) - 1) < 1e-6);
});

test("a deposit that would land below its floor is cancelled and nothing moves", async (t) => {
  // Find a later moment when 1 SPCX buys over 0.5% fewer shares: fees and the mix both move it.
  const shares = async (ms: number) => units((await stakeQuote(at(ms), 1)).lp!);
  const now = await shares(T);
  let later = T;
  while ((await shares(later)) / now > 0.994) later += 3_600_000;
  const { market, before, filled } = await land(t, "stake_position", () => SPCX(1), later);
  assert.equal(filled, null);
  assert.deepEqual(market.getSnapshot().wallet!.tokens, before.wallet!.tokens);
  assert.equal(units(stakeOf(market, "SPCX")!.deposited!), 2);
});

test("with no Stock to stake, a tap buys 1 SPCX at its price in USDC", () => {
  const market = at(T);
  const { wallet, splits } = market.getSnapshot();
  const price = stockUsd(splits.find((split) => split.id === "SPCX")!);
  market.buyStock!("SPCX", SPCX(1));
  const after = market.getSnapshot().wallet!;
  assert.equal(units(after.tokens.SPCX!), 2.5);
  assert.ok(Math.abs(units(wallet!.usdc) - units(after.usdc) - price) < 0.01);
});

test("the demo account holds STARLINK, AWS and DATA CENTER at what it paid for them", () => {
  const { positions } = at(T).getSnapshot();
  const held = positions.map((each) => [
    `${each.split}/${each.vertical}`,
    units(each.tokens),
    each.costUsd,
    // The canvas seed: STARLINK bought for $1,180.20 when SPCX was $146.20, so 8.0725 SPCX.
    Number(units(each.costBacking!).toFixed(4)),
    // $1,180.20 less the 0.5% fee buys 1,400 tokens at $0.838785 each.
    Number(each.entryUsd!.toFixed(6)),
  ]);
  assert.deepEqual(held, [
    ["SPCX/0", 1400, 1180.2, 8.0725, 0.838785],
    ["AMZN/0", 760, 842.1, 3.4011, 1.102486],
    ["NVDA/0", 250, 470.3, 2.2502, 1.871794],
  ]);
});

test("one split's tape lists five or more of its own trades, newest first, as of the snapshot", () => {
  const market = at(T + 700);
  const trades = market.trades("SPCX")!;
  assert.ok(trades.length >= 5, `only ${trades.length} trades`);
  for (const trade of trades) assert.equal(trade.split, "SPCX");
  for (let i = 1; i < trades.length; i++)
    assert.ok(trades[i - 1]!.block_time > trades[i]!.block_time, "newest first");
  assert.ok(trades[0]!.block_time <= market.getSnapshot().at);
  assert.deepEqual(market.trades("SPCX"), trades);
  assert.deepEqual(market.trades("nope"), []);
});

// The trading model's invariant: the product of every holding, each to the power of its opening weight.
const invariant = (n: number[], w0: number[]) =>
  n.reduce((total, each, i) => total * each ** w0[i]!, 1);

test("a buy or a sell never lowers the pool's invariant", () => {
  const pools = [
    { n: [100, 200, 300], w0: [0.5, 0.3, 0.2] },
    { n: [5_000, 80_000], w0: [0.9, 0.1] },
    { n: [40, 40, 40, 40], w0: [0.25, 0.25, 0.25, 0.25] },
  ];
  for (const { n, w0 } of pools) {
    const start = invariant(n, w0);
    for (let k = 0; k < n.length; k++) {
      for (const size of [0.001, 1, 25, 400]) {
        // A buy puts `size` full sets in and takes `out` of vertical k back out.
        const out = poolBuy(n, w0, k, size);
        assert.ok(out > size, `a buy gets more than the sets it paid for (${out} for ${size})`);
        const bought = n.map((each, j) => each + size - (j === k ? out : 0));
        assert.ok(invariant(bought, w0) >= start * (1 - 1e-12), `buy ${size} of ${k}`);
        // A sell puts `size` of vertical k in and merges `sets` full sets back out.
        const sets = poolSell(n, w0, k, size);
        assert.ok(
          sets > 0 && sets < size,
          `a sell gets fewer sets than tokens (${sets} for ${size})`,
        );
        const sold = n.map((each, j) => each + (j === k ? size : 0) - sets);
        assert.ok(invariant(sold, w0) >= start, `sell ${size} of ${k}`);
      }
    }
  }
});

const STAR = (tokens: number) => BigInt(Math.round(tokens * 1e6));
// A Buy or Sell of STARLINK, the first SPCX vertical.
const order = (
  action: "buy" | "sell",
  amount: bigint,
  input: "usdc" | "backing",
  slippage_bps = 50,
): QuoteRequest => ({
  split: "SPCX",
  action,
  vertical: 0,
  amount,
  exact: "in",
  ...(input === "usdc" && { [action === "buy" ? "input_mint" : "output_mint"]: USDC_MINT }),
  slippage_bps,
});

// A market whose clock stands still unless an order is sent with a later landing time.
function trading(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let clock = T;
  const market = createSampleMarket(() => clock);
  // The order signs its floor now and lands a tick later, on the market as it is at `later`.
  const send = (request: QuoteRequest, later = clock) => {
    const pending = market.execute(request);
    clock = later;
    t.mock.timers.tick(1200);
    return pending;
  };
  // The market moves on with no order in flight.
  const wait = (ms: number) => {
    clock += ms;
  };
  return { market, send, wait };
}

const starOf = (market: ReturnType<typeof at>) =>
  market.getSnapshot().positions.find((each) => each.split === "SPCX" && each.vertical === 0);

test("paying with the Stock takes SPCX, not USDC; selling for the Stock pays SPCX", async (t) => {
  const { market, send } = trading(t);
  const start = market.getSnapshot();
  const weight = Number(start.splits[0]!.verticals[0]!.weight);
  const usdc = start.wallet!.usdc;

  assert.deepEqual(await send(order("buy", SPCX(1), "backing")), { signature: null });
  let wallet = market.getSnapshot().wallet!;
  assert.equal(units(wallet.tokens.SPCX!), 0.5);
  assert.deepEqual(wallet.usdc, usdc);
  // 1 SPCX less the 0.5% fee is 0.995 full sets: 99.5 of each vertical, swapped into STARLINK
  // at its share of the stock. A $40M pool barely moves for it.
  const bought = units(starOf(market)!.tokens) - 1400;
  assert.ok(Math.abs(bought / ((0.995 * 100) / weight) - 1) < 1e-4, `bought ${bought}`);

  assert.deepEqual(await send(order("sell", STAR(100), "backing")), { signature: null });
  wallet = market.getSnapshot().wallet!;
  assert.deepEqual(wallet.usdc, usdc);
  assert.ok(Math.abs(units(starOf(market)!.tokens) - (1300 + bought)) < 1e-6);
  // 100 STARLINK merge back into about 100 × its share of a stock, less the fee.
  const back = units(wallet.tokens.SPCX!) - 0.5;
  assert.ok(Math.abs(back / ((weight * 0.995 * 100) / 100) - 1) < 1e-4, `got ${back} SPCX`);
});

test("$100 of a new vertical in USDC, sold back in full, returns $100 less two fees", async (t) => {
  const { market, send } = trading(t);
  const cash = () => units(market.getSnapshot().wallet!.usdc);
  // LAUNCH, SpaceX's second vertical, which the demo account does not hold.
  const launch = (action: "buy" | "sell", amount: bigint): QuoteRequest => ({
    ...order(action, amount, "usdc"),
    vertical: 1,
  });
  assert.deepEqual(await send(launch("buy", BigInt(100e6))), { signature: null });
  assert.equal(cash(), 1781.18);
  const held = market.getSnapshot().positions[0]!;
  assert.deepEqual([held.split, held.vertical, held.costUsd], ["SPCX", 1, 100]);

  assert.deepEqual(await send(launch("sell", held.tokens.amount)), { signature: null });
  assert.equal(market.getSnapshot().positions.length, 3);
  // A $40M pool takes well under a cent of impact on $100 each way.
  const back = cash() - 1781.18;
  assert.ok(Math.abs(back - 100 * 0.995 * 0.995) < 0.01, `got $${back} back`);
});

test("a Buy that would land below its Minimum Received is cancelled and nothing moves", async (t) => {
  // $100 of STARLINK with a 0.1% limit. Find a later tick when $100 buys over 0.1% less.
  const buy = order("buy", BigInt(100e6), "usdc", 10);
  const out = async (ms: number) => units((await at(ms).quote(buy)).combined!.output_amount);
  const floor = units((await at(T).quote(buy)).combined!.min_out);
  assert.ok(Math.abs(floor / (await out(T)) - 0.999) < 1e-6, "the floor is 0.1% under the quote");
  let later = T + 1200;
  while ((await out(later)) >= floor) later += 1200;

  const { market, send } = trading(t);
  const before = market.getSnapshot();
  assert.equal(await send(buy, later), null);
  const after = market.getSnapshot();
  assert.deepEqual(after.wallet!.usdc, before.wallet!.usdc);
  assert.deepEqual(after.wallet!.tokens, before.wallet!.tokens);
  assert.deepEqual(after.positions, before.positions);
});

test("adding to a position averages its entry over both Buys, by the dollars each paid", async (t) => {
  const { market, send, wait } = trading(t);
  // LAUNCH, which the demo account does not hold: $100 now and $300 a week later.
  const launch = (amount: bigint): QuoteRequest => ({
    ...order("buy", amount, "usdc"),
    vertical: 1,
  });
  const mid = () => Number(market.getSnapshot().splits[0]!.verticals[1]!.price_usd.value);
  const first = mid();
  assert.deepEqual(await send(launch(BigInt(100e6))), { signature: null });
  wait(7 * 86_400_000);
  const second = mid();
  assert.ok(Math.abs(second / first - 1) > 0.01, `LAUNCH moved from ${first} to ${second}`);
  assert.deepEqual(await send(launch(BigInt(300e6))), { signature: null });

  const held = market.getSnapshot().positions[0]!;
  assert.deepEqual([held.split, held.vertical, held.costUsd], ["SPCX", 1, 400]);
  // $99.50 and $298.50 after the fee, each at that day's price: the dollar-weighted
  // harmonic mean. A $40M pool takes well under 0.01% of impact on these.
  const tokens = 99.5 / first + 298.5 / second;
  assert.ok(Math.abs(units(held.tokens) / tokens - 1) < 1e-4, `${units(held.tokens)} tokens`);
  assert.ok(Math.abs(held.entryUsd! / (398 / tokens) - 1) < 1e-4, `entry ${held.entryUsd}`);
});

test("selling part of a position keeps its entry: the cost left and the P&L follow the share kept", async (t) => {
  const { market, send } = trading(t);
  // The demo account's 1,400 STARLINK cost $1,180.20. Selling 400 keeps 5/7 of it: $843.00.
  assert.deepEqual(await send(order("sell", STAR(400), "usdc")), { signature: null });
  const star = starOf(market)!;
  assert.equal(units(star.tokens), 1000);
  assert.ok(Math.abs(star.costUsd! - 843) < 1e-9, `cost ${star.costUsd}`);
  assert.equal(Number(star.entryUsd!.toFixed(6)), 0.838785);
  // At $0.90 the 1,000 left are worth $900.00: $57.00 over what they cost.
  const split = structuredClone(market.getSnapshot().splits[0]!);
  split.verticals[0]!.price_usd = { value: "0.9", priceAsOf: T, stale: false };
  const card = positionView(star, [split])!;
  assert.deepEqual([card.valueText, card.pnlText], ["$900.00", "+$57.00 (+6.8%)"]);
});

test("the wallet's activity starts with the demo's Buys and stakes and puts each order on top", async (t) => {
  const { market, send } = trading(t);
  const read = () =>
    market
      .getSnapshot()
      .activity!.map((each) =>
        each.kind === "traded"
          ? `${each.side} ${each.split}/${each.vertical} ${each.usd!.toFixed(2)}`
          : each.kind === "sold"
            ? `sold ${each.split} ${each.usd!.toFixed(2)}`
            : `${each.kind} ${units(each.backing_amount)} ${each.split}`,
      );
  // The canvas seed, newest first: NVDA staked 12 days ago, DATA CENTER bought 16 days ago,
  // AWS 19, STARLINK 28, and SPCX staked 30 days ago.
  assert.deepEqual(read(), [
    "staked 1 NVDA",
    "buy NVDA/0 470.30",
    "buy AMZN/0 842.10",
    "buy SPCX/0 1180.20",
    "staked 2 SPCX",
  ]);

  const launch = (action: "buy" | "sell", amount: bigint): QuoteRequest => ({
    ...order(action, amount, "usdc"),
    vertical: 1,
  });
  assert.deepEqual(await send(launch("buy", BigInt(100e6))), { signature: null });
  const bought = market.getSnapshot().positions[0]!.tokens;
  const top = market.getSnapshot().activity![0]!;
  assert.ok(top.kind === "traded");
  assert.deepEqual(top.tokens, bought);
  assert.equal(top.block_time, T);

  assert.deepEqual(await send(launch("sell", bought.amount)), { signature: null });
  assert.deepEqual(
    await send({ split: "SPCX", action: "stake_position", amount: SPCX(0.5), slippage_bps: 50 }),
    { signature: null },
  );
  // $100 sold straight back is $100 less two fees, give or take a cent of impact.
  assert.deepEqual(read().slice(0, 3), [
    "staked 0.5 SPCX",
    "sell SPCX/1 99.00",
    "buy SPCX/1 100.00",
  ]);
  assert.equal(read().length, 8);
});

// A deposit hands back verticals beside the 1,400 STARLINK the demo wallet holds; Sell All asks for them all.
async function afterDeposit(t: TestContext) {
  const { market, send } = trading(t);
  await send({ split: "SPCX", action: "stake_position", amount: SPCX(1), slippage_bps: 50 });
  const { splits, positions } = market.getSnapshot();
  const held = splits[0]!.verticals.map(
    (_, i) =>
      positions.find((each) => each.split === "SPCX" && each.vertical === i)?.tokens.amount ??
      BigInt(0),
  );
  const sellAll = (receipts: bigint[]): QuoteRequest => ({
    split: "SPCX",
    action: "sell",
    amount: BigInt(0),
    receipts,
    slippage_bps: 50,
  });
  return { market, send, held, sellAll };
}

test("Sell All sells every SPCX vertical in one order: whole sets at par, the rest to the pool", async (t) => {
  const { market, send, held, sellAll } = await afterDeposit(t);
  const quote = await market.quote(sellAll(held));
  const least = held.reduce((min, each) => (each < min ? each : min));
  assert.equal(quote.receipts!.sets.amount, (least * BigInt(1e8)) / BigInt(100e6));
  // The fee is on the pool's part alone.
  const fee = units(quote.fees.fee_total);
  assert.ok(Math.abs(fee / (units(quote.receipts!.curve) * 0.005) - 1) < 1e-3, `fee ${fee}`);

  const before = units(market.getSnapshot().wallet!.tokens.SPCX!);
  assert.deepEqual(await send(sellAll(held)), { signature: null });
  const after = market.getSnapshot();
  assert.deepEqual(
    after.positions.filter((each) => each.split === "SPCX"),
    [],
  );
  const got = units(after.wallet!.tokens.SPCX!) - before;
  assert.ok(Math.abs(got - units(quote.output_amount)) < 1e-6, `got ${got}`);
  assert.equal(after.activity![0]!.kind, "sold");
});

test("a Sell All the pool is too small for sells the whole sets only; with none, it says so", async (t) => {
  const { market, sellAll } = await afterDeposit(t);
  const verticals = market.getSnapshot().splits[0]!.verticals.length;
  const each = (tokens: number) => Array.from({ length: verticals }, () => STAR(tokens));
  // 0.01 STARLINK over one whole set is under the pool's 0.001 SPCX.
  const sets = await market.quote(sellAll(each(100).map((all, i) => (i ? all : all + STAR(0.01)))));
  assert.equal(units(sets.output_amount), 1);
  assert.equal(units(sets.fees.fee_total), 0);
  assert.deepEqual(
    sets.receipts!.debits.map((all) => all.amount),
    each(100),
  );
  await assert.rejects(
    market.quote(sellAll(each(0).map((none, i) => (i ? none : STAR(0.01))))),
    (error: { code?: string }) => error.code === TOO_SMALL,
  );
});

// A stand-in for localStorage.
function memory() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

test("the account outlives a reload: a new market on the same storage reads it back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const storage = memory();
  const market = createSampleMarket(() => T, storage);
  const pending = market.execute({
    split: "SPCX",
    action: "stake_position",
    amount: SPCX(1),
    slippage_bps: 50,
  });
  t.mock.timers.tick(1200);
  assert.deepEqual(await pending, { signature: null });
  const reloaded = createSampleMarket(() => T, storage).getSnapshot();
  assert.equal(units(reloaded.wallet!.tokens.SPCX!), 0.5);
  assert.deepEqual(reloaded.wallet, market.getSnapshot().wallet);
  assert.deepEqual(reloaded.activity, market.getSnapshot().activity);
});

test("an account saved before deposits stopped keeping verticals aside starts again from the demo account", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const storage = memory();
  const market = createSampleMarket(() => T, storage);
  const pending = market.execute({
    split: "SPCX",
    action: "stake_position",
    amount: SPCX(1),
    slippage_bps: 50,
  });
  t.mock.timers.tick(1200);
  await pending;
  // The same account under the key it was saved with before the bump.
  storage.items.set("verticals-sample-2", storage.items.get("verticals-sample-3")!);
  storage.items.delete("verticals-sample-3");
  const reloaded = createSampleMarket(() => T, storage).getSnapshot();
  const demo = createSampleMarket(() => T, memory()).getSnapshot();
  assert.deepEqual(reloaded.wallet, demo.wallet);
  assert.deepEqual(reloaded.activity, demo.activity);
});

test("unreadable, malformed or blocked storage starts from the demo account, and orders still work", () => {
  const blocked = () => {
    throw new Error("blocked");
  };
  for (const storage of [
    { getItem: () => "{not json", setItem() {} },
    { getItem: () => JSON.stringify({ cash: "lots" }), setItem() {} },
    { getItem: blocked, setItem: blocked },
  ]) {
    const market = createSampleMarket(() => T, storage);
    assert.equal(units(market.getSnapshot().wallet!.usdc), 1881.18);
    market.buyStock!("SPCX", SPCX(1));
    assert.equal(units(market.getSnapshot().wallet!.tokens.SPCX!), 2.5);
  }
});

test("an order in another tab reaches this one through the storage event", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const tab = new EventTarget();
  Object.assign(globalThis, { window: tab });
  try {
    const here = createSampleMarket(() => T, memory());
    let heard = 0;
    here.subscribe(() => heard++);
    const there = memory();
    createSampleMarket(() => T, there).buyStock!("SPCX", SPCX(1));
    const [[key, newValue]] = [...there.items];
    tab.dispatchEvent(Object.assign(new Event("storage"), { key, newValue }));
    assert.equal(heard, 1);
    assert.equal(units(here.getSnapshot().wallet!.tokens.SPCX!), 2.5);
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("one split's tape is the same list until the snapshot moves", () => {
  let clock = T;
  const market = createSampleMarket(() => clock);
  const first = market.trades("SPCX");
  assert.equal(market.trades("SPCX"), first);
  assert.notEqual(market.trades("NVDA"), first);
  clock += 1200;
  assert.notEqual(market.trades("SPCX"), first);
});

test("while watched, the snapshot moves on the clock's tick and tells its listeners; unwatched, it follows the clock", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let clock = T;
  const market = createSampleMarket(() => clock);
  let heard = 0;
  const leave = market.subscribe(() => heard++);
  const first = market.getSnapshot();
  clock += 1200;
  // Past a tick boundary but before the tick: no one was told, so nothing new to read.
  assert.equal(market.getSnapshot(), first);
  t.mock.timers.tick(1200);
  assert.equal(heard, 1);
  const second = market.getSnapshot();
  assert.equal(second.at, T + 1200);
  assert.equal(market.getSnapshot(), second);
  leave();
  clock += 1200;
  assert.equal(market.getSnapshot().at, T + 2400);
});
