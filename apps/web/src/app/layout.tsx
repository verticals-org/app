import type { Metadata } from "next";
import { DM_Mono, DM_Sans, Hubot_Sans, Instrument_Sans } from "next/font/google";

import "../index.css";
import Providers from "@/components/providers";
import PwaRegistration from "@/components/pwa-registration";
import { ReleaseWatch } from "@/mvp/release-watch";

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  subsets: ["latin"],
});

const hubotSans = Hubot_Sans({
  variable: "--font-hubot-sans",
  subsets: ["latin"],
});

// Ticker and business-line labels.
const dmMono = DM_Mono({
  variable: "--font-dm-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
});

// The "Verticals" wordmark only.
const instrumentSans = Instrument_Sans({
  variable: "--font-instrument-sans",
  subsets: ["latin"],
  weight: "700",
});

const title = "Verticals | Join the waitlist";
const description =
  "Invest in exactly what you believe in. Verticals unbundles the world's companies. Join the waitlist for early access.";

export const metadata: Metadata = {
  // This branch serves mvp.verticals.trade. Its link preview images are named in mvp/preview.ts.
  metadataBase: new URL("https://mvp.verticals.trade"),
  title,
  description,
  icons: {
    icon: [
      { url: "/favicon/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon/favicon-96x96.png", sizes: "96x96", type: "image/png" },
    ],
    apple: "/favicon/apple-touch-icon.png",
  },
  openGraph: {
    title,
    description,
    url: "/",
    siteName: "Verticals",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    site: "@VerticalsTrade",
    title,
    description,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // Section links glide instead of jumping; Next.js resets it during route changes.
    <html
      lang="en"
      className="motion-safe:scroll-smooth"
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <body
        className={`${dmSans.variable} ${hubotSans.variable} ${dmMono.variable} ${instrumentSans.variable} antialiased`}
      >
        <PwaRegistration />
        <ReleaseWatch />

        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
