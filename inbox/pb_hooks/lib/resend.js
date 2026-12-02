const TIMEOUT_SECONDS = 20;
const ATTACHMENT_PAGE = 100;

function apiKey() {
  return $os.getenv("RESEND_API_KEY");
}

function webhookSecret() {
  return $os.getenv("RESEND_WEBHOOK_SECRET");
}

function apiUrl() {
  return ($os.getenv("RESEND_API_URL") || "https://api.resend.com").replace(/\/$/, "");
}

function configured() {
  return apiKey() !== "";
}

function call(method, path, body, headers) {
  const response = $http.send({
    url: `${apiUrl()}${path}`,
    method,
    body: body ? JSON.stringify(body) : "",
    headers: { "Authorization": `Bearer ${apiKey()}`, "Content-Type": "application/json", ...(headers || {}) },
    timeout: TIMEOUT_SECONDS,
  });
  if (response.statusCode >= 400) {
    const message = response.json && response.json.message ? response.json.message : `status ${response.statusCode}`;
    throw new Error(`Resend: ${message}`);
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

module.exports = { configured, webhookSecret, receivedEmail, receivedAttachments, download, send };
