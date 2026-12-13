import { Hero, INK, logoUri, ogImage, Tile } from "@/mvp/og";

const POOLS = [
  { company: "spacex", ticker: "SPACEX" },
  { company: "tesla", ticker: "TESLA" },
  { company: "google", ticker: "GOOGLE" },
];

export const dynamic = "force-static";

export async function GET() {
  const logos = await Promise.all(POOLS.map((pool) => logoUri(pool.company)));
  return ogImage(
    "/earn",
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
      <Hero
        lead="Earn on Every"
        accent="Trade"
        line="Stake into a market's pool and earn its trading fees."
      />
      <div style={{ display: "flex", gap: 24, marginTop: 64 }}>
        {POOLS.map((pool, i) => (
          <div
            key={pool.ticker}
            style={{
              width: 300,
              display: "flex",
              alignItems: "center",
              gap: 16,
              padding: "18px 22px",
              borderRadius: 18,
              background: "#0E1A16",
              border: "1px solid rgba(243, 245, 241, 0.09)",
            }}
          >
            <Tile src={logos[i]!} company={pool.company} size={56} />
            <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 18 }}>
              <span style={{ fontFamily: "DM Mono", letterSpacing: "0.04em" }}>{pool.ticker}</span>
              <span style={{ fontFamily: "Hubot Sans", color: INK.muted }}>Pool</span>
            </div>
          </div>
        ))}
      </div>
    </div>,
  );
}
