// Demo mode: with no way to pay set up (no Stripe key, on the server or in /admin, and cash on delivery off)
// the shop still sells, through a checkout page of its own that takes no money, so anyone
// can try the whole purchase. Its orders are flagged `demo`, send no email, and the mode
// ends as soon as a Stripe key is set or cash on delivery is turned on.
// DEMO_CHECKOUT=off keeps such a shop browse-only instead.
const audit = require(`${__hooks}/lib/audit.js`);
const buyers = require(`${__hooks}/lib/buyer.js`);

const ID = /^[a-z0-9]{15}$/;
// The same 31 minutes a Stripe checkout lives.
const EXPIRES_MINUTES = 31;
const SAMPLE_BUYER = buyers.SAMPLE;

function active() {
  const stripe = require(`${__hooks}/lib/stripe.js`);
  if (stripe.configured() || String($os.getenv("DEMO_CHECKOUT") || "").toLowerCase() === "off") return false;
  return !require(`${__hooks}/lib/settings.js`).current().cod;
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

// Reads the buyer's details from the demo checkout form. Returns { buyer } or { problem }.
function buyerFrom(body, countries) {
  return buyers.read(body, countries);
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
    order.set("ship_to", buyers.shipTo(buyer, countries.length > 0));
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
