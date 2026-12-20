// End-to-end API test: starts the server with a throwaway database and the test AI stub.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";

// A stand-in for the Instagram / Graph API so the Instagram flow runs offline.
const IG_PORT = 3997, IG_SECRET = "igsecret", igSent = [], waSent = [], gmailSent = [], mails = [], pushes = [];
const igMock = http.createServer((req, res) => {
  let body = ""; const chunks = []; req.on("data", (c) => { chunks.push(c); body += c; });
  req.on("end", () => {
    const u = new URL(req.url, "http://x"), out = (j) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(j)); };
    if (u.pathname.startsWith("/push/")) { pushes.push({ path: u.pathname, headers: req.headers, body: Buffer.concat(chunks) }); res.statusCode = u.pathname === "/push/gone" ? 410 : 201; return res.end(); }
    if (u.pathname === "/v3/smtp/email") { mails.push({ key: req.headers["api-key"], ...JSON.parse(body) }); return out({ messageId: "m" + mails.length }); }
    if (u.pathname === "/v27.0/oauth/access_token") return out(u.searchParams.get("code") === "good" && u.searchParams.get("client_secret") === IG_SECRET
      ? { access_token: "long", token_type: "bearer" }
      : { error: { message: "bad code" } });
    if (u.pathname === "/v27.0/me/assigned_instagram_accounts") return out({ data: [{ id: "1784", username: "studio_test" }] });
    if (u.pathname === "/v27.0/1784/subscribed_apps") return out({ success: true });
    if (u.pathname === "/v27.0/1784/messages") {
      if (req.headers.authorization !== "Bearer long") return out({ error: { message: "bad token" } });
      const j = JSON.parse(body); igSent.push(j); return out({ recipient_id: j.recipient.id, message_id: "m_out_" + igSent.length });
    }
    if (u.pathname === "/v27.0/555/subscribed_apps" || u.pathname === "/v27.0/111/register") return out({ success: true });
    if (u.pathname === "/v27.0/111") return out({ display_phone_number: "+33 6 11 22 33 44", verified_name: "Studio Test" });
    if (u.pathname === "/v27.0/111/messages") {
      if (req.headers.authorization !== "Bearer long") return out({ error: { message: "bad token" } });
      const j = JSON.parse(body); waSent.push(j); return out({ messages: [{ id: "wamid.out" + waSent.length }] });
    }
    if (u.pathname === "/token") {
      const f = new URLSearchParams(body), idt = "x." + Buffer.from(JSON.stringify({ email: "reza.test@gmail.com" })).toString("base64url") + ".y";
      if (f.get("grant_type") === "authorization_code") return out(f.get("code") === "gcode" ? { access_token: "ga1", refresh_token: "gr1", expires_in: 3600, id_token: idt } : { error: "invalid_grant" });
      return out(f.get("refresh_token") === "gr1" ? { access_token: "ga2", expires_in: 3600 } : { error: "invalid_grant" });
    }
    if (u.pathname === "/gmail/v1/users/me/messages/send") {
      if (!/^Bearer ga[12]$/.test(req.headers.authorization || "")) { res.statusCode = 401; return out({}); }
      gmailSent.push(Buffer.from(JSON.parse(body).raw, "base64url").toString("utf8")); return out({ id: "g" + gmailSent.length });
    }
    if (u.pathname === "/v27.0/4242") return out({ name: "Lena", username: "lena_ig" });
    res.statusCode = 404; out({});
  });
});
// A tiny SMTP server standing in for Gmail (outreach)
const smtpMails = [];
const smtpMock = net.createServer((sock) => {
  let data = false, buf = "", cur = { to: [], raw: "" };
  sock.write("220 mock\r\n");
  sock.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let i;
    while ((i = buf.indexOf("\r\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (data) { if (line === ".") { data = false; smtpMails.push(cur); cur = { to: [], raw: "" }; sock.write("250 ok\r\n"); } else cur.raw += line.replace(/^\./, "") + "\n"; continue; }
      const cmd = line.slice(0, 4).toUpperCase();
      if (cmd === "EHLO") sock.write("250-mock\r\n250 AUTH PLAIN LOGIN\r\n");
      else if (cmd === "AUTH") sock.write("235 ok\r\n");
      else if (cmd === "RCPT") { cur.to.push(line.match(/<(.+)>/)[1]); sock.write("250 ok\r\n"); }
      else if (cmd === "DATA") { data = true; sock.write("354 go\r\n"); }
      else if (cmd === "QUIT") { sock.write("221 bye\r\n"); sock.end(); }
      else sock.write("250 ok\r\n");
    }
  });
});
const SMTP_PORT = 3995;
const decodeMail = (raw) => { // headers + the text/plain part, quoted-printable decoded
  const subj = (raw.match(/^Subject: (.+(?:\n\s.+)*)/m) || [])[1] || "";
  const dec = (x) => x.replace(/=\?UTF-8\?Q\?(.+?)\?=/gi, (_, q) => Buffer.from(q.replace(/_/g, " ").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8")).replace(/\n\s+/g, "");
  const part = raw.split(/Content-Type: text\/plain[^\n]*\n/i)[1] || "";
  const b64 = /^Content-Transfer-Encoding: base64/im.test(part.split(/\n\n/)[0]);
  if (b64) return { subject: dec(subj), text: Buffer.from(part.split(/\n\n/)[1].split(/\n--/)[0].replace(/\s+/g, ""), "base64").toString("utf8").trim(), raw };
  const body = part.split(/\n--/)[0].replace(/^Content-Transfer-Encoding:[^\n]*\n/im, "").replace(/=\n/g, "").replace(/(=[0-9A-F]{2})+/gi, (m) => Buffer.from(m.split("=").slice(1).map((h) => parseInt(h, 16))).toString("utf8")).trim();
  return { subject: dec(subj), text: body, raw };
};
// A stand-in for the Stripe API
const ST_PORT = 3996, ST_HOOK = "whsec_test", stCalls = [];
const stSub = (lookup) => ({ id: "sub_1", object: "subscription", customer: "cus_1", status: "trialing", cancel_at_period_end: false,
  items: { data: [{ id: "si_1", price: { id: "price_" + lookup, lookup_key: lookup }, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] } });
let stLookup = "reza_solo_eur_v1", stCustomers = 0;
const stMock = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c));
  req.on("end", () => {
    const u = new URL(req.url, "http://x"), f = Object.fromEntries(new URLSearchParams(body)), out = (j, code = 200) => { res.statusCode = code; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(j)); };
    stCalls.push({ method: req.method, path: u.pathname, form: f, auth: req.headers.authorization });
    if (u.pathname === "/v1/prices" && req.method === "GET") return out({ data: [] });
    if (u.pathname === "/v1/prices") return out({ id: "price_" + f.lookup_key, lookup_key: f.lookup_key });
    if (u.pathname === "/v1/customers") return out({ id: "cus_" + (++stCustomers) });
    if (/^\/v1\/customers\/[^/]+\/balance_transactions$/.test(u.pathname)) return out({ id: "cbtxn_1", amount: Number(f.amount) });
    if (u.pathname.startsWith("/v1/coupons/") && req.method === "GET") return out({ error: { message: "No such coupon" } }, 404);
    if (u.pathname === "/v1/coupons") return out({ id: f.id, percent_off: Number(f.percent_off) });
    if (u.pathname === "/v1/checkout/sessions") return out({ id: "cs_1", url: "https://checkout.stripe.test/cs_1" });
    if (u.pathname === "/v1/billing_portal/sessions") return out({ url: "https://billing.stripe.test/p_1" });
    if (u.pathname === "/v1/subscriptions/sub_1" && req.method === "GET") return out(stSub(stLookup));
    if (u.pathname === "/v1/subscriptions/sub_1" && req.method === "POST") { stLookup = f["items[0][price]"].replace("price_", ""); return out(stSub(stLookup)); }
    if (u.pathname === "/v1/subscriptions/sub_1" && req.method === "DELETE") return out({ ...stSub(stLookup), status: "canceled" });
    out({ error: { message: "not mocked" } }, 404);
  });
});
const stHook = (event, secret = ST_HOOK) => {
  const raw = JSON.stringify(event), ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex");
  return fetch(BASE + "/api/stripe/webhook", { method: "POST", headers: { "content-type": "application/json", "stripe-signature": `t=${ts},v1=${sig}` }, body: raw });
};
const igHook = (messaging, asChanges = false) => {
  const entry = asChanges ? { id: "1784", time: Date.now(), changes: messaging.map((value) => ({ field: "messages", value })) } : { id: "1784", time: Date.now(), messaging };
  const raw = JSON.stringify({ object: "instagram", entry: [entry] });
  const sig = "sha256=" + crypto.createHmac("sha256", IG_SECRET).update(raw).digest("hex");
  return fetch(BASE + "/api/instagram/webhook", { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": sig }, body: raw });
};

const PORT = 3999, BASE = `http://localhost:${PORT}`, DB = "/tmp/reza-test-db";
let proc, cookie = "", slug = "", tgCode = "";

const call = async (path, { method = "GET", body, headers = {} } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json", cookie, ...headers }, body: body ? JSON.stringify(body) : undefined, redirect: "manual" });
  const set = r.headers.get("set-cookie"); if (set) cookie = set.split(";")[0];
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, json };
};
let UPD = Date.now();
const tgUpdate = (chatId, text) => call("/api/telegram", { method: "POST", body: { update_id: ++UPD, message: { message_id: 1, date: 0, chat: { id: chatId, type: "private" }, from: { id: chatId, first_name: "Anna" }, text } } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const doc = {
  biz: { name: "Studio Test", owner: "Test", kind: "nail technician", city: "Moscow", address: "Tverskaya 1", policy: "No refunds.",
    hours: { 0: ["09:00", "21:00"], 1: ["09:00", "21:00"], 2: ["09:00", "21:00"], 3: ["09:00", "21:00"], 4: ["09:00", "21:00"], 5: ["09:00", "21:00"], 6: ["09:00", "21:00"] },
    services: [{ name: "Manicure", price: 2500, duration: 90 }, { name: "Pedicure", price: 3200, duration: 90 }] },
  channels: { telegram: true }, mode: "auto", paused: false, tone: "warm", notes: {}, ob: {}, guard: { offtopic: true, pause: true },
};

before(async () => {
  fs.rmSync(DB, { recursive: true, force: true });
  if (process.env.TEST_DATABASE_URL) { // start from empty tables on a real Postgres
    const { default: postgres } = await import("postgres");
    const sql = postgres(process.env.TEST_DATABASE_URL, { onnotice: () => {} });
    await sql.unsafe("drop table if exists page_views, wa_accounts, ig_accounts, tg_business, tg_chats, businesses, users cascade"); await sql.end();
  }
  await new Promise((r) => igMock.listen(IG_PORT, r));
  await new Promise((r) => stMock.listen(ST_PORT, r));
  await new Promise((r) => smtpMock.listen(SMTP_PORT, r));
  proc = spawn("node", ["src/server.js"], { env: { ...process.env, PORT: String(PORT), PGLITE_DIR: DB, REZA_FAKE_AI: "1", CRON_SECRET: "k", DATABASE_URL: process.env.TEST_DATABASE_URL || "", PGSSL: "disable", TELEGRAM_BOT_TOKEN: "", PUBLIC_URL: BASE,
    INSTAGRAM_APP_ID: "app1", INSTAGRAM_APP_SECRET: IG_SECRET, INSTAGRAM_VERIFY_TOKEN: "vt", INSTAGRAM_CONFIG_ID: "cfg9", INSTAGRAM_OPEN: "1", WHATSAPP_CONFIG_ID: "wacfg", OUTREACH_SMTP_USER: "viktor@gmail.test", OUTREACH_SMTP_PASS: "abcd efgh ijkl mnop", OUTREACH_SMTP_HOST: "127.0.0.1", OUTREACH_SMTP_PORT: String(SMTP_PORT), GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsec", GOOGLE_TOKEN_BASE: `http://localhost:${IG_PORT}`, GMAIL_API_BASE: `http://localhost:${IG_PORT}`, WHATSAPP_OPEN: "1", BREVO_API_KEY: "bk", PUSH_ALLOW_HTTP: "1", MAIL_FROM: "hello@reza.test", MAIL_API_BASE: `http://localhost:${IG_PORT}`, IG_GRAPH_BASE: `http://localhost:${IG_PORT}`,
    ADMIN_EMAILS: "boss@test.dev", STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: ST_HOOK, STRIPE_API_BASE: `http://localhost:${ST_PORT}` }, stdio: "inherit" });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + "/api/health")).ok) return; } catch {} await wait(250); }
  throw new Error("server did not start");
});
after(() => { proc?.kill(); igMock.close(); stMock.close(); smtpMock.close(); });

