"use client";

// The canvas's Earn artboard and its Stake dialog.
import { ChevronRight, Wallet, X } from "lucide-react";
import { type PointerEvent, useCallback, useEffect, useState } from "react";

import { ENV } from "@/env";

import {
  Blank,
  Flash,
  Footer,
  intoView,
  LogoTile,
  Nav,
  PausedTag,
  Tabs,
  toast,
  toastFailed,
  toastStopped,
} from "./chrome";
import { market, useMarket } from "./data/index.ts";
import type { Address, Amount, BackingQuote, Position, Snapshot } from "./data/types.ts";
import { withReloadHeld } from "./release.ts";
import { useHoldReload } from "./release-watch.tsx";
import {
  amountText,
  type EarnRow,
  earnRows,
  estimate,
  heldSets,
  jupiterUrl,
  money,
  stakeForm,
  stakeRequest,
} from "./view.ts";
import { openWallet, useNeedsWallet, useWalletName, useWalletStage } from "./wallet.tsx";

const units = (value: Amount) => Number(value.amount) / 10 ** value.decimals;

// Fees count on five times a second, between market ticks.
function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) setNow(Date.now());
    }, ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export function Ticking({ text }: { text: (ms: number) => string }) {
  return <>{text(useNow(200))}</>;
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="vx-stat">
      <span className="vx-stat-key">{label}</span>
      <span className="vx-stat-value">{children}</span>
    </span>
  );
}

const ctaStyle = {
  height: 52,
  backgroundColor: "var(--brand)",
  color: "var(--brand-foreground)",
} as const;
const right = { display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 1 } as const;
// `.vx-earn-more` shows these from 900px, so they leave `display` to the stylesheet.
const more = { justifyContent: "flex-end", fontSize: 13 } as const;
const outline = {
  padding: "0 16px",
  fontSize: 14,
  background: "transparent",
  borderColor: "var(--nav-border)",
  color: "var(--foreground)",
  textDecoration: "none",
} as const;
const strip = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "12px 16px",
  padding: "14px 16px",
  borderRadius: 18,
} as const;
const stripText = {
  flex: "1 1 220px",
  margin: 0,
  fontSize: 14,
  lineHeight: 1.45,
  color: "var(--ink-soft)",
} as const;

/** A pool row while the market has not answered. */
function BlankPool({ a }: { a: number }) {
  return (
    <div className="vx-earn-grid vx-earn-row" aria-hidden="true">
      <span
        style={{
          display: "grid",
          gridTemplateColumns: "32px minmax(0, 1fr)",
          alignItems: "center",
          gap: 10,
        }}
      >
        <Blank look="skel" w={32} h={32} r={10} />
        <span style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <Blank look="skel" w={a} h={12} />
          <Blank look="skel" w={92} h={10} />
        </span>
      </span>
      <span style={{ justifySelf: "end" }}>
        <Blank look="skel" w={56} h={13} />
      </span>
      <span className="vx-earn-more" style={more}>
        <Blank look="skel" w={52} h={13} />
      </span>
      <span className="vx-earn-more" style={more}>
        <Blank look="skel" w={40} h={13} />
      </span>
      <span style={{ justifySelf: "end" }}>
        <Blank look="skel" w={48} h={15} />
      </span>
      <span />
    </div>
  );
}

