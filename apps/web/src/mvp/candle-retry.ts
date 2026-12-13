const FIRST_WAIT_MS = 3_000;
const MAX_WAIT_MS = 60_000;

// Keep the deadline after an effect is cleaned up so a remount waits only the time left.
const waits = new Map<string, { from: number; wait: number; again: number }>();

/** One chart effect's read or wait. Retrying runs a new effect with the latest candle window. */
export function readChartCandles<T>(
  id: string,
  from: number,
  read: (signal: AbortSignal) => Promise<T>,
  draw: (value: T, signal: AbortSignal) => void,
  retry: () => void,
) {
  let backoff = waits.get(id);
  if (backoff?.from !== from) {
    backoff = { from, wait: 0, again: 0 };
    waits.set(id, backoff);
  }

  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const again = backoff.again;
  const remaining = again - Date.now();
  if (remaining > 0) {
    timer = setTimeout(retry, remaining);
  } else {
    read(stop.signal).then(
      (value) => {
        if (waits.get(id) === backoff && !stop.signal.aborted) waits.delete(id);
        draw(value, stop.signal);
      },
      () => {
        if (stop.signal.aborted) return;
        if (waits.get(id) !== backoff) {
          retry();
          return;
        }
        // Two charts can ask for the same key. Count failures from the same wait only once.
        if (backoff.again === again) {
          backoff.wait = Math.min(backoff.wait ? backoff.wait * 2 : FIRST_WAIT_MS, MAX_WAIT_MS);
          backoff.again = Date.now() + backoff.wait;
        }
        timer = setTimeout(retry, Math.max(0, backoff.again - Date.now()));
      },
    );
  }
  return () => {
    stop.abort();
    clearTimeout(timer);
  };
}
