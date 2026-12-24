// The model name and its settings live in lib/ai-model.js and nowhere else.
'use strict';
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const OpenAI = require('openai');
const { CHAT_MODEL, CLIENT_SETTINGS, chatSettings } = require('../lib/ai-model');
const { estimateCost } = require('../lib/usage');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('the settings are the ones gpt-6-luna accepts', () => {
    assert.deepStrictEqual(chatSettings(600), { model: CHAT_MODEL, max_completion_tokens: 600, temperature: 0.4, reasoning_effort: 'none', store: false });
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

test('the bot gives up on a request after two minutes at most', () => {
    assert.ok(CLIENT_SETTINGS.timeout * (CLIENT_SETTINGS.maxRetries + 1) <= 120000);
    assert.ok(read('bot.js').includes('new OpenAI({ apiKey: process.env.OPENAI_API_KEY, ...CLIENT_SETTINGS })'));
});

// Before 7.80.0 the library waited forever here: its time limit ended when the headers arrived.
(async () => {
    const name = 'an error answer that never ends runs into the time limit';
    const server = http.createServer((req, res) => { res.writeHead(429, { 'content-type': 'application/json' }); res.write('{'); });
    await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
    try {
        const client = new OpenAI({ apiKey: 'none', baseURL: `http://127.0.0.1:${server.address().port}`, timeout: 200, maxRetries: 0 });
        const call = client.chat.completions.create({ ...chatSettings(5), messages: [] }).then(() => 'answered', () => 'gave up');
        const late = new Promise((done) => { setTimeout(() => done('still waiting'), 3000).unref(); });
        assert.strictEqual(await Promise.race([call, late]), 'gave up');
        passed++;
        console.log(`  ✓ ${name}`);
    } catch (e) {
        console.error(`  ✗ ${name}\n    ${e.message}`);
        process.exitCode = 1;
    }
    server.closeAllConnections();
    server.close();
    console.log(`\n${passed} passed`);
})();