test("English sign-up, and the business language follows the interface", async () => {
  const keep = cookie; cookie = "";
  const r = await call("/api/auth/signup", { method: "POST", body: { name: "Kate", email: "kate@test.ie", password: "secret1", sphere: "beauty", locale: "en", doc: { ...doc, biz: { ...doc.biz, tz: "Europe/Dublin" } } } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await call("/api/me")).json.business.locale, "en");
  assert.equal((await call("/api/profile", { method: "PUT", body: { locale: "fr" } })).status, 200);
  assert.equal((await call("/api/me")).json.business.locale, "fr");
  await call("/api/profile", { method: "PUT", body: { locale: "xx" } });
  assert.equal((await call("/api/me")).json.business.locale, "fr", "unknown languages are ignored");
  const demo = (await call("/api/demo/salon?locale=en")).json;
  assert.equal(demo.name, "Studio Mia");
  cookie = keep;
});

test("health", async () => {
  const r = await call("/api/health");
  assert.equal(r.status, 200); assert.equal(r.json.ok, true);
});

test("sign up, session and duplicate e-mail", async () => {
  const r = await call("/api/auth/signup", { method: "POST", body: { name: "Anna", email: "anna@test.dev", password: "secret1", sphere: "beauty", locale: "ru", doc } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  slug = r.json.business.slug; tgCode = r.json.business.tgCode;
  assert.match(slug, /^studio-test/);
  assert.equal(typeof r.json.doc, "object", "document is stored as JSON, not as a string");
  assert.equal(r.json.doc.biz.cur, "₸", "Russian-language sign-up without a time zone: Kazakhstan defaults");
  const me = await call("/api/me");
  assert.equal(me.json.user.email, "anna@test.dev");
  const dup = await call("/api/auth/signup", { method: "POST", body: { name: "X", email: "anna@test.dev", password: "secret1", sphere: "beauty", locale: "ru", doc } });
  assert.equal(dup.status, 409);
});

test("wrong password is rejected, right one logs in", async () => {
  const saved = cookie; cookie = "";
  assert.equal((await call("/api/auth/login", { method: "POST", body: { email: "anna@test.dev", password: "nope" } })).status, 401);
  assert.equal((await call("/api/auth/login", { method: "POST", body: { email: "anna@test.dev", password: "secret1" } })).status, 200);
  assert.ok(cookie && cookie !== saved);
});

test("forgotten password: a one-time link by email sets a new one", async () => {
  const saved = cookie; cookie = "";
  await new Promise((r) => setTimeout(r, 50)); mails.length = 0; // welcome emails of earlier sign-ups
  assert.equal((await call("/api/auth/signup", { method: "POST", body: { name: "Rita", email: "rita@test.dev", password: "secret1", sphere: "beauty", locale: "fr", doc } })).status, 200);
  cookie = "";
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(mails.length, 1, "a welcome email after sign-up");
  assert.match(mails[0].subject, /Bienvenue sur Réza/); assert.match(mails[0].htmlContent, /Ouvrir Réza/);
  mails.length = 0;
  assert.equal((await call("/api/auth/forgot", { method: "POST", body: { email: "nobody@test.dev" } })).status, 200, "same answer for unknown accounts");
  assert.equal(mails.length, 0);
  assert.equal((await call("/api/auth/forgot", { method: "POST", body: { email: "rita@test.dev" } })).status, 200);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].key, "bk"); assert.equal(mails[0].to[0].email, "rita@test.dev"); assert.match(mails[0].subject, /mot de passe Réza/, "in the language of the business");
  const token = mails[0].textContent.match(/#reset=([\w.-]+)/)[1];
  assert.equal((await call("/api/auth/reset", { method: "POST", body: { token: token + "x", password: "newpass1" } })).status, 400, "forged link");
  const r = await call("/api/auth/reset", { method: "POST", body: { token, password: "newpass1" } });
  assert.equal(r.status, 200); assert.equal(r.json.user.email, "rita@test.dev");
  assert.equal((await call("/api/auth/reset", { method: "POST", body: { token, password: "again12" } })).status, 400, "the link works once");
  cookie = "";
  assert.equal((await call("/api/auth/login", { method: "POST", body: { email: "rita@test.dev", password: "secret1" } })).status, 401);
  assert.equal((await call("/api/auth/login", { method: "POST", body: { email: "rita@test.dev", password: "newpass1" } })).status, 200);
  await call("/api/auth/forgot", { method: "POST", body: { email: "rita@test.dev" } }); // rate-limited: no second mail within a minute
  assert.equal(mails.length, 1);
  cookie = saved;
});

test("settings: change the login email and the password (both need the current password)", async () => {
  const saved = cookie; cookie = "";
  assert.equal((await call("/api/auth/signup", { method: "POST", body: { name: "Mia", email: "mia@test.dev", password: "secret1", sphere: "beauty", locale: "en", doc } })).status, 200);
  assert.equal((await call("/api/account/email", { method: "PUT", body: { email: "mia2@test.dev", password: "nope" } })).status, 401);
  assert.equal((await call("/api/account/email", { method: "PUT", body: { email: "anna@test.dev", password: "secret1" } })).status, 409, "address of another account");
  assert.equal((await call("/api/account/email", { method: "PUT", body: { email: "Mia2@test.dev", password: "secret1" } })).json.email, "mia2@test.dev");
  assert.equal((await call("/api/account/password", { method: "PUT", body: { current: "wrong", password: "newpass1" } })).status, 401);
  assert.equal((await call("/api/account/password", { method: "PUT", body: { current: "secret1", password: "newpass1" } })).status, 200);
  cookie = "";
  assert.equal((await call("/api/auth/login", { method: "POST", body: { email: "mia@test.dev", password: "secret1" } })).status, 401);
  assert.equal((await call("/api/auth/login", { method: "POST", body: { email: "mia2@test.dev", password: "newpass1" } })).status, 200);
  cookie = saved;
});

test("dashboard saves settings and keeps server-only fields", async () => {
  const st = await call("/api/state");
  const d = st.json.doc; d.biz.name = "Studio Renamed"; d.biz.cur = "$";
  const put = await call("/api/state", { method: "PUT", body: { doc: d, deleted: [] } });
  assert.equal(put.status, 200);
  assert.equal(put.json.doc.biz.name, "Studio Renamed");
  assert.equal(put.json.doc.biz.cur, "₸", "invalid currency is ignored");
});

let slot;
test("public catalogue lists the business and books a free slot once", async () => {
  const list = await call("/api/public/masters");
  assert.equal(list.status, 200);
  const m = list.json.masters.find((x) => x.slug === slug);
  assert.ok(m, "business is listed"); assert.ok(m.free.length > 0);
  slot = m.free[0];
  const body = { name: "Client", phone: "+7 900 000 00 00", svc: 0, date: slot.date, time: slot.time };
  assert.equal((await call(`/api/public/masters/${slug}/book`, { method: "POST", body })).status, 200);
  assert.equal((await call(`/api/public/masters/${slug}/book`, { method: "POST", body })).status, 409, "same slot twice");
  const one = (await call(`/api/public/masters/${slug}`)).json.master;
  assert.ok(one.freeBy && Array.isArray(one.freeBy[0]) && !one.freeBy[0].some((x) => x.date === body.date && x.time === body.time), "per-service times on the master page");
  const st = await call("/api/state");
  assert.equal(st.json.doc.items.filter((i) => i.source === "RZ").length, 1);
});

test("calendar feed: private link lists the bookings, a wrong token is 404", async () => {
  const link = await call("/api/calendar/link", { method: "POST", body: {} });
  assert.equal(link.status, 200);
  const url = new URL(link.json.url);
  assert.match(url.pathname, /^\/cal\/[a-f0-9]{36}\.ics$/);
  const r = await fetch(BASE + url.pathname);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /text\/calendar/);
  const ics = await r.text();
  assert.match(ics, /BEGIN:VCALENDAR/); assert.match(ics, /SUMMARY:Manicure — Client/);
  assert.equal((await call("/api/calendar/link", { method: "POST", body: {} })).json.url, link.json.url, "same link until reset");
  assert.equal((await fetch(BASE + "/cal/" + "0".repeat(36) + ".ics")).status, 404);
  const again = await call("/api/calendar/link", { method: "POST", body: { reset: true } });
  assert.notEqual(again.json.url, link.json.url);
  assert.equal((await fetch(BASE + url.pathname)).status, 404, "old link stops working");
});

test("deposit: owner's link and amount are sent after a booking; bad links are dropped", async () => {
  const d = (await call("/api/state")).json.doc;
  d.guard.deposit = true; d.biz.payLink = "javascript:alert(1)"; d.biz.depAmt = 20;
  assert.equal((await call("/api/state", { method: "PUT", body: { doc: d, deleted: [] } })).json.doc.biz.payLink, "", "non-https link removed");
  d.biz.payLink = "https://buy.stripe.com/test_123";
  const saved = (await call("/api/state", { method: "PUT", body: { doc: d, deleted: [] } })).json.doc;
  assert.equal(saved.biz.payLink, "https://buy.stripe.com/test_123"); assert.equal(saved.biz.depAmt, 20);
  const m = (await call("/api/public/masters")).json.masters.find((x) => x.slug === slug);
  const sl = m.free[m.free.length - 1];
  const r = await call(`/api/public/masters/${slug}/book`, { method: "POST", body: { name: "Dep Client", phone: "+7 900 111 22 33", svc: 0, date: sl.date, time: sl.time } });
  assert.equal(r.status, 200);
  assert.equal(r.json.deposit.amt, 20); assert.equal(r.json.deposit.link, "https://buy.stripe.com/test_123");
  const st = (await call("/api/state")).json.doc;
  const it = st.items.find((i) => i.client === "Dep Client");
  assert.equal(it.deposit, true); assert.equal(it.depAmt, 20);
  it.depPaid = true; it.status = "confirmed";
  const after = (await call("/api/state", { method: "PUT", body: { doc: st, deleted: [] } })).json.doc;
  assert.equal(after.items.find((i) => i.client === "Dep Client").depPaid, true);
  st.guard.deposit = false; await call("/api/state", { method: "PUT", body: { doc: after.guard ? { ...after, guard: { ...after.guard, deposit: false } } : st, deleted: [] } });
});

