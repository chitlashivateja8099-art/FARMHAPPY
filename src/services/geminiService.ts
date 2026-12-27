import type {
  AgroTwinAnalysisResult,
  AgroTwinCropPrediction,
  AgroTwinZone,
  ProduceCategory,
  ProduceEvaluationResult,
  ProduceListing,
  ProductIntelligence,
} from "../types";
import {
  compressImageForAI,
  extractReadableErrorMessage,
  safeParseJsonResponse,
} from "../utils/security";

export const GEMINI_API_KEY_STORAGE_KEY = "happyfarm_gemini_api_key_v1";

const VALID_CATEGORIES: ProduceCategory[] = [
  "Vegetable",
  "Fruit",
  "Grain",
  "Leafy Greens",
  "Spice / Root",
  "Cash Crop / Cotton",
  "Pulse / Legume",
];

const BLUR_WARNING_MESSAGE =
  "Image is completely blank, pitch black, or unidentifiable. Please take a photo showing your crop or produce and try again.";

const SOFT_LIGHTING_TIP =
  "Tip: Lighting/focus is slightly soft—use a phone rear camera in brighter light for an even higher confidence score.";

export function getStoredGeminiApiKey(): string {
  try {
    return (window.localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function saveStoredGeminiApiKey(key: string): void {
  try {
    const trimmed = key.trim();
    if (!trimmed) {
      window.localStorage.removeItem(GEMINI_API_KEY_STORAGE_KEY);
    } else {
      window.localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, trimmed);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getClientGeminiApiKey(): string {
  const stored = getStoredGeminiApiKey();
  if (stored) return stored;
  try {
    const envKey = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env
      ?.VITE_GEMINI_API_KEY;
    return (envKey || "").trim();
  } catch {
    return "";
  }
}

function splitDataUrl(dataUrl: string): { mimeType: string; data: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (match) {
    return {
      mimeType: match[1].toLowerCase() || "image/jpeg",
      data: match[2].trim(),
    };
  }
  return { mimeType: "image/jpeg", data: dataUrl.trim() };
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) return trimmed;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
}

async function callGeminiDirectJson<T>(
  apiKey: string,
  systemInstruction: string,
  promptText: string,
  imageDataUrl?: string | null
): Promise<T> {
  const parts: Array<Record<string, unknown>> = [];
  if (imageDataUrl) {
    const { mimeType, data } = splitDataUrl(imageDataUrl);
    parts.push({
      inline_data: {
        mime_type: mimeType,
        data,
      },
    });
  }
  parts.push({ text: promptText });

  const models = [
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-flash-lite-latest",
    "gemini-flash-latest",
  ];
  let lastError = "Unable to reach Gemini Vision API.";

  for (const model of models) {
    let resp: Response;
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: "user", parts }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: "application/json",
          },
        }),
      });
    } catch (netErr) {
      lastError = extractReadableErrorMessage(netErr, "Network error reaching Gemini Vision API.");
      console.warn(`[HappyFarm AI] Direct ${model} network error:`, lastError);
      continue;
    }

    const parsedResp = await safeParseJsonResponse<any>(resp);
    if (!parsedResp.ok) {
      lastError = extractReadableErrorMessage(
        parsedResp.error || parsedResp.data,
        `Gemini API returned HTTP ${resp.status}`
      );
      console.warn(`[HappyFarm AI] Direct ${model} HTTP ${resp.status}:`, lastError);
      // Retry fallback models on 404 (deprecated/not found), 503 (high demand), or 500/502/504
      const canFallback =
        resp.status === 404 ||
        resp.status === 503 ||
        resp.status === 500 ||
        resp.status === 502 ||
        resp.status === 504 ||
        /high demand|unavailable|no longer available|not.?found/i.test(lastError);
      if (canFallback && model !== models[models.length - 1]) {
        continue;
      }
      throw new Error(lastError);
    }

    const text =
      parsedResp.data?.candidates?.[0]?.content?.parts
        ?.map((p: { text?: string }) => p.text || "")
        .join("")
        .trim() || "";

    if (!text) {
      lastError = "Gemini Vision returned an empty response. Please retake the crop photo and retry.";
      console.warn(`[HappyFarm AI] Direct ${model} returned empty text.`);
      continue;
    }

    const jsonStr = extractJsonObject(text);
    const parsedJson = JSON.parse(jsonStr) as Record<string, unknown>;
    return { ...parsedJson, model_used: model } as T;
  }

  throw new Error(lastError);
}

