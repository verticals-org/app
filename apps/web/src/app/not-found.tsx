import "@/mvp/mvp.css";

import { Missing } from "@/mvp/chrome";
import { WalletRoot } from "@/mvp/wallet.tsx";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Not Found · Verticals" };

// Any address the app has no page for, with the app's own header rather than Next's default.
export default function NotFound() {
  return (
    <div className="vx-app">
      <WalletRoot>
        <Missing what="Page" />
      </WalletRoot>
    </div>
  );
}
