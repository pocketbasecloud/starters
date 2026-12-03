const NAME_MAX = 120;
const SUBJECT_MAX = 255;
const SNIPPET_MAX = 240;
const REFERENCES_MAX = 4000;
const NO_SUBJECT = "(no subject)";
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
const MESSAGE_ID_TOKEN = /<[^<>\s]+>/g;
const REPLY_PREFIX = /^\s*((re|fwd?|aw|sv)\s*(\[\d+\])?\s*:\s*)+/i;
const DROPPED_BLOCK = /<(style|script|head|title)[^>]*>[\s\S]*?<\/\1>/gi;
const TAG = /<[^>]*>/g;
const WHITESPACE = /\s+/g;
const LOCAL_PART = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/;

function parse(raw) {
  const text = String(raw || "").trim();
  const bracketed = text.match(/^(.*?)\s*<([^<>]+)>$/);
  const address = (bracketed ? bracketed[2] : text).trim().toLowerCase();
  if (!EMAIL.test(address)) return null;
  const name = (bracketed ? bracketed[1] : "").replace(/^"|"$/g, "").trim().slice(0, NAME_MAX);
  return { address, name };
}

function list(value) {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string" && value) return value.split(",");
  return [];
}

function listField(record, field) {
  try {
    const value = JSON.parse(toString(record.get(field)) || "[]");
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
}

function onDomain(address, domain) {
  return Boolean(domain) && address.endsWith(`@${domain}`);
}

function mailboxFor(recipients, domain) {
  for (const raw of recipients) {
    const parsed = parse(raw);
    if (parsed && onDomain(parsed.address, domain)) return parsed.address;
  }
  return "";
}

function localPart(value) {
  const local = String(value || "").trim().toLowerCase();
  return LOCAL_PART.test(local) ? local : "";
}

function messageIds(...headers) {
  return [...new Set(headers.flatMap((header) => String(header || "").match(MESSAGE_ID_TOKEN) || []))];
}

function subjectKey(subject) {
  return String(subject || "").replace(REPLY_PREFIX, "").trim().toLowerCase().slice(0, SUBJECT_MAX);
}

function replySubject(subject) {
  const base = String(subject || "").replace(REPLY_PREFIX, "").trim();
  return `Re: ${base || NO_SUBJECT}`.slice(0, SUBJECT_MAX);
}

function referencesFor(references, messageId) {
  return messageIds(references, messageId).join(" ").slice(-REFERENCES_MAX);
}

function htmlToText(html) {
  return String(html || "").replace(DROPPED_BLOCK, " ").replace(TAG, " ")
    .replace(/&nbsp;/gi, " ").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/&amp;/gi, "&");
}

function snippet(text, html) {
  const source = String(text || "").trim() ? text : htmlToText(html);
  return String(source).replace(WHITESPACE, " ").trim().slice(0, SNIPPET_MAX);
}

function header(headers, name) {
  const entry = Object.entries(headers || {}).find(([key]) => key.toLowerCase() === name);
  if (!entry) return "";
  return Array.isArray(entry[1]) ? entry[1].join(" ") : String(entry[1] || "");
}

function formatted(address, name) {
  const clean = String(name || "").replace(/["<>\r\n]/g, "").trim();
  return clean ? `"${clean}" <${address}>` : address;
}

module.exports = {
  NO_SUBJECT,
  parse,
  list,
  listField,
  mailboxFor,
  localPart,
  messageIds,
  subjectKey,
  replySubject,
  referencesFor,
  snippet,
  header,
  formatted,
};
