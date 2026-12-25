import crypto from "crypto";
import { getSupabaseAdmin } from "./supabaseAdmin.ts";

export function getNotificationRecipient(): string {
  return (
    process.env.ADMIN_NOTIFICATION_EMAIL ||
    process.env.CEO_EMAIL ||
    "chitlashivateja8099@gmail.com"
  ).trim();
}

export function isEmailProviderConfigured(): boolean {
  return Boolean((process.env.RESEND_API_KEY || "").trim());
}

const REDACTED_KEYS = new Set([
  "password",
  "aadhaar",
  "raw_aadhaar",
  "token",
  "access_token",
  "refresh_token",
  "service_role_key",
  "upi_pin",
  "card_number",
  "cvv",
  "secret",
]);

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeDetails(
  details: Record<string, string | number | boolean | null | undefined>
): Array<[string, string]> {
  return Object.entries(details)
    .filter(([key, value]) => {
      if (value === undefined || value === null || String(value).trim() === "") return false;
      const normalized = key.toLowerCase().replace(/[^a-z_]/g, "_");
      if (REDACTED_KEYS.has(normalized)) return false;
      if (normalized.includes("password") || normalized.includes("pin") || normalized.includes("secret")) return false;
      return true;
    })
    .map(([label, value]) => {
      // Extra guard: redact raw 12-digit Aadhaar strings if accidentally passed
      const text = String(value).replace(/\b\d{4}\s?\d{4}\s?(\d{4})\b/g, "XXXX-XXXX-$1");
      return [label, text];
    });
}

export interface EmailEventInput {
  eventKey?: string;
  eventType: string;
  title: string;
  description: string;
  details?: Record<string, string | number | boolean | null | undefined>;
  transaction?: Record<string, string | number | null | undefined>;
  recipient?: string;
  ctaLabel?: string;
  ctaUrl?: string;
}

export interface EmailDispatchResult {
  eventId: string;
  eventKey: string;
  status: "sent" | "failed" | "skipped_unconfigured" | "duplicate_skipped";
  providerMessageId?: string;
  error?: string;
}

