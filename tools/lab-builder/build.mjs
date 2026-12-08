#!/usr/bin/env node
/**
 * Dynamic Microsoft Training and Lab Generator — Custom Lab Builder CLI.
 *
 * Builds a custom, Microsoft Learn-grounded hands-on lab across all 6 Microsoft AI
 * products without needing the portal or any authentication.
 *
 *   node tools/lab-builder/build.mjs --list
 *   node tools/lab-builder/build.mjs --products copilot-studio --industry retail \
 *        --departments customer-service --features knowledge-sharepoint,connector-tools,adaptive-cards
 *   node tools/lab-builder/build.mjs --products ai-foundry --industry manufacturing \
 *        --departments it-operations --roles developer --features fdy-orient-foundry
 *   node tools/lab-builder/build.mjs --interactive
 */

import path from "node:path";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const LIB = path.join(REPO_ROOT, "portal", "lib");

const { getFeaturesByCategory, getFeature, getFeatures, getHarnesses } = await import(
  pathToFileURL(path.join(LIB, "lab-builder", "catalog.js")).href
);
const { getProducts, productOf } = await import(
  pathToFileURL(path.join(LIB, "lab-builder", "products.js")).href
);
const { generateLab, OUTPUT_ROOT } = await import(
  pathToFileURL(path.join(LIB, "lab-builder", "generator.js")).href
);
const { normalizeDecisions } = await import(
  pathToFileURL(path.join(LIB, "lab-builder", "blockers.js")).href
);
const { learnLookupsEnabled, learnSwitchNotice } = await import(
  pathToFileURL(path.join(LIB, "lab-builder", "learn-switch.js")).href
);
const { formatQaReport } = await import(pathToFileURL(path.join(LIB, "lab-builder", "qa.js")).href);
const { detectProvider } = await import(pathToFileURL(path.join(LIB, "lab-builder", "llm.js")).href);
const { getIndustries, getDepartments, getRoles } = await import(
  pathToFileURL(path.join(LIB, "scenarios.js")).href
);

/** Exit codes, so CI can tell "needs a human" from "produced something broken". */
const EXIT = { OK: 0, VALIDATION_FAILED: 1, DECISION_REQUIRED: 2, CANCELED: 3 };

function parseArgs(argv) {
  const args = {};
  const set = (key, value) => {
    // Repeatable flags (--decide) accumulate instead of overwriting.
    if (key in args) args[key] = [].concat(args[key], value);
    else args[key] = value;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const eq = token.indexOf("=");
    if (eq > -1) {
      set(token.slice(2, eq), token.slice(eq + 1));
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        set(token.slice(2), next);
        i += 1;
      } else {
        set(token.slice(2), true);
      }
    }
  }
  return args;
}

