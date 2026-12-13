import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

registerHooks({
  load(url, context, next) {
    if (!url.startsWith(new URL("./", import.meta.url).href) || !url.endsWith(".tsx")) {
      return next(url, context);
    }
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});

const { Leaderboard, OwnStanding } = await import("./standings.tsx");

const response = {
  status: "provisional" as const,
  lagging: false,
  provisional: true,
  lastUpdateTime: Date.parse("2026-12-15T09:30:00Z"),
  latestProcessedSlot: "9007199254740993",
  entries: [
    {
      displayName: "Demo Trader",
      rank: 7,
      totalPnl: "9007199254740993000001",
      wallet: "private-wallet",
      xHandle: "private-x",
      trades: ["private-trade"],
    },
  ],
};

test("public standings render exact server values without entrant identity or activity fields", () => {
  const html = renderToStaticMarkup(createElement(Leaderboard, { response }));
  for (const value of [
    "Demo Trader",
    ">7<",
    "+9007199254740993.000001",
    "Provisional",
    "2026-12-15T09:30:00.000Z",
    "9007199254740993",
  ]) {
    assert.ok(html.includes(value), value);
  }
  assert.doesNotMatch(html, /private-wallet|private-x|private-trade/);
});

test("lagging provisional standings show scores and a non-lagging hold withholds them", () => {
  const lagged = renderToStaticMarkup(
    createElement(Leaderboard, { response: { ...response, lagging: true } }),
  );
  const held = renderToStaticMarkup(
    createElement(Leaderboard, {
      response: { ...response, status: "held", holdReason: "mark_unavailable", entries: [] },
    }),
  );
  assert.match(lagged, /Standings delayed/);
  assert.match(lagged, /Demo Trader/);
  assert.match(held, /Scores are held/);
  assert.match(held, /Processed slot 9007199254740993/);
  assert.doesNotMatch(held, /Standings delayed|Demo Trader|<table/);
});

test("loading and empty responses have distinct messages and no score table", () => {
  const loading = renderToStaticMarkup(createElement(Leaderboard, {}));
  const empty = renderToStaticMarkup(
    createElement(Leaderboard, { response: { ...response, entries: [] } }),
  );
  assert.match(loading, /Loading standings/);
  assert.match(empty, /No scored trades yet/);
  assert.doesNotMatch(loading + empty, /<table/);
});

const standing = {
  status: "provisional" as const,
  provisional: true,
  lagging: false,
  lastUpdateTime: response.lastUpdateTime,
  latestProcessedSlot: response.latestProcessedSlot,
  disqualified: false,
  rank: 7,
  score: { realizedPnl: "302123456", unrealizedPnl: "-104500001", totalPnl: "197623455" },
  activity: [
    { signature: "private-signature", eventIndex: 0, state: "pending" },
    { signature: "private-signature", eventIndex: 1, state: "scored" },
  ] as const,
};

test("own standings display returned base units and distinct events from one transaction", () => {
  const html = renderToStaticMarkup(createElement(OwnStanding, { standing, positions: "open" }));
  for (const value of [
    "Open positions",
    "+302.123456",
    "-104.500001",
    "+197.623455",
    "Rank 7",
    "Pending",
    "Finalized · scored",
    ">0<",
    ">1<",
  ])
    assert.ok(html.includes(value), value);
  assert.doesNotMatch(html, /private-signature/);
});

test("base-unit formatting handles zero, negative sub-units and supplied totals", () => {
  const html = renderToStaticMarkup(
    createElement(OwnStanding, {
      standing: {
        ...standing,
        rank: null,
        score: { realizedPnl: "0", unrealizedPnl: "-1", totalPnl: "156862" },
      },
    }),
  );
  for (const value of [">0.000000<", "-0.000001", "+0.156862"])
    assert.ok(html.includes(value), value);
  assert.doesNotMatch(html, /Rank |Rank null/);
});

test("held private responses preserve known pending events without rank or score", () => {
  const html = renderToStaticMarkup(
    createElement(OwnStanding, {
      standing: {
        ...standing,
        status: "held",
        holdReason: "mark_unavailable",
        rank: null,
        score: null,
        activity: [standing.activity[0]],
      },
    }),
  );
  assert.match(html, /Your result is held/);
  assert.match(html, /Pending/);
  assert.doesNotMatch(html, /Realized PnL|Rank |Finalized · scored/);
});

test("disqualified entrants have no rank or score", () => {
  const html = renderToStaticMarkup(
    createElement(OwnStanding, {
      standing: { ...standing, disqualified: true, rank: null, score: null, activity: [] },
    }),
  );
  assert.match(html, /disqualified/);
  assert.doesNotMatch(html, /Realized PnL|Rank /);
});

const { StandingsPreview } = await import("./standings-preview.tsx");

test("the spectator preview excludes own data until a demo entrant is selected", () => {
  const publicHtml = renderToStaticMarkup(createElement(StandingsPreview, {}));
  assert.match(publicHtml, /Leaderboard/);
  assert.doesNotMatch(publicHtml, /My Result|302\.123456|104\.500001|fixture-fill/);
  const ownHtml = renderToStaticMarkup(
    createElement(StandingsPreview, { entrant: "open-positions" }),
  );
  assert.match(ownHtml, /My Result/);
  assert.match(ownHtml, /197\.623455/);
  assert.doesNotMatch(ownHtml, /fixture-fill/);
});

test("the eligibility and changed-cutoff preview explain the mocked round", () => {
  const html = renderToStaticMarkup(createElement(StandingsPreview, { board: "cutoff-changed" }));
  for (const value of [
    "Alphabet",
    "SpaceX",
    "NVIDIA",
    "Tesla",
    "Manual buys and sells",
    "Staking and liquidity provision",
    "Cutoff changed",
    "VER-76",
  ])
    assert.ok(html.includes(value), value);
});

test("pause notice leaves provisional fixture scores visible", () => {
  const html = renderToStaticMarkup(
    createElement(StandingsPreview, { board: "paused", entrant: "open-positions" }),
  );
  assert.match(html, /Round paused/);
  assert.match(html, /197\.623455/);
  assert.doesNotMatch(html, /Scores are held|Your result is held/);
});

test("held fixture scores leave pending activity visible", () => {
  const html = renderToStaticMarkup(
    createElement(StandingsPreview, { board: "held", entrant: "open-positions" }),
  );
  assert.match(html, /Your result is held/);
  assert.match(html, /Pending/);
  assert.doesNotMatch(html, /197\.623455|Rank 2|Finalized · scored/);
});

test("own preview distinguishes missing entry, closed registration and closed positions", () => {
  for (const [entrant, message] of [
    ["not-registered", "No registered entry"],
    ["registration-closed", "Registration closed"],
    ["closed-positions", "No open positions"],
  ]) {
    const html = renderToStaticMarkup(createElement(StandingsPreview, { entrant }));
    assert.ok(html.includes(message), message);
    if (entrant !== "closed-positions") assert.doesNotMatch(html, /Realized PnL|Rank 2/);
  }
});
