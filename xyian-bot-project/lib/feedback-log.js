'use strict';

// ── Ratings of answers ───────────────────────────────────────────────────────
// 👍 and 👎 under an answer in #arch-ai: which question, how the answer began,
// which of the two, and who pressed it. legal/xy-elder-privacy.md tells members so.
// v3.49.1 left the name out and took the older ones off; the owner wants it kept,
// so ratings have it again since v3.49.3. The id is there because names change.
//
// The file (data/feedback.json) lives on the bot's private storage only. It is in
// .gitignore, and test/feedback-log.test.js fails if it could get into this public repo.

const KEEP = 500;
const ANSWER_LENGTH = 200;

/** The list with one more rating at the end, the newest 500. */
function addRating(log, { question, answer, emoji, user, now = new Date() }) {
    const entry = { question, answer: String(answer).substring(0, ANSWER_LENGTH), emoji, userId: user.id, username: user.username, timestamp: now.toISOString() };
    return [...(Array.isArray(log) ? log : []), entry].slice(-KEEP);
}

module.exports = { addRating };
