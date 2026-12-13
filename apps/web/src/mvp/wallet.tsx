"use client";

// Solana wallets in Real mode: the canvas's Connect A Wallet drawer, the top bar's wallet button and
// its menu. Sample mode has no wallet.
import {
  createDefaultAuthorizationCache,
  createDefaultChainSelector,
  createDefaultWalletNotFoundHandler,
  registerMwa,
} from "@solana-mobile/wallet-standard-mobile";
import { type Adapter, type WalletError, WalletReadyState } from "@solana/wallet-adapter-base";
import { useWallet, WalletProvider } from "@solana/wallet-adapter-react";
import { VersionedTransaction } from "@solana/web3.js";
import { Check, ChevronDown, ChevronUp, Copy, Wallet as WalletIcon, X } from "lucide-react";
import Link from "next/link";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { ENV } from "@/env";

import { Blank, toast } from "./chrome.tsx";
import { isSample, market, useMarket } from "./data/index.ts";
import { holdReload, withReloadHeld } from "./release.ts";
import { useHoldReload } from "./release-watch.tsx";
import { money } from "./view.ts";
import {
  buildWalletList,
  shortAddress,
  solscanUrl,
  walletStage,
  type WalletRow,
} from "./wallets.ts";

/** How long a wallet has to answer before the button gives up. */
const CONNECT_TIMEOUT_MS = 60_000;
const RECENT_KEY = "vx.wallet.recent";

// Android Chrome reaches installed wallet apps through the Mobile Wallet Adapter.
if (typeof window !== "undefined" && !isSample) {
  registerMwa({
    appIdentity: {
      name: "Verticals",
      uri: location.origin,
      icon: "/favicon/web-app-manifest-192x192.png",
    },
    authorizationCache: createDefaultAuthorizationCache(),
    chains: [`solana:${ENV.CLUSTER}`],
    chainSelector: createDefaultChainSelector(),
    onWalletNotFound: createDefaultWalletNotFoundHandler(),
  });
}

// What the drawer, the button and the screens share: whether the drawer is open, the wallet being
// asked, and the wallet connected.
type WalletUi = {
  open: boolean;
  /** The wallet picked in the drawer, while it asks to connect. */
  connecting: WalletRow | null;
  /** wallet-adapter connecting by itself, to the wallet last used. */
  asking: boolean;
  address: string | null;
  name: string | null;
};
let ui: WalletUi = { open: false, connecting: null, asking: false, address: null, name: null };
const uiListeners = new Set<() => void>();
const setUi = (patch: Partial<WalletUi>) => {
  ui = { ...ui, ...patch };
  uiListeners.forEach((listener) => listener());
};
const subscribeUi = (listener: () => void) => {
  uiListeners.add(listener);
  return () => uiListeners.delete(listener);
};
const useUi = () =>
  useSyncExternalStore(
    subscribeUi,
    () => ui,
    () => ui,
  );

/** Opens the Connect A Wallet drawer: the top bar, the Ticket, Stake and Portfolio call it. */
export const openWallet = () => setUi({ open: true });

/** True in Real mode with no wallet connected: the screens show Connect Wallet in place of a balance. */
export function useNeedsWallet() {
  const { address } = useUi();
  return !isSample && address === null;
}

/** Where the wallet stands for the screens, and the wallet asking to connect, by name. */
export function useWalletStage() {
  const { connecting, asking, address } = useUi();
  const snapshot = useMarket();
  // Sample mode's wallet comes with the market.
  const read = isSample ? !!snapshot : !!snapshot?.wallet;
  return {
    stage: walletStage({ picked: !!connecting, asking, address, read, sample: isSample }),
    asking: connecting?.name ?? null,
  };
}

/** The connected wallet's name, as in "Approve In Phantom". */
export const useWalletName = () => useUi().name;

const noSubscribe = () => () => {};
/** ponytail: a phone by user agent. iPadOS Safari reports a Mac. */
const useMobile = () =>
  useSyncExternalStore(
    noSubscribe,
    () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent),
    () => false,
  );

// Storage can be blocked: then there is no Recent badge, and connecting still works.
const readRecent = () => {
  try {
    return localStorage.getItem(RECENT_KEY);
  } catch {
    return null;
  }
};
const writeRecent = (id: string) => {
  try {
    localStorage.setItem(RECENT_KEY, id);
  } catch {}
};

const ready = (state: WalletReadyState) =>
  state === WalletReadyState.Installed || state === WalletReadyState.Loadable;

