import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Short line above a section title. */
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn("text-lg font-bold text-brand-second", className)}>{children}</p>
  );
}
