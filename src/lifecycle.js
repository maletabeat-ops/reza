// Emails that follow a master through her life with Réza: welcome, "trial ends soon", "payment failed".
// All in the master's working language (businesses.locale), all in the branded layout of mail.js.
import { q, updateDoc } from "./db.js";
import { sendMail, mailConfigured, emailLayout } from "./mail.js";
import { trialEnds, pricingFor } from "./logic.js";

const PUBLIC_URL = () => (process.env.PUBLIC_URL || "").replace(/\/+$/, "");
export const firstName = (n) => String(n || "").trim().split(/\s+/)[0].replace(/^./, (ch) => ch.toUpperCase()).slice(0, 40);
const LOCALES = { ru: "ru-RU", fr: "fr-FR", de: "de-DE", en: "en-GB" };
const dayOf = (ms, loc) => new Intl.DateTimeFormat(LOCALES[loc] || "en-GB", { day: "numeric", month: "long" }).format(new Date(ms));

const COPY = {
  ru: {
    hello: (n) => n ? `Здравствуйте, ${n}!` : "Здравствуйте!", sign: "Команда Réza", fb: "Кнопка не работает? Откройте ссылку:",
    why: "Вы получили это письмо, потому что у вас есть аккаунт Réza.",
    welcome: { subj: "Добро пожаловать в Réza", pre: "3 шага, чтобы Réza начала отвечать вашим клиентам.",
      lines: (d) => [`Рады, что вы с нами! Réza будет отвечать вашим клиентам за секунды, днём и ночью, и записывать их к вам. Первые ${d} дней бесплатно, карта не нужна.`,
        "Чтобы всё заработало, нужно 3 шага:", "1. Проверьте услуги и цены: именно их Réza называет клиентам.", "2. Подключите Telegram или Instagram, чтобы Réza видела сообщения клиентов.", "3. Напишите Réza как клиент в тестовом чате и посмотрите, как она отвечает."],
      btn: "Открыть Réza", after: ["Остались вопросы? Просто ответьте на это письмо или напишите в поддержку из приложения: отвечаем лично."] },
    trial: { subj: (n) => n <= 1 ? "Пробный период Réza заканчивается завтра" : `Пробный период Réza заканчивается через ${n} дн.`, pre: "Включите оплату, чтобы Réza продолжала отвечать клиентам.",
      lines: (n, date) => [`Ваш бесплатный период заканчивается ${date}. После этого Réza встанет на паузу и перестанет отвечать вашим клиентам.`,
        "Чтобы она работала без перерыва, включите оплату картой. Первое списание будет только после конца пробного периода, отменить можно в любой момент в один клик."],
      btn: "Включить оплату", after: ["Ваши клиенты, записи и настройки сохранятся в любом случае."] },
    failed: { subj: "Не удалось списать оплату за Réza", pre: "Обновите карту, чтобы Réza не встала на паузу.",
      lines: () => ["Мы не смогли списать оплату за подписку Réza. Так бывает, если у карты закончился срок, не хватило денег или банк отклонил платёж.",
        "Stripe попробует ещё раз в ближайшие дни. Чтобы Réza не встала на паузу, проверьте карту: откройте профиль и нажмите «Управлять подпиской»."],
      btn: "Обновить карту", after: ["Если вы уже всё исправили, ничего делать не нужно."] },
  },
  fr: {
    hello: (n) => n ? `Bonjour ${n},` : "Bonjour,", sign: "L'équipe Réza", fb: "Le bouton ne fonctionne pas ? Ouvrez ce lien :",
    why: "Vous recevez cet e-mail car vous avez un compte Réza.",
    welcome: { subj: "Bienvenue sur Réza", pre: "3 étapes pour que Réza réponde à vos clientes.",
      lines: (d) => [`Ravis de vous compter parmi nous ! Réza répond à vos clientes en quelques secondes, jour et nuit, et prend les rendez-vous pour vous. Les ${d} premiers jours sont offerts, sans carte bancaire.`,
        "Pour démarrer, 3 étapes suffisent :", "1. Vérifiez vos prestations et vos prix : ce sont eux que Réza donne aux clientes.", "2. Connectez Telegram ou Instagram pour que Réza voie les messages de vos clientes.", "3. Écrivez à Réza comme une cliente dans le chat de test et regardez comment elle répond."],
      btn: "Ouvrir Réza", after: ["Une question ? Répondez simplement à cet e-mail ou écrivez au support depuis l'application : nous répondons personnellement."] },
    trial: { subj: (n) => n <= 1 ? "Votre essai Réza se termine demain" : `Votre essai Réza se termine dans ${n} jours`, pre: "Activez le paiement pour que Réza continue de répondre à vos clientes.",
      lines: (n, date) => [`Votre période d'essai se termine le ${date}. Ensuite, Réza se met en pause et ne répond plus à vos clientes.`,
        "Pour qu'elle continue sans interruption, activez le paiement par carte. Le premier prélèvement n'a lieu qu'à la fin de l'essai, et vous pouvez résilier à tout moment en un clic."],
      btn: "Activer le paiement", after: ["Vos clientes, vos rendez-vous et vos réglages sont conservés dans tous les cas."] },
    failed: { subj: "Le paiement de votre abonnement Réza a échoué", pre: "Mettez à jour votre carte pour que Réza ne se mette pas en pause.",
      lines: () => ["Nous n'avons pas pu prélever votre abonnement Réza. Cela arrive quand la carte a expiré, que le solde est insuffisant ou que la banque a refusé le paiement.",
        "Stripe réessaiera dans les prochains jours. Pour éviter que Réza ne se mette en pause, vérifiez votre carte : ouvrez votre profil et touchez « Gérer l'abonnement »."],
      btn: "Mettre à jour ma carte", after: ["Si c'est déjà réglé, vous n'avez rien à faire."] },
  },
  de: {
    hello: (n) => n ? `Hallo ${n},` : "Hallo,", sign: "Ihr Réza-Team", fb: "Die Schaltfläche funktioniert nicht? Öffnen Sie diesen Link:",
    why: "Sie erhalten diese E-Mail, weil Sie ein Réza-Konto haben.",
    welcome: { subj: "Willkommen bei Réza", pre: "3 Schritte, damit Réza Ihren Kundinnen antwortet.",
      lines: (d) => [`Schön, dass Sie dabei sind! Réza antwortet Ihren Kundinnen in Sekunden, Tag und Nacht, und bucht Termine für Sie. Die ersten ${d} Tage sind kostenlos, ohne Karte.`,
        "Zum Start reichen 3 Schritte:", "1. Prüfen Sie Leistungen und Preise: Genau diese nennt Réza Ihren Kundinnen.", "2. Verbinden Sie Telegram oder Instagram, damit Réza die Nachrichten Ihrer Kundinnen sieht.", "3. Schreiben Sie Réza im Testchat wie eine Kundin und sehen Sie, wie sie antwortet."],
      btn: "Réza öffnen", after: ["Fragen? Antworten Sie einfach auf diese E-Mail oder schreiben Sie dem Support in der App: Wir antworten persönlich."] },
    trial: { subj: (n) => n <= 1 ? "Ihr Réza-Test endet morgen" : `Ihr Réza-Test endet in ${n} Tagen`, pre: "Aktivieren Sie die Zahlung, damit Réza weiter antwortet.",
      lines: (n, date) => [`Ihr kostenloser Zeitraum endet am ${date}. Danach pausiert Réza und antwortet Ihren Kundinnen nicht mehr.`,
        "Damit sie ohne Unterbrechung weiterarbeitet, aktivieren Sie die Kartenzahlung. Die erste Abbuchung erfolgt erst nach dem Testzeitraum, kündbar jederzeit mit einem Klick."],
      btn: "Zahlung aktivieren", after: ["Ihre Kundinnen, Termine und Einstellungen bleiben in jedem Fall erhalten."] },
    failed: { subj: "Die Zahlung für Réza ist fehlgeschlagen", pre: "Aktualisieren Sie Ihre Karte, damit Réza nicht pausiert.",
      lines: () => ["Wir konnten Ihr Réza-Abo nicht abbuchen. Das passiert, wenn die Karte abgelaufen ist, das Guthaben nicht reicht oder die Bank die Zahlung abgelehnt hat.",
        "Stripe versucht es in den nächsten Tagen erneut. Damit Réza nicht pausiert, prüfen Sie Ihre Karte: Öffnen Sie Ihr Profil und tippen Sie auf „Abo verwalten“."],
      btn: "Karte aktualisieren", after: ["Wenn Sie es schon behoben haben, ist nichts weiter zu tun."] },
  },
  en: {
    hello: (n) => n ? `Hi ${n},` : "Hi,", sign: "The Réza team", fb: "Button not working? Open this link:",
    why: "You're receiving this email because you have a Réza account.",
    welcome: { subj: "Welcome to Réza", pre: "3 steps so Réza starts answering your clients.",
      lines: (d) => [`Glad to have you! Réza answers your clients within seconds, day and night, and books them in for you. The first ${d} days are free, no card needed.`,
        "Getting started takes 3 steps:", "1. Check your services and prices: these are what Réza tells your clients.", "2. Connect Telegram or Instagram so Réza can see your clients' messages.", "3. Write to Réza as a client in the test chat and see how she replies."],
      btn: "Open Réza", after: ["Any questions? Just reply to this email or message support from the app: we answer personally."] },
    trial: { subj: (n) => n <= 1 ? "Your Réza trial ends tomorrow" : `Your Réza trial ends in ${n} days`, pre: "Turn on payment so Réza keeps answering your clients.",
      lines: (n, date) => [`Your free trial ends on ${date}. After that, Réza pauses and stops answering your clients.`,
        "To keep her working without a break, turn on card payment. The first charge only happens after the trial, and you can cancel any time in one click."],
      btn: "Turn on payment", after: ["Your clients, appointments and settings are kept either way."] },
    failed: { subj: "Your Réza payment didn't go through", pre: "Update your card so Réza doesn't pause.",
      lines: () => ["We couldn't charge your Réza subscription. This happens when a card has expired, the balance is too low or the bank declined the payment.",
        "Stripe will try again over the next few days. To keep Réza from pausing, check your card: open your profile and tap “Manage subscription”."],
      btn: "Update my card", after: ["If you've already fixed it, there's nothing to do."] },
  },
};
const copyFor = (loc) => COPY[loc] || COPY.en;

