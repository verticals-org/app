import { ENV } from "@/env.server";
import { MAX_BODY, allowed } from "@/mvp/data/rpc";

/** Forwards the browser's Solana RPC calls to RPC_URL, which carries the provider key. */
export async function POST(request: Request) {
  const body = await request.text();
  if (body.length > MAX_BODY || !allowed(body)) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32601, message: "Method not allowed" } },
      { status: 403 },
    );
  }
  const upstream = await fetch(ENV.RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { "content-type": upstream.headers.get("content-type") ?? "application/json" },
  });
}
