import type { ReceiptStats } from "./receipt.ts";
import { MINUTE } from "./server-clock.ts";
import type { SplitSummary } from "./types.ts";

export type DayOpens = {
  from: number;
  opens: ReadonlyArray<readonly (string | null)[] | undefined>;
  lastMinute: number;
};

export function dayOpens(stats: ReceiptStats): DayOpens | null {
  const opens: (readonly (string | null)[] | undefined)[] = [];
  let lastMinute = 0;
  for (const vertical of stats.verticals) {
    const values = vertical.opens;
    if (!values?.length) return null;
    opens[vertical.index] = values;
    lastMinute = Math.max(lastMinute, values.length - 1);
  }
  return opens.length ? { from: stats.stats_24h.from, opens, lastMinute } : null;
}

export function dayFrom(day: DayOpens, now: number) {
  const offset = Math.floor((now - day.from) / MINUTE) - 24 * 60;
  return day.from + Math.max(0, Math.min(offset, day.lastMinute)) * MINUTE;
}

export function withDay(split: SplitSummary, day: DayOpens, from: number): SplitSummary {
  const offset = (from - day.from) / MINUTE;
  return {
    ...split,
    verticals: split.verticals.map((vertical) => {
      const opens = day.opens[vertical.index];
      const open = opens?.[Math.min(offset, opens.length - 1)] ?? null;
      const price = vertical.price_backing === null ? NaN : Number(vertical.price_backing);
      const basis = Number(open);
      const change =
        basis > 0 && Number.isFinite(price) ? ((price / basis - 1) * 100).toFixed(6) : null;
      return {
        ...vertical,
        open_24h_backing: open,
        change_24h_pct: change === "-0.000000" ? "0.000000" : change,
      };
    }),
  };
}
