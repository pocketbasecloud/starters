# Your Inbox

An open-source inbox for your own domain, in one PocketBase. Mail sent to
`anything@your-domain` arrives through [Resend](https://resend.com), lands in
threaded conversations, and you reply from the address it was sent to.

![A conversation: an email from Gmail and the reply sent from the domain](screenshots/thread.jpg)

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

## What you need

- A [Resend](https://resend.com) account.
- Your own domain, or a subdomain such as `mail.example.com`, whose DNS you can
  edit. If the root domain already gets mail elsewhere (Google Workspace,
  Fastmail), use a subdomain: receiving takes over the domain's MX record.

## Set it up

### 1. Run it

**On PocketBase Cloud**, with the [`pbc` CLI](https://pocketbasecloud.com/docs/):

```sh
git clone https://github.com/pocketbasecloud/starters && cd starters/inbox
pbc pocketbase deploy --new inbox
```

It prints your address and `Admin login: <email> / <password>`. Or use
*Deploy* on [the template page](https://pocketbasecloud.com/templates/inbox-starter/).

**On your own server**, whose DNS name (say `inbox.example.com`) points at it,
with [PocketBase](https://pocketbase.io/docs/) 0.41 or newer in this folder:

```sh
./pocketbase superuser upsert you@example.com 'a-long-password'
./pocketbase serve inbox.example.com
```

`serve` with a domain gets its own HTTPS certificate. Resend must reach the
inbox over public HTTPS, so on a laptop use a tunnel such as
`cloudflared tunnel --url http://127.0.0.1:8090` and open its address.

### 2. Open it and follow the setup page

Sign in at your address with the superuser login. The setup page walks you
through the rest:

![The setup page: connect Resend, your domain, receive mail, try it](screenshots/setup.jpg)

1. **Connect Resend**: paste a key with *Full access* from
   [Resend → API Keys](https://resend.com/api-keys). It is checked on the spot.
2. **Your domain**: enter it. The page adds it to Resend with receiving on and
   lists the DNS records to add, with copy buttons, Resend's one-click
   **Auto configure**, and **Check DNS**.
3. **Receive mail**: one click creates the webhook in Resend and stores its
   secret.
4. **Try it**: sends a test email to your domain and shows when it arrives.

Reopen it any time from **Setup** in the sidebar. The Resend key and webhook
secret are stored in the superuser-only `settings` record. More options
(`signature`, `default_address`, `trash_days`) are in the admin at `/_/`.

### Or let an AI agent do it

Paste this into Claude Code, or any coding agent with a terminal:

```text
Set up Your Inbox for me by following
https://github.com/pocketbasecloud/starters/blob/main/inbox/AGENT_SETUP.md
```

## Your login

One login opens everything: the PocketBase superuser signs in to the inbox and
to the admin at `/_/`. Other PocketBase accounts cannot read or send mail.
Forgot the password? Set a new one with
`pbc pocketbase superuser sync --email you@example.com --password '…' --name inbox`
(Cloud) or `./pocketbase superuser upsert` (self-hosted). The sign-in page says
the same under *Where's my password?*.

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
- Realtime subscriptions refresh the list when mail arrives. Only the
  superuser can read mail, in the pages, the API and realtime; every write goes
  through the routes.

## Where things are

| File | What it does |
| --- | --- |
| `pb_hooks/inbox.pb.js` | Routes, the webhook, the trash clean-up job |
| `pb_hooks/lib/mail.js` | Receiving, threading, replying, writing, folders |
| `pb_hooks/lib/resend.js` | The Resend API calls |
| `pb_hooks/lib/setup.js` | The setup page: key, domain, DNS check, webhook, test |
| `pb_hooks/lib/svix.js` | Webhook signature check (HMAC-SHA256 in plain JS) |
| `pb_hooks/views.js` | Data for the templates; the sandboxed email document |
| `pb_hooks/views/` | Templates: `pages/inbox.html`, `partials/` |
| `pb_public/app.js` | Sign-in, shortcuts, undo, attachments, realtime, local times |
| `AGENT_SETUP.md` | The setup runbook for AI agents |

## Limits

Attachments: up to 10 files of 10 MB each are kept per incoming email (larger
ones are listed as not kept); up to 7 MB in total per outgoing email. Replies
are plain text. There is no spam filter.
