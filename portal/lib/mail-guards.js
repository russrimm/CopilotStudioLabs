/**
 * Two guards for POST /api/email and POST /api/export. They are plain functions so each rule can be tested without a server.
 *
 *   - The recipient allowlist stops /api/email from being used as a tenant-authenticated phishing relay: a person may email
 *     themselves, and an administrator may allow more addresses (exact) or whole domains ("@contoso.com").
 *   - sanitizeReplacements bounds the literal search/replace the export applies to every markdown file of the ZIP, so a
 *     replacement cannot carry a link or blow up the attachment.
 */

/** The EMAIL_RECIPIENT_ALLOWLIST entries: comma-separated, trimmed, lower case. */
export function parseRecipientAllowlist(env = process.env) {
  return String(env.EMAIL_RECIPIENT_ALLOWLIST || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * May this address be emailed? The caller's own address always may; anything else must match an allowlist entry: an exact
 * address (`alice@contoso.com`) or a domain suffix that starts with "@" (`@contoso.com`, which does not cover a subdomain or a
 * look-alike such as `evilcontoso.com`). Compared without regard to case and surrounding spaces.
 */
export function isRecipientAllowed(addr, selfAddress, allowlist) {
  if (typeof addr !== "string") return false;
  const normalized = addr.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return false;
  if (selfAddress && normalized === selfAddress.trim().toLowerCase()) return true;
  return allowlist.some((entry) =>
    entry.startsWith("@") ? normalized.endsWith(entry) : normalized === entry,
  );
}

/** The addresses of `requested` that may be emailed, in the form that was judged (without surrounding spaces). */
export function allowedRecipients(requested, selfAddress, allowlist) {
  return requested.filter((addr) => isRecipientAllowed(addr, selfAddress, allowlist)).map((addr) => addr.trim());
}

// ── Replacement sanitization ────────────────────────────────────────────────
// `replacements` is applied to every markdown file in the exported ZIP as a
// literal search/replace. Because that ZIP is delivered via tenant-authenticated
// email, an unbounded or URL-bearing replacement value would let an authenticated
// caller inject phishing links or blow up the attachment size. We cap counts and
// lengths and reject values containing URL schemes or bare domains.
export const REPLACEMENT_MAX_ENTRIES = 32;
export const REPLACEMENT_MAX_KEY_LEN = 128;
export const REPLACEMENT_MAX_VALUE_LEN = 256;
const REPLACEMENT_URLISH_RE = /(?:\bhttps?:\/\/|\bwww\.|\b[a-z0-9-]+\.[a-z]{2,}(?:\/|\b))/i;

export function sanitizeReplacements(raw) {
  if (raw == null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("replacements must be an object of string key/value pairs.");
  }
  const entries = Object.entries(raw);
  if (entries.length > REPLACEMENT_MAX_ENTRIES) {
    throw new Error(`replacements may contain at most ${REPLACEMENT_MAX_ENTRIES} entries.`);
  }
  const clean = {};
  for (const [key, value] of entries) {
    if (typeof key !== "string" || typeof value !== "string") {
      throw new Error("replacements keys and values must both be strings.");
    }
    if (key.length === 0 || key.length > REPLACEMENT_MAX_KEY_LEN) {
      throw new Error(`replacements keys must be 1–${REPLACEMENT_MAX_KEY_LEN} characters.`);
    }
    if (value.length > REPLACEMENT_MAX_VALUE_LEN) {
      throw new Error(`replacements values must be at most ${REPLACEMENT_MAX_VALUE_LEN} characters.`);
    }
    if (REPLACEMENT_URLISH_RE.test(value)) {
      throw new Error("replacements values may not contain URLs or bare domains.");
    }
    clean[key] = value;
  }
  return clean;
}
