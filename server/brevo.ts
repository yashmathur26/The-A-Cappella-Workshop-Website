import { codeBlock, emailPage, smallText, text } from "./email-layout";
import { recordProblem } from "./site-problems";
import axios from 'axios';
import nodemailer from 'nodemailer';

const BREVO_API_URL = 'https://api.brevo.com/v3';
const API_KEY = process.env.BREVO_API_KEY;

// Free Gmail SMTP transport (cheapest option — no third-party account, uses the
// workshop's own Gmail). Requires GMAIL_USER + GMAIL_APP_PASSWORD (a Google
// "App Password", which needs 2-Step Verification enabled on that account).
let cachedGmailTransport: nodemailer.Transporter | null = null;
function getGmailTransport(): nodemailer.Transporter | null {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) return null;
  if (!cachedGmailTransport) {
    cachedGmailTransport = nodemailer.createTransport({
      service: "gmail",
      auth: { user, pass },
    });
  }
  return cachedGmailTransport;
}

// The Brevo-authenticated sending domain — mail from here is DKIM/SPF/DMARC
// aligned and reaches the inbox.
const AUTHENTICATED_SENDER = "noreply@theacappellaworkshop.com";

// Free mailbox providers can't be DKIM-authenticated through Brevo, so a sender
// at one of these forces Brevo onto its shared brevosend.com domain and gets
// verification codes blocked at Yahoo / spam-filed at Gmail.
const FREE_MAILBOX_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "hotmail.com",
  "outlook.com", "live.com", "aol.com", "icloud.com", "me.com", "msn.com",
]);

// Resolve the From address, ignoring a misconfigured free-mailbox sender (e.g. a
// leftover BREVO_SENDER_EMAIL=...@gmail.com in the host env) so we always send
// from the authenticated domain without needing a dashboard/env change.
function resolveSenderEmail(): string {
  const raw = process.env.BREVO_SENDER_EMAIL?.trim();
  if (!raw) return AUTHENTICATED_SENDER;
  const domain = raw.split("@")[1]?.toLowerCase() ?? "";
  if (!domain || FREE_MAILBOX_DOMAINS.has(domain)) return AUTHENTICATED_SENDER;
  return raw;
}

interface EmailParams {
  to: string;
  templateId: number;
  params: Record<string, any>;
}

export async function sendBrevoEmail({ to, templateId, params }: EmailParams): Promise<boolean> {
  if (!API_KEY) {
    console.warn("BREVO_API_KEY is not set; skipping email send.");
    return false;
  }
  try {
    const response = await axios.post(
      `${BREVO_API_URL}/smtp/email`,
      {
        to: [{ email: to }],
        templateId: templateId,
        params: params
      },
      {
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
          'api-key': API_KEY
        }
      }
    );
    
    console.log(`✅ Email sent successfully to ${to} using template ${templateId}`);
    return true;
  } catch (error) {
    console.error('❌ Brevo email error:', error);
    return false;
  }
}

/**
 * How many more emails Brevo will send today. Its free plan allows 300 a day,
 * shared by everything: these, and the sign-in codes Supabase sends through it.
 * Brevo doesn't say when its day starts, so this trusts the lower of its two
 * figures. Throws if Brevo can't be asked.
 */
