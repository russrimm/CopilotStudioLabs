// ── Topics that left the list ───────────────────────────────────────────────
// A topic can leave the topic list while a person still has it selected: a draft saved earlier, a tab left open across a
// refresh, a lab opened for editing. The portal then says which topic went, by its title, takes it out of the selection, and
// offers a topic that covers the same subject when one clearly does. Nobody is sent to repeat a step by hand.
//
// The server tells the page which selected topics it ignored (`unknownSelected` in the recommendation) and, when a build still
// names one, answers 422 with `unknownTopics`. Loaded after lab-builder-wizard.js and lab-builder-drafts.js, which call the
// lbMissing... hooks below when they exist.

const lbMissing = {
  // Topics taken out of the selection that the person has not acted on yet: { id, title, replacement, said }.
  items: [],
  // A build the server refused for topics it no longer has: { items }.
  problem: null,
  // Every topic title this page has seen, so a topic that vanishes can still be named the way the person knew it.
  titles: new Map(),
  // The sentence put in the status slot, so it can be taken back when the person moves on.
  announced: "",
  // True while a draft is being put back: its own notice says what was left out, so nothing else is announced.
  quiet: false,
};

/** A readable name made from a topic id, for a topic no list has a title for. */
function lbMissingSlugTitle(id) {
  const text = String(id || "").replace(/^learn-/, "").split("-").filter(Boolean).join(" ");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "A topic you chose";
}

function lbMissingRemember(entries) {
  for (const entry of entries || []) {
    const title = entry?.title || entry?.name;
    if (entry?.id && title) lbMissing.titles.set(entry.id, String(title));
  }
}

function lbMissingRememberRec(rec) {
  if (!rec) return;
  lbMissingRemember([...(rec.concepts || []).flatMap((c) => c.topics || []), ...(rec.levelUnknown?.topics || []), ...(rec.prerequisites?.topics || [])]);
}

/** The title the person knew the topic by, else the server's, else a readable name made from the id. */
function lbMissingTitleOf(id, entry) {
  return lbMissing.titles.get(id) || (entry && typeof entry === "object" && entry.title) || lbMissingSlugTitle(id);
}

/** Up to three names, then "and N more". */
function lbMissingNames(titles) {
  const quoted = titles.map((title) => `"${title}"`);
  const shown = quoted.slice(0, 3);
  const more = quoted.length - shown.length;
  const list = more > 0 ? [...shown, `${more} more`] : shown;
  return list.length <= 2 ? list.join(" and ") : `${list.slice(0, -1).join(", ")}, and ${list[list.length - 1]}`;
}

/** What was taken out, in plain words. */
function lbMissingSentence(items) {
  if (items.length === 1) {
    return `The topic "${items[0].title}" is no longer in the Microsoft Learn topic list, so it was taken out of your lab. Pick another topic if you still need that subject.`;
  }
  return `These topics are no longer in the Microsoft Learn topic list, so they were taken out of your lab: ${lbMissingNames(items.map((item) => item.title))}. Pick other topics if you still need those subjects.`;
}

/** What a build the server refused says: the same words the server uses, with the titles this page knows. */
function lbMissingBuildSentence(items) {
  const names = items.map((item) => item.title);
  const list = names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
  return items.length === 1
    ? `This topic is no longer in the Microsoft Learn topic list: ${list}. Remove it and build again.`
    : `These topics are no longer in the Microsoft Learn topic list: ${list}. Remove them and build again.`;
}

function lbMissingStatusText() {
  return document.getElementById("lb-draft-status")?.textContent || "";
}

/** Take back the sentence this module put in the status slot, but never someone else's message. */
function lbMissingTakeBackStatus() {
  if (lbMissing.announced && lbMissingStatusText() === lbMissing.announced && typeof lbDraftAnnounce === "function") lbDraftAnnounce("");
  lbMissing.announced = "";
}

