"use client";

// The canvas's ReceiptSellAll dialog: one Stock's verticals sold in one order.
import { X } from "lucide-react";
import { useEffect, useState } from "react";

import { Blank, intoView, LogoTile, toast, toastStopped } from "./chrome";
import { cashOf, market } from "./data/index.ts";
import { type Address, type Quote, type Snapshot, TEST_USD, TOO_SMALL } from "./data/types.ts";
import { withReloadHeld } from "./release.ts";
import { useHoldReload } from "./release-watch.tsx";
import { ImpactConfirm, useTick } from "./ticket";
import { sellAllForm, sellAllRequest, testUsdStop } from "./view.ts";
import { openWallet, useNeedsWallet, useWalletName } from "./wallet.tsx";

export function SellAllDialog({
  snapshot,
  split,
  onClose,
}: {
  snapshot: Snapshot;
  split: Address;
  onClose: () => void;
}) {
  const [skip, setSkip] = useState<number[]>([]);
  const [chosenAsset, setAsset] = useState<"usdc" | "stock">("usdc");
  const [step, setStep] = useState<"busy" | "sign" | "sent" | null>(null);
  const [cancelled, setCancelled] = useState(false);
  // `quote` is null when it is refused: `code` says too small to sell, or why Test USD can't pay for it.
  const [quoted, setQuoted] = useState<{
    key: string;
    quote: Quote | null;
    code?: unknown;
  } | null>(null);
  // The order and price impact the user accepted: another pick or impact asks again.
  const [accepted, setAccepted] = useState("");
  // A reload would close the dialog and lose its picks, so a new release waits (VER-134).
  useHoldReload(true);
  const walletName = useWalletName();
  const needsWallet = useNeedsWallet();
  // A new object only when this pool trades or on the 30s poll: what the quote reads.
  const pool = snapshot.splits.find((each) => each.id === split);
  const cash = cashOf(pool);
  const asset = cash ? chosenAsset : "stock";
  const pickAsset = (value: "usdc" | "stock") => {
    setAsset(value);
    setCancelled(false);
  };

  // The page behind stays put while the dialog is open.
  useEffect(() => {
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const input = { snapshot, split, skip, asset, cash };
  const request = sellAllRequest(input);
  const key = request ? `${request.output_mint} ${request.receipts}` : "";
  const tick = useTick(!!request && asset === "usdc" && cash === TEST_USD);
  useEffect(() => {
    if (!request) return;
    let live = true;
    market.quote(request).then(
      (quote) => live && setQuoted({ key, quote }),
      (error) => {
        if (!live) return;
        const code = error?.code;
        // Any other failed read keeps the last quote for this pick, or waits for the next one.
        setQuoted((last) =>
          code === TOO_SMALL ||
          (testUsdStop(code, "sell", "") && !(last?.key === key && last.quote))
            ? { key, quote: null, code }
            : last?.key === key
              ? last
              : null,
        );
      },
    );
    return () => {
      live = false;
    };
    // `key` stands for `request`, which is a new object every render.
  }, [key, pool, tick]);
  const last = request && quoted?.key === key ? quoted : null;
  const form = sellAllForm({
    ...input,
    quote: last?.quote ?? null,
    tooSmall: last?.code === TOO_SMALL,
  });
  if (!form) return null;
  const stop = testUsdStop(last?.code, "sell", form.ticker);
  const acceptKey = `${key} ${form.impactText}`;
  const quoting = !!request && !last;
  const cta =
    step === "sign"
      ? { label: `Approve In ${walletName ?? "Your Wallet"}`, blocked: true }
      : step
        ? { label: "Confirming", blocked: true }
        : needsWallet
          ? { label: "Connect Wallet", blocked: false }
          : stop
            ? { label: stop.label, blocked: false }
            : form.impactConfirm && accepted !== acceptKey
              ? { ...form.cta, blocked: true }
              : form.cta;

  const run = () => {
    if (needsWallet) {
      onClose();
      openWallet();
      return;
    }
    if (stop) return pickAsset("stock");
    const order = form.request;
    if (cta.blocked || !order) return;
    setStep("busy");
    setCancelled(false);
    // Numbers stay out of the title: Hubot Sans slashes its zeros.
    const done = {
      title: `${form.name} Verticals Sold.`,
      sub: `${form.gotText} back${asset === "usdc" ? ` in ${cash?.name}` : ""}, fee included.`,
      link: true,
    };
    void withReloadHeld(() => market.execute(order, setStep))
      .then((filled) => {
        setCancelled(!filled);
        if (!filled) return;
        toast({ ...done, tx: filled.signature });
        onClose();
      })
      .catch((error) =>
        toastStopped(error, {
          ticker: form.ticker,
          moved: "tokens",
          useStock: () => pickAsset("stock"),
        }),
      )
      .finally(() => setStep(null));
  };

  return (
    <div>
      <button type="button" className="vx-scrim" aria-label="Close" onClick={onClose} />
      <div className="vx-sheet" role="dialog" aria-modal="true" aria-labelledby="sell-all-title">
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "32px minmax(0, 1fr) 44px",
            alignItems: "center",
            gap: 10,
            padding: "10px 8px 10px 16px",
          }}
        >
          <LogoTile company={form.logo} size={32} shadow={false} />
          <h2
            id="sell-all-title"
            style={{
              margin: 0,
              fontFamily: "var(--font-display)",
              fontSize: 18,
              fontWeight: 400,
            }}
          >
            Sell {form.name} Verticals.
          </h2>
          <button
            type="button"
            className="vt-btn vt-btn-icon vt-btn-md"
            aria-label="Close"
            onClick={onClose}
          >
            <X strokeWidth={1.75} />
          </button>
        </div>
        <div className="vx-sheet-body">
          <fieldset
            disabled={!!step}
            style={{ margin: 0, padding: 0, border: 0, display: "flex", flexDirection: "column" }}
          >
            <legend style={{ padding: "0 0 6px", fontSize: 13, color: "var(--ink-muted)" }}>
              Pick what to sell
            </legend>
            {form.parts.map((part) => (
              <label
                key={part.index}
                style={{
                  display: "grid",
                  gridTemplateColumns: "20px 36px minmax(0, 1fr) auto",
                  alignItems: "center",
                  gap: 10,
                  minHeight: 56,
                  padding: "6px 0",
                  borderTop: "1px solid var(--rule)",
                  cursor: "pointer",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <input
                  type="checkbox"
                  checked={part.picked}
                  onChange={(event) => {
                    setSkip(
                      event.target.checked
                        ? skip.filter((each) => each !== part.index)
                        : [...skip, part.index],
                    );
                    setCancelled(false);
                  }}
                  style={{ width: 18, height: 18, margin: 0, accentColor: "var(--brand)" }}
                />
                <LogoTile company={part.logoKey} size={36} shadow={false} />
                <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: 14,
                      letterSpacing: "0.04em",
                      textTransform: "uppercase",
                    }}
                  >
                    {part.label}
                  </span>
                  <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>{part.tokensText}</span>
                </span>
                <span style={{ fontSize: 15 }}>{part.valueText}</span>
              </label>
            ))}
          </fieldset>
          {cash && (
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 13, color: "var(--ink-soft)" }}>Receive</span>
              <div
                role="group"
                aria-label="Receive"
                style={{
                  display: "inline-flex",
                  borderRadius: 9999,
                  background: "var(--secondary)",
                }}
              >
                {(
                  [
                    ["usdc", cash.name.toUpperCase()],
                    ["stock", form.ticker],
                  ] as const
                ).map(([value, label]) => {
                  const active = value === asset;
                  return (
                    <button
                      key={value}
                      type="button"
                      className="vx-pill"
                      aria-pressed={active}
                      disabled={!!step}
                      onClick={() => pickAsset(value)}
                      style={{
                        height: 36,
                        padding: "0 16px",
                        border: 0,
                        borderRadius: 9999,
                        cursor: "pointer",
                        fontFamily: "var(--font-mono)",
                        fontSize: 12,
                        letterSpacing: "0.04em",
                        background: active ? "var(--foreground)" : "transparent",
                        color: active ? "var(--background)" : "var(--ink-soft)",
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <dl
            style={{
              margin: 0,
              display: "grid",
              gridTemplateColumns: "auto minmax(0, 1fr)",
              gap: 8,
              fontSize: 14,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {form.rows.map((line) => (
              <div key={line.label} style={{ display: "contents" }}>
                <dt style={{ color: "var(--ink-soft)" }}>{line.label}</dt>
                <dd
                  style={{
                    margin: 0,
                    textAlign: "right",
                    fontWeight: line.label === "You Receive" ? 500 : 400,
                    color:
                      line.label === "Price Impact" && form.impactHigh
                        ? "var(--destructive)"
                        : "var(--foreground)",
                  }}
                >
                  {quoting ? <Blank look="skel" w={72} h={13} /> : line.value}
                </dd>
              </div>
            ))}
          </dl>
          {form.impactConfirm && !step && (
            <ImpactConfirm
              impactText={form.impactText}
              side="sell"
              checked={accepted === acceptKey}
              onChange={(on) => setAccepted(on ? acceptKey : "")}
            />
          )}
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.45, color: "var(--ink-soft)" }}>
            {stop?.note ?? form.explain}
          </p>
          {cancelled && (
            <p
              role="status"
              ref={intoView}
              style={{ margin: 0, fontSize: 13, lineHeight: 1.45, color: "var(--destructive)" }}
            >
              Cancelled. The price moved too much. Nothing sold.
            </p>
          )}
        </div>
        <div className="vx-sheet-foot">
          <button
            type="button"
            className="vt-btn vt-btn-lg vx-full vx-cta"
            disabled={cta.blocked}
            onClick={run}
            style={{
              height: 52,
              backgroundColor: "var(--brand)",
              color: "var(--brand-foreground)",
            }}
          >
            {cta.label}
          </button>
        </div>
      </div>
    </div>
  );
}
