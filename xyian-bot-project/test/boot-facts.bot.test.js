'use strict';

// What a boot does with the facts on the volume. Run:
//   node xyian-bot-project/test/boot-facts.bot.test.js
//
// Runs the REAL restoreCuratedFacts() from bot.js, on a volume in memory.
//
// THE BUG: facts were told apart by their first 60 characters. A repair meant for one
// Twinborn fact hit the other one and deleted it, a fact that opened like a topic never
// arrived, and every boot set 27 repairs back and applied them again.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const contributions = require('../lib/contributions');

const SEED = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seeds', 'knowledge.json'), 'utf8'));
const REPAIRS = SEED._custom_facts_repairs;

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

const source = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8');
const start = source.indexOf('function restoreCuratedFacts() {');
assert.ok(start > -1, 'bot.js no longer has restoreCuratedFacts()');
const code = source.slice(start, source.indexOf('\n}\n', start) + 3);

/** One boot of `volume` with this seed. Returns what is live afterwards, and what the boot did. */
function boot(volume, seed = SEED) {
    const out = { saves: 0, errors: [] };
    const deps = {
        path, SEEDS_DIR: 'seeds',
        fs: { existsSync: () => true, readFileSync: () => JSON.stringify(seed) },
        ...contributions,
        saveKnowledge: () => { out.saves++; },
        console: { log() {}, error: (line) => out.errors.push(line) },
    };
    const run = new Function(...Object.keys(deps), 'knowledge', `${code}\nconst changed = restoreCuratedFacts();\nreturn { knowledge, changed };`);
    return Object.assign(out, run(...Object.values(deps), JSON.parse(JSON.stringify(volume))));
}
const texts = (kb) => kb.custom_facts.map((f) => f.text);
const facts = (...list) => ({ custom_facts: list.map((text) => ({ text })) });
/** Boots `volume`: exactly `want` is live afterwards, and the next boot has nothing left to do. */
function settles(volume, seed = SEED, want = texts(seed)) {
    const first = boot(volume, seed);
    assert.deepStrictEqual(texts(first.knowledge).sort(), [...want].sort());
    const second = boot(first.knowledge, seed);
    assert.deepStrictEqual(second.knowledge, first.knowledge, 'the second boot changed the facts');
    assert.strictEqual(second.changed, 0, 'the second boot repaired or added something');
    assert.strictEqual(second.saves, 0, 'the second boot wrote the file');
    assert.deepStrictEqual(second.errors, first.errors);
    return first;
}
/** The real volume as it was before the last `n` repairs. */
function before(n) {
    const { _repairs, _custom_facts_repairs, ...volume } = JSON.parse(JSON.stringify(SEED));
    for (const r of REPAIRS.slice(REPAIRS.length - n).reverse()) {
        const fact = volume.custom_facts.find((f) => f.text === r.text);
        if (fact) fact.text = r.match_text;
        else volume.custom_facts.push({ text: r.match_text });        // two old facts became one
    }
    return volume;
}

console.log('boot-facts');

const TWINBORN = 'Twinborn runes are a new method of merging runes together and can be done from Legendary';
const RAW = `${TWINBORN} or higher. It costs a lot.`;
const UNLOCK = `${TWINBORN} rarity or higher. It unlocks after your first Mythic rune.`;
const COST = `${TWINBORN} or higher. It costs 40 shards.`;
const twinborn = { ...facts(UNLOCK, COST), _custom_facts_repairs: [{ match_text: RAW, text: COST }] };

test('THE TWO TWINBORN FACTS: a repair of one leaves the other alone', () => {
    settles(facts(UNLOCK, COST), twinborn);
    settles(facts(UNLOCK, RAW), twinborn);
    settles(facts(RAW), twinborn);
});

test('the volume the bug left behind gets its fact back', () => {
    assert.strictEqual(settles(facts(COST), twinborn).saves, 1);
});

test('a chain of repairs ends at the last text, whichever text the volume holds', () => {
    const open = 'The damage numbers of the Griffin bow as members measured them in the arena are';
    const seed = { ...facts(`${open} 30%.`), _custom_facts_repairs: [{ match_text: `${open} 10%.`, text: `${open} 20%.` }, { match_text: `${open} 20%.`, text: `${open} 30%.` }] };
    for (const held of [[10], [20], [30], [10, 20], [10, 30], [20, 30]]) {
        settles(facts(...held.map((n) => `${open} ${n}%.`)), seed);
    }
});

test('a repair of capitals, spacing or quotes alone arrives, once', () => {
    const [old, right] = ['Cleo\u2019s  skin costs 12\nskin cores in the SHOP.', "Cleo's skin costs 12 Skin Cores in the shop."];
    const seed = { ...facts(right, 'Other.'), _custom_facts_repairs: [{ match_text: old, text: right }] };
    assert.strictEqual(settles(facts(old, 'Other.'), seed).changed, 1);
    assert.strictEqual(settles(facts(right, 'Other.'), seed).saves, 0);
    settles(facts(old, right, 'Other.'), seed);
    settles(facts(old, 'Other.', old), seed);
});

