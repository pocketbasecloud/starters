# Notes for coding agents

This is the `wardrobe` starter: one PocketBase whose hooks render every page of
a clothing shop. Read this before changing it.

## Where things are

- `pb_migrations/`: collections (categories, products, variants, color_photos, orders, order_items, customers, settings, subscribers, audit_log, staff (auth)), API rules and sample data. Add a
  new migration for a change; never edit one that has run.
- `pb_hooks/store.pb.js, checkout.pb.js, staff.pb.js, catalog.pb.js`: routes, the reconcile cron and record checks. A handler runs in its own context, so `require()` helpers
  inside it; top-level functions in a `.pb.js` file are not visible to handlers.
- `pb_hooks/views.js`: reads data and picks a template; `pb_hooks/lib/` holds the logic.
- `pb_hooks/views/`: HTML templates (Go `html/template`): `layout.html`, `pages/`,
  `partials/` (pieces an htmx request gets back), `emails/` and the generated `icons.html`.
- `pb_public/`: styles, htmx, the Zen design system (`zen.css` is generated) and the sample photos in `samples/`.
- `pb_hooks/samples.pb.js`, `pb_hooks/lib/samples.js`, `pb_public/samples/`: sample photos only; safe to delete once the owner has real products.

## Rules that keep it safe

- Prices always come from the database, never the cart cookie or the request. Only the signed Stripe webhook (or the reconcile cron asking Stripe) marks an order paid.
  The one exception is demo mode (`lib/demo.js`), which is on only while `STRIPE_SECRET_KEY` is unset: its own checkout marks an order paid, the order is flagged `demo`, and it never gets an email. Never let demo mode run when a key is set.
- Stock is held per variant at checkout and given back when a checkout expires or fails; keep both sides in the same transaction.
- Templates escape every value; use `{{raw}}` only for HTML the owner wrote.
- Copy a list PocketBase returns (`[...records]`) before sorting or reversing it.

## Changing a running app

Its owner's users depend on it. Change a copy first: on PocketBase Cloud, make a
preview (`create_preview`), change the preview, send the owner its link, and
ship it when they agree. Change live only when the owner asks for that.
