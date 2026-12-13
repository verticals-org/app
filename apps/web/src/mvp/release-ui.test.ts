import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test, type TestContext } from "node:test";

import { MessageV0, VersionedTransaction } from "@solana/web3.js";
import { JSDOM } from "jsdom";
import { act, createElement as h, Fragment, type ReactNode } from "react";
import ts from "typescript";

import type { CandleItem, CandleQuery, Filled, Gate } from "./data/types.ts";
import { earnRows, verticalRows } from "./view.ts";
import { market, setSample } from "./test/release-market.ts";

// node --test strips types but does not load JSX or Next's aliases.
const mvp = new URL("./", import.meta.url);
const modules: Record<string, string> = {
  "@/env": 'data:text/javascript,export const ENV = { BUILD_ID: "test-build", CLUSTER: "devnet" };',
  "next/navigation": "data:text/javascript,export const useRouter = () => ({});",
  "next/link": "data:text/javascript,export default function Link() { return null; }",
  "./data/index.ts": new URL("test/release-market.ts", mvp).href,
};
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(mvp.href)) {
      if (modules[specifier]) return next(modules[specifier], context);
      if (specifier.startsWith("./") && !specifier.endsWith(".ts") && !specifier.endsWith(".tsx")) {
        const jsx = new URL(specifier + ".tsx", context.parentURL);
        if (existsSync(jsx)) return next(jsx.href, context);
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith(mvp.href) || !url.endsWith(".tsx")) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});

const { window } = new JSDOM("<main></main>", { url: "http://localhost/trade/STAR" });
Object.defineProperties(globalThis, {
  window: { value: window },
  document: { value: window.document },
  Event: { value: window.Event },
  navigator: { value: window.navigator },
  location: { value: window.location },
  localStorage: { value: window.localStorage },
  sessionStorage: { value: window.sessionStorage },
  innerWidth: { value: 1440 },
  addEventListener: { value: window.addEventListener.bind(window) },
  removeEventListener: { value: window.removeEventListener.bind(window) },
  IS_REACT_ACT_ENVIRONMENT: { value: true },
});
window.HTMLElement.prototype.scrollIntoView = () => {};

const { createRoot } = await import("react-dom/client");
const { Nav } = await import("./chrome.tsx");
const { StakeDialog } = await import("./earn.tsx");
const { ReleaseWatch } = await import("./release-watch.tsx");
const { SellAllDialog } = await import("./sell-all.tsx");
const { Ticket } = await import("./ticket.tsx");
const { useCandles } = await import("./trade.tsx");
const { WalletRoot } = await import("./wallet.tsx");

const snapshot = market.getSnapshot();
const star = verticalRows(snapshot.splits).find((row) => row.id === "STAR")!;
const pool = earnRows(snapshot).find((row) => row.wallet >= 0.2 && !row.paused && !row.old)!;
const owned = snapshot.positions[0]!.split;

function mount(t: TestContext) {
  const screen = document.querySelector("main")!;
  const root = createRoot(screen);
  let hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  const read = t.mock.method(globalThis, "fetch", async () => new Response('{"id":"test-build"}'));
  const view = (ui?: ReactNode) => h(Fragment, null, h(ReleaseWatch), ui);
  const render = (ui?: ReactNode) => act(async () => root.render(view(ui)));
  const visibility = async (value: boolean) => {
    hidden = value;
    await act(async () => document.dispatchEvent(new window.Event("visibilitychange")));
  };
  t.after(async () => {
    await act(() => root.unmount());
    setSample(true);
    localStorage.clear();
  });
  return {
    render,
    close: () => root.render(view()),
    reads: () => read.mock.callCount(),
    hide: () => visibility(true),
    async returnToTab() {
      await visibility(true);
      await visibility(false);
    },
  };
}

const click = async (button: HTMLButtonElement | null | undefined) => {
  assert.ok(button && !button.disabled, "expected an enabled button");
  await act(async () => button.click());
};
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((el) => el.textContent?.trim() === name);
const cta = () => document.querySelector<HTMLButtonElement>("main button.vx-full.vx-cta");
const dismiss = () =>
  document.querySelector<HTMLButtonElement>('button.vx-scrim[aria-label="Close"]');
