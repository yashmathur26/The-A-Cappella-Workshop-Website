import express, { type Express, type Request, type Response } from "express";
import type Stripe from "stripe";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DashboardData } from "@shared/parent-forms";
import { requireParent, sameOrigin, type Parent } from "./auth";
import { expensesSoon } from "./expenses";
import { deliverForms } from "./form-jobs";
import { AnswerError, FormChangedError, campForms, healthUrl, otherFormUrl, readHealthAnswers, submitAnswers } from "./google-forms";
import { answersSchema } from "./form-routes";
import { loadCampers } from "./parent-data";
import { syncParent } from "./parent-sync";
import { recordProblem } from "./site-problems";
import { dbAsParent, dbAsServer } from "./supabase";

function fail(res: Response, what: string, err: unknown) {
  console.error(`[parents] ${what}:`, err instanceof Error ? err.message : (err as any)?.message ?? err);
  if (!res.headersSent) res.status(500).json({ message: "Something went wrong. Please try again." });
}

export function registerParentRoutes(app: Express, stripe: Stripe | null) {
  const api = express.Router();
  api.use(sameOrigin, requireParent, express.json({ limit: "50kb" }));

  api.get("/dashboard", async (_req, res) => {
    const parent = res.locals.parent as Parent;
    let stale = false;
    try {
      if (!stripe) throw new Error("Stripe is not configured");
      await syncParent(stripe, parent);
    } catch (err) {
      stale = true; // show the last saved figures rather than nothing
      const why = err instanceof Error ? err.message : String(err);
      console.error("[parents] sync failed:", why);
      void recordProblem({ kind: "payment", message: "A parent's payments couldn't be checked, so their dashboard showed the last saved amounts.", detail: why, page: "/dashboard", email: parent.email });
    }
    try {
      const db = dbAsParent(parent.accessToken);
      const [profile, campers] = await Promise.all([
        db.from("profiles").select("full_name").eq("id", parent.id).maybeSingle(),
        loadCampers(db, parent.id),
      ]);
      if (profile.error) throw new Error(profile.error.message);
      const data: DashboardData = {
        parent: { email: parent.email, name: profile.data?.full_name ?? "", google: parent.google, reminders: !parent.remindersOff },
        campers,
        forms: campForms(Math.max(0, ...campers.map((c) => c.formsSeason ?? 0)) || undefined),
        stale,
      };
      res.json(data);
    } catch (err) {
      fail(res, "dashboard", err);
    }
  });

  api.put("/profile", async (req, res) => {
    const parent = res.locals.parent as Parent;
    const body = z.object({ name: z.string().trim().max(120) }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ message: "That name is too long." });
    const { data, error } = await dbAsParent(parent.accessToken)
      .from("profiles").update({ full_name: body.data.name || null }).eq("id", parent.id).select("id");
    if (error || !data.length) return fail(res, "save profile", error ?? "no profile row");
    res.json(body.data);
  });

  api.put("/reminders", async (req, res) => {
    const parent = res.locals.parent as Parent;
    const on = req.body?.on;
    if (typeof on !== "boolean") return res.status(400).json({ message: "Choose on or off." });
    const { error } = await dbAsServer().auth.admin.updateUserById(parent.id, { app_metadata: { reminders_off: !on } });
    if (error) return fail(res, "save reminder choice", error);
    res.json({ reminders: on });
  });

  /** The parent's own camper, or null once a response has been sent. */
  async function openCamper(req: Request, res: Response, db: SupabaseClient, parent: Parent) {
    const camper = (await loadCampers(db, parent.id)).find((c) => c.id === req.params.camperId);
    if (!camper) { res.status(404).json({ message: "Camper not found" }); return null; }
    if (camper.formsSeason === null) { res.status(409).json({ message: "This camp week has finished, so its forms are closed." }); return null; }
    return { ...camper, formsSeason: camper.formsSeason };
  }

  api.put("/campers/:camperId/health", async (req: Request, res: Response) => {
    const parent = res.locals.parent as Parent;
    const answers = answersSchema.safeParse(req.body?.answers);
    if (!answers.success) return res.status(400).json({ message: "Those answers couldn't be read. Please try again." });
    try {
      const db = dbAsParent(parent.accessToken);
      const camper = await openCamper(req, res, db, parent);
      if (!camper) return;
      const url = healthUrl(camper.formsSeason);
      if (!url) return res.status(404).json({ message: "Unknown form" });
      const health = await readHealthAnswers(url, answers.data, req.body?.version);
      if (Buffer.byteLength(JSON.stringify(health)) > 15_000) return res.status(400).json({ message: "Those answers are too long. Please shorten them." });
      const { error } = await db.from("camper_forms").upsert(
        { camper_id: camper.id, parent_id: parent.id, season: camper.formsSeason, medical: health },
        { onConflict: "camper_id,season" },
      );
      if (error) throw new Error(error.message);
      expensesSoon();
      // Saved. If Google can't be reached, the hourly job tries again.
      await deliverForms(camper.id, camper.formsSeason, health, parent.email);
      res.json({ health });
    } catch (err) {
      if (err instanceof AnswerError) return res.status(400).json({ message: err.message, field: err.field });
      if (err instanceof FormChangedError) return res.status(409).json({ code: "FORM_CHANGED", message: err.message });
      fail(res, "save health form", err);
    }
  });

  // The questionnaire, or a form camp added. Only whether it was sent is kept here; the answers go to Google.
  api.post("/campers/:camperId/:form", async (req: Request, res: Response) => {
    const parent = res.locals.parent as Parent;
    const answers = answersSchema.safeParse(req.body?.answers);
    if (!answers.success) return res.status(400).json({ message: "Those answers couldn't be read. Please try again." });
    try {
      const db = dbAsParent(parent.accessToken);
      const camper = await openCamper(req, res, db, parent);
      if (!camper) return;
      const form = campForms(camper.formsSeason).find((f) => f.name === req.params.form && f.name !== "health")?.name;
      const url = form && otherFormUrl(form, camper.formsSeason);
      if (!url) return res.status(404).json({ message: "Camp isn't asking for this form any more. Reload the page to see what's left." });
      if (camper.sent.includes(form)) return res.json({ ok: true });
      const mark = async (at: string | null) => {
        const row = { camper_id: camper.id, parent_id: parent.id, season: camper.formsSeason };
        let patch: object = { questionnaire: at && { submittedAt: at } };
        if (form !== "questionnaire") {
          const { data, error } = await db.from("camper_forms").select("media").eq("camper_id", camper.id).eq("season", camper.formsSeason).maybeSingle();
          if (error) throw new Error(error.message);
          const { [form]: _was, ...others } = (data?.media ?? {}) as Record<string, string>;
          patch = { media: at ? { ...others, [form]: at } : others };
        }
        const { error } = await db.from("camper_forms").upsert({ ...row, ...patch }, { onConflict: "camper_id,season" });
        if (error) throw new Error(error.message);
      };
      // Marked first: if that can't be saved, nothing has gone to Google twice.
      await mark(new Date().toISOString());
      try {
        await submitAnswers(url, answers.data, () => parent.email);
      } catch (err) {
        await mark(null);
        if (err instanceof AnswerError) return res.status(400).json({ message: err.message, field: err.field });
        console.error("[forms] camp form not sent:", err instanceof Error ? err.message : err);
        return res.status(502).json({ message: "We couldn't send your answers just now. They're still here, so please try again." });
      }
      expensesSoon();
      res.json({ ok: true });
    } catch (err) {
      fail(res, "save camp form", err);
    }
  });

  app.use("/api/parent", api);
}
