import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  LogOut,
  MessageSquare,
  Phone,
  Search,
  ShieldCheck,
  ShoppingBag,
  UserCheck,
} from "lucide-react";
import { DEMO_BUYER_SEED, HERO_BANNER_IMAGE } from "../data/initialListings";
import type { BuyerProfile, ProduceCategory, ProduceListing } from "../types";
import { makeSafeId } from "../utils/security";
import { ProduceImage } from "./ProduceImage";

interface CustomerModeProps {
  currentBuyer: BuyerProfile | null;
  authUid: string;
  listings: ProduceListing[];
  ordersCount: number;
  messageCounts: Record<string, number>;
  onRegisterBuyer: (buyer: BuyerProfile) => Promise<void>;
  onLogoutBuyer: () => void;
  onOpenChat: (listing: ProduceListing) => void;
  onOpenReserve: (listing: ProduceListing) => void;
  onOpenOrders: () => void;
  onSwitchToFarmer: () => void;
}

const CATEGORIES: Array<"All" | ProduceCategory> = [
  "All",
  "Vegetable",
  "Fruit",
  "Leafy Greens",
  "Spice / Root",
  "Grain",
];

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  } catch {
    return "Today";
  }
}

export function CustomerMode({
  currentBuyer,
  authUid,
  listings,
  ordersCount,
  messageCounts,
  onRegisterBuyer,
  onLogoutBuyer,
  onOpenChat,
  onOpenReserve,
  onOpenOrders,
  onSwitchToFarmer,
}: CustomerModeProps) {
  const [selectedCategory, setSelectedCategory] = useState<"All" | ProduceCategory>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [buyerName, setBuyerName] = useState("");
  const [buyerEmail, setBuyerEmail] = useState("");
  const [regOpen, setRegOpen] = useState(false);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return listings.filter((item) => {
      const catOk = selectedCategory === "All" || item.category === selectedCategory;
      const qOk =
        !q ||
        item.cropName.toLowerCase().includes(q) ||
        item.farmerName.toLowerCase().includes(q) ||
        item.location.toLowerCase().includes(q);
      return catOk && qOk;
    });
  }, [listings, selectedCategory, searchQuery]);

  const handleBuyerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = buyerName.trim();
    const email = buyerEmail.trim();
    if (name.length < 2 || !email.includes("@")) return;
    await onRegisterBuyer({
      buyerId: makeSafeId("buyer"),
      ownerUid: authUid,
      fullName: name,
      email,
      liveStatus: "Online Now",
      lastSeen: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    });
    setRegOpen(false);
    setBuyerName("");
    setBuyerEmail("");
  };

  const handleDemoBuyer = async () => {
    await onRegisterBuyer({
      ...DEMO_BUYER_SEED,
      ownerUid: authUid,
      liveStatus: "Online Now",
      lastSeen: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    });
    setRegOpen(false);
  };

  return (
    <main className="pb-16">
      {/* Buyer Identity / Quick Login Strip */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-5">
        {currentBuyer ? (
          <div className="bg-[#FFFFFF] border border-[#E5E0D5] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-[#17261A]">
              <UserCheck className="w-4 h-4 text-[#1B5E20]" />
              <span className="font-semibold">{currentBuyer.fullName}</span>
              <span aria-hidden="true" className="text-[#C9C3B4]">·</span>
              <span className="text-[#506154]">{currentBuyer.email}</span>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onOpenOrders}
                className="font-semibold text-[#1B5E20] hover:underline inline-flex items-center gap-1 cursor-pointer tabular-nums"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                Orders ({ordersCount})
              </button>
              <button
                type="button"
                onClick={onLogoutBuyer}
                className="text-[#506154] hover:text-[#17261A] inline-flex items-center gap-1 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Switch
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-[#FFFFFF] border border-[#E5E0D5] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-[#506154]">
              <span className="font-semibold text-[#17261A]">Buyer account:</span> Sign in to
              reserve produce & receive direct farmer chat replies.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDemoBuyer}
                className="px-3.5 min-h-[38px] rounded-lg bg-[#EBF5EC] text-[#1B5E20] text-xs font-semibold hover:bg-[#DCF0DE] transition-colors cursor-pointer whitespace-nowrap"
              >
                Demo Buyer Login
              </button>
              <button
                type="button"
                onClick={() => setRegOpen((v) => !v)}
                className="px-3.5 min-h-[38px] rounded-lg border border-[#D8D3C6] text-[#17261A] text-xs font-medium hover:border-[#1B5E20] cursor-pointer whitespace-nowrap"
              >
                Register Buyer
              </button>
              <button
                type="button"
                onClick={onOpenOrders}
                className="px-3 min-h-[38px] text-xs font-medium text-[#506154] hover:text-[#17261A] tabular-nums cursor-pointer"
              >
                Orders ({ordersCount})
              </button>
            </div>
          </div>
        )}

        {!currentBuyer && regOpen && (
          <form
            onSubmit={handleBuyerSubmit}
            className="mt-3 bg-[#FFFFFF] border border-[#E5E0D5] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
          >
            <div>
              <label htmlFor="b-name" className="block text-xs font-medium text-[#506154] mb-1">
                Full Name
              </label>
              <input
                id="b-name"
                type="text"
                required
                value={buyerName}
                onChange={(e) => setBuyerName(e.target.value)}
                placeholder="Your full name"
                className="w-full min-h-[42px] px-3 rounded-lg border border-[#D8D3C6] text-sm focus:outline-none focus:border-[#1B5E20]"
              />
            </div>
            <div>
              <label htmlFor="b-email" className="block text-xs font-medium text-[#506154] mb-1">
                Email Address
              </label>
              <input
                id="b-email"
                type="email"
                required
                value={buyerEmail}
                onChange={(e) => setBuyerEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full min-h-[42px] px-3 rounded-lg border border-[#D8D3C6] text-sm focus:outline-none focus:border-[#1B5E20]"
              />
            </div>
            <button
              type="submit"
              className="min-h-[42px] px-4 rounded-lg bg-[#1B5E20] hover:bg-[#144A18] text-white text-sm font-semibold cursor-pointer"
            >
              Complete Registration
            </button>
          </form>
        )}
      </section>

      {/* Hero Split */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-8 pb-10 sm:pb-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-5 flex flex-col justify-center space-y-5">
            <p className="text-xs font-medium text-[#1B5E20] tracking-wide">
              Direct From Verified Farms to Your Home
            </p>
            <h1 className="font-display text-4xl sm:text-5xl font-semibold text-[#17261A] tracking-tight leading-[1.08]">
              Fresh daily harvests from Aadhaar-verified farmers
            </h1>
            <p className="text-base text-[#506154] leading-relaxed max-w-lg">
              Every listing is photo-verified today for sharpness, edibility, and fair ₹/kg pricing.
              Chat directly with growers or reserve farm-fresh produce for pickup and local delivery.
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-1">
              <button
                type="button"
                onClick={() =>
                  document.getElementById("happyfarm-grid")?.scrollIntoView({ behavior: "smooth" })
                }
                className="px-6 min-h-[48px] bg-[#1B5E20] hover:bg-[#144A18] text-white text-sm font-semibold rounded-xl inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                Explore Verified Harvest
                <ArrowDown className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onSwitchToFarmer}
                className="text-sm font-medium text-[#17261A] hover:text-[#1B5E20] underline underline-offset-4 cursor-pointer"
              >
                Sell as a Verified Farmer
              </button>
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="relative h-64 sm:h-80 lg:h-full lg:min-h-[360px] rounded-2xl overflow-hidden bg-[#EFECE3] border border-[#E5E0D5]">
              <ProduceImage
                src={HERO_BANNER_IMAGE}
                alt="HappyFarm verified morning harvest"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 p-5 bg-gradient-to-t from-black/70 via-black/30 to-transparent">
                <p className="text-xs font-medium text-white/95">
                  HappyFarm · Direct From Verified Farms to Your Home
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Filter & Search Toolbar */}
      <section
        id="happyfarm-grid"
        className="max-w-7xl mx-auto px-4 sm:px-6 pt-4 pb-6 border-t border-[#E5E0D5]"
      >
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#17261A]">
              Live verified marketplace
            </h2>
            <p className="text-sm text-[#506154] mt-1 tabular-nums">
              Showing {filtered.length} of {listings.length} verified farm batches
            </p>
          </div>
          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-[#506154] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search crop, farmer, or town…"
              className="w-full min-h-[44px] pl-10 pr-4 bg-[#FFFFFF] border border-[#D8D3C6] rounded-xl text-sm focus:outline-none focus:border-[#1B5E20]"
            />
          </div>
        </div>

        <div className="mt-5 flex items-center gap-2 overflow-x-auto pb-1">
          {CATEGORIES.map((category) => {
            const active = selectedCategory === category;
            return (
              <button
                key={category}
                type="button"
                onClick={() => setSelectedCategory(category)}
                className={`px-4 min-h-[38px] text-xs sm:text-sm font-medium rounded-lg border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? "bg-[#1B5E20] text-white border-[#1B5E20]"
                    : "bg-[#FFFFFF] text-[#506154] border-[#E5E0D5] hover:text-[#17261A]"
                }`}
              >
                {category}
              </button>
            );
          })}
        </div>
      </section>

      {/* Listings Grid */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filtered.map((item) => {
            const isSafe = item.edibilityStatus === "Safe & Healthy to Eat";
            const isSoldOut = item.quantityKg <= 0 || item.status === "sold_out";
            const expanded = expandedId === item.listingId;
            const msgCount = messageCounts[item.listingId] || 0;
            const diff = item.farmerPricePerKg - item.estimatedPricePerKg;

            return (
              <article
                key={item.listingId}
                className="bg-[#FFFFFF] border border-[#E5E0D5] rounded-2xl overflow-hidden flex flex-col transition-transform duration-150 hover:-translate-y-0.5 hover:shadow-sm"
              >
                <div className="relative aspect-[4/3] w-full bg-[#EFECE3] overflow-hidden shrink-0">
                  <ProduceImage
                    src={item.imageUrl}
                    alt={`${item.cropName} from ${item.farmerName}`}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-x-0 top-0 p-3 flex items-center justify-between bg-gradient-to-b from-black/55 to-transparent">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#1B5E20]/95 text-white text-[11px] font-medium">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      Live Verified Today
                    </span>
                    <span className="text-[11px] font-medium text-white/95 tabular-nums">
                      {formatTime(item.createdAt)}
                    </span>
                  </div>
                </div>

                <div className="p-5 flex-1 flex flex-col gap-3.5">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs text-[#506154]">
                      <span>{item.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {isSoldOut ? "Sold out" : `${item.quantityKg} kg left`}
                      </span>
                    </div>
                    <h3 className="font-display text-xl font-semibold text-[#17261A]">
                      {item.cropName}
                    </h3>
                    <div className="text-xs text-[#506154] space-y-0.5 pt-0.5">
                      <p className="font-medium text-[#17261A] flex items-center gap-1.5">
                        <span>{item.farmerName}</span>
                        {item.aadhaarVerified && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#1B5E20] font-medium">
                            · <ShieldCheck className="w-3 h-3" /> Aadhaar Verified Farmer
                          </span>
                        )}
                      </p>
                      <p className="inline-flex items-center gap-1.5 tabular-nums">
                        <Phone className="w-3 h-3" />
                        <span>{item.farmerPhone}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.location}</span>
                      </p>
                    </div>
                  </div>

                  {/* AI Health Score */}
                  <div
                    className={`px-3 py-2 rounded-lg border flex items-center gap-2 text-xs font-medium ${
                      isSafe
                        ? "bg-[#EBF5EC] border-[#1B5E20]/20 text-[#1B5E20]"
                        : "bg-[#FEF7E6] border-[#B45309]/25 text-[#92400E]"
                    }`}
                  >
                    {isSafe ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                    )}
                    <span className="tabular-nums">
                      {item.healthScore}% Fresh · {item.edibilityStatus}
                    </span>
                  </div>

                  {/* Pricing Comparison */}
                  <div className="pt-3 border-t border-[#EFECE3] flex items-end justify-between gap-3">
                    <div>
                      <p className="text-[11px] text-[#506154]">Farmer’s price</p>
                      <p className="text-2xl font-semibold text-[#17261A] tabular-nums leading-tight">
                        ₹{item.farmerPricePerKg}
                        <span className="text-xs font-normal text-[#506154]">/kg</span>
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[11px] text-[#506154]">AI fair price</p>
                      <p className="text-xs font-medium text-[#17261A] tabular-nums">
                        ₹{item.estimatedPriceMin}–₹{item.estimatedPriceMax}/kg
                      </p>
                      <p
                        className={`text-[11px] font-medium tabular-nums ${
                          diff <= 0 ? "text-[#1B5E20]" : "text-[#92400E]"
                        }`}
                      >
                        {diff < 0
                          ? `₹${Math.abs(diff)} below avg`
                          : diff === 0
                            ? "Matches fair avg"
                            : `₹${diff} above avg`}
                      </p>
                    </div>
                  </div>

                  {/* Visual Inspection Accordion */}
                  <div>
                    <button
                      type="button"
                      onClick={() => setExpandedId(expanded ? null : item.listingId)}
                      className="w-full flex items-center justify-between text-xs text-[#506154] hover:text-[#17261A] py-1 cursor-pointer"
                    >
                      <span>{item.grade} · {item.shelfLifeNote}</span>
                      {expanded ? (
                        <ChevronUp className="w-4 h-4 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 shrink-0" />
                      )}
                    </button>
                    {expanded && (
                      <ul className="mt-2 p-3 rounded-lg bg-[#FAF7F0] border border-[#EFECE3] space-y-1.5 text-xs text-[#2D4432]">
                        {item.visualSummary.map((pt, i) => (
                          <li key={i}>• {pt}</li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="mt-auto pt-2 grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => onOpenChat(item)}
                      className="min-h-[44px] px-3 rounded-xl border border-[#D8D3C6] hover:border-[#1B5E20] text-[#17261A] text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-[#1B5E20]" />
                      Chat{msgCount > 0 ? ` (${msgCount})` : ""}
                    </button>
                    <button
                      type="button"
                      disabled={isSoldOut}
                      onClick={() => onOpenReserve(item)}
                      className="min-h-[44px] px-3 rounded-xl bg-[#1B5E20] hover:bg-[#144A18] disabled:bg-[#C6D1C8] disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <ShoppingBag className="w-3.5 h-3.5" />
                      {isSoldOut ? "Sold Out" : "Buy / Reserve"}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}
