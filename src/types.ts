export type PortalMode = "farmer" | "buyer";

export type PreferredLanguage = "en-IN" | "hi-IN" | "te-IN";

export type ProduceCategory =
  | "Vegetable"
  | "Fruit"
  | "Grain"
  | "Leafy Greens"
  | "Spice / Root"
  | "Cash Crop / Cotton"
  | "Pulse / Legume";

export type QualityGrade =
  | "Grade A: Premium Fresh"
  | "Grade B: Good / Ripe"
  | "Grade C: Fair / Quick Sale"
  | "Rejected";

export type EdibilityStatus =
  | "Safe & Healthy to Eat"
  | "Consume Soon"
  | "Not Safe to Sell";

export type RejectionReason =
  | "none"
  | "blurry"
  | "dark"
  | "obstructed"
  | "not_produce";

export interface ProduceEvaluationResult {
  is_clear: boolean;
  needs_better_lighting_or_focus?: boolean;
  rejection_reason: RejectionReason;
  clarity_feedback: string;
  crop_name: string;
  category: ProduceCategory;
  health_score: number;
  quality_score?: number;
  quality_grade: QualityGrade;
  edibility_status: EdibilityStatus;
  is_sellable: boolean;
  visible_defects?: string[];
  freshness_assessment?: string;
  cleanliness?: string;
  inspection_points: string[];
  detailed_inspection_report?: string;
  estimated_price_min_inr: number;
  estimated_price_max_inr: number;
  estimated_price_suggested_inr: number;
  shelf_life_note: string;
  model_used?: string;
}

export interface ProductIntelligence {
  localIndianName: string;
  scientificName: string;
  nutritionalSummary: string;
  vitaminsAndMinerals: string[];
  culinaryUses: string[];
  storageRecommendations: string;
  recommendedStorageTemp: string;
  shelfLifeEstimate: string;
  seasonalAvailabilityIndia: string;
  growingSeason: string;
  ripenessInformation: string;
  gradeExplanation: string;
  transportationRecommendations: string;
  visibleDefectsNote: string;
  disclaimer: string;
  source?: "sarvam_server" | "gemini_server" | "gemini_client" | "unavailable";
}

export type FarmerLiveStatus =
  | "Online Now"
  | "Capturing Photo"
  | "Active Seller"
  | "Offline";

export type FarmerAccountStatus = "verified" | "pending" | "suspended";

export interface FarmerProfile {
  farmerId: string;
  ownerUid: string;
  fullName: string;
  email: string;
  phoneNumber: string;
  aadhaarMasked: string;
  aadhaarHash: string;
  location: string;
  farmBio?: string;
  growingSeason?: string;
  verified: boolean;
  accountStatus: FarmerAccountStatus;
  liveStatus: FarmerLiveStatus;
  blurryRejections: number;
  lastSeen: string;
  createdAt: string;
}

export type BuyerLiveStatus =
  | "Online Now"
  | "Browsing Marketplace"
  | "Chatting with Farmer"
  | "Offline";

export interface BuyerProfile {
  buyerId: string;
  ownerUid: string;
  fullName: string;
  email: string;
  phoneNumber?: string;
  feedbackCallOptIn?: boolean;
  preferredLanguage?: PreferredLanguage;
  liveStatus: BuyerLiveStatus;
  lastSeen: string;
  createdAt: string;
}

export interface ProduceListing {
  listingId: string;
  farmerId: string;
  ownerUid: string;
  farmerName: string;
  farmerEmail?: string;
  farmerPhone: string;
  location: string;
  cropName: string;
  localName?: string;
  scientificName?: string;
  category: ProduceCategory;
  quantityKg: number;
  imageUrl: string;
  healthScore: number;
  grade: Exclude<QualityGrade, "Rejected">;
  edibilityStatus: Exclude<EdibilityStatus, "Not Safe to Sell">;
  visualSummary: string[];
  estimatedPricePerKg: number;
  estimatedPriceMin: number;
  estimatedPriceMax: number;
  farmerPricePerKg: number;
  bulkDiscountNote?: string;
  harvestDate?: string;
  growingSeason?: string;
  shelfLifeNote: string;
  aiIntelligence?: ProductIntelligence;
  aadhaarVerified: boolean;
  status: "active" | "sold_out" | "archived";
  createdAt: string;
  isUserUploaded?: boolean;
}

