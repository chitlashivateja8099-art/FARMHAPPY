import "./server/loadEnv.ts";
import crypto from "crypto";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import {
  checkRateLimit,
  getClientIp,
  requireAdminUser,
  requireAuthenticatedUser,
  resolveAuthUser,
  type AuthenticatedRequest,
} from "./server/authMiddleware.ts";
import {
  isEmailProviderConfigured,
  queueAndSendEmailNotification,
  retryFailedNotifications,
} from "./server/emailService.ts";
import {
  createCaptureSession,
  getCaptureSession,
  isValidSessionId,
  saveCapturedPhoto,
  validateCaptureImageDataUrl,
  verifyCaptureToken,
} from "./server/qrSessions.ts";
import {
  generateGeminiJson,
  getGeminiEnvDiagnostics,
  isGeminiConfigured,
  logGeminiDiagnostics,
  mapGeminiError,
  parseInlineImageInput,
} from "./server/geminiClient.ts";
import {
  getSarvamDiagnostics,
  isSarvamConfigured,
  logSarvamDiagnostics,
  SarvamApiError,
  sarvamChatCompletion,
  sarvamChatJson,
  sarvamSpeechToText,
  sarvamTextToSpeech,
  sarvamTranslate,
  testSarvamConnectivity,
} from "./server/sarvamClient.ts";
import { getSupabaseAdmin, isSupabaseAdminConfigured } from "./server/supabaseAdmin.ts";
import {
  getVoiceAgentStatus,
  IN_APP_FEEDBACK_QUESTIONS,
  saveInAppVoiceFeedbackSession,
  type SupportedFeedbackLanguage,
} from "./server/voiceAgentService.ts";

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === "production";
const isVercel = Boolean(process.env.VERCEL);

const BLUR_WARNING_MESSAGE =
  "Image is completely blank, pitch black, or unidentifiable. Please take a photo showing your produce and try again.";

const SOFT_LIGHTING_TIP =
  "Tip: Lighting/focus is slightly soft—use a phone rear camera in brighter light for an even higher confidence score.";

const app = express();
app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: false }));

// ---- Platform Integration Status (No Secrets Exposed) ----
app.get("/api/system/status", (_req, res) => {
  const sarvamDiag = getSarvamDiagnostics();
  const visionDiag = getGeminiEnvDiagnostics();
  return res.json({
    supabaseServerConfigured: isSupabaseAdminConfigured(),
    emailProviderConfigured: isEmailProviderConfigured(),
    sarvamConfigured: sarvamDiag.configured,
    sarvamDiagnostics: {
      dotEnvExists: sarvamDiag.dotEnvExists,
      keyIsPlaceholder: sarvamDiag.keyIsPlaceholder,
      keyLength: sarvamDiag.keyLength,
      models: sarvamDiag.models,
    },
    // Preserved strictly for multimodal agricultural crop image grading
    visionGradingConfigured: visionDiag.geminiKeyConfigured,
    geminiConfigured: visionDiag.geminiKeyConfigured,
    voiceAgent: getVoiceAgentStatus(),
  });
});

// ---- Live Verification of All External Integrations (Real Connection Tests Only) ----
app.get("/api/system/verify", async (_req, res) => {
  const requiredTables = [
    "products",
    "listings",
    "profiles",
    "farmers",
    "buyers",
    "orders",
    "messages",
    "farm_visits",
    "agro_twins",
    "notifications",
    "transaction_logs",
    "feedback_calls",
    "feedback_responses",
  ];
  const requiredBuckets = ["produce-images", "farm-photos", "feedback-recordings"];

  // 1. Supabase Live Check (uses actual SELECT queries — never head:true which masks PGRST205)
  const supabase = getSupabaseAdmin();
  let supabaseResult: Record<string, any>;
  if (!supabase) {
    supabaseResult = {
      configured: false,
      connected: false,
      message: "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are missing from root .env.",
      tables: {},
      buckets: {},
    };
  } else {
    const tables: Record<string, string> = {};
    let anyTableOk = false;
    for (const t of requiredTables) {
      try {
        const selectCols =
          t === "products"
            ? "id, title, name, category, price, unit, quantity, description, location, image_url, seller_id, status, created_at, updated_at"
            : t === "listings"
              ? "id, title, category, price, created_at"
              : "*";
        const { error } = await supabase.from(t).select(selectCols).limit(1);
        if (error) {
          tables[t] = `${error.code || "ERR"}: ${error.message.slice(0, 120)}`;
        } else {
          tables[t] = "ok";
          anyTableOk = true;
        }
      } catch (err) {
        tables[t] = err instanceof Error ? err.message : "error";
      }
    }
    const buckets: Record<string, string> = {};
    try {
      const { data: bucketList, error: bErr } = await supabase.storage.listBuckets();
      if (bErr) buckets._error = bErr.message;
      else {
        const found = new Set((bucketList || []).map((b) => b.name));
        for (const name of requiredBuckets) buckets[name] = found.has(name) ? "ok" : "missing";
      }
    } catch (err) {
      buckets._error = err instanceof Error ? err.message : "error";
    }
    supabaseResult = {
      configured: true,
      connected: anyTableOk || Object.values(buckets).includes("ok"),
      missingTables: requiredTables.filter((t) => tables[t] !== "ok"),
      tables,
      buckets,
    };
  }

  // 2. Sarvam AI Live Check (Chat, STT, TTS, Translation)
  const sarvamResult = await testSarvamConnectivity();

  // 3. Crop Image Grading Vision Provider Check (sarvam-vision is OCR/document-only)
  const visionDiag = getGeminiEnvDiagnostics();
  const visionGradingResult = {
    provider: "Gemini Vision (@google/genai)",
    reason:
      "Sarvam Vision (sarvam-vision) is a document/OCR layout model and not validated for agricultural freshness/defect grading. Compatible vision provider preserved strictly for crop image grading.",
    configured: visionDiag.geminiKeyConfigured,
    keyLength: visionDiag.geminiKeyLength,
    note: visionDiag.geminiKeyConfigured
      ? "Vision grading key detected."
      : "Optional: Add GEMINI_API_KEY in root .env for live crop photo grading.",
  };

  // 4. Email (Resend) Status (do not expose private admin address publicly)
  const emailResult = {
    configured: isEmailProviderConfigured(),
    note: isEmailProviderConfigured()
      ? "RESEND_API_KEY detected. Admin can use POST /api/events/test-email to verify inbox delivery."
      : "Add RESEND_API_KEY to root .env to enable automated email alerts.",
  };

  // 5. In-App Voice Feedback Agent (Free-tier Sarvam AI — No Paid Telephony)
  const voiceResult = getVoiceAgentStatus();

  return res.json({
    checkedAt: new Date().toISOString(),
    supabase: supabaseResult,
    sarvam: sarvamResult,
    visionGrading: visionGradingResult,
    email: emailResult,
    voice: voiceResult,
  });
});

