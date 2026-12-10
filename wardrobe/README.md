# Wardrobe starter

A clothing shop for a small brand: sizes and colours per product, a gallery
that follows the colour you pick, a slide-out cart, Stripe Checkout and cash
on delivery, receipt emails, an admin for the owner at `/admin`, and staff
pages for orders and stock. Card details never touch your server.

## Change these first

Sign in at `/admin` with your PocketBase superuser email and password. Steps
1 to 3 are all done there.

1. **Name and look**: in *Settings*, set the shop name, currency, tagline,
   shipping fee, free-shipping threshold and ship-to countries. Leave the
   countries empty only if you don't ship: Stripe then asks for no address and
   no shipping is charged.
2. **Products**: replace the samples under *Products*. Type prices as you'd
   say them (`28.00`); fill *Original price, for a sale* to show a sale
   badge; tick **Featured** to list it first with a bestseller badge, and
   **Show in the shop** to put it on sale.
3. **Sizes, colours and stock**: on a product, add each colour with its sizes
   and stock, then its photos, so the gallery switches when a buyer picks that
   colour. Photos load fastest as WebP, about 1200 × 1500 px and under 250 KB:
   the shop sends those as they are. Larger photos and JPEG or PNG are resized
   by PocketBase instead (WebP comes out of that as PNG, several times bigger).
