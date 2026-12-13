import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

const app = "https://app.verticals.trade";
const path = "/v1/season-0/registration";
const token = "0123456789abcdef".repeat(4);
const clientIp = "203.0.113.7";
const cookie = "__Host-verticals-season-0=fixture";
const setCookie = `${cookie}; Path=/; Max-Age=300; Secure; HttpOnly; SameSite=Lax`;
// X returns state and code percent-encoded. These bytes must reach the API unchanged.
const callbackQuery = "?state=fixture%2Fstate%2B1&code=fixture-code_~.%2A";
const status = {
  window: "closed",
  opensAt: 1_765_000_000,
  closesAt: 1_765_700_000,
  step: "wallet_required",
  provedWallet: null,
  entryStatus: null,
  lastError: null,
};

type Received = { method?: string; url?: string; headers: IncomingHttpHeaders };
type Sent = { url: string; method?: string; headers?: Record<string, string>; page?: true };
type Answer = { status: number; headers: [string, string][]; body: string; page?: string };

// A fixture registration API on HTTPS. It echoes the private headers back so a leak shows.
async function fixtureUpstream(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "registration-handler-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = (name: string) => join(directory, name);
  execFileSync(
    "openssl",
    // prettier-ignore
    [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-subj", "/CN=registration-fixture", "-addext", "subjectAltName=IP:127.0.0.1",
      "-keyout", file("tls.key"), "-out", file("tls.pem"),
    ],
    { stdio: "ignore" },
  );
  const received: Received[] = [];
  const server = createServer(
    { cert: readFileSync(file("tls.pem")), key: readFileSync(file("tls.key")) },
    (incoming, outgoing) => {
      received.push({ method: incoming.method, url: incoming.url, headers: incoming.headers });
      // The API's private listener answers a bodyless 404 to any other bearer.
      if (incoming.headers.authorization !== `Bearer ${token}`) {
        outgoing.writeHead(404).end();
        return;
      }
      const echo = {
        "Set-Cookie": setCookie,
        "X-Echo-Authorization": incoming.headers.authorization ?? "",
        "X-VX-Client-IP": String(incoming.headers["x-vx-client-ip"] ?? ""),
      };
      if (incoming.url?.startsWith(`${path}/x/callback?`)) {
        outgoing.writeHead(303, { ...echo, Location: "/season-0" }).end();
        return;
      }
      // A misbehaving upstream also echoes the forwarded IP in an undocumented JSON field.
      if (incoming.headers.cookie === "__Host-verticals-season-0=echo") {
        outgoing
          .writeHead(500, { ...echo, "Content-Type": "application/json" })
          .end(
            JSON.stringify({ success: false, details: { ip: incoming.headers["x-vx-client-ip"] } }),
          );
        return;
      }
      outgoing
        .writeHead(200, { ...echo, "Content-Type": "application/json" })
        .end(JSON.stringify({ success: true, data: status }));
    },
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { origin: `https://127.0.0.1:${port}`, ca: file("tls.pem"), received };
}

// Runs registrationHandler in a fresh process whose ENV varlock resolves from .env.schema and
// these variables, as on Vercel. Results return over IPC, which varlock does not redact.
async function handle(variables: Record<string, string>, ca: string, requests: Sent[]) {
  const handler = new URL("./registration-handler.ts", import.meta.url).href;
  const script = `
    const { registrationHandler, registrationPageAccess } = await import(${JSON.stringify(handler)});
    const answers = [];
    for (const { url, method, headers, page } of JSON.parse(process.argv[1])) {
      if (page) {
        answers.push({ status: 0, headers: [], body: "", page: registrationPageAccess(new Headers(headers)) });
        continue;
      }
      const response = await registrationHandler(new Request(url, { method, headers }));
      answers.push({ status: response.status, headers: [...response.headers], body: await response.text() });
    }
    process.send(answers, () => process.exit(0));
  `;
  const child = spawn(
    process.execPath,
    // prettier-ignore
    [
      "--no-warnings", "--import", "varlock/auto-load", "--input-type=module",
      "--eval", script, JSON.stringify(requests),
    ],
    {
      cwd: new URL("../../..", import.meta.url),
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        NODE_EXTRA_CA_CERTS: ca,
        ...variables,
      },
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    },
  );
  const exited = once(child, "exit");
  const [answers] = (await once(child, "message")) as [Answer[]];
  await exited;
  return answers.map(({ status, headers, body, page }) => ({
    status,
    headers: new Headers(headers),
    body,
    page,
  }));
}

function visitor(suffix: string, country: string, host = "app.verticals.trade") {
  return {
    url: app + path + suffix,
    headers: {
      host,
      cookie,
      "x-vercel-ip-country": country,
      "x-real-ip": clientIp,
      "x-vx-client-ip": "198.51.100.9",
      authorization: "Bearer caller",
    },
  };
}

function assertNothingPrivate(answer: { headers: Headers; body: string }) {
  const text = [...answer.headers].map(([name, value]) => `${name}: ${value}`).join("\n");
  for (const secret of [token, clientIp, "198.51.100.9", "Bearer"]) {
    assert.ok(!text.includes(secret) && !answer.body.includes(secret), secret);
  }
  assert.equal(answer.headers.get("cache-control"), "no-store");
}

const enabled = (upstream: string) => ({
  SEASON_0_REGISTRATION_ENABLED: "true",
  SEASON_0_REGISTRATION_UPSTREAM: upstream,
  SEASON_0_REGISTRATION_TOKEN: token,
  GEO_BLOCK: "false",
});

