'use strict';

// Drives the REAL bot.js for `!yearawards` and the line in `!achievements`. Run:
//   node xyian-bot-project/test/year-awards.bot.test.js
// The login is a no-op and state lives in memory. The rules and the post itself are in year-awards.test.js.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const { Client } = require('discord.js');
const stateStore = require('../lib/state-store');

const files = { 'year-awards': { year: 2026, counted: 'x', posted: 'p1', awards: { 'top-chatter': [{ place: 2, id: 'ana', number: 200 }] } } };
stateStore.saveState = (name, value) => { files[name] = value; return true; };
stateStore.loadState = (name, defaults) => files[name] || defaults;
let client;
Client.prototype.login = async function () { client = this; return 'test'; };
require('../lib/home-server').id = 'g';
require('../lib/my-year').END = 0;
for (const k of ['log', 'warn']) console[k] = ((real) => (...a) => (/✓|✗|passed/.test(a[0]) ? real(...a) : undefined))(console[k]);
require('../bot.js');

const DEBUG = '1424329611969433703';
async function say(id, content, channelId = DEBUG) {
    const said = [], channel = { id: channelId, name: 'x', type: 0, send: async (p) => { said.push(p); } };
    const author = { id, username: id, bot: false, displayAvatarURL: () => 'https://cdn.discordapp.com/a.webp' };
    const m = { id: '1', content, author, member: null, guildId: 'g', guild: { id: 'g' }, channel, channelId, mentions: { users: new Map() }, attachments: new Map(), createdTimestamp: Date.now(), reply: async (p) => { said.push(p); } };
    m.mentions.users.first = () => undefined;
    for (const fn of client.listeners('messageCreate')) await fn(m);
    return said.map((p) => (typeof p === 'string' ? p : p.content || JSON.stringify(p.embeds[0].data || p.embeds[0])));
}
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('only the owner', async () => assert.match((await say('ana', '!yearawards'))[0], /owner/i));
test('only in #debug-logs, because it shows the winners', async () => assert.match((await say('owner', '!yearawards', 'chat'))[0], /only works in <#/));
test('the owner gets an answer, and what is posted is not counted again', async () => assert.match((await say('owner', '!yearawards post'))[0], /posted already/));
test('`!achievements` shows a winner their award, and nobody else a line', async () => {
    assert.match((await say('ana', '!achievements'))[0], /Year awards.*🥈 Top Chatter 2026/);
    assert.ok(!/Year awards/.test((await say('ben', '!achievements'))[0]));
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) { try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message}`); } }
    console.log(`\n${tests.length - failed}/${tests.length} passed`);
    process.exit(failed ? 1 : 0);
})();
