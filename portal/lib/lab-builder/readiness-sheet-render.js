/**
 * Renders a lab's Readiness sheet in any of its formats from the lab's manifest and Markdown.
 * Shared by the portal (`exporter.js`) and the offline CLI (`tools/lab-builder/export-readiness-sheet.mjs`), so it imports
 * no npm packages: a lab built before this document existed renders the same way in both. Word and PDF come from the
 * sheet's Markdown through the same writers the facilitator guide uses; the web page is its own file, with the script that
 * totals GO or NO-GO.
 */

import { getBrandingLogoAbsolutePath, applyBrandingTokens } from "../branding.js";
import { resolveLabBrand } from "../branding-profiles.js";
import { hasBrandCustomization, normalizeBrand } from "./brand-theme.js";
import { buildDocxFromLabMarkdown } from "./docx-builder.js";
import { renderMarkdownToPdfBuffer } from "./pdf-builder.js";
import { prerequisitesBranding } from "./prereq-checklist-render.js";
import { deckThemeOf } from "./deck-theme.js";
import { buildReadinessSheet, readinessSheetBaseName, renderReadinessSheetMarkdown } from "./readiness-sheet.js";
import { renderReadinessSheetHtml } from "./readiness-sheet-html.js";

/** The formats the Readiness sheet is offered in. */
export const READINESS_SHEET_FORMATS = Object.freeze(["docx", "pdf", "html", "md"]);

const FORMAT_META = Object.freeze({
  docx: { ext: "docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  pdf: { ext: "pdf", contentType: "application/pdf" },
  html: { ext: "html", contentType: "text/html; charset=utf-8" },
  md: { ext: "md", contentType: "text/markdown; charset=utf-8" },
});

/** "markdown" is the same as "md". Returns null for anything that is not offered. */
export function normalizeReadinessSheetFormat(raw) {
  const token = String(raw ?? "docx").trim().toLowerCase().replace(/^\./, "");
  const format = token === "markdown" ? "md" : token;
  return READINESS_SHEET_FORMATS.includes(format) ? format : null;
}

/** The PDF of a sheet model. */
export function renderReadinessSheetPdfBuffer(model, { branding } = {}) {
  const footerLabel = [`${model.title} - ${model.documentTitle}`, model.footerText].filter(Boolean).join("  |  ");
  return renderMarkdownToPdfBuffer(renderReadinessSheetMarkdown(model), {
    title: `${model.title} - ${model.documentTitle}`,
    branding,
    repeatTableHeader: true,
    keepHeadingWithNext: true,
    drawLogo: true,
    footerLabel,
  });
}

/** The Word file of a sheet model. */
export function renderReadinessSheetDocxBuffer(model, { branding } = {}) {
  return buildDocxFromLabMarkdown(renderReadinessSheetMarkdown(model), { title: `${model.title} - ${model.documentTitle}`, branding });
}

/**
 * @param {object} input
 * @param {object} input.manifest the lab's manifest.json
 * @param {string} input.markdown the lab's index.md
 * @param {string} [input.format] docx (default), pdf, html, or md
 * @param {Record<string,string>} [input.replacements] term replacements
 * @param {object} [input.branding] replaces the active-profile layer of the brand
 * @param {string} [input.logoSourcePath] overrides the brand's logo file
 * @param {Date|string|number} [input.now]
 * @param {object} [input.env]
 * @returns {object} `{ status: 200, title, model, format, ext, contentType, baseName, buffer | text }` or `{ status, error }`
 */
export function renderReadinessSheetFile({ manifest, markdown, format = "docx", replacements = {}, branding, logoSourcePath, now, env = process.env } = {}) {
  const kind = normalizeReadinessSheetFormat(format);
  if (!kind) return { status: 400, error: `Unsupported readiness sheet format. Allowed values: ${READINESS_SHEET_FORMATS.join(", ")}.` };

  const brand = resolveLabBrand(manifest || null, { env, brand: branding });
  const entries = Object.entries(replacements || {}).filter(([k, v]) => k && v && k !== v);
  let content = String(markdown ?? "");
  let title = String(manifest?.title || "");
  for (const [search, replace] of entries) {
    content = content.split(search).join(replace);
    title = title.split(search).join(replace);
  }
  content = applyBrandingTokens(content, brand);
  title = applyBrandingTokens(title, brand);

  const custom = hasBrandCustomization(normalizeBrand(brand));
  const model = buildReadinessSheet({
    manifest: { ...(manifest || {}), title },
    markdown: content,
    brand: custom ? brand : null,
    now,
    replacements,
  });
  const meta = FORMAT_META[kind];
  const base = { status: 200, title: model.title, model, format: kind, ext: meta.ext, contentType: meta.contentType, baseName: readinessSheetBaseName(model.title) };
  const logoPath = custom ? logoSourcePath || getBrandingLogoAbsolutePath(brand.logo, env) : null;
  const styled = prerequisitesBranding(brand, logoPath, deckThemeOf(manifest));

  if (kind === "md") return { ...base, text: renderReadinessSheetMarkdown(model) };
  if (kind === "html") return { ...base, text: renderReadinessSheetHtml(model, { branding: styled.html || { primaryColor: styled.doc.primaryColor } }) };
  const buffer = kind === "docx" ? renderReadinessSheetDocxBuffer(model, { branding: styled.doc }) : renderReadinessSheetPdfBuffer(model, { branding: styled.doc });
  return { ...base, buffer };
}