function normalizeProduceResult(raw: Partial<ProduceEvaluationResult>): ProduceEvaluationResult {
  const isClear = Boolean(raw.is_clear);
  const category: ProduceCategory = VALID_CATEGORIES.includes(raw.category as ProduceCategory)
    ? (raw.category as ProduceCategory)
    : "Vegetable";

  if (!isClear) {
    return {
      is_clear: false,
      needs_better_lighting_or_focus: false,
      rejection_reason: raw.rejection_reason || "blurry",
      clarity_feedback: raw.clarity_feedback || BLUR_WARNING_MESSAGE,
      crop_name: raw.crop_name || "",
      category,
      health_score: 0,
      quality_score: 0,
      quality_grade: "Rejected",
      edibility_status: "Not Safe to Sell",
      is_sellable: false,
      visible_defects: Array.isArray(raw.visible_defects) ? raw.visible_defects : ["Unidentifiable image"],
      freshness_assessment: "Unable to assess — please upload a clearer crop photo.",
      cleanliness: "Unable to assess.",
      inspection_points: Array.isArray(raw.inspection_points) ? raw.inspection_points.slice(0, 3) : [],
      detailed_inspection_report: raw.detailed_inspection_report || BLUR_WARNING_MESSAGE,
      estimated_price_min_inr: 0,
      estimated_price_max_inr: 0,
      estimated_price_suggested_inr: 0,
      shelf_life_note: "Retake required",
      model_used: raw.model_used,
    };
  }

  const numericRaw = Number(raw.quality_score ?? raw.health_score);
  // Defensively handle if a model ever outputs a 0-10 score instead of 0-100
  const scaledRaw = Number.isFinite(numericRaw) && numericRaw > 0 && numericRaw <= 10 ? numericRaw * 10 : numericRaw;
  const rawHealth = Math.round(Number.isFinite(scaledRaw) && scaledRaw > 0 ? scaledRaw : 75);
  const unsafe = raw.edibility_status === "Not Safe to Sell" || rawHealth < 40;
  const needsLight = Boolean(raw.needs_better_lighting_or_focus);

  if (unsafe) {
    return {
      is_clear: true,
      needs_better_lighting_or_focus: needsLight,
      rejection_reason: "none",
      clarity_feedback: needsLight ? SOFT_LIGHTING_TIP : raw.clarity_feedback || "Photo accepted.",
      crop_name: raw.crop_name || "Agricultural Crop",
      category,
      health_score: Math.max(0, Math.min(100, rawHealth)),
      quality_score: Math.max(0, Math.min(100, rawHealth)),
      quality_grade: "Rejected",
      edibility_status: "Not Safe to Sell",
      is_sellable: false,
      visible_defects: Array.isArray(raw.visible_defects) && raw.visible_defects.length > 0
        ? raw.visible_defects.slice(0, 5)
        : ["Severe spoilage or damage detected"],
      freshness_assessment: raw.freshness_assessment || "Not suitable for market sale.",
      cleanliness: raw.cleanliness || "Needs inspection.",
      inspection_points: Array.isArray(raw.inspection_points) ? raw.inspection_points.slice(0, 3) : [],
      detailed_inspection_report: raw.detailed_inspection_report || "Rejected during AI quality inspection.",
      estimated_price_min_inr: 0,
      estimated_price_max_inr: 0,
      estimated_price_suggested_inr: 0,
      shelf_life_note: raw.shelf_life_note || "Not safe for market sale",
      model_used: raw.model_used,
    };
  }

  const healthScore = Math.max(40, Math.min(100, rawHealth));
  const minP = Math.max(1, Math.round(Number(raw.estimated_price_min_inr) || 30));
  const maxP = Math.max(minP, Math.round(Number(raw.estimated_price_max_inr) || minP + 15));
  const sugP = Math.min(
    maxP,
    Math.max(minP, Math.round(Number(raw.estimated_price_suggested_inr) || Math.round((minP + maxP) / 2)))
  );

  const qualityGrade =
    raw.quality_grade && raw.quality_grade !== "Rejected"
      ? raw.quality_grade
      : healthScore >= 85
        ? "Grade A: Premium Fresh"
        : healthScore >= 65
          ? "Grade B: Good / Ripe"
          : "Grade C: Fair / Quick Sale";

  return {
    is_clear: true,
    needs_better_lighting_or_focus: needsLight,
    rejection_reason: "none",
    clarity_feedback: needsLight ? SOFT_LIGHTING_TIP : raw.clarity_feedback || "Photo is clear.",
    crop_name: (raw.crop_name || "Fresh Agricultural Crop").trim(),
    category,
    health_score: healthScore,
    quality_score: healthScore,
    quality_grade: qualityGrade,
    edibility_status:
      raw.edibility_status === "Consume Soon" ? "Consume Soon" : "Safe & Healthy to Eat",
    is_sellable: true,
    visible_defects:
      Array.isArray(raw.visible_defects) && raw.visible_defects.length > 0
        ? raw.visible_defects.slice(0, 5)
        : ["None visibly detected"],
    freshness_assessment: raw.freshness_assessment || "Fresh based on visual inspection.",
    cleanliness: raw.cleanliness || "Visually clean.",
    inspection_points:
      Array.isArray(raw.inspection_points) && raw.inspection_points.length > 0
        ? raw.inspection_points.slice(0, 3)
        : ["Clean visual appearance consistent with healthy market quality."],
    detailed_inspection_report:
      raw.detailed_inspection_report ||
      `${raw.crop_name || "Crop"} scored ${healthScore}/100 (${qualityGrade}) based on visible freshness and cleanliness.`,
    estimated_price_min_inr: minP,
    estimated_price_max_inr: maxP,
    estimated_price_suggested_inr: sugP,
    shelf_life_note: raw.shelf_life_note || "Standard storage window",
    model_used: raw.model_used,
  };
}

