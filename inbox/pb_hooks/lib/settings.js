const DEFAULTS = {
  domain: "",
  defaultAddress: "hello",
  senderName: "",
  signature: "",
  trashDays: 30,
  apiKey: "",
  domainId: "",
  domainStatus: "",
  webhookId: "",
  webhookSecret: "",
};
const FIELDS = {
  domain: "domain",
  senderName: "sender_name",
  apiKey: "resend_api_key",
  domainId: "resend_domain_id",
  domainStatus: "domain_status",
  webhookId: "resend_webhook_id",
  webhookSecret: "resend_webhook_secret",
};

function record(app) {
  return (app || $app).findFirstRecordByFilter("settings", "id != ''");
}

function current(app) {
  try {
    const found = record(app);
    return {
      domain: found.getString("domain").trim().toLowerCase().replace(/^@/, ""),
      defaultAddress: found.getString("default_address").trim().toLowerCase() || DEFAULTS.defaultAddress,
      senderName: found.getString("sender_name").trim(),
      signature: found.getString("signature"),
      trashDays: found.getInt("trash_days"),
      apiKey: found.getString("resend_api_key"),
      domainId: found.getString("resend_domain_id"),
      domainStatus: found.getString("domain_status"),
      webhookId: found.getString("resend_webhook_id"),
      webhookSecret: found.getString("resend_webhook_secret"),
    };
  } catch {
    return DEFAULTS;
  }
}

function update(patch) {
  const found = record();
  for (const [key, value] of Object.entries(patch)) found.set(FIELDS[key], value);
  $app.save(found);
}

module.exports = { current, update };
