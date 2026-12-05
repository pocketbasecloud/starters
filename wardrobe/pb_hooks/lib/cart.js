// The cart is a cookie of "variantId_quantity" pairs. It never holds prices:
// prices and stock are read from the database every time.
const COOKIE = "cart";
const MAX_LINES = 30;
const MAX_QUANTITY = 10;
const LINE = /^([a-z0-9]{15})_(\d{1,2})$/;
const ID = /^[a-z0-9]{15}$/;

function secure(e) {
  const appUrl = $app.settings().meta.appURL || "";
  return appUrl.startsWith("https://") || e.request.header.get("X-Forwarded-Proto") === "https";
}

function read(e) {
  let value = "";
  try {
    value = e.request.cookie(COOKIE).value;
  } catch {
    return [];
  }
  const lines = [];
  for (const part of value.split(".").slice(0, MAX_LINES)) {
    const match = LINE.exec(part);
    if (!match) continue;
    const quantity = Math.min(MAX_QUANTITY, Number(match[2]));
    if (quantity > 0 && !lines.some((line) => line.variant === match[1])) lines.push({ variant: match[1], quantity });
  }
  return lines;
}

function write(e, lines) {
  const value = lines.slice(0, MAX_LINES).map((line) => `${line.variant}_${line.quantity}`).join(".");
  e.setCookie({ name: COOKIE, value, path: "/", httpOnly: true, secure: secure(e), sameSite: 2, maxAge: value ? 60 * 60 * 24 * 30 : -1 });
}

// Returns the variant with its product, or null when it can't be sold.
function sellable(variantId) {
  if (!ID.test(variantId || "")) return null;
  try {
    const variant = $app.findRecordById("variants", variantId);
    const product = $app.findRecordById("products", variant.getString("product"));
    return product.getBool("active") ? { variant, product } : null;
  } catch {
    return null;
  }
}

function setQuantity(e, variantId, quantity) {
  const lines = read(e);
  const index = lines.findIndex((line) => line.variant === variantId);
  const wanted = Math.max(0, Math.min(MAX_QUANTITY, Math.floor(Number(quantity) || 0)));
  if (wanted === 0) {
    if (index >= 0) lines.splice(index, 1);
  } else if (index >= 0) {
    lines[index] = { variant: variantId, quantity: wanted };
  } else {
    lines.push({ variant: variantId, quantity: wanted });
  }
  write(e, lines);
  return lines;
}

function quantityOf(e, variantId) {
  const line = read(e).find((item) => item.variant === variantId);
  return line ? line.quantity : 0;
}

function resolve(lines) {
  const resolved = [];
  for (const line of lines) {
    const found = sellable(line.variant);
    if (!found) continue;
    resolved.push({
      variant: found.variant,
      product: found.product,
      quantity: line.quantity,
      price: found.product.getInt("price"),
      stock: found.variant.getInt("stock"),
    });
  }
  return resolved;
}

module.exports = { MAX_QUANTITY, read, write, sellable, setQuantity, quantityOf, resolve, clear: (e) => write(e, []) };
