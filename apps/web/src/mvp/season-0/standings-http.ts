import { PublicKey } from "@solana/web3.js";
import { z } from "zod";

const baseUnits = z.string().regex(/^-?(0|[1-9]\d*)$/);
const update = {
  status: z.enum(["provisional", "held"]),
  holdReason: z.enum(["history_incomplete", "mark_unavailable", "replay_failed"]).optional(),
  lastUpdateTime: z.number().int().min(-8_640_000_000_000_000).max(8_640_000_000_000_000),
  latestProcessedSlot: z.string().regex(/^(0|[1-9]\d*)$/),
  provisional: z.boolean(),
  lagging: z.boolean(),
};
const rank = z.number().int().positive();
const leaderboard = z
  .object({
    ...update,
    entries: z.array(z.object({ displayName: z.string(), rank, totalPnl: baseUnits })),
  })
  .refine((data) => data.status !== "held" || data.entries.length === 0);

const ownStanding = z
  .object({
    ...update,
    disqualified: z.boolean(),
    rank: rank.nullable(),
    score: z
      .object({ realizedPnl: baseUnits, unrealizedPnl: baseUnits, totalPnl: baseUnits })
      .nullable(),
    activity: z.array(
      z.object({
        signature: z.string(),
        eventIndex: z.number().int().nonnegative().max(0xffff_ffff),
        state: z.enum(["pending", "scored"]),
      }),
    ),
  })
  .refine(
    (data) =>
      (data.status !== "held" && !data.disqualified) || (data.rank === null && data.score === null),
  );

function request(
  path: string,
  signal: AbortSignal,
  options: Pick<RequestInit, "method" | "credentials" | "headers">,
) {
  if (!["localhost", "127.0.0.1"].includes(window.location.hostname)) {
    throw new Error("Standings transport requires a loopback origin.");
  }

  return fetch(path, {
    ...options,
    mode: "same-origin",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal,
  });
}

async function decode<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  if (response.status !== 200) throw new Error("Standings response unavailable.");
  return schema.parse(await response.json());
}

export async function readLeaderboard(signal: AbortSignal) {
  const response = await request("/v1/season-0/leaderboard", signal, { credentials: "omit" });
  return decode(response, leaderboard);
}

/** The public board from the deployed API, for the app's Leaderboard page. No cookies. */
export async function readPublicLeaderboard(apiUrl: string, signal: AbortSignal) {
  const response = await fetch(`${apiUrl}/v1/season-0/leaderboard`, {
    mode: "cors",
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal,
  });
  return decode(response, leaderboard);
}

export function isCanonicalStandingsWallet(address: string) {
  if (address.length < 32 || address.length > 44) return false;
  try {
    return new PublicKey(address).toBase58() === address;
  } catch {
    return false;
  }
}

export async function readOwnStanding(expectedWallet: string, signal: AbortSignal) {
  const response = await request("/v1/season-0/me/standing", signal, {
    credentials: "same-origin",
    headers: { "X-Season-0-Expected-Wallet": expectedWallet },
  });
  if (response.status === 401) return "unauthenticated";
  if (response.status === 404) return "unavailable";
  return decode(response, ownStanding);
}

export async function changeFixtureSession(session: "a" | "b", signal: AbortSignal) {
  const response = await request("/__season-0-fixture/session/" + session, signal, {
    method: "POST",
    credentials: "same-origin",
  });
  if (response.status !== 204) throw new Error("Fixture session change unavailable.");
}
