/// <reference path="../pb_data/types.d.ts" />

// Cash on delivery: a buyer places the order in the shop and pays the courier.
// Such an order is "confirmed" (to ship, not paid yet) and its stock stays held;
// the owner marks the cash collected in the admin pages (/admin).
const STATUSES = ["pending", "paid", "confirmed", "fulfilled", "cancelled"];
const OLD_STATUSES = ["pending", "paid", "fulfilled", "cancelled"];

migrate((app) => {
  const orders = app.findCollectionByNameOrId("orders");
  orders.fields.getByName("status").values = STATUSES;
  orders.fields.add(new SelectField({
    name: "payment",
    maxSelect: 1,
    values: ["stripe", "cod"],
    help: "stripe: paid by card at checkout. cod: cash on delivery, paid to the courier.",
  }));
  orders.fields.add(new TextField({ name: "phone", max: 40, help: "Buyer's phone, for a cash-on-delivery order" }));
  orders.fields.add(new DateField({ name: "collected", help: "When the cash for a cash-on-delivery order was collected" }));
  app.save(orders);
  app.db().newQuery("UPDATE orders SET payment = 'stripe' WHERE payment = ''").execute();

  const settings = app.findCollectionByNameOrId("settings");
  settings.fields.add(new BoolField({
    name: "cod",
    help: "Offer cash on delivery at checkout. The buyer gives a phone and address; you collect the money when it arrives.",
  }));
  app.save(settings);
}, (app) => {
  const settings = app.findCollectionByNameOrId("settings");
  settings.fields.removeByName("cod");
  app.save(settings);

  // A confirmed order was taken for delivery, which is the nearest thing the old statuses have to "paid".
  app.db().newQuery("UPDATE orders SET status = 'paid' WHERE status = 'confirmed'").execute();
  const orders = app.findCollectionByNameOrId("orders");
  for (const name of ["payment", "phone", "collected"]) orders.fields.removeByName(name);
  orders.fields.getByName("status").values = OLD_STATUSES;
  app.save(orders);
});
