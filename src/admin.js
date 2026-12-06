// Owner statistics: who uses Reza, from where, and how much. Visible only to ADMIN_EMAILS.
// Page views are anonymous daily counters: no cookies, no IP; the country comes from the visitor's time zone.
import { q, fixRow } from "./db.js";
import { activeStaff, planFor } from "./logic.js";

export const isAdmin = (email) => (process.env.ADMIN_EMAILS || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean).includes(String(email || "").toLowerCase());

const TZ_COUNTRY = {
  "Europe/Paris": "FR", "Europe/Monaco": "MC", "Europe/Berlin": "DE", "Europe/Busingen": "DE", "Europe/Moscow": "RU", "Europe/Kaliningrad": "RU", "Europe/Samara": "RU",
  "Europe/Volgograd": "RU", "Europe/Saratov": "RU", "Europe/Ulyanovsk": "RU", "Europe/Astrakhan": "RU", "Europe/Kirov": "RU", "Asia/Yekaterinburg": "RU", "Asia/Omsk": "RU",
  "Asia/Novosibirsk": "RU", "Asia/Barnaul": "RU", "Asia/Tomsk": "RU", "Asia/Novokuznetsk": "RU", "Asia/Krasnoyarsk": "RU", "Asia/Irkutsk": "RU", "Asia/Chita": "RU",
  "Asia/Yakutsk": "RU", "Asia/Vladivostok": "RU", "Asia/Sakhalin": "RU", "Asia/Magadan": "RU", "Asia/Kamchatka": "RU", "Asia/Anadyr": "RU", "Europe/Simferopol": "UA",
  "Europe/Kyiv": "UA", "Europe/Kiev": "UA", "Europe/Minsk": "BY", "Asia/Almaty": "KZ", "Asia/Qostanay": "KZ", "Asia/Aqtobe": "KZ", "Asia/Tashkent": "UZ", "Asia/Bishkek": "KG",
  "Asia/Tbilisi": "GE", "Asia/Yerevan": "AM", "Asia/Baku": "AZ", "Europe/Chisinau": "MD", "Europe/London": "GB", "Europe/Dublin": "IE", "Europe/Brussels": "BE",
  "Europe/Luxembourg": "LU", "Europe/Amsterdam": "NL", "Europe/Zurich": "CH", "Europe/Vienna": "AT", "Europe/Madrid": "ES", "Europe/Lisbon": "PT", "Europe/Rome": "IT",
  "Europe/Warsaw": "PL", "Europe/Prague": "CZ", "Europe/Budapest": "HU", "Europe/Bucharest": "RO", "Europe/Sofia": "BG", "Europe/Athens": "GR", "Europe/Istanbul": "TR",
  "Europe/Belgrade": "RS", "Europe/Riga": "LV", "Europe/Vilnius": "LT", "Europe/Tallinn": "EE", "Europe/Helsinki": "FI", "Europe/Stockholm": "SE", "Europe/Oslo": "NO",
  "Europe/Copenhagen": "DK", "Asia/Dubai": "AE", "Asia/Jerusalem": "IL", "America/New_York": "US", "America/Chicago": "US", "America/Denver": "US", "America/Los_Angeles": "US",
  "America/Toronto": "CA", "America/Montreal": "CA", "America/Vancouver": "CA", "Indian/Reunion": "FR", "America/Martinique": "FR", "America/Guadeloupe": "FR",
};
export const countryOf = (tz) => TZ_COUNTRY[tz] || (typeof tz === "string" && tz.includes("/") ? "?" + tz.split("/")[0].slice(0, 3) : "??");

export async function migrateAdmin() {
  await q(`create table if not exists waitlist (
    email text not null, sector text not null, city text, locale text, created_at timestamptz not null default now(),
    primary key (email, sector))`);
  await q(`create table if not exists page_views (
    day date not null, path text not null, country text not null, ref text not null, n integer not null default 0,
    primary key (day, path, country, ref))`);
}

