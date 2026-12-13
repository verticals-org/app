import type { LeaderboardResponse, OwnStandingResponse } from "./standings.tsx";

export const boardScenarios = {
  ready: "Provisional standings",
  empty: "No scored trades",
  loading: "Loading",
  delayed: "Indexer delay",
  held: "Scores held",
  paused: "Round paused",
  "cutoff-changed": "Changed cutoff",
};

export const entrantScenarios = {
  spectator: "Spectator",
  "open-positions": "Open positions with a loss",
  "closed-positions": "Closed positions",
  "not-registered": "No registration",
  "registration-closed": "Registration closed",
};

const snapshot = {
  provisional: true,
  lastUpdateTime: Date.parse("2026-12-15T09:30:00Z"),
  latestProcessedSlot: "529830120",
};

const provisionalBoard = [
  { displayName: "Glasswing", rank: 1, totalPnl: "532104200" },
  { displayName: "Tern", rank: 2, totalPnl: "197623455" },
  { displayName: "Blue Finch", rank: 3, totalPnl: "-42018004" },
];

const pendingEvent = { signature: "fixture-fill-beta", eventIndex: 0, state: "pending" } as const;
const scoredEvents = [
  { signature: "fixture-fill-alpha", eventIndex: 0, state: "scored" },
  { signature: "fixture-fill-alpha", eventIndex: 1, state: "scored" },
] as const;

function fixtureSnapshot(scenario: string) {
  if (scenario === "held") {
    return { ...snapshot, status: "held", holdReason: "mark_unavailable", lagging: false } as const;
  }
  return { ...snapshot, status: "provisional", lagging: scenario === "delayed" } as const;
}

// Server preview stand-in for GET /v1/season-0/leaderboard. Loading precedes the response.
export function readFixtureLeaderboard(scenario: string): LeaderboardResponse | undefined {
  if (scenario === "loading") return undefined;
  const update = fixtureSnapshot(scenario);
  return {
    ...update,
    entries: scenario === "empty" || update.status === "held" ? [] : provisionalBoard,
  };
}

// Server preview stand-in for GET /v1/season-0/me/standing. Registration and loading
// labels are preview states outside the successful response.
export function readFixtureOwnStanding(
  entrant: string,
  scenario: string,
): OwnStandingResponse | "not-registered" | "registration-closed" | "unavailable" | undefined {
  if (entrant === "not-registered" || entrant === "registration-closed") return entrant;
  if (entrant !== "open-positions" && entrant !== "closed-positions") return undefined;
  if (scenario === "loading" || scenario === "empty") return "unavailable";

  const update = fixtureSnapshot(scenario);
  if (update.status === "held") {
    return { ...update, disqualified: false, rank: null, score: null, activity: [pendingEvent] };
  }

  const open = entrant === "open-positions";
  return {
    ...update,
    disqualified: false,
    rank: 2,
    score: {
      realizedPnl: open ? "302123456" : "197623455",
      unrealizedPnl: open ? "-104500001" : "0",
      totalPnl: "197623455",
    },
    activity: open ? [...scoredEvents, pendingEvent] : scoredEvents,
  };
}
