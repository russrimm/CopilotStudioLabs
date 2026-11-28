# Lab PDF Generator

Generates print-ready PDF walkthroughs (`<lab-id>-walkthrough.pdf`) from the 40 curated hand-written labs under `labs/<lab-id>/index.md` without requiring the Provisioning Portal (`http://localhost:3005`) to be running.

**You do not need this tool for the portal's "Download walkthrough PDF" button.** The portal builds a PDF for every built-in lab by itself, on demand, with its own zero-dependency PDF builder (no browser, no install), and keeps it until the lab changes. This tool is an optional extra for a richer, browser-rendered PDF (cover page, table of contents, full-size screenshot appendix): when a PDF made here is in `dist/lab-pdfs/` and is newer than the lab's text and pictures, the portal serves it instead. If you change a lab afterward, the older PDF is ignored automatically and the portal builds a current one. See [How the portal picks a PDF](#how-the-portal-picks-a-pdf) and [`portal/README.md`](../../portal/README.md).

> **Hand-written vs. generated labs:** This Playwright-based CLI renders the curated labs in `labs/`. Custom labs created by the 6-product Lab Builder (`generated-labs/<slug>/`) use the portal's built-in, zero-dependency pure-Node PDF builder (`portal/lib/lab-builder/pdf-builder.js` via `GET /api/lab-builder/generated/:labId/export?format=pdf`), which requires neither `tools/lab-pdf` nor Playwright (see [`docs/lab-builder.md`](../../docs/lab-builder.md#8-multi-format-and-per-topic-exports)). The portal's walkthrough PDF for a built-in lab uses the same builder (`portal/lib/lab-pdf.js`).

## How the portal picks a PDF

For `GET /api/labs/:id/pdf` (and the `GET /api/labs/:id/pdf/status` check that decides whether the Lab Preview button shows), the portal uses, in this order:

1. A PDF made by this tool in `dist/lab-pdfs/` (or the folder in `PORTAL_LAB_PDF_DIR`), only while it is newer than the lab's `index.md` and pictures.
2. A PDF the portal built earlier and kept, named for a fingerprint of the lab's text and pictures, so a changed lab is built again.
3. A new PDF built now in the export worker (one at a time, with a time limit and a per-visitor limit), unless `PORTAL_LAB_PDF_BUILD=off`.

The PDFs committed beside two labs (`labs/01-intro-workshop/` and `labs/06-energy-weather-agent/`) are separate, hand-made lab guides (a Word file and its PDF) that are older than the current lab text, so this route does not serve them.

If none of the three applies, the Lab Preview shows no download button and one sentence: "A ready-made PDF is not available for this lab yet. Use Print / Save PDF to make one from your browser."

## Usage

```powershell
cd tools\lab-pdf
npm install
npm run generate
npm run generate -- --lab=06-energy-weather-agent
npm run generate -- --out=..\..\dist\custom-lab-pdfs
```

Output defaults to `dist\lab-pdfs\` at the repository root. Each file is named `<lab-id>-walkthrough.pdf`.

The tool reuses the Playwright installation and browser binaries from `tools\screenshot-capture\`. If Playwright is not available there, install it locally in this folder (`npm install playwright && npx playwright install chromium`).

## Screenshots

Markdown image references are embedded inline and repeated in a full-size appendix. Inline screenshots link to their appendix page, and appendix pages link back to the inline reference.

If a referenced screenshot is missing, generation continues. The PDF shows a yellow "Screenshot pending" placeholder and the terminal logs a warning with the missing relative path. Add the image under the lab's `assets\` folder and rerun the generator.
