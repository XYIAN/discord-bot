'use strict';

// ── The awards of the year: the rules and the words ─────────────────────────
// Six awards, places 1 to 3. They are places and not thresholds, so they are not in the catalog of badges. What counts and why:
// docs/ACHIEVEMENTS.md, "Year awards". The command and the post are in lib/year-awards-desk.js.

const A = require('./achievements');
const Y = require('./year-card');
const { escapeMarkdown } = require('./guild-verify');

const YEAR = 2026;
/** From midnight to midnight, Pacific. The cards of the New Year night stop four hours earlier, when they were drawn. */
const SINCE = Date.parse('2026-01-01T08:00:00Z'), UNTIL = Date.parse('2027-01-01T08:00:00Z');

/** `of(n)`: the number of a member. `stat`: a count that some channels keep quiet about. */
const AWARDS = [
    { id: 'top-chatter', name: `Top Chatter ${YEAR}`, what: 'most messages', least: 100, of: (n) => n.chat },
    { id: 'badge-collector', name: `Badge Collector ${YEAR}`, what: 'most badges earned', least: 10, of: (n) => n.badges },
    { id: 'most-curious', name: `Most Curious ${YEAR}`, what: 'most questions to Arch AI', least: 5, of: (n) => n.ai },
    { id: 'guild-expert', name: `${YEAR} Guild Expert`, what: 'most active days in the guild channels', least: 30, of: (n) => n.guildDays },
    { id: 'cross-server-god', name: `Cross Server God ${YEAR}`, what: 'most active days in #cross-server', least: 30, of: (n) => n.crossDays },
    { id: 'helping-hand', name: `Helping Hand ${YEAR}`, what: 'most thank-yous from others', least: 5, of: (n) => n.thanked, stat: 'thanked' },
];
const MEDALS = ['🥇', '🥈', '🥉'];
const TITLE = `🏆 **Our ${YEAR} awards**`;

/** From the events of all time: { [award]: { [member]: number } }, without zeros. */
function numbersOf(events, tracks) {
    const before = events.filter((e) => e.ts < UNTIL), iso = new Date(UNTIL - 1).toISOString();
    const year = A.rebuild(null, tracks, before.filter((e) => e.ts >= SINCE), iso), all = Y.numbersOf(year, A.rebuild(null, tracks, before, iso), YEAR);
    const count = (track, id, stat) => year.tracks[track]?.users[id]?.[stat] || 0;
    for (const [id, n] of Object.entries(all)) Object.assign(n, { guildDays: count('guild-hall', id, 'days'), crossDays: count('cross-server', id, 'days'), thanked: count('community', id, 'thanked') });
    return Object.fromEntries(AWARDS.map((a) => [a.id, Object.fromEntries(Object.entries(all).map(([id, n]) => [id, a.of(n)]).filter(([, n]) => n > 0))]));
}

/** Places 1 to 3. The same number shares a place, and the next one is left out: 14, 10, 10, 8 gives 1, 2, 2. */
function winnersOf(numbers, least, isOut) {
    const rows = Object.entries(numbers).filter(([id, n]) => n >= least && !isOut(id)).sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1));
    return rows.map(([id, number]) => ({ place: rows.filter(([, n]) => n > number).length + 1, id, number })).filter((w) => w.place <= MEDALS.length);
}

/** A name as plain text: no formatting, no tag, no link. */
const plain = (name) => escapeMarkdown(name).replace(/@/g, '@\u200b').replace(/:\/\//g, ':\u200b//');
const listOf = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** The post. `nameOf(id)`: what the member is called here. */
function postText(awards, nameOf) {
    const blocks = AWARDS.filter((a) => awards[a.id]?.length).map((a) => {
        const lines = MEDALS.map((medal, i) => {
            const there = awards[a.id].filter((w) => w.place === i + 1);
            return there.length ? `${medal} ${listOf(there.map((w) => plain(nameOf(w.id))))}, ${there[0].number.toLocaleString('en-US')}` : null;
        });
        return `**${a.name}** (${a.what})\n${lines.filter(Boolean).join('\n')}`;
    });
    return [TITLE, ...blocks, 'Congratulations, and thank you all for a great year! 🥂\n-# Winners find their awards in `/badges`.'].join('\n\n');
}

module.exports = { YEAR, AWARDS, MEDALS, TITLE, numbersOf, winnersOf, postText };
