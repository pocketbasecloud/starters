const addresses = require(`${__hooks}/lib/addresses.js`);
const resend = require(`${__hooks}/lib/resend.js`);
const settings = require(`${__hooks}/lib/settings.js`);
const svix = require(`${__hooks}/lib/svix.js`);

const RECEIVED_EVENT = "email.received";
const ID = /^[a-z0-9]{15}$/;
const FOLDERS = ["inbox", "archive", "trash"];
const MAX_FILES = 10;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_INBOUND_BYTES = 25 * 1024 * 1024;
const MAX_OUTBOUND_BYTES = 7 * 1024 * 1024;
const MAX_BODY = 50000;
const MAX_RECIPIENTS = 10;
const THREAD_MATCH_DAYS = 30;
const DAY_MS = 86400000;
const MATCHED_IDS = 20;

function now() {
  return new Date().toISOString().replace("T", " ");
}

function daysAgo(days) {
  return new Date(Date.now() - days * DAY_MS).toISOString().replace("T", " ");
}

function first(app, collection, filter, sort, params) {
  const found = app.findRecordsByFilter(collection, filter, sort, 1, 0, params);
  return found.length ? found[0] : null;
}

function findThread(id) {
  let thread = null;
  try {
    thread = ID.test(id || "") ? $app.findRecordById("threads", id) : null;
  } catch {
    thread = null;
  }
  if (!thread) throw new NotFoundError("Conversation not found");
  return thread;
}

function findMessage(id) {
  let message = null;
  try {
    message = ID.test(id || "") ? $app.findRecordById("messages", id) : null;
  } catch {
    message = null;
  }
  if (!message) throw new NotFoundError("Message not found");
  return message;
}

function knownResendId(app, id) {
  return app.countRecords("messages", $dbx.hashExp({ resend_id: id })) > 0;
}

function threadFor(app, ids, correspondent, key) {
  const recent = ids.slice(-MATCHED_IDS);
  if (recent.length) {
    const params = {};
    const filter = recent.map((id, index) => {
      params[`m${index}`] = id;
      return `message_id = {:m${index}}`;
    }).join(" || ");
    const replied = first(app, "messages", filter, "-created", params);
    if (replied) return app.findRecordById("threads", replied.getString("thread"));
  }
  if (!key) return null;
  return first(app, "threads", "correspondent = {:c} && subject_key = {:k} && folder != 'trash' && last_message_at >= {:since}", "-last_message_at", {
    c: correspondent,
    k: key,
    since: daysAgo(THREAD_MATCH_DAYS),
  });
}

function inboundFiles(email) {
  const listed = Array.isArray(email.attachments) ? email.attachments : null;
  if (listed && listed.length === 0) return { files: [], dropped: [] };
  const files = [];
  const dropped = [];
  let total = 0;
  for (const item of resend.receivedAttachments(email.id)) {
    const name = String(item.filename || `attachment-${files.length + dropped.length + 1}`);
    const size = Number(item.size) || 0;
    if (files.length >= MAX_FILES || size > MAX_FILE_BYTES || total + size > MAX_INBOUND_BYTES) {
      dropped.push(name);
      continue;
    }
    try {
      const bytes = resend.download(String(item.download_url || ""), MAX_FILE_BYTES);
      files.push($filesystem.fileFromBytes(bytes, name));
      total += bytes.length;
    } catch (error) {
      $app.logger().warn("inbox attachment skipped", "email", email.id, "file", name, "error", String(error));
      dropped.push(name);
    }
  }
  return { files, dropped };
}

function touch(thread, message, direction) {
  thread.set("message_count", thread.getInt("message_count") + 1);
  thread.set("snippet", addresses.snippet(message.getString("text"), message.getString("html")));
  thread.set("last_message_at", now());
  if (direction === "inbound") {
    thread.set("received", true);
    thread.set("unread", true);
    thread.set("folder", "inbox");
    thread.set("trashed_at", "");
    return;
  }
  thread.set("sent", true);
}

