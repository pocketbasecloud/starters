const sizes = require(`${__hooks}/lib/sizes.js`);

function variant(app, record) {
  const color = record.getString("color").replace(/\s+/g, " ").trim();
  const size = sizes.normalize(record.getString("size"));
  const hex = record.getString("color_hex").trim().toLowerCase();
  if (!color) throw new BadRequestError("Give the variant a colour name, such as Navy.");
  if (!size) throw new BadRequestError("Give the variant a size, such as M, 32 or One size.");
  if (!/^#[0-9a-f]{6}$/.test(hex)) throw new BadRequestError("Colour swatch must be a hex value such as #26344f.");
  if (record.getInt("stock") < 0) throw new BadRequestError("Stock can't be below 0.");
  record.set("color", color);
  record.set("size", size);
  record.set("color_hex", hex);
  if (!record.getString("sku").trim()) {
    let slug = "item";
    try {
      slug = app.findRecordById("products", record.getString("product")).getString("slug");
    } catch {}
    record.set("sku", `${slug}-${color}-${size}`.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64));
  }
}

function product(record) {
  const price = record.getInt("price");
  const compareAt = record.getInt("compare_at_price");
  if (compareAt !== 0 && compareAt <= price) {
    throw new BadRequestError("The sale's original price must be higher than the price, or 0 when not on sale.");
  }
  record.set("name", record.getString("name").replace(/\s+/g, " ").trim());
}

module.exports = { variant, product };
