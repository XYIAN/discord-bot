'use strict';

// ── My 2026: the rules and the words ────────────────────────────────────────
// A button under the New Year post. Whoever taps it gets their own card of the year, and only they see it. A private message with it
// goes only to somebody who taps "Send me a copy". The Discord half is in lib/my-year-desk.js, the counting in lib/year-card.js, and
// the drawing in lib/year-card-draw.js.

const YEAR = 2026;
/** The year begins at midnight Pacific. */
const SINCE = Date.parse('2026-01-01T08:00:00Z');
/** When the numbers for the picture in the New Year post were counted, 8:10 PM Pacific on 31 December. The same moment here, so that both say the same. */
const UNTIL = Date.parse('2027-01-01T04:10:00Z');
/** The numbers are deleted after 31 January 2027, Pacific time, and the button says so. */
const END = Date.parse('2027-02-01T08:00:00Z');

const AGAIN_MS = 10 * 60 * 1000;              // a count that failed is tried again after this long
const LOOK_MS = 6 * 60 * 60 * 1000;           // how often the bot looks whether END is over
const REST_MS = 15 * 1000;                    // between two taps of one member
const COPY_MS = 10 * 60 * 1000;               // between two copies
const DRAW_MS = 60 * 1000;                    // for one card, with everybody who waits before it

const FILE = `my-${YEAR}.webp`;
const LABEL = `My ${YEAR}`, COPY_LABEL = 'Send me a copy';

const text = {
    none: () => `I have no ${YEAR} activity saved for you, so there is no card to show. Good to have you here! Your ${YEAR + 1} starts now. 🎆`,
    counting: () => `I am still counting everybody's ${YEAR}. Please tap again in a few minutes. Thank you!`,
    slower: () => 'Your card is above, or on its way. Please wait a few seconds before you tap again.',
    over: () => `The ${YEAR} cards are closed, and the bot has deleted the numbers behind them. Thank you for a great year!`,
    copySent: () => '📬 Sent! Look at your private messages.',
    copyThere: () => '📬 I sent you a copy a moment ago. Look at your private messages.',
    copyClosed: () => 'Discord did not let me write to you, because you do not take private messages from this server. Your card is still above: you can save the picture from there.',
    copyUnsure: () => 'Discord did not answer, so I do not know if your copy arrived. Look at your private messages before you ask again.',
};

const button = (what, label, emoji, style) => ({ type: 1, components: [{ type: 2, style, label, emoji: { name: emoji }, custom_id: `yr:${what}:${YEAR}` }] });
/** Under the New Year post. scripts/add-year-button.js puts it there. */
const postRow = () => button('card', LABEL, '🎆', 1);
/** Under the private answer. */
const copyRow = () => button('copy', COPY_LABEL, '📬', 2);

module.exports = { YEAR, SINCE, UNTIL, END, AGAIN_MS, LOOK_MS, REST_MS, COPY_MS, DRAW_MS, FILE, text, postRow, copyRow };
