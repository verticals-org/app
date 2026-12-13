import assert from "node:assert/strict";
import { test } from "node:test";

import { formatSeasonTime, seasonPolicy } from "./policy.ts";

test("the same fixture cutoffs have matching local dates and visible offsets", () => {
  const { closesAt, tradingOpensAt, cutoffAt } = seasonPolicy.schedule;
  assert.deepEqual(
    [closesAt, tradingOpensAt, cutoffAt].map((seconds) =>
      formatSeasonTime(seconds, "Asia/Singapore"),
    ),
    ["14 Dec 2026, 12:00 GMT+8", "14 Dec 2026, 20:00 GMT+8", "1 Jan 2027, 20:00 GMT+8"],
  );
  assert.deepEqual(
    [closesAt, tradingOpensAt, cutoffAt].map((seconds) =>
      formatSeasonTime(seconds, "America/Los_Angeles"),
    ),
    ["13 Dec 2026, 20:00 GMT-8", "14 Dec 2026, 04:00 GMT-8", "1 Jan 2027, 04:00 GMT-8"],
  );
});
