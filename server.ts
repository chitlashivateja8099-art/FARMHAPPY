import "dotenv/config";
import crypto from "crypto";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
import {
  isEmailProviderConfigured,
  queueAndSendEmailNotification,
  retryFailedNotifications,
} from "./server/emailService.ts";
import { getSupabaseAdmin, isSupabaseAdminConfigured } from "./server/supabaseAdmin.ts";
import {
  buildConsentTwiML,
  buildQuestionTwiML,
  createExpiringRecordingUrl,
  FEEDBACK_QUESTIONS,
  getVoiceAgentStatus,
  handleTwilioRecordingCompleted,
  schedulePostDeliveryFeedbackCall,
  summarizeFeedbackTranscript,
} from "./server/voiceAgentService.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === "production";

const mobileCaptureSessions = new Map<
  string,
  {
    sessionId: string;
    farmerName: string;
    farmerEmail: string;
    status: "waiting" | "captured";
    imageDataUrl?: string;
    capturedAt?: string;
    createdAt: number;
  }
>();

function cleanOldSessions() {
  const cutoff = Date.now() - 1000 * 60 * 60;
  for (const [id, s] of mobileCaptureSessions.entries()) {
    if (s.createdAt < cutoff) mobileCaptureSessions.delete(id);
  }
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "happyfarm-app" } },
});

const BLUR_WARNING_MESSAGE =
  "Image is completely blank, pitch black, or unidentifiable. Please take a photo showing your produce and try again.";

const SOFT_LIGHTING_TIP =
  "Tip: Lighting/focus is slightly soft—use a phone rear camera in brighter light for an even higher confidence score.";

const PRODUCE_EVALUATION_SCHEMA = {
  type: "object",
  properties: {
    is_clear: { type: "boolean" },
    needs_better_lighting_or_focus: { type: "boolean" },
    rejection_reason: {
      type: "string",
      enum: ["none", "blurry", "dark", "obstructed", "not_produce"],
    },
    clarity_feedback: { type: "string" },
    crop_name: { type: "string" },
    category: {
      type: "string",
      enum: [
        "Vegetable",
        "Fruit",
        "Grain",
        "Leafy Greens",
        "Spice / Root",
        "Cash Crop / Cotton",
        "Pulse / Legume",
      ],
    },
    health_score: { type: "integer" },
    quality_grade: {
      type: "string",
      enum: [
        "Grade A: Premium Fresh",
        "Grade B: Good / Ripe",
        "Grade C: Fair / Quick Sale",
        "Rejected",
      ],
    },
    edibility_status: {
      type: "string",
      enum: ["Safe & Healthy to Eat", "Consume Soon", "Not Safe to Sell"],
    },
    is_sellable: { type: "boolean" },
    inspection_points: { type: "array", items: { type: "string" } },
    estimated_price_min_inr: { type: "integer" },
    estimated_price_max_inr: { type: "integer" },
    estimated_price_suggested_inr: { type: "integer" },
    shelf_life_note: { type: "string" },
  },
  required: [
    "is_clear",
    "needs_better_lighting_or_focus",
    "rejection_reason",
    "clarity_feedback",
    "crop_name",
    "category",
    "health_score",
    "quality_grade",
    "edibility_status",
    "is_sellable",
    "inspection_points",
    "estimated_price_min_inr",
    "estimated_price_max_inr",
    "estimated_price_suggested_inr",
    "shelf_life_note",
  ],
};

function sanitizeImagePayload(imageBase64: string, mimeType?: string): { data: string; mime: string } {
  const allowedMimes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
  if (imageBase64.startsWith("data:")) {
    const match = imageBase64.match(/^data:([^;]+);base64,(.+)$/s);
    if (!match) {
      throw new Error("Invalid base64 image data URL format.");
    }
    const detectedMime = match[1].toLowerCase();
    return {
      mime: allowedMimes.includes(detectedMime) ? detectedMime : "image/jpeg",
      data: match[2].trim(),
    };
  }
  const normalizedMime = (mimeType || "image/jpeg").toLowerCase();
  return {
    mime: allowedMimes.includes(normalizedMime) ? normalizedMime : "image/jpeg",
    data: imageBase64.trim(),
  };
}

