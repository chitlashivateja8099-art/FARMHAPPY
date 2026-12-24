export function normalizeDigits(input: string): string {
  return input.replace(/\D/g, "");
}

export function isValidIndianPhone(input: string): boolean {
  return /^[0-9]{10}$/.test(normalizeDigits(input));
}

export function isValidAadhaar(input: string): boolean {
  return /^[0-9]{12}$/.test(normalizeDigits(input));
}

export function isValidEmail(input: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.trim());
}

/**
 * Masks the first 8 digits of a 12-digit Aadhaar number -> XXXX-XXXX-1234.
 * Raw 12-digit Aadhaar numbers are never stored or displayed.
 */
export function maskAadhaar(input: string): string {
  const digits = normalizeDigits(input);
  if (digits.length !== 12) return "XXXX-XXXX-0000";
  return `XXXX-XXXX-${digits.slice(8)}`;
}

export async function sha256Hex(value: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(`happyfarm_v1:${value}`);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const bytes = Array.from(new Uint8Array(hashBuffer));
  return bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8).replace(/[^a-zA-Z0-9]/g, "x");
  return `${prefix}-${Date.now()}-${rand}`;
}

/**
 * Builds a safe Gmail compose fallback link (never allows javascript: URLs).
 */
export function buildGmailComposeUrl(to: string, subject: string, body: string): string {
  const params = new URLSearchParams({
    view: "cm",
    fs: "1",
    to: to.trim(),
    su: subject.slice(0, 180),
    body: body.slice(0, 1500),
  });
  return `https://mail.google.com/mail/?${params.toString()}`;
}

/**
 * Normalizes a UPI ID or 10-digit mobile number into a valid UPI VPA string.
 */
export function normalizeUpiAddress(raw: string, fallback = "8099008099@upi"): string {
  const cleaned = (raw || "").trim().replace(/\s+/g, "");
  if (/^[a-zA-Z0-9._\-]{2,64}@[a-zA-Z0-9.\-]{2,32}$/.test(cleaned)) {
    return cleaned;
  }
  const digits = normalizeDigits(cleaned);
  if (digits.length === 10) {
    return `${digits}@upi`;
  }
  if (digits.length === 12 && digits.startsWith("91")) {
    return `${digits.slice(2)}@upi`;
  }
  return fallback;
}

/**
 * Safely builds a mobile UPI payment deep-link (upi://pay?...).
 */
export function buildUpiPaymentUrl(
  pa: string,
  pn: string,
  amount: number,
  note: string
): string {
  const safePa = normalizeUpiAddress(pa);
  const safeAmount = Math.max(0.01, Number(amount) || 0).toFixed(2);
  const params = new URLSearchParams({
    pa: safePa,
    pn: (pn || "HappyFarm").trim().slice(0, 50),
    am: safeAmount,
    cu: "INR",
    tn: (note || "HappyFarm Order").trim().slice(0, 60),
  });
  return `upi://pay?${params.toString()}`;
}

/**
 * Calculates exact 95% Farmer / 5% CEO split with zero rounding drift.
 */
export function calculateSplitPayment(totalAmount: number): {
  totalAmount: number;
  farmerShare95: number;
  ceoCommission5: number;
} {
  const total = Math.max(0, Math.round(totalAmount * 100) / 100);
  const ceo = Math.round(total * 0.05 * 100) / 100;
  const farmer = Math.round((total - ceo) * 100) / 100;
  return {
    totalAmount: total,
    farmerShare95: farmer,
    ceoCommission5: ceo,
  };
}

export function formatInr(amount: number): string {
  const val = Number.isFinite(amount) ? amount : 0;
  const isWhole = Math.abs(val - Math.round(val)) < 0.005;
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  })}`;
}

/**
 * Prepares a clean, resized JPEG version of a captured/uploaded produce photo
 * for Gemini Vision analysis (without any text watermark overlay).
 */
export function prepareCleanImageForAI(
  sourceDataUrl: string,
  maxDim = 1280
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(sourceDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL("image/jpeg", 0.9));
    };
    img.onerror = () => resolve(sourceDataUrl);
    img.src = sourceDataUrl;
  });
}

/**
 * Stamps the bottom of a captured/uploaded produce photo via HTML5 <canvas>:
 * "HappyFarm Verified | Farmer: [Name] | Email: [Farmer Email] | [Date & Time]"
 */
export function stampPhotoWithWatermark(
  sourceDataUrl: string,
  farmerName: string,
  farmerEmail: string,
  maxDim = 1280
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(sourceDataUrl);
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);

      const barHeight = Math.max(40, Math.round(height * 0.085));
      ctx.fillStyle = "rgba(20, 42, 24, 0.84)";
      ctx.fillRect(0, height - barHeight, width, barHeight);

      // Thin leaf-green top accent line on watermark strip
      ctx.fillStyle = "#4CAF50";
      ctx.fillRect(0, height - barHeight, width, Math.max(2, Math.round(barHeight * 0.06)));

      const timestamp = new Date().toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });

      const stampText = `HappyFarm Verified  |  Farmer: ${farmerName}  |  Email: ${farmerEmail || "verified"}  |  ${timestamp}`;
      let fontSize = Math.max(12, Math.round(barHeight * 0.34));
      ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
      const maxTextWidth = width - 28;
      while (ctx.measureText(stampText).width > maxTextWidth && fontSize > 10) {
        fontSize -= 1;
        ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
      }

      ctx.fillStyle = "#FFFFFF";
      ctx.textBaseline = "middle";
      ctx.fillText(stampText, 14, height - barHeight / 2 + 1, maxTextWidth);

      resolve(canvas.toDataURL("image/jpeg", 0.88));
    };
    img.onerror = () => resolve(sourceDataUrl);
    img.src = sourceDataUrl;
  });
}
