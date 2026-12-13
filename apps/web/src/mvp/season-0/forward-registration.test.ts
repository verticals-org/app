import assert from "node:assert/strict";
import { test } from "node:test";

import { forwardRegistration, registrationUpstream } from "./forward-registration.ts";

const app = "https://app.verticals.trade";
const path = "/v1/season-0/registration";
const token = "0123456789abcdef".repeat(4);
const upstream = { url: new URL("https://registration.example"), token };
const bearer = `Bearer ${token}`;
const cookie = "__Host-verticals-season-0=fixture";
const setCookie = `${cookie}; Path=/; Max-Age=300; Secure; HttpOnly; SameSite=Lax`;

const clientIp = "203.0.113.7";
const status = {
  window: "open",
  opensAt: 1_765_000_000,
  closesAt: 1_765_700_000,
  step: "wallet_required",
  provedWallet: null,
  entryStatus: null,
  lastError: null,
};

function request(suffix = "", init?: RequestInit) {
  const headers = new Headers(init?.headers);
  headers.set("host", "app.verticals.trade");
  return new Request(app + path + suffix, { ...init, headers });
}

function assertPrivate(response: Response) {
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
}

test("registration requires opt-in, a dedicated HTTPS origin and the API token", async () => {
  const origin = upstream.url.origin;
  assert.equal(registrationUpstream(false, origin, token), undefined);
  for (const value of [
    undefined,
    "http://registration.example",
    "https://user@registration.example",
    "https://registration.example/path",
    "https://registration.example?alias=other",
    "https://registration.example/#",
    app,
  ]) {
    assert.equal(registrationUpstream(true, value, token), undefined);
  }
  // The registration API accepts exactly 64 lowercase hex characters.
  for (const value of [
    undefined,
    "",
    token.toUpperCase(),
    token.slice(1),
    `${token}\n`,
    `${token}0`,
  ]) {
    assert.equal(registrationUpstream(true, origin, value), undefined);
  }
  assert.deepEqual(registrationUpstream(true, origin, token), upstream);
  const response = await forwardRegistration(request(), undefined, false, async () => {
    assert.fail("Disabled registration reached upstream");
  });
  assert.equal(response.status, 404);
  assertPrivate(response);
});

test("callback forwards its original query and registration cookie, then returns a clean 303", async () => {
  const query = "?code=fixture%2Bcode&state=fixture%2fstate";
  const response = await forwardRegistration(
    request("/x/callback" + query + "&error_description=ignored%20metadata", {
      headers: {
        Cookie: `other=private; ${cookie}`,
        Authorization: "fixture",
        Referer: "https://example.test",
        Origin: "https://example.test",
      },
    }),
    upstream,
    false,
    async (url, options) => {
      assert.equal(url.href, upstream.url.origin + path + "/x/callback");
      assert.equal(options.path, path + "/x/callback" + query);
      assert.deepEqual(options.headers, { Authorization: bearer, Cookie: cookie });
      return new Response(null, {
        status: 303,
        headers: [
          ["Location", app + "/season-0"],
          ["Set-Cookie", setCookie],
          ["Set-Cookie", "other=upstream; Path=/"],
          ["X-Upstream-Only", "private"],
        ],
      });
    },
  );
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/season-0");
  assert.deepEqual(response.headers.getSetCookie(), [setCookie]);
  assert.equal(response.headers.get("x-upstream-only"), null);
  assert.equal(await response.text(), "");
  assertPrivate(response);
});

test("the API token and the client IP Vercel reports go upstream only", async () => {
  const cases = [
    // Vercel overwrites x-real-ip, so a caller's own X-VX-Client-IP is never trusted.
    [{ "x-real-ip": clientIp, "X-VX-Client-IP": "198.51.100.9" }, clientIp],
    [{ "x-real-ip": "2001:db8::7" }, "2001:db8::7"],
    [{ "x-real-ip": "not-an-ip" }, undefined],
    [{}, undefined],
  ] as const;
  for (const [headers, forwarded] of cases) {
    const response = await forwardRegistration(
      request("", { headers: { ...headers, Authorization: "Bearer caller", Cookie: cookie } }),
      upstream,
      false,
      async (_url, options) => {
        assert.deepEqual(options.headers, {
          Authorization: bearer,
          Cookie: cookie,
          ...(forwarded && { "X-VX-Client-IP": forwarded }),
        });
        // An upstream that echoes the private headers must not leak them to the caller.
        return Response.json(
          { success: true, data: status },
          {
            headers: [
              ["Authorization", bearer],
              ["X-VX-Client-IP", clientIp],
              ["Location", `/season-0?token=${token}`],
              ["Set-Cookie", setCookie],
            ],
          },
        );
      },
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true, data: status });
    for (const [name, value] of response.headers) {
      assert.doesNotMatch(
        `${name}: ${value}`,
        new RegExp(`${token}|${clientIp}|^authorization|^x-vx-`, "i"),
      );
    }
    assertPrivate(response);
  }
});