export async function emailsLeftToday(): Promise<number> {
  if (!API_KEY) throw new Error("BREVO_API_KEY is not set");
  const get = async (path: string) => {
    const r = await fetch(`${BREVO_API_URL}${path}`, { headers: { Accept: "application/json", "api-key": API_KEY }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`Brevo answered ${r.status}`);
    return r.json() as Promise<any>;
  };
  const [account, today] = await Promise.all([get("/account"), get("/smtp/statistics/aggregatedReport?days=1")]);
  const limit = Number(process.env.BREVO_DAILY_LIMIT) || 300;
  const credits = (account.plan ?? []).filter((p: any) => p.type !== "sms" && p.creditsType === "sendLimit").map((p: any) => Number(p.credits) || 0);
  const left = limit - (Number(today.requests) || 0);
  return Math.max(0, Math.floor(credits.length ? Math.min(left, Math.max(...credits)) : left));
}

// Raw transactional email (inline subject + HTML). Uses the Brevo API (via
// BREVO_API_KEY) as the primary transport; only falls back to Gmail SMTP if
// Brevo isn't configured or fails. Returns false if nothing succeeds.
export async function sendRawEmail(
  to: string,
  subject: string,
  htmlContent: string,
  { brevoOnly = false, replyTo, copyTo }: { brevoOnly?: boolean; replyTo?: string; /** Gets a copy the other person can't see. */ copyTo?: string } = {},
): Promise<boolean> {
  const senderName = process.env.BREVO_SENDER_NAME || "The A Cappella Workshop";
  const senderEmail = resolveSenderEmail();

  // 1) Brevo API (preferred — uses BREVO_API_KEY).
  if (API_KEY) {
    try {
      await axios.post(
        `${BREVO_API_URL}/smtp/email`,
        {
          sender: { email: senderEmail, name: senderName },
          to: [{ email: to }],
          ...(copyTo && copyTo !== to.toLowerCase() && { bcc: [{ email: copyTo }] }),
          ...(replyTo && { replyTo: { email: replyTo, name: senderName } }),
          subject,
          htmlContent,
        },
        {
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "api-key": API_KEY,
          },
        },
      );
      console.log(`✅ Raw email sent via Brevo to ${to}`);
      return true;
    } catch (error) {
      console.error("❌ Brevo raw email error (falling back to Gmail if configured):", error);
    }
  }

  // 2) Gmail SMTP fallback (only if GMAIL_USER + GMAIL_APP_PASSWORD are set).
  const gmail = brevoOnly ? null : getGmailTransport();
  if (gmail) {
    try {
      await gmail.sendMail({
        from: `${senderName} <${process.env.GMAIL_USER}>`,
        to,
        subject,
        html: htmlContent,
      });
      console.log(`✅ Raw email sent via Gmail SMTP to ${to}`);
      return true;
    } catch (error) {
      console.error("❌ Gmail SMTP error:", error);
    }
  }

  console.warn(
    "No email transport succeeded; set BREVO_API_KEY (preferred) or GMAIL_USER + GMAIL_APP_PASSWORD.",
  );
  void recordProblem({ kind: "email", message: "The website couldn't send an email.", detail: `Subject: ${subject.replace(/\d{6}/, "(code)")}`, email: to });
  return false;
}

// Balance-lookup verification code
export async function sendBalanceVerificationCode(
  email: string,
  code: string,
): Promise<boolean> {
  const html = emailPage(
    text("Enter this code on the Pay Remaining Balance page:")
      + codeBlock(code)
      + smallText("It works for 10 minutes. If you didn't ask for it, you can ignore this email."),
    { preview: "It works for 10 minutes.", why: "You're getting this because someone entered this email on our website." },
  );
  return sendRawEmail(
    email,
    `Your A Cappella Workshop code: ${code}`,
    html,
  );
}

/** For signing in or choosing a new password. Only a code, never a link. */
export async function sendSignInCode(email: string, code: string): Promise<boolean> {
  const html = emailPage(
    text("Here's your code for The A Cappella Workshop:")
      + codeBlock(code)
      + smallText("Copy it and paste it on the website. If you didn't ask for it, you can ignore this email."),
    { preview: `Your code is ${code}`, why: "You're getting this because someone entered this email on our website." },
  );
  return sendRawEmail(email, `Your A Cappella Workshop code: ${code}`, html);
}

// Password reset email
export async function sendPasswordResetEmail(email: string, resetToken: string, resetUrl: string) {
  return sendBrevoEmail({
    to: email,
    templateId: 2, // Reset Password template
    params: {
      RESET_URL: resetUrl,
      RESET_TOKEN: resetToken,
      EMAIL: email
    }
  });
}

// Registration confirmation email
export async function sendRegistrationConfirmationEmail(
  parentEmail: string, 
  parentName: string, 
  studentName: string, 
  weekLabel: string, 
  amountPaid: string,
  receiptDetails: any
) {
  return sendBrevoEmail({
    to: parentEmail,
    templateId: 1, // Registration Confirmation template
    params: {
      PARENT_NAME: parentName,
      STUDENT_NAME: studentName,
      WEEK_LABEL: weekLabel,
      AMOUNT_PAID: amountPaid,
      RECEIPT_URL: receiptDetails.receipt_url || '',
      PAYMENT_DATE: new Date().toLocaleDateString(),
      CAMP_DETAILS: `${studentName} is registered for ${weekLabel}`
    }
  });
}

// Admin notification email
export async function sendAdminNotificationEmail(
  parentName: string,
  studentName: string,
  weekLabel: string,
  amountPaid: string,
  parentEmail: string
) {
  return sendBrevoEmail({
    to: 'theacappellaworkshop@gmail.com',
    templateId: 1, // Can use same template or create an admin-specific one
    params: {
      PARENT_NAME: `Admin Notification: ${parentName}`,
      STUDENT_NAME: studentName,
      WEEK_LABEL: weekLabel,
      AMOUNT_PAID: amountPaid,
      PARENT_EMAIL: parentEmail,
      PAYMENT_DATE: new Date().toLocaleDateString(),
      CAMP_DETAILS: `New registration: ${studentName} for ${weekLabel} - Parent: ${parentName} (${parentEmail})`
    }
  });
}