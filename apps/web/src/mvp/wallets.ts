// The Solana wallets the connect drawer lists: no EVM, no email, and no WalletConnect yet. Pure, so
// it runs under node --test.

export type WalletRow = {
  id: string;
  name: string;
  /** The wallet's own icon once it is installed (a data URI); our copy in public/wallets before. */
  icon: string;
  /** Connects on tap: a browser extension, or the wallet app's own browser on a phone. */
  installed: boolean;
  /** Not installed: the install page on a computer; on a phone, a link that opens this page inside the wallet app. */
  link?: string;
  /** wallet-adapter's name for it, once installed. */
  adapterName?: string;
  badge?: "recent" | "installed";
};

type KnownWallet = {
  id: string;
  name: string;
  installUrl: string;
  deepLink?: (url: string, origin: string) => string;
  /** Listed up front. The rest wait under Other Wallets until installed. */
  recommended: boolean;
};

const enc = encodeURIComponent;

/** The drawer lists the recommended ones in this order. */
const KNOWN_WALLETS: KnownWallet[] = [
  {
    id: "phantom",
    name: "Phantom",
    installUrl: "https://phantom.com/download",
    deepLink: (url, origin) => `https://phantom.app/ul/browse/${enc(url)}?ref=${enc(origin)}`,
    recommended: true,
  },
  // Jupiter's phone app connects over WalletConnect only, which comes later: on a phone it links to the install page.
  { id: "jupiter", name: "Jupiter", installUrl: "https://jup.ag/wallet", recommended: true },
  {
    id: "solflare",
    name: "Solflare",
    installUrl: "https://solflare.com/download",
    deepLink: (url, origin) => `https://solflare.com/ul/v1/browse/${enc(url)}?ref=${enc(origin)}`,
    recommended: true,
  },
  {
    id: "okx",
    name: "OKX Wallet",
    installUrl: "https://web3.okx.com/download",
    deepLink: (url) =>
      `https://web3.okx.com/download?deeplink=${enc(`okx://wallet/dapp/url?dappUrl=${enc(url)}`)}`,
    recommended: true,
  },
  {
    id: "binance",
    name: "Binance Wallet",
    installUrl: "https://www.binance.com/en/web3wallet",
    // Opens in the Binance app's dapp browser, wrapped in its universal link.
    deepLink: (url) => {
      const dp = `bnc://app.binance.com/mp/app?${new URLSearchParams({
        appId: "yFK5FCqYprrXDiVFbhyRx7",
        startPagePath: btoa("/pages/browser/index"),
        startPageQuery: btoa(`url=${enc(url)}&defaultChainId=1`),
      })}`;
      return `https://app.binance.com/en/download?${new URLSearchParams({ _dp: btoa(dp) })}`;
    },
    recommended: true,
  },
  {
    id: "backpack",
    name: "Backpack",
    installUrl: "https://backpack.app/download",
    deepLink: (url, origin) => `https://backpack.app/ul/v1/browse/${enc(url)}?ref=${enc(origin)}`,
    recommended: false,
  },
];

/** The id a wallet goes by, from the name it reports: "OKX Wallet" is okx. */
export function walletId(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bwallet\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

export function buildWalletList({
  detected,
  recent,
  mobile,
  pageUrl,
}: {
  /** What wallet-adapter found installed. */
  detected: { name: string; icon: string }[];
  /** The `id` last connected. */
  recent: string | null;
  mobile: boolean;
  pageUrl: string;
}): { wallets: WalletRow[]; otherWallets: WalletRow[] } {
  const installed = new Map<string, WalletRow>();
  for (const wallet of detected) {
    const id = walletId(wallet.name);
    installed.set(id, {
      id,
      name: KNOWN_WALLETS.find((each) => each.id === id)?.name ?? wallet.name,
      icon: wallet.icon || `/wallets/${id}.png`,
      installed: true,
      adapterName: wallet.name,
    });
  }

  const origin = new URL(pageUrl).origin;
  const row = (wallet: KnownWallet): WalletRow =>
    installed.get(wallet.id) ?? {
      id: wallet.id,
      name: wallet.name,
      icon: `/wallets/${wallet.id}.png`,
      installed: false,
      link: (mobile && wallet.deepLink?.(pageUrl, origin)) || wallet.installUrl,
    };

  // An installed wallet we do not list still goes up front, so it is not hidden under Other Wallets.
  const recommended = KNOWN_WALLETS.filter((wallet) => wallet.recommended);
  const extras = [...installed.values()].filter(
    (each) => !recommended.some((wallet) => wallet.id === each.id),
  );
  let wallets = [...recommended.map(row), ...extras];
  let otherWallets = KNOWN_WALLETS.filter(
    (wallet) => !wallet.recommended && !installed.has(wallet.id),
  ).map(row);

  const recentRow = [...wallets, ...otherWallets].find((each) => each.id === recent);
  if (recentRow) {
    wallets = [recentRow, ...wallets.filter((each) => each !== recentRow)];
    otherWallets = otherWallets.filter((each) => each !== recentRow);
  }

  const badge = (each: WalletRow): WalletRow => ({
    ...each,
    badge: each === recentRow ? "recent" : each.installed ? "installed" : undefined,
  });
  return { wallets: wallets.map(badge), otherWallets: otherWallets.map(badge) };
}

/** 9vQe…4kTm */
export const shortAddress = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;

export const solscanUrl = (address: string, cluster: "devnet" | "mainnet") =>
  `https://solscan.io/account/${address}${cluster === "devnet" ? "?cluster=devnet" : ""}`;

/** A transaction on Solscan, on the app's cluster. */
export const solscanTxUrl = (signature: string, cluster: "devnet" | "mainnet") =>
  `https://solscan.io/tx/${signature}${cluster === "devnet" ? "?cluster=devnet" : ""}`;

/**
 * Where the wallet stands, for the screens: none, one picked and asking to connect, its values on
 * their way (wallet-adapter reconnecting by itself counts), or read. Never $0.00 before it answers.
 */
export function walletStage(at: {
  picked: boolean;
  asking: boolean;
  address: string | null;
  read: boolean;
  sample: boolean;
}): "none" | "connecting" | "loading" | "ready" {
  if (at.picked) return "connecting";
  if (!at.sample && !at.address) return at.asking ? "loading" : "none";
  return at.read ? "ready" : "loading";
}
