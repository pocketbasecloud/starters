/// <reference path="../pb_data/types.d.ts" />

routerAdd("GET", "/{$}", (e) => {
  const views = require(`${__hooks}/views.js`);
  const query = e.request.url.query();
  return e.html(200, views.home(e, { category: query.get("category"), size: query.get("size"), color: query.get("color"), sort: query.get("sort"), q: query.get("q") }));
});

routerAdd("GET", "/shop/catalog", (e) => {
  const views = require(`${__hooks}/views.js`);
  const query = e.request.url.query();
  const filters = { category: query.get("category"), size: query.get("size"), color: query.get("color"), sort: query.get("sort"), q: query.get("q") };
  e.response.header().set("HX-Push-Url", views.shopUrl(filters));
  return e.html(200, views.catalog(filters));
});

routerAdd("GET", "/products/{slug}", (e) => {
  const views = require(`${__hooks}/views.js`);
  const html = views.product(e, e.request.pathValue("slug"), e.request.url.query().get("color"));
  return html === null ? e.html(404, views.notFound(e)) : e.html(200, html);
});

// The size and colour picker; an htmx request swaps it when a colour is chosen.
routerAdd("GET", "/products/{slug}/picker", (e) => {
  const views = require(`${__hooks}/views.js`);
  const html = views.picker(e, e.request.pathValue("slug"), e.request.url.query().get("color"));
  if (html === null) throw new NotFoundError("Product not found");
  return e.html(200, html);
});

routerAdd("GET", "/thanks", (e) => {
  const views = require(`${__hooks}/views.js`);
  const cart = require(`${__hooks}/lib/cart.js`);
  const order = e.request.url.query().get("order");
  if (order) cart.clear(e);
  return e.html(200, views.thanks(e, order));
});

routerAdd("GET", "/thanks/status", (e) => {
  const views = require(`${__hooks}/views.js`);
  const query = e.request.url.query();
  return e.html(200, views.orderStatus(query.get("order"), query.get("attempt")));
});

routerAdd("GET", "/policies/{slug}", (e) => {
  const views = require(`${__hooks}/views.js`);
  const html = views.policy(e, e.request.pathValue("slug"));
  return html === null ? e.html(404, views.notFound(e)) : e.html(200, html);
});

// Newsletter sign-up from the footer. Saves the email once; a repeat sign-up is not an error.
routerAdd("POST", "/newsletter", (e) => {
  const views = require(`${__hooks}/views.js`);
  const http = require(`${__hooks}/lib/http.js`);
  const body = e.requestInfo().body;
  if (http.isBot(body)) return e.html(200, views.newsletter("done"));
  const email = String(body.email || "").trim().toLowerCase().slice(0, 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return e.html(422, views.newsletter("invalid"));
  try {
    $app.findFirstRecordByData("subscribers", "email", email);
  } catch {
    const record = new Record($app.findCollectionByNameOrId("subscribers"));
    record.set("email", email);
    $app.save(record);
  }
  return e.html(200, views.newsletter("done"));
});
