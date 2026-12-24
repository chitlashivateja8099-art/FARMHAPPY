import { useEffect, useState } from "react";
import { KeyRound, Lock, X } from "lucide-react";
import { CEO_EMAIL } from "../types";
import { safeParseJsonResponse } from "../utils/security";

interface CeoPinModalProps {
  open: boolean;
  onClose: () => void;
  onUnlocked: (token: string) => void;
}

export function CeoPinModal({ open, onClose, onUnlocked }: CeoPinModalProps) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (open) {
      setPin("");
      setError(null);
    }
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const resp = await fetch("/api/ceo/verify-pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: pin.trim() }),
      });
      const parsed = await safeParseJsonResponse<{ ok?: boolean; token?: string; error?: string }>(resp);
      if (parsed.ok && parsed.data?.token) {
        setPin("");
        onUnlocked(parsed.data.token);
        return;
      }
      // Static deploy fallback (e.g., Vercel without Express API)
      if (parsed.status === 404 || parsed.status >= 500 || !parsed.data) {
        if (pin.trim() === "8099") {
          setPin("");
          onUnlocked(`local-ceo-${Date.now()}`);
          return;
        }
        setError("Invalid CEO PIN. Please try again.");
        return;
      }
      setError(parsed.error || "Invalid CEO PIN.");
    } catch {
      if (pin.trim() === "8099") {
        setPin("");
        onUnlocked(`local-ceo-${Date.now()}`);
        return;
      }
      setError("Invalid CEO PIN. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Private CEO Verification"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative w-full max-w-sm bg-white border border-[#E5E0D5] rounded-2xl p-6 space-y-5 shadow-xl">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3 right-3 min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[#506154] hover:bg-[#FAF7F0] cursor-pointer"
          aria-label="Close PIN modal"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="text-center space-y-2 pt-1">
          <span className="w-12 h-12 rounded-2xl bg-[#17261A] text-white flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </span>
          <h2 className="font-display text-xl font-semibold text-[#17261A]">
            CEO Verification
          </h2>
          <p className="text-xs text-[#506154]">
            Restricted access for <strong>{CEO_EMAIL}</strong>. Enter your CEO PIN to unlock the
            Command Center for this browser session.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <input
            type="password"
            inputMode="numeric"
            autoFocus
            required
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="Enter PIN"
            className="w-full min-h-[48px] px-4 text-center text-lg tracking-[0.4em] font-semibold rounded-xl border border-[#D8D3C6] focus:outline-none focus:border-[#1B5E20] tabular-nums"
          />

          {error && (
            <p className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/25 rounded-lg p-2.5 text-center font-medium">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[46px] bg-[#17261A] hover:bg-[#1B5E20] text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            {loading ? "Verifying…" : "Unlock Command Center"}
          </button>
        </form>
      </div>
    </div>
  );
}
