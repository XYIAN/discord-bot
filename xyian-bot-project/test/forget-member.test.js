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
const { ID, ANA, BEN, CAL, DAN, vote, SAMPLES } = require('./fixtures/forget-member');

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
        suggestions: { accepted: 3, waiting: 1, down: 1, saved: 1, checked: 1, loose: 1, checkedLoose: 1, tags: 1, named: 2 },
        knowledge: { facts: 5, opinions: 1, named: 1 },
        'server-records': { board: 1, waiting: 1, old: 1, checked: 2, tags: 1, named: 1 },
        'picture-vote': { ideas: 2, shown: 2, letters: 2, setups: 2, tags: 1, named: 1, picks: 2, quiet: 1 },
        'hero-vote': { picks: 1 },
        'picture-collect': { sent: 1, tries: 1, started: 1, named: 1 },
        'open-requests': { open: 1, closed: 1, put: 1, answered: 1 }, newcomers: { joined: 1, welcome: 1 }, 'trap-channel': { over: 1, decided: 1 }, quiz: { answers: 2, results: 2, counts: 1, news: 1 },
        giveaway: { entered: 2, won: 1, running: 1, started: 1, previews: 1, tags: 1, named: 1 }, 'open-questions': { named: 1 },
        'welcome-dm-messages': { welcome: 1 }, 'access-notices': { notice: 1 }, 'year-cards': { year: 1 }, 'year-awards': { awards: 2 }, feedback: { rated: 1, ratedLoose: 1, credits: 1, tags: 1, named: 1 }, activity: { points: 1 },
    });
});
test('after cleaning only what stays on purpose is found, and the idea that is on a post', () => {
    assert.deepStrictEqual(counts(F.look(cleaned, ana)), { suggestions: { named: 1 }, knowledge: { named: 1 }, 'server-records': { named: 1 }, 'picture-vote': { ideas: 1, named: 1, picks: 2, quiet: 1 }, 'picture-collect': { named: 1 }, giveaway: { named: 1 }, 'open-questions': { named: 1 }, feedback: { named: 1 } });
    for (const p of F.look(cleaned, ana)) for (const i of p.items) assert.strictEqual(Boolean(i.stays), i.key !== 'ideas', i.key);
});
test('neither the number nor a name is left anywhere else', () => {
    for (const store of F.STORES.filter((s) => s !== 'picture-vote')) assert.ok(!JSON.stringify(cleaned[store]).includes(ANA), store);
    const { open, quiet, past, ...rest } = cleaned['picture-vote'];
    assert.ok(!JSON.stringify([rest, past.slice(1)]).includes(ANA));
    const names = JSON.stringify(cleaned).match(/ana_(?:name|old)(?!\w)/g);
    assert.strictEqual(names.length, 9, 'the words of suggestion 5, of a record, of an idea, of the name of a picture, of a prize, of a question and of a rating, and the repair list with two texts');
});
test('a corner of a known file that this does not know is noticed, and what stays on purpose is not', () => {
    for (const store of F.STORES) for (const data of [files[store], cleaned[store]]) assert.strictEqual(F.hasStray(store, data, ana), false, store);
    assert.ok(F.hasStray('picture-vote', { ...files['picture-vote'], likes: { [ANA]: 1 } }, ana));
    assert.ok(F.hasStray('picture-vote', { ...files['picture-vote'], open: [vote('z', { firstClick: ANA })] }, ana));
    assert.ok(F.hasStray('server-records', { entries: [{ id: 9, userId: BEN, witness: [ANA] }] }, ana));
    assert.ok(F.hasStray('open-requests', { requests: [{ id: 'r9', userId: BEN, at: 1, seenBy: [ANA] }], posts: [] }, ana));
    assert.ok(F.hasStray('giveaway', { ...files.giveaway, all: [{ ...files.giveaway.all[0], invitedBy: { [BEN]: ANA } }] }, ana));
    assert.ok(F.hasStray('newcomers', { people: { [BEN]: { at: 1, invitedBy: ANA } }, weeks: {} }, ana));
    assert.ok(F.hasStray('trap-channel', { cases: [{ ...files['trap-channel'].cases[2], seenBy: [ANA] }] }, ana));
    assert.ok(F.hasStray('quiz', { ...files.quiz, hosts: { [ANA]: 1 } }, ana));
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
    assert.deepStrictEqual([a.perkUse, a.thanksToday['2026-12-23'], a.rebuiltAt], [{ [BEN]: { cheer: '2026-12-21' } }, [`${F.markOf(ANA, '')}>${BEN}`, `${BEN}>${CAL}`], before.rebuiltAt], 'the thank-you to Ben still counts for today');
    assert.deepStrictEqual(cleaned['monthly-award'].months['2026-11'], files['monthly-award'].months['2026-11']);
    assert.deepStrictEqual(cleaned.knowledge.runes.fire, files.knowledge.runes.fire);
    assert.deepStrictEqual(cleaned.knowledge.custom_facts.slice(1), files.knowledge.custom_facts.slice(1), 'also a name that only starts the same');
    assert.deepStrictEqual(cleaned['picture-vote'].open[0].ballots[BEN], files['picture-vote'].open[0].ballots[BEN]);
    assert.deepStrictEqual(cleaned['picture-vote'].open[0].letters[BEN], files['picture-vote'].open[0].letters[BEN]);
    assert.deepStrictEqual(cleaned['picture-vote'].drafts, [files['picture-vote'].drafts[1]]);
    const { collection } = cleaned['picture-collect'], was = files['picture-collect'].collection;
    assert.deepStrictEqual(collection, { ...was, by: null, tries: { [BEN]: 1 }, entries: [was.entries[1]] });
    assert.strictEqual(F.clean('picture-collect', { collection: null, chores: [] }, ana).collection, null);
    assert.deepStrictEqual(cleaned.feedback[0], { ...files.feedback[0], question: `is ${NAMELESS} right?` });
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
test('a message saved for Arch AI: hers leads nowhere any more, and one of Ben stays his, without who saved it', () => {
    const [hers, bens] = cleaned.suggestions.slice(8), [, was] = files.suggestions.slice(8);
    assert.deepStrictEqual(hers, { id: 9, text: 'what ana wrote in a channel', by: NAMELESS, at: '2026-03-09T00:00:00.000Z', status: 'approved', source: 'message', reviewed_by: 'cal_name' });
    const { savedBy: _, savedByName: __, ...rest } = was;
    assert.deepStrictEqual(bens, rest);
    assert.deepStrictEqual(F.knownNames({ suggestions: [{ id: 1, savedBy: ANA, savedByName: 'ana_third' }] }, ANA).names, ['ana_third'], 'a name that is only there is found');
});
test('a question with her name in it is pointed out with its number, and `!questions remove` takes it away', () => {
    const [{ items }] = F.look({ 'open-questions': files['open-questions'] }, ana);
    assert.deepStrictEqual(items.map((i) => [i.key, i.stays]), [['named', true]]);
    assert.match(items[0].text, /1 entry \(question 2\)/);
    assert.deepStrictEqual(cleaned['open-questions'], files['open-questions']);
});
test('the boot does not write the owner into an approval that somebody forgotten gave', () => {
    const { records } = backfillApprovers(cleaned.suggestions, { ownerId: 'owner', ownerName: 'XYIAN' });
    assert.deepStrictEqual([records[3].approvedBy, records[3].approvedByName], ['removed', 'an official']);
});
test('a suggestion with only a name loses it too, and the answer says that the name was all there was to go by', () => {
    const [, , , , , , loose, bens] = cleaned.suggestions;
    assert.deepStrictEqual(loose, { id: 7, text: '', by: NAMELESS, at: '2026-03-07T00:00:00.000Z', status: 'rejected' });
    assert.deepStrictEqual([bens.by, bens.userId, bens.reviewed_by, bens.reason], ['ben_name', BEN, 'an official', 'known already']);
    const [{ items }] = F.look({ suggestions: files.suggestions }, ana);
    assert.deepStrictEqual(items.filter((i) => i.byName).map((i) => i.text), ['1 suggestion with their name and no id (1 waiting for a decision)', 'their name on 1 suggestion as the official who checked or edited it']);
});
test('ratings: the rating stays without who gave it, and the AI\'s "(by …)" loses the name', () => {
    const [, rated, older, words] = cleaned.feedback;
    assert.deepStrictEqual(rated, { question: 'what is a rune?', answer: 'a rune', emoji: '👎', timestamp: '2026-12-02T00:00:00.000Z' });
    assert.deepStrictEqual(older, { question: 'an older rating', answer: 'without an id', emoji: '👍' });
    assert.deepStrictEqual(words, { question: 'what build does ana_name use?', answer: `Frost is best (by ${NAMELESS}). Fire too (by ben_name).`, emoji: '👍' }, 'a name in a sentence is not changed');
    const cut = F.clean('feedback', [{ question: 'x', answer: 'Frost (by ana_old' }, { question: 'x', answer: 'Frost (by ana_name2) (by the way)' }], ana);
    assert.deepStrictEqual(cut.map((r) => r.answer), [`Frost (by ${NAMELESS}`, 'Frost (by ana_name2) (by the way)'], 'the saved answer ends after 200 characters');
});
test('facts keep their words, and "(via suggestion)"', () => {
    const { runes, game_modes: modes, privilege_cards: cards, gold, custom_facts: facts, opinions } = cleaned.knowledge;
    assert.deepStrictEqual(runes.frost, { text: 'cold', added_by: `${NAMELESS} (via suggestion)`, added_at: '2026-03-01' });
    assert.deepStrictEqual([modes.arena.all_star_added_by, cards.community_added_by, gold.added_by_community, facts[0].added_by, opinions[0].added_by], Array(5).fill(NAMELESS));
    assert.strictEqual(facts[0].text, 'fact of ana');
});
test('THE REAL FACTS: whoever they credit, no field still has the name as a value after cleaning', () => {
    const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'seeds', 'knowledge.json'), 'utf8'));
    const texts = (value, key = '') => (typeof value === 'string' ? [[key, value]] : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => texts(v, k)) : []);
    const names = new Set(texts(real).filter(([key]) => key.includes('added_by')).map(([, name]) => name.replace(/ \(.*\)$/, '')));
    assert.ok(names.size > 1, 'the search no longer finds a credit');
    // By number: a failure must not print anybody's name.
    for (const [i, name] of [...names].entries()) assert.deepStrictEqual(texts(F.clean('knowledge', real, { id: ANA, names: [name] })).filter(([, text]) => text === name || text.startsWith(`${name} (`)).map(([key]) => key), [], `contributor ${i + 1}`);
});
test('a name in the words of a fact is pointed out with its place, and never changed', () => {
    const [{ items }] = F.look({ knowledge: files.knowledge }, ana);
    assert.match(items.find((i) => i.key === 'named').text, /their username is a word in 1 entry \(fact 2\): change by hand only what means this member/);
    assert.strictEqual(cleaned.knowledge.custom_facts[1].text, 'thanks to Ana_Name for this');
    assert.deepStrictEqual(F.look({ knowledge: { x: { y: 'a tier list' } } }, { id: ANA, names: ['a', 'tie'] }), [], 'short names are ordinary words');
});
test('…also in the reason on a record, in an idea and in a rating, each with where it is', () => {
    const where = Object.fromEntries(F.look(files, ana).map((p) => [p.store, (p.items.find((i) => i.key === 'named') || {}).text]));
    assert.match(where['server-records'], /1 entry \(R5\)/);
    assert.match(where['picture-vote'], /1 entry \(closed vote 2\)/);
    assert.match(where.feedback, /1 entry \(rating 4\)/);
    assert.strictEqual(cleaned['picture-vote'].past[1].ideas[0].text, 'ana_name for president');
});
test('giveaways: she is in none of them any more, and the draw of the others is as it was', () => {
    const G = require('../lib/giveaway'), { drafts, last, all: [open, hers, over, given] } = cleaned.giveaway, was = files.giveaway;
    assert.deepStrictEqual([last, drafts], [was.last, [was.drafts[1]]], 'her preview goes, and no number is used again');
    assert.deepStrictEqual(open, { ...was.all[0], entries: [BEN] });
    assert.deepStrictEqual([hers.by, hers.entries, over.entries, given.by, given.entries], [null, [BEN], [BEN], null, [BEN, CAL]]);
    assert.deepStrictEqual(over.rounds, [{ ...was.all[2].rounds[0], winners: [] }, was.all[2].rounds[1]], 'nobody moves up into her place, and Ben has still won');
    assert.deepStrictEqual(given.rounds, was.all[3].rounds);
    assert.strictEqual(over.prize, `a hat like the one of ${NAMELESS}`);
    assert.strictEqual(G.refusal(hers, { userId: ANA, roles: [] }), 'starter', 'she still cannot win the one that she started');
    const { items } = F.look({ giveaway: was }, ana)[0], text = (key) => items.find((i) => i.key === key).text;
    assert.deepStrictEqual(['entered', 'won', 'running', 'started', 'previews', 'named'].map(text), ['2 they entered', '1 they won', '1 they started that has no result yet', '1 they started that is over', '1 preview of theirs', 'their username is a word in 1 entry (#4): change by hand only what means this member']);
    assert.deepStrictEqual(items.filter((i) => i.official).map((i) => i.key), ['running', 'started']);
});
test('both answers say what somebody has to do about a giveaway: who has the prize, and that nobody else wins by itself', () => {
    const say = (data) => F.text.giveaways(F.look({ giveaway: { last: 9, drafts: [], all: data } }, ana)), [open, hers, over, given] = files.giveaway.all;
    assert.deepStrictEqual(say([open, given]), []);
    assert.deepStrictEqual(say([hers, over]), [
        '⚠️ They started giveaway #2, and its result is not out yet. Without their name it tells the winners to ask an official for the prize. Make sure that somebody has it.',
        '⚠️ They won giveaway #3. Nobody else gets that prize by itself. `!giveaway reroll 3` draws one more winner, up to 7 days after the draw.',
    ]);
    assert.deepStrictEqual(say([hers, { ...hers, n: 5 }, { ...hers, n: 6 }, over, { ...over, n: 8 }]), [
        '⚠️ They started giveaways #2, #5 and #6, and the results are not out yet. Without their name they tell the winners to ask an official for the prize. Make sure that somebody has it.',
        '⚠️ They won giveaways #3 and #8. Nobody else gets those prizes by itself. `!giveaway reroll 3` draws one more winner, up to 7 days after the draw.',
    ]);
    assert.deepStrictEqual(say([{ ...hers, test: true }, { ...over, test: true }]), [], 'a test has no prize');
    const base = { who: ana, shared: [], unread: [], strays: [], setups: 0, publicCode: F.inPublicCode({}, ana), copies: [] }, found = F.look({ giveaway: files.giveaway }, ana);
    for (const lines of [F.text.show({ ...base, found, roles: { mine: [], ask: [] }, memory: 0 }), F.text.done({ ...base, before: found, after: [], failed: [], listFailed: false, roles: { taken: [], failed: [], ask: [] }, memory: 0, posts: 0 })]) {
        assert.ok(/They started giveaway #2/.test(lines.join('\n')) && /They won giveaway #3/.test(lines.join('\n')), lines.join('\n'));
        assert.match(lines.join('\n'), /What they did as an official (?:stays|is still there), without the name/);
    }
});
test('requests for a guild role: theirs go, and the ones of the others stay as useful as they were', () => {
    const R = require('../lib/open-requests'), after = cleaned['open-requests'], before = files['open-requests'];
    const [, given, , onList] = before.requests, { by: _, ...answer } = given.closed, { by: __, ...waits } = onList;
    assert.deepStrictEqual(after.requests, [{ ...given, closed: answer }, waits]);
    assert.deepStrictEqual([after.day, after.adopted, R.waiting(after).map((r) => r.id)], [before.day, before.adopted, ['r4']]);
    assert.deepStrictEqual(after.posts.map((p) => R.isStale(after, p)), [true, true, true, true], 'every post with her name on it is written again');
    const [{ items }] = F.look({ 'open-requests': before }, ana);
    assert.deepStrictEqual(items.map((i) => i.text), ['1 waiting for an answer', '1 closed', '1 member they put on the list as an official', '1 that they answered as an official']);
});
test('a new member: the row goes, they stay in the numbers of their week, and the answer says what does not come any more', () => {
    const { people, weeks } = cleaned.newcomers, before = files.newcomers;
    assert.deepStrictEqual([Object.keys(people), weeks], [[BEN, CAL], { ...before.weeks, '2026-12-20': { joined: 1, wrote: 1, left: 0 } }]);
    const items = (more, id = ANA) => F.look({ newcomers: { ...before, people: { [id]: more } } }, ana).flatMap((p) => p.items.map((i) => i.text));
    assert.deepStrictEqual(items(before.people[ANA]), ['when they joined, and that they wrote something since (they stay in the numbers of that week, which have no names)', 'the rest of their welcome: the line in #cross-server, the private message']);
    assert.deepStrictEqual(items({ at: 1 }), ['when they joined, and that they have not written anything yet (they stay in the numbers of that week, which have no names)']);
    assert.deepStrictEqual(items({ at: 1, uncounted: true, todo: ['role', 'general'] }), ['when they joined', 'the rest of their welcome: the ArchAddict role, the post in #general']);
    assert.deepStrictEqual(items({ at: 1 }, BEN), []);
});
test('the trap channel: what is over goes, what they decided as an official stays without them, and nothing else changes', () => {
    const T = require('../lib/trap-channel'), [mine, decided, open] = files['trap-channel'].cases, { cases } = cleaned['trap-channel'];
    assert.deepStrictEqual(cases, T.withoutMember({ cases: [mine, decided, open] }, ANA).cases);
    assert.deepStrictEqual([cases[0].userId, cases[0].post, cases[1].userId, cases[1].end], [undefined, mine.post, CAL, { ...decided.end, by: 'removed' }], 'where their post is stays, until it is written again');
    assert.strictEqual(cases[2], open);
    const [{ items }] = F.look({ 'trap-channel': files['trap-channel'] }, ana);
    assert.deepStrictEqual(items.map((i) => i.text), ['1 case that is over', '1 case they decided as an official']);
});
test('the quiz: her answers, counts and new badges go, and in a closed one only how many she had right stays, so the places of the others are true', () => {
    const Q = require('../lib/quiz'), after = cleaned.quiz, before = files.quiz;
    assert.deepStrictEqual(after.open.map((r) => r.players), [{ [BEN]: before.open[0].players[BEN] }, {}]);
    assert.deepStrictEqual(after.past.map((p) => p.players), [[{ right: 2, all: true }, ...before.past[0].players.slice(1)], [before.past[1].players[0], { right: 1, all: true }]]);
    assert.deepStrictEqual([after.players, after.news], [{ [BEN]: before.players[BEN] }, [before.news[1]]]);
    assert.deepStrictEqual(after.open.map((r) => r.forgotten), [1, 1], 'a number, so that a win of the others still counts');
    const rest = ({ open, past, players, news, ...more }) => [more, open.map(({ forgotten, ...r }) => ({ ...r, players: 0 })), past.map((p) => ({ ...p, players: 0 }))];
    assert.deepStrictEqual(rest(after), rest(before), 'and nothing else changes');
    assert.deepStrictEqual(Q.standings(after.past[0]).map((s) => [s.place, s.right, s.n, s.ids]), [[1, 2, 1, []], [2, 1, 1, [BEN]], [3, 0, 1, [CAL]]]);
    const items = (quiz, who = ana) => F.look({ quiz }, who).flatMap((p) => p.items.map((i) => i.text));
    assert.deepStrictEqual(items(before), ['their answers in 2 open quizzes', 'how many questions they had right in 2 closed quizzes (the numbers stay, without who it was)', 'their counts (5 quizzes finished, 1 with every answer right, 2 won)', '1 new badge that has not been announced yet']);
    assert.deepStrictEqual(items({ ...before, open: before.open.slice(0, 1), past: before.past.slice(0, 1), players: {}, news: [] }), ['their answers in 1 open quiz', 'how many questions they had right in 1 closed quiz (the number stays, without who it was)']);
    assert.deepStrictEqual(items(before, { id: CAL, names: [] }), ['how many questions they had right in 1 closed quiz (the number stays, without who it was)']);
    assert.deepStrictEqual(F.knownNames({ quiz: before }, ANA).names.sort(), ['ana_name', 'ana_old']);
    for (const [part, name] of [['open', 'ana_name'], ['players', 'ana_name'], ['past', 'ana_old']]) assert.ok(F.knownNames({ quiz: { ...Q.emptyState(), [part]: before[part] } }, ANA).names.includes(name), part);
    const byHand = { open: before.open, past: [] }, clean = F.clean('quiz', byHand, ana);
    assert.deepStrictEqual([items(byHand), items(clean), F.hasStray('quiz', byHand, ana)], [['their answers in 2 open quizzes'], [], false], 'the bot starts with a file like that as well');
    assert.throws(() => F.look({ quiz: { open: {}, past: [] } }, ana), 'a damaged file is not one without her: the desk says that it cannot be read');
});
test('from before they were forgotten: that stays so when they are counted again, and without a date it is everything', () => {
    const at = '2026-12-23T00:00:00.000Z', t = Date.parse(at);
    for (const entry of [{ at }, { at, back: '2026-12-24T00:00:00.000Z' }]) assert.deepStrictEqual([t - 1, t, t + 1].map((ts) => F.isFromBefore({ [ANA]: entry }, ANA, ts)), [true, true, false]);
    assert.deepStrictEqual([F.isFromBefore({ [ANA]: {} }, ANA, t), F.isFromBefore({ [ANA]: { at } }, BEN, t), F.isFromBefore({}, ANA, t)], [true, false, false]);
});
test('a tag of them in the reason on somebody else\'s record goes, or the command could never finish', () => {
    assert.strictEqual(cleaned['server-records'].entries[4].reason, `${NAMELESS} was first, ana_name has a picture of it`);
    assert.strictEqual(cleaned['server-records'].entries[4].userId, BEN);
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
    assert.deepStrictEqual([cleaned['picture-vote'].past[2].who, cleaned['picture-vote'].trials[0].who], [[[BEN], [CAL]], [[], []]]);
    assert.strictEqual(cleaned['picture-vote'].past[2].total, 3, 'the votes still count');
});
test('…and one that was open at that time does not bring it back when it closes; a later one is their own doing', () => {
    const list = { [ANA]: { at: '2026-12-23T00:00:00.000Z' } }, before = Date.parse('2026-12-22T00:00:00Z'), later = Date.parse('2026-12-24T00:00:00Z');
    const state = { open: [], past: [{ id: 'x', startedAt: before, who: [[ANA, BEN]] }, { id: 'y', startedAt: later, who: [[ANA, BEN]] }], trials: [{ id: 'z', who: [[ANA], [BEN]] }] };
    assert.strictEqual(F.keepOutOfVotes(state, list), state, 'the same object: the desk goes on with it');
    assert.deepStrictEqual([state.past[0].who, state.past[1].who, state.trials[0].who], [[[BEN]], [[ANA, BEN]], [[], [BEN]]], 'a test vote does not say when it started, so it goes there in any case');
    assert.deepStrictEqual(F.keepOutOfVotes({ open: [], past: [] }, list), { open: [], past: [] });
});

// ── names ───────────────────────────────────────────────────────────────────

test('names: the current one and every one beside their id, but none that also stands beside somebody else', () => {
    const { names, shared } = F.knownNames(files, ANA, ['ana_now', null, undefined]);
    assert.deepStrictEqual([names.sort(), shared], [['ana_name', 'ana_now', 'ana_old'], []]);
    const twice = { ...files, activity: { [BEN]: { username: 'ana_old' } } };
    assert.deepStrictEqual(F.knownNames(twice, ANA), { names: ['ana_name'], shared: ['ana_old'], marks: [] });
    assert.deepStrictEqual(F.knownNames(cleaned, ANA), { names: [], shared: [], marks: [] }, 'and "a member" is nobody\'s name');
    assert.deepStrictEqual(F.knownNames({}, ANA, ['ana_name']), { names: ['ana_name'], shared: [], marks: [] });
    assert.deepStrictEqual(F.knownNames({ feedback: [{ userId: ANA, username: 'ana_rates' }] }, ANA).names, ['ana_rates']);
    assert.deepStrictEqual(F.knownNames({ suggestions: {}, feedback: 'x', 'server-records': { entries: 1 } }, ANA).names, [], 'files that are not what they should be');
});
test('a name from an earlier deletion is known again, but not when somebody else has it by now', () => {
    const marks = ['ana_name', 'ana_old'].map((n) => F.markOf(ANA, n)), them = { id: ANA, names: [], marks };
    assert.strictEqual(F.clean('knowledge', files.knowledge, them).opinions[0].added_by, NAMELESS);
    assert.deepStrictEqual(F.clean('knowledge', files.knowledge, { id: BEN, names: [], marks }), files.knowledge, 'the mark only fits this account');
    assert.deepStrictEqual(F.knownNames({ activity: { [BEN]: { username: 'ana_old' } } }, ANA, [], marks).marks, [marks[0]]);
});
test('a number is compared as a whole: one with a digit missing is not in the files', () => {
    assert.deepStrictEqual([F.holdsId(`"${ANA}"`, ANA), F.holdsId(`<@${ANA}>`, ANA), F.holdsId(`${ANA}>${BEN}`, BEN), F.holdsId(ANA, ANA.slice(1)), F.holdsId(ANA, ANA.slice(0, 9))], [true, true, true, false, false]);
    const typo = { id: ANA.slice(1), names: [] };
    assert.deepStrictEqual(F.look(files, typo), []);
    for (const store of F.STORES) assert.strictEqual(F.hasStray(store, files[store], typo), false, store);
});
test('what stands in the public code is counted by key and by name', () => {
    const people = new Map([['c1', { id: ANA, by: 'ana_name' }], ['c2', { id: BEN, by: 'ben_name' }]]);
    const seeds = { knowledge: files.knowledge, suggestions: [{ contributor: 'c1' }, { contributor: 'c1' }, { contributor: 'c2' }] };
    assert.deepStrictEqual(F.inPublicCode(seeds, ana, people), { key: 'c1', facts: 6, suggestions: 2 });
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
test('a thank-you FROM somebody on the list still counts for whoever was thanked, and says nothing about who gave it', () => {
    const list = { [ANA]: { at: AT } }, A = require('../lib/achievements');
    const TRACKS = { community: { name: 'Community', emoji: '', channels: { exclude: [] }, stats: ['msgs', 'days', 'replies', 'thanked', 'attachments'], achievements: [] } };
    const thanks = (userId, thankedUserId, hours, n) => ({ type: 'message', messageId: `m${n}`, userId, username: `${userId[0]}_name`, channelId: '77', parentId: null, ts: T + hours * 3600e3, isReply: true, repliedToUserId: thankedUserId, attachments: 1, thankedUserId, thankedUsername: 'x_name' });
    const events = [thanks(ANA, BEN, 0, 1), thanks(ANA, BEN, 1, 2), thanks(ANA, BEN, 48, 3), thanks(CAL, BEN, 0, 4), thanks(ANA, ANA, 0, 5)];
    const before = A.rebuild(null, TRACKS, events, AT), after = A.rebuild(null, TRACKS, events.map((e) => F.countable(e, list)).filter(Boolean), AT);
    assert.deepStrictEqual([before, after].map((s) => s.tracks.community.users[BEN].thanked), [3, 3], 'two from her, on two days, and one from Cal');
    assert.ok(!JSON.stringify(after).includes(ANA) && Object.values(after.thanksToday).flat().includes(`${F.markOf(ANA, '')}>${BEN}`));
    assert.deepStrictEqual(Object.keys(after.tracks.community.users).sort(), [BEN, CAL], 'nobody without a number is counted either');
    const again = F.countable(events[0], list);
    assert.deepStrictEqual(F.countable(again, list), again, 'a rebuild looks at what came in meanwhile twice');
    assert.strictEqual(F.countable(thanks(ANA, BEN, 0, 6), { ...list, [BEN]: { at: AT } }), null);
});
test('TWO on the list who thanked the same person on the same day: that person keeps both points, live and after a rebuild', () => {
    const list = { [ANA]: { at: AT }, [CAL]: { at: AT } }, A = require('../lib/achievements');
    const TRACKS = { community: { name: 'Community', emoji: '', channels: { exclude: [] }, stats: ['msgs', 'thanked'], achievements: [] } };
    const events = [ANA, CAL, ANA, CAL, ID(4)].map((userId, i) => ({ type: 'message', messageId: `m${i}`, userId, username: 'x', channelId: '77', parentId: null, ts: T + i * 60e3, isReply: true, repliedToUserId: BEN, attachments: 0, thankedUserId: BEN, thankedUsername: 'ben_name' }));
    const points = (s) => s.tracks.community.users[BEN].thanked, out = events.map((e) => F.countable(e, list));
    assert.strictEqual(points(A.rebuild(null, TRACKS, events, AT)), 3, 'one point for each of the three who thanked him');
    assert.strictEqual(points(A.rebuild(null, TRACKS, out, AT)), 3);
    // Thanked before they were forgotten, and once more on the same day after it: that is still one each.
    const live = events.slice(0, 2).reduce((s, e) => { A.applyMessage(s, TRACKS, e); return s; }, { tracks: {} });
    const state = [ANA, CAL].reduce((s, id) => F.clean('achievements', s, { id, names: [] }), live);
    for (const e of out.slice(2)) A.applyMessage(state, TRACKS, e);
    assert.strictEqual(points(state), 3);
    assert.ok(![ANA, CAL].some((id) => JSON.stringify([out, state]).includes(id)), 'and nothing says who they are');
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
    const kept = F.keepOut('suggestions', plan.records, list);
    assert.deepStrictEqual([kept[0].by, kept[0].userId, kept[0].text, kept[1].userId], [NAMELESS, undefined, 'accepted one', BEN]);
    const again = mergeLedgers(cleaned.suggestions, archived.map(({ contributor, ...r }) => ({ ...r, userId: ANA })));
    assert.strictEqual(again.restored, 0, 'and a cleaned record is known again, so it does not come twice');
});
test('facts from seeds/, or from a backup that was put back, lose the name again. What they send later keeps it', () => {
    const list = { [ANA]: F.doneEntry(ANA, { at: AT, names: ana.names }) };
    const seed = { custom_facts: [{ text: 'fact of ana', added_by: 'ana_name', added_at: '2026-04-01' }, { text: 'a new one from the public code', added_by: 'ana_name' }] };
    const { knowledge } = mergeCustomFacts(cleaned.knowledge, seed);
    assert.strictEqual(knowledge.custom_facts.length, 4, 'the fact without a name is still known');
    assert.strictEqual(knowledge.custom_facts[3].added_by, 'ana_name');
    assert.strictEqual(F.keepOut('knowledge', knowledge, list).custom_facts[3].added_by, NAMELESS);
    assert.deepStrictEqual(F.keepOut('knowledge', files.knowledge, list), cleaned.knowledge, 'every name she had, and nothing of the others');
    const later = { custom_facts: [{ text: 'sent on Christmas Eve', added_by: 'ana_name', added_at: '2026-12-24' }] };
    assert.strictEqual(F.keepOut('knowledge', later, list), later);
    const sameDay = { custom_facts: [{ text: 'shared an hour later', added_by: 'ana_name', added_at: AT.slice(0, 10) }] };
    assert.strictEqual(F.keepOut('knowledge', sameDay, list).custom_facts[0].added_by, NAMELESS, 'only the day is saved, so this one counts as from before: docs/FORGET-A-MEMBER.md says so');
    const mine = [{ id: 9, text: 'a new suggestion', by: 'ana_name', userId: ANA, at: '2026-12-24T00:00:00.000Z', status: 'pending' }];
    assert.strictEqual(F.keepOut('suggestions', mine, list), mine);
    assert.strictEqual(F.keepOut('knowledge', later, {}), later);
    const tagged = (at) => [{ id: 9, text: `ask <@${ANA}>`, by: 'ben_name', userId: BEN, at, status: 'pending' }];
    assert.strictEqual(F.keepOut('suggestions', tagged('2026-12-01T00:00:00.000Z'), list)[0].text, `ask ${NAMELESS}`);
    assert.strictEqual(F.keepOut('suggestions', tagged('2026-12-24T00:00:00.000Z'), list)[0].text, `ask <@${ANA}>`);
});
test('the list was repaired by hand: whoever is on it stays on it, and nothing that reads it breaks', () => {
    for (const nothing of [null, [], 7, 'x', undefined]) assert.strictEqual(F.readList(nothing), null, JSON.stringify(nothing));
    const good = { at: AT, marks: [F.markOf(ANA, 'ana_name')] }, list = F.readList({ [ANA]: null, [BEN]: 'x', [CAL]: { at: AT, names: null, marks: 'x' }, [ID(4)]: good });
    assert.deepStrictEqual(list, { [ANA]: {}, [BEN]: {}, [CAL]: { at: AT }, [ID(4)]: good });
    assert.ok([ANA, BEN, CAL].every((id) => F.isOut(list, id, T)));
    assert.strictEqual(F.isUnfinished(list), false);
    assert.ok(!JSON.stringify(F.keepOut('suggestions', files.suggestions, { [ANA]: list[ANA] })).includes(ANA));
    F.keepOut('knowledge', files.knowledge, list); F.keepOutOfVotes({ open: [], past: [{ id: 'x', startedAt: 1, who: [[ANA]] }] }, list);
});
test('a name that was left alone because somebody else has it too is left alone at every start as well', () => {
    const { names, shared } = F.knownNames({ activity: { [ANA]: { username: 'ana_now' }, [BEN]: { username: 'ana_name' } } }, ANA, ['ana_name']);
    assert.deepStrictEqual([names, shared], [['ana_now'], ['ana_name']]);
    const facts = { custom_facts: [{ text: 'a fact of ben', added_by: 'ana_name', added_at: '2026-11-20' }] };
    assert.strictEqual(F.keepOut('knowledge', facts, { [ANA]: F.doneEntry(ANA, { at: AT, names }) }), facts);
});
test('the list: once it is finished a name is only a mark on it, and marks from before stay', () => {
    const first = F.doneEntry(ANA, { at: AT, names: ['ana_name'], marks: [] });
    assert.deepStrictEqual(first, { at: AT, marks: [F.markOf(ANA, 'ana_name')] });
    assert.deepStrictEqual(F.doneEntry(ANA, { at: AT, names: ['ana_name', 'ana_old'], marks: first.marks }).marks, [F.markOf(ANA, 'ana_name'), F.markOf(ANA, 'ana_old')]);
    assert.deepStrictEqual(F.doneEntry(ANA, { at: AT }), { at: AT });
    assert.ok(!/ana_|1111/.test(first.marks.join()) && first.marks[0] !== F.markOf(BEN, 'ana_name'), 'the same name of another account has another mark');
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
const shown = (more = {}) => F.text.show({ who: ana, shared: [], found: F.look(files, ana), unread: [], strays: [], roles: { mine: ['Arch Adept'], ask: ['Arch Scholar'] }, memory: 1, setups: 0, publicCode, copies: [], entry: undefined, ...more }).join('\n');
const doneWith = (more = {}) => F.text.done({ who: ana, before: F.look(files, ana), after: [], unread: [], failed: [], strays: [], listFailed: false, roles: { taken: [], failed: [], ask: [] }, memory: 0, setups: 0, posts: 0, trapPosts: 0, shared: [], publicCode, copies: [], ...more }).join('\n');

test('the first answer: every place, what stays, what goes, and what is not reached', () => {
    const text = shown();
    for (const { title } of F.look(files, ana)) assert.ok(text.includes(`**${title}:**`), title);
    assert.match(text, /^🔎 \*\*Saved about ana\\_name\.\*\* Nothing was changed\.\n• \*\*Badges and counts:\*\* 2 badges and ranks, counts for 2 groups of channels \(812 messages, 40 active days\)/);
    assert.match(text, /won it for October 2026/);
    assert.match(text, /Found by the username alone \(ana\\_name, ana\\_old\), because no id is saved there: 1 suggestion with their name and no id \(1 waiting for a decision\), their name on 1 suggestion as the official who checked or edited it, their name on 5 facts, their name on 1 opinion, their name on 1 rating, their name as the source in 1 answer\./);
    assert.match(text, /which go too: \*\*Arch Adept\*\*\.\nRoles to look at yourself[^\n]*\*\*Arch Scholar\*\*/);
    assert.match(text, /\*\*Stays:\*\*[\s\S]*their pick in 2 open votes \(goes away when the vote closes, but one of them shows until then who voted for what\), their wish to get no messages about votes/);
    assert.match(text, /What they did as an official stays, without the name\./);
    assert.match(text, /\*\*Not reached:\*\* other posts in channels, the web pages of votes, private messages, logs, the weekly backups, and the public code on GitHub \(5 facts and 2 suggestions of theirs there; its changelog, docs and tests were not searched\)\.\nTheir entry c1 in `CONTRIBUTORS`/);
    const nobody = shown({ who: { id: ANA, names: [] }, found: [], roles: { mine: [], ask: [] }, memory: 0, publicCode: { facts: 0, suggestions: 0 } });
    assert.match(nobody, /Saved about this account[\s\S]*Nothing that can be deleted[\s\S]*\*\*Not reached:\*\*[^\n]*\(nothing of theirs in the facts and suggestions there; its changelog, docs and tests were not searched\)\./);
});
test('the last answer comes from the two looks: what is still there is never called deleted', () => {
    const before = F.look(files, ana), after = F.look({ ...cleaned, suggestions: files.suggestions }, ana);
    const text = doneWith({ before, after, failed: ['suggestions'] });
    assert.match(text, /^⚠️ \*\*Not finished\.\*\* Type the same command again/);
    assert.match(text, /Could not be saved: `suggestions\.json`/);
    const [left, deleted] = [/\*\*Still there:\*\*\n([\s\S]*?)\n[^•]/, /\*\*Deleted:\*\*\n([\s\S]*?)\n[^•]/].map((r) => r.exec(text)[1]);
    assert.match(left, /Suggestions:\*\* 3 accepted, 1 waiting for a decision, 1 turned down, 1 message of others that they saved for Arch AI/);
    assert.match(left, /Picture votes:\*\* 1 typed idea/);
    assert.ok(!/Suggestions/.test(deleted), deleted);
    assert.match(deleted, /Badges and counts[\s\S]*Facts and opinions/);
    for (const more of [{ failed: ['x'] }, { unread: ['x'] }, { strays: ['x'] }, { listFailed: true }, { after }]) assert.match(doneWith(more), /Not finished/, JSON.stringify(more).slice(0, 40));
    assert.match(doneWith(), /^🧹 \*\*Forgotten\.\*\* Checked again in the files\.[\s\S]*\*\*Not reached:\*\*/);
    assert.match(doneWith({ after: F.look({ knowledge: cleaned.knowledge }, ana) }), /Forgotten/, 'what stays on purpose does not keep it from being finished');
});
test('a picture of theirs in a setup that somebody else has open: both answers say that it cannot start any more', () => {
    const now = 9e12, draft = (id, by, at = now) => ({ id, by, at }), entry = (id, by, picked) => ({ id, by, picked });
    const with_ = (drafts, panels, entries = [entry('e1', ANA, 1), entry('e2', BEN, 2), entry('e3', ANA)]) => F.openSetups({ 'picture-vote': { drafts }, 'picture-collect': { collection: { entries, panels } } }, ANA, now);
    assert.strictEqual(with_([draft('d1', CAL), draft('d2', CAL)], [{ id: 'd1', entries: ['e1', 'e2'] }, { id: 'd2', entries: ['e2'] }]), 1);
    assert.strictEqual(with_([draft('d1', ANA), draft('d2', CAL, 0)], [{ id: 'd1', entries: ['e1'] }, { id: 'd2', entries: ['e1'] }, { id: 'gone', entries: ['e1'] }]), 0, 'her own one goes with her, the other two are over');
    assert.strictEqual(with_([draft('d1', CAL)], [{ id: 'd1', entries: ['e3'] }]), 0, 'that picture was taken out before, so this one cannot start anyway');
    for (const nothing of [{}, { 'picture-collect': { collection: null } }, { 'picture-collect': { collection: { entries: [], panels: [] } } }]) assert.strictEqual(F.openSetups(nothing, ANA, now), 0);
    for (const answer of [shown, doneWith]) {
        assert.match(answer({ setups: 1 }), /⚠️ A picture of theirs is in 1 open setup for a vote\. Without it that setup cannot start: `!picvote new` has to be typed again\./);
        assert.match(answer({ setups: 2 }), /in 2 open setups for a vote\. Without it those setups cannot start/);
        assert.ok(!/open setup/.test(answer({ setups: 0 })));
    }
});
test('an official: the last answer says as well that what they did is still there, and only when they did something', () => {
    const stays = /\*\*Deleted:\*\*\n(?:•[^\n]*\n)+(?:Facts[^\n]*\n)?What they did as an official is still there, without the name\.\n/;
    assert.match(doneWith(), stays);
    assert.match(doneWith({ before: F.look({ 'open-requests': files['open-requests'] }, ana) }), stays);
    const member = F.look({ newcomers: files.newcomers }, ana), all = F.look(files, ana);
    for (const more of [{ before: member }, { before: [] }, { before: all, after: all }]) assert.ok(!/did as an official/.test(doneWith(more)));
});
test('they wait for a guild role: the first answer says what happens to that, and only then', () => {
    const waits = /⚠️ They are waiting for a guild role right now\. Answer that first, or nobody sees it any more until they press ⚔️ again or an official types `!waiting @user`\./;
    assert.match(shown(), waits);
    const { requests, ...rest } = files['open-requests'], closed = { ...rest, requests: requests.filter((r) => r.id !== 'r3') };
    assert.ok(!waits.test(shown({ found: F.look({ 'open-requests': closed }, ana) })));
    assert.ok(!/as an official stays/.test(shown({ found: F.look({ newcomers: files.newcomers }, ana) })));
});
test('the trap channel: a case that nobody has decided yet, or whose post does not say so yet, is left alone and counts as not finished', () => {
    const [mine, , open] = files['trap-channel'].cases, { shown: _, ...closing } = mine, dan = { id: DAN, names: ['dan_name'] };
    for (const [data, who, key, text] of [[{ cases: [open] }, dan, 'open', '1 case that nobody has decided yet'], [{ cases: [closing] }, ana, 'closing', '1 case that is over, but its post does not say so yet']]) {
        assert.strictEqual(F.clean('trap-channel', data, who), data);
        assert.strictEqual(F.hasStray('trap-channel', data, who), false);
        const after = F.look({ 'trap-channel': data }, who);
        assert.deepStrictEqual(after[0].items.map((i) => [i.key, i.text, Boolean(i.stays)]), [[key, text, false]]);
        assert.match(doneWith({ before: after, after }), new RegExp(`^⚠️ \\*\\*Not finished[\\s\\S]*Still there:\\*\\*\\n• \\*\\*Trap channel:\\*\\* ${text}\\n`));
    }
    const tagged = { cases: [{ ...open, said: { text: `hi <@${ANA}>`, notes: [] } }] };
    assert.strictEqual(F.clean('trap-channel', tagged, ana).cases[0].said.text, `hi ${NAMELESS}`, 'a tag of them in what somebody else wrote');
    assert.deepStrictEqual(counts(F.look({ 'trap-channel': tagged }, ana)), { 'trap-channel': { tags: 1 } });
});
test('nobody has decided about them in the trap channel: both answers say to decide it first, and none says that it is deleted', () => {
    const decide = /⚠️ They wrote in the trap channel, and no official has decided about that yet\. This command does not touch that, and no mute either\. Decide it first, with the buttons under the post for the officials\. Then type `!forget @user real`\./;
    const found = F.look({ 'trap-channel': files['trap-channel'] }, { id: DAN, names: ['dan_name'] });
    const first = shown({ found, memory: 0 }), last = doneWith({ before: found, after: found });
    for (const answer of [first, last]) assert.match(answer, decide);
    assert.match(first, /• Nothing that can be deleted\./);
    assert.ok(!/deletes this/.test(first), first);
    assert.match(last, /^⚠️ \*\*Not finished/);
    assert.ok(!/\*\*Deleted:/.test(last), last);
    const more = shown({ found: [...F.look({ activity: files.activity }, ana), ...found] });
    assert.match(more, /Old activity points[\s\S]*deletes this[\s\S]*no official has decided/);
    assert.ok(!/nobody has decided/.test(more), 'it is not among what gets deleted');
    for (const answer of [shown(), doneWith()]) assert.ok(!decide.test(answer));
});
test('a post about the trap channel that could not be written again: said on its own', () => {
    assert.match(doneWith({ trapPosts: 2 }), /^🧹 \*\*Forgotten[\s\S]*⚠️ 2 posts about the trap channel could not be changed yet, so they may still show somebody who was forgotten\. The bot tries that again by itself\./);
    assert.ok(!/could not be changed yet/.test(doneWith()));
});
test('posts for the officials that Discord did not let the bot write again: said, with how many, and it is finished all the same', () => {
    assert.match(doneWith({ posts: 1 }), /^🧹 \*\*Forgotten[\s\S]*⚠️ 1 post about requests for a guild role could not be changed yet, so it may still show somebody who was forgotten\. The bot tries that again by itself\./);
    assert.match(doneWith({ posts: 3 }), /⚠️ 3 posts about requests for a guild role could not be changed yet, so they may still show somebody who was forgotten\./, 'they can be about somebody else: the bot does not know any more who was on them');
    assert.ok(!/could not be changed yet/.test(doneWith({ posts: 0 })));
});
test('a name too short to look for in texts: both answers say that nobody looked', () => {
    const who = { id: ANA, names: ['ana_name', 'tie'] };
    for (const text of [shown({ who }), doneWith({ who })]) assert.match(text, /A name with three letters or fewer \(tie\) is not looked for inside texts/);
    for (const text of [shown(), doneWith()]) assert.ok(!/three letters/.test(text));
});
test('what the answer says about the list is what is on it', () => {
    assert.match(doneWith(), /keeps a list with the number of their account, the date, and a code made from their username/);
    const half = doneWith({ failed: ['x'] });
    assert.match(half, /Until this is finished, the list it keeps for that has their username too/);
    assert.ok(!/a code made from/.test(half));
    assert.ok(!/has their username/.test(doneWith({ failed: ['x'], who: { id: ANA, names: [] } })));
});
test('the usage says when to type the number: for somebody who left, and for somebody whom a tag would tell', () => {
    assert.match(F.text.usage(), /use the number of their account instead of @user, and also for somebody who can read this channel: a tag pings them\.$/);
});
test('no answer has an id or a tag in it, and every page fits into a message', () => {
    const many = { ...files, suggestions: Array.from({ length: 900 }, (_, i) => ({ id: i, text: 'ana_name', by: 'ana_name', userId: ANA, at: 'x', status: 'approved' })) };
    const all = [shown(), shown({ found: F.look(many, ana), copies: Array(30).fill('suggestions.before-restore-1.json'), unread: ['feedback'], shared: ['ben_name'], strays: ['x'] }), doneWith({ after: F.look(files, ana), copies: ['a'], shared: ['b'] }),
        ...['usage', 'owner', 'bot', 'noAnswer', 'busy', 'notStarted', 'stopped', 'listBroken', 'listChanged', 'back', 'backNotYet', 'notOut', 'backNotSaved'].map((k) => F.text[k]()), F.text.unknown(['feedback']).join('\n')];
    for (const text of all) {
        assert.ok(!/<@|\d{17,20}|undefined|NaN|null/.test(text), text);
        for (const page of F.pages(text.split('\n'))) assert.ok(page.length <= 1900, String(page.length));
    }
    assert.strictEqual(F.pages(['a', 'b']).join('|'), 'a\nb');
    assert.deepStrictEqual(F.pages(['x'.repeat(1500), 'y'.repeat(1500), 'z']).map((p) => p.length), [1500, 1502]);
});

console.log(`\n${passed} passed${process.exitCode ? ', with FAILURES' : ''}`);
