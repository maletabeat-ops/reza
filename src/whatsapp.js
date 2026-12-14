// WhatsApp through Meta's Cloud API with Embedded Signup. The owner presses "Connect WhatsApp", the
// Facebook popup creates or picks their WhatsApp Business account and number, and the page sends Reza
// a one-time code plus the ids. With WHATSAPP_COEXIST=1 the owner keeps using the WhatsApp Business
// app on the same number ("coexistence"); what they type there arrives as echoes and pauses the AI.
import crypto from "node:crypto";
import { q, getBusiness, updateDoc } from "./db.js";
import { handleClientMessage } from "./telegram.js";
import { seal, open } from "./instagram.js";

const APP_ID = process.env.WHATSAPP_APP_ID || process.env.INSTAGRAM_APP_ID;
const APP_SECRET = process.env.WHATSAPP_APP_SECRET || process.env.INSTAGRAM_APP_SECRET;
const CONFIG_ID = process.env.WHATSAPP_CONFIG_ID; // WhatsApp → Embedded Signup → configuration id
const GRAPH = `${process.env.WA_GRAPH_BASE || process.env.IG_GRAPH_BASE || "https://graph.facebook.com"}/v27.0`;
export const waConfigured = () => !!(APP_ID && APP_SECRET && CONFIG_ID);
export const waVerifyToken = () => process.env.WHATSAPP_VERIFY_TOKEN || process.env.INSTAGRAM_VERIFY_TOKEN || "";
export const waCoexist = () => process.env.WHATSAPP_COEXIST === "1";
export const waClientConfig = () => ({ appId: APP_ID, configId: CONFIG_ID, coexist: waCoexist() });

export async function migrateWhatsApp() {
  await q(`create table if not exists wa_accounts (
    phone_id text primary key,
    business_id text not null references businesses(id) on delete cascade,
    waba_id text,
    display text,
    token text not null,
    updated_at timestamptz not null default now())`);
}

const getJson = async (url, init) => { try { return await (await fetch(url, init)).json(); } catch { return {}; } };
const auth = (token) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
export const waLog = { webhooks: [], events: [], connect: null };
const noteEvent = (x) => { waLog.events.unshift({ at: new Date().toISOString(), ...x }); waLog.events.length = Math.min(waLog.events.length, 20); };

// code (from the Embedded Signup popup) → business token → subscribe the app → register the number
export async function connectWhatsApp(businessId, { code, wabaId, phoneId }) {
  if (!/^\d{1,30}$/.test(String(wabaId || ""))) throw new Error("missing WhatsApp Business account id");
  const tok = await getJson(`${GRAPH}/oauth/access_token?${new URLSearchParams({ client_id: APP_ID, client_secret: APP_SECRET, code: String(code || "") })}`);
  const token = tok.access_token;
  if (!token) throw new Error("code exchange failed: " + JSON.stringify(tok.error || tok).slice(0, 200));
  if (!/^\d{1,30}$/.test(String(phoneId || ""))) { // coexistence may not send it: take the account's first number
    const list = await getJson(`${GRAPH}/${wabaId}/phone_numbers?${new URLSearchParams({ fields: "id,display_phone_number,verified_name" })}`, { headers: auth(token) });
    phoneId = list.data?.[0]?.id;
    if (!phoneId) throw new Error("no phone number in the WhatsApp Business account");
  }
  const sub = await getJson(`${GRAPH}/${wabaId}/subscribed_apps`, { method: "POST", headers: auth(token) });
  let reg = null;
  if (!waCoexist()) { // a number used only through the API must be registered once (6-digit two-step PIN)
    const pin = String(crypto.randomInt(100000, 1000000));
    reg = await getJson(`${GRAPH}/${phoneId}/register`, { method: "POST", headers: auth(token), body: JSON.stringify({ messaging_product: "whatsapp", pin }) });
  }
  const info = await getJson(`${GRAPH}/${phoneId}?${new URLSearchParams({ fields: "display_phone_number,verified_name" })}`, { headers: auth(token) });
  waLog.connect = { at: new Date().toISOString(), wabaId, phoneId, subscribe: sub, register: reg, info };
  const display = info.display_phone_number || "";
  await q(`insert into wa_accounts (phone_id, business_id, waba_id, display, token, updated_at) values ($1,$2,$3,$4,$5,now())
           on conflict (phone_id) do update set business_id = excluded.business_id, waba_id = excluded.waba_id, display = excluded.display, token = excluded.token, updated_at = now()`,
    [String(phoneId), businessId, String(wabaId), display, seal(token)]);
  await updateDoc(businessId, (d) => { d.wa = { connected: true, number: display, name: info.verified_name || "", ts: Date.now() }; d.channels = { ...(d.channels || {}), whatsapp: true }; });
  return { number: display };
}

export async function disconnectWhatsApp(businessId) {
  await q(`delete from wa_accounts where business_id = $1`, [businessId]);
  await updateDoc(businessId, (d) => { d.wa = null; if (d.channels) d.channels.whatsapp = false; });
}

