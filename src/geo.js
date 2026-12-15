// Country of a business (from its time zone) and the price zone it pays in.
const TZ_COUNTRY = {
  "Europe/Paris": "FR", "Europe/Monaco": "MC", "Europe/Berlin": "DE", "Europe/Busingen": "DE", "Europe/Moscow": "RU", "Europe/Kaliningrad": "RU", "Europe/Samara": "RU",
  "Europe/Volgograd": "RU", "Europe/Saratov": "RU", "Europe/Ulyanovsk": "RU", "Europe/Astrakhan": "RU", "Europe/Kirov": "RU", "Asia/Yekaterinburg": "RU", "Asia/Omsk": "RU",
  "Asia/Novosibirsk": "RU", "Asia/Barnaul": "RU", "Asia/Tomsk": "RU", "Asia/Novokuznetsk": "RU", "Asia/Krasnoyarsk": "RU", "Asia/Irkutsk": "RU", "Asia/Chita": "RU",
  "Asia/Yakutsk": "RU", "Asia/Vladivostok": "RU", "Asia/Sakhalin": "RU", "Asia/Magadan": "RU", "Asia/Kamchatka": "RU", "Asia/Anadyr": "RU", "Europe/Simferopol": "UA",
  "Europe/Kyiv": "UA", "Europe/Kiev": "UA", "Europe/Minsk": "BY", "Asia/Almaty": "KZ", "Asia/Aqtau": "KZ", "Asia/Atyrau": "KZ", "Asia/Oral": "KZ", "Asia/Qyzylorda": "KZ", "Asia/Samarkand": "UZ", "Asia/Dushanbe": "TJ", "Asia/Ashgabat": "TM",
  "Europe/Podgorica": "ME", "Europe/Sarajevo": "BA", "Europe/Skopje": "MK", "Europe/Tirane": "AL", "Europe/Zagreb": "HR", "Europe/Ljubljana": "SI", "Asia/Qostanay": "KZ", "Asia/Aqtobe": "KZ", "Asia/Tashkent": "UZ", "Asia/Bishkek": "KG",
  "Asia/Tbilisi": "GE", "Asia/Yerevan": "AM", "Asia/Baku": "AZ", "Europe/Chisinau": "MD", "Europe/London": "GB", "Europe/Dublin": "IE", "Europe/Brussels": "BE",
  "Europe/Luxembourg": "LU", "Europe/Amsterdam": "NL", "Europe/Zurich": "CH", "Europe/Vienna": "AT", "Europe/Madrid": "ES", "Europe/Lisbon": "PT", "Europe/Rome": "IT",
  "Europe/Warsaw": "PL", "Europe/Prague": "CZ", "Europe/Budapest": "HU", "Europe/Bucharest": "RO", "Europe/Sofia": "BG", "Europe/Athens": "GR", "Europe/Istanbul": "TR",
  "Europe/Belgrade": "RS", "Europe/Riga": "LV", "Europe/Vilnius": "LT", "Europe/Tallinn": "EE", "Europe/Helsinki": "FI", "Europe/Stockholm": "SE", "Europe/Oslo": "NO",
  "Europe/Copenhagen": "DK", "Asia/Dubai": "AE", "Asia/Jerusalem": "IL", "America/New_York": "US", "America/Chicago": "US", "America/Denver": "US", "America/Los_Angeles": "US",
  "America/Toronto": "CA", "America/Montreal": "CA", "America/Vancouver": "CA", "Indian/Reunion": "FR", "America/Martinique": "FR", "America/Guadeloupe": "FR",
};
export const countryOf = (tz) => TZ_COUNTRY[tz] || (typeof tz === "string" && tz.includes("/") ? "?" + tz.split("/")[0].slice(0, 3) : "??");

// Price zones: A = France, Germany, Western Europe; B = the Balkans and the south-east of Europe; C = Central Asia and the Caucasus.
// Russia and Belarus: no payments for now (EU sanctions); the service stays free there as a pilot.
const ZONE_B = new Set(["RS", "ME", "BA", "MK", "AL", "MD", "BG", "RO"]);
const ZONE_C = new Set(["KZ", "GE", "AM", "UZ", "KG", "AZ", "TJ", "TM"]);
const NO_PAY = new Set(["RU", "BY"]);
// Réza is not offered in Russia and Belarus (EU sanctions)
export const isBlockedCountry = (country) => NO_PAY.has(country);
export const PRICES = { A: { solo: 19, team: 49, salon: 99 }, B: { solo: 12, team: 29, salon: 59 }, C: { solo: 9, team: 24, salon: 49 } };
export function zoneOf(country) {
  if (NO_PAY.has(country)) return "X";
  return ZONE_C.has(country) ? "C" : ZONE_B.has(country) ? "B" : "A";
}
// Rough local equivalents, only to show "≈ … per month" next to the euro price
const LOCAL = { KZ: ["₸", 540, 100], GE: ["₾", 3, 1], RS: ["RSD", 117, 10], AM: ["֏", 420, 100], UZ: ["сум", 14000, 1000], KG: ["сом", 98, 10], AZ: ["₼", 1.8, 1], MD: ["L", 19.5, 5] };
export function localHint(country, eur) {
  const l = LOCAL[country]; if (!l) return null;
  return { cur: l[0], amount: Math.round((eur * l[1]) / l[2]) * l[2] };
}

// currencies a master can show service prices in
export const CURRENCIES = ["€", "₽", "₸", "₾", "RSD", "֏", "сум"];

// EU / EEA, UK and Switzerland: a business may remind its own past clients about the same kind of service
// without asking first ("soft opt-in"), as long as every message offers an easy way to refuse (STOP).
// Elsewhere (Georgia, Kazakhstan, …) Réza asks the client for a clear yes first.
const SOFT_OPT_IN = new Set(["FR", "MC", "DE", "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "GB", "CH"]);
export const softOptIn = (country) => SOFT_OPT_IN.has(country);
