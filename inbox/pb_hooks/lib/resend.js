const settings = require(`${__hooks}/lib/settings.js`);

const TIMEOUT_SECONDS = 20;
const ATTACHMENT_PAGE = 100;

class ResendError extends Error {
  constructor(status, name, message) {
    super(`Resend: ${message}`);
    this.status = status;
    this.code = name;
    this.reason = message;
  }
}

function apiUrl() {
  return ($os.getenv("RESEND_API_URL") || "https://api.resend.com").replace(/\/$/, "");
}

function configured() {
  return settings.current().apiKey !== "";
}

function webhookSecret() {
  return settings.current().webhookSecret;
}

function call(method, path, body, headers, key) {
  const response = $http.send({
    url: `${apiUrl()}${path}`,
    method,
    body: body ? JSON.stringify(body) : "",
    headers: { "Authorization": `Bearer ${key || settings.current().apiKey}`, "Content-Type": "application/json", ...(headers || {}) },
    timeout: TIMEOUT_SECONDS,
  });
  if (response.statusCode >= 400) {
    const json = response.json || {};
    throw new ResendError(response.statusCode, String(json.name || ""), String(json.message || `status ${response.statusCode}`));
  }
  return response.json || {};
}

function receivedEmail(id) {
  return call("GET", `/emails/receiving/${encodeURIComponent(id)}`);
}

function receivedAttachments(id) {
  return call("GET", `/emails/receiving/${encodeURIComponent(id)}/attachments?limit=${ATTACHMENT_PAGE}`).data || [];
}

function download(url, maxBytes) {
  if (!/^https?:\/\//.test(url)) throw new Error("Attachment URL is not HTTP");
  const response = $http.send({ url, method: "GET", timeout: TIMEOUT_SECONDS });
  if (response.statusCode >= 400) throw new Error(`Attachment download failed with status ${response.statusCode}`);
  if (response.body.length > maxBytes) throw new Error("Attachment is too large");
  return response.body;
}

function send(email, idempotencyKey) {
  const sent = call("POST", "/emails", email, { "Idempotency-Key": idempotencyKey });
  if (!sent.id) throw new Error("Resend returned no email id");
  return sent.id;
}

function listDomains(key) {
  return call("GET", "/domains", null, null, key).data || [];
}

function createDomain(name) {
  return call("POST", "/domains", { name, capabilities: { sending: "enabled", receiving: "enabled" } });
}

function enableReceiving(id) {
  return call("PATCH", `/domains/${encodeURIComponent(id)}`, { capabilities: { receiving: "enabled" } });
}

function domain(id) {
  return call("GET", `/domains/${encodeURIComponent(id)}`);
}

function verifyDomain(id) {
  return call("POST", `/domains/${encodeURIComponent(id)}/verify`);
}

function createWebhook(endpoint) {
  return call("POST", "/webhooks", { endpoint, events: ["email.received"] });
}

function deleteWebhook(id) {
  return call("DELETE", `/webhooks/${encodeURIComponent(id)}`);
}

module.exports = {
  ResendError,
  configured,
  webhookSecret,
  receivedEmail,
  receivedAttachments,
  download,
  send,
  listDomains,
  createDomain,
  enableReceiving,
  domain,
  verifyDomain,
  createWebhook,
  deleteWebhook,
};
