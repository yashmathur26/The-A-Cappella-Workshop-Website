import express, { type Express, type RequestHandler, type Request, type Response } from "express";
import { z } from "zod";
import type Stripe from "stripe";
import {
  EDITABLE_PAGES, EMAIL_PATTERN, EVERY_PAGE, OWNER_EMAIL, safeLink,
  type AdminLinks, type AdminPerson, type AdminStudents,
} from "@shared/admin";
import { campYear, locationsWithoutForm, weekLabel, type CampsSetting, type FormsSetting, type GallerySetting, type StaffSetting } from "@shared/site-settings";
import { healthFacts } from "@shared/parent-forms";
import { getParent, isAdmin, requireParent, sameOrigin, type Parent } from "./auth";
import { CantRemind, reminderHistory, remindersAbout, reminderStatus, remindNow } from "./reminders";
import { adminLinks, loadEveryone, loadPeople, loadStudents } from "./admin-data";
import { isOurImage, listEdits, memoryImage, publicEdits, removeEdit, saveEdit, saveImage } from "./site-content";
import { codeUses } from "./promo-codes";
import { limitPerVisitor } from "./rate-limit";
import { formProblem } from "./google-forms";
import { trackerProblem } from "./balance";
import { expensesSoon, expensesStatus, updateExpenses } from "./expenses";
import { allFormLinks, freshSettings, isSettingKey, publicSettings, saveSetting, SETTING_SCHEMAS, SettingsConflict, settingsForAdmin } from "./site-settings";
import { isAccountPreview } from "./preview-accounts";
import { signupCounts, updateWeekCounts } from "./week-counts";
import { listProblems, markProblem, recordProblem } from "./site-problems";
import { dbAsParent, dbAsServer } from "./supabase";
import { CantSave, confirmZelle, ignoreZelle, listZelle, parentNames, partsSchema, saveZelleTo, toSchema } from "./zelle";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String((err as any)?.message ?? err));

