import assert from "node:assert/strict";
import { test } from "node:test";

import { serverClock } from "./server-clock.ts";

const MIN = 60_000;
const EDGE = 100 * MIN;

function fixture() {
  let elapsed = 0;
  let date = EDGE + 30_000;
  let hello: { serverTimeMs: number; performanceNowMs: number; dateNowMs: number } | null = null;
  const asks: number[] = [];
  const clock = serverClock(
    () => hello,
    () => asks.push(elapsed),
    () => elapsed,
    () => date,
  );
  return {
    clock,
    asks,
    hello(serverTimeMs: number) {
      hello = { serverTimeMs, performanceNowMs: elapsed, dateNowMs: date };
    },
    pass(ms: number, monotonic = ms) {
      elapsed += monotonic;
      date += ms;
    },
  };
}

test("an answer just beyond the hello's minute edge moves a lagging clock forward", () => {
  const { clock, asks, hello, pass } = fixture();
  hello(EDGE - 500);
  clock.bound(EDGE, 50);
  assert.equal(clock.sample().now, EDGE);
  pass(500);
  assert.equal(clock.sample().now, EDGE + 500);
  assert.deepEqual(asks, [0]);
});

test("an answer in flight across the minute edge keeps the current minute", () => {
  const { clock, asks, hello, pass } = fixture();
  hello(EDGE + MIN - 500);
  pass(1_000);
  clock.bound(EDGE, 1_000);
  assert.equal(clock.sample().now, EDGE + MIN + 500);
  assert.deepEqual(asks, []);
});

test("the first hello replaces device time and a reconnect replaces the last hello", () => {
  const { clock, asks, hello, pass } = fixture();
  assert.equal(clock.sample().now, EDGE + 30_000);
  hello(EDGE);
  pass(2_000);
  assert.equal(clock.sample().now, EDGE + 2_000);
  hello(EDGE + 15_000);
  assert.equal(clock.sample().now, EDGE + 15_000);
  assert.deepEqual(asks, []);
});

for (const sleep of [30_000, 10 * MIN]) {
  test(`a frozen performance clock for ${sleep / 1_000}s asks for a fresh hello`, () => {
    const { clock, asks, hello, pass } = fixture();
    hello(EDGE);
    pass(5_000);
    assert.equal(clock.sample().now, EDGE + 5_000);
    pass(sleep, 0);
    assert.equal(clock.sample().now, EDGE + 5_000 + sleep);
    assert.deepEqual(asks, [5_000]);
    hello(EDGE + 5_000 + sleep + 200);
    assert.equal(clock.sample().now, EDGE + 5_000 + sleep + 200);
  });
}

test("while the socket is down the last hello serves, using Date elapsed after sleep", () => {
  const { clock, asks, hello, pass } = fixture();
  // No new hello arrives while disconnected, even after the app asks for one.
  hello(EDGE);
  pass(20_000);
  assert.equal(clock.sample().now, EDGE + 20_000);
  assert.deepEqual(asks, []);
  pass(15_000, 0);
  pass(5_000);
  assert.equal(clock.sample().now, EDGE + 40_000);
  assert.deepEqual(asks, [25_000]);
  hello(EDGE + 41_000);
  assert.equal(clock.sample().now, EDGE + 41_000);
});

test("a second correction keeps its time and queues one fresh hello at the one-minute limit", () => {
  const { clock, asks, hello, pass } = fixture();
  hello(EDGE - 500);
  clock.bound(EDGE, 0);
  pass(30_000);
  clock.bound(EDGE + MIN, 0);
  assert.deepEqual(clock.sample(), { now: EDGE + MIN, refreshIn: 30_000 });
  assert.deepEqual(asks, [0]);
  pass(29_999);
  assert.deepEqual(clock.sample(), { now: EDGE + MIN + 29_999, refreshIn: 1 });
  pass(1);
  assert.equal(clock.sample().now, EDGE + MIN + 30_000);
  assert.deepEqual(asks, [0, MIN]);
});

test("stats that contradict a freshly requested hello keep their clock until a natural reconnect", () => {
  const { clock, asks, hello, pass } = fixture();
  hello(EDGE + 100_000);
  clock.bound(EDGE, 0);
  hello(EDGE + 100_001);
  clock.bound(EDGE, 0);
  assert.equal(clock.sample().now, EDGE);
  pass(90_000);
  clock.bound(EDGE + 2 * MIN, 0);
  assert.equal(clock.sample().now, EDGE + 2 * MIN);
  assert.deepEqual(asks, [0]);
  hello(EDGE + 2 * MIN + 17_000);
  assert.equal(clock.sample().now, EDGE + 2 * MIN + 17_000);
  clock.bound(EDGE + 3 * MIN, 0);
  assert.deepEqual(asks, [0, 90_000]);
});