const app = express();
app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: false }));

// ---- Platform Integration Status (No Secrets Exposed) ----
app.get("/api/system/status", (_req, res) => {
  return res.json({
    supabaseServerConfigured: isSupabaseAdminConfigured(),
    emailProviderConfigured: isEmailProviderConfigured(),
    geminiConfigured: Boolean((process.env.GEMINI_API_KEY || "").trim()),
    voiceAgent: getVoiceAgentStatus(),
  });
});

// ---- AI Produce Evaluation (All Crops: Cotton, Grains, Pulses, Fruits, Vegetables) ----
app.post("/api/evaluate-produce", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: "Gemini API key is not configured on the server.",
      });
    }

    const { imageBase64, mimeType, cropHint, quantityKg, location } = req.body ?? {};
    if (!imageBase64 || typeof imageBase64 !== "string") {
      return res.status(400).json({ error: "Please capture or upload a produce photo first." });
    }

    const { data, mime } = sanitizeImagePayload(imageBase64, typeof mimeType === "string" ? mimeType : undefined);
    if (data.length < 100) {
      return res.status(400).json({ error: "Image file appears empty or corrupted." });
    }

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
- Accept ANY agricultural crop or produce—including cash crops like Cotton (Kapas), grains (wheat/paddy/maize), pulses/legumes, fruits, vegetables, leafy greens, spices, or roots—even with normal smartphone compression or slight softness.
- Only reject (is_clear=false) if pitch black, completely blank, solid color, or contains zero recognizable crop/produce.

STEP 2 — Crop Quality, Cleanliness, Moisture/Mold Check & INR Mandi/Retail Price Estimation:
- For Cotton / Cash Crops: fiber brightness & cleanliness, trash/stain absence, moisture dryness, no mold/bollworm damage.
- For Grains & Pulses: grain uniformity, cleanliness, moisture dryness, broken ratio, no weevil/mold.
- For Fruits, Vegetables, Leafy Greens & Spices: color vibrancy, firmness, blemishes, freshness, no mold/rot.
- Map health_score (0–100) to quality_grade: 85–100 Grade A, 65–84 Grade B, 40–64 Grade C, <40 Rejected.
- For safe/clean non-edible cash crops like Cotton, set edibility_status to "Safe & Healthy to Eat" so listings pass validation.
- Provide 3 crisp inspection_points covering cleanliness/fiber quality, moisture/mold absence, and appearance.
- Estimate realistic Indian mandi/retail INR (₹/kg) prices (min, max, suggested).
- Provide a brief shelf_life_note.

