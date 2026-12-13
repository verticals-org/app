import { seasonPolicy } from "./policy.ts";

type Snapshot = {
  status: "provisional" | "held";
  holdReason?: "history_incomplete" | "mark_unavailable" | "replay_failed";
  provisional: boolean;
  lagging: boolean;
  lastUpdateTime: number;
  latestProcessedSlot: string;
};

export type LeaderboardResponse = Snapshot & {
  entries: readonly { displayName: string; rank: number; totalPnl: string }[];
};

function formatTestUsd(baseUnits: string) {
  const negative = baseUnits.startsWith("-");
  const digits = (negative ? baseUnits.slice(1) : baseUnits).padStart(7, "0");
  const sign = negative ? "-" : baseUnits === "0" ? "" : "+";
  return `${sign}${digits.slice(0, -6)}.${digits.slice(-6)}`;
}

export function Leaderboard({
  response,
  title = "Leaderboard.",
  sample,
}: {
  response?: LeaderboardResponse | "unavailable";
  title?: string;
  /** Shown, labelled Sample, while there is no response to read. */
  sample?: { entries: LeaderboardResponse["entries"]; note: string };
}) {
  if (response === "unavailable") {
    return (
      <section className="season-board" aria-labelledby="season-board-title">
        <h2 id="season-board-title">{title}</h2>
        <p className="season-feedback" role="status">
          Standings are unavailable.
        </p>
      </section>
    );
  }
  const shownSample = response ? undefined : sample;
  return (
    <section className="season-board" aria-labelledby="season-board-title">
      <div className="season-board-head">
        <h2 id="season-board-title">{title}</h2>
        {response?.provisional && <span className="season-pill">Provisional standings</span>}
        {shownSample && <span className="season-pill">Sample</span>}
      </div>
      {response?.lagging && (
        <p className="season-feedback" role="status">
          Standings delayed.
        </p>
      )}
      {shownSample ? (
        <>
          <LeaderboardTable entries={shownSample.entries} />
          <p className="season-note">{shownSample.note}</p>
        </>
      ) : response?.status === "provisional" ? (
        response.entries.length ? (
          <LeaderboardTable entries={response.entries} />
        ) : (
          <p className="season-feedback" role="status">
            No scored trades yet.
          </p>
        )
      ) : (
        <p className="season-feedback" role="status">
          {!response ? "Loading standings…" : "Scores are held until standings are available."}
        </p>
      )}
      {response && <SnapshotDetails snapshot={response} />}
    </section>
  );
}

// Signed Test USD gets the canvas colours: green up, red down.
const sign = (baseUnits: string) =>
  baseUnits.startsWith("-") ? "down" : baseUnits === "0" ? undefined : "up";

function LeaderboardTable({ entries }: { entries: LeaderboardResponse["entries"] }) {
  const places = seasonPolicy.prizeShares.length;
  return (
    <table className="season-table season-ranks">
      <thead>
        <tr>
          <th scope="col">Rank</th>
          <th scope="col">Trader</th>
          <th scope="col">Total PnL · Test USD</th>
        </tr>
      </thead>
      <tbody>
        {entries.map(({ displayName, rank, totalPnl }, index) => (
          <tr key={index}>
            <td>
              <span className="season-rank" data-prize={rank <= places || undefined}>
                {rank}
              </span>
            </td>
            <th scope="row">
              <span className="season-avatar" aria-hidden="true">
                {displayName.replace(/^@/, "").charAt(0).toUpperCase()}
              </span>
              {displayName}
            </th>
            <td data-sign={sign(totalPnl)}>{formatTestUsd(totalPnl)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SnapshotDetails({ snapshot }: { snapshot: Snapshot }) {
  const { lastUpdateTime, latestProcessedSlot } = snapshot;
  return (
    <p className="season-snapshot season-muted">
      <span>
        Updated{" "}
        <time dateTime={new Date(lastUpdateTime).toISOString()}>
          {new Intl.DateTimeFormat("en-GB", {
            dateStyle: "medium",
            timeStyle: "medium",
            timeZone: "UTC",
          }).format(lastUpdateTime)}{" "}
          UTC
        </time>
      </span>
      <span>Processed slot {latestProcessedSlot}</span>
    </p>
  );
}

export type OwnStandingResponse = Snapshot & {
  disqualified: boolean;
  rank: number | null;
  score: {
    realizedPnl: string;
    unrealizedPnl: string;
    totalPnl: string;
  } | null;
  activity: readonly {
    signature: string;
    eventIndex: number;
    state: "pending" | "scored";
  }[];
};

export function OwnStanding({
  standing,
  positions,
}: {
  standing: OwnStandingResponse | "not-registered" | "registration-closed" | "unavailable";
  positions?: "open" | "closed";
}) {
  const notices = {
    "not-registered": "No registered entry. Register to see your result.",
    "registration-closed": "Registration closed. This session has no entry.",
    unavailable: "Your result is unavailable in this snapshot.",
  };

  return (
    <section className="season-entry" aria-labelledby="season-own-title">
      <h2 id="season-own-title">My Result.</h2>
      {typeof standing === "string" ? (
        <p className="season-feedback" role="status">
          {notices[standing]}
        </p>
      ) : (
        <>
          <OwnScore standing={standing} positions={positions} />
          {standing.activity.length > 0 && <OwnActivity activity={standing.activity} />}
        </>
      )}
    </section>
  );
}

export function OwnScore({
  standing,
  positions,
}: {
  standing: OwnStandingResponse;
  positions?: "open" | "closed";
}) {
  if (standing.disqualified) {
    return <p className="season-feedback">This entry is disqualified.</p>;
  }
  if (standing.status === "held") {
    return (
      <p className="season-feedback" role="status">
        Your result is held until standings are available.
      </p>
    );
  }

  const { rank, score } = standing;
  return (
    <>
      {positions && (
        <p className="season-muted">
          {positions === "open" ? "Open positions" : "No open positions"}
        </p>
      )}
      {(rank !== null || score) && (
        <div className="season-score">
          {rank !== null && <span className="season-score-rank">Rank {rank}</span>}
          {score && (
            <span className="season-score-total">
              <span>Total PnL · Test USD</span>
              <span data-sign={sign(score.totalPnl)}>{formatTestUsd(score.totalPnl)}</span>
            </span>
          )}
        </div>
      )}
      {score ? (
        <dl className="season-pnl">
          <div>
            <dt>Realized PnL</dt>
            <dd data-sign={sign(score.realizedPnl)}>{formatTestUsd(score.realizedPnl)}</dd>
          </div>
          <div>
            <dt>Unrealized PnL</dt>
            <dd data-sign={sign(score.unrealizedPnl)}>{formatTestUsd(score.unrealizedPnl)}</dd>
          </div>
        </dl>
      ) : (
        <p className="season-feedback">Your result is unavailable in this snapshot.</p>
      )}
    </>
  );
}

function OwnActivity({ activity }: { activity: OwnStandingResponse["activity"] }) {
  return (
    <>
      <h3>My Activity.</h3>
      <table className="season-table">
        <thead>
          <tr>
            <th scope="col">Event index</th>
            <th scope="col">Scoring state</th>
          </tr>
        </thead>
        <tbody>
          {activity.map(({ signature, eventIndex, state }) => (
            <tr key={`${signature}:${eventIndex}`}>
              <th scope="row">{eventIndex}</th>
              <td data-state={state}>{state === "pending" ? "Pending" : "Finalized · scored"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
