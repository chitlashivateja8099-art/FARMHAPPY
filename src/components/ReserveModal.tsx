import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Minus,
  Plus,
  QrCode,
  ShieldCheck,
  Smartphone,
  X,
} from "lucide-react";
import type { BuyerProfile, OrderRecord, PreferredLanguage, ProduceListing } from "../types";
import {
  buildUpiPaymentUrl,
  formatInr,
  isValidEmail,
  isValidIndianPhone,
  makeSafeId,
  normalizeUpiAddress,
} from "../utils/security";
import { ProduceImage } from "./ProduceImage";

interface ReserveModalProps {
  listing: ProduceListing | null;
  currentBuyer: BuyerProfile | null;
  onClose: () => void;
  onConfirmOrder: (order: {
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
    idempotencyKey?: string;
  }) => Promise<OrderRecord>;
}

type CheckoutStep = "review" | "pay" | "confirmed";

export function ReserveModal({
  listing,
  currentBuyer,
  onClose,
  onConfirmOrder,
}: ReserveModalProps) {
  const [step, setStep] = useState<CheckoutStep>("review");
  const [qty, setQty] = useState(2);
  const [fulfillment, setFulfillment] = useState<"pickup" | "delivery">("pickup");
  const [buyerName, setBuyerName] = useState(currentBuyer?.fullName || "");
  const [buyerEmail, setBuyerEmail] = useState(currentBuyer?.email || "");
  const [buyerPhone, setBuyerPhone] = useState(currentBuyer?.phoneNumber || "");
  const [feedbackCallOptIn, setFeedbackCallOptIn] = useState(true);
  const [preferredLanguage, setPreferredLanguage] = useState<PreferredLanguage>("en-IN");
  const [note, setNote] = useState("");
  const [paymentUtr, setPaymentUtr] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [qrUrl, setQrUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [confirmed, setConfirmed] = useState<OrderRecord | null>(null);

  useEffect(() => {
    if (listing) {
      setStep("review");
      setQty(Math.min(2, Math.max(1, listing.quantityKg)));
      setFulfillment("pickup");
      setBuyerName(currentBuyer?.fullName || "");
      setBuyerEmail(currentBuyer?.email || "");
      setBuyerPhone(currentBuyer?.phoneNumber || "");
      setFeedbackCallOptIn(currentBuyer?.feedbackCallOptIn !== false);
      setPreferredLanguage(currentBuyer?.preferredLanguage || "en-IN");
      setNote("");
      setPaymentUtr("");
      setIdempotencyKey(makeSafeId("idem"));
      setFormError(null);
      setConfirmed(null);
    }
  }, [listing, currentBuyer]);

  const deliveryFee = fulfillment === "delivery" ? 30 : 0;
  const subtotal = listing ? qty * listing.farmerPricePerKg : 0;
  const totalPayable = subtotal + deliveryFee;

  const merchantUpi = useMemo(
    () => (listing ? normalizeUpiAddress(listing.farmerPhone) : ""),
    [listing]
  );

  const upiPayLink = useMemo(
    () =>
      listing && merchantUpi
        ? buildUpiPaymentUrl(
            merchantUpi,
            listing.farmerName || "HappyFarm",
            totalPayable,
            `HappyFarm ${listing.cropName} (${qty}kg)`
          )
        : "",
    [merchantUpi, listing, totalPayable, qty]
  );

  useEffect(() => {
    if (step !== "pay" || !upiPayLink) {
      setQrUrl("");
      return;
    }
    let active = true;
    QRCode.toDataURL(upiPayLink, {
      width: 200,
      margin: 1,
      color: { dark: "#17261A", light: "#FFFFFF" },
    })
      .then((url) => {
        if (active) setQrUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [step, upiPayLink]);

  if (!listing) return null;

  const handleProceed = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!buyerName.trim() || buyerName.trim().length < 2) {
      setFormError("Please enter your full name.");
      return;
    }
    if (!isValidEmail(buyerEmail)) {
      setFormError("Please enter a valid email address.");
      return;
    }
    if (buyerPhone.trim() && !isValidIndianPhone(buyerPhone)) {
      setFormError("Please enter a valid 10-digit Indian mobile number.");
      return;
    }
    if (qty < 1 || qty > listing.quantityKg) {
      setFormError(`Quantity must be between 1 and ${listing.quantityKg} kg.`);
      return;
    }
    setStep("pay");
  };

  const handleCompletePayment = async () => {
    if (submitting) return;
    setFormError(null);
    setSubmitting(true);
    try {
      const record = await onConfirmOrder({
        listing,
        quantityKg: qty,
        totalPrice: totalPayable,
        paymentUtr: paymentUtr.trim(),
        fulfillment,
        buyerName: buyerName.trim(),
        buyerEmail: buyerEmail.trim(),
        buyerPhone: buyerPhone.trim(),
        feedbackCallOptIn,
        preferredLanguage,
        note: note.trim(),
        idempotencyKey,
      });
      setConfirmed(record);
      setStep("confirmed");
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Could not place order. Please sign in and retry."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Checkout for ${listing.cropName}`}
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative w-full max-w-md bg-white border border-[#E5E0D5] rounded-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-[#E5E0D5] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {step === "pay" && (
              <button
                type="button"
                onClick={() => setStep("review")}
                className="p-1.5 rounded-lg text-[#506154] hover:bg-[#FAF7F0] cursor-pointer"
                aria-label="Back to order details"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h2 className="font-display text-lg font-semibold text-[#17261A]">
              {step === "confirmed"
                ? "Order Confirmed"
                : step === "pay"
                  ? "Complete Payment"
                  : "Buy / Reserve Produce"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-[#506154] hover:bg-[#FAF7F0] cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {step === "confirmed" && confirmed ? (
            <div className="space-y-5 text-center py-2">
              <CheckCircle2 className="w-12 h-12 text-[#1B5E20] mx-auto" />
              <div>
                <p className="text-xs font-medium text-[#1B5E20] tabular-nums">
                  Order #{confirmed.orderId.slice(-6).toUpperCase()} ·{" "}
                  {confirmed.paymentStatus === "paid"
                    ? "Paid"
                    : "Pending Payment Verification"}
                </p>
                <h3 className="font-display text-2xl font-semibold text-[#17261A] mt-1">
                  {confirmed.quantityKg} kg {confirmed.cropName}
                </h3>
                <p className="text-sm text-[#506154] mt-1 tabular-nums">
                  {confirmed.farmerName} · {confirmed.farmerPhone}
                </p>
              </div>
              <div className="text-left p-4 rounded-xl bg-[#FAF7F0] border border-[#E5E0D5] space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-[#506154]">Buyer Email</span>
                  <span className="font-medium text-[#17261A]">{confirmed.buyerEmail}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#506154]">Fulfillment</span>
                  <span className="font-medium text-[#17261A]">
                    {confirmed.fulfillment === "pickup" ? "Farm pickup" : "Local delivery"}
                  </span>
                </div>
                {confirmed.paymentUtr && (
                  <div className="flex justify-between">
                    <span className="text-[#506154]">Reference ID</span>
                    <span className="font-medium text-[#17261A] tabular-nums">
                      {confirmed.paymentUtr}
                    </span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-[#E5E0D5]">
                  <span className="font-semibold">Total Paid</span>
                  <span className="font-semibold text-[#1B5E20] tabular-nums">
                    {formatInr(confirmed.totalPrice)}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full min-h-[46px] bg-[#0F4C81] hover:bg-[#0A3A63] text-white text-sm font-semibold rounded-xl cursor-pointer"
              >
                Back to Marketplace
              </button>
            </div>
          ) : step === "pay" ? (
            <div className="space-y-4 text-center">
              <div className="p-4 rounded-xl bg-[#FAF7F0] border border-[#E5E0D5] space-y-1">
                <p className="text-xs text-[#506154]">Total Payable</p>
                <p className="text-3xl font-semibold text-[#1B5E20] tabular-nums">
                  {formatInr(totalPayable)}
                </p>
                <p className="text-xs text-[#506154]">
                  {qty} kg {listing.cropName} · {listing.farmerName}
                </p>
              </div>

              <div className="flex flex-col items-center gap-3 py-1">
                {upiPayLink && qrUrl ? (
                  <>
                    <img
                      src={qrUrl}
                      alt="UPI payment QR code"
                      className="w-44 h-44 rounded-xl border border-[#E5E0D5] bg-white p-2"
                    />
                    <p className="text-xs text-[#506154]">
                      Scan with any UPI app or tap below to pay {merchantUpi}
                    </p>
                  </>
                ) : (
                  <div className="w-full p-4 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900 space-y-1">
                    <p className="font-semibold">Farmer UPI handle not published yet</p>
                    <p>
                      Do not send money to an unknown handle. Place the order below and confirm
                      direct payment with {listing.farmerName} via Chat or at pickup/delivery.
                    </p>
                  </div>
                )}
              </div>

              {upiPayLink && (
                <a
                  href={upiPayLink}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-[#EBF5EC] border border-[#1B5E20]/25 hover:bg-[#DCF0DE] text-[#1B5E20] text-sm font-semibold inline-flex items-center justify-center gap-2"
                >
                  <Smartphone className="w-4 h-4" />
                  Open UPI App · {formatInr(totalPayable)}
                  <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                </a>
              )}

              {formError && (
                <div role="alert" className="p-3 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/30 text-xs text-[#991B1B] text-left">
                  {formError}
                </div>
              )}

              <div className="text-left">
                <label htmlFor="payment-utr" className="block text-xs font-medium text-[#506154] mb-1">
                  Transaction Ref / UTR (optional)
                </label>
                <input
                  id="payment-utr"
                  type="text"
                  value={paymentUtr}
                  onChange={(e) => setPaymentUtr(e.target.value)}
                  placeholder="Enter UPI reference ID if paid via QR"
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#D8D3C6] text-xs tabular-nums"
                />
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={handleCompletePayment}
                className="w-full min-h-[48px] bg-[#0F4C81] hover:bg-[#0A3A63] disabled:bg-slate-300 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 text-[#38BDF8]" />
                {submitting
                  ? "Placing Order…"
                  : `Place Order · ${formatInr(totalPayable)}`}
              </button>
            </div>
          ) : (
            <form onSubmit={handleProceed} className="space-y-4">
              <div className="flex items-center gap-3.5 pb-4 border-b border-[#EFECE3]">
                <div className="w-16 h-16 rounded-xl overflow-hidden bg-[#EFECE3] shrink-0">
                  <ProduceImage
                    src={listing.imageUrl}
                    alt={listing.cropName}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div>
                  <h3 className="font-display text-lg font-semibold text-[#17261A]">
                    {listing.cropName}
                  </h3>
                  <p className="text-xs text-[#506154]">
                    {listing.farmerName} · {listing.quantityKg} kg available
                  </p>
                  <p className="text-sm font-semibold text-[#1B5E20] tabular-nums">
                    ₹{listing.farmerPricePerKg}/kg · {listing.healthScore}% Fresh
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">Quantity (kg)</span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                    className="w-10 h-10 rounded-lg border border-[#D8D3C6] flex items-center justify-center cursor-pointer"
                    aria-label="Decrease quantity"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="w-8 text-center font-semibold tabular-nums">{qty}</span>
                  <button
                    type="button"
                    onClick={() => setQty((q) => Math.min(listing.quantityKg, q + 1))}
                    className="w-10 h-10 rounded-lg border border-[#D8D3C6] flex items-center justify-center cursor-pointer"
                    aria-label="Increase quantity"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setFulfillment("pickup")}
                  className={`min-h-[42px] rounded-xl border text-xs font-semibold cursor-pointer ${
                    fulfillment === "pickup"
                      ? "bg-[#EBF5EC] border-[#1B5E20] text-[#1B5E20]"
                      : "border-[#E5E0D5] text-[#506154]"
                  }`}
                >
                  Farm Pickup (Free)
                </button>
                <button
                  type="button"
                  onClick={() => setFulfillment("delivery")}
                  className={`min-h-[42px] rounded-xl border text-xs font-semibold cursor-pointer ${
                    fulfillment === "delivery"
                      ? "bg-[#EBF5EC] border-[#1B5E20] text-[#1B5E20]"
                      : "border-[#E5E0D5] text-[#506154]"
                  }`}
                >
                  Local Delivery (+₹30)
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#506154] mb-1">
                    Buyer Name
                  </label>
                  <input
                    type="text"
                    required
                    value={buyerName}
                    onChange={(e) => setBuyerName(e.target.value)}
                    placeholder="Priya Nair"
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#D8D3C6] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#506154] mb-1">
                    Buyer Email
                  </label>
                  <input
                    type="email"
                    required
                    value={buyerEmail}
                    onChange={(e) => setBuyerEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#D8D3C6] text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#506154] mb-1">
                    Mobile Number (Order Updates)
                  </label>
                  <input
                    type="tel"
                    inputMode="tel"
                    value={buyerPhone}
                    onChange={(e) => setBuyerPhone(e.target.value)}
                    placeholder="10-digit mobile"
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#D8D3C6] text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#506154] mb-1">
                    Feedback Language
                  </label>
                  <select
                    value={preferredLanguage}
                    onChange={(e) => setPreferredLanguage(e.target.value as PreferredLanguage)}
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#D8D3C6] bg-white text-sm"
                  >
                    <option value="en-IN">English (India)</option>
                    <option value="hi-IN">Hindi (हिंदी)</option>
                    <option value="te-IN">Telugu (తెలుగు)</option>
                  </select>
                </div>
              </div>

              <label className="flex items-start gap-2 text-xs text-[#335C7A] bg-[#F0F9FF] border border-[#BAE6FD] rounded-xl p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={feedbackCallOptIn}
                  onChange={(e) => setFeedbackCallOptIn(e.target.checked)}
                  className="mt-0.5 accent-[#0F4C81]"
                />
                <span>
                  Show an in-app <strong>AI Voice Feedback</strong> prompt after delivery (free,
                  in-browser — no automatic phone calls).
                </span>
              </label>

              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Pickup time or special note (optional)"
                className="w-full min-h-[42px] px-3 rounded-lg border border-[#D8D3C6] text-sm"
              />

              <div className="p-4 rounded-xl bg-[#FAF7F0] border border-[#E5E0D5] text-sm space-y-1">
                <div className="flex justify-between text-[#506154] tabular-nums">
                  <span>
                    {qty} kg × ₹{listing.farmerPricePerKg}
                  </span>
                  <span>{formatInr(subtotal)}</span>
                </div>
                {deliveryFee > 0 && (
                  <div className="flex justify-between text-[#506154] tabular-nums">
                    <span>Local delivery</span>
                    <span>{formatInr(deliveryFee)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-[#E5E0D5] font-semibold text-[#17261A]">
                  <span>Total Payable</span>
                  <span className="tabular-nums text-[#1B5E20]">{formatInr(totalPayable)}</span>
                </div>
              </div>

              {formError && (
                <div role="alert" className="p-3 rounded-xl bg-[#FEF2F2] border border-[#B91C1C]/30 text-xs text-[#991B1B]">
                  {formError}
                </div>
              )}

              <button
                type="submit"
                className="w-full min-h-[48px] bg-[#0F4C81] hover:bg-[#0A3A63] text-white text-sm font-semibold rounded-xl cursor-pointer"
              >
                Continue to Payment ({formatInr(totalPayable)})
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
