/// <reference path="../pb_data/types.d.ts" />

// The owner's admin pages. /admin and its pages are a shell that signs the owner in with
// their PocketBase superuser account (pb_public/admin.js); everything under /admin/view
// and every change needs that superuser's token. Logic: lib/admin.js and lib/orders.js.

for (const path of ["/admin", "/admin/orders", "/admin/orders/{id}", "/admin/products", "/admin/products/new", "/admin/products/{id}", "/admin/settings"]) {
  routerAdd("GET", path, (e) => {
    const adminViews = require(`${__hooks}/admin-views.js`);
    e.response.header().set("Cache-Control", "no-store");
    return e.html(200, adminViews.shell());
  });
}

routerAdd("GET", "/admin/view", (e) => {
  return e.html(200, require(`${__hooks}/admin-views.js`).overview());
}, $apis.requireSuperuserAuth());

routerAdd("GET", "/admin/view/orders", (e) => {
  const query = e.request.url.query();
  return e.html(200, require(`${__hooks}/admin-views.js`).orderList({ status: query.get("status"), payment: query.get("payment"), q: query.get("q"), page: query.get("page") }));
}, $apis.requireSuperuserAuth());

routerAdd("GET", "/admin/view/orders/{id}", (e) => {
  const html = require(`${__hooks}/admin-views.js`).orderDetail(e.request.pathValue("id"));
  if (html === null) throw new NotFoundError("Order not found");
  return e.html(200, html);
}, $apis.requireSuperuserAuth());

routerAdd("PATCH", "/admin/orders/{id}", (e) => {
  const orders = require(`${__hooks}/lib/orders.js`);
  const adminViews = require(`${__hooks}/admin-views.js`);
  const id = e.request.pathValue("id");
  const status = String(e.requestInfo().body.status ?? "");
  try {
    orders.setStatus(id, status, e.auth.getString("email"));
  } catch (error) {
    return require(`${__hooks}/lib/admin.js`).refuse(e, "#order-error", error);
  }
  require(`${__hooks}/lib/admin.js`).done(e, "Status saved.");
  return e.html(200, adminViews.orderPanel(id));
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/admin/orders/{id}/collected", (e) => {
  const orders = require(`${__hooks}/lib/orders.js`);
  const adminViews = require(`${__hooks}/admin-views.js`);
  const id = e.request.pathValue("id");
  const collected = String(e.requestInfo().body.collected ?? "") === "true";
  try {
    orders.collect(id, collected, e.auth.getString("email"));
  } catch (error) {
    return require(`${__hooks}/lib/admin.js`).refuse(e, "#order-error", error);
  }
  require(`${__hooks}/lib/admin.js`).done(e, collected ? "Cash marked as collected." : "Cash marked as not collected.");
  return e.html(200, adminViews.orderPanel(id));
}, $apis.requireSuperuserAuth());

routerAdd("GET", "/admin/view/products", (e) => {
  const query = e.request.url.query();
  return e.html(200, require(`${__hooks}/admin-views.js`).productList({ q: query.get("q"), page: query.get("page") }));
}, $apis.requireSuperuserAuth());

routerAdd("GET", "/admin/view/products/new", (e) => {
  return e.html(200, require(`${__hooks}/admin-views.js`).newProduct());
}, $apis.requireSuperuserAuth());

routerAdd("GET", "/admin/view/products/{id}", (e) => {
  const html = require(`${__hooks}/admin-views.js`).productDetail(e.request.pathValue("id"));
  if (html === null) throw new NotFoundError("Product not found");
  return e.html(200, html);
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/admin/products", (e) => {
  const admin = require(`${__hooks}/lib/admin.js`);
  let product;
  try {
    product = admin.saveProduct("", e.requestInfo().body, e.auth.getString("email"));
  } catch (error) {
    return require(`${__hooks}/lib/admin.js`).refuse(e, "#product-error", error);
  }
  // Open the new product's page, where its sizes and photos are added.
  admin.done(e, "Product created. Add its colours, sizes and photos next.", { "admin-go": `/admin/products/${product.id}` });
  return e.html(200, "");
}, $apis.requireSuperuserAuth());

