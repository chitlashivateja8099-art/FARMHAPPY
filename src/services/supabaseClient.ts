import {
  createClient,
  type EmailOtpType,
  type Session,
  type SupabaseClient,
  type User,
} from "@supabase/supabase-js";
import type { BuyerProfile, FarmerProfile } from "../types";

const VITE_ENV = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;

const SUPABASE_URL = (VITE_ENV?.VITE_SUPABASE_URL || "").trim();

const SUPABASE_ANON_KEY = (
  VITE_ENV?.VITE_SUPABASE_ANON_KEY ||
  VITE_ENV?.VITE_SUPABASE_PUBLISHABLE_KEY ||
  ""
).trim();

export const PRODUCTION_SITE_URL = "https://farmhappy.vercel.app";
export const AUTH_CALLBACK_PATH = "/auth/callback";
export const PENDING_ROLE_KEY = "happyfarm_pending_auth_role";

/**
 * Returns the canonical Supabase auth callback redirect URL.
 * - Uses VITE_AUTH_REDIRECT_URL if explicitly provided.
 * - On localhost/127.0.0.1, stays on the local origin so local dev works.
 * - On deployed domains (including farmhappy.vercel.app), redirects to
 *   https://farmhappy.vercel.app/auth/callback.
 */
export function getAuthCallbackUrl(): string {
  const explicit = (VITE_ENV?.VITE_AUTH_REDIRECT_URL || "").trim();
  if (explicit) return explicit;

  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host === "localhost" || host === "127.0.0.1") {
      return `${window.location.origin}${AUTH_CALLBACK_PATH}`;
    }
    const configuredSite = (VITE_ENV?.VITE_SITE_URL || PRODUCTION_SITE_URL).replace(/\/+$/, "");
    return `${configuredSite}${AUTH_CALLBACK_PATH}`;
  }

  return `${PRODUCTION_SITE_URL}${AUTH_CALLBACK_PATH}`;
}

export function setPendingAuthRole(role: "farmer" | "buyer"): void {
  try {
    window.localStorage.setItem(PENDING_ROLE_KEY, role);
  } catch {
    // Ignore storage errors
  }
}

export function getPendingAuthRole(): "farmer" | "buyer" | null {
  try {
    const v = window.localStorage.getItem(PENDING_ROLE_KEY);
    return v === "farmer" || v === "buyer" ? v : null;
  } catch {
    return null;
  }
}

export function clearPendingAuthRole(): void {
  try {
    window.localStorage.removeItem(PENDING_ROLE_KEY);
  } catch {
    // Ignore storage errors
  }
}

let client: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

/**
 * Centralized frontend Supabase client using ONLY the public anon key.
 * NEVER expose SUPABASE_SERVICE_ROLE_KEY in frontend code.
 *
 * `detectSessionInUrl: false` is set intentionally so our dedicated
 * `/auth/callback` handler processes PKCE codes, token_hash OTP links,
 * and hash tokens deterministically without double-exchange race conditions.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        flowType: "pkce",
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    });
  }
  return client;
}

export function getSupabaseStatus(): {
  configured: boolean;
  url: string;
} {
  return {
    configured: isSupabaseConfigured(),
    url: SUPABASE_URL ? SUPABASE_URL.replace(/^https?:\/\//, "").split(".")[0] : "",
  };
}

export const ACTUAL_PRODUCT_COLUMNS =
  "id, title, name, category, price, unit, quantity, description, location, image_url, seller_id, status, created_at, updated_at";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): boolean {
  return Boolean(value && UUID_REGEX.test(value.trim()));
}

export function isSchemaError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code || "";
  const msg = error.message || "";
  return (
    code === "42703" || // undefined_column
    code === "42P01" || // undefined_table
    code === "PGRST205" || // table not found in schema cache
    code === "PGRST204" || // column not found in schema cache
    /does not exist|could not find the (table|column)/i.test(msg)
  );
}

/**
 * Performs an actual live PostgreSQL query to verify Supabase connectivity & schema.
 * Isolates single-table/column errors so one query mismatch does not falsely mark
 * the entire Supabase connection as broken.
 */
