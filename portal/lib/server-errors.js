/**
 * Server errors the caller can read.
 *
 * A route that fails with an unexpected exception used to answer `{ error: err.message }`, which can carry a file path, a
 * command's error output, or a library's text. Now the caller gets one plain sentence and a short request id; the detail
 * goes to the server log under the same id, so the person who runs the portal can find it.
 *
 * `installServerErrorMask(app)` does this for every JSON answer with status 500 that the routes send, so a new route cannot
 * forget. A route whose 500 message is already plain and written for people marks it with `res.locals.plainError = true`.
 */

import { randomBytes } from "node:crypto";

export function newRequestId() {
  return randomBytes(4).toString("hex");
}

export function plainServerError(requestId) {
  return `Something went wrong on the server. Try again, and if it keeps happening, give the person who runs this portal the request id ${requestId}.`;
}

function pathOf(req) {
  return String(req.originalUrl || req.url || "").split("?")[0];
}

/** Log the detail of a failure under a new request id and return the id. */
export function logServerError(req, err, { log = console.error } = {}) {
  const requestId = newRequestId();
  const detail = err instanceof Error ? err.stack || err.message : String(err);
  log(`[${requestId}] ${req.method} ${pathOf(req)} failed: ${detail}`);
  return requestId;
}

/** Answer a failure with the plain sentence and the request id (JSON, or plain text for a page link). */
export function sendServerError(req, res, err, { text = false, log } = {}) {
  const requestId = logServerError(req, err, { log });
  if (res.headersSent) return undefined;
  res.status(500);
  if (text) return res.type("text/plain").send(plainServerError(requestId));
  res.locals.plainError = true;
  return res.json({ error: plainServerError(requestId), requestId });
}

/** Mask the message of every 500 JSON answer, and answer an error nobody handled the same way. */
export function installServerErrorMask(app, { log = console.error } = {}) {
  app.use((req, res, next) => {
    const send = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode === 500 && !res.locals.plainError && body && typeof body === "object" && !Array.isArray(body) && typeof body.error === "string") {
        const requestId = newRequestId();
        log(`[${requestId}] ${req.method} ${pathOf(req)} answered 500: ${body.error}`);
        return send({ ...body, error: plainServerError(requestId), requestId });
      }
      return send(body);
    };
    next();
  });
}

/** The last error handler: whatever reached it gets the plain answer, never a stack trace. */
export function serverErrorHandler({ log } = {}) {
  return (err, req, res, next) => {
    if (res.headersSent) return next(err);
    return sendServerError(req, res, err, { log });
  };
}
