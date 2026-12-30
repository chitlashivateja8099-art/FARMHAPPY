import { useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { AlertCircle, ArrowRight, CheckCircle2, Leaf, Loader2, MailCheck, RefreshCw } from "lucide-react";
import {
  completeAuthCallbackFromUrl,
  resendSignupEmailOtp,
  type AuthCallbackOutcome,
} from "../services/supabaseClient";

interface AuthCallbackProps {
  onAuthenticated: (
    user: User,
    role: "farmer" | "buyer",
    message: string,
    authType?: string
  ) => void;
  onNavigatePortal: (role: "farmer" | "buyer") => void;
}

export function AuthCallback({ onAuthenticated, onNavigatePortal }: AuthCallbackProps) {
  const ranRef = useRef(false);
  const navigatedRef = useRef(false);
  const [outcome, setOutcome] = useState<AuthCallbackOutcome | null>(null);
  const [countdown, setCountdown] = useState(3);

  const finishAuth = (user: User, role: "farmer" | "buyer", message: string, authType?: string) => {
    if (navigatedRef.current) return;
    navigatedRef.current = true;
    onAuthenticated(user, role, message, authType);
  };

  // Resend confirmation email state (shown on error / expired link)
  const [resendEmail, setResendEmail] = useState("");
  const [resendLoading, setResendLoading] = useState(false);
  const [resendStatus, setResendStatus] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;

    let active = true;
    completeAuthCallbackFromUrl().then((result) => {
      if (!active) return;
      setOutcome(result);
    });

    return () => {
      active = false;
    };
  }, []);

  // Auto-redirect to the user's dashboard after successful confirmation
  useEffect(() => {
    if (!outcome || (outcome.status !== "success" && outcome.status !== "already_verified")) {
      return;
    }
    if (!outcome.user) return;
    const role = outcome.role || "buyer";

    if (countdown <= 0) {
      finishAuth(outcome.user, role, outcome.message, outcome.authType);
      return;
    }
    const timer = window.setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [outcome, countdown]);

  const handleResend = async (e: React.FormEvent) => {
    e.preventDefault();
    setResendStatus(null);
    const email = resendEmail.trim().toLowerCase();
    if (!email || !email.includes("@")) {
      setResendStatus({ ok: false, text: "Please enter a valid email address." });
      return;
    }
    setResendLoading(true);
    try {
      await resendSignupEmailOtp(email);
      setResendStatus({
        ok: true,
        text: `A fresh 6-digit OTP verification code has been sent to ${email}. Return to Farmer Login or Buyer Login to enter the code.`,
      });
    } catch (err) {
      setResendStatus({
        ok: false,
        text: err instanceof Error ? err.message : "Could not send verification code.",
      });
    } finally {
      setResendLoading(false);
    }
  };

  const isSuccess = outcome?.status === "success" || outcome?.status === "already_verified";
  const targetRole = outcome?.role || "buyer";
  const isFarmer = targetRole === "farmer";

  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-b from-[#EBF5EC] via-[#FAF7F0] to-[#E0F2FE]/60 px-4 py-12">
      <div className="w-full max-w-md bg-white border border-[#1B5E20]/20 rounded-2xl shadow-lg p-7 sm:p-8 space-y-6">
        <div className="flex items-center justify-center gap-2.5">
          <span className="w-10 h-10 rounded-xl bg-[#1B5E20] text-[#FBBF24] flex items-center justify-center shadow-xs">
            <Leaf className="w-5 h-5" strokeWidth={2.3} />
          </span>
          <div className="text-left">
            <p className="font-display text-xl font-semibold text-[#17261A] leading-none">
              HappyFarm
            </p>
            <p className="text-[11px] font-medium text-[#506154] mt-0.5">
              Account Email Verification
            </p>
          </div>
        </div>

        {!outcome && (
          <div className="py-6 text-center space-y-3" role="status" aria-live="polite">
            <Loader2 className="w-10 h-10 text-[#1B5E20] animate-spin mx-auto" />
            <h1 className="font-display text-xl font-semibold text-[#17261A]">
              Confirming your email…
            </h1>
            <p className="text-sm text-[#506154]">
              Please wait while we securely verify your confirmation link with Supabase.
            </p>
          </div>
        )}

        {outcome && isSuccess && (
          <div className="space-y-5 text-center" role="status" aria-live="polite">
            <div className="w-14 h-14 rounded-full bg-[#EBF5EC] border border-[#1B5E20]/25 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8 text-[#1B5E20]" />
            </div>
            <div className="space-y-1.5">
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold ${
                  isFarmer
                    ? "bg-[#FEF3C7] text-[#92400E]"
                    : "bg-[#E0F2FE] text-[#0F4C81]"
                }`}
              >
                <MailCheck className="w-3.5 h-3.5" />
                {isFarmer ? "Verified Farmer Account" : "Verified Buyer Account"}
              </span>
              <h1 className="font-display text-2xl font-semibold text-[#17261A]">
                {outcome.authType === "recovery"
                  ? "Password Reset Verified"
                  : outcome.status === "already_verified"
                    ? "Already Verified & Signed In"
                    : "Email Confirmed!"}
              </h1>
              <p className="text-sm text-[#506154] leading-relaxed">{outcome.message}</p>
              {outcome.user?.email && (
                <p className="text-xs font-medium text-[#17261A] pt-1">{outcome.user.email}</p>
              )}
            </div>

            <button
              type="button"
              onClick={() =>
                outcome.user &&
                finishAuth(outcome.user, targetRole, outcome.message, outcome.authType)
              }
              className={`w-full min-h-[48px] rounded-xl text-sm font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                isFarmer
                  ? "bg-[#1B5E20] hover:bg-[#144A18]"
                  : "bg-[#0F4C81] hover:bg-[#0A3A63]"
              }`}
            >
              {outcome.authType === "recovery"
                ? "Set New Password"
                : `Continue to ${isFarmer ? "Farmer Portal" : "Buyer Portal"}`}
              <ArrowRight className="w-4 h-4" />
            </button>
            <p className="text-xs text-[#506154] tabular-nums">
              Redirecting automatically in {Math.max(0, countdown)}s…
            </p>
          </div>
        )}

        {outcome && outcome.status === "error" && (
          <div className="space-y-5" role="alert">
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-full bg-[#FEF2F2] border border-[#B91C1C]/25 flex items-center justify-center mx-auto">
                <AlertCircle className="w-8 h-8 text-[#B91C1C]" />
              </div>
              <h1 className="font-display text-2xl font-semibold text-[#7F1D1D]">
                Confirmation Link Problem
              </h1>
              <p className="text-sm text-[#506154] leading-relaxed">{outcome.message}</p>
              {outcome.errorCode && outcome.errorCode !== "missing_token" && (
                <p className="text-[11px] text-[#7F1D1D]/80 font-mono">
                  Reference code: {outcome.errorCode}
                </p>
              )}
            </div>

            <form
              onSubmit={handleResend}
              className="p-4 rounded-xl bg-[#FAF7F0] border border-[#E5E0D5] space-y-3"
            >
              <p className="text-xs font-semibold text-[#17261A]">
                Need a new 6-digit OTP verification code?
              </p>
              <input
                type="email"
                required
                value={resendEmail}
                onChange={(e) => setResendEmail(e.target.value)}
                placeholder="Enter your registered email"
                className="w-full min-h-[42px] px-3 rounded-lg border border-[#D8D3C6] bg-white text-sm focus:outline-none focus:border-[#1B5E20]"
              />
              <button
                type="submit"
                disabled={resendLoading}
                className="w-full min-h-[42px] rounded-lg bg-[#1B5E20] hover:bg-[#144A18] disabled:bg-[#C6D1C8] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {resendLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Resend Verification OTP
              </button>
              {resendStatus && (
                <p
                  className={`text-xs font-medium ${
                    resendStatus.ok ? "text-[#1B5E20]" : "text-[#991B1B]"
                  }`}
                >
                  {resendStatus.text}
                </p>
              )}
            </form>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onNavigatePortal("farmer")}
                className="min-h-[44px] rounded-xl bg-[#1B5E20] hover:bg-[#144A18] text-white text-xs font-semibold cursor-pointer"
              >
                Farmer Login
              </button>
              <button
                type="button"
                onClick={() => onNavigatePortal("buyer")}
                className="min-h-[44px] rounded-xl bg-[#0F4C81] hover:bg-[#0A3A63] text-white text-xs font-semibold cursor-pointer"
              >
                Buyer Login
              </button>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
