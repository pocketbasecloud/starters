// Reads data for the owner's admin pages (/admin) and picks a template from views/admin/.
// The page itself is a shell anyone can load; every view below is served only to a
// signed-in superuser (see admin.pb.js).
const http = require(`${__hooks}/lib/http.js`);
const orders = require(`${__hooks}/lib/orders.js`);
const settings = require(`${__hooks}/lib/settings.js`);
const sizes = require(`${__hooks}/lib/sizes.js`);
const prose = require(`${__hooks}/lib/prose.js`);
const { shared } = require(`${__hooks}/views.js`);

const DIR = `${__hooks}/views/admin`;
const PARTIALS = ["order-table.html", "order-detail.html", "product-form.html", "variants.html", "variant-row.html", "photos.html", "categories.html", "settings-form.html", "stripe-setup.html", "notice.html"];
const PER_PAGE = 25;
const STATUS_LABELS = { pending: "Awaiting payment", paid: "Paid", confirmed: "Confirmed", fulfilled: "Fulfilled", cancelled: "Cancelled" };
const ORDER_SEGMENTS = [
  { value: "", label: "All" },
  { value: "toship", label: "To ship" },
  { value: "pending", label: "Awaiting payment" },
  { value: "fulfilled", label: "Fulfilled" },
  { value: "cancelled", label: "Cancelled" },
];
const PAYMENT_FILTERS = [
  { value: "", label: "Any payment" },
  { value: "stripe", label: "Card" },
  { value: "cod", label: "Cash on delivery" },
  { value: "collect", label: "Cash to collect" },
  { value: "demo", label: "Demo" },
];

