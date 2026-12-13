import { Launch } from "@/mvp/launch";
import { preview } from "@/mvp/preview";
import { MarketStarter } from "@/mvp/starter";

export const metadata = preview(
  "/launch",
  "Launch your own cut: open a market for the businesses inside a company.",
);

export default function LaunchPage() {
  return (
    <>
      <MarketStarter />
      <Launch />
    </>
  );
}
