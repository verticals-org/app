// The canvas's Launch artboard, with the landing page's logo rows.
import { ArrowRight } from "lucide-react";

import { Footer, Nav, Tabs } from "./chrome";

// The landing page's rows (main, apps/web/src/app/page.tsx): fifteen listed companies to ten
// businesses inside them (6:4), each shown once. The rows hold 12 and 13 tiles, so centring
// them is enough to stagger the second row by half a tile. The end tiles run off the panel,
// so the best-known logos sit in the middle.
const ROWS = [
  "twitch.svg starlink.png netflix.svg coinbase.svg tesla.png spacex.svg microsoft.svg google.png instagram.svg youtube.svg palantir.svg robinhood.svg",
  "visa.svg uber.svg whatsapp.svg amd.svg xai.png apple.svg nvidia.svg meta.svg github.svg aws.svg android.svg amazon.png googlecloud.svg",
].map((row) => row.split(" "));

// Logos with no ring of their own fill half the tile; wide wordmarks fill more.
const FILL: Record<string, string> = {
  "apple.svg": "50%",
  "google.png": "50%",
  "microsoft.svg": "50%",
  "amd.svg": "84%",
  "coinbase.svg": "84%",
};

export function Launch() {
  return (
    <div className="vx-shell">
      <Nav active="launch" />
      <main className="vx-page">
        <section aria-labelledby="launch-title" className="vx-launch">
          <div aria-hidden="true" className="vx-launch-grid" />
          <div className="vx-launch-copy">
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 10,
                height: 31,
                padding: "0 14px 0 10px",
                borderRadius: 9999,
                background: "color-mix(in oklab, var(--brand) 12%, transparent)",
                fontFamily: "var(--font-display)",
                fontSize: 15,
                lineHeight: 1,
                color: "var(--ink-soft)",
              }}
            >
              <span
                style={{
                  padding: "3px 6px",
                  borderRadius: 9999,
                  background: "var(--brand)",
                  fontSize: 10,
                  fontWeight: 700,
                  color: "var(--brand-foreground)",
                  textTransform: "uppercase",
                }}
              >
                Coming Soon
              </span>
              Verticals Launch
            </span>
            <h1
              id="launch-title"
              style={{
                margin: "24px 0 0",
                fontFamily: "var(--font-display)",
                fontSize: "clamp(34px, 5vw, 64px)",
                lineHeight: 1.15,
                fontWeight: 400,
                textWrap: "balance",
              }}
            >
              Launch Your Own <span style={{ fontWeight: 600, color: "var(--brand)" }}>Cut</span>.
            </h1>
            <p
              style={{
                margin: "16px 0 0",
                maxWidth: 560,
                fontSize: "clamp(16px, 1.3vw, 18px)",
                lineHeight: 1.5,
                textWrap: "balance",
                color: "var(--ink-soft)",
              }}
            >
              Think Tesla is really Robotaxi, Optimus, Cars and Energy? Open that market and earn on
              its trades.
            </p>
            <a
              href="https://www.verticals.trade/#join"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                marginTop: 24,
                paddingBottom: 2,
                borderBottom: "1px solid var(--foreground)",
                fontFamily: "var(--font-display)",
                fontSize: 17,
                lineHeight: 1,
              }}
            >
              Join Waitlist
              <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
            </a>
          </div>
          <div aria-hidden="true" className="vx-launch-rows">
            {ROWS.map((row) => (
              <div key={row[0]}>
                {row.map((logo) => (
                  <span key={logo} className="vt-tile vt-tile-shadow">
                    <img
                      src={`/logos/${logo}`}
                      alt=""
                      style={{ width: FILL[logo] ?? "60%", height: FILL[logo] ?? "60%" }}
                    />
                  </span>
                ))}
              </div>
            ))}
          </div>
        </section>
      </main>
      <Footer />
      <Tabs active="launch" />
    </div>
  );
}
