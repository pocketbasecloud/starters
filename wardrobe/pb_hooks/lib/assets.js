// Versioned links to the shop's own CSS and JavaScript in pb_public.
//
// Each link carries a short hash of the file (`/style.css?v=3f2a9c1b7d4e`). assets.pb.js lets
// browsers and the PocketBase Cloud edge keep a file for a year when its link has the current
// hash, so a returning visitor loads nothing again until the file really changes: a new version
// gets a new link. Hashes are kept per file and recomputed when its size or modified time changes,
// so an edit shows up without a restart. If a file can't be read the plain link is used, which
// still works, just without the long cache.

const FILES = {
  zen: "zen.css",
  style: "style.css",
  admin_css: "admin.css",
  htmx: "htmx.min.js",
  shop: "shop.js",
  admin: "admin.js",
  staff: "staff.js",
  messages: "messages.js",
  pocketbase: "pocketbase.es.mjs",
};

const PUBLIC = `${__hooks}/../pb_public`;
const known = {}; // file -> { key, hash }

function hash(file) {
  try {
    const path = `${PUBLIC}/${file}`;
    const info = $os.stat(path);
    const key = `${info.size()}:${info.modTime().unixNano()}`;
    const cached = known[file];
    if (cached && cached.key === key) return cached.hash;
    const value = $security.sha256(toString($os.readFile(path))).slice(0, 12);
    known[file] = { key, hash: value };
    return value;
  } catch {
    return "";
  }
}

function url(file) {
  const value = hash(file);
  return value ? `/${file}?v=${value}` : `/${file}`;
}

module.exports = {
  // { zen: "/zen.css?v=…", style: …, … } for the templates.
  links() {
    const out = {};
    for (const name of Object.keys(FILES)) out[name] = url(FILES[name]);
    return out;
  },

  // True when `path` (like "/style.css") is one of the versioned files and `version` is its
  // current hash: only then may the response be cached for good.
  current(path, version) {
    const file = String(path || "").replace(/^\//, "");
    if (!version || !Object.values(FILES).includes(file)) return false;
    return hash(file) === version;
  },
};
