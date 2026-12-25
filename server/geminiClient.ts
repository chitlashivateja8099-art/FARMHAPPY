import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, type Part } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const ROOT_ENV_PATH = path.resolve(ROOT_DIR, ".env");
const ROOT_ENV_LOCAL_PATH = path.resolve(ROOT_DIR, ".env.local");

// Explicitly load root .env and .env.local regardless of current working directory
import fs from "fs";
if (fs.existsSync(ROOT_ENV_PATH)) {
  dotenv.config({ path: ROOT_ENV_PATH, override: false });
}
if (fs.existsSync(ROOT_ENV_LOCAL_PATH)) {
  dotenv.config({ path: ROOT_ENV_LOCAL_PATH, override: true });
}

const PLACEHOLDER_PATTERN = /^(MY_GEMINI_API_KEY|your_.*|REPLACE_ME.*|xxx.*)$/i;

const PREFERRED_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash"] as const;

export const ALLOWED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export function reloadRootEnv(): void {
  if (fs.existsSync(ROOT_ENV_PATH)) {
    dotenv.config({ path: ROOT_ENV_PATH, override: false });
  }
  if (fs.existsSync(ROOT_ENV_LOCAL_PATH)) {
    dotenv.config({ path: ROOT_ENV_LOCAL_PATH, override: true });
  }
}

export function getGeminiEnvDiagnostics() {
  reloadRootEnv();
  const rawGemini = (process.env.GEMINI_API_KEY || "").trim().replace(/^["']|["']$/g, "");
  const isPlaceholder = Boolean(rawGemini && PLACEHOLDER_PATTERN.test(rawGemini));
  const validGemini = Boolean(rawGemini && !isPlaceholder);
  const viteGeminiSet = Boolean((process.env.VITE_GEMINI_API_KEY || "").trim());
  const googleApiSet = Boolean((process.env.GOOGLE_API_KEY || "").trim());

  return {
    rootDir: ROOT_DIR,
    dotEnvExists: fs.existsSync(ROOT_ENV_PATH),
    dotEnvLocalExists: fs.existsSync(ROOT_ENV_LOCAL_PATH),
    geminiKeyConfigured: validGemini,
    geminiKeyLength: validGemini ? rawGemini.length : 0,
    geminiKeyIsPlaceholder: isPlaceholder,
    viteGeminiKeySet: viteGeminiSet,
    googleApiKeySet: googleApiSet,
  };
}

export function logGeminiDiagnostics(): void {
  const d = getGeminiEnvDiagnostics();
  console.log("[HappyFarm][Gemini Diagnostics]");
  console.log(`  Root directory : ${d.rootDir}`);
  console.log(`  .env exists    : ${d.dotEnvExists}`);
  console.log(`  .env.local     : ${d.dotEnvLocalExists}`);
  console.log(
    `  GEMINI_API_KEY : ${
      d.geminiKeyConfigured
        ? `SET (length=${d.geminiKeyLength})`
        : d.geminiKeyIsPlaceholder
          ? "PLACEHOLDER (replace with real key)"
          : "MISSING"
    }`
  );
  if (!d.geminiKeyConfigured && (d.viteGeminiKeySet || d.googleApiKeySet)) {
    console.warn(
      "  NOTE: Detected VITE_GEMINI_API_KEY or GOOGLE_API_KEY, but server endpoints read GEMINI_API_KEY."
    );
  }
}

export function getGeminiApiKey(): string {
  reloadRootEnv();
  const raw = (process.env.GEMINI_API_KEY || "").trim().replace(/^["']|["']$/g, "");
  if (!raw || PLACEHOLDER_PATTERN.test(raw)) return "";
  return raw;
}

export function isGeminiConfigured(): boolean {
  return Boolean(getGeminiApiKey());
}

export function createGeminiClient(): GoogleGenAI | null {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({ apiKey });
}

export class GeminiRequestError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 500, code = "GEMINI_ERROR") {
    super(message);
    this.name = "GeminiRequestError";
    this.status = status;
    this.code = code;
  }
}

/**
 * Safely validates and extracts raw base64 data + mime type from a data URL or raw base64 string.
 */
export function parseInlineImageInput(
  imageBase64: string,
  fallbackMimeType = "image/jpeg"
): { mimeType: string; data: string } {
  if (!imageBase64 || typeof imageBase64 !== "string") {
    throw new GeminiRequestError("Please capture or upload a valid image first.", 400, "MISSING_IMAGE");
  }

  let mimeType = (fallbackMimeType || "image/jpeg").trim().toLowerCase();
  let data = imageBase64.trim();

  if (data.startsWith("data:")) {
    const match = data.match(/^data:([^;]+);base64,(.+)$/s);
    if (!match) {
      throw new GeminiRequestError(
        "Invalid image format. Please upload a JPG, PNG, or WebP photo.",
        400,
        "INVALID_DATA_URL"
      );
    }
    mimeType = match[1].trim().toLowerCase();
    data = match[2].trim();
  }

  if (mimeType === "image/jpg") mimeType = "image/jpeg";
  if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
    throw new GeminiRequestError(
      `Unsupported image type "${mimeType}". Please upload a JPEG, PNG, WebP, or GIF image.`,
      400,
      "UNSUPPORTED_MIME"
    );
  }

  // Strip whitespace inside base64 payload and validate minimum realistic size
  data = data.replace(/\s+/g, "");
  if (data.length < 100 || !/^[A-Za-z0-9+/=]+$/.test(data)) {
    throw new GeminiRequestError(
      "The uploaded image appears empty or corrupted. Please try a clearer photo.",
      400,
      "CORRUPTED_IMAGE"
    );
  }

  // Approximate decoded byte limit check (10 MB)
  const approxBytes = Math.floor((data.length * 3) / 4);
  if (approxBytes > 10 * 1024 * 1024) {
    throw new GeminiRequestError(
      "Image file is too large (>10MB). Please upload a smaller photo.",
      413,
      "IMAGE_TOO_LARGE"
    );
  }

  return { mimeType, data };
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) return trimmed;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
}

