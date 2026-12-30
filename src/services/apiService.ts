import type { OrderRecord } from "../types";
import { safeParseJsonResponse } from "../utils/security";
import { getAccessToken } from "./supabaseClient";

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

async function buildJsonHeaders(includeAuth = true): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (includeAuth) {
    const token = await getAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }
  return headers;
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
    const headers = await buildJsonHeaders(true);
    if (!headers.Authorization) return;
    await fetch("/api/events/notify", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking background notification dispatch
  }
}

export async function submitServerOrder(
  order: OrderRecord & { farmerId?: string; idempotencyKey?: string }
): Promise<{
  ok: boolean;
  orderId?: string;
  unitPrice?: number;
  totalAmount?: number;
  farmerPayoutAmount?: number;
  platformCommissionAmount?: number;
  paymentStatus?: OrderRecord["paymentStatus"];
  settlementStatus?: string;
  remainingQuantityKg?: number;
  productStatus?: "active" | "sold_out";
  error?: string;
}> {
  try {
    const headers = await buildJsonHeaders(true);
    const resp = await fetch("/api/orders", {
      method: "POST",
      headers,
      body: JSON.stringify({
        orderId: order.orderId,
        idempotencyKey: order.idempotencyKey,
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
        paymentRef: order.paymentUtr,
        fulfillment: order.fulfillment,
        note: order.note,
        feedbackCallOptIn: order.feedbackCallOptIn !== false,
        preferredLanguage: order.preferredLanguage || "en-IN",
      }),
    });
    const parsed = await safeParseJsonResponse<{
      ok: boolean;
      orderId?: string;
      unitPrice?: number;
      totalAmount?: number;
      farmerPayoutAmount?: number;
      platformCommissionAmount?: number;
      paymentStatus?: OrderRecord["paymentStatus"];
      settlementStatus?: string;
      remainingQuantityKg?: number;
      productStatus?: "active" | "sold_out";
      error?: string;
    }>(resp);
    if (!parsed.ok || !parsed.data) {
      return { ok: false, error: parsed.error || "Could not place order on server." };
    }
    return parsed.data;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Network error placing order." };
  }
}

export async function triggerOrderDelivered(order: OrderRecord & { farmerId?: string }): Promise<{
  ok: boolean;
  feedbackStatus?: string;
  error?: string;
}> {
  try {
    const headers = await buildJsonHeaders(true);
    const resp = await fetch(`/api/orders/${encodeURIComponent(order.orderId)}/deliver`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        buyerName: order.buyerName,
        farmerName: order.farmerName,
        cropName: order.cropName,
      }),
    });
    const parsed = await safeParseJsonResponse<{
      ok: boolean;
      feedbackStatus?: string;
      error?: string;
    }>(resp);
    if (!parsed.ok || !parsed.data) {
      return { ok: false, error: parsed.error || "Could not mark order delivered." };
    }
    return parsed.data;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Network error updating order." };
  }
}

export async function cancelServerOrder(
  orderId: string,
  reason?: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const headers = await buildJsonHeaders(true);
    const resp = await fetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: "POST",
      headers,
      body: JSON.stringify({ reason: reason || "Cancelled by participant" }),
    });
    const parsed = await safeParseJsonResponse<{ ok: boolean; error?: string }>(resp);
    if (!parsed.ok || !parsed.data) {
      return { ok: false, error: parsed.error || "Could not cancel order." };
    }
    return parsed.data;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Network error cancelling order." };
  }
}

export async function createCaptureSessionApi(farmerName: string): Promise<{
  ok: boolean;
  sessionId?: string;
  token?: string;
  expiresAt?: string;
  error?: string;
}> {
  try {
    const headers = await buildJsonHeaders(true);
    const resp = await fetch("/api/capture-sessions", {
      method: "POST",
      headers,
      body: JSON.stringify({ farmerName }),
    });
    const parsed = await safeParseJsonResponse<{
      sessionId: string;
      token: string;
      expiresAt: string;
      error?: string;
    }>(resp);
    if (!parsed.ok || !parsed.data?.sessionId || !parsed.data?.token) {
      return { ok: false, error: parsed.error || "Could not create QR capture session." };
    }
    return {
      ok: true,
      sessionId: parsed.data.sessionId,
      token: parsed.data.token,
      expiresAt: parsed.data.expiresAt,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Network error creating QR session." };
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
    const headers = await buildJsonHeaders(true);
    const resp = await fetch("/api/feedback/voice-session", {
      method: "POST",
      headers,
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
