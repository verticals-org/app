// Real mode's receipt markets (ADR-0015). A wallet's verticals and pool shares there are balances the
// program keeps in one account per market, not tokens. This turns the API's reads into the types the
// screens share with every other split, and its quote and transaction routes into an order.
import type {
  BuiltTransaction,
  components,
  ReceiptMarketData,
  ReceiptPrint,
  RestClient,
  TxBuilder,
} from "@verticals/api-client";

import {
  type Amount,
  type CombinedQuote,
  type MarketVertical,
  type Move,
  type Position,
  type Quote,
  type QuoteRequest,
  type Snapshot,
  type SplitSummary,
  type StakePosition,
  type TapeItem,
  TEST_USD,
  TOO_SMALL,
} from "./types.ts";

type Schemas = components["schemas"];
export type ReceiptStats = Schemas["ReceiptStats24h"];
export type ReceiptPosition = Schemas["ReceiptPosition"];
export type ReceiptEntry = Schemas["ReceiptWalletActivityEntry"];
type ReceiptOrder = Schemas["ReceiptOrder"];
type ReceiptExecution = Schemas["ReceiptExecution"];
type Conversion = Schemas["TestUsdConversion"];
type Entry = NonNullable<Snapshot["activity"]>[number];

/** Quotes need an owner; a Buy or a deposit prices the same for anyone, so this stands in for no wallet. */
const NO_WALLET = "11111111111111111111111111111111";
/** The AMM's `StaleSeq`: a Sell through the pool is pinned to the pool it was quoted on. */
const STALE_SEQ = 6010;
/** The Test USD program's `PriceStale`, `PriceMoved` and `QuoteExpired`: its price is a few seconds' own. */
const TEST_USD_MOVED = [6005, 6006, 6008];
/** An order the wallet has too little Test USD for, which the API does not price. */
const SHORT = "short";
const SLOT_MS = 400;
const ZERO = BigInt(0);

const whole = (value: bigint, decimals: number) => Number(value) / 10 ** decimals;

/**
 * A market as a split. `usd` is USD per whole Stock. Without `stats` each vertical's 24H change and
 * volume are unknown, not zero.
 */
export function receiptSplit(
  market: ReceiptMarketData,
  stats: ReceiptStats | null,
  usd: number | null,
): SplitSummary {
  const { backing_decimals: decimals, receipt_decimals } = market;
  const n =
    (market.atom_v * BigInt(10 ** decimals)) / (market.atom_asset * BigInt(10 ** receipt_decimals));
  // The pool's mark plus its fee pot: what `lp_value` gives every share its part of.
  const tvl =
    market.verticals.reduce(
      (sum, each) => sum + whole(each.reserves, receipt_decimals) * Number(each.price),
      0,
    ) + whole(market.lp_fee_backing, decimals);
  const value = (stock: number) => ({
    value: usd === null ? null : String(stock * usd),
    priceAsOf: null,
    stale: false,
  });
  return {
    id: market.market,
    generation: "receipt",
    backing: {
      mint: market.backing_mint,
      symbol: "",
      name: market.name,
      decimals,
      price_usd: value(1),
    },
    fee_apy_pct: stats?.fee_apy_pct ?? null,
    k: market.verticals.length,
    labels: [],
    listed: market.listed,
    n_per_token: n,
    statsAsOf: null,
    stats_24h: stats?.stats_24h ?? null,
    stats_stale: false,
    status: {
      paused: market.paused,
      phase: "open",
      staking_paused: market.staking_paused,
      trading_paused: market.trading_paused,
    },
    tvl: {
      backing: { amount: BigInt(Math.round(tvl * 10 ** decimals)), decimals },
      usd: value(tvl),
    },
    verticals: market.verticals.map((each): MarketVertical => {
      const day = stats?.verticals.find((one) => one.index === each.index);
      return {
        index: each.index,
        mint: null,
        name: each.name,
        symbol: each.symbol,
        opening_weight: String(each.weight_ppm / 1e6),
        weight: String(Number(each.price) * Number(n)),
        price_backing: each.price,
        price_usd: value(Number(each.price)),
        change_24h_pct: day?.change_24h_pct ?? null,
        // The stats' last 24 complete UTC hours, in the Stock's base units.
        volume_24h: day?.volume_backing ?? null,
      };
    }),
  };
}

