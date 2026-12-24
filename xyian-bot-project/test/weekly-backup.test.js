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
test('a boot posts after a missed Sunday, and only then', () => {
    const changed = ledgerOf('one', 'two', 'three');
    assert.strictEqual(B.isOverdue({ state: after(8), ledger: changed, now: NOW }), true, 'missed');
    assert.strictEqual(B.isOverdue({ state: after(3), ledger: changed, now: NOW }), false, 'Sunday is still to come');
    assert.strictEqual(B.isOverdue({ state: after(8), ledger: LEDGER, now: NOW }), false, 'nothing changed');
});
test('ten deploys after a failed upload do not bring ten posts', () => {
    assert.strictEqual(B.isOverdue({ state: after(1, []), ledger: LEDGER, now: NOW }), false);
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
