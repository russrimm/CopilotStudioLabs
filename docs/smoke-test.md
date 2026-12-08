# Smoke test for a running portal

One command that answers "is this portal healthy, and is it locked down?" for a portal on this computer or one that was
just deployed. It changes nothing, needs no secret and no package.

```powershell
node scripts/smoke-portal.mjs http://127.0.0.1:3005                       # your own computer
node scripts/smoke-portal.mjs $fqdn --sign-in require --wait 120         # right after azd deploy
npm run smoke -- $fqdn --sign-in require --wait 120                       # the same, through npm
```

Exit code 0 means nothing failed (warnings and skips are fine), 1 means a check failed, 2 means the command was called
wrongly. `--json` prints a report a script can read.

## When to run it

- After every `azd deploy` or `azd provision`. A new revision takes one to two minutes to start; `--wait 120` keeps trying
  `/healthz` until it answers, so you can run it straight away.
- After changing sign-in settings. It is the quickest proof that the portal refuses a stranger (the open-portal problem the
  sign-in runbook exists to prevent).
- On GitHub: the **Smoke test** workflow starts the portal on a runner (open, then with the Container Apps sign-in mode) and
  checks both; it builds `portal/Dockerfile` and checks the image too. To check a deployed portal from GitHub, open Actions,
  **Smoke test**, **Run workflow**, and give the address (nothing secret is needed, because the checks are anonymous).

## What it checks

| Check | What it proves | If it fails |
|-------|----------------|-------------|
| The portal answers | `/healthz` answers 200 with status ok | The revision did not start or is unhealthy. Look at the container log (`az containerapp logs show`). Run again with `--wait` if it was just deployed. |
| Storage is writable | Saved labs can be written, and the copy to Azure Blob storage is healthy and loaded | New labs would be lost on a restart. See [`data-protection-and-recovery.md`](data-protection-and-recovery.md). A warning means the saved labs are still loading: wait and run again. |
| Sign-in is enforced | An anonymous caller cannot read `/api/labs`: it gets 401, 403, or a redirect to the Microsoft sign-in page | The portal is open to anyone who has its address. Follow [`portal-sign-in-runbook.md`](portal-sign-in-runbook.md). With `--sign-in open` (or for an address on this computer) an open portal is reported as a warning, not a failure. |
| Sign-in mode | `/api/me` does not say sign-in is off | The same cause: the portal was started with `PORTAL_AUTH_DISABLED=true`. |
| Administrator areas are closed to a stranger | An anonymous caller does not get data from `/api/provision/resources` | The administrator gate is not in front of the Azure and Power Platform routes. |
| The companion routes ask for a token | `POST /api/capture/companion/heartbeat` without a token answers 401 or 403 | Those routes skip the portal sign-in on purpose (they use a device token), so they must refuse a caller without one. |
| The page loads | `/` answers 200 as a page whose title contains the product name (`--title` changes the text) | A wrong image or an error page is being served. |
| Security headers are present | Frame protection, no sniffing, referrer policy, and (over https) transport security are set, and the framework name is not announced | A proxy or a code change removed a header. |
| Answers are compressed | The page is sent as Brotli or gzip | A warning only: a proxy may be removing it, or `PORTAL_COMPRESSION=off` is set. The page is slow on a real connection without it. |
| Scripts load and can be revalidated | `/app.js` loads and a repeat request with its `ETag` answers 304 | A warning when the repeat is not a 304: every visit downloads the script again. |
| Errors do not leak paths or stacks | A path outside the labs and a broken request body are refused in one plain sentence, with no file path or stack | A change started returning raw errors. See `lib/server-errors.js`. |

Behind the platform sign-in an anonymous caller cannot see the page. Those checks then say **skip** (they are not failures).
To check them too, copy your `AppServiceAuthSession` cookie as described in the sign-in runbook and pass it with
`--header "Cookie: AppServiceAuthSession=<value>"`; it is sent only for the page checks, never for the sign-in checks. Treat the
cookie like a password.

## What it does not do

- It does not sign in, so it cannot prove that a signed-in person can use the portal; open the page once in a browser for that.
- It does not build a lab (that writes data). A build is covered by the test suite.
- It does not check the Local Capture Companion beyond the fact that its routes ask for a token.

## Adding a check

Checks are plain steps in `runSmoke` in `scripts/smoke-portal.mjs`, each ending in `add(name, "pass" | "fail" | "warn" | "skip",
detail)`. Add one test for it in `portal/test/smoke-portal.test.js`: the real portal is started there, and stub servers stand in
for the broken ones.
