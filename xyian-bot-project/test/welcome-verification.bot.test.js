'use strict';

// The ⚔️ under the welcome DM, from Discord's packet to the answer. Run:
//   node xyian-bot-project/test/welcome-verification.bot.test.js
//
// Until v3.49.3 no request had ever arrived: discord.js dropped the reaction before any
// code of ours saw it, and the tests called our handler directly, so they were green. This
// one uses the real client that bot.js builds. Only its two ends are made up: discord()
// hands it a packet the way Discord does, and client.rest.request answers what it asks.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const { Client, GatewayIntentBits, Status } = require('discord.js');
const stateStore = require('../lib/state-store');
const guildVerify = require('../lib/guild-verify');

const SERVER = '10', ELDER = '900';
const ROUNDTABLE = '1498069222801277038', DEBUG = '1424329611969433703', GENERAL = '1419944149410648115', CROSS = '1425322796820725760';

const WELCOMES = 'welcome-dm-messages';
/** Welcome DMs from before this start, one member each: message 1031 went to member 31, called m31. */
const saved = { [WELCOMES]: ['31', '32', '33', '34', '35', '36'].map((id) => [`10${id}`, { userId: id, username: `m${id}` }]) };
stateStore.loadState = (name, defaults) => (name in saved ? JSON.parse(JSON.stringify(saved[name])) : defaults);
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };
const isOpen = (messageId) => saved[WELCOMES].some(([id]) => id === messageId);

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const real = {}; for (const k of ['log', 'warn', 'error']) { real[k] = console[k]; console[k] = () => {}; }
require('../lib/home-server').id = SERVER;                 // the server these tests play in
require('../bot.js');
const logged = [];
for (const k of ['warn', 'error']) console[k] = (...args) => { logged.push(args.join(' ')); };

// ── Discord's half ──────────────────────────────────────────────────────────

const chatOf = (userId) => `5${userId}`;                   // the private chat with somebody
const asked = [];                                          // every request the bot sends to Discord
let nextId = 2000;
/** What happens before Discord answers. A test makes one request fail or wait here. */
let first = () => {};
/** Discord says no to every request that contains one of these. */
const refuse = (...parts) => (call) => { if (parts.some((p) => call.includes(p))) throw new Error('Missing Permissions'); };
client.rest.request = async ({ method, fullRoute, body }) => {
    const call = `${method} ${decodeURIComponent(fullRoute)}`;
    asked.push({ call, body });
    await first(call);
    if (call === 'POST /users/@me/channels') return { id: chatOf(body.recipient_id), type: 1, last_message_id: null, recipients: [{ id: body.recipient_id, username: `m${body.recipient_id}` }] };
    const [, channelId, messageId] = call.match(/^\w+ \/channels\/(\d+)\/messages(?:\/(\d+))?/);
    if (method === 'POST') return { id: String(nextId++), channel_id: channelId, author: { id: ELDER, username: 'elder', bot: true }, ...JSON.parse(JSON.stringify(body)) };
    if (method === 'GET') return { id: messageId, channel_id: channelId, type: 0, author: { id: '77', username: 'm77' }, content: 'my best run', reactions: [{ emoji: { id: null, name: '👍' }, count: 1 }] };
    return undefined;                                      // PUT, a reaction
};
const wordsTo = (channelId) => asked.filter((a) => a.call === `POST /channels/${channelId}/messages`).map((a) => a.body.content || a.body.embeds[0].description);
const requestsIn = (channelId) => wordsTo(channelId).filter((t) => /Guild verification request/.test(t));

