/* Step 1: "Search Microsoft Learn topics: find the lab you want to build".
 * One box above the product cards. The person types a topic and sees two lists, labeled for what they are: the topics the portal
 * already knows ("In the portal's topic list") and pages a live Microsoft Learn search found inside the documentation of the
 * products in the product list ("Found on Microsoft Learn just now"). The portal's own results come back at once; the live ones are
 * added when Learn answers, and when Learn cannot be searched a plain sentence says so and the first list still shows.
 * Using a result selects its product (adding it first when it is on the picklist and not in the person's list yet), preselects the
 * topic for the Topics step, and stays on the step so several topics can be chosen; Next carries on.
 * The server side is POST /api/lab-builder/topics/search (portal/lib/lab-builder/topic-search.js). Loaded after the wizard and the
 * My products script; it reuses their state and helpers. */

const LB_TS_MIN = 2;
const LB_TS_LIVE_MIN = 3;
const LB_TS_MAX = 100;
const LB_TS_DEBOUNCE_MS = 250;
const LB_TS_FIRST = 6;

const lbTs = {
  query: "",
  seq: 0,
  timer: null,
  controller: null,
  local: null,
  live: null,
  searching: false,
  error: "",
  showAll: false,
  chosen: new Map(),
  busy: new Set(),
  items: new Map(),
  cache: new Map(),
  notice: "",
  noticeIsError: false,
};

function lbTsEl(id) {
  return document.getElementById(id);
}

/** The words typed, single-spaced and cut to the longest the server accepts. */
function lbTsClean(text) {
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, LB_TS_MAX);
}

async function lbTsCall(body, signal) {
  const res = await fetch("/api/lab-builder/topics/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* a non-JSON failure is reported by status below */
  }
  if (!res.ok) {
    const wait = res.headers?.get?.("Retry-After");
    throw Object.assign(new Error(data?.error || `Request failed (${res.status})`), { status: res.status, wait });
  }
  return data;
}

function lbTsSay(text, isError = false) {
  lbTs.notice = text || "";
  lbTs.noticeIsError = Boolean(isError);
  const el = lbTsEl("lb-tsearch-notice");
  if (!el) return;
  el.textContent = lbTs.notice;
  el.classList.toggle("lb-error", lbTs.noticeIsError);
}

/** What the person is told about the search right now, in one place that is also a live region. */
function lbTsStatusText() {
  if (lbTs.query.length < LB_TS_MIN) return "";
  if (lbTs.error) return lbTs.error;
  if (!lbTs.local) return "Searching the portal's topic list...";
  const total = lbTs.local.total;
  const parts = [total ? `${total} ${total === 1 ? "topic" : "topics"} in the portal's topic list.` : "No topic in the portal's topic list matches."];
  if (lbTs.searching) parts.push("Searching Microsoft Learn...");
  else if (lbTs.live) {
    if (lbTs.live.status !== "ok") parts.push(lbTs.live.message);
    else if (lbTs.live.results.length) parts.push(`${lbTs.live.results.length} more found on Microsoft Learn just now.`);
    else parts.push("Nothing more found on Microsoft Learn just now.");
  }
  return parts.join(" ");
}

function lbTsLevelText(item) {
  if (!Number.isFinite(item.level)) return "Level unknown";
  return `Level ${item.level}${item.levelBasis === "estimated" ? " (estimated)" : ""}`;
}

function lbTsKindText(item) {
  if (item.source === "catalog") return "Curated and reviewed here";
  return item.userAdded ? "Added by you" : "Read from Microsoft Learn, not reviewed here";
}

/** Why a topic cannot join the lab as it is now, or "": a lab has one level and, for Copilot Studio, one agent experience. */
function lbTsBlockReason(item) {
  const locked = lbTs.chosen.size > 0 || labBuilder.chosenSteps.has("tailor");
  if (!locked) return "";
  if (Number.isFinite(item.level) && item.level !== labBuilder.level) {
    return `This lab is at ${lbLevelName(labBuilder.level)}. Change the level in Tailor it to use this topic.`;
  }
  const product = labBuilder.products.find((p) => p.id === item.product);
  if (product?.hasHarnesses && item.harnesses?.length) {
    const current = lbIsBoth() ? labBuilder.harnessOrder : [labBuilder.harness];
    if (!item.harnesses.some((id) => current.includes(id))) {
      return `This lab uses ${lbHarnessName(current[0])}. Change the agent experience in Tailor it to use this topic.`;
    }
  }
  return "";
}

