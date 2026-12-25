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
  isSupabaseConfigured,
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

function mapDbProduct(row: any): ProduceListing {
  return {
    listingId: row.listing_id,
    farmerId: row.farmer_id,
    ownerUid: row.owner_uid || "supabase-farmer",
    farmerName: row.farmer_name,
    farmerEmail: row.farmer_email || undefined,
    farmerPhone: row.farmer_phone,
    location: row.location,
    cropName: row.crop_name,
    localName: row.local_name || undefined,
    scientificName: row.scientific_name || undefined,
    category: row.category,
    quantityKg: Number(row.quantity_kg) || 0,
    imageUrl: row.image_url,
    healthScore: Number(row.health_score) || 80,
    grade: row.grade,
    edibilityStatus: row.edibility_status,
    visualSummary: Array.isArray(row.visual_summary) ? row.visual_summary : [],
    estimatedPricePerKg: Number(row.estimated_price_per_kg) || 0,
    estimatedPriceMin: Number(row.estimated_price_min) || 0,
    estimatedPriceMax: Number(row.estimated_price_max) || 0,
    farmerPricePerKg: Number(row.farmer_price_per_kg) || 0,
    bulkDiscountNote: row.bulk_discount_note || undefined,
    harvestDate: row.harvest_date || undefined,
    growingSeason: row.growing_season || undefined,
    shelfLifeNote: row.shelf_life_note || "Harvested fresh",
    aiIntelligence: row.ai_intelligence || undefined,
    aadhaarVerified: Boolean(row.aadhaar_verified),
    status: row.status,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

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

    // Hydrate public products from Supabase PostgreSQL
    supabase
      .from("products")
      .select("*")
      .in("status", ["active", "sold_out"])
      .order("created_at", { ascending: false })
      .limit(60)
      .then(({ data, error }) => {
        if (!active || error || !data || data.length === 0) return;
        const remote = data.map(mapDbProduct);
        setListings((prev) => {
          const ids = new Set(remote.map((r) => r.listingId));
          return [...remote, ...prev.filter((p) => !ids.has(p.listingId))];
        });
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
            listingId: row.listing_id,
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
            const id = (payload.old as any)?.listing_id;
            if (id) setListings((prev) => prev.filter((l) => l.listingId !== id));
            return;
          }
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
        .then(() => {});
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
        .then(() => {});
    }
  };

  const handleRegisterFarmer = async (farmer: FarmerProfile, isDemoLogin = false) => {
    setCurrentFarmer(farmer);
    setFarmers((prev) => [farmer, ...prev.filter((f) => f.farmerId !== farmer.farmerId)]);

    const supabase = getSupabaseClient();
    if (supabase && authUser) {
      await supabase.from("farmers").upsert({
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
      await supabase.from("buyers").upsert({
        buyer_id: buyer.buyerId,
        owner_uid: authUser.id,
        full_name: buyer.fullName,
        email: buyer.email,
        phone_number: buyer.phoneNumber || null,
        feedback_call_opt_in: buyer.feedbackCallOptIn !== false,
        preferred_language: buyer.preferredLanguage || "en-IN",
        live_status: "Online Now",
      });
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
      await supabase.from("products").upsert({
        listing_id: listing.listingId,
        farmer_id: listing.farmerId,
        owner_uid: authUser.id,
        farmer_name: listing.farmerName,
        farmer_email: listing.farmerEmail || null,
        farmer_phone: listing.farmerPhone,
        location: listing.location,
        crop_name: listing.cropName,
        category: listing.category,
        quantity_kg: listing.quantityKg,
        image_url: listing.imageUrl,
        health_score: listing.healthScore,
        grade: listing.grade,
        edibility_status: listing.edibilityStatus,
        visual_summary: listing.visualSummary,
        estimated_price_per_kg: listing.estimatedPricePerKg,
        estimated_price_min: listing.estimatedPriceMin,
        estimated_price_max: listing.estimatedPriceMax,
        farmer_price_per_kg: listing.farmerPricePerKg,
        shelf_life_note: listing.shelfLifeNote,
        aadhaar_verified: true,
        status: "active",
      });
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
    if (supabase && authUser) {
      supabase.from("products").delete().eq("listing_id", listingId).then(() => {});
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
      await supabase.from("agro_twins").upsert({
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
      await supabase.from("farm_visits").insert({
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
    if (supabase && authUser) {
      supabase
        .from("products")
        .update({ quantity_kg: nextQty, status: nextStatus })
        .eq("listing_id", payload.listing.listingId)
        .then(() => {});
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
      await supabase.from("feedback_responses").insert({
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
          listing_id: msg.listingId,
          sender_uid: authUser.id,
          farmer_uid: null,
          buyer_uid: authUser.id,
          sender_role: msg.senderRole,
          sender_name: msg.senderName,
          text: msg.text,
        })
        .then(() => {});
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
