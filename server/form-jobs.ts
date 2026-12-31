import type Stripe from "stripe";
import { freshSettings } from "./site-settings";
import { healthOf, type HealthAnswers } from "@shared/parent-forms";
import { healthUrl, sendHealthToGoogle } from "./google-forms";
import { startExpenses, updateExpenses } from "./expenses";
import { sendReminders, siteAddress } from "./reminders";
import { recordProblem } from "./site-problems";
import { dbAsServer, hasSupabaseKeys } from "./supabase";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

// --- Google Forms --------------------------------------------------------

/**
 * Send a finished health form to its Google Form, and
 * again if the parent later changes something (the newest response is the
 * right one). Never throws.
 */
export async function deliverForms(camperId: string, season: number, health: HealthAnswers, parentEmail: string) {
  const mark = (sent_at: string | null) =>
    dbAsServer().from("form_deliveries").upsert({ camper_id: camperId, season, sent_at }, { onConflict: "camper_id,season" });
  try {
    const { error } = await mark(null);
    if (error) throw new Error(error.message);
    if (!healthUrl(season)) return; // stays unsent, and goes once a form is set
    await sendHealthToGoogle(health, parentEmail, season);
    const { error: markError } = await mark(new Date().toISOString());
    if (markError) throw new Error(`sent, but not recorded: ${markError.message}`);
  } catch (err) {
    console.error(`[forms] not sent to Google (will retry): ${message(err)}`);
    void recordProblem({ kind: "form", message: "A health form is saved here but hasn't reached Google Forms. The website tries again every hour.", detail: message(err), page: "/dashboard", email: parentEmail });
  }
}

async function retryDeliveries() {
  const db = dbAsServer();
  const { data, error } = await db
    .from("form_deliveries").select("camper_id, season, campers(profiles(email))")
    .is("sent_at", null).limit(50);
  if (error) throw new Error(error.message);
  for (const row of data as any[]) {
    if (!healthUrl(row.season)) continue;
    const { data: forms } = await db.from("camper_forms").select("medical").eq("camper_id", row.camper_id).eq("season", row.season).maybeSingle();
    const health = healthOf(forms);
    if (health) await deliverForms(row.camper_id, row.season, health, row.campers.profiles.email);
  }
}

// --- Hourly jobs ---------------------------------------------------------

/** Reminders go out in the evening in Massachusetts, once the day's other emails have been sent. */
const isEvening = (now: Date) => {
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(now));
  return hour === 19 || hour === 20;
};

/** On the live site only. FORM_REMINDERS=off stops the reminder emails. */
export function startFormJobs(stripe: Stripe | null) {
  if (process.env.NODE_ENV !== "production" || !hasSupabaseKeys()) return;
  startExpenses(stripe);
  if (!siteAddress() || !stripe) console.error("[reminders] off: APP_BASE_URL and STRIPE_SECRET_KEY are required");

  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await freshSettings();
      await updateExpenses(); // first, so a problem with Google Forms can't hold it up
      await retryDeliveries();
      if (stripe && isEvening(new Date())) await sendReminders(stripe);
    } catch (err) {
      console.error(`[forms] hourly job failed: ${message(err)}`);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 60_000).unref();
  setInterval(tick, 60 * 60_000).unref();
}
