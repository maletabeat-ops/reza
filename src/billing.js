// Subscriptions with Stripe: Checkout for paying, the Customer Portal for managing, webhooks for the state.
// No manual setup in Stripe: the monthly prices are created on first use (looked up by their lookup_key).
import crypto from "node:crypto";
import { q, updateDoc } from "./db.js";
import { planFor, pricingFor, trialEnds } from "./logic.js";
import { sendLifecycle } from "./lifecycle.js";

const KEY = process.env.STRIPE_SECRET_KEY || "";
const HOOK = process.env.STRIPE_WEBHOOK_SECRET || "";
const API = (process.env.STRIPE_API_BASE || "https://api.stripe.com") + "/v1";
export const stripeConfigured = () => !!KEY;
// zone A keeps the original keys; other zones get their own monthly prices
const LOOKUP = (plan, zone) => zone === "A" ? `reza_${plan.id}_eur_v1` : `reza_${plan.id}_${zone.toLowerCase()}_eur_v1`;
const NAMES = { solo: "Reza Solo", team: "Reza Team", salon: "Reza Salon" };

// Stripe takes form-encoded bodies with bracket notation: a[b][0]=c
function form(obj, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") form(v, key, out); else out.append(key, String(v));
  }
  return out;
}
async function stripe(method, path, params) {
  const url = API + path + (method === "GET" && params ? `?${form(params)}` : "");
  const r = await fetch(url, {
    method, headers: { authorization: `Bearer ${KEY}`, "content-type": "application/x-www-form-urlencoded" },
    body: method === "GET" ? undefined : form(params || {}),
  });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error?.message || `stripe ${r.status}`), { stripe: j.error });
  return j;
}

const priceCache = new Map();
async function priceFor(plan, zone) {
  const lk = LOOKUP(plan, zone);
  if (priceCache.has(lk)) return priceCache.get(lk);
  const found = await stripe("GET", "/prices", { lookup_keys: [lk], active: "true", limit: 1 });
  let id = found.data?.[0]?.id;
  if (!id) {
    const p = await stripe("POST", "/prices", {
      currency: "eur", unit_amount: plan.eur * 100, recurring: { interval: "month" }, lookup_key: lk,
      product_data: { name: (NAMES[plan.id] || `Reza ${plan.id}`) + (zone === "A" ? "" : ` (${zone})`) }, metadata: { plan: plan.id, zone },
    });
    id = p.id;
  }
  priceCache.set(lk, id);
  return id;
}
const planOfPrice = (price) => (String(price?.lookup_key || "").match(/^reza_(solo|team|salon)_/) || [])[1] || price?.metadata?.plan || null;

async function customerFor(row, user) {
  if (row.doc.billing?.customer) return row.doc.billing.customer;
  const cu = await stripe("POST", "/customers", { email: user.email, name: row.doc.biz.name, metadata: { biz: row.id }, preferred_locales: [row.locale] });
  await updateDoc(row.id, (d) => { d.billing = { ...(d.billing || {}), customer: cu.id }; });
  return cu.id;
}

// Pay for the plan that fits the team. The first charge waits until the free month is over.
export async function checkoutUrl(row, user, publicUrl) {
  const zone = pricingFor(row.doc).zone;
  if (zone === "X") throw Object.assign(new Error("payments are not available in this region"), { code: "region_unavailable" });
  const plan = planFor(row.doc), price = await priceFor(plan, zone), customer = await customerFor(row, user);
  const trialEnd = Math.floor(trialEnds(row.doc) / 1000);
  const coupon = row.doc.refDiscount ? await couponFor(row.doc.refDiscount) : null;
  const s = await stripe("POST", "/checkout/sessions", {
    mode: "subscription", customer, client_reference_id: row.id,
    line_items: [{ price, quantity: 1 }],
    success_url: `${publicUrl}/?billing=ok#profile`, cancel_url: `${publicUrl}/?billing=cancel#profile`,
    ...(coupon ? { discounts: [{ coupon }] } : { allow_promotion_codes: "true" }), locale: ["fr", "de", "ru", "en"].includes(row.locale) ? row.locale : "auto",
    subscription_data: { metadata: { biz: row.id }, ...(trialEnd - Date.now() / 1000 > 2 * 86400 ? { trial_end: trialEnd } : {}) },
  });
  return s.url;
}

