const SYMBOLS = { usd: "$", eur: "€", gbp: "£", aud: "A$", cad: "C$", jpy: "¥", vnd: "₫" };
const ZERO_DECIMAL = ["jpy", "krw", "vnd"];
const DEFAULTS = { currency: "usd", tagline: "", shipping_note: "", shipping_fee: 0, free_shipping_over: 0, ship_countries: [], low_stock: 3, cod: false };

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
      cod: record.getBool("cod"),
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

// Turns what the owner typed ("58", "58.00", "1,250.50", or "150.000" for VND) into minor units.
// Returns null when it isn't a price.
function toMinor(text, currency) {
  const code = (currency || DEFAULTS.currency).toLowerCase();
  const value = String(text ?? "").replace(/[\s,$€£¥₫]/g, "");
  if (value === "") return 0;
  if (ZERO_DECIMAL.includes(code)) {
    const whole = value.replace(/\./g, "");
    return /^\d{1,12}$/.test(whole) ? Number(whole) : null;
  }
  const match = /^(\d{1,10})(?:\.(\d{0,2}))?$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
}

// The other way, for a form field: 5800 → "58.00".
function toMajor(amount, currency) {
  const code = (currency || DEFAULTS.currency).toLowerCase();
  if (ZERO_DECIMAL.includes(code)) return String(amount);
  return `${Math.floor(amount / 100)}.${String(amount % 100).padStart(2, "0")}`;
}

module.exports = { current, flatFee, shippingFor, money, toMinor, toMajor, ZERO_DECIMAL };
