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

  return (
    <header className="sticky top-0 z-30 bg-[#FAF7F0]/95 backdrop-blur-md border-b border-[#E5E0D5]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3 sm:gap-6">
        {/* Brand Zone — 5 rapid clicks opens hidden CEO verification */}
        <button
          type="button"
          onClick={handleLogoClick}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1B5E20] rounded-md select-none"
        >
          <span className="w-8 h-8 rounded-lg bg-[#1B5E20] text-white flex items-center justify-center shrink-0">
            <Leaf className="w-4 h-4" strokeWidth={2.2} />
          </span>
          <span className="flex flex-col leading-none">
            <span className="font-display text-lg sm:text-xl font-semibold tracking-tight text-[#17261A]">
              HappyFarm
            </span>
            <span className="hidden lg:block text-[10px] font-medium text-[#506154] mt-0.5">
              Direct From Verified Farms to Your Home
            </span>
          </span>
        </button>

        {/* Public Navigation: Farmer Portal & Buyer Portal only.
            CEO Command Center tab appears ONLY when authenticated in this browser session. */}
        <nav
          className="flex items-center p-1 bg-[#EFECE3] rounded-lg border border-[#E5E0D5] overflow-x-auto max-w-full"
          aria-label="Portal Switcher"
        >
          <button
            type="button"
            onClick={() => onPortalChange("farmer")}
            className={`px-3 sm:px-4 min-h-[36px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              portal === "farmer"
                ? "bg-[#1B5E20] text-white shadow-xs"
                : "text-[#506154] hover:text-[#17261A]"
            }`}
          >
            <span className="sm:hidden">Farmer</span>
            <span className="hidden sm:inline">Farmer Portal</span>
          </button>
          <button
            type="button"
            onClick={() => onPortalChange("buyer")}
            className={`px-3 sm:px-4 min-h-[36px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              portal === "buyer"
                ? "bg-[#FFFFFF] text-[#17261A] shadow-xs"
                : "text-[#506154] hover:text-[#17261A]"
            }`}
          >
            <span className="sm:hidden">Buyer</span>
            <span className="hidden sm:inline">Buyer Portal</span>
          </button>
          {ceoUnlocked && (
            <button
              type="button"
              onClick={() => onPortalChange("ceo")}
              className={`px-3 sm:px-4 min-h-[36px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                portal === "ceo"
                  ? "bg-[#17261A] text-white shadow-xs"
                  : "text-[#506154] hover:text-[#17261A]"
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
              className="hidden sm:inline-flex items-center gap-2 px-3 min-h-[38px] text-xs font-medium rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] text-[#17261A] hover:border-[#1B5E20]/40 transition-colors whitespace-nowrap cursor-pointer tabular-nums"
            >
              <span
                className={`w-2 h-2 rounded-full ${emailJsReady ? "bg-emerald-600" : "bg-amber-500"}`}
              />
              <Mail className="w-3.5 h-3.5 text-[#1B5E20]" />
              <span>{emailJsReady ? "Email Live" : "Email Queued"}</span>
              <span className="text-[#506154]">({alertCount})</span>
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Open Firebase and Email Settings"
              className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] hover:border-[#1B5E20]/50 text-[#17261A] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <Settings className="w-4 h-4 text-[#1B5E20]" />
            </button>
          </div>
        ) : (
          <div className="hidden sm:block w-8 shrink-0" aria-hidden="true" />
        )}
      </div>
    </header>
  );
}
