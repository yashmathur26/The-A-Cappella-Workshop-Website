import "./env";
import type { Express, RequestHandler } from "express";
import express from "express";
import { createServer, type Server } from "http";
import Stripe from "stripe";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import fs from "fs";
import path from "path";
import { parse } from "csv-parse/sync";
import { storage } from "./storage";
import { sendRegistrationConfirmationEmail, sendBalanceVerificationCode } from "./brevo";
import { randomInt, randomUUID } from "crypto";
import { insertRegistrationSchema, type Week, visits } from "@shared/schema";
import { DEPOSIT_DOLLARS, describeRule, priceCart } from "@shared/promo";
import { getCampWeekLabel } from "@shared/camp-week-labels";
import { findWeek, isRegistrationOpen, LOCATIONS, weekLabel, weeksFor } from "@shared/site-settings";
import { isWeekClosed } from "@shared/camp-weeks";
import { checkCode } from "./promo-codes";
import { freshSettings, maxFor, settingsLoaded } from "./site-settings";
import { CHECKOUT_MINUTES, startWeekCounts, takeSpots, updateWeekCounts, WeekFull } from "./week-counts";
import { pool, db } from "./db";
import { pickResponseRow, resolveSheetColumns } from "./sheet-csv";
import { computeOutstandingForEmail } from "./balance";
import { getParent, isAdmin, registerAuthRoutes, sameOrigin } from "./auth";
import { registerFormRoutes } from "./form-routes";
import { startFormJobs } from "./form-jobs";
import { registerFindSignup } from "./find-signup";
import { limitEmailsPerVisitor, limitPerVisitor } from "./rate-limit";
import { properName } from "@shared/names";
import { registerParentRoutes } from "./parent-routes";
import { liveAdmin, registerAdminRoutes, signedInEmail } from "./admin-routes";
import { isAccountPreview, previewAdmin, previewEmail, registerPreviewAccounts } from "./preview-accounts";
import { accountsStatus } from "./supabase";
import { justPaidWeeks, registerZelleRoutes, startZelleOrder, zelleTo } from "./zelle";
import { isFreeCheckout, practiceMetadata, saveTestOrder } from "./test-checkout";
import { syncFromCheckout } from "./parent-sync";

const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY, {
      apiVersion: "2025-07-30.basil",
    })
  : null;

if (!stripe) {
  console.warn(
    "STRIPE_SECRET_KEY is not set; payment endpoints will be disabled (local dev mode).",
  );
}

// Ensure data/rosters directory exists
function ensureRosterDirectory() {
  const rosterDir = path.join(process.cwd(), 'data', 'rosters');
  if (!fs.existsSync(rosterDir)) {
    fs.mkdirSync(rosterDir, { recursive: true });
  }
}

// Write roster record to JSONL files
function writeRosterRecord(record: any) {
  ensureRosterDirectory();
  const rosterDir = path.join(process.cwd(), 'data', 'rosters');
  
  // Write to per-week file
  const weekFile = path.join(rosterDir, `${record.week_id}.jsonl`);
  fs.appendFileSync(weekFile, JSON.stringify(record) + '\n', 'utf8');
  
  // Write to global index
  const indexFile = path.join(rosterDir, '_index.jsonl');
  fs.appendFileSync(indexFile, JSON.stringify(record) + '\n', 'utf8');
}

async function initializeDatabase() {
  try {
    // Test database connection (if configured)
    if (pool) {
      const client = await pool.connect();
      client.release();
      console.log('Database initialized successfully');
    } else {
      console.warn('Database not configured; continuing without persistence.');
    }

    // Seed weeks (works for both DB and in-memory storage)
    await storage.seedWeeks();
  } catch (error) {
    console.error('Database initialization error:', error);
    // In local/dev mode we prefer the site to boot even if DB seeding fails.
    // Routes that rely on persistence may be degraded.
  }
}

// Form submissions: session ID -> contact info (from Google Form webhook)
interface FormSubmissionData {
  timestamp: number;
  parentEmail?: string;
  childName?: string;
  parentName?: string;
}
const formSubmissions = new Map<string, FormSubmissionData>();

/** Published CSV URL for the form linked to each location (falls back to GOOGLE_SHEET_CSV_URL). */
function getSheetCsvUrlForLocation(location: string | undefined): string | undefined {
  const loc = (location ?? "").trim();
  const fromEnv: Record<string, string | undefined> = {
    lexington: process.env.GOOGLE_SHEET_CSV_URL_LEXINGTON,
    "newton-wellesley":
      process.env.GOOGLE_SHEET_CSV_URL_NEWTON ??
      process.env.GOOGLE_SHEET_CSV_URL_NEWTON_WAYLAND,
    wayland:
      process.env.GOOGLE_SHEET_CSV_URL_WAYLAND ??
      process.env.GOOGLE_SHEET_CSV_URL_NEWTON_WAYLAND,
  };
  const specific = loc ? fromEnv[loc]?.trim() : undefined;
  if (specific) return specific;
  return process.env.GOOGLE_SHEET_CSV_URL?.trim();
}

// Match by email: when user enters email on site we link sessionId <-> email.
// When webhook arrives with that email we attach the form data to that session.
const sessionIdByEmail = new Map<string, string>();
const pendingByEmail = new Map<string, FormSubmissionData>();
const JUST_SENT_MS = 30 * 60_000;

// Sessions that detected form submission (iframe) but haven't received contact data yet.
// When the webhook arrives we match it to the most recent pending session.
const sessionsAwaitingWebhook = new Map<string, number>(); // sessionId -> timestamp

const adminOnly: RequestHandler = async (req, res, next) => {
  try {
    const parent = await getParent(req, res);
    if (parent && (await isAdmin(parent))) return next();
  } catch (err) {
    console.error("[admin] could not check access:", err instanceof Error ? err.message : err);
  }
  res.status(403).json({ message: "Only camp admins can do this." });
};