4. **Checkout**: add your two [Stripe keys](#checkout), turn on
   [cash on delivery](#cash-on-delivery), or both. Until one of them is on the
   shop runs in demo mode, so you can try a purchase straight away. The keys,
   both switches and the cash options are in `/admin` → *Settings* →
   *Payments*.
5. **Sample photos**: the bundled photos are from Unsplash (see
   `pb_public/samples/CREDITS.md`). Replace them with your own before launch,
   then delete `pb_hooks/samples.pb.js`, `pb_hooks/lib/samples.js` and
   `pb_public/samples`.

## Checkout

Card payments need two things from Stripe: a secret key and a webhook. The
quickest way is `/admin` → *Settings* → *Payments* → *Connect Stripe*:

1. **Secret key**: **Open API keys in Stripe** goes to the right page in
   Stripe. Copy the secret key, paste it and press **Save key**.
2. **Webhook**: press **Set up the webhook for me**. The shop adds its address
   (`https://<your site>/stripe/webhook`) to your Stripe account with the four
   events below and saves the signing secret Stripe returns. Stripe has to
   reach the shop's public address, so do this on the deployed shop, not on
   your own computer. *Or set it up by hand* lists the same steps to do in
   Stripe yourself.

Once both are done the box says *Stripe is connected*. Start with test keys
(`sk_test_…`); for real payments do both steps again with Test mode off in
Stripe. You can also set the keys as environment variables on the PocketBase
instance and redeploy: a key set on the server wins over one saved in the admin
(see [where the keys are kept](#where-the-keys-are-kept)).

| Key | Variable | Where to find it |
| --- | --- | --- |
| Secret key | `STRIPE_SECRET_KEY` | Stripe → Developers → API keys (`sk_live_…` or `sk_test_…`) |
| Webhook signing secret | `STRIPE_WEBHOOK_SECRET` | Stripe → Developers → Webhooks → add a destination `https://<your site>/stripe/webhook` (the admin shows this address with a **Copy** button) with the events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` and `checkout.session.expired`; copy its signing secret (`whsec_…`) |

### Demo mode

Until a Stripe secret key is set or cash on delivery is turned on, the shop
runs in **demo mode**, so a purchase works right after you deploy. Every page
says *Demo store*, and checkout goes to the shop's own page at
`/demo/pay/{order}` instead of Stripe. It asks for no card and takes no money:

- **Pay** marks the order paid and shows the thanks page.
- **Try a declined card** shows a decline and keeps the order open.
- **Back to cart** cancels the order and puts its stock back, as Stripe's back
  link does. After 31 minutes an unpaid demo checkout can't be paid, and the
  reconcile cron puts its stock back.

Demo orders are flagged `demo` and carry a **Demo** label on `/staff`. They
send no email and create no `customers` record. Adding a Stripe key or
turning on cash on delivery ends demo mode. Before you launch, delete the demo orders in the admin. A paid demo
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

### Where the keys are kept

Keys pasted in the admin are saved in the `payment_keys` collection: one
record that only superusers can read, with both key fields hidden from the
API. They never go in `settings`, which every visitor can read. Before a new
secret key is saved the shop asks Stripe whether it works, so a typo, a
publishable `pk_` key or a key Stripe rejects is refused under the box. After
that the admin shows only the key's start and last four characters, such as
`sk_test_…4242`, and the audit log records that same short form. To replace
or delete a saved key, open *Change or remove the key* (or *the secret*) under
its step.

Saved keys live in the database, so they are also in its backups and any
superuser can read them in the PocketBase dashboard. To keep them out of the
database, set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` on the server
instead. Each variable that is set wins over a saved key: the admin shows it
as *Set on the server*, has no box for it, and offers to remove a key saved
there before.

### Turning card payments on and off

`/admin` → *Settings* → *Payments* shows whether a secret key is set, whether
it is a **Test mode** or **Live mode** key, and whether the webhook signing
secret is set.

The **Card (Stripe)** switch there turns card checkout off and on at once, with
no redeploy and without touching the keys. While it is off the shop stops
offering cards. A card checkout that had already started still finishes: the
webhook and the 15-minute check keep working. With card and cash on delivery
both off, a shop with a key is browse-only; demo mode never comes back while a
key is set. The switch is greyed out until a secret key is set.

### Cash on delivery

Turn it on in `/admin` → *Settings* → *Payments*. It needs no keys. The cart
then goes to the shop's own checkout page, where the buyer picks *Card* or
*Cash on delivery* (only cash when card payments are off). For cash,
they give their name, phone, email and address. The order is **confirmed** at
once: its stock is held, the buyer gets a confirmation email that says how
much cash to have ready, and staff see it on `/staff` with a *Cash on
delivery* label and the phone number for the courier.

When the courier hands you the cash, open the order in `/admin` and press
**Mark cash collected**. On *Orders*, the payment filter *Cash to collect*
lists the orders still waiting for it. Cancelling a cash order puts its stock back; if the cash was
already collected, the order's history reminds you to give it back.

Under the switch, *Cash on delivery options* set:

- **Cash fee**: added to every cash order. The checkout shows it as its own
  line and in the total; so do the thanks page, the confirmation email and the
  order in `/admin`. The order keeps the fee it was charged (`cod_fee`).
- **Smallest order** and **Largest order**: cash is only offered for orders in
  that range, counting the subtotal plus shipping before the fee. Leave them
  empty for no limit. Outside the range the cash option is greyed out with the
  reason; with card payments off the checkout says why and asks the buyer to
  change their cart.
- **Take cash in**: tick the ship-to countries where couriers take cash. Tick
  none to take it everywhere you ship. The checkout's country list then holds
  only those, and says to pay by card for anywhere else.
- **Note for cash buyers**: up to 300 characters, shown at checkout, on the
  thanks page and in the confirmation email (for example, "The courier calls
  before delivery").

The server checks every one of these again when the order is placed.

## Admin

`/admin` is for the owner: only PocketBase superusers can sign in, and it
asks for the one-time code too if you turned that on. It has:

- **Overview**: sales over the last 30 days, orders over the last 7, orders
  to ship, cash still to collect, recent orders and sizes running low.
- **Orders**: every order, filtered by state or payment and searchable by
  number, name or email. An order shows what was bought, the customer, the
  payment (with a link to it in Stripe) and its history. Change its status or
  mark its cash collected there.
- **Products**: add and edit products, categories, colours, sizes, stock and
  photos. A new product stays hidden until you tick *Show in the shop*.
  Write descriptions as plain text: a blank line starts a new paragraph, a
  line starting with `- ` is a bullet point and `**two stars**` make words
  bold. Drop photos on a colour's box to upload them.
- **Settings**: payments (the card switch, the Stripe keys and webhook
  address, and the cash on delivery options), shop name, ship-to countries,
  shipping and currency.

Saves show a short message in the corner. Anything that can't be undone
(cancelling an order, deleting a product, size, category or photo) asks first,
and leaving a form with unsaved changes asks too.

Every change is written to `audit_log` with who made it. The PocketBase
dashboard (`/_/`) still works for anything the admin doesn't cover.

## Your team

Add staff in the PocketBase dashboard under `staff`; there is no public
sign-up. Staff sign in at `/staff` to see orders to ship (paid by card or cash
on delivery), mark them fulfilled or cancelled, and restock sizes and colours
that are running low (at or below *Low stock* in *Settings*). Staff can't open
`/admin`. Every change is written to `audit_log` with who made it.

## Run a public demo

To let anyone try the whole purchase on a shared instance, the simplest way is
to add no Stripe key: [demo mode](#demo-mode) takes no money and
sends no email. Then:

- Raise `stock` on the variants, so early visitors don't sell a size out for
  everyone after them. A paid demo order keeps its stock, as a real one would.
- Don't give visitors a staff login: `/staff` shows every buyer's email and
  shipping address.
- Leave cash on delivery off. Turning it on ends demo mode, and every order
  becomes a real cash order with a confirmation email.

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
| `pb_hooks/store.pb.js` | Shop pages: `/`, `/shop/catalog`, `/products/{slug}`, `/policies/{slug}`, `/thanks`, `/newsletter`, and the shop's "not found" page for addresses that don't exist |
| `pb_hooks/checkout.pb.js` | Cart and cart drawer, the checkout page and `/checkout`, `/stripe/webhook`, the demo checkout `/demo/pay/{order}` and the reconcile cron |
| `pb_hooks/staff.pb.js` | `/staff` orders and stock; its data routes need a staff token |
| `pb_hooks/admin.pb.js` | `/admin`: the sign-in page, then views and changes that need a superuser token |
| `pb_hooks/admin-views.js` | Reads data for the admin views and picks a template from `views/admin/` |
| `pb_hooks/catalog.pb.js` | Checks variants and products before they are saved |
| `pb_hooks/lib/` | Cart cookie, Stripe calls and signature check, demo mode, buyer details, orders, admin changes, settings, sizes, mail, audit log |
| `pb_hooks/views/` | Templates: `pages/`, `partials/`, `emails/`, `admin/` and the layout |
| `pb_public/style.css` | Layout and look of the shop and `/staff` |
| `pb_public/shop.js` | The cart drawer, filters, the size check before *Add to cart*, and what is read out to screen readers |
| `pb_public/admin.js`, `admin.css` | Sign-in, page changes and look of `/admin` |
| `pb_hooks/assets.pb.js`, `lib/assets.js` | Speed: CSS and JavaScript are linked with a hash of their contents (`/style.css?v=…`) and browsers keep them for a year, getting a new link when a file changes; fonts and sample photos are kept for 30 days |

The shipping, returns, size guide and privacy pages are written from your
`settings`; edit their wording in `pb_hooks/views.js`. So are the three
promises under the home hero and next to *Add to cart* (`promises` in
`views.js`): your shipping note, returns, and the ways to pay that are on
right now, so they never mention Stripe while only cash on delivery is on.

`STRIPE_API_URL` is only for tests: it points the starter at a fake Stripe.
