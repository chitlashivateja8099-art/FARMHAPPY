import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Image as ImageIcon,
  Leaf,
  Loader2,
  SwitchCamera,
  Upload,
} from "lucide-react";
import {
  prepareCleanImageForAI,
  safeParseJsonResponse,
  validateImageFile,
} from "../utils/security";

interface MobileCaptureViewProps {
  sessionId: string;
  token: string;
}

export function MobileCaptureView({ sessionId, token }: MobileCaptureViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rearCameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [farmerName, setFarmerName] = useState("Farmer");
  const [sessionState, setSessionState] = useState<"checking" | "valid" | "invalid">("checking");
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<"environment" | "user">("environment");
  const [cleanPhotoUrl, setCleanPhotoUrl] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setSessionState("invalid");
      setSessionError(
        "This QR link is missing its security verification token. Please scan a fresh QR code from your HappyFarm desktop screen."
      );
      return;
    }

    let active = true;
    fetch(
      `/api/capture-sessions/${encodeURIComponent(sessionId)}?token=${encodeURIComponent(token)}`
    )
      .then((r) =>
        safeParseJsonResponse<{ farmerName?: string; status?: string; error?: string }>(r)
      )
      .then((parsed) => {
        if (!active) return;
        if (!parsed.ok || !parsed.data) {
          setSessionState("invalid");
          setSessionError(
            parsed.error || "This QR code is invalid, modified, or expired. Generate a new QR code."
          );
          return;
        }
        if (parsed.data.status === "captured") {
          setSent(true);
        }
        if (parsed.data.farmerName) setFarmerName(parsed.data.farmerName);
        setSessionState("valid");
      })
      .catch(() => {
        if (!active) return;
        setSessionState("invalid");
        setSessionError("Could not validate this QR code. Please check your connection and try again.");
      });

    return () => {
      active = false;
    };
  }, [sessionId, token]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  const startCamera = useCallback(
    async (facing: "environment" | "user") => {
      stopCamera();
      setError(null);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        });
        streamRef.current = stream;
        setCameraFacing(facing);
        setCameraActive(true);
        requestAnimationFrame(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            videoRef.current.play().catch(() => {});
          }
        });
      } catch {
        setError("Camera unavailable or permission denied. Use Phone Camera or Gallery below.");
      }
    },
    [stopCamera]
  );

  useEffect(() => () => stopCamera(), [stopCamera]);

  const processRawPhoto = async (rawDataUrl: string) => {
    const clean = await prepareCleanImageForAI(rawDataUrl);
    setCleanPhotoUrl(clean);
    setSent(false);
  };

  const handleCapture = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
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
    await processRawPhoto(canvas.toDataURL("image/jpeg", 0.9));
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const validation = validateImageFile(file);
    if (!validation.valid) {
      setError(validation.error || "Invalid image file.");
      e.target.value = "";
      return;
    }
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") processRawPhoto(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleSendToDesktop = async () => {
    if (!cleanPhotoUrl || !token) return;
    setSending(true);
    setError(null);
    try {
      const resp = await fetch(`/api/capture-sessions/${encodeURIComponent(sessionId)}/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, imageDataUrl: cleanPhotoUrl }),
      });
      const parsed = await safeParseJsonResponse<{ ok?: boolean; error?: string }>(resp);
      if (!parsed.ok) {
        throw new Error(parsed.error || "Failed to sync photo to desktop.");
      }
      setSent(true);
    } catch (err: any) {
      setError(err?.message || "Sync failed. Please retry.");
    } finally {
      setSending(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#FAF7F0] text-[#17261A] p-4 flex flex-col items-center justify-center">
      <div className="w-full max-w-md bg-white border border-[#E5E0D5] rounded-2xl p-5 space-y-5 shadow-sm">
        <div className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-lg bg-[#1B5E20] text-white flex items-center justify-center">
            <Leaf className="w-5 h-5" />
          </span>
          <div>
            <h1 className="font-display text-lg font-semibold leading-tight">
              HappyFarm Phone Camera
            </h1>
            <p className="text-xs text-[#506154]">
              {sessionState === "valid" ? `Verified capture session for ${farmerName}` : "QR Session Verification"}
            </p>
          </div>
        </div>

        {sessionState === "checking" && (
          <div className="py-10 text-center space-y-3">
            <Loader2 className="w-8 h-8 text-[#1B5E20] animate-spin mx-auto" />
            <p className="text-xs text-[#506154]">Validating QR code signature &amp; expiry…</p>
          </div>
        )}

        {sessionState === "invalid" && (
          <div
            role="alert"
            className="p-4 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/30 space-y-2 text-center"
          >
            <AlertCircle className="w-8 h-8 text-[#B91C1C] mx-auto" />
            <p className="text-sm font-semibold text-[#7F1D1D]">Invalid or Expired QR Code</p>
            <p className="text-xs text-[#991B1B] leading-relaxed">{sessionError}</p>
          </div>
        )}

        {sessionState === "valid" && (
          <>
            <div className="relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-[#EFECE3] border border-[#E5E0D5] flex items-center justify-center">
              {cameraActive ? (
                <>
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`w-full h-full object-cover ${cameraFacing === "user" ? "scale-x-[-1]" : ""}`}
                  />
                  <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/65 to-transparent flex items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        startCamera(cameraFacing === "environment" ? "user" : "environment")
                      }
                      className="min-h-[44px] min-w-[44px] rounded-full bg-white text-[#17261A] flex items-center justify-center cursor-pointer"
                    >
                      <SwitchCamera className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleCapture}
                      className="px-5 min-h-[44px] rounded-full bg-[#1B5E20] text-white text-sm font-semibold cursor-pointer"
                    >
                      Capture
                    </button>
                  </div>
                </>
              ) : cleanPhotoUrl ? (
                <img src={cleanPhotoUrl} alt="Captured harvest" className="w-full h-full object-cover" />
              ) : (
                <div className="text-center p-6 space-y-3">
                  <Camera className="w-10 h-10 text-[#1B5E20]/70 mx-auto" />
                  <p className="text-xs text-[#506154]">
                    Take a photo with your rear camera or pick a JPG/PNG/WebP photo from your gallery.
                    Your HappyFarm watermark stamp is applied automatically after the AI check.
                  </p>
                </div>
              )}
            </div>

            <input
              ref={rearCameraInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              capture="environment"
              onChange={handleFile}
              className="hidden"
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={handleFile}
              className="hidden"
            />

            {!sent ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => startCamera(cameraFacing)}
                    className="min-h-[44px] px-3 rounded-xl bg-[#1B5E20] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-4 h-4 shrink-0" />
                    Live Camera
                  </button>
                  <button
                    type="button"
                    onClick={() => rearCameraInputRef.current?.click()}
                    className="min-h-[44px] px-3 rounded-xl bg-[#EBF5EC] border border-[#1B5E20]/25 text-[#1B5E20] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-4 h-4 shrink-0" />
                    Phone Camera
                  </button>
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="min-h-[44px] px-3 rounded-xl border border-[#D8D3C6] text-[#17261A] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ImageIcon className="w-4 h-4 text-[#1B5E20] shrink-0" />
                    Gallery / Files
                  </button>
                </div>
                {cleanPhotoUrl && (
                  <button
                    type="button"
                    disabled={sending}
                    onClick={handleSendToDesktop}
                    className="w-full min-h-[48px] rounded-xl bg-[#17261A] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                    Send Photo to Desktop
                  </button>
                )}
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-[#EBF5EC] border border-[#1B5E20]/25 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-[#1B5E20] mx-auto" />
                <p className="text-sm font-semibold text-[#1B5E20]">Synced to your desktop screen!</p>
                <p className="text-xs text-[#2D4432]">
                  Return to your computer to run the AI check and apply your verified watermark stamp.
                </p>
              </div>
            )}

            {error && (
              <p className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/25 rounded-lg p-3">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </main>
  );
}
