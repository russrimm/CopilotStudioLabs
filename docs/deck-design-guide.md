# Deck design guide

How the portal's PowerPoint decks are designed, how to keep them effective, and which skills are worth turning on for people who work on them. US English. The first section is the recommendation, on one page. The rest is the reference.

## Recommendation: skills and guidance (one page)

**Short answer.** Yes, use two existing skills for hand-built decks, and add one small repo file for sessions that change the generator. Do not put any skill into the portal runtime.

| Skill (where it is on this machine) | What it gives | What it costs | Verdict |
| --- | --- | --- | --- |
| `pptx` (`~\.copilot\skills\pptx`) | A create, edit, and validate workflow for .pptx files; pptxgenjs patterns; a type, color, and spacing cheat sheet; a required render-to-image check | Proprietary license (Anthropic): its text and scripts may not be copied or adapted. 1.1 MB, 58 files. Needs Node and pptxgenjs (MIT), python-pptx, and LibreOffice or PowerPoint to render | Enable for one-off, hand-built or edited decks (a customer deck, a fix to a generated deck). Reference it by name; never copy it |
| `training-deck-builder` (`~\.copilot\skills\training-deck-builder`) | The owner's workflow for a one-hour training deck: scope, research, outline, build, casual word-for-word speaker notes, render check, deliver | Owner-authored, 3 KB, no license file; it points at the Scout `lib.js` and `render.ps1` helpers | Enable. It is the right house workflow for hand-built training decks |
| `impeccable` (Apache-2.0 copy under the GitHub app's `app-skills`), `critique`, `gstack-plan-design-review` | Design laws and a test for "does this look AI-made": type scale, spacing, contrast, banned patterns | Web-oriented. The Apache copy is 2.7 MB; the other copies have no license file on disk | Use as a review checklist, not a generator. Its bans on side-stripe cards and kicker labels disagree with the owner's sample deck, which this portal follows on purpose (see "Where the guidance disagrees") |
| `humanizer`, `writing-style-dna` | Removes AI-sounding phrasing; matches the owner's voice | No license file; small | Use on speaker notes you write by hand. The portal's own slide and note text is curated, so there is nothing to run it on |
| `hyperframes`, `media-use`, `web-design-guidelines`, `gstack-design-*`, `whiteboard-video` | Video, HTML decks, web UI review | Large (up to 1.9 MB); several need the network | Not for PowerPoint. Skip them |

**What goes in the portal.** Nothing from a skill. The portal builds decks in pure Node and must keep doing so (it runs in a Linux container with no PowerPoint or LibreOffice). The useful ideas are already in code: the design tokens (`training-design.js`), the measured fit and the readable type scale (`pptx-text-fit.js`, `pptx-builder.js`), contrast-safe brand colors (`color-contrast.js`), and the design QA (`tools/lab-builder/lib/deck-qa.mjs`). The ideas are cited below, not copied.

**What goes in the repo.** One concise instructions file, `.github/instructions/training-decks.instructions.md`. It tells a Copilot session what the design system is, which commands to run, and which numbers must not drift. That is cheaper and safer than a skill, and it carries no license.

**Dependencies to add.** None. The QA runs on Node. For a visual check use PowerPoint through COM (hidden) with `tools/lab-builder/render-deck-png.ps1`, or LibreOffice where it is installed; the portal never needs either.

**Example decks.** Three Scout-built decks on this computer (dark title and closing slides, light content slides, rows of white cards with a colored edge stripe, 12 to 15 pt text, no screenshots) match the look the training decks already follow. Two other candidates are protected files that could not be read. Nothing here shows which deck the owner likes best. To tune the look further, ask for: (1) the file name of the two or three decks you consider the best, (2) the slide numbers you like and one phrase for why (layout, diagram, screenshot treatment), and (3) an unprotected copy or a PDF of any protected deck. No private deck content was copied or committed.

## What the audit found

The portal draws two families of decks.

- **Pre-lab training decks** (`training-pptx.js`): concept decks with no screenshots. Already consistent and accessible, but text sat at 14 to 15 pt in cards that were mostly empty, a few labels and pills were under 12 pt, and one "day" slide could stack two text boxes.
- **Lab decks** (`pptx-builder.js`, the per-topic `topics/*.pptx` and the whole-lab deck): the weak family. Body text was 9.5 to 11.5 pt, text was cut with an ellipsis instead of split across slides, seven slides in a row were titled "Essential Topic Takeaways", cards were mostly empty, a check or troubleshooting list was repeated on two slides, the screenshot was about 5 in wide with a 9.5 pt caption, a one-line sample prompt sat in a huge dark box, and a light brand color (yellow) made hundreds of text runs unreadable.

## Design system

### Color roles

One meaning per color, in every deck. A brand profile changes the colors, never the layouts, and every text color is darkened only as far as it takes to reach 4.5:1 on the surface it sits on.

| Role | Training decks | Lab decks |
| --- | --- | --- |
| Structure (headers, numbers, links, bullets) | teal `0B6E99`, or the brand primary | brand primary, darkened for text (`primaryHex`) |
| Emphasis (callout stripes, chevrons, highlights) | coral `F26B4F` (text-safe `C2432A`), or the brand secondary | brand secondary |
| Dark surface (title, divider, closing) | navy `10303F`, or a dark tone of the primary | not used; the cover is light with a brand bar |
| Fill that carries white text | `fillForWhiteText(color)` | `primaryFillHex` (table headers) |
| Decoration (bars, dividers, frames) | marked decorative | the brand color itself (`primaryBrandHex`), marked decorative |
| Success, caution, quiz | green, amber, purple tints | green, amber, purple tints |
| Harness (training decks) | green Standard, purple Microsoft Copilot, teal Customer Conversation, always beside the harness name | same |

### Type scale (points)

| Use | Training decks | Lab decks |
| --- | --- | --- |
| Cover title | 48 down to 28 | 40 down to 24 (lab cover), 34 down to 22 (topic cover) |
| Slide title | 30, 26, 24, 22 | 21, then two lines at 20 or 18 |
| Eyebrow or kicker | 12, 11 | 11, 10 |
| Card heading | 19 (body size + 3 when text grows) | body size + 3 |
| Body | 12 to 20 (grows through 20, 18, 17, 16, 15, 14; never under 12) | 12 to 20 (same ladder) |
| Table text | 12 to 13 | 15 down to 12, whatever fits |
| Code | 14 | 13 to 16, wrapped, never cut |
| Caption, pill, tag | 12 | 12 (two lines at most) |
| Footer, slide number, small-caps label | 10 | 10 |

The rule: text grows to use the room a card has (up to 20 pt) and is never set under 12 pt. A card that cannot hold its text at 12 pt is a layout bug, so the builder splits the content across slides first.

### Spacing grid and safe areas

| | Training decks | Lab decks |
| --- | --- | --- |
| Margin | 0.6 in | 0.7 in |
| Content area | 1.65 in to 6.75 in down, 12.13 in wide | 1.33 in to 6.78 in down, 11.9 in wide |
| Gap between blocks | 0.2 in (0.1 in tight) | 0.25 in |
| Card padding | 0.25 in | 0.23 in sides, 0.18 in top and bottom |
| Footer | 7.08 in down, 10 pt | 7.1 in down, 10 pt |

Nothing may cross the footer line, leave the slide, or sit in the 0.6 to 0.7 in margin. Leftover room is not filled with decoration: cards size to their text (`hug`), and diagram slides sit a little above the middle of their area.

## Layout library

Training decks: title (dark, three outcomes), agenda, section divider, why it matters (two cards and a context callout), what is it (one big sentence and a three-box picture), you will need to know (idea cards), building blocks (cards in a row or two rows), how it works (numbered chevron flow), see it in action (input, arrow, result), when to use it and when not to (two columns), things to know (fact rows), key terms, check your understanding (numbered questions), what you will do in the lab, learn more, same idea in two places (comparison), closing.

Lab decks: topic cover (title, outcomes, four fact chips), core concepts (mental model and mechanics), takeaways (packed to fill each slide), when to use it and best practices, availability and cautions, surface comparison and configuration tables, copy-ready prompt (code card sized to its text), hands-on walkthrough (numbered steps beside a framed screenshot, with "What you should see"), full-size figure, check your work and troubleshooting, knowledge check (same type size on every question), Learn references.

Vary the rhythm: never more than two card slides in a row without a diagram, a flow, a screenshot, or a table. Pick the layout by the content (steps go in a walkthrough, a comparison goes in two columns, a list of terms goes in term cards), not by habit.

## Screenshots

- Capture the relevant region, not the whole browser. Crop at capture time to the panel the step is about; the builder never crops or stretches a picture, it only scales it to fit.
- Frame: white frame with a hairline border, centered across its column, top-aligned with the step list beside it. The same frame on every slide.
- Size: beside a step list the picture gets about 56 percent of the width (a little over 6 in wide); a full-size figure gets the whole content area. A screenshot under 4.8 in wide is a defect (the deck tests check it).
- Caption: 12 pt italic, two lines at most, ending with the figure's own caption from the lab. Long captions are shortened to fit.
- Alt text: the lab's own description of the screen, never "screenshot". The QA fails a picture with no alt text.
- Numbering: the numbers on the slide are the lab's step numbers. If you add numbered callouts on an image, use the same numbers, white on the brand fill, at least 0.3 in across, and group each callout with the picture and give the group alt text. The generator does not draw on-image callouts today because the capture data has no coordinates; add them at capture time.
- Never put text in an image. Titles, labels, and steps stay real text boxes.

## Text

- One idea per slide. A title says what the slide is about; where the content allows, state the takeaway ("Four building blocks make up an agent") rather than only the section label.
- Words: aim for 60 to 100 words on a slide and never more than 150 (the QA warns above 150). Bullets: five or fewer per card, two lines each where possible, a full sentence each.
- Size: 14 to 18 pt for body in a room, never under 12. If it does not fit, split the slide; do not shrink or cut.
- Content that is cut for the slide stays in the speaker notes.
- Plain US English, official product names, no emojis, no invented settings or click paths.

## Speaker notes

Every slide has notes: the time, a casual word-for-word talk track, an example, a question for the room, and what to demo. Answer keys for quizzes live in the notes only. A title that had to be shortened keeps its full text in the notes and the alt text.

## Accessibility

- Reading order: the title first, then the content, then the footer and slide number.
- A real title placeholder on every slide; one language (US English); no text baked into pictures.
- Alt text on every picture, diagram group, and table; shapes with no text are marked decorative.
- Contrast of at least 4.5:1 for every text and background pair, including brand colors. A light brand color (yellow) keeps its look on bars and fills, and text in that color is darkened until it passes.
- Do not rely on color alone: harness colors always sit beside the harness name, and checks use a box glyph as well as a green card.

## QA checks

The deck design QA reads the finished .pptx and fails on five things: text overflow, text under the minimum size (12 pt, or 10 pt for the footer, slide number, eyebrow, and small-caps labels), overlapping text, missing alt text (or a text-less shape not marked decorative), and text under 4.5:1 contrast. It also warns, without failing, about sparse slides, walls of text (over 150 words), and missing notes.

```powershell
node tools/lab-builder/check-deck-design.mjs path\to\deck.pptx          # one deck
node tools/lab-builder/check-deck-design.mjs path\to\lab-folder --warnings   # every deck under training\ and topics\
node --import ./test/setup-isolate-user-products.mjs --test test/deck-qa.test.js   # from portal\
```

The test builds sample decks (training decks, lab decks with screenshots, and four brand profiles including a light yellow and two wide fonts) and fails the build on any problem. It does not render anything, so it cannot judge taste or catch a font that PowerPoint substitutes; it judges geometry, size, alt text, and contrast.

For a visual check, render the deck to pictures and look at them at slide size. `tools/lab-builder/render-deck-png.ps1` exports PNGs through PowerPoint with no window; it refuses to run if PowerPoint is already open, so it never touches anyone's documents. Look for: a title that wraps into the content, a card with a lot of empty room, text that is small next to its neighbors, a screenshot that is hard to read, and two slides in a row that look the same.

## Where the guidance disagrees

The design skills (impeccable, critique) call three patterns "AI tells": a colored stripe down the edge of a card, a small letter-spaced label above every title, and rows of identical cards. The owner's own Scout-built decks use all three, and the pre-lab training decks were built to match the owner's sample deck. The portal keeps them because that is the owner's look and the stripes and labels carry meaning (the stripe color is the topic's role; the label names the section). The cure the skills ask for is real, though: vary the layouts (diagrams, flows, comparisons, screenshots) so the cards are not the only shape on the page. If the owner decides to move away from stripes or kickers, change them in `training-design.js` and the lab-deck header in `pptx-builder.js`; the QA and the type scale do not depend on them.

## Not changed, and why

- Slide titles are still "Section: Topic" in the training decks. A combined deck needs the topic name in each title so the duplicate-slide guard can tell slides apart; takeaway titles are best written by the AI writing path (`deck-blocks.js` leaves titles alone on purpose). This is the next improvement with the most effect.
- Real PowerPoint and Word rendering on other machines. The previews here come from PowerPoint COM on one Windows machine; the QA is structural.
