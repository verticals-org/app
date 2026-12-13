// Real mode's receipt markets: the API's reads as the screens see them, and its orders.
import assert from "node:assert/strict";
import { test } from "node:test";

import { withCosts } from "./real.ts";
import {
  type ReceiptEntry,
  type ReceiptPosition,
  type ReceiptStats,
  receiptEntry,
  receiptHoldings,
  receiptOrders,
  receiptSplit,
  receiptStakes,
  receiptTrade,
  wholeSets,
} from "./receipt.ts";
import { type Quote, type QuoteRequest, TEST_USD, TOO_SMALL, USDC } from "./types.ts";

const MARKET = "nAmUQjXoeq9gNgML8eutgcLsPALWC4NVEuNPgm88hMT";
const six = (value: number) => BigInt(Math.round(value * 1e6));
const amount = (value: number) => ({ amount: six(value), decimals: 6 });

/** Two verticals, 100 of each to a Stock; the first is worth 0.006 of it and the second 0.004. */
const market = {
  market: MARKET,
  name: "GOOGLX",
  backing_mint: "mint",
  backing_decimals: 6,
  receipt_decimals: 6,
  atom_asset: BigInt(1),
  atom_v: BigInt(100),
  seq: BigInt(9),
  lp_fee_backing: six(5),
  listed: true,
  paused: false,
  staking_paused: false,
  trading_paused: true,
  verticals: [
    {
      index: 0,
      name: "Search",
      symbol: "SRCH",
      price: "0.006",
      reserves: six(1000),
      weight_ppm: 500_000,
      receipts: six(1),
    },
    {
      index: 1,
      name: "Cloud",
      symbol: "CLD",
      price: "0.004",
      reserves: six(2000),
      weight_ppm: 500_000,
      receipts: six(1),
    },
  ],
} as unknown as Parameters<typeof receiptSplit>[0];

const execution = (fields: object) => ({
  backing_in: BigInt(0),
  backing_out: BigInt(0),
  complete_sets: BigInt(0),
  curve_sets: BigInt(0),
  fee_pot_in: BigInt(0),
  fee_pot_out: BigInt(0),
  fee_total: BigInt(0),
  lp_fee_accrued: BigInt(0),
  protocol_fee: BigInt(0),
  receipt_credits: [BigInt(0), BigInt(0)],
  receipt_debits: [BigInt(0), BigInt(0)],
  shares_burned: BigInt(0),
  shares_minted: BigInt(0),
  ...fields,
});

/** One of the wallet's entries: what it moved of each vertical, at the prices then. */
function entry(
  seq: number,
  action: string,
  fields: object,
  { usd = "200", flow = 0 }: { usd?: string | null; flow?: number } = {},
) {
  const done = execution(fields);
  return {
    market: MARKET,
    owner: "me",
    action,
    execution: done,
    seq: BigInt(seq),
    slot: seq,
    block_time: seq * 1000,
    event_index: 0,
    signature: `sig${seq}`,
    backing_decimals: 6,
    usd_per_backing: usd,
    backing_in_usd: null,
    backing_out_usd: null,
    lp_cash_flow: six(flow),
    verticals: ["0.006", "0.004"].map((mark_price, index) => ({
      index,
      mark_price,
      credit: done.receipt_credits[index],
      debit: done.receipt_debits[index],
    })),
  } as unknown as ReceiptEntry;
}

const position = (fields: object = {}) =>
  ({
    market: MARKET,
    lp_shares: amount(1),
    lp_value: amount(2),
    lp_fee_pot_value: amount(0.02),
    cash_flow: { lp: -six(2), receipts: BigInt(0), through_seq: BigInt(9) },
    wallet_seq: BigInt(9),
    receipt_balances: [six(30), BigInt(0)],
    ...fields,
  }) as unknown as ReceiptPosition;

