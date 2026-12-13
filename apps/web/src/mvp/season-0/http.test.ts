import assert from "node:assert/strict";
import { test } from "node:test";

import { createHttpRegistration } from "./http.ts";
import { registrationData } from "./registration.ts";

test("the browser sends same-origin credentialed requests and the exact registration bodies", async () => {
  const status = {
    window: "open",
    opensAt: 1797000000,
    closesAt: 1797100000,
    step: "x_required",
    provedWallet: "11111111111111111111111111111111",
    entryStatus: null,
    lastError: null,
  };
  const calls: { path: string; init?: RequestInit }[] = [];
  const results = [
    status,
    { message: "Prove control\nDo not modify.\n", expiresAt: 1797000300 },
    status,
    { authorizationUrl: "http://localhost:3001/demo-x?state=fixture" },
  ];
  const adapter = createHttpRegistration(async (input, init) => {
    calls.push({ path: String(input), init });
    return Response.json({ success: true, data: results.shift() });
  });

  assert.deepEqual(registrationData(await adapter.status()), status);
  assert.match(
    registrationData(await adapter.challenge({ wallet: status.provedWallet })).message,
    /Do not modify\.\n$/,
  );
  assert.deepEqual(registrationData(await adapter.proof({ signature: "111" })), status);
  assert.match(
    registrationData(await adapter.startX({ expectedWallet: status.provedWallet }))
      .authorizationUrl,
    /state=fixture$/,
  );
  assert.deepEqual(
    calls.map(({ path, init }) => [path, init?.method, init?.body]),
    [
      ["/v1/season-0/registration", "GET", undefined],
      [
        "/v1/season-0/registration/challenge",
        "POST",
        JSON.stringify({ wallet: status.provedWallet }),
      ],
      ["/v1/season-0/registration/proof", "POST", '{"signature":"111"}'],
      [
        "/v1/season-0/registration/x/start",
        "POST",
        JSON.stringify({ expectedWallet: status.provedWallet }),
      ],
    ],
  );
  for (const { init } of calls) {
    assert.equal(init?.credentials, "same-origin");
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.referrerPolicy, "no-referrer");
  }
});

test("literal registration errors and v1 middleware errors never expose server diagnostics", async () => {
  const adapter = createHttpRegistration(async (input) =>
    String(input).endsWith("/x/start")
      ? Response.json(
          {
            success: false,
            error: {
              code: "oauth_in_progress",
              message: "private detail",
              retryable: true,
              details: null,
            },
          },
          { status: 409 },
        )
      : Response.json(
          {
            success: false,
            error: {
              code: "rate_limited",
              message: "private detail",
              retryable: true,
              details: { request: "private request" },
            },
          },
          { status: 429 },
        ),
  );

  const result = await adapter.startX({ expectedWallet: "11111111111111111111111111111111" });
  assert.ok(!result.success);
  assert.equal(result.error.code, "oauth_in_progress");
  assert.equal(result.error.retryable, true);
  assert.doesNotMatch(result.error.message, /private/);
  await assert.rejects(adapter.status(), {
    message: "Too many registration requests. Try again shortly.",
  });
});

test("an unavailable route or malformed response cannot become a registration result", async () => {
  const disabled = createHttpRegistration(async () =>
    Response.json(
      {
        success: false,
        error: {
          code: "not_found",
          message: "Resource not found",
          retryable: false,
          details: null,
        },
      },
      { status: 404 },
    ),
  );
  await assert.rejects(disabled.status(), { message: "Season 0 registration is unavailable." });
  const fallbackPage = createHttpRegistration(
    async () => new Response("<h1>Unavailable</h1>", { status: 404 }),
  );
  await assert.rejects(fallbackPage.status(), {
    message: "Unable to check your entry. Try again.",
  });
});
