import zlib from "node:zlib";
// Reza server: dashboard API, public catalogue API, Telegram webhook, reminders and the web app.
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { compress } from "hono/compress";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { z } from "zod";
import crypto from "node:crypto";
import { initDb, q, getBusiness, updateDoc, fixRow, dataRegion } from "./db.js";
import { sendMail, mailConfigured, mailInfo, emailLayout } from "./mail.js";
import { sendLifecycle, trialMailsOnce, firstName, lifecycleMail } from "./lifecycle.js";
import { coachOnce } from "./coach.js";
import { runAiTest } from "./aitest.js";
import { reportError, recentErrors } from "./alerts.js";
import { migratePush, pushPublicKey, saveSub, dropSub, pushToBusiness } from "./push.js";
import { hashPassword, checkPassword, makeSession, readSession, newId, makeResetToken, readResetToken } from "./auth.js";
import { mergeDoc, cleanTeam } from "./merge.js";
import { buildSystem, applyDecision, depositOf, freeSlots, slotFree, localNow, addDaysIso, TZ_DEFAULT, uid, activeStaff, findStaff, planFor, pricingFor, pricingForCountry, trialEnds, TRIAL_DAYS, itemDur, dueRebooks, ownerOK, confirmAfter, confirmMiss, invitedTrialDays, rebookOptIn } from "./logic.js";
import { decide, importPrices, aiConfigured } from "./ai.js";
import { handleUpdate, setupTelegram, sendText, notifyOwner, getBotUsername, tgConfigured, WEBHOOK_SECRET, handleClientMessage } from "./telegram.js";
import { tx, fmtDay } from "./i18n.js";
import { legalPage, pickLang } from "./legal.js";
import { isAdmin, migrateAdmin, trackView, adminStats } from "./admin.js";
import { demoReply, demoSalon } from "./demo.js";
import { lockedDoc, blockedDoc } from "./access.js";
import { countryOf, isBlockedCountry } from "./geo.js";
import { CURRENCIES } from "./geo.js";
import { stripeConfigured, checkoutUrl, portalUrl, syncPlan, cancelForBusiness, refreshTier, payingFriends, validWebhook, handleWebhook as handleStripeWebhook, stripeDiagnose, setCancelAtEnd, refreshFromStripe } from "./billing.js";
import { googleConfigured, gmailAuthUrl, gmailConnect, gmailDisconnect, sendOutreachMail, migrateOutreach, outreachTick, outreachList, setCfg as setOutreachCfg, importContacts, markContact, deleteContact, trackOpen, trackClick, unsubscribe, markJoined, render as renderOutreach, getCfg as getOutreachCfg } from "./outreach.js";
import { helpAnswer } from "./help.js";
import { waConfigured, waVerifyToken, waClientConfig, connectWhatsApp, disconnectWhatsApp, waSend, waPhoneForBusiness, handleWaWebhook, migrateWhatsApp, waLog } from "./whatsapp.js";
import { igConfigured, igVerifyToken, authorizeUrl, connectAccount, disconnectAccount, igSend, validSignature, handleWebhook as handleIgWebhook, refreshTokens, igIdForBusiness, migrateInstagram, igDiagnose, igLog } from "./instagram.js";

const PUBLIC_URL = (process.env.PUBLIC_URL || "").replace(/\/$/, "");
const PROD = process.env.NODE_ENV === "production";
const app = new Hono();

// ---------- helpers ----------
const COOKIE = "reza_session";
async function currentUser(c) {
  const id = readSession(getCookie(c, COOKIE));
  if (!id) return null;
  return (await q(`select id, email, name from users where id = $1`, [id]))[0] || null;
}
function startSession(c, userId) {
  setCookie(c, COOKIE, makeSession(userId), { httpOnly: true, secure: PROD, sameSite: "Lax", path: "/", maxAge: 30 * 86400 });
}
const bad = (c, code, status = 400) => c.json({ error: code }, status);
const auth = async (c, next) => {
  const user = await currentUser(c);
  if (!user) return bad(c, "unauthorized", 401);
  const biz = await getBusiness("user", user.id);
  if (!biz) return bad(c, "no_business", 404);
  c.set("user", user); c.set("biz", biz);
  await next();
};
function meJson(user, row) {
  return {
    user: { ...user, admin: isAdmin(user.email) }, ver: row.ver,
    business: {
      slug: row.slug, sphere: row.sphere, locale: row.locale, published: row.published,
      tgLinked: !!row.tg_owner_chat, tgCode: row.tg_code, rebookOptIn: rebookOptIn(row.doc), botUsername: getBotUsername(),
      aiReady: aiConfigured(), telegramReady: tgConfigured(), igReady: igOpenFor(user.email), waReady: waOpenFor(user.email), wa: waOpenFor(user.email) ? waClientConfig() : null, publicUrl: PUBLIC_URL,
      plan: { ...planFor(row.doc), staff: activeStaff(row.doc).length, trialEnds: trialEnds(row.doc), trialDays: row.doc.trialDays || 21, locked: lockedDoc(row.doc, user.email), blocked: blockedDoc(row.doc, user.email), paid: !!row.doc.paidUntil && row.doc.paidUntil > Date.now(),
        billing: row.doc.billing ? { status: row.doc.billing.status || null, plan: row.doc.billing.plan || null, periodEnd: row.doc.billing.periodEnd || null, cancelAtEnd: !!row.doc.billing.cancelAtEnd, customer: !!row.doc.billing.customer } : null },
      stripeReady: stripeConfigured(),
      plans: pricingFor(row.doc).plans, zone: pricingFor(row.doc).zone, payable: pricingFor(row.doc).payable,
    },
    doc: row.doc,
  };
}
const slugify = (s) => (s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/[а-яё]/g, (ch) => ({ а:"a",б:"b",в:"v",г:"g",д:"d",е:"e",ё:"e",ж:"zh",з:"z",и:"i",й:"y",к:"k",л:"l",м:"m",н:"n",о:"o",п:"p",р:"r",с:"s",т:"t",у:"u",ф:"f",х:"h",ц:"ts",ч:"ch",ш:"sh",щ:"sch",ъ:"",ы:"y",ь:"",э:"e",ю:"yu",я:"ya" })[ch] || "")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40)) || "studio";

// ---------- health ----------
app.get("/api/health", (c) => c.json({ ok: true, ai: aiConfigured(), telegram: tgConfigured() }));