test("a receipt market reads as a split: its set size, prices, TVL and pauses", () => {
  const split = receiptSplit(market, null, 200);
  assert.equal(split.generation, "receipt");
  assert.equal(split.n_per_token, BigInt(100));
  // 1000 × 0.006 + 2000 × 0.004 in the pool, plus the 5 of fees in its pot.
  assert.equal(split.tvl.backing.amount, six(19));
  assert.equal(split.tvl.usd.value, "3800");
  assert.deepEqual(
    split.verticals.map((each) => [each.weight, each.price_usd.value, each.mint]),
    [
      ["0.6", "1.2", null],
      ["0.4", "0.8", null],
    ],
  );
  assert.equal(split.status.trading_paused, true);
  // With no USD price, every USD figure says so.
  assert.equal(receiptSplit(market, null, null).tvl.usd.value, null);
});

test("a receipt market's 24H volumes are its stats', in the Stock: unknown without stats, a zero kept", () => {
  const stats = {
    verticals: [
      { index: 1, change_24h_pct: "-2.000000", volume_backing: amount(0) },
      { index: 0, change_24h_pct: "3.000000", volume_backing: amount(12.5) },
    ],
  } as unknown as ReceiptStats;
  assert.deepEqual(
    receiptSplit(market, stats, 200).verticals.map((each) => [
      each.change_24h_pct,
      each.volume_24h,
    ]),
    [
      ["3.000000", amount(12.5)],
      ["-2.000000", amount(0)],
    ],
  );
  assert.deepEqual(
    receiptSplit(market, null, 200).verticals.map((each) => each.volume_24h),
    [null, null],
  );
});

test("a wallet with verticals and no shares has holdings and no stake; with neither, nothing", () => {
  const dust = position({ lp_shares: amount(0), receipt_balances: [BigInt(1), BigInt(0)] });
  assert.deepEqual(receiptStakes([dust], []), []);
  assert.deepEqual(
    receiptHoldings(dust, 6).map((each) => [each.vertical, each.tokens.amount]),
    [[0, BigInt(1)]],
  );
  assert.deepEqual(receiptHoldings(position({ receipt_balances: [BigInt(0), BigInt(0)] }), 6), []);
});

test("a deposit's fees are the pot's growth: what it claims now, plus what exits took, less what it paid in", () => {
  const entries = [
    entry(5, "stake", { backing_in: six(3), fee_pot_in: six(0.01) }, { flow: -3 }),
    entry(9, "unstake", { backing_out: six(1), fee_pot_out: six(0.004) }, { usd: "210", flow: 1 }),
  ];
  const [stake] = receiptStakes([position()], entries);
  // 0.02 + 0.004 − 0.01, and 3 in at $200 less 1 out at $210.
  assert.equal(stake!.fees!.amount, six(0.014));
  assert.equal(stake!.costUsd, 3 * 200 - 210);
  assert.equal(stake!.deposited!.amount, six(2));
  // A fresh deposit claims a unit less of the pot than it paid in: rounding, not a loss.
  const paid = [entry(9, "stake", { fee_pot_in: six(0.02) + BigInt(1) }, { flow: -2 })];
  assert.equal(receiptStakes([position()], paid)[0]!.fees!.amount, BigInt(0));
});

test("what the API has not counted yet is null, never zero", () => {
  // The exit at 9 has moved the balance, and neither the cash flow nor the activity has it.
  const late = position({
    cash_flow: { lp: -six(3), receipts: BigInt(0), through_seq: BigInt(5) },
  });
  const [stake] = receiptStakes([late], [entry(5, "stake", { backing_in: six(3) }, { flow: -3 })]);
  assert.deepEqual([stake!.fees, stake!.deposited, stake!.costUsd], [null, null, null]);
  assert.deepEqual(receiptStakes([position()], null)[0]!.fees, null);
  // A deposit made with no USD price has no cost in USD, and keeps its fees.
  const [unpriced] = receiptStakes([position()], [entry(9, "stake", {}, { usd: null, flow: -2 })]);
  assert.deepEqual([unpriced!.costUsd, unpriced!.fees!.amount], [null, six(0.02)]);
});