function ingest(event) {
  if (!event || event.type !== RECEIVED_EVENT) return "ignored";
  const id = String((event.data && event.data.email_id) || "");
  if (!id) return "ignored";
  if (knownResendId($app, id)) return "duplicate";
  const email = resend.receivedEmail(id);
  const config = settings.current();
  const mailbox = addresses.mailboxFor([...addresses.list(email.received_for), ...addresses.list(email.to), ...addresses.list(email.cc)], config.domain);
  if (!mailbox) return "not-for-this-inbox";
  const sender = addresses.parse(email.from) || { address: "unknown@invalid.example", name: String(email.from || "").slice(0, 120) };
  const headers = email.headers || {};
  const messageId = String(email.message_id || addresses.header(headers, "message-id")).slice(0, 512);
  const inReplyTo = addresses.header(headers, "in-reply-to");
  const references = addresses.header(headers, "references");
  const subject = String(email.subject || "").trim().slice(0, 255);
  const { files, dropped } = inboundFiles(email);
  let outcome = "duplicate";
  $app.runInTransaction((txApp) => {
    if (knownResendId(txApp, id)) return;
    const key = addresses.subjectKey(subject);
    const thread = threadFor(txApp, addresses.messageIds(inReplyTo, references), sender.address, key)
      || new Record(txApp.findCollectionByNameOrId("threads"));
    if (thread.isNew()) {
      thread.set("subject", subject || addresses.NO_SUBJECT);
      thread.set("subject_key", key);
      thread.set("correspondent", sender.address);
      thread.set("correspondent_name", sender.name);
      thread.set("mailbox", mailbox);
    }
    if (sender.name) thread.set("correspondent_name", sender.name);
    const message = new Record(txApp.findCollectionByNameOrId("messages"));
    message.set("direction", "inbound");
    message.set("status", "received");
    message.set("resend_id", id);
    message.set("message_id", messageId);
    message.set("in_reply_to", inReplyTo.slice(0, 512));
    message.set("references", addresses.referencesFor(references, ""));
    message.set("from", sender.address);
    message.set("from_name", sender.name);
    message.set("to", addresses.list(email.to));
    message.set("cc", addresses.list(email.cc));
    message.set("reply_to", addresses.list(email.reply_to));
    message.set("subject", subject);
    message.set("text", String(email.text || "").slice(0, 100000));
    message.set("html", String(email.html || "").slice(0, 300000));
    message.set("dropped", dropped);
    if (files.length) message.set("attachments", files);
    touch(thread, message, "inbound");
    txApp.save(thread);
    message.set("thread", thread.id);
    txApp.save(message);
    outcome = "stored";
  });
  return outcome;
}

function uploads(e) {
  try {
    return e.findUploadedFiles("files").filter(Boolean);
  } catch {
    return [];
  }
}

function bodyText(raw) {
  const text = String(raw || "").replace(/\r\n/g, "\n").trim();
  if (!text) throw new BadRequestError("Write a message first.");
  if (text.length > MAX_BODY) throw new BadRequestError("This message is too long.");
  return text;
}

function withSignature(text, signature) {
  return signature.trim() ? `${text}\n\n-- \n${signature.trim()}` : text;
}

const NO_DOMAIN = "Add your domain in the settings collection to reply and send. Until then you can receive.";

function requireSending(config) {
  if (!resend.configured()) throw new BadRequestError("Sending is off. Set RESEND_API_KEY on this PocketBase and restart it.");
  if (!config.domain) throw new BadRequestError(NO_DOMAIN);
}

function replyAddress(mailbox, config) {
  if (!config.domain) return "";
  return mailbox.endsWith(`@${config.domain}`) ? mailbox : `${config.defaultAddress}@${config.domain}`;
}

function outboundFiles(message) {
  const names = message.getStringSlice("attachments");
  if (!names.length) return [];
  const fs = $app.newFilesystem();
  try {
    return names.map((name) => {
      const reader = fs.getReader(`${message.baseFilesPath()}/${name}`);
      try {
        return { filename: name, content: svix.toBase64(toBytes(reader)) };
      } finally {
        reader.close();
      }
    });
  } finally {
    fs.close();
  }
}

function deliver(message) {
  const thread = $app.findRecordById("threads", message.getString("thread"));
  const headers = {};
  if (message.getString("in_reply_to")) headers["In-Reply-To"] = message.getString("in_reply_to");
  if (message.getString("references")) headers["References"] = message.getString("references");
  try {
    const resendId = resend.send({
      from: addresses.formatted(message.getString("from"), message.getString("from_name")),
      to: addresses.listField(message, "to"),
      subject: message.getString("subject"),
      text: message.getString("text"),
      headers,
      attachments: outboundFiles(message),
    }, message.id);
    message.set("status", "sent");
    message.set("resend_id", resendId);
    message.set("error", "");
  } catch (error) {
    $app.logger().error("inbox send failed", "message", message.id, "error", String(error));
    message.set("status", "failed");
    message.set("error", String(error.message || error).slice(0, 500));
  }
  $app.save(message);
  thread.set("snippet", addresses.snippet(message.getString("text"), ""));
  $app.save(thread);
  return message;
}

