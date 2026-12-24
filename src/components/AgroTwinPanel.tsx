import { useMemo, useRef, useState } from "react";
import {
  Box,
  Camera,
  CheckCircle2,
  Droplets,
  FlaskConical,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Save,
  Sparkles,
  Sprout,
  TrendingUp,
} from "lucide-react";
import { analyzeFarmForAgroTwin } from "../services/geminiService";
import type { AgroTwinReport, FarmerProfile } from "../types";
import { compressImageForAI, formatInr, makeSafeId } from "../utils/security";
import {
  AgroTwin3DCanvas,
  computeAdjustedZone,
  type WeatherMode,
} from "./AgroTwin3DCanvas";

interface AgroTwinPanelProps {
  currentFarmer: FarmerProfile;
  authUid: string;
  savedReports: AgroTwinReport[];
  onSaveReport: (report: AgroTwinReport) => Promise<void>;
}

const SOIL_TYPES = [
  "Black Cotton Soil (Regur)",
  "Red Loamy Soil",
  "Alluvial Silt Loam",
  "Red Laterite Orchard Soil",
  "Sandy Loam",
  "Clay Loam",
];

export function AgroTwinPanel({
  currentFarmer,
  authUid,
  savedReports,
  onSaveReport,
}: AgroTwinPanelProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);

  const farmerReports = useMemo(
    () => savedReports.filter((r) => r.farmerId === currentFarmer.farmerId),
    [savedReports, currentFarmer.farmerId]
  );

  const latest = farmerReports[0] || savedReports[0] || null;

  const [farmPhotoUrl, setFarmPhotoUrl] = useState<string | null>(null);
  const [soilType, setSoilType] = useState(latest?.soilInputs.soilType || SOIL_TYPES[0]);
  const [ph, setPh] = useState(latest?.soilInputs.ph || "6.9");
  const [nitrogen, setNitrogen] = useState(latest?.soilInputs.nitrogen || "250");
  const [phosphorus, setPhosphorus] = useState(latest?.soilInputs.phosphorus || "45");
  const [potassium, setPotassium] = useState(latest?.soilInputs.potassium || "300");
  const [acreage, setAcreage] = useState(latest?.soilInputs.acreage || "3.5");

  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [activeReport, setActiveReport] = useState<AgroTwinReport | null>(latest);

  const [waterLevel, setWaterLevel] = useState(latest?.waterSlider ?? 68);
  const [fertilizerLevel, setFertilizerLevel] = useState(latest?.fertilizerSlider ?? 65);
  const [weather, setWeather] = useState<WeatherMode>("sunny");
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(
    latest?.zones?.[0]?.zoneId || "plot-A"
  );
  const [saving, setSaving] = useState(false);
  const [saveBanner, setSaveBanner] = useState<string | null>(null);

  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === "string") {
        const compressed = await compressImageForAI(reader.result, 800, 0.75);
        setFarmPhotoUrl(compressed);
        setAnalysisError(null);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleRunAnalysis = async () => {
    setAnalyzing(true);
    setAnalysisError(null);
    setSaveBanner(null);
    try {
      const soilInputs = { soilType, ph, nitrogen, phosphorus, potassium, acreage };
      const result = await analyzeFarmForAgroTwin({
        imageDataUrl: farmPhotoUrl,
        soilInputs,
        farmerName: currentFarmer.fullName,
        location: currentFarmer.location,
      });

      const report: AgroTwinReport = {
        ...result,
        twinId: makeSafeId("twin"),
        farmerId: currentFarmer.farmerId,
        ownerUid: authUid,
        farmerName: currentFarmer.fullName,
        location: currentFarmer.location,
        imageUrl: farmPhotoUrl || undefined,
        soilInputs,
        waterSlider: waterLevel,
        fertilizerSlider: fertilizerLevel,
        createdAt: new Date().toISOString(),
      };

      setActiveReport(report);
      const best = [...report.zones].sort((a, b) => b.healthScore - a.healthScore)[0];
      setSelectedZoneId(best?.zoneId || "plot-A");
      await onSaveReport(report);
      setSaveBanner("AgroTwin Digital Twin report analyzed & saved to Firestore (agro_twins).");
    } catch (err: any) {
      setAnalysisError(err?.message || "Failed to analyze farm plot. Please retry.");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSaveSnapshot = async () => {
    if (!activeReport) return;
    setSaving(true);
    try {
      const updated: AgroTwinReport = {
        ...activeReport,
        twinId: activeReport.twinId || makeSafeId("twin"),
        farmerId: currentFarmer.farmerId,
        ownerUid: authUid,
        waterSlider: waterLevel,
        fertilizerSlider: fertilizerLevel,
        overallHealthScore: adjustedAvgHealth,
        createdAt: new Date().toISOString(),
      };
      await onSaveReport(updated);
      setSaveBanner("Updated What-If Digital Twin snapshot saved to agro_twins!");
    } finally {
      setSaving(false);
    }
  };

  const adjustedZones = useMemo(() => {
    if (!activeReport) return [];
    return activeReport.zones.map((z) =>
      computeAdjustedZone(z, waterLevel, fertilizerLevel)
    );
  }, [activeReport, waterLevel, fertilizerLevel]);

  const adjustedAvgHealth = useMemo(() => {
    if (adjustedZones.length === 0) return 0;
    return Math.round(
      adjustedZones.reduce((sum, z) => sum + z.healthScore, 0) / adjustedZones.length
    );
  }, [adjustedZones]);

  const yieldMultiplier = useMemo(() => {
    const base = activeReport?.overallHealthScore || 80;
    return Math.max(0.65, Math.min(1.28, adjustedAvgHealth / Math.max(40, base)));
  }, [adjustedAvgHealth, activeReport]);

  const selectedZone = adjustedZones.find((z) => z.zoneId === selectedZoneId) || adjustedZones[0];

  return (
    <div className="space-y-6">
      {/* AgroTwin Intro Banner (Forest Green + Harvest Gold Theme) */}
      <div className="rounded-2xl bg-gradient-to-r from-[#1B5E20] via-[#1E6B24] to-[#144A18] text-white p-5 sm:p-6 border border-[#F59E0B]/30 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F59E0B] text-[#17261A] text-[11px] font-bold tracking-wide">
            <Box className="w-3.5 h-3.5" />
            AgroTwin Digital Twin Technology
          </div>
          <h2 className="font-display text-2xl sm:text-3xl font-semibold">
            3D Farm Visualization & Crop Prediction
          </h2>
          <p className="text-sm text-emerald-50/90 max-w-2xl">
            Upload a field or soil photo to pinpoint which farm zone is healthiest, predict your top 3
            most profitable crops, and simulate irrigation & fertilizer in real-time 3D.
          </p>
        </div>
        {activeReport && (
          <div className="shrink-0 bg-white/10 backdrop-blur-sm border border-[#F59E0B]/40 rounded-2xl px-5 py-3 text-center">
            <p className="text-[11px] uppercase tracking-wider text-[#FEF3C7]">Live Twin Health</p>
            <p className="text-4xl font-bold text-[#FBBF24] tabular-nums">{adjustedAvgHealth}</p>
            <p className="text-[11px] text-emerald-50/80">out of 100</p>
          </div>
        )}
      </div>

      {/* Step 1: Photo Capture & Optional Soil Inputs */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 bg-white border border-[#D97706]/25 rounded-2xl p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-lg font-semibold text-[#17261A] flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-[#1B5E20] text-[#FEF3C7] text-xs font-bold flex items-center justify-center">
                1
              </span>
              Farm Photo & Soil Inputs
            </h3>
            <span className="text-[11px] font-medium text-[#D97706] bg-[#FEF3C7] px-2 py-0.5 rounded-md">
              Gemini Vision AI
            </span>
          </div>

          <div className="relative aspect-[16/10] rounded-xl overflow-hidden bg-[#FEF3C7]/45 border border-dashed border-[#D97706]/45 flex items-center justify-center">
            {farmPhotoUrl ? (
              <>
                <img
                  src={farmPhotoUrl}
                  alt="Captured farm plot preview"
                  className="w-full h-full object-cover"
                />
                <div className="absolute bottom-2 right-2 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => cameraRef.current?.click()}
                    className="px-2.5 py-1.5 rounded-lg bg-white/95 text-[#17261A] text-xs font-semibold shadow-xs inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5 text-[#1B5E20]" /> Retake
                  </button>
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="px-2.5 py-1.5 rounded-lg bg-white/95 text-[#17261A] text-xs font-semibold shadow-xs inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-[#D97706]" /> Upload
                  </button>
                </div>
              </>
            ) : (
              <div className="text-center p-5 space-y-2.5">
                <Sprout className="w-9 h-9 text-[#1B5E20]/70 mx-auto" />
                <p className="text-xs font-medium text-[#17261A]">
                  Capture your field, soil bed, or crop rows
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => cameraRef.current?.click()}
                    className="px-3 min-h-[38px] rounded-lg bg-[#1B5E20] hover:bg-[#144A18] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" /> Field Camera
                  </button>
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="px-3 min-h-[38px] rounded-lg bg-[#FEF3C7] border border-[#D97706]/40 text-[#92400E] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ImageIcon className="w-3.5 h-3.5" /> Gallery Upload
                  </button>
                </div>
              </div>
            )}
          </div>

          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handlePhotoSelect}
            className="hidden"
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            onChange={handlePhotoSelect}
            className="hidden"
          />

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="col-span-2">
              <label className="block font-medium text-[#506154] mb-1">Soil Type</label>
              <select
                value={soilType}
                onChange={(e) => setSoilType(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] bg-white text-xs focus:outline-none focus:border-[#1B5E20]"
              >
                {SOIL_TYPES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-[#506154] mb-1">Soil pH</label>
              <input
                type="text"
                value={ph}
                onChange={(e) => setPh(e.target.value)}
                placeholder="6.8"
                className="w-full min-h-[38px] px-3 rounded-lg border border-[#D8D3C6] tabular-nums"
              />
            </div>
            <div>
              <label className="block font-medium text-[#506154] mb-1">Acreage</label>
              <input
                type="text"
                value={acreage}
                onChange={(e) => setAcreage(e.target.value)}
                placeholder="3.5"
                className="w-full min-h-[38px] px-3 rounded-lg border border-[#D8D3C6] tabular-nums"
              />
            </div>
            <div className="col-span-2 grid grid-cols-3 gap-2">
              <div>
                <label className="block font-medium text-[#506154] mb-1">N (kg/ha)</label>
                <input
                  type="text"
                  value={nitrogen}
                  onChange={(e) => setNitrogen(e.target.value)}
                  className="w-full min-h-[36px] px-2.5 rounded-lg border border-[#D8D3C6] tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-[#506154] mb-1">P (kg/ha)</label>
                <input
                  type="text"
                  value={phosphorus}
                  onChange={(e) => setPhosphorus(e.target.value)}
                  className="w-full min-h-[36px] px-2.5 rounded-lg border border-[#D8D3C6] tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-[#506154] mb-1">K (kg/ha)</label>
                <input
                  type="text"
                  value={potassium}
                  onChange={(e) => setPotassium(e.target.value)}
                  className="w-full min-h-[36px] px-2.5 rounded-lg border border-[#D8D3C6] tabular-nums"
                />
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={analyzing}
            onClick={handleRunAnalysis}
            className="w-full min-h-[46px] rounded-xl bg-[#1B5E20] hover:bg-[#144A18] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm"
          >
            {analyzing ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#FBBF24]" />
            ) : (
              <Sparkles className="w-4 h-4 text-[#FBBF24]" />
            )}
            {analyzing ? "Analyzing Field & Generating 3D Twin…" : "Analyze Land & Update 3D Twin"}
          </button>

          {analysisError && (
            <p className="p-3 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/30 text-xs text-[#991B1B]">
              {analysisError}
            </p>
          )}
          {saveBanner && (
            <p className="p-3 rounded-xl bg-[#EBF5EC] border border-[#1B5E20]/25 text-xs text-[#1B5E20] font-medium flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{saveBanner}</span>
            </p>
          )}
        </div>

        {/* Step 2: Interactive 3D Digital Twin Visualization */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white border border-[#1B5E20]/20 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-lg font-semibold text-[#17261A] flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-[#D97706] text-white text-xs font-bold flex items-center justify-center">
                  2
                </span>
                Interactive 3D Digital Twin
              </h3>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-medium text-[#506154]">
                  {activeReport?.analysisSource === "gemini_server" ||
                  activeReport?.analysisSource === "gemini_client"
                    ? "Gemini Vision AI Verified"
                    : "Interactive Agronomic Twin"}
                </span>
                <button
                  type="button"
                  disabled={saving || !activeReport}
                  onClick={handleSaveSnapshot}
                  className="px-3 min-h-[34px] rounded-lg bg-[#FEF3C7] border border-[#D97706]/35 hover:bg-[#FDE68A] text-[#92400E] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? "Saving…" : "Save Twin"}
                </button>
              </div>
            </div>

            {activeReport ? (
              <>
                <AgroTwin3DCanvas
                  zones={activeReport.zones}
                  waterLevel={waterLevel}
                  fertilizerLevel={fertilizerLevel}
                  weather={weather}
                  onWeatherChange={setWeather}
                  selectedZoneId={selectedZoneId}
                  onSelectZone={setSelectedZoneId}
                />

                {/* What-If Sliders */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl bg-[#FEF3C7]/40 border border-[#D97706]/25">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-[#17261A]">
                      <span className="inline-flex items-center gap-1.5 text-[#0284C7]">
                        <Droplets className="w-4 h-4" /> Water / Irrigation Simulation
                      </span>
                      <span className="tabular-nums text-[#1B5E20]">{waterLevel}%</span>
                    </div>
                    <input
                      type="range"
                      min={15}
                      max={100}
                      value={waterLevel}
                      onChange={(e) => setWaterLevel(Number(e.target.value))}
                      className="w-full accent-[#0284C7]"
                    />
                    <p className="text-[10px] text-[#506154]">
                      Adjust to preview moisture recovery across dry plots in 3D.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-[#17261A]">
                      <span className="inline-flex items-center gap-1.5 text-[#D97706]">
                        <FlaskConical className="w-4 h-4" /> Fertilizer / Nutrient Boost
                      </span>
                      <span className="tabular-nums text-[#1B5E20]">{fertilizerLevel}%</span>
                    </div>
                    <input
                      type="range"
                      min={15}
                      max={100}
                      value={fertilizerLevel}
                      onChange={(e) => setFertilizerLevel(Number(e.target.value))}
                      className="w-full accent-[#D97706]"
                    />
                    <p className="text-[10px] text-[#506154]">
                      Yield impact multiplier:{" "}
                      <strong className="text-[#1B5E20] tabular-nums">
                        {Math.round(yieldMultiplier * 100)}%
                      </strong>
                    </p>
                  </div>
                </div>

                {/* Selected Zone Inspector */}
                {selectedZone && (
                  <div className="p-4 rounded-xl bg-[#EBF5EC] border border-[#1B5E20]/20 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-[#1B5E20]">
                          Selected Zone Inspector
                        </p>
                        <h4 className="font-display text-lg font-semibold text-[#17261A]">
                          {selectedZone.name}
                        </h4>
                      </div>
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-bold tabular-nums ${
                          selectedZone.status === "optimal"
                            ? "bg-[#1B5E20] text-white"
                            : selectedZone.status === "moderate"
                              ? "bg-[#F59E0B] text-[#17261A]"
                              : "bg-[#EA580C] text-white"
                        }`}
                      >
                        {selectedZone.healthScore}/100 ·{" "}
                        {selectedZone.status === "optimal"
                          ? "Best / Optimal"
                          : selectedZone.status === "moderate"
                            ? "Moderate"
                            : "Needs Water"}
                      </span>
                    </div>
                    <p className="text-xs text-[#2D4432]">{selectedZone.note}</p>
                    <div className="grid grid-cols-3 gap-2 pt-1 text-center text-xs">
                      <div className="bg-white rounded-lg p-2 border border-[#1B5E20]/15">
                        <p className="text-[10px] text-[#506154]">Health</p>
                        <p className="font-bold text-[#1B5E20] tabular-nums">
                          {selectedZone.healthScore}%
                        </p>
                      </div>
                      <div className="bg-white rounded-lg p-2 border border-[#1B5E20]/15">
                        <p className="text-[10px] text-[#506154]">Moisture</p>
                        <p className="font-bold text-[#0284C7] tabular-nums">
                          {selectedZone.moistureScore}%
                        </p>
                      </div>
                      <div className="bg-white rounded-lg p-2 border border-[#1B5E20]/15">
                        <p className="text-[10px] text-[#506154]">Fertility</p>
                        <p className="font-bold text-[#D97706] tabular-nums">
                          {selectedZone.fertilityScore}%
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="py-16 text-center text-sm text-[#506154]">
                Upload a farm photo and click <strong>Analyze Land & Update 3D Twin</strong> to
                generate your interactive 3D terrain.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* AI Land Suitability Verdict & Top 3 Crop Predictions */}
      {activeReport && (
        <section className="space-y-4">
          <div className="bg-[#FEF3C7]/60 border border-[#D97706]/35 rounded-2xl p-5 space-y-2">
            <p className="text-xs font-bold uppercase tracking-wide text-[#B45309] flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5" />
              Which Farm Zone is Best / Nice?
            </p>
            <h3 className="font-display text-xl sm:text-2xl font-semibold text-[#17261A]">
              {activeReport.bestZoneHeadline}
            </h3>
            <p className="text-sm text-[#451A03] leading-relaxed">{activeReport.verdictSummary}</p>
            <div className="flex flex-wrap gap-4 pt-2 text-xs text-[#78350F]">
              <span>
                <strong>Soil:</strong> {activeReport.soilAssessment}
              </span>
              <span>
                <strong>Irrigation Priority:</strong> {activeReport.irrigationPriority}
              </span>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="font-display text-xl font-semibold text-[#17261A] flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-[#1B5E20]" />
              Top 3 Most Profitable Crop Predictions
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {activeReport.cropPredictions.map((crop, idx) => {
                const adjustedProfit = Math.round(
                  crop.estimatedProfitPerAcreInr * yieldMultiplier
                );
                return (
                  <article
                    key={crop.cropName}
                    className="bg-white border border-[#1B5E20]/20 rounded-2xl p-5 flex flex-col gap-3 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="inline-block px-2 py-0.5 rounded-md bg-[#FEF3C7] text-[#B45309] text-[10px] font-bold mb-1">
                          #{idx + 1} Pick · {crop.category}
                        </span>
                        <h4 className="font-display text-lg font-semibold text-[#17261A]">
                          {crop.cropName}
                        </h4>
                      </div>
                      <span className="text-lg font-bold text-[#1B5E20] tabular-nums">
                        {crop.suitabilityScore}%
                      </span>
                    </div>
                    <p className="text-xs text-[#506154] leading-relaxed">{crop.reason}</p>
                    <div className="p-3 rounded-xl bg-[#EBF5EC] border border-[#1B5E20]/15 text-xs space-y-1">
                      <div className="flex justify-between">
                        <span className="text-[#506154]">Expected Yield</span>
                        <span className="font-semibold text-[#17261A]">
                          {crop.expectedYieldPerAcre}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#506154]">Est. Profit / Acre</span>
                        <span className="font-bold text-[#1B5E20] tabular-nums">
                          {formatInr(adjustedProfit)}
                        </span>
                      </div>
                    </div>
                    <div className="text-[11px] text-[#2D4432] space-y-1 mt-auto pt-2 border-t border-[#EFECE3]">
                      <p>
                        <strong className="text-[#0284C7]">Irrigation:</strong>{" "}
                        {crop.irrigationSchedule}
                      </p>
                      <p>
                        <strong className="text-[#D97706]">Fertilizer:</strong>{" "}
                        {crop.fertilizerAdvice}
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
