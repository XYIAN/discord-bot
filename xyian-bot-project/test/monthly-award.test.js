'use strict';

// Tests for Member of the Month. Run:
//   node xyian-bot-project/test/monthly-award.test.js
const assert = require('assert');
const M = require('../lib/monthly-award');
const { ACHIEVEMENT_ROLES } = require('../lib/achievement-tracks');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const T = (iso) => Date.parse(iso);
const COMMUNITY = { channels: { exclude: ['debug', 'recruit'] } };
let seq = 0;
/** `n` posts someone reacted to, by `userId`, at `iso`. */
const liked = (userId, n, iso, channelId = 'general') => Array.from({ length: n }, () => ({ type: 'reaction', messageId: `m${++seq}`, authorId: userId, authorUsername: userId, reactorId: 'history', channelId, parentId: null, ts: T(iso) }));
const trust = async (row) => row.posts;
const none = new Set();

test('the role it hands out is one the setup script creates', () => {
    assert.ok(ACHIEVEMENT_ROLES.some((r) => r.name === M.AWARD_ROLE));
});
test('months roll over the year, and use the Pacific calendar the badges use', () => {
    assert.strictEqual(M.shiftMonth('2026-01', -1), '2025-12');
    assert.strictEqual(M.shiftMonth('2026-12', 1), '2027-01');
    assert.strictEqual(M.monthKey(T('2027-01-01T07:59:00Z')), '2026-12', '11:59 PM PST on Dec 31');
    assert.strictEqual(M.monthKey(T('2027-01-01T08:00:00Z')), '2027-01');
    assert.strictEqual(M.monthLabel('2026-12'), 'December 2026');
});
test('due from 9 AM Pacific on the first, not at midnight', () => {
    const s = { months: {} };
    assert.strictEqual(M.dueMonth(s, T('2027-01-01T08:30:00Z')), null, '00:30 PST');
    assert.strictEqual(M.dueMonth(s, T('2027-01-01T17:00:00Z')), '2026-12', '09:00 PST');
});
test('a settled month is never awarded twice, with or without a winner', () => {
    const now = T('2027-01-01T20:00:00Z');
    assert.strictEqual(M.dueMonth({ months: { '2026-12': { userId: 'a' } } }, now), null);
    assert.strictEqual(M.dueMonth({ months: { '2026-12': { userId: null } } }, now), null);
});
test('a bot that was down on the first catches up, but shipping on the 23rd does not announce last month', () => {
    assert.strictEqual(M.dueMonth({ months: {} }, T('2027-01-05T20:00:00Z')), '2026-12');
    assert.strictEqual(M.dueMonth({ months: {} }, T('2026-12-23T20:00:00Z')), null);
    assert.strictEqual(M.dueMonth(null, T('2026-12-23T20:00:00Z')), null);
});
test('history is read from before the month starts in Pacific time', () => {
    assert.ok(M.fetchFrom('2026-12') < T('2026-12-01T08:00:00Z'));
    assert.ok(M.fetchFrom('2026-07') < T('2026-07-01T07:00:00Z'));
});
test('only that month counts, and only channels the community track counts', () => {
    const rows = M.rankMonth([
        ...liked('ana', 12, '2026-12-10T20:00:00Z'),
        ...liked('ana', 30, '2026-11-30T20:00:00Z'),
        ...liked('ben', 40, '2026-12-10T20:00:00Z', 'debug'),
        ...liked('cy', 5, '2026-12-11T20:00:00Z'),
    ], '2026-12', COMMUNITY);
    assert.deepStrictEqual(rows.map((r) => [r.userId, r.posts]), [['ana', 12], ['cy', 5]]);
});
test('one post counts once, however many reactions it collected', () => {
    const [e] = liked('ana', 1, '2026-12-10T20:00:00Z');
    assert.strictEqual(M.rankMonth([e, { ...e, reactorId: 'other' }], '2026-12', COMMUNITY)[0].posts, 1);
});
test('a quiet month has no winner', async () => {
    assert.strictEqual(await M.pickWinner(M.rankMonth(liked('ana', M.MIN_POSTS - 1, '2026-12-10T20:00:00Z'), '2026-12', COMMUNITY), { excluded: none, verify: trust }), null);
    assert.strictEqual(await M.pickWinner([], { excluded: none, verify: trust }), null);
});
test('SELF-REACTIONS cannot win it: the leader is checked and re-ranked', async () => {
    const rows = [{ userId: 'farmer', username: 'farmer', posts: 60, days: 20 }, { userId: 'ana', username: 'ana', posts: 31, days: 12 }, { userId: 'ben', username: 'ben', posts: 20, days: 12 }];
    const asked = [];
    const w = await M.pickWinner(rows, { excluded: none, verify: async (r) => { asked.push(r.userId); return r.userId === 'farmer' ? 4 : r.posts; } });
    assert.strictEqual(w.userId, 'ana');
    assert.strictEqual(w.posts, 31);
    assert.deepStrictEqual(asked, ['farmer', 'ana'], 'ben never led, so was never checked');
});
test('checking can drop everyone below the bar', async () => {
    assert.strictEqual(await M.pickWinner([{ userId: 'a', posts: 15, days: 1 }, { userId: 'b', posts: 12, days: 1 }], { excluded: none, verify: async () => 2 }), null);
});
test('winners sit out two months, then can win again', async () => {
    // Measured: [member, appreciated posts, active days] per month, Jul-Dec 2026, from the
    // 2026-12-22 history replay with the owner and departed members removed. Letters, not
    // names: this file is tracked.
    const measured = {
        '2026-07': [['a', 26, 25], ['b', 13, 15], ['c', 13, 12]],
        '2026-08': [['a', 49, 28], ['d', 39, 23], ['c', 32, 22]],
        '2026-09': [['a', 58, 28], ['e', 45, 28], ['d', 30, 14]],
        '2026-10': [['a', 30, 22], ['e', 22, 18], ['d', 22, 16]],
        '2026-11': [['f', 20, 22], ['a', 13, 22], ['b', 13, 18]],
        '2026-12': [['g', 21, 18], ['a', 15, 19], ['h', 10, 12]],
    };
    const state = { months: {} };
    for (const [month, list] of Object.entries(measured)) {
        const rows = list.map(([userId, posts, days]) => ({ userId, username: userId, posts, days }));
        const w = await M.pickWinner(rows, { excluded: M.restingWinners(state, month), verify: trust });
        state.months[month] = { userId: w.userId, username: w.username, posts: w.posts };
    }
    // Without the rest, "a" would have taken four in a row.
    assert.deepStrictEqual(Object.values(state.months).map((w) => w.userId), ['a', 'd', 'e', 'a', 'f', 'g']);
    assert.deepStrictEqual(M.pastWinners(state, 2).map((w) => w.month), ['2026-12', '2026-11']);
});
test('a month without a winner does not count as anyone resting or as a past winner', () => {
    const state = { months: { '2026-11': { userId: null }, '2026-10': { userId: 'a', posts: 12 } } };
    assert.deepStrictEqual([...M.restingWinners(state, '2026-12')], ['a']);
    assert.deepStrictEqual(M.pastWinners(state).map((w) => w.month), ['2026-10']);
});
test('a tie goes to whoever was around on more days', async () => {
    const w = await M.pickWinner([{ userId: 'a', posts: 20, days: 3 }, { userId: 'b', posts: 20, days: 9 }], { excluded: none, verify: trust });
    assert.strictEqual(w.userId, 'b');
});