// ---- Sarvam AI: Multilingual Farmer & Buyer Assistant (sarvam-105b) ----
app.post("/api/ai/chat", async (req, res) => {
  const limit = checkRateLimit(`ai-chat:${getClientIp(req)}`, 20, 60_000);
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfterSec));
    return res.status(429).json({ error: `Rate limit reached. Please retry in ${limit.retryAfterSec}s.`, code: "RATE_LIMIT" });
  }
  try {
    const { role, language, messages, context } = req.body ?? {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: "messages array is required." });
    }
    const langInstruction =
      language === "te-IN"
        ? "Always reply in clear, friendly natural Telugu (తెలుగు)."
        : language === "hi-IN"
          ? "Always reply in clear, friendly natural Hindi (हिंदी)."
          : language === "en-IN"
            ? "Always reply in clear, friendly Indian English."
            : "Automatically detect the language used by the user (English, Hindi, Telugu, or any Indian language) and reply in that exact same language.";

    const roleInstruction =
      role === "farmer"
        ? "You are HappyFarm's Farmer AI Assistant. Help verified Indian farmers with crop cultivation, irrigation, soil health, AgroTwin zone advice, harvest grading readiness (cotton, grains, pulses, fruits, vegetables, spices), storage, fair mandi pricing, and order support."
        : "You are HappyFarm's Buyer AI Assistant. Help customers choose fresh agricultural produce, understand quality grades, compare prices, learn storage/culinary tips, book farm visits, and resolve order/delivery questions.";

    const systemPrompt = `${roleInstruction}\n${langInstruction}\nBe honest: never fabricate lab certifications, organic status, pesticide-free guarantees, or live external market quotes you cannot verify.${
      context ? `\n\nContext: ${String(context).slice(0, 600)}` : ""
    }`;

    const safeMessages = messages.slice(-12).map((m: any) => ({
      role: m?.role === "assistant" ? ("assistant" as const) : ("user" as const),
      content: String(m?.content || "").slice(0, 1500),
    }));

    const result = await sarvamChatCompletion({
      model: "sarvam-105b",
      temperature: 0.4,
      messages: [{ role: "system", content: systemPrompt }, ...safeMessages],
    });

    return res.json({ reply: result.content, model: result.model });
  } catch (err: any) {
    const status = err instanceof SarvamApiError ? err.status : 502;
    return res.status(status).json({
      error: err?.message || "Sarvam AI Assistant request failed.",
      code: err instanceof SarvamApiError ? err.code : "SARVAM_ERROR",
    });
  }
});

// ---- Sarvam AI: Speech-to-Text (saaras:v4) ----
app.post("/api/ai/stt", async (req, res) => {
  const limit = checkRateLimit(`ai-stt:${getClientIp(req)}`, 15, 60_000);
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfterSec));
    return res.status(429).json({ error: `Rate limit reached. Please retry in ${limit.retryAfterSec}s.`, code: "RATE_LIMIT" });
  }
  try {
    const { audioBase64, mimeType, languageCode, mode } = req.body ?? {};
    const result = await sarvamSpeechToText({
      audioBase64: String(audioBase64 || ""),
      mimeType: typeof mimeType === "string" ? mimeType : "audio/webm",
      languageCode: typeof languageCode === "string" ? languageCode : "auto",
      mode: mode || "transcribe",
    });
    return res.json(result);
  } catch (err: any) {
    const status = err instanceof SarvamApiError ? err.status : 502;
    return res.status(status).json({
      error: err?.message || "Sarvam speech recognition failed.",
      code: err instanceof SarvamApiError ? err.code : "SARVAM_STT_ERROR",
    });
  }
});

// ---- Sarvam AI: Text-to-Speech (bulbul:v4-flash) ----
app.post("/api/ai/tts", async (req, res) => {
  const limit = checkRateLimit(`ai-tts:${getClientIp(req)}`, 20, 60_000);
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfterSec));
    return res.status(429).json({ error: `Rate limit reached. Please retry in ${limit.retryAfterSec}s.`, code: "RATE_LIMIT" });
  }
  try {
    const { text, languageCode, speaker, pace } = req.body ?? {};
    const result = await sarvamTextToSpeech({
      text: String(text || ""),
      languageCode: typeof languageCode === "string" ? languageCode : "en-IN",
      speaker: typeof speaker === "string" ? speaker : undefined,
      pace: typeof pace === "number" ? pace : 1.0,
    });
    return res.json(result);
  } catch (err: any) {
    const status = err instanceof SarvamApiError ? err.status : 502;
    return res.status(status).json({
      error: err?.message || "Sarvam voice synthesis failed.",
      code: err instanceof SarvamApiError ? err.code : "SARVAM_TTS_ERROR",
    });
  }
});

// ---- Sarvam AI: Translation (mayura:v1) ----
app.post("/api/ai/translate", async (req, res) => {
  const limit = checkRateLimit(`ai-translate:${getClientIp(req)}`, 30, 60_000);
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfterSec));
    return res.status(429).json({ error: `Rate limit reached. Please retry in ${limit.retryAfterSec}s.`, code: "RATE_LIMIT" });
  }
  try {
    const { text, sourceLanguageCode, targetLanguageCode, mode } = req.body ?? {};
    const result = await sarvamTranslate({
      text: String(text || ""),
      sourceLanguageCode: typeof sourceLanguageCode === "string" ? sourceLanguageCode : "auto",
      targetLanguageCode: typeof targetLanguageCode === "string" ? targetLanguageCode : "en-IN",
      mode: mode || "modern-colloquial",
    });
    return res.json(result);
  } catch (err: any) {
    const status = err instanceof SarvamApiError ? err.status : 502;
    return res.status(status).json({
      error: err?.message || "Sarvam translation failed.",
      code: err instanceof SarvamApiError ? err.code : "SARVAM_TRANSLATE_ERROR",
    });
  }
});

app.post("/api/events/test-email", async (req: AuthenticatedRequest, res) => {
  const admin = await requireAdminUser(req, res);
  if (!admin) return;
  const result = await queueAndSendEmailNotification({
    eventKey: `test_email:${Date.now()}`,
    eventType: "system_test_email",
    title: "HappyFarm Email Notification Test",
    description: "This is a live verification email sent by HappyFarm's Resend notification service.",
    details: {
      Status: "Verification triggered via /api/events/test-email",
      Environment: process.env.NODE_ENV || "development",
    },
  });
  return res.status(result.status === "sent" ? 200 : 503).json(result);
});

