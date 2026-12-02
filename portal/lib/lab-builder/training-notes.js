/**
 * Speaker notes for the pre-lab training decks, in the owner's format: the most important point (with the time), a casual
 * word-for-word talk track, an example to say out loud, a likely question from the room with an answer, and what to demo.
 * Every note is built only from what the deck already holds (the slide, the teaching brief, the lab's scenario, the plan),
 * so it never states a setting, a click path, a limit, or a number the portal does not have.
 *
 * Lines start with an uppercase label, as every deck's notes have: `SAY:` lines are the ones the AI writing path may reword
 * (portal/lib/ai/deck-blocks.js). A note is held to 150 to 220 words: it is topped up from a short list of ready bridges
 * when the slide has little to say, and the talk track is trimmed from the end when it has too much. Answer keys (for the
 * quiz) are only ever in the notes.
 */

import { endWithPeriod, lowerFirst, plainText } from "./training-text.js";

export const NOTES_MIN_WORDS = 150;
export const NOTES_MAX_WORDS = 220;

const wordCount = (text) => String(text || "").split(/\s+/).filter(Boolean).length;
const linesWords = (lines) => lines.reduce((sum, line) => sum + wordCount(line), 0);

export const minutesWord = (n) => `${n} minute${n === 1 ? "" : "s"}`;