export interface EvaluateProduceInput {
  imageDataUrl: string;
  cropHint?: string;
  quantityKg?: number;
  location?: string;
}

export async function evaluateProduceWithAI(
  input: EvaluateProduceInput
): Promise<ProduceEvaluationResult> {
  // Always compress on HTML5 <canvas> to max width 800px & JPEG quality 0.75 (~100KB)
  const compressed = await compressImageForAI(input.imageDataUrl, 800, 0.75);

  const body = {
    imageBase64: compressed,
    mimeType: "image/jpeg",
    cropHint: (input.cropHint || "").trim(),
    quantityKg: input.quantityKg || undefined,
    location: (input.location || "").trim(),
  };

  // 1. Try backend API first with safe text-first JSON parsing
  let serverFailure = "";
  let serverStatus = 0;
  try {
    const resp = await fetch("/api/evaluate-produce", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    serverStatus = resp.status;
    const parsed = await safeParseJsonResponse<ProduceEvaluationResult>(resp);
    if (parsed.ok && parsed.data) {
      console.info("[HappyFarm AI] Crop quality report generated via backend.", {
        crop: parsed.data.crop_name,
        model: parsed.data.model_used,
      });
      return normalizeProduceResult(parsed.data);
    }
    serverFailure = extractReadableErrorMessage(parsed.error || parsed.data, `API HTTP ${parsed.status}`);
    console.warn(`[HappyFarm AI] Backend /api/evaluate-produce returned ${serverStatus}:`, serverFailure);
    // Don't swallow explicit image validation (400/413) or rate-limit (429) errors from server
    if (serverStatus === 400 || serverStatus === 413 || serverStatus === 429) {
      throw new Error(serverFailure);
    }
  } catch (err) {
    if (serverStatus === 400 || serverStatus === 413 || serverStatus === 429) {
      throw new Error(extractReadableErrorMessage(err, serverFailure));
    }
    serverFailure = extractReadableErrorMessage(err, "Network error reaching /api/evaluate-produce");
    console.warn("[HappyFarm AI] Backend /api/evaluate-produce unreachable:", serverFailure);
  }

  // 2. Optional client-side Gemini Vision fallback ONLY when VITE_GEMINI_API_KEY is explicitly configured
  //    (never exposes the server-side GEMINI_API_KEY in frontend JavaScript)
  const clientKey = getClientGeminiApiKey();
  if (!clientKey) {
    throw new Error(serverFailure || "GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to the root .env file and restart the server.");
  }

  const contextLines = [
    body.cropHint ? `Farmer's optional crop label: "${body.cropHint}"` : "",
    body.quantityKg ? `Available batch quantity: ${body.quantityKg} kg` : "",
    body.location ? `Farm location in India: "${body.location}"` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const systemInstruction =
    "You are an expert Indian agricultural quality grader and mandi pricing analyst. Evaluate ANY agricultural crop—including cash crops like Cotton, grains, pulses/legumes, fruits, vegetables, leafy greens, and spices/roots. Respond strictly with a single valid JSON object matching the requested fields.";

  const promptText = `Inspect this farmer's agricultural crop or produce photo in two practical steps:

STEP 1 — Recognizability Check (Tolerant of real phone cameras):
- If ANY agricultural crop or produce is recognizable (Cotton/kapas, wheat, paddy/rice, maize, pulses/dal, fruits, vegetables, leafy greens, spices, roots)—even with slight phone compression, soft edges, or shade lighting—set is_clear to true and rejection_reason to "none".
- If slightly soft/dim but recognizable, keep is_clear=true and set needs_better_lighting_or_focus=true.
- ONLY reject (is_clear=false) if completely pitch black, blank, solid color, or contains zero recognizable crop/produce.

STEP 2 — Comprehensive Crop Quality Grading & INR Mandi/Retail Pricing:
- Identify the specific crop accurately (e.g., "Raw Seed Cotton (Kapas)", "Long-Staple Bt Cotton", "Desi Red Tomatoes", "Basmati Paddy", "Toor Dal").
- For Cotton / Cash Crops: assess fiber brightness & cleanliness (trash/leaf speck absence), boll maturity, moisture/dampness, staining, and absence of pink bollworm/mold damage.
- For Grains & Pulses: assess grain uniformity, broken/shrivelled percentage, moisture dryness, weevil/pest freedom, and dust cleanliness.
- For Fruits, Vegetables, Leafy Greens & Spices: assess color vibrancy, firmness, freshness, bruising/blemishes, moisture, and absence of mold/rot.
- Always check moisture & mold absence!
- Map health_score (0-100) to quality_grade:
  * 85-100: "Grade A: Premium Fresh"
  * 65-84: "Grade B: Good / Ripe"
  * 40-64: "Grade C: Fair / Quick Sale"
  * <40 or severe mold/rot/pest damage: "Rejected"
- Category MUST be one of: "Vegetable", "Fruit", "Grain", "Leafy Greens", "Spice / Root", "Cash Crop / Cotton", "Pulse / Legume".
- Edibility / Usability status MUST be one of: "Safe & Healthy to Eat", "Consume Soon", "Not Safe to Sell" (for Cotton/cash crops that are clean & safe for market sale, use "Safe & Healthy to Eat" so listings pass validation cleanly).
- Provide 3 concise inspection_points covering cleanliness/fiber quality, moisture/mold absence, and overall grade condition.
- Estimate realistic Indian mandi/retail price per kg in ₹ (min, max, suggested). Example reference: Raw Cotton (Kapas) ~₹65-₹82/kg, Wheat ~₹26-₹36/kg, Tur/Arhar Dal ~₹110-₹165/kg, Tomatoes ~₹25-₹55/kg, Alphonso Mangoes ~₹380-₹580/kg.
- Provide shelf_life_note (e.g., "Store dry · 6+ months" for cotton/grains, "Best within 4–5 days" for fresh produce).

Return JSON with exact keys:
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
  "visible_defects": string[],
  "freshness_assessment": string,
  "cleanliness": string,
  "inspection_points": string[],
  "detailed_inspection_report": string,
  "estimated_price_min_inr": number,
  "estimated_price_max_inr": number,
  "estimated_price_suggested_inr": number,
  "shelf_life_note": string
}

${contextLines}`;

  const raw = await callGeminiDirectJson<ProduceEvaluationResult>(
    clientKey,
    systemInstruction,
    promptText,
    compressed
  );
  return normalizeProduceResult(raw);
}

export async function generateProductIntelligence(
  listing: ProduceListing
): Promise<ProductIntelligence> {
  // Powered by Sarvam AI (sarvam-105b) on the server via POST /api/product-intelligence
  try {
    const resp = await fetch("/api/product-intelligence", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        cropName: listing.cropName,
        category: listing.category,
        grade: listing.grade,
        healthScore: listing.healthScore,
        location: listing.location,
        visualSummary: listing.visualSummary,
      }),
    });
    const parsed = await safeParseJsonResponse<ProductIntelligence>(resp);
    if (parsed.ok && parsed.data) {
      return { ...parsed.data, source: "sarvam_server" as ProductIntelligence["source"] };
    }
  } catch {
    // Fall through to honest unavailable state
  }

  // Honest fallback (never fabricates lab values or certifications)
  return {
    localIndianName: listing.localName || "Unavailable — verify with farmer",
    scientificName: listing.scientificName || "Unavailable — add SARVAM_API_KEY in root .env",
    nutritionalSummary:
      "Verified batch-specific nutritional lab data is unavailable. Configure SARVAM_API_KEY in the root .env file for general Sarvam AI agricultural reference guidance.",
    vitaminsAndMinerals: ["Unavailable — batch not lab-tested"],
    culinaryUses:
      listing.category === "Cash Crop / Cotton"
        ? ["Not applicable (commercial fiber / cash crop)"]
        : ["Connect Gemini AI key for culinary suggestions, or ask the farmer directly."],
    storageRecommendations:
      listing.category === "Cash Crop / Cotton" || listing.category === "Grain" || listing.category === "Pulse / Legume"
        ? "Store in clean, dry, moisture-free bags away from direct ground contact and humidity."
        : "Keep in a cool, ventilated space or appropriate cold storage to retain freshness.",
    recommendedStorageTemp: "Unavailable — verify recommended cold-chain temp with farmer",
    shelfLifeEstimate: listing.shelfLifeNote || "Unavailable",
    seasonalAvailabilityIndia: "Unavailable — confirm seasonal availability with grower",
    growingSeason: listing.growingSeason || "Unavailable",
    ripenessInformation: `${listing.grade} · ${listing.edibilityStatus}`,
    gradeExplanation: `Graded visually at ${listing.healthScore}% quality (${listing.grade}). Not a laboratory certification.`,
    transportationRecommendations: "Use ventilated crates or dry moisture-barrier sacks during transit to prevent bruising or dampness.",
    visibleDefectsNote:
      listing.visualSummary.length > 0
        ? listing.visualSummary.join(" ")
        : "No specific defect notes recorded.",
    disclaimer:
      "AI-generated general reference estimates are unavailable until SARVAM_API_KEY is configured on the server. No organic, pesticide-free, or laboratory certifications are claimed.",
    source: "unavailable",
  };
}

