// The browser's Solana RPC goes through /api/rpc, so the provider key in RPC_URL stays on the server.
// Only the calls the app makes pass, so the key cannot be spent on anything else.

/** Where the browser sends its Solana RPC calls. */
export const RPC_PATH = "/api/rpc";

/** Wallet balances, and sending a signed order. */
const METHODS = new Set(["getTokenAccountsByOwner", "sendTransaction"]);

/** A transaction is at most 1232 bytes, about 1.7 kB in base64: room to spare, not to abuse. */
export const MAX_BODY = 8192;

/** Whether a JSON-RPC request body is one call the app makes. Batches are refused: the app sends none. */
export function allowed(body: string) {
  try {
    const call: unknown = JSON.parse(body);
    return (
      typeof call === "object" &&
      call !== null &&
      !Array.isArray(call) &&
      METHODS.has(String((call as { method?: unknown }).method))
    );
  } catch {
    return false;
  }
}
