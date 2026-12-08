/**
 * Lab composer.
 *
 * Turns a plan + Learn MCP grounding + optional LLM enrichment into a lab
 * `index.md` that matches this repo's lab format and passes `validator.js`.
 *
 * Hard rules enforced here (they mirror portal/lib/validator.js, and CI also
 * runs `validate_labs.py --lab-dir` over an offline build):
 *  - exactly one H1 (the title); every section heading is H2 or deeper, and
 *    levels never skip
 *  - a pipe metadata table with a `Field | Details` header and DIFFICULTY /
 *    TIME / PRODUCTS / TAGS / INDUSTRIES rows
 *  - an Overview heading, an Objectives heading, and `### Step N - ...` headings
 *  - no heading may be left without body content
 *  - link text names its destination; a bare URL is never the link text
 *  - the words TODO / FIXME / TBD / XXX must never appear
 */

const CS_PRODUCTS = "Microsoft Copilot Studio, Power Platform, Microsoft 365";

import { getHarnesses } from "./catalog.js";
import { DEFAULT_PRODUCT, getProduct, joinNames, labPrerequisitesFor, productName, productOf, productsPhrase } from "./products.js";
import { getConcepts } from "./concepts.js";
import { buildDifferenceBlocks, buildHarnessPairPointers } from "./differences.js";
import { SHARED_NOTE, harnessTitle } from "./harness-parts.js";
import { deckThemeName } from "./deck-theme.js";
import { levelName } from "./levels.js";
import {
  buildArchitectureBlock,
  buildFeatureScenarioNote,
  DELIVERABLE_MODES,
  describeDeliverable,
} from "./deliverable.js";
import {
  cleanupSection,
  expectedResultBlock,
  furtherLearningBlock,
  glossarySection,
  knowledgeCheckBlock,
  licensingBlock,
  sampleInputBlock,
  troubleshootingBlock,
} from "./teaching.js";
import { ADMIN_AUDIENCE_LABEL, LEARNER_SETUP_NOTE, isAdminAudienceTopic } from "./learner-guide.js";
import { canonicalLearnUrl, dedupeLearnSources, formatCitationLabel } from "./learn-citations.js";
import { subtopicPlaceholderStep } from "./topic-feature.js";
import { estimateLabTrainingMinutes, formatTrainingDuration } from "./training-plan.js";
import { scopeProblem } from "./topic-scope.js";
import { stepLeadSentence, stepToMarkdown } from "./sub-steps.js";
import { waitHeadsUpLines } from "./wait-notes.js";
import { scenarioDataBullets } from "./scenario-kinds.js";
import { markerLines, markerModuleLines } from "./learner-marker.js";
import {
  featureRequiresSharepointSite,
  labRequiresSharepointSite,
  resolveSharepointSite,
} from "./sharepoint-site.js";

function bullets(items, prefix = "-") {
  return items.map((item) => `${prefix} ${item}`).join("\n");
}

function lowerFirst(text) {
  const value = String(text || "");
  // Leave acronyms and product names capitalised.
  if (/^[A-Z]{2,}/.test(value) || /^[A-Z][a-z]*[A-Z]/.test(value)) return value;
  return value.charAt(0).toLowerCase() + value.slice(1);
}

