// Transactional email through Brevo (French provider, data in the EU). Needs BREVO_API_KEY and
// MAIL_FROM (an address on a domain verified in Brevo). Without them, mailConfigured() is false.
const KEY = (process.env.BREVO_API_KEY || "").trim() || undefined;
// accepts "noreply@monreza.fr" or "Réza <noreply@monreza.fr>"
const FROM = (process.env.MAIL_FROM || "").match(/<([^>]+)>/)?.[1]?.trim() || (process.env.MAIL_FROM || "").trim() || undefined;
const BASE = process.env.MAIL_API_BASE || "https://api.brevo.com";
export const mailConfigured = () => !!(KEY && FROM);

export async function sendMail(to, subject, text) {
  if (!mailConfigured() || !to) return false;
  const esc = (s) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
  const html = `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#120D10">${esc(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#D6336C">$1</a>').replace(/\n/g, "<br>")}</div>`;
  try {
    const r = await fetch(`${BASE}/v3/smtp/email`, {
      method: "POST",
      headers: { "api-key": KEY, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ sender: { email: FROM, name: "Réza" }, to: [{ email: to }], subject, textContent: text, htmlContent: html }),
    });
    lastMail = { at: new Date().toISOString(), status: r.status, ok: r.ok, answer: (await r.text()).slice(0, 300) };
    if (!r.ok) console.error("[mail] send failed", lastMail.status, lastMail.answer);
    return r.ok;
  } catch (err) { lastMail = { at: new Date().toISOString(), ok: false, error: err.message }; console.error("[mail] send failed", err.message); return false; }
}
// What Brevo answered last time (for the admin check; never contains the key).
export let lastMail = null;
export const mailInfo = () => ({ configured: mailConfigured(), from: FROM || null, keyLooksLike: KEY ? (KEY.startsWith("xkeysib-") ? "xkeysib-… (API v3 key)" : KEY.startsWith("xsmtpsib-") ? "xsmtpsib-… (SMTP key, wrong type)" : "unknown format") : null, last: lastMail });
