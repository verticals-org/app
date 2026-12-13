import { request as httpsRequest } from "node:https";
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";
import bs58 from "bs58";
import { z } from "zod";

import { challengeSchema, registrationStatusSchema } from "./http.ts";
import { registrationErrorCodes } from "./registration.ts";

import {
  isXAuthorization,
  mvpOrigin,
  registrationCallbackPath,
  registrationHost,
  registrationOrigin,
  registrationPage,
  registrationPath,
  registrationPrivacyHeaders,
} from "./registration-paths.ts";

const cookieName = "__Host-verticals-season-0";
const startPath = `${registrationPath}/x/start`;
const challengePath = `${registrationPath}/challenge`;
const proofPath = `${registrationPath}/proof`;
const json = "application/json";
const postFields = new Map([
  [challengePath, "wallet"],
  [proofPath, "signature"],
  [startPath, "expectedWallet"],
]);

// The registration API and the bearer token its private listener requires.
export type RegistrationUpstream = { url: URL; token: string };

export function registrationUpstream(
  enabled: boolean,
  value: string | undefined,
  token: string | undefined,
): RegistrationUpstream | undefined {
  // The API accepts exactly 64 lowercase hex characters and answers 404 to anything else.
  if (!enabled || !value || !token || !/^[0-9a-f]{64}$/.test(token)) return;
  const url = URL.parse(value);
  if (
    url?.protocol === "https:" &&
    (value === url.origin || value === `${url.origin}/`) &&
    url.hostname !== registrationHost
  ) {
    return { url, token };
  }
}

type UpstreamRequest = {
  method: string;
  path: string;
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
};

async function sendRegistration(url: URL, { body, ...options }: UpstreamRequest) {
  // Next's patched fetch records the request URL in tracing. Keep the callback query
  // out of that layer and use HTTPS directly, which also leaves redirects unfollowed.
  const incoming = await new Promise<IncomingMessage>((resolve, reject) => {
    const outgoing = httpsRequest(url, options, resolve);
    outgoing.on("error", reject);
    outgoing.end(body);
  });
  const headers = new Headers();
  for (const key of ["content-type", "location", "set-cookie"]) {
    const values = incoming.headersDistinct[key] ?? [];
    for (const value of values) headers.append(key, value);
  }
  const status = incoming.statusCode ?? 502;
  if (status >= 300 && status < 400) {
    incoming.destroy();
    return new Response(null, { status, headers });
  }

  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of incoming) {
    bytes += chunk.length;
    if (bytes > 16_384) throw new Error("Registration response exceeds its size limit");
    chunks.push(chunk);
  }
  return new Response(bytes ? Buffer.concat(chunks) : null, { status, headers });
}

// X start must hand back an X authorization URL, rebuilt from its parsed form.
const xStart = z.object({
  authorizationUrl: z.string().transform((value, context) => {
    const url = URL.parse(value);
    if (url && isXAuthorization(url)) return url.href;
    context.addIssue({ code: "custom", message: "Not an X authorization URL" });
    return z.NEVER;
  }),
});
// The success data each route documents. Anything else from upstream is unexpected.
const successData = new Map<string, z.ZodType>([
  [registrationPath, registrationStatusSchema],
  [challengePath, challengeSchema],
  [proofPath, registrationStatusSchema],
  [startPath, xStart],
]);
// Registration errors, plus the API's own middleware limits on the private listener.
const upstreamFailure = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.enum([
      ...registrationErrorCodes,
      "storage_unavailable",
      "rate_limited",
      "request_timeout",
    ]),
    message: z.string().max(200),
    retryable: z.boolean(),
  }),
});

// Rebuild the documented envelope from its documented fields only, or return undefined.
function documentedResponse(pathname: string, status: number, payload: unknown) {
  const data = successData.get(pathname);
  if (status === 200 && data) {
    const success = z.object({ success: z.literal(true), data }).safeParse(payload);
    return success.success ? success.data : undefined;
  }
  const failure = status >= 400 && upstreamFailure.safeParse(payload);
  if (failure && failure.success)
    return { success: false, error: { ...failure.data.error, details: null } };
}

