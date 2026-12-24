'use strict';

// The bot obeys one server only. Drives the REAL handlers in bot.js. Run:
//   node xyian-bot-project/test/home-server.bot.test.js
//
// Officials are recognized by the name of their role, and anybody can call a role "Admin"
// in a server of their own. So the same event is sent twice here: from our server, where
// something has to happen, and from another one, where nothing may.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Client, Collection } = require('discord.js');
const stateStore = require('../lib/state-store');
const home = require('../lib/home-server');

const writes = [];
stateStore.saveState = (name) => { writes.push(name); return true; };
stateStore.loadState = (name, defaults) => (name === 'reaction-role-messages' ? ['welcome'] : defaults);

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const real = {}; for (const k of ['log', 'warn', 'error']) { real[k] = console[k]; console[k] = () => {}; }
require('../bot.js');
for (const k of ['log', 'warn', 'error']) console[k] = real[k];

const OURS = home.id, THEIRS = '8'.repeat(18);
const sent = [];
const channel = { id: 'c', name: 'cross-server', type: 0, isThread: () => false, isTextBased: () => true, sendTyping: async () => {}, send: async (p) => { sent.push(p); return { id: 's', react: async () => {} }; } };
client.channels.fetch = async () => channel;

function guildCalled(id) {
    const role = (name) => ({ id: `r-${name}`, name });
    const roles = new Collection(['Admin', 'AI Enabled', 'ArchAddict'].map((n) => [`r-${n}`, role(n)]));
    const user = { id: 'someone', username: 'someone', bot: false, send: async (p) => { sent.push(p); }, displayAvatarURL: () => 'https://example.com/a.png' };
    const guild = { id, name: 'a server', memberCount: 5, channels: { cache: new Collection(), fetch: async () => new Collection() }, roles: { cache: roles } };
    const held = new Collection([['r-Admin', role('Admin')]]);
    const member = { id: user.id, displayName: 'Someone', user, guild, permissions: { has: () => true }, roles: { cache: held, add: async (r) => { sent.push(`role ${r.name || r}`); } } };
    guild.members = { cache: new Collection([[user.id, member]]), fetch: async () => member };
    return { guild, user, member };
}
async function deliver(event, ...args) {
    sent.length = 0; writes.length = 0;
    for (const k of ['log', 'warn', 'error']) console[k] = () => {};
    try { for (const fn of client.listeners(event)) await fn(...args); await new Promise((r) => setTimeout(r, 20)); }
    finally { for (const k of ['log', 'warn', 'error']) console[k] = real[k]; }
    return sent.length + writes.length;
}
let seq = 1;
function message(guildId, text) {
    const { guild, user, member } = guildCalled(guildId);
    return { id: String(seq++), author: user, member: guildId ? member : null, guild: guildId ? guild : null, guildId, channel: guildId ? channel : { ...channel, name: null, type: 1 }, channelId: 'c', content: text,
        createdTimestamp: Date.now(), webhookId: null, system: false, partial: false, reference: null, attachments: new Collection(), embeds: [], reactions: { cache: new Collection() },
        mentions: { repliedUser: null, users: new Collection(), members: new Collection() },
        reply: async (p) => { sent.push(p); return { id: 'r', react: async () => {}, edit: async () => {} }; } };
}
function press(guildId) {
    const { guild, user, member } = guildCalled(guildId);
    const say = async (p) => { sent.push(p); };
    return { id: String(seq++), customId: 'pv:gone:0', values: [], user, member, guild, guildId, channel, channelId: 'c', message: { id: 'm', components: [], embeds: [] }, replied: false, deferred: false,
        isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false, isRepliable: () => true, isMessageComponent: () => true, isFromMessage: () => true,
        reply: say, followUp: say, editReply: say, update: say, deferReply: say, deferUpdate: say };
}