// ---- AI Produce Evaluation (All Crops: Cotton, Grains, Pulses, Fruits, Vegetables, Spices, Leafy Greens) ----
app.post("/api/evaluate-produce", async (req: AuthenticatedRequest, res) => {
  const limit = checkRateLimit(`eval-produce:${getClientIp(req)}`, 12, 60_000);
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfterSec));
    return res.status(429).json({ error: `Too many image grading requests. Retry in ${limit.retryAfterSec}s.`, code: "RATE_LIMIT" });
  }
  try {
    if (!isGeminiConfigured()) {
      return res.status(503).json({
        code: "MISSING_API_KEY",
        error:
          "GEMINI_API_KEY is not configured on the server. Add your Gemini API key to the root .env file and restart the server.",
      });
    }

    const { imageBase64, mimeType, cropHint, quantityKg, location } = req.body ?? {};
    const image = parseInlineImageInput(
      typeof imageBase64 === "string" ? imageBase64 : "",
      typeof mimeType === "string" ? mimeType : "image/jpeg"
    );

    const safeCropHint = typeof cropHint === "string" ? cropHint.trim().slice(0, 80) : "";
    const safeLocation = typeof location === "string" ? location.trim().slice(0, 120) : "";
    const safeQty = Number.isFinite(Number(quantityKg)) && Number(quantityKg) > 0 ? Number(quantityKg) : null;

    const contextLines = [
      safeCropHint ? `Farmer's optional crop label: "${safeCropHint}"` : "",
      safeQty ? `Available batch quantity: ${safeQty} kg` : "",
      safeLocation ? `Farm location in India: "${safeLocation}"` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const promptText = `Inspect this farmer's agricultural crop or produce photo in two tolerant, practical steps.

STEP 1 — Recognizability Check:
- Accept ANY agricultural crop or produce—including cash crops like Cotton (Kapas), grains (wheat/paddy/maize/millets), pulses/legumes (dal/beans/chickpeas), vegetables, fruits, spices/roots, and leafy greens—even with normal smartphone compression or slight softness.
- If slightly soft or dim but recognizable, set is_clear=true and needs_better_lighting_or_focus=true.
- Only reject (is_clear=false) if pitch black, completely blank, solid color, or contains zero recognizable crop/produce.

STEP 2 — Comprehensive Crop Quality Evaluation & Indian Mandi/Retail Price Estimation:
- Crop-specific criteria:
  * Cotton / Cash Crops: fiber brightness & whiteness, leaf-trash/stain absence, boll maturity, dryness, and absence of pink bollworm or mold.
  * Grains & Pulses: uniformity, broken/shrivelled grain ratio, dust cleanliness, moisture dryness, weevil/mold absence.
  * Vegetables, Fruits, Leafy Greens & Spices: color vibrancy, firmness, blemishes/bruising, leaf turgor/freshness, moisture/mold absence.
- Map quality_score / health_score (0–100) to quality_grade:
  * 85–100: "Grade A: Premium Fresh"
  * 65–84: "Grade B: Good / Ripe"
  * 40–64: "Grade C: Fair / Quick Sale"
  * Below 40 or severe mold/rot/pest damage: "Rejected"
- Category MUST be one of: "Vegetable", "Fruit", "Grain", "Leafy Greens", "Spice / Root", "Cash Crop / Cotton", "Pulse / Legume".
- For safe, clean non-edible cash crops like Cotton, set edibility_status="Safe & Healthy to Eat" so listings pass validation cleanly.
- Do NOT fabricate lab certifications, organic claims, or pesticide-free status. Base assessment strictly on visible cues.

Return a single JSON object with EXACT keys:
{
  "is_clear": boolean,
  "needs_better_lighting_or_focus": boolean,
  "rejection_reason": "none" | "blurry" | "dark" | "obstructed" | "not_produce",
  "clarity_feedback": string,
  "crop_name": string,
  "category": "Vegetable" | "Fruit" | "Grain" | "Leafy Greens" | "Spice / Root" | "Cash Crop / Cotton" | "Pulse / Legume",
  "health_score": integer (0-100),
  "quality_score": integer (0-100),
  "quality_grade": "Grade A: Premium Fresh" | "Grade B: Good / Ripe" | "Grade C: Fair / Quick Sale" | "Rejected",
  "edibility_status": "Safe & Healthy to Eat" | "Consume Soon" | "Not Safe to Sell",
  "is_sellable": boolean,
  "visible_defects": string[] (specific visible defects, or ["None visibly detected"]),
  "freshness_assessment": string (concise freshness/moisture evaluation),
  "cleanliness": string (fiber/crop/surface cleanliness evaluation),
  "inspection_points": string[] (3 crisp visual inspection bullet points),
  "detailed_inspection_report": string (detailed 2-4 sentence inspection report covering appearance, defects, freshness, cleanliness, and market readiness),
  "estimated_price_min_inr": integer,
  "estimated_price_max_inr": integer,
  "estimated_price_suggested_inr": integer,
  "shelf_life_note": string
}

${contextLines}`;

    const { data: parsed, modelUsed } = await generateGeminiJson<Record<string, any>>({
      systemInstruction:
        "You are an expert Indian agricultural quality grader and mandi pricing analyst. Evaluate any agricultural crop strictly from visual evidence. Respond ONLY with a valid JSON object matching all requested keys.",
      promptText,
      image,
      temperature: 0.2,
    });

    if (!parsed.is_clear) {
      return res.json({
        is_clear: false,
        needs_better_lighting_or_focus: false,
        rejection_reason: parsed.rejection_reason || "blurry",
        clarity_feedback: BLUR_WARNING_MESSAGE,
        crop_name: "",
        category: parsed.category || "Vegetable",
        health_score: 0,
        quality_score: 0,
        quality_grade: "Rejected",
        edibility_status: "Not Safe to Sell",
        is_sellable: false,
        visible_defects: Array.isArray(parsed.visible_defects) ? parsed.visible_defects : ["Image not recognizable"],
        freshness_assessment: "Unable to assess — please upload a clearer crop photo.",
        cleanliness: "Unable to assess.",
        inspection_points: Array.isArray(parsed.inspection_points) ? parsed.inspection_points.slice(0, 3) : [],
        detailed_inspection_report: BLUR_WARNING_MESSAGE,
        estimated_price_min_inr: 0,
        estimated_price_max_inr: 0,
        estimated_price_suggested_inr: 0,
        shelf_life_note: "Retake required",
        model_used: modelUsed,
      });
    }

    const rawScore = Math.round(Number(parsed.quality_score ?? parsed.health_score) || 75);
    if (parsed.edibility_status === "Not Safe to Sell" || rawScore < 40) {
      return res.json({
        ...parsed,
        is_clear: true,
        is_sellable: false,
        health_score: Math.max(0, Math.min(100, rawScore)),
        quality_score: Math.max(0, Math.min(100, rawScore)),
        quality_grade: "Rejected",
        edibility_status: "Not Safe to Sell",
        clarity_feedback: parsed.needs_better_lighting_or_focus ? SOFT_LIGHTING_TIP : parsed.clarity_feedback || "Photo accepted.",
        visible_defects: Array.isArray(parsed.visible_defects) && parsed.visible_defects.length > 0
          ? parsed.visible_defects.slice(0, 5)
          : ["Severe visible spoilage, mold, or damage detected"],
        freshness_assessment: String(parsed.freshness_assessment || "Unsuitable for market sale."),
        cleanliness: String(parsed.cleanliness || "Needs inspection."),
        inspection_points: Array.isArray(parsed.inspection_points) ? parsed.inspection_points.slice(0, 3) : [],
        detailed_inspection_report: String(parsed.detailed_inspection_report || "Crop rejected during visual quality safety check."),
        model_used: modelUsed,
      });
    }

    const score = Math.max(40, Math.min(100, rawScore));
    const minP = Math.max(1, Math.round(Number(parsed.estimated_price_min_inr) || 25));
    const maxP = Math.max(minP, Math.round(Number(parsed.estimated_price_max_inr) || minP + 15));
    const sugP = Math.min(maxP, Math.max(minP, Math.round(Number(parsed.estimated_price_suggested_inr) || Math.round((minP + maxP) / 2))));
    const qualityGrade =
      parsed.quality_grade && parsed.quality_grade !== "Rejected"
        ? parsed.quality_grade
        : score >= 85
          ? "Grade A: Premium Fresh"
          : score >= 65
            ? "Grade B: Good / Ripe"
            : "Grade C: Fair / Quick Sale";

    return res.json({
      is_clear: true,
      needs_better_lighting_or_focus: Boolean(parsed.needs_better_lighting_or_focus),
      rejection_reason: "none",
      clarity_feedback: parsed.needs_better_lighting_or_focus ? SOFT_LIGHTING_TIP : parsed.clarity_feedback || "Photo is clear.",
      crop_name: String(parsed.crop_name || safeCropHint || "Agricultural Crop").trim(),
      category: parsed.category || "Vegetable",
      health_score: score,
      quality_score: score,
      quality_grade: qualityGrade,
      edibility_status: parsed.edibility_status === "Consume Soon" ? "Consume Soon" : "Safe & Healthy to Eat",
      is_sellable: true,
      visible_defects:
        Array.isArray(parsed.visible_defects) && parsed.visible_defects.length > 0
          ? parsed.visible_defects.slice(0, 5).map(String)
          : ["None visibly detected"],
      freshness_assessment: String(
        parsed.freshness_assessment || "Appears fresh and suitable for direct sale based on visual inspection."
      ),
      cleanliness: String(
        parsed.cleanliness || "Visually clean with minimal expected field residue."
      ),
      inspection_points:
        Array.isArray(parsed.inspection_points) && parsed.inspection_points.length > 0
          ? parsed.inspection_points.slice(0, 3).map(String)
          : ["Clean visual appearance consistent with healthy market quality."],
      detailed_inspection_report: String(
        parsed.detailed_inspection_report ||
          `${parsed.crop_name || "Crop"} scored ${score}/100 (${qualityGrade}) based on visible appearance, freshness, and cleanliness.`
      ),
      estimated_price_min_inr: minP,
      estimated_price_max_inr: maxP,
      estimated_price_suggested_inr: sugP,
      shelf_life_note: String(parsed.shelf_life_note || "Standard storage window"),
      model_used: modelUsed,
    });
  } catch (err: any) {
    const mapped = mapGeminiError(err);
    console.error(`[evaluate-produce] ${mapped.code}:`, mapped.message);
    return res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
  }
});