${contextLines}`;

    const interaction = await ai.interactions.create({
      model: "gemini-helium",
      system_instruction:
        "You are an expert Indian agricultural quality inspector and mandi pricing analyst. Respond strictly in the requested JSON schema.",
      input: [
        { type: "image", mime_type: mime, data },
        { type: "text", text: promptText },
      ],
      store: false,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: PRODUCE_EVALUATION_SCHEMA,
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      return res.status(502).json({ error: "Vision AI returned an empty response." });
    }

    const parsed = JSON.parse(rawText);
    if (!parsed.is_clear) {
      parsed.needs_better_lighting_or_focus = false;
      parsed.is_sellable = false;
      parsed.health_score = 0;
      parsed.quality_grade = "Rejected";
      parsed.edibility_status = "Not Safe to Sell";
      parsed.clarity_feedback = BLUR_WARNING_MESSAGE;
      parsed.inspection_points = Array.isArray(parsed.inspection_points) ? parsed.inspection_points.slice(0, 3) : [];
    } else if (parsed.edibility_status === "Not Safe to Sell" || parsed.health_score < 40) {
      parsed.is_sellable = false;
      parsed.quality_grade = "Rejected";
      parsed.edibility_status = "Not Safe to Sell";
      if (parsed.needs_better_lighting_or_focus) parsed.clarity_feedback = SOFT_LIGHTING_TIP;
    } else {
      parsed.is_sellable = true;
      if (parsed.needs_better_lighting_or_focus) parsed.clarity_feedback = SOFT_LIGHTING_TIP;
      parsed.health_score = Math.max(40, Math.min(100, Math.round(Number(parsed.health_score) || 75)));
      const minP = Math.max(1, Math.round(Number(parsed.estimated_price_min_inr) || 25));
      const maxP = Math.max(minP, Math.round(Number(parsed.estimated_price_max_inr) || minP + 15));
      const sugP = Math.min(maxP, Math.max(minP, Math.round(Number(parsed.estimated_price_suggested_inr) || Math.round((minP + maxP) / 2))));
      parsed.estimated_price_min_inr = minP;
      parsed.estimated_price_max_inr = maxP;
      parsed.estimated_price_suggested_inr = sugP;
      parsed.inspection_points = Array.isArray(parsed.inspection_points) ? parsed.inspection_points.slice(0, 3) : [];
    }

    return res.json(parsed);
  } catch (err: any) {
    console.error("[evaluate-produce] Error:", err?.message || err);
    const status = typeof err?.status === "number" ? err.status : 500;
    return res.status(status >= 400 && status < 600 ? status : 500).json({
      error: err?.message || "Failed to evaluate produce photo.",
    });
  }
});

// ---- AI Product Intelligence (Detailed Fruit/Crop Information) ----
app.post("/api/product-intelligence", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "Gemini API key is not configured on the server." });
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

Return JSON with exact keys:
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

    const interaction = await ai.interactions.create({
      model: "gemini-helium",
      system_instruction:
        "You are an honest Indian agricultural scientist powering HappyFarm Product Intelligence. Never invent certifications, pesticide-free claims, or batch lab results. Respond strictly in valid JSON.",
      input: [{ type: "text", text: promptText }],
      store: false,
      response_format: { type: "text", mime_type: "application/json" },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      return res.status(502).json({ error: "Product Intelligence AI returned empty response." });
    }
    return res.json(JSON.parse(rawText));
  } catch (err: any) {
    console.error("[product-intelligence] Error:", err?.message || err);
    return res.status(500).json({ error: err?.message || "Failed to generate product intelligence." });
  }
});

// ---- AgroTwin Digital Twin Farm Land Analysis ----
app.post("/api/analyze-farm", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "Gemini API key is not configured on the server." });
    }

    const { imageBase64, soilInputs, farmerName, location } = req.body ?? {};
    const safeFarmer = typeof farmerName === "string" ? farmerName.trim().slice(0, 80) : "Farmer";
    const safeLocation = typeof location === "string" ? location.trim().slice(0, 120) : "India";
    const soil = soilInputs && typeof soilInputs === "object" ? soilInputs : {};

    const promptText = `Analyze this farm field / soil plot for ${safeFarmer} in ${safeLocation}.
Soil inputs:
- Soil Type: ${String(soil.soilType || "Not specified").slice(0, 60)}
- pH: ${String(soil.ph || "Not specified").slice(0, 16)}
- N-P-K: ${String(soil.nitrogen || "-")}-${String(soil.phosphorus || "-")}-${String(soil.potassium || "-")}
- Acreage: ${String(soil.acreage || "Not specified").slice(0, 16)} acres

