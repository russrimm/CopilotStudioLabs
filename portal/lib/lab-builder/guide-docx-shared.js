/**
 * Parts shared by the two administrator documents (`admin-guide-docx.js`, `prereq-checklist-docx.js`): the Word heading styles
 * and the footer line.
 *
 * The guides draw their section titles as Heading 1. Levels 2 to 4 are defined too, each with keep-with-next, because the lab
 * document style says every heading level keeps with the paragraph after it: a title the guide draws as Heading 2 (a walkthrough),
 * or one a person adds in Word later, then never ends a page by itself. The look matches the size and weight the guides already
 * use for their lower-level titles.
 */

const LEVELS = [
  { level: 2, size: 24, before: 200, after: 60 },
  { level: 3, size: 22, before: 160, after: 60 },
  { level: 4, size: 20, before: 120, after: 40 },
];

/** WordprocessingML for Heading 2, 3, and 4 (Heading 1 stays with each guide, because its color follows the brand). */
export function guideSubheadingStyles(ink) {
  return LEVELS.map(
    ({ level, size, before, after }) =>
      `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="${after}"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:color w:val="${ink}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`,
  ).join("\n");
}

const FOOTER_SEPARATOR = " \u00b7 ";
const FOOTER_MIN_TITLE = 24;

/**
 * The left side of a guide's footer: the lab title, the document name, and the brand's footer words, in that order, in at most
 * `max` characters. When they do not fit, the lab title is shortened at a word boundary (with an ellipsis) and the document name
 * stays whole: a footer that says "...Microsoft Copilot Studio on the" and never names the document tells the reader nothing.
 * The brand's words are dropped before the title is cut below `FOOTER_MIN_TITLE` characters.
 */
export function fitGuideFooter({ title, documentTitle, extra }, max = 95) {
  const trail = (parts) => parts.filter(Boolean).map((part) => `${FOOTER_SEPARATOR}${part}`).join("");
  const cut = (text, budget) => {
    if (text.length <= budget) return text;
    const room = text.slice(0, Math.max(1, budget - 1));
    const space = room.lastIndexOf(" ");
    let kept = space >= Math.floor(budget / 2) ? room.slice(0, space) : room;
    // Do not stop on a word that needs the next one ("... Assistant with").
    while (/\s(?:with|on|the|a|an|of|for|and|to|in|at|by)$/i.test(kept)) kept = kept.replace(/\s\S+$/, "");
    return `${kept.replace(/[\s,:;.\u2014-]+$/, "")}\u2026`;
  };
  const head = String(title || "").trim();
  for (const tail of [[documentTitle, extra], [documentTitle]]) {
    const rest = trail(tail);
    if (!head) return rest.slice(FOOTER_SEPARATOR.length);
    if (head.length + rest.length <= max) return `${head}${rest}`;
    if (max - rest.length >= FOOTER_MIN_TITLE) return `${cut(head, max - rest.length)}${rest}`;
  }
  return String(documentTitle || head);
}
