"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

// One tap flips between light and dark. Icons swap through the `dark:` variant,
// so the server render matches whatever theme next-themes applies.
export function ModeToggle() {
  const { resolvedTheme, setTheme } = useTheme();

  return (
    <button
      type="button"
      aria-label="Toggle light and dark theme"
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
      className="grid size-10 flex-none place-items-center rounded-full border border-nav-border text-foreground transition-colors hover:bg-brand/10 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none sm:size-11"
    >
      <Sun className="size-[18px] dark:hidden" strokeWidth={1.75} />
      <Moon className="hidden size-[18px] dark:block" strokeWidth={1.75} />
    </button>
  );
}
