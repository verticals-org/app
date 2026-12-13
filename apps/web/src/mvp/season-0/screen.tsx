import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

import { SeasonPreview, type SeasonHttpMode } from "./preview";
import { seasonPolicy } from "./policy";
import { SeasonFairPlay, SeasonHero, SeasonPrizes, SeasonRules, SeasonScore } from "./sections";
import { StandingsPreview } from "./standings-preview";

import "./season.css";

export function SeasonScreen({
  closed,
  http,
  standingsHttp,
  campaignTrade,
  board,
  entrant,
}: {
  closed: boolean;
  http: SeasonHttpMode;
  standingsHttp: boolean;
  campaignTrade?: ReactNode;
  board?: string;
  entrant?: string;
}) {
  return (
    <div className="vx-shell season-screen">
      <header className="season-header">
        <div className="vx-bar">
          <Link href="/" className="season-home" aria-label="Back to Discover" prefetch={false}>
            <ArrowLeft size={17} aria-hidden="true" />
            <img className="only-light" src="/logo-light.svg" alt="" width={96} height={20} />
            <img className="only-dark" src="/logo-dark.svg" alt="" width={96} height={20} />
          </Link>
          <span className="season-label">Private devnet preview</span>
        </div>
      </header>
      <main className="vx-page">
        <SeasonHero />
        <SeasonPreview closed={closed} http={http}>
          <SeasonScore />
          <SeasonRules />
          <SeasonPrizes />
          <SeasonFairPlay />
        </SeasonPreview>
        {campaignTrade}
        <StandingsPreview closed={closed} board={board} entrant={entrant} http={standingsHttp} />
      </main>
      <footer className="vx-bar season-footer">
        <span>{seasonPolicy.host}</span>
      </footer>
    </div>
  );
}