/** Wrap prose to a readable width so long consequences stay legible. */
function wrap(text, indent = 0, width = 78) {
  const pad = " ".repeat(indent);
  const lines = [];
  let line = "";
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    if (line && (line + " " + word).length > width - indent) {
      lines.push(pad + line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(pad + line);
  return lines.join("\n");
}

function list(csv) {
  return String(csv || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function printCatalog() {
  const products = getProducts();
  const categories = getFeaturesByCategory();

  console.log("\nDynamic Microsoft Training and Lab Generator — Custom Lab Builder CLI\n");

  console.log("Products");
  for (const product of products) {
    const meta = product.hasHarnesses ? " (supports harnesses)" : "";
    console.log(`  ${product.id.padEnd(26)} ${product.name}${meta}`);
  }

  const harnesses = getHarnesses();
  if (harnesses.length) {
    console.log("\nHarnesses");
    for (const harness of harnesses) {
      console.log(`  ${harness.id.padEnd(26)} ${harness.name}`);
    }
  }

  console.log("\nIndustries");
  for (const industry of getIndustries()) console.log(`  ${industry.id.padEnd(26)} ${industry.name}`);

  console.log("\nDepartments");
  for (const dept of getDepartments()) console.log(`  ${dept.id.padEnd(26)} ${dept.name}`);

  console.log("\nRoles");
  for (const role of getRoles()) console.log(`  ${role.id.padEnd(26)} ${role.name}`);

  console.log("\nCapabilities by Product");
  for (const product of products) {
    const productCategories = categories
      .map((cat) => ({
        ...cat,
        features: cat.features.filter((f) => productOf(f) === product.id),
      }))
      .filter((cat) => cat.features.length > 0);
    const total = productCategories.reduce((sum, cat) => sum + cat.features.length, 0);
    console.log(`\n  ${product.name} (${product.id}) — ${total} capabilities`);
    for (const category of productCategories) {
      const heading = [category.icon, category.name].filter(Boolean).join(" ");
      console.log(`\n    ${heading}`);
      for (const feature of category.features) {
        const harness = (feature.harness || []).map((h) => (h === "microsoft-copilot" ? "mc" : "std")).join("+");
        const flags = [`L${feature.level}`, `${feature.minutes}m`, harness, feature.availability || "", feature.core ? "core" : ""]
          .filter(Boolean)
          .join(" ");
        console.log(`      ${feature.id.padEnd(32)} ${String(flags).padEnd(22)} ${feature.name}`);
      }
    }
  }
  console.log("");
}

function help() {
  console.log(`
Dynamic Microsoft Training and Lab Generator — Custom Lab Builder CLI

Builds custom, Microsoft Learn-grounded hands-on labs across Microsoft Copilot Studio,
Microsoft Foundry, Microsoft Agent 365 & M365 Admin Governance, Power Platform AI &
Agent Flows, Azure AI Services & Enterprise Search, and Microsoft 365 Copilot Extensibility.

Usage:
  node tools/lab-builder/build.mjs [flags]

Flags:
  --list                    Show products, industries, departments, roles, and capabilities, then exit.
  --interactive             Answer prompts instead of passing flags.
  --products <a,b>          Comma-separated product ids (default: inferred from --features).
  --industry <id>           Industry id (see --list).
  --departments <a,b>       Comma-separated department ids (see --list).
  --roles <a,b>             Comma-separated role ids.
  --harnesses <a,b>         Comma-separated harness ids for harness-aware products (for example standard,microsoft-copilot).
  --both-harnesses          Cover two harnesses one after another in one lab (default order: standard, then
                            microsoft-copilot; --harnesses a,b sets the order). Shared topics are taught once.
  --levels <100,200,300>    Comma-separated target levels (100, 200, 300).
  --features <a,b>          Comma-separated capability/feature ids (required unless interactive).
  --exclude-subtopics <a,b> Comma-separated sub-topic ids to leave out. Every sub-topic of a Microsoft Learn
                            topic is included unless it is named here; an unknown id is an error.
                            See tools/lab-builder/export-topics.mjs for the ids.
  --time <minutes>          Preferred length in minutes. Guidance only: no module is removed; longer labs get a split suggestion.
  --title "<text>"          Override the generated lab title.
  --agent-name "<text>"     Override the scenario deliverable or agent name.
  --out <dir>               Output directory (default: generated-labs/).
  --no-learn                Removed. Labs are always built from Microsoft Learn. For an offline demo or a test, set the
                            environment variable LAB_BUILDER_LEARN=off (the curated links and steps are used).
  --no-llm                  Skip LLM enrichment even if credentials are present.
  --ai-model <id>           Optional AI writing with the GitHub Copilot SDK, using this PC's own Copilot sign-in.
                            The model rewords the lab text and decks for your audience; steps, interface names and
                            facts stay as written, and every reworded passage is checked against the original.
                            Run --ai-list-models to see the ids you can use. Nothing is sent without this flag.
                            Each prompt counts against your Copilot allowance; the build prints how many it used.
                            Set AI_CACHE_DIR to a folder to keep reworded passages between builds, so a rebuild of the
                            same lab with the same model makes no new calls.
  --ai-scope <a,b>          What AI writes: lab, training, labday (default: all three).
  --ai-list-models          Print the models available to you and exit (uses your Copilot sign-in). The
                            recommended model is listed first.
  --synthesize-steps <a,b>  Opt in: have the language model write these modules'
                            steps from their Learn pages ("all" for every module).
                            Steps are kept only if each one verifies against the
                            page; anything that fails falls back to the default.
  --core                    Also add the level 100 foundation modules. Off by default: only the
                            features you list are built (plus the prerequisites they need).
  --decide <code>=<option>  Pre-answer a build blocker. Repeatable.
  --non-interactive         Never prompt; report blockers and exit 2 instead.
  --dry-run                 Print the plan and exit without writing files.
  --help                    Show this message.

Exit codes:
  0  the lab was built and passed validation
  1  bad input, or the generated lab failed validation
  2  the build stopped for a decision and none was supplied (see --decide)
  3  a decision canceled the build

When the builder hits something that would quietly degrade the lab — Microsoft
Learn unreachable, a module with no documentation results, a vendor page that
could not be read, model passages that failed — it stops before writing
anything and asks. On a terminal it prompts;
piped or with --non-interactive it prints the exact --decide flag for each
option and exits 2, so CI can never produce a degraded lab by accident.

The lab builder grounds every module against the public Microsoft Learn MCP
server (no sign-in required), and reads the vendor specifications some modules
cite (Model Context Protocol, A2A, OpenAPI) from the catalog's allowlisted hosts.
If AZURE_OPENAI_* or GITHUB_TOKEN are set, it
also drafts scenario-specific narrative; otherwise it composes deterministically.
For Azure OpenAI resources with key auth disabled, set AZURE_OPENAI_AD_TOKEN to a
Microsoft Entra access token instead of AZURE_OPENAI_API_KEY.
`);
}

/** Print every unresolved blocker with the flag that answers it, for CI. */
function reportBlockers(blockers) {
  console.error(`\n${"=".repeat(78)}`);
  console.error(`BUILD STOPPED — ${blockers.length} decision(s) needed. Nothing was written.`);
  console.error("=".repeat(78));

  for (const blocker of blockers) {
    console.error(`\n[${blocker.code}] ${blocker.title}\n`);
    console.error(wrap(blocker.consequence, 2));
    console.error("\n  Resolve it by re-running with one of:\n");
    for (const option of blocker.options) {
      console.error(`    ${option.cliFlag}${option.recommended ? "   (recommended)" : ""}`);
      console.error(`${wrap(option.label + " — " + option.tradeoff, 8)}\n`);
    }
  }
}

/** Ask a human about each blocker. Nothing has been written at this point. */
async function promptForBlockers(blockers) {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  // If input closes mid-prompt (Ctrl+D, or a pipe that ran dry) rl.question
  // would never settle and the process would hang, so treat it as a cancel.
  const closed = new AbortController();
  rl.once("close", () => closed.abort());

  const chosen = {};
  try {
    for (const blocker of blockers) {
      console.log(`\n${"=".repeat(78)}`);
      console.log(`BUILD PAUSED — ${blocker.title}  [${blocker.code}]`);
      console.log("=".repeat(78));
      console.log(`\n${wrap(blocker.consequence)}\n`);
      console.log("Your options:\n");

      blocker.options.forEach((option, index) => {
        console.log(`  ${index + 1}. ${option.label}${option.recommended ? "   (recommended)" : ""}`);
        console.log(`${wrap(option.tradeoff, 5)}\n`);
      });

      const recommended = blocker.options.findIndex((option) => option.recommended) + 1;
      const fallback = recommended > 0 ? recommended : 1;
      for (;;) {
        let answer;
        try {
          answer = (await rl.question(`Choose 1-${blocker.options.length} [${fallback}]: `, {
            signal: closed.signal,
          })).trim();
        } catch {
          console.log("\n  Input closed before a decision was made. Canceling the build.");
          chosen[blocker.code] = "cancel";
          return chosen;
        }

        const option = blocker.options[(answer === "" ? fallback : Number(answer)) - 1];
        if (option) {
          chosen[blocker.code] = option.id;
          console.log(`  → ${option.label}\n`);
          break;
        }
        console.log("  Enter one of the numbers listed above.");
      }
    }
  } finally {
    rl.close();
  }
  return chosen;
}

async function interactive() {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    const products = getProducts();
    console.log("\nProducts:");
    products.forEach((p, n) => console.log(`  ${n + 1}. ${p.name} (${p.id})`));
    const productAnswer = (await rl.question("\nProduct ids or numbers, comma-separated (Enter to skip): ")).trim();
    const chosenProducts = list(productAnswer)
      .map((token) => products[Number(token) - 1]?.id || products.find((p) => p.id === token)?.id)
      .filter(Boolean);

    const industries = getIndustries();
    console.log("\nIndustries:");
    industries.forEach((i, n) => console.log(`  ${n + 1}. ${i.name} (${i.id})`));
    const industryAnswer = (await rl.question("\nIndustry number or id (Enter to skip): ")).trim();
    const industry =
      industries[Number(industryAnswer) - 1]?.id || industries.find((i) => i.id === industryAnswer)?.id || undefined;

    const departments = getDepartments();
    console.log("\nDepartments:");
    departments.forEach((d, n) => console.log(`  ${n + 1}. ${d.name} (${d.id})`));
    const deptAnswer = (await rl.question("\nDepartment ids or numbers, comma-separated (Enter to skip): ")).trim();
    const chosenDepartments = list(deptAnswer)
      .map((token) => departments[Number(token) - 1]?.id || departments.find((d) => d.id === token)?.id)
      .filter(Boolean);

    const roles = getRoles();
    console.log("\nRoles:");
    roles.forEach((r, n) => console.log(`  ${n + 1}. ${r.name} (${r.id})`));
    const roleAnswer = (await rl.question("\nRole ids or numbers, comma-separated (Enter to skip): ")).trim();
    const chosenRoles = list(roleAnswer)
      .map((token) => roles[Number(token) - 1]?.id || roles.find((r) => r.id === token)?.id)
      .filter(Boolean);

    const visibleProducts = chosenProducts.length
      ? products.filter((p) => chosenProducts.includes(p.id))
      : products;
    const categories = getFeaturesByCategory();
    console.log("\nCapabilities:");
    for (const product of visibleProducts) {
      const prodCats = categories
        .map((cat) => ({ ...cat, features: cat.features.filter((f) => productOf(f) === product.id) }))
        .filter((cat) => cat.features.length > 0);
      if (!prodCats.length) continue;
      console.log(`\n  ${product.name} (${product.id})`);
      for (const category of prodCats) {
        console.log(`    ${category.name}`);
        for (const f of category.features) {
          console.log(`      ${f.id.padEnd(30)} ${f.name} (${f.minutes}m, L${f.level})`);
        }
      }
    }
    const featureAnswer = (await rl.question("\nCapability/feature ids, comma-separated: ")).trim();
    const features = list(featureAnswer).filter((id) => getFeature(id));
    if (!features.length) throw new Error("No valid feature ids were entered.");

    const timeAnswer = (await rl.question("Preferred lab length in minutes, guidance only (Enter to skip): ")).trim();

    return {
      products: chosenProducts.length ? chosenProducts : undefined,
      industry,
      departments: chosenDepartments,
      roles: chosenRoles,
      features,
      targetMinutes: timeAnswer ? Number(timeAnswer) : undefined,
    };
  } finally {
    rl.close();
  }
}

const args = parseArgs(process.argv.slice(2));

if (args.help) {
  help();
  process.exit(0);
}
if (args.list) {
  printCatalog();
  process.exit(0);
}
if (args["no-learn"]) {
  console.error("Error: --no-learn was removed. Labs are always built from Microsoft Learn.\nFor an offline demo or a test, set the environment variable LAB_BUILDER_LEARN=off and run the command again.");
  process.exit(EXIT.VALIDATION_FAILED);
}
{
  const notice = learnSwitchNotice();
  if (notice) console.warn(notice);
}

let request;
if (args.interactive) {
  request = await interactive();
} else {
  const features = list(args.features);
  if (!features.length) {
    console.error("Error: --features is required. Run with --list to see available feature ids.\n");
    help();
    process.exit(1);
  }
  const unknown = features.filter((id) => !getFeature(id));
  if (unknown.length) {
    console.error(`Error: unknown feature id(s): ${unknown.join(", ")}`);
    console.error(`Valid ids: ${getFeatures().map((f) => f.id).join(", ")}`);
    process.exit(1);
  }
  const products = args.products !== undefined ? list(args.products) : undefined;
  const departments = args.departments !== undefined ? list(args.departments) : undefined;
  const harnesses = args.harnesses !== undefined ? list(args.harnesses) : undefined;
  let levels;
  if (args.levels !== undefined) {
    const rawLevels = list(args.levels);
    levels = rawLevels.map((value) => Number(value));
    if (!levels.length || levels.some((n) => ![100, 200, 300].includes(n))) {
      console.error("Error: --levels expects comma-separated values from 100, 200, 300.");
      process.exit(EXIT.VALIDATION_FAILED);
    }
  }
  request = {
    products,
    industry: typeof args.industry === "string" ? args.industry : undefined,
    departments,
    roles: list(args.roles),
    harnesses,
    harnessMode: args["both-harnesses"] === true ? "both" : undefined,
    levels,
    features,
    excludedSubtopics: args["exclude-subtopics"] !== undefined ? list(args["exclude-subtopics"]) : undefined,
    targetMinutes: args.time ? Number(args.time) : undefined,
    title: typeof args.title === "string" ? args.title : undefined,
    agentName: typeof args["agent-name"] === "string" ? args["agent-name"] : undefined,
    includeCore: args.core === true && !args["no-core"],
  };
}

let decisions;
try {
  const entries = {};
  for (const entry of [].concat(args.decide || [])) {
    if (typeof entry !== "string") {
      throw new Error("--decide expects <code>=<option>.");
    }
    const eq = entry.indexOf("=");
    if (eq < 1) throw new Error(`--decide expects <code>=<option>, got "${entry}".`);
    entries[entry.slice(0, eq).trim()] = entry.slice(eq + 1).trim();
  }
  decisions = normalizeDecisions(entries);
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(EXIT.VALIDATION_FAILED);
}

// Step synthesis is an explicit request, so a build that cannot honor it is a
// usage error rather than something to degrade around quietly.
let synthesizeSteps;
if (args["synthesize-steps"]) {
  const ids = args["synthesize-steps"] === true ? ["all"] : list(args["synthesize-steps"]);
  const unknown = ids.filter((id) => id !== "all" && !getFeature(id));
  if (!ids.length || unknown.length) {
    console.error(`Error: --synthesize-steps expects feature ids or "all"${unknown.length ? `; unknown: ${unknown.join(", ")}` : ""}.`);
    process.exit(EXIT.VALIDATION_FAILED);
  }
  if (args["no-llm"]) {
    console.error("Error: --synthesize-steps needs a language model, and --no-llm switches it off.");
    process.exit(EXIT.VALIDATION_FAILED);
  }
  if (!learnLookupsEnabled()) {
    console.error("Error: --synthesize-steps writes steps from Microsoft Learn pages, and LAB_BUILDER_LEARN=off skips reading them.");
    process.exit(EXIT.VALIDATION_FAILED);
  }
  const provider = detectProvider();
  if (provider.kind === "none") {
    // `provider.reason` describes the default build ("using deterministic
    // composition"), which is not what happens here, so only name the cause.
    const cause = /LAB_BUILDER_LLM=off/.test(provider.reason || "")
      ? "LAB_BUILDER_LLM=off switches it off"
      : "none is configured";
    console.error(
      `Error: --synthesize-steps needs a language model, and ${cause}. Nothing was built.\n\n` +
        "Configure one of these, then run the command again:\n" +
        "  Azure OpenAI   AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_DEPLOYMENT, and AZURE_OPENAI_API_KEY\n" +
        "                 (or AZURE_OPENAI_AD_TOKEN, for a resource with key auth disabled)\n" +
        "  GitHub Models  GITHUB_TOKEN\n\n" +
        "For example, in PowerShell with an Entra token:\n" +
        '  $env:AZURE_OPENAI_ENDPOINT = "https://<resource>.cognitiveservices.azure.com"\n' +
        '  $env:AZURE_OPENAI_DEPLOYMENT = "<deployment>"\n' +
        "  $env:AZURE_OPENAI_AD_TOKEN = (az account get-access-token --resource https://cognitiveservices.azure.com --query accessToken -o tsv)",
    );
    process.exit(EXIT.VALIDATION_FAILED);
  }
  synthesizeSteps = ids;
}

const canPrompt = Boolean(stdin.isTTY && stdout.isTTY) && !args["non-interactive"];
let prompted = false;
let result;

// Optional AI writing. The command line always runs on this PC, so it uses the local Copilot sign-in and nothing else.
let aiWriter = null;
let aiService = null;
if (args["ai-model"] || args["ai-list-models"]) {
  const { createAi, localRequest } = await import(pathToFileURL(path.join(LIB, "ai", "index.js")).href);
  const { AiError } = await import(pathToFileURL(path.join(LIB, "ai", "errors.js")).href);
  if (process.env.AI_GENERATION && process.env.AI_GENERATION !== "local-user") {
    console.error(`Error: the command line uses local mode, but AI_GENERATION is "${process.env.AI_GENERATION}". Unset it or set it to local-user.`);
    process.exit(EXIT.VALIDATION_FAILED);
  }
  const ai = createAi({ env: { ...process.env, AI_GENERATION: "local-user" }, bindHost: "127.0.0.1", authEnabled: false });
  aiService = ai.service;
  try {
    if (args["ai-list-models"]) {
      const { models } = await ai.service.models(localRequest());
      console.log("Models you can use with --ai-model:\n");
      for (const m of models) console.log(`  ${m.id.padEnd(28)} ${m.name}${m.recommended ? "  [recommended]" : ""}  (${m.cost})`);
      const pick = models.find((m) => m.recommended);
      if (pick) console.log(`\nRecommended: ${pick.name}. ${pick.recommendedWhy}`);
      console.log("");
      await ai.service.stop();
      process.exit(EXIT.OK);
    }
    const scope = args["ai-scope"] === undefined || args["ai-scope"] === true ? undefined : list(args["ai-scope"]);
    const choice = { enabled: true, provider: "github-copilot", model: String(args["ai-model"]), ...(scope ? { scope } : {}) };
    aiWriter = await ai.service.authorize(localRequest(), choice);
    request = { ...request, ai: { ...choice, scope: aiWriter.scope } };
  } catch (err) {
    await ai.service.stop();
    console.error(`Error: ${err instanceof AiError ? err.message : "AI writing could not be started."}`);
    process.exit(EXIT.VALIDATION_FAILED);
  }
}

try {
  for (;;) {
    result = await generateLab(request, {
      outputRoot: typeof args.out === "string" ? path.resolve(args.out) : OUTPUT_ROOT,
      write: !args["dry-run"],
      useLearnMcp: learnLookupsEnabled(),
      useLlm: !args["no-llm"],
      synthesizeSteps,
      decisions,
      decisionSource: prompted ? "cli-interactive" : "cli-flag",
      ai: aiWriter,
      onAiProgress: (p) => process.stdout.write(`  [ai] ${p.part}: ${p.done} of ${p.total} passages done, ${p.requests || 0} prompts used\n`),
      onProgress: (event) => process.stdout.write(`  [${event.stage}] ${event.message}\n`),
    });

    if (result.status !== "blocked") break;

    if (!canPrompt) {
      reportBlockers(result.blockers);
      process.exit(EXIT.DECISION_REQUIRED);
    }

    Object.assign(decisions, await promptForBlockers(result.blockers));
    prompted = true;
  }
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(EXIT.VALIDATION_FAILED);
} finally {
  aiWriter?.release();
  await aiService?.stop();
}

if (result.status === "cancelled") {
  console.log("\nBuild canceled. Nothing was written.\n");
  process.exit(EXIT.CANCELED);
}

console.log("");
console.log(`Title       ${result.plan.title}`);
console.log(`Difficulty  ${result.plan.difficulty}`);
console.log(`Duration    ${result.plan.duration}`);
console.log(`Modules     ${result.plan.features.map((f) => `${f.order}. ${f.name}`).join("\n            ")}`);
console.log(
  `Grounding   ${result.manifest.grounding.groundedModules}/${result.manifest.grounding.totalModules} modules grounded on Microsoft Learn (${
    result.manifest.grounding.connected ? "MCP connected" : "MCP unavailable"
  })`,
);
console.log(
  `Steps       ${result.manifest.grounding.docDerivedModules}/${result.manifest.grounding.totalModules} modules had their steps read from a live documentation page`,
);
const vendorDocs = result.manifest.vendorDocs;
if (vendorDocs?.requested) {
  console.log(
    `Vendor docs ${vendorDocs.read}/${vendorDocs.inLab} cited vendor page(s) read (${vendorDocs.vendors.join(", ") || "none cited"})` +
      (vendorDocs.skippedBecause ? ` — not read: ${vendorDocs.skippedBecause}` : "") +
      (vendorDocs.failed ? `; ${vendorDocs.failed} cited unverified` : "") +
      (vendorDocs.removedByLinkCheck ? `; ${vendorDocs.removedByLinkCheck} removed by the link check` : ""),
  );
}
if (synthesizeSteps) {
  const requested = result.manifest.modules.filter((m) => m.steps.synthesis?.requested);
  const verified = requested.filter((m) => m.steps.synthesis.verified);
  const unreached = requested.filter((m) => m.steps.synthesis.reason === "request-failed");
  console.log(
    `Synthesis   ${verified.length}/${requested.length} requested module(s) written by ${result.manifest.llm.label} passed verification` +
      (verified.length ? `: ${verified.map((m) => `${m.name} (attempt ${m.steps.synthesis.attempts})`).join(", ")}` : "") +
      (unreached.length ? `; ${unreached.length} never got a reply from the model` : ""),
  );
}
console.log(`Narrative   ${result.manifest.llm.label || result.manifest.llm.reason}`);
console.log(
  `Screenshots ${result.manifest.screenshots.reused} reused from existing labs, ${result.manifest.screenshots.captured} copied from captured feature tour screenshots, ${result.manifest.screenshots.toCapture} still pending (listed in shots.json for capture)`,
);

for (const decision of result.decisionLog) {
  console.log(`Decision    ${decision.code} → ${decision.chosen.label}`);
}
for (const warning of result.plan.warnings) console.log(`Note        ${warning}`);
if (result.manifest.aiWriting) {
  const ai = result.manifest.aiWriting;
  const parts = Object.entries(ai.parts).map(([part, c]) => `${part} ${c.ai}/${c.total}`).join(", ");
  console.log(`AI writing  ${ai.requests} prompts used with ${ai.modelName}; passages reworded: ${parts}`);
}

if (args["dry-run"]) {
  console.log("\nDry run — nothing was written.\n");
  process.exit(EXIT.OK);
}

const { validation } = result;
console.log(`\nWritten to  ${result.outputDir}`);
console.log(`Validation  ${validation.passed} passed, ${validation.failed} failed, ${validation.warnings} warning(s)`);
for (const test of validation.tests.filter((t) => t.status !== "pass")) {
  console.log(`  ${test.status.toUpperCase()} ${test.name}: ${test.message}`);
}

console.log(`\n${formatQaReport(result.qa)}`);
const gateSummary = result.manifest.gate;
if (gateSummary) {
  console.log(
    `Lab gate    ${gateSummary.grade}: ${gateSummary.gaps} gap(s), ${gateSummary.polish} polish item(s), ${gateSummary.pendingPictures} pending picture(s), ${gateSummary.notes} not-confirmed note(s). Details: node tools/lab-builder/lab-gate.mjs "${result.outputDir}"`,
  );
}
console.log(`\nOpen ${path.join(result.outputDir, "index.md")} to start the lab.`);
if (result.manifest.screenshots.toCapture) {
  console.log(
    `Capture the remaining screenshots with:\n  node tools/screenshot-capture/capture.js --manifest="${path.join(
      result.outputDir,
      "shots.json",
    )}"\n`,
  );
}

process.exit(validation.failed ? EXIT.VALIDATION_FAILED : EXIT.OK);