function lbTsActionHtml({ key, attr, title, chosen, blocked }) {
  if (chosen) return '<span class="lb-tresult-state">Chosen</span>';
  if (blocked) return `<span class="lb-tresult-state lb-tresult-block">${escapeHtml(blocked)}</span>`;
  const busy = lbTs.busy.has(key);
  return `<button type="button" class="btn btn-sm" ${attr}="${escapeHtml(key)}"${busy ? " disabled" : ""} aria-label="Use this topic: ${escapeHtml(title)}">${busy ? "Adding..." : "Use this topic"}</button>`;
}

function lbTsMetaHtml(parts, link = "") {
  return `<span class="lb-tresult-meta">${parts.filter(Boolean).map((part) => `<span>${escapeHtml(part)}</span>`).join("")}${link}</span>`;
}

/** A link to the page on Microsoft Learn, at the end of a result's quiet line. */
function lbTsLinkHtml(url, title) {
  return url ? `<span><a class="lb-tresult-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Microsoft Learn<span class="sr-only"> for ${escapeHtml(title)} (opens in a new tab)</span></a></span>` : "";
}

function lbTsLocalRowHtml(item) {
  return `<li class="lb-tresult">
      <div class="lb-tresult-main">
        <span class="lb-tresult-title">${escapeHtml(item.title)}</span>
        ${lbTsMetaHtml([item.productName, lbTsLevelText(item), lbTsKindText(item)], lbTsLinkHtml(item.url, item.title))}
        ${item.summary ? `<span class="lb-tresult-desc">${escapeHtml(item.summary)}</span>` : ""}
      </div>
      ${lbTsActionHtml({ key: item.id, attr: "data-ts-use", title: item.title, chosen: lbTs.chosen.has(item.id), blocked: lbTsBlockReason(item) })}
    </li>`;
}

function lbTsLiveRowHtml(item) {
  const where = item.productKind === "picklist" ? `${item.productName}, not in your list yet` : item.productName;
  return `<li class="lb-tresult">
      <div class="lb-tresult-main">
        <span class="lb-tresult-title">${escapeHtml(item.title)}</span>
        ${lbTsMetaHtml([where, "From Microsoft Learn, not reviewed here"], lbTsLinkHtml(item.url, item.title))}
        ${item.summary ? `<span class="lb-tresult-desc">${escapeHtml(item.summary)}</span>` : ""}
      </div>
      ${lbTsActionHtml({ key: item.url, attr: "data-ts-live", title: item.title, chosen: false, blocked: "" })}
    </li>`;
}

function lbTsResultsHtml() {
  if (lbTs.query.length < LB_TS_MIN) return "";
  const parts = [];
  const local = lbTs.local?.results || [];
  if (local.length) {
    const shown = lbTs.showAll ? local : local.slice(0, LB_TS_FIRST);
    parts.push(`<h4 class="lb-tsearch-heading" id="lb-ts-h-portal">In the portal's topic list <span class="lb-tsearch-count">(${lbTs.local.total})</span></h4>`);
    parts.push(`<ul class="lb-tsearch-list" aria-labelledby="lb-ts-h-portal">${shown.map(lbTsLocalRowHtml).join("")}</ul>`);
    if (local.length > shown.length) parts.push(`<p class="lb-tsearch-more"><button type="button" class="btn btn-sm" data-ts-more>Show ${local.length - shown.length} more</button></p>`);
    else if (lbTs.local.total > local.length) parts.push(`<p class="lb-tsearch-note">These are the best ${local.length} of ${lbTs.local.total}. Add a word to narrow them.</p>`);
  }
  const live = lbTs.live;
  if (live?.status === "ok" && live.results.length) {
    parts.push(`<h4 class="lb-tsearch-heading" id="lb-ts-h-learn">Found on Microsoft Learn just now <span class="lb-tsearch-count">(${live.results.length})</span></h4>`);
    parts.push('<p class="lb-tsearch-note">These pages are not in the portal\'s topic list yet. Using one adds it to your topics and saves it for next time. Nothing about it is reviewed here.</p>');
    parts.push(`<ul class="lb-tsearch-list" aria-labelledby="lb-ts-h-learn">${live.results.map(lbTsLiveRowHtml).join("")}</ul>`);
    const skipped = (live.outside || 0) + (live.notDocumentation || 0);
    if (skipped) parts.push(`<p class="lb-tsearch-note">Microsoft Learn also returned ${skipped} ${skipped === 1 ? "page" : "pages"} outside the products in this list, which ${skipped === 1 ? "is" : "are"} not shown.</p>`);
  }
  return parts.join("");
}

