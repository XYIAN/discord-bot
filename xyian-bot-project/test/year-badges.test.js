'use strict';

// The badges of 2027: one track that only counts what happened in its year (docs/ACHIEVEMENTS.md, "The badges of 2027").
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const A = require('../lib/achievements');
const { buildTracks } = require('../lib/achievement-tracks');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

const CH = { strategy: ['lab'], communityExclude: ['debug'], crossServer: 'cs', clips: 'clips', dabCorner: 'dab', archAi: 'ai', runeBuilds: 'runes', guildHalls: ['hall'], owner: 'boss' };
const TRACKS = buildTracks(CH);
const YEAR = 'year-2027';
const T = (iso) => Date.parse(iso);
const DAY = 86_400_000;
const START = T('2027-01-01T08:00:00Z'), END = T('2028-01-01T08:00:00Z');        // midnight in Los Angeles
const DURING = T('2027-06-01T12:00:00Z'), AFTER = T('2028-02-01T12:00:00Z');

const message = (ts, more) => ({ type: 'message', messageId: `m${ts}`, userId: 'ana', username: 'ana', channelId: 'general', parentId: null, ts, ...more });
const question = (ts, more) => ({ ...message(ts, { channelId: 'ai' }), type: 'aiQuestion', ...more });
const reaction = (ts, more) => ({ type: 'reaction', messageId: `p${ts}`, authorId: 'ana', authorUsername: 'ana', reactorId: 'ben', channelId: 'general', parentId: null, ts, ...more });
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const days = (n, more) => many(n, (i) => message(START + 12 * 3_600_000 + i * DAY, more));

/** Counts events one by one, as the bot does live. Returns the state and the 2027 badges that were announced. */
function live(events, tracks = TRACKS) {
    const state = A.emptyState(), got = [];
    for (const e of events) {
        const apply = { message: A.applyMessage, aiQuestion: A.applyAiQuestion, reaction: A.applyReaction }[e.type];
        got.push(...apply(state, tracks, e).unlocked.filter((u) => u.trackId === YEAR).map((u) => u.achievement.name));
    }
    return { state, got };
}
const userOf = (state, id = 'ana') => state.tracks[YEAR]?.users[id];

console.log('badges of 2027 — the set');
test('the seven badges, their bars and their lines are the ones Kyle chose', () => {
    assert.deepStrictEqual(A.resolveTrack(YEAR, TRACKS[YEAR]).map((a) => [a.emoji, a.name, a.stat, a.threshold, a.description]), [
        ['🪪', 'Certified Addict 2027', 'days', 10, '10 days here in 2027. It always starts with one quick chapter'],
        ['🪝', 'Hooked 2027', 'days', 50, '50 days here in 2027. Just one more run, right?'],
        ['🫶', 'Habit-Forming 2027', 'appreciated', 150, '150 of your posts got a reaction in 2027. People check your posts like their dailies'],
        ['🫠', 'Beyond Saving 2027', 'days', 150, '150 days here in 2027. Your gear gets more rest than you do'],
        ['🪄', 'One More Question 2027', 'aiQuestions', 10, '10 questions to Arch AI in 2027. The Elder is out of energy. You are not'],
        ['😈', 'Enabler 2027', 'replies', 500, '500 replies to others in 2027. You are the guildmate who says "one more run"'],
        ['🛋️', 'Lives Here Now 2027', 'days', 250, '250 days here in 2027. We put your name on the couch'],
    ]);
});
test('no role, no ladder, no leaderboard, no messages and no thank-you points', () => {
    assert.ok(A.resolveTrack(YEAR, TRACKS[YEAR]).every((a) => !a.role && !a.tier));
    assert.strictEqual(A.leaderboard(A.emptyState(), TRACKS, YEAR, 10), null);
    assert.deepStrictEqual([...TRACKS[YEAR].stats].sort(), ['aiQuestions', 'appreciated', 'days', 'replies']);
});