export function Earn() {
  const snapshot = useMarket();
  const [open, setOpen] = useState<string | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const rows = snapshot ? earnRows(snapshot).filter((row) => !row.old) : [];
  // The featured pool is the open one paying the most.
  const top = rows.find((row) => !row.paused) ?? rows[0];
  const mine = rows.filter((row) => row.stake);
  // ponytail: one unit for the page, as Portfolio has it.
  const unit = rows.find((row) => row.unit)?.unit;
  const { stage } = useWalletStage();
  // The wallet's own figures: a still outline with no wallet, a shimmer on their way.
  const you = stage === "ready" ? null : stage === "loading" ? "skel" : "ghost";

  return (
    <div className="vx-shell">
      <Nav active="earn" />
      <main className="vx-page">
        <div className="vx-earn">
          <h1 className="vt-sr-only">Liquidity</h1>
          <section
            className="vx-earn-hero"
            aria-labelledby={top ? "pool-title" : undefined}
            aria-label={top ? undefined : "Featured pool"}
            aria-busy={!top}
          >
            <img className="vx-earn-bg only-dark" src="/brand/glow-dark.svg" alt="" />
            <img className="vx-earn-bg only-dark" src="/brand/grid-overlay.svg" alt="" />
            <img className="vx-earn-bg only-light" src="/brand/glow-light.svg" alt="" />
            <span
              style={{
                alignSelf: "center",
                padding: "4px 12px",
                border: "1px solid var(--nav-border)",
                borderRadius: 9999,
                fontSize: 12,
                color: "var(--ink-soft)",
              }}
            >
              Featured Pool
            </span>
            {top ? (
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 10,
                  }}
                >
                  <LogoTile company={top.logo} size={40} shadow={false} />
                  <h2
                    id="pool-title"
                    style={{
                      margin: 0,
                      fontFamily: "var(--font-display)",
                      fontSize: 28,
                      lineHeight: 1.2,
                      fontWeight: 400,
                    }}
                  >
                    {top.name} Pool.
                  </h2>
                </div>
                <p
                  style={{
                    margin: 0,
                    display: "flex",
                    alignItems: "baseline",
                    justifyContent: "center",
                    gap: 8,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  <span
                    style={{
                      fontSize: 44,
                      lineHeight: 1.1,
                      fontWeight: 700,
                      color: "var(--brand)",
                    }}
                  >
                    {top.apyText}
                  </span>
                  <span style={{ fontSize: 16, color: "var(--ink-soft)" }}>APY</span>
                </p>
              </>
            ) : (
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 10,
                  }}
                >
                  <Blank look="skel" w={40} h={40} r={10} />
                  <Blank look="skel" w={190} h={28} />
                </div>
                <Blank look="skel" w={150} h={50} />
              </>
            )}
            <div className="vx-earn-stats">
              <Stat label="Pool TVL">
                {top ? top.tvlText : <Blank look="skel" w={72} h={18} />}
              </Stat>
              <Stat label="Vol 24H">
                {top ? top.vol24Text : <Blank look="skel" w={64} h={18} />}
              </Stat>
              <Stat label="Your Liquidity">
                {top && !you ? (
                  top.stakedUsd
                ) : you === "ghost" ? (
                  // No wallet: the way to one, not a blank that reads as loading (VER-22).
                  <button
                    type="button"
                    onClick={openWallet}
                    style={{
                      padding: 0,
                      border: 0,
                      background: "transparent",
                      cursor: "pointer",
                      font: "inherit",
                      color: "var(--brand)",
                    }}
                  >
                    Connect
                  </button>
                ) : (
                  <Blank look="skel" w={64} h={18} />
                )}
              </Stat>
            </div>
            {top ? (
              <button
                type="button"
                className="vt-btn vt-btn-lg vx-cta"
                onClick={() => setOpen(top.id)}
                style={{
                  alignSelf: "center",
                  height: 48,
                  padding: "0 28px",
                  backgroundColor: "var(--brand)",
                  color: "var(--brand-foreground)",
                }}
              >
                Deposit {top.ticker}
              </button>
            ) : (
              <Blank look="skel" w={170} h={48} r={9999} />
            )}
          </section>

          {(stage === "none" || stage === "connecting") && (
            <section
              aria-label="Your liquidity"
              style={{ ...strip, border: "1px dashed var(--rule)" }}
            >
              <span
                aria-hidden="true"
                style={{
                  display: "grid",
                  placeItems: "center",
                  width: 36,
                  height: 36,
                  borderRadius: 9999,
                  background: "color-mix(in oklab, var(--brand) 12%, transparent)",
                  color: "var(--brand)",
                }}
              >
                <Wallet size={18} strokeWidth={1.75} />
              </span>
              <p style={stripText}>
                Connect a wallet to see your stake, the fees it has earned and its projected yield.
              </p>
              <button
                type="button"
                className="vt-btn vt-btn-md vx-cta"
                onClick={openWallet}
                style={{
                  padding: "0 18px",
                  backgroundColor: "var(--brand)",
                  color: "var(--brand-foreground)",
                }}
              >
                Connect Wallet
              </button>
            </section>
          )}
          {stage === "loading" && (
            <section aria-label="Your liquidity" aria-busy="true" className="vx-earn-you">
              <Stat label="Your Liquidity">
                <Blank look="skel" w={80} h={18} />
              </Stat>
              <Stat label="Fees Earned">
                <Blank look="skel" w={96} h={18} />
              </Stat>
              <Stat label="Projected Annual Yield">
                <Blank look="skel" w={72} h={18} />
              </Stat>
            </section>
          )}
          {stage === "ready" && top && mine.length === 0 && (
            <section aria-label="Your liquidity" style={{ ...strip, background: "var(--card)" }}>
              <p style={stripText}>
                Nothing deposited yet. Hold a stock, deposit it, and earn its trading fees.
              </p>
              {ENV.CLUSTER === "mainnet" && top.wallet === 0 && (
                <a
                  className="vt-btn vt-btn-md vx-outline"
                  href={jupiterUrl(top.mint)}
                  target="_blank"
                  rel="noreferrer"
                  style={outline}
                >
                  Get {top.ticker} On Jupiter ↗
                </a>
              )}
            </section>
          )}
          {stage === "ready" && mine.length > 0 && (
            <section aria-label="Your liquidity" className="vx-earn-you">
              <Stat label="Your Liquidity">
                {money(
                  mine.reduce((total, row) => total + row.staked * row.price, 0),
                  unit,
                )}
              </Stat>
              <Stat label="Fees Earned">
                <span style={{ color: "var(--brand)" }}>
                  <Ticking
                    text={(ms) => {
                      const fees = mine
                        .reduce((total, row) => total + (row.earned(ms) ?? 0) * row.price, 0)
                        .toFixed(6);
                      return unit ? `${fees} ${unit}` : "$" + fees;
                    }}
                  />
                </span>
              </Stat>
              <Stat label="Projected Annual Yield">
                {mine.some((row) => row.apy !== null)
                  ? money(
                      mine.reduce(
                        (total, row) => total + row.staked * row.price * (row.apy ?? 0),
                        0,
                      ),
                      unit,
                    )
                  : "—"}
              </Stat>
            </section>
          )}

          <section
            aria-labelledby="stocks-title"
            aria-busy={!top}
            style={{ display: "flex", flexDirection: "column", minWidth: 0 }}
          >
            <h2
              id="stocks-title"
              style={{
                margin: 0,
                paddingBottom: 8,
                fontFamily: "var(--font-display)",
                fontSize: 22,
                lineHeight: 1.3,
                fontWeight: 400,
              }}
            >
              Deposit A Stock.
            </h2>
            <div className="vx-earn-grid vx-earn-head" aria-hidden="true">
              <span>Stock</span>
              <span style={{ textAlign: "right" }}>Liquidity</span>
              <span className="vx-earn-more" style={{ justifyContent: "flex-end" }}>
                Volume 24H
              </span>
              <span className="vx-earn-more" style={{ justifyContent: "flex-end" }}>
                Fees 24H
              </span>
              <span style={{ textAlign: "right" }}>APY</span>
              <span />
            </div>
            {!top && [64, 56, 72, 60, 68].map((a) => <BlankPool key={a} a={a} />)}
            {rows.map((row) => (
              <button
                key={row.id}
                type="button"
                className="vx-row vx-earn-grid vx-earn-row"
                onClick={() => setOpen(row.id)}
              >
                <span
                  style={{
                    display: "grid",
                    gridTemplateColumns: "32px minmax(0, 1fr)",
                    alignItems: "center",
                    gap: 10,
                    minWidth: 0,
                  }}
                >
                  <LogoTile company={row.logo} size={32} shadow={false} />
                  <span style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                    <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <span
                        style={{
                          fontFamily: "var(--font-mono)",
                          fontSize: 13,
                          letterSpacing: "0.04em",
                        }}
                      >
                        {row.ticker}
                      </span>
                      {row.paused && <PausedTag />}
                    </span>
                    <span style={{ fontSize: 12, whiteSpace: "nowrap", color: "var(--ink-muted)" }}>
                      <Flash
                        value={row.price}
                        text={row.priceText}
                        style={{ padding: "0 2px", borderRadius: 4 }}
                      />{" "}
                      <span style={{ color: row.changeColor }}>{row.changeText}</span>
                    </span>
                  </span>
                </span>
                {/* Your own stake per stock lives in Portfolio and the Stake dialog; this list compares pools. */}
                <span style={right}>
                  <span style={{ fontSize: 13 }}>{row.tvlText}</span>
                  <span
                    className="vx-earn-more"
                    style={{ fontSize: 12, whiteSpace: "nowrap", color: "var(--ink-muted)" }}
                  >
                    {row.tvlTokensText}
                  </span>
                </span>
                <span className="vx-earn-more" style={more}>
                  {row.vol24Text}
                </span>
                <span className="vx-earn-more" style={more}>
                  {row.fees24Text}
                </span>
                <span
                  style={{
                    textAlign: "right",
                    fontSize: 15,
                    fontWeight: 700,
                    color: "var(--brand)",
                  }}
                >
                  {row.apyText}
                </span>
                <ChevronRight
                  size={16}
                  strokeWidth={1.75}
                  aria-hidden="true"
                  style={{ justifySelf: "end", color: "var(--ink-muted)" }}
                />
              </button>
            ))}
          </section>
          <p
            style={{
              margin: 0,
              textAlign: "center",
              fontSize: 13,
              lineHeight: 1.5,
              color: "var(--ink-muted)",
            }}
          >
            The APY is estimated from recent fees. Quiet days pay less.
            <br />
            You get the stock back, plus any leftover verticals. No fee to deposit or withdraw.
          </p>
        </div>
      </main>
      {open && snapshot && <StakeDialog snapshot={snapshot} split={open} onClose={close} />}
      <Footer />
      <Tabs active="earn" />
    </div>
  );
}

