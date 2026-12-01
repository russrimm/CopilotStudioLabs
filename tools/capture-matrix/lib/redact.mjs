// Everything the matrix runner prints or saves goes through here. The runner never needs a cookie, a token, a tenant
// or subscription id, an account name, an email address, an address of a tenant resource, or text from a page, so the
// first rule is to never store any of them (results hold only slot ids, statuses, cause codes, and short reasons from a
// fixed vocabulary). This module is the second rule: whatever free text does reach a log line (a refusal from the portal,
// an unexpected error) is cleaned, shortened, and checked again before it is written.

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]+/g;

const PATTERNS = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, "[token]"],
  [/\bcap_[A-Za-z0-9_-]{6,}/g, "[token]"],
  [/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{3,}\.[A-Za-z0-9_-]{3,}/g, "[token]"],
  [/\b(?:Set-Cookie|Cookie)\s*:[^\n]*/gi, "[cookie]"],
  [/\b(access_token|refresh_token|id_token|client_secret|client_id|password|pwd|sig|sv|se|sp|skoid|code|key)=[^\s&"']+/gi, "$1=[removed]"],
  [/[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, "[email]"],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]"],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)\]]+/gi, "[address]"],
  [/\b(?:[a-z0-9-]+\.)+(?:sharepoint|onmicrosoft|dynamics|powerapps|powerplatform|microsoft|azure|azurewebsites|azure-api|windows|office|office365|live|cloud\.microsoft)\.(?:com|net|us|cn)\b/gi, "[host]"],
  [/\b(?=[A-Za-z0-9+/_-]*\d)(?=[A-Za-z0-9+/_-]*[A-Za-z])[A-Za-z0-9+/_-]{40,}={0,2}/g, "[secret]"],
  [/\b[0-9a-f]{32,}\b/gi, "[secret]"],
];

/** Free text made safe to print: sensitive shapes replaced, control characters dropped, whitespace collapsed, bounded. */
export function scrub(value, max = 200) {
  let text = String(value ?? "");
  for (const [pattern, replacement] of PATTERNS) text = text.replace(pattern, replacement);
  text = text.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}

/** Shapes that must never appear in a saved file. Used as a last check on the finished text, after every field was built from a fixed vocabulary. */
const LEAK_PATTERNS = [
  ["email address", /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/],
  ["id", /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i],
  ["bearer token", /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/i],
  ["capture token", /\bcap_[A-Za-z0-9_-]{6,}/],
  ["web token", /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{3,}\.[A-Za-z0-9_-]{3,}/],
  ["address", /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)\]]+/i],
  ["tenant host", /\b(?:[a-z0-9-]+\.)+(?:sharepoint|onmicrosoft|dynamics|powerapps|powerplatform|azurewebsites|azure-api)\.(?:com|net|us|cn)\b/i],
  ["cookie", /\b(?:Set-Cookie|Cookie)\s*:/i],
];

/** Names of the leak shapes found in `text` (empty when it is clean). */
export function findLeaks(text) {
  const body = String(text ?? "");
  return LEAK_PATTERNS.filter(([, pattern]) => pattern.test(body)).map(([name]) => name);
}

/**
 * The final gate before a file is written. A line that still holds a leak shape is scrubbed, and the number of lines
 * changed is returned so the report can say it happened. A clean text is returned unchanged.
 */
export function guardText(text) {
  const body = String(text ?? "");
  if (!findLeaks(body).length) return { text: body, changed: 0 };
  let changed = 0;
  const lines = body.split("\n").map((line) => {
    if (!findLeaks(line).length) return line;
    changed += 1;
    return scrub(line, Math.max(line.length, 20));
  });
  return { text: lines.join("\n"), changed };
}

/** A short, plain label from a fixed alphabet (cause codes, slot ids, statuses). Anything else becomes the fallback. */
export function safeCode(value, fallback = "unknown", max = 60) {
  const text = String(value ?? "");
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(text) && text.length <= max ? text : fallback;
}

/** A slot file name: letters, digits, dots, hyphens, underscores, ending in an image extension. */
export function safeFilename(value) {
  const text = String(value ?? "");
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.(?:png|jpe?g|webp)$/i.test(text) ? text : "(unnamed slot)";
}

/** The kinds of practice agent the companion names. Only a name that starts like one of them is kept. */
const PRACTICE_PREFIXES = ["Classic shots - ", "Copilot shots - ", "Lab screenshots - "];

/** A practice agent's name, for the owner to clean up. The companion builds it from the lab's title, so it carries the matrix label; any other shape is not recorded. */
export function safePracticeName(value) {
  const text = scrub(value, 80);
  return PRACTICE_PREFIXES.some((prefix) => text.startsWith(prefix)) && !/\[(?:email|id|address|host|secret|token)\]/.test(text) ? text : null;
}
