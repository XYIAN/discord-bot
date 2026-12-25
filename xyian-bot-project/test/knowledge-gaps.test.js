'use strict';

// The question in the daily reset. Run:
//   node xyian-bot-project/test/knowledge-gaps.test.js
//
// On 22 December 2026 the bot asked all of #general about "** coverage**", an
// internal field name. These run against the real data/knowledge.json, so a new
// helper note under `characters` cannot become a question either.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { findKnowledgeGaps, dailyQuestion, TEMPLATES } = require('../lib/knowledge-gaps');
const { KNOWLEDGE_CATEGORIES } = require('../lib/knowledge-categories');
const knowledge = require('../data/knowledge.json');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

const label = (key) => key.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const DAYS = Array.from({ length: 400 }, (_, i) => 20811 + i); // 24 December 2026 onwards

/** A copy of `base` after the real !approve code in bot.js has filed one answer. */
function approve(base, answer) {
    const bot = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8');
    const code = ['autoKey', 'applyApprovedToKnowledge'].map((name) => {
        const from = bot.indexOf(`function ${name}(`);
        assert.ok(from > -1, `bot.js no longer has ${name}()`);
        return bot.slice(from, bot.indexOf('\n}\n', from) + 3);
    }).join('\n');
    const copy = JSON.parse(JSON.stringify(base));
    const file = new Function('knowledge', 'KNOWLEDGE_CATEGORIES', `${code}\nreturn applyApprovedToKnowledge;`)(copy, KNOWLEDGE_CATEGORIES);
    const result = file({ by: 'a member', suggestionId: 1, ...answer });
    assert.ok(result.ok, result.error);
    return copy;
}
const hero = (over) => ({ rarity: 'epic', stat_boost: 'Star-up stat: not shown', skill_levels: { 1: 'a', 2: 'b', 3: 'c', 4: 'd' }, ...over });
const TWO = { custom_facts: [], characters: { enkidu: hero(), demon_king_atreus: hero({ aka: ['atreus', 'dk'] }) } };
const asked = (k) => [...new Set(DAYS.map((d) => dailyQuestion(k, d, '1')).filter(Boolean).map((q) => q.match(/\*\*(.*?)\*\*/)[1]))].sort();

console.log('knowledge-gaps');

test('against the real knowledge base, only real heroes are named', () => {
    // Written out here on purpose, not computed the way the module does it: a
    // hero has a rarity, and Demeter is the one hero known by name only.
    const heroes = new Set(Object.entries(knowledge.characters)
        .filter(([, v]) => v && typeof v === 'object' && v.rarity).map(([k]) => label(k)));
    heroes.add('Demeter');
    for (const gap of findKnowledgeGaps(knowledge)) {
        assert.ok(heroes.has(gap.hero), `"${gap.hero}" is not a hero`);
        assert.ok(gap.missing && !/undefined|null/.test(gap.missing), `no gap named for ${gap.hero}`);
    }
});

test('THE BUG: no question names a helper key, an empty label or a leading space', () => {
    const helpers = Object.entries(knowledge.characters)
        .filter(([k, v]) => typeof v === 'string' && k !== 'demeter').map(([k]) => k);
    assert.ok(helpers.includes('_coverage'), 'the key that caused the bug has moved; check this test still covers it');
    for (const day of DAYS) {
        const q = dailyQuestion(knowledge, day, '1');
        if (q === null) continue;
        for (const [, bold] of q.matchAll(/\*\*(.*?)\*\*/g)) {
            assert.ok(/^[A-Z]/.test(bold), `bold text "${bold}" does not start with a name`);
            assert.ok(!bold.includes('_'), `internal key in "${bold}"`);
            for (const key of [...helpers, 'blessings', 'tips']) {
                assert.notStrictEqual(bold.trim().toLowerCase(), key.replace(/_/g, ' ').trim(), `asked about ${key}`);
            }
        }
    }
});

test('a hero known by name only is asked about, for as long as the entry says so', () => {
    const text = "Demeter is named in a notice. Demeter's rarity, signature kit, stat boost and skill levels are NOT documented — say so.";
    assert.deepStrictEqual(findKnowledgeGaps({ characters: { demeter: text } }).map((g) => g.hero), ['Demeter']);
    assert.deepStrictEqual(findKnowledgeGaps({ characters: { demeter: 'Demeter is a Legendary hero.' } }), []);
});

