"use client";

// The canvas's Nav (Top Bar) and Tabs (Bottom Tabs) artboards, and the pieces every screen shares.
import {
  ArrowRight,
  ChartPie,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleEllipsis,
  CircleX,
  Coins,
  Compass,
  Info,
  Moon,
  Rocket,
  Search,
  Sun,
  Trophy,
  Wallet,
  X,
} from "lucide-react";
import { useTheme } from "next-themes";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type CSSProperties, useEffect, useState, useSyncExternalStore } from "react";

import { ENV } from "@/env";

import { isSample, useMarket } from "./data/index.ts";
import { logoFile, logoFill } from "./logos.ts";
import { seasonPolicy } from "./season-0/policy.ts";
import { useHoldReload } from "./release-watch.tsx";
import { current, money, search, type VerticalRow, verticalRows } from "./view.ts";
import { WalletButton } from "./wallet.tsx";
import { solscanTxUrl } from "./wallets.ts";

export function LogoTile({
  company,
  size,
  shadow = true,
}: {
  company: string;
  size: number;
  shadow?: boolean;
}) {
  const inner = size * logoFill(company);
  return (
    <span
      className={shadow ? "vt-tile vt-tile-shadow" : "vt-tile"}
      style={{ width: size, height: size, borderRadius: size / 4 }}
    >
      <img src={`/logos/${logoFile(company)}`} alt="" style={{ width: inner, height: inner }} />
    </span>
  );
}

/** Text that flashes green or red when it changes, by which way the value moved. */
export function Flash({
  value,
  text,
  style,
}: {
  value: number;
  text: string;
  style?: CSSProperties;
}) {
  const [last, setLast] = useState({ value, text, dir: 0, n: 0 });
  if (text !== last.text)
    setLast({ value, text, dir: Math.sign(value - last.value), n: last.n + 1 });
  const flash = last.dir > 0 ? "vx-flash-up" : last.dir < 0 ? "vx-flash-down" : undefined;
  // A new key remounts the span, which replays the animation.
  return (
    <span key={last.n} className={flash} style={style}>
      {text}
    </span>
  );
}

type Notice = {
  title: string;
  sub: string;
  /** A View link to the Portfolio, for an order that filled. */
  link: boolean;
  /** The order's transaction, linked on Solscan, once it was sent (VER-19). */
  tx?: string | null;
  /** An order that stopped: `fail` shows a red X, `info` a grey i, in place of the logo. */
  kind?: "fail" | "info";
  action?: { label: string; run: () => void };
};
let notice: Notice | null = null;
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
const noticeListeners = new Set<() => void>();
const tellNotice = () => noticeListeners.forEach((listener) => listener());
const subscribeNotice = (listener: () => void) => {
  noticeListeners.add(listener);
  return () => noticeListeners.delete(listener);
};

const dismissNotice = () => {
  clearTimeout(noticeTimer);
  notice = null;
  tellNotice();
};

/** One short-lived notification at a time; the Top Bar shows it for four seconds, six with a button. */
export function toast(next: Notice) {
  notice = next;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(dismissNotice, next.action || next.tx ? 6000 : 4000);
  tellNotice();
}

/** An order that failed before it landed, as when what it pays with is gone by then. */
export const toastFailed = (moved: "money" | "tokens" = "money", tx?: string) =>
  toast({
    title: "Order Failed.",
    sub: `It did not go through. Nothing filled and no ${moved} moved.`,
    link: false,
    kind: "fail",
    tx,
  });

