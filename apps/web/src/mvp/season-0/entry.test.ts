import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test, type TestContext } from "node:test";

import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import ts from "typescript";

import { seasonPolicy } from "./policy.ts";
import {
  registrationData,
  type RegistrationResult,
  type RegistrationStatus,
} from "./registration.ts";

registerHooks({
  load(url, context, next) {
    if (!url.startsWith(new URL("./", import.meta.url).href) || !url.endsWith(".tsx")) {
      return next(url, context);
    }
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});

const { window } = new JSDOM("<main></main>", { url: "http://localhost/season-0" });
Object.defineProperties(globalThis, {
  window: { value: window },
  document: { value: window.document },
  IS_REACT_ACT_ENVIRONMENT: { value: true },
});

const { createRoot } = await import("react-dom/client");
const { SeasonEntry } = await import("./preview-entry.tsx");
const { createFixtureRegistration, fixtureWallets } = await import("./fixture.ts");

async function mount(t: TestContext, adapter = createFixtureRegistration()) {
  const screen = document.querySelector("main")!;
  const root = createRoot(screen);
  t.after(() => act(async () => root.unmount()));
  await act(async () =>
    root.render(createElement(SeasonEntry, { adapter, wallets: fixtureWallets })),
  );
  return screen;
}

async function selectWallet(label: string) {
  const select = document.querySelector<HTMLSelectElement>("select")!;
  const option = [...select.options].find((option) => option.text === label);
  assert.ok(option);
  await act(async () => {
    select.value = option.value;
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
}

const button = (name: string) =>
  [...document.querySelectorAll("button")].find((el) => el.textContent?.trim() === name);

async function click(name: string) {
  const control = button(name);
  assert.ok(control && !control.disabled, name);
  await act(async () => control.click());
}

test("entry waits for wallet proof and for registered status on return from X", async (t) => {
  const adapter = createFixtureRegistration();
  const read = adapter.status;
  let confirm: (() => void) | undefined;
  adapter.status = async () => {
    const status = await read();
    if (status.success && status.data.step === "registered") {
      return new Promise((resolve) => {
        confirm = () => resolve(status);
      });
    }
    return status;
  };
  const screen = await mount(t, adapter);
  assert.equal(button("Connect X"), undefined);
  await selectWallet("Demo Wallet A");
  assert.equal(button("Connect X"), undefined);
  await click("Prove Wallet Control");
  await click("Connect X");
  await click("Approve Demo X");
  assert.match(screen.textContent!, /Checking entry status/);
  assert.doesNotMatch(screen.textContent!, /Registration confirmed/);
  assert.ok(confirm);
  await act(async () => confirm?.());
  assert.match(screen.textContent!, /Registration confirmed/);
});

for (const [action, reason] of [
  ["Cancel", /Connect X was cancelled/],
  ["Simulate Provider Failure", /X sign-in didn't go through\. Try again in a few minutes\./],
  ["Use Duplicate X", /already linked to a Season 0 entry/],
  ["Use Unverified X", /X sign-in didn't go through\. Try again in a few minutes\./],
] as const) {
  test(`${action} leaves signup incomplete and retries with the same wallet proof`, async (t) => {
    const screen = await mount(t);
    await selectWallet("Demo Wallet A");
    await click("Prove Wallet Control");
    await click("Connect X");
    await click(action);
    assert.match(screen.querySelector('[role="alert"]')?.textContent ?? "", reason);
    assert.equal(screen.querySelector('[aria-current="step"]'), null);
    assert.equal(button("Prove Wallet Control"), undefined);
    await click("Connect X");
    await click("Approve Demo X");
    assert.match(screen.textContent!, /Registration confirmed/);
  });
}

test("a failed wallet proof cannot advance to Connect X", async (t) => {
  const adapter = createFixtureRegistration();
  adapter.proof = () => createFixtureRegistration().proof({ signature: "invalid" });
  const screen = await mount(t, adapter);
  await selectWallet("Demo Wallet A");
  await click("Prove Wallet Control");
  assert.match(
    screen.querySelector('[role="alert"]')?.textContent ?? "",
    /Wallet proof is invalid or expired/,
  );
  assert.equal(button("Connect X"), undefined);
  assert.equal(button("Prove Wallet Control")?.disabled, false);
});

test("a second signup from a duplicate wallet shows the fixture response", async (t) => {
  const screen = await mount(t);
  await selectWallet("Demo Wallet B (duplicate)");
  await click("Prove Wallet Control");
  await click("Connect X");
  await click("Approve Demo X");
  assert.match(
    screen.querySelector('[role="alert"]')?.textContent ?? "",
    /This wallet already has a Season 0 entry/,
  );
  assert.equal(
    screen.querySelector('[aria-current="step"]')?.textContent,
    "Registration confirmed. Reconnect this wallet to check your entry.",
  );
  assert.ok(!button("Connect X"));
});

test("funding advances only when a status read reports the next state", async (t) => {
  const screen = await mount(t);
  await selectWallet("Demo Wallet A");
  await click("Prove Wallet Control");
  await click("Connect X");
  await click("Approve Demo X");
  const current = () => screen.querySelector('[aria-current="step"]')?.textContent;
  assert.equal(current(), "Registration confirmed. Reconnect this wallet to check your entry.");
  for (const next of ["Funding pending", "Funding confirmed", "Ready to trade"]) {
    await click("Refresh Entry Status");
    assert.equal(current(), next);
  }
  assert.equal(button("Refresh Entry Status"), undefined);
});

test("registration is closed at the configured cutoff and on a browser return", async (t) => {
  const { closesAt } = seasonPolicy.schedule;
  let now = closesAt - 1;
  const screen = await mount(
    t,
    createFixtureRegistration(() => now),
  );
  await selectWallet("Demo Wallet A");
  assert.ok(button("Prove Wallet Control"));
  now = closesAt;
  await act(async () => {
    window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: true }));
  });
  assert.match(screen.textContent!, /Registration is closed. Late entries are unavailable/);
  assert.equal(button("Prove Wallet Control"), undefined);
  assert.equal(button("Connect X"), undefined);
});

test("a callback that completes at the cutoff cannot register", async (t) => {
  const { closesAt } = seasonPolicy.schedule;
  let now = closesAt - 1;
  const screen = await mount(
    t,
    createFixtureRegistration(() => now),
  );
  await selectWallet("Demo Wallet A");
  await click("Prove Wallet Control");
  await click("Connect X");
  now = closesAt;
  await click("Approve Demo X");
  assert.match(screen.textContent!, /Registration is closed/);
  assert.doesNotMatch(screen.textContent!, /Registration confirmed/);
});

test("switching wallets refetches status and ignores an old in-flight wallet response", async (t) => {
  const adapter = createFixtureRegistration();
  const read = adapter.status;
  let count = 0;
  let finishOldRead: ((status: RegistrationResult<RegistrationStatus>) => void) | undefined;
  adapter.status = async () => {
    count += 1;
    if (count === 2) {
      return new Promise((resolve) => {
        finishOldRead = resolve;
      });
    }
    return read();
  };
  const screen = await mount(t, adapter);
  await selectWallet("Demo Wallet A");
  await selectWallet("Demo Wallet B (duplicate)");
  assert.equal(count, 3);
  assert.ok(finishOldRead);
  const { opensAt, closesAt } = seasonPolicy.schedule;
  await act(async () => {
    finishOldRead?.({
      success: true,
      data: {
        window: "open",
        opensAt,
        closesAt,
        step: "registered",
        provedWallet: fixtureWallets[0]!.address,
        entryStatus: "active",
        lastError: null,
      },
    });
  });
  assert.equal(screen.querySelector('[aria-current="step"]'), null);
  assert.equal(button("Prove Wallet Control")?.disabled, false);
});

test("wallet switches clear private status until the wallet is proved again", async (t) => {
  const adapter = createFixtureRegistration();
  const wallet = fixtureWallets[0]!;
  const { message } = registrationData(await adapter.challenge({ wallet: wallet.address }));
  registrationData(
    await adapter.proof({ signature: await wallet.signMessage(new TextEncoder().encode(message)) }),
  );
  registrationData(await adapter.startX());
  await adapter.completeFixtureX("verified");
  const screen = await mount(t, adapter);
  assert.equal(screen.querySelector('[aria-current="step"]'), null);
  await selectWallet("Demo Wallet B (duplicate)");
  assert.equal(screen.querySelector('[aria-current="step"]'), null);
  await selectWallet("Demo Wallet A");
  assert.equal(screen.querySelector('[aria-current="step"]'), null);
  await click("Prove Wallet Control");
  assert.ok(screen.querySelector('[aria-current="step"]'));
  assert.equal(screen.textContent?.includes(wallet.address), false);
});

test("a signup that closes after wallet proof replaces the Connect X action", async (t) => {
  const { closesAt } = seasonPolicy.schedule;
  let now = closesAt - 1;
  const screen = await mount(
    t,
    createFixtureRegistration(() => now),
  );
  await selectWallet("Demo Wallet A");
  await click("Prove Wallet Control");
  now = closesAt;
  await click("Connect X");
  assert.match(screen.textContent!, /Registration is closed/);
  assert.ok(!button("Connect X"));
});

test("a persisted pageshow removes provider controls when registration has closed", async (t) => {
  const { closesAt } = seasonPolicy.schedule;
  let now = closesAt - 1;
  const screen = await mount(
    t,
    createFixtureRegistration(() => now),
  );
  await selectWallet("Demo Wallet A");
  await click("Prove Wallet Control");
  await click("Connect X");
  assert.ok(button("Approve Demo X"));

  now = closesAt;
  await act(async () => {
    window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: true }));
  });

  assert.match(screen.textContent!, /Registration is closed/);
  assert.ok(!button("Approve Demo X"));
  assert.ok(!button("Cancel"));
  assert.ok(!button("Connect X"));
});

