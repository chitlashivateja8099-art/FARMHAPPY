import { useEffect, useRef, useState } from "react";
import { Send, X } from "lucide-react";
import type { ChatMessage, ProduceListing } from "../types";
import { ProduceImage } from "./ProduceImage";

interface ChatDrawerProps {
  listing: ProduceListing | null;
  messages: ChatMessage[];
  defaultRole: "buyer" | "farmer";
  onClose: () => void;
  onSendMessage: (listing: ProduceListing, senderRole: "buyer" | "farmer", text: string) => void;
}

const QUICK_PROMPTS = [
  "Can you share a bulk rate for 10 kg?",
  "When is farm pickup available today?",
  "Is local home delivery possible?",
];

export function ChatDrawer({
  listing,
  messages,
  defaultRole,
  onClose,
  onSendMessage,
}: ChatDrawerProps) {
  const [draft, setDraft] = useState("");
  const [senderRole, setSenderRole] = useState<"buyer" | "farmer">(defaultRole);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSenderRole(defaultRole);
  }, [defaultRole, listing?.listingId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, listing?.listingId]);

  if (!listing) return null;

  const thread = messages.filter((m) => m.listingId === listing.listingId);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    onSendMessage(listing, senderRole, text);
    setDraft("");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Chat with ${listing.farmerName}`}
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="relative w-full max-w-md bg-[#FFFFFF] h-full flex flex-col shadow-xl border-l border-[#E5E0D5]">
        <div className="p-4 border-b border-[#E5E0D5] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-lg overflow-hidden bg-[#EFECE3] shrink-0">
              <ProduceImage
                src={listing.imageUrl}
                alt={listing.cropName}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-[#17261A] truncate">
                {listing.farmerName}
              </h2>
              <p className="text-xs text-[#506154] truncate">
                {listing.cropName} · ₹{listing.farmerPricePerKg}/kg
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-[#506154] hover:text-[#17261A] hover:bg-[#FAF7F0] cursor-pointer"
            aria-label="Close chat"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-4 py-2.5 bg-[#FAF7F0] border-b border-[#EFECE3] flex items-center justify-between gap-3">
          <span className="text-xs text-[#506154]">Sending as</span>
          <div className="flex items-center gap-1 p-0.5 bg-[#EFECE3] rounded-md">
            <button
              type="button"
              onClick={() => setSenderRole("buyer")}
              className={`px-3 py-1 text-xs font-semibold rounded cursor-pointer ${
                senderRole === "buyer" ? "bg-[#0F4C81] text-white shadow-xs" : "text-[#506154]"
              }`}
            >
              Buyer
            </button>
            <button
              type="button"
              onClick={() => setSenderRole("farmer")}
              className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                senderRole === "farmer" ? "bg-[#1B5E20] text-white shadow-xs" : "text-[#506154]"
              }`}
            >
              Farmer Reply
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#FAF7F0]/40">
          {thread.length === 0 ? (
            <p className="py-10 text-center text-xs text-[#506154]">
              Ask {listing.farmerName} about bulk discounts, freshness, or pickup from{" "}
              {listing.location}.
            </p>
          ) : (
            thread.map((msg) => {
              const isBuyer = msg.senderRole === "buyer";
              return (
                <div
                  key={msg.messageId}
                  className={`flex flex-col ${isBuyer ? "items-end" : "items-start"}`}
                >
                  <span className="text-[10px] text-[#506154] mb-1 px-1">
                    {msg.senderName} ({msg.senderRole})
                  </span>
                  <div
                    className={`max-w-[82%] px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed ${
                      isBuyer
                        ? "bg-[#0F4C81] text-white rounded-br-sm"
                        : "bg-[#EBF5EC] border border-[#1B5E20]/25 text-[#17261A] rounded-bl-sm"
                    }`}
                  >
                    {msg.text}
                  </div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {senderRole === "buyer" && (
          <div className="px-4 pt-3 pb-1 border-t border-[#EFECE3] flex items-center gap-2 overflow-x-auto bg-white">
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => onSendMessage(listing, "buyer", prompt)}
                className="px-3 py-1.5 text-xs text-[#2D4432] bg-[#FAF7F0] border border-[#E5E0D5] hover:border-[#1B5E20]/50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                {prompt}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleSubmit} className="p-4 border-t border-[#EFECE3] bg-white flex gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              senderRole === "buyer" ? "Message the farmer…" : "Write a reply as the farmer…"
            }
            className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-[#D8D3C6] bg-[#FAF7F0] text-sm focus:outline-none focus:border-[#1B5E20] focus:bg-white"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            className="min-h-[44px] min-w-[44px] rounded-xl bg-[#0F4C81] hover:bg-[#0A3A63] disabled:bg-slate-300 text-white flex items-center justify-center cursor-pointer"
            aria-label="Send message"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </aside>
    </div>
  );
}