function buildHappyFarmEmailHtml(params: {
  eventId: string;
  eventType: string;
  title: string;
  description: string;
  detailRows: Array<[string, string]>;
  txRows: Array<[string, string]>;
  timestampIst: string;
  ctaLabel?: string;
  ctaUrl?: string;
}): string {
  const accent =
    params.eventType.includes("security") || params.eventType.includes("failed")
      ? "#B91C1C"
      : params.eventType.includes("transaction") || params.eventType.includes("order") || params.eventType.includes("payment")
        ? "#0F4C81"
        : params.eventType.includes("feedback") || params.eventType.includes("voice")
          ? "#D97706"
          : "#1B5E20";

  const renderRows = (rows: Array<[string, string]>) =>
    rows
      .map(
        ([k, v]) => `
        <tr>
          <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#475569;font-size:13px;font-weight:600;width:40%;">${escapeHtml(k)}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#0f172a;font-size:13px;">${escapeHtml(v)}</td>
        </tr>`
      )
      .join("");

  const txBlock =
    params.txRows.length > 0
      ? `
      <h3 style="margin:20px 0 8px;font-size:13px;text-transform:uppercase;letter-spacing:0.05em;color:#0F4C81;">Transaction Summary</h3>
      <table style="width:100%;border-collapse:collapse;background:#F0F9FF;border:1px solid #BAE6FD;border-radius:8px;overflow:hidden;">
        ${renderRows(params.txRows)}
      </table>`
      : "";

  const ctaBlock =
    params.ctaUrl && params.ctaLabel && /^https?:\/\//i.test(params.ctaUrl)
      ? `<div style="margin:22px 0 4px;text-align:center;">
          <a href="${escapeHtml(params.ctaUrl)}" style="display:inline-block;background:${accent};color:#ffffff;text-decoration:none;font-weight:600;font-size:13px;padding:11px 22px;border-radius:8px;">
            ${escapeHtml(params.ctaLabel)}
          </a>
        </div>`
      : "";

  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f4f7f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 2px 10px rgba(15,23,42,0.05);">
      <div style="background:${accent};padding:20px 24px;color:#ffffff;">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="display:inline-block;width:28px;height:28px;border-radius:8px;background:#F59E0B;color:#17261A;text-align:center;line-height:28px;font-weight:800;font-size:14px;">H</span>
          <span style="font-size:18px;font-weight:700;letter-spacing:-0.01em;">HappyFarm</span>
          <span style="margin-left:auto;font-size:11px;background:rgba(255,255,255,0.18);padding:3px 10px;border-radius:99px;">Automated Alert</span>
        </div>
        <h1 style="margin:14px 0 0;font-size:20px;line-height:1.3;font-weight:700;">${escapeHtml(params.title)}</h1>
      </div>
      <div style="padding:22px 24px;">
        <p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:#1e293b;">${escapeHtml(params.description)}</p>
        ${
          params.detailRows.length > 0
            ? `<table style="width:100%;border-collapse:collapse;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;">${renderRows(params.detailRows)}</table>`
            : ""
        }
        ${txBlock}
        ${ctaBlock}
        <div style="margin-top:22px;padding-top:14px;border-top:1px solid #e5e7eb;font-size:11px;color:#64748b;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <span>Event ID: <code>${escapeHtml(params.eventId)}</code></span>
          <span>${escapeHtml(params.timestampIst)} IST</span>
        </div>
      </div>
      <div style="background:#f8fafc;padding:12px 24px;font-size:11px;color:#64748b;text-align:center;">
        HappyFarm · Direct From Verified Farms to Your Home · Automated Notification Service
      </div>
    </div>
  </body>
</html>`;
}

export async function queueAndSendEmailNotification(
  input: EmailEventInput
): Promise<EmailDispatchResult> {
  const recipient = (input.recipient || getNotificationRecipient()).trim();
  const eventId = `evt_${crypto.randomBytes(8).toString("hex")}`;
  const eventKey = input.eventKey || `${input.eventType}:${Date.now()}:${crypto.randomBytes(4).toString("hex")}`;
  const timestampIst = new Date().toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const detailRows = sanitizeDetails(input.details || {});
  const txRows = sanitizeDetails(input.transaction || {});
  const subject = `[HappyFarm] ${input.title}`.slice(0, 180);
  const html = buildHappyFarmEmailHtml({
    eventId,
    eventType: input.eventType,
    title: input.title,
    description: input.description,
    detailRows,
    txRows,
    timestampIst,
    ctaLabel: input.ctaLabel,
    ctaUrl: input.ctaUrl,
  });

  const supabase = getSupabaseAdmin();
  let dbNotificationId: string | null = null;

  // Deduplication check & queue insert in Supabase `notifications` table
  if (supabase) {
    const { data: existing } = await supabase
      .from("notifications")
      .select("id, status")
      .eq("event_key", eventKey)
      .maybeSingle();

    if (existing && (existing.status === "sent" || existing.status === "pending")) {
      return { eventId, eventKey, status: "duplicate_skipped" };
    }

    if (existing) {
      dbNotificationId = existing.id;
    } else {
      const { data: inserted } = await supabase
        .from("notifications")
        .insert({
          event_key: eventKey,
          event_type: input.eventType,
          channel: "email",
          recipient,
          subject,
          summary: input.description.slice(0, 480),
          html_body: html,
          payload: {
            eventId,
            details: Object.fromEntries(detailRows),
            transaction: Object.fromEntries(txRows),
          },
          status: "pending",
          attempts: 0,
        })
        .select("id")
        .single();
      dbNotificationId = inserted?.id || null;
    }
  }

  const resendKey = (process.env.RESEND_API_KEY || "").trim();
  const fromEmail = (process.env.RESEND_FROM_EMAIL || "HappyFarm Alerts <onboarding@resend.dev>").trim();

  if (!resendKey) {
    if (supabase && dbNotificationId) {
      await supabase
        .from("notifications")
        .update({
          status: "skipped_unconfigured",
          last_error: "RESEND_API_KEY is not configured on the server.",
          attempts: 1,
        })
        .eq("id", dbNotificationId);
    }
    return {
      eventId,
      eventKey,
      status: "skipped_unconfigured",
      error: "RESEND_API_KEY not configured on server.",
    };
  }

  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [recipient],
        subject,
        html,
      }),
    });

    const rawText = await resp.text();
    let parsed: { id?: string; message?: string; error?: string } = {};
    try {
      parsed = rawText ? JSON.parse(rawText) : {};
    } catch {
      parsed = { message: rawText.slice(0, 200) };
    }

    if (!resp.ok) {
      const isQuota =
        resp.status === 429 || /quota|limit|rate.?limit|daily/i.test(parsed.message || parsed.error || "");
      const errMsg = isQuota
        ? "Resend free-tier email quota reached or rate-limited. Notification queued safely for later."
        : parsed.message || parsed.error || `Resend HTTP ${resp.status}`;
      if (supabase && dbNotificationId) {
        await supabase
          .from("notifications")
          .update({
            status: isQuota ? "skipped_unconfigured" : "failed",
            attempts: 1,
            last_error: errMsg.slice(0, 400),
          })
          .eq("id", dbNotificationId);
      }
      return {
        eventId,
        eventKey,
        status: isQuota ? "skipped_unconfigured" : "failed",
        error: errMsg,
      };
    }

    if (supabase && dbNotificationId) {
      await supabase
        .from("notifications")
        .update({
          status: "sent",
          attempts: 1,
          provider_message_id: parsed.id || null,
          sent_at: new Date().toISOString(),
          last_error: null,
        })
        .eq("id", dbNotificationId);
    }

    return { eventId, eventKey, status: "sent", providerMessageId: parsed.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error sending email";
    if (supabase && dbNotificationId) {
      await supabase
        .from("notifications")
        .update({ status: "failed", attempts: 1, last_error: msg.slice(0, 400) })
        .eq("id", dbNotificationId);
    }
    return { eventId, eventKey, status: "failed", error: msg };
  }
}

export async function retryFailedNotifications(maxRetries = 3): Promise<{ retried: number; sent: number }> {
  const supabase = getSupabaseAdmin();
  if (!supabase || !isEmailProviderConfigured()) return { retried: 0, sent: 0 };

  const { data: failed } = await supabase
    .from("notifications")
    .select("*")
    .eq("status", "failed")
    .lt("attempts", maxRetries)
    .limit(10);

  if (!failed || failed.length === 0) return { retried: 0, sent: 0 };

  let sent = 0;
  for (const row of failed) {
    try {
      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: process.env.RESEND_FROM_EMAIL || "HappyFarm Alerts <onboarding@resend.dev>",
          to: [row.recipient],
          subject: row.subject,
          html: row.html_body || `<p>${escapeHtml(row.summary)}</p>`,
        }),
      });
      if (resp.ok) {
        const body = (await resp.json()) as { id?: string };
        await supabase
          .from("notifications")
          .update({
            status: "sent",
            attempts: row.attempts + 1,
            provider_message_id: body.id || null,
            sent_at: new Date().toISOString(),
          })
          .eq("id", row.id);
        sent += 1;
      } else {
        await supabase
          .from("notifications")
          .update({
            attempts: row.attempts + 1,
            last_error: `Retry HTTP ${resp.status}`,
          })
          .eq("id", row.id);
      }
    } catch {
      await supabase
        .from("notifications")
        .update({ attempts: row.attempts + 1, last_error: "Retry network failure" })
        .eq("id", row.id);
    }
  }
  return { retried: failed.length, sent };
}
