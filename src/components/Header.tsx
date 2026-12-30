import { Leaf } from "lucide-react";
import type { PortalMode } from "../types";

export type SupabaseConnectionState = "connected" | "error" | "not_configured" | "checking";

interface HeaderProps {
  portal: PortalMode;
  onPortalChange: (portal: PortalMode) => void;
  supabaseState: SupabaseConnectionState;
  supabaseStatusMessage?: string;
}

export function Header({
  portal,
  onPortalChange,
  supabaseState,
  supabaseStatusMessage,
}: HeaderProps) {
  const isBuyer = portal === "buyer";

  const headerClasses = isBuyer
    ? "sticky top-0 z-30 bg-[#0F4C81] border-b border-[#0EA5E9]/35 text-white shadow-sm transition-colors duration-200"
    : "sticky top-0 z-30 bg-[#1B5E20] border-b border-[#F59E0B]/45 text-white shadow-sm transition-colors duration-200";

  const badgeBg = isBuyer
    ? "bg-[#0EA5E9] text-[#082F49]"
    : "bg-[#F59E0B] text-[#17261A]";

  const statusDot =
    supabaseState === "connected"
      ? "bg-emerald-400"
      : supabaseState === "error"
        ? "bg-red-400"
        : supabaseState === "checking"
          ? "bg-sky-300 animate-pulse"
          : "bg-amber-300";

  const statusLabel =
    supabaseState === "connected"
      ? "Supabase Connected"
      : supabaseState === "error"
        ? "Supabase Error"
        : supabaseState === "checking"
          ? "Checking DB…"
          : "DB Not Configured";

  return (
    <header className={headerClasses}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3 sm:gap-6">
        {/* Brand Zone */}
        <button
          type="button"
          onClick={() => onPortalChange("buyer")}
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
              {isBuyer
                ? "Buyer Portal · Verified Fresh Marketplace"
                : "Farmer Portal · AgroTwin Forest Edition"}
            </span>
          </span>
        </button>

        {/* Two Main Portals Only: Farmer Portal & Buyer Portal */}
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
        </nav>

        {/* Genuine Live Database Connection Indicator */}
        <div
          title={supabaseStatusMessage || statusLabel}
          className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-medium text-white/90 shrink-0"
          aria-label={statusLabel}
        >
          <span className={`w-2 h-2 rounded-full ${statusDot}`} />
          <span className="hidden sm:inline">{statusLabel}</span>
        </div>
      </div>
    </header>
  );
}
