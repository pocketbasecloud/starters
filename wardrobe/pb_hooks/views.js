const cart = require(`${__hooks}/lib/cart.js`);
const demo = require(`${__hooks}/lib/demo.js`);
const http = require(`${__hooks}/lib/http.js`);
const orders = require(`${__hooks}/lib/orders.js`);
const settings = require(`${__hooks}/lib/settings.js`);
const sizes = require(`${__hooks}/lib/sizes.js`);
const assets = require(`${__hooks}/lib/assets.js`);

const VIEWS = `${__hooks}/views`;
const PARTIALS = [
  "partials/catalog.html",
  "partials/product-card.html",
  "partials/tile.html",
  "partials/picker.html",
  "partials/added.html",
  "partials/honeypot.html",
  "partials/cart-link.html",
  "partials/cart-panel.html",
  "partials/order-status.html",
  "partials/order-rows.html",
  "partials/order-row.html",
  "partials/stock-rows.html",
  "partials/stock-row.html",
  "partials/error.html",
  "partials/gallery.html",
  "partials/cart-drawer.html",
  "partials/free-shipping.html",
  "partials/newsletter.html",
  "partials/promises.html",
  "icons.html",
  "scripts.html",
];
const LIMIT = 60;
const SORTS = {
  featured: ["Featured", "-featured,-created"],
  newest: ["Newest", "-created"],
  "price-asc": ["Price: low to high", "price,name"],
  "price-desc": ["Price: high to low", "-price,name"],
};
const MAX_SWATCHES = 5;
const FALLBACK_HEX = "#d9d4cc";
const STATUS_POLLS = 60;
const STATUS_TONES = { pending: "neutral", paid: "green", confirmed: "green", fulfilled: "blue", cancelled: "neutral" };
// Names for the checkout's country list; any other code shows as itself.
const COUNTRIES = { AU: "Australia", AT: "Austria", BE: "Belgium", CA: "Canada", CH: "Switzerland", DE: "Germany", DK: "Denmark", ES: "Spain", FI: "Finland", FR: "France", GB: "United Kingdom", IE: "Ireland", IT: "Italy", JP: "Japan", NL: "Netherlands", NO: "Norway", NZ: "New Zealand", PT: "Portugal", SE: "Sweden", SG: "Singapore", US: "United States", VN: "Vietnam" };
const POLICY_LINKS = [
  { slug: "shipping", name: "Shipping" },
  { slug: "returns", name: "Returns & exchanges" },
  { slug: "size-guide", name: "Size guide" },
  { slug: "privacy", name: "Privacy" },
];

function siteName() {
  return $app.settings().meta.appName || "Wardrobe";
}

function render(files, data) {
  return $template.loadFiles(...files.map((file) => `${VIEWS}/${file}`)).render(data);
}

function fragment(name, data) {
  const entry = `partials/${name}.html`;
  return render([entry, ...PARTIALS.filter((file) => file !== entry)], data);
}

function money(cents) {
  return settings.money(cents, settings.current().currency);
}

function safeHex(value) {
  return /^#[0-9a-fA-F]{6}$/.test(value || "") ? value.toLowerCase() : FALLBACK_HEX;
}

// PocketBase turns WebP photos into PNG thumbnails, which are several times larger than the photo
// itself: a 58 KB WebP becomes a 224 KB card and a 620 KB product photo. So a WebP photo that is
// already small is sent as it is, at every size; it is then also one file in the browser's
// cache instead of three. Bigger WebP photos and other formats keep their thumbnails.
const SMALL_PHOTO = 250 * 1024;
const HERO_IMAGE = "/samples/hero.webp";

// Size in bytes of a stored file, kept in the app store (shared by all hook workers). File names
// are unique and never reused, so a size never goes stale. -1 when it can't be read (not kept,
// so the next page tries again).
function storedSize(record, file) {
  const key = `wardrobe.size.${record.baseFilesPath()}/${file}`;
  const store = $app.store();
  if (store.has(key)) return store.get(key);
  let size = -1;
  let fs = null;
  try {
    fs = $app.newFilesystem();
    size = Number(fs.attributes(`${record.baseFilesPath()}/${file}`).size);
  } catch {
    size = -1;
  } finally {
    if (fs) fs.close();
  }
  if (size >= 0) store.set(key, size);
  return size;
}