/** The topics a selection named that the list does not have are taken out, and the person is told once. Returns true when any were. */
function lbMissingOnRec(rec) {
  lbMissingRememberRec(rec);
  const found = Array.isArray(rec?.unknownSelected) ? rec.unknownSelected : [];
  const items = [];
  for (const entry of found) {
    const id = typeof entry === "string" ? entry : entry?.id;
    if (!id) continue;
    labBuilder.picked?.delete(id);
    items.push({ id, title: lbMissingTitleOf(id, entry), replacement: entry?.replacement || null, said: false });
  }
  if (!items.length) return false;
  lbMissingAdd(items);
  return true;
}

function lbMissingAdd(items) {
  for (const item of items) {
    if (!lbMissing.items.some((known) => known.id === item.id)) lbMissing.items.push(item);
  }
  lbMissingRender();
}

/** Forget what is waiting (a fresh start, a new draft, a successful build, or the person acting on it). Titles stay. */
function lbMissingReset() {
  lbMissing.items = [];
  lbMissing.problem = null;
  lbMissing.quiet = false;
  lbMissingTakeBackStatus();
  lbMissingRender();
}

function lbMissingOfferHtml(item) {
  return `<span class="lb-missing-offer">Add "${escapeHtml(item.replacement.title)}" instead? <button type="button" class="lb-link-btn" data-missing-add="${escapeHtml(item.replacement.id)}" data-missing-for="${escapeHtml(item.id)}">Add it</button></span>`;
}

/** One line for Review and build: what was taken out, a way to choose another, and any replacement on offer. */
function lbMissingNoteHtml() {
  if (lbMissing.problem) {
    const noun = lbMissing.problem.items.length === 1 ? "it" : "them";
    return `<p class="lb-missing-text" role="alert">${escapeHtml(lbMissingBuildSentence(lbMissing.problem.items))}</p>
      <p class="lb-missing-actions"><button type="button" class="btn btn-primary btn-sm" data-missing-remove>Remove ${noun} and build</button> <button type="button" class="lb-link-btn" data-missing-choose>Choose another topic</button></p>`;
  }
  const offers = lbMissing.items.filter((item) => item.replacement).map(lbMissingOfferHtml).join(" ");
  return `<p class="lb-missing-text">${escapeHtml(lbMissingSentence(lbMissing.items))} <button type="button" class="lb-link-btn" data-missing-choose>Choose another topic</button></p>${offers ? `<p class="lb-missing-actions">${offers}</p>` : ""}`;
}

/** An offer to add a replacement, for the Topics step's notices. */
function lbMissingOffersHtml() {
  return lbMissing.items
    .filter((item) => item.replacement)
    .map((item) => `<div class="lb-warning" role="status">${lbMissingOfferHtml(item)}</div>`)
    .join("");
}

function lbMissingBindTopics(host) {
  for (const button of host?.querySelectorAll?.("[data-missing-add]") || []) {
    button.addEventListener("click", () => void lbMissingAddReplacement(button.getAttribute("data-missing-add"), button.getAttribute("data-missing-for")));
  }
}

/**
 * Show what is waiting: in the status slot on the steps before Review and build, and as one plain line above the topics on
 * Review and build. Each is said once; the line on Review and build stays until the person acts on it.
 */
function lbMissingRender() {
  const note = document.getElementById("lb-missing-note");
  const onReview = labBuilder.step === LB_STEP.review;
  const waiting = lbMissing.items.filter((item) => !item.said);
  if (lbMissing.problem || (lbMissing.items.length && onReview)) {
    lbMissingTakeBackStatus();
    if (note) {
      note.hidden = false;
      note.innerHTML = lbMissingNoteHtml();
      note.querySelector?.("[data-missing-choose]")?.addEventListener("click", lbMissingChooseAnother);
      note.querySelector?.("[data-missing-remove]")?.addEventListener("click", () => void lbMissingRemoveAndBuild());
      lbMissingBindTopics(note);
    }
    if (!lbMissing.problem && waiting.length && !lbMissing.quiet && typeof lbDraftSay === "function") lbDraftSay(lbMissingSentence(lbMissing.items));
    if (!lbMissing.quiet) for (const item of lbMissing.items) item.said = true;
    return;
  }
  if (note) {
    note.hidden = true;
    note.innerHTML = "";
  }
  if (!lbMissing.items.length) {
    lbMissingTakeBackStatus();
    return;
  }
  if (waiting.length && !lbMissing.quiet && typeof lbDraftAnnounce === "function") {
    lbMissing.announced = lbMissingSentence(lbMissing.items);
    lbDraftAnnounce(lbMissing.announced);
    for (const item of lbMissing.items) item.said = true;
  }
}