// ---------- auth ----------
const SignupBody = z.object({
  name: z.string().trim().min(1).max(60),
  email: z.string().trim().toLowerCase().email().max(120),
  password: z.string().min(6).max(200),
  sphere: z.enum(["beauty", "artisan", "concierge", "property"]),
  locale: z.enum(["ru", "fr", "de", "en"]),
  doc: z.record(z.string(), z.any()),
  ref: z.string().max(40).optional(),
});
app.post("/api/auth/signup", async (c) => {
  const body = SignupBody.safeParse(await c.req.json().catch(() => ({})));
  if (!body.success) return bad(c, "invalid");
  const { name, email, password, sphere, locale, doc } = body.data;
  if ((await q(`select 1 from users where email = $1`, [email])).length) return bad(c, "email_taken", 409);
  if (!doc.biz || !Array.isArray(doc.biz.services)) return bad(c, "invalid");
  // not available in Russia and Belarus
  if (isBlockedCountry(countryOf(doc.biz.tz)) || doc.biz.cur === "₽") return bad(c, "region_blocked", 403);
  const userId = newId("u_");
  await q(`insert into users (id, email, name, pass) values ($1,$2,$3,$4)`, [userId, email, name, hashPassword(password)]);
  markJoined(email).catch(() => {});
  // time zone from the owner's device (validated), currency chosen in the form; sensible defaults otherwise
  const tzOk = (tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } };
  doc.biz.tz = typeof doc.biz.tz === "string" && tzOk(doc.biz.tz) ? doc.biz.tz : TZ_DEFAULT[locale];
  doc.biz.cur = CURRENCIES.includes(doc.biz.cur) ? doc.biz.cur : (locale === "ru" ? "₸" : "€");
  doc.biz.mode = sphere === "beauty" ? "booking" : "request";
  if (name) doc.biz.owner = name;
  Object.assign(doc, { items: [], convos: [], alerts: [], activity: [], readAt: 0, trialStart: Date.now(), team: cleanTeam(doc.team), refCode: crypto.randomBytes(5).toString("hex") });
  for (const k of ["billing", "mails", "paidUntil", "referredBy", "refRewarded", "refMonths", "refDiscount", "trialDays", "refActive", "refBonus", "coach", "coachDay", "weekFor", "digestFor"]) delete doc[k];
  // invited by another master: two free months instead of one
  const ref = String(body.data.ref || "").trim().slice(0, 20);
  if (ref) {
    const inviter = (await q(`select id from businesses where doc->>'refCode' = $1 limit 1`, [ref]))[0];
    if (inviter) { doc.referredBy = inviter.id; doc.trialDays = invitedTrialDays(); }
  }
  delete doc.paidUntil;
  let slug = slugify(doc.biz.name || name);
  if (await getBusiness("slug", slug)) slug = `${slug}-${crypto.randomBytes(2).toString("hex")}`;
  const bizId = newId("b_");
  await q(`insert into businesses (id, user_id, slug, sphere, locale, doc, tg_code) values ($1,$2,$3,$4,$5,($6::text)::jsonb,$7)`,
    [bizId, userId, slug, sphere, locale, JSON.stringify(doc), crypto.randomBytes(8).toString("hex")]);
  startSession(c, userId);
  sendLifecycle("welcome", bizId, { trialDays: doc.trialDays || TRIAL_DAYS }); // in the background, never blocks sign-up
  const row = await getBusiness("user", userId);
  return c.json(meJson({ id: userId, email, name }, row));
});
app.post("/api/auth/login", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const email = String(b.email || "").trim().toLowerCase();
  const u = (await q(`select * from users where email = $1`, [email]))[0];
  if (!u || !checkPassword(String(b.password || ""), u.pass)) return bad(c, "wrong_credentials", 401);
  startSession(c, u.id);
  const row = await getBusiness("user", u.id);
  return c.json(meJson({ id: u.id, email: u.email, name: u.name }, row));
});
// "Forgot password": the link goes by email, and also to the owner's Telegram when it is linked.
// The answer is the same whether or not the account exists.
const RESET_SUBJ = { ru: "Сброс пароля Réza", fr: "Réinitialisez votre mot de passe Réza", de: "Ihr Réza-Passwort zurücksetzen", en: "Reset your Réza password" };
const RESET_COPY = {
  ru: { hello: (n) => n ? `Здравствуйте, ${n}!` : "Здравствуйте!", pre: "Ссылка для нового пароля, действует 30 минут.",
    lines: ["Мы получили запрос на сброс пароля вашего аккаунта Réza.", "Нажмите на кнопку, чтобы придумать новый пароль. Ссылка действует 30 минут."],
    btn: "Задать новый пароль", after: ["Если вы не запрашивали сброс, просто проигнорируйте это письмо: ваш пароль останется прежним."],
    fb: "Кнопка не работает? Скопируйте ссылку в браузер:", sign: "Команда Réza", why: "Вы получили это письмо, потому что для вашего адреса запросили сброс пароля в Réza." },
  fr: { hello: (n) => n ? `Bonjour ${n},` : "Bonjour,", pre: "Votre lien pour un nouveau mot de passe, valable 30 minutes.",
    lines: ["Nous avons reçu une demande de réinitialisation du mot de passe de votre compte Réza.", "Cliquez sur le bouton pour choisir un nouveau mot de passe. Le lien est valable 30 minutes."],
    btn: "Choisir un nouveau mot de passe", after: ["Si vous n'êtes pas à l'origine de cette demande, ignorez simplement cet e-mail : votre mot de passe ne change pas."],
    fb: "Le bouton ne fonctionne pas ? Copiez ce lien dans votre navigateur :", sign: "L'équipe Réza", why: "Vous recevez cet e-mail car une réinitialisation du mot de passe a été demandée pour votre adresse sur Réza." },
  de: { hello: (n) => n ? `Hallo ${n},` : "Hallo,", pre: "Ihr Link für ein neues Passwort, 30 Minuten gültig.",
    lines: ["Wir haben eine Anfrage zum Zurücksetzen des Passworts für Ihr Réza-Konto erhalten.", "Klicken Sie auf die Schaltfläche, um ein neues Passwort festzulegen. Der Link ist 30 Minuten gültig."],
    btn: "Neues Passwort festlegen", after: ["Wenn Sie das nicht angefordert haben, ignorieren Sie diese E-Mail einfach: Ihr Passwort bleibt unverändert."],
    fb: "Die Schaltfläche funktioniert nicht? Kopieren Sie diesen Link in Ihren Browser:", sign: "Ihr Réza-Team", why: "Sie erhalten diese E-Mail, weil für Ihre Adresse bei Réza ein neues Passwort angefordert wurde." },
  en: { hello: (n) => n ? `Hi ${n},` : "Hi,", pre: "Your link for a new password, valid for 30 minutes.",
    lines: ["We received a request to reset the password of your Réza account.", "Click the button to choose a new password. The link is valid for 30 minutes."],
    btn: "Choose a new password", after: ["If you didn't ask for this, just ignore this email: your password stays the same."],
    fb: "Button not working? Copy this link into your browser:", sign: "The Réza team", why: "You're receiving this email because a password reset was requested for your address on Réza." },
};
function resetMail(loc, name, url) {
  const k = RESET_COPY[loc] || RESET_COPY.en, hello = k.hello(firstName(name));
  const legal = [process.env.LEGAL_NAME, process.env.LEGAL_ADDRESS].filter(Boolean).join(" · ");
  const html = emailLayout({ lang: loc, preheader: k.pre, hello, lines: k.lines, button: { label: k.btn, url }, after: [...k.after, k.sign], fallback: k.fb, footer: [k.why, legal, "monreza.fr"] });
  const text = [hello, "", ...k.lines, "", url, "", ...k.after, "", k.sign].join("\n");
  return { subject: RESET_SUBJ[loc] || RESET_SUBJ.en, text, html };
}
const forgotAt = new Map();
let lastForgot = null; // for the admin mail check, no addresses kept
app.post("/api/auth/forgot", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const email = String(b.email || "").trim().toLowerCase();
  const mail = mailConfigured(); // not tied to the account, safe to tell
  if (Date.now() - (forgotAt.get(email) || 0) < 60e3) return c.json({ ok: true, mail, wait: true });
  forgotAt.set(email, Date.now()); if (forgotAt.size > 5000) forgotAt.clear();
  const u = (await q(`select * from users where email = $1`, [email]))[0];
  const row = u && (await getBusiness("user", u.id));
  lastForgot = { at: new Date().toISOString(), accountFound: !!u, publicUrl: !!PUBLIC_URL, sent: null };
  if (u && PUBLIC_URL) {
    // the master's working language; the page's language only if the business has none
    const loc = RESET_COPY[row?.locale] ? row.locale : RESET_COPY[b.lang] ? b.lang : "en";
    const m = resetMail(loc, u.name, `${PUBLIC_URL}/#reset=${makeResetToken(u.id, u.pass)}`);
    lastForgot.sent = await sendMail(u.email, m.subject, m.text, m.html);
    if (row?.tg_owner_chat) await sendText(row.tg_owner_chat, m.text);
  }
  return c.json({ ok: true, mail });
});
app.post("/api/auth/reset", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const password = String(b.password || "");
  if (password.length < 6 || password.length > 200) return bad(c, "invalid");
  const tok = readResetToken(b.token);
  const u = tok && (await q(`select * from users where id = $1`, [tok.userId]))[0];
  if (!u || !tok.ok(u.pass)) return bad(c, "reset_expired", 400);
  await q(`update users set pass = $2 where id = $1`, [u.id, hashPassword(password)]);
  startSession(c, u.id);
  const row = await getBusiness("user", u.id);
  return c.json(meJson({ id: u.id, email: u.email, name: u.name }, row));
});
app.post("/api/auth/logout", (c) => { deleteCookie(c, COOKIE, { path: "/" }); return c.json({ ok: true }); });

// ---------- dashboard ----------
app.get("/api/me", async (c) => {
  const user = await currentUser(c);
  if (!user) return c.json({ user: null });
  const row = await getBusiness("user", user.id);
  return c.json(row ? meJson(user, row) : { user });
});
app.get("/api/state", auth, async (c) => {
  const since = c.req.query("since"), cur = c.get("biz");
  if (since && String(cur.ver) === since) return c.json({ ver: cur.ver, same: true }); // cheap frequent polling: nothing changed
  const row = cur.doc ? cur : await getBusiness("id", cur.id);
  return c.json({ doc: row.doc, ver: row.ver, tgLinked: !!row.tg_owner_chat });
});
app.put("/api/state", auth, async (c) => {
  const b = await c.req.json().catch(() => null);
  if (!b || !b.doc || typeof b.doc !== "object") return bad(c, "invalid");
  if (JSON.stringify(b.doc).length > 2_000_000) return bad(c, "too_large", 413);
  const { doc, ver } = await updateDoc(c.get("biz").id, (server) => {
    const merged = mergeDoc(server, b.doc, Array.isArray(b.deleted) ? b.deleted : []);
    Object.keys(server).forEach((k) => delete server[k]);
    Object.assign(server, merged);
  });
  // pricing follows the business time zone, which the owner can change in the settings
  const pr = pricingFor(doc);
  return c.json({ doc, ver, pricing: { payable: pr.payable, zone: pr.zone, plans: pr.plans } });
});
app.put("/api/profile", auth, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const name = String(b.name || "").trim().slice(0, 60), published = b.published;
  if (name) await q(`update users set name = $2 where id = $1`, [c.get("user").id, name]);
  if (name) {
    const prev = [c.get("user").name, c.get("biz").doc?.biz?.owner].map((x) => String(x || "").trim().toLowerCase()).filter(Boolean);
    await updateDoc(c.get("biz").id, (d) => {
      d.biz.owner = name; // the AI introduces the owner by this name
      // the owner is usually also a master in the team list; rename that entry too
      for (const s of d.team?.staff || []) if (s.me || prev.includes(String(s.name || "").trim().toLowerCase())) { s.name = name; s.me = true; }
    });
  }
  if (typeof published === "boolean") await q(`update businesses set published = $2 where id = $1`, [c.get("biz").id, published]);
  // the business speaks the owner's interface language (notifications, reminders, AI notes)
  if (["ru", "fr", "de", "en"].includes(b.locale)) await q(`update businesses set locale = $2 where id = $1`, [c.get("biz").id, b.locale]);
  return c.json({ ok: true });
});

// Change the login email or the password: both need the current password
app.put("/api/account/email", auth, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const email = String(b.email || "").trim().toLowerCase();
  if (!z.string().email().max(120).safeParse(email).success) return bad(c, "invalid");
  const u = (await q(`select * from users where id = $1`, [c.get("user").id]))[0];
  if (!u || !checkPassword(String(b.password || ""), u.pass)) return bad(c, "wrong_credentials", 401);
  if (email !== u.email && (await q(`select 1 from users where email = $1`, [email])).length) return bad(c, "email_taken", 409);
  await q(`update users set email = $2 where id = $1`, [u.id, email]);
  return c.json({ ok: true, email });
});
app.put("/api/account/password", auth, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const password = String(b.password || "");
  if (password.length < 6 || password.length > 200) return bad(c, "invalid");
  const u = (await q(`select * from users where id = $1`, [c.get("user").id]))[0];
  if (!u || !checkPassword(String(b.current || ""), u.pass)) return bad(c, "wrong_credentials", 401);
  await q(`update users set pass = $2 where id = $1`, [u.id, hashPassword(password)]);
  return c.json({ ok: true });
});