function imageUrl(record, file, thumb) {
  const url = `/api/files/${record.collection().id}/${record.id}/${encodeURIComponent(file)}`;
  if (/\.webp$/i.test(file)) {
    const size = storedSize(record, file);
    if (size > 0 && size <= SMALL_PHOTO) return url;
  }
  return `${url}?thumb=${thumb}`;
}

function shots(record, files) {
  return files.map((file, index) => ({
    number: index + 1,
    small: imageUrl(record, file, "600x750"),
    large: imageUrl(record, file, "1200x1500"),
    thumb: imageUrl(record, file, "160x200"),
  }));
}

// Photos per colour (color_photos), grouped by product id, then by colour name.
function colorPhotosFor(productIds) {
  const grouped = {};
  if (productIds.length === 0) return grouped;
  const params = {};
  const clauses = productIds.map((id, index) => {
    params[`p${index}`] = id;
    return `product = {:p${index}}`;
  });
  let records = [];
  try {
    records = $app.findRecordsByFilter("color_photos", clauses.join(" || "), "", 2000, 0, params);
  } catch {
    return grouped;
  }
  for (const record of records) {
    const files = record.getStringSlice("images");
    if (files.length === 0) continue;
    const key = record.getString("product");
    (grouped[key] = grouped[key] || {})[record.getString("color")] = shots(record, files);
  }
  return grouped;
}

function productShots(record, photos, colorName) {
  if (photos && colorName && photos[colorName]) return photos[colorName];
  const own = shots(record, record.getStringSlice("images"));
  if (own.length > 0) return own;
  const first = photos ? Object.values(photos)[0] : null;
  return first || [];
}

// All variants of the given products, grouped by product id, in a stable order.
function variantsFor(productIds) {
  const grouped = {};
  if (productIds.length === 0) return grouped;
  const params = {};
  const clauses = productIds.map((id, index) => {
    params[`p${index}`] = id;
    return `product = {:p${index}}`;
  });
  const records = $app.findRecordsByFilter("variants", clauses.join(" || "), "created", 5000, 0, params);
  for (const variant of records) {
    const key = variant.getString("product");
    (grouped[key] = grouped[key] || []).push(variant);
  }
  return grouped;
}

function colorsOf(variants) {
  const colors = [];
  for (const variant of variants) {
    const name = variant.getString("color");
    let color = colors.find((item) => item.name === name);
    if (!color) {
      color = { name, hex: safeHex(variant.getString("color_hex")), stock: 0 };
      colors.push(color);
    }
    color.stock += variant.getInt("stock");
  }
  return colors;
}

function card(record, variants, photos) {
  const name = record.getString("name");
  const price = record.getInt("price");
  const compareAt = record.getInt("compare_at_price");
  const colors = colorsOf(variants || []);
  const inStock = colors.reduce((sum, color) => sum + color.stock, 0);
  const gallery = productShots(record, photos, colors.length > 0 ? colors[0].name : "");
  let hover = gallery.length > 1 ? gallery[1] : null;
  if (!hover && photos && colors.length > 1 && photos[colors[1].name]) hover = photos[colors[1].name][0];
  return {
    id: record.id,
    name,
    slug: record.getString("slug"),
    summary: record.getString("summary"),
    price: money(price),
    compareAt: compareAt > price ? money(compareAt) : "",
    featured: record.getBool("featured"),
    soldOut: (variants || []).length > 0 && inStock === 0,
    image: gallery.length > 0 ? gallery[0].small : "",
    thumb: gallery.length > 0 ? gallery[0].thumb : "",
    hoverImage: hover ? hover.small : "",
    discount: compareAt > price ? Math.round(((compareAt - price) / compareAt) * 100) : 0,
    low: inStock > 0 && inStock <= settings.current().low_stock,
    hex: colors.length > 0 ? colors[0].hex : FALLBACK_HEX,
    initial: name.trim().charAt(0).toUpperCase() || "·",
    swatches: colors.slice(0, MAX_SWATCHES).map(({ name: label, hex }) => ({ name: label, hex })),
    moreColors: Math.max(0, colors.length - MAX_SWATCHES),
  };
}

