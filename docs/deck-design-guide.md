# Deck design guide

How every PowerPoint deck this portal builds must look and read, and how that is checked. US English. The standard is the owner's four reference training decks: every deck the portal generates, for any product, topic, or lab, now and in the future, is held to the quality of those four. The decks themselves are the owner's files and are not in this repository; this guide describes them in our own words, and `tools/lab-builder/reference/deck-profile.json` holds the measured numbers (sizes, word bands, palette roles, slide roles, layout names) that the two quality gates read.

## The standard in one page

The reference decks are 16:9, 14 to 25 slides, 20 to 45 minutes. They share one grammar and change only the palette:

- **A fixed slide sequence.** Cover, why it matters with outcomes and a minutes table, agenda, concept slides, customer scenario, demo, best practices and pitfalls, check your understanding, key takeaways and next steps, sources with an accuracy note.
- **Action titles.** A title says what the slide concludes (a claim, a rule, a number), at 30 pt, never a bare slot label and never repeated. A small letter-spaced eyebrow above it names the section and often the minutes.
- **A different layout for each idea.** A comparison becomes a table with "choose X when" cards, a procedure becomes a connector flow, a decision becomes a decision tree, statuses become a table with status pills, good and bad prompts become two code panels. No more than two similar card slides in a row.
- **Real specifics.** Exact portal paths, limits, numbers, and status labels (GA, Preview, Deprecated), all from sources; nothing invented.
- **Full slides.** Content fills most of the content area and every card; long lists are split across slides or moved to the notes, never shrunk and never cut.
- **Speaker notes on every slide**, 150 to 220 words: the point, a casual word-for-word talk track, an example, a likely audience question with an answer, and what to demo. Answer keys live in the notes only.
- **Native shapes only.** No pictures: every visual is an editable shape, table, flow, or code panel.
- **One palette per deck**: one ink, one structure color, one emphasis color, a tinted page, white cards, and a few fixed role colors. The palette changes per deck by default and can be chosen for a whole lab; layouts, type scale, spacing, footer, and card style do not change.
- **Everything fictional is labeled** in the footer; official product names; no emojis.

## Which decks are under the standard

Every code path that produces a `.pptx` or a deck-like output, and where it stands.

| Output | Code | Family | Standard |
| --- | --- | --- | --- |
| Pre-lab training deck for one topic, the foundations deck, the complete deck, the combined complete deck (also the AI-reworded variants) | `training-slides.js` builds the slide model, `training-layouts.js` and `training-pptx.js` draw it (`renderTrainingDeck`), `training-notes.js` writes the speaker notes, `deck-palettes.js` picks the palette, `training-decks.js` plans and caches, `training-plan.js` supplies the facts, `training-design.js` the tokens, `portal/lib/ai/deck-*.js` reword prose on the model | **Pre-lab training deck** (no screenshots) | **Under the standard**: the full sequence, layouts, palette, notes, and both gates (`family training`; `training-short` for a foundations deck or a topic that Microsoft Learn alone describes, which has no quiz) |
| Whole-lab deck and per-module deck (`renderMarkdownToPptxBuffer`) | `pptx-builder.js`, called from `exporter.js` (the package export) and `generated-labs.js` | **Lab deck with screenshots** | **Under the standard** where it applies: action titles, unique titles, fill, notes, no cut text or raw markdown, footer and number, palette; the lab-day layouts (steps beside a screenshot) replace the concept layouts (`family lab`). The Lab Overview deck of an export (`{ overview: true }`) is the whole-lab deck's own opening and closing slides without the module slides, not a converted copy of the document |
| Per-topic lab deck (`renderTopicToPptxBuffer`, the `topics/*.pptx` files) | `pptx-builder.js` through `topic-documents.js` | **Lab deck with screenshots** | Same as the line above |
| Serving, zipping, listing, and regenerating decks | `training-routes.js`, `training-decks.js` (ZIP entries and README), `portal/lib/exports/*`, `server.js` routes, `tools/lab-builder/export-training-decks.mjs`, `regenerate-decks.mjs` (both take `--theme`), `export-topics.mjs`, `refresh-topics.mjs`, `build.mjs`, `lab-runner.mjs`, and the theme step's sample pictures (`theme-previews.js`, `theme-preview-svg.js`, `build-theme-previews.mjs`) | none (they call the builders above) | Exempt: they draw nothing |
| Facilitator guide | `facilitator-guide.js` | Document (Word, PDF, HTML, Markdown). It describes the deck; it is not one | Exempt: it follows `docs/lab-document-style.md` |
| Architecture overview | `architecture-overview.js` | An HTML and Markdown block in the lab, not a deck | Exempt: it is not PowerPoint |
| Learn drift dashboard, module samples, prerequisite checklist | `learn-drift-dashboard.js`, `module-samples.js`, `prereq-checklist*.js` | HTML or document outputs | Exempt: not decks |

