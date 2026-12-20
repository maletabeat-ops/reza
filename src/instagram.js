// Instagram Direct through Meta's "Instagram API, setup with Unified login" (Facebook Login for Business
// with a configuration id; no Facebook Page needed). The owner presses "Connect Instagram", confirms on
// facebook.com, and Reza receives a business system-user token that does not expire. Webhooks bring Direct
// messages; replies go back through the Send API on graph.facebook.com.
import crypto from "node:crypto";
import { q, getBusiness, updateDoc } from "./db.js";
import { handleClientMessage } from "./telegram.js";

const APP_ID = process.env.INSTAGRAM_APP_ID;          // the Meta app id (App settings → Basic)
const APP_SECRET = process.env.INSTAGRAM_APP_SECRET;  // the Meta app secret (same page)
const CONFIG_ID = process.env.INSTAGRAM_CONFIG_ID;    // Instagram API → Configure your app → Configuration ID
// base URL can be pointed at a local mock in tests
const GRAPH_BASE = process.env.IG_GRAPH_BASE || "https://graph.facebook.com";
const VERSION = "v27.0";
const GRAPH = `${GRAPH_BASE}/${VERSION}`;
export const igConfigured = () => !!(APP_ID && APP_SECRET && CONFIG_ID);
// the string the owner of the Meta app types into "Verify token" in the webhooks settings
export const igVerifyToken = () => process.env.INSTAGRAM_VERIFY_TOKEN || "";

// ---------- token encryption at rest (AES-256-GCM, key from SESSION_SECRET) ----------
const KEY = crypto.createHash("sha256").update(`${process.env.SESSION_SECRET || "dev"}|instagram`).digest();
export const seal = (text) => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const enc = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64url")).join(".");
};
export const open = (box) => {
  const [iv, tag, enc] = String(box).split(".").map((x) => Buffer.from(x, "base64url"));
  const d = crypto.createDecipheriv("aes-256-gcm", KEY, iv); d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
};

export async function migrateInstagram() {
  await q(`create table if not exists ig_accounts (
    ig_id text primary key,
    business_id text not null references businesses(id) on delete cascade,
    username text,
    token text not null,
    expires_at timestamptz,
    updated_at timestamptz not null default now())`);
}

const getJson = async (url, init) => { try { return await (await fetch(url, init)).json(); } catch { return {}; } };

export function authorizeUrl(redirectUri, state) {
  const p = new URLSearchParams({ client_id: APP_ID, config_id: CONFIG_ID, redirect_uri: redirectUri, response_type: "code", override_default_response_type: "true", state });
  return `https://www.facebook.com/${VERSION}/dialog/oauth?${p}`;
}

// The professional Instagram account the owner shared during login.
async function findAccount(token) {
  const a = await getJson(`${GRAPH}/me/assigned_instagram_accounts?${new URLSearchParams({ fields: "id,username", access_token: token })}`);
  if (a.data?.[0]?.id) return a.data[0];
  if (a.error) console.warn("[ig] assigned accounts:", JSON.stringify(a.error).slice(0, 200));
  // older setups share a Facebook Page that carries the Instagram account
  const p = await getJson(`${GRAPH}/me/accounts?${new URLSearchParams({ fields: "instagram_business_account{id,username}", access_token: token })}`);
  return (p.data || []).map((x) => x.instagram_business_account).find((x) => x?.id) || null;
}

// code → token (system user, normally without expiry) → account id → webhook subscription
export async function connectAccount(businessId, code, redirectUri) {
  const tok = await getJson(`${GRAPH}/oauth/access_token?${new URLSearchParams({ client_id: APP_ID, client_secret: APP_SECRET, redirect_uri: redirectUri, code: String(code || "") })}`);
  const token = tok.access_token;
  if (!token) throw new Error("code exchange failed: " + JSON.stringify(tok.error || tok).slice(0, 200));
  const expires = tok.expires_in ? new Date(Date.now() + tok.expires_in * 1000) : null;

  const acc = await findAccount(token);
  if (!acc?.id) throw new Error("no Instagram account shared (check business_management in the configuration)");
  const igId = String(acc.id);

  const sub = await getJson(`${GRAPH}/${igId}/subscribed_apps?${new URLSearchParams({ subscribed_fields: "messages", access_token: token })}`, { method: "POST" });
  igLog.subscribe = { at: new Date().toISOString(), igId, result: sub };
  if (!sub.success) console.warn("[ig] webhook subscription:", JSON.stringify(sub).slice(0, 200));

  await q(`insert into ig_accounts (ig_id, business_id, username, token, expires_at, updated_at) values ($1,$2,$3,$4,$5,now())
           on conflict (ig_id) do update set business_id = excluded.business_id, username = excluded.username, token = excluded.token, expires_at = excluded.expires_at, updated_at = now()`,
    [igId, businessId, acc.username || null, seal(token), expires]);
  await updateDoc(businessId, (d) => { d.ig = { connected: true, username: acc.username || "", ts: Date.now() }; d.channels = { ...(d.channels || {}), instagram: true }; });
  return { username: acc.username };
}

