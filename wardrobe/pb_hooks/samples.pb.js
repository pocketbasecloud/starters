/// <reference path="../pb_data/types.d.ts" />

// Attaches the bundled sample photos (pb_public/samples) to the sample products.
// Migration 1700000003 does this on first install; this is a fallback for existing databases.
// It only fills products that still have no images, so your own photos are never replaced.
// Delete this file, lib/samples.js and pb_public/samples when you no longer need the sample catalog.
onBootstrap((e) => {
  e.next();
  try {
    require(`${__hooks}/lib/samples.js`).attach(e.app);
  } catch (error) {
    e.app.logger().warn("sample photos skipped", "error", String(error));
  }
});
