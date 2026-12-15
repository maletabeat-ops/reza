// The first weeks with Réza: a few short messages that lead a new master to the first real booking,
// based on what is actually done in the account (nothing is sent for a step that is already done),
// and afterwards a short weekly report. Telegram (+ app push) when the master linked notifications, else e-mail.
// At most one message a day, between 10:00 and 19:00 in the master's time zone. Zeros are never shown as a result.
import { q, updateDoc } from "./db.js";
import { sendMail, mailConfigured, emailLayout } from "./mail.js";
import { trialEnds, pricingFor, localNow, TZ_DEFAULT } from "./logic.js";
import { notifyOwner } from "./telegram.js";

const PUBLIC_URL = () => (process.env.PUBLIC_URL || "").replace(/\/+$/, "");
const DAY = 864e5;

// What Réza did between two moments: answers (and how many outside working hours), chats, bookings she made.
export function weekStats(doc, since, until = Date.now()) {
  const tz = doc.biz?.tz || TZ_DEFAULT, hours = doc.biz?.hours || {}, chats = new Set();
  let answered = 0, off = 0;
  for (const c of doc.convos || []) for (const m of c.msgs || []) {
    if (m.from !== "bot" || !(m.ts >= since && m.ts < until)) continue;
    answered++; chats.add(c.id);
    const l = localNow(tz, m.ts), h = hours[l.dow];
    if (!h || l.hm < h[0] || l.hm >= h[1]) off++;
  }
  const bk = (doc.items || []).filter((i) => i.kind === "booking" && !i.example && i.source !== "manual" && i.status !== "cancelled" && i.createdAt >= since && i.createdAt < until);
  return { answered, chats: chats.size, off, bookings: bk.length, sum: bk.reduce((n, i) => n + (+i.price || 0), 0), saved: answered * 2 };
}

// Setup steps still missing, checked on the server's copy of the account
export function missingSteps(doc) {
  const out = [];
  if (!(doc.ob?.svc || (doc.biz?.services || []).some((s) => +s.price > 0))) out.push("svc");
  if (!(doc.tgBiz?.enabled || (doc.convos || []).length)) out.push("ch");
  if (!doc.ob?.test) out.push("test");
  return out;
}

// Which message is due now (or null). Pure, so it can be tested.
export function coachDue(doc, now, { payable = true, paying = false } = {}) {
  const start = doc.trialStart || now, days = (now - start) / DAY, sent = doc.coach || {}, left = trialEnds(doc) - now;
  const due = (key) => !sent[key];
  if (days >= 1 && days < 3 && due("setup") && missingSteps(doc).length) return "setup";
  if (days >= 3 && days < 5 && due("first")) return "first";
  if (days >= 7 && days < 9 && due("week1")) return "week1";
  if (payable && !paying && left > 4 * DAY && left <= 7 * DAY && due("left7")) return "left7"; // the e-mail "3 days left" follows later
  if (payable && !paying && left <= 0 && left > -2 * DAY && due("ended")) return "ended";
  return null;
}