export async function disconnectAccount(businessId) {
  await q(`delete from ig_accounts where business_id = $1`, [businessId]);
  await updateDoc(businessId, (d) => { d.ig = null; if (d.channels) d.channels.instagram = false; });
}

// Messages this server sent: Instagram echoes them back and they must not count as the owner typing.
const sentMids = new Set(), seenMids = new Set();
const pendingOut = new Map(); // "igId:recipient" → texts being sent right now (the echo can arrive before the send returns)
const outKey = (igId, to) => `${igId}:${to}`;
const norm = (t) => String(t || "").replace(/\s+/g, " ").trim().slice(0, 300);
function isOurEcho(igId, to, mid, text) {
  if (sentMids.has(mid)) return true;
  const list = pendingOut.get(outKey(igId, to)) || [];
  const i = list.findIndex((x) => x.text === norm(text) && Date.now() - x.ts < 120e3);
  if (i < 0) return false;
  list.splice(i, 1); return true;
}
const remember = (set, id) => { if (!id) return; set.add(id); if (set.size > 2000) set.delete(set.values().next().value); };

export async function igSend(igId, recipient, text) {
  const acc = (await q(`select * from ig_accounts where ig_id = $1`, [String(igId)]))[0];
  if (!acc) return null;
  const msg = truncateBytes(text, 1000);
  const body = { recipient: { id: String(recipient) }, message: { text: msg } };
  const k = outKey(acc.ig_id, recipient), list = (pendingOut.get(k) || []).filter((x) => Date.now() - x.ts < 120e3);
  list.push({ text: norm(msg), ts: Date.now() }); pendingOut.set(k, list);
  if (pendingOut.size > 2000) pendingOut.delete(pendingOut.keys().next().value);
  try {
    const r = await fetch(`${GRAPH}/${acc.ig_id}/messages`, { method: "POST", headers: { authorization: `Bearer ${open(acc.token)}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    if (j.message_id) remember(sentMids, j.message_id); else console.error("[ig] send:", JSON.stringify(j).slice(0, 300));
    return j;
  } catch (err) { console.error("[ig] send failed", err.message); return null; }
}
function truncateBytes(s, max) {
  let out = String(s); while (Buffer.byteLength(out, "utf8") > max) out = out.slice(0, -2) + "…";
  return out;
}

export function validSignature(rawBody, header) {
  if (!APP_SECRET || !header || !header.startsWith("sha256=")) return false;
  const want = crypto.createHmac("sha256", APP_SECRET).update(rawBody).digest("hex");
  const got = header.slice(7);
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

async function senderName(acc, igsid) {
  try { // not every account exposes this; fall back to a neutral label
    const j = await (await fetch(`${GRAPH}/${igsid}?${new URLSearchParams({ fields: "name,username", access_token: open(acc.token) })}`)).json();
    if (j.username) return j.name ? `${j.name} (@${j.username})` : `@${j.username}`;
  } catch {}
  return `Instagram ·${String(igsid).slice(-4)}`;
}

// One webhook delivery may hold several events; each sender is handled in order.
const queues = new Map();
export const igLog = { webhooks: [], events: [], subscribe: null };
const noteEvent = (x) => { igLog.events.unshift({ at: new Date().toISOString(), ...x }); igLog.events.length = Math.min(igLog.events.length, 20); };
const note = (x) => { igLog.webhooks.unshift({ at: new Date().toISOString(), ...x }); igLog.webhooks.length = Math.min(igLog.webhooks.length, 20); };
export async function handleWebhook(payload) {
  note({ object: payload?.object, entries: (payload?.entry || []).map((e) => ({ id: String(e.id), messaging: (e.messaging || []).length, changes: (e.changes || []).map((ch) => ch.field) })) });
  if (payload?.object !== "instagram") return;
  for (const entry of payload.entry || []) {
    const igId = String(entry.id);
    // Meta sends Direct messages as entry.messaging[]; some setups (and the dashboard test) use entry.changes[]
    const events = [...(entry.messaging || []), ...(entry.changes || []).filter((ch) => ch.field === "messages" && ch.value).map((ch) => ch.value)];
    for (const ev of events) {
      const m = ev.message;
      if (!m || typeof m.text !== "string" || m.is_deleted || m.is_unsupported) { noteEvent({ skipped: m ? "not text (photo/sticker/deleted)" : "no message (read/reaction)", keys: Object.keys(ev) }); continue; }
      if (m.mid && seenMids.has(m.mid)) { noteEvent({ skipped: "duplicate" }); continue; } // Meta retries deliveries
      remember(seenMids, m.mid);
      const echo = !!m.is_echo;
      if (echo && isOurEcho(String((ev.sender?.id) || igId), String(ev.recipient?.id), m.mid, m.text)) { noteEvent({ skipped: "echo of our reply" }); continue; } // our own AI reply
      const client = String(echo ? ev.recipient?.id : ev.sender?.id);
      const ours = String((echo ? ev.sender?.id : ev.recipient?.id) || igId);
      const key = ours + ":" + client;
      const job = (queues.get(key) || Promise.resolve()).then(() => handleEvent(ours, igId, client, m.text, echo)).catch((e) => console.error("[ig] event failed", e));
      queues.set(key, job); job.finally(() => { if (queues.get(key) === job) queues.delete(key); });
    }
  }
}

async function handleEvent(ours, entryId, igsid, text, ownerWrote) {
  const acc = (await q(`select * from ig_accounts where ig_id = $1 or ig_id = $2 order by (ig_id = $1) desc limit 1`, [ours, entryId]))[0];
  const igId = acc?.ig_id;
  if (!acc) { noteEvent({ result: "no connected account for " + ours + "/" + entryId }); return; }
  const convoId = "ig" + igsid;
  if (ownerWrote) { // the owner answered from the Instagram app: keep it and pause the AI here
    await updateDoc(acc.business_id, (d) => {
      let c = d.convos.find((x) => x.id === convoId);
      if (!c) { c = { id: convoId, name: `Instagram ·${igsid.slice(-4)}`, ch: "IG", status: "ai", human: false, read: true, ts: Date.now(), igsid, msgs: [] }; d.convos.push(c); }
      c.msgs.push({ from: "owner", text, ts: Date.now() });
      // outreach: the owner writes first (e.g. Réza's own sales account) — the AI takes over when the person replies
      if (d.guard?.ownerFirst && !c.msgs.some((m) => m.from === "client")) { c.outreach ||= Date.now(); delete c.nudgeAsked; c.ts = Date.now(); return; }
      if (d.guard?.pause !== false && !c.human) { c.human = true; c.msgs.push({ from: "sys", text: "note_takeover", key: true, ts: Date.now() }); }
      c.ts = Date.now();
    });
    noteEvent({ result: "owner wrote from Instagram: AI paused in this chat" });
    return;
  }
  const row = await getBusiness("id", acc.business_id);
  const known = row?.doc.convos.find((c) => c.id === convoId);
  const fresh = await senderName(acc, igsid); // the client may have renamed their Instagram account
  const who = fresh.startsWith("Instagram ·") ? (known?.name || fresh) : fresh;
  const result = await handleClientMessage(acc.business_id, null, who, text.slice(0, 2000), {
    ch: "IG", convoId, igsid, send: (t) => igSend(igId, igsid, t),
  }).catch((e) => ({ error: e.message }));
  noteEvent({ client: igsid.slice(-4), result });
}

// System-user tokens from Unified login do not expire. If a configuration was made with an expiry,
// warn so the owner reconnects in time (called from the hourly cron).
export async function refreshTokens() {
  const rows = await q(`select ig_id, business_id from ig_accounts where expires_at is not null and expires_at < now() + interval '7 days'`);
  for (const r of rows) console.warn("[ig] token expires soon, reconnect needed:", r.ig_id, r.business_id);
}

export async function igIdForBusiness(businessId) {
  return (await q(`select ig_id from ig_accounts where business_id = $1 limit 1`, [businessId]))[0]?.ig_id || null;
}

// Admin diagnostics: what Meta says about the connected accounts and the webhook subscription.
export async function igDiagnose() {
  const rows = await q(`select ig_id, business_id, username, token, expires_at, updated_at from ig_accounts order by updated_at desc limit 10`);
  const accounts = [];
  for (const r of rows) {
    const token = open(r.token);
    const [me, subs, convos] = await Promise.all([
      getJson(`${GRAPH}/${r.ig_id}?${new URLSearchParams({ fields: "id,username,name", access_token: token })}`),
      getJson(`${GRAPH}/${r.ig_id}/subscribed_apps?${new URLSearchParams({ access_token: token })}`),
      getJson(`${GRAPH}/${r.ig_id}/conversations?${new URLSearchParams({ platform: "instagram", fields: "id,updated_time", limit: "3", access_token: token })}`),
    ]);
    const dbg = await getJson(`${GRAPH}/debug_token?${new URLSearchParams({ input_token: token, access_token: `${APP_ID}|${APP_SECRET}` })}`);
    accounts.push({ igId: r.ig_id, username: r.username, business: r.business_id, connectedAt: r.updated_at, expires: r.expires_at,
      profile: me, subscribedApps: subs, conversations: convos,
      token: dbg.data ? { type: dbg.data.type, valid: dbg.data.is_valid, scopes: dbg.data.scopes, expires: dbg.data.expires_at } : dbg });
  }
  return { configured: igConfigured(), graph: GRAPH, lastSubscribe: igLog.subscribe, recentWebhooks: igLog.webhooks, recentEvents: igLog.events, accounts };
}
