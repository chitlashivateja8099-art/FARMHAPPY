import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  CalendarCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Loader2,
  LogOut,
  MessageSquare,
  Mic,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sprout,
  Star,
  Store,
  UserCheck,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { RealtimeSyncState } from "../App";
import { DEMO_BUYER_SEED, HERO_BANNER_IMAGE } from "../data/initialListings";
import {
  buildBuyerProfileFromUser,
  isSupabaseConfigured,
  requestPasswordReset,
  resendSignupEmailOtp,
  resolveUserRole,
  signInWithEmailPassword,
  signInWithGoogleOAuth,
  signUpWithEmailPassword,
} from "../services/supabaseClient";
import { EmailOtpVerification } from "./EmailOtpVerification";
import type {
  AgroTwinReport,
  BuyerProfile,
  ChatMessage,
  FarmerProfile,
  FarmVisitRequest,
  FeedbackResponseRecord,
  OrderRecord,
  ProduceCategory,
  ProduceListing,
} from "../types";
import {
  formatInr,
  isValidEmail,
  isValidIndianPhone,
  makeSafeId,
  normalizeDigits,
  validatePasswordStrength,
} from "../utils/security";
import { FarmVisitTab } from "./FarmVisitTab";
import { ProduceImage } from "./ProduceImage";
import { ProductDetailsModal } from "./ProductDetailsModal";
import { VoiceFeedbackModal } from "./VoiceFeedbackModal";

type BuyerSubTab = "marketplace" | "visits" | "orders";

interface CustomerModeProps {
  currentBuyer: BuyerProfile | null;
  authUid: string;
  farmers: FarmerProfile[];
  listings: ProduceListing[];
  listingsLoading: boolean;
  listingsError: string | null;
  realtimeStatus: RealtimeSyncState;
  onRefreshProducts: () => void | Promise<void>;
  orders: OrderRecord[];
  messages: ChatMessage[];
  agroTwins: AgroTwinReport[];
  farmVisits: FarmVisitRequest[];
  feedbackResponses: FeedbackResponseRecord[];
  messageCounts: Record<string, number>;
  onRegisterBuyer: (buyer: BuyerProfile) => Promise<void>;
  onLogoutBuyer: () => void | Promise<void>;
  onOpenChat: (listing: ProduceListing) => void;
  onOpenReserve: (listing: ProduceListing) => void;
  onOpenOrders: () => void;
  onBookFarmVisit: (visit: FarmVisitRequest) => Promise<void>;
  onSubmitFeedback: (feedback: FeedbackResponseRecord) => Promise<void>;
  onCancelOrder: (order: OrderRecord, reason?: string) => Promise<void>;
  onSwitchToFarmer: () => void;
}

