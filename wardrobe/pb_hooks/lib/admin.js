// What the owner's admin pages (/admin, superusers only) change: products, their
// variants and photos, categories and the shop settings. Every change is written to
// the audit log under the superuser's email. Order changes live in lib/orders.js.
const audit = require(`${__hooks}/lib/audit.js`);
const settings = require(`${__hooks}/lib/settings.js`);
const prose = require(`${__hooks}/lib/prose.js`);
const { triggerJson } = require(`${__hooks}/lib/http.js`);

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

// A refusal about one field: the admin puts `message` under that field and moves focus to it.
function invalid(field, message) {
  return new BadRequestError(message, { [field]: message });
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
    const field = (/^(?:\w+Error:\s*)?([a-z_]+)(?:\.\d+)?:/.exec(String((error && error.message) || error)) || [])[1];
    throw field ? invalid(field, explain(error)) : new BadRequestError(explain(error));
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

function price(text, label, currency, required, field) {
  const raw = String(text ?? "").trim();
  if (required && raw === "") throw invalid(field, `Enter a ${label.toLowerCase()}, such as ${settings.ZERO_DECIMAL.includes(currency) ? "150000" : "58.00"}.`);
  const amount = settings.toMinor(raw, currency);
  if (amount === null) throw invalid(field, `${label} must be a number, such as ${settings.ZERO_DECIMAL.includes(currency) ? "150000" : "58.00"}.`);
  return amount;
}

// Creates a product (id empty) or updates one from the product form.
function saveProduct(id, body, actor) {
  const currency = settings.current().currency;
  const product = id ? find("products", id, "Product") : new Record($app.findCollectionByNameOrId("products"));
  const name = clean(body.name, 120);
  if (!name) throw invalid("name", "Give the product a name.");
  const slug = slugify(clean(body.slug, 120) || name);
  if (!SLUG.test(slug)) throw invalid("slug", "The web address can only use letters, numbers and dashes.");
  const category = clean(body.category, 15);
  if (category) find("categories", category, "Category");
  product.set("name", name);
  product.set("slug", slug);
  product.set("category", category);
  product.set("price", price(body.price, "Price", currency, true, "price"));
  product.set("compare_at_price", price(body.compare_at_price, "Original price", currency, false, "compare_at_price"));
  // lib/validate.js refuses this too; checked here first so the message lands under the field.
  const compareAt = product.getInt("compare_at_price");
  if (compareAt !== 0 && compareAt <= product.getInt("price")) {
    throw invalid("compare_at_price", "The original price must be higher than the price. Leave it empty when the product isn't on sale.");
  }
  product.set("summary", clean(body.summary, 200));
  // The form sends plain text, or the HTML itself for a description it couldn't show as text.
  for (const name of ["description", "details"]) {
    const value = String(body[name] ?? "").trim();
    product.set(name, body[`${name}_format`] === "html" ? value : prose.toHtml(value));
  }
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
  if (!Number.isInteger(stock) || stock < 0 || stock > 100000) throw invalid("stock", "Stock must be a whole number from 0 to 100000.");
  return stock;
}

// Adds one variant per size for a colour: "S, M, L" makes three.
function addVariants(productId, body, actor) {
  const product = find("products", productId, "Product");
  const color = clean(body.color, 40);
  const swatch = hex(body.color_hex);
  const sizes = [...new Set(String(body.sizes || "").split(/[,;\n]/).map((size) => clean(size, 20)).filter(Boolean))];
  if (!color) throw invalid("color", "Name the colour, such as Navy.");
  if (!swatch) throw invalid("color_hex", "Pick a swatch colour.");
  if (sizes.length === 0) throw invalid("sizes", "List at least one size, such as S, M, L.");
  if (sizes.length > 30) throw invalid("sizes", "Add up to 30 sizes at a time.");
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
  if (!color) throw invalid("color", "Name the colour, such as Navy.");
  if (!size) throw invalid("size", "Give the variant a size, such as M, 32 or One size.");
  if (!swatch) throw invalid("color_hex", "Pick a swatch colour.");
  variant.set("color", color);
  variant.set("size", size);
  variant.set("color_hex", swatch);
  variant.set("sku", clean(body.sku, 64));
  variant.set("stock", stockFrom(body.stock));
  try {
    $app.save(variant);
  } catch (error) {
    const text = String(error);
    throw /unique/i.test(text) ? invalid("size", `This product already has ${color} in ${size}.`) : new BadRequestError(explain(error));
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
  if (!name) throw invalid("name", "Name the category, such as Knitwear.");
  const slug = slugify(clean(body.slug, 60) || name).slice(0, 60);
  if (!SLUG.test(slug)) throw invalid("name", "The web address can only use letters, numbers and dashes.");
  const sort = Number(String(body.sort ?? "").trim() || (id ? category.getInt("sort") : 0));
  if (!Number.isInteger(sort)) throw invalid("sort", "Order must be a whole number.");
  category.set("name", name);
  category.set("slug", slug);
  category.set("sort", sort);
  try {
    $app.save(category);
  } catch (error) {
    throw /unique/i.test(String(error)) ? invalid("name", "Another category already uses this name.") : new BadRequestError(explain(error));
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

// Ship-to countries: the ticked boxes (`ship_countries`, one value or a list) and any codes typed
// in `ship_other`. Countries kept from before stay in their order, since the checkout
// preselects the first; new ones follow.
function countries(body, before) {
  const codesIn = (value) => String(value ?? "").toUpperCase().split(/[^A-Z]+/).filter(Boolean);
  const other = codesIn(body.ship_other);
  const bad = other.filter((code) => code.length !== 2);
  if (bad.length > 0) throw invalid("ship_other", `Use two-letter country codes, such as MX or KR. Not: ${bad.slice(0, 3).join(", ")}.`);
  const ticked = [].concat(body.ship_countries ?? []).flatMap(codesIn).filter((code) => code.length === 2);
  const chosen = new Set([...ticked, ...other]);
  const kept = (before || []).filter((code) => chosen.has(code));
  return [...new Set([...kept, ...chosen])].join(",");
}

// Countries that take cash on delivery: the ticked boxes (`cod_countries`) the shop still ships
// to. None ticked means every ship-to country. If every ticked one was just taken off the
// ship-to list, the owner chooses again rather than cash going everywhere.
function codCountries(body, ship) {
  const ticked = [].concat(body.cod_countries ?? []).map((code) => String(code).toUpperCase()).filter((code) => /^[A-Z]{2}$/.test(code));
  const kept = ship.filter((code) => ticked.includes(code));
  if (ticked.length > 0 && kept.length === 0) {
    throw invalid("cod_countries", "Cash on delivery can only go to countries you ship to. Tick one of them, or none to take cash everywhere you ship.");
  }
  return kept.join(",");
}

// Stripe keys pasted into Settings → Payments. An empty box keeps the saved key, a new one
// replaces it and a ticked "Remove" clears it. A key the server sets (environment variable) has
// no box, and anything sent for it is ignored. A new secret key is checked with Stripe first.
// Returns the payment_keys record to save (null when nothing changed) and lines for the audit
// log, which only ever hold masked keys.
function stripeKeys(body) {
  const stripe = require(`${__hooks}/lib/stripe.js`);
  const keys = stripe.keys();
  let record;
  try {
    record = $app.findFirstRecordByFilter("payment_keys", "id != ''");
  } catch {
    record = new Record($app.findCollectionByNameOrId("payment_keys"));
  }
  const notes = [];
  const secret = String(body.stripe_secret_key ?? "").trim();
  if (secret && keys.secret.from !== "env") {
    if (/^pk_/.test(secret)) throw invalid("stripe_secret_key", "That's the publishable key. Paste the secret key, which starts with sk_test_ or sk_live_.");
    if (!stripe.SECRET_KEY.test(secret)) throw invalid("stripe_secret_key", "That isn't a Stripe secret key. Copy it from Stripe → Developers → API keys: it starts with sk_test_ or sk_live_.");
    const check = stripe.checkKey(secret);
    if (check === "rejected") throw invalid("stripe_secret_key", "Stripe didn't accept this key. Copy the secret key again from Developers → API keys.");
    if (check === "unreachable") throw invalid("stripe_secret_key", "Couldn't reach Stripe to check this key. Try again in a minute.");
    record.set("stripe_secret_key", secret);
    notes.push(`Stripe secret key ${stripe.mask(secret)} saved`);
  } else if (checked(body, "stripe_secret_key_remove") && keys.secret.saved) {
    record.set("stripe_secret_key", "");
    notes.push(`Stripe secret key ${stripe.mask(keys.secret.saved)} removed`);
  }
  const hook = String(body.stripe_webhook_secret ?? "").trim();
  if (hook && keys.webhook.from !== "env") {
    if (!stripe.WEBHOOK_SECRET.test(hook)) throw invalid("stripe_webhook_secret", "That isn't a webhook signing secret. In Stripe → Developers → Webhooks, open this shop's endpoint and reveal its signing secret: it starts with whsec_.");
    record.set("stripe_webhook_secret", hook);
    notes.push(`Stripe webhook secret ${stripe.mask(hook)} saved`);
  } else if (checked(body, "stripe_webhook_secret_remove") && keys.webhook.saved) {
    record.set("stripe_webhook_secret", "");
    notes.push(`Stripe webhook secret ${stripe.mask(keys.webhook.saved)} removed`);
  }
  return { record: notes.length > 0 ? record : null, notes };
}

// "Set up the webhook for me": adds this shop's /stripe/webhook in the owner's Stripe account with the
// saved secret key, and saves the signing secret Stripe returns. Stripe shows a webhook's secret only when
// it is created, so an existing webhook for the same address is left alone and the owner pastes its secret.
function setupWebhook(origin, actor) {
  const stripe = require(`${__hooks}/lib/stripe.js`);
  const keys = stripe.keys();
  if (!keys.secret.value) throw new BadRequestError("Add your Stripe secret key in step 1 first.");
  if (keys.webhook.from === "env") throw new BadRequestError("The webhook signing secret is set on the server (STRIPE_WEBHOOK_SECRET), so there's nothing to set up here.");
  const url = `${origin}/stripe/webhook`;
  const friendly = (error) => {
    const status = error.stripeStatus || 0;
    const said = String(error.stripeMessage || "").replace(/\s+$/, "");
    if (status === 401) return "Stripe didn't accept the saved secret key. Paste it again in step 1.";
    if (status === 403) return "This key isn't allowed to add webhooks (a restricted key?). Use your standard secret key, or set the webhook up by hand below.";
    if (status >= 400 && status < 500) return `Stripe didn't add the webhook: ${said} Stripe needs the shop's public address, ${url}, which must be reachable from the internet${stripe.mode() === "live" ? " over https" : ""}.`;
    return "Couldn't reach Stripe. Try again in a minute.";
  };
  let existing;
  try {
    existing = stripe.findWebhook(url);
  } catch (error) {
    throw new BadRequestError(friendly(error));
  }
  if (existing) throw new BadRequestError(`Stripe already has a webhook for ${url}, and only Stripe can show its signing secret. Open it in Stripe, reveal the signing secret and paste it under "Set it up by hand". Or delete it in Stripe and press this button again.`);
  let endpoint;
  try {
    endpoint = stripe.createWebhook(url);
  } catch (error) {
    throw new BadRequestError(friendly(error));
  }
  let record;
  try {
    record = $app.findFirstRecordByFilter("payment_keys", "id != ''");
  } catch {
    record = new Record($app.findCollectionByNameOrId("payment_keys"));
  }
  record.set("stripe_webhook_secret", endpoint.secret);
  save($app, record);
  audit.record($app, { actor, action: "stripe.webhook_added", target: `payment_keys/${record.id}`, detail: `Stripe webhook ${endpoint.id} added for ${url}; webhook secret ${stripe.mask(endpoint.secret)} saved` });
}

function saveSettings(body, actor) {
  const record = $app.findFirstRecordByFilter("settings", "id != ''");
  const currency = clean(body.currency, 3).toLowerCase();
  if (!/^[a-z]{3}$/.test(currency)) throw invalid("currency", "Currency is a three-letter code, such as usd, eur or vnd.");
  const lowStock = Number(String(body.low_stock ?? "").trim() || 0);
  if (!Number.isInteger(lowStock) || lowStock < 0 || lowStock > 1000) throw invalid("low_stock", "Low stock must be a whole number from 0 to 1000.");
  const site = clean(body.site, 100);
  if (!site) throw invalid("site", "Give the shop a name.");
  record.set("currency", currency);
  record.set("tagline", clean(body.tagline, 200));
  record.set("shipping_note", clean(body.shipping_note, 200));
  record.set("shipping_fee", price(body.shipping_fee, "Shipping fee", currency, false, "shipping_fee"));
  record.set("free_shipping_over", price(body.free_shipping_over, "Free shipping threshold", currency, false, "free_shipping_over"));
  const ship = countries(body, settings.current().ship_countries);
  record.set("ship_countries", ship);
  record.set("low_stock", lowStock);
  // The Card switch is disabled (and not sent) without a Stripe key: leave it as it was.
  if (require(`${__hooks}/lib/stripe.js`).configured()) record.set("stripe_off", !checked(body, "stripe"));
  record.set("cod", checked(body, "cod"));
  record.set("cod_fee", price(body.cod_fee, "Cash fee", currency, false, "cod_fee"));
  const codMin = price(body.cod_min, "Smallest order", currency, false, "cod_min");
  const codMax = price(body.cod_max, "Largest order", currency, false, "cod_max");
  if (codMin > 0 && codMax > 0 && codMax < codMin) {
    throw invalid("cod_max", `The largest order can't be less than the smallest (${settings.money(codMin, currency)}). Leave it empty for no limit.`);
  }
  record.set("cod_min", codMin);
  record.set("cod_max", codMax);
  record.set("cod_countries", codCountries(body, ship ? ship.split(",") : []));
  record.set("cod_note", clean(body.cod_note, 300));
  // Last, so Stripe is only asked about a key once everything else is valid.
  const keyChange = stripeKeys(body);
  save($app, record);
  if (keyChange.record) save($app, keyChange.record);
  const app = $app.settings();
  if (app.meta.appName !== site) {
    app.meta.appName = site;
    $app.save(app);
  }
  audit.record($app, { actor, action: "settings.updated", target: `settings/${record.id}`, detail: [`Shop settings saved; card ${!require(`${__hooks}/lib/stripe.js`).configured() ? "not set up" : record.getBool("stripe_off") ? "off" : "on"}, cash on delivery ${record.getBool("cod") ? "on" : "off"}`, ...keyChange.notes].join("; ") });
}

// Answers a failed change: the reason goes into the form's error slot (`slot`) with a 422,
// and, when it is about one field, the admin moves it under that field. A missing record
// stays a 404, and anything unexpected is logged and shown plainly.
function refuse(e, slot, error) {
  const status = Number(error && error.status) || 0;
  if (status === 404) throw error;
  let text = status === 400 ? String(error.message || "").trim() : "";
  if (!text) {
    $app.logger().error("admin change failed", "path", e.request.url.path, "error", String(error));
    text = "That didn't save. Try again.";
  }
  const field = status === 400 && error.data ? Object.keys(error.data)[0] || "" : "";
  const adminViews = require(`${__hooks}/admin-views.js`);
  e.response.header().set("HX-Retarget", slot);
  e.response.header().set("HX-Reswap", "innerHTML");
  if (field) e.response.header().set("HX-Trigger-After-Settle", triggerJson({ "field-error": { field, message: text } }));
  return e.html(422, adminViews.notice(text, "negative"));
}

// Answers a change that worked: the admin shows `text` in a toast once the page has updated.
// `events` are more HX-Trigger events for the page, such as { "admin-photos": productId }.
function done(e, text, events) {
  if (events && Object.keys(events).length > 0) e.response.header().set("HX-Trigger", triggerJson(events));
  if (text) e.response.header().set("HX-Trigger-After-Settle", triggerJson({ "admin-toast": text }));
}

module.exports = { refuse, done, slugify, explain, saveProduct, deleteProduct, addVariants, updateVariant, deleteVariant, addPhotos, changePhoto, saveCategory, deleteCategory, saveSettings, setupWebhook };