const EVENTS = {
    messageCreate: (g) => [message(g, '!usage')],
    messageReactionAdd: (g) => { const { guild, user, member } = guildCalled(g); member.roles.cache.clear(); return [{ emoji: { name: '🤖' }, partial: false, message: { id: 'welcome', partial: false, guildId: g, guild, author: { id: 'elder', bot: true }, channel } }, user]; },
    guildMemberAdd: (g) => { const { member } = guildCalled(g); member.id = `new-${seq++}`; return [member]; },
    interactionCreate: (g) => [press(g)],
};
/** Events that carry nothing from a server's members. */
const NOT_FROM_MEMBERS = ['clientReady', 'error', 'ready', 'shardReady', 'warn', 'debug'];

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

for (const [event, make] of Object.entries(EVENTS)) test(`${event}: heard from our server, ignored from any other`, async () => {
    assert.ok(await deliver(event, ...make(OURS)) > 0, 'nothing happened for our own server, so this test would prove nothing');
    assert.strictEqual(await deliver(event, ...make(THEIRS)), 0, `another server got through: ${JSON.stringify(sent).slice(0, 200)} ${writes}`);
});
test('a private message is still answered, and gives nobody a role', async () => {
    assert.ok(await deliver('messageCreate', message(null, '!ping')) > 0);
    await deliver('messageCreate', message(null, '!usage'));
    assert.match(JSON.stringify(sent), /Moderator/, 'without a server there is no role, so an official command is refused');
});
/** Every client.on() and client.once() in a source: the event as written, and whether home.only() is around its handler. */
const listenersIn = (src) => [...src.matchAll(/\bclient\s*\.\s*(?:on|once|addListener|prependListener)\(\s*([\w.'"`]+)\s*,\s*(home\.only\()?/g)].map((m) => ({ event: m[1].replace(/^['"`]|['"`]$/g, ''), guarded: Boolean(m[2]) }));
const unguarded = (src) => listenersIn(src).filter((l) => !l.guarded && !NOT_FROM_MEMBERS.includes(l.event)).map((l) => l.event);
const root = path.join(__dirname, '..');
const sources = ['bot.js', ...fs.readdirSync(path.join(root, 'lib')).filter((f) => f.endsWith('.js')).map((f) => `lib/${f}`)];

test('every listener for a server event stands behind home.only(), the second one for an event too', () => {
    assert.ok(listenersIn(fs.readFileSync(path.join(root, 'bot.js'), 'utf-8')).length >= 6, 'the search found the listeners');
    for (const file of sources) assert.deepStrictEqual(unguarded(fs.readFileSync(path.join(root, file), 'utf-8')), [], file);
});
test('that search notices a listener without it, however it is written', () => {
    assert.deepStrictEqual(unguarded("client.on('messageCreate', home.only((m) => m.guildId, go));"), []);
    assert.deepStrictEqual(unguarded("client.on('interactionCreate', async (i) => {});"), ['interactionCreate']);
    assert.deepStrictEqual(unguarded('client.on(Events.MessageUpdate, go);'), ['Events.MessageUpdate']);
    assert.deepStrictEqual(unguarded('client.once(\n    "messageCreate",\n    go);'), ['messageCreate']);
});
test('each event with a guard is also tried out above', () => {
    const src = fs.readFileSync(path.join(root, 'bot.js'), 'utf-8');
    assert.deepStrictEqual([...new Set(listenersIn(src).filter((l) => l.guarded).map((l) => l.event))].sort(), Object.keys(EVENTS).sort());
});
test('the bot looks up its server by id, not "the first one"', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf-8');
    assert.ok(!/guilds\.cache\.first\(\)/.test(src));
    const cache = new Collection([[THEIRS, { id: THEIRS }], [OURS, { id: OURS }]]);
    assert.strictEqual(home.of({ guilds: { cache } }).id, OURS);
    assert.strictEqual(home.of({ guilds: { cache: new Collection([[THEIRS, {}]]) } }), undefined);
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message}`); }
    }
    console.log(failed ? `\n${failed} failed` : `\nAll ${tests.length} passed`);
    process.exit(failed ? 1 : 0);
})();