routerAdd("PATCH", "/admin/products/{id}", (e) => {
  const admin = require(`${__hooks}/lib/admin.js`);
  const adminViews = require(`${__hooks}/admin-views.js`);
  let product;
  try {
    product = admin.saveProduct(e.request.pathValue("id"), e.requestInfo().body, e.auth.getString("email"));
  } catch (error) {
    return require(`${__hooks}/lib/admin.js`).refuse(e, "#product-error", error);
  }
  // The heading and the "can't buy it" warning depend on these fields: send the whole page back.
  e.response.header().set("HX-Retarget", "#admin-view");
  e.response.header().set("HX-Reswap", "innerHTML");
  admin.done(e, "Product saved.");
  return e.html(200, adminViews.productDetail(product.id));
}, $apis.requireSuperuserAuth());

routerAdd("DELETE", "/admin/products/{id}", (e) => {
  const admin = require(`${__hooks}/lib/admin.js`);
  admin.deleteProduct(e.request.pathValue("id"), e.auth.getString("email"));
  admin.done(e, "Product deleted.", { "admin-go": "/admin/products" });
  return e.html(200, "");
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/admin/products/{id}/variants", (e) => {
  const admin = require(`${__hooks}/lib/admin.js`);
  const adminViews = require(`${__hooks}/admin-views.js`);
  const id = e.request.pathValue("id");
  let result;
  try {
    result = admin.addVariants(id, e.requestInfo().body, e.auth.getString("email"));
  } catch (error) {
    return require(`${__hooks}/lib/admin.js`).refuse(e, "#variants-error", error);
  }
  const added = result.added.length ? `Added ${result.added.join(", ")}.` : "";
  const skipped = result.skipped.length ? ` Already there: ${result.skipped.join(", ")}.` : "";
  admin.done(e, `${added}${skipped}`.trim(), { "admin-photos": id });
  return e.html(200, adminViews.variantsPartial(adminViews.productRecord(id)));
}, $apis.requireSuperuserAuth());

routerAdd("PATCH", "/admin/variants/{id}", (e) => {
  const admin = require(`${__hooks}/lib/admin.js`);
  const adminViews = require(`${__hooks}/admin-views.js`);
  let variant;
  try {
    variant = admin.updateVariant(e.request.pathValue("id"), e.requestInfo().body, e.auth.getString("email"));
  } catch (error) {
    return require(`${__hooks}/lib/admin.js`).refuse(e, "#variants-error", error);
  }
  admin.done(e, `${variant.getString("color")} / ${variant.getString("size")} saved.`);
  return e.html(200, adminViews.variantRow(variant));
}, $apis.requireSuperuserAuth());

routerAdd("DELETE", "/admin/variants/{id}", (e) => {
  const admin = require(`${__hooks}/lib/admin.js`);
  const adminViews = require(`${__hooks}/admin-views.js`);
  const productId = admin.deleteVariant(e.request.pathValue("id"), e.auth.getString("email"));
  admin.done(e, "Size deleted.", { "admin-photos": productId });
  return e.html(200, adminViews.variantsPartial(adminViews.productRecord(productId)));
}, $apis.requireSuperuserAuth());

// The photos panel, re-read after colours change.
routerAdd("GET", "/admin/view/products/{id}/photos", (e) => {
  const adminViews = require(`${__hooks}/admin-views.js`);
  const product = adminViews.productRecord(e.request.pathValue("id"));
  if (!product) throw new NotFoundError("Product not found");
  return e.html(200, adminViews.photosPartial(product));
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/admin/products/{id}/photos", (e) => {
  const admin = require(`${__hooks}/lib/admin.js`);
  const adminViews = require(`${__hooks}/admin-views.js`);
  const id = e.request.pathValue("id");
  try {
    admin.addPhotos(id, e.requestInfo().body.color, e.findUploadedFiles("images"), e.auth.getString("email"));
  } catch (error) {
    return require(`${__hooks}/lib/admin.js`).refuse(e, "#photos-error", error);
  }
  admin.done(e, "Photos added.");
  return e.html(200, adminViews.photosPartial(adminViews.productRecord(id)));
}, $apis.requireSuperuserAuth());