export async function portalUrl(row, publicUrl) {
  const customer = row.doc.billing?.customer;
  if (!customer) return null;
  const s = await stripe("POST", "/billing_portal/sessions", { customer, return_url: `${publicUrl}/#profile` });
  return s.url;
}

// After the team grows or shrinks: move the subscription to the matching plan (prorated).
export async function syncPlan(row) {
  const b = row.doc.billing || {}, plan = planFor(row.doc), zone = pricingFor(row.doc).zone;
  if (zone === "X" || !b.subscription || b.price === LOOKUP(plan, zone) || !["active", "trialing", "past_due"].includes(b.status)) return false;
  const sub = await stripe("GET", `/subscriptions/${b.subscription}`);
  const item = sub.items?.data?.[0];
  if (!item) return false;
  const updated = await stripe("POST", `/subscriptions/${b.subscription}`, { items: [{ id: item.id, price: await priceFor(plan, zone) }], proration_behavior: "create_prorations" });
  await saveSubscription(row.id, updated);
  return true;
}

export async function cancelForBusiness(doc) {
  const id = doc?.billing?.subscription;
  if (!KEY || !id) return;
  try { await stripe("DELETE", `/subscriptions/${id}`); } catch (err) { console.error("[stripe] cancel", err.message); }
}

// ---------- referral rewards ----------
// Stripe coupons for the referral tiers: 5 paying friends → −30 % forever, 10 → free forever
async function couponFor(percent) {
  const id = `reza_ref_${percent}`;
  try { await stripe("GET", `/coupons/${id}`); }
  catch { await stripe("POST", "/coupons", { id, percent_off: percent, duration: "forever", name: percent === 100 ? "Réza — 10 amies invitées" : `Réza — parrainage −${percent} %` }); }
  return id;
}
// Friends who pay right now (a friend who paid once and left no longer counts)
export async function payingFriends(referrerId) {
  return (await q(`select count(*)::int as n from businesses where doc->>'referredBy' = $1 and doc->'billing'->>'status' in ('active', 'past_due')`, [referrerId]))[0].n;
}
// The tier follows the friends who are still subscribed: 5 → −30 %, 10 → free; it goes away if they leave
export async function refreshTier(referrerId) {
  const paying = await payingFriends(referrerId);
  const tier = paying >= 10 ? 100 : paying >= 5 ? 30 : 0;
  let before = 0;
  const { doc } = await updateDoc(referrerId, (d) => { before = d.refDiscount || 0; d.refDiscount = tier; });
  const b = doc.billing || {};
  if (tier !== before && b.subscription && ["active", "trialing", "past_due"].includes(b.status)) {
    if (tier) await stripe("POST", `/subscriptions/${b.subscription}`, { discounts: [{ coupon: await couponFor(tier) }] });
    else await stripe("DELETE", `/subscriptions/${b.subscription}/discount`).catch(() => {});
  }
  return tier;
}
// A friend paid for the first time: the master who invited her gets a free month (once per friend)
async function rewardReferrer(referrerId) {
  const { doc } = await updateDoc(referrerId, (d) => {
    d.refMonths = (d.refMonths || 0) + 1;
    const live = ["active", "trialing", "past_due"].includes(d.billing?.status);
    if (!live) d.trialDays = (d.trialDays || 21) + 30; // not paying yet: the free period simply gets longer
  });
  const b = doc.billing || {};
  if (["active", "trialing", "past_due"].includes(b.status) && b.customer) {
    const plan = planFor(doc);
    await stripe("POST", `/customers/${b.customer}/balance_transactions`, { amount: -plan.eur * 100, currency: "eur", description: "Réza — 1 mois offert (parrainage)" });
  }
}

