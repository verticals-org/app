import { notFound } from "next/navigation";

import { ENV } from "@/env";

import { preview } from "@/mvp/preview";
import { MarketStarter } from "@/mvp/starter";
import { STOCKS } from "@/mvp/stocks";
import { Trade } from "@/mvp/trade";

const parts = STOCKS.flatMap((stock) => stock.parts);

export const generateStaticParams = () => parts.map((part) => ({ id: part.id }));

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return preview(`/trade/${id}`, "Trade one business inside a company, on its own.");
}

export default async function TradePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Real mode's verticals come from the API, so only the browser knows them.
  if (ENV.DATA_MODE === "sample" && !parts.some((each) => each.id === id)) notFound();
  // The starter reads the id as a market and a vertical: a guess, right for every id the app links.
  return (
    <>
      <MarketStarter trade={id} />
      <Trade id={id} />
    </>
  );
}