const nf = (n) => Math.round(n).toLocaleString("fr-FR");
const C = {
  ru: {
    svc: "• проверить услуги и цены — их Réza называет клиентам", ch: "• подключить Telegram, чтобы Réza видела сообщения клиентов", test: "• написать Réza как клиент в тестовом чате",
    setup: (list, url) => `👋 Réza почти готова. Осталось:\n${list}\nЭто займёт 5 минут: ${url}`,
    first0: (link) => `💡 Клиенты ещё не писали Réza. Поделитесь ссылкой на запись — в описании Instagram, в Telegram, в сообщении постоянным клиентам:\n${link}\nRéza ответит сама, днём и ночью.`,
    first: (n, url) => `🎉 Réza уже ответила клиентам: ${n}. Посмотрите в разделе «Сообщения», как она общается: ${url}`,
    stats: (s, cur) => [s.answered && `• ответов клиентам: ${s.answered}${s.off ? ` (в нерабочее время: ${s.off})` : ""}`, s.bookings && `• записей через Réza: ${s.bookings}${s.sum ? ` на ${nf(s.sum)} ${cur}` : ""}`, s.saved >= 10 && `• сэкономлено примерно ${s.saved} мин`].filter(Boolean),
    week1: (lines, url) => `📊 Ваша первая неделя с Réza:\n${lines}\nПодробнее: ${url}`,
    week10: (link) => `Прошла неделя, а клиентов через Réza пока не было. Чаще всего не хватает ссылки для клиентов:\n${link}\nНужна помощь с настройкой? Напишите нам в поддержку прямо в приложении — поможем лично.`,
    left7: (n, date, s, url) => `⏳ До конца бесплатного периода ${n} дн. (${date}).${s.answered ? ` За это время Réza ответила клиентам ${s.answered} раз${s.bookings ? ` и записала ${s.bookings}` : ""}.` : ""} Чтобы она работала без перерыва, включите оплату в Профиле: ${url}/#profile\nКлиенты, записи и настройки сохраняются в любом случае.`,
    ended: (url) => `Бесплатный период закончился. Через 3 дня Réza встанет на паузу и перестанет отвечать клиентам. Клиенты, записи и настройки сохранятся. Включите оплату в Профиле, и она продолжит без перерыва: ${url}/#profile`,
    weekly: (from, to, lines, url) => `📊 Неделя с Réza (${from} – ${to}):\n${lines}\n${url}`,
    subj: { setup: "Réza почти готова", first: "Как дела у вашей Réza", week1: "Ваша первая неделя с Réza", left7: "До конца бесплатного периода 7 дней", ended: "Бесплатный период Réza закончился" },
    hello: "Здравствуйте!", btn: "Открыть Réza", sign: "Команда Réza", why: "Вы получили это письмо, потому что у вас есть аккаунт Réza.",
  },
  fr: {
    svc: "• vérifier vos prestations et prix — Réza les donne aux clientes", ch: "• connecter Telegram pour que Réza voie les messages des clientes", test: "• écrire à Réza comme une cliente dans le chat de test",
    setup: (list, url) => `👋 Réza est presque prête. Il reste :\n${list}\nCela prend 5 minutes : ${url}`,
    first0: (link) => `💡 Aucune cliente n'a encore écrit à Réza. Partagez votre lien de réservation — bio Instagram, Telegram, message à vos habituées :\n${link}\nRéza répond seule, jour et nuit.`,
    first: (n, url) => `🎉 Réza a déjà répondu à ${n} cliente(s). Regardez comment elle échange dans « Messages » : ${url}`,
    stats: (s, cur) => [s.answered && `• réponses aux clientes : ${s.answered}${s.off ? ` (hors horaires : ${s.off})` : ""}`, s.bookings && `• rendez-vous pris par Réza : ${s.bookings}${s.sum ? ` pour ${nf(s.sum)} ${cur}` : ""}`, s.saved >= 10 && `• environ ${s.saved} min gagnées`].filter(Boolean),
    week1: (lines, url) => `📊 Votre première semaine avec Réza :\n${lines}\nDétails : ${url}`,
    week10: (link) => `Une semaine est passée, sans cliente via Réza pour l'instant. Le plus souvent, il manque le lien pour les clientes :\n${link}\nBesoin d'aide ? Écrivez au support depuis l'application : nous vous aidons personnellement.`,
    left7: (n, date, s, url) => `⏳ Votre essai se termine dans ${n} jours (${date}).${s.answered ? ` Pendant ce temps, Réza a répondu ${s.answered} fois${s.bookings ? ` et pris ${s.bookings} rendez-vous` : ""}.` : ""} Pour qu'elle continue sans interruption, activez le paiement dans votre profil : ${url}/#profile\nVos clientes, rendez-vous et réglages sont conservés dans tous les cas.`,
    ended: (url) => `Votre essai est terminé. Dans 3 jours, Réza se mettra en pause et ne répondra plus aux clientes. Vos données sont conservées. Activez le paiement dans votre profil pour continuer sans interruption : ${url}/#profile`,
    weekly: (from, to, lines, url) => `📊 Votre semaine avec Réza (${from} – ${to}) :\n${lines}\n${url}`,
    subj: { setup: "Réza est presque prête", first: "Des nouvelles de votre Réza", week1: "Votre première semaine avec Réza", left7: "Votre essai se termine dans 7 jours", ended: "Votre essai Réza est terminé" },
    hello: "Bonjour,", btn: "Ouvrir Réza", sign: "L'équipe Réza", why: "Vous recevez cet e-mail car vous avez un compte Réza.",
  },
  de: {
    svc: "• Leistungen und Preise prüfen — Réza nennt sie den Kundinnen", ch: "• Telegram verbinden, damit Réza die Nachrichten sieht", test: "• Réza im Testchat wie eine Kundin schreiben",
    setup: (list, url) => `👋 Réza ist fast bereit. Es fehlt noch:\n${list}\nDas dauert 5 Minuten: ${url}`,
    first0: (link) => `💡 Noch hat keine Kundin Réza geschrieben. Teilen Sie Ihren Buchungslink — Instagram-Bio, Telegram, Nachricht an Stammkundinnen:\n${link}\nRéza antwortet selbst, Tag und Nacht.`,
    first: (n, url) => `🎉 Réza hat schon ${n} Kundin(nen) geantwortet. Sehen Sie unter „Nachrichten“, wie sie schreibt: ${url}`,
    stats: (s, cur) => [s.answered && `• Antworten an Kundinnen: ${s.answered}${s.off ? ` (außerhalb der Öffnungszeiten: ${s.off})` : ""}`, s.bookings && `• Termine durch Réza: ${s.bookings}${s.sum ? ` für ${nf(s.sum)} ${cur}` : ""}`, s.saved >= 10 && `• etwa ${s.saved} Min. gespart`].filter(Boolean),
    week1: (lines, url) => `📊 Ihre erste Woche mit Réza:\n${lines}\nDetails: ${url}`,
    week10: (link) => `Eine Woche ist vorbei, aber noch keine Kundin kam über Réza. Meist fehlt der Link für Kundinnen:\n${link}\nHilfe beim Einrichten? Schreiben Sie dem Support in der App — wir helfen persönlich.`,
    left7: (n, date, s, url) => `⏳ Ihr Testzeitraum endet in ${n} Tagen (${date}).${s.answered ? ` Bisher hat Réza ${s.answered} Mal geantwortet${s.bookings ? ` und ${s.bookings} Termine gebucht` : ""}.` : ""} Damit sie ohne Pause weiterarbeitet, aktivieren Sie die Zahlung im Profil: ${url}/#profile\nKundinnen, Termine und Einstellungen bleiben in jedem Fall erhalten.`,
    ended: (url) => `Ihr Testzeitraum ist vorbei. In 3 Tagen pausiert Réza und antwortet nicht mehr. Ihre Daten bleiben erhalten. Aktivieren Sie die Zahlung im Profil, dann geht es ohne Pause weiter: ${url}/#profile`,
    weekly: (from, to, lines, url) => `📊 Ihre Woche mit Réza (${from} – ${to}):\n${lines}\n${url}`,
    subj: { setup: "Réza ist fast bereit", first: "Neues von Ihrer Réza", week1: "Ihre erste Woche mit Réza", left7: "Ihr Test endet in 7 Tagen", ended: "Ihr Réza-Test ist vorbei" },
    hello: "Hallo,", btn: "Réza öffnen", sign: "Ihr Réza-Team", why: "Sie erhalten diese E-Mail, weil Sie ein Réza-Konto haben.",
  },
  en: {
    svc: "• check your services and prices — Réza quotes them to clients", ch: "• connect Telegram so Réza sees your clients' messages", test: "• write to Réza as a client in the test chat",
    setup: (list, url) => `👋 Réza is almost ready. Still to do:\n${list}\nIt takes 5 minutes: ${url}`,
    first0: (link) => `💡 No client has written to Réza yet. Share your booking link — Instagram bio, Telegram, a message to regulars:\n${link}\nRéza answers by herself, day and night.`,
    first: (n, url) => `🎉 Réza has already answered ${n} client(s). See how she talks in “Messages”: ${url}`,
    stats: (s, cur) => [s.answered && `• answers to clients: ${s.answered}${s.off ? ` (outside working hours: ${s.off})` : ""}`, s.bookings && `• bookings by Réza: ${s.bookings}${s.sum ? ` worth ${nf(s.sum)} ${cur}` : ""}`, s.saved >= 10 && `• about ${s.saved} min saved`].filter(Boolean),
    week1: (lines, url) => `📊 Your first week with Réza:\n${lines}\nDetails: ${url}`,
    week10: (link) => `A week has passed, but no client came through Réza yet. Most often the client link is missing:\n${link}\nNeed help setting up? Message support in the app — we help personally.`,
    left7: (n, date, s, url) => `⏳ Your free trial ends in ${n} days (${date}).${s.answered ? ` So far Réza answered ${s.answered} times${s.bookings ? ` and made ${s.bookings} bookings` : ""}.` : ""} To keep her working without a break, turn on payment in your profile: ${url}/#profile\nYour clients, bookings and settings are kept either way.`,
    ended: (url) => `Your free trial is over. In 3 days Réza pauses and stops answering clients. Your data is kept. Turn on payment in your profile to continue without a break: ${url}/#profile`,
    weekly: (from, to, lines, url) => `📊 Your week with Réza (${from} – ${to}):\n${lines}\n${url}`,
    subj: { setup: "Réza is almost ready", first: "News from your Réza", week1: "Your first week with Réza", left7: "Your trial ends in 7 days", ended: "Your Réza trial is over" },
    hello: "Hi,", btn: "Open Réza", sign: "The Réza team", why: "You're receiving this email because you have a Réza account.",
  },
};
const LOC = { ru: "ru-RU", fr: "fr-FR", de: "de-DE", en: "en-GB" };
const dayOf = (ms, loc) => new Intl.DateTimeFormat(LOC[loc] || "en-GB", { day: "numeric", month: "long" }).format(new Date(ms));

