import assert from "node:assert/strict";

const market = "JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFG";
const walletA = "11111111111111111111111111111111";
const walletB = "SysvarRent111111111111111111111111111111111";
const session = "__Host-verticals-season-0=00000000-0000-4000-8000-000000000001";
const quotePath = `/v1/receipt-markets/${market}/test-usd/quote`;
const buildPath = `/v1/season-0/receipt-markets/${market}/test-usd/transaction`;

export function campaignTradeFixture() {
  const requests = [];
  const quotes = new Map();
  let refusal = { status: 503, reason: "season_trade_paused" };

  async function serve(req, res) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const origins = req.headersDistinct.origin ?? [];
    requests.push({ path: req.url, body, origins, cookie: req.headers.cookie });
    res.setHeader("Content-Type", "application/json");
    if (req.url !== buildPath || refusal?.status !== 404) {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
    }
    const success = (data) =>
      res.end(
        JSON.stringify({
          success: true,
          data,
          asOf: { slot: 7, blockTime: 1797327000000 },
        }),
      );
    const refuse = (status, reason) => {
      const [code, message] = {
        401: ["wallet_proof_required", "Prove wallet control first."],
        404: ["not_found", "Resource not found"],
        503: ["upstream_unavailable", "A required dependency is unavailable"],
      }[status] ?? ["bad_request", "Invalid request"];
      res.writeHead(status).end(
        JSON.stringify({
          success: false,
          error: {
            code,
            message,
            retryable: status === 503,
            details: reason === null ? null : { reason },
          },
        }),
      );
    };

    if (req.method !== "POST" || req.headers["content-type"] !== "application/json") {
      return refuse(400, "request");
    }
    if (req.url === quotePath) {
      const quoteId = `fixture-quote-${quotes.size + 1}`;
      quotes.set(quoteId, body.owner);
      return success({ receipt: { quote_id: quoteId } });
    }
    if (req.url !== buildPath) return refuse(400, "unexpected_route");
    if (refusal?.status === 404) return refuse(404, null);
    if (
      origins.length !== 1 ||
      origins[0] !== "http://" + req.headers.host ||
      req.headers.cookie !== session
    ) {
      return refuse(400, "session_or_origin");
    }
    if (refusal) return refuse(refusal.status, refusal.reason);
    if (quotes.get(body.quote_id) !== body.owner) return refuse(400, "quote_owner");
    if (body.owner !== walletA) return refuse(401, null);
    // Inert bytes. This fixture exercises the HTTP response rather than the transaction builder.
    return success({ unsigned: { transaction: "Zml4dHVyZQ==" } });
  }

  async function verify(page, origin) {
    await page.context().addCookies([
      {
        name: "__Host-verticals-season-0",
        value: session.split("=")[1],
        url: origin,
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
      },
    ]);
    const panel = page.getByRole("region", { name: "Campaign trade fixture" });
    const submit = panel.getByRole("button", { name: "Request unsigned build" });
    await panel.getByRole("textbox", { name: "Test USD amount" }).fill("12.345678");
    assert.deepEqual(requests, []);

    async function expectBuild({ status, message, owner = walletA, order }) {
      const response = page.waitForResponse((response) => response.url() === origin + buildPath);
      const start = requests.length;
      await submit.click();
      const build = await response;
      assert.equal(build.status(), status);
      assert.equal(build.headers()["cache-control"], status === 404 ? undefined : "no-store");
      assert.equal(build.headers()["referrer-policy"], status === 404 ? undefined : "no-referrer");
      await panel.getByRole("status").getByText(message, { exact: true }).waitFor();
      const payload = await build.json();
      assert.equal(!!payload.data?.unsigned, status === 200);
      if (status === 401) {
        assert.deepEqual(payload, {
          success: false,
          error: {
            code: "wallet_proof_required",
            message: "Prove wallet control first.",
            retryable: false,
            details: null,
          },
        });
      }
      assert.deepEqual(requests.slice(start), [
        { path: quotePath, body: { owner, order }, origins: [origin], cookie: undefined },
        {
          path: buildPath,
          body: { owner, quote_id: `fixture-quote-${quotes.size}`, priority: "medium" },
          origins: [origin],
          cookie: session,
        },
      ]);
    }

    const buy = { action: "buy", vertical: 0, test_usd_in: "12345678" };
    await expectBuild({ status: 503, message: "Campaign trading is paused.", order: buy });
    refusal = { status: 400, reason: "season_trade_outside_window" };
    await expectBuild({ status: 400, message: "Outside the campaign trade window.", order: buy });
    refusal = { status: 400, reason: "season_trade_funding_unconfirmed" };
    await expectBuild({ status: 400, message: "Campaign build was refused.", order: buy });
    refusal = { status: 404, reason: null };
    await expectBuild({ status: 404, message: "Campaign builds are unavailable.", order: buy });
    refusal = undefined;
    await panel.getByRole("combobox", { name: "Demo wallet" }).selectOption(walletB);
    await expectBuild({
      status: 401,
      message: "Campaign build was refused.",
      owner: walletB,
      order: buy,
    });
    await panel.getByRole("combobox", { name: "Demo wallet" }).selectOption(walletA);
    await expectBuild({
      status: 200,
      message: "Eligible buy. Unsigned build received.",
      order: buy,
    });
    await panel.getByRole("combobox", { name: "Action" }).selectOption("sell");
    await panel.getByRole("textbox", { name: "Receipt amount" }).fill("2.000001");
    await expectBuild({
      status: 200,
      message: "Eligible sell. Unsigned build received.",
      order: { action: "sell", receipts_in: ["2000001", "0"] },
    });
  }

  return { serve, verify };
}