/** Say a list in prose: "a, b, and c". */
function prose(items) {
  const list = items.filter(Boolean);
  if (list.length <= 1) return list[0] || "";
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(", ")}, and ${list[list.length - 1]}`;
}

const sentence = (text) => endWithPeriod(plainText(text));

/** Ready-made talk that is true of any slide, used only to bring a short note up to the minimum length. */
const BRIDGES = [
  "Take your time on this one. If the room goes quiet, that usually means people are reading, so wait a few seconds before you move on.",
  "Keep it conversational. You do not need to read the slide aloud, because everyone can read it. Say what it means in your own words.",
  "If someone asks something you cannot answer, say so, write it down, and tell them you will check Microsoft Learn after the session.",
  "Nothing here needs to be memorized. The lab guide has every step, so today is about understanding the idea.",
  "Watch the room as you go. If faces look lost, go back one slide and say the idea again in a simpler way.",
];

/**
 * Assemble a note. `parts`: `point`, `say` (talk track sentences, most important first), `example`, `question` ([q, a]),
 * `demo`, and `extra` (labels that always stay, such as PRESENTER CHECK or SOURCE). Returns the lines.
 */
export function composeNotes({ point, minutes, say = [], example = "", question = null, demo = "", extra = [] }) {
  const time = minutes ? ` (about ${minutesWord(minutes)})` : "";
  const talk = say.map(sentence).filter(Boolean);
  const build = (count) => {
    const lines = [`MOST IMPORTANT POINT: ${sentence(point).replace(/\.$/, "")}${time}.`];
    for (const s of talk.slice(0, count)) lines.push(`SAY: ${s}`);
    if (example) lines.push(`EXAMPLE: ${sentence(example)}`);
    if (question) lines.push(`LIKELY QUESTION: ${sentence(question[0]).replace(/\.$/, "?").replace(/\?\?$/, "?")}`, `ANSWER: ${sentence(question[1])}`);
    if (demo) lines.push(`DEMO: ${sentence(demo)}`);
    lines.push(...extra);
    return lines;
  };
  let count = talk.length;
  let lines = build(count);
  // Too long: drop talk sentences from the end (the extra labels and the question always stay).
  while (linesWords(lines) > NOTES_MAX_WORDS && count > 2) {
    count -= 1;
    lines = build(count);
  }
  // Too short: add bridges, one at a time, until the note reaches the minimum.
  let bridge = 0;
  while (linesWords(lines) < NOTES_MIN_WORDS && bridge < BRIDGES.length) {
    talk.push(BRIDGES[bridge]);
    bridge += 1;
    count = talk.length;
    lines = build(count);
  }
  return lines;
}

const letter = (i) => ["A", "B", "C", "D"][i] || String(i + 1);

/** The notes of one slide of a topic deck. `c` is the deck's context (see training-slides.js buildTopicDeck). */
export function topicNotes(slide, c) {
  const { topic, brief, scenario, short, name, sample } = c;
  const minutes = slide.minutes || 0;
  const b = slide.body || {};
  const demoLine = brief?.demo ? sentence(brief.demo) : "Show a finished example on screen, and change no settings while you do.";
  const sayOut = brief?.sayOutLoud ? sentence(brief.sayOutLoud) : "";
  switch (slide.kind) {
    case "title":
      return composeNotes({
        point: `This is a short, plain-words session on ${name}, and there is nothing to click today`,
        minutes,
        say: [
          `Welcome, everyone. Over the next ${c.total} minutes we look at ${name}. You do not need any background, because we start at the beginning and use everyday words.`,
          "This is a talk before the hands-on lab, so you will not follow along on a screen. You will do the steps later, with the lab guide in front of you.",
          `Next you will see why it matters, what it is, how it works, and when to use it. By the end you will be able to ${prose((c.outcomes || []).map((o) => lowerFirst(o)))}.`,
        ],
        example: sayOut || `Picture the team in this lab. ${scenario.problem}`,
        question: ["Do I need to know anything first?", "No. Every idea is explained the first time it comes up, and the lab guide covers the rest."],
        demo: "Nothing to demo yet. Show the cover, agree on the time, and ask who has used something like this before.",
      });
    case "why":
      return composeNotes({
        point: `Lead with the why: ${b.why ? sentence(b.why).replace(/\.$/, "") : `${short} saves the team real time`}`,
        minutes,
        say: [
          `Start with the reason, not the feature. ${b.why || ""}`,
          `On the left are the three things you should be able to do by the end: ${prose((b.outcomes || []).map((o) => lowerFirst(o)))}.`,
          `On the right is the plan, block by block, with the minutes for each. The total is ${b.total} minutes. Questions that need more depth go to the parking lot and to the lab.`,
        ],
        example: sayOut || `At ${scenario.agentName}'s team: ${scenario.problem}`,
        question: ["Do I need to know this already?", "No. The next slide starts with a plain definition, and each idea builds on the one before it."],
        demo: "Nothing to demo here. Point at the table of minutes so people know when each part comes.",
      });
    case "definition":
      return composeNotes({
        point: b.sentence ? sentence(b.sentence).replace(/\.$/, "") : `Say what ${short} is in one sentence`,
        minutes,
        say: [
          `Say the definition slowly, twice. ${b.sentence || ""}`,
          b.analogy ? `Then give the picture. ${b.analogy}` : "",
          b.thisTopic ? `In this topic that means ${lowerFirst(b.thisTopic)}` : "",
          b.inLab ? `And it is not abstract. ${b.inLab}` : "",
        ].filter(Boolean),
        example: sayOut || `Say it the way you would to a colleague: ${b.sentence || ""}`,
        question: [`Can you say that in even simpler words?`, b.analogy ? sentence(b.analogy) : `${short} is the part that does the work described in the box above. If one sentence is enough for a colleague, it is enough here.`],
        demo: demoLine,
        extra: topic.thin ? ["SOURCE: This slide follows Microsoft Learn. Read the Learn page before you present, because nobody has reviewed this topic by hand."] : [],
      });
    case "adds":
      return composeNotes({
        point: `${short} builds on an idea the room already heard, so only say what is new`,
        minutes,
        say: [b.recall, `Here is what is new in this topic. ${(b.items || []).join(" ")}`, "Do not repeat the earlier explanation. Point back to it and move on."],
        example: sayOut,
        question: ["Do I need to go back to the earlier part?", "Only if the idea is not clear. The slide above says where it was explained."],
        demo: demoLine,
      });
    case "needToKnow":
      return composeNotes({
        point: `Some people skip the earlier levels, so name the ${prose((b.items || []).map((i) => i.head.toLowerCase()))} this topic builds on`,
        minutes,
        say: [b.intro, ...(b.items || []).map((i) => `${i.head}. ${i.text}`), "Keep each one to a sentence or two. This is a reminder, not a lesson."],
        example: sayOut,
        question: ["Which of these is new to people?", "It is fine if all of them are. That is why they are on the slide."],
        demo: demoLine,
      });
    case "blocks": {
      const nodes = b.nodes || [];
      return composeNotes({
        point: `${short} has ${nodes.length} parts, and each one has one job: ${prose(nodes.map((n) => n.label))}`,
        minutes,
        say: [
          `Walk the cards from left to right. There are ${nodes.length} parts.`,
          ...nodes.map((n) => `${n.label}: ${plainText(n.plain)}`),
        ],
        example: sayOut,
        question: ["Which part do I set up first?", brief?.flow?.[0] ? `${brief.flow[0].label}. ${plainText(brief.flow[0].plain)} The next slide shows the whole order.` : `Start with ${nodes[0]?.label}. ${plainText(nodes[0]?.plain || "")}`],
        demo: demoLine,
      });
    }
    case "flow": {
      const steps = b.steps || [];
      return composeNotes({
        point: `It runs in ${steps.length} steps, from ${steps[0]?.label} to ${steps[steps.length - 1]?.label}`,
        minutes,
        say: [
          "Tell this one as a short story, one step at a time, and let each step finish before the next one starts.",
          ...steps.map((s, i) => `Step ${i + 1}, ${s.label}: ${plainText(s.plain)}`),
        ],
        example: sayOut,
        question: [`What if a step does not go as planned?`, `That is normal, and it is what the hands-on lab is for. You will see each step on screen and check the result against the lab guide.`],
        demo: demoLine,
      });
    }
    case "example": {
      const input = plainText(b.input).replace(/^["\u201c]|["\u201d]$/g, "");
      return composeNotes({
        point: `A real request goes in, and a result comes out: that is the whole idea in one picture`,
        minutes,
        say: [
          b.inputIsQuestion ? `Read the request on the left as if someone just asked it: ${input}` : `Read the left panel first. ${endWithPeriod(input)}`,
          `Now the right panel. ${endWithPeriod(plainText(b.output))}`,
          b.expect ? `When you do the lab, you will check this yourself. ${b.expect}` : "In the lab you will make this happen yourself and check the result.",
        ],
        example: `At ${scenario.agentName}'s team, someone asks, "${sample}"`,
        question: ["Will the answer be the same every time?", "Not word for word. Check that the result matches the idea, not the exact words."],
        demo: demoLine,
      });
    }
    case "fit":
      return composeNotes({
        point: `Be honest about limits: knowing when not to use ${short} saves a lot of time`,
        minutes,
        say: [
          "Read the Do card first, then the Avoid card, and give people a moment on each.",
          `Do: ${(b.use || []).map(plainText).join(" ")}`,
          `Avoid: ${(b.not || []).map(plainText).join(" ")}`,
          b.callout ? `${b.callout.lead} ${b.callout.text}` : "",
        ].filter(Boolean),
        example: sayOut,
        question: b.not?.[0] ? [`Can I use ${short} when this is true: ${lowerFirst(sentence(plainText(b.not[0])).replace(/\.$/, ""))}?`, `That is on the Avoid card: ${sentence(plainText(b.not[0]))}`] : ["Is it a good fit for everything?", "No. The Avoid card says where it is not."],
        demo: demoLine,
      });
    case "know": {
      const lines = [];
      for (const item of b.items || []) lines.push(`${item.label}: ${item.text}`);
      const unconfirmed = (b.items || []).filter((i) => !i.confirmed).map((i) => `PRESENTER CHECK: ${i.label}: ${i.text} If someone asks, say you will confirm it on Microsoft Learn and tell them after the session. Do not guess.`);
      return composeNotes({
        point: "Check these facts before you start, and say plainly where Microsoft Learn does not tell us",
        minutes,
        say: ["Walk down the table one row at a time. Each row has a status on the right, and the status is a word, not just a color.", ...lines],
        example: sayOut,
        question: ["Is this available in our tenant?", "Check the sources slide. Microsoft Learn is the authority, and anything marked Preview can change."],
        demo: "Nothing to click. Keep the table on screen while you answer questions about availability and licensing.",
        extra: [...unconfirmed, ...(c.links || []).slice(0, 2).map((l) => `SOURCE: ${l.title}, ${l.url}`)],
      });
    }
    case "terms":
      return composeNotes({
        point: "These are the words you will hear all day, and nobody needs to memorize them",
        minutes,
        say: ["Read each word aloud and ask whether it makes sense.", ...(b.items || []).map((i) => `${i.term}: ${i.plain}.`)],
        example: sayOut,
        question: ["Do I need to remember these?", "No. Come back to this slide whenever a word is new."],
        demo: "Nothing to demo. Leave the slide up while people read.",
      });
    case "labCase": {
      const cards = b.cards || [];
      return composeNotes({
        point: `This is the case you will build in the lab: ${scenario.agentName}, for ${scenario.audience}`,
        minutes,
        say: [
          "Everything in this lab is fictional, including the company and the data, but the situation is typical.",
          ...cards.map((card) => `${card.heading}: ${(card.items?.length ? card.items.map((item) => String(item).replace(/^["\u201c]|["\u201d]$/g, "")).join("; ") : card.text) || ""}`),
        ],
        example: sayOut || `Say the first question aloud: "${sample}"`,
        question: ["Is this a real company?", "No. The names and data are made up. The situation is the kind a real team has."],
        demo: demoLine,
      });
    }
    case "demo":
      return composeNotes({
        point: `Show it once, with the sample question, and let people see the result before the lab`,
        minutes,
        say: [
          "Keep the demo short. Say each step before you do it.",
          ...(b.steps || []).map((s, i) => `Step ${i + 1}: ${s}`),
          `Use the sample question on the right: ${b.prompt}`,
          b.expected?.length ? `Point out: ${b.expected.join(" ")}` : "Point out what changed on screen, and read the answer aloud.",
        ],
        example: sayOut,
        question: ["Will this look the same in the lab?", "Close, but screens change. The lab guide always has the current steps, so trust it over any memory of a demo."],
        demo: "This is the demo. Do not change any settings, and say what you are looking at as you go.",
      });
    case "quiz": {
      const answers = (brief?.quiz || []).slice(0, 4).map((q, i) => `ANSWER ${i + 1}: ${letter(q.answer)}, ${endWithPeriod(plainText(q.options[q.answer]).replace(/[.]+$/, ""))} ${plainText(q.why)}`);
      return composeNotes({
        point: "Give people about 30 seconds per question, then reveal the answer and say why",
        minutes,
        say: ["Read each question aloud, give people a moment, and then share the answer. There are no grades."],
        example: "",
        question: ["What if most people get one wrong?", "Good. Say the idea again in simpler words, and note it for the lab."],
        demo: "Nothing to demo. Keep the questions on screen.",
        extra: answers,
      });
    }
    case "next":
      return composeNotes({
        point: `Wrap up: ${(b.takeaways || []).length} takeaways, then the hands-on lab`,
        minutes,
        say: [
          `Here are the ${(b.takeaways || []).length} things to remember. ${(b.takeaways || []).join(" ")}`,
          ...(b.next || []).map((n) => `${n.label}: ${n.title}${n.time ? `, ${n.time}` : ""}. ${n.text || ""}`),
          "The lab guide has every step, so you do not need to remember anything from today except the ideas.",
        ],
        example: sayOut,
        question: ["How long is the hands-on lab?", c.labTime ? `About ${c.labTime.replace(/^about\s+/, "")}. The card on the right says so.` : "The lab guide gives the time for each step."],
        demo: "Nothing to demo. Ask for questions and write down anything people want to come back to.",
      });
    case "sources":
      return composeNotes({
        point: "These are the Microsoft Learn pages used, and Learn always wins if anything changes",
        minutes,
        say: [
          `Everything in this deck was checked against Microsoft Learn${b.checkedOn ? ` on ${b.checkedOn}` : ""}. If a page changes after today, the Learn page is right and this deck is not.`,
          "Re-check anything marked Preview before you teach it or commit a design to it.",
          "Point people to the first link if they want to read more before the lab.",
        ],
        example: "",
        question: ["What if Learn changes after today?", "Learn wins. Check the page, and update your own copy of this deck."],
        demo: "Nothing to demo. Use the time for questions.",
        extra: (b.links || []).map((l) => `SOURCE: ${l.title}, ${l.url}`),
      });
    case "compare": {
      const [first, second] = b.columns || [];
      return composeNotes({
        point: `The idea is the same in both harnesses, but the name, the place, and the limits can differ`,
        minutes,
        say: [
          `${b.intro} We covered ${b.concept} in the ${first?.name} part. Now look at the ${second?.name} side by side.`,
          ...(b.columns || []).map((col) => `${col.name}: it is called "${col.term}". ${col.summary}${col.where ? ` Where to find it: ${col.where}` : ""} Availability: ${col.availability}.`),
        ],
        example: "",
        question: ["What stays the same between the two?", "The goal. What changes is the name, the place, and the limits, as the two cards show."],
        demo: "Nothing to demo. Keep both cards on screen.",
        extra: [
          ...(slide.sources || []).map((s) => `SOURCE: ${s.title}, ${s.url}`),
          ...(slide.checkedOn ? [`SOURCE CHECKED: ${slide.checkedOn}, against Microsoft Learn.`] : []),
          ...(slide.uncertainNote ? [`PRESENTER CHECK: ${slide.uncertainNote} If someone asks, say Microsoft Learn does not confirm it, and do not guess.`] : []),
        ],
      });
    }
    default:
      return [`MOST IMPORTANT POINT: ${slide.title} (about ${minutesWord(minutes)}).`];
  }
}
