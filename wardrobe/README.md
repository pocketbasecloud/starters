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
4. **Checkout**: add the two Stripe keys below. Until then the shop runs in
   demo mode, so you can try a purchase straight away.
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

### Demo mode

Until `STRIPE_SECRET_KEY` is set, the shop runs in **demo mode**, so a purchase
works right after you deploy. Every page says *Demo store*, and checkout goes
to the shop's own page at `/demo/pay/{order}` instead of Stripe. It asks for no
card and takes no money:

- **Pay** marks the order paid and shows the thanks page.
- **Try a declined card** shows a decline and keeps the order open.
- **Back to cart** cancels the order and puts its stock back, as Stripe's back
  link does. After 31 minutes an unpaid demo checkout can't be paid, and the
  reconcile cron puts its stock back.

Demo orders are flagged `demo` and carry a **Demo** label on `/staff`. They
send no email and create no `customers` record. Setting the Stripe key ends
demo mode. Before you launch, delete the demo orders in the admin. A paid demo
order keeps the stock it took, so set the stock again too.

To keep a shop with no key browse-only instead, set `DEMO_CHECKOUT=off`.
Product pages then show **Not on sale yet**.

### How checkout works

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

## Run a public demo

To let anyone try the whole purchase on a shared instance, the simplest way is
to leave `STRIPE_SECRET_KEY` unset: [demo mode](#demo-mode) takes no money and
sends no email. Then:

- Raise `stock` on the variants, so early visitors don't sell a size out for
  everyone after them. A paid demo order keeps its stock, as a real one would.
- Don't give visitors a staff login: `/staff` shows every buyer's email and
  shipping address.

To show Stripe's own checkout page instead, use Stripe test keys only
(`sk_test_…`, and a webhook made in test mode). Checkout then says *Test mode*.
Buyers pay with `4242 4242 4242 4242`, any future date and any CVC, and
`4000 0000 0000 0002` is declined. No money moves. In that case also:

- Say so in the bar at the top of every page: `shipping_note` in `settings`,
  for example *Demo store: pay with test card 4242 4242 4242 4242, any future
  date and CVC. No real money is taken.*
- Turn off mail in *Settings → Mail* (PocketBase Cloud turns its own mail on
  for a new instance). Otherwise anyone could type someone else's address at
  checkout and a receipt would go there. The thanks page still shows the
  order.

## Where things are

| File | What it does |
| --- | --- |
| `pb_hooks/store.pb.js` | Shop pages: `/`, `/shop/catalog`, `/products/{slug}`, `/policies/{slug}`, `/thanks`, and `/newsletter` |
| `pb_hooks/checkout.pb.js` | Cart and cart drawer, `/checkout`, `/stripe/webhook`, the demo checkout `/demo/pay/{order}` and the reconcile cron |
| `pb_hooks/staff.pb.js` | `/staff` orders and stock; its data routes need a staff token |
| `pb_hooks/catalog.pb.js` | Checks variants and products before they are saved |
| `pb_hooks/lib/` | Cart cookie, Stripe calls and signature check, demo mode, orders, settings, sizes, mail, audit log |
| `pb_hooks/views/` | Templates: `pages/`, `partials/`, `emails/` and the layout |
| `pb_public/style.css` | Layout and look |

The shipping, returns, size guide and privacy pages are written from your
`settings`; edit their wording in `pb_hooks/views.js`.

`STRIPE_API_URL` is only for tests: it points the starter at a fake Stripe.