export function registrationFailure(status: number, code: string, message: string) {
  return Response.json(
    { success: false, error: { code, message, retryable: status === 502, details: null } },
    { status, headers: registrationPrivacyHeaders },
  );
}

async function readRegistrationBody(
  request: Pick<Request, "headers"> & { body?: Request["body"] },
  field: string,
) {
  if (!request.body || request.headers.get("content-type")?.split(";")[0]?.trim() !== json) return;
  const reader = request.body.getReader();

  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4096) {
        await reader.cancel();
        return;
      }
      text += decoder.decode(value, { stream: true });
    }
    const data: unknown = JSON.parse(text + decoder.decode());
    if (!data || typeof data !== "object" || Object.keys(data).length !== 1 || !(field in data)) {
      return;
    }
    const value: unknown = Reflect.get(data, field);
    if (typeof value !== "string" || !value) return;
    if (field === "expectedWallet" && (value.length > 44 || bs58.decode(value).length !== 32)) {
      return;
    }
    return JSON.stringify({ [field]: value });
  } catch {
    return;
  } finally {
    reader.releaseLock();
  }
}

function callbackQuery(search: string) {
  // Bound the entire encoded query, including metadata that is discarded.
  if (!search || Buffer.byteLength(search) > 4096) return;
  // A raw request target must use ASCII and percent-encode whitespace and fragments.
  if (/[^!-~]|#/.test(search)) return;
  const seen = new Set<string>();
  const forwarded: string[] = [];

  for (const pair of search.slice(1).split("&")) {
    const separator = pair.indexOf("=");
    if (separator < 1) return;
    const key = pair.slice(0, separator);
    const isOAuthField = key === "state" || key === "code" || key === "error";
    if ((!isOAuthField && key !== "error_description" && key !== "error_uri") || seen.has(key)) {
      return;
    }
    let value: string;
    try {
      value = decodeURIComponent(pair.slice(separator + 1).replaceAll("+", " "));
    } catch {
      return;
    }
    if (
      isOAuthField &&
      (!value.trim() || [...value].some((character) => character < " " || character === "\x7f"))
    )
      return;
    seen.add(key);
    if (isOAuthField) forwarded.push(pair);
  }

  if (seen.has("state") && seen.has("code") !== seen.has("error")) {
    return `?${forwarded.join("&")}`;
  }
}

function registrationCookie(value: string) {
  const [pair, ...parts] = value.split(";").map((part) => part.trim());
  const attributes = parts.map((part) => part.toLowerCase());
  return (
    pair?.startsWith(`${cookieName}=`) &&
    attributes.includes("path=/") &&
    attributes.includes("secure") &&
    attributes.includes("httponly") &&
    attributes.includes("samesite=lax") &&
    !attributes.some((attribute) => /^domain\s*=/.test(attribute))
  );
}

export async function forwardRegistration(
  request: Pick<Request, "method" | "headers" | "signal" | "url"> & { body?: Request["body"] },
  upstream: RegistrationUpstream | undefined,
  geoBlocked: boolean,
  send = sendRegistration,
) {
  // Off this host or unconfigured, signup does not exist, so it answers 404 before the geo block.
  if (!upstream || request.headers.get("host") !== registrationHost) {
    return registrationFailure(404, "not_found", "Registration is unavailable.");
  }
  if (geoBlocked)
    return registrationFailure(403, "origin_rejected", "Registration is unavailable.");

  // Next has already parsed the target and re-encoded its query as form data, so the API gets the
  // same decoded values. A query already in that form, as X sends it, keeps its exact bytes.
  const { pathname, search } = new URL(request.url);
  const { method } = request;
  const field = postFields.get(pathname);
  const callback = pathname === registrationCallbackPath;
  const allowedMethod = callback || pathname === registrationPath ? "GET" : field ? "POST" : null;
  if (!allowedMethod) return registrationFailure(404, "not_found", "Registration is unavailable.");
  if (method !== allowedMethod) {
    return registrationFailure(405, "method_not_allowed", "Registration method is unavailable.");
  }
  const query = callback ? callbackQuery(search) : "";
  if (query === undefined || (search && !callback)) {
    return registrationFailure(400, "bad_request", "Invalid registration request.");
  }

  // Only the upstream sees the token and the client IP. Vercel sets x-real-ip itself.
  const headers: Record<string, string> = { Authorization: `Bearer ${upstream.token}` };
  const clientIp = request.headers.get("x-real-ip");
  if (clientIp && isIP(clientIp)) headers["X-VX-Client-IP"] = clientIp;
  let body: string | undefined;
  if (field) {
    const origin = request.headers.get("origin");
    if (origin !== registrationOrigin) {
      return registrationFailure(403, "origin_rejected", "Open registration from the app.");
    }
    body = await readRegistrationBody(request, field);
    if (!body) return registrationFailure(400, "bad_request", "Invalid registration request.");
    headers.Origin = origin;
    headers["Content-Type"] = json;
    headers["Content-Length"] = String(Buffer.byteLength(body));
  }
  const cookies = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${cookieName}=`));
  if (cookies?.[0]) headers.Cookie = cookies[0];
  if (cookies && cookies.length > 1) {
    return registrationFailure(400, "bad_request", "Invalid registration request.");
  }

  // Nothing the upstream returns may carry the token or the client IP back to the browser.
  const privateValues = [upstream.token, headers["X-VX-Client-IP"]].filter((value) => value);
  const exposes = (text: string) => privateValues.some((value) => text.includes(value!));

  try {
    const response = await send(new URL(pathname, upstream.url), {
      method,
      path: pathname + query,
      headers,
      body,
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
    });
    const output = new Headers(registrationPrivacyHeaders);
    const session = response.headers.getSetCookie().filter(registrationCookie);
    if (session.length > 1) throw new Error("Ambiguous registration cookie");
    if (session[0] && exposes(session[0]))
      throw new Error("Registration cookie exposes a private value");
    if (session[0]) output.set("Set-Cookie", session[0]);

    // The API's private listener answers a bodyless 404 to a wrong token or an unmounted route.
    if (response.status === 404) {
      return registrationFailure(404, "not_found", "Registration is unavailable.");
    }
    const location = response.headers.get("location");
    if (
      callback &&
      response.status === 303 &&
      (location === registrationPage || location === registrationOrigin + registrationPage)
    ) {
      output.set("Location", registrationPage);
      return new Response(null, { status: 303, headers: output });
    }
    if (response.status >= 300 && response.status < 400) {
      throw new Error("Unexpected registration redirect");
    }
    if (response.headers.get("content-type")?.split(";")[0]?.trim() !== json) {
      throw new Error("Expected a registration JSON response");
    }

    if (callback) throw new Error("Unexpected registration callback response");

    const text = await response.text();
    const payload = documentedResponse(pathname, response.status, JSON.parse(text));
    if (!payload || exposes(text) || exposes(JSON.stringify(payload))) {
      throw new Error("Unexpected registration response");
    }
    output.set("X-Content-Type-Options", "nosniff");
    if (pathname === registrationPath) {
      output.set("Vary", "Origin");
      // The main app's other host may read the window, never with credentials. Nothing else
      // crosses origins: the writes and the callback stay same-origin.
      if (response.status === 200 && request.headers.get("origin") === mvpOrigin) {
        output.set("Access-Control-Allow-Origin", mvpOrigin);
      }
    }
    return Response.json(payload, { status: response.status, headers: output });
  } catch {
    return registrationFailure(502, "unavailable", "Registration is temporarily unavailable.");
  }
}
