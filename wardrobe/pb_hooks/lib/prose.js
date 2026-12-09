// Product descriptions are stored as a little HTML (the shop shows them as is) but the owner
// writes plain text in /admin:
//
//   A blank line starts a new paragraph.
//   - a line starting with a dash is a list item
//   **two stars** around words make them bold
//
// toHtml turns that text into HTML; toText turns stored HTML back into text for the form.

const KEPT_TAGS = /^(p|ul|li|strong|b|br)$/i;

function escape(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function inline(text) {
  return escape(text).replace(/\*\*(\S(?:.*?\S)?)\*\*/g, "<strong>$1</strong>");
}

const BULLET = /^[-*•]\s+/;

function toHtml(text) {
  const blocks = String(text ?? "").replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/);
  const html = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    // A block can mix lines of text and list items: each run becomes a <p> or a <ul>.
    let run = [];
    let listRun = false;
    const flush = () => {
      if (run.length === 0) return;
      html.push(listRun ? `<ul>${run.map((line) => `<li>${inline(line.replace(BULLET, ""))}</li>`).join("")}</ul>` : `<p>${run.map(inline).join("<br>")}</p>`);
      run = [];
    };
    for (const line of lines) {
      const isItem = BULLET.test(line);
      if (run.length > 0 && isItem !== listRun) flush();
      listRun = isItem;
      run.push(line);
    }
    flush();
  }
  return html.join("");
}

function decode(text) {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0*39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, "&");
}

// Returns null when the HTML has something the text form can't keep (a link, a heading, an
// attribute): the admin then shows the HTML itself so nothing is lost.
function toText(html) {
  const source = String(html ?? "").trim();
  if (!source) return "";
  for (const tag of source.match(/<[^>]*>/g) || []) {
    const match = /^<\/?([a-z0-9]+)\s*\/?>$/i.exec(tag);
    if (!match || !KEPT_TAGS.test(match[1])) return null;
  }
  const text = decode(
    source
      .replace(/\s+/g, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li>/gi, "\n- ")
      .replace(/<\/li>/gi, "")
      .replace(/<\/?(p|ul)>/gi, "\n\n")
      .replace(/<\/?(strong|b)>/gi, "**"),
  );
  return text
    .split("\n")
    .map((line) => line.trim().replace(/ {2,}/g, " ").replace(/^-\s+/, "- "))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

module.exports = { toHtml, toText };
