import { Wordmark } from "./logo";
import { ModeToggle } from "./mode-toggle";

const links = [
  { href: "#how", label: "How it works" },
  { href: "#why", label: "Why Verticals" },
  { href: "https://x.com/VerticalsTrade", label: "X / Twitter" },
] as const;

export default function Header() {
  return (
    <header className="sticky top-0 z-10 h-0">
      <div className="px-3 pt-3 sm:px-[clamp(16px,5vw,72px)]">
        <nav
          aria-label="Main"
          className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 rounded-full border border-nav-border bg-nav pr-1.5 pl-4 shadow-[inset_0_0_36px_var(--nav-glow)] backdrop-blur-md sm:pl-5"
        >
          <a href="#top" aria-label="Verticals home" className="text-foreground">
            <Wordmark form="markAsV" className="text-[22px] sm:text-2xl" />
          </a>
          <div className="flex items-center gap-8">
            {links.map(({ href, label }) => (
              <a
                key={href}
                href={href}
                className="font-display hidden text-base leading-none text-foreground/90 transition-colors hover:text-foreground md:inline"
              >
                {label}
              </a>
            ))}
            <div className="flex items-center gap-1.5">
              <a
                href="#join"
                className="font-display inline-flex h-10 items-center rounded-full bg-brand px-4 text-[15px] font-semibold whitespace-nowrap text-brand-foreground transition-opacity hover:opacity-90 sm:h-11 sm:px-6 sm:text-[17px]"
              >
                Join Waitlist
              </a>
              <ModeToggle />
            </div>
          </div>
        </nav>
      </div>
    </header>
  );
}