export async function testSupabaseConnection(): Promise<{
  ok: boolean;
  state: "connected" | "error" | "not_configured";
  message: string;
  tableMissing?: boolean;
  warnings?: string[];
}> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      state: "not_configured",
      message: "Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to root .env",
    };
  }
  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      ok: false,
      state: "error",
      message: "Failed to initialize Supabase client.",
    };
  }

  const warnings: string[] = [];
  let reachable = false;
  let tableMissing = false;

  // Probe actual `products` table primary key column (`id`, NOT `listing_id`)
  try {
    const { error } = await supabase.from("products").select("id").limit(1);
    if (!error) {
      reachable = true;
    } else if (isSchemaError(error)) {
      tableMissing = error.code === "42P01" || error.code === "PGRST205";
      warnings.push(`products query issue (${error.code || "schema"}): ${error.message}`);
    } else {
      return {
        ok: false,
        state: "error",
        message: error.message || "Supabase query error",
      };
    }
  } catch (err) {
    return {
      ok: false,
      state: "error",
      message: err instanceof Error ? err.message : "Network error reaching Supabase",
    };
  }

  // Fallback reachability probe on `listings.id` so a single table/column issue
  // doesn't falsely report the entire Supabase database as disconnected.
  if (!reachable) {
    try {
      const { error } = await supabase.from("listings").select("id").limit(1);
      if (!error) {
        reachable = true;
      } else if (isSchemaError(error)) {
        warnings.push(`listings query issue (${error.code || "schema"}): ${error.message}`);
      } else {
        return {
          ok: false,
          state: "error",
          message: error.message || "Supabase query error",
        };
      }
    } catch (err) {
      return {
        ok: false,
        state: "error",
        message: err instanceof Error ? err.message : "Network error reaching Supabase",
      };
    }
  }

  if (reachable) {
    return {
      ok: true,
      state: "connected",
      tableMissing,
      warnings: warnings.length > 0 ? warnings : undefined,
      message:
        warnings.length > 0
          ? `Connected to Supabase PostgreSQL (${warnings.join(" | ")})`
          : "Connected to Supabase PostgreSQL",
    };
  }

  return {
    ok: false,
    state: "error",
    tableMissing,
    warnings,
    message:
      warnings.join(" | ") ||
      "Connected to Supabase project, but expected tables were not found — run supabase/migrations/002_align_with_existing_products.sql.",
  };
}

export interface SignUpResult {
  user: User | null;
  session: Session | null;
  needsEmailConfirmation: boolean;
  needsPhoneVerification?: boolean;
  phoneE164?: string;
}

/**
 * Normalizes a 10-digit Indian mobile number (or E.164 string) to E.164 format (+91XXXXXXXXXX).
 */
