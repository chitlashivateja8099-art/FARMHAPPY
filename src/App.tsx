import { useEffect, useMemo, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import { Mail, X } from "lucide-react";
import { CeoCommandCenter } from "./components/CeoCommandCenter";
import { CeoPinModal } from "./components/CeoPinModal";
import { ChatDrawer } from "./components/ChatDrawer";
import { CustomerMode } from "./components/CustomerMode";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { FarmerMode } from "./components/FarmerMode";
import { Header } from "./components/Header";
import { MobileCaptureView } from "./components/MobileCaptureView";
import { OrdersDrawer } from "./components/OrdersDrawer";
import { ReserveModal } from "./components/ReserveModal";
import { SettingsModal } from "./components/SettingsModal";
import {
  INITIAL_AGRO_TWINS,
  INITIAL_BUYERS,
  INITIAL_FARM_VISITS,
  INITIAL_FARMERS,
  INITIAL_LISTINGS,
  INITIAL_MESSAGES,
  INITIAL_NOTIFICATIONS,
} from "./data/initialListings";
import {
  dispatchAdminEmailAlert,
  isEmailJsConfigured,
  loadEmailJsConfig,
} from "./services/emailService";
import {
  getFirebaseState,
  handleFirestoreError,
  initFirebaseServices,
  OperationType,
  testFirestoreConnection,
} from "./services/firebaseClient";
import {
  loadCeoPaymentConfig,
  saveCeoPaymentConfig,
} from "./services/paymentService";
import {
  CEO_EMAIL,
  type AdminNotification,
  type AgroTwinReport,
  type BuyerLiveStatus,
  type BuyerProfile,
  type CeoPaymentConfig,
  type ChatMessage,
  type EmailJsConfig,
  type FarmerAccountStatus,
  type FarmerLiveStatus,
  type FarmerProfile,
  type FarmVisitRequest,
  type OrderRecord,
  type PortalMode,
  type ProduceListing,
} from "./types";
import { formatInr, makeSafeId, normalizeUpiAddress } from "./utils/security";

const CEO_SESSION_KEY = "happyfarm_ceo_session_token";

const KEYS = {
  farmers: "happyfarm_farmers_v2",
  buyers: "happyfarm_buyers_v2",
  listings: "happyfarm_listings_v2",
  orders: "happyfarm_orders_v2",
  messages: "happyfarm_messages_v2",
  notifications: "happyfarm_notifications_v2",
  agroTwins: "happyfarm_agro_twins_v1",
  farmVisits: "happyfarm_farm_visits_v1",
  activeFarmer: "happyfarm_active_farmer_v2",
  activeBuyer: "happyfarm_active_buyer_v2",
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
    // Ignore storage errors
  }
}

