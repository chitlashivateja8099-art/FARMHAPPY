import { safeParseJsonResponse } from "../utils/security";

export interface SarvamChatMessage {
  role: "user" | "assistant";
  content: string;
}

export async function askSarvamAssistant(params: {
  role: "farmer" | "buyer";
  language: "auto" | "en-IN" | "hi-IN" | "te-IN";
  messages: SarvamChatMessage[];
  context?: string;
}): Promise<{ reply: string; model: string }> {
  const resp = await fetch("/api/ai/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const parsed = await safeParseJsonResponse<{ reply: string; model: string; error?: string }>(resp);
  if (!parsed.ok || !parsed.data?.reply) {
    throw new Error(parsed.error || "Unable to reach Sarvam AI Assistant.");
  }
  return parsed.data;
}

export async function transcribeWithSaaras(params: {
  audioBlob: Blob;
  languageCode: "auto" | "en-IN" | "hi-IN" | "te-IN";
}): Promise<{ transcript: string; languageCode: string; model: string }> {
  const base64 = await blobToBase64(params.audioBlob);
  const resp = await fetch("/api/ai/stt", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      audioBase64: base64,
      mimeType: params.audioBlob.type || "audio/webm",
      languageCode: params.languageCode,
    }),
  });
  const parsed = await safeParseJsonResponse<{
    transcript: string;
    languageCode: string;
    model: string;
    error?: string;
  }>(resp);
  if (!parsed.ok || !parsed.data) {
    throw new Error(parsed.error || "Sarvam speech recognition failed.");
  }
  return parsed.data;
}

export async function synthesizeWithBulbul(params: {
  text: string;
  languageCode: "en-IN" | "hi-IN" | "te-IN";
}): Promise<{ audioDataUrl: string; model: string }> {
  const resp = await fetch("/api/ai/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const parsed = await safeParseJsonResponse<{
    audioBase64: string;
    contentType: string;
    model: string;
    error?: string;
  }>(resp);
  if (!parsed.ok || !parsed.data?.audioBase64) {
    throw new Error(parsed.error || "Sarvam voice generation failed.");
  }
  return {
    audioDataUrl: `data:${parsed.data.contentType || "audio/wav"};base64,${parsed.data.audioBase64}`,
    model: parsed.data.model,
  };
}

export async function translateWithMayura(params: {
  text: string;
  sourceLanguageCode?: string;
  targetLanguageCode: "en-IN" | "hi-IN" | "te-IN";
}): Promise<{ translatedText: string; sourceLanguageCode: string; model: string }> {
  const resp = await fetch("/api/ai/translate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const parsed = await safeParseJsonResponse<{
    translatedText: string;
    sourceLanguageCode: string;
    model: string;
    error?: string;
  }>(resp);
  if (!parsed.ok || !parsed.data) {
    throw new Error(parsed.error || "Sarvam translation failed.");
  }
  return parsed.data;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Failed to read audio recording."));
    };
    reader.onerror = () => reject(new Error("Failed to read audio recording."));
    reader.readAsDataURL(blob);
  });
}