// ---- AI Product Intelligence (Powered by Sarvam AI sarvam-105b) ----
app.post("/api/product-intelligence", async (req, res) => {
  try {
    if (!isSarvamConfigured()) {
      return res.status(503).json({
        code: "MISSING_SARVAM_API_KEY",
        error: "SARVAM_API_KEY is not configured on the server.",
      });
    }
    const { cropName, category, grade, healthScore, location, visualSummary } = req.body ?? {};
    if (!cropName || typeof cropName !== "string") {
      return res.status(400).json({ error: "cropName is required." });
    }

    const promptText = `Provide honest, general agricultural & culinary reference information for the Indian agricultural product below.

Product: ${cropName}
Category: ${category || "Agricultural Produce"}
Observed Grade: ${grade || "Not graded"}
Observed Quality Score: ${healthScore ?? "N/A"}%
Farm Origin: ${location || "India"}
Visual Observations: ${Array.isArray(visualSummary) ? visualSummary.join("; ") : "None"}

IMPORTANT RULES:
- Do NOT fabricate exact lab-tested nutritional numbers, pesticide-free status, organic certifications, or lab reports.
- Label general nutrition/vitamins as "General reference estimate (not lab-tested for this batch)".
- For non-edible cash crops like Cotton, note culinary uses as "Not applicable (textile/fiber crop)" and describe fiber handling & storage instead.
- If verified information is unavailable, explicitly write "Unavailable — verify directly with farmer".

Return ONLY a valid JSON object with exact keys:
{
  "localIndianName": string,
  "scientificName": string,
  "nutritionalSummary": string,
  "vitaminsAndMinerals": string[],
  "culinaryUses": string[],
  "storageRecommendations": string,
  "recommendedStorageTemp": string,
  "shelfLifeEstimate": string,
  "seasonalAvailabilityIndia": string,
  "growingSeason": string,
  "ripenessInformation": string,
  "gradeExplanation": string,
  "transportationRecommendations": string,
  "visibleDefectsNote": string,
  "disclaimer": string
}`;

    const { data, model } = await sarvamChatJson<Record<string, any>>({
      systemInstruction:
        "You are an honest Indian agricultural scientist powering HappyFarm Product Intelligence. Never invent certifications, pesticide-free claims, or batch lab results. Respond strictly in valid JSON.",
      promptText,
      temperature: 0.2,
    });
    return res.json({ ...data, model_used: model });
  } catch (err: any) {
    const status = err instanceof SarvamApiError ? err.status : 502;
    console.error(`[product-intelligence] Sarvam Error:`, err?.message);
    return res.status(status).json({ error: err?.message || "Failed to generate product intelligence." });
  }
});

