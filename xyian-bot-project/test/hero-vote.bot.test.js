'use strict';

// Drives the REAL command handler in bot.js for `!herovote`. Run:
//   node xyian-bot-project/test/hero-vote.bot.test.js
//
// Same approach as thanks.bot.test.js: the login is a no-op, state lives in
// memory, and channels record what is sent. The vote itself is tested in
// hero-vote.test.js; this checks who may do what, and that bot.js is wired to it.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const { Client, Collection } = require('discord.js');
const stateStore = require('../lib/state-store');
const { helpAbout } = require('./fixtures/help');

const DEBUG = '1424329611969433703', VOTES = '1585131714437451866', GENERAL = 'general-id', RESET = '1419944149410648115';
const saved = {};
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };
stateStore.loadState = (name, defaults) => defaults;

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const quiet = {}; for (const k of ['log', 'warn']) { quiet[k] = console[k]; console[k] = () => {}; }
require('../lib/home-server').id = 'g';                 // the server these tests play in
require('../bot.js');
for (const k of ['log', 'warn']) console[k] = quiet[k];

const sent = [];
const asPayload = (p) => (typeof p === 'string' ? { content: p } : p);
const channelNamed = (id, name) => ({ id, name, type: 0, guildId: 'g', isThread: () => false,
    send: async (p) => { sent.push({ to: id, ...asPayload(p) }); return { id: String(sent.length) }; }, messages: { edit: async (m, p) => { edits.push(p); } } });
const edits = [];
const channels = { [DEBUG]: channelNamed(DEBUG, 'debug-logs'), [VOTES]: channelNamed(VOTES, 'community-votes'), [GENERAL]: channelNamed(GENERAL, 'general'), [RESET]: channelNamed(RESET, 'general') };
client.channels.fetch = async (id) => { if (!channels[id]) throw new Error('Unknown Channel'); return channels[id]; };

