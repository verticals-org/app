"use client";

import { Check } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import type { FixtureRegistration, FixtureXOutcome } from "./fixture.ts";
import { seasonPolicy } from "./policy.ts";
import {
  registrationData,
  RegistrationRejected,
  type EntryStatus,
  type EntryWallet,
  type RegistrationError,
  type RegistrationStatus,
  type SeasonRegistration,
} from "./registration.ts";

const entryProgress: Record<EntryStatus, string> = {
  registered: "Registration confirmed. Reconnect this wallet to check your entry.",
  funding_pending: "Funding pending",
  funding_confirmed: "Funding confirmed",
  active: "Ready to trade",
};

// VER-82's approved copy for the windows that take no entries.
const notOpenCopy = "Registration has not opened yet.";
const pausedCopy = "Registration is paused. Check the Verticals X account for updates.";
const closedCopy = "Registration is closed. Late entries are unavailable.";

// The API reports its pause as a closed window, so closed before closesAt means paused.
export function registrationNotice(
  status: Pick<RegistrationStatus, "window" | "closesAt">,
  now: number,
) {
  if (status.window === "not_open") return notOpenCopy;
  if (status.window === "closed") return now < status.closesAt * 1000 ? pausedCopy : closedCopy;
}

const registrationMessages: Record<RegistrationError, string> = {
  bad_request: "The registration request was invalid. Try again.",
  origin_rejected: "Open Season 0 from the registration site and try again.",
  invalid_wallet_proof: "Wallet proof is invalid or expired. Prove control again.",
  wallet_proof_required: "Prove wallet control before connecting X.",
  registration_not_open: notOpenCopy,
  registration_closed: closedCopy,
  oauth_in_progress: "X verification is still in progress. Try again shortly.",
  x_cancelled: "Connect X was cancelled. You can try again.",
  x_unavailable: "X sign-in didn't go through. Try again in a few minutes.",
  x_state_expired: "Connect X expired. You can try again.",
  duplicate_wallet: "This wallet already has a Season 0 entry.",
  duplicate_x: "This X account is already linked to a Season 0 entry. Connect another account.",
};

const buttonClass = "vt-btn vx-cta season-cta";
const startUsd = seasonPolicy.testUsd.toLocaleString("en-US");

type StepState = "done" | "busy" | "err" | "todo";

// The canvas entry card's rows (Season0Entry.dc.html). Values never show the wallet address.
export function EntrySteps({ rows }: { rows: [label: string, state: StepState, value: string][] }) {
  return (
    <ol className="season-steps" aria-label="Entry steps">
      {rows.map(([label, state, value], i) => (
        <li key={label} data-state={state}>
          <span className="season-step-mark" aria-hidden="true">
            {state === "done" ? (
              <Check size={14} strokeWidth={2.5} />
            ) : state === "busy" ? (
              <span className="vx-spin" />
            ) : state === "err" ? (
              "!"
            ) : (
              i + 1
            )}
          </span>
          <span>{label}</span>
          <span className="season-step-value">{value}</span>
        </li>
      ))}
    </ol>
  );
}

