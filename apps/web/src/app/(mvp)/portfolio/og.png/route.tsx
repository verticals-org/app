import { Hero, INK, logoUri, ogImage, Tile } from "@/mvp/og";

const HELD = [
  { company: "starlink", name: "STARLINK" },
  { company: "youtube", name: "YOUTUBE" },
  { company: "aws", name: "AWS" },
  { company: "xai", name: "XAI" },
];

export const dynamic = "force-static";

export async function GET() {
  const logos = await Promise.all(HELD.map((held) => logoUri(held.company)));
  return ogImage(
    "/portfolio",
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
      <Hero
        lead="Your Verticals in One"
        accent="Place"
        line="Holdings, staked pools and activity, side by side."
        size={72}
      />
      <div style={{ display: "flex", gap: 56, marginTop: 60 }}>
        {HELD.map((held, i) => (
          <div
            key={held.name}
            style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14 }}
          >
            <Tile src={logos[i]!} company={held.company} size={84} />
            <span
              style={{
                fontFamily: "DM Mono",
                fontSize: 17,
                letterSpacing: "0.04em",
                color: INK.soft,
              }}
            >
              {held.name}
            </span>
          </div>
        ))}
      </div>
    </div>,
  );
}
