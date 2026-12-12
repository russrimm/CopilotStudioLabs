import { test } from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_THRESHOLD, LEARN_TOPIC_THRESHOLD, cleanStep, deriveSteps, extractLearnCautions, extractProcedures, isVerifiedCanonicalArticle } from "../lib/lab-builder/steps.js";
import { deriveSubtopicSteps } from "../lib/lab-builder/subtopic-steps.js";
import { BLOCKER_CODES, MAX_VERIFIED_CURATED_DAYS, isCuratedFresh } from "../lib/lab-builder/blockers.js";
import { generateLab } from "../lib/lab-builder/generator.js";
import { joinStep, splitStep } from "../lib/lab-builder/sub-steps.js";

test("extractProcedures keeps ordered lists intact across unindented screenshots, callouts, blockquotes, and tables", () => {
  const md = [
    "# Create an autofill column in SharePoint",
    "",
    "## Create a new autofill column",
    "",
    "1. In a SharePoint document library, select **Add column**.",
    "",
    ":::image type=\"content\" source=\"media/add-column.png\" alt-text=\"Add column menu.\":::",
    "",
    "2. In the panel, enter a **Name** and select **Autofill**.",
    "",
    "> [!NOTE]",
    "> Autofill requires pay-as-you-go billing or SharePoint Advanced Management.",
    "",
    "3. Under **Prompt**, enter instructions telling SharePoint what information to extract.",
    "",
    "| Field | Example |",
    "|---|---|",
    "| Contract Date | Extract the effective date in YYYY-MM-DD format |",
    "",
    "4. Select **Test** on a sample file in the library, then select **Save**.",
  ].join("\n");

  const procedures = extractProcedures(md);
  assert.equal(procedures.length, 1);
  assert.equal(procedures[0].items.length, 4);
  assert.match(procedures[0].items[0][0], /\*\*Add column\*\*/);
  assert.match(procedures[0].items[3][0], /\*\*Save\*\*/);
});

test("deriveSteps prefers UI portal tabs over Python/CLI tabs and falls through to runner-up procedures when ranked[0] fails a gate", () => {
  const feature = {
    id: "fdy-deploy-test-model",
    name: "Deploy a model and test in playground",
    summary: "Deploy a foundation model in the Microsoft Foundry portal and validate prompts in the playground.",
    steps: [
      "Open Microsoft Foundry portal.",
      "Select Model catalog.",
      "Choose a model and select Deploy.",
      "Configure deployment name and quota.",
      "Select Deploy and open in Playground.",
      "Submit a test prompt and inspect the output.",
    ],
  };

  const md = [
    "# Deploy models in Microsoft Foundry",
    "",
    "## Deploy a model",
    "",
    "# [Python SDK](#tab/python)",
    "",
    "1. Install the `azure-ai-projects` package in your virtual environment.",
    "2. Authenticate with `DefaultAzureCredential()` in your script.",
    "3. Call `project_client.deployments.begin_create()` with your SKU.",
    "4. Print the response status from the terminal.",
    "",
    "# [Foundry portal](#tab/foundry-portal)",
    "",
    "1. Sign in to the **Microsoft Foundry** portal and open your project.",
    "2. In the left pane, select **Model catalog**, then choose the model you want to deploy.",
    "3. Select **Deploy**, confirm the **Deployment name** and tokens-per-minute quota, and select **Deploy**.",
    "4. When deployment succeeds, select **Open in playground** and submit a test prompt to verify responses.",
    "",
    "---",
  ].join("\n");

  const result = deriveSteps(md, feature, "https://learn.microsoft.com/en-us/azure/foundry/how-to/deploy-models-openai");
  assert.equal(result.ok, true, `expected ok=true, got reason=${result.reason}`);
  assert.equal(result.steps.length, 4, "4-step complete UI procedure passes scaled completeness against 6-step catalog");
  assert.match(result.steps[0], /\*\*Microsoft Foundry\*\*/);
  assert.doesNotMatch(result.steps.join(" "), /pip|DefaultAzureCredential/);
});

