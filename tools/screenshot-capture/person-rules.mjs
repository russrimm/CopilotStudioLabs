// What counts as a person on a captured page. Data only: the masking itself runs inside the page (see `maskSensitiveInPage` in
// redact.mjs), which cannot import anything, so these rules are passed in as plain strings.
//
// The rule is a ROLE, never a name: a column whose header means a person, a label that names one, a picker, a persona, a list of
// who has access. Nothing here knows any real person. English headers only; a header in another language is not recognized, and the
// picture is then saved for review when the page still looks like a column of people (see `unrecognized` in redact.mjs).

/** Lower case, letters and digits only, one space between words: how a header's visible text is compared. */
export const normalizeHeader = (text) => String(text ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Headers that are never people, even when a looser rule would match (checked first). Matches the normalized header. */
export const NON_PERSON_HEADER_SOURCE = "^(?:names?|agents?|agent names?|topics?|topic names?|descriptions?|triggers?|trigger phrases|phrases|status|state|type|kind|category|categories|environments?|environment names?|regions?|solutions?|versions?|counts?|size|sizes|languages?|channels?|connectors?|tools?|knowledge|sources?|products?|plans?|licenses?|urls?|ids?|titles?|subjects?|comments?|harness|agent harness|actions?|enabled|default|priority|score|rating|duration|total|percentage)$|\\b(?:types?|counts?|status|states?|ids?|versions?|sizes?|languages?|regions?|environments?|solutions?)$";

/**
 * Headers that name a person: every cell under one is covered. Matches the normalized header. The "<verb> by" forms cover "Modified by",
 * "Created by", "Last edited by", "Submitted by", "Approved by", and their variants.
 */
export const PERSON_HEADER_SOURCE = [
  "^(?:primary |secondary |original |current |agent |app |flow |solution |topic |site |team )?(?:owners?|co ?owners?|authors?|editors?|creators?|makers?|contributors?|collaborators?)$",
  "^(?:assigned to|assigned user|assigned users|assignees?|assigned by|owned by|shared with|people with access|people|person|members?|team members|participants|attendees)$",
  "^(?:reviewers?|approvers?|requesters?|requestors?|submitters?|senders?|recipients?|managers?|contacts?|primary contact|point of contact)$",
  "^(?:user ?names?|user principal names?|upn|e ?mail|e ?mail addresses?|full names?|first names?|last names?|surnames?)$",
  "^(?:last )?(?:created|modified|edited|updated|changed|saved|published|submitted|approved|reviewed|requested|resolved|opened|deleted|uploaded|shared|owned|managed|assigned|run|started|triggered|initiated|executed|sent|added|invited|completed|closed|checked out|signed off|authored|made|built|imported|installed|deployed|renamed|restored|archived|exported)(?: on)? by$",
].join("|");

/**
 * Headers that hold a date but may also hold the name of who did it ("Last modified" can read "Nov 5 by <name>"). Only the part of a cell
 * that is not a date, a time, or a relative time is covered. Matches the normalized header.
 */
export const TIME_HEADER_SOURCE = "^(?:last |date |time )?(?:modified|edited|updated|changed|saved|published|created|opened|used|run|activity|synced?|signed in|accessed|deployed|refreshed|imported)(?: on| at| date| time)?$";

/** A cell under a person header that holds none (the cell stays readable). Matches the whole trimmed text. */
export const PERSON_PLACEHOLDER_SOURCE = "^(?:[-\\u2013\\u2014\\u2022.\\s]*|unassigned|none|n\\/a|na|nobody|no one|no owner|unknown|blank|\\(blank\\)|me|you)$";

/** The words of a date or a relative time: a token of these (with a digit or a relative word in the text) is kept, anything else in a time column is covered. */
export const DATE_WORD_SOURCE = "^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|am|pm|a\\.m\\.|p\\.m\\.|utc|gmt|z|at|on|of|a|an|few|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|ago|yesterday|today|tomorrow|now|just|last|this|next|recently|never|unknown|none|n\\/a|pending|draft|published|unpublished|not|yet|no|modified|edited|updated|created|saved|autosaved|saving|since|the|and|to|from|st|nd|rd|th)$";

/** The words that make a text a relative time or a keyword on its own ("2 hours ago", "Yesterday", "Just now"), so that month and weekday words count as date words. */
export const RELATIVE_WORD_SOURCE = "^(?:ago|yesterday|today|tomorrow|now|just|recently|never|unknown|none|n\\/a|pending|draft|published|unpublished|autosaved|saving|last|this|next)$";

/** A person's name as one to four words that start with a capital letter (letters, apostrophes, periods, and hyphens only). Used with the `u` flag. */
export const NAME_SHAPE_SOURCE = "^\\p{Lu}[\\p{L}'\u2019.-]*(?:\\s+\\p{Lu}[\\p{L}'\u2019.-]*){0,3}$";

/** The heading of a list of people: the items under it (names, emails) are covered; the role words beside them stay. Matches the normalized heading. */
export const PEOPLE_LIST_HEADING_SOURCE = "^(?:shared with|people with access|who has access|has access|share with|owners|co ?owners|members|team members|collaborators|editors|viewers|invited people|people|participants|attendees|reviewers|approvers)$";

/** Words that stay readable inside a list of people (a role, an action, a count). Matches the whole trimmed text, any case. */
export const PEOPLE_KEEP_SOURCE = "^(?:can (?:edit|view|comment|manage|use|share)|owner|co-?owner|editor|viewer|member|guest|admin|administrator|reader|contributor|pending|remove|share|copy link|manage access|add|invite|reply|resolve|edit|delete|more actions|\\d+)$";

/** Text inside the account flyout that stays (the actions), so that the name, the address, and the organization are the rest. Matches the whole trimmed text, any case. */
export const ACCOUNT_KEEP_SOURCE = "^(?:view account|my account|my profile|my microsoft 365 profile|view profile|sign out|sign in|switch account|sign in with a different account|sign in with another account|add account|account|profile|close|settings|help|manage account|manage accounts|personal|work|school)$";

/** What a label of the signed-in person says before the name: "Account manager for Ada Lovelace". Group 1 is the name. Used with the `i` flag. */
export const NAME_FROM_LABEL_SOURCE = "^(?:account manager for|open account menu for|open profile card for|open persona card for|profile picture of|profile picture for|picture of|photo of|avatar of|avatar for|contact card for|signed in as|sign out of)[:\\s]+(.{2,60})$";

/** Page components that are people by role, wherever they are: pickers, personas, author and creator bits, facepiles. Matched against class, data-testid, and data-automation-id. Used with the `i` flag. */
export const PERSON_HOOK_SOURCE = "author(?!iz|is|ing|ity)|commenter|created-?by|modified-?by|edited-?by|updated-?by|owner-?name|user-?name|persona(?!l)|people-?picker|facepile";

/** Controls and regions the page itself marks as people: pickers, shared-with lists, and account menus. */
export const PERSON_REGION_SELECTORS = Object.freeze([
  "[role='combobox'][aria-label*='people' i]",
  "[role='listbox'][aria-label*='people' i]",
  "[role='list'][aria-label*='shared with' i]",
  "[role='list'][aria-label*='people with access' i]",
  "[aria-label*='people picker' i]",
  "[aria-label*='select people' i]",
  "[aria-label*='search for people' i]",
  "[aria-label*='shared with' i]:not(button):not(a)",
  "[aria-label*='people with access' i]:not(button):not(a)",
  "[data-testid*='people-picker' i]",
  "[data-testid*='peoplepicker' i]",
  "[data-testid*='shared-with' i]",
  "[data-testid*='sharedwith' i]",
  "[itemprop='author']",
  "[rel='author']",
]);

/** The flyout of the account menu: its text is the name, the address, and the organization, so all of it is covered except the actions. */
export const ACCOUNT_REGION_SELECTORS = Object.freeze([
  "[aria-label*='account manager' i]",
  "[aria-label*='account menu' i]",
  "[aria-label*='profile card' i]",
  "[aria-label*='signed in as' i]",
  "[id^='mectrl_body']",
  "[id^='mectrl_currentAccount']",
]);

/** Cells' own visual parts of a person: an avatar, a photo, or a persona's initials. */
export const PERSON_MEDIA_SELECTORS = Object.freeze([
  "img",
  "[class*='avatar' i]",
  "[class*='persona' i]",
  "[class*='initials' i]",
  "[class*='coin' i]",
  "[role='img'][aria-label]",
]);