// Delete the account and its business (asked twice in the interface)
app.delete("/api/account", auth, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const u = (await q(`select * from users where id = $1`, [c.get("user").id]))[0];
  if (!u || !checkPassword(String(b.password || ""), u.pass)) return bad(c, "wrong_credentials", 401);
  await cancelForBusiness(c.get("biz").doc); // stop the card payments first
  await q(`delete from users where id = $1`, [u.id]); // businesses and Telegram links go with it (on delete cascade)
  const ref = c.get("biz").doc?.referredBy; // the inviter may lose a referral tier
  if (ref) await refreshTier(ref).catch(() => {});
  deleteCookie(c, COOKIE, { path: "/" });
  return c.json({ ok: true });
});

// Owner replies to a client (Telegram) from the dashboard
app.post("/api/convos/:id/reply", auth, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const text = String(b.text || "").trim().slice(0, 2000);
  if (!text) return bad(c, "empty");
  const row = c.get("biz"), id = c.req.param("id");
  let chatId = null, bizConn = null, igsid = null, waId = null, ch = "TG";
  const { doc, ver } = await updateDoc(row.id, (d) => {
    const conv = d.convos.find((x) => x.id === id);
    if (!conv) throw Object.assign(new Error("nf"), { status: 404 });
    chatId = conv.chatId; bizConn = conv.bizConn || null; igsid = conv.igsid || null; waId = conv.waId || null; ch = conv.ch || "TG";
    const fromDraft = !!b.fromDraft && conv.draft;
    if (fromDraft) {
      const decision = { ...conv.draft, reply: text };
      const out = applyDecision(d, conv, decision, { locale: row.locale, source: conv.ch || "TG", chatId, bizConn });
      conv.msgs.push({ from: "bot", text: out.reply || text, ts: Date.now(), src: conv.draft.sources || [] });
      delete conv.draft;
      conv.status = "ai";
    } else {
      conv.msgs.push({ from: "owner", text, ts: Date.now() });
      if (d.guard?.pause !== false && !conv.human) { conv.human = true; conv.msgs.push({ from: "sys", text: "note_takeover", key: true, ts: Date.now() }); }
      conv.status = conv.human ? "waiting" : conv.status;
    }
    conv.read = true; conv.ts = Date.now();
    d.activity.push({ kind: "owner", name: conv.name, ts: Date.now() });
  }).catch((e) => ({ error: e }));
  if (!doc) return bad(c, "not_found", 404);
  if (ch === "IG" && igsid) { const igId = await igIdForBusiness(row.id); if (igId) await igSend(igId, igsid, text); }
  else if (ch === "WA" && waId) { const ph = await waPhoneForBusiness(row.id); if (ph) await waSend(ph, waId, text); }
  else if (chatId) await sendText(chatId, text, bizConn);
  return c.json({ doc, ver });
});

// Owner deletes a conversation and/or blocks the client: a blocked client is ignored (no AI reply, no notification)
app.post("/api/convos/:id/manage", auth, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const action = String(b.action || ""), id = String(c.req.param("id")).slice(0, 120);
  if (!["delete", "block", "unblock", "archive", "unarchive"].includes(action)) return bad(c, "bad_action");
  const { doc, ver } = await updateDoc(c.get("biz").id, (d) => {
    d.blocked = Array.isArray(d.blocked) ? d.blocked : [];
    const conv = d.convos.find((x) => x.id === id);
    if (action === "block" && !d.blocked.some((x) => x.id === id)) {
      d.blocked.push({ id, name: String(conv?.name || b.name || id).slice(0, 80), ch: conv?.ch || "", ts: Date.now() });
      d.blocked = d.blocked.slice(-500);
    }
    if (action === "unblock") d.blocked = d.blocked.filter((x) => x.id !== id);
    if (conv && action === "archive") conv.archived = true;
    if (conv && action === "unarchive") delete conv.archived;
    if (action === "delete" || action === "block") { // blocking also removes the chat from the inbox
      d.convos = d.convos.filter((x) => x.id !== id);
      d.alerts = d.alerts.filter((a) => a.convo !== id);
      if (d.notes) delete d.notes[id];
    }
  });
  return c.json({ doc, ver });
});

// Owner confirms or declines a booking; the client is told in their chat (Telegram, or the booking-page chat)
// two or three free times for the same service, offered when a booking cannot take place
const altSlots = (d, it, locale) => freeSlots(d, 7, { service: it.service, extras: it.extras || [] }).filter((x) => !(x.date === it.date && x.time === it.time)).slice(0, 3).map((x) => `${fmtDay(x.date, locale)} ${x.time}`).join(", ");
async function tellClient(row, it, text) {
  if (!it.chatId) return;
  // Telegram Business: only within 24 h of the client's last message; otherwise the master gets the text to send herself
  const fresh = !it.bizConn || Date.now() - (it.lastClientTs || 0) < 23 * 3600e3;
  const res = fresh ? await sendText(it.chatId, text, it.bizConn || null).catch((e) => { console.error("[tell]", e.message); return null; }) : null;
  if (!res?.ok && (it.bizConn || res)) await notifyOwner(row, [tx(row.locale).n_handoff(it.client || "", text)]).catch(() => {});
}
app.post("/api/items/:id/status", auth, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const status = b.status, id = String(c.req.param("id")).slice(0, 60);
  if (!["confirmed", "cancelled"].includes(status)) return bad(c, "bad_status");
  const row0 = c.get("biz"), T = tx(row0.locale); let msg = null, it0 = null;
  const { doc, ver } = await updateDoc(row0.id, (d) => {
    const it = d.items.find((x) => x.id === id); if (!it || it.status === status || it.status === "cancelled") return;
    it.status = status; it0 = { ...it };
    if (it.kind !== "booking" || it.example || it.source === "manual") return;
    msg = status === "confirmed" ? T.bk_ok(d.biz.name, fmtDay(it.date, row0.locale), it.time, [it.service, ...(it.extras || [])].join(" + ")) : T.bk_no(d.biz.name, fmtDay(it.date, row0.locale), it.time, altSlots(d, it, row0.locale));
    const conv = it.convo ? d.convos.find((x) => x.id === it.convo) : null;
    if (conv) { conv.msgs.push({ from: "bot", text: msg, ts: Date.now() }); it0.lastClientTs = conv.lastClientTs; }
  });
  if (msg && it0) await tellClient(row0, it0, msg);
  return c.json({ doc, ver });
});

// AI in the dashboard: the test chat and the price import
app.post("/api/ai/test", auth, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const msgs = (Array.isArray(b.turns) ? b.turns : []).slice(-16)
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") return bad(c, "invalid");
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  const row = await getBusiness("id", c.get("biz").id);
  const doc = row.doc;
  const decision = await decide(buildSystem(doc, { locale: row.locale, channel: "Telegram", existing: b.existing && typeof b.existing === "object" ? b.existing : null }), msgs);
  if (decision.failed) return bad(c, aiConfigured() ? "ai_failed" : "ai_not_configured", 503);
  return c.json(decision);
});
app.post("/api/ai/import", auth, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  if (!String(b.text || "").trim()) return bad(c, "empty");
  const services = await importPrices(b.text, c.get("biz").doc.biz.kind);
  return services ? c.json({ services }) : bad(c, "ai_failed", 503);
});

// ---------- public catalogue and booking ----------
const publicMaster = (row, full = false) => {
  const d = row.doc, now = localNow(d.biz.tz || "Europe/Moscow"), until = addDaysIso(now.date, 8);
  return {
    slug: row.slug, sphere: row.sphere, locale: row.locale,
    name: d.biz.name, kind: String(d.biz.kind || "").slice(0, 60), city: d.biz.city, address: d.biz.address, cur: d.biz.cur,
    wa: /^\+\d{8,15}$/.test(d.biz.wa || "") ? d.biz.wa : "",
    services: d.biz.services, hours: d.biz.hours, today: now.date,
    free: row.sphere === "beauty" ? freeSlots(d, 8) : [],
    // the master's own page: free times for each service, so a long visit is only offered where it fits
    ...(full && row.sphere === "beauty" ? { freeBy: Object.fromEntries((d.biz.services || []).map((x, i) => [i, x.addon ? null : freeSlots(d, 8, { service: x.name })]).filter((e) => e[1])) } : {}),
    team: activeStaff(d).map((s) => ({ id: s.id, name: s.name, role: s.role, services: s.services, off: s.off })),
    busyCount: d.items.filter((i) => i.date >= now.date && i.date <= until).length,
    bot: getBotUsername(),
  };
};
app.get("/api/public/masters", async (c) => {
  const rows = await q(`select * from businesses where published = true and sphere in ('beauty','artisan') order by updated_at desc limit 200`);
  const masters = rows.map(fixRow).filter((r) => !isBlockedCountry(countryOf(r.doc.biz.tz)) && r.doc.biz.cur !== "₽").map(publicMaster);
  return c.json({ masters, soon: masters.length < Number(process.env.CATALOG_MIN || 10) });
});
app.get("/api/public/masters/:slug", async (c) => {
  const row = await getBusiness("slug", c.req.param("slug"));
  if (!row || !row.published || blockedDoc(row.doc, "")) return bad(c, "not_found", 404);
  return c.json({ master: publicMaster(row, true) });
});
const BookBody = z.object({
  name: z.string().trim().min(1).max(60), phone: z.string().trim().min(6).max(30),
  svc: z.number().int().min(0), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  addr: z.string().max(200).optional(), prob: z.string().max(1000).optional(),
  staff: z.string().max(24).nullable().optional(),
});
app.post("/api/public/masters/:slug/book", async (c) => {
  const body = BookBody.safeParse(await c.req.json().catch(() => ({})));
  if (!body.success) return bad(c, "invalid");
  const row = await getBusiness("slug", c.req.param("slug"));
  if (!row || !row.published || blockedDoc(row.doc, "")) return bad(c, "not_found", 404);
  const b = body.data, T = tx(row.locale);
  let note = null, itemId = null, dep = null;
  const res = await updateDoc(row.id, (d) => {
    const svc = d.biz.services[b.svc]; if (!svc || svc.addon) throw Object.assign(new Error("svc"), { code: "invalid" });
    const now = Date.now();
    if (row.sphere === "beauty") {
      const want = b.staff ? findStaff(d, b.staff) : null;
      if (b.staff && !want) throw Object.assign(new Error("staff"), { code: "invalid" });
      const slot = b.date && b.time ? slotFree(d, b.date, b.time, { service: svc.name, staff: want?.id }) : null;
      if (!slot) throw Object.assign(new Error("slot"), { code: "slot_taken" });
      const staff = slot.staff ? activeStaff(d).find((s) => s.id === slot.staff[0]) : null;
      itemId = uid();
      d.items.push({ id: itemId, kind: "booking", client: b.name, phone: b.phone, service: svc.name, price: svc.price, date: b.date, time: b.time, ...(staff ? { staff: staff.id, staffName: staff.name } : {}), source: "RZ", status: ownerOK(d) ? "new" : "confirmed", example: false, ...((dep = depositOf(d)) ? { deposit: true, depAmt: dep.amt } : {}), createdAt: now });
      d.alerts.push({ id: uid(), type: "book", name: b.name, x: `${b.date.slice(8)}.${b.date.slice(5, 7)} ${b.time}`, ts: now });
      d.activity.push({ kind: "book", name: b.name, x: svc.name, ts: now });
      note = T.n_book(`${b.name} (${b.phone}, ${T.web})`, staff ? `${svc.name} · ${staff.name}` : svc.name, fmtDay(b.date, row.locale), b.time);
    } else {
      if (!b.addr || !b.prob) throw Object.assign(new Error("addr"), { code: "invalid" });
      itemId = uid();
      const urgency = /теч|прорв|газ|fuite|gaz|leck|wasser|gas|urgent|срочно|dringend/i.test(b.prob) ? "high" : "normal";
      d.items.push({ id: itemId, kind: "request", client: b.name, phone: b.phone, title: svc.name, address: b.addr, details: b.prob + (b.date && b.time ? ` · ${b.date} ${b.time}` : ""), urgency, assignee: d.biz.owner, value: svc.price, stage: "new", date: localNow(d.biz.tz).date, source: "RZ", status: "new", example: false, createdAt: now });
      d.alerts.push({ id: uid(), type: "req", name: b.name, x: svc.name, ts: now });
      d.activity.push({ kind: "req", name: b.name, x: svc.name, ts: now });
      note = T.n_req(`${b.name} (${b.phone}, ${T.web})`, `${svc.name}: ${b.prob.slice(0, 120)}`, T.urg[urgency]);
    }
  }).catch((e) => ({ error: e.code || "invalid" }));
  if (res.error) return bad(c, res.error, res.error === "slot_taken" ? 409 : 400);
  await notifyOwner(row, [note], "book");
  return c.json({ ok: true, id: itemId, ...(dep ? { deposit: dep } : {}) });
});