for (const change of ["remove", "cover"]) {
  routerAdd("POST", `/admin/products/{id}/photos/${change}`, (e) => {
    const admin = require(`${__hooks}/lib/admin.js`);
    const adminViews = require(`${__hooks}/admin-views.js`);
    const id = e.request.pathValue("id");
    const body = e.requestInfo().body;
    const kind = e.request.url.path.endsWith("/remove") ? "remove" : "cover";
    try {
      admin.changePhoto(id, body.color, String(body.file || ""), kind, e.auth.getString("email"));
    } catch (error) {
      return require(`${__hooks}/lib/admin.js`).refuse(e, "#photos-error", error);
    }
    admin.done(e, kind === "remove" ? "Photo removed." : "First photo changed.");
    return e.html(200, adminViews.photosPartial(adminViews.productRecord(id)));
  }, $apis.requireSuperuserAuth());
}

routerAdd("POST", "/admin/categories", (e) => {
  const admin = require(`${__hooks}/lib/admin.js`);
  const adminViews = require(`${__hooks}/admin-views.js`);
  try {
    admin.saveCategory("", e.requestInfo().body, e.auth.getString("email"));
  } catch (error) {
    return require(`${__hooks}/lib/admin.js`).refuse(e, "#categories-error", error);
  }
  admin.done(e, "Category added.");
  return e.html(200, adminViews.categoriesPartial());
}, $apis.requireSuperuserAuth());

routerAdd("PATCH", "/admin/categories/{id}", (e) => {
  const admin = require(`${__hooks}/lib/admin.js`);
  const adminViews = require(`${__hooks}/admin-views.js`);
  try {
    admin.saveCategory(e.request.pathValue("id"), e.requestInfo().body, e.auth.getString("email"));
  } catch (error) {
    return require(`${__hooks}/lib/admin.js`).refuse(e, "#categories-error", error);
  }
  admin.done(e, "Category saved.");
  return e.html(200, adminViews.categoriesPartial());
}, $apis.requireSuperuserAuth());

routerAdd("DELETE", "/admin/categories/{id}", (e) => {
  const admin = require(`${__hooks}/lib/admin.js`);
  const adminViews = require(`${__hooks}/admin-views.js`);
  admin.deleteCategory(e.request.pathValue("id"), e.auth.getString("email"));
  admin.done(e, "Category deleted.");
  return e.html(200, adminViews.categoriesPartial());
}, $apis.requireSuperuserAuth());

routerAdd("GET", "/admin/view/settings", (e) => {
  return e.html(200, require(`${__hooks}/admin-views.js`).settingsPage(e));
}, $apis.requireSuperuserAuth());

routerAdd("PATCH", "/admin/settings", (e) => {
  const admin = require(`${__hooks}/lib/admin.js`);
  const adminViews = require(`${__hooks}/admin-views.js`);
  try {
    admin.saveSettings(e.requestInfo().body, e.auth.getString("email"));
  } catch (error) {
    return require(`${__hooks}/lib/admin.js`).refuse(e, "#settings-error", error);
  }
  admin.done(e, "Settings saved.");
  return e.html(200, adminViews.settingsPartial(e));
}, $apis.requireSuperuserAuth());

// "Set up the webhook for me" in Settings → Payments: adds the shop's webhook in Stripe, saves its secret
// and answers with the Stripe steps again (stripe-setup.html) for #stripe-setup-slot.
routerAdd("POST", "/admin/stripe/webhook", (e) => {
  const admin = require(`${__hooks}/lib/admin.js`);
  const adminViews = require(`${__hooks}/admin-views.js`);
  try {
    admin.setupWebhook(require(`${__hooks}/lib/origin.js`).siteOrigin(e), e.auth.getString("email"));
  } catch (error) {
    return admin.refuse(e, "#stripe-setup-error", error);
  }
  admin.done(e, "Webhook added in Stripe. Card orders now confirm the moment they're paid.");
  return e.html(200, adminViews.stripeSetupPartial(e));
}, $apis.requireSuperuserAuth());
