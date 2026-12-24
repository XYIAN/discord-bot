'use strict';

// ── Quiz: when it runs, and what a round is made of ─────────────────────────
// The only file to edit to move the day, the hour or the length of the quiz. How it runs
// is in lib/quiz.js and lib/quiz-desk.js, the questions are in lib/quiz-questions.js.
// test/quiz.test.js checks these numbers. The channel is set in one place in bot.js.

module.exports = {
    /**
     * The start of the weekly quiz, in UTC: 0 is Sunday, 5 is Friday. Friday 17:00 UTC is 9 AM Pacific in winter
     * and 6 PM in Central Europe. Open for 3 days, so it covers a whole weekend in every time zone.
     */
    day: 5,
    hour: 17,

    /** How long a round is open. A closing that would fall next to the daily reset waits until that is over. */
    openDays: 3,

    /** Nothing goes out by itself this many hours before and after the daily reset at midnight UTC: that is when the reset post comes. */
    resetHours: 1,

    /** Bot down at the start time: still start up to this many days late, then wait for the next week. */
    catchUpDays: 1,

    /** The questions of one round, in this order. */
    levels: { easy: 2, medium: 2, hard: 1 },

    /** Fewer people than this in a round and the first place does not count toward the badge for rounds won. */
    minPlayersForWin: 5,

    /** A test round ends by itself after this many hours. */
    testHours: 24,

    /** Closed rounds that are kept, with who had how many right. 52 is a year. */
    pastKept: 52,
};
