/**
 * Who started a capture, as far as the portal can tell.
 *
 * With sign-in on, the owner is the signed-in person. With sign-in off (the demo default) the owner is the browser's
 * private client id (see ../concurrency/visitor.js). Both are stored only as a one-way key ("u-" or "c-" and 32 hex
 * characters), never as the id or the person, and the key is never sent back to a browser. A caller with neither gets no
 * owner (null).
 *
 * `ownerOf(req)` is the ONE place the owner key of a request comes from: anything that needs "whose is this?" calls it, so
 * a new way to tell people apart (a sign-in header, a session) is added here and nowhere else.
 *
 * The rule for computers (see `canServe`): no owner means no service across owners. A computer paired by a person works for that
 * person's captures only; a computer paired with no owner works for captures with no owner only; and nobody lists or
 * disconnects another owner's computers. The one exception is a computer paired before owners existed (see pairing.js): it is
 * adopted by the first person who uses the portal from this same computer.
 *
 * An owner separates people's captures and stops them colliding. Behind sign-in it is the person; with sign-in off, anyone can
 * send any client id, so there it only keeps honest users apart.
 */

import { createHash } from "node:crypto";

import { clientOwnerKey, readClientId, signedInIdentity } from "../concurrency/visitor.js";

const OWNER_KEY_RE = /^[cu]-[a-f0-9]{32}$/;
const CLIENT_ID_RE = /^[A-Za-z0-9_-]{22,64}$/;
const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
// A request that went through a proxy or a sign-in front door is not from this computer, even when the proxy runs on it.
const FORWARDING_HEADERS = ["x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "forwarded", "x-real-ip", "x-ms-client-principal", "x-ms-client-principal-id", "x-ms-client-principal-name"];

/** A key that is safe to store and compare, or null. Old files carry no key at all. */
export function cleanOwnerKey(value) {
  return typeof value === "string" && OWNER_KEY_RE.test(value) ? value : null;
}

/** The owner key of a signed-in person: "u-" and 32 hex characters. */
export function userOwnerKey(identity) {
  return `u-${createHash("sha256").update(`user:${identity}`).digest("hex").slice(0, 32)}`;
}

/** The client id the caller sent: the header, or the `cid` address parameter a progress stream (EventSource) uses because it cannot send headers. */
function callerClientId(req) {
  const fromHeader = readClientId(req);
  if (fromHeader) return fromHeader;
  const query = req?.query?.cid;
  return typeof query === "string" && CLIENT_ID_RE.test(query) ? query : null;
}

/** Who is asking: the signed-in person, else this browser's client id, else nobody (null). The single source of a request's owner key. */
export function ownerOf(req) {
  const person = signedInIdentity(req?.user);
  if (person) return userOwnerKey(person);
  const clientId = callerClientId(req);
  return clientId ? clientOwnerKey(clientId) : null;
}

/**
 * Whether a request comes from the computer that runs the portal: the socket's own address is this computer's loopback address (never a
 * forwarded header), the address in the Host header is a loopback name (a page that rebinds a name to 127.0.0.1 is not this computer's
 * person), and no proxy or sign-in header is present.
 */
export function isLocalRequest(req) {
  if (!LOOPBACK_ADDRESSES.has(String(req?.socket?.remoteAddress || ""))) return false;
  const headers = req?.headers || {};
  if (FORWARDING_HEADERS.some((name) => headers[name] !== undefined)) return false;
  const host = String(headers.host || "").toLowerCase().replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  return LOOPBACK_HOSTS.has(host);
}

/**
 * Whether a computer paired by `deviceOwner` may work for `otherOwner` (a job, or the person asking): only the same owner, and
 * "no owner" counts as an owner of its own: a computer with no owner works for captures with no owner only. A person is never matched
 * with a computer or a capture that has no owner, and the other way round.
 */
export function canServe(deviceOwner, otherOwner) {
  return cleanOwnerKey(deviceOwner) === cleanOwnerKey(otherOwner);
}

/**
 * Whether a capture may be shown to a person asking. Showing is not serving: the capture list is the portal's shared view (a caller with no
 * owner, or a capture with no owner, is shown as before), and it does not give anyone a computer's work.
 */
export function canSee(jobOwner, viewerOwner) {
  const job = cleanOwnerKey(jobOwner);
  const viewer = cleanOwnerKey(viewerOwner);
  return !job || !viewer || job === viewer;
}

/** `true` when both sides have an owner and it is the same one, `false` when they differ, `null` when either side has none. */
export function mineFlag(jobOwner, viewerOwner) {
  const job = cleanOwnerKey(jobOwner);
  const viewer = cleanOwnerKey(viewerOwner);
  if (!job || !viewer) return null;
  return job === viewer;
}

/** Whether two owners are different people: both known and not the same. */
export function differentPeople(a, b) {
  return mineFlag(a, b) === false;
}