/** The verticals the wallet holds in one market, down to the dust. */
export function receiptHoldings(position: ReceiptPosition, decimals: number): Position[] {
  return position.receipt_balances.flatMap((amount, vertical) =>
    amount
      ? [
          {
            split: position.market,
            vertical,
            tokens: { amount, decimals },
            costUsd: null,
            costBacking: null,
            entryUsd: null,
          },
        ]
      : [],
  );
}

/**
 * The wallet's shares in each market. `entries` is all of its activity, null until it is read. What the
 * API has not counted yet is null, never zero.
 */
export function receiptStakes(
  positions: ReceiptPosition[],
  entries: ReceiptEntry[] | null,
): StakePosition[] {
  return positions.flatMap((position) => {
    if (!position.lp_shares.amount) return [];
    const { cash_flow: flow, wallet_seq: seq, lp_value: value } = position;
    const counted = !!flow && (seq == null || flow.through_seq >= seq);
    const mine = entries?.filter((entry) => entry.market === position.market) ?? [];
    // An entry is listed once it is final, a little after the balance moved.
    const listed = !!entries && (seq == null || mine.some((entry) => entry.seq >= seq));
    // Only trading fees grow the pot: what the shares claim of it now, plus what exits took out of it,
    // less what deposits paid into it, is what they earned.
    const fees = mine.reduce(
      (sum, { execution }) => sum + execution.fee_pot_out - execution.fee_pot_in,
      position.lp_fee_pot_value.amount,
    );
    let costUsd: number | null = listed ? 0 : null;
    for (const entry of mine) {
      if (!entry.lp_cash_flow || costUsd === null) continue;
      costUsd =
        entry.usd_per_backing === null
          ? null
          : costUsd - whole(entry.lp_cash_flow, value.decimals) * Number(entry.usd_per_backing);
    }
    return [
      {
        split: position.market,
        lp: position.lp_shares,
        value,
        // A cash flow is below zero for what went in.
        deposited: counted ? { ...value, amount: -flow.lp } : null,
        costUsd,
        // A deposit's rounding can leave the claim a unit short of what it paid in: that is no loss.
        fees: listed ? { ...value, amount: fees > 0 ? fees : BigInt(0) } : null,
        complete: true,
        receipt: null,
      },
    ];
  });
}