for (const stale of ["status", "error"]) {
  test(`a delayed pageshow ${stale} cannot undo registration confirmed after X`, async (t) => {
    const adapter = createFixtureRegistration();
    const read = adapter.status;
    let hold = false;
    let release: (() => void) | undefined;
    adapter.status = async () => {
      const snapshot = await read();
      if (!hold) return snapshot;
      hold = false;
      return new Promise((resolve, reject) => {
        release = () => {
          if (stale === "error") reject(new Error("Older read failed"));
          else resolve(snapshot);
        };
      });
    };
    const screen = await mount(t, adapter);
    await selectWallet("Demo Wallet A");
    await click("Prove Wallet Control");
    await click("Connect X");
    hold = true;
    await act(async () => {
      window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: true }));
    });
    assert.ok(release);

    await click("Approve Demo X");
    assert.match(screen.textContent!, /Registration confirmed/);
    await act(async () => release?.());

    assert.match(screen.textContent!, /Registration confirmed/);
    assert.doesNotMatch(screen.textContent!, /Older read failed/);
    assert.ok(!button("Connect X"));
  });
}

test("the fixture returns the frozen nullable status and safe callback error code", async () => {
  const adapter = createFixtureRegistration();
  const { opensAt, closesAt } = seasonPolicy.schedule;
  assert.deepEqual(await adapter.status(), {
    success: true,
    data: {
      window: "open",
      opensAt,
      closesAt,
      step: "wallet_required",
      provedWallet: null,
      entryStatus: null,
      lastError: null,
    },
  });
  assert.deepEqual(await adapter.startX(), {
    success: false,
    error: {
      code: "wallet_proof_required",
      message: "Prove wallet control first.",
      retryable: false,
      details: null,
    },
  });

  const wallet = fixtureWallets[0]!;
  const { message } = registrationData(await adapter.challenge({ wallet: wallet.address }));
  const signature = await wallet.signMessage(new TextEncoder().encode(message));
  assert.equal(registrationData(await adapter.proof({ signature })).provedWallet, wallet.address);
  registrationData(await adapter.startX());
  await adapter.completeFixtureX("duplicate");
  assert.deepEqual(registrationData(await adapter.status()), {
    window: "open",
    opensAt,
    closesAt,
    step: "x_required",
    provedWallet: wallet.address,
    entryStatus: null,
    lastError: "duplicate_x",
  });
});

