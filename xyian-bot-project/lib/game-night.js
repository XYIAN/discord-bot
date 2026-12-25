'use strict';

// ── Game night: rules and texts ─────────────────────────────────────────────
// One poll in #community-votes: which evening suits you for a game night? How it is
// posted and read is in lib/game-night-desk.js.
//
// A SECRET OF THE OWNER. bot.js looks at the command before its list of commands, so for
// everybody else it is a word the bot does not know: the same answer, or the same silence.
// So the command is named in no line for #debug-logs, and not in CHANGELOG.md, which the
// bot posts in #changelog.

const { pacificTime } = require('./hero-vote');
const { dayKey, HOUR_MS } = require('./schedule');

const DAY_MS = 24 * HOUR_MS;

const CONFIG = {
    /** Pacific time. Before 9 PM, or it is the next day in the East and the answers would need two dates. */
    hour: 18,
    /** Friday, Saturday, Sunday. One evening each. */
    weekdays: [5, 6, 0],
    /** Longer than the poll is open and a day of trying to post it, so that it ends before the first evening. */
    minDays: 4,
    /** Month and day, Pacific. The same weekday a week later is offered instead. */
    never: ['12-24', '12-25', '12-31', '01-01'],
    openHours: 3 * 24,
    previewHours: 1,
};

const COMMAND = 'executeorder66';
const NUMBERS = ['1️⃣', '2️⃣', '3️⃣'];
const NO_PINGS = { parse: [] };
/** In every line about a result, so that the bot finds it again. */
const OVER = 'The game night poll is over.';

/** The next evening of each weekday that is far enough away, the earliest first, as timestamps. */
function evenings(now, cfg = CONFIG) {
    const found = new Map();
    for (let noon = Date.parse(`${dayKey(now)}T12:00:00Z`); found.size < cfg.weekdays.length; noon += DAY_MS) {
        const date = new Date(noon), day = date.toISOString().slice(0, 10), weekday = date.getUTCDay();
        if (!cfg.weekdays.includes(weekday) || found.has(weekday) || cfg.never.includes(day.slice(5))) continue;
        const at = pacificTime(day, cfg.hour);
        if (at - now >= cfg.minDays * DAY_MS) found.set(weekday, at);
    }
    return [...found.values()];
}

const stamp = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;
/** Node writes a narrow space before PM, which some phones show as a box. */
const show = (at, timeZone, options) => new Date(at).toLocaleString('en-US', { timeZone, ...options }).replace(/\s/g, ' ');
const hourIn = (at, timeZone) => show(at, timeZone, { hour: 'numeric' });
/** "Friday, Jan 8, 6 PM Pacific / 9 PM Eastern" */
const label = (at) => `${show(at, 'America/Los_Angeles', { weekday: 'long', month: 'short', day: 'numeric' })}, ${hourIn(at, 'America/Los_Angeles')} Pacific / ${hourIn(at, 'America/New_York')} Eastern`;
const some = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
const length = (hours) => (hours % 24 ? some(hours, 'hour') : some(hours / 24, 'day'));
const votes = (n) => some(n, 'vote');

/** The post, from what is saved about it. The same words every time: a post whose answer got lost is found by its question. `bell`: what it gets because of the pings, see lib/ping-roles.js. */
function post({ evenings: list, hours, preview }, bell) {
    return {
        content: [
            ...(preview ? ['🧪 **Preview, only a test.** This poll plans nothing.', ''] : []),
            '🎲 **Order no. 66: one game night, for everybody!**',
            '',
            'We want to play something together, just for fun. Discord has free games that open right in a voice channel, such as **Putt Party** (mini golf, up to 8 players) and **Sketch Heads** (one draws, the others guess).',
            '',
            'There is nothing to download, and you don\'t need a microphone.',
            '',
            '**Which evening suits you?** This is when they start where you live:',
            ...list.map((at, i) => `${NUMBERS[i]} ${stamp(at, 'F')}`),
            '',
            `Pick every evening that works for you. The poll is open for ${length(hours)}.`,
            ...(bell && bell.pollLine ? [bell.pollLine] : []),
        ].join('\n'),
        poll: {
            question: { text: `${preview ? 'Preview: which' : 'Which'} evening suits you for a game night?` },
            answers: [...list.map((at, i) => ({ text: label(at), emoji: NUMBERS[i] })), { text: 'None of these', emoji: '❌' }],
            duration: hours,
            allowMultiselect: true,
        },
        allowedMentions: bell ? bell.allowedMentions : NO_PINGS,
    };
}

