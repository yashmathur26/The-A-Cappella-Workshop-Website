import { useId, type ReactNode } from "react";
import { Input } from "@/components/ui/input";

export const fieldClass =
  "h-12 rounded-lg border-line bg-white !text-base text-ink focus-visible:border-brand focus-visible:ring-1 focus-visible:ring-brand focus-visible:ring-offset-0";

interface FieldProps extends Omit<React.ComponentProps<"input">, "onChange"> {
  label: string;
  hint?: ReactNode;
  onChange: (value: string) => void;
}

/** Labelled text input. 16px text, so iPhones don't zoom in on focus. */
export function Field({ label, hint, onChange, ...props }: FieldProps) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-base font-bold">{label}</label>
      <Input
        id={id}
        className={fieldClass}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(e.target.value)}
        {...props}
      />
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-base text-ink/75">{hint}</p>}
    </div>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <p role="alert" className="border-l-4 border-destructive py-1 pl-3 font-bold text-destructive">{children}</p>;
}