test(
  "the route handler forwards the X callback byte-exact with the token and client IP upstream only",
  { timeout: 30_000 },
  async (t) => {
    const upstream = await fixtureUpstream(t);
    const echoing = visitor("", "US");
    echoing.headers.cookie = "__Host-verticals-season-0=echo";
    const [callback, served, echoed] = await handle(enabled(upstream.origin), upstream.ca, [
      visitor("/x/callback" + callbackQuery, "US"),
      visitor("", "US"),
      echoing,
    ]);

    assert.equal(upstream.received.length, 3);
    const [first, second] = upstream.received;
    assert.equal(first?.method, "GET");
    assert.equal(first?.url, path + "/x/callback" + callbackQuery);
    for (const request of [first, second]) {
      assert.equal(request?.headers.authorization, `Bearer ${token}`);
      assert.equal(request?.headers["x-vx-client-ip"], clientIp);
      assert.equal(request?.headers.cookie, cookie);
    }

    assert.equal(callback?.status, 303);
    assert.equal(callback?.headers.get("location"), "/season-0");
    assert.equal(callback?.headers.get("set-cookie"), setCookie);
    assert.equal(callback?.body, "");
    // GEO_BLOCK=false serves a visitor Vercel reports as US.
    assert.equal(served?.status, 200);
    assert.deepEqual(JSON.parse(served?.body ?? ""), { success: true, data: status });
    // An upstream that echoes the client IP in JSON and in a header gets the generic 502.
    assert.equal(echoed?.status, 502);
    for (const answer of [callback, served, echoed]) assertNothingPrivate(answer!);
  },
);

test(
  "GEO_BLOCK=true still blocks a visitor Vercel reports as US",
  { timeout: 30_000 },
  async (t) => {
    const upstream = await fixtureUpstream(t);
    const [us, singapore] = await handle(
      { ...enabled(upstream.origin), GEO_BLOCK: "true" },
      upstream.ca,
      [visitor("/x/callback" + callbackQuery, "US"), visitor("", "SG")],
    );
    assert.equal(us?.status, 403);
    assert.equal(singapore?.status, 200);
    assert.deepEqual(
      upstream.received.map(({ url }) => url),
      [path],
    );
    for (const answer of [us, singapore]) assertNothingPrivate(answer!);
  },
);

test(
  "the route handler answers 404 when signup is off or its upstream or token is missing",
  { timeout: 30_000 },
  async (t) => {
    const upstream = await fixtureUpstream(t);
    const configured = enabled(upstream.origin);
    for (const variables of [
      { ...configured, SEASON_0_REGISTRATION_ENABLED: "false" },
      { ...configured, SEASON_0_REGISTRATION_UPSTREAM: "" },
      { ...configured, SEASON_0_REGISTRATION_TOKEN: "" },
      { ...configured, SEASON_0_REGISTRATION_TOKEN: token.toUpperCase() },
    ]) {
      const answers = await handle(variables, upstream.ca, [
        visitor("/x/callback" + callbackQuery, "SG"),
        visitor("", "SG"),
      ]);
      for (const answer of answers) {
        assert.equal(answer.status, 404);
        assertNothingPrivate(answer);
      }
    }
    assert.equal(upstream.received.length, 0);
  },
);

const page = (sent: Sent) => ({ ...sent, page: true as const });

test(
  "host and configuration are checked before the geo block, on the routes and the page",
  { timeout: 30_000 },
  async (t) => {
    const upstream = await fixtureUpstream(t);
    const configured = { ...enabled(upstream.origin), GEO_BLOCK: "true" };
    const disabled = await handle(
      { ...configured, SEASON_0_REGISTRATION_ENABLED: "false" },
      upstream.ca,
      [visitor("/x/callback" + callbackQuery, "US"), visitor("", "US"), page(visitor("", "US"))],
    );
    assert.deepEqual(
      disabled.map(({ status, page }) => page ?? status),
      [404, 404, "not_found"],
    );
    const elsewhere = await handle(configured, upstream.ca, [
      visitor("", "US", "mvp.verticals.trade"),
      page(visitor("", "US", "mvp.verticals.trade")),
      page(visitor("", "US")),
      page(visitor("", "SG")),
    ]);
    assert.deepEqual(
      elsewhere.map(({ status, page }) => page ?? status),
      [404, "not_found", "unavailable", "open"],
    );
    for (const answer of [...disabled, ...elsewhere])
      if (!answer.page) assertNothingPrivate(answer);
    assert.equal(upstream.received.length, 0);
  },
);

test(
  "the API's 404 for a wrong but well-formed token stays the registration 404",
  { timeout: 30_000 },
  async (t) => {
    const upstream = await fixtureUpstream(t);
    const wrong = "a".repeat(64);
    const answers = await handle(
      { ...enabled(upstream.origin), SEASON_0_REGISTRATION_TOKEN: wrong },
      upstream.ca,
      [visitor("/x/callback" + callbackQuery, "SG"), visitor("", "SG")],
    );
    assert.equal(upstream.received.length, 2);
    for (const answer of answers) {
      assert.equal(answer.status, 404);
      assert.equal(JSON.parse(answer.body).error.code, "not_found");
      assert.ok(!answer.body.includes(wrong));
      assertNothingPrivate(answer);
    }
  },
);
