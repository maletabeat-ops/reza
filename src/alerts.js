// Error monitoring without a third-party service: server crashes, failed requests and browser errors
// are sent to the admin's Telegram notification chat (ADMIN_EMAILS → their business → linked owner chat).
// The same error is reported at most once an hour, and no more than 30 alerts a day.
import { q } from "./db.js";
import { sendText, tgConfigured } from "./telegram.js";

const seen = new Map(); // fingerprint → last sent
let day = "", today = 0;
export const recentErrors = []; // last 30, shown on the admin page

const adminEmails = () => (process.env.ADMIN_EMAILS || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);

export async function reportError(where, err, extra = "") {
  const msg = String(err?.message || err || "error").slice(0, 300);
  const stack = String(err?.stack || "").split("\n").slice(1, 3).map((x) => x.trim()).join(" | ").slice(0, 300);
  const fp = `${where}|${msg}`.slice(0, 200);
  recentErrors.unshift({ ts: Date.now(), where, msg, extra: String(extra).slice(0, 200) });
  recentErrors.length = Math.min(recentErrors.length, 30);
  const now = Date.now(), d = new Date().toISOString().slice(0, 10);
  if (d !== day) { day = d; today = 0; }
  if ((seen.get(fp) || 0) > now - 3600e3 || today >= 30) return false;
  seen.set(fp, now); today++;
  if (seen.size > 500) for (const k of [...seen.keys()].slice(0, 250)) seen.delete(k);
  if (!tgConfigured() || !adminEmails().length) return false;
  try {
    const rows = await q(`select b.tg_owner_chat from businesses b join users u on u.id = b.user_id
                          where lower(u.email) = any($1) and b.tg_owner_chat is not null`, [adminEmails()]);
    const text = `⚠️ Réza: ошибка (${where})\n${msg}${extra ? `\n${String(extra).slice(0, 200)}` : ""}${stack ? `\n${stack}` : ""}`;
    for (const r of rows) await sendText(r.tg_owner_chat, text);
    return rows.length > 0;
  } catch { return false; }
}
