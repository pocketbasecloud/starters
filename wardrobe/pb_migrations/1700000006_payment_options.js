/// <reference path="../pb_data/types.d.ts" />

// Payment options the owner sets in /admin → Settings → Payments:
// - stripe_off turns card checkout off while the Stripe keys stay on the server. It is "off"
//   rather than "on" so a shop that already takes cards keeps taking them after this migration.
// - Cash on delivery can carry a fee, accept only orders within a range, only ship to some
//   countries, and show the buyer a note. Amounts are in minor units, like every price.
// An order records the cash-on-delivery fee it was charged; its total already includes it.
const SETTINGS_FIELDS = ["stripe_off", "cod_fee", "cod_min", "cod_max", "cod_countries", "cod_note"];

migrate((app) => {
  const settings = app.findCollectionByNameOrId("settings");
  settings.fields.add(new BoolField({
    name: "stripe_off",
    help: "Turn card payments off without removing STRIPE_SECRET_KEY. Webhooks still settle card orders already started.",
  }));
  settings.fields.add(new NumberField({ name: "cod_fee", min: 0, onlyInt: true, help: "Added to a cash-on-delivery order, in minor units (cents). 0 for none." }));
  settings.fields.add(new NumberField({ name: "cod_min", min: 0, onlyInt: true, help: "Smallest order (subtotal plus shipping, minor units) that can pay cash on delivery. 0 for no minimum." }));
  settings.fields.add(new NumberField({ name: "cod_max", min: 0, onlyInt: true, help: "Largest order (subtotal plus shipping, minor units) that can pay cash on delivery. 0 for no limit." }));
  settings.fields.add(new TextField({ name: "cod_countries", max: 1000, help: "Comma-separated country codes that can pay cash on delivery, such as VN,SG. Empty: every ship-to country." }));
  settings.fields.add(new TextField({ name: "cod_note", max: 300, help: "Shown to buyers who choose cash on delivery, at checkout and in their confirmation." }));
  app.save(settings);

  const orders = app.findCollectionByNameOrId("orders");
  orders.fields.add(new NumberField({ name: "cod_fee", min: 0, onlyInt: true, help: "Cash-on-delivery fee charged on this order, in minor units. Included in total." }));
  app.save(orders);
}, (app) => {
  const orders = app.findCollectionByNameOrId("orders");
  orders.fields.removeByName("cod_fee");
  app.save(orders);

  const settings = app.findCollectionByNameOrId("settings");
  for (const name of SETTINGS_FIELDS) settings.fields.removeByName(name);
  app.save(settings);
});
