import crypto from "crypto";
import { GoogleGenAI } from "@google/genai";
import { queueAndSendEmailNotification } from "./emailService.ts";
import { getSupabaseAdmin } from "./supabaseAdmin.ts";

export const FEEDBACK_QUESTIONS = [
  "Did you receive your agricultural product successfully?",
  "Are you satisfied with the quality?",
  "Was the product fresh?",
  "Was the price reasonable?",
  "How was your experience with the farmer?",
  "Would you purchase from HappyFarm again?",
  "Do you have any suggestions for us?",
];

export function isTwilioConfigured(): boolean {
  return Boolean(
    (process.env.TWILIO_ACCOUNT_SID || "").trim() &&
      (process.env.TWILIO_AUTH_TOKEN || "").trim() &&
      (process.env.TWILIO_PHONE_NUMBER || "").trim()
  );
}

export function getPublicBaseUrl(): string {
  return (process.env.PUBLIC_BASE_URL || process.env.APP_URL || "http://localhost:3000")
    .trim()
    .replace(/\/$/, "");
}

export function getNotificationMobileNumber(): string {
  return (process.env.NOTIFICATION_MOBILE_NUMBER || process.env.CEO_MOBILE_NUMBER || "").trim();
}

function getTwilioAuthHeader(): string {
  const sid = (process.env.TWILIO_ACCOUNT_SID || "").trim();
  const token = (process.env.TWILIO_AUTH_TOKEN || "").trim();
  return `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`;
}

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function normalizePhoneE164(raw: string): string {
  const cleaned = raw.replace(/[^\d+]/g, "");
  if (cleaned.startsWith("+") && cleaned.length >= 11) return cleaned;
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  return digits ? `+${digits}` : "";
}

function voiceForLanguage(lang: string): { voice: string; twilioLang: string } {
  if (lang === "hi-IN") return { voice: "Polly.Aditi", twilioLang: "hi-IN" };
  if (lang === "te-IN") return { voice: "Google.te-IN-Standard-A", twilioLang: "te-IN" };
  return { voice: "Polly.Aditi", twilioLang: "en-IN" };
}

export function getVoiceAgentStatus() {
  return {
    agentName: "HappyFarm Voice Assistant",
    supportedLanguages: ["en-IN", "hi-IN", "te-IN"],
    twilioConfigured: isTwilioConfigured(),
    geminiConfigured: Boolean((process.env.GEMINI_API_KEY || "").trim()),
    mobileAlertConfigured: Boolean(getNotificationMobileNumber() && isTwilioConfigured()),
    whatsappConfigured: Boolean((process.env.TWILIO_WHATSAPP_NUMBER || "").trim() && isTwilioConfigured()),
    publicBaseUrl: getPublicBaseUrl(),
  };
}

/**
 * Initiates a real Twilio Programmable Voice post-delivery feedback call.
 * NEVER fakes a successful call when Twilio credentials are missing.
 */
