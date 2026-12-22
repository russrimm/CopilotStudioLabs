/**
 * Loads `.env` from the folder the portal is started in (normally portal/), the way `dotenv/config` did, with Node's own loader.
 * A variable the shell already set is kept: the file never overrides it. A missing file is fine.
 *
 * This is its own module, imported first by server.js, because ES imports run before the importing file's own code: every
 * module imported after this one sees the values.
 */

try {
  process.loadEnvFile();
} catch (err) {
  if (err.code !== "ENOENT") throw err;
}