test("extractProcedures supports ### Step N headings and guarded UI action bullets while rejecting conceptual bullet lists", () => {
  const stepHeadingMd = [
    "# Configure license assignments",
    "",
    "## Assign Microsoft 365 Copilot licenses",
    "",
    "### Step 1: Open the Licenses page",
    "In the Microsoft 365 admin center, go to **Billing** > **Licenses**.",
    "",
    "### Step 2: Select Microsoft 365 Copilot",
    "Select **Microsoft 365 Copilot** from the product list.",
    "",
    "### Step 3: Assign users or groups",
    "Select **Assign licenses**, add your pilot security group, and select **Assign**.",
  ].join("\n");

  const fromHeadings = extractProcedures(stepHeadingMd);
  assert.equal(fromHeadings.length, 1);
  assert.equal(fromHeadings[0].kind, "step-headings");
  assert.equal(fromHeadings[0].items.length, 3);
  assert.match(fromHeadings[0].items[0][0], /\*\*Open the Licenses page\.\*\*/);

  const actionBulletsMd = [
    "# Configure agent availability",
    "",
    "## Configure agent access in the admin center",
    "",
    "- Sign in to the **Microsoft 365 admin center** as an AI Administrator.",
    "- Navigate to **Agents** > **All agents** in the left navigation.",
    "- Select the target agent from the inventory table.",
    "- Select **Manage availability**, choose the allowed security group, and select **Save**.",
    "",
    "## Key benefits of agent governance",
    "",
    "- **Visibility:** Administrators can see every agent in one inventory.",
    "- **Compliance:** Policies align with Microsoft Purview audit logs.",
    "- **Lifecycle:** Stale or ownerless agents can be blocked centrally.",
    "- **Adoption:** Usage metrics show active users per department.",
  ].join("\n");

  const fromBullets = extractProcedures(actionBulletsMd);
  assert.equal(fromBullets.length, 1, "only the UI action-bullet section is extracted; conceptual bullets are ignored");
  assert.equal(fromBullets[0].kind, "action-bullets");
  assert.equal(fromBullets[0].heading, "Configure agent access in the admin center");
});

