import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { AuthCallback } from "./components/AuthCallback";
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
  INITIAL_MESSAGES,
} from "./data/initialListings";
import {
  sendServerNotification,
  submitServerOrder,
  triggerOrderDelivered,
} from "./services/apiService";
import {
  ACTUAL_PRODUCT_COLUMNS,
  AUTH_CALLBACK_PATH,
  buildBuyerProfileFromUser,
  buildFarmerProfileFromUser,
  getSupabaseClient,
  hasAuthCallbackParams,
  isSchemaError,
  isSupabaseConfigured,
  isUuid,
  resolveUserRole,
  signOutSupabase,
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
  orders: "happyfarm_orders_v3",
  messages: "happyfarm_messages_v3",
  agroTwins: "happyfarm_agro_twins_v3",
  farmVisits: "happyfarm_farm_visits_v3",
  feedbacks: "happyfarm_feedback_responses_v3",
  activeFarmer: "happyfarm_active_farmer_v3",
  activeBuyer: "happyfarm_active_buyer_v3",
  activePortal: "happyfarm_active_portal_v1",
};

export type RealtimeSyncState = "connecting" | "subscribed" | "error" | "closed";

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

function parseProductGrade(description: string): {
  grade: ProduceListing["grade"];
  healthScore: number;
  edibilityStatus: ProduceListing["edibilityStatus"];
  farmerName?: string;
  shelfLifeNote?: string;
  summaryPoints: string[];
} {
  let grade: ProduceListing["grade"] = "Grade A: Premium Fresh";
  let healthScore = 0;
  let edibilityStatus: ProduceListing["edibilityStatus"] = "Safe & Healthy to Eat";
  let farmerName: string | undefined;
  let shelfLifeNote: string | undefined;
  const summaryPoints: string[] = [];

  if (description) {
    const parts = description.split("|").map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      if (/^Farmer:\s*/i.test(part)) {
        farmerName = part.replace(/^Farmer:\s*/i, "").trim() || undefined;
        continue;
      }
      if (/Grade\s*B/i.test(part)) grade = "Grade B: Good / Ripe";
      else if (/Grade\s*C/i.test(part)) grade = "Grade C: Fair / Quick Sale";
      else if (/Grade\s*A/i.test(part)) grade = "Grade A: Premium Fresh";

      const scoreMatch = part.match(/(\d{1,3})\s*%\s*quality/i);
      if (scoreMatch) {
        const parsed = Number(scoreMatch[1]);
        if (parsed >= 0 && parsed <= 100) healthScore = parsed;
      }
      if (/Consume Soon/i.test(part)) {
        edibilityStatus = "Consume Soon";
      }
      if (/harvest|shelf|best before|days|fresh/i.test(part) && part.length < 90 && !scoreMatch) {
        shelfLifeNote = shelfLifeNote || part;
      }
      summaryPoints.push(part);
    }
  }

  return {
    grade,
    healthScore: healthScore > 0 ? healthScore : 85,
    edibilityStatus,
    farmerName,
    shelfLifeNote,
    summaryPoints,
  };
}

/**
 * Maps a row from the ACTUAL live `public.products` table:
 * id (uuid), title, name, category, price, unit, quantity, description,
 * location, image_url, seller_id (uuid), status, created_at, updated_at.
 */