test("the route map, geo gate and exact Origin apply before any outbound request", async () => {
  const cases = [
    [request(), true, 403],
    [request("/x/callback?state=fixture", { method: "HEAD" }), false, 405],
    [request("/x/callback?state=fixture", { method: "OPTIONS" }), false, 405],
    [request("/funding", { method: "POST" }), false, 404],
    [request("/x/c%61llback"), false, 404],
    [request("/x/start"), false, 405],
    [request("?state=fixture"), false, 400],
    [
      request("/proof", { method: "POST", headers: { Origin: "https://example.test" } }),
      false,
      403,
    ],
    [new Request(app + path, { headers: { host: "preview.example" } }), false, 404],
  ] as const;
  for (const [input, geoBlocked, status] of cases) {
    let called = false;
    const response = await forwardRegistration(input, upstream, geoBlocked, async () => {
      called = true;
      return Response.json({});
    });
    assert.equal(called, false);
    assert.equal(response.status, status);
    assertPrivate(response);
  }
});

function start(body: string) {
  return request("/x/start", {
    method: "POST",
    headers: { Origin: app, "Content-Type": "application/json", Cookie: cookie },
    body,
  });
}

test("X start only forwards a canonical expected wallet and an approved authorization URL", async () => {
  for (const body of [
    "",
    "{}",
    '["11111111111111111111111111111111"]',
    '{"expectedWallet":"wrong"}',
  ]) {
    let called = false;
    const response = await forwardRegistration(start(body), upstream, false, async () => {
      called = true;
      return Response.json({});
    });
    assert.equal(called, false);
    assert.equal(response.status, 400);
    assertPrivate(response);
  }

  const body = '{"expectedWallet":"11111111111111111111111111111111"}';
  const authorizationUrl = "https://x.com/i/oauth2/authorize?state=fixture";
  for (const destination of [
    authorizationUrl,
    "https://name@x.com/i/oauth2/authorize",
    "https://x.com/other",
    "https://x.com.evil.test/i/oauth2/authorize",
    "http://x.com/i/oauth2/authorize",
  ]) {
    const response = await forwardRegistration(start(body), upstream, false, async (url, init) => {
      assert.equal(url.href, upstream.url.origin + path + "/x/start");
      assert.equal(init.method, "POST");
      assert.equal(init.headers.Origin, app);
      assert.equal(init.headers.Cookie, cookie);
      assert.equal(init.body, body);
      return Response.json({ success: true, data: { authorizationUrl: destination } });
    });
    if (destination === authorizationUrl) {
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { success: true, data: { authorizationUrl } });
    } else {
      assert.equal(response.status, 502);
      assert.equal(response.headers.get("location"), null);
      assert.doesNotMatch(await response.text(), /oauth2/);
    }
    assertPrivate(response);
  }
});

test("unexpected redirects and transport errors hide the callback query", async () => {
  for (const send of [
    async () => Response.redirect("https://example.test/season-0?code=fixture", 303),
    async () =>
      new Response(null, { status: 303, headers: { Location: "/season-0?state=fixture" } }),
    async () => {
      throw new Error("Transport failed for callback?state=fixture");
    },
  ]) {
    const response = await forwardRegistration(
      request("/x/callback?state=fixture&code=fixture"),
      upstream,
      false,
      send,
    );
    assert.equal(response.status, 502);
    assert.equal(response.headers.get("location"), null);
    assert.doesNotMatch(await response.text(), /fixture/);
    assertPrivate(response);
  }
});

test("malformed, ambiguous and oversized callback queries stay private and never reach upstream", async () => {
  for (const query of [
    "",
    "state=fixture",
    "code=fixture",
    "state=&code=fixture",
    "state=fixture&state=other&code=fixture",
    "state=fixture&code=fixture&code=other",
    "state=fixture&code=fixture&error=access_denied",
    "state=fixture&error=access_denied&error=other",
    "state=fixture&code=fixture&redirect_uri=unexpected",
    "state=fixture&code=%ZZ",
    "state=fixture&code=%FF",
    "state=fixture&code=%0A",
    "state=fixture&code=fixture&error_description=" + "a".repeat(4096),
  ]) {
    let sent = false;
    const response = await forwardRegistration(
      request("/x/callback?" + query),
      upstream,
      false,
      async () => {
        sent = true;
        return new Response(null, { status: 303, headers: { Location: "/season-0" } });
      },
    );
    assert.equal(sent, false);
    assert.equal(response.status, 400);
    assert.equal(response.headers.has("location"), false);
    assert.doesNotMatch(await response.text(), /fixture/);
    assertPrivate(response);
  }
});

test("provider cancellation forwards only the encoded state and error", async () => {
  const response = await forwardRegistration(
    request("/x/callback?state=fixture%2fstate&error=access_denied&error_uri=ignored"),
    upstream,
    false,
    async (_url, options) => {
      assert.equal(options.path, path + "/x/callback?state=fixture%2fstate&error=access_denied");
      return new Response(null, { status: 303, headers: { Location: "/season-0" } });
    },
  );
  assert.equal(response.status, 303);
  assertPrivate(response);
});

