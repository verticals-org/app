import type { components } from "@verticals/api-client";
import { z } from "zod";

import { testUsdOrder } from "../data/receipt.ts";

const market = "JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFG";
const testUsdPath = `/receipt-markets/${market}/test-usd`;
const quoteResponse = z.object({
  success: z.literal(true),
  data: z.object({ receipt: z.object({ quote_id: z.string().min(1) }) }),
});
const buildResponse = z.object({
  success: z.literal(true),
  data: z.object({ unsigned: z.object({ transaction: z.base64().min(1) }) }),
});
const refusal = z.object({
  success: z.literal(false),
  error: z.object({ details: z.object({ reason: z.string() }) }),
});

export async function requestCampaignBuild(owner: string, action: "buy" | "sell", amount: bigint) {
  if (!["localhost", "127.0.0.1"].includes(window.location.hostname)) {
    return "unavailable";
  }

  function post(path: string, body: object, credentials: RequestCredentials) {
    return fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      mode: "same-origin",
      credentials,
      cache: "no-store",
      redirect: "error",
      // A no-referrer policy on this POST would serialize the browser's Origin as null.
      referrerPolicy: "strict-origin",
      body: JSON.stringify(body, (_, value: unknown) =>
        typeof value === "bigint" ? value.toString() : value,
      ),
    });
  }

  const order = testUsdOrder({ action, amount, vertical: 0 }, 2);
  const quote = await post(`/v1${testUsdPath}/quote`, { owner, order }, "omit");
  if (!quote.ok) return "quote-refused";
  const { quote_id } = quoteResponse.parse(await quote.json()).data.receipt;

  const body = {
    owner,
    quote_id,
    priority: "medium",
  } satisfies components["schemas"]["ReceiptTransactionRequest"];
  const build = await post(`/v1/season-0${testUsdPath}/transaction`, body, "same-origin");
  if (build.status === 404) return "unavailable";
  const payload: unknown = await build.json();
  if (build.ok) {
    buildResponse.parse(payload);
    return "eligible";
  }

  const denied = refusal.safeParse(payload);
  const reason = denied.success ? denied.data.error.details.reason : undefined;
  if (build.status === 503 && reason === "season_trade_paused") return "paused";
  if (build.status === 400 && reason === "season_trade_outside_window") return "outside-window";
  return "refused";
}