/** Quote for CSV, and stop spreadsheets running parent-typed text as a formula. */
function csvCell(value: unknown): string {
  let s = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function studentsCsv({ students }: AdminStudents): string {
  const rows = students.flatMap((s) => (s.weeks.length ? s.weeks : [null]).map((w) => ({ s, w, f: new Map(healthFacts(s.account?.health)) })));
  // One column for each question anyone was asked, whatever the form asks this summer.
  const questions = Array.from(new Set(rows.flatMap((r) => Array.from(r.f.keys()))));
  const columns: [string, (r: (typeof rows)[number]) => unknown][] = [
    ["Summer", (r) => r.w?.season],
    ["Location", (r) => r.w?.location],
    ["Week", (r) => r.w?.label],
    ["Student", (r) => r.s.name],
    ["Parent", (r) => r.s.account?.parentName],
    ["Parent email", (r) => r.s.emails.join(", ")],
    ["Payment", (r) => (r.w ? { paid: "Paid in full", deposit: "Deposit paid", form_only: "Not paid" }[r.w.status] : "")],
    ["Paid with", (r) => r.w?.onSheet?.method],
    ["Status on the expenses sheet", (r) => r.w?.onSheet?.status],
    ["Promo code", (r) => r.w?.code],
    ["Paid", (r) => (r.w ? (r.w.paidCents / 100).toFixed(2) : "")],
    ["Balance due", (r) => (r.w ? (r.w.dueCents / 100).toFixed(2) : "")],
    ...questions.map((q): [string, (r: (typeof rows)[number]) => unknown] => [q, (r) => r.f.get(q)]),
  ];
  return "\ufeff" + [columns.map(([h]) => csvCell(h)), ...rows.map((r) => columns.map(([, get]) => csvCell(get(r))))].map((l) => l.join(",")).join("\r\n");
}

export type AdminSource = {
  /** Lets admins through, and sets res.locals.parent. */
  guard: RequestHandler[];
  people(req: Request, res: Response): Promise<AdminPerson[]>;
  /** One summer, or every one when `year` is null. */
  students(req: Request, res: Response, fresh: boolean, year: number | null): Promise<AdminStudents>;
  links(): AdminLinks;
  admins: { list(): Promise<string[]>; add(email: string, by: string): Promise<void>; remove(email: string): Promise<void> };
};

const db = (res: Response) => dbAsParent((res.locals.parent as Parent).accessToken);

export const liveAdmin = (stripe: Stripe | null): AdminSource => ({
  guard: [requireParent, async (_req, res, next) => {
    if (await isAdmin(res.locals.parent as Parent).catch(() => false)) return next();
    res.status(403).json({ message: "This page is only for camp admins." });
  }],
  // Read with the admin's own login, so the database's is_admin rule has to agree too.
  people: (_req, res) => loadPeople(db(res)),
  students: async (_req, res, fresh, year) => {
    if (!stripe) throw new Error("Stripe is not configured");
    const [found, sent] = await Promise.all([loadStudents(stripe, db(res), fresh, year), reminderHistory()]);
    return {
      ...found,
      students: found.students.map((s) => {
        const about = remindersAbout(sent, s, year);
        return { ...s, reminders: about.length, remindedAt: about.length ? new Date(about[about.length - 1].at).toISOString() : null };
      }),
    };
  },
  links: adminLinks,
  admins: {
    async list() {
      const { data, error } = await dbAsServer().from("admin_emails").select("email").order("added_at");
      if (error) throw new Error(error.message);
      return data.map((r) => r.email as string);
    },
    async add(email, by) {
      const added = await dbAsServer().from("admin_emails").upsert({ email, added_by: by }, { onConflict: "email", ignoreDuplicates: true });
      const now = added.error ? added : await dbAsServer().from("profiles").update({ is_admin: true }).eq("email", email);
      if (now.error) throw new Error(now.error.message);
    },
    async remove(email) {
      // Access first: if the second step fails, they're still out.
      const now = await dbAsServer().from("profiles").update({ is_admin: false }).eq("email", email);
      const removed = now.error ? now : await dbAsServer().from("admin_emails").delete().eq("email", email);
      if (removed.error) throw new Error(removed.error.message);
    },
  },
});

export function registerAdminRoutes(app: Express, source: AdminSource, whoIs: (req: Request, res: Response) => Promise<string | undefined>, stripe: Stripe | null) {
  // ---- For every visitor ----
  app.get("/api/site-content", async (_req, res) => {
    res.set("Cache-Control", "no-cache").json({ edits: await publicEdits(), settings: publicSettings() });
  });
  app.get("/api/site-image/:name", (req, res) => {
    const image = memoryImage(req.params.name); // only while Supabase isn't connected
    if (!image) return res.status(404).end();
    res.set("Content-Type", image.type).send(image.data);
  });

  const reportLimit = limitPerVisitor(20);
  const reportSchema = z.object({
    kind: z.enum(["page", "connection"]), message: z.string().trim().min(1).max(500), detail: z.string().max(3000).default(""), page: z.string().max(200).default(""),
  });
  app.post("/api/problems", reportLimit, sameOrigin, async (req, res) => {
    const report = reportSchema.safeParse(req.body);
    if (!report.success) return res.status(400).json({});
    const email = await whoIs(req, res).catch(() => undefined);
    res.json({});
    void recordProblem({ ...report.data, email, browser: req.get("user-agent") });
  });

  // ---- Admins only ----
  const api = express.Router();
  api.use(sameOrigin, (_req, res, next) => { res.set("Cache-Control", "private, no-store"); next(); }, ...source.guard);

  const route = (what: string, fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      await fn(req, res);
    } catch (err) {
      console.error(`[admin] ${what}: ${errorText(err)}`);
      const notSetUp = /schema cache|does not exist|Bucket not found/i.test(errorText(err));
      if (!res.headersSent) res.status(notSetUp ? 503 : 500).json({ message: notSetUp ? "The admin database script hasn't been run in Supabase yet." : `Couldn't ${what}. Please try again.` });
    }
  };
  const yearOf = (req: Request) => (/^20\d\d$/.test(String(req.query.year)) ? Number(req.query.year) : null);
  const me = (res: Response) => (res.locals.parent as Parent).email;

  api.get("/people", route("load accounts", async (req, res) => res.json(await source.people(req, res))));
  api.get("/students", route("load students", async (req, res) => res.json(await source.students(req, res, req.query.fresh === "1", yearOf(req)))));
  api.get("/students.csv", route("export students", async (req, res) => {
    const csv = studentsCsv(await source.students(req, res, false, yearOf(req)));
    res.set("Content-Type", "text/csv; charset=utf-8").set("Content-Disposition", `attachment; filename="students${yearOf(req) ? `-${yearOf(req)}` : ""}.csv"`).send(csv);
  }));
  api.get("/reminders", route("load reminder emails", async (_req, res) => res.json(await reminderStatus(stripe))));
  api.post("/remind", route("send that reminder", async (req, res) => {
    try {
      res.json({ emails: await remindNow(stripe, String(req.body?.student ?? ""), req.body?.send === true) });
    } catch (err) {
      if (!(err instanceof CantRemind)) throw err;
      res.status(400).json({ message: err.message });
    }
  }));
  api.get("/expenses", (req, res) => { res.json(expensesStatus(yearOf(req) ?? campYear())); });
  api.post("/expenses", route("update the expenses sheet", async (req, res) => {
    await updateExpenses();
    res.json(expensesStatus(yearOf(req) ?? campYear()));
  }));
  api.get("/zelle", route("load Zelle payments", async (req, res) => {
    const year = yearOf(req) ?? campYear();
    const { students } = await source.students(req, res, false, year);
    // Parents' names from the forms and card payments, by email.
    const onRecord = parentNames(stripe && !isAccountPreview() ? (await loadEveryone(stripe, false)).data.people : []);
    const nameOf = new Map(students.map((s) => [s.id, s.account?.parentName ?? ""]));
    res.json(await listZelle(year, students, (s) => [nameOf.get(s.id) ?? "", ...onRecord(s)].filter(Boolean)));
  }));
  api.post("/zelle", route("save that payment", async (req, res) => {
    const id = String(req.body?.id ?? "");
    try {
      if (req.body?.ignore !== undefined) await ignoreZelle(id, req.body.ignore === true, me(res));
      else {
        const parts = partsSchema.safeParse(req.body?.parts);
        if (!parts.success) return res.status(400).json({ message: "Choose who it's for, and how much." });
        // So a copy of the site on somebody's computer never changes the real sheet.
        if (process.env.NODE_ENV === "development" && !isAccountPreview()) return res.status(400).json({ message: "This only works on the live website." });
        await confirmZelle(id, parts.data, (await source.students(req, res, true, null)).students, me(res));
      }
      res.json({ ok: true });
    } catch (err) {
      if (!(err instanceof CantSave)) throw err;
      res.status(400).json({ message: err.message });
    }
  }));
  api.post("/zelle/to", route("save that", async (req, res) => {
    const to = toSchema.safeParse(req.body);
    if (!to.success) return res.status(400).json({ message: to.error.issues[0].message });
    await saveZelleTo(to.data);
    res.json({ ok: true });
  }));
  api.get("/links", (_req, res) => { res.json(source.links()); });

  api.get("/settings", route("load the settings", async (_req, res) => {
    await freshSettings(0);
    res.json(settingsForAdmin());
  }));
  api.get("/code-uses", route("count how often codes were used", async (_req, res) => res.json(await codeUses(stripe))));
  api.get("/week-counts", route("count sign-ups", async (_req, res) => res.json(stripe && !isAccountPreview() ? await signupCounts(stripe) : {})));
  api.post("/settings/:key", route("save that", async (req, res) => {
    const { key } = req.params;
    if (!isSettingKey(key)) return res.status(404).json({ message: "There's no setting called that." });
    const version = typeof req.body?.version === "string" ? req.body.version : null;
    let value: unknown = null;
    if (req.body?.value === null) {
      if (key !== "staff" && key !== "gallery") return res.status(400).json({ message: "This can't be emptied." });
      if (!version) return res.status(400).json({ message: "This is already the original." });
    } else {
      const parsed = SETTING_SCHEMAS[key].safeParse(req.body?.value);
      if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0].message });
      value = parsed.data;
    }
    const pictures = !value ? [] : key === "staff" ? (value as StaffSetting).flatMap((s) => [...s.teachers, ...s.tas])
      : key === "gallery" ? (value as GallerySetting).photos : [];
    if (pictures.some((p) => p.photo && !isOurImage(p.photo))) return res.status(400).json({ message: "Please upload the picture again." });
    if (key === "camps") {
      await freshSettings(0);
      const camps = value as CampsSetting;
      const before = publicSettings().camps.weeks;
      const gone = before.filter((w) => !camps.weeks.some((n) => n.id === w.id));
      if (gone.length) {
        const { students, sheetLoaded } = await source.students(req, res, true, null);
        const used = gone.find((w) => !sheetLoaded || students.some((s) => s.weeks.some((x) => x.weekId === w.id)));
        if (used) return res.status(400).json({ message: sheetLoaded ? `Students have signed up for ${weekLabel(used)}, so it can't be deleted. Hide it instead.` : "The tracker sheet couldn't be opened to check nobody signed up for that week. Hide it instead." });
      }
      value = {
        ...camps,
        weeks: camps.weeks.map((w) => {
          const old = before.find((b) => b.id === w.id);
          const oldDates = [...(old?.oldDates ?? []), ...(old && !old.name && (old.start !== w.start || old.end !== w.end) ? [{ start: old.start, end: old.end }] : [])];
          return { ...w, oldDates: oldDates.length ? oldDates.slice(-20) : undefined, oldName: old?.oldName ?? (w.name ? undefined : old?.name) };
        }),
      };
    }
    if (key === "camps" && (value as CampsSetting).open) {
      const missing = locationsWithoutForm(value as CampsSetting, allFormLinks());
      if (missing.length) return res.status(400).json({ message: `Add the ${(value as CampsSetting).year} registration form for ${missing.map((l) => l.name).join(" and ")} first, under Forms.` });
    }
    if (key === "forms") {
      await freshSettings(0);
      const forms = value as FormsSetting;
      const { camps } = publicSettings();
      const missing = camps.open ? locationsWithoutForm(camps, forms) : [];
      if (missing.length) return res.status(400).json({ message: `Families are signing up in ${missing[0].name} now, so it needs a registration form.` });
      if (Object.entries(allFormLinks()).some(([year, f]) => f.tracker && !forms[year]?.tracker)) {
        return res.status(400).json({ message: "The tracker sheet can be changed but not removed: families who paid by Zelle or check are only listed there." });
      }
    }
    try {
      await saveSetting(key, value, version, me(res));
    } catch (err) {
      if (!(err instanceof SettingsConflict)) throw err;
      return res.status(409).json({ message: "Someone else just changed this. Reload the page to see their version, then make your change again." });
    }
    if (key === "camps") void updateWeekCounts(stripe);
    if (key === "camps" || key === "forms") expensesSoon();
    res.json({ all: settingsForAdmin(), public: publicSettings() });
  }));
  api.post("/check-form", route("check that form", async (req, res) => {
    const url = String(req.body?.url ?? "");
    if (/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]{20,}/.test(url)) return res.json({ problem: await trackerProblem(url) });
    if (!/^https:\/\/(docs\.google\.com\/forms\/|forms\.gle\/)/.test(url)) return res.status(400).json({ message: "Use a link from Google Forms or Google Sheets." });
    res.json({ problem: await formProblem(url, String(req.body?.form ?? "")) });
  }));

  api.get("/problems", route("load problems", async (_req, res) => res.json(await listProblems())));
  api.post("/problems/:fingerprint", route("save that", async (req, res) => {
    await markProblem(req.params.fingerprint, req.body?.fixed === true);
    res.json({ ok: true });
  }));

  api.get("/admins", route("load admins", async (_req, res) => res.json(await source.admins.list())));
  api.post("/admins", route("save that", async (req, res) => {
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    const remove = req.body?.remove === true;
    if (!EMAIL_PATTERN.test(email) || email.length > 254) return res.status(400).json({ message: "Enter a valid email address." });
    if (remove && email === OWNER_EMAIL) return res.status(400).json({ message: "The workshop's own account always has access." });
    if (remove && email === me(res)) return res.status(400).json({ message: "You can't remove yourself. Ask another admin." });
    await (remove ? source.admins.remove(email) : source.admins.add(email, me(res)));
    res.json(await source.admins.list());
  }));

  const pages = new Set([EVERY_PAGE, ...EDITABLE_PAGES.map((p) => p.path)]);
  const target = z.object({
    page: z.string().refine((p) => pages.has(p), "That page can't be edited."),
    kind: z.enum(["text", "image", "link"]),
    original: z.string().min(1).max(6000),
  });
  api.get("/edits", route("load your changes", async (_req, res) => res.json(await listEdits())));
  api.post("/edits", route("save your change", async (req, res) => {
    const where = target.safeParse(req.body);
    if (!where.success) return res.status(400).json({ message: "That part of the page can't be edited." });
    if (req.body.value === null) {
      await removeEdit(where.data);
      return res.json({ value: null });
    }
    let value = typeof req.body.value === "string" ? req.body.value.trim() : "";
    if (where.data.kind === "text") value = value.replace(/\s+/g, " ");
    if (!value) return res.status(400).json({ message: "This can't be empty." });
    if (value.length > 5000) return res.status(400).json({ message: "That's too long. Keep it under 5,000 characters." });
    if (where.data.kind === "link") {
      const link = safeLink(value);
      if (!link) return res.status(400).json({ message: "Enter a web address or an email address." });
      value = link;
    }
    if (where.data.kind === "image" && !isOurImage(value)) return res.status(400).json({ message: "Please upload the picture again." });
    await saveEdit({ ...where.data, value }, me(res));
    res.json({ value });
  }));
  api.post("/images", express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "8mb" }), route("upload that picture", async (req, res) => {
    const url = Buffer.isBuffer(req.body) ? await saveImage(req.body) : null;
    if (!url) return res.status(400).json({ message: "That file isn't a picture we can use. Try a JPG or PNG." });
    res.json({ url });
  }));

  app.use("/api/admin", api);
}

/** Email of whoever is signed in, for the problem log. */
export const signedInEmail = async (req: Request, res: Response) => (await getParent(req, res))?.email;