// ---------- webhooks ----------
export function validWebhook(raw, header, now = Date.now()) {
  if (!HOOK || !header) return false;
  const parts = Object.fromEntries(header.split(",").map((x) => x.split("=")).filter((x) => x.length === 2).map(([k, v]) => [k.trim(), v.trim()]));
  const sigs = header.split(",").filter((x) => x.trim().startsWith("v1=")).map((x) => x.trim().slice(3));
  const t = Number(parts.t);
  if (!t || Math.abs(now / 1000 - t) > 300 || !sigs.length) return false;
  const want = crypto.createHmac("sha256", HOOK).update(`${t}.${raw}`).digest("hex");
  return sigs.some((s) => s.length === want.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(want)));
}

async function businessFor(obj) {
  const id = obj.metadata?.biz || obj.client_reference_id;
  if (id) return id;
  const rows = await q(`select id from businesses where doc->'billing'->>'customer' = $1 limit 1`, [String(obj.customer || "")]);
  return rows[0]?.id || null;
}
async function saveSubscription(bizId, sub) {
  const item = sub.items?.data?.[0] || {};
  const periodEnd = sub.current_period_end || item.current_period_end || null; // newer API versions keep it on the item
  const paid = ["active", "trialing"].includes(sub.status);
  let wasPastDue = false;
  await updateDoc(bizId, (d) => {
    wasPastDue = d.billing?.status === "past_due";
    d.billing = { ...(d.billing || {}), customer: sub.customer, subscription: sub.id, status: sub.status, plan: planOfPrice(item.price), price: item.price?.lookup_key || null,
      periodEnd: periodEnd ? periodEnd * 1000 : null, cancelAtEnd: !!sub.cancel_at_period_end };
    d.paidUntil = paid && periodEnd ? periodEnd * 1000 + 3 * 864e5 : null; // three days of grace for card retries
  });
  // a renewal failed: tell the master once, in her language, how to fix the card
  if (sub.status === "past_due" && !wasPastDue) sendLifecycle("failed", bizId);
  // the first real payment of an invited master rewards the one who invited her (once)
  if (sub.status === "active") {
    let referrer = null;
    await updateDoc(bizId, (d) => { if (d.referredBy && !d.refRewarded) { d.refRewarded = true; referrer = d.referredBy; } });
    if (referrer) await rewardReferrer(referrer).catch((e) => console.error("[referral]", e.message));
  }
  // any change of an invited master's subscription can move the inviter's tier up or down
  const ref = (await q(`select doc->>'referredBy' as r from businesses where id = $1`, [bizId]))[0]?.r;
  if (ref) await refreshTier(ref).catch((e) => console.error("[referral]", e.message));
}

export async function handleWebhook(event) {
  // "thin" events from Stripe event destinations carry only a link to the object: fetch it
  if (!event.data?.object && event.related_object?.url) {
    const url = String(event.related_object.url).replace(/^\/v1(?=\/)/, "");
    event = { type: event.type, data: { object: await stripe("GET", url) } };
  }
  event = { ...event, type: String(event.type || "").replace(/^v1\./, "") };
  const obj = event.data?.object || {};
  if (event.type === "checkout.session.completed" && obj.mode === "subscription") {
    const biz = await businessFor(obj);
    if (biz && obj.subscription) await saveSubscription(biz, await stripe("GET", `/subscriptions/${obj.subscription}`));
  } else if (/^customer\.subscription\.(created|updated|deleted|paused|resumed)$/.test(event.type)) {
    const biz = await businessFor(obj);
    if (biz) await saveSubscription(biz, obj);
  }
}

