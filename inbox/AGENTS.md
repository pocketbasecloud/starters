# Notes for coding agents

This is the `inbox` starter (Your Inbox): one PocketBase whose hooks render every page and
receive mail from Resend. Read this before changing it.

## Where things are

- `pb_migrations/`: collections (settings, threads, messages, users (sign-up closed; the superuser is the only login)), API rules and sample data. Add a
  new migration for a change; never edit one that has run.
- `pb_hooks/inbox.pb.js`: routes. A handler runs in its own context, so `require()` helpers
  inside it; top-level functions in a `.pb.js` file are not visible to handlers.
- `pb_hooks/views.js`: reads data and picks a template; `pb_hooks/lib/` holds the logic.
- `pb_hooks/views/`: HTML templates (Go `html/template`): `layout.html`, `pages/`,
  `partials/` (pieces an htmx request gets back) and the generated `icons.html`.
- `pb_public/`: styles, htmx and the Zen design system (`zen.css` is generated).

## Rules that keep it safe

- `/resend/webhook` must verify the Svix signature before anything else, and the email body always comes from Resend's API, never from the webhook payload.
- Email HTML is shown only through `emailDocument` in a sandboxed `srcdoc` frame: never add `allow-scripts`, never render it with `{{raw}}`.
- Every `/app/*` route needs the superuser; writes go through routes, the API rules keep `create`/`update`/`delete` closed.
- Sends save the message first and use its id as Resend's `Idempotency-Key`.
- The Resend key and webhook secret live in the superuser-only `settings` record (hidden fields), written only by `lib/setup.js`; there are no environment variables to set. `RESEND_API_URL` exists only for tests.
- JSON fields read in the JSVM are raw bytes: read lists with `addresses.listField`.
- Copy a list PocketBase returns (`[...records]`) before sorting or reversing it.

## Changing a running app

Its owner's users depend on it. Change a copy first: on PocketBase Cloud, make a
preview (`create_preview`), change the preview, send the owner its link, and
ship it when they agree. Change live only when the owner asks for that.

## Tests

From the starters folder of the PocketBase Cloud repository:
`node tests/starters.test.mjs inbox` runs this starter's tests on a real PocketBase with a fake Resend.