function render(name, data) {
  const entry = `${name}.html`;
  const files = [entry, ...PARTIALS.filter((file) => file !== entry)].map((file) => `${DIR}/${file}`);
  return $template.loadFiles(...files, `${__hooks}/views/icons.html`, `${__hooks}/views/scripts.html`).render({ site: shared.siteName(), ...data });
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function stamp(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().replace("T", " ");
}

function when(record, field) {
  return record.getDateTime(field).time().format("Jan 2, 2006 15:04 UTC");
}

// Shorter, for table rows: the year only when it isn't this one.
function short(record, field) {
  const time = record.getDateTime(field).time();
  return time.format(time.year() === new Date().getUTCFullYear() ? "Jan 2, 15:04" : "Jan 2, 2006");
}

function sum(where, params) {
  const row = new DynamicModel({ total: 0, count: 0 });
  $app.db().newQuery(`SELECT COALESCE(SUM(total), 0) AS total, COUNT(*) AS count FROM orders WHERE ${where}`).bind(params || {}).one(row);
  return { total: row.total, count: row.count };
}

// Money in: card orders that are paid or shipped, and cash orders whose cash was collected. Demo orders took nothing.
const SOLD = "demo = FALSE AND currency = {:currency} AND ((payment = 'cod' AND collected != '' AND status != 'cancelled') OR (payment != 'cod' AND status IN ('paid', 'fulfilled')))";
const PLACED = "demo = FALSE AND status IN ('paid', 'confirmed', 'fulfilled')";

function delta(now, before) {
  if (!before) return null;
  const change = Math.round(((now - before) / before) * 100);
  return { text: `${change > 0 ? "+" : ""}${change}% vs the 30 days before`, up: change > 0, down: change < 0 };
}

// How the shop takes money, for the admin: `key` says a Stripe secret key is set, on the server
// or in /admin (the Card switch only works then), and `cardOff` that the owner turned card
// checkout off anyway. `secret` and `hook` say where each key comes from ("env", "admin" or "")
// and show it masked; a key is never sent to the page in full.
// `origin` (the site's address) gives the webhook address to paste into Stripe.
function payments(origin) {
  const ways = http.payments();
  const stripe = require(`${__hooks}/lib/stripe.js`);
  const keys = stripe.keys();
  const key = keys.secret.value !== "";
  const smtp = $app.settings().smtp;
  const describe = (found) => ({ from: found.from, mask: stripe.mask(found.value), saved: stripe.mask(found.saved), env: found.from === "env" });
  // Stripe's own pages for the keys and webhooks, in the mode of the key in use (test until there is one).
  const dashboard = stripe.mode() === "live" ? "https://dashboard.stripe.com" : "https://dashboard.stripe.com/test";
  return {
    ...ways,
    key,
    secret: describe(keys.secret),
    hook: describe(keys.webhook),
    cardOff: key && !ways.stripe,
    stripeMode: stripe.mode(),
    webhook: keys.webhook.value !== "",
    connected: key && keys.webhook.value !== "",
    links: { keys: `${dashboard}/apikeys`, webhooks: `${dashboard}/webhooks` },
    events: stripe.WEBHOOK_EVENTS,
    webhookUrl: origin ? `${origin}/stripe/webhook` : "",
    demoOff: String($os.getenv("DEMO_CHECKOUT") || "").toLowerCase() === "off",
    mail: smtp.enabled ? smtp.host : "",
  };
}

// Light rows for order tables: one query for all their items instead of one per order.
function orderRows(records) {
  const counts = {};
  if (records.length > 0) {
    const params = {};
    const clauses = records.map((record, index) => {
      params[`o${index}`] = record.id;
      return `order = {:o${index}}`;
    });
    for (const item of $app.findRecordsByFilter("order_items", clauses.join(" || "), "", 5000, 0, params)) {
      counts[item.getString("order")] = (counts[item.getString("order")] || 0) + item.getInt("quantity");
    }
  }
  return records.map((order) => {
    const status = order.getString("status");
    const cod = orders.isCod(order);
    return {
      id: order.id,
      number: orders.number(order),
      date: short(order, "created"),
      name: order.getString("name"),
      email: order.getString("email"),
      itemsLabel: plural(counts[order.id] || 0, "item"),
      total: settings.money(order.getInt("total"), order.getString("currency")),
      status,
      label: STATUS_LABELS[status] || status,
      tone: shared.STATUS_TONES[status] || "neutral",
      demo: order.getBool("demo"),
      cod,
      collected: cod && order.getString("collected") !== "",
    };
  });
}

function thumbFor(product, photos) {
  const list = shared.productShots(product, photos);
  return list.length > 0 ? list[0].thumb : "";
}

function lowStock(limit) {
  const store = settings.current();
  const records = $app.findRecordsByFilter("variants", "stock <= {:low} && product.active = true", "stock,product,color", limit, 0, { low: store.low_stock });
  const names = {};
  return records.map((variant) => {
    const productId = variant.getString("product");
    if (!(productId in names)) {
      try {
        names[productId] = $app.findRecordById("products", productId).getString("name");
      } catch {
        names[productId] = "";
      }
    }
    const stock = variant.getInt("stock");
    return { product: productId, name: names[productId], option: `${variant.getString("color")} / ${variant.getString("size")}`, hex: shared.safeHex(variant.getString("color_hex")), stock, tone: stock === 0 ? "red" : "orange" };
  });
}

function overview() {
  const store = settings.current();
  const money = (amount) => settings.money(amount, store.currency);
  const sales = sum(`${SOLD} AND created >= {:from}`, { currency: store.currency, from: stamp(30) });
  const before = sum(`${SOLD} AND created >= {:from} AND created < {:to}`, { currency: store.currency, from: stamp(60), to: stamp(30) });
  const week = sum(`${PLACED} AND created >= {:from}`, { from: stamp(7) });
  const today = sum(`${PLACED} AND created >= {:from}`, { from: stamp(1) });
  const toShip = sum("demo = FALSE AND status IN ('paid', 'confirmed')");
  const cash = sum("demo = FALSE AND payment = 'cod' AND collected = '' AND status IN ('confirmed', 'fulfilled') AND currency = {:currency}", { currency: store.currency });
  const demos = sum("demo = TRUE");
  const recent = $app.findRecordsByFilter("orders", "status != 'pending'", "-created", 8, 0);
  const ways = payments();
  return render("overview", {
    title: "Overview",
    metrics: [
      { label: "Sales, last 30 days", value: money(sales.total), note: delta(sales.total, before.total) || { text: plural(sales.count, "paid order") }, href: "/admin/orders" },
      { label: "Orders, last 7 days", value: String(week.count), note: { text: `${today.count} in the last 24 hours` }, href: "/admin/orders" },
      { label: "To ship", value: String(toShip.count), note: { text: toShip.count ? "Paid or cash on delivery" : "Nothing waiting" }, href: "/admin/orders?status=toship" },
      { label: "Cash to collect", value: money(cash.total), note: { text: ways.cod || cash.count ? plural(cash.count, "cash-on-delivery order") : "Cash on delivery is off" }, href: "/admin/orders?payment=collect" },
    ],
    payments: ways,
    demos: demos.count ? plural(demos.count, "demo order") : "",
    recent: orderRows(recent),
    low: lowStock(8),
    lowLevel: store.low_stock,
  });
}

function orderFilter(query) {
  const clauses = [];
  const params = {};
  const status = String(query.status || "");
  if (status === "toship") clauses.push("(status = 'paid' || status = 'confirmed')");
  else if (orders.STATUSES.includes(status)) {
    clauses.push("status = {:status}");
    params.status = status;
  }
  const payment = String(query.payment || "");
  if (payment === "stripe") clauses.push("payment != 'cod' && demo = false");
  else if (payment === "cod") clauses.push("payment = 'cod'");
  else if (payment === "collect") clauses.push("payment = 'cod' && collected = '' && status != 'cancelled'");
  else if (payment === "demo") clauses.push("demo = true");
  const q = String(query.q || "").trim().replace(/^#/, "").slice(0, 100);
  if (q) {
    clauses.push("(id ~ {:id} || email ~ {:q} || name ~ {:q} || phone ~ {:q})");
    params.id = q.toLowerCase();
    params.q = q;
  }
  return { filter: clauses.join(" && "), params, status, payment, q };
}

function orderList(query) {
  const chosen = orderFilter(query);
  const page = Math.max(1, Math.min(1000, Math.floor(Number(query.page) || 1)));
  const records = $app.findRecordsByFilter("orders", chosen.filter, "-created", PER_PAGE + 1, (page - 1) * PER_PAGE, chosen.params);
  const link = (override) => {
    const merged = { status: chosen.status, payment: chosen.payment, q: chosen.q, page: "", ...override };
    const search = Object.entries(merged).filter(([, value]) => value !== "" && value !== 1).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&");
    return `/admin/orders${search ? `?${search}` : ""}`;
  };
  return render("orders", {
    title: "Orders",
    segments: ORDER_SEGMENTS.map((segment) => ({ ...segment, href: link({ status: segment.value }), selected: segment.value === chosen.status })),
    paymentFilters: PAYMENT_FILTERS.map((option) => ({ ...option, selected: option.value === chosen.payment })),
    status: chosen.status,
    q: chosen.q,
    rows: orderRows(records.slice(0, PER_PAGE)),
    page,
    from: records.length ? (page - 1) * PER_PAGE + 1 : 0,
    to: (page - 1) * PER_PAGE + Math.min(records.length, PER_PAGE),
    prev: page > 1 ? link({ page: page - 1 }) : "",
    next: records.length > PER_PAGE ? link({ page: page + 1 }) : "",
    filtered: !!(chosen.status || chosen.payment || chosen.q),
  });
}

function orderRecord(id) {
  if (!/^[a-z0-9]{15}$/.test(id || "")) return null;
  try {
    return $app.findRecordById("orders", id);
  } catch {
    return null;
  }
}

function history(target) {
  return $app.findRecordsByFilter("audit_log", "target = {:target}", "created", 100, 0, { target }).map((entry) => ({
    date: when(entry, "created"),
    actor: entry.getString("actor"),
    detail: entry.getString("detail"),
  }));
}

function orderView(order) {
  const data = shared.orderData(order);
  const status = order.getString("status");
  const intent = order.getString("payment_intent");
  return {
    title: `Order #${data.number}`,
    order: {
      ...data,
      label: STATUS_LABELS[status] || status,
      when: when(order, "created"),
      collectedOn: data.collected ? when(order, "collected") : "",
      statuses: orders.statusesFor(order).map((value) => ({ value, label: STATUS_LABELS[value], selected: value === status })),
      canChange: status !== "pending" && status !== "cancelled",
      stripeUrl: intent && !data.demo ? `https://dashboard.stripe.com/${require(`${__hooks}/lib/stripe.js`).mode() === "test" ? "test/" : ""}payments/${encodeURIComponent(intent)}` : "",
    },
    history: history(`orders/${order.id}`),
  };
}

function orderDetail(id) {
  const order = orderRecord(id);
  if (!order) return null;
  return render("order", orderView(order));
}

function orderPanel(id) {
  const order = orderRecord(id);
  return render("order-detail", orderView(order));
}

function productRows(query) {
  const q = String(query.q || "").trim().slice(0, 100);
  const page = Math.max(1, Math.min(1000, Math.floor(Number(query.page) || 1)));
  const per = 50;
  const records = $app.findRecordsByFilter("products", q ? "name ~ {:q} || slug ~ {:q}" : "", "-active,name", per + 1, (page - 1) * per, { q });
  const shown = records.slice(0, per);
  const ids = shown.map((record) => record.id);
  const photos = shared.colorPhotosFor(ids);
  const stock = {};
  const variants = {};
  if (ids.length > 0) {
    const params = {};
    const clauses = ids.map((id, index) => {
      params[`p${index}`] = id;
      return `product = {:p${index}}`;
    });
    for (const variant of $app.findRecordsByFilter("variants", clauses.join(" || "), "", 10000, 0, params)) {
      const key = variant.getString("product");
      stock[key] = (stock[key] || 0) + variant.getInt("stock");
      variants[key] = (variants[key] || 0) + 1;
    }
  }
  const categories = {};
  for (const category of $app.findRecordsByFilter("categories", "", "sort,name", 200, 0)) categories[category.id] = category.getString("name");
  const store = settings.current();
  return {
    q,
    rows: shown.map((product) => ({
      id: product.id,
      name: product.getString("name"),
      slug: product.getString("slug"),
      category: categories[product.getString("category")] || "",
      price: settings.money(product.getInt("price"), store.currency),
      onSale: product.getInt("compare_at_price") > product.getInt("price"),
      stock: stock[product.id] || 0,
      variantsLabel: plural(variants[product.id] || 0, "variant"),
      active: product.getBool("active"),
      featured: product.getBool("featured"),
      thumb: thumbFor(product, photos[product.id]),
    })),
    prev: page > 1 ? `/admin/products?${q ? `q=${encodeURIComponent(q)}&` : ""}page=${page - 1}` : "",
    next: records.length > per ? `/admin/products?${q ? `q=${encodeURIComponent(q)}&` : ""}page=${page + 1}` : "",
  };
}

function categoryList() {
  const records = $app.findRecordsByFilter("categories", "", "sort,name", 200, 0);
  const counts = {};
  for (const product of $app.findRecordsByFilter("products", "category != ''", "", 10000, 0)) counts[product.getString("category")] = (counts[product.getString("category")] || 0) + 1;
  return {
    categories: records.map((category) => ({ id: category.id, name: category.getString("name"), slug: category.getString("slug"), sort: category.getInt("sort"), productsLabel: plural(counts[category.id] || 0, "product") })),
  };
}

function productList(query) {
  return render("products", { title: "Products", ...productRows(query), ...categoryList() });
}

function productRecord(id) {
  if (!/^[a-z0-9]{15}$/.test(id || "")) return null;
  try {
    return $app.findRecordById("products", id);
  } catch {
    return null;
  }
}

function variantData(product) {
  const records = $app.findRecordsByFilter("variants", "product = {:product}", "created", 1000, 0, { product: product.id });
  const store = settings.current();
  const colorOrder = [];
  for (const variant of records) if (!colorOrder.includes(variant.getString("color"))) colorOrder.push(variant.getString("color"));
  const sorted = [...records].sort((a, b) => colorOrder.indexOf(a.getString("color")) - colorOrder.indexOf(b.getString("color")) || sizes.compare(a.getString("size"), b.getString("size")));
  return sorted.map((variant) => {
    const stock = variant.getInt("stock");
    return {
      id: variant.id,
      color: variant.getString("color"),
      hex: shared.safeHex(variant.getString("color_hex")),
      size: variant.getString("size"),
      sku: variant.getString("sku"),
      stock,
      low: stock > 0 && stock <= store.low_stock,
      out: stock === 0,
    };
  });
}

function variantsView(product) {
  const rows = variantData(product);
  const total = rows.reduce((count, row) => count + row.stock, 0);
  return { product: { id: product.id, name: product.getString("name"), active: product.getBool("active") }, variants: rows, total };
}

function photosView(product) {
  const colors = [...new Set(variantData(product).map((row) => row.color))];
  const byColor = shared.colorPhotosFor([product.id])[product.id] || {};
  const own = product.getStringSlice("images");
  const groups = [{ color: "", label: "All colours", hint: "Used for any colour without photos of its own.", photos: shared.shots(product, own).map((shot, index) => ({ ...shot, file: own[index] })) }];
  const extra = Object.keys(byColor).filter((color) => !colors.includes(color));
  for (const color of [...colors, ...extra]) {
    let files = [];
    try {
      files = $app.findFirstRecordByFilter("color_photos", "product = {:product} && color = {:color}", { product: product.id, color }).getStringSlice("images");
    } catch {}
    groups.push({
      color,
      label: color,
      hint: colors.includes(color) ? "Shown when a buyer picks this colour. The first is also used on product cards." : "No variant has this colour any more.",
      photos: (byColor[color] || []).map((shot, index) => ({ ...shot, file: files[index] })),
    });
  }
  return { product: { id: product.id }, groups: groups.map((group) => ({ ...group, full: group.photos.length >= 6, inputId: `photos-${group.color ? group.color.toLowerCase().replace(/[^a-z0-9]+/g, "-") : "all"}` })) };
}

function productForm(product) {
  const store = settings.current();
  const categories = $app.findRecordsByFilter("categories", "", "sort,name", 200, 0);
  const chosen = product ? product.getString("category") : "";
  const compareAt = product ? product.getInt("compare_at_price") : 0;
  return {
    isNew: !product,
    currency: store.currency.toUpperCase(),
    decimals: !settings.ZERO_DECIMAL.includes(store.currency),
    categories: categories.map((category) => ({ id: category.id, name: category.getString("name"), selected: category.id === chosen })),
    product: product ? {
      id: product.id,
      name: product.getString("name"),
      slug: product.getString("slug"),
      price: settings.toMajor(product.getInt("price"), store.currency),
      compareAt: compareAt > 0 ? settings.toMajor(compareAt, store.currency) : "",
      summary: product.getString("summary"),
      description: proseField(product.getString("description")),
      details: proseField(product.getString("details")),
      featured: product.getBool("featured"),
      active: product.getBool("active"),
    } : { active: false, description: proseField(""), details: proseField("") },
  };
}

function productDetail(id) {
  const product = productRecord(id);
  if (!product) return null;
  const variants = variantsView(product);
  return render("product", {
    title: product.getString("name"),
    form: productForm(product),
    variants,
    photos: photosView(product),
    sellable: variants.variants.some((row) => row.stock > 0),
    history: history(`products/${product.id}`).slice(-20).reverse(),
  });
}

function newProduct() {
  return render("product", { title: "New product", form: productForm(null), isNew: true });
}

// A description for the form: as plain text, or as its HTML when the text form would lose
// something (see lib/prose.js).
function proseField(html) {
  const text = prose.toText(html);
  return text === null ? { text: html, html: true } : { text, html: false };
}

// Currencies the settings form offers; the saved one is added if it isn't here.
const CURRENCIES = [
  ["usd", "US dollar"], ["eur", "Euro"], ["gbp", "British pound"], ["aud", "Australian dollar"], ["cad", "Canadian dollar"],
  ["nzd", "New Zealand dollar"], ["chf", "Swiss franc"], ["sek", "Swedish krona"], ["nok", "Norwegian krone"], ["dkk", "Danish krone"],
  ["jpy", "Japanese yen"], ["krw", "South Korean won"], ["sgd", "Singapore dollar"], ["hkd", "Hong Kong dollar"], ["vnd", "Vietnamese dong"],
];

function settingsView(e) {
  const store = settings.current();
  const known = shared.COUNTRIES;
  const shipTo = Object.keys(known)
    .map((code) => ({ code, name: known[code], on: store.ship_countries.includes(code) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const currencies = CURRENCIES.map(([code, name]) => ({ code, name, label: `${code.toUpperCase()} · ${name}`, selected: code === store.currency }));
  if (!currencies.some((currency) => currency.selected)) currencies.unshift({ code: store.currency, label: store.currency.toUpperCase(), selected: true });
  return {
    site: shared.siteName(),
    store: {
      ...store,
      shippingFee: settings.toMajor(store.shipping_fee, store.currency),
      freeOver: store.free_shipping_over > 0 ? settings.toMajor(store.free_shipping_over, store.currency) : "",
      code: store.currency.toUpperCase(),
    },
    shipTo,
    shipCount: shipTo.filter((country) => country.on).length,
    // Codes the checklist doesn't have, such as MX: kept in the free-text field.
    shipOther: store.ship_countries.filter((code) => !known[code]).join(", "),
    currencies,
    payments: payments(require(`${__hooks}/lib/origin.js`).siteOrigin(e)),
    // Cash on delivery options; amounts as the owner types them, empty for none.
    cod: {
      fee: store.cod_fee > 0 ? settings.toMajor(store.cod_fee, store.currency) : "",
      min: store.cod_min > 0 ? settings.toMajor(store.cod_min, store.currency) : "",
      max: store.cod_max > 0 ? settings.toMajor(store.cod_max, store.currency) : "",
      countries: store.ship_countries.map((code) => ({ code, name: known[code] || code, on: store.cod_countries.includes(code) })),
      count: store.ship_countries.filter((code) => store.cod_countries.includes(code)).length,
    },
  };
}

module.exports = {
  shell(path) {
    return render("shell", { path, assets: require(`${__hooks}/lib/assets.js`).links() });
  },
  overview,
  orderList,
  orderDetail,
  orderPanel,
  productList,
  productDetail,
  newProduct,
  variantRow(variant) {
    const product = $app.findRecordById("products", variant.getString("product"));
    return render("variant-row", variantData(product).find((row) => row.id === variant.id));
  },
  variantsPartial(product) {
    return render("variants", variantsView(product));
  },
  photosPartial(product) {
    return render("photos", photosView(product));
  },
  categoriesPartial() {
    return render("categories", categoryList());
  },
  settingsPage(e) {
    return render("settings", { title: "Settings", ...settingsView(e) });
  },
  settingsPartial(e) {
    return render("settings-form", settingsView(e));
  },
  stripeSetupPartial(e) {
    return render("stripe-setup", settingsView(e));
  },
  notice(text, tone) {
    return render("notice", { text, tone: tone || "negative" });
  },
  productRecord,
};
