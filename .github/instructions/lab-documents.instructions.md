---
applyTo: "portal/lib/lab-builder/{pdf-builder,docx-builder,html-lab,lab-document-style,lab-document,lab-document-check,learner-guide,admin-guide*,prereq-checklist*,deliverable}.js,portal/lib/lab-pdf.js,portal/lib/exporter.js,tools/lab-builder/check-lab-document.mjs"
---

# Lab documents (PDF, Word, paged HTML)

Read `docs/lab-document-style.md` before changing how a learner lab document looks. The short version:

- The look lives in `lab-document-style.js` (colors by role, sizes, page measurements, callout kinds, required sections). The PDF, Word, and HTML builders all read it, so a lab reads the same in every format. Change that file first; never hard-code a color or a size in one builder.
- Builders are pure Node and add no runtime dependency (the portal runs in a Linux container): standard PDF fonts, hand-written OOXML, no browser, no Office, no Python at runtime.
- A brand profile replaces the structure (primary) and emphasis (secondary) colors and the footer words. Layout and roles never change. Every text color needs 4.5:1 on the surface it sits on, so take colors from `resolveLabDocStyle`, not from a brand value directly.
- A heading, a bold label, an intro line ending in a colon, or a table header row is never last on a PDF page; Word headings and labels carry keep-with-next. Pictures are full width with a centered 8.5 pt caption directly under them and alt text in Word and HTML. Every table has a header row. No body text under 8.5 pt (8 pt only in the running header and footer).
- The Validation summary, the "What was validated" callout, and the Terms table come from the lab's record through `lab-document.js`. PASS only where the steps were read from Learn and every picture was captured; NOT-RUN otherwise. Never write a validation claim the record does not support.
- Use US English and no emojis in document text, comments, and docs.

Before you finish a change that touches how a lab document is drawn:

1. `node --check` every file you touched.
2. From `portal/`: `node --import ./test/setup-isolate-user-products.mjs --test test/lab-document-style.test.js test/lab-pdf.test.js test/brand-profiles.test.js test/html-fragments.test.js test/office-export-validity.test.js test/admin-setup-guide.test.js test/prerequisites-checklist.test.js`.
3. Build a sample lab into a throwaway folder (never `portal/data`, `generated-labs`, or the real `%LOCALAPPDATA%`), export PDF, Word, and HTML, and run `node tools/lab-builder/check-lab-document.mjs <files>`. Look at the pages (rasterize the PDF, render the Word file with hidden Word or `tools/lab-builder/validate-office.mjs`, open the HTML in both themes). Do not claim a rendering you did not make.
4. Run `node tools/lab-builder/validate-office.mjs <file.docx>` for the Word outputs.