test("a delayed pre-proof pageshow cannot discard accepted wallet proof", async (t) => {
  const adapter = createFixtureRegistration();
  const read = adapter.status;
  let hold = false;
  let release: (() => void) | undefined;
  adapter.status = async () => {
    const snapshot = await read();
    if (!hold) return snapshot;
    return new Promise((resolve) => {
      release = () => resolve(snapshot);
    });
  };
  await mount(t, adapter);
  await selectWallet("Demo Wallet A");
  hold = true;
  await act(async () => {
    window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: true }));
  });
  assert.ok(release);

  await click("Prove Wallet Control");
  assert.ok(button("Connect X"));
  await act(async () => release?.());
  assert.ok(button("Connect X"));
});

test("a fresh callback page only restores the private result on the reconnected proved wallet", async (t) => {
  const { WalletEntry } = await import("./entry.tsx");
  const { createHttpRegistration } = await import("./http.ts");
  const [original, other] = fixtureWallets;
  assert.ok(original && other);
  const { opensAt, closesAt } = seasonPolicy.schedule;
  const adapter = createHttpRegistration(async () =>
    Response.json({
      success: true,
      data: {
        window: "open",
        opensAt,
        closesAt,
        step: "registered",
        provedWallet: original.address,
        entryStatus: "active",
        lastError: "duplicate_wallet",
      },
    }),
  );
  const screen = document.querySelector("main")!;
  const root = createRoot(screen);
  t.after(() => act(async () => root.unmount()));
  for (const wallet of [undefined, other, original]) {
    await act(async () =>
      root.render(
        createElement(WalletEntry, {
          key: wallet?.address,
          adapter,
          wallet,
          resume: wallet !== undefined,
          setProving: () => {},
        }),
      ),
    );
    assert.equal(
      screen.querySelector('[aria-current="step"]')?.textContent,
      wallet === original ? "Ready to trade" : undefined,
    );
    assert.equal(
      screen.querySelector('[role="alert"]')?.textContent,
      wallet === original ? "This wallet already has a Season 0 entry." : undefined,
    );
    assert.doesNotMatch(screen.textContent!, new RegExp(original.address));
  }
});

