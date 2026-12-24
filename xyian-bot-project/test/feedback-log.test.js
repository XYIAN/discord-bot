// Ratings are saved without the name of who rated: legal/xy-elder-privacy.md says so.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { addRating, withoutNames } = require('../lib/feedback-log');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const now = new Date('2026-12-24T05:00:00Z');
const old = { question: 'q', answer: 'a', emoji: '👎', username: 'somebody', timestamp: 't' };

test('a rating keeps the question, the start of the answer and the emoji, and nothing else', () => {
    assert.deepStrictEqual(addRating([], { question: 'q', answer: 'x'.repeat(300), emoji: '👍', username: 'somebody', now }),
        [{ question: 'q', answer: 'x'.repeat(200), emoji: '👍', timestamp: '2026-12-24T05:00:00.000Z' }]);
});
test('names saved by older versions are taken out, and the rest stays', () => {
    assert.deepStrictEqual(withoutNames([old, { question: 'p' }]), [{ question: 'q', answer: 'a', emoji: '👎', timestamp: 't' }, { question: 'p' }]);
    assert.strictEqual(old.username, 'somebody', 'the list handed in is not changed');
    assert.ok(!JSON.stringify(addRating([old], { question: 'q', answer: 'a', emoji: '👍', now })).includes('somebody'));
});
test('a clean list comes back as it is, so nothing is written for nothing', () => {
    const clean = [{ question: 'p' }, null];
    assert.strictEqual(withoutNames(clean), clean);
    assert.deepStrictEqual(withoutNames(undefined), []);
});
test('only the newest 500 stay', () => {
    const full = Array.from({ length: 500 }, (_, i) => ({ question: String(i) }));
    const next = addRating(full, { question: 'new', answer: '', emoji: '👍', now });
    assert.strictEqual(next.length, 500);
    assert.strictEqual(next[0].question, '1');
    assert.strictEqual(next[499].question, 'new');
});
test('the bot hands over no name, and writes none into its log', () => {
    const src = read('bot.js');
    const collect = src.slice(src.indexOf("collector.on('collect'"), src.indexOf("collector.on('collect'") + 400);
    assert.ok(collect.includes('logFeedback(message.content, answer, reaction.emoji.name)'));
    assert.ok(!/user\.username/.test(collect));
});
test('!help links to both pages, and they exist', () => {
    const src = read('bot.js');
    for (const page of ['xy-elder-privacy.md', 'xy-elder-terms.md']) {
        assert.ok(src.includes('${LEGAL_URL}/' + page), page);
        assert.ok(fs.existsSync(path.join(__dirname, '..', '..', 'legal', page)), page);
    }
});

console.log(process.exitCode ? 'FAILED' : `All ${passed} tests passed.`);
