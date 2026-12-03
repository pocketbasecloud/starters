const resend = require(`${__hooks}/lib/resend.js`);
const settings = require(`${__hooks}/lib/settings.js`);

const VERIFIED = "verified";
const ROOT_NAME = "@";
const KEY_SHAPE = /^re_[A-Za-z0-9_-]{8,}$/;
const DOMAIN_SHAPE = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const WEBHOOK_PATH = "/resend/webhook";
const TEST_SUBJECT = "Your Inbox is connected";
const KEY_REFUSALS = {
  restricted_api_key: "This key can only send. Create a key with Full access in Resend.",
  validation_error: "Resend does not recognize this key. Copy it again from Resend → API Keys.",
  missing_api_key: "Resend does not recognize this key. Copy it again from Resend → API Keys.",
};

function refusal(error, fallback) {
  if (error instanceof resend.ResendError) return error.reason || fallback;
  throw error;
}

function domainName(raw) {
  return String(raw || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^.*@/, "").replace(/[/.]+$/, "");
}

function received() {
  return $app.countRecords("messages", $dbx.exp("direction = 'inbound' AND resend_id != ''")) > 0;
}

function state() {
  const config = settings.current();
  const steps = {
    key: config.apiKey !== "",
    domain: config.domainStatus === VERIFIED,
    webhook: config.webhookSecret !== "",
  };
  return { config, steps, connected: steps.key && steps.domain && steps.webhook, received: received() };
}

function saveKey(raw) {
  const key = String(raw || "").trim();
  if (!KEY_SHAPE.test(key)) throw new BadRequestError("Paste a Resend API key. It starts with re_.");
  try {
    resend.listDomains(key);
  } catch (error) {
    if (!(error instanceof resend.ResendError)) throw error;
    throw new BadRequestError(KEY_REFUSALS[error.code] || `Resend refused this key: ${error.reason}`);
  }
  settings.update({ apiKey: key });
}

function statusLabel(status) {
  return String(status || "not started").replace(/_/g, " ");
}

function readiness(found) {
  const status = String(found.status || "");
  const waiting = (found.records || []).some((record) => String(record.status || "") !== VERIFIED);
  return status === VERIFIED && waiting ? "pending" : status;
}

function records(found) {
  return (found.records || []).map((record) => ({
    purpose: String(record.record || ""),
    type: String(record.type || ""),
    name: String(record.name || ROOT_NAME),
    value: String(record.value || ""),
    priority: record.priority === undefined || record.priority === null ? "" : String(record.priority),
    status: String(record.status || ""),
    label: statusLabel(record.status),
  }));
}

function connectDomain(raw, senderName) {
  if (!resend.configured()) throw new BadRequestError("Add your Resend key first.");
  const name = domainName(raw);
  if (!DOMAIN_SHAPE.test(name)) throw new BadRequestError("Enter a domain such as example.com or mail.example.com.");
  let found;
  try {
    const existing = resend.listDomains().find((item) => String(item.name).toLowerCase() === name);
    found = existing || resend.createDomain(name);
    if (existing && (existing.capabilities || {}).receiving !== "enabled") resend.enableReceiving(existing.id);
    found = resend.domain(found.id);
  } catch (error) {
    throw new BadRequestError(refusal(error, "Resend could not add this domain."));
  }
  settings.update({
    domain: name,
    domainId: String(found.id),
    domainStatus: readiness(found),
    ...(String(senderName || "").trim() ? { senderName: String(senderName).trim().slice(0, 80) } : {}),
  });
  return records(found);
}

function checkDomain() {
  const config = settings.current();
  if (!config.domainId) return { status: "", records: [] };
  try {
    if (config.domainStatus !== VERIFIED) resend.verifyDomain(config.domainId);
    const found = resend.domain(config.domainId);
    settings.update({ domainStatus: readiness(found) });
    return { status: readiness(found), records: records(found) };
  } catch (error) {
    return { status: config.domainStatus, records: [], error: refusal(error, "Resend did not answer. Try again.") };
  }
}

function domainView() {
  const config = settings.current();
  if (!config.domainId) return { status: "", records: [] };
  try {
    const found = resend.domain(config.domainId);
    if (readiness(found) !== config.domainStatus) settings.update({ domainStatus: readiness(found) });
    return { status: readiness(found), records: records(found) };
  } catch (error) {
    return { status: config.domainStatus, records: [], error: refusal(error, "Resend did not answer. Try again.") };
  }
}

function connectWebhook(origin) {
  const config = settings.current();
  if (!config.apiKey) throw new BadRequestError("Add your Resend key first.");
  if (!/^https:\/\//.test(origin)) {
    throw new BadRequestError(`Resend can only reach a public HTTPS address, and this page is at ${origin}. Open Your Inbox at its public address and try again.`);
  }
  if (config.webhookId) {
    try {
      resend.deleteWebhook(config.webhookId);
    } catch (error) {
      refusal(error, "");
    }
  }
  let created;
  try {
    created = resend.createWebhook(`${origin}${WEBHOOK_PATH}`);
  } catch (error) {
    throw new BadRequestError(refusal(error, "Resend could not create the webhook."));
  }
  if (!created.signing_secret) throw new BadRequestError("Resend created the webhook but sent no signing secret.");
  settings.update({ webhookId: String(created.id || ""), webhookSecret: String(created.signing_secret) });
}

function sendTest() {
  const config = settings.current();
  if (config.domainStatus !== VERIFIED) throw new BadRequestError("Your domain is not verified yet. Check DNS first.");
  const address = `${config.defaultAddress}@${config.domain}`;
  try {
    resend.send({
      from: address,
      to: [address],
      subject: TEST_SUBJECT,
      text: "This email went out through Resend and came back in through your domain's MX record. Your Inbox is ready.",
    }, `setup-test-${Date.now()}`);
  } catch (error) {
    throw new BadRequestError(refusal(error, "Resend could not send the test email."));
  }
  return address;
}

module.exports = { WEBHOOK_PATH, statusLabel, state, saveKey, connectDomain, checkDomain, domainView, connectWebhook, sendTest };
