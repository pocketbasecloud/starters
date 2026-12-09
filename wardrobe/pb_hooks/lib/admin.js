// What the owner's admin pages (/admin, superusers only) change: products, their
// variants and photos, categories and the shop settings. Every change is written to
// the audit log under the superuser's email. Order changes live in lib/orders.js.
const audit = require(`${__hooks}/lib/audit.js`);
const settings = require(`${__hooks}/lib/settings.js`);

const ID = /^[a-z0-9]{15}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LABELS = {
  name: "Name",
  slug: "Web address",
  category: "Category",
  price: "Price",
  compare_at_price: "Original price",
  summary: "Short summary",
  color: "Colour",
  color_hex: "Swatch",
  size: "Size",
  sku: "SKU",
  stock: "Stock",
  images: "Photos",
  currency: "Currency",
  ship_countries: "Ship-to countries",
};

function clean(value, max) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function slugify(text) {
  return String(text || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
}

function checked(body, name) {
  const value = body[name];
  return value === true || value === "on" || value === "true" || value === "1";
}

// Turns a failed save into one sentence for the owner, such as "Web address: Value must be unique."
function explain(error) {
  const text = String((error && error.message) || error || "").replace(/^(Error|ValidationError|BadRequestError):\s*/i, "");
  const parts = text.split(/;\s*/).filter(Boolean).map((part) => {
    const match = /^([a-z_]+)(?:\.\d+)?:\s*(.+)$/.exec(part.trim());
    if (!match) return part.trim();
    const message = match[2].replace(/\.$/, "");
    if (match[1] === "slug" && /unique/i.test(message)) return "Another product already uses this web address";
    if (match[1] === "images" && /max|select/i.test(message)) return "A product or colour can have up to 6 photos";
    if (match[1] === "images") return `Photos: ${message}. Use JPEG, PNG, WebP or AVIF files up to 5 MB`;
    return `${LABELS[match[1]] || match[1]}: ${message}`;
  });
  const sentence = parts.join(". ") || "That didn't save. Check the fields and try again";
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function save(app, record) {
  try {
    app.save(record);
  } catch (error) {
    throw new BadRequestError(explain(error));
  }
}

function find(collection, id, what) {
  if (!ID.test(id || "")) throw new NotFoundError(`${what} not found`);
  try {
    return $app.findRecordById(collection, id);
  } catch {
    throw new NotFoundError(`${what} not found`);
  }
}

function price(text, label, currency, required) {
  const raw = String(text ?? "").trim();
  if (required && raw === "") throw new BadRequestError(`Enter a ${label.toLowerCase()}, such as ${settings.ZERO_DECIMAL.includes(currency) ? "150000" : "58.00"}.`);
  const amount = settings.toMinor(raw, currency);
  if (amount === null) throw new BadRequestError(`${label} must be a number, such as ${settings.ZERO_DECIMAL.includes(currency) ? "150000" : "58.00"}.`);
  return amount;
}

// Creates a product (id empty) or updates one from the product form.
function saveProduct(id, body, actor) {
  const currency = settings.current().currency;
  const product = id ? find("products", id, "Product") : new Record($app.findCollectionByNameOrId("products"));
  const name = clean(body.name, 120);
  if (!name) throw new BadRequestError("Give the product a name.");
  const slug = slugify(clean(body.slug, 120) || name);
  if (!SLUG.test(slug)) throw new BadRequestError("The web address can only use letters, numbers and dashes.");
  const category = clean(body.category, 15);
  if (category) find("categories", category, "Category");
  product.set("name", name);
  product.set("slug", slug);
  product.set("category", category);
  product.set("price", price(body.price, "Price", currency, true));
  product.set("compare_at_price", price(body.compare_at_price, "Original price", currency, false));
  product.set("summary", clean(body.summary, 200));
  product.set("description", String(body.description ?? "").trim());
  product.set("details", String(body.details ?? "").trim());
  product.set("featured", checked(body, "featured"));
  product.set("active", checked(body, "active"));
  save($app, product);
  audit.record($app, { actor, action: id ? "product.updated" : "product.created", target: `products/${product.id}`, detail: `${id ? "Updated" : "Created"} ${name}` });
  return product;
}

function deleteProduct(id, actor) {
  const product = find("products", id, "Product");
  const name = product.getString("name");
  // Past orders keep their item names, sizes and prices; only the link to the product goes.
  $app.delete(product);
  audit.record($app, { actor, action: "product.deleted", target: `products/${id}`, detail: `Deleted ${name}` });
}

function hex(value) {
  const text = clean(value, 7).toLowerCase();
  return /^#[0-9a-f]{6}$/.test(text) ? text : "";
}

function stockFrom(value) {
  const stock = Number(String(value ?? "").trim() || 0);
  if (!Number.isInteger(stock) || stock < 0 || stock > 100000) throw new BadRequestError("Stock must be a whole number from 0 to 100000.");
  return stock;
}

// Adds one variant per size for a colour: "S, M, L" makes three.
function addVariants(productId, body, actor) {
  const product = find("products", productId, "Product");
  const color = clean(body.color, 40);
  const swatch = hex(body.color_hex);
  const sizes = [...new Set(String(body.sizes || "").split(/[,;\n]/).map((size) => clean(size, 20)).filter(Boolean))];
  if (!color) throw new BadRequestError("Name the colour, such as Navy.");
  if (!swatch) throw new BadRequestError("Pick a swatch colour.");
  if (sizes.length === 0) throw new BadRequestError("List at least one size, such as S, M, L.");
  if (sizes.length > 30) throw new BadRequestError("Add up to 30 sizes at a time.");
  const stock = stockFrom(body.stock);
  const existing = $app.findRecordsByFilter("variants", "product = {:product} && color = {:color}", "", 500, 0, { product: product.id, color });
  const taken = existing.map((variant) => variant.getString("size").toLowerCase());
  const added = [];
  const skipped = [];
  $app.runInTransaction((txApp) => {
    const collection = txApp.findCollectionByNameOrId("variants");
    for (const size of sizes) {
      if (taken.includes(size.toLowerCase())) {
        skipped.push(size);
        continue;
      }
      const variant = new Record(collection);
      variant.set("product", product.id);
      variant.set("color", color);
      variant.set("color_hex", swatch);
      variant.set("size", size);
      variant.set("stock", stock);
      save(txApp, variant);
      added.push(variant.getString("size"));
    }
    if (added.length > 0) audit.record(txApp, { actor, action: "variants.added", target: `products/${product.id}`, detail: `${product.getString("name")}: added ${color} in ${added.join(", ")} (stock ${stock} each)` });
  });
  return { added, skipped };
}

function updateVariant(id, body, actor) {
  const variant = find("variants", id, "Variant");
  const before = `${variant.getString("color")} / ${variant.getString("size")}, stock ${variant.getInt("stock")}`;
  const color = clean(body.color, 40);
  const size = clean(body.size, 20);
  const swatch = hex(body.color_hex);
  if (!color) throw new BadRequestError("Name the colour, such as Navy.");
  if (!size) throw new BadRequestError("Give the variant a size, such as M, 32 or One size.");
  if (!swatch) throw new BadRequestError("Pick a swatch colour.");
  variant.set("color", color);
  variant.set("size", size);
  variant.set("color_hex", swatch);
  variant.set("sku", clean(body.sku, 64));
  variant.set("stock", stockFrom(body.stock));
  try {
    $app.save(variant);
  } catch (error) {
    const text = String(error);
    throw new BadRequestError(/unique/i.test(text) ? `This product already has ${color} in ${size}.` : explain(error));
  }
  const after = `${variant.getString("color")} / ${variant.getString("size")}, stock ${variant.getInt("stock")}`;
  if (before !== after) audit.record($app, { actor, action: "variant.updated", target: `variants/${variant.id}`, detail: `${variant.getString("sku")}: ${before} → ${after}` });
  return variant;
}

function deleteVariant(id, actor) {
  const variant = find("variants", id, "Variant");
  const productId = variant.getString("product");
  $app.delete(variant);
  audit.record($app, { actor, action: "variant.deleted", target: `products/${productId}`, detail: `Deleted ${variant.getString("sku") || `${variant.getString("color")} / ${variant.getString("size")}`}` });
  return productId;
}

// Photos live on the product ("All colours") or on a color_photos record per colour,
// which the shop shows when a buyer picks that colour.
function photoRecord(product, color, create) {
  if (!color) return product;
  try {
    return $app.findFirstRecordByFilter("color_photos", "product = {:product} && color = {:color}", { product: product.id, color });
  } catch {
    if (!create) throw new NotFoundError("No photos for that colour");
    const record = new Record($app.findCollectionByNameOrId("color_photos"));
    record.set("product", product.id);
    record.set("color", color);
    return record;
  }
}

function addPhotos(productId, color, files, actor) {
  const product = find("products", productId, "Product");
  const name = clean(color, 40);
  if (!files || files.length === 0) throw new BadRequestError("Choose one or more photos to upload.");
  const record = photoRecord(product, name, true);
  if (record.getStringSlice("images").length + files.length > 6) throw new BadRequestError(`${name || "All colours"} can have up to 6 photos. Remove one first.`);
  record.set("images+", files);
  save($app, record);
  audit.record($app, { actor, action: "photos.added", target: `products/${product.id}`, detail: `${product.getString("name")}${name ? ` (${name})` : ""}: added ${files.length} photo${files.length === 1 ? "" : "s"}` });
}

function changePhoto(productId, color, file, change, actor) {
  const product = find("products", productId, "Product");
  const name = clean(color, 40);
  const record = photoRecord(product, name, false);
  const files = record.getStringSlice("images");
  if (!files.includes(file)) throw new NotFoundError("Photo not found");
  if (change === "remove") {
    record.set("images-", [file]);
    if (record.id !== product.id && files.length === 1) $app.delete(record);
    else save($app, record);
  } else {
    record.set("images", [file, ...files.filter((other) => other !== file)]);
    save($app, record);
  }
  audit.record($app, { actor, action: change === "remove" ? "photo.removed" : "photo.cover", target: `products/${product.id}`, detail: `${product.getString("name")}${name ? ` (${name})` : ""}: ${change === "remove" ? "removed a photo" : "chose the first photo"}` });
}

function saveCategory(id, body, actor) {
  const category = id ? find("categories", id, "Category") : new Record($app.findCollectionByNameOrId("categories"));
  const name = clean(body.name, 60);
  if (!name) throw new BadRequestError("Name the category, such as Knitwear.");
  const slug = slugify(clean(body.slug, 60) || name).slice(0, 60);
  if (!SLUG.test(slug)) throw new BadRequestError("The web address can only use letters, numbers and dashes.");
  const sort = Number(String(body.sort ?? "").trim() || (id ? category.getInt("sort") : 0));
  if (!Number.isInteger(sort)) throw new BadRequestError("Order must be a whole number.");
  category.set("name", name);
  category.set("slug", slug);
  category.set("sort", sort);
  try {
    $app.save(category);
  } catch (error) {
    throw new BadRequestError(/unique/i.test(String(error)) ? "Another category already uses this web address." : explain(error));
  }
  audit.record($app, { actor, action: id ? "category.updated" : "category.created", target: `categories/${category.id}`, detail: `${id ? "Updated" : "Created"} category ${name}` });
  return category;
}

function deleteCategory(id, actor) {
  const category = find("categories", id, "Category");
  // Its products stay, without a category.
  $app.delete(category);
  audit.record($app, { actor, action: "category.deleted", target: `categories/${id}`, detail: `Deleted category ${category.getString("name")}` });
}

function countries(text) {
  const codes = String(text || "").toUpperCase().split(/[^A-Z]+/).filter(Boolean);
  const bad = codes.filter((code) => code.length !== 2);
  if (bad.length > 0) throw new BadRequestError(`Use two-letter country codes, such as US, GB or VN. Not: ${bad.slice(0, 3).join(", ")}.`);
  return [...new Set(codes)].join(",");
}

function saveSettings(body, actor) {
  const record = $app.findFirstRecordByFilter("settings", "id != ''");
  const currency = clean(body.currency, 3).toLowerCase();
  if (!/^[a-z]{3}$/.test(currency)) throw new BadRequestError("Currency is a three-letter code, such as usd, eur or vnd.");
  const lowStock = Number(String(body.low_stock ?? "").trim() || 0);
  if (!Number.isInteger(lowStock) || lowStock < 0 || lowStock > 1000) throw new BadRequestError("Low stock must be a whole number from 0 to 1000.");
  const site = clean(body.site, 100);
  if (!site) throw new BadRequestError("Give the shop a name.");
  record.set("currency", currency);
  record.set("tagline", clean(body.tagline, 200));
  record.set("shipping_note", clean(body.shipping_note, 200));
  record.set("shipping_fee", price(body.shipping_fee, "Shipping fee", currency, false));
  record.set("free_shipping_over", price(body.free_shipping_over, "Free shipping threshold", currency, false));
  record.set("ship_countries", countries(body.ship_countries));
  record.set("low_stock", lowStock);
  record.set("cod", checked(body, "cod"));
  save($app, record);
  const app = $app.settings();
  if (app.meta.appName !== site) {
    app.meta.appName = site;
    $app.save(app);
  }
  audit.record($app, { actor, action: "settings.updated", target: `settings/${record.id}`, detail: `Shop settings saved; cash on delivery ${record.getBool("cod") ? "on" : "off"}` });
}

// Answers a failed change: the reason goes into the form's error slot (`slot`) with a 422.
// A missing record stays a 404, and anything unexpected is logged and shown plainly.
function refuse(e, slot, error) {
  const status = Number(error && error.status) || 0;
  if (status === 404) throw error;
  let text = status === 400 ? String(error.message || "").trim() : "";
  if (!text) {
    $app.logger().error("admin change failed", "path", e.request.url.path, "error", String(error));
    text = "That didn't save. Try again.";
  }
  const adminViews = require(`${__hooks}/admin-views.js`);
  e.response.header().set("HX-Retarget", slot);
  e.response.header().set("HX-Reswap", "innerHTML");
  return e.html(422, adminViews.notice(text, "negative"));
}

module.exports = { refuse, slugify, explain, saveProduct, deleteProduct, addVariants, updateVariant, deleteVariant, addPhotos, changePhoto, saveCategory, deleteCategory, saveSettings };