test("live conceptual canonical Learn page with fresh curated steps (<= 180 days) completes cleanly with explicit provenance instead of steps-not-derived blocker", async () => {
  const conceptualArticle = [
    "# Choose between authoring harnesses in Microsoft Copilot Studio",
    "",
    "## Overview of Copilot Studio harnesses",
    "",
    "Microsoft Copilot Studio provides distinct authoring harnesses so makers can match orchestration, memory, skills, and channel behavior to their scenario.",
    "Choosing between the Standard harness and the Microsoft Copilot harness shapes how instructions, tools, and lifecycle hooks work across the agent.",
    "",
    "## Compare harness capabilities",
    "",
    "| Capability | Standard harness | Microsoft Copilot harness |",
    "|---|---|---|",
    "| Orchestration | Topics, triggers, and generative actions | Instructions, skills, and lifecycle hooks |",
    "| Memory | Conversation and custom variables | Built-in memory and workspace context |",
    "",
    "## When to choose each harness",
    "",
    "Select the harness before building production workflows so your team designs instructions, connectors, and governance controls for the right runtime.",
  ].join("\n");

  const mockConnect = async () => ({
    ok: true,
    endpoint: "https://learn.microsoft.com/api/mcp",
    call: async (toolName) => {
      if (toolName === "microsoft_docs_search") {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify([
                {
                  title: "Choose between authoring harnesses in Microsoft Copilot Studio",
                  contentUrl: "https://learn.microsoft.com/en-us/microsoft-copilot-studio/authoring-harnesses",
                  content: "Compare authoring harnesses in Microsoft Copilot Studio.",
                },
              ]),
            },
          ],
        };
      }
      if (toolName === "microsoft_docs_fetch") {
        return { content: [{ type: "text", text: conceptualArticle }] };
      }
      return { content: [] };
    },
  });

  // Fresh curated steps (within 180 days of 2026-11-12): no blocker, explicit provenance!
  const freshNow = Date.parse("2026-12-15T00:00:00Z");
  const prevLinkCheck = process.env.LAB_BUILDER_LINK_CHECK;
  process.env.LAB_BUILDER_LINK_CHECK = "on";
  try {
    const cleanBuild = await generateLab(
      {
        products: ["copilot-studio"],
        harness: "microsoft-copilot",
        level: 100,
        features: ["mc-harness-choice"],
        industry: "healthcare",
        roles: ["it"],
      },
      {
        useLearnMcp: true,
        useLlm: false,
        write: false,
        now: freshNow,
        connect: mockConnect,
        checkLink: async (url) => ({ url, status: 200, ok: true }),
      },
    );

    assert.equal(cleanBuild.status, "complete");
    assert.deepEqual(cleanBuild.blockers, []);
    assert.equal(cleanBuild.manifest.grounding.verifiedCuratedModules, 1);
    assert.equal(cleanBuild.manifest.modules[0].steps.reason, "conceptual-page-curated");
    assert.equal(cleanBuild.manifest.modules[0].steps.canonicalVerified, true);
    assert.match(cleanBuild.markdown, /confirmed live on \d{4}-\d{2}-\d{2}/);
    assert.match(cleanBuild.markdown, /presents conceptual or reference guidance rather than a single numbered checklist/);

    // Genuine risk 1: curated steps stale (> 180 days) -> MUST raise steps-not-derived blocker!
    const staleNow = Date.parse("2027-08-01T00:00:00Z");
    assert.equal(isCuratedFresh({ lastVerified: "2026-11-12" }, staleNow), false);
    assert.equal(MAX_VERIFIED_CURATED_DAYS, 180);

    const staleBlocked = await generateLab(
      {
        products: ["copilot-studio"],
        harness: "microsoft-copilot",
        level: 100,
        features: ["mc-harness-choice"],
        industry: "healthcare",
        roles: ["it"],
      },
      {
        useLearnMcp: true,
        useLlm: false,
        write: false,
        now: staleNow,
        connect: mockConnect,
        checkLink: async (url) => ({ url, status: 200, ok: true }),
      },
    );
    assert.equal(staleBlocked.status, "blocked");
    assert.equal(staleBlocked.blockers[0].code, BLOCKER_CODES.STEPS_NOT_DERIVED);

    // Genuine risk 2: canonical verifiedAgainst URL returns HTTP 404 -> MUST raise steps-not-derived blocker!
    const deadCanonicalBlocked = await generateLab(
      {
        products: ["copilot-studio"],
        harness: "microsoft-copilot",
        level: 100,
        features: ["mc-harness-choice"],
        industry: "healthcare",
        roles: ["it"],
      },
      {
        useLearnMcp: true,
        useLlm: false,
        write: false,
        now: freshNow,
        connect: mockConnect,
        checkLink: async (url) => ({ url, status: 404, ok: false }),
      },
    );
    assert.equal(deadCanonicalBlocked.status, "blocked");
    assert.equal(deadCanonicalBlocked.blockers[0].code, BLOCKER_CODES.STEPS_NOT_DERIVED);
  } finally {
    process.env.LAB_BUILDER_LINK_CHECK = prevLinkCheck;
  }

  // Genuine risk 3: short stub or off-topic page is rejected by isVerifiedCanonicalArticle
  assert.equal(
    isVerifiedCanonicalArticle("# 404 Page not found\n\n## Missing\n\nSorry, the requested page was not found.", {
      name: "Choose a harness",
      summary: "Choose between authoring harnesses in Copilot Studio.",
    }),
    false,
  );
});

test("a step's sub-bullets become lettered sub-steps on their own lines and a long step is never cut in the middle", () => {
  const link = "https://learn.microsoft.com/microsoft-copilot-studio/x";
  const step = cleanStep(
    [
      "Use the **Add knowledge** dialog to add a source. You can:",
      "   - Drag and drop files or select the upload area to upload documents directly.",
      "   - Search for a knowledge source by using the search box.",
    ],
    link,
  );
  assert.equal(
    step,
    "Use the **Add knowledge** dialog to add a source. You can:\na. Drag and drop files or select the upload area to upload documents directly.\nb. Search for a knowledge source by using the search box.",
  );
  assert.doesNotMatch(step, /\.\.\.|\u2026|\.;|\(a\)/);

  const wide = cleanStep(
    ["Pick a source:", ...Array.from({ length: 6 }, (_, i) => `   - Option ${i + 1} ${"explains the whole choice in a long sentence ".repeat(4).trim()}.`)],
    link,
  );
  assert.ok(wide.length < 760, "bounded");
  assert.ok(wide.endsWith("\nMore choices are in the linked article."), "the note is its own last line");
  assert.doesNotMatch(wide, /\.\.\.|\u2026/);
});

