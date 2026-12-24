'use strict';

// What `!forget` finds and what it leaves, file by file. Run:
//   node xyian-bot-project/test/forget-member.test.js
//
// The first test reads the code: every file the bot writes must be in PLACES or in
// NO_MEMBER_DATA of lib/forget-member.js. If it fails for a new file, decide which: does it
// hold an id, a username or words of a member? Then it needs a place, and
// a sample in test/fixtures/forget-member.js.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const F = require('../lib/forget-member');
const { NAMELESS, restorePlan, saveProblem, mergeLedgers, mergeCustomFacts, backfillApprovers, contributorTotals } = require('../lib/contributions');
const { parseContributors } = require('../lib/contributors');
const { readLedger } = require('../lib/weekly-backup');
const { ID, ANA, BEN, CAL, vote, SAMPLES } = require('./fixtures/forget-member');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

const ana = { id: ANA, names: ['ana_name', 'ana_old'] };

// ── every file the bot writes ───────────────────────────────────────────────

const ROOT = path.join(__dirname, '..');
const sources = ['bot.js', ...fs.readdirSync(path.join(ROOT, 'lib')).filter((f) => f.endsWith('.js')).map((f) => `lib/${f}`)];

/** Writes that do not go through lib/state-store.js, by what stands in the call. */
const DIRECT = { USAGE_PATH: 'usage', KNOWLEDGE_PATH: 'knowledge', 'seed, target': 'knowledge', 'SUGGESTIONS_PATH, path.join(DATA_DIR, name)': 'suggestions' };