export async function schedulePostDeliveryFeedbackCall(params: {
  orderId: string;
  buyerId?: string | null;
  buyerUid?: string | null;
  farmerId?: string | null;
  farmerUid?: string | null;
  buyerName: string;
  farmerName: string;
  cropName: string;
  buyerPhone: string;
  language?: string;
  optIn?: boolean;
}): Promise<{ status: string; callId?: string; twilioCallSid?: string; message: string }> {
  const supabase = getSupabaseAdmin();
  const phoneE164 = normalizePhoneE164(params.buyerPhone || "");
  const language = params.language || "en-IN";

  if (params.optIn === false) {
    if (supabase) {
      await supabase.from("feedback_calls").insert({
        order_id: params.orderId,
        buyer_id: params.buyerId || null,
        buyer_uid: params.buyerUid || null,
        farmer_id: params.farmerId || null,
        farmer_uid: params.farmerUid || null,
        buyer_name: params.buyerName,
        farmer_name: params.farmerName,
        crop_name: params.cropName,
        buyer_phone: phoneE164 || "opted_out",
        language,
        status: "opted_out",
      });
    }
    return { status: "opted_out", message: "Buyer opted out of automated feedback calls." };
  }

  if (!phoneE164 || phoneE164.length < 11) {
    return { status: "failed", message: "Valid buyer mobile number is required to place a call." };
  }

  // Enforce retry limit and opt-out protection in DB
  let callId: string | undefined;
  let attempts = 0;
  if (supabase) {
    const { data: existing } = await supabase
      .from("feedback_calls")
      .select("call_id, status, attempts, max_attempts")
      .eq("order_id", params.orderId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing) {
      if (existing.status === "opted_out" || existing.status === "declined_consent" || existing.status === "completed") {
        return {
          status: existing.status,
          callId: existing.call_id,
          message: `Feedback call already finalized with status "${existing.status}".`,
        };
      }
      if (existing.attempts >= existing.max_attempts) {
        return {
          status: "failed",
          callId: existing.call_id,
          message: "Maximum call retry limit reached for this order.",
        };
      }
      callId = existing.call_id;
      attempts = existing.attempts;
    } else {
      const { data: inserted } = await supabase
        .from("feedback_calls")
        .insert({
          order_id: params.orderId,
          buyer_id: params.buyerId || null,
          buyer_uid: params.buyerUid || null,
          farmer_id: params.farmerId || null,
          farmer_uid: params.farmerUid || null,
          buyer_name: params.buyerName,
          farmer_name: params.farmerName,
          crop_name: params.cropName,
          buyer_phone: phoneE164,
          language,
          status: isTwilioConfigured() ? "scheduled" : "awaiting_credentials",
          attempts: 0,
        })
        .select("call_id")
        .single();
      callId = inserted?.call_id;
    }
  }

  if (!isTwilioConfigured()) {
    if (supabase && callId) {
      await supabase
        .from("feedback_calls")
        .update({
          status: "awaiting_credentials",
          last_error: "Configure TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_PHONE_NUMBER on the server to place real AI feedback calls.",
        })
        .eq("call_id", callId);
    }
    return {
      status: "awaiting_credentials",
      callId,
      message: "Twilio credentials missing on server. Call recorded as awaiting_credentials (no fake call placed).",
    };
  }

  const baseUrl = getPublicBaseUrl();
  const sid = process.env.TWILIO_ACCOUNT_SID!.trim();
  const fromPhone = process.env.TWILIO_PHONE_NUMBER!.trim();
  const callRef = callId || crypto.randomUUID();

  const startUrl = `${baseUrl}/api/voice/twiml/start?callId=${encodeURIComponent(callRef)}&orderId=${encodeURIComponent(params.orderId)}&lang=${encodeURIComponent(language)}`;
  const statusUrl = `${baseUrl}/api/voice/status?callId=${encodeURIComponent(callRef)}`;

  const form = new URLSearchParams({
    To: phoneE164,
    From: fromPhone,
    Url: startUrl,
    Method: "POST",
    StatusCallback: statusUrl,
    StatusCallbackEvent: "initiated ringing answered completed",
    StatusCallbackMethod: "POST",
    // Recording is NEVER started automatically; it only begins AFTER explicit buyer consent!
  });

  const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Calls.json`, {
    method: "POST",
    headers: {
      Authorization: getTwilioAuthHeader(),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });

  const rawText = await resp.text();
  let twilioData: { sid?: string; message?: string } = {};
  try {
    twilioData = JSON.parse(rawText);
  } catch {
    twilioData = { message: rawText.slice(0, 200) };
  }

  if (!resp.ok || !twilioData.sid) {
    const errMsg = twilioData.message || `Twilio HTTP ${resp.status}`;
    if (supabase && callId) {
      await supabase
        .from("feedback_calls")
        .update({
          status: "failed",
          attempts: attempts + 1,
          last_error: errMsg.slice(0, 400),
        })
        .eq("call_id", callId);
    }
    return { status: "failed", callId, message: errMsg };
  }

  if (supabase && callId) {
    await supabase
      .from("feedback_calls")
      .update({
        twilio_call_sid: twilioData.sid,
        status: "initiated",
        attempts: attempts + 1,
        last_error: null,
      })
      .eq("call_id", callId);
  }

  return {
    status: "initiated",
    callId,
    twilioCallSid: twilioData.sid,
    message: "HappyFarm Voice Assistant outbound call initiated via Twilio.",
  };
}

/**
 * Generates initial TwiML: announces AI-assisted call & asks for explicit recording consent.
 */
export function buildConsentTwiML(callId: string, orderId: string, language = "en-IN"): string {
  const baseUrl = getPublicBaseUrl();
  const { voice, twilioLang } = voiceForLanguage(language);
  const actionUrl = `${baseUrl}/api/voice/twiml/consent?callId=${encodeURIComponent(callId)}&orderId=${encodeURIComponent(orderId)}&lang=${encodeURIComponent(language)}`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="${voice}" language="${twilioLang}">Hello! This is HappyFarm's AI assistant. Thank you for purchasing directly from our farmer. This is an AI-assisted feedback call.</Say>
  <Gather input="speech dtmf" numDigits="1" timeout="7" language="${twilioLang}" action="${escapeXml(actionUrl)}" method="POST">
    <Say voice="${voice}" language="${twilioLang}">May we record this short call to improve farmer quality? Press 1 or say yes to consent. Press 2 or say no to decline or opt out. For Hindi press 3. For Telugu press 4.</Say>
  </Gather>
  <Say voice="${voice}" language="${twilioLang}">We did not hear a response. Thank you for supporting HappyFarm farmers. Goodbye!</Say>
  <Hangup/>
</Response>`;
}