// Which payment methods Stripe Checkout may show, straight from the account (for the admin).
export async function stripeDiagnose() {
  if (!KEY) return { configured: false };
  const pick = (m) => m ? { available: m.available, on: m.display_preference?.value, pref: m.display_preference?.preference } : null;
  const out = { configured: true, keyMode: KEY.startsWith("rk_") ? "restricted" : KEY.startsWith("sk_") ? "secret" : "other", live: KEY.includes("_live_") };
  try {
    const cfg = await stripe("GET", "/payment_method_configurations", { limit: 20 });
    out.configurations = cfg.data.map((x) => ({ id: x.id, name: x.name, is_default: x.is_default, active: x.active, parent: x.parent || null, application: x.application || null, card: pick(x.card), apple_pay: pick(x.apple_pay), google_pay: pick(x.google_pay), link: pick(x.link), paypal: pick(x.paypal), sepa_debit: pick(x.sepa_debit) }));
  } catch (e) { out.configurationsError = e.message; }
  try {
    const s = await stripe("GET", "/checkout/sessions", { limit: 3 });
    out.recentSessions = s.data.map((x) => ({ created: new Date(x.created * 1000).toISOString(), mode: x.mode, status: x.status, payment_status: x.payment_status, subscription: x.subscription || null, client_reference_id: x.client_reference_id || null, payment_method_types: x.payment_method_types, locale: x.locale }));
  } catch (e) { out.sessionsError = e.message; }
  try {
    const subs = await stripe("GET", "/subscriptions", { limit: 5, status: "all" });
    out.subscriptions = subs.data.map((x) => ({ id: x.id, status: x.status, created: new Date(x.created * 1000).toISOString(), trial_end: x.trial_end ? new Date(x.trial_end * 1000).toISOString() : null, cancel_at_period_end: x.cancel_at_period_end, biz: x.metadata?.biz || null, price: x.items?.data?.[0]?.price?.lookup_key || null }));
  } catch (e) { out.subscriptionsError = e.message; }
  try {
    const ev = await stripe("GET", "/events", { limit: 10 });
    out.events = ev.data.map((x) => ({ type: x.type, created: new Date(x.created * 1000).toISOString(), pending_webhooks: x.pending_webhooks }));
  } catch (e) { out.eventsError = e.message; }
  try {
    const we = await stripe("GET", "/webhook_endpoints", { limit: 5 });
    out.webhooks = we.data.map((x) => ({ url: x.url, status: x.status, events: x.enabled_events }));
  } catch (e) { out.webhooksError = e.message; }
  try {
    const a = await stripe("GET", "/account");
    out.account = { country: a.country, charges_enabled: a.charges_enabled, details_submitted: a.details_submitted, card_payments: a.capabilities?.card_payments, disabled_reason: a.requirements?.disabled_reason || null, currently_due: a.requirements?.currently_due?.length || 0 };
  } catch (e) { out.accountError = e.message; }
  return out;
}

// Cancel at the end of the paid (or trial) period, or undo that; nothing is charged after a cancel.
export async function setCancelAtEnd(row, cancel) {
  const id = row.doc.billing?.subscription;
  if (!id) return false;
  const sub = await stripe("POST", `/subscriptions/${id}`, { cancel_at_period_end: cancel ? "true" : "false" });
  await saveSubscription(row.id, sub);
  return true;
}

// Read the subscription straight from Stripe (does not depend on the webhook) and keep only the newest live one,
// so a second checkout can never lead to two charges.
export async function refreshFromStripe(row) {
  const customer = row.doc.billing?.customer;
  if (!customer) return null;
  const subs = (await stripe("GET", "/subscriptions", { customer, status: "all", limit: 20 })).data.sort((a, b) => b.created - a.created);
  const live = subs.filter((x) => ["active", "trialing", "past_due"].includes(x.status));
  for (const extra of live.slice(1)) await stripe("DELETE", `/subscriptions/${extra.id}`);
  const keep = live[0] || subs[0];
  if (keep) await saveSubscription(row.id, keep);
  return keep?.status || null;
}
