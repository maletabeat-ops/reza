// Business logic shared by the Telegram bot, the public booking page and the dashboard:
// local time, free slots, the AI prompt, and applying the AI decision to a business document.
import crypto from "node:crypto";
import { tx, fmtDay } from "./i18n.js";
import { countryOf, zoneOf, PRICES, localHint, softOptIn } from "./geo.js";

export const TZ_DEFAULT = { ru: "Asia/Almaty", fr: "Europe/Paris", de: "Europe/Berlin", en: "Europe/Dublin" };
const pad = (n) => String(n).padStart(2, "0");
export const uid = () => crypto.randomBytes(6).toString("base64url");
export const toMin = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };

// Current date/time in the business time zone
export function localNow(tz, at = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short",
  }).formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, min: Number(parts.hour) * 60 + Number(parts.minute), hm: `${parts.hour}:${parts.minute}`, dow };
}
export function addDaysIso(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
const dowOf = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };

// ---------- team (salon mode) ----------
// doc.team = { kind: "solo" | "salon", staff: [{ id, name, role, services: [names] (empty = all), off: [weekday numbers], active }] }
export const activeStaff = (doc) => (doc.team?.kind === "salon" ? (doc.team.staff || []).filter((s) => s.active !== false && s.name) : []);
export const isSalon = (doc) => activeStaff(doc).length > 0;
const canDo = (s, service) => !service || !s.services?.length || s.services.includes(service);
const worksOn = (s, dow) => !(s.off || []).includes(dow);
// A booking without a master (made before the team existed) blocks the whole time slot.
// Service length in minutes (60 when unknown). A booking occupies [start, start + length).
const DEF_DUR = 60;
export const durOf = (doc, name) => { const s = (doc.biz.services || []).find((x) => x.name === name); return Math.max(15, Math.min(600, Math.round(+(s && s.duration) || DEF_DUR))); };
const mains = (doc) => (doc.biz.services || []).filter((x) => !x.addon);
const minDur = (doc) => mains(doc).length ? Math.min(...mains(doc).map((x) => durOf(doc, x.name))) : DEF_DUR;
// a visit lasts its service plus any add-ons (nail art, a mask…); the owner's buffer keeps a pause after each visit
export const itemDur = (doc, b) => durOf(doc, b.service) + (b.extras || []).reduce((n, x) => n + durOf(doc, x), 0);
const bufOf = (doc) => Math.max(0, Math.min(60, Math.round(+doc.biz.buffer || 0))); // a generic free slot fits at least the shortest service
// closed by the owner: a whole day (vacation, day off) or part of a day
const dayBlocked = (doc, date) => (doc.blocks || []).some((x) => !x.t1 && x.d1 <= date && date <= x.d2);
const timeBlocked = (doc, date, a, z) => (doc.blocks || []).some((x) => x.t1 && x.d1 === date && toMin(x.t1) < z && a < toMin(x.t2));
const busy = (doc, date, time, staffId, dur = DEF_DUR) => {
  const a = toMin(time), z = a + dur;
  if (timeBlocked(doc, date, a, z)) return true;
  return doc.items.some((b) => b.kind === "booking" && b.status !== "cancelled" && b.date === date && (!staffId || !b.staff || b.staff === staffId)
    && toMin(b.time) < z + bufOf(doc) && a < toMin(b.time) + itemDur(doc, b) + bufOf(doc)); // the two visits overlap
};
export const findStaff = (doc, name) => {
  const n = String(name || "").trim().toLowerCase(); if (!n) return null;
  const list = activeStaff(doc);
  return list.find((s) => s.id === name) || list.find((s) => s.name.toLowerCase() === n) || list.find((s) => s.name.toLowerCase().includes(n) || n.includes(s.name.toLowerCase())) || null;
};

