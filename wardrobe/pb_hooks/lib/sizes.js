// Sizes are free text so a shop can sell XS–XXL, waist sizes (28, 30) or "One size".
const LETTERS = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL"];

function normalize(size) {
  const value = String(size || "").trim().replace(/\s+/g, " ");
  if (/^one ?size$/i.test(value)) return "One size";
  return LETTERS.includes(value.toUpperCase()) ? value.toUpperCase() : value;
}

function rank(size) {
  const letter = LETTERS.indexOf(size);
  if (letter >= 0) return letter;
  const number = parseFloat(size);
  if (!Number.isNaN(number)) return 100 + number;
  return size === "One size" ? 10000 : 5000;
}

function compare(a, b) {
  return rank(a) - rank(b) || String(a).localeCompare(String(b));
}

module.exports = { normalize, compare };
