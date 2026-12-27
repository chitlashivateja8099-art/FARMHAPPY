import crypto from "crypto";

/**
 * HappyFarm Backend Supabase "Send SMS Hook" Adapter
 *
 * Allows Supabase Phone Auth to dispatch 6-digit SMS OTPs through an affordable
 * or free-tier SMS provider without paying high international Twilio rates.
 *
 * SECURITY GUARANTEES:
 *  - Verifies Standard Webhooks HMAC signature when `SEND_SMS_HOOK_SECRET` is set.
 *  - Rate-limits repeated OTP requests per phone number (60s cooldown, max 5/15m).
 *  - NEVER logs raw OTP codes, API keys, or webhook secrets.
 *  - NEVER fakes SMS delivery — returns HTTP 503 if no provider is configured.
 *
 * Supported providers (`SMS_PROVIDER` env var):
 *  - `textbee`  : Self-hosted Android SIM gateway (free tier up to 300 SMS/mo, no DLT)
 *  - `fast2sms` : India Fast2SMS OTP/DLT route (requires FAST2SMS_API_KEY)
 *  - `msg91`    : India MSG91 SendOTP/Flow API (DLT-compliant, requires MSG91_AUTH_KEY)
 */

const WINDOW_MS = 15 * 60 * 1000;
const COOLDOWN_MS = 60 * 1000;
const MAX_PER_WINDOW = 5;

const phoneAttempts = new Map<string, number[]>();

function checkRateLimit(phone: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const key = phone.replace(/\D/g, "");
  const recent = (phoneAttempts.get(key) || []).filter((ts) => now - ts < WINDOW_MS);
  phoneAttempts.set(key, recent);

  if (recent.length > 0 && now - recent[recent.length - 1] < COOLDOWN_MS) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((COOLDOWN_MS - (now - recent[recent.length - 1])) / 1000),
    };
  }
  if (recent.length >= MAX_PER_WINDOW) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((WINDOW_MS - (now - recent[0])) / 1000),
    };
  }
  recent.push(now);
  phoneAttempts.set(key, recent);
  return { allowed: true };
}

export function getSmsProviderStatus(): {
  provider: string;
  configured: boolean;
  webhookSecretConfigured: boolean;
} {
  const provider = (process.env.SMS_PROVIDER || "unconfigured").trim().toLowerCase();
  const webhookSecretConfigured = Boolean((process.env.SEND_SMS_HOOK_SECRET || "").trim());

  let configured = false;
  if (provider === "textbee") {
    configured = Boolean(process.env.TEXTBEE_API_KEY && process.env.TEXTBEE_DEVICE_ID);
  } else if (provider === "fast2sms") {
    configured = Boolean(process.env.FAST2SMS_API_KEY);
  } else if (provider === "msg91") {
    configured = Boolean(process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID);
  }

  return { provider, configured, webhookSecretConfigured };
}

/**
 * Verifies Supabase Auth Hook Standard Webhooks signature (`webhook-id`,
 * `webhook-timestamp`, `webhook-signature`). Secret format from Supabase is
 * `v1,whsec_<base64>`.
 */
