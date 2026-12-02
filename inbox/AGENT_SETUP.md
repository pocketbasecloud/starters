# Set up Your Inbox: runbook for AI agents

You are setting up Your Inbox, a shared inbox for the human's domain, built on
PocketBase and Resend. Do every step you can yourself. Stop and ask the human
only for the items marked **Human**, and when you ask, say exactly what to click
or paste. Never print, log or commit a secret; pass secrets through environment
variables.

## 0. Ask once, up front

Ask these in one message:

1. **Human**: the domain to receive mail on. Check its current MX records
   (`dig +short MX <domain>`). If it already receives mail elsewhere, suggest a
   subdomain such as `support.<domain>`: receiving replaces the MX records.
2. **Human**: PocketBase Cloud (recommended) or their own server? For a server:
   its DNS name and SSH access.
3. **Human**: a Resend API key with **Full access** (resend.com → API Keys →
   Create API key). Ask them to export it as `RESEND_API_KEY` in your shell
   rather than paste it in chat.
4. **Human**: the email addresses of the teammates who should sign in.
5. Optional: a DNS provider API token (for example a Cloudflare token with
   *Zone DNS Edit*) so you can add the DNS records yourself.

## 1. Resend domain

Use the Resend API (`https://api.resend.com`, `Authorization: Bearer $RESEND_API_KEY`;
reference at https://resend.com/docs/api-reference).

1. `GET /domains`; if the domain is missing, `POST /domains` with `{"name": "<domain>"}`.
2. Turn on receiving for the domain so Resend lists an **MX** record for it.
   If the API does not offer this, **Human**: Resend → Domains → the domain →
   enable *Receiving*.
3. `GET /domains/<id>` and collect every DNS record (SPF, DKIM, MX).
   With a DNS token, create them yourself. Otherwise **Human**: add them at the
   registrar; give a table of type, name, value and priority.
4. `POST /domains/<id>/verify`, then poll `GET /domains/<id>` every 30 seconds
   until it is `verified`. DNS can take minutes; keep going with step 2 meanwhile.

## 2a. Deploy on PocketBase Cloud

```sh
command -v pbc || curl -fsSL https://raw.githubusercontent.com/pocketbasecloud/cli/main/scripts/install.sh | sh
pbc login
git clone https://github.com/pocketbasecloud/starters && cd starters/inbox
pbc pocketbase deploy --new inbox
pbc pocketbase info --name inbox --json
```

`pbc login` shows a code: **Human** approves it in the browser. Read the
instance's URL from the `info` output; call it `$URL` below.

Create the superuser with a generated password:

```sh
export PB_EMAIL=<the human's email> PB_PASSWORD="$(openssl rand -base64 24)"
pbc pocketbase superuser sync --email "$PB_EMAIL" --password "$PB_PASSWORD" --name inbox
```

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
`EnvironmentFile` readable only by root. `$URL` is `https://<dns name>`.

## 3. Webhook and keys

1. Create a webhook for `$URL/resend/webhook` with the event `email.received`
   through the Resend API, and keep its signing secret (`whsec_…`). If the API
   does not offer webhooks, **Human**: Resend → Webhooks → Add endpoint, paste
   the URL, tick `email.received`, then export the signing secret as
   `RESEND_WEBHOOK_SECRET`.
2. Give the instance both keys. It restarts on its own.
   - Cloud: `pbc env set RESEND_API_KEY="$RESEND_API_KEY" RESEND_WEBHOOK_SECRET="$RESEND_WEBHOOK_SECRET" --target pocketbase --name inbox`
   - Self-host: write them to the `EnvironmentFile` and restart the service.

## 4. Configure the inbox

With the superuser token
(`POST $URL/api/collections/_superusers/auth-with-password` with
`{"identity": "$PB_EMAIL", "password": "$PB_PASSWORD"}`):

1. `GET $URL/api/collections/settings/records`, then `PATCH` that record with
   `{"domain": "<domain>", "sender_name": "<team or company name>"}`.
2. For each teammate, `POST $URL/api/collections/users/records` with
   `{"email", "password", "passwordConfirm"}` and a generated password.
3. Delete the sample thread: `GET $URL/api/collections/threads/records`, then
   `DELETE` the one with the subject `Welcome to Your Inbox`.

## 5. Prove it works

1. Sign in as a teammate (`POST $URL/api/collections/users/auth-with-password`)
   and `GET $URL/app/setup` with the token: the response must not contain
   `Finish connecting`.
2. Once the domain is verified, send a test through Resend: `POST /emails` from
   `hello@<domain>` to `hello@<domain>`, subject `Your Inbox test`.
3. Within a minute, `GET $URL/app/threads?folder=inbox` with the teammate token
   must list it. If not, check the webhook's deliveries in Resend and the
   instance logs (`pbc logs pocketbase --name inbox` on Cloud).

## 6. Report

Tell the human, briefly: `$URL`, the admin at `$URL/_/` with `$PB_EMAIL` and
its password, each teammate's email and password (shown once; they can change
them in the admin), and anything still pending, usually DNS. Mention `?` in the
app for keyboard shortcuts.
