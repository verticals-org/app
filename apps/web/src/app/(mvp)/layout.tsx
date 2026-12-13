import "@/mvp/mvp.css";

import { WalletRoot } from "@/mvp/wallet.tsx";

import { preview } from "@/mvp/preview";

import type { Metadata } from "next";

// Discover's card, for every page that does not have its own.
export const metadata: Metadata = {
  ...preview("", "Discover Verticals: buy only the business you believe in."),
  robots: { index: false, follow: false },
};

export default function MvpLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="vx-app">
      <WalletRoot>{children}</WalletRoot>
    </div>
  );
}
