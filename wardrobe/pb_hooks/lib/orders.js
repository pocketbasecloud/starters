const audit = require(`${__hooks}/lib/audit.js`);

const STATUSES = ["pending", "paid", "confirmed", "fulfilled", "cancelled"];
// What staff can move an order to, by how it is paid. A card order is "paid" once Stripe says so;
// a cash-on-delivery order is "confirmed" until it ships, and its cash is tracked on its own (`collected`).
const STAFF_STATUSES = ["paid", "fulfilled", "cancelled"];
const COD_STATUSES = ["confirmed", "fulfilled", "cancelled"];
const ID = /^[a-z0-9]{15}$/;
// Stripe lets a checkout live for at least 30 minutes; after this the cron reconciles it.
const STALE_MINUTES = 45;

function number(order) {
  return order.id.slice(0, 6).toUpperCase();
}

function label(variant) {
  return `${variant.getString("color")} / ${variant.getString("size")}`;
}

function isCod(order) {
  return order.getString("payment") === "cod";
}

function statusesFor(order) {
  return isCod(order) ? COD_STATUSES : STAFF_STATUSES;
}

// Reserves stock and creates an order in one transaction, so two buyers can never take
// the last shirt at the same time. `prepare(txApp, order)` sets the order's status and
// details before it is saved, and `placed(txApp, order)`, if given, runs once it is.
// Returns { order, lines } or { shortages }.
function reserve(lines, store, prepare, placed) {
  const settings = require(`${__hooks}/lib/settings.js`);
  let result = { order: null, shortages: [] };
  $app.runInTransaction((txApp) => {
    const fresh = [];
    for (const line of lines) {
      let variant;
      let product;
      try {
        variant = txApp.findRecordById("variants", line.variant.id);
        product = txApp.findRecordById("products", variant.getString("product"));
      } catch {
        result.shortages.push(`${line.product.getString("name")} is no longer available`);
        continue;
      }
      const stock = variant.getInt("stock");
      if (!product.getBool("active") || stock < line.quantity) {
        const left = product.getBool("active") ? stock : 0;
        result.shortages.push(left > 0
          ? `Only ${left} left of ${product.getString("name")} in ${label(variant)}`
          : `${product.getString("name")} in ${label(variant)} just sold out`);
        continue;
      }
      fresh.push({ variant, product, quantity: line.quantity, price: product.getInt("price") });
    }
    if (result.shortages.length > 0 || fresh.length === 0) return;

    const subtotal = fresh.reduce((sum, line) => sum + line.price * line.quantity, 0);
    const shipping = settings.shippingFor(subtotal, store);
    const order = new Record(txApp.findCollectionByNameOrId("orders"));
    order.set("currency", store.currency);
    order.set("subtotal", subtotal);
    order.set("shipping", shipping);
    order.set("total", subtotal + shipping);
    prepare(txApp, order);
    txApp.save(order);

    const items = txApp.findCollectionByNameOrId("order_items");
    for (const line of fresh) {
      line.variant.set("stock", line.variant.getInt("stock") - line.quantity);
      txApp.save(line.variant);
      const item = new Record(items);
      item.set("order", order.id);
      item.set("product", line.product.id);
      item.set("variant", line.variant.id);
      item.set("name", line.product.getString("name"));
      item.set("color", line.variant.getString("color"));
      item.set("size", line.variant.getString("size"));
      item.set("sku", line.variant.getString("sku"));
      item.set("price", line.price);
      item.set("quantity", line.quantity);
      txApp.save(item);
    }
    if (placed) placed(txApp, order);
    result.order = order;
    result.lines = fresh;
  });
  return result;
}

// A card checkout: the order waits as "pending" while the buyer pays on Stripe.
// A demo order (see lib/demo.js) is flagged in the same transaction.
function createPending(lines, store, options) {
  return reserve(lines, store, (txApp, order) => {
    order.set("status", "pending");
    order.set("payment", "stripe");
    if (options && options.demo) order.set("demo", true);
  });
}

