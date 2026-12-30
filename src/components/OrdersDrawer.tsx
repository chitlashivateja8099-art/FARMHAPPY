import { CheckCircle2, ShoppingBag, X } from "lucide-react";
import type { OrderRecord } from "../types";
import { formatInr } from "../utils/security";
import { ProduceImage } from "./ProduceImage";

interface OrdersDrawerProps {
  open: boolean;
  orders: OrderRecord[];
  onClose: () => void;
}

export function OrdersDrawer({ open, orders, onClose }: OrdersDrawerProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Your Orders"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="relative w-full max-w-md bg-white h-full flex flex-col shadow-xl border-l border-[#BAE6FD]">
        <div className="p-4 border-b border-[#BAE6FD] bg-[#F0F9FF] flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-[#0C2D48]">
            Your Orders ({orders.length})
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-[#335C7A] hover:bg-[#E0F2FE] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#F0F9FF]/45">
          {orders.length === 0 ? (
            <div className="py-16 text-center space-y-2">
              <ShoppingBag className="w-9 h-9 text-[#506154]/50 mx-auto" strokeWidth={1.5} />
              <p className="text-sm font-medium text-[#17261A]">No orders yet</p>
              <p className="text-xs text-[#506154]">
                Purchase verified produce to track your pickup and delivery orders here.
              </p>
            </div>
          ) : (
            orders.map((order) => (
              <div
                key={order.orderId}
                className="bg-white border border-[#E5E0D5] rounded-xl p-4 space-y-3"
              >
                <div className="flex items-start gap-3">
                  <div className="w-14 h-14 rounded-lg overflow-hidden bg-[#EFECE3] shrink-0">
                    <ProduceImage
                      src={order.imageUrl}
                      alt={order.cropName}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-[#0284C7] inline-flex items-center gap-1 capitalize">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {order.status} ·{" "}
                        {order.paymentStatus === "paid" ? "Paid" : "Payment pending"}
                      </span>{" "}
                      · #{order.orderId.slice(-5).toUpperCase()}
                    </p>
                    <h3 className="font-display text-base font-semibold text-[#17261A] truncate">
                      {order.cropName}
                    </h3>
                    <p className="text-xs text-[#506154] tabular-nums">
                      {order.farmerName} · {order.farmerPhone}
                    </p>
                  </div>
                </div>
                <div className="pt-2 border-t border-[#EFECE3] flex justify-between text-xs">
                  <span className="text-[#506154] tabular-nums">
                    {order.quantityKg} kg ·{" "}
                    {order.fulfillment === "pickup" ? "Farm pickup" : "Local delivery"}
                  </span>
                  <span className="text-sm font-semibold text-[#17261A] tabular-nums">
                    {formatInr(order.totalPrice)}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
