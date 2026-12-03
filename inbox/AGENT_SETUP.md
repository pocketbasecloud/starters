# Set up Your Inbox: runbook for AI agents

You are setting up Your Inbox, a one-person inbox for the human's own domain,
built on PocketBase and Resend. Do every step you can yourself. Stop and ask the
human only for the items marked **Human**, and when you ask, say exactly what to
click or paste. Never print, log or commit a secret, and never take one pasted
in chat.

The inbox has a setup page whose routes you can call directly with the
superuser token; each answers with the page's HTML, or a 400 whose JSON
`message` says what to fix. Send a normal `User-Agent` (curl's default works):
PocketBase Cloud sits behind Cloudflare, which refuses some libraries' default
signatures with error 1010.

## 0. Ask once, up front

1. **Human**: the domain to receive mail on. It is required. Check
   `dig +short MX <domain>`: if it already receives mail elsewhere, suggest a
   subdomain such as `mail.<domain>`.
2. **Human**: PocketBase Cloud (recommended) or their own server? For a server:
   its DNS name and SSH access.

## 1. Run the inbox

**PocketBase Cloud:**

```sh
command -v pbc || curl -fsSL https://raw.githubusercontent.com/pocketbasecloud/cli/main/scripts/install.sh | sh
pbc login
git clone https://github.com/pocketbasecloud/starters && cd starters/inbox
pbc pocketbase deploy --new inbox
```

`pbc login` shows a code: **Human** approves it in the browser. With several
projects, pick one first (`pbc project ls`, `pbc project use <id>`). The deploy
prints the address (`$URL`) and `Admin login: <email> / <password>`; keep them
as `PB_EMAIL` and `PB_PASSWORD` without echoing the password again.

**Own server** (Linux, ports 80 and 443 open, its DNS name pointing at it):

```sh
git clone https://github.com/pocketbasecloud/starters && cd starters/inbox
curl -fsSLO https://github.com/pocketbase/pocketbase/releases/download/v0.41.1/pocketbase_0.41.1_linux_amd64.zip
unzip -o pocketbase_0.41.1_linux_amd64.zip pocketbase && rm pocketbase_0.41.1_linux_amd64.zip
export PB_EMAIL=<the human's email> PB_PASSWORD="$(openssl rand -base64 24)"
./pocketbase migrate up && ./pocketbase superuser upsert "$PB_EMAIL" "$PB_PASSWORD"
```

Use `linux_arm64` on ARM. Run it as a systemd service with
`ExecStart=<dir>/pocketbase serve <dns name>` and `Restart=always`. `$URL` is
`https://<dns name>`.

Then get the superuser token: `POST $URL/api/collections/_superusers/auth-with-password`
with `{"identity": "$PB_EMAIL", "password": "$PB_PASSWORD"}`.

## 2. Resend key

The inbox needs a Resend key with full access. Get one the way Resend's agent
guide says (https://resend.com/setup.md: its MCP server, else **Human** runs
`npx resend-cli@latest login`, else **Human** creates a *Full access* key).
With API access, create a dedicated key: `POST https://api.resend.com/api-keys`
with `{"name": "Your Inbox", "permission": "full_access"}`, and keep its `token`.

Save it: `POST $URL/app/setup/key` with `key=<token>`. If you cannot get a key
yourself, **Human** pastes it into step 1 of the setup page instead.

## 3. Domain and DNS

1. `POST $URL/app/setup/domain` with `domain=<domain>` and optionally
   `sender_name=<the human's name>`. The response lists the DNS records.
2. Add them in the first way that works, as https://resend.com/setup.md orders
   them: a DNS provider CLI or API signed in on this machine, or DNS managed in
   the repository, after the human approves; else **Human** clicks
   **Auto configure** (linked on the setup page) when DNS is at Vercel or
   GoDaddy, or `dig +short TXT _domainconnect.<root domain>` returns a value;
   else a browser tool with the human signed in to their DNS provider; else
   **Human** adds them by hand from the setup page's table.
3. `POST $URL/app/setup/check` every few minutes until the response contains
   `is verified`. DNS can take minutes to hours; do step 4 meanwhile.

## 4. Webhook

`POST $URL/app/setup/webhook`. It creates the `email.received` webhook in Resend
for `$URL/resend/webhook` and stores its secret. It needs `$URL` to be public
HTTPS.

## 5. Prove it works

1. `GET $URL/app/setup` must not contain `Finish setting up`.
2. `POST $URL/app/setup/test` sends a test email to the domain.
3. Within a minute, `GET $URL/app/threads?folder=inbox` must list
   `Your Inbox is connected`. If not, check the webhook's deliveries in Resend
   and the instance logs (`pbc logs pocketbase --name inbox` on Cloud).

## 6. Report

Write the login to a file only the human can read (`chmod 600`), never into
chat:

```text
$URL  (inbox)  and  $URL/_/  (admin)
$PB_EMAIL  <superuser password>
```

Then tell the human, briefly: `$URL`, the file's path, that the same login opens
the inbox and the admin, and anything still pending, usually DNS. Mention `?`
in the app for keyboard shortcuts and **Setup** in the sidebar to change things
later.
