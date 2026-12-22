import { readFileSync, existsSync, readdirSync, lstatSync } from "fs";
import { isAbsolute, join, relative, resolve } from "path";
import { discoverLabs, getLabPath } from "./labs.js";
import { altProblems } from "./lab-builder/slots.js";
import { scanLabDirectory } from "./lab-builder/lab-gate.js";
import { createTimedCache } from "./timed-cache.js";
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|svg|webp|bmp|avif)$/i;
const TODO_RE = /\b(?:TODO|FIXME|TBD|XXX)\b/i;

/**
 * Every rule id validateLabDir() reports, in report order.
 *
 * Ids are shared with validate_labs.py wherever the two validators check the same
 * thing. scripts/lab-validation-rules.json records which validator owns each id
 * and why a rule lives in only one of them; test/validator.test.js fails when this
 * list, the manifest, and the rules actually reported drift apart.
 */
export const RULE_IDS = Object.freeze([
  "index-exists",
  "has-title",
  "single-title",
  "has-metadata-table",
  "has-difficulty",
  "has-time",
  "has-products",
  "has-tags",
  "has-industry",
  "has-overview",
  "has-objectives",
  "has-steps",
  "min-length",
  "no-todo-markers",
  "no-broken-image-refs",
  "no-broken-relative-links",
  "no-empty-sections",
  "screenshots-exist",
  "image-alt-text",
  "heading-order",
  "code-fence-language",
  "expandable-notes",
  "harness-terminology",
  "assets-dir-clean",
]);

/**
 * Expandable `<details>` notes (the "How this differs on the <other> harness"
 * blocks) must be operable by keyboard and screen reader: every block needs a
 * non-empty `<summary>` as its first child and some content after it, and
 * blocks must be balanced. Code fences are ignored.
 */
export function checkExpandableNotes(content) {
  const text = String(content || "")
    .replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, "")
    .replace(/`[^`\n]*`/g, "");
  const problems = [];
  const opens = [...text.matchAll(/<details\b[^>]*>/gi)].length;
  const closes = [...text.matchAll(/<\/details>/gi)].length;
  if (opens !== closes) problems.push(`Found ${opens} <details> and ${closes} </details>.`);
  let count = 0;
  for (const block of text.matchAll(/<details\b[^>]*>([\s\S]*?)<\/details>/gi)) {
    count += 1;
    const summary = block[1].match(/^\s*<summary\b[^>]*>([\s\S]*?)<\/summary>/i);
    if (!summary || !summary[1].trim()) {
      problems.push(`Block ${count} has no <summary> as its first element.`);
      continue;
    }
    if (!block[1].slice(summary[0].length).trim()) problems.push(`Block ${count} ("${summary[1].trim()}") has no content.`);
  }
  return { count, problems };
}

function extractMeta(content, label) {
  const re = new RegExp(`\\|[^|]*\\*\\*${label}\\*\\*[^|]*\\|\\s*(.+?)\\s*\\|`, "i");
  const match = content.match(re);
  return match ? match[1].trim() : "";
}

function extractTitle(headings) {
  const title = headings.find((heading) => heading.level === 1);
  return title ? title.text.replace(/^[^\w]*/, "").trim() : "Untitled Lab";
}

const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})(.*?)\s*$/;
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*$/;

/**
 * ATX headings outside fenced code blocks.
 *
 * A `# comment` inside a ```powershell block is code, not a heading — counting
 * it made lab 33 fail `single-title`. A fence opens on three or more backticks
 * or tildes and closes on a line of the same character at least as long, as in
 * CommonMark. Leading indentation is allowed on both so fences nested in list
 * items are recognised, and an unclosed fence runs to the end of the file.
 */
function getHeadings(content) {
  const headings = [];
  let fence = null;
  let offset = 0;

  for (const line of content.split("\n")) {
    const start = offset;
    offset += line.length + 1;

    if (fence) {
      if (fence.close.test(line)) fence = null;
      continue;
    }

    const open = line.match(FENCE_OPEN_RE);
    // A backtick fence's info string cannot itself contain a backtick, so a line
    // like ```inline``` is prose, not a fence.
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      const char = open[1][0] === "`" ? "`" : "~";
      fence = { close: new RegExp(`^\\s*${char}{${open[1].length},}\\s*$`) };
      continue;
    }

    const match = line.match(HEADING_RE);
    if (match) {
      headings.push({
        level: match[1].length,
        text: match[2].trim(),
        start,
        end: start + line.length,
      });
    }
  }

  return headings;
}

