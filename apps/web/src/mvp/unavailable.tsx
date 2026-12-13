import { ArrowRight } from "lucide-react";

// Shown in place of every page when GEO_BLOCK is on and the visitor is in the United States.
export default function Unavailable() {
  return (
    <main className="vx-launch-copy" style={{ minHeight: "100vh", justifyContent: "center" }}>
      <h1
        style={{
          margin: 0,
          fontFamily: "var(--font-display)",
          fontSize: "clamp(34px, 5vw, 64px)",
          lineHeight: 1.15,
          fontWeight: 400,
          textWrap: "balance",
        }}
      >
        Not Available in Your <span style={{ fontWeight: 600, color: "var(--brand)" }}>Region</span>
        .
      </h1>
      <p
        style={{
          margin: "16px 0 0",
          maxWidth: 560,
          fontSize: "clamp(16px, 1.3vw, 18px)",
          color: "var(--ink-soft)",
        }}
      >
        Verticals isn't available in the United States.
      </p>
      <a
        href="https://www.verticals.trade"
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
        Visit Website
        <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
      </a>
    </main>
  );
}
