/// <reference path="../pb_data/types.d.ts" />

// Stripe keys the owner pastes into /admin → Settings → Payments, for a shop that doesn't set
// them as environment variables. One record. Every API rule is null, so only superusers can
// read or change it, and both fields are hidden from API responses to anyone else. The server's
// environment variables (STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET) win over these; see lib/stripe.js.
// `settings` stays public for the shop, so keys never go there.
migrate((app) => {
  const keys = new Collection({
    type: "base",
    name: "payment_keys",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "text", name: "stripe_secret_key", max: 255, hidden: true, pattern: "^$|^(sk|rk)_(test|live)_[A-Za-z0-9]+$", help: "Stripe secret key (sk_test_… or sk_live_…). Used only when STRIPE_SECRET_KEY isn't set on the server." },
      { type: "text", name: "stripe_webhook_secret", max: 255, hidden: true, pattern: "^$|^whsec_\\S+$", help: "Webhook signing secret (whsec_…). Used only when STRIPE_WEBHOOK_SECRET isn't set on the server." },
      { type: "autodate", name: "created", onCreate: true, onUpdate: false },
      { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
    ],
  });
  app.save(keys);
  app.save(new Record(keys));
}, (app) => {
  app.delete(app.findCollectionByNameOrId("payment_keys"));
});