function cards(records) {
  const ids = records.map((record) => record.id);
  const grouped = variantsFor(ids);
  const photos = colorPhotosFor(ids);
  return records.map((record) => card(record, grouped[record.id], photos[record.id]));
}

function navCategories() {
  try {
    return $app.findRecordsByFilter("categories", "", "sort,name", 12, 0).map((item) => ({ name: item.getString("name"), slug: item.getString("slug") }));
  } catch {
    return [];
  }
}

// One image tile per category, from its featured or newest product.
function categoryTiles() {
  return navCategories().map((category) => {
    let image = "";
    try {
      const record = $app.findFirstRecordByData("categories", "slug", category.slug);
      const products = $app.findRecordsByFilter("products", "active = true && category = {:category}", "-featured,-created", 1, 0, { category: record.id });
      if (products.length > 0) image = cards(products)[0].image;
    } catch {}
    return { ...category, image, href: `/?category=${encodeURIComponent(category.slug)}#shop` };
  });
}

function freeShipping(subtotal, store) {
  const threshold = store.free_shipping_over;
  if (!threshold || settings.flatFee(store) === 0) return null;
  const remaining = Math.max(0, threshold - subtotal);
  return { threshold: money(threshold), remaining: money(remaining), reached: remaining === 0, percent: Math.min(100, Math.round((subtotal / threshold) * 100)) };
}

// `page`: the cart's button opens the shop's checkout page (to choose cash on delivery)
// instead of going straight to Stripe.
function cartState(e, current) {
  const lines = current || cart.read(e);
  const ways = http.payments();
  return { enabled: ways.stripe || ways.cod || ways.demo, page: ways.cod, count: lines.reduce((sum, line) => sum + line.quantity, 0) };
}

// What the home and product pages promise a buyer: the store's shipping note, returns, and how
// they can pay. Only ways this shop takes orders right now are named, and the returns line gives
// way when the note already speaks of returns.
function promises(store, ways) {
  const note = String(store.shipping_note || "").trim();
  const list = [];
  if (note) list.push({ icon: "truck", text: note });
  if (/return/i.test(note)) list.push({ icon: "clock", text: "Orders leave within two business days" });
  else list.push({ icon: "return", text: "Free returns within 30 days", href: "/policies/returns" });
  const card = ways.stripe || ways.demo;
  if (card && ways.cod) list.push({ icon: "lock", text: "Pay by card with Stripe, or cash on delivery" });
  else if (card) list.push({ icon: "lock", text: "Secure checkout with Stripe. We never see your card." });
  else if (ways.cod) list.push({ icon: "lock", text: "Pay in cash when your order arrives" });
  return list;
}

function page(e, name, meta, data) {
  const store = settings.current();
  const ways = http.payments();
  return render(["layout.html", `pages/${name}.html`, ...PARTIALS], {
    ...data,
    meta: { description: "", image: "", ...meta },
    site: siteName(),
    year: new Date().getFullYear(),
    store,
    demo: demo.active(),
    payments: ways,
    promises: promises(store, ways),
    cart: cartState(e, data.cartLines),
    nav: navCategories(),
    query: meta.query || "",
    policies: POLICY_LINKS,
    assets: assets.links(),
  });
}

function categoryBySlug(slug) {
  if (!slug) return null;
  try {
    return $app.findFirstRecordByData("categories", "slug", slug);
  } catch {
    return null;
  }
}

function clip(value, max) {
  return String(value || "").trim().slice(0, max);
}

// Normalised filter values; anything unknown is dropped.
function filters(query) {
  const category = categoryBySlug(clip(query.category, 60));
  return {
    category,
    size: sizes.normalize(clip(query.size, 20)),
    color: clip(query.color, 40),
    sort: SORTS[query.sort] ? query.sort : "featured",
    q: clip(query.q, 60),
  };
}

