// Command-line arguments for the matrix runner. Settings that belong to the owner's tenant (names, addresses, the portal caller id) are read
// from environment variables and never from the command line, so they stay out of shell history and process listings.

export const HELP = `Capture matrix: measure how often Screenshot Center captures succeed across realistic lab selections.

Usage
  node tools/capture-matrix/run.mjs [options]
  node tools/capture-matrix/run.mjs cleanup --out <folder> [--yes]

Options
  --portal <url>          The portal to use (default http://127.0.0.1:3005). Only a portal on this computer unless --allow-remote.
  --plan <name|file>      quick (about 10 combinations, about 90 minutes) or full (about 28), or the path of a plan file. Default quick.
  --out <folder>          Where results.json, report.md, and run.log go. Default capture-matrix-results/<plan>-<date and time>.
  --dry                   Build the labs and read each one's dry plan, but queue no capture and need no companion.
  --plan-only             Only read the portal's topic lists and print what each combination would select. Builds nothing.
  --only <ids>            Comma-separated combination ids to run.
  --resume                Skip combinations an earlier run in --out already finished. Needs --out.
  --max-minutes <n>       Stop cleanly after this many minutes (the running job is canceled after its current slot).
  --label <text>          Prefix of the labs the run builds. Default "Matrix test".
  --retake-failed         After each combination, queue its failed slots once more and record whether they recover.
  --learn                 No longer needed: the portal always builds labs from Microsoft Learn (accepted so old command lines still work).
  --poll-seconds <n>      How often to read the job (default 3).
  --job-timeout-minutes <n>  Longest one capture job may take before it is canceled (default: worked out from the slot count).
  --allow-remote          Allow a portal that is not on this computer.
  --yes                   With cleanup: really delete the labs (without it, cleanup only lists them).
  --help                  This text.

Environment (names and addresses of the owner's tenant; never printed or saved)
  CAPTURE_MATRIX_CLIENT_ID             The portal's private caller id of the browser the companion was paired from.
  CAPTURE_MATRIX_AGENT_NAME            An existing Copilot Studio agent's exact name (for combinations that use your own agent).
  CAPTURE_MATRIX_AGENT_URL             An existing Copilot Studio agent's address (used instead of the name when set).
  CAPTURE_MATRIX_SHAREPOINT_SITE_URL   A SharePoint site address (for SharePoint AI labs).
  CAPTURE_MATRIX_FOUNDRY_URL           A Foundry project address.
  CAPTURE_MATRIX_POWER_PLATFORM_URL    A Power Platform environment address.
  CAPTURE_MATRIX_M365_ADMIN_URL        A Microsoft 365 admin center address.
  CAPTURE_MATRIX_AGENT_BUILDER_NAME    The Agent Builder agent's exact name.

Exit codes: 0 finished (PASS or not measured), 2 finished with a FAIL verdict, 1 error or bad arguments, 130 interrupted.
`;

const VALUE_FLAGS = new Set(["portal", "plan", "out", "only", "max-minutes", "label", "poll-seconds", "job-timeout-minutes"]);
const BOOLEAN_FLAGS = new Set(["dry", "plan-only", "resume", "retake-failed", "learn", "allow-remote", "yes", "help"]);

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "UsageError";
  }
}

/** @returns {{command: "run"|"cleanup", options: object}} */
export function parseArgs(argv = []) {
  const options = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const [rawName, inline] = arg.slice(2).split(/=(.*)/s, 2);
    const name = rawName.trim();
    if (BOOLEAN_FLAGS.has(name)) {
      if (inline !== undefined) throw new UsageError(`--${name} does not take a value.`);
      options[name] = true;
    } else if (VALUE_FLAGS.has(name)) {
      let value = inline;
      if (value === undefined) {
        value = argv[i + 1];
        i += 1;
      }
      if (value === undefined || String(value).startsWith("--")) throw new UsageError(`--${name} needs a value.`);
      options[name] = String(value);
    } else {
      throw new UsageError(`Unknown option --${name.slice(0, 40)}. Use --help to see the options.`);
    }
  }
  const command = positional[0] === "cleanup" ? "cleanup" : "run";
  if (positional.length > (command === "cleanup" ? 1 : 0)) throw new UsageError(`Unexpected argument "${positional.find((p) => p !== "cleanup").slice(0, 40)}".`);
  const number = (name, { min, max }) => {
    if (options[name] === undefined) return undefined;
    const value = Number(options[name]);
    if (!Number.isFinite(value) || value < min || value > max) throw new UsageError(`--${name} must be a number from ${min} to ${max}.`);
    return value;
  };
  const parsed = {
    help: options.help === true,
    portal: options.portal || "http://127.0.0.1:3005",
    plan: options.plan || "quick",
    out: options.out || null,
    dry: options.dry === true,
    planOnly: options["plan-only"] === true,
    only: options.only ? options.only.split(",").map((s) => s.trim()).filter(Boolean) : null,
    resume: options.resume === true,
    maxMinutes: number("max-minutes", { min: 1, max: 24 * 60 }) ?? null,
    label: String(options.label || "Matrix test").trim().slice(0, 60),
    retakeFailed: options["retake-failed"] === true,
    learn: options.learn === true,
    pollSeconds: number("poll-seconds", { min: 1, max: 60 }) ?? 3,
    jobTimeoutMinutes: number("job-timeout-minutes", { min: 1, max: 240 }) ?? null,
    allowRemote: options["allow-remote"] === true,
    yes: options.yes === true,
  };
  if (!parsed.label) throw new UsageError("--label cannot be empty.");
  if (parsed.dry && parsed.planOnly) throw new UsageError("Use --dry or --plan-only, not both.");
  if (command === "run" && parsed.resume && !parsed.out) throw new UsageError("--resume needs --out, the folder of the run to continue.");
  if (command === "cleanup" && !parsed.out) throw new UsageError("cleanup needs --out, the folder of the run whose labs to remove.");
  return { command, options: parsed };
}

/** The owner's tenant settings, from the environment (held in memory only). */
export function tenantFromEnv(env = process.env) {
  const pick = (name) => (typeof env[name] === "string" && env[name].trim() ? env[name].trim() : "");
  return {
    clientId: pick("CAPTURE_MATRIX_CLIENT_ID"),
    agentName: pick("CAPTURE_MATRIX_AGENT_NAME"),
    agentUrl: pick("CAPTURE_MATRIX_AGENT_URL"),
    sharepointSiteUrl: pick("CAPTURE_MATRIX_SHAREPOINT_SITE_URL"),
    foundryUrl: pick("CAPTURE_MATRIX_FOUNDRY_URL"),
    powerPlatformUrl: pick("CAPTURE_MATRIX_POWER_PLATFORM_URL"),
    m365AdminUrl: pick("CAPTURE_MATRIX_M365_ADMIN_URL"),
    agentBuilderName: pick("CAPTURE_MATRIX_AGENT_BUILDER_NAME"),
  };
}