test("Telegram: client starts a chat, the AI books, the owner replies", async () => {
  await tgUpdate(555, `/start ${slug}`);
  const m = (await call("/api/public/masters")).json.masters.find((x) => x.slug === slug);
  const s = m.free[1];
  await tgUpdate(555, `BOOK ${s.date} ${s.time} Anna`);
  let st;
  for (let i = 0; i < 20; i++) { await wait(150); st = await call("/api/state"); if (st.json.doc.items.some((x) => x.source === "TG")) break; }
  const conv = st.json.doc.convos.find((c) => c.id === "tg555");
  assert.ok(conv, "conversation created");
  assert.ok(st.json.doc.items.some((x) => x.source === "TG" && x.date === s.date && x.time === s.time), "booking created by the AI");
  assert.ok(conv.msgs.some((x) => x.from === "bot"), "AI reply stored");
  const rep = await call("/api/convos/tg555/reply", { method: "POST", body: { text: "See you!" } });
  assert.equal(rep.status, 200);
  const c2 = rep.json.doc.convos.find((c) => c.id === "tg555");
  assert.equal(c2.human, true, "owner reply pauses the AI in this chat");
});

test("owner-confirm mode: Réza holds the slot, the owner confirms, the client is told; notifications can be turned off", async () => {
  let d = (await call("/api/state")).json.doc; d.biz.confirm = "owner"; d.biz.notify = { personal: false };
  await call("/api/state", { method: "PUT", body: { doc: d } });
  await tgUpdate(777, `/start ${slug}`);
  const m = (await call("/api/public/masters")).json.masters.find((x) => x.slug === slug);
  const s = m.free[3];
  await tgUpdate(777, `BOOK ${s.date} ${s.time} Vera`);
  let it;
  for (let i = 0; i < 20 && !it; i++) { await wait(150); it = (await call("/api/state")).json.doc.items.find((x) => x.client === "Vera"); }
  assert.equal(it?.status, "new", "waits for the owner");
  const m2 = (await call("/api/public/masters")).json.masters.find((x) => x.slug === slug);
  assert.ok(!m2.free.some((x) => x.date === s.date && x.time === s.time), "the slot is held meanwhile");
  const ok = await call(`/api/items/${it.id}/status`, { method: "POST", body: { status: "confirmed" } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.doc.items.find((x) => x.id === it.id).status, "confirmed");
  assert.ok(ok.json.doc.convos.find((c) => c.id === "tg777").msgs.some((x) => x.from === "bot" && /✅/.test(x.text)), "the client is told");
  // a stale dashboard copy cannot bring it back to "new"
  d = ok.json.doc; d.items.find((x) => x.id === it.id).status = "new";
  const put = await call("/api/state", { method: "PUT", body: { doc: d } });
  assert.equal(put.json.doc.items.find((x) => x.id === it.id).status, "confirmed");
  assert.equal(put.json.doc.biz.notify.personal, false);
  const no = await call(`/api/items/${it.id}/status`, { method: "POST", body: { status: "cancelled" } });
  assert.equal(no.json.doc.items.find((x) => x.id === it.id).status, "cancelled");
  assert.equal((await call(`/api/items/${it.id}/status`, { method: "POST", body: { status: "maybe" } })).status, 400);
  d = no.json.doc; delete d.biz.confirm; delete d.biz.notify;
  await call("/api/state", { method: "PUT", body: { doc: d } });
});

test("owner-confirm mode with expiry: the master is reminded, then the request expires and the client gets other times", async () => {
  const h = new Date().getUTCHours(), off = 12 - h; // a time zone where it is midday now
  let d = (await call("/api/state")).json.doc; const tz0 = d.biz.tz;
  d.biz.confirm = "owner"; d.biz.confirmAfter = 60; d.biz.confirmMiss = "cancel"; d.biz.tz = off === 0 ? "Etc/GMT" : `Etc/GMT${off > 0 ? "-" : "+"}${Math.abs(off)}`;
  await call("/api/state", { method: "PUT", body: { doc: d } });
  await tgUpdate(779, `/start ${slug}`);
  const m = (await call("/api/public/masters")).json.masters.find((x) => x.slug === slug);
  const s = m.free[m.free.length - 2];
  await tgUpdate(779, `BOOK ${s.date} ${s.time} Oksana`);
  let it;
  for (let i = 0; i < 20 && !it; i++) { await wait(150); it = (await call("/api/state")).json.doc.items.find((x) => x.client === "Oksana"); }
  assert.equal(it?.status, "new");
  const age = async (min) => { const st = (await call("/api/state")).json.doc; st.items.find((x) => x.id === it.id).createdAt = Date.now() - min * 60e3; await call("/api/state", { method: "PUT", body: { doc: st } }); await call("/api/cron/reminders?key=k"); return (await call("/api/state")).json.doc; };
  let st = await age(35);
  assert.equal(st.items.find((x) => x.id === it.id).status, "new", "still waiting");
  assert.equal(st.items.find((x) => x.id === it.id).nudged, true, "the master got a reminder");
  st = await age(65);
  const done = st.items.find((x) => x.id === it.id);
  assert.equal(done.status, "cancelled"); assert.equal(done.expired, true);
  assert.ok(st.convos.find((c) => c.id === "tg779").msgs.some((x) => x.from === "bot" && x.text.includes("🙏")), "the client is told and offered other times");
  delete st.biz.confirm; delete st.biz.confirmAfter; delete st.biz.confirmMiss; st.biz.tz = tz0;
  await call("/api/state", { method: "PUT", body: { doc: st } });
});

test("next-visit reminders need the client's own yes: asked once after booking, REMIND opts in, STOP opts out", async () => {
  let d = (await call("/api/state")).json.doc; const svc0 = JSON.parse(JSON.stringify(d.biz.services));
  d.biz.rebook = { on: true, ts: Date.now() }; d.biz.services.forEach((x) => { if (!x.addon) x.every = 3; });
  await call("/api/state", { method: "PUT", body: { doc: d } });
  await tgUpdate(780, `/start ${slug}`);
  const m = (await call("/api/public/masters")).json.masters.find((x) => x.slug === slug);
  const s = m.free[m.free.length - 3];
  await tgUpdate(780, `BOOK ${s.date} ${s.time} Nina`);
  let c;
  for (let i = 0; i < 20 && !c?.rebookAsked; i++) { await wait(150); c = (await call("/api/state")).json.doc.convos.find((x) => x.id === "tg780"); }
  assert.ok(c.rebookAsked && !c.rebookOK, "asked, not assumed");
  assert.ok(c.msgs.some((x) => x.from === "bot" && x.rebookQ && x.text.includes("Напомнить?")));
  await tgUpdate(780, "Да!");
  for (let i = 0; i < 20 && !c?.rebookOK; i++) { await wait(150); c = (await call("/api/state")).json.doc.convos.find((x) => x.id === "tg780"); }
  assert.ok(c.rebookOK?.ts && c.rebookOK.text === "Да!" && c.rebookOK.q?.weeks === 3, "the yes is kept with its date and words");
  await tgUpdate(780, "Больше не напоминайте!");
  for (let i = 0; i < 20 && !c?.noRebook; i++) { await wait(150); c = (await call("/api/state")).json.doc.convos.find((x) => x.id === "tg780"); }
  assert.ok(c.noRebook && !c.rebookOK, "STOP wins");
  d = (await call("/api/state")).json.doc; delete d.biz.rebook; d.biz.services = svc0;
  await call("/api/state", { method: "PUT", body: { doc: d } });
});

test("Telegram: while the owner handles the chat, the AI stays silent", async () => {
  await tgUpdate(555, "are you there?");
  await wait(400);
  const st = await call("/api/state");
  const conv = st.json.doc.convos.find((c) => c.id === "tg555");
  assert.equal(conv.msgs[conv.msgs.length - 1].from, "client");
  assert.equal(conv.status, "waiting");
});

test("Telegram Business: AI answers in the owner's own account, owner takeover pauses it", async () => {
  const send = (update) => call("/api/telegram", { method: "POST", body: { update_id: ++UPD, ...update } });
  await tgUpdate(900, `/start pro_${tgCode}`); // owner links notifications
  await send({ business_connection: { id: "bc1", user: { id: 900, first_name: "Owner" }, user_chat_id: 900, date: 0, rights: { can_reply: true }, is_enabled: true } });
  await wait(300);
  let st = await call("/api/state");
  assert.equal(st.json.doc.tgBiz?.enabled, true, "connection stored");
  await send({ business_message: { message_id: 1, date: 0, business_connection_id: "bc1", chat: { id: 901, type: "private", first_name: "Lena" }, from: { id: 901, first_name: "Lena" }, text: "hello" } });
  for (let i = 0; i < 20; i++) { await wait(150); st = await call("/api/state"); if (st.json.doc.convos.find((c) => c.id === "tg901")?.msgs.some((m) => m.from === "bot")) break; }
  let c = st.json.doc.convos.find((x) => x.id === "tg901");
  assert.ok(c, "conversation from the owner's account");
  assert.equal(c.bizConn, "bc1");
  assert.ok(c.msgs.some((m) => m.from === "bot"), "AI replied");
  await send({ business_message: { message_id: 2, date: 0, business_connection_id: "bc1", chat: { id: 901, type: "private", first_name: "Lena" }, from: { id: 900, first_name: "Owner" }, text: "I will take it from here" } });
  await wait(400);
  st = await call("/api/state");
  c = st.json.doc.convos.find((x) => x.id === "tg901");
  assert.equal(c.human, true, "owner wrote personally, AI paused");
  await send({ business_message: { message_id: 3, date: 0, business_connection_id: "bc1", chat: { id: 901, type: "private", first_name: "Lena" }, from: { id: 901 }, text: "ok thanks" } });
  await wait(400);
  st = await call("/api/state");
  c = st.json.doc.convos.find((x) => x.id === "tg901");
  assert.equal(c.msgs[c.msgs.length - 1].from, "client", "AI stays silent after the owner took over");
});

test("without an AI key the client still gets prices, free times and the booking link", async () => {
  await tgUpdate(777, `/start ${slug}`);
  const last = async () => { const c = (await call("/api/state")).json.doc.convos.find((x) => x.id === "tg777"); return c; };
  await tgUpdate(777, "NOAI hi"); await wait(400);
  let c = await last();
  const r1 = c.msgs.at(-1);
  assert.equal(r1.from, "bot");
  assert.match(r1.text, /Manicure/); assert.match(r1.text, new RegExp(`/m/${slug}`));
  assert.equal(c.status, "waiting");
  await tgUpdate(777, "NOAI again"); await wait(400);
  c = await last(); assert.equal(c.msgs.at(-1).from, "bot"); assert.doesNotMatch(c.msgs.at(-1).text, /Manicure/, "short acknowledgement");
  await tgUpdate(777, "NOAI third"); await wait(400);
  c = await last(); assert.equal(c.msgs.at(-1).from, "client", "no repeated acknowledgements");
});

test("chat on the master's page: AI answers, books, and the owner's reply reaches the visitor", async () => {
  const chat = (body) => call(`/api/public/masters/${slug}/chat`, { method: "POST", body });
  const r1 = await chat({ text: "hello" });
  assert.equal(r1.status, 200, JSON.stringify(r1.json));
  const sid = r1.json.sid;
  assert.match(sid, /^[A-Za-z0-9_-]{20,40}$/);
  assert.deepEqual(r1.json.replies, ["Hello from test AI"]);
  assert.equal((await call(`/api/public/masters/${slug}/chat?sid=short`)).status, 400, "chat ids must be long and random");

  const m = (await call("/api/public/masters")).json.masters.find((x) => x.slug === slug);
  const s = m.free[m.free.length - 1];
  const r2 = await chat({ sid, text: `BOOK ${s.date} ${s.time} Marie` });
  assert.deepEqual(r2.json.replies, ["Booked"]);
  const st = await call("/api/state");
  const it = st.json.doc.items.find((x) => x.client === "Marie" && x.source === "WEB");
  assert.ok(it, "booking from the page chat");
  assert.equal(st.json.doc.convos.find((c) => c.id === "web" + sid).ch, "WEB");

  // the owner answers from the dashboard; the visitor sees it on the page
  assert.equal((await call(`/api/convos/web${sid}/reply`, { method: "POST", body: { text: "Merci, à bientôt !" } })).status, 200);
  const view = await call(`/api/public/masters/${slug}/chat?sid=${sid}`);
  assert.equal(view.json.msgs.at(-1).from, "owner");
  assert.equal(view.json.msgs.at(-1).text, "Merci, à bientôt !");
  assert.ok(!view.json.msgs.some((x) => x.text === "note_takeover"), "internal notes stay hidden");

  // another visitor cannot read this chat without its id
  const other = await chat({ text: "NOAI salut" });
  assert.notEqual(other.json.sid, sid);
  assert.match(other.json.replies[0], /Manicure/, "basic mode without AI: prices");
  assert.doesNotMatch(other.json.replies[0], /\/m\//, "no link to the page the visitor is already on");
});

const waHook = (changes) => {
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "555", changes }] });
  const sig = "sha256=" + crypto.createHmac("sha256", IG_SECRET).update(raw).digest("hex");
  return fetch(BASE + "/api/whatsapp/webhook", { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": sig }, body: raw });
};
const waMsg = (id, text) => [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "111", display_phone_number: "33611223344" },
  contacts: [{ wa_id: "33699887766", profile: { name: "Julie" } }], messages: [{ from: "33699887766", id, timestamp: "1", type: "text", text: { body: text } }] } }];

