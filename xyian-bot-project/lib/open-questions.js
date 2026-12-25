'use strict';

// ── What Arch AI could not answer ───────────────────────────────────────────
// When an answer in #arch-ai says that the bot does not know, the question goes on a list, without
// who asked it and where. Once a week the officials see the ones that were asked most, with a button
// to answer each. Pure: rules and texts. The Discord half is in lib/open-questions-desk.js.
//
// THE PROMPT IS NOT TOUCHED, so saysItDoesNotKnow() has to read it from the words of the answer. Most answers
// are good ones that name some missing detail at the end ("How to enter isn't documented"). Those are no gap:
// the first sentence says whether the question itself was answered, sometimes the second. It is measured with the logs of
// scripts/answer-check.js, see test/open-questions.test.js.
//
// NOBODY'S NAME. Tags are taken out before anything is saved. A name that somebody typed as a word stays in the text of
// a question, and `!forget` points it out (docs/FORGET-A-MEMBER.md). After 30 days the text is gone, also from the posts.

const { dayKey, HOUR_MS } = require('./schedule');

const DAY_MS = 24 * HOUR_MS;
const LIMITS = {
    questions: 60,
    ageMs: 30 * DAY_MS,         // since it was asked last
    text: 200,                  // it has to fit into the text box again
    post: 5,                    // with buttons
    more: 15,                   // without, under `!questions`
    /** answer-check.js logs this much of an answer, so this is what the measuring is true for. */
    read: 300,
};
const POST_HOUR = 9;
const NO_PINGS = { parse: [] };
const COLOR = 0x5865f2;

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const short = (s, most) => (s.length > most ? `${s.slice(0, most - 1).replace(/[\ud800-\udbff]$/, '').trimEnd()}…` : s);
/** What somebody typed shows as they typed it: no bold, no tag and no link in the bot's own post. */
const SPECIAL = /[\\*_~`|[\]()<>#@:]/g;
const plain = (s) => s.replace(SPECIAL, '\\$&');
/** On the post, where all of it together has a limit too: a question that is mostly such signs comes without them. */
function shown(question, most = LIMITS.text) {
    const text = short(question, most), typed = plain(text);
    return typed.length <= most * 1.3 ? typed : text.replace(SPECIAL, '');
}

// ── Does this answer say that the bot does not know? ────────────────────────

/** The template from the prompt and its relatives. They count anywhere in the part that is read. */
const GIVES_UP = [
    /\b(?:came|come|coming) up (?:empty|blank)\b|\bsearched every corner\b|\bstumped\b/i,
    /\bthat['’]s all (?:the|my|that|I)\b|\bonly names? (?:it|them)\b/i,
    /(?:n['’]t|\bnot) explain (?:how (?:it|they)|what (?:it|they))\b/i,
];

/** "isn't documented", "hasn't been announced yet", "I can't confirm", "the notice doesn't say". In the first sentence they are about the question. */
const GAPS = [
    /(?:\bnot|n['’]t) (?:[\w-]+ ){0,2}(?:documented|recorded|specified|listed|named(?! (?:for|after))|covered|revealed|announced|confirmed|known|clear)\b/i,
    /\b(?:neither|no|none)\b[^.]{0,60}\b(?:is|are|was|were) (?:documented|recorded|listed|confirmed|known)\b/i,
    /\b(?:is|are|remains?) (?:still )?(?:unknown|unclear|undocumented|a mystery)\b/i,
    /\b(?:do|does|did)(?:n['’]t| not) (?:[\w-]+ )?(?:say|explain|specify|mention|document|describe|tell)\b/i,
    /\bI (?:do not|don['’]t|can ?not|can['’]t|could not|couldn['’]t) (?:[\w-]+ )?(?:have|know|find|see|confirm|say|tell|point|give)\b/i,
    /\bI(?:['’]ve got| have) no\b|\bI(?:['’]ve)? only (?:got|have)\b|\bI(?:['’]ve got| have)\b[^.]*, but not\b/i,
];

/** The second sentence counts when it names what was asked: "What does X do?" and "X is an artifact. Its effect isn't documented." */
const ASKED = [
    [/\bwhat (?:is|are|do|does)\b/i, /^(?:its|their) (?:(?:exact|full|level \d+|stats(?:,| and| or)) ){0,3}effects?\b|\bwhat (?:it|they|the [\w-]+) (?:\w+ )?do(?:es)?\b/i],
    [/\bhow much\b/i, /^the exact (?:amount|number|value)\b/i],
    [/\b(?:how|where) (?:do|can|to|could)\b.*\b(?:get|obtain|unlock|buy|find)\b/i, /\bhow to (?:get|obtain|unlock) (?:it|them|him|her)\b/i],
];

/** "Yes. …" and "Usually, no. …": whatever else is missing, that is an answer. "No item trading is documented" is not. */
const ANSWERED = /^(?:yes|no|nope|usually|probably|mostly|not really|absolutely|correct)\s*(?:[,.:;!—–-]|$)/i;
const WANTS_A_NUMBER = /\b(?:how (?:many|much|long|often)|when|what (?:time|date|day))\b/i;
/** A number that can be the answer, not the one in a name. */
const hasNumber = (s) => /\d/.test(s.replace(/\b(?:Lv\.?|Level|Version|Season|Chapter|Tier)\s*[\d.]+/gi, ''));

/** The first two sentences. One ends with a full stop, a semicolon or before a list. "Lv. 3" and "1.2.0" are no end. */
function firstSentences(answer) {
    const [first = '', second = ''] = answer.replace(/\b(Lv|vs|No|St|approx)\.(?=\s*\d)/gi, '$1').split(/(?<=[.!?;]["”*)]*)\s+|:(?=\s+(?:[-•*]|1\.)\s?)/);
    return [first, second];
}

function saysItDoesNotKnow(question, answer) {
    const read = oneLine(answer).slice(0, LIMITS.read);
    if (!read || ANSWERED.test(read.replace(/^\*+/, ''))) return false;
    if (GIVES_UP.some((re) => re.test(read))) return true;
    const [first, second] = firstSentences(read);
    const gapIn = (sentence) => Math.min(...GAPS.map((re) => sentence.search(re)).filter((at) => at !== -1));      // Infinity: none
    // "It costs 160 cores, but the scraps aren't documented": the number was asked for, and it is there.
    const hasIt = (sentence) => WANTS_A_NUMBER.test(question) && hasNumber(sentence);
    if (gapIn(first) !== Infinity) return !hasIt(first.slice(0, gapIn(first)));
    return gapIn(second) !== Infinity && !hasIt(first) && ASKED.some(([asks, names]) => asks.test(question) && names.test(second));
}

// ── Is it a question somebody could answer? ─────────────────────────────────

const STARTS = /^(?:(?:so|and|but|ok|okay|hey|hi|hello|yo|please|pls|arch ai|elder|bot)[,.!]* )*(?:what|whats|what['’]s|which|how|hows|how['’]s|when|where|who|why|is|are|was|can|could|does|do|did|should|will|would|has|any(?:one|body)?|best|tell me|explain)\b/i;
/** Words that say nothing about the subject. What is left when they are gone makes two questions the same one. */
const FILLER = new Set(('a an the do does did i im we you u it its is are was were be been am can could would will should to of for in on at as my me our your please pls plz tell know '
    + 'anyone anybody somebody someone there this that these those and or but so with have has had if hey hi hello yo ok okay arch ai elder bot game archero xy just really exactly right now current currently').split(' '));
const ASKS = new Set('what whats which how hows when where who why'.split(' '));
/** About our own guilds or somebody's own account. The bot answers the first from other places, and nobody else can answer the second. */
const NOT_THE_GAME = [
    /\b(?:xyian|project ?xy|pxy)\b/i,
    /\bguilds?\b[^?]*\b(?:full|spots?|waitlist|recruit\w*|join|apply)\b|\b(?:full|spots?|waitlist|recruit\w*|join|apply)\b[^?]*\b(?:your|our|this|the) guilds?\b/i,
    /\bmy (?:rank|badges?|account|role|suggestions?|level|stats|build|screenshot|picture)\b/i,
    /\b(?:this|attached|above) (?:screenshot|picture|image|photo)\b/i,
    /\d{15,}/,
];

const wordsOf = (text) => text.toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
const isAbout = (w) => !FILLER.has(w) && !ASKS.has(w) && (w.length > 2 || /^\d+$/.test(w));

/** As it is kept: one line, without tags, links and the bot's own emoji, never longer than the text box. */
function cleanQuestion(typed) {
    const text = oneLine(String(typed ?? '')
        .replace(/https?:\/\/\S+/gi, ' ')
        .replace(/<(?:@[!&]?|#)\d+>|<a?:\w+:\d+>/g, ' ')
        .replace(/(^|\s)@[\w.]+/g, ' '))
        .replace(/^[\s,.:;!-]+/, '');
    return short(text, LIMITS.text);
}

/** Needs a subject, because it is read without what was said before: "and in PvP?" means nothing on a list. */
function isRealQuestion(text) {
    if (!(text.includes('?') || STARTS.test(text))) return false;
    if (NOT_THE_GAME.some((re) => re.test(text))) return false;
    if (/^(?:and|but|or)\b|^(?:what|how) about\b/i.test(text)) return false;
    return wordsOf(text).some((w) => isAbout(w) && w.length > 3);
}

/** The same for two ways to ask one thing: "How do I get the Royal Soiree skin?" and "how to get royal soiree skins". */
const keyOf = (text) => [...new Set(wordsOf(text).filter((w) => !FILLER.has(w)).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)))].sort().join(' ');

// ── The list ────────────────────────────────────────────────────────────────
// { last, week, questions: [{ id, text, count, at, last, done? }] }. `done` is 'answered' or 'dropped': such a question is off the
// list, but stays until its 30 days are over, so that the same one does not come back the next morning.

const emptyState = () => ({ last: 0, week: null, questions: [] });
const isUsable = (state) => Boolean(state) && Array.isArray(state.questions);

const find = (state, id) => state.questions.find((q) => q.id === id);
/** Asked most first, and of those the newest. */
const open = (state) => state.questions.filter((q) => !q.done).sort((a, b) => b.count - a.count || b.last - a.last);

/** Without what is too old, or too much. */
function cleanUp(state, now) {
    const kept = state.questions.filter((q) => now - q.last < LIMITS.ageMs);
    if (kept.length > LIMITS.questions) {
        const first = [...kept].sort((a, b) => Boolean(b.done) - Boolean(a.done) || a.count - b.count || a.last - b.last).slice(0, kept.length - LIMITS.questions);
        return { ...state, questions: kept.filter((q) => !first.includes(q)) };
    }
    return kept.length === state.questions.length ? state : { ...state, questions: kept };
}

/** One that could not be answered. The very same state when it is no question for the list. */
function add(state, typed, now) {
    const text = cleanQuestion(typed);
    if (!isRealQuestion(text)) return state;
    const key = keyOf(text), known = state.questions.find((q) => keyOf(q.text) === key);
    if (known) return cleanUp({ ...state, questions: state.questions.map((q) => (q === known ? { ...q, count: q.count + 1, last: now } : q)) }, now);
    const id = state.last + 1;
    return cleanUp({ ...state, last: id, questions: [...state.questions, { id, text, count: 1, at: now, last: now }] }, now);
}

/** Deleted at once, for example because a member's name is in it. */
const remove = (state, id) => ({ ...state, questions: state.questions.filter((q) => q.id !== id) });
const setDone = (state, id, done) => ({ ...state, questions: state.questions.map((q) => (q.id === id ? { ...q, done } : q)) });

// ── Once a week ─────────────────────────────────────────────────────────────

/** The Monday whose 9 AM Pacific was last, as a day. The post belongs to it, also when the bot was away that morning. */
function weekOf(now) {
    const day = Date.parse(`${dayKey(now - POST_HOUR * HOUR_MS)}T12:00:00Z`);
    return new Date(day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10);
}
/** The week that has not had its post, or null. At the very first start there is none to make up for. */
const dueWeek = (state, now) => (state.week && state.week !== weekOf(now) ? weekOf(now) : null);

// ── Texts ───────────────────────────────────────────────────────────────────
// Ids: `sa:q<question>:know:<post>` and `sa:q<question>:drop:<post>`. The post is in there so that one whose answer got lost is found again.

const TYPE = { row: 1, button: 2, textInput: 4, text: 10, separator: 14, container: 17, label: 18 };
const IS_V2 = 1 << 15;
const text = (content) => ({ type: TYPE.text, content });

const DONE = { answered: '✅ Somebody has answered this one.', dropped: '🗑️ Not needed.' };

/** Nothing on it is left: every question is too old, or was deleted. */
const isEmpty = (state, post) => !post.ids.some((id) => find(state, id));
/** What a post shows. When this changes, the post is written again. */
const signOf = (state, post) => [...post.ids, ...(post.more || [])].map((id) => { const q = find(state, id); return q ? q.done || q.count : 'x'; }).join(' ');

function render(state, post) {
    const line = (q) => `**#${q.id}** ${shown(q.text)}`;
    const rows = post.ids.flatMap((id) => {
        const q = find(state, id);
        if (!q) return [text(`**#${id}** This one is off the list.`)];
        if (q.done) return [text(`${line(q)}\n${DONE[q.done]}`)];
        return [
            text(`${line(q)}\n-# Asked ${q.count === 1 ? 'once' : `${q.count} times`}, last <t:${Math.floor(q.last / 1000)}:R>`),
            { type: TYPE.row, components: [
                { type: TYPE.button, style: 1, label: 'I know this', custom_id: `sa:q${id}:know:${post.key}` },
                { type: TYPE.button, style: 2, label: 'Not needed', custom_id: `sa:q${id}:drop:${post.key}` },
            ] },
        ];
    });
    const more = (post.more || []).map((id) => find(state, id)).filter((q) => q && !q.done);
    return {
        flags: IS_V2,
        components: [{
            type: TYPE.container, accent_color: COLOR,
            components: [
                text('### ❓ Arch AI could not answer this\nDo you know one? Press **I know this** and write it down. It goes on the list of suggestions, with your name.'),
                { type: TYPE.separator },
                ...rows,
                ...(more.length ? [{ type: TYPE.separator }, text(`**Asked too:**\n${more.map((q) => `**#${q.id}** ${shown(q.text, 110)}`).join('\n')}`)] : []),
                { type: TYPE.separator },
                text(post.weekly ? '-# `!questions` shows the list at any time.' : '-# Every question goes off the list 30 days after it was asked last.'),
            ],
        }],
        allowedMentions: NO_PINGS,
    };
}

/** The questions a message has buttons for, and the key of the post in them. As Discord's API returns it, or discord.js has it. */
function buttonsOn(message) {
    const all = [...JSON.stringify(message.components || []).matchAll(/"sa:q(\d+):know:([\w-]+)"/g)];
    return { ids: all.map(([, id]) => Number(id)), key: all.length ? all[0][2] : null };
}

const words = {
    empty: () => '📭 No open questions right now.',
    /** Without its words: they are what had to go. */
    removed: (id) => `🗑️ Question #${id} is deleted.`,
    notThere: (id) => `❌ There is no question #${id}. \`!questions\` shows the list.`,
    notSaved: () => '❌ Could not save that. Please try again in a minute.',
    gone: () => 'This question is off the list by now.',
    alreadyDone: (q) => (q.done === 'answered' ? 'Somebody has answered this one already. Thank you for looking!' : 'Another official said that this one is not needed.'),
};

module.exports = {
    LIMITS, emptyState, isUsable, saysItDoesNotKnow, cleanQuestion, isRealQuestion, keyOf,
    find, open, add, setDone, remove, cleanUp, weekOf, dueWeek, render, signOf, isEmpty, buttonsOn, text: words,
};
