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

routerAdd("POST", "/checkout", (e) => {
  const http = require(`${__hooks}/lib/http.js`);
  http.requireCart();
  const cart = require(`${__hooks}/lib/cart.js`);
  const orders = require(`${__hooks}/lib/orders.js`);
  const settings = require(`${__hooks}/lib/settings.js`);
  const stripe = require(`${__hooks}/lib/stripe.js`);
  if (http.isBot(e.requestInfo().body)) return e.html(200, "");
  const lines = cart.resolve(cart.read(e));
  if (lines.length === 0) return http.refuse(e, 422, "Your cart is empty.");

  const store = settings.current();
  const reserved = orders.createPending(lines, store);
  if (reserved.shortages.length > 0) return http.refuse(e, 422, `${reserved.shortages.join(". ")}. Update your cart and try again.`);
  if (!reserved.order) return http.refuse(e, 422, "Your cart is empty.");
  const order = reserved.order;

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
    return http.refuse(e, 502, "Checkout is unavailable right now. Try again in a minute.");
  }
  order.set("stripe_session", String(session.id).slice(0, 255));
  $app.save(order);
  e.response.header().set("HX-Redirect", session.url);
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