export function buildQuestionTwiML(params: {
  callId: string;
  orderId: string;
  questionIndex: number;
  language: string;
  enableRecordingNow?: boolean;
  prefixMessage?: string;
}): string {
  const baseUrl = getPublicBaseUrl();
  const { voice, twilioLang } = voiceForLanguage(params.language);

  if (params.questionIndex >= FEEDBACK_QUESTIONS.length) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="${voice}" language="${twilioLang}">${escapeXml(
      params.prefixMessage || "Thank you so much for your valuable feedback! It helps our verified farmers grow even better produce. Have a wonderful day!"
    )}</Say>
  <Hangup/>
</Response>`;
  }

  const question = FEEDBACK_QUESTIONS[params.questionIndex];
  const answerUrl = `${baseUrl}/api/voice/twiml/answer?callId=${encodeURIComponent(params.callId)}&orderId=${encodeURIComponent(params.orderId)}&q=${params.questionIndex}&lang=${encodeURIComponent(params.language)}`;
  const startRecordingTag = params.enableRecordingNow
    ? `<Start><Recording recordingStatusCallback="${escapeXml(
        `${baseUrl}/api/voice/recording?callId=${encodeURIComponent(params.callId)}`
      )}" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed"/></Start>`
    : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  ${startRecordingTag}
  ${params.prefixMessage ? `<Say voice="${voice}" language="${twilioLang}">${escapeXml(params.prefixMessage)}</Say>` : ""}
  <Gather input="speech" speechTimeout="auto" timeout="8" language="${twilioLang}" action="${escapeXml(answerUrl)}" method="POST">
    <Say voice="${voice}" language="${twilioLang}">${escapeXml(question)}</Say>
  </Gather>
  <Say voice="${voice}" language="${twilioLang}">Thank you for your time. Have a great day with HappyFarm!</Say>
  <Hangup/>
</Response>`;
}

/**
 * Uses Gemini AI to summarize a completed feedback transcript and extract structured scores.
 */
