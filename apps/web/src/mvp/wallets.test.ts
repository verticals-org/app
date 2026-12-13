import assert from "node:assert/strict";
import { test } from "node:test";

import { buildWalletList, shortAddress, solscanUrl, walletId, walletStage } from "./wallets.ts";

const page = "https://mvp.verticals.trade/trade/SPCX-1";
const list = (options: Partial<Parameters<typeof buildWalletList>[0]> = {}) =>
  buildWalletList({ detected: [], recent: null, mobile: false, pageUrl: page, ...options });

test("with nothing installed, a computer lists the five wallets in order and links to install pages", () => {
  const { wallets, otherWallets } = list();
  assert.deepEqual(
    wallets.map((each) => each.id),
    ["phantom", "jupiter", "solflare", "okx", "binance"],
  );
  assert.deepEqual(
    otherWallets.map((each) => each.id),
    ["backpack"],
  );
  assert.equal(wallets[0]!.link, "https://phantom.com/download");
  assert.equal(wallets[0]!.icon, "/wallets/phantom.png");
  assert.ok(wallets.every((each) => !each.installed && !each.badge));
});

test("an installed wallet keeps its place, takes its own icon and connects by its adapter name", () => {
  const { wallets } = list({
    detected: [{ name: "Solflare", icon: "data:image/svg+xml;base64,AA" }],
  });
  const solflare = wallets[2]!;
  assert.equal(solflare.id, "solflare");
  assert.equal(solflare.icon, "data:image/svg+xml;base64,AA");
  assert.equal(solflare.adapterName, "Solflare");
  assert.equal(solflare.badge, "installed");
  assert.equal(solflare.link, undefined);
});

test("an installed wallet from Other Wallets, or one we do not list, moves up front", () => {
  const { wallets, otherWallets } = list({
    detected: [
      { name: "Backpack", icon: "" },
      { name: "Glow", icon: "data:glow" },
    ],
  });
  assert.deepEqual(
    wallets.slice(5).map((each) => each.name),
    ["Backpack", "Glow"],
  );
  assert.equal(wallets[5]!.icon, "/wallets/backpack.png");
  assert.deepEqual(otherWallets, []);
});

test("the wallet last connected goes first with the Recent badge", () => {
  const { wallets } = list({ detected: [{ name: "OKX Wallet", icon: "data:okx" }], recent: "okx" });
  assert.equal(wallets[0]!.id, "okx");
  assert.equal(wallets[0]!.badge, "recent");
  assert.equal(wallets.length, 5);
});

test("on a phone, a wallet not installed opens this page inside its app", () => {
  const { wallets, otherWallets } = list({ mobile: true });
  assert.equal(
    wallets[0]!.link,
    `https://phantom.app/ul/browse/${encodeURIComponent(page)}?ref=${encodeURIComponent("https://mvp.verticals.trade")}`,
  );
  // No WalletConnect yet: Jupiter has no way in from a phone browser but its install page.
  assert.equal(wallets[1]!.link, "https://jup.ag/wallet");
  assert.ok(otherWallets[0]!.link!.startsWith("https://backpack.app/ul/v1/browse/"));
});

test("names and links", () => {
  assert.equal(walletId("OKX Wallet"), "okx");
  assert.equal(walletId("Binance Wallet"), "binance");
  assert.equal(shortAddress("8HWT15PRn5UKLNxj8po8zGANQqUN9nBv2q8PZCpc8A5K"), "8HWT…8A5K");
  assert.equal(solscanUrl("abc", "devnet"), "https://solscan.io/account/abc?cluster=devnet");
  assert.equal(solscanUrl("abc", "mainnet"), "https://solscan.io/account/abc");
});

test("a wallet's values are loading until it answers, and only an absent wallet asks to connect", () => {
  const at = { picked: false, asking: false, address: null, read: false, sample: false };
  assert.equal(walletStage(at), "none");
  assert.equal(walletStage({ ...at, asking: true }), "loading");
  assert.equal(walletStage({ ...at, address: "9vQe" }), "loading");
  assert.equal(walletStage({ ...at, address: "9vQe", read: true }), "ready");
  assert.equal(walletStage({ ...at, picked: true, address: "9vQe", read: true }), "connecting");
  assert.equal(walletStage({ ...at, sample: true }), "loading");
  assert.equal(walletStage({ ...at, sample: true, read: true }), "ready");
});
