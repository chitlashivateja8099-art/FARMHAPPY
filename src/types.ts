export type PortalMode = "farmer" | "buyer" | "ceo";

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
  quality_grade: QualityGrade;
  edibility_status: EdibilityStatus;
  is_sellable: boolean;
  inspection_points: string[];
  estimated_price_min_inr: number;
  estimated_price_max_inr: number;
  estimated_price_suggested_inr: number;
  shelf_life_note: string;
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
  shelfLifeNote: string;
  aadhaarVerified: boolean;
  status: "active" | "sold_out";
  createdAt: string;
  isUserUploaded?: boolean;
}

export interface CeoPaymentConfig {
  upiId: string;
  accountName: string;
}

export interface OrderRecord {
  orderId: string;
  listingId: string;
  cropName: string;
  imageUrl: string;
  buyerUid: string;
  buyerName: string;
  buyerEmail: string;
  farmerUid: string;
  farmerName: string;
  farmerPhone: string;
  location: string;
  quantityKg: number;
  pricePerKg: number;
  totalPrice: number;
  totalAmount?: number;
  farmerNetPayout?: number;
  ceoPlatformShare?: number;
  farmerShare95?: number;
  farmerUpi?: string;
  ceoCommission5?: number;
  ceoUpi?: string;
  paymentStatus?: string;
  paymentUtr?: string;
  farmerUtr?: string;
  ceoUtr?: string;
  fulfillment: "pickup" | "delivery";
  note: string;
  status: "reserved" | "confirmed" | "completed" | "cancelled";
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

export type NotificationEventType =
  | "farmer_registered"
  | "farmer_login"
  | "buyer_registered"
  | "buyer_login"
  | "phone_link_requested"
  | "listing_verified"
  | "photo_rejected"
  | "order_created"
  | "chat_message"
  | "agro_twin_analyzed"
  | "farm_visit_booked"
  | "farm_visit_updated";

export type NotificationDeliveryStatus =
  | "sent_emailjs"
  | "queued_firestore_mail"
  | "logged_preview"
  | "failed";

export interface AdminNotification {
  notificationId: string;
  eventType: NotificationEventType;
  subject: string;
  summary: string;
  bodyText: string;
  recipientEmail: string;
  deliveryStatus: NotificationDeliveryStatus;
  channel: string;
  actorUid: string;
  timestamp: string;
}

export interface EmailJsConfig {
  serviceId: string;
  templateId: string;
  publicKey: string;
}

export interface CeoAlertConfig {
  ceoMobileNumber: string;
  webhookUrl: string;
  browserPushEnabled: boolean;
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

export type FarmVisitStatus = "pending" | "approved" | "rescheduled";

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

export interface CustomFirebaseConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

export const CEO_EMAIL = "chitlashivateja8099@gmail.com" as const;
