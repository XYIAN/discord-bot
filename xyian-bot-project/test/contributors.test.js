'use strict';

// Who the keys in the public ledger stand for, and when not to believe it. Run:
//   node xyian-bot-project/test/contributors.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const { parseContributors, wrongKeys, byKey } = require('../lib/contributors');

const ID = (n) => String(n).repeat(18);
const GOOD = `c1=${ID(1)}:ana_name, c2=${ID(2)}:ben.name`;

let passed = 0;
const test = (name, fn) => {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
};

test('one line, or one entry per line, reads the same', () => {
    for (const raw of [GOOD, GOOD.replace(', ', '\n'), `  ${GOOD.replace(', ', ',\n  ')},\n`]) {
        const { people, problem } = parseContributors(raw);
        assert.strictEqual(problem, null);
        assert.deepStrictEqual([...people], [['c1', { id: ID(1), by: 'ana_name' }], ['c2', { id: ID(2), by: 'ben.name' }]]);
    }
});
test('the line in the docs works in an .env file as it is written there, with every entry', () => {
    const doc = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ENV-AND-CHANNELS.md'), 'utf8');
    const section = doc.slice(doc.indexOf('### CONTRIBUTORS'), doc.indexOf('## Channel IDs'));
    let n = 0;
    const filled = section.match(/```\n([\s\S]*?)```/)[1].replace(/<Discord user id>:<username>/g, () => `${ID(++n)}:name_${n}`);
    const { people, problem } = parseContributors(dotenv.parse(filled).CONTRIBUTORS);
    assert.deepStrictEqual([problem, [...people.keys()]], [null, ['c1', 'c2']]);
    assert.ok(!/one entry per line works/i.test(section), 'an .env file keeps only the first line');
});
test('a missing variable is named as missing', () => {
    for (const raw of [undefined, '', '  ', ',']) assert.deepStrictEqual([parseContributors(raw).people.size, parseContributors(raw).problem], [0, 'CONTRIBUTORS is not set']);
});
test('one damaged entry makes the whole value unusable, and the message never shows an id', () => {
    const bad = {
        'in quotes': `"${GOOD}"`, 'JSON': JSON.stringify({ c1: { id: ID(1) } }), 'no username': `c1=${ID(1)}`, 'empty username': `c1=${ID(1)}:`, 'id cut short': `c1=${ID(1).slice(0, 12)}:ana_name`,
        'id too long': `c1=${ID(1)}${ID(1)}:ana_name`, 'a mention': `c1=<@${ID(1)}>:ana_name`, 'no comma': GOOD.replace(', ', ''), 'space inside': `c1 = ${ID(1)}:ana_name`, 'not a key': `ana=${ID(1)}:ana_name`,
        'c0': `c0=${ID(1)}:ana_name`, 'constructor': `constructor=${ID(1)}:ana_name`, 'second one wrong': `${GOOD}, c3=${ID(3)}`,
        'key twice': `${GOOD}, c1=${ID(3)}:cat_name`, 'id twice': `${GOOD}, c3=${ID(1)}:cat_name`, 'username twice': `${GOOD}, c3=${ID(3)}:ana_name`,
    };
    for (const [what, raw] of Object.entries(bad)) {
        const { people, problem } = parseContributors(raw);
        assert.strictEqual(people.size, 0, what);
        assert.match(problem, /^CONTRIBUTORS cannot be read: /, what);
        assert.ok(!/\d{5}/.test(problem) && !/_name/.test(problem), `${what}: ${problem}`);
    }
    assert.match(parseContributors(bad['second one wrong']).problem, /entry 3 of 3/);
    assert.match(parseContributors(bad['id twice']).problem, /c1 and c3 have the same id/);
});

const { people } = parseContributors(`${GOOD}, c3=${ID(3)}:cat_name`);
const wrong = (evidence) => [...wrongKeys(people, evidence)].map(([key]) => key);

test('nothing to compare with, or everything agrees: no key is wrong', () => {
    assert.deepStrictEqual(wrong(), []);
    assert.deepStrictEqual(wrong({ ids: [{ key: 'c1', any: [ID(1)] }], names: [{ key: 'c1', any: ['ana_name'] }], accounts: new Map([[ID(1), 'ana_name']]) }), []);
});
test('one contribution that the live ledger credits to another account is enough', () => {
    const ids = [{ key: 'c1', any: [ID(1)] }, { key: 'c1', any: [ID(9)] }];
    assert.deepStrictEqual(wrong({ ids }), ['c1']);
    assert.match(wrongKeys(people, { ids }).get('c1'), /another account in 1 of 2 records \(the others agree/);
});
test('the same text sent by two members counts for either of them', () => {
    assert.deepStrictEqual(wrong({ ids: [{ key: 'c1', any: [ID(9), ID(1)] }] }), []);
});
test('public credits: another name on every text is wrong, another name on some is not', () => {
    const other = { key: 'c2', any: ['ana_name'] };
    assert.deepStrictEqual(wrong({ names: [other] }), ['c2']);
    assert.deepStrictEqual(wrong({ names: [other, { key: 'c2', any: ['ben.name'] }] }), []);
});
test('who wrote the messages: another account for every one is wrong, for some is not', () => {
    const other = { key: 'c2', any: [ID(1)] };
    assert.deepStrictEqual(wrong({ authors: [other] }), ['c2']);
    assert.deepStrictEqual(wrong({ authors: [other, { key: 'c2', any: [ID(2)] }] }), []);
});
test('Discord: the username of another key, or no such account, is wrong; any other new name is a rename', () => {
    assert.deepStrictEqual(wrong({ accounts: new Map([[ID(1), 'ben.name'], [ID(2), 'ana_name']]) }), ['c1', 'c2']);
    assert.deepStrictEqual(wrong({ accounts: new Map([[ID(1), null]]) }), ['c1']);
    assert.deepStrictEqual(wrong({ accounts: new Map([[ID(1), 'ana_renamed']]) }), []);
});
test('keys sort by number, and a record without one comes last', () => {
    assert.deepStrictEqual(['no key', 'c10', 'c2', 'c1'].sort(byKey), ['c1', 'c2', 'c10', 'no key']);
});

console.log(`\n${passed} passed${process.exitCode ? ', with FAILURES' : ''}`);
