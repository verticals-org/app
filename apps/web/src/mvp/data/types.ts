// The data layer's contract. Every app screen reads market data through `MarketData`; the Sample
// and Real modes are its two implementations.
//
// The API types below copy `@verticals/api-client` (pinned at db405bb), field for field and unit
// for unit: each names the type it mirrors. Real mode (real.ts) assigns the package's responses to
// them, so the type check fails where the API has moved on.

/** `components["schemas"]["Address"]`: base58, 32 bytes. Sample mode uses Stock and Vertical ids. */
export type Address = string;

/** `components["schemas"]["Price"]`: fixed-point decimal text, never a float. */
export type Price = string;

/** `components["schemas"]["Amount"]`: `amount` is in base units, never UI units. */
export type Amount = { amount: bigint; decimals: number };

/** `components["schemas"]["UsdValue"]`: display only, never used for settlement. */
export type UsdValue = { value: Price | null; priceAsOf: number | null; stale: boolean };

/** `components["schemas"]["TokenLabel"]`. */
export type TokenLabel =
  | "permanent_delegate"
  | "freeze_authority"
  | "mint_authority"
  | "pausable"
  | "scaled_ui"
  | "interest_bearing"
  | "confidential_transfer"
  | "dormant_transfer_hook";

/** `components["schemas"]["BackingToken"]`: the Stock. `symbol` and `name` are empty when unknown. */
export type BackingToken = {
  mint: Address;
  symbol: string;
  name: string;
  decimals: number;
  /** USD per whole Stock token, off the same reading as `tvl.usd`: the backing times this. */
  price_usd: UsdValue;
};

/** `components["schemas"]["MarketStatus"]`. */
export type MarketStatus = {
  paused: boolean;
  phase: "created" | "mints_ready" | "open";
  staking_paused: boolean;
  trading_paused: boolean;
};

/**
 * `components["schemas"]["MarketTvl"]`. In staking mode 1 `backing` is the pool's mark plus its fee
 * pot; `receipts` is every stake's receipt at spot, beside it, never in it.
 */
export type MarketTvl = { backing: Amount; usd: UsdValue; receipts?: Amount | null };

/** `components["schemas"]["MarketStats"]`: the last 24 complete hours. Amounts in backing base units. */
export type MarketStats = {
  from: number;
  to: number;
  volume: Amount;
  fees: Amount;
  protocol_fees: Amount;
  staker_fees: Amount;
  trade_count: bigint;
};

/** `components["schemas"]["MarketVertical"]`. */
export type MarketVertical = {
  index: number;
  mint: Address | null;
  name: string;
  symbol: string;
  /** A fraction of the Stock, not a percent. */
  opening_weight: Price;
  weight: Price | null;
  /** Backing major units per whole vertical. */
  price_backing: Price | null;
  /** USD per whole vertical. */
  price_usd: UsdValue;
  /**
   * The API documents this as the backing-price change. The screens show the USD price change, which
   * is what the canvas shows as 24H: Sample mode fills it, and Real mode turns the API's into it
   * (`inUsd` in real.ts) wherever the split has a USD price.
   */
  change_24h_pct: string | null;
  /** Exact API open in backing, before USD conversion, when the stats carry opens. */
  open_24h_backing?: Price | null;
  /** Gross traded backing in the stats window, in backing base units. */
  volume_24h: Amount | null;
};

/** `components["schemas"]["SplitSummary"]`: one Stock and its Verticals, as `GET /v1/splits` lists it. */
export type SplitSummary = {
  id: Address;
  backing: BackingToken;
  /**
   * The APY on a whole stake, in percent, compounded. Null for a pool with no fees yet.
   */
  fee_apy_pct: Price | null;
  k: number;
  labels: TokenLabel[];
  /** The API lists the split for apps to show. Not read yet: SPLITS picks what Real mode shows. */
  listed: boolean;
  /** Whole vertical tokens per backing major token. */
  n_per_token: bigint;
  statsAsOf: number | null;
  stats_24h: MarketStats | null;
  stats_stale: boolean;
  status: MarketStatus;
  tvl: MarketTvl;
  verticals: MarketVertical[];
  /**
   * Not in the API. `receipt`: a receipt market (ADR-0015), whose verticals and shares are balances
   * the program keeps for a wallet, not tokens. `old`: a split from before it on the same Stock, shown
   * only to what a wallet still has in it. Absent, a split like any other.
   */
  generation?: "receipt" | "old";
};