function lbTsChosenHtml() {
  if (!lbTs.chosen.size) return "";
  const items = [...lbTs.chosen.values()]
    .map(
      (item) =>
        `<li class="lb-tresult"><div class="lb-tresult-main"><span class="lb-tresult-title">${escapeHtml(item.title)}</span>${lbTsMetaHtml([item.productName])}</div><button type="button" class="btn btn-sm" data-ts-drop="${escapeHtml(item.id)}" aria-label="Remove ${escapeHtml(item.title)} from the topics you chose">Remove</button></li>`,
    )
    .join("");
  return `<h4 class="lb-tsearch-heading" id="lb-tsearch-chosen-title" tabindex="-1">Topics you chose <span class="lb-tsearch-count">(${lbTs.chosen.size})</span></h4><ul class="lb-tsearch-list" aria-labelledby="lb-tsearch-chosen-title">${items}</ul><p class="lb-tsearch-note">They stay selected when you continue. The Topics step shows them checked, and you can add more there.</p>`;
}

/** Draw the status, the two lists, and the topics chosen so far, keeping the keyboard focus on the same button. */
function lbTsRender() {
  const results = lbTsEl("lb-tsearch-results");
  if (!results) return;
  const active = document.activeElement;
  const focusAttr = results.contains(active) ? ["data-ts-use", "data-ts-live", "data-ts-more"].find((name) => active.hasAttribute?.(name)) : null;
  const focusValue = focusAttr ? active.getAttribute(focusAttr) : null;
  const status = lbTsEl("lb-tsearch-status");
  if (status) status.textContent = lbTsStatusText();
  lbTs.items = new Map();
  for (const item of lbTs.local?.results || []) lbTs.items.set(item.id, item);
  for (const item of lbTs.live?.results || []) lbTs.items.set(item.url, item);
  results.innerHTML = lbTsResultsHtml();
  results.setAttribute("aria-busy", String(lbTs.searching));
  const chosen = lbTsEl("lb-tsearch-chosen");
  if (chosen) chosen.innerHTML = lbTsChosenHtml();
  if (focusAttr) results.querySelector(`[${focusAttr}="${String(focusValue).replace(/["\\]/g, "")}"]`)?.focus();
}

/** Run a search for `query`: the portal's own results first, then Microsoft Learn's. Stale answers are dropped, never shown. */
async function lbTsRun(query) {
  lbTs.seq += 1;
  const seq = lbTs.seq;
  lbTs.controller?.abort?.();
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  lbTs.controller = controller;
  const key = query.toLowerCase();
  lbTs.local = lbTs.cache.get(`portal:${key}`) || null;
  lbTs.live = lbTs.cache.get(`learn:${key}`) || null;
  lbTs.searching = false;
  lbTs.error = "";
  lbTsRender();
  try {
    if (!lbTs.local) {
      const data = await lbTsCall({ query, scope: "portal" }, controller?.signal);
      if (seq !== lbTs.seq) return;
      lbTs.local = data.local;
      lbTs.cache.set(`portal:${key}`, data.local);
    }
    lbTsRender();
    if (query.length >= LB_TS_LIVE_MIN && !lbTs.live) {
      lbTs.searching = true;
      lbTsRender();
      const data = await lbTsCall({ query, scope: "learn" }, controller?.signal);
      if (seq !== lbTs.seq) return;
      lbTs.live = data.live;
      if (data.live?.status === "ok") lbTs.cache.set(`learn:${key}`, data.live);
    }
  } catch (err) {
    if (err?.name === "AbortError" || seq !== lbTs.seq) return;
    if (!lbTs.local) lbTs.error = `The topic search is not available right now.${err.wait ? ` Try again in ${err.wait} seconds.` : ""} You can still choose a product below.`;
    else lbTs.live = { status: "unavailable", message: "Microsoft Learn could not be searched just now, so these are only the topics the portal already knows. Try again in a moment.", results: [] };
  }
  if (seq !== lbTs.seq) return;
  lbTs.searching = false;
  if (lbTs.cache.size > 60) lbTs.cache.delete(lbTs.cache.keys().next().value);
  lbTsRender();
}

