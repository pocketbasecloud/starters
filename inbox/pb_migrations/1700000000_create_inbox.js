/// <reference path="../pb_data/types.d.ts" />

const VISITOR_IP_HEADERS = ["CF-Connecting-IP", "X-Forwarded-For"];
const FORM_LIMITS = [
  { label: "POST /resend/webhook", maxRequests: 600, duration: 60, audience: "" },
  { label: "POST /app/compose", maxRequests: 30, duration: 60, audience: "" },
];
const MEGABYTE = 1024 * 1024;
const PRODUCT_NAME = "Your Inbox";
const POCKETBASE_DEFAULT_NAME = "Acme";

function setAppName(app, from, to) {
  const settings = app.settings();
  if (settings.meta.appName !== from) return;
  settings.meta.appName = to;
  app.save(settings);
}

function perVisitorProxy(settings) {
  const proxy = JSON.parse(JSON.stringify(settings.trustedProxy));
  return (proxy.headers || []).length > 0 ? proxy : { headers: VISITOR_IP_HEADERS, useLeftmostIP: false };
}

function setFormLimits(app, keep) {
  const settings = app.settings();
  const limits = JSON.parse(JSON.stringify(settings.rateLimits));
  const kept = (limits.rules || []).filter((rule) => !FORM_LIMITS.some((form) => form.label === rule.label));
  const patch = { rateLimits: { enabled: keep ? true : limits.enabled, rules: keep ? [...kept, ...FORM_LIMITS] : kept } };
  if (keep) patch.trustedProxy = perVisitorProxy(settings);
  unmarshal(patch, settings);
  app.save(settings);
}

migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  users.createRule = null;
  app.save(users);

  const settings = new Collection({
    type: "base",
    name: "settings",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "text", name: "domain", max: 253 },
      { type: "text", name: "default_address", max: 64 },
      { type: "text", name: "sender_name", max: 80 },
      { type: "text", name: "signature", max: 1000 },
      { type: "number", name: "trash_days", min: 0, onlyInt: true },
      { type: "text", name: "resend_api_key", max: 200, hidden: true },
      { type: "text", name: "resend_domain_id", max: 100 },
      { type: "text", name: "domain_status", max: 40 },
      { type: "text", name: "resend_webhook_id", max: 100 },
      { type: "text", name: "resend_webhook_secret", max: 200, hidden: true },
    ],
  });
  app.save(settings);

  const threads = new Collection({
    type: "base",
    name: "threads",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "text", name: "subject", max: 255 },
      { type: "text", name: "subject_key", max: 255 },
      { type: "text", name: "correspondent", required: true, max: 320 },
      { type: "text", name: "correspondent_name", max: 120 },
      { type: "text", name: "mailbox", max: 320 },
      { type: "select", name: "folder", required: true, maxSelect: 1, values: ["inbox", "archive", "trash"] },
      { type: "bool", name: "unread" },
      { type: "bool", name: "received" },
      { type: "bool", name: "sent" },
      { type: "number", name: "message_count", min: 0, onlyInt: true },
      { type: "text", name: "snippet", max: 240 },
      { type: "date", name: "last_message_at" },
      { type: "date", name: "trashed_at" },
      { type: "autodate", name: "created", onCreate: true },
      { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
    ],
    indexes: [
      "CREATE INDEX idx_threads_folder ON threads (folder, last_message_at)",
      "CREATE INDEX idx_threads_correspondent ON threads (correspondent, subject_key)",
    ],
  });
  app.save(threads);

  const messages = new Collection({
    type: "base",
    name: "messages",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "relation", name: "thread", required: true, collectionId: threads.id, maxSelect: 1, cascadeDelete: true },
      { type: "select", name: "direction", required: true, maxSelect: 1, values: ["inbound", "outbound"] },
      { type: "select", name: "status", required: true, maxSelect: 1, values: ["received", "sending", "sent", "failed"] },
      { type: "text", name: "resend_id", max: 100 },
      { type: "text", name: "message_id", max: 512 },
      { type: "text", name: "in_reply_to", max: 512 },
      { type: "text", name: "references", max: 4000 },
      { type: "text", name: "from", required: true, max: 320 },
      { type: "text", name: "from_name", max: 120 },
      { type: "json", name: "to", maxSize: 20000 },
      { type: "json", name: "cc", maxSize: 20000 },
      { type: "json", name: "reply_to", maxSize: 20000 },
      { type: "text", name: "subject", max: 255 },
      { type: "text", name: "text", max: 100000 },
      { type: "text", name: "html", max: 300000 },
      { type: "file", name: "attachments", maxSelect: 10, maxSize: 10 * MEGABYTE, protected: true },
      { type: "json", name: "dropped", maxSize: 5000 },
      { type: "text", name: "error", max: 500 },
      { type: "autodate", name: "created", onCreate: true },
      { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
    ],
    indexes: [
      "CREATE INDEX idx_messages_thread ON messages (thread, created)",
      "CREATE UNIQUE INDEX idx_messages_resend_id ON messages (resend_id) WHERE resend_id != ''",
      "CREATE INDEX idx_messages_message_id ON messages (message_id)",
    ],
  });
  app.save(messages);

  const defaults = new Record(settings);
  defaults.set("domain", "");
  defaults.set("default_address", "hello");
  defaults.set("sender_name", "");
  defaults.set("signature", "");
  defaults.set("trash_days", 30);
  app.save(defaults);

  const welcome = new Record(threads);
  welcome.set("subject", "Welcome to Your Inbox");
  welcome.set("subject_key", "welcome to your inbox");
  welcome.set("correspondent", "ada@example.com");
  welcome.set("correspondent_name", "Ada Lovelace");
  welcome.set("mailbox", "hello@example.com");
  welcome.set("folder", "inbox");
  welcome.set("unread", true);
  welcome.set("received", true);
  welcome.set("message_count", 1);
  welcome.set("snippet", "This is a sample email. Connect Resend and mail sent to your domain lands here.");
  welcome.set("last_message_at", new Date().toISOString());
  app.save(welcome);

  const sample = new Record(messages);
  sample.set("thread", welcome.id);
  sample.set("direction", "inbound");
  sample.set("status", "received");
  sample.set("message_id", "<welcome@example.com>");
  sample.set("from", "ada@example.com");
  sample.set("from_name", "Ada Lovelace");
  sample.set("to", ["hello@example.com"]);
  sample.set("subject", "Welcome to Your Inbox");
  sample.set("text", [
    "This is a sample email. Connect Resend and mail sent to your domain lands here.",
    "",
    "Reply to it, archive it or move it to the trash. Delete it from the admin when you are ready.",
  ].join("\n"));
  sample.set("html", [
    "<p>This is a sample email. Connect <strong>Resend</strong> and mail sent to your domain lands here.</p>",
    "<p>Reply to it, archive it or move it to the trash. Delete it from the admin when you are ready.</p>",
    '<p><img src="https://example.com/pixel.png" alt="" width="1" height="1">Remote images stay blocked until you choose to load them.</p>',
  ].join(""));
  app.save(sample);

  setFormLimits(app, true);
  setAppName(app, POCKETBASE_DEFAULT_NAME, PRODUCT_NAME);
}, (app) => {
  setAppName(app, PRODUCT_NAME, POCKETBASE_DEFAULT_NAME);
  setFormLimits(app, false);
  for (const name of ["messages", "threads", "settings"]) {
    app.delete(app.findCollectionByNameOrId(name));
  }
  const users = app.findCollectionByNameOrId("users");
  users.createRule = "";
  app.save(users);
});