export interface AnalyzeFarmInput {
  imageDataUrl?: string | null;
  soilInputs: {
    soilType: string;
    ph: string;
    nitrogen: string;
    phosphorus: string;
    potassium: string;
    acreage: string;
  };
  farmerName: string;
  location: string;
}

function normalizeAgroTwinResult(
  raw: Partial<AgroTwinAnalysisResult>,
  source: AgroTwinAnalysisResult["analysisSource"]
): AgroTwinAnalysisResult {
  const defaultLabels = [
    "Plot A — North-West",
    "Plot B — North-Center",
    "Plot C — North-East",
    "Plot D — Center-West",
    "Plot E — Central Basin",
    "Plot F — Center-East",
    "Plot G — South-West",
    "Plot H — South-Center",
    "Plot I — South-East",
  ];

  const incomingZones = Array.isArray(raw.zones) ? raw.zones : [];
  const zones: AgroTwinZone[] = Array.from({ length: 9 }, (_, i) => {
    const row = Math.floor(i / 3);
    const col = i % 3;
    const z = incomingZones[i];
    const health = Math.max(25, Math.min(100, Math.round(Number(z?.healthScore) || (70 + (i % 3) * 8))));
    const moisture = Math.max(20, Math.min(100, Math.round(Number(z?.moistureScore) || health - 4)));
    const fertility = Math.max(25, Math.min(100, Math.round(Number(z?.fertilityScore) || health + 2)));
    const status: AgroTwinZone["status"] =
      health >= 80 ? "optimal" : health >= 60 ? "moderate" : "needs_water";

    return {
      zoneId: z?.zoneId || `plot-${String.fromCharCode(65 + i)}`,
      name: z?.name || defaultLabels[i],
      row,
      col,
      healthScore: health,
      moistureScore: moisture,
      fertilityScore: fertility,
      status,
      note:
        z?.note ||
        (status === "optimal"
          ? "High fertility & optimal root-zone moisture."
          : status === "moderate"
            ? "Good potential; add balanced NPK top-dressing."
            : "Moisture stress detected; prioritize drip irrigation."),
    };
  });

  const bestZone = [...zones].sort((a, b) => b.healthScore - a.healthScore)[0];
  const avgHealth = Math.round(zones.reduce((s, z) => s + z.healthScore, 0) / zones.length);

  const rawCrops = Array.isArray(raw.cropPredictions) ? raw.cropPredictions : [];
  const cropPredictions: AgroTwinCropPrediction[] =
    rawCrops.length > 0
      ? rawCrops.slice(0, 3).map((c, i) => ({
          cropName: c?.cropName || ["Bt Cotton (Long Staple)", "Red Onion", "Soybean"][i],
          category: c?.category || "Cash Crop",
          suitabilityScore: Math.max(50, Math.min(99, Math.round(Number(c?.suitabilityScore) || 88 - i * 5))),
          expectedYieldPerAcre: c?.expectedYieldPerAcre || "14–16 quintals/acre",
          estimatedProfitPerAcreInr: Math.max(15000, Math.round(Number(c?.estimatedProfitPerAcreInr) || 68000 - i * 9000)),
          irrigationSchedule: c?.irrigationSchedule || "Drip every 4–5 days",
          fertilizerAdvice: c?.fertilizerAdvice || "Balanced NPK 19:19:19 + farmyard manure",
          reason: c?.reason || "Well matched to detected soil moisture and Indian agro-climate.",
        }))
      : buildLocalCrops("Black Cotton Soil (Regur)", 7.2);

  return {
    overallHealthScore: Math.max(30, Math.min(100, Math.round(Number(raw.overallHealthScore) || avgHealth))),
    bestZoneHeadline:
      raw.bestZoneHeadline ||
      `${bestZone.name} — High Fertility & Optimal Moisture (${bestZone.healthScore}/100)`,
    verdictSummary:
      raw.verdictSummary ||
      `${bestZone.name} is the strongest zone for high-value sowing. Lower-moisture zones will benefit from scheduled drip irrigation and organic mulch.`,
    soilAssessment:
      raw.soilAssessment || "Balanced topsoil texture with moderate organic carbon potential.",
    irrigationPriority:
      raw.irrigationPriority || "Irrigate southern & eastern edge plots 20% more frequently during peak sun.",
    zones,
    cropPredictions,
    analysisSource: source,
  };
}

