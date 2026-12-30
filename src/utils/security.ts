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

export function validatePasswordStrength(password: string): {
  valid: boolean;
  message?: string;
} {
  if (!password || password.length < 8) {
    return { valid: false, message: "Password must be at least 8 characters long." };
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return {
      valid: false,
      message: "Password must include uppercase, lowercase, and at least one number.",
    };
  }
  return { valid: true };
}

export const ALLOWED_UPLOAD_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);
export const MAX_UPLOAD_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB before compression

export function validateImageFile(file: { type?: string; size?: number; name?: string }): {
  valid: boolean;
  error?: string;
} {
  const mime = (file.type || "").trim().toLowerCase();
  if (!mime || !ALLOWED_UPLOAD_IMAGE_MIMES.has(mime)) {
    return {
      valid: false,
      error: "Please select a valid image file (JPEG, PNG, WebP, or GIF).",
    };
  }
  if (typeof file.size === "number" && file.size > MAX_UPLOAD_IMAGE_BYTES) {
    return {
      valid: false,
      error: "Image file is too large (max 10 MB). Please pick a smaller photo.",
    };
  }
  if (typeof file.size === "number" && file.size < 100) {
    return {
      valid: false,
      error: "The selected image file appears empty or corrupted.",
    };
  }
  return { valid: true };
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
 * Returns empty string if no valid farmer UPI handle/phone is provided so callers
 * NEVER silently route buyer funds to a hardcoded placeholder address.
 */
export function normalizeUpiAddress(raw: string, fallback = ""): string {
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
  if (!safePa) return "";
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
 * Calculates exact 95% Farmer / 5% Platform commission split with zero rounding drift.
 */
export function calculateSplitPayment(totalAmount: number): {
  totalAmount: number;
  farmerShare95: number;
  platformCommission5: number;
} {
  const total = Math.max(0, Math.round(totalAmount * 100) / 100);
  const commission = Math.round(total * 0.05 * 100) / 100;
  const farmer = Math.round((total - commission) * 100) / 100;
  return {
    totalAmount: total,
    farmerShare95: farmer,
    platformCommission5: commission,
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
 * Compresses & resizes any image data URL on an HTML5 <canvas> to a max width
 * (default 800px) and JPEG quality (default 0.75) so payloads stay ~80-120KB
 * and never trigger Vercel's body-size limit or 10-second function timeout.
 */
export function compressImageForAI(
  sourceDataUrl: string,
  maxWidth = 800,
  quality = 0.75
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxWidth) {
        height = Math.round((height * maxWidth) / width);
        width = maxWidth;
      }
      if (height > maxWidth * 1.25) {
        const scale = (maxWidth * 1.25) / height;
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, width);
      canvas.height = Math.max(1, height);
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(sourceDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => resolve(sourceDataUrl);
    img.src = sourceDataUrl;
  });
}

/**
 * Prepares a clean, resized JPEG version of a captured/uploaded produce photo
 * for Gemini Vision analysis (max width 800px, quality 0.75, no watermark).
 */
export function prepareCleanImageForAI(
  sourceDataUrl: string,
  maxDim = 800
): Promise<string> {
  return compressImageForAI(sourceDataUrl, maxDim, 0.75);
}

/**
 * Safely extracts a readable error message from strings, Error instances,
 * flat API errors ({ error: "..." }), nested JSON errors (e.g. Gemini REST
 * { error: { code, message, status } }), or error arrays.
 * Guarantees users NEVER see "[object Object]".
 */
export function extractReadableErrorMessage(
  value: unknown,
  fallback = "An unexpected error occurred. Please try again."
): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || trimmed === "[object Object]") return fallback;
    return trimmed;
  }

  if (value instanceof Error) {
    const msg = (value.message || "").trim();
    if (!msg || msg === "[object Object]") return fallback;
    return msg;
  }

  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;

    // Nested `error` object or string (e.g. Google Gemini { error: { message, status } })
    if ("error" in obj && obj.error !== undefined && obj.error !== null) {
      if (typeof obj.error === "string" && obj.error.trim() && obj.error.trim() !== "[object Object]") {
        return obj.error.trim();
      }
      if (typeof obj.error === "object") {
        const inner = obj.error as Record<string, unknown>;
        if (typeof inner.message === "string" && inner.message.trim()) {
          const codeTag = inner.status || inner.code;
          return codeTag
            ? `${inner.message.trim()} (${String(codeTag)})`
            : inner.message.trim();
        }
        return extractReadableErrorMessage(inner, fallback);
      }
    }

    if (typeof obj.message === "string" && obj.message.trim() && obj.message.trim() !== "[object Object]") {
      return obj.message.trim();
    }

    if (typeof obj.detail === "string" && obj.detail.trim()) {
      return obj.detail.trim();
    }

    if (Array.isArray(obj.errors) && obj.errors.length > 0) {
      return extractReadableErrorMessage(obj.errors[0], fallback);
    }

    try {
      const json = JSON.stringify(obj);
      if (json && json !== "{}" && json !== "[]") {
        return json.slice(0, 260);
      }
    } catch {
      // Ignore circular reference errors
    }
  }

  return fallback;
}

/**
 * Safely reads a Fetch Response as text before JSON.parse so plain-text / HTML
 * error responses (like Vercel's 404 "The page could not be found") never crash
 * the UI with SyntaxError: Unexpected token 'T' and nested JSON errors never
 * render as "[object Object]".
 */
export async function safeParseJsonResponse<T = any>(
  response: Response
): Promise<{ ok: boolean; status: number; data: T | null; rawText: string; error?: string }> {
  const rawText = await response.text();
  let data: T | null = null;
  let parseError: string | undefined;

  if (rawText.trim()) {
    try {
      data = JSON.parse(rawText) as T;
    } catch {
      parseError = rawText.trim().slice(0, 180);
    }
  }

  if (!response.ok) {
    const serverMsg = data
      ? extractReadableErrorMessage(data, "")
      : "";
    return {
      ok: false,
      status: response.status,
      data,
      rawText,
      error: serverMsg || parseError || `Server returned HTTP ${response.status}`,
    };
  }

  if (!data && parseError) {
    return {
      ok: false,
      status: response.status,
      data: null,
      rawText,
      error: `Unexpected non-JSON response: ${parseError}`,
    };
  }

  return { ok: true, status: response.status, data, rawText };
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