function outbound(thread, user, fields, files) {
  const size = files.reduce((total, file) => total + file.size, 0);
  if (files.length > MAX_FILES) throw new BadRequestError(`Attach at most ${MAX_FILES} files.`);
  if (size > MAX_OUTBOUND_BYTES) throw new BadRequestError("Attachments can be up to 7 MB in total.");
  const message = new Record($app.findCollectionByNameOrId("messages"));
  $app.runInTransaction((txApp) => {
    if (thread.isNew()) txApp.save(thread);
    message.set("thread", thread.id);
    message.set("direction", "outbound");
    message.set("status", "sending");
    message.set("sent_by", user.id);
    for (const [key, value] of Object.entries(fields)) message.set(key, value);
    if (files.length) message.set("attachments", files);
    touch(thread, message, "outbound");
    thread.set("unread", false);
    txApp.save(thread);
    txApp.save(message);
  });
  return deliver(message);
}

function senderFor(address, config) {
  return { address, name: config.senderName, signature: config.signature };
}

function reply(e, thread) {
  const config = settings.current();
  requireSending(config);
  const text = bodyText(e.requestInfo().body.body);
  const source = first($app, "messages", "thread = {:t} && direction = 'inbound'", "-created", { t: thread.id });
  const replyTo = source ? addresses.listField(source, "reply_to") : [];
  const recipients = replyTo.map(addresses.parse).filter(Boolean).map((item) => item.address);
  const sender = senderFor(replyAddress(thread.getString("mailbox"), config), config);
  return outbound(thread, e.auth, {
    from: sender.address,
    from_name: sender.name,
    to: recipients.length ? recipients : [thread.getString("correspondent")],
    subject: addresses.replySubject(thread.getString("subject")),
    text: withSignature(text, sender.signature),
    in_reply_to: source ? source.getString("message_id") : "",
    references: source ? addresses.referencesFor(source.getString("references") || source.getString("in_reply_to"), source.getString("message_id")) : "",
  }, uploads(e));
}

function compose(e) {
  const config = settings.current();
  requireSending(config);
  const body = e.requestInfo().body;
  const local = addresses.localPart(body.from || config.defaultAddress);
  if (!local) throw new BadRequestError("Choose a valid address to send from, like hello.");
  const recipients = addresses.list(body.to).map((raw) => raw.trim()).filter(Boolean);
  const parsed = recipients.map(addresses.parse);
  if (!parsed.length || parsed.some((item) => !item)) throw new BadRequestError("Enter valid email addresses, separated by commas.");
  if (parsed.length > MAX_RECIPIENTS) throw new BadRequestError(`Send to at most ${MAX_RECIPIENTS} people at once.`);
  const subject = String(body.subject || "").trim().slice(0, 255) || addresses.NO_SUBJECT;
  const text = bodyText(body.body);
  const sender = senderFor(`${local}@${config.domain}`, config);
  const thread = new Record($app.findCollectionByNameOrId("threads"));
  thread.set("subject", subject);
  thread.set("subject_key", addresses.subjectKey(subject));
  thread.set("correspondent", parsed[0].address);
  thread.set("correspondent_name", parsed[0].name);
  thread.set("mailbox", sender.address);
  thread.set("folder", "inbox");
  const message = outbound(thread, e.auth, {
    from: sender.address,
    from_name: sender.name,
    to: parsed.map((item) => item.address),
    subject,
    text: withSignature(text, sender.signature),
  }, uploads(e));
  return { thread, message };
}

function retry(message) {
  requireSending(settings.current());
  if (message.getString("direction") !== "outbound" || message.getString("status") !== "failed") {
    throw new BadRequestError("Only an email that failed to send can be retried.");
  }
  message.set("status", "sending");
  $app.save(message);
  return deliver(message);
}

function move(thread, folder) {
  if (!FOLDERS.includes(folder)) throw new BadRequestError("Choose inbox, archive or trash.");
  thread.set("folder", folder);
  thread.set("trashed_at", folder === "trash" ? now() : "");
  $app.save(thread);
  return thread;
}

function markUnread(thread) {
  thread.set("unread", true);
  $app.save(thread);
  return thread;
}

function markRead(thread) {
  if (!thread.getBool("unread")) return;
  thread.set("unread", false);
  $app.save(thread);
}

function emptyTrash(days) {
  if (!days) return 0;
  const old = $app.findRecordsByFilter("threads", "folder = 'trash' && trashed_at != '' && trashed_at < {:cutoff}", "", 500, 0, { cutoff: daysAgo(days) });
  for (const thread of old) $app.delete(thread);
  return old.length;
}

module.exports = { ID, FOLDERS, NO_DOMAIN, replyAddress, ingest, reply, compose, retry, move, markRead, markUnread, emptyTrash, findThread, findMessage };
