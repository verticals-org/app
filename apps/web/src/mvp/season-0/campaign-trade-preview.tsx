"use client";

import { useState } from "react";

import { amountText, baseUnits } from "../view.ts";
import { requestCampaignBuild } from "./campaign-trade.ts";
import { fixtureWallets } from "./fixture.ts";

const messages = {
  "quote-refused": "The Test USD quote was refused.",
  unavailable: "Campaign builds are unavailable.",
  paused: "Campaign trading is paused.",
  "outside-window": "Outside the campaign trade window.",
  refused: "Campaign build was refused.",
};

export function CampaignTradePreview() {
  const [action, setAction] = useState<"buy" | "sell">("buy");
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const amount = baseUnits(text, 6);

  return (
    <section className="season-entry ph-no-capture" aria-labelledby="campaign-trade-title">
      <h2 id="campaign-trade-title">Campaign trade fixture</h2>
      <p className="season-muted">Request an unsigned build for a synthetic receipt market.</p>
      <form
        onChange={() => setMessage("")}
        onSubmit={async (event) => {
          event.preventDefault();
          if (!amount || pending) return;
          const owner = new FormData(event.currentTarget).get("owner");
          if (typeof owner !== "string") return;
          setPending(true);
          try {
            const result = await requestCampaignBuild(owner, action, amount);
            setMessage(
              result === "eligible"
                ? `Eligible ${action}. Unsigned build received.`
                : messages[result],
            );
          } catch {
            setMessage(messages.unavailable);
          } finally {
            setPending(false);
          }
        }}
      >
        <fieldset className="season-preview-controls" disabled={pending}>
          <label className="season-wallet">
            Demo wallet
            <select name="owner">
              {fixtureWallets.map(({ address, label }) => (
                <option key={address} value={address}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="season-wallet">
            Action
            <select
              value={action}
              onChange={(event) => setAction(event.target.value === "sell" ? "sell" : "buy")}
            >
              <option value="buy">Buy</option>
              <option value="sell">Sell</option>
            </select>
          </label>
          <label className="season-wallet">
            {action === "buy" ? "Test USD amount" : "Receipt amount"}
            <input
              inputMode="decimal"
              value={text}
              onChange={(event) => setText(amountText(event.target.value, 6) ?? text)}
            />
          </label>
          <button className="vt-btn vx-outline" type="submit" disabled={!amount}>
            Request unsigned build
          </button>
        </fieldset>
      </form>
      <p role="status">{pending ? "Requesting unsigned build…" : message}</p>
    </section>
  );
}