/**
 * The canvas's Stake dialog for one Stock's pool. Earn, Trade and Portfolio open it; `mode` is the
 * tab it opens on.
 */
export function StakeDialog({
  snapshot,
  split,
  mode = "stake",
  onClose,
}: {
  snapshot: Snapshot;
  split: Address;
  mode?: "stake" | "unstake";
  onClose: () => void;
}) {
  const row = earnRows(snapshot).find((each) => each.id === split);
  const openMarket = row?.id;
  useEffect(() => (openMarket ? market.readStakeStats?.(openMarket) : undefined), [openMarket]);
  const cash = snapshot.wallet ? units(snapshot.wallet.usdc) : 0;
  // A new object only when this pool trades or on the 30s poll: what the quote reads.
  const pool = snapshot.splits.find((each) => each.id === split);
  const held = snapshot.positions.filter((each) => each.split === split);
  return row ? (
    <StakeSheet
      row={row}
      cash={cash}
      at={snapshot.at}
      pool={pool}
      held={held}
      // A market a newer one replaced can only be left.
      mode={row.old ? "unstake" : mode}
      onClose={onClose}
    />
  ) : null;
}

function StakeSheet({
  row,
  cash,
  at,
  pool,
  held,
  mode,
  onClose,
}: {
  row: EarnRow;
  cash: number;
  at: number;
  pool: Snapshot["splits"][number] | undefined;
  held: Position[];
  mode: "stake" | "unstake";
  onClose: () => void;
}) {
  const [staking, setStaking] = useState(mode === "stake");
  const [text, setText] = useState("");
  const [barAt, setBarAt] = useState<number | null>(null);
  const [step, setStep] = useState<"busy" | "sign" | "sent" | null>(null);
  const walletName = useWalletName();
  const [cancelled, setCancelled] = useState(false);
  // `own` is the withdrawal without the verticals held, `quote` as the box below is ticked.
  const [quoted, setQuoted] = useState<{
    key: string;
    own: BackingQuote;
    quote: BackingQuote;
  } | null>(null);
  const [useHeld, setUseHeld] = useState(false);
  // A reload would close the dialog and lose its amount, so a new release waits (VER-134).
  useHoldReload(true);
  const needsWallet = useNeedsWallet();
  // Connected, and its balances not read yet.
  const loading = useWalletStage().stage === "loading";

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

  const amount = Number(text) || 0;
  const request = stakeRequest(row, staking, amount);
  const balances = row.labels.map(
    (_, i) =>
      held.find((each) => each.vertical === i)?.tokens ?? { amount: BigInt(0), decimals: 6 },
  );
  const key = request
    ? `${request.action} ${request.amount} ${useHeld ? balances.map((each) => each.amount).join() : ""}`
    : "";
  // Quoted again as the amount changes and as the pool moves.
  useEffect(() => {
    if (!request) return;
    let live = true;
    void (async () => {
      try {
        const own = await market.quote(request);
        const sets = useHeld ? heldSets(row, own, balances) : null;
        const quote = sets ? await market.quote({ ...request, receipts: sets.receipts }) : own;
        if (live) setQuoted({ key, own, quote });
      } catch {
        // No quote, no order: the form waits for the next one.
        if (live) setQuoted(null);
      }
    })();
    return () => {
      live = false;
    };
    // `key` stands for `request`, `useHeld` and `balances`, which are new objects every render.
  }, [key, pool]);
  const last = request && quoted?.key === key ? quoted : null;
  const quote = last?.quote ?? null;
  // What using the verticals held would do, so the choice shows it before it is ticked.
  const sets = last && !staking ? heldSets(row, last.own, balances) : null;
  const uses = useHeld ? sets : null;
  const form = stakeForm({
    row,
    staking,
    amount,
    cash,
    quote,
    held: held.map((each) => each.vertical),
    uses,
    // Devnet's test Stocks trade nowhere else.
    buy: market.buyStock ? "here" : ENV.CLUSTER === "mainnet" ? "jupiter" : "nowhere",
  });
  // No fees in the last 24H leave nothing to project.
  const est = row.apy === null ? null : estimate(row.apy, form.estUsd, at, row.unit);
  const shown = est?.bars[barAt ?? 11];
  const cta =
    step === "sign"
      ? { label: `Approve In ${walletName ?? "Your Wallet"}`, blocked: true, action: null }
      : step
        ? { label: "Confirming", blocked: true, action: null }
        : row.paused
          ? form.cta
          : needsWallet
            ? { label: "Connect Wallet", blocked: false, action: "connect" as const }
            : loading
              ? {
                  label: Number(text) > 0 ? "Checking Balance" : "Enter An Amount",
                  blocked: true,
                  action: null,
                }
              : form.cta;
  const set = (value: number) => setText(String(Number(value.toFixed(8))));

  const run = () => {
    if (cta.action === "connect") {
      onClose();
      openWallet();
      return;
    }
    if (cta.action === "buy") {
      if (!market.buyStock) return;
      try {
        market.buyStock(row.id, BigInt(10 ** row.decimals));
      } catch {
        // The price moved past the USDC left since the button showed it.
        toastFailed();
        return;
      }
      toast({
        title: `${row.ticker} Bought.`,
        sub: `1 ${row.ticker}. Now you can deposit it.`,
        link: false,
      });
      return;
    }
    if (cta.action !== "send" || !request) return;
    setStep("busy");
    setCancelled(false);
    // Numbers stay out of the title: Hubot Sans slashes its zeros.
    const title = `${row.ticker} ${staking ? "Deposited." : "Back In Your Wallet."}`;
    const sub = form.doneText;
    void withReloadHeld(() =>
      market.execute(uses ? { ...request, receipts: uses.receipts } : request, setStep),
    )
      .then((filled) => {
        setCancelled(!filled);
        if (!filled) return;
        toast({
          title,
          sub,
          link: true,
          tx: filled.signature,
        });
        onClose();
      })
      .catch((error) => toastStopped(error, { ticker: row.ticker, moved: "tokens" }))
      .finally(() => setStep(null));
  };

  // One handler for the whole row: a finger can drag across the months as a mouse does.
  const pointBar = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const month = Math.floor(((event.clientX - box.left) / box.width) * 12);
    setBarAt(Math.min(Math.max(month, 0), 11));
  };

  return (
    <div>
      <button type="button" className="vx-scrim" aria-label="Close" onClick={onClose} />
      <div className="vx-sheet" role="dialog" aria-modal="true" aria-labelledby="stake-title">
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "32px minmax(0, 1fr) auto 44px",
            alignItems: "center",
            gap: 10,
            padding: "10px 8px 10px 16px",
          }}
        >
          <LogoTile company={row.logo} size={32} shadow={false} />
          <h2
            id="stake-title"
            style={{
              margin: 0,
              fontFamily: "var(--font-mono)",
              fontSize: 16,
              fontWeight: 400,
              letterSpacing: "0.04em",
            }}
          >
            {row.ticker}
          </h2>
          <span style={{ ...right, gap: 0, fontVariantNumeric: "tabular-nums" }}>
            <span style={{ fontSize: 20, fontWeight: 700, color: "var(--brand)" }}>
              {row.apyText}
            </span>
            <span style={{ fontSize: 11, color: "var(--ink-muted)" }}>APY</span>
          </span>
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
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              gap: 12,
              fontSize: 13,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <span style={{ color: "var(--ink-muted)" }}>Pool TVL</span>
            <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
              <span style={{ fontSize: 15, fontWeight: 500 }}>{row.tvlText}</span>
              <span style={{ color: "var(--ink-muted)" }}>{row.tvlTokensText}</span>
            </span>
          </div>
          {est && shown ? (
            <section aria-label="Earnings estimate" className="vx-est">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 12,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                    {form.estLabel} · {est.nowText}
                  </span>
                  <span style={{ fontSize: 16, fontWeight: 500 }}>{est.stakeText}</span>
                </span>
                <span style={{ ...right, gap: 2 }}>
                  <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                    Est. by {shown.endText}
                  </span>
                  <span style={{ fontSize: 20, fontWeight: 700, color: "var(--brand)" }}>
                    {shown.gainText}
                  </span>
                  <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                    {shown.balanceText} balance
                  </span>
                </span>
              </div>
              <div
                className="vx-est-bars"
                role="img"
                aria-label={`Estimated fees over 12 months, rising to ${est.bars[11]!.gainText}`}
                onPointerDown={pointBar}
                onPointerMove={pointBar}
                // A lifted finger also "leaves", and should keep the month it chose.
                onPointerLeave={(event) => event.pointerType !== "touch" && setBarAt(null)}
              >
                {est.bars.map((bar, i) => (
                  <span key={i} className="vx-est-col">
                    <span
                      className="vx-est-fill"
                      data-state={
                        barAt === null || i < barAt ? "past" : i === barAt ? "on" : "ahead"
                      }
                      style={{ height: `${bar.h}%` }}
                    />
                  </span>
                ))}
              </div>
            </section>
          ) : (
            <p style={{ margin: 0, textAlign: "center", fontSize: 13, color: "var(--ink-muted)" }}>
              No fees in the last 24H, so there is no estimate yet.
            </p>
          )}
          <div
            role="group"
            aria-label="Deposit or withdraw"
            style={{
              display: row.old ? "none" : "grid",
              gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
              borderRadius: 9999,
              background: "var(--secondary)",
            }}
          >
            {[true, false].map((mode) => {
              const active = mode === staking;
              return (
                <button
                  key={String(mode)}
                  type="button"
                  className="vx-pill"
                  aria-pressed={active}
                  onClick={() => {
                    setStaking(mode);
                    setText("");
                    setCancelled(false);
                    setUseHeld(false);
                  }}
                  style={{
                    height: 44,
                    border: 0,
                    borderRadius: 9999,
                    cursor: "pointer",
                    fontFamily: "var(--font-display)",
                    fontSize: 15,
                    fontWeight: 600,
                    background: active ? "var(--brand)" : "transparent",
                    color: active ? "var(--brand-foreground)" : "var(--ink-soft)",
                  }}
                >
                  {mode ? "Deposit" : "Withdraw"}
                </button>
              );
            })}
          </div>
          <div
            className="vx-field"
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              padding: "12px 14px",
              border: "1px solid var(--input)",
              borderRadius: 18,
              background: "var(--card)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 13,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              <label htmlFor="stake-amount" style={{ color: "var(--ink-soft)" }}>
                {staking ? "Deposit" : "Withdraw"}
              </label>
              <span style={{ marginLeft: "auto", color: "var(--ink-muted)" }}>
                {needsWallet ? (
                  "-"
                ) : loading ? (
                  <Blank look="skel" w={96} h={12} />
                ) : (
                  form.availableText
                )}
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span
                style={{ fontFamily: "var(--font-mono)", fontSize: 14, letterSpacing: "0.04em" }}
              >
                {row.ticker}
              </span>
              <input
                id="stake-amount"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                value={text}
                onChange={(event) => {
                  const next = amountText(event.target.value, row.decimals);
                  if (next === null) return;
                  setText(next);
                  setCancelled(false);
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
                fontSize: 13,
                fontVariantNumeric: "tabular-nums",
                color: "var(--ink-muted)",
              }}
            >
              {money(amount * row.price, row.unit)}
            </span>
            <div
              role="group"
              aria-label="Amount"
              style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 6 }}
            >
              {[0.25, 0.5, 0.75, 1].map((share) => (
                <button
                  key={share}
                  type="button"
                  className="vx-pill"
                  onClick={() => set(form.available * share)}
                  style={{
                    height: 32,
                    padding: 0,
                    border: 0,
                    borderRadius: 9999,
                    cursor: "pointer",
                    fontFamily: "var(--font-mono)",
                    fontSize: 11,
                    background: "var(--secondary)",
                    color: "var(--ink-soft)",
                  }}
                >
                  {share === 1 ? "MAX" : `${share * 100}%`}
                </button>
              ))}
            </div>
          </div>
          {sets && (
            <label
              style={{
                display: "grid",
                gridTemplateColumns: "20px minmax(0, 1fr)",
                alignItems: "start",
                gap: 10,
                padding: "12px 14px",
                boxSizing: "border-box",
                border: "1px solid var(--input)",
                borderRadius: 18,
                background: "var(--card)",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={useHeld}
                disabled={!!step}
                onChange={(event) => {
                  setUseHeld(event.target.checked);
                  setCancelled(false);
                }}
                style={{
                  width: 18,
                  height: 18,
                  margin: "1px 0 0",
                  accentColor: "var(--brand)",
                }}
              />
              <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                <span style={{ fontSize: 14 }}>Use verticals you hold</span>
                <span style={{ fontSize: 13, lineHeight: 1.4, color: "var(--ink-muted)" }}>
                  Use {sets.usesList}, get {sets.moreText} more.
                </span>
              </span>
            </label>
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
                <dd style={{ margin: 0, textAlign: "right", color: line.color }}>{line.value}</dd>
              </div>
            ))}
          </dl>
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.45, color: "var(--ink-soft)" }}>
            {staking && !row.paused && !needsWallet && !loading && row.wallet <= 0
              ? `You deposit ${row.ticker} itself. This wallet has none yet.`
              : form.explain}
          </p>
          <p style={{ margin: 0, fontSize: 12, lineHeight: 1.45, color: "var(--ink-muted)" }}>
            APY comes from trading fees. It falls as more people deposit. Mix loss can outweigh
            fees. The issuer can pause or move tokens. No floor.
          </p>
          {cancelled && (
            <p
              role="status"
              ref={intoView}
              style={{ margin: 0, fontSize: 13, lineHeight: 1.45, color: "var(--destructive)" }}
            >
              Cancelled. The price moved too much. Nothing moved.
            </p>
          )}
        </div>
        <div className="vx-sheet-foot">
          {cta.action === "jupiter" ? (
            <a
              className="vt-btn vt-btn-lg vx-full vx-cta"
              href={jupiterUrl(row.mint)}
              target="_blank"
              rel="noreferrer"
              style={ctaStyle}
            >
              {cta.label}
            </a>
          ) : (
            <button
              type="button"
              className="vt-btn vt-btn-lg vx-full vx-cta"
              disabled={cta.blocked}
              onClick={run}
              style={ctaStyle}
            >
              {cta.label}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