If you add a new code path that writes a `.pptx`, add a row here and make it pass the gates in the family it belongs to.

## Slide sequence (training decks)

1. **Cover.** A dark panel with a left bar and a motif of three concentric translucent circles around a solid disc in the emphasis color. Eyebrow "DECK n OF m - X MINUTES", 48 pt title, a one-line subtitle, a row of topic pills (at most six), a footer line.
2. **Why it matters, outcomes, and the plan.** A callout for why it matters, "By the end you can" as numbered outcomes, and a table of blocks with minutes and a total.
3. **Agenda.** Numbered rows with a minutes pill each, and the total. (A deck that merges 2 and 3 into one slide with a minutes table is fine.)
4. **Concept slides.** One idea each, each with a different layout chosen by what the content is (inventory below).
5. **Customer scenario.** A flow of five or six chevron steps and where each skill shows up.
6. **Demo.** Numbered steps beside a dark "before you start" or "demo prompt" panel, plus expected results.
7. **Best practices and pitfalls.** Do and Avoid as two tall cards, or a grid of pitfalls.
8. **Check your understanding.** Four numbered questions; the answers are only in the speaker notes, and a callout says so.
9. **Key takeaways and next steps.** Numbered takeaways, and a card per next lab with its minutes.
10. **Sources.** The Learn pages in two columns, small, and an accuracy note: "Validated against Microsoft Learn on <date>; features marked Preview can change."

A slide whose data is missing is left out. A slide is never padded to keep the sequence.

### What the portal draws today

The generator follows the sequence above with these slide kinds, each with its own layout. A topic deck is 11 to 17 slides:

| Slide | Kind | Layout | Fed by |
| --- | --- | --- | --- |
| Cover | `title` | dark panel, concentric circles, topic pills | the topic, its minutes, the building blocks |
| Why it matters | `why` | callout, numbered outcomes, table of minutes with a total | the topic brief and the plan |
| What it is | `definition`, or `adds` / `compare` when an earlier topic taught the idea | claim card, analogy, where it shows up in the lab | the concept brief, `harness-differences.json` |
| Before you start | `needToKnow` | one wide card per idea this builds on | the concept's prerequisites |
| The building blocks | `blocks` | striped cards | the concept's parts |
| How it works | `flow` | connector flow of numbered steps | the concept's steps |
| See it in action | `example` | request card, arrow, result panel | the concept's worked example |
| When to use it | `fit` | Do and Avoid cards | the concept's when-to-use and when-not data |
| What to check first | `know` | status table with a pill per row | the feature's availability, licensing, data, and prerequisite facts from Learn |
| Key terms | `terms` | term cards, two slides at most | the training library |
| The lab case | `labCase` | situation, what you build, questions it answers | the lab's scenario |
| Demo | `demo` | numbered steps beside a dark prompt panel | the concept's demo, only when it has one |
| Check your understanding | `quiz` | numbered question cards; answers only in the notes | the curated knowledge check, only when it has one |
| Key takeaways and next steps | `next` | numbered takeaways, next-lab cards with minutes | the deck's own content and the plan |
| Sources | `sources` | link cards, up to two slides, an accuracy note with the validation date | the Learn pages and their snapshot date |

A foundations deck swaps in a shared vocabulary, a hub diagram of how the pieces fit, where you will work, and how the day runs. A complete deck adds an agenda and a divider for each part, tells the fictional lab case once, and ends with one pooled quiz, key terms, takeaways, and sources. The layouts the reference decks use that the portal has no data for (decision tree, swimlanes, timeline, weak and good prompt panels, symptom and cause table, pitfalls grid) are not drawn: the slide is left out, never invented.

## Layout inventory