test("WhatsApp: embedded signup, AI answers and books with the phone, owner's app reply pauses the AI", async () => {
  assert.equal(await (await fetch(BASE + "/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=77")).text(), "77");
  assert.equal((await fetch(BASE + "/api/whatsapp/webhook", { method: "POST", headers: { "x-hub-signature-256": "sha256=00" }, body: "{}" })).status, 403);
  const me = await call("/api/me");
  assert.equal(me.json.business.waReady, true); assert.equal(me.json.business.wa.configId, "wacfg");
  assert.equal((await call("/api/whatsapp/connect", { method: "POST", body: { code: "bad", wabaId: "555", phoneId: "111" } })).status, 400);
  const con = await call("/api/whatsapp/connect", { method: "POST", body: { code: "good", wabaId: "555", phoneId: "111" } });
  assert.equal(con.status, 200, JSON.stringify(con.json)); assert.equal(con.json.number, "+33 6 11 22 33 44");
  assert.equal((await call("/api/state")).json.doc.wa.connected, true);

  await waHook(waMsg("wamid.1", "Bonjour")); await wait(500);
  assert.equal(waSent.at(-1).to, "33699887766"); assert.match(waSent.at(-1).text.body, /Hello from test AI/);
  await waHook(waMsg("wamid.1", "Bonjour")); await wait(300);
  assert.equal(waSent.length, 1, "Meta retry is ignored");

  const m = (await call("/api/public/masters")).json.masters.find((x) => x.slug === slug);
  const sl = m.free[Math.floor(m.free.length / 2)];
  await waHook(waMsg("wamid.2", `BOOK ${sl.date} ${sl.time} Julie`)); await wait(500);
  const d = (await call("/api/state")).json.doc;
  const bk = d.items.find((i) => i.convo === "wa33699887766" && i.status !== "cancelled");
  assert.ok(bk, "booked from WhatsApp"); assert.equal(bk.source, "WA"); assert.equal(bk.phone, "+33699887766");

  // the owner answers from the WhatsApp Business app (coexistence echo): the AI stops in this chat
  await waHook([{ field: "smb_message_echoes", value: { metadata: { phone_number_id: "111" }, message_echoes: [{ from: "33611223344", to: "33699887766", id: "wamid.e1", type: "text", text: { body: "Je m'en occupe" } }] } }]);
  await wait(400);
  const n = waSent.length;
  await waHook(waMsg("wamid.3", "Merci")); await wait(400);
  assert.equal(waSent.length, n, "AI silent after the owner's own reply");
  const c = (await call("/api/state")).json.doc.convos.find((x) => x.id === "wa33699887766");
  assert.equal(c.human, true); assert.equal(c.ch, "WA");

  // a reply typed in Réza goes out through WhatsApp
  const rep = await call(`/api/convos/${c.id}/reply`, { method: "POST", body: { text: "À demain !" } });
  assert.equal(rep.status, 200); assert.equal(waSent.at(-1).text.body, "À demain !");

  assert.equal((await call("/api/whatsapp/disconnect", { method: "POST", body: {} })).status, 200);
  assert.equal((await call("/api/state")).json.doc.wa, null);
});

test("Instagram: one-button login, webhook checks, AI answers in Direct, owner takeover", async () => {
  { const d0 = (await call("/api/state")).json.doc; d0.biz.tz = "Europe/Paris"; await call("/api/state", { method: "PUT", body: { doc: d0 } }); } // Instagram is open in France: EU rules
  // webhook verification by Meta
  assert.equal(await (await fetch(BASE + "/api/instagram/webhook?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=123")).text(), "123");
  assert.equal((await fetch(BASE + "/api/instagram/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1")).status, 403);
  assert.equal((await fetch(BASE + "/api/instagram/webhook", { method: "POST", headers: { "x-hub-signature-256": "sha256=00" }, body: "{}" })).status, 403, "unsigned delivery rejected");

  // "Connect Instagram" sends the owner to the Facebook Login for Business dialog with a signed state
  const go = await fetch(BASE + "/api/instagram/connect", { headers: { cookie }, redirect: "manual" });
  assert.equal(go.status, 302);
  const auth = new URL(go.headers.get("location"));
  assert.equal(auth.host, "www.facebook.com");
  assert.equal(auth.searchParams.get("config_id"), "cfg9");
  assert.equal(auth.searchParams.get("redirect_uri"), BASE + "/api/instagram/callback");
  assert.equal(auth.searchParams.get("scope"), null, "Unified login takes permissions from the configuration");
  const state = auth.searchParams.get("state");
  const forged = await fetch(BASE + "/api/instagram/callback?code=good&state=forged", { redirect: "manual" });
  assert.match(forged.headers.get("location"), /ig=denied/);
  const bad = await fetch(BASE + `/api/instagram/callback?code=bad&state=${encodeURIComponent(state)}`, { redirect: "manual" });
  assert.match(bad.headers.get("location"), /ig=error/);
  const cb = await fetch(BASE + `/api/instagram/callback?code=good&state=${encodeURIComponent(state)}`, { redirect: "manual" });
  assert.match(cb.headers.get("location"), /ig=ok/);
  let st = await call("/api/state");
  assert.equal(st.json.doc.ig?.username, "studio_test");
  assert.equal(st.json.doc.channels.instagram, true);
  // the dashboard cannot overwrite the server-owned connection
  const d = st.json.doc; d.ig = null;
  assert.equal((await call("/api/state", { method: "PUT", body: { doc: d, deleted: [] } })).json.doc.ig?.username, "studio_test");

  // a client writes in Direct → the AI answers through the Send API
  assert.equal((await igHook([{ sender: { id: "4242" }, recipient: { id: "1784" }, timestamp: Date.now(), message: { mid: "m1", text: "hello" } }])).status, 200);
  for (let i = 0; i < 20 && !igSent.length; i++) await wait(150);
  assert.equal(igSent.length, 1, "AI reply sent to Instagram");
  assert.equal(igSent[0].recipient.id, "4242");
  assert.match(igSent[0].message.text, /\(AI\)[\s\S]*Hello from test AI/, "the first AI reply says it is an AI (AI Act art. 50)");
  await igHook([{ sender: { id: "4242" }, recipient: { id: "1784" }, timestamp: Date.now(), message: { mid: "m1", text: "hello" } }]); // Meta retry
  // Instagram echoes our own reply back: it must not count as the owner typing
  await igHook([{ sender: { id: "1784" }, recipient: { id: "4242" }, timestamp: Date.now(), message: { mid: "m_out_1", text: "x", is_echo: true } }]);
  await wait(400);
  st = await call("/api/state");
  let c = st.json.doc.convos.find((x) => x.id === "ig4242");
  assert.ok(c, "conversation created");
  assert.equal(c.ch, "IG"); assert.equal(c.name, "Lena (@lena_ig)");
  assert.equal(c.msgs.filter((m) => m.from === "client").length, 1, "duplicate delivery ignored");
  assert.ok(c.msgs.some((m) => m.from === "bot"));
  assert.equal(c.human, false, "own echo is not a takeover");
  // the same event can also arrive in the "changes" format
  await igHook([{ sender: { id: "5151" }, recipient: { id: "1784" }, timestamp: String(Date.now()), message: { mid: "m_ch", text: "hi there" } }], true);
  for (let i = 0; i < 20 && igSent.length < 2; i++) await wait(150);
  assert.equal(igSent.length, 2, "reply to a message delivered as changes");
  assert.equal(igSent[1].recipient.id, "5151");
  // its echo may carry an id we have not seen yet (it arrives before the send returns): matched by text, no takeover
  await igHook([{ sender: { id: "1784" }, recipient: { id: "5151" }, timestamp: Date.now(), message: { mid: "m_unknown", text: igSent[1].message.text, is_echo: true } }]);
  await wait(300);
  assert.equal((await call("/api/state")).json.doc.convos.find((x) => x.id === "ig5151").human, false, "own echo with an unknown id is not a takeover");

  // the owner answers from the Instagram app → AI pauses in this chat
  await igHook([{ sender: { id: "1784" }, recipient: { id: "4242" }, timestamp: Date.now(), message: { mid: "m_owner", text: "I will answer", is_echo: true } }]);
  await wait(300);
  await igHook([{ sender: { id: "4242" }, recipient: { id: "1784" }, timestamp: Date.now(), message: { mid: "m2", text: "ok" } }]);
  await wait(400);
  st = await call("/api/state");
  c = st.json.doc.convos.find((x) => x.id === "ig4242");
  assert.equal(c.human, true);
  assert.equal(igSent.length, 2, "AI silent after takeover");

  // a reply from the Reza dashboard goes to Direct
  assert.equal((await call("/api/convos/ig4242/reply", { method: "POST", body: { text: "See you!" } })).status, 200);
  assert.equal(igSent.at(-1).message.text, "See you!");

  // outreach: with "I write first" the owner's first message does not pause the AI; Réza answers the reply
  st = await call("/api/state");
  const od = st.json.doc; od.guard = { ...od.guard, ownerFirst: true };
  await call("/api/state", { method: "PUT", body: { doc: od, deleted: [] } });
  await igHook([{ sender: { id: "1784" }, recipient: { id: "7777" }, timestamp: Date.now(), message: { mid: "m_first", text: "Hello! Can I show you Réza?", is_echo: true } }]);
  await wait(300);
  const sentBefore = igSent.length;
  await igHook([{ sender: { id: "7777" }, recipient: { id: "1784" }, timestamp: Date.now(), message: { mid: "m_yes", text: "Yes, show me" } }]);
  for (let i = 0; i < 20 && igSent.length === sentBefore; i++) await wait(150);
  assert.equal(igSent.length, sentBefore + 1, "AI answers after the owner wrote first");
  c = (await call("/api/state")).json.doc.convos.find((x) => x.id === "ig7777");
  assert.equal(c.human, false); assert.ok(c.outreach);
  assert.equal(c.msgs[0].from, "owner");

  // disconnect
  await call("/api/instagram/disconnect", { method: "POST", body: {} });
  st = await call("/api/state");
  assert.equal(st.json.doc.ig, null);
  assert.equal((await call("/api/me")).json.business.igReady, true);
});

