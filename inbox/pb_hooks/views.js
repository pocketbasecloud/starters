const addresses = require(`${__hooks}/lib/addresses.js`);
const mail = require(`${__hooks}/lib/mail.js`);
const resend = require(`${__hooks}/lib/resend.js`);
const settings = require(`${__hooks}/lib/settings.js`);
const setup = require(`${__hooks}/lib/setup.js`);

const VIEWS = `${__hooks}/views`;
const PARTIALS = [
  "partials/folders.html",
  "partials/thread-list.html",
  "partials/thread-pane.html",
  "partials/message.html",
  "partials/compose.html",
  "partials/setup.html",
  "partials/setup-page.html",
  "icons.html",
];
const FOLDER_LABELS = { inbox: "Inbox", sent: "Sent", archive: "Archive", trash: "Trash" };
const FOLDER_FILTERS = {
  inbox: "folder = 'inbox' && received = true",
  sent: "sent = true && folder != 'trash'",
  archive: "folder = 'archive'",
  trash: "folder = 'trash'",
};
const PRODUCT_NAME = "Your Inbox";
const PAGE_LIMIT = 100;
const MESSAGE_LIMIT = 200;
const STRIPPED_BLOCKS = /<(script|iframe|object|embed|form|frameset|svg|math)\b[\s\S]*?<\/\1\s*>/gi;
const STRIPPED_TAGS = /<\/?(script|iframe|object|embed|form|frameset|frame|meta|base|link|input|button|textarea|select)\b[^>]*>/gi;
const REMOTE_CONTENT = /(src|background)\s*=\s*["']?\s*(https?:)?\/\/|url\(\s*["']?\s*(https?:)?\/\//i;
const EMAIL_STYLE = "html{color-scheme:light}body{margin:0;padding:2px;font:15px/1.55 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Inter,sans-serif;color:#1d1d1f;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap}a{color:#2563eb}";
const STORED_SUFFIX = /_[a-zA-Z0-9]{10}(\.[^.]*)?$/;
const IMAGE_TYPES = ["png", "jpg", "jpeg", "gif", "webp"];
const THUMB_SIZE = "320x200";
const LOCAL_TIME = "2006-01-02T15:04:05Z07:00";

function render(files, data) {
  return $template.loadFiles(...files.map((file) => `${VIEWS}/${file}`)).render(data);
}

function fragment(name, data) {
  const entry = `partials/${name}.html`;
  return render([entry, ...PARTIALS.filter((file) => file !== entry)], data);
}

function folderName(folder) {
  return FOLDER_FILTERS[folder] ? folder : "inbox";
}

function when(record, field) {
  const value = record.getDateTime(field);
  return value.isZero() ? "" : value.time().format(LOCAL_TIME);
}

function initials(name) {
  const words = String(name || "?").replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return ((words[0] || "?")[0] + (words[1] ? words[1][0] : "")).toUpperCase();
}

function hueOf(text) {
  let hash = 0;
  for (const char of String(text)) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

function person(address, name) {
  return { address, name: name || address, initials: initials(name || address), hue: hueOf(address) };
}

function threadSummary(thread, selected) {
  return {
    id: thread.id,
    subject: thread.getString("subject"),
    snippet: thread.getString("snippet"),
    who: person(thread.getString("correspondent"), thread.getString("correspondent_name")),
    unread: thread.getBool("unread"),
    count: thread.getInt("message_count"),
    when: when(thread, "last_message_at"),
    selected: thread.id === selected,
  };
}

function emailDocument(html, images) {
  const cleaned = html.replace(STRIPPED_BLOCKS, "").replace(STRIPPED_TAGS, "");
  const remote = images ? " https: http:" : "";
  const policy = `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: cid:${remote}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><base target="_blank"><style>${EMAIL_STYLE}</style></head><body>${cleaned}</body></html>`;
}

function fileData(messageId, stored) {
  const dot = stored.lastIndexOf(".");
  const ext = dot > 0 ? stored.slice(dot + 1).toLowerCase() : "";
  const path = `/api/files/messages/${messageId}/${encodeURIComponent(stored)}`;
  return {
    name: stored.replace(STORED_SUFFIX, "$1"),
    ext: ext.slice(0, 4) || "file",
    path,
    thumb: IMAGE_TYPES.includes(ext) ? `${path}?thumb=${THUMB_SIZE}` : "",
  };
}

function messageData(message, images, expanded) {
  const html = message.getString("html");
  const status = message.getString("status");
  return {
    id: message.id,
    expanded: expanded || status !== "received" && status !== "sent",
    snippet: addresses.snippet(message.getString("text"), html),
    outbound: message.getString("direction") === "outbound",
    from: person(message.getString("from"), message.getString("from_name")),
    to: addresses.listField(message, "to").join(", "),
    cc: addresses.listField(message, "cc").join(", "),
    when: when(message, "created"),
    text: message.getString("text"),
    document: html ? emailDocument(html, images) : "",
    blocked: Boolean(html) && !images && REMOTE_CONTENT.test(html),
    files: message.getStringSlice("attachments").map((stored) => fileData(message.id, stored)),
    dropped: addresses.listField(message, "dropped"),
    sending: status === "sending",
    failed: status === "failed",
    error: message.getString("error"),
  };
}

function inboxCount() {
  return $app.countRecords("threads", $dbx.exp("folder = 'inbox' AND received = TRUE AND unread = TRUE"));
}

function sendNote(config) {
  return resend.configured() && config.domain ? "" : "Finish setup to send.";
}

function origin(e) {
  const configured = ($app.settings().meta.appURL || "").replace(/\/$/, "");
  if (configured && configured !== "http://localhost:8090") return configured;
  const proto = e.request.header.get("X-Forwarded-Proto") || (e.request.tls ? "https" : "http");
  return `${proto}://${e.request.host}`;
}

module.exports = {
  origin,

  page(open) {
    return render(["layout.html", "pages/inbox.html", ...PARTIALS], {
      site: PRODUCT_NAME,
      open: mail.ID.test(open || "") ? open : "",
    });
  },

  setupCard() {
    const { steps, connected } = setup.state();
    const done = Object.values(steps).filter(Boolean).length;
    return fragment("setup", { connected, done, total: Object.keys(steps).length });
  },

  setupPage(e, extra) {
    const { config, steps, connected, received } = setup.state();
    const domain = config.domainId ? setup.domainView() : { status: "", records: [] };
    const address = origin(e);
    return fragment("setup-page", {
      connected,
      received,
      key: { done: steps.key, masked: config.apiKey ? `re_…${config.apiKey.slice(-4)}` : "" },
      domain: { done: domain.status === "verified", name: config.domain, status: domain.status, statusLabel: setup.statusLabel(domain.status), records: domain.records, error: domain.error || "", senderName: config.senderName, resendUrl: config.domainId ? `https://resend.com/domains/${config.domainId}` : "" },
      webhook: { done: steps.webhook, url: `${address}${setup.WEBHOOK_PATH}`, https: address.startsWith("https://") },
      test: { ready: connected, address: config.domain ? `${config.defaultAddress}@${config.domain}` : "", sent: Boolean(extra && extra.sent) },
    });
  },

  folders(current) {
    const active = folderName(current);
    return fragment("folders", {
      folders: Object.entries(FOLDER_LABELS).map(([value, label]) => ({ value, label, active: value === active, count: value === "inbox" ? inboxCount() : 0 })),
    });
  },

  list(folder, search, selected) {
    const parts = [FOLDER_FILTERS[folderName(folder)]];
    const params = {};
    const q = String(search || "").trim().slice(0, 100);
    if (q) {
      parts.push("(subject ~ {:q} || correspondent ~ {:q} || correspondent_name ~ {:q} || snippet ~ {:q})");
      params.q = q;
    }
    const threads = $app.findRecordsByFilter("threads", parts.join(" && "), "-last_message_at", PAGE_LIMIT, 0, params);
    return fragment("thread-list", { threads: threads.map((thread) => threadSummary(thread, selected)), searching: Boolean(q), folder: FOLDER_LABELS[folderName(folder)] });
  },

  pane(thread) {
    const config = settings.current();
    const messages = $app.findRecordsByFilter("messages", "thread = {:t}", "created", MESSAGE_LIMIT, 0, { t: thread.id });
    return fragment("thread-pane", {
      id: thread.id,
      subject: thread.getString("subject"),
      folder: thread.getString("folder"),
      who: person(thread.getString("correspondent"), thread.getString("correspondent_name")),
      from: mail.replyAddress(thread.getString("mailbox"), config),
      messages: messages.map((message, index) => messageData(message, false, index === messages.length - 1)),
      canSend: resend.configured() && config.domain !== "",
      sendNote: sendNote(config),
      signature: config.signature,
    });
  },

  message(message, images) {
    return fragment("message", messageData(message, images, true));
  },

  compose() {
    const config = settings.current();
    return fragment("compose", { domain: config.domain, from: config.defaultAddress, canSend: resend.configured() && config.domain !== "", sendNote: sendNote(config) });
  },

  empty() {
    return fragment("thread-pane", { id: "" });
  },
};
