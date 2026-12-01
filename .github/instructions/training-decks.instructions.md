---
applyTo: "portal/lib/lab-builder/{pptx-builder,pptx-text-fit,training-pptx,training-slides,training-decks,training-design,color-contrast}.js,portal/lib/ai/deck-*.js,tools/lab-builder/**/*deck*.mjs"
---

# PowerPoint deck code

Read `docs/deck-design-guide.md` before changing how a deck looks. The short version:

- Decks are built in pure Node (no PowerPoint, LibreOffice, or Python at runtime; the portal runs in a Linux container). Keep text editable: real text boxes, no text in pictures. Add no runtime dependency.
- Two families: the pre-lab training decks (`training-pptx.js`, tokens in `training-design.js`) and the lab decks (`pptx-builder.js`, per-topic and whole-lab, with screenshots). Brand profiles change colors and fonts, never layouts.
- Body text is never under 12 pt and grows toward 20 pt when a card has room. Measure text with `pptx-text-fit.js` and split content across slides when it does not fit; never shrink under 12 pt and never cut text with an ellipsis to make it fit. Footer, slide number, eyebrow, and small-caps labels may be 10 pt.
- Every text color needs 4.5:1 against what is behind it, in every brand profile: use `readableOn` and `fillForWhiteText` from `color-contrast.js`, and keep a brand color itself for bars and fills that carry no text.
- Pictures, diagrams, and tables need alt text; shapes with no text are marked decorative; the title is a real placeholder and comes first in reading order.
- Screenshots are scaled, never cropped or stretched, framed, captioned at 12 pt, and use the lab's own alt text. Crop at capture time.
- The AI writing path (`deck-blocks.js`) rewords prose on the slide model only. Do not change drawing code to depend on it, and do not send titles, quiz text, links, or facts to a model.
- Use US English and no emojis in slide text, notes, comments, and docs.

Before you finish a change that touches how a deck is drawn:

1. `node --check` every file you touched.
2. From `portal/`: `node --import ./test/setup-isolate-user-products.mjs --test test/deck-qa.test.js test/training-design.test.js test/training-decks.test.js test/topic-documents-and-pptx.test.js` (the deck QA fails on overflow, text under the minimum size, overlapping text, missing alt text, and low contrast).
3. Look at the result: `tools/lab-builder/render-deck-png.ps1` renders PNGs through PowerPoint with no window (it refuses to run if PowerPoint is open). Check at slide size; do not claim a PowerPoint rendering you did not make.
4. Never write to `portal/data`, `generated-labs`, or the real `%LOCALAPPDATA%` while testing; use a throwaway folder.