export function verifySupabaseHookSignature(
  rawBody: string,
  headers: {
    webhookId?: string;
    webhookTimestamp?: string;
    webhookSignature?: string;
  }
): boolean {
  const secretRaw = (process.env.SEND_SMS_HOOK_SECRET || "").trim();
  if (!secretRaw) {
    // Reject unsigned calls in production so strangers cannot spam SMS credits
    return process.env.NODE_ENV !== "production";
  }

  const { webhookId, webhookTimestamp, webhookSignature } = headers;
  if (!webhookId || !webhookTimestamp || !webhookSignature) return false;

  // Reject stale signatures (> 5 minutes)
  const ts = Number(webhookTimestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;

  const base64Secret = secretRaw.replace(/^v1,whsec_/, "").replace(/^whsec_/, "");
  const key = Buffer.from(base64Secret, "base64");
  const signedPayload = `${webhookId}.${webhookTimestamp}.${rawBody}`;
  const expected = crypto.createHmac("sha256", key).update(signedPayload).digest("base64");

  const providedSigs = webhookSignature
    .split(" ")
    .map((part) => part.split(",")[1])
    .filter(Boolean);

  return providedSigs.some((sig) => {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
}

export async function dispatchSmsOtpViaProvider(
  phoneE164: string,
  otpCode: string
): Promise<{ ok: boolean; status: number; error?: string; provider?: string }> {
  const cleanPhone = String(phoneE164 || "").trim();
  const cleanOtp = String(otpCode || "").replace(/\D/g, "");

  if (!/^\+\d{10,15}$/.test(cleanPhone) || cleanOtp.length < 4 || cleanOtp.length > 8) {
    return { ok: false, status: 400, error: "Invalid phone number or OTP format." };
  }

  const rate = checkRateLimit(cleanPhone);
  if (!rate.allowed) {
    return {
      ok: false,
      status: 429,
      error: `Too many OTP requests for this number. Retry in ${rate.retryAfterSec || 60}s.`,
    };
  }

  const status = getSmsProviderStatus();
  if (!status.configured) {
    return {
      ok: false,
      status: 503,
      error:
        "No SMS provider configured on the server. Set SMS_PROVIDER and provider credentials in .env (never simulated).",
    };
  }

  const smsText = `Your HappyFarm verification code is ${cleanOtp}. It expires in 5 minutes. Do not share this code with anyone.`;
  const indianTenDigits = cleanPhone.replace(/^\+91/, "").replace(/\D/g, "");

  try {
    if (status.provider === "textbee") {
      // Free tier: Android SIM gateway (https://textbee.dev) — no DLT needed for MVP testing
      const apiKey = process.env.TEXTBEE_API_KEY!;
      const deviceId = process.env.TEXTBEE_DEVICE_ID!;
      const resp = await fetch(
        `https://api.textbee.dev/api/v1/gateway/devices/${encodeURIComponent(deviceId)}/send-sms`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
          },
          body: JSON.stringify({
            recipients: [cleanPhone],
            message: smsText,
          }),
        }
      );
      if (!resp.ok) {
        const text = await resp.text().catch(() => "");
        return { ok: false, status: 502, error: `Textbee gateway error (${resp.status}): ${text.slice(0, 160)}` };
      }
      return { ok: true, status: 200, provider: "textbee" };
    }

    if (status.provider === "fast2sms") {
      // India Fast2SMS OTP API (https://www.fast2sms.com)
      const apiKey = process.env.FAST2SMS_API_KEY!;
      const resp = await fetch("https://www.fast2sms.com/dev/bulkV2", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          authorization: apiKey,
        },
        body: JSON.stringify({
          route: "otp",
          variables_values: cleanOtp,
          numbers: indianTenDigits,
        }),
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => "");
        return { ok: false, status: 502, error: `Fast2SMS error (${resp.status}): ${text.slice(0, 160)}` };
      }
      return { ok: true, status: 200, provider: "fast2sms" };
    }

    if (status.provider === "msg91") {
      // India MSG91 Flow/OTP API (DLT-compliant production route)
      const authKey = process.env.MSG91_AUTH_KEY!;
      const templateId = process.env.MSG91_TEMPLATE_ID!;
      const resp = await fetch("https://control.msg91.com/api/v5/flow", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          authkey: authKey,
        },
        body: JSON.stringify({
          template_id: templateId,
          recipients: [
            {
              mobiles: cleanPhone.replace(/\D/g, ""),
              otp: cleanOtp,
              var: cleanOtp,
            },
          ],
        }),
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => "");
        return { ok: false, status: 502, error: `MSG91 error (${resp.status}): ${text.slice(0, 160)}` };
      }
      return { ok: true, status: 200, provider: "msg91" };
    }

    return { ok: false, status: 503, error: `Unsupported SMS_PROVIDER: ${status.provider}` };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : "SMS gateway network error.",
    };
  }
}