export async function waPhoneForBusiness(businessId) {
  return (await q(`select phone_id from wa_accounts where business_id = $1 limit 1`, [businessId]))[0]?.phone_id || null;
}

export async function waSend(phoneId, to, text) {
  const acc = (await q(`select * from wa_accounts where phone_id = $1`, [String(phoneId)]))[0];
  if (!acc) return null;
  const body = { messaging_product: "whatsapp", recipient_type: "individual", to: String(to), type: "text", text: { preview_url: true, body: String(text).slice(0, 4000) } };
  try {
    const j = await (await fetch(`${GRAPH}/${acc.phone_id}/messages`, { method: "POST", headers: auth(open(acc.token)), body: JSON.stringify(body) })).json();
    if (!j.messages?.[0]?.id) console.error("[wa] send:", JSON.stringify(j).slice(0, 300));
    return j;
  } catch (err) { console.error("[wa] send failed", err.message); return null; }
}

// Meta retries deliveries; each client's messages are handled in order.
const seen = new Set(), queues = new Map();
const remember = (id) => { if (!id) return false; if (seen.has(id)) return true; seen.add(id); if (seen.size > 3000) seen.delete(seen.values().next().value); return false; };
const enqueue = (key, fn) => {
  const job = (queues.get(key) || Promise.resolve()).then(fn).catch((e) => console.error("[wa] event failed", e));
  queues.set(key, job); job.finally(() => { if (queues.get(key) === job) queues.delete(key); });
};
const textOf = (m) => m.type === "text" ? m.text?.body : m.type === "button" ? m.button?.text : m.type === "interactive" ? (m.interactive?.button_reply?.title || m.interactive?.list_reply?.title) : null;

export async function handleWaWebhook(payload) {
  waLog.webhooks.unshift({ at: new Date().toISOString(), object: payload?.object, fields: (payload?.entry || []).flatMap((e) => (e.changes || []).map((c) => c.field)) });
  waLog.webhooks.length = Math.min(waLog.webhooks.length, 20);
  if (payload?.object !== "whatsapp_business_account") return;
  for (const entry of payload.entry || []) for (const ch of entry.changes || []) {
    const v = ch.value || {}, phoneId = String(v.metadata?.phone_number_id || "");
    if (!phoneId) continue;
    if (ch.field === "messages") {
      const names = Object.fromEntries((v.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
      for (const m of v.messages || []) {
        if (remember(m.id)) continue;
        const text = textOf(m);
        if (!text) { noteEvent({ skipped: "not text: " + m.type }); continue; }
        enqueue(phoneId + ":" + m.from, () => clientMessage(phoneId, String(m.from), names[m.from], text));
      }
    } else if (ch.field === "smb_message_echoes") { // the owner typed in the WhatsApp Business app
      for (const m of v.message_echoes || []) {
        if (remember(m.id)) continue;
        const text = textOf(m);
        if (text) enqueue(phoneId + ":" + m.to, () => ownerMessage(phoneId, String(m.to), text));
      }
    }
  }
}

const account = async (phoneId) => (await q(`select * from wa_accounts where phone_id = $1`, [phoneId]))[0];

async function clientMessage(phoneId, waId, name, text) {
  const acc = await account(phoneId);
  if (!acc) { noteEvent({ result: "no connected account for " + phoneId }); return; }
  const convoId = "wa" + waId, who = name ? `${name} · +${waId}` : `+${waId}`;
  const result = await handleClientMessage(acc.business_id, null, who, text.slice(0, 2000), {
    ch: "WA", convoId, waId, phone: "+" + waId, send: (t) => waSend(phoneId, waId, t),
  }).catch((e) => ({ error: e.message }));
  noteEvent({ client: waId.slice(-4), result });
}

async function ownerMessage(phoneId, waId, text) {
  const acc = await account(phoneId);
  if (!acc) return;
  const row = await getBusiness("id", acc.business_id);
  const convoId = "wa" + waId;
  // our own AI replies come back as echoes too: skip a text the bot has just sent in this chat
  const conv = row?.doc.convos.find((c) => c.id === convoId);
  if (conv && conv.msgs.slice(-6).some((m) => m.from === "bot" && m.text.trim() === text.trim() && Date.now() - m.ts < 300e3)) return;
  await updateDoc(acc.business_id, (d) => {
    let c = d.convos.find((x) => x.id === convoId);
    if (!c) { c = { id: convoId, name: "+" + waId, ch: "WA", status: "ai", human: false, read: true, ts: Date.now(), waId, msgs: [] }; d.convos.push(c); }
    c.msgs.push({ from: "owner", text, ts: Date.now() });
    if (d.guard?.pause !== false && !c.human) { c.human = true; c.msgs.push({ from: "sys", text: "note_takeover", key: true, ts: Date.now() }); }
    c.ts = Date.now();
  });
  noteEvent({ result: "owner wrote from WhatsApp: AI paused in this chat" });
}
