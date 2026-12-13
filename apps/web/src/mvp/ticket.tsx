"use client";

// The canvas's Ticket artboard: Buy and Sell at market, on the Trade page.
import { ArrowDown, ChevronDown, Search, Settings2, Wallet, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { ENV } from "@/env";

import { Blank, LogoTile, toast, toastStopped } from "./chrome";
import { cashOf, market } from "./data/index.ts";
import { type Cash, type Quote, type Snapshot, TEST_USD } from "./data/types.ts";
import { withReloadHeld } from "./release.ts";
import { useHoldReload } from "./release-watch.tsx";
import {
  amountText,
  money,
  qty,
  search,
  testUsdStop,
  ticketForm,
  ticketRequest,
  units,
  verticalRows,
} from "./view.ts";
import { openWallet, useNeedsWallet, useWalletName, useWalletStage } from "./wallet.tsx";

const SLIPS = [10, 50, 100];
const DEFAULT_SLIP = 50;

const pill = {
  border: 0,
  borderRadius: 9999,
  cursor: "pointer",
  background: "var(--secondary)",
} as const;

const chip = {
  ...pill,
  flex: "none",
  height: 40,
  padding: "0 10px 0 6px",
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
  boxSizing: "border-box",
  color: "var(--foreground)",
} as const;

const chipLabel = {
  fontFamily: "var(--font-mono)",
  fontSize: 14,
  letterSpacing: "0.04em",
} as const;

const optionRow = {
  display: "grid",
  gridTemplateColumns: "28px minmax(0, 1fr) auto",
  alignItems: "center",
  gap: 10,
  width: "100%",
  padding: "6px 8px",
  boxSizing: "border-box",
  border: 0,
  borderRadius: 12,
  cursor: "pointer",
  textAlign: "left",
  fontFamily: "var(--font-sans)",
  fontVariantNumeric: "tabular-nums",
  color: "var(--foreground)",
} as const;

const boxHead = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  fontSize: 13,
  fontVariantNumeric: "tabular-nums",
} as const;

const Down = () => (
  <ChevronDown
    size={16}
    strokeWidth={1.75}
    aria-hidden="true"
    style={{ flex: "none", color: "var(--ink-muted)" }}
  />
);

function CashLogo({ cash }: { cash: Cash }) {
  if (cash === TEST_USD)
    return (
      <span
        aria-hidden="true"
        style={{
          flex: "none",
          display: "grid",
          placeItems: "center",
          width: 28,
          height: 28,
          boxSizing: "border-box",
          border: "1px solid var(--nav-border)",
          borderRadius: 9999,
          fontFamily: "var(--font-mono)",
          fontSize: 14,
          color: "var(--ink-soft)",
        }}
      >
        $
      </span>
    );
  return (
    <img
      src="/logos/usdc.svg"
      alt=""
      width={28}
      height={28}
      style={{ flex: "none", width: 28, height: 28, borderRadius: 9999 }}
    />
  );
}

function Balance({ text }: { text: ReactNode }) {
  return (
    <span
      style={{
        marginLeft: "auto",
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        color: "var(--ink-muted)",
      }}
    >
      <Wallet size={14} strokeWidth={1.75} aria-hidden="true" />
      <span className="vt-sr-only">Balance</span> {text}
    </span>
  );
}

/** An order that moves the price past `IMPACT_CONFIRM` waits for this (VER-9). */
export function ImpactConfirm({
  impactText,
  side,
  checked,
  onChange,
}: {
  impactText: string;
  side: "buy" | "sell";
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 8,
        padding: "0 2px",
        fontSize: 13,
        lineHeight: 1.45,
        color: "var(--destructive)",
        cursor: "pointer",
      }}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        style={{ margin: "2px 0 0", accentColor: "var(--destructive)" }}
      />
      Big price impact: {impactText}. I understand, {side} anyway.
    </label>
  );
}

/** Counts up while `on`, so a quote in Test USD follows its price, which lasts some seconds. */
export function useTick(on: boolean) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setTick((count) => count + 1), 10_000);
    return () => clearInterval(timer);
  }, [on]);
  return tick;
}

