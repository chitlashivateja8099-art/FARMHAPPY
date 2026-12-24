import type { CeoPaymentConfig } from "../types";

const CEO_PAYMENT_KEY = "happyfarm_ceo_payment_cfg_v1";

export const DEFAULT_CEO_PAYMENT_CONFIG: CeoPaymentConfig = {
  upiId: "8099008099@upi",
  accountName: "HappyFarm CEO",
};

export function loadCeoPaymentConfig(): CeoPaymentConfig {
  try {
    const raw = window.localStorage.getItem(CEO_PAYMENT_KEY);
    if (!raw) return DEFAULT_CEO_PAYMENT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<CeoPaymentConfig>;
    return {
      upiId: typeof parsed.upiId === "string" && parsed.upiId.trim()
        ? parsed.upiId.trim()
        : DEFAULT_CEO_PAYMENT_CONFIG.upiId,
      accountName: typeof parsed.accountName === "string" && parsed.accountName.trim()
        ? parsed.accountName.trim()
        : DEFAULT_CEO_PAYMENT_CONFIG.accountName,
    };
  } catch {
    return DEFAULT_CEO_PAYMENT_CONFIG;
  }
}

export function saveCeoPaymentConfig(cfg: CeoPaymentConfig): void {
  try {
    window.localStorage.setItem(CEO_PAYMENT_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage errors
  }
}
