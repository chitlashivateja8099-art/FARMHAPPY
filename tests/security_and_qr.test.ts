import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isValidSessionId,
  signCaptureToken,
  validateCaptureImageDataUrl,
  verifyCaptureToken,
} from "../server/qrSessions.ts";
import {
  buildUpiPaymentUrl,
  calculateSplitPayment,
  extractReadableErrorMessage,
  isValidAadhaar,
  isValidEmail,
  isValidIndianPhone,
  maskAadhaar,
  normalizeUpiAddress,
  validateImageFile,
  validatePasswordStrength,
} from "../src/utils/security.ts";

describe("QR Capture Session Security & Validation", () => {
  it("accepts a valid freshly signed QR token", () => {
    const sessionId = "cap-1735560000000-abcdef123456";
    const expiresAt = Date.now() + 60_000;
    const token = signCaptureToken({ sessionId, nonce: "nonce1234567890", expiresAt });
    const result = verifyCaptureToken(token, sessionId);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.sessionId, sessionId);
      assert.equal(result.nonce, "nonce1234567890");
    }
  });

  it("rejects missing, malformed, tampered, mismatched, and expired tokens", () => {
    const sessionId = "cap-1735560000000-abcdef123456";
    const token = signCaptureToken({
      sessionId,
      nonce: "nonce1234567890",
      expiresAt: Date.now() + 60_000,
    });

    assert.equal(verifyCaptureToken("", sessionId).ok, false);
    assert.equal(verifyCaptureToken("not-a-valid-token", sessionId).ok, false);

    // Tamper payload or signature
    const [payload, sig] = token.split(".");
    const tamperedSig = `${sig.slice(0, -1)}${sig.endsWith("a") ? "b" : "a"}`;
    const tamperedRes = verifyCaptureToken(`${payload}.${tamperedSig}`, sessionId);
    assert.equal(tamperedRes.ok, false);
    if (!tamperedRes.ok) assert.equal(tamperedRes.code, "INVALID_SIGNATURE");

    // Wrong session ID
    const mismatchRes = verifyCaptureToken(token, "cap-9999999999999-zzzzzzzzzzzz");
    assert.equal(mismatchRes.ok, false);
    if (!mismatchRes.ok) assert.equal(mismatchRes.code, "SESSION_MISMATCH");

    // Expired token
    const expiredToken = signCaptureToken({
      sessionId,
      nonce: "nonce1234567890",
      expiresAt: Date.now() - 1000,
    });
    const expiredRes = verifyCaptureToken(expiredToken, sessionId);
    assert.equal(expiredRes.ok, false);
    if (!expiredRes.ok) assert.equal(expiredRes.code, "EXPIRED_TOKEN");
  });

  it("validates session ID format strictly", () => {
    assert.equal(isValidSessionId("cap-1735560000-ab12cd"), true);
    assert.equal(isValidSessionId("short"), false);
    assert.equal(isValidSessionId("../evil-traversal"), false);
  });

  it("validates QR uploaded image data URLs and rejects invalid MIME or corrupt payloads", () => {
    assert.equal(validateCaptureImageDataUrl("https://evil.com/x.png").ok, false);
    assert.equal(
      validateCaptureImageDataUrl("data:image/svg+xml;base64," + "A".repeat(200)).ok,
      false
    );
    assert.equal(
      validateCaptureImageDataUrl("data:image/jpeg;base64,short").ok,
      false
    );
    assert.equal(
      validateCaptureImageDataUrl("data:image/jpeg;base64," + "A".repeat(200)).ok,
      true
    );
  });
});

describe("Auth, Aadhaar, Upload & Payment Validation Helpers", () => {
  it("validates Indian mobile, email, Aadhaar format, and masking", () => {
    assert.equal(isValidIndianPhone("9876543210"), true);
    assert.equal(isValidIndianPhone("12345"), false);
    assert.equal(isValidEmail("farmer@happyfarm.in"), true);
    assert.equal(isValidEmail("not-an-email"), false);
    assert.equal(isValidAadhaar("123456789012"), true);
    assert.equal(isValidAadhaar("12345"), false);
    assert.equal(maskAadhaar("123456789012"), "XXXX-XXXX-9012");
  });

  it("enforces strong passwords", () => {
    assert.equal(validatePasswordStrength("weak").valid, false);
    assert.equal(validatePasswordStrength("lowercase123").valid, false);
    assert.equal(validatePasswordStrength("NoNumbersHere").valid, false);
    assert.equal(validatePasswordStrength("StrongPass1").valid, true);
  });

  it("validates uploaded image MIME type and size", () => {
    assert.equal(validateImageFile({ type: "image/jpeg", size: 50_000 }).valid, true);
    assert.equal(validateImageFile({ type: "application/pdf", size: 50_000 }).valid, false);
    assert.equal(validateImageFile({ type: "image/png", size: 20 * 1024 * 1024 }).valid, false);
    assert.equal(validateImageFile({ type: "image/png", size: 10 }).valid, false);
  });

  it("never falls back to a hardcoded dummy UPI handle when farmer phone is empty", () => {
    assert.equal(normalizeUpiAddress(""), "");
    assert.equal(buildUpiPaymentUrl("", "Farmer", 100, "Order"), "");
    assert.equal(normalizeUpiAddress("9876543210"), "9876543210@upi");
    const link = buildUpiPaymentUrl("9876543210", "Farmer", 250, "Tomatoes");
    assert.ok(link.startsWith("upi://pay?"));
    assert.ok(link.includes("pa=9876543210%40upi"));
  });

  it("calculates 95%/5% split with zero rounding drift", () => {
    const s = calculateSplitPayment(103.33);
    assert.equal(Number((s.farmerShare95 + s.platformCommission5).toFixed(2)), s.totalAmount);
  });

  it("never exposes [object Object] in error extraction", () => {
    assert.equal(extractReadableErrorMessage({ error: { message: "Quota hit", code: 429 } }), "Quota hit (429)");
    assert.equal(extractReadableErrorMessage("[object Object]", "Fallback"), "Fallback");
  });
});
