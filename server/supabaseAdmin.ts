import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { loadRootEnv } from "./loadEnv.ts";

let cachedAdmin: SupabaseClient | null = null;
let cachedKey = "";

function readSupabaseAdminCreds(): { url: string; serviceRoleKey: string } {
  loadRootEnv();
  return {
    url: (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").trim(),
    serviceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim(),
  };
}

export function isSupabaseAdminConfigured(): boolean {
  const { url, serviceRoleKey } = readSupabaseAdminCreds();
  return Boolean(url && serviceRoleKey);
}

/**
 * Server-side Supabase admin client using the SERVICE_ROLE_KEY.
 * NEVER import this file in frontend src/ code!
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  const { url, serviceRoleKey } = readSupabaseAdminCreds();
  if (!url || !serviceRoleKey) return null;
  const key = `${url}::${serviceRoleKey.length}`;
  if (!cachedAdmin || cachedKey !== key) {
    cachedAdmin = createClient(url, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    cachedKey = key;
  }
  return cachedAdmin;
}