/**
 * `components["schemas"]["StakeItem"]`, the parts the app reads: `GET /v1/wallets/{wallet}/stakes`.
 * Backing base units except `lp_balance`. `fee_earned` plus the mix effect is `total_pnl`.
 */
export type StakeItem = {
  split: Address;
  /** LP tokens and, in staking mode 1, the stake's shares, counted alike. */
  lp_balance: Amount;
  /** What `lp_balance` claims at the pool's mark, plus `receipt_value`. */
  value: Amount;
  /** Staking mode 1 only: the receipt, per vertical. Absent while the wallet has no stake there. */
  receipt?: Amount[] | null;
  /** Staking mode 1 only: the receipt's value at spot. */
  receipt_value?: Amount | null;
  /** Value, plus what unstakes paid out, less every stake paid in. */
  total_pnl: Amount;
  fee_earned: Amount;
  /** False when the indexer could not see all of the stake's history: the figures are partial. */
  complete: boolean;
};

/** `components["schemas"]["TradeItem"]`: one Buy or Sell on a split. `block_time` is Unix ms. */
export type TradeItem = {
  block_time: number;
  commitment: "confirmed" | "finalized";
  event_index: number;
  exact: "in" | "out";
  kind: "traded";
  side: "buy" | "sell";
  signature: string;
  slot: number;
  seq: number;
  split: Address;
  trader: Address;
  vertical: number;
  tokens: Amount;
  price_before: Price;
  price_after: Price;
  gross_backing: Amount;
  fee_total: Amount;
  protocol_fee: Amount;
  staker_fee: Amount;
  sets: bigint;
  staker_sets: bigint;
  /**
   * USD per whole Stock token when the trade was indexed, or null with no price then. Each `*_usd`
   * field is its native field times this, and null with it.
   */
  usd_per_backing: Price | null;
  price_before_usd: Price | null;
  price_after_usd: Price | null;
  gross_backing_usd: Price | null;
  fee_total_usd: Price | null;
  protocol_fee_usd: Price | null;
  staker_fee_usd: Price | null;
};

/**
 * `components["schemas"]["ActivityItem"]`: one entry of `GET /v1/wallets/{wallet}/activity`. A Buy or
 * Sell is a `TradeItem` without its prices, in the Stock or in USD. The MVP has no mint or merge, so
 * the `full_sets_minted` and `full_sets_merged` kinds are left out.
 */
export type ActivityItem =
  | Omit<TradeItem, "price_before" | "price_after" | "price_before_usd" | "price_after_usd">
  | {
      block_time: number;
      commitment: "confirmed" | "finalized";
      event_index: number;
      seq: number;
      signature: string;
      slot: number;
      split: Address;
      kind: "staked" | "unstaked";
      owner: Address;
      /** The Stock staked in, or paid back out. */
      backing_amount: Amount;
      lp_amount: Amount;
      /** As on a trade: USD per whole Stock token then, and `backing_amount` times it. */
      usd_per_backing: Price | null;
      backing_amount_usd: Price | null;
      /** Staking mode 1 and receipt markets. */
      pro_rata?: ProRata | null;
    }
  | {
      block_time: number;
      commitment: "confirmed" | "finalized";
      event_index: number;
      seq: number;
      signature: string;
      slot: number;
      split: Address;
      /** Not an API kind: a receipt market's Sell of several verticals in one order. */
      kind: "sold";
      owner: Address;
      /** What it sold, per vertical in index order. */
      tokens: Amount[];
      gross_backing: Amount;
      fee_total: Amount;
      usd_per_backing: Price | null;
    };

/**
 * What an entry on a receipt market did to one vertical the wallet holds: `tokens` in base units, above
 * zero in and below zero out. `paid` is what they cost in whole Stock, with the fee in it, and `usd` that
 * in USD; both are 0 going out.
 */