test("costs follow every way verticals come and go: a Buy, back from a deposit, spent on an exit, Sell All", () => {
  const history = [
    // 1 Stock buys 160 Search; then a deposit hands 50 Cloud back, worth 0.2 of the Stock.
    entry(1, "buy_exact_in", {
      backing_in: six(1),
      fee_total: six(0.005),
      receipt_credits: [six(160), BigInt(0)],
    }),
    entry(
      2,
      "stake",
      { backing_in: six(3), receipt_credits: [BigInt(0), six(50)] },
      { flow: -2.8 },
    ),
    // Half the Search goes into an exit.
    entry(3, "unstake", { backing_out: six(1), receipt_debits: [six(80), BigInt(0)] }),
  ];
  const held = receiptHoldings(position({ receipt_balances: [six(80), six(50)] }), 6);
  const read = (entries: ReceiptEntry[]) =>
    withCosts(held, entries.map((each) => receiptEntry(each, 6)!).toReversed()).map((each) => [
      each.costBacking && Number(each.costBacking.amount) / 10 ** each.costBacking.decimals,
      each.costUsd,
    ]);
  assert.deepEqual(read(history), [
    [0.5, 100],
    [0.2, 40],
  ]);

  // Dust an exit left costs less than the Stock's base unit, and still more than nothing.
  const [dust] = withCosts(
    receiptHoldings(position({ receipt_balances: [BigInt(199), BigInt(0)] }), 6),
    [receiptEntry(entry(1, "unstake", { receipt_credits: [BigInt(199), BigInt(0)] }), 6)!],
  );
  const { amount: cost, decimals } = dust!.costBacking!;
  assert.ok(Math.abs(Number(cost) / 10 ** decimals / (0.000199 * 0.006) - 1) < 1e-6);

  const all = entry(4, "sell", {
    backing_out: six(0.9),
    fee_total: six(0.002),
    receipt_debits: [six(80), six(50)],
  });
  const sold = receiptEntry(all, 6)!;
  assert.ok(sold.kind === "sold");
  assert.deepEqual(
    sold.tokens.map((each) => each.amount),
    [six(80), six(50)],
  );
  // Everything sold: what is bought next starts a cost of its own.
  const again = entry(5, "buy_exact_in", {
    backing_in: six(2),
    receipt_credits: [six(80), BigInt(0)],
  });
  assert.deepEqual(read([...history, all, again])[0], [2, 400]);
});

test("a deposit and a withdrawal list as ones, a Sell of one vertical as a Sell, and sets minted as nothing", () => {
  const kinds = (action: string, fields: object) => receiptEntry(entry(1, action, fields), 6)?.kind;
  assert.equal(kinds("open", { backing_in: six(1) }), "staked");
  assert.equal(kinds("stake", { backing_in: six(1) }), "staked");
  assert.equal(kinds("unstake", { backing_out: six(1) }), "unstaked");
  assert.equal(kinds("sell", { receipt_debits: [BigInt(0), six(1)] }), "traded");
  assert.equal(kinds("deposit_sets", {}), undefined);
  assert.equal(kinds("redeem_sets", {}), undefined);
});

test("the tape shows Buys and one-vertical Sells, dated back from a slot whose time is known", () => {
  const head = { slot: 100, time: 1_000_000 };
  const print = (action: string, fields: object) =>
    receiptTrade({ ...entry(90, action, fields), slot: 90 } as never, 6, head);
  const sell = print("sell", {
    backing_out: six(0.995),
    fee_total: six(0.005),
    receipt_debits: [BigInt(0), six(250)],
  })!;
  assert.deepEqual(
    [sell.side, sell.vertical, sell.gross_backing.amount, sell.block_time],
    ["sell", 1, six(1), 1_000_000 - 4_000],
  );
  assert.equal(print("sell", { receipt_debits: [six(1), six(1)] }), null);
  assert.equal(print("stake", { receipt_credits: [six(1), BigInt(0)] }), null);
});