// The text of one message
export function coachText(step, loc, doc, { now = Date.now(), url = PUBLIC_URL() || "https://www.monreza.fr", link = url } = {}) {
  const k = C[loc] || C.en, cur = doc.biz?.cur || "€";
  if (step === "setup") return k.setup(missingSteps(doc).map((x) => k[x]).join("\n"), url);
  if (step === "first") { const s = weekStats(doc, doc.trialStart || 0, now); return s.chats ? k.first(s.chats, url) : k.first0(link); }
  if (step === "week1") { const l = k.stats(weekStats(doc, doc.trialStart || 0, now), cur); return l.length ? k.week1(l.join("\n"), url) : k.week10(link); }
  if (step === "left7") { const left = trialEnds(doc) - now; return k.left7(Math.ceil(left / DAY), dayOf(trialEnds(doc), loc), weekStats(doc, doc.trialStart || 0, now), url); }
  if (step === "ended") return k.ended(url);
  if (step === "weekly") { const l = k.stats(weekStats(doc, now - 7 * DAY, now), cur); return l.length ? k.weekly(dayOf(now - 7 * DAY, loc), dayOf(now - DAY, loc), l.join("\n"), url) : null; }
  return null;
}

async function deliver(row, step, text) {
  if (row.tg_owner_chat) { await notifyOwner(row, [text], step === "weekly" ? "weekly" : ""); return true; }
  if (step === "weekly" || !mailConfigured()) return false; // the weekly report goes only to Telegram / the app
  const o = (await q(`select u.email from users u join businesses b on b.user_id = u.id where b.id = $1`, [row.id]))[0];
  if (!o?.email) return false;
  const k = C[row.locale] || C.en, lines = text.split("\n").filter(Boolean), url = PUBLIC_URL() || "https://www.monreza.fr";
  const html = emailLayout({ lang: C[row.locale] ? row.locale : "en", preheader: lines[0], hello: k.hello, lines, button: { label: k.btn, url }, after: [k.sign], footer: [k.why, "monreza.fr"] });
  return sendMail(o.email, k.subj[step], [k.hello, "", ...lines, "", k.sign].join("\n"), html);
}

