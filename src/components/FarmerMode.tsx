import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import QRCode from "qrcode";
import {
  AlertTriangle,
  ArrowRight,
  Box,
  CalendarCheck,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  ExternalLink,
  Image as ImageIcon,
  Lightbulb,
  Loader2,
  LogOut,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  SwitchCamera,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { DEMO_FARMER_SEED } from "../data/initialListings";
import {
  buildFarmerProfileFromUser,
  isSupabaseConfigured,
  requestPasswordReset,
  resendSignupEmailOtp,
  resolveUserRole,
  signInWithEmailPassword,
  signInWithGoogleOAuth,
  signUpWithEmailPassword,
  uploadImageToSupabaseStorage,
} from "../services/supabaseClient";
import { createCaptureSessionApi } from "../services/apiService";
import { EmailOtpVerification } from "./EmailOtpVerification";
import { evaluateProduceWithAI } from "../services/geminiService";
import type {
  AgroTwinReport,
  ChatMessage,
  FarmerLiveStatus,
  FarmerProfile,
  FarmVisitRequest,
  FeedbackResponseRecord,
  OrderRecord,
  ProduceEvaluationResult,
  ProduceListing,
} from "../types";
import {
  extractReadableErrorMessage,
  formatInr,
  isValidAadhaar,
  isValidEmail,
  isValidIndianPhone,
  maskAadhaar,
  normalizeDigits,
  prepareCleanImageForAI,
  safeParseJsonResponse,
  sha256Hex,
  stampPhotoWithWatermark,
  validateImageFile,
  validatePasswordStrength,
} from "../utils/security";
import { AgroTwinPanel } from "./AgroTwinPanel";
import { ProduceImage } from "./ProduceImage";

type FarmerSubTab = "sell" | "agrotwin" | "visits" | "chats";

interface FarmerModeProps {
  currentFarmer: FarmerProfile | null;
  authUser: User | null;
  authUid: string;
  listings: ProduceListing[];
  orders: OrderRecord[];
  messages: ChatMessage[];
  agroTwins: AgroTwinReport[];
  farmVisits: FarmVisitRequest[];
  feedbackResponses: FeedbackResponseRecord[];
  onRegisterFarmer: (farmer: FarmerProfile, isDemoLogin?: boolean) => Promise<void>;
  onUpdateFarmerProfile: (updates: {
    fullName: string;
    phoneNumber: string;
    location: string;
    farmBio?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onUpdateFarmerStatus: (farmerId: string, liveStatus: FarmerLiveStatus) => void;
  onLogoutFarmer: () => void | Promise<void>;
  onPhoneLinkRequested: (farmer: FarmerProfile, captureUrl: string) => Promise<void>;
  onPublishListing: (
    listing: ProduceListing
  ) => Promise<{ ok: boolean; error?: string; listing?: ProduceListing }>;
  onUpdateListing: (
    listingId: string,
    updates: {
      cropName: string;
      pricePerKg: number;
      quantityKg: number;
      location: string;
      status: "active" | "sold_out";
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  onDeleteListing: (listingId: string) => Promise<{ ok: boolean; error?: string }>;
  onPhotoRejected: (farmer: FarmerProfile, reason: string) => Promise<void>;
  onSaveAgroTwin: (report: AgroTwinReport) => Promise<void>;
  onUpdateFarmVisit: (
    visitId: string,
    status: "approved" | "rejected" | "rescheduled",
    rescheduleDate?: string,
    rescheduleNote?: string
  ) => Promise<void>;
  onMarkOrderDelivered: (order: OrderRecord) => Promise<void>;
  onCancelOrder: (order: OrderRecord, reason?: string) => Promise<void>;
  onOpenChat: (listing: ProduceListing) => void;
  onSwitchToBuyer: () => void;
}

const BLANK_IMAGE_WARNING_TEXT =
  "Image is completely blank, pitch black, or unidentifiable. Please take a photo showing your produce and try again.";

const SOFT_LIGHTING_TIP =
  "Tip: Lighting/focus is slightly soft—use a phone rear camera in brighter light for an even higher confidence score.";

export function FarmerMode({
  currentFarmer,
  authUser,
  authUid,
  listings,
  orders,
  messages,
  agroTwins,
  farmVisits,
  feedbackResponses,
  onRegisterFarmer,
  onUpdateFarmerProfile,
  onUpdateFarmerStatus,
  onLogoutFarmer,
  onPhoneLinkRequested,
  onPublishListing,
  onUpdateListing,
  onDeleteListing,
  onPhotoRejected,
  onSaveAgroTwin,
  onUpdateFarmVisit,
  onMarkOrderDelivered,
  onCancelOrder,
  onOpenChat,
  onSwitchToBuyer,
}: FarmerModeProps) {
  const [activeTab, setActiveTab] = useState<FarmerSubTab>("sell");
  const [rescheduleTargetId, setRescheduleTargetId] = useState<string | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [rescheduleNote, setRescheduleNote] = useState("");

  // Real Supabase Authentication & Registration state (Email OTP)
  const [authMode, setAuthMode] = useState<"signin" | "signup" | "forgot">("signup");
  const [regName, setRegName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regConfirmPassword, setRegConfirmPassword] = useState("");
  const [regPhone, setRegPhone] = useState("");
  const [regAadhaar, setRegAadhaar] = useState("");
  const [regLocation, setRegLocation] = useState("");
  const [regError, setRegError] = useState<string | null>(null);
  const [regNotice, setRegNotice] = useState<string | null>(null);
  const [regLoading, setRegLoading] = useState(false);
  const [pendingConfirmEmail, setPendingConfirmEmail] = useState<string | null>(null);
  const [showOtpScreen, setShowOtpScreen] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);

  // Edit Profile Modal State
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [epName, setEpName] = useState("");
  const [epPhone, setEpPhone] = useState("");
  const [epLocation, setEpLocation] = useState("");
  const [epBio, setEpBio] = useState("");
  const [epError, setEpError] = useState<string | null>(null);
  const [epSaving, setEpSaving] = useState(false);

  // Edit Listing Modal State
  const [editingListing, setEditingListing] = useState<ProduceListing | null>(null);
  const [elCropName, setElCropName] = useState("");
  const [elPrice, setElPrice] = useState("");
  const [elQty, setElQty] = useState("");
  const [elLocation, setElLocation] = useState("");
  const [elStatus, setElStatus] = useState<"active" | "sold_out">("active");
  const [elError, setElError] = useState<string | null>(null);
  const [elSaving, setElSaving] = useState(false);

  // Camera & upload state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rearCameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<"environment" | "user">("environment");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cleanImageUrl, setCleanImageUrl] = useState<string | null>(null);
  const [stampedUrl, setStampedUrl] = useState<string | null>(null);

  // Phone capture link modal state
  const [phoneModalOpen, setPhoneModalOpen] = useState(false);
  const [phoneSessionId, setPhoneSessionId] = useState<string | null>(null);
  const [phoneSessionToken, setPhoneSessionToken] = useState<string>("");
  const [phoneCaptureUrl, setPhoneCaptureUrl] = useState<string>("");
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [phoneSyncStatus, setPhoneSyncStatus] = useState<"idle" | "waiting" | "synced">("idle");

  const [cropHint, setCropHint] = useState("");
  const [quantityKg, setQuantityKg] = useState("25");
  const [farmLocation, setFarmLocation] = useState(currentFarmer?.location || "");

  const [isEvaluating, setIsEvaluating] = useState(false);
  const evaluatingRef = useRef(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [evaluation, setEvaluation] = useState<ProduceEvaluationResult | null>(null);

  const [finalCropName, setFinalCropName] = useState("");
  const [finalPriceInr, setFinalPriceInr] = useState<number>(40);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishedBanner, setPublishedBanner] = useState<string | null>(null);

  useEffect(() => {
    if (currentFarmer?.location && !farmLocation) {
      setFarmLocation(currentFarmer.location);
    }
  }, [currentFarmer?.location, farmLocation]);

  // Poll signed phone capture session while waiting
  useEffect(() => {
    if (!phoneSessionId || !phoneSessionToken || phoneSyncStatus !== "waiting") return;
    const timer = window.setInterval(async () => {
      try {
        const resp = await fetch(
          `/api/capture-sessions/${encodeURIComponent(phoneSessionId)}?token=${encodeURIComponent(phoneSessionToken)}`
        );
        const parsed = await safeParseJsonResponse<{ status?: string; imageDataUrl?: string }>(resp);
        if (resp.status === 410 || resp.status === 403 || resp.status === 404) {
          setPhoneSyncStatus("idle");
          setPhoneModalOpen(false);
          setCameraError(parsed.error || "QR capture session expired. Generate a new QR code.");
          window.clearInterval(timer);
          return;
        }
        if (!parsed.ok || !parsed.data) return;
        const data = parsed.data;
        if (data?.status === "captured" && data?.imageDataUrl) {
          const clean = await prepareCleanImageForAI(data.imageDataUrl);
          setCleanImageUrl(clean);
          setStampedUrl(null);
          setPhoneSyncStatus("synced");
          setPhoneModalOpen(false);
          setEvaluation(null);
          setEvalError(null);
          window.clearInterval(timer);
        }
      } catch {
        // Keep polling quietly
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [phoneSessionId, phoneSessionToken, phoneSyncStatus]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
  }, []);

  const startCamera = useCallback(
    async (facing: "environment" | "user") => {
      stopCamera();
      setCameraError(null);
      setEvalError(null);
      setEvaluation(null);
      setPublishedBanner(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError("Live camera unavailable. Use Upload Photo or Capture via Phone.");
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        });
        streamRef.current = stream;
        setCameraFacing(facing);
        setCameraActive(true);
        setCleanImageUrl(null);
        setStampedUrl(null);
        if (currentFarmer) onUpdateFarmerStatus(currentFarmer.farmerId, "Capturing Photo");
        requestAnimationFrame(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            videoRef.current.play().catch(() => {});
          }
        });
      } catch {
        setCameraError("Camera access blocked. Try Upload Photo or Capture via Phone.");
        setCameraActive(false);
      }
    },
    [stopCamera, currentFarmer, onUpdateFarmerStatus]
  );

  useEffect(() => () => stopCamera(), [stopCamera]);

  const handleOpenPhoneCapture = async () => {
    if (!currentFarmer) return;
    setCameraError(null);
    if (!authUser) {
      setCameraError(
        "Please sign in with a verified Supabase farmer account to generate a secure phone-camera QR code."
      );
      return;
    }
    stopCamera();
    onUpdateFarmerStatus(currentFarmer.farmerId, "Capturing Photo");

    const created = await createCaptureSessionApi(currentFarmer.fullName);
    if (!created.ok || !created.sessionId || !created.token) {
      setCameraError(created.error || "Could not create a secure QR capture session. Please try again.");
      return;
    }

    // Never include email, phone, or Aadhaar PII inside the QR code payload.
    const captureUrl = `${window.location.origin}/?mode=mobile-capture&sessionId=${encodeURIComponent(
      created.sessionId
    )}&token=${encodeURIComponent(created.token)}`;

    try {
      const qr = await QRCode.toDataURL(captureUrl, {
        width: 240,
        margin: 2,
        color: { dark: "#17261A", light: "#FFFFFF" },
      });
      setQrDataUrl(qr);
    } catch {
      setQrDataUrl("");
    }

    setPhoneSessionId(created.sessionId);
    setPhoneSessionToken(created.token);
    setPhoneCaptureUrl(captureUrl);
    setPhoneSyncStatus("waiting");
    setPhoneModalOpen(true);
    await onPhoneLinkRequested(currentFarmer, captureUrl);
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegError(null);
    setRegNotice(null);

    const email = regEmail.trim().toLowerCase();
    if (!isValidEmail(email)) return setRegError("Please enter a valid email address.");

    if (authMode === "forgot") {
      setRegLoading(true);
      try {
        await requestPasswordReset(email);
        setRegNotice(`Password reset email sent to ${email}. Check your inbox and Spam folder.`);
      } catch (err: any) {
        setRegError(err?.message || "Could not send password reset email.");
      } finally {
        setRegLoading(false);
      }
      return;
    }

    if (regPassword.length < 6) {
      return setRegError("Please enter your password (min 6 characters).");
    }

    setRegLoading(true);
    try {
      const user = await signInWithEmailPassword(email, regPassword);
      const role = resolveUserRole(user);
      if (role === "buyer") {
        setRegError(
          "This email is registered as a Buyer account, not a Farmer account. Please switch to the Buyer Portal to sign in."
        );
        return;
      }
      const farmer = buildFarmerProfileFromUser(user);
      setRegPassword("");
      await onRegisterFarmer(farmer, true);
      setFarmLocation(farmer.location);
    } catch (err: any) {
      const msg = err?.message || "Unable to sign in. Check your email and password.";
      setRegError(msg);
      if (/not confirmed/i.test(msg)) {
        setPendingConfirmEmail(email);
      }
    } finally {
      setRegLoading(false);
    }
  };

  const handleResendConfirmation = async () => {
    const email = (pendingConfirmEmail || regEmail).trim().toLowerCase();
    if (!isValidEmail(email)) {
      setRegError("Enter your registered email address first.");
      return;
    }
    setResendLoading(true);
    setRegError(null);
    try {
      await resendSignupEmailOtp(email);
      setPendingConfirmEmail(email);
      setShowOtpScreen(true);
      setRegNotice(
        `A 6-digit verification code has been sent to ${email}. Enter it below to verify your account.`
      );
    } catch (err: any) {
      setRegError(err?.message || "Could not send verification OTP.");
    } finally {
      setResendLoading(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegError(null);
    setRegNotice(null);
    setPendingConfirmEmail(null);

    const name = regName.trim();
    const email = regEmail.trim().toLowerCase();
    const phone = normalizeDigits(regPhone);
    const aadhaar = normalizeDigits(regAadhaar);
    const location = regLocation.trim() || "Direct Farm Gate";

    if (name.length < 2) return setRegError("Please enter your full name.");
    if (!isValidEmail(email)) return setRegError("Please enter a valid email address.");
    const strength = validatePasswordStrength(regPassword);
    if (!strength.valid) return setRegError(strength.message || "Please choose a stronger password.");
    if (regPassword !== regConfirmPassword) return setRegError("Password and confirm password do not match.");
    if (!isValidIndianPhone(phone)) return setRegError("Please enter a valid 10-digit Indian mobile number.");
    if (!isValidAadhaar(aadhaar)) return setRegError("Please enter a valid 12-digit Aadhaar number.");

    setRegLoading(true);
    try {
      const aadhaarMasked = maskAadhaar(aadhaar);
      const aadhaarHash = await sha256Hex(aadhaar);
      const result = await signUpWithEmailPassword(email, regPassword, {
        full_name: name,
        role: "farmer",
        phone_number: phone,
        location,
        aadhaar_masked: aadhaarMasked,
        aadhaar_hash: aadhaarHash,
      });

      setRegAadhaar("");
      setRegPassword("");
      setRegConfirmPassword("");

      // Email OTP confirmation required: Supabase returns { user, session: null }
      if (result.needsEmailConfirmation || !result.user || !result.session) {
        setPendingConfirmEmail(email);
        setShowOtpScreen(true);
        setRegNotice(
          `We sent a 6-digit verification code to ${email}. Enter it below to verify your farmer account.`
        );
        return;
      }

      const farmer = buildFarmerProfileFromUser(result.user);
      await onRegisterFarmer(farmer, false);
      setFarmLocation(farmer.location);
    } catch (err: any) {
      const msg = err?.message || "Could not create farmer account.";
      setRegError(msg);
      if (/not confirmed|already exists|verify/i.test(msg)) {
        setPendingConfirmEmail(email);
      }
    } finally {
      setRegLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setRegError(null);
    setRegNotice(null);
    try {
      await signInWithGoogleOAuth("farmer");
    } catch (err: any) {
      setRegError(err?.message || "Google sign-in failed. Ensure Google OAuth is enabled in Supabase Auth.");
    }
  };

  const handleDemoFarmer = async () => {
    setRegLoading(true);
    try {
      await onRegisterFarmer(
        {
          ...DEMO_FARMER_SEED,
          ownerUid: authUser?.id || "demo-preview-only",
          liveStatus: "Online Now",
          lastSeen: new Date().toISOString(),
        },
        true
      );
      setFarmLocation(DEMO_FARMER_SEED.location);
    } finally {
      setRegLoading(false);
    }
  };

  const setCleanPhoto = async (rawDataUrl: string) => {
    const clean = await prepareCleanImageForAI(rawDataUrl);
    setCleanImageUrl(clean);
    setStampedUrl(null);
    setEvaluation(null);
    setEvalError(null);
  };

  const handleCaptureFrame = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (cameraFacing === "user") {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0);
    stopCamera();
    await setCleanPhoto(canvas.toDataURL("image/jpeg", 0.92));
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const check = validateImageFile(file);
    if (!check.valid) {
      setEvalError(check.error || "Invalid image file.");
      e.target.value = "";
      return;
    }
    stopCamera();
    setPublishedBanner(null);
    setEvalError(null);
    setEvaluation(null);
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === "string") {
        await setCleanPhoto(reader.result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleEvaluateProduce = async () => {
    if (!cleanImageUrl || !currentFarmer || evaluatingRef.current) return;
    evaluatingRef.current = true;
    setIsEvaluating(true);
    setEvalError(null);
    setEvaluation(null);
    setPublishedBanner(null);

    try {
      // Compress to max 800px / JPEG 0.75 + safe text-first JSON parsing + fallback model retry
      const result = await evaluateProduceWithAI({
        imageDataUrl: cleanImageUrl,
        cropHint: cropHint.trim(),
        quantityKg: Number(quantityKg) || undefined,
        location: farmLocation.trim() || currentFarmer.location,
      });

      // Apply the HappyFarm Verified watermark stamp AFTER AI finishes analyzing
      if (result.is_clear) {
        const stamped = await stampPhotoWithWatermark(
          cleanImageUrl,
          currentFarmer.fullName,
          currentFarmer.email
        );
        setStampedUrl(stamped);
      }

      setEvaluation(result);

      if (!result.is_clear) {
        await onPhotoRejected(
          currentFarmer,
          result.rejection_reason === "dark"
            ? "Image completely pitch black / blank"
            : result.rejection_reason === "obstructed"
              ? "Lens or subject completely obstructed"
              : result.rejection_reason === "not_produce"
                ? "No recognizable produce in frame"
                : "Image blank or unidentifiable"
        );
      } else if (!result.is_sellable) {
        await onPhotoRejected(
          currentFarmer,
          `Spoilage/edibility safety block: ${result.crop_name || "Produce"} (${result.health_score}% Fresh)`
        );
      } else {
        setFinalCropName(cropHint.trim() || result.crop_name || "Fresh Harvest");
        setFinalPriceInr(result.estimated_price_suggested_inr || result.estimated_price_min_inr || 40);
      }
    } catch (err: unknown) {
      const safeMsg = extractReadableErrorMessage(
        err,
        "Could not complete the AI crop quality check. Please retry in a moment."
      );
      console.error("[HappyFarm AI] Evaluation error:", safeMsg);
      setEvalError(safeMsg);
    } finally {
      evaluatingRef.current = false;
      setIsEvaluating(false);
    }
  };

  const handlePublish = async () => {
    if (!evaluation || !evaluation.is_clear || !evaluation.is_sellable || !cleanImageUrl || !currentFarmer) {
      return;
    }
    setEvalError(null);
    setPublishedBanner(null);

    if (!authUser) {
      setEvalError(
        "Please sign in with a real Supabase farmer account (email/password or Google) before publishing to the live shared marketplace. Demo preview cannot upload products."
      );
      return;
    }

    const cropName = (finalCropName.trim() || evaluation.crop_name || "").trim();
    const qty = Number(quantityKg);
    const price = Math.round(Number(finalPriceInr) || evaluation.estimated_price_suggested_inr || 0);

    if (cropName.length < 2) {
      setEvalError("Please enter a valid crop name before publishing.");
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setEvalError("Please enter a valid quantity greater than 0 kg.");
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      setEvalError("Please enter a valid selling price greater than ₹0/kg.");
      return;
    }

    setIsPublishing(true);
    try {
      const finalPhoto =
        stampedUrl ||
        (await stampPhotoWithWatermark(cleanImageUrl, currentFarmer.fullName, currentFarmer.email));

      // Strict permanent upload to Supabase Storage — NEVER fall back to base64/blob URLs
      const upload = await uploadImageToSupabaseStorage(
        "produce-images",
        authUser.id,
        finalPhoto,
        { requireSupabaseUpload: true }
      );
      if (!upload.storedInSupabase || !upload.url || !/^https?:\/\//i.test(upload.url)) {
        setEvalError(
          upload.error ||
            "Image upload to Supabase Storage failed. Ensure the 'produce-images' bucket exists and you are signed in."
        );
        return;
      }

      const newListing: ProduceListing = {
        listingId: "",
        farmerId: authUser.id,
        ownerUid: authUser.id,
        farmerName: currentFarmer.fullName,
        farmerEmail: currentFarmer.email,
        farmerPhone: currentFarmer.phoneNumber,
        location: farmLocation.trim() || currentFarmer.location,
        cropName,
        category: evaluation.category,
        quantityKg: qty,
        imageUrl: upload.url,
        healthScore: evaluation.health_score,
        grade: evaluation.quality_grade as Exclude<typeof evaluation.quality_grade, "Rejected">,
        edibilityStatus: evaluation.edibility_status as Exclude<typeof evaluation.edibility_status, "Not Safe to Sell">,
        visualSummary: evaluation.inspection_points,
        estimatedPricePerKg: evaluation.estimated_price_suggested_inr,
        estimatedPriceMin: evaluation.estimated_price_min_inr,
        estimatedPriceMax: evaluation.estimated_price_max_inr,
        farmerPricePerKg: price,
        shelfLifeNote: evaluation.shelf_life_note || "Harvested today",
        aadhaarVerified: true,
        status: "active",
        createdAt: new Date().toISOString(),
        isUserUploaded: true,
      };

      const res = await onPublishListing(newListing);
      if (!res.ok) {
        setEvalError(
          res.error || "Could not save listing to Supabase database. No product was published."
        );
        return;
      }

      onUpdateFarmerStatus(currentFarmer.farmerId, "Active Seller");
      setPublishedBanner(
        `${res.listing?.cropName || newListing.cropName} is saved in Supabase and now live across all buyer devices!`
      );
      setCleanImageUrl(null);
      setStampedUrl(null);
      setEvaluation(null);
      setCropHint("");
    } catch (err: any) {
      setEvalError(err?.message || "Unexpected error while publishing harvest.");
    } finally {
      setIsPublishing(false);
    }
  };

  if (!currentFarmer) {
    const supabaseReady = isSupabaseConfigured();

    if (showOtpScreen && pendingConfirmEmail) {
      return (
        <main className="min-h-[calc(100vh-4rem)] bg-gradient-to-b from-[#EBF5EC] via-[#FAF7F0] to-[#FEF3C7]/35">
          <div className="max-w-md mx-auto px-4 sm:px-6 py-12 sm:py-16">
            <div className="bg-white border border-[#1B5E20]/25 rounded-2xl p-6 sm:p-8 shadow-sm">
              <EmailOtpVerification
                email={pendingConfirmEmail}
                role="farmer"
                initialNotice={regNotice || undefined}
                onVerified={async (verifiedUser, session) => {
                  setShowOtpScreen(false);
                  setPendingConfirmEmail(null);
                  setRegError(null);
                  if (session) {
                    const farmer = buildFarmerProfileFromUser(verifiedUser);
                    await onRegisterFarmer(farmer, false);
                    setFarmLocation(farmer.location);
                  } else {
                    setAuthMode("signin");
                    setRegEmail(verifiedUser.email || pendingConfirmEmail);
                    setRegNotice("Email verified successfully! Sign in with your email and password.");
                  }
                }}
                onCancel={() => {
                  setShowOtpScreen(false);
                  setRegError(null);
                }}
              />
            </div>
          </div>
        </main>
      );
    }

    return (
      <main className="min-h-[calc(100vh-4rem)] bg-gradient-to-b from-[#EBF5EC] via-[#FAF7F0] to-[#FEF3C7]/35">
        <div className="max-w-xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
          <div className="bg-white border border-[#1B5E20]/25 rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm">
            <div className="space-y-2">
              <p className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FEF3C7] text-[#B45309] text-xs font-bold tracking-wide">
                Farmer Portal · Deep Forest &amp; Harvest Gold
              </p>
              <h1 className="font-display text-3xl font-semibold text-[#17261A]">
                {authMode === "signin" ? "Sign in to your farmer account" : "Create & verify your farm account"}
              </h1>
              <p className="text-sm text-[#506154] leading-relaxed">
                Verify your farm account with a 6-digit email OTP code (no confirmation link) to
                publish crops to the shared live marketplace. Aadhaar is masked immediately as{" "}
                <span className="font-medium text-[#17261A] tabular-nums">XXXX-XXXX-1234</span>.
              </p>
            </div>

            {!supabaseReady && (
              <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/30 text-xs text-[#991B1B] font-medium">
                Supabase is not configured. Add <code>VITE_SUPABASE_URL</code> and{" "}
                <code>VITE_SUPABASE_ANON_KEY</code> to enable real farmer accounts.
              </div>
            )}

            {/* Auth Mode Switcher */}
            <div className="grid grid-cols-3 p-1 rounded-xl bg-[#F2EFE6] border border-[#E5E0D5]">
              <button
                type="button"
                onClick={() => { setAuthMode("signup"); setRegError(null); setRegNotice(null); }}
                className={`min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  authMode === "signup"
                    ? "bg-[#1B5E20] text-white shadow-xs"
                    : "text-[#506154] hover:text-[#17261A]"
                }`}
              >
                Sign Up
              </button>
              <button
                type="button"
                onClick={() => { setAuthMode("signin"); setRegError(null); setRegNotice(null); }}
                className={`min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  authMode === "signin"
                    ? "bg-[#1B5E20] text-white shadow-xs"
                    : "text-[#506154] hover:text-[#17261A]"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => { setAuthMode("forgot"); setRegError(null); setRegNotice(null); }}
                className={`min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  authMode === "forgot"
                    ? "bg-[#1B5E20] text-white shadow-xs"
                    : "text-[#506154] hover:text-[#17261A]"
                }`}
              >
                Reset Password
              </button>
            </div>

            {authMode === "signin" || authMode === "forgot" ? (
              <form onSubmit={handleSignInSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#506154] mb-1">Email Address</label>
                  <input
                    type="email"
                    required
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="farmer@gmail.com"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#D8D3C6] text-sm focus:outline-none focus:border-[#1B5E20]"
                  />
                </div>

                {authMode === "signin" && (
                  <div>
                    <label className="block text-xs font-medium text-[#506154] mb-1">Password</label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#D8D3C6] text-sm focus:outline-none focus:border-[#1B5E20]"
                    />
                  </div>
                )}

                {regError && (
                  <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/25 text-xs text-[#991B1B] font-medium space-y-2">
                    <p>{regError}</p>
                    {pendingConfirmEmail && (
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            setRegError(null);
                            setShowOtpScreen(true);
                          }}
                          className="inline-flex items-center gap-1.5 font-semibold underline underline-offset-2 text-[#1B5E20] cursor-pointer"
                        >
                          Enter 6-digit OTP
                        </button>
                        <button
                          type="button"
                          disabled={resendLoading}
                          onClick={handleResendConfirmation}
                          className="inline-flex items-center gap-1.5 font-semibold underline underline-offset-2 text-[#1B5E20] cursor-pointer disabled:opacity-60"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${resendLoading ? "animate-spin" : ""}`} />
                          Resend 6-digit OTP
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {regNotice && (
                  <div className="p-3 rounded-xl bg-[#EBF5EC] border border-[#1B5E20]/25 text-xs text-[#1B5E20] font-medium space-y-2">
                    <p>{regNotice}</p>
                    {pendingConfirmEmail && (
                      <button
                        type="button"
                        disabled={resendLoading}
                        onClick={handleResendConfirmation}
                        className="inline-flex items-center gap-1.5 font-semibold underline underline-offset-2 text-[#144A18] cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${resendLoading ? "animate-spin" : ""}`} />
                        Open OTP screen / Resend OTP
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={regLoading || !supabaseReady}
                  className="w-full min-h-[48px] bg-[#1B5E20] hover:bg-[#144A18] disabled:bg-[#C6D1C8] text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {regLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4 text-[#FBBF24]" />}
                  {authMode === "forgot" ? "Send Password Reset Link" : "Sign In to Farmer Portal"}
                </button>
              </form>
            ) : (
              <form onSubmit={handleRegisterSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#506154] mb-1">Full Name</label>
                    <input
                      type="text"
                      required
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      placeholder="e.g., Mahendra Reddy"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#D8D3C6] text-sm focus:outline-none focus:border-[#1B5E20]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#506154] mb-1">Email Address</label>
                    <input
                      type="email"
                      required
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      placeholder="farmer@gmail.com"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#D8D3C6] text-sm focus:outline-none focus:border-[#1B5E20]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#506154] mb-1">Password (8+ chars, A-Z, a-z, 0-9)</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      placeholder="Create a strong password"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#D8D3C6] text-sm focus:outline-none focus:border-[#1B5E20]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#506154] mb-1">Confirm Password</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={regConfirmPassword}
                      onChange={(e) => setRegConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#D8D3C6] text-sm focus:outline-none focus:border-[#1B5E20]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#506154] mb-1">10-Digit Mobile</label>
                    <input
                      type="tel"
                      inputMode="numeric"
                      maxLength={10}
                      required
                      value={regPhone}
                      onChange={(e) => setRegPhone(normalizeDigits(e.target.value).slice(0, 10))}
                      placeholder="9876543210"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#D8D3C6] text-sm tabular-nums focus:outline-none focus:border-[#1B5E20]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#506154] mb-1">12-Digit Aadhaar</label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={12}
                      autoComplete="off"
                      required
                      value={regAadhaar}
                      onChange={(e) => setRegAadhaar(normalizeDigits(e.target.value).slice(0, 12))}
                      placeholder="Masked immediately"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#D8D3C6] text-sm tabular-nums focus:outline-none focus:border-[#1B5E20]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#506154] mb-1">Village / Farm Location</label>
                    <input
                      type="text"
                      required
                      value={regLocation}
                      onChange={(e) => setRegLocation(e.target.value)}
                      placeholder="e.g., Guntur, AP"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#D8D3C6] text-sm focus:outline-none focus:border-[#1B5E20]"
                    />
                  </div>
                </div>

                {regError && (
                  <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/25 text-xs text-[#991B1B] font-medium">
                    {regError}
                  </div>
                )}
                {regNotice && (
                  <div className="p-3 rounded-xl bg-[#EBF5EC] border border-[#1B5E20]/25 text-xs text-[#1B5E20] font-medium space-y-2">
                    <p>{regNotice}</p>
                    {pendingConfirmEmail && (
                      <button
                        type="button"
                        disabled={resendLoading}
                        onClick={handleResendConfirmation}
                        className="inline-flex items-center gap-1.5 font-semibold underline underline-offset-2 text-[#144A18] cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${resendLoading ? "animate-spin" : ""}`} />
                        Open OTP screen / Resend OTP
                      </button>
                    )}
                  </div>
                )}
                {!regNotice && pendingConfirmEmail && (
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setRegError(null);
                        setShowOtpScreen(true);
                      }}
                      className="text-xs font-semibold text-[#1B5E20] underline underline-offset-2 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      Enter 6-digit OTP
                    </button>
                    <button
                      type="button"
                      disabled={resendLoading}
                      onClick={handleResendConfirmation}
                      className="text-xs font-semibold text-[#1B5E20] underline underline-offset-2 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${resendLoading ? "animate-spin" : ""}`} />
                      Resend 6-digit email OTP
                    </button>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={regLoading || !supabaseReady}
                  className="w-full min-h-[48px] bg-[#1B5E20] hover:bg-[#144A18] disabled:bg-[#C6D1C8] text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {regLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4 text-[#FBBF24]" />}
                  Create Account &amp; Send Email OTP
                </button>
              </form>
            )}

            <div className="relative flex items-center py-0.5">
              <div className="flex-1 border-t border-[#E5E0D5]" />
              <span className="px-3 text-xs text-[#506154]">or</span>
              <div className="flex-1 border-t border-[#E5E0D5]" />
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={regLoading || !supabaseReady}
                onClick={handleGoogleSignIn}
                className="w-full min-h-[44px] px-4 rounded-xl bg-white border border-[#D8D3C6] hover:border-[#1B5E20] text-[#17261A] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                Continue with Google (Supabase OAuth)
              </button>

              <button
                type="button"
                disabled={regLoading}
                onClick={handleDemoFarmer}
                className="w-full min-h-[42px] px-4 rounded-xl bg-[#FAF7F0] border border-[#D97706]/30 hover:bg-[#FEF3C7]/60 text-[#92400E] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <UserCheck className="w-4 h-4" />
                Preview Farmer UI (Demo Only — Cannot Publish to Live Marketplace)
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const myListings = listings.filter((l) =>
    authUser ? l.ownerUid === authUser.id || l.farmerId === authUser.id : l.farmerId === currentFarmer.farmerId
  );
  const myListingIds = new Set(myListings.map((l) => l.listingId));
  const myVisits = farmVisits.filter(
    (v) => v.farmerId === currentFarmer.farmerId || v.farmerName === currentFarmer.fullName
  );
  const pendingVisitsCount = myVisits.filter((v) => v.status === "pending").length;
  const myOrders = orders.filter(
    (o) =>
      o.farmerUid === currentFarmer.ownerUid ||
      o.farmerName === currentFarmer.fullName ||
      myListingIds.has(o.listingId)
  );
  const myChatListings = myListings.filter((l) =>
    messages.some((m) => m.listingId === l.listingId)
  );

  const priceMinSlider = evaluation ? Math.max(1, Math.floor(evaluation.estimated_price_min_inr * 0.7)) : 10;
  const priceMaxSlider = evaluation ? Math.max(priceMinSlider + 20, Math.ceil(evaluation.estimated_price_max_inr * 1.3)) : 200;

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-gradient-to-b from-[#EBF5EC] via-[#F7F9F4] to-[#FEF3C7]/35">
    <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Farmer Identity Strip — Forest Green & Harvest Gold */}
      <section className="bg-gradient-to-r from-[#1B5E20] to-[#144A18] text-white border border-[#F59E0B]/40 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#FEF3C7]">
            <ShieldCheck className="w-4 h-4 text-[#FBBF24]" />
            <span>{currentFarmer.verified ? "Email Verified" : "Demo / Pending"}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums" title="Aadhaar format validated and masked locally (not UIDAI-authenticated)">
              Aadhaar Masked {currentFarmer.aadhaarMasked}
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/15 text-emerald-100">
              <span className="w-2 h-2 rounded-full bg-[#4ADE80]" />
              {currentFarmer.liveStatus}
            </span>
          </div>
          <h1 className="font-display text-2xl font-semibold text-white">{currentFarmer.fullName}</h1>
          <div className="flex flex-wrap items-center gap-3 text-xs text-emerald-100/85">
            <span className="inline-flex items-center gap-1"><Mail className="w-3.5 h-3.5 text-[#FBBF24]" />{currentFarmer.email}</span>
            <span className="inline-flex items-center gap-1 tabular-nums"><Phone className="w-3.5 h-3.5 text-[#FBBF24]" />{currentFarmer.phoneNumber}</span>
            <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5 text-[#FBBF24]" />{currentFarmer.location}</span>
          </div>
        </div>
        <div className="self-start sm:self-auto flex flex-wrap gap-2">
          {authUser && (
            <button
              type="button"
              onClick={() => {
                setEpName(currentFarmer.fullName);
                setEpPhone(currentFarmer.phoneNumber);
                setEpLocation(currentFarmer.location);
                setEpBio(currentFarmer.farmBio || "");
                setEpError(null);
                setEditProfileOpen(true);
              }}
              className="px-4 min-h-[40px] rounded-xl border border-[#FBBF24]/50 bg-[#F59E0B]/20 hover:bg-[#F59E0B]/30 text-xs font-semibold text-[#FEF3C7] cursor-pointer"
            >
              Edit Profile
            </button>
          )}
          <button
            type="button"
            onClick={onLogoutFarmer}
            className="px-4 min-h-[40px] rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Switch Farmer
          </button>
        </div>
      </section>

      {!authUser && (
        <div className="bg-[#FEF3C7] border border-[#D97706]/45 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm text-[#78350F]">
            <AlertTriangle className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" />
            <span>
              <strong>Demo Preview Mode:</strong> You are not signed in with a real Supabase
              account. Viewing is enabled, but publishing crops to the shared marketplace requires
              signing in with Email/Password or Google.
            </span>
          </div>
          <button
            type="button"
            onClick={onLogoutFarmer}
            className="px-4 min-h-[38px] rounded-xl bg-[#1B5E20] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sign In to Publish
          </button>
        </div>
      )}

      {/* Farmer Portal 4 Sub-Tabs */}
      <nav
        aria-label="Farmer Portal Sections"
        className="flex items-center gap-2 overflow-x-auto p-1.5 bg-white border border-[#1B5E20]/20 rounded-2xl shadow-xs"
      >
        {(
          [
            { id: "sell", label: "Sell Harvest", sub: "AI Photo Grade & Stamp", Icon: Camera },
            { id: "agrotwin", label: "AgroTwin 3D Farm & Prediction", sub: "Digital Twin", Icon: Box },
            {
              id: "visits",
              label: `Farm Visit Requests${pendingVisitsCount > 0 ? ` (${pendingVisitsCount})` : ""}`,
              sub: `${myVisits.length} total`,
              Icon: CalendarCheck,
            },
            {
              id: "chats",
              label: `Buyer Chats & Orders${myOrders.length > 0 ? ` (${myOrders.length})` : ""}`,
              sub: `${myChatListings.length} chats`,
              Icon: MessageSquare,
            },
          ] as Array<{ id: FarmerSubTab; label: string; sub: string; Icon: typeof Camera }>
        ).map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`px-4 min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                active
                  ? "bg-[#1B5E20] text-white shadow-sm ring-1 ring-[#F59E0B]/60"
                  : "text-[#17261A] hover:bg-[#FEF3C7]/60"
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? "text-[#FBBF24]" : "text-[#1B5E20]"}`} />
              {label}
            </button>
          );
        })}
      </nav>

      {publishedBanner && (
        <div className="bg-[#FEF3C7] border border-[#D97706]/35 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm font-medium text-[#17261A]">
            <CheckCircle2 className="w-5 h-5 text-[#1B5E20] shrink-0" />
            <span>{publishedBanner}</span>
          </div>
          <button
            type="button"
            onClick={onSwitchToBuyer}
            className="px-4 min-h-[40px] bg-[#1B5E20] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            View in Buyer Portal <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {activeTab === "agrotwin" && (
        <AgroTwinPanel
          currentFarmer={currentFarmer}
          authUid={authUid}
          savedReports={agroTwins}
          onSaveReport={onSaveAgroTwin}
        />
      )}

      {activeTab === "visits" && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#17261A]">
                Farm Visit Requests ({myVisits.length})
              </h2>
              <p className="text-xs text-[#506154]">
                Buyers requesting in-person crop inspections, bulk orders, or family farm tours.
              </p>
            </div>
          </div>

          {myVisits.length === 0 ? (
            <div className="bg-white border border-[#1B5E20]/20 rounded-2xl p-10 text-center space-y-2">
              <CalendarCheck className="w-9 h-9 text-[#D97706] mx-auto" />
              <p className="text-sm font-semibold text-[#17261A]">No farm visit requests yet</p>
              <p className="text-xs text-[#506154]">
                When buyers book a visit from the Buyer Portal, approve or reschedule them here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {myVisits.map((v) => {
                const isRescheduling = rescheduleTargetId === v.visitId;
                return (
                  <article
                    key={v.visitId}
                    className="bg-white border border-[#1B5E20]/20 rounded-2xl p-5 space-y-3 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold text-[#D97706]">{v.purpose}</p>
                        <h3 className="font-display text-lg font-semibold text-[#17261A]">
                          {v.buyerName}
                        </h3>
                        <p className="text-xs text-[#506154]">{v.buyerEmail}</p>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold capitalize ${
                          v.status === "approved"
                            ? "bg-[#EBF5EC] text-[#1B5E20]"
                            : v.status === "rescheduled"
                              ? "bg-[#FEF3C7] text-[#B45309]"
                              : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        {v.status}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs bg-[#FEF3C7]/45 border border-[#D97706]/25 rounded-xl p-3">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#17261A] tabular-nums">
                        <CalendarCheck className="w-3.5 h-3.5 text-[#1B5E20]" />
                        {v.rescheduleDate || v.preferredDate}
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#17261A]">
                        <Users className="w-3.5 h-3.5 text-[#D97706]" />
                        {v.visitorsCount} visitor{v.visitorsCount > 1 ? "s" : ""}
                      </span>
                      <span className="col-span-2 inline-flex items-center gap-1.5 text-[#506154]">
                        <Clock className="w-3.5 h-3.5 text-[#1B5E20]" />
                        {v.timeSlot}
                      </span>
                    </div>

                    {v.notes && (
                      <p className="text-xs text-[#2D4432] italic">“{v.notes}”</p>
                    )}
                    {v.rescheduleNote && (
                      <p className="text-xs text-[#B45309] font-medium">
                        Reschedule note: {v.rescheduleNote}
                      </p>
                    )}

                    {isRescheduling ? (
                      <div className="p-3 rounded-xl bg-[#FAF7F0] border border-[#D97706]/30 space-y-2.5">
                        <input
                          type="date"
                          value={rescheduleDate}
                          onChange={(e) => setRescheduleDate(e.target.value)}
                          className="w-full min-h-[38px] px-3 rounded-lg border border-[#D8D3C6] bg-white text-xs"
                        />
                        <input
                          type="text"
                          value={rescheduleNote}
                          onChange={(e) => setRescheduleNote(e.target.value)}
                          placeholder="Note for buyer (e.g., Afternoon suits better)"
                          className="w-full min-h-[38px] px-3 rounded-lg border border-[#D8D3C6] bg-white text-xs"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              await onUpdateFarmVisit(
                                v.visitId,
                                "rescheduled",
                                rescheduleDate || v.preferredDate,
                                rescheduleNote.trim()
                              );
                              setRescheduleTargetId(null);
                              setRescheduleNote("");
                            }}
                            className="flex-1 min-h-[38px] rounded-lg bg-[#D97706] text-white text-xs font-semibold cursor-pointer"
                          >
                            Confirm Reschedule
                          </button>
                          <button
                            type="button"
                            onClick={() => setRescheduleTargetId(null)}
                            className="px-3 min-h-[38px] rounded-lg border border-[#D8D3C6] bg-white text-xs font-medium cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => onUpdateFarmVisit(v.visitId, "approved")}
                          className="min-h-[40px] rounded-xl bg-[#1B5E20] hover:bg-[#144A18] text-white text-xs font-semibold cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRescheduleTargetId(v.visitId);
                            setRescheduleDate(v.preferredDate);
                            setRescheduleNote(v.rescheduleNote || "");
                          }}
                          className="min-h-[40px] rounded-xl bg-[#FEF3C7] border border-[#D97706]/40 hover:bg-[#FDE68A] text-[#92400E] text-xs font-semibold cursor-pointer"
                        >
                          Reschedule
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateFarmVisit(v.visitId, "rejected")}
                          className="min-h-[40px] rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/30 hover:bg-[#FEE2E2] text-[#B91C1C] text-xs font-semibold cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {activeTab === "chats" && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* Buyer Chat Threads */}
          <div className="bg-white border border-[#1B5E20]/20 rounded-2xl p-5 space-y-4 shadow-xs">
            <h2 className="font-display text-xl font-semibold text-[#17261A] flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-[#1B5E20]" />
              Buyer Inquiries ({myChatListings.length})
            </h2>
            {myChatListings.length === 0 ? (
              <p className="py-8 text-center text-xs text-[#506154]">
                No buyer chats on your listings yet.
              </p>
            ) : (
              <div className="divide-y divide-[#EFECE3]">
                {myChatListings.map((l) => {
                  const thread = messages.filter((m) => m.listingId === l.listingId);
                  const last = thread[thread.length - 1];
                  return (
                    <div key={l.listingId} className="py-3.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#17261A] truncate">
                          {l.cropName}
                        </p>
                        {last && (
                          <p className="text-xs text-[#506154] truncate">
                            <strong>{last.senderName}:</strong> {last.text}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenChat(l)}
                        className="px-3.5 min-h-[38px] rounded-xl bg-[#1B5E20] hover:bg-[#144A18] text-white text-xs font-semibold shrink-0 cursor-pointer"
                      >
                        Reply ({thread.length})
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Incoming Orders */}
          <div className="bg-white border border-[#1B5E20]/20 rounded-2xl p-5 space-y-4 shadow-xs">
            <h2 className="font-display text-xl font-semibold text-[#17261A] flex items-center gap-2">
              <ShoppingBag className="w-5 h-5 text-[#D97706]" />
              Received Orders ({myOrders.length})
            </h2>
            {myOrders.length === 0 ? (
              <p className="py-8 text-center text-xs text-[#506154]">
                No confirmed buyer orders yet.
              </p>
            ) : (
              <div className="space-y-3">
                {myOrders.map((o) => {
                  const orderFeedback = feedbackResponses.find((f) => f.orderId === o.orderId);
                  return (
                    <div
                      key={o.orderId}
                      className="p-3.5 rounded-xl bg-[#EBF5EC]/70 border border-[#1B5E20]/20 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#17261A] truncate">
                            {o.quantityKg} kg {o.cropName}
                          </p>
                          <p className="text-xs text-[#506154]">
                            Buyer: {o.buyerName} ·{" "}
                            {o.fulfillment === "pickup" ? "Farm pickup" : "Local delivery"}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-sm font-bold text-[#1B5E20] tabular-nums">
                            {formatInr(o.totalPrice)}
                          </p>
                          <p className="text-[10px] font-semibold uppercase text-[#1B5E20]">
                            {o.status}
                          </p>
                        </div>
                      </div>

                      {o.status !== "delivered" && o.status !== "completed" && o.status !== "cancelled" && (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => onMarkOrderDelivered(o)}
                            className="flex-1 min-h-[38px] rounded-lg bg-[#1B5E20] hover:bg-[#144A18] text-white text-xs font-semibold cursor-pointer"
                          >
                            Mark Delivered
                          </button>
                          <button
                            type="button"
                            onClick={() => onCancelOrder(o, "Cancelled by farmer")}
                            className="px-3 min-h-[38px] rounded-lg border border-[#B91C1C]/35 bg-white text-[#B91C1C] text-xs font-semibold hover:bg-[#FEF2F2] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      {o.status === "delivered" && !orderFeedback && (
                        <p className="text-[11px] text-[#92400E] bg-[#FEF3C7] border border-[#D97706]/25 rounded-lg px-2.5 py-1.5">
                          Delivered · In-app AI voice feedback prompt is now available to the buyer.
                        </p>
                      )}

                      {orderFeedback && (
                        <div className="p-2.5 rounded-lg bg-white border border-[#1B5E20]/20 text-xs space-y-1">
                          <div className="flex justify-between font-semibold text-[#1B5E20]">
                            <span>Customer Feedback ({orderFeedback.source === "voice_call" ? "Voice Call" : "In-App"})</span>
                            <span className="tabular-nums">{orderFeedback.satisfactionScore}/100</span>
                          </div>
                          <p className="text-[#2D4432]">{orderFeedback.aiSummary}</p>
                          {orderFeedback.suggestions && (
                            <p className="text-[#506154] italic">“{orderFeedback.suggestions}”</p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {activeTab === "sell" && (
      <>
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Capture & Upload (Clean AI Check -> Post-Analysis Watermark) */}
        <div className="lg:col-span-6 bg-white border border-[#E5E0D5] rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold text-[#17261A]">
              1. Capture or Upload Produce Photo
            </h2>
            <button
              type="button"
              onClick={handleOpenPhoneCapture}
              className="px-3.5 min-h-[38px] rounded-lg bg-[#EBF5EC] border border-[#1B5E20]/25 text-[#1B5E20] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#DCF0DE] cursor-pointer"
            >
              <Smartphone className="w-3.5 h-3.5" />
              Capture via Phone
            </button>
          </div>

          <div className="relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-[#F2EFE6] border border-[#E5E0D5] flex items-center justify-center">
            {cameraActive ? (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover ${cameraFacing === "user" ? "scale-x-[-1]" : ""}`}
                />
                <div className="absolute inset-x-0 bottom-0 p-4 bg-gradient-to-t from-black/65 to-transparent flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => startCamera(cameraFacing === "environment" ? "user" : "environment")}
                    className="min-h-[46px] min-w-[46px] rounded-full bg-white text-[#17261A] flex items-center justify-center cursor-pointer"
                    aria-label="Switch camera"
                  >
                    <SwitchCamera className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleCaptureFrame}
                    className="px-6 min-h-[46px] rounded-full bg-[#1B5E20] text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" /> Capture
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="px-4 min-h-[46px] rounded-full bg-white text-[#17261A] text-xs font-medium cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </>
            ) : stampedUrl || cleanImageUrl ? (
              <>
                <img
                  src={stampedUrl || cleanImageUrl || ""}
                  alt={stampedUrl ? "Watermarked verified harvest preview" : "Clean original harvest preview"}
                  className="w-full h-full object-cover"
                />
                <div className="absolute top-3 right-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="px-3 min-h-[36px] rounded-lg bg-white/95 text-[#17261A] text-xs font-medium shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-[#1B5E20]" /> Gallery
                  </button>
                  <button
                    type="button"
                    onClick={() => startCamera(cameraFacing)}
                    className="px-3 min-h-[36px] rounded-lg bg-white/95 text-[#17261A] text-xs font-medium shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Retake
                  </button>
                </div>
                {!stampedUrl && (
                  <div className="absolute inset-x-0 bottom-0 px-3 py-2 bg-black/55 text-[11px] text-white/95 text-center">
                    Clean photo ready — HappyFarm watermark stamp is added automatically after AI check
                  </div>
                )}
              </>
            ) : (
              <div className="text-center px-5 py-8 max-w-md">
                <Camera className="w-10 h-10 text-[#1B5E20]/70 mx-auto mb-3" strokeWidth={1.5} />
                <p className="text-sm font-medium text-[#17261A]">
                  Use your rear phone camera or pick any photo from your gallery
                </p>
                <p className="text-xs text-[#506154] mt-1">
                  AI inspects the clean original photo first, then applies your verified email watermark stamp.
                </p>
                <div className="mt-5 flex flex-wrap gap-2 justify-center">
                  <button
                    type="button"
                    onClick={() => startCamera("environment")}
                    className="px-3.5 min-h-[42px] bg-[#1B5E20] hover:bg-[#144A18] text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" /> Live Camera
                  </button>
                  <button
                    type="button"
                    onClick={() => rearCameraInputRef.current?.click()}
                    className="px-3.5 min-h-[42px] bg-[#EBF5EC] border border-[#1B5E20]/25 hover:bg-[#DCF0DE] text-[#1B5E20] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" /> Phone Camera
                  </button>
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="px-3.5 min-h-[42px] bg-white border border-[#D8D3C6] hover:border-[#1B5E20] text-[#17261A] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ImageIcon className="w-4 h-4 text-[#1B5E20]" /> Gallery / Files
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Direct mobile rear camera input */}
          <input
            ref={rearCameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleFileChange}
            className="hidden"
          />
          {/* Unrestricted gallery / files upload input */}
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />

          {cameraError && (
            <div className="p-3 rounded-xl bg-[#FEF7E6] border border-[#B45309]/25 text-xs text-[#92400E] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{cameraError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[#EFECE3]">
            <div>
              <label className="block text-xs font-medium text-[#506154] mb-1">Crop Name</label>
              <input type="text" value={cropHint} onChange={(e) => setCropHint(e.target.value)} placeholder="Auto-detect" className="w-full min-h-[42px] px-3 rounded-lg border border-[#D8D3C6] text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#506154] mb-1">Quantity (kg)</label>
              <input type="number" min={1} value={quantityKg} onChange={(e) => setQuantityKg(e.target.value)} className="w-full min-h-[42px] px-3 rounded-lg border border-[#D8D3C6] text-sm tabular-nums" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#506154] mb-1">Location</label>
              <input type="text" value={farmLocation} onChange={(e) => setFarmLocation(e.target.value)} className="w-full min-h-[42px] px-3 rounded-lg border border-[#D8D3C6] text-sm" />
            </div>
          </div>

          <button
            type="button"
            disabled={!cleanImageUrl || isEvaluating}
            onClick={handleEvaluateProduce}
            className="w-full min-h-[48px] bg-[#1B5E20] hover:bg-[#144A18] disabled:bg-[#C6D1C8] text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {isEvaluating ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            {isEvaluating ? "Analyzing produce & applying stamp…" : "Run AI Quality Check"}
          </button>

          {evalError && (
            <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/30 text-sm text-[#991B1B]">{evalError}</div>
          )}
        </div>

        {/* Right: AI Evaluation Result */}
        <div className="lg:col-span-6 bg-white border border-[#E5E0D5] rounded-2xl p-5 sm:p-6 space-y-5">
          <h2 className="font-display text-xl font-semibold text-[#17261A]">
            2. AI Grading & Pricing
          </h2>

          {!isEvaluating && !evaluation && (
            <div className="py-10 px-5 border border-dashed border-[#D97706]/40 rounded-xl bg-[#FEF3C7]/35 space-y-2.5 text-sm text-[#506154]">
              <p className="font-semibold text-[#17261A]">All-Crop Gemini Vision Inspection</p>
              <p>
                <strong className="text-[#1B5E20]">Supports Any Crop:</strong> Cash crops like{" "}
                <strong>Cotton (Kapas)</strong>, grains, pulses, fruits, vegetables, leafy greens &amp;
                spices.
              </p>
              <p>
                <strong className="text-[#1B5E20]">Fast &amp; Safe Upload:</strong> Photos are
                compressed to 800px / 0.75 JPEG (~100KB) before checking fiber/crop cleanliness,
                moisture/mold absence, Grade A/B/C, and fair ₹/kg mandi price.
              </p>
            </div>
          )}

          {isEvaluating && (
            <div className="py-12 text-center space-y-3">
              <Loader2 className="w-8 h-8 text-[#1B5E20] animate-spin mx-auto" />
              <p className="text-sm font-medium text-[#17261A]">Checking crop freshness and fair INR value…</p>
            </div>
          )}

          {evaluation && !evaluation.is_clear && (
            <div className="rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/40 p-5 space-y-4" role="alert">
              <div className="flex items-start gap-3">
                <CameraOff className="w-6 h-6 text-[#B91C1C] shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-semibold text-[#B91C1C]">Unidentifiable Image · Please Retake</p>
                  <p className="text-sm font-medium text-[#7F1D1D] mt-1 leading-relaxed">{BLANK_IMAGE_WARNING_TEXT}</p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => { setCleanImageUrl(null); setStampedUrl(null); setEvaluation(null); rearCameraInputRef.current?.click(); }}
                  className="w-full min-h-[44px] bg-[#B91C1C] text-white text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Camera className="w-4 h-4" /> Retake with Phone Camera
                </button>
                <button
                  type="button"
                  onClick={() => { setCleanImageUrl(null); setStampedUrl(null); setEvaluation(null); galleryInputRef.current?.click(); }}
                  className="w-full min-h-[44px] bg-white border border-[#B91C1C]/35 text-[#7F1D1D] text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4" /> Choose from Gallery
                </button>
              </div>
            </div>
          )}

          {evaluation && evaluation.is_clear && !evaluation.is_sellable && (
            <div className="rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/40 p-5 space-y-3" role="alert">
              <div className="flex items-start gap-3">
                <ShieldAlert className="w-6 h-6 text-[#B91C1C] shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-semibold text-[#B91C1C]">Blocked · {evaluation.edibility_status}</p>
                  <h3 className="font-display text-lg font-semibold text-[#7F1D1D]">{evaluation.crop_name} ({evaluation.health_score}%)</h3>
                </div>
              </div>
              {evaluation.needs_better_lighting_or_focus && (
                <div className="p-3 rounded-lg bg-[#FEF7E6] border border-[#B45309]/30 text-xs text-[#92400E] flex items-start gap-2">
                  <Lightbulb className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{SOFT_LIGHTING_TIP}</span>
                </div>
              )}
              <ul className="text-sm text-[#7F1D1D] space-y-1">{evaluation.inspection_points.map((pt, i) => <li key={i}>• {pt}</li>)}</ul>
            </div>
          )}

          {evaluation && evaluation.is_clear && evaluation.is_sellable && (
            <div className="space-y-5">
              {evaluation.needs_better_lighting_or_focus && (
                <div className="p-3.5 rounded-xl bg-[#FEF7E6] border border-[#B45309]/35 text-xs sm:text-sm text-[#92400E] font-medium flex items-start gap-2.5">
                  <Lightbulb className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309]" />
                  <span>{SOFT_LIGHTING_TIP}</span>
                </div>
              )}

              <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#EFECE3]">
                <div>
                  <p className="text-xs font-medium text-[#1B5E20]">Verified & Watermarked · {evaluation.category}</p>
                  <h3 className="font-display text-2xl font-semibold text-[#17261A]">{evaluation.crop_name}</h3>
                  <p className="text-xs text-[#506154]">{evaluation.shelf_life_note}</p>
                </div>
                <div className="text-right">
                  <p className="text-3xl font-semibold text-[#1B5E20] tabular-nums">{evaluation.health_score}%</p>
                  <p className="text-xs text-[#506154]">Freshness</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-[#EBF5EC] border border-[#1B5E20]/20 text-[#1B5E20]">
                  <p className="text-[11px]">Grade</p>
                  <p className="text-xs font-semibold mt-0.5">{evaluation.quality_grade}</p>
                </div>
                <div className="p-3 rounded-xl bg-[#EBF5EC] border border-[#1B5E20]/20 text-[#1B5E20]">
                  <p className="text-[11px]">Edibility / Status</p>
                  <p className="text-xs font-semibold mt-0.5">{evaluation.edibility_status}</p>
                </div>
              </div>

              {(evaluation.freshness_assessment || evaluation.cleanliness || evaluation.visible_defects) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  {evaluation.freshness_assessment && (
                    <div className="p-3 rounded-xl bg-[#F7F9F4] border border-[#E5E0D5]">
                      <p className="font-semibold text-[#1B5E20] mb-0.5">Freshness Assessment</p>
                      <p className="text-[#2D4432]">{evaluation.freshness_assessment}</p>
                    </div>
                  )}
                  {evaluation.cleanliness && (
                    <div className="p-3 rounded-xl bg-[#F7F9F4] border border-[#E5E0D5]">
                      <p className="font-semibold text-[#1B5E20] mb-0.5">Cleanliness</p>
                      <p className="text-[#2D4432]">{evaluation.cleanliness}</p>
                    </div>
                  )}
                  {evaluation.visible_defects && evaluation.visible_defects.length > 0 && (
                    <div className="sm:col-span-2 p-3 rounded-xl bg-[#FEF3C7]/45 border border-[#D97706]/25">
                      <p className="font-semibold text-[#92400E] mb-0.5">Visible Defects</p>
                      <p className="text-[#451A03]">{evaluation.visible_defects.join(" · ")}</p>
                    </div>
                  )}
                </div>
              )}

              {evaluation.detailed_inspection_report && (
                <div className="p-3.5 rounded-xl bg-[#EBF5EC]/60 border border-[#1B5E20]/20 text-xs text-[#17261A] space-y-1">
                  <p className="font-bold text-[#1B5E20] flex items-center justify-between">
                    <span>Detailed Inspection Report</span>
                    {evaluation.model_used && (
                      <span className="text-[10px] font-medium text-[#506154]">{evaluation.model_used}</span>
                    )}
                  </p>
                  <p className="leading-relaxed text-[#2D4432]">{evaluation.detailed_inspection_report}</p>
                </div>
              )}

              <ul className="space-y-1.5 text-sm text-[#2D4432]">
                {evaluation.inspection_points.map((pt, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[#1B5E20] shrink-0 mt-0.5" />
                    <span>{pt}</span>
                  </li>
                ))}
              </ul>

              <div className="p-4 rounded-xl bg-[#FAF7F0] border border-[#E5E0D5] space-y-3">
                <div className="flex justify-between text-xs">
                  <span className="text-[#506154]">AI estimated market price (estimate only)</span>
                  <span className="font-semibold tabular-nums">₹{evaluation.estimated_price_min_inr}–₹{evaluation.estimated_price_max_inr}/kg</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <input type="text" value={finalCropName} onChange={(e) => setFinalCropName(e.target.value)} className="min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] bg-white text-sm" />
                  <input type="number" min={1} value={finalPriceInr} onChange={(e) => setFinalPriceInr(Math.max(1, Number(e.target.value) || 0))} className="min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] bg-white text-sm font-semibold tabular-nums" />
                </div>
                <input type="range" min={priceMinSlider} max={priceMaxSlider} value={finalPriceInr} onChange={(e) => setFinalPriceInr(Number(e.target.value))} className="w-full accent-[#1B5E20]" />
              </div>

              {evalError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/35 text-xs sm:text-sm text-[#991B1B] font-medium"
                >
                  {evalError}
                </div>
              )}

              <button
                type="button"
                disabled={isPublishing || !authUser}
                onClick={handlePublish}
                className="w-full min-h-[48px] bg-[#1B5E20] hover:bg-[#144A18] disabled:bg-[#C6D1C8] disabled:cursor-not-allowed text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {isPublishing ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {authUser ? "Publish Verified Harvest" : "Sign In Required to Publish"}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Active Listings */}
      <section className="pt-4 border-t border-[#E5E0D5] space-y-4">
        <h2 className="font-display text-2xl font-semibold text-[#17261A]">Your active listings ({myListings.length})</h2>
        {myListings.length === 0 ? (
          <div className="bg-white border border-dashed border-[#1B5E20]/30 rounded-2xl p-8 text-center text-xs sm:text-sm text-[#506154]">
            {authUser
              ? "You haven't published any live products to Supabase yet. Capture a photo above, run AI grading, and click Publish Verified Harvest."
              : "Sign in with a verified Supabase farmer account to view and manage your live marketplace listings."}
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {myListings.map((item) => (
            <div key={item.listingId} className="bg-white border border-[#E5E0D5] rounded-2xl overflow-hidden flex flex-col">
              <div className="aspect-[4/3] bg-[#EFECE3]">
                <ProduceImage src={item.imageUrl} alt={item.cropName} className="w-full h-full object-cover" />
              </div>
              <div className="p-4 flex-1 flex flex-col justify-between gap-2">
                <div>
                  <p className="text-xs text-[#1B5E20] font-medium tabular-nums">{item.healthScore}% Fresh · {item.edibilityStatus}</p>
                  <h3 className="font-display text-lg font-semibold">{item.cropName}</h3>
                </div>
                <div className="flex justify-between items-center pt-2 border-t border-[#EFECE3] gap-2">
                  <span className="font-semibold tabular-nums">
                    ₹{item.farmerPricePerKg}/kg · {item.quantityKg} kg
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingListing(item);
                        setElCropName(item.cropName);
                        setElPrice(String(item.farmerPricePerKg));
                        setElQty(String(item.quantityKg));
                        setElLocation(item.location);
                        setElStatus(item.status === "sold_out" ? "sold_out" : "active");
                        setElError(null);
                      }}
                      className="text-xs text-[#1B5E20] font-semibold hover:underline cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteListing(item.listingId)}
                      className="text-xs text-[#B91C1C] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
        )}
      </section>
      </>
      )}

      {/* Phone Camera QR Link Modal */}
      {phoneModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]" role="dialog" aria-modal="true">
          <div className="fixed inset-0" onClick={() => setPhoneModalOpen(false)} />
          <div className="relative w-full max-w-sm bg-white border border-[#E5E0D5] rounded-2xl p-6 space-y-4 text-center shadow-xl">
            <button type="button" onClick={() => setPhoneModalOpen(false)} className="absolute top-3 right-3 p-2 text-[#506154] cursor-pointer">
              <X className="w-5 h-5" />
            </button>
            <Smartphone className="w-8 h-8 text-[#1B5E20] mx-auto" />
            <div>
              <h3 className="font-display text-xl font-semibold text-[#17261A]">Capture via Phone</h3>
              <p className="text-xs text-[#506154] mt-1">
                Scan this signed, single-use QR code with your phone camera (expires in 15 minutes). No personal email or Aadhaar data is stored in the QR.
              </p>
            </div>
            {qrDataUrl && <img src={qrDataUrl} alt="Phone camera capture QR code" className="w-48 h-48 mx-auto rounded-xl border border-[#E5E0D5]" />}
            <div className="text-xs text-[#1B5E20] font-medium flex items-center justify-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Waiting for photo sync from phone…
            </div>
            <a
              href={phoneCaptureUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[42px] px-3 rounded-xl border border-[#D8D3C6] text-xs font-semibold text-[#17261A] inline-flex items-center justify-center gap-1.5 hover:border-[#1B5E20]"
            >
              Open Mobile Link in New Tab <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      )}

      {/* Edit Farmer Profile Modal */}
      {editProfileOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="Edit Farmer Profile">
          <div className="fixed inset-0" onClick={() => setEditProfileOpen(false)} />
          <div className="relative w-full max-w-md bg-white border border-[#1B5E20]/25 rounded-2xl p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-xl font-semibold text-[#17261A]">Edit Farmer Profile</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setEpError(null);
                if (epName.trim().length < 2) return setEpError("Please enter your full name.");
                if (!isValidIndianPhone(epPhone)) return setEpError("Enter a valid 10-digit Indian mobile number.");
                setEpSaving(true);
                try {
                  const res = await onUpdateFarmerProfile({
                    fullName: epName.trim(),
                    phoneNumber: normalizeDigits(epPhone),
                    location: epLocation.trim() || "India",
                    farmBio: epBio.trim(),
                  });
                  if (!res.ok) setEpError(res.error || "Could not update profile.");
                  else setEditProfileOpen(false);
                } finally {
                  setEpSaving(false);
                }
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="block font-medium text-[#506154] mb-1">Full Name</label>
                <input type="text" required value={epName} onChange={(e) => setEpName(e.target.value)} className="w-full min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] text-sm" />
              </div>
              <div>
                <label className="block font-medium text-[#506154] mb-1">10-Digit Mobile</label>
                <input type="tel" maxLength={10} required value={epPhone} onChange={(e) => setEpPhone(normalizeDigits(e.target.value).slice(0, 10))} className="w-full min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] text-sm tabular-nums" />
              </div>
              <div>
                <label className="block font-medium text-[#506154] mb-1">Farm Location</label>
                <input type="text" required value={epLocation} onChange={(e) => setEpLocation(e.target.value)} className="w-full min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] text-sm" />
              </div>
              <div>
                <label className="block font-medium text-[#506154] mb-1">Farm Bio (optional)</label>
                <textarea rows={2} value={epBio} onChange={(e) => setEpBio(e.target.value)} className="w-full p-2.5 rounded-lg border border-[#D8D3C6] text-sm" />
              </div>
              {epError && <p className="text-[#991B1B] bg-[#FEF2F2] border border-[#B91C1C]/25 rounded-lg p-2.5">{epError}</p>}
              <div className="flex gap-2 pt-1">
                <button type="submit" disabled={epSaving} className="flex-1 min-h-[42px] rounded-xl bg-[#1B5E20] text-white font-semibold cursor-pointer disabled:opacity-60">
                  {epSaving ? "Saving…" : "Save Profile"}
                </button>
                <button type="button" onClick={() => setEditProfileOpen(false)} className="px-4 min-h-[42px] rounded-xl border border-[#D8D3C6] cursor-pointer">
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Product Listing Modal */}
      {editingListing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="Edit Product Listing">
          <div className="fixed inset-0" onClick={() => setEditingListing(null)} />
          <div className="relative w-full max-w-md bg-white border border-[#1B5E20]/25 rounded-2xl p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-xl font-semibold text-[#17261A]">Edit Listing</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setElError(null);
                const priceNum = Number(elPrice);
                const qtyNum = Number(elQty);
                if (elCropName.trim().length < 2) return setElError("Crop name is required.");
                if (!Number.isFinite(priceNum) || priceNum <= 0) return setElError("Price must be greater than ₹0.");
                if (!Number.isFinite(qtyNum) || qtyNum < 0) return setElError("Quantity cannot be negative.");
                setElSaving(true);
                try {
                  const res = await onUpdateListing(editingListing.listingId, {
                    cropName: elCropName.trim(),
                    pricePerKg: priceNum,
                    quantityKg: qtyNum,
                    location: elLocation.trim() || editingListing.location,
                    status: elStatus,
                  });
                  if (!res.ok) setElError(res.error || "Could not update listing.");
                  else setEditingListing(null);
                } finally {
                  setElSaving(false);
                }
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="block font-medium text-[#506154] mb-1">Crop Name</label>
                <input type="text" required value={elCropName} onChange={(e) => setElCropName(e.target.value)} className="w-full min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] text-sm" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#506154] mb-1">Price (₹/kg)</label>
                  <input type="number" min={1} step="any" required value={elPrice} onChange={(e) => setElPrice(e.target.value)} className="w-full min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] text-sm tabular-nums" />
                </div>
                <div>
                  <label className="block font-medium text-[#506154] mb-1">Quantity (kg)</label>
                  <input type="number" min={0} step="any" required value={elQty} onChange={(e) => setElQty(e.target.value)} className="w-full min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] text-sm tabular-nums" />
                </div>
              </div>
              <div>
                <label className="block font-medium text-[#506154] mb-1">Location</label>
                <input type="text" required value={elLocation} onChange={(e) => setElLocation(e.target.value)} className="w-full min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] text-sm" />
              </div>
              <div>
                <label className="block font-medium text-[#506154] mb-1">Status</label>
                <select value={elStatus} onChange={(e) => setElStatus(e.target.value === "sold_out" ? "sold_out" : "active")} className="w-full min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] bg-white text-sm">
                  <option value="active">Active</option>
                  <option value="sold_out">Sold Out</option>
                </select>
              </div>
              {elError && <p className="text-[#991B1B] bg-[#FEF2F2] border border-[#B91C1C]/25 rounded-lg p-2.5">{elError}</p>}
              <div className="flex gap-2 pt-1">
                <button type="submit" disabled={elSaving} className="flex-1 min-h-[42px] rounded-xl bg-[#1B5E20] text-white font-semibold cursor-pointer disabled:opacity-60">
                  {elSaving ? "Saving…" : "Save Changes"}
                </button>
                <button type="button" onClick={() => setEditingListing(null)} className="px-4 min-h-[42px] rounded-xl border border-[#D8D3C6] cursor-pointer">
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
    </div>
  );
}
