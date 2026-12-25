import type { OrderRecord } from "../types";
import { safeParseJsonResponse } from "../utils/security";

export interface SystemIntegrationStatus {
  supabaseServerConfigured: boolean;
  emailProviderConfigured: boolean;
  sarvamConfigured: boolean;
  visionGradingConfigured: boolean;
  voiceAgent: {
    agentName: string;
    mode: string;
    telephoneCallsEnabled: boolean;
    aiProvider: string;
    supportedLanguages: string[];
    sarvamConfigured: boolean;
  };
}

export async function fetchSystemStatus(): Promise<SystemIntegrationStatus | null> {
  try {
    const resp = await fetch("/api/system/status");
    const parsed = await safeParseJsonResponse<SystemIntegrationStatus>(resp);
    return parsed.ok ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function sendServerNotification(payload: {
  eventKey?: string;
  eventType: string;
  title: string;
  description: string;
  details?: Record<string, string | number | boolean | null | undefined>;
  transaction?: Record<string, string | number | null | undefined>;
}): Promise<void> {
  try {
    await fetch("/api/events/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking background notification dispatch
  }
}

export async function submitServerOrder(order: OrderRecord & { farmerId?: string }): Promise<{
  ok: boolean;
  farmerPayoutAmount?: number;
  platformCommissionAmount?: number;
  settlementStatus?: string;
}> {
  try {
    const resp = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderId: order.orderId,
        listingId: order.listingId,
        cropName: order.cropName,
        imageUrl: order.imageUrl,
        buyerName: order.buyerName,
        buyerEmail: order.buyerEmail,
        buyerPhone: order.buyerPhone,
        farmerId: order.farmerId,
        farmerName: order.farmerName,
        farmerPhone: order.farmerPhone,
        location: order.location,
        quantityKg: order.quantityKg,
        pricePerKg: order.pricePerKg,
        totalPrice: order.totalPrice,
        paymentStatus: order.paymentStatus || "paid",
        paymentRef: order.paymentUtr,
        fulfillment: order.fulfillment,
        note: order.note,
        feedbackCallOptIn: order.feedbackCallOptIn !== false,
        preferredLanguage: order.preferredLanguage || "en-IN",
      }),
    });
    const parsed = await safeParseJsonResponse<{
      ok: boolean;
      farmerPayoutAmount: number;
      platformCommissionAmount: number;
      settlementStatus: string;
    }>(resp);
    return parsed.ok && parsed.data ? parsed.data : { ok: false };
  } catch {
    return { ok: false };
  }
}

export async function triggerOrderDelivered(order: OrderRecord & { farmerId?: string }): Promise<{
  ok: boolean;
  feedbackStatus?: string;
}> {
  try {
    const resp = await fetch(`/api/orders/${encodeURIComponent(order.orderId)}/deliver`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        buyerName: order.buyerName,
        farmerName: order.farmerName,
        cropName: order.cropName,
      }),
    });
    const parsed = await safeParseJsonResponse<{
      ok: boolean;
      feedbackStatus?: string;
    }>(resp);
    return parsed.ok && parsed.data ? parsed.data : { ok: false };
  } catch {
    return { ok: false };
  }
}

export async function submitInAppVoiceFeedback(payload: {
  orderId: string;
  buyerUid?: string;
  buyerName: string;
  farmerId?: string;
  farmerUid?: string;
  farmerName: string;
  cropName: string;
  language: "en-IN" | "hi-IN" | "te-IN";
  transcript: Array<{ question: string; answer: string }>;
  manualRating?: number;
}): Promise<{
  ok: boolean;
  summary?: {
    aiSummary: string;
    satisfactionScore: number;
    receivedSuccessfully: boolean | null;
    qualitySatisfied: boolean | null;
    wasFresh: boolean | null;
    priceReasonable: boolean | null;
    farmerExperience: string;
    wouldPurchaseAgain: boolean | null;
    suggestions: string;
    aiProviderUsed: string;
  };
  error?: string;
}> {
  try {
    const resp = await fetch("/api/feedback/voice-session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const parsed = await safeParseJsonResponse<any>(resp);
    if (!parsed.ok || !parsed.data) {
      return { ok: false, error: parsed.error || "Could not submit voice feedback." };
    }
    return parsed.data;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Network error" };
  }
}
