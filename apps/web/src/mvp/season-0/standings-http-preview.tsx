"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import {
  changeFixtureSession,
  isCanonicalStandingsWallet,
  readLeaderboard,
  readOwnStanding,
} from "./standings-http.ts";
import { Leaderboard, OwnStanding, type LeaderboardResponse } from "./standings.tsx";

export function HttpStandingsPreview() {
  const [leaderboard, setLeaderboard] = useState<LeaderboardResponse | "unavailable">();

  useEffect(() => {
    const request = new AbortController();
    readLeaderboard(request.signal).then(
      (response) => {
        if (!request.signal.aborted) setLeaderboard(response);
      },
      () => {
        if (!request.signal.aborted) setLeaderboard("unavailable");
      },
    );
    return () => request.abort();
  }, []);

  return (
    <div className="season-standings-grid">
      <Leaderboard response={leaderboard} />
      <HttpOwnStanding />
    </div>
  );
}

function HttpOwnStanding() {
  const [wallet, setWallet] = useState("");
  const selectedWallet = isCanonicalStandingsWallet(wallet) ? wallet : undefined;
  const [standing, setStanding] = useState<
    Awaited<ReturnType<typeof readOwnStanding>> | "loading" | "unavailable"
  >();
  const [sessionChange, setSessionChange] = useState<"switching" | "failed">();
  const pending = useRef<AbortController | null>(null);
  const rotation = useRef<AbortController | null>(null);
  const invalidate = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setStanding(undefined);
  }, []);

  useEffect(() => {
    function clear() {
      // Clear the private DOM before a hidden page can be frozen for history navigation.
      flushSync(invalidate);
    }

    function onVisibilityChange() {
      if (document.hidden) clear();
    }

    window.addEventListener("blur", clear);
    window.addEventListener("pagehide", clear);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      pending.current?.abort();
      rotation.current?.abort();
      window.removeEventListener("blur", clear);
      window.removeEventListener("pagehide", clear);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [invalidate]);

  async function load() {
    if (!selectedWallet || rotation.current || sessionChange) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setStanding("loading");
    try {
      const response = await readOwnStanding(selectedWallet, request.signal);
      if (!request.signal.aborted) setStanding(response);
    } catch {
      if (!request.signal.aborted) setStanding("unavailable");
    }
  }

  async function switchSession(session: "a" | "b") {
    if (rotation.current) return;
    const request = new AbortController();
    rotation.current = request;
    flushSync(() => {
      invalidate();
      setSessionChange("switching");
    });
    try {
      await changeFixtureSession(session, request.signal);
      if (!request.signal.aborted) setSessionChange(undefined);
    } catch {
      if (!request.signal.aborted) setSessionChange("failed");
    } finally {
      rotation.current = null;
    }
  }

  return (
    <div className="ph-no-capture">
      <div className="season-preview-controls">
        <label className="season-wallet">
          Standings wallet address
          <input
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={wallet}
            aria-invalid={wallet !== "" && !selectedWallet}
            onChange={(event) => {
              invalidate();
              setWallet(event.currentTarget.value);
            }}
          />
        </label>
        <button
          className="vt-btn vx-outline"
          type="button"
          onClick={load}
          disabled={!selectedWallet || !!sessionChange}
        >
          Read my result
        </button>
        {(["a", "b"] as const).map((session) => (
          <button
            key={session}
            className="vt-btn vx-outline"
            type="button"
            onClick={() => switchSession(session)}
            disabled={sessionChange === "switching"}
          >
            Use demo session {session.toUpperCase()}
          </button>
        ))}
        {standing !== undefined && (
          <button className="vt-btn vx-outline" type="button" onClick={invalidate}>
            Hide my result
          </button>
        )}
      </div>
      {sessionChange === "failed" && (
        <p className="season-feedback" role="status">
          Fixture session change failed. Choose a demo session again.
        </p>
      )}
      {standing === "loading" ? (
        <p className="season-feedback" role="status">
          Loading your result…
        </p>
      ) : standing === "unauthenticated" ? (
        <p className="season-feedback" role="status">
          Prove control of the selected wallet to read your standings.
        </p>
      ) : (
        standing && <OwnStanding standing={standing} />
      )}
    </div>
  );
}
