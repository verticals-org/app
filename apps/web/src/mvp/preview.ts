import type { Metadata } from "next";

// Link previews give each card's full mvp.verticals.trade address. The mvp branch is a Vercel
// preview deployment, and there Next.js points `opengraph-image` files at the deployment's own
// vercel.app address, which Vercel's login keeps crawlers out of. So the cards are plain
// `og.png` routes, named here.
const SITE = "https://mvp.verticals.trade";
const title = "Verticals";
const description = "Verticals unbundles the world's companies. Sample money, simulated prices.";

/** The page's title and link preview, whose card is at `${path}/og.png`. */
export function preview(path: string, alt: string): Metadata {
  const images = [{ url: `${SITE}${path}/og.png`, width: 1200, height: 630, alt }];
  return {
    title,
    description,
    openGraph: { title, description, siteName: "Verticals", type: "website", images },
    // Replaces the landing page's card text, which the root layout sets.
    twitter: { card: "summary_large_image", site: "@VerticalsTrade", title, description, images },
  };
}
