import crypto from "crypto";
import { getSupabaseAdmin } from "./supabaseAdmin.ts";

export const QR_SESSION_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const QR_ALLOWED_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);
export const MAX_CAPTURE_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB decoded

const SESSION_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

export interface CaptureSessionRecord {
  sessionId: string;
  farmerUid: string;
  farmerName: string;
  nonce: string;
  status: "waiting" | "captured";
  imageDataUrl?: string;
  capturedAt?: string;
  usedAt?: string;
  expiresAt: number;
  createdAt: number;
}

// Local single-process fallback cache (used only if `capture_sessions` table isn't migrated yet)
const localCaptureSessions = new Map<string, CaptureSessionRecord>();

let ephemeralSecret: string | null = null;

function getSigningSecret(): string {
  const configured = (process.env.QR_SIGNING_SECRET || "").trim();
  if (configured && configured.length >= 16) return configured;

  // Deterministic server-only derivation from SUPABASE_SERVICE_ROLE_KEY so stateless
  // serverless instances share the same HMAC secret when QR_SIGNING_SECRET isn't set.
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (serviceKey) {
    return crypto
      .createHash("sha256")
      .update(`happyfarm-qr-v1:${serviceKey}`)
      .digest("hex");
  }

  if (!ephemeralSecret) {
    ephemeralSecret = crypto.randomBytes(32).toString("hex");
  }
  return ephemeralSecret;
}

export function isValidSessionId(sessionId: string): boolean {
  return SESSION_ID_RE.test(sessionId);
}

/**
 * Generates an HMAC-SHA256 signed QR token binding sessionId, expiry, and nonce.
 * Never embeds email, phone, or Aadhaar PII inside QR payloads.
 */
export function signCaptureToken(payload: {
  sessionId: string;
  nonce: string;
  expiresAt: number;
}): string {
  const encodedPayload = Buffer.from(
    JSON.stringify({
      s: payload.sessionId,
      n: payload.nonce,
      e: payload.expiresAt,
    }),
    "utf8"
  ).toString("base64url");

  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encodedPayload)
    .digest("base64url");

  return `${encodedPayload}.${sig}`;
}

export type TokenVerificationResult =
  | { ok: true; sessionId: string; nonce: string; expiresAt: number }
  | { ok: false; code: "MISSING_TOKEN" | "MALFORMED_TOKEN" | "INVALID_SIGNATURE" | "SESSION_MISMATCH" | "EXPIRED_TOKEN"; error: string };

export function verifyCaptureToken(
  token: string | undefined | null,
  expectedSessionId: string
): TokenVerificationResult {
  if (!token || typeof token !== "string" || !token.trim()) {
    return { ok: false, code: "MISSING_TOKEN", error: "QR verification token is missing." };
  }

  const parts = token.trim().split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, code: "MALFORMED_TOKEN", error: "Invalid QR token format." };
  }

  const [encodedPayload, providedSig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encodedPayload)
    .digest("base64url");

  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, code: "INVALID_SIGNATURE", error: "QR code signature verification failed (tampered or invalid QR)." };
  }

  let parsed: { s?: string; n?: string; e?: number };
  try {
    parsed = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
  } catch {
    return { ok: false, code: "MALFORMED_TOKEN", error: "QR payload could not be parsed." };
  }

  if (!parsed?.s || !parsed?.n || typeof parsed?.e !== "number") {
    return { ok: false, code: "MALFORMED_TOKEN", error: "QR payload is incomplete." };
  }

  if (parsed.s !== expectedSessionId) {
    return { ok: false, code: "SESSION_MISMATCH", error: "QR token does not match this capture session." };
  }

  if (Date.now() > parsed.e) {
    return { ok: false, code: "EXPIRED_TOKEN", error: "This QR code has expired. Please generate a new QR code on your desktop." };
  }

  return { ok: true, sessionId: parsed.s, nonce: parsed.n, expiresAt: parsed.e };
}

