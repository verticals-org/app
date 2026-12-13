import assert from "node:assert/strict";
import { test } from "node:test";

import { allowed } from "./rpc.ts";

const call = (method: string) => JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] });

test("the RPC proxy passes the app's two calls and refuses the rest", () => {
  assert.ok(allowed(call("getTokenAccountsByOwner")));
  assert.ok(allowed(call("sendTransaction")));
  for (const body of [
    call("getProgramAccounts"),
    call("requestAirdrop"),
    JSON.stringify([JSON.parse(call("sendTransaction"))]),
    "null",
    "not json",
  ]) {
    assert.equal(allowed(body), false, body);
  }
});
