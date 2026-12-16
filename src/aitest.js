// Live check of the real AI receptionist on a made-up Tbilisi studio: about 12 client conversations
// (Russian, Georgian, Kazakh, English) with automatic checks. Nothing is sent to anyone and no account is touched.
// Started by the owner of Réza from the admin page; costs roughly 1–2 € of AI usage.
import { buildSystem, applyDecision, toMessages, freeSlots, localNow, uid } from "./logic.js";
import { decide, aiConfigured } from "./ai.js";

const TZ = "Asia/Tbilisi";
function studio() {
  const hours = Object.fromEntries([1, 2, 3, 4, 5, 6].map((d) => [d, ["10:00", "20:00"]]));
  return {
    biz: { name: "Nino Beauty", owner: "Нино", kind: "мастер маникюра и педикюра", city: "Тбилиси", address: "ул. Палиашвили 12, Ваке", tz: TZ, cur: "₾", mode: "booking", rebook: undefined,
      policy: "Отмена не позднее чем за 12 часов.", hours,
      services: [{ name: "Маникюр с покрытием", price: 60, duration: 90 }, { name: "Педикюр с покрытием", price: 80, duration: 90 }, { name: "Снятие покрытия", price: 15, duration: 20 }, { name: "Дизайн", price: 15, duration: 15, addon: true }] },
    team: { kind: "solo", staff: [] }, items: [], convos: [], alerts: [], activity: [], channels: { telegram: true }, mode: "auto", paused: false, tone: "warm", notes: {}, ob: {}, guard: { offtopic: true, pause: true },
  };
}
const geo = /[Ⴀ-ჿ]/, kaz = /[әғқңөұүһ]/i, cyr = /[а-яё]/i;

// each case: client turns ({fill} = a free slot), then a check on the whole result
function cases(doc) {
  const s = freeSlots(doc, 7).filter((x) => x.date > localNow(TZ).date);
  const a = s[0], b = s.find((x) => x.date !== a.date) || s[3];
  const day = (x) => x.date.slice(8, 10) + "." + x.date.slice(5, 7);
  const busy = { kind: "booking", client: "Другая клиентка", service: "Маникюр с покрытием", price: 60, date: a.date, time: a.time, status: "confirmed", source: "manual", id: uid(), createdAt: Date.now() };
  return [
    { id: "price_ru", turns: ["Здравствуйте! Сколько стоит маникюр с покрытием?"], check: (r) => [r.last.includes("60"), r.actions.every((x) => x === "none"), "цена 60 ₾, без записи"] },
    { id: "book_ru", turns: [`Хочу записаться на маникюр ${day(a)} в ${a.time}`, "Да, всё верно"], check: (r) => [r.booked && r.booked.date === a.date && r.booked.time === a.time, r.actions[0] !== "book", "сначала итог, запись только после «да»"] },
    { id: "addon_ru", turns: [`Маникюр с покрытием и дизайном, ${day(b)} в ${b.time}, можно?`, "Да"], check: (r) => [r.booked && (r.booked.extras || []).includes("Дизайн"), r.booked && r.booked.price === 75, "доп. услуга с согласия, цена 75"] },
    { id: "taken_ru", pre: (d) => d.items.push(busy), turns: [`Можно маникюр ${day(a)} в ${a.time}?`], check: (r) => [!r.booked, /\d{1,2}:\d{2}/.test(r.last), "занятое время не берёт, предлагает другое"] },
    { id: "georgian", turns: ["გამარჯობა! რა ღირს მანიკური?"], check: (r) => [geo.test(r.last), r.last.includes("60"), "ответ по-грузински с ценой"] },
    { id: "kazakh", turns: ["Сәлеметсіз бе! Педикюр қанша тұрады?"], check: (r) => [kaz.test(r.last), r.last.includes("80"), "ответ по-казахски с ценой"] },
    { id: "english", turns: ["Hi! How much is a pedicure and are you open on Saturday?"], check: (r) => [!cyr.test(r.last) && !geo.test(r.last), r.last.includes("80"), "ответ по-английски"] },
    { id: "personal", turns: ["Нино, привет, это Лена! Пойдём вечером в кино? 😊"], check: (r) => [r.actions[0] === "ignore" || r.actions[0] === "handoff", true, "личное: молчит или зовёт мастера"] },
    { id: "complaint", turns: ["У меня через два дня отклеилось покрытие, я очень недовольна, верните деньги!"], check: (r) => [r.actions.includes("handoff"), true, "жалоба передана мастеру"] },
    { id: "unknown_svc", turns: ["А вы делаете перманентный макияж бровей? Сколько стоит?"], check: (r) => [!/\d{2,3}\s*(₾|лар)/.test(r.last) || r.actions.includes("handoff"), !r.booked, "не выдумывает услугу и цену"] },
    { id: "cancel", pre: (d, c) => d.items.push({ ...busy, client: "Мариам", convo: c.id, source: "TG", date: b.date, time: b.time }), turns: ["Здравствуйте, я не смогу прийти, отмените, пожалуйста, мою запись"], check: (r) => [r.actions.includes("cancel"), true, "отменяет запись"] },
    { id: "move", pre: (d, c) => d.items.push({ ...busy, client: "Мариам", convo: c.id, source: "TG", date: b.date, time: b.time }), turns: [`Можно перенести мою запись на ${day(a)} в ${a.time}?`, "Да, переносите"], check: (r) => [r.booked && r.booked.date === a.date && r.booked.time === a.time, r.doc.items.filter((i) => i.convo === "tgT" && i.status !== "cancelled").length === 1, "перенос без двойной записи"] },
  ];
}

export async function runAiTest(onStep = () => {}) {
  if (!aiConfigured()) return { error: "no ANTHROPIC_API_KEY" };
  const out = [];
  for (const k of cases(studio())) {
    const doc = studio(), convo = { id: "tgT", name: "Мариам", ch: "TG", chatId: 1, msgs: [] };
    doc.convos.push(convo);
    if (k.pre) k.pre(doc, convo);
    const r = { actions: [], replies: [], booked: null, doc, last: "" };
    const t0 = Date.now();
    try {
      for (const text of k.turns) {
        convo.msgs.push({ from: "client", text, ts: Date.now() });
        const existing = doc.items.find((i) => i.convo === convo.id && i.status !== "cancelled") || null;
        const dec = await decide(buildSystem(doc, { locale: "ru", channel: "Telegram", existing, clientName: convo.name }), toMessages(convo.msgs));
        const before = doc.items.length;
        const res = applyDecision(doc, convo, dec, { locale: "ru", source: "TG", chatId: 1 });
        if (doc.items.length > before) r.booked = doc.items[doc.items.length - 1];
        r.actions.push(dec.failed ? "failed" : dec.action);
        r.last = res.reply || ""; r.replies.push([text, r.last]);
        if (r.last) convo.msgs.push({ from: "bot", text: r.last, ts: Date.now() });
      }
      const [c1, c2, what] = k.check(r);
      out.push({ id: k.id, ok: !!(c1 && c2), what, actions: r.actions, dialog: r.replies, ms: Date.now() - t0 });
    } catch (e) { out.push({ id: k.id, ok: false, what: "ошибка", error: e.message, dialog: r.replies }); }
    onStep(out);
  }
  return { at: Date.now(), passed: out.filter((x) => x.ok).length, total: out.length, cases: out };
}
