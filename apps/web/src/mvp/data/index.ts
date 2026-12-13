// Picks the data layer for this build. DATA_MODE comes from apps/web/.env.schema.
import { useSyncExternalStore } from "react";

import { ENV } from "@/env";

// Dev-only state switches; must run before the market below is made.
import "../dev.ts";

import { splitStocks } from "../view.ts";

import { createRealMarket } from "./real.ts";
import { RPC_PATH } from "./rpc.ts";
import { createSampleMarket } from "./sample.ts";
import { starter, tradeStarter } from "./starter.ts";
import {
  type Cash,
  type MarketData,
  type Snapshot,
  type SplitSummary,
  TEST_USD,
  USDC,
} from "./types.ts";

export const isSample = ENV.DATA_MODE === "sample";

const devnet = !isSample && ENV.CLUSTER === "devnet";

/** What the wallet's dollars are. */
export const walletCash = devnet ? TEST_USD : USDC;

/**
 * The dollars a split's orders take besides its Stock, or null for the Stock alone. Devnet has no USDC:
 * its receipt markets take Test USD, where the Stock has a USD price, and the splits before them nothing.
 */
export function cashOf(split: SplitSummary | undefined): Cash | null {
  if (!devnet) return USDC;
  return split?.generation === "receipt" && split.backing.price_usd.value !== null
    ? TEST_USD
    : null;
}

/** An env list's split addresses, and the Stock each is. */
function pairs(list = "") {
  return list.split(",").flatMap((pair) => {
    const [id, stock] = pair.trim().split(":");
    return id && stock ? [[id, stock] as const] : [];
  });
}

const receipts = pairs(ENV.RECEIPTS);
const splits = pairs(ENV.SPLITS);
for (const [id, stock] of [...receipts, ...splits]) splitStocks.set(id, stock);
/** The receipt markets, for the market and for the page's starter alike. */
const receiptIds = receipts.map(([id]) => id);

function pick(): MarketData {
  if (isSample) return createSampleMarket();
  return createRealMarket({
    api: ENV.API_URL,
    rpc: RPC_PATH,
    cluster: ENV.CLUSTER,
    splits: splits.map(([id]) => id),
    receipts: receiptIds,
    old: splits.flatMap(([id, stock]) => (receipts.some(([, each]) => each === stock) ? [id] : [])),
  });
}

export const market = pick();

/**
 * The inline script that sends the receipt markets' first reads as the page loads: Real mode only.
 * Discover's sends each market's overview in place of its 24H stats. The trade page `trade` sends
 * its own market's overview and its 1D chart's reads too (VER-132).
 */
export const starterScript = (overview: boolean, trade?: string) =>
  isSample || !receiptIds.length
    ? null
    : trade === undefined
      ? starter(ENV.API_URL, receiptIds, overview)
      : tradeStarter(ENV.API_URL, receipts, trade);

/** Null on the server and while hydrating: the market only runs in the browser. */
export function useMarket(): Snapshot | null {
  return useSyncExternalStore(market.subscribe, market.getSnapshot, () => null);
}
