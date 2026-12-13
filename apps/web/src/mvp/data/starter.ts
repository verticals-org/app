// The page's starter (VER-109): a small inline script that sends each receipt market's first reads
// while the app's scripts download. When the market starts, it takes each read over by its URL.
import { pageVertical } from "../view.ts";

/** Where the starter leaves the reads it sent, by URL, and when it sent them. */
const STARTED = "__vxStarted";

/** Started reads older than this are not taken over: a tab that slept as the page loaded. */
const FRESH_MS = 60_000;

const page = () =>
  globalThis as typeof globalThis & {
    [STARTED]?: {
      at: number;
      reads: Record<string, Promise<Response> | undefined>;
      /** What stops each chart read the trade page's starter sent. */
      stops?: Record<string, AbortController | undefined>;
    };
  };

// Safe inside a <script> element.
const literal = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

/**
 * The starter's source. For each market it sends the detail, the Stock's USD price and the 24H
 * stats reads, at the URLs `readMarket`, `readUsd` and `readReceipt` in real.ts ask for. Discover's
 * sends each market's `overview` in place of its stats (ADR-0016): one gated read per market. It
 * has no dependency, so it runs as soon as the page's HTML is read.
 */
export function starter(api: string, markets: string[], overview = false) {
  return `(() => {
  const at = Date.now();
  const reads = {};
  window.${STARTED} = { at, reads };
  const hour = 3600000;
  const to = Math.ceil(at / hour) * hour;
  for (const market of ${literal(markets)}) {
    const base = "/v1/receipt-markets/" + encodeURIComponent(market);
    const usd = "/backing/candles?interval=1h&from=" + (to - 7 * 24 * hour) + "&to=" + to;
    for (const path of [base, base + usd, base + ${literal(overview ? "/overview" : "/stats-24h")}]) {
      const url = new URL(path, ${literal(api)}).href;
      (reads[url] = fetch(url, { headers: { accept: "application/json" } })).catch(() => {});
    }
  }
})();`;
}

/**
 * The trade page's starter (VER-132), for the page `id`. `receipts` pairs each market with its
 * Stock, as RECEIPTS does. As `starter`, but the page's market goes first and sends what the page
 * itself draws from: its 1D chart's two windows, at the URLs `periodQuery` in view.ts and `candles`
 * in real.ts give at the same clock, then its `overview` in place of its 24H stats. So the chart's
 * reads reach the API's gate, which runs two at once, ahead of every other gated read. Each chart
 * read is kept with a stop of its own: the chart that takes it over may go. A tab opened in the
 * background sends no chart read, as its market asks for no candles until it is shown. An id
 * `pageVertical` cannot place gets `starter`'s script, as before.
 */
export function tradeStarter(
  api: string,
  receipts: readonly (readonly [market: string, stock: string])[],
  id: string,
) {
  const markets = receipts.map(([market]) => market);
  const own = pageVertical(id, receipts);
  if (!own) return starter(api, markets);
  const first = [own.market, ...markets.filter((market) => market !== own.market)];
  // A 1D chart is 96 bars of 15 minutes, read as 5-minute candles in pages of 192: 16 hours.
  return `(() => {
  const at = Date.now();
  const reads = {};
  const stops = {};
  window.${STARTED} = { at, reads, stops };
  const send = (path, stop) => {
    const url = new URL(path, ${literal(api)}).href;
    if (stop) stops[url] = stop = new AbortController();
    const signal = stop && stop.signal;
    (reads[url] = fetch(url, { headers: { accept: "application/json" }, signal })).catch(() => {});
  };
  const hour = 3600000;
  const to = Math.ceil(at / hour) * hour;
  const bar = 900000;
  const from = Math.floor(at / bar) * bar - 95 * bar;
  const cut = from + 16 * hour;
  const end = Math.ceil(at / 300000) * 300000;
  for (const market of ${literal(first)}) {
    const base = "/v1/receipt-markets/" + encodeURIComponent(market);
    send(base);
    send(base + "/backing/candles?interval=1h&from=" + (to - 7 * 24 * hour) + "&to=" + to);
    if (market !== ${literal(own.market)}) send(base + "/stats-24h");
    else {
      const candles = base + ${literal(`/candles?vertical=${own.vertical}&interval=5m&from=`)};
      if (!document.hidden) {
        send(candles + from + "&to=" + cut + "&usd=true&fill=true", true);
        send(candles + cut + "&to=" + end + "&usd=true&fill=true", true);
      }
      send(base + "/overview");
    }
  }
})();`;
}

/**
 * The market's fetch. A plain GET the starter sent in the last minute is taken over by its URL,
 * once, and not sent again. Any other read is sent as before, a read that may be cancelled included.
 * A started read that failed with no answer is sent again at once, or a failed stats read would wait
 * for the next poll. An answer, a refusal included, is the market's to handle, as for its own reads.
 * A read that may be cancelled takes over a chart read alone, which the starter sent with a stop:
 * once its chart goes, the started read is stopped as the chart's own would be, and nothing more
 * is asked for.
 */
export const takeOver: typeof fetch = (input, init) => {
  const started = page()[STARTED];
  const url = String(input);
  const read = started?.reads[url];
  const signal = init?.signal;
  const stop = started?.stops?.[url];
  if (
    !read ||
    Date.now() - started!.at > FRESH_MS ||
    (signal && !stop) ||
    (init?.method ?? "GET") !== "GET"
  )
    return fetch(input, init);
  delete started!.reads[url];
  if (!signal) return read.catch(() => fetch(input, init));
  // Listened for after the read answers too: the chart may go while the answer's body is read.
  const gone = () => stop!.abort(signal.reason);
  if (signal.aborted) gone();
  else signal.addEventListener("abort", gone, { once: true });
  return read.catch((error) => {
    if (signal.aborted) throw error;
    return fetch(input, init);
  });
};

/**
 * Whether the page's starter sent a read of `url`. Discover's sends each market's overview, so the
 * market's first poll reads that in place of the stats: taken over, or sent again if it is too old.
 */
export const wasStarted = (url: string) => !!page()[STARTED]?.reads[url];

/** Include the starter's head start when a stats window bounds the server clock. */
export function startedElapsed(url: string) {
  const started = page()[STARTED];
  if (!started?.reads[url]) return 0;
  const age = Date.now() - started.at;
  return age >= 0 && age <= FRESH_MS ? age : 0;
}

/**
 * Lets the starter's reads go: once the market's first poll has taken over what it could, and for
 * dev.ts's `?hold=market`, where the market sends every read itself. A chart read stays for its
 * chart, which asks once the page has found its vertical: one no chart has asked for by the time
 * it is too old to take over is stopped and let go then. `charts` lets those go at once too.
 */
export function forgetStarted(charts = false) {
  const started = page()[STARTED];
  if (!started) return;
  for (const url of Object.keys(started.reads)) {
    const stop = started.stops?.[url];
    if (stop && !charts) continue;
    stop?.abort();
    delete started.reads[url];
  }
  if (!Object.keys(started.reads).length) delete page()[STARTED];
  else setTimeout(() => forgetStarted(true), started.at + FRESH_MS - Date.now());
}
