'use strict';

// ── Ratings of answers ───────────────────────────────────────────────────────
// 👍 and 👎 under an answer in #arch-ai: which question, how the answer began,
// which of the two. Who pressed it is not kept: nothing ever used the name, and
// legal/xy-elder-privacy.md tells members that it is not saved. Until v3.49.1 it was.

const KEEP = 500;
const ANSWER_LENGTH = 200;

/** The same list without a name in any entry. Hands back the very same list when there was none. */
function withoutNames(log) {
    if (!Array.isArray(log)) return [];
    if (!log.some((entry) => entry && typeof entry === 'object' && 'username' in entry)) return log;
    return log.map((entry) => {
        if (!entry || typeof entry !== 'object') return entry;
        const { username, ...rest } = entry;
        return rest;
    });
}

/** The list with one more rating at the end, the newest 500. */
function addRating(log, { question, answer, emoji, now = new Date() }) {
    const entry = { question, answer: String(answer).substring(0, ANSWER_LENGTH), emoji, timestamp: now.toISOString() };
    return [...withoutNames(log), entry].slice(-KEEP);
}

module.exports = { addRating, withoutNames };