test('an outdated fact that is live twice is corrected in one boot', () => {
    const seed = { ...facts('The bow does 20%.'), _custom_facts_repairs: [{ match_text: 'The bow does 10%.', text: 'The bow does 20%.' }] };
    settles(facts('The bow does 10%.', 'The bow does 10%.'), seed);
    settles(facts('The bow does 10%.', 'The bow does 20%.', 'The bow does 10%.'), seed);
});

test('the real seed: an up-to-date volume is not touched at all', () => {
    const r = settles(before(0));
    assert.strictEqual(r.changed, 0);
    assert.strictEqual(r.saves, 0);
});

test('the real seed: an old volume, from before each round of repairs, ends with every fact, once', () => {
    const rounds = REPAIRS.map((r, i) => i).filter((i) => i === 0 || REPAIRS[i].repaired_at !== REPAIRS[i - 1].repaired_at);
    for (const i of rounds) settles(before(REPAIRS.length - i));
});

test('the real seed: a missing fact is added, also when another text opens like it', () => {
    const volumeText = JSON.stringify(before(0)).toLowerCase();
    const alike = texts(SEED).filter((t) => volumeText.split(JSON.stringify(t.slice(0, 60)).slice(1, -1).toLowerCase()).length > 2);
    for (const lost of [texts(SEED)[0], ...alike]) {
        const volume = before(0);
        volume.custom_facts = volume.custom_facts.filter((f) => f.text !== lost);
        settles(volume);
    }
});

test('a brand-new volume holds the seed file as it is, repair lists included', () => {
    settles(SEED);
    // One on which the bug has already deleted a fact: the list in the live file still names its text.
    const lost = REPAIRS.find((r) => texts(SEED).includes(r.text)).text;
    settles({ ...SEED, custom_facts: SEED.custom_facts.filter((f) => f.text !== lost) });
});

test('a topic that opens like a fact does not keep the fact out, the same text does', () => {
    const open = 'Version 1.1.9 (in-game Notice captured 17 September 2026) fixed';
    const seed = facts(`${open} seven issues.`);
    const topics = { heroes: { phynx: `${open} his Bleed resistance.` } };
    settles({ ...facts(), ...topics }, seed);
    settles({ ...facts(), notes: { patch: `${open}  SEVEN issues.` } }, seed, []);
    settles(facts('Cleo\u2019s skin costs 12 cores.'), facts("Cleo's skin costs 12 cores."), ['Cleo\u2019s skin costs 12 cores.']);
});

test('somebody\'s own version of a fact stays, and #debug-logs hears that ours was held back', () => {
    const open = 'The best PvP set mixes three Griffin pieces with the Oracle ring, then';
    const seed = { ...facts(`${open} an old amulet.`), _custom_facts_repairs: [{ match_text: `${open} any amulet.`, text: `${open} an old amulet.` }] };
    const r = settles(facts(`${open} a NEW amulet.`), seed, [`${open} a NEW amulet.`]);
    assert.strictEqual(r.errors.length, 1);
    assert.match(r.errors[0], /The best PvP set mixes three Griffin/);
    assert.match(r.errors[0], /live fact #1 /);
    assert.doesNotMatch(r.errors[0], /NEW amulet/, 'the live text is not ours to post');
});

test('the number in that line is the one !removefact takes', () => {
    const open = 'The best PvP set mixes three Griffin pieces with the Oracle ring, then';
    const seed = { ...facts('Cleo has 2 skins.', 'Daily Sign-in gives gems.', `${open} an old amulet.`), _custom_facts_repairs: [{ match_text: 'Cleo has 1 skin.', text: 'Cleo has 2 skins.' }] };
    // The boot removes one fact in front of theirs and adds one behind it.
    const r = boot(facts('Cleo has 1 skin.', 'Cleo has 2 skins.', 'Only live.', `${open} a NEW amulet.`), seed);
    const number = Number(r.errors[0].match(/live fact #(\d+) /)[1]);
    assert.strictEqual(texts(r.knowledge)[number - 1], `${open} a NEW amulet.`);
    assert.strictEqual(texts(r.knowledge).length, 4);
});

test('added beside ours, not instead of it, a member\'s fact and ours both stay', () => {
    const open = 'Since 1.1.7 the damage stats show a breakdown by damage type, also for';
    const seed = { ...facts(`${open} Fire.`), _custom_facts_repairs: [{ match_text: `${open} fire damage.`, text: `${open} Fire.` }] };
    for (const ours of ['Fire.', 'fire damage.']) {                         // corrected before, or by this boot
        const r = settles(facts(`${open} ${ours}`, `${open} Dark.`), seed, [`${open} Fire.`, `${open} Dark.`]);
        assert.deepStrictEqual(r.errors, []);
    }
});

test('as before: a fact of ours that somebody removed comes back, and a live-only one is left alone', () => {
    const seed = facts('Cleo has 2 skins.', 'Daily Sign-in gives gems.');
    settles(facts('Daily Sign-in gives gems.', 'Only live.'), seed, ['Daily Sign-in gives gems.', 'Only live.', 'Cleo has 2 skins.']);
});

test('who added a fact, and when, survives its repair', () => {
    const volume = { custom_facts: [{ text: RAW, added_by: 'a member', added_at: '2026-07-29' }] };
    const [fact] = boot(volume, twinborn).knowledge.custom_facts;
    assert.deepStrictEqual(fact, { text: COST, added_by: 'a member', added_at: '2026-07-29' });
});

console.log(`${passed} passed`);
