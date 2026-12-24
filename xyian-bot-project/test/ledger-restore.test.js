'use strict';

// The boot restore of the contribution ledger, from the public copy that has keys
// instead of member ids. Run:
//   node xyian-bot-project/test/ledger-restore.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const { parseContributors } = require('../lib/contributors');
const { readLedger } = require('../lib/weekly-backup');
const { saveProblem, mergeLedgers, resolveContributors, restorePlan, restoreReport, creditedNames, unconfirmedKeys, contributorTotals, backfillApprovers } = require('../lib/contributions');

const TIERS = [{ name: 'AI Enabled', threshold: 0 }, { name: 'Arch Scholar', threshold: 5 }, { name: 'Arch Sage', threshold: 15 }];
const ID = (n) => String(n).repeat(18);
const NAMES = { c1: 'ana_name', c2: 'ben_name' };
const value = (who) => Object.entries(who).map(([key, [n, by]]) => `${key}=${ID(n)}:${by}`).join(', ');
const RIGHT = value({ c1: [1, 'ana_name'], c2: [2, 'ben_name'] });

// Four contributions of c1, six of c2. Every number and text is different.
const SEED = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, text: `contribution number ${i + 1} about the game`, contributor: i < 4 ? 'c1' : 'c2', at: `2026-03-${10 + i}T00:00:00.000Z`, status: 'approved', approvedVia: 'fact_sync' }));
const KNOWLEDGE = { custom_facts: SEED.map((r) => ({ text: r.text, added_by: `${NAMES[r.contributor]} (via suggestion)` })) };
/** A seed record as a live ledger holds it. */
const live = (r, extra = {}) => ({ id: r.id, text: r.text, by: NAMES[r.contributor], userId: ID(r.contributor === 'c1' ? 1 : 2), at: r.at, status: 'approved', approvedBy: 'owner', ...extra });
const FULL = SEED.map((r) => live(r));

const boot = (ledger, raw = RIGHT, more = {}) => {
    const before = JSON.stringify(ledger);
    const plan = restorePlan({ live: ledger, archived: SEED, contributors: parseContributors(raw), knowledge: KNOWLEDGE, tiers: TIERS, ...more });
    assert.strictEqual(JSON.stringify(plan.records.slice(0, ledger.length)), before, 'live records are untouched and keep their place');
    assert.ok(plan.records.every((r) => r.userId && r.by && !r.contributor), 'no record is saved half');
    return { ...plan, lines: restoreReport(plan, ledger.length) };
};
const totals = (records) => Object.fromEntries(contributorTotals(records).map((c) => [c.by, c.count]));

let passed = 0;
const test = (name, fn) => {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
};