/** One settlement as the activity lists it. Null for a set minted or redeemed: the MVP has neither. */
export function receiptEntry(entry: ReceiptEntry, receiptDecimals: number): Entry | null {
  const { execution, backing_decimals: decimals } = entry;
  const backing = (amount: bigint) => ({ amount, decimals });
  const tokens = (amounts: bigint[]) =>
    amounts.map((amount) => ({ amount, decimals: receiptDecimals }));
  const perStock = entry.usd_per_backing === null ? null : Number(entry.usd_per_backing);
  const usdOf = (amount: bigint) => (perStock === null ? null : whole(amount, decimals) * perStock);
  const buy = entry.action === "buy_exact_in" || entry.action === "buy_exact_out";
  const stamp = {
    block_time: entry.block_time,
    commitment: "finalized" as const,
    event_index: entry.event_index,
    seq: Number(entry.seq),
    signature: entry.signature,
    slot: entry.slot,
    split: entry.market,
    usd_per_backing: entry.usd_per_backing,
  };
  const moves: Move[] = entry.verticals.flatMap(({ index, credit, debit, mark_price }) => {
    const list: Move[] = [];
    if (debit) list.push({ vertical: index, tokens: -debit, paid: 0, fee: 0, usd: 0 });
    if (credit) {
      // A Buy's cost is what it paid. Anything else that came in, as back from a deposit, is worth the
      // pool's price then.
      const paid = buy
        ? whole(execution.backing_in, decimals)
        : whole(credit, receiptDecimals) * Number(mark_price);
      list.push({
        vertical: index,
        tokens: credit,
        paid,
        fee: buy ? whole(execution.fee_total, decimals) : 0,
        usd: perStock === null ? null : paid * perStock,
      });
    }
    return list;
  });
  switch (entry.action) {
    case "deposit_sets":
    case "redeem_sets":
      return null;
    case "open":
    case "stake":
    case "unstake": {
      const out = entry.action === "unstake";
      const amount = out ? execution.backing_out : execution.backing_in;
      return {
        ...stamp,
        kind: out ? "unstaked" : "staked",
        owner: entry.owner,
        backing_amount: backing(amount),
        lp_amount: backing(out ? execution.shares_burned : execution.shares_minted),
        backing_amount_usd: out ? entry.backing_out_usd : entry.backing_in_usd,
        pro_rata: {
          tokens: tokens(execution.receipt_credits),
          receipt: tokens(execution.receipt_debits),
        },
        // The deposit's own side: the verticals that came back are holdings, not part of it.
        usd: usdOf(out ? entry.lp_cash_flow : -entry.lp_cash_flow),
        moves,
      };
    }
    case "sell":
    case "buy_exact_in":
    case "buy_exact_out": {
      const legs = buy ? execution.receipt_credits : execution.receipt_debits;
      const gross = backing(
        buy ? execution.backing_in : execution.backing_out + execution.fee_total,
      );
      const fee = backing(execution.fee_total);
      const usd = usdOf(buy ? execution.backing_in : execution.backing_out);
      if (!buy && legs.filter(Boolean).length > 1)
        return {
          ...stamp,
          kind: "sold",
          owner: entry.owner,
          tokens: tokens(legs),
          gross_backing: gross,
          fee_total: fee,
          usd,
          moves,
        };
      const vertical = legs.findIndex(Boolean);
      const each = (amount: bigint) => (perStock === null ? null : String(usdOf(amount)));
      return {
        ...stamp,
        kind: "traded",
        side: buy ? "buy" : "sell",
        exact: entry.action === "buy_exact_out" ? "out" : "in",
        trader: entry.owner,
        vertical,
        tokens: { amount: legs[vertical] ?? ZERO, decimals: receiptDecimals },
        gross_backing: gross,
        fee_total: fee,
        protocol_fee: backing(execution.protocol_fee),
        staker_fee: backing(execution.lp_fee_accrued),
        sets: execution.curve_sets,
        staker_sets: ZERO,
        gross_backing_usd: each(gross.amount),
        fee_total_usd: each(fee.amount),
        protocol_fee_usd: each(execution.protocol_fee),
        staker_fee_usd: each(execution.lp_fee_accrued),
        usd,
        moves,
      };
    }
  }
}

/**
 * A Buy, or a Sell of one vertical, for the tape. A print has no block time: `head` is a slot whose time
 * is known, and the print is dated back from it. Null for everything else: a Sell of several verticals
 * has one joint payout, which no vertical can be told its part of.
 */
export function receiptTrade(
  print: ReceiptPrint,
  decimals: number,
  head: { slot: number; time: number },
): TapeItem | null {
  const { action, execution } = print;
  const buy = action === "buy_exact_in" || action === "buy_exact_out";
  if (!buy && action !== "sell") return null;
  const legs = buy ? execution.receipt_credits : execution.receipt_debits;
  if (legs.filter(Boolean).length !== 1) return null;
  return {
    // ponytail: a slot is 400 ms on average, so an old print's age can be some minutes off.
    block_time: head.time - Math.max(head.slot - print.slot, 0) * SLOT_MS,
    seq: Number(print.seq),
    signature: print.signature,
    split: print.market,
    vertical: legs.findIndex(Boolean),
    side: buy ? "buy" : "sell",
    gross_backing: {
      amount: buy ? execution.backing_in : execution.backing_out + execution.fee_total,
      decimals,
    },
  };
}

const least = (amount: bigint, bps: number) => (amount * BigInt(10_000 - bps)) / BigInt(10_000);

type ReceiptOrderInput = Pick<QuoteRequest, "action" | "amount" | "vertical" | "receipts">;

/** What a Sell or an exit takes from the wallet, per vertical. */
function debitsOf(request: ReceiptOrderInput, k: number) {
  return Array.from({ length: k }, (_, i) =>
    request.receipts
      ? (request.receipts[i] ?? ZERO)
      : request.action === "sell" && i === request.vertical
        ? request.amount
        : ZERO,
  );
}