console.log('badges of 2027 — each bar, and one below');
for (const [name, n, events] of [
    ['Certified Addict 2027', 10, (k) => days(k)],
    ['Hooked 2027', 50, (k) => days(k)],
    ['Beyond Saving 2027', 150, (k) => days(k)],
    ['Lives Here Now 2027', 250, (k) => days(k)],
    ['Habit-Forming 2027', 150, (k) => many(k, (i) => reaction(START + i * 1000))],
    ['One More Question 2027', 10, (k) => many(k, (i) => question(START + i * 1000))],
    ['Enabler 2027', 500, (k) => many(k, (i) => message(START + i * 1000, { isReply: true, repliedToUserId: 'ben' }))],
]) test(`${name}: at ${n}, not at ${n - 1}`, () => {
    assert.ok(!live(events(n - 1)).got.includes(name));
    assert.strictEqual(live(events(n)).got.filter((x) => x === name).length, 1);
});

console.log('badges of 2027 — the borders of the year');
test('the last minute of 2026 and the first of 2028 do not count, the first and last of 2027 do', () => {
    const at = (ts) => ['days', 'replies', 'aiQuestions', 'appreciated'].map((stat) => {
        const { state } = live([message(ts, { isReply: true, repliedToUserId: 'ben' }), question(ts), reaction(ts)]);
        return userOf(state)?.[stat] || 0;
    });
    assert.deepStrictEqual(at(START - 60_000), [0, 0, 0, 0]);
    assert.deepStrictEqual(at(START), [1, 1, 1, 1]);
    assert.deepStrictEqual(at(END - 60_000), [1, 1, 1, 1]);
    assert.deepStrictEqual(at(END), [0, 0, 0, 0]);
});
test('outside the year nobody even gets a record', () => {
    assert.strictEqual(userOf(live([message(START - 1), reaction(END), question(END)]).state), undefined);
});
test('a reaction counts for the year of the POST, as in a rebuild', () => {
    assert.strictEqual(userOf(live([reaction(START + DAY, { messageTs: START - DAY })]).state), undefined, 'a post of 2026');
    assert.strictEqual(userOf(live([reaction(END + DAY, { messageTs: END - DAY })]).state).appreciated, 1, 'a post of 2027');
});
test('bot.js sends the time of the post with a live reaction', () => {
    const bot = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8');
    const part = bot.slice(bot.indexOf('async function recordReactionActivity'), bot.indexOf('async function reconcileAchievementRoles'));
    assert.match(part, /messageTs: m\.createdTimestamp/);
});
test('channels that do not count for Community do not count here', () => {
    assert.strictEqual(userOf(live([message(START, { channelId: 'debug' })]).state), undefined);
});

console.log('badges of 2027 — the other tracks and the rebuild');
test('the lifetime tracks count as before, in every year', () => {
    const events = [message(START - DAY), message(START + DAY), message(END + DAY), question(START - DAY), question(START + DAY), reaction(END + DAY)];
    const { [YEAR]: _, ...before } = TRACKS;
    const { [YEAR]: __, ...now } = live(events).state.tracks;
    assert.deepStrictEqual(now, live(events, before).state.tracks);
});
test('a rebuild in the middle of January gives the same as counting live', () => {
    const events = [...many(20, (i) => message(START - 9 * DAY + i * DAY, { isReply: true, repliedToUserId: 'ben' })), ...many(12, (i) => question(START - 2000 + i * 1000)), reaction(START + 5)];
    events.sort((a, b) => a.ts - b.ts);
    const { state, got } = live(events);
    const built = A.rebuild(null, TRACKS, events, '2027-01-15T00:00:00Z');
    assert.deepStrictEqual(built.tracks[YEAR], state.tracks[YEAR]);
    assert.deepStrictEqual(got.sort(), ['Certified Addict 2027', 'One More Question 2027']);
});
test('until the rebuild has run, the boot notice asks for it', () => {
    const { [YEAR]: _, ...before } = TRACKS;
    const old = A.rebuild(null, before, [], '2026-12-31T00:00:00Z');
    assert.deepStrictEqual(A.waitingForRebuild(old, TRACKS), [TRACKS[YEAR].name]);
    assert.deepStrictEqual(A.waitingForRebuild(A.rebuild(old, TRACKS, [], '2027-01-02T00:00:00Z'), TRACKS), []);
});