/** A draft being put back says what was left out in its own notice; what it found missing counts as said. */
function lbMissingSettle() {
  lbMissing.quiet = false;
  for (const item of lbMissing.items) item.said = true;
}

/** Back to Topics to pick again. */
function lbMissingChooseAnother() {
  lbMissing.items = [];
  lbMissing.problem = null;
  lbMissingTakeBackStatus();
  lbGoToStep(LB_STEP.topics);
}

/** A replacement the person accepted joins the selection. */
async function lbMissingAddReplacement(id, forId) {
  if (!id) return;
  const item = lbMissing.items.find((entry) => entry.id === forId);
  if (item) item.replacement = null;
  labBuilder.picked = new Set(labBuilder.picked || labBuilder.rec?.selectedIds || []);
  labBuilder.picked.add(id);
  labBuilder.pickedAuto = false;
  labBuilder.chosenSteps.add("topics");
  lbMissingRender();
  await lbRefresh();
  if (labBuilder.step === LB_STEP.review) await lbPreview();
}

/** A build is starting: a refusal from the last one is cleared, and the line that showed it goes away. */
function lbMissingStartBuild() {
  if (!lbMissing.problem) return;
  lbMissing.problem = null;
  lbMissingRender();
}

/** A build the server refused: say which topics it no longer has, with one button that removes them and builds again. */
function lbMissingOnBuildProblem(data) {
  const items = (data.unknownTopics || [])
    .filter((entry) => entry?.id)
    .map((entry) => ({ id: entry.id, title: lbMissingTitleOf(entry.id, entry), replacement: null, said: true }));
  if (!items.length) return false;
  lbMissing.problem = { items };
  lbMissingRender();
  // The review panel gives way to the build progress while a build runs, so focus waits until it is back.
  setTimeout(() => {
    const button = document.querySelector("#lb-missing-note [data-missing-remove]");
    button?.focus?.();
    button?.scrollIntoView?.({ block: "nearest" });
  }, 0);
  return true;
}

/** A preview the server refused for the same reason: take the topics out of the selection and ask again. */
async function lbMissingOnPreviewProblem(data) {
  const items = [];
  for (const entry of data.unknownTopics || []) {
    if (!entry?.id) continue;
    labBuilder.picked?.delete(entry.id);
    items.push({ id: entry.id, title: lbMissingTitleOf(entry.id, entry), replacement: null, said: false });
  }
  if (!items.length) return false;
  lbMissingAdd(items);
  await lbRefresh();
  return true;
}

/** "Remove it and build": take exactly those topics out and build again with nothing else changed. */
async function lbMissingRemoveAndBuild() {
  const problem = lbMissing.problem;
  if (!problem) return;
  lbMissing.problem = null;
  for (const { id } of problem.items) {
    labBuilder.picked?.delete(id);
    labBuilder.excluded.delete(id);
    labBuilder.step7Removed.delete(id);
  }
  lbMissingRender();
  await lbRefresh();
  if (!lbSelectedCount()) {
    lbMissingChooseAnother();
    if (typeof lbDraftAnnounce === "function") lbDraftAnnounce(`${problem.items.length === 1 ? "That topic is" : "Those topics are"} no longer available, and no other topic is selected. Choose a topic to continue.`);
    return;
  }
  await lbPreview();
  await lbGenerate();
}