/** A request as the market's order, with the least it fills for once `min` is known. */
export function receiptOrder(request: QuoteRequest, k: number, min?: bigint): ReceiptOrder {
  switch (request.action) {
    case "buy":
      return {
        action: "buy_exact_in",
        vertical: request.vertical!,
        amount_in: request.amount,
        min_receipts_out: min,
      };
    case "sell":
      return { action: "sell", receipts_in: debitsOf(request, k), min_backing_out: min };
    case "stake_position":
      return {
        action: "stake",
        budget: request.amount,
        max_price_move_bps: request.slippage_bps,
        min_shares: min,
      };
    case "unstake_position":
      return {
        action: "unstake",
        shares: request.amount,
        receipts_in: debitsOf(request, k),
        min_backing_out: min,
        // An exit pays its slice of the pool in kind, so the leftovers swing with every trade while
        // their worth does not: the Stock paid is what the limit holds.
        min_receipts_out: min === undefined ? undefined : debitsOf({ ...request, receipts: [] }, k),
      };
    default:
      throw new Error(`Receipt markets have no ${request.action}`);
  }
}

/** Whether an order pays with Test USD or pays it out. */
export const inTestUsd = (request: Pick<QuoteRequest, "input_mint" | "output_mint">) =>
  (request.input_mint ?? request.output_mint) === TEST_USD.mint;

/** The program errors that start an order over. */
export const restartsOn = (request: QuoteRequest) =>
  inTestUsd(request) ? [STALE_SEQ, ...TEST_USD_MOVED] : [STALE_SEQ];

/** What an order signs: the least it fills for, and the Stock a Sell for Test USD turns into it. */
type Limit = { out: bigint; stock?: bigint };

/** A request as the Test USD route's order. */
export function testUsdOrder(
  request: ReceiptOrderInput,
  k: number,
  limit?: Limit,
): Schemas["TestUsdOrder"] {
  return request.action === "buy"
    ? {
        action: "buy",
        vertical: request.vertical!,
        test_usd_in: request.amount,
        min_receipts_out: limit?.out,
      }
    : {
        action: "sell",
        receipts_in: debitsOf(request, k),
        min_backing_out: limit?.stock,
        min_test_usd_out: limit?.out,
      };
}

/**
 * An order in Test USD whole, around the AMM leg `quote`. A Sell turns only the Stock it is sure to get
 * into Test USD: what the pool pays past that stays in the wallet as the Stock.
 */
function withTestUsd(
  quote: Quote,
  request: QuoteRequest,
  conversion: Conversion,
  limit?: Limit,
): Quote {
  const { reference } = conversion;
  const usd = (amount: bigint): Amount => ({ amount, decimals: conversion.test_usd_decimals });
  const { decimals } = quote.fees.dust;
  const combined = (): CombinedQuote => {
    if (request.action === "buy")
      return {
        input_amount: usd(request.amount),
        output_amount: quote.output_amount,
        min_out: quote.min_out!,
        backing_remainder: { amount: ZERO, decimals },
      };
    const got = quote.output_amount.amount;
    const sure = limit?.stock ?? least(got, request.slippage_bps);
    const out = (conversion.conversion_out * sure) / conversion.conversion_in;
    return {
      input_amount: quote.input_amount,
      output_amount: usd(out),
      min_out: usd(limit?.out ?? least(out, request.slippage_bps)),
      backing_remainder: { amount: got - sure, decimals },
    };
  };
  return {
    ...quote,
    combined: combined(),
    reference: {
      price: (whole(reference.usd_per_ui_e6, 6) * Number(reference.ui_multiplier_e9)) / 1e9,
    },
  };
}

