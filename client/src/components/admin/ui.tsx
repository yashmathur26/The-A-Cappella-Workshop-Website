import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { BrandButton } from "@/components/ui/brand-button";
import { FormError } from "@/components/ui/field";
import { api } from "@/lib/session";

export const useAdmin = <T,>(path: string) => useQuery<T>({ queryKey: [`/api/admin/${path}`], queryFn: () => api("GET", `/api/admin/${path}`), staleTime: 60_000 });
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Loading and error states for one request, then its contents. */
export function Load<T>({ query, what, children }: { query: { data?: T; error: Error | null; refetch: () => unknown }; what: string; children: (data: T) => React.ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error) return <div className="space-y-4 py-6"><FormError>{query.error.message}</FormError><BrandButton onClick={() => void query.refetch()}>Try again</BrandButton></div>;
  return <p role="status" className="py-6 text-lg">Loading {what}…</p>;
}

export const inputClass = "h-12 w-full rounded-lg border border-line bg-white px-3 text-base focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";

/** A row that opens to show more. */
export function Row({ title, sub, side, children }: { title: string; sub: React.ReactNode; side?: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-b border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-4 py-4 text-left">
        <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-6">
          <span className="block min-w-0 flex-1">
            <span className="block break-words text-lg font-bold text-brand">{title}</span>
            <span className="block break-words">{sub}</span>
          </span>
          {side && <span className="mt-1 block shrink-0 sm:mt-0 sm:text-right">{side}</span>}
        </span>
        <ChevronDown size={22} aria-hidden className={`shrink-0 text-brand transition-transform duration-300 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="pb-6">{children}</div>}
    </li>
  );
}