// Build one of the three emails: { subject, text, html }.
export function lifecycleMail(kind, loc, name, opts = {}) {
  const k = copyFor(loc), m = k[kind], hello = k.hello(firstName(name));
  const url = PUBLIC_URL() + (kind === "welcome" ? "/" : "/#profile");
  const lines = kind === "welcome" ? m.lines(opts.trialDays || 21) : kind === "trial" ? m.lines(opts.daysLeft, opts.date) : m.lines();
  const subject = kind === "trial" ? m.subj(opts.daysLeft) : m.subj;
  const legal = [process.env.LEGAL_NAME, process.env.LEGAL_ADDRESS].filter(Boolean).join(" · ");
  const html = emailLayout({ lang: COPY[loc] ? loc : "en", preheader: m.pre, hello, lines, button: { label: m.btn, url }, after: [...m.after, k.sign], fallback: k.fb, footer: [k.why, legal, "monreza.fr"] });
  const text = [hello, "", ...lines, "", `${m.btn}: ${url}`, "", ...m.after, "", k.sign].join("\n");
  return { subject, text, html };
}

async function ownerOf(bizId) {
  return (await q(`select u.email, u.name, b.locale from businesses b join users u on u.id = b.user_id where b.id = $1`, [bizId]))[0] || null;
}
// Send one lifecycle email to the owner of a business. Never throws.
export async function sendLifecycle(kind, bizId, opts = {}) {
  try {
    if (!mailConfigured() || !PUBLIC_URL()) return false;
    const o = await ownerOf(bizId);
    if (!o) return false;
    const m = lifecycleMail(kind, o.locale, o.name, opts);
    return await sendMail(o.email, m.subject, m.text, m.html);
  } catch (err) { console.error("[mail] lifecycle", kind, err.message); return false; }
}