test('empty volume with the variable: every record comes back with its person', () => {
    const plan = boot([]);
    assert.strictEqual(plan.restored, 10);
    assert.deepStrictEqual(totals(plan.records), { ben_name: 6, ana_name: 4 });
    assert.deepStrictEqual(plan.records[0], { id: 1, text: SEED[0].text, by: 'ana_name', userId: ID(1), at: SEED[0].at, status: 'approved', approvedVia: 'fact_sync', restoredFromArchive: true });
    assert.match(plan.lines[0], /^🛟 Restored 10 .*\(c1: 4, c2: 6\)\. It had 0, now 10\.$/);
});
test('empty volume without the variable: nothing is saved, and the log says what is held back', () => {
    const plan = boot([], '');
    assert.deepStrictEqual(plan.records, []);
    assert.match(plan.lines[0], /^❌ CONTRIBUTORS is not set/);
    assert.match(plan.lines[1], /^❌ 10 archived contribution\(s\) .*held back \(c1: 4, c2: 6\)/);
});
test('the variable arrives one boot later: everything comes back, around what members sent meanwhile', () => {
    const first = boot([], '').records;
    const meanwhile = [...first, { id: 1, text: 'a brand new suggestion', by: 'cat', userId: ID(3), at: '2026-12-24T10:00:00.123Z', status: 'pending' }];
    const plan = boot(meanwhile);
    assert.strictEqual(plan.restored, 10);
    assert.strictEqual(plan.records.filter((r) => r.id === 1).length, 1);
});
test('a number taken by another suggestion: the record gets a free one, and the next boot knows it', () => {
    const taken = [1, 2, 3].map((id) => ({ id, text: `someone else's suggestion ${id}`, by: 'cat', userId: ID(3), at: '2026-12-24T10:00:00.123Z', status: 'approved' }));
    const plan = boot([...taken, ...FULL.slice(3)]);
    assert.deepStrictEqual([plan.restored, plan.renumbered], [3, 3]);
    assert.deepStrictEqual(plan.records.slice(-3).map((r) => [r.id, r.archiveId]), [[11, 1], [12, 2], [13, 3]]);
    assert.strictEqual(new Set(plan.records.map((r) => r.id)).size, plan.records.length, 'every number once');
    assert.match(plan.lines[0], /\(c1: 3\).* 3 got a new number/);
    assert.strictEqual(boot(plan.records).restored, 0);
    const edited = plan.records.map((r) => (r.archiveId ? { ...r, text: `edited later: ${r.text}` } : r));
    assert.strictEqual(boot(edited).restored, 0, 'also when its text is edited after that');
});
test('a record edited live is not added a second time', () => {
    const edited = FULL.map((r) => (r.id <= 3 ? { ...r, text: `better wording: ${r.text}` } : r));
    assert.strictEqual(boot(edited).restored, 0);
    const moved = FULL.map((r) => (r.id === 1 ? { ...r, id: 40, at: '2026-12-01T10:00:00.123Z', text: 'better wording', original_text: r.text } : r));
    assert.strictEqual(boot(moved).restored, 0, '!edit and !approve | keep the old text in original_text');
});
test('a second boot restores nothing and says nothing', () => {
    const again = boot(boot([]).records);
    assert.deepStrictEqual([again.restored, again.lines], [0, []]);
    assert.deepStrictEqual(boot(FULL).lines, []);
});
test('a rejected record stays rejected', () => {
    const plan = boot(FULL.map((r) => (r.id === 5 ? { ...r, status: 'rejected' } : r)));
    assert.strictEqual(plan.restored, 0);
});