/** A ref that brings what just showed into view: a long list in a sheet can leave it below the fold. */
export const intoView = (node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest" });

/**
 * Why an order stopped before it filled, by the `code` Real mode's `execute` throws (`OrderStop`).
 * `retry` sends it again; `useStock` switches a USDC or Test USD order to the Stock.
 */
export function toastStopped(
  error: unknown,
  {
    ticker,
    moved,
    retry,
    useStock,
  }: {
    ticker: string;
    moved?: "money" | "tokens";
    retry?: () => void;
    useStock?: () => void;
  },
) {
  const { code, signature } = (error ?? {}) as { code?: unknown; signature?: string };
  const notSent = "Order Not Sent.";
  if (code === "declined")
    return toast({
      title: "Order Cancelled.",
      sub: "You declined it in your wallet. Nothing moved.",
      link: false,
      kind: "info",
    });
  if (code === "blocked")
    return toast({
      title: notSent,
      sub: "Your wallet blocked it: the price moved past your limit, so it would fail. Check the new price and try again.",
      link: false,
      kind: "fail",
      action: retry && { label: "Retry", run: retry },
    });
  if (code === "wallet_failed")
    return toast({
      title: notSent,
      sub: "Your wallet could not sign it. Nothing moved. Try again.",
      link: false,
      kind: "fail",
      action: retry && { label: "Retry", run: retry },
    });
  if (code === "quote_expired" || code === "blockhash_expired")
    return toast({
      title: notSent,
      sub: "The price kept moving before you signed. Check the new price and try again.",
      link: false,
      kind: "fail",
      action: retry && { label: "Retry", run: retry },
    });
  if (code === "simulation_failed")
    return toast({
      title: notSent,
      sub: "It would fail on Solana, so your wallet did not open. Nothing moved.",
      link: false,
      kind: "fail",
    });
  if (code === "no_route")
    return toast({
      title: "No Route Right Now.",
      sub: `USDC cannot reach ${ticker} at the moment. Pay with ${ticker}, or try again later.`,
      link: false,
      kind: "fail",
      action: useStock && { label: `Use ${ticker}`, run: useStock },
    });
  if (code === "no_price" || code === "no_payout")
    return toast({
      title: notSent,
      sub:
        code === "no_price"
          ? "Test USD isn't available right now. Nothing moved."
          : "Not enough Test USD to pay you. Nothing sold.",
      link: false,
      kind: "fail",
      action: useStock && { label: `Use ${ticker}`, run: useStock },
    });
  // ponytail: an order lost after it was sent (the tx channel itself failing) lands here too, though
  // it may have filled. The tracker resumes on its own; split this out if it shows up in practice.
  console.error("Order stopped:", error);
  toastFailed(moved, signature);
}

/** Every vertical in the market, or none before the market starts in the browser. */
/** Shimmers while a value loads; a still outline while there is no wallet to read it from. */
export type Look = "skel" | "ghost";

/** A pool's Paused tag, beside its ticker. */
export function PausedTag() {
  return (
    <span
      style={{
        padding: "1px 7px",
        borderRadius: 9999,
        fontFamily: "var(--font-sans)",
        fontSize: 11,
        lineHeight: "16px",
        letterSpacing: 0,
        background: "var(--secondary)",
        color: "var(--ink-soft)",
      }}
    >
      Paused
    </span>
  );
}

/** A value not here yet, drawn at about its own size. */
export function Blank({ look, w, h, r }: { look: Look; w?: number; h: number; r?: number }) {
  return (
    <span
      className={`vx-${look}`}
      aria-hidden="true"
      style={{ width: w, height: h, borderRadius: r }}
    />
  );
}

export function useRows() {
  const snapshot = useMarket();
  return { snapshot, rows: snapshot ? verticalRows(current(snapshot.splits)) : [] };
}

type Tab = "discover" | "earn" | "portfolio" | "leaderboard" | "launch";

// Launch waits under More (canvas V132): the bar keeps its room for Season 0's Leaderboard.
const TABS = [
  { id: "discover", href: "/", label: "Discover", Icon: Compass },
  { id: "earn", href: "/earn", label: "Liquidity", Icon: Coins },
  { id: "portfolio", href: "/portfolio", label: "Portfolio", Icon: ChartPie },
  { id: "leaderboard", href: "/leaderboard", label: "Leaderboard", Icon: Trophy },
] as const;

const tabColor = (id: Tab, active?: Tab) => (id === active ? "var(--brand)" : "var(--ink-soft)");

const pill: CSSProperties = {
  padding: "4px 8px",
  borderRadius: 9999,
  background: "color-mix(in oklab, var(--brand) 14%, transparent)",
  fontFamily: "var(--font-sans)",
  fontSize: 10,
  lineHeight: 1,
  fontWeight: 700,
  color: "var(--brand)",
  textTransform: "uppercase",
  whiteSpace: "nowrap",
};

/** More's menu or sheet: open or not, closed by Escape. */
function useMore() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open]);
  return [open, setOpen] as const;
}