Pick the layout by the content, never by habit. The data column is what the portal really has; if it is missing, the slide is skipped.

| Layout | Use it for | Fed by |
| --- | --- | --- |
| Why it matters, outcomes, minutes | the second slide | the topic brief, outcomes, the plan's minutes |
| Agenda rows with minute pills | the agenda | the plan's blocks and minutes |
| Comparison table with "choose X when" cards | two or three options that differ on a few axes | `harness-differences.json`, `concepts.json` |
| Cycle or loop diagram | a repeating process | a concept's steps |
| Do and Avoid cards | rules of thumb | best practices and pitfalls from the concept and Learn |
| Chip cloud with a step-pill row | a set of supported things plus how they are used | features and concept parts |
| Four or five striped cards | parallel parts of one thing | concept parts |
| Connector flow | an ordered process of four to six steps | the lab's steps and the scenario |
| Status table with pills | things with GA, Preview, or Deprecated state | the feature availability data |
| Decision tree | "which should I use" | the "when to use it" data |
| Swimlanes | who does what across systems | the architecture data |
| Timeline | dated changes | Learn release facts with dates |
| Weak and good prompt panels | prompt-like topics | the lab's own prompts |
| Sample input and output code panels | a transformation | the lab's sample data |
| Numbered demo steps with a dark panel | the demo | the lab's steps |
| Symptom, cause, fix table | troubleshooting | the lab's troubleshooting |
| Pitfalls grid | six or fewer pitfalls | pitfalls from the data |
| Check your understanding | the quiz | the lab's knowledge check |
| Takeaway cards and next-lab cards | the wrap-up | the takeaways and the plan |
| Sources in two columns with an accuracy note | the end | the Learn citations and their validation date |

## Color: one palette per deck, and the person's choice

Three curated palettes. By default a deck's palette is picked from its topic or product so the same input gives the same palette (`pickDeckPalette(seed)` in `portal/lib/lab-builder/deck-palettes.js`, which also exports the table; the seed is hashed, so a cached deck and a rebuilt one never differ in color). That is the wizard's **Automatic** choice, and it is what every lab did before the choice existed. A person can now choose, on the wizard's **PowerPoint theme** step, one palette for the whole lab (`deckTheme`: `purple-pink`, `teal-amber`, or `blue-orange`), or **Match my brand profile** (`brand`); see [PowerPoint theme](./lab-builder.md#powerpoint-theme) for the value, the precedence between a palette and a brand profile, and where the choice is stored. A brand profile still overrides the colors (and the fonts), never the layouts, under Automatic and Match my brand profile; an explicit palette replaces the profile's two colors and keeps its font, logo, and words.

The step shows a real sample of every palette: four slides drawn by this renderer from a fictional sample deck (`portal/lib/lab-builder/theme-previews.js`), rendered with PowerPoint by `tools/lab-builder/build-theme-previews.mjs` into `portal/public/theme-previews/<id>/`. A palette added to `deck-palettes.js` without its pictures fails `deck-theme-previews.test.js`.

| Id | Ink | Structure | Emphasis | Page tint |
| --- | --- | --- | --- | --- |
| `purple-pink` | `211A30` | `7B3FE4` | `E5488A` | `F8F5FD` |
| `teal-amber` | `1A2927` | `13827C` | `E9A23B` | `F3F9F8` |
| `blue-orange` | `1A2633` | `0F6CBD` | `E8683C` | `F3F7FB` |

Roles, one meaning each, in every deck: **ink** (text), **structure** (headers, numbers, pills, links), **emphasis** (the cover disc, callout stripes, chevrons, highlights), **muted** (footer, secondary text), **tint** (callout fill), **page** (the slide background), **card** (white), **dark** (the cover and dark panels). Fixed role colors: green for do, red for avoid, amber for caution, violet for preview, and dark navy for code panels. Every text and background pair is at least 4.5:1: a color that fails is darkened (or, on a dark surface, lightened) only as far as it takes, and white text sits only on a fill that reaches 4.5:1 with it. Status is never color alone: a pill carries its word.

## Type scale (points)

| Use | Size |
| --- | --- |
| Cover title | 48 (steps down for a long title) |
| Cover eyebrow | 14 |
| Slide title | 30 |
| Eyebrow | 12, letter-spaced caps |
| Card heading | 14 to 17 |
| Body | 12 to 16; 13 to 14.5 is typical; grows to use the room, never under 12 |
| Code | 11 to 13 in Consolas |
| Pills | 11 to 12 |
| Footer, slide number | 10 |