// "Your trial ends in 3 days": once per business, only to those without a subscription and in a payable region,
// sent during the day in the master's time zone.
export async function trialMailsOnce(now = Date.now()) {
  if (!mailConfigured() || !PUBLIC_URL()) return 0;
  const rows = await q(`select id, locale, doc from businesses`);
  let sent = 0;
  for (const r of rows) {
    const d = r.doc || {};
    if (d.mails?.trial3 || ["active", "trialing", "past_due"].includes(d.billing?.status)) continue;
    if (!pricingFor(d).payable) continue;
    const left = trialEnds(d) - now;
    if (left <= 0 || left > 3 * 864e5) continue;
    let hour = 12;
    try { hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: d.biz?.tz || "Europe/Paris" }).format(new Date(now))); } catch {}
    if (hour < 9 || hour >= 20) continue;
    let claimed = false;
    await updateDoc(r.id, (doc) => { if (!doc.mails?.trial3) { doc.mails = { ...(doc.mails || {}), trial3: now }; claimed = true; } });
    if (!claimed) continue;
    const daysLeft = Math.max(1, Math.ceil(left / 864e5));
    if (await sendLifecycle("trial", r.id, { daysLeft, date: dayOf(trialEnds(d), r.locale) })) sent++;
  }
  return sent;
}