export interface OrderRecord {
  orderId: string;
  listingId: string;
  farmerId?: string;
  cropName: string;
  imageUrl: string;
  buyerUid: string;
  buyerName: string;
  buyerEmail: string;
  buyerPhone?: string;
  farmerUid: string;
  farmerName: string;
  farmerPhone: string;
  location: string;
  quantityKg: number;
  pricePerKg: number;
  totalPrice: number;
  // Server-calculated internal 95% / 5% split (pending gateway split integration)
  farmerPayoutAmount?: number;
  platformCommissionAmount?: number;
  settlementStatus?: "pending_manual_settlement" | "scheduled_split" | "settled" | "refunded";
  paymentStatus?: "pending" | "paid" | "failed" | "refunded";
  paymentUtr?: string;
  fulfillment: "pickup" | "delivery";
  note: string;
  feedbackCallOptIn?: boolean;
  preferredLanguage?: PreferredLanguage;
  feedbackCallStatus?: string;
  status: "reserved" | "confirmed" | "delivered" | "completed" | "cancelled";
  deliveredAt?: string;
  createdAt: string;
}

export interface ChatMessage {
  messageId: string;
  listingId: string;
  senderUid: string;
  farmerUid: string;
  buyerUid: string;
  senderRole: "farmer" | "buyer";
  senderName: string;
  text: string;
  timestamp: string;
}

export interface FeedbackResponseRecord {
  id: string;
  orderId: string;
  farmerId?: string;
  farmerUid?: string;
  buyerUid?: string;
  cropName: string;
  source: "voice_call" | "in_app";
  receivedSuccessfully: boolean | null;
  qualitySatisfied: boolean | null;
  wasFresh: boolean | null;
  priceReasonable: boolean | null;
  farmerExperience: string;
  wouldPurchaseAgain: boolean | null;
  suggestions: string;
  satisfactionScore: number;
  aiSummary: string;
  createdAt: string;
}

export interface AgroTwinZone {
  zoneId: string;
  name: string;
  row: number;
  col: number;
  healthScore: number;
  moistureScore: number;
  fertilityScore: number;
  status: "optimal" | "moderate" | "needs_water";
  note: string;
}

export interface AgroTwinCropPrediction {
  cropName: string;
  category: string;
  suitabilityScore: number;
  expectedYieldPerAcre: string;
  estimatedProfitPerAcreInr: number;
  irrigationSchedule: string;
  fertilizerAdvice: string;
  reason: string;
}

export interface AgroTwinAnalysisResult {
  overallHealthScore: number;
  bestZoneHeadline: string;
  verdictSummary: string;
  soilAssessment: string;
  irrigationPriority: string;
  zones: AgroTwinZone[];
  cropPredictions: AgroTwinCropPrediction[];
  analysisSource?: "gemini_server" | "gemini_client" | "local_simulation";
}

export interface AgroTwinReport extends AgroTwinAnalysisResult {
  twinId: string;
  farmerId: string;
  ownerUid: string;
  farmerName: string;
  location: string;
  imageUrl?: string;
  soilInputs: {
    soilType: string;
    ph: string;
    nitrogen: string;
    phosphorus: string;
    potassium: string;
    acreage: string;
  };
  waterSlider: number;
  fertilizerSlider: number;
  createdAt: string;
}

export type FarmVisitTimeSlot = "Morning (7:00 AM - 10:30 AM)" | "Evening (4:00 PM - 6:30 PM)";

export type FarmVisitPurpose =
  | "Inspect Crops"
  | "Direct Bulk Purchase"
  | "Family Farm Tour";

export type FarmVisitStatus = "pending" | "approved" | "rejected" | "rescheduled";

export interface FarmVisitRequest {
  visitId: string;
  farmerId: string;
  farmerUid: string;
  farmerName: string;
  farmerPhone: string;
  location: string;
  agroTwinScore: number;
  buyerUid: string;
  buyerName: string;
  buyerEmail: string;
  buyerPhone?: string;
  preferredDate: string;
  timeSlot: FarmVisitTimeSlot;
  visitorsCount: number;
  purpose: FarmVisitPurpose;
  notes?: string;
  status: FarmVisitStatus;
  rescheduleDate?: string;
  rescheduleNote?: string;
  createdAt: string;
}
