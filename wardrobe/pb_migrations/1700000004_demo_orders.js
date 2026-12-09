/// <reference path="../pb_data/types.d.ts" />

// Marks orders placed in demo mode (no STRIPE_SECRET_KEY): nobody paid for them.
// The demo checkout form gets a per-visitor rate limit like the other public forms.
const DEMO_LIMIT = { label: "POST /demo/", maxRequests: 30, duration: 60, audience: "" };

function setDemoLimit(app, keep) {
  const settings = app.settings();
  const limits = JSON.parse(JSON.stringify(settings.rateLimits));
  const rules = (limits.rules || []).filter((rule) => rule.label !== DEMO_LIMIT.label);
  unmarshal({ rateLimits: { enabled: limits.enabled, rules: keep ? [...rules, DEMO_LIMIT] : rules } }, settings);
  app.save(settings);
}

migrate((app) => {
  const orders = app.findCollectionByNameOrId("orders");
  orders.fields.add(new BoolField({ name: "demo", help: "Placed in demo mode: no payment was taken and nothing should ship" }));
  app.save(orders);
  setDemoLimit(app, true);
}, (app) => {
  setDemoLimit(app, false);
  const orders = app.findCollectionByNameOrId("orders");
  orders.fields.removeByName("demo");
  app.save(orders);
});
