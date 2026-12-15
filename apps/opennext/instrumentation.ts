// Configure D1 once per server process, before the first request. The root layout imports it too,
// but a Server Function can run on a fresh instance before any layout module has loaded.
// Imported statically: a dynamic `import()` from `register()` leaves requests hanging on the
// OpenNext Worker (see README).
import './lib/database.ts';
