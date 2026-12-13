import { cn } from "@verticals-app/ui/lib/utils";

// The "V": three short bars stepping down into one long bar, the whole set tilted 28°.
// Geometry and viewBoxes come from packages/brand (see its README).
function MarkBars() {
  return (
    <g transform="rotate(28)">
      <rect className="fill-mark-1" x="0" y="35.5" width="5.6" height="16.5" rx="1.23" />
      <rect className="fill-mark-2" x="7.8" y="43.4" width="5.2" height="11.8" rx="1.14" />
      <rect className="fill-mark-3" x="15.2" y="50" width="4.8" height="8.4" rx="1.06" />
      <rect className="fill-whole" x="22.2" y="13" width="8.2" height="50" rx="1.8" />
    </g>
  );
}

// Padded square viewBox, for placing the mark beside text or on its own.
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="-34.84 12.9 66 66" aria-hidden="true" className={cn("size-6", className)}>
      <MarkBars />
    </svg>
  );
}

// "horizontal": the mark beside the name. "markAsV": the mark replaces the capital V,
// as tall as the capitals and sitting on the baseline (tight viewBox).
export function Wordmark({
  className,
  form = "horizontal",
}: {
  className?: string;
  form?: "horizontal" | "markAsV";
}) {
  if (form === "markAsV") {
    return (
      <span className={cn("flex items-baseline text-2xl leading-none", className)}>
        <svg
          viewBox="-23.98 22.54 44.08 46.73"
          aria-hidden="true"
          className="h-[0.72em] w-[0.68em] shrink-0"
        >
          <MarkBars />
        </svg>
        <span className="font-logo font-bold tracking-[-0.02em]">erticals</span>
      </span>
    );
  }
  return (
    <span className={cn("flex items-center text-2xl leading-none", className)}>
      <LogoMark className="-mr-[0.04em] size-[1.15em]" />
      <span className="font-logo font-bold tracking-[-0.02em]">Verticals</span>
    </span>
  );
}
