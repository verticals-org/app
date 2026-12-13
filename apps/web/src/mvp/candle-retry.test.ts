import assert from "node:assert/strict";
import { test } from "node:test";

import { readChartCandles } from "./candle-retry.ts";

test("a successful candle read resets the next failure's wait within the same bar", async (t) => {
  const from = Date.UTC(2026, 10, 9, 12);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: from });
  const draw = t.mock.fn();
  const retry = t.mock.fn();
  const start = (read: () => Promise<number[]>) =>
    readChartCandles("portfolio/1D/market:0", from, read, draw, retry);
  const fail = async () => {
    throw new Error("candles unavailable");
  };

  const first = start(fail);
  await Promise.resolve();
  t.mock.timers.tick(3_000);
  assert.equal(retry.mock.callCount(), 1);
  first();

  const closes = [12.5];
  const recover = start(async () => closes);
  await Promise.resolve();
  assert.equal(draw.mock.callCount(), 1);
  assert.deepEqual(draw.mock.calls[0]?.arguments[0], closes);
  recover();

  const later = start(fail);
  t.after(later);
  await Promise.resolve();
  t.mock.timers.tick(2_999);
  assert.equal(retry.mock.callCount(), 1);
  t.mock.timers.tick(1);
  assert.equal(retry.mock.callCount(), 2, "the same key retries exactly 3 seconds after failure");
});