/** Buy or Sell one vertical. `onDone` runs once an order fills. */
export function Ticket({
  snapshot,
  id,
  onDone,
}: {
  snapshot: Snapshot;
  id: string;
  onDone: () => void;
}) {
  const router = useRouter();
  const [chosenSide, setSide] = useState<"buy" | "sell">("buy");
  const [chosenAsset, setAsset] = useState<"usdc" | "stock">("usdc");
  const [assetOpen, setAssetOpen] = useState(false);
  const [text, setText] = useState("");
  const [slip, setSlip] = useState(DEFAULT_SLIP);
  const [slipOpen, setSlipOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState("");
  // An order on its way: built, waiting on the wallet, or sent and waiting to be final.
  const [step, setStep] = useState<"busy" | "sign" | "sent" | null>(null);
  const [cancelled, setCancelled] = useState(false);
  // The last quote asked for, null when the API could not fill it, with the code it stopped with.
  const [quoted, setQuoted] = useState<{
    key: string;
    quote: Quote | null;
    code?: unknown;
  } | null>(null);
  // The order and price impact the user accepted (VER-9): another amount or impact asks again.
  const [accepted, setAccepted] = useState("");
  // A reload would lose these, so a new release waits for them (VER-134).
  useHoldReload(text !== "" || slip !== DEFAULT_SLIP || picking || step !== null);
  // Retry presses the button itself, so it sends what the ticket shows now, and only when it may.
  const button = useRef<HTMLButtonElement>(null);
  // Real mode with no wallet: no balances to show, and the button connects one.
  const needsWallet = useNeedsWallet();
  // Connected, and its balances not read yet.
  const loading = useWalletStage().stage === "loading";
  const walletName = useWalletName();
  const own = verticalRows(snapshot.splits).find((each) => each.id === id);
  const cash = cashOf(snapshot.splits.find((split) => split.id === own?.split));
  const asset = cash ? chosenAsset : "stock";
  // A market a newer one replaced can only be left.
  const old = !!own?.old;
  const side = old ? "sell" : chosenSide;

  const input = { snapshot, id, side, asset, cash, text, slippage_bps: slip };
  const request = ticketRequest(input);
  const key = request
    ? `${request.action} ${request.input_mint ?? request.output_mint} ${request.vertical} ${request.amount} ${request.slippage_bps}`
    : "";
  // The quote reads this Stock's pool alone: a new object once it trades, and on the 30s poll,
  // which also keeps a USDC order's Jupiter leg fresh. Other Stocks and wallet reads leave it be.
  const pool = snapshot.splits.find((split) => split.id === request?.split);
  const tick = useTick(!!request && asset === "usdc" && cash === TEST_USD);
  // Quoted again as the order changes and as its pool moves.
  useEffect(() => {
    if (!request) return;
    let live = true;
    // Asked once typing pauses, not on every keystroke.
    const wait = setTimeout(
      () =>
        void market
          .quote(request)
          .then((quote) => live && setQuoted({ key, quote }))
          // No quote, no order: the API cannot fill this amount, or the next tick asks again.
          // A tick's failed re-quote keeps the last quote for this amount.
          .catch(
            (error) =>
              live &&
              setQuoted((last) =>
                last?.key === key && last.quote ? last : { key, quote: null, code: error?.code },
              ),
          ),
      250,
    );
    return () => {
      live = false;
      clearTimeout(wait);
    };
    // `key` stands for `request`, which is a new object every render.
  }, [key, pool, tick]);
  // Escape closes the picker, as it closes the wallet and stake dialogs.
  useEffect(() => {
    if (!picking) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setPicking(false);
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [picking]);
  const form = ticketForm({
    ...input,
    quote: request && quoted?.key === key ? quoted.quote : null,
  });
  if (!form) return null;
  // An amount with no quote for it yet, and one the API could not fill.
  const quoting = !!request && quoted?.key !== key;
  const unfilled = !!request && quoted?.key === key && !quoted.quote;
  const stop = unfilled && !form.cta.blocked ? testUsdStop(quoted?.code, side, form.ticker) : null;
  const acceptKey = `${key} ${form.impactText}`;

  const buy = side === "buy";
  const { row } = form;
  // Nothing to pay with: a Buy needs USDC or the Stock first.
  const mint = snapshot.splits.find((split) => split.id === row.split)?.backing.mint ?? "";
  const broke =
    buy &&
    !!snapshot.wallet &&
    units(snapshot.wallet.usdc) === 0 &&
    units(snapshot.wallet.tokens[mint]) === 0;
  const jupiter = broke && ENV.CLUSTER === "mainnet";
  const slipText = `${slip / 100}%`;
  const edit = (next: string) => {
    setText(next);
    setCancelled(false);
  };
  const pickAsset = (value: "usdc" | "stock") => {
    setAsset(value);
    setAssetOpen(false);
    setCancelled(false);
    // A Buy's amount is in what it pays with, so it no longer means the same.
    if (buy) setText("");
  };
  // Only this Stock's verticals: another Stock's go through Discover (VER-6).
  const siblings = verticalRows(snapshot.splits.filter((split) => split.id === row.split));
  const choices = query.trim() ? search(siblings, query) : siblings;
  const cta =
    step === "sign"
      ? { label: `Approve In ${walletName ?? "Your Wallet"}`, blocked: true }
      : step
        ? { label: "Confirming", blocked: true }
        : form.paused
          ? form.cta
          : needsWallet
            ? { label: "Connect Wallet", blocked: false }
            : loading
              ? { label: form.request ? "Checking Balance" : "Enter An Amount", blocked: true }
              : form.cta.blocked
                ? form.cta
                : unfilled
                  ? stop
                    ? { label: stop.label, blocked: false }
                    : { label: "Can't Fill This Amount", blocked: true }
                  : // No order goes out on an amount with no quote yet: its impact is not known.
                    quoting || (form.impactConfirm && accepted !== acceptKey)
                    ? { ...form.cta, blocked: true }
                    : form.cta;
  const note =
    step === "sign"
      ? "Your wallet shows this order. Nothing moves until you approve it."
      : step === "sent"
        ? "Sent to Solana. This takes a few seconds; there is no need to send it again."
        : broke
          ? cash
            ? `This wallet has no ${cash.name} or ${form.ticker} yet. Get either one, then come back to buy ${row.label}.`
            : `This wallet has no ${form.ticker} yet. Get some, then come back to buy ${row.label}.`
          : needsWallet
            ? null
            : (stop?.note ?? null);

  const submit = () => {
    if (needsWallet) return openWallet();
    const order = form.request;
    if (cta.blocked || !order) return;
    if (stop) return pickAsset("stock");
    setStep("busy");
    setCancelled(false);
    // What a Sell pays out is read off the wallet once it lands.
    const received = () => {
      const wallet = market.getSnapshot().wallet;
      const mint = snapshot.splits.find((split) => split.id === row.split)?.backing.mint;
      return units(asset === "usdc" ? wallet?.usdc : mint ? wallet?.tokens[mint] : undefined);
    };
    const before = received();
    const amount = Number(text);
    void withReloadHeld(() => market.execute(order, setStep))
      .then((filled) => {
        setCancelled(!filled);
        if (!filled) return;
        const got = received() - before;
        toast(
          buy
            ? {
                title: `${row.label} Bought.`,
                sub: `${asset === "usdc" ? money(amount) : `${qty(amount)} ${form.ticker}`}, fee included.`,
                link: true,
              }
            : {
                title: `${row.label} Sold.`,
                sub: `${asset === "usdc" ? `${money(got)} back in ${cash?.name}` : `${qty(got)} ${form.ticker} back`}, fee included.`,
                link: true,
              },
        );
        setText("");
        onDone();
      })
      .catch((error) =>
        toastStopped(error, {
          ticker: form.ticker,
          retry: () => button.current?.click(),
          useStock: () => pickAsset("stock"),
        }),
      )
      .finally(() => setStep(null));
  };

  const assetMenu = !cash ? (
    <span style={{ ...chip, flex: "none", cursor: "default" }}>
      <LogoTile company={form.logo} size={28} shadow={false} />
      <span style={chipLabel}>{form.payLabel}</span>
    </span>
  ) : (
    <span style={{ position: "relative", flex: "none" }}>
      <button
        type="button"
        className="vx-pill"
        aria-expanded={assetOpen}
        aria-label={`${buy ? "Pay with" : "Receive"} ${form.payLabel}, change`}
        onClick={() => setAssetOpen(!assetOpen)}
        style={chip}
      >
        {asset === "usdc" ? (
          <CashLogo cash={cash} />
        ) : (
          <LogoTile company={form.logo} size={28} shadow={false} />
        )}
        <span style={chipLabel}>{form.payLabel}</span>
        <Down />
      </button>
      {assetOpen && (
        <div
          role="group"
          aria-label={buy ? "Pay with" : "Receive"}
          style={{
            position: "absolute",
            top: 46,
            left: 0,
            zIndex: 5,
            width: 230,
            padding: 4,
            display: "flex",
            flexDirection: "column",
            gap: 2,
            boxSizing: "border-box",
            border: "1px solid var(--nav-border)",
            borderRadius: 16,
            background: "var(--popover)",
            color: "var(--popover-foreground)",
            boxShadow: "0 16px 40px rgba(0, 0, 0, 0.35)",
          }}
        >
          {(
            [
              ["usdc", cash.name.toUpperCase(), form.usdcText],
              ["stock", form.ticker, form.stockText],
            ] as const
          ).map(([value, label, balance]) => (
            <button
              key={value}
              type="button"
              className="vx-row"
              aria-pressed={asset === value}
              onClick={() => pickAsset(value)}
              style={{
                ...optionRow,
                minHeight: 44,
                background: asset === value ? "var(--secondary)" : "transparent",
              }}
            >
              {value === "usdc" ? (
                <CashLogo cash={cash} />
              ) : (
                <LogoTile company={form.logo} size={28} shadow={false} />
              )}
              <span style={chipLabel}>{label}</span>
              <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>{balance}</span>
            </button>
          ))}
        </div>
      )}
    </span>
  );

  const verticalChip = (
    <button
      type="button"
      className="vx-pill"
      onClick={() => {
        setPicking(true);
        setQuery("");
      }}
      aria-label={`Change vertical, now ${row.label}`}
      style={{ ...chip, maxWidth: "60%" }}
    >
      <LogoTile company={row.logoKey} size={28} shadow={false} />
      <span
        style={{
          ...chipLabel,
          minWidth: 0,
          overflow: "hidden",
          whiteSpace: "nowrap",
          textOverflow: "ellipsis",
        }}
      >
        {row.label}
      </span>
      <Down />
    </button>
  );

  if (picking)
    return (
      <section className="vx-ticket" aria-label={`${buy ? "Buy" : "Sell"} ${row.label}`}>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 36 }}>
            <h2
              style={{
                margin: 0,
                fontFamily: "var(--font-display)",
                fontSize: 17,
                lineHeight: 1.3,
                fontWeight: 400,
              }}
            >
              Pick A Vertical.
            </h2>
            <button
              type="button"
              className="vx-pill"
              aria-label="Close"
              onClick={() => setPicking(false)}
              style={{
                ...pill,
                marginLeft: "auto",
                width: 36,
                height: 36,
                padding: 0,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--ink-soft)",
              }}
            >
              <X size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
          <div
            className="vx-field"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              height: 44,
              padding: "0 14px",
              boxSizing: "border-box",
              border: "1px solid var(--input)",
              borderRadius: 9999,
              background: "var(--background)",
            }}
          >
            <Search
              size={16}
              strokeWidth={1.75}
              aria-hidden="true"
              style={{ flex: "none", color: "var(--ink-muted)" }}
            />
            <label htmlFor="pick-find" className="vt-sr-only">
              Search verticals
            </label>
            <input
              id="pick-find"
              type="search"
              autoComplete="off"
              placeholder="Search a company or product"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              style={{
                flex: 1,
                minWidth: 0,
                padding: 0,
                border: 0,
                background: "transparent",
                color: "inherit",
                font: "inherit",
                fontSize: 16,
              }}
            />
          </div>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 2,
              maxHeight: 420,
              overflowY: "auto",
            }}
          >
            {choices.map((choice) => (
              <button
                key={choice.id}
                type="button"
                className="vx-row"
                aria-pressed={choice.id === id}
                onClick={() => {
                  setPicking(false);
                  setQuery("");
                  if (!buy) setText("");
                  if (choice.id !== id) router.push(`/trade/${choice.id}`);
                }}
                style={{
                  ...optionRow,
                  minHeight: 48,
                  background: choice.id === id ? "var(--secondary)" : "transparent",
                }}
              >
                <LogoTile company={choice.logoKey} size={28} shadow={false} />
                <span style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                  <span
                    style={{
                      overflow: "hidden",
                      whiteSpace: "nowrap",
                      textOverflow: "ellipsis",
                      fontFamily: "var(--font-mono)",
                      fontSize: 13,
                      letterSpacing: "0.04em",
                    }}
                  >
                    {choice.label}
                  </span>
                  <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>{choice.parent}</span>
                </span>
                <span
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-end",
                    gap: 1,
                  }}
                >
                  <span style={{ fontSize: 13 }}>{choice.priceText}</span>
                  <span style={{ fontSize: 12, color: choice.changeColor }}>
                    {choice.changeText}
                  </span>
                </span>
              </button>
            ))}
            {!choices.length && (
              <p style={{ margin: 0, padding: "12px 8px", fontSize: 14, color: "var(--ink-soft)" }}>
                No match. Try a product, like YouTube.
              </p>
            )}
          </div>
        </div>
      </section>
    );

  return (
    <section className="vx-ticket" aria-label={`${buy ? "Buy" : "Sell"} ${row.label}`}>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            minHeight: 36,
          }}
        >
          <h2
            style={{
              margin: 0,
              fontFamily: "var(--font-display)",
              fontSize: 17,
              lineHeight: 1.3,
              fontWeight: 600,
            }}
          >
            {buy ? "Buy" : "Sell"}
          </h2>
          <button
            type="button"
            className="vx-pill"
            aria-expanded={slipOpen}
            aria-label={`Slippage limit ${slipText}`}
            onClick={() => setSlipOpen(!slipOpen)}
            style={{
              ...pill,
              flex: "none",
              height: 32,
              padding: "0 12px",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              color: "var(--ink-soft)",
            }}
          >
            <Settings2 size={14} strokeWidth={1.75} aria-hidden="true" />
            {slipText}
          </button>
        </div>
        {slipOpen && (
          <div
            role="group"
            aria-label="Slippage limit"
            style={{ display: "flex", alignItems: "center", gap: 4 }}
          >
            <span style={{ marginRight: "auto", fontSize: 13, color: "var(--ink-soft)" }}>
              Slippage
            </span>
            {SLIPS.map((value) => (
              <button
                key={value}
                type="button"
                className="vx-pill"
                aria-pressed={value === slip}
                onClick={() => {
                  setSlip(value);
                  setSlipOpen(false);
                  setCancelled(false);
                }}
                style={{
                  ...pill,
                  height: 30,
                  padding: "0 10px",
                  fontFamily: "var(--font-mono)",
                  fontSize: 11,
                  background: value === slip ? "var(--brand)" : "var(--secondary)",
                  color: value === slip ? "var(--brand-foreground)" : "var(--ink-soft)",
                }}
              >
                {value / 100}%
              </button>
            ))}
          </div>
        )}

        <div className="vx-field vx-ticket-box">
          <div style={boxHead}>
            <label htmlFor="amount" style={{ color: "var(--ink-soft)" }}>
              From
            </label>
            <Balance
              text={
                needsWallet ? (
                  "-"
                ) : loading ? (
                  <Blank look="skel" w={64} h={12} />
                ) : (
                  form.from.balanceText
                )
              }
            />
            {(
              [
                ["50%", form.half],
                ["MAX", form.max],
              ] as const
            ).map(([label, value]) => (
              <button
                key={label}
                type="button"
                className="vx-pill"
                onClick={() => edit(value)}
                style={{
                  ...pill,
                  height: 28,
                  padding: "0 10px",
                  fontFamily: "var(--font-mono)",
                  fontSize: 11,
                  color: "var(--ink-soft)",
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {buy ? assetMenu : verticalChip}
            <input
              id="amount"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              value={text}
              onChange={(event) => {
                const next = amountText(event.target.value, form.decimals);
                if (next !== null) edit(next);
              }}
              style={{
                flex: 1,
                minWidth: 0,
                padding: 0,
                border: 0,
                background: "transparent",
                color: "inherit",
                font: "inherit",
                fontSize: 26,
                fontWeight: 500,
                textAlign: "right",
                fontVariantNumeric: "tabular-nums",
              }}
            />
          </div>
          <span
            style={{
              alignSelf: "flex-end",
              fontSize: 12,
              fontVariantNumeric: "tabular-nums",
              color: "var(--ink-muted)",
            }}
          >
            {form.from.usdText}
          </span>
        </div>

        <div
          style={{
            position: "relative",
            zIndex: 1,
            display: "flex",
            justifyContent: "center",
            margin: "-22px 0",
          }}
        >
          <button
            type="button"
            className="vx-pill"
            aria-label={`Switch to ${buy ? "Sell" : "Buy"}`}
            disabled={old}
            onClick={() => {
              setSide(buy ? "sell" : "buy");
              setText("");
              setAssetOpen(false);
              setCancelled(false);
            }}
            style={{
              ...pill,
              width: 40,
              height: 40,
              padding: 0,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              border: "4px solid var(--card)",
              color: "var(--foreground)",
            }}
          >
            <ArrowDown size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        <div className="vx-ticket-box">
          <div style={boxHead}>
            <span style={{ color: "var(--ink-soft)" }}>To</span>
            <Balance
              text={
                needsWallet ? (
                  "-"
                ) : loading ? (
                  <Blank look="skel" w={40} h={12} />
                ) : (
                  form.to.balanceText
                )
              }
            />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {buy ? verticalChip : assetMenu}
            <span
              aria-live="polite"
              style={{
                flex: 1,
                minWidth: 0,
                overflow: "hidden",
                whiteSpace: "nowrap",
                textOverflow: "ellipsis",
                textAlign: "right",
                fontSize: 26,
                fontWeight: 500,
                fontVariantNumeric: "tabular-nums",
                color: form.to.amountColor,
              }}
            >
              {quoting ? <Blank look="skel" w={96} h={22} /> : stop ? "-" : form.to.amountText}
            </span>
          </div>
          <span
            style={{
              alignSelf: "flex-end",
              fontSize: 12,
              fontVariantNumeric: "tabular-nums",
              color: "var(--ink-muted)",
            }}
          >
            {form.to.usdText}
          </span>
        </div>

        {!stop && (
          <dl
            style={{
              margin: 0,
              padding: "0 2px",
              display: "grid",
              gridTemplateColumns: "minmax(0, 1fr) auto",
              gap: 6,
              fontSize: 13,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {[
              ["Fee 0.5%", form.feeText],
              ["Price Impact", form.impactText],
              ["Minimum Received", form.minText],
              ...(form.referenceText ? [[`${form.ticker} Price`, form.referenceText]] : []),
              ...(form.plusText ? [["You Also Get", form.plusText]] : []),
              ...(form.rentText ? [["One-Time Setup", form.rentText]] : []),
            ].map(([label, value]) => (
              <div key={label} style={{ display: "contents" }}>
                <dt style={{ color: "var(--ink-soft)" }}>{label}</dt>
                <dd
                  style={{
                    margin: 0,
                    textAlign: "right",
                    color:
                      label === "Price Impact" && form.impactHigh
                        ? "var(--destructive)"
                        : undefined,
                  }}
                >
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {form.impactConfirm && !step && (
          <ImpactConfirm
            impactText={form.impactText}
            side={side}
            checked={accepted === acceptKey}
            onChange={(on) => setAccepted(on ? acceptKey : "")}
          />
        )}
        <p
          role={note ? "status" : undefined}
          style={{
            margin: 0,
            padding: "0 2px",
            fontSize: 13,
            lineHeight: 1.45,
            color: "var(--ink-soft)",
          }}
        >
          {note ??
            (needsWallet && !form.paused
              ? "Connect a Solana wallet to see your balance and trade."
              : form.blurb)}
        </p>
        {cancelled && (
          <p
            role="status"
            style={{ margin: 0, fontSize: 13, lineHeight: 1.45, color: "var(--destructive)" }}
          >
            Order cancelled. The price moved past your {slipText} limit. Nothing filled and no money
            moved.
          </p>
        )}
        {jupiter && !step ? (
          <a
            className="vt-btn vt-btn-lg vx-full vx-cta"
            href="https://jup.ag"
            target="_blank"
            rel="noreferrer"
            style={{
              height: 48,
              backgroundColor: "var(--brand)",
              color: "var(--brand-foreground)",
              textDecoration: "none",
            }}
          >
            Get USDC On Jupiter ↗
          </a>
        ) : (
          <button
            type="button"
            className="vt-btn vt-btn-lg vx-full vx-cta"
            ref={button}
            disabled={cta.blocked}
            onClick={submit}
            style={
              step
                ? {
                    height: 48,
                    gap: 8,
                    opacity: 1,
                    backgroundColor: "var(--secondary)",
                    color: "var(--ink-soft)",
                  }
                : { height: 48, backgroundColor: "var(--brand)", color: "var(--brand-foreground)" }
            }
          >
            {step && <span className="vx-spin" aria-hidden="true" />}
            {cta.label}
          </button>
        )}
      </div>
    </section>
  );
}
