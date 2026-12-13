"use server";

import { Resend } from "resend";
import { z } from "zod";

import { ENV } from "@/env.server";

export type WaitlistState =
  | { status: "idle" }
  | { status: "joined" | "already"; email: string }
  // `email` echoes what was typed, because React clears the form after each submit.
  | { status: "error"; message: string; email: string };

const emailSchema = z.email().max(254);

const GENERIC_ERROR = "Something went wrong. Please try again in a moment.";

export async function joinWaitlist(
  _previous: WaitlistState,
  formData: FormData,
): Promise<WaitlistState> {
  // Bots fill the hidden field; answer as if it worked so they move on.
  if (formData.get("company")) {
    return { status: "joined", email: "" };
  }

  const typed = String(formData.get("email") ?? "").trim();
  const parsed = emailSchema.safeParse(typed.toLowerCase());
  if (!parsed.success) {
    return { status: "error", message: "Enter a valid email address.", email: typed };
  }
  const email = parsed.data;
  const failed: WaitlistState = { status: "error", message: GENERIC_ERROR, email: typed };

  const apiKey = ENV.RESEND_API_KEY;
  if (!apiKey) {
    console.error("joinWaitlist: RESEND_API_KEY is not set");
    return failed;
  }
  const resend = new Resend(apiKey);

  const existing = await resend.contacts.get({ email });
  if (existing.data) {
    return { status: "already", email };
  }
  if (existing.error && existing.error.name !== "not_found") {
    console.error("joinWaitlist: contact lookup failed", existing.error);
    return failed;
  }

  const segmentId = ENV.RESEND_SEGMENT_ID;
  const created = await resend.contacts.create({
    email,
    segments: segmentId ? [{ id: segmentId }] : undefined,
  });
  if (created.error) {
    console.error("joinWaitlist: contact create failed", created.error);
    return failed;
  }

  // Starts the "Waitlist welcome" automation in Resend. The signup already
  // succeeded, so a failure here is logged rather than shown to the visitor.
  const welcomed = await resend.events.send({ event: "waitlist.joined", email });
  if (welcomed.error) {
    console.error("joinWaitlist: waitlist.joined event failed", welcomed.error);
  }

  return { status: "joined", email };
}
