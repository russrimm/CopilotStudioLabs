# Lab document style

How the learner lab document looks in all three formats (PDF, Word, and the paged HTML lab), and how that is checked. The target is the owner's reference lab (a 25-page Word guide with one picture per step), described here in original words; the reference file itself is not in this repository. US English, no emojis.

The same rules hold for every lab, product, and brand profile. Layout and roles never change; a brand profile changes colors and the footer words only.

## Where it lives

| What | Where |
| --- | --- |
| Colors by role, sizes, page measurements, callout kinds, required sections | `portal/lib/lab-builder/lab-document-style.js` (the one source the three builders read) |
| PDF (pure Node, standard fonts, US Letter) | `portal/lib/lab-builder/pdf-builder.js` |
| Word (pure Node OOXML) | `portal/lib/lab-builder/docx-builder.js` |
| Paged HTML lab | `portal/lib/lab-builder/html-lab.js` |
| The parts that come from the lab's record (validated callout, Terms table, Validation summary) | `portal/lib/lab-builder/lab-document.js`, called from `portal/lib/exporter.js` |
| The structure check | `portal/lib/lab-builder/lab-document-check.js` and `tools/lab-builder/check-lab-document.mjs` |

The administrator setup guide and the prerequisites checklist use the same PDF builder and the same structure color in Word and HTML. They keep their own layouts (checklist tables, drawn checkboxes).

## Roles and measurements

| Role | Value | Where it is used |
| --- | --- | --- |
| Ink | `222B33` | Body text |
| Title (navy) | `24103F`, a dark shade of the structure color | Document title, 17 pt bold, no rule |
| Structure | `7B3FE4` (default), a brand's primary color when set | Section headings (13.6 pt bold), the "Step N." prefix, numbered-list numbers, links, the table header row |
| Band | structure color at 9 percent over white (`F3EEFD`) | Table banding and the callout background |
| Emphasis | `E5488A` (default), a brand's secondary color when set | The bar and lead-in of a "why" callout |
| Warn | amber `E9A23B` bar, darkened text | "What was validated" and heads-up callouts (the same in every palette, so it keeps its meaning) |
| Muted | `5A6670` | Running header and footer, captions, the subtitle line |
| Code block | pale gray `F1F3F5`, monospace 9 pt | Prompts, sample input, code |

