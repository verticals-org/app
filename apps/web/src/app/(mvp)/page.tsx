import { Discover } from "@/mvp/discover";
import { MarketStarter } from "@/mvp/starter";

export default function DiscoverPage() {
  return (
    <>
      <MarketStarter overview />
      <Discover />
    </>
  );
}