Fonts: Segoe UI for body, Segoe UI Semibold for headings, Consolas for code; a brand profile may substitute one brand font. Nothing under 12 pt except the eyebrow, footer, slide number, and small labels, which may be 10 pt.

## Spacing grid

Margin 0.6 in. Eyebrow at 0.42 in, title at 0.72 in, content from 1.45 in to 6.9 in, footer at 7.08 in with the slide number at the right. Gap between blocks 0.2 in (0.1 in tight). Cards are white with a 0.08 in colored left stripe; callouts are a tinted box with a bold lead-in ("Why it matters:", "Heads-up:", "Tip:"). Nothing crosses the footer line or leaves the slide. Leftover room is used by letting text grow and by sizing cards to their text, never by decoration.

## Speaker notes

Every slide, 150 to 220 words (the sources slide may be shorter), in this order: an opening line with the point and the minutes, a casual word-for-word talk track, a sample value or example, a likely audience question with its answer, and what to demo. The generator writes them with these labels: `MOST IMPORTANT POINT: ... (about 2 minutes).`, `SAY:`, `EXAMPLE:`, `LIKELY QUESTION:` with `ANSWER:`, and `DEMO:`, plus `SOURCE:`, `PRESENTER CHECK:`, and `ANSWER n:` lines where a slide needs them. The AI writing path rewords only the `SAY:` lines and the prose named in `portal/lib/ai/deck-blocks.js`; it never touches a title, a quiz, a source, or a fact. Answer keys are only in the notes. Content that did not fit on the slide lives in the notes.

## Quality bars

Measured on the reference decks, enforced on every generated deck. The numbers are in the profile.

| Bar | Limit |
| --- | --- |
| Words per content slide | 20 to 250; about 112 to 142 on average |
| Content area filled | each slide at least 30 percent covered, no blank rectangle over 40 percent of the area, average at least 50 percent |
| Cards | on average no more than 40 percent empty; no more than 12 percent of cards over 50 percent empty |
| Layout variety | no more than two similar layouts in a row; at least 70 percent of content slides with their own composition |
| Titles | present, unique, not a slot label plus the topic, not the same stem on several slides |
| Notes | present on every slide, at least 120 words (50 on the sources slide) |
| Text | never cut with an ellipsis, never raw Markdown or link syntax, never under the size floor |
| Chrome | a footer line on every slide and a slide number on every content slide. A lab deck's footer names the lab and the step in full when that fits; when it does not, every slide, the cover included, shows the step alone ("Step 1 — Create an agent"), and a step longer than the line shows its first words in order, never a skip |
| Palette | no more than seven strong hue families, one font set (plus at most one brand font) |

## The two gates

A deck must pass both before anyone claims it meets the standard.

**1. Structural gate (pure Node, no PowerPoint).** `check-deck-design.mjs` runs the five hard checks (text overflow, text under the minimum size, overlapping text, missing alt text, text under 4.5:1 contrast) and the fidelity scorer (`tools/lab-builder/lib/deck-fidelity.mjs`), which reads the finished file and judges the slide roles and their order, title quality and uniqueness, layout variety, slide and card fill, word band, notes, cut text, raw Markdown, footer and number, fonts, and palette.

```powershell
node tools/lab-builder/check-deck-design.mjs path\to\deck.pptx --strict                 # hard checks + fidelity; exit 1 on either
node tools/lab-builder/check-deck-design.mjs path\to\lab-folder --strict --warnings     # every deck under training\ and topics\
node tools/lab-builder/deck-fidelity.mjs path\to\deck.pptx --family training --metrics  # fidelity only, with the numbers
node --import ./test/setup-isolate-user-products.mjs --test test/deck-qa.test.js test/deck-fidelity.test.js   # from portal\
```

`--family training|training-short|lab|auto` picks the roles the deck must have (auto reads the folder name, then looks for screenshots, and calls a deck with no quiz and twelve slides or fewer `training-short`). Without `--strict` a fidelity failure is printed but only a hard problem fails the run. Two kinds of slide are not held to the fill rule: a section divider (it only marks where the session is) and an agenda (it is as full as the session has parts, and a one-topic lab has three rows); the visual gate still judges how they look. A deck whose only failure is a missing validation date is a data gap, not a layout problem: the deck says "No validation date is recorded for this topic" instead of inventing one.

