// ── The PowerPoint theme step of the lab builder wizard ─────────────────────
// Step 4 lets the person choose the look of the lab's PowerPoint decks and documents: Automatic (a different curated palette for
// each training deck, as labs have always been built), one of the curated palettes, or Match my brand profile (the profile's
// colors, font, and logo, offered only when the profile sets any). Every choice shows sample slides, so nobody has to guess:
// the palettes show pictures the real deck renderer drew (served from /theme-previews/), and the brand choice shows slides drawn
// live from the profile's colors and font, labeled as a drawing.
//
// The server owns the list (GET /api/lab-builder/deck-themes); this file only draws it and keeps the choice in
// labBuilder.deckTheme (lab-builder-wizard.js). The wizard calls lbThemeRender, lbThemeSyncReview, lbThemeReset, lbThemeDefault, and
// lbThemeName only when they exist, so the wizard also works without this file.

const lbTheme = {
  catalog: null,
  // The brand profile id the loaded list was built for ("" is the active profile), so a different profile loads its own list.
  forProfile: null,
  loading: null,
  error: "",
  token: 0,
  bound: false,
};

const LB_THEME_COLOR = /^#[0-9a-f]{6}$/i;

function lbThemeProfileId() {
  const profile = typeof lbBrandProfile === "function" ? lbBrandProfile() : null;
  return profile?.id || "";
}

/** The theme the step suggests: the brand profile when it sets a look, otherwise Automatic. */
function lbThemeDefault() {
  return lbTheme.catalog?.defaultTheme === "brand" ? "brand" : "auto";
}

function lbThemeEntry(id) {
  return (lbTheme.catalog?.themes || []).find((entry) => entry.id === id) || null;
}

/** The plain-words name of a theme, with the brand profile's name when that is the choice. */
function lbThemeName(theme) {
  if (theme === "brand") {
    const profile = typeof lbBrandProfile === "function" ? lbBrandProfile() : null;
    const name = profile?.name || lbTheme.catalog?.brand?.profileName || "";
    return name ? `Match my brand profile (${name})` : "Match my brand profile";
  }
  const entry = lbThemeEntry(theme);
  if (entry) return entry.name;
  if (theme === "auto") return "Automatic";
  return String(theme).replace(/-/g, " and ").replace(/^./, (c) => c.toUpperCase());
}

/**
 * The theme the lab gets, and why when it is not the one chosen: "Match my brand profile" with a profile that sets no colors,
 * font, or logo has nothing to match, so the lab uses the automatic palette (the server does the same and says so).
 */
function lbThemeEffective() {
  const theme = lbDeckTheme();
  if (theme === "brand" && lbTheme.catalog && !lbTheme.catalog.brand?.available) {
    return { theme: "auto", note: "The brand profile for this lab sets no colors, font, or logo, so there is nothing to match. The decks use the automatic palette." };
  }
  return { theme, note: "" };
}

/** Load the list for the brand profile this lab uses. Resolves with the list, or null when it could not be read. */
async function lbThemeLoad({ force = false } = {}) {
  if (typeof bpEnsureLoaded === "function") {
    try {
      await bpEnsureLoaded();
    } catch {
      // Without the brand list the active profile is used, which is what the server does when it gets no id.
    }
  }
  const profileId = lbThemeProfileId();
  if (!force && lbTheme.catalog && lbTheme.forProfile === profileId) return lbTheme.catalog;
  if (lbTheme.loading && lbTheme.loadingFor === profileId) return lbTheme.loading;
  lbTheme.loadingFor = profileId;
  lbTheme.loading = (async () => {
    try {
      const res = await fetch(`/api/lab-builder/deck-themes${profileId ? `?brandProfileId=${encodeURIComponent(profileId)}` : ""}`);
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !Array.isArray(data.themes)) throw new Error(data?.error || "The themes could not be read.");
      lbTheme.catalog = data;
      lbTheme.forProfile = profileId;
      lbTheme.error = "";
      return data;
    } catch (err) {
      lbTheme.error = err.message || "The themes could not be read.";
      return null;
    } finally {
      lbTheme.loading = null;
    }
  })();
  return lbTheme.loading;
}

