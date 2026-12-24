import { collection, doc, serverTimestamp, setDoc } from "firebase/firestore";
import {
  CEO_EMAIL,
  type AdminNotification,
  type EmailJsConfig,
  type NotificationDeliveryStatus,
  type NotificationEventType,
} from "../types";
import { escapeHtml, makeSafeId } from "../utils/security";
import {
  getActiveAuthUser,
  getFirebaseState,
  handleFirestoreError,
  OperationType,
} from "./firebaseClient";

export const EMAILJS_CONFIG_KEY = "happyfarm_emailjs_config_v1";

export function loadEmailJsConfig(): EmailJsConfig {
  try {
    const raw = window.localStorage.getItem(EMAILJS_CONFIG_KEY);
    if (!raw) return { serviceId: "", templateId: "", publicKey: "" };
    const parsed = JSON.parse(raw) as Partial<EmailJsConfig>;
    return {
      serviceId: (parsed.serviceId || "").trim(),
      templateId: (parsed.templateId || "").trim(),
      publicKey: (parsed.publicKey || "").trim(),
    };
  } catch {
    return { serviceId: "", templateId: "", publicKey: "" };
  }
}

export function saveEmailJsConfig(cfg: EmailJsConfig): void {
  try {
    window.localStorage.setItem(EMAILJS_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage errors
  }
}

export function isEmailJsConfigured(cfg: EmailJsConfig): boolean {
  return Boolean(cfg.serviceId && cfg.templateId && cfg.publicKey);
}

const EVENT_LABELS: Record<NotificationEventType, string> = {
  farmer_registered: "New Farmer Registered",
  farmer_login: "Farmer Logged In",
  buyer_registered: "New Buyer Registered",
  buyer_login: "Buyer Logged In",
  phone_link_requested: "Phone Camera Link Sent",
  listing_verified: "AI-Verified Listing Uploaded",
  photo_rejected: "Blurry / Rejected Photo Alert",
  order_created: "New Buyer Order Placed",
  chat_message: "New Farmer-Buyer Chat",
};

export interface DispatchEmailAlertInput {
  eventType: NotificationEventType;
  subject: string;
  summary: string;
  details: Record<string, string | number | undefined>;
  recipientEmail?: string;
  actorUid?: string;
}

export async function dispatchAdminEmailAlert(
  input: DispatchEmailAlertInput
): Promise<AdminNotification> {
  const notificationId = makeSafeId("ntf");
  const timestamp = new Date().toISOString();
  const recipient = input.recipientEmail || CEO_EMAIL;
  const authUser = getActiveAuthUser();
  const actorUid = input.actorUid || authUser?.uid || "local-preview";
  const emailJsCfg = loadEmailJsConfig();

  const detailEntries = Object.entries(input.details).filter(
    ([, value]) => value !== undefined && String(value).trim() !== ""
  );
  const bodyText = `${input.summary}\n\n${detailEntries
    .map(([label, value]) => `${label}: ${value}`)
    .join("\n")}`;

  const detailRowsHtml = detailEntries
    .map(
      ([label, value]) =>
        `<tr><td style="padding:6px 10px;border-bottom:1px solid #e5e0d5;color:#506154;font-weight:600;">${escapeHtml(
          label
        )}</td><td style="padding:6px 10px;border-bottom:1px solid #e5e0d5;color:#17261a;">${escapeHtml(
          String(value)
        )}</td></tr>`
    )
    .join("");

  const safeSubject = `[HappyFarm] ${input.subject}`.slice(0, 190);
  const safeHtml = `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;border:1px solid #e5e0d5;border-radius:12px;overflow:hidden;"><div style="background:#1B5E20;color:#fff;padding:16px 20px;"><h2 style="margin:0;font-size:18px;">HappyFarm CEO Alert</h2><p style="margin:4px 0 0;font-size:12px;opacity:0.9;">${escapeHtml(
    EVENT_LABELS[input.eventType]
  )}</p></div><div style="padding:18px 20px;background:#ffffff;"><p style="margin:0 0 12px;color:#17261a;font-size:14px;">${escapeHtml(
    input.summary
  )}</p><table style="width:100%;border-collapse:collapse;font-size:13px;">${detailRowsHtml}</table></div></div>`.slice(
    0,
    4900
  );

  let deliveryStatus: NotificationDeliveryStatus = "logged_preview";
  let channel = "Queued - Connect EmailJS Key";

  // 1. Live EmailJS dispatch if configured
  if (isEmailJsConfigured(emailJsCfg)) {
    try {
      const resp = await fetch("https://api.emailjs.com/api/v1.0/email/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          service_id: emailJsCfg.serviceId,
          template_id: emailJsCfg.templateId,
          user_id: emailJsCfg.publicKey,
          template_params: {
            to_email: recipient,
            subject: safeSubject,
            event_type: EVENT_LABELS[input.eventType],
            summary: input.summary,
            message: bodyText,
          },
        }),
      });
      if (resp.ok) {
        deliveryStatus = "sent_emailjs";
        channel = "Sent via EmailJS";
      } else {
        deliveryStatus = "failed";
        channel = `EmailJS Error (${resp.status})`;
      }
    } catch {
      deliveryStatus = "failed";
      channel = "EmailJS Network Error";
    }
  }

  // 2. Queue to Firestore `mail` & `admin_notifications` for CEO alerts when signed in
  const { db } = getFirebaseState();
  if (db && authUser?.emailVerified && recipient === CEO_EMAIL) {
    try {
      await setDoc(doc(collection(db, "mail"), makeSafeId("mail")), {
        to: CEO_EMAIL,
        actorUid: authUser.uid,
        message: { subject: safeSubject, html: safeHtml },
        createdAt: serverTimestamp(),
      });
      if (deliveryStatus === "logged_preview") {
        deliveryStatus = "queued_firestore_mail";
        channel = "Queued in Firestore mail";
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, "mail");
      } catch {
        // Ignore non-fatal queue error
      }
    }

    try {
      await setDoc(doc(collection(db, "admin_notifications"), notificationId), {
        notificationId,
        eventType: input.eventType,
        summary: input.summary.slice(0, 490),
        recipientEmail: CEO_EMAIL,
        deliveryStatus,
        channel: channel.slice(0, 60),
        actorUid: authUser.uid,
        timestamp: serverTimestamp(),
      });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, "admin_notifications");
      } catch {
        // Ignore non-fatal log error
      }
    }
  }

  return {
    notificationId,
    eventType: input.eventType,
    subject: safeSubject,
    summary: input.summary,
    bodyText,
    recipientEmail: recipient,
    deliveryStatus,
    channel,
    actorUid,
    timestamp,
  };
}

export function getEventLabel(eventType: NotificationEventType): string {
  return EVENT_LABELS[eventType];
}