function stripSectionScaffolding(content) {
  return content
    .replace(/^\s*(?:[-*_]\s*){3,}\s*$/gm, "")
    .trim();
}

/**
 * Markdown with fenced code blanked out, line for line, so line numbers still
 * match. Uses the same fence rules as getHeadings.
 */
function outsideFences(content) {
  let fence = null;
  return content
    .split("\n")
    .map((line) => {
      if (fence) {
        if (fence.close.test(line)) fence = null;
        return "";
      }
      const open = line.match(FENCE_OPEN_RE);
      if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
        const char = open[1][0] === "`" ? "`" : "~";
        fence = { close: new RegExp(`^\\s*${char}{${open[1].length},}\\s*$`) };
        return "";
      }
      return line;
    })
    .join("\n");
}

/**
 * Alt text problems for every image in a lab. Markdown images and `<img>` tags
 * must say what they show and why it matters. An empty alt is correct only for
 * a purely decorative `<img>` marked `role="presentation"` or `aria-hidden`.
 */
export function checkImageAlts(content) {
  const text = outsideFences(content).replace(/`[^`\n]*`/g, "");
  const problems = [];
  let count = 0;
  for (const match of text.matchAll(/!\[([^\]]*)]\(([^)]*)\)/g)) {
    count += 1;
    for (const problem of altProblems(match[1])) problems.push(`${match[2].trim() || "image"}: ${problem}.`);
  }
  for (const match of text.matchAll(/<img\b[^>]*>/gi)) {
    count += 1;
    const tag = match[0];
    const alt = tag.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
    const value = alt ? (alt[1] ?? alt[2] ?? alt[3] ?? "") : null;
    const decorative = /\brole\s*=\s*["']?(?:presentation|none)\b/i.test(tag) || /\baria-hidden\s*=\s*["']?true/i.test(tag);
    const src = tag.match(/\bsrc\s*=\s*["']?([^"'\s>]+)/i)?.[1] || "image";
    if (value === null) problems.push(`${src}: <img> has no alt attribute.`);
    else if (value.trim() === "" && !decorative) problems.push(`${src}: empty alt on an image that is not marked decorative.`);
    else if (value.trim() !== "") for (const problem of altProblems(value)) problems.push(`${src}: ${problem}.`);
  }
  return { count, problems };
}

/** Heading levels that skip, such as an H2 followed directly by an H4. */
export function checkHeadingOrder(headings) {
  const problems = [];
  let previous = 0;
  for (const heading of headings) {
    if (previous && heading.level > previous + 1) {
      problems.push(`"${heading.text}" jumps from H${previous} to H${heading.level}.`);
    }
    previous = heading.level;
  }
  return problems;
}

/** Fenced code blocks that open without a language label. */
export function countUnlabeledFences(content) {
  let fence = null;
  let unlabeled = 0;
  for (const line of content.split("\n")) {
    if (fence) {
      if (fence.close.test(line)) fence = null;
      continue;
    }
    const open = line.match(FENCE_OPEN_RE);
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      const char = open[1][0] === "`" ? "`" : "~";
      fence = { close: new RegExp(`^\\s*${char}{${open[1].length},}\\s*$`) };
      if (!open[2].trim()) unlabeled += 1;
    }
  }
  return unlabeled;
}

function parseImageRefs(content) {
  const refs = [];
  const re = /!\[[^\]]*]\(([^)]+)\)/g;
  let match;

  while ((match = re.exec(content))) {
    let ref = match[1].trim().replace(/^<|>$/g, "");
    const titled = ref.match(/^(.*?)(?:\s+["'][^"']*["'])$/);
    if (titled) ref = titled[1].trim();
    ref = ref.split("#")[0].split("?")[0].trim();

    if (!ref || /^(?:https?:|data:|mailto:)/i.test(ref)) continue;
    refs.push(ref.replace(/\\/g, "/"));
  }

  return refs;
}

/**
 * Relative link targets that point nowhere on disk.
 *
 * The lab builder reads walk-through steps out of live Microsoft Learn pages,
 * and those pages link between themselves with bare slugs — `(nlu-boost-node)`
 * rather than a full URL. Issue #46 absolutizes them when it derives steps; this
 * is the guard that catches one that slips through any other path, since a bare
 * slug renders as a link that silently goes nowhere.
 *
 * This is preventive, not a repair. Measured across all 40 hand-written labs
 * before it was written: 86 relative links, every one of which resolves on disk,
 * and none with the bare-slug shape. That measurement is also why the rule is
 * "does not resolve" rather than "is relative" — the latter would fire 86 times
 * on content that is perfectly correct.
 *
 * Deliberately conservative, because a false positive here blocks a build:
 *   - anything with a scheme is somebody else's problem (link checking covers
 *     http(s) at generation time)
 *   - `#anchor` is in-page
 *   - `/rooted` and `//host` are site-absolute and cannot be resolved from disk
 */
function parseRelativeLinkRefs(content) {
  const refs = [];
  // The leading group excludes `![...]`, which is an image and is checked above.
  const re = /(^|[^!])\[[^\]]*]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
  let match;

  while ((match = re.exec(content))) {
    let ref = match[2].trim().replace(/^<|>$/g, "");
    ref = ref.split("#")[0].split("?")[0].trim();

    if (!ref) continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) continue;
    if (ref.startsWith("#") || ref.startsWith("/")) continue;

    let decoded = ref;
    try {
      decoded = decodeURIComponent(ref);
    } catch {
      /* an undecodable target is still checked as written */
    }
    refs.push(decoded.replace(/\\/g, "/"));
  }

  return [...new Set(refs)];
}

