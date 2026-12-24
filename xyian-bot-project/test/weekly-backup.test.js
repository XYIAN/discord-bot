'use strict';

// When the weekly report posts, and what counts as a backup. Run:
//   node xyian-bot-project/test/weekly-backup.test.js
const assert = require('assert');
const B = require('../lib/weekly-backup');

const NOW = Date.parse('2026-12-27T18:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(NOW - days * DAY).toISOString();
const ledgerOf = (...texts) => B.readLedger(JSON.stringify(texts.map((text, i) => ({ id: i + 1, text, status: 'approved' }))));
const LEDGER = ledgerOf('one', 'two');
const BOTH = ['knowledge', 'ledger'];
/** The state after a report `days` ago that carried these files. */
const after = (days, attached = BOTH, ledger = LEDGER) => B.afterPost({}, { attached, available: BOTH, ledger, now: NOW - days * DAY });

let passed = 0;
const test = (name, fn) => {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
};

test('a ledger that is missing, damaged, not a list or empty is never something to attach', () => {
    for (const [raw, why] of [[null, /missing/], ['[{"id":1', /damaged/], ['{}', /not a list/], ['[]', /empty/], ['[null]', /empty/]]) {
        const l = B.readLedger(raw);
        assert.strictEqual(l.ok, false, String(raw));
        assert.match(l.problem, why);
        assert.deepStrictEqual(l.records, []);
        assert.strictEqual(B.ledgerUnsaved({}, l), false, 'nothing to save');
    }
});
test('the attached text is the file itself, byte for byte', () => {
    const raw = '[ {"id":1,"text":"x"} ]\n';
    assert.strictEqual(B.readLedger(raw).raw, raw);
});
test('a quiet week is skipped once the ledger is saved', () => {
    assert.strictEqual(B.isDue({ state: after(7), ledger: LEDGER, now: NOW, news: false }), false);
});
test('a changed ledger alone is due: in a quiet week, and inside the six days', () => {
    const changed = ledgerOf('one', 'two', 'three');
    for (const days of [7, 1]) assert.strictEqual(B.isDue({ state: after(days), ledger: changed, now: NOW, news: false }), true, `${days} days`);
});
test('news waits for the week to pass, as before; !syncreport never waits', () => {
    assert.strictEqual(B.isDue({ state: after(3), ledger: LEDGER, now: NOW, news: true }), false);
    assert.strictEqual(B.isDue({ state: after(7), ledger: LEDGER, now: NOW, news: true }), true);
    assert.strictEqual(B.isDue({ force: true, state: after(0), ledger: LEDGER, now: NOW, news: false }), true);
});
test('a week in which somebody joined is due until a report had it, also after one by hand on Wednesday', () => {
    const line = (week, joined) => ({ week, joined, text: 'x' });
    const due = (state, newMembers) => B.isDue({ state, ledger: LEDGER, now: NOW, news: false, newMembers });
    const wednesday = B.afterPost({}, { attached: BOTH, available: BOTH, ledger: LEDGER, now: NOW - 4 * DAY, newMembers: line('2026-12-06', 2) });
    assert.strictEqual(due(wednesday, line('2026-12-13', 3)), true, 'a new week');
    assert.strictEqual(due(wednesday, line('2026-12-06', 2)), false, 'that one had it');
    assert.strictEqual(due(wednesday, line('2026-12-13', 0)), false, 'nobody joined');
    assert.strictEqual(due(after(1), line('2026-12-13', 3)), true, 'the report before was from an older version');
    for (const state of [undefined, null, {}]) assert.strictEqual(B.isDue({ state, ledger: B.readLedger(null), now: NOW, news: false, newMembers: null }), false);
    const without = B.afterPost(wednesday, { attached: BOTH, available: BOTH, ledger: LEDGER, now: NOW, newMembers: null });
    assert.strictEqual(without.newMembersWeek, '2026-12-06', 'a report without the line changes nothing');
});
test('a post without the ledger does not count as a backup of it', () => {
    for (const attached of [['knowledge'], []]) {
        const state = after(7, attached);
        assert.strictEqual(state.ledgerMark, null);
        assert.strictEqual(state.ledgerSavedAt, null);
        assert.strictEqual(B.isDue({ state, ledger: LEDGER, now: NOW, news: false }), true, attached.join());
    }
});
test('a failed upload keeps the mark of the last good backup', () => {
    const good = after(14);
    const changed = ledgerOf('one', 'two', 'three');
    const failed = B.afterPost(good, { attached: [], available: BOTH, ledger: changed, now: NOW - 7 * DAY });
    assert.strictEqual(failed.ledgerMark, good.ledgerMark);
    assert.strictEqual(failed.ledgerSavedAt, good.ledgerSavedAt);
    assert.strictEqual(B.ledgerUnsaved(failed, changed), true);
});
test('a knowledge base that did not get through is due again too, quiet week or not', () => {
    assert.strictEqual(B.isDue({ state: after(7, ['ledger']), ledger: LEDGER, now: NOW, news: false }), true);
});
test('a boot posts when the ledger was never in a report, also with the state the old version wrote', () => {
    for (const state of [{}, { lastWeeklyReportAt: ago(2) }]) assert.strictEqual(B.isOverdue({ state, ledger: LEDGER, now: NOW }), true);
});
// The runs around these dates: Sunday 20 and 27 December, both 18:00 UTC (10:00 Pacific).
const utc = (t) => Date.parse(`${t}Z`);
/** Does a boot at `at` post, when the ledger changed after a report that was posted at `reported`? */
const bootPosts = (reported, at, attached = BOTH) => B.isOverdue({ state: B.afterPost({}, { attached, available: BOTH, ledger: LEDGER, now: utc(reported) }), ledger: ledgerOf('one', 'two', 'three'), now: utc(at) });
test('a boot posts when Sunday went by without a report, also when one was posted by hand that week', () => {
    for (const reported of ['2026-12-20T18:00:05', '2026-12-23T22:00:00', '2026-12-27T17:30:00']) {
        for (const at of ['2026-12-27T18:01:00', '2026-12-28T03:00:00', '2026-12-30T12:00:00']) assert.strictEqual(bootPosts(reported, at), true, `${reported}, boot ${at}`);
    }
});
test('a boot does not post when Sunday is still to come, was done, or brought nothing to save', () => {
    assert.strictEqual(bootPosts('2026-12-20T18:00:05', '2026-12-27T17:59:00'), false, 'the timer runs in a minute');
    assert.strictEqual(bootPosts('2026-12-23T22:00:00', '2026-12-26T12:00:00'), false, 'Sunday is still to come');
    assert.strictEqual(bootPosts('2026-12-27T18:00:05', '2027-01-03T17:00:00'), false, 'Sunday was done');
    assert.strictEqual(B.isOverdue({ state: after(8), ledger: LEDGER, now: NOW + DAY }), false, 'nothing changed');
});
test('the weeks in which the clocks change have a Sunday run at 10:00 Pacific like any other', () => {
    assert.strictEqual(bootPosts('2027-03-07T18:00:05', '2027-03-14T17:01:00'), true, 'spring: the week is an hour short');
    assert.strictEqual(bootPosts('2027-10-31T17:00:05', '2027-11-07T17:59:00'), false, 'autumn: 7 days are over, the run is not');
    assert.deepStrictEqual(['2027-03-07T18:00:00', '2027-03-14T16:59:00', '2027-10-31T17:00:00'].map((t) => new Date(B.nextSlot(utc(t))).toISOString()), ['2027-03-14T17:00:00.000Z', '2027-03-14T17:00:00.000Z', '2027-11-07T18:00:00.000Z']);
});
test('ten deploys after a failed upload do not bring ten posts', () => {
    for (const hours of ['18:01', '20:00', '23:59']) assert.strictEqual(bootPosts('2026-12-27T18:00:05', `2026-12-27T${hours}:00`, []), false);
    assert.strictEqual(bootPosts('2026-12-27T18:00:05', '2027-01-03T18:01:00', []), true, 'a week later it is tried again');
});
test('a lost ledger does not make a boot post', () => {
    assert.strictEqual(B.isOverdue({ state: {}, ledger: B.readLedger(null), now: NOW }), false);
});
test('both files first, then one at a time with the ledger first, then text only', () => {
    assert.deepStrictEqual(B.attempts(BOTH), [BOTH, ['ledger'], ['knowledge'], []]);
    assert.deepStrictEqual(B.attempts(['knowledge']), [['knowledge'], []]);
});
test('the post says what it carries, and never claims a file it does not', () => {
    const note = (attached, problem) => B.backupNote({ attached, available: problem ? ['knowledge'] : BOTH, problem, records: 62 });
    assert.match(note(BOTH), /Attached as dated backups: the full knowledge base and the suggestions ledger \(62 records\)\.\nThe ledger holds member ids/);
    assert.ok(!/⚠️/.test(note(BOTH)));
    assert.match(note(['ledger']), /dated backups: the suggestions ledger \(62 records\)\.[\s\S]*Not backed up, the upload failed:\*\* the full knowledge base\./);
    assert.match(note([]), /^⚠️ \*\*Not backed up, the upload failed:\*\* the full knowledge base and the suggestions ledger \(62 records\)\./);
    assert.match(note(['knowledge'], 'it is empty'), /knowledge base\.\n⚠️ \*\*The suggestions ledger is not backed up:\*\* it is empty\./);
});

console.log(`\n${passed} passed${process.exitCode ? ', with FAILURES' : ''}`);
