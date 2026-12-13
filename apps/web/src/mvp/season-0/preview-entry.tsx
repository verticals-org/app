"use client";

import { useState } from "react";

import { WalletEntry } from "./entry.tsx";
import type { FixtureRegistration, FixtureXOutcome } from "./fixture.ts";
import type { EntryWallet } from "./registration.ts";

const xOutcomes: { outcome: FixtureXOutcome; label: string }[] = [
  { outcome: "verified", label: "Approve Demo X" },
  { outcome: "cancelled", label: "Cancel" },
  { outcome: "failed", label: "Simulate Provider Failure" },
  { outcome: "duplicate", label: "Use Duplicate X" },
  { outcome: "unverified", label: "Use Unverified X" },
];

const buttonClass = "vt-btn vx-cta season-cta";

function renderFixtureX(busy: boolean, complete: (outcome: FixtureXOutcome) => void) {
  return (
    <>
      <p className="season-muted">Choose a response from the offline X fixture.</p>
      <div className="season-provider" aria-label="Demo X provider">
        {xOutcomes.map(({ outcome, label }) => (
          <button
            key={outcome}
            type="button"
            className={outcome === "verified" ? buttonClass : "vt-btn vx-outline"}
            disabled={busy}
            onClick={() => complete(outcome)}
          >
            {label}
          </button>
        ))}
      </div>
    </>
  );
}

export function SeasonEntry({
  adapter,
  wallets,
}: {
  adapter: FixtureRegistration;
  wallets: readonly EntryWallet[];
}) {
  const [address, setAddress] = useState("");
  const [proving, setProving] = useState(false);
  const wallet = wallets.find((candidate) => candidate.address === address);

  return (
    <section className="season-entry" aria-labelledby="season-entry-title">
      <h2 id="season-entry-title">
        Your <strong>Entry</strong>.
      </h2>
      <label className="season-wallet">
        Demo wallet
        <select
          value={address}
          disabled={proving}
          onChange={(event) => setAddress(event.target.value)}
        >
          <option value="">Choose a wallet</option>
          {wallets.map(({ address, label }) => (
            <option key={address} value={address}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <WalletEntry
        key={address}
        wallet={wallet}
        adapter={adapter}
        setProving={setProving}
        renderFixtureX={renderFixtureX}
      />
    </section>
  );
}