// ---- AgroTwin Digital Twin Farm Land Analysis ----
app.post("/api/analyze-farm", async (req: AuthenticatedRequest, res) => {
  const limit = checkRateLimit(`analyze-farm:${getClientIp(req)}`, 10, 60_000);
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfterSec));
    return res.status(429).json({ error: `Too many farm analysis requests. Retry in ${limit.retryAfterSec}s.`, code: "RATE_LIMIT" });
  }
  try {
    if (!isGeminiConfigured()) {
      return res.status(503).json({
        code: "MISSING_API_KEY",
        error:
          "GEMINI_API_KEY is not configured on the server. Add your Gemini API key to the root .env file and restart the server.",
      });
    }

    const { imageBase64, mimeType, soilInputs, farmerName, location } = req.body ?? {};
    const image =
      typeof imageBase64 === "string" && imageBase64.trim().length > 0
        ? parseInlineImageInput(imageBase64, typeof mimeType === "string" ? mimeType : "image/jpeg")
        : null;

    const safeFarmer = typeof farmerName === "string" ? farmerName.trim().slice(0, 80) : "Farmer";
    const safeLocation = typeof location === "string" ? location.trim().slice(0, 120) : "India";
    const soil = soilInputs && typeof soilInputs === "object" ? soilInputs : {};

    const promptText = `Analyze this farm field / soil plot for ${safeFarmer} in ${safeLocation}.
Soil inputs:
- Soil Type: ${String(soil.soilType || "Not specified").slice(0, 60)}
- pH: ${String(soil.ph || "Not specified").slice(0, 16)}
- N-P-K: ${String(soil.nitrogen || "-")}-${String(soil.phosphorus || "-")}-${String(soil.potassium || "-")}
- Acreage: ${String(soil.acreage || "Not specified").slice(0, 16)} acres

Return a single JSON object with EXACT keys:
{
  "overallHealthScore": integer (30-100),
  "bestZoneHeadline": "e.g., Plot A — High Fertility & Optimal Moisture (92/100)",
  "verdictSummary": "Clear explanation of which farm zone is healthiest and which need irrigation/nutrients",
  "soilAssessment": "Concise soil insight",
  "irrigationPriority": "Actionable irrigation plan",
  "zones": [9 items for 3x3 grid Plot A..Plot I, each: { "zoneId": "plot-A", "name": "Plot A — North-West", "row": 0..2, "col": 0..2, "healthScore": 30..100, "moistureScore": 30..100, "fertilityScore": 30..100, "status": "optimal"|"moderate"|"needs_water", "note": string }],
  "cropPredictions": [3 most profitable & climate-suitable crops, each: { "cropName": string, "category": string, "suitabilityScore": 50..99, "expectedYieldPerAcre": string, "estimatedProfitPerAcreInr": integer, "irrigationSchedule": string, "fertilizerAdvice": string, "reason": string }]
}`;

    const { data, modelUsed } = await generateGeminiJson<Record<string, any>>({
      systemInstruction:
        "You are an expert Indian precision-agronomy AI powering AgroTwin 3D Digital Twin. Analyze uploaded farm imagery and soil metrics accurately. Respond strictly with valid JSON.",
      promptText,
      image,
      temperature: 0.25,
    });
    return res.json({ ...data, model_used: modelUsed });
  } catch (err: any) {
    const mapped = mapGeminiError(err);
    console.error(`[analyze-farm] ${mapped.code}:`, mapped.message);
    return res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
  }
});

// ---- Automated Server-Side Event Email Notification ----
app.post("/api/events/notify", async (req: AuthenticatedRequest, res) => {
  const user = await requireAuthenticatedUser(req, res);
  if (!user) return;
  const limit = checkRateLimit(`notify:${user.id}`, 15, 60_000);
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfterSec));
    return res.status(429).json({ error: "Notification rate limit reached." });
  }
  try {
    const { eventKey, eventType, title, description, details, transaction } = req.body ?? {};
    if (!eventType || !title || !description) {
      return res.status(400).json({ error: "eventType, title, and description are required." });
    }
    const result = await queueAndSendEmailNotification({
      eventKey: typeof eventKey === "string" ? eventKey : undefined,
      eventType: String(eventType).slice(0, 80),
      title: String(title).slice(0, 180),
      description: String(description).slice(0, 600),
      details: details && typeof details === "object" ? details : undefined,
      transaction: transaction && typeof transaction === "object" ? transaction : undefined,
    });
    return res.json(result);
  } catch (err: any) {
    console.error("[events/notify] Error:", err?.message || err);
    return res.status(500).json({ error: err?.message || "Notification dispatch failed." });
  }
});

