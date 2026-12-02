/// <reference path="../pb_data/types.d.ts" />

routerAdd("GET", "/{$}", (e) => {
  const views = require(`${__hooks}/views.js`);
  return e.html(200, views.page(""));
});

routerAdd("GET", "/t/{id}", (e) => {
  const views = require(`${__hooks}/views.js`);
  return e.html(200, views.page(e.request.pathValue("id")));
});

routerAdd("GET", "/app/setup", (e) => {
  const views = require(`${__hooks}/views.js`);
  return e.html(200, views.setupCard());
}, $apis.requireSuperuserAuth());

routerAdd("GET", "/app/setup/page", (e) => {
  const views = require(`${__hooks}/views.js`);
  return e.html(200, views.setupPage(e, { sent: e.request.url.query().get("sent") === "1" }));
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/app/setup/key", (e) => {
  const views = require(`${__hooks}/views.js`);
  require(`${__hooks}/lib/setup.js`).saveKey(e.requestInfo().body.key);
  e.response.header().set("HX-Trigger", "setup-changed");
  return e.html(200, views.setupPage(e));
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/app/setup/domain", (e) => {
  const views = require(`${__hooks}/views.js`);
  const body = e.requestInfo().body;
  require(`${__hooks}/lib/setup.js`).connectDomain(body.domain, body.sender_name);
  e.response.header().set("HX-Trigger", "setup-changed");
  return e.html(200, views.setupPage(e));
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/app/setup/check", (e) => {
  const views = require(`${__hooks}/views.js`);
  require(`${__hooks}/lib/setup.js`).checkDomain();
  e.response.header().set("HX-Trigger", "setup-changed");
  return e.html(200, views.setupPage(e));
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/app/setup/webhook", (e) => {
  const views = require(`${__hooks}/views.js`);
  require(`${__hooks}/lib/setup.js`).connectWebhook(views.origin(e));
  e.response.header().set("HX-Trigger", "setup-changed");
  return e.html(200, views.setupPage(e));
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/app/setup/test", (e) => {
  const views = require(`${__hooks}/views.js`);
  require(`${__hooks}/lib/setup.js`).sendTest();
  return e.html(200, views.setupPage(e, { sent: true }));
}, $apis.requireSuperuserAuth());

routerAdd("GET", "/app/folders", (e) => {
  const views = require(`${__hooks}/views.js`);
  return e.html(200, views.folders(e.request.url.query().get("folder")));
}, $apis.requireSuperuserAuth());

routerAdd("GET", "/app/threads", (e) => {
  const views = require(`${__hooks}/views.js`);
  const query = e.request.url.query();
  return e.html(200, views.list(query.get("folder"), query.get("q"), query.get("selected")));
}, $apis.requireSuperuserAuth());

routerAdd("GET", "/app/threads/{id}", (e) => {
  const views = require(`${__hooks}/views.js`);
  const mail = require(`${__hooks}/lib/mail.js`);
  const thread = mail.findThread(e.request.pathValue("id"));
  mail.markRead(thread);
  e.response.header().set("HX-Trigger", "mail-changed");
  return e.html(200, views.pane(thread));
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/app/threads/{id}/reply", (e) => {
  const views = require(`${__hooks}/views.js`);
  const mail = require(`${__hooks}/lib/mail.js`);
  const message = mail.reply(e, mail.findThread(e.request.pathValue("id")));
  e.response.header().set("HX-Trigger", "mail-changed");
  return e.html(200, views.message(message, false));
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/app/threads/{id}/move", (e) => {
  const views = require(`${__hooks}/views.js`);
  const mail = require(`${__hooks}/lib/mail.js`);
  const thread = mail.findThread(e.request.pathValue("id"));
  const from = thread.getString("folder");
  mail.move(thread, String(e.requestInfo().body.folder || ""));
  e.response.header().set("HX-Trigger", JSON.stringify({ "mail-changed": true, "moved": { id: thread.id, from, to: thread.getString("folder") } }));
  return e.html(200, views.empty());
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/app/threads/{id}/unread", (e) => {
  const views = require(`${__hooks}/views.js`);
  const mail = require(`${__hooks}/lib/mail.js`);
  mail.markUnread(mail.findThread(e.request.pathValue("id")));
  e.response.header().set("HX-Trigger", JSON.stringify({ "mail-changed": true, "closed": true }));
  return e.html(200, views.empty());
}, $apis.requireSuperuserAuth());

routerAdd("GET", "/app/empty", (e) => {
  const views = require(`${__hooks}/views.js`);
  return e.html(200, views.empty());
}, $apis.requireSuperuserAuth());

routerAdd("GET", "/app/compose", (e) => {
  const views = require(`${__hooks}/views.js`);
  return e.html(200, views.compose());
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/app/compose", (e) => {
  const views = require(`${__hooks}/views.js`);
  const mail = require(`${__hooks}/lib/mail.js`);
  const { thread } = mail.compose(e);
  e.response.header().set("HX-Trigger", JSON.stringify({ "mail-changed": true, "opened": { id: thread.id } }));
  return e.html(200, views.pane($app.findRecordById("threads", thread.id)));
}, $apis.requireSuperuserAuth());

routerAdd("GET", "/app/messages/{id}", (e) => {
  const views = require(`${__hooks}/views.js`);
  const mail = require(`${__hooks}/lib/mail.js`);
  const message = mail.findMessage(e.request.pathValue("id"));
  return e.html(200, views.message(message, e.request.url.query().get("images") === "1"));
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/app/messages/{id}/retry", (e) => {
  const views = require(`${__hooks}/views.js`);
  const mail = require(`${__hooks}/lib/mail.js`);
  const message = mail.retry(mail.findMessage(e.request.pathValue("id")));
  e.response.header().set("HX-Trigger", "mail-changed");
  return e.html(200, views.message(message, false));
}, $apis.requireSuperuserAuth());

routerAdd("POST", "/resend/webhook", (e) => {
  const mail = require(`${__hooks}/lib/mail.js`);
  const resend = require(`${__hooks}/lib/resend.js`);
  const svix = require(`${__hooks}/lib/svix.js`);
  const raw = toBytes(e.request.body);
  const signed = svix.verified(raw, {
    id: e.request.header.get("svix-id"),
    timestamp: e.request.header.get("svix-timestamp"),
    signatures: e.request.header.get("svix-signature"),
  }, resend.webhookSecret(), Date.now() / 1000);
  if (!signed) return e.json(401, { message: "Invalid signature" });
  let event = null;
  try {
    event = JSON.parse(toString(raw));
  } catch {
    return e.json(400, { message: "Invalid JSON" });
  }
  try {
    return e.json(200, { outcome: mail.ingest(event) });
  } catch (error) {
    $app.logger().error("inbox webhook failed", "error", String(error));
    return e.json(502, { message: "Could not store this email yet" });
  }
});

cronAdd("inbox-empty-trash", "23 3 * * *", () => {
  const mail = require(`${__hooks}/lib/mail.js`);
  const settings = require(`${__hooks}/lib/settings.js`);
  mail.emptyTrash(settings.current().trashDays);
});
