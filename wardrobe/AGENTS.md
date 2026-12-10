# Notes for coding agents

This is the `wardrobe` starter: one PocketBase whose hooks render every page of
a clothing shop. Read this before changing it.

## Where things are

- `pb_migrations/`: collections (categories, products, variants, color_photos, orders, order_items, customers, settings, subscribers, audit_log, staff (auth)), API rules and sample data. Add a
  new migration for a change; never edit one that has run.
- `pb_hooks/store.pb.js, checkout.pb.js, staff.pb.js, admin.pb.js, catalog.pb.js`: routes, the reconcile cron and record checks. A handler runs in its own context, so `require()` helpers
  inside it; top-level functions in a `.pb.js` file are not visible to handlers.
- `pb_hooks/views.js`: reads data and picks a template; `pb_hooks/lib/` holds the logic.
- `/admin` (owner only): `admin.pb.js` serves one public page that signs a superuser in with the PocketBase SDK, then loads
  each view from `/admin/view…` with that token. `admin-views.js` reads the data for `views/admin/`; `lib/admin.js` checks
  and saves the owner's changes. `pb_public/admin.js` sends the token on every htmx request and handles links and the back button.
- `pb_hooks/views/`: HTML templates (Go `html/template`): `layout.html`, `pages/`,
  `partials/` (pieces an htmx request gets back), `emails/`, `admin/` and the generated `icons.html`.
- `pb_public/`: styles, htmx, the Zen design system (`zen.css` is generated) and the sample photos in `samples/`.
- Link the shop's own CSS and JavaScript through `assets` in the template data (`{{.assets.style}}`, from
  `lib/assets.js`), never as a bare `/style.css`: the hashed link is what `assets.pb.js` lets browsers keep for a year.
  A new file in `pb_public` that pages load goes into `FILES` there. Modules import `/messages.js` and
  `/pocketbase.es.mjs` by their plain names; the import map in `views/scripts.html` points those at the hashed links,
  so add any new shared module to it too. htmx loads with `defer`: code that calls `htmx` runs from a module or an event.
- `layout.html` prefetches shop pages when a link is hovered or touched (speculation rules). A page with data that must
  be fresh goes in its exclusion list, or its links get `data-no-prefetch`; `shop.js` refreshes the cart count
  on a prefetched or back/forward page.
- Product photo links come from `imageUrl` in `views.js`: a WebP of 250 KB or less is sent as is, anything else
  as a PocketBase thumbnail (PocketBase makes WebP thumbnails as PNG, which is far larger).
- `pb_hooks/samples.pb.js`, `pb_hooks/lib/samples.js`, `pb_public/samples/`: sample photos only; safe to delete once the owner has real products.

## Rules that keep it safe

- Prices always come from the database, never the cart cookie or the request. Only the signed Stripe webhook (or the reconcile cron asking Stripe) marks an order paid.
  The one exception is demo mode (`lib/demo.js`), which is on only while no Stripe secret key is set (environment or admin) and cash on delivery is off: its own checkout marks an order paid, the order is flagged `demo`, and it never gets an email. Never let demo mode run when a key is set.
- Buyers can pay by card only while `http.payments().stripe` is true: a key is set and the owner hasn't turned card off
  (`settings.stripe_off`). The webhook and the reconcile cron check `stripe.configured()` instead, so card orders already
  started still settle after the switch goes off.
- Read Stripe keys only through `lib/stripe.js` (`secretKey()`, `webhookSecret()`, `keys()`): the environment variables
  `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` win, otherwise the key the owner saved in `/admin` → Settings is used.
  Saved keys live only in `payment_keys` (all rules null, key fields `hidden`); never copy them into `settings`, which
  is public, or into a view, log, audit entry or error message: show `stripe.mask(key)` instead. A new secret key is
  checked with Stripe (`stripe.checkKey`) before it is saved.
- The webhook's events are `stripe.WEBHOOK_EVENTS`: "Set up the webhook for me" (`POST /admin/stripe/webhook`,
  `admin.setupWebhook`) creates the endpoint in Stripe with exactly those, and the admin lists them for setting it up by
  hand. Change that list when `/stripe/webhook` starts or stops handling an event. Stripe returns a webhook's signing
  secret only when it is created, so never delete or replace an owner's existing endpoint on their behalf.
- A cash-on-delivery order (`payment = "cod"`) is created only by the shop's checkout while `settings.cod` is on, as `confirmed`, never `paid`.
  `POST /checkout` checks the cash limits and countries again (`settings.codFor`, `settings.codCountries`), and the
  order stores the fee it charged (`cod_fee`, already in `total`).
  Only a superuser marks its cash collected (`collected`, through `/admin`). Card statuses are pending → paid → fulfilled; cash ones are confirmed → fulfilled; both can be cancelled. Keep them apart (`orders.statusesFor`).
- Every `/admin/view…` and `/admin/…` change route needs `$apis.requireSuperuserAuth()`; staff tokens must not reach them.
- Stock is held per variant at checkout and given back when a checkout expires or fails; keep both sides in the same transaction.
- Templates escape every value; use `{{raw}}` only for HTML the owner wrote. Product descriptions are written as plain
  text in `/admin` and stored as HTML made by `lib/prose.js` (which escapes it); keep that round trip lossless.
- A refusal about one field names it (`invalid(field, …)` in `lib/admin.js`, `{ problem, field }` from `lib/buyer.js`)
  so the page shows the message under that field (`fieldError` in `pb_public/messages.js`).
- Build htmx trigger headers (`HX-Trigger…`) with `http.triggerJson`, never plain `JSON.stringify`: browsers read headers
  as Latin-1, so an arrow, `€` or an accented name would arrive garbled.
- Copy a list PocketBase returns (`[...records]`) before sorting or reversing it.
- The cart drawer is a modal dialog: `shop.js` makes the rest of the page `inert` while it is open and puts focus back on
  what opened it. Cart buttons have ids (`drawer-plus-{variant}`…) so htmx refocuses them after a swap; keep the ids.
- htmx reports a request whose element was swapped out from an ancestor still on the page; read the element that made
  it from `event.detail.requestConfig.elt`, not `event.detail.elt`.
- Text on the shop that names a way to pay comes from `http.payments()`; don't hard-code Stripe in a template.

## Changing a running app

Its owner's users depend on it. Change a copy first: on PocketBase Cloud, make a
preview (`create_preview`), change the preview, send the owner its link, and
ship it when they agree. Change live only when the owner asks for that.