/** Discord's results to one number per answer, "None of these" last. An answer without votes is missing from them. */
const countVotes = (round, results) => [...round.evenings, null].map((_, i) => (results.answer_counts.find((a) => a.id === i + 1) || { count: 0 }).count);

const inBold = (at) => `**${label(at)}** (${stamp(at, 'F')} for you)`;

/** The line to the officials. `counts` null: Discord did not give them. */
function result(round, counts, url) {
    const none = counts ? counts.at(-1) : 0, best = counts ? Math.max(...counts.slice(0, -1)) : 0;
    const first = round.evenings.filter((_, i) => best && counts[i] === best).map(inBold);
    const refused = none ? ` “None of these” got ${votes(none)}.` : '';
    const say = !counts ? 'I could not read the votes, so please look at it.'
        : !best ? (none ? `No evening got a vote.${refused}` : 'Nobody voted.')
            : first.length > 1 ? `It is a tie with ${votes(best)} each: ${first.slice(0, -1).join(', ')} and ${first.at(-1)}.${refused} Who picks one and plans it?`
                : `${first[0]} won with ${votes(best)}.${refused} Who plans it?`;
    return `${round.preview ? '🧪 **Preview.** After the real poll, the officials get this line: ' : ''}🎲 **${OVER}** ${say} ${url}`;
}

const text = {
    posted: (url) => `✅ The poll is up: ${url}\nWhen it ends, the officials get one line with the evening that won.`,
    previewed: () => `👆 This is the preview, with a poll of ${length(CONFIG.previewHours)}. When it ends, you see here what the officials would get. \`!${COMMAND} cancel preview\` removes it.`,
    isOpen: (url, closesAt, word) => `🎲 There is a poll already, open until ${stamp(closesAt, 'F')}: ${url}\n\`!${COMMAND} cancel ${word}\` removes it.`,
    isCounted: (url, word) => `🎲 The last poll is over, and its result is on the way: ${url}\nThis can take an hour, sometimes longer. If you don't need the result, \`!${COMMAND} cancel ${word}\` removes the poll without one.`,
    isTrying: () => `⏳ The poll is not out yet, and I keep trying. \`!${COMMAND} cancel real\` stops it.`,
    isLeaving: (reason) => `⏳ The poll is called off and gets no result.\nI could not remove it yet: ${reason}. I keep trying, and when it is gone you can post a new one.`,
    waiting: (reason, word) => `⏳ That did not go through yet: ${reason}\nI keep trying for a day, and it will not be there twice. \`!${COMMAND} cancel ${word}\` stops it.`,
    refused: (reason) => `❌ Nothing was posted: ${reason}`,
    failed: (reason) => `❌ That did not work: ${reason}`,
    isOff: () => `⏸️ This is off. \`!${COMMAND} on\` switches it on, and \`!${COMMAND} preview\` shows the poll right here.`,
    on: (channelId, there) => (there ? `✅ It is **on**.\n${there}` : `✅ It is **on**, and nothing is posted yet. \`!${COMMAND}\` posts the poll in <#${channelId}>.`),
    off: (there) => `⏸️ It is **off**.${there ? `\n${there}` : ''}`,
    stays: () => `The poll you posted stays, and the officials still get its result. \`!${COMMAND} cancel real\` removes it.`,
    askReal: () => `Nothing was removed. \`!${COMMAND} cancel real\` removes the open poll and its votes, without a result. This cannot be undone.`,
    nothingOpen: (preview) => `There is no open poll.${preview ? ` \`!${COMMAND} cancel preview\` removes the preview.` : ''}`,
    noPreview: () => 'There is no open preview.',
    removed: () => '🗑️ The poll is removed, without a result.',
    usage: (on) => [
        `🎲 **Game night poll**, it is **${on ? 'on' : 'off'}**.`,
        `\`!${COMMAND}\` posts it, or gives you the link to the open one`,
        `\`!${COMMAND} preview\` posts a test right here`,
        `\`!${COMMAND} cancel real\` / \`cancel preview\` removes one`,
        `\`!${COMMAND} on\` / \`off\` is the switch`,
    ].join('\n'),
    /** One line for the owner's part of `!help`. Everybody sees that part, so bot.js says when the line is in it. */
    help: () => `\`!${COMMAND}\` — Game night poll, a secret (also \`preview\`, \`cancel real\`, \`on\` / \`off\`)`,
};

module.exports = { CONFIG, COMMAND, OVER, NO_PINGS, DAY_MS, evenings, label, post, countVotes, result, text };
