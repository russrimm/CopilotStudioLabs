/**
 * The two guards behind POST /api/email and POST /api/export: the recipient allowlist (so the portal is not a phishing relay)
 * and the replacement sanitizer (so an export cannot be made to carry a link or grow without bound).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  REPLACEMENT_MAX_ENTRIES,
  REPLACEMENT_MAX_KEY_LEN,
  REPLACEMENT_MAX_VALUE_LEN,
  allowedRecipients,
  isRecipientAllowed,
  parseRecipientAllowlist,
  sanitizeReplacements,
} from "../lib/mail-guards.js";

describe("the recipient allowlist", () => {
  const ME = "ada@fabrikam.test";
  const allowed = (addr, list = []) => isRecipientAllowed(addr, ME, list);

  test("an exact address on the list is allowed, and only that address", () => {
    const list = ["alice@contoso.com"];
    assert.equal(allowed("alice@contoso.com", list), true);
    assert.equal(allowed("bob@contoso.com", list), false, "another person at the same company");
    assert.equal(allowed("alice@contoso.com.evil.test", list), false);
    assert.equal(allowed("malice@contoso.com", list), false, "a longer name that ends the same way");
  });

  test('an "@domain" entry allows that domain only', () => {
    const list = ["@contoso.com"];
    assert.equal(allowed("anyone@contoso.com", list), true);
    assert.equal(allowed("x@evilcontoso.com", list), false, "a look-alike domain that ends with the same letters");
    assert.equal(allowed("x@contoso.com.evil.test", list), false, "the domain as the start of a longer one");
    assert.equal(allowed("x@sub.contoso.com", list), false, "a subdomain is a different domain");
    assert.equal(allowed("x@contoso.co", list), false);
  });

  test("yourself is always allowed, even with an empty list, and nobody else is", () => {
    assert.equal(allowed(ME, []), true);
    assert.equal(allowed("ADA@Fabrikam.TEST", []), true, "case does not matter");
    assert.equal(allowed("  ada@fabrikam.test  ", []), true, "surrounding spaces do not matter");
    assert.equal(allowed("grace@fabrikam.test", []), false, "a colleague is not yourself");
    assert.equal(isRecipientAllowed(ME, null, []), false, "no known caller: nothing is allowed by identity");
  });

  test("the list is compared without regard to case", () => {
    assert.equal(allowed("Alice@CONTOSO.com", parseRecipientAllowlist({ EMAIL_RECIPIENT_ALLOWLIST: "ALICE@Contoso.com" })), true);
    assert.equal(allowed("Someone@CONTOSO.com", parseRecipientAllowlist({ EMAIL_RECIPIENT_ALLOWLIST: "@Contoso.COM" })), true);
  });

  test("a malformed address is refused, even when it ends the way an entry does or is the caller's own", () => {
    const list = ["@contoso.com", "alice@contoso.com"];
    for (const bad of [
      "",
      "   ",
      "alice",
      "alice@",
      "@contoso.com",
      "alice@contoso",
      "alice contoso@contoso.com",
      "alice@contoso.com, bob@evil.test",
      "alice@contoso.com;bob@evil.test",
      "a@b@contoso.com",
      "Alice <alice@contoso.com>",
      "alice@contoso.com\r\nBcc: bob@evil.test",
    ]) {
      assert.equal(allowed(bad, list), false, JSON.stringify(bad));
    }
    for (const notText of [undefined, null, 5, {}, ["alice@contoso.com"]]) {
      assert.equal(allowed(notText, list), false, String(notText));
    }
    assert.equal(isRecipientAllowed("localhost", "localhost", []), false, "not even the caller's own, if it is not an address");
  });

  test("no list and no entry allows nobody but yourself", () => {
    assert.equal(allowed("alice@contoso.com", []), false);
  });

  test("parseRecipientAllowlist trims, lower-cases and drops empty entries", () => {
    assert.deepEqual(parseRecipientAllowlist({ EMAIL_RECIPIENT_ALLOWLIST: " Alice@Contoso.com ,, @Fabrikam.test ,  " }), ["alice@contoso.com", "@fabrikam.test"]);
    assert.deepEqual(parseRecipientAllowlist({}), []);
    assert.deepEqual(parseRecipientAllowlist({ EMAIL_RECIPIENT_ALLOWLIST: "" }), []);
  });

  test("allowedRecipients keeps only the allowed addresses, and sends the form that was judged (no surrounding spaces)", () => {
    const list = ["@contoso.com"];
    assert.deepEqual(
      allowedRecipients([" alice@contoso.com ", "x@evilcontoso.com", ME, "alice@contoso.com\r\n", 7], ME, list),
      ["alice@contoso.com", ME, "alice@contoso.com"],
    );
    assert.deepEqual(allowedRecipients(["x@evil.test"], ME, list), []);
  });
});

describe("sanitizeReplacements", () => {
  const refuses = (value, pattern) => assert.throws(() => sanitizeReplacements(value), pattern);

  test("nothing, or a plain object of short text, is accepted and returned as it is", () => {
    assert.deepEqual(sanitizeReplacements(undefined), {});
    assert.deepEqual(sanitizeReplacements(null), {});
    assert.deepEqual(sanitizeReplacements({}), {});
    assert.deepEqual(
      sanitizeReplacements({ "Contoso Ltd": "Contoso Inc.", "version 1": "v2.0", Region: "East US 2", "{{name}}": "Dr. Ada Lovelace" }),
      { "Contoso Ltd": "Contoso Inc.", "version 1": "v2.0", Region: "East US 2", "{{name}}": "Dr. Ada Lovelace" },
    );
  });

  test("anything that is not an object of string pairs is refused", () => {
    refuses("replace", /must be an object/);
    refuses(7, /must be an object/);
    refuses(["a", "b"], /must be an object/);
    refuses({ a: 1 }, /both be strings/);
    refuses({ a: null }, /both be strings/);
    refuses({ a: { b: "c" } }, /both be strings/);
  });

  test("a value with a URL is refused: a scheme, www, or a bare domain", () => {
    for (const value of ["https://evil.test/login", "http://evil.test", "HTTPS://EVIL.TEST", "see www.evil.test", "www.evil", "evil.com", "visit evil.com today", "evil.com/path", "sub.evil.co.uk", "mail me at x@evil.org", "Contoso.Inc"]) {
      refuses({ link: value }, /may not contain URLs or bare domains/);
    }
  });

  test("a value that only looks a little like a domain is accepted", () => {
    for (const value of ["Contoso Inc.", "v2.0", "3.14", "e.g.", "Dr. Smith", "Inc.", "a.b", "Ltd."]) {
      assert.deepEqual(sanitizeReplacements({ k: value }), { k: value }, value);
    }
  });

  test("the key and value lengths are capped", () => {
    const longestKey = `k${"x".repeat(REPLACEMENT_MAX_KEY_LEN - 1)}`;
    assert.deepEqual(Object.keys(sanitizeReplacements({ [longestKey]: "ok" })), [longestKey]);
    refuses({ [`k${"x".repeat(REPLACEMENT_MAX_KEY_LEN)}`]: "ok" }, /keys must be 1/);
    refuses({ "": "ok" }, /keys must be 1/);
    assert.equal(sanitizeReplacements({ k: "a".repeat(REPLACEMENT_MAX_VALUE_LEN) }).k.length, REPLACEMENT_MAX_VALUE_LEN);
    refuses({ k: "a".repeat(REPLACEMENT_MAX_VALUE_LEN + 1) }, /values must be at most/);
    assert.deepEqual(sanitizeReplacements({ k: "" }), { k: "" }, "an empty value (delete the text) is allowed");
  });

  test("the number of entries is capped", () => {
    const entries = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`key${i}`, `value${i}`]));
    assert.equal(Object.keys(sanitizeReplacements(entries(REPLACEMENT_MAX_ENTRIES))).length, REPLACEMENT_MAX_ENTRIES);
    refuses(entries(REPLACEMENT_MAX_ENTRIES + 1), /at most 32 entries/);
  });
});