function mapDbProduct(row: any, farmersByUid?: Map<string, FarmerProfile>): ProduceListing {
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
  const sellerId = row.seller_id ? String(row.seller_id) : "";
  const knownFarmer = sellerId && farmersByUid ? farmersByUid.get(sellerId) : undefined;
  const parsed = parseProductGrade(description);

  const rawImageUrl = typeof row.image_url === "string" ? row.image_url.trim() : "";
  // Never render stale browser-only blob URLs from DB rows
  const safeImageUrl = rawImageUrl.startsWith("blob:") ? "" : rawImageUrl;

  return {
    listingId: id,
    farmerId: sellerId || knownFarmer?.farmerId || "happyfarm-seller",
    ownerUid: sellerId || knownFarmer?.ownerUid || "happyfarm-seller",
    farmerName: knownFarmer?.fullName || parsed.farmerName || "HappyFarm Farmer",
    farmerPhone: knownFarmer?.phoneNumber || "",
    location: row.location || knownFarmer?.location || "India",
    cropName: row.title || row.name || "Fresh Produce",
    category: normalizeCategory(row.category),
    quantityKg: quantity,
    imageUrl: safeImageUrl,
    healthScore: parsed.healthScore,
    grade: parsed.grade,
    edibilityStatus: parsed.edibilityStatus,
    visualSummary: parsed.summaryPoints,
    estimatedPricePerKg: price,
    estimatedPriceMin: price,
    estimatedPriceMax: price,
    farmerPricePerKg: price,
    shelfLifeNote: parsed.shelfLifeNote || (row.unit ? `Sold per ${row.unit}` : "Fresh farm listing"),
    aadhaarVerified: Boolean(knownFarmer?.verified),
    status,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

function sortListingsNewestFirst(items: ProduceListing[]): ProduceListing[] {
  return [...items].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

function isAuthCallbackLocation(): boolean {
  const pathname = (window.location.pathname || "").replace(/\/+$/, "");
  if (pathname === AUTH_CALLBACK_PATH) return true;
  // Also catch email confirmation or OAuth tokens redirected to the root URL
  return hasAuthCallbackParams(window.location.search, window.location.hash);
}

function AppContent() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const mobileSessionId =
    params.get("mode") === "mobile-capture" ? params.get("sessionId") : null;

  const [inAuthCallback, setInAuthCallback] = useState<boolean>(() => isAuthCallbackLocation());
  const [portal, setPortal] = useState<PortalMode>(() => {
    const saved = loadJson<PortalMode>(KEYS.activePortal, "buyer");
    return saved === "farmer" ? "farmer" : "buyer";
  });
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [supabaseState, setSupabaseState] = useState<SupabaseConnectionState>("not_configured");
  const [supabaseStatusMsg, setSupabaseStatusMsg] = useState<string>("");

  const [farmers, setFarmers] = useState<FarmerProfile[]>(() =>
    loadJson(KEYS.farmers, INITIAL_FARMERS)
  );
  const [buyers, setBuyers] = useState<BuyerProfile[]>(() =>
    loadJson(KEYS.buyers, INITIAL_BUYERS)
  );
  // Single source of truth: ONLY rows fetched from Supabase `public.products`
  // Never seed demo listings or read/write marketplace products from localStorage.
  const [listings, setListings] = useState<ProduceListing[]>([]);
  const [listingsLoading, setListingsLoading] = useState<boolean>(true);
  const [listingsError, setListingsError] = useState<string | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeSyncState>("connecting");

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

  const farmersByUidRef = useRef<Map<string, FarmerProfile>>(new Map());
  useEffect(() => {
    const map = new Map<string, FarmerProfile>();
    for (const f of farmers) {
      if (f.ownerUid) map.set(f.ownerUid, f);
      if (f.farmerId) map.set(f.farmerId, f);
    }
    farmersByUidRef.current = map;
  }, [farmers]);

  useEffect(() => saveJson(KEYS.farmers, farmers), [farmers]);
  useEffect(() => saveJson(KEYS.buyers, buyers), [buyers]);
  useEffect(() => saveJson(KEYS.orders, orders), [orders]);
  useEffect(() => saveJson(KEYS.messages, messages), [messages]);
  useEffect(() => saveJson(KEYS.agroTwins, agroTwins), [agroTwins]);
  useEffect(() => saveJson(KEYS.farmVisits, farmVisits), [farmVisits]);
  useEffect(() => saveJson(KEYS.feedbacks, feedbackResponses), [feedbackResponses]);
  useEffect(() => saveJson(KEYS.activeFarmer, currentFarmer), [currentFarmer]);
  useEffect(() => saveJson(KEYS.activeBuyer, currentBuyer), [currentBuyer]);
  useEffect(() => saveJson(KEYS.activePortal, portal), [portal]);

  // Keep local profile state aligned with persisted Supabase Auth session on refresh
  const hydrateProfileFromAuthUser = useCallback(
    (user: User, preferredRole?: "farmer" | "buyer", forceSwitchPortal = false) => {
      const role = preferredRole || resolveUserRole(user);
      if (role === "farmer") {
        const farmer = buildFarmerProfileFromUser(user);
        setCurrentFarmer((prev) =>
          prev && prev.ownerUid === user.id
            ? { ...prev, verified: farmer.verified, accountStatus: farmer.accountStatus, lastSeen: new Date().toISOString() }
            : farmer
        );
        setFarmers((prev) =>
          prev.some((f) => f.ownerUid === user.id) ? prev : [farmer, ...prev]
        );
        if (forceSwitchPortal) setPortal("farmer");
      } else {
        const buyer = buildBuyerProfileFromUser(user);
        setCurrentBuyer((prev) =>
          prev && prev.ownerUid === user.id
            ? { ...prev, lastSeen: new Date().toISOString() }
            : buyer
        );
        setBuyers((prev) =>
          prev.some((b) => b.ownerUid === user.id) ? prev : [buyer, ...prev]
        );
        if (forceSwitchPortal) setPortal("buyer");
      }
    },
    []
  );

  useEffect(() => {
    if (!statusToast) return;
    const t = window.setTimeout(() => setStatusToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [statusToast]);

  // Clear stale legacy localStorage marketplace listings key if present from older builds
  useEffect(() => {
    try {
      window.localStorage.removeItem("happyfarm_listings_v3");
    } catch {
      // Ignore storage errors
    }
  }, []);

  const fetchMarketplaceProducts = useCallback(async (opts?: { silent?: boolean }) => {
    if (!isSupabaseConfigured()) {
      setListings([]);
      setListingsLoading(false);
      setListingsError(
        "Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to load the live marketplace."
      );
      return;
    }
    const supabase = getSupabaseClient();
    if (!supabase) {
      setListingsLoading(false);
      setListingsError("Could not initialize Supabase client.");
      return;
    }
    if (!opts?.silent) setListingsLoading(true);
    try {
      const { data, error } = await supabase
        .from("products")
        .select(ACTUAL_PRODUCT_COLUMNS)
        .in("status", ["active", "sold_out"])
        .order("created_at", { ascending: false })
        .limit(100);

      if (error) {
        logSupabaseQueryWarning("products.select", error);
        setListingsError(`Could not load marketplace products: ${error.message}`);
        return;
      }

      const mapped = sortListingsNewestFirst(
        (data || []).map((row) => mapDbProduct(row, farmersByUidRef.current))
      );
      setListings(mapped);
      setListingsError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error loading marketplace.";
      setListingsError(`Could not load marketplace products: ${msg}`);
    } finally {
      setListingsLoading(false);
    }
  }, []);

  // Supabase Auth + GENUINE Live Connection Test + Initial Sync + Realtime Subscriptions
  useEffect(() => {
    if (mobileSessionId || inAuthCallback) return;
    if (!isSupabaseConfigured()) {
      setSupabaseState("not_configured");
      setSupabaseStatusMsg("Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to root .env");
      setRealtimeStatus("closed");
      setListingsLoading(false);
      setListingsError(
        "Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to load the live marketplace."
      );
      return;
    }
    const supabase = getSupabaseClient();
    if (!supabase) {
      setSupabaseState("error");
      setSupabaseStatusMsg("Could not initialize Supabase client.");
      setRealtimeStatus("error");
      setListingsLoading(false);
      return;
    }

    let active = true;
    let wasDropped = false;

    setSupabaseState("checking");
    setRealtimeStatus("connecting");
    testSupabaseConnection().then((res) => {
      if (!active) return;
      setSupabaseState(res.state);
      setSupabaseStatusMsg(res.message);
    });

    // Restore persisted session immediately on page refresh
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      const sessionUser = data.session?.user ?? null;
      setAuthUser(sessionUser);
      if (sessionUser) {
        hydrateProfileFromAuthUser(sessionUser);
      }
    });
    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      const nextUser = session?.user ?? null;
      setAuthUser(nextUser);
      if (nextUser && (event === "SIGNED_IN" || event === "USER_UPDATED" || event === "TOKEN_REFRESHED")) {
        hydrateProfileFromAuthUser(nextUser);
      }
    });

    // Initial authoritative load from `public.products`
    fetchMarketplaceProducts();

    // Optional: fetch registered farmers from `public.farmers` if migrated (safe ignore if PGRST205)
    supabase
      .from("farmers")
      .select(
        "farmer_id, owner_uid, full_name, email, phone_number, aadhaar_masked, aadhaar_hash, location, verified, account_status, live_status, blurry_rejections, last_seen, created_at"
      )
      .limit(100)
      .then(({ data, error }) => {
        if (!active || error || !data || data.length === 0) return;
        const mappedFarmers: FarmerProfile[] = data.map((row: any) => ({
          farmerId: String(row.farmer_id),
          ownerUid: row.owner_uid ? String(row.owner_uid) : String(row.farmer_id),
          fullName: row.full_name || "Verified Farmer",
          email: row.email || "",
          phoneNumber: row.phone_number || "",
          aadhaarMasked: row.aadhaar_masked || "XXXX-XXXX-0000",
          aadhaarHash: row.aadhaar_hash || "",
          location: row.location || "India",
          verified: Boolean(row.verified),
          accountStatus: row.account_status || "verified",
          liveStatus: row.live_status || "Online Now",
          blurryRejections: Number(row.blurry_rejections) || 0,
          lastSeen: row.last_seen || new Date().toISOString(),
          createdAt: row.created_at || new Date().toISOString(),
        }));
        setFarmers((prev) => {
          const ids = new Set(mappedFarmers.map((f) => f.farmerId));
          return [...mappedFarmers, ...prev.filter((p) => !ids.has(p.farmerId))];
        });
      });

    // Dedicated Realtime subscription for `public.products` with reconnection refetch
    const productsChannel = supabase
      .channel("happyfarm-products-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "products" },
        (payload) => {
          if (!active) return;
          if (payload.eventType === "DELETE") {
            const id = (payload.old as any)?.id;
            if (id) {
              setListings((prev) => prev.filter((l) => l.listingId !== String(id)));
            } else {
              // If replica identity wasn't set to FULL, fallback to silent refetch
              fetchMarketplaceProducts({ silent: true });
            }
            return;
          }
          const newRow = payload.new as any;
          if (!newRow?.id) return;
          if (newRow.status === "archived") {
            setListings((prev) => prev.filter((l) => l.listingId !== String(newRow.id)));
            return;
          }
          const mapped = mapDbProduct(newRow, farmersByUidRef.current);
          setListings((prev) =>
            sortListingsNewestFirst([mapped, ...prev.filter((l) => l.listingId !== mapped.listingId)])
          );
          if (payload.eventType === "INSERT") {
            setStatusToast(`New harvest just posted: ${mapped.cropName} (${mapped.location})`);
          }
        }
      )
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          setRealtimeStatus("subscribed");
          if (wasDropped) {
            wasDropped = false;
            fetchMarketplaceProducts({ silent: true });
          }
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          wasDropped = true;
          setRealtimeStatus("error");
        } else if (status === "CLOSED") {
          wasDropped = true;
          setRealtimeStatus("closed");
        }
      });

    // Separate Realtime subscription for messages (so schema/RLS issues on messages never affect products)
    const messagesChannel = supabase
      .channel("happyfarm-messages-realtime")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          if (!active) return;
          const row = payload.new as any;
          if (!row?.message_id) return;
          const incoming: ChatMessage = {
            messageId: row.message_id,
            listingId: String(row.product_id || ""),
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
      .subscribe();

    return () => {
      active = false;
      authListener.subscription.unsubscribe();
      supabase.removeChannel(productsChannel);
      supabase.removeChannel(messagesChannel);
    };
  }, [mobileSessionId, inAuthCallback, fetchMarketplaceProducts, hydrateProfileFromAuthUser]);

  const handleAuthCallbackComplete = useCallback(
    (user: User, role: "farmer" | "buyer", message: string) => {
      setAuthUser(user);
      hydrateProfileFromAuthUser(user, role, true);
      window.history.replaceState({}, document.title, "/");
      setInAuthCallback(false);
      setStatusToast(
        role === "farmer"
          ? `Email verified! Welcome to the Farmer Portal.`
          : message || "Email verified! Welcome to HappyFarm."
      );
    },
    [hydrateProfileFromAuthUser]
  );

  const handleAuthCallbackNavigate = useCallback((role: "farmer" | "buyer") => {
    setPortal(role);
    window.history.replaceState({}, document.title, "/");
    setInAuthCallback(false);
  }, []);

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

  if (inAuthCallback) {
    return (
      <AuthCallback
        onAuthenticated={handleAuthCallbackComplete}
        onNavigatePortal={handleAuthCallbackNavigate}
      />
    );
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

  const handlePublishListing = async (
    listing: ProduceListing
  ): Promise<{ ok: boolean; error?: string; listing?: ProduceListing }> => {
    const supabase = getSupabaseClient();
    if (!supabase || !isSupabaseConfigured()) {
      return {
        ok: false,
        error: "Supabase is not configured. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.",
      };
    }

    const { data: sessionData } = await supabase.auth.getSession();
    const activeUser = sessionData?.session?.user || authUser;
    if (!activeUser) {
      return {
        ok: false,
        error:
          "Please sign in with a verified Supabase farmer account before publishing to the live marketplace.",
      };
    }

    const cleanImageUrl = (listing.imageUrl || "").trim();
    if (!/^https?:\/\//i.test(cleanImageUrl)) {
      return {
        ok: false,
        error:
          "Product image must be permanently uploaded to Supabase Storage before publishing (temporary blob/data URLs are blocked).",
      };
    }

    try {
      const descriptionParts = [
        listing.visualSummary.length > 0 ? listing.visualSummary.join(" ") : "",
        `${listing.grade} (${listing.healthScore}% quality) · ${listing.edibilityStatus}`,
        listing.farmerName ? `Farmer: ${listing.farmerName}` : "",
        listing.shelfLifeNote || "",
      ].filter(Boolean);

      const rowPayload: Record<string, unknown> = {
        title: listing.cropName.trim(),
        name: listing.cropName.trim(),
        category: listing.category,
        price: Number(listing.farmerPricePerKg),
        unit: "kg",
        quantity: Number(listing.quantityKg),
        description: descriptionParts.join(" | ").slice(0, 1000),
        location: (listing.location || "India").trim(),
        image_url: cleanImageUrl,
        seller_id: activeUser.id,
        status: "active",
      };

      const { data, error } = await supabase
        .from("products")
        .insert(rowPayload)
        .select(ACTUAL_PRODUCT_COLUMNS)
        .single();

      if (error) {
        logSupabaseQueryWarning("products.insert", error);
        return {
          ok: false,
          error: `Database insert failed (${error.code || "error"}): ${error.message}`,
        };
      }

      if (!data?.id) {
        return {
          ok: false,
          error: "Database insert did not return a saved product ID. Check RLS policies on public.products.",
        };
      }

      const savedListing = mapDbProduct(data, farmersByUidRef.current);
      setListings((prev) =>
        sortListingsNewestFirst([
          savedListing,
          ...prev.filter((l) => l.listingId !== savedListing.listingId),
        ])
      );

      sendServerNotification({
        eventKey: `listing_new:${savedListing.listingId}`,
        eventType: "farmer_listing_created",
        title: `New Crop Listing: ${savedListing.cropName}`,
        description: `${savedListing.farmerName} published ${savedListing.quantityKg} kg of ${savedListing.cropName} (${savedListing.healthScore}% quality) at ₹${savedListing.farmerPricePerKg}/kg.`,
        details: {
          Crop: savedListing.cropName,
          Category: savedListing.category,
          Farmer: savedListing.farmerName,
          Location: savedListing.location,
          Quantity: `${savedListing.quantityKg} kg`,
          "Farmer Price": `₹${savedListing.farmerPricePerKg}/kg`,
          "AI Market Range": `₹${listing.estimatedPriceMin}–₹${listing.estimatedPriceMax}/kg`,
          Grade: savedListing.grade,
        },
      });

      setStatusToast(`Published ${savedListing.cropName} live to Supabase marketplace!`);
      return { ok: true, listing: savedListing };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unexpected error publishing product.";
      console.warn("[Supabase][products.insert] Failed:", err);
      return { ok: false, error: msg };
    }
  };

  const handleDeleteListing = async (
    listingId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const target = listings.find((l) => l.listingId === listingId);
    const supabase = getSupabaseClient();
    if (!supabase || !authUser) {
      const msg = "Please sign in with the farmer account that owns this listing to remove it.";
      setStatusToast(msg);
      return { ok: false, error: msg };
    }
    if (!isUuid(listingId)) {
      const msg = "Cannot delete: invalid product ID.";
      setStatusToast(msg);
      return { ok: false, error: msg };
    }

    try {
      const { error } = await supabase
        .from("products")
        .delete()
        .eq("id", listingId)
        .eq("seller_id", authUser.id);

      if (error) {
        logSupabaseQueryWarning("products.delete", error);
        setStatusToast(`Could not remove listing: ${error.message}`);
        return { ok: false, error: error.message };
      }

      setListings((prev) => prev.filter((l) => l.listingId !== listingId));
      setStatusToast(`Removed ${target?.cropName || "listing"} from marketplace.`);
      if (target) {
        sendServerNotification({
          eventKey: `listing_del:${listingId}`,
          eventType: "farmer_listing_removed",
          title: `Listing Removed: ${target.cropName}`,
          description: `${target.farmerName} removed the listing for ${target.cropName}.`,
          details: { Crop: target.cropName, Farmer: target.farmerName, Location: target.location },
        });
      }
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to remove listing.";
      setStatusToast(msg);
      return { ok: false, error: msg };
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
            authUser={authUser}
            authUid={authUid}
            listings={listings}
            orders={orders}
            messages={messages}
            agroTwins={agroTwins}
            farmVisits={farmVisits}
            feedbackResponses={feedbackResponses}
            onRegisterFarmer={handleRegisterFarmer}
            onUpdateFarmerStatus={updateFarmerLiveStatus}
            onLogoutFarmer={async () => {
              if (currentFarmer) updateFarmerLiveStatus(currentFarmer.farmerId, "Offline");
              setCurrentFarmer(null);
              if (authUser) {
                await signOutSupabase();
                setAuthUser(null);
              }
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
            listingsLoading={listingsLoading}
            listingsError={listingsError}
            realtimeStatus={realtimeStatus}
            onRefreshProducts={() => fetchMarketplaceProducts()}
            orders={orders}
            messages={messages}
            agroTwins={agroTwins}
            farmVisits={farmVisits}
            feedbackResponses={feedbackResponses}
            messageCounts={messageCounts}
            onRegisterBuyer={handleRegisterBuyer}
            onLogoutBuyer={async () => {
              if (currentBuyer) updateBuyerLiveStatus(currentBuyer.buyerId, "Offline");
              setCurrentBuyer(null);
              if (authUser && resolveUserRole(authUser) === "buyer") {
                await signOutSupabase();
                setAuthUser(null);
              }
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
