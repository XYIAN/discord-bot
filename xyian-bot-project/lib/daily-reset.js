'use strict';

/**
 * The text of the daily reset post in #general.
 *
 * Pure: the same moment and knowledge always give the same post, so any day can
 * be previewed without sending anything:
 *
 *   node -e "const p=require('./xyian-bot-project/lib/daily-reset').buildDailyReset({
 *     now: Date.parse('2026-12-26T00:00:00Z'),
 *     knowledge: require('./xyian-bot-project/data/knowledge.json') });
 *     console.log(p.description, p.fields)"
 *
 * When it is sent is lib/schedule.js; replacing yesterday's post is
 * lib/rotating-post.js.
 *
 * The events go in the description, not in a field: a field over 1,024
 * characters makes discord.js throw, and the whole reset would not be posted.
 */

const { calendarLines, gameDay, longDayLabel } = require('./event-calendar');
const { dailyQuestion } = require('./knowledge-gaps');
const { SHARED } = require('./guild-requirements');
const { resetTimeLabel } = require('./schedule');

// elder-health finds the post by this title.
const TITLE = '🔄 Daily Reset Reminder!';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The reminder for an open vote, or null. Not in the last post before it
 * closes: that one stays up until the next reset, so it would still invite
 * members to a poll that is over. The date shows in each reader's own time zone.
 */
function voteLine(vote, day, write = heroVoteText) {
    const nextReset = (day + 1) * DAY_MS;
    if (!vote || !(vote.closesAt >= nextReset)) return null;
    return write(vote, `<t:${Math.floor(vote.closesAt / 1000)}:D>`);
}
/** The post about gems in #gem-spending, posted on 24 December 2026. Linked until the anniversary ends. */
const GEM_GUIDE = { until: Date.parse('2027-01-09T00:00:00Z'), url: 'https://discord.com/channels/1419944148701679686/1487582830702759936/1585740775310889043' };
const gemLine = (day) => (day * DAY_MS < GEM_GUIDE.until ? `💎 **Gems saved up?** Numbers and tips from experienced players for each event: [read the post](${GEM_GUIDE.url})` : null);
const heroVoteText = (vote, date) => `🗳️ **Hero vote:** open until ${date}. Vote for the best ${vote.polls.join(' and ')} hero in <#${vote.channelId}>.`;
const pictureVoteText = (vote, date) => `🖼️ **Picture vote:** “${vote.question}” is open until ${date}. Look at the pictures and vote in <#${vote.channelId}>.`;

/**
 * @param {object} args
 * @param {number|Date} args.now
 * @param {object} args.knowledge          the live knowledge base
 * @param {string} [args.archAiChannelId]  where answers to the question go
 * @param {Array}  [args.events]           defaults to the real calendar
 * @param {{closesAt: number, channelId: string, polls: string[]}|null} [args.vote]  openVote() of lib/hero-vote.js
 * @param {{closesAt: number, channelId: string, question: string}|null} [args.pictureVote]  openVote() of lib/picture-vote-desk.js
 * @returns {{title: string, description: string, fields: Array<{name: string, value: string, inline: boolean}>}}
 */
function buildDailyReset({ now, knowledge, archAiChannelId, events, vote, pictureVote }) {
    const day = gameDay(now);
    const paragraphs = [
        `A new day has started: **${longDayLabel(day)}** (UTC, the game's clock).\n` +
        `You have until the next reset at **${resetTimeLabel(day * DAY_MS)}** (<t:${(day + 1) * DAY_MS / 1000}:t> on your clock) to finish today's tasks.`,
    ];
    const lines = calendarLines(now, events);
    if (lines.length) paragraphs.push(`📅 **Events**\n${lines.join('\n')}`);
    const reminders = [voteLine(vote, day), voteLine(pictureVote, day, pictureVoteText), gemLine(day)].filter(Boolean);
    if (reminders.length) paragraphs.push(reminders.join('\n'));

    const fields = [{
        name: '⚔️ For your guild today',
        value: `Monster Invasion ${SHARED.monsterInvasion}x · Donations ${SHARED.donations}x (the first is free)`,
        inline: false,
    }];
    const question = dailyQuestion(knowledge, day, archAiChannelId);
    if (question) fields.push({ name: '🧙 Arch AI has a question...', value: question, inline: false });

    return { title: TITLE, description: paragraphs.join('\n\n'), fields };
}

module.exports = { buildDailyReset, gameDay, TITLE };
