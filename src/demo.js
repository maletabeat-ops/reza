// Public demo: a fictional salon answers visitors of the landing page. Nothing is stored;
// the conversation lives in the visitor's browser and is sent back with every message.
import { buildSystem, applyDecision, toMessages, freeSlots, TZ_DEFAULT } from "./logic.js";
import { decide, aiConfigured } from "./ai.js";
import { tx, fmtDay } from "./i18n.js";
import { countryOf } from "./geo.js";

// The visitor's region (browser time zone) sets the city, currency and prices, so a master in Tbilisi sees lari, not tenge.
// Prices follow the 5 services of each salon, in the same order.
const REGION = {
  GE: { city: { ru: "Тбилиси", fr: "Tbilissi", de: "Tiflis", en: "Tbilisi" }, address: { ru: "Тбилиси, Ваке", fr: "Tbilissi, Vake", de: "Tiflis, Wake", en: "Tbilisi, Vake" }, cur: "₾", tz: "Asia/Tbilisi", prices: [60, 90, 70, 90, 60], k: 1.5, step: 5 },
  KZ: { city: { ru: "Алматы", fr: "Almaty", de: "Almaty", en: "Almaty" }, address: { ru: "Алматы, мкр. Самал-2", fr: "Almaty, Samal-2", de: "Almaty, Samal-2", en: "Almaty, Samal-2" }, cur: "₸", tz: "Asia/Almaty", prices: [6000, 8500, 7000, 8000, 5500], k: 140, step: 500 },
};
const RU_EUR = { city: "Рига", address: "Рига, центр", cur: "€", tz: "Europe/Riga", prices: [35, 55, 45, 60, 40] };

const HOURS = { 0: null, 1: null, 2: ["10:00", "19:00"], 3: ["10:00", "19:00"], 4: ["10:00", "19:00"], 5: ["10:00", "19:00"], 6: ["10:00", "17:00"] };
const SALONS = {
  fr: { name: "Atelier Inès", owner: "Inès", kind: "prothésiste ongulaire et cils", city: "Lyon", address: "Lyon 6e, rue Vendôme", cur: "€",
    services: [["Pose gel mains", 45, 75], ["Semi-permanent mains", 32, 45], ["Remplissage gel", 38, 60], ["Extension de cils cil à cil", 65, 120], ["Rehaussement de cils", 50, 60]],
    policy: "Annulation gratuite jusqu'à 24 h avant. Au-delà de 15 min de retard, la prestation peut être écourtée. Paiement carte ou espèces. Pas de dépose d'une pose faite ailleurs sans rendez-vous de dépose (15 €)." },
  ru: { name: "Студия Алины", owner: "Алина", kind: "мастер маникюра и ресниц", city: "Алматы", address: "Алматы, мкр. Самал-2", cur: "₸",
    services: [["Маникюр с покрытием гель-лак", 6000, 90], ["Наращивание ногтей", 8500, 150], ["Коррекция наращивания", 7000, 120], ["Наращивание ресниц 2D", 8000, 120], ["Ламинирование ресниц", 5500, 60]],
    policy: "Бесплатная отмена или перенос не позднее чем за 24 часа. При опоздании больше 15 минут процедуру могут сократить. Оплата картой, переводом или наличными." },
  de: { name: "Studio Lena", owner: "Lena", kind: "Nageldesignerin und Wimpernstylistin", city: "Berlin", address: "Berlin-Mitte, Torstraße", cur: "€",
    services: [["Gel-Modellage Hände", 55, 90], ["Shellac Hände", 38, 45], ["Gel-Auffüllen", 45, 75], ["Wimpernverlängerung 1:1", 85, 120], ["Wimpernlifting", 60, 60]],
    policy: "Kostenlose Stornierung bis 24 Std. vorher. Bei mehr als 15 Min. Verspätung kann die Behandlung gekürzt werden. Zahlung bar oder mit Karte." },
  en: { name: "Studio Mia", owner: "Mia", kind: "nail and lash technician", city: "Dublin", address: "Dublin 2, Camden Street", cur: "€",
    services: [["Gel nail set", 45, 75], ["Gel polish manicure", 32, 45], ["Gel refill", 38, 60], ["Classic lash extensions", 70, 120], ["Lash lift", 55, 60]],
    policy: "Free cancellation up to 24 h before. If you're more than 15 min late, the treatment may be shortened. Card or cash." },
};