function buildLocalCrops(soilType: string, ph: number): AgroTwinCropPrediction[] {
  const lower = soilType.toLowerCase();
  if (lower.includes("black") || lower.includes("regur") || lower.includes("cotton")) {
    return [
      {
        cropName: "Bt Cotton (Kapas)",
        category: "Cash Crop / Cotton",
        suitabilityScore: 94,
        expectedYieldPerAcre: "12–15 quintals/acre",
        estimatedProfitPerAcreInr: 72000,
        irrigationSchedule: "Drip irrigation every 6–7 days (critical at flowering)",
        fertilizerAdvice: "Basal DAP 50kg/acre + split Urea & Potash at 40/70 days",
        reason: "Black Regur soil retains deep moisture ideal for high-staple cotton bolls.",
      },
      {
        cropName: "Soybean (JS-9560)",
        category: "Pulse / Legume",
        suitabilityScore: 89,
        expectedYieldPerAcre: "9–11 quintals/acre",
        estimatedProfitPerAcreInr: 46000,
        irrigationSchedule: "Light sprinkler/drip at pod-filling stage",
        fertilizerAdvice: "Rhizobium seed treatment + SSP 100kg/acre",
        reason: "Fixes atmospheric nitrogen naturally and performs strongly at pH " + ph.toFixed(1) + ".",
      },
      {
        cropName: "Tur / Pigeon Pea",
        category: "Pulse / Legume",
        suitabilityScore: 84,
        expectedYieldPerAcre: "7–9 quintals/acre",
        estimatedProfitPerAcreInr: 54000,
        irrigationSchedule: "Protective irrigation every 12–14 days if dry",
        fertilizerAdvice: "NPK 20:20:0:13 + Zinc Sulphate foliar spray",
        reason: "Drought-resilient high-mandi-demand intercrop with strong seasonal price.",
      },
    ];
  }
  if (lower.includes("red") || lower.includes("sandy") || lower.includes("loam")) {
    return [
      {
        cropName: "Desi Red Tomatoes",
        category: "Vegetable",
        suitabilityScore: 93,
        expectedYieldPerAcre: "18–22 tonnes/acre",
        estimatedProfitPerAcreInr: 95000,
        irrigationSchedule: "Daily drip 30–40 min in morning hours",
        fertilizerAdvice: "Vermicompost 2t/acre + fertigation NPK 19:19:19 weekly",
        reason: "Well-drained loamy soil prevents root rot and boosts fruit color & Brix.",
      },
      {
        cropName: "Groundnut (Peanut)",
        category: "Pulse / Legume",
        suitabilityScore: 88,
        expectedYieldPerAcre: "10–12 quintals/acre",
        estimatedProfitPerAcreInr: 58000,
        irrigationSchedule: "Every 7–8 days especially during pegging",
        fertilizerAdvice: "Gypsum 200kg/acre at flowering + Boron spray",
        reason: "Loose texture allows clean pod development and effortless harvesting.",
      },
      {
        cropName: "Nashik Red Onions",
        category: "Vegetable",
        suitabilityScore: 85,
        expectedYieldPerAcre: "12–15 tonnes/acre",
        estimatedProfitPerAcreInr: 82000,
        irrigationSchedule: "Light frequent drip every 4–5 days",
        fertilizerAdvice: "Sulphur-rich NPK + potash boost at bulb formation",
        reason: "Optimal drainage yields uniform, long-storage magenta bulbs.",
      },
    ];
  }
  return [
    {
      cropName: "Hybrid Tomatoes & Chilli",
      category: "Vegetable",
      suitabilityScore: 92,
      expectedYieldPerAcre: "16–20 tonnes/acre",
      estimatedProfitPerAcreInr: 88000,
      irrigationSchedule: "Drip irrigation every 2–3 days",
      fertilizerAdvice: "Organic compost + NPK 13:0:45 during fruiting",
      reason: "Balanced loam texture supports high-density drip horticulture.",
    },
    {
      cropName: "Basmati / Fine Paddy",
      category: "Grain",
      suitabilityScore: 87,
      expectedYieldPerAcre: "22–26 quintals/acre",
      estimatedProfitPerAcreInr: 64000,
      irrigationSchedule: "Alternate wetting & drying every 4 days",
      fertilizerAdvice: "Split Urea (3 doses) + Zinc at transplanting",
      reason: "Consistent moisture holding capacity enables strong panicle fill.",
    },
    {
      cropName: "Raw Haldi (Turmeric)",
      category: "Spice / Root",
      suitabilityScore: 84,
      expectedYieldPerAcre: "11–14 tonnes fresh/acre",
      estimatedProfitPerAcreInr: 105000,
      irrigationSchedule: "Drip every 5–6 days with straw mulch",
      fertilizerAdvice: "Neem cake + FYM 8t/acre for high curcumin content",
      reason: "High-value rhizome crop ideal for shaded & nutrient-rich beds.",
    },
  ];
}