export function normalizeIndianPhoneToE164(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `+91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]/.test(digits.slice(2))) {
    return `+${digits}`;
  }
  if (String(raw || "").trim().startsWith("+") && digits.length >= 10 && digits.length <= 15) {
    return `+${digits}`;
  }
  return "";
}

export function formatMaskedPhone(e164: string): string {
  const digits = e164.replace(/\D/g, "");
  if (digits.length >= 10) {
    const last4 = digits.slice(-4);
    const prefix = digits.startsWith("91") && digits.length === 12 ? "+91 " : "+";
    return `${prefix}••••••${last4}`;
  }
  return e164;
}

function mapPhoneAuthError(rawMessage: string, rawCode?: string): string {
  const msg = (rawMessage || "").toLowerCase();
  const code = (rawCode || "").toLowerCase();

  if (
    code === "phone_provider_disabled" ||
    msg.includes("phone logins are disabled") ||
    msg.includes("sms provider") ||
    msg.includes("unsupported phone provider") ||
    msg.includes("twilio") && msg.includes("missing")
  ) {
    return "SMS OTP provider is not enabled in Supabase yet. Enable Phone Auth and configure a free-tier SMS provider or Send SMS Hook in Supabase Dashboard -> Authentication -> Providers -> Phone.";
  }
  if (msg.includes("invalid api key") || msg.includes("authenticate") || code === "sms_send_failed") {
    return "SMS gateway could not send the OTP. Verify the SMS provider credentials in Supabase Auth settings.";
  }
  if (code === "over_sms_send_rate_limit" || msg.includes("rate limit") || msg.includes("security purposes") || msg.includes("too many")) {
    return "Too many OTP requests. Please wait 60 seconds before requesting another SMS code.";
  }
  if (code === "otp_expired" || msg.includes("expired") || msg.includes("invalid")) {
    return "Incorrect or expired OTP code. Please check the 6-digit SMS code or tap Resend OTP for a new code.";
  }
  if (code === "phone_not_confirmed" || msg.includes("phone not confirmed")) {
    return "Your mobile number is not verified yet. Tap 'Verify Mobile with OTP' below to enter your SMS code.";
  }
  if (code === "user_already_exists" || msg.includes("already registered") || msg.includes("already exists")) {
    return "An account with this mobile number already exists. Please switch to Sign In.";
  }
  return rawMessage || "Phone authentication request failed.";
}

/**
 * Registers a Farmer or Buyer using Supabase Phone Auth (+91 E.164 SMS OTP).
 * Stores email address in `user_metadata.email` as an unverified account detail —
 * NEVER sends a clickable email confirmation link and NEVER falsely marks email verified.
 */
export async function signUpWithPhoneAndPassword(
  rawPhone: string,
  password: string,
  metadata: {
    full_name: string;
    email: string;
    role: "farmer" | "buyer";
    location?: string;
    aadhaar_masked?: string;
    aadhaar_hash?: string;
  }
): Promise<SignUpResult> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase is not configured.");

  const phoneE164 = normalizeIndianPhoneToE164(rawPhone);
  if (!phoneE164) {
    throw new Error("Please enter a valid 10-digit Indian mobile number.");
  }
  if (!password || password.length < 6) {
    throw new Error("Password must be at least 6 characters.");
  }

  setPendingAuthRole(metadata.role);

  const { data, error } = await supabase.auth.signUp({
    phone: phoneE164,
    password,
    options: {
      channel: "sms",
      data: {
        ...metadata,
        email: metadata.email.trim().toLowerCase(),
        phone_number: phoneE164,
        email_verified_by_app: false,
      },
    },
  });

  if (error) {
    throw new Error(mapPhoneAuthError(error.message, error.code));
  }

  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new Error("An account with this mobile number already exists. Please switch to Sign In.");
  }

  return {
    user: data.user ?? null,
    session: data.session ?? null,
    needsEmailConfirmation: false,
    needsPhoneVerification: !data.session,
    phoneE164,
  };
}

export async function signInWithPhoneAndPassword(rawPhone: string, password: string): Promise<User> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase is not configured.");
  const phoneE164 = normalizeIndianPhoneToE164(rawPhone);
  if (!phoneE164) {
    throw new Error("Please enter a valid 10-digit Indian mobile number.");
  }
  const { data, error } = await supabase.auth.signInWithPassword({
    phone: phoneE164,
    password,
  });
  if (error || !data.user) {
    throw new Error(mapPhoneAuthError(error?.message || "Unable to sign in.", error?.code));
  }
  return data.user;
}

/**
 * Verifies the 6-digit SMS OTP generated and validated securely by Supabase Auth.
 * Marks the user's phone number as verified and establishes a persistent session.
 */
export async function verifyPhoneSmsOtp(
  rawPhone: string,
  rawToken: string
): Promise<{ user: User; session: Session | null }> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase is not configured.");

  const phoneE164 = normalizeIndianPhoneToE164(rawPhone);
  const token = rawToken.replace(/\D/g, "");

  if (!phoneE164) {
    throw new Error("Invalid mobile number.");
  }
  if (token.length !== 6) {
    throw new Error("Please enter the 6-digit OTP sent to your mobile number.");
  }

  const { data, error } = await supabase.auth.verifyOtp({
    phone: phoneE164,
    token,
    type: "sms",
  });

  if (error) {
    throw new Error(mapPhoneAuthError(error.message, error.code));
  }

  const verifiedUser = data.session?.user || data.user;
  if (!verifiedUser) {
    throw new Error("OTP verification did not return a user session. Please try again.");
  }

  clearPendingAuthRole();
  return {
    user: verifiedUser,
    session: data.session ?? null,
  };
}

export async function resendPhoneSmsOtp(rawPhone: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase is not configured.");

  const phoneE164 = normalizeIndianPhoneToE164(rawPhone);
  if (!phoneE164) {
    throw new Error("Please enter a valid 10-digit Indian mobile number.");
  }

  const { error } = await supabase.auth.resend({
    type: "sms",
    phone: phoneE164,
  });

  if (error) {
    throw new Error(mapPhoneAuthError(error.message, error.code));
  }
}

export async function signInWithEmailPassword(email: string, password: string): Promise<User> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.");
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) throw new Error(error?.message || "Unable to sign in.");
  return data.user;
}

export async function signUpWithEmailPassword(
  email: string,
  password: string,
  metadata: {
    full_name: string;
    role: "farmer" | "buyer";
    phone_number?: string;
    location?: string;
    aadhaar_masked?: string;
    aadhaar_hash?: string;
  }
): Promise<SignUpResult> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase is not configured.");
  setPendingAuthRole(metadata.role);

  // NOTE: Intentionally omit `emailRedirectTo` because HappyFarm uses
  // in-app Email OTP verification ({{ .Token }} in Supabase Confirm signup template).
  const { data, error } = await supabase.auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    options: {
      data: metadata,
    },
  });
  if (error) {
    if (/rate limit|too many requests|for security purposes/i.test(error.message)) {
      throw new Error(
        "Too many verification emails requested. Please wait 60 seconds before trying again."
      );
    }
    throw new Error(error.message);
  }

  // Supabase returns an empty identities array when email already exists and confirm-email is ON
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new Error(
      "An account with this email already exists. Please switch to Sign In or verify with a new OTP code."
    );
  }

  return {
    user: data.user ?? null,
    session: data.session ?? null,
    needsEmailConfirmation: !data.session,
  };
}

/**
 * Verifies a 6-digit (or 6–8 digit, depending on Supabase Auth OTP length setting)
 * email confirmation code entered inside HappyFarm.
 */
export async function verifySignupEmailOtp(
  email: string,
  rawToken: string
): Promise<{ user: User; session: Session | null }> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase is not configured.");

  const normalizedEmail = email.trim().toLowerCase();
  const token = rawToken.replace(/\D/g, "");

  if (!normalizedEmail || !normalizedEmail.includes("@")) {
    throw new Error("A valid registered email address is required.");
  }
  if (token.length < 6 || token.length > 8) {
    throw new Error("Please enter the 6-digit verification code sent to your email.");
  }

  const { data, error } = await supabase.auth.verifyOtp({
    email: normalizedEmail,
    token,
    type: "signup",
  });

  if (error) {
    const code = (error.code || "").toLowerCase();
    const msg = (error.message || "").toLowerCase();
    if (code === "otp_expired" || msg.includes("expired") || msg.includes("invalid")) {
      throw new Error(
        "Incorrect or expired verification code. Please check the digits in your latest email, or tap Resend OTP for a new code."
      );
    }
    if (msg.includes("rate limit") || msg.includes("too many")) {
      throw new Error("Too many verification attempts. Please wait a minute and try again.");
    }
    throw new Error(error.message || "Could not verify the OTP code.");
  }

  const verifiedUser = data.session?.user || data.user;
  if (!verifiedUser) {
    throw new Error("Verification did not return a user account. Please try again.");
  }

  clearPendingAuthRole();
  return {
    user: verifiedUser,
    session: data.session ?? null,
  };
}

/**
 * Requests a fresh email OTP code for a pending signup without sending a redirect URL.
 */
export async function resendSignupEmailOtp(email: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase is not configured.");

  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes("@")) {
    throw new Error("Please enter a valid email address.");
  }

  const { error } = await supabase.auth.resend({
    type: "signup",
    email: normalizedEmail,
  });

  if (error) {
    const msg = (error.message || "").toLowerCase();
    if (msg.includes("rate limit") || msg.includes("security purposes") || msg.includes("too many")) {
      throw new Error(
        "Please wait 60 seconds before requesting another OTP verification code."
      );
    }
    throw new Error(error.message || "Could not resend OTP code.");
  }
}

export const resendConfirmationEmail = resendSignupEmailOtp;

export async function signInWithGoogleOAuth(role?: "farmer" | "buyer"): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase is not configured.");
  if (role) setPendingAuthRole(role);
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: getAuthCallbackUrl() },
  });
  if (error) throw new Error(error.message);
}

export async function signOutSupabase(): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  clearPendingAuthRole();
  await supabase.auth.signOut();
}

export async function getCurrentSupabaseUser(): Promise<User | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getUser();
  return data.user ?? null;
}

export function resolveUserRole(user: User | null | undefined): "farmer" | "buyer" {
  const metaRole = (user?.user_metadata as Record<string, unknown> | undefined)?.role;
  if (metaRole === "farmer" || metaRole === "buyer") return metaRole;
  return getPendingAuthRole() || "buyer";
}

export function buildFarmerProfileFromUser(user: User): FarmerProfile {
  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const contactEmail = String(user.email || meta.email || "");
  const phoneNumber = String(user.phone || meta.phone_number || "");
  const isVerified = Boolean(user.phone_confirmed_at || user.email_confirmed_at);
  return {
    farmerId: user.id,
    ownerUid: user.id,
    fullName: String(meta.full_name || meta.name || contactEmail.split("@")[0] || "HappyFarm Farmer"),
    email: contactEmail,
    phoneNumber,
    aadhaarMasked: String(meta.aadhaar_masked || "XXXX-XXXX-0000"),
    aadhaarHash: String(meta.aadhaar_hash || ""),
    location: String(meta.location || "India"),
    verified: isVerified,
    accountStatus: isVerified ? "verified" : "pending",
    liveStatus: "Online Now",
    blurryRejections: 0,
    lastSeen: new Date().toISOString(),
    createdAt: user.created_at || new Date().toISOString(),
  };
}

export function buildBuyerProfileFromUser(user: User): BuyerProfile {
  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const contactEmail = String(user.email || meta.email || "");
  const phoneNumber = user.phone || (meta.phone_number ? String(meta.phone_number) : undefined);
  return {
    buyerId: user.id,
    ownerUid: user.id,
    fullName: String(meta.full_name || meta.name || contactEmail.split("@")[0] || "HappyFarm Buyer"),
    email: contactEmail,
    phoneNumber,
    liveStatus: "Online Now",
    lastSeen: new Date().toISOString(),
    createdAt: user.created_at || new Date().toISOString(),
  };
}

export function hasAuthCallbackParams(search = window.location.search, hash = window.location.hash): boolean {
  const q = new URLSearchParams(search);
  const h = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  return Boolean(
    q.has("code") ||
      q.has("token_hash") ||
      q.has("error") ||
      q.has("error_description") ||
      h.has("access_token") ||
      h.has("error") ||
      h.has("error_description")
  );
}

export type AuthCallbackOutcome = {
  status: "success" | "already_verified" | "error";
  user?: User;
  role?: "farmer" | "buyer";
  authType?: string;
  message: string;
  errorCode?: string;
};

const VALID_OTP_TYPES = new Set<EmailOtpType>([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
]);

function formatFriendlyAuthError(rawMessage: string, rawCode?: string | null): string {
  const msg = (rawMessage || "").toLowerCase();
  const code = (rawCode || "").toLowerCase();

  if (code === "otp_expired" || msg.includes("expired")) {
    return "This confirmation link has expired. Please request a new confirmation email below and click the latest link.";
  }
  if (msg.includes("code verifier") || msg.includes("both auth code and code verifier")) {
    return "This confirmation link must be opened in the same browser where you registered, or the link has already been used. Try signing in with your email and password, or resend a new confirmation email.";
  }
  if (msg.includes("already") || msg.includes("consumed") || msg.includes("flow state")) {
    return "This confirmation link has already been used. You can sign in directly with your email and password.";
  }
  if (code === "access_denied" || msg.includes("invalid") || msg.includes("not valid")) {
    return "This confirmation link is invalid or has already been replaced by a newer email. Please sign in or request a new confirmation link.";
  }
  return rawMessage || "We could not verify your email confirmation link. Please sign in or request a new confirmation email.";
}

let activeCallbackPromise: Promise<AuthCallbackOutcome> | null = null;
let lastCallbackHref: string | null = null;

/**
 * Processes Supabase auth callback redirects safely and idempotently.
 * Supports:
 *  1. PKCE authorization code (`?code=...`) -> `exchangeCodeForSession`
 *  2. Token hash OTP links (`?token_hash=...&type=signup|email|...`) -> `verifyOtp`
 *  3. Implicit hash tokens (`#access_token=...&refresh_token=...`) -> `setSession`
 *  4. Provider error redirects (`?error=...` or `#error=...`)
 *  5. Safe reload on `/auth/callback` after params have already been cleaned
 */
export function completeAuthCallbackFromUrl(): Promise<AuthCallbackOutcome> {
  const href = window.location.href;
  if (activeCallbackPromise && lastCallbackHref === href) {
    return activeCallbackPromise;
  }

  lastCallbackHref = href;
  activeCallbackPromise = (async (): Promise<AuthCallbackOutcome> => {
    if (!isSupabaseConfigured()) {
      return {
        status: "error",
        message: "Supabase is not configured in this deployment. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel.",
        errorCode: "not_configured",
      };
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        status: "error",
        message: "Unable to initialize the Supabase authentication client.",
        errorCode: "client_init_failed",
      };
    }

    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(
      window.location.hash.startsWith("#") ? window.location.hash.slice(1) : window.location.hash
    );

    const errorParam = searchParams.get("error") || hashParams.get("error");
    const errorCode = searchParams.get("error_code") || hashParams.get("error_code");
    const errorDescription =
      searchParams.get("error_description") || hashParams.get("error_description");
    const code = searchParams.get("code");
    const tokenHash = searchParams.get("token_hash");
    const rawType = (searchParams.get("type") || hashParams.get("type") || "").toLowerCase();
    const accessToken = hashParams.get("access_token");
    const refreshToken = hashParams.get("refresh_token");

    // Strip sensitive tokens/codes from browser URL immediately so a page refresh
    // does not attempt to re-exchange an already-consumed single-use token.
    const cleanUrl = () => {
      if (window.location.search || window.location.hash) {
        window.history.replaceState({}, document.title, window.location.pathname || AUTH_CALLBACK_PATH);
      }
    };

    try {
      // Case 1: Supabase returned an error in query/hash (e.g., expired OTP link)
      if (errorParam || errorDescription) {
        cleanUrl();
        const { data: existing } = await supabase.auth.getSession();
        if (existing?.session?.user) {
          const role = resolveUserRole(existing.session.user);
          clearPendingAuthRole();
          return {
            status: "already_verified",
            user: existing.session.user,
            role,
            message: "Your email is already confirmed and you are signed in.",
          };
        }
        return {
          status: "error",
          errorCode: errorCode || errorParam || "auth_error",
          message: formatFriendlyAuthError(
            errorDescription ? decodeURIComponent(errorDescription.replace(/\+/g, " ")) : errorParam || "",
            errorCode
          ),
        };
      }

      // Case 2: PKCE Authorization Code (?code=...)
      if (code) {
        const { data, error } = await supabase.auth.exchangeCodeForSession(code);
        cleanUrl();
        if (error) {
          // If the user is already authenticated (e.g., refreshed right after exchange), succeed gracefully
          const { data: existing } = await supabase.auth.getSession();
          if (existing?.session?.user) {
            const role = resolveUserRole(existing.session.user);
            clearPendingAuthRole();
            return {
              status: "already_verified",
              user: existing.session.user,
              role,
              message: "Your email is verified and your session is active.",
            };
          }
          return {
            status: "error",
            errorCode: error.code || "code_exchange_failed",
            message: formatFriendlyAuthError(error.message, error.code),
          };
        }
        if (data.session?.user) {
          const role = resolveUserRole(data.session.user);
          clearPendingAuthRole();
          return {
            status: "success",
            user: data.session.user,
            role,
            authType: rawType || "signup",
            message: "Your email has been confirmed successfully! Redirecting you to HappyFarm…",
          };
        }
      }

      // Case 3: Email OTP Token Hash (?token_hash=...&type=signup|email|recovery|...)
      if (tokenHash && rawType) {
        const otpType: EmailOtpType = VALID_OTP_TYPES.has(rawType as EmailOtpType)
          ? (rawType as EmailOtpType)
          : "email";
        const { data, error } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: otpType,
        });
        cleanUrl();
        if (error) {
          const { data: existing } = await supabase.auth.getSession();
          if (existing?.session?.user) {
            const role = resolveUserRole(existing.session.user);
            clearPendingAuthRole();
            return {
              status: "already_verified",
              user: existing.session.user,
              role,
              message: "Your email is already verified and you are signed in.",
            };
          }
          return {
            status: "error",
            errorCode: error.code || "verify_otp_failed",
            message: formatFriendlyAuthError(error.message, error.code),
          };
        }
        const verifiedUser = data.session?.user || data.user;
        if (verifiedUser) {
          const role = resolveUserRole(verifiedUser);
          clearPendingAuthRole();
          return {
            status: "success",
            user: verifiedUser,
            role,
            authType: otpType,
            message: "Your email has been confirmed successfully! Redirecting you to HappyFarm…",
          };
        }
      }

      // Case 4: Implicit Flow Hash Tokens (#access_token=...&refresh_token=...)
      if (accessToken && refreshToken) {
        const { data, error } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        cleanUrl();
        if (error) {
          return {
            status: "error",
            errorCode: error.code || "set_session_failed",
            message: formatFriendlyAuthError(error.message, error.code),
          };
        }
        if (data.session?.user) {
          const role = resolveUserRole(data.session.user);
          clearPendingAuthRole();
          return {
            status: "success",
            user: data.session.user,
            role,
            authType: rawType || "signup",
            message: "Your email has been confirmed successfully! Redirecting you to HappyFarm…",
          };
        }
      }

      // Case 5: Page refreshed after URL params were already cleared (or direct visit to /auth/callback)
      const { data: currentSession } = await supabase.auth.getSession();
      if (currentSession?.session?.user) {
        const role = resolveUserRole(currentSession.session.user);
        clearPendingAuthRole();
        return {
          status: "already_verified",
          user: currentSession.session.user,
          role,
          message: "You are already verified and signed in to HappyFarm.",
        };
      }

      return {
        status: "error",
        errorCode: "missing_token",
        message:
          "No confirmation code or token was found in this link. If you already confirmed your email, sign in directly — otherwise request a fresh confirmation email below.",
      };
    } catch (err) {
      cleanUrl();
      return {
        status: "error",
        errorCode: "unexpected_error",
        message: formatFriendlyAuthError(err instanceof Error ? err.message : "Authentication failed."),
      };
    }
  })();

  return activeCallbackPromise;
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; ext: string; mime: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) {
    throw new Error("Invalid image data URL.");
  }
  const mime = match[1].toLowerCase();
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
  return { blob: new Blob([bytes], { type: mime }), ext, mime };
}