const subscribeResize = (callback: () => void) => {
  addEventListener("resize", callback);
  return () => removeEventListener("resize", callback);
};

function Mark() {
  return (
    <svg width="26" height="28" viewBox="-23.98 22.54 44.08 46.73" aria-hidden="true">
      <g transform="rotate(28)">
        <rect x="0" y="35.5" width="5.6" height="16.5" rx="1.23" fill="var(--mark-1)" />
        <rect x="7.8" y="43.4" width="5.2" height="11.8" rx="1.14" fill="var(--mark-2)" />
        <rect x="15.2" y="50" width="4.8" height="8.4" rx="1.06" fill="var(--mark-3)" />
        <rect x="22.2" y="13" width="8.2" height="50" rx="1.8" fill="var(--whole)" />
      </g>
    </svg>
  );
}

function BackButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      className="vt-btn vt-btn-icon vt-btn-md vx-mobile"
      aria-label="Back"
      // A link opened directly has nowhere to go back to.
      onClick={() => (history.length > 1 ? router.back() : router.push("/"))}
    >
      <ChevronLeft strokeWidth={1.75} />
    </button>
  );
}

function ThemeButton() {
  const { resolvedTheme, setTheme } = useTheme();
  return (
    <button
      type="button"
      className="vt-btn vt-btn-icon vt-btn-md"
      aria-label="Toggle light and dark theme"
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
    >
      <Sun className="only-light" strokeWidth={1.75} />
      <Moon className="only-dark" strokeWidth={1.75} />
    </button>
  );
}

// Enough bars to run past the widest screen; the strip clips the rest.
const TICKER_BLANKS = Array.from(
  { length: 40 },
  (_, i) => [64, 52, 70, 58, 66, 48, 72, 56, 62, 54][i % 10]!,
);