function post(route: string, body: string) {
  return request(route, {
    method: "POST",
    headers: { Origin: app, "Content-Type": "application/json", "x-real-ip": clientIp },
    body,
  });
}

test("documented responses are rebuilt with only their documented fields", async () => {
  const challenge = { message: "Sign in to Season 0", expiresAt: 1_765_000_300 };
  const closed = {
    code: "registration_closed",
    message: "Registration is closed.",
    retryable: false,
    details: null,
  };
  for (const [input, status_, payload, expected] of [
    [
      request("", { headers: { "x-real-ip": clientIp } }),
      200,
      { success: true, data: { ...status, debug: "upstream" }, trace: "upstream" },
      { success: true, data: status },
    ],
    [
      post("/challenge", '{"wallet":"11111111111111111111111111111111"}'),
      200,
      { success: true, data: { ...challenge, nonce: "upstream" } },
      { success: true, data: challenge },
    ],
    [
      post("/proof", '{"signature":"fixture"}'),
      200,
      { success: true, data: { ...status, step: "x_required", provedWallet: "1".repeat(32) } },
      { success: true, data: { ...status, step: "x_required", provedWallet: "1".repeat(32) } },
    ],
    [
      post("/x/start", '{"expectedWallet":"11111111111111111111111111111111"}'),
      409,
      { success: false, error: { ...closed, trace: "upstream" }, request: "upstream" },
      { success: false, error: closed },
    ],
  ] as const) {
    const response = await forwardRegistration(input, upstream, false, async () =>
      Response.json(payload, { status: status_, headers: { "Set-Cookie": setCookie } }),
    );
    assert.equal(response.status, status_);
    assert.deepEqual(await response.json(), expected);
    assert.deepEqual(response.headers.getSetCookie(), [setCookie]);
    assertPrivate(response);
  }
});

test("unexpected payloads and any echo of the client IP or token become the generic 502", async () => {
  const closed = {
    code: "registration_closed",
    message: "Closed.",
    retryable: false,
    details: null,
  };
  for (const [payload, status_, cookie] of [
    // The upstream echoes the forwarded client IP in an undocumented field.
    [{ success: false, details: { ip: clientIp } }, 500, setCookie],
    [{ success: true, data: { ...status, provedWallet: clientIp } }, 200, setCookie],
    [{ success: false, error: { ...closed, message: `Closed for ${clientIp}` } }, 409, setCookie],
    [{ success: false, error: { ...closed, message: `Bearer ${token}` } }, 409, setCookie],
    [
      { success: true, data: status },
      200,
      `__Host-verticals-season-0=${token}; Path=/; Secure; HttpOnly; SameSite=Lax`,
    ],
    [{ success: true, data: { ...status, window: "paused" } }, 200, setCookie],
    [{ success: false, error: { ...closed, code: "internal_error" } }, 500, setCookie],
    [{ success: true, data: status }, 409, setCookie],
    [{ success: false, error: closed }, 200, setCookie],
  ] as const) {
    const response = await forwardRegistration(
      request("", { headers: { "x-real-ip": clientIp } }),
      upstream,
      false,
      async () => Response.json(payload, { status: status_, headers: { "Set-Cookie": cookie } }),
    );
    assert.equal(response.status, 502, JSON.stringify(payload));
    assert.deepEqual(response.headers.getSetCookie(), []);
    const text = await response.text();
    assert.ok(!text.includes(clientIp) && !text.includes(token));
    assertPrivate(response);
  }
});

test("only a successful canonical GET status answers the main app origin, without credentials", async () => {
  const mvp = "https://mvp.verticals.trade";
  const allowed = await forwardRegistration(
    request("", { headers: { Origin: mvp } }),
    upstream,
    false,
    async () => Response.json({ success: true, data: status }),
  );
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get("access-control-allow-origin"), mvp);
  assert.equal(allowed.headers.get("access-control-allow-credentials"), null);
  assert.match(allowed.headers.get("vary") ?? "", /origin/i);

  const closed = {
    code: "registration_closed",
    message: "Closed.",
    retryable: false,
    details: null,
  };
  for (const [input, answer] of [
    [request("", { headers: { Origin: "https://evil.example" } }), { success: true, data: status }],
    [request("", { headers: { Origin: `${mvp}.evil.example` } }), { success: true, data: status }],
    [request("", { headers: { Origin: mvp } }), { success: false, error: closed }],
    [request("/x/callback?state=a&code=b", { headers: { Origin: mvp } }), null],
    [
      post("/challenge", '{"wallet":"11111111111111111111111111111111"}'),
      { success: true, data: { message: "m", expiresAt: 1 } },
    ],
  ] as const) {
    if (input.url.endsWith("/challenge")) input.headers.set("Origin", mvp);
    const response = await forwardRegistration(input, upstream, false, async () =>
      answer
        ? Response.json(answer, { status: answer.success ? 200 : 409 })
        : new Response(null, { status: 303, headers: { Location: "/season-0" } }),
    );
    assert.equal(response.headers.get("access-control-allow-origin"), null, input.url);
  }
});