export async function summarizeFeedbackTranscript(
  transcript: Array<{ question: string; answer: string }>,
  cropName: string
): Promise<{
  aiSummary: string;
  satisfactionScore: number;
  receivedSuccessfully: boolean | null;
  qualitySatisfied: boolean | null;
  wasFresh: boolean | null;
  priceReasonable: boolean | null;
  farmerExperience: string;
  wouldPurchaseAgain: boolean | null;
  suggestions: string;
}> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  const formatted = transcript.map((t, i) => `Q${i + 1}: ${t.question}\nA${i + 1}: ${t.answer}`).join("\n\n");

  if (!apiKey) {
    return {
      aiSummary: `Captured ${transcript.length} spoken responses for ${cropName}. Connect GEMINI_API_KEY for automated sentiment scoring and summary.`,
      satisfactionScore: 0,
      receivedSuccessfully: null,
      qualitySatisfied: null,
      wasFresh: null,
      priceReasonable: null,
      farmerExperience: transcript[4]?.answer || "Unavailable",
      wouldPurchaseAgain: null,
      suggestions: transcript[6]?.answer || "",
    };
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const interaction = await ai.interactions.create({
      model: "gemini-helium",
      system_instruction:
        "You summarize HappyFarm buyer voice feedback calls (responses may be in English, Hindi, or Telugu). Return ONLY valid JSON. Never fabricate claims absent from the buyer's answers.",
      input: [
        {
          type: "text",
          text: `Analyze this buyer post-delivery feedback for ${cropName}:\n\n${formatted}\n\nReturn JSON:\n{\n  "aiSummary": "Concise 2-3 sentence summary",\n  "satisfactionScore": integer 0-100,\n  "receivedSuccessfully": boolean or null,\n  "qualitySatisfied": boolean or null,\n  "wasFresh": boolean or null,\n  "priceReasonable": boolean or null,\n  "farmerExperience": "short note",\n  "wouldPurchaseAgain": boolean or null,\n  "suggestions": "short note"\n}`,
        },
      ],
      store: false,
      response_format: { type: "text", mime_type: "application/json" },
    });
    const text = interaction.output_text?.trim() || "{}";
    const parsed = JSON.parse(text);
    return {
      aiSummary: String(parsed.aiSummary || "Feedback completed."),
      satisfactionScore: Math.max(0, Math.min(100, Math.round(Number(parsed.satisfactionScore) || 75))),
      receivedSuccessfully: typeof parsed.receivedSuccessfully === "boolean" ? parsed.receivedSuccessfully : null,
      qualitySatisfied: typeof parsed.qualitySatisfied === "boolean" ? parsed.qualitySatisfied : null,
      wasFresh: typeof parsed.wasFresh === "boolean" ? parsed.wasFresh : null,
      priceReasonable: typeof parsed.priceReasonable === "boolean" ? parsed.priceReasonable : null,
      farmerExperience: String(parsed.farmerExperience || ""),
      wouldPurchaseAgain: typeof parsed.wouldPurchaseAgain === "boolean" ? parsed.wouldPurchaseAgain : null,
      suggestions: String(parsed.suggestions || ""),
    };
  } catch {
    return {
      aiSummary: `Buyer completed ${transcript.length} feedback questions regarding ${cropName}.`,
      satisfactionScore: 75,
      receivedSuccessfully: null,
      qualitySatisfied: null,
      wasFresh: null,
      priceReasonable: null,
      farmerExperience: transcript[4]?.answer || "",
      wouldPurchaseAgain: null,
      suggestions: transcript[6]?.answer || "",
    };
  }
}

/**
 * Generates an expiring signed URL (default 24h) for a private recording object in Supabase Storage.
 */