function Ticker({ rows }: { rows: VerticalRow[] }) {
  if (rows.length === 0)
    return (
      <div className="vx-ticker" aria-hidden="true">
        <div
          className="vx-ticker-view"
          style={{ display: "flex", alignItems: "center", gap: 24, padding: "0 12px" }}
        >
          {TICKER_BLANKS.map((w, i) => (
            <Blank key={i} look="skel" w={w} h={10} />
          ))}
        </div>
      </div>
    );
  // Twice over, so the strip loops without a gap.
  return (
    <div className="vx-ticker" aria-hidden="true">
      <div className="vx-ticker-view">
        <div className="vx-ticker-track">
          {[...rows, ...rows].map((row, i) => (
            <Link key={i} className="vx-ticker-item" tabIndex={-1} href={`/trade/${row.id}`}>
              <span
                style={{
                  fontFamily: "var(--font-mono)",
                  letterSpacing: "0.04em",
                  color: "var(--ink-soft)",
                }}
              >
                {row.label}
              </span>
              <Flash
                value={row.price}
                text={row.priceText}
                style={{ padding: "0 3px", borderRadius: 4 }}
              />
              <span style={{ color: row.changeColor }}>{row.changeText}</span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

function SearchResult({ row, onPick }: { row: VerticalRow; onPick: () => void }) {
  return (
    <Link
      className="vx-row"
      href={`/trade/${row.id}`}
      onClick={onPick}
      style={{
        display: "grid",
        gridTemplateColumns: "32px minmax(0, 1fr) auto",
        alignItems: "center",
        gap: 10,
        minHeight: 52,
        padding: 8,
        boxSizing: "border-box",
        borderRadius: 12,
      }}
    >
      <LogoTile company={row.logoKey} size={32} shadow={false} />
      <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 14, letterSpacing: "0.04em" }}>
          {row.label}
        </span>
        <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>{row.parent}</span>
      </span>
      <span
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-end",
          gap: 2,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <Flash
          value={row.price}
          text={row.priceText}
          style={{ padding: "0 4px", borderRadius: 6, fontSize: 15, fontWeight: 500 }}
        />
        <span style={{ fontSize: 13, color: row.changeColor }}>{row.changeText}</span>
      </span>
    </Link>
  );
}

export function Nav({ active, back }: { active?: Tab; back?: boolean }) {
  const { snapshot, rows } = useRows();
  const [query, setQuery] = useState("");
  const wide = useSyncExternalStore(
    subscribeResize,
    () => innerWidth >= 1200,
    () => false,
  );
  const shown = useSyncExternalStore(
    subscribeNotice,
    () => notice,
    () => null,
  );
  const searching = query.trim().length > 0;
  // A reload would lose what was typed, so a new release waits (VER-134).
  useHoldReload(searching);
  const found = searching ? search(rows, query) : [];
  const clear = () => setQuery("");
  return (
    <>
      {isSample && (
        <p className="vx-banner" style={{ margin: 0 }}>
          Sample data. Prices, balances and trades are simulated.
        </p>
      )}
      <header
        style={{
          width: "100%",
          boxSizing: "border-box",
          borderBottom: "1px solid var(--rule)",
          background: "var(--background)",
        }}
      >
        <Ticker rows={rows} />
        <nav aria-label="Account" className="vx-bar">
          {/* On a phone the back button takes the mark's place, so the search keeps its room. */}
          {back ? (
            <BackButton />
          ) : (
            <Link
              className="vx-mobile"
              href="/"
              aria-label="Verticals"
              style={{ display: "block", flex: "none", padding: "6px 2px" }}
            >
              <Mark />
            </Link>
          )}
          <Link
            className="vx-desktop"
            href="/"
            aria-label="Verticals"
            style={{ padding: "10px 0" }}
          >
            <img className="only-light" src="/logo-light.svg" alt="" style={{ height: 24 }} />
            <img className="only-dark" src="/logo-dark.svg" alt="" style={{ height: 24 }} />
          </Link>
          <div className="vx-desktop" style={{ gap: 4 }}>
            {TABS.map((tab) => (
              <Link
                key={tab.id}
                className="vx-tab"
                href={tab.href}
                aria-current={tab.id === active ? "page" : undefined}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "12px 14px",
                  fontFamily: "var(--font-display)",
                  fontSize: 16,
                  whiteSpace: "nowrap",
                  color: tabColor(tab.id, active),
                }}
              >
                {tab.label}
                {tab.id === "leaderboard" && (
                  <span className="vx-soon" style={pill}>
                    Season 0
                  </span>
                )}
              </Link>
            ))}
            <MoreMenu active={active} />
          </div>
          <div className="vx-nav-find">
            <label
              className="vx-field vx-nav-search"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                height: 44,
                padding: "0 12px",
                boxSizing: "border-box",
                border: "1px solid var(--input)",
                borderRadius: 9999,
                background: "var(--card)",
                color: "var(--ink-muted)",
              }}
            >
              <Search size={16} strokeWidth={1.75} aria-hidden="true" style={{ flex: "none" }} />
              <span className="vt-sr-only">Search verticals and stocks</span>
              <input
                type="search"
                autoComplete="off"
                placeholder={wide ? "Search a company or product" : "Search"}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                style={{
                  flex: 1,
                  width: "100%",
                  minWidth: 0,
                  padding: 0,
                  border: 0,
                  background: "transparent",
                  color: "var(--foreground)",
                  font: "inherit",
                }}
              />
            </label>
            {searching && (
              <section className="vx-nav-results" aria-label="Search results">
                {found.map((row) => (
                  <SearchResult key={row.id} row={row} onPick={clear} />
                ))}
                {found.length === 0 && (
                  <p
                    style={{
                      margin: 0,
                      padding: "16px 0",
                      textAlign: "center",
                      fontSize: 15,
                      color: "var(--ink-soft)",
                    }}
                  >
                    No match. Try a product, like YouTube.
                  </p>
                )}
              </section>
            )}
          </div>
          <div
            style={{
              flex: "none",
              marginLeft: "auto",
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            {isSample ? (
              <Link
                className="vt-btn vt-btn-md vx-outline"
                href="/portfolio"
                style={{
                  padding: "0 16px",
                  fontFamily: "var(--font-sans)",
                  fontSize: 15,
                  background: "transparent",
                  borderColor: "var(--nav-border)",
                  color: "var(--foreground)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <span className="vx-desktop">
                  <Wallet size={16} strokeWidth={1.75} />
                </span>
                {snapshot?.totalUsd != null && money(snapshot.totalUsd)}
              </Link>
            ) : (
              <WalletButton />
            )}
            <ThemeButton />
          </div>
        </nav>
        {active !== "leaderboard" && <SeasonBanner />}
        {searching && (
          <button type="button" className="vx-scrim" aria-label="Close search" onClick={clear} />
        )}
        {/* A notice would sit on top of the search results. */}
        {shown && !searching && (
          <div
            // ph-no-capture: the Solscan link names the transaction, and so the wallet.
            className="vx-toast ph-no-capture"
            role="status"
            style={{
              display: "grid",
              // Each link or button after the text takes a column of its own, on the one row.
              gridTemplateColumns: "28px minmax(0, 1fr)",
              gridAutoFlow: "column",
              alignItems: "center",
              gap: 10,
              padding: "10px 14px",
              border: "1px solid var(--nav-border)",
              borderRadius: 22,
              background: "var(--popover)",
              color: "var(--popover-foreground)",
            }}
          >
            <span
              aria-hidden="true"
              style={{
                display: "grid",
                placeItems: "center",
                width: 28,
                height: 28,
                color: shown.kind === "fail" ? "var(--destructive)" : "var(--ink-soft)",
              }}
            >
              {shown.kind === "fail" ? (
                <CircleX size={22} strokeWidth={1.75} />
              ) : shown.kind === "info" ? (
                <Info size={22} strokeWidth={1.75} />
              ) : (
                <Mark />
              )}
            </span>
            <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
              <span style={{ fontFamily: "var(--font-display)", fontSize: 15, fontWeight: 400 }}>
                {shown.title}
              </span>
              <span style={{ fontSize: 13, lineHeight: 1.35, color: "var(--ink-soft)" }}>
                {shown.sub}
              </span>
            </span>
            {shown.link && (
              <Link
                href="/portfolio"
                style={{
                  display: "flex",
                  alignItems: "center",
                  minHeight: 44,
                  padding: "0 4px",
                  fontFamily: "var(--font-display)",
                  fontSize: 14,
                  color: "var(--brand)",
                }}
              >
                View
              </Link>
            )}
            {shown.tx && (
              <a
                href={solscanTxUrl(shown.tx, ENV.CLUSTER)}
                target="_blank"
                rel="noreferrer"
                aria-label="View the transaction on Solscan"
                style={{
                  display: "flex",
                  alignItems: "center",
                  minHeight: 44,
                  padding: "0 4px",
                  fontFamily: "var(--font-display)",
                  fontSize: 14,
                  color: "var(--brand)",
                  whiteSpace: "nowrap",
                }}
              >
                Solscan ↗
              </a>
            )}
            {shown.action && (
              <button
                type="button"
                onClick={() => {
                  shown.action!.run();
                  dismissNotice();
                }}
                style={{
                  minHeight: 44,
                  padding: "0 4px",
                  border: 0,
                  background: "transparent",
                  cursor: "pointer",
                  fontFamily: "var(--font-display)",
                  fontSize: 14,
                  color: "var(--brand)",
                }}
              >
                {shown.action.label}
              </button>
            )}
          </div>
        )}
      </header>
    </>
  );
}

/** The landing page's footer links, under every page. */
export function Footer() {
  return (
    <footer className="vx-foot">
      <div className="vx-foot-in">
        <Link href="/" aria-label="Verticals home" style={{ alignSelf: "flex-start" }}>
          <img
            className="only-light"
            src="/logo-light.svg"
            alt=""
            style={{ display: "block", height: 20 }}
          />
          <img
            className="only-dark"
            src="/logo-dark.svg"
            alt=""
            style={{ display: "block", height: 20 }}
          />
        </Link>
        <div className="vx-foot-links">
          <a href="https://docs.verticals.trade/introduction-to-verticals">Docs</a>
          <a href="https://x.com/VerticalsTrade">@VerticalsTrade</a>
          <a href="https://www.coingecko.com/" target="_blank" rel="noopener noreferrer">
            Prices by CoinGecko
          </a>
          <span>© 2026 Verticals</span>
        </div>
      </div>
    </footer>
  );
}

/** An address with nothing at it: the header, one line, and the way back to Discover (VER-12). */
export function Missing({ what }: { what: string }) {
  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <Nav back />
      <main className="vx-launch-copy" style={{ flex: 1, justifyContent: "center", gap: 16 }}>
        <h1
          style={{
            margin: 0,
            fontFamily: "var(--font-display)",
            fontSize: "clamp(30px, 4vw, 48px)",
            lineHeight: 1.15,
            fontWeight: 400,
          }}
        >
          {what} Not Found.
        </h1>
        <p style={{ margin: 0, fontSize: 16, color: "var(--ink-soft)" }}>
          Check the address, or pick one on Discover.
        </p>
        <Link
          href="/"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            paddingBottom: 2,
            borderBottom: "1px solid var(--foreground)",
            fontFamily: "var(--font-display)",
            fontSize: 17,
            lineHeight: 1,
          }}
        >
          Back To Discover
          <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
        </Link>
      </main>
      <Footer />
    </div>
  );
}