/** What an order would do, as a quote. `min` is the limit signed, when it is not this quote's own. */
export function receiptQuote(
  market: ReceiptMarketData,
  request: QuoteRequest,
  execution: ReceiptExecution,
  min?: bigint,
): Quote {
  const { backing_decimals, receipt_decimals } = market;
  const backing = (amount: bigint): Amount => ({ amount, decimals: backing_decimals });
  const tokens = (amount: bigint): Amount => ({ amount, decimals: receipt_decimals });
  const prices = market.verticals.map((each) => each.price);
  const { action, vertical = 0 } = request;
  const out =
    action === "buy"
      ? tokens(execution.receipt_credits[vertical] ?? ZERO)
      : backing(action === "stake_position" ? execution.shares_minted : execution.backing_out);
  const sold = execution.receipt_debits.reduce((sum, each) => sum + each, ZERO);
  const worth = (amounts: bigint[]) =>
    amounts.reduce((sum, each, i) => sum + whole(each, receipt_decimals) * Number(prices[i]), 0);
  const paid = whole(execution.backing_in, backing_decimals);
  const got = whole(execution.backing_out, backing_decimals);
  const impact =
    action === "buy"
      ? 1 - worth(execution.receipt_credits) / paid
      : action === "sell"
        ? 1 - got / worth(execution.receipt_debits)
        : 0;
  return {
    fees: {
      dust: backing(ZERO),
      fee_total: backing(execution.fee_total),
      protocol: backing(execution.protocol_fee),
      protocol_accrual: backing(execution.protocol_fee),
      staker: backing(execution.lp_fee_accrued),
    },
    hint: {},
    impact_bps: (impact * 10_000).toFixed(4),
    input_amount:
      action === "sell"
        ? tokens(sold)
        : backing(action === "unstake_position" ? execution.shares_burned : execution.backing_in),
    output_amount: out,
    min_out: { ...out, amount: min ?? least(out.amount, request.slippage_bps) },
    lp: backing(execution.shares_minted || execution.shares_burned),
    prices_before: prices,
    prices_after: prices,
    program_amount: execution.backing_in,
    sets: execution.complete_sets,
    tokens: action === "buy" ? out : tokens(sold),
    receipts: {
      debits: execution.receipt_debits.map(tokens),
      credits: execution.receipt_credits.map(tokens),
      sets: backing(execution.complete_sets),
      curve: backing(execution.curve_sets),
    },
  };
}

/** The API's refusal as the app's order codes have it. */
function coded(error: unknown) {
  const { code, details } = (error ?? {}) as {
    code?: string;
    details?: { reason?: string } | null;
  };
  const reason = details?.reason ?? "";
  const as = (code: string) => Object.assign(error as Error, { code });
  if (/^(below_min_order|receipt_trade_zero_output|test_usd_zero_output)$/.test(reason))
    return as(TOO_SMALL);
  if (reason === "insufficient_test_usd") return as(SHORT);
  if (reason === "insufficient_test_usd_treasury") return as("no_payout");
  // The pool or the Test USD price moved between the two quotes, or under the one being built: start over.
  if (
    code === "stale_state" ||
    reason === "receipt_limit" ||
    reason === "test_usd_price_moved" ||
    reason === "test_usd_indexed_price_regressed"
  )
    return as("quote_expired");
  // The rest of what keeps Test USD shut is its price: missing, stale, or not published yet.
  if (reason.startsWith("test_usd_") && code !== "bad_request") return as("no_price");
  return error;
}

/** Whole sets only, out of what a Sell names: null when it names no whole set, or nothing else. */
export function wholeSets(receipts: bigint[], atom: bigint) {
  const sets = receipts.reduce((min, each) => (each < min ? each : min), receipts[0] ?? ZERO);
  const each = sets - (sets % atom);
  return each && receipts.some((one) => one !== each) ? receipts.map(() => each) : null;
}

/**
 * Orders on receipt markets, in the shape `executeTrade` drives. `marketOf` is the market as last read,
 * `usdOf` its Stock's price in USD; `owner` is null with no wallet.
 */
