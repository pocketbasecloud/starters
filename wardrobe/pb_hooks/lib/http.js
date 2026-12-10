// The ways this shop can take an order right now. Card needs a Stripe key (lib/stripe.js) and the owner's
// switch on (/admin → Settings); webhooks and the reconcile job ask stripe.configured() instead,
// so card orders already started still settle after the switch goes off. Cash on delivery needs
// its switch and somewhere to deliver. The demo checkout never runs while a Stripe key is set.
function payments() {
  const settings = require(`${__hooks}/lib/settings.js`);
  const store = settings.current();
  const stripe = require(`${__hooks}/lib/stripe.js`).configured() && !store.stripe_off;
  const cod = store.cod && (store.ship_countries.length === 0 || settings.codCountries(store).length > 0);
  return { stripe, cod, demo: !stripe && !cod && require(`${__hooks}/lib/demo.js`).active() };
}

function checkoutOn() {
  const ways = payments();
  return ways.stripe || ways.cod || ways.demo;
}

function requireCart() {
  if (!checkoutOn()) throw new NotFoundError("The cart is not enabled");
}

// JSON for an htmx trigger header. Browsers read header values as Latin-1, so anything past
// ASCII (an arrow, €, a product name with accents) goes as a \u escape that JSON.parse restores.
function triggerJson(value) {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

// Sends an inline error into the page's error slot instead of the htmx target.
// `field`, when given, is the input the message is about: shop.js moves it under that input.
function refuse(e, status, text, slot, field) {
  const views = require(`${__hooks}/views.js`);
  e.response.header().set("HX-Retarget", slot || "#cart-error");
  e.response.header().set("HX-Reswap", "innerHTML");
  if (field) e.response.header().set("HX-Trigger-After-Settle", triggerJson({ "field-error": { field, message: text } }));
  return e.html(status, views.error(text));
}

// A hidden field people never see; bots fill it in.
function isBot(body) {
  return String((body && body.website) || "").trim() !== "";
}

module.exports = { payments, checkoutOn, requireCart, refuse, isBot, triggerJson };