function filterQuery(chosen, override) {
  const merged = { category: chosen.category ? chosen.category.getString("slug") : "", size: chosen.size, color: chosen.color, sort: chosen.sort, q: chosen.q, ...override };
  return [
    merged.q ? `q=${encodeURIComponent(merged.q)}` : "",
    merged.category ? `category=${encodeURIComponent(merged.category)}` : "",
    merged.size ? `size=${encodeURIComponent(merged.size)}` : "",
    merged.color ? `color=${encodeURIComponent(merged.color)}` : "",
    merged.sort && merged.sort !== "featured" ? `sort=${encodeURIComponent(merged.sort)}` : "",
  ].filter(Boolean).join("&");
}

function shopUrl(query) {
  const chosen = filters(query);
  const search = filterQuery(chosen, {});
  return search ? `/?${search}` : "/";
}

// Products that have the chosen size and/or colour in stock.
function productsWith(size, color) {
  const clauses = ["stock > 0", "product.active = true"];
  if (size) clauses.push("size = {:size}");
  if (color) clauses.push("color = {:color}");
  const records = $app.findRecordsByFilter("variants", clauses.join(" && "), "", 5000, 0, { size, color });
  return [...new Set(records.map((variant) => variant.getString("product")))].slice(0, 200);
}

function catalogData(query) {
  const chosen = filters(query);
  const clauses = ["active = true"];
  const params = {};
  if (chosen.category) {
    clauses.push("category = {:category}");
    params.category = chosen.category.id;
  }
  if (chosen.q) {
    clauses.push("(name ~ {:q} || summary ~ {:q})");
    params.q = chosen.q;
  }
  let records = [];
  if (chosen.size || chosen.color) {
    const ids = productsWith(chosen.size, chosen.color);
    if (ids.length > 0) {
      clauses.push(`(${ids.map((id, index) => {
        params[`id${index}`] = id;
        return `id = {:id${index}}`;
      }).join(" || ")})`);
      records = $app.findRecordsByFilter("products", clauses.join(" && "), SORTS[chosen.sort][1], LIMIT, 0, params);
    }
  } else {
    records = $app.findRecordsByFilter("products", clauses.join(" && "), SORTS[chosen.sort][1], LIMIT, 0, params);
  }

  const categories = $app.findRecordsByFilter("categories", "", "sort,name", 50, 0);
  const options = $app.findRecordsByFilter("variants", "stock > 0 && product.active = true", "", 5000, 0);
  const sizeValues = [...new Set(options.map((variant) => variant.getString("size")))].sort(sizes.compare);
  const colorValues = colorsOf(options).sort((a, b) => a.name.localeCompare(b.name));
  const currentCategory = chosen.category ? chosen.category.getString("slug") : "";
  const chip = (name, slug) => {
    const search = filterQuery(chosen, { category: slug });
    return { name, slug, href: search ? `/?${search}` : "/", selected: currentCategory === slug };
  };
  const clearSearch = filterQuery(chosen, { size: "", color: "" });
  return {
    chips: [chip("All", ""), ...categories.map((item) => chip(item.getString("name"), item.getString("slug")))],
    sizes: sizeValues.map((value) => ({ value, selected: value === chosen.size })),
    colors: colorValues.map(({ name, hex }) => ({ name, hex, selected: name === chosen.color })),
    sorts: Object.entries(SORTS).map(([value, [label]]) => ({ value, label, selected: value === chosen.sort })),
    category: currentCategory,
    q: chosen.q,
    count: 0,
    filtered: !!(chosen.size || chosen.color),
    clearHref: clearSearch ? `/?${clearSearch}` : "/",
    products: cards(records),
  };
}

function withCount(data) {
  data.count = data.products.length;
  return data;
}

function activeProductBySlug(slug) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug || "")) return null;
  try {
    return $app.findFirstRecordByFilter("products", "slug = {:slug} && active = true", { slug });
  } catch {
    return null;
  }
}