function sentenceList(items) {
  if (!items.length) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

/** Trim a Learn excerpt down to a quotable, single-paragraph snippet. */
function condense(text, maxLength = 420) {
  const stripped = String(text || "").replace(/```[\s\S]*?```/g, " ");
  // A quote is prose. Headings, numbered steps, callouts, and table rows run together read as noise.
  const prose = stripped
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^(?:#{1,6}\s|>|\||(?:\d+(?:\.\d+)*\.|[-*+])\s)/.test(line))
    .join(" ");
  const clean = String(prose.length >= 60 ? prose : stripped)
    // Learn tables carry <br> and similar tags; drop them before ">" is stripped below, which would leave "<br" behind.
    .replace(/<\/?(?:br|hr|p|div|span|ul|ol|li|table|thead|tbody|tr|td|th|b|i|em|strong|code|pre|a|sup|sub|img|h[1-6])\b[^<>]*>/gi, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/[*_>`|]/g, " ")
    .replace(/\s+/g, " ")
    // Learn prints a callout's label (Note, Important) on its own line; flattened, it would read as the first word of the quote.
    .replace(/(^|[.!?]\s+)(?:Note|Important|Tip|Warning|Caution)\s+(?=[A-Z])/g, "$1")
    .replace(/\s+([,;])/g, "$1")
    .replace(/\s+\.(?=\s|$)/g, ".")
    .trim();
  if (clean.length <= maxLength) return clean;
  const cut = clean.slice(0, maxLength);
  const stops = [...cut.matchAll(/[.!?](?=\s|$)/g)].map((match) => match.index + 1);
  const lastStop = stops.length ? stops[stops.length - 1] : -1;
  if (lastStop > 60) return cut.slice(0, lastStop).trim();
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > 60 ? space : maxLength).replace(/[\s,;:(-]+$/, "")}...`;
}

/**
 * Escape the characters that give text structure in Markdown (emphasis, links,
 * inline HTML, tables, code). Applied to caller-supplied title, agent name, and
 * audience so they render as the plain text the user typed.
 */
export function escapeMarkdown(text) {
  return String(text).replace(/[\\`*_[\]<>|~]/g, "\\$&");
}

function scrubForbidden(text) {
  // The validator rejects TODO-style markers anywhere in the file, and Learn
  // excerpts occasionally contain them in sample code commentary.
  return String(text)
    .replace(/\bTODO\b/gi, "action item")
    .replace(/\bFIXME\b/gi, "follow-up")
    .replace(/\bTBD\b/gi, "to be confirmed")
    .replace(/\bXXX\b/gi, "placeholder");
}

/**
 * The at-a-glance freshness stamp.
 *
 * A generated lab is a point-in-time artifact: its citations were harvested from
 * a live search on one particular day and confirmed to resolve on that day.
 * Someone opening it six months later needs to know that from the top of the
 * page, not from a manifest they will never open — which is half of issue #41.
 *
 * The wording tracks what actually happened. When link checking was switched off
 * the row says so instead of quoting a date, because a freshness date that was
 * never earned is worse than none at all. For the same reason the row only names
 * the Learn host when the build actually opened a Learn session — `--no-learn`
 * reaches both branches below, and claiming the lab was generated against
 * learn.microsoft.com there would contradict the body of the lab.
 *
 * The signal is `learnConnected`, not the grounded-module count: a build can read
 * Learn pages to derive steps and still end up with no module whose citations
 * cleared the relevance floor.
 */
function freshnessRow(generation) {
  const check = generation.linkCheck;
  const day = (check?.verifiedAt || generation.generatedAt || "").slice(0, 10);
  if (!day) return null;

  let host = "Microsoft Learn";
  try {
    host = new URL(generation.endpoint).host;
  } catch {
    /* keep the human-readable fallback */
  }

  const readLearn = generation.learnConnected !== false;

  if (!check?.enabled || !check?.verifiedAt) {
    return readLearn
      ? `| **VERIFIED** | Not link-checked — generated ${day} against ${host} |`
      : `| **VERIFIED** | Not link-checked — generated ${day} without reading Microsoft Learn |`;
  }
  return readLearn
    ? `| **VERIFIED** | ${check.checked} link(s) confirmed to resolve on ${day}, grounded against ${host} |`
    : `| **VERIFIED** | ${check.checked} link(s) confirmed to resolve on ${day}; Microsoft Learn was not read for this build |`;
}

/** The PRODUCTS row: the Copilot Studio row as it always was, with any other product the lab covers added. */
function productsRow(plan) {
  const ids = plan.products?.length ? plan.products : [DEFAULT_PRODUCT];
  const others = ids.filter((id) => id !== DEFAULT_PRODUCT).map((id) => productName(id));
  return ids.includes(DEFAULT_PRODUCT) ? [CS_PRODUCTS, ...others].join(", ") : others.join(", ");
}

/** Short product names for prose: "Copilot Studio", "Copilot Studio and SharePoint AI". */
function shortProducts(plan) {
  const ids = plan.products?.length ? plan.products : [DEFAULT_PRODUCT];
  return joinNames(ids.map((id) => getProduct(id)?.shortName || id));
}

const isCopilotStudioOnly = (plan) => !plan.products?.length || plan.products.every((id) => id === DEFAULT_PRODUCT);

function metadataTable(plan, generation = {}) {
  const industries = plan.industry ? plan.industry.name : "Cross-industry";
  const tags = plan.tags.slice(0, 8).join(", ");
  return [
    "| Field | Details |",
    "|---|---|",
    `| **DIFFICULTY** | ${plan.difficulty} |`,
    `| **LEVEL** | ${levelName(plan.level)} |`,
    `| **TIME** | Hands-on: about ${plan.duration} (estimate, not a limit) |`,
    `| **TRAINING** | Training: about ${formatTrainingDuration(estimateLabTrainingMinutes(plan).total)}, delivered before the hands-on lab (estimate, not a limit) |`,
    `| **PRODUCTS** | ${productsRow(plan)} |`,
    plan.harness ? `| **HARNESS** | ${getHarnesses().find((h) => h.id === plan.harness)?.name || plan.harness} |` : null,
    plan.harnessParts ? `| **HARNESS** | Both, one after another: ${plan.harnessParts.order.map((id) => harnessTitle(id)).join(", then ")} |` : null,
    // Said only when the person chose a PowerPoint theme, so a lab on the automatic palette keeps the table it always had.
    plan.request?.deckTheme ? `| **POWERPOINT THEME** | ${deckThemeName(plan.request.deckTheme)} |` : null,
    `| **TAGS** | ${tags} |`,
    `| **INDUSTRIES** | ${industries} |`,
    freshnessRow(generation),
  ]
    .filter(Boolean)
    .join("\n");
}

function featureStepLabel(feature) {
  if (feature?.stepLabel) return feature.stepLabel;
  if (feature?.prerequisite) return `Recap ${feature.recapOrder ?? feature.order}`;
  return `Step ${feature?.stepOrder ?? feature?.order}`;
}

function formatPartSpan(first, last) {
  if (!first || !last) return "";
  const firstLabel = featureStepLabel(first);
  const lastLabel = featureStepLabel(last);
  if (first === last || firstLabel === lastLabel) return firstLabel;
  if (!first.prerequisite && !last.prerequisite) {
    return `Steps ${first.stepOrder ?? first.order} to ${last.stepOrder ?? last.order}`;
  }
  if (first.prerequisite && last.prerequisite) {
    return `Recaps ${first.recapOrder ?? first.order} to ${last.recapOrder ?? last.order}`;
  }
  return `${firstLabel} to ${lastLabel}`;
}

function sharepointSiteForPlan(plan) {
  const requires =
    typeof plan?.requiresSharepointSite === "boolean"
      ? plan.requiresSharepointSite
      : labRequiresSharepointSite({ products: plan?.products, features: plan?.features });
  if (!requires) return null;
  const site =
    plan?.sharepointSite && typeof plan.sharepointSite === "object" && "markdownLink" in plan.sharepointSite
      ? plan.sharepointSite
      : resolveSharepointSite(plan?.sharepointSite || plan?.request || {});
  return site?.configured ? site : null;
}

function sharepointModuleCalloutLines(feature, plan) {
  const site = sharepointSiteForPlan(plan);
  if (!site || !featureRequiresSharepointSite(feature)) return [];
  if (site.hasUrl) {
    return [
      "",
      `> **Target SharePoint site:** ${site.markdownLink} — click to open the site (or create it at this URL before continuing with the steps below).`,
    ];
  }
  return [
    "",
    `> **Target SharePoint site:** ${site.markdownLink} — open or create this SharePoint site before continuing with the steps below.`,
  ];
}

/** The introduction the overview opens with when no model wrote one. Also the source text an AI rewording starts from. */
export function defaultOverviewIntro(plan) {
  const profile = plan.profile;
  const d = describeDeliverable(plan);
  const leadClause =
    !isCopilotStudioOnly(plan) && d.mode === DELIVERABLE_MODES.COPILOT_STUDIO_AGENT
      ? `In this lab you build **${escapeMarkdown(profile.agentName)}**, a solution with ${productsPhrase(plan.products)}`
      : d.overviewLead(escapeMarkdown(profile.agentName), productsPhrase(plan.products));

  const domainClause =
    profile.domain && !String(profile.outcome || "").toLowerCase().includes(String(profile.domain).toLowerCase())
      ? ` for ${profile.domain}`
      : "";
  return `${profile.problem} ${leadClause}${domainClause}, ending with ${profile.outcome}.`;
}

function overviewSection(plan, enrichment) {
  const profile = plan.profile;
  const d = describeDeliverable(plan);
  const roleLine = plan.roles.length
    ? ` It is written for ${sentenceList(plan.roles.map((r) => r.name))}.`
    : "";

  const intro = enrichment?.overview || defaultOverviewIntro(plan);

  const mainModules = plan.features.filter((f) => !f.prerequisite);
  const recaps = plan.features.filter((f) => f.prerequisite);
  const moduleCount = mainModules.length;
  const stepRange = moduleCount === 1 ? "Step 1" : `Steps 1 to ${moduleCount}`;
  const recapRange = recaps.length === 1 ? "Recap 1" : `Recaps 1 to ${recaps.length}`;
  // Names only: the Learning Objectives below say what each module teaches, so repeating every summary here would show the same list twice.
  const focus = mainModules.map((f, idx) => `**Step ${f.stepOrder ?? idx + 1} - ${scrubForbidden(f.name)}**`);
  const spSite = sharepointSiteForPlan(plan);
  const sharepointOverviewLines = spSite
    ? [
        "",
        spSite.hasUrl
          ? `**Target SharePoint Site:** ${spSite.markdownLink} — click to open the SharePoint site used in this lab (or create it at this URL before you begin).`
          : `**Target SharePoint Site:** ${spSite.markdownLink}`,
      ]
    : [];

  return [
    "## Overview",
    "",
    scrubForbidden(intro) + roleLine,
    "",
    `You will work through ${moduleCount} ${levelName(plan.level)} module${moduleCount === 1 ? "" : "s"} (${stepRange}), in order, ${d.progressionClause}. Each module explains what you are configuring and why it matters before you touch the product, so you finish with ${d.isAgent ? "working software" : "a verified configuration"} *and* a mental model you can reuse.`,
    ...(recaps.length
      ? [
          "",
          `This lab also opens with ${recaps.length} short **prerequisite recap${recaps.length === 1 ? "" : "s"}** (${recapRange}) from lower levels (${sentenceList(
            recaps.map((f) => f.name),
          )}), because the ${levelName(plan.level)} modules build on them. A recap is a refresher, not new ${levelName(plan.level)} content: skip it if you already know the topic.`,
        ]
      : []),
    ...sharepointOverviewLines,
    "",
    `**What this ${levelName(plan.level)} lab covers** (the Learning Objectives below say what each module teaches)`,
    "",
    bullets(focus),
    "",
    plan.roles.length
      ? `**Why this matters to ${sentenceList(plan.roles.map((r) => r.name))}:** ${sentenceList(
          plan.roles.map((r) => (r.emphasis || "").replace(/\.$/, "")).filter(Boolean),
        )}.`
      : `**Business signal to watch:** ${profile.kpi}.`,
  ].join("\n");
}

export function objectivesSection(plan) {
  const mainModules = plan.features.filter((f) => !f.prerequisite);
  const recaps = plan.features.filter((f) => f.prerequisite);
  const objectives = mainModules.map((f, idx) => {
    // A summary that says the article does not apply to this kind of agent is a warning, not something to learn.
    const scope = f.learnTopic ? scopeProblem(f.summary, plan.harness || null) : null;
    const text = scope
      ? `Microsoft Learn says: "${scrubForbidden(scope.sentences[0])}" Confirm this fits your audience before you teach it.`
      : scrubForbidden(f.summary);
    return `**Step ${f.stepOrder ?? idx + 1} - ${f.name}:** ${text}`;
  });
  const recapNote = recaps.length
    ? recaps.length === 1
      ? "Optional **Prerequisite Recap 1** appears at the start of *Step-by-Step* as a quick lower-level refresher before **Step 1**."
      : `Optional **Prerequisite Recaps 1 to ${recaps.length}** appear at the start of *Step-by-Step* as quick lower-level refreshers before **Step 1**.`
    : null;
  return [
    "## Learning Objectives",
    "",
    "By the end of this lab you will be able to do each of the following in your own environment, and explain to someone else why it matters. Each objective names the step that teaches it:",
    ...(recapNote ? ["", recapNote] : []),
    "",
    bullets(objectives),
    ...(plan.roles.length
      ? [
          "",
          `Applied to the ${sentenceList(plan.roles.map((r) => r.name))} scenario, you carry each objective into **${escapeMarkdown(plan.profile.agentName)}**, ending with ${plan.profile.outcome}.`,
        ]
      : []),
  ].join("\n");
}

function timeEstimateSection(plan) {
  const estimate = plan.estimate;
  const rows = plan.features.map((f) =>
    f.prerequisite
      ? `| Recap ${f.recapOrder ?? f.order} | Recap: ${escapeMarkdown(f.name)} | ${f.level} (prerequisite recap) | about ${f.minutes} min |`
      : `| Step ${f.stepOrder ?? f.order} | ${escapeMarkdown(f.name)} | ${f.level} | about ${f.minutes} min |`,
  );
  const lines = [
    "## Time Estimate",
    "",
    `Plan for about **${estimate.duration}** in total. These are estimates to help you schedule, not limits: work at your own pace, and take the time each module needs to be done well.`,
    "",
    `That is the hands-on time. The pre-lab training decks add about **${formatTrainingDuration(estimateLabTrainingMinutes(plan).total)}** of training before it, with no lab steps.`,
    "",
    "| Step | Module | Level | Estimated time |",
    "|---|---|---|---|",
    ...rows,
    `| | **Total** | | **about ${estimate.duration}** |`,
  ];
  if (estimate.suggestedParts.length > 1) {
    lines.push(
      "",
      `This is a long lab. If you would rather run it as ${estimate.suggestedParts.length} shorter sessions, these are natural stopping points, and every module stays in the lab:`,
      "",
      bullets(
        estimate.suggestedParts.map((part) => {
          const first = plan.features.find((f) => f.id === part.ids[0]);
          const last = plan.features.find((f) => f.id === part.ids[part.ids.length - 1]);
          const span = part.span || formatPartSpan(first, last);
          return `**Part ${part.part}** (${span}): about ${part.duration}`;
        }),
      ),
    );
  }
  return lines.join("\n");
}

function prerequisitesSection(plan) {
  const profile = plan.profile;
  const ids = plan.products?.length ? plan.products : [DEFAULT_PRODUCT];
  const items = [];
  if (ids.includes(DEFAULT_PRODUCT)) {
    items.push(
      "A Microsoft Copilot Studio environment you can create agents in. A free trial lets you create agents and test them in the test chat, but you cannot publish an agent with a trial, so a lab with publish steps needs a Copilot Studio license or pay-as-you-go billing ([Copilot Studio billing and licensing](https://learn.microsoft.com/microsoft-copilot-studio/billing-licensing)).",
      "A Power Platform environment where you are at least an Environment Maker.",
    );
  }
  for (const id of ids.filter((pid) => pid !== DEFAULT_PRODUCT)) items.push(...labPrerequisitesFor(getProduct(id), plan.features));
  if (plan.harnessParts) {
    items.push(
      `Two practice agents, one for each harness this lab covers (${plan.harnessParts.order.map((id) => harnessTitle(id)).join(" and ")}). Each harness part has you create its own agent, so the two do not share settings.`,
    );
  }
  items.push(
    ids.includes(DEFAULT_PRODUCT)
      ? "A modern browser signed in with the account that owns that environment."
      : "A modern browser signed in with the work account you will build and test with.",
  );

  const spSite = sharepointSiteForPlan(plan);
  if (spSite) {
    items.push(
      spSite.hasUrl
        ? `Target SharePoint site: ${spSite.markdownLink} — confirm you can open this site with the required permissions, or create the site at this URL before starting.`
        : `Target SharePoint site: ${spSite.markdownLink} — confirm you can access or create this SharePoint site before starting.`,
    );
  }

  if (plan.features.some((f) => f.category === "knowledge")) {
    items.push(`Access to at least one knowledge source, for example: ${lowerFirst(profile.knowledgeSources[0])}.`);
  }
  const powerPlatformConnectorProduct = new Set([
    "copilot-studio",
    "power-platform-ai-hub",
    "m365-copilot-agent-builder",
  ]);
  if (
    plan.features.some(
      (f) =>
        ["tools", "automation", "integrations"].includes(f.category) &&
        powerPlatformConnectorProduct.has(productOf(f)),
    )
  ) {
    items.push("Permission to create connections in Power Platform (the lab uses at least one connector).");
  }
  const has = (id) => plan.features.some((f) => f.id === id);
  if (plan.features.some((f) => f.category === "integrations" && f.id !== "onprem-data-gateway" && f.id !== "vnet-private-connectivity")) {
    items.push("A sandbox or developer account for each external system the lab connects to, with credentials you are allowed to use for testing.");
  }
  if (has("onprem-data-gateway")) {
    items.push("A Windows machine on the same network as your data source, where you are allowed to install the on-premises data gateway.");
  }
  if (has("vnet-private-connectivity")) {
    items.push("An Azure subscription where you can create virtual networks and delegate subnets, and a Managed Environment in Power Platform.");
  }
  if (plan.features.some((f) => f.id === "authentication" || f.id === "channel-web-sdk")) {
    items.push("Permission to register an application in Microsoft Entra ID, or an admin who can do it with you.");
  }
  if (has("entra-agent-identities")) {
    items.push("Access to the Microsoft Entra admin center with permission to view agent identities.");
  }
  if (plan.features.some((f) => ["dlp-governance", "alm-solutions", "agent-inventory", "vnet-private-connectivity"].includes(f.id))) {
    items.push("Power Platform admin center access for the administration modules in this lab.");
  }

  if (plan.assumedPrereqs?.length) {
    items.push(
      `You have already completed these topics, which this lab builds on but does not teach: ${plan.assumedPrereqs
        .map((a) => `${escapeMarkdown(a.name)} (needed by ${a.neededBy.map(escapeMarkdown).join(", ")})`)
        .join("; ")}.`,
    );
  }

  return [
    "## Prerequisites",
    "",
    bullets(items),
    "",
    "**Scenario data you will need**",
    "",
    bullets(scenarioDataBullets(plan)),
    "",
    "You do not need production data. Sample documents and a handful of test records are enough to make every module work end to end.",
    ...licensingBlock(plan, TEACH),
    "",
    LEARNER_SETUP_NOTE,
  ].join("\n");
}

function scenarioSection(plan) {
  const profile = plan.profile;
  const d = describeDeliverable(plan);
  const roleNotes = plan.roles.filter((r) => r.designNote).map((r) => `**${r.name}:** ${r.designNote}`);
  const spSite = sharepointSiteForPlan(plan);

  return [
    "## The Scenario",
    "",
    d.scenarioLead(escapeMarkdown(profile.agentName), escapeMarkdown(profile.audience)),
    ...(spSite ? ["", `**Target SharePoint site:** ${spSite.markdownLink}.`] : []),
    "",
    `**The problem.** ${profile.problem}`,
    "",
    `**What good looks like.** By the end of the lab you have ${profile.outcome}.`,
    "",
    `**${d.sampleQuestionsHeading}**`,
    "",
    bullets(profile.sampleQuestions.map((q) => `"${q}"`)),
    "",
    `**Domain language to keep consistent:** ${profile.terms.join(", ")}.`,
    "",
    `**Measure of success:** ${profile.kpi}.`,
    ...(roleNotes.length ? ["", "**Design notes for your audience**", "", bullets(roleNotes)] : []),
    ...buildArchitectureBlock(plan, TEACH),
  ].join("\n");
}

/** Alt text goes inside `![...]`, so keep brackets and line breaks out of it. */
function altText(text) {
  return scrubForbidden(String(text)).replace(/[\r\n]+/g, " ").replace(/\[/g, "(").replace(/]/g, ")").trim();
}

/**
 * Figures for one module: the image, specific alt text that says what it shows
 * and why it matters, and a numbered caption. A slot not yet captured holds the
 * neutral "Screenshot pending" placeholder at its final filename, so the lab
 * stays valid and accessible now and needs no edit when the real image lands.
 * Capture instructions are for authors and live in shots.json and SHOTLIST.md,
 * not here.
 */
function screenshotBlock(shots) {
  const lines = [];
  for (const shot of shots.reused) {
    lines.push(
      "",
      `![${altText(shot.alt)}](assets/${shot.filename})`,
      "",
      `*Figure ${shot.figure}. ${scrubForbidden(shot.caption)}. ${shot.credit}.*`,
    );
  }
  for (const shot of shots.capture) {
    lines.push(
      "",
      `![${altText(shot.alt)}](assets/${shot.filename})`,
      "",
      `*Figure ${shot.figure}. ${scrubForbidden(shot.caption)}.*`,
    );
  }
  return lines;
}

/**
 * Link text for a citation.
 *
 * Curated catalog links carry no page title, so their `title` is the bare URL,
 * and a URL read aloud tells a screen-reader user nothing about where the link
 * goes (`validate_labs.py` rejects it under `accessible-markdown`). Name the page
 * after the last segment of its path instead.
 */
function citationLabel(source) {
  return formatCitationLabel(source, scrubForbidden);
}

function citationBlock(grounding) {
  const uniqueSources = dedupeLearnSources(grounding?.sources || [], { scrub: scrubForbidden });
  if (!uniqueSources.length) return [];
  return [
    "",
    "**Microsoft Learn references**",
    "",
    bullets(uniqueSources.map((s) => `[${citationLabel(s)}](${markdownUrl(s.url)})`)),
  ];
}

/**
 * The "From the docs" pull quote.
 *
 * It must come from the *best* source, not merely the first long one. Before
 * issue #40 this took the first result whose excerpt cleared 120 characters,
 * which on a "Create an agent" module could quote a Microsoft Fabric page under
 * a Copilot Studio heading — a quote that reads as authoritative precisely
 * because it is well written about the wrong product.
 *
 * `groundFeature` already ranks results by relevance and drops everything below
 * the floor, so the highest-scoring usable excerpt is the honest choice. The
 * sort is defensive: callers and fixtures may pass unranked results, and an
 * unscored result sorts last rather than winning by accident.
 */
function groundedInsight(grounding, summary = "") {
  const usable = (grounding?.results || []).filter((r) => r.excerpt && r.excerpt.length > 120);
  if (!usable.length) return [];

  const best = [...usable].sort((a, b) => (b.relevance ?? -1) - (a.relevance ?? -1))[0];
  const quote = scrubForbidden(condense(best.excerpt));
  if (!quote) return [];
  // The page's opening lines are often the very sentence the module already shows as its summary; quoting it again adds noise.
  const norm = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (summary && norm(quote).startsWith(norm(summary).slice(0, 80))) return [];
  const cleanUrl = best.url ? canonicalLearnUrl(best.url) || best.url : "";
  const attribution = cleanUrl ? ` — [Microsoft Learn](${markdownUrl(cleanUrl)})` : "";
  return ["", "> **From the docs:** " + quote + attribution];
}

/** Catalog text as Markdown link text: scrubbed, and unable to close the link early. */
function vendorLabel(source) {
  const title = scrubForbidden(String(source?.title || "").replace(/[[\]]/g, "").trim());
  return title || `${scrubForbidden(String(source?.vendor || "Vendor").replace(/[[\]]/g, ""))} documentation`;
}

/** A URL that cannot end a Markdown link target early. */
function markdownUrl(url) {
  return String(url).replace(/[()\s]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
}

/**
 * Documentation from outside Microsoft Learn (issue #39).
 *
 * Deliberately a block of its own, never folded into the Microsoft Learn list:
 * a learner should always be able to tell Microsoft's documentation from a
 * vendor's. Each line names the vendor, links the page by its title, and
 * carries the catalog's stability note, plus a marker when the page was not
 * read during this build.
 *
 * The optional quote is attributed to the vendor, never to Microsoft Learn, and
 * goes through the same `condense()` + `scrubForbidden()` path as the Learn
 * pull quote. Its text is untrusted and was already reduced to inert prose by
 * `vendor-docs.js`.
 */
function vendorBlock(records) {
  const shown = (records || []).filter((record) => record.inLab !== false);
  if (!shown.length) return [];

  const lines = shown.map((record) => {
    const status =
      record.fetch?.status === "read"
        ? record.linkCheck?.verdict === "unverifiable"
          ? " *(read during this build; the site turned away the automated link check)*"
          : ""
        : record.fetch?.status === "skipped"
        ? " *(not read during this build)*"
        : " *(could not be read during this build, so it is unverified)*";
    return `**${scrubForbidden(record.vendor)}:** [${vendorLabel(record)}](${markdownUrl(record.url)}) — ${scrubForbidden(
      record.stability,
    )}${status}`;
  });

  const quoted = shown.find((record) => record.fetch?.status === "read" && record.excerpt);
  const quote = quoted ? scrubForbidden(condense(quoted.excerpt)) : "";

  return [
    "",
    "**Vendor documentation**",
    "",
    bullets(lines),
    ...(quote
      ? [
          "",
          `> **From the ${scrubForbidden(quoted.vendor)} documentation:** ${quote} — [${vendorLabel(quoted)}](${markdownUrl(quoted.url)})`,
        ]
      : []),
  ];
}

/**
 * The catalog's own freshness claim for a module, as a clause.
 *
 * Curated steps are a hand-checked snapshot: issue #42 requires every catalog
 * feature to record the day its steps were last compared against a named
 * documentation page. A learner following those steps is owed that date,
 * because it is the only thing that tells a month-old check from a two-year-old
 * one. The link text names the feature rather than repeating the URL, so it
 * stays meaningful when read out of context.
 */
function catalogVerification(feature) {
  const day = feature?.lastVerified;
  if (!day) return null;
  const url = feature.verifiedAgainst;
  const page = url ? `[the ${scrubForbidden(feature.name)} documentation](${url})` : "its documentation page";
  return `They were last verified by hand on ${day} against ${page}, not against the product as it is today.`;
}

/**
 * Where this module's steps came from, stated in the lab itself.
 *
 * A learner following a click list deserves to know whether it was read off the
 * current documentation or off a catalog that may have aged. Before issue #37
 * the lab's header claimed every module was "grounded on Microsoft Learn" while
 * the steps were always the catalog's — this line is what makes the claim honest
 * per module. Since issue #42 the catalog branch also says when those steps were
 * last checked, and against which page.
 */
function stepProvenance(record, feature) {
  if (record?.stepsInSubtopics) {
    return [
      "",
      "*This topic's own Microsoft Learn article has no step-by-step procedure, so its procedures are in the sub-topic sections below. Each one was read from its own Microsoft Learn article.*",
    ];
  }
  if (record?.source === "llm-verified") {
    const heading = record.sectionHeading ? scrubForbidden(record.sectionHeading) : "the current documentation";
    const day = record.fetchedAt ? String(record.fetchedAt).slice(0, 10) : null;
    const link = record.url ? `[${heading}](${record.url})` : heading;
    const others = (record.sources || []).filter((url) => url !== record.url).length;
    const model = record.synthesis?.model || "a language model";
    return [
      "",
      `*Written by ${model} from ${link}${others ? ` and ${others} other documentation page${others === 1 ? "" : "s"}` : ""}` +
        `${day ? ` on ${day}` : ""}. Each step was kept only after a check against those pages: every bolded label is one ` +
        `the documentation bolds, and every step is tied to a word-for-word quote, recorded in \`manifest.json\`.*`,
    ];
  }

  if (!record || record.source !== "doc-derived") {
    if (feature?.learnTopic) {
      return [
        "",
        "*[Unverified] This topic is new on Microsoft Learn and is not in this repository's reviewed catalog, so it has no curated steps. " +
          "The text above comes from its Learn article summary, and no procedure could be read from the article during this build. " +
          "Follow the Microsoft Learn link in this module and trust it over anything written here.*",
      ];
    }
    if (record?.reason === "conceptual-page-curated") {
      const day = record.fetchedAt ? String(record.fetchedAt).slice(0, 10) : null;
      const canonicalUrl = record.url || feature?.verifiedAgainst || feature?.docUrls?.[0];
      const canonicalLink = canonicalUrl
        ? `[the ${scrubForbidden(feature.name)} documentation](${canonicalUrl})`
        : "its Microsoft Learn documentation page";
      const reviewedOn = feature?.lastVerified
        ? `verified by hand on ${feature.lastVerified} against ${canonicalLink}`
        : `checked against ${canonicalLink}`;
      return [
        "",
        `*These steps come from this repository's curated catalog (${reviewedOn}), because ${canonicalLink}${day ? ` — confirmed live on ${day} —` : ""} presents conceptual or reference guidance rather than a single numbered checklist. If a screen differs in your tenant, follow that Microsoft Learn page.*`,
      ];
    }
    const why =
      record?.reason === "fetch-failed"
        ? "its documentation page could not be read"
        : record?.reason === "learn-unavailable"
        ? "Microsoft Learn grounding was not used for this build"
        : record?.reason === "no-doc-url"
        ? "no documentation page is on file for it"
        : "no procedure on its documentation page matched this module closely enough";
    return [
      "",
      `*These steps come from this repository's curated catalog, because ${why}. ` +
        `${catalogVerification(feature) || "They were accurate when written, but they are not verified against the current product."} ` +
        `If a click does not match what you see, trust the Microsoft Learn link in this module.*`,
    ];
  }

  const heading = record.sectionHeading ? scrubForbidden(record.sectionHeading) : "the current documentation";
  const day = record.fetchedAt ? String(record.fetchedAt).slice(0, 10) : null;
  const link = record.url ? `[${heading}](${record.url})` : heading;
  return ["", `*Read from ${link}${day ? ` on ${day}` : ""}.*`];
}

const TEACH = { scrub: scrubForbidden, esc: escapeMarkdown, lowerFirst, bullets, label: citationLabel };

const SUBTOPIC_POINTER_STEP = "Work through the sub-topic sections below in order.";

/** Text for a link label or a heading line: scrubbed, and unable to close a Markdown link early. */
function inlineTitle(value) {
  return scrubForbidden(String(value || "").replace(/[[\]\r\n]+/g, " ").trim());
}

/**
 * One headed section per sub-topic the lab includes, inside its topic's module.
 * Each carries its own steps (read from its own article), its own provenance line, and a link to that article.
 * A sub-topic the lab leaves out has no section, no steps, and no link.
 */
function subtopicSections(feature, stepsRecord) {
  const subs = feature.learnTopic?.subtopics || [];
  if (!subs.length) return [];
  const records = new Map((stepsRecord?.subtopics || []).map((record) => [record.id, record]));
  const lines = [];
  subs.forEach((sub, index) => {
    const record = records.get(sub.id);
    const source = record?.steps?.length ? record.steps : [subtopicPlaceholderStep(sub.title)];
    const title = inlineTitle(sub.title) || sub.id;
    const link = `[${title}](${markdownUrl(sub.url)})`;
    const when = record?.fetchedAt ? ` on ${String(record.fetchedAt).slice(0, 10)}` : "";
    const provenance =
      record?.source === "doc-derived"
        ? `*Read from ${record.sectionHeading ? `[${inlineTitle(record.sectionHeading)}](${markdownUrl(sub.url)})` : link}${when}.*`
        : `*[Unverified] No procedure could be read from this sub-topic's article during this build. Follow ${link} on Microsoft Learn and trust it over anything written here.*`;
    lines.push(
      "",
      `#### Sub-topic ${index + 1} of ${subs.length} - ${title}`,
      "",
      `*About ${sub.minutes ?? 5} minutes. Microsoft Learn article: ${link}.*`,
      ...(sub.summary ? ["", `**What this sub-topic covers.** ${scrubForbidden(sub.summary)}`] : []),
      "",
      provenance,
      "",
      source.map((step, stepIndex) => stepToMarkdown(scrubForbidden(step), stepIndex + 1)).join("\n"),
    );
  });
  return lines;
}

/** The harness a module belongs to in a lab that covers two harnesses, as the label its heading line carries. */
function harnessPartLabel(feature, plan) {
  if (!plan.harnessParts || !feature.harnessPart) return "";
  const part = plan.harnessParts.parts.find((p) => p.id === feature.harnessPart);
  return part?.harness ? harnessTitle(part.harness) : SHARED_NOTE;
}

/** A prerequisite recap: the lower-level topic a selected topic builds on, kept short and clearly labeled. */
function recapSection(feature, plan, grounding, stepsRecord, vendorRecords) {
  const source = stepsRecord?.steps?.length ? stepsRecord.steps : feature.steps;
  const steps = source.map((step, index) => stepToMarkdown(scrubForbidden(step), index + 1));
  const harnessLabel = harnessPartLabel(feature, plan);
  return [
    `### Recap ${feature.recapOrder ?? feature.order} - ${feature.name}`,
    "",
    `*Prerequisite recap from Level ${feature.level} · about ${feature.minutes} minutes${harnessLabel ? ` · ${harnessLabel}` : ""}. This is a refresher for a lower-level topic that the ${levelName(plan.level)} modules build on. Skip it if you already know it.*`,
    "",
    `**What you are doing.** ${scrubForbidden(feature.summary)}`,
    ...groundedInsight(grounding, feature.summary),
    "",
    "**Do this**",
    ...stepProvenance(stepsRecord, feature),
    ...sharepointModuleCalloutLines(feature, plan),
    "",
    steps.join("\n"),
    "",
    "**Check your work**",
    "",
    bullets(feature.validation.map((v) => `[ ] ${scrubForbidden(v)}`)),
    ...citationBlock(grounding),
    ...vendorBlock(vendorRecords),
  ].join("\n");
}

/** A topic's Learn summary is already the module's "What you are doing" line; as a concept bullet it would only repeat it. */
const LEARN_SUMMARY_CONCEPT = /^Microsoft Learn describes this topic as:/;

/**
 * The deterministic text of every passage of one module that an AI model may reword, exactly as the composer would print
 * it without AI. `steps` is null when the module's steps live in sub-topic sections. Used by portal/lib/ai/lab-writing.js.
 */
export function featureAiSources(feature, plan, stepsRecord) {
  const source = stepsRecord?.stepsInSubtopics ? null : stepsRecord?.steps?.length ? stepsRecord.steps : feature.steps;
  return {
    why: feature.whyItMatters ? scrubForbidden(feature.whyItMatters) : "",
    scenario: buildFeatureScenarioNote(feature, plan, TEACH) || "",
    steps: source ? source.map((step) => scrubForbidden(step)) : null,
    concepts: (feature.concepts || []).filter((concept) => !LEARN_SUMMARY_CONCEPT.test(concept)).map(scrubForbidden),
    troubleshooting: (feature.troubleshooting || []).filter((entry) => entry?.symptom && entry?.fix).map((entry) => ({ symptom: entry.symptom, fix: entry.fix })),
  };
}

/**
 * Check-your-work items. A topic found only on Learn has no reviewed check, so it would say "follow the article". When its
 * steps were read from the article, the article's own last step is a better, specific thing to confirm.
 */
export function checkItems(feature, stepsRecord) {
  const generic = (feature.validation || []).every((item) => /^\[Unverified\]/.test(String(item)));
  const last = stepsRecord?.source === "doc-derived" && !stepsRecord.stepsInSubtopics ? stepsRecord.steps?.[stepsRecord.steps.length - 1] : null;
  if (!feature.learnTopic || !generic || !last) return feature.validation;
  return [`You finished the article's last step: ${stepLeadSentence(last).replace(/[.\s]+$/, "")}. Nothing on screen reports an error.`];
}

/** A short warning when Learn says the topic does not apply to the lab's kind of agent. */
function scopeNoteLines(feature, plan) {
  if (!feature.learnTopic) return [];
  const found = scopeProblem(feature.summary, plan.harness || null);
  if (!found) return [];
  const quoted = found.sentences.map((sentence) => scrubForbidden(sentence)).join(" ");
  const harnessName = getHarnesses().find((h) => h.id === plan.harness)?.name;
  const advice =
    found.kind === "classic-only"
      ? "The agent this lab builds is not a classic chatbot, so this module most likely does not apply. Remove it from the lab unless your audience uses classic chatbots."
      : `Confirm this against your tenant, because this lab is built on the ${harnessName || "selected harness"}.`;
  return ["", `**Check before you teach this.** Microsoft Learn says: "${quoted}" ${advice}`];
}

/**
 * In a lab that covers two harnesses, a sample input or a troubleshooting item that both versions of an idea would print word
 * for word is printed once, and the second version points back. `echo` is only created for such a lab, so every other lab
 * keeps its text exactly.
 */
const echoKey = (text) => String(text).toLowerCase().replace(/\s+/g, " ").trim();

function onceSampleInput(lines, echo, stepNum) {
  if (!echo || !lines.length) return lines;
  const key = echoKey(lines.join(" "));
  const earlier = echo.samples.get(key);
  if (earlier === undefined) {
    echo.samples.set(key, stepNum);
    return lines;
  }
  return ["", `**Sample input.** Use the same sample input as in Step ${earlier}.`];
}

function onceScenarioNote(text, echo, stepNum) {
  if (!echo) return text;
  const key = echoKey(text);
  if (key.length < 90) return text;
  const earlier = echo.scenarios.get(key);
  if (earlier === undefined) {
    echo.scenarios.set(key, stepNum);
    return text;
  }
  return `**In your scenario.** The same as in Step ${earlier}.`;
}

function onceTroubleshooting(block, echo, stepNum) {
  if (!echo) return block;
  const list = block[block.length - 1];
  if (typeof list !== "string") return block;
  const origins = [];
  const kept = list.split("\n").filter((line) => {
    const key = echoKey(line);
    if (key.length < 90) return true;
    const earlier = echo.bullets.get(key);
    if (earlier === undefined) {
      echo.bullets.set(key, stepNum);
      return true;
    }
    origins.push(earlier);
    return false;
  });
  if (!origins.length) return block;
  kept.push(`- **More in Step ${origins[0]}.** The other troubleshooting items for this idea are the same as in Step ${origins[0]}.`);
  return [...block.slice(0, -1), kept.join("\n")];
}

function featureSection(feature, plan, grounding, shots, enrichment, stepsRecord, vendorRecords, differenceLines = [], pointerLines = null, echo = null) {
  if (feature.prerequisite) return recapSection(feature, plan, grounding, stepsRecord, vendorRecords);
  const applied =
    enrichment?.applied || buildFeatureScenarioNote(feature, plan, TEACH);

  // Doc-derived steps when the live page could be read, curated steps otherwise.
  // Both paths are scrubbed: derived steps are untrusted fetched content, and
  // the validator rejects TODO-style markers anywhere in a lab file.
  const source = stepsRecord?.stepsInSubtopics
    ? [SUBTOPIC_POINTER_STEP]
    : stepsRecord?.steps?.length
    ? stepsRecord.steps
    : feature.steps;
  // An AI rewording of the steps is used only when it kept every step (portal/lib/ai/guard.js checks that before it gets here).
  const reworded = Array.isArray(enrichment?.steps) && enrichment.steps.length === source.length && !stepsRecord?.stepsInSubtopics ? enrichment.steps : null;
  const steps = (reworded || source).map((step, index) => stepToMarkdown(scrubForbidden(step), index + 1));
  const stepNum = feature.stepOrder ?? feature.order;
  const harnessLabel = harnessPartLabel(feature, plan);
  const conceptList = feature.concepts.filter((concept) => !LEARN_SUMMARY_CONCEPT.test(concept)).map(scrubForbidden);
  const conceptsShown = Array.isArray(enrichment?.concepts) && enrichment.concepts.length === conceptList.length ? enrichment.concepts.map(scrubForbidden) : conceptList;
  const troubleshootingFeature = Array.isArray(enrichment?.troubleshooting) ? { ...feature, troubleshooting: enrichment.troubleshooting } : feature;

  return [
    `### Step ${stepNum} - ${feature.name}`,
    "",
    `*Level ${feature.level} · about ${feature.minutes} minutes${isAdminAudienceTopic(feature) ? ` · ${ADMIN_AUDIENCE_LABEL}` : ""}${harnessLabel ? ` · ${harnessLabel}` : ""}*`,
    "",
    `**What you are doing.** ${scrubForbidden(feature.summary)}`,
    ...scopeNoteLines(feature, plan),
    "",
    // The second harness's version of an idea points back to the first instead of explaining the idea again.
    ...(pointerLines?.length ? pointerLines : [`**Why it matters.** ${scrubForbidden(enrichment?.why || feature.whyItMatters)}`]),
    ...groundedInsight(grounding, feature.summary),
    "",
    "**Concepts before you click**",
    "",
    bullets(conceptsShown),
    "",
    "**Do this**",
    ...stepProvenance(stepsRecord, feature),
    ...sharepointModuleCalloutLines(feature, plan),
    ...waitHeadsUpLines(feature),
    "",
    steps.join("\n"),
    ...subtopicSections(feature, stepsRecord),
    ...expectedResultBlock(feature, shots, TEACH),
    "",
    onceScenarioNote(`**In your scenario.** ${scrubForbidden(applied)}`, echo, stepNum),
    ...onceSampleInput(sampleInputBlock(feature, plan, stepNum - 1, TEACH), echo, stepNum),
    ...markerModuleLines(feature, plan),
    ...screenshotBlock(shots),
    ...differenceLines,
    "",
    "**Check your work**",
    "",
    bullets(checkItems(feature, stepsRecord).map((v) => `[ ] ${scrubForbidden(v)}`)),
    ...onceTroubleshooting(troubleshootingBlock(troubleshootingFeature, TEACH, grounding, stepsRecord?.source === "doc-derived" ? stepsRecord.cautions : []), echo, stepNum),
    ...knowledgeCheckBlock(feature, plan, TEACH, grounding),
    ...citationBlock(grounding),
    ...vendorBlock(vendorRecords),
  ].join("\n");
}

/**
 * The paragraph and list at the top of Step-by-Step in a lab that covers two harnesses: the parts in the order they are
 * taught, which steps each holds, and what a shared step means. Empty for any other lab.
 */
function harnessPartsNote(plan) {
  const info = plan.harnessParts;
  if (!info?.parts?.length) return [];
  const byId = new Map(plan.features.map((f) => [f.id, f]));
  const rows = info.parts.map((part) => {
    const mods = part.moduleIds.map((id) => byId.get(id)).filter(Boolean);
    const span = formatPartSpan(mods[0], mods[mods.length - 1]);
    const what = part.harness ? "" : ` (${SHARED_NOTE.toLowerCase()})`;
    return `**Part ${part.n} - ${part.label}**${what}: ${span}, about ${part.minutes} minutes`;
  });
  return [
    `This lab covers both harnesses, one after another, so no step is repeated. A step marked **${SHARED_NOTE}** is the same in both harnesses and is done once. Where both harnesses have their own version of an idea, each version sits in its own harness part, and the second one says only what is different.`,
    "",
    bullets(rows),
    "",
    "You build one practice agent in each harness: the first in the first harness part, and the second in the second harness part. Keep the two agents separate.",
    "",
  ];
}

function validationSection(plan) {
  const checks = plan.features.flatMap((f) => f.validation.map((v) => `[ ] **${f.name}:** ${scrubForbidden(v)}`));
  const profile = plan.profile;
  const d = describeDeliverable(plan);

  return [
    "## Validation / Success Criteria",
    "",
    "Work through every check below before you call the lab done.",
    "",
    bullets(checks),
    "",
    "**End-to-end test**",
    "",
    bullets(d.validationLead((profile.sampleQuestions || []).map(scrubForbidden))),
    "",
    "If a check fails, the module that owns it is the place to start debugging. Each module lists the exact setting it changed.",
  ].join("\n");
}

function nextStepsSection(plan, groundingByFeature) {
  const lines = ["## Where to Go Next", ""];

  if (plan.deferred.length) {
    lines.push(
      "These modules were taken out of this lab during the build. Add them to a follow-up run:",
      "",
      bullets(plan.deferred.map((d) => `**${d.name}** (${d.minutes} min) - ${d.summary}`)),
      "",
    );
  }

  if (plan.relatedLabs.length) {
    lines.push(
      "Related hands-on labs in this repository go deeper on the same features:",
      "",
      bullets(plan.relatedLabs.map((id) => `\`labs/${id}\``)),
      "",
    );
  }

  lines.push(...furtherLearningBlock(plan, groundingByFeature, TEACH));

  lines.push(describeDeliverable(plan).nextStepsExtension);

  return lines.join("\n");
}

function completeSection(plan) {
  const d = describeDeliverable(plan);
  return [
    "## Lab Complete",
    "",
    `You ${d.pastVerb} **${escapeMarkdown(plan.profile.agentName)}** end to end: ${sentenceList(plan.features.filter((f) => !f.prerequisite).map((f) => f.name))}.`,
    "",
    d.closingTakeaway,
  ].join("\n");
}

/**
 * The "Steps." paragraph when a model wrote some of them.
 *
 * The default builder's promise is that no model writes a step. Opting in to
 * synthesis breaks that promise for the modules it covers, so the lab has to
 * say which modules, and what check replaced the promise.
 */
function synthesizedStepsParagraph({ synthesized, derived, total, provider, dated }) {
  const plural = (n) => (n === 1 ? "" : "s");
  const model = provider && provider !== "none" ? provider : "a language model";
  const curated = total - synthesized - derived;
  return [
    `**Steps.** The click-by-click steps in ${synthesized} of ${total} module${plural(total)} were written by ${model} from that feature's current documentation at build time, and kept only because every step passed a mechanical check against the pages it was written from: each is tied to a word-for-word quote, each bolded label is one the documentation bolds, and each typed value uses only words from the scenario or the page.`,
    derived > 0 ? `${derived} more were read directly off the documentation page, with no model involved.` : "",
    curated > 0
      ? `The other ${curated} use this repository's curated steps, and each of those modules says why${dated ? " and when its steps were last verified by hand" : ""}.`
      : "",
    "Every module names which of these it used.",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * The "Narrative." paragraph. The wording is unchanged from before step
 * synthesis existed whenever no model wrote a step, so existing labs read the
 * same; it only changes to name the modules whose steps a model did write.
 */
function narrativeParagraph({ provider, grounded, synthesized, total, plural, generation }) {
  const drafted = provider && provider !== "none";
  const stepModel = generation.synthesisModel || provider;
  const steps =
    synthesized > 0
      ? `${drafted && stepModel === provider ? "The same model" : stepModel} wrote the steps in ${synthesized} of ${total} module${plural}, under the check described above; no model wrote the steps in the others.`
      : drafted
      ? "No language model wrote any of the steps."
      : "No language model writes the steps either way.";

  if (drafted) {
    return `**Narrative.** The overview and the per-module "In your scenario" passages were drafted with ${provider} on top of that grounded content. ${steps}`;
  }
  const why = generation.llmAvailable ? "The model-written narrative was not used for this build" : "No language model was configured";
  const source = grounded > 0 ? "this repository's curated feature catalog combined with the Microsoft Learn excerpts above" : "this repository's curated feature catalog";
  return `**Narrative.** ${why}, so the overview and the per-module "In your scenario" passages come from ${source}. ${steps}`;
}

/**
 * The "Vendor documentation." paragraph. Only present when a module cites a
 * page outside Microsoft Learn, and worded from what the build actually did:
 * read, failed, or deliberately skipped.
 */
function vendorParagraph(vendor, plan) {
  if (!vendor?.requested) return null;
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const inLab = vendor.inLab ?? vendor.requested;
  const removed = vendor.removedByLinkCheck || 0;
  const removedNote = removed
    ? ` ${plural(removed, "vendor link")} from the catalog ${removed === 1 ? "was" : "were"} left out, because the vendor's site reported ${
        removed === 1 ? "that page" : "those pages"
      } gone when the links were checked.`
    : "";

  if (!inLab) {
    return `**Vendor documentation.** The feature catalog lists documentation published outside Microsoft Learn for this lab, but none of it is cited.${removedNote}`;
  }

  const who = sentenceList((vendor.vendors || []).map((name) => scrubForbidden(name)));
  const lead = `**Vendor documentation.** ${plural(vendor.modules, "module")} also ${
    vendor.modules === 1 ? "cites" : "cite"
  } documentation published outside Microsoft Learn${who ? `, from ${who}` : ""}. Those links come from this repository's feature catalog, which records how stable each page is.`;

  if (!vendor.read && !vendor.failed) {
    return `${lead} They were not read for this build (${scrubForbidden(vendor.skippedBecause || "vendor reads were switched off")}), so each one is marked as unverified where it appears.${removedNote}`;
  }

  const day = (vendor.fetchedAt || "").slice(0, 10);
  return [
    lead,
    `The builder reads a vendor page only from a host on the catalog's allowlist, over HTTPS, re-checking every redirect against the same list.`,
    `${vendor.read} of ${plural(inLab, "vendor page")} cited here ${vendor.read === 1 ? "was" : "were"} read${day ? ` on ${day}` : ""}` +
      (vendor.failed ? `; ${vendor.failed} could not be read and ${vendor.failed === 1 ? "is" : "are"} marked as unverified where ${vendor.failed === 1 ? "it appears" : "they appear"}.` : ".") +
      removedNote,
    `Vendor pages are treated as untrusted: nothing from them is run, and a quoted line is stripped of markup and filtered the same way as a Microsoft Learn excerpt.`,
    `Where a vendor page and Microsoft Learn disagree about ${shortProducts(plan)} itself, follow Microsoft Learn.`,
  ].join(" ");
}

/** Which modules cover a topic that is new on Microsoft Learn, and how far to trust each one's steps. */
function unreviewedTopicsParagraph(plan, stepsByFeature) {
  const topics = plan.features.filter((f) => f.learnTopic && !f.prerequisite);
  if (!topics.length) return null;
  const items = topics.map((f) => {
    const record = stepsByFeature?.get?.(f.id);
    const label = f.stepLabel || `Step ${f.stepOrder ?? f.order}`;
    const read = record?.source === "doc-derived" || record?.stepsInSubtopics || record?.source === "llm-verified";
    return `${label} (${scrubForbidden(f.name)}): ${read ? "steps read from its Learn article, not checked against the product" : "no procedure could be read, so follow the linked article"}`;
  });
  return `**Topics that are new on Microsoft Learn.** ${topics.length} of ${plan.features.length} module${plan.features.length === 1 ? "" : "s"} cover a topic that is not in this repository's reviewed catalog yet: ${items.join("; ")}. They have no quiz, and nothing in them has been checked against the product by hand, so try each one in your own environment before you teach it.`;
}

/**
 * The "Connector names." paragraph. Only present when Microsoft Learn printed a connector's internal name that the builder's
 * table did not know: it says how each was handled, and lists the ones that could not be resolved so they can be added.
 */
function connectorNamesParagraph(info) {
  const resolved = info?.resolved || [];
  const unresolved = info?.unresolved || [];
  if (!resolved.length && !unresolved.length) return null;
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const parts = ["**Connector names.** The lab shows each connector by its display name, as Microsoft Learn titles its reference page."];
  if (resolved.length) {
    parts.push(`${plural(resolved.length, "connector")} that this builder did not know yet ${resolved.length === 1 ? "was" : "were"} looked up on ${resolved.length === 1 ? "its" : "their"} Microsoft Learn connector reference page during the build.`);
  }
  if (unresolved.length) {
    parts.push(
      `${plural(unresolved.length, "connector")} could not be resolved, so the lab shows ${unresolved.length === 1 ? "it" : "each"} as "a connector" followed by its internal name in parentheses: ${unresolved.map((id) => `a connector (${id})`).join(", ")}. Add ${unresolved.length === 1 ? "it" : "them"} to the connector table so the next build shows the display name.`,
    );
  }
  return parts.join(" ");
}

function howToUseSection(plan, generation, stepsByFeature) {
  const grounded = generation.groundedFeatures;
  const derived = generation.docDerivedFeatures ?? 0;
  const verifiedCurated = generation.verifiedCuratedFeatures ?? 0;
  const synthesized = generation.synthesizedFeatures ?? 0;
  const total = plan.features.length;
  const provider = generation.llmProvider;
  const plural = total === 1 ? "" : "s";
  // Every catalog feature carries a verification date once validateCatalog()
  // passes; this guards the wording for a plan built from anything else.
  const dated = plan.features.every((f) => f.lastVerified);
  const check = generation.linkCheck;
  const verifiedDay = (check?.verifiedAt || "").slice(0, 10);
  const generatedDay = (generation.generatedAt || "").slice(0, 10);

  let endpoint = generation.endpoint || "the Microsoft Learn MCP server";
  try {
    endpoint = new URL(generation.endpoint).host;
  } catch {
    /* keep whatever was supplied */
  }

  const lines = [
    "## How This Lab Was Built",
    "",
    `This lab was generated for your selections rather than written by hand. It draws on live Microsoft Learn documentation where it can and on this repository's curated ${shortProducts(plan)} feature catalog where it cannot, and the two age differently — so here is which is which.`,
    "",
    (grounded > 0
      ? `**Citations.** The Microsoft Learn references in ${grounded} of ${total} module${plural} were found by searching the Microsoft Learn MCP server at build time and then scored for relevance, so a page about a different Microsoft product is dropped rather than quoted under a ${shortProducts(plan)} heading.${
          grounded < total ? ` The other ${total - grounded} rely on this repository's curated documentation links instead.` : ""
        }`
      : `**Citations.** No module's references came from a live search on this build. Every link below is a curated documentation link from this repository's feature catalog.`) +
      " " +
      (check?.enabled && check?.verifiedAt
        ? `Every link this lab embeds was then requested once, on ${verifiedDay}, to confirm it still resolves: ${check.checked} checked, ${check.broken} removed for returning an error, ${check.unreachable} kept but unreachable from the machine that built this${
            check.unverifiable ? `, ${check.unverifiable} kept because a vendor site turned the automated check away` : ""
          }.`
        : `Link checking was switched off for this build, so no link below has been confirmed to resolve. Treat every reference as unverified.`),
    "",
    ...(vendorParagraph(generation.vendorDocs, plan) ? [vendorParagraph(generation.vendorDocs, plan), ""] : []),
    ...(connectorNamesParagraph(generation.connectorNames) ? [connectorNamesParagraph(generation.connectorNames), ""] : []),
    synthesized > 0
      ? synthesizedStepsParagraph({ synthesized, derived, total, provider: generation.synthesisModel || provider, dated })
      : derived === total
      ? `**Steps.** The click-by-click steps in every module were read from that feature's current documentation page at build time, not copied from a stored list. Each module names the page it came from and the date it was read.`
      : derived > 0 && verifiedCurated > 0
      ? `**Steps.** The click-by-click steps in ${derived} of ${total} module${plural} were read from that feature's current documentation page at build time. ${verifiedCurated} module${verifiedCurated === 1 ? " uses" : "s use"} this repository's verified curated steps because ${verifiedCurated === 1 ? "its" : "their"} canonical Microsoft Learn article was confirmed live on this build and presents conceptual or reference guidance rather than a single numbered checklist${
          total - derived - verifiedCurated > 0 ? `; the remaining ${total - derived - verifiedCurated} also fall back to curated steps` : ""
        }. Every module states its exact step source, verification date, and canonical Microsoft Learn page.`
      : derived > 0
      ? `**Steps.** The click-by-click steps in ${derived} of ${total} module${plural} were read from that feature's current documentation page at build time. The other ${total - derived} use this repository's curated steps, because no procedure on the page matched the module closely enough to trust. Every module names which of the two it used; the ones read from a page also name that page and the date${
          dated ? ", and the curated ones name the date their steps were last verified by hand and the page they were checked against" : ""
        }.`
      : verifiedCurated > 0
      ? `**Steps.** Each module's canonical Microsoft Learn page was confirmed live on this build, and ${verifiedCurated} of ${total} module${plural} use this repository's recently verified curated steps because those pages present conceptual or reference guidance rather than a single numbered checklist${
          total - verifiedCurated > 0 ? `; the other ${total - verifiedCurated} also use curated steps` : ""
        }. Every module names the date its steps were verified by hand and links the canonical Microsoft Learn page.`
      : `**Steps.** No module's steps could be read from a live documentation page on this build, so every module uses this repository's curated steps. ${
          dated
            ? "Each one says so, and why, and names the date its steps were last verified by hand and the page they were checked against. None of them was checked against the product when this lab was built."
            : "Each one says so, and why. They were accurate when written, but they are not verified against the current product."
        }`,
    "",
    narrativeParagraph({ provider, grounded, synthesized, total, plural, generation }),
    "",
    ...(unreviewedTopicsParagraph(plan, stepsByFeature) ? [unreviewedTopicsParagraph(plan, stepsByFeature), ""] : []),
    // Issue #41's second half. Generated labs live outside `labs/`, are
    // git-ignored, and are therefore never seen by the monthly accuracy audit
    // that re-checks the hand-written labs. Rather than imply a recurring check
    // that does not exist, the lab states its own shelf life and points at the
    // action that actually fixes staleness: build it again, which costs a minute.
    `**This lab is a point-in-time artifact.** ${
      generation.learnConnected !== false
        ? `It was generated on ${generatedDay || "the date shown above"} and grounded against ${endpoint} as that documentation stood that day.`
        : `It was generated on ${generatedDay || "the date shown above"} from this repository's catalog as it stood that day, without reading Microsoft Learn.`
    } It is not part of the monthly accuracy audit that re-checks this repository's hand-written labs, and nothing will re-verify it in place. If you are reading this well after the date above, regenerate it rather than trusting it — the builder will pick up whatever Microsoft has changed since.`,
    "",
    "Product UI changes often. If a step does not match what you see, follow the Microsoft Learn link in that module — that link is the source of truth.",
  ];

  return lines.join("\n");
}

/**
 * Compose the full lab markdown.
 *
 * @param {object} plan planner output
 * @param {Map<string, object>} groundingByFeature featureId -> groundFeature() result
 * @param {Map<string, object>} shotsByFeature featureId -> { reused, capture }
 * @param {object} enrichment { overview?, byFeature?: Map<string, {applied}> }
 * @param {object} generation { groundedFeatures, docDerivedFeatures, llmProvider, generatedAt }
 * @param {Map<string, object>} [stepsByFeature] featureId -> step provenance record
 * @param {Map<string, Array>} [vendorByFeature] featureId -> vendor source records
 */
export function composeLab(
  plan,
  groundingByFeature,
  shotsByFeature,
  enrichment = {},
  generation = {},
  stepsByFeature = new Map(),
  vendorByFeature = new Map(),
) {
  const differences = buildDifferenceBlocks({ ...plan, features: plan.features.filter((f) => !f.prerequisite) }, {
    harnesses: getHarnesses(),
    clean: (text) => escapeMarkdown(scrubForbidden(text)),
    concepts: getConcepts(),
  });
  const pointers = buildHarnessPairPointers(plan, {
    harnesses: getHarnesses(),
    clean: (text) => escapeMarkdown(scrubForbidden(text)),
  });
  const harnessLabel = getHarnesses().find((h) => h.id === plan.harness)?.name;
  const differencesNote = differences.byFeature.size
    ? [
        `This lab is written for the ${harnessLabel || "selected harness"}. Where the same idea works differently on another harness, an expandable **How this differs** note follows the steps: it explains the equivalent steps, terminology, availability, and limits, with sources. Open it only when you need it.`,
        "",
      ]
    : [];

  const d = describeDeliverable(plan);
  const sections = [
    `# ${escapeMarkdown(scrubForbidden(plan.title))}`,
    "",
    `*${d.subtitle(escapeMarkdown(plan.profile.agentName))}*`,
    "",
    metadataTable(plan, generation),
    "",
    "---",
    "",
    overviewSection(plan, enrichment),
    "",
    objectivesSection(plan),
    "",
    timeEstimateSection(plan),
    "",
    prerequisitesSection(plan),
    "",
    scenarioSection(plan),
    "",
    "## Step-by-Step",
    "",
    `Each module below stands on its own, but they are ordered so that every prerequisite is configured before you need it. Work top to bottom. When you export this lab as a ZIP archive, each module is packaged in its own titled folder along with scenario-tailored upload and configuration files in \`sample-files/\`.${
      plan.features.some((f) => f.prerequisite) ? ` Modules labeled **Recap** are short refreshers of lower-level topics before **Step 1**, not ${levelName(plan.level)} content.` : ""
    }`,
    "",
    ...differencesNote,
    ...harnessPartsNote(plan),
    ...markerLines(plan),
  ];

  const echo = plan.harnessParts ? { samples: new Map(), scenarios: new Map(), bullets: new Map() } : null;
  for (const feature of plan.features) {
    sections.push(
      featureSection(
        feature,
        plan,
        groundingByFeature.get(feature.id),
        shotsByFeature.get(feature.id) || { reused: [], capture: [] },
        enrichment.byFeature?.get(feature.id),
        stepsByFeature.get(feature.id),
        vendorByFeature.get(feature.id),
        differences.byFeature.get(feature.id),
        pointers.byFeature.get(feature.id),
        echo,
      ),
      "",
    );
  }

  sections.push(
    validationSection(plan),
    "",
    cleanupSection(plan, TEACH),
    "",
    glossarySection(plan, TEACH),
    "",
    nextStepsSection(plan, groundingByFeature),
    "",
    completeSection(plan),
    "",
    howToUseSection(plan, generation, stepsByFeature),
    "",
  );

  return sections.join("\n").replace(/\n{4,}/g, "\n\n\n").trimEnd() + "\n";
}

export { scrubForbidden, condense };
