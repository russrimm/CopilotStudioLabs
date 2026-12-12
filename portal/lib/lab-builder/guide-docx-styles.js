/**
 * Word styles shared by the two administrator documents (`admin-guide-docx.js`, `prereq-checklist-docx.js`).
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