**2. Visual gate (needs desktop PowerPoint on Windows; local only).** `visual-qa.mjs` renders the deck to pictures through `render-deck-png.ps1` (which takes a machine-wide lock, so sessions render in turns, and refuses to run if someone has PowerPoint open), measures the pictures, writes contact sheets, and prints PASS or FAIL with reasons. It measures the largest blank rectangle in the content area, content density, text or lines against the slide edge, and content running into the footer line.

```powershell
node tools/lab-builder/visual-qa.mjs path\to\deck.pptx --out C:\temp\qa        # one deck
node tools/lab-builder/visual-qa.mjs path\to\folder --out C:\temp\qa           # every deck in a folder
node tools/lab-builder/visual-qa.mjs --from-png C:\temp\png\Deck --out C:\temp\qa   # pictures you already rendered
```

The contact sheets (`<deck>-sheet-<n>.png`, nine slides each, the number in the corner, a red frame on a failing slide) are the thing to open and look at. The gate is not a substitute for looking.

**Calibration.** The four reference decks, read in place, pass both gates (fidelity 100 of 100; blank rectangle 10 to 13 percent of the area on average). The decks the generator produced before this standard fail with clear reasons: fidelity 61 to 82 of 100 (missing roles, slot-label and repeated titles, half-blank slides, empty cards, short notes, cut text, raw Markdown), and on the rendered pictures a blank rectangle of 19 to 43 percent of the area on average (both old decks rendered fail, with slides that are 44 to 48 percent one blank block). The decks the generator produces now: fidelity 100 of 100 on the topic and foundations decks, and 580 of the 581 decks stored with the 71 generated labs on the machine this was measured on pass both structural gates (the one that does not is a topic with no recorded validation date, which the deck says instead of inventing one). On the rendered pictures the new decks average 60 to 62 percent blank, with the largest blank rectangle 13 to 18 percent of the area (12 of 14 decks passed the visual gate on the first full run; the misses were fixed or are a thin Learn-only topic that is one point over). To run the reference decks through the test, set `DECK_REFERENCE_DIR` to a folder holding `Deck1.pptx` to `Deck4.pptx`; the test skips when it is unset.

**Regenerating stored decks.** The decks stored with generated labs (`generated-labs/<lab>/training/`) are local data, not committed. After a change to how decks are built, refresh them into a new folder and run the structural gate on every deck; the labs are not touched unless `--in-place` is given:

```powershell
node tools/lab-builder/regenerate-decks.mjs --lab all --root D:\path\to\generated-labs --out C:\temp\decks
node tools/lab-builder/regenerate-decks.mjs --lab <lab-id>,<lab-id> --root D:\path\to\generated-labs --out C:\temp\decks --visual   # also the visual gate (PowerPoint)
node tools/lab-builder/regenerate-decks.mjs --lab <lab-id> --root D:\path\to\generated-labs --in-place                              # refresh <lab>\training\ itself
```

It prints, per lab, how many decks pass, then the totals (pass, data gap, fail, labs that could not be built) and writes `regeneration-report.json` to the output folder. A new output folder inside the labs folder is refused. Exit code 1 when a deck has a hard problem or a fidelity failure; a missing validation date alone is a data gap and fails only with `--strict`.

## Lab decks with screenshots

The whole-lab deck and the per-topic decks follow the same standard as the training decks, with the customer's brand profile for colors and fonts (a brand profile changes colors and fonts, never layouts). The code is `portal/lib/lab-builder/lab-deck-slides.js` (per topic), `lab-deck-lab.js` (the whole lab's own slides), `lab-deck-kit.js` (drawing), and `lab-deck-content.js` (titles, notes, minutes). Every word on a slide is the lab's own text; a slide whose data is missing is left out and never padded.

### Per-topic sequence