function resolveLabPath(labDir, relativePath) {
  return resolve(labDir, relativePath);
}

function collectAssetFiles(labDir) {
  const assetsDir = join(labDir, "assets");
  if (!existsSync(assetsDir)) return [];

  const files = [];

  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;

      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }

      files.push(full.slice(labDir.length + 1).replace(/\//g, "\\"));
    }
  }

  walk(assetsDir);
  return files;
}

function buildResult(labId, title, tests) {
  const passed = tests.filter((test) => test.status === "pass").length;
  const failed = tests.filter((test) => test.status === "fail").length;
  const warnings = tests.filter((test) => test.status === "warn").length;

  return {
    labId,
    title,
    passed,
    failed,
    warnings,
    total: tests.length,
    tests,
    timestamp: new Date().toISOString(),
  };
}

function missingIndexResult(labId, title, labDir) {
  const tests = [
    { name: "index-exists", status: "fail", message: "index.md is missing." },
    { name: "has-title", status: "fail", message: "Cannot inspect title because index.md is missing." },
    { name: "single-title", status: "fail", message: "Cannot inspect title count because index.md is missing." },
    { name: "has-metadata-table", status: "fail", message: "Cannot inspect metadata because index.md is missing." },
    { name: "has-difficulty", status: "fail", message: "Cannot inspect DIFFICULTY because index.md is missing." },
    { name: "has-time", status: "fail", message: "Cannot inspect TIME because index.md is missing." },
    { name: "has-products", status: "fail", message: "Cannot inspect PRODUCTS because index.md is missing." },
    { name: "has-tags", status: "fail", message: "Cannot inspect TAGS because index.md is missing." },
    { name: "has-industry", status: "fail", message: "Cannot inspect INDUSTRY/INDUSTRIES because index.md is missing." },
    { name: "has-overview", status: "fail", message: "Cannot inspect overview because index.md is missing." },
    { name: "has-objectives", status: "fail", message: "Cannot inspect objectives because index.md is missing." },
    { name: "has-steps", status: "fail", message: "Cannot inspect step headings because index.md is missing." },
    { name: "min-length", status: "fail", message: "Cannot inspect content length because index.md is missing." },
    { name: "no-todo-markers", status: "fail", message: "Cannot inspect TODO markers because index.md is missing." },
    { name: "no-broken-image-refs", status: "fail", message: "Cannot inspect image references because index.md is missing." },
    { name: "no-broken-relative-links", status: "fail", message: "Cannot inspect relative links because index.md is missing." },
    { name: "no-empty-sections", status: "fail", message: "Cannot inspect sections because index.md is missing." },
    { name: "screenshots-exist", status: "fail", message: "Cannot inspect screenshots because index.md is missing." },
    { name: "image-alt-text", status: "fail", message: "Cannot inspect alt text because index.md is missing." },
    { name: "heading-order", status: "fail", message: "Cannot inspect heading order because index.md is missing." },
    { name: "code-fence-language", status: "fail", message: "Cannot inspect code blocks because index.md is missing." },
    { name: "expandable-notes", status: "fail", message: "Cannot inspect expandable notes because index.md is missing." },
    { name: "harness-terminology", status: "fail", message: "Cannot inspect terminology because index.md is missing." },
  ];

  const assets = collectAssetFiles(labDir);
  tests.push({
    name: "assets-dir-clean",
    status: assets.length ? "warn" : "pass",
    message: assets.length
      ? `${assets.length} asset file(s) found but lab content is unavailable to verify references.`
      : "No assets directory content to review.",
  });

  return buildResult(labId, title, tests);
}

