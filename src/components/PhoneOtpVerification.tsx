import { useEffect, useState } from "react";
import type { Session, User } from "@supabase/supabase-js";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Smartphone,
} from "lucide-react";
import {
  formatMaskedPhone,
  resendPhoneSmsOtp,
  verifyPhoneSmsOtp,
} from "../services/supabaseClient";

interface PhoneOtpVerificationProps {
  phoneE164: string;
  role: "farmer" | "buyer";
  initialNotice?: string;
  onVerified: (user: User, session: Session | null) => void | Promise<void>;
  onCancel: () => void;
}

const OTP_EXPIRY_SECONDS = 5 * 60; // 5 minutes
const RESEND_COOLDOWN_SECONDS = 60; // 60 seconds between resends
const MAX_RESENDS = 3;

function formatClock(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function PhoneOtpVerification({
  phoneE164,
  role,
  initialNotice,
  onVerified,
  onCancel,
}: PhoneOtpVerificationProps) {
  const isFarmer = role === "farmer";
  const [otp, setOtp] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    initialNotice ||
      `We sent a 6-digit OTP via SMS to ${formatMaskedPhone(phoneE164)}. Enter it below within 5 minutes.`
  );
  const [expiryLeft, setExpiryLeft] = useState(OTP_EXPIRY_SECONDS);
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_SECONDS);
  const [resendCount, setResendCount] = useState(0);

  useEffect(() => {
    if (expiryLeft <= 0 && cooldown <= 0) return;
    const t = window.setTimeout(() => {
      setExpiryLeft((s) => Math.max(0, s - 1));
      setCooldown((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearTimeout(t);
  }, [expiryLeft, cooldown]);

  const isExpired = expiryLeft <= 0;
  const cleanDigits = otp.replace(/\D/g, "");
  const canSubmit = cleanDigits.length === 6 && !verifying && !isExpired;
  const canResend = cooldown <= 0 && !resending && resendCount < MAX_RESENDS;

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (isExpired) {
      setError("This OTP has expired (5 minutes elapsed). Please tap Resend OTP for a new code.");
      return;
    }
    if (cleanDigits.length !== 6) {
      setError("Please enter all 6 digits of the SMS verification code.");
      return;
    }

    setVerifying(true);
    try {
      const result = await verifyPhoneSmsOtp(phoneE164, cleanDigits);
      await onVerified(result.user, result.session);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Incorrect or expired OTP. Please double-check the SMS code."
      );
    } finally {
      setVerifying(false);
    }
  };

  const handleResend = async () => {
    if (!canResend) return;
    setError(null);
    setNotice(null);
    setResending(true);
    try {
      await resendPhoneSmsOtp(phoneE164);
      setOtp("");
      setResendCount((c) => c + 1);
      setExpiryLeft(OTP_EXPIRY_SECONDS);
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setNotice(
        `A new 6-digit OTP has been sent via SMS to ${formatMaskedPhone(phoneE164)}. Valid for 5 minutes.`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not resend SMS OTP. Please wait before trying again."
      );
    } finally {
      setResending(false);
    }
  };

  const accentBg = isFarmer ? "bg-[#1B5E20] hover:bg-[#144A18]" : "bg-[#0F4C81] hover:bg-[#0A3A63]";
  const accentText = isFarmer ? "text-[#1B5E20]" : "text-[#0F4C81]";
  const badgeClasses = isFarmer ? "bg-[#FEF3C7] text-[#92400E]" : "bg-[#E0F2FE] text-[#0F4C81]";
  const softCard = isFarmer
    ? "bg-[#EBF5EC] border-[#1B5E20]/25 text-[#1B5E20]"
    : "bg-[#E0F2FE]/70 border-[#0284C7]/25 text-[#0F4C81]";
  const focusBorder = isFarmer ? "focus:border-[#1B5E20]" : "focus:border-[#0284C7]";

  return (
    <div className="space-y-5">
      <div className="text-center space-y-2">
        <div className={`w-14 h-14 rounded-2xl border flex items-center justify-center mx-auto ${softCard}`}>
          <Smartphone className="w-7 h-7" />
        </div>
        <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold ${badgeClasses}`}>
          {isFarmer ? "Farmer SMS OTP Verification" : "Buyer SMS OTP Verification"}
        </span>
        <h2 className="font-display text-2xl font-semibold text-[#17261A]">
          Verify your mobile number
        </h2>
        <p className="text-xs sm:text-sm text-[#506154]">
          SMS sent to{" "}
          <strong className="text-[#17261A] tabular-nums">{formatMaskedPhone(phoneE164)}</strong>
        </p>
      </div>

      {/* 5-minute expiry indicator */}
      <div
        className={`flex items-center justify-center gap-1.5 text-xs font-semibold tabular-nums ${
          isExpired ? "text-[#B91C1C]" : expiryLeft <= 60 ? "text-[#B45309]" : "text-[#506154]"
        }`}
      >
        <Clock className="w-3.5 h-3.5" />
        {isExpired ? "OTP expired — request a new code" : `Expires in ${formatClock(expiryLeft)}`}
      </div>

      {notice && (
        <div
          role="status"
          className={`p-3 rounded-xl border text-xs font-medium flex items-start gap-2 ${softCard}`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/30 text-xs text-[#991B1B] font-medium flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleVerify} className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor={`phone-otp-${role}`}
            className="block text-xs font-semibold text-[#506154] text-center"
          >
            Enter 6-digit SMS OTP
          </label>
          <input
            id={`phone-otp-${role}`}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            maxLength={6}
            value={otp}
            onChange={(e) => {
              const digitsOnly = e.target.value.replace(/\D/g, "").slice(0, 6);
              setOtp(digitsOnly);
              if (error) setError(null);
            }}
            placeholder="000000"
            className={`w-full min-h-[56px] px-4 rounded-xl border-2 border-[#D8D3C6] bg-white text-center text-2xl sm:text-3xl font-bold tracking-[0.45em] tabular-nums text-[#17261A] focus:outline-none ${focusBorder}`}
          />
        </div>

        <button
          type="submit"
          disabled={!canSubmit}
          className={`w-full min-h-[48px] rounded-xl text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:bg-slate-300 disabled:cursor-not-allowed transition-colors ${accentBg}`}
        >
          {verifying ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Verifying SMS OTP…
            </>
          ) : (
            <>
              <CheckCircle2 className="w-4 h-4" />
              Verify Mobile Number
            </>
          )}
        </button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EFECE3] text-xs">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 text-[#506154] hover:text-[#17261A] font-medium cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back / Change number
        </button>

        <button
          type="button"
          disabled={!canResend}
          onClick={handleResend}
          className={`inline-flex items-center gap-1.5 font-semibold cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed ${accentText}`}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${resending ? "animate-spin" : ""}`} />
          {resendCount >= MAX_RESENDS
            ? "Resend limit reached"
            : resending
              ? "Sending…"
              : cooldown > 0
                ? `Resend OTP (${cooldown}s)`
                : "Resend OTP"}
        </button>
      </div>
    </div>
  );
}
