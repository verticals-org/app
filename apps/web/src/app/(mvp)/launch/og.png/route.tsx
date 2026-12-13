import { Headline, INK, logoUri, ogImage, Tile } from "@/mvp/og";

// Two staggered rows that run off both edges, like the Launch panel.
const ROWS = [
  [
    "tesla",
    "google",
    "starlink",
    "nvidia",
    "spacex",
    "apple",
    "youtube",
    "amazon",
    "xai",
    "aws",
    "meta",
  ],
  [
    "aws",
    "spacex",
    "youtube",
    "amazon",
    "microsoft",
    "tesla",
    "nvidia",
    "google",
    "starlink",
    "apple",
    "xai",
    "meta",
  ],
];

export const dynamic = "force-static";

export async function GET() {
  const logos = await Promise.all(ROWS.map((row) => Promise.all(row.map(logoUri))));
  return ogImage(
    "/launch",
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 64 }}>
      <Headline lead="Launch Your Own" accent="Cut" size={80} center />
      <div
        style={{
          marginTop: 18,
          maxWidth: 800,
          fontSize: 26,
          lineHeight: 1.4,
          color: INK.soft,
          textAlign: "center",
        }}
      >
        Think Tesla is really Robotaxi, Optimus, Cars and Energy? Open that market and earn on its
        trades.
      </div>
      {ROWS.map((row, r) => (
        <div
          key={r}
          style={{
            position: "absolute",
            left: r ? -145 : -88,
            top: r ? 364 : 250,
            display: "flex",
            gap: 22,
          }}
        >
          {row.map((company, i) => (
            <Tile key={company} src={logos[r]![i]!} company={company} size={92} />
          ))}
        </div>
      ))}
    </div>,
  );
}