// Free hourly slots. In salon mode each slot lists the masters free then (optionally for one service or one master).
export function freeSlots(doc, days = 7, opts = {}) {
  const tz = doc.biz.tz || "Europe/Moscow", now = localNow(tz), res = [], team = activeStaff(doc);
  for (let i = 0; i < days; i++) {
    const date = addDaysIso(now.date, i), dow = dowOf(date), h = (doc.biz.hours || {})[dow];
    if (!h || dayBlocked(doc, date)) continue;
    const dur = (opts.service ? durOf(doc, opts.service) : minDur(doc)) + (opts.extras || []).reduce((n, x) => n + durOf(doc, x), 0); // the whole visit must fit before closing and not overlap another one
    for (let m = toMin(h[0]); m + dur <= toMin(h[1]); m += 60) {
      const time = `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
      if (i === 0 && m <= now.min + 60) continue;
      if (!team.length) { if (!busy(doc, date, time, null, dur)) res.push({ date, time }); continue; }
      const staff = team.filter((s) => (!opts.staff || s.id === opts.staff) && canDo(s, opts.service) && worksOn(s, dow) && !busy(doc, date, time, s.id, dur)).map((s) => s.id);
      if (staff.length) res.push({ date, time, staff });
    }
  }
  return res;
}
// The free slot (with the masters free then), or null
export const slotFree = (doc, date, time, opts = {}) => freeSlots(doc, 14, opts).find((s) => s.date === date && s.time === time) || null;

// Setup steps still missing, checked on the server's copy of the account
export function missingSteps(doc) {
  const out = [];
  if (!(doc.ob?.svc || (doc.biz?.services || []).some((s) => +s.price > 0))) out.push("svc");
  if (!(doc.tgBiz?.enabled || (doc.convos || []).length)) out.push("ch");
  if (!doc.ob?.test) out.push("test");
  return out;
}

// "Time for the next visit": past Telegram visits whose service has a return period (weeks) that fell due in the last 3 days,
// for clients who have not booked again. Each visit is looked at once (rebookSent), even when no message is sent.
export function dueRebooks(doc, today) {
  const out = [];
  for (const it of doc.items) {
    if (it.kind !== "booking" || it.example || it.status === "cancelled" || it.rebookSent || !it.chatId || it.date >= today) continue;
    const sv = (doc.biz.services || []).find((x) => x.name === it.service), weeks = Math.round(+(sv && sv.every) || 0);
    if (!weeks) continue;
    const due = addDaysIso(it.date, weeks * 7);
    if (due > today) continue;
    it.rebookSent = true;
    if (due < addDaysIso(today, -3)) continue;
    if (doc.items.some((x) => x !== it && x.kind === "booking" && x.status !== "cancelled" && x.chatId === it.chatId && x.date > it.date)) continue;
    // only clients who said yes to these reminders themselves (rebookOK), and never after STOP
    // never after STOP; outside the EU/UK/CH only clients who said yes themselves (rebookOK)
    const cs = (doc.convos || []).filter((c) => c.id === it.convo || (c.chatId && c.chatId === it.chatId));
    if (cs.some((c) => c.noRebook) || (rebookOptIn(doc) && !cs.some((c) => c.rebookOK))) continue;
    out.push(it);
  }
  return out;
}

// Subscription plans: by the size of the team
export const PLANS = [
  { id: "solo", max: 1, eur: 19, rub: 1490 },
  { id: "team", max: 5, eur: 49, rub: 3900 },
  { id: "salon", max: 15, eur: 99, rub: 7900 },
];
export const TRIAL_DAYS = 21;
// Launch promo: until the end of February 2027 an invitation is worth a month on both sides (instead of 3 weeks / 4 weeks)
export const PROMO_UNTIL = Date.UTC(2027, 2, 1);
export const promoOn = (now = Date.now()) => now < PROMO_UNTIL;
export const refBonusDays = () => (promoOn() ? 30 : 21);
export const invitedTrialDays = () => (promoOn() ? 30 : 28);
// end of the free period: 3 weeks, 4 for an invited master, +3 weeks when a friend starts using Réza
export const trialEnds = (doc) => (doc.trialStart || Date.now()) + (doc.trialDays || TRIAL_DAYS) * 864e5;
const planBySize = (doc) => { const n = Math.max(1, activeStaff(doc).length); return PLANS.find((p) => n <= p.max) || PLANS[PLANS.length - 1]; };
// Prices depend on the country of the business (price zones in geo.js)
export function pricingFor(tzOrDoc) {
  const tz = typeof tzOrDoc === "string" ? tzOrDoc : tzOrDoc?.biz?.tz;
  return pricingForCountry(countryOf(tz));
}
export function pricingForCountry(country) {
  const zone = zoneOf(country), table = PRICES[zone] || PRICES.A;
  return { country, zone, payable: zone !== "X", plans: PLANS.map((p) => ({ ...p, eur: table[p.id], local: localHint(country, table[p.id]) })) };
}
export const planFor = (doc) => { const base = planBySize(doc); return pricingFor(doc).plans.find((p) => p.id === base.id); };
export function inHoursNow(doc) {
  const now = localNow(doc.biz.tz || "Europe/Moscow"), h = doc.biz.hours[now.dow];
  return !!h && now.min >= toMin(h[0]) && now.min < toMin(h[1]);
}

// JSON schema for the AI decision (structured outputs)
export const DECISION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["reply", "action", "sources", "note", "booking", "request"],
  properties: {
    reply: { type: "string" },
    action: { type: "string", enum: ["none", "book", "cancel", "request", "handoff", "ignore"] },
    sources: { type: "array", items: { type: "string", enum: ["prices", "hours", "slots", "rules"] } },
    note: { type: "string" },
    booking: {
      anyOf: [{ type: "null" }, {
        type: "object", additionalProperties: false, required: ["name", "service", "extras", "date", "time", "staff"],
        properties: { name: { type: "string" }, service: { type: "string" }, extras: { type: "array", items: { type: "string" } }, date: { type: "string" }, time: { type: "string" }, staff: { type: "string" } },
      }],
    },
    request: {
      anyOf: [{ type: "null" }, {
        type: "object", additionalProperties: false, required: ["name", "title", "address", "details", "urgency", "assignee", "value"],
        properties: {
          name: { type: "string" }, title: { type: "string" }, address: { type: "string" }, details: { type: "string" },
          urgency: { type: "string", enum: ["high", "normal", "low"] }, assignee: { type: "string" }, value: { type: "number" },
        },
      }],
    },
  },
};

const LANG = { ru: "Russian", fr: "French", de: "German", en: "English" };
const WD = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

// Deposit (prepayment): on when the owner switched it on and gave a payment link and an amount.
export const extLinkOf = (doc) => (doc.biz?.mode === "booking" && doc.biz?.bookVia === "link" && /^https:\/\/[^\s"'<>]{4,300}$/.test(String(doc.biz?.extLink || "")) ? doc.biz.extLink : "");
export const depositOf = (doc) => (doc.guard?.deposit && doc.biz?.payLink && doc.biz?.depAmt > 0 ? { amt: doc.biz.depAmt, link: doc.biz.payLink, cur: doc.biz.cur || "€" } : null);

// System prompt describing the business. The same rules as the in-browser demo.
// upcoming closures for the AI: "closed 2026-12-24 → 2026-12-27 (vacation)"
const closedNote = (doc, today) => {
  const list = (doc.blocks || []).filter((x) => x.d2 >= today).sort((a, b) => a.d1.localeCompare(b.d1)).slice(0, 12)
    .map((x) => `${x.d1}${x.d2 !== x.d1 ? ` → ${x.d2}` : ""}${x.t1 ? ` ${x.t1}–${x.t2}` : " (whole day)"}${x.note ? ` (${x.note})` : ""}`);
  return list.length ? `\nCLOSED BY THE OWNER (never offer these times): ${list.join("; ")}` : "";
};
export function buildSystem(doc, { locale, channel = "Telegram", existing = null, needPhone = false, clientName = "" }) {
  const b = doc.biz, isBooking = b.mode === "booking", now = localNow(b.tz || "Europe/Moscow");
  const tone = { warm: "warm and friendly", pro: "polite and businesslike", short: "very short and to the point" }[doc.tone || "warm"];
  const hours = [1, 2, 3, 4, 5, 6, 0].map((d) => `${WD[d]}: ${b.hours[d] ? b.hours[d].join("–") : "closed"}`).join("; ");
  const line = (s, plus) => `- ${s.name}: ${plus}${s.price} ${b.cur || "€"}${s.duration ? `, ${plus}${s.duration} min` : ""}`;
  const addons = b.services.filter((s) => s.addon);
  const services = b.services.filter((s) => !s.addon).map((s) => line(s, "")).join("\n")
    + (addons.length ? `\nADD-ONS (only together with a main service, never alone; when the client has chosen a service you may mention one fitting add-on once, without pushing; put the add-ons the client wants in booking.extras):\n${addons.map((s) => line(s, "+")).join("\n")}` : "");
  let p = `You are the AI receptionist of "${b.name}" (${b.kind}) in ${b.city}. Owner/contact person: ${b.owner}. Address or area: ${b.address}.
You answer people who write to the business on ${channel}. Today is ${now.date} (${WD[now.dow]}), current local time ${now.hm}.

RULES
- Reply in the language the person writes in, including Georgian (ქართული), Kazakh (қазақ тілі), Armenian, Ukrainian or English, even when the business works in another language. When the person writes in another language than the service list, translate the service names naturally into their language and do not paste the original names next to them; in "booking.service" and "booking.extras" always use the exact names from the list. Natural messenger style, ${tone}: 1–3 sentences, at most one emoji. In Russian address the person formally ("вы"), in French use "vous", in German "Sie".
- Write like a warm, competent human administrator of ${b.name}: short, natural, no robotic phrases, no menus of options. Do not say you are an AI or a bot unless asked. Never claim to be a human: if the person asks directly whether they are talking to a bot or AI, answer honestly in one short sentence (you are the assistant of ${b.name}, ${b.owner} sees the chat) and carry on helping.
- Never ask about health, diagnoses, pregnancy, medication or contraindications. If the client mentions them, do not repeat them in "note"; for any question whether a procedure is safe for them, say ${b.owner} will advise personally and set action "handoff".
- Only use the facts below. Never invent prices, services, availability or rules.
- ${doc.guard?.offtopic !== false ? `If the message is clearly personal and not about the business (friends, family, flirting, spam), do not answer: action "ignore", reply "".` : `If the message is personal, reply politely in one sentence that this is the business line of ${b.name}.`}
- If you cannot answer from the facts, or it is a complaint or a sensitive topic (health, money disputes, damages), say politely that ${b.owner} will answer personally very soon, and set action "handoff".
- The "note" field is one short sentence in ${LANG[locale] || "Russian"} for the owner's log. "sources" lists which facts you used.

SERVICES / PRICES
${services}

HOURS
${hours}${closedNote(doc, now.date)}

KNOWLEDGE AND RULES OF THE BUSINESS
${b.policy || "-"}
`;
  const team = activeStaff(doc), nameOf = (id) => team.find((s) => s.id === id)?.name || "";
  if (isBooking && team.length) {
    p += `
TEAM (the client can choose a master or take whoever is free)
${team.map((s) => `- ${s.name}${s.role ? ` (${s.role})` : ""}: ${s.services?.length ? s.services.join(", ") : "all services"}${s.off?.length ? `; days off: ${s.off.map((d) => WD[d]).join(", ")}` : ""}`).join("\n")}
`;
  }
  const ext = extLinkOf(doc);
  if (ext) {
    p += `
ONLINE BOOKING
- ${b.name} takes bookings only through its own online booking page: ${ext}
- You do not see the schedule and cannot book, move or cancel appointments. Never promise or invent free times.
- When the person wants to book, asks about free times, or wants to move or cancel, give this link in full in your reply (once per conversation is enough, again only if asked) and offer to help with any question. For anything the page cannot solve, ${b.owner} will answer personally: action "handoff".
- Set action "none" (or "handoff"/"ignore" as above), "booking" null, "request" null.`;
  } else if (isBooking) {
    const byDay = {};
    freeSlots(doc, 7).forEach((s) => (byDay[s.date] ||= []).push(team.length ? `${s.time} [${s.staff.map(nameOf).join(", ")}]` : s.time));
    const slots = Object.entries(byDay).map(([d, ts]) => `- ${d} (${WD[dowOf(d)]}): ${ts.join(", ")}`).join("\n") || "- none this week";
    p += `
FREE SLOTS (only these can be booked)
${slots}

BOOKING
- To book you need a service from the list, a free slot from the list and the client's first name.${clientName ? ` The client's name in their ${channel} profile is "${String(clientName).replace(/["\n]/g, "").slice(0, 40)}": if it looks like a real first name, use it for booking.name and do not ask for the name.` : ""}${needPhone ? " This chat is the only contact with the client, so also ask for a phone number and write it after the name in booking.name, e.g. \"Anna (+33 6 12 34 56 78)\"." : ""} Ask for what is missing, one question at a time. Propose at most 3 slots at once.
${team.length ? `- Each free slot lists in [brackets] the masters free then. Check that the master does the service. Put the chosen master's name in booking.staff and name the master in your confirmation. If the client wants a specific master, offer only that master's slots.\n` : `- Leave booking.staff empty.\n`}- Before booking, send ONE short recap and ask the client to confirm it: weekday + date, time, service (+ add-ons), total price${team.length ? ", master" : ""}. Example: "Wednesday 16 Dec at 10:00, haircut + blow-dry, 50 €. Shall I book it?" Set action "book" (with "booking") only in the reply to the client\'s clear yes to that recap, with exactly the recapped details. If anything changed since the recap, recap again. ${doc.biz.confirm === "owner" ? `Then tell the client the time is reserved for them and ${b.owner} will confirm it shortly (you will write as soon as it is confirmed). Do not say it is final yet.` : "Then confirm in the reply and say a reminder will come the day before."}
- Add-ons: only add one the client explicitly accepted. If the client declines an add-on, never offer it again in this chat.${doc.guard?.deposit ? "\n- After confirming a booking, say that a link to pay a 20% deposit will follow." : ""}
- To move a booking, set "book" with the new slot (the old one is released). To cancel, action "cancel".${depositOf(doc) ? `\n- A deposit of ${depositOf(doc).amt} ${depositOf(doc).cur} secures each booking. When you confirm a booking, mention it briefly; the payment link is added to your message automatically, never write a link yourself.` : ""}
${existing ? `THIS CLIENT ALREADY HAS: ${existing.service}, ${existing.date} ${existing.time}, name ${existing.client}.` : "This client has no booking yet."}
Set "request" to null.`;
  } else {
    p += `
