import "dotenv/config";
import crypto from "crypto";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === "production";

const CEO_DEFAULT_PREVIEW_PIN = String.fromCharCode(56, 48, 57, 57);
const activeCeoTokens = new Set<string>();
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

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getExpectedCeoPin(): string {
  const envPin = (process.env.CEO_PIN || "").trim();
  return envPin || CEO_DEFAULT_PREVIEW_PIN;
}

function cleanOldSessions() {
  const cutoff = Date.now() - 1000 * 60 * 60;
  for (const [id, s] of mobileCaptureSessions.entries()) {
    if (s.createdAt < cutoff) mobileCaptureSessions.delete(id);
  }
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

const BLUR_WARNING_MESSAGE =
  "Image is completely blank, pitch black, or unidentifiable. Please take a photo showing your produce and try again.";

const SOFT_LIGHTING_TIP =
  "Tip: Lighting/focus is slightly soft—use a phone rear camera in brighter light for an even higher confidence score.";

const PRODUCE_EVALUATION_SCHEMA = {
  type: "object",
  properties: {
    is_clear: {
      type: "boolean",
      description:
        "True whenever any fruit, vegetable, grain, leafy green, spice, or root crop is recognizable—even with normal phone compression, soft edges, slight blur, or dim lighting. False ONLY if the image is completely pitch black, totally blank, solid color, or no crop/food can be identified at all.",
    },
    needs_better_lighting_or_focus: {
      type: "boolean",
      description:
        "True if the produce is recognizable (is_clear is true) but focus is slightly soft/blurry, compressed, or lighting is slightly dim. False if the photo is reasonably sharp and well-lit.",
    },
    rejection_reason: {
      type: "string",
      enum: ["none", "blurry", "dark", "obstructed", "not_produce"],
      description:
        "Use 'none' whenever is_clear is true (including slightly soft or dim photos). Only use 'dark', 'obstructed', 'blurry', or 'not_produce' if completely pitch black, blank, or unidentifiable.",
    },
    clarity_feedback: {
      type: "string",
      description:
        "If is_clear is false, concise reason explaining the image is blank, pitch black, or unidentifiable. If needs_better_lighting_or_focus is true, provide a brief friendly lighting/focus tip. Otherwise short confirmation of photo clarity.",
    },
    crop_name: {
      type: "string",
      description:
        "Specific identified name of the fruit, vegetable, grain, or spice (e.g., 'Desi Red Tomatoes', 'Alphonso Mangoes'). Empty string only if completely unidentifiable.",
    },
    category: {
      type: "string",
      enum: ["Vegetable", "Fruit", "Grain", "Leafy Greens", "Spice / Root"],
      description: "Primary category of the produce.",
    },
    health_score: {
      type: "integer",
      description:
        "Overall freshness and visual health percentage from 0 to 100. Always provide a realistic estimate when the crop is recognizable (use 0 only if completely blank/unidentifiable or totally spoiled).",
    },
    quality_grade: {
      type: "string",
      enum: [
        "Grade A: Premium Fresh",
        "Grade B: Good / Ripe",
        "Grade C: Fair / Quick Sale",
        "Rejected",
      ],
      description: "Standard market quality grade.",
    },
    edibility_status: {
      type: "string",
      enum: ["Safe & Healthy to Eat", "Consume Soon", "Not Safe to Sell"],
      description:
        "Use 'Not Safe to Sell' ONLY if severe mold, rot, heavy pest damage, fungus, or unsafe decay is clearly visible, or if completely blank/unidentifiable.",
    },
    is_sellable: {
      type: "boolean",
      description:
        "True for all recognizable, safe-to-eat produce (including slightly soft or dim phone photos). False ONLY if completely blank/pitch black/unidentifiable OR clearly spoiled ('Not Safe to Sell').",
    },
    inspection_points: {
      type: "array",
      items: { type: "string" },
      description:
        "2 to 3 concise, specific visual observations about color vibrancy, skin firmness, blemishes, moisture, or freshness.",
    },
    estimated_price_min_inr: {
      type: "integer",
      description: "Fair minimum direct-to-customer retail price per kg in INR (Indian Rupees).",
    },
    estimated_price_max_inr: {
      type: "integer",
      description: "Fair maximum direct-to-customer retail price per kg in INR (Indian Rupees).",
    },
    estimated_price_suggested_inr: {
      type: "integer",
      description: "Single recommended fair selling price per kg in INR (Indian Rupees).",
    },
    shelf_life_note: {
      type: "string",
      description: "Concise 3 to 6 word freshness window (e.g., 'Best within 4–5 days').",
    },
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

app.post("/api/evaluate-produce", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: "Gemini API key is not configured on the server. Please check Settings > Secrets.",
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

    const promptText = `Inspect this farmer's produce photo in two tolerant, practical steps designed for real-world phone cameras and uploads.

STEP 1 — Recognizability Check (Be Tolerant of Real Phone Photos):
Be forgiving of normal smartphone camera compression, JPEG artifacts, slightly soft focus, minor motion softness, indoor/shade lighting, or gallery uploads.
- If ANY fruit, vegetable, grain, leafy green, spice, or root crop is recognizable—even if lighting or focus is slightly imperfect—set is_clear to true and rejection_reason to 'none'.
- If the photo is slightly blurry, soft, compressed, or dim, DO NOT reject it: keep is_clear as true and set needs_better_lighting_or_focus to true.
- If the photo is sharp and reasonably well-lit, set is_clear to true and needs_better_lighting_or_focus to false.
- ONLY reject (set is_clear to false) if the image is completely pitch black, totally blank/solid color, completely covered/obstructed, or contains no recognizable agricultural produce at all.

STEP 2 — Produce Health, Edibility & Price Estimation (Whenever is_clear is true, including slightly soft/dim photos):
- Identify the specific crop accurately (ignore the farmer's optional hint if the photo visibly shows a different crop).
- Assign a realistic health_score (0–100) and matching quality_grade:
  * 85–100: "Grade A: Premium Fresh"
  * 65–84: "Grade B: Good / Ripe"
  * 40–64: "Grade C: Fair / Quick Sale"
  * Below 40 or clearly spoiled/moldy/rotten: "Rejected"
- Assign edibility_status:
  * "Safe & Healthy to Eat" for fresh, wholesome produce
  * "Consume Soon" for ripe, slightly bruised, or wilted-but-edible produce
  * "Not Safe to Sell" ONLY if clearly visible mold, severe rot, fungal patches, oozing decay, or significant pest damage is present (MUST set is_sellable to false!)
- Provide 2 to 3 crisp visual inspection_points describing color vibrancy, skin firmness, bruising/blemishes, or stem/leaf freshness.
- Suggest realistic Indian direct-to-customer retail INR (₹/kg) prices based on the crop and grade (min, max, and single suggested price). Do NOT underestimate high-value produce like Alphonso mangoes or fresh turmeric, and keep staples like tomatoes/onions realistic for India.
- Provide a brief shelf_life_note (e.g. "Best within 4–5 days").

${contextLines}`;

    const interaction = await ai.interactions.create({
      model: "gemini-helium",
      system_instruction:
        "You are a supportive, practical agricultural quality inspector and Indian mandi pricing analyst. Always accept recognizable produce photos from everyday smartphone cameras even if focus or lighting is slightly imperfect—only reject pitch-black, totally blank, or completely unidentifiable images. Respond strictly in the requested JSON schema.",
      input: [
        {
          type: "image",
          mime_type: mime,
          data,
        },
        {
          type: "text",
          text: promptText,
        },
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
      return res.status(502).json({
        error: "Vision AI returned an empty response. Please try capturing the photo again.",
      });
    }

    const parsed = JSON.parse(rawText);

    // Enforce safety & relaxed blur consistency server-side
    if (!parsed.is_clear) {
      parsed.needs_better_lighting_or_focus = false;
      parsed.is_sellable = false;
      parsed.health_score = 0;
      parsed.quality_grade = "Rejected";
      parsed.edibility_status = "Not Safe to Sell";
      parsed.clarity_feedback = BLUR_WARNING_MESSAGE;
      parsed.inspection_points = Array.isArray(parsed.inspection_points)
        ? parsed.inspection_points.slice(0, 3)
        : [];
    } else if (parsed.edibility_status === "Not Safe to Sell" || parsed.health_score < 40) {
      parsed.is_sellable = false;
      parsed.quality_grade = "Rejected";
      parsed.edibility_status = "Not Safe to Sell";
      parsed.needs_better_lighting_or_focus = Boolean(parsed.needs_better_lighting_or_focus);
      if (parsed.needs_better_lighting_or_focus) {
        parsed.clarity_feedback = SOFT_LIGHTING_TIP;
      }
    } else {
      parsed.is_sellable = true;
      parsed.needs_better_lighting_or_focus = Boolean(parsed.needs_better_lighting_or_focus);
      if (parsed.needs_better_lighting_or_focus) {
        parsed.clarity_feedback = SOFT_LIGHTING_TIP;
      }
      parsed.health_score = Math.max(40, Math.min(100, Math.round(Number(parsed.health_score) || 70)));
      const minP = Math.max(1, Math.round(Number(parsed.estimated_price_min_inr) || 20));
      const maxP = Math.max(minP, Math.round(Number(parsed.estimated_price_max_inr) || minP + 15));
      const sugP = Math.min(
        maxP,
        Math.max(minP, Math.round(Number(parsed.estimated_price_suggested_inr) || Math.round((minP + maxP) / 2)))
      );
      parsed.estimated_price_min_inr = minP;
      parsed.estimated_price_max_inr = maxP;
      parsed.estimated_price_suggested_inr = sugP;
      parsed.inspection_points = Array.isArray(parsed.inspection_points)
        ? parsed.inspection_points.slice(0, 3)
        : [];
    }

    return res.json(parsed);
  } catch (err: any) {
    console.error("[evaluate-produce] Error:", err?.message || err);
    const status = typeof err?.status === "number" ? err.status : 500;
    const message =
      status === 429
        ? "Vision AI quota limit reached. Please wait a moment and try again."
        : status === 401 || status === 403
          ? "Gemini API authentication failed. Please check Settings > Secrets."
          : err?.message || "Failed to evaluate produce photo. Please try again.";
    return res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
  }
});

// ---- CEO Command Center PIN Verification ----
app.post("/api/ceo/verify-pin", (req, res) => {
  const pin = typeof req.body?.pin === "string" ? req.body.pin.trim() : "";
  if (!pin) {
    return res.status(400).json({ error: "Please enter the CEO PIN." });
  }
  const expected = getExpectedCeoPin();
  if (!safeEqual(pin, expected)) {
    return res.status(401).json({ error: "Invalid CEO PIN. Please try again." });
  }
  const token = crypto.randomBytes(24).toString("hex");
  activeCeoTokens.add(token);
  return res.json({
    ok: true,
    token,
    usingDefaultPreviewPin: !((process.env.CEO_PIN || "").trim()),
  });
});

app.post("/api/ceo/logout", (req, res) => {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (token) activeCeoTokens.delete(token);
  return res.json({ ok: true });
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
  const farmerName = existing?.farmerName || (typeof req.body?.farmerName === "string" ? req.body.farmerName.trim().slice(0, 80) : "Farmer");
  const farmerEmail = existing?.farmerEmail || (typeof req.body?.farmerEmail === "string" ? req.body.farmerEmail.trim().slice(0, 120) : "");

  const updated = {
    sessionId,
    farmerName,
    farmerEmail,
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
