import { Portfolio } from "@/mvp/portfolio";
import { preview } from "@/mvp/preview";
import { MarketStarter } from "@/mvp/starter";

export const metadata = preview(
  "/portfolio",
  "Your verticals in one place: holdings, staked pools and activity.",
);

export default function PortfolioPage() {
  return (
    <>
      <MarketStarter />
      <Portfolio />
    </>
  );
}