export function mapGeminiError(err: unknown): { status: number; message: string; code: string } {
  if (err instanceof GeminiRequestError) {
    return { status: err.status, message: err.message, code: err.code };
  }

  const anyErr = err as { status?: number; statusCode?: number; code?: string; message?: string };
  const statusNum = Number(anyErr?.status || anyErr?.statusCode || 0);
  const rawMsg = String(anyErr?.message || err || "Gemini API error");

  if (statusNum === 429 || /quota|rate.?limit|resource_exhausted/i.test(rawMsg)) {
    return {
      status: 429,
      code: "RATE_LIMIT",
      message: "Gemini AI rate limit or quota reached. Please wait a moment and try again.",
    };
  }
  if (statusNum === 401 || statusNum === 403 || /api.?key|permission.?denied|unauthenticated/i.test(rawMsg)) {
    return {
      status: 401,
      code: "INVALID_API_KEY",
      message:
        "Gemini API authentication failed. Verify that GEMINI_API_KEY in your root .env file is valid and active.",
    };
  }
  if (statusNum === 400 || /invalid.?argument|unable to process input image/i.test(rawMsg)) {
    return {
      status: 400,
      code: "INVALID_REQUEST",
      message: "Gemini Vision could not process this image. Please capture a clear JPG/PNG photo and try again.",
    };
  }

  return {
    status: statusNum >= 400 && statusNum < 600 ? statusNum : 502,
    code: "GEMINI_API_ERROR",
    message: rawMsg.slice(0, 260) || "Gemini AI request failed. Please try again.",
  };
}

/**
 * Invokes the official @google/genai SDK (ai.models.generateContent) with structured JSON output.
 * Automatically retries a fallback Vision model only if the primary model returns 404 NOT_FOUND.
 */
export async function generateGeminiJson<T>(options: {
  systemInstruction: string;
  promptText: string;
  image?: { mimeType: string; data: string } | null;
  temperature?: number;
}): Promise<{ data: T; modelUsed: string }> {
  const ai = createGeminiClient();
  if (!ai) {
    throw new GeminiRequestError(
      "GEMINI_API_KEY is not configured on the server. Add your Gemini API key to the root .env file and restart the server.",
      503,
      "MISSING_API_KEY"
    );
  }

  const parts: Part[] = [];
  if (options.image) {
    parts.push({
      inlineData: {
        mimeType: options.image.mimeType,
        data: options.image.data,
      },
    });
  }
  parts.push({ text: options.promptText });

  let lastError: unknown = null;

  for (const model of PREFERRED_MODELS) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
        config: {
          systemInstruction: options.systemInstruction,
          temperature: options.temperature ?? 0.2,
          responseMimeType: "application/json",
        },
      });

      const rawText = (response.text || "").trim();
      if (!rawText) {
        throw new GeminiRequestError(
          "Gemini AI returned an empty response. Please retake the photo and try again.",
          502,
          "EMPTY_RESPONSE"
        );
      }

      const jsonStr = extractJsonObject(rawText);
      const parsed = JSON.parse(jsonStr) as T;
      return { data: parsed, modelUsed: model };
    } catch (err: any) {
      lastError = err;
      const statusNum = Number(err?.status || err?.statusCode || 0);
      const msg = String(err?.message || "");
      const isModelNotFound = statusNum === 404 || /not.?found|model .* is not supported/i.test(msg);
      if (isModelNotFound && model !== PREFERRED_MODELS[PREFERRED_MODELS.length - 1]) {
        continue;
      }
      if (err instanceof SyntaxError) {
        throw new GeminiRequestError(
          "Gemini AI returned malformed JSON. Please retry the quality check.",
          502,
          "INVALID_JSON_FROM_AI"
        );
      }
      throw err;
    }
  }

  throw lastError || new GeminiRequestError("Unable to reach Gemini AI.", 502, "GEMINI_UNAVAILABLE");
}
