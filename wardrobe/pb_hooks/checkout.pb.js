/// <reference path="../pb_data/types.d.ts" />

routerAdd("GET", "/cart", (e) => {
  const http = require(`${__hooks}/lib/http.js`);
  http.requireCart();
  // Stripe's "back" link: end that unpaid checkout so its stock is free again, then show a clean /cart.
  const back = e.request.url.query().get("back");
  if (back) {
    require(`${__hooks}/lib/orders.js`).abandon(back);
    return e.redirect(303, "/cart");
  }
  const views = require(`${__hooks}/views.js`);
  return e.html(200, views.cartPage(e));
});

routerAdd("GET", "/cart/link", (e) => {
  const views = require(`${__hooks}/views.js`);
  return e.html(200, views.cartLink(e));
});

routerAdd("POST", "/cart/items", (e) => {
  const http = require(`${__hooks}/lib/http.js`);
  http.requireCart();
  const views = require(`${__hooks}/views.js`);
  const cart = require(`${__hooks}/lib/cart.js`);
  const body = e.requestInfo().body;
  const slot = "#buy-error";
  const variantId = String(body.variant ?? "");
  if (http.isBot(body)) return e.html(200, "");
  if (!variantId) return http.refuse(e, 422, "Choose a size first.", slot);
  const found = cart.sellable(variantId);
  if (!found) return http.refuse(e, 422, "That option is no longer available.", slot);
  const stock = found.variant.getInt("stock");
  const adding = Math.max(1, Math.min(cart.MAX_QUANTITY, Math.floor(Number(body.quantity) || 1)));
  const wanted = cart.quantityOf(e, variantId) + adding;
  if (stock === 0) return http.refuse(e, 422, "Sorry, that size just sold out.", slot);
  if (wanted > Math.min(stock, cart.MAX_QUANTITY)) {
    const most = Math.min(stock, cart.MAX_QUANTITY);
    const have = cart.quantityOf(e, variantId);
    return http.refuse(e, 422, have > 0 ? `Only ${most} available in this size, and ${have} ${have === 1 ? "is" : "are"} already in your cart.` : `Only ${most} available in this size.`, slot);
  }
  const lines = cart.setQuantity(e, variantId, wanted);
  // "cart-open" makes the page slide the cart drawer open.
  e.response.header().set("HX-Trigger", JSON.stringify({ "cart-changed": true, "cart-open": true }));
  return e.html(200, views.added(found, lines.reduce((sum, line) => sum + line.quantity, 0)));
});

routerAdd("PATCH", "/cart/items/{variant}", (e) => {
  const http = require(`${__hooks}/lib/http.js`);
  http.requireCart();
  const views = require(`${__hooks}/views.js`);
  const cart = require(`${__hooks}/lib/cart.js`);
  const variantId = e.request.pathValue("variant");
  if (!/^[a-z0-9]{15}$/.test(variantId)) throw new BadRequestError("Unknown item");
  const found = cart.sellable(variantId);
  const asked = Math.floor(Number(e.requestInfo().body.quantity) || 0);
  // Never let a buyer ask for more than is on the shelf.
  const quantity = found ? Math.min(asked, found.variant.getInt("stock")) : 0;
  const lines = cart.setQuantity(e, variantId, quantity);
  e.response.header().set("HX-Trigger", "cart-changed");
  if (String(e.requestInfo().body.view || "") === "drawer") return e.html(200, views.cartDrawer(e, lines));
  return e.html(200, views.cartPanel(e, lines));
});

routerAdd("GET", "/cart/drawer", (e) => {
  const http = require(`${__hooks}/lib/http.js`);
  http.requireCart();
  const views = require(`${__hooks}/views.js`);
  return e.html(200, views.cartDrawer(e));
});

// The shop's own checkout page, where a buyer picks card or cash on delivery and, for cash,
// gives a phone and address. Only shown while cash on delivery is on; otherwise the cart
// goes straight to Stripe (or the demo checkout).
routerAdd("GET", "/checkout", (e) => {
  const http = require(`${__hooks}/lib/http.js`);
  http.requireCart();
  const cart = require(`${__hooks}/lib/cart.js`);
  if (!http.payments().cod || cart.resolve(cart.read(e)).length === 0) return e.redirect(303, "/cart");
  const views = require(`${__hooks}/views.js`);
  return e.html(200, views.checkoutPage(e));
});