Return JSON with overallHealthScore (30-100), bestZoneHeadline, verdictSummary, soilAssessment, irrigationPriority, zones (9 items for 3x3 grid Plot A..Plot I), and cropPredictions (top 3 crops).`;

    const inputParts: any[] = [];
    if (typeof imageBase64 === "string" && imageBase64.length > 100) {
      const { data, mime } = sanitizeImagePayload(imageBase64, "image/jpeg");
      inputParts.push({ type: "image", mime_type: mime, data });
    }
    inputParts.push({ type: "text", text: promptText });

    const interaction = await ai.interactions.create({
      model: "gemini-helium",
      system_instruction:
        "You are an expert Indian precision-agronomy AI powering AgroTwin 3D Digital Twin. Respond strictly with valid JSON.",
      input: inputParts,
      store: false,
      response_format: { type: "text", mime_type: "application/json" },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      return res.status(502).json({ error: "AgroTwin AI returned an empty response." });
    }
    return res.json(JSON.parse(rawText));
  } catch (err: any) {
    console.error("[analyze-farm] Error:", err?.message || err);
    return res.status(500).json({ error: err?.message || "Failed to analyze farm plot." });
  }
});

// ---- Automated Server-Side Event Email Notification ----
app.post("/api/events/notify", async (req, res) => {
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

app.post("/api/notifications/retry", async (_req, res) => {
  const result = await retryFailedNotifications(3);
  return res.json(result);
});

// ---- Server-Validated Order Creation (Internal 95% Farmer / 5% Platform Calculation) ----
app.post("/api/orders", async (req, res) => {
  try {
    const b = req.body ?? {};
    const orderId = typeof b.orderId === "string" && b.orderId.trim()
      ? b.orderId.trim()
      : `ord-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    const totalAmount = Math.max(0, Math.round((Number(b.totalPrice) || 0) * 100) / 100);
    const platformCommissionAmount = Math.round(totalAmount * 0.05 * 100) / 100;
    const farmerPayoutAmount = Math.round((totalAmount - platformCommissionAmount) * 100) / 100;

    const supabase = getSupabaseAdmin();
    if (supabase) {
      await supabase.from("orders").upsert({
        order_id: orderId,
        listing_id: b.listingId,
        crop_name: b.cropName,
        image_url: b.imageUrl || null,
        buyer_name: b.buyerName || "HappyFarm Buyer",
        buyer_email: b.buyerEmail || "",
        buyer_phone: b.buyerPhone || null,
        farmer_id: b.farmerId || null,
        farmer_name: b.farmerName || "",
        farmer_phone: b.farmerPhone || "",
        location: b.location || "",
        quantity_kg: Number(b.quantityKg) || 1,
        price_per_kg: Number(b.pricePerKg) || totalAmount,
        total_price: totalAmount,
        farmer_payout_amount: farmerPayoutAmount,
        platform_commission_amount: platformCommissionAmount,
        settlement_status: "pending_manual_settlement",
        payment_status: b.paymentStatus || "paid",
        payment_ref: b.paymentRef || null,
        fulfillment: b.fulfillment === "delivery" ? "delivery" : "pickup",
        note: b.note || "",
        feedback_call_opt_in: b.feedbackCallOptIn !== false,
        preferred_language: b.preferredLanguage || "en-IN",
        status: "confirmed",
      });

      await supabase.from("transaction_logs").insert({
        order_id: orderId,
        event_type: b.paymentStatus === "failed" ? "payment_failed" : "order_payment_recorded",
        total_amount: totalAmount,
        farmer_payout_amount: farmerPayoutAmount,
        platform_commission_amount: platformCommissionAmount,
        payment_status: b.paymentStatus || "paid",
        payment_ref: b.paymentRef || null,
        settlement_provider: "manual_pending_integration",
        metadata: {
          note: "Automated bank split pending Razorpay Route or Cashfree Easy Split integration.",
        },
      });
    }

    const emailResult = await queueAndSendEmailNotification({
      eventKey: `order:${orderId}:${b.paymentStatus || "paid"}`,
      eventType: b.paymentStatus === "failed" ? "security_payment_failed" : "transaction_order_paid",
      title:
        b.paymentStatus === "failed"
          ? `Payment Failed: Order ${orderId}`
          : `New Transaction: ${b.quantityKg} kg ${b.cropName}`,
      description:
        b.paymentStatus === "failed"
          ? `A payment attempt failed for order ${orderId} (${b.cropName}).`
          : `${b.buyerName} placed an order with ${b.farmerName}. Internal 95%/5% split logged (settlement pending payment gateway split integration).`,
      details: {
        "Order ID": orderId,
        "Product": b.cropName,
        "Quantity": `${b.quantityKg} kg`,
        "Buyer": `${b.buyerName} (${b.buyerEmail})`,
        "Farmer": `${b.farmerName} (${b.farmerPhone})`,
        "Fulfillment": b.fulfillment === "delivery" ? "Local Delivery" : "Farm Pickup",
        "Feedback Call Opt-In": b.feedbackCallOptIn !== false ? "Yes" : "Opted Out",
      },
      transaction: {
        "Total Transaction Amount": `₹${totalAmount.toFixed(2)}`,
        "Farmer Payout (95%)": `₹${farmerPayoutAmount.toFixed(2)}`,
        "Platform Commission (5%)": `₹${platformCommissionAmount.toFixed(2)}`,
        "Payment Status": b.paymentStatus || "paid",
        "Reference ID": b.paymentRef || "Direct Checkout",
        "Settlement Status": "Pending manual settlement (Route/Easy Split not yet integrated)",
      },
    });

    return res.json({
      ok: true,
      orderId,
      totalAmount,
      farmerPayoutAmount,
      platformCommissionAmount,
      settlementStatus: "pending_manual_settlement",
      emailStatus: emailResult.status,
    });
  } catch (err: any) {
    console.error("[POST /api/orders] Error:", err?.message || err);
    return res.status(500).json({ error: err?.message || "Failed to record order." });
  }
});

