import { z } from "zod";

import {
  registrationErrorCodes,
  type RegistrationResult,
  type SeasonRegistration,
} from "./registration.ts";

import { registrationPath } from "./registration-paths.ts";
const seconds = z.number().int().nonnegative().max(8_640_000_000_000);
const registrationCode = z.enum(registrationErrorCodes);
// The documented success data. The forwarder rebuilds upstream responses with these too.
export const registrationStatusSchema = z.object({
  window: z.enum(["not_open", "open", "closed"]),
  opensAt: seconds,
  closesAt: seconds,
  step: z.enum(["wallet_required", "x_required", "registered"]),
  provedWallet: z.string().nullable(),
  entryStatus: z.enum(["registered", "funding_pending", "funding_confirmed", "active"]).nullable(),
  lastError: registrationCode.nullable(),
});

export const challengeSchema = z.object({ message: z.string(), expiresAt: seconds });

const errorEnvelope = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
    retryable: z.boolean(),
    details: z.json(),
  }),
});

const unavailable = "Unable to check your entry. Try again.";
const middlewareMessages: ReadonlyMap<string, string> = new Map([
  ["not_found", "Season 0 registration is unavailable."],
  ["rate_limited", "Too many registration requests. Try again shortly."],
  ["request_timeout", "The registration request timed out. Try again."],
]);

export function createHttpRegistration(
  request: typeof fetch = (...args) => fetch(...args),
): SeasonRegistration {
  async function send<T>(
    schema: z.ZodType<T>,
    path: string,
    method: "GET" | "POST",
    body?: object,
  ): Promise<RegistrationResult<T>> {
    let response: Response;
    let payload: unknown;
    try {
      response = await request(registrationPath + path, {
        method,
        credentials: "same-origin",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        redirect: "error",
        ...(body && {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      });
      payload = await response.json();
    } catch {
      throw new Error(unavailable);
    }

    if (response.ok) {
      const result = z.object({ success: z.literal(true), data: schema }).safeParse(payload);
      if (result.success) return result.data;
    } else {
      const result = errorEnvelope.safeParse(payload);
      if (result.success) {
        const { code, retryable, details } = result.data.error;
        const registration = registrationCode.safeParse(code);
        if (registration.success && details === null) {
          return {
            success: false,
            error: { code: registration.data, message: unavailable, retryable, details },
          };
        }
        throw new Error(middlewareMessages.get(code) ?? unavailable);
      }
    }
    throw new Error(unavailable);
  }

  return {
    status: () => send(registrationStatusSchema, "", "GET"),
    challenge: (body) => send(challengeSchema, "/challenge", "POST", body),
    proof: (body) => send(registrationStatusSchema, "/proof", "POST", body),
    startX: (body) => send(z.object({ authorizationUrl: z.url() }), "/x/start", "POST", body),
  };
}