const NO_ADAPTERS: Adapter[] = [];
// Connect errors show in the app. Left alone, wallet-adapter opens the wallet's website in a new tab.
// A wallet that drops the site by itself, as Phantom does on a switch to an account not connected
// here, says so with the way back (VER-26).
const onWalletError = (error: WalletError) => {
  // By name: a second copy of wallet-adapter-base would fail `instanceof`.
  if (error.name !== "WalletDisconnectedError") return;
  toast({
    title: "Wallet Disconnected.",
    sub: "Your wallet left Verticals, as it does when you switch to another account. Connect again to keep trading.",
    link: false,
    kind: "info",
    action: { label: "Connect", run: openWallet },
  });
};

export function WalletRoot({ children }: { children: ReactNode }) {
  const userPickedWallet = useRef(false);
  const autoConnect = useCallback(async (adapter: Adapter) => {
    // Match WalletProvider: reconnect a remembered wallet silently, ask on an explicit pick.
    // Own the promise so a switch or disconnect cannot release a prompt that is still open.
    await withReloadHeld(() =>
      userPickedWallet.current ? adapter.connect() : adapter.autoConnect(),
    );
    return false; // The provider has no second connect call to make.
  }, []);
  if (isSample) return children;
  return (
    <WalletProvider wallets={NO_ADAPTERS} autoConnect={autoConnect} onError={onWalletError}>
      <Bridge />
      {children}
      <ConnectDrawer
        onSelect={() => {
          userPickedWallet.current = true;
        }}
      />
    </WalletProvider>
  );
}

/** Hands the connected wallet to the market, which reads its balances and has it sign orders. */
function Bridge() {
  const { publicKey, signTransaction, wallet, connecting } = useWallet();
  const { open, connecting: picked } = useUi();
  const next = publicKey?.toBase58() ?? null;
  const name = wallet?.adapter.name ?? null;
  // A new release waits while the drawer is open or a wallet is being asked to connect (VER-134).
  useHoldReload(open || picked !== null || connecting);
  useEffect(() => setUi({ asking: connecting }), [connecting]);
  useEffect(() => {
    setUi({ address: next, name });
    market.setWallet?.(
      next === null
        ? null
        : {
            address: next,
            async sign(bytes) {
              if (!signTransaction) throw new Error(`${name} cannot sign transactions`);
              // And while the wallet shows an order to approve: every order signs here.
              const answered = holdReload();
              try {
                return (await signTransaction(VersionedTransaction.deserialize(bytes))).serialize();
              } finally {
                answered();
              }
            },
          },
    );
  }, [next, name, signTransaction]);
  return null;
}

