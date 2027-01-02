import type { SupabaseClient } from "@supabase/supabase-js";
import { getWeekStatus } from "@shared/camp-weeks";
import { properName } from "@shared/names";
import { healthOf, type DashboardCamper, type DashboardEnrollment } from "@shared/parent-forms";

/** A parent's campers, weeks and forms. Pass dbAsParent() for anything a person asked for, so RLS applies. */
export async function loadCampers(db: SupabaseClient, parentId: string): Promise<DashboardCamper[]> {
  // The parent_id filters matter for admins, whose RLS lets them read everyone.
  const [campers, enrollments, forms] = await Promise.all([
    db.from("campers").select("id, full_name, name_key").eq("parent_id", parentId).order("full_name"),
    db.from("enrollments").select("*").eq("parent_id", parentId).neq("status", "cancelled").order("season", { ascending: false }).order("week_id"),
    db.from("camper_forms").select("*").eq("parent_id", parentId),
  ]);
  const error = campers.error ?? enrollments.error ?? forms.error;
  if (error) throw new Error(error.message);

  return campers.data!
    .map((c): DashboardCamper => {
      const mine = enrollments.data!
        .filter((e) => e.camper_id === c.id)
        .map((e): DashboardEnrollment => ({
          id: e.id,
          balanceItemId: `${c.name_key}::${e.week_id}`,
          weekId: e.week_id,
          weekLabel: e.week_label,
          locationName: e.location_name,
          season: e.season,
          isPast: getWeekStatus(e.week_id) === "past",
          fullPriceCents: e.full_price_cents,
          paidCents: e.paid_cents,
          balanceDueCents: e.balance_due_cents,
          status: e.status,
        }));
      const upcoming = mine.filter((e) => !e.isPast);
      const formsSeason = upcoming.length ? Math.max(...upcoming.map((e) => e.season)) : null;
      const row = (forms.data as any[]).find((f) => f.camper_id === c.id && f.season === formsSeason);
      return {
        id: c.id,
        name: properName(c.full_name),
        enrollments: mine,
        formsSeason,
        health: healthOf(row),
        questionnaireDone: Boolean(row?.questionnaire),
      };
    })
    .filter((c) => c.enrollments.length > 0);
}
