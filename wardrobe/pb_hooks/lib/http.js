// The ways this shop can take an order right now.
function payments() {
  const stripe = require(`${__hooks}/lib/stripe.js`).configured();
  const cod = require(`${__hooks}/lib/settings.js`).current().cod;
  return { stripe, cod, demo: !stripe && !cod && require(`${__hooks}/lib/demo.js`).active() };
}

function checkoutOn() {
  const ways = payments();
  return ways.stripe || ways.cod || ways.demo;
}

function requireCart() {
  if (!checkoutOn()) throw new NotFoundError("The cart is not enabled");
}

// Sends an inline error into the page's error slot instead of the htmx target.
function refuse(e, status, text, slot) {
  const views = require(`${__hooks}/views.js`);
  e.response.header().set("HX-Retarget", slot || "#cart-error");
  e.response.header().set("HX-Reswap", "innerHTML");
  return e.html(status, views.error(text));
}

// A hidden field people never see; bots fill it in.
function isBot(body) {
  return String((body && body.website) || "").trim() !== "";
}

module.exports = { payments, checkoutOn, requireCart, refuse, isBot };