function AppContent() {
  // Check standalone mobile phone capture mode (?mode=mobile-capture&sessionId=...)
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const mobileSessionId = params.get("mode") === "mobile-capture" ? params.get("sessionId") : null;

  const [portal, setPortal] = useState<PortalMode>("buyer");
  const [ceoToken, setCeoToken] = useState<string | null>(() => {
    try {
      return window.sessionStorage.getItem(CEO_SESSION_KEY);
    } catch {
      return null;
    }
  });
  const [ceoPinModalOpen, setCeoPinModalOpen] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [emailCfg, setEmailCfg] = useState<EmailJsConfig>(() => loadEmailJsConfig());
  const [ceoPaymentConfig, setCeoPaymentConfig] = useState<CeoPaymentConfig>(() =>
    loadCeoPaymentConfig()
  );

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
  const [notifications, setNotifications] = useState<AdminNotification[]>(() =>
    loadJson(KEYS.notifications, INITIAL_NOTIFICATIONS)
  );
  const [agroTwins, setAgroTwins] = useState<AgroTwinReport[]>(() =>
    loadJson(KEYS.agroTwins, INITIAL_AGRO_TWINS)
  );
  const [farmVisits, setFarmVisits] = useState<FarmVisitRequest[]>(() =>
    loadJson(KEYS.farmVisits, INITIAL_FARM_VISITS)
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toastAlert, setToastAlert] = useState<AdminNotification | null>(null);

  useEffect(() => saveJson(KEYS.farmers, farmers), [farmers]);
  useEffect(() => saveJson(KEYS.buyers, buyers), [buyers]);
  useEffect(() => saveJson(KEYS.listings, listings), [listings]);
  useEffect(() => saveJson(KEYS.orders, orders), [orders]);
  useEffect(() => saveJson(KEYS.messages, messages), [messages]);
  useEffect(() => saveJson(KEYS.notifications, notifications), [notifications]);
  useEffect(() => saveJson(KEYS.agroTwins, agroTwins), [agroTwins]);
  useEffect(() => saveJson(KEYS.farmVisits, farmVisits), [farmVisits]);
  useEffect(() => saveJson(KEYS.activeFarmer, currentFarmer), [currentFarmer]);
  useEffect(() => saveJson(KEYS.activeBuyer, currentBuyer), [currentBuyer]);

  useEffect(() => {
    if (mobileSessionId) return;
    const { auth } = initFirebaseServices();
    testFirestoreConnection();
    if (!auth) {
      setAuthReady(true);
      return;
    }
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
    });
    return unsub;
  }, [mobileSessionId]);

  useEffect(() => {
    if (mobileSessionId) return;
    const { db } = getFirebaseState();
    if (!db || !authReady) return;
    const listingsQuery = query(
      collection(db, "listings"),
      where("status", "in", ["active", "sold_out"]),
      limit(50)
    );
    const unsubListings = onSnapshot(
      listingsQuery,
      (snap) => {
        if (snap.empty) return;
        const remote = snap.docs.map((d) => {
          const data = d.data();
          const createdAt =
            typeof data.createdAt?.toDate === "function"
              ? data.createdAt.toDate().toISOString()
              : typeof data.createdAt === "string"
                ? data.createdAt
                : new Date().toISOString();
          return { ...(data as ProduceListing), listingId: d.id, createdAt };
        });
        setListings((prev) => {
          const remoteIds = new Set(remote.map((r) => r.listingId));
          return [...remote, ...prev.filter((p) => !remoteIds.has(p.listingId))];
        });
      },
      () => {}
    );

    const unsubTwins = onSnapshot(
      query(collection(db, "agro_twins"), limit(50)),
      (snap) => {
        if (snap.empty) return;
        const remote = snap.docs.map((d) => {
          const data = d.data();
          const createdAt =
            typeof data.createdAt?.toDate === "function"
              ? data.createdAt.toDate().toISOString()
              : typeof data.createdAt === "string"
                ? data.createdAt
                : new Date().toISOString();
          return { ...(data as AgroTwinReport), twinId: d.id, createdAt };
        });
        setAgroTwins((prev) => {
          const ids = new Set(remote.map((r) => r.twinId));
          return [...remote, ...prev.filter((p) => !ids.has(p.twinId))];
        });
      },
      () => {}
    );

    const unsubVisits = onSnapshot(
      query(collection(db, "farm_visits"), limit(50)),
      (snap) => {
        if (snap.empty) return;
        const remote = snap.docs.map((d) => {
          const data = d.data();
          const createdAt =
            typeof data.createdAt?.toDate === "function"
              ? data.createdAt.toDate().toISOString()
              : typeof data.createdAt === "string"
                ? data.createdAt
                : new Date().toISOString();
          return { ...(data as FarmVisitRequest), visitId: d.id, createdAt };
        });
        setFarmVisits((prev) => {
          const ids = new Set(remote.map((r) => r.visitId));
          return [...remote, ...prev.filter((p) => !ids.has(p.visitId))];
        });
      },
      () => {}
    );

    return () => {
      unsubListings();
      unsubTwins();
      unsubVisits();
    };
  }, [authReady, mobileSessionId]);

  useEffect(() => {
    if (!toastAlert) return;
    const t = window.setTimeout(() => setToastAlert(null), 5500);
    return () => window.clearTimeout(t);
  }, [toastAlert]);

  // Trigger 2: Secret CEO URL parameter (?ceo=true)
  useEffect(() => {
    if (mobileSessionId) return;
    if (params.get("ceo") === "true") {
      if (ceoToken) {
        setPortal("ceo");
      } else {
        setCeoPinModalOpen(true);
      }
    }
  }, [mobileSessionId, params, ceoToken]);

  // Trigger 3b: Secret keyboard shortcut (Ctrl+Shift+E / Cmd+Shift+E)
  useEffect(() => {
    if (mobileSessionId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        if (ceoToken) {
          setPortal("ceo");
        } else {
          setCeoPinModalOpen(true);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileSessionId, ceoToken]);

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

  const authUid = authUser?.uid || "local-preview";
  const firebaseState = getFirebaseState();
  const emailJsReady = isEmailJsConfigured(emailCfg);

  const pushAlert = (ntf: AdminNotification) => {
    setNotifications((prev) => [ntf, ...prev]);
    setToastAlert(ntf);
  };

  const updateFarmerLiveStatus = (farmerId: string, liveStatus: FarmerLiveStatus) => {
    const now = new Date().toISOString();
    setFarmers((prev) =>
      prev.map((f) => (f.farmerId === farmerId ? { ...f, liveStatus, lastSeen: now } : f))
    );
    setCurrentFarmer((prev) =>
      prev && prev.farmerId === farmerId ? { ...prev, liveStatus, lastSeen: now } : prev
    );
    const { db } = getFirebaseState();
    if (db && authUser?.emailVerified) {
      updateDoc(doc(db, "farmers", farmerId), {
        liveStatus,
        lastSeen: serverTimestamp(),
      }).catch(() => {});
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
    const { db } = getFirebaseState();
    if (db && authUser?.emailVerified) {
      updateDoc(doc(db, "buyers", buyerId), {
        liveStatus,
        lastSeen: serverTimestamp(),
      }).catch(() => {});
    }
  };

  const handleRegisterFarmer = async (farmer: FarmerProfile, isDemoLogin = false) => {
    setCurrentFarmer(farmer);
    setFarmers((prev) => [farmer, ...prev.filter((f) => f.farmerId !== farmer.farmerId)]);

    const { db } = getFirebaseState();
    if (db && authUser?.emailVerified) {
      try {
        await setDoc(doc(db, "farmers", farmer.farmerId), {
          ...farmer,
          ownerUid: authUser.uid,
          lastSeen: serverTimestamp(),
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        try { handleFirestoreError(err, OperationType.CREATE, `farmers/${farmer.farmerId}`); } catch {}
      }
    }

    const ntf = await dispatchAdminEmailAlert({
      eventType: isDemoLogin ? "farmer_login" : "farmer_registered",
      subject: `${isDemoLogin ? "Farmer Logged In" : "New Farmer Registered"}: ${farmer.fullName}`,
      summary: `${farmer.fullName} (${farmer.email} · ${farmer.aadhaarMasked} · ${farmer.location}) is now Online Now.`,
      details: {
        "Full Name": farmer.fullName,
        Email: farmer.email,
        Phone: farmer.phoneNumber,
        "Masked Aadhaar": farmer.aadhaarMasked,
        Location: farmer.location,
        "Login Timestamp": new Date().toLocaleString("en-IN"),
      },
      actorUid: authUid,
    });
    pushAlert(ntf);

    // Trigger 1: Automatic CEO Email Recognition on Farmer login
    if (farmer.email.trim().toLowerCase() === CEO_EMAIL.toLowerCase()) {
      if (ceoToken) {
        setPortal("ceo");
      } else {
        setCeoPinModalOpen(true);
      }
    }
  };

  const handleRegisterBuyer = async (buyer: BuyerProfile) => {
    setCurrentBuyer(buyer);
    setBuyers((prev) => [buyer, ...prev.filter((b) => b.buyerId !== buyer.buyerId)]);

    const { db } = getFirebaseState();
    if (db && authUser?.emailVerified) {
      try {
        await setDoc(doc(db, "buyers", buyer.buyerId), {
          ...buyer,
          ownerUid: authUser.uid,
          lastSeen: serverTimestamp(),
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        try { handleFirestoreError(err, OperationType.CREATE, `buyers/${buyer.buyerId}`); } catch {}
      }
    }

    const ntf = await dispatchAdminEmailAlert({
      eventType: "buyer_registered",
      subject: `Buyer Logged In: ${buyer.fullName}`,
      summary: `${buyer.fullName} (${buyer.email}) signed into HappyFarm Buyer Portal.`,
      details: {
        "Full Name": buyer.fullName,
        Email: buyer.email,
        "Login Timestamp": new Date().toLocaleString("en-IN"),
      },
      actorUid: authUid,
    });
    pushAlert(ntf);

    // Trigger 1: Automatic CEO Email Recognition on Buyer login
    if (buyer.email.trim().toLowerCase() === CEO_EMAIL.toLowerCase()) {
      if (ceoToken) {
        setPortal("ceo");
      } else {
        setCeoPinModalOpen(true);
      }
    }
  };

  const handlePhoneLinkRequested = async (farmer: FarmerProfile, captureUrl: string) => {
    // Attempt sending link to farmer's email
    await dispatchAdminEmailAlert({
      eventType: "phone_link_requested",
      recipientEmail: farmer.email,
      subject: "Your HappyFarm Phone Camera Link",
      summary: `Tap this link on your phone to capture and watermark your harvest photo for HappyFarm.`,
      details: {
        "Farmer Name": farmer.fullName,
        "Capture Link": captureUrl,
      },
      actorUid: authUid,
    });

    // Notify CEO immediately
    const ceoNtf = await dispatchAdminEmailAlert({
      eventType: "phone_link_requested",
      subject: `Phone Camera Link Requested: ${farmer.fullName}`,
      summary: `${farmer.fullName} (${farmer.email}) generated a mobile phone camera capture link.`,
      details: {
        Farmer: farmer.fullName,
        Email: farmer.email,
        "Capture URL": captureUrl,
      },
      actorUid: authUid,
    });
    pushAlert(ceoNtf);
  };

  const handlePublishListing = async (listing: ProduceListing) => {
    setListings((prev) => [listing, ...prev]);

    const { db } = getFirebaseState();
    if (db && authUser?.emailVerified) {
      try {
        await setDoc(doc(db, "listings", listing.listingId), {
          ...listing,
          ownerUid: authUser.uid,
          imageUrl: listing.imageUrl.slice(0, 2048),
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        try { handleFirestoreError(err, OperationType.CREATE, `listings/${listing.listingId}`); } catch {}
      }
    }

    const ntf = await dispatchAdminEmailAlert({
      eventType: "listing_verified",
      subject: `Verified Harvest: ${listing.cropName}`,
      summary: `${listing.cropName} by ${listing.farmerName} (${listing.healthScore}% Fresh · ${listing.edibilityStatus} · ₹${listing.farmerPricePerKg}/kg).`,
      details: {
        Crop: listing.cropName,
        Farmer: `${listing.farmerName} (${listing.farmerEmail || ""})`,
        "Health Score": `${listing.healthScore}%`,
        Edibility: listing.edibilityStatus,
        "Estimated Price": `₹${listing.estimatedPricePerKg}/kg`,
        "Listed Price": `₹${listing.farmerPricePerKg}/kg`,
        "Stamped Photo URL": listing.imageUrl.startsWith("http") ? listing.imageUrl : "Watermarked photo stored locally",
      },
      actorUid: authUid,
    });
    pushAlert(ntf);
  };

  const handlePhotoRejected = async (farmer: FarmerProfile, reason: string) => {
    const nextRejections = (farmer.blurryRejections || 0) + 1;
    setFarmers((prev) =>
      prev.map((f) =>
        f.farmerId === farmer.farmerId
          ? { ...f, blurryRejections: nextRejections, lastSeen: new Date().toISOString() }
          : f
      )
    );
    const { db } = getFirebaseState();
    if (db && authUser?.emailVerified) {
      updateDoc(doc(db, "farmers", farmer.farmerId), {
        blurryRejections: nextRejections,
        lastSeen: serverTimestamp(),
      }).catch(() => {});
    }
    const ntf = await dispatchAdminEmailAlert({
      eventType: "photo_rejected",
      subject: `Blurry Photo Rejected: ${farmer.fullName}`,
      summary: `${farmer.fullName} (${farmer.email}) photo blocked — ${reason}.`,
      details: {
        Farmer: farmer.fullName,
        Email: farmer.email,
        "Rejection Reason": reason,
      },
      actorUid: authUid,
    });
    pushAlert(ntf);
  };

  const handleSaveCeoPaymentConfig = (cfg: CeoPaymentConfig) => {
    setCeoPaymentConfig(cfg);
    saveCeoPaymentConfig(cfg);
  };

  const handleConfirmOrder = async (payload: {
    listing: ProduceListing;
    quantityKg: number;
    totalPrice: number;
    paymentUtr: string;
    fulfillment: "pickup" | "delivery";
    buyerName: string;
    buyerEmail: string;
    note: string;
  }): Promise<OrderRecord> => {
    // Silent internal background 95% Farmer / 5% CEO calculation (never exposed to buyer/farmer)
    const totalAmount = Number(payload.totalPrice.toFixed(2));
    const ceoPlatformShare = Number((totalAmount * 0.05).toFixed(2));
    const farmerNetPayout = Number((totalAmount - ceoPlatformShare).toFixed(2));
    const farmerUpi = normalizeUpiAddress(payload.listing.farmerPhone, "9876543210@upi");
    const ceoUpi = normalizeUpiAddress(ceoPaymentConfig.upiId, "8099008099@upi");

    const order: OrderRecord = {
      orderId: makeSafeId("ord"),
      listingId: payload.listing.listingId,
      cropName: payload.listing.cropName,
      imageUrl: payload.listing.imageUrl,
      buyerUid: authUid,
      buyerName: payload.buyerName,
      buyerEmail: payload.buyerEmail,
      farmerUid: payload.listing.ownerUid,
      farmerName: payload.listing.farmerName,
      farmerPhone: payload.listing.farmerPhone,
      location: payload.listing.location,
      quantityKg: payload.quantityKg,
      pricePerKg: payload.listing.farmerPricePerKg,
      totalPrice: totalAmount,
      totalAmount,
      farmerNetPayout,
      ceoPlatformShare,
      farmerShare95: farmerNetPayout,
      farmerUpi,
      ceoCommission5: ceoPlatformShare,
      ceoUpi,
      paymentStatus: "Paid",
      paymentUtr: payload.paymentUtr,
      fulfillment: payload.fulfillment,
      note: payload.note,
      status: "confirmed",
      createdAt: new Date().toISOString(),
    };

    const nextQty = Math.max(0, payload.listing.quantityKg - payload.quantityKg);
    const nextStatus = nextQty === 0 ? "sold_out" : "active";
    setOrders((prev) => [order, ...prev]);
    setListings((prev) =>
      prev.map((l) =>
        l.listingId === payload.listing.listingId ? { ...l, quantityKg: nextQty, status: nextStatus } : l
      )
    );

    const { db } = getFirebaseState();
    if (db && authUser?.emailVerified) {
      try {
        await setDoc(doc(db, "orders", order.orderId), {
          orderId: order.orderId,
          listingId: order.listingId,
          cropName: order.cropName,
          buyerUid: authUser.uid,
          buyerName: order.buyerName,
          buyerEmail: order.buyerEmail,
          farmerUid: order.farmerUid,
          farmerName: order.farmerName,
          farmerPhone: order.farmerPhone,
          quantityKg: order.quantityKg,
          totalPrice: totalAmount,
          totalAmount,
          farmerNetPayout,
          ceoPlatformShare,
          farmerShare95: farmerNetPayout,
          farmerUpi,
          ceoCommission5: ceoPlatformShare,
          ceoUpi,
          paymentStatus: "Paid",
          paymentUtr: payload.paymentUtr || "",
          fulfillment: order.fulfillment,
          note: order.note,
          status: order.status,
          createdAt: serverTimestamp(),
        });
        await updateDoc(doc(db, "listings", payload.listing.listingId), {
          quantityKg: nextQty,
          status: nextStatus,
        });
      } catch (err) {
        try { handleFirestoreError(err, OperationType.CREATE, `orders/${order.orderId}`); } catch {}
      }
    }

    const ntf = await dispatchAdminEmailAlert({
      eventType: "order_created",
      subject: `Order Paid: ${order.quantityKg} kg ${order.cropName} (${formatInr(ceoPlatformShare)} CEO Revenue)`,
      summary: `${order.buyerName} paid ${formatInr(totalAmount)} (100%) — 95% (${formatInr(farmerNetPayout)}) routed to Farmer ${order.farmerPhone}, 5% (${formatInr(ceoPlatformShare)}) earned by CEO (${ceoUpi}).`,
      details: {
        "Crop Name": order.cropName,
        Quantity: `${order.quantityKg} kg`,
        "Total Order Paid by Buyer (100%)": formatInr(totalAmount),
        "Direct Payout Routed to Farmer (95%)": `${formatInr(farmerNetPayout)} → ${order.farmerPhone} (${farmerUpi})`,
        "CEO Revenue Earned (5%)": `${formatInr(ceoPlatformShare)} → ${ceoUpi}`,
        "Reference UTR": payload.paymentUtr || "Unified UPI Checkout",
        "Buyer Email": order.buyerEmail,
        "Production Split Ready": "Razorpay Route / Cashfree Easy Split payload prepared",
      },
      actorUid: authUid,
    });
    pushAlert(ntf);
    return order;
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

    const { db } = getFirebaseState();
    if (db && authUser?.emailVerified) {
      setDoc(doc(db, "messages", msg.messageId), {
        messageId: msg.messageId,
        listingId: msg.listingId,
        senderUid: authUser.uid,
        farmerUid: msg.farmerUid,
        buyerUid: msg.buyerUid,
        senderRole: msg.senderRole,
        senderName: msg.senderName,
        text: msg.text,
        timestamp: serverTimestamp(),
      }).catch(() => {});
    }

    const ntf = await dispatchAdminEmailAlert({
      eventType: "chat_message",
      subject: `Chat on ${listing.cropName}`,
      summary: `${senderName} (${senderRole}): "${text.slice(0, 120)}"`,
      details: {
        Sender: `${senderName} (${senderRole})`,
        Crop: listing.cropName,
        Message: text.slice(0, 240),
      },
      actorUid: authUid,
    });
    pushAlert(ntf);
  };

  const handleSaveAgroTwin = async (report: AgroTwinReport) => {
    setAgroTwins((prev) => [report, ...prev.filter((r) => r.twinId !== report.twinId)]);
    const { db } = getFirebaseState();
    if (db && authUser?.emailVerified) {
      try {
        await setDoc(doc(db, "agro_twins", report.twinId), {
          ...report,
          ownerUid: authUser.uid,
          imageUrl: report.imageUrl && report.imageUrl.length <= 2048 ? report.imageUrl : "",
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        try { handleFirestoreError(err, OperationType.CREATE, `agro_twins/${report.twinId}`); } catch {}
      }
    }
    const ntf = await dispatchAdminEmailAlert({
      eventType: "agro_twin_analyzed",
      subject: `AgroTwin 3D Report: ${report.farmerName} (${report.overallHealthScore}/100)`,
      summary: `${report.farmerName} generated a 3D AgroTwin analysis — Best Zone: ${report.bestZoneHeadline}.`,
      details: {
        Farmer: report.farmerName,
        Location: report.location,
        "Health Score": `${report.overallHealthScore}/100`,
        "Best Zone": report.bestZoneHeadline,
        "Top Crop": report.cropPredictions[0]?.cropName || "N/A",
        Source: report.analysisSource || "gemini",
      },
      actorUid: authUid,
    });
    pushAlert(ntf);
  };

  const handleBookFarmVisit = async (visit: FarmVisitRequest) => {
    setFarmVisits((prev) => [visit, ...prev]);
    const { db } = getFirebaseState();
    if (db && authUser?.emailVerified) {
      try {
        await setDoc(doc(db, "farm_visits", visit.visitId), {
          ...visit,
          buyerUid: authUser.uid,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        try { handleFirestoreError(err, OperationType.CREATE, `farm_visits/${visit.visitId}`); } catch {}
      }
    }
    const ntf = await dispatchAdminEmailAlert({
      eventType: "farm_visit_booked",
      subject: `Farm Visit Booked: ${visit.buyerName} → ${visit.farmerName}`,
      summary: `${visit.buyerName} booked a ${visit.purpose} with ${visit.farmerName} on ${visit.preferredDate} (${visit.timeSlot}, ${visit.visitorsCount} visitors).`,
      details: {
        Buyer: `${visit.buyerName} (${visit.buyerEmail})`,
        Farmer: `${visit.farmerName} (${visit.location})`,
        Date: visit.preferredDate,
        Slot: visit.timeSlot,
        Visitors: visit.visitorsCount,
        Purpose: visit.purpose,
        Notes: visit.notes || "None",
      },
      actorUid: authUid,
    });
    pushAlert(ntf);
  };

  const handleUpdateFarmVisit = async (
    visitId: string,
    status: "approved" | "rescheduled",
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
    const { db } = getFirebaseState();
    if (db && authUser?.emailVerified) {
      updateDoc(doc(db, "farm_visits", visitId), {
        status,
        ...(rescheduleDate ? { rescheduleDate } : {}),
        ...(rescheduleNote !== undefined ? { rescheduleNote } : {}),
      }).catch(() => {});
    }
    if (target) {
      const ntf = await dispatchAdminEmailAlert({
        eventType: "farm_visit_updated",
        subject: `Farm Visit ${status === "approved" ? "Approved" : "Rescheduled"}: ${target.buyerName}`,
        summary: `${target.farmerName} ${status} ${target.buyerName}'s visit (${rescheduleDate || target.preferredDate}).`,
        details: {
          Farmer: target.farmerName,
          Buyer: target.buyerName,
          Status: status,
          Date: rescheduleDate || target.preferredDate,
          Note: rescheduleNote || "Confirmed",
        },
        actorUid: authUid,
      });
      pushAlert(ntf);
    }
  };

  const handleCeoFarmerStatus = (farmerId: string, accountStatus: FarmerAccountStatus) => {
    setFarmers((prev) =>
      prev.map((f) =>
        f.farmerId === farmerId
          ? { ...f, accountStatus, verified: accountStatus === "verified" }
          : f
      )
    );
    const { db } = getFirebaseState();
    if (db && authUser?.emailVerified) {
      updateDoc(doc(db, "farmers", farmerId), {
        accountStatus,
        verified: accountStatus === "verified",
      }).catch(() => {});
    }
  };

  const handleCeoUnlock = (token: string) => {
    try {
      window.sessionStorage.setItem(CEO_SESSION_KEY, token);
    } catch {}
    setCeoToken(token);
    setCeoPinModalOpen(false);
    setPortal("ceo");
  };

  const handleCeoLock = async () => {
    if (ceoToken) {
      fetch("/api/ceo/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${ceoToken}` },
      }).catch(() => {});
    }
    try {
      window.sessionStorage.removeItem(CEO_SESSION_KEY);
    } catch {}
    setCeoToken(null);
    setPortal("buyer");
  };

  const handleSecretCeoTrigger = () => {
    if (ceoToken) {
      setPortal("ceo");
    } else {
      setCeoPinModalOpen(true);
    }
  };

  const handleSendTestEmail = async () => {
    const ntf = await dispatchAdminEmailAlert({
      eventType: "listing_verified",
      subject: `Test Email to ${CEO_EMAIL}`,
      summary: `HappyFarm CEO Command Center test alert triggered at ${new Date().toLocaleTimeString("en-IN")}.`,
      details: {
        Recipient: CEO_EMAIL,
        Status: emailJsReady ? "Live EmailJS Configured" : "Queued (Connect EmailJS Keys)",
      },
      actorUid: authUid,
    });
    pushAlert(ntf);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF7F0] text-[#17261A]">
      <Header
        portal={portal}
        onPortalChange={(next) => {
          if (next === "ceo" && !ceoToken) {
            setCeoPinModalOpen(true);
            return;
          }
          setPortal(next);
        }}
        emailJsReady={emailJsReady}
        ceoUnlocked={Boolean(ceoToken)}
        alertCount={notifications.length}
        onOpenSettings={() => setSettingsOpen(true)}
        onSecretCeoTrigger={handleSecretCeoTrigger}
      />

      <div className="flex-1">
        {portal === "farmer" && (
          <FarmerMode
            currentFarmer={currentFarmer}
            authUid={authUid}
            listings={listings}
            orders={orders}
            messages={messages}
            agroTwins={agroTwins}
            farmVisits={farmVisits}
            onRegisterFarmer={handleRegisterFarmer}
            onUpdateFarmerStatus={updateFarmerLiveStatus}
            onLogoutFarmer={() => {
              if (currentFarmer) updateFarmerLiveStatus(currentFarmer.farmerId, "Offline");
              setCurrentFarmer(null);
            }}
            onPhoneLinkRequested={handlePhoneLinkRequested}
            onPublishListing={handlePublishListing}
            onDeleteListing={(id) => {
              setListings((prev) => prev.filter((l) => l.listingId !== id));
              const { db } = getFirebaseState();
              if (db && authUser?.emailVerified) deleteDoc(doc(db, "listings", id)).catch(() => {});
            }}
            onPhotoRejected={handlePhotoRejected}
            onSaveAgroTwin={handleSaveAgroTwin}
            onUpdateFarmVisit={handleUpdateFarmVisit}
            onOpenChat={(listing) => setChatListing(listing)}
            onSwitchToBuyer={() => setPortal("buyer")}
          />
        )}

        {portal === "buyer" && (
          <CustomerMode
            currentBuyer={currentBuyer}
            authUid={authUid}
            farmers={farmers}
            listings={listings}
            orders={orders}
            messages={messages}
            agroTwins={agroTwins}
            farmVisits={farmVisits}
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
            onSwitchToFarmer={() => setPortal("farmer")}
          />
        )}

        {portal === "ceo" && ceoToken && (
          <CeoCommandCenter
            ceoToken={ceoToken}
            onCeoUnlock={handleCeoUnlock}
            onCeoLock={handleCeoLock}
            farmers={farmers}
            buyers={buyers}
            listings={listings}
            orders={orders}
            messages={messages}
            farmVisits={farmVisits}
            notifications={notifications}
            ceoPaymentConfig={ceoPaymentConfig}
            onSaveCeoPaymentConfig={handleSaveCeoPaymentConfig}
            onFarmerStatusChange={handleCeoFarmerStatus}
            onDeleteFarmer={(id) => {
              setFarmers((prev) => prev.filter((f) => f.farmerId !== id));
              const { db } = getFirebaseState();
              if (db && authUser?.emailVerified) deleteDoc(doc(db, "farmers", id)).catch(() => {});
            }}
            onDeleteBuyer={(id) => {
              setBuyers((prev) => prev.filter((b) => b.buyerId !== id));
              const { db } = getFirebaseState();
              if (db && authUser?.emailVerified) deleteDoc(doc(db, "buyers", id)).catch(() => {});
            }}
            onEmailConfigSaved={setEmailCfg}
            onSendTestEmail={handleSendTestEmail}
          />
        )}
      </div>

      <footer className="border-t border-[#E5E0D5] bg-[#FAF7F0] py-6 px-4 sm:px-6 mt-8">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#506154]">
          <span>© 2026 HappyFarm · Direct From Verified Farms to Your Home</span>
          <span>Verified Farm-to-Home Fresh Produce Marketplace</span>
        </div>
      </footer>

      {/* Live email alert toast is shown ONLY when CEO session is active */}
      {ceoToken && toastAlert && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm w-[calc(100%-2rem)] bg-[#17261A] text-white rounded-xl shadow-lg p-4 border border-white/10 flex items-start gap-3">
          <Mail className="w-5 h-5 text-[#4CAF50] shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold text-[#A5D6A7]">Alert → {toastAlert.recipientEmail}</p>
            <p className="text-xs text-white/90 mt-0.5 line-clamp-2">{toastAlert.summary}</p>
            <p className="text-[10px] text-white/60 mt-1">{toastAlert.channel}</p>
          </div>
          <button type="button" onClick={() => setToastAlert(null)} className="text-white/60 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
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

      <CeoPinModal
        open={ceoPinModalOpen}
        onClose={() => setCeoPinModalOpen(false)}
        onUnlocked={handleCeoUnlock}
      />

      <SettingsModal
        open={settingsOpen && Boolean(ceoToken)}
        authUser={authUser}
        projectId={firebaseState.projectId}
        databaseId={firebaseState.databaseId}
        configSource={firebaseState.source}
        onClose={() => setSettingsOpen(false)}
        onConfigUpdated={setEmailCfg}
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
