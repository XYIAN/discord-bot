// The model name and its settings live in lib/ai-model.js and nowhere else.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { CHAT_MODEL, chatSettings } = require('../lib/ai-model');
const { estimateCost } = require('../lib/usage');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('the settings are the ones gpt-6-luna accepts', () => {
    assert.deepStrictEqual(chatSettings(600), { model: CHAT_MODEL, max_completion_tokens: 600, temperature: 0.4, reasoning_effort: 'none' });
    assert.ok(!('max_tokens' in chatSettings(600)), 'max_tokens is rejected by this model');
});
test('a missing token limit fails loudly instead of sending an unlimited call', () => {
    for (const bad of [undefined, 0, -1, '600', NaN]) assert.throws(() => chatSettings(bad));
});
test('the bot and both scripts take their settings from here, with no loose copy', () => {
    for (const [file, calls] of [['bot.js', 2], ['scripts/answer-check.js', 1], ['scripts/ask.js', 1]]) {
        const src = read(file);
        assert.strictEqual((src.match(/\.\.\.chatSettings\(\d+\)/g) || []).length, calls, `${file}: expected ${calls} call(s) using chatSettings()`);
        assert.ok(!/model:\s*['"]gpt-/.test(src), `${file} names a model itself`);
        assert.ok(!/\bmax_tokens:/.test(src), `${file} still sends max_tokens`);
        assert.strictEqual((src.match(/chat\.completions\.create\(/g) || []).length, calls, `${file}: a call that does not use chatSettings()`);
    }
});
test('the ledger can price it', () => {
    assert.strictEqual(typeof estimateCost(CHAT_MODEL, 1e6, 0), 'number', `lib/usage.js has no price for ${CHAT_MODEL}`);
    assert.strictEqual(estimateCost('gpt-6-luna', 1e6, 0), 0.10);
    assert.strictEqual(estimateCost('gpt-6-luna', 0, 1e6), 0.50);
    assert.strictEqual(estimateCost('gpt-6-luna', 1e6, 0, 1e6), 0.01);
});

console.log(`\n${passed} passed`);