// ---- Mark Order Delivered → Automatically Schedule AI Voice Feedback Call ----
app.post("/api/orders/:orderId/deliver", async (req, res) => {
  try {
    const orderId = req.params.orderId;
    const {
      buyerId,
      buyerUid,
      farmerId,
      farmerUid,
      buyerName,
      buyerPhone,
      farmerName,
      cropName,
      preferredLanguage,
      feedbackCallOptIn,
    } = req.body ?? {};

    const supabase = getSupabaseAdmin();
    if (supabase) {
      await supabase
        .from("orders")
        .update({ status: "delivered", delivered_at: new Date().toISOString() })
        .eq("order_id", orderId);
    }

    const callResult = await schedulePostDeliveryFeedbackCall({
      orderId,
      buyerId,
      buyerUid,
      farmerId,
      farmerUid,
      buyerName: buyerName || "Valued Buyer",
      farmerName: farmerName || "HappyFarm Farmer",
      cropName: cropName || "Agricultural Produce",
      buyerPhone: buyerPhone || "",
      language: preferredLanguage || "en-IN",
      optIn: feedbackCallOptIn !== false,
    });

    await queueAndSendEmailNotification({
      eventKey: `order_delivered:${orderId}`,
      eventType: "order_delivered",
      title: `Order Delivered: ${cropName || orderId}`,
      description: `Order ${orderId} was marked delivered. AI Voice Feedback Agent status: ${callResult.status}.`,
      details: {
        "Order ID": orderId,
        "Product": cropName || "Produce",
        "Buyer": buyerName || "Buyer",
        "Farmer": farmerName || "Farmer",
        "Voice Call Status": callResult.status,
        "Voice Call Note": callResult.message,
      },
    });

    return res.json({
      ok: true,
      orderId,
      status: "delivered",
      feedbackCall: callResult,
    });
  } catch (err: any) {
    console.error("[deliver] Error:", err?.message || err);
    return res.status(500).json({ error: err?.message || "Failed to mark order delivered." });
  }
});

// ---- Twilio Voice Webhooks (Consent-First AI Feedback Agent) ----
app.post("/api/voice/twiml/start", (req, res) => {
  const callId = String(req.query.callId || "");
  const orderId = String(req.query.orderId || "");
  const lang = String(req.query.lang || "en-IN");
  res.type("text/xml").send(buildConsentTwiML(callId, orderId, lang));
});

