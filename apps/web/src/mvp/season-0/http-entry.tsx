"use client";

import { WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import { WalletReadyState, type Adapter } from "@solana/wallet-adapter-base";
import bs58 from "bs58";
import { useEffect, useRef, useState } from "react";

import { WalletEntry } from "./entry.tsx";
import { createHttpRegistration } from "./http.ts";
import { isXAuthorization } from "./registration-paths.ts";
import type { RegistrationStatus } from "./registration.ts";

type HttpMode = "status" | "x-fixture" | "registration";
type OnWindow = (window: Pick<RegistrationStatus, "opensAt" | "closesAt">) => void;

const adapters: Adapter[] = [];
const returnKey = "verticals.season-0.return-wallet";
const adapter = createHttpRegistration();

function navigateToX(url: string, wallet: string, mode: HttpMode) {
  const authorization = new URL(url);
  const allowed =
    mode === "registration"
      ? isXAuthorization(authorization)
      : process.env.NODE_ENV === "development" &&
        mode === "x-fixture" &&
        authorization.origin === window.location.origin &&
        !authorization.username &&
        !authorization.password;
  if (!allowed) throw new Error("The registration provider is unavailable.");
  try {
    window.sessionStorage.setItem(returnKey, wallet);
  } catch {
    throw new Error("Allow tab storage to return to your entry after Connect X.");
  }
  window.location.assign(authorization.href);
}

export function SeasonHttpEntry({
  onWindow,
  mode = "status",
}: {
  onWindow: OnWindow;
  mode?: HttpMode;
}) {
  const [returnWallet, setReturnWallet] = useState<string | null>();
  const storageRead = useRef(false);
  useEffect(() => {
    if (storageRead.current) return;
    storageRead.current = true;
    try {
      const savedWallet = window.sessionStorage.getItem(returnKey);
      window.sessionStorage.removeItem(returnKey);
      setReturnWallet(savedWallet);
    } catch {
      setReturnWallet(null);
    }
  }, []);

  return (
    <section className="season-entry ph-no-capture" aria-labelledby="season-entry-title">
      <h2 id="season-entry-title">
        Your <strong>Entry</strong>.
      </h2>
      {returnWallet !== undefined && (
        <WalletProvider wallets={adapters} localStorageKey="verticals.season-0.wallet" autoConnect>
          <ConnectedEntry returnWallet={returnWallet} onWindow={onWindow} mode={mode} />
        </WalletProvider>
      )}
    </section>
  );
}

function ConnectedEntry({
  returnWallet,
  onWindow,
  mode,
}: {
  returnWallet: string | null;
  mode: HttpMode;
  onWindow: OnWindow;
}) {
  const { publicKey, signMessage, wallets, wallet, select, connecting } = useWallet();
  const selectedKey = wallet?.adapter.publicKey;
  // The provider can keep the previous context key until its adapter-change effect runs.
  const address =
    selectedKey && publicKey?.equals(selectedKey) ? selectedKey.toBase58() : undefined;
  const [proving, setProving] = useState(false);
  const [resumeWallet, setResumeWallet] = useState(returnWallet);
  const [previousAddress, setPreviousAddress] = useState(address);

  if (address !== previousAddress) {
    setPreviousAddress(address);
    if (previousAddress || address !== resumeWallet) setResumeWallet(null);
  }

  return (
    <>
      <label className="season-wallet">
        Wallet
        <select
          value={wallet?.adapter.name ?? ""}
          disabled={connecting || proving}
          onChange={(event) => {
            setResumeWallet(null);
            const next = wallets.find(({ adapter }) => adapter.name === event.target.value);
            select(next?.adapter.name ?? null);
          }}
        >
          <option value="">Choose a wallet</option>
          {wallets
            .filter(({ readyState }) => readyState === WalletReadyState.Installed)
            .map(({ adapter }) => (
              <option key={adapter.name} value={adapter.name}>
                {adapter.name}
              </option>
            ))}
        </select>
      </label>
      {address && !signMessage && (
        <p className="season-muted">Choose a wallet that supports message signing.</p>
      )}
      <WalletEntry
        key={address && `${wallet?.adapter.name}:${address}`}
        adapter={adapter}
        wallet={
          address && signMessage
            ? {
                address,
                label: wallet?.adapter.name ?? "",
                async signMessage(message) {
                  try {
                    return bs58.encode(await signMessage(message));
                  } catch {
                    throw new Error("Wallet proof was not signed. Try again.");
                  }
                },
              }
            : undefined
        }
        proving={proving}
        setProving={setProving}
        resume={!!address && address === resumeWallet}
        registrationOnly={mode === "registration"}
        navigateToX={
          mode === "status" ? undefined : (url, address) => navigateToX(url, address, mode)
        }
        onWindow={onWindow}
      />
    </>
  );
}
