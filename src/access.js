// Is the business allowed to use the AI right now? Free trial (3 weeks), then a paid subscription.
// Never paused: the owner of Réza (ADMIN_EMAILS) and regions where payments are off (free pilot).
import { q, updateDoc } from "./db.js";
import { pricingFor, trialEnds, refBonusDays } from "./logic.js";
import { countryOf, isBlockedCountry } from "./geo.js";
import { isAdmin } from "./admin.js";

export const GRACE_DAYS = 3;
// businesses in Russia or Belarus: no service at all (the owner of Réza is exempt for testing)
export const blockedDoc = (doc, ownerEmail) => !isAdmin(ownerEmail) && (isBlockedCountry(countryOf(doc?.biz?.tz)) || doc?.biz?.cur === "₽");
export function lockedDoc(doc, ownerEmail) {
  if (isAdmin(ownerEmail) || !pricingFor(doc).payable) return false;
  if (doc.paidUntil && doc.paidUntil > Date.now()) return false;
  return Date.now() > trialEnds(doc) + GRACE_DAYS * 864e5;
}
export async function isLocked(row) {
  const u = (await q(`select email from users where id = $1`, [row.user_id]))[0];
  return lockedDoc(row.doc, u?.email);
}
export async function isBlocked(row) {
  const u = (await q(`select email from users where id = $1`, [row.user_id]))[0];
  return blockedDoc(row.doc, u?.email);
}

// An invited master got her first real client answer: the master who invited her gets +3 weeks (once).
export async function rewardActivation(businessId, clientChat = null) {
  // not counted: the "client" is the master or the inviter themselves, or both accounts use the same Telegram
  const own = await q(`select id, tg_owner_chat as tg, doc->>'referredBy' as ref from businesses where id = $1`, [businessId]);
  const inv = own[0]?.ref ? await q(`select tg_owner_chat as tg from businesses where id = $1`, [own[0].ref]) : [];
  const chats = [own[0]?.tg, inv[0]?.tg].filter(Boolean).map(String);
  if (clientChat && chats.includes(String(clientChat))) return;
  if (chats.length === 2 && chats[0] === chats[1]) return;
  let inviter = null;
  await updateDoc(businessId, (d) => { if (d.referredBy && !d.refActive) { d.refActive = true; inviter = d.referredBy; } });
  if (!inviter) return;
  await updateDoc(inviter, (d) => {
    d.refBonus = (d.refBonus || 0) + 1;
    const paying = d.paidUntil && d.paidUntil > Date.now();
    if (!paying) {
      // if the trial is already over, the three weeks start again from today
      const end = trialEnds(d), base = Math.max(end, Date.now());
      d.trialDays = Math.round((base + refBonusDays() * 864e5 - (d.trialStart || Date.now())) / 864e5);
    }
  });
}