const shard = { id: 0, status: Status.Ready, checkReady() {} };
/** A packet as Discord sends it, and as long as the bot needs to deal with it. */
async function discord(t, d) {
    client.ws.handlePacket({ op: 0, t, d }, shard);
    await new Promise((r) => setTimeout(r, 20));
}
/** Somebody adds a reaction. Discord tells only a bot that asked for reactions from that kind of place. */
async function react(userId, messageId, { emoji = '⚔️', channelId = chatOf(userId), inServer = false } = {}) {
    if (!client.options.intents.has(inServer ? GatewayIntentBits.GuildMessageReactions : GatewayIntentBits.DirectMessageReactions)) return;
    await discord('MESSAGE_REACTION_ADD', {
        user_id: userId, channel_id: channelId, message_id: messageId, emoji: { id: null, name: emoji }, type: 0, burst: false,
        ...(inServer ? { guild_id: SERVER, member: { user: { id: userId, username: `m${userId}` }, roles: [] } } : {}),
    });
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('the bot asks for reactions in private chats, and not for the messages in there', () => {
    assert.ok(client.options.intents.has(GatewayIntentBits.DirectMessageReactions));
    assert.ok(!client.options.intents.has(GatewayIntentBits.DirectMessages), 'legal/xy-elder-privacy.md names every message the bot sees');
});
test('⚔️ on a welcome DM from before a restart: both channels get the request, the member an answer', async () => {
    assert.ok(!client.channels.cache.has(chatOf('31')), 'the bot must not know this chat yet, or the test proves nothing');
    await react('31', '1031');
    for (const where of [ROUNDTABLE, DEBUG]) {
        assert.strictEqual(requestsIn(where).length, 1, where);
        assert.match(requestsIn(where)[0], /<@31> \(`m31`\)[\s\S]*`!newxy @m31`[\s\S]*`!newpxy @m31`/);
    }
    assert.deepStrictEqual(wordsTo(chatOf('31')), [guildVerify.requestSentDm()]);
    assert.ok(!isOpen('1031'));
    assert.ok(isOpen('1032'), 'only this one is done');
});
test('a second press while the first is on its way makes no second request', async () => {
    let arrive;
    first = (call) => call.includes(ROUNDTABLE) && new Promise((r) => { arrive = r; });
    await react('32', '1032');
    await react('32', '1032');
    assert.ok(isOpen('1032'), 'not forgotten before it arrived');
    assert.deepStrictEqual(wordsTo(chatOf('32')), [], 'and nobody is told that it did');
    arrive();
    await new Promise((r) => setTimeout(r, 20));
    await react('32', '1032');
    for (const where of [ROUNDTABLE, DEBUG]) assert.strictEqual(requestsIn(where).length, 1, where);
    assert.deepStrictEqual(wordsTo(chatOf('32')), [guildVerify.requestSentDm()]);
});
test('the request does not reach the officials: the member hears so, and can press again', async () => {
    first = refuse(ROUNDTABLE);
    await react('33', '1033');
    assert.deepStrictEqual(wordsTo(chatOf('33')), [guildVerify.requestFailedDm()]);
    assert.ok(isOpen('1033'));
    assert.ok(logged.some((l) => /verification request from m33 .*did not reach the officials/.test(l)), logged.join('\n'));

    first = () => {}; asked.length = 0;
    await react('33', '1033');
    assert.strictEqual(requestsIn(ROUNDTABLE).length, 1);
    assert.deepStrictEqual(wordsTo(chatOf('33')), [guildVerify.requestSentDm()]);
    assert.ok(!isOpen('1033'));
});
test('the officials have it, but the copy or the answer fails: the request still counts, once', async () => {
    first = refuse(DEBUG, `/channels/${chatOf('34')}/messages`);
    await react('34', '1034');
    assert.ok(!isOpen('1034'));
    await react('34', '1034');
    assert.strictEqual(requestsIn(ROUNDTABLE).length, 1);
});
test('a new member: the ⚔️ the bot puts there does not count, theirs does', async () => {
    await discord('GUILD_MEMBER_ADD', { guild_id: SERVER, user: { id: '41', username: 'm41' }, roles: [] });
    const [id] = saved[WELCOMES].at(-1);
    assert.ok(asked.some((a) => a.call === `PUT /channels/${chatOf('41')}/messages/${id}/reactions/⚔️/@me`), 'the bot put its ⚔️ there');
    await react(ELDER, id, { channelId: chatOf('41') });
    assert.deepStrictEqual(requestsIn(ROUNDTABLE), []);
    assert.ok(isOpen(id));
    await react('41', id);
    assert.match(requestsIn(ROUNDTABLE)[0] || '', /`!newxy @m41`/);
});
test('the bot could not put its ⚔️ under the welcome DM: one the member adds works', async () => {
    first = refuse('/reactions/⚔️');
    await discord('GUILD_MEMBER_ADD', { guild_id: SERVER, user: { id: '42', username: 'm42' }, roles: [] });
    const [id, { userId }] = saved[WELCOMES].at(-1);
    assert.strictEqual(userId, '42');
    await react('42', id);
    assert.strictEqual(requestsIn(ROUNDTABLE).length, 1);
});
test('any other reaction in a private chat: nothing is fetched, posted or saved', async () => {
    const before = JSON.stringify(saved);
    await react('35', '7001', { emoji: '👍' });            // a message about a vote, for example
    assert.deepStrictEqual(logged, []);
    await react('35', '7001');
    assert.strictEqual(logged.length, 1, 'a ⚔️ on the wrong message leaves a line, because somebody may be waiting');
    assert.match(logged[0], /⚔️ in a private chat, by 35, on message 7001/);
    await react('35', '1035', { emoji: '🤖' });            // the wrong emoji on a welcome DM
    assert.deepStrictEqual(asked, []);
    assert.strictEqual(JSON.stringify(saved), before);
});
test('in the server a reaction counts as before, and a ⚔️ there is no mistake', async () => {
    await react('36', '7002', { inServer: true, channelId: CROSS });
    assert.deepStrictEqual(logged, []);
    assert.deepStrictEqual(requestsIn(ROUNDTABLE), []);
    assert.strictEqual(saved.achievements.tracks.community.users['77'].appreciated, 1);
});

(async () => {
    const text = (id, name) => ({ id, name, type: 0, permission_overwrites: [] });
    await discord('READY', { user: { id: ELDER, username: 'elder', bot: true }, guilds: [], application: { id: ELDER } });
    await discord('GUILD_CREATE', { id: SERVER, name: 'ours', member_count: 5, members: [], roles: [{ id: SERVER, name: '@everyone', permissions: '0' }],
        channels: [text(ROUNDTABLE, 'leadership-roundtable'), text(DEBUG, 'debug-logs'), text(GENERAL, 'general'), text(CROSS, 'cross-server')] });
    client.ws.status = Status.Ready;

    let failed = 0;
    for (const [name, fn] of tests) {
        asked.length = 0; logged.length = 0; first = () => {};
        try { await fn(); real.log(`  ✓ ${name}`); }
        catch (e) { failed++; real.error(`  ✗ ${name}\n    ${e.message}`); }
    }
    real.log(failed ? `\n${failed} failed` : `\nAll ${tests.length} passed`);
    process.exit(failed ? 1 : 0);                          // the health server and the timers keep running otherwise
})();
