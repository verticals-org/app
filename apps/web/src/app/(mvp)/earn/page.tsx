import { Earn } from "@/mvp/earn";
import { preview } from "@/mvp/preview";
import { MarketStarter } from "@/mvp/starter";

export const metadata = preview(
  "/earn",
  "Earn on every trade: stake into a market's pool and earn its trading fees.",
);

export default function EarnPage() {
  return (
    <>
      <MarketStarter />
      <Earn />
    </>
  );
}