function demoDoc(locale, visitorTz = "") {
  const s = SALONS[locale] || SALONS.fr;
  const reg = REGION[countryOf(String(visitorTz))];
  let city = s.city, address = s.address, cur = s.cur, tz = TZ_DEFAULT[locale] || "Europe/Paris", prices = s.services.map((x) => x[1]);
  if (reg) { city = reg.city[locale] || reg.city.en; address = reg.address[locale] || reg.address.en; cur = reg.cur; tz = reg.tz; prices = locale === "ru" ? reg.prices : prices.map((p) => Math.round((p * reg.k) / reg.step) * reg.step); }
  else if (locale === "ru") { city = RU_EUR.city; address = RU_EUR.address; cur = RU_EUR.cur; tz = RU_EUR.tz; prices = RU_EUR.prices; }
  return {
    biz: { name: s.name, owner: s.owner, kind: s.kind, city, address, policy: s.policy, cur, tz, mode: "booking",
      hours: HOURS, services: s.services.map(([name, , duration], i) => ({ name, price: prices[i], duration })) },
    team: { kind: "solo", staff: [] }, mode: "auto", paused: false, tone: "warm", guard: { offtopic: true, pause: true },
    items: [], convos: [], alerts: [], activity: [], readAt: 0,
  };
}
export const demoSalon = (locale, tz) => { const d = demoDoc(locale, tz); return { name: d.biz.name, city: d.biz.city, cur: d.biz.cur, services: d.biz.services, hours: d.biz.hours }; };

// Without an AI key (or if the AI fails) the demo still answers from the price list and the free times.
function fallback(doc, locale, text) {
  const T = tx(locale), cur = doc.biz.cur;
  const prices = doc.biz.services.map((s) => `• ${s.name} — ${s.price} ${cur}`).join("\n");
  const free = freeSlots(doc, 7).slice(0, 3).map((x) => `${fmtDay(x.date, locale)} ${x.time}`).join(", ");
  return { reply: T.basic(doc.biz.name, prices, free, ""), action: "none", effect: null };
}

export async function demoReply(locale, history, text, tz = "") {
  locale = SALONS[locale] ? locale : "fr";
  const doc = demoDoc(locale, tz);
  const msgs = [...history, { from: "client", text }].slice(-12).map((m) => ({ from: m.from === "client" ? "client" : "bot", text: String(m.text || "").slice(0, 500) }));
  // bookings made earlier in this demo conversation keep their slots taken
  const convo = { id: "demo", name: { ru: "Гость", de: "Gast", en: "Guest" }[locale] || "Visiteur", ch: "IG", status: "ai", human: false, msgs };
  if (!aiConfigured() && process.env.REZA_FAKE_AI !== "1") return fallback(doc, locale, text);
  const decision = await decide(buildSystem(doc, { locale, channel: "Instagram Direct" }), toMessages(msgs));
  if (decision.failed) return fallback(doc, locale, text);
  doc.convos.push(convo);
  const out = applyDecision(doc, convo, decision, { locale, source: "IG" });
  const item = doc.items[0];
  const effect = out.ignored ? { type: "ignored" }
    : decision.action === "handoff" ? { type: "handoff" }
    : item && item.kind === "booking" ? { type: "booking", client: item.client, service: item.service, price: item.price, date: item.date, day: fmtDay(item.date, locale), time: item.time }
    : decision.action === "cancel" ? { type: "cancel" } : null;
  return { reply: out.reply, action: decision.action, effect };
}
