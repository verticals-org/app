// Real mode: the Verticals API. REST gives what the screens show; the WebSocket brings each trade's
// new prices and prints, and resumes by itself after a drop.
import {
  createRestClient,
  createTxBuilder,
  executeTrade,
  type ReceiptMarketData,
  type ReceiptPrint,
  type RestClient,
  type SplitData,
  type Store,
  type TradePrint,
  type TxBuilder,
  type TxTracker,
  WebSocketClient,
} from "@verticals/api-client";

import { dayFrom, dayOpens, type DayOpens, withDay } from "./day.ts";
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
  restartsOn,
} from "./receipt.ts";
import { MINUTE, serverClock } from "./server-clock.ts";
import { forgetStarted, startedElapsed, takeOver, wasStarted } from "./starter.ts";
import {
  type ActivityItem,
  type Amount,
  type CandleItem,
  type MarketData,
  type Move,
  type Overview,
  type Position,
  type Price,
  type Quote,
  type QuoteRequest,
  type SignTransaction,
  type Snapshot,
  type StakeItem,
  type StakePosition,
  type SplitSummary,
  type TapeItem,
  TEST_USD,
  USDC,
  moved,
} from "./types.ts";

const INTERVAL_MS = { "1m": 60_000, "5m": 300_000, "1h": 3_600_000, "1d": 86_400_000 } as const;
/** Stats, 24H changes and USD prices move without an on-chain event, so they are read on a timer. */
const POLL_MS = 30_000;
const TAPE = 20;
const HOUR = 60 * MINUTE;
/** How far before its last read's start the next activity read goes back. */
const LATE = 10 * MINUTE;
/**
 * Tries for one page of candles. A gap-free USD page runs several database queries, each with a
 * one-second budget, so a screen's burst of charts and sparklines can find the API busy: it then
 * answers a retryable error, and the page is asked for again a moment later.
 */
const CANDLE_TRIES = 3;
const RETRY_MS = 400;
/** The most candles one USD page holds: the API's `page_limit`, 192, or 48 a day. */
const USD_PAGE = { "1m": 192, "5m": 192, "1h": 192, "1d": 48 } as const;
/**
 * A 24H stats read the API's history gate refuses is asked again this much later, as its
 * `Retry-After` says, at most this many times: a viewer refused once recovers in a second or two,
 * not at the next poll.
 */
const STATS_RETRY_MS = 1_000;
const STATS_RETRIES = 2;
/**
 * While a screen that draws from a market's overview is shown, the overview is read again once the
 * last is this old, in place of that poll's 24H stats: every tenth poll (ADR-0016, decision D5).
 */
const OVERVIEW_MS = 5 * MINUTE;
/**
 * How long the wallet read sent ahead of the first poll's rows stays good. A first poll that ends
 * later than this reads the wallet again as it ends, so the first wallet shown is never older.
 */
const AHEAD_MS = 5_000;

/** Fresh quotes, and wallet prompts, an order may take after its quote or blockhash expires. */
const MAX_REBUILDS = 2;
/** The AMM's `SlippageExceeded`: the pool moved past the order's signed limit. */
const SLIPPAGE_EXCEEDED = 6012;
/** The AMM's `StaleSeq`: the pool traded after the order was built, so it needs building again. */
const STALE_SEQ = 6010;

/** Token and Token-2022: a wallet's balances sit under either. */
const TOKEN_PROGRAMS = [
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
];
type TokenAccounts = {
  value: {
    account: {
      data: {
        parsed?: { info: { mint: string; tokenAmount: { amount: string; decimals: number } } };
      };
    };
  }[];
};

const whole = (value: Amount) => Number(value.amount) / 10 ** value.decimals;

type Entry = NonNullable<Snapshot["activity"]>[number];

/** A position's Buys and Sells, rolled up: the tokens they leave and what those tokens cost. */
type Book = {
  tokens: bigint;
  /** Stock paid, fees included. */
  backing: number;
  decimals: number;
  /** USD paid, fees included, then before fees. Null once a Buy has no USD price. */
  usd: number | null;
  entryUsd: number | null;
};

/** What an entry did to the verticals held: its own moves, or a Buy or Sell's one. */
function movesOf(item: Entry): Move[] {
  if (item.moves) return item.moves;
  if (item.kind !== "traded") return [];
  const { vertical, tokens, usd } = item;
  return item.side === "buy"
    ? [
        {
          vertical,
          tokens: tokens.amount,
          paid: whole(item.gross_backing),
          fee: whole(item.fee_total),
          usd,
        },
      ]
    : [{ vertical, tokens: -tokens.amount, paid: 0, fee: 0, usd: 0 }];
}

/**
 * Each position's cost, off the wallet's activity (newest first): the average price its Buys paid,
 * over the tokens held now. A Sell takes its share of the cost and leaves the average as it was.
 */
export function withCosts(positions: Position[], activity: Entry[]): Position[] {
  const books = new Map<string, Book>();
  for (const item of activity.toReversed())
    for (const { vertical, tokens, paid, fee, usd } of movesOf(item)) {
      const key = `${item.split}/${vertical}`;
      const book = books.get(key) ?? {
        tokens: BigInt(0),
        backing: 0,
        decimals: moved(item).decimals,
        usd: 0,
        entryUsd: 0,
      };
      if (tokens > 0) {
        book.tokens += tokens;
        book.backing += paid;
        book.usd = book.usd === null || usd === null ? null : book.usd + usd;
        // The entry is the price before fees.
        book.entryUsd =
          book.entryUsd === null || usd === null
            ? null
            : book.entryUsd + (paid ? (usd * (paid - fee)) / paid : 0);
      } else {
        const left = book.tokens + tokens;
        const keep = left > 0 ? Number(left) / Number(book.tokens) : 0;
        book.tokens = left > 0 ? left : BigInt(0);
        book.backing *= keep;
        if (book.usd !== null) book.usd *= keep;
        if (book.entryUsd !== null) book.entryUsd *= keep;
      }
      if (book.tokens > 0) books.set(key, book);
      else books.delete(key);
    }
  return positions.map((position) => {
    const book = books.get(`${position.split}/${position.vertical}`);
    if (!book) return position;
    // ponytail: tokens that came from elsewhere (a transfer, a mint) are costed at the Buys'
    // average. Fine while the app only buys and sells.
    const share = Number(position.tokens.amount) / Number(book.tokens);
    const bought = Number(book.tokens) / 10 ** position.tokens.decimals;
    return {
      ...position,
      costUsd: book.usd === null ? null : book.usd * share,
      // Finer than the Stock's base unit, which the cost of a few base units of a vertical is under.
      costBacking: {
        amount: BigInt(Math.round(book.backing * share * 10 ** (book.decimals + 6))),
        decimals: book.decimals + 6,
      },
      entryUsd: book.entryUsd === null ? null : book.entryUsd / bought,
    };
  });
}

/** The wallet's stakes, as the API reads them, with the USD that went in, off its activity. */
export function stakesOf(items: StakeItem[], activity: Entry[]): StakePosition[] {
  return items.flatMap((item) => {
    // Unstaked in full, or only LP tokens from before staking mode 1: with no position (no receipt)
    // there is nothing `unstake_position` can take, and the app has no other exit.
    if (!item.lp_balance.amount || !item.receipt) return [];
    let usd: number | null = 0;
    for (const entry of activity) {
      if (entry.split !== item.split) continue;
      if (entry.kind !== "staked" && entry.kind !== "unstaked") continue;
      usd =
        usd === null || entry.usd === null
          ? null
          : usd + (entry.kind === "staked" ? 1 : -1) * entry.usd;
    }
    return [
      {
        split: item.split,
        lp: item.lp_balance,
        value: item.value,
        // Net of what unstakes paid out, so the card's change is the API's: fees plus the mix effect.
        deposited: { ...item.value, amount: item.value.amount - item.total_pnl.amount },
        costUsd: usd,
        fees: item.fee_earned,
        complete: item.complete,
        receipt: item.receipt_value ?? null,
      },
    ];
  });
}

/** An exit the API has not counted yet: its stake's `lp_balance` before it, and what it burned. */
export type Exit = { lp: bigint; burned: bigint };