test("a step keeps Learn's wording, its links, and the letter order in each sub-step", () => {
  const step = cleanStep(
    [
      "Depending on your agent's purposes, you can:",
      "   - [Change your agent's primary AI model](https://learn.microsoft.com/en-us/microsoft-copilot-studio/authoring-select-agent-model);",
      "   - Add triggers;",
      "   - Add [knowledge sources](/en-us/microsoft-copilot-studio/knowledge-copilot-studio).",
    ],
    "https://learn.microsoft.com/en-us/microsoft-copilot-studio/fundamentals-get-started",
  );
  const { lead, subSteps, note } = splitStep(step);
  assert.equal(lead, "Depending on your agent's purposes, you can:");
  assert.deepEqual(subSteps, [
    "[Change your agent's primary AI model](https://learn.microsoft.com/en-us/microsoft-copilot-studio/authoring-select-agent-model).",
    "Add triggers.",
    "Add [knowledge sources](https://learn.microsoft.com/en-us/microsoft-copilot-studio/knowledge-copilot-studio).",
  ]);
  assert.equal(note, "");
  assert.equal(joinStep(lead, subSteps, note), step, "splitStep and joinStep are inverses");
  assert.equal(cleanStep(["Select **Save**."], "https://learn.microsoft.com/x"), "Select **Save**.", "a step with no list stays one line");
});

test("cautions are the page's own Important, Warning, and Limitations sentences, whole and without links", () => {
  const page = [
    "# Publish an agent",
    "",
    "Note",
    "",
    "This article describes features used in agents powered by the standard harness.",
    "",
    "Important",
    "",
    "Changes you make after publishing don't take effect until you publish again. See [the guide](https://example.invalid/guide) for more.",
    "",
    "Warning",
    "",
    "This article includes information about a different feature.",
    "",
    "## Limitations",
    "",
    "- Each agent can have at most 20 channels connected at the same time in this example.",
    "- Short.",
    "",
    "```",
    "Important",
    "",
    "A caution inside a code sample is not a caution.",
    "```",
    "",
    "Caution",
    "",
    "A sentence that runs far past the limit " + "and keeps going ".repeat(30) + "without ever stopping",
  ].join("\n");
  const cautions = extractLearnCautions(page, "https://learn.microsoft.com/en-us/x/y");
  assert.deepEqual(cautions, [
    "Changes you make after publishing don't take effect until you publish again. See the guide for more.",
    "Each agent can have at most 20 channels connected at the same time in this example.",
  ]);
  assert.deepEqual(extractLearnCautions("", "https://learn.microsoft.com/x"), []);
});

test("a page of independent how-tos is not merged into one long walkthrough, and a short merge of adjacent sections still is", () => {
  const feature = {
    id: "fx",
    name: "Add knowledge sources to an agent",
    summary: "Add sources to an agent and verify they are used.",
    steps: [
      "In **Agent Builder**, select **New agent**, and then **Skip**.",
      "In the **Knowledge** section, add sources with **Search**, **Enter URL**, **Browse**, or **Upload**.",
      "Wait until sources no longer show **Preparing**.",
      "On the **Try it** tab, ask a question answered by one source.",
    ],
  };
  const section = (title, items) => `## ${title}\n\n${items.map((text, i) => `${i + 1}. ${text}`).join("\n")}\n`;
  const independent = [
    section("Add knowledge sources", ["In Microsoft 365 Copilot, choose the entry in the left pane.", "Pick a way to describe the agent in the chat box.", "Choose **Skip** when you want to fill in the fields yourself.", "Confirm the page opened."]),
    section("Add knowledge on the Configure tab", ["Open the **Knowledge** section of the page.", "Choose **Search** to look for items.", "Pick **Enter URL** to paste a link.", "Review the list that appears."]),
    section("Attach files from your device", ["Choose **Browse** to attach cloud files.", "Select **Upload** to add a file from your device.", "Review the file list.", "Confirm each file is listed."]),
    section("Check the sources", ["Wait until a source no longer shows **Preparing**.", "Open the **Try it** tab.", "Ask a question that one source answers.", "Review the answer."]),
  ].join("\n");
  const refused = deriveSteps(independent, feature, "https://learn.microsoft.com/plugins/x");
  assert.equal(refused.ok, false, "four separate how-tos are not one walkthrough, so the curated steps stay");

  const adjacent = [
    section("Add knowledge sources", ["In Agent Builder, select **New agent**.", "Select **Skip**.", "Open the **Knowledge** section."]),
    section("Verify your knowledge sources", ["Wait until sources no longer show **Preparing**.", "Select the refresh button.", "On the **Try it** tab, ask a question."]),
  ].join("\n");
  const derived = deriveSteps(adjacent, feature, "https://learn.microsoft.com/plugins/x");
  assert.equal(derived.ok, true);
  assert.equal(derived.steps.length, 6);
});

