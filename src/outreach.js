// Prospecting e-mails from the owner of Réza to beauty pros (B2B). Sent slowly through Brevo on weekdays,
// each one personalised, with a one-click unsubscribe and one follow-up; replies go to the owner's inbox.
// French rules for B2B prospecting (CNIL): the offer relates to the recipient's job, the sender is identified,
// and anyone can opt out in one click; opted-out addresses are never written to again.
import crypto from "node:crypto";
import { q } from "./db.js";
import { seal, open } from "./instagram.js";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer/index.js";

// Prospecting goes out from the owner's own Gmail (app password), never through Brevo: Brevo's rules
// forbid writing to people who did not opt in, and the app's own e-mails must stay safe there.
const SMTP_USER = (process.env.OUTREACH_SMTP_USER || "").trim(), SMTP_PASS = (process.env.OUTREACH_SMTP_PASS || "").replace(/\s+/g, "");
// Render's free plan blocks SMTP ports, so the main path is the Gmail API over HTTPS:
// the owner connects their Gmail once (OAuth, scope gmail.send) and Réza keeps the refresh token, encrypted.
const G_ID = process.env.GOOGLE_CLIENT_ID, G_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const G_AUTH = process.env.GOOGLE_AUTH_BASE || "https://accounts.google.com", G_TOKEN = process.env.GOOGLE_TOKEN_BASE || "https://oauth2.googleapis.com", G_API = process.env.GMAIL_API_BASE || "https://gmail.googleapis.com";
export const googleConfigured = () => !!(G_ID && G_SECRET);
let gmail = null; // {email, refresh} cached from the database
async function gmailAccount() {
  if (gmail) return gmail;
  const row = (await q(`select email, token from gmail_auth where id = 1`))[0];
  if (row) { try { gmail = { email: row.email, refresh: open(row.token) }; } catch { gmail = null; } }
  return gmail;
}
export function gmailAuthUrl(redirect, state) {
  return `${G_AUTH}/o/oauth2/v2/auth?${new URLSearchParams({ client_id: G_ID, redirect_uri: redirect, response_type: "code", access_type: "offline", prompt: "consent", include_granted_scopes: "true",
    scope: "openid email https://www.googleapis.com/auth/gmail.send", state })}`;
}
export async function gmailConnect(code, redirect) {
  const r = await (await fetch(`${G_TOKEN}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code: String(code || ""), client_id: G_ID, client_secret: G_SECRET, redirect_uri: redirect, grant_type: "authorization_code" }) })).json();
  if (!r.refresh_token) throw new Error("no refresh token: " + JSON.stringify(r.error || r).slice(0, 200));
  let email = "";
  try { email = JSON.parse(Buffer.from(String(r.id_token).split(".")[1], "base64url").toString()).email || ""; } catch {}
  await q(`insert into gmail_auth (id, email, token) values (1, $1, $2) on conflict (id) do update set email = excluded.email, token = excluded.token`, [email, seal(r.refresh_token)]);
  gmail = { email, refresh: r.refresh_token }; access = null;
  return email;
}
export async function gmailDisconnect() { await q(`delete from gmail_auth where id = 1`); gmail = null; access = null; }
let access = null; // {token, until}
async function accessToken(acc) {
  if (access && access.until > Date.now() + 60e3) return access.token;
  const r = await (await fetch(`${G_TOKEN}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: G_ID, client_secret: G_SECRET, refresh_token: acc.refresh, grant_type: "refresh_token" }) })).json();
  if (!r.access_token) throw new Error("Gmail token: " + JSON.stringify(r.error_description || r.error || r).slice(0, 200));
  access = { token: r.access_token, until: Date.now() + (r.expires_in || 3000) * 1000 };
  return access.token;
}
async function sendViaApi(acc, mail) {
  const raw = (await new MailComposer(mail).compile().build()).toString("base64url");
  const r = await fetch(`${G_API}/gmail/v1/users/me/messages/send`, { method: "POST", headers: { authorization: `Bearer ${await accessToken(acc)}`, "content-type": "application/json" }, body: JSON.stringify({ raw }) });
  if (!r.ok) throw new Error(`Gmail API ${r.status}: ${(await r.text()).slice(0, 200)}`);
}
export const smtpConfigured = () => !!(SMTP_USER && SMTP_PASS) || !!gmail;
export const senderAddress = () => gmail?.email || SMTP_USER || null;
let transport = null;
const smtp = () => transport ||= nodemailer.createTransport(process.env.OUTREACH_SMTP_HOST
  ? { host: process.env.OUTREACH_SMTP_HOST, port: +process.env.OUTREACH_SMTP_PORT || 2525, secure: false, ignoreTLS: true, auth: { user: SMTP_USER, pass: SMTP_PASS } } // tests
  : { service: "gmail", auth: { user: SMTP_USER, pass: SMTP_PASS } });
