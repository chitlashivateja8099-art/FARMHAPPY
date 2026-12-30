import { queueAndSendEmailNotification } from "./emailService.ts";
import {
  isSarvamConfigured,
  SARVAM_MODELS,
  sarvamChatJson,
} from "./sarvamClient.ts";
import { getSupabaseAdmin } from "./supabaseAdmin.ts";

export type SupportedFeedbackLanguage = "en-IN" | "hi-IN" | "te-IN";

export const IN_APP_FEEDBACK_QUESTIONS: Record<SupportedFeedbackLanguage, string[]> = {
  "en-IN": [
    "Did you receive your HappyFarm order in good condition?",
    "How fresh were the fruits, vegetables, or produce?",
    "How was the overall quality and packaging?",
    "How was your delivery experience and interaction with the farmer?",
    "Did you feel the price was fair for the quality?",
    "Would you order from HappyFarm again?",
    "Do you have any suggestions to help us improve?",
  ],
  "hi-IN": [
    "क्या आपको आपका HappyFarm ऑर्डर सही स्थिति में मिल गया?",
    "फल, सब्ज़ी या फसल कितनी ताज़ा थी?",
    "गुणवत्ता और पैकेजिंग कैसी लगी?",
    "डिलीवरी और किसान से आपका अनुभव कैसा रहा?",
    "क्या गुणवत्ता के हिसाब से कीमत सही लगी?",
    "क्या आप फिर से HappyFarm से ऑर्डर करना चाहेंगे?",
    "क्या आपके पास सुधार के लिए कोई सुझाव है?",
  ],
  "te-IN": [
    "మీ HappyFarm ఆర్డర్ మంచి స్థితిలో అందిందా?",
    "పండ్లు, కూరగాయలు లేదా పంట ఎంత తాజాగా ఉంది?",
    "నాణ్యత మరియు ప్యాకేజింగ్ ఎలా ఉంది?",
    "డెలివరీ మరియు రైతు సేవతో మీ అనుభవం ఎలా ఉంది?",
    "నాణ్యతకు తగినట్లు ధర న్యాయంగా అనిపించిందా?",
    "మీరు మళ్లీ HappyFarm నుండి ఆర్డర్ చేస్తారా?",
    "మా సేవలను మెరుగుపరచడానికి మీ సూచనలు ఏవైనా ఉన్నాయా?",
  ],
};

export function getVoiceAgentStatus() {
  return {
    agentName: "HappyFarm In-App Voice Assistant",
    mode: "in_app_free_tier",
    telephoneCallsEnabled: false,
    aiProvider: "Sarvam AI",
    models: {
      chat: SARVAM_MODELS.chat,
      stt: SARVAM_MODELS.stt,
      tts: SARVAM_MODELS.tts,
      translate: SARVAM_MODELS.translate,
    },
    supportedLanguages: ["en-IN", "hi-IN", "te-IN"],
    sarvamConfigured: isSarvamConfigured(),
  };
}

export interface FeedbackTranscriptTurn {
  question: string;
  answer: string;
}

export interface SummarizedFeedback {
  aiSummary: string;
  satisfactionScore: number;
  receivedSuccessfully: boolean | null;
  qualitySatisfied: boolean | null;
  wasFresh: boolean | null;
  priceReasonable: boolean | null;
  farmerExperience: string;
  wouldPurchaseAgain: boolean | null;
  suggestions: string;
  aiProviderUsed: "sarvam-105b" | "unconfigured_no_ai_summary";
}

/**
 * Summarizes an in-app voice feedback conversation using Sarvam 105B (free credits).
 * Never fabricates scores when Sarvam AI is unconfigured or quota-exhausted.
 */
