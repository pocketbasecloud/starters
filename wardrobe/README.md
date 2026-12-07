# Wardrobe starter

A clothing shop for a small brand: sizes and colours per product, a gallery
that follows the colour you pick, a slide-out cart, Stripe Checkout, receipt
emails, and staff pages for orders and stock. Card details never touch your
server.

## Change these first

1. **Name and look**: set *Application name* in PocketBase settings, and the
   currency, tagline, shipping fee, free-shipping threshold and ship-to
   countries in the `settings` collection. Leave the countries empty only if
   you don't ship: Stripe then asks for no address and no shipping is charged.
2. **Products**: replace the samples in `products`. Price is in cents
   (`2800` is 28.00); set `compare_at_price` to show a sale badge; tick
   **featured** for the bestseller badge and **active** to show it.
3. **Sizes, colours and stock**: each row in `variants` is one colour and
   size of a product, with its own stock. Photos for a colour go in
   `color_photos`, so the gallery switches when a buyer picks that colour.
4. **Checkout**: add the two Stripe keys below.
5. **Sample photos**: the bundled photos are from Unsplash (see
   `pb_public/samples/CREDITS.md`). Replace them with your own before launch,
   then delete `pb_hooks/samples.pb.js`, `pb_hooks/lib/samples.js` and
   `pb_public/samples`.

## Checkout

Set these environment variables on the PocketBase instance, then redeploy:

| Variable | Where to find it |
| --- | --- |
| `STRIPE_SECRET_KEY` | Stripe → Developers → API keys (`sk_live_…` or `sk_test_…`) |
| `STRIPE_WEBHOOK_SECRET` | Stripe → Developers → Webhooks → add a destination `https://<your site>/stripe/webhook` with the events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` and `checkout.session.expired`; copy its signing secret (`whsec_…`) |

Until `STRIPE_SECRET_KEY` is set, the shop is browse-only and product pages
show **Not on sale yet**.

With the key set, the cart lives in a cookie and prices are always read from
your database. Checkout reserves the stock and creates a pending order before
sending the buyer to Stripe; the session expires after 31 minutes, or at once
if the buyer follows Stripe's back link to the shop. The signed
webhook marks the order paid, records the customer, emails a receipt and
writes the audit log. An expired or failed payment cancels the order and puts
the stock back. A cron asks Stripe every 15 minutes about any checkout a
webhook missed. Forged, stale or repeated webhooks are ignored.

Receipts go out through PocketBase's mail settings (*Settings → Mail*). Set
*Application URL* too, so Stripe sends buyers back to the right address.

Use test keys and the card `4242 4242 4242 4242` first. To go live, switch to
live keys and add a live webhook with the same four events.

## Your team

Add staff in the admin under `staff`; there is no public sign-up. Staff sign
in at `/staff` to see paid orders and mark them fulfilled or cancelled, and to
restock sizes and colours that are running low (at or below `low_stock` in
`settings`). Every change is written to `audit_log` with who made it.

## Where things are

| File | What it does |
| --- | --- |
| `pb_hooks/store.pb.js` | Shop pages: `/`, `/shop/catalog`, `/products/{slug}`, `/policies/{slug}`, `/thanks`, and `/newsletter` |
| `pb_hooks/checkout.pb.js` | Cart and cart drawer, `/checkout`, `/stripe/webhook` and the reconcile cron |
| `pb_hooks/staff.pb.js` | `/staff` orders and stock; its data routes need a staff token |
| `pb_hooks/catalog.pb.js` | Checks variants and products before they are saved |
| `pb_hooks/lib/` | Cart cookie, Stripe calls and signature check, orders, settings, sizes, mail, audit log |
| `pb_hooks/views/` | Templates: `pages/`, `partials/`, `emails/` and the layout |
| `pb_public/style.css` | Layout and look |

The shipping, returns, size guide and privacy pages are written from your
`settings`; edit their wording in `pb_hooks/views.js`.

`STRIPE_API_URL` is only for tests: it points the starter at a fake Stripe.