/**
 * The API counts an exit some seconds after it lands. Till then its stake still holds what the exit
 * burned, so MAX would ask for LP or shares already gone: that much comes off, and off the value at
 * the pool's mark (a receipt stays). An exit the API has counted, its balance moved, is forgotten.
 */
export function lessExits(items: StakeItem[], exits: Map<string, Exit>): StakeItem[] {
  return items.map((item) => {
    const exit = exits.get(item.split);
    if (!exit) return item;
    if (item.lp_balance.amount !== exit.lp) {
      exits.delete(item.split);
      return item;
    }
    const lp = exit.lp > exit.burned ? exit.lp - exit.burned : BigInt(0);
    const receipt = item.receipt_value?.amount ?? BigInt(0);
    const marked = item.value.amount - receipt;
    return {
      ...item,
      lp_balance: { ...item.lp_balance, amount: lp },
      value: { ...item.value, amount: receipt + (exit.lp ? (marked * lp) / exit.lp : BigInt(0)) },
    };
  });
}

/** An exit from a mode-1 stake reads the stake off the chain, so its quote names the wallet. */
export function withWallet(request: QuoteRequest, wallet: string | null): QuoteRequest {
  return request.action === "unstake_position" && wallet ? { ...request, wallet } : request;
}

/**
 * The API's 24H change is the backing price's, so a vertical shows flat while its Stock moves. The
 * screens show USD prices, so the change becomes the USD price's, as in Sample mode: the backing
 * change times what the Stock did since the window opened (`stockThen`, USD per whole Stock). A
 * split with no USD price shows its prices in the Stock and keeps the backing change.
 */
export function inUsd(split: SplitSummary, stockThen: number | null): SplitSummary {
  const now = split.backing.price_usd.value;
  if (now === null || !stockThen) return split;
  const stock = Number(now) / stockThen;
  return {
    ...split,
    verticals: split.verticals.map((vertical) =>
      vertical.change_24h_pct === null
        ? vertical
        : {
            ...vertical,
            change_24h_pct: (
              ((1 + Number(vertical.change_24h_pct) / 100) * stock - 1) *
              100
            ).toFixed(6),
          },
    ),
  };
}

/** How far past a 24H window's open one read of the Stock's prices reaches: one read per split this often. */
const OPENS_AHEAD = 15 * MINUTE;

type BackingCandle = { bucket: number; close: Price };

/** The last close before `from`, off 1m candles oldest first; null with none. */
export function closeBefore(items: BackingCandle[], from: number) {
  const close = items.findLast((each) => each.bucket < from)?.close;
  return close ? Number(close) : null;
}

/** What an entry moved was worth in USD, at the Stock's USD price as it printed; null without one. */
export const usdOf = (item: ActivityItem) =>
  item.usd_per_backing === null ? null : whole(moved(item)) * Number(item.usd_per_backing);

/**
 * The block time a wallet-activity cursor's next page reads back from. A cursor of another shape
 * never counts as past the floor, so the read follows it to its end.
 */
export function cursorTime(cursor: string) {
  try {
    const time = JSON.parse(atob(cursor.replace(/-/g, "+").replace(/_/g, "/")))?.position
      ?.block_time;
    return typeof time === "number" ? time : Infinity;
  } catch {
    return Infinity;
  }
}

/**
 * Nothing printed on the split since the activity read stopped at `read`: the socket is live and has
 * seen no later sequence. Before the first read, or while the socket is not live, the read goes ahead.
 */
export function nothingNew(
  read: number | undefined,
  socket: { status: string; lastSeq: number | null } | undefined,
) {
  return read !== undefined && socket?.status === "live" && (socket.lastSeq ?? 0) <= read;
}

/**
 * A split as a socket update leaves it, with no REST read: the pool's prices and pauses, and what
 * follows from them. The weight is the price times the verticals in one Stock, the USD price the
 * price times the Stock's, and the 24H change moves with the price. TVL and the 24H stats wait for
 * the poll.
 */
export function withPool(
  split: SplitSummary,
  pool: Pick<SplitData, "prices" | "paused" | "trading_paused" | "staking_paused">,
): SplitSummary {
  const stockUsd = split.backing.price_usd.value;
  return {
    ...split,
    status: {
      ...split.status,
      paused: pool.paused,
      trading_paused: pool.trading_paused,
      staking_paused: pool.staking_paused,
    },
    verticals: split.verticals.map((vertical) => {
      const price = pool.prices?.[vertical.index];
      if (!price) return vertical;
      const was = Number(vertical.price_backing);
      return {
        ...vertical,
        price_backing: price,
        weight: String(Number(price) * Number(split.n_per_token)),
        price_usd:
          stockUsd === null
            ? vertical.price_usd
            : { ...vertical.price_usd, value: String(Number(price) * Number(stockUsd)) },
        change_24h_pct:
          vertical.change_24h_pct === null || !was
            ? vertical.change_24h_pct
            : (
                ((1 + Number(vertical.change_24h_pct) / 100) * (Number(price) / was) - 1) *
                100
              ).toFixed(6),
      };
    }),
  };
}

/** A tape, newest first, with the newer of `items` on top. */
function withNewer(tape: TapeItem[], items: TapeItem[]) {
  const newest = tape[0]?.seq ?? -1;
  const fresh = items.filter((item) => item.seq > newest);
  if (!fresh.length) return tape;
  // ponytail: prints a dropped socket fills in on resuming are stamped now too, so they show as
  // just traded. Read the tape again over REST on a resume if that shows.
  return [...fresh.sort((a, b) => b.seq - a.seq), ...tape].slice(0, TAPE);
}

/**
 * A split's tape with the socket's newer Buys and Sells on top. A print has no block time, so it is
 * stamped `now`, when it arrived.
 */
export function withPrints(tape: TapeItem[], prints: readonly TradePrint[], now: number) {
  return withNewer(
    tape,
    prints.flatMap((print) => (print.kind === "traded" ? [{ ...print, block_time: now }] : [])),
  );
}

type RpcError = { code: number; message: string; data?: { err?: unknown } };

/** One Solana JSON-RPC call. A refusal throws with the RPC's `error` as `rpc`. */
async function rpcCall<T>(rpc: string, method: string, params: unknown[]): Promise<T> {
  const response = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await response.json()) as { result?: T; error?: RpcError };
  if (body.error || body.result === undefined)
    throw Object.assign(new Error(body.error?.message ?? `RPC answered ${response.status}`), {
      rpc: body.error,
    });
  return body.result;
}

/** Every token the wallet holds, by mint, summed across its accounts. */
async function tokenBalances(rpc: string, owner: string) {
  const replies = await Promise.all(
    TOKEN_PROGRAMS.map(async (programId) => {
      const result = await rpcCall<TokenAccounts>(rpc, "getTokenAccountsByOwner", [
        owner,
        { programId },
        { encoding: "jsonParsed", commitment: "confirmed" },
      ]);
      return result.value;
    }),
  );
  const balances = new Map<string, Amount>();
  for (const { account } of replies.flat()) {
    // The RPC sends an account it cannot parse as base64, with no `parsed`.
    if (!account.data.parsed) continue;
    const { mint, tokenAmount } = account.data.parsed.info;
    const before = balances.get(mint)?.amount ?? BigInt(0);
    balances.set(mint, {
      amount: before + BigInt(tokenAmount.amount),
      decimals: tokenAmount.decimals,
    });
  }
  return balances;
}

/**
 * Sends a signed order. The RPC simulates it first, so an order the pool has moved past is refused
 * here, before it costs a fee.
 */
export async function sendSigned(rpc: string, transaction: Uint8Array, restarts = [STALE_SEQ]) {
  try {
    return await rpcCall<string>(rpc, "sendTransaction", [
      btoa(String.fromCharCode(...transaction)),
      { encoding: "base64", preflightCommitment: "confirmed" },
    ]);
  } catch (error) {
    const err = JSON.stringify((error as { rpc?: RpcError }).rpc?.data?.err ?? null);
    // Signed too late: executeTrade quotes and builds again.
    if (err === '"BlockhashNotFound"')
      throw Object.assign(error as Error, { code: "blockhash_expired" });
    // The pool traded while the wallet was open: the same, from a fresh quote.
    if (restarts.some((code) => err.includes(`{"Custom":${code}}`)))
      throw Object.assign(error as Error, { code: "quote_expired" });
    throw error;
  }
}