routerAdd("POST", "/checkout", (e) => {
  const http = require(`${__hooks}/lib/http.js`);
  http.requireCart();
  const cart = require(`${__hooks}/lib/cart.js`);
  const orders = require(`${__hooks}/lib/orders.js`);
  const settings = require(`${__hooks}/lib/settings.js`);
  const stripe = require(`${__hooks}/lib/stripe.js`);
  const body = e.requestInfo().body;
  // The checkout page sends `payment`; the cart and the drawer don't.
  const slot = body.payment === undefined ? "#cart-error" : "#checkout-error";
  if (http.isBot(body)) return e.html(200, "");
  const lines = cart.resolve(cart.read(e));
  if (lines.length === 0) return http.refuse(e, 422, "Your cart is empty.", slot);

  const store = settings.current();
  const ways = http.payments();
  if (String(body.payment || "") === "cod") {
    const instead = ways.stripe ? " Pay by card instead." : "";
    if (!ways.cod) return http.refuse(e, 422, `Cash on delivery isn't offered right now.${instead}`, slot);
    const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
    const cash = settings.codFor(store, subtotal + settings.shippingFor(subtotal, store));
    if (!cash.ok) return http.refuse(e, 422, `${cash.reason}${instead || " Update your cart to place this order."}`, slot);
    const read = require(`${__hooks}/lib/buyer.js`).read(body, settings.codCountries(store), { phone: true, address: true });
    if (read.field === "country" && store.cod_countries.length > 0) return http.refuse(e, 422, `Choose a country where we take cash on delivery.${instead}`, slot, "country");
    if (read.problem) return http.refuse(e, 422, read.problem, slot, read.field);
    const placed = orders.placeCod(lines, store, read.buyer);
    if (placed.shortages.length > 0) return http.refuse(e, 422, `${placed.shortages.join(". ")}. Update your cart and try again.`, slot);
    if (!placed.order) return http.refuse(e, 422, "Your cart is empty.", slot);
    const views = require(`${__hooks}/views.js`);
    const confirmation = views.receiptEmail(placed.order.id);
    if (confirmation) require(`${__hooks}/lib/mail.js`).send($app, confirmation);
    e.response.header().set("HX-Redirect", `/thanks?order=${placed.order.id}`);
    return e.html(200, "");
  }
  if (!ways.stripe && !ways.demo) return http.refuse(e, 422, "Choose cash on delivery to place this order.", slot);

  const demo = ways.demo;
  const reserved = orders.createPending(lines, store, { demo });
  if (reserved.shortages.length > 0) return http.refuse(e, 422, `${reserved.shortages.join(". ")}. Update your cart and try again.`, slot);
  if (!reserved.order) return http.refuse(e, 422, "Your cart is empty.", slot);
  const order = reserved.order;
  if (demo) {
    e.response.header().set("HX-Redirect", `/demo/pay/${order.id}`);
    return e.html(200, "");
  }

  const origin = require(`${__hooks}/lib/origin.js`).siteOrigin(e);
  const params = {
    mode: "payment",
    client_reference_id: order.id,
    metadata: { order_id: order.id },
    // Stripe's minimum; the webhook puts the stock back when it expires.
    expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
    success_url: `${origin}/thanks?order=${order.id}`,
    cancel_url: `${origin}/cart?back=${order.id}`,
    line_items: reserved.lines.map((line) => ({
      quantity: line.quantity,
      price_data: {
        currency: store.currency,
        unit_amount: line.price,
        product_data: {
          name: line.product.getString("name"),
          description: `${line.variant.getString("color")} / ${line.variant.getString("size")}`,
          metadata: { variant: line.variant.id, sku: line.variant.getString("sku") },
        },
      },
    })),
  };
  if (store.ship_countries.length > 0) {
    params.shipping_address_collection = { allowed_countries: store.ship_countries };
    const fee = order.getInt("shipping");
    params.shipping_options = [{
      shipping_rate_data: {
        type: "fixed_amount",
        display_name: fee === 0 ? "Free shipping" : "Standard shipping",
        fixed_amount: { amount: fee, currency: store.currency },
      },
    }];
  }

  let session;
  try {
    session = stripe.createCheckoutSession(params);
  } catch (error) {
    $app.logger().error("stripe checkout failed", "error", String(error), "order", order.id);
    orders.cancel(order.id, "system", `Checkout for order ${orders.number(order)} could not start; stock returned`);
    return http.refuse(e, 502, "Checkout is unavailable right now. Try again in a minute.", slot);
  }
  order.set("stripe_session", String(session.id).slice(0, 255));
  $app.save(order);
  e.response.header().set("HX-Redirect", session.url);
  return e.html(200, "");
});

