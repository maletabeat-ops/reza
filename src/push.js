// Web Push notifications for the installed app (new bookings, a client waiting), without third-party libraries:
// VAPID (RFC 8292) signing and aes128gcm payload encryption (RFC 8291) with Node's crypto.
// The VAPID key pair is derived from SESSION_SECRET, so no extra setting is needed (VAPID_SECRET can override it).
import crypto from "node:crypto";
import { q } from "./db.js";

const b64u = (buf) => Buffer.from(buf).toString("base64url");
let KEYS = null;
function keys() {
  if (KEYS) return KEYS;
  const seed = process.env.VAPID_SECRET || process.env.SESSION_SECRET || "dev-only-secret";
  const d = crypto.createHmac("sha256", seed).update("reza-vapid-v1").digest();
  const ecdh = crypto.createECDH("prime256v1"); ecdh.setPrivateKey(d);
  const pub = ecdh.getPublicKey(); // 65 bytes, uncompressed
  const key = crypto.createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: b64u(d), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) } });
  return (KEYS = { pub, publicKey: b64u(pub), key });
}
export const pushPublicKey = () => keys().publicKey;

export async function migratePush() {
  await q(`create table if not exists push_subs (
    endpoint text primary key,
    business_id text not null references businesses(id) on delete cascade,
    sub jsonb not null,
    updated_at timestamptz not null default now())`);
}

function vapidHeader(endpoint) {
  const { key, publicKey } = keys();
  const head = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const sub = process.env.CONTACT_EMAIL ? `mailto:${process.env.CONTACT_EMAIL}` : (process.env.PUBLIC_URL || "https://reza.app");
  const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub }));
  const sig = crypto.sign("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${publicKey}`;
}

// RFC 8291: one aes128gcm record
export function encryptPayload(sub, text) {
  const uaPub = Buffer.from(sub.keys.p256dh, "base64url"), auth = Buffer.from(sub.keys.auth, "base64url");
  const eph = crypto.createECDH("prime256v1"); eph.generateKeys();
  const asPub = eph.getPublicKey(), shared = eph.computeSecret(uaPub);
  const hmac = (k, d) => crypto.createHmac("sha256", k).update(d).digest();
  const ikm = hmac(hmac(auth, shared), Buffer.concat([Buffer.from("WebPush: info\0"), uaPub, asPub, Buffer.from([1])]));
  const salt = crypto.randomBytes(16), prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const c = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, body]);
}

const validSub = (s) => s && typeof s.endpoint === "string" && (/^https:\/\//.test(s.endpoint) || (process.env.PUSH_ALLOW_HTTP === "1" && /^http:\/\/localhost:/.test(s.endpoint))) && s.endpoint.length < 1000 &&
  s.keys && typeof s.keys.p256dh === "string" && typeof s.keys.auth === "string";

export async function saveSub(businessId, sub) {
  if (!validSub(sub)) return false;
  const clean = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
  await q(`insert into push_subs (endpoint, business_id, sub) values ($1, $2, $3)
           on conflict (endpoint) do update set business_id = excluded.business_id, sub = excluded.sub, updated_at = now()`,
    [clean.endpoint, businessId, JSON.stringify(clean)]);
  return true;
}
export const dropSub = (businessId, endpoint) => q(`delete from push_subs where business_id = $1 and endpoint = $2`, [businessId, String(endpoint || "")]);
export const countSubs = async (businessId) => +((await q(`select count(*)::int as n from push_subs where business_id = $1`, [businessId]))[0]?.n || 0);

// Send one notification to every device of the business; dead subscriptions (404/410) are removed.
export async function pushToBusiness(businessId, title, body, url = "/#dashboard") {
  let rows = [];
  try { rows = await q(`select endpoint, sub from push_subs where business_id = $1`, [businessId]); } catch { return 0; }
  let sent = 0;
  for (const r of rows) {
    const sub = typeof r.sub === "string" ? JSON.parse(r.sub) : r.sub;
    try {
      const res = await fetch(sub.endpoint, {
        method: "POST",
        headers: { authorization: vapidHeader(sub.endpoint), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "86400", urgency: "high" },
        body: encryptPayload(sub, JSON.stringify({ title, body: String(body).slice(0, 240), url })),
      });
      if (res.status === 404 || res.status === 410) await q(`delete from push_subs where endpoint = $1`, [sub.endpoint]);
      else if (res.ok) sent++;
      else console.warn(`[push] ${res.status} from ${new URL(sub.endpoint).host}`);
    } catch (err) { console.warn("[push]", err.message); }
  }
  return sent;
}
