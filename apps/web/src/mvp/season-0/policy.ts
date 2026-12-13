export { formatSeasonTime } from "./season-time.ts";

// Campaign inputs from the private spec. Exact timestamps are only for the fixture.
// The approved Season 0 times (7 Dec 2026, VER-74 to VER-76), each at 12:00 SGT. Milliseconds.
export const seasonWindow = {
  entryCloses: Date.parse("2026-12-13T12:00:00+08:00"),
  tradingOpens: Date.parse("2026-12-14T12:00:00+08:00"),
  tradingEnds: Date.parse("2027-01-01T12:00:00+08:00"),
};

export const seasonPolicy = {
  host: "app.verticals.trade",
  testUsd: 10_000,
  markets: ["Alphabet", "SpaceX", "NVIDIA", "Tesla"],
  prizeUsdc: 2_000,
  prizeShares: [40, 25, 15, 12, 8],
  schedule: {
    opensAt: Date.parse("2026-12-04T00:00:00+08:00") / 1_000,
    closesAt: Date.parse("2026-12-14T12:00:00+08:00") / 1_000,
    tradingOpensAt: Date.parse("2026-12-14T20:00:00+08:00") / 1_000,
    cutoffAt: Date.parse("2027-01-01T20:00:00+08:00") / 1_000,
  },
};