test("the HTTP callback page restores the remembered wallet and drops the result on wallet change", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: seasonPolicy.schedule.opensAt * 1000 });
  const originalEvent = globalThis.Event;
  globalThis.Event = window.Event;
  t.after(() => {
    globalThis.Event = originalEvent;
  });
  const { SeasonHttpEntry } = await import("./http-entry.tsx");
  const { PublicKey } = await import("@solana/web3.js");
  const [original, other] = fixtureWallets;
  assert.ok(original && other);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      success: true,
      data: {
        window: "open",
        opensAt: seasonPolicy.schedule.opensAt,
        closesAt: seasonPolicy.schedule.closesAt,
        step: "registered",
        provedWallet: original.address,
        entryStatus: "registered",
        lastError: "duplicate_wallet",
      },
    }),
  );
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: window.localStorage,
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "localStorage");
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
  const stopRegistration = new window.AbortController();
  t.after(() => stopRegistration.abort());
  window.addEventListener(
    "wallet-standard:app-ready",
    (event) => {
      assert.ok("detail" in event && typeof event.detail === "object" && event.detail);
      const register = Reflect.get(event.detail, "register");
      for (const { address, label } of [original, other]) {
        const account = {
          address,
          publicKey: new PublicKey(address).toBytes(),
          chains: ["solana:devnet"],
          features: ["solana:signMessage"],
        };
        register({
          version: "1.0.0",
          name: label,
          icon: "data:image/svg+xml;base64,",
          chains: account.chains,
          accounts: [account],
          features: {
            "standard:connect": {
              version: "1.0.0",
              connect: async () => ({ accounts: [account] }),
            },
            "standard:events": { version: "1.0.0", on: () => () => {} },
            "solana:signMessage": { version: "1.0.0", signMessage: async () => [] },
            "solana:signTransaction": {
              version: "1.0.0",
              supportedTransactionVersions: ["legacy"],
              signTransaction: async () => [],
            },
          },
        });
      }
    },
    { signal: stopRegistration.signal },
  );

  window.sessionStorage.setItem("verticals.season-0.return-wallet", original.address);
  window.localStorage.setItem("verticals.season-0.wallet", JSON.stringify(original.label));
  const screen = document.querySelector("main")!;
  const root = createRoot(screen);
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(createElement(SeasonHttpEntry, { onWindow: () => {} })));
  assert.equal(
    screen.querySelector('[aria-current="step"]')?.textContent,
    "Registration confirmed. Reconnect this wallet to check your entry.",
  );
  assert.equal(window.sessionStorage.getItem("verticals.season-0.return-wallet"), null);

  await selectWallet(other.label);
  assert.equal(screen.querySelector('[aria-current="step"]'), null);
  assert.equal(screen.querySelector('[role="alert"]'), null);
  await selectWallet(original.label);
  assert.equal(screen.querySelector('[aria-current="step"]'), null);
  assert.equal(button("Prove Wallet Control")?.disabled, false);
});

