import { useState } from "react";
import { CheckCircle2, Cloud, LogIn, LogOut, Mail, Sparkles, X } from "lucide-react";
import type { User } from "firebase/auth";
import {
  getStoredCustomFirebaseConfig,
  reinitializeFirebase,
  saveCustomFirebaseConfig,
  signInWithGooglePopup,
  signOutFirebase,
} from "../services/firebaseClient";
import { loadEmailJsConfig, saveEmailJsConfig } from "../services/emailService";
import { getStoredGeminiApiKey, saveStoredGeminiApiKey } from "../services/geminiService";
import { CEO_EMAIL, type CustomFirebaseConfig, type EmailJsConfig } from "../types";

interface SettingsModalProps {
  open: boolean;
  authUser: User | null;
  projectId: string;
  databaseId: string;
  configSource: "provisioned" | "custom";
  onClose: () => void;
  onConfigUpdated: (emailCfg: EmailJsConfig) => void;
}

export function SettingsModal({
  open,
  authUser,
  projectId,
  databaseId,
  configSource,
  onClose,
  onConfigUpdated,
}: SettingsModalProps) {
  const existingEmail = loadEmailJsConfig();
  const existingCustomFb = getStoredCustomFirebaseConfig();

  const [serviceId, setServiceId] = useState(existingEmail.serviceId);
  const [templateId, setTemplateId] = useState(existingEmail.templateId);
  const [publicKey, setPublicKey] = useState(existingEmail.publicKey);
  const [geminiKey, setGeminiKey] = useState(() => getStoredGeminiApiKey());

  const [fbJson, setFbJson] = useState(
    existingCustomFb ? JSON.stringify(existingCustomFb, null, 2) : ""
  );
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const handleSaveEmail = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const next: EmailJsConfig = {
      serviceId: serviceId.trim(),
      templateId: templateId.trim(),
      publicKey: publicKey.trim(),
    };
    saveEmailJsConfig(next);
    onConfigUpdated(next);
    setStatusMsg(`EmailJS settings saved for alerts to ${CEO_EMAIL}.`);
  };

  const handleSaveCustomFirebase = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    const trimmed = fbJson.trim();
    if (!trimmed) {
      saveCustomFirebaseConfig(null);
      await reinitializeFirebase();
      setStatusMsg("Reverted to the provisioned HappyFarm Firebase project.");
      return;
    }
    try {
      const parsed = JSON.parse(trimmed) as CustomFirebaseConfig;
      if (!parsed.apiKey || !parsed.projectId || !parsed.appId) {
        throw new Error("Config JSON must include apiKey, projectId, and appId.");
      }
      saveCustomFirebaseConfig(parsed);
      await reinitializeFirebase();
      setStatusMsg(`Switched to custom Firebase project "${parsed.projectId}".`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Invalid JSON configuration.");
    }
  };

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await signInWithGooglePopup();
      setStatusMsg("Signed in with Google. Live Firebase Firestore & Storage sync is now active.");
    } catch (err: any) {
      setErrorMsg(err?.message || "Google sign-in was cancelled or blocked.");
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    try {
      await signOutFirebase();
      setStatusMsg("Signed out of Firebase. App continues in Local Preview Mode.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Firebase and Email Configuration"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative w-full max-w-xl bg-[#FFFFFF] border border-[#E5E0D5] rounded-2xl shadow-xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5E0D5] flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#17261A]">
              Firebase & Email Config
            </h2>
            <p className="text-xs text-[#506154]">
              Manage cloud sync and automated alerts to {CEO_EMAIL}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-[#506154] hover:text-[#17261A] hover:bg-[#FAF7F0] cursor-pointer"
            aria-label="Close settings"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-6">
          {/* Firebase Auth Status */}
          <section className="p-4 rounded-xl bg-[#FAF7F0] border border-[#E5E0D5] space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1B5E20]">
                  <Cloud className="w-4 h-4" />
                  <span>
                    {configSource === "provisioned" ? "Provisioned Firebase" : "Custom Firebase"}
                  </span>
                </div>
                <p className="text-xs text-[#506154] tabular-nums">
                  Project: <strong className="text-[#17261A]">{projectId}</strong> · DB:{" "}
                  {databaseId}
                </p>
                {authUser ? (
                  <p className="text-xs text-[#1B5E20] font-medium">
                    Signed in as {authUser.email || authUser.uid}
                  </p>
                ) : (
                  <p className="text-xs text-[#92400E]">
                    Not signed in with Google yet — running in Local Preview fallback mode.
                  </p>
                )}
              </div>

              {authUser ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSignOut}
                  className="px-3.5 min-h-[38px] rounded-lg border border-[#D8D3C6] bg-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleGoogleSignIn}
                  className="px-3.5 min-h-[38px] rounded-lg bg-[#1B5E20] hover:bg-[#144A18] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  Sign in with Google
                </button>
              )}
            </div>
          </section>

          {/* Gemini Vision API Key (Client-side Vercel fallback) */}
          <section className="p-4 rounded-xl bg-[#FEF3C7]/45 border border-[#D97706]/30 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#17261A]">
              <Sparkles className="w-4 h-4 text-[#D97706]" />
              <span>Gemini Vision AI Key (Vercel Fallback)</span>
            </div>
            <p className="text-xs text-[#506154]">
              Used directly from the browser if <code>/api/evaluate-produce</code> returns 404/500 on
              Vercel (or set <code>VITE_GEMINI_API_KEY</code> in Vercel env vars).
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder="AIzaSy..."
                className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] bg-white text-xs focus:outline-none focus:border-[#1B5E20]"
              />
              <button
                type="button"
                onClick={() => {
                  saveStoredGeminiApiKey(geminiKey);
                  setStatusMsg(
                    geminiKey.trim()
                      ? "Gemini Vision API key saved for browser fallback."
                      : "Cleared stored Gemini API key (using env var / backend)."
                  );
                }}
                className="px-4 min-h-[40px] rounded-lg bg-[#1B5E20] text-white text-xs font-semibold cursor-pointer shrink-0"
              >
                Save Key
              </button>
            </div>
          </section>

          {/* EmailJS Settings */}
          <form onSubmit={handleSaveEmail} className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#17261A]">
              <Mail className="w-4 h-4 text-[#1B5E20]" />
              <span>EmailJS Automated Alerts</span>
            </div>
            <p className="text-xs text-[#506154]">
              Paste your EmailJS credentials to send real emails directly to{" "}
              <strong>{CEO_EMAIL}</strong>. Alerts also queue to Firestore&apos;s{" "}
              <code>mail</code> collection automatically when signed in.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[#506154] mb-1">
                  Service ID
                </label>
                <input
                  type="text"
                  value={serviceId}
                  onChange={(e) => setServiceId(e.target.value)}
                  placeholder="service_..."
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] text-xs focus:outline-none focus:border-[#1B5E20]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#506154] mb-1">
                  Template ID
                </label>
                <input
                  type="text"
                  value={templateId}
                  onChange={(e) => setTemplateId(e.target.value)}
                  placeholder="template_..."
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] text-xs focus:outline-none focus:border-[#1B5E20]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#506154] mb-1">
                  Public Key
                </label>
                <input
                  type="text"
                  value={publicKey}
                  onChange={(e) => setPublicKey(e.target.value)}
                  placeholder="pk_..."
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] text-xs focus:outline-none focus:border-[#1B5E20]"
                />
              </div>
            </div>
            <button
              type="submit"
              className="px-4 min-h-[40px] bg-[#1B5E20] hover:bg-[#144A18] text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              Save EmailJS Settings
            </button>
          </form>

          {/* Optional Custom firebaseConfig Override */}
          <section className="pt-4 border-t border-[#EFECE3] space-y-2.5">
            <h3 className="text-sm font-semibold text-[#17261A]">
              Custom firebaseConfig JSON (optional)
            </h3>
            <p className="text-xs text-[#506154]">
              Leave blank to use the already-provisioned Firebase project ({projectId}).
            </p>
            <textarea
              rows={4}
              value={fbJson}
              onChange={(e) => setFbJson(e.target.value)}
              placeholder='{"apiKey": "...", "authDomain": "...", "projectId": "...", "appId": "..."}'
              className="w-full p-3 rounded-xl border border-[#D8D3C6] font-mono text-xs focus:outline-none focus:border-[#1B5E20]"
            />
            <button
              type="button"
              onClick={handleSaveCustomFirebase}
              className="px-4 min-h-[38px] border border-[#D8D3C6] hover:border-[#1B5E20] text-[#17261A] text-xs font-semibold rounded-lg cursor-pointer"
            >
              {fbJson.trim() ? "Apply Custom Config" : "Reset to Provisioned Firebase"}
            </button>
          </section>

          {statusMsg && (
            <div className="p-3 rounded-xl bg-[#EBF5EC] border border-[#1B5E20]/25 text-xs text-[#1B5E20] font-medium flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/25 text-xs text-[#991B1B] font-medium">
              {errorMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