Palettes are keyed by the ids the training decks use, so a lab can take the palette of its deck: `purple-pink` (default), `teal-amber`, `blue-orange`. Pass `palette` to the builders. A person can choose one palette for a whole lab (the wizard's **PowerPoint theme** step, `deckTheme`; see [lab-builder.md](./lab-builder.md#powerpoint-theme)): the exporter then sets `deckPalette` on the branding options, and an explicit palette wins over a brand profile's colors. A brand profile's colors otherwise replace the palette's structure and emphasis colors. The portal's own default blue (`#4f8ff7`) means "no brand chosen" and never replaces the palette.

| Measurement | PDF | Word |
| --- | --- | --- |
| Page | US Letter, 0.75 in side margins, text column 504 pt | the same |
| Title / section / step / label | 17 / 13.6 / 11.5 / 11 pt, bold | the same sizes in the Heading 1 to 4 styles |
| Body / list | 10.5 / 10.3 pt, line height 1.45 | 10.5 pt, line spacing 1.15 |
| Table text | 9.5 pt (9 pt with five or more columns) | the same |
| Code | 9 pt monospace | 9 pt Consolas |
| Caption | 8.5 pt italic, centered, muted | the same |
| Running header / footer | 8 pt | 8 pt |
| Smallest text anywhere in the body | 8.5 pt (the caption); nothing else under 9 pt | the same |

Contrast: every text color reaches 4.5:1 against the surface it sits on (white, the band, or the header fill), in every palette and brand color. White header text on the header row reaches 4.5:1 because the fill is darkened when it must be. Status is never color alone: a status cell carries the word PASS or NOT-RUN.

## Page furniture

- A small right-aligned running header with the lab title, on every page including the first.
- A centered footer, "Fictional training content. Page N", on every page. A brand profile's footer text replaces "Fictional training content"; with a company name the footer reads "Company | note. Page N".
- No colored bars, rules under headings, or page borders.

## Section order

A whole lab document has these sections, in this order. A section with no data behind it is left out rather than invented.

1. Title, one subtitle line (the tagline), the facts table (difficulty, level, time, products, harness, verified).
2. **What was validated** callout (see below).
3. Overview.
4. Learning objectives.
5. Agenda: the Time Estimate table (step, module, level, minutes, total).
6. Before you start: Prerequisites, scenario data, licensing and permissions.
7. **Terms**: the glossary as a two-column table (Term, Meaning in this lab), after the prerequisites.
8. The scenario and the solution architecture.
9. Steps. Each step is a "Step N." heading, one level line, what you are doing and why, concepts, numbered instructions, what you should see, in-your-scenario text, sample input, pictures with captions, a check-your-work list, troubleshooting, and Learn references.
10. Validation checklist (success criteria) and end-to-end test.
11. Clean up.
12. **Validation summary** table.
13. Where to go next and further reading (the References).
14. Lab complete and how this lab was built.

Production considerations is part of the reference but a generated lab has no data for it, so it is not added.

## What was validated, and the Validation summary

Both come from the lab's own record (`manifest.json` and the picture list `shots.json`); nothing is guessed. The callout says, with dates and counts, how many Learn links were confirmed to resolve, how many modules had their steps read from the current Microsoft Learn page and when, how many pictures were captured from the product, and the generator's quality checks. It ends by pointing at the table.

| Status | Meaning |
| --- | --- |
| PASS | The step's instructions were read from the current Microsoft Learn page, and every picture for the step was captured from the product (none pending, none reused from another lab) |
| NOT-RUN | Anything less, including a step with no picture planned |

The table columns are ID, Step, Status, and Observed (for example "Steps read from Microsoft Learn on 2026-11-21; 2 of 3 pictures captured, 1 pending"). The generator does not perform a lab end to end, and the text says so. A hand-written lab or a lab with no manifest gets neither part.

## Callout kinds

One tinted box per callout, with a colored left bar and a bold lead-in in the kind's color. The kind comes from the bold words that open the quote.

| Kind | Opened by | Bar and lead-in |
| --- | --- | --- |
| validated | "What was validated" | amber |
| note | Heads-up, Important, Warning, Run order, Note, Remember | amber |
| why | Why this wording, Why it matters | emphasis |
| docs | From the docs | structure |
| scenario | In your scenario | structure |
| tip | Tip, Best practice | green |
| info | anything else, and the "How this differs" blocks | structure |

## Steps and pictures

- A step heading reads "Step N." in the structure color, then the title in bold ink.
- One full-width picture per figure, centered, never cropped, never upscaled past its own size, at most 330 pt tall in the PDF. An italic centered caption sits directly under it and stays on the same page. Word and HTML also carry the alt text. A picture that is not captured yet is a dashed frame that says so, with its caption.
- The picture list gives the figure number, caption, and alt text. Do not invent either.

## Tables

- A purple (structure) header row with white bold text, light banding on every second body row, thin gray borders.
- Column widths follow the content: no column narrower than its longest word, a short column gets only what it needs. A checklist table whose first header cell is empty may use fixed weights (`tableColumnWeights`).
- The header row repeats on every page. A row never splits across pages. A table that fits in 45 percent of a page stays whole; a lead-in line stays with its table.
- A table is for data. A box (a callout, "How to use this guide") is a run of shaded, outlined paragraphs, and cover facts such as Products and Date are plain lines, so no one-cell or header-less table is used for layout. A form such as the sign-off is a table whose field names are its header row, with an empty row under them. The Word guides define Heading 2 to 4 (each with keep-with-next) beside Heading 1 so a heading added later keeps with what follows it.

## Page-break rules (PDF) and keep-with-next (Word)

- A heading, a bold label ("Troubleshooting", "Check your work"), an intro line that ends in a colon, a one-line italic note after a heading, and a table header row are never the last thing on a page. They move to the next page with what they introduce. In Word every heading style and every bold label has keep-with-next.
- Paragraphs never leave one line alone at the top or the foot of a page.
- A picture and its caption stay together.
- A callout that does not fit splits between paragraphs, and the box is drawn on both pages.

## How to check

```powershell
node tools/lab-builder/check-lab-document.mjs "Lab.pdf" "Lab.docx" "Lab.html"
node tools/lab-builder/check-lab-document.mjs --no-sections "Administrator setup guide.pdf"
```

It fails when a document lacks a required section (or says what was validated but has no Validation summary), ends a PDF page with a heading or a table header row, has a picture without a caption (or, in Word and HTML, without alt text), has a table without a header row, has text under the minimum size, or lacks the running header and footer. It reads the finished file, so it also catches a builder bug. It needs only Node.

The portal tests that cover it are in `portal/test/lab-document-style.test.js` (the style, the record-based parts, the checker on built PDF, Word, and HTML at many page-break positions, a generated lab in all three formats, and the failures the checker must find).

For a visual check, render and look at the pages. These are local aids only; the portal and its tests never need them.

- PDF: rasterize with any viewer (for example `pip install pymupdf`, then `pymupdf` page to PNG).
- Word: `tools/lab-builder/validate-office.mjs <file.docx>` checks the package, and desktop Word can export a PDF to look at (use a hidden instance; never close a Word the owner has open).
- HTML: open the file in a browser; use the Theme button to look at the dark theme.

## Changing the style

Change `lab-document-style.js` first, then the builders, then the check and this file, together. Keep the fonts to the standard PDF fonts in the PDF (no embedding, no new runtime dependency) and to the brand font (default Segoe UI) in Word. Never write to `portal/data`, `generated-labs`, or the real `%LOCALAPPDATA%` while testing; use a throwaway folder.
