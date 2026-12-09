// Demo mode: with no STRIPE_SECRET_KEY the shop still sells, through a checkout page
// of its own that takes no money, so anyone can try the whole purchase. Its orders are
// flagged `demo`, send no email, and the mode ends as soon as a Stripe key is set.
// DEMO_CHECKOUT=off keeps a shop without a key browse-only instead.
const audit = require(`${__hooks}/lib/audit.js`);

const ID = /^[a-z0-9]{15}$/;
// The same 31 minutes a Stripe checkout lives.
const EXPIRES_MINUTES = 31;
const SAMPLE_BUYER = { name: "Alex Demo", email: "alex@example.com", line1: "1 Sample Street", city: "Springfield", postal_code: "12345" };

function active() {
  const stripe = require(`${__hooks}/lib/stripe.js`);
  return !stripe.configured() && String($os.getenv("DEMO_CHECKOUT") || "").toLowerCase() !== "off";
}

function expired(order) {
  return Date.now() - new Date(order.getString("created").replace(" ", "T")).getTime() > EXPIRES_MINUTES * 60 * 1000;
}

// The pending demo order a checkout page is for, or null.
function find(orderId) {
  if (!ID.test(orderId || "")) return null;
  try {
    const order = $app.findRecordById("orders", orderId);
    return order.getBool("demo") ? order : null;
  } catch {
    return null;
  }
}

function clean(value, max) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

// Reads the buyer's details from the demo checkout form. Returns { buyer } or { problem }.
function buyerFrom(body, countries) {
  const buyer = {
    name: clean(body.name, 200),
    email: clean(body.email, 254).toLowerCase(),
    line1: clean(body.line1, 200),
    city: clean(body.city, 100),
    postal_code: clean(body.postal_code, 20),
    country: clean(body.country, 2).toUpperCase(),
  };
  if (!buyer.name) return { problem: "Enter a name." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyer.email)) return { problem: "Enter an email address, such as alex@example.com." };
  if (countries.length > 0) {
    if (!buyer.line1 || !buyer.city) return { problem: "Enter a street and city to ship to." };
    if (!countries.includes(buyer.country)) return { problem: "Choose a country we ship to." };
  }
  return { buyer };
}

function shipTo(buyer, countries) {
  if (countries.length === 0) return "";
  return clean([buyer.name, buyer.line1, [buyer.city, buyer.postal_code].filter(Boolean).join(" "), buyer.country].filter(Boolean).join(", "), 600);
}

// Marks a pending demo order paid. No customer record and no email: nobody paid.
function pay(orderId, buyer, countries) {
  const orders = require(`${__hooks}/lib/orders.js`);
  let paid = false;
  $app.runInTransaction((txApp) => {
    let order;
    try {
      order = txApp.findRecordById("orders", orderId);
    } catch {
      return;
    }
    if (!order.getBool("demo") || order.getString("status") !== "pending") return;
    order.set("email", buyer.email);
    order.set("name", buyer.name);
    order.set("ship_to", shipTo(buyer, countries));
    order.set("status", "paid");
    txApp.save(order);
    audit.record(txApp, { actor: "demo", action: "order.paid", target: `orders/${order.id}`, detail: `Demo order ${orders.number(order)} paid; no money was taken` });
    paid = true;
  });
  return paid;
}

// Ends a pending demo checkout and puts its stock back.
function end(order, reason) {
  const orders = require(`${__hooks}/lib/orders.js`);
  orders.cancel(order.id, "demo", `Demo checkout for order ${orders.number(order)} ${reason}; stock returned`);
}

module.exports = { active, expired, find, buyerFrom, pay, end, SAMPLE_BUYER, EXPIRES_MINUTES };
