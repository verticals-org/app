import { formatSeasonTime, seasonPolicy } from "./policy.ts";
import {
  boardScenarios,
  entrantScenarios,
  readFixtureLeaderboard,
  readFixtureOwnStanding,
} from "./standings-fixture.ts";
import { HttpStandingsPreview } from "./standings-http-preview.tsx";
import { Leaderboard, OwnStanding } from "./standings.tsx";

function FixtureStandings({
  board = "ready",
  entrant = "spectator",
  closed = false,
}: {
  board?: string;
  entrant?: string;
  closed?: boolean;
}) {
  const response = readFixtureLeaderboard(board);
  const standing = readFixtureOwnStanding(entrant, board);
  const positions =
    entrant === "open-positions" ? "open" : entrant === "closed-positions" ? "closed" : undefined;
  const cutoff = seasonPolicy.schedule.cutoffAt;

  return (
    <>
      <form
        className="season-preview-controls"
        action="/season-0-preview#season-standings"
        method="get"
      >
        {closed && <input type="hidden" name="preview" value="closed" />}
        <label className="season-wallet">
          Leaderboard preview
          <select
            name="board"
            defaultValue={Object.hasOwn(boardScenarios, board) ? board : "ready"}
          >
            {Object.entries(boardScenarios).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="season-wallet">
          Entrant preview
          <select
            name="entrant"
            defaultValue={Object.hasOwn(entrantScenarios, entrant) ? entrant : "spectator"}
          >
            {Object.entries(entrantScenarios).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button className="vt-btn vx-outline" type="submit">
          Apply Preview
        </button>
      </form>
      {board === "paused" && (
        <p className="season-feedback" role="status">
          Round paused.
        </p>
      )}
      {board === "cutoff-changed" && (
        <p className="season-feedback" role="status">
          Cutoff changed. The illustrative cutoff is{" "}
          <time dateTime={new Date(cutoff * 1_000).toISOString()}>
            {formatSeasonTime(cutoff, "UTC")}
          </time>
          .
        </p>
      )}
      <div className="season-standings-grid">
        <Leaderboard response={response} />
        {standing && <OwnStanding standing={standing} positions={positions} />}
      </div>
    </>
  );
}

export function StandingsPreview({
  http = false,
  ...fixtures
}: {
  http?: boolean;
  board?: string;
  entrant?: string;
  closed?: boolean;
}) {
  return (
    <section
      className="season-standings"
      id="season-standings"
      aria-labelledby="season-standings-title"
    >
      <h2 id="season-standings-title">Season Standings.</h2>
      <p className="season-muted">Illustrative standings from a local fixture.</p>
      {http ? <HttpStandingsPreview /> : <FixtureStandings {...fixtures} />}
      <section className="season-eligibility" aria-labelledby="season-eligibility-title">
        <h2 id="season-eligibility-title">What Counts.</h2>
        <ul className="season-markets" aria-label="Eligible receipt markets">
          {seasonPolicy.markets.map((market) => (
            <li key={market}>{market}</li>
          ))}
        </ul>
        <dl>
          <div>
            <dt>Counts</dt>
            <dd>
              Manual buys and sells in these receipt markets, once finalized during the round.
            </dd>
          </div>
          <div>
            <dt>Outside scoring</dt>
            <dd>Staking and liquidity provision, other markets and trades outside the round.</dd>
          </div>
        </dl>
        <p className="season-muted">
          Cutoff valuation for open positions is pending the approved mark policy (VER-76).
        </p>
      </section>
    </section>
  );
}