export type Move = {
  vertical: number;
  tokens: bigint;
  paid: number;
  fee: number;
  usd: number | null;
};

/**
 * The parts of `components["schemas"]["ProRataQuote"]` and `["ProRataDetails"]` the app reads, per
 * vertical in index order, 6 decimals. `tokens` is what went to the wallet: an exit's remainder.
 * `receipt` is what a stake put in its receipt, or an exit released from it.
 */
export type ProRata = { tokens: Amount[] | null; receipt?: Amount[] | null };

/** The Stock an entry moved: what a Buy paid, fees in; what a Sell paid out; what was staked or unstaked. */
export function moved(item: ActivityItem): Amount {
  if ("backing_amount" in item) return item.backing_amount;
  if (item.kind === "traded" && item.side === "buy") return item.gross_backing;
  const { amount, decimals } = item.gross_backing;
  return { amount: amount - item.fee_total.amount, decimals };
}

/** `components["schemas"]["CandleItem"]`. Prices are backing per vertical; `usd_*` are USD. */
export type CandleItem = {
  bucket: number;
  open: Price;
  high: Price;
  low: Price;
  close: Price;
  /** Asked for with `fill` only: no trades, so the last close again, with no volume. */
  filled: boolean;
  is_final: boolean;
  price_ts: number | null;
  trade_count: bigint;
  usd_open: Price | null;
  usd_high: Price | null;
  usd_low: Price | null;
  usd_close: Price | null;
  usd_volume: Price | null;
  volume_backing: Amount;
  volume_tokens: Amount;
};

/**
 * `components["schemas"]["ReceiptOverviewHourly"]`: each vertical's hourly closes over
 * `[H − 24h, H + 1h)`, H the start of the API's hour, in the Stock and in USD. Every vertical has a
 * value in every bucket; `usd_close` is null without a USD price.
 */
export type OverviewHourly = {
  from: number;
  to: number;
  buckets: number[];
  verticals: { index: number; close: Price[]; usd_close: (Price | null)[] }[];
};

/**
 * `components["schemas"]["ReceiptOverviewFiveMinute"]`: each vertical's five-minute closes in the
 * Stock, the last 288 buckets up to `to`, the end of the API's current five minutes.
 */
export type OverviewFiveMinute = {
  from: number;
  to: number;
  buckets: number[];
  verticals: { index: number; close: Price[] }[];
};

/**
 * The charts of one receipt market's `components["schemas"]["ReceiptMarketOverview"]` (ADR-0016):
 * what its sparklines and the Discover cover draw. Its `stats` fill in the market's row.
 */
export type Overview = { hourly: OverviewHourly; five_minute: OverviewFiveMinute };

/** Runs one request for its caller: how sparklines keep to a few requests at once. */
export type Gate = <T>(read: () => Promise<T>) => Promise<T>;

/** The query of `GET /v1/splits/{split}/candles`, with the path's `split` alongside. */
export type CandleQuery = {
  split: Address;
  vertical: number;
  interval: "1m" | "5m" | "1h" | "1d";
  from: number;
  to: number;
  usd?: boolean;
  /**
   * Gap-free: from the pool's opening, a period with no trades still has a candle, `filled`, with
   * the last close and, with `usd`, valued at the Stock's price then.
   */
  fill?: boolean;
};

/** Mainnet USDC. A Buy names it as `input_mint` to pay in USDC, a Sell as `output_mint` to get USDC. */
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** The dollars an order takes besides the Stock: the pool only takes the Stock, so they turn into it on the way. */
export type Cash = { mint: Address; name: string };
export const USDC: Cash = { mint: USDC_MINT, name: "USDC" };
/** Takes USDC's place on devnet's receipt markets. It has no value, and no other market takes it (VER-44). */
export const TEST_USD: Cash = {
  mint: "Cc5ZnvmRgetGVKhbEbnyEdvnGNfPjGfRE5aZErADcu5t",
  name: "Test USD",
};

/** `components["schemas"]["Action"]`. */
export type Action =
  | "buy"
  | "sell"
  | "mint_full_sets"
  | "merge_full_sets"
  | "stake_position"
  | "unstake_position";

