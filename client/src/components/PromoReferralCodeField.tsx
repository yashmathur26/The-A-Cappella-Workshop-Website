import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CartManager } from "@/lib/cart";
import { describeRule } from "@shared/promo";
import { Tag, X } from "lucide-react";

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
  const inputClass = isModal
    ? "bg-white border-line text-ink placeholder:text-ink/60 focus:border-brand"
    : "bg-white border-line text-ink placeholder:text-ink/60";

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      onSubmit();
    }
  };

  return (
    <div>
      <Label
        htmlFor={isModal ? "modal-promo-code" : undefined}
        className={`text-ink text-sm mb-2 block ${isModal ? "text-ink/85 font-medium" : ""}`}
      >
        Promo/Referral Code (Optional)
      </Label>
      {isModal && (
        <p className="text-ink/70 text-sm mb-2">
          Parent code (e.g. TREE) or teacher/TA name (e.g. Joe)
        </p>
      )}
      <div className={`flex ${isModal ? "gap-2" : "flex-col sm:flex-row space-y-2 sm:space-y-0 sm:space-x-2"}`}>
        <Input
          id={isModal ? "modal-promo-code" : undefined}
          value={promoCode}
          onChange={(e) => onPromoCodeChange(e.target.value)}
          placeholder="Promo or teacher/TA name"
          className={`${inputClass} flex-1`}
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
            className="px-3 py-2 shrink-0 bg-mist border border-line text-brand rounded hover:bg-mist-deep transition-colors disabled:opacity-50"
            aria-label="Apply code"
          >
            <Tag size={16} />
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