test("HTTP Connect X sends no start request after another tab replaces the proved session", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: seasonPolicy.schedule.opensAt * 1000 });
  const { WalletEntry } = await import("./entry.tsx");
  const { createHttpRegistration } = await import("./http.ts");
  const [wallet, other] = fixtureWallets;
  assert.ok(wallet && other);
  let provedWallet = wallet.address;
  let launches = 0;
  const adapter = createHttpRegistration(async (url) => {
    if (String(url).endsWith("/x/start")) {
      launches++;
      return new Response(null, { status: 503 });
    }
    return Response.json({
      success: true,
      data: {
        window: "open",
        opensAt: seasonPolicy.schedule.opensAt,
        closesAt: seasonPolicy.schedule.closesAt,
        step: "x_required",
        provedWallet,
        entryStatus: null,
        lastError: null,
      },
    });
  });
  const screen = document.querySelector("main")!;
  const root = createRoot(screen);
  t.after(() => act(async () => root.unmount()));
  await act(async () =>
    root.render(
      createElement(WalletEntry, { adapter, wallet, resume: true, setProving: () => {} }),
    ),
  );

  provedWallet = other.address;
  await act(async () => button("Connect X")?.click());
  assert.equal(launches, 0);
  assert.equal(button("Connect X"), undefined);
  assert.match(screen.textContent!, /Connect X is unavailable for HTTP registration/);
});

