'use strict';

// ── False "came up empty" opener ─────────────────────────────────────────────
// The prompt gives the model a sentence for questions it cannot answer: "I've
// searched every corner of my memory and came up empty. Someone help me out —
// use !suggest". gpt-4o-mini sometimes says it and THEN answers correctly:
//
//   "…came up empty. Community advice suggests that Phynx used to be a top PvP
//    pick, but since the Dragoon Set changes of September 2026…"
//
// Rewording the prompt rule was tried on 2026-12-22 and did not settle it. This
// removes the opener when a real answer follows.
//
// Deliberately strict, because the opener is usually HONEST. All 22 replies in
// #arch-ai that carried it up to 2026-12-22 were read: 9 had text after it, and
// in all 9 that text was filler or a second "not documented". Dropping it there
// would turn an honest "I don't know" into a confident non-answer. So the reply
// must open with that sentence, and the rest must name everything the
// member asked about, cite something specific, and not admit a gap of its own.
// In doubt, leave the reply alone.

/** The template sentence on its own. "…came up empty on the drop rates" says WHAT is missing, so it stays. */
const OPENER = /^\s*I(?:['’]ve| have) searched every corner of my memory and came up empty\s*[.!]+\s*/i;
/**
 * "…came up empty regarding Dracoola's suitability for Sky Tower. However, community advice
 * suggests…" names what is missing and then answers it (2026-12-22). It counts as false only
 * when the very next words are the community advice the member asked about.
 */
const OPENER_ABOUT = /^\s*I(?:['’]ve| have) searched every corner of my memory and came up empty (?:regarding|on|about) [^.!?\n]{1,100}[.!]+\s*(?=(?:However|That said|But|Still),? community advice (?:suggests|says|recommends)\b)/i;
const HELP_ME_OUT = /^Someone help me out[^.!\n]*!suggest[^.!\n]*[.!]*\s*/i;
const CONNECTIVE = /^(?:However|That said|But|Still)\s*,?\s+/i;

/** Signs that the rest was read from the facts rather than made up to fill space. */
const SPECIFICS = [
    /\bcommunity advice (?:suggests|says|recommends|is)\b/i,
    /\b(?:January|February|March|April|May|June|July|August|September|October|November|December) (?:\d{1,2},? )?20\d\d\b/,
    /\bversion \d+\.\d+/i,
    /\b\d[\d,.]*[\s*_-]*(?:%|stars?\b|gems?\b|points?\b|shards?\b)/i,
];

/** Signs that the rest is itself an "I don't know". */
const ADMITS_A_GAP = [
    /(?:\bnot|n['’]t) (?:(?:yet|currently|been|officially) ){0,2}(?:documented|recorded|specified|covered|revealed|announced|known|part of|in my)\b/i,
    /\b(?:is|are|remains?) (?:still )?unknown\b/i,
    /\bnot (?:sure|certain)\b|\b(?:can['’]t|cannot) (?:confirm|say)\b/i,
    /\b(?:do|does)(?:n['’]t| not) (?:have|know|cover|mention|say|include)\b/i,
    /\bno (?:data|details?|information|records?)\b/i,
    /\b(?:mystery|murky|unclear)\b/i,
    /\b(?:might|may|could) be (?:an?|from|part|related|tied|one)\b/i,   // a guess; "might be worth" is advice
    /\bopinions (?:often |can |may )?(?:vary|differ)\b/i,
];

/** Question words that say nothing about the subject. */
const COMMON = new Set(('about after again also anyone archero best better between build builds could does done event events from game gear '
    + 'good have hero heroes know like more much need only really should some still than that them then there these they this what '
    + 'when where which while will with work worth would your').split(' '));

/** The words of the question that name its subject: "Is Phynx still good for PvP?" → ["phynx"]. */
function subjectWords(question) {
    return String(question == null ? '' : question).toLowerCase().match(/[a-z]{4,}/g)?.filter((w) => !COMMON.has(w)) || [];
}

/**
 * Drop the "came up empty" opener when a real answer follows it.
 * Returns the text unchanged in every other case, including empty input.
 * @param {string} text      the model's reply
 * @param {string} question  what the member asked
 */
function dropFalseEmptyOpener(text, question) {
    const s = String(text == null ? '' : text);
    const opener = [OPENER, OPENER_ABOUT].find((re) => re.test(s));
    if (!opener) return s;
    const rest = s.replace(opener, '').replace(HELP_ME_OUT, '').replace(CONNECTIVE, '').trim();
    const lower = rest.toLowerCase();
    // Every word, not any: "What rarity is Demeter?" is not answered by where Demeter unlocks.
    const subject = subjectWords(question);
    if (!subject.length || !subject.every((w) => lower.includes(w))) return s;
    if (!SPECIFICS.some((re) => re.test(rest))) return s;
    if (ADMITS_A_GAP.some((re) => re.test(rest))) return s;
    return rest.charAt(0).toUpperCase() + rest.slice(1);
}

module.exports = { dropFalseEmptyOpener };
