import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createServer, request } from "node:http";

import { campaignTradeFixture } from "./season-0-campaign-trade.fixture.mjs";

const campaign = process.argv[3] === "campaign" ? campaignTradeFixture() : undefined;
const { firefox } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const upstream = new URL(process.argv[2]);
assert.match(upstream.origin, /^http:\/\/127\.0\.0\.1:\d+$/);

const target = { hostname: upstream.hostname, port: upstream.port };
const readings = [];
const update = {
  status: "provisional",
  lastUpdateTime: 1797327000000,
  latestProcessedSlot: "9007199254740993",
  provisional: true,
  lagging: true,
};
let held = false;
let sendDelayed;
const fixtureEvents = new EventEmitter();
let delayNextA = false;
const boardPath = "/v1/season-0/leaderboard";
const ownPath = "/v1/season-0/me/standing";
const session = "__Host-verticals-season-0";
const expectedWalletHeader = "x-season-0-expected-wallet";
const walletA = "11111111111111111111111111111111";
const walletB = "SysvarRent111111111111111111111111111111111";
const sessionWallet = new Map([
  ["entrant", walletA],
  ["entrant-b", walletB],
  ["missing-snapshot", walletA],
]);
const fixture = createServer((req, res) => {
  if (campaign && req.url?.startsWith("/v1/")) {
    void campaign.serve(req, res).catch(() => res.writeHead(500).end());
    return;
  }

  const fixtureSession =
    req.url === "/__season-0-fixture/session/a"
      ? "entrant"
      : req.url === "/__season-0-fixture/session/b"
        ? "entrant-b"
        : undefined;
  if (fixtureSession && req.method === "POST") {
    if (req.headers["sec-fetch-site"] !== "same-origin") return res.writeHead(403).end();
    const rotate = () =>
      res
        .writeHead(204, {
          "Cache-Control": "no-store",
          "Set-Cookie": `${session}=${fixtureSession}; Path=/; Secure; HttpOnly; SameSite=Lax`,
        })
        .end();
    if (fixtureSession === "entrant-b") {
      fixtureEvents.emit("switch-b", rotate);
      return;
    }
    return rotate();
  }

  if (req.url === boardPath || req.url === ownPath) {
    const expectedWallet = req.headersDistinct[expectedWalletHeader] ?? [];
    readings.push({
      path: req.url,
      cookie: req.headers.cookie,
      referer: req.headers.referer,
      expectedWallet,
    });
    const snapshot = held ? { ...update, status: "held", holdReason: "mark_unavailable" } : update;
    if (req.url === boardPath) {
      return json(res, {
        ...snapshot,
        entries: held
          ? []
          : [{ displayName: "HTTP Demo", rank: 1, totalPnl: "9007199254740993000001" }],
      });
    }

    res.setHeader("Cache-Control", "no-store");
    const identity = req.headers.cookie
      ?.split("; ")
      .find((value) => value.startsWith(session + "="));
    const provedWallet = sessionWallet.get(identity?.slice(session.length + 1));
    if (!provedWallet || expectedWallet.length !== 1 || expectedWallet[0] !== provedWallet) {
      return res.writeHead(401).end();
    }
    if (identity === session + "=missing-snapshot") return res.writeHead(404).end();
    const entrantB = identity === session + "=entrant-b";
    const standing = {
      ...snapshot,
      disqualified: false,
      rank: held ? null : entrantB ? 3 : 2,
      score: held
        ? null
        : entrantB
          ? { realizedPnl: "21", unrealizedPnl: "0", totalPnl: "21" }
          : { realizedPnl: "302123456", unrealizedPnl: "-104500001", totalPnl: "197623455" },
      activity: [
        {
          signature: "private-fixture-signature",
          eventIndex: 31,
          state: held ? "pending" : "scored",
        },
      ],
    };
    if (delayNextA && identity === session + "=entrant") {
      delayNextA = false;
      sendDelayed = () => json(res, standing);
      fixtureEvents.emit("delayed-read");
      return;
    }
    return json(res, standing);
  }

  const proxy = request(
    { ...target, path: req.url, method: req.method, headers: req.headers },
    (response) => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    },
  );
  proxy.on("error", () => res.writeHead(502).end());
  req.pipe(proxy);
});