function pickerData(e, product, variants, colorName, oob) {
  const store = settings.current();
  const colors = colorsOf(variants);
  const chosen = colors.find((color) => color.name === colorName) || colors.find((color) => color.stock > 0) || colors[0];
  const photos = colorPhotosFor([product.id])[product.id];
  const slug = product.getString("slug");
  const forColor = variants
    .filter((variant) => chosen && variant.getString("color") === chosen.name)
    .sort((a, b) => sizes.compare(a.getString("size"), b.getString("size")));
  const available = forColor.filter((variant) => variant.getInt("stock") > 0);
  return {
    slug,
    oob,
    name: product.getString("name"),
    gallery: { images: productShots(product, photos, chosen ? chosen.name : ""), hex: chosen ? chosen.hex : FALLBACK_HEX, initial: product.getString("name").trim().charAt(0).toUpperCase() || "·", name: product.getString("name"), color: chosen ? chosen.name : "", oob },
    maxQuantity: cart.MAX_QUANTITY,
    enabled: http.checkoutOn(),
    hasImages: product.getStringSlice("images").length > 0,
    initial: product.getString("name").trim().charAt(0).toUpperCase() || "·",
    color: chosen ? { name: chosen.name, hex: chosen.hex, soldOut: chosen.stock === 0 } : null,
    colors: colors.map((color) => ({
      name: color.name,
      hex: color.hex,
      soldOut: color.stock === 0,
      selected: chosen && color.name === chosen.name,
      href: `/products/${slug}?color=${encodeURIComponent(color.name)}`,
      pickerHref: `/products/${slug}/picker?color=${encodeURIComponent(color.name)}`,
    })),
    sizes: forColor.map((variant) => {
      const stock = variant.getInt("stock");
      return {
        id: variant.id,
        size: variant.getString("size"),
        soldOut: stock === 0,
        low: stock > 0 && stock <= store.low_stock,
        stock,
        checked: available.length === 1 && available[0].id === variant.id,
      };
    }),
  };
}

function cartData(e, current) {
  const store = settings.current();
  const lines = cart.resolve(current || cart.read(e));
  const photos = colorPhotosFor([...new Set(lines.map((line) => line.product.id))]);
  const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const shipping = settings.shippingFor(subtotal, store);
  const blocked = lines.some((line) => line.quantity > line.stock);
  return {
    lines: lines.map((line) => {
      const product = card(line.product, [], photos[line.product.id]);
      const colorShots = productShots(line.product, photos[line.product.id], line.variant.getString("color"));
      if (colorShots.length > 0) {
        product.image = colorShots[0].small;
        product.thumb = colorShots[0].thumb;
      }
      const max = Math.max(1, Math.min(cart.MAX_QUANTITY, Math.max(line.stock, line.quantity)));
      return {
        ...product,
        hex: safeHex(line.variant.getString("color_hex")),
        variant: line.variant.id,
        color: line.variant.getString("color"),
        size: line.variant.getString("size"),
        quantity: line.quantity,
        minus: line.quantity - 1,
        plus: line.quantity + 1,
        canAdd: line.quantity < Math.min(line.stock, cart.MAX_QUANTITY),
        stock: line.stock,
        short: line.quantity > line.stock,
        lineTotal: money(line.price * line.quantity),
        options: Array.from({ length: max }, (_, index) => ({ value: index + 1, selected: index + 1 === line.quantity })),
      };
    }),
    count: lines.reduce((sum, line) => sum + line.quantity, 0),
    subtotal: money(subtotal),
    shipping: shipping === 0 ? "Free" : money(shipping),
    freeShippingGap: store.free_shipping_over > 0 && shipping > 0 ? money(store.free_shipping_over - subtotal) : "",
    freeShipping: freeShipping(subtotal, store),
    total: money(subtotal + shipping),
    // Subtotal plus shipping in minor units, for the cash-on-delivery limits and fee.
    amount: subtotal + shipping,
    blocked,
  };
}