const SWAPPED = value({ c1: [2, 'ben_name'], c2: [1, 'ana_name'] });
const IDS_SWAPPED = value({ c1: [2, 'ana_name'], c2: [1, 'ben_name'] });
test('swapped keys: the live ledger contradicts them, and nobody gets the credit of another', () => {
    for (const raw of [SWAPPED, IDS_SWAPPED]) {
        const plan = boot(FULL.filter((r) => r.id !== 4 && r.id !== 9), raw);
        assert.strictEqual(plan.restored, 0);
        assert.deepStrictEqual([...plan.wrong.keys()], ['c1', 'c2']);
        assert.match(plan.lines.join('\n'), /not used for c1: .*another account in 3 of 3[\s\S]*2 archived contribution\(s\).*\(c1: 1, c2: 1\)/);
    }
});
test('swapped keys are reported even when nothing is missing', () => {
    assert.match(boot(FULL, SWAPPED).lines.join('\n'), /not used for c1[\s\S]*not used for c2/);
});
test('swapped keys on an empty volume: the public credits in knowledge.json contradict them', () => {
    const plan = boot([], SWAPPED);
    assert.deepStrictEqual([plan.restored, [...plan.wrong.keys()]], [0, ['c1', 'c2']]);
});
test('only the ids swapped, on an empty volume: what Discord calls the accounts contradicts them', () => {
    const accounts = new Map([[ID(1), 'ana_name'], [ID(2), 'ben_name']]);
    assert.strictEqual(boot([], IDS_SWAPPED, { accounts }).restored, 0);
    assert.strictEqual(boot([], RIGHT, { accounts }).restored, 10);
});
test('one wrong key does not stop the others', () => {
    const plan = boot([], value({ c1: [1, 'ana_name'], c2: [2, 'somebody'] }));
    assert.deepStrictEqual([plan.perKey, plan.heldBack], [{ c1: 4 }, { c2: 6 }]);
});
test('a member who renamed is restored, with a line that asks for a look', () => {
    const plan = boot([], RIGHT, { accounts: new Map([[ID(1), 'ana_new'], [ID(2), 'ben_name']]) });
    assert.strictEqual(plan.restored, 10);
    assert.match(plan.lines.join('\n'), /⚠️ Discord shows another username than CONTRIBUTORS for c1,/);
});
test('Discord is only needed for a key the live ledger does not confirm', () => {
    const { people } = parseContributors(RIGHT);
    assert.deepStrictEqual(unconfirmedKeys(SEED, FULL, people), []);
    assert.deepStrictEqual(unconfirmedKeys(SEED, FULL.slice(0, 4), people), ['c2']);
    assert.deepStrictEqual(unconfirmedKeys(SEED, [], people), ['c1', 'c2']);
});
test('a malformed variable: live records stay as they are, and the log says so', () => {
    const plan = boot(FULL.slice(1), RIGHT.slice(4));
    assert.strictEqual(plan.restored, 0);
    assert.match(plan.lines.join('\n'), /^❌ CONTRIBUTORS cannot be read: entry 1 of 2[\s\S]*1 archived contribution\(s\).*\(c1: 1\)/);
});
test('no variable and nothing missing is a warning, not an error', () => {
    const { lines } = boot(FULL, '');
    assert.strictEqual(lines.length, 1);
    assert.match(lines[0], /^⚠️ CONTRIBUTORS is not set\. Nothing is missing today/);
});
test('a key the variable does not have, or no key at all, is held back', () => {
    const archived = [...SEED, { id: 11, text: 'from a person nobody has a key for', contributor: 'c9', at: 'x', status: 'approved' }, { id: 12, text: 'from nobody at all', at: 'x', status: 'approved' }];
    const plan = boot([], RIGHT, { archived });
    assert.strictEqual(plan.restored, 10);
    assert.match(plan.lines.at(-1), /2 archived contribution\(s\).*\(c9: 1, no key: 1\)/);
    assert.strictEqual(resolveContributors([{ contributor: 'constructor', text: 'x' }], parseContributors(RIGHT).people).known.length, 0);
});
test('an entry missing from the variable is named while nothing is missing yet, not only after the volume is lost', () => {
    const only = (...keys) => RIGHT.split(', ').filter((e) => keys.some((k) => e.startsWith(k))).join(', ');
    const { lines } = boot(FULL, only('c1'));
    assert.strictEqual(lines.length, 1);
    assert.match(lines[0], /^⚠️ CONTRIBUTORS has no entry for c2\. Nothing is missing today, but a lost volume/);
    const lost = boot([], only('c2')).lines.join('\n');
    assert.match(lost, /^❌ CONTRIBUTORS has no entry for c1\.$/m);
    assert.match(lost, /4 archived contribution\(s\).*\(c1: 4\)/);
});
test('one entry per line in an .env file is cut to the first one: the others are named', () => {
    const fromEnvFile = (text) => dotenv.parse(text).CONTRIBUTORS;
    assert.deepStrictEqual(boot(FULL, fromEnvFile(`CONTRIBUTORS=${RIGHT}`)).lines, [], 'the documented form, one line');
    assert.match(boot(FULL, fromEnvFile(`CONTRIBUTORS=${RIGHT.replace(', ', '\n')}`)).lines.join(), /no entry for c2/);
});
test('a correct variable after a wrong one: the log says that the bot itself credited the stranger', () => {
    const stranger = boot([], value({ c1: [1, 'ana_name'], c2: [8, 'ben_name'] })).records;
    const now = boot(stranger);
    assert.deepStrictEqual([now.restored, [...now.wrong.keys()]], [0, ['c2']]);
    const line = now.lines.find((l) => /c2/.test(l));
    assert.match(line, /another account in 6 of 6 records\. The bot restored those itself, from an earlier CONTRIBUTORS value, so one of the two values is wrong\. Nothing live was changed\. What to do: docs\/FACT-SYNC\.md/);
    const members = boot([live(SEED[4], { userId: ID(8) }), ...stranger.filter((r) => r.id !== 5)]).lines.join('\n');
    assert.ok(!/restored those itself/.test(members), 'not when a member sent one of them');
    const repaired = boot(stranger.filter((r) => r.userId !== ID(8)));
    assert.deepStrictEqual([repaired.perKey, totals(repaired.records)], [{ c2: 6 }, { ben_name: 6, ana_name: 4 }], 'with those records taken out, the right person gets them');
});
test('a restored record that reaches 5 or 15 is named, with the count before and after', () => {
    const plan = boot(FULL.filter((r) => r.id < 9));                  // c2 has 4 of 6
    assert.deepStrictEqual(plan.raised, [{ key: 'c2', before: 4, after: 6, gained: ['Arch Scholar'] }]);
    assert.match(plan.lines[1], /c2 from 4 to 6 approved, which earns Arch Scholar\. The role is given without a post or a DM/);
    assert.deepStrictEqual(boot(FULL.filter((r) => r.id !== 10)).raised, [], '5 to 6 changes no role');
});
test('no line ever holds an id or a username', () => {
    const accounts = new Map([[ID(1), 'ana_new'], [ID(2), null]]);
    const lines = [boot([]), boot([], ''), boot([], SWAPPED), boot(FULL, IDS_SWAPPED), boot([], RIGHT, { accounts }), boot([], `${RIGHT}x=`)].flatMap((p) => p.lines);
    assert.ok(lines.length > 8);
    for (const l of lines) assert.ok(!/\d{6}|ana_|ben_/.test(l), l);
});
test('mergeLedgers takes records without a number as they are, by text', () => {
    const { records, restored } = mergeLedgers([{ text: 'a' }, null], [{ text: 'a' }, { text: 'b' }, { text: 'c' }]);
    assert.strictEqual(restored, 2);
    assert.deepStrictEqual(records.slice(2), [{ text: 'b', restoredFromArchive: true }, { text: 'c', restoredFromArchive: true }]);
});