test("whole sets are the most every vertical has, on the market's grid, and only when some is left over", () => {
  const atom = BigInt(100);
  assert.deepEqual(wholeSets([BigInt(1250), BigInt(990)], atom), [BigInt(900), BigInt(900)]);
  assert.equal(wholeSets([BigInt(900), BigInt(900)], atom), null);
  assert.equal(wholeSets([BigInt(900), BigInt(0)], atom), null);
});

/** A stand-in for the two routes, which answers each order with what `answer` says. */
function api(answer: (order: Record<string, unknown>, n: number) => object) {
  const sent: { path: string; body: Record<string, never> }[] = [];
  const rest = {
    async post(path: string, { body }: { body: Record<string, never> }) {
      sent.push({ path, body });
      return { data: answer((body.order ?? body) as Record<string, unknown>, sent.length) };
    },
  };
  const orders = receiptOrders(rest as never, (id) => (id === MARKET ? market : undefined), "me");
  return { sent, orders };
}
const refusal = (reason: string, code = "bad_request") =>
  Object.assign(new Error(reason), { code, details: { reason } });
const request = (fields: Partial<QuoteRequest>): QuoteRequest => ({
  split: MARKET,
  action: "sell",
  amount: BigInt(0),
  slippage_bps: 50,
  ...fields,
});

test("an order signs 0.5% under its own first quote, and is built from the quote that carries it", async () => {
  const { sent, orders } = api((order, n) => ({
    quote_id: `q${n}`,
    // The pool moved up between the two: the least it fills for stays the first one's.
    execution: execution({
      backing_in: order.amount_in,
      receipt_credits: [BigInt(0), n === 1 ? six(100) : six(101)],
    }),
  }));
  const { data } = await orders.rest.quote(
    request({ action: "buy", vertical: 1, amount: six(1) }) as never,
  );
  assert.deepEqual(
    sent.map(({ body }) => (body.order as Record<string, unknown>).min_receipts_out),
    [undefined, six(99.5)],
  );
  const quote = data as unknown as { quote_id: string; min_out: { amount: bigint } };
  assert.deepEqual([quote.quote_id, quote.min_out.amount], ["q2", six(99.5)]);
});

test("a withdrawal sends the verticals it may spend, and its limit holds the Stock alone", async () => {
  const { sent, orders } = api(() => ({ execution: execution({ backing_out: six(2) }) }));
  const exit = request({
    action: "unstake_position",
    amount: six(1),
    receipts: [six(5), BigInt(0)],
  });
  await orders.rest.quote(exit as never);
  assert.deepEqual(sent[1]!.body.order, {
    action: "unstake",
    shares: six(1),
    receipts_in: [six(5), BigInt(0)],
    min_backing_out: six(1.99),
    min_receipts_out: [BigInt(0), BigInt(0)],
  });
});

test("Sell All with a rest the pool is too small for is quoted as its whole sets; with no set it says too small", async () => {
  const { sent, orders } = api((_, n) => {
    if (n === 1) throw refusal("below_min_order");
    return { execution: execution({ receipt_debits: [six(100), six(100)], backing_out: six(1) }) };
  });
  const quote = await orders.quote(request({ receipts: [six(100.01), six(100)] }));
  assert.deepEqual((sent[1]!.body.order as Record<string, unknown>).receipts_in, [
    six(100),
    six(100),
  ]);
  assert.equal(quote.output_amount.amount, six(1));

  const alone = api(() => {
    throw refusal("receipt_trade_zero_output");
  });
  await assert.rejects(
    alone.orders.quote(request({ receipts: [BigInt(1), BigInt(0)] })),
    (error: { code?: string }) => error.code === TOO_SMALL,
  );
  assert.equal(alone.sent.length, 1);
});

