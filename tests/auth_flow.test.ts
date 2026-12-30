import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { User } from "@supabase/supabase-js";
import {
  buildBuyerProfileFromUser,
  buildFarmerProfileFromUser,
  formatFriendlyAuthError,
  getAuthCallbackUrl,
  hasAuthCallbackParams,
  PRODUCTION_SITE_URL,
  resolveUserRole,
} from "../src/services/supabaseClient.ts";

describe("Supabase Auth Redirect, Roles & Error Handling", () => {
  it("uses https://farmhappy.vercel.app/auth/callback as canonical production redirect URL", () => {
    assert.equal(PRODUCTION_SITE_URL, "https://farmhappy.vercel.app");
    assert.equal(getAuthCallbackUrl(), "https://farmhappy.vercel.app/auth/callback");
  });

  it("detects PKCE code, token_hash, implicit hash tokens, and error callbacks accurately", () => {
    assert.equal(hasAuthCallbackParams("?code=abc123", ""), true);
    assert.equal(hasAuthCallbackParams("?token_hash=xyz&type=signup", ""), true);
    assert.equal(hasAuthCallbackParams("?error=access_denied&error_code=otp_expired", ""), true);
    assert.equal(hasAuthCallbackParams("", "#access_token=tok&refresh_token=ref"), true);
    assert.equal(hasAuthCallbackParams("?mode=marketplace", ""), false);
  });

  it("never calls signInWithOtp magic links in login code", () => {
    const srcFiles = [
      "src/services/supabaseClient.ts",
      "src/components/FarmerMode.tsx",
      "src/components/CustomerMode.tsx",
      "src/components/AuthCallback.tsx",
    ];
    for (const rel of srcFiles) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
      assert.equal(
        /signInWithOtp\s*\(/.test(content),
        false,
        `Unexpected signInWithOtp() call found in ${rel}`
      );
    }
  });

  it("preserves farmer and buyer roles from user metadata", () => {
    const farmerUser = {
      id: "11111111-1111-4111-8111-111111111111",
      email: "farmer@example.com",
      email_confirmed_at: "2026-12-30T10:00:00Z",
      created_at: "2026-12-30T09:00:00Z",
      user_metadata: {
        role: "farmer",
        full_name: "Kiran Rao",
        phone_number: "9876543210",
        location: "Warangal, TS",
        aadhaar_masked: "XXXX-XXXX-4321",
        aadhaar_hash: "a".repeat(64),
      },
    } as unknown as User;

    const buyerUser = {
      id: "22222222-2222-4222-8222-222222222222",
      email: "buyer@example.com",
      email_confirmed_at: "2026-12-30T10:00:00Z",
      created_at: "2026-12-30T09:00:00Z",
      user_metadata: {
        role: "buyer",
        full_name: "Ananya Verma",
        phone_number: "9123456789",
      },
    } as unknown as User;

    assert.equal(resolveUserRole(farmerUser), "farmer");
    assert.equal(resolveUserRole(buyerUser), "buyer");

    const farmerProfile = buildFarmerProfileFromUser(farmerUser);
    assert.equal(farmerProfile.verified, true);
    assert.equal(farmerProfile.aadhaarMasked, "XXXX-XXXX-4321");
    assert.equal(farmerProfile.phoneNumber, "9876543210");

    const buyerProfile = buildBuyerProfileFromUser(buyerUser);
    assert.equal(buyerProfile.fullName, "Ananya Verma");
    assert.equal(buyerProfile.phoneNumber, "9123456789");
  });

  it("maps expired, already-used, cross-browser PKCE, and invalid link errors clearly", () => {
    assert.match(formatFriendlyAuthError("Token expired", "otp_expired"), /expired/i);
    assert.match(formatFriendlyAuthError("Link already consumed"), /already been used/i);
    assert.match(
      formatFriendlyAuthError("both auth code and code verifier should be non-empty"),
      /same browser/i
    );
    assert.match(formatFriendlyAuthError("Invalid token", "access_denied"), /invalid/i);
  });

  it("keeps Vercel SPA rewrite for /auth/callback intact", () => {
    const vercel = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "vercel.json"), "utf8"));
    const spaRewrite = vercel.rewrites.find((r: any) => r.destination === "/index.html");
    assert.ok(spaRewrite, "Missing SPA rewrite to /index.html in vercel.json");
  });

  it("keeps Supabase confirm signup email template OTP-only without ConfirmationURL", () => {
    const html = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/email_templates/confirm_signup_otp.html"),
      "utf8"
    );
    const bodyOnly = html.replace(/<!--[\s\S]*?-->/g, "");
    assert.ok(bodyOnly.includes("{{ .Token }}"), "Template body must include {{ .Token }}");
    assert.equal(
      bodyOnly.includes("{{ .ConfirmationURL }}"),
      false,
      "Template body must NOT include {{ .ConfirmationURL }}"
    );
  });

  it("uses exact canonical callback URL in resetPasswordForEmail without extra query params", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "src/services/supabaseClient.ts"),
      "utf8"
    );
    assert.match(
      src,
      /resetPasswordForEmail\(normalized,\s*\{\s*redirectTo:\s*getAuthCallbackUrl\(\),?\s*\}\)/
    );
  });
});