/**
 * `components["schemas"]["QuoteRequest"]`: the query of `GET /v1/quote`. `amount` is in base units:
 * backing for `stake_position`, shares for `unstake_position`.
 */
export type QuoteRequest = {
  split: Address;
  action: Action;
  amount: bigint;
  exact?: "in" | "out";
  /** What a Buy pays with, when not the Stock. The API routes it through Jupiter, exact in only. */
  input_mint?: Address;
  /** What a Sell pays out, when not the Stock. */
  output_mint?: Address;
  /** Applied to each leg. 50 is 0.5%. */
  slippage_bps: number;
  vertical?: number;
  /** `unstake_position` only, where Real mode fills it: whose stake exits. */
  wallet?: Address;
  /**
   * Not in this route: receipt markets only, per vertical in base units. A Sell of several at once, or
   * the wallet's own verticals an `unstake_position` spends to make whole sets. Never more than these.
   */
  receipts?: bigint[];
};

/** `components["schemas"]["QuoteFees"]`. */
export type QuoteFees = {
  dust: Amount;
  fee_total: Amount;
  protocol: Amount;
  protocol_accrual: Amount;
  staker: Amount;
};

/**
 * `components["schemas"]["BackingQuote"]`. A stake pays backing in for LP out; an unstake pays LP in
 * for backing out. `lp` is the LP minted or burned, `min_out` the least `output_amount` that fills.
 */
export type BackingQuote = {
  average_execution_price?: Price | null;
  fees: QuoteFees;
  hint: { payout_hint?: bigint | null; sets?: bigint | null };
  /** Signed bps: positive is worse than mid, fees included. */
  impact_bps?: string | null;
  input_amount: Amount;
  lp?: Amount | null;
  max_in?: Amount | null;
  min_out?: Amount | null;
  output_amount: Amount;
  payout?: Amount | null;
  /** Backing major units per whole vertical, in vertical order. */
  prices_after: Price[];
  prices_before: Price[];
  /** The exact backing input passed to buy, mint and stake. */
  program_amount: bigint;
  /** Staking mode 1 only. */
  pro_rata?: ProRata | null;
  sets: bigint;
  tokens?: Amount | null;
  /** Receipt markets only. */
  receipts?: ReceiptLegs | null;
};

/**
 * What an order on a receipt market does to the wallet's verticals, per vertical in index order, and how
 * a Sell splits: `sets` is what whole sets pay, at par with no fee, and `curve` what the pool pays for
 * the rest before the fee. Off `components["schemas"]["ReceiptExecution"]`.
 */
export type ReceiptLegs = { debits: Amount[]; credits: Amount[]; sets: Amount; curve: Amount };

/**
 * `components["schemas"]["CombinedQuote"]`: the whole order when a Buy pays USDC in or a Sell pays
 * USDC out. The `BackingQuote` around it is the AMM leg alone, in the Stock.
 */
export type CombinedQuote = {
  backing_remainder: Amount;
  input_amount: Amount;
  min_out: Amount;
  output_amount: Amount;
};

/**
 * The parts of `components["schemas"]["QuoteResponse"]` the app reads. Paid or paid out in USDC,
 * `combined` holds what the user pays and gets, and its `min_out` is the order's floor: slippage
 * applies to each leg.
 */
export type Quote = BackingQuote & {
  combined?: CombinedQuote | null;
  /** Test USD only: USD per whole Stock it is converted at. */
  reference?: { price: number } | null;
};

/**
 * A Vertical the wallet holds. Not an API type: Real mode reads `tokens` over RPC (#31) and the cost
 * from `GET /v1/wallets/{wallet}/activity` (#33). Sample mode: the demo account, changed by Buys and Sells.
 */
export type Position = {
  split: Address;
  vertical: number;
  tokens: Amount;
  /**
   * USD paid for the tokens held, fees included. Null when a Buy has no USD price: devnet's test
   * Stocks have none.
   */
  costUsd: number | null;
  /** The Stock paid for the tokens held, fees included, in backing base units. Null with no Buy. */
  costBacking: Amount | null;
  /** The average USD price paid per whole vertical, before fees: the chart's "Your Entry" line. */
  entryUsd: number | null;
};