export let lastSmtp = null;
export async function sendOutreachMail(to, m, fromName) {
  const acc = await gmailAccount();
  if (!acc && !(SMTP_USER && SMTP_PASS)) return false;
  const mail = { from: { name: fromName, address: acc ? acc.email : SMTP_USER }, to, subject: m.subject, text: m.text, html: m.html,
    headers: m.unsub ? { "List-Unsubscribe": `<${m.unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : undefined };
  try {
    if (acc) await sendViaApi(acc, mail); else await smtp().sendMail(mail);
    lastSmtp = { at: new Date().toISOString(), ok: true }; return true;
  } catch (err) { lastSmtp = { at: new Date().toISOString(), ok: false, error: String(err.message).slice(0, 200) }; console.error("[outreach] smtp", err.message); return false; }
}

export async function migrateOutreach() {
  await q(`create table if not exists outreach (
    id serial primary key,
    email text not null unique,
    first text, salon text, city text, lang text not null default 'fr',
    status text not null default 'queued',
    token text not null unique,
    last_at timestamptz, opened_at timestamptz, clicked_at timestamptz,
    created_at timestamptz not null default now())`);
  await q(`create table if not exists outreach_cfg (id int primary key, cfg jsonb not null)`);
  await q(`create table if not exists gmail_auth (id int primary key, email text, token text not null)`);
  // an early version stored the settings as a JSON string that grew on every save: start clean
  await q(`delete from outreach_cfg where jsonb_typeof(cfg) <> 'object' or length(cfg::text) > 100000`);
}

const DEFAULT_TPL = {
  fr: { s1: "{Question rapide|Petite question} pour {salon}", b1: "Bonjour {prenom},\n\n{Je m'appelle Viktor, j'habite à Cogolin et je développe|Je suis Viktor, de Cogolin. Je développe} Réza : une assistante IA qui répond à vos clientes sur Instagram et WhatsApp, donne les prix et les créneaux libres et prend les rendez-vous{, même pendant vos prestations| pendant que vous travaillez}.\n\n{Est-ce que ça ferait gagner du temps à {salon} ?|Les messages des clientes vous prennent beaucoup de temps ?} {Si oui, je peux vous montrer en 2 minutes, et les 3 premières semaines sont offertes.|Si ça vous intéresse, je vous montre en 2 minutes : c'est gratuit pendant 3 semaines.}\n\nSi ce n'est pas pour vous, répondez simplement « non » et je ne vous écrirai plus.\n\nBelle journée,\nViktor",
    s2: "Re: {Question rapide|Petite question} pour {salon}", b2: "Bonjour {prenom},\n\n{Petite relance|Je me permets de revenir vers vous} : vous pouvez essayer Réza en 2 minutes, la démo marche sans inscription : {demo}\n\n{Bonne journée|Belle journée},\nViktor" },
  ru: { s1: "{Короткий вопрос|Вопрос} для {salon}", b1: "Здравствуйте{, имя}!\n\n{Меня зовут Виктор, я делаю|Я Виктор, разработчик} Réza — ИИ-администратора, который отвечает вашим клиентам в Telegram{, а скоро и в Instagram и WhatsApp|, а совсем скоро — в Instagram и WhatsApp}: называет цены и свободное время и записывает{, даже пока вы работаете| прямо во время процедур}.\n\n{Сэкономит ли это время {salon}?|Много времени уходит на переписку с клиентами?} {Если интересно, покажу за 2 минуты, первые 3 недели бесплатно.|Могу показать за 2 минуты: 3 недели бесплатно, без карты.}\n\nЕсли неинтересно, просто ответьте «нет», и я больше не напишу.\n\n{Хорошего дня|Отличного дня},\nВиктор",
    s2: "Re: {Короткий вопрос|Вопрос} для {salon}", b2: "Здравствуйте{, имя}!\n\n{Коротко напомню|Возвращаюсь к своему письму}: Réza можно попробовать за 2 минуты, демо работает без регистрации: {demo}\n\n{Хорошего дня|Всего доброго},\nВиктор" },
  en: { s1: "{Quick question|A question} for {salon}", b1: "Hi {prenom},\n\nI'm Viktor and I build Réza: an AI assistant that answers your clients on Telegram (Instagram and WhatsApp very soon), gives prices and free slots and books appointments, even while you work.\n\nWould it save {salon} time? I can show you in 2 minutes, the first 3 weeks are free.\n\nIf it's not for you, just reply \"no\" and I won't write again.\n\nViktor",
    s2: "Re: {Quick question|A question} for {salon}", b2: "Hi {prenom},\n\nA quick follow-up: you can try Réza in 2 minutes, the demo works without signing up: {demo}\n\nViktor" },
};
const OLD_TPL = new Set(["Bonjour {prenom},\n\nJe m'appelle Viktor, je développe Réza : une assistante IA qui répond à vos clientes sur Instagram, WhatsApp et Telegram, donne les prix et les créneaux libres et prend les rendez-vous, même pendant vos prestations.\n\nEst-ce que ça ferait gagner du temps à {salon} ? Un mois gratuit, sans carte bancaire : {lien}\n\nSi ce n'est pas pour vous, répondez simplement « non » et je ne vous écrirai plus.\n\nBelle journée,\nViktor", "Bonjour {prenom},\n\nPetite relance : vous pouvez essayer Réza en 2 minutes, la démo marche sans inscription : {demo}\n\nViktor", "Bonjour {prenom},\n\n{Je m'appelle Viktor, j'habite à Cogolin et je développe|Je suis Viktor, de Cogolin. Je développe} Réza : une assistante IA qui répond à vos clientes sur Instagram et WhatsApp, donne les prix et les créneaux libres et prend les rendez-vous{, même pendant vos prestations| pendant que vous travaillez}.\n\n{Est-ce que ça ferait gagner du temps à {salon} ?|Les messages des clientes vous prennent beaucoup de temps ?} {Si oui, je peux vous montrer en 2 minutes, et le premier mois est offert.|Si ça vous intéresse, je vous montre en 2 minutes : le premier mois est gratuit.}\n\nSi ce n'est pas pour vous, répondez simplement « non » et je ne vous écrirai plus.\n\nBelle journée,\nViktor", "Bonjour {prenom},\n\n{Petite relance|Je me permets de revenir vers vous} : vous pouvez essayer Réza en 2 minutes, la démo marche sans inscription : {demo}\n\n{Bonne journée|Belle journée},\nViktor", "Hi {prenom},\n\nA quick follow-up: you can try Réza in 2 minutes, the demo works without signing up: {demo}\n\nViktor", "Hi {prenom},\n\nI'm Viktor and I build Réza: an AI assistant that answers your clients on Instagram, WhatsApp and Telegram, gives prices and free slots and books appointments, even while you work.\n\nWould it save {salon} time? One month free, no card: {lien}\n\nIf it's not for you, just reply \"no\" and I won't write again.\n\nViktor", "Question rapide pour {salon}", "Quick question for {salon}", "Re: Question rapide pour {salon}", "Re: Quick question for {salon}", "Re: {Question rapide|Petite question} pour {salon}", "Re: Короткий вопрос для {salon}", "{Question rapide|Petite question} pour {salon}", "Здравствуйте{, имя}!\n\nКоротко напомню: Réza можно попробовать за 2 минуты, демо работает без регистрации: {demo}\n\nВиктор", "Здравствуйте{, имя}!\n\nМеня зовут Виктор, я делаю Réza — ИИ-администратора, который отвечает вашим клиентам в Instagram, WhatsApp и Telegram, называет цены и свободное время и записывает, даже пока вы работаете.\n\nСэкономит ли это время {salon}? Месяц бесплатно, без карты: {lien}\n\nЕсли неинтересно, просто ответьте «нет», и я больше не напишу.\n\nХорошего дня,\nВиктор", "Короткий вопрос для {salon}"]); // earlier built-in texts: replaced by the current ones unless edited
const DEFAULT = { active: false, perDay: 30, followDays: 4, fromName: "Viktor de Réza", tpl: DEFAULT_TPL, day: "", sentToday: 0 };
export async function getCfg() {
  let r = (await q(`select cfg from outreach_cfg where id = 1`))[0]?.cfg || {};
  if (typeof r === "string") { try { r = JSON.parse(r); } catch { r = {}; } }
  if (!r || typeof r !== "object") r = {};
  const pick = Object.fromEntries(Object.keys(DEFAULT).filter((k) => k in r).map((k) => [k, r[k]])); // known keys only
  for (const lg of Object.keys(r.tpl || {})) if (r.tpl[lg] && typeof r.tpl[lg] === "object") for (const k of Object.keys(r.tpl[lg])) if (OLD_TPL.has(r.tpl[lg][k])) delete r.tpl[lg][k]; // untouched old default → new one
  const tpl = Object.fromEntries(Object.keys(DEFAULT_TPL).map((lg) => [lg, { ...DEFAULT_TPL[lg], ...((r.tpl && typeof r.tpl[lg] === "object") ? r.tpl[lg] : {}) }]));
  return { ...DEFAULT, ...pick, tpl };
}
const saveCfg = (cfg) => q(`insert into outreach_cfg (id, cfg) values (1, ($1::text)::jsonb) on conflict (id) do update set cfg = excluded.cfg`, [JSON.stringify(cfg)]);
export async function setCfg(b) {
  const cfg = await getCfg();
  if (typeof b.active === "boolean") cfg.active = b.active;
  if (b.perDay != null) cfg.perDay = Math.max(1, Math.min(100, Math.round(+b.perDay || 30)));
  if (b.followDays != null) cfg.followDays = Math.max(2, Math.min(14, Math.round(+b.followDays || 4)));
  if (typeof b.fromName === "string" && b.fromName.trim()) cfg.fromName = b.fromName.trim().slice(0, 60);
  if (b.tpl && typeof b.tpl === "object") for (const lg of Object.keys(DEFAULT_TPL)) if (b.tpl[lg]) {
    const t = b.tpl[lg]; cfg.tpl[lg] = Object.fromEntries(["s1", "b1", "s2", "b2"].map((k) => [k, String(t[k] ?? cfg.tpl[lg][k]).slice(0, k[0] === "s" ? 150 : 3000)]));
  }
  await saveCfg(cfg); return cfg;
}

const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[a-z]{2,}$/i;
// one contact per line: email; first name; salon; city; lang (comma, semicolon or tab)
export async function importContacts(text, defLang = "fr") {
  let added = 0, skipped = 0;
  for (const line of String(text || "").split(/\r?\n/).slice(0, 2000)) {
    const parts = line.split(/[;\t,]/).map((x) => x.trim());
    const email = parts.find((x) => EMAIL.test(x))?.toLowerCase();
    if (!email) { if (line.trim()) skipped++; continue; }
    const rest = parts.filter((x) => x.toLowerCase() !== email); // keep empty fields so "e-mail; ; salon" leaves the name blank
    const lang = ["fr", "ru", "en"].includes((rest[3] || "").toLowerCase()) ? rest[3].toLowerCase() : defLang;
    const user = (await q(`select 1 from users where email = $1`, [email])).length;
    const r = await q(`insert into outreach (email, first, salon, city, lang, status, token) values ($1,$2,$3,$4,$5,$6,$7) on conflict (email) do nothing returning id`,
      [email, (rest[0] || "").slice(0, 60), (rest[1] || "").slice(0, 100), (rest[2] || "").slice(0, 60), lang, user ? "joined" : "queued", crypto.randomBytes(16).toString("hex")]);
    if (r.length) added++; else skipped++;
  }
  return { added, skipped };
}

const fill = (s, c, links) => String(s)
  .replace(/ \{prenom\}/g, c.first ? " " + c.first : "").replace(/\{, имя\}/g, c.first ? ", " + c.first : "")
  .replace(/\{prenom\}/g, c.first || "").replace(/\{salon\}/g, c.salon || (c.lang === "ru" ? "вашего салона" : c.lang === "en" ? "your salon" : "votre salon"))
  .replace(/\{ville\}/g, c.city || "").replace(/\{lien\}/g, links.go).replace(/\{demo\}/g, links.demo);
const spin = (s, seed) => { let i = 0; return String(s).replace(/\{([^{}]*\|[^{}]*)\}/g, (_, o) => { const opts = o.split("|"); const h = crypto.createHash("md5").update(seed + ":" + i++).digest(); return opts[h[0] % opts.length]; }); };
const FOOT = { fr: "Ne plus recevoir ces e-mails", ru: "Отписаться от писем", en: "Unsubscribe" };
export function render(cfg, c, step, base) {
  const t = cfg.tpl[c.lang] || cfg.tpl.fr;
  const links = { go: `${base}/o/${c.token}`, demo: `${base}/o/${c.token}?to=demo` }, unsub = `${base}/u/${c.token}`;
  const who = [process.env.LEGAL_NAME, process.env.LEGAL_SIRET && "SIRET " + process.env.LEGAL_SIRET, process.env.LEGAL_ADDRESS].filter(Boolean).join(" · ");
  const seed = c.token || c.email || "";
  const subject = spin(fill(t["s" + step], c, links), seed);
  const text = `${spin(fill(t["b" + step], c, links), seed)}\n\n—\nRéza · monreza.fr${who ? " · " + who : ""}\n${FOOT[c.lang] || FOOT.fr} : ${unsub}`;
  const esc = (x) => x.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
  const html = `<div style="font:15px/1.55 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1a1a1a;max-width:560px">${esc(text).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>').replace(/\n/g, "<br>")}</div>`;
  return { subject, text, html, unsub };
}

// Weekdays 9:00–18:00 Paris time, a few e-mails per run, never more than perDay a day.
const parisNow = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", weekday: "short", hour: "2-digit", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, weekend: p.weekday === "Sat" || p.weekday === "Sun" };
};
let busy = false;
export async function outreachTick(base, { force = false } = {}) {
  if (busy || !(await gmailAccount() || smtpConfigured())) return 0;
  busy = true;
  try {
    const cfg = await getCfg(), now = parisNow();
    if (!cfg.active) return 0;
    if (!force && (now.weekend || now.hour < 9 || now.hour >= 18)) return 0;
    if (cfg.day !== now.day) { cfg.day = now.day; cfg.sentToday = 0; }
    const room = Math.min(force ? 50 : 4, cfg.perDay - cfg.sentToday);
    if (room <= 0) return 0;
    const due = await q(`(select *, 2 as step from outreach where status = 'sent1' and last_at < now() - make_interval(days => $1) order by last_at limit $2)
                         union all (select *, 1 as step from outreach where status = 'queued' order by id limit $2)`, [cfg.followDays, room]);
    let n = 0;
    for (const c of due.slice(0, room)) {
      const m = render(cfg, c, c.step, base);
      const ok = await sendOutreachMail(c.email, m, cfg.fromName);
      await q(`update outreach set status = $2, last_at = now() where id = $1`, [c.id, ok ? (c.step === 1 ? "sent1" : "sent2") : "error"]);
      if (ok) n++;
    }
    cfg.sentToday += n; await saveCfg(cfg);
    return n;
  } finally { busy = false; }
}

export async function outreachList() {
  const rows = await q(`select id, email, first, salon, city, lang, status, last_at, opened_at, clicked_at, created_at from outreach order by id desc limit 1000`);
  const by = (s) => rows.filter((r) => s.includes(r.status)).length;
  await gmailAccount();
  return { cfg: await getCfg(), mail: smtpConfigured(), sender: senderAddress(), api: !!gmail, google: googleConfigured(), last: lastSmtp, rows,
    stats: { total: rows.length, queued: by(["queued"]), sent: rows.filter((r) => r.last_at).length,
      opened: rows.filter((r) => r.opened_at).length, clicked: rows.filter((r) => r.clicked_at).length, replied: by(["replied"]), joined: by(["joined"]), unsub: by(["unsub"]), error: by(["error"]) } };
}
export const markContact = (id, status) => ["queued", "replied", "joined", "unsub", "stop"].includes(status) ? q(`update outreach set status = $2 where id = $1`, [+id, status]) : null;
export const deleteContact = (id) => q(`delete from outreach where id = $1`, [+id]);
export const trackOpen = (token) => q(`update outreach set opened_at = coalesce(opened_at, now()) where token = $1`, [token]);
export const trackClick = (token) => q(`update outreach set clicked_at = coalesce(clicked_at, now()), opened_at = coalesce(opened_at, now()) where token = $1 returning lang`, [token]);
export const unsubscribe = (token) => q(`update outreach set status = 'unsub' where token = $1 returning lang`, [token]);
export const markJoined = (email) => q(`update outreach set status = 'joined' where email = $1`, [String(email).toLowerCase()]);
