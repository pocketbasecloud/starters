const DEFAULTS = { domain: "", defaultAddress: "hello", senderName: "", signature: "", trashDays: 30 };

function current(app) {
  try {
    const record = (app || $app).findFirstRecordByFilter("settings", "id != ''");
    return {
      domain: record.getString("domain").trim().toLowerCase().replace(/^@/, ""),
      defaultAddress: record.getString("default_address").trim().toLowerCase() || DEFAULTS.defaultAddress,
      senderName: record.getString("sender_name").trim(),
      signature: record.getString("signature"),
      trashDays: record.getInt("trash_days"),
    };
  } catch {
    return DEFAULTS;
  }
}

module.exports = { current };