/** A member and a role that remember what was done to them. */
const person = (id, log, fail) => ({ id, roles: { add: async () => { if (fail === 'add') throw new Error('add'); log.push(`+${id}`); }, remove: async () => { if (fail === 'remove') throw new Error('remove'); log.push(`-${id}`); } } });
const WIN = { userId: 'new', username: 'new', posts: 20 };
test('settling moves the role, then saves: one holder, whoever had it before', async () => {
    const log = []; const state = { months: {} };
    await M.settleMonth({ state, month: '2027-01', winner: WIN, member: person('new', log), role: {}, holders: [person('old', log), person('older', log), person('new', log)], save: () => { log.push('saved'); return true; } });
    assert.deepStrictEqual(log, ['+new', '-old', '-older', 'saved']);
    assert.strictEqual(state.months['2027-01'].userId, 'new');
});
test('a month nobody wins leaves the role vacant', async () => {
    const log = []; const state = { months: {} };
    await M.settleMonth({ state, month: '2027-01', winner: null, member: null, role: {}, holders: [person('old', log)], save: () => true });
    assert.deepStrictEqual(log, ['-old']);
    assert.strictEqual(state.months['2027-01'].userId, null);
});
test('any failure leaves the month unsettled, so the hourly check tries again', async () => {
    const now = T('2027-02-01T20:00:00Z');
    for (const [member, holder, save, error] of [['add', null, true, /add/], [null, 'remove', true, /remove/], [null, null, false, /could not save/]]) {
        const state = { months: {} };
        await assert.rejects(M.settleMonth({ state, month: '2027-01', winner: WIN, member: person('new', [], member), role: {}, holders: [person('old', [], holder)], save: () => save }), error);
        assert.strictEqual(M.dueMonth(state, now), '2027-01', String(error));
    }
});
test('bot.js announces only after the month is settled, and a preview can never leave the award blocked', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'bot.js'), 'utf8');
    const run = src.slice(src.indexOf('async function runMonthlyAward('), src.indexOf('async function maybeRunMonthlyAward('));
    assert.ok(run.indexOf('await monthlyAward.settleMonth(') > 0 && run.indexOf('await monthlyAward.settleMonth(') < run.indexOf('feed.send('));
    const preview = src.slice(src.indexOf("case 'motm':"), src.indexOf('computeMonthlyAward(message.guild'));
    assert.match(preview.slice(preview.indexOf('monthlyAwardRunning = true')), /await message\.reply\([^\n]*\n\s*\.catch\(/, 'the reply between setting the flag and the chain that clears it must not throw');
    assert.match(src, /GENERAL_OK = \[[^\]]*'motm'/, '#general drops any command not on this list');
});

(async () => {
    let passed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
    }
    console.log(`\n${passed}/${tests.length} passed`);
})();
