import crypto from "crypto";
import type { Request, Response, NextFunction } from "express";
import type http from "http";

const COOKIE_NAME = "delilah_admin_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

// Rate limiting map: IP -> { failures, resetAt }
const failedAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_FAILURES = 8;
const LOCKOUT_WINDOW_MS = 1000 * 60 * 5; // 5 minutes

// Per-process fallback secret if ADMIN_SESSION_SECRET is not provided in .env
const RUNTIME_FALLBACK_SECRET = crypto.randomBytes(32).toString("hex");

function getSigningSecret(): string {
  return process.env.ADMIN_SESSION_SECRET || RUNTIME_FALLBACK_SECRET;
}

export function getAdminPin(): string {
  const envPin = (process.env.ADMIN_PIN || "").trim();
  const envPass = (process.env.ADMIN_PASSWORD || "").trim();
  if (envPin) return envPin;
  // Provide a clearly logged default PIN for local development when neither PIN nor Password is set
  if (!envPass) return "2468";
  return "";
}

export function getAdminPassword(): string {
  return (process.env.ADMIN_PASSWORD || "").trim();
}

export function isUsingDefaultPin(): boolean {
  return !(process.env.ADMIN_PIN || "").trim() && !(process.env.ADMIN_PASSWORD || "").trim();
}

export function getAuthConfigStatus() {
  return {
    hasPin: Boolean(getAdminPin()),
    hasPassword: Boolean(getAdminPassword()),
    usingDefaultPin: isUsingDefaultPin(),
  };
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyAdminCredential(input: string): boolean {
  const trimmed = (input || "").trim();
  if (!trimmed) return false;

  const pin = getAdminPin();
  const password = getAdminPassword();

  if (pin && safeEqual(trimmed, pin)) return true;
  if (password && safeEqual(trimmed, password)) return true;
  return false;
}

function signPayload(payloadB64: string): string {
  return crypto
    .createHmac("sha256", getSigningSecret())
    .update(payloadB64)
    .digest("base64url");
}

export function createAdminSessionToken(): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const payload = JSON.stringify({ role: "admin", exp: expiresAt, jti: crypto.randomBytes(8).toString("hex") });
  const payloadB64 = Buffer.from(payload, "utf8").toString("base64url");
  const sig = signPayload(payloadB64);
  return {
    token: `${payloadB64}.${sig}`,
    expiresAt,
  };
}

export function verifyAdminSessionToken(token?: string | null): { valid: boolean; expiresAt?: number } {
  if (!token || typeof token !== "string") return { valid: false };
  const parts = token.split(".");
  if (parts.length !== 2) return { valid: false };

  const [payloadB64, sig] = parts;
  const expectedSig = signPayload(payloadB64);
  if (!safeEqual(sig, expectedSig)) return { valid: false };

  try {
    const decoded = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (decoded.role !== "admin" || typeof decoded.exp !== "number" || decoded.exp < Date.now()) {
      return { valid: false };
    }
    return { valid: true, expiresAt: decoded.exp };
  } catch {
    return { valid: false };
  }
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function extractSessionToken(req: http.IncomingMessage | Request): string | null {
  // 1. HttpOnly Cookie (preferred for hosted web & iOS Safari)
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[COOKIE_NAME]) return cookies[COOKIE_NAME];

  // 2. Authorization Bearer header fallback
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }

  return null;
}

export function isRequestAdmin(req: http.IncomingMessage | Request): boolean {
  const token = extractSessionToken(req);
  return verifyAdminSessionToken(token).valid;
}

export function getAdminSessionInfo(req: http.IncomingMessage | Request) {
  const token = extractSessionToken(req);
  const check = verifyAdminSessionToken(token);
  return {
    isAdmin: check.valid,
    mode: check.valid ? ("admin" as const) : ("user" as const),
    expiresAt: check.expiresAt || null,
    authConfig: getAuthConfigStatus(),
  };
}

export function setAdminSessionCookie(res: Response, token: string, req: Request) {
  const isHttps =
    req.secure ||
    req.headers["x-forwarded-proto"] === "https" ||
    process.env.NODE_ENV === "production";

  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    `Path=/`,
    `HttpOnly`,
    `SameSite=Lax`,
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttps) {
    parts.push("Secure");
  }
  res.setHeader("Set-Cookie", parts.join("; "));
}

export function clearAdminSessionCookie(res: Response) {
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}

export function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const record = failedAttempts.get(ip);
  if (!record || record.resetAt < now) {
    return { allowed: true };
  }
  if (record.count >= MAX_FAILURES) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((record.resetAt - now) / 1000),
    };
  }
  return { allowed: true };
}

export function recordAuthFailure(ip: string) {
  const now = Date.now();
  const record = failedAttempts.get(ip);
  if (!record || record.resetAt < now) {
    failedAttempts.set(ip, { count: 1, resetAt: now + LOCKOUT_WINDOW_MS });
  } else {
    record.count += 1;
  }
}

export function clearAuthFailures(ip: string) {
  failedAttempts.delete(ip);
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!isRequestAdmin(req)) {
    return res.status(403).json({
      error: "Admin mode required. Unlock with your PIN or password first.",
      code: "ADMIN_REQUIRED",
    });
  }
  next();
}