function lbTsOnInput() {
  const input = lbTsEl("lb-tsearch-input");
  const text = lbTsClean(input?.value);
  lbTs.query = text;
  lbTs.showAll = false;
  clearTimeout(lbTs.timer);
  lbTs.controller?.abort?.();
  lbTs.seq += 1;
  lbTs.searching = false;
  lbTs.error = "";
  if (text.length < LB_TS_MIN) {
    lbTs.local = null;
    lbTs.live = null;
    lbTsRender();
    return;
  }
  lbTs.timer = setTimeout(() => lbTsRun(text), LB_TS_DEBOUNCE_MS);
}

/** Put a topic into the lab: select its product, make it the lab's level and agent experience when it is the first choice, and check it for the Topics step. */
function lbTsChoose(item) {
  const product = labBuilder.products.find((p) => p.id === item.product);
  if (!product) throw new Error("That topic's product is not in your list.");
  const first = lbTs.chosen.size === 0 && !labBuilder.chosenSteps.has("tailor");
  const notes = [];
  if (first && Number.isFinite(item.level) && item.level !== labBuilder.level) {
    labBuilder.level = item.level;
    labBuilder.chosenSteps.add("tailor");
    notes.push(`The lab is set to ${lbLevelName(item.level)} to match it.`);
  }
  if (first && product.hasHarnesses && item.harnesses?.length) {
    const current = lbIsBoth() ? labBuilder.harnessOrder : [labBuilder.harness];
    if (!item.harnesses.some((id) => current.includes(id))) {
      labBuilder.harness = item.harnesses[0];
      labBuilder.harnessMode = "single";
      labBuilder.chosenSteps.add("tailor");
      notes.push(`The agent experience is set to ${lbHarnessName(labBuilder.harness)} to match it.`);
    }
  }
  labBuilder.selectedProducts.add(product.id);
  // Its group opens, so the card the search just ticked is in view and not folded away.
  if (typeof lbRevealProductGroups === "function") lbRevealProductGroups([product.id]);
  labBuilder.chosenSteps.add("product");
  labBuilder.chosenSteps.add("topics");
  const picks = new Set(labBuilder.picked || []);
  picks.add(item.id);
  labBuilder.picked = picks;
  labBuilder.pickedAuto = false;
  labBuilder.excluded.delete(item.id);
  lbTs.chosen.set(item.id, { id: item.id, title: item.title, productName: product.name });
  lbProductsChanged({ keepPicks: true });
  lbTsSay([`Selected ${product.name} and the topic "${item.title}".`, ...notes, "Choose Next to continue, or search for more topics."].join(" "), false);
}

async function lbTsUseLocal(id) {
  const item = lbTs.items.get(id);
  if (!item || lbTs.busy.has(id) || lbTs.chosen.has(id) || lbTsBlockReason(item)) return;
  lbTs.busy.add(id);
  lbTsRender();
  try {
    lbTsChoose(item);
  } catch (err) {
    lbTsSay(`Could not use this topic: ${String(err.message).replace(/[.\s]*$/, ".")}`, true);
  } finally {
    lbTs.busy.delete(id);
    lbTsRender();
    lbTsEl("lb-tsearch-chosen-title")?.focus?.();
  }
}

/** A page found on Microsoft Learn: add its product when it is only on the picklist, add the page to the topics, then choose it like any other. */
async function lbTsUseLive(url) {
  const item = lbTs.items.get(url);
  if (!item || lbTs.busy.has(url)) return;
  lbTs.busy.add(url);
  lbTsRender();
  try {
    let productId = item.product;
    if (item.productKind === "picklist") {
      productId = await lbProdAdd(item.picklist.root, item.picklist.name, { cards: true });
      if (!productId) throw new Error(`${item.picklist.name} could not be added to your list. The message under the product list says why.`);
    }
    const product = labBuilder.products.find((p) => p.id === productId);
    const body = { url: item.url };
    if ([100, 200, 300].includes(labBuilder.level)) body.level = labBuilder.level;
    if (product?.hasHarnesses && labBuilder.harness) body.harness = labBuilder.harness;
    let topic;
    try {
      topic = (await lbTsCallJson("/api/lab-builder/topics/mine", body)).topic;
    } catch (err) {
      if (err.status === 409 && err.data?.topic) topic = { id: err.data.topic.id, title: err.data.topic.title };
      else throw err;
    }
    await lbLoadLearn();
    lbTsChoose({ id: topic.id, title: topic.title || item.title, product: productId, level: topic.level, levelBasis: "declared", harnesses: topic.harnesses || [] });
    lbTs.live = { ...lbTs.live, results: lbTs.live.results.filter((entry) => entry.url !== url) };
  } catch (err) {
    lbTsSay(`Could not use this topic: ${String(err.message).replace(/[.\s]*$/, ".")}${err.wait ? ` Try again in ${err.wait} seconds.` : ""}`, true);
  } finally {
    lbTs.busy.delete(url);
    lbTsRender();
    if (lbTs.chosen.size) lbTsEl("lb-tsearch-chosen-title")?.focus?.();
  }
}