function ConnectDrawer({ onSelect }: { onSelect: () => void }) {
  const { open } = useUi();
  const engine = useWallet();
  const mobile = useMobile();
  const [recent, setRecent] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  // A wallet picked that is not installed: its install page opened in another tab.
  const [missing, setMissing] = useState<string | null>(null);
  const attempt = useRef(0);

  useEffect(() => setRecent(readRecent()), []);

  const close = () => setUi({ open: false });
  // The page behind stays put while the drawer is open.
  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && close();
    addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      removeEventListener("keydown", onKey);
    };
  }, [open]);

  const { wallets, otherWallets } = useMemo(
    () =>
      buildWalletList({
        detected: engine.wallets
          .filter((wallet) => ready(wallet.readyState))
          .map((wallet) => ({ name: wallet.adapter.name, icon: wallet.adapter.icon })),
        recent,
        mobile,
        // A phone's deep link opens the page the drawer was opened on.
        pageUrl: typeof window === "undefined" ? "https://mvp.verticals.trade" : location.href,
      }),
    [engine.wallets, recent, mobile, open],
  );

  const connect = async (row: WalletRow) => {
    if (!row.installed) {
      // A phone opens this page inside the wallet app; a computer opens its install page.
      if (!row.link) return;
      if (mobile) location.href = row.link;
      else {
        window.open(row.link, "_blank", "noopener,noreferrer");
        // The install page takes the user away: the drawer still says what comes next (VER-17).
        setMissing(row.name);
      }
      return;
    }
    const adapter = engine.wallets.find(
      (wallet) => wallet.adapter.name === row.adapterName,
    )?.adapter;
    if (!adapter) return;
    const id = ++attempt.current;
    setUi({ open: false, connecting: row });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // ponytail: wallet-adapter holds one wallet at a time, so picking another drops the one
      // connected even if the new one is declined.
      await new Promise<void>((resolve, reject) => {
        const off = () => {
          clearTimeout(timer);
          adapter.off("connect", ok);
          adapter.off("error", fail);
        };
        const ok = () => {
          off();
          resolve();
        };
        const fail = (error: unknown) => {
          off();
          reject(error);
        };
        timer = setTimeout(() => fail(new Error("The wallet did not answer.")), CONNECT_TIMEOUT_MS);
        adapter.on("connect", ok);
        adapter.on("error", fail);
        if (adapter.connected) ok();
        // Once picked, wallet-adapter connects on its own (autoConnect); picked already, ask again.
        else if (engine.wallet?.adapter === adapter)
          void withReloadHeld(engine.connect).catch(fail);
        else {
          onSelect();
          engine.select(adapter.name);
        }
      });
      writeRecent(row.id);
      setRecent(row.id);
    } catch {
      if (attempt.current === id) {
        toast({
          title: "Wallet Not Connected.",
          sub: `${row.name} did not connect. Nothing moved.`,
          link: false,
        });
      }
    } finally {
      if (attempt.current === id) setUi({ connecting: null });
    }
  };

  if (!open) return null;
  return (
    <div>
      <button type="button" className="vx-scrim" aria-label="Close" onClick={close} />
      <div className="vx-drawer" role="dialog" aria-modal="true" aria-labelledby="wallet-title">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            padding: "0 4px 0 8px",
          }}
        >
          <h2
            id="wallet-title"
            style={{
              margin: 0,
              fontFamily: "var(--font-display)",
              fontSize: 20,
              lineHeight: 1.3,
              fontWeight: 400,
            }}
          >
            Connect A <span style={{ fontWeight: 600, color: "var(--brand)" }}>Wallet</span>.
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
        <div className="vx-drawer-list">
          {wallets.map((row, index) => (
            <WalletOption key={row.id} row={row} first={index === 0} onPick={connect} />
          ))}
          {otherWallets.length > 0 && (
            <button
              type="button"
              className="vx-pill"
              aria-expanded={more}
              onClick={() => setMore(!more)}
              style={{
                alignSelf: "center",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                height: 44,
                padding: "0 14px",
                border: 0,
                borderRadius: 9999,
                background: "transparent",
                cursor: "pointer",
                fontFamily: "var(--font-sans)",
                fontSize: 14,
                color: "var(--ink-muted)",
              }}
            >
              Other Wallets
              {more ? (
                <ChevronUp size={14} strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
          )}
          {more &&
            otherWallets.map((row) => (
              <WalletOption key={row.id} row={row} first={false} onPick={connect} />
            ))}
        </div>
        {missing && (
          <p role="status" style={{ margin: 0, padding: "0 8px", fontSize: 14, lineHeight: 1.45 }}>
            {missing} is not installed. Install it in the tab that opened, then reload this page and
            connect.
          </p>
        )}
        <p
          style={{
            margin: "auto 0 0",
            padding: "0 8px",
            fontSize: 13,
            lineHeight: 1.45,
            color: "var(--ink-muted)",
          }}
        >
          Verticals sees only your public address. Nothing moves until you approve it in your
          wallet.
          {ENV.CLUSTER === "devnet" &&
            " Verticals runs on Solana Devnet with test tokens: switch your wallet to Devnet first."}
        </p>
      </div>
    </div>
  );
}

function WalletOption({
  row,
  first,
  onPick,
}: {
  row: WalletRow;
  first: boolean;
  onPick: (row: WalletRow) => void;
}) {
  return (
    <button
      type="button"
      className="vx-row"
      autoFocus={first}
      onClick={() => onPick(row)}
      style={{
        display: "grid",
        gridTemplateColumns: "36px minmax(0, 1fr) auto",
        alignItems: "center",
        gap: 12,
        width: "100%",
        minHeight: 56,
        padding: "8px 10px",
        boxSizing: "border-box",
        border: 0,
        borderRadius: 14,
        background: "transparent",
        color: "inherit",
        fontFamily: "var(--font-sans)",
        fontSize: 15,
        textAlign: "left",
        cursor: "pointer",
      }}
    >
      <img src={row.icon} alt="" width={36} height={36} style={{ borderRadius: 10 }} />
      <span>{row.name}</span>
      {row.badge && (
        <span
          style={{
            padding: "4px 8px",
            borderRadius: 9999,
            background: "var(--secondary)",
            fontSize: 11,
            color: "var(--ink-soft)",
          }}
        >
          {row.badge === "recent" ? "Recent" : "Installed"}
        </span>
      )}
    </button>
  );
}

const pill: CSSProperties = {
  padding: "0 16px",
  fontFamily: "var(--font-sans)",
  fontSize: 15,
  background: "transparent",
  borderColor: "var(--nav-border)",
  color: "var(--foreground)",
  fontVariantNumeric: "tabular-nums",
};