for (const trigger of ["timer", "visibility"] as const) {
  test(`a mounted HTTP entry hides signup at cutoff during a ${trigger} refresh`, async (t) => {
    const { WalletEntry } = await import("./entry.tsx");
    const { createHttpRegistration } = await import("./http.ts");
    const { opensAt, closesAt } = seasonPolicy.schedule;
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: closesAt * 1000 - 100 });
    t.mock.getter(document, "visibilityState", () => "visible");

    const response = (window: "open" | "closed") =>
      Response.json({
        success: true,
        data: {
          opensAt,
          closesAt,
          window,
          step: "wallet_required",
          provedWallet: null,
          lastError: null,
          entryStatus: null,
        },
      });
    let finishCutoff: (() => void) | undefined;
    const adapter = createHttpRegistration(async () => {
      if (Date.now() < closesAt * 1000) return response("open");
      return new Promise((resolve) => {
        finishCutoff = () => resolve(response("closed"));
      });
    });
    const screen = document.querySelector("main")!;
    const root = createRoot(screen);
    t.after(() => act(async () => root.unmount()));
    await act(async () =>
      root.render(
        createElement(WalletEntry, { adapter, wallet: fixtureWallets[0], setProving: () => {} }),
      ),
    );
    assert.equal(button("Prove Wallet Control")?.disabled, false);
    await act(async () => {
      if (trigger === "timer") t.mock.timers.tick(100);
      else {
        t.mock.timers.setTime(closesAt * 1000);
        document.dispatchEvent(new window.Event("visibilitychange"));
      }
    });

    assert.ok(finishCutoff, "status was reread");
    assert.equal(button("Prove Wallet Control"), undefined);
    assert.equal(button("Connect X"), undefined);
    assert.match(screen.textContent!, /Checking entry status/);
    await act(async () => finishCutoff?.());
    assert.match(screen.textContent!, /Registration is closed/);
    assert.ok(button("Recover Existing Entry"));
  });
}

for (const scenario of [
  "preflight mismatch",
  "atomic rejection",
  "success",
  "locking unavailable",
] as const) {
  test(`the HTTP X fixture handles ${scenario} without using another wallet's session`, async (t) => {
    const { WalletEntry } = await import("./entry.tsx");
    const { createHttpRegistration } = await import("./http.ts");
    const [wallet, other] = fixtureWallets;
    assert.ok(wallet && other);
    t.mock.timers.enable({ apis: ["Date"], now: seasonPolicy.schedule.opensAt * 1000 });
    let locked = false;
    Object.defineProperty(window.navigator, "locks", {
      configurable: true,
      value:
        scenario === "locking unavailable"
          ? undefined
          : {
              async request(_name: string, run: () => Promise<void>) {
                assert.equal(locked, false);
                locked = true;
                try {
                  await run();
                } finally {
                  locked = false;
                }
              },
            },
    });
    t.after(() => {
      Reflect.deleteProperty(window.navigator, "locks");
    });
    let provedWallet = wallet.address;
    let starts = 0;
    const navigations: string[] = [];
    const adapter = createHttpRegistration(async (url, init) => {
      if (String(url).endsWith("/x/start")) {
        starts++;
        assert.equal(locked, true);
        assert.equal(init?.body, JSON.stringify({ expectedWallet: wallet.address }));
        if (scenario === "atomic rejection") {
          provedWallet = other.address;
          return Response.json(
            {
              success: false,
              error: {
                code: "wallet_proof_required",
                message: "Wallet proof required",
                retryable: false,
                details: null,
              },
            },
            { status: 401 },
          );
        }
        return Response.json({
          success: true,
          data: { authorizationUrl: "http://localhost/provider" },
        });
      }
      return Response.json({
        success: true,
        data: {
          window: "open",
          opensAt: seasonPolicy.schedule.opensAt,
          closesAt: seasonPolicy.schedule.closesAt,
          step: "x_required",
          provedWallet,
          entryStatus: null,
          lastError: null,
        },
      });
    });
    const root = createRoot(document.querySelector("main")!);
    t.after(() => act(async () => root.unmount()));
    await act(async () =>
      root.render(
        createElement(WalletEntry, {
          adapter,
          wallet,
          resume: true,
          setProving: () => {},
          navigateToX: (url: string) => navigations.push(url),
        }),
      ),
    );
    if (scenario === "preflight mismatch") provedWallet = other.address;

    await click("Connect X");
    assert.equal(starts, scenario === "atomic rejection" || scenario === "success" ? 1 : 0);
    assert.deepEqual(navigations, scenario === "success" ? ["http://localhost/provider"] : []);
    if (scenario !== "success") {
      assert.equal(button("Connect X"), undefined);
      assert.equal(button("Prove Wallet Control")?.disabled, false);
    }
  });
}

