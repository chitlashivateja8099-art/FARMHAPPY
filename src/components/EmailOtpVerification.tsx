import { useEffect, useState } from "react";
import type { Session, User } from "@supabase/supabase-js";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Loader2,
  MailCheck,
  RefreshCw,
} from "lucide-react";
import { resendSignupEmailOtp, verifySignupEmailOtp } from "../services/supabaseClient";

interface EmailOtpVerificationProps {
  email: string;
  role: "farmer" | "buyer";
  initialNotice?: string;
  onVerified: (user: User, session: Session | null) => void | Promise<void>;
  onCancel: () => void;
}

const RESEND_COOLDOWN_SECONDS = 60;

export function EmailOtpVerification({
  email,
  role,
  initialNotice,
  onVerified,
  onCancel,
}: EmailOtpVerificationProps) {
  const isFarmer = role === "farmer";
  const [otp, setOtp] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    initialNotice || `We sent a 6-digit verification code to ${email}. Enter it below to verify your account.`
  );
  const [cooldown, setCooldown] = useState<number>(RESEND_COOLDOWN_SECONDS);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  const cleanDigits = otp.replace(/\D/g, "");
  const canSubmit = cleanDigits.length >= 6 && cleanDigits.length <= 8 && !verifying;

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (cleanDigits.length < 6) {
      setError("Please enter the 6-digit verification code from your email.");
      return;
    }

    setVerifying(true);
    try {
      const result = await verifySignupEmailOtp(email, cleanDigits);
      await onVerified(result.user, result.session);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Incorrect or expired verification code. Please try again."
      );
    } finally {
      setVerifying(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || resending) return;
    setError(null);
    setNotice(null);
    setResending(true);
    try {
      await resendSignupEmailOtp(email);
      setOtp("");
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setNotice(
        `A fresh verification code has been sent to ${email}. Check your inbox (and Spam folder).`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not resend OTP right now. Please wait a minute and try again."
      );
    } finally {
      setResending(false);
    }
  };

  const accentBg = isFarmer ? "bg-[#1B5E20] hover:bg-[#144A18]" : "bg-[#0F4C81] hover:bg-[#0A3A63]";
  const accentText = isFarmer ? "text-[#1B5E20]" : "text-[#0F4C81]";
  const badgeClasses = isFarmer
    ? "bg-[#FEF3C7] text-[#92400E]"
    : "bg-[#E0F2FE] text-[#0F4C81]";
  const softCard = isFarmer
    ? "bg-[#EBF5EC] border-[#1B5E20]/25 text-[#1B5E20]"
    : "bg-[#E0F2FE]/70 border-[#0284C7]/25 text-[#0F4C81]";
  const focusBorder = isFarmer ? "focus:border-[#1B5E20]" : "focus:border-[#0284C7]";

  return (
    <div className="space-y-5">
      <div className="text-center space-y-2">
        <div className={`w-14 h-14 rounded-2xl border flex items-center justify-center mx-auto ${softCard}`}>
          <KeyRound className="w-7 h-7" />
        </div>
        <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold ${badgeClasses}`}>
          <MailCheck className="w-3.5 h-3.5" />
          {isFarmer ? "Farmer Email OTP Verification" : "Buyer Email OTP Verification"}
        </span>
        <h2 className="font-display text-2xl font-semibold text-[#17261A]">
          Enter your verification code
        </h2>
        <p className="text-xs sm:text-sm text-[#506154]">
          Sent to <strong className="text-[#17261A] break-all">{email}</strong>
        </p>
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
            htmlFor={`otp-${role}`}
            className="block text-xs font-semibold text-[#506154] text-center"
          >
            6-digit email verification code
          </label>
          <input
            id={`otp-${role}`}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            maxLength={8}
            value={otp}
            onChange={(e) => {
              const digitsOnly = e.target.value.replace(/\D/g, "").slice(0, 8);
              setOtp(digitsOnly);
              if (error) setError(null);
            }}
            placeholder="000000"
            className={`w-full min-h-[56px] px-4 rounded-xl border-2 border-[#D8D3C6] bg-white text-center text-2xl sm:text-3xl font-bold tracking-[0.4em] tabular-nums text-[#17261A] focus:outline-none ${focusBorder}`}
          />
          <p className="text-[11px] text-[#506154] text-center">
            Paste or type the numeric code from your email (no link required). Check Spam/Junk if not in inbox.
          </p>
        </div>

        <button
          type="submit"
          disabled={!canSubmit}
          className={`w-full min-h-[48px] rounded-xl text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:bg-slate-300 disabled:cursor-not-allowed transition-colors ${accentBg}`}
        >
          {verifying ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Verifying OTP…
            </>
          ) : (
            <>
              <CheckCircle2 className="w-4 h-4" />
              Verify OTP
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
          Back / Change email
        </button>

        <button
          type="button"
          disabled={cooldown > 0 || resending}
          onClick={handleResend}
          className={`inline-flex items-center gap-1.5 font-semibold cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed ${accentText}`}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${resending ? "animate-spin" : ""}`} />
          {resending
            ? "Sending…"
            : cooldown > 0
              ? `Resend OTP (${cooldown}s)`
              : "Resend OTP"}
        </button>
      </div>
    </div>
  );
}