test("salon mode: team, plans, booking a chosen master, two masters at the same time", async () => {
  let me = await call("/api/me");
  assert.equal(me.json.business.plan.id, "solo");
  assert.ok(me.json.business.plan.trialEnds > Date.now());
  const st = await call("/api/state"), d = st.json.doc;
  d.team = { kind: "salon", staff: [
    { id: "lea", name: "Lea", role: "nails", services: [], off: [] },
    { id: "mia", name: "Mia", role: "pedicure", services: ["Pedicure"], off: [] },
    { id: "x", name: "", services: [] }, // dropped: no name
  ] };
  const put = await call("/api/state", { method: "PUT", body: { doc: d, deleted: [] } });
  assert.equal(put.json.doc.team.staff.length, 2);
  me = await call("/api/me");
  assert.equal(me.json.business.plan.id, "team");
  assert.equal(me.json.business.plan.staff, 2);

  const m = (await call("/api/public/masters")).json.masters.find((x) => x.slug === slug);
  assert.equal(m.team.length, 2);
  const s = m.free.find((x) => x.staff.length === 2);
  assert.ok(s, "a slot where both masters are free");
  const book = (staff, svc) => call(`/api/public/masters/${slug}/book`, { method: "POST", body: { name: "C" + staff, phone: "+33 6 00 00 00 00", svc, date: s.date, time: s.time, staff } });
  assert.equal((await book("mia", 0)).status, 409, "Mia does not do manicures");
  assert.equal((await book("mia", 1)).status, 200);
  assert.equal((await book("lea", 0)).status, 200, "Lea is still free at the same time");
  assert.equal((await book("lea", 1)).status, 409, "both masters are now busy");

  // the AI books a named master through Telegram
  const s2 = m.free.find((x) => x.staff.includes("mia") && x.date !== s.date); // another day: the earlier visit may be longer than an hour
  await tgUpdate(4321, `/start ${slug}`);
  await tgUpdate(4321, `BOOK ${s2.date} ${s2.time} Olga WITH Mia`);
  let it;
  for (let i = 0; i < 20 && !it; i++) { await wait(150); it = (await call("/api/state")).json.doc.items.find((x) => x.client === "Olga"); }
  assert.equal(it?.staffName, "Mia");

  // back to solo for the rest of the tests
  const d2 = (await call("/api/state")).json.doc; d2.team = { kind: "solo", staff: [] };
  await call("/api/state", { method: "PUT", body: { doc: d2, deleted: [] } });
});

test("deleting an item from the dashboard removes it on the server", async () => {
  const st = await call("/api/state");
  const d = st.json.doc, gone = d.items[0].id;
  d.items = d.items.filter((i) => i.id !== gone);
  const put = await call("/api/state", { method: "PUT", body: { doc: d, deleted: [gone] } });
  assert.ok(!put.json.doc.items.some((i) => i.id === gone));
});

test("currency can be switched to a valid value only", async () => {
  const st = await call("/api/state");
  const d = st.json.doc; d.biz.cur = "€";
  assert.equal((await call("/api/state", { method: "PUT", body: { doc: d } })).json.doc.biz.cur, "€");
  d.biz.cur = "$";
  assert.equal((await call("/api/state", { method: "PUT", body: { doc: d } })).json.doc.biz.cur, "€");
  d.biz.cur = "₽";
  assert.equal((await call("/api/state", { method: "PUT", body: { doc: d } })).json.doc.biz.cur, "€", "roubles cannot be chosen");
});

test("reminders endpoint is protected", async () => {
  assert.equal((await call("/api/cron/reminders")).status, 403);
  const ok = await call("/api/cron/reminders?key=k");
  assert.equal(ok.status, 200); assert.equal(ok.json.ok, true);
});

test("subscription: pay after the free month, webhook activates it, plan follows the team", async () => {
  let me = await call("/api/me");
  assert.equal(me.json.business.stripeReady, true);
  // Russia and Belarus: no sign-up at all
  const keepC = cookie; cookie = "";
  assert.equal((await call("/api/auth/signup", { method: "POST", body: { name: "Ivan", email: "ivan@test.ru", password: "secret1", sphere: "beauty", locale: "ru", doc: { ...doc, biz: { ...doc.biz, tz: "Europe/Moscow" } } } })).status, 403);
  assert.equal((await call("/api/auth/signup", { method: "POST", body: { name: "Ivan", email: "ivan2@test.ru", password: "secret1", sphere: "beauty", locale: "ru", doc: { ...doc, biz: { ...doc.biz, cur: "₽", tz: "Asia/Almaty" } } } })).status, 403);
  cookie = keepC;
  assert.equal(me.json.business.payable, true);
  // regional prices
  const kz = (await call("/api/public/pricing?tz=Asia/Almaty")).json;
  assert.equal(kz.zone, "C"); assert.deepEqual(kz.plans.map((p) => p.eur), [9, 24, 49]); assert.equal(kz.plans[0].local.cur, "₸");
  assert.deepEqual((await call("/api/public/pricing?tz=Europe/Belgrade")).json.plans.map((p) => p.eur), [12, 29, 59]);
  assert.deepEqual((await call("/api/public/pricing?tz=Europe/Paris")).json.plans.map((p) => p.eur), [19, 49, 99]);
  // the salon moves to Lyon
  const dz = (await call("/api/state")).json.doc; dz.biz.tz = "Europe/Paris";
  await call("/api/state", { method: "PUT", body: { doc: dz, deleted: [] } });
  me = await call("/api/me");
  assert.equal(me.json.business.zone, "A"); assert.equal(me.json.business.plan.eur, 19);
  const go = await call("/api/billing/checkout", { method: "POST", body: {} });
  assert.equal(go.status, 200, JSON.stringify(go.json));
  assert.equal(go.json.url, "https://checkout.stripe.test/cs_1");
  const price = stCalls.find((c) => c.path === "/v1/prices" && c.method === "POST");
  assert.equal(price.form.lookup_key, "reza_solo_eur_v1"); assert.equal(price.form.unit_amount, "1900"); assert.equal(price.form["recurring[interval]"], "month");
  const session = stCalls.find((c) => c.path === "/v1/checkout/sessions");
  assert.equal(session.form.mode, "subscription"); assert.equal(session.auth, "Bearer sk_test_x");
  assert.ok(Number(session.form["subscription_data[trial_end]"]) > Date.now() / 1000 + 20 * 86400, "first charge after the free month");

  assert.equal((await stHook({ type: "customer.subscription.created", data: { object: stSub("reza_solo_eur_v1") } }, "whsec_wrong")).status, 400, "forged webhook rejected");
  assert.equal((await stHook({ type: "customer.subscription.created", data: { object: stSub("reza_solo_eur_v1") } })).status, 200);
  me = await call("/api/me");
  assert.equal(me.json.business.plan.billing.status, "trialing");
  assert.equal(me.json.business.plan.paid, true);
  assert.equal((await call("/api/billing/checkout", { method: "POST", body: {} })).status, 409, "no second subscription");
  assert.equal((await call("/api/billing/portal", { method: "POST", body: {} })).json.url, "https://billing.stripe.test/p_1");

  // the team grows to 2 masters → plan "team"
  const d = (await call("/api/state")).json.doc;
  d.team = { kind: "salon", staff: [{ id: "a", name: "A", services: [], off: [] }, { id: "b", name: "B", services: [], off: [] }] };
  await call("/api/state", { method: "PUT", body: { doc: d, deleted: [] } });
  assert.equal((await call("/api/billing/sync", { method: "POST", body: {} })).json.changed, true);
  me = await call("/api/me");
  assert.equal(me.json.business.plan.billing.plan, "team");
  // a customer edit in the dashboard cannot fake a payment
  const d2 = (await call("/api/state")).json.doc; d2.billing = { status: "active" }; d2.paidUntil = Date.now() + 1e12;
  const put = await call("/api/state", { method: "PUT", body: { doc: d2, deleted: [] } });
  assert.equal(put.json.doc.billing.plan, "team");
});

test("referral: the invited master gets 4 weeks, the inviter +3 weeks when she starts and a month when she pays", async () => {
  const keep = cookie; cookie = "";
  await call("/api/auth/signup", { method: "POST", body: { name: "Lea", email: "inviter@test.fr", password: "secret1", sphere: "beauty", locale: "fr", doc: { ...doc, biz: { ...doc.biz, tz: "Europe/Paris" } } } });
  const r = (await call("/api/referral")).json;
  assert.match(r.code, /^[0-9a-f]{10}$/); assert.equal(r.invited, 0);
  const inviterTrial = (await call("/api/me")).json.business.plan.trialEnds;
  const inviterCookie = cookie; cookie = "";
  const zoe = (await call("/api/auth/signup", { method: "POST", body: { name: "Zoe", email: "invited@test.fr", password: "secret1", sphere: "beauty", locale: "fr", ref: r.code, doc: { ...doc, biz: { ...doc.biz, tz: "Europe/Paris" } } } })).json;
  const me = (await call("/api/me")).json;
  const { invitedTrialDays } = await import("../src/logic.js"), inv = invitedTrialDays(); // 30 during the launch offer, then 28
  assert.ok(me.business.plan.trialEnds - Date.now() > (inv - 1) * 864e5 && me.business.plan.trialEnds - Date.now() < (inv + 1) * 864e5, "invited: four free weeks (a month during the launch offer)");
  assert.equal(me.business.plan.locked, false);
  // her first real client gets an answer → the inviter earns three weeks
  await tgUpdate(7001, `/start ${zoe.business.slug}`); await tgUpdate(7001, "bonjour");
  const invCookie = cookie; cookie = inviterCookie;
  let act; for (let i = 0; i < 20; i++) { await wait(150); act = (await call("/api/referral")).json; if (act.active) break; }
  assert.equal(act.active, 1); assert.equal(act.bonuses, 1);
  const afterActive = (await call("/api/me")).json.business.plan.trialEnds;
  assert.ok(afterActive - inviterTrial > 20 * 864e5, "+3 weeks for the inviter");
  cookie = invCookie;
  // she subscribes, and her first real payment arrives
  assert.equal((await call("/api/billing/checkout", { method: "POST", body: {} })).status, 200);
  const cus = "cus_" + stCustomers;
  const sub = { ...stSub("reza_solo_eur_v1"), id: "sub_9", customer: cus, status: "active" };
  assert.equal((await stHook({ type: "customer.subscription.updated", data: { object: sub } })).status, 200);
  cookie = inviterCookie;
  const after = (await call("/api/referral")).json;
  assert.equal(after.invited, 1); assert.equal(after.paying, 1); assert.equal(after.months, 1);
  assert.ok((await call("/api/me")).json.business.plan.trialEnds - afterActive > 29 * 864e5, "inviter not paying yet: a month added to the free period");
  // the reward is given once
  await stHook({ type: "customer.subscription.updated", data: { object: sub } });
  assert.equal((await call("/api/referral")).json.months, 1);
  // she cancels: she no longer counts as paying (tiers follow friends who pay now), the earned month stays
  await stHook({ type: "customer.subscription.deleted", data: { object: { ...sub, status: "canceled" } } });
  const gone = (await call("/api/referral")).json;
  assert.equal(gone.paying, 0); assert.equal(gone.months, 1); assert.equal(gone.discount, 0);
  // a forged code does nothing
  cookie = "";
  await call("/api/auth/signup", { method: "POST", body: { name: "X", email: "forged@test.fr", password: "secret1", sphere: "beauty", locale: "fr", ref: "nope", doc } });
  assert.ok((await call("/api/me")).json.business.plan.trialEnds - Date.now() < 22 * 864e5);
  cookie = keep;
});