async function lbTsCallJson(path, body) {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* a non-JSON failure is reported by status below */
  }
  if (!res.ok) throw Object.assign(new Error(data?.error || `Request failed (${res.status})`), { status: res.status, data, wait: res.headers?.get?.("Retry-After") });
  return data;
}

/** Take a topic out of the ones chosen here. The product stays selected. */
function lbTsDrop(id) {
  const item = lbTs.chosen.get(id);
  if (!item) return;
  lbTs.chosen.delete(id);
  labBuilder.picked?.delete(id);
  if (!lbTs.chosen.size && labBuilder.picked && !labBuilder.picked.size) {
    labBuilder.picked = null;
    labBuilder.chosenSteps.delete("topics");
  }
  lbInvalidateSharepointPreview();
  lbRefresh();
  lbTsSay(`Removed "${item.title}". Its product stays selected.`, false);
  lbTsRender();
  lbTsEl("lb-tsearch-input")?.focus?.();
}

/** True while topics chosen from the search are part of the lab. */
function lbSearchHasChosen() {
  return lbTs.chosen.size > 0;
}

/** The wizard calls this when the topic choices start over (a product or level changed, Start over, a draft was opened): the list of topics chosen here no longer matches. */
function lbSearchReset() {
  if (!lbTs.chosen.size && !lbTs.notice) return;
  lbTs.chosen.clear();
  lbTsSay("", false);
  lbTsRender();
}

function lbTsFocusResult(direction) {
  const results = lbTsEl("lb-tsearch-results");
  const buttons = [...(results?.querySelectorAll?.("[data-ts-use],[data-ts-live],[data-ts-more]") || [])].filter((button) => !button.disabled);
  if (!buttons.length) return false;
  const index = buttons.indexOf(document.activeElement);
  if (direction > 0) buttons[Math.min(index + 1, buttons.length - 1)]?.focus();
  else if (index <= 0) lbTsEl("lb-tsearch-input")?.focus();
  else buttons[index - 1]?.focus();
  return true;
}

function lbTsBind() {
  const input = lbTsEl("lb-tsearch-input");
  if (!input || input._lbTsBound) return;
  input._lbTsBound = true;
  input.addEventListener("input", lbTsOnInput);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      const text = lbTsClean(input.value);
      if (text.length >= LB_TS_MIN) {
        clearTimeout(lbTs.timer);
        lbTs.query = text;
        lbTsRun(text);
      }
    } else if (event.key === "ArrowDown") {
      if (lbTsFocusResult(1)) event.preventDefault();
    } else if (event.key === "Escape" && input.value) {
      event.preventDefault();
      input.value = "";
      lbTsOnInput();
    }
  });
  const results = lbTsEl("lb-tsearch-results");
  results?.addEventListener("click", (event) => {
    const use = event.target?.closest?.("[data-ts-use]");
    const live = event.target?.closest?.("[data-ts-live]");
    const more = event.target?.closest?.("[data-ts-more]");
    if (use) lbTsUseLocal(use.getAttribute("data-ts-use"));
    else if (live) lbTsUseLive(live.getAttribute("data-ts-live"));
    else if (more) {
      lbTs.showAll = true;
      lbTsRender();
    }
  });
  results?.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (lbTsFocusResult(event.key === "ArrowDown" ? 1 : -1)) event.preventDefault();
    } else if (event.key === "Escape") {
      event.preventDefault();
      input.focus();
    }
  });
  lbTsEl("lb-tsearch-chosen")?.addEventListener("click", (event) => {
    const drop = event.target?.closest?.("[data-ts-drop]");
    if (drop) lbTsDrop(drop.getAttribute("data-ts-drop"));
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", lbTsBind);
  else lbTsBind();
}
