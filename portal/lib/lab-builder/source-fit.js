/**
 * Does a Microsoft Learn page fit the module that would cite it? (training readiness, risk 8: "the lab text no longer matches the product")
 *
 * `microsoft_docs_search` spans every Microsoft product and every audience. In 19 of 72 local labs the troubleshooting link of
 * Step 1 was a Microsoft Agent Framework page for C# or Python ("Copilot Studio (programming-language-csharp)"): it is about
 * calling a Copilot Studio agent from developer code, not about the maker's screen, but its title and path say "Copilot
 * Studio", so relevance scoring (relevance.js) rated it on-product. Two kinds of page do not fit a module, whatever their title says:
 *
 *   developer code pages  a page under a developer root (agent-framework, semantic-kernel, dotnet, python, ...) or one that carries a
 *                         programming-language pivot. They fit only a module that is itself about code (an SDK, TypeSpec, or a toolkit).
 *   the other harness     a Microsoft Copilot harness article (path microsoft-copilot-studio/agents-experience/) for a module that is
 *                         written for the Standard harness only. The Standard article and the Microsoft Copilot harness article describe
 *                         different screens, and the lab quotes whichever page it finds.
 *
 * relevance.js scores a page that does not fit as off-product, and teaching.js never offers one as a troubleshooting link.
 * Pure: no I/O.
 */

const DEVELOPER_ROOTS = new Set(["agent-framework", "semantic-kernel", "dotnet", "python", "javascript", "typescript", "java", "cpp", "go", "rust", "kiota"]);
const LANGUAGE_PIVOT = /programming-language-[a-z0-9-]+/i;
const MICROSOFT_COPILOT_HARNESS_PATH = /(?:^|\/)microsoft-copilot-studio\/agents-experience(?:\/|$)/i;
const CODE_MODULE_NAME = /\b(?:sdk|typespec|toolkit|visual studio code|vs code|python|c#|csharp|\.net)\b/i;
const LOCALE = /^[a-z]{2}(?:-[a-z]{2})?$/i;

function pathOf(url) {
  try {
    return new URL(String(url)).pathname.toLowerCase();
  } catch {
    return String(url ?? "").toLowerCase();
  }
}

/** True for a page that is about developer code: under a developer root, or carrying a programming-language pivot in its address or title. */
export function isDeveloperCodePage({ url = "", title = "" } = {}) {
  const parts = pathOf(url).split("/").filter(Boolean);
  if (parts.length && LOCALE.test(parts[0])) parts.shift();
  if (DEVELOPER_ROOTS.has(parts[0])) return true;
  return LANGUAGE_PIVOT.test(`${url} ${title}`);
}

/** True for an address in the article set of the other two harnesses (Microsoft Copilot and Customer Conversation share the path agents-experience). */
export function isMicrosoftCopilotHarnessPage(url) {
  return MICROSOFT_COPILOT_HARNESS_PATH.test(pathOf(url));
}

/** True for a module that is itself about code, so a developer page can be its source. */
export function featureWantsCode(feature) {
  if ((feature?.docUrls || []).some((url) => isDeveloperCodePage({ url }))) return true;
  return CODE_MODULE_NAME.test(`${feature?.id || ""} ${feature?.name || ""}`.replace(/-/g, " "));
}

/** True for a module written for the Standard harness and no other. */
export function isStandardOnly(feature) {
  return Array.isArray(feature?.harness) && feature.harness.length === 1 && feature.harness[0] === "standard";
}

/** Whether a source ({ url, title }) may be cited by a module. */
export function sourceFitsModule(source, feature) {
  if (isDeveloperCodePage(source) && !featureWantsCode(feature)) return false;
  if (isMicrosoftCopilotHarnessPage(source?.url) && isStandardOnly(feature)) return false;
  return true;
}
