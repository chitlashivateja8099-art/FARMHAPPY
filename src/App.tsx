import { useEffect, useMemo, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { ChatDrawer } from "./components/ChatDrawer";
import { CustomerMode } from "./components/CustomerMode";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { FarmerMode } from "./components/FarmerMode";
import { Header, type SupabaseConnectionState } from "./components/Header";
import { MobileCaptureView } from "./components/MobileCaptureView";
import { OrdersDrawer } from "./components/OrdersDrawer";
import { ReserveModal } from "./components/ReserveModal";
import { SarvamAssistantDrawer } from "./components/SarvamAssistantDrawer";
import {
  INITIAL_AGRO_TWINS,
  INITIAL_BUYERS,
  INITIAL_FARM_VISITS,
  INITIAL_FARMERS,
  INITIAL_LISTINGS,
  INITIAL_MESSAGES,
} from "./data/initialListings";
import {
  sendServerNotification,
  submitServerOrder,
  triggerOrderDelivered,
} from "./services/apiService";
import {
  getSupabaseClient,
  isSchemaError,
  isSupabaseConfigured,
  isUuid,
  testSupabaseConnection,
} from "./services/supabaseClient";
import type {
  AgroTwinReport,
  BuyerLiveStatus,
  BuyerProfile,
  ChatMessage,
  FarmerLiveStatus,
  FarmerProfile,
  FarmVisitRequest,
  FeedbackResponseRecord,
  OrderRecord,
  PortalMode,
  PreferredLanguage,
  ProduceListing,
} from "./types";
import { makeSafeId } from "./utils/security";

const KEYS = {
  farmers: "happyfarm_farmers_v3",
  buyers: "happyfarm_buyers_v3",
  listings: "happyfarm_listings_v3",
  orders: "happyfarm_orders_v3",
  messages: "happyfarm_messages_v3",
  agroTwins: "happyfarm_agro_twins_v3",
  farmVisits: "happyfarm_farm_visits_v3",
  feedbacks: "happyfarm_feedback_responses_v3",
  activeFarmer: "happyfarm_active_farmer_v3",
  activeBuyer: "happyfarm_active_buyer_v3",
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

const VALID_CATEGORIES = new Set<ProduceListing["category"]>([
  "Vegetable",
  "Fruit",
  "Grain",
  "Leafy Greens",
  "Spice / Root",
  "Cash Crop / Cotton",
  "Pulse / Legume",
]);

function normalizeCategory(raw: unknown): ProduceListing["category"] {
  const s = String(raw || "");
  if (VALID_CATEGORIES.has(s as ProduceListing["category"])) {
    return s as ProduceListing["category"];
  }
  return "Vegetable";
}

function logSupabaseQueryWarning(operation: string, error: { code?: string; message?: string } | null) {
  if (!error) return;
  if (isSchemaError(error)) {
    console.warn(`[Supabase][${operation}] Schema mismatch (${error.code}): ${error.message}`);
  } else {
    console.warn(`[Supabase][${operation}] Query error (${error.code || "unknown"}): ${error.message}`);
  }
}

/**
 * Maps a row from the ACTUAL live `public.products` table:
 * id (uuid), title, name, category, price, unit, quantity, description,
 * location, image_url, seller_id (uuid), status, created_at, updated_at.
 */
function mapDbProduct(row: any): ProduceListing {
  const id = String(row.id || "");
  const price = Number(row.price) || 0;
  const quantity = Number(row.quantity) || 0;
  const status: ProduceListing["status"] =
    row.status === "sold_out"
      ? "sold_out"
      : row.status === "archived"
        ? "archived"
        : "active";
  const description = typeof row.description === "string" ? row.description.trim() : "";

  return {
    listingId: id,
    farmerId: row.seller_id ? String(row.seller_id) : "supabase-seller",
    ownerUid: row.seller_id ? String(row.seller_id) : "supabase-seller",
    farmerName: "Verified Farmer",
    farmerPhone: "",
    location: row.location || "India",
    cropName: row.title || row.name || "Fresh Produce",
    category: normalizeCategory(row.category),
    quantityKg: quantity,
    imageUrl: row.image_url || "",
    healthScore: 85,
    grade: "Grade A: Premium Fresh",
    edibilityStatus: "Safe & Healthy to Eat",
    visualSummary: description ? [description] : [],
    estimatedPricePerKg: price,
    estimatedPriceMin: price,
    estimatedPriceMax: price,
    farmerPricePerKg: price,
    shelfLifeNote: row.unit ? `Sold per ${row.unit}` : "Harvested fresh",
    aadhaarVerified: true,
    status,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

const ACTUAL_PRODUCT_COLUMNS =
  "id, title, name, category, price, unit, quantity, description, location, image_url, seller_id, status, created_at, updated_at";

function AppContent() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const mobileSessionId =
    params.get("mode") === "mobile-capture" ? params.get("sessionId") : null;

  const [portal, setPortal] = useState<PortalMode>("buyer");
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [supabaseState, setSupabaseState] = useState<SupabaseConnectionState>("not_configured");
  const [supabaseStatusMsg, setSupabaseStatusMsg] = useState<string>("");

  const [farmers, setFarmers] = useState<FarmerProfile[]>(() =>
    loadJson(KEYS.farmers, INITIAL_FARMERS)
  );
  const [buyers, setBuyers] = useState<BuyerProfile[]>(() =>
    loadJson(KEYS.buyers, INITIAL_BUYERS)
  );
  const [listings, setListings] = useState<ProduceListing[]>(() =>
    loadJson(KEYS.listings, INITIAL_LISTINGS)
  );
  const [orders, setOrders] = useState<OrderRecord[]>(() =>
    loadJson(KEYS.orders, [])
  );
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    loadJson(KEYS.messages, INITIAL_MESSAGES)
  );
  const [agroTwins, setAgroTwins] = useState<AgroTwinReport[]>(() =>
    loadJson(KEYS.agroTwins, INITIAL_AGRO_TWINS)
  );
  const [farmVisits, setFarmVisits] = useState<FarmVisitRequest[]>(() =>
    loadJson(KEYS.farmVisits, INITIAL_FARM_VISITS)
  );
  const [feedbackResponses, setFeedbackResponses] = useState<FeedbackResponseRecord[]>(() =>
    loadJson(KEYS.feedbacks, [])
  );

  const [currentFarmer, setCurrentFarmer] = useState<FarmerProfile | null>(() =>
    loadJson(KEYS.activeFarmer, null)
  );
  const [currentBuyer, setCurrentBuyer] = useState<BuyerProfile | null>(() =>
    loadJson(KEYS.activeBuyer, null)
  );

  const [chatListing, setChatListing] = useState<ProduceListing | null>(null);
  const [reserveListing, setReserveListing] = useState<ProduceListing | null>(null);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [statusToast, setStatusToast] = useState<string | null>(null);

  useEffect(() => saveJson(KEYS.farmers, farmers), [farmers]);
  useEffect(() => saveJson(KEYS.buyers, buyers), [buyers]);
  useEffect(() => saveJson(KEYS.listings, listings), [listings]);
  useEffect(() => saveJson(KEYS.orders, orders), [orders]);
  useEffect(() => saveJson(KEYS.messages, messages), [messages]);
  useEffect(() => saveJson(KEYS.agroTwins, agroTwins), [agroTwins]);
  useEffect(() => saveJson(KEYS.farmVisits, farmVisits), [farmVisits]);
  useEffect(() => saveJson(KEYS.feedbacks, feedbackResponses), [feedbackResponses]);
  useEffect(() => saveJson(KEYS.activeFarmer, currentFarmer), [currentFarmer]);
  useEffect(() => saveJson(KEYS.activeBuyer, currentBuyer), [currentBuyer]);

  useEffect(() => {
    if (!statusToast) return;
    const t = window.setTimeout(() => setStatusToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [statusToast]);

  // Supabase Auth + GENUINE Live Connection Test + Initial Sync + Realtime Subscriptions
  useEffect(() => {
    if (mobileSessionId) return;
    if (!isSupabaseConfigured()) {
      setSupabaseState("not_configured");
      setSupabaseStatusMsg("Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to root .env");
      return;
    }
    const supabase = getSupabaseClient();
    if (!supabase) {
      setSupabaseState("error");
      setSupabaseStatusMsg("Could not initialize Supabase client.");
      return;
    }

    let active = true;
    setSupabaseState("checking");
    testSupabaseConnection().then((res) => {
      if (!active) return;
      setSupabaseState(res.state);
      setSupabaseStatusMsg(res.message);
    });

    supabase.auth.getUser().then(({ data }) => {
      if (active) setAuthUser(data.user ?? null);
    });
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setAuthUser(session?.user ?? null);
    });

    // Hydrate public products using ONLY columns that actually exist on `public.products`
    supabase
      .from("products")
      .select(ACTUAL_PRODUCT_COLUMNS)
      .in("status", ["active", "sold_out"])
      .order("created_at", { ascending: false })
      .limit(60)
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          logSupabaseQueryWarning("products.select", error);
          return;
        }
        if (data && data.length > 0) {
          const remote = data.map(mapDbProduct);
          setListings((prev) => {
            const ids = new Set(remote.map((r) => r.listingId));
            return [...remote, ...prev.filter((p) => !ids.has(p.listingId))];
          });
        }
      });

    // Realtime subscription for messages & products
    const channel = supabase
      .channel("happyfarm-realtime")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          const row = payload.new as any;
          if (!row?.message_id) return;
          const incoming: ChatMessage = {
            messageId: row.message_id,
            listingId: String(row.product_id || row.listing_id || ""),
            senderUid: row.sender_uid || "remote",
            farmerUid: row.farmer_uid || "",
            buyerUid: row.buyer_uid || "",
            senderRole: row.sender_role === "farmer" ? "farmer" : "buyer",
            senderName: row.sender_name || "User",
            text: row.text || "",
            timestamp: row.created_at || new Date().toISOString(),
          };
          setMessages((prev) =>
            prev.some((m) => m.messageId === incoming.messageId) ? prev : [...prev, incoming]
          );
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "products" },
        (payload) => {
          if (payload.eventType === "DELETE") {
            const id = (payload.old as any)?.id;
            if (id) setListings((prev) => prev.filter((l) => l.listingId !== String(id)));
            return;
          }
          if (!payload.new || !(payload.new as any).id) return;
          const mapped = mapDbProduct(payload.new);
          setListings((prev) => [mapped, ...prev.filter((l) => l.listingId !== mapped.listingId)]);
        }
      )
      .subscribe();

    return () => {
      active = false;
      authListener.subscription.unsubscribe();
      supabase.removeChannel(channel);
    };
  }, [mobileSessionId]);

  const messageCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const m of messages) {
      counts[m.listingId] = (counts[m.listingId] || 0) + 1;
    }
    return counts;
  }, [messages]);

  if (mobileSessionId) {
    return <MobileCaptureView sessionId={mobileSessionId} />;
  }

  const authUid = authUser?.id || "local-preview";

  const updateFarmerLiveStatus = (farmerId: string, liveStatus: FarmerLiveStatus) => {
    const now = new Date().toISOString();
    setFarmers((prev) =>
      prev.map((f) => (f.farmerId === farmerId ? { ...f, liveStatus, lastSeen: now } : f))
    );
    setCurrentFarmer((prev) =>
      prev && prev.farmerId === farmerId ? { ...prev, liveStatus, lastSeen: now } : prev
    );
    const supabase = getSupabaseClient();
    if (supabase && authUser) {
      supabase
        .from("farmers")
        .update({ live_status: liveStatus, last_seen: now })
        .eq("farmer_id", farmerId)
        .then(({ error }) => logSupabaseQueryWarning("farmers.update", error));
    }
  };

  const updateBuyerLiveStatus = (buyerId: string, liveStatus: BuyerLiveStatus) => {
    const now = new Date().toISOString();
    setBuyers((prev) =>
      prev.map((b) => (b.buyerId === buyerId ? { ...b, liveStatus, lastSeen: now } : b))
    );
    setCurrentBuyer((prev) =>
      prev && prev.buyerId === buyerId ? { ...prev, liveStatus, lastSeen: now } : prev
    );
    const supabase = getSupabaseClient();
    if (supabase && authUser) {
      supabase
        .from("buyers")
        .update({ live_status: liveStatus, last_seen: now })
        .eq("buyer_id", buyerId)
        .then(({ error }) => logSupabaseQueryWarning("buyers.update", error));
    }
  };

  const handleRegisterFarmer = async (farmer: FarmerProfile, isDemoLogin = false) => {
    setCurrentFarmer(farmer);
    setFarmers((prev) => [farmer, ...prev.filter((f) => f.farmerId !== farmer.farmerId)]);

    const supabase = getSupabaseClient();
    if (supabase && authUser) {
      try {
        const { error } = await supabase.from("farmers").upsert({
          farmer_id: farmer.farmerId,
          owner_uid: authUser.id,
          full_name: farmer.fullName,
          email: farmer.email,
          phone_number: farmer.phoneNumber,
          aadhaar_masked: farmer.aadhaarMasked,
          aadhaar_hash: farmer.aadhaarHash,
          location: farmer.location,
          verified: true,
          account_status: "verified",
          live_status: "Online Now",
        });
        if (error) logSupabaseQueryWarning("farmers.upsert", error);
      } catch (err) {
        console.warn("[Supabase][farmers.upsert] Failed:", err);
      }
    }

    sendServerNotification({
      eventKey: `farmer_reg:${farmer.farmerId}:${isDemoLogin ? "login" : "new"}`,
      eventType: isDemoLogin ? "farmer_login" : "farmer_registered",
      title: `${isDemoLogin ? "Farmer Signed In" : "New Farmer Registered"}: ${farmer.fullName}`,
      description: `${farmer.fullName} from ${farmer.location} accessed the HappyFarm Farmer Portal.`,
      details: {
        Name: farmer.fullName,
        Email: farmer.email,
        Phone: farmer.phoneNumber,
        "Masked Aadhaar": farmer.aadhaarMasked,
        Location: farmer.location,
      },
    });
  };

  const handleRegisterBuyer = async (buyer: BuyerProfile) => {
    setCurrentBuyer(buyer);
    setBuyers((prev) => [buyer, ...prev.filter((b) => b.buyerId !== buyer.buyerId)]);

    const supabase = getSupabaseClient();
    if (supabase && authUser) {
      try {
        const { error } = await supabase.from("buyers").upsert({
          buyer_id: buyer.buyerId,
          owner_uid: authUser.id,
          full_name: buyer.fullName,
          email: buyer.email,
          phone_number: buyer.phoneNumber || null,
          feedback_call_opt_in: buyer.feedbackCallOptIn !== false,
          preferred_language: buyer.preferredLanguage || "en-IN",
          live_status: "Online Now",
        });
        if (error) logSupabaseQueryWarning("buyers.upsert", error);
      } catch (err) {
        console.warn("[Supabase][buyers.upsert] Failed:", err);
      }
    }

    sendServerNotification({
      eventKey: `buyer_reg:${buyer.buyerId}`,
      eventType: "buyer_registered",
      title: `New Buyer Registered: ${buyer.fullName}`,
      description: `${buyer.fullName} (${buyer.email}) signed into the HappyFarm Buyer Portal.`,
      details: { Name: buyer.fullName, Email: buyer.email },
    });
  };

  const handlePhoneLinkRequested = async (farmer: FarmerProfile, captureUrl: string) => {
    sendServerNotification({
      eventType: "farmer_phone_capture_link",
      title: `Phone Capture Link Generated: ${farmer.fullName}`,
      description: `${farmer.fullName} created a QR mobile camera capture session.`,
      details: { Farmer: farmer.fullName, Email: farmer.email, "Session URL": captureUrl },
    });
  };

  const handlePublishListing = async (listing: ProduceListing) => {
    setListings((prev) => [listing, ...prev]);

    const supabase = getSupabaseClient();
    if (supabase && authUser) {
      try {
        const productUuid = isUuid(listing.listingId)
          ? listing.listingId
          : typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : undefined;

        const descriptionParts = [
          listing.visualSummary.length > 0 ? listing.visualSummary.join(" ") : "",
          `${listing.grade} (${listing.healthScore}% quality) · ${listing.edibilityStatus}`,
          listing.farmerName ? `Farmer: ${listing.farmerName}` : "",
          listing.shelfLifeNote || "",
        ].filter(Boolean);

        const rowPayload: Record<string, unknown> = {
          ...(productUuid ? { id: productUuid } : {}),
          title: listing.cropName,
          name: listing.cropName,
          category: listing.category,
          price: listing.farmerPricePerKg,
          unit: "kg",
          quantity: listing.quantityKg,
          description: descriptionParts.join(" | ").slice(0, 1000),
          location: listing.location,
          image_url: listing.imageUrl,
          seller_id: authUser.id,
          status: "active",
        };

        const { data, error } = await supabase
          .from("products")
          .upsert(rowPayload)
          .select("id")
          .single();

        if (error) {
          logSupabaseQueryWarning("products.upsert", error);
          setStatusToast(`Listing saved locally (Supabase warning: ${error.message})`);
        } else if (data?.id && data.id !== listing.listingId) {
          const oldId = listing.listingId;
          const dbId = String(data.id);
          setListings((prev) =>
            prev.map((l) => (l.listingId === oldId ? { ...l, listingId: dbId } : l))
          );
        }
      } catch (err) {
        console.warn("[Supabase][products.upsert] Failed:", err);
      }
    }

    sendServerNotification({
      eventKey: `listing_new:${listing.listingId}`,
      eventType: "farmer_listing_created",
      title: `New Crop Listing: ${listing.cropName}`,
      description: `${listing.farmerName} published ${listing.quantityKg} kg of ${listing.cropName} (${listing.healthScore}% quality) at ₹${listing.farmerPricePerKg}/kg.`,
      details: {
        Crop: listing.cropName,
        Category: listing.category,
        Farmer: listing.farmerName,
        Location: listing.location,
        Quantity: `${listing.quantityKg} kg`,
        "Farmer Price": `₹${listing.farmerPricePerKg}/kg`,
        "AI Market Range": `₹${listing.estimatedPriceMin}–₹${listing.estimatedPriceMax}/kg`,
        Grade: listing.grade,
      },
    });
  };

  const handleDeleteListing = (listingId: string) => {
    const target = listings.find((l) => l.listingId === listingId);
    setListings((prev) => prev.filter((l) => l.listingId !== listingId));
    const supabase = getSupabaseClient();
    if (supabase && authUser && isUuid(listingId)) {
      supabase
        .from("products")
        .delete()
        .eq("id", listingId)
        .then(({ error }) => logSupabaseQueryWarning("products.delete", error));
    }
    if (target) {
      sendServerNotification({
        eventKey: `listing_del:${listingId}`,
        eventType: "farmer_listing_removed",
        title: `Listing Removed: ${target.cropName}`,
        description: `${target.farmerName} removed the listing for ${target.cropName}.`,
        details: { Crop: target.cropName, Farmer: target.farmerName, Location: target.location },
      });
    }
  };

  const handlePhotoRejected = async (farmer: FarmerProfile, reason: string) => {
    const nextRejections = (farmer.blurryRejections || 0) + 1;
    setFarmers((prev) =>
      prev.map((f) => (f.farmerId === farmer.farmerId ? { ...f, blurryRejections: nextRejections } : f))
    );
    sendServerNotification({
      eventType: "security_photo_rejected",
      title: `Quality Check Blocked: ${farmer.fullName}`,
      description: `Photo rejected during AI inspection: ${reason}.`,
      details: { Farmer: farmer.fullName, Reason: reason },
    });
  };

  const handleSaveAgroTwin = async (report: AgroTwinReport) => {
    setAgroTwins((prev) => [report, ...prev.filter((r) => r.twinId !== report.twinId)]);
    const supabase = getSupabaseClient();
    if (supabase && authUser) {
      try {
        const { error } = await supabase.from("agro_twins").upsert({
          twin_id: report.twinId,
          farmer_id: report.farmerId,
          owner_uid: authUser.id,
          farmer_name: report.farmerName,
          location: report.location,
          overall_health_score: report.overallHealthScore,
          best_zone_headline: report.bestZoneHeadline,
          verdict_summary: report.verdictSummary,
          soil_assessment: report.soilAssessment,
          irrigation_priority: report.irrigationPriority,
          soil_inputs: report.soilInputs,
          zones: report.zones,
          crop_predictions: report.cropPredictions,
          water_slider: report.waterSlider,
          fertilizer_slider: report.fertilizerSlider,
          analysis_source: report.analysisSource || "local_simulation",
        });
        if (error) logSupabaseQueryWarning("agro_twins.upsert", error);
      } catch (err) {
        console.warn("[Supabase][agro_twins.upsert] Failed:", err);
      }
    }
    sendServerNotification({
      eventKey: `agro_twin:${report.twinId}`,
      eventType: "agro_twin_saved",
      title: `AgroTwin 3D Report: ${report.farmerName} (${report.overallHealthScore}/100)`,
      description: `Best zone verdict: ${report.bestZoneHeadline}.`,
      details: {
        Farmer: report.farmerName,
        Location: report.location,
        "Health Score": `${report.overallHealthScore}/100`,
        "Top Crop": report.cropPredictions[0]?.cropName || "N/A",
      },
    });
  };

  const handleBookFarmVisit = async (visit: FarmVisitRequest) => {
    setFarmVisits((prev) => [visit, ...prev]);
    const supabase = getSupabaseClient();
    if (supabase && authUser) {
      try {
        const { error } = await supabase.from("farm_visits").insert({
          visit_id: visit.visitId,
          farmer_id: visit.farmerId,
          farmer_name: visit.farmerName,
          farmer_phone: visit.farmerPhone,
          location: visit.location,
          agro_twin_score: visit.agroTwinScore,
          buyer_uid: authUser.id,
          buyer_name: visit.buyerName,
          buyer_email: visit.buyerEmail,
          preferred_date: visit.preferredDate,
          time_slot: visit.timeSlot,
          visitors_count: visit.visitorsCount,
          purpose: visit.purpose,
          notes: visit.notes || "",
          status: "pending",
        });
        if (error) logSupabaseQueryWarning("farm_visits.insert", error);
      } catch (err) {
        console.warn("[Supabase][farm_visits.insert] Failed:", err);
      }
    }
    sendServerNotification({
      eventKey: `visit_new:${visit.visitId}`,
      eventType: "farm_visit_booked",
      title: `Farm Visit Booked: ${visit.buyerName} → ${visit.farmerName}`,
      description: `${visit.buyerName} requested a ${visit.purpose} on ${visit.preferredDate} (${visit.timeSlot}).`,
      details: {
        Buyer: `${visit.buyerName} (${visit.buyerEmail})`,
        Farmer: `${visit.farmerName} (${visit.location})`,
        Date: visit.preferredDate,
        Slot: visit.timeSlot,
        Visitors: visit.visitorsCount,
        Purpose: visit.purpose,
      },
    });
    setStatusToast(`Farm visit request sent to ${visit.farmerName}!`);
  };

  const handleUpdateFarmVisit = async (
    visitId: string,
    status: "approved" | "rejected" | "rescheduled",
    rescheduleDate?: string,
    rescheduleNote?: string
  ) => {
    const target = farmVisits.find((v) => v.visitId === visitId);
    setFarmVisits((prev) =>
      prev.map((v) =>
        v.visitId === visitId
          ? {
              ...v,
              status,
              rescheduleDate: rescheduleDate || v.rescheduleDate,
              rescheduleNote: rescheduleNote !== undefined ? rescheduleNote : v.rescheduleNote,
            }
          : v
      )
    );
    const supabase = getSupabaseClient();
    if (supabase && authUser) {
      supabase
        .from("farm_visits")
        .update({
          status,
          ...(rescheduleDate ? { reschedule_date: rescheduleDate } : {}),
          ...(rescheduleNote !== undefined ? { reschedule_note: rescheduleNote } : {}),
        })
        .eq("visit_id", visitId)
        .then(() => {});
    }
    if (target) {
      sendServerNotification({
        eventKey: `visit_status:${visitId}:${status}`,
        eventType: `farm_visit_${status}`,
        title: `Farm Visit ${status.toUpperCase()}: ${target.buyerName}`,
        description: `${target.farmerName} marked ${target.buyerName}'s visit as ${status}.`,
        details: {
          Farmer: target.farmerName,
          Buyer: target.buyerName,
          Status: status,
          Date: rescheduleDate || target.preferredDate,
          Note: rescheduleNote || "None",
        },
      });
    }
  };

  const handleConfirmOrder = async (payload: {
    listing: ProduceListing;
    quantityKg: number;
    totalPrice: number;
    paymentUtr: string;
    fulfillment: "pickup" | "delivery";
    buyerName: string;
    buyerEmail: string;
    buyerPhone: string;
    feedbackCallOptIn: boolean;
    preferredLanguage: PreferredLanguage;
    note: string;
  }): Promise<OrderRecord> => {
    const orderId = makeSafeId("ord");
    const totalAmount = Number(payload.totalPrice.toFixed(2));
    const commission = Number((totalAmount * 0.05).toFixed(2));
    const farmerPayout = Number((totalAmount - commission).toFixed(2));

    const order: OrderRecord = {
      orderId,
      listingId: payload.listing.listingId,
      farmerId: payload.listing.farmerId,
      cropName: payload.listing.cropName,
      imageUrl: payload.listing.imageUrl,
      buyerUid: authUid,
      buyerName: payload.buyerName,
      buyerEmail: payload.buyerEmail,
      buyerPhone: payload.buyerPhone,
      farmerUid: payload.listing.ownerUid,
      farmerName: payload.listing.farmerName,
      farmerPhone: payload.listing.farmerPhone,
      location: payload.listing.location,
      quantityKg: payload.quantityKg,
      pricePerKg: payload.listing.farmerPricePerKg,
      totalPrice: totalAmount,
      farmerPayoutAmount: farmerPayout,
      platformCommissionAmount: commission,
      settlementStatus: "pending_manual_settlement",
      paymentStatus: "paid",
      paymentUtr: payload.paymentUtr,
      fulfillment: payload.fulfillment,
      note: payload.note,
      feedbackCallOptIn: payload.feedbackCallOptIn,
      preferredLanguage: payload.preferredLanguage,
      status: "confirmed",
      createdAt: new Date().toISOString(),
    };

    const nextQty = Math.max(0, payload.listing.quantityKg - payload.quantityKg);
    const nextStatus = nextQty === 0 ? "sold_out" : "active";
    setOrders((prev) => [order, ...prev]);
    setListings((prev) =>
      prev.map((l) =>
        l.listingId === payload.listing.listingId
          ? { ...l, quantityKg: nextQty, status: nextStatus }
          : l
      )
    );

    const supabase = getSupabaseClient();
    if (supabase && authUser && isUuid(payload.listing.listingId)) {
      supabase
        .from("products")
        .update({ quantity: nextQty, status: nextStatus })
        .eq("id", payload.listing.listingId)
        .then(({ error }) => logSupabaseQueryWarning("products.update", error));
    }

    // Server computes & logs 95%/5% split in transaction_logs + sends branded email notification
    submitServerOrder({ ...order, farmerId: payload.listing.farmerId });
    setStatusToast(`Order confirmed! ${payload.quantityKg} kg ${payload.listing.cropName}`);
    return order;
  };

  const handleMarkOrderDelivered = async (order: OrderRecord) => {
    const res = await triggerOrderDelivered(order);
    const fbStatus = res.feedbackStatus || "ready_in_app";
    setOrders((prev) =>
      prev.map((o) =>
        o.orderId === order.orderId
          ? {
              ...o,
              status: "delivered",
              deliveredAt: new Date().toISOString(),
              feedbackCallStatus: fbStatus,
            }
          : o
      )
    );
    setStatusToast(
      `Order marked delivered — buyer can now start free in-app AI Voice Feedback for ${order.cropName}.`
    );
  };

  const handleSubmitFeedback = async (feedback: FeedbackResponseRecord) => {
    setFeedbackResponses((prev) => [feedback, ...prev]);
    const supabase = getSupabaseClient();
    if (supabase && authUser) {
      try {
        const { error } = await supabase.from("feedback_responses").insert({
          order_id: feedback.orderId,
          buyer_uid: authUser.id,
          farmer_id: feedback.farmerId || null,
          source: "in_app",
          received_successfully: feedback.receivedSuccessfully,
          quality_satisfied: feedback.qualitySatisfied,
          was_fresh: feedback.wasFresh,
          price_reasonable: feedback.priceReasonable,
          farmer_experience: feedback.farmerExperience,
          would_purchase_again: feedback.wouldPurchaseAgain,
          suggestions: feedback.suggestions,
          satisfaction_score: feedback.satisfactionScore,
          ai_summary: feedback.aiSummary,
        });
        if (error) logSupabaseQueryWarning("feedback_responses.insert", error);
      } catch (err) {
        console.warn("[Supabase][feedback_responses.insert] Failed:", err);
      }
    }
    sendServerNotification({
      eventKey: `feedback_inapp:${feedback.orderId}`,
      eventType: "feedback_submitted",
      title: `Buyer Feedback (${feedback.satisfactionScore}/100): ${feedback.cropName}`,
      description: feedback.aiSummary,
      details: {
        "Order ID": feedback.orderId,
        Product: feedback.cropName,
        Score: `${feedback.satisfactionScore}/100`,
        Suggestions: feedback.suggestions || "None",
      },
    });
    setStatusToast("Thank you for sharing your feedback!");
  };

  const handleSendMessage = async (
    listing: ProduceListing,
    senderRole: "buyer" | "farmer",
    text: string
  ) => {
    const senderName =
      senderRole === "buyer"
        ? currentBuyer?.fullName || "HappyFarm Buyer"
        : currentFarmer?.fullName || listing.farmerName;

    if (senderRole === "buyer" && currentBuyer) {
      updateBuyerLiveStatus(currentBuyer.buyerId, "Chatting with Farmer");
    }

    const msg: ChatMessage = {
      messageId: makeSafeId("msg"),
      listingId: listing.listingId,
      senderUid: authUid,
      farmerUid: listing.ownerUid,
      buyerUid: currentBuyer?.ownerUid || authUid,
      senderRole,
      senderName,
      text,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, msg]);

    const supabase = getSupabaseClient();
    if (supabase && authUser) {
      supabase
        .from("messages")
        .insert({
          message_id: msg.messageId,
          product_id: isUuid(msg.listingId) ? msg.listingId : null,
          sender_uid: authUser.id,
          farmer_uid: isUuid(listing.ownerUid) ? listing.ownerUid : null,
          buyer_uid: authUser.id,
          sender_role: msg.senderRole,
          sender_name: msg.senderName,
          text: msg.text,
        })
        .then(({ error }) => logSupabaseQueryWarning("messages.insert", error));
    }

    sendServerNotification({
      eventKey: `msg:${msg.messageId}`,
      eventType: senderRole === "buyer" ? "buyer_inquiry" : "farmer_reply",
      title: `${senderRole === "buyer" ? "New Buyer Inquiry" : "Farmer Reply"} on ${listing.cropName}`,
      description: `${senderName}: "${text.slice(0, 180)}"`,
      details: {
        Sender: `${senderName} (${senderRole})`,
        Product: listing.cropName,
        Farmer: listing.farmerName,
      },
    });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF7F0] text-[#17261A]">
      <Header
        portal={portal}
        onPortalChange={setPortal}
        supabaseState={supabaseState}
        supabaseStatusMessage={supabaseStatusMsg}
      />

      <div className="flex-1">
        {portal === "farmer" ? (
          <FarmerMode
            currentFarmer={currentFarmer}
            authUid={authUid}
            listings={listings}
            orders={orders}
            messages={messages}
            agroTwins={agroTwins}
            farmVisits={farmVisits}
            feedbackResponses={feedbackResponses}
            onRegisterFarmer={handleRegisterFarmer}
            onUpdateFarmerStatus={updateFarmerLiveStatus}
            onLogoutFarmer={() => {
              if (currentFarmer) updateFarmerLiveStatus(currentFarmer.farmerId, "Offline");
              setCurrentFarmer(null);
            }}
            onPhoneLinkRequested={handlePhoneLinkRequested}
            onPublishListing={handlePublishListing}
            onDeleteListing={handleDeleteListing}
            onPhotoRejected={handlePhotoRejected}
            onSaveAgroTwin={handleSaveAgroTwin}
            onUpdateFarmVisit={handleUpdateFarmVisit}
            onMarkOrderDelivered={handleMarkOrderDelivered}
            onOpenChat={(listing) => setChatListing(listing)}
            onSwitchToBuyer={() => setPortal("buyer")}
          />
        ) : (
          <CustomerMode
            currentBuyer={currentBuyer}
            authUid={authUid}
            farmers={farmers}
            listings={listings}
            orders={orders}
            messages={messages}
            agroTwins={agroTwins}
            farmVisits={farmVisits}
            feedbackResponses={feedbackResponses}
            messageCounts={messageCounts}
            onRegisterBuyer={handleRegisterBuyer}
            onLogoutBuyer={() => {
              if (currentBuyer) updateBuyerLiveStatus(currentBuyer.buyerId, "Offline");
              setCurrentBuyer(null);
            }}
            onOpenChat={(listing) => {
              if (currentBuyer) updateBuyerLiveStatus(currentBuyer.buyerId, "Chatting with Farmer");
              setChatListing(listing);
            }}
            onOpenReserve={setReserveListing}
            onOpenOrders={() => setOrdersOpen(true)}
            onBookFarmVisit={handleBookFarmVisit}
            onSubmitFeedback={handleSubmitFeedback}
            onSwitchToFarmer={() => setPortal("farmer")}
          />
        )}
      </div>

      <footer className="border-t border-[#E5E0D5] bg-[#FAF7F0] py-6 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#506154]">
          <span>© 2026 HappyFarm · Direct From Verified Farms to Your Home</span>
          <span>Powered by Supabase, Sarvam AI &amp; HappyFarm Voice Assistant</span>
        </div>
      </footer>

      {statusToast && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm bg-[#0F4C81] text-white text-xs font-medium px-4 py-3 rounded-xl shadow-lg border border-sky-300/30">
          {statusToast}
        </div>
      )}

      <ChatDrawer
        listing={chatListing}
        messages={messages}
        defaultRole={portal === "farmer" ? "farmer" : "buyer"}
        onClose={() => setChatListing(null)}
        onSendMessage={handleSendMessage}
      />

      <ReserveModal
        listing={reserveListing}
        currentBuyer={currentBuyer}
        onClose={() => setReserveListing(null)}
        onConfirmOrder={handleConfirmOrder}
      />

      <OrdersDrawer open={ordersOpen} orders={orders} onClose={() => setOrdersOpen(false)} />

      <SarvamAssistantDrawer
        portal={portal}
        contextSummary={
          portal === "farmer" && currentFarmer
            ? `Active farmer: ${currentFarmer.fullName} from ${currentFarmer.location}.`
            : currentBuyer
              ? `Active buyer: ${currentBuyer.fullName}. Marketplace has ${listings.length} active listings.`
              : `Marketplace has ${listings.length} active verified listings.`
        }
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
