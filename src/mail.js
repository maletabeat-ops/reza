// Transactional email through Brevo (French provider, data in the EU). Needs BREVO_API_KEY and
// MAIL_FROM (an address on a domain verified in Brevo). Without them, mailConfigured() is false.
const KEY = (process.env.BREVO_API_KEY || "").trim() || undefined;
// accepts "noreply@monreza.fr" or "Réza <noreply@monreza.fr>"
const FROM = (process.env.MAIL_FROM || "").match(/<([^>]+)>/)?.[1]?.trim() || (process.env.MAIL_FROM || "").trim() || undefined;
// replies to "noreply@" go to the support address instead
const REPLY_TO = (process.env.CONTACT_EMAIL || "").trim() || null;
const BASE = process.env.MAIL_API_BASE || "https://api.brevo.com";
export const mailConfigured = () => !!(KEY && FROM);

export async function sendMail(to, subject, text, htmlOverride, opts = {}) {
  if (!mailConfigured() || !to) return false;
  const esc = (s) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
  const html = htmlOverride || `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#120D10">${esc(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#D6336C">$1</a>').replace(/\n/g, "<br>")}</div>`;
  try {
    const r = await fetch(`${BASE}/v3/smtp/email`, {
      method: "POST",
      headers: { "api-key": KEY, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ sender: { email: opts.fromEmail || FROM, name: opts.fromName || "Réza" }, to: [{ email: to }], subject, textContent: text, htmlContent: html,
        ...(opts.replyTo || REPLY_TO ? { replyTo: { email: opts.replyTo || REPLY_TO, name: opts.fromName || "Réza" } } : {}),
        ...(opts.headers ? { headers: opts.headers } : {}), ...(opts.tags ? { tags: opts.tags } : {}) }),
    });
    lastMail = { at: new Date().toISOString(), status: r.status, ok: r.ok, answer: (await r.text()).slice(0, 300) };
    if (!r.ok) console.error("[mail] send failed", lastMail.status, lastMail.answer);
    return r.ok;
  } catch (err) { lastMail = { at: new Date().toISOString(), ok: false, error: err.message }; console.error("[mail] send failed", err.message); return false; }
}
// What Brevo answered last time (for the admin check; never contains the key).
export let lastMail = null;
export const mailInfo = () => ({ configured: mailConfigured(), from: FROM || null, keyLooksLike: KEY ? (KEY.startsWith("xkeysib-") ? "xkeysib-… (API v3 key)" : KEY.startsWith("xsmtpsib-") ? "xsmtpsib-… (SMTP key, wrong type)" : "unknown format") : null, last: lastMail });

// A branded email: logo, greeting, a few lines, one big button, a fallback link and a calm footer.
// Inline styles and tables only, so it looks right in Gmail, Outlook and Apple Mail, light or dark.
const h = (x) => String(x ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
export function emailLayout({ lang = "en", preheader = "", hello, lines = [], button, after = [], fallback, footer = [] }) {
  const p = (x) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.55;color:#3A3236">${h(x)}</p>`;
  return `<!doctype html><html lang="${h(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Réza</title></head>
<body style="margin:0;padding:0;background:#F4F1EC">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${h(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F1EC"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<tr><td style="padding:0 4px 18px;font-size:28px;font-weight:800;letter-spacing:-1px;color:#120D10">R<span style="color:#D6336C">é</span>za<span style="color:#D6336C">.</span></td></tr>
<tr><td style="background:#FFFFFF;border-radius:20px;padding:32px 28px;border:1px solid #E8E2DA">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#120D10;font-weight:800">${h(hello)}</h1>
${lines.map(p).join("")}
${button ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 22px"><tr><td style="border-radius:12px;background:#D6336C"><a href="${h(button.url)}" style="display:inline-block;padding:15px 28px;font-size:16px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:12px">${h(button.label)}</a></td></tr></table>` : ""}
${after.map(p).join("")}
${fallback && button ? `<p style="margin:18px 0 0;font-size:13px;line-height:1.5;color:#8A8085">${h(fallback)}<br><a href="${h(button.url)}" style="color:#D6336C;word-break:break-all">${h(button.url)}</a></p>` : ""}
</td></tr>
<tr><td style="padding:18px 8px 0;font-size:12px;line-height:1.6;color:#8A8085;text-align:center">${footer.filter(Boolean).map(h).join("<br>")}</td></tr>
</table></td></tr></table></body></html>`;
}