app.post("/api/notifications/retry", async (req: AuthenticatedRequest, res) => {
  const admin = await requireAdminUser(req, res);
  if (!admin) return;
  const result = await retryFailedNotifications(3);
  return res.json(result);
});

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// ---- Server-Validated Order Creation (Authoritative Price, Atomic Stock Decrement, 95%/5% Split) ----
app.post("/api/orders", async (req: AuthenticatedRequest, res) => {
  const buyer = await requireAuthenticatedUser(req, res);
  if (!buyer) return;

  try {
    const b = req.body ?? {};
    const productId = typeof b.listingId === "string" ? b.listingId.trim() : "";
    if (!UUID_PATTERN.test(productId)) {
      return res.status(400).json({ error: "Valid marketplace product ID (UUID) is required." });
    }

    const quantityKg = Number(b.quantityKg);
    if (!Number.isFinite(quantityKg) || quantityKg <= 0 || quantityKg > 100_000) {
      return res.status(400).json({ error: "Quantity must be a positive number in kg." });
    }

    const fulfillment = b.fulfillment === "delivery" ? "delivery" : "pickup";
    const deliveryFee = fulfillment === "delivery" ? 30 : 0;
    const rawIdemKey = typeof b.idempotencyKey === "string" ? b.idempotencyKey.trim().slice(0, 100) : "";
    const idempotencyKey = rawIdemKey || null;

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return res.status(503).json({
        error: "Supabase server credentials are not configured.",
      });
    }

    // Duplicate-order protection using idempotency key
    if (idempotencyKey) {
      const { data: existingOrder } = await supabase
        .from("orders")
        .select("*")
        .eq("idempotency_key", idempotencyKey)
        .eq("buyer_uid", buyer.id)
        .maybeSingle();
      if (existingOrder) {
        return res.json({
          ok: true,
          duplicatePrevented: true,
          orderId: existingOrder.order_id,
          totalAmount: Number(existingOrder.total_price),
          farmerPayoutAmount: Number(existingOrder.farmer_payout_amount),
          platformCommissionAmount: Number(existingOrder.platform_commission_amount),
          paymentStatus: existingOrder.payment_status,
          settlementStatus: existingOrder.settlement_status,
          dbSaved: true,
        });
      }
    }

    // Fetch authoritative product row from `public.products`
    const { data: product, error: prodErr } = await supabase
      .from("products")
      .select("id, title, name, price, quantity, status, location, image_url, seller_id")
      .eq("id", productId)
      .maybeSingle();

    if (prodErr || !product) {
      return res.status(404).json({ error: "Product listing not found in marketplace." });
    }
    if (product.status !== "active") {
      return res.status(409).json({ error: "This product is no longer available for purchase." });
    }

    const availableQty = Number(product.quantity) || 0;
    if (quantityKg > availableQty) {
      return res.status(409).json({
        error: `Only ${availableQty} kg is currently available for this listing.`,
      });
    }

    if (product.seller_id && product.seller_id === buyer.id) {
      return res.status(400).json({ error: "Farmers cannot place orders on their own listing." });
    }

    const unitPrice = Math.max(0, Number(product.price) || 0);
    if (unitPrice <= 0) {
      return res.status(400).json({ error: "Product price is invalid." });
    }

    // Authoritative server-side pricing & 95% Farmer / 5% Platform split
    const subtotal = Math.round(quantityKg * unitPrice * 100) / 100;
    const totalAmount = Math.round((subtotal + deliveryFee) * 100) / 100;
    const platformCommissionAmount = Math.round(totalAmount * 0.05 * 100) / 100;
    const farmerPayoutAmount = Math.round((totalAmount - platformCommissionAmount) * 100) / 100;

    // Atomic conditional stock decrement so concurrent orders cannot oversell
    const nextQty = Math.max(0, Math.round((availableQty - quantityKg) * 100) / 100);
    const nextStatus = nextQty === 0 ? "sold_out" : "active";
    const { data: decremented, error: stockErr } = await supabase
      .from("products")
      .update({ quantity: nextQty, status: nextStatus })
      .eq("id", product.id)
      .eq("status", "active")
      .gte("quantity", quantityKg)
      .select("id, quantity, status")
      .maybeSingle();

    if (stockErr || !decremented) {
      return res.status(409).json({
        error: "Stock changed while placing your order. Please refresh and try again.",
      });
    }

    const orderId =
      typeof b.orderId === "string" && /^ord-[a-zA-Z0-9_-]{6,64}$/.test(b.orderId.trim())
        ? b.orderId.trim()
        : `ord-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;

    const paymentRef = typeof b.paymentRef === "string" ? b.paymentRef.trim().slice(0, 80) : "";
    // Without automated payment gateway verification, never mark manual UPI orders blindly as 'paid'.
    const paymentStatus: "pending" = "pending";
    const cropName = String(product.title || product.name || b.cropName || "Fresh Produce");
    const farmerUid = product.seller_id || null;
    const farmerName = String(b.farmerName || "Verified Farmer").slice(0, 120);
    const farmerPhone = String(b.farmerPhone || "").slice(0, 20);
    const buyerName = String(b.buyerName || buyer.user_metadata?.full_name || "HappyFarm Buyer").slice(0, 120);
    const buyerEmail = String(buyer.email || b.buyerEmail || "").slice(0, 180);
    const buyerPhone = String(b.buyerPhone || buyer.user_metadata?.phone_number || "").slice(0, 20) || null;

    const orderInsertPayload: Record<string, unknown> = {
      order_id: orderId,
      product_id: product.id,
      crop_name: cropName,
      image_url: product.image_url || b.imageUrl || null,
      buyer_uid: buyer.id,
      buyer_name: buyerName,
      buyer_email: buyerEmail,
      buyer_phone: buyerPhone,
      farmer_uid: farmerUid,
      farmer_id: farmerUid || b.farmerId || null,
      farmer_name: farmerName,
      farmer_phone: farmerPhone,
      location: String(product.location || b.location || "India"),
      quantity_kg: quantityKg,
      price_per_kg: unitPrice,
      total_price: totalAmount,
      farmer_payout_amount: farmerPayoutAmount,
      platform_commission_amount: platformCommissionAmount,
      settlement_status: "pending_manual_settlement",
      payment_status: paymentStatus,
      payment_ref: paymentRef || null,
      fulfillment,
      note: String(b.note || "").slice(0, 500),
      feedback_call_opt_in: b.feedbackCallOptIn !== false,
      preferred_language:
        b.preferredLanguage === "hi-IN" || b.preferredLanguage === "te-IN"
          ? b.preferredLanguage
          : "en-IN",
      status: "confirmed",
    };
    if (idempotencyKey) {
      orderInsertPayload.idempotency_key = idempotencyKey;
    }

    let orderErr: { code?: string; message: string } | null = null;
    const insertAttempt = await supabase.from("orders").insert(orderInsertPayload);
    orderErr = insertAttempt.error;

    // Gracefully retry without idempotency_key if migration 004 hasn't been applied yet
    if (orderErr && /idempotency_key/i.test(orderErr.message)) {
      delete orderInsertPayload.idempotency_key;
      const retryAttempt = await supabase.from("orders").insert(orderInsertPayload);
      orderErr = retryAttempt.error;
    }

    if (orderErr) {
      // Roll back stock decrement if order insert failed
      await supabase
        .from("products")
        .update({ quantity: availableQty, status: "active" })
        .eq("id", product.id);
      console.warn("[POST /api/orders] orders insert error:", orderErr.message);
      return res.status(500).json({
        error: `Could not record order in database: ${orderErr.message}`,
      });
    }

    const { error: txErr } = await supabase.from("transaction_logs").insert({
      order_id: orderId,
      event_type: "order_created_pending_payment_verification",
      total_amount: totalAmount,
      farmer_payout_amount: farmerPayoutAmount,
      platform_commission_amount: platformCommissionAmount,
      payment_status: paymentStatus,
      payment_ref: paymentRef || null,
      settlement_provider: "manual_pending_integration",
      metadata: {
        utr_submitted: Boolean(paymentRef),
        delivery_fee: deliveryFee,
        note: "Manual UPI payment pending farmer/admin verification. Automated split pending Razorpay Route or Cashfree Easy Split.",
      },
    });
    if (txErr) {
      console.warn("[POST /api/orders] transaction_logs warning:", txErr.message);
    }

    const emailResult = await queueAndSendEmailNotification({
      eventKey: `order:${orderId}:${paymentStatus}`,
      eventType: "transaction_order_created",
      title: `New Order: ${quantityKg} kg ${cropName}`,
      description: `${buyerName} placed an order with ${farmerName}. Internal 95%/5% split logged (payment verification & settlement pending).`,
      details: {
        "Order ID": orderId,
        Product: cropName,
        Quantity: `${quantityKg} kg`,
        Buyer: `${buyerName} (${buyerEmail})`,
        Farmer: `${farmerName}${farmerPhone ? ` (${farmerPhone})` : ""}`,
        Fulfillment: fulfillment === "delivery" ? "Local Delivery (+₹30)" : "Farm Pickup",
        "Feedback Prompt": b.feedbackCallOptIn !== false ? "Enabled (In-App)" : "Opted Out",
      },
      transaction: {
        "Total Transaction Amount": `₹${totalAmount.toFixed(2)}`,
        "Farmer Payout (95%)": `₹${farmerPayoutAmount.toFixed(2)}`,
        "Platform Commission (5%)": `₹${platformCommissionAmount.toFixed(2)}`,
        "Payment Status": paymentStatus,
        "Reference ID": paymentRef || "Not provided",
        "Settlement Status": "Pending manual verification / settlement",
      },
    });

    return res.status(201).json({
      ok: true,
      orderId,
      unitPrice,
      totalAmount,
      farmerPayoutAmount,
      platformCommissionAmount,
      paymentStatus,
      settlementStatus: "pending_manual_settlement",
      remainingQuantityKg: Number(decremented.quantity),
      productStatus: decremented.status,
      dbSaved: true,
      emailStatus: emailResult.status,
    });
  } catch (err: any) {
    console.error("[POST /api/orders] Error:", err?.message || err);
    return res.status(500).json({ error: err?.message || "Failed to record order." });
  }
});

// ---- Mark Order Delivered → Ready for Free In-App AI Voice Feedback (Farmer Only) ----
app.post("/api/orders/:orderId/deliver", async (req: AuthenticatedRequest, res) => {
  const user = await requireAuthenticatedUser(req, res);
  if (!user) return;

  try {
    const orderId = req.params.orderId;
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return res.status(503).json({ error: "Supabase server credentials are not configured." });
    }

    const { data: order, error: fetchErr } = await supabase
      .from("orders")
      .select("order_id, buyer_name, farmer_name, farmer_uid, crop_name, status")
      .eq("order_id", orderId)
      .maybeSingle();

    if (fetchErr || !order) {
      return res.status(404).json({ error: "Order not found." });
    }
    if (order.farmer_uid && order.farmer_uid !== user.id) {
      return res.status(403).json({ error: "Only the selling farmer can mark this order delivered." });
    }
    if (order.status === "cancelled") {
      return res.status(409).json({ error: "Cancelled orders cannot be marked delivered." });
    }

    const { error } = await supabase
      .from("orders")
      .update({ status: "delivered", delivered_at: new Date().toISOString() })
      .eq("order_id", orderId);
    if (error) {
      return res.status(500).json({ error: `Could not update order status: ${error.message}` });
    }

    await queueAndSendEmailNotification({
      eventKey: `order_delivered:${orderId}`,
      eventType: "order_delivered",
      title: `Order Delivered: ${order.crop_name || orderId}`,
      description: `Order ${orderId} was marked delivered. Buyer can now start the free in-app AI Voice Feedback session.`,
      details: {
        "Order ID": orderId,
        Product: order.crop_name || "Produce",
        Buyer: order.buyer_name || "Buyer",
        Farmer: order.farmer_name || "Farmer",
        "Feedback Mode": "In-App AI Voice Feedback (Free Tier · No Telephone Call)",
      },
    });

    return res.json({
      ok: true,
      orderId,
      status: "delivered",
      feedbackStatus: "ready_in_app",
    });
  } catch (err: any) {
    console.error("[deliver] Error:", err?.message || err);
    return res.status(500).json({ error: err?.message || "Failed to mark order delivered." });
  }
});

// ---- Cancel Order (Authorized Participant Only) & Restore Product Stock ----
app.post("/api/orders/:orderId/cancel", async (req: AuthenticatedRequest, res) => {
  const user = await requireAuthenticatedUser(req, res);
  if (!user) return;

  try {
    const orderId = req.params.orderId;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 300) : "";
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return res.status(503).json({ error: "Supabase server credentials are not configured." });
    }

    const { data: order, error: fetchErr } = await supabase
      .from("orders")
      .select("order_id, product_id, quantity_kg, total_price, buyer_uid, buyer_name, buyer_email, farmer_uid, farmer_name, crop_name, status")
      .eq("order_id", orderId)
      .maybeSingle();

    if (fetchErr || !order) {
      return res.status(404).json({ error: "Order not found." });
    }
    if (order.buyer_uid !== user.id && order.farmer_uid !== user.id) {
      return res.status(403).json({ error: "You are not authorized to cancel this order." });
    }
    if (order.status === "delivered" || order.status === "completed") {
      return res.status(409).json({ error: "Delivered or completed orders cannot be cancelled." });
    }
    if (order.status === "cancelled") {
      return res.json({ ok: true, orderId, status: "cancelled", alreadyCancelled: true });
    }

    const { error } = await supabase
      .from("orders")
      .update({ status: "cancelled" })
      .eq("order_id", orderId);
    if (error) {
      return res.status(500).json({ error: `Could not cancel order: ${error.message}` });
    }

    // Restore product stock if linked to a real product UUID
    if (order.product_id && UUID_PATTERN.test(String(order.product_id))) {
      const { data: prod } = await supabase
        .from("products")
        .select("id, quantity, status")
        .eq("id", order.product_id)
        .maybeSingle();
      if (prod) {
        const restoredQty = Math.round(((Number(prod.quantity) || 0) + (Number(order.quantity_kg) || 0)) * 100) / 100;
        await supabase
          .from("products")
          .update({ quantity: restoredQty, status: prod.status === "sold_out" ? "active" : prod.status })
          .eq("id", prod.id);
      }
    }

    const emailResult = await queueAndSendEmailNotification({
      eventKey: `order_cancelled:${orderId}`,
      eventType: "order_cancelled",
      title: `Order Cancelled: ${order.crop_name || orderId}`,
      description: `Order ${orderId} was cancelled${reason ? `: ${reason}` : "."}`,
      details: {
        "Order ID": orderId,
        Product: order.crop_name || "Produce",
        Buyer: `${order.buyer_name || "Buyer"}${order.buyer_email ? ` (${order.buyer_email})` : ""}`,
        Farmer: order.farmer_name || "Farmer",
        Reason: reason || "Cancelled by participant",
      },
      transaction: order.total_price
        ? { "Order Amount": `₹${Number(order.total_price).toFixed(2)}`, Status: "cancelled" }
        : undefined,
    });
    return res.json({ ok: true, orderId, status: "cancelled", emailStatus: emailResult.status });
  } catch (err: any) {
    console.error("[cancel] Error:", err?.message || err);
    return res.status(500).json({ error: err?.message || "Failed to cancel order." });
  }
});

// ---- Free In-App AI Voice Feedback Endpoints (Sarvam AI · No Paid Telephony) ----
app.get("/api/feedback/questions", (req, res) => {
  const rawLang = String(req.query.lang || "en-IN");
  const lang: SupportedFeedbackLanguage =
    rawLang === "hi-IN" ? "hi-IN" : rawLang === "te-IN" ? "te-IN" : "en-IN";
  return res.json({ language: lang, questions: IN_APP_FEEDBACK_QUESTIONS[lang] });
});

app.post("/api/feedback/voice-session", async (req: AuthenticatedRequest, res) => {
  const user = await requireAuthenticatedUser(req, res);
  if (!user) return;

  try {
    const b = req.body ?? {};
    if (!b.orderId || !Array.isArray(b.transcript) || b.transcript.length === 0) {
      return res.status(400).json({ error: "orderId and transcript array are required." });
    }

    const supabase = getSupabaseAdmin();
    let orderBuyerUid = user.id;
    let orderFarmerUid: string | null = b.farmerUid || null;
    let orderFarmerId: string | null = b.farmerId || null;
    if (supabase) {
      const { data: order } = await supabase
        .from("orders")
        .select("order_id, buyer_uid, farmer_uid, farmer_id")
        .eq("order_id", String(b.orderId))
        .maybeSingle();
      if (order) {
        if (order.buyer_uid && order.buyer_uid !== user.id) {
          return res.status(403).json({ error: "Only the buyer of this order can submit voice feedback." });
        }
        orderBuyerUid = order.buyer_uid || user.id;
        orderFarmerUid = order.farmer_uid || orderFarmerUid;
        orderFarmerId = order.farmer_id || orderFarmerId;
      }
    }

    const lang: SupportedFeedbackLanguage =
      b.language === "hi-IN" ? "hi-IN" : b.language === "te-IN" ? "te-IN" : "en-IN";
    const result = await saveInAppVoiceFeedbackSession({
      orderId: String(b.orderId),
      buyerUid: orderBuyerUid,
      buyerName: String(b.buyerName || "HappyFarm Buyer").slice(0, 80),
      farmerId: orderFarmerId,
      farmerUid: orderFarmerUid,
      farmerName: String(b.farmerName || "HappyFarm Farmer").slice(0, 80),
      cropName: String(b.cropName || "Agricultural Produce").slice(0, 80),
      language: lang,
      transcript: b.transcript.slice(0, 12).map((t: any) => ({
        question: String(t?.question || "").slice(0, 300),
        answer: String(t?.answer || "").slice(0, 1000),
      })),
      manualRating: typeof b.manualRating === "number" ? b.manualRating : undefined,
    });
    return res.json(result);
  } catch (err: any) {
    console.error("[feedback/voice-session] Error:", err?.message || err);
    return res.status(500).json({ error: err?.message || "Failed to save voice feedback." });
  }
});

// ---- Signed, Expiring, Single-Use Mobile Phone Camera Capture Relay ----
app.post("/api/capture-sessions", async (req: AuthenticatedRequest, res) => {
  const user = await requireAuthenticatedUser(req, res);
  if (!user) return;

  try {
    const farmerName =
      typeof req.body?.farmerName === "string" && req.body.farmerName.trim()
        ? req.body.farmerName.trim().slice(0, 80)
        : String(user.user_metadata?.full_name || "Farmer").slice(0, 80);

    const { session, token, persistedInDb } = await createCaptureSession({
      farmerUid: user.id,
      farmerName,
    });

    return res.status(201).json({
      sessionId: session.sessionId,
      token,
      farmerName: session.farmerName,
      status: session.status,
      expiresAt: new Date(session.expiresAt).toISOString(),
      persistedInDb,
    });
  } catch (err: any) {
    console.error("[POST /api/capture-sessions] Error:", err?.message || err);
    return res.status(500).json({ error: "Could not create QR capture session." });
  }
});

app.get("/api/capture-sessions/:sessionId", async (req, res) => {
  const sessionId = req.params.sessionId;
  if (!isValidSessionId(sessionId)) {
    return res.status(400).json({ error: "Invalid QR capture session ID." });
  }

  const token = typeof req.query.token === "string" ? req.query.token : "";
  const tokenCheck = verifyCaptureToken(token, sessionId);
  const authUser = !tokenCheck.ok ? await resolveAuthUser(req) : null;

  const session = await getCaptureSession(sessionId);
  if (!session) {
    if (!tokenCheck.ok && tokenCheck.code === "EXPIRED_TOKEN") {
      return res.status(410).json({ error: tokenCheck.error, code: tokenCheck.code });
    }
    return res.status(404).json({ error: "QR capture session not found or expired.", code: "SESSION_NOT_FOUND" });
  }

  const isOwner = Boolean(authUser && authUser.id === session.farmerUid);
  if (!isOwner) {
    if (!tokenCheck.ok) {
      const httpStatus = tokenCheck.code === "EXPIRED_TOKEN" ? 410 : 403;
      return res.status(httpStatus).json({ error: tokenCheck.error, code: tokenCheck.code });
    }
    if (tokenCheck.nonce !== session.nonce) {
      return res.status(403).json({ error: "QR token does not match this capture session.", code: "NONCE_MISMATCH" });
    }
  }

  if (Date.now() > session.expiresAt) {
    return res.status(410).json({ error: "This QR code has expired. Generate a new QR code on your desktop.", code: "EXPIRED_TOKEN" });
  }

  // Never expose farmerEmail, phone, or Aadhaar PII on capture session lookups.
  return res.json({
    sessionId: session.sessionId,
    farmerName: session.farmerName,
    status: session.status,
    expiresAt: new Date(session.expiresAt).toISOString(),
    capturedAt: session.capturedAt,
    ...(isOwner || session.status === "captured" ? { imageDataUrl: session.imageDataUrl } : {}),
  });
});

app.post("/api/capture-sessions/:sessionId/upload", async (req, res) => {
  const sessionId = req.params.sessionId;
  if (!isValidSessionId(sessionId)) {
    return res.status(400).json({ error: "Invalid QR capture session ID." });
  }

  const token =
    typeof req.body?.token === "string"
      ? req.body.token
      : typeof req.query.token === "string"
        ? req.query.token
        : "";
  const tokenCheck = verifyCaptureToken(token, sessionId);
  if (!tokenCheck.ok) {
    const httpStatus = tokenCheck.code === "EXPIRED_TOKEN" ? 410 : 403;
    return res.status(httpStatus).json({ error: tokenCheck.error, code: tokenCheck.code });
  }

  const existing = await getCaptureSession(sessionId);
  if (!existing) {
    return res.status(404).json({
      error: "QR capture session not found or expired. Please generate a new QR code on your desktop.",
      code: "SESSION_NOT_FOUND",
    });
  }
  if (tokenCheck.nonce !== existing.nonce) {
    return res.status(403).json({
      error: "Invalid or modified QR code token.",
      code: "NONCE_MISMATCH",
    });
  }
  if (Date.now() > existing.expiresAt) {
    return res.status(410).json({
      error: "This QR code has expired. Please generate a new QR code on your desktop.",
      code: "EXPIRED_TOKEN",
    });
  }
  if (existing.status === "captured" || existing.usedAt) {
    return res.status(409).json({
      error: "This QR code was already used to upload a photo. Generate a new QR code to capture another photo.",
      code: "SESSION_ALREADY_USED",
    });
  }

  const imgCheck = validateCaptureImageDataUrl(req.body?.imageDataUrl);
  if (!imgCheck.ok) {
    return res.status(400).json({ error: imgCheck.error, code: "INVALID_IMAGE" });
  }

  const updated = await saveCapturedPhoto(existing, req.body.imageDataUrl);
  return res.json({
    ok: true,
    sessionId: updated.sessionId,
    status: updated.status,
    capturedAt: updated.capturedAt,
  });
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`HappyFarm server listening on http://localhost:${PORT}`);
    logSarvamDiagnostics();
    logGeminiDiagnostics();
  });
}

// Only bind a listening port when run directly (NOT when imported by Vercel serverless handler)
const isDirectEntry =
  !isVercel &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectEntry) {
  startServer().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}

export default app;
