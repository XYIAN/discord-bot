'use strict';

// scripts/send-sync-dm.js: it may only say "sent" when Discord took the message. Run:
//   node xyian-bot-project/test/send-sync-dm.test.js
// Nothing goes out: Discord is a stand-in, and so is the list of contributions.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const script = require('../scripts/send-sync-dm');

const archive = () => ({ records: [{ status: 'approved', contributor: 'c1', text: 'A fact' }], people: new Map([['c1', { id: 'id-1', by: 'ana' }]]), problem: null });
const answer = (status, body) => ({ ok: status < 300, status, json: async () => { if (body === undefined) throw new Error('no JSON'); return body; } });
/** Discord's answer to opening the chat, then to the message. Returns what the script said and what was asked. */
async function run(open, message, name = 'Ana') {
    const calls = [], said = [], answers = [open, message];
    const code = await script.main([name], { env: { DISCORD_TOKEN: 't' }, archive, log: (l) => said.push(l), fetch: async (url, options) => { calls.push({ url, ...options }); const a = answers.shift(); if (a instanceof Error) throw a; return a; } });
    return { code, calls, said: said.join('\n') };
}

test('taken: it says so, and pings nobody', async () => {
    const { code, calls, said } = await run(answer(200, { id: 'chat' }), answer(200, { id: 'm' }));
    assert.equal(code, 0); assert.match(said, /DM sent/);
    assert.match(calls[1].url, /\/channels\/chat\/messages$/);
    assert.deepEqual(JSON.parse(calls[1].body).allowed_mentions, { parse: [] });
});
test('closed private messages: it says that Discord refused, and never "sent"', async () => {
    const { code, said } = await run(answer(200, { id: 'chat' }), answer(403, { code: 50007, message: 'Cannot send messages to this user' }));
    assert.equal(code, 1); assert.doesNotMatch(said, /DM sent/); assert.match(said, /50007/); assert.match(said, /Nothing was sent/);
});
test('the chat cannot be opened: no message is tried', async () => {
    const { code, calls, said } = await run(answer(401, { code: 0, message: '401: Unauthorized' }));
    assert.equal(code, 1); assert.equal(calls.length, 1); assert.doesNotMatch(said, /DM sent/);
});
test('Discord breaks or does not answer after the message went out: it says that nobody knows', async () => {
    for (const end of [answer(502), new Error('socket hang up')]) {
        const { code, said } = await run(answer(200, { id: 'chat' }), end);
        assert.equal(code, 1); assert.doesNotMatch(said, /DM sent|Nothing was sent/); assert.match(said, /may have arrived/);
    }
});
test('somebody without a contribution gets nothing', async () => {
    const { code, calls } = await run(null, null, 'nobody');
    assert.equal(code, 1); assert.equal(calls.length, 0);
});
test('the example in the file names nobody', () => {
    const text = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'send-sync-dm.js'), 'utf8');
    for (const [, name] of text.matchAll(/send-sync-dm\.js +([^\s'"`]+)/g)) assert.equal(name, '<username>');
});