export async function summarizeFeedbackTranscript(
  transcript: FeedbackTranscriptTurn[],
  cropName: string,
  language: SupportedFeedbackLanguage = "en-IN"
): Promise<SummarizedFeedback> {
  const formatted = transcript
    .map((t, i) => `Q${i + 1}: ${t.question}\nA${i + 1}: ${t.answer}`)
    .join("\n\n");

  if (!isSarvamConfigured()) {
    return {
      aiSummary: `Saved ${transcript.length} customer feedback answers for ${cropName}. Add SARVAM_API_KEY in root .env for automated Sarvam 105B summarization.`,
      satisfactionScore: 0,
      receivedSuccessfully: null,
      qualitySatisfied: null,
      wasFresh: null,
      priceReasonable: null,
      farmerExperience: transcript[3]?.answer || "",
      wouldPurchaseAgain: null,
      suggestions: transcript[6]?.answer || "",
      aiProviderUsed: "unconfigured_no_ai_summary",
    };
  }

  try {
    const { data: parsed } = await sarvamChatJson<{
      aiSummary?: string;
      satisfactionScore?: number;
      receivedSuccessfully?: boolean | null;
      qualitySatisfied?: boolean | null;
      wasFresh?: boolean | null;
      priceReasonable?: boolean | null;
      farmerExperience?: string;
      wouldPurchaseAgain?: boolean | null;
      suggestions?: string;
    }>({
      systemInstruction:
        "You summarize HappyFarm in-app buyer feedback conversations (responses may be in English, Hindi, or Telugu). Return ONLY valid JSON. Never fabricate claims or scores unsupported by the buyer's answers.",
      promptText: `Language: ${language}\nProduct: ${cropName}\n\nTranscript:\n${formatted}\n\nReturn JSON with keys:\n{\n  "aiSummary": "Concise 2-3 sentence summary in English",\n  "satisfactionScore": integer 0-100,\n  "receivedSuccessfully": boolean or null,\n  "qualitySatisfied": boolean or null,\n  "wasFresh": boolean or null,\n  "priceReasonable": boolean or null,\n  "farmerExperience": "short note",\n  "wouldPurchaseAgain": boolean or null,\n  "suggestions": "short note"\n}`,
    });

    return {
      aiSummary: String(parsed.aiSummary || "Feedback session saved."),
      satisfactionScore: Math.max(0, Math.min(100, Math.round(Number(parsed.satisfactionScore) || 0))),
      receivedSuccessfully:
        typeof parsed.receivedSuccessfully === "boolean" ? parsed.receivedSuccessfully : null,
      qualitySatisfied:
        typeof parsed.qualitySatisfied === "boolean" ? parsed.qualitySatisfied : null,
      wasFresh: typeof parsed.wasFresh === "boolean" ? parsed.wasFresh : null,
      priceReasonable:
        typeof parsed.priceReasonable === "boolean" ? parsed.priceReasonable : null,
      farmerExperience: String(parsed.farmerExperience || ""),
      wouldPurchaseAgain:
        typeof parsed.wouldPurchaseAgain === "boolean" ? parsed.wouldPurchaseAgain : null,
      suggestions: String(parsed.suggestions || ""),
      aiProviderUsed: "sarvam-105b",
    };
  } catch (err) {
    const errText = err instanceof Error ? err.message : "AI summary unavailable";
    return {
      aiSummary: `Saved ${transcript.length} raw answers for ${cropName}. Automated summary unavailable (${errText}).`,
      satisfactionScore: 0,
      receivedSuccessfully: null,
      qualitySatisfied: null,
      wasFresh: null,
      priceReasonable: null,
      farmerExperience: transcript[3]?.answer || "",
      wouldPurchaseAgain: null,
      suggestions: transcript[6]?.answer || "",
      aiProviderUsed: "unconfigured_no_ai_summary",
    };
  }
}

/**
 * Processes a completed in-app AI Voice Feedback session:
 * 1. Summarizes with Sarvam 105B (when free credits are available).
 * 2. Saves transcript & structured response in Supabase (`feedback_calls` + `feedback_responses`).
 * 3. Sends branded email summary via Resend free tier when configured.
 */
