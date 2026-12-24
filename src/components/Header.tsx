import { useRef } from "react";
import { Leaf, Mail, Settings } from "lucide-react";
import type { PortalMode } from "../types";

interface HeaderProps {
  portal: PortalMode;
  onPortalChange: (portal: PortalMode) => void;
  emailJsReady: boolean;
  ceoUnlocked: boolean;
  alertCount: number;
  onOpenSettings: () => void;
  onSecretCeoTrigger: () => void;
}

export function Header({
  portal,
  onPortalChange,
  emailJsReady,
  ceoUnlocked,
  alertCount,
  onOpenSettings,
  onSecretCeoTrigger,
}: HeaderProps) {
  const logoClicksRef = useRef<number[]>([]);

  const handleLogoClick = () => {
    const now = Date.now();
    // Keep only clicks within the last 2.5 seconds
    const recent = [...logoClicksRef.current.filter((t) => now - t < 2500), now];
    logoClicksRef.current = recent;
    if (recent.length >= 5) {
      logoClicksRef.current = [];
      onSecretCeoTrigger();
      return;
    }
    onPortalChange("buyer");
  };

  const isBuyer = portal === "buyer";
  const isFarmer = portal === "farmer";

  const headerClasses = isBuyer
    ? "sticky top-0 z-30 bg-[#0F4C81] border-b border-[#0EA5E9]/35 text-white shadow-sm transition-colors duration-200"
    : isFarmer
      ? "sticky top-0 z-30 bg-[#1B5E20] border-b border-[#F59E0B]/45 text-white shadow-sm transition-colors duration-200"
      : "sticky top-0 z-30 bg-[#17261A] border-b border-white/15 text-white shadow-sm transition-colors duration-200";

  const badgeBg = isBuyer
    ? "bg-[#0EA5E9] text-[#0F172A]"
    : isFarmer
      ? "bg-[#F59E0B] text-[#17261A]"
      : "bg-[#4CAF50] text-[#17261A]";

  return (
    <header className={headerClasses}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3 sm:gap-6">
        {/* Brand Zone — 5 rapid clicks opens hidden CEO verification */}
        <button
          type="button"
          onClick={handleLogoClick}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white rounded-md select-none"
        >
          <span className={`w-8 h-8 rounded-lg ${badgeBg} flex items-center justify-center shrink-0 shadow-xs`}>
            <Leaf className="w-4 h-4" strokeWidth={2.4} />
          </span>
          <span className="flex flex-col leading-none">
            <span className="font-display text-lg sm:text-xl font-semibold tracking-tight text-white">
              HappyFarm
            </span>
            <span className="hidden lg:block text-[10px] font-medium text-white/80 mt-0.5">
              {isFarmer
                ? "Farmer Portal · AgroTwin Forest Edition"
                : isBuyer
                  ? "Buyer Portal · Verified Fresh Marketplace"
                  : "CEO Stealth Command Center"}
            </span>
          </span>
        </button>

        {/* Public Navigation: Farmer Portal & Buyer Portal only.
            CEO Command Center tab appears ONLY when authenticated in this browser session. */}
        <nav
          className="flex items-center p-1 bg-black/20 rounded-xl border border-white/15 overflow-x-auto max-w-full"
          aria-label="Portal Switcher"
        >
          <button
            type="button"
            onClick={() => onPortalChange("farmer")}
            className={`px-3 sm:px-4 min-h-[36px] text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              portal === "farmer"
                ? "bg-[#F59E0B] text-[#17261A] shadow-sm"
                : "text-white/85 hover:text-white hover:bg-white/10"
            }`}
          >
            <span className="sm:hidden">Farmer</span>
            <span className="hidden sm:inline">Farmer Portal</span>
          </button>
          <button
            type="button"
            onClick={() => onPortalChange("buyer")}
            className={`px-3 sm:px-4 min-h-[36px] text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              portal === "buyer"
                ? "bg-[#0EA5E9] text-[#082F49] shadow-sm"
                : "text-white/85 hover:text-white hover:bg-white/10"
            }`}
          >
            <span className="sm:hidden">Buyer</span>
            <span className="hidden sm:inline">Buyer Portal</span>
          </button>
          {ceoUnlocked && (
            <button
              type="button"
              onClick={() => onPortalChange("ceo")}
              className={`px-3 sm:px-4 min-h-[36px] text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                portal === "ceo"
                  ? "bg-white text-[#17261A] shadow-sm"
                  : "text-white/85 hover:text-white hover:bg-white/10"
              }`}
            >
              <span className="md:hidden">CEO</span>
              <span className="hidden md:inline">CEO Command Center</span>
            </button>
          )}
        </nav>

        {/* CEO-only right utility controls (completely hidden from public users) */}
        {ceoUnlocked ? (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onPortalChange("ceo")}
              title="Live Email Alert Status"
              className="hidden sm:inline-flex items-center gap-2 px-3 min-h-[38px] text-xs font-medium rounded-lg border border-white/20 bg-white/10 text-white hover:bg-white/20 transition-colors whitespace-nowrap cursor-pointer tabular-nums"
            >
              <span
                className={`w-2 h-2 rounded-full ${emailJsReady ? "bg-emerald-400" : "bg-amber-400"}`}
              />
              <Mail className="w-3.5 h-3.5" />
              <span>{emailJsReady ? "Alerts Live" : "Alerts Queued"}</span>
              <span className="text-white/75">({alertCount})</span>
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Open Firebase, Gemini and Alert Settings"
              className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg border border-white/20 bg-white/10 hover:bg-white/20 text-white inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="hidden sm:block w-8 shrink-0" aria-hidden="true" />
        )}
      </div>
    </header>
  );
}