// ---------- calendar subscription (Google / Apple / Outlook): a private .ics address ----------
// in-app help assistant for the pro (explains the app; never talks to clients)
app.post("/api/help/chat", auth, async (c) => {
  const user = c.get("user");
  if (tooMany("help:" + user.id, 40, 3600e3)) return bad(c, "rate_limited", 429);
  const b = await c.req.json().catch(() => ({}));
  const text = String(b.text || "").trim().slice(0, 800);
  if (!text) return bad(c, "empty");
  const history = (Array.isArray(b.history) ? b.history : []).slice(-10).filter((m) => m && typeof m.text === "string" && (m.from === "me" || m.from === "ai"));
  const doc = c.get("biz").doc || {}, biz = doc.biz || {};
  const out = await helpAnswer(history, text, { biz: String(biz.name || "").slice(0, 80), kind: String(biz.kind || "").slice(0, 80), services: (biz.services || []).length, tg: !!(doc.channels && doc.channels.telegram), page: String(b.page || "").slice(0, 30) });
  if (!out.reply) return bad(c, out.error || "ai_error", 503);
  return c.json({ reply: out.reply });
});
app.post("/api/calendar/link", auth, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const row = await updateDoc(c.get("biz").id, (d) => { if (!d.calToken || b.reset) d.calToken = crypto.randomBytes(18).toString("hex"); });
  return c.json({ url: `${PUBLIC_URL || new URL(c.req.url).origin}/cal/${row.doc.calToken}.ics` });
});
const icsText = (v) => String(v ?? "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
const icsFold = (l) => { const out = []; let x = l; while (Buffer.byteLength(x) > 74) { let n = 74; while (Buffer.byteLength(x.slice(0, n)) > 74) n--; out.push(x.slice(0, n)); x = " " + x.slice(n); } out.push(x); return out.join("\r\n"); };
export function buildIcs(doc) {
  const tz = doc.biz.tz || "Europe/Paris", cur = doc.biz.cur || "€", stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const dt = (date, time) => date.replace(/-/g, "") + "T" + time.replace(":", "") + "00";
  const end = (date, time, min) => { const [h, m] = time.split(":").map(Number), t = h * 60 + m + min, dd = new Date(date + "T00:00:00Z"); dd.setUTCMinutes(t); return dd.toISOString().slice(0, 10).replace(/-/g, "") + "T" + dd.toISOString().slice(11, 16).replace(":", "") + "00"; };
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Reza//Calendar//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${icsText("Réza · " + (doc.biz.name || ""))}`, `X-WR-TIMEZONE:${tz}`, "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"];
  for (const i of doc.items || []) {
    if (i.kind !== "booking" || i.example || i.status === "cancelled" || !/^\d{4}-\d{2}-\d{2}$/.test(i.date || "") || !/^\d{2}:\d{2}$/.test(i.time || "")) continue;
    const min = Math.min(720, itemDur(doc, i));
    const desc = [i.client, i.phone, i.staffName, i.price ? `${i.price} ${cur}` : "", i.deposit ? (i.depPaid ? "Deposit paid" : "Deposit pending") : ""].filter(Boolean).join(" · ");
    lines.push("BEGIN:VEVENT", `UID:${i.id}@reza`, `DTSTAMP:${stamp}`, `DTSTART;TZID=${tz}:${dt(i.date, i.time)}`, `DTEND;TZID=${tz}:${end(i.date, i.time, min)}`,
      icsFold(`SUMMARY:${icsText(`${[i.service, ...(i.extras || [])].join(" + ")} — ${i.client}`)}`), icsFold(`DESCRIPTION:${icsText(desc)}`), `STATUS:${i.status === "confirmed" ? "CONFIRMED" : "TENTATIVE"}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}
app.get("/cal/:file", async (c) => {
  const token = String(c.req.param("file")).replace(/\.ics$/, "");
  if (!/^[a-f0-9]{36}$/.test(token)) return c.text("not found", 404);
  const row = (await q(`select doc from businesses where doc->>'calToken' = $1 limit 1`, [token]))[0];
  if (!row) return c.text("not found", 404);
  return c.body(buildIcs(typeof row.doc === "string" ? JSON.parse(row.doc) : row.doc), 200, { "content-type": "text/calendar; charset=utf-8", "cache-control": "no-store" });
});

// ---------- Telegram ----------
const chatQueues = new Map(), tgSeen = new Set();
app.post("/api/telegram", async (c) => {
  if (tgConfigured() && c.req.header("x-telegram-bot-api-secret-token") !== WEBHOOK_SECRET) return c.text("forbidden", 403);
  const update = await c.req.json().catch(() => null);
  if (update && update.update_id != null) { // Telegram re-sends an update when it is not sure we got it: handle each one once
    if (tgSeen.has(update.update_id)) return c.json({ ok: true });
    tgSeen.add(update.update_id); if (tgSeen.size > 5000) tgSeen.delete(tgSeen.values().next().value);
  }
  if (update) {
    // answer Telegram at once, but handle each chat's messages strictly in order
    const key = update.message?.chat?.id ?? update.business_message?.chat?.id ?? update.business_connection?.user_chat_id ?? "x";
    const prev = chatQueues.get(key) || Promise.resolve();
    const next = prev.then(() => handleUpdate(update, PUBLIC_URL)).catch((e) => console.error("[tg] update failed", e));
    chatQueues.set(key, next);
    next.finally(() => { if (chatQueues.get(key) === next) chatQueues.delete(key); });
  }
  return c.json({ ok: true });
});

// ---------- chat with the AI on the master's public page (no messenger needed) ----------
// The visitor gets a random chat id on the first message and keeps it in the browser; only that id reads the chat.
const webLimits = new Map(); // key -> recent timestamps
const tooMany = (key, max, ms) => {
  const now = Date.now(), list = (webLimits.get(key) || []).filter((t) => now - t < ms);
  list.push(now); webLimits.set(key, list);
  if (webLimits.size > 5000) webLimits.delete(webLimits.keys().next().value);
  return list.length > max;
};
const webQueues = new Map();
const WEB_SID = /^[A-Za-z0-9_-]{20,40}$/;
const webView = (conv) => (conv ? conv.msgs.filter((m) => m.from !== "sys" && String(m.text || "").trim()).slice(-60).map((m) => ({ from: m.from === "client" ? "client" : m.from === "owner" ? "owner" : "bot", text: m.text, ts: m.ts })) : []);
app.get("/api/public/masters/:slug/chat", async (c) => {
  const sid = c.req.query("sid") || "";
  if (!WEB_SID.test(sid)) return bad(c, "invalid");
  const row = await getBusiness("slug", c.req.param("slug"));
  if (!row || !row.published || blockedDoc(row.doc, "")) return bad(c, "not_found", 404);
  return c.json({ msgs: webView(row.doc.convos.find((x) => x.id === "web" + sid)) });
});
app.post("/api/public/masters/:slug/chat", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const text = String(b.text || "").trim().slice(0, 1000);
  if (!text) return bad(c, "empty");
  const row = await getBusiness("slug", c.req.param("slug"));
  if (!row || !row.published || blockedDoc(row.doc, "")) return bad(c, "not_found", 404);
  const ip = (c.req.header("x-forwarded-for") || "").split(",")[0].trim() || "local";
  let sid = String(b.sid || "");
  if (!WEB_SID.test(sid)) sid = crypto.randomBytes(18).toString("base64url");
  if (tooMany("ip:" + ip, 60, 3600e3) || tooMany("sid:" + sid, 15, 600e3)) return bad(c, "rate_limited", 429);
  const name = String(b.name || "").trim().slice(0, 40) || `${tx(row.locale).web_guest} ·${sid.slice(-4)}`;
  const replies = [], key = row.id + ":" + sid;
  // one message at a time per chat, so a quick second message waits for the first answer
  const job = (webQueues.get(key) || Promise.resolve()).then(() => handleClientMessage(row.id, null, name, text, {
    ch: "WEB", convoId: "web" + sid, send: (t) => { replies.push(t); },
  }));
  const tail = job.catch(() => {}); webQueues.set(key, tail);
  try { await job; } catch (err) { console.error("[web chat]", err); return bad(c, "server_error", 500); }
  finally { if (webQueues.get(key) === tail) webQueues.delete(key); }
  const fresh = await getBusiness("id", row.id);
  return c.json({ sid, replies, msgs: webView(fresh.doc.convos.find((x) => x.id === "web" + sid)) });
});

// ---------- public demo (no account, nothing stored) ----------
app.get("/api/demo/salon", (c) => c.json(demoSalon(["fr", "ru", "de", "en"].includes(c.req.query("locale")) ? c.req.query("locale") : "fr", String(c.req.query("tz") || "").slice(0, 60))));
app.post("/api/demo/chat", async (c) => {
  const ip = (c.req.header("x-forwarded-for") || "").split(",")[0].trim() || "local";
  if (tooMany("demo:" + ip, 40, 3600e3)) return bad(c, "rate_limited", 429);
  const b = await c.req.json().catch(() => ({}));
  const text = String(b.text || "").trim().slice(0, 500);
  if (!text) return bad(c, "empty");
  const history = (Array.isArray(b.history) ? b.history : []).slice(-12).filter((m) => m && typeof m.text === "string");
  try { return c.json(await demoReply(String(b.locale || "fr"), history, text, String(b.tz || "").slice(0, 60))); }
  catch (err) { console.error("[demo]", err); return bad(c, "server_error", 500); }
});

// ---------- waiting list (other sectors, clients waiting for the catalogue) ----------
app.post("/api/waitlist", async (c) => {
  const ip = (c.req.header("x-forwarded-for") || "").split(",")[0].trim() || "local";
  if (tooMany("wait:" + ip, 10, 3600e3)) return bad(c, "rate_limited", 429);
  const b = await c.req.json().catch(() => ({}));
  const email = String(b.email || "").trim().toLowerCase().slice(0, 120), sector = String(b.sector || "");
  if (!/^\S+@\S+\.\S+$/.test(email) || !["artisan", "concierge", "property", "client"].includes(sector)) return bad(c, "invalid");
  await q(`insert into waitlist (email, sector, city, locale) values ($1,$2,$3,$4) on conflict (email, sector) do update set city = excluded.city`,
    [email, sector, String(b.city || "").trim().slice(0, 60) || null, ["ru", "fr", "de", "en"].includes(b.locale) ? b.locale : null]);
  return c.json({ ok: true });
});

// ---------- push notifications for the installed app ----------
app.get("/api/push/key", (c) => c.json({ key: pushPublicKey() }));
app.post("/api/push/subscribe", auth, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  if (!(await saveSub(c.get("biz").id, b.sub))) return bad(c, "invalid");
  return c.json({ ok: true });
});
app.post("/api/push/unsubscribe", auth, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  await dropSub(c.get("biz").id, b.endpoint);
  return c.json({ ok: true });
});
app.post("/api/push/test", auth, async (c) => {
  if (tooMany("pushtest:" + c.get("biz").id, 5, 600e3)) return bad(c, "rate_limited", 429);
  const b = await c.req.json().catch(() => ({}));
  return c.json({ sent: await pushToBusiness(c.get("biz").id, "Réza", String(b.text || "✅").slice(0, 200)) });
});

// errors in visitors' browsers (no personal data: message, place in the code, page type)
app.post("/api/client-error", async (c) => {
  const ip = (c.req.header("x-forwarded-for") || "").split(",")[0].trim() || "local";
  if (tooMany("cerr:" + ip, 10, 3600e3)) return c.body(null, 204);
  const b = await c.req.json().catch(() => ({}));
  const msg = String(b.msg || "").replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]").slice(0, 300);
  if (msg) await reportError("browser", { message: msg }, `${String(b.where || "").slice(0, 120)} · ${String(b.page || "").slice(0, 40)}`);
  return c.body(null, 204);
});

// who is behind Réza (from the server settings) and how to reach a human
app.get("/api/public/company", (c) => c.json({
  name: process.env.LEGAL_NAME || "", siret: process.env.LEGAL_SIRET || "", city: (process.env.LEGAL_ADDRESS || "").split(",").pop().trim(),
  email: process.env.CONTACT_EMAIL || "", telegram: (process.env.SUPPORT_TELEGRAM || "").replace(/^@/, ""),
  dataEU: dataRegion().eu,
}));
// public counters, shown on the landing page only once they mean something
let statsCache = null;
app.get("/api/public/stats", async (c) => {
  if (!statsCache || Date.now() - statsCache.ts > 10 * 60e3) {
    const rows = await q(`select doc from businesses`);
    let masters = 0, messages = 0, bookings = 0;
    for (const r of rows.map(fixRow)) {
      const d = r.doc; if (!d?.convos) continue;
      masters++;
      messages += d.convos.reduce((a, cv) => a + cv.msgs.filter((m) => m.from === "bot").length, 0);
      bookings += d.items.filter((i) => i.kind === "booking" && !i.example && i.status !== "cancelled").length;
    }
    statsCache = { ts: Date.now(), masters, messages, bookings };
  }
  const { masters, messages, bookings } = statsCache;
  return c.json({ masters, messages, bookings, show: masters >= Number(process.env.STATS_MIN_MASTERS || 10) && messages >= 200 });
});

// prices for the visitor's region (the landing page sends the browser time zone)
app.get("/api/public/pricing", (c) => c.json(c.req.query("country") ? pricingForCountry(String(c.req.query("country")).toUpperCase().slice(0, 2)) : pricingFor(String(c.req.query("tz") || ""))));

// ---------- owner statistics ----------
app.get("/api/admin/stats", auth, async (c) => {
  if (!isAdmin(c.get("user").email)) return bad(c, "forbidden", 403);
  return c.json({ ...(await adminStats()), errors: recentErrors.slice(0, 10), health: { ai: aiConfigured(), mail: mailConfigured(), ig: igConfigured(), igOpen: process.env.INSTAGRAM_OPEN === "1", region: dataRegion() } });
});
// the admin's own business becomes Réza's sales assistant (its Instagram answers future users about Réza)
const SALES_POLICY = `Мы — Réza, сервис для мастеров красоты (маникюр, брови, ресницы, парикмахеры, салоны). Нам пишут МАСТЕРА, не их клиентки. Обычно это ответ на сообщение Виктора в Instagram — оно есть в начале переписки.

Что делает Réza: ИИ-администратор сам отвечает клиенткам мастера в Telegram и по ссылке в шапке Instagram — цены, свободное время, запись. Даже ночью и когда мастер работает. Личные переписки не трогает. Отвечает на русском, грузинском, английском и других языках.

Честно: ответы прямо в Instagram Direct и WhatsApp появятся после проверки Meta. Если у мастера уже есть онлайн-запись (Dikidi, Bumpix и т.п.) — Réza работает вместе с ней: отвечает на вопросы и даёт ссылку мастера, ничего переносить не нужно. Есть режим, где мастер сам подтверждает каждую запись.

Старт: регистрация на monreza.fr за 2 минуты (услуги и цены), потом подключить Telegram. 3 недели бесплатно, без карты, отключить можно в любой момент. Тарифы в месяц: Мастер 9 € (≈27 ₾), Студия 2–5 мастеров 24 € (≈72 ₾), Салон 6–15 мастеров 49 € (≈147 ₾). Пригласи коллегу: ей 4 недели бесплатно, тебе +3 недели.

Демо, где можно написать как клиентка: https://www.monreza.fr/ru#demo (по-английски https://www.monreza.fr/en#demo).

Как отвечать:
- «Да», «давайте», «интересно», «покажите»: поблагодарить, дать ссылку на демо, коротко 3 шага старта (регистрация на monreza.fr за 2 минуты → подключить Telegram → ассистентка отвечает клиенткам), 3 недели бесплатно без карты и тарифы списком. Тепло, с эмодзи (здесь можно несколько).
- «Посмотрю позже»: «Конечно, без спешки 😊 Если будут вопросы — пишите».
- Отказ: вежливо поблагодарить одной-двумя фразами, больше ничего не предлагать.
- Вопросы по настройке: помочь здесь в переписке, по шагам.
- Созвонов не предлагаем, всё только в переписке. Оплата, сложные вопросы, жалобы — передать Виктору.
- Никогда не давить и не писать длинно. Не называть себя мастером маникюра или салоном.`;
app.post("/api/admin/sales-profile", auth, async (c) => {
  if (!isAdmin(c.get("user").email)) return bad(c, "forbidden", 403);
  await updateDoc(c.get("biz").id, (d) => {
    Object.assign(d.biz, { name: "Réza", kind: "ИИ-администратор для мастеров красоты (онлайн-сервис)", owner: "Виктор", city: "Франция, работаем онлайн", address: "онлайн, monreza.fr", cur: "€",
      policy: SALES_POLICY, bookVia: "link", extLink: "https://www.monreza.fr/ru#demo",
      services: [{ name: "Тариф Мастер (1 мастер)", price: 9, duration: 0 }, { name: "Тариф Студия (2–5 мастеров)", price: 24, duration: 0 }, { name: "Тариф Салон (6–15 мастеров)", price: 49, duration: 0 }] });
    delete d.biz.rebook;
    d.guard = { ...(d.guard || {}), ownerFirst: true, offtopic: true };
    d.mode = "auto"; d.paused = false;
    // chats the owner opened before this: the AI was paused by the owner's first message — let it answer again
    for (const cv of d.convos || []) {
      if (cv.ch !== "IG" || !cv.human) continue;
      const first = cv.msgs.find((m) => m.from !== "sys");
      if (first?.from === "owner" && !cv.msgs.some((m) => m.from === "client" && m.ts < (cv.msgs.find((x) => x.text === "note_takeover")?.ts || 0))) { cv.human = false; cv.outreach ||= first.ts || Date.now(); }
    }
  });
  return c.json({ ok: true });
});
// anonymous visit counters (no cookies, no IP stored)
app.post("/api/track", async (c) => {
  const ip = (c.req.header("x-forwarded-for") || "").split(",")[0].trim() || "local";
  if (tooMany("track:" + ip, 120, 3600e3)) return c.body(null, 204);
  const b = await c.req.json().catch(() => ({}));
  await trackView({ path: String(b.path || ""), tz: String(b.tz || ""), ref: String(b.ref || "") }).catch(() => {});
  return c.body(null, 204);
});

// ---------- referral programme ----------
app.get("/api/referral", auth, async (c) => {
  let row = await getBusiness("id", c.get("biz").id);
  if (!row.doc.refCode) row = (await updateDoc(row.id, (d) => { d.refCode ||= crypto.randomBytes(5).toString("hex"); })).row && await getBusiness("id", row.id);
  const friends = await q(`select doc->>'refActive' as active from businesses where doc->>'referredBy' = $1`, [row.id]);
  const paying = await payingFriends(row.id), active = friends.filter((f) => f.active === "true").length;
  return c.json({ code: row.doc.refCode, link: `${PUBLIC_URL || ""}/?ref=${row.doc.refCode}`, invited: friends.length, active, paying, bonuses: row.doc.refBonus || 0,
    months: row.doc.refMonths || 0, discount: row.doc.refDiscount || 0, next: paying < 5 ? 5 : paying < 10 ? 10 : null });
});

// ---------- subscription (Stripe) ----------
const billingErr = (c, err) => { console.error("[stripe]", err.message); return bad(c, "billing_failed", 502); };
app.post("/api/billing/checkout", auth, async (c) => {
  if (!stripeConfigured() || !PUBLIC_URL) return bad(c, "billing_unavailable", 503);
  let row = await getBusiness("id", c.get("biz").id);
  // the webhook may not have arrived: ask Stripe before opening a second checkout
  if (!["active", "trialing", "past_due"].includes(row.doc.billing?.status) && row.doc.billing?.customer) {
    try { await refreshFromStripe(row); row = await getBusiness("id", row.id); } catch (err) { console.error("[stripe] refresh", err.message); }
  }
  if (["active", "trialing", "past_due"].includes(row.doc.billing?.status)) return bad(c, "already_subscribed", 409);
  try { return c.json({ url: await checkoutUrl(row, c.get("user"), PUBLIC_URL) }); }
  catch (err) { return err.code === "region_unavailable" ? bad(c, "region_unavailable", 403) : billingErr(c, err); }
});
app.post("/api/billing/portal", auth, async (c) => {
  if (!stripeConfigured() || !PUBLIC_URL) return bad(c, "billing_unavailable", 503);
  try { const url = await portalUrl(await getBusiness("id", c.get("biz").id), PUBLIC_URL); return url ? c.json({ url }) : bad(c, "no_customer", 404); }
  catch (err) { return billingErr(c, err); }
});
app.post("/api/billing/cancel", auth, async (c) => {
  if (!stripeConfigured()) return bad(c, "billing_unavailable", 503);
  const b = await c.req.json().catch(() => ({}));
  try { return (await setCancelAtEnd(await getBusiness("id", c.get("biz").id), !b.resume)) ? c.json({ ok: true }) : bad(c, "no_subscription", 404); }
  catch (err) { return billingErr(c, err); }
});
app.post("/api/billing/refresh", auth, async (c) => {
  if (!stripeConfigured()) return bad(c, "billing_unavailable", 503);
  try { return c.json({ status: await refreshFromStripe(await getBusiness("id", c.get("biz").id)) }); } catch (err) { return billingErr(c, err); }
});
app.post("/api/billing/sync", auth, async (c) => {
  if (!stripeConfigured()) return bad(c, "billing_unavailable", 503);
  try { return c.json({ changed: await syncPlan(await getBusiness("id", c.get("biz").id)) }); } catch (err) { return billingErr(c, err); }
});
app.post("/api/stripe/webhook", async (c) => {
  const raw = await c.req.text();
  if (!validWebhook(raw, c.req.header("stripe-signature"))) return c.text("bad signature", 400);
  let event = null; try { event = JSON.parse(raw); } catch {}
  if (!event) return c.text("bad payload", 400);
  try { await handleStripeWebhook(event); } catch (err) { console.error("[stripe] webhook", err.message); return c.text("retry", 500); }
  return c.json({ received: true });
});

// ---------- Instagram ----------
// Until Meta approves the app (App Review), only accounts with a role on the app can log in,
// so the button is shown to admins only; INSTAGRAM_OPEN=1 opens it to every master.
// INSTAGRAM_TESTERS: comma-separated emails that also get the button (e.g. the account given to Meta's reviewers)
const igTesters = () => String(process.env.INSTAGRAM_TESTERS || "").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);
const igOpenFor = (email) => igConfigured() && (process.env.INSTAGRAM_OPEN === "1" || isAdmin(email) || igTesters().includes(String(email || "").toLowerCase()));
const IG_REDIRECT = () => `${PUBLIC_URL}/api/instagram/callback`;
app.get("/api/instagram/connect", auth, (c) => {
  if (!igOpenFor(c.get("user")?.email) || !PUBLIC_URL) return c.redirect("/?ig=unavailable#integrations");
  return c.redirect(authorizeUrl(IG_REDIRECT(), makeSession(c.get("biz").id, 0.02))); // signed state, valid ~30 min
});
app.get("/api/instagram/callback", async (c) => {
  const bizId = readSession(c.req.query("state"));
  if (!bizId || c.req.query("error")) return c.redirect("/?ig=denied#integrations");
  try { await connectAccount(bizId, c.req.query("code"), IG_REDIRECT()); return c.redirect("/?ig=ok#integrations"); }
  catch (err) { console.error("[ig] connect failed:", err.message); return c.redirect("/?ig=error#integrations"); }
});
// full backup of the database as one gzipped JSON file (admin only). Instagram tokens stay encrypted inside.
app.get("/api/admin/backup", auth, async (c) => {
  if (!isAdmin(c.get("user").email)) return bad(c, "forbidden", 403);
  const out = { app: "reza", version: 1, created: new Date().toISOString(), tables: {} };
  for (const t of ["users", "businesses", "tg_business", "tg_chats", "ig_accounts", "wa_accounts", "push_subs"]) {
    try { out.tables[t] = await q(`select * from ${t}`); } catch { out.tables[t] = null; }
  }
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(out)));
  return c.body(gz, 200, { "content-type": "application/gzip", "content-disposition": `attachment; filename="reza-backup-${out.created.slice(0, 10)}.json.gz"`, "cache-control": "no-store" });
});
app.get("/api/admin/instagram", auth, async (c) => {
  if (!isAdmin(c.get("user").email)) return bad(c, "forbidden", 403);
  return c.json(await igDiagnose());
});
// send a test email to the admin and show what Brevo answered
app.get("/api/admin/mail", auth, async (c) => {
  if (!isAdmin(c.get("user").email)) return bad(c, "forbidden", 403);
  if (c.req.query("send") === "0") return c.json({ lastForgot, ...mailInfo() });
  const pv = c.req.query("preview");
  if (pv) {
    const row = await getBusiness("id", c.get("biz").id), loc = c.req.query("lang") || row.locale, u = c.get("user");
    const m = pv === "reset" ? resetMail(loc, u.name, `${PUBLIC_URL}/#reset=example`) : lifecycleMail(pv, loc, u.name, { trialDays: 21, daysLeft: 3, date: "31/12" });
    if (c.req.query("send") === "1") return c.json({ sent: await sendMail(u.email, m.subject, m.text, m.html) });
    return c.html(m.html);
  }
  const sent = await sendMail(c.get("user").email, "Réza: test email", "This is a test email from Réza. If you can read it, email works.");
  return c.json({ sent, lastForgot, ...mailInfo() });
});
app.get("/api/admin/stripe", auth, async (c) => {
  if (!isAdmin(c.get("user").email)) return bad(c, "forbidden", 403);
  return c.json(await stripeDiagnose());
});
app.post("/api/instagram/disconnect", auth, async (c) => { await disconnectAccount(c.get("biz").id); return c.json({ ok: true }); });
app.get("/api/instagram/webhook", (c) => {
  const ok = c.req.query("hub.mode") === "subscribe" && igVerifyToken() && c.req.query("hub.verify_token") === igVerifyToken();
  return ok ? c.text(c.req.query("hub.challenge") || "") : c.text("forbidden", 403);
});
app.post("/api/instagram/webhook", async (c) => {
  const raw = await c.req.text();
  if (!validSignature(raw, c.req.header("x-hub-signature-256"))) {
    igLog.webhooks.unshift({ at: new Date().toISOString(), rejected: "bad signature (check INSTAGRAM_APP_SECRET)", bytes: raw.length }); igLog.webhooks.length = Math.min(igLog.webhooks.length, 20);
    return c.text("forbidden", 403);
  }
  let payload = null; try { payload = JSON.parse(raw); } catch {}
  if (payload) handleIgWebhook(payload).catch((e) => console.error("[ig] webhook", e));
  return c.text("EVENT_RECEIVED");
});

// ---------- WhatsApp (Cloud API, Embedded Signup) ----------
// Like Instagram: until Meta approves the app, only admins and WHATSAPP_TESTERS see the button; WHATSAPP_OPEN=1 opens it.
const waOpenFor = (email) => waConfigured() && (process.env.WHATSAPP_OPEN === "1" || isAdmin(email) || String(process.env.WHATSAPP_TESTERS || "").toLowerCase().split(",").map((x) => x.trim()).includes(String(email || "").toLowerCase()));
app.post("/api/whatsapp/connect", auth, async (c) => {
  if (!waOpenFor(c.get("user")?.email)) return bad(c, "unavailable", 403);
  const b = await c.req.json().catch(() => ({}));
  try { return c.json({ ok: true, ...(await connectWhatsApp(c.get("biz").id, { code: b.code, wabaId: b.wabaId, phoneId: b.phoneId })) }); }
  catch (err) { console.error("[wa] connect failed:", err.message); return bad(c, "wa_failed", 400); }
});
app.post("/api/whatsapp/disconnect", auth, async (c) => { await disconnectWhatsApp(c.get("biz").id); return c.json({ ok: true }); });
app.get("/api/admin/whatsapp", auth, async (c) => {
  if (!isAdmin(c.get("user").email)) return bad(c, "forbidden", 403);
  return c.json({ configured: waConfigured(), ...waLog });
});
app.get("/api/whatsapp/webhook", (c) => {
  const ok = c.req.query("hub.mode") === "subscribe" && waVerifyToken() && c.req.query("hub.verify_token") === waVerifyToken();
  return ok ? c.text(c.req.query("hub.challenge") || "") : c.text("forbidden", 403);
});
app.post("/api/whatsapp/webhook", async (c) => {
  const raw = await c.req.text();
  if (!validSignature(raw, c.req.header("x-hub-signature-256"))) return c.text("forbidden", 403);
  let payload = null; try { payload = JSON.parse(raw); } catch {}
  if (payload) handleWaWebhook(payload).catch((e) => console.error("[wa] webhook", e));
  return c.text("EVENT_RECEIVED");
});

// ---------- prospecting e-mails (admin only) ----------
const adminOnly = async (c, next) => (isAdmin(c.get("user")?.email) ? next() : bad(c, "forbidden", 403));
const base = (c) => PUBLIC_URL || new URL(c.req.url).origin;
// live check of the real AI on a made-up studio (admin only, one run at a time, results kept in memory)
let AITEST = { running: false, result: null, partial: [] };
app.post("/api/admin/aitest", auth, adminOnly, (c) => {
  if (AITEST.running) return c.json({ running: true });
  AITEST = { running: true, result: null, partial: [], started: Date.now() };
  runAiTest((p) => { AITEST.partial = [...p]; }).then((r) => { AITEST.result = r; }).catch((e) => { AITEST.result = { error: e.message }; }).finally(() => { AITEST.running = false; });
  return c.json({ running: true });
});
app.get("/api/admin/aitest", auth, adminOnly, (c) => c.json(AITEST));
app.get("/api/admin/outreach", auth, adminOnly, async (c) => c.json(await outreachList()));
app.put("/api/admin/outreach/cfg", auth, adminOnly, async (c) => c.json({ cfg: await setOutreachCfg(await c.req.json().catch(() => ({}))) }));
app.post("/api/admin/outreach/import", auth, adminOnly, async (c) => { const b = await c.req.json().catch(() => ({})); return c.json(await importContacts(b.text, ["fr", "ru", "en"].includes(b.lang) ? b.lang : "fr")); });
app.post("/api/admin/outreach/preview", auth, adminOnly, async (c) => {
  const b = await c.req.json().catch(() => ({})), cfg = await getOutreachCfg();
  const lang = ["fr", "ru", "en"].includes(b.lang) ? b.lang : "fr", step = b.step === 2 ? 2 : 1;
  const m = renderOutreach(cfg, { first: lang === "ru" ? "Анна" : "Marie", salon: "Studio Test", city: "Lyon", lang, token: "preview" }, step, base(c));
  if (b.send) return c.json({ sent: await sendOutreachMail(c.get("user").email, { ...m, subject: "[TEST] " + m.subject, unsub: null }, cfg.fromName) });
  return c.json({ subject: m.subject, text: m.text });
});
const GMAIL_REDIRECT = (c) => `${base(c)}/api/admin/gmail/callback`;
app.get("/api/admin/gmail/connect", auth, adminOnly, (c) => googleConfigured() ? c.redirect(gmailAuthUrl(GMAIL_REDIRECT(c), makeSession(c.get("user").id, 0.02))) : c.redirect("/#admin"));
app.get("/api/admin/gmail/callback", auth, adminOnly, async (c) => {
  if (readSession(c.req.query("state")) !== c.get("user").id || c.req.query("error")) return c.redirect("/?gmail=denied#admin");
  try { await gmailConnect(c.req.query("code"), GMAIL_REDIRECT(c)); return c.redirect("/?gmail=ok#admin"); }
  catch (err) { console.error("[gmail] connect:", err.message); return c.redirect("/?gmail=error#admin"); }
});
app.post("/api/admin/gmail/disconnect", auth, adminOnly, async (c) => { await gmailDisconnect(); return c.json({ ok: true }); });
app.post("/api/admin/outreach/send-now", auth, adminOnly, async (c) => c.json({ sent: await outreachTick(base(c), { force: true }) }));
app.post("/api/admin/outreach/:id", auth, adminOnly, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  if (b.delete) await deleteContact(c.req.param("id")); else await markContact(c.req.param("id"), b.status);
  return c.json({ ok: true });
});
const PIXEL = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
app.get("/o/:file", async (c) => {
  const f = c.req.param("file"), m = f.match(/^([a-f0-9]{32})(\.gif)?$/);
  if (m && m[2]) { await trackOpen(m[1]).catch(() => {}); return c.body(PIXEL, 200, { "content-type": "image/gif", "cache-control": "no-store" }); }
  if (m) await trackClick(m[1]).catch(() => {});
  return c.redirect(c.req.query("to") === "demo" ? "/?ref=mail#demo" : "/?ref=mail");
});
const UNSUB = { fr: ["Désinscription confirmée", "Vous ne recevrez plus d'e-mails de Réza."], ru: ["Вы отписались", "Больше писем от Réza не будет."], en: ["You are unsubscribed", "You won't get any more e-mails from Réza."] };
const unsubPage = async (c) => {
  const t = c.req.param("token"), r = /^[a-f0-9]{32}$/.test(t) ? await unsubscribe(t) : [];
  const [h, p] = UNSUB[r[0]?.lang] || UNSUB.fr;
  return c.html(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Réza</title><body style="font:16px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;background:#F4F1EC;color:#120D10;display:grid;place-items:center;min-height:90vh;margin:0;padding:16px"><div style="max-width:420px;text-align:center"><h1 style="font-size:22px">${h}</h1><p>${p}</p></div></body>`);
};
app.get("/u/:token", unsubPage);
app.post("/u/:token", unsubPage);

// ---------- reminders (call every hour from a scheduler) ----------
app.all("/api/cron/reminders", async (c) => {
  const key = process.env.CRON_SECRET;
  if (!key || (c.req.query("key") !== key && c.req.header("authorization") !== `Bearer ${key}`)) return c.text("forbidden", 403);
  return c.json({ ok: true, sent: await runReminders() });
});
// The server also checks by itself every 30 minutes while it is awake.
let remindersBusy = false;
async function runReminders() {
  if (remindersBusy) return 0;
  remindersBusy = true;
  try {
    const n = await remindersOnce();
    await trialMailsOnce().catch((e) => console.error("[mail] trial", e.message));
    await coachOnce().catch((e) => console.error("[coach]", e.message));
    return n;
  } finally { remindersBusy = false; }
}
async function remindersOnce() {
  const rows = await q(`select id, locale, tg_owner_chat from businesses where sphere = 'beauty'`);
  let sent = 0;
  for (const r of rows) {
    const todo = [], owner = []; let digest = null;
    await updateDoc(r.id, (d) => {
      const now = localNow(d.biz.tz || "Europe/Moscow"), tomorrow = addDaysIso(now.date, 1);
      // owner mode: a booking not confirmed in time is confirmed by Réza or expires (the owner's choice).
      // Nothing is sent at night: what falls due between 22:00 and 8:00 is settled at 8:00.
      if (ownerOK(d) && now.min >= 8 * 60 && now.min < 22 * 60) {
        const after = confirmAfter(d) * 60e3, miss = confirmMiss(d), T = tx(r.locale);
        for (const it of d.items) {
          if (it.kind !== "booking" || it.status !== "new" || it.example || it.source === "manual" || !it.createdAt) continue;
          const age = Date.now() - it.createdAt, what = [it.service, ...(it.extras || [])].join(" + ");
          if (age < after) {
            if (age >= after / 2 && !it.nudged) { it.nudged = true; owner.push(T.n_pending(it.client, what, fmtDay(it.date, r.locale), it.time, Math.max(1, Math.round((after - age) / 60e3)), miss)); }
            continue;
          }
          let msg;
          if (miss === "cancel") {
            it.status = "cancelled"; it.expired = true;
            msg = T.bk_exp(d.biz.name, fmtDay(it.date, r.locale), it.time, altSlots(d, it, r.locale));
            owner.push(T.n_expired(it.client, fmtDay(it.date, r.locale), it.time));
          } else { it.status = "confirmed"; it.autoOK = true; msg = T.bk_ok(d.biz.name, fmtDay(it.date, r.locale), it.time, what); }
          const conv = it.convo ? d.convos.find((x) => x.id === it.convo) : null;
          if (conv) conv.msgs.push({ from: "bot", text: msg, ts: Date.now() });
          if (it.chatId) todo.push(["TG", it.chatId, msg, it.bizConn || null, it.client, conv?.lastClientTs]);
        }
      }
      // evening summary for the owner: tomorrow's visits, once a day between 20:00 and 23:00, only when there are some
      // outreach (the owner wrote first): 3 days without an answer → remind the owner once to follow up by hand
      // (Instagram does not allow automatic messages more than 24 h after the person's last message)
      if (d.guard?.ownerFirst && now.min >= 10 * 60 && now.min < 20 * 60) {
        for (const c of d.convos) {
          if (!c.outreach || c.nudgeAsked || c.human || c.archived) continue;
          const last = [...c.msgs].reverse().find((m) => m.from !== "sys");
          if (!last || last.from === "client" || Date.now() - (last.ts || 0) < 3 * 864e5) continue;
          c.nudgeAsked = Date.now();
          owner.push(tx(r.locale).n_nudge(c.name || "Instagram"));
        }
      }
      if (d.biz.digest !== false && now.min >= 20 * 60 && now.min < 23 * 60 && d.digestFor !== tomorrow) {
        d.digestFor = tomorrow;
        const list = d.items.filter((i) => i.kind === "booking" && !i.example && i.status !== "cancelled" && i.date === tomorrow).sort((a, b) => a.time.localeCompare(b.time));
        if (list.length) digest = tx(r.locale).digest(fmtDay(tomorrow, r.locale), list.length, list.map((i) => `${i.time} ${i.client} — ${[i.service, ...(i.extras || [])].join(" + ")}${i.staffName ? ` · ${i.staffName}` : ""}${i.status === "new" ? " 🆕" : ""}`).join("\n"));
      }
      if (now.min < 10 * 60) return; // send reminders from 10:00 local time
      for (const it of d.items) {
        if (it.kind !== "booking" || it.date !== tomorrow || it.reminded || it.status === "cancelled") continue;
        const text = tx(r.locale).remind(it.client, it.service, d.biz.name, it.time, d.biz.address);
        const conv = it.convo ? d.convos.find((c) => c.id === it.convo) : null;
        if (it.chatId) { it.reminded = true; todo.push(["TG", it.chatId, text, it.bizConn || null, it.client, conv?.lastClientTs]); }
        else if (conv && conv.ch === "IG" && conv.igsid && Date.now() - (conv.lastClientTs || 0) < 23 * 3600e3) { it.reminded = true; todo.push(["IG", conv.igsid, text, r.id]); }
        else if (conv && conv.ch === "WA" && conv.waId && Date.now() - (conv.lastClientTs || 0) < 23 * 3600e3) { it.reminded = true; todo.push(["WA", conv.waId, text, r.id]); }
      }
      // "time for the next visit": once per visit, by Telegram, when the service has a return period and the client has not booked again
      if (d.biz.rebook && now.min >= 11 * 60 && now.min < 19 * 60) {
        for (const it of dueRebooks(d, now.date)) {
          const sl = freeSlots(d, 7, { service: it.service }).slice(0, 2).map((x) => `${fmtDay(x.date, r.locale)} ${x.time}`).join(", ");
          const text = tx(r.locale).rebook(it.client, it.service, d.biz.name, sl);
          const conv = it.convo ? d.convos.find((c) => c.id === it.convo) : null;
          if (conv) conv.msgs.push({ from: "bot", text, ts: Date.now() });
          todo.push(["TG", it.chatId, text, it.bizConn || null, it.client, conv?.lastClientTs]);
        }
      }
    });
    if (owner.length) await notifyOwner(r, owner, "book").catch((e) => console.error("[confirm]", e.message));
    if (digest) await notifyOwner(r, [digest]).catch((e) => console.error("[digest]", e.message));
    for (const [kind, to, text, extra, who, lastTs] of todo) {
      if (kind === "TG") {
        // Telegram Business lets Réza write in the master's name only within 24 h of the client's last message;
        // otherwise (or when Telegram refuses) the master gets the ready text to send herself, so nothing is lost
        const fresh = !extra || Date.now() - (lastTs || 0) < 23 * 3600e3;
        const res = fresh ? await sendText(to, text, extra) : null;
        if (!res?.ok && (extra || res)) await notifyOwner(r, [tx(r.locale).n_handoff(who || "", text)]).catch(() => {});
        sent++; continue;
      }
      else if (kind === "WA") { const ph = await waPhoneForBusiness(extra); if (ph) await waSend(ph, to, text); }
      else { const igId = await igIdForBusiness(extra); if (igId) await igSend(igId, to, text); }
      sent++;
    }
  }
  if (igConfigured()) await refreshTokens().catch((e) => console.error("[ig] refresh", e));
  return sent;
}

// ---------- legal pages (linked from the Meta app settings) ----------
for (const [path, kind] of [["/privacy", "privacy"], ["/terms", "terms"], ["/data-deletion", "deletion"], ["/mentions-legales", "mentions"], ["/impressum", "mentions"]]) {
  app.get(path, (c) => c.html(legalPage(kind, pickLang(c.req.query("lang"), c.req.header("accept-language")))));
}

// ---------- web app ----------
// search engines: what to crawl, the list of public pages, and the Google Search Console file
const SITE = () => PUBLIC_URL || "https://www.monreza.fr";
app.get("/robots.txt", (c) => c.text(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /o/\nDisallow: /u/\nDisallow: /cal/\nSitemap: ${SITE()}/sitemap.xml\n`));
app.get("/sitemap.xml", (c) => {
  const urls = ["/", "/mentions-legales", "/privacy?lang=fr", "/terms?lang=fr"].map((u) => `<url><loc>${SITE()}${u.replace(/&/g, "&amp;")}</loc></url>`).join("");
  return c.body(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`, 200, { "content-type": "application/xml" });
});
// GOOGLE_SITE_FILE = the file name Search Console gives (e.g. google1a2b3c.html)
app.get("/:gfile{google[a-z0-9]+\\.html}", (c) => c.req.param("gfile") === process.env.GOOGLE_SITE_FILE ? c.text(`google-site-verification: ${c.req.param("gfile")}`) : c.notFound());
app.get("/m/:slug", (c) => c.redirect(`/#m-${encodeURIComponent(c.req.param("slug"))}`));
app.get("/find", (c) => c.redirect("/#find"));
// META_DOMAIN_VERIFICATION = the code from Meta Business → Brand safety → Domains (meta-tag method)
let indexHtml = null;
const metaIndex = async (c, next) => {
  const code = String(process.env.META_DOMAIN_VERIFICATION || "").replace(/[^a-z0-9]/gi, "");
  if (!code) return next();
  try { indexHtml ??= (await import("node:fs")).readFileSync("./public/index.html", "utf8"); } catch { return next(); }
  return c.html(indexHtml.replace("</head>", `<meta name="facebook-domain-verification" content="${code}"></head>`));
};
app.get("/", metaIndex);
// language links for messengers and Instagram (/ru#demo …): the link preview (og tags) and the app open in that language
const OG = {
  ru: ["Réza — ИИ-администратор для мастеров красоты", "Клиентки пишут — Réza сразу отвечает: цены, свободное время, запись. Даже ночью и когда вы с клиенткой. 3 недели бесплатно, без карты."],
  fr: ["Réza — assistante IA de réservation pour les pros de la beauté", "Vos clientes écrivent, Réza répond et prend les rendez-vous, même pendant vos prestations. 3 semaines gratuites, sans carte."],
  de: ["Réza — KI-Rezeption für Beauty-Profis", "Kundinnen schreiben, Réza antwortet sofort: Preise, freie Termine, Buchung. Auch nachts und während Sie arbeiten. 3 Wochen gratis, ohne Karte."],
  en: ["Réza — AI receptionist for beauty pros", "Clients write, Réza answers right away: prices, free slots, booking. Even at night and while you work. 3 weeks free, no card."],
};
const escAttr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
app.get("/:lng{ru|fr|de|en}", async (c, next) => {
  try { indexHtml ??= (await import("node:fs")).readFileSync("./public/index.html", "utf8"); } catch { return next(); }
  const l = c.req.param("lng"), [title, desc] = OG[l].map(escAttr), code = String(process.env.META_DOMAIN_VERIFICATION || "").replace(/[^a-z0-9]/gi, "");
  const html = indexHtml.replace(/<html lang="[a-z]+">/, `<html lang="${l}">`)
    .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
    .replace(/(<meta name="description" content=")[^"]*/, `$1${desc}`)
    .replace(/(<meta property="og:title" content=")[^"]*/, `$1${title}`)
    .replace(/(<meta property="og:description" content=")[^"]*/, `$1${desc}`)
    .replace(/(<meta property="og:url" content=")[^"]*/, `$1${SITE()}/${l}`)
    .replace("</head>", `<meta property="og:locale" content="${{ ru: "ru_RU", fr: "fr_FR", de: "de_DE", en: "en_US" }[l]}">${code ? `<meta name="facebook-domain-verification" content="${code}">` : ""}</head>`);
  return c.html(html);
});
app.get("/index.html", metaIndex);
// pages and scripts go compressed (the app is ~690 KB, ~210 KB gzipped): much faster on mobile data
app.use("/*", compress());
app.use("/*", serveStatic({ root: "./public" }));
app.get("*", serveStatic({ path: "./public/index.html" }));

app.onError((err, c) => { console.error("[http]", err); reportError("server", err, `${c.req.method} ${c.req.path}`).catch(() => {}); return c.json({ error: "server_error" }, 500); });
process.on("unhandledRejection", (err) => { console.error("[unhandled]", err); reportError("background", err).catch(() => {}); });
process.on("uncaughtException", (err) => { console.error("[uncaught]", err); reportError("crash", err).catch(() => {}); });

// ---------- start ----------
export { app };
if (process.env.REZA_NO_LISTEN !== "1") {
  await initDb();
  await migrateInstagram(); await migrateWhatsApp(); await migrateOutreach();
  await migratePush();
  await migrateAdmin();
  // emergency access for the owner of Réza: set ADMIN_NEW_PASSWORD in Render, log in, then delete it
  if (process.env.ADMIN_NEW_PASSWORD?.length >= 6) {
    const admins = (process.env.ADMIN_EMAILS || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
    for (const email of admins) await q(`update users set pass = $2 where email = $1`, [email, hashPassword(process.env.ADMIN_NEW_PASSWORD)]);
    console.warn("[auth] ADMIN_NEW_PASSWORD applied to admin accounts: remove it from the environment now");
  }
  const port = Number(process.env.PORT || 3000);
  serve({ fetch: app.fetch, port }, () => console.log(`Reza is running on http://localhost:${port}`));
  setInterval(() => runReminders().catch((e) => console.error("[reminders]", e)), 30 * 60e3).unref();
  setInterval(() => outreachTick(PUBLIC_URL).catch((e) => console.error("[outreach]", e)), 10 * 60e3).unref();
  setupTelegram(PUBLIC_URL).catch((e) => console.error("[tg] setup failed", e));
}
