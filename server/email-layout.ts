/** The look every email shares: logo, plain text, one button, small footer. Tables and inline styles, because Outlook needs them. */
const SITE = "https://www.theacappellaworkshop.com";
const CAMP_EMAIL = "theacappellaworkshop@gmail.com";
const FONT = "font-family:Arial,Helvetica,sans-serif";

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const text = (html: string) => `<p style="margin:0 0 20px">${html}</p>`;
export const smallText = (html: string) => `<p style="margin:0 0 12px;font-size:14px;line-height:20px;color:#5f6368">${html}</p>`;

export const button = (label: string, url: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px"><tr><td bgcolor="#143470" style="border-radius:4px"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 24px;${FONT};font-size:16px;line-height:20px;font-weight:bold;color:#ffffff;text-decoration:none">${label}</a></td></tr></table>`;

/** A plain list with a line between rows, like a receipt. `right` is for amounts. */
export const rows = (list: { title: string; detail?: string; right?: string }[]) => {
  const cell = `border-bottom:1px solid #dadce0;${FONT};font-size:16px;line-height:22px;color:#202124`;
  const row = (r: (typeof list)[number]) => {
    const detail = r.detail ? `<br><span style="font-size:14px;color:#5f6368">${escapeHtml(r.detail)}</span>` : "";
    return `<tr><td style="padding:12px 0;${cell}">${escapeHtml(r.title)}${detail}</td><td align="right" valign="top" style="padding:12px 0 12px 16px;${cell};white-space:nowrap">${escapeHtml(r.right ?? "")}</td></tr>`;
  };
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px;border-top:1px solid #dadce0">${list.map(row).join("")}</table>`;
};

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