test("registration-only entry confirms registration without presenting trading readiness", async (t) => {
  const { WalletEntry } = await import("./entry.tsx");
  const { createHttpRegistration } = await import("./http.ts");
  const [wallet] = fixtureWallets;
  assert.ok(wallet);
  const adapter = createHttpRegistration(async () =>
    Response.json({
      success: true,
      data: {
        window: "closed",
        opensAt: seasonPolicy.schedule.opensAt,
        closesAt: seasonPolicy.schedule.closesAt,
        step: "registered",
        provedWallet: wallet.address,
        entryStatus: "active",
        lastError: null,
      },
    }),
  );
  const root = createRoot(document.querySelector("main")!);
  t.after(() => act(async () => root.unmount()));
  await act(async () =>
    root.render(
      createElement(WalletEntry, {
        adapter,
        wallet,
        resume: true,
        setProving: () => {},
        registrationOnly: true,
      }),
    ),
  );
  assert.equal(
    document.querySelector('[aria-current="step"]')?.textContent,
    "Registration confirmed. Reconnect this wallet to check your entry.",
  );
  assert.ok(button("Refresh Entry Status"));
  assert.equal(button("Connect X"), undefined);
});

const notOpenCopy = "Registration has not opened yet.";
const pausedCopy = "Registration is paused. Check the Verticals X account for updates.";
const closedCopy = "Registration is closed. Late entries are unavailable.";

test("signup outside its window shows the approved not-open, paused and closed copy", async () => {
  const { registrationNotice } = await import("./entry.tsx");
  const { closesAt } = seasonPolicy.schedule;
  const cutoff = closesAt * 1000;
  assert.equal(registrationNotice({ window: "not_open", closesAt }, cutoff - 1), notOpenCopy);
  // The API reports its pause as closed, so closed before closesAt means paused.
  assert.equal(registrationNotice({ window: "closed", closesAt }, cutoff - 1), pausedCopy);
  assert.equal(registrationNotice({ window: "closed", closesAt }, cutoff), closedCopy);
  assert.equal(registrationNotice({ window: "open", closesAt }, cutoff - 1), undefined);
});

test("a paused HTTP entry shows the paused copy and the closed copy once closesAt passes", async (t) => {
  const { WalletEntry } = await import("./entry.tsx");
  const { createHttpRegistration } = await import("./http.ts");
  const { opensAt, closesAt } = seasonPolicy.schedule;
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: closesAt * 1000 - 100 });
  let reads = 0;
  const adapter = createHttpRegistration(async () => {
    reads++;
    return Response.json({
      success: true,
      data: {
        window: "closed",
        opensAt,
        closesAt,
        step: "wallet_required",
        provedWallet: null,
        entryStatus: null,
        lastError: null,
      },
    });
  });
  const screen = document.querySelector("main")!;
  const root = createRoot(screen);
  t.after(() => act(async () => root.unmount()));
  await act(async () =>
    root.render(
      createElement(WalletEntry, { adapter, wallet: fixtureWallets[0], setProving: () => {} }),
    ),
  );
  assert.match(screen.textContent!, new RegExp(pausedCopy));
  assert.doesNotMatch(screen.textContent!, /Late entries/);
  assert.ok(button("Recover Existing Entry"));
  assert.equal(button("Prove Wallet Control"), undefined);

  await act(async () => t.mock.timers.tick(100));
  assert.equal(reads, 2);
  assert.match(screen.textContent!, new RegExp(closedCopy));
  assert.doesNotMatch(screen.textContent!, /paused/);
});

async function renderEntryLink(
  t: TestContext,
  respond: () => Promise<Response>,
  host = "app.verticals.trade",
) {
  const { EntryLink, signupStatus, useSignupOpen } = await import("./entry-link.tsx");
  const reads: string[] = [];
  const registration = signupStatus(host, async (url, init) => {
    reads.push(`${init?.method} ${String(url)} credentials=${init?.credentials}`);
    return respond();
  });
  function RulesEntry() {
    return createElement(EntryLink, { open: useSignupOpen(registration) });
  }
  const screen = document.querySelector("main")!;
  const root = createRoot(screen);
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(createElement(RulesEntry)));
  return { screen, reads };
}

