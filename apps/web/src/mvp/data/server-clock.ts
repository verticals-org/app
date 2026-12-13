import type { WebSocketClient } from "@verticals/api-client";

export const MINUTE = 60_000;

type HelloTime = NonNullable<ReturnType<WebSocketClient["lastHello"]>>;

/** The stats window follows the API's clock (ADR-0018). */
export function serverClock(
  lastHello: () => HelloTime | null,
  requestHello: () => void,
  monotonic = () => performance.now(),
  wall = () => Date.now(),
) {
  let hello: HelloTime | null = null;
  let anchor: HelloTime | null = null;
  let refreshRequested = false;
  let lastRequest = -Infinity;
  let needsHello = false;
  let freshHello = false;
  let statsDisagree = false;

  function time() {
    const latest = lastHello();
    if (latest !== hello) {
      hello = anchor = latest;
      freshHello = refreshRequested;
      if (!refreshRequested) statsDisagree = false;
      refreshRequested = false;
      needsHello = false;
    }

    const at = monotonic();
    const date = wall();
    if (!anchor) return { now: date, at, date, slept: false };
    const elapsed = at - anchor.performanceNowMs;
    const byDate = date - anchor.dateNowMs;
    const slept = Math.abs(byDate - elapsed) > 1_000;
    return { now: anchor.serverTimeMs + (slept ? byDate : elapsed), at, date, slept };
  }

  function sample() {
    const { now, at, slept } = time();
    let refreshIn = Infinity;
    if (slept || needsHello) {
      refreshIn = Math.max(0, lastRequest + MINUTE - at);
      if (refreshIn === 0) {
        refreshRequested = true;
        lastRequest = at;
        needsHello = false;
        requestHello();
        refreshIn = slept ? MINUTE : Infinity;
      }
    }
    return { now, refreshIn };
  }

  function bound(to: number, readMs: number) {
    const { now, at, date } = time();
    if (now < to || now > to + MINUTE + readMs) {
      anchor = { serverTimeMs: to, performanceNowMs: at, dateNowMs: date };
      if (freshHello) statsDisagree = true;
      needsHello = !statsDisagree;
    }
    freshHello = false;
    return sample();
  }

  return { sample, bound };
}
