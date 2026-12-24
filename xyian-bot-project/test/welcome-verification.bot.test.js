'use strict';

// The ⚔️ under the welcome DM, from Discord's packet to the answer. Run:
//   node xyian-bot-project/test/welcome-verification.bot.test.js
//
// Until v3.50.1 no request had ever arrived: discord.js dropped the reaction before any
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
const { attachConsole } = require('../lib/log-forwarder');
const { dmWelcome } = require('../lib/welcome');

const SERVER = '10', ELDER = '900';
const ROUNDTABLE = '1498069222801277038', DEBUG = '1424329611969433703', GENERAL = '1419944149410648115', CROSS = '1425322796820725760';

const WELCOMES = 'welcome-dm-messages';
/** Welcome DMs from before this start, one member each: message 1031 went to member 31, called m31. */
const saved = { [WELCOMES]: ['31', '32', '33', '34', '35', '36', '37', '38', '39'].map((id) => [`10${id}`, { userId: id, username: `m${id}` }]) };
stateStore.loadState = (name, defaults) => (name in saved ? JSON.parse(JSON.stringify(saved[name])) : defaults);
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };
const isAsked = (messageId) => Boolean(saved[WELCOMES].find(([id]) => id === messageId)?.[1].asked);

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const real = {}; for (const k of ['log', 'warn', 'error']) { real[k] = console[k]; console[k] = () => {}; }
require('../lib/home-server').id = SERVER;                 // the server these tests play in
require('../bot.js');
const logged = [];
for (const k of ['log', 'warn', 'error']) console[k] = (...args) => { logged.push(args.join(' ')); };
/** The lines among them that reach #debug-logs. */
const alarms = [];
attachConsole({ capture: (line) => alarms.push(line) });

// ── Discord's half ──────────────────────────────────────────────────────────