export function WalletEntry({
  adapter,
  wallet,
  setProving,
  proving = false,
  resume = false,
  navigateToX,
  onWindow,
  registrationOnly = false,
  renderFixtureX,
}: {
  adapter: SeasonRegistration | FixtureRegistration;
  wallet: EntryWallet | undefined;
  setProving: (proving: boolean) => void;
  proving?: boolean;
  resume?: boolean;
  navigateToX?: (url: string, wallet: string) => void;
  onWindow?: (window: Pick<RegistrationStatus, "opensAt" | "closesAt">) => void;
  registrationOnly?: boolean;
  renderFixtureX?: (busy: boolean, complete: (outcome: FixtureXOutcome) => void) => ReactNode;
}) {
  const [status, setStatus] = useState<RegistrationStatus>();
  const [checkedAt, setCheckedAt] = useState(0);
  const [cutoffPending, setCutoffPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [provider, setProvider] = useState(false);
  const [recover, setRecover] = useState(false);
  const [proved, setProved] = useState(resume);
  const lifetime = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const running = useRef(false);
  const readQueued = useRef(false);
  const address = wallet?.address;
  const fixture = "completeFixtureX" in adapter ? adapter : undefined;

  const acceptStatus = useCallback(
    (next: RegistrationStatus) => {
      setStatus(next);
      // The fixture has no pause. It closes only at its own illustrative cutoff.
      setCheckedAt(fixture ? fixture.now() * 1000 : Date.now());
      if (!fixture) {
        setCutoffPending(next.window !== "closed" && Date.now() >= next.closesAt * 1000);
      }
      onWindow?.({ opensAt: next.opensAt, closesAt: next.closesAt });
      if (next.step === "wallet_required" || next.provedWallet !== address) setProved(false);
      if (next.window !== "open" || next.step !== "x_required" || next.provedWallet !== address) {
        setProvider(false);
      }
    },
    [address, fixture, onWindow],
  );

  const read = useCallback(
    async (signal: AbortSignal) => {
      const request = ++generation.current;
      try {
        const next = registrationData(await adapter.status());
        if (!signal.aborted && request === generation.current) {
          acceptStatus(next);
          setError("");
        }
      } catch (error) {
        if (!signal.aborted && request === generation.current) setError(entryError(error));
      }
    },
    [adapter, acceptStatus],
  );

  const requestRead = useCallback(
    (signal: AbortSignal) => {
      if (running.current) readQueued.current = true;
      else void read(signal);
    },
    [read],
  );

  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;

    function onPageShow(event: PageTransitionEvent) {
      if (!event.persisted) return;
      // Read after any action that can change the session or registration step.
      requestRead(controller.signal);
    }

    void read(controller.signal);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      controller.abort();
      running.current = false;
      readQueued.current = false;
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [read, requestRead]);

  useEffect(() => {
    if (fixture || !status) return;
    const cutoff = status.closesAt * 1000;
    // A pause before the cutoff is read again at the cutoff, when it becomes closed.
    if (status.window === "closed" && checkedAt >= cutoff) return;
    let timer: ReturnType<typeof setTimeout>;

    function checkCutoff() {
      clearTimeout(timer);
      const remaining = cutoff - Date.now();
      if (remaining > 0) {
        timer = setTimeout(checkCutoff, Math.min(remaining, 2_147_483_647));
        return;
      }
      setCutoffPending(true);
      if (lifetime.current) requestRead(lifetime.current.signal);
    }

    function onVisible() {
      if (document.visibilityState === "visible" && Date.now() >= cutoff) checkCutoff();
    }

    const remaining = cutoff - Date.now();
    // If the server still reports open after the local deadline, allow for clock skew.
    timer = setTimeout(checkCutoff, remaining > 0 ? Math.min(remaining, 2_147_483_647) : 5_000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [fixture, status, checkedAt, requestRead]);

  async function run(action: (current: () => boolean) => Promise<void>) {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || running.current) return;
    const request = ++generation.current;
    const current = () => !signal.aborted && request === generation.current;
    running.current = true;
    setError("");
    setBusy(true);
    try {
      await action(current);
    } catch (error) {
      if (current()) setError(entryError(error));
    } finally {
      if (!signal.aborted) {
        running.current = false;
        setBusy(false);
        if (readQueued.current) {
          readQueued.current = false;
          void read(signal);
        }
      }
    }
  }

  async function refresh(current: () => boolean) {
    const next = registrationData(await adapter.status());
    if (current()) acceptStatus(next);
  }

  function withRegistrationLock(action: () => Promise<void>) {
    const locks = window.navigator.locks;
    if (!locks) {
      setProved(false);
      throw new Error("This browser cannot coordinate wallet proof across tabs.");
    }
    return locks.request("verticals-season-0-registration", action);
  }

  function stopAtCutoff(cutoff: number) {
    if (Date.now() < cutoff * 1000) return false;
    setCutoffPending(true);
    readQueued.current = true;
    return true;
  }

  async function prove(current: () => boolean) {
    if (!wallet || proving) return;
    async function proveWallet(selected: EntryWallet) {
      if (!current()) return;
      if (!fixture && status?.window === "open" && stopAtCutoff(status.closesAt)) return;
      const { message } = registrationData(await adapter.challenge({ wallet: selected.address }));
      if (!current()) return;
      const signature = await selected.signMessage(new TextEncoder().encode(message));
      if (!current()) return;
      const next = registrationData(await adapter.proof({ signature }));
      if (current()) {
        setProved(next.provedWallet === selected.address && next.step !== "wallet_required");
        acceptStatus(next);
      }
    }

    setProving(true);
    try {
      if (fixture) await proveWallet(wallet);
      else await withRegistrationLock(() => proveWallet(wallet));
    } finally {
      setProving(false);
    }
  }

  async function startX(current: () => boolean) {
    if (!wallet) return;
    try {
      if (fixture) {
        const { authorizationUrl } = registrationData(await fixture.startX());
        if (current() && authorizationUrl === "#demo-x") setProvider(true);
      } else if (navigateToX) {
        await withRegistrationLock(async () => {
          if (!current()) return;
          const next = registrationData(await adapter.status());
          if (!current()) return;
          acceptStatus(next);
          if (next.window !== "open" || stopAtCutoff(next.closesAt)) return;
          if (next.provedWallet !== wallet.address || next.step === "wallet_required") {
            throw new RegistrationRejected("wallet_proof_required", "");
          }
          if (next.step !== "x_required") return;

          // The lock coordinates participating tabs. VER-152 binds X start to the session on the server.
          const { authorizationUrl } = registrationData(
            await adapter.startX({ expectedWallet: wallet.address }),
          );
          if (current()) navigateToX(authorizationUrl, wallet.address);
        });
      }
    } catch (error) {
      if (!current()) return;
      if (error instanceof RegistrationRejected && error.code === "wallet_proof_required") {
        setProved(false);
      }
      await refresh(current).catch(() => {});
      if (current()) throw error;
    }
  }

  async function returnFromX(current: () => boolean, outcome: FixtureXOutcome) {
    setProvider(false);
    await fixture?.completeFixtureX(outcome);
    if (current()) await refresh(current);
  }

  const own =
    proved && status && status.step !== "wallet_required" && status.provedWallet === wallet?.address
      ? status
      : undefined;
  const feedback =
    error ||
    (!provider && own?.window === "open" && own.lastError
      ? registrationMessages[own.lastError]
      : undefined);

  const registered = own?.step === "registered";
  const entryStatus = registered ? own.entryStatus : undefined;
  const funded = entryStatus === "funding_confirmed" || entryStatus === "active";
  const xTaken = !provider && own?.lastError === "duplicate_x";
  const steps: [string, StepState, string][] = [
    own
      ? ["Wallet", "done", "Proved"]
      : proving
        ? ["Wallet", "busy", "Sign in wallet"]
        : ["Wallet", "todo", wallet ? "Not proved" : "Not connected"],
    registered
      ? ["X Account", "done", "Verified"]
      : provider
        ? ["X Account", "busy", "Approve on X"]
        : xTaken
          ? ["X Account", "err", "Already entered"]
          : ["X Account", "todo", "Not linked"],
    ["Entry", registered ? "done" : "todo", registered ? "Registered" : "Not entered"],
  ];
  if (!registrationOnly) {
    steps.push(
      funded
        ? ["Test USD", "done", `${startUsd} received`]
        : entryStatus === "funding_pending"
          ? ["Test USD", "busy", "Sending"]
          : ["Test USD", "todo", startUsd],
      [
        "Trading",
        entryStatus === "active" ? "done" : "todo",
        entryStatus === "active" ? "Open" : "Not open",
      ],
    );
  }

  return (
    <>
      {status && !cutoffPending && (status.window === "open" || registered) && (
        <EntrySteps rows={steps} />
      )}
      <div role="status" className="season-status">
        {(busy || ((!status || cutoffPending) && !error)) && "Checking entry status…"}
      </div>
      {feedback && (
        <p role="alert" className="season-feedback">
          {feedback}
        </p>
      )}
      {(!status || cutoffPending) && error && (
        <button
          type="button"
          className={buttonClass}
          disabled={busy}
          onClick={() => void run(refresh)}
        >
          Retry Status Check
        </button>
      )}
      {own?.step === "registered" && own.entryStatus ? (
        <>
          <p role="status" className="season-progress">
            <span aria-current="step">
              {entryProgress[registrationOnly ? "registered" : own.entryStatus]}
            </span>
          </p>
          {(registrationOnly || own.entryStatus !== "active") && (
            <button
              type="button"
              className={buttonClass}
              disabled={busy}
              onClick={() => void run(refresh)}
            >
              Refresh Entry Status
            </button>
          )}
        </>
      ) : cutoffPending ? null : provider && own?.step === "x_required" && own.window === "open" ? (
        renderFixtureX?.(busy, (outcome) => void run((current) => returnFromX(current, outcome)))
      ) : status?.window === "open" && own?.step === "x_required" ? (
        <>
          {fixture || navigateToX ? (
            <>
              <p className="season-muted">
                Wallet proved. Connect a verified X account to finish your entry.
              </p>
              <button
                type="button"
                className={buttonClass}
                disabled={busy}
                onClick={() => void run(startX)}
              >
                Connect X
              </button>
            </>
          ) : (
            <p className="season-muted">
              Wallet proved. Connect X is unavailable for HTTP registration.
            </p>
          )}
        </>
      ) : status?.window === "open" ? (
        <>
          <p className="season-muted">Choose one wallet and prove control before connecting X.</p>
          <button
            type="button"
            className={buttonClass}
            disabled={!wallet || busy || proving}
            onClick={() => void run(prove)}
          >
            Prove Wallet Control
          </button>
        </>
      ) : status ? (
        <>
          <p className="season-muted">{registrationNotice(status, checkedAt)}</p>
          {wallet &&
            (recover ? (
              <button
                type="button"
                className={buttonClass}
                disabled={busy || proving}
                onClick={() => void run(prove)}
              >
                Prove Wallet Control
              </button>
            ) : (
              <button type="button" className="vt-btn vx-outline" onClick={() => setRecover(true)}>
                Recover Existing Entry
              </button>
            ))}
        </>
      ) : null}
    </>
  );
}

function entryError(error: unknown) {
  if (error instanceof RegistrationRejected) return registrationMessages[error.code];
  return error instanceof Error ? error.message : "Unable to check your entry. Try again.";
}