test("a pool that moved starts the order over: at the quote, at the build, and in its simulation", async () => {
  const restart = (error: { code?: string }) => error.code === "quote_expired";
  const buy = request({ action: "buy", vertical: 0, amount: six(1) });
  for (const why of [refusal("receipt_limit"), refusal("", "stale_state")]) {
    const { orders } = api(() => {
      throw why;
    });
    await assert.rejects(orders.rest.quote(buy as never), restart);
  }
  const build = (err: object | null) =>
    api(() => ({
      transaction: "",
      last_valid_block_height: 1,
      simulation: { err },
    })).orders.builder.build({
      quote: { data: { quote_id: "q" } },
      params: buy,
    } as never);
  await assert.rejects(build({ InstructionError: [2, { Custom: 6010 }] }), restart);
  await assert.rejects(
    build({ InstructionError: [2, { Custom: 6011 }] }),
    (error: { code?: string }) => error.code === "simulation_failed",
  );
  assert.equal((await build(null)).lastValidBlockHeight, 1);
});

test("dollars that are not Test USD never reach the routes: an amount of them would be read as the Stock", async () => {
  const { sent, orders } = api(() => ({}));
  const buy = request({ action: "buy", vertical: 0, amount: six(1), input_mint: USDC.mint });
  await assert.rejects(orders.quote(buy), /Test USD only/);
  await assert.rejects(orders.quote(request({ output_mint: USDC.mint })), /Test USD only/);
  assert.equal(sent.length, 0);
});

/** The Test USD route's answer, at $200 a Stock: what `usd` converts to, and what the pool then does. */
const testUsd = (n: number, legs: { in: bigint; out: bigint }, fields: object) => ({
  receipt: { quote_id: `q${n}`, execution: execution(fields) },
  conversion: {
    test_usd_decimals: 6,
    conversion_in: legs.in,
    conversion_out: legs.out,
    reference: { usd_per_ui_e6: six(200), ui_multiplier_e9: BigInt(1e9), age_ms: 4_200 },
  },
});

test("a Buy in Test USD asks its own route, signs 0.5% under its first quote, and builds both legs at once", async () => {
  const { sent, orders } = api((order, n) =>
    "quote_id" in order
      ? { unsigned: { transaction: "", last_valid_block_height: 7, simulation: { err: null } } }
      : testUsd(
          n,
          { in: six(100), out: six(0.5) },
          {
            backing_in: six(0.5),
            receipt_credits: [BigInt(0), six(n === 1 ? 120 : 121)],
          },
        ),
  );
  const buy = request({
    action: "buy",
    vertical: 1,
    amount: six(100),
    input_mint: TEST_USD.mint,
  });
  const { data } = await orders.rest.quote(buy as never);
  const quote = data as unknown as Quote & { quote_id: string };
  assert.deepEqual(
    sent.map(({ path, body }) => [path, body.order]),
    [undefined, six(119.4)].map((min_receipts_out) => [
      "/v1/receipt-markets/{market}/test-usd/quote",
      { action: "buy", vertical: 1, test_usd_in: six(100), min_receipts_out },
    ]),
  );
  assert.equal(quote.quote_id, "q2");
  // What the user pays is the dollars; the pool's leg underneath is in the Stock.
  assert.deepEqual(
    [quote.combined!.input_amount, quote.combined!.output_amount, quote.combined!.min_out],
    [amount(100), amount(121), amount(119.4)],
  );
  assert.deepEqual(quote.input_amount, amount(0.5));
  assert.deepEqual(quote.reference, { price: 200 });

  const built = await orders.builder.build({ quote: { data: quote }, params: buy } as never);
  assert.equal(sent[2]!.path, "/v1/receipt-markets/{market}/test-usd/transaction");
  assert.equal(built.lastValidBlockHeight, 7);
});

