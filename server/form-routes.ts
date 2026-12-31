import express, { type Express } from "express";
import { z } from "zod";
import { findField, type FormView } from "@shared/google-form";
import { sameOrigin } from "./auth";
import { expensesSoon } from "./expenses";
import { isAccountPreview } from "./preview-accounts";
import { limitPerVisitor } from "./rate-limit";
import { recordProblem } from "./site-problems";
import { AnswerError, healthUrl, healthView, isFormLocation, loadForm, questionnaireUrl, registrationFormUrl, submitAnswers } from "./google-forms";

export const answersSchema = z.record(
  z.string().max(40),
  z.object({ values: z.array(z.string().max(5000)).max(50), other: z.string().max(5000).optional() }),
);

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Someone may have edited a Google Form in a way the website can't follow. */
const tellAdmins = (name: string, detail: string) =>
  void recordProblem({
    kind: "form", detail, page: name === "health" || name === "questionnaire" ? "/dashboard" : "/camp-registration",
    message: `The website can't show the ${name === "health" ? "health" : name === "questionnaire" ? "questionnaire" : "registration"} form. Under Forms, press "Check it works" to see why.`,
  });

/** Google Forms shown in our own design. The answers go to the same form and Sheet. */
export function registerFormRoutes(app: Express) {
  app.get("/api/forms/:name", async (req, res) => {
    const { name } = req.params;
    const season = Number(req.query.season) || undefined;
    const url = name === "health" ? healthUrl(season) : name === "questionnaire" ? questionnaireUrl(season) : isFormLocation(name) ? registrationFormUrl(name) : undefined;
    if (!url) return res.status(404).json({ message: "Unknown form" });
    try {
      const { pages: _pages, cantDraw, ...view } = (await loadForm(url)).view;
      if (cantDraw.length) tellAdmins(name, `Can't show: ${cantDraw.join("; ")}`);
      res.json((name === "health" ? healthView(view) : view) satisfies FormView);
    } catch (err) {
      console.error(`[forms] could not read ${name}: ${message(err)}`);
      tellAdmins(name, message(err));
      res.status(502).json({ message: "The form couldn't be loaded. Please try again." });
    }
  });

  const limit = limitPerVisitor(30);
  app.post("/api/forms/registration/:location", limit, sameOrigin, express.json({ limit: "50kb" }), async (req, res) => {
    const { location } = req.params;
    const answers = answersSchema.safeParse(req.body?.answers);
    if (!isFormLocation(location)) return res.status(404).json({ message: "Unknown form" });
    const url = registrationFormUrl(location);
    if (!url) return res.status(404).json({ message: "This form isn't set up yet. Please email theacappellaworkshop@gmail.com." });
    if (!answers.success) return res.status(400).json({ message: "Those answers couldn't be read. Please try again." });
    if (isAccountPreview()) return res.json({ ok: true }); // sample data: nothing goes to Google
    try {
      await submitAnswers(url, answers.data, (view) =>
        answers.data[findField(view, "parentEmail")?.id ?? ""]?.values[0]?.trim() ?? "");
      expensesSoon();
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof AnswerError) return res.status(400).json({ message: err.message, field: err.field });
      console.error(`[forms] ${location} registration not sent: ${message(err)}`);
      res.status(502).json({ message: "We couldn't send your form just now. Your answers are still here, so please try again." });
    }
  });
}