async function hashBytesPrefix(bytes: Uint8Array): Promise<string> {
  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(digest))
        .slice(0, 8)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
  } catch {
    // Fallback to timestamp key if SubtleCrypto is unavailable
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Uploads produce/farm photos permanently to Supabase Storage.
 * For real marketplace uploads (`requireSupabaseUpload: true`, default), this NEVER
 * falls back to temporary base64 data URLs or blob URLs — it returns an explicit error
 * when the user is unauthenticated or the bucket upload fails.
 */
export async function uploadImageToSupabaseStorage(
  bucket: "produce-images" | "farm-photos",
  folderId: string,
  dataUrl: string,
  options?: { requireSupabaseUpload?: boolean }
): Promise<{ url: string; storedInSupabase: boolean; path?: string; error?: string }> {
  const requireUpload = options?.requireSupabaseUpload !== false;

  if (!dataUrl || dataUrl.startsWith("blob:")) {
    return {
      url: "",
      storedInSupabase: false,
      error: "Temporary blob URLs cannot be saved. Please re-capture or upload your photo.",
    };
  }

  // Already a permanent remote HTTP(S) URL (e.g., previously uploaded to Supabase Storage)
  if (/^https?:\/\//i.test(dataUrl)) {
    return { url: dataUrl, storedInSupabase: true };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    if (requireUpload) {
      return {
        url: "",
        storedInSupabase: false,
        error: "Supabase is not configured. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.",
      };
    }
    return { url: dataUrl, storedInSupabase: false };
  }

  if (!dataUrl.startsWith("data:image/")) {
    return {
      url: "",
      storedInSupabase: false,
      error: "Unsupported image format. Please upload a JPEG, PNG, or WebP photo.",
    };
  }

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const userId = sessionData?.session?.user?.id;
    if (!userId) {
      if (requireUpload) {
        return {
          url: "",
          storedInSupabase: false,
          error: "Please sign in with a verified Supabase farmer account before uploading photos.",
        };
      }
      return { url: dataUrl, storedInSupabase: false };
    }

    const { blob, ext, mime } = dataUrlToBlob(dataUrl);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const contentHash = await hashBytesPrefix(bytes);
    // Scope uploads under authenticated user's UID to satisfy RLS folder policies & avoid duplicates
    const safeUserFolder = userId.replace(/[^a-zA-Z0-9_\-]/g, "_").slice(0, 64) ||
      folderId.replace(/[^a-zA-Z0-9_\-]/g, "_").slice(0, 64) ||
      "uploads";
    const objectPath = `${safeUserFolder}/${contentHash}.${ext}`;

    const { error } = await supabase.storage.from(bucket).upload(objectPath, blob, {
      contentType: mime,
      cacheControl: "31536000",
      upsert: true,
    });
    if (error) {
      const msg = /bucket not found/i.test(error.message)
        ? `Supabase Storage bucket "${bucket}" does not exist yet. Run supabase/migrations/003_marketplace_rls_storage_realtime.sql in the Supabase SQL Editor.`
        : error.message || "Failed to upload image to Supabase Storage.";
      return {
        url: requireUpload ? "" : dataUrl,
        storedInSupabase: false,
        error: msg,
      };
    }

    const { data } = supabase.storage.from(bucket).getPublicUrl(objectPath);
    if (!data?.publicUrl) {
      return {
        url: requireUpload ? "" : dataUrl,
        storedInSupabase: false,
        error: "Image uploaded, but Supabase did not return a public URL.",
      };
    }
    return { url: data.publicUrl, storedInSupabase: true, path: objectPath };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Image upload failed unexpectedly.";
    return {
      url: requireUpload ? "" : dataUrl,
      storedInSupabase: false,
      error: message,
    };
  }
}
