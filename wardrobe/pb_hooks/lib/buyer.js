// Contact and delivery details a buyer types into the shop's own checkout
// (cash on delivery, and the demo checkout). Stripe collects its own.

const SAMPLE = { name: "Alex Demo", email: "alex@example.com", phone: "", line1: "1 Sample Street", city: "Springfield", postal_code: "12345" };

function clean(value, max) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

// Returns { buyer } or { problem }. `phone` asks for a phone number; `address` asks
// for a street and city even when the shop has no ship-to countries.
function read(body, countries, options) {
  const want = options || {};
  const buyer = {
    name: clean(body.name, 200),
    email: clean(body.email, 254).toLowerCase(),
    phone: clean(body.phone, 40),
    line1: clean(body.line1, 200),
    city: clean(body.city, 100),
    postal_code: clean(body.postal_code, 20),
    country: clean(body.country, 2).toUpperCase(),
  };
  // `field` names the input a problem is about, so the page can show it there.
  if (!buyer.name) return { problem: "Enter your full name.", field: "name" };
  const phoneProblem = "Enter a phone number the courier can call, such as +1 555 010 0199.";
  if (want.phone && !/^\+?[0-9 ().-]{6,40}$/.test(buyer.phone)) return { problem: phoneProblem, field: "phone" };
  if (want.phone && buyer.phone.replace(/\D/g, "").length < 6) return { problem: phoneProblem, field: "phone" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyer.email)) return { problem: "Enter an email address, such as alex@example.com.", field: "email" };
  if (want.address || countries.length > 0) {
    if (!buyer.line1) return { problem: "Enter the street and number to deliver to.", field: "line1" };
    if (!buyer.city) return { problem: "Enter the city to deliver to.", field: "city" };
  }
  if (countries.length > 0 && !countries.includes(buyer.country)) return { problem: "Choose a country we ship to.", field: "country" };
  if (countries.length === 0) buyer.country = "";
  return { buyer };
}

// One line for the order, the way Stripe's address reads: name, street, city postcode, country.
function shipTo(buyer, withAddress) {
  if (!withAddress) return "";
  return clean([buyer.name, buyer.line1, [buyer.city, buyer.postal_code].filter(Boolean).join(" "), buyer.country].filter(Boolean).join(", "), 600);
}

module.exports = { SAMPLE, clean, read, shipTo };
