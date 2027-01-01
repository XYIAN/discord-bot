'use strict';

// Drives the REAL bot.js for the button "My 2026" under the New Year post. Run:
//   node xyian-bot-project/test/my-year.bot.test.js
// The login is a no-op, state lives in memory, and the drawing is a stand-in. The button is pressed the way Discord sends it, by its id alone.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const { Client } = require('discord.js');
const stateStore = require('../lib/state-store');
const apart = require('../lib/draw-apart');
const M = require('../lib/my-year');

M.END = Infinity;                                       // the tests go on after January
const forgotten = {};
require('../lib/forget-member').readList = (list) => list;
const numbers = [{ label: 'messages', number: 12 }];
stateStore.saveState = () => true;
stateStore.loadState = (name, defaults) => ({ 'year-cards': { year: 2026, members: { ana: numbers, owner: numbers } }, forgotten }[name] || defaults);
let client;
Client.prototype.login = async function () { client = this; return 'test'; };
require('../lib/home-server').id = 'g';
apart.drawApart = async () => Buffer.from('picture');
global.fetch = async () => new Response('face');
for (const k of ['log', 'warn']) console[k] = ((real) => (...a) => (/✓|✗|passed/.test(a[0]) ? real(...a) : undefined))(console[k]);
require('../bot.js');

async function press(id, customId, { guildId = 'g' } = {}) {
    const said = [], dms = [], user = { id, username: id, displayName: id, displayAvatarURL: () => 'https://cdn.discordapp.com/a.webp', send: async (p) => { dms.push(p); } };
    const i = { id: '1', customId, user, member: null, guildId, guild: { id: guildId }, channel: { id: 'c' }, channelId: 'c', isCommand: () => false, isChatInputCommand: () => false, isContextMenuCommand: () => false, isButton: () => true, isAutocomplete: () => false,
        async deferReply(p) { this.deferred = true; said.push(p); }, reply: async (p) => { said.push(p); }, editReply: async (p) => { said.push(p); }, followUp: async (p) => { said.push(p); } };
    for (const fn of client.listeners('interactionCreate')) await fn(i);
    return { said, dms };
}
const idOf = (row) => row.components[0].custom_id;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('the button on the post: the card, only for the one who tapped, and no private message', async () => {
    const { said, dms } = await press('ana', idOf(M.postRow()));
    assert.strictEqual(said[0].flags, 64); assert.strictEqual(said[1].files.length, 1); assert.match(said[1].content, /\*\*12\*\* messages/); assert.strictEqual(dms.length, 0);
});
test('the copy: one private message', async () => assert.strictEqual((await press('ana', idOf(M.copyRow()))).dms.length, 1));
test('the owner gets a card too', async () => assert.strictEqual((await press('owner', idOf(M.postRow()))).said[1].files.length, 1));
test('somebody who was forgotten gets no card', async () => {
    forgotten.ana = { at: new Date().toISOString() };
    assert.strictEqual((await press('ana', idOf(M.copyRow()))).dms.length, 0);
    delete forgotten.ana;
});
test('not in another server', async () => assert.strictEqual((await press('ana', idOf(M.postRow()), { guildId: 'other' })).said.length, 0));

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) { try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message}`); } }
    console.log(`\n${tests.length - failed}/${tests.length} passed`);
    process.exit(failed ? 1 : 0);
})();