const PATHS = new Set(["site", "find", "master", "login", "signup", "app", "demo", "wait"]);
const cleanRef = (r) => {
  try { const h = new URL(String(r)).hostname.replace(/^www\./, "").replace(/^l\./, "").replace(/^m\./, ""); return /instagram|facebook|t\.me|telegram|google|tiktok|bing|yandex|vk\.com|linkedin|whatsapp/.test(h) ? h.split(".").slice(-2).join(".") : h ? "other" : "direct"; }
  catch { return "direct"; }
};
export async function trackView({ path, tz, ref }) {
  const p = PATHS.has(path) ? path : "other";
  await q(`insert into page_views (day, path, country, ref, n) values (current_date, $1, $2, $3, 1)
           on conflict (day, path, country, ref) do update set n = page_views.n + 1`, [p, countryOf(tz), cleanRef(ref)]);
}

const DAY = 864e5;
export async function adminStats() {
  const now = Date.now();
  const rows = (await q(`select b.*, u.email, u.created_at as user_created from businesses b join users u on u.id = b.user_id order by u.created_at desc`)).map(fixRow);
  const count = (list, key) => Object.entries(list.reduce((m, x) => { const k = key(x) || "—"; m[k] = (m[k] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]);
  const biz = rows.map((r) => {
    const d = r.doc, msgs = d.convos.flatMap((c) => c.msgs.filter((m) => m.from === "client").map((m) => ({ ch: c.ch, ts: m.ts })));
    const last = Math.max(0, ...d.convos.map((c) => c.ts || 0), ...d.items.map((i) => i.createdAt || 0));
    return {
      name: d.biz.name, city: (d.biz.city || "").trim(), country: countryOf(d.biz.tz), sphere: r.sphere, locale: r.locale, cur: d.biz.cur,
      created: new Date(r.user_created).getTime(), last: last || null, published: r.published, slug: r.slug,
      staff: activeStaff(d).length || 1, plan: planFor(d).id, billing: d.billing?.status || null,
      msgs: msgs.length, msgs7: msgs.filter((m) => now - m.ts < 7 * DAY).length,
      byCh: count(msgs, (m) => m.ch), bookings: d.items.filter((i) => !i.example && i.status !== "cancelled").length,
      channels: { tg: !!r.tg_owner_chat, tgBiz: !!d.tgBiz?.enabled, ig: !!d.ig?.connected, web: d.convos.some((c) => c.ch === "WEB") },
    };
  });
  const signups = []; for (let i = 29; i >= 0; i--) { const day = new Date(now - i * DAY).toISOString().slice(0, 10); signups.push([day, biz.filter((b) => new Date(b.created).toISOString().slice(0, 10) === day).length]); }
  const views = await q(`select day::text as day, path, country, ref, n from page_views where day > current_date - 30`);
  const sum = (list, key) => Object.entries(list.reduce((m, v) => { m[key(v)] = (m[key(v)] || 0) + Number(v.n); return m; }, {})).sort((a, b) => b[1] - a[1]);
  const viewDays = []; for (let i = 29; i >= 0; i--) { const day = new Date(now - i * DAY).toISOString().slice(0, 10); viewDays.push([day, views.filter((v) => v.day === day).reduce((a, v) => a + Number(v.n), 0)]); }
  const wait = await q(`select sector, count(*)::int as n from waitlist group by sector order by n desc`);
  return {
    waitlist: wait.map((w) => [w.sector, w.n]),
    totals: {
      businesses: biz.length, active7: biz.filter((b) => b.last && now - b.last < 7 * DAY).length,
      msgs7: biz.reduce((a, b) => a + b.msgs7, 0), msgs: biz.reduce((a, b) => a + b.msgs, 0), bookings: biz.reduce((a, b) => a + b.bookings, 0),
      paying: biz.filter((b) => ["active", "trialing", "past_due"].includes(b.billing)).length, views30: views.reduce((a, v) => a + Number(v.n), 0),
    },
    byCountry: count(biz, (b) => b.country), byCity: count(biz, (b) => b.city.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase())).slice(0, 20),
    bySphere: count(biz, (b) => b.sphere), byPlan: count(biz, (b) => b.plan), signups, viewDays,
    viewsByCountry: sum(views, (v) => v.country), viewsByPath: sum(views, (v) => v.path), viewsByRef: sum(views, (v) => v.ref),
    businesses: biz.sort((a, b) => (b.last || b.created) - (a.last || a.created)).slice(0, 300),
  };
}