function orderData(order) {
  const items = orders.itemsOf($app, order);
  const status = order.getString("status");
  const currency = order.getString("currency");
  const cod = orders.isCod(order);
  const collected = cod && order.getString("collected") !== "";
  return {
    id: order.id,
    number: orders.number(order),
    email: order.getString("email"),
    name: order.getString("name"),
    phone: order.getString("phone"),
    cod,
    collected,
    collectedOn: collected ? order.getDateTime("collected").time().format("Jan 2, 2006") : "",
    payment: order.getBool("demo") ? "Demo" : cod ? "Cash on delivery" : "Card",
    shipTo: order.getString("ship_to"),
    date: order.getDateTime("created").time().format("Jan 2, 2006"),
    subtotal: settings.money(order.getInt("subtotal"), currency),
    shipping: order.getInt("shipping") === 0 ? "Free" : settings.money(order.getInt("shipping"), currency),
    codFee: order.getInt("cod_fee") > 0 ? settings.money(order.getInt("cod_fee"), currency) : "",
    total: settings.money(order.getInt("total"), currency),
    items: items.map((item) => ({
      image: itemImage(item),
      name: item.getString("name"),
      option: [item.getString("color"), item.getString("size")].filter(Boolean).join(" / "),
      sku: item.getString("sku"),
      quantity: item.getInt("quantity"),
      total: settings.money(item.getInt("price") * item.getInt("quantity"), currency),
    })),
    status,
    label: status[0].toUpperCase() + status.slice(1),
    tone: STATUS_TONES[status] || "neutral",
    final: status === "cancelled",
    demo: order.getBool("demo"),
    statuses: orders.statusesFor(order).map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1), selected: value === status })),
  };
}

// For the buyer's own views of an order (thanks page, receipt): adds the shop's note for cash
// buyers, such as "The courier calls before delivery". Kept out of orderData, which order lists use.
function buyerOrderData(order) {
  const data = orderData(order);
  return data.cod ? { ...data, codNote: settings.current().cod_note } : data;
}

function itemImage(item) {
  try {
    const product = $app.findRecordById("products", item.getString("product"));
    const list = productShots(product, colorPhotosFor([product.id])[product.id], item.getString("color"));
    return list.length > 0 ? list[0].thumb : "";
  } catch {
    return "";
  }
}

const POLICIES = {
  shipping: (store) => ({
    heading: "Shipping",
    paragraphs: [
      settings.flatFee(store) > 0 ? `Orders ship for a flat ${money(store.shipping_fee)}.` : "Every order ships free.",
      settings.flatFee(store) > 0 && store.free_shipping_over > 0 ? `Orders of ${money(store.free_shipping_over)} or more ship free.` : "",
      store.ship_countries.length > 0 ? `We ship to: ${store.ship_countries.join(", ")}.` : "",
      "Orders leave within two business days.",
    ].filter(Boolean),
  }),
  returns: () => ({
    heading: "Returns & exchanges",
    paragraphs: [
      "Return unworn pieces with their tags within 30 days for a full refund.",
      "Need another size? Reply to your order email and we'll swap it.",
    ],
  }),
  "size-guide": () => ({ heading: "Size guide", sizeGuide: true, paragraphs: ["Measurements are body measurements in centimetres. Between sizes? Size up for a relaxed fit."] }),
  privacy: (store, ways) => ({
    heading: "Privacy",
    paragraphs: [
      "We keep only what we need to ship your order: your name, email and shipping address.",
      ways.stripe || ways.demo ? "Card payments are handled by Stripe. Your card details never reach this shop." : "",
      ways.cod ? "For cash on delivery we also keep your phone number, so the courier can reach you." : "",
      "The newsletter is only for people who sign up. Ask us and we take your email off the list.",
    ].filter(Boolean),
  }),
};

function stockData(variant, product) {
  const store = settings.current();
  const stock = variant.getInt("stock");
  return {
    id: variant.id,
    name: product ? product.getString("name") : "",
    slug: product ? product.getString("slug") : "",
    color: variant.getString("color"),
    hex: safeHex(variant.getString("color_hex")),
    size: variant.getString("size"),
    sku: variant.getString("sku"),
    stock,
    tone: stock === 0 ? "negative" : stock <= store.low_stock ? "warning" : "neutral",
  };
}

function statusPoll(attempt) {
  const count = Math.max(0, Math.floor(Number(attempt) || 0));
  return { next: count + 1, expired: count >= STATUS_POLLS };
}

function orderById(id) {
  if (!/^[a-z0-9]{15}$/.test(id || "")) return null;
  try {
    return $app.findRecordById("orders", id);
  } catch {
    return null;
  }
}

