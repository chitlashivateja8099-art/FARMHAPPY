import fs from "fs";
import { loadRootEnv, ROOT_DIR, ROOT_ENV_LOCAL_PATH, ROOT_ENV_PATH } from "./loadEnv.ts";

export const SARVAM_MODELS = {
  chat: "sarvam-105b",
  stt: "saaras:v4",
  tts: "bulbul:v4-flash",
  translate: "mayura:v1",
} as const;

const SARVAM_API_BASE = "https://api.sarvam.ai";
const SARVAM_V2_BASE = "https://api.sarvam.ai/v2";
const PLACEHOLDER_PATTERN = /^(MY_SARVAM_API_KEY|your_.*|REPLACE_ME.*|xxx.*)$/i;

export function getSarvamApiKey(): string {
  loadRootEnv();
  const raw = (process.env.SARVAM_API_KEY || "").trim().replace(/^["']|["']$/g, "");
  if (!raw || PLACEHOLDER_PATTERN.test(raw)) return "";
  return raw;
}

export function isSarvamConfigured(): boolean {
  return Boolean(getSarvamApiKey());
}

export function getSarvamDiagnostics() {
  loadRootEnv();
  const raw = (process.env.SARVAM_API_KEY || "").trim().replace(/^["']|["']$/g, "");
  const isPlaceholder = Boolean(raw && PLACEHOLDER_PATTERN.test(raw));
  const configured = Boolean(raw && !isPlaceholder);
  return {
    rootDir: ROOT_DIR,
    dotEnvExists: fs.existsSync(ROOT_ENV_PATH),
    dotEnvLocalExists: fs.existsSync(ROOT_ENV_LOCAL_PATH),
    configured,
    keyIsPlaceholder: isPlaceholder,
    keyLength: configured ? raw.length : 0,
    models: SARVAM_MODELS,
    apiBase: SARVAM_API_BASE,
    v2Base: SARVAM_V2_BASE,
  };
}

export function logSarvamDiagnostics(): void {
  const d = getSarvamDiagnostics();
  console.log("[HappyFarm][Sarvam AI Diagnostics]");
  console.log(`  SARVAM_API_KEY : ${d.configured ? `SET (length=${d.keyLength})` : d.keyIsPlaceholder ? "PLACEHOLDER" : "MISSING"}`);
  console.log(`  Chat / STT / TTS / Translate : ${SARVAM_MODELS.chat} / ${SARVAM_MODELS.stt} / ${SARVAM_MODELS.tts} / ${SARVAM_MODELS.translate}`);
}

export class SarvamApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 502, code = "SARVAM_ERROR") {
    super(message);
    this.name = "SarvamApiError";
    this.status = status;
    this.code = code;
  }
}

function requireSarvamKey(): string {
  const key = getSarvamApiKey();
  if (!key) {
    throw new SarvamApiError(
      "SARVAM_API_KEY is not configured on the server. Add your Sarvam AI key from https://dashboard.sarvam.ai/ to the root .env file and restart.",
      503,
      "MISSING_SARVAM_API_KEY"
    );
  }
  return key;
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

export interface SarvamChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/**
 * Calls Sarvam AI Chat Completions (sarvam-105b / sarvam-105b-conversations)
 * via documented v2 endpoint (falls back to v1 only on 404).
 */
export async function sarvamChatCompletion(options: {
  messages: SarvamChatMessage[];
  model?: "sarvam-105b" | "sarvam-105b-conversations";
  temperature?: number;
  maxTokens?: number;
}): Promise<{ content: string; model: string }> {
  const apiKey = requireSarvamKey();
  const model = options.model || SARVAM_MODELS.chat;
  const endpoints = [
    `${SARVAM_V2_BASE}/chat/completions`,
    `${SARVAM_API_BASE}/v1/chat/completions`,
  ];

  let lastError: SarvamApiError | null = null;
  for (const url of endpoints) {
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        "api-subscription-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: options.messages,
        temperature: options.temperature ?? 0.4,
        max_tokens: options.maxTokens ?? 900,
      }),
    });

    const rawText = await resp.text();
    let data: any = null;
    try {
      data = rawText ? JSON.parse(rawText) : null;
    } catch {
      data = null;
    }

    if (!resp.ok) {
      if (resp.status === 404 && url === endpoints[0]) {
        continue;
      }
      const msg =
        data?.error?.message ||
        data?.message ||
        data?.detail ||
        rawText.slice(0, 220) ||
        `Sarvam Chat HTTP ${resp.status}`;
      const code =
        resp.status === 401 || resp.status === 403
          ? "INVALID_SARVAM_API_KEY"
          : resp.status === 429
            ? "SARVAM_RATE_LIMIT"
            : "SARVAM_CHAT_ERROR";
      lastError = new SarvamApiError(msg, resp.status, code);
      break;
    }

    const content = String(data?.choices?.[0]?.message?.content || "").trim();
    if (!content) {
      lastError = new SarvamApiError("Sarvam AI returned an empty reply.", 502, "EMPTY_RESPONSE");
      break;
    }
    return { content, model };
  }

  throw lastError || new SarvamApiError("Unable to reach Sarvam AI chat endpoint.", 502);
}