const edit = async (selector: string, value: string) => {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  const setValue = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )!.set!;
  await act(async () => {
    setValue.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
};
const nothing = () => {};
const trade = h(Ticket, { snapshot, id: star.id, onDone: nothing });

test("the mounted watcher waits for a return, skips a hidden tab and reads when it comes back", async (t) => {
  const tab = mount(t);
  await tab.render();
  assert.equal(tab.reads(), 0);
  await tab.hide();
  assert.equal(tab.reads(), 0);
  await tab.returnToTab();
  assert.equal(tab.reads(), 1);
});

test("Trade holds the reload for an entered amount and releases when it is cleared", async (t) => {
  const tab = mount(t);
  await tab.render(trade);
  await edit("#amount", "5");
  await tab.returnToTab();
  assert.equal(tab.reads(), 0);
  await edit("#amount", "");
  await tab.returnToTab();
  assert.equal(tab.reads(), 1);
});

test("search holds the reload until the query is cleared", async (t) => {
  const tab = mount(t);
  await tab.render(h(Nav));
  await edit('input[type="search"]', "Starlink");
  await tab.returnToTab();
  assert.equal(tab.reads(), 0);
  await edit('input[type="search"]', "");
  await tab.returnToTab();
  assert.equal(tab.reads(), 1);
});

const stake = (onClose = nothing) => h(StakeDialog, { snapshot, split: pool.id, onClose });
const sellAll = (onClose = nothing) => h(SellAllDialog, { snapshot, split: owned, onClose });
for (const [name, dialog] of [
  ["Stake", stake],
  ["Sell All", sellAll],
] as const) {
  test(`${name} holds the reload until its dialog closes`, async (t) => {
    const tab = mount(t);
    await tab.render(dialog());
    await tab.returnToTab();
    assert.equal(tab.reads(), 0);
    await tab.render();
    await tab.returnToTab();
    assert.equal(tab.reads(), 1);
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

for (const name of ["Stake", "Sell All", "Trade"] as const) {
  test(`${name} holds the reload until the submitted order settles after the UI closes`, async (t) => {
    const tab = mount(t);
    const pending = deferred<Filled | null>();
    const execute = t.mock.method(market, "execute", () => pending.promise);
    await tab.render(
      name === "Stake" ? stake(tab.close) : name === "Sell All" ? sellAll(tab.close) : trade,
    );
    if (name === "Stake") await edit("#stake-amount", "0.2");
    if (name === "Trade") {
      await edit("#amount", "5");
      await act(async () => new Promise((resolve) => setTimeout(resolve, 275)));
    }
    await click(cta());
    assert.equal(execute.mock.callCount(), 1);
    assert.equal(cta()?.textContent?.trim(), "Confirming");
    if (name === "Trade") await tab.render();
    else await click(dismiss());
    assert.equal(cta(), null);

    await tab.returnToTab();
    assert.equal(tab.reads(), 0, "the closed form still has an order in flight");
    await act(async () => pending.resolve(null));
    await tab.returnToTab();
    assert.equal(tab.reads(), 1);
  });
}

// Local Wallet Standard extensions exercise the installed wallet adapter and its disconnect event.
function wallet(name: string) {
  const connect = deferred<{ accounts: (typeof account)[] }>();
  const signature = deferred<[{ signedTransaction: Uint8Array }]>();
  const address = "11111111111111111111111111111111";
  const account = {
    address,
    publicKey: new Uint8Array(32),
    chains: ["solana:devnet"],
    features: ["solana:signTransaction"],
  };
  let accounts: (typeof account)[] = [];
  const prompts: unknown[] = [];
  let disconnects = 0;
  const extension = {
    name,
    version: "1.0.0",
    icon: "data:image/png;base64,",
    chains: account.chains,
    get accounts() {
      return accounts;
    },
    features: {
      "standard:events": { on: () => nothing },
      "standard:connect": {
        connect: (options: unknown) => {
          prompts.push(options);
          return connect.promise;
        },
      },
      "standard:disconnect": {
        disconnect: async () => {
          disconnects += 1;
        },
      },
      "solana:signTransaction": {
        supportedTransactionVersions: [0],
        signTransaction: () => signature.promise,
      },
    },
  };
  return {
    extension,
    prompts,
    disconnects: () => disconnects,
    approve() {
      accounts = [account];
      connect.resolve({ accounts });
    },
    sign: signature.resolve,
  };
}

function registerWallets(t: TestContext, ...extensions: unknown[]) {
  type Registry = { register: (...wallets: unknown[]) => () => void };
  let unregister: (() => void) | undefined;
  const register = (app: Registry) => {
    unregister = app.register(...extensions);
  };
  window.addEventListener(
    "wallet-standard:app-ready",
    (event) => register((event as CustomEvent<Registry>).detail),
    { once: true },
  );
  window.dispatchEvent(
    new window.CustomEvent("wallet-standard:register-wallet", { detail: register }),
  );
  t.after(async () => {
    await act(() => unregister?.());
  });
}

test("the wallet drawer holds a reload while open and frees it on close", async (t) => {
  const tab = mount(t);
  setSample(false);
  await tab.render(h(WalletRoot, null, trade));
  await click(button("Connect Wallet"));
  await tab.returnToTab();
  assert.equal(tab.reads(), 0);
  await click(dismiss());
  await tab.returnToTab();
  assert.equal(tab.reads(), 1);
});

test("switching wallets does not free the first prompt when its adapter disconnects", async (t) => {
  const tab = mount(t);
  setSample(false);
  const first = wallet("Phantom");
  const second = wallet("Solflare");
  await act(async () => registerWallets(t, first.extension, second.extension));
  await tab.render(h(WalletRoot, null, trade));
  const pick = (name: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button.vx-row')].find(
      (el) => el.firstElementChild?.nextElementSibling?.textContent === name,
    );
  await click(button("Connect Wallet"));
  await click(pick("Phantom"));
  assert.deepEqual(first.prompts, [undefined]);
  await click(button("Connect Wallet"));
  await click(pick("Solflare"));
  assert.equal(first.disconnects(), 1);
  assert.deepEqual(second.prompts, [undefined]);
  await act(async () => second.approve());

  await tab.returnToTab();
  const readsWhileFirstPending = tab.reads();
  await act(async () => first.approve());
  assert.equal(readsWhileFirstPending, 0, "disconnect left the first wallet waiting for an answer");
  await tab.returnToTab();
  assert.equal(tab.reads(), 1);
});

test("the wallet bridge holds a reload through a signature request", async (t) => {
  const tab = mount(t);
  setSample(false);
  const signer = wallet("Phantom");
  await act(async () => registerWallets(t, signer.extension));
  const setWallet = t.mock.method(market, "setWallet");
  localStorage.setItem("walletName", JSON.stringify("Phantom"));
  await tab.render(h(WalletRoot, null, trade));
  assert.deepEqual(signer.prompts, [{ silent: true }]);
  await act(async () => signer.approve());
  const connected = setWallet.mock.calls.at(-1)?.arguments[0];
  assert.ok(connected);
  const bytes = new VersionedTransaction(
    new MessageV0({
      header: {
        numRequiredSignatures: 0,
        numReadonlySignedAccounts: 0,
        numReadonlyUnsignedAccounts: 0,
      },
      staticAccountKeys: [],
      recentBlockhash: "11111111111111111111111111111111",
      compiledInstructions: [],
      addressTableLookups: [],
    }),
  ).serialize();
  const signed = connected.sign(bytes);
  await tab.returnToTab();
  assert.equal(tab.reads(), 0);
  signer.sign([{ signedTransaction: bytes }]);
  await signed;
  await tab.returnToTab();
  assert.equal(tab.reads(), 1);
});

function mountCandleChart(t: TestContext) {
  const snapshot = market.getSnapshot();
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: snapshot.at });
  const root = createRoot(document.querySelector("main")!);
  t.after(() => act(async () => root.unmount()));

  function Chart({ split, at }: { split: string; at: number }) {
    const lists = useCandles(split, [0], "1D", at);
    return lists ? "ready" : "waiting";
  }

  return {
    render: (split: string, at = snapshot.at) =>
      act(async () => root.render(h(Chart, { split, at }))),
    hide: () => act(async () => root.render(null)),
    tick: (ms: number) => act(async () => t.mock.timers.tick(ms)),
    text: () => document.querySelector("main")!.textContent,
  };
}

test("a failing chart waits 3, 6, 12, 24, 48, 60 and 60 seconds between asks", async (t) => {
  const chart = mountCandleChart(t);
  const read = t.mock.method(market, "candles", async () => {
    throw new Error("candles unavailable");
  });

  await chart.render("backoff");
  assert.equal(read.mock.callCount(), 1);
  for (const [index, wait] of [3, 6, 12, 24, 48, 60, 60].entries()) {
    await chart.tick(wait * 1_000 - 1);
    assert.equal(read.mock.callCount(), index + 1);
    await chart.tick(1);
    assert.equal(read.mock.callCount(), index + 2);
  }
});

test("a chart remount keeps the remaining wait and other chart keys can read immediately", async (t) => {
  const chart = mountCandleChart(t);
  const read = t.mock.method(market, "candles", async () => {
    throw new Error("candles unavailable");
  });

  await chart.render("remount");
  await chart.tick(3_000);
  assert.equal(read.mock.callCount(), 2);
  await chart.hide();
  await chart.tick(2_000);
  await chart.render("independent");
  assert.equal(read.mock.callCount(), 3);
  await chart.render("remount");
  await chart.tick(3_999);
  assert.equal(read.mock.callCount(), 3);
  await chart.tick(1);
  assert.equal(read.mock.callCount(), 4);

  await chart.hide();
  await chart.tick(12_000);
  assert.equal(read.mock.callCount(), 4);
  await chart.render("remount");
  assert.equal(read.mock.callCount(), 5);
  await chart.tick(23_999);
  assert.equal(read.mock.callCount(), 5);
  await chart.tick(1);
  assert.equal(read.mock.callCount(), 6);
});

test("a chart draws after recovery and reads the new bar even if its render time is behind", async (t) => {
  const chart = mountCandleChart(t);
  const snapshot = market.getSnapshot();
  let at = snapshot.at;
  t.mock.method(market, "getSnapshot", () => ({ ...snapshot, at }));
  let failing = true;
  const read = t.mock.method(market, "candles", async () => {
    if (failing) throw new Error("candles unavailable");
    return [];
  });

  await chart.render("recover");
  await chart.tick(3_000);
  assert.equal(chart.text(), "waiting");
  failing = false;
  await chart.tick(6_000);
  assert.equal(chart.text(), "ready");
  assert.equal(read.mock.callCount(), 3);

  await chart.hide();
  at += 15 * 60_000;
  failing = true;
  await chart.render("recover", snapshot.at);
  assert.equal(read.mock.callCount(), 4);
  await chart.tick(2_999);
  assert.equal(read.mock.callCount(), 4);
  await chart.tick(1);
  assert.equal(read.mock.callCount(), 5);
});

test("a 1D chart drops its wait on a 15-minute bar rollover, even before the next render", async (t) => {
  const chart = mountCandleChart(t);
  const snapshot = market.getSnapshot();
  let at = snapshot.at;
  t.mock.method(market, "getSnapshot", () => ({ ...snapshot, at }));
  const read = t.mock.method(market, "candles", async () => {
    throw new Error("candles unavailable");
  });

  await chart.render("rollover");
  await chart.tick(3_000);
  at += 5 * 60_000;
  await chart.render("rollover", at);
  assert.equal(read.mock.callCount(), 2);
  await chart.tick(5_999);
  assert.equal(read.mock.callCount(), 2);

  at += 10 * 60_000;
  await chart.tick(1);
  assert.equal(read.mock.callCount(), 3);
  assert.equal(read.mock.calls[2]?.arguments[0]?.to, at);
  await chart.tick(2_999);
  assert.equal(read.mock.callCount(), 3);
  await chart.tick(1);
  assert.equal(read.mock.callCount(), 4);
});

test("changing chart keys aborts the old read without carrying its failure into a remount", async (t) => {
  const chart = mountCandleChart(t);
  let signal: AbortSignal | undefined;
  const read = t.mock.method(
    market,
    "candles",
    async (query: CandleQuery, _each?: Gate, stop?: AbortSignal): Promise<CandleItem[]> => {
      if (query.split !== "aborted") return [];
      signal = stop;
      return new Promise((_, reject) => {
        stop?.addEventListener("abort", () => reject(stop.reason), { once: true });
      });
    },
  );

  await chart.render("aborted");
  assert.equal(signal?.aborted, false);
  await chart.render("next");
  assert.equal(signal?.aborted, true);
  assert.equal(chart.text(), "ready");
  await chart.render("aborted");
  assert.equal(read.mock.callCount(), 3);
  assert.equal(signal?.aborted, false);
});