const chatOf = (userId) => `5${userId}`;                   // the private chat with somebody
const asked = [];                                          // every request the bot sends to Discord
let nextId = 2000;
/** What happens before Discord answers. A test makes one request fail or wait here. */
let first = () => {};
/** What a test says about a member, by id: gone from the server, has the role, has a new username. */
const left = new Set(), verified = new Set(), renamed = {};
const VERIFIED_ROLE = '20';
/** Messages in a private chat, by id. */
const inChat = {};
/** Discord says no to every request that contains one of these. */
const refuse = (...parts) => (call) => { if (parts.some((p) => call.includes(p))) throw Object.assign(new Error('Missing Permissions'), { status: 403 }); };
client.rest.request = async ({ method, fullRoute, body }) => {
    const call = `${method} ${decodeURIComponent(fullRoute)}`;
    asked.push({ call, body });
    await first(call);
    if (call === 'POST /users/@me/channels') return { id: chatOf(body.recipient_id), type: 1, last_message_id: null, recipients: [{ id: body.recipient_id, username: `m${body.recipient_id}` }] };
    if (call.startsWith(`GET /guilds/${SERVER}/members/`)) {
        const id = call.split('/').at(-1);
        if (left.has(id)) throw Object.assign(new Error('Unknown Member'), { code: 10007 });
        return { user: { id, username: renamed[id] || `m${id}`, discriminator: '0' }, roles: verified.has(id) ? [VERIFIED_ROLE] : [] };
    }
    const [, channelId, messageId] = call.match(/^\w+ \/channels\/(\d+)\/messages(?:\/(\d+))?/);
    if (method === 'POST') return { id: String(nextId++), channel_id: channelId, author: { id: ELDER, username: 'elder', bot: true }, ...JSON.parse(JSON.stringify(body)) };
    if (method === 'GET' && inChat[messageId]) return { id: messageId, channel_id: channelId, type: 0, content: '', author: { id: ELDER, username: 'elder', bot: true }, ...inChat[messageId] };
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

/** A welcome DM as members got it, without its id in the store. */
const welcomeDm = (username) => ({ embeds: [dmWelcome({ username, emoji: '🤖', roleName: 'AI Enabled', guildId: SERVER })] });

test('the bot asks for reactions in private chats, and not for the messages in there', () => {
    assert.ok(client.options.intents.has(GatewayIntentBits.DirectMessageReactions));
    assert.ok(!client.options.intents.has(GatewayIntentBits.DirectMessages), 'legal/xy-elder-privacy.md names every message the bot sees');
});
test('⚔️ on a welcome DM from before a restart: both channels get the request, the member an answer', async () => {
    assert.ok(!client.channels.cache.has(chatOf('31')), 'the bot must not know this chat yet, or the test proves nothing');
    await react('31', '1031');
    for (const where of [ROUNDTABLE, DEBUG]) assert.strictEqual(requestsIn(where).length, 1, where);
    assert.match(requestsIn(ROUNDTABLE)[0], /<@31> \(`m31`\)[\s\S]*`!newxy @m31`[\s\S]*`!newpxy @m31`/);
    assert.match(requestsIn(DEBUG)[0], new RegExp(`<@31> \\(\`m31\`\\), waiting in <#${ROUNDTABLE}>`), 'a line for the log, which leads to the post with the buttons');
    assert.deepStrictEqual(wordsTo(chatOf('31')), [guildVerify.requestSentDm()]);
    assert.ok(isAsked('1031'));
    assert.ok(!isAsked('1032'), 'only this one is done');
});
test('the chat built from a reaction is found again, so the next message there costs one request', async () => {
    asked.length = 0;
    await client.users.send('31', 'something else');
    assert.deepStrictEqual(asked.map((a) => a.call), [`POST /channels/${chatOf('31')}/messages`]);
});
test('a message in a thread the bot does not know is dropped, as before', async () => {
    await discord('MESSAGE_CREATE', { id: '8001', channel_id: '8000', channel_type: 11, guild_id: SERVER, type: 0, content: '!ping', author: { id: '36', username: 'm36' }, member: { roles: [] },
        timestamp: new Date().toISOString(), attachments: [], embeds: [], mentions: [], mention_roles: [] });
    assert.deepStrictEqual(asked, []);
    assert.ok(!client.channels.cache.has('8000'), 'without a parent, a thread under a channel that does not count would count');
});
test('a second press while the first is on its way makes no second request', async () => {
    let arrive;
    first = (call) => call.includes(ROUNDTABLE) && new Promise((r) => { arrive = r; });
    await react('32', '1032');
    await react('32', '1032');
    assert.ok(!isAsked('1032'), 'not done before it arrived');
    assert.deepStrictEqual(wordsTo(chatOf('32')), [], 'and nobody is told that it did');
    arrive();
    await new Promise((r) => setTimeout(r, 20));
    for (const where of [ROUNDTABLE, DEBUG]) assert.strictEqual(requestsIn(where).length, 1, where);
    assert.deepStrictEqual(wordsTo(chatOf('32')), [guildVerify.requestSentDm()]);
});
test('a press after the request was made: the member hears that the officials have it, who hear nothing', async () => {
    await react('32', '1032');
    for (const where of [ROUNDTABLE, DEBUG]) assert.deepStrictEqual(requestsIn(where), [], where);
    assert.deepStrictEqual(wordsTo(chatOf('32')), [guildVerify.alreadyAskedDm()]);
});
test('a week later the officials are asked again: the request may have been overlooked, or the role is gone since', async () => {
    const now = Date.now, DAY = 24 * 60 * 60 * 1000;
    try {
        Date.now = () => now() + 6 * DAY;
        await react('32', '1032');
        assert.deepStrictEqual(requestsIn(ROUNDTABLE), []);
        Date.now = () => now() + 8 * DAY;
        await react('32', '1032');
    } finally { Date.now = now; }
    assert.strictEqual(requestsIn(ROUNDTABLE).length, 1);
    assert.deepStrictEqual(wordsTo(chatOf('32')), [guildVerify.alreadyAskedDm(), guildVerify.requestSentDm()]);
});
test('every answer has a nonce of its own, so Discord being slow does not say it twice', async () => {
    await react('32', '1032');
    await react('32', '1032');
    const nonces = asked.filter((a) => a.call.includes(chatOf('32'))).map((a) => (a.body.enforce_nonce ? a.body.nonce : null));
    assert.strictEqual(nonces.length, 2);
    assert.ok(nonces.every(Boolean) && nonces[0] !== nonces[1], String(nonces));
});
test('it is saved before the copy goes out, so a restart in between makes no second request', async () => {
    let savedByThen;
    first = (call) => { if (call.includes(DEBUG)) savedByThen = isAsked('1036'); };
    await react('36', '1036');
    assert.strictEqual(savedByThen, true);
});
test('a welcome DM whose id was never saved, or was pushed out, works all the same', async () => {
    inChat['901'] = welcomeDm('m51');
    await react('51', '901');
    assert.match(requestsIn(ROUNDTABLE)[0] || '', /<@51> \(`m51`\)/);
    assert.deepStrictEqual(wordsTo(chatOf('51')), [guildVerify.requestSentDm()]);
    await react('51', '901');
    assert.strictEqual(requestsIn(ROUNDTABLE).length, 1);
    assert.strictEqual(wordsTo(chatOf('51')).at(-1), guildVerify.alreadyAskedDm());
});
test('a welcome DM that cannot be read: the member hears that it did not work', async () => {
    first = refuse('GET /channels/');
    await react('52', '902');
    assert.deepStrictEqual(wordsTo(chatOf('52')), [guildVerify.requestFailedDm()]);
    assert.match(alarms.join('\n'), /Guild verify request error/);
});
test('somebody who is verified already hears so, and the officials get nothing', async () => {
    verified.add('37');
    await react('37', '1037');
    assert.deepStrictEqual(wordsTo(chatOf('37')), [guildVerify.alreadyVerifiedDm(guildVerify.GUILDS.projectxy)]);
    for (const where of [ROUNDTABLE, DEBUG]) assert.deepStrictEqual(requestsIn(where), [], where);
});
test('somebody with a new username: the commands name that one', async () => {
    renamed['38'] = 'new38';
    await react('38', '1038');
    assert.match(requestsIn(ROUNDTABLE)[0] || '', /<@38> \(`new38`\)[\s\S]*`!newxy @new38`[\s\S]*`!newpxy @new38`/);
    assert.ok(!requestsIn(ROUNDTABLE)[0].includes('m38'));
});
test('somebody who left the server: nobody is asked for anything', async () => {
    left.add('39');
    await react('39', '1039');
    assert.deepStrictEqual(asked.map((a) => a.call), [`GET /guilds/${SERVER}/members/39`]);
    assert.deepStrictEqual(alarms, []);
});
test('the emoji without its variation selector counts too', async () => {
    inChat['903'] = welcomeDm('m53');
    await react('53', '903', { emoji: '\u2694' });
    assert.strictEqual(requestsIn(ROUNDTABLE).length, 1);
});
test('the request does not reach the officials: the member hears so, and can press again', async () => {
    first = refuse(ROUNDTABLE);
    await react('33', '1033');
    assert.deepStrictEqual(wordsTo(chatOf('33')), [guildVerify.requestFailedDm()]);
    assert.ok(!isAsked('1033'));
    assert.ok(alarms.some((l) => /verification request from m33 .*did not reach the officials/.test(l)), logged.join('\n'));
    // The post may be there, and only Discord's answer got lost: it tries once more, and the same nonce makes no second one.
    const nonces = () => asked.filter((a) => a.call.includes(ROUNDTABLE)).map((a) => [a.body.nonce, a.body.enforce_nonce]);
    const [[nonce]] = nonces();
    assert.match(nonce, /^gv.{1,23}$/, 'Discord takes 25 characters at most');
    assert.deepStrictEqual(nonces(), [[nonce, true], [nonce, true]]);

    first = () => {}; asked.length = 0;
    await react('33', '1033');
    assert.strictEqual(requestsIn(ROUNDTABLE).length, 1);
    assert.deepStrictEqual(nonces(), [[nonce, true]]);
    assert.deepStrictEqual(wordsTo(chatOf('33')), [guildVerify.requestSentDm()]);
    assert.ok(isAsked('1033'));
});
test('only the first try gets lost: the member does not hear that it failed', async () => {
    let tries = 0;
    first = (call) => { if (call.includes(ROUNDTABLE) && ++tries === 1) throw new Error('other side closed'); };
    inChat['904'] = welcomeDm('m54');
    await react('54', '904');
    assert.strictEqual(tries, 2);
    assert.deepStrictEqual(wordsTo(chatOf('54')), [guildVerify.requestSentDm()]);
    assert.ok(!alarms.some((l) => /did not reach the officials/.test(l)), alarms.join('\n'));
});
test('the officials have it, but the copy or the answer fails: the request still counts, once', async () => {
    first = refuse(DEBUG, `/channels/${chatOf('34')}/messages`);
    await react('34', '1034');
    assert.ok(isAsked('1034'));
    assert.match(alarms.at(-1), /m34 could not be told .*The officials have the request/);
    assert.ok(!alarms.some((l) => /request error|did not reach/.test(l)), 'an official must not read this as a lost request');
    await react('34', '1034');
    assert.strictEqual(requestsIn(ROUNDTABLE).length, 1);
});
test('a new member: the ⚔️ the bot puts there does not count, theirs does', async () => {
    await discord('GUILD_MEMBER_ADD', { guild_id: SERVER, user: { id: '41', username: 'm41' }, roles: [] });
    const [id] = saved[WELCOMES].at(-1);
    assert.ok(asked.some((a) => a.call === `PUT /channels/${chatOf('41')}/messages/${id}/reactions/⚔️/@me`), 'the bot put its ⚔️ there');
    await react(ELDER, id, { channelId: chatOf('41') });
    assert.deepStrictEqual(requestsIn(ROUNDTABLE), []);
    assert.ok(!isAsked(id));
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
    await react('35', '1035', { emoji: '🤖' });            // the wrong emoji on a welcome DM
    assert.deepStrictEqual(asked, []);
    assert.strictEqual(JSON.stringify(saved), before);
});
test('a ⚔️ on another message there: no request, but a line in #debug-logs, because somebody may be waiting', async () => {
    const before = JSON.stringify(saved);
    inChat['7001'] = { content: guildVerify.requestSentDm() };
    inChat['7003'] = { ...welcomeDm('m35'), author: { id: '35', username: 'm35' } };       // not from the bot
    for (const id of ['7001', '7003']) {
        asked.length = 0; alarms.length = 0;
        await react('35', id);
        assert.deepStrictEqual(asked.map((a) => a.call), [`GET /channels/${chatOf('35')}/messages/${id}`]);
        assert.strictEqual(alarms.length, 1);
        assert.match(alarms[0], new RegExp(`⚔️ in a private chat, by .*, on message ${id}`));
    }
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
    await discord('GUILD_CREATE', { id: SERVER, name: 'ours', member_count: 5, members: [], roles: [{ id: SERVER, name: '@everyone', permissions: '0' }, { id: VERIFIED_ROLE, name: guildVerify.GUILDS.projectxy.roleName, permissions: '0' }],
        channels: [text(ROUNDTABLE, 'leadership-roundtable'), text(DEBUG, 'debug-logs'), text(GENERAL, 'general'), text(CROSS, 'cross-server')] });
    client.ws.status = Status.Ready;

    let failed = 0;
    for (const [name, fn] of tests) {
        asked.length = 0; logged.length = 0; alarms.length = 0; first = () => {};
        try { await fn(); real.log(`  ✓ ${name}`); }
        catch (e) { failed++; real.error(`  ✗ ${name}\n    ${e.message}`); }
    }
    real.log(failed ? `\n${failed} failed` : `\nAll ${tests.length} passed`);
    process.exit(failed ? 1 : 0);                          // the health server and the timers keep running otherwise
})();