// Demo mode's stand-in for Stripe Checkout (see lib/demo.js): it takes no money.
routerAdd("GET", "/demo/pay/{order}", (e) => {
  const demo = require(`${__hooks}/lib/demo.js`);
  if (!demo.active()) throw new NotFoundError("Demo checkout is off");
  const views = require(`${__hooks}/views.js`);
  const order = demo.find(e.request.pathValue("order"));
  if (!order) return e.html(404, views.demoEnded(e, "Checkout not found", "This demo checkout doesn't exist."));
  const status = order.getString("status");
  if (status === "paid" || status === "fulfilled") return e.redirect(303, `/thanks?order=${order.id}`);
  if (status === "pending" && demo.expired(order)) demo.end(order, "expired");
  if (status !== "pending" || demo.expired(order)) return e.html(200, views.demoEnded(e, "This checkout has ended", "No payment was taken, and the items went back on the shelf."));
  return e.html(200, views.demoCheckout(e, order));
});

routerAdd("POST", "/demo/pay/{order}", (e) => {
  const demo = require(`${__hooks}/lib/demo.js`);
  if (!demo.active()) throw new NotFoundError("Demo checkout is off");
  const http = require(`${__hooks}/lib/http.js`);
  const settings = require(`${__hooks}/lib/settings.js`);
  const body = e.requestInfo().body;
  const slot = "#pay-error";
  if (http.isBot(body)) return e.html(200, "");
  const order = demo.find(e.request.pathValue("order"));
  if (!order) return http.refuse(e, 422, "This demo checkout doesn't exist.", slot);
  const page = `/demo/pay/${order.id}`;
  // Paid, cancelled or out of time: the checkout page says which.
  if (order.getString("status") !== "pending" || demo.expired(order)) {
    e.response.header().set("HX-Redirect", page);
    return e.html(200, "");
  }
  if (String(body.action || "") === "decline") {
    return http.refuse(e, 422, "Card declined. This button always fails, the way a real card sometimes does. Nothing was charged and your items are still held: pay to finish, or go back to your cart.", slot);
  }
  const store = settings.current();
  const read = demo.buyerFrom(body, store.ship_countries);
  if (read.problem) return http.refuse(e, 422, read.problem, slot, read.field);
  demo.pay(order.id, read.buyer, store.ship_countries);
  e.response.header().set("HX-Redirect", `/thanks?order=${order.id}`);
  return e.html(200, "");
});

routerAdd("POST", "/stripe/webhook", (e) => {
  const orders = require(`${__hooks}/lib/orders.js`);
  const stripe = require(`${__hooks}/lib/stripe.js`);
  const raw = toString(e.request.body);
  const event = stripe.verifiedEvent(raw, e.request.header.get("Stripe-Signature"), $os.getenv("STRIPE_WEBHOOK_SECRET"));
  if (!event) return e.json(400, { message: "Invalid signature" });
  const result = orders.applyStripeEvent(event);
  if (result.outcome === "paid") {
    const views = require(`${__hooks}/views.js`);
    const mail = require(`${__hooks}/lib/mail.js`);
    const receipt = views.receiptEmail(result.orderId);
    if (receipt) mail.send($app, receipt);
  }
  return e.json(200, { received: true, outcome: result.outcome });
});

// If a webhook never arrives, this asks Stripe about stale pending orders and
// either marks them paid or puts their stock back.
cronAdd("reconcile-checkouts", "*/15 * * * *", () => {
  const orders = require(`${__hooks}/lib/orders.js`);
  const views = require(`${__hooks}/views.js`);
  const mail = require(`${__hooks}/lib/mail.js`);
  for (const orderId of orders.reconcile()) {
    const receipt = views.receiptEmail(orderId);
    if (receipt) mail.send($app, receipt);
  }
});