/**
 * Calls Sarvam 105B and parses a strict JSON object response.
 */
export async function sarvamChatJson<T>(options: {
  systemInstruction: string;
  promptText: string;
  temperature?: number;
}): Promise<{ data: T; model: string }> {
  const { content, model } = await sarvamChatCompletion({
    model: SARVAM_MODELS.chat,
    temperature: options.temperature ?? 0.2,
    messages: [
      { role: "system", content: options.systemInstruction },
      { role: "user", content: options.promptText },
    ],
  });
  try {
    const jsonStr = extractJsonObject(content);
    return { data: JSON.parse(jsonStr) as T, model };
  } catch {
    throw new SarvamApiError(
      "Sarvam AI returned malformed JSON. Please try again.",
      502,
      "INVALID_JSON_FROM_SARVAM"
    );
  }
}

/**
 * Calls Sarvam Speech-to-Text (saaras:v4) using multipart/form-data.
 */
export async function sarvamSpeechToText(options: {
  audioBase64: string;
  mimeType?: string;
  languageCode?: string; // e.g., 'en-IN', 'hi-IN', 'te-IN', or 'unknown'
  mode?: "transcribe" | "translate" | "verbatim" | "translit" | "codemix";
}): Promise<{ transcript: string; languageCode: string; model: string }> {
  const apiKey = requireSarvamKey();
  const rawBase64 = options.audioBase64.replace(/^data:[^;]+;base64,/i, "").trim();
  const mime = (options.mimeType || "audio/webm").toLowerCase();
  if (!rawBase64 || rawBase64.length < 32) {
    throw new SarvamApiError("Audio recording is empty or too short.", 400, "INVALID_AUDIO");
  }

  const buffer = Buffer.from(rawBase64, "base64");
  const ext = mime.includes("wav")
    ? "wav"
    : mime.includes("mpeg") || mime.includes("mp3")
      ? "mp3"
      : mime.includes("ogg")
        ? "ogg"
        : mime.includes("mp4") || mime.includes("m4a")
          ? "m4a"
          : "webm";

  const form = new FormData();
  const blob = new Blob([buffer], { type: mime });
  form.append("file", blob, `speech.${ext}`);
  form.append("model", SARVAM_MODELS.stt);
  if (options.languageCode && options.languageCode !== "auto") {
    form.append("language_code", options.languageCode);
  }
  form.append("mode", options.mode || "transcribe");

  const resp = await fetch(`${SARVAM_API_BASE}/speech-to-text`, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
    },
    body: form,
  });

  const rawText = await resp.text();
  let data: any = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }

  if (!resp.ok) {
    const msg =
      data?.error?.message ||
      data?.message ||
      data?.detail ||
      rawText.slice(0, 220) ||
      `Sarvam STT HTTP ${resp.status}`;
    throw new SarvamApiError(msg, resp.status, "SARVAM_STT_ERROR");
  }

  return {
    transcript: String(data?.transcript || "").trim(),
    languageCode: String(data?.language_code || options.languageCode || "unknown"),
    model: SARVAM_MODELS.stt,
  };
}

function defaultSpeakerForLanguage(lang: string): string | undefined {
  if (lang === "hi-IN") {
    return (process.env.SARVAM_TTS_SPEAKER_HI || "ishita_enhi_companion").trim() || undefined;
  }
  if (lang === "te-IN") {
    // Allow configuring a dedicated Telugu bulbul:v4-flash persona voice via SARVAM_TTS_SPEAKER_TE.
    // Leave unset by default so Sarvam uses its native Telugu default rather than a Hindi-accent persona.
    return (process.env.SARVAM_TTS_SPEAKER_TE || "").trim() || undefined;
  }
  return (process.env.SARVAM_TTS_SPEAKER_EN || "simran_en_customer").trim() || undefined;
}

/**
 * Calls Sarvam Text-to-Speech (bulbul:v4-flash) and returns base64 WAV/audio.
 */