export async function registerRoutes(app: Express): Promise<Server> {
  // Initialize database
  await initializeDatabase();

  // Weeks, prices, codes and links come from the admin page.
  await freshSettings();
  app.use("/api", (_req, _res, next) => { void freshSettings().then(() => next(), next); });

  if (isAccountPreview()) {
    registerPreviewAccounts(app);
    registerAdminRoutes(app, previewAdmin(), previewEmail, stripe);
  } else {
    registerAuthRoutes(app);
    registerParentRoutes(app, stripe);
    registerAdminRoutes(app, liveAdmin(stripe), signedInEmail, stripe);
  }
  registerFormRoutes(app);
  // A signed-in parent, or one who just looked up their balance with an emailed code.
  registerZelleRoutes(app, stripe, async (req, res) =>
    emailFromValidToken(req.query.token) ?? (isAccountPreview() ? previewEmail(req) : (await getParent(req, res))?.email));
  registerFindSignup(app, stripe);
  startFormJobs(stripe);
  startWeekCounts(stripe);

  // Get available weeks
  app.get("/api/weeks", async (req, res) => {
    try {
      const weeks = await storage.getWeeks();
      res.json(weeks);
    } catch (error) {
      console.error("Error fetching weeks:", error);
      res.status(500).json({ message: "Failed to fetch weeks" });
    }
  });

  // Register email for this session (so we can match form submission by email — no "Registration ID" field needed)
  app.post("/api/register-form-email", limitPerVisitor(30), express.json(), async (req, res) => {
    try {
      const { sessionId, email } = req.body;
      if (!sessionId || !email || typeof email !== "string") {
        return res.status(400).json({ message: "Session ID and email required" });
      }
      const normalized = email.trim().toLowerCase();
      if (!normalized) return res.status(400).json({ message: "Email required" });
      sessionIdByEmail.set(normalized, sessionId);
      const pending = pendingByEmail.get(normalized);
      // Only straight after the form was sent. Later, knowing an email isn't proof it's theirs.
      if (pending && Date.now() - pending.timestamp < JUST_SENT_MS) {
        formSubmissions.set(sessionId, pending);
        pendingByEmail.delete(normalized);
        console.log(`✅ Matched pending form submission for ${normalized} to session ${sessionId}`);
      }
      res.json({ success: true });
    } catch (error) {
      console.error("Error registering form email:", error);
      res.status(500).json({ message: "Failed to register" });
    }
  });

  // Fetch latest form response from Google Sheet (published CSV) and attach to session.
  //
  // IMPORTANT: Google's published CSV (`pub?output=csv`) is cached server-side for up to
  // 5 minutes (`cache-control: private, max-age=300`). New form submissions may NOT appear
  // in the CSV for several minutes. The Apps Script webhook (docs/google-form-webhook.gs)
  // is the recommended path because it fires instantly on submit and is cache-free; this
  // endpoint exists as a best-effort fallback when the webhook isn't set up.
  app.post("/api/fetch-form-from-sheet", limitPerVisitor(60), express.json(), async (req, res) => {
    try {
      const { sessionId, location, parentEmail: registeredEmailBody } = req.body as {
        sessionId?: string;
        location?: string;
        /** If the user entered parent email on the site, match that row in the sheet (recommended for Newton/Wayland). */
        parentEmail?: string;
      };
      if (!sessionId || typeof sessionId !== "string") {
        return res.status(400).json({ message: "Session ID required" });
      }

      const locTag = typeof location === "string" && location ? location : "(none)";
      const sheetUrl = getSheetCsvUrlForLocation(
        typeof location === "string" ? location : undefined,
      );
      if (!sheetUrl) {
        console.error(
          `[sheet ${locTag}] No CSV URL configured. Set GOOGLE_SHEET_CSV_URL or GOOGLE_SHEET_CSV_URL_${(location ?? "").toUpperCase()} in env.`,
        );
        return res.status(503).json({ message: "Form sheet not configured" });
      }

      // Cache-bust attempt + explicit no-cache headers. Google's CDN often ignores arbitrary
      // query params, but combining timestamp + cookie reset + Pragma headers can occasionally
      // squeeze a fresh response out, especially right after a publish edit.
      const bustedUrl =
        sheetUrl + (sheetUrl.includes("?") ? "&" : "?") + `_=${Date.now()}`;
      const response = await fetch(bustedUrl, {
        headers: {
          "User-Agent": "A-Cappella-Workshop/1",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Pragma: "no-cache",
        },
        // @ts-ignore — node fetch supports `cache` in newer versions and ignores it otherwise
        cache: "no-store",
      });
      if (!response.ok) {
        console.error(
          `[sheet ${locTag}] CSV fetch failed: ${response.status} ${response.statusText} (url: ${sheetUrl})`,
        );
        return res.status(502).json({ message: "Could not load form responses" });
      }

      let text = await response.text();
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // strip BOM if present
      const rows = parse(text, { skip_empty_lines: true, relax_column_count: true, trim: true }) as string[][];
      if (!rows.length || rows.length < 2) {
        console.warn(`[sheet ${locTag}] CSV parsed but has <2 rows (rows=${rows.length}).`);
        return res.status(404).json({ message: "No form responses in sheet" });
      }

      const headerRow = rows[0].map((c) => String(c).trim());
      const { parentEmailCol, childNameCol, parentNameCol, sessionIdCol, timestampCol } =
        resolveSheetColumns(headerRow);

      if (parentEmailCol < 0) {
        console.error(
          `[sheet ${locTag}] Missing parent/guardian email column. Headers: ${JSON.stringify(headerRow)}`,
        );
        return res.status(502).json({ message: "Sheet format unexpected" });
      }

      const registeredEmail =
        typeof registeredEmailBody === "string" ? registeredEmailBody : undefined;

      // Useful debug log per-attempt (visible in Replit/Railway logs):
      const lastRow = rows[rows.length - 1] ?? [];
      const lastTs = timestampCol >= 0 ? lastRow[timestampCol] ?? "" : "";
      const lastEmail = parentEmailCol >= 0 ? lastRow[parentEmailCol] ?? "" : "";
      console.log(
        `[sheet ${locTag}] fetch session=${sessionId.slice(0, 8)} email=${registeredEmail || "(none)"} rows=${rows.length} cols={ts:${timestampCol},email:${parentEmailCol},child:${childNameCol},parent:${parentNameCol},sid:${sessionIdCol}} lastRow={ts:"${lastTs}",email:"${lastEmail}"}`,
      );

      const dataRow = pickResponseRow(
        rows,
        sessionId,
        sessionIdCol,
        registeredEmail,
        parentEmailCol,
        timestampCol,
        // Google's CSV can be 5 minutes behind. Much older rows aren't this visitor's own.
        JUST_SENT_MS / 1000,
      );
      if (!dataRow) {
        console.warn(
          `[sheet ${locTag}] No matching row picked (session=${sessionId.slice(0, 8)}, email=${registeredEmail || "(none)"}). This is normal if the form was just submitted — Google's CSV cache is up to 5 min behind.`,
        );
        return res.status(404).json({ message: "No matching form response found" });
      }
      const parentEmail = (dataRow[parentEmailCol] ?? "").trim();
      if (!parentEmail) {
        console.warn(`[sheet ${locTag}] Picked row has empty parent email cell.`);
        return res.status(404).json({ message: "No parent email in latest response" });
      }

      const childName = properName(childNameCol >= 0 ? dataRow[childNameCol] ?? "" : "");
      const parentName = (parentNameCol >= 0 ? dataRow[parentNameCol] ?? "" : "").trim();

      const data: FormSubmissionData = {
        timestamp: Date.now(),
        parentEmail,
        ...(childName && { childName }),
        ...(parentName && { parentName }),
      };
      formSubmissions.set(sessionId, data);
      sessionsAwaitingWebhook.delete(sessionId);
      console.log(
        `[sheet ${locTag}] ✅ Matched row for session=${sessionId.slice(0, 8)} email=${parentEmail}${childName ? " child=" + childName : ""}`,
      );

      res.json({ parentEmail, childName: childName || null, parentName: parentName || null });
    } catch (error) {
      console.error("Error fetching form from sheet:", error);
      res.status(500).json({ message: "Failed to load form response" });
    }
  });

  // Diagnostic endpoint: fetch the configured CSV for a location and return parsed
  // metadata (URL, status, headers, last 3 rows). Use this when auto-fill seems
  // broken to verify the sheet/column mapping. Hit:
  //   GET /api/sheet-diagnostic?location=lexington (signed in as an admin: it shows families' details)
  app.get("/api/sheet-diagnostic", adminOnly, async (req, res) => {
    try {
      const location = typeof req.query.location === "string" ? req.query.location : undefined;
      const sheetUrl = getSheetCsvUrlForLocation(location);
      if (!sheetUrl) {
        return res.status(503).json({
          ok: false,
          location: location ?? "(none)",
          error: `No CSV URL configured. Set GOOGLE_SHEET_CSV_URL or GOOGLE_SHEET_CSV_URL_${(location ?? "").toUpperCase()} in env.`,
        });
      }
      const bustedUrl =
        sheetUrl + (sheetUrl.includes("?") ? "&" : "?") + `_=${Date.now()}`;
      const r = await fetch(bustedUrl, {
        headers: {
          "User-Agent": "A-Cappella-Workshop/1",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Pragma: "no-cache",
        },
        // @ts-ignore
        cache: "no-store",
      });
      if (!r.ok) {
        return res.status(502).json({
          ok: false,
          location,
          sheetUrl,
          status: r.status,
          statusText: r.statusText,
        });
      }
      let text = await r.text();
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      const rows = parse(text, {
        skip_empty_lines: true,
        relax_column_count: true,
        trim: true,
      }) as string[][];
      const headerRow = (rows[0] ?? []).map((c) => String(c).trim());
      const cols = resolveSheetColumns(headerRow);
      const lastN = rows.slice(Math.max(1, rows.length - 3));
      return res.json({
        ok: true,
        location,
        sheetUrl,
        cacheControl: r.headers.get("cache-control"),
        date: r.headers.get("date"),
        rowCount: rows.length,
        headers: headerRow,
        resolvedColumns: cols,
        lastRows: lastN.map((row) => ({
          timestamp: cols.timestampCol >= 0 ? row[cols.timestampCol] ?? "" : "",
          parentEmail: cols.parentEmailCol >= 0 ? row[cols.parentEmailCol] ?? "" : "",
          childName: cols.childNameCol >= 0 ? row[cols.childNameCol] ?? "" : "",
          parentName: cols.parentNameCol >= 0 ? row[cols.parentNameCol] ?? "" : "",
        })),
        note: "Google's published CSV is cached up to ~5 min. If a recent submission isn't in lastRows, that's the cache; webhook is the cure.",
      });
    } catch (error) {
      console.error("sheet-diagnostic error:", error);
      return res.status(500).json({ ok: false, error: String((error as Error)?.message ?? error) });
    }
  });

  // Normalize Typeform webhook payload to our shape { parentEmail?, childName?, parentName? }
  // Match by question title (same as Google form: "Parent/guardian email:", "Student name:", "Parent/guardian name:")
  function parseTypeformPayload(body: any): FormSubmissionData | null {
    if (body?.event_type !== "form_response" || !body?.form_response) return null;
    const fr = body.form_response;
    const definition = fr?.definition;
    const answers = fr?.answers;
    if (!definition?.fields || !Array.isArray(answers)) return null;

    const fieldIdToTitle = new Map<string, string>();
    for (const f of definition.fields) {
      if (f.id && f.title) fieldIdToTitle.set(f.id, String(f.title).trim());
    }

    let parentEmail: string | undefined;
    let childName: string | undefined;
    let parentName: string | undefined;

    const parentEmailTitles = ["Parent/guardian email:", "Parent/guardian email"];
    const childNameTitles = ["Student name:", "Student name"];
    const parentNameTitles = ["Parent/guardian name:", "Parent/guardian name"];

    for (const a of answers) {
      const fieldId = a?.field?.id;
      const title = fieldId ? fieldIdToTitle.get(fieldId) : "";
      if (!title) continue;

      const match = (list: string[]) => list.some((t) => title === t || title.startsWith(t));
      const text = (a.text ?? a.email ?? (a.choice && a.choice.label) ?? "").trim();
      if (match(parentEmailTitles)) parentEmail = (a.email || a.text || "").trim();
      else if (match(childNameTitles)) childName = text || (a.choice && a.choice.label) || "";
      else if (match(parentNameTitles)) parentName = text || (a.choice && a.choice.label) || "";
    }

    if (!parentEmail) return null;
    return {
      timestamp: Date.now(),
      parentEmail: parentEmail.trim(),
      ...(childName && { childName: childName.trim() }),
      ...(parentName && { parentName: parentName.trim() }),
    };
  }

  // Typeform webhook (same storage as form submission; point Typeform at this URL)
  app.post("/api/typeform-webhook", express.json(), async (req, res) => {
    try {
      const parsed = parseTypeformPayload(req.body);
      if (!parsed) {
        return res.status(400).json({ message: "Invalid Typeform payload or missing parent email" });
      }
      const email = (parsed.parentEmail ?? "").toLowerCase();
      const targetSessionId = email ? sessionIdByEmail.get(email) : null;
      if (targetSessionId) {
        formSubmissions.set(targetSessionId, parsed);
        sessionIdByEmail.delete(email);
        sessionsAwaitingWebhook.delete(targetSessionId);
        console.log(`✅ Typeform submitted for session: ${targetSessionId} (${email})`);
      } else if (email) {
        // Store keyed by exact email; attached to a session only when that same
        // email is registered on the site (identity-safe, never by recency).
        pruneStaleAwaitingSessions();
        pendingByEmail.set(email, parsed);
        console.log(`✅ Typeform submission stored for email (waiting for site): ${email}`);
      }
      res.status(200).send();
    } catch (error) {
      console.error("Error recording Typeform submission:", error);
      res.status(500).json({ message: "Failed to record form submission" });
    }
  });

  // Clean up stale "awaiting webhook" entries. We intentionally do NOT attach a
  // webhook to "the most recent waiting session" anymore — that matched by
  // recency, not identity, and could hand one family's info to another family
  // when two people submitted at the same time. Webhooks are matched only by
  // exact email (sessionIdByEmail) or by sessionId, both of which are identity-safe.
  function pruneStaleAwaitingSessions(): void {
    const cutoff = Date.now() - 120_000; // 2 minute window
    const toDelete: string[] = [];
    sessionsAwaitingWebhook.forEach((ts, sid) => {
      if (ts <= cutoff) toDelete.push(sid);
    });
    toDelete.forEach((sid) => sessionsAwaitingWebhook.delete(sid));
  }

  // Form submission webhook: Google (Apps Script) or Typeform or iframe detection (sessionId only)
  app.post("/api/google-form-submitted", express.json(), async (req, res) => {
    try {
      const body = req.body;

      // Case 1: Iframe detection — client sends { sessionId } with no contact data.
      // Mark this session as "waiting for webhook data" so when the webhook arrives we can match.
      if (body.sessionId && !body.parentEmail && !body.event_type) {
        sessionsAwaitingWebhook.set(body.sessionId, Date.now());
        // Store a bare entry so check-form-status returns submitted=true. We do
        // NOT attach any pending webhook data here — pending entries are keyed by
        // email and only attach when that same email is registered on the site
        // (see /api/register-form-email). Matching by recency leaked other
        // families' contact info, so it has been removed.
        if (!formSubmissions.has(body.sessionId)) {
          formSubmissions.set(body.sessionId, { timestamp: Date.now() });
        }
        return res.json({ success: true, message: "Session registered for webhook matching" });
      }

      // Case 2: Typeform payload
      let data: FormSubmissionData;
      let parentEmailRaw: string | undefined;

      if (body?.event_type === "form_response") {
        const parsed = parseTypeformPayload(body);
        if (!parsed) {
          return res.status(400).json({ message: "Invalid Typeform payload or missing parent email" });
        }
        data = parsed;
        parentEmailRaw = parsed.parentEmail;
      } else {
        // Case 3: Google Apps Script payload { parentEmail, childName, parentName }
        const { parentEmail, childName, parentName } = body;
        parentEmailRaw = parentEmail != null ? String(parentEmail).trim() : undefined;
        data = {
          timestamp: Date.now(),
          ...(parentEmail != null && parentEmail !== "" && { parentEmail: String(parentEmail).trim() }),
          ...(childName != null && childName !== "" && { childName: String(childName).trim() }),
          ...(parentName != null && parentName !== "" && { parentName: String(parentName).trim() }),
        };
      }

      const email = (parentEmailRaw ?? "").toLowerCase();

      // Try to match: by sessionId, by email registration, by waiting session, or store pending
      const targetSessionId = body.sessionId || (email ? sessionIdByEmail.get(email) : null);
      if (targetSessionId) {
        formSubmissions.set(targetSessionId, data);
        if (email) sessionIdByEmail.delete(email);
        sessionsAwaitingWebhook.delete(targetSessionId);
        console.log(`✅ Form submitted for session: ${targetSessionId} (${email})`);
      } else if (email) {
        // Store keyed by exact email; attached to a session only when that same
        // email is registered on the site (identity-safe, never by recency).
        pruneStaleAwaitingSessions();
        pendingByEmail.set(email, data);
        console.log(`✅ Form submission stored for email (waiting for site): ${email}`);
      } else {
        return res.status(400).json({ message: "Provide sessionId or parentEmail so we can match your submission" });
      }

      res.json({ success: true, message: "Form submission recorded" });
    } catch (error) {
      console.error("Error recording form submission:", error);
      res.status(500).json({ message: "Failed to record form submission" });
    }
  });

  // Check if form has been submitted for a session (returns contact info when from webhook)
  app.get("/api/check-form-status/:sessionId", async (req, res) => {
    try {
      const { sessionId } = req.params;
      const data = formSubmissions.get(sessionId);

      // NOTE: we no longer "late-match" a pending webhook to this session by
      // recency — that handed one family's contact info to another. Contact data
      // is only ever attached to a session by an exact email or sessionId match.

      const submitted = !!data;
      res.json({
        submitted,
        timestamp: data?.timestamp ?? null,
        parentEmail: data?.parentEmail ?? null,
        childName: data?.childName ? properName(data.childName) : null,
        parentName: data?.parentName ?? null,
      });
    } catch (error) {
      console.error("Error checking form status:", error);
      res.status(500).json({ message: "Failed to check form status" });
    }
  });

  // Look up a promo, parent or staff code. The list itself is never sent out.
  const codeLimit = limitPerVisitor(40);
  app.post("/api/validate-referral-code", codeLimit, express.json(), async (req, res) => {
    try {
      const typed = String(req.body?.code ?? "").trim().slice(0, 40);
      if (!typed) return res.status(400).json({ message: "Code is required" });
      const result = await checkCode(stripe, typed);
      // Leaves a trail for "my promo code didn't work" reports.
      console.log(`[promo] attempt code="${typed}" -> ${result.valid ? `valid (${describeRule(result.code)})` : result.message}`);
      if (!result.valid) return res.json(result);
      const { code, off, amount, on, weeks } = result.code;
      res.json({ valid: true, code: { code, off, amount, on, weeks }, usesLeft: result.usesLeft });
    } catch (error) {
      console.error("Error validating code:", error);
      res.status(500).json({ message: "Failed to validate code" });
    }
  });

  // Create checkout session. Paying for camp needs an account.
  app.post("/api/create-checkout-session", express.json(), async (req, res) => {
    try {
      if (!stripe) {
        return res.status(501).json({
          message:
            "Payments are disabled because STRIPE_SECRET_KEY is not set on the server.",
        });
      }

      await freshSettings(2_000);
      if (!settingsLoaded()) {
        return res.status(503).json({ message: "Checkout isn't available right now. Please try again in a few minutes." });
      }

      const { cartItems, parentEmail: formEmail } = req.body;
      const childName = properName(String(req.body.childName ?? "").slice(0, 100));
      const parentName = String(req.body.parentName ?? "").trim().slice(0, 100);
      
      if (!cartItems || !Array.isArray(cartItems) || cartItems.length === 0) {
        return res.status(400).json({ message: "Cart items are required" });
      }

      if (!formEmail || !childName) {
        return res.status(400).json({ message: "Email and student name are required" });
      }

      // Registrations belong to an account, and are looked up by its verified
      // email, so that email wins over whatever was typed on the form.
      let parentEmail: string = formEmail;
      let parentId = "";
      let accountName = "";
      if ((await accountsStatus()).configured) {
        const parent = await getParent(req, res);
        if (!parent) {
          return res.status(401).json({ code: "AUTH_REQUIRED", message: "Please sign in to finish registering." });
        }
        parentEmail = parent.email;
        parentId = parent.id;
        accountName = parent.name ?? "";
      } else if (process.env.NODE_ENV === "production") {
        return res.status(503).json({ message: "Sign-in is unavailable right now, so you can't check out. Please try again in a few minutes." });
      }
      const typedEmail = String(formEmail).trim().toLowerCase();

      // The browser says which weeks; everything else, prices included, is
      // looked up here.
      if (!isRegistrationOpen()) {
        return res.status(400).json({ message: "Registration isn't open yet." });
      }
      const weekIds: string[] = cartItems.map((item: any) => String(item?.weekId ?? ""));
      const cartWeeks = weekIds.map((id) => findWeek(id));
      const location = LOCATIONS.find((l) => l.id === cartWeeks[0]?.location);
      const onSale = new Map((location ? weeksFor(location.id) : []).map((w) => [w.id, w]));
      if (!location || new Set(weekIds).size !== weekIds.length || !weekIds.every((id) => onSale.has(id))) {
        return res.status(400).json({ message: "One of the weeks in your cart is no longer available. Please remove it and choose again." });
      }
      const unavailable = weekIds.map((id) => onSale.get(id)!).find((w) => w.status === "full" || isWeekClosed(w.id));
      if (unavailable) {
        return res.status(400).json({
          message: `${weekLabel(unavailable)} ${unavailable.status === "full" ? "is full" : "has already started"}. Please remove it from your cart.`,
        });
      }

      const lines = weekIds.map((weekId, i) => {
        const week = onSale.get(weekId)!;
        // A free week has no deposit to take.
        const paymentType = cartItems[i].paymentType === "deposit" && week.price > 0 ? ("deposit" as const) : ("full" as const);
        return { weekId, paymentType, label: weekLabel(week), pretend: week.pretend === true, fullPrice: week.price, price: paymentType === "deposit" ? DEPOSIT_DOLLARS : week.price };
      });

      // promoCode and referralCode are what pages opened before an update send.
      const typedCode = String(req.body.code || req.body.referralCode || req.body.promoCode || "").trim();
      const checked = typedCode ? await checkCode(stripe, typedCode) : null;
      if (checked && !checked.valid) return res.status(400).json({ message: checked.message });
      const code = checked?.valid ? checked.code : null;
      const { prices, saved, problem } = priceCart(lines, code);
      if (code && problem) {
        return res.status(400).json({
          message: problem === "deposit" ? "This code only applies to full payments, not deposits." : "This code doesn't work for the weeks in your cart.",
        });
      }
      const appliedCode = code?.code ?? "";
      const discountCents = Math.round(saved * 100);
      const locationName = location.name;

      // Get the host for redirect URLs
      const protocol = req.get('x-forwarded-proto') || (req.secure ? 'https' : 'http');
      const host = `${protocol}://${req.get('host')}`;

      const lineItems = lines.map((line, index) => {
        const isDeposit = line.paymentType === "deposit";
        const codeSuffix = appliedCode && index === 0 ? ` — CODE: ${appliedCode}` : "";
        const base = `${childName} - ${locationName} - ${line.label}`;
        return {
          price_data: {
            currency: 'usd',
            product_data: {
              name: `${base} ${isDeposit ? "(Deposit)" : "(Full Payment)"}${codeSuffix}`,
              description: `${base} ${isDeposit ? `$${DEPOSIT_DOLLARS} deposit payment` : "Full payment"}${codeSuffix}`,
            },
            unit_amount: line.pretend ? 0 : Math.round(prices[index] * 100),
          },
          quantity: 1,
        };
      });

      const weekAmounts = prices.map((price) => Math.round(price * 100));
      const cartTotal = lineItems.reduce((sum, line) => sum + line.price_data.unit_amount, 0) / 100;
      const spots = { weekIds, email: parentEmail, childName };

      // Zelle instead of a card: no fee, and a page that says what to send and what to write.
      if (req.body.payWith === "zelle") {
        if (!(await zelleTo())) return res.status(400).json({ message: "Zelle isn't available right now. Please pay by card, or email theacappellaworkshop@gmail.com." });
        const practice = lines.some((line) => line.pretend);
        if (practice && !lines.every((line) => line.pretend)) return res.status(400).json({ message: "Please pay for practice weeks separately." });
        if (!practice && cartTotal <= 0) return res.status(400).json({ message: "There's nothing to pay. Choose Card to finish." });
        const zelleId = await takeSpots(stripe, spots, () => startZelleOrder({
          emails: [parentEmail, typedEmail], parents: [parentName, accountName].filter(Boolean), childName, promo: appliedCode, balance: false, practice,
          weeks: lines.map((line, i) => ({ weekId: line.weekId, label: line.label, childName, cents: Math.round(prices[i] * 100), full: line.paymentType === "full" })).filter((w) => w.cents > 0),
        }));
        return res.json({ url: `${host}/pay-zelle?id=${zelleId}` });
      }

      // Stripe takes nothing, or at least 50 cents.
      if (cartTotal > 0 && cartTotal < 0.5) {
        return res.status(400).json({ message: "This total is too small to pay by card. Please email theacappellaworkshop@gmail.com." });
      }
      const processingFee = Math.round(cartTotal * 0.036 * 100);

      if (processingFee > 0) {
        lineItems.push({
          price_data: {
            currency: 'usd',
            product_data: {
              name: 'Processing Fee (3.6%)',
              description: 'Only added to card payments',
            },
            unit_amount: processingFee,
          },
          quantity: 1,
        });
      }

      let cancelUrl = `${host}/camp-registration`;
      if (location.id === 'newton-wellesley') {
        cancelUrl = `${host}/newton/register`;
      } else if (location.id === 'wayland') {
        cancelUrl = `${host}/wayland/register`;
      }

      // Stripe allows 500 characters here; labels can always be looked up again.
      const itemsJson = (labels: boolean) => JSON.stringify(lines.map((line) => ({
        week_id: line.weekId,
        ...(labels && { week_label: line.label, student_name: childName }),
        payment_type: line.paymentType,
      })));

      const metadata = {
        parentEmail,
        ...(parentId && { parentId }),
        ...(parentId && typedEmail !== parentEmail && { formEmail: typedEmail.slice(0, 254) }),
        childName,
        parentName,
        locationName,
        items_json: itemsJson(true).length <= 500 ? itemsJson(true) : itemsJson(false),
        // Each week's full price today, so changing it later doesn't change what this family owes.
        prices_json: JSON.stringify(lines.map((line) => line.fullPrice)),
        promoCode: appliedCode,
        appliedCode,
        codeType: code?.group ?? '',
        // Read when working out what's still owed, so only when it belongs to one full payment.
        discountCents: discountCents > 0 && lines.length === 1 && lines[0].paymentType === 'full' ? String(discountCents) : '',
        ...practiceMetadata(weekAmounts, lines.map((line) => line.pretend)),
      };
      // Local testing: record the order and skip Stripe altogether.
      if (isFreeCheckout()) {
        const order = await takeSpots(stripe, spots, async () => saveTestOrder(metadata, weekAmounts));
        await syncFromCheckout(stripe, order);
        void updateWeekCounts(stripe);
        return res.json({ url: `${host}/success?ok=1` });
      }

      const payments = stripe;
      const session = await takeSpots(payments, spots, () => payments.checkout.sessions.create({
        // A limited week's spot is held while they pay, so not for a whole day.
        ...(weekIds.some((id) => maxFor(id) !== null) && { expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60 }),
        payment_method_types: ['card'],
        line_items: lineItems,
        mode: 'payment',
        success_url: `${host}/success?session_id={CHECKOUT_SESSION_ID}&ok=1`,
        cancel_url: cancelUrl,
        customer_email: parentEmail,
        custom_fields: [
          {
            key: 'child_name',
            label: { type: 'custom', custom: 'Student name' },
            type: 'text',
            optional: true,
            text: { default_value: childName },
          },
        ],
        metadata,
      }));

      res.json({ url: session.url });
    } catch (error) {
      if (error instanceof WeekFull) {
        const name = weekLabel(findWeek(error.weekId)!);
        return res.status(400).json({
          message: error.waiting
            ? `The last spot in ${name} is being held for a family who is paying now. Please try again later, or choose another week.`
            : `${name} is full. Please remove it from your cart.`,
        });
      }
      console.error("Error creating checkout session:", error);
      res.status(500).json({ message: "Failed to create checkout session" });
    }
  });

  // Payment status check (for polling after checkout)
  app.get("/api/payment-status/:sessionId", async (req, res) => {
    try {
      if (!stripe) {
        return res.status(501).json({ message: "Payments are disabled" });
      }
      const sessionId = req.params.sessionId;
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      res.json({
        status: session.payment_status,
        sessionStatus: session.status,
        paymentIntent: session.payment_intent,
      });
    } catch (error: any) {
      console.error("Error checking payment status:", error);
      res.status(500).json({ message: error?.message || "Error checking payment status" });
    }
  });

  // --- Email verification for the balance page ---------------------------
  // A parent must prove they control the email before any balance / child info
  // is shown: enter email -> we email a 6-digit code -> verify -> receive a
  // short-lived token that authorizes viewing the balance and starting checkout.
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const CODE_TTL_MS = 10 * 60 * 1000; // 10 min
  const TOKEN_TTL_MS = 30 * 60 * 1000; // 30 min
  const MAX_CODE_ATTEMPTS = 5;
  const balanceCodes = new Map<string, { code: string; expiresAt: number; attempts: number; lastSentAt: number }>();
  const codesSent = new Map<string, number[]>();
  const balanceTokens = new Map<string, { email: string; expiresAt: number }>();

  const emailFromValidToken = (token: unknown): string | null => {
    if (typeof token !== "string" || !token) return null;
    const entry = balanceTokens.get(token);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      balanceTokens.delete(token);
      return null;
    }
    return entry.email;
  };

  // Step 1: request a verification code. Only emails with an actual record get a
  // code emailed (so we don't blast codes to arbitrary addresses).
  app.post("/api/balance/send-code", limitEmailsPerVisitor, express.json(), async (req, res) => {
    try {
      if (!stripe) {
        return res.status(501).json({ message: "Balance lookup is unavailable (Stripe not configured)." });
      }
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      if (!EMAIL_RE.test(email)) {
        return res.status(400).json({ message: "Please enter a valid email address" });
      }

      // Light resend throttle.
      const existing = balanceCodes.get(email);
      if (existing && Date.now() - existing.lastSentAt < 20_000) {
        return res.json({ sent: true, throttled: true });
      }
      // Each new code brings 5 more guesses, so codes are limited too.
      const recent = (codesSent.get(email) ?? []).filter((t) => Date.now() - t < 60 * 60_000);
      if (recent.length >= 6) {
        return res.status(429).json({ message: "Too many codes requested. Please wait an hour, or write to theacappellaworkshop@gmail.com." });
      }
      codesSent.set(email, [...recent, Date.now()]);

      // Always send a code to any valid email. Whether the email actually has a
      // registration is checked AFTER the code is verified (in verify-code), so
      // we never reveal registration status to someone who can't read the inbox.
      const code = String(randomInt(100000, 1000000));
      balanceCodes.set(email, {
        code,
        expiresAt: Date.now() + CODE_TTL_MS,
        attempts: 0,
        lastSentAt: Date.now(),
      });
      const sent = await sendBalanceVerificationCode(email, code);
      if (!sent) {
        return res.status(502).json({
          found: true,
          sent: false,
          message: "We couldn't send the verification email. Please contact theacappellaworkshop@gmail.com.",
        });
      }
      res.json({ found: true, sent: true });
    } catch (error) {
      console.error("Error sending balance code:", error);
      res.status(500).json({ message: "Failed to send verification code" });
    }
  });

  // Step 2: verify the code. On success, returns the FULL balance summary
  // (including the child's full name — safe now that the caller proved they
  // control the email) and a short-lived token used to authorize checkout.
  app.post("/api/balance/verify-code", limitPerVisitor(30), express.json(), async (req, res) => {
    try {
      if (!stripe) {
        return res.status(501).json({ message: "Balance lookup is unavailable (Stripe not configured)." });
      }
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
      if (!EMAIL_RE.test(email) || !/^\d{6}$/.test(code)) {
        return res.status(400).json({ message: "Enter the 6-digit code from your email." });
      }

      const entry = balanceCodes.get(email);
      if (!entry || Date.now() > entry.expiresAt) {
        balanceCodes.delete(email);
        return res.status(400).json({ message: "That code has expired. Request a new one." });
      }
      if (entry.attempts >= MAX_CODE_ATTEMPTS) {
        balanceCodes.delete(email);
        return res.status(429).json({ message: "Too many attempts. Request a new code." });
      }
      if (entry.code !== code) {
        entry.attempts += 1;
        return res.status(400).json({ message: "Incorrect code. Please try again." });
      }

      balanceCodes.delete(email);

      const result = await computeOutstandingForEmail(stripe, email);
      // Double-check an actual registration still exists before revealing a card.
      const hasRegistration =
        result.studentName.trim() !== "" ||
        result.items.length > 0 ||
        result.history.length > 0;
      if (!hasRegistration) {
        return res.json({ found: false });
      }

      const token = randomUUID();
      balanceTokens.set(token, { email, expiresAt: Date.now() + TOKEN_TTL_MS });
      // Full studentName — the emailed-code step proved they own this email.
      res.json({ token, summary: result });
    } catch (error) {
      console.error("Error verifying balance code:", error);
      res.status(500).json({ message: "Failed to verify code" });
    }
  });

  // Admin bypass: look up any email's balance without the code step. Gated by a
  // secret ADMIN_BALANCE_KEY (set in the environment); the admin link is
  // /pay-balance?admin=<ADMIN_BALANCE_KEY>. Also issues a token so the admin can
  // start a checkout if needed.
  app.get("/api/balance/admin-summary", limitPerVisitor(30), async (req, res) => {
    try {
      if (!stripe) {
        return res.status(501).json({ message: "Balance lookup is unavailable (Stripe not configured)." });
      }
      const adminKey = process.env.ADMIN_BALANCE_KEY;
      const key = typeof req.query.key === "string" ? req.query.key : "";
      if (!adminKey || key !== adminKey) {
        return res.status(401).json({ message: "Unauthorized" });
      }
      const email = typeof req.query.email === "string" ? req.query.email.trim().toLowerCase() : "";
      if (!EMAIL_RE.test(email)) {
        return res.status(400).json({ message: "Please provide a valid email" });
      }
      const result = await computeOutstandingForEmail(stripe, email);
      const token = randomUUID();
      balanceTokens.set(token, { email, expiresAt: Date.now() + TOKEN_TTL_MS });
      res.json({ token, summary: result });
    } catch (error) {
      console.error("Error in admin balance summary:", error);
      res.status(500).json({ message: "Failed to look up balance" });
    }
  });

  // Outstanding deposit balances for a parent email (used by /pay-balance page).
  // Requires a valid verification token (see /api/balance/verify-code) so child
  // info and amounts are never exposed to an unverified caller.
  app.get("/api/balance-summary", async (req, res) => {
    try {
      if (!stripe) {
        return res.status(501).json({
          message: "Balance lookup is unavailable because STRIPE_SECRET_KEY is not set.",
        });
      }
      const tokenEmail = emailFromValidToken(req.query.token);
      if (!tokenEmail) {
        return res.status(401).json({ message: "Verification required" });
      }

      const result = await computeOutstandingForEmail(stripe, tokenEmail);
      // Full child name is fine here: a valid token means the caller already
      // proved (via the emailed code) that they control this email.
      res.json(result);
    } catch (error) {
      console.error("Error fetching balance summary:", error);
      res.status(500).json({ message: "Failed to look up balance" });
    }
  });

  // Create Stripe Checkout for remaining deposit balance(s).
  app.post("/api/balance-checkout", sameOrigin, express.json(), async (req, res) => {
    try {
      if (!stripe) {
        return res.status(501).json({
          message: "Payments are disabled because STRIPE_SECRET_KEY is not set on the server.",
        });
      }

      const { token, itemIds, weekIds, registrationIds } = req.body as {
        token?: string;
        itemIds?: string[]; // preferred: "<child>::<weekId>" ids from the summary
        weekIds?: string[];
        registrationIds?: string[]; // legacy field; treated as weekIds
      };

      // The email comes from the verification token, not the client — a caller
      // can only pay for the email they actually verified.
      // Without a token, a signed-in parent pays for their own account's email.
      const parent = token ? null : await getParent(req, res);
      const email = parent?.email ?? emailFromValidToken(token);
      if (!email) {
        return res.status(401).json({ message: "Verification required. Please look up your balance again." });
      }

      // Recompute authoritatively from Stripe + the tracker sheet — never trust
      // client-supplied amounts.
      const summary = await computeOutstandingForEmail(stripe, email);
      let toPay = summary.items;

      // Prefer per-registration ids so paying one child's balance never sweeps in
      // a sibling enrolled in the same week. Fall back to weekIds for old clients.
      if (Array.isArray(itemIds) && itemIds.length > 0) {
        const idSet = new Set(itemIds);
        toPay = toPay.filter((i) => idSet.has(i.id));
      } else {
        const requestedWeeks = weekIds ?? registrationIds;
        if (Array.isArray(requestedWeeks) && requestedWeeks.length > 0) {
          const weekSet = new Set(requestedWeeks);
          toPay = toPay.filter((i) => weekSet.has(i.weekId));
        }
      }

      if (toPay.length === 0) {
        if ((await justPaidWeeks(email.toLowerCase()).catch(() => [])).length) {
          return res.status(409).json({ message: "We're still adding your last payment. Please try again in a minute." });
        }
        return res.status(404).json({
          message:
            "No outstanding balance found for this email. If you already paid in full, you're all set!",
        });
      }

      const childName = summary.studentName || "Student";
      const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [];
      const balanceItems: Array<{
        registration_id: string;
        week_id: string;
        child_name: string;
        balance_cents: number;
      }> = [];
      const practice: boolean[] = [];

      for (const item of toPay) {
        const balance = item.balanceDueCents;
        if (balance <= 0) continue;

        const itemChild = item.studentName || childName;
        lineItems.push({
          price_data: {
            currency: "usd",
            product_data: {
              name: `${itemChild} — ${item.locationName} — ${item.weekLabel} (Final Payment)`,
              description: `Remaining balance after $${(item.depositPaidCents / 100).toFixed(2)} deposit`,
            },
            unit_amount: item.practice ? 0 : balance,
          },
          quantity: 1,
        });

        balanceItems.push({
          registration_id: "",
          week_id: item.weekId,
          child_name: itemChild,
          balance_cents: balance,
        });
        practice.push(item.practice === true);
      }

      if (lineItems.length === 0) {
        return res.status(404).json({ message: "No outstanding balance to pay" });
      }

      if (req.body.payWith === "zelle") {
        if (!(await zelleTo())) return res.status(400).json({ message: "Zelle isn't available right now. Please pay by card, or email theacappellaworkshop@gmail.com." });
        if (practice.some(Boolean) && !practice.every(Boolean)) return res.status(400).json({ message: "Please pay for practice weeks separately." });
        const zelleId = await startZelleOrder({
          emails: [email], parents: [parent?.name ?? ""].filter(Boolean), childName: balanceItems[0].child_name, promo: "", balance: true, practice: practice.some(Boolean),
          weeks: balanceItems.map((item) => ({ weekId: item.week_id, label: getCampWeekLabel(item.week_id), childName: item.child_name, cents: item.balance_cents, full: true })),
        });
        return res.json({ url: `${req.get("x-forwarded-proto") || (req.secure ? "https" : "http")}://${req.get("host")}/pay-zelle?id=${zelleId}` });
      }

      const subtotalCents = balanceItems.reduce((sum, item, i) => sum + (practice[i] ? 0 : item.balance_cents), 0);
      const processingFee = Math.round(subtotalCents * 0.036);

      if (processingFee > 0) {
        lineItems.push({
          price_data: {
            currency: "usd",
            product_data: {
              name: "Processing Fee (3.6%)",
              description: "Only added to card payments",
            },
            unit_amount: processingFee,
          },
          quantity: 1,
        });
      }

      const protocol = req.get("x-forwarded-proto") || (req.secure ? "https" : "http");
      const host = `${protocol}://${req.get("host")}`;

      const metadata = {
        paymentType: "balance",
        parentEmail: email,
        ...(parent && { parentId: parent.id }),
        balance_items_json: JSON.stringify(balanceItems),
        ...practiceMetadata(balanceItems.map((item) => item.balance_cents), practice),
      };

      // Local testing: record the order and skip Stripe altogether.
      if (isFreeCheckout()) {
        await syncFromCheckout(stripe, saveTestOrder(metadata, balanceItems.map((item) => item.balance_cents)));
        return res.json({ url: `${host}${parent ? "/dashboard" : "/pay-balance"}?paid=1` });
      }

      const session = await stripe.checkout.sessions.create({
        payment_method_types: ["card"],
        line_items: lineItems,
        mode: "payment",
        success_url: `${host}${parent ? "/dashboard" : "/pay-balance"}?paid=1&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${host}${parent ? "/dashboard" : "/pay-balance"}?cancelled=1`,
        customer_email: email,
        metadata,
      });

      res.json({ url: session.url });
    } catch (error) {
      console.error("Error creating balance checkout session:", error);
      res.status(500).json({ message: "Failed to create checkout session" });
    }
  });

  // Record a visit
  app.post("/api/visits", express.json(), async (req, res) => {
    try {
      const { path, visitorId } = req.body;
      
      if (!path) {
        return res.status(400).json({ message: "Path is required" });
      }

      if (!visitorId) {
        return res.status(400).json({ message: "Visitor ID is required" });
      }

      await storage.recordVisit(path, visitorId);
      res.json({ success: true });
    } catch (error) {
      console.error("Error recording visit:", error);
      res.status(500).json({ message: "Failed to record visit" });
    }
  });

  // Get visitor statistics
  app.get("/api/visits/stats", async (req, res) => {
    try {
      const totalUniqueVisitors = await storage.getTotalUniqueVisitors();
      const visitsToday = await storage.getUniqueVisitsToday();
      
      res.json({
        totalVisits: totalUniqueVisitors, // Total unique visitors (all time)
        visitsToday, // Total unique visitors today
      });
    } catch (error) {
      console.error("Error fetching visit stats:", error);
      res.status(500).json({ message: "Failed to fetch visit statistics" });
    }
  });

  // Reset visitor statistics (admin/dev only - be careful!)
  app.post("/api/visits/reset", adminOnly, express.json(), async (req, res) => {
    try {
      // Simple protection - you can add proper auth later
      const { confirm } = req.body;
      if (confirm !== 'RESET_ALL_VISITS') {
        return res.status(400).json({ message: "Confirmation required" });
      }

      if (db) {
        // Delete all visits from database
        await db.delete(visits);
        res.json({ success: true, message: "All visitor data reset" });
      } else {
        // Clear in-memory storage
        const memoryStorage = storage as any;
        if (memoryStorage._visits) {
          memoryStorage._visits = [];
        }
        res.json({ success: true, message: "All visitor data reset (in-memory)" });
      }
    } catch (error) {
      console.error("Error resetting visit stats:", error);
      res.status(500).json({ message: "Failed to reset visit statistics" });
    }
  });

  return createServer(app);
}
