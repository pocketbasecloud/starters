/// <reference path="../pb_data/types.d.ts" />

// Cache headers for the files in pb_public. Without one, PocketBase sends none and the PocketBase
// Cloud edge adds `no-cache`, so every page view asks again for each stylesheet, script, font and
// photo. Here:
// - CSS and JavaScript linked with their current hash (lib/assets.js) are kept for a year;
//   a change gives them a new link, so nobody is stuck on an old file.
// - Fonts and sample photos are kept for 30 days and then refreshed in the background.
// Pages themselves, /api and the dashboard (/_/) are left as they are.
routerUse((e) => {
  const method = e.request.method;
  if (method !== "GET" && method !== "HEAD") return e.next();
  const path = e.request.url.path;
  if (path.startsWith("/api/") || path.startsWith("/_/")) return e.next();

  if (path.startsWith("/fonts/") || path.startsWith("/samples/")) {
    e.response.header().set("Cache-Control", "public, max-age=2592000, stale-while-revalidate=86400");
  } else if (/\.(css|js|mjs)$/.test(path)) {
    const version = e.request.url.query().get("v");
    if (version && require(`${__hooks}/lib/assets.js`).current(path, version)) {
      e.response.header().set("Cache-Control", "public, max-age=31536000, immutable");
    }
  }
  return e.next();
});