// The canvas's Season 0 banner: every page but the Leaderboard and the rules links the rules.
function SeasonBanner() {
  return (
    <Link
      className="vx-tab"
      href="/rules"
      style={{
        display: "block",
        borderTop: "1px solid var(--rule)",
        background: "color-mix(in oklab, var(--brand) 5%, var(--card))",
        color: "var(--foreground)",
      }}
    >
      <span
        style={{
          maxWidth: 1280,
          margin: "0 auto",
          boxSizing: "border-box",
          padding: "10px 16px",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 10,
          fontSize: 14,
          lineHeight: 1.35,
        }}
      >
        <span
          style={{
            ...pill,
            background: "var(--brand)",
            color: "var(--brand-foreground)",
            flex: "none",
          }}
        >
          Season 0
        </span>
        <span style={{ minWidth: 0 }}>
          Top {seasonPolicy.prizeShares.length} traders share{" "}
          {seasonPolicy.prizeUsdc.toLocaleString("en-US")} USDC.
        </span>
        <span
          className="vx-desktop"
          style={{ fontWeight: 500, color: "var(--brand)", whiteSpace: "nowrap" }}
        >
          See the rules
        </span>
        <ChevronRight
          size={16}
          strokeWidth={1.75}
          aria-hidden="true"
          style={{ flex: "none", color: "var(--brand)" }}
        />
      </span>
    </Link>
  );
}