test('a save that would lose a record, or write over a ledger nobody could read, is refused', () => {
    const disk = (records) => readLedger(JSON.stringify(records));
    const error = (code) => readLedger(null, Object.assign(new Error('x'), { code }));
    const fresh = { id: 1, text: 'the first after a failed read', at: '2026-12-24T10:00:00.123Z' };
    assert.match(saveProblem(disk(FULL), [fresh]), /^10 record/);
    assert.match(saveProblem(disk(FULL.slice(0, 1)), [fresh]), /^1 record/, 'the same number is not the same record');
    assert.match(saveProblem(error('EIO'), FULL), /cannot be read \(EIO\)/);
    assert.match(saveProblem(readLedger('[{"id":1,"te'), FULL), /damaged/);
    for (const onDisk of [error('ENOENT'), disk([]), disk(FULL)]) assert.strictEqual(saveProblem(onDisk, FULL), null);
    const changed = FULL.map((r) => ({ ...r, text: `edited: ${r.text}`, status: 'rejected' }));
    assert.strictEqual(saveProblem(disk(FULL), [...changed, null, fresh]), null, 'edits, reviews and new records are what a save is for');
});

// ── the real seed ───────────────────────────────────────────────────────────

const read = (...p) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8'));
const REAL = read('seeds', 'suggestions.json');
test('the committed seed: a key on every record, each number once, nothing else that names a person', () => {
    assert.ok(REAL.length >= 59);
    assert.strictEqual(new Set(REAL.map((r) => r.id)).size, REAL.length);
    for (const r of REAL) {
        assert.match(String(r.contributor), /^c[1-9]\d*$/, `record ${r.id}`);
        assert.strictEqual(r.status, 'approved', `record ${r.id}`);
        assert.deepStrictEqual(Object.keys(r).filter((k) => !['id', 'text', 'contributor', 'at', 'status', 'approvedVia', 'note'].includes(k)), [], `record ${r.id}`);
    }
});
test('the committed seed comes back whole on an empty volume, and a second boot adds nothing', () => {
    const keys = [...new Set(REAL.map((r) => r.contributor))];
    const contributors = parseContributors(keys.map((k, i) => `${k}=${ID(i + 1)}:person_${i}`).join(', '));
    const once = restorePlan({ live: [], archived: REAL, contributors });
    assert.strictEqual(once.restored, REAL.length);
    assert.strictEqual(restorePlan({ live: once.records, archived: REAL, contributors }).restored, 0);
    assert.strictEqual(backfillApprovers(once.records, { ownerId: 'owner', ownerName: 'XYIAN' }).changed, REAL.length, 'the approver is filled in at boot');
});
test('swapping two of the first four keys can be seen from the public credits alone', () => {
    const credits = creditedNames(REAL, read('seeds', 'knowledge.json'));
    const nameOf = Object.fromEntries(['c1', 'c2', 'c3', 'c4'].map((key) => [key, [...new Set(credits.filter((e) => e.key === key).flatMap((e) => e.any))]]));
    for (const [key, names] of Object.entries(nameOf)) assert.strictEqual(names.length, 1, `${key} is credited to one username`);
    assert.strictEqual(new Set(Object.values(nameOf).flat()).size, 4);
});

console.log(`\n${passed} passed${process.exitCode ? ', with FAILURES' : ''}`);
