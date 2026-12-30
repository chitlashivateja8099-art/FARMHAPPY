import { useEffect, useState } from "react";
import {
  AlertCircle,
  CalendarCheck,
  CheckCircle2,
  ChefHat,
  Info,
  Leaf,
  Loader2,
  MapPin,
  MessageSquare,
  Phone,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Thermometer,
  TrendingUp,
  Truck,
  X,
} from "lucide-react";
import { generateProductIntelligence } from "../services/geminiService";
import type { ProduceListing, ProductIntelligence } from "../types";
import { formatInr } from "../utils/security";
import { ProduceImage } from "./ProduceImage";

interface ProductDetailsModalProps {
  listing: ProduceListing | null;
  onClose: () => void;
  onOpenChat: (listing: ProduceListing) => void;
  onOpenReserve: (listing: ProduceListing) => void;
  onBookFarmVisit: () => void;
}

export function ProductDetailsModal({
  listing,
  onClose,
  onOpenChat,
  onOpenReserve,
  onBookFarmVisit,
}: ProductDetailsModalProps) {
  const [intel, setIntel] = useState<ProductIntelligence | null>(null);
  const [loadingIntel, setLoadingIntel] = useState(false);

  useEffect(() => {
    if (!listing) return;
    let active = true;
    setIntel(listing.aiIntelligence || null);
    setLoadingIntel(true);
    generateProductIntelligence(listing)
      .then((res) => {
        if (active) setIntel(res);
      })
      .finally(() => {
        if (active) setLoadingIntel(false);
      });
    return () => {
      active = false;
    };
  }, [listing]);

  if (!listing) return null;

  const isSoldOut = listing.quantityKg <= 0 || listing.status === "sold_out";
  const priceDiff = listing.farmerPricePerKg - listing.estimatedPricePerKg;
  const minRange = Math.min(listing.estimatedPriceMin, listing.farmerPricePerKg) * 0.9;
  const maxRange = Math.max(listing.estimatedPriceMax, listing.farmerPricePerKg) * 1.1;
  const span = Math.max(1, maxRange - minRange);
  const farmerPos = Math.max(2, Math.min(98, ((listing.farmerPricePerKg - minRange) / span) * 100));
  const aiMinPos = Math.max(0, Math.min(100, ((listing.estimatedPriceMin - minRange) / span) * 100));
  const aiMaxPos = Math.max(aiMinPos + 5, Math.min(100, ((listing.estimatedPriceMax - minRange) / span) * 100));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-[#0C2D48]/65 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Product details for ${listing.cropName}`}
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative w-full max-w-4xl bg-white rounded-2xl shadow-2xl border border-[#BAE6FD] max-h-[94vh] flex flex-col overflow-hidden">
        {/* Top Bar — Royal Ocean Blue */}
        <div className="px-5 py-4 bg-gradient-to-r from-[#0F4C81] to-[#0284C7] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#E0F2FE]">
              {listing.category} · Product Intelligence &amp; Traceability
            </p>
            <h2 className="font-display text-xl sm:text-2xl font-semibold truncate">
              {listing.cropName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close product details"
            className="min-h-[40px] min-w-[40px] rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-4 sm:p-6 space-y-6 bg-[#F0F9FF]/45">
          {/* Hero: Image + Basic Info + Quick Actions */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 bg-white border border-[#BAE6FD] rounded-2xl p-4 sm:p-5">
            <div className="md:col-span-5">
              <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-[#E0F2FE]">
                <ProduceImage
                  src={listing.imageUrl}
                  alt={listing.cropName}
                  className="w-full h-full object-cover"
                />
                <span className="absolute top-3 left-3 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0F4C81]/95 text-[#E0F2FE] text-[11px] font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#38BDF8]" />
                  {listing.healthScore}% Quality
                </span>
              </div>
            </div>

            <div className="md:col-span-7 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full bg-[#E0F2FE] text-[#0F4C81] text-xs font-semibold">
                    {listing.grade}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-semibold">
                    {listing.edibilityStatus}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs pt-1">
                  <div>
                    <p className="text-[#335C7A]">Local Indian Name</p>
                    <p className="font-semibold text-[#0C2D48]">
                      {intel?.localIndianName || listing.localName || (loadingIntel ? "Loading…" : "Unavailable")}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#335C7A]">Scientific Name</p>
                    <p className="font-semibold italic text-[#0C2D48]">
                      {intel?.scientificName || listing.scientificName || (loadingIntel ? "Loading…" : "Unavailable")}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#335C7A]">Harvest Date</p>
                    <p className="font-semibold text-[#0C2D48] tabular-nums">
                      {listing.harvestDate || listing.createdAt.slice(0, 10)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#335C7A]">Available Quantity</p>
                    <p className="font-semibold text-[#0C2D48] tabular-nums">
                      {isSoldOut ? "Sold Out" : `${listing.quantityKg} kg`}
                    </p>
                  </div>
                </div>

                <div className="pt-2 border-t border-[#E0F2FE] flex items-end justify-between gap-3">
                  <div>
                    <p className="text-[11px] text-[#335C7A]">Farmer Selling Price</p>
                    <p className="text-3xl font-bold text-[#0F4C81] tabular-nums leading-none">
                      {formatInr(listing.farmerPricePerKg)}
                      <span className="text-xs font-normal text-[#335C7A]">/kg</span>
                    </p>
                  </div>
                  <div className="text-right text-xs">
                    <p className="text-[#335C7A]">Traceability ID</p>
                    <p className="font-mono font-semibold text-[#0C2D48]">
                      #{listing.listingId.slice(-8).toUpperCase()}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={isSoldOut}
                  onClick={() => {
                    onClose();
                    onOpenReserve(listing);
                  }}
                  className="min-h-[44px] px-3 rounded-xl bg-[#0F4C81] hover:bg-[#0A3A63] disabled:bg-slate-300 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ShoppingBag className="w-4 h-4 text-[#38BDF8]" />
                  {isSoldOut ? "Sold Out" : "Buy / Reserve"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenChat(listing);
                  }}
                  className="min-h-[44px] px-3 rounded-xl bg-[#E0F2FE] hover:bg-[#BAE6FD] border border-[#0284C7]/35 text-[#0F4C81] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4 text-[#0284C7]" />
                  Chat Farmer
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onBookFarmVisit();
                  }}
                  className="min-h-[44px] px-3 rounded-xl border border-[#1B5E20]/30 bg-[#EBF5EC] hover:bg-[#DCF0DE] text-[#1B5E20] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <CalendarCheck className="w-4 h-4" />
                  Book Farm Visit
                </button>
              </div>
            </div>
          </div>

          {/* Price Intelligence Visual Chart + AI Quality Report */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <section className="bg-white border border-[#BAE6FD] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-lg font-semibold text-[#0C2D48] flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-[#0284C7]" />
                  Price Intelligence
                </h3>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#E0F2FE] text-[#0F4C81]">
                  AI Estimate
                </span>
              </div>

              <div className="space-y-3">
                <div className="relative h-9 bg-[#F0F9FF] rounded-xl border border-[#BAE6FD] overflow-visible flex items-center px-2">
                  {/* AI fair price band */}
                  <div
                    style={{ left: `${aiMinPos}%`, width: `${aiMaxPos - aiMinPos}%` }}
                    className="absolute h-3 rounded-full bg-[#0EA5E9]/45 border border-[#0284C7]"
                    title={`AI market range: ₹${listing.estimatedPriceMin}–₹${listing.estimatedPriceMax}/kg`}
                  />
                  {/* Farmer selling price marker */}
                  <div
                    style={{ left: `${farmerPos}%` }}
                    className="absolute -translate-x-1/2 w-5 h-5 rounded-full bg-[#0F4C81] border-2 border-white shadow-md"
                    title={`Farmer price: ₹${listing.farmerPricePerKg}/kg`}
                  />
                </div>
                <div className="flex justify-between text-[11px] text-[#335C7A] tabular-nums">
                  <span>AI Min: ₹{listing.estimatedPriceMin}/kg</span>
                  <span>AI Avg: ₹{listing.estimatedPricePerKg}/kg</span>
                  <span>AI Max: ₹{listing.estimatedPriceMax}/kg</span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#F0F9FF] border border-[#BAE6FD] text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-[#335C7A]">Price difference vs AI avg</span>
                  <span className={`font-bold tabular-nums ${priceDiff <= 0 ? "text-emerald-700" : "text-amber-700"}`}>
                    {priceDiff < 0
                      ? `₹${Math.abs(priceDiff)}/kg below`
                      : priceDiff === 0
                        ? "Matches market avg"
                        : `₹${priceDiff}/kg above`}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#335C7A]">Bulk discounts</span>
                  <span className="font-medium text-[#0C2D48] text-right">
                    {listing.bulkDiscountNote || "Ask farmer in chat"}
                  </span>
                </div>
              </div>
            </section>

            <section className="bg-white border border-[#BAE6FD] rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-lg font-semibold text-[#0C2D48] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#1B5E20]" />
                  AI Quality Report
                </h3>
                <span className="text-lg font-bold text-[#1B5E20] tabular-nums">
                  {listing.healthScore}/100
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  style={{ width: `${listing.healthScore}%` }}
                  className={`h-full rounded-full ${
                    listing.healthScore >= 85
                      ? "bg-[#1B5E20]"
                      : listing.healthScore >= 65
                        ? "bg-[#F59E0B]"
                        : "bg-[#EA580C]"
                  }`}
                />
              </div>
              <ul className="space-y-1.5 text-xs text-[#0C2D48]">
                {listing.visualSummary.map((pt, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#1B5E20] shrink-0 mt-0.5" />
                    <span>{pt}</span>
                  </li>
                ))}
              </ul>
              <p className="text-[11px] text-[#335C7A] pt-1 border-t border-[#E0F2FE]">
                Inspected: {new Date(listing.createdAt).toLocaleString("en-IN")} · Visual AI check only (no lab certification claimed).
              </p>
            </section>
          </div>

          {/* Product Origin & Farmer Profile */}
          <section className="bg-white border border-[#BAE6FD] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wide text-[#0284C7]">
                Product Origin &amp; Verified Grower
              </p>
              <h3 className="font-display text-xl font-semibold text-[#0C2D48] flex items-center gap-2">
                {listing.farmerName}
                {listing.aadhaarVerified && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1B5E20] bg-[#EBF5EC] px-2 py-0.5 rounded-full">
                    <ShieldCheck className="w-3 h-3" /> Aadhaar Verified
                  </span>
                )}
              </h3>
              <div className="flex flex-wrap gap-3 text-xs text-[#335C7A]">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#0284C7]" /> {listing.location}
                </span>
                {listing.farmerPhone && (
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Phone className="w-3.5 h-3.5 text-[#0284C7]" /> {listing.farmerPhone}
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <Leaf className="w-3.5 h-3.5 text-[#1B5E20]" /> Season: {intel?.growingSeason || listing.growingSeason || "Seasonal"}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onBookFarmVisit();
              }}
              className="px-4 min-h-[42px] rounded-xl bg-[#0F4C81] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <CalendarCheck className="w-4 h-4 text-[#38BDF8]" />
              Visit This Farm
            </button>
          </section>

          {/* AI Product Intelligence Section */}
          <section className="bg-white border border-[#BAE6FD] rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-xl font-semibold text-[#0C2D48] flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-[#0284C7]" />
                AI Product Intelligence
              </h3>
              {loadingIntel ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-[#0284C7]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading reference data…
                </span>
              ) : (
                <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E]">
                  {intel?.source === "unavailable" ? "Connect Sarvam AI Key" : "Sarvam AI Reference Estimate"}
                </span>
              )}
            </div>

            {intel && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="p-3.5 rounded-xl bg-[#F0F9FF] border border-[#BAE6FD] space-y-1.5">
                    <p className="font-bold text-[#0F4C81] flex items-center gap-1.5">
                      <Leaf className="w-3.5 h-3.5" /> Nutrition &amp; Vitamins (General Ref.)
                    </p>
                    <p className="text-[#0C2D48] leading-relaxed">{intel.nutritionalSummary}</p>
                    <div className="flex flex-wrap gap-1 pt-1">
                      {intel.vitaminsAndMinerals.map((v, i) => (
                        <span key={i} className="px-2 py-0.5 rounded-full bg-white border border-[#BAE6FD] text-[10px] font-semibold text-[#0F4C81]">
                          {v}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#F0F9FF] border border-[#BAE6FD] space-y-1.5">
                    <p className="font-bold text-[#0F4C81] flex items-center gap-1.5">
                      <ChefHat className="w-3.5 h-3.5" /> Culinary / Practical Uses
                    </p>
                    <ul className="space-y-1 text-[#0C2D48]">
                      {intel.culinaryUses.map((u, i) => (
                        <li key={i}>• {u}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#FAF7F0] border border-[#E5E0D5] space-y-1">
                    <p className="font-bold text-[#17261A] flex items-center gap-1.5">
                      <Thermometer className="w-3.5 h-3.5 text-[#D97706]" /> Storage &amp; Shelf-Life
                    </p>
                    <p className="text-[#2D4432]">{intel.storageRecommendations}</p>
                    <p className="text-[#506154]">
                      <strong>Temp:</strong> {intel.recommendedStorageTemp} · <strong>Window:</strong> {intel.shelfLifeEstimate}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#FAF7F0] border border-[#E5E0D5] space-y-1">
                    <p className="font-bold text-[#17261A] flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5 text-[#0284C7]" /> Seasonality &amp; Transport
                    </p>
                    <p className="text-[#2D4432]">
                      <strong>Availability:</strong> {intel.seasonalAvailabilityIndia}
                    </p>
                    <p className="text-[#506154]">{intel.transportationRecommendations}</p>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2 text-[11px] text-amber-900">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <p>
                    <strong>Honesty &amp; Verification Notice:</strong> {intel.disclaimer}
                  </p>
                </div>
              </>
            )}

            <div className="flex items-start gap-2 text-[11px] text-[#335C7A]">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                Organic status, pesticide-free claims, and laboratory certifications are marked unavailable unless verified directly with the farmer.
              </span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