/** [file:line, store or null when nobody can tell] for every read and write of a state file. */
function stateFiles(read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8')) {
    const constants = {};
    for (const file of sources) for (const [, name, , value] of read(file).matchAll(/const ([A-Z_]+) = (['"])([a-z0-9-]+)\2/g)) constants[name] = value;
    const found = [];
    for (const file of sources.filter((f) => f !== 'lib/state-store.js')) {
        // Without the comments, but with their line breaks, so that the line numbers stay right.
        const code = read(file).replace(/^[ \t]*(?:\/\/|\*).*$/gm, '');
        const each = (pattern, storeOf) => { for (const m of code.matchAll(pattern)) { const store = storeOf(m); if (store !== undefined) found.push([`${file}:${code.slice(0, m.index).split('\n').length}`, store]); } };
        each(/(?:save|load)State\(\s*([^,()]+?)\s*,/g, ({ 1: arg, index }) => {
            const literal = /^(['"])([a-z0-9-]+)\1$/.exec(arg), constant = /([A-Z_]+)$/.exec(arg);
            if (literal) return literal[2];
            if (constant && constants[constant[1]]) return constants[constant[1]];
            // The two that save whatever they are given: savedThen() in bot.js and the desk of `!forget`, both only for PLACES.
            return arg === 'store' && /^(?:saveState\(store, content\)|saveState\(store, next\)\) return false;\n    change\(next\))/.test(code.slice(index)) ? undefined : null;
        });
        each(/savedThen\(\s*(['"])([a-z0-9-]+)\1/g, (m) => m[2]);
        each(/['"]data['"],\s*(['"])([a-z0-9-]+)\.json\1/g, (m) => m[2]);
        each(/\bfs(?:\.promises)?\.(?:writeFile|appendFile|copyFile|rename|createWriteStream|cp|open)(?:Sync)?\(\s*([^;]*)/g, ({ 1: args }) => DIRECT[Object.keys(DIRECT).find((k) => args.startsWith(k))] || null);
    }
    return found;
}
const known = (store) => F.STORES.includes(store) || Object.hasOwn(F.NO_MEMBER_DATA, store) || store === F.LIST_STORE;

test('EVERY FILE THE BOT WRITES is handled by !forget, or listed as holding nothing about a member', () => {
    const found = stateFiles();
    const stores = new Set(found.map(([, store]) => store));
    for (const store of ['achievements', 'suggestions', 'knowledge', 'picture-vote', 'server-records', 'usage', 'hero-vote', 'forgotten', 'feedback']) assert.ok(stores.has(store), `the search no longer finds ${store}`);
    const open = found.filter(([, store]) => !store || !known(store)).map(([where, store]) => `${where} ${store ? `writes or reads data/${store}.json` : 'uses a file, and it cannot be told which'}`);
    assert.deepStrictEqual(open, [], `not in lib/forget-member.js:\n    ${open.join('\n    ')}`);
});
test('the search does find a new file, however it is written', () => {
    const real = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const line of ["stateStore.saveState('new-thing', x);", "const NEW_STORE = 'new-thing';\nstateStore.saveState(NEW_STORE, x);", "const P2 = path.join(__dirname, 'data', 'new-thing.json');", 'stateStore.saveState(someName, x);', 'fs.writeFileSync(SOMEWHERE, x);', "stateStore.saveState(\n    'new-thing',\n    x,\n);", "fs.appendFileSync(path.join(DATA_DIR, 'log.txt'), x);"]) {
        const found = stateFiles((f) => (f === 'bot.js' ? `${real(f)}\n${line}\n` : real(f)));
        assert.strictEqual(found.filter(([, store]) => !store || !known(store)).length, 1, line);
    }
});
test('no file is in both lists, and every reason is a sentence', () => {
    for (const store of F.STORES) assert.ok(!Object.hasOwn(F.NO_MEMBER_DATA, store), store);
    for (const [store, why] of Object.entries(F.NO_MEMBER_DATA)) assert.ok(why.length > 15, store);
});

// ── one full set of files ───────────────────────────────────────────────────

const files = SAMPLES();
const cleaned = Object.fromEntries(F.STORES.map((store) => [store, F.clean(store, files[store], ana)]));
const counts = (found) => Object.fromEntries(found.map((p) => [p.store, Object.fromEntries(p.items.map((i) => [i.key, i.n]))]));

test('every place has a sample here', () => assert.deepStrictEqual(Object.keys(files).sort(), [...F.STORES].sort()));
test('what it finds, place by place', () => {
    assert.deepStrictEqual(counts(F.look(files, ana)), {
        achievements: { badges: 2, counts: 2, thanks: 2, perks: 1 },
        'monthly-award': { wins: 1 },
        suggestions: { accepted: 2, waiting: 1, down: 1, checked: 1, tags: 1, named: 2 },
        knowledge: { facts: 4, opinions: 1, named: 1 },
        'server-records': { board: 1, waiting: 1, old: 1, checked: 2 },
        'picture-vote': { ideas: 2, shown: 2, letters: 2, setups: 2, tags: 1, picks: 2, quiet: 1 },
        'welcome-dm-messages': { welcome: 1 }, 'access-notices': { notice: 1 }, feedback: { tags: 1 }, activity: { points: 1 },
    });
});
test('after cleaning only what stays on purpose is found, and the idea that is on a post', () => {
    assert.deepStrictEqual(counts(F.look(cleaned, ana)), { suggestions: { named: 1 }, knowledge: { named: 1 }, 'picture-vote': { ideas: 1, picks: 2, quiet: 1 } });
    for (const p of F.look(cleaned, ana)) for (const i of p.items) assert.strictEqual(Boolean(i.stays), i.key !== 'ideas', i.key);
});
test('neither the number nor a name is left anywhere else', () => {
    for (const store of F.STORES.filter((s) => s !== 'picture-vote')) assert.ok(!JSON.stringify(cleaned[store]).includes(ANA), store);
    const { open, quiet, past, ...rest } = cleaned['picture-vote'];
    assert.ok(!JSON.stringify([rest, past[1]]).includes(ANA));
    const names = JSON.stringify(cleaned).match(/ana_(?:name|old)(?!\w)/g);
    assert.strictEqual(names.length, 3, 'the text of suggestion 5, and the repair list with two texts');
});
test('a corner of a known file that this does not know is noticed, and what stays on purpose is not', () => {
    for (const store of F.STORES) for (const data of [files[store], cleaned[store]]) assert.strictEqual(F.hasStray(store, data, ana), false, store);
    assert.ok(F.hasStray('picture-vote', { ...files['picture-vote'], likes: { [ANA]: 1 } }, ana));
    assert.ok(F.hasStray('picture-vote', { ...files['picture-vote'], open: [vote('z', { firstClick: ANA })] }, ana));
    assert.ok(F.hasStray('server-records', { entries: [{ id: 9, userId: BEN, witness: [ANA] }] }, ana));
    assert.ok(F.hasStray('achievements', { ...files.achievements, gifts: { [`${ANA}>${BEN}`]: 1 } }, ana));
});
test('looking and cleaning change nothing they were given', () => assert.deepStrictEqual(files, SAMPLES()));
test('cleaning twice changes nothing the second time, and gives back the very same object', () => {
    for (const store of F.STORES) assert.strictEqual(F.clean(store, cleaned[store], ana), cleaned[store], store);
});
test('somebody nothing is saved about: nothing is found and nothing changes', () => {
    const dee = { id: ID(4), names: ['dee_name'] };
    assert.deepStrictEqual(F.look(files, dee), []);
    for (const store of F.STORES) assert.strictEqual(F.clean(store, files[store], dee), files[store], store);
});
test('what belongs to others comes out as it went in', () => {
    const a = cleaned.achievements, before = files.achievements;
    assert.deepStrictEqual(a.tracks.community.users, { [BEN]: before.tracks.community.users[BEN] });
    assert.deepStrictEqual([a.perkUse, a.thanksToday['2026-12-23'], a.rebuiltAt], [{ [BEN]: { cheer: '2026-12-21' } }, [`${BEN}>${CAL}`], before.rebuiltAt]);
    assert.deepStrictEqual(cleaned['monthly-award'].months['2026-11'], files['monthly-award'].months['2026-11']);
    assert.deepStrictEqual(cleaned.knowledge.runes.fire, files.knowledge.runes.fire);
    assert.deepStrictEqual(cleaned.knowledge.custom_facts.slice(1), files.knowledge.custom_facts.slice(1), 'also a name that only starts the same');
    assert.deepStrictEqual(cleaned['picture-vote'].open[0].ballots[BEN], files['picture-vote'].open[0].ballots[BEN]);
    assert.deepStrictEqual(cleaned['picture-vote'].open[0].letters[BEN], files['picture-vote'].open[0].letters[BEN]);
    assert.deepStrictEqual(cleaned['picture-vote'].drafts, [files['picture-vote'].drafts[1]]);
});

// ── single places ───────────────────────────────────────────────────────────

test('a month they won stays settled, or the bot would award it again', () => {
    assert.deepStrictEqual(cleaned['monthly-award'].months['2026-10'], { userId: null, at: 'a' });
    assert.strictEqual(Object.keys(cleaned['monthly-award'].months).length, 3);
});
test('the ledger: accepted facts stay without the name, other words go, and no record is lost', () => {
    const [accepted, waiting, down, bens, , archived] = cleaned.suggestions;
    assert.deepStrictEqual(accepted, { id: 1, text: 'accepted one', by: NAMELESS, at: '2026-03-01T00:00:00.000Z', status: 'approved', reviewed_by: 'cal_name', approvedBy: CAL, approvedByName: 'cal_name' });
    assert.deepStrictEqual(waiting, { id: 2, text: '', by: NAMELESS, at: '2026-03-02T00:00:00.000Z', status: 'rejected' });
    assert.deepStrictEqual(down, { id: 3, text: '', by: NAMELESS, at: '2026-03-03T00:00:00.000Z', status: 'rejected' });
    assert.deepStrictEqual([bens.by, bens.userId, bens.reviewed_by, bens.approvedBy, bens.approvedByName, bens.edited_by], ['ben_name', BEN, 'an official', 'removed', 'an official', 'an official (at approval)']);
    assert.strictEqual(archived.archiveId, 60);
    assert.strictEqual(saveProblem(readLedger(JSON.stringify(files.suggestions)), cleaned.suggestions), null, 'the guard against a ledger that lost records');
    assert.deepStrictEqual(contributorTotals(cleaned.suggestions).map((c) => c.by), ['ben_name'], 'no rank is counted from them');
});
test('the boot does not write the owner into an approval that somebody forgotten gave', () => {
    const { records } = backfillApprovers(cleaned.suggestions, { ownerId: 'owner', ownerName: 'XYIAN' });
    assert.deepStrictEqual([records[3].approvedBy, records[3].approvedByName], ['removed', 'an official']);
});
test('facts keep their words, and "(via suggestion)"', () => {
    const { runes, game_modes: modes, privilege_cards: cards, custom_facts: facts, opinions } = cleaned.knowledge;
    assert.deepStrictEqual(runes.frost, { text: 'cold', added_by: `${NAMELESS} (via suggestion)`, added_at: '2026-03-01' });
    assert.deepStrictEqual([modes.arena.all_star_added_by, cards.community_added_by, facts[0].added_by, opinions[0].added_by], Array(4).fill(NAMELESS));
    assert.strictEqual(facts[0].text, 'fact of ana');
});
test('a name in the words of a fact is pointed out with its place, and never changed', () => {
    const [{ items }] = F.look({ knowledge: files.knowledge }, ana);
    assert.match(items.find((i) => i.key === 'named').text, /in the words of 1 entry \(fact 2\): change these by hand/);
    assert.strictEqual(cleaned.knowledge.custom_facts[1].text, 'thanks to Ana_Name for this');
    assert.deepStrictEqual(F.look({ knowledge: { x: { y: 'a tier list' } } }, { id: ANA, names: ['a', 'tie'] }), [], 'short names are ordinary words');
});
test('records: the board falls back, the numbers stay taken, and an official who left is only "an official"', () => {
    const { entries } = cleaned['server-records'];
    assert.deepStrictEqual(entries.filter((e) => e.status === 'deleted'), [2, 3, 4].map((id) => ({ id, type: id === 2 ? 'tower' : 'tide', status: 'deleted' })));
    const R = require('../lib/server-records');
    assert.strictEqual(R.currentRecord(cleaned['server-records'], 'tower').userId, BEN);
    assert.deepStrictEqual(R.recordsHeld(cleaned['server-records']), { [BEN]: { username: 'ben_name', count: 1 } });
    assert.strictEqual(R.submit(cleaned['server-records'], { typeId: 'tide', value: 2e12, userId: BEN, now: 1e12 }).entry.id, 6);
    assert.deepStrictEqual([entries[0].reviewedBy, entries[0].reviewedByName, entries[4].removedBy, entries[4].removedByName, entries[4].reviewedByName], [undefined, 'an official', undefined, 'an official', 'cal_name']);
    for (const make of [R.recordsEmbed, R.pendingEmbed]) assert.ok(!/undefined/.test(JSON.stringify(make(cleaned['server-records']))));
    assert.match(R.text.settled(entries[2]), /R3 is not waiting any more: it was deleted, with everything else about that member/);
    assert.match(R.text.settled(entries[0]), /approved by an official/);
});
test('an open vote: the pick still counts, the idea is gone, and no private message goes out any more', () => {
    const P = require('../lib/picture-vote');
    const [open] = cleaned['picture-vote'].open;
    assert.deepStrictEqual(open.ballots[ANA], { choice: 'other', at: 5, n: 1, hidden: true });
    assert.deepStrictEqual([P.tally(open).total, P.tally(open).ideas, open.by], [2, [], undefined]);
    assert.deepStrictEqual(P.lettersDue(open, 10), [BEN]);
    const mailing = P.createMailing(open, { url: 'u', channelId: '5', resultId: '6', quiet: [], now: 10 });
    assert.deepStrictEqual(mailing.left, [BEN], 'and not the result either');
    assert.deepStrictEqual(cleaned['picture-vote'].mailings[0], { id: 'm1', left: [BEN], voters: 3, sent: 1, refused: 1, failed: 0, at: 1 });
    assert.ok(cleaned['picture-vote'].quiet.includes(ANA), 'they asked for no messages, and that stays');
    assert.strictEqual(cleaned['picture-vote'].fixes[0].content, `✅ ${NAMELESS} started the run-off`);
});
test('a vote that shows who voted for what: the number leaves the closed ones', () => {
    assert.deepStrictEqual([cleaned['picture-vote'].past[1].who, cleaned['picture-vote'].trials[0].who], [[[BEN], [CAL]], [[], []]]);
    assert.strictEqual(cleaned['picture-vote'].past[1].total, 3, 'the votes still count');
});
test('…and one that was open at that time does not bring it back when it closes; a later one is their own doing', () => {
    const list = { [ANA]: { at: '2026-12-23T00:00:00.000Z' } }, before = Date.parse('2026-12-22T00:00:00Z'), later = Date.parse('2026-12-24T00:00:00Z');
    const state = { open: [], past: [{ id: 'x', startedAt: before, who: [[ANA, BEN]] }, { id: 'y', startedAt: later, who: [[ANA, BEN]] }], trials: [{ id: 'z', startedAt: before, who: [[ANA]] }] };
    assert.strictEqual(F.keepOutOfVotes(state, list), state, 'the same object: the desk goes on with it');
    assert.deepStrictEqual([state.past[0].who, state.past[1].who, state.trials[0].who], [[[BEN]], [[ANA, BEN]], [[]]]);
    assert.deepStrictEqual(F.keepOutOfVotes({ open: [], past: [] }, list), { open: [], past: [] });
});

// ── names ───────────────────────────────────────────────────────────────────

test('names: the current one and every one beside their id, but none that also stands beside somebody else', () => {
    const { names, shared } = F.knownNames(files, ANA, ['ana_now', null, undefined]);
    assert.deepStrictEqual([names.sort(), shared], [['ana_name', 'ana_now', 'ana_old'], []]);
    const twice = { ...files, activity: { [BEN]: { username: 'ana_old' } } };
    assert.deepStrictEqual(F.knownNames(twice, ANA), { names: ['ana_name'], shared: ['ana_old'] });
    assert.deepStrictEqual(F.knownNames(cleaned, ANA), { names: [], shared: [] }, 'and "a member" is nobody\'s name');
    assert.deepStrictEqual(F.knownNames({}, ANA, ['ana_name']), { names: ['ana_name'], shared: [] });
});
test('what stands in the public code is counted by key and by name', () => {
    const people = new Map([['c1', { id: ANA, by: 'ana_name' }], ['c2', { id: BEN, by: 'ben_name' }]]);
    const seeds = { knowledge: files.knowledge, suggestions: [{ contributor: 'c1' }, { contributor: 'c1' }, { contributor: 'c2' }] };
    assert.deepStrictEqual(F.inPublicCode(seeds, ana, people), { key: 'c1', facts: 5, suggestions: 2 });
    assert.deepStrictEqual(F.inPublicCode(seeds, { id: ID(4), names: [] }, people), { key: undefined, facts: 0, suggestions: 0 });
});

// ── gone means gone ─────────────────────────────────────────────────────────

const AT = '2026-12-23T12:00:00.000Z', T = Date.parse(AT);
test('the list: nothing of theirs counts, a thank-you to them gives no point, everybody else does', () => {
    const list = { [ANA]: { at: AT } };
    for (const evt of [{ type: 'message', userId: ANA, ts: T }, { type: 'aiQuestion', userId: ANA, ts: T }, { type: 'reaction', authorId: ANA, reactorId: BEN, ts: T }]) assert.strictEqual(F.countable(evt, list), null, evt.type);
    assert.deepStrictEqual(F.countable({ type: 'message', userId: BEN, ts: T, thankedUserId: ANA, thankedUsername: 'ana_name' }, list), { type: 'message', userId: BEN, ts: T, thankedUserId: null, thankedUsername: null });
    for (const evt of [{ type: 'message', userId: BEN, ts: T, thankedUserId: CAL }, { type: 'reaction', authorId: BEN, reactorId: ANA, ts: T }]) assert.strictEqual(F.countable(evt, list), evt);
    assert.strictEqual(F.countable({ type: 'message', userId: 'constructor', ts: T }, list).userId, 'constructor');
});
test('back: only what is newer counts, or a rebuild would bring everything back', () => {
    const list = { [ANA]: { at: AT, back: '2027-01-05T00:00:00.000Z' } }, back = Date.parse('2027-01-05T00:00:00Z');
    assert.deepStrictEqual([T - 1, T + 1, back - 1, back, back + 1].map((ts) => F.isOut(list, ANA, ts)), [true, true, true, false, false]);
    assert.deepStrictEqual([F.isOut(list, BEN, T), F.isOut(null, ANA, T), F.isOut([], ANA, T)], [false, false, false]);
});
const PEOPLE = `c1=${ANA}:ana_name, c2=${BEN}:ben_name`;
test('a lost ledger: the start brings the records back from seeds/, without them', () => {
    const archived = [{ id: 1, text: 'accepted one', contributor: 'c1', at: '2026-03-01T00:00:00.000Z', status: 'approved' }, { id: 4, text: 'one of ben', contributor: 'c2', at: '2026-03-04T00:00:00.000Z', status: 'approved' }];
    const contributors = parseContributors(PEOPLE), list = { [ANA]: { at: AT } };
    const plan = restorePlan({ live: [], archived, contributors });
    assert.strictEqual(plan.records[0].userId, ANA, 'the merge alone does bring them back');
    const kept = F.keepOut('suggestions', plan.records, list, contributors.people);
    assert.deepStrictEqual([kept[0].by, kept[0].userId, kept[0].text, kept[1].userId], [NAMELESS, undefined, 'accepted one', BEN]);
    const again = mergeLedgers(cleaned.suggestions, archived.map(({ contributor, ...r }) => ({ ...r, userId: ANA })));
    assert.strictEqual(again.restored, 0, 'and a cleaned record is known again, so it does not come twice');
});
test('facts from seeds/, or from a backup that was put back, lose the name again. What they send later keeps it', () => {
    const { people } = parseContributors(PEOPLE), list = { [ANA]: { at: AT } };
    const seed = { custom_facts: [{ text: 'fact of ana', added_by: 'ana_name', added_at: '2026-04-01' }, { text: 'a new one from the public code', added_by: 'ana_name' }] };
    const { knowledge } = mergeCustomFacts(cleaned.knowledge, seed);
    assert.strictEqual(knowledge.custom_facts.length, 4, 'the fact without a name is still known');
    assert.strictEqual(knowledge.custom_facts[3].added_by, 'ana_name');
    assert.strictEqual(F.keepOut('knowledge', knowledge, list, people).custom_facts[3].added_by, NAMELESS);
    const later = { custom_facts: [{ text: 'sent on Christmas Eve', added_by: 'ana_name', added_at: '2026-12-24' }] };
    assert.strictEqual(F.keepOut('knowledge', later, list, people), later);
    const mine = [{ id: 9, text: 'a new suggestion', by: 'ana_name', userId: ANA, at: '2026-12-24T00:00:00.000Z', status: 'pending' }];
    assert.strictEqual(F.keepOut('suggestions', mine, list, people), mine);
    assert.strictEqual(F.keepOut('knowledge', later, {}, people), later);
    const tagged = (at) => [{ id: 9, text: `ask <@${ANA}>`, by: 'ben_name', userId: BEN, at, status: 'pending' }];
    assert.strictEqual(F.keepOut('suggestions', tagged('2026-12-01T00:00:00.000Z'), list, people)[0].text, `ask ${NAMELESS}`);
    assert.strictEqual(F.keepOut('suggestions', tagged('2026-12-24T00:00:00.000Z'), list, people)[0].text, `ask <@${ANA}>`);
});
test('a deletion that was stopped halfway has the names on the list, and only that one', () => {
    assert.deepStrictEqual([F.isUnfinished({ [ANA]: { at: AT, names: ['ana_old'] } }), F.isUnfinished({ [ANA]: { at: AT } }), F.isUnfinished(null)], [true, false, false]);
    const kept = F.keepOut('knowledge', files.knowledge, { [ANA]: { at: AT, names: ['ana_old'] } });
    assert.strictEqual(kept.opinions[0].added_by, NAMELESS);
});
test('facts without a name do not make the boot distrust CONTRIBUTORS', () => {
    const archived = [{ id: 1, text: 'fact of ana', contributor: 'c1', at: 'x', status: 'approved' }];
    const args = { live: cleaned.suggestions, archived, contributors: parseContributors(PEOPLE) };
    assert.deepStrictEqual([...restorePlan({ ...args, knowledge: cleaned.knowledge }).wrong], []);
    assert.deepStrictEqual([...restorePlan({ ...args, knowledge: { custom_facts: [{ text: 'fact of ana', added_by: 'somebody_else' }] } }).wrong.keys()], ['c1'], 'a real contradiction still does');
});

// ── the answers ─────────────────────────────────────────────────────────────

const publicCode = { key: 'c1', facts: 5, suggestions: 2 };
const shown = (more = {}) => F.text.show({ who: ana, shared: [], found: F.look(files, ana), unread: [], strays: [], roles: { mine: ['Arch Adept'], ask: ['Arch Scholar'] }, memory: 1, publicCode, copies: [], entry: undefined, ...more }).join('\n');
const doneWith = (more = {}) => F.text.done({ before: F.look(files, ana), after: [], unread: [], failed: [], strays: [], listFailed: false, roles: { taken: [], failed: [], ask: [] }, memory: 0, shared: [], publicCode, copies: [], ...more }).join('\n');

test('the first answer: every place, what stays, what goes, and what is not reached', () => {
    const text = shown();
    for (const { title } of F.look(files, ana)) assert.ok(text.includes(`**${title}:**`), title);
    assert.match(text, /^🔎 \*\*Saved about ana\\_name\.\*\* Nothing was changed\.\n• \*\*Badges and counts:\*\* 2 badges and ranks, counts for 2 groups of channels \(812 messages, 40 active days\)/);
    assert.match(text, /won it for October 2026/);
    assert.match(text, /Found by the username alone \(ana\\_name, ana\\_old\), because no id is saved there: their name on 4 facts, their name on 1 opinion\./);
    assert.match(text, /which go too: \*\*Arch Adept\*\*\.\nRoles to look at yourself[^\n]*\*\*Arch Scholar\*\*/);
    assert.match(text, /\*\*Stays:\*\*[\s\S]*their pick in 2 open votes \(goes away when the vote closes, but one of them shows until then who voted for what\), their wish to get no messages about votes/);
    assert.match(text, /\*\*Not reached:\*\* posts in channels, private messages, logs, the weekly backups, and the public code on GitHub \(5 facts and 2 suggestions of theirs there\)\.\nTheir entry c1 in `CONTRIBUTORS`/);
    const nobody = shown({ who: { id: ANA, names: [] }, found: [], roles: { mine: [], ask: [] }, memory: 0, publicCode: { facts: 0, suggestions: 0 } });
    assert.match(nobody, /Saved about this account[\s\S]*Nothing that can be deleted[\s\S]*\*\*Not reached:\*\*[^\n]*nothing of theirs found there/);
});
test('the last answer comes from the two looks: what is still there is never called deleted', () => {
    const before = F.look(files, ana), after = F.look({ ...cleaned, suggestions: files.suggestions }, ana);
    const text = doneWith({ before, after, failed: ['suggestions'] });
    assert.match(text, /^⚠️ \*\*Not finished\.\*\* Type the same command again/);
    assert.match(text, /Could not be saved: `suggestions\.json`/);
    const [left, deleted] = [/\*\*Still there:\*\*\n([\s\S]*?)\n[^•]/, /\*\*Deleted:\*\*\n([\s\S]*?)\n[^•]/].map((r) => r.exec(text)[1]);
    assert.match(left, /Suggestions:\*\* 2 accepted, 1 waiting for a decision, 1 turned down/);
    assert.match(left, /Picture votes:\*\* 1 typed idea/);
    assert.ok(!/Suggestions/.test(deleted), deleted);
    assert.match(deleted, /Badges and counts[\s\S]*Facts and opinions/);
    for (const more of [{ failed: ['x'] }, { unread: ['x'] }, { strays: ['x'] }, { listFailed: true }, { after }]) assert.match(doneWith(more), /Not finished/, JSON.stringify(more).slice(0, 40));
    assert.match(doneWith(), /^🧹 \*\*Forgotten\.\*\* Checked again in the files\.[\s\S]*\*\*Not reached:\*\*/);
    assert.match(doneWith({ after: F.look({ knowledge: cleaned.knowledge }, ana) }), /Forgotten/, 'what stays on purpose does not keep it from being finished');
});
test('no answer has an id or a tag in it, and every page fits into a message', () => {
    const many = { ...files, suggestions: Array.from({ length: 900 }, (_, i) => ({ id: i, text: 'ana_name', by: 'ana_name', userId: ANA, at: 'x', status: 'approved' })) };
    const all = [shown(), shown({ found: F.look(many, ana), copies: Array(30).fill('suggestions.before-restore-1.json'), unread: ['feedback'], shared: ['ben_name'], strays: ['x'] }), doneWith({ after: F.look(files, ana), copies: ['a'], shared: ['b'] }),
        ...['usage', 'owner', 'bot', 'noAnswer', 'busy', 'notStarted', 'stopped', 'listBroken', 'back', 'notOut', 'backNotSaved'].map((k) => F.text[k]())];
    for (const text of all) {
        assert.ok(!/<@|\d{17,20}|undefined|NaN|null/.test(text), text);
        for (const page of F.pages(text.split('\n'))) assert.ok(page.length <= 1900, String(page.length));
    }
    assert.strictEqual(F.pages(['a', 'b']).join('|'), 'a\nb');
    assert.deepStrictEqual(F.pages(['x'.repeat(1500), 'y'.repeat(1500), 'z']).map((p) => p.length), [1500, 1502]);
});

console.log(`\n${passed} passed${process.exitCode ? ', with FAILURES' : ''}`);
