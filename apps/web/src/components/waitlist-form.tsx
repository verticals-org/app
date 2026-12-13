"use client";

import { Button } from "@verticals-app/ui/components/button";
import { Input } from "@verticals-app/ui/components/input";
import { cn } from "@verticals-app/ui/lib/utils";
import { Check, LoaderCircle } from "lucide-react";
import { useActionState, useState } from "react";

import { joinWaitlist, type WaitlistState } from "@/app/actions/join-waitlist";

const initialState: WaitlistState = { status: "idle" };

export default function WaitlistForm() {
  // Remounting the inner form is the simplest way to clear the action state.
  const [attempt, setAttempt] = useState(0);
  return <WaitlistFormInner key={attempt} onReset={() => setAttempt((n) => n + 1)} />;
}

function WaitlistFormInner({ onReset }: { onReset: () => void }) {
  const [state, formAction, pending] = useActionState(joinWaitlist, initialState);

  if (state.status === "joined" || state.status === "already") {
    const already = state.status === "already";
    return (
      <div
        role="status"
        className="mt-9 flex w-full max-w-[520px] items-start gap-4 rounded-3xl border border-brand/30 bg-nav p-6 text-left shadow-[inset_0_0_36px_var(--nav-glow)] backdrop-blur-md"
      >
        <span className="grid size-9 flex-none place-items-center rounded-full bg-brand/15 text-brand">
          <Check className="size-[18px]" strokeWidth={2.4} />
        </span>
        <div className="flex min-w-0 flex-col gap-1.5">
          <strong className="font-display text-[26px] leading-tight font-normal">
            {already ? "You're already on the list." : "You're on the list."}
          </strong>
          <span className="text-base [overflow-wrap:anywhere] text-ink-soft">
            {already
              ? `${state.email} is signed up. We will be in touch when early access opens.`
              : `We will email ${state.email || "you"} when early access opens.`}
          </span>
          <div className="mt-2 flex flex-wrap items-center gap-5">
            <a
              href="https://x.com/VerticalsTrade"
              className="font-display text-[17px] font-semibold text-brand hover:opacity-80"
            >
              Follow @VerticalsTrade
            </a>
            <button
              type="button"
              onClick={onReset}
              className="text-[15px] text-ink-muted underline hover:text-foreground"
            >
              Use another email
            </button>
          </div>
        </div>
      </div>
    );
  }

  const error = state.status === "error" ? state.message : null;
  const typedEmail = state.status === "error" ? state.email : "";

  return (
    <div className="mt-9 flex w-full max-w-[520px] flex-col gap-2.5">
      <form
        action={formAction}
        noValidate
        className={cn(
          "flex flex-wrap gap-1.5 rounded-[28px] border bg-nav p-[5px] shadow-[inset_0_0_36px_var(--nav-glow)] backdrop-blur-md sm:rounded-full",
          error ? "border-destructive/75" : "border-nav-border",
        )}
      >
        <label htmlFor="waitlist-email" className="sr-only">
          Email address
        </label>
        <Input
          id="waitlist-email"
          type="email"
          name="email"
          autoComplete="email"
          placeholder="you@example.com"
          defaultValue={typedEmail}
          required
          disabled={pending}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "waitlist-error" : undefined}
          className="h-[46px] min-w-0 flex-[1_1_220px] rounded-full border-0 bg-transparent px-[18px] text-base placeholder:text-ink-muted focus-visible:ring-0 md:text-base dark:bg-transparent aria-invalid:ring-0"
        />
        {/* Honeypot: hidden from people, often filled in by bots. */}
        <input
          type="text"
          name="company"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          className="hidden"
        />
        <Button
          type="submit"
          disabled={pending}
          className="font-display h-[46px] flex-[1_0_auto] gap-2 rounded-full bg-brand px-6 text-[17px] font-semibold text-brand-foreground hover:bg-brand/90"
        >
          {pending ? "Joining…" : "Join Waitlist"}
          {pending && <LoaderCircle className="size-4 animate-spin" />}
        </Button>
      </form>
      {error && (
        <p
          id="waitlist-error"
          role="alert"
          className="pl-[18px] text-left text-sm text-destructive"
        >
          {error}
        </p>
      )}
    </div>
  );
}