export function validateCaptureImageDataUrl(
  imageDataUrl: string
): { ok: true; mime: string; approxBytes: number } | { ok: false; error: string } {
  if (!imageDataUrl || typeof imageDataUrl !== "string") {
    return { ok: false, error: "Image data is required." };
  }
  const match = imageDataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) {
    return { ok: false, error: "Invalid image data URL. Please capture or upload a JPG, PNG, or WebP photo." };
  }
  const rawMime = match[1].trim().toLowerCase();
  const mime = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
  if (!QR_ALLOWED_MIMES.has(mime)) {
    return { ok: false, error: `Unsupported image type "${mime}". Allowed: JPEG, PNG, WebP, GIF.` };
  }
  const b64 = match[2].replace(/\s+/g, "");
  if (b64.length < 100 || !/^[A-Za-z0-9+/=]+$/.test(b64)) {
    return { ok: false, error: "Uploaded image data is corrupted or empty." };
  }
  const approxBytes = Math.floor((b64.length * 3) / 4);
  if (approxBytes > MAX_CAPTURE_IMAGE_BYTES) {
    return { ok: false, error: "Image is too large (max 5 MB). Please retake or compress the photo." };
  }
  return { ok: true, mime, approxBytes };
}

function cleanExpiredLocalSessions(): void {
  const now = Date.now();
  for (const [id, session] of localCaptureSessions.entries()) {
    if (now > session.expiresAt + 10 * 60_000) {
      localCaptureSessions.delete(id);
    }
  }
}

export async function createCaptureSession(params: {
  farmerUid: string;
  farmerName: string;
}): Promise<{ session: CaptureSessionRecord; token: string; persistedInDb: boolean }> {
  cleanExpiredLocalSessions();
  const now = Date.now();
  const sessionId = `cap-${now}-${crypto.randomBytes(6).toString("hex")}`;
  const nonce = crypto.randomBytes(12).toString("hex");
  const expiresAt = now + QR_SESSION_TTL_MS;

  const session: CaptureSessionRecord = {
    sessionId,
    farmerUid: params.farmerUid,
    farmerName: params.farmerName.trim().slice(0, 80) || "Farmer",
    nonce,
    status: "waiting",
    expiresAt,
    createdAt: now,
  };

  localCaptureSessions.set(sessionId, session);

  let persistedInDb = false;
  const supabase = getSupabaseAdmin();
  if (supabase) {
    try {
      const { error } = await supabase.from("capture_sessions").insert({
        session_id: session.sessionId,
        farmer_uid: session.farmerUid,
        farmer_name: session.farmerName,
        nonce: session.nonce,
        status: "waiting",
        expires_at: new Date(expiresAt).toISOString(),
      });
      if (!error) persistedInDb = true;
    } catch {
      // Fallback to local memory map if table not migrated yet
    }
  }

  const token = signCaptureToken({ sessionId, nonce, expiresAt });
  return { session, token, persistedInDb };
}

export async function getCaptureSession(sessionId: string): Promise<CaptureSessionRecord | null> {
  cleanExpiredLocalSessions();
  const supabase = getSupabaseAdmin();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("capture_sessions")
        .select("*")
        .eq("session_id", sessionId)
        .maybeSingle();
      if (!error && data) {
        return {
          sessionId: String(data.session_id),
          farmerUid: String(data.farmer_uid),
          farmerName: String(data.farmer_name || "Farmer"),
          nonce: String(data.nonce),
          status: data.status === "captured" ? "captured" : "waiting",
          imageDataUrl: data.image_data_url || undefined,
          capturedAt: data.captured_at || undefined,
          usedAt: data.used_at || undefined,
          expiresAt: new Date(data.expires_at).getTime(),
          createdAt: new Date(data.created_at).getTime(),
        };
      }
    } catch {
      // Fall through to memory cache
    }
  }
  return localCaptureSessions.get(sessionId) || null;
}

export async function saveCapturedPhoto(
  session: CaptureSessionRecord,
  imageDataUrl: string
): Promise<CaptureSessionRecord> {
  const capturedAt = new Date().toISOString();
  const updated: CaptureSessionRecord = {
    ...session,
    status: "captured",
    imageDataUrl,
    capturedAt,
    usedAt: capturedAt,
  };
  localCaptureSessions.set(session.sessionId, updated);

  const supabase = getSupabaseAdmin();
  if (supabase) {
    try {
      await supabase
        .from("capture_sessions")
        .update({
          status: "captured",
          image_data_url: imageDataUrl,
          captured_at: capturedAt,
          used_at: capturedAt,
        })
        .eq("session_id", session.sessionId)
        .eq("status", "waiting");
    } catch {
      // Ignore if table not migrated yet
    }
  }
  return updated;
}