fixture.on("upgrade", (req, socket, head) => {
  const proxy = request({ ...target, path: req.url, headers: req.headers });
  proxy.on("upgrade", (response, upstreamSocket, upstreamHead) => {
    const headers = response.rawHeaders;
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        headers.map((value, index) => value + (index % 2 === 0 ? ": " : "\r\n")).join("") +
        "\r\n",
    );
    upstreamSocket.write(head);
    socket.write(upstreamHead);
    socket.pipe(upstreamSocket).pipe(socket);
    socket.on("close", () => upstreamSocket.destroy());
    upstreamSocket.on("close", () => socket.destroy());
    upstreamSocket.on("error", () => socket.destroy());
  });
  proxy.on("response", () => socket.destroy());
  proxy.on("error", () => socket.destroy());
  socket.on("error", () => proxy.destroy());
  proxy.end();
});

function json(res, payload) {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

fixture.listen(0, "127.0.0.1");
await once(fixture, "listening");
const origin = `http://127.0.0.1:${fixture.address().port}`;
let browser;
try {
  browser = await firefox.launch({ executablePath: process.env.FIREFOX_EXECUTABLE });
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.routeWebSocket("**/*", (route) => {
    if (route.url().startsWith(origin.replace("http:", "ws:") + "/")) route.connectToServer();
    else void route.close();
  });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const visit = () => page.goto(origin + "/season-0-preview?board=empty&entrant=open-positions");
  const standings = page.locator("#season-standings");
  const own = standings.getByRole("button", { name: "Read my result" });
  const walletSelection = standings.getByRole("textbox", { name: "Standings wallet address" });
  const proveRequired = standings.getByText(
    "Prove control of the selected wallet to read your standings.",
  );
  const setSession = (value) =>
    context.addCookies([
      { name: session, value, url: origin, httpOnly: true, secure: true, sameSite: "Lax" },
    ]);
  await setSession("entrant");
  assert.equal((await visit()).status(), 200);
  if (campaign) {
    await campaign.verify(page, origin);
  } else if (process.argv[3] === "default") {
    assert.equal(await page.getByRole("region", { name: "Campaign trade fixture" }).count(), 0);
    await standings.getByText("No scored trades yet.").waitFor();
    assert.equal(await own.count(), 0);
    assert.equal(await walletSelection.count(), 0);
    assert.equal(await standings.getByRole("button", { name: /Use demo session/ }).count(), 0);
    await standings.getByRole("combobox", { name: "Leaderboard preview" }).selectOption("held");
    await standings.getByRole("button", { name: "Apply Preview" }).click();
    await standings.getByText("Scores are held until standings are available.").waitFor();
    assert.equal(new URL(page.url()).pathname, "/season-0-preview");
    assert.deepEqual(readings, []);
  } else {
    await standings
      .getByText("+9007199254740993.000001", { exact: true })
      .waitFor()
      .catch(async (error) => {
        console.error(await standings.innerText(), errors);
        throw error;
      });
    await standings.getByText("Standings delayed.").waitFor();
    await standings.getByText("HTTP Demo").waitFor();
    await standings.getByText("Provisional standings").waitFor();
    assert.equal(
      await standings.locator("time").getAttribute("datetime"),
      "2026-12-15T09:30:00.000Z",
    );
    assert.ok(readings.length > 0);
    assert.ok(
      readings.every(
        ({ path, cookie, referer, expectedWallet }) =>
          path === boardPath && !cookie && !referer && expectedWallet.length === 0,
      ),
    );
    assert.doesNotMatch(await standings.innerText(), /My Result|Open positions|Pending/);

    assert.equal(await own.isDisabled(), true);
    await walletSelection.fill("0".repeat(32));
    assert.equal(await own.isDisabled(), true);
    const longestWallet = "JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFG";
    const overlongWallet = longestWallet + "1";
    await walletSelection.fill(longestWallet);
    assert.equal(await own.isEnabled(), true);
    await walletSelection.selectText();
    await page.keyboard.insertText(overlongWallet);
    assert.equal(await walletSelection.inputValue(), overlongWallet);
    assert.equal(await own.isDisabled(), true);
    assert.equal(
      readings.some(({ path }) => path === ownPath),
      false,
    );

    await walletSelection.fill(walletA);
    const initial = page.waitForResponse(
      (response) => new URL(response.url()).pathname === ownPath,
    );
    await own.click({ timeout: 3_000 });
    assert.equal((await initial).status(), 200);
    for (const value of [
      "+302.123456",
      "-104.500001",
      "+197.623455",
      "Rank 2",
      "Finalized · scored",
    ]) {
      await standings.getByText(value, { exact: true }).waitFor();
    }
    assert.ok(
      readings.some(
        ({ path, cookie, referer, expectedWallet }) =>
          path === ownPath &&
          cookie === session + "=entrant" &&
          !referer &&
          expectedWallet.length === 1 &&
          expectedWallet[0] === walletA,
      ),
    );
    assert.doesNotMatch(await standings.innerHTML(), /private-fixture-signature|Open positions/);

    await walletSelection.fill(walletB);
    assert.equal(await standings.getByRole("heading", { name: "My Result." }).count(), 0);
    const mismatch = page.waitForResponse((response) => response.url().endsWith(ownPath));
    await own.click();
    const denied = await mismatch;
    assert.equal(denied.status(), 401);
    assert.equal(await denied.text(), "");
    assert.equal(denied.headers()["cache-control"], "no-store");
    assert.deepEqual(readings.at(-1)?.expectedWallet, [walletB]);
    assert.equal(readings.at(-1)?.cookie, session + "=entrant");
    await proveRequired.waitFor();
    assert.doesNotMatch(await standings.innerText(), /197\.623455|My Activity/);
    await walletSelection.fill(walletA);

    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await standings.getByText("My Result.").waitFor({ state: "hidden" });
    await context.clearCookies();
    const unauthorized = page.waitForResponse(
      (response) => response.url().endsWith(ownPath) && response.status() === 401,
    );
    await own.click();
    await proveRequired.waitFor();
    assert.equal(await (await unauthorized).text(), "");

    await setSession("missing-snapshot");
    const missingSnapshot = page.waitForResponse(
      (response) => response.url().endsWith(ownPath) && response.status() === 404,
    );
    await own.click();
    await standings.getByText("Your result is unavailable in this snapshot.").waitFor();
    assert.equal((await missingSnapshot).headers()["cache-control"], "no-store");
    assert.equal(await (await missingSnapshot).text(), "");
    await standings.getByText("HTTP Demo").waitFor();

    held = true;
    await setSession("entrant");
    await visit();
    await standings.getByText("Scores are held until standings are available.").waitFor();
    assert.doesNotMatch(await standings.innerText(), /HTTP Demo|My Result|Pending/);
    await walletSelection.fill(walletA);
    const privateResponse = page.waitForResponse(
      (response) => response.url().endsWith(ownPath) && response.status() === 200,
    );
    await own.click();
    await standings.getByText("Your result is held until standings are available.").waitFor();
    await standings.getByRole("row", { name: "31 Pending" }).waitFor();
    assert.equal((await privateResponse).headers()["cache-control"], "no-store");
    assert.doesNotMatch(
      await standings.innerHTML(),
      /Total PnL|Rank 2|Finalized · scored|private-fixture-signature|Open positions/,
    );

    delayNextA = true;
    const [delayedRequest] = await Promise.all([
      page.waitForRequest((request) => request.url().endsWith(ownPath)),
      once(fixtureEvents, "delayed-read", { signal: AbortSignal.timeout(5_000) }),
      own.click(),
    ]);
    const cancelled = page.waitForEvent("requestfailed", (request) => request === delayedRequest);
    await standings.getByText("Loading your result…").waitFor();
    held = false;
    await Promise.all([cancelled, own.click()]);
    await standings.getByText("Rank 2", { exact: true }).waitFor();
    assert.equal(typeof sendDelayed, "function");
    sendDelayed();
    sendDelayed = undefined;
    assert.equal(await standings.getByRole("row", { name: "31 Pending" }).count(), 0);

    await setSession("entrant");
    await visit();
    await walletSelection.fill(walletA);
    await own.click();
    await standings.getByText("Rank 2", { exact: true }).waitFor();
    const switchToB = standings.getByRole("button", { name: "Use demo session B" });
    const switchToA = standings.getByRole("button", { name: "Use demo session A" });

    await switchToB.waitFor({ timeout: 3_000 });
    const nextSwitch = () =>
      once(fixtureEvents, "switch-b", { signal: AbortSignal.timeout(5_000) });
    const [[finishFirstSwitch]] = await Promise.all([nextSwitch(), switchToB.click()]);
    assert.equal(await own.isDisabled(), true);
    assert.doesNotMatch(await standings.innerText(), /My Result|Rank 2|197\.623455/);
    finishFirstSwitch();
    await walletSelection.fill(walletB);
    await own.click();
    await standings.getByText("Rank 3", { exact: true }).waitFor();

    await switchToA.click();
    await walletSelection.fill(walletA);
    delayNextA = true;
    const nextRead = page.waitForRequest((req) => req.url().endsWith(ownPath));
    const [staleRequest] = await Promise.all([
      nextRead,
      once(fixtureEvents, "delayed-read", { signal: AbortSignal.timeout(5_000) }),
      own.click(),
    ]);
    const discarded = page.waitForEvent("requestfailed", (req) => req === staleRequest);
    await standings.getByText("Loading your result…").waitFor();

    assert.equal(await page.evaluate(() => document.hasFocus()), true);
    await Promise.all([discarded, walletSelection.fill(walletB)]);
    assert.equal(await standings.getByText("Loading your result…").count(), 0);
    const [[finishSecondSwitch]] = await Promise.all([nextSwitch(), switchToB.click()]);
    assert.equal(await page.evaluate(() => document.hasFocus()), true);
    assert.equal(await own.isDisabled(), true);
    assert.doesNotMatch(await standings.innerText(), /Loading your result|My Result/);
    const switched = page.waitForResponse((response) => response.url().endsWith("/session/b"));
    finishSecondSwitch();
    assert.equal((await switched).status(), 204);
    await own.and(page.locator("button:enabled")).waitFor();
    const selected = (await context.cookies()).find((cookie) => cookie.name === session);
    assert.equal(selected?.value, "entrant-b");
    assert.equal(selected?.httpOnly, true);
    assert.equal(typeof sendDelayed, "function");
    sendDelayed();
    sendDelayed = undefined;
    assert.equal(await standings.getByRole("heading", { name: "My Result." }).count(), 0);
    await own.click();
    await standings.getByText("Rank 3", { exact: true }).waitFor();
    assert.equal(await standings.getByText("Rank 2", { exact: true }).count(), 0);
    assert.doesNotMatch(await standings.innerText(), /197\.623455/);
  }
  for (const reading of readings) {
    if (reading.path === boardPath) {
      assert.equal(reading.cookie, undefined);
      assert.deepEqual(reading.expectedWallet, []);
    } else {
      assert.equal(reading.expectedWallet.length, 1);
    }
  }
  assert.deepEqual(errors, []);
  console.log(`Season 0 browser check passed (${process.argv[3] ?? "HTTP"})`);
} finally {
  sendDelayed?.();
  await browser?.close();
  fixture.closeAllConnections();
  await new Promise((resolve) => fixture.close(resolve));
}
