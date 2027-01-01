/** The look of code and sign-in emails: logo, plain text, one button, small footer. Tables and inline styles, because Outlook needs them. */
export const SITE = "https://www.theacappellaworkshop.com";
export const CAMP_EMAIL = "theacappellaworkshop@gmail.com";
const FONT = "font-family:Arial,Helvetica,sans-serif";

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const text = (html: string) => `<p style="margin:0 0 20px">${html}</p>`;
export const smallText = (html: string) => `<p style="margin:0 0 12px;font-size:14px;line-height:20px;color:#5f6368">${html}</p>`;

export const button = (label: string, url: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px"><tr><td bgcolor="#143470" style="border-radius:4px"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 24px;${FONT};font-size:16px;line-height:20px;font-weight:bold;color:#ffffff;text-decoration:none">${label}</a></td></tr></table>`;

/** A code on its own line with nothing touching it, so one double-click or long press picks up just the numbers. */
export const codeBlock = (code: string) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px"><tr><td align="center" bgcolor="#eff3f8" style="padding:24px 12px;border-radius:8px;${FONT};font-size:44px;line-height:52px;font-weight:bold;letter-spacing:4px;color:#143470;-webkit-user-select:all;user-select:all">${code}</td></tr></table>`;

/** `preview` is the grey line an inbox shows after the subject. `why` says why they got it. */
export const emailPage = (body: string, { preview, why }: { preview: string; why: string }) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#ffffff">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:24px 20px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;text-align:left">
<tr><td style="padding:0 0 24px"><img src="${SITE}/email-logo.png" width="56" height="56" alt="The A Cappella Workshop" style="display:block;border:0;border-radius:50%"></td></tr>
<tr><td style="${FONT};font-size:16px;line-height:24px;color:#202124">
${body}
</td></tr>
<tr><td style="padding:20px 0 0;border-top:1px solid #dadce0;${FONT};font-size:12px;line-height:18px;color:#5f6368">
${why}<br>
Questions? <a href="mailto:${CAMP_EMAIL}" style="color:#5f6368">${CAMP_EMAIL}</a><br>
The A Cappella Workshop, Lexington, MA
</td></tr>
</table>
</td></tr></table>
</body></html>`;

/** Reads like one person wrote it: no logo, table or button. `foot` is one small grey line at the end. */
export const letterPage = (body: string, foot: string) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:16px;background:#ffffff;${FONT};font-size:15px;line-height:23px;color:#202124">
<div style="max-width:600px">
${body}
<p style="margin:28px 0 0;font-size:12px;line-height:18px;color:#5f6368">${foot}</p>
</div>
</body></html>`;
export const list = (items: string[]) => `<ul style="margin:0 0 20px;padding:0 0 0 22px">${items.map((i) => `<li style="margin:0 0 6px">${i}</li>`).join("")}</ul>`;
export const link = (label: string, url: string) => `<a href="${escapeHtml(url)}" style="color:#1a56c4">${label}</a>`;
