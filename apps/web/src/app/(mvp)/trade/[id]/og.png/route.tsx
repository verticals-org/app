import { discoverImage, Headline, INK, logoUri, MARKS, ogImage, Tile } from "@/mvp/og";
import { STOCKS } from "@/mvp/stocks";

const WHOLE = 280;
// Three lines of 13px labels, so the longest business names wrap without spilling.
const LABEL = 54;

// A part id from stocks.ts. The page's `${stock id}-${n}` ids are devnet verticals stocks.ts does
// not name, and its n-th part is a different business, so those get the Discover card.
function find(id: string) {
  for (const stock of STOCKS) {
    const part = stock.parts.find((each) => each.id === id);
    if (part) return { stock, part };
  }
}

const firstLogo = (logo: string | string[]) => [logo].flat()[0]!;

function Column({
  src,
  company,
  height,
  color,
  name,
  current = false,
}: {
  src: string;
  company: string;
  height: number;
  color: string;
  name: string;
  current?: boolean;
}) {
  return (
    <div style={{ width: 88, display: "flex", flexDirection: "column", alignItems: "center" }}>
      <Tile src={src} company={company} size={44} />
      {/* Data bars are square. */}
      <div style={{ marginTop: 10, width: 56, height, background: color }} />
      <div
        style={{
          marginTop: 12,
          width: 88,
          height: LABEL,
          display: "flex",
          justifyContent: "center",
          textAlign: "center",
          fontFamily: "DM Mono",
          fontSize: 13,
          lineHeight: 1.35,
          letterSpacing: "0.04em",
          color: current ? INK.text : INK.muted,
        }}
      >
        {name.toUpperCase()}
      </div>
    </div>
  );
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const found = find((await params).id);
  if (!found) return discoverImage();
  const { stock, part } = found;
  // Tallest first, as the split chart draws them. These are stocks.ts's illustrative weights.
  const parts = [...stock.parts].sort((a, b) => b.w - a.w);
  const [stockLogo, ...partLogos] = await Promise.all(
    [stock.logo, ...parts.map((each) => firstLogo(each.logo))].map(logoUri),
  );
  const other = part.other && part.name === "Other";
  const lead = other ? "Trade the Rest of" : "Trade";
  const accent = other ? stock.name : part.name;

  return ogImage(
    "/trade",
    <div
      style={{
        flexGrow: 1,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
      }}
    >
      <div style={{ width: 500, display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <Tile src={partLogos[parts.indexOf(part)]!} company={firstLogo(part.logo)} size={72} />
          <span
            style={{
              fontFamily: "DM Mono",
              fontSize: 20,
              letterSpacing: "0.04em",
              color: INK.soft,
            }}
          >
            {`${part.name.toUpperCase()} · ${stock.name.toUpperCase()}`}
          </span>
        </div>
        <Headline lead={lead} accent={accent} size={(lead + accent).length <= 16 ? 84 : 64} />
        <div style={{ fontSize: 27, lineHeight: 1.4, color: INK.soft }}>
          {other
            ? `Everything else inside ${stock.name}, on its own.`
            : `The ${part.name} business inside ${stock.name}, on its own.`}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 22 }}>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 8 }}>
          <Column
            src={stockLogo!}
            company={stock.logo}
            height={WHOLE}
            color={INK.text}
            name={stock.name}
          />
          <div
            style={{
              width: 24,
              display: "flex",
              justifyContent: "center",
              paddingBottom: 12 + LABEL + WHOLE / 2 - 20,
              fontFamily: "Hubot Sans",
              fontSize: 40,
              lineHeight: 1,
              color: INK.muted,
            }}
          >
            =
          </div>
          {parts.map((each, i) => (
            <Column
              key={each.id}
              src={partLogos[i]!}
              company={firstLogo(each.logo)}
              height={Math.max(6, Math.round((WHOLE * each.w) / 100))}
              color={MARKS[Math.min(i, MARKS.length - 1)]!}
              name={each.name}
              current={each === part}
            />
          ))}
        </div>
        <div style={{ fontSize: 16, color: INK.muted }}>Illustrative split, not a live market.</div>
      </div>
    </div>,
  );
}
