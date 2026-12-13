// The mounted reload tests use Sample quotes and balances even when exercising wallet UI.
import { createSampleMarket } from "../data/sample.ts";
import { type MarketData, USDC } from "../data/types.ts";

export const market = {
  ...createSampleMarket(() => Date.UTC(2026, 10, 9, 12), { getItem: () => null, setItem() {} }),
  setWallet(_wallet: Parameters<NonNullable<MarketData["setWallet"]>>[0]) {},
};
export const cashOf = () => USDC;
export const useMarket = market.getSnapshot;
export let isSample = true;
export function setSample(value: boolean) {
  isSample = value;
}
