"use client";

import { cn } from "@verticals-app/ui/lib/utils";
import { Rocket } from "lucide-react";
import { useState, type CSSProperties } from "react";

// Geometry of the 600x330 stage. Bars stand on the baseline at y=300.
// Colours follow the logo: the long bar is the whole, the three short bars its greens.
const bars = [
  { className: "vt-b0 fill-whole", x: 80, y: 100, width: 72, height: 200 },
  { className: "vt-b1 fill-mark-1", x: 268, y: 150, width: 56, height: 150 },
  { className: "vt-b2 fill-mark-2", x: 378, y: 196, width: 56, height: 104 },
  { className: "vt-b3 fill-mark-3", x: 488, y: 240, width: 56, height: 60 },
];

const labels = [
  { name: "SpaceX", left: "19.33%" },
  { name: "Starlink", left: "49.33%" },
  { name: "Launch", left: "67.67%" },
  { name: "xAI", left: "86%" },
];

const tileStyle = (delay: number): CSSProperties => ({
  animationDelay: `${delay}s`,
  filter: "drop-shadow(0 10px 14px var(--tile-shadow))",
});

export default function HowItWorks() {
  // A click skips to the finished split; another click plays it again.
  const [settled, setSettled] = useState(false);

  return (
    <figure className="mx-auto mt-16 flex max-w-[600px] flex-col gap-4">
      <button
        type="button"
        aria-pressed={settled}
        aria-label={
          settled
            ? "Replay the animation of the Verticals logo turning into SpaceX, Starlink, Launch and xAI"
            : "Skip the animation and show SpaceX split into Starlink, Launch and xAI"
        }
        onClick={() => setSettled((value) => !value)}
        className={cn(
          "relative block w-full cursor-pointer rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          settled && "vt-settled",
        )}
      >
        <svg
          viewBox="0 0 600 330"
          aria-hidden="true"
          className="block h-auto w-full overflow-visible"
        >
          <line
            className="vt-fade stroke-rule"
            x1="40"
            x2="560"
            y1="300.5"
            y2="300.5"
            strokeWidth="1"
          />
          {bars.map((bar) => (
            <rect key={bar.className} {...bar} rx="6" className={`vt-bar ${bar.className}`} />
          ))}
          <g className="vt-fade fill-ink-muted">
            <rect x="196" y="193" width="20" height="4" />
            <rect x="196" y="203" width="20" height="4" />
          </g>

          <g className="vt-pop" style={tileStyle(0)}>
            <rect x="84" y="24" width="64" height="64" rx="16" fill="#fff" />
            <svg x="96" y="36" width="40" height="40" viewBox="0 0 24 24">
              <path
                fill="#000"
                d="M24 7.417C8.882 8.287 1.89 14.75.321 16.28L0 16.583h2.797C10.356 9.005 21.222 7.663 24 7.417zm-17.046 6.35c-.472.321-.945.68-1.398 1.02l2.457 1.796h2.778zM2.948 10.8H.189l3.25 2.381c.473-.321 1.02-.661 1.512-.945Z"
              />
            </svg>
          </g>
          <g className="vt-pop" style={tileStyle(0.15)}>
            <rect x="270" y="86" width="52" height="52" rx="14" fill="#fff" />
            <image href="/logos/starlink.png" x="280" y="96" width="32" height="32" />
          </g>
          <g className="vt-pop" style={tileStyle(0.3)}>
            <rect x="380" y="132" width="52" height="52" rx="14" fill="#fff" />
            <Rocket x="392" y="144" width="28" height="28" color="#000" strokeWidth={1.75} />
          </g>
          <g className="vt-pop" style={tileStyle(0.45)}>
            <rect x="490" y="176" width="52" height="52" rx="14" fill="#fff" />
            <image href="/logos/xai.png" x="501" y="187" width="30" height="30" />
          </g>
        </svg>

        {labels.map(({ name, left }) => (
          <span
            key={name}
            aria-hidden="true"
            className="vt-fade absolute bottom-0 -translate-x-1/2 font-mono text-[10px] tracking-[0.04em] text-ink-soft uppercase sm:text-xs"
            style={{ left }}
          >
            {name}
          </span>
        ))}
      </button>
    </figure>
  );
}