export async function createExpiringRecordingUrl(
  storagePath: string,
  expiresInSeconds = 86400
): Promise<string | null> {
  const supabase = getSupabaseAdmin();
  if (!supabase || !storagePath) return null;
  const { data, error } = await supabase.storage
    .from("feedback-recordings")
    .createSignedUrl(storagePath, expiresInSeconds);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

/**
 * Downloads a Twilio recording using Basic Auth, stores it privately in Supabase Storage,
 * generates an expiring signed URL, emails ADMIN_NOTIFICATION_EMAIL, and sends SMS/WhatsApp alert.
 */
export async function handleTwilioRecordingCompleted(params: {
  callId: string;
  twilioRecordingSid: string;
  recordingUrl: string;
  durationSeconds: number;
}): Promise<void> {
  const supabase = getSupabaseAdmin();
  if (!supabase || !isTwilioConfigured()) return;

  const { data: call } = await supabase
    .from("feedback_calls")
    .select("*")
    .eq("call_id", params.callId)
    .maybeSingle();

  if (!call || !call.recording_consent) return;

  let storagePath: string | null = null;
  let signedUrl: string | null = null;

  try {
    const audioUrl = params.recordingUrl.endsWith(".mp3")
      ? params.recordingUrl
      : `${params.recordingUrl}.mp3`;
    const audioResp = await fetch(audioUrl, {
      headers: { Authorization: getTwilioAuthHeader() },
    });
    if (audioResp.ok) {
      const arrayBuf = await audioResp.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      storagePath = `orders/${call.order_id}/${params.twilioRecordingSid}.mp3`;
      const { error: uploadErr } = await supabase.storage
        .from("feedback-recordings")
        .upload(storagePath, buffer, { contentType: "audio/mpeg", upsert: true });

      if (!uploadErr) {
        signedUrl = await createExpiringRecordingUrl(storagePath, 86400);
      }
    }
  } catch {
    // Non-fatal: still finalize email with call summary
  }

  await supabase
    .from("feedback_calls")
    .update({
      twilio_recording_sid: params.twilioRecordingSid,
      recording_storage_path: storagePath,
      duration_seconds: Math.max(call.duration_seconds || 0, params.durationSeconds || 0),
    })
    .eq("call_id", params.callId);

  await queueAndSendEmailNotification({
    eventKey: `feedback_recording:${params.twilioRecordingSid}`,
    eventType: "feedback_voice_call_completed",
    title: `Feedback Call Completed: ${call.crop_name}`,
    description: `HappyFarm Voice Assistant completed a consented post-delivery feedback call with ${call.buyer_name}.`,
    details: {
      "Order ID": call.order_id,
      "Buyer Name": call.buyer_name,
      "Farmer Name": call.farmer_name,
      "Product Purchased": call.crop_name,
      "Satisfaction Score": call.satisfaction_score != null ? `${call.satisfaction_score}/100` : "Pending",
      "Call Duration": `${params.durationSeconds || call.duration_seconds || 0}s`,
      "Feedback Summary": call.ai_summary || "Completed call recording attached.",
      "Recording Link Validity": signedUrl ? "Expires in 24 hours (private signed link)" : "Stored privately",
    },
    ctaLabel: signedUrl ? "Listen to Recording (24h Signed Link)" : undefined,
    ctaUrl: signedUrl || undefined,
  });

  await sendMobileSmsOrWhatsappAlert({
    orderId: call.order_id,
    summary: call.ai_summary || `Feedback call completed for ${call.crop_name}`,
    satisfactionScore: call.satisfaction_score,
    signedRecordingUrl: signedUrl,
  });
}

export async function sendMobileSmsOrWhatsappAlert(params: {
  orderId: string;
  summary: string;
  satisfactionScore?: number | null;
  signedRecordingUrl?: string | null;
}): Promise<{ sent: boolean; channel?: string; error?: string }> {
  const toMobile = getNotificationMobileNumber();
  if (!toMobile || !isTwilioConfigured()) {
    return { sent: false, error: "NOTIFICATION_MOBILE_NUMBER or Twilio credentials not configured." };
  }

  const sid = process.env.TWILIO_ACCOUNT_SID!.trim();
  const whatsappFrom = (process.env.TWILIO_WHATSAPP_NUMBER || "").trim();
  const smsFrom = (process.env.TWILIO_PHONE_NUMBER || "").trim();
  const isWhatsapp = Boolean(whatsappFrom);

  const bodyLines = [
    `HappyFarm Feedback Call Completed`,
    `Order: ${params.orderId}`,
    params.satisfactionScore != null ? `Score: ${params.satisfactionScore}/100` : null,
    `Summary: ${params.summary.slice(0, 220)}`,
    params.signedRecordingUrl ? `Recording (24h link): ${params.signedRecordingUrl}` : null,
  ].filter(Boolean);

  const form = new URLSearchParams({
    To: isWhatsapp ? `whatsapp:${normalizePhoneE164(toMobile)}` : normalizePhoneE164(toMobile),
    From: isWhatsapp ? `whatsapp:${normalizePhoneE164(whatsappFrom)}` : smsFrom,
    Body: bodyLines.join("\n"),
  });

  try {
    const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: getTwilioAuthHeader(),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
    });
    if (!resp.ok) return { sent: false, error: `Twilio Messaging HTTP ${resp.status}` };
    return { sent: true, channel: isWhatsapp ? "whatsapp" : "sms" };
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : "Messaging network error" };
  }
}
