/**
 * Small generic sections for the facilitator guide.
 *
 * The facilitator guide is drawn twice, as Markdown (which also feeds Word and PDF) and as a standalone web page. A
 * section made here is plain data, so each of its two renderers prints it the same way and a new block of generated
 * guidance does not need its own pair of drawing functions:
 *
 *   { heading, level, blocks: [ { type: "p", text } | { type: "bullets", items } | { type: "checklist", items }
 *                               | { type: "table", head: [...], rows: [[...], ...] } ] }
 *
 * Text may use **bold** and `code`. Pure functions, no I/O.
 */

const mdCell = (value) => String(value ?? "").replace(/\|/g, "\\|").replace(/\s*\r?\n\s*/g, " ").trim();

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Escaped HTML with **bold** and `code` turned into tags. */
function inlineHtml(value) {
  return escapeHtml(value)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

/** The sections as Markdown lines, each section starting with a blank line. */
export function renderSectionsMarkdown(sections = []) {
  const lines = [];
  for (const section of sections) {
    if (!section?.blocks?.length) continue;
    lines.push("", `${"#".repeat(section.level || 3)} ${section.heading}`);
    for (const block of section.blocks) {
      lines.push("");
      if (block.type === "p") lines.push(block.text);
      else if (block.type === "bullets") lines.push(...block.items.map((item) => `- ${item}`));
      else if (block.type === "checklist") lines.push(...block.items.map((item) => `- [ ] ${item}`));
      else if (block.type === "table") {
        lines.push(`| ${block.head.map(mdCell).join(" | ")} |`, `| ${block.head.map(() => "---").join(" | ")} |`);
        for (const row of block.rows) lines.push(`| ${row.map(mdCell).join(" | ")} |`);
      }
    }
  }
  return lines;
}

/** The sections as an HTML string. */
export function renderSectionsHtml(sections = []) {
  return sections
    .filter((section) => section?.blocks?.length)
    .map((section) => {
      const level = Math.min(4, Math.max(2, section.level || 3));
      const body = section.blocks
        .map((block) => {
          if (block.type === "p") return `<p>${inlineHtml(block.text)}</p>`;
          if (block.type === "bullets") return `<ul>${block.items.map((item) => `<li>${inlineHtml(item)}</li>`).join("")}</ul>`;
          if (block.type === "checklist") {
            return `<ul class="checklist">${block.items.map((item) => `<li><label><input type="checkbox"> <span>${inlineHtml(item)}</span></label></li>`).join("")}</ul>`;
          }
          if (block.type === "table") {
            return `<table><thead><tr>${block.head.map((h) => `<th>${inlineHtml(h)}</th>`).join("")}</tr></thead><tbody>${block.rows
              .map((row) => `<tr>${row.map((c) => `<td>${inlineHtml(c)}</td>`).join("")}</tr>`)
              .join("")}</tbody></table>`;
          }
          return "";
        })
        .join("\n");
      return `<h${level}>${escapeHtml(section.heading)}</h${level}>\n${body}`;
    })
    .join("\n");
}