/** Everything a screen reads at one moment. A new object only when something changed. */
/**
 * A trade as the tapes show it. Not an API type: the WS `trades` channel's prints have no prices
 * or block time, so a print the socket brings is stamped when it arrives.
 */
export type TapeItem = Pick<
  TradeItem,
  "block_time" | "seq" | "signature" | "split" | "vertical" | "side" | "gross_backing"
>;

export type Snapshot = {
  /**
   * Unix ms this snapshot describes. It stands still while the tab is hidden, so nothing that
   * follows it reads the API then.
   */
  at: number;
  /** Every split: `GET /v1/splits`, kept live by the WS `split` channel. */
  splits: SplitSummary[];
  /** The latest trades on every split, newest first: the WS `trades` channel. */
  trades: TapeItem[];
  /** The wallet's Verticals. Empty when no wallet is connected. */
  positions: Position[];
  /**
   * What the wallet holds, in USD. Sample mode: the seeded demo account. Real mode: RPC balances
   * (#31). Null when no wallet is connected. The Portfolio breaks it down from the rest of this
   * snapshot.
   */
  totalUsd: number | null;
  /** What the wallet holds. Null when no wallet is connected. */
  wallet: Wallet | null;
  /**
   * What the wallet did, newest first, as `GET /v1/wallets/{wallet}/activity` lists it. Real mode
   * reads each split's prints and keeps the wallet's own. `usd` is not in the API:
   * what it moved was worth when it happened. Real mode prices it off the candle at `block_time`;
   * null where that candle has no USD price, as on devnet. Empty when no wallet is connected; null
   * while Real mode reads a wallet's activity the first time, which can take a while. `moves` is a
   * receipt market's, for what each vertical cost.
   */
  activity: (ActivityItem & { usd: number | null; moves?: Move[] })[] | null;
  /**
   * Real mode, until `splits` is first read in full: each receipt market as soon as its prices are
   * in, its 24H stats filled in as they land. Discover and the trade page show these meanwhile, and
   * a Test USD quote takes the Stock's USD price from them; null once `splits` has every market.
   * Sample mode has none.
   */
  early?: SplitSummary[] | null;
  /**
   * Real mode: each receipt market's last overview (ADR-0016), which Discover and the trade page draw
   * their sparklines from, and Discover its cover. Null until the market's first one lands. A market
   * not listed has none to give, so its charts read candles: a split, or a receipt market whose
   * overview read answered 404. Sample mode lists none.
   */
  overviews?: Partial<Record<Address, Overview | null>>;
};

/**
 * A wallet's balances. The API has no balances endpoint: Real mode reads them by RPC (#31). Sample
 * mode: the canvas's demo account, changed by what the user does in the app.
 */
export type Wallet = {
  /** Test USD on devnet. */
  usdc: Amount;
  /** Every Stock held, by mint. The Verticals are `Snapshot.positions`. */
  tokens: Record<Address, Amount>;
  stakes: StakePosition[];
  /** The receipt markets the wallet has an account in: its first Buy or deposit there opens one. */
  accounts: Address[];
};

/** A wallet's stake in one split. Real mode reads it off `StakeItem`. */
export type StakePosition = {
  split: Address;
  /** LP tokens held. LP decimals equal backing decimals. */
  lp: Amount;
  /** The backing that LP claims at the pool's marked value, before any exit impact. */
  value: Amount;
  /** Backing staked in, less what unstakes paid out. Null while a receipt market has not counted it. */
  deposited: Amount | null;
  /**
   * What `deposited` was worth in USD: USD in at each stake, less USD out at each unstake. Not in
   * the API: Real mode prices it off the wallet's activity. Null where a stake has no USD price, as
   * on devnet.
   */
  costUsd: number | null;
  /** Fees earned so far, in backing. Null while they can't be told. */
  fees: Amount | null;
  /** False when some of the stake's history is missing, so the figures are partial. */
  complete: boolean;
  /** Staking mode 1 only: the receipt's value at spot, in backing, inside `value`. */
  receipt: Amount | null;
};