test("a Sell for Test USD turns in only the Stock it is sure of; the rest stays as the Stock", async () => {
  // 1 Stock out of the pool: 0.995 is sure, worth $199, and the least it pays is 0.5% under that.
  const { sent, orders } = api((order, n) => {
    const stock = (order.min_backing_out as bigint) ?? six(1);
    return testUsd(
      n,
      { in: stock, out: stock * BigInt(200) },
      {
        backing_out: n === 1 ? six(1) : six(1.001),
        receipt_debits: [six(160), BigInt(0)],
      },
    );
  });
  const sell = request({ vertical: 0, amount: six(160), output_mint: TEST_USD.mint });
  const { data } = await orders.rest.quote(sell as never);
  const { combined } = data as unknown as Quote;
  assert.deepEqual(sent[1]!.body.order, {
    action: "sell",
    receipts_in: [six(160), BigInt(0)],
    min_backing_out: six(0.995),
    min_test_usd_out: six(198.005),
  });
  assert.deepEqual(combined, {
    input_amount: amount(160),
    output_amount: amount(199),
    min_out: amount(198.005),
    backing_remainder: amount(0.006),
  });
  // The screen's one quote, with nothing signed, shows the same.
  const shown = await api((_, n) =>
    testUsd(
      n,
      { in: six(1), out: six(200) },
      {
        backing_out: six(1),
        receipt_debits: [six(160), BigInt(0)],
      },
    ),
  ).orders.quote(sell);
  assert.deepEqual(
    [shown.combined!.output_amount, shown.combined!.min_out, shown.combined!.backing_remainder],
    [amount(199), amount(198.005), amount(0.005)],
  );
});

test("a Buy past the wallet's Test USD still shows what it would get, off the Stock's price", async () => {
  const buy = request({ action: "buy", vertical: 0, amount: six(50), input_mint: TEST_USD.mint });
  const short = (usd: number | null) => {
    const sent: { path: string; order: unknown }[] = [];
    const rest = {
      async post(path: string, { body }: { body: { order: unknown } }) {
        sent.push({ path, order: body.order });
        if (path.includes("test-usd")) throw refusal("insufficient_test_usd");
        return {
          data: {
            execution: execution({
              backing_in: six(0.25),
              receipt_credits: [six(40), BigInt(0)],
            }),
          },
        };
      },
    };
    const orders = receiptOrders(
      rest as never,
      () => market,
      null,
      () => usd,
    );
    return { sent, orders };
  };
  const { sent, orders } = short(200);
  const quote = await orders.quote(buy);
  assert.deepEqual(sent[1], {
    path: "/v1/receipt-markets/{market}/quote",
    order: {
      action: "buy_exact_in",
      vertical: 0,
      amount_in: six(0.25),
      min_receipts_out: undefined,
    },
  });
  assert.deepEqual(
    [quote.combined!.input_amount, quote.combined!.output_amount],
    [amount(50), amount(40)],
  );
  await assert.rejects(short(null).orders.quote(buy));
  // An order is never sent off that estimate.
  await assert.rejects(short(200).orders.rest.quote(buy as never));
});

test("Test USD says why it stopped: no fresh price, nothing to pay out with, or a price that moved", async () => {
  const sell = request({ vertical: 0, amount: six(1), output_mint: TEST_USD.mint });
  const stopped = (why: Error) =>
    api(() => {
      throw why;
    }).orders.quote(sell);
  const thrown = (code: string) => (error: { code?: string }) => error.code === code;
  for (const reason of [
    "test_usd_price_stale",
    "test_usd_price_update_pending",
    "test_usd_index_lag_exceeded",
  ])
    await assert.rejects(stopped(refusal(reason, "upstream_unavailable")), thrown("no_price"));
  await assert.rejects(stopped(refusal("insufficient_test_usd_treasury")), thrown("no_payout"));
  await assert.rejects(
    stopped(refusal("test_usd_price_moved", "upstream_unavailable")),
    thrown("quote_expired"),
  );
  await assert.rejects(stopped(refusal("below_min_order")), thrown(TOO_SMALL));

  // The program's own refusals start only an order in Test USD over: elsewhere the codes are the AMM's.
  const build = (params: QuoteRequest) =>
    api(() => {
      const unsigned = { simulation: { err: { InstructionError: [3, { Custom: 6006 }] } } };
      return { unsigned, ...unsigned };
    }).orders.builder.build({ quote: { data: { quote_id: "q" } }, params } as never);
  await assert.rejects(build(sell), thrown("quote_expired"));
  await assert.rejects(build({ ...sell, output_mint: undefined }), thrown("simulation_failed"));
});