test("a placeholder in angle brackets inside a code span is kept, and HTML tags are still removed", () => {
  const step = cleanStep(["Enter a SharePoint link such as `.../sites/<site-name>/...` and press **Enter** <b>now</b>."], "https://learn.microsoft.com/plugins/x");
  assert.match(step, /`\.\.\.\/sites\/<site-name>\/\.\.\.`/);
  assert.doesNotMatch(step, /<\/?b>/);
});

// ── Learn-only topics: a pick has no curated steps to be checked against, so it has to clear a higher bar ──

const learnOnly = (name, summary, extra = {}) => ({
  id: `learn-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
  name,
  summary,
  steps: [`[Unverified] Open the Microsoft Learn article **${name}** (linked under Sources) and follow its procedure. No reviewed steps exist for this topic yet.`],
  learnTopic: { url: "https://learn.microsoft.com/x", urls: ["https://learn.microsoft.com/x"] },
  ...extra,
});
const LEARN_URL = "https://learn.microsoft.com/en-us/x";
const KNOWLEDGE_SUMMARY = "Add knowledge sources to your declarative agent so it answers from your content.";
const DEVELOPER_PAGE = [
  "# Add knowledge sources to your declarative agent",
  "",
  "## Add knowledge sources to your agent",
  "",
  "1. Create an app registration for your environment and note the client ID.",
  "2. Get a bearer token to authenticate, then create the knowledge sources resource.",
  "3. Check whether a knowledge source already exists by using the following curl request.",
  "4. If none exists, create it with a POST request to the knowledge sources endpoint.",
  "5. Run the curl request again to confirm the new knowledge source exists.",
].join("\n");

test("a Learn-only topic is refused a section that scored under 0.50: it was never the right one", () => {
  const md = [
    "# Rate limits and regions for evaluation",
    "",
    "## Bring your own storage",
    "",
    "1. Create and connect your storage account to the project at the resource level.",
    "2. Make sure the connected storage account has access to all projects.",
    "3. Give the managed identity the **Storage Blob Data Owner** permission on the account.",
  ].join("\n");
  const feature = learnOnly("Rate limits, region support, and enterprise features for evaluation", "Understand the rate limits, supported regions, and enterprise features for evaluation runs.");
  const result = deriveSteps(md, feature, LEARN_URL);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "low-confidence");
  assert.ok(result.score >= DEFAULT_THRESHOLD && result.score < LEARN_TOPIC_THRESHOLD, `the section scored ${result.score}: above the old floor, under the new one`);
  assert.equal(LEARN_TOPIC_THRESHOLD > DEFAULT_THRESHOLD, true);
});

test("a Learn-only topic never takes a developer's commands and HTTP calls, while a developer topic keeps them", () => {
  const maker = deriveSteps(DEVELOPER_PAGE, learnOnly("Add knowledge sources to your declarative agent", KNOWLEDGE_SUMMARY), LEARN_URL);
  assert.equal(maker.ok, false);
  assert.equal(maker.reason, "developer-steps");
  assert.ok(maker.score >= LEARN_TOPIC_THRESHOLD, `it scored ${maker.score}, so only the developer-steps gate stops it`);

  const foundry = deriveSteps(DEVELOPER_PAGE, learnOnly("Add knowledge sources to your declarative agent", KNOWLEDGE_SUMMARY, { product: "ai-foundry" }), LEARN_URL);
  assert.equal(foundry.ok, true, "Microsoft Foundry is a developer product");

  const toolkit = [
    "# Install the toolkit",
    "",
    "## Install from the Visual Studio Marketplace",
    "",
    "1. Open the toolkit extension page in the Visual Studio Marketplace.",
    "2. Select **Install** and then run `npm install` in the project folder.",
    "3. Run `az login` and sign in with your account.",
    "4. Select **Reload** in Visual Studio Code.",
  ].join("\n");
  assert.equal(deriveSteps(toolkit, learnOnly("Install the Microsoft Foundry Toolkit for Visual Studio Code", "Install the toolkit for Visual Studio Code."), LEARN_URL).ok, true, "a topic that says toolkit or code keeps its commands");

  // One command among five clicks does not make a maker's topic a developer's.
  const mostlyClicks = [
    "# Convert your agent",
    "",
    "## Update your app manifest",
    "",
    "1. In Visual Studio Code, open the app manifest file for your agent.",
    "2. Select **Convert** on the **Agent** tab and choose **Custom engine agent**.",
    "3. Select **Save** and then **Publish** to apply the change.",
    "4. Select **Test** and send a message in the chat pane.",
    "5. Select **Done** when the agent answers.",
  ].join("\n");
  assert.equal(deriveSteps(mostlyClicks, learnOnly("Convert your declarative agent to a custom engine agent", "Convert your agent and update its app manifest."), LEARN_URL).ok, true);
});

test("a Learn-only topic skips a section that explains and takes the procedure after it", () => {
  const feature = learnOnly("How retrieval augmented generation works", "Learn how retrieval augmented generation works and how to create an index for it.");
  const explains = [
    "# How retrieval augmented generation works",
    "",
    "## How does retrieval augmented generation work?",
    "",
    "1. **Retrieve**: The app queries an index to find relevant content for the retrieval augmented generation question.",
    "2. **Augment**: The app combines the question and the retrieved content into a prompt.",
    "3. **Generate**: The model answers from the retrieved content and cites it.",
  ].join("\n");
  const alone = deriveSteps(explains, feature, LEARN_URL);
  assert.equal(alone.ok, false);
  assert.equal(alone.reason, "conceptual-section");
  assert.ok(alone.score >= LEARN_TOPIC_THRESHOLD);

  const withProcedure = [
    explains,
    "",
    "## Create an index for retrieval augmented generation",
    "",
    "1. Open your project and select **Indexes**.",
    "2. Select **Create index** and choose a data source.",
    "3. Select **Save** and wait for the index to finish.",
  ].join("\n");
  const picked = deriveSteps(withProcedure, feature, LEARN_URL);
  assert.equal(picked.ok, true);
  assert.equal(picked.heading, "Create an index for retrieval augmented generation");
  assert.match(picked.steps[0], /\*\*Indexes\*\*/);

  const publish = [
    "# Publish an agent",
    "",
    "## Publish your agent",
    "",
    "1. Open your agent and select **Publish**.",
    "2. Review the summary and select **Publish** again to confirm.",
    "3. Select **Channels** and choose **Microsoft Teams**.",
    "4. Select **Make available** and copy the link.",
  ].join("\n");
  assert.equal(deriveSteps(publish, learnOnly("Publish your agent to Microsoft Teams", "Publish your agent and make it available in Microsoft Teams."), LEARN_URL).ok, true, "a real procedure is still read");
});

test("a sub-topic is judged like its topic: a Microsoft Foundry sub-topic keeps its developer steps, another product's does not", async () => {
  const parent = (product) => ({
    id: "learn-topic",
    name: "Knowledge sources",
    ...(product ? { product } : {}),
    learnTopic: { subtopics: [{ id: "learn-topic-sub", title: "Add knowledge sources to your declarative agent", url: "https://learn.microsoft.com/azure/x/sub", summary: KNOWLEDGE_SUMMARY }] },
  });
  const read = (feature) => deriveSubtopicSteps({ ok: true }, feature, { fetchPage: async () => ({ markdown: DEVELOPER_PAGE, fetchedAt: "2026-12-12T00:00:00.000Z" }) });
  const [foundry] = await read(parent("ai-foundry"));
  assert.equal(foundry.source, "doc-derived");
  const [other] = await read(parent(null));
  assert.equal(other.source, "catalog-fallback");
  assert.equal(other.reason, "developer-steps");
});