/** The API says to ask again: its gate was full, or it was briefly unavailable. */
const retryable = (error: unknown) => (error as { retryable?: unknown } | null)?.retryable === true;

/** The tab is in the background: nobody sees what a read would show. */
const hidden = () => typeof document !== "undefined" && document.hidden;

/** Resolves once the tab is shown again. */
const untilShown = () =>
  new Promise<void>((resolve) => {
    const check = () => {
      if (hidden()) return;
      document.removeEventListener("visibilitychange", check);
      resolve();
    };
    document.addEventListener("visibilitychange", check);
  });

/**
 * Reads again while the API says its error is retryable, up to `tries` reads in all. The waits grow
 * and are spread a little, so pages that failed together do not all ask again at once. `read` is
 * told when it is the last.
 */
async function retried<T>(read: (last: boolean) => Promise<T>, tries: number) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read(attempt >= tries);
    } catch (error) {
      if (attempt >= tries || !retryable(error)) throw error;
      const wait = RETRY_MS * attempt * (1 + Math.random() / 2);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

/** The order hit its slippage limit: refused by the RPC's simulation, or failed on chain. */
function slipped(error: unknown) {
  const { code, rpc } = (error ?? {}) as { code?: unknown; rpc?: RpcError };
  return (
    code === "SlippageExceeded" ||
    JSON.stringify(rpc?.data?.err ?? null).includes(`{"Custom":${SLIPPAGE_EXCEEDED}}`)
  );
}

/** What an order gets, and the least it fills for: the USDC leg's when it pays or pays out USDC. */
const orderOf = (quote: Pick<Quote, "combined" | "output_amount" | "min_out">) =>
  quote.combined ?? quote;

/**
 * Whether the order, built with `floor` as its least out, would still fill at a fresh quote. True
 * when it can't tell: no floor, or the API did not answer.
 */
async function fillsNow(
  rest: Pick<RestClient, "quote">,
  request: QuoteRequest,
  floor: { amount: bigint | string | number } | null | undefined,
) {
  if (!floor) return true;
  try {
    const fresh = orderOf((await rest.quote(request)).data as Quote);
    return BigInt(fresh.output_amount.amount) >= BigInt(floor.amount);
  } catch {
    return true;
  }
}

/**
 * The user said no in the wallet: 4001, which Phantom and most wallets send, or a wallet that only
 * says so in words. wallet-adapter keeps the wallet's own error as `error`.
 */
function rejected(error: unknown) {
  for (let each = error, depth = 0; each && typeof each === "object" && depth < 3; depth++) {
    const { code, message, error: inner, cause } = each as Record<string, unknown>;
    if (code === 4001) return true;
    if (typeof message === "string" && /reject|denied|declin|cancel/i.test(message)) return true;
    each = inner ?? cause;
  }
  return false;
}

/**
 * The tx channel, read as final once the order is confirmed: a confirmed transaction has run and is
 * not rolled back, and the wallet already shows it done. `executeTrade` waits for finalized, which
 * held the ticket on Confirming for some 30 slots more.
 */
function confirmedIsFinal(tracker: TxTracker): TxTracker {
  return {
    track(request) {
      const store = tracker.track(request);
      return {
        subscribe: (callback) => store.subscribe(callback),
        getSnapshot() {
          const snapshot = store.getSnapshot();
          return snapshot.data?.status === "confirmed"
            ? { ...snapshot, data: { ...snapshot.data, status: "finalized" } }
            : snapshot;
        },
      };
    },
  };
}

/**
 * One Buy, Sell, Stake or Unstake, start to confirmed: `MarketData.execute` without the market around it.
 * Its signature once confirmed, null when it slipped; otherwise it throws with an `OrderStop` code,
 * and with the `signature` once it was sent.
 */
export async function placeOrder(
  request: QuoteRequest,
  deps: {
    rest: Pick<RestClient, "quote" | "post">;
    tracker: TxTracker;
    wallet: string;
    sign: SignTransaction;
    send: (transaction: Uint8Array) => Promise<string>;
    /** A receipt market's: its orders are built on a route of their own. */
    builder?: TxBuilder;
  },
  onStep?: (step: "sign" | "sent") => void,
) {
  /** The least the order in the wallet fills for. */
  let floor: { amount: bigint | string | number } | null | undefined;
  let signature: string | undefined;
  try {
    await executeTrade(request, {
      rest: deps.rest,
      // The API simulates the order, so one that would fail never opens the wallet.
      builder:
        deps.builder ??
        createTxBuilder(deps.rest as RestClient, {
          wallet: deps.wallet,
          priority: "medium",
          simulate: true,
          // Unpinned: the pool usually trades before the wallet signs, and a pinned order then fails
          // StaleSeq. The signed min out alone bounds the fill (VER-23, ADR-0013). Buys stay exact-in:
          // exact-out still fails after a move (HintRejected).
          pin_seq: false,
        }),
      tracker: confirmedIsFinal(deps.tracker),
      maxRebuilds: MAX_REBUILDS,
      review: (built) => {
        floor = orderOf(built.response.data.quote as Quote).min_out;
        onStep?.("sign");
      },
      // A refusal never opens the wallet again: the user said no, or sees why it stopped (VER-24).
      async sign(transaction) {
        try {
          return await deps.sign(transaction);
        } catch (error) {
          // The wallet simulates again while it is open and blocks an order the pool has moved past
          // its limit. Closing that warning reads as a no, so the price decides which it was.
          const [code, why] = !(await fillsNow(deps.rest, request, floor))
            ? (["blocked", "The wallet blocked an order the price has moved past"] as const)
            : rejected(error)
              ? (["declined", "Declined in the wallet"] as const)
              : (["wallet_failed", "The wallet could not sign"] as const);
          throw Object.assign(new Error(why, { cause: error }), { code });
        }
      },
      async send(transaction) {
        signature = await deps.send(transaction);
        // From here the order is on its way: it is tracked to the end, never sent again.
        onStep?.("sent");
        return signature;
      },
    });
    return signature!;
  } catch (error) {
    if (slipped(error)) return null;
    if (signature && error && typeof error === "object") Object.assign(error, { signature });
    throw error;
  }
}

export function createRealMarket(options: {
  api: string;
  /** Solana RPC for the wallet's balances. */
  rpc: string;
  cluster: "devnet" | "mainnet";
  splits: string[];
  /** Receipt markets (ADR-0015), listed before the splits. */
  receipts?: string[];
  /** The `splits` a receipt market on the same Stock replaced. */
  old?: string[];
}): MarketData {
  // The page's starter may have sent the first reads already: the market takes those over.
  const rest = createRestClient({ baseUrl: options.api, fetch: takeOver });
  const { receipts = [], old = [] } = options;
  const shown = (split: SplitSummary) =>
    options.splits.includes(split.id) && split.status.phase === "open";
  /** Each receipt market as last read. */
  const markets = new Map<string, ReceiptMarketData>();
  const tapes = new Map<string, TapeItem[]>();
  /** Each split's WS `trades` subscription: its last sequence says whether anything printed. */
  const prints = new Map<string, Store<readonly TradePrint[]>>();
  const listeners = new Set<() => void>();
  let started = false;
  let owner: string | null = null;
  let sign: SignTransaction | null = null;
  let socket: WebSocketClient | undefined;
  const clock = serverClock(
    () => socket?.lastHello() ?? null,
    () => socket?.requestHello(),
  );
  let dayNow = Date.now();
  let nextMinute: ReturnType<typeof setTimeout> | undefined;
  /**
   * The connected wallet's entries, by event, and the last print read on each split. `reading` is
   * the read under way: the next one starts where it stops, so a poll never reads the same prints.
   */
  const fresh = () => ({
    entries: new Map<string, Entry>(),
    read: new Map<string, number>(),
    since: undefined as number | undefined,
    /** Its entries on receipt markets, and whether that read has reached the oldest. */
    receipts: new Map<string, ReceiptEntry>(),
    whole: false,
    reading: Promise.resolve(),
  });
  let ledger = fresh();
  let snapshot: Snapshot = {
    at: Date.now(),
    splits: [],
    trades: [],
    positions: [],
    totalUsd: null,
    wallet: null,
    activity: [],
    early: [],
    overviews: Object.fromEntries(receipts.map((id) => [id, null])),
  };

  // A hidden tab's clock stands still, so no sparkline or chart is fetched again as it would move.
  const publish = (patch: Partial<Snapshot>) => {
    snapshot = { ...snapshot, at: hidden() ? snapshot.at : Date.now(), ...patch };
    for (const listener of listeners) listener();
  };

  // A failed read keeps what is on screen; the next event or poll reads again.
  const report = (error: unknown) => console.error("Verticals API:", error);

  /**
   * The splits the first poll listed, from when they are in until its rows show. The wallet's first
   * read goes out against these, and so does not wait for the poll's stats.
   */
  let listedSplits: SplitSummary[] | null = null;

  /** The splits, without the receipt markets: those have routes of their own. */
  const splits = () =>
    (listedSplits ?? snapshot.splits).filter((split) => split.generation !== "receipt");

  /** When the market's first entry printed: no wallet has activity before it. Read once. */
  let opened: Promise<number> | undefined;
  function openedAt() {
    opened ??= Promise.all(
      splits().map(async (split) => {
        // Oldest first.
        const { data } = await rest.get("/v1/splits/{split}/activity", {
          path: { split: split.id },
          query: { limit: 1 },
        });
        return data.items[0]?.block_time ?? Infinity;
      }),
    ).then((times) => Math.min(...times));
    // A failed read asks again next time.
    opened.catch(() => (opened = undefined));
    return opened;
  }

  /**
   * The wallet's Buys, Sells and stakes, newest first: the whole history on the first read, then back
   * to where the last read started.
   */
  async function readActivity(address: string, held: Promise<ReceiptPosition[]>) {
    const mine = ledger;
    mine.reading = mine.reading.then(async () => {
      await Promise.all([readPrints(mine, address), readEntries(mine, address, await held)]);
    });
    await mine.reading;
    return [
      ...mine.entries.values(),
      ...[...mine.receipts.values()].flatMap((entry) => {
        const market = markets.get(entry.market);
        return (market && receiptEntry(entry, market.receipt_decimals)) ?? [];
      }),
    ].sort((a, b) => b.block_time - a.block_time || b.seq - a.seq);
  }

  /**
   * The wallet's entries on receipt markets. They are listed once final, so a balance whose last order
   * is not in yet asks for them again; with every one in, the API is asked nothing.
   */
  async function readEntries(
    mine: ReturnType<typeof fresh>,
    address: string,
    held: ReceiptPosition[],
  ) {
    const entries = [...mine.receipts.values()];
    const missing = held.some(
      ({ market, wallet_seq: seq }) =>
        seq != null && !entries.some((entry) => entry.market === market && entry.seq >= seq),
    );
    if (!receipts.length || (mine.whole && !missing)) return;
    try {
      let cursor: string | undefined;
      do {
        const { data } = await rest.get("/v1/wallets/{wallet}/receipt-activity", {
          path: { wallet: address },
          query: { cursor, limit: 100 },
        });
        const known = mine.receipts.size;
        for (const entry of data.entries)
          if (receipts.includes(entry.market))
            mine.receipts.set(`${entry.signature}/${entry.event_index}`, entry);
        cursor = data.next_cursor ?? undefined;
        // A page with nothing new on it: the rest was read before.
        if (mine.whole && mine.receipts.size === known) break;
      } while (cursor);
      mine.whole = true;
    } catch (error) {
      report(error);
    }
  }

  async function readPrints(mine: ReturnType<typeof fresh>, address: string) {
    // A poll with nothing new on any split asks the API nothing.
    const sockets = splits().map(
      (split) => [split.id, prints.get(split.id)?.getSnapshot()] as const,
    );
    if (sockets.every(([id, socket]) => nothingNew(mine.read.get(id), socket))) return;
    try {
      const started = Date.now();
      // ponytail: the route pages a few days of block time at a time, back to 1970 (VER-46), so a read
      // stops once its cursor passes the last read's start or the market's first entry. Drop this
      // when the route ends at the wallet's oldest entry.
      const floor = mine.since ?? (await openedAt());
      let cursor: string | undefined;
      do {
        const { data } = await rest.get("/v1/wallets/{wallet}/activity", {
          path: { wallet: address },
          query: { cursor, limit: 100 },
        });
        for (const item of data.items) {
          // The MVP has no mint or merge.
          if (item.kind === "full_sets_minted" || item.kind === "full_sets_merged") continue;
          if ((item.kind === "traded" ? item.trader : item.owner) !== address) continue;
          if (!splits().some((split) => split.id === item.split)) continue;
          mine.entries.set(`${item.signature}/${item.event_index}`, { ...item, usd: usdOf(item) });
        }
        cursor = data.next_cursor ?? undefined;
      } while (cursor && cursorTime(cursor) >= floor);
      // An entry reaches the API a little after its block time, so the next read goes back a while.
      mine.since = started - LATE;
      for (const [id, socket] of sockets)
        if (socket?.status === "live") mine.read.set(id, socket.lastSeq ?? 0);
    } catch (error) {
      report(error);
    }
  }

  // The stakes as the API last read them, and this wallet's exits it has not counted yet.
  let stakeItems: StakeItem[] = [];
  const exits = new Map<string, Exit>();
  // The wallet's accounts on receipt markets, as the API last read them.
  let receiptItems: ReceiptPosition[] = [];

  /** The wallet's accounts on the receipt markets the app shows. */
  async function readAccounts(wallet: string) {
    const items: ReceiptPosition[] = [];
    let after: string | undefined;
    do {
      const { data } = await rest.get("/v1/wallets/{wallet}/receipt-positions", {
        path: { wallet },
        query: { after_market: after },
      });
      items.push(...data.positions);
      after = data.next_market ?? undefined;
    } while (after);
    return items.filter((item) => receipts.includes(item.market));
  }

  /** The wallet's stakes in the allowlisted splits. */
  async function readStakes(wallet: string) {
    const items: StakeItem[] = [];
    if (!options.splits.length) return items;
    let cursor: string | undefined;
    do {
      const { data } = await rest.get("/v1/wallets/{wallet}/stakes", {
        path: { wallet },
        query: { cursor },
      });
      items.push(...data.items);
      cursor = data.next_cursor ?? undefined;
    } while (cursor);
    // Those the rows name. Before the first rows show, those they will name: each receipt market
    // read so far and each split listed.
    return items.filter(({ split }) =>
      listedSplits
        ? markets.has(split) || listedSplits.some((each) => each.id === split)
        : snapshot.splits.some((each) => each.id === split),
    );
  }

  // Balances move with the wallet's own orders and anything sent to it, so they are read on connect,
  // with the splits, and on the poll.
  // Reads overlap (the poll, a fill, a switch): one that started earlier never covers a later one.
  let readsStarted = 0;
  let readShown = 0;
  // Positions, stakes and activity are read split by split, so a wallet that connects before the
  // first poll knows its markets waits: every receipt market's detail in or failed, the splits listed.
  let marketsKnown = false;
  // Wallet reads that landed before any poll's rows showed. They show with the first rows, or are
  // let go if the poll that shows those rows reads the wallet itself.
  const unshown: (() => void)[] = [];
  // The newest wallet read: when it went out, how many receipt markets had been read by then, and
  // whether one of its reads failed. It tells the first poll whether a read sent ahead is still good.
  let newest: { at: number; markets: number; failed: boolean } | null = null;
  async function readWallet() {
    const address = owner;
    if (!address || !marketsKnown) return;
    const read = ++readsStarted;
    const sent = { at: performance.now(), markets: markets.size, failed: false };
    newest = sent;
    // A failed read keeps the accounts last shown.
    const accounts = receipts.length
      ? readAccounts(address).catch((error) => {
          report(error);
          sent.failed = true;
          return receiptItems;
        })
      : Promise.resolve([]);
    // A wallet's first activity read can take a while, so the balances show without waiting for it.
    const mine = ledger;
    const activity = readActivity(address, accounts);
    const [balances, held, stakes] = await Promise.all([
      tokenBalances(options.rpc, address).catch((error) => {
        sent.failed = true;
        throw error;
      }),
      accounts,
      // A failed read keeps the stakes last shown.
      readStakes(address).catch((error) => {
        report(error);
        sent.failed = true;
        return null;
      }),
    ]);
    // Disconnected or switched while reading, or a later read already shows.
    const late = () => owner !== address || read < readShown;
    const land = () => {
      if (late()) return;
      readShown = read;
      receiptItems = held;
      const positions: Position[] = splits().flatMap((split) =>
        split.verticals.flatMap((vertical) => {
          const tokens = vertical.mint ? balances.get(vertical.mint) : undefined;
          if (!tokens?.amount) return [];
          return [
            {
              split: split.id,
              vertical: vertical.index,
              tokens,
              costUsd: null,
              costBacking: null,
              entryUsd: null,
            },
          ];
        }),
      );
      for (const item of held) {
        const market = markets.get(item.market);
        if (market) positions.push(...receiptHoldings(item, market.receipt_decimals));
      }
      if (stakes) stakeItems = stakes;
      const items = stakes ? lessExits(stakes, exits) : null;
      const show = (entries: Entry[] | null) =>
        publish({
          wallet: {
            usdc: balances.get((options.cluster === "mainnet" ? USDC : TEST_USD).mint) ?? {
              amount: BigInt(0),
              decimals: 6,
            },
            tokens: Object.fromEntries(balances),
            stakes: [
              ...receiptStakes(held, mine.whole ? [...mine.receipts.values()] : null),
              ...(items
                ? stakesOf(items, entries ?? [])
                : (snapshot.wallet?.stakes ?? []).filter((item) => !receipts.includes(item.split))),
            ],
            accounts: held.map((item) => item.market),
          },
          positions: withCosts(positions, entries ?? []),
          activity: entries,
        });
      // What this wallet's last read found, until this one finishes; null on its first read.
      show(snapshot.wallet ? snapshot.activity : null);
      // Done once the balances show: the activity read pages back through the wallet's history.
      void activity.then((entries) => {
        if (!late()) show(entries);
      }, report);
    };
    // A read sent ahead can land before the first poll ends. It shows with that poll's rows, never
    // before them: until then the screens have no splits to put the wallet's holdings in.
    if (splitsShown) land();
    else unshown.push(land);
  }

  /** A split's Stock in USD, oldest first. */
  const backingCandles = (id: string, query: { interval: "1m" | "1h"; from: number; to: number }) =>
    (receipts.includes(id)
      ? rest.get("/v1/receipt-markets/{market}/backing/candles", { path: { market: id }, query })
      : rest.get("/v1/splits/{split}/backing/candles", { path: { split: id }, query })
    ).then(({ data }) => data.items);

  /**
   * Each split's Stock price in USD as its 24H window opened. The window moves once a minute, so one
   * read takes the minutes up to `OPENS_AHEAD` past the window too: the next opens, already past.
   */
  const opens = new Map<string, { from: number; items: Promise<BackingCandle[] | null> }>();
  function stockCandlesAt(split: string, from: number) {
    let known = opens.get(split);
    if (!known || from < known.from || from - known.from > OPENS_AHEAD) {
      const items = backingCandles(split, {
        interval: "1m",
        // Back as far as the API's USD values do, for the last reading before the window.
        from: from - 15 * MINUTE,
        // A receipt answer can use another 15 minutes of opens from this cached read.
        to: from + (receipts.includes(split) ? 2 : 1) * OPENS_AHEAD,
      }).catch((error) => {
        report(error);
        // The next read asks again.
        if (opens.get(split)?.items === items) opens.delete(split);
        return null;
      });
      known = { from, items };
      opens.set(split, known);
    }
    return known.items;
  }

  const priced = async (split: SplitSummary) => {
    if (!split.stats_24h) return split;
    const { from } = split.stats_24h;
    const items = await stockCandlesAt(split.id, from);
    return inUsd(split, items && closeBefore(items, from));
  };

  /** The Stock's last price in USD. An hour's candle is live, and a week reaches past a weekend. */
  async function readUsd(id: string) {
    const to = Math.ceil(Date.now() / HOUR) * HOUR;
    const items = await backingCandles(id, { interval: "1h", from: to - 7 * 24 * HOUR, to });
    return items.length ? Number(items.at(-1)!.close) : null;
  }

  async function readMarket(id: string) {
    const { data } = await rest.get("/v1/receipt-markets/{market}", { path: { market: id } });
    // The socket may have brought a later state while this read was out.
    const known = markets.get(id);
    if (!known || data.seq >= known.seq) markets.set(id, data);
    return markets.get(id)!;
  }

  /**
   * What each receipt market's row is made of besides its detail, each part as last read and the
   * poll that read it. A part from an earlier poll than the one it would replace is dropped.
   */
  const parts = new Map<
    string,
    {
      /** The Stock's USD price; null with none. */
      usd?: { read: number; value: number | null };
      stats?: {
        value: ReceiptStats;
        day: DayOpens | null;
        /** The Stock's USD candles around the open: undefined until read. */
        backing?: BackingCandle[] | null;
      };
    }
  >();
  const partsOf = (id: string) => {
    let known = parts.get(id);
    if (!known) parts.set(id, (known = {}));
    return known;
  };

  /** A receipt market's row as its parts stand; null until its detail and USD price are read. */
  function receiptRow(id: string): SplitSummary | null {
    const market = markets.get(id);
    const { usd, stats } = parts.get(id) ?? {};
    if (!market || !usd) return null;
    const from = stats?.day ? dayFrom(stats.day, dayNow) : stats?.value.stats_24h.from;
    const row = receiptSplit(market, stats?.value ?? null, usd.value);
    const split = stats?.day && from !== undefined ? withDay(row, stats.day, from) : row;
    if (!stats || usd.value === null) return split;
    // The USD change waits for the Stock's price at the open: till then it is unknown.
    if (stats.backing === undefined)
      return {
        ...split,
        verticals: split.verticals.map((each) => ({ ...each, change_24h_pct: null })),
      };
    return inUsd(
      split,
      stats.backing && from !== undefined ? closeBefore(stats.backing, from) : null,
    );
  }

  /** Move the rows' window from the current clock, even when a timer woke up late. */
  function refreshDay(time?: ReturnType<typeof clock.sample>) {
    clearTimeout(nextMinute);
    if (hidden() || ![...parts.values()].some(({ stats }) => stats?.day)) return;
    const { now, refreshIn } = time ?? clock.sample();
    const minute = Math.floor(now / MINUTE);
    const changed = minute !== Math.floor(dayNow / MINUTE);
    dayNow = now;
    nextMinute = setTimeout(() => refreshDay(), Math.min((minute + 1) * MINUTE - now, refreshIn));
    if (!changed) return;
    const update = (rows: SplitSummary[]) =>
      rows.map((row) => (parts.get(row.id)?.stats?.day ? (receiptRow(row.id) ?? row) : row));
    // Keep chart reads on the poll and socket updates.
    publish({
      at: snapshot.at,
      splits: update(snapshot.splits),
      early: snapshot.early && update(snapshot.early),
    });
  }

  /**
   * Puts a receipt market's row, as its parts now stand, where the screens read it: among the early
   * rows until every market has been read once, then in place of its row in the splits.
   */
  function show(id: string) {
    const row = receiptRow(id);
    if (!row) return;
    const { early, splits } = snapshot;
    if (early)
      publish({
        early: [...early.filter((each) => each.id !== id), row].sort(
          (a, b) => receipts.indexOf(a.id) - receipts.indexOf(b.id),
        ),
      });
    else if (splits.some((each) => each.id === id))
      publish({ splits: splits.map((each) => (each.id === id ? row : each)) });
  }

  /**
   * One receipt market, part by part, for poll `read`. Its row shows once its detail and USD price
   * are in; its stats and the Stock's price at their open fill it in as each lands, so a slow or
   * failed one holds nothing else. The stats come from the market's overview when it is due, or the
   * page's starter sent it, and from its 24H stats read otherwise. A part that fails keeps what was
   * read before. `detail` is done once the detail has landed or failed. `parts` is done once every
   * part has landed, or the stats were refused: those are asked again on the side.
   */
  function readReceipt(id: string, read: number, waking: boolean) {
    const fresh = (part?: { read: number }) => read >= (part?.read ?? 0);
    // The Stock's price as the 24H window opens goes out with the first stats, not after them: the
    // window opens a day before this minute. A minute earlier allows for clock skew, and `stockCandlesAt`
    // reads again for stats that name a window outside this one. Later polls leave it to the stats.
    if (read === 1 && !opens.has(id))
      void stockCandlesAt(id, Math.floor(Date.now() / MINUTE) * MINUTE - 24 * HOUR - MINUTE);
    const detail = readMarket(id).catch(report);
    const ready = Promise.all([
      detail,
      readUsd(id).then(
        (value) => {
          if (fresh(partsOf(id).usd)) partsOf(id).usd = { read, value };
        },
        (error) => {
          report(error);
          // With no price read yet, the market shows in its Stock.
          partsOf(id).usd ??= { read, value: null };
        },
      ),
    ]).then(() => show(id));
    const parts = Promise.all([
      ready,
      due(id) || wasStarted(overviewUrl(id))
        ? readOverview(id, read)
        : statsDue(id, waking)
          ? readStats(id, read)
          : undefined,
    ]);
    return { detail, parts };
  }

  type StatsRequest = { tick: number; at: number; sent: number; order: number };
  type StatsReads = {
    pending?: StatsRequest;
    last?: { request: StatsRequest; day: DayOpens | null };
    failed?: boolean;
  };
  const statsReads = new Map<string, StatsReads>();
  let statsOrder = 0;

  function askStats(id: string, tick: number, at: number, url: string) {
    let reads = statsReads.get(id);
    if (!reads) statsReads.set(id, (reads = {}));
    const request = {
      tick,
      at,
      sent: performance.now() - startedElapsed(url),
      order: ++statsOrder,
    };
    reads.pending = request;
    return request;
  }

  function finishStats(id: string, request: StatsRequest, failed: boolean) {
    const reads = statsReads.get(id)!;
    if (reads.pending === request) {
      reads.pending = undefined;
      reads.failed = failed;
    }
    return reads;
  }

  function statsDue(id: string, waking: boolean, tick = true) {
    const reads = statsReads.get(id);
    const last = reads?.last;
    if (!last || reads?.failed) return true;
    if (!last.day) return tick || performance.now() - last.request.at >= POLL_MS;
    if (id === focusedMarket()) {
      return (
        splitReads - last.request.tick >= 2 ||
        (waking && performance.now() - last.request.at >= MINUTE)
      );
    }
    return performance.now() - last.request.at >= OVERVIEW_MS;
  }

  /**
   * Poll `read`'s 24H stats read for a market. A refusal is asked again on the side, unless the
   * poll's overview has been asked for since: it carries the stats in their place. Stats read after
   * the overview, as its 404 sends, are asked again.
   */
  function readStats(id: string, read: number) {
    const at = pollAt;
    const stats = () => statsOnce(id, read, at);
    const afterOverview = overviewAsked.get(id) === read;
    return stats().catch((error) => {
      report(error);
      if (retryable(error))
        void statsAgain(
          () => (afterOverview || overviewAsked.get(id) !== read ? stats() : Promise.resolve()),
          read,
        );
    });
  }

  /** Poll `read`'s 24H stats read for a market, once. */
  function statsOnce(id: string, read: number, at: number) {
    const url = new URL(`/v1/receipt-markets/${encodeURIComponent(id)}/stats-24h`, options.api);
    const request = askStats(id, read, at, url.href);
    return rest.get("/v1/receipt-markets/{market}/stats-24h", { path: { market: id } }).then(
      ({ data }) => landStats(id, data, request),
      (error) => {
        finishStats(id, request, true);
        throw error;
      },
    );
  }

  /**
   * Poll `read`'s 24H stats for a market, from its stats read or its overview. A market's first stats
   * show at once. Later ones wait for their open, so a poll never blanks the change already shown.
   */
  async function landStats(id: string, data: ReceiptStats, request: StatsRequest) {
    const reads = finishStats(id, request, false);
    if (request.order < (reads.last?.request.order ?? 0)) return;
    const day = dayOpens(data);
    reads.last = { request, day };
    const time = day ? clock.bound(data.stats_24h.to, performance.now() - request.sent) : undefined;
    const part = partsOf(id);
    if (!part.stats) {
      part.stats = { value: data, day };
      refreshDay(time);
      show(id);
    } else if (day) {
      refreshDay(time);
    }
    const backing = await stockCandlesAt(id, data.stats_24h.from);
    if (reads.last.request !== request) return;
    part.stats = { value: data, day, backing };
    refreshDay();
    show(id);
  }

  /**
   * The overviews (ADR-0016). For each market: the start of the poll its last overview is for, the
   * last poll that asked for one, and whether a request is out. A market whose overview read answered
   * 404 has none to give until the page loads again.
   */
  const overviewFrom = new Map<string, number>();
  const overviewAsked = new Map<string, number>();
  const overviewOut = new Set<string>();
  const noOverview = new Set<string>();
  /** What each screen shown that draws from overviews names: its markets, or "all" (`readOverviews`). */
  const named = new Set<{ markets: string[] | "all" }>();

  const stakeDialogs = new Set<{ market: string }>();

  function focusedMarket() {
    const stake = [...stakeDialogs].at(-1);
    if (stake) return stake.market;
    const trade = [...named].findLast(({ markets }) => markets !== "all" && markets.length === 1);
    return trade?.markets[0];
  }

  function focusChanged(previous: string | undefined) {
    const id = focusedMarket();
    if (!id || id === previous || !splitReads || hidden() || !receipts.includes(id)) return;
    const reads = statsReads.get(id);
    const at = reads?.last?.request.at;
    if (at === undefined || reads?.pending || performance.now() - at <= MINUTE) return;
    // This tick's overview already answers for the stats, including when it is retrying.
    if (overviewAsked.get(id) === splitReads && !noOverview.has(id)) return;
    void readStats(id, splitReads);
  }

  /** The overview read's URL, as the REST client and the page's starter build it. */
  const overviewUrl = (id: string) =>
    new URL(`/v1/receipt-markets/${encodeURIComponent(id)}/overview`, options.api).href;

  /** A screen shown names the market: it draws from the market's overview. */
  const isNamed = (id: string) =>
    [...named].some(({ markets }) => markets === "all" || markets.includes(id));

  /**
   * A screen shown names the market, and its overview is due: the app has none for it, or its last
   * is for a poll 5 minutes ago or more. The latest poll has not asked for it yet, and a market whose
   * read is out is not asked again. The age is by `performance.now`: setting the computer's clock
   * moves neither it nor the poll's timer.
   */
  function due(id: string) {
    if (noOverview.has(id) || overviewOut.has(id) || overviewAsked.get(id) === splitReads)
      return false;
    if (!isNamed(id)) return false;
    const from = overviewFrom.get(id);
    return from === undefined || performance.now() - from >= OVERVIEW_MS;
  }

  /**
   * Poll `read`'s overview of a market, in place of its 24H stats: its stats fill the market's row
   * in, and the screens draw its charts. A refusal is asked again as the stats are: the overview
   * while a screen shown names the market, its 24H stats once none does. A 404 sends the market back
   * to its stats and candles until the page loads again, and reads its stats now. Any other failure
   * keeps what is shown, and the overview stays due.
   */
  function readOverview(id: string, read: number) {
    const at = pollAt;
    overviewAsked.set(id, read);
    // A plain GET of the starter's URL, with no signal, so the first poll takes the starter's over.
    const overview = () => {
      overviewOut.add(id);
      const request = askStats(id, read, at, overviewUrl(id));
      return rest
        .get("/v1/receipt-markets/{market}/overview", { path: { market: id } })
        .finally(() => overviewOut.delete(id))
        .then(
          ({ data }) => {
            landOverview(id, data, at);
            return landStats(id, data.stats, request);
          },
          (error) => {
            finishStats(id, request, true);
            if ((error as { status?: unknown } | null)?.status !== 404) throw error;
            report(error);
            dropOverview(id);
            return readStats(id, read);
          },
        );
    };
    return overview().catch((error) => {
      report(error);
      if (retryable(error))
        void statsAgain(() => (isNamed(id) ? overview() : statsOnce(id, read, at)), read);
    });
  }

  /** A market's overview, for the poll that started `at`: kept unless a later one is in. */
  function landOverview(id: string, { hourly, five_minute }: Overview, at: number) {
    if (noOverview.has(id) || (overviewFrom.get(id) ?? -Infinity) > at) return;
    overviewFrom.set(id, at);
    publish({ overviews: { ...snapshot.overviews, [id]: { hourly, five_minute } } });
  }

  /** The market has no overview to give: its screens draw from candles, as before ADR-0016. */
  function dropOverview(id: string) {
    noOverview.add(id);
    overviewFrom.delete(id);
    const overviews = { ...snapshot.overviews };
    delete overviews[id];
    publish({ overviews });
  }

  /**
   * Reads each overview due now, for the latest poll: as a screen that draws from them is entered,
   * and as the tab is shown again. A hidden tab reads none.
   */
  function readDue(waking = false) {
    if (!splitReads || hidden()) return;
    for (const id of receipts) {
      if (due(id)) void readOverview(id, splitReads);
      else if (waking && !statsReads.get(id)?.pending && statsDue(id, true, false)) {
        void readStats(id, splitReads);
      }
    }
  }

  /**
   * Asks again for poll `read`'s stats, which the API refused: its 24H stats read, or the overview
   * that carries them. About a second later, as its `Retry-After` says, and `STATS_RETRIES` times at
   * most. The waits are spread a little, so tabs refused together do not all come back together. A
   * hidden tab asks once it is shown. A newer poll reads the stats itself.
   */
  async function statsAgain(stats: () => Promise<void>, read: number) {
    for (let retry = 1; retry <= STATS_RETRIES; retry++) {
      const wait = STATS_RETRY_MS * (1 + Math.random() / 4);
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (hidden()) await untilShown();
      if (read < splitReads) return;
      try {
        return await stats();
      } catch (error) {
        report(error);
        if (!retryable(error)) return;
      }
    }
  }

  // Polls overlap when the API is slow: one that started earlier never replaces a later one's splits.
  let splitReads = 0;
  let splitsShown = 0;
  /** When the latest poll started, by `performance.now`: the overviews it reads are for that time. */
  let pollAt = 0;
  async function readSplits(waking: boolean) {
    const read = ++splitReads;
    pollAt = performance.now();
    refreshDay();
    const reads = receipts.map((id) => readReceipt(id, read, waking));
    const list = Promise.resolve(
      options.splits.length ? rest.get("/v1/splits").then(({ data }) => data) : [],
    ).then((listed) =>
      // In the order the allowlist gives, so the screens list the Stocks the same way each time.
      options.splits.flatMap((id) => listed.find((split) => split.id === id) ?? []).filter(shown),
    );
    // The wallet's first read goes out once its markets are known: every detail in or failed, and
    // the splits listed. It uses no stats and no USD change, so it waits for neither.
    const ahead = Promise.all([list, ...reads.map((each) => each.detail)]).then(([splits]) => {
      if (marketsKnown) return false;
      marketsKnown = true;
      listedSplits = splits;
      void readWallet().catch(report);
      return true;
    });
    const [splits, readAhead] = await Promise.all([
      list,
      ahead,
      ...reads.map((each) => each.parts),
    ]);
    const others = (await Promise.all(splits.map(priced))).map((split) =>
      old.includes(split.id) ? { ...split, generation: "old" as const } : split,
    );
    if (read < splitsShown) return;
    const first = !splitsShown;
    splitsShown = read;
    publish({
      splits: [...receipts.flatMap((id) => receiptRow(id) ?? []), ...others],
      early: null,
    });
    // The rows are on screen: wallet reads go against them from here.
    listedSplits = null;
    const held = unshown.splice(0);
    // Only one poll ever reads the wallet ahead of its rows. What that read found shows with these
    // rows when they are that poll's, they are the first on screen, and the read is still good:
    // none of it failed, no receipt market has been read since it went out, and it is not old. This
    // poll then does not read the wallet again.
    if (
      first &&
      readAhead &&
      newest &&
      !newest.failed &&
      newest.markets === markets.size &&
      performance.now() - newest.at <= AHEAD_MS
    ) {
      for (const land of held) land();
      return;
    }
    // Otherwise the poll reads the wallet as it ends, as every later poll does. A read from before
    // the first rows is let go, held or still out: it never shows.
    if (first) readShown = readsStarted + 1;
    await readWallet();
  }

  /** A socket update to one split's pool. Before the first REST read there is nothing to update. */
  function applyPool(id: string, pool: Parameters<typeof withPool>[1]) {
    const { splits, early } = snapshot;
    if (![...splits, ...(early ?? [])].some((each) => each.id === id)) return;
    const update = (list: SplitSummary[]) =>
      list.map((each) => (each.id === id ? withPool(each, pool) : each));
    publish({ splits: update(splits), early: early && update(early) });
  }

  function showTape(split: string, tape: TapeItem[]) {
    tapes.set(split, tape);
    publish({ trades: [...tapes.values()].flat().sort((a, b) => b.block_time - a.block_time) });
  }

  /** The socket's prints for one split. Before the first REST read there is no tape to add to. */
  function applyPrints(split: string, prints: readonly (TradePrint | ReceiptPrint)[]) {
    const tape = tapes.get(split);
    if (!tape) return;
    const now = Date.now();
    const decimals = markets.get(split)?.backing_decimals;
    const next =
      decimals === undefined
        ? withPrints(tape, prints as readonly TradePrint[], now)
        : withNewer(
            tape,
            (prints as readonly ReceiptPrint[]).flatMap(
              (print) => receiptTrade(print, decimals, { slot: print.slot, time: now }) ?? [],
            ),
          );
    if (next !== tape) showTape(split, next);
  }

  /** One split's tape over REST, once at start: the socket's prints carry no block time or price. */
  async function readTrades(split: string) {
    if (receipts.includes(split)) {
      const { seq, backing_decimals } = markets.get(split) ?? (await readMarket(split));
      // Oldest first, from a sequence, with stakes among the trades: far enough back for a full tape.
      const { data, asOf } = await rest.get("/v1/receipt-markets/{market}/activity", {
        path: { market: split },
        query: { after_seq: seq > 200 ? seq - BigInt(200) : BigInt(0), limit: 200 },
      });
      const head = { slot: asOf.slot, time: asOf.blockTime };
      showTape(
        split,
        data.prints
          .flatMap((print) => receiptTrade(print, backing_decimals, head) ?? [])
          .reverse()
          .slice(0, TAPE),
      );
      return;
    }
    const { data } = await rest.get("/v1/splits/{split}/trades", {
      path: { split },
      query: { limit: TAPE },
    });
    showTape(split, data.items);
  }

  /**
   * Runs `apply` with a live subscription's data when it reaches a new sequence: once per burst. A
   * resumed subscription that missed nothing keeps its sequence, so nothing runs again.
   */
  function watch<T>(store: Store<T>, apply: (data: T) => void) {
    let seen: number | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    store.subscribe(() => {
      const { status, lastSeq } = store.getSnapshot();
      if (status !== "live" || lastSeq === seen) return;
      seen = lastSeq;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const { data } = store.getSnapshot();
        if (data !== undefined) apply(data);
      }, 300);
    });
  }

  // The timer for the next poll: none once it has fired, till a poll starts again.
  let nextPoll: ReturnType<typeof setTimeout> | undefined;
  /** Reads the splits now, and again every `POLL_MS` while the tab is shown. */
  function poll(waking = false) {
    void readSplits(waking).catch(report);
    nextPoll = setTimeout(() => {
      nextPoll = undefined;
      if (!hidden()) poll();
    }, POLL_MS);
  }

  // The market starts in the browser, on the first subscriber: the server only renders the shell.
  function start() {
    started = true;
    socket = new WebSocketClient({
      url: options.api.replace(/^http/, "ws") + "/v1/ws",
      rest,
      createSocket(url) {
        const ws = new WebSocket(url);
        // The client's first frame is the hello. Read its clock after the client has handled it.
        ws.addEventListener("message", () => queueMicrotask(() => refreshDay()), { once: true });
        return ws;
      },
    });
    poll();
    // The first poll has taken over each read the page's starter sent that it could: the rest go.
    forgetStarted();
    // A hidden tab skips its polls. Shown again, its clock moves on at once, so the screens fetch
    // what has gone stale, and it polls if a poll came due while it was hidden. The timer says so,
    // not the wall clock, which can be set back. That poll reads each overview due; one due with no
    // poll due, as for a page opened in a background tab, is read at once too.
    if (typeof document !== "undefined")
      document.addEventListener("visibilitychange", () => {
        refreshDay();
        if (hidden()) return;
        publish({});
        if (nextPoll === undefined) poll(true);
        else readDue(true);
      });
    for (const split of options.splits) {
      // A trade costs the API no read: every open page applies what the socket sent.
      watch(socket.split({ split }), (pool) => applyPool(split, pool));
      const store = socket.trades({ split });
      prints.set(split, store);
      follow(split, store);
    }
    for (const market of receipts) {
      watch(socket.receiptMarket({ market }), (data) => {
        if (data.seq < (markets.get(market)?.seq ?? data.seq)) return;
        markets.set(market, data);
        if (parts.get(market)?.stats?.day) {
          show(market);
          return;
        }
        applyPool(market, { ...data, prices: data.verticals.map((each) => each.price) });
      });
      follow(market, socket.receiptActivity({ market }));
    }
  }

  /** One split's tape, and the wallet's own orders on it. */
  function follow(split: string, store: Store<readonly (TradePrint | ReceiptPrint)[]>) {
    // The newest sequence the socket had sent; null before its first list, which is history.
    let last: number | null = null;
    watch(store, (list) => {
      applyPrints(split, list);
      const since = last;
      last = list.reduce((max, print) => Math.max(max, Number(print.seq)), last ?? 0);
      // The wallet's own order or stake, just printed: its balances and activity are read now,
      // since the poll's activity read skips a split until the socket shows something new.
      if (
        since !== null &&
        list.some(
          (print) =>
            print.seq > since && ("trader" in print ? print.trader : print.owner) === owner,
        )
      )
        void readWallet().catch(report);
    });
    // Prints that came while the tape was being read go on top once it is in.
    void readTrades(split)
      .then(() => {
        const { data } = store.getSnapshot();
        if (data) applyPrints(split, data);
      })
      .catch(report);
  }

  const orders = () =>
    receiptOrders(
      rest,
      (id) => markets.get(id),
      owner,
      (id) => {
        // The trade page quotes off a market's early row, before every market is in.
        const usd = (snapshot.early ?? snapshot.splits).find((split) => split.id === id)?.backing
          .price_usd.value;
        return usd == null ? null : Number(usd);
      },
    );

  return {
    subscribe(listener) {
      listeners.add(listener);
      if (!started) start();
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    async candles(
      { split, vertical, interval, from, to, usd, fill },
      each = (read) => read(),
      signal,
      twoWindows,
    ) {
      // The API takes interval-aligned bounds and pages long ranges.
      const step = INTERVAL_MS[interval];
      const start = Math.floor(from / step) * step;
      const end = Math.ceil(to / step) * step;
      /**
       * One window's candles, a page at a time: the API may stop a page early, with a cursor.
       * `failed` hears of a request that failed for good while it still holds its turn.
       */
      const pages = async (
        from: number,
        to: number,
        signal?: AbortSignal,
        failed?: (error: unknown) => void,
      ) => {
        const query = { vertical, interval, from, to, usd, fill };
        const items: CandleItem[] = [];
        let cursor: string | undefined;
        do {
          const page = { ...query, cursor };
          const { data } = await retried(async (last) => {
            // A hidden tab asks for no candles: a read its screen asks for again, or a retry,
            // waits till the tab is shown. So does each of two windows.
            if (hidden()) await untilShown();
            // A chart that is gone asks for no retry and no next page, and does not queue.
            signal?.throwIfAborted();
            return each(async () => {
              // Nor does it ask once its turn comes, if it went while it waited.
              signal?.throwIfAborted();
              try {
                return await (receipts.includes(split)
                  ? rest.get("/v1/receipt-markets/{market}/candles", {
                      path: { market: split },
                      query: page,
                      signal,
                    })
                  : rest.get("/v1/splits/{split}/candles", {
                      path: { split },
                      query: page,
                      signal,
                    }));
              } catch (error) {
                if (last || (error as { retryable?: unknown }).retryable !== true) failed?.(error);
                throw error;
              }
            });
          }, CANDLE_TRIES);
          items.push(...data.items);
          cursor = data.next_cursor ?? undefined;
        } while (cursor);
        return items;
      };
      const first = start + USD_PAGE[interval] * step;
      if (!twoWindows || !usd || first >= end) return pages(start, end, signal);
      // The first page's candles and the rest, asked for together: what a page and its cursor
      // read one after the other. A window that fails stops the other, as a failed page stops
      // the next: before its turn passes on, so a window waiting for that turn never asks.
      signal?.throwIfAborted();
      const both = new AbortController();
      let failure: unknown;
      const fail = (error: unknown) => {
        failure ??= error;
        both.abort();
      };
      const stop = () => both.abort(signal?.reason);
      signal?.addEventListener("abort", stop);
      try {
        const [head, tail] = await Promise.all([
          pages(start, first, both.signal, fail),
          pages(first, end, both.signal, fail),
        ]);
        return [...head, ...tail];
      } catch (error) {
        both.abort();
        throw failure ?? error;
      } finally {
        signal?.removeEventListener("abort", stop);
      }
    },
    trades: (split) => tapes.get(split) ?? null,
    readOverviews(markets) {
      const previous = focusedMarket();
      const screen = { markets };
      named.add(screen);
      readDue();
      focusChanged(previous);
      return () => {
        const previous = focusedMarket();
        named.delete(screen);
        focusChanged(previous);
      };
    },
    readStakeStats(market) {
      const previous = focusedMarket();
      const dialog = { market };
      stakeDialogs.add(dialog);
      focusChanged(previous);
      return () => {
        const previous = focusedMarket();
        stakeDialogs.delete(dialog);
        focusChanged(previous);
      };
    },
    async quote(request) {
      if (receipts.includes(request.split)) return orders().quote(request);
      const { data } = await rest.quote(withWallet(request, owner));
      return data;
    },
    async execute(request, onStep) {
      if (!owner || !sign || !socket) throw new Error("Connect a wallet first");
      const signature = await placeOrder(
        withWallet(request, owner),
        {
          rest,
          ...(receipts.includes(request.split) && orders()),
          tracker: socket,
          wallet: owner,
          sign,
          send: (transaction) => sendSigned(options.rpc, transaction, restartsOn(request)),
        },
        onStep,
      );
      if (signature === null) return null;
      if (request.action.startsWith("unstake")) {
        const before = stakeItems.find((item) => item.split === request.split)?.lp_balance.amount;
        // A second exit before the API counts the first adds to it.
        const known = exits.get(request.split);
        if (before !== undefined)
          exits.set(request.split, {
            lp: before,
            burned: (known?.lp === before ? known.burned : BigInt(0)) + request.amount,
          });
      }
      await readWallet().catch(report);
      // ponytail: the API indexes a confirmed order a little after the wallet sees it, so stakes,
      // activity and the tape read again on a timer (VER-18). A tx-landed event would replace this.
      for (const wait of [2_000, 6_000, 15_000])
        setTimeout(() => {
          void readWallet().catch(report);
          void readTrades(request.split).catch(report);
        }, wait);
      return { signature };
    },
    setWallet(next) {
      sign = next?.sign ?? null;
      const address = next?.address ?? null;
      if (address === owner) return;
      owner = address;
      ledger = fresh();
      stakeItems = [];
      receiptItems = [];
      exits.clear();
      // Nothing of the last wallet shows while the next one is read.
      publish({ wallet: null, positions: [], totalUsd: null, activity: [] });
      if (address) void readWallet().catch(report);
    },
  };
}
