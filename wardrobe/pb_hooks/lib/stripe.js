const TOLERANCE_SECONDS = 300;

// Keys come from the server's environment first (STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET), then
// from what the owner saved in /admin → Settings (the payment_keys collection, superusers only).
// Never log a key or send one to a page: show mask() instead.
const ENV = { secret: "STRIPE_SECRET_KEY", webhook: "STRIPE_WEBHOOK_SECRET" };
const FIELDS = { secret: "stripe_secret_key", webhook: "stripe_webhook_secret" };

function savedKeys() {
  try {
    return $app.findFirstRecordByFilter("payment_keys", "id != ''");
  } catch {
    return null;
  }
}

// { value, from: "env" | "admin" | "", saved }: `saved` is what /admin holds, even when the server's wins.
function source(name) {
  const record = savedKeys();
  const saved = record ? record.getString(FIELDS[name]) : "";
  const env = $os.getenv(ENV[name]);
  if (env) return { value: env, from: "env", saved };
  return { value: saved, from: saved ? "admin" : "", saved };
}

function keys() {
  return { secret: source("secret"), webhook: source("webhook") };
}

function secretKey() {
  return source("secret").value;
}

function webhookSecret() {
  return source("webhook").value;
}

// "test" or "live" for the key in use, "" without one.
function mode() {
  const key = secretKey();
  return !key ? "" : /_test_/.test(key) ? "test" : "live";
}

// "sk_test_…4242": enough to tell keys apart, never enough to use one.
function mask(value) {
  if (!value) return "";
  const prefix = (/^(?:sk|rk)_(?:test|live)_|^whsec_/.exec(value) || [""])[0];
  return `${prefix}…${value.slice(-4)}`;
}

const SECRET_KEY = /^(sk|rk)_(test|live)_[A-Za-z0-9]{8,}$/;
const WEBHOOK_SECRET = /^whsec_\S{8,}$/;

// Asks Stripe whether it takes `key`: "ok", "rejected" (wrong or revoked key) or "unreachable".
// A restricted key without balance access still authenticates, so only a 401 is a wrong key.
function checkKey(key) {
  let response;
  try {
    response = $http.send({ url: `${apiUrl()}/v1/balance`, method: "GET", headers: { "Authorization": `Bearer ${key}` }, timeout: 15 });
  } catch {
    return "unreachable";
  }
  if (response.statusCode === 401) return "rejected";
  if (response.statusCode >= 500 || response.statusCode === 0) return "unreachable";
  return "ok";
}

function apiUrl() {
  return ($os.getenv("STRIPE_API_URL") || "https://api.stripe.com").replace(/\/$/, "");
}

function configured() {
  return secretKey() !== "";
}

// Stripe takes form encoding: { a: { b: [x] } } becomes a[b][0]=x.
function encode(value, prefix, pairs) {
  if (value === null || value === undefined) return pairs;
  if (typeof value === "object") {
    for (const [key, child] of Object.entries(value)) encode(child, prefix ? `${prefix}[${key}]` : key, pairs);
    return pairs;
  }
  pairs.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(value))}`);
  return pairs;
}

function call(method, path, params) {
  const response = $http.send({
    url: `${apiUrl()}${path}`,
    method,
    body: params ? encode(params, "", []).join("&") : "",
    headers: {
      "Authorization": `Bearer ${secretKey()}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    timeout: 20,
  });
  if (response.statusCode >= 400 || !response.json) {
    const message = response.json && response.json.error ? response.json.error.message : `status ${response.statusCode}`;
    const error = new Error(`Stripe refused ${method} ${path}: ${message}`);
    error.stripeMessage = message;
    error.stripeStatus = response.statusCode;
    throw error;
  }
  return response.json;
}

// The events /stripe/webhook handles (checkout.pb.js). A webhook in Stripe must send all four.
const WEBHOOK_EVENTS = ["checkout.session.completed", "checkout.session.expired", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed"];

// The webhook Stripe already has for `url`, or null. Stripe lists only those in the key's mode (test or live).
function findWebhook(url) {
  const list = call("GET", "/v1/webhook_endpoints?limit=100");
  return (list.data || []).find((endpoint) => endpoint.url === url) || null;
}

// Adds the shop's webhook in Stripe. Stripe returns its signing secret this once only.
function createWebhook(url) {
  const endpoint = call("POST", "/v1/webhook_endpoints", { url, enabled_events: WEBHOOK_EVENTS, description: "Online shop: confirms card orders" });
  if (!endpoint.secret) throw new Error("Stripe returned a webhook without its signing secret");
  return endpoint;
}

function createCheckoutSession(params) {
  const session = call("POST", "/v1/checkout/sessions", params);
  if (!session.url || !session.id) throw new Error("Stripe returned a checkout without a URL");
  return session;
}

function sessionPath(id) {
  if (!/^cs_[A-Za-z0-9_]+$/.test(id || "")) throw new Error("Not a checkout session id");
  return `/v1/checkout/sessions/${id}`;
}

function getSession(id) {
  return call("GET", sessionPath(id));
}

function expireSession(id) {
  return call("POST", `${sessionPath(id)}/expire`);
}

function verifiedEvent(raw, header, secret) {
  if (!secret || !header) return null;
  const parts = header.split(",").map((part) => part.trim().split("="));
  const timestamp = Number((parts.find(([key]) => key === "t") || [])[1]);
  const signatures = parts.filter(([key]) => key === "v1").map(([, value]) => value || "");
  if (!timestamp || signatures.length === 0) return null;
  if (Math.abs(Date.now() / 1000 - timestamp) > TOLERANCE_SECONDS) return null;
  const expected = $security.hs256(`${timestamp}.${raw}`, secret);
  if (!signatures.some((signature) => $security.equal(signature, expected))) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

module.exports = { configured, keys, secretKey, webhookSecret, mode, mask, checkKey, SECRET_KEY, WEBHOOK_SECRET, WEBHOOK_EVENTS, findWebhook, createWebhook, createCheckoutSession, getSession, expireSession, verifiedEvent };