// Rows in the phone's More sheet: the bottom bar has room for four tabs only.
const MORE_ROWS = [
  { id: "leaderboard", href: "/leaderboard", label: "Leaderboard", Icon: Trophy, tag: "Season 0" },
  { id: "launch", href: "/launch", label: "Launch", Icon: Rocket, tag: "Coming Soon" },
] as const;

function MoreMenu({ active }: { active?: Tab }) {
  const [open, setOpen] = useMore();
  const close = () => setOpen(false);
  return (
    <>
      <div style={{ position: "relative", zIndex: 11 }}>
        <button
          type="button"
          className="vx-tab"
          aria-expanded={open}
          aria-controls="vx-more-menu"
          onClick={() => setOpen(!open)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            padding: "12px 14px",
            border: 0,
            background: "none",
            fontFamily: "var(--font-display)",
            fontSize: 16,
            color: open || active === "launch" ? "var(--brand)" : "var(--ink-soft)",
            cursor: "pointer",
          }}
        >
          More
          <ChevronDown
            size={16}
            strokeWidth={1.75}
            aria-hidden="true"
            style={{
              transform: open ? "rotate(180deg)" : undefined,
              transition: "transform 150ms",
            }}
          />
        </button>
        {open && (
          <div
            id="vx-more-menu"
            style={{
              position: "absolute",
              top: "calc(100% + 6px)",
              left: 0,
              width: 260,
              boxSizing: "border-box",
              padding: 6,
              border: "1px solid var(--nav-border)",
              borderRadius: 18,
              background: "var(--popover)",
              boxShadow: "0 16px 40px rgba(0, 0, 0, 0.18)",
            }}
          >
            <Link
              className="vx-row"
              href="/launch"
              onClick={close}
              aria-current={active === "launch" ? "page" : undefined}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                minHeight: 48,
                padding: "0 12px",
                borderRadius: 12,
                fontFamily: "var(--font-display)",
                fontSize: 16,
                color: tabColor("launch", active),
              }}
            >
              Launch
              <span className="vx-soon" style={pill}>
                Coming Soon
              </span>
            </Link>
          </div>
        )}
      </div>
      {open && (
        <button
          type="button"
          className="vx-scrim"
          aria-label="Close menu"
          onClick={close}
          style={{ background: "transparent", animation: "none" }}
        />
      )}
    </>
  );
}

