'use strict';

// The whole daily reset post. Run:
//   node xyian-bot-project/test/daily-reset.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EmbedBuilder } = require('discord.js');
const dailyReset = require('../lib/daily-reset');
const { dayKey } = require('../lib/schedule');
const { SHARED } = require('../lib/guild-requirements');
const { createHeroVote } = require('../lib/hero-vote');
const { createPictureVote } = require('../lib/picture-vote-desk');
const knowledge = require('../data/knowledge.json');
const { buildDailyReset, TITLE } = dailyReset;

let passed = 0;
async function test(name, fn) {
    try { await fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

const at = (iso) => Date.parse(iso);
const build = (iso, over) => buildDailyReset({ now: at(iso), knowledge, archAiChannelId: '1424322391160393790', ...over });
const all = (p) => [p.title, p.description, ...p.fields.flatMap((f) => [f.name, f.value])].join('\n');

/**
 * One running copy of the bot: the real sendGeneralResetMessage() from bot.js on
 * a fake clock. `state` is schedule-state.json, so a second copy given the same
 * object is a restart. Returns the days the posts named, in order.
 */
function boot(state, posts = [], voteState = {}, pictureState = null) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8');
    const from = src.indexOf('let resetLock');
    assert.ok(from > -1, 'bot.js no longer has the reset lock');
    let clock = 0, timers = [];
    const deps = {
        dailyReset, EmbedBuilder, knowledge, scheduleState: state,
        heroVote: createHeroVote({ state: voteState, now: () => clock }),
        pictureVote: createPictureVote({ state: pictureState, now: () => clock }),
        schedule: require('../lib/schedule'),
        CONFIG: { channels: { archAi: '1', general: '2' }, features: {} },
        Date: { now: () => clock },
        setTimeout: (fn, ms) => timers.push({ fn, due: clock + ms }),
        sendToGeneral: async ({ embeds }) => { posts.push(embeds[0].toJSON().description.match(/\*\*\w+, (.*?)\*\*/)[1]); return { id: '1' }; },
        sendToAdmin: async ({ content }) => { throw new Error(content); },
        saveScheduleState: () => {}, console: { log() {}, error() {} },
    };
    const code = src.slice(from, src.indexOf('\n}\n', from) + 3);
    const send = new Function(...Object.keys(deps), `${code}\nreturn sendGeneralResetMessage;`)(...Object.values(deps));
    return {
        posts,
        async at(time, options) {
            clock = typeof time === 'number' ? time : Date.parse(time);
            const due = timers.filter((x) => x.due <= clock);
            timers = timers.filter((x) => x.due > clock);
            for (const x of due) x.fn();
            await send(options);
        },
    };
}
const RESET = { force: true }; // what the !reset command passes

(async () => {
console.log('daily-reset');

await test('a year of posts: Discord accepts each one, and each one stays short', () => {
    for (let t = at('2026-12-23T00:00:00Z'), i = 0; i < 365; i++, t += 86_400_000) {
        const p = buildDailyReset({ now: t, knowledge, archAiChannelId: '1' });
        const day = new Date(t).toISOString();
        assert.doesNotThrow(() => new EmbedBuilder().setTitle(p.title).setDescription(p.description).addFields(p.fields).toJSON(), day);
        assert.ok(all(p).length < 1400, `${day}: ${all(p).length} characters`);
        assert.doesNotMatch(all(p), /undefined|null|NaN|\*\*\*\*/, day);
        for (const [, bold] of all(p).matchAll(/\*\*(.+?)\*\*/g)) assert.strictEqual(bold, bold.trim(), day);
    }
});

await test('it names the UTC day and the reset time in Pacific, winter and summer', () => {
    assert.match(build('2026-12-26T00:00:00Z').description, /\*\*Saturday, 26 December\*\* \(UTC/);
    assert.match(build('2026-12-26T00:00:00Z').description, /4:00 PM PST/);
    assert.match(build('2027-07-01T00:00:00Z').description, /5:00 PM PDT/);
});

await test('on the day the clocks change and the day before, a timer that fires early names the same reset time', () => {
    for (const [reset, time] of [
        ['2027-03-13T00:00:00Z', '4:00 PM PST'], ['2027-03-14T00:00:00Z', '5:00 PM PDT'],
        ['2027-11-06T00:00:00Z', '5:00 PM PDT'], ['2027-11-07T00:00:00Z', '4:00 PM PST'],
    ]) {
        for (const early of [59_000, 3000, 1, 0, -3000]) {
            const post = buildDailyReset({ now: at(reset) - early, knowledge });
            assert.ok(post.description.includes(`next reset at **${time}**`), `${reset}, ${early} ms early: ${post.description.split('\n')[1]}`);
            assert.ok(post.description.includes(`(<t:${(at(reset) + 86_400_000) / 1000}:t> on your clock)`), `the same moment as a Discord time stamp, ${reset}`);
        }
    }
});

await test('with no events and no question it is still a complete post', () => {
    const p = build('2027-01-21T00:00:00Z', { events: [], knowledge: {} });
    assert.doesNotMatch(all(p), /Events|question/);
    assert.match(p.description, /finish today's tasks\.$/);
    assert.strictEqual(p.fields.length, 1);
});

await test('it links to the gem guide until the anniversary ends, and stays quiet about it afterwards', () => {
    for (const day of ['2026-12-25T00:00:00Z', '2027-01-08T00:00:00Z']) assert.match(build(day).description, /💎 \*\*Gems saved up\?\*\* .+: \[read the post\]\(https:\/\/discord\.com\/channels\/1419944148701679686\/1487582830702759936\/1585740775310889043\)/, day);
    for (const day of ['2027-01-09T00:00:00Z', '2027-06-01T00:00:00Z']) assert.doesNotMatch(all(build(day)), /💎|Gems/, day);
});

await test('the same moment always gives the same post', () => {
    assert.deepStrictEqual(build('2026-12-28T00:00:00Z'), build('2026-12-28T00:00:00Z'));
});

await test('the guild line asks for the confirmed dailies only, with the numbers from lib/guild-requirements.js', () => {
    const [guild] = build('2027-01-21T00:00:00Z').fields;
    assert.strictEqual(guild.value, `Monster Invasion ${SHARED.monsterInvasion}x · Donations ${SHARED.donations}x (the first is free)`);
});

await test('bot.js posts this text, still rotating under the same key, and keeps no copy', () => {
    const bot = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8');
    assert.match(bot, /dailyReset\.buildDailyReset\(\{ now, knowledge,/);
    assert.match(bot, /sendToGeneral\(\{ embeds: \[embed\] \}, 'daily-reset'\)/);
    assert.doesNotMatch(bot, /findKnowledgeGaps|dailyQuestionTemplates|Motivational Message|New challenges to conquer/);
});

await test('THE SKIP: a morning !reset does not swallow the post that afternoon', async () => {
    const winter = boot({ lastResetDayKey: null });
    await winter.at('2026-12-24T16:00:00-08:00');
    await winter.at('2026-12-25T10:00:00-08:00', RESET);
    await winter.at('2026-12-25T16:00:00-08:00');
    assert.deepStrictEqual(winter.posts, ['25 December', '25 December', '26 December']);

    const summer = boot({ lastResetDayKey: null });
    await summer.at('2027-07-04T09:00:00-07:00', RESET);
    await summer.at('2027-07-04T17:00:00-07:00');
    assert.deepStrictEqual(summer.posts, ['4 July', '5 July']);
});

await test('nor does a !reset three minutes before it', async () => {
    const bot = boot({ lastResetDayKey: null });
    await bot.at('2026-12-25T15:57:00-08:00', RESET);
    await bot.at('2026-12-25T16:00:00-08:00');
    assert.deepStrictEqual(bot.posts, ['25 December', '26 December']);
});

await test('one game day still gets one automatic post, also across a restart', async () => {
    const state = { lastResetDayKey: null };
    const bot = boot(state);
    await bot.at('2026-12-25T23:59:59.900Z'); // a long timer can fire a moment early, and is then set again
    await bot.at('2026-12-26T00:00:00.000Z');
    await bot.at('2026-12-26T00:06:00.000Z'); // the lock is gone, the stored day is not
    const restarted = boot(state, bot.posts);
    await restarted.at('2026-12-26T00:01:00.000Z');
    assert.deepStrictEqual(bot.posts, ['26 December']);
});

await test('the day of the deploy: a value stored by v3.41.1 neither skips nor doubles a post', async () => {
    // The old bot stored the Pacific day of its last post, by timer or by !reset.
    // Every hour of a winter day, a summer day and both clock changes.
    for (const start of ['2026-12-23T00:00:00Z', '2027-07-01T00:00:00Z', '2027-03-14T00:00:00Z', '2027-11-07T00:00:00Z']) {
        for (let hour = 0; hour < 24; hour++) {
            const lastOldPost = at(start) + hour * 3_600_000;
            const nextReset = at(start) + 86_400_000;
            const state = { lastResetDayKey: dayKey(lastOldPost) };
            const bot = boot(state);
            await bot.at(nextReset);
            const restarted = boot(state, bot.posts);
            await restarted.at(nextReset + 60_000);
            const d = new Date(nextReset);
            const named = `${d.getUTCDate()} ${d.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })}`;
            assert.deepStrictEqual(bot.posts, [named], `old post ${new Date(lastOldPost).toISOString()}, stored ${dayKey(lastOldPost)}`);
        }
    }
});

const VOTE = { closesAt: at('2027-01-08T18:00:00Z'), channelId: '1585131714437451866', polls: ['PvP', 'PvE'] };
const line = (iso, vote) => build(iso, { vote }).description.split('\n').find((l) => l.includes('Hero vote')) || null;

await test('an open hero vote gets one line, with the channel and the closing date', () => {
    assert.strictEqual(line('2027-01-02T00:00:00Z', VOTE), '🗳️ **Hero vote:** open until <t:1799431200:D>. Vote for the best PvP and PvE hero in <#1585131714437451866>.');
    assert.strictEqual(line('2027-01-02T00:00:00Z', null), null);
    assert.strictEqual(line('2027-01-02T00:00:00Z', undefined), null);
});

await test('no line in the last post before the vote closes, because that post is still up afterwards', () => {
    assert.ok(line('2027-01-07T00:00:00Z', VOTE));
    assert.ok(line('2027-01-07T23:58:00Z', VOTE), '!reset by hand, two minutes before the last post');
    assert.strictEqual(line('2027-01-07T23:59:59.900Z', VOTE), null, 'a timer that fires a moment early is already the last post');
    assert.strictEqual(line('2027-01-08T00:00:00Z', VOTE), null);
    assert.strictEqual(line('2027-01-08T19:00:00Z', VOTE), null, 'closed');
    const atReset = { ...VOTE, closesAt: at('2027-01-08T00:00:00Z') };
    assert.ok(line('2027-01-07T00:00:00Z', atReset), 'closes exactly when the next post replaces this one');
    assert.strictEqual(line('2027-01-07T00:00:00Z', { ...atReset, closesAt: atReset.closesAt - 1 }), null);
});

await test('a missing or broken vote state never stops the reset', async () => {
    const good = { messageId: '1', closesAt: VOTE.closesAt };
    for (const voteState of [null, [], 'x', 7, { open: 'x' }, { open: {} }, { open: { polls: null } }, { open: { polls: { pvp: null } } }, { open: { polls: { pvp: { messageId: '1', closesAt: 'soon' } } } }, { past: 7, open: { polls: { pvp: good, pve: 3 } } }]) {
        const bot = boot({ lastResetDayKey: null }, [], voteState);
        const error = console.error; console.error = () => {};
        try { await bot.at('2027-01-02T00:00:00Z'); } finally { console.error = error; }
        assert.deepStrictEqual(bot.posts, ['2 January'], JSON.stringify(voteState));
    }
});

await test('the title is the one the health check looks for', () => {
    const skill = fs.readFileSync(path.join(__dirname, '..', '..', '.claude', 'skills', 'elder-health', 'SKILL.md'), 'utf8');
    assert.ok(skill.includes("grep -B1 'Daily Reset Reminder'") && TITLE.includes('Daily Reset Reminder'));
});

console.log(`${passed} passed`);
})();
