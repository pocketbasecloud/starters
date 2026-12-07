const SYMBOLS = { usd: "$", eur: "€", gbp: "£", aud: "A$", cad: "C$", jpy: "¥", vnd: "₫" };
const ZERO_DECIMAL = ["jpy", "krw", "vnd"];
const DEFAULTS = { currency: "usd", tagline: "", shipping_note: "", shipping_fee: 0, free_shipping_over: 0, ship_countries: [], low_stock: 3 };

function current() {
  try {
    const record = $app.findFirstRecordByFilter("settings", "id != ''");
    return {
      currency: record.getString("currency") || DEFAULTS.currency,
      tagline: record.getString("tagline"),
      shipping_note: record.getString("shipping_note"),
      shipping_fee: record.getInt("shipping_fee"),
      free_shipping_over: record.getInt("free_shipping_over"),
      ship_countries: record.getString("ship_countries").split(",").filter((code) => /^[A-Z]{2}$/.test(code)),
      low_stock: record.getInt("low_stock"),
    };
  } catch {
    return DEFAULTS;
  }
}

// With no ship-to countries, Stripe collects no address and charges no shipping, so the shop charges none either.
function flatFee(store) {
  return store.ship_countries.length > 0 ? store.shipping_fee : 0;
}

function shippingFor(subtotal, store) {
  if (store.free_shipping_over > 0 && subtotal >= store.free_shipping_over) return 0;
  return flatFee(store);
}

function money(amount, currency) {
  const code = (currency || DEFAULTS.currency).toLowerCase();
  const symbol = SYMBOLS[code] ?? `${code.toUpperCase()} `;
  const thousands = (value) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (ZERO_DECIMAL.includes(code)) return code === "vnd" ? `${thousands(amount)}${symbol}` : `${symbol}${thousands(amount)}`;
  return `${symbol}${thousands(Math.floor(amount / 100))}.${String(amount % 100).padStart(2, "0")}`;
}

module.exports = { current, flatFee, shippingFor, money };