export function Tabs({ active }: { active: Tab }) {
  const [more, setMore] = useMore();
  const close = () => setMore(false);
  const column: CSSProperties = {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    height: 60,
    fontFamily: "var(--font-display)",
    fontSize: 14,
  };
  return (
    <>
      <nav
        className="vx-mobile"
        aria-label="Main"
        style={{
          position: "fixed",
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 5,
          boxSizing: "border-box",
          paddingBottom: "env(safe-area-inset-bottom)",
          borderTop: "1px solid var(--rule)",
          background: "var(--background)",
        }}
      >
        <div
          style={{
            maxWidth: 560,
            margin: "0 auto",
            display: "grid",
            gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
          }}
        >
          {TABS.filter(({ id }) => id !== "leaderboard").map(({ id, href, label, Icon }) => (
            <Link
              key={id}
              className="vx-tab"
              href={href}
              aria-current={id === active ? "page" : undefined}
              style={{ ...column, color: tabColor(id, active) }}
            >
              <Icon size={22} strokeWidth={1.75} aria-hidden="true" />
              {label}
            </Link>
          ))}
          <button
            type="button"
            className="vx-tab"
            aria-expanded={more}
            aria-controls="vx-more-sheet"
            onClick={() => setMore(true)}
            style={{
              ...column,
              border: 0,
              background: "none",
              color:
                more || active === "launch" || active === "leaderboard"
                  ? "var(--brand)"
                  : "var(--ink-soft)",
              cursor: "pointer",
            }}
          >
            <CircleEllipsis size={22} strokeWidth={1.75} aria-hidden="true" />
            More
            {/* Season 0 is on: a dot on More, where its Leaderboard sits. */}
            <span
              aria-hidden="true"
              style={{
                position: "absolute",
                top: 9,
                left: "calc(50% + 9px)",
                width: 7,
                height: 7,
                borderRadius: 9999,
                background: "var(--brand)",
              }}
            />
          </button>
        </div>
      </nav>
      {more && (
        <>
          <button type="button" className="vx-scrim" aria-label="Close menu" onClick={close} />
          <section
            id="vx-more-sheet"
            className="vx-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="vx-more-title"
          >
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(0, 1fr) 44px",
                alignItems: "center",
                gap: 10,
                padding: "10px 8px 10px 16px",
              }}
            >
              <h2
                id="vx-more-title"
                style={{
                  margin: 0,
                  fontFamily: "var(--font-display)",
                  fontSize: 18,
                  fontWeight: 400,
                }}
              >
                More.
              </h2>
              <button
                type="button"
                className="vt-btn vt-btn-icon vt-btn-md"
                aria-label="Close"
                onClick={close}
              >
                <X strokeWidth={1.75} />
              </button>
            </div>
            <div
              className="vx-sheet-body"
              style={{ paddingBottom: "calc(16px + env(safe-area-inset-bottom))" }}
            >
              {MORE_ROWS.map(({ id, href, label, Icon, tag }) => (
                <Link
                  key={id}
                  className="vx-row"
                  href={href}
                  onClick={close}
                  aria-current={id === active ? "page" : undefined}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "40px minmax(0, 1fr) auto",
                    alignItems: "center",
                    gap: 12,
                    padding: "8px 10px",
                    borderRadius: 14,
                    fontFamily: "var(--font-display)",
                    fontSize: 16,
                    color: id === active ? "var(--brand)" : undefined,
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      display: "grid",
                      placeItems: "center",
                      width: 40,
                      height: 40,
                      borderRadius: 9999,
                      background: "var(--secondary)",
                      color: "var(--brand)",
                    }}
                  >
                    <Icon size={20} strokeWidth={1.75} />
                  </span>
                  {label}
                  <span style={pill}>{tag}</span>
                </Link>
              ))}
            </div>
          </section>
        </>
      )}
    </>
  );
}
