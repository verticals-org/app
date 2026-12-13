import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { ENV } from "@/env";
import { isLoopbackHost } from "@/mvp/season-0/registration-paths";

export const metadata: Metadata = { referrer: "no-referrer" };

export default async function SeasonPage({
  searchParams,
}: {
  searchParams: Promise<{
    preview?: string | string[];
    board?: string | string[];
    entrant?: string | string[];
  }>;
}) {
  if (
    process.env.NODE_ENV !== "development" ||
    !ENV.SEASON_0_PREVIEW ||
    ENV.DATA_MODE !== "sample" ||
    ENV.CLUSTER !== "devnet" ||
    !isLoopbackHost((await headers()).get("host"))
  ) {
    notFound();
  }

  const http =
    ENV.SEASON_0_REGISTRATION_HTTP &&
    (ENV.SEASON_0_REGISTRATION_X_FIXTURE ? "x-fixture" : "status");
  const standingsHttp = process.env.SEASON_0_STANDINGS_HTTP === "true";

  const { preview, board, entrant } = await searchParams;
  const { SeasonScreen } = await import("@/mvp/season-0/screen");
  const CampaignTradePreview =
    process.env.SEASON_0_CAMPAIGN_TRADE_HTTP === "true"
      ? (await import("@/mvp/season-0/campaign-trade-preview")).CampaignTradePreview
      : undefined;
  return (
    <SeasonScreen
      key={!http && preview === "closed" ? "closed" : "open"}
      closed={!http && preview === "closed"}
      http={http}
      standingsHttp={standingsHttp}
      campaignTrade={CampaignTradePreview && <CampaignTradePreview />}
      board={typeof board === "string" ? board : undefined}
      entrant={typeof entrant === "string" ? entrant : undefined}
    />
  );
}