export async function saveInAppVoiceFeedbackSession(params: {
  orderId: string;
  buyerUid?: string | null;
  buyerName: string;
  farmerId?: string | null;
  farmerUid?: string | null;
  farmerName: string;
  cropName: string;
  language: SupportedFeedbackLanguage;
  transcript: FeedbackTranscriptTurn[];
  manualRating?: number;
}): Promise<{
  ok: boolean;
  summary: SummarizedFeedback;
  savedToSupabase: boolean;
  emailStatus: string;
}> {
  const summary = await summarizeFeedbackTranscript(
    params.transcript,
    params.cropName,
    params.language
  );

  // If Sarvam wasn't available to score, respect buyer's optional manual rating (never fabricate!)
  if (summary.satisfactionScore === 0 && typeof params.manualRating === "number" && params.manualRating > 0) {
    summary.satisfactionScore = Math.max(0, Math.min(100, Math.round(params.manualRating)));
  }

  let savedToSupabase = false;
  const supabase = getSupabaseAdmin();
  if (supabase) {
    try {
      const { data: callRow } = await supabase
        .from("feedback_calls")
        .insert({
          order_id: params.orderId,
          buyer_uid: params.buyerUid || null,
          farmer_id: params.farmerId || null,
          farmer_uid: params.farmerUid || null,
          buyer_name: params.buyerName,
          farmer_name: params.farmerName,
          crop_name: params.cropName,
          buyer_phone: "in_app_voice",
          language: params.language,
          status: "completed",
          recording_consent: false,
          transcript: params.transcript,
          current_question_index: params.transcript.length,
          ai_summary: summary.aiSummary,
          satisfaction_score:
            summary.aiProviderUsed === "sarvam-105b" || typeof params.manualRating === "number"
              ? summary.satisfactionScore
              : null,
          completed_at: new Date().toISOString(),
        })
        .select("call_id")
        .single();

      await supabase.from("feedback_responses").insert({
        order_id: params.orderId,
        call_id: callRow?.call_id || null,
        buyer_uid: params.buyerUid || null,
        farmer_id: params.farmerId || null,
        farmer_uid: params.farmerUid || null,
        source: "voice_call",
        received_successfully: summary.receivedSuccessfully,
        quality_satisfied: summary.qualitySatisfied,
        was_fresh: summary.wasFresh,
        price_reasonable: summary.priceReasonable,
        farmer_experience: summary.farmerExperience,
        would_purchase_again: summary.wouldPurchaseAgain,
        suggestions: summary.suggestions,
        satisfaction_score:
          summary.aiProviderUsed === "sarvam-105b" || typeof params.manualRating === "number"
            ? summary.satisfactionScore
            : null,
        ai_summary: summary.aiSummary,
      });
      savedToSupabase = true;
    } catch (err) {
      console.error("[in-app-voice-feedback] Supabase save error:", err);
    }
  }

  const emailResult = await queueAndSendEmailNotification({
    eventKey: `inapp_voice_feedback:${params.orderId}`,
    eventType: "feedback_voice_session_completed",
    title: `In-App Voice Feedback: ${params.cropName}`,
    description: `${params.buyerName} completed an in-app AI voice feedback session (${params.language}) for ${params.farmerName}'s order.`,
    details: {
      "Order ID": params.orderId,
      "Buyer Name": params.buyerName,
      "Farmer Name": params.farmerName,
      Product: params.cropName,
      Language: params.language,
      "Satisfaction Score": summary.satisfactionScore > 0 ? `${summary.satisfactionScore}/100` : "Not scored",
      "AI Summary": summary.aiSummary,
      Suggestions: summary.suggestions || "None",
      "Saved to Supabase": savedToSupabase ? "Yes" : "No (server DB not configured)",
      "Channel": "Free In-App Voice Session (No Paid Telephony)",
    },
  });

  return {
    ok: true,
    summary,
    savedToSupabase,
    emailStatus: emailResult.status,
  };
}