export async function sarvamTextToSpeech(options: {
  text: string;
  languageCode?: string; // 'en-IN' | 'hi-IN' | 'te-IN'
  speaker?: string;
  pace?: number;
}): Promise<{ audioBase64: string; contentType: string; model: string; speaker: string }> {
  const apiKey = requireSarvamKey();
  const cleanText = options.text.trim().slice(0, 1200);
  if (!cleanText) {
    throw new SarvamApiError("Text is required for speech synthesis.", 400, "MISSING_TEXT");
  }
  const languageCode = options.languageCode || "en-IN";
  const speaker = options.speaker || defaultSpeakerForLanguage(languageCode);

  const payload: Record<string, unknown> = {
    text: cleanText,
    language_code: languageCode,
    model: SARVAM_MODELS.tts,
    pace: options.pace ?? 1.0,
    speech_sample_rate: 24000,
  };
  if (speaker) {
    payload.speaker = speaker;
  }

  const resp = await fetch(`${SARVAM_API_BASE}/text-to-speech`, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const rawText = await resp.text();
  let data: any = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }

  if (!resp.ok) {
    const msg =
      data?.error?.message ||
      data?.message ||
      data?.detail ||
      rawText.slice(0, 220) ||
      `Sarvam TTS HTTP ${resp.status}`;
    throw new SarvamApiError(msg, resp.status, "SARVAM_TTS_ERROR");
  }

  const audioBase64 = String(data?.audios?.[0] || data?.audio || "").trim();
  if (!audioBase64) {
    throw new SarvamApiError("Sarvam TTS returned no audio data.", 502, "EMPTY_AUDIO");
  }

  return {
    audioBase64,
    contentType: "audio/wav",
    model: SARVAM_MODELS.tts,
    speaker: speaker || "default",
  };
}

/**
 * Calls Sarvam Translation (mayura:v1) across English and Indian languages.
 */
export async function sarvamTranslate(options: {
  text: string;
  sourceLanguageCode?: string; // 'auto', 'en-IN', 'hi-IN', 'te-IN', etc.
  targetLanguageCode: string; // 'en-IN', 'hi-IN', 'te-IN', etc.
  mode?: "formal" | "modern-colloquial" | "classic-colloquial" | "code-mixed";
}): Promise<{ translatedText: string; sourceLanguageCode: string; model: string }> {
  const apiKey = requireSarvamKey();
  const input = options.text.trim().slice(0, 1000);
  if (!input) {
    throw new SarvamApiError("Text is required for translation.", 400, "MISSING_TEXT");
  }

  const resp = await fetch(`${SARVAM_API_BASE}/translate`, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      input,
      source_language_code: options.sourceLanguageCode || "auto",
      target_language_code: options.targetLanguageCode,
      model: SARVAM_MODELS.translate,
      mode: options.mode || "modern-colloquial",
    }),
  });

  const rawText = await resp.text();
  let data: any = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }

  if (!resp.ok) {
    const msg =
      data?.error?.message ||
      data?.message ||
      data?.detail ||
      rawText.slice(0, 220) ||
      `Sarvam Translate HTTP ${resp.status}`;
    throw new SarvamApiError(msg, resp.status, "SARVAM_TRANSLATE_ERROR");
  }

  return {
    translatedText: String(data?.translated_text || "").trim(),
    sourceLanguageCode: String(data?.source_language_code || options.sourceLanguageCode || "auto"),
    model: SARVAM_MODELS.translate,
  };
}

/**
 * Performs a real lightweight live check against Sarvam AI only when SARVAM_API_KEY is configured.
 */
export async function testSarvamConnectivity(): Promise<{
  configured: boolean;
  connected: boolean;
  message: string;
  models: typeof SARVAM_MODELS;
}> {
  if (!isSarvamConfigured()) {
    return {
      configured: false,
      connected: false,
      message: "Add SARVAM_API_KEY to root .env to enable Sarvam AI chat, STT, TTS, and translation.",
      models: SARVAM_MODELS,
    };
  }
  try {
    const { translatedText } = await sarvamTranslate({
      text: "Fresh farm produce",
      sourceLanguageCode: "en-IN",
      targetLanguageCode: "hi-IN",
    });
    return {
      configured: true,
      connected: Boolean(translatedText),
      message: translatedText
        ? "Sarvam AI connected (verified live via mayura:v1)"
        : "Sarvam AI responded with empty text.",
      models: SARVAM_MODELS,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      message: err instanceof Error ? err.message : "Sarvam AI connection test failed.",
      models: SARVAM_MODELS,
    };
  }
}
