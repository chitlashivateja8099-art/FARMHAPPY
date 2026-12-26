import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";

const VITE_ENV = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;

const SUPABASE_URL = (VITE_ENV?.VITE_SUPABASE_URL || "").trim();

const SUPABASE_ANON_KEY = (
  VITE_ENV?.VITE_SUPABASE_ANON_KEY ||
  VITE_ENV?.VITE_SUPABASE_PUBLISHABLE_KEY ||
  ""
).trim();

let client: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

/**
 * Centralized frontend Supabase client using ONLY the public anon key.
 * NEVER expose SUPABASE_SERVICE_ROLE_KEY in frontend code.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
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
  metadata: { full_name: string; role: "farmer" | "buyer"; phone_number?: string }
): Promise<User | null> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: metadata },
  });
  if (error) throw new Error(error.message);
  return data.user;
}

export async function signInWithGoogleOAuth(): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: window.location.origin },
  });
  if (error) throw new Error(error.message);
}

export async function signOutSupabase(): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  await supabase.auth.signOut();
}

export async function getCurrentSupabaseUser(): Promise<User | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getUser();
  return data.user ?? null;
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

/**
 * Uploads produce/farm photos securely to Supabase Storage.
 * Falls back cleanly to the local data URL when running without Supabase Auth/config.
 */
export async function uploadImageToSupabaseStorage(
  bucket: "produce-images" | "farm-photos",
  folderId: string,
  dataUrl: string
): Promise<{ url: string; storedInSupabase: boolean; path?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase || !dataUrl.startsWith("data:image/")) {
    return { url: dataUrl, storedInSupabase: false };
  }

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData?.session) {
      return { url: dataUrl, storedInSupabase: false };
    }
    const safeFolder = folderId.replace(/[^a-zA-Z0-9_\-]/g, "_").slice(0, 64) || "uploads";
    const { blob, ext, mime } = dataUrlToBlob(dataUrl);
    const objectPath = `${safeFolder}/${Date.now()}.${ext}`;

    const { error } = await supabase.storage.from(bucket).upload(objectPath, blob, {
      contentType: mime,
      upsert: false,
    });
    if (error) throw error;

    const { data } = supabase.storage.from(bucket).getPublicUrl(objectPath);
    if (!data?.publicUrl) throw new Error("Missing public URL.");
    return { url: data.publicUrl, storedInSupabase: true, path: objectPath };
  } catch {
    return { url: dataUrl, storedInSupabase: false };
  }
}