const CATEGORIES: Array<"All" | ProduceCategory> = [
  "All",
  "Vegetable",
  "Fruit",
  "Leafy Greens",
  "Spice / Root",
  "Grain",
  "Cash Crop / Cotton",
  "Pulse / Legume",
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
  farmers,
  listings,
  listingsLoading,
  listingsError,
  realtimeStatus,
  onRefreshProducts,
  orders,
  messages,
  agroTwins,
  farmVisits,
  feedbackResponses,
  messageCounts,
  onRegisterBuyer,
  onLogoutBuyer,
  onOpenChat,
  onOpenReserve,
  onOpenOrders,
  onBookFarmVisit,
  onSubmitFeedback,
  onCancelOrder,
  onSwitchToFarmer,
}: CustomerModeProps) {
  const [activeTab, setActiveTab] = useState<BuyerSubTab>("marketplace");
  const [selectedCategory, setSelectedCategory] = useState<"All" | ProduceCategory>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailListing, setDetailListing] = useState<ProduceListing | null>(null);
  const [voiceFeedbackOrder, setVoiceFeedbackOrder] = useState<OrderRecord | null>(null);
  const [feedbackOrderId, setFeedbackOrderId] = useState<string | null>(null);
  const [fbScore, setFbScore] = useState(90);
  const [fbText, setFbText] = useState("");

  const [buyerAuthMode, setBuyerAuthMode] = useState<"signup" | "signin" | "forgot">("signup");
  const [buyerName, setBuyerName] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const [buyerEmail, setBuyerEmail] = useState("");
  const [buyerPassword, setBuyerPassword] = useState("");
  const [buyerConfirmPassword, setBuyerConfirmPassword] = useState("");
  const [buyerAuthLoading, setBuyerAuthLoading] = useState(false);
  const [buyerAuthError, setBuyerAuthError] = useState<string | null>(null);
  const [buyerAuthNotice, setBuyerAuthNotice] = useState<string | null>(null);
  const [pendingBuyerEmail, setPendingBuyerEmail] = useState<string | null>(null);
  const [showBuyerOtp, setShowBuyerOtp] = useState(false);
  const [buyerResendLoading, setBuyerResendLoading] = useState(false);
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

  const chatListings = useMemo(
    () => listings.filter((l) => messages.some((m) => m.listingId === l.listingId)),
    [listings, messages]
  );

  const handleBuyerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBuyerAuthError(null);
    setBuyerAuthNotice(null);
    setPendingBuyerEmail(null);

    const email = buyerEmail.trim().toLowerCase();
    if (!isValidEmail(email)) {
      setBuyerAuthError("Please enter a valid email address.");
      return;
    }

    if (!isSupabaseConfigured()) {
      setBuyerAuthError("Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.");
      return;
    }

    if (buyerAuthMode === "forgot") {
      setBuyerAuthLoading(true);
      try {
        await requestPasswordReset(email);
        setBuyerAuthNotice(`Password reset link sent to ${email}. Check your inbox and Spam folder.`);
      } catch (err) {
        setBuyerAuthError(err instanceof Error ? err.message : "Could not send password reset email.");
      } finally {
        setBuyerAuthLoading(false);
      }
      return;
    }

    if (buyerAuthMode === "signin") {
      if (buyerPassword.length < 6) {
        setBuyerAuthError("Please enter your password.");
        return;
      }
      setBuyerAuthLoading(true);
      try {
        const user = await signInWithEmailPassword(email, buyerPassword);
        const role = resolveUserRole(user);
        if (role === "farmer") {
          setBuyerAuthNotice("Note: This account is registered as a Farmer. You can also manage your farm in the Farmer Portal.");
        }
        await onRegisterBuyer(buildBuyerProfileFromUser(user));
        setRegOpen(false);
        setBuyerPassword("");
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Authentication failed.";
        setBuyerAuthError(msg);
        if (/not confirmed/i.test(msg)) {
          setPendingBuyerEmail(email);
        }
      } finally {
        setBuyerAuthLoading(false);
      }
      return;
    }

    const name = buyerName.trim();
    const phone = normalizeDigits(buyerPhone);
    if (name.length < 2) {
      setBuyerAuthError("Please enter your full name.");
      return;
    }
    if (!isValidIndianPhone(phone)) {
      setBuyerAuthError("Please enter a valid 10-digit Indian mobile number.");
      return;
    }
    const strength = validatePasswordStrength(buyerPassword);
    if (!strength.valid) {
      setBuyerAuthError(strength.message || "Please choose a stronger password.");
      return;
    }
    if (buyerPassword !== buyerConfirmPassword) {
      setBuyerAuthError("Password and confirm password do not match.");
      return;
    }

    setBuyerAuthLoading(true);
    try {
      const result = await signUpWithEmailPassword(email, buyerPassword, {
        full_name: name,
        role: "buyer",
        phone_number: phone,
      });
      setBuyerPassword("");
      setBuyerConfirmPassword("");

      if (result.needsEmailConfirmation || !result.user || !result.session) {
        setPendingBuyerEmail(email);
        setShowBuyerOtp(true);
        setBuyerAuthNotice(
          `We sent a 6-digit verification code to ${email}. Enter it below to verify your buyer account.`
        );
        return;
      }

      await onRegisterBuyer(buildBuyerProfileFromUser(result.user));
      setRegOpen(false);
      setBuyerName("");
      setBuyerPhone("");
      setBuyerEmail("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Authentication failed.";
      setBuyerAuthError(msg);
      if (/not confirmed|already exists|verify/i.test(msg)) {
        setPendingBuyerEmail(email);
      }
    } finally {
      setBuyerAuthLoading(false);
    }
  };

  const handleBuyerResend = async () => {
    const email = (pendingBuyerEmail || buyerEmail).trim().toLowerCase();
    if (!email || !email.includes("@")) {
      setBuyerAuthError("Enter your registered email address first.");
      return;
    }
    setBuyerResendLoading(true);
    setBuyerAuthError(null);
    try {
      await resendSignupEmailOtp(email);
      setPendingBuyerEmail(email);
      setShowBuyerOtp(true);
      setBuyerAuthNotice(
        `A fresh 6-digit verification code has been sent to ${email}. Enter it below to verify your account.`
      );
    } catch (err) {
      setBuyerAuthError(err instanceof Error ? err.message : "Could not resend OTP code.");
    } finally {
      setBuyerResendLoading(false);
    }
  };

  const handleBuyerGoogleSignIn = async () => {
    setBuyerAuthError(null);
    try {
      await signInWithGoogleOAuth("buyer");
    } catch (err) {
      setBuyerAuthError(
        err instanceof Error ? err.message : "Google sign-in failed. Enable Google OAuth in Supabase Auth."
      );
    }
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
    <div className="min-h-[calc(100vh-4rem)] bg-gradient-to-b from-[#E0F2FE]/80 via-[#F0F9FF] to-[#FFFFFF]">
      <main className="pb-16">
        {/* Buyer Identity / Quick Login Strip — Royal Ocean Blue & Sky Cyan */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 space-y-4">
          {currentBuyer ? (
            <div className="bg-white border border-[#0284C7]/30 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs shadow-xs">
              <div className="flex flex-wrap items-center gap-2 text-[#0C2D48]">
                <UserCheck className="w-4 h-4 text-[#0284C7]" />
                <span className="font-semibold">{currentBuyer.fullName}</span>
                <span aria-hidden="true" className="text-[#BAE6FD]">·</span>
                <span className="text-[#335C7A]">{currentBuyer.email}</span>
                <span className="px-2 py-0.5 rounded-full bg-[#E0F2FE] text-[#0F4C81] text-[10px] font-bold">
                  Buyer Portal
                </span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={onOpenOrders}
                  className="font-semibold text-[#0F4C81] hover:underline inline-flex items-center gap-1 cursor-pointer tabular-nums"
                >
                  <ShoppingBag className="w-3.5 h-3.5 text-[#0284C7]" />
                  Orders ({orders.length})
                </button>
                <button
                  type="button"
                  onClick={onLogoutBuyer}
                  className="text-[#335C7A] hover:text-[#0C2D48] inline-flex items-center gap-1 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Switch
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-white border border-[#0284C7]/30 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
              <div className="text-xs text-[#335C7A]">
                <span className="font-semibold text-[#0F4C81]">Buyer Portal:</span> Sign in to
                reserve verified produce, book farm visits &amp; chat directly with farmers.
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDemoBuyer}
                  className="px-3.5 min-h-[38px] rounded-lg bg-[#E0F2FE] text-[#0F4C81] text-xs font-semibold hover:bg-[#BAE6FD] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Demo Buyer Login
                </button>
                <button
                  type="button"
                  onClick={() => setRegOpen((v) => !v)}
                  className="px-3.5 min-h-[38px] rounded-lg border border-[#0284C7]/40 text-[#0F4C81] text-xs font-semibold hover:bg-[#F0F9FF] cursor-pointer whitespace-nowrap"
                >
                  Register Buyer
                </button>
                <button
                  type="button"
                  onClick={onOpenOrders}
                  className="px-3 min-h-[38px] text-xs font-medium text-[#335C7A] hover:text-[#0F4C81] tabular-nums cursor-pointer"
                >
                  Orders ({orders.length})
                </button>
              </div>
            </div>
          )}

          {!currentBuyer && regOpen && showBuyerOtp && pendingBuyerEmail && (
            <div className="bg-white border border-[#0284C7]/35 rounded-2xl p-5 sm:p-6 max-w-md mx-auto shadow-sm">
              <EmailOtpVerification
                email={pendingBuyerEmail}
                role="buyer"
                initialNotice={buyerAuthNotice || undefined}
                onVerified={async (verifiedUser, session) => {
                  setShowBuyerOtp(false);
                  setPendingBuyerEmail(null);
                  setBuyerAuthError(null);
                  if (session) {
                    await onRegisterBuyer(buildBuyerProfileFromUser(verifiedUser));
                    setRegOpen(false);
                    setBuyerName("");
                    setBuyerEmail("");
                  } else {
                    setBuyerAuthMode("signin");
                    setBuyerEmail(verifiedUser.email || pendingBuyerEmail);
                    setBuyerAuthNotice("Email verified! Sign in with your password to continue.");
                  }
                }}
                onCancel={() => {
                  setShowBuyerOtp(false);
                  setBuyerAuthError(null);
                }}
              />
            </div>
          )}

          {!currentBuyer && regOpen && !showBuyerOtp && (
            <div className="bg-white border border-[#0284C7]/30 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
              <div className="grid grid-cols-3 p-1 rounded-xl bg-[#F0F9FF] border border-[#BAE6FD] max-w-sm">
                <button
                  type="button"
                  onClick={() => { setBuyerAuthMode("signup"); setBuyerAuthError(null); setBuyerAuthNotice(null); }}
                  className={`min-h-[34px] rounded-lg text-xs font-semibold cursor-pointer ${
                    buyerAuthMode === "signup"
                      ? "bg-[#0F4C81] text-white"
                      : "text-[#335C7A] hover:text-[#0F4C81]"
                  }`}
                >
                  Sign Up
                </button>
                <button
                  type="button"
                  onClick={() => { setBuyerAuthMode("signin"); setBuyerAuthError(null); setBuyerAuthNotice(null); }}
                  className={`min-h-[34px] rounded-lg text-xs font-semibold cursor-pointer ${
                    buyerAuthMode === "signin"
                      ? "bg-[#0F4C81] text-white"
                      : "text-[#335C7A] hover:text-[#0F4C81]"
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => { setBuyerAuthMode("forgot"); setBuyerAuthError(null); setBuyerAuthNotice(null); }}
                  className={`min-h-[34px] rounded-lg text-xs font-semibold cursor-pointer ${
                    buyerAuthMode === "forgot"
                      ? "bg-[#0F4C81] text-white"
                      : "text-[#335C7A] hover:text-[#0F4C81]"
                  }`}
                >
                  Reset Password
                </button>
              </div>

              <form
                onSubmit={handleBuyerSubmit}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end"
              >
                {buyerAuthMode === "signup" && (
                  <>
                    <div>
                      <label htmlFor="b-name" className="block text-xs font-medium text-[#335C7A] mb-1">
                        Full Name
                      </label>
                      <input
                        id="b-name"
                        type="text"
                        required
                        value={buyerName}
                        onChange={(e) => setBuyerName(e.target.value)}
                        placeholder="Your full name"
                        className="w-full min-h-[42px] px-3 rounded-lg border border-[#BAE6FD] text-sm focus:outline-none focus:border-[#0284C7]"
                      />
                    </div>
                    <div>
                      <label htmlFor="b-phone" className="block text-xs font-medium text-[#335C7A] mb-1">
                        10-Digit Mobile
                      </label>
                      <input
                        id="b-phone"
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        required
                        value={buyerPhone}
                        onChange={(e) => setBuyerPhone(normalizeDigits(e.target.value).slice(0, 10))}
                        placeholder="9876543210"
                        className="w-full min-h-[42px] px-3 rounded-lg border border-[#BAE6FD] text-sm tabular-nums focus:outline-none focus:border-[#0284C7]"
                      />
                    </div>
                  </>
                )}
                <div>
                  <label htmlFor="b-email" className="block text-xs font-medium text-[#335C7A] mb-1">
                    Email Address
                  </label>
                  <input
                    id="b-email"
                    type="email"
                    required
                    value={buyerEmail}
                    onChange={(e) => setBuyerEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#BAE6FD] text-sm focus:outline-none focus:border-[#0284C7]"
                  />
                </div>
                {buyerAuthMode !== "forgot" && (
                  <div>
                    <label htmlFor="b-pass" className="block text-xs font-medium text-[#335C7A] mb-1">
                      {buyerAuthMode === "signup" ? "Password (8+ chars, A-Z, a-z, 0-9)" : "Password"}
                    </label>
                    <input
                      id="b-pass"
                      type="password"
                      required
                      minLength={buyerAuthMode === "signup" ? 8 : 6}
                      value={buyerPassword}
                      onChange={(e) => setBuyerPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full min-h-[42px] px-3 rounded-lg border border-[#BAE6FD] text-sm focus:outline-none focus:border-[#0284C7]"
                    />
                  </div>
                )}
                {buyerAuthMode === "signup" && (
                  <div>
                    <label htmlFor="b-pass-confirm" className="block text-xs font-medium text-[#335C7A] mb-1">
                      Confirm Password
                    </label>
                    <input
                      id="b-pass-confirm"
                      type="password"
                      required
                      minLength={8}
                      value={buyerConfirmPassword}
                      onChange={(e) => setBuyerConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full min-h-[42px] px-3 rounded-lg border border-[#BAE6FD] text-sm focus:outline-none focus:border-[#0284C7]"
                    />
                  </div>
                )}
                <button
                  type="submit"
                  disabled={buyerAuthLoading}
                  className="min-h-[42px] px-4 rounded-lg bg-[#0F4C81] hover:bg-[#0A3A63] disabled:bg-slate-300 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {buyerAuthLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                  {buyerAuthMode === "signup"
                    ? "Send Email OTP"
                    : buyerAuthMode === "forgot"
                      ? "Send Reset Link"
                      : "Sign In"}
                </button>
              </form>

              {buyerAuthError && (
                <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/25 text-xs text-[#991B1B] font-medium space-y-2">
                  <p>{buyerAuthError}</p>
                  {pendingBuyerEmail && (
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setBuyerAuthError(null);
                          setShowBuyerOtp(true);
                        }}
                        className="inline-flex items-center gap-1.5 font-semibold underline underline-offset-2 text-[#0F4C81] cursor-pointer"
                      >
                        Enter 6-digit OTP
                      </button>
                      <button
                        type="button"
                        disabled={buyerResendLoading}
                        onClick={handleBuyerResend}
                        className="inline-flex items-center gap-1.5 font-semibold underline underline-offset-2 text-[#0F4C81] cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${buyerResendLoading ? "animate-spin" : ""}`} />
                        Resend 6-digit OTP
                      </button>
                    </div>
                  )}
                </div>
              )}

              {buyerAuthNotice && (
                <div className="p-3 rounded-xl bg-[#E0F2FE] border border-[#0284C7]/30 text-xs text-[#0F4C81] font-medium space-y-2">
                  <p>{buyerAuthNotice}</p>
                  {pendingBuyerEmail && (
                    <button
                      type="button"
                      disabled={buyerResendLoading}
                      onClick={handleBuyerResend}
                      className="inline-flex items-center gap-1.5 font-semibold underline underline-offset-2 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${buyerResendLoading ? "animate-spin" : ""}`} />
                      Open OTP screen / Resend OTP
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleBuyerGoogleSignIn}
                  className="px-3.5 min-h-[36px] rounded-lg border border-[#BAE6FD] bg-white hover:bg-[#F0F9FF] text-xs font-semibold text-[#0F4C81] cursor-pointer"
                >
                  Continue with Google
                </button>
                <span className="text-[11px] text-[#335C7A]">
                  Verified by 6-digit email OTP — no confirmation link required.
                </span>
              </div>
            </div>
          )}

          {/* Buyer Portal 3 Clean Sub-Tabs */}
          <nav
            aria-label="Buyer Portal Sections"
            className="flex items-center gap-2 overflow-x-auto p-1.5 bg-white border border-[#0284C7]/25 rounded-2xl shadow-xs"
          >
            {(
              [
                { id: "marketplace", label: "Fresh Marketplace", Icon: Store },
                {
                  id: "visits",
                  label: `Book a Farm Visit${farmVisits.length > 0 ? ` (${farmVisits.length})` : ""}`,
                  Icon: CalendarCheck,
                },
                {
                  id: "orders",
                  label: `My Orders & Chats (${orders.length})`,
                  Icon: ShoppingBag,
                },
              ] as Array<{ id: BuyerSubTab; label: string; Icon: typeof Store }>
            ).map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`px-4 min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                    active
                      ? "bg-[#0F4C81] text-white shadow-sm ring-1 ring-[#0EA5E9]/70"
                      : "text-[#0C2D48] hover:bg-[#E0F2FE]"
                  }`}
                >
                  <Icon className={`w-4 h-4 ${active ? "text-[#38BDF8]" : "text-[#0284C7]"}`} />
                  {label}
                </button>
              );
            })}
          </nav>
        </section>

        {activeTab === "visits" && (
          <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-6">
            <FarmVisitTab
              currentBuyer={currentBuyer}
              authUid={authUid}
              farmers={farmers}
              listings={listings}
              agroTwins={agroTwins}
              farmVisits={farmVisits}
              onBookVisit={onBookFarmVisit}
            />
          </section>
        )}

        {activeTab === "orders" && (
          <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* Orders List */}
            <div className="bg-white border border-[#BAE6FD] rounded-2xl p-5 space-y-4 shadow-xs">
              <h2 className="font-display text-xl font-semibold text-[#0C2D48] flex items-center gap-2">
                <ShoppingBag className="w-5 h-5 text-[#0284C7]" />
                My Confirmed Orders ({orders.length})
              </h2>
              {orders.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <ShoppingBag className="w-8 h-8 text-[#0284C7]/40 mx-auto" />
                  <p className="text-sm font-medium text-[#0C2D48]">No orders placed yet</p>
                  <p className="text-xs text-[#335C7A]">
                    Browse Fresh Marketplace to reserve verified produce directly from farms.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {orders.map((order) => {
                    const existingFb = feedbackResponses.find((f) => f.orderId === order.orderId);
                    const isEditingFb = feedbackOrderId === order.orderId;
                    return (
                      <div
                        key={order.orderId}
                        className="p-3.5 rounded-xl bg-[#F0F9FF] border border-[#BAE6FD] space-y-2.5"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-14 h-14 rounded-lg overflow-hidden bg-[#E0F2FE] shrink-0">
                            <ProduceImage
                              src={order.imageUrl}
                              alt={order.cropName}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-[11px] font-semibold text-[#0284C7] inline-flex items-center gap-1 capitalize">
                              <CheckCircle2 className="w-3.5 h-3.5" /> {order.status} · Payment{" "}
                              {order.paymentStatus || "paid"}
                            </p>
                            <h3 className="font-display text-base font-semibold text-[#0C2D48] truncate">
                              {order.quantityKg} kg {order.cropName}
                            </h3>
                            <p className="text-xs text-[#335C7A] tabular-nums">
                              {order.farmerName} ·{" "}
                              {order.fulfillment === "pickup" ? "Farm pickup" : "Local delivery"}
                            </p>
                          </div>
                          <span className="text-sm font-bold text-[#0F4C81] tabular-nums shrink-0">
                            {formatInr(order.totalPrice)}
                          </span>
                        </div>

                        {existingFb ? (
                          <div className="p-2.5 rounded-lg bg-white border border-[#BAE6FD] text-xs flex items-center justify-between">
                            <span className="text-[#0C2D48]">
                              <strong>Feedback sent:</strong> {existingFb.satisfactionScore}/100
                            </span>
                            <span className="text-[#0284C7] font-semibold inline-flex items-center gap-1">
                              <Star className="w-3 h-3 fill-[#F59E0B] text-[#F59E0B]" /> Thank you!
                            </span>
                          </div>
                        ) : isEditingFb ? (
                          <div className="p-3 rounded-lg bg-white border border-[#0284C7]/35 space-y-2 text-xs">
                            <div className="flex justify-between font-semibold text-[#0F4C81]">
                              <span>Satisfaction Score</span>
                              <span className="tabular-nums">{fbScore}/100</span>
                            </div>
                            <input
                              type="range"
                              min={20}
                              max={100}
                              value={fbScore}
                              onChange={(e) => setFbScore(Number(e.target.value))}
                              className="w-full accent-[#0F4C81]"
                            />
                            <input
                              type="text"
                              value={fbText}
                              onChange={(e) => setFbText(e.target.value)}
                              placeholder="How was the freshness, price, and farmer experience?"
                              className="w-full min-h-[36px] px-2.5 rounded-lg border border-[#BAE6FD]"
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={async () => {
                                  await onSubmitFeedback({
                                    id: makeSafeId("fb"),
                                    orderId: order.orderId,
                                    farmerId: order.farmerId,
                                    farmerUid: order.farmerUid,
                                    buyerUid: order.buyerUid,
                                    cropName: order.cropName,
                                    source: "in_app",
                                    receivedSuccessfully: true,
                                    qualitySatisfied: fbScore >= 70,
                                    wasFresh: fbScore >= 70,
                                    priceReasonable: fbScore >= 60,
                                    farmerExperience: fbScore >= 75 ? "Great" : "Average",
                                    wouldPurchaseAgain: fbScore >= 70,
                                    suggestions: fbText.trim(),
                                    satisfactionScore: fbScore,
                                    aiSummary: fbText.trim() || `Buyer rated ${order.cropName} ${fbScore}/100 in-app.`,
                                    createdAt: new Date().toISOString(),
                                  });
                                  setFeedbackOrderId(null);
                                  setFbText("");
                                }}
                                className="flex-1 min-h-[34px] rounded-lg bg-[#0F4C81] text-white font-semibold cursor-pointer"
                              >
                                Submit Feedback
                              </button>
                              <button
                                type="button"
                                onClick={() => setFeedbackOrderId(null)}
                                className="px-3 min-h-[34px] rounded-lg border border-[#BAE6FD] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            {order.status === "delivered" && (
                              <div className="w-full p-2.5 rounded-lg bg-[#E0F2FE] border border-[#0284C7]/35 text-[11px] text-[#0F4C81] font-medium">
                                Order delivered! Share your experience using our free in-app AI Voice Feedback assistant.
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => setVoiceFeedbackOrder(order)}
                              className="px-3 min-h-[34px] rounded-lg bg-[#0F4C81] hover:bg-[#0A3A63] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Mic className="w-3.5 h-3.5 text-[#38BDF8]" />
                              Start AI Voice Feedback
                            </button>
                            <button
                              type="button"
                              onClick={() => setFeedbackOrderId(order.orderId)}
                              className="px-2.5 min-h-[34px] rounded-lg border border-[#BAE6FD] bg-white text-xs font-semibold text-[#0F4C81] hover:bg-[#F0F9FF] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Star className="w-3.5 h-3.5 text-[#F59E0B]" />
                              Quick Rating
                            </button>
                            {(order.status === "reserved" || order.status === "confirmed") && (
                              <button
                                type="button"
                                onClick={() => onCancelOrder(order, "Cancelled by buyer")}
                                className="px-2.5 min-h-[34px] rounded-lg border border-[#B91C1C]/30 bg-white text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                              >
                                Cancel Order
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Active Farmer Chats */}
            <div className="bg-white border border-[#BAE6FD] rounded-2xl p-5 space-y-4 shadow-xs">
              <h2 className="font-display text-xl font-semibold text-[#0C2D48] flex items-center gap-2">
                <MessageSquare className="w-5 h-5 text-[#0284C7]" />
                Farmer Chats ({chatListings.length})
              </h2>
              {chatListings.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <MessageSquare className="w-8 h-8 text-[#0284C7]/40 mx-auto" />
                  <p className="text-sm font-medium text-[#0C2D48]">No conversations yet</p>
                  <p className="text-xs text-[#335C7A]">
                    Tap Chat on any marketplace listing to talk directly with the grower.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[#E0F2FE]">
                  {chatListings.map((item) => {
                    const thread = messages.filter((m) => m.listingId === item.listingId);
                    const last = thread[thread.length - 1];
                    return (
                      <div key={item.listingId} className="py-3.5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-lg overflow-hidden bg-[#E0F2FE] shrink-0">
                            <ProduceImage
                              src={item.imageUrl}
                              alt={item.cropName}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#0C2D48] truncate">
                              {item.cropName} · {item.farmerName}
                            </p>
                            {last && (
                              <p className="text-xs text-[#335C7A] truncate">
                                <strong>{last.senderName}:</strong> {last.text}
                              </p>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenChat(item)}
                          className="px-3.5 min-h-[38px] rounded-xl bg-[#0F4C81] hover:bg-[#0A3A63] text-white text-xs font-semibold shrink-0 cursor-pointer"
                        >
                          Open ({thread.length})
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        {activeTab === "marketplace" && (
          <>
            {/* Hero Split — Distinct Royal Blue & Sky Cyan Palette */}
            <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-8 pb-10 sm:pb-12">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
                <div className="lg:col-span-5 flex flex-col justify-center space-y-5">
                  <p className="inline-flex self-start items-center gap-1.5 px-3 py-1 rounded-full bg-[#E0F2FE] border border-[#0284C7]/25 text-xs font-bold text-[#0F4C81] tracking-wide">
                    Buyer Marketplace · Direct &amp; Verified
                  </p>
                  <h1 className="font-display text-4xl sm:text-5xl font-semibold text-[#0C2D48] tracking-tight leading-[1.08]">
                    Fresh daily harvests from Aadhaar-verified farmers
                  </h1>
                  <p className="text-base text-[#335C7A] leading-relaxed max-w-lg">
                    Every listing is AI photo-verified for quality, cleanliness, and fair ₹/kg mandi
                    pricing. Order directly, chat with growers, or book an in-person farm visit.
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        document.getElementById("happyfarm-grid")?.scrollIntoView({ behavior: "smooth" })
                      }
                      className="px-6 min-h-[48px] bg-[#0F4C81] hover:bg-[#0A3A63] text-white text-sm font-semibold rounded-xl inline-flex items-center gap-2 transition-colors cursor-pointer shadow-sm"
                    >
                      Explore Harvest
                      <ArrowDown className="w-4 h-4 text-[#38BDF8]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("visits")}
                      className="px-5 min-h-[48px] bg-[#E0F2FE] hover:bg-[#BAE6FD] border border-[#0284C7]/35 text-[#0F4C81] text-sm font-semibold rounded-xl inline-flex items-center gap-2 cursor-pointer"
                    >
                      <CalendarCheck className="w-4 h-4 text-[#0284C7]" />
                      Book a Farm Visit
                    </button>
                    <button
                      type="button"
                      onClick={onSwitchToFarmer}
                      className="text-xs font-semibold text-[#335C7A] hover:text-[#0F4C81] underline underline-offset-4 cursor-pointer"
                    >
                      Sell as a Farmer
                    </button>
                  </div>
                </div>

                <div className="lg:col-span-7">
                  <div className="relative h-64 sm:h-80 lg:h-full lg:min-h-[360px] rounded-2xl overflow-hidden bg-[#E0F2FE] border border-[#0284C7]/25 shadow-sm">
                    <ProduceImage
                      src={HERO_BANNER_IMAGE}
                      alt="HappyFarm verified morning harvest"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-x-0 bottom-0 p-5 bg-gradient-to-t from-[#0F4C81]/90 via-[#0F4C81]/40 to-transparent">
                      <p className="text-xs font-semibold text-[#E0F2FE]">
                        HappyFarm Buyer Portal · Verified Farm-to-Home Freshness
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Filter & Search Toolbar */}
            <section
              id="happyfarm-grid"
              className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 pb-6 border-t border-[#BAE6FD]"
            >
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#0C2D48]">
                      Live shared marketplace
                    </h2>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                        realtimeStatus === "subscribed"
                          ? "bg-[#E0F2FE] border-[#0284C7]/35 text-[#0F4C81]"
                          : realtimeStatus === "error"
                            ? "bg-[#FEF2F2] border-[#B91C1C]/30 text-[#991B1B]"
                            : "bg-[#F0F9FF] border-[#BAE6FD] text-[#335C7A]"
                      }`}
                    >
                      {realtimeStatus === "subscribed" ? (
                        <>
                          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                          <Wifi className="w-3 h-3" /> Live Realtime
                        </>
                      ) : realtimeStatus === "error" ? (
                        <>
                          <WifiOff className="w-3 h-3" /> Realtime offline
                        </>
                      ) : (
                        <>Connecting…</>
                      )}
                    </span>
                  </div>
                  <p className="text-sm text-[#335C7A] mt-1 tabular-nums">
                    {listingsLoading && listings.length === 0
                      ? "Loading live products from Supabase…"
                      : `Showing ${filtered.length} of ${listings.length} live farmer listing${listings.length === 1 ? "" : "s"} (newest first)`}
                  </p>
                </div>
                <div className="flex items-center gap-2 w-full md:w-auto">
                  <div className="relative flex-1 md:w-72">
                    <Search className="w-4 h-4 text-[#0284C7] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search crop, cotton, farmer…"
                      className="w-full min-h-[44px] pl-10 pr-4 bg-white border border-[#BAE6FD] rounded-xl text-sm focus:outline-none focus:border-[#0284C7]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => onRefreshProducts()}
                    disabled={listingsLoading}
                    aria-label="Refresh marketplace products"
                    className="min-h-[44px] px-3.5 rounded-xl bg-white border border-[#BAE6FD] hover:bg-[#E0F2FE] text-[#0F4C81] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${listingsLoading ? "animate-spin" : ""}`} />
                    <span className="hidden sm:inline">Refresh</span>
                  </button>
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
                      className={`px-4 min-h-[38px] text-xs sm:text-sm font-medium rounded-xl border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        active
                          ? "bg-[#0F4C81] text-white border-[#0F4C81] shadow-xs"
                          : "bg-white text-[#335C7A] border-[#BAE6FD] hover:text-[#0F4C81] hover:bg-[#E0F2FE]/60"
                      }`}
                    >
                      {category}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Listings Grid with Loading, Error & Genuine Empty States */}
            <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-5">
              {listingsError && (
                <div
                  role="alert"
                  className="bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-[#991B1B]"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Unable to load live marketplace</p>
                      <p className="text-xs mt-0.5">{listingsError}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRefreshProducts()}
                    className="px-4 min-h-[38px] rounded-xl bg-[#B91C1C] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Retry
                  </button>
                </div>
              )}

              {listingsLoading && listings.length === 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="bg-white border border-[#BAE6FD] rounded-2xl overflow-hidden animate-pulse"
                    >
                      <div className="aspect-[4/3] bg-[#E0F2FE]" />
                      <div className="p-5 space-y-3">
                        <div className="h-3 w-24 bg-[#E0F2FE] rounded" />
                        <div className="h-5 w-44 bg-[#BAE6FD]/60 rounded" />
                        <div className="h-4 w-32 bg-[#E0F2FE] rounded" />
                        <div className="h-10 w-full bg-[#E0F2FE] rounded-xl mt-4" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : !listingsError && filtered.length === 0 ? (
                <div className="bg-white border border-dashed border-[#0284C7]/40 rounded-2xl p-10 sm:p-14 text-center space-y-3">
                  <Sprout className="w-10 h-10 text-[#0284C7]/60 mx-auto" strokeWidth={1.6} />
                  {listings.length === 0 ? (
                    <>
                      <h3 className="font-display text-xl font-semibold text-[#0C2D48]">
                        No live farmer listings yet
                      </h3>
                      <p className="text-sm text-[#335C7A] max-w-md mx-auto">
                        HappyFarm displays only real products stored in the shared Supabase database.
                        As soon as any farmer uploads a crop from any device, it appears here live!
                      </p>
                      <div className="pt-2 flex flex-wrap justify-center gap-2.5">
                        <button
                          type="button"
                          onClick={onSwitchToFarmer}
                          className="px-5 min-h-[42px] rounded-xl bg-[#0F4C81] hover:bg-[#0A3A63] text-white text-xs font-semibold cursor-pointer"
                        >
                          Upload First Crop in Farmer Portal
                        </button>
                        <button
                          type="button"
                          onClick={() => onRefreshProducts()}
                          className="px-4 min-h-[42px] rounded-xl border border-[#BAE6FD] text-[#0F4C81] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" /> Check Again
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <h3 className="font-display text-xl font-semibold text-[#0C2D48]">
                        No matching products found
                      </h3>
                      <p className="text-sm text-[#335C7A]">
                        Try clearing your search or selecting &ldquo;All&rdquo; categories.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCategory("All");
                          setSearchQuery("");
                        }}
                        className="px-4 min-h-[40px] rounded-xl border border-[#BAE6FD] text-[#0F4C81] text-xs font-semibold cursor-pointer"
                      >
                        Reset Filters
                      </button>
                    </>
                  )}
                </div>
              ) : (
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
                      className="bg-white border border-[#BAE6FD] rounded-2xl overflow-hidden flex flex-col transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md hover:border-[#0284C7]/60"
                    >
                      <button
                        type="button"
                        onClick={() => setDetailListing(item)}
                        className="relative aspect-[4/3] w-full bg-[#E0F2FE] overflow-hidden shrink-0 block text-left cursor-pointer group"
                        aria-label={`View full details for ${item.cropName}`}
                      >
                        <ProduceImage
                          src={item.imageUrl}
                          alt={`${item.cropName} from ${item.farmerName}`}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                        <div className="absolute inset-x-0 top-0 p-3 flex items-center justify-between bg-gradient-to-b from-[#0F4C81]/75 to-transparent">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0F4C81]/95 text-[#E0F2FE] text-[11px] font-semibold">
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-[#38BDF8]" />
                            Live Verified Today
                          </span>
                          <span className="text-[11px] font-medium text-white/95 tabular-nums">
                            {formatTime(item.createdAt)}
                          </span>
                        </div>
                        <span className="absolute bottom-2.5 right-2.5 px-2.5 py-1 rounded-lg bg-white/95 text-[#0F4C81] text-[11px] font-bold shadow-xs inline-flex items-center gap-1">
                          <Eye className="w-3.5 h-3.5 text-[#0284C7]" /> Details &amp; AI Info
                        </span>
                      </button>

                      <div className="p-5 flex-1 flex flex-col gap-3.5">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 text-xs text-[#0284C7] font-medium">
                            <span>{item.category}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums text-[#335C7A]">
                              {isSoldOut ? "Sold out" : `${item.quantityKg} kg left`}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setDetailListing(item)}
                            className="font-display text-xl font-semibold text-[#0C2D48] hover:text-[#0F4C81] text-left cursor-pointer"
                          >
                            {item.cropName}
                          </button>
                          <div className="text-xs text-[#335C7A] space-y-0.5 pt-0.5">
                            <p className="font-medium text-[#0C2D48] flex items-center gap-1.5 flex-wrap">
                              <span>{item.farmerName}</span>
                              {item.aadhaarVerified && (
                                <span className="inline-flex items-center gap-1 text-[11px] text-[#0284C7] font-semibold">
                                  · <ShieldCheck className="w-3 h-3" /> Verified Farmer
                                </span>
                              )}
                            </p>
                            <p className="inline-flex items-center gap-1.5 tabular-nums flex-wrap">
                              {item.farmerPhone && (
                                <>
                                  <Phone className="w-3 h-3 text-[#0284C7]" />
                                  <span>{item.farmerPhone}</span>
                                  <span aria-hidden="true">·</span>
                                </>
                              )}
                              <span>{item.location}</span>
                            </p>
                          </div>
                        </div>

                        {/* AI Health Score */}
                        <div
                          className={`px-3 py-2 rounded-lg border flex items-center gap-2 text-xs font-semibold ${
                            isSafe
                              ? "bg-[#E0F2FE] border-[#0284C7]/25 text-[#0F4C81]"
                              : "bg-[#FEF7E6] border-[#B45309]/25 text-[#92400E]"
                          }`}
                        >
                          {isSafe ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0 text-[#0284C7]" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 shrink-0" />
                          )}
                          <span className="tabular-nums">
                            {item.healthScore}% Quality · {item.edibilityStatus}
                          </span>
                        </div>

                        {/* Pricing Comparison */}
                        <div className="pt-3 border-t border-[#E0F2FE] flex items-end justify-between gap-3">
                          <div>
                            <p className="text-[11px] text-[#335C7A]">Farmer’s price</p>
                            <p className="text-2xl font-bold text-[#0F4C81] tabular-nums leading-tight">
                              ₹{item.farmerPricePerKg}
                              <span className="text-xs font-normal text-[#335C7A]">/kg</span>
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-[11px] text-[#335C7A]">AI fair price</p>
                            <p className="text-xs font-semibold text-[#0C2D48] tabular-nums">
                              ₹{item.estimatedPriceMin}–₹{item.estimatedPriceMax}/kg
                            </p>
                            <p
                              className={`text-[11px] font-semibold tabular-nums ${
                                diff <= 0 ? "text-[#0284C7]" : "text-[#92400E]"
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
                            className="w-full flex items-center justify-between text-xs text-[#335C7A] hover:text-[#0F4C81] py-1 cursor-pointer"
                          >
                            <span>{item.grade} · {item.shelfLifeNote}</span>
                            {expanded ? (
                              <ChevronUp className="w-4 h-4 shrink-0" />
                            ) : (
                              <ChevronDown className="w-4 h-4 shrink-0" />
                            )}
                          </button>
                          {expanded && (
                            <ul className="mt-2 p-3 rounded-lg bg-[#F0F9FF] border border-[#BAE6FD] space-y-1.5 text-xs text-[#0C2D48]">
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
                            className="min-h-[44px] px-3 rounded-xl border border-[#0284C7]/35 bg-[#F0F9FF] hover:bg-[#E0F2FE] text-[#0F4C81] text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5 text-[#0284C7]" />
                            Chat{msgCount > 0 ? ` (${msgCount})` : ""}
                          </button>
                          <button
                            type="button"
                            disabled={isSoldOut}
                            onClick={() => onOpenReserve(item)}
                            className="min-h-[44px] px-3 rounded-xl bg-[#0F4C81] hover:bg-[#0A3A63] disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                          >
                            <ShoppingBag className="w-3.5 h-3.5 text-[#38BDF8]" />
                            {isSoldOut ? "Sold Out" : "Buy / Reserve"}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
              )}
            </section>
          </>
        )}
      </main>

      <ProductDetailsModal
        listing={detailListing}
        onClose={() => setDetailListing(null)}
        onOpenChat={onOpenChat}
        onOpenReserve={onOpenReserve}
        onBookFarmVisit={() => setActiveTab("visits")}
      />

      <VoiceFeedbackModal
        order={voiceFeedbackOrder}
        onClose={() => setVoiceFeedbackOrder(null)}
        onFeedbackSaved={(fb) => {
          onSubmitFeedback(fb);
        }}
      />
    </div>
  );
}
