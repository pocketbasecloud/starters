// Sample photos: free photos from Unsplash (unsplash.com/license), cropped and retouched.
// Credits are listed in pb_public/samples/CREDITS.md.
const PHOTOS = {
  "everyday-tee": { product: ["tee-white.webp", "tee-black.webp"], colors: { White: ["tee-white.webp"], Black: ["tee-black.webp"] } },
  "linen-shirt": { product: ["linen-white.webp"] },
  "straight-jeans": { product: ["jeans-indigo.webp"] },
  "denim-jacket": { product: ["denim-jacket.webp"] },
  "bomber-jacket": { product: ["bomber-rust.webp"] },
  "rib-beanie": { product: ["beanie-charcoal.webp"] },
};

function folder(app) {
  const candidates = [`${app.dataDir()}/../pb_public/samples`];
  if (typeof __hooks !== "undefined") candidates.unshift(`${__hooks}/../pb_public/samples`);
  for (const dir of candidates) {
    try {
      $os.stat(`${dir}/tee-white.webp`);
      return dir;
    } catch {}
  }
  return "";
}

function files(dir, names) {
  return names.map((name) => $filesystem.fileFromPath(`${dir}/${name}`));
}

function attach(app) {
  const dir = folder(app);
  if (!dir) return;
  let colorPhotos;
  try {
    colorPhotos = app.findCollectionByNameOrId("color_photos");
  } catch {
    return; // first start: migrations run after bootstrap, and migration 1700000003 attaches the photos
  }
  let attached = 0;
  for (const [slug, photos] of Object.entries(PHOTOS)) {
    let product;
    try {
      product = app.findFirstRecordByData("products", "slug", slug);
    } catch {
      continue;
    }
    if (product.getStringSlice("images").length === 0) {
      product.set("images", files(dir, photos.product));
      app.save(product);
      attached++;
    }
    for (const [color, names] of Object.entries(photos.colors || {})) {
      const existing = app.findRecordsByFilter("color_photos", "product = {:product} && color = {:color}", "", 1, 0, { product: product.id, color });
      if (existing.length > 0) continue;
      const hasVariant = app.findRecordsByFilter("variants", "product = {:product} && color = {:color}", "", 1, 0, { product: product.id, color }).length > 0;
      if (!hasVariant) continue;
      const record = new Record(colorPhotos);
      record.set("product", product.id);
      record.set("color", color);
      record.set("images", files(dir, names));
      app.save(record);
      attached++;
    }
  }
  if (attached > 0) app.logger().info("sample photos attached", "records", attached);
}

module.exports = { attach };