test('a field that says "not shown" is a gap, a filled one is not', () => {
    const houYi = (stat, level4 = 'd') => ({ characters: { hou_yi: { rarity: 'rare', stat_boost: stat, skill_levels: { 1: 'a', 2: 'b', 3: 'c', 4: level4 } } } });
    assert.deepStrictEqual(findKnowledgeGaps(houYi('[All] ATK PWR +3% (at stars 1, 4, and 7)')), []);
    const [gap] = findKnowledgeGaps(houYi('Star-up stat: not shown — the hero was still locked.'));
    assert.strictEqual(gap.hero, 'Hou Yi');
    assert.match(gap.missing, /star-up stat/);
    assert.match(findKnowledgeGaps(houYi('[All] ATK', 'The new percentages are not documented.'))[0].missing, /skill numbers/);
});

test('THE LOOP: an approved answer ends the question, wherever it was filed', () => {
    const text = 'Enkidu star-up stat is [All] DMG to Bosses +5%';
    const filings = {
        'custom_facts, the default': { text },
        'characters enkidu': { text, category: 'characters', key: 'enkidu' },
        'characters with an automatic key': { text, category: 'characters' },
        'another category': { text, category: 'star_system' },
        opinions: { text, category: 'opinions' },
        'a screenshot candidate': { text, source: 'vision' },
        'a message that was saved for Arch AI': { text, source: 'message' },
        'an answer to something Arch AI did not know': { text: `What is the star-up stat of Enkidu? ${text}`, source: 'question' },
        'a hero named only by the key': { text: 'Star-up stat is [All] DMG to Bosses +5%', category: 'characters', key: 'enkidu' },
    };
    assert.deepStrictEqual(asked(TWO), ['Demon King Atreus', 'Enkidu']);
    for (const [how, answer] of Object.entries(filings)) {
        assert.deepStrictEqual(asked(approve(TWO, answer)), ['Demon King Atreus'], how);
    }
});

test('a nickname counts as a name, part of a word does not', () => {
    assert.deepStrictEqual(asked(approve(TWO, { text: "dk's shield is 60% of Max HP now" })), ['Enkidu']);
    assert.deepStrictEqual(asked(approve(TWO, { text: 'Enkidus and a DKNY bag' })), ['Demon King Atreus', 'Enkidu']);
});

test('!addfact and patch notes name heroes in passing and do not end a question', () => {
    for (const source of ['addfact', 'patch_notes', 'history_audit', 'screenshot', undefined]) {
        const k = { ...TWO, custom_facts: [{ text: 'Enkidu and Demon King Atreus are in the notice', source }] };
        assert.deepStrictEqual(asked(k), ['Demon King Atreus', 'Enkidu'], String(source));
    }
});

test('nothing real left means no question that day', () => {
    const complete = { rarity: 'epic', stat_boost: '[All] ATK', skill_levels: { 1: 'a', 2: 'b', 3: 'c', 4: 'd' } };
    for (const k of [undefined, {}, { characters: {} }, { blessings: {}, tips: {}, characters: { loki: complete, _coverage: 'Heroes: Loki', shards: 'Not documented.', broken: null } }]) {
        assert.strictEqual(dailyQuestion(k, 20811, '1'), null);
    }
});

test('every gap is asked once before one repeats (docs/PERSONA.md)', () => {
    const k = { characters: { alex: hero(), helix: hero(), mymu: hero() } };
    const firstThree = DAYS.slice(0, 3).map((d) => dailyQuestion(k, d, '1').match(/\*\*(.*?)\*\*/)[1]);
    assert.deepStrictEqual(firstThree.sort(), ['Alex', 'Helix', 'Mymu']);
});

test('each template names the hero and what is missing, and says where to answer', () => {
    for (const t of TEMPLATES) {
        const text = t({ hero: 'HERO', missing: 'the MISSING' });
        assert.ok(text.includes('**HERO**') && text.includes('the MISSING'), text);
    }
    const k = { characters: { alex: { rarity: 'rare', skill_levels: {} } } };
    assert.match(dailyQuestion(k, 1, '42'), /<#42>/);
    assert.match(dailyQuestion(k, 1, undefined), /#arch-ai/);
});

console.log(`${passed} passed`);