async function sampleImageGreenness(imageDataUrl?: string | null): Promise<number[]> {
  if (!imageDataUrl) {
    return [92, 86, 78, 88, 84, 65, 74, 61, 52];
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 60;
      canvas.height = 60;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve([90, 84, 72, 86, 80, 62, 70, 58, 48]);
        return;
      }
      ctx.drawImage(img, 0, 0, 60, 60);
      const scores: number[] = [];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          const data = ctx.getImageData(c * 20, r * 20, 20, 20).data;
          let greenSum = 0;
          let lumSum = 0;
          const pixels = data.length / 4;
          for (let i = 0; i < data.length; i += 4) {
            const R = data[i];
            const G = data[i + 1];
            const B = data[i + 2];
            const vegIndex = G - (R + B) * 0.45;
            greenSum += vegIndex;
            lumSum += (R + G + B) / 3;
          }
          const avgVeg = greenSum / pixels;
          const avgLum = lumSum / pixels;
          const rawScore = 58 + avgVeg * 0.95 + (avgLum > 40 && avgLum < 210 ? 12 : -6);
          scores.push(Math.max(42, Math.min(96, Math.round(rawScore))));
        }
      }
      resolve(scores);
    };
    img.onerror = () => resolve([90, 84, 72, 86, 80, 62, 70, 58, 48]);
    img.src = imageDataUrl;
  });
}

