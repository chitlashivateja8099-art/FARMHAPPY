import { useMemo, useState } from "react";
import {
  CalendarCheck,
  CheckCircle2,
  Clock,
  MapPin,
  Phone,
  ShieldCheck,
  Sprout,
  Users,
} from "lucide-react";
import type {
  AgroTwinReport,
  BuyerProfile,
  FarmerProfile,
  FarmVisitPurpose,
  FarmVisitRequest,
  FarmVisitTimeSlot,
  ProduceListing,
} from "../types";
import { makeSafeId } from "../utils/security";

interface FarmVisitTabProps {
  currentBuyer: BuyerProfile | null;
  authUid: string;
  farmers: FarmerProfile[];
  listings: ProduceListing[];
  agroTwins: AgroTwinReport[];
  farmVisits: FarmVisitRequest[];
  onBookVisit: (visit: FarmVisitRequest) => Promise<void>;
}

const TIME_SLOTS: FarmVisitTimeSlot[] = [
  "Morning (7:00 AM - 10:30 AM)",
  "Evening (4:00 PM - 6:30 PM)",
];

const PURPOSES: FarmVisitPurpose[] = [
  "Inspect Crops",
  "Direct Bulk Purchase",
  "Family Farm Tour",
];

export function FarmVisitTab({
  currentBuyer,
  authUid,
  farmers,
  listings,
  agroTwins,
  farmVisits,
  onBookVisit,
}: FarmVisitTabProps) {
  const verifiedFarms = useMemo(() => {
    return farmers
      .filter((f) => f.accountStatus !== "suspended")
      .map((f) => {
        const twin = agroTwins.find((t) => t.farmerId === f.farmerId);
        const crops = Array.from(
          new Set(
            listings
              .filter((l) => l.farmerId === f.farmerId)
              .map((l) => l.cropName)
          )
        );
        return {
          farmer: f,
          agroTwinScore: twin?.overallHealthScore ?? 82,
          bestZone: twin?.bestZoneHeadline ?? "Plot A — High Fertility & Optimal Moisture",
          crops: crops.length > 0 ? crops : twin?.cropPredictions.map((c) => c.cropName) ?? ["Seasonal Fresh Harvest"],
        };
      });
  }, [farmers, listings, agroTwins]);

  const [selectedFarmerId, setSelectedFarmerId] = useState(
    verifiedFarms[0]?.farmer.farmerId || ""
  );
  const [preferredDate, setPreferredDate] = useState(
    new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 10)
  );
  const [timeSlot, setTimeSlot] = useState<FarmVisitTimeSlot>(TIME_SLOTS[0]);
  const [visitorsCount, setVisitorsCount] = useState(2);
  const [purpose, setPurpose] = useState<FarmVisitPurpose>("Inspect Crops");
  const [buyerName, setBuyerName] = useState(currentBuyer?.fullName || "");
  const [buyerEmail, setBuyerEmail] = useState(currentBuyer?.email || "");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const activeFarm =
    verifiedFarms.find((f) => f.farmer.farmerId === selectedFarmerId) ||
    verifiedFarms[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFarm) return;
    setSubmitting(true);
    setSuccessMsg(null);
    try {
      const visit: FarmVisitRequest = {
        visitId: makeSafeId("visit"),
        farmerId: activeFarm.farmer.farmerId,
        farmerUid: activeFarm.farmer.ownerUid,
        farmerName: activeFarm.farmer.fullName,
        farmerPhone: activeFarm.farmer.phoneNumber,
        location: activeFarm.farmer.location,
        agroTwinScore: activeFarm.agroTwinScore,
        buyerUid: authUid,
        buyerName: buyerName.trim() || currentBuyer?.fullName || "HappyFarm Buyer",
        buyerEmail: buyerEmail.trim() || currentBuyer?.email || "buyer@happyfarm.demo",
        preferredDate,
        timeSlot,
        visitorsCount: Math.max(1, Math.min(25, Number(visitorsCount) || 1)),
        purpose,
        notes: notes.trim(),
        status: "pending",
        createdAt: new Date().toISOString(),
      };
      await onBookVisit(visit);
      setNotes("");
      setSuccessMsg(
        `Visit request sent to ${visit.farmerName} for ${visit.preferredDate} (${visit.timeSlot}).`
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header Banner — Royal Ocean Blue & Sky Cyan */}
      <section className="rounded-2xl bg-gradient-to-r from-[#0F4C81] via-[#0369A1] to-[#0284C7] text-white p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <p className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#E0F2FE] text-[#0F4C81] text-[11px] font-bold">
            <CalendarCheck className="w-3.5 h-3.5" />
            Agri-Tourism & Direct Farm Inspection
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-semibold">
            Book a Verified Farm Visit
          </h2>
          <p className="text-sm text-sky-100 max-w-2xl">
            Walk the crop rows yourself, inspect AgroTwin health-scored fields in person, pick
            harvest-fresh produce, or plan a bulk farm-gate purchase directly with verified farmers.
          </p>
        </div>
        <div className="shrink-0 bg-white/15 backdrop-blur-sm border border-white/25 rounded-2xl px-5 py-3 text-center">
          <p className="text-[11px] uppercase tracking-wide text-sky-100">Verified Farms</p>
          <p className="text-3xl font-bold tabular-nums">{verifiedFarms.length}</p>
        </div>
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Browse Verified Farms */}
        <div className="lg:col-span-7 space-y-4">
          <h3 className="font-display text-xl font-semibold text-[#0C2D48]">
            1. Select a Verified Farm
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {verifiedFarms.map(({ farmer, agroTwinScore, bestZone, crops }) => {
              const selected = activeFarm?.farmer.farmerId === farmer.farmerId;
              return (
                <button
                  key={farmer.farmerId}
                  type="button"
                  onClick={() => setSelectedFarmerId(farmer.farmerId)}
                  className={`text-left rounded-2xl p-5 border transition-all cursor-pointer space-y-3 ${
                    selected
                      ? "bg-[#E0F2FE]/65 border-[#0284C7] ring-2 ring-[#0EA5E9]/40 shadow-sm"
                      : "bg-white border-[#BAE6FD] hover:border-[#0284C7]/60"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0284C7]">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Aadhaar Verified
                      </span>
                      <h4 className="font-display text-lg font-semibold text-[#0C2D48]">
                        {farmer.fullName}
                      </h4>
                    </div>
                    <div className="shrink-0 text-center bg-[#0F4C81] text-white rounded-xl px-2.5 py-1.5">
                      <p className="text-[9px] uppercase text-sky-200 leading-none">AgroTwin</p>
                      <p className="text-base font-bold tabular-nums leading-tight">
                        {agroTwinScore}
                      </p>
                    </div>
                  </div>

                  <div className="text-xs text-[#335C7A] space-y-1">
                    <p className="flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />
                      <span>{farmer.location}</span>
                    </p>
                    <p className="flex items-center gap-1.5 tabular-nums">
                      <Phone className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />
                      <span>{farmer.phoneNumber}</span>
                    </p>
                  </div>

                  <p className="text-[11px] bg-white/80 border border-[#BAE6FD] rounded-lg px-2.5 py-1.5 text-[#0F4C81] font-medium">
                    Best Zone: {bestZone}
                  </p>

                  <div className="flex flex-wrap gap-1.5">
                    {crops.slice(0, 3).map((crop) => (
                      <span
                        key={crop}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E0F2FE] text-[#0F4C81] text-[10px] font-semibold"
                      >
                        <Sprout className="w-3 h-3" />
                        {crop}
                      </span>
                    ))}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Booking Form */}
        <div className="lg:col-span-5 bg-white border border-[#0284C7]/30 rounded-2xl p-5 sm:p-6 space-y-4 shadow-xs">
          <div>
            <h3 className="font-display text-xl font-semibold text-[#0C2D48]">
              2. Schedule Your Visit
            </h3>
            {activeFarm && (
              <p className="text-xs text-[#0284C7] font-medium mt-0.5">
                Visiting: <strong>{activeFarm.farmer.fullName}</strong> ·{" "}
                {activeFarm.farmer.location}
              </p>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#335C7A] mb-1">
                  Your Name
                </label>
                <input
                  type="text"
                  required
                  value={buyerName}
                  onChange={(e) => setBuyerName(e.target.value)}
                  placeholder="Priya Nair"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#BAE6FD] text-sm focus:outline-none focus:border-[#0284C7]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#335C7A] mb-1">
                  Your Email
                </label>
                <input
                  type="email"
                  required
                  value={buyerEmail}
                  onChange={(e) => setBuyerEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#BAE6FD] text-sm focus:outline-none focus:border-[#0284C7]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#335C7A] mb-1">
                  Preferred Date
                </label>
                <input
                  type="date"
                  required
                  value={preferredDate}
                  onChange={(e) => setPreferredDate(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#BAE6FD] text-sm focus:outline-none focus:border-[#0284C7]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#335C7A] mb-1">
                  Visitors
                </label>
                <input
                  type="number"
                  min={1}
                  max={25}
                  required
                  value={visitorsCount}
                  onChange={(e) => setVisitorsCount(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#BAE6FD] text-sm tabular-nums focus:outline-none focus:border-[#0284C7]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#335C7A] mb-1">
                Time Slot
              </label>
              <div className="grid grid-cols-1 gap-2">
                {TIME_SLOTS.map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => setTimeSlot(slot)}
                    className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold text-left inline-flex items-center gap-2 cursor-pointer ${
                      timeSlot === slot
                        ? "bg-[#E0F2FE] border-[#0284C7] text-[#0F4C81]"
                        : "border-[#BAE6FD] text-[#335C7A] hover:bg-[#F0F9FF]"
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    {slot}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#335C7A] mb-1">
                Purpose of Visit
              </label>
              <select
                value={purpose}
                onChange={(e) => setPurpose(e.target.value as FarmVisitPurpose)}
                className="w-full min-h-[42px] px-3 rounded-xl border border-[#BAE6FD] bg-white text-sm focus:outline-none focus:border-[#0284C7]"
              >
                {PURPOSES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#335C7A] mb-1">
                Notes for Farmer (optional)
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Crops you'd like to inspect or bulk quantities needed…"
                className="w-full p-3 rounded-xl border border-[#BAE6FD] text-sm focus:outline-none focus:border-[#0284C7]"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || !activeFarm}
              className="w-full min-h-[48px] rounded-xl bg-[#0F4C81] hover:bg-[#0A3A63] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm"
            >
              <CalendarCheck className="w-4 h-4 text-[#38BDF8]" />
              {submitting ? "Booking Visit…" : "Confirm Farm Visit Request"}
            </button>
          </form>

          {successMsg && (
            <div className="p-3 rounded-xl bg-[#E0F2FE] border border-[#0284C7]/35 text-xs text-[#0F4C81] font-medium flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#0284C7]" />
              <span>{successMsg}</span>
            </div>
          )}
        </div>
      </section>

      {/* Buyer's Scheduled Farm Visits */}
      {farmVisits.length > 0 && (
        <section className="space-y-3 pt-4 border-t border-[#BAE6FD]">
          <h3 className="font-display text-xl font-semibold text-[#0C2D48]">
            Scheduled Farm Visits ({farmVisits.length})
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {farmVisits.map((v) => (
              <div
                key={v.visitId}
                className="bg-white border border-[#BAE6FD] rounded-2xl p-4 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-bold text-[#0284C7]">{v.purpose}</p>
                    <h4 className="font-display text-base font-semibold text-[#0C2D48]">
                      {v.farmerName}
                    </h4>
                    <p className="text-xs text-[#335C7A]">{v.location}</p>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold capitalize ${
                      v.status === "approved"
                        ? "bg-emerald-100 text-emerald-800"
                        : v.status === "rescheduled"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-[#E0F2FE] text-[#0F4C81]"
                    }`}
                  >
                    {v.status}
                  </span>
                </div>
                <div className="text-xs text-[#335C7A] space-y-0.5 pt-1 border-t border-[#E0F2FE]">
                  <p className="tabular-nums">
                    <strong>Date:</strong> {v.rescheduleDate || v.preferredDate} ·{" "}
                    <Users className="w-3 h-3 inline mb-0.5" /> {v.visitorsCount}
                  </p>
                  <p>
                    <strong>Slot:</strong> {v.timeSlot}
                  </p>
                  {v.rescheduleNote && (
                    <p className="text-amber-800 font-medium">
                      Farmer note: {v.rescheduleNote}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