function lbThemeSetStatus(text) {
  const el = document.getElementById("lb-theme-status");
  if (el) el.textContent = text || "";
}

function lbThemeShotsHtml(entry) {
  const items =
    entry.kind === "brand"
      ? (entry.preview?.slides || []).map((slide) => ({ src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(slide.svg)}`, alt: slide.alt, label: slide.label }))
      : entry.previews || [];
  const cells = items
    .map(
      (shot) =>
        `<li><button type="button" class="lb-theme-shot" data-theme-enlarge><img src="${escapeHtml(shot.src)}" alt="${escapeHtml(shot.alt)}" loading="lazy" decoding="async" width="1280" height="720"><span class="sr-only"> Opens a larger view.</span></button><span class="lb-theme-cap">${escapeHtml(shot.label)}</span></li>`
    )
    .join("");
  return `<ul class="lb-theme-shots" role="list" data-count="${items.length}">${cells}</ul>`;
}

function lbThemeBrandFactsHtml(entry) {
  const facts = [];
  const swatch = (label, hex) => (LB_THEME_COLOR.test(hex || "") ? `<li><span class="lb-swatch" style="background: ${hex}" aria-hidden="true"></span>${escapeHtml(label)} ${escapeHtml(hex.toUpperCase())}</li>` : "");
  facts.push(swatch("Main color", entry.primaryColor), swatch("Second color", entry.secondaryColor));
  if (entry.fontName) facts.push(`<li>Font ${escapeHtml(entry.fontName)}</li>`);
  if (entry.logo && String(entry.logo).startsWith("/")) facts.push(`<li><img class="lb-theme-logo" src="${escapeHtml(entry.logo)}" alt="Logo of the brand profile ${escapeHtml(entry.profile?.name || "")}"></li>`);
  const list = facts.filter(Boolean).join("");
  return list ? `<ul class="lb-theme-facts" role="list">${list}</ul>` : "";
}

function lbThemeOptionHtml(entry, checkedId) {
  const id = `lb-theme-${entry.id}`;
  const descId = `${id}-desc`;
  const brand = entry.kind === "brand";
  const lead = brand ? `<p class="lb-theme-drawn" id="${id}-drawn">${escapeHtml(entry.preview?.label || "Preview of your brand colors")}</p>` : "";
  const note = brand && entry.preview?.note ? `<p class="lb-theme-drawn-note">${escapeHtml(entry.preview.note)}</p>` : "";
  const colorsNote = entry.kind === "auto" && lbTheme.catalog?.brand?.colors ? ' Your brand profile\'s colors replace these palettes.' : "";
  return `<div class="lb-theme" data-theme="${escapeHtml(entry.id)}">
    <div class="lb-theme-head">
      <input type="radio" name="lb-deck-theme" id="${id}" value="${escapeHtml(entry.id)}" autocomplete="off" aria-describedby="${descId}"${entry.id === checkedId ? " checked" : ""}>
      <label class="lb-theme-name" for="${id}">${escapeHtml(entry.name)}<span class="lb-theme-state" aria-hidden="true">Selected</span></label>
    </div>
    <p class="lb-theme-desc" id="${descId}">${escapeHtml(entry.description)}${escapeHtml(colorsNote)}</p>
    ${brand ? lbThemeBrandFactsHtml(entry) : ""}
    ${lead}${lbThemeShotsHtml(entry)}${note}
  </div>`;
}

/** Make the radios say what the choice is now (after a change, a reset, or a draft). */
function lbThemeSyncSelection() {
  const root = document.getElementById("lb-theme-options");
  if (!root) return;
  const { theme } = lbThemeEffective();
  root.querySelectorAll('input[name="lb-deck-theme"]').forEach((input) => {
    input.checked = input.value === theme;
  });
}

function lbThemeSelect(theme) {
  if (!LB_DECK_THEMES.includes(theme)) return;
  labBuilder.deckTheme = theme;
  lbThemeSetStatus("");
  lbThemeSyncSelection();
  if (typeof lbSaveSelections === "function") lbSaveSelections();
  lbRenderSummary();
}

function lbThemeBind() {
  const root = document.getElementById("lb-theme-options");
  if (!root || root._lbThemeBound) return;
  root._lbThemeBound = true;
  root.addEventListener("change", (event) => {
    const input = event.target;
    if (input?.name === "lb-deck-theme" && input.checked) lbThemeSelect(input.value);
  });
  root.addEventListener("click", (event) => {
    const shot = event.target?.closest?.("[data-theme-enlarge]");
    if (shot) {
      const img = shot.querySelector("img");
      if (img && typeof openImageLightbox === "function") {
        openImageLightbox(img);
        // Closing the viewer puts focus back on the button that opened it, not on the picture inside it.
        if (typeof lightboxState !== "undefined" && lightboxState) lightboxState.origin = shot;
      }
      return;
    }
    if (event.target?.closest?.("[data-theme-retry]")) void lbThemeRender({ force: true });
  });
  document.getElementById("lb-theme-hint")?.addEventListener("click", (event) => {
    if (event.target?.closest?.("[data-theme-config]") && typeof setActiveTab === "function") setActiveTab("config");
  });
}

/** Draw the step: the list for this lab's brand profile, with the chosen (or suggested) theme selected. */
async function lbThemeRender({ force = false } = {}) {
  const root = document.getElementById("lb-theme-options");
  if (!root) return;
  lbThemeBind();
  const token = (lbTheme.token += 1);
  if (!lbTheme.catalog || force || lbTheme.forProfile !== lbThemeProfileId()) root.innerHTML = '<div class="scenario-empty">Loading the themes...</div>';
  const catalog = await lbThemeLoad({ force });
  if (token !== lbTheme.token) return;
  const hint = document.getElementById("lb-theme-hint");
  if (!catalog) {
    root.innerHTML = '<p class="lb-tailor-hint">The examples could not be loaded. <button type="button" class="btn btn-sm" data-theme-retry>Try again</button></p>';
    lbThemeSetStatus("You can still go on: the decks use the automatic palette until you choose one.");
    if (hint) hint.hidden = true;
    return;
  }
  const effective = lbThemeEffective();
  // A saved choice that cannot be honored (a brand profile that no longer sets a look) is changed here, in plain words.
  if (labBuilder.deckTheme === "brand" && effective.theme !== "brand") labBuilder.deckTheme = "auto";
  lbThemeSetStatus(effective.note);
  root.innerHTML = catalog.themes.map((entry) => lbThemeOptionHtml(entry, effective.theme)).join("");
  if (hint) {
    const missingBrand = !catalog.brand?.available;
    hint.hidden = !missingBrand;
    if (missingBrand) {
      hint.innerHTML = 'Want your customer\'s colors, font, and logo in the decks? Add them to a brand profile in Configuration, then choose Match my brand profile here. <button type="button" class="lb-link-btn" data-theme-config>Open Configuration</button>';
    }
  }
  lbRenderSummary();
}

/** The one line on Review and build: the theme, and a way back to change it. */
function lbThemeSyncReview() {
  const line = document.getElementById("lb-theme-review-line");
  if (!line) return;
  const draw = () => {
    const { theme, note } = lbThemeEffective();
    line.innerHTML = `PowerPoint theme: <strong>${escapeHtml(lbThemeName(theme))}</strong>${note ? ` <span class="lb-tailor-hint">${escapeHtml(note)}</span>` : ""}`;
  };
  draw();
  // The brand profile can change on this step (More options), so a list built for another profile is read again.
  if (lbDeckTheme() === "brand" && lbTheme.forProfile !== lbThemeProfileId()) void lbThemeLoad().then(draw);
}

/** Start over: the choice is forgotten (see lbResetAnswers), so the radios and the line go back to what the step suggests. */
function lbThemeReset() {
  lbTheme.token += 1;
  if (typeof document === "undefined" || typeof document.getElementById !== "function") return;
  lbThemeSetStatus("");
  lbThemeSyncSelection();
}
