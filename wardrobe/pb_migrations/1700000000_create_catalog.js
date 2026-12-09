/// <reference path="../pb_data/types.d.ts" />

const CATEGORIES = [
  { name: "Tops", slug: "tops", sort: 1 },
  { name: "Bottoms", slug: "bottoms", sort: 2 },
  { name: "Outerwear", slug: "outerwear", sort: 3 },
  { name: "Accessories", slug: "accessories", sort: 4 },
];

const LETTER_SIZES = ["XS", "S", "M", "L", "XL"];

// Stock is spread unevenly on purpose so the shop shows "Only 2 left" and "Sold out" right away.
const PRODUCTS = [
  {
    name: "Linen Shirt", slug: "linen-shirt", category: "tops", price: 5800, featured: true,
    summary: "Washed linen, relaxed fit, mother-of-pearl buttons.",
    colors: [["Sand", "#d8c7a8"], ["White", "#f1eee8"], ["Navy", "#26344f"]], sizes: LETTER_SIZES,
  },
  {
    name: "Everyday Tee", slug: "everyday-tee", category: "tops", price: 2800, compare_at_price: 3400,
    summary: "Heavyweight organic cotton that keeps its shape.",
    colors: [["Black", "#1d1d1f"], ["White", "#f4f2ee"], ["Sage", "#9aa98a"]], sizes: ["S", "M", "L", "XL", "XXL"],
  },
  {
    name: "Wide-Leg Trousers", slug: "wide-leg-trousers", category: "bottoms", price: 7400, featured: true,
    summary: "High rise, pressed crease, a drape that moves.",
    colors: [["Black", "#1d1d1f"], ["Olive", "#5b5e3c"]], sizes: ["XS", "S", "M", "L"],
  },
  {
    name: "Straight Jeans", slug: "straight-jeans", category: "bottoms", price: 8800,
    summary: "Rigid selvedge denim that breaks in to fit you.",
    colors: [["Indigo", "#2f4064"]], sizes: ["28", "30", "32", "34", "36"],
  },
  {
    name: "Denim Jacket", slug: "denim-jacket", category: "outerwear", price: 11800,
    summary: "A classic trucker cut in mid-wash denim.",
    colors: [["Mid wash", "#5d7aa3"]], sizes: ["S", "M", "L", "XL"],
  },
  {
    name: "Wool Overshirt", slug: "wool-overshirt", category: "outerwear", price: 9600, compare_at_price: 12800, featured: true,
    summary: "Brushed wool blend, two chest pockets, warm without bulk.",
    colors: [["Charcoal", "#3c3d40"], ["Camel", "#b88a5a"]], sizes: ["S", "M", "L", "XL"],
  },
  {
    name: "Rib Beanie", slug: "rib-beanie", category: "accessories", price: 2400,
    summary: "Merino rib knit, soft and warm without the itch.",
    colors: [["Rust", "#a04a2c"], ["Black", "#1d1d1f"]], sizes: ["One size"],
  },
];

const DESCRIPTION =
  "<p>Replace this text with the story of the piece: the fabric, how it fits and how to style it.</p>" +
  "<ul><li>Add a variant in <strong>variants</strong> for every colour and size you sell</li><li>Set <strong>stock</strong> per variant; 0 shows as sold out</li><li>Upload up to six images</li></ul>";

const DETAILS =
  "<p><strong>Fit:</strong> true to size. Size down for a closer fit.</p>" +
  "<p><strong>Care:</strong> machine wash cold, line dry.</p>";

migrate((app) => {
  const categories = new Collection({
    type: "base",
    name: "categories",
    listRule: "",
    viewRule: "",
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "text", name: "name", required: true, max: 60 },
      { type: "text", name: "slug", required: true, max: 60, pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" },
      { type: "number", name: "sort", onlyInt: true },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_categories_slug ON categories (slug)"],
  });
  app.save(categories);

  const products = new Collection({
    type: "base",
    name: "products",
    listRule: "active = true",
    viewRule: "active = true",
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "text", name: "name", required: true, max: 120 },
      { type: "text", name: "slug", required: true, max: 120, pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" },
      { type: "relation", name: "category", collectionId: categories.id, maxSelect: 1, cascadeDelete: false },
      { type: "number", name: "price", required: true, onlyInt: true, min: 0, help: "In cents: 5800 is 58.00. Every size and colour sells at this price." },
      { type: "number", name: "compare_at_price", onlyInt: true, min: 0, help: "Optional original price for a sale, in cents. Leave 0 when not on sale." },
      { type: "text", name: "summary", max: 200 },
      { type: "editor", name: "description" },
      { type: "editor", name: "details", help: "Fit, fabric and care" },
      {
        type: "file",
        name: "images",
        maxSelect: 6,
        maxSize: 5242880,
        mimeTypes: ["image/jpeg", "image/png", "image/webp", "image/avif"],
        thumbs: ["600x750", "1200x1500"],
      },
      { type: "bool", name: "featured" },
      { type: "bool", name: "active" },
      { type: "autodate", name: "created", onCreate: true },
      { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_products_slug ON products (slug)"],
  });
  app.save(products);

  const variants = new Collection({
    type: "base",
    name: "variants",
    listRule: "product.active = true",
    viewRule: "product.active = true",
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "relation", name: "product", required: true, collectionId: products.id, maxSelect: 1, cascadeDelete: true },
      { type: "text", name: "color", required: true, max: 40, help: "Shown to buyers, such as Navy" },
      { type: "text", name: "color_hex", required: true, pattern: "^#[0-9a-fA-F]{6}$", help: "Swatch colour, such as #26344f" },
      { type: "text", name: "size", required: true, max: 20, help: "XS to XXL, a number such as 32, or One size" },
      { type: "text", name: "sku", max: 64, help: "Filled in for you when left empty" },
      { type: "number", name: "stock", onlyInt: true, min: 0, help: "Units on hand. Checkout reserves stock; an expired checkout puts it back." },
      { type: "autodate", name: "created", onCreate: true },
      { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
    ],
    indexes: [
      "CREATE UNIQUE INDEX idx_variants_option ON variants (product, color, size)",
      "CREATE INDEX idx_variants_stock ON variants (stock)",
    ],
  });
  app.save(variants);

  const ids = {};
  for (const sample of CATEGORIES) {
    const category = new Record(categories);
    category.load(sample);
    app.save(category);
    ids[sample.slug] = category.id;
  }
  PRODUCTS.forEach((sample, p) => {
    const product = new Record(products);
    product.load({
      name: sample.name,
      slug: sample.slug,
      category: ids[sample.category],
      price: sample.price,
      compare_at_price: sample.compare_at_price || 0,
      summary: sample.summary,
      description: DESCRIPTION,
      details: DETAILS,
      featured: !!sample.featured,
      active: true,
    });
    app.save(product);
    sample.colors.forEach(([color, hex], c) => {
      sample.sizes.forEach((size, s) => {
        const variant = new Record(variants);
        variant.load({
          product: product.id,
          color,
          color_hex: hex,
          size,
          sku: `${sample.slug}-${color}-${size}`.toUpperCase().replace(/[^A-Z0-9]+/g, "-"),
          stock: (p * 5 + c * 3 + s * 7) % 9,
        });
        app.save(variant);
      });
    });
  });
}, (app) => {
  for (const name of ["variants", "products", "categories"]) app.delete(app.findCollectionByNameOrId(name));
});