module.exports = {
  shopUrl,

  // Shared with admin-views.js.
  shared: { siteName, money, safeHex, shots, colorPhotosFor, productShots, orderData, COUNTRIES, STATUS_TONES },

  home(e, query) {
    const store = settings.current();
    const catalog = withCount(catalogData(query));
    const searching = !!catalog.q;
    return page(e, "home", { title: searching ? `Search: ${catalog.q} · ${siteName()}` : siteName(), description: store.tagline, query: catalog.q }, {
      catalog,
      searching,
      hero: { image: HERO_IMAGE, eyebrow: "New season", title: store.tagline || siteName() },
      tiles: searching ? [] : categoryTiles(),
      // The hero photo is a CSS background, which the browser finds late; fetch it with the page.
      preload: searching ? [] : [HERO_IMAGE],
    });
  },

  catalog(query) {
    return fragment("catalog", withCount(catalogData(query)));
  },

  product(e, slug, colorName) {
    const record = activeProductBySlug(slug);
    if (!record) return null;
    const variants = variantsFor([record.id])[record.id] || [];
    const data = card(record, variants);
    let categoryName = "";
    let categorySlug = "";
    let related = [];
    const categoryId = record.getString("category");
    if (categoryId) {
      try {
        const category = $app.findRecordById("categories", categoryId);
        categoryName = category.getString("name");
        categorySlug = category.getString("slug");
      } catch {}
      related = cards($app.findRecordsByFilter("products", "active = true && category = {:category} && id != {:id}", "-featured,-created", 4, 0, { category: categoryId, id: record.id }));
    }
    if (related.length < 4) {
      const ids = [record.id, ...related.map((item) => item.id)];
      const params = {};
      const exclude = ids.map((id, index) => {
        params[`x${index}`] = id;
        return `id != {:x${index}}`;
      }).join(" && ");
      related = related.concat(cards($app.findRecordsByFilter("products", `active = true && ${exclude}`, "-featured,-created", 4 - related.length, 0, params)));
    }
    const picker = pickerData(e, record, variants, colorName, false);
    const product = {
      ...data,
      gallery: picker.gallery,
      hex: picker.color ? picker.color.hex : data.hex,
      category: categoryName,
      categorySlug: categorySlug,
      description: record.getString("description"),
      details: record.getString("details"),
      related,
    };
    return page(e, "product", { title: `${data.name} · ${siteName()}`, description: data.summary, image: data.image }, { product, picker, shippingNote: settings.current().shipping_note });
  },

  picker(e, slug, colorName) {
    const record = activeProductBySlug(slug);
    if (!record) return null;
    const variants = variantsFor([record.id])[record.id] || [];
    return fragment("picker", pickerData(e, record, variants, colorName, true));
  },

  added(found, count) {
    return fragment("added", {
      name: found.product.getString("name"),
      color: found.variant.getString("color"),
      size: found.variant.getString("size"),
      count,
    });
  },

  cartPage(e) {
    return page(e, "cart", { title: `Cart · ${siteName()}` }, { basket: cartData(e) });
  },

  cartPanel(e, current) {
    return fragment("cart-panel", { basket: cartData(e, current), cart: cartState(e, current), payments: http.payments() });
  },

  cartLink(e) {
    return fragment("cart-link", { cart: cartState(e) });
  },

  cartDrawer(e, current) {
    return fragment("cart-drawer", { basket: cartData(e, current), cart: cartState(e, current) });
  },

  policy(e, slug) {
    const build = POLICIES[slug];
    if (!build) return null;
    const policy = build(settings.current(), http.payments());
    return page(e, "policy", { title: `${policy.heading} · ${siteName()}` }, { policy });
  },

  // `typed`: what the buyer typed, shown again when it isn't a valid address.
  newsletter(state, typed) {
    return fragment("newsletter", { state, typed: typed || "" });
  },

  error(text) {
    return fragment("error", { text });
  },

  thanks(e, orderId) {
    const order = orderById(orderId);
    // The route has just cleared the cart cookie, but this request still carries it: show the cart as empty.
    return page(e, "thanks", { title: `Thank you · ${siteName()}` }, { order: order ? buyerOrderData(order) : null, poll: statusPoll(0), cartLines: orderId ? [] : undefined });
  },

  orderStatus(orderId, attempt) {
    const order = orderById(orderId);
    return order ? fragment("order-status", { order: buyerOrderData(order), poll: statusPoll(attempt) }) : "";
  },

  // The email a buyer gets once an order is paid by card or placed for cash on delivery.
  receiptEmail(orderId) {
    const order = orderById(orderId);
    // A demo order took no money and its email may be anyone's: never send it a receipt.
    if (!order || order.getBool("demo") || !order.getString("email")) return null;
    const data = buyerOrderData(order);
    return {
      to: data.email,
      name: data.name,
      subject: `Order #${data.number} is confirmed`,
      html: render(["emails/order-paid.html"], { ...data, site: siteName() }),
    };
  },

  // `cod`: what cash on delivery costs this cart and whether it can be used (the order limits);
  // its country list holds only the countries that take cash.
  checkoutPage(e) {
    const store = settings.current();
    const ways = http.payments();
    const basket = cartData(e);
    const cash = settings.codFor(store, basket.amount);
    const shipping = store.ship_countries.length > 0;
    const codCountries = settings.codCountries(store);
    const names = codCountries.map((code) => COUNTRIES[code] || code);
    return page(e, "checkout", { title: `Checkout · ${siteName()}` }, {
      basket,
      stripe: ways.stripe,
      cod: {
        ok: cash.ok,
        reason: cash.reason,
        fee: cash.fee > 0 ? money(cash.fee) : "",
        total: money(basket.amount + cash.fee),
        note: store.cod_note,
        // "Vietnam and Singapore", when cash on delivery doesn't go everywhere the shop ships.
        only: shipping && codCountries.length < store.ship_countries.length
          ? (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0])
          : "",
      },
      shipping,
      countries: codCountries.map((code, index) => ({ code, name: COUNTRIES[code] || code, selected: index === 0 })),
    });
  },

  demoCheckout(e, order) {
    const store = settings.current();
    const buyer = { ...demo.SAMPLE_BUYER, country: store.ship_countries[0] || "" };
    return page(e, "demo-checkout", { title: `Demo checkout · ${siteName()}` }, {
      order: orderData(order),
      buyer,
      shipping: store.ship_countries.length > 0,
      countries: store.ship_countries.map((code) => ({ code, name: COUNTRIES[code] || code, selected: code === buyer.country })),
      minutes: demo.EXPIRES_MINUTES,
    });
  },

  demoEnded(e, heading, text) {
    return page(e, "message", { title: `${heading} · ${siteName()}` }, { heading, text });
  },

  // `what`: "product" for a product that is gone; anything else is a page that doesn't exist.
  notFound(e, what) {
    const text = what === "product"
      ? { heading: "This product isn't available", text: "It may be sold out or no longer in the shop. Have a look at what's new instead." }
      : { heading: "Page not found", text: "The link may be old or mistyped. Search above, or have a look at what's new." };
    return page(e, "message", { title: `Not found · ${siteName()}` }, { ...text, notFound: true });
  },

  staffPage(e) {
    return page(e, "staff", { title: `Orders · ${siteName()}` }, {});
  },

  staffOrders(status) {
    // "paid" is the "To fulfil" list: card orders that are paid and cash orders waiting to ship.
    const filter = status === "paid" ? "(status = 'paid' || status = 'confirmed')" : orders.STATUSES.includes(status) ? "status = {:status}" : "status != 'pending'";
    const records = $app.findRecordsByFilter("orders", filter, "-created", 100, 0, { status });
    return fragment("order-rows", { orders: records.map(orderData) });
  },

  orderRow(order) {
    return fragment("order-row", orderData(order));
  },

  staffStock() {
    const store = settings.current();
    const records = $app.findRecordsByFilter("variants", "stock <= {:low} && product.active = true", "stock,product,color", 200, 0, { low: store.low_stock });
    const productIds = [...new Set(records.map((variant) => variant.getString("product")))];
    const products = {};
    for (const id of productIds) {
      try {
        products[id] = $app.findRecordById("products", id);
      } catch {}
    }
    return fragment("stock-rows", { rows: records.map((variant) => stockData(variant, products[variant.getString("product")])), low: store.low_stock });
  },

  stockRow(variant) {
    let product = null;
    try {
      product = $app.findRecordById("products", variant.getString("product"));
    } catch {}
    return fragment("stock-row", stockData(variant, product));
  },
};
