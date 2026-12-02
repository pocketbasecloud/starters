# Set up Your Inbox: runbook for AI agents

You are setting up Your Inbox, a one-person inbox for the human's domain, built on
PocketBase and Resend. Do every step you can yourself. Stop and ask the human
only for the items marked **Human**, and when you ask, say exactly what to click
or paste. Never print, log or commit a secret; pass secrets through environment
variables.

## 0. Ask once, up front

Ask these in one message:

1. **Human**: the domain to receive mail on, or none to try it first. Without
   a domain, skip steps 1.2 to 1.4 and leave `domain` empty in step 4: mail to
   the account's `<id>.resend.app` address arrives, and replies stay off until
   a domain is added. With a domain, check its current MX records
   (`dig +short MX <domain>`). If it already receives mail elsewhere, suggest a
   subdomain such as `support.<domain>`: Resend's MX must be the lowest
   priority for the domain, so it would take over that mail.
2. **Human**: PocketBase Cloud (recommended) or their own server? For a server:
   its DNS name and SSH access.

## 1. Resend

Connect to Resend the way its agent guide says, in this order:
https://resend.com/setup.md (Resend MCP server, else **Human** runs
`npx resend-cli@latest login` in their own terminal, else **Human** creates a
full-access key and exports it as `RESEND_API_KEY` in your shell). Never take a
key pasted in chat.

The calls below are Resend's REST API (`https://api.resend.com`); make them with
whatever that connection gives you.

1. Create the key the inbox will use (it reads received mail, so it needs full
   access): `POST /api-keys` with `{"name": "Your Inbox", "permission": "full_access"}`.
   Keep the returned `token` as `INBOX_RESEND_KEY`; it is shown once.
2. `GET /domains`. If the domain is missing, `POST /domains` with
   `{"name": "<domain>", "capabilities": {"sending": "enabled", "receiving": "enabled"}}`.
   If it exists, `PATCH /domains/<id>` with `{"capabilities": {"receiving": "enabled"}}`.
3. `GET /domains/<id>` lists every record to add (DKIM, SPF, receiving MX).
   Add them in the first way that works, as https://resend.com/setup.md orders them:
   - a DNS provider CLI or API already signed in on this machine, or DNS
     managed in the repository (Terraform, Pulumi), after the human approves;
   - one-click setup: if DNS is at Vercel or GoDaddy, or
     `dig +short TXT _domainconnect.<root domain>` returns a value (Cloudflare,
     IONOS and others), **Human** opens `https://resend.com/domains/<id>` and
     clicks **Auto configure**;
   - a browser tool with the human signed in to their DNS provider, following
     `https://resend.com/docs/guides/dns/<provider>.md`;
   - otherwise **Human** adds them by hand: give a table of type, name, value
     and priority.
4. `POST /domains/<id>/verify`, then check `GET /domains/<id>` every few
   minutes until it and its receiving record are `verified`. DNS can take
   minutes to hours; carry on with step 2 meanwhile.

## 2a. Deploy on PocketBase Cloud

```sh
command -v pbc || curl -fsSL https://raw.githubusercontent.com/pocketbasecloud/cli/main/scripts/install.sh | sh
pbc login
git clone https://github.com/pocketbasecloud/starters && cd starters/inbox
pbc pocketbase deploy --new inbox
pbc pocketbase info --name inbox --json
```

`pbc login` shows a code: **Human** approves it in the browser. With one
project, the deploy uses it; with several, pick one first (`pbc project ls`,
then `pbc project use <id>`). Read the instance's URL from the `info` output;
call it `$URL` below.

The deploy creates the superuser and prints `Admin login: <email> / <password>`.
Keep them as `PB_EMAIL` and `PB_PASSWORD` without echoing the password again.

## 2b. Or self-host

On the server (Linux, ports 80 and 443 open, DNS name pointing at it):

```sh
git clone https://github.com/pocketbasecloud/starters && cd starters/inbox
curl -fsSLO https://github.com/pocketbase/pocketbase/releases/download/v0.41.1/pocketbase_0.41.1_linux_amd64.zip
unzip -o pocketbase_0.41.1_linux_amd64.zip pocketbase && rm pocketbase_0.41.1_linux_amd64.zip
export PB_EMAIL=<the human's email> PB_PASSWORD="$(openssl rand -base64 24)"
./pocketbase migrate up && ./pocketbase superuser upsert "$PB_EMAIL" "$PB_PASSWORD"
```

Use `linux_arm64` on ARM. Run it as a systemd service named `your-inbox` with
`ExecStart=<dir>/pocketbase serve <dns name>`, `WorkingDirectory=<dir>`,
`Restart=always`, and the two `RESEND_*` variables in an
`EnvironmentFile` readable only by root (filled in step 3). `$URL` is
`https://<dns name>`.

## 3. Webhook and keys

1. `POST /webhooks` with
   `{"endpoint": "$URL/resend/webhook", "events": ["email.received"]}`.
   Keep the returned `signing_secret` (`whsec_…`) as `INBOX_WEBHOOK_SECRET`.
2. Give the instance both. It restarts on its own.
   - Cloud: `pbc env set RESEND_API_KEY="$INBOX_RESEND_KEY" RESEND_WEBHOOK_SECRET="$INBOX_WEBHOOK_SECRET" --target pocketbase --name inbox`
   - Self-host: write them as `RESEND_API_KEY` and `RESEND_WEBHOOK_SECRET` to
     the `EnvironmentFile` and restart the service.

## 4. Configure the inbox

Send a normal `User-Agent` (curl's default works): the instance sits behind
Cloudflare, which refuses some libraries' default client signatures with
error 1010.

With the superuser token
(`POST $URL/api/collections/_superusers/auth-with-password` with
`{"identity": "$PB_EMAIL", "password": "$PB_PASSWORD"}`):

1. `GET $URL/api/collections/settings/records`, then `PATCH` that record with
   `{"domain": "<domain>", "sender_name": "<the human's name or company>"}`
   (no `domain` when trying it first).
2. Create the human's sign-in account (the superuser only opens the admin):
   `POST $URL/api/collections/users/records` with `{"email": "$PB_EMAIL",
   "password", "passwordConfirm"}` and another generated password. Only one
   account is needed.
3. Delete the sample thread: `GET $URL/api/collections/threads/records`, then
   `DELETE` the one with the subject `Welcome to Your Inbox`.

## 5. Prove it works

1. Sign in with that account (`POST $URL/api/collections/users/auth-with-password`)
   and `GET $URL/app/setup` with the token: the response must not contain
   `Finish connecting`.
2. Once the domain is verified, send a test through Resend: `POST /emails` from
   `hello@<domain>` to `hello@<domain>`, subject `Your Inbox test`. Trying it
   first, **Human** sends any email from their own mailbox to the receiving
   address (Resend → Emails → Receiving → ⋯ → Receiving address).
3. Within a minute, `GET $URL/app/threads?folder=inbox` with that token
   must list it. If not, check the webhook's deliveries in Resend and the
   instance logs (`pbc logs pocketbase --name inbox` on Cloud).

## 6. Report

Write both logins to a file only the human can read (`chmod 600`), never into
chat:

```text
inbox:      $URL          $PB_EMAIL  <inbox password>
superuser:  $URL/_/       $PB_EMAIL  <superuser password>
```

Then tell the human, briefly: `$URL`, the file's path, that the inbox password
can be changed in the admin under **Collections → users** (the sign-in page
explains this under *Where's my password?*), and anything still pending,
usually DNS. Mention `?` in the app for keyboard shortcuts.
