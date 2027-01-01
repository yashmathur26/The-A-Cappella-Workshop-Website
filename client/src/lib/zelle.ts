import { useQuery } from "@tanstack/react-query";
import type { ZelleOrder } from "@shared/admin";
import { api, ApiError } from "@/lib/session";

/** Whether parents can pay with Zelle here. Undefined until it's known. */
export const useZelleOn = () => useQuery<{ on: boolean }>({ queryKey: ["/api/zelle"], queryFn: () => api("GET", "/api/zelle"), staleTime: 5 * 60_000 }).data?.on;

/** From the "Pay Remaining Balance" page, where a parent can prove their email without signing in. */
const balanceToken = () => sessionStorage.getItem("balanceToken") ?? "";

/** The Zelle payments this parent still has to send, or the one with `id`. */
export function useZelleOrders(id?: string, enabled = true) {
  const load = (token: string) => api<ZelleOrder[]>("GET", `/api/parent/zelle?${new URLSearchParams({ ...(id && { id }), ...(token && { token }) })}`);
  return useQuery<ZelleOrder[]>({
    queryKey: ["/api/parent/zelle", id ?? ""], enabled, retry: false, staleTime: 0,
    queryFn: async () => {
      const mine = await load("").catch((err) => { if (err instanceof ApiError && err.status === 401 && balanceToken()) return []; throw err; });
      return mine.length || !balanceToken() ? mine : load(balanceToken());
    },
    // The page changes by itself when the payment comes in.
    refetchInterval: (query) => (id && query.state.data?.[0]?.paid === false ? 4_000 : false),
    // Back from the bank's app.
    refetchOnWindowFocus: Boolean(id),
  });
}
