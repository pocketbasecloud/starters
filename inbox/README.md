# Your Inbox

An open-source inbox for your own domain, in one PocketBase. Mail sent to
`anything@your-domain` arrives through [Resend](https://resend.com), lands in
threaded conversations, and you reply from the address it was sent to.

- Threads by `In-Reply-To` and `References`, then by sender and subject
- Inbox, Sent, Archive and Trash; search; unread counts; live updates
- Reply and write new emails with a signature
- Attachments both ways: drag and drop, paste, image previews
- Archive and trash with **Undo**; the next conversation opens on its own
- Keyboard first: `j` `k` `e` `#` `r` `c` `/` `⌘↵` (press `?` for all)
- Email HTML renders in a sandboxed frame with no scripts; remote images,
  and the trackers in them, stay blocked until you ask
- Signed webhooks (Svix) are verified; a repeated delivery is stored once
- A send that fails shows why and can be retried without sending twice

No separate server, no Node, no build step: hooks render the pages with
PocketBase's template engine and [htmx](https://htmx.org) swaps them in.

## Set it up with an AI agent

Paste this into Claude Code, or any coding agent with a terminal:

```text
Set up Your Inbox for me by following
https://github.com/pocketbasecloud/starters/blob/main/inbox/AGENT_SETUP.md
Do everything you can yourself and ask me only for what the runbook marks as mine.
```

You pick the domain, sign in to Resend and PocketBase Cloud
when asked, and approve the DNS change. The agent creates the Resend domain, key
and webhook through Resend's API, and adds the DNS records itself when it can
reach your DNS provider, or hands you Resend's one-click **Auto configure**
(Cloudflare, Vercel, GoDaddy, IONOS and others). The rest of this page is the
same setup by hand.

## What you need

- A Resend account.
- To reply and send: a domain, or a subdomain such as `support.example.com`,
  whose DNS you can edit. Receiving replaces the domain's MX records: if the
  root domain already gets mail elsewhere (Google Workspace, Fastmail), use a
  subdomain.

## Try it first, without a domain

Skip the domain and DNS: every Resend account has its own catch-all receiving
address at `<id>.resend.app`. Do steps 1.3 (API key), 2a or 2b and **Finish**
below, leaving `domain` empty. Mail you send to `anything@<id>.resend.app`
(Resend → **Emails → Receiving → ⋯ → Receiving address**) shows up in the
inbox. Replies and new emails stay off until you add your domain (steps 1.1
and 1.2) and set `domain`; then you reply from `default_address@your-domain`.

## 1. Set up Resend

1. **Domains → Add domain**, enter your domain and add the DNS records Resend
   shows, or click **Auto configure** if your DNS provider offers it. The SPF
   and DKIM records let you send.
2. On the same domain, turn on **receiving** and add the **MX** record Resend
   shows. Wait until the domain says *Verified*.
3. **API Keys → Create API key** with **Full access** (reading received mail
   needs it). Copy the `re_…` key.

The webhook comes last, once you have your PocketBase's address.

## 2a. Run it on PocketBase Cloud

With the [`pbc` CLI](https://pocketbasecloud.com/docs/), from a clone of this
repository:

```sh
git clone https://github.com/pocketbasecloud/starters && cd starters/inbox
pbc pocketbase deploy --new inbox
pbc pocketbase info --name inbox
```

The last command prints your address, such as `https://inbox-abc.pocketbasecloud.com`.
In Resend, **Webhooks → Add endpoint**: URL `<your address>/resend/webhook`,
event `email.received`. Copy its signing secret (`whsec_…`), then:

```sh
pbc env set RESEND_API_KEY=re_… RESEND_WEBHOOK_SECRET=whsec_… --target pocketbase --name inbox
pbc pocketbase superuser sync --email you@example.com --password 'a-long-password' --name inbox
```

The instance restarts with the keys. Go to **Finish** below.

Prefer the portal? *Deploy* Your Inbox from
[the template page](https://pocketbasecloud.com/templates/inbox-starter/), then
add the two variables on the instance's **Environment Variables** page.

## 2b. Self-host it

Download [PocketBase](https://pocketbase.io/docs/) 0.41 or newer into this
folder. On a server whose DNS name (say `mail.example.com`) points at it:

```sh
export RESEND_API_KEY=re_…
export RESEND_WEBHOOK_SECRET=whsec_…
./pocketbase superuser upsert you@example.com 'a-long-password'
./pocketbase serve mail.example.com
```

`serve` with a domain listens on ports 80 and 443 and gets a Let's Encrypt
certificate on its own. Behind your own proxy, run `./pocketbase serve` and
forward to `127.0.0.1:8090` instead.

In Resend, add the webhook `https://mail.example.com/resend/webhook` for
`email.received`, put its `whsec_…` in `RESEND_WEBHOOK_SECRET`, and restart.

To try it on your laptop, `./pocketbase serve` and open a tunnel such as
`cloudflared tunnel --url http://127.0.0.1:8090`; use the tunnel's address
for the webhook.

## Finish

Open `<your address>/_/` and sign in as the superuser:

1. **settings**: set `domain` to your domain (`example.com`), or leave it
   empty to try it first. With a domain, only mail to that domain is kept. Optionally set `sender_name`, `signature`,
   `default_address` (the *From* of new emails, `hello` by default) and
   `trash_days` (`0` keeps trash forever).
2. **users**: add an account for yourself; this is what you sign in to the
   inbox with (the superuser only opens the admin). There is no public sign-up.
3. Delete the sample conversation in **threads** when you like.

Sign in at `<your address>` with that account. The panel in the sidebar ticks
off what is still missing. Send yourself an email to `hello@your-domain`: it appears within
seconds.

## Your two logins

| Login | Where | What it's for |
| --- | --- | --- |
| **Superuser** | `<your address>/_/` | The PocketBase admin: settings, accounts, data |
| **Inbox account** | `<your address>` | Reading and answering mail |

Where they come from:

- **AI agent**: it saves both to a file and tells you where.
- **PocketBase Cloud**: `pbc pocketbase deploy` prints the superuser as
  `Admin login: <email> / <password>`. To set your own, run
  `pbc pocketbase superuser sync --email you@example.com --password '…' --name inbox`.
- **Self-hosted**: the superuser is the one you created with
  `./pocketbase superuser upsert`.
- **Inbox account**: always a record you add in the admin under
  **Collections → users** (step 2 of **Finish**).

Forgot the inbox password? Sign in to the admin, open **Collections → users**,
edit your record and set a new password. The sign-in page links there under
*Where's my password?*. Forgot the superuser password? Run the `superuser sync`
(Cloud) or `superuser upsert` (self-hosted) command again with a new one.

## How it works

```text
Sender ──► MX ──► Resend ──POST /resend/webhook──► PocketBase
                    ▲          (Svix-signed id)        │ fetch body + attachments
                    └──────────── GET /emails/receiving ┘
You ──htmx──► routes ──► POST /emails (Idempotency-Key) ──► Resend ──► recipient
```

- The webhook carries only the email's id. The hook checks the signature, then
  fetches the email and its attachments from Resend's API with your key, so a
  forged request could not plant mail even without the signature.
- `threads` holds one conversation per correspondent and subject; `messages`
  holds every email in it, attachments included (protected files, opened with
  a short-lived token).
- A reply is saved as `sending` before Resend is called and sent with its record
  id as the idempotency key: a retry never sends twice.
- Realtime subscriptions refresh the list when mail arrives. API rules let
  signed-in users read mail; every write goes through the routes.

## Where things are

| File | What it does |
| --- | --- |
| `pb_hooks/inbox.pb.js` | Routes, the webhook, the trash clean-up job |
| `pb_hooks/lib/mail.js` | Receiving, threading, replying, writing, folders |
| `pb_hooks/lib/resend.js` | The Resend API calls |
| `pb_hooks/lib/svix.js` | Webhook signature check (HMAC-SHA256 in plain JS) |
| `pb_hooks/views.js` | Data for the templates; the sandboxed email document |
| `pb_hooks/views/` | Templates: `pages/inbox.html`, `partials/` |
| `pb_public/app.js` | Sign-in, shortcuts, undo, attachments, realtime, local times |
| `AGENT_SETUP.md` | The setup runbook for AI agents |

## Limits

Attachments: up to 10 files of 10 MB each are kept per incoming email (larger
ones are listed as not kept); up to 7 MB in total per outgoing email. Replies
are plain text. There is no spam filter.
