"use client";

import { starterScript } from "./data/index.ts";

/**
 * Sends the market's first reads while the page's scripts download (VER-109): for the pages that
 * start the market. Discover's sends each market's `overview` in place of its 24H stats, as
 * Discover draws from it (VER-119). A trade page gives its id as `trade`, and its starter sends its
 * own market's overview and its 1D chart's reads too (VER-132). The script runs once, as the page's
 * HTML is read. Rendered in the browser it is plain text, which neither runs nor makes React warn.
 * A page CSP would need its hash or a nonce.
 */
export function MarketStarter({ overview = false, trade }: { overview?: boolean; trade?: string }) {
  const script = starterScript(overview, trade);
  if (!script) return null;
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: script }}
    />
  );
}
