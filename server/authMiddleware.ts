import type { User } from "@supabase/supabase-js";
import type { Request, Response } from "express";
import { getSupabaseAdmin, isSupabaseAdminConfigured } from "./supabaseAdmin.ts";

export interface AuthenticatedRequest extends Request {
  authUser?: User;
}

const ADMIN_EMAILS = new Set(
  [
    (process.env.ADMIN_NOTIFICATION_EMAIL || "").trim().toLowerCase(),
    (process.env.CEO_EMAIL || "").trim().toLowerCase(),
    "chitlashivateja8099@gmail.com",
  ].filter(Boolean)
);

export function isAdminUser(user: User | null | undefined): boolean {
  if (!user?.email) return false;
  return Boolean(user.email_confirmed_at) && ADMIN_EMAILS.has(user.email.trim().toLowerCase());
}

/**
 * Extracts and verifies a Supabase Bearer JWT using the server service-role client.
 * Returns null if header is absent, invalid, or Supabase server credentials are missing.
 */
export async function resolveAuthUser(req: Request): Promise<User | null> {
  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  if (!token) return null;

  const supabase = getSupabaseAdmin();
  if (!supabase) return null;

  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) return null;
    return data.user;
  } catch {
    return null;
  }
}

/**
 * Requires a valid verified Supabase Auth session for state-changing endpoints.
 */
export async function requireAuthenticatedUser(
  req: AuthenticatedRequest,
  res: Response
): Promise<User | null> {
  if (!isSupabaseAdminConfigured()) {
    res.status(503).json({
      code: "SUPABASE_SERVER_UNCONFIGURED",
      error: "Server authentication is unavailable: configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
    });
    return null;
  }

  const user = await resolveAuthUser(req);
  if (!user) {
    res.status(401).json({
      code: "UNAUTHORIZED",
      error: "Authentication required. Please sign in with a verified HappyFarm account.",
    });
    return null;
  }

  req.authUser = user;
  return user;
}

/**
 * Requires an authenticated verified admin account.
 */
export async function requireAdminUser(
  req: AuthenticatedRequest,
  res: Response
): Promise<User | null> {
  const user = await requireAuthenticatedUser(req, res);
  if (!user) return null;
  if (!isAdminUser(user)) {
    res.status(403).json({
      code: "FORBIDDEN",
      error: "Admin authorization required for this endpoint.",
    });
    return null;
  }
  return user;
}

/**
 * Lightweight in-memory sliding-window rate limiter per IP + bucket key.
 * Best-effort defense against abuse on public AI endpoints.
 */
const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(
  key: string,
  maxRequests = 20,
  windowMs = 60_000
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const existing = (rateBuckets.get(key) || []).filter((ts) => ts > cutoff);

  if (existing.length >= maxRequests) {
    const oldest = existing[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(key, existing);
    return { allowed: false, retryAfterSec };
  }

  existing.push(now);
  rateBuckets.set(key, existing);

  // Periodic cleanup to avoid unbounded memory growth
  if (rateBuckets.size > 500) {
    for (const [k, timestamps] of rateBuckets.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, fresh);
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}

export function getClientIp(req: Request): string {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) {
    return fwd.split(",")[0].trim();
  }
  return req.socket?.remoteAddress || "unknown";
}
