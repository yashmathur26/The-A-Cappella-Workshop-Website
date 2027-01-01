import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CartManager } from "@/lib/cart";
import { describeRule } from "@shared/promo";
import { useId, useState } from "react";
import { X } from "lucide-react";

interface PromoReferralCodeFieldProps {
  promoCode: string;
  onPromoCodeChange: (value: string) => void;
  promoError: string;
  onSubmit: () => void;
  onRemove: () => void;
  isApplying?: boolean;
  variant?: "sidebar" | "modal";
}

export function PromoReferralCodeField({
  promoCode,
  onPromoCodeChange,
  promoError,
  onSubmit,
  onRemove,
  isApplying = false,
  variant = "sidebar",
}: PromoReferralCodeFieldProps) {
  const applied = CartManager.getAppliedCode();
  const problem = CartManager.getCartCount() ? CartManager.priced().problem : null;
  const isModal = variant === "modal";
  const cartId = useId();
  const [open, setOpen] = useState(false);
  const inputClass = isModal
    ? "bg-white border-line text-ink placeholder:text-ink/60 focus:border-brand"
    : "bg-white border-line text-ink placeholder:text-ink/60";

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      onSubmit();
    }
  };

  // Most families don't have one, so in the cart it starts as a small link.
  if (!isModal && !open && !applied && !promoCode && !promoError) {
    return <button type="button" onClick={() => setOpen(true)} className="py-1.5 font-bold text-brand hover:underline">Add a promo or referral code</button>;
  }

  return (
    <div>
      <Label
        htmlFor={isModal ? "modal-promo-code" : cartId}
        className={`text-ink text-sm mb-2 block ${isModal ? "text-ink/85 font-medium" : ""}`}
      >
        {isModal ? "Promo/Referral Code (Optional)" : "Promo or referral code"}
      </Label>
      {isModal && (
        <p className="text-ink/70 text-sm mb-2">
          Parent code (e.g. TREE) or teacher/TA name (e.g. Joe)
        </p>
      )}
      <div className="flex gap-2">
        <Input
          id={isModal ? "modal-promo-code" : cartId}
          autoFocus={!isModal && open}
          value={promoCode}
          onChange={(e) => onPromoCodeChange(e.target.value)}
          placeholder={isModal ? "Promo or teacher/TA name" : "Code or teacher's name"}
          className={`${inputClass} min-w-0 flex-1`}
          onKeyDown={handleKeyDown}
          disabled={isApplying}
        />
        {applied ? (
          <button
            type="button"
            onClick={onRemove}
            disabled={isApplying}
            className="px-3 py-2 shrink-0 bg-red-50 border border-red-200 text-red-700 rounded hover:bg-red-100 transition-colors disabled:opacity-50"
            aria-label="Remove code"
          >
            <X size={16} />
          </button>
        ) : (
          <button
            type="button"
            onClick={onSubmit}
            disabled={isApplying || !promoCode.trim()}
            className="shrink-0 rounded-lg border border-line bg-mist px-4 font-bold text-brand transition-colors hover:bg-mist-deep disabled:text-ink/60"
            aria-label="Apply code"
          >
            Apply
          </button>
        )}
      </div>
      {promoError && <p className="text-red-700 text-sm mt-1">{promoError}</p>}
      {applied && (
        <p className={`text-sm mt-1 ${problem ? "text-red-700" : "text-emerald-800"}`}>
          {problem === "deposit" ? `Code "${applied.code}" only works on full payments, so it isn't taking anything off.`
            : problem === "weeks" ? `Code "${applied.code}" doesn't work for the weeks in your cart.`
            : `Code "${applied.code}" applied: ${describeRule(applied)}`}
        </p>
      )}
    </div>
  );
}