1. Cover: dark panel, concentric circles and a disc, an eyebrow with the step, level, and minutes, the topic title, the customer's name and cohort line from the brand profile, and fact chips.
2. Why it matters, with "By the end you can" and the plan table (minutes per block).
3. Agenda: one row per part with a minute pill; the pills add up to the total, and a long walkthrough is one row.
4. Concept slides, each in the layout its content calls for: terms cards, the Learn quote with its source cards, the harness comparison table, Do and Avoid, or a reference table.
5. Hands-on: numbered steps beside the lab's own screenshot (a figure slide when the picture needs the room), with "What you should see". The lab's SharePoint site, when it has one, is a real link on the first slide of steps.
6. Copy-ready prompt: the code panel is sized to its text and is never cut.
7. Check your work (green cards), then troubleshooting as a symptom and fix table, or pitfall cards.
8. Check your understanding: the questions only; the answers are in the speaker notes.
9. Key takeaways with the next topic, then Sources with the validated-on date.

Titles are takeaway claims built from the content (a claim never ends on a dangling word and is never cut with an ellipsis). A topic's quiz slides are titled by their first question. Speaker notes are the house format ("Most important point", a talk track, an audience question with its answer, what to demo) at 150 to 220 words.

The whole-lab deck adds its own cover, the plan with every module's minutes, the agenda, prerequisites, and the scenario in front, and the lab validation, the end-to-end test, cleanup and next labs, the glossary (paged to fit), the recap, and one sources slide behind.

Tests: `portal/test/lab-deck-standard.test.js`. Gates: `check-deck-design --family lab --strict` and `visual-qa.mjs`.

### Screenshots

- Capture the relevant region, not the whole browser. Crop at capture time; the builder never crops or stretches a picture, it only scales it to fit.
- Frame: white frame with a hairline border, centered across its column, top-aligned with the step list beside it, the same on every slide.
- Size: beside a step list the picture gets about 56 percent of the width (a little over 6 in); a full-size figure gets the whole content area. A screenshot under 4.8 in wide is a defect.
- Caption: 12 pt italic, two lines at most, ending with the figure's own caption from the lab.
- Alt text: the lab's own description of the screen, never "screenshot".
- Numbering: the numbers on the slide are the lab's step numbers. Numbered callouts on a picture use the same numbers, white on the brand fill, at least 0.3 in across, grouped with the picture and given alt text. The generator does not draw on-image callouts because the capture data has no coordinates; add them at capture time.
- Never put text in an image.

## Accessibility

- Reading order: the title first, then the content, then the footer and slide number.
- A real title placeholder on every slide; one language (US English); no text baked into pictures.
- Alt text on every picture, diagram group, and table; shapes with no text are marked decorative.
- Contrast of at least 4.5:1 for every text and background pair, including brand colors. A light brand color (yellow) keeps its look on bars and fills, and text in that color is darkened until it passes.
- Do not rely on color alone: harness colors always sit beside the harness name, status is a word in a pill, and checks use a glyph as well as a green card.

## Tools and skills

The portal builds decks in pure Node and must keep doing so (it runs in a Linux container with no PowerPoint or LibreOffice), so no skill goes into the portal runtime. The design tokens, the measured text fit (`pptx-text-fit.js`), contrast-safe colors (`color-contrast.js`), and the two gates carry what matters.

- `pptx` (the Anthropic skill, proprietary license: do not copy it) is good for one-off, hand-built decks and a render-to-image check.
- `training-deck-builder` is the owner's workflow for a hand-built one-hour training deck.
- `impeccable`, `critique`, and `gstack-plan-design-review` are review checklists, not generators. Where they disagree with the owner's decks they lose (next section).
- `humanizer` and `writing-style-dna` can polish speaker notes written by hand. The portal's own slide and note text is generated from data and needs neither.
- The visual gate uses PowerPoint through COM (hidden); LibreOffice is not required.

## Where the guidance disagrees

The design skills call three patterns "AI tells": a colored stripe down the edge of a card, a small letter-spaced label above every title, and rows of identical cards. The owner's reference decks use all three on purpose, so this portal does too: the stripe color is the role, the eyebrow names the section and the minutes. The cure the skills ask for is still right and is enforced: layouts vary from slide to slide (flows, tables, trees, code panels), so cards are never the only shape on the page.

## Not covered

- Real PowerPoint rendering on other machines. The pictures come from PowerPoint COM on one Windows machine; the structural gate is the one that runs everywhere.
- Fonts: Segoe UI is the reference font. On a machine without it PowerPoint substitutes, and wrapping can change by a line.