/** The top bar's wallet button in Real mode: Connect, waiting on the wallet, or the balance and its menu. */
export function WalletButton() {
  const engine = useWallet();
  const { connecting } = useUi();
  const snapshot = useMarket();
  const [menu, setMenu] = useState(false);
  const address = engine.publicKey?.toBase58();

  if (connecting || (engine.connecting && !address)) {
    return (
      <button
        type="button"
        className="vt-btn vt-btn-md"
        disabled
        style={{ ...pill, gap: 8, background: "var(--secondary)", color: "var(--ink-soft)" }}
      >
        <span className="vx-spin" aria-hidden="true" />
        <span className="vx-desktop">
          {connecting ? `Approve In ${connecting.name}` : "Connecting"}
        </span>
        <span className="vx-mobile">Approve</span>
      </button>
    );
  }
  if (!address) {
    return (
      <button
        type="button"
        className="vt-btn vt-btn-md vx-cta"
        onClick={openWallet}
        style={{ backgroundColor: "var(--brand)", color: "var(--brand-foreground)" }}
      >
        <span className="vx-desktop">Connect Wallet</span>
        <span className="vx-mobile">Connect</span>
      </button>
    );
  }
  // Connected, and its balances not read yet.
  const loading = !snapshot?.wallet;
  return (
    // ph-no-capture: PostHog autocapture would record the balance and the address's Solscan link.
    <div className="ph-no-capture" style={{ position: "relative" }}>
      <button
        type="button"
        className="vt-btn vt-btn-md vx-outline"
        aria-haspopup="menu"
        aria-expanded={menu}
        aria-label={loading ? `Wallet ${shortAddress(address)}, balance loading` : undefined}
        onClick={() => setMenu(!menu)}
        style={pill}
      >
        <span className="vx-desktop">
          <WalletIcon size={16} strokeWidth={1.75} />
        </span>
        {loading ? (
          <Blank look="skel" w={76} h={14} />
        ) : // No USD price on devnet: the address stands in for the balance.
        snapshot.totalUsd != null ? (
          money(snapshot.totalUsd)
        ) : (
          shortAddress(address)
        )}
      </button>
      {menu && (
        <WalletMenu
          address={address}
          name={engine.wallet?.adapter.name ?? ""}
          icon={engine.wallet?.adapter.icon ?? ""}
          onDisconnect={() => void engine.disconnect()}
          onClose={() => setMenu(false)}
        />
      )}
    </div>
  );
}

const menuItem: CSSProperties = {
  display: "flex",
  alignItems: "center",
  width: "100%",
  minHeight: 44,
  padding: "0 12px",
  boxSizing: "border-box",
  border: 0,
  borderRadius: 10,
  background: "transparent",
  color: "inherit",
  fontFamily: "var(--font-sans)",
  fontSize: 15,
  textAlign: "left",
  textDecoration: "none",
  cursor: "pointer",
};

function WalletMenu({
  address,
  name,
  icon,
  onDisconnect,
  onClose,
}: {
  address: string;
  name: string;
  icon: string;
  onDisconnect: () => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  // A tap outside or Escape closes it. The button that opened it sits outside too, so it only
  // closes: its own click would open the menu again.
  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const opener = box.current?.parentElement?.firstElementChild;
      const target = event.target as Node;
      if (!box.current?.contains(target) && !opener?.contains(target)) onClose();
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    addEventListener("pointerdown", onDown);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("pointerdown", onDown);
      removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const copy = () => {
    void navigator.clipboard.writeText(address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div ref={box} role="menu" aria-label="Wallet" className="vx-wallet-menu">
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "36px minmax(0, 1fr) 44px",
          alignItems: "center",
          gap: 10,
          padding: "4px 4px 8px 8px",
          borderBottom: "1px solid var(--rule)",
        }}
      >
        <img src={icon} alt="" width={36} height={36} style={{ borderRadius: 10 }} />
        <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 14, letterSpacing: "0.04em" }}>
            {shortAddress(address)}
          </span>
          <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>{name}</span>
        </span>
        <button
          type="button"
          className="vt-btn vt-btn-icon vt-btn-md"
          aria-label={copied ? "Address copied" : "Copy address"}
          onClick={copy}
        >
          {copied ? <Check strokeWidth={1.75} /> : <Copy strokeWidth={1.75} />}
        </button>
      </div>
      <Link role="menuitem" className="vx-row" href="/portfolio" onClick={onClose} style={menuItem}>
        View Portfolio
      </Link>
      <a
        role="menuitem"
        className="vx-row"
        href={solscanUrl(address, ENV.CLUSTER)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={onClose}
        style={menuItem}
      >
        View On Solscan ↗
      </a>
      <button
        type="button"
        role="menuitem"
        className="vx-row"
        onClick={() => {
          onClose();
          onDisconnect();
        }}
        style={{ ...menuItem, color: "var(--destructive)" }}
      >
        Disconnect
      </button>
    </div>
  );
}