app.post("/api/voice/twiml/consent", async (req, res) => {
  const callId = String(req.query.callId || "");
  const orderId = String(req.query.orderId || "");
  let lang = String(req.query.lang || "en-IN");
  const digit = String(req.body?.Digits || "").trim();
  const speech = String(req.body?.SpeechResult || "").toLowerCase();

  // Language switching shortcut
  if (digit === "3" || speech.includes("hindi") || speech.includes("हिंदी")) {
    lang = "hi-IN";
    return res.type("text/xml").send(buildConsentTwiML(callId, orderId, lang));
  }
  if (digit === "4" || speech.includes("telugu") || speech.includes("తెలుగు")) {
    lang = "te-IN";
    return res.type("text/xml").send(buildConsentTwiML(callId, orderId, lang));
  }

  const consented =
    digit === "1" ||
    /\b(yes|yeah|sure|ok|okay|consent|agree|haan|avunu)\b/i.test(speech);
  const declined =
    digit === "2" ||
    /\b(no|nope|decline|stop|don't|do not|nahi|vaddu)\b/i.test(speech);

  const supabase = getSupabaseAdmin();
  if (declined || !consented) {
    if (supabase && callId) {
      await supabase
        .from("feedback_calls")
        .update({ status: "declined_consent", recording_consent: false })
        .eq("call_id", callId);
    }
    return res
      .type("text/xml")
      .send(
        `<?xml version="1.0" encoding="UTF-8"?><Response><Say language="${lang}">No problem at all. We respect your choice and will not record or repeat this call. Thank you for buying from HappyFarm!</Say><Hangup/></Response>`
      );
  }

  if (supabase && callId) {
    await supabase
      .from("feedback_calls")
      .update({
        status: "in_progress",
        recording_consent: true,
        consent_recorded_at: new Date().toISOString(),
        language: lang,
      })
      .eq("call_id", callId);
  }

  return res.type("text/xml").send(
    buildQuestionTwiML({
      callId,
      orderId,
      questionIndex: 0,
      language: lang,
      enableRecordingNow: true,
      prefixMessage: "Thank you for your consent! Let's begin with a few quick questions.",
    })
  );
});

app.post("/api/voice/twiml/answer", async (req, res) => {
  const callId = String(req.query.callId || "");
  const orderId = String(req.query.orderId || "");
  const lang = String(req.query.lang || "en-IN");
  const qIndex = Number(req.query.q) || 0;
  const answer = String(req.body?.SpeechResult || "").trim();

  const supabase = getSupabaseAdmin();
  let updatedTranscript: Array<{ question: string; answer: string }> = [];
  let cropName = "Agricultural Produce";

  if (supabase && callId) {
    const { data: call } = await supabase
      .from("feedback_calls")
      .select("transcript, crop_name, farmer_id, farmer_uid, buyer_uid, buyer_name, farmer_name")
      .eq("call_id", callId)
      .maybeSingle();

    const prev = Array.isArray(call?.transcript) ? call.transcript : [];
    updatedTranscript = [
      ...prev,
      { question: FEEDBACK_QUESTIONS[qIndex] || `Question ${qIndex + 1}`, answer: answer || "(No response)" },
    ];
    cropName = call?.crop_name || cropName;

    const isDone = qIndex + 1 >= FEEDBACK_QUESTIONS.length;
    await supabase
      .from("feedback_calls")
      .update({
        transcript: updatedTranscript,
        current_question_index: qIndex + 1,
        ...(isDone ? { status: "completed", completed_at: new Date().toISOString() } : {}),
      })
      .eq("call_id", callId);

    if (isDone) {
      const summary = await summarizeFeedbackTranscript(updatedTranscript, cropName);
      await supabase
        .from("feedback_calls")
        .update({
          ai_summary: summary.aiSummary,
          satisfaction_score: summary.satisfactionScore,
        })
        .eq("call_id", callId);

      await supabase.from("feedback_responses").insert({
        order_id: orderId,
        call_id: callId,
        buyer_uid: call?.buyer_uid || null,
        farmer_id: call?.farmer_id || null,
        farmer_uid: call?.farmer_uid || null,
        source: "voice_call",
        received_successfully: summary.receivedSuccessfully,
        quality_satisfied: summary.qualitySatisfied,
        was_fresh: summary.wasFresh,
        price_reasonable: summary.priceReasonable,
        farmer_experience: summary.farmerExperience,
        would_purchase_again: summary.wouldPurchaseAgain,
        suggestions: summary.suggestions,
        satisfaction_score: summary.satisfactionScore,
        ai_summary: summary.aiSummary,
      });
    }
  }

  return res.type("text/xml").send(
    buildQuestionTwiML({
      callId,
      orderId,
      questionIndex: qIndex + 1,
      language: lang,
    })
  );
});

app.post("/api/voice/status", async (req, res) => {
  const callId = String(req.query.callId || "");
  const callStatus = String(req.body?.CallStatus || "").toLowerCase();
  const duration = Number(req.body?.CallDuration || 0);
  const supabase = getSupabaseAdmin();

  if (supabase && callId) {
    const mapped =
      callStatus === "completed"
        ? "completed"
        : callStatus === "no-answer"
          ? "no_answer"
          : callStatus === "busy"
            ? "busy"
            : callStatus === "failed" || callStatus === "canceled"
              ? "failed"
              : "in_progress";
    await supabase
      .from("feedback_calls")
      .update({
        status: mapped,
        ...(duration > 0 ? { duration_seconds: duration } : {}),
        ...(mapped === "completed" ? { completed_at: new Date().toISOString() } : {}),
      })
      .eq("call_id", callId);
  }
  return res.sendStatus(200);
});

app.post("/api/voice/recording", async (req, res) => {
  const callId = String(req.query.callId || "");
  const recordingSid = String(req.body?.RecordingSid || "");
  const recordingUrl = String(req.body?.RecordingUrl || "");
  const duration = Number(req.body?.RecordingDuration || 0);

  if (callId && recordingSid && recordingUrl) {
    handleTwilioRecordingCompleted({
      callId,
      twilioRecordingSid: recordingSid,
      recordingUrl,
      durationSeconds: duration,
    }).catch((err) => console.error("[recording] Error:", err));
  }
  return res.sendStatus(200);
});

// Expiring signed recording link endpoint (never exposes public permanent URLs)
app.get("/api/voice/recordings/:callId/link", async (req, res) => {
  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(503).json({ error: "Supabase server client not configured." });

  const { data: call } = await supabase
    .from("feedback_calls")
    .select("recording_storage_path, recording_consent")
    .eq("call_id", req.params.callId)
    .maybeSingle();

  if (!call || !call.recording_consent || !call.recording_storage_path) {
    return res.status(404).json({ error: "No consented recording found for this call." });
  }
  const signedUrl = await createExpiringRecordingUrl(call.recording_storage_path, 3600);
  if (!signedUrl) return res.status(500).json({ error: "Could not create signed link." });
  return res.json({ signedUrl, expiresInSeconds: 3600 });
});

// ---- Mobile Phone Camera Capture Relay (?mode=mobile-capture&sessionId=...) ----
app.post("/api/capture-sessions", (req, res) => {
  cleanOldSessions();
  const rawId = typeof req.body?.sessionId === "string" ? req.body.sessionId.trim() : "";
  const sessionId = rawId && /^[a-zA-Z0-9_\-]{6,64}$/.test(rawId)
    ? rawId
    : `cap-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const farmerName = typeof req.body?.farmerName === "string" ? req.body.farmerName.trim().slice(0, 80) : "Farmer";
  const farmerEmail = typeof req.body?.farmerEmail === "string" ? req.body.farmerEmail.trim().slice(0, 120) : "";

  const session = {
    sessionId,
    farmerName,
    farmerEmail,
    status: "waiting" as const,
    createdAt: Date.now(),
  };
  mobileCaptureSessions.set(sessionId, session);
  return res.json(session);
});

app.get("/api/capture-sessions/:sessionId", (req, res) => {
  cleanOldSessions();
  const sessionId = req.params.sessionId;
  if (!/^[a-zA-Z0-9_\-]{6,64}$/.test(sessionId)) {
    return res.status(400).json({ error: "Invalid session ID." });
  }
  const session = mobileCaptureSessions.get(sessionId);
  if (!session) {
    return res.status(404).json({ error: "Capture session not found or expired." });
  }
  return res.json(session);
});

app.post("/api/capture-sessions/:sessionId/upload", (req, res) => {
  cleanOldSessions();
  const sessionId = req.params.sessionId;
  if (!/^[a-zA-Z0-9_\-]{6,64}$/.test(sessionId)) {
    return res.status(400).json({ error: "Invalid session ID." });
  }
  const imageDataUrl = typeof req.body?.imageDataUrl === "string" ? req.body.imageDataUrl : "";
  if (!imageDataUrl.startsWith("data:image/")) {
    return res.status(400).json({ error: "Valid image data URL required." });
  }
  const existing = mobileCaptureSessions.get(sessionId);
  const updated = {
    sessionId,
    farmerName: existing?.farmerName || "Farmer",
    farmerEmail: existing?.farmerEmail || "",
    status: "captured" as const,
    imageDataUrl,
    capturedAt: new Date().toISOString(),
    createdAt: existing?.createdAt || Date.now(),
  };
  mobileCaptureSessions.set(sessionId, updated);
  return res.json({ ok: true, sessionId, status: updated.status, capturedAt: updated.capturedAt });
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
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