console.log('badges of 2027 — the owner');
test('the owner has no record here, live and in a rebuild, and keeps his other badges', () => {
    const events = [...days(12, { userId: 'boss', username: 'boss' }), ...many(12, (i) => question(START + i * 1000, { userId: 'boss', username: 'boss' })), reaction(START, { authorId: 'boss' })];
    const { state, got } = live(events);
    for (const s of [state, A.rebuild(null, TRACKS, events, '2027-02-01T00:00:00Z')]) {
        assert.strictEqual(userOf(s, 'boss'), undefined);
        assert.strictEqual(s.tracks.community.users.boss.days, 12);
        assert.strictEqual(s.tracks['arch-ai'].users.boss.aiQuestions, 12);
    }
    assert.deepStrictEqual(got, []);
});
test('somebody else still gets the point when they reply to the owner', () => {
    assert.strictEqual(userOf(live([message(START, { isReply: true, repliedToUserId: 'boss' })]).state).replies, 1);
});
test('the owner does not see the track, and it is not in his total', () => {
    const s = A.emptyState(), total = (id) => A.rankView(s, TRACKS, id, { now: DURING }).badges.total;
    assert.strictEqual(total('ana') - total('boss'), 7);
    assert.ok(!A.achievementsView(s, TRACKS, 'boss', { now: DURING }).some((t) => t.id === YEAR));
});
test('without an owner id nobody is left out', () => {
    for (const owner of [undefined, '']) {
        const tracks = buildTracks({ ...CH, owner });
        assert.deepStrictEqual(A.validateTracks(tracks), []);
        assert.strictEqual(userOf(live([message(START, { userId: 'boss' })], tracks).state, 'boss').days, 1);
    }
});
test('bot.js hands its owner id to the tracks', () => {
    const bot = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8');
    const call = bot.slice(bot.indexOf('achievementTracks.buildTracks({'), bot.indexOf('achievements.validateTracks(TRACKS)'));
    assert.match(call, /owner: configuredOwnerId\(\)/);
});

console.log('badges of 2027 — what a member sees');
test('during the year: progress to the next bar on each count', () => {
    const { state } = live(days(12));
    const field = A.achievementFields(A.achievementsView(state, TRACKS, 'ana', { now: DURING })).find((f) => f.name.includes('2027'));
    assert.match(field.name, /1\/7$/);
    assert.match(field.value, /🔒 \*\*Hooked 2027\*\* — 12\/50 active days/);
});
test('after the year: hidden for who has none, and the total is what it was without the track', () => {
    const { [YEAR]: _, ...without } = TRACKS;
    const { state } = live(days(9));
    assert.ok(!A.achievementsView(state, TRACKS, 'ana', { now: AFTER }).some((t) => t.id === YEAR));
    assert.ok(!A.rankView(state, TRACKS, 'ana', { now: AFTER }).tracks.some((t) => t.id === YEAR));
    assert.strictEqual(A.rankView(state, TRACKS, 'ana', { now: AFTER }).badges.total, A.rankView(state, without, 'ana').badges.total);
});
test('after the year: who has some keeps them, and only those count', () => {
    const { state } = live(days(60));
    const shown = A.achievementsView(state, TRACKS, 'ana', { now: AFTER }).find((t) => t.id === YEAR);
    assert.deepStrictEqual([shown.unlocked.map((a) => a.name), shown.locked], [['Certified Addict 2027', 'Hooked 2027'], []]);
    assert.deepStrictEqual(A.rankView(state, TRACKS, 'ana', { now: AFTER }).tracks.find((t) => t.id === YEAR).badges, { unlocked: 2, total: 2 });
});
test('the year ends for the views at midnight Pacific, not before', () => {
    const shown = (now) => A.achievementsView(A.emptyState(), TRACKS, 'ana', { now }).some((t) => t.id === YEAR);
    assert.deepStrictEqual([shown(END - 60_000), shown(END)], [true, false]);
});

console.log('badges of 2027 — config guard');
test('validateTracks takes the track and refuses a bad year or a bad list of who is out', () => {
    assert.deepStrictEqual(A.validateTracks(TRACKS), []);
    for (const year of ['2027', 27, 2027.5, null]) assert.ok(A.validateTracks({ x: { ...TRACKS[YEAR], year } }).some((e) => /year/.test(e)), String(year));
    assert.ok(A.validateTracks({ x: { ...TRACKS[YEAR], without: 'boss' } }).some((e) => /without/.test(e)));
});

console.log(`\n${passed} passed`);