test("after the free period the AI pauses, except for the owner of Réza and free-pilot regions", async () => {
  process.env.ADMIN_EMAILS = "boss@test.dev";
  const { lockedDoc } = await import("../src/access.js");
  const old = { biz: { tz: "Europe/Paris" }, trialStart: Date.now() - 30 * 864e5 };
  assert.equal(lockedDoc(old, "someone@test.fr"), true, "3 weeks + 3 days of grace are over");
  assert.equal(lockedDoc({ ...old, trialStart: Date.now() - 22 * 864e5 }, "someone@test.fr"), false, "still in the grace days");
  assert.equal(lockedDoc({ ...old, paidUntil: Date.now() + 864e5 }, "someone@test.fr"), false, "paid");
  assert.equal(lockedDoc(old, "boss@test.dev"), false, "admin");
  const { blockedDoc } = await import("../src/access.js");
  assert.equal(blockedDoc({ biz: { tz: "Europe/Moscow" } }, "someone@test.fr"), true, "Russia: no service");
  assert.equal(blockedDoc({ biz: { tz: "Europe/Moscow" } }, "boss@test.dev"), false, "the owner can still test");
  assert.equal(blockedDoc({ biz: { tz: "Asia/Almaty", cur: "₸" } }, "someone@test.fr"), false);
  assert.equal(lockedDoc({ ...old, trialDays: 45 }, "someone@test.fr"), false, "earned weeks");
});

test("account deletion needs the password and removes the business", async () => {
  assert.equal((await call("/api/account", { method: "DELETE", body: { password: "wrong" } })).status, 401);
  assert.equal((await call("/api/account", { method: "DELETE", body: { password: "secret1" } })).status, 200);
  assert.ok(stCalls.some((c) => c.method === "DELETE" && c.path === "/v1/subscriptions/sub_1"), "card payments stop with the account");
  const list = await call("/api/public/masters");
  assert.ok(!list.json.masters.some((m) => m.slug === slug));
});