export function validateLab(labId) {
  const knownLab = discoverLabs().find((lab) => lab.id === labId);
  const title = knownLab?.title || labId;
  const labDir = getLabPath(labId);

  if (!labDir) {
    throw new Error(`Invalid lab id: ${labId}`);
  }

  if (!existsSync(labDir)) {
    throw new Error(`Lab not found: ${labId}`);
  }

  return validateLabDir(labDir, { labId, title });
}

/**
 * Run the full lab rule set against any directory containing an `index.md`.
 * Used by validateLab() and by the dynamic lab builder for generated labs.
 */
export function validateLabDir(labDir, { labId = labDir, title = labId } = {}) {
  const indexPath = join(labDir, "index.md");
  if (!existsSync(indexPath)) {
    return missingIndexResult(labId, title, labDir);
  }

  const content = readFileSync(indexPath, "utf-8");
  const tests = [];
  const headings = getHeadings(content);
  const finalTitle = extractTitle(headings) || title;
  const metadataRows = content.split(/\r?\n/).filter((line) => /^\|.*\|\s*$/.test(line));
  const difficulty = extractMeta(content, "DIFFICULTY");
  const time = extractMeta(content, "TIME");
  const products = extractMeta(content, "PRODUCTS");
  const tags = extractMeta(content, "TAGS");
  const industry = extractMeta(content, "INDUSTRIES") || extractMeta(content, "INDUSTRY");
  const imageRefs = parseImageRefs(content);
  const brokenImageRefs = imageRefs.filter((ref) => !existsSync(resolveLabPath(labDir, ref)));
  const relativeLinkRefs = parseRelativeLinkRefs(content);
  const brokenRelativeLinks = relativeLinkRefs.filter((ref) => !existsSync(resolveLabPath(labDir, ref)));
  const assetFiles = collectAssetFiles(labDir);
  const referencedAssets = new Set(
    imageRefs
      .map((ref) => ref.replace(/\//g, "\\").replace(/^\.\\/g, ""))
      .filter((ref) => ref.toLowerCase().startsWith("assets\\"))
  );
  const orphanedAssets = assetFiles.filter((file) => !referencedAssets.has(file));
  const unexpectedAssets = assetFiles.filter((file) => !IMAGE_EXT_RE.test(file));
  const emptySections = headings.filter((heading, index) => {
    const nextHeading = headings[index + 1];
    const nextHeadingStart = nextHeading?.start ?? content.length;
    const sectionContent = stripSectionScaffolding(content.slice(heading.end, nextHeadingStart));
    // A section with a child heading (deeper level) is NOT empty — it's a parent container
    if (nextHeading && nextHeading.level > heading.level) return false;
    return sectionContent.length === 0;
  });
  const contentLength = content.replace(/\s+/g, " ").trim().length;
  const stepHeadings = headings.slice(1).filter((heading) => /(?:\b(?:step|chapter|part|use case)\b|(?:^|\s)#?\d+\b)/i.test(heading.text));

  tests.push({
    name: "index-exists",
    status: "pass",
    message: "index.md is present.",
  });
  tests.push({
    name: "has-title",
    status: headings.some((heading) => heading.level === 1) ? "pass" : "fail",
    message: headings.some((heading) => heading.level === 1)
      ? `Found H1 title: ${finalTitle}.`
      : "Missing H1 title heading.",
  });
  const h1Count = headings.filter((heading) => heading.level === 1).length;
  tests.push({
    name: "single-title",
    status: h1Count === 1 ? "pass" : "fail",
    message: h1Count === 1 ? "Found exactly one H1 title." : `Expected exactly one H1 title; found ${h1Count}.`,
  });
  tests.push({
    name: "has-metadata-table",
    status: metadataRows.length >= 3 ? "pass" : "fail",
    message: metadataRows.length >= 3
      ? `Found ${metadataRows.length} metadata table row(s).`
      : "Missing pipe-separated metadata table.",
  });
  tests.push({
    name: "has-difficulty",
    status: difficulty ? "pass" : "fail",
    message: difficulty ? `DIFFICULTY = ${difficulty}.` : "Missing DIFFICULTY value.",
  });
  tests.push({
    name: "has-time",
    status: time ? "pass" : "fail",
    message: time ? `TIME = ${time}.` : "Missing TIME value.",
  });
  tests.push({
    name: "has-products",
    status: products ? "pass" : "fail",
    message: products ? `PRODUCTS = ${products}.` : "Missing PRODUCTS value.",
  });
  tests.push({
    name: "has-tags",
    status: tags ? "pass" : "fail",
    message: tags ? `TAGS = ${tags}.` : "Missing TAGS value.",
  });
  tests.push({
    name: "has-industry",
    status: industry ? "pass" : "fail",
    message: industry ? `INDUSTRY = ${industry}.` : "Missing INDUSTRY or INDUSTRIES field.",
  });
  const overviewRe = /(?:overview|why this lab|why .+ cares|introduction|about this lab)/i;
  const hasOverview = headings.some((heading) => heading.level >= 2 && overviewRe.test(heading.text));
  tests.push({
    name: "has-overview",
    status: hasOverview ? "pass" : "fail",
    message: hasOverview
      ? "Overview section found."
      : "Missing Overview section heading.",
  });
  const objectivesRe = /(?:objectives?|what you will (?:learn|do|build)|what you'?ll (?:learn|do|build))/i;
  const hasObjectives = headings.some((heading) => heading.level >= 2 && objectivesRe.test(heading.text));
  tests.push({
    name: "has-objectives",
    status: hasObjectives ? "pass" : "fail",
    message: hasObjectives
      ? "Objectives section found."
      : "Missing Objectives section heading.",
  });
  tests.push({
    name: "has-steps",
    status: stepHeadings.length ? "pass" : "fail",
    message: stepHeadings.length
      ? `Found ${stepHeadings.length} step/chapter/numbered heading(s).`
      : "Missing step, chapter, part, or numbered task headings.",
  });
  tests.push({
    name: "min-length",
    status: contentLength >= 500 ? "pass" : "fail",
    message: contentLength >= 500
      ? `Content length is ${contentLength} characters.`
      : `Content is only ${contentLength} characters; expected at least 500.`,
  });
  tests.push({
    name: "no-todo-markers",
    status: TODO_RE.test(content) ? "fail" : "pass",
    message: TODO_RE.test(content)
      ? "Found TODO/FIXME/TBD/XXX marker(s) in content."
      : "No TODO-style markers found.",
  });
  tests.push({
    name: "no-broken-image-refs",
    status: brokenImageRefs.length ? "fail" : "pass",
    message: brokenImageRefs.length
      ? `Missing image file(s): ${brokenImageRefs.join(", ")}.`
      : imageRefs.length
      ? `Validated ${imageRefs.length} image reference(s).`
      : "No local image references found.",
  });
  tests.push({
    name: "no-broken-relative-links",
    status: brokenRelativeLinks.length ? "fail" : "pass",
    message: brokenRelativeLinks.length
      ? `Relative link(s) that resolve to nothing: ${brokenRelativeLinks.join(", ")}. A documentation slug such as (nlu-boost-node) must be an absolute URL.`
      : relativeLinkRefs.length
      ? `Validated ${relativeLinkRefs.length} relative link(s).`
      : "No relative links found.",
  });
  tests.push({
    name: "no-empty-sections",
    status: emptySections.length ? "fail" : "pass",
    message: emptySections.length
      ? `Empty section(s): ${emptySections.map((section) => section.text).join(", ")}.`
      : `All ${headings.length} heading section(s) contain content.`,
  });
  tests.push({
    name: "screenshots-exist",
    status: brokenImageRefs.length ? "fail" : "pass",
    message: brokenImageRefs.length
      ? `${brokenImageRefs.length} referenced screenshot/image file(s) are missing.`
      : imageRefs.length
      ? `All ${imageRefs.length} referenced screenshot/image file(s) exist.`
      : "No screenshots referenced in markdown.",
  });

  const altCheck = checkImageAlts(content);
  tests.push({
    name: "image-alt-text",
    status: altCheck.problems.length ? "fail" : "pass",
    message: altCheck.problems.length
      ? `Image alt text problem(s): ${altCheck.problems.join(" ")}`
      : altCheck.count
      ? `All ${altCheck.count} image(s) have specific alt text.`
      : "No images found.",
  });
  const orderProblems = checkHeadingOrder(headings);
  tests.push({
    name: "heading-order",
    status: orderProblems.length ? "fail" : "pass",
    message: orderProblems.length ? `Heading order problem(s): ${orderProblems.join(" ")}` : "Heading levels never skip.",
  });
  const unlabeledFences = countUnlabeledFences(content);
  tests.push({
    name: "code-fence-language",
    status: unlabeledFences ? "warn" : "pass",
    message: unlabeledFences
      ? `${unlabeledFences} code block(s) have no language label. Label each fence (for example \`\`\`powershell) so assistive technology and highlighters know what it holds.`
      : "Every code block is labeled.",
  });

  const expandable = checkExpandableNotes(content);
  tests.push({
    name: "expandable-notes",
    status: expandable.problems.length ? "fail" : "pass",
    message: expandable.problems.length
      ? `Expandable note problem(s): ${expandable.problems.join(" ")}`
      : expandable.count
      ? `${expandable.count} expandable note(s) each have a summary and content.`
      : "No expandable notes found.",
  });

  const harnessName = outsideFences(content).match(/GitHub Copilot harness/gi) || [];
  tests.push({
    name: "harness-terminology",
    status: harnessName.length ? "fail" : "pass",
    message: harnessName.length
      ? `Found "GitHub Copilot harness" ${harnessName.length} time(s). The product name is "Microsoft Copilot harness".`
      : "No incorrect harness product names found.",
  });

  const orphanedImages = orphanedAssets.filter(
    (file) => IMAGE_EXT_RE.test(file) && !file.includes("\\images\\")
  );
  if (orphanedImages.length) {
    tests.push({
      name: "assets-dir-clean",
      status: "warn",
      message: `${orphanedImages.length} unreferenced image file(s) found in assets/.`,
    });
  } else {
    tests.push({
      name: "assets-dir-clean",
      status: "pass",
      message: assetFiles.length
        ? `All ${assetFiles.length} asset file(s) accounted for.`
        : "No assets directory files found.",
    });
  }

  return buildResult(labId, finalTitle, tests);
}

const GENERATED_LAB_ID_RE = /^[a-z0-9][a-z0-9-]{0,99}$/i;

export function validateGeneratedLab(generatedRoot, rawLabId) {
  const labId = String(rawLabId ?? "");
  if (!GENERATED_LAB_ID_RE.test(labId)) {
    return { status: 400, body: { error: "Invalid lab id" } };
  }

  const root = resolve(generatedRoot);
  const labDir = resolve(root, labId);
  const rel = relative(root, labDir);
  if (!rel || rel.startsWith("..") || isAbsolute(rel) || !existsSync(labDir)) {
    return { status: 404, body: { error: "Generated lab not found" } };
  }

  let stats;
  try {
    stats = lstatSync(labDir);
  } catch {
    return { status: 404, body: { error: "Generated lab not found" } };
  }
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    return { status: 404, body: { error: "Generated lab not found" } };
  }

  const indexPath = join(labDir, "index.md");
  const manifestPath = join(labDir, "manifest.json");
  if (!existsSync(indexPath) || !existsSync(manifestPath)) {
    return { status: 404, body: { error: "Generated lab not found" } };
  }

  let title = labId;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    if (typeof manifest?.title === "string" && manifest.title.trim()) {
      title = manifest.title.trim();
    }
  } catch {
    /* fall back to labId or H1 title */
  }

  return { status: 200, body: { ...validateLabDir(labDir, { labId, title }), health: scanLabDirectory(labDir) } };
}

export function validateAllLabs() {
  const labs = discoverLabs();
  const results = labs.map((lab) => validateLab(lab.id));

  return {
    summary: {
      total: results.length,
      passed: results.filter((result) => result.failed === 0).length,
      failed: results.filter((result) => result.failed > 0).length,
      warnings: results.filter((result) => result.warnings > 0).length,
    },
    labs: results,
    timestamp: new Date().toISOString(),
  };
}

/** How long GET /api/validate reuses its answer, in milliseconds (PORTAL_VALIDATE_CACHE_MS; 0 validates every time). */
function validateCacheMs() {
  const raw = Number.parseInt(String(process.env.PORTAL_VALIDATE_CACHE_MS ?? ""), 10);
  return Number.isInteger(raw) && raw >= 0 ? raw : 30_000;
}

// Validating the built-in labs reads every file of every lab on the one thread that answers every request (143 to 344 ms
// each time), so the page and anyone calling the route share one result for a short time. The timestamp in it says when
// it was made. The returned object is shared: read it, do not change it.
const allLabsCache = createTimedCache(validateAllLabs, { ttlMs: validateCacheMs });

/** validateAllLabs, reused for PORTAL_VALIDATE_CACHE_MS (default 30 seconds). */
export function validateAllLabsCached() {
  return allLabsCache.get();
}
