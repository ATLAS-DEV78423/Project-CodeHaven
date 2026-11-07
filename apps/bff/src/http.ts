import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

/** Cookie names depend on the transport: `__Host-` requires Secure, Path=/ and no Domain. */
export interface CookieNames {
  readonly access: string;
  readonly refresh: string;
  readonly csrf: string;
  /**
   * The PKCE verifier, held for the length of one provider round trip.
   *
   * It is a cookie rather than a server-side map for the reason the rest of this
   * design is: there is one process and no shared store, and a cookie the page
   * cannot read is exactly the guarantee PKCE needs — the browser receives a code
   * it has no way to spend.
   */
  readonly pkce: string;
}

export const cookieNames = (secure: boolean): CookieNames =>
  secure
    ? {
        access: "__Host-ch_at",
        refresh: "__Host-ch_rt",
        csrf: "__Host-ch_csrf",
        pkce: "__Host-ch_pkce",
      }
    : { access: "ch_at", refresh: "ch_rt", csrf: "ch_csrf", pkce: "ch_pkce" };

export const parseCookies = (header: string | undefined): Record<string, string> => {
  if (header === undefined) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name !== "") out[name] = decodeURIComponent(value);
  }
  return out;
};

export interface CookieOptions {
  readonly maxAge?: number;
  readonly httpOnly?: boolean;
  readonly secure: boolean;
}

export const serializeCookie = (name: string, value: string, options: CookieOptions): string => {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", "SameSite=Lax"];
  if (options.httpOnly === true) parts.push("HttpOnly");
  if (options.secure) parts.push("Secure");
  if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
  return parts.join("; ");
};

export const clearedCookie = (name: string, secure: boolean, httpOnly: boolean): string =>
  serializeCookie(name, "", { maxAge: 0, httpOnly, secure });

/** Double-submit: the header must equal the cookie. Length is compared first, then bytes. */
export const csrfMatches = (
  headerValue: string | undefined,
  cookieValue: string | undefined,
): boolean => {
  if (headerValue === undefined || cookieValue === undefined) return false;
  const a = Buffer.from(headerValue);
  const b = Buffer.from(cookieValue);
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
};

export const sendJson = (
  response: ServerResponse,
  status: number,
  body: unknown,
  cookies: readonly string[] = [],
): void => {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload).toString(),
    "cache-control": "no-store",
    ...(cookies.length > 0 ? { "set-cookie": [...cookies] } : {}),
  });
  response.end(payload);
};

export class BadRequest extends Error {
  readonly status: number;
  readonly code: string;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = "BadRequest";
    this.status = status;
    this.code = code;
  }
}

const MAX_BODY = 8 * 1024;

export const readJsonBody = async (request: IncomingMessage): Promise<Record<string, unknown>> => {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    total += buffer.length;
    if (total > MAX_BODY) throw new BadRequest("body_too_large", "request body is too large", 413);
    chunks.push(buffer);
  }
  if (total === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new BadRequest("invalid_json", "request body is not valid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new BadRequest("invalid_json", "request body must be a JSON object");
  }
  return parsed as Record<string, unknown>;
};

export const requireString = (body: Record<string, unknown>, field: string): string => {
  const value = body[field];
  if (typeof value !== "string" || value.trim() === "") {
    throw new BadRequest("invalid_request", `${field} is required`);
  }
  return value;
};

/** A field that may be absent, but must be a string if it is there at all. */
export const optionalString = (
  body: Record<string, unknown>,
  field: string,
): string | undefined => {
  const value = body[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string")
    throw new BadRequest("invalid_request", `${field} must be a string`);
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
};