test("owner statistics: only for the admin, anonymous visit counters", async () => {
  assert.equal((await call("/api/admin/stats")).status, 401, "needs a session");
  const keep = cookie; cookie = "";
  await call("/api/auth/signup", { method: "POST", body: { name: "Boss", email: "boss@test.dev", password: "secret1", sphere: "beauty", locale: "ru", doc } });
  assert.equal((await call("/api/me")).json.user.admin, true);
  for (const tz of ["Europe/Paris", "Europe/Paris", "Europe/Moscow"]) await call("/api/track", { method: "POST", body: { path: "site", tz, ref: "https://l.instagram.com/x" } });
  await call("/api/track", { method: "POST", body: { path: "../etc", tz: "Mars/Base" } });
  const st = await call("/api/admin/stats");
  assert.equal(st.status, 200);
  assert.ok(st.json.totals.businesses >= 1);
  assert.deepEqual(st.json.viewsByCountry.find(([k]) => k === "FR"), ["FR", 2]);
  assert.ok(st.json.viewsByRef.some(([k]) => k === "instagram.com"));
  assert.ok(st.json.viewsByPath.some(([k]) => k === "other"), "unknown paths are not stored as given");
  assert.ok(st.json.businesses.some((b) => b.country === "RU" || b.country === "FR" || b.country === "?Eur"));
  // one click: the admin's business becomes Réza's sales assistant
  assert.equal((await call("/api/admin/sales-profile", { method: "POST", body: {} })).status, 200);
  const sp = (await call("/api/state")).json.doc;
  assert.equal(sp.biz.name, "Réza"); assert.equal(sp.biz.bookVia, "link"); assert.equal(sp.guard.ownerFirst, true);
  assert.ok(sp.biz.services.some((x) => x.price === 9)); assert.match(sp.biz.policy, /monreza\.fr\/ru#demo/);
  cookie = "";
  await call("/api/auth/login", { method: "POST", body: { email: "anna@test.dev", password: "secret1" } });
  // anna's account is deleted earlier in this file; a fresh non-admin account must get 403
  await call("/api/auth/signup", { method: "POST", body: { name: "Ann", email: "plain@test.dev", password: "secret1", sphere: "beauty", locale: "fr", doc } });
  assert.equal((await call("/api/admin/stats")).status, 403);
  assert.equal((await call("/api/admin/sales-profile", { method: "POST", body: {} })).status, 403);
  cookie = keep;
});

test("outreach: admin imports contacts, letters are personalised, sent slowly, unsubscribe and tracking work", async () => {
  assert.ok([401, 403].includes((await call("/api/admin/outreach")).status), "not for regular pros");
  const keep = cookie; cookie = "";
  const login = await call("/api/auth/login", { method: "POST", body: { email: "boss@test.dev", password: "secret1" } });
  if (login.status !== 200) await call("/api/auth/signup", { method: "POST", body: { name: "Boss", email: "boss@test.dev", password: "secret1", sphere: "beauty", locale: "ru", doc } });
  const imp = await call("/api/admin/outreach/import", { method: "POST", body: { lang: "fr", text: "marie@studio.fr; Marie; Studio Nails; Lyon\nnot-an-email\nMARIE@studio.fr\nanna@salon.ru;Анна;Салон Анна;Москва;ru\nboss@test.dev" } });
  assert.deepEqual(imp.json, { added: 3, skipped: 2 });
  let L = (await call("/api/admin/outreach")).json;
  assert.equal(L.rows.find((r) => r.email === "boss@test.dev").status, "joined", "already a user: never written to");
  assert.equal((await call("/api/admin/outreach/send-now", { method: "POST", body: {} })).json.sent, 0, "paused by default");
  const pv = (await call("/api/admin/outreach/preview", { method: "POST", body: { lang: "ru", step: 1 } })).json;
  assert.match(pv.text, /Здравствуйте, Анна!/); assert.match(pv.text, /Отписаться/);
  await call("/api/admin/outreach/cfg", { method: "PUT", body: { active: true, perDay: 10 } });
  const before = mails.length;
  assert.equal((await call("/api/admin/outreach/send-now", { method: "POST", body: {} })).json.sent, 2);
  assert.equal(mails.length, before, "never through Brevo");
  const pick = (to) => decodeMail(smtpMails.find((m) => m.to.includes(to)).raw);
  const fr = pick("marie@studio.fr"), ru = pick("anna@salon.ru");
  assert.match(fr.subject, /^(Question rapide|Petite question) pour Studio Nails$/); assert.match(fr.text, /^Bonjour Marie,/);
  assert.match(ru.text, /^Здравствуйте, Анна!/); assert.match(fr.raw, /^From: .*<viktor@gmail\.test>/m);
  assert.match(fr.raw, /^List-Unsubscribe:\s*<.+\/u\/[a-f0-9]{32}>/m);
  fr.textContent = fr.text; ru.textContent = ru.text;
  assert.equal((await call("/api/admin/outreach/send-now", { method: "POST", body: {} })).json.sent, 0, "follow-up waits some days");
  const tok = fr.textContent.match(/\/u\/([a-f0-9]{32})/)[1];
  const go = await fetch(`${BASE}/o/${tok}?to=demo`, { redirect: "manual" });
  assert.equal(go.status, 302); assert.match(go.headers.get("location"), /#demo$/);
  const un = ru.textContent.match(/\/u\/([a-f0-9]{32})/)[1];
  assert.match(await (await fetch(`${BASE}/u/${un}`)).text(), /Вы отписались/);
  L = (await call("/api/admin/outreach")).json;
  assert.equal(L.stats.clicked, 1); assert.equal(L.stats.unsub, 1); assert.equal(L.stats.sent, 2);
  // Gmail through the Google API (Render's free plan blocks SMTP)
  const go2 = await fetch(BASE + "/api/admin/gmail/connect", { headers: { cookie }, redirect: "manual" });
  const g = new URL(go2.headers.get("location"));
  assert.equal(g.searchParams.get("scope"), "openid email https://www.googleapis.com/auth/gmail.send");
  const cb = await fetch(`${BASE}/api/admin/gmail/callback?code=gcode&state=${encodeURIComponent(g.searchParams.get("state"))}`, { headers: { cookie }, redirect: "manual" });
  assert.match(cb.headers.get("location"), /gmail=ok/);
  L = (await call("/api/admin/outreach")).json;
  assert.equal(L.api, true); assert.equal(L.sender, "reza.test@gmail.com");
  assert.equal((await call("/api/admin/outreach/preview", { method: "POST", body: { lang: "fr", step: 1, send: true } })).json.sent, true);
  assert.match(gmailSent.at(-1), /^From: .*<reza\.test@gmail\.com>/m); assert.match(gmailSent.at(-1), /To: boss@test\.dev/);
  const bad = await fetch(`${BASE}/api/admin/gmail/callback?code=gcode&state=forged`, { headers: { cookie }, redirect: "manual" });
  assert.match(bad.headers.get("location"), /gmail=denied/);
  await call("/api/admin/gmail/disconnect", { method: "POST", body: {} });
  assert.equal((await call("/api/admin/outreach")).json.api, false);
  await call("/api/admin/outreach/cfg", { method: "PUT", body: { active: false } });
  cookie = keep;
});

test("public demo answers without an account and shows the booking it made", async () => {
  const salon = await call("/api/demo/salon?locale=fr");
  assert.equal(salon.json.name, "Atelier Inès");
  const r1 = await call("/api/demo/chat", { method: "POST", body: { locale: "fr", history: [], text: "bonjour" } });
  assert.equal(r1.status, 200); assert.equal(r1.json.reply, "Hello from test AI");
  // next Wednesday (the demo salon is open Tuesday–Saturday)
  const d = new Date(); d.setUTCDate(d.getUTCDate() + ((3 - d.getUTCDay() + 7) % 7 || 7));
  const date = d.toISOString().slice(0, 10);
  const r2 = await call("/api/demo/chat", { method: "POST", body: { locale: "fr", history: [{ from: "client", text: "bonjour" }, { from: "bot", text: "Bonjour !" }], text: `BOOK ${date} 11:00 Marie` } });
  assert.equal(r2.json.effect.type, "booking");
  assert.equal(r2.json.effect.client, "Marie"); assert.equal(r2.json.effect.time, "11:00");
  assert.equal((await call("/api/demo/chat", { method: "POST", body: { locale: "fr", text: "" } })).status, 400);
});

test("page addresses keep accented letters readable", async () => {
  const keep = cookie; cookie = "";
  const d = { ...doc, biz: { ...doc.biz, name: "Atelier Inès Beauté" } };
  const r = await call("/api/auth/signup", { method: "POST", body: { name: "Inès", email: "ines@test.fr", password: "secret1", sphere: "beauty", locale: "fr", doc: d } });
  assert.match(r.json.business.slug, /^atelier-ines-beaute/);
  cookie = keep;
});

test("waiting list and the catalogue threshold", async () => {
  assert.equal((await call("/api/waitlist", { method: "POST", body: { email: "plombier@test.fr", sector: "artisan", city: "Lyon", locale: "fr" } })).status, 200);
  assert.equal((await call("/api/waitlist", { method: "POST", body: { email: "nope", sector: "artisan" } })).status, 400);
  assert.equal((await call("/api/waitlist", { method: "POST", body: { email: "a@b.fr", sector: "hacker" } })).status, 400);
  const list = await call("/api/public/masters");
  assert.equal(list.json.soon, true, "fewer than 10 real masters: the catalogue says it opens soon");
});

test("public trust info: company from settings, counters hidden until they mean something", async () => {
  const co = (await call("/api/public/company")).json;
  assert.equal(typeof co.name, "string"); assert.equal(typeof co.telegram, "string");
  const st = (await call("/api/public/stats")).json;
  assert.equal(st.show, false, "a handful of test accounts is not shown as social proof");
  assert.ok(st.masters >= 1);
});

test("legal pages are public and localised", async () => {
  for (const path of ["/privacy", "/terms", "/data-deletion", "/mentions-legales"]) {
    const r = await fetch(BASE + path + "?lang=fr"); assert.equal(r.status, 200);
    assert.match(await r.text(), /lang="fr"/);
  }
  assert.match(await (await fetch(BASE + "/privacy", { headers: { "accept-language": "de-DE,de;q=0.9" } })).text(), /Datenschutzerklärung/);
  assert.match(await (await fetch(BASE + "/privacy")).text(), /Privacy policy/);
});

test("the app can be installed on a phone", async () => {
  const m = await (await fetch(BASE + "/manifest.webmanifest")).json();
  assert.equal(m.display, "standalone");
  for (const i of m.icons) assert.equal((await fetch(BASE + i.src)).status, 200, i.src);
  assert.equal((await fetch(BASE + "/sw.js")).status, 200);
  assert.equal((await fetch(BASE + "/apple-touch-icon.png")).status, 200);
});

test("the web app is served", async () => {
  const r = await fetch(BASE + "/");
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<title>Réza — /);
  const red = await fetch(BASE + `/m/anything`, { redirect: "manual" });
  assert.equal(red.status, 302);
});

test("trust: the EU badge and legal pages follow the real server locations", async () => {
  const co = await call("/api/public/company");
  assert.equal(co.json.dataEU, false, "no EU claim without a verified EU database and EU servers");
  const priv = await fetch(`${BASE}/privacy?lang=en`).then((r) => r.text());
  for (const p of ["Stripe", "Brevo", "Anthropic", "processor", "AI transparency"]) assert.ok(priv.includes(p), p);
  assert.ok(!priv.includes("Frankfurt"), "no Frankfurt claim when the database region is unknown");
  const terms = await fetch(`${BASE}/terms?lang=fr`).then((r) => r.text());
  assert.ok(terms.includes("Assistant IA") && terms.includes("DPA"));
});

test("push: the installed app gets an encrypted, VAPID-signed notification; dead subscriptions are removed", async () => {
  const r = await call("/api/auth/signup", { method: "POST", body: { name: "Pia", email: "pia@test.dev", password: "secret1", sphere: "beauty", locale: "en", doc: { ...doc, biz: { ...doc.biz, tz: "Europe/Paris" } } } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const { key } = (await call("/api/push/key")).json;
  // the "phone": its own key pair and auth secret
  const ua = crypto.createECDH("prime256v1"); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const sub = { endpoint: `http://localhost:${IG_PORT}/push/dev1`, keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } };
  assert.equal((await call("/api/push/subscribe", { method: "POST", body: { sub } })).status, 200);
  assert.equal((await call("/api/push/subscribe", { method: "POST", body: { sub: { endpoint: "javascript:x", keys: {} } } })).status, 400);
  assert.equal((await call("/api/push/subscribe", { method: "POST", body: { sub: { ...sub, endpoint: `http://localhost:${IG_PORT}/push/gone` } } })).status, 200);
  const j = await call("/api/push/test", { method: "POST", body: { text: "New booking: Lena" } });
  assert.equal(j.json.sent, 1);
  const p = pushes.find((x) => x.path === "/push/dev1");
  assert.equal(p.headers["content-encoding"], "aes128gcm");
  // VAPID: the JWT is signed by the server's public key
  const [, tok, k] = p.headers.authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, key);
  const [h, b, sig] = tok.split("."), pub = Buffer.from(key, "base64url");
  const jwk = { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") };
  assert.ok(crypto.verify("sha256", Buffer.from(`${h}.${b}`), { key: crypto.createPublicKey({ format: "jwk", key: jwk }), dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url")));
  assert.equal(JSON.parse(Buffer.from(b, "base64url")).aud, `http://localhost:${IG_PORT}`);
  // RFC 8291: decrypt as the browser would
  const buf = p.body, salt = buf.subarray(0, 16), idlen = buf[20], asPub = buf.subarray(21, 21 + idlen), ct = buf.subarray(21 + idlen);
  const hmac = (kk, d) => crypto.createHmac("sha256", kk).update(d).digest();
  const shared = ua.computeSecret(asPub);
  const ikm = hmac(hmac(auth, shared), Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPub, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const d = crypto.createDecipheriv("aes-128-gcm", hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16), hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12));
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2);
  assert.deepEqual(JSON.parse(plain.subarray(0, -1).toString()), { title: "Réza", body: "New booking: Lena", url: "/#dashboard" });
  // the 410 subscription was dropped: a second test reaches only the live one
  const before = pushes.filter((x) => x.path === "/push/gone").length;
  await call("/api/push/test", { method: "POST", body: {} });
  assert.equal(pushes.filter((x) => x.path === "/push/gone").length, before, "gone subscription removed");
});

test("the web app script parses (a syntax error would leave a blank screen)", async () => {
  const vm = await import("node:vm");
  const html = await fetch(BASE + "/").then((r) => r.text());
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((x) => x.trim());
  assert.ok(scripts.length > 0);
  for (const code of scripts) new vm.Script(code); // throws SyntaxError on duplicate declarations, typos…
});

test("WhatsApp button: the master's number reaches the public page only in international format", async () => {
  const r = await call("/api/auth/signup", { method: "POST", body: { name: "Wanda", email: "wanda@test.dev", password: "secret1", sphere: "beauty", locale: "fr", doc: { ...doc, biz: { ...doc.biz, name: "Studio Wa", tz: "Europe/Paris" } } } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const put = async (wa) => { const st = (await call("/api/state")).json; st.doc.biz.wa = wa; return call("/api/state", { method: "PUT", body: { doc: st.doc, deleted: [] } }); };
  const pub = async () => (await call("/api/public/masters")).json.masters.find((x) => x.name === "Studio Wa");
  assert.equal((await put("+33612345678")).status, 200);
  assert.equal((await pub()).wa, "+33612345678");
  await put("javascript:alert(1)");
  assert.equal((await pub()).wa, "", "anything but +digits is not published");
});

test("monitoring: browser errors reach the admin page with e-mails masked", async () => {
  const e = await fetch(BASE + "/api/client-error", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ msg: "x is undefined for lena@mail.fr", where: "index.html:10:5", page: "#inbox" }) });
  assert.equal(e.status, 204);
  const r = await call("/api/auth/signup", { method: "POST", body: { name: "Boss", email: "boss@test.dev", password: "secret1", sphere: "beauty", locale: "ru", doc: { ...doc, biz: { ...doc.biz, tz: "Europe/Paris" } } } });
  assert.ok([200, 409].includes(r.status));
  if (r.status === 409) await call("/api/auth/login", { method: "POST", body: { email: "boss@test.dev", password: "secret1" } });
  const st = await call("/api/admin/stats");
  assert.equal(st.status, 200);
  const err = st.json.errors.find((x) => x.where === "browser");
  assert.ok(err, "browser error listed");
  assert.ok(err.msg.includes("[email]") && !err.msg.includes("lena@mail.fr"), err.msg);
});

test("backup: the admin downloads the whole database; nobody else can", async () => {
  const zlib = await import("node:zlib");
  await call("/api/auth/login", { method: "POST", body: { email: "boss@test.dev", password: "secret1" } });
  const res = await fetch(BASE + "/api/admin/backup", { headers: { cookie } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition"), /reza-backup-\d{4}-\d{2}-\d{2}\.json\.gz/);
  const data = JSON.parse(zlib.gunzipSync(Buffer.from(await res.arrayBuffer())));
  assert.equal(data.app, "reza");
  assert.ok(data.tables.users.some((u) => u.email === "boss@test.dev"));
  assert.ok(data.tables.businesses.length >= 3);
  await call("/api/auth/login", { method: "POST", body: { email: "wanda@test.dev", password: "secret1" } });
  assert.equal((await fetch(BASE + "/api/admin/backup", { headers: { cookie } })).status, 403);
});

test("help assistant answers a signed-in pro and refuses strangers", async () => {
  const r = await call("/api/help/chat", { method: "POST", body: { text: "Comment connecter Telegram ?", history: [{ from: "me", text: "salut" }, { from: "ai", text: "Bonjour" }], page: "dashboard" } });
  assert.equal(r.status, 200); assert.match(r.json.reply, /Telegram/);
  const keep = cookie; cookie = "";
  const anon = await call("/api/help/chat", { method: "POST", body: { text: "hi" } });
  cookie = keep;
  assert.equal(anon.status, 401);
});

test("a long service blocks the following hours, a short one does not", async () => {
  const { freeSlots } = await import("../src/logic.js");
  const hours = Object.fromEntries([0,1,2,3,4,5,6].map((d) => [d, ["09:00", "19:00"]]));
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  const doc = { biz: { tz: "UTC", hours, services: [{ name: "Long", price: 80, duration: 150 }, { name: "Short", price: 20, duration: 30 }] }, team: { kind: "solo", staff: [] },
    items: [{ kind: "booking", status: "new", date: tomorrow, time: "10:00", service: "Long" }] };
  const times = freeSlots(doc, 3).filter((x) => x.date === tomorrow).map((x) => x.time);
  assert.ok(!times.includes("10:00") && !times.includes("11:00") && !times.includes("12:00"), times.join(","));
  assert.ok(times.includes("13:00") && times.includes("09:00"), times.join(","));
  const forLong = freeSlots(doc, 3, { service: "Long" }).filter((x) => x.date === tomorrow).map((x) => x.time);
  assert.ok(!forLong.includes("17:00") && forLong.includes("16:00"), forLong.join(","));
  doc.items[0].service = "Short";
  const t2 = freeSlots(doc, 3).filter((x) => x.date === tomorrow).map((x) => x.time);
  assert.ok(!t2.includes("10:00") && t2.includes("11:00"), t2.join(","));
});

test("closed days and closed hours are never offered", async () => {
  const { freeSlots } = await import("../src/logic.js");
  const { cleanBlocks } = await import("../src/merge.js");
  const hours = Object.fromEntries([0,1,2,3,4,5,6].map((d) => [d, ["09:00", "19:00"]]));
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const blocks = cleanBlocks([{ id: "a", d1: day(1), d2: day(1), t1: "13:00", t2: "15:00" }, { id: "b", d1: day(2), d2: day(3) }, { id: "x", d1: "bad" }]);
  assert.equal(blocks.length, 2);
  const doc = { biz: { tz: "UTC", hours, services: [{ name: "S", price: 20, duration: 60 }] }, team: { kind: "solo", staff: [] }, items: [], blocks };
  const all = freeSlots(doc, 5);
  const t1 = all.filter((x) => x.date === day(1)).map((x) => x.time);
  assert.ok(!t1.includes("13:00") && !t1.includes("14:00") && t1.includes("12:00") && t1.includes("15:00"), t1.join(","));
  assert.ok(!all.some((x) => x.date === day(2) || x.date === day(3)));
});

test("own online booking link: Réza sends the link and never books", async () => {
  const { applyDecision, buildSystem } = await import("../src/logic.js");
  const hours = Object.fromEntries([0,1,2,3,4,5,6].map((d) => [d, ["09:00", "19:00"]]));
  const doc = { biz: { tz: "UTC", hours, mode: "booking", bookVia: "link", extLink: "https://dikidi.net/123", name: "B", owner: "O", services: [{ name: "Mani", price: 30, duration: 60 }] },
    team: { kind: "solo", staff: [] }, items: [], alerts: [], activity: [] };
  const sys = buildSystem(doc, { locale: "en" });
  assert.match(sys, /https:\/\/dikidi\.net\/123/);
  assert.doesNotMatch(sys, /FREE SLOTS/);
  const day = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  applyDecision(doc, { id: "c1", name: "Ann" }, { action: "book", reply: "ok", booking: { name: "Ann", service: "Mani", date: day, time: "10:00", staff: "" } }, { locale: "en" });
  assert.equal(doc.items.length, 0);
  doc.biz.extLink = "javascript:alert(1)";
  assert.match(buildSystem(doc, { locale: "en" }), /FREE SLOTS/);
});

test("add-ons lengthen the visit and the buffer keeps a pause after it", async () => {
  const { freeSlots, applyDecision, buildSystem } = await import("../src/logic.js");
  const hours = Object.fromEntries([0,1,2,3,4,5,6].map((d) => [d, ["09:00", "19:00"]]));
  const day = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  const doc = { biz: { tz: "UTC", hours, mode: "booking", name: "B", services: [{ name: "Mani", price: 30, duration: 60 }, { name: "Art", price: 10, duration: 30, addon: true }] },
    team: { kind: "solo", staff: [] }, items: [], alerts: [], activity: [] };
  assert.match(buildSystem(doc, { locale: "en" }), /ADD-ONS[\s\S]*- Art: \+10/);
  const r = applyDecision(doc, { id: "c1", name: "Ann" }, { action: "book", reply: "ok", booking: { name: "Ann", service: "Mani", extras: ["art"], date: day, time: "10:00", staff: "" } }, { locale: "en" });
  const it = doc.items[0];
  assert.ok(it && it.price === 40 && it.extras[0] === "Art", JSON.stringify(it) + r.reply);
  let times = freeSlots(doc, 3).filter((x) => x.date === day).map((x) => x.time);
  assert.ok(!times.includes("11:00") && times.includes("12:00"), times.join(",")); // 10:00–11:30
  doc.biz.buffer = 30;
  times = freeSlots(doc, 3).filter((x) => x.date === day).map((x) => x.time);
  assert.ok(times.includes("12:00") && !times.includes("09:00"), times.join(",")); // 09:00–10:00 + 30 min pause hits 10:00
  doc.biz.buffer = 45;
  times = freeSlots(doc, 3).filter((x) => x.date === day).map((x) => x.time);
  assert.ok(!times.includes("12:00") && times.includes("13:00"), times.join(","));
});

test("a master's page offers times per service, so a long visit is only offered where it fits", async () => {
  const { freeSlots } = await import("../src/logic.js");
  const hours = Object.fromEntries([0,1,2,3,4,5,6].map((d) => [d, ["09:00", "19:00"]]));
  const day = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  const doc = { biz: { tz: "UTC", hours, services: [{ name: "Short", price: 10, duration: 30 }, { name: "Long", price: 90, duration: 180 }] }, team: { kind: "solo", staff: [] },
    items: [{ kind: "booking", status: "new", date: day, time: "13:00", service: "Short" }] };
  const short = freeSlots(doc, 3, { service: "Short" }).filter((x) => x.date === day).map((x) => x.time);
  const long = freeSlots(doc, 3, { service: "Long" }).filter((x) => x.date === day).map((x) => x.time);
  assert.ok(short.includes("11:00") && short.includes("17:00") && short.includes("18:00"), short.join(","));
  assert.ok(!long.includes("11:00") && !long.includes("17:00") && long.includes("10:00") && long.includes("14:00"), long.join(","));
});

test("next-visit reminder: once per visit, only when due and the client has not booked again", async () => {
  const { dueRebooks, addDaysIso } = await import("../src/logic.js");
  const today = "2026-12-15", ago = (n) => addDaysIso(today, -n);
  const doc = { biz: { services: [{ name: "Mani", every: 3 }, { name: "Cut" }] }, items: [
    { id: "a", kind: "booking", status: "confirmed", service: "Mani", date: ago(21), chatId: 1 },
    { id: "b", kind: "booking", status: "confirmed", service: "Mani", date: ago(22), chatId: 2 },
    { id: "b2", kind: "booking", status: "new", service: "Mani", date: addDaysIso(today, 2), chatId: 2 },
    { id: "c", kind: "booking", status: "confirmed", service: "Mani", date: ago(40), chatId: 3 },
    { id: "d", kind: "booking", status: "confirmed", service: "Cut", date: ago(21), chatId: 4 },
    { id: "e", kind: "booking", status: "confirmed", service: "Mani", date: ago(10), chatId: 5 },
    { id: "g", kind: "booking", status: "confirmed", service: "Mani", date: ago(21), chatId: 7 },
  ], convos: [1, 2, 3, 4, 5].map((n) => ({ id: "tg" + n, chatId: n, rebookOK: { ts: 1 } })) };
  assert.deepEqual(dueRebooks(doc, today).map((x) => x.id), ["a"], "g never said yes to reminders");
  assert.deepEqual(dueRebooks(doc, today), [], "never twice");
  assert.ok(!doc.items.find((x) => x.id === "e").rebookSent, "not due yet");
  doc.items.push({ id: "f", kind: "booking", status: "confirmed", service: "Mani", date: ago(21), chatId: 6, convo: "tg6" });
  doc.convos.push({ id: "tg6", chatId: 6, rebookOK: { ts: 1 }, noRebook: true });
  assert.deepEqual(dueRebooks(doc, today), [], "the client replied STOP");
  // France (EU): past clients may be reminded without asking first, STOP still wins
  const fr = { biz: { tz: "Europe/Paris", services: [{ name: "Mani", every: 3 }] }, items: [
    { id: "p", kind: "booking", status: "confirmed", service: "Mani", date: ago(21), chatId: 8, convo: "tg8" },
    { id: "q", kind: "booking", status: "confirmed", service: "Mani", date: ago(21), chatId: 9, convo: "tg9" },
  ], convos: [{ id: "tg8", chatId: 8 }, { id: "tg9", chatId: 9, noRebook: true }] };
  assert.deepEqual(dueRebooks(fr, today).map((x) => x.id), ["p"]);
  const { askRebook } = await import("../src/logic.js");
  assert.equal(askRebook({ biz: { tz: "Europe/Paris", rebook: { on: true } } }, { chatId: 1 }, { every: 3 }), false, "no question in the EU");
  assert.equal(askRebook({ biz: { tz: "Asia/Tbilisi", rebook: { on: true } } }, { chatId: 1 }, { every: 3 }), true, "asked in Georgia");
});

test("first weeks: each step only when it fits what is really done; reports never show zeros", async () => {
  const { coachDue, coachText, weekStats, missingSteps } = await import("../src/coach.js");
  const D = 864e5, start = Date.UTC(2026, 11, 1, 9), hours = Object.fromEntries([1,2,3,4,5].map((d) => [d, ["09:00", "19:00"]]));
  const doc = { trialStart: start, biz: { tz: "UTC", cur: "€", hours, services: [{ name: "Mani", price: 0 }] }, convos: [], items: [], ob: {} };
  assert.equal(coachDue(doc, start + 0.5 * D), null, "nothing on day 0");
  assert.equal(coachDue(doc, start + 1.2 * D), "setup");
  assert.deepEqual(missingSteps(doc), ["svc", "ch", "test"]);
  assert.match(coachText("setup", "ru", doc), /услуги и цены[\s\S]*Telegram[\s\S]*тестовом чате/);
  doc.coach = { setup: 1 };
  assert.match(coachText("first", "ru", doc, { now: start + 3.1 * D, link: "L1" }), /L1/, "no clients yet: the link to share");
  // a client wrote at night (Tuesday 02:00) and Réza booked her
  const night = Date.UTC(2026, 11, 2, 2);
  doc.convos.push({ id: "tg1", msgs: [{ from: "client", ts: night }, { from: "bot", ts: night + 1000 }, { from: "bot", ts: night + 2000 }] });
  doc.items.push({ kind: "booking", source: "TG", status: "confirmed", price: 40, createdAt: night + 2000 });
  doc.items.push({ kind: "booking", source: "manual", status: "confirmed", price: 99, createdAt: night });
  assert.deepEqual(weekStats(doc, start, start + 7 * D), { answered: 2, chats: 1, off: 2, bookings: 1, sum: 40, saved: 4 });
  assert.match(coachText("first", "ru", doc, { now: start + 3.1 * D }), /ответила клиентам: 1/);
  doc.coach.first = 1;
  assert.equal(coachDue(doc, start + 7.5 * D), "week1");
  const w = coachText("week1", "ru", doc, { now: start + 7.5 * D });
  assert.match(w, /ответов клиентам: 2 \(в нерабочее время: 2\)/); assert.match(w, /записей через Réza: 1 на 40 €/); assert.doesNotMatch(w, /сэкономлено/, "4 minutes is not shown");
  doc.coach.week1 = 1;
  assert.equal(coachDue(doc, start + 15 * D, { payable: true }), "left7");
  assert.equal(coachDue(doc, start + 15 * D, { payable: true, paying: true }), null, "nothing about the trial for payers");
  assert.equal(coachDue(doc, start + 15 * D, { payable: false }), null, "free regions: no trial talk");
  doc.coach.left7 = 1;
  assert.equal(coachDue(doc, start + 21.5 * D, { payable: true }), "ended");
  assert.equal(coachText("weekly", "ru", doc, { now: start + 30 * D }), null, "an empty week sends nothing");
});