let id = 1;
async function say(from, text, { channel = GENERAL, held = [] } = {}) {
    sent.length = 0;
    const user = { id: from, username: `${from}_name`, bot: false, displayAvatarURL: () => 'https://example.com/a.png' };
    const member = { id: from, displayName: from, user, permissions: { has: () => false }, roles: { cache: new Collection(held.map((name) => [name, { id: name, name }])), add: async () => {} } };
    const guild = { id: 'g', channels: { cache: new Collection() }, members: { fetch: async () => member }, roles: { cache: new Collection() } };
    const message = {
        id: String(id++), author: user, member, guild, guildId: 'g', channel: channels[channel], content: text, createdTimestamp: Date.now(), webhookId: null, system: false, partial: false, reference: null,
        attachments: new Collection(), embeds: [], reactions: { cache: new Collection() }, mentions: { repliedUser: null, users: new Collection(), members: new Collection() },
        reply: async (p) => { sent.push({ to: channel, reply: true, ...asPayload(p) }); return { id: 'r' }; },
    };
    for (const fn of client.listeners('messageCreate')) await fn(message);
    return { reply: sent.find((p) => p.reply), log: sent.filter((p) => p.to === DEBUG), posts: sent.filter((p) => p.to === VOTES) };
}
const words = (list) => (list || []).flatMap((c) => [c.content, ...words(c.components)]).filter(Boolean).join('\n').split('\n');
const shown = (p) => words(p.components).join('\n');
const ADMIN = { held: ['XYIAN OFFICIAL'] };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('any member can look, also in #general', async () => {
    const { reply } = await say('ana', '!herovote');
    assert.match(reply.embeds[0].description, /no vote yet/);
});
test('a member is refused the rest, with a line in #debug-logs, and nothing changes', async () => {
    for (const word of ['on', 'off', 'preview', 'test', 'start', 'cancel', 'hide 123']) {
        const { reply, log, posts } = await say('ana', `!herovote ${word}`);
        assert.match(reply.content, /owner-only|needs \*\*XYIAN OFFICIAL\*\*/, word);
        assert.match(log[0].content, new RegExp(`Denied.*!herovote ${word}`));
        assert.strictEqual(posts.length, 0);
    }
    assert.strictEqual(saved['hero-vote'], undefined);
});
test('an admin can preview in #debug-logs and nowhere else, cannot turn it on, and start does nothing while it is off', async () => {
    assert.match((await say('ben', '!herovote preview', ADMIN)).reply.content, /only works in <#/);
    assert.match(shown((await say('ben', '!herovote preview', { ...ADMIN, channel: DEBUG })).reply), /Preview, nothing is posted[^]*⚔️ PvP[^]*\*\*Wukong\*\* · 0[^]*🏰 PvE/);
    assert.match((await say('ben', '!herovote on', ADMIN)).reply.content, /owner-only/);
    const { reply, posts } = await say('ben', '!herovote start', ADMIN);
    assert.match(reply.content, /is off/);
    assert.strictEqual(posts.length, 0);
});
test('the owner turns it on without posting; then an admin can start it, as one post in #community-votes, pinging nobody', async () => {
    const on = await say('owner', '!herovote on');
    assert.match(on.reply.content, /is \*\*on\*\*/);
    assert.strictEqual(on.posts.length, 0);
    assert.ok(saved['hero-vote'].enabledAt);
    const { reply, posts } = await say('ben', '!herovote start', ADMIN);
    assert.match(reply.content, /vote is open in <#1585131714437451866>/);
    assert.strictEqual(posts.length, 1);
    assert.ok(posts[0].enforceNonce && posts[0].nonce.length <= 25 && posts[0].allowedMentions.parse.length === 0 && !posts[0].allowedMentions.roles);
    assert.match((await say('ana', '!herovote')).reply.embeds[0].description, /Open now/);
});
test('a press on the post reaches the vote: bot.js passes on what starts with `hv:`', async () => {
    const answers = [], customId = `hv:${saved['hero-vote'].open.id.toString(36)}:pve:0`;
    const press = { customId, guildId: 'g', user: { id: 'ana' }, isButton: () => true, isModalSubmit: () => false, isChatInputCommand: () => false, isAutocomplete: () => false, isContextMenuCommand: () => false, isMessageContextMenuCommand: () => false, isCommand: () => false, reply: async (p) => { answers.push(p); } };
    for (const fn of client.listeners('interactionCreate')) await fn(press);
    assert.match(answers[0].content, /🏰 PvE: your pick is \*\*Gilgamesh\*\*/);
    assert.ok(saved['hero-vote'].open.ballots.ana);
    for (let i = 0; i < 10; i++) await new Promise(setImmediate);
    assert.match(shown(edits.at(-1)), /\*\*Gilgamesh\*\* · 1/);
});
test('the daily reset in #general mentions the open vote', async () => {
    await say('ben', '!reset', { ...ADMIN, channel: DEBUG });
    const post = sent.find((p) => p.to === RESET).embeds[0].data;
    assert.match(post.description, /🗳️ \*\*Hero vote:\*\* open until <t:\d+:D>\. Vote for the best PvP and PvE hero in <#1585131714437451866>\./);
});
test('the vote only ever writes its own file, never the knowledge base', () => {
    assert.deepStrictEqual(Object.keys(saved).filter((name) => /vote|knowledge/.test(name)), ['hero-vote']);
});
test('!help names it for members, officials and the owner', () => {
    const { members, officials, owner } = helpAbout(/!herovote/);
    assert.deepStrictEqual([members, officials, owner].map((l) => l.length), [1, 1, 1]);
    assert.match(owner[0], /^`!herovote on` \/ `off`/);
});

(async () => {
    let passed = 0;
    console.log = quiet.log;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
    }
    console.log(`\n${passed}/${tests.length} passed`);
    process.exit(process.exitCode || 0);                // the health server keeps running otherwise
})();
