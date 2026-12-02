---
applyTo: "portal/lib/lab-builder/{pptx-builder,pptx-text-fit,training-pptx,training-layouts,training-notes,training-slides,training-decks,training-design,training-plan,training-duplicates,topic-training,deck-palettes,color-contrast}.js,portal/lib/ai/deck-*.js,tools/lab-builder/**/*deck*.mjs,tools/lab-builder/{visual-qa,regenerate-decks}.mjs,tools/lab-builder/lib/{visual-metrics,png-tools}.mjs,tools/lab-builder/reference/deck-profile.json"
---

# PowerPoint deck code

Every deck this portal generates, for any product, topic, or lab, must meet the quality of the owner's four reference training decks. Read `docs/deck-design-guide.md` before you change how a deck looks or reads: it has the standard, the slide sequence, the layout inventory, the palettes, the notes format, the quality bars, and the table of which code paths are under the standard. The measured numbers are in `tools/lab-builder/reference/deck-profile.json`; the reference decks themselves are the owner's private files and must never be committed.

The short version:

- Decks are built in pure Node (no PowerPoint, LibreOffice, or Python at runtime; the portal runs in a Linux container). Keep text editable: real text boxes, native shapes, no text in pictures. Add no runtime dependency.
- Two families: the pre-lab training decks (the slide model in `training-slides.js`, the layouts in `training-layouts.js` and `training-pptx.js`, the notes in `training-notes.js`, tokens in `training-design.js`, palettes in `deck-palettes.js`) and the lab decks (`pptx-builder.js`, per-topic and whole-lab, with screenshots). Brand profiles change colors and fonts, never layouts.
- A training deck follows the reference sequence (cover, why it matters and the plan, agenda, concept slides, scenario, demo, pitfalls, check your understanding, takeaways and next steps, sources with an accuracy note). Titles are unique action titles, never "Section: Topic" labels. Each concept slide picks a different layout by its content. Layouts are fed only by data the portal has (Learn snapshots, `concepts.json`, `features.json`, `harness-differences.json`, the lab's steps, troubleshooting, scenario, plan, minutes). Never invent settings, click paths, limits, or numbers; if the data for a layout is missing, leave the slide out. Never pad.
- Every slide has speaker notes (150 to 220 words: the most important point, a casual word-for-word talk track, an example, a likely question with an answer, what to demo). Answer keys are only in the notes.
- Body text is never under 12 pt and grows toward the top of the ladder when a card has room. Measure text with `pptx-text-fit.js` and split content across slides when it does not fit; never shrink under 12 pt and never cut text with an ellipsis. Footer, slide number, eyebrow, and small labels may be 10 pt. Cards size to their text; no slide or card is left mostly empty.
- Every text color needs 4.5:1 against what is behind it, in every palette and brand profile: use `readableOn` and `fillForWhiteText` from `color-contrast.js`. Status is never color alone.
- Pictures, diagrams, and tables need alt text; shapes with no text are marked decorative; the title is a real placeholder and comes first in reading order.
- The AI writing path (`deck-blocks.js`) rewords prose on the slide model only. Do not change drawing code to depend on it, and do not send titles, quiz text, links, or facts to a model.
- Use US English and no emojis in slide text, notes, comments, and docs.

Before you finish a change that touches how a deck is drawn:

1. `node --check` every JS and MJS file you touched, and the PowerShell parser on any `.ps1`.
2. From `portal/`: `node --import ./test/setup-isolate-user-products.mjs --test test/deck-qa.test.js test/deck-fidelity.test.js test/training-design.test.js test/training-decks.test.js test/topic-documents-and-pptx.test.js`. Set `DECK_REFERENCE_DIR` to a folder with `Deck1.pptx` to `Deck4.pptx` (the owner's decks) if you have them; the reference test skips without it.
3. Run the structural gate on the decks you built: `node tools/lab-builder/check-deck-design.mjs <deck.pptx|folder> --strict --warnings` (the five hard checks plus the fidelity score; it must pass).
4. Run the visual gate and LOOK at the contact sheets it writes: `node tools/lab-builder/visual-qa.mjs <deck.pptx|folder> --out <folder>` (needs desktop PowerPoint; it renders through `tools/lab-builder/render-deck-png.ps1`, which takes a machine-wide lock and refuses to run if PowerPoint is open on someone's screen; never kill PowerPoint by name). Open the sheet PNGs and check slide by slide. Do not claim a look you did not render.
5. If you changed how decks are built, refresh the decks stored with the generated labs on this machine into a new folder and check them: `node tools/lab-builder/regenerate-decks.mjs --lab all --root <generated-labs folder> --out <new folder>` (it never touches the labs unless you pass `--in-place`, and it prints the pass counts for the structural gate; add `--visual` or run `visual-qa.mjs` on the output for the visual one).
6. Never write to `portal/data`, `generated-labs`, or the real `%LOCALAPPDATA%` while testing; use a throwaway folder.
7. Do not fix a look by hiding a problem: no text under 12 pt, no ellipsis cuts, no off-slide shapes, no text in pictures. When a slide does not fit, an optional callout goes first, then the last rows or ideas (the notes keep them); when its data is thin, leave the slide out or let the deck say so, never pad.
