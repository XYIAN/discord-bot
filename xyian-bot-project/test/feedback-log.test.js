// Ratings are saved with the name of who rated, on the bot's private storage only.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { addRating } = require('../lib/feedback-log');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const now = new Date('2026-12-24T05:00:00Z');
const user = { id: '1001', username: 'somebody', globalName: 'Some Body', avatar: 'x' };
const rating = (more) => ({ question: 'q', answer: 'a', emoji: '👍', user, now, ...more });

test('a rating keeps the question, the start of the answer, the emoji and who pressed it, and nothing else', () => {
    assert.deepStrictEqual(addRating([], rating({ answer: 'x'.repeat(300) })),
        [{ question: 'q', answer: 'x'.repeat(200), emoji: '👍', userId: '1001', username: 'somebody', timestamp: '2026-12-24T05:00:00.000Z' }]);
});
test('ratings without a name, saved by v3.49.1 and v3.49.2, stay as they are', () => {
    const nameless = { question: 'p', answer: 'b', emoji: '👎', timestamp: 't' };
    const next = addRating([nameless], rating());
    assert.deepStrictEqual(next[0], nameless);
    assert.strictEqual(next[1].username, 'somebody');
});
test('a missing or damaged list starts a new one', () => {
    for (const broken of [undefined, null, {}, 'x']) assert.strictEqual(addRating(broken, rating()).length, 1);
});
test('only the newest 500 stay', () => {
    const full = Array.from({ length: 500 }, (_, i) => ({ question: String(i) }));
    const next = addRating(full, rating({ question: 'new' }));
    assert.strictEqual(next.length, 500);
    assert.strictEqual(next[0].question, '1');
    assert.strictEqual(next[499].question, 'new');
});
test('the bot hands over who pressed it, and takes no names out at the start', () => {
    const src = read('bot.js');
    assert.ok(src.includes("collector.on('collect', (reaction, user) => {\n            logFeedback(message.content, answer, reaction.emoji.name, user);"));
    assert.ok(!src.includes('withoutNames'));
});
test('the privacy page says that the name is saved', () => {
    const row = read('../legal/xy-elder-privacy.md').split('\n').find((l) => l.startsWith('| Rated answers'));
    assert.ok(/id and username of who rated/.test(row), row);
});
test('the list cannot get into the public repo', () => {
    const git = (...args) => spawnSync('git', args, { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
    if (git('rev-parse', '--is-inside-work-tree').status !== 0) return;         // a copy without git, as on Railway
    assert.strictEqual(git('check-ignore', '-q', 'data/feedback.json').status, 0, 'data/feedback.json has to be in .gitignore');
    assert.strictEqual(git('ls-files', 'data/feedback.json', 'seeds/feedback.json').stdout, '', 'and is not tracked');
});
test('!help links to both pages, and they exist', () => {
    const help = JSON.stringify(require('../lib/help').overview({ all: {}, mention: String, legalUrl: 'https://legal.example' }));
    assert.match(read('bot.js'), /overview\([^\n]*legalUrl: LEGAL_URL/);
    for (const page of ['xy-elder-privacy.md', 'xy-elder-terms.md']) {
        assert.ok(help.includes(`(https://legal.example/${page})`), page);
        assert.ok(fs.existsSync(path.join(__dirname, '..', '..', 'legal', page)), page);
    }
});

console.log(process.exitCode ? 'FAILED' : `All ${passed} tests passed.`);
