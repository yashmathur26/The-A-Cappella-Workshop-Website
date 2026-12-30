import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** The site's primary button. For links, use the `btn` class directly. */
export function BrandButton({
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className={cn("btn", className)} {...props} />;
}
