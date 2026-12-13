// Dev-only switches that put any screen in a given state in one page load, for checking states by
// hand or from a test. None of it ships: the whole body sits behind NODE_ENV, which the production
// build replaces, so the minifier drops it. Read once, when the page loads:
//
//   ?wallet=test      the devnet test wallet, signing through `pnpm dev:signer` (balances, orders)
//   ?wallet=empty     a wallet with nothing in it; or ?wallet=<address> to look at any wallet
//   ?hold=market      the API never answers: every screen loading
//   ?hold=wallet      the wallet's balances never arrive: just connected
//   ?hold=connect     the wallet never answers: pick Dev Wallet in the drawer
//   ?hold=activity    the activity read never ends: balances in, activity still loading
//   ?hold=candles     the candles never arrive: the market answers, the trade page's charts still
//                     loading (sparklines and Discover's cover draw from each market's overview)
//   ?order=sign       the wallet never answers the signature
//   ?order=decline    the wallet declines
//   ?order=sent       Solana takes the order and it never lands, until the tracker gives up
//   ?order=slip       the pool moved past the order's limit: cancelled
//   ?order=expired    signed too late
//   ?order=fail       Solana refuses the order
//   ?usd=stale        no fresh price to convert Test USD at
//   ?usd=short        not enough Test USD to pay for a Sell
//
// Combine them: /portfolio?wallet=test&hold=wallet. The wallet connects by itself.
import { PublicKey } from "@solana/web3.js";

import { ENV } from "@/env";

import { RPC_PATH } from "./data/rpc.ts";
import { forgetStarted } from "./data/starter.ts";

if (process.env.NODE_ENV === "development" && typeof window !== "undefined") {
  const params = new URLSearchParams(location.search);
  const hold = params.get("hold");
  const order = params.get("order");
  const pick = params.get("wallet");
  const usd = {
    stale: [503, "test_usd_price_stale"],
    short: [400, "insufficient_test_usd_treasury"],
  }[params.get("usd") ?? ""] as [number, string] | undefined;
  const SIGNER = "http://127.0.0.1:8788";
  const NAME = "Dev Wallet";
  const never = () => new Promise<never>(() => {});

  // The REST client keeps the fetch it was made with, so this runs before the market is made.
  const reply = (body: object) => Response.json({ jsonrpc: "2.0", id: 1, ...body });
  const refused = (err: unknown) =>
    reply({ error: { code: -32002, message: "Transaction simulation failed", data: { err } } });
  const sent: Record<string, () => Response> = {
    sent: () => reply({ result: "1".repeat(88) }),
    slip: () => refused({ InstructionError: [2, { Custom: 6012 }] }),
    expired: () => refused("BlockhashNotFound"),
    fail: () => refused({ InstructionError: [2, { Custom: 1 }] }),
  };
  const fetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    const body = typeof init?.body === "string" ? init.body : "";
    if (hold === "market" && url.startsWith(ENV.API_URL)) return never();
    if (hold === "activity" && url.startsWith(ENV.API_URL) && /[/-]activity/.test(url))
      return never();
    if (usd && url.includes("/test-usd/quote")) {
      const [status, reason] = usd;
      const code = status === 400 ? "bad_request" : "upstream_unavailable";
      const error = { code, message: reason, retryable: false, details: { reason } };
      return Response.json({ success: false, error }, { status });
    }
    // The vertical candles only: the market waits for the backing candles' 24H change.
    if (
      hold === "candles" &&
      url.startsWith(ENV.API_URL) &&
      /\/(splits|receipt-markets)\/[^/?]+\/candles/.test(url)
    )
      return never();
    if (url.includes(RPC_PATH)) {
      if (hold === "wallet" && body.includes('"getTokenAccountsByOwner"')) return never();
      if (order && sent[order] && body.includes('"sendTransaction"')) return sent[order]();
    }
    return fetch(input, init);
  };
  // The page's starter sent the first reads before this ran. Forgotten, they go through the above:
  // a trade page's chart reads too.
  if (hold === "market" || hold === "candles") forgetStarted(true);

  if (pick) {
    // A Wallet Standard wallet, as a browser extension would add one.
    const chain = `solana:${ENV.CLUSTER}` as const;
    const listeners = new Set<(change: { accounts: unknown[] }) => void>();
    let accounts: unknown[] = [];
    const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
    async function signOne({ transaction }: { transaction: Uint8Array }) {
      if (order === "sign") await never();
      if (order === "decline") throw new Error("User rejected the request.");
      // Only the test wallet has a key to sign with; any other sends the order unsigned.
      if (pick !== "test") return { signedTransaction: transaction };
      const signed = await fetch(SIGNER, { method: "POST", body: toBase64(transaction) });
      return {
        signedTransaction: Uint8Array.from(atob(await signed.text()), (c) => c.charCodeAt(0)),
      };
    }
    const wallet = {
      version: "1.0.0",
      name: NAME,
      icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'><rect width='1' height='1' fill='%23B0FE81'/></svg>",
      chains: [chain],
      get accounts() {
        return accounts;
      },
      features: {
        "standard:connect": {
          version: "1.0.0",
          async connect() {
            if (hold === "connect") await never();
            const address =
              pick === "test"
                ? await (await fetch(SIGNER)).text()
                : // A fresh address that has never held anything.
                  pick === "empty"
                  ? "27E6jG5kgRxGjmsVUa5PFgT27jajBgYSCUu6k4b7tu51"
                  : pick;
            accounts = [
              {
                address,
                publicKey: new PublicKey(address).toBytes(),
                chains: [chain],
                features: ["solana:signTransaction"],
              },
            ];
            for (const listener of listeners) listener({ accounts });
            return { accounts };
          },
        },
        "standard:disconnect": {
          version: "1.0.0",
          async disconnect() {
            accounts = [];
            for (const listener of listeners) listener({ accounts });
          },
        },
        "standard:events": {
          version: "1.0.0",
          on(_event: "change", listener: (change: { accounts: unknown[] }) => void) {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
        "solana:signTransaction": {
          version: "1.0.0",
          supportedTransactionVersions: ["legacy", 0],
          signTransaction: (...inputs: { transaction: Uint8Array }[]) =>
            Promise.all(inputs.map(signOne)),
        },
      },
    };
    // wallet-adapter connects by itself to the wallet it last used; a held connect is picked by hand.
    if (hold === "connect") localStorage.removeItem("walletName");
    else localStorage.setItem("walletName", JSON.stringify(NAME));
    const register = ({ register }: { register: (wallet: object) => void }) => register(wallet);
    window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
    window.addEventListener("wallet-standard:app-ready", (event) =>
      register((event as CustomEvent).detail),
    );
  }
}