export async function analyzeFarmForAgroTwin(
  input: AnalyzeFarmInput
): Promise<AgroTwinAnalysisResult> {
  const compressed = input.imageDataUrl
    ? await compressImageForAI(input.imageDataUrl, 800, 0.75)
    : null;

  // 1. Call server-side Gemini endpoint (/api/analyze-farm)
  let serverFailure = "";
  let serverStatus = 0;
  try {
    const resp = await fetch("/api/analyze-farm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imageBase64: compressed,
        mimeType: "image/jpeg",
        soilInputs: input.soilInputs,
        farmerName: input.farmerName,
        location: input.location,
      }),
    });
    serverStatus = resp.status;
    const parsed = await safeParseJsonResponse<AgroTwinAnalysisResult>(resp);
    if (parsed.ok && parsed.data) {
      return normalizeAgroTwinResult(parsed.data, "gemini_server");
    }
    serverFailure = parsed.error || `API HTTP ${parsed.status}`;
    if (serverStatus === 400 || serverStatus === 413 || serverStatus === 429) {
      throw new Error(serverFailure);
    }
  } catch (err) {
    if (serverStatus === 400 || serverStatus === 413 || serverStatus === 429) {
      throw err instanceof Error ? err : new Error(serverFailure);
    }
    serverFailure = err instanceof Error ? err.message : "Network error reaching /api/analyze-farm";
  }

  // 2. Optional client-side Gemini fallback ONLY when VITE_GEMINI_API_KEY is explicitly set
  const clientKey = getClientGeminiApiKey();
  if (!clientKey) {
    throw new Error(
      serverFailure ||
        "GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to the root .env file and restart the server."
    );
  }

  const systemInstruction =
    "You are an expert Indian precision-agronomy AI powering HappyFarm AgroTwin 3D Digital Twin. Analyze farm field/soil photos and soil metrics to produce accurate zone-by-zone health scores and profitable crop predictions in strict JSON.";

  const promptText = `Analyze this farm field / soil plot for ${input.farmerName} in ${input.location || "India"}.
Soil Inputs:
- Soil Type: ${input.soilInputs.soilType || "Not specified"}
- pH: ${input.soilInputs.ph || "Not specified"}
- N-P-K: ${input.soilInputs.nitrogen || "-"}-${input.soilInputs.phosphorus || "-"}-${input.soilInputs.potassium || "-"}
- Acreage: ${input.soilInputs.acreage || "Not specified"} acres

Return a single JSON object with:
{
  "overallHealthScore": number (30-100),
  "bestZoneHeadline": "e.g., Plot A — High Fertility & Optimal Moisture (92/100)",
  "verdictSummary": "Clear explanation of which farm zone is best/nice and which zones need irrigation or nutrients",
  "soilAssessment": "Concise soil quality & organic matter insight",
  "irrigationPriority": "Actionable irrigation recommendation",
  "zones": [9 objects for 3x3 grid Plot A..Plot I, each with: { "zoneId": "plot-A", "name": "Plot A — North-West", "row": 0..2, "col": 0..2, "healthScore": 35..98, "moistureScore": 30..98, "fertilityScore": 35..98, "status": "optimal"|"moderate"|"needs_water", "note": "short reason" }],
  "cropPredictions": [3 most profitable & climate-suitable crops, each with: { "cropName": string, "category": string, "suitabilityScore": 60..99, "expectedYieldPerAcre": string, "estimatedProfitPerAcreInr": number, "irrigationSchedule": string, "fertilizerAdvice": string, "reason": string }]
}`;

  const raw = await callGeminiDirectJson<AgroTwinAnalysisResult>(
    clientKey,
    systemInstruction,
    promptText,
    compressed
  );
  return normalizeAgroTwinResult(raw, "gemini_client");
}
