'use strict';

/**
 * What can the bot honestly ask #general to help with?
 *
 * THE BUG THIS FIXES. The scanner treated every key under
 * knowledge.characters as a hero. Most of the string entries there are helper
 * notes for the model (`_coverage`, `rarity_tiers`, `shard_exchange`...), so on
 * 22 December 2026 the daily reset asked all of #general about "** coverage**",
 * an internal field name. Thirty of its 32 possible questions named a helper
 * note or an empty category; the other two were about Demeter.
 *
 * So the rule is default-deny. A key is a hero only when the entry says so:
 *   - an object with a real rarity, or
 *   - a name-only entry that states "<Hero>'s rarity ... not documented".
 * Anything else is skipped. A wrong skip costs one day without a question; a
 * wrong ask is read by everyone.
 *
 * It also reads the gap the entry DOCUMENTS, not only whether a field exists:
 * Gilgamesh has a stat_boost field whose text says the stat was not shown.
 *
 * And it stops asking once someone has answered. !approve never edits a hero's
 * own entry, it files the answer beside it, so the gap stays in the entry until
 * a release repairs it. Asking on would tell a member whose answer was approved
 * that the bot still does not have it.
 */

const RARITIES = new Set(['rare', 'epic', 'legendary']);
const PLAIN_KEY = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
const SAYS_UNKNOWN = /\bnot (documented|shown)\b/i;
/**
 * What approveSuggestion() writes as `source`: `!suggest`, a screenshot, "Save for Arch AI" and "I know this". !addfact and patch
 * notes name heroes in passing, so they do not count. test/saved-answers.bot.test.js approves one of each.
 */
const ANSWER_SOURCES = new Set(['suggestion', 'vision', 'message', 'question']);

const MISSING = Object.freeze({
    everything: 'the rarity, the skill and the star-up stat',
    skill: 'the skill text for all four levels',
    skillNumbers: 'the current skill numbers',
    starUp: 'the star-up stat (the [All] bonus)',
});

/** "demon_king_atreus" → "Demon King Atreus". Null for a key that is not a plain name. */
function heroLabel(key) {
    if (!PLAIN_KEY.test(key)) return null;
    return key.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

/** What is missing for one entry: null when it is not a hero, [] when nothing is. */
function missingFor(label, entry) {
    if (typeof entry === 'string') {
        const nameOnly = new RegExp(`\\b${label}'s rarity\\b[^.]*\\bnot documented\\b`, 'i');
        return nameOnly.test(entry) ? [MISSING.everything] : null;
    }
    if (!entry || typeof entry !== 'object' || !RARITIES.has(entry.rarity)) return null;

    const missing = [];
    const levels = Object.values(entry.skill_levels || {});
    if (levels.length < 4) missing.push(MISSING.skill);
    else if (levels.some((text) => SAYS_UNKNOWN.test(text))) missing.push(MISSING.skillNumbers);
    if (!entry.stat_boost || SAYS_UNKNOWN.test(entry.stat_boost)) missing.push(MISSING.starUp);
    return missing;
}

/**
 * Every approved member answer, with the key it was filed under. An approver can
 * file into any category, and a key like `enkidu_2` may be the only place the
 * hero is named.
 */
function approvedAnswers(knowledge) {
    return Object.values(knowledge || {})
        .filter((category) => category && typeof category === 'object')
        .flatMap((category) => Object.entries(category))
        .filter(([, entry]) => ANSWER_SOURCES.has(entry?.source))
        .map(([key, entry]) => `${key.replace(/_/g, ' ')} ${entry.text}`);
}

/** Does the text name the hero, or a nickname from `aka`, as a whole word? */
function namesHero(text, names) {
    const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return new RegExp(`(?<![\\p{L}\\p{N}])(${escaped.join('|')})(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

/** Real heroes with a gap a member could fill from their own game, and nobody has yet. */
function findKnowledgeGaps(knowledge) {
    const gaps = [];
    const answers = approvedAnswers(knowledge);
    for (const [key, entry] of Object.entries(knowledge?.characters || {})) {
        const hero = heroLabel(key);
        const missing = hero && missingFor(hero, entry);
        if (!missing?.length) continue;
        if (answers.some((text) => namesHero(text, [hero, ...(entry.aka || [])]))) continue;
        for (const what of missing) gaps.push({ hero, missing: what });
    }
    return gaps;
}

// docs/PERSONA.md: dry, honest about the gap, short. Each one names what is
// missing, so the bot never claims to know nothing about a hero it can describe.
const TEMPLATES = [
    (g) => `Does anyone have **${g.hero}**? I am missing ${g.missing}.`,
    (g) => `I have checked my notes twice and I still do not have ${g.missing} for **${g.hero}**.`,
    (g) => `I have no memory of ${g.missing} for **${g.hero}**. A certain grey wizard would wander off. I am asking you.`,
    (g) => `Quick one for anyone who can look up **${g.hero}** in the game: I need ${g.missing}.`,
];

/**
 * Today's question, or null when there is nothing real to ask.
 *
 * Picked by day number rather than at random, so every gap is asked once before
 * one repeats (docs/PERSONA.md) and a given day always renders the same text.
 */
function dailyQuestion(knowledge, dayNumber, archAiChannelId) {
    const gaps = findKnowledgeGaps(knowledge);
    if (!gaps.length) return null;
    const round = Math.floor(dayNumber / gaps.length);
    const gap = gaps[dayNumber % gaps.length];
    const template = TEMPLATES[(dayNumber + round) % TEMPLATES.length];
    const where = archAiChannelId ? `<#${archAiChannelId}>` : '#arch-ai';
    return `${template(gap)} Tell me in ${where} with \`!suggest\`.`;
}

module.exports = { findKnowledgeGaps, dailyQuestion, heroLabel, TEMPLATES };