export function receiptOrders(
  rest: Pick<RestClient, "post">,
  marketOf: (id: string) => ReceiptMarketData | undefined,
  owner: string | null,
  usdOf: (id: string) => number | null = () => null,
) {
  async function ask(request: QuoteRequest, limit?: Limit) {
    const market = marketOf(request.split);
    if (!market) throw new Error(`Receipt market ${request.split} is not read yet`);
    const cash = inTestUsd(request);
    // No other dollars have a way in, so an amount of them would be read as the Stock.
    if (!cash && (request.input_mint ?? request.output_mint))
      throw new Error("Receipt markets take the Stock or Test USD only");
    const path = { market: request.split };
    const who = owner ?? NO_WALLET;
    const k = market.verticals.length;
    try {
      if (!cash) {
        const body = { owner: who, order: receiptOrder(request, k, limit?.out) };
        const { data } = await rest.post("/v1/receipt-markets/{market}/quote", { path, body });
        return {
          id: data.quote_id,
          quote: receiptQuote(market, request, data.execution, limit?.out),
        };
      }
      const body = { owner: who, order: testUsdOrder(request, k, limit) };
      const { data } = await rest.post("/v1/receipt-markets/{market}/test-usd/quote", {
        path,
        body,
      });
      const min = request.action === "buy" ? limit?.out : limit?.stock;
      const leg = receiptQuote(market, request, data.receipt.execution, min);
      return {
        id: data.receipt.quote_id,
        quote: withTestUsd(leg, request, data.conversion, limit),
      };
    } catch (error) {
      throw coded(error);
    }
  }

  /**
   * One quote, for a screen. The pool refuses a rest under its smallest order and the whole Sell with
   * it, so a Sell of several verticals with such a rest is quoted as its whole sets alone.
   */
  async function quote(request: QuoteRequest): Promise<Quote> {
    try {
      return (await ask(request)).quote;
    } catch (error) {
      const { code } = error as { code?: string };
      const market = marketOf(request.split);
      if (!market) throw error;
      if (code === SHORT) {
        // The wallet can't pay this Buy, so the API does not price it. The Stock it would turn into does.
        const usd = usdOf(request.split);
        if (!usd) throw error;
        const stock = { ...request, input_mint: undefined };
        stock.amount = BigInt(
          Math.floor((Number(request.amount) / 1e6 / usd) * 10 ** market.backing_decimals),
        );
        const { quote } = await ask(stock);
        return {
          ...quote,
          combined: {
            input_amount: { amount: request.amount, decimals: 6 },
            output_amount: quote.output_amount,
            min_out: quote.min_out!,
            backing_remainder: { ...quote.input_amount, amount: ZERO },
          },
        };
      }
      const receipts =
        request.action === "sell" && request.receipts && wholeSets(request.receipts, market.atom_v);
      if (!receipts || code !== TOO_SMALL) throw error;
      return (await ask({ ...request, receipts })).quote;
    }
  }

  /** An order's quote: the first says what it gets, the second signs the least it may get. */
  async function signed(request: QuoteRequest) {
    const { quote } = await ask(request);
    const bound = await ask(request, {
      out: (quote.combined ?? quote).min_out!.amount,
      stock: quote.min_out!.amount,
    });
    return { data: { ...bound.quote, quote_id: bound.id } };
  }

  async function build({ quote, params, signal }: Parameters<TxBuilder["build"]>[0]) {
    const order = params as QuoteRequest;
    const input = {
      path: { market: order.split },
      query: { simulate: true },
      body: {
        owner: owner ?? NO_WALLET,
        priority: "medium" as const,
        quote_id: quote.data.quote_id,
      },
      signal,
    };
    const { transaction, last_valid_block_height, simulation } = await (
      inTestUsd(order)
        ? rest
            .post("/v1/receipt-markets/{market}/test-usd/transaction", input)
            .then(({ data }) => data.unsigned)
        : rest.post("/v1/receipt-markets/{market}/transaction", input).then(({ data }) => data)
    ).catch((error) => {
      throw coded(error);
    });
    if (simulation?.err != null) {
      const err = JSON.stringify(simulation.err);
      const stale = restartsOn(order).some((code) => err.includes(`{"Custom":${code}}`));
      throw Object.assign(new Error("Transaction simulation failed"), {
        code: stale ? "quote_expired" : "simulation_failed",
        details: simulation,
      });
    }
    return {
      transaction: Uint8Array.from(atob(transaction), (character) => character.charCodeAt(0)),
      lastValidBlockHeight: last_valid_block_height,
      // What `placeOrder` reads of a legacy build: the quote it was built from.
      response: { data: { quote: quote.data } },
    } as unknown as BuiltTransaction;
  }

  return {
    quote,
    rest: { post: rest.post, quote: signed } as unknown as Pick<RestClient, "quote" | "post">,
    builder: { build },
  };
}
