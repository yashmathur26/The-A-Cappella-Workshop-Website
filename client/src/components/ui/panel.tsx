import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** Plain bordered surface used by the registration and payment pages. */
export function Panel({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("rounded-lg border border-line bg-white", className)}
      {...props}
    />
  );
}