export interface MarketData {
  /** Calls `listener` whenever `getSnapshot` may return something new. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** The same object until something changes. */
  getSnapshot(): Snapshot;
  /**
   * `GET /v1/splits/{split}/candles`, oldest first. Each request runs through `each`, and a retry
   * waits outside it. Once `signal` aborts, the request in flight is dropped and nothing more is
   * asked for. With `twoWindows`, a USD range longer than one page is asked for as two windows at
   * once, the first page's candles and the rest, where it would be a page and then its cursor.
   */
  candles(
    query: CandleQuery,
    each?: Gate,
    signal?: AbortSignal,
    twoWindows?: boolean,
  ): Promise<CandleItem[]>;
  /**
   * One split's latest trades, newest first, as of `getSnapshot().at`: `GET /v1/splits/{split}/trades`,
   * kept live by the WS `trades` channel for that split. Null until they are first read.
   */
  trades(split: Address): TapeItem[] | null;
  /**
   * Real mode only (ADR-0016). A screen that draws sparklines or the cover names the receipt markets
   * it draws, or "all", while it is shown. Each one named whose overview is due is read at once, and
   * then by the poll, in place of its 24H stats, each time it is due again: while the app has none for
   * it, or its last is from a poll 5 minutes ago or more. Returns the call that ends it.
   */
  readOverviews?(markets: Address[] | "all"): () => void;
  /** A Stake dialog's market takes priority over the Trade page's single overview market. */
  readStakeStats?(market: Address): () => void;
  /**
   * `GET /v1/quote`. Sample mode quotes `stake`, `unstake`, and `buy` and `sell` exact in, paid in
   * USDC or the Stock.
   */
  quote(request: QuoteRequest): Promise<Quote>;
  /**
   * Quotes, signs and lands one order, as the API client's `executeTrade` does. What filled once it
   * is confirmed; null when the pool moved past `slippage_bps` first, and then nothing moved. Real
   * mode calls `onStep` as the wallet asks to sign and once the order is sent, and throws an `Error`
   * with a `code` when it stops (see `OrderStop`), and with its `signature` if it was sent.
   */
  execute(request: QuoteRequest, onStep?: (step: "sign" | "sent") => void): Promise<Filled | null>;
  /**
   * Sample mode only: one tap stands in for buying a Stock outside the app, paid in USDC. `amount` is
   * in backing base units. Real mode links out to Jupiter instead.
   */
  buyStock?(split: Address, amount: bigint): void;
  /**
   * Real mode only: the connected wallet, or null once it disconnects. The snapshot's `wallet` and
   * `positions` follow it, read by RPC; `sign` signs the orders `execute` builds.
   */
  setWallet?(wallet: { address: Address; sign: SignTransaction } | null): void;
}

/** An order that filled. `signature` is its transaction: null in Sample mode, which sends none. */
export type Filled = { signature: string | null };

/** Signs a serialized transaction in the wallet and hands back the signed bytes. */
export type SignTransaction = (transaction: Uint8Array) => Promise<Uint8Array>;

/**
 * The `code` of an order `execute` stopped before it filled. Nothing moved in any of them.
 * - `declined`: the user said no in the wallet.
 * - `blocked`: the wallet refused it because the price moved past its limit while it was open.
 * - `wallet_failed`: the wallet failed to sign it, with no word from the user.
 * - `quote_expired`, `blockhash_expired`: the price kept moving before it was signed, past the rebuilds.
 * - `simulation_failed`: it would fail on Solana, so the wallet never opened.
 * - `no_route`: Jupiter has no route between USDC and the Stock right now.
 * - `no_price`: there is no fresh price to convert Test USD at.
 * - `no_payout`: there is not enough Test USD to pay for a Sell.
 */
export type OrderStop =
  | "declined"
  | "blocked"
  | "wallet_failed"
  | "quote_expired"
  | "blockhash_expired"
  | "simulation_failed"
  | "no_route"
  | "no_price"
  | "no_payout";

/** The `code` of a quote a receipt market refuses: what is sold is under the pool's smallest order. */
export const TOO_SMALL = "too_small";