function assertEntryOpensSoon(screen: Element) {
  assert.equal(screen.querySelector("a"), null);
  const soon = button("Entry Opens Soon");
  assert.ok(soon?.disabled);
}

const windowResponse = (window: RegistrationStatus["window"]) =>
  Response.json({
    success: true,
    data: {
      window,
      opensAt: seasonPolicy.schedule.opensAt,
      closesAt: seasonPolicy.schedule.closesAt,
      step: "wallet_required",
      provedWallet: null,
      entryStatus: null,
      lastError: null,
    },
  });

for (const [state, respond] of [
  ["not deployed", async () => new Response(null, { status: 404 })],
  ["paused", async () => windowResponse("closed")],
  ["not open", async () => windowResponse("not_open")],
  ["unreachable", async () => Promise.reject(new TypeError("Failed to fetch"))],
] as const) {
  test(`the rules entry button reads Entry Opens Soon and links nowhere while signup is ${state}`, async (t) => {
    const { screen, reads } = await renderEntryLink(t, respond);
    assert.deepEqual(reads, ["GET /v1/season-0/registration credentials=omit"]);
    assertEntryOpensSoon(screen);
  });
}

test("the rules entry button links to signup only once the API reports it open", async (t) => {
  let open: (() => void) | undefined;
  const { screen } = await renderEntryLink(
    t,
    () => new Promise((resolve) => (open = () => resolve(windowResponse("open")))),
  );
  assertEntryOpensSoon(screen);
  await act(async () => open?.());
  const link = screen.querySelector("a");
  assert.equal(link?.textContent, "Enter Season 0");
  assert.equal(link?.getAttribute("href"), "https://app.verticals.trade/season-0");
  assert.equal(button("Entry Opens Soon"), undefined);
});

for (const [host, url] of [
  ["app.verticals.trade", "/v1/season-0/registration"],
  ["mvp.verticals.trade", "https://app.verticals.trade/v1/season-0/registration"],
] as const) {
  test(`on ${host} the rules entry button reads the canonical status and links to signup once open`, async (t) => {
    const { screen, reads } = await renderEntryLink(t, async () => windowResponse("open"), host);
    assert.deepEqual(reads, [`GET ${url} credentials=omit`]);
    const link = screen.querySelector("a");
    assert.equal(link?.textContent, "Enter Season 0");
    assert.equal(link?.getAttribute("href"), "https://app.verticals.trade/season-0");
  });
}

test("an open rules tab follows the status from paused to open and back without remounting", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.parse("2026-12-10T00:00:00Z") });
  t.mock.getter(document, "visibilityState", () => "visible");
  let current: RegistrationStatus["window"] = "closed";
  const { screen, reads } = await renderEntryLink(t, async () => windowResponse(current));
  assertEntryOpensSoon(screen);

  current = "open";
  await act(async () => t.mock.timers.tick(59_999));
  assert.equal(reads.length, 1);
  await act(async () => t.mock.timers.tick(1));
  assert.equal(reads.length, 2);
  assert.equal(screen.querySelector("a")?.textContent, "Enter Season 0");

  // The operator pauses again. Returning to the tab reads the status at once.
  current = "closed";
  await act(async () => document.dispatchEvent(new window.Event("visibilitychange")));
  assert.equal(reads.length, 3);
  assertEntryOpensSoon(screen);
});

test("an open rules tab reads the status again at the returned closesAt", async (t) => {
  const { closesAt } = seasonPolicy.schedule;
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: closesAt * 1000 - 5_000 });
  let current: RegistrationStatus["window"] = "open";
  const { screen, reads } = await renderEntryLink(t, async () => windowResponse(current));
  assert.equal(screen.querySelector("a")?.textContent, "Enter Season 0");

  current = "closed";
  await act(async () => t.mock.timers.tick(5_000));
  assert.equal(reads.length, 2);
  assertEntryOpensSoon(screen);
});
