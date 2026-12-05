/// <reference path="../pb_data/types.d.ts" />

// Storefront additions: photos per colour, newsletter sign-ups, and sample data that matches
// the bundled sample photos (pb_public/samples, attached on first start by samples.pb.js).

// Sample products this migration may adjust. Products a shop owner already changed are left alone:
// a sample is only touched while it still has its original slug and price.
const SAMPLE_UPDATES = {
  "linen-shirt": { price: 5800, colors: [["Ecru", "#ece6dc"]] },
  "everyday-tee": { price: 2800, colors: [["White", "#f4f2ee"], ["Black", "#1d1d1f"]] },
  "straight-jeans": { price: 8800, colors: [["Light wash", "#9bb6d3"]], summary: "Rigid denim in a light wash that softens with every wear." },
  "denim-jacket": { price: 11800, colors: [["Light wash", "#8fb0cf"]], summary: "A classic trucker cut in light-wash denim with a warm collar." },
  "wool-overshirt": {
    price: 9600,
    rename: { name: "Bomber Jacket", slug: "bomber-jacket", summary: "Lightweight satin-finish bomber with ribbed cuffs and a two-way zip." },
    colors: [["Rust", "#b8664b"]],
  },
  "rib-beanie": { price: 2400, colors: [["Charcoal", "#3a3a3c"]], summary: "Merino rib knit with a deep cuff, soft and warm without the itch." },
};
const SAMPLE_REMOVED = [{ slug: "wide-leg-trousers", price: 7400 }];

// Product copy for the samples, written for the sample photos. It replaces the starter
// "Replace this text…" description only, so an edited description is kept.
const PLACEHOLDER = "Replace this text with the story of the piece";
const SAMPLE_COPY = {
  "linen-shirt": "<p>A relaxed short-sleeve shirt in washed linen, with a band collar, a half placket and mother-of-pearl buttons. It breathes on hot days and only gets softer in the wash.</p><ul><li>100% European linen, garment washed</li><li>Band collar, mother-of-pearl buttons</li><li>Relaxed fit, hits at the hip</li></ul>",
  "everyday-tee": "<p>The tee you reach for first. Heavyweight organic cotton jersey that keeps its shape, a collar that stays flat, and a length that works tucked or loose.</p><ul><li>100% organic cotton, 240 gsm</li><li>Pre-shrunk, so it fits after the wash too</li><li>Regular fit</li></ul>",
  "straight-jeans": "<p>Straight through the hip and leg, sitting at the natural waist. Rigid denim at first, then molded to you after a few weeks of wear.</p><ul><li>13 oz cotton denim, light wash</li><li>Five pockets, button fly</li><li>Straight leg, full length</li></ul>",
  "denim-jacket": "<p>The trucker jacket, done simply. Light-wash denim, a warm collar and chest pockets you will actually use. Layer it over a tee now and a knit later.</p><ul><li>12 oz cotton denim</li><li>Button front, two chest pockets, two hand pockets</li><li>Classic fit, room for a sweater</li></ul>",
  "bomber-jacket": "<p>A lightweight bomber with a soft satin finish, ribbed collar, cuffs and hem, and a two-way zip. Warm enough for spring evenings, light enough to carry.</p><ul><li>Recycled polyester shell, cotton lining</li><li>Two-way zip, sleeve pocket</li><li>Regular fit</li></ul>",
  "rib-beanie": "<p>A deep-cuff beanie in fine merino rib. Warm without the itch and easy to fold into a pocket.</p><ul><li>100% merino wool</li><li>Double-layer cuff</li><li>One size, stretches to fit</li></ul>",
};

migrate((app) => {
  const products = app.findCollectionByNameOrId("products");

  const colorPhotos = new Collection({
    type: "base",
    name: "color_photos",
    listRule: "product.active = true",
    viewRule: "product.active = true",
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "relation", name: "product", required: true, collectionId: products.id, maxSelect: 1, cascadeDelete: true },
      { type: "text", name: "color", required: true, max: 40, help: "Must match the colour name on the variants, such as Black" },
      {
        type: "file",
        name: "images",
        maxSelect: 6,
        maxSize: 5242880,
        mimeTypes: ["image/jpeg", "image/png", "image/webp", "image/avif"],
        thumbs: ["600x750", "1200x1500", "160x200"],
        help: "Shown when a buyer picks this colour. The first one is also used on product cards.",
      },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_color_photos_option ON color_photos (product, color)"],
  });
  app.save(colorPhotos);

  const subscribers = new Collection({
    type: "base",
    name: "subscribers",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "email", name: "email", required: true },
      { type: "autodate", name: "created", onCreate: true },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_subscribers_email ON subscribers (email)"],
  });
  app.save(subscribers);

  // Small thumbnails for the cart drawer and the order summary.
  const images = products.fields.getByName("images");
  if (images) {
    const thumbs = [];
    for (let i = 0; i < images.thumbs.length; i++) thumbs.push(String(images.thumbs[i]));
    if (!thumbs.includes("160x200")) {
      images.thumbs = thumbs.concat(["160x200"]);
      app.save(products);
    }
  }

  const sample = (slug, price) => {
    try {
      const record = app.findFirstRecordByData("products", "slug", slug);
      return record.getInt("price") === price ? record : null;
    } catch {
      return null;
    }
  };

  for (const { slug, price } of SAMPLE_REMOVED) {
    const record = sample(slug, price);
    if (record) app.delete(record);
  }

  for (const [slug, update] of Object.entries(SAMPLE_UPDATES)) {
    const product = sample(slug, update.price);
    if (!product) continue;
    if (update.rename) {
      product.set("name", update.rename.name);
      product.set("slug", update.rename.slug);
    }
    const summary = (update.rename && update.rename.summary) || update.summary;
    if (summary) product.set("summary", summary);
    const copy = SAMPLE_COPY[product.getString("slug")];
    if (copy && product.getString("description").includes(PLACEHOLDER)) product.set("description", copy);
    app.save(product);

    // Rebuild the sample variants in the colours of the sample photos, keeping the sizes.
    const variants = app.findRecordsByFilter("variants", "product = {:product}", "created", 500, 0, { product: product.id });
    const sizes = [...new Set(variants.map((variant) => variant.getString("size")))];
    const stockBySize = {};
    for (const variant of variants) stockBySize[variant.getString("size")] = (stockBySize[variant.getString("size")] || 0) + variant.getInt("stock");
    for (const variant of variants) app.delete(variant);
    const collection = app.findCollectionByNameOrId("variants");
    update.colors.forEach(([color, hex], c) => {
      sizes.forEach((size, s) => {
        const variant = new Record(collection);
        variant.load({
          product: product.id,
          color,
          color_hex: hex,
          size,
          sku: `${product.getString("slug")}-${color}-${size}`.toUpperCase().replace(/[^A-Z0-9]+/g, "-"),
          stock: c === 0 ? (stockBySize[size] || 0) % 9 || 5 : (s * 5 + 4) % 9,
        });
        app.save(variant);
      });
    });
  }
}, (app) => {
  for (const name of ["subscribers", "color_photos"]) {
    try {
      app.delete(app.findCollectionByNameOrId(name));
    } catch {}
  }
});