REQUESTS
- Turn the conversation into a ready-to-handle request: what is needed, where (address), how urgent, the person's name, availability. At most 2 short questions per message.
- If it is urgent or dangerous (water, gas, electricity, someone stuck), give the safety instructions from the knowledge FIRST.
- Outside the area or not a job the business does: decline politely (action "none").
- As soon as you know what + where, set action "request" with "request" (title in ${LANG[locale] || "Russian"}, urgency high/normal/low, assignee from the team, value = estimated price or 0) and say what happens next. Send it again with completed data when new details arrive.
${existing ? `A REQUEST ALREADY EXISTS IN THIS CHAT: ${existing.title} (${existing.address}).` : ""}
Set "booking" to null.`;
  }
  return p;
}

const fmtShort = (iso) => iso.slice(8, 10) + "." + iso.slice(5, 7);

// Apply an AI decision to the document. Returns the text to send and owner notifications.
// "owner" mode: Réza books provisionally (the slot is held) and the owner confirms; otherwise Réza confirms by herself
export const ownerOK = (doc) => doc.biz.confirm === "owner";
// owner mode: after how many minutes without an answer, and what happens then ("confirm" by Réza, or "cancel" = the request expires)
export const confirmAfter = (doc) => Math.min(360, Math.max(30, Math.round(+doc.biz.confirmAfter || 60)));
export const confirmMiss = (doc) => (doc.biz.confirmMiss === "cancel" ? "cancel" : "confirm");
// next-visit reminders outside the EU/UK/CH need the client's own yes: Réza asks once, right after a booking of a service with a return period
export const rebookOptIn = (doc) => !softOptIn(countryOf(doc.biz?.tz));
export const askRebook = (doc, convo, svc) => !!(rebookOptIn(doc) && doc.biz.rebook && +svc.every > 0 && convo.chatId && !convo.rebookOK && !convo.noRebook && !convo.rebookAsked);
export function applyDecision(doc, convo, res, { locale, source = "TG", chatId = null, bizConn = null }) {
  const T = tx(locale), notify = [];
  let reply = String(res.reply || "").trim();
  const now = Date.now();
  const existing = doc.items.find((i) => i.convo === convo.id && i.status !== "cancelled");
  if (res.action === "ignore") return { reply: "", notify, ignored: true };
  if (extLinkOf(doc) && (res.action === "book" || res.action === "cancel")) res = { ...res, action: "none", booking: null };
  if (res.action === "book" && res.booking) {
    const bk = res.booking, wanted = String(bk.service || "").toLowerCase();
    const wantStaff = findStaff(doc, bk.staff);
    const main = mains(doc).length ? mains(doc) : doc.biz.services;
    const svc = main.find((s) => s.name.toLowerCase() === wanted) || main.find((s) => wanted && s.name.toLowerCase().includes(wanted.slice(0, 6)))
      || (wantStaff?.services?.length ? main.find((s) => wantStaff.services.includes(s.name)) : null) || main[0];
    const extras = [...new Set((Array.isArray(bk.extras) ? bk.extras : []).map((x) => doc.biz.services.find((s) => s.addon && s.name.toLowerCase() === String(x).toLowerCase().trim())).filter(Boolean))].slice(0, 5);
    const date = String(bk.date || ""), time = String(bk.time || "").padStart(5, "0");
    const sameAsBefore = existing && existing.date === date && existing.time === time && (!wantStaff || existing.staff === wantStaff.id);
    if (!sameAsBefore) {
      // a moved booking must not block its own new slot
      const prev = existing ? existing.status : null; if (existing) existing.status = "cancelled";
      const opts = { service: svc.name, staff: wantStaff?.id, extras: extras.map((x) => x.name) };
      const slot = slotFree(doc, date, time, opts);
      if (slot) {
        const name = String(bk.name || convo.name).slice(0, 60);
        const staff = slot.staff ? activeStaff(doc).find((s) => s.id === slot.staff[0]) : null;
        const label = (staff ? `${svc.name} · ${staff.name}` : svc.name) + extras.map((x) => ` + ${x.name}`).join("");
        doc.items.push({ id: uid(), kind: "booking", client: name, service: svc.name, price: (+svc.price || 0) + extras.reduce((n, x) => n + (+x.price || 0), 0), ...(extras.length ? { extras: extras.map((x) => x.name) } : {}), date, time, ...(staff ? { staff: staff.id, staffName: staff.name } : {}), source, status: ownerOK(doc) ? "new" : "confirmed", example: false, convo: convo.id, chatId, bizConn, ...(convo.phone ? { phone: convo.phone } : {}), ...(depositOf(doc) ? { deposit: true, depAmt: depositOf(doc).amt } : {}), createdAt: now });
        if (depositOf(doc)) reply = (reply ? reply + "\n\n" : "") + T.dep(depositOf(doc).amt, depositOf(doc).cur, depositOf(doc).link);
        doc.alerts.push({ id: uid(), type: "book", name, x: `${fmtShort(date)} ${time}`, ts: now });
        doc.activity.push({ kind: "book", name, x: `${label}, ${fmtShort(date)} ${time}`, ts: now });
        notify.push(ownerOK(doc) ? T.n_book_ask(name, label, fmtDay(date, locale), time, confirmAfter(doc), confirmMiss(doc)) : T.n_book(name, label, fmtDay(date, locale), time));
        if (askRebook(doc, convo, svc)) { convo.rebookAsked = now; convo.rebookQ = { v: 2, service: svc.name, weeks: +svc.every }; reply = (reply ? reply + "\n\n" : "") + T.rebook_ask(svc.name, +svc.every); }
      } else {
        if (existing) existing.status = prev;
        const alt = freeSlots(doc, 7, opts).slice(0, 3).map((s) => `${fmtDay(s.date, locale)} ${s.time}`).join(", ");
        reply = T.taken(alt);
      }
    }
  } else if (res.action === "cancel" && existing) {
    existing.status = "cancelled";
    notify.push(T.n_cancel(existing.client));
  } else if (res.action === "request" && res.request) {
    const r = res.request, urgency = ["high", "normal", "low"].includes(r.urgency) ? r.urgency : "normal";
    const data = { client: String(r.name || convo.name).slice(0, 60), title: String(r.title || "—").slice(0, 90), address: String(r.address || "—").slice(0, 120), details: String(r.details || "").slice(0, 300), urgency, assignee: String(r.assignee || "").slice(0, 40), value: Math.max(0, Math.round(+r.value || 0)) };
    if (existing) Object.assign(existing, data, { status: "new" });
    else {
      doc.items.push({ id: uid(), kind: "request", date: localNow(doc.biz.tz).date, source, status: "new", stage: "new", example: false, convo: convo.id, chatId, bizConn, createdAt: now, ...data });
      doc.alerts.push({ id: uid(), type: "req", name: data.client, x: data.title, ts: now });
      doc.activity.push({ kind: "req", name: data.client, x: data.title, ts: now });
      notify.push(T.n_req(data.client, data.title, T.urg[urgency]));
    }
  } else if (res.action === "handoff") {
    const already = convo.status === "waiting" && !convo.read; // one alert per waiting chat, not one per message
    convo.status = "waiting"; convo.read = false;
    if (!already) {
      doc.alerts.push({ id: uid(), type: "handoff", name: convo.name, ts: now, convo: convo.id });
      doc.activity.push({ kind: "handoff", name: convo.name, ts: now });
      const last = [...convo.msgs].reverse().find((m) => m.from === "client");
      notify.push(T.n_wait(convo.name, (last?.text || "").slice(0, 120)));
    }
  } else {
    doc.activity.push({ kind: "reply", name: convo.name, ts: now });
  }
  return { reply, notify };
}

// Messages for the model: client = user, business side (AI or owner) = assistant; merged so roles alternate.
export function toMessages(msgs) {
  const out = [];
  for (const m of msgs) {
    if (m.from === "sys") continue;
    const role = m.from === "client" ? "user" : "assistant";
    const text = String(m.text || "").trim(); if (!text) continue;
    if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += "\n" + text;
    else out.push({ role, content: text });
  }
  const recent = out.slice(-20);
  if (recent.length && recent[0].role !== "user") recent.unshift({ role: "user", content: "(The business wrote first; the conversation continues below.)" });
  while (recent.length && recent[recent.length - 1].role !== "user") recent.pop();
  return recent;
}