// Cash on delivery: the order is placed at once ("confirmed") and its stock stays held
// until it ships or is cancelled. Nothing is paid yet; see collect(). The shop's cash fee,
// if any, is added to the total.
function placeCod(lines, store, buyer) {
  const buyers = require(`${__hooks}/lib/buyer.js`);
  return reserve(lines, store, (txApp, order) => {
    const fee = Math.max(0, store.cod_fee || 0);
    order.set("cod_fee", fee);
    order.set("total", order.getInt("total") + fee);
    order.set("status", "confirmed");
    order.set("payment", "cod");
    order.set("customer", upsertCustomer(txApp, buyer.email, buyer.name).id);
    order.set("email", buyer.email);
    order.set("name", buyer.name);
    order.set("phone", buyer.phone);
    order.set("ship_to", buyers.shipTo(buyer, true));
  }, (txApp, order) => {
    audit.record(txApp, { actor: buyer.email, action: "order.placed", target: `orders/${order.id}`, detail: `Order ${number(order)} placed, cash on delivery` });
  });
}

function itemsOf(app, order) {
  return app.findRecordsByFilter("order_items", "order = {:order}", "name,size", 100, 0, { order: order.id });
}

// Puts reserved stock back on the shelf, once.
function releaseStock(txApp, order) {
  if (order.getBool("stock_released")) return;
  for (const item of itemsOf(txApp, order)) {
    const variantId = item.getString("variant");
    if (!variantId) continue;
    try {
      const variant = txApp.findRecordById("variants", variantId);
      variant.set("stock", variant.getInt("stock") + item.getInt("quantity"));
      txApp.save(variant);
    } catch {}
  }
  order.set("stock_released", true);
  txApp.save(order);
}

// Takes stock again for an order whose reservation was released, never below zero.
function retakeStock(txApp, order) {
  if (!order.getBool("stock_released")) return [];
  const short = [];
  for (const item of itemsOf(txApp, order)) {
    const variantId = item.getString("variant");
    if (!variantId) continue;
    try {
      const variant = txApp.findRecordById("variants", variantId);
      const left = variant.getInt("stock") - item.getInt("quantity");
      if (left < 0) short.push(`${item.getString("name")} ${item.getString("color")} / ${item.getString("size")}`);
      variant.set("stock", Math.max(0, left));
      txApp.save(variant);
    } catch {}
  }
  order.set("stock_released", false);
  return short;
}

function cancel(orderId, actor, detail) {
  $app.runInTransaction((txApp) => {
    let order;
    try {
      order = txApp.findRecordById("orders", orderId);
    } catch {
      return;
    }
    if (order.getString("status") !== "pending") return;
    order.set("status", "cancelled");
    txApp.save(order);
    releaseStock(txApp, order);
    audit.record(txApp, { actor, action: "order.cancelled", target: `orders/${order.id}`, detail: detail || `Order ${number(order)} cancelled` });
  });
}

function upsertCustomer(txApp, email, name) {
  try {
    const existing = txApp.findFirstRecordByData("customers", "email", email);
    if (name && !existing.getString("name")) {
      existing.set("name", name);
      txApp.save(existing);
    }
    return existing;
  } catch {
    const customer = new Record(txApp.findCollectionByNameOrId("customers"));
    customer.set("email", email);
    customer.set("name", name);
    txApp.save(customer);
    return customer;
  }
}

function sessionOrder(txApp, session) {
  const orderId = String((session.metadata && session.metadata.order_id) || session.client_reference_id || "");
  if (!ID.test(orderId)) return null;
  try {
    const order = txApp.findRecordById("orders", orderId);
    return order.getString("stripe_session") === session.id ? order : null;
  } catch {
    return null;
  }
}

function clean(value, max) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

// Newer Stripe API versions put the address under collected_information.
function shipTo(session) {
  const details = (session.collected_information && session.collected_information.shipping_details) || session.shipping_details;
  if (!details || !details.address) return "";
  const a = details.address;
  const city = [a.city, a.state, a.postal_code].filter(Boolean).join(" ");
  return clean([details.name, a.line1, a.line2, city, a.country].filter(Boolean).join(", "), 600);
}

