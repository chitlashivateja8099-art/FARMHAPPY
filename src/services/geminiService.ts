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
import { getAccessToken } from "./supabaseClient";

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

async function getAuthJsonHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = await getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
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
      visible_defects:
        Array.isArray(raw.visible_defects) && raw.visible_defects.length > 0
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

/**
 * Evaluates crop photos strictly via the server-side Gemini endpoint (/api/evaluate-produce).
 * No Gemini API key is ever bundled or read in client-side JavaScript.
 */
export async function evaluateProduceWithAI(
  input: EvaluateProduceInput
): Promise<ProduceEvaluationResult> {
  const compressed = await compressImageForAI(input.imageDataUrl, 800, 0.75);
  const headers = await getAuthJsonHeaders();

  const resp = await fetch("/api/evaluate-produce", {
    method: "POST",
    headers,
    body: JSON.stringify({
      imageBase64: compressed,
      mimeType: "image/jpeg",
      cropHint: (input.cropHint || "").trim(),
      quantityKg: input.quantityKg || undefined,
      location: (input.location || "").trim(),
    }),
  });

  const parsed = await safeParseJsonResponse<ProduceEvaluationResult>(resp);
  if (!parsed.ok || !parsed.data) {
    throw new Error(
      extractReadableErrorMessage(
        parsed.error || parsed.data,
        "Crop quality inspection failed. Ensure GEMINI_API_KEY is configured on the server and try again."
      )
    );
  }

  return normalizeProduceResult(parsed.data);
}

export async function generateProductIntelligence(
  listing: ProduceListing
): Promise<ProductIntelligence> {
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

  return {
    localIndianName: listing.localName || "Unavailable — verify with farmer",
    scientificName: listing.scientificName || "Unavailable — configure SARVAM_API_KEY on server",
    nutritionalSummary:
      "Verified batch-specific nutritional lab data is unavailable. Configure SARVAM_API_KEY on the server for general Sarvam AI agricultural reference guidance.",
    vitaminsAndMinerals: ["Unavailable — batch not lab-tested"],
    culinaryUses:
      listing.category === "Cash Crop / Cotton"
        ? ["Not applicable (commercial fiber / cash crop)"]
        : ["Connect Sarvam AI on the server for culinary suggestions, or ask the farmer directly."],
    storageRecommendations:
      listing.category === "Cash Crop / Cotton" ||
      listing.category === "Grain" ||
      listing.category === "Pulse / Legume"
        ? "Store in clean, dry, moisture-free bags away from direct ground contact and humidity."
        : "Keep in a cool, ventilated space or appropriate cold storage to retain freshness.",
    recommendedStorageTemp: "Unavailable — verify recommended cold-chain temp with farmer",
    shelfLifeEstimate: listing.shelfLifeNote || "Unavailable",
    seasonalAvailabilityIndia: "Unavailable — confirm seasonal availability with grower",
    growingSeason: listing.growingSeason || "Unavailable",
    ripenessInformation: `${listing.grade} · ${listing.edibilityStatus}`,
    gradeExplanation: `Graded visually at ${listing.healthScore}% quality (${listing.grade}). Not a laboratory certification.`,
    transportationRecommendations:
      "Use ventilated crates or dry moisture-barrier sacks during transit to prevent bruising or dampness.",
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
    const health = Math.max(25, Math.min(100, Math.round(Number(z?.healthScore) || 70 + (i % 3) * 8)));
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
  const cropPredictions: AgroTwinCropPrediction[] = rawCrops.slice(0, 3).map((c, i) => ({
    cropName: c?.cropName || `Recommended Crop ${i + 1}`,
    category: c?.category || "Agricultural Crop",
    suitabilityScore: Math.max(50, Math.min(99, Math.round(Number(c?.suitabilityScore) || 85 - i * 5))),
    expectedYieldPerAcre: c?.expectedYieldPerAcre || "Verify locally with agronomist",
    estimatedProfitPerAcreInr: Math.max(0, Math.round(Number(c?.estimatedProfitPerAcreInr) || 0)),
    irrigationSchedule: c?.irrigationSchedule || "Scheduled drip irrigation",
    fertilizerAdvice: c?.fertilizerAdvice || "Balanced NPK based on soil test",
    reason: c?.reason || "Matched to soil and regional conditions.",
  }));

  return {
    overallHealthScore: Math.max(30, Math.min(100, Math.round(Number(raw.overallHealthScore) || avgHealth))),
    bestZoneHeadline:
      raw.bestZoneHeadline ||
      `${bestZone.name} — High Fertility & Optimal Moisture (${bestZone.healthScore}/100)`,
    verdictSummary:
      raw.verdictSummary ||
      `${bestZone.name} is the strongest zone for sowing based on visual & soil inputs.`,
    soilAssessment: raw.soilAssessment || "Balanced topsoil profile based on provided inputs.",
    irrigationPriority:
      raw.irrigationPriority || "Prioritize lower-moisture zones during peak afternoon heat.",
    zones,
    cropPredictions,
    analysisSource: source,
  };
}

/**
 * Analyzes farm imagery & soil metrics strictly via the server-side Gemini endpoint (/api/analyze-farm).
 */
export async function analyzeFarmForAgroTwin(
  input: AnalyzeFarmInput
): Promise<AgroTwinAnalysisResult> {
  const compressed = input.imageDataUrl
    ? await compressImageForAI(input.imageDataUrl, 800, 0.75)
    : null;
  const headers = await getAuthJsonHeaders();

  const resp = await fetch("/api/analyze-farm", {
    method: "POST",
    headers,
    body: JSON.stringify({
      imageBase64: compressed,
      mimeType: "image/jpeg",
      soilInputs: input.soilInputs,
      farmerName: input.farmerName,
      location: input.location,
    }),
  });

  const parsed = await safeParseJsonResponse<AgroTwinAnalysisResult>(resp);
  if (!parsed.ok || !parsed.data) {
    throw new Error(
      extractReadableErrorMessage(
        parsed.error || parsed.data,
        "Farm analysis failed. Ensure GEMINI_API_KEY is configured on the server and try again."
      )
    );
  }

  return normalizeAgroTwinResult(parsed.data, "gemini_server");
}
