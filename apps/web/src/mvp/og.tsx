import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { ImageResponse } from "next/og";
import type { ReactNode } from "react";

import { logoFile, logoFill } from "./logos";

// The app's link preview cards, from the Verticals OG Images design: the grid background, the
// wordmark and the page's address on top, then each page's headline and picture.

export const INK = {
  ground: "#08110E",
  text: "#F3F5F1",
  soft: "#B7C6BF",
  muted: "#8FA098",
  brand: "#B0FE81",
};

/** The logo's three greens, for the businesses in a split chart. */
export const MARKS = ["#4D7A36", "#84C45C", "#C8FBA4"];

const read = (path: string) => readFile(join(process.cwd(), path));

async function dataUri(path: string) {
  const type = path.endsWith(".svg") ? "image/svg+xml" : "image/png";
  return `data:${type};base64,${(await read(path)).toString("base64")}`;
}

/** A company logo, inlined so the image needs no request of its own. */
export const logoUri = (company: string) => dataUri(`public/logos/${logoFile(company)}`);

export function Tile({ src, company, size }: { src: string; company: string; size: number }) {
  const inner = Math.round(size * logoFill(company));
  return (
    <div
      style={{
        width: size,
        height: size,
        flex: "none",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: Math.round(size / 4),
        background: "#FFFFFF",
        border: "1px solid rgba(243, 245, 241, 0.5)",
        boxShadow: "0 12px 32px rgba(0, 0, 0, 0.4)",
      }}
    >
      <img src={src} alt="" width={inner} height={inner} style={{ objectFit: "contain" }} />
    </div>
  );
}

/** A Title Case heading whose last words are the green accent, then the full stop. */
export function Headline({
  lead,
  accent,
  size,
  center = false,
}: {
  lead: string;
  accent: string;
  size: number;
  center?: boolean;
}) {
  const words = [
    ...lead.split(" ").map((word) => ({ word, green: false })),
    ...accent.split(" ").map((word) => ({ word, green: true })),
  ];
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent: center ? "center" : "flex-start",
        columnGap: Math.round(size * 0.26),
        fontFamily: "Hubot Sans",
        fontSize: size,
        lineHeight: 1.08,
      }}
    >
      {words.map(({ word, green }, i) => (
        <div key={i} style={{ display: "flex" }}>
          <span style={green ? { fontWeight: 600, color: INK.brand } : {}}>{word}</span>
          {i === words.length - 1 && <span>.</span>}
        </div>
      ))}
    </div>
  );
}

/** The centred headline and line under it that most pages lead with. */
export function Hero({
  lead,
  accent,
  line,
  size = 84,
}: {
  lead: string;
  accent: string;
  line: string;
  size?: number;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 92 }}>
      <Headline lead={lead} accent={accent} size={size} center />
      <div style={{ marginTop: 20, fontSize: 28, lineHeight: 1.4, color: INK.soft }}>{line}</div>
    </div>
  );
}

// Six listed companies and four businesses inside them, as on the landing page.
const DISCOVER = [
  "spacex",
  "starlink",
  "google",
  "youtube",
  "amazon",
  "aws",
  "tesla",
  "nvidia",
  "apple",
  "xai",
];

/** Discover's card, which also stands in for a vertical the app does not describe. */
export async function discoverImage() {
  const logos = await Promise.all(DISCOVER.map(logoUri));
  return ogImage(
    "",
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
      <Hero lead="Discover" accent="Verticals" line="Buy only the business you believe in." />
      <div style={{ display: "flex", gap: 22, marginTop: 76 }}>
        {DISCOVER.map((company, i) => (
          <Tile key={company} src={logos[i]!} company={company} size={76} />
        ))}
      </div>
    </div>,
  );
}

/** Renders a card: `path` is the page's address after mvp.verticals.trade. */
export async function ogImage(path: string, body: ReactNode) {
  const [hubot400, hubot600, dmSans, dmMono, wordmark, grid] = await Promise.all([
    read("assets/og/HubotSans-400.ttf"),
    read("assets/og/HubotSans-600.ttf"),
    read("assets/og/DMSans-400.ttf"),
    read("assets/og/DMMono-400.woff"),
    dataUri("public/logo-dark.svg"),
    dataUri("assets/og/grid-dark.svg"),
  ]);

  return new ImageResponse(
    <div
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        padding: "56px 72px 48px",
        background: INK.ground,
        color: INK.text,
        fontFamily: "DM Sans",
      }}
    >
      {/* The 16:9 background, scaled to cover 1200×630. */}
      <img
        src={grid}
        alt=""
        width={1200}
        height={675}
        style={{ position: "absolute", top: -22, left: 0 }}
      />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        {/* logo-dark.svg is 409.12 × 75.10. */}
        <img src={wordmark} alt="Verticals" width={185} height={34} />
        <span style={{ fontSize: 21, color: INK.muted }}>{`mvp.verticals.trade${path}`}</span>
      </div>
      {body}
    </div>,
    {
      width: 1200,
      height: 630,
      fonts: [
        { name: "Hubot Sans", data: hubot400, weight: 400, style: "normal" },
        { name: "Hubot Sans", data: hubot600, weight: 600, style: "normal" },
        { name: "DM Sans", data: dmSans, weight: 400, style: "normal" },
        { name: "DM Mono", data: dmMono, weight: 400, style: "normal" },
      ],
    },
  );
}