function markPaid(txApp, order, session) {
  const details = session.customer_details || {};
  const email = clean(details.email, 254).toLowerCase();
  const name = clean(details.name, 200);
  if (email) {
    order.set("customer", upsertCustomer(txApp, email, name).id);
    order.set("email", email);
  }
  if (name) order.set("name", name);
  const total = Number(session.amount_total);
  const shipping = Number(session.total_details && session.total_details.amount_shipping);
  if (Number.isInteger(total) && total >= 0) order.set("total", total);
  if (Number.isInteger(shipping) && shipping >= 0) order.set("shipping", shipping);
  order.set("ship_to", shipTo(session));
  order.set("payment_intent", clean(session.payment_intent, 255));
  const wasCancelled = order.getString("status") === "cancelled";
  const short = retakeStock(txApp, order);
  order.set("status", "paid");
  txApp.save(order);
  const note = wasCancelled ? ` after its checkout was cancelled${short.length ? `; oversold: ${short.join(", ")}` : ""}` : "";
  audit.record(txApp, { actor: "stripe", action: "order.paid", target: `orders/${order.id}`, detail: `Order ${number(order)} paid${note}` });
}

// Applies a verified Stripe event. Forged, stale or repeated events change nothing.
function applyStripeEvent(event) {
  const session = event && event.data && event.data.object;
  if (!session || session.object !== "checkout.session") return { outcome: "ignored" };
  let result = { outcome: "ignored" };
  $app.runInTransaction((txApp) => {
    const order = sessionOrder(txApp, session);
    if (!order) return;
    const status = order.getString("status");
    const paid = (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") && session.payment_status === "paid";
    if (paid && (status === "pending" || status === "cancelled")) {
      markPaid(txApp, order, session);
      result = { outcome: "paid", orderId: order.id };
      return;
    }
    const failed = event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed";
    if (failed && status === "pending") {
      order.set("status", "cancelled");
      txApp.save(order);
      releaseStock(txApp, order);
      audit.record(txApp, { actor: "stripe", action: "order.expired", target: `orders/${order.id}`, detail: `Checkout for order ${number(order)} ended without payment; stock returned` });
      result = { outcome: "cancelled", orderId: order.id };
    }
  });
  return result;
}

// The buyer came back from Stripe without paying: end that checkout now, so its stock
// goes back on the shelf at once instead of when the session times out.
function abandon(orderId) {
  if (!ID.test(orderId || "")) return;
  let order;
  try {
    order = $app.findRecordById("orders", orderId);
  } catch {
    return;
  }
  if (order.getString("status") !== "pending") return;
  if (order.getBool("demo")) {
    cancel(order.id, "demo", `Demo checkout for order ${number(order)} left from its back link; stock returned`);
    return;
  }
  const sessionId = order.getString("stripe_session");
  if (!sessionId) return;
  try {
    // Stripe only expires a session that is still open, so a paid order is never cancelled here.
    const stripe = require(`${__hooks}/lib/stripe.js`);
    const session = stripe.expireSession(sessionId);
    if (session.status === "expired") applyStripeEvent({ type: "checkout.session.expired", data: { object: session } });
  } catch (error) {
    $app.logger().warn("abandon checkout failed", "order", order.id, "error", String(error));
  }
}

function staleCutoff() {
  return new Date(Date.now() - STALE_MINUTES * 60 * 1000).toISOString().replace("T", " ");
}

// Safety net for a webhook that never arrived: asks Stripe about every stale pending order.
function reconcile() {
  const stripe = require(`${__hooks}/lib/stripe.js`);
  const stale = $app.findRecordsByFilter("orders", "status = 'pending' && created < {:cutoff}", "created", 50, 0, { cutoff: staleCutoff() });
  const paid = [];
  for (const order of stale) {
    const sessionId = order.getString("stripe_session");
    if (!sessionId) {
      const demo = order.getBool("demo");
      cancel(order.id, demo ? "demo" : "system", demo ? `Demo checkout for order ${number(order)} expired; stock returned` : `Order ${number(order)} never reached Stripe; stock returned`);
      continue;
    }
    if (!stripe.configured()) continue;
    try {
      let session = stripe.getSession(sessionId);
      if (session.status === "open") session = stripe.expireSession(sessionId);
      const type = session.status === "complete" ? "checkout.session.completed" : session.status === "expired" ? "checkout.session.expired" : "";
      if (!type) continue;
      const result = applyStripeEvent({ type, data: { object: session } });
      if (result.outcome === "paid") paid.push(result.orderId);
    } catch (error) {
      $app.logger().warn("reconcile failed", "order", order.id, "error", String(error));
    }
  }
  return paid;
}

// Errors are collected inside the transaction and thrown after it, so the API sees a clean 400/404.
function setStatus(orderId, status, actor) {
  if (!STATUSES.includes(status) || status === "pending") throw new BadRequestError("Choose paid, confirmed, fulfilled or cancelled");
  if (!ID.test(orderId || "")) throw new NotFoundError("Order not found");
  let problem = "";
  let missing = false;
  $app.runInTransaction((txApp) => {
    let order;
    try {
      order = txApp.findRecordById("orders", orderId);
    } catch {
      missing = true;
      return;
    }
    const previous = order.getString("status");
    if (previous === status) return;
    // Return nothing from the transaction callback: a returned string is not an error and breaks the request.
    if (previous === "pending") {
      problem = "This order has not been paid yet";
      return;
    }
    if (previous === "cancelled") {
      problem = "A cancelled order stays cancelled";
      return;
    }
    if (!statusesFor(order).includes(status)) {
      problem = isCod(order) ? "A cash-on-delivery order is confirmed, fulfilled or cancelled. Mark its cash collected instead." : "A card order is paid, fulfilled or cancelled";
      return;
    }
    order.set("status", status);
    txApp.save(order);
    let detail = `Order ${number(order)}: ${previous} → ${status}`;
    if (status === "cancelled") {
      // Stock goes back only if the order hadn't shipped; a parcel that comes back is restocked by hand.
      if (previous === "fulfilled") detail += ". It had shipped, so its stock wasn't returned: restock it if the parcel comes back.";
      else {
        releaseStock(txApp, order);
        detail += "; stock returned.";
      }
      if (order.getBool("demo")) detail += " A demo order took no money, so there is nothing to refund.";
      else if (isCod(order)) detail += order.getString("collected") ? " Its cash was collected: give it back to the buyer." : " No cash was collected.";
      else detail += " Refund the payment in Stripe.";
    }
    audit.record(txApp, { actor, action: `order.${status}`, target: `orders/${order.id}`, detail });
  });
  if (missing) throw new NotFoundError("Order not found");
  if (problem) throw new BadRequestError(problem);
  return $app.findRecordById("orders", orderId);
}

// Records that the courier handed over the cash for a cash-on-delivery order, or undoes it.
function collect(orderId, collected, actor) {
  if (!ID.test(orderId || "")) throw new NotFoundError("Order not found");
  let problem = "";
  let missing = false;
  $app.runInTransaction((txApp) => {
    let order;
    try {
      order = txApp.findRecordById("orders", orderId);
    } catch {
      missing = true;
      return;
    }
    if (!isCod(order)) {
      problem = "Only a cash-on-delivery order has cash to collect";
      return;
    }
    if (order.getString("status") === "cancelled") {
      problem = "This order was cancelled";
      return;
    }
    if (!!order.getString("collected") === collected) return;
    order.set("collected", collected ? new DateTime() : "");
    txApp.save(order);
    audit.record(txApp, {
      actor,
      action: collected ? "order.collected" : "order.uncollected",
      target: `orders/${order.id}`,
      detail: collected
        ? `Cash for order ${number(order)} collected`
        : `Order ${number(order)}: cash marked as not collected`,
    });
  });
  if (missing) throw new NotFoundError("Order not found");
  if (problem) throw new BadRequestError(problem);
  return $app.findRecordById("orders", orderId);
}

function setStock(variantId, value, actor) {
  if (!ID.test(variantId || "")) throw new NotFoundError("Variant not found");
  const stock = Number(value);
  if (String(value).trim() === "" || !Number.isInteger(stock) || stock < 0 || stock > 100000) {
    throw new BadRequestError("Stock must be a whole number from 0 to 100000");
  }
  let missing = false;
  $app.runInTransaction((txApp) => {
    let variant;
    try {
      variant = txApp.findRecordById("variants", variantId);
    } catch {
      missing = true;
      return;
    }
    const previous = variant.getInt("stock");
    if (previous === stock) return;
    variant.set("stock", stock);
    txApp.save(variant);
    audit.record(txApp, { actor, action: "stock.set", target: `variants/${variant.id}`, detail: `${variant.getString("sku") || label(variant)}: ${previous} → ${stock}` });
  });
  if (missing) throw new NotFoundError("Variant not found");
  return $app.findRecordById("variants", variantId);
}

module.exports = { STATUSES, STAFF_STATUSES, COD_STATUSES, number, isCod, statusesFor, itemsOf, createPending, placeCod, cancel, abandon, applyStripeEvent, reconcile, setStatus, collect, setStock };