export async function coachOnce(now = Date.now()) {
  const rows = await q(`select id, locale, slug, tg_owner_chat, doc from businesses where sphere = 'beauty'`);
  let sent = 0;
  for (const r of rows) {
    const d = r.doc || {}, l = localNow(d.biz?.tz || TZ_DEFAULT, now);
    if (l.min < 10 * 60 || l.min >= 19 * 60 || d.coachDay === l.date) continue; // daytime only, one message a day
    const paying = ["active", "trialing", "past_due"].includes(d.billing?.status) || (d.paidUntil || 0) > now;
    let step = coachDue(d, now, { payable: pricingFor(d).payable, paying });
    // weekly report: Mondays, after the first week, only when there is something to show
    if (!step && l.dow === 1 && now - (d.trialStart || now) > 8 * DAY && d.weekFor !== l.date && d.biz?.notify?.weekly !== false && r.tg_owner_chat) step = "weekly";
    if (!step) continue;
    const base = PUBLIC_URL() || "https://www.monreza.fr", link = r.slug ? `${base}/m/${r.slug}` : base;
    const text = coachText(step, r.locale, d, { now, link });
    let claimed = false;
    await updateDoc(r.id, (doc) => {
      if (doc.coachDay === l.date || (step !== "weekly" && doc.coach?.[step]) || (step === "weekly" && doc.weekFor === l.date)) return;
      if (step === "weekly") doc.weekFor = l.date; else doc.coach = { ...(doc.coach || {}), [step]: now };
      if (text) doc.coachDay = l.date;
      claimed = true;
    });
    if (!claimed || !text) continue;
    try { if (await deliver({ ...r, doc: d }, step, text)) sent++; } catch (e) { console.error("[coach]", step, e.message); }
  }
  return sent;
}
