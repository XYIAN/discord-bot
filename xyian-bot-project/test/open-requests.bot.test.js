'use strict';

// Requests to be verified, from Discord's packet to what the officials see. Run:
//   node xyian-bot-project/test/open-requests.bot.test.js
//
// Drives the REAL bot.js through the real client, as welcome-verification.bot.test.js does.
// Made up are only its two ends: discord() hands it a packet the way Discord does, and
// client.rest.request answers what it asks. That half keeps the messages and the roles, so a
// test looks at what stands in the channel afterwards. The clock is ours too, and restart()
// loads bot.js again with nothing but what was saved.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Client, Status } = require('discord.js');
const stateStore = require('../lib/state-store');
const guildVerify = require('../lib/guild-verify');
const R = require('../lib/open-requests');

const SERVER = '10', ELDER = '900', AMY = '71', BOB = '72';                  // Amy and Bob are officials
const ROUNDTABLE = '1498069222801277038', DEBUG = '1424329611969433703', GENERAL = '1419944149410648115', CROSS = '1425322796820725760', CHANGELOG = '1424784471395274803', FEED = '1547116531161497600';
const XYIAN = '20', PROJECT = '21', MOD = '30', TOP = '90';
const HOUR = 60 * 60 * 1000, DAY = 24 * HOUR;

// ── Files stay in memory ────────────────────────────────────────────────────

const saved = {};
const copy = (x) => JSON.parse(JSON.stringify(x));
stateStore.loadState = (name, defaults) => (name in saved ? copy(saved[name]) : defaults);
stateStore.saveState = (name, value) => { saved[name] = copy(value); return true; };
const files = {}, readFile = fs.readFileSync;
fs.readFileSync = (file, ...rest) => (file in files ? files[file] : readFile(file, ...rest));
fs.writeFileSync = (file, data) => { files[file] = String(data); };
fs.renameSync = (from, to) => { files[to] = files[from]; delete files[from]; };

// ── The clock, and the bot's timers ─────────────────────────────────────────

const realNow = Date.now;
let ahead = Date.parse('2026-12-23T16:30:00Z') - realNow();                    // 8:30 AM in Los Angeles
Date.now = () => realNow() + ahead;
const moveTo = (when) => { ahead = Date.parse(when) - realNow(); };
const later = (ms) => { ahead += ms; };
let ticks = [];
const setIntervalReal = global.setInterval;
global.setInterval = (fn, ms, ...rest) => { if (fn.name === 'tick') { ticks.push(fn); return 0; } return setIntervalReal(fn, ms, ...rest).unref(); };

// ── The bot ─────────────────────────────────────────────────────────────────

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
require('../lib/home-server').id = SERVER;                 // the server these tests play in
// `!forget` reads real files, so test/forget-member.bot.test.js has the command itself. Here it is the desk of the running bot that it asks.
const deskModule = require('../lib/open-requests-desk'), { createRequestDesk } = deskModule;
const { helpAbout } = require('./fixtures/help');
let desk;
deskModule.createRequestDesk = (deps) => (desk = createRequestDesk(deps));
const real = {}; for (const k of ['log', 'warn', 'error']) real[k] = console[k];
const logged = [];

// ── Discord's half ──────────────────────────────────────────────────────────

const chatOf = (userId) => `5${userId}`;                   // the private chat with somebody
/** What stands in each channel: { id: message }. */
let channels;
/** Roles of everybody in the server, by id. */
let people;
const asked = [];
/** What happens before Discord does something, and after it did, before it answers. A test makes one of them fail or wait. */
let before, after;
let running = 0;
const no = (code, message, status) => Object.assign(new Error(message), { code, status });
let lastId = 0n;
const messageId = () => { const id = BigInt(Date.now() - 1420070400000) << 22n; lastId = id > lastId ? id : lastId + 1n; return String(lastId); };
const nonces = new Map();
/** Presses Discord has an answer to, by their token. */
const answered = new Set();

const ROLES = [[SERVER, '@everyone', 0], [XYIAN, 'XYIAN Guild Verified', 5], [PROJECT, 'ProjectXY Guild Verified', 4], [MOD, 'Moderator', 50], [TOP, 'elder', 80]];
let roles = ROLES;
/** What somebody is called in the server, when that is not the username. */
let nicks = {};
const memberData = (id) => ({ nick: nicks[id] || null, user: { id, username: `m${id}`, discriminator: '0', bot: id === ELDER || id === '666' }, roles: people[id], joined_at: '2026-01-01T00:00:00Z' });
const textChannel = (id, name) => ({ id, name, type: 0, guild_id: SERVER, permission_overwrites: [] });
const CHANNELS = [[ROUNDTABLE, 'leadership-roundtable'], [DEBUG, 'debug-logs'], [GENERAL, 'general'], [CROSS, 'cross-server'], [CHANGELOG, 'changelog'], [FEED, 'achievements']].map(([id, name]) => textChannel(id, name));

async function request({ method, fullRoute, body, query }) {
    const call = `${method} ${decodeURIComponent(fullRoute)}`;
    asked.push({ call, body });
    running++;
    try {
        await new Promise((r) => setTimeout(r, 1));
        await before(call, body);
        const answer = answerTo(method, call, body && copy(body), query);
        await after(call, body);
        return answer;
    } finally { running--; }
}
function answerTo(method, call, body, query) {
    let m;
    if (call === 'POST /users/@me/channels') return { id: chatOf(body.recipient_id), type: 1, last_message_id: null, recipients: [{ id: body.recipient_id, username: `m${body.recipient_id}` }] };
    if ((m = /^GET \/users\/(\d+)$/.exec(call))) return { id: m[1], username: `m${m[1]}`, discriminator: '0' };
    if (call === `GET /guilds/${SERVER}/channels`) return CHANNELS;
    if ((m = /^\w+ \/guilds\/\d+\/members\/(\d+)(?:\/roles\/(\d+))?$/.exec(call))) {
        const [, id, role] = m;
        if (!people[id]) throw no(10007, 'Unknown Member', 404);
        if (method === 'PUT') { people[id] = [...new Set([...people[id], role])]; return undefined; }
        return memberData(id);
    }
    if ((m = /^POST \/interactions\/\d+\/([^/]+)\/callback$/.exec(call))) {
        if (answered.has(m[1])) throw no(40060, 'Interaction has already been acknowledged.', 400);
        answered.add(m[1]);
    }
    if ((m = /^POST \/webhooks\/\d+\/([^/?]+)/.exec(call)) && !answered.has(m[1])) throw no(10015, 'Unknown Webhook', 404);
    if (/^POST \/(interactions|webhooks)\//.test(call)) return { id: messageId(), channel_id: ROUNDTABLE, author: { id: ELDER, username: 'elder' }, ...body };
    if ((m = /^\w+ \/channels\/(\d+)\/messages(?:\/(\d+))?/.exec(call))) {
        const [, channelId, id] = m, here = (channels[channelId] ??= {});
        if (method === 'POST') {
            if (body.nonce) assert.ok(String(body.nonce).length <= 25, 'Discord takes no longer one');
            const known = body.enforce_nonce && nonces.get(body.nonce);
            if (known && Date.now() - known.at < 5 * 60000) return known.made;
            const made = { channel_id: channelId, type: 0, content: '', components: [], ...body, id: messageId(), author: { id: ELDER, username: 'elder', bot: true } };
            if (body.enforce_nonce) nonces.set(body.nonce, { made, at: Date.now() });
            return (here[made.id] = made);
        }
        if (method === 'GET' && !id) return Object.values(here).filter((x) => !query?.get('after') || BigInt(x.id) > BigInt(query.get('after'))).reverse();
        if (call.includes('/reactions/')) return undefined;
        if (!here[id]) throw no(10008, 'Unknown Message', 404);
        if (method === 'DELETE') { delete here[id]; return undefined; }
        return method === 'PATCH' ? Object.assign(here[id], body) : here[id];
    }
    if ((m = /^GET \/channels\/(\d+)$/.exec(call))) return CHANNELS.find((c) => c.id === m[1]);
    throw new Error(`the test has no answer to ${call}`);
}

const shard = { id: 0, status: Status.Ready, checkReady() {} };
const send = (t, d) => client.ws.handlePacket({ op: 0, t, d }, shard);
/** Until the bot has nothing more to ask. */
async function quiet() {
    for (let still = 0; still < 6;) { await new Promise((r) => setTimeout(r, 2)); still = running ? 0 : still + 1; }
}
/** A minute has passed. */
const minute = async () => { later(60000); for (const tick of ticks) tick(); await quiet(); };

/** The bot starts, with what was saved. `ready: false`: it is connected, but its start is not over. */
async function restart({ ready = true } = {}) {
    if (client) client.removeAllListeners();                 // the old one is gone
    ticks = [];
    delete require.cache[require.resolve('../bot.js')];
    for (const k of ['log', 'warn', 'error']) console[k] = () => {};
    require('../bot.js');
    for (const k of ['log', 'warn', 'error']) console[k] = (...args) => { logged.push(args.join(' ')); };
    client.rest.request = request;
    send('READY', { user: { id: ELDER, username: 'elder', bot: true }, guilds: [], application: { id: ELDER } });
    send('GUILD_CREATE', { id: SERVER, name: 'ours', member_count: 5, members: [memberData(ELDER)], roles: roles.map(([id, name, position]) => ({ id, name, position, permissions: '0' })), channels: CHANNELS });
    client.ws.status = Status.Ready;
    if (ready) client.emit('clientReady', client);
    await quiet();
}

/** A new bot in a new server with these members: { id: roles }. Nothing is saved, and nobody has posted. */
async function fresh(members = {}, { welcomes = [], start = true, at } = {}) {
    if (at) moveTo(at);
    for (const store of [saved, files]) for (const k of Object.keys(store)) delete store[k];
    saved['welcome-dm-messages'] = [...Object.keys(members).map((id) => [`10${id}`, { userId: id, username: `m${id}` }]), ...welcomes];
    channels = {}; people = { [ELDER]: [TOP], [AMY]: [MOD], [BOB]: [MOD], ...Object.fromEntries(Object.entries(members).map(([id, r]) => [id, [...r]])) };
    before = after = () => {}; roles = ROLES; nonces.clear();
    if (start) await restart();
    asked.length = logged.length = 0;
}

// ── What people do ──────────────────────────────────────────────────────────

const sword = async (userId, message = `10${userId}`) => {
    send('MESSAGE_REACTION_ADD', { user_id: userId, channel_id: chatOf(userId), message_id: message, emoji: { id: null, name: '⚔️' }, type: 0, burst: false });
    await quiet();
};
let seq = 1;
async function say(from, content, channelId = ROUNDTABLE) {
    const mentions = [...content.matchAll(/<@(\d+)>/g)].map(([, id]) => ({ ...memberData(id).user, member: { roles: people[id] || [] } }));
    send('MESSAGE_CREATE', { id: String(7000 + seq++), channel_id: channelId, guild_id: SERVER, type: 0, content, author: { id: from, username: `m${from}` }, member: { roles: people[from] },
        timestamp: new Date().toISOString(), attachments: [], embeds: [], mentions, mention_roles: [] });
    await quiet();
}
/** Somebody presses the button `label` in the row under the line about `userId`. The packet has the message as it stood at that moment. */
function press(from, message, userId, label) {
    const button = buttonsFor(message, userId).find((b) => b.label === label);
    assert.ok(button, `no button ${label} for ${userId} in ${words(message)}`);
    return pressId(from, message, button.custom_id);
}
const pressId = (from, message, customId, more = { guild_id: SERVER, member: { ...memberData(from), permissions: '0' } }) => send('INTERACTION_CREATE', {
    id: String(8000 + seq), application_id: ELDER, type: 3, token: `t${from}-${seq++}`, version: 1, channel_id: message.channel_id, channel: textChannel(message.channel_id, 'x'), locale: 'en-US', entitlements: [],
    authorizing_integration_owners: {}, context: 0, message: copy(message), data: { custom_id: customId, component_type: 2 }, ...more,
});

const leaves = async (id) => { delete people[id]; send('GUILD_MEMBER_REMOVE', { guild_id: SERVER, user: { id, username: `m${id}` } }); await quiet(); };
const joins = async (id) => { people[id] = []; send('GUILD_MEMBER_ADD', { guild_id: SERVER, ...memberData(id) }); await quiet(); };
const getsRoles = async (id, now) => { people[id] = now; send('GUILD_MEMBER_UPDATE', { guild_id: SERVER, ...memberData(id) }); await quiet(); };

// ── What people see ─────────────────────────────────────────────────────────

const partsOf = (components) => (components || []).flatMap((c) => [c, ...partsOf(c.components)]);
const words = (m) => [m.content, ...partsOf(m.components).filter((c) => c.type === 10).map((c) => c.content)].filter(Boolean).join('\n');
const buttons = (m) => partsOf(m.components).filter((c) => c.type === 2);
const requestOf = (userId) => saved['open-requests'].requests.filter((r) => r.userId === userId).at(-1);
const buttonsFor = (m, userId) => buttons(m).filter((b) => b.custom_id.split(':')[1] === requestOf(userId).id);
/** Who has buttons on it, in that order. */
const waitingOn = (m) => [...new Set(buttons(m).map((b) => saved['open-requests'].requests.find((r) => r.id === b.custom_id.split(':')[1]).userId))];
const inChannel = (id) => Object.values(channels[id] || {});
const lists = () => inChannel(ROUNDTABLE).filter((m) => m.flags === R.COMPONENTS_V2);
const theList = () => { assert.strictEqual(lists().length, 1, `${lists().length} lists`); return lists()[0]; };
const requestPosts = () => inChannel(ROUNDTABLE).filter((m) => /Guild verification request/.test(words(m)));
const postAbout = (userId) => requestPosts().filter((m) => words(m).includes(`<@${userId}>`)).at(-1);
const lineOn = (m, userId) => words(m).split('\n').filter((l) => l.includes(`<@${userId}>`)).join('\n');
/** The answers only `from` saw, by the token of what they pressed. */
const whispers = (from) => asked.filter((a) => a.call.startsWith(`POST /webhooks/${ELDER}/t${from}-`)).map((a) => { assert.strictEqual(a.body.flags & 64, 64, 'everybody could see it'); return a.body.content; });
const toMember = (userId) => inChannel(chatOf(userId)).map(words);
const calls = (part) => asked.filter((a) => a.call.includes(part)).map((a) => a.call);
const rolesGiven = () => calls('PUT /guilds/').map((c) => c.split('/members/')[1].replace('/roles/', ' '));
const logLines = () => inChannel(DEBUG).map(words);
const replies = (channelId = ROUNDTABLE) => inChannel(channelId).filter((m) => m.message_reference).map(words);
const grantsOf = (userId) => saved.achievements?.tracks?.leadership?.users?.[userId]?.roleGrants || 0;

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ── The request and its buttons ─────────────────────────────────────────────

test('a ⚔️ makes a post with four buttons, which pings nobody', async () => {
    await fresh({ 31: [] });
    await sword('31');
    const post = postAbout('31');
    assert.deepStrictEqual(post.components.map((row) => row.components.map((b) => b.label)), [['XYIAN', 'ProjectXY', 'Handled', 'Remove']]);
    assert.deepStrictEqual(post.allowed_mentions.parse, []);
    assert.deepStrictEqual(toMember('31'), [guildVerify.requestSentDm()]);
    assert.strictEqual(requestOf('31').closed, undefined);
});
for (const [label, cmd, role, guild] of [['XYIAN', 'newxy', XYIAN, guildVerify.GUILDS.xyian], ['ProjectXY', 'newpxy', PROJECT, guildVerify.GUILDS.projectxy]]) test(`"${label}" does what !${cmd} does: the role, the private message, the log line, the point for the official`, async () => {
    await fresh({ 31: [], 32: [] });
    await sword('31'); await sword('32');
    await say(AMY, `!${cmd} <@32>`);
    const byCommand = { given: rolesGiven(), dm: toMember('32').at(-1), log: logLines().filter((l) => /Role granted/.test(l)), points: grantsOf(AMY) };
    asked.length = 0;
    press(BOB, postAbout('31'), '31', label);
    await quiet();
    assert.deepStrictEqual(byCommand.given, [`32 ${role}`]);
    assert.deepStrictEqual(rolesGiven(), [`31 ${role}`]);
    assert.strictEqual(toMember('31').at(-1), guildVerify.verifiedDm(guild, 'ours'));
    assert.strictEqual(byCommand.dm, toMember('31').at(-1));
    const [first, second] = logLines().filter((l) => /Role granted/.test(l));
    assert.strictEqual(second, first.replaceAll('32', '31').replaceAll(AMY, BOB), 'the same line');
    assert.deepStrictEqual([byCommand.points, grantsOf(BOB)], [1, 1]);
    for (const [userId, official] of [['31', BOB], ['32', AMY]]) {
        assert.strictEqual(lineOn(postAbout(userId), userId), `✅ \`m${userId}\` · <@${userId}>: **${guild.roleName}**, by <@${official}>`);
        assert.deepStrictEqual(buttons(postAbout(userId)), []);
    }
    assert.deepStrictEqual(whispers(BOB), [], 'the post is the answer');
});
test('"Handled" only takes the name off: no role, no private message', async () => {
    await fresh({ 31: [] });
    await sword('31');
    asked.length = 0;
    press(AMY, postAbout('31'), '31', 'Handled');
    await quiet();
    assert.deepStrictEqual(rolesGiven(), []);
    assert.strictEqual(toMember('31').length, 1);
    assert.strictEqual(lineOn(postAbout('31'), '31'), `☑️ \`m31\` · <@31>: handled by <@${AMY}>`);
    assert.deepStrictEqual(buttons(postAbout('31')), []);
    assert.strictEqual(grantsOf(AMY), 0);
});
test('every press is answered before anything slow happens, or Discord calls it failed after 3 seconds', async () => {
    await fresh({ 31: [] });
    await sword('31');
    asked.length = 0;
    press(AMY, postAbout('31'), '31', 'XYIAN');
    await quiet();
    assert.match(asked[0].call, /^POST \/interactions\/.*\/callback$/);
    assert.strictEqual(asked[0].body.type, 6);
});

// ── The list ────────────────────────────────────────────────────────────────

/** Three members who asked an hour apart, the day before at noon, and the list of this morning. */
async function morning(members = { 31: [], 32: [], 33: [] }) {
    await fresh(members, { at: '2026-12-22T20:00:00Z' });
    for (const id of Object.keys(members)) { await sword(id); later(HOUR); }
    moveTo('2026-12-23T16:58:30Z');
    await minute();
    assert.deepStrictEqual(lists(), [], 'one minute before nine');
    asked.length = 0;
    await minute();
}
test('at 9 AM Pacific there is one list: the oldest first, how long they have waited, the same buttons, no ping', async () => {
    await morning();
    const list = theList();
    assert.deepStrictEqual(waitingOn(list), ['31', '32', '33']);
    for (const id of ['31', '32', '33']) {
        assert.deepStrictEqual(buttonsFor(list, id).map((b) => b.label), ['XYIAN', 'ProjectXY', 'Handled', 'Remove']);
        assert.strictEqual(lineOn(list, id), `\`m${id}\` · <@${id}> · asked <t:${Math.floor(requestOf(id).at / 1000)}:R>`);
    }
    assert.deepStrictEqual(list.allowed_mentions.parse, []);
});
test('one a day, also after restarts', async () => {
    await morning();
    const { id } = theList();
    await minute(); await restart(); await minute(); later(5 * HOUR); await restart(); await minute();
    assert.strictEqual(theList().id, id);
    assert.strictEqual(calls(`POST /channels/${ROUNDTABLE}/messages`).length, 1);
});
test('the bot was away at 9: the list comes when it is back, but not before its start is over', async () => {
    await morning();
    moveTo('2026-12-24T22:00:00Z');
    await restart({ ready: false });
    const old = theList();
    assert.match(new Date(Date.now()).toISOString(), /^2026-12-24/);
    client.emit('clientReady', client);
    await quiet();
    assert.notStrictEqual(theList().id, old.id);
});
test('the next day a new list takes the place of the old one, without who is done', async () => {
    await morning();
    const old = theList();
    press(AMY, old, '32', 'Handled');
    await quiet();
    moveTo('2026-12-24T17:00:00Z');
    await minute();
    assert.notStrictEqual(theList().id, old.id);
    assert.ok(!words(theList()).includes('<@32>'));
    assert.deepStrictEqual(waitingOn(theList()), ['31', '33']);
});
test('the old list cannot be deleted at once: the new one is there, and the old one goes later', async () => {
    await morning();
    const old = theList();
    before = (call) => { if (call.startsWith('DELETE')) throw no(0, 'Service Unavailable', 503); };
    moveTo('2026-12-24T17:00:00Z');
    await minute();
    assert.strictEqual(lists().length, 2);
    before = () => {};
    await minute();
    assert.notStrictEqual(theList().id, old.id);
});
test('nobody is waiting: no list, and the one of yesterday is gone', async () => {
    await morning();
    for (const id of ['31', '32', '33']) press(AMY, theList(), id, 'Handled');
    await quiet();
    assert.match(words(theList()), /Everybody on this list has an answer/);
    assert.deepStrictEqual(buttons(theList()), []);
    moveTo('2026-12-24T17:00:00Z');
    asked.length = 0;
    await minute();
    assert.deepStrictEqual(lists(), []);
    assert.deepStrictEqual(calls('POST /channels/'), []);
    asked.length = 0;
    await minute();
    assert.deepStrictEqual(asked, [], 'and it is done for the day');
});
test('a day on which nobody ever asked: nothing is posted, deleted or changed', async () => {
    await fresh({ 31: [] }, { at: '2026-12-23T16:30:00Z' });
    later(HOUR);
    await minute();
    assert.deepStrictEqual(asked, []);
});
test('somebody who asked less than 12 hours before is not on it, because their own post is still fresh. The next day they are', async () => {
    await fresh({ 31: [], 32: [] }, { at: '2026-12-23T04:59:00Z' });
    await sword('31');
    moveTo('2026-12-23T05:05:00Z');
    await sword('32');
    moveTo('2026-12-23T17:00:00Z');
    await minute();
    assert.deepStrictEqual(waitingOn(theList()), ['31']);
    moveTo('2026-12-24T17:00:00Z');
    await minute();
    assert.deepStrictEqual(waitingOn(theList()), ['31', '32']);
});
test('midnight comes while the bot looks the members up: no list at night, and one at 9', async () => {
    await morning();
    const { id } = theList();
    moveTo('2026-12-25T07:59:30Z');                        // the bot was away the whole of the 24th
    asked.length = 0;
    // The first look is the one of every minute, the second one is for the list.
    before = (call) => { if (call.endsWith('/members/31') && calls('/members/31').length === 2) moveTo('2026-12-25T08:00:10Z'); };
    await restart();
    before = () => {};
    assert.match(new Date(Date.now()).toISOString(), /T08:00/);
    assert.strictEqual(theList().id, id);
    assert.strictEqual(saved['open-requests'].day, '2026-12-23');
    moveTo('2026-12-25T17:00:00Z');
    await minute();
    assert.notStrictEqual(theList().id, id);
});
test('!waiting shortly before 9, with nobody who has waited for long: the list stays, because they are still waiting', async () => {
    await fresh({ 31: [], 32: [] }, { at: '2026-12-23T07:00:00Z' });
    await sword('31');
    moveTo('2026-12-23T16:55:00Z');
    await say(AMY, '!waiting');
    const { id } = theList();
    moveTo('2026-12-23T17:00:00Z');
    await minute();
    assert.strictEqual(theList().id, id);
    press(AMY, theList(), '31', 'Handled');
    await quiet();
    moveTo('2026-12-24T17:00:00Z');
    await minute();
    assert.deepStrictEqual(lists(), [], 'and it goes the next day, when nobody is waiting');
});
test('the days when the clock changes: at 9 on the wall, once', async () => {
    for (const [day, nine] of [['2027-03-14', '16'], ['2027-11-07', '17']]) {
        await fresh({ 31: [] }, { at: `${day}T00:00:00Z` });
        await sword('31');
        moveTo(`${day}T${nine - 1}:58:00Z`);
        await minute();
        assert.deepStrictEqual(lists(), [], `${day}, before nine`);
        await minute();
        const { id } = theList();
        for (let i = 0; i < 4; i++) { later(HOUR); await minute(); }
        assert.strictEqual(theList().id, id, day);
    }
});
test('more than fit: a line says how many, and the next one moves up when somebody is done', async () => {
    const ids = Array.from({ length: R.ROWS + 2 }, (_, i) => String(31 + i));
    await morning(Object.fromEntries(ids.map((id) => [id, []])));
    assert.deepStrictEqual(waitingOn(theList()), ids.slice(0, R.ROWS));
    assert.match(words(theList()), /2 more are waiting/);
    press(AMY, theList(), '32', 'XYIAN');
    await quiet();
    assert.deepStrictEqual(waitingOn(theList()), ids.filter((id) => id !== '32').slice(0, R.ROWS));
    assert.match(words(theList()), /1 more is waiting/);
    assert.ok(partsOf(theList().components).length <= 40);
});

// ── Both posts ──────────────────────────────────────────────────────────────

test('a press on the list changes the post of the request too, and the other way round', async () => {
    await morning();
    press(AMY, theList(), '31', 'XYIAN');
    await quiet();
    press(BOB, postAbout('32'), '32', 'ProjectXY');
    await quiet();
    for (const post of [theList(), postAbout('31')]) assert.match(lineOn(post, '31'), new RegExp(`XYIAN Guild Verified\\*\\*, by <@${AMY}>`));
    for (const post of [theList(), postAbout('32')]) assert.match(lineOn(post, '32'), new RegExp(`ProjectXY Guild Verified\\*\\*, by <@${BOB}>`));
    assert.deepStrictEqual(waitingOn(theList()), ['33']);
    assert.deepStrictEqual([postAbout('31'), postAbout('32')].flatMap(buttons), []);
});
test('two officials at once, on the two posts: done once, and the second one hears who was faster', async () => {
    await morning();
    press(AMY, theList(), '31', 'XYIAN');
    press(BOB, postAbout('31'), '31', 'ProjectXY');
    await quiet();
    assert.deepStrictEqual(rolesGiven(), [`31 ${XYIAN}`]);
    assert.strictEqual(toMember('31').length, 2, 'the answer to the ⚔️, and one that they are verified');
    assert.deepStrictEqual(whispers(AMY), []);
    assert.deepStrictEqual(whispers(BOB), [`ℹ️ <@${AMY}> was faster: <@31> has the role **XYIAN Guild Verified** now.`]);
    assert.deepStrictEqual([grantsOf(AMY), grantsOf(BOB)], [1, 0]);
});
test('a button and a command at once: the role, the private message and the point come once', async () => {
    await morning();
    press(AMY, theList(), '31', 'XYIAN');
    await say(BOB, '!newxy <@31>');
    assert.deepStrictEqual(rolesGiven(), [`31 ${XYIAN}`]);
    assert.strictEqual(toMember('31').length, 2);
    assert.strictEqual(grantsOf(AMY) + grantsOf(BOB), 1);
    const slower = grantsOf(AMY) ? replies().at(-1) : whispers(AMY).join();
    assert.match(slower, grantsOf(AMY) ? /already has \*\*XYIAN Guild Verified\*\*/ : /^ℹ️ <@72> was faster/);
});
test('the same official presses twice: once is enough, and nobody is called faster', async () => {
    await morning();
    const list = theList();
    press(AMY, list, '31', 'XYIAN'); press(AMY, list, '31', 'XYIAN');
    await quiet();
    assert.strictEqual(rolesGiven().length, 1);
    assert.match(whispers(AMY).join(), /^ℹ️ You did this already/);
});
test('two members at the same moment: both lines are on the list in the end', async () => {
    await morning();
    const list = theList();
    press(AMY, list, '31', 'XYIAN'); press(BOB, list, '33', 'Handled');
    await quiet();
    assert.match(lineOn(theList(), '31'), /by <@71>/);
    assert.match(lineOn(theList(), '33'), /handled by <@72>/);
    assert.deepStrictEqual(waitingOn(theList()), ['32']);
});

// ── When it does not work ───────────────────────────────────────────────────

/** Nothing has changed: no role, no word to the member, and everybody can still press. */
function stillOpen(userId) {
    assert.ok(!requestOf(userId).closed, 'the request is closed');
    for (const post of [theList(), postAbout(userId)]) assert.strictEqual(buttonsFor(post, userId).length, 4);
    assert.strictEqual(toMember(userId).length, 1);
}
test('somebody without the right presses: only they hear it, the log has it, nothing happens', async () => {
    await morning();
    for (const label of ['XYIAN', 'ProjectXY', 'Handled', 'Remove']) press('33', theList(), '31', label);
    await quiet();
    assert.deepStrictEqual(rolesGiven(), []);
    stillOpen('31');
    assert.strictEqual(whispers('33').length, 4);
    assert.match(whispers('33')[0], /^❌ These buttons are for \*\*Moderator\*\*, /);
    assert.deepStrictEqual(logLines().filter((l) => /Denied/.test(l)).map((l) => /`!(\w+)`/.exec(l)[1]), ['newxy', 'newpxy', 'waiting', 'waiting']);
});
test('a press from a private chat, where there is no server and no member, does nothing', async () => {
    await morning();
    const button = buttonsFor(theList(), '31')[0];
    pressId(AMY, theList(), button.custom_id, { user: memberData(AMY).user });
    await quiet();
    assert.deepStrictEqual(rolesGiven(), []);
    stillOpen('31');
});
test('Discord refuses the role, or does not answer: only the official hears it, and it works later', async () => {
    await morning();
    for (const [i, error] of [no(50013, 'Missing Permissions', 403), new Error('This operation was aborted')].entries()) {
        before = (call) => { if (call.startsWith('PUT /guilds/')) throw error; };
        press(AMY, theList(), '31', 'XYIAN');
        await quiet();
        assert.match(whispers(AMY)[i], new RegExp(`Discord refused the role change: ${error.message}`));
        stillOpen('31');
    }
    before = (call) => { if (call.startsWith('GET /guilds/')) throw no(0, 'Service Unavailable', 503); };
    press(AMY, theList(), '31', 'XYIAN');
    await quiet();
    assert.strictEqual(whispers(AMY)[2], R.text.failed());
    stillOpen('31');
    before = () => {};
    press(AMY, theList(), '31', 'XYIAN');
    await quiet();
    assert.deepStrictEqual(people['31'], [XYIAN]);
    assert.deepStrictEqual(buttonsFor(theList(), '31'), []);
});
test('Discord got the press, but its answer was lost: the official still hears what went wrong', async () => {
    await morning();
    before = (call) => { if (call.startsWith('PUT /guilds/')) throw no(50013, 'Missing Permissions', 403); };
    after = (call) => { if (call.startsWith('POST /interactions/')) throw new Error('other side closed'); };
    press(AMY, theList(), '31', 'XYIAN');
    await quiet();
    assert.match(whispers(AMY).join(), /Discord refused the role change: Missing Permissions/);
    stillOpen('31');
});
test('Discord gave the role, but its answer was lost: it counts, the member hears it, and the post says who did it', async () => {
    await morning();
    after = (call) => { if (call.startsWith('PUT /guilds/')) throw new Error('other side closed'); };
    press(AMY, theList(), '31', 'XYIAN');
    await quiet();
    assert.deepStrictEqual(whispers(AMY), []);
    assert.strictEqual(toMember('31').at(-1), guildVerify.verifiedDm(guildVerify.GUILDS.xyian, 'ours'));
    for (const post of [theList(), postAbout('31')]) assert.match(lineOn(post, '31'), /by <@71>/);
    assert.strictEqual(grantsOf(AMY), 1);
});
test('the role does not exist, or stands above the bot: only the official hears it', async () => {
    await morning();
    for (const [changed, said] of [[ROLES.filter(([id]) => id !== XYIAN), /doesn't exist in this server/], [ROLES.map((r) => (r[0] === XYIAN ? [r[0], r[1], 85] : r)), /sits above my role/]]) {
        roles = changed;
        await restart();
        asked.length = 0;
        press(AMY, theList(), '31', 'XYIAN');
        await quiet();
        assert.match(whispers(AMY).join(), said);
        stillOpen('31');
    }
});
test('the member is gone: the official hears it, and the request closes by itself', async () => {
    await morning();
    delete people['31'];
    press(AMY, theList(), '31', 'XYIAN');
    await quiet();
    assert.deepStrictEqual(whispers(AMY), [R.text.left({ userId: '31' })]);
    assert.deepStrictEqual(logLines().filter((l) => l.includes('Verification list')), ['👋 **Verification list:** `m31` · <@31> left the server, so they are off the list.']);
    assert.strictEqual(lineOn(theList(), '31'), '👋 `m31` · <@31> left the server');
    assert.deepStrictEqual(buttons(postAbout('31')), []);
});
test('somebody gave them a role by hand a moment before the press: no second role, and the official hears why', async () => {
    await morning();
    people['31'] = [PROJECT];
    press(AMY, theList(), '31', 'XYIAN');
    await quiet();
    assert.deepStrictEqual(rolesGiven(), []);
    assert.deepStrictEqual(whispers(AMY), [R.text.hasRole({ userId: '31' }, guildVerify.GUILDS.projectxy)]);
    assert.match(lineOn(theList(), '31'), /^✅ .* has the role \*\*ProjectXY Guild Verified\*\*$/);
});
test('a post cannot be changed at first: the role counts, and the post follows', async () => {
    await morning();
    before = (call) => { if (call.startsWith('PATCH')) throw no(0, 'Service Unavailable', 503); };
    press(AMY, theList(), '31', 'XYIAN');
    await quiet();
    assert.deepStrictEqual(people['31'], [XYIAN]);
    assert.strictEqual(buttonsFor(theList(), '31').length, 4);
    press(BOB, theList(), '31', 'XYIAN');
    await quiet();
    assert.match(whispers(BOB).join(), /was faster/, 'whoever presses the old button hears it');
    before = () => {};
    await minute();
    for (const post of [theList(), postAbout('31')]) assert.match(lineOn(post, '31'), /by <@71>/);
});

// ── Restarts and lost answers ───────────────────────────────────────────────

test('buttons from before a restart work, on both posts', async () => {
    await morning();
    await restart();
    press(AMY, theList(), '31', 'XYIAN');
    press(BOB, postAbout('32'), '32', 'Handled');
    await quiet();
    assert.deepStrictEqual(people['31'], [XYIAN]);
    assert.deepStrictEqual(waitingOn(theList()), ['33']);
    assert.deepStrictEqual([postAbout('31'), postAbout('32')].flatMap(buttons), []);
});
test('stopped between the role and the posts: after the start both posts are right', async () => {
    await morning();
    before = (call) => { if (call.startsWith('PATCH')) throw new Error('the bot was stopped'); };
    press(AMY, theList(), '31', 'XYIAN');
    await quiet();
    before = () => {};
    await restart();
    for (const post of [theList(), postAbout('31')]) assert.match(lineOn(post, '31'), /`m31` · <@31>: \*\*XYIAN Guild Verified\*\*, by <@71>/);
});
test('the list went out, but the answer got lost or the bot was stopped: no second one, and its buttons work', async () => {
    for (const how of ['lost', 'stopped']) {
        await fresh({ 31: [], 32: [] }, { at: '2026-12-22T20:00:00Z' });
        await sword('31'); await sword('32');
        moveTo('2026-12-23T17:00:00Z');
        after = (call, body) => { if (call === `POST /channels/${ROUNDTABLE}/messages` && body.flags === R.COMPONENTS_V2) throw new Error('other side closed'); };
        await minute();
        nonces.clear();                                    // some minutes later, Discord has forgotten them
        const { id } = theList();
        after = () => {};
        if (how === 'stopped') { await restart(); } else press(AMY, theList(), '32', 'Handled');
        await quiet();
        for (let i = 0; i < 3; i++) await minute();
        assert.strictEqual(theList().id, id, how);
        press(AMY, theList(), '31', 'Handled');
        await quiet();
        assert.match(lineOn(theList(), '31'), /handled by/, how);
    }
});
test('Discord says no to the list: tried again until it works, with one line for the log', async () => {
    await fresh({ 31: [] }, { at: '2026-12-22T20:00:00Z' });
    await sword('31');
    moveTo('2026-12-23T17:00:00Z');
    before = (call) => { if (call === `POST /channels/${ROUNDTABLE}/messages`) throw no(50013, 'Missing Permissions', 403); };
    for (let i = 0; i < 8; i++) await minute();
    assert.strictEqual(logged.filter((l) => /list of open verification requests could not be posted/.test(l)).length, 4, 'after 1, 2 and 4 minutes, not every minute');
    before = () => {};
    for (let i = 0; i < 8; i++) await minute();
    assert.deepStrictEqual(waitingOn(theList()), ['31']);
});
test('stopped after the post of a request went out: its buttons work, the member is not asked to wait for nothing', async () => {
    await fresh({ 31: [] });
    after = (call) => { if (call === `POST /channels/${ROUNDTABLE}/messages`) return new Promise(() => {}); };
    send('MESSAGE_REACTION_ADD', { user_id: '31', channel_id: chatOf('31'), message_id: '1031', emoji: { id: null, name: '⚔️' }, type: 0, burst: false });
    await new Promise((r) => setTimeout(r, 40));
    running = 0; after = () => {};
    await restart();
    assert.strictEqual(requestPosts().length, 1);
    await sword('31');
    assert.deepStrictEqual(toMember('31'), [guildVerify.alreadyAskedDm()], 'the officials have it');
    press(AMY, postAbout('31'), '31', 'XYIAN');
    await quiet();
    assert.match(lineOn(postAbout('31'), '31'), /by <@71>/);
});
test('the post of a request is there, but both answers got lost: one post, it is found again, and it follows the answer', async () => {
    for (const again of [false, true]) {
        await fresh({ 31: [] });
        if (again) { await sword('31'); later(8 * DAY); }
        nonces.clear();
        after = (call) => { if (call === `POST /channels/${ROUNDTABLE}/messages`) throw new Error('other side closed'); };
        await sword('31');
        after = () => {};
        assert.strictEqual(toMember('31').at(-1), guildVerify.requestSentDm(), 'it is saved, so it is on the next list in any case');
        const count = again ? 2 : 1;
        assert.strictEqual(requestPosts().length, count);
        for (let i = 0; i < 6; i++) await minute();
        await sword('31');
        assert.strictEqual(toMember('31').at(-1), guildVerify.alreadyAskedDm());
        assert.strictEqual(requestPosts().length, count, 'no second one');
        press(AMY, postAbout('31'), '31', 'XYIAN');
        await quiet();
        for (const post of requestPosts()) { assert.match(lineOn(post, '31'), /by <@71>/); assert.deepStrictEqual(buttons(post), []); }
    }
});
test('nobody knows whether the post of a request is there, and it is not: the member is on the next list', async () => {
    await fresh({ 31: [] }, { at: '2026-12-23T16:30:00Z' });
    before = (call) => { if (call === `POST /channels/${ROUNDTABLE}/messages`) throw no(0, 'Service Unavailable', 503); };
    await sword('31');
    before = () => {};
    assert.deepStrictEqual(requestPosts(), []);
    assert.deepStrictEqual(toMember('31'), [guildVerify.requestSentDm()]);
    moveTo('2026-12-23T17:00:00Z');
    await minute();
    assert.deepStrictEqual(waitingOn(theList()), ['31']);
});
test('Discord refuses the post of a request: the member hears it, and nothing is left of it', async () => {
    await fresh({ 31: [] });
    before = (call) => { if (call === `POST /channels/${ROUNDTABLE}/messages`) throw no(50013, 'Missing Permissions', 403); };
    await sword('31');
    assert.deepStrictEqual(toMember('31'), [guildVerify.requestFailedDm()]);
    assert.deepStrictEqual([saved['open-requests'].requests, saved['open-requests'].posts], [[], []], 'as if nobody had asked');
});
test('the answer to the post of a request got lost, and the second try is refused: the first one is there, so the request counts', async () => {
    await fresh({ 31: [] });
    let tries = 0;
    const toRoundtable = (call) => call === `POST /channels/${ROUNDTABLE}/messages`;
    before = (call) => { if (toRoundtable(call) && ++tries === 2) throw no(50013, 'Missing Permissions', 403); };
    after = (call) => { if (toRoundtable(call)) throw new Error('other side closed'); };
    await sword('31');
    before = after = () => {};
    await minute();
    press(AMY, postAbout('31'), '31', 'XYIAN');
    await quiet();
    assert.match(lineOn(postAbout('31'), '31'), /by <@71>/);
});
test('a button of a request the bot knows nothing about: the official hears which commands still work', async () => {
    await morning();
    const list = theList();
    saved['open-requests'] = { requests: [], posts: [], adopted: 1, day: '2026-12-23' };
    await restart();
    pressId(AMY, list, buttons(list)[0].custom_id);
    await quiet();
    assert.deepStrictEqual(whispers(AMY), [R.text.unknown()]);
});
test('somebody deletes the list by hand: the rest goes on, and the next day there is a new one', async () => {
    await morning();
    delete channels[ROUNDTABLE][theList().id];
    press(AMY, postAbout('31'), '31', 'Handled');
    await quiet();
    assert.match(lineOn(postAbout('31'), '31'), /handled by/);
    await minute();
    assert.deepStrictEqual(lists(), []);
    moveTo('2026-12-24T17:00:00Z');
    await minute();
    assert.deepStrictEqual(waitingOn(theList()), ['32', '33']);
});

// ── Closing by itself, and asking again ─────────────────────────────────────

test('the role by command, by hand, or the member leaves: the posts say so', async () => {
    await morning({ 31: [], 32: [], 33: [], 34: [] });
    await say(BOB, '!verify <@31> xy');
    people['32'] = [PROJECT];
    send('GUILD_MEMBER_UPDATE', { guild_id: SERVER, ...memberData('32') });
    delete people['33'];
    send('GUILD_MEMBER_REMOVE', { guild_id: SERVER, user: { id: '33', username: 'm33' } });
    await minute();
    for (const [id, line] of [['31', /by <@72>/], ['32', /^✅ .* has the role \*\*ProjectXY Guild Verified\*\*$/], ['33', /^👋 .*left the server$/]]) {
        for (const post of [theList(), postAbout(id)]) { assert.match(lineOn(post, id), line); assert.deepStrictEqual(buttonsFor(post, id), []); }
    }
    assert.deepStrictEqual(waitingOn(theList()), ['34']);
});
test('looking who is done costs nothing while nobody is', async () => {
    await morning();
    await minute();
    asked.length = 0;
    for (let i = 0; i < 5; i++) await minute();
    assert.deepStrictEqual(asked, []);
});
test('Discord in trouble does not close a request', async () => {
    await morning();
    before = (call) => { if (call.startsWith('GET /guilds/')) throw no(0, 'Service Unavailable', 503); };
    await restart();                                       // the new one knows nobody, so it has to ask
    for (let i = 0; i < 3; i++) await minute();
    assert.ok(calls('GET /guilds/').length);
    for (const id of ['31', '32', '33']) stillOpen(id);
});
test('whoever lost the role asks again and gets a new post at once', async () => {
    await morning();
    press(AMY, theList(), '31', 'XYIAN');
    await quiet();
    await getsRoles('31', []);
    const count = requestPosts().length;
    await sword('31');
    assert.strictEqual(requestPosts().length, count + 1);
    assert.strictEqual(toMember('31').at(-1), guildVerify.requestSentDm());
    assert.strictEqual(buttonsFor(postAbout('31'), '31').length, 4);
    assert.strictEqual(saved['open-requests'].requests.filter((r) => r.userId === '31').length, 2);
});
test('"Remove" takes the name off like "Handled", and the post and the file say that it was this one, and who pressed it', async () => {
    await fresh({ 31: [], 32: [] });
    await sword('31'); await sword('32');
    asked.length = 0;
    press(AMY, postAbout('31'), '31', 'Remove'); press(BOB, postAbout('32'), '32', 'Handled');
    await quiet();
    assert.deepStrictEqual(rolesGiven(), []);
    assert.strictEqual(toMember('31').length, 1, 'no private message');
    assert.strictEqual(lineOn(postAbout('31'), '31'), `🗑️ \`m31\` · <@31>: removed by <@${AMY}>`);
    assert.strictEqual(lineOn(postAbout('32'), '32'), `☑️ \`m32\` · <@32>: handled by <@${BOB}>`);
    assert.deepStrictEqual(buttons(postAbout('31')), []);
    assert.deepStrictEqual([requestOf('31').closed.how, requestOf('31').closed.by, requestOf('32').closed.how], ['removed', AMY, 'handled']);
    assert.ok(requestOf('31').closed.at > 0, 'when');
    assert.strictEqual(grantsOf(AMY), 0);
    assert.deepStrictEqual(whispers(AMY), [], 'the post is the answer');
});
test('"Remove", and they press again: for a week they hear that an official has looked at it. After that it is a new request', async () => {
    await fresh({ 31: [] });
    await sword('31');
    press(AMY, postAbout('31'), '31', 'Remove');
    await quiet();
    later(3 * DAY);
    await sword('31');
    assert.strictEqual(toMember('31').at(-1), guildVerify.alreadyHandledDm());
    assert.strictEqual(requestPosts().length, 1);
    later(4 * DAY);
    await sword('31');
    assert.strictEqual(toMember('31').at(-1), guildVerify.requestSentDm());
    assert.strictEqual(requestPosts().length, 2);
});
test('somebody on the list leaves: within a minute they are off it, the post says so, and #debug-logs has one line that pings nobody', async () => {
    await morning();
    const before = logLines().length;
    await leaves('32');
    await minute();
    assert.deepStrictEqual(waitingOn(theList()), ['31', '33']);
    assert.strictEqual(lineOn(theList(), '32'), '👋 `m32` · <@32> left the server');
    assert.strictEqual(requestOf('32').closed.how, 'left');
    const lines = logLines().slice(before).filter((l) => l.includes('<@32>'));
    assert.deepStrictEqual(lines, ['👋 **Verification list:** `m32` · <@32> left the server, so they are off the list.']);
    assert.deepStrictEqual(inChannel(DEBUG).find((m) => words(m) === lines[0]).allowed_mentions.parse, []);
    await minute(); await minute();
    assert.strictEqual(logLines().filter((l) => l.includes('Verification list')).length, 1, 'once');
});
test('somebody left before 9: the list of that morning is made without them', async () => {
    await fresh({ 31: [], 32: [] }, { at: '2026-12-22T20:00:00Z' });
    for (const id of ['31', '32']) { await sword(id); later(HOUR); }
    moveTo('2026-12-23T16:58:30Z');
    delete people['32'];                                                    // Discord never told the bot
    await minute(); await minute();
    assert.deepStrictEqual(waitingOn(theList()), ['31']);
    assert.ok(!words(theList()).includes('<@32>'));
    assert.deepStrictEqual(logLines().filter((l) => l.includes('Verification list')), ['👋 **Verification list:** `m32` · <@32> left the server, so they are off the list.'], 'with the name');
});
test('somebody left while the bot was away, and it never saw them: the line in #debug-logs still has the name', async () => {
    await morning();
    delete people['32'];
    await restart();
    await minute();
    assert.strictEqual(requestOf('32').closed.how, 'left');
    assert.deepStrictEqual(logLines().filter((l) => l.includes('Verification list')), ['👋 **Verification list:** `m32` · <@32> left the server, so they are off the list.']);
});
test('somebody who was taken off with "Handled" or "Remove" leaves: no line, because they were on no list', async () => {
    await morning();
    press(AMY, theList(), '31', 'Handled'); press(AMY, theList(), '32', 'Remove');
    await quiet();
    await leaves('31'); await leaves('32');
    await minute(); await minute();
    assert.deepStrictEqual(logLines().filter((l) => l.includes('Verification list')), []);
    assert.deepStrictEqual([requestOf('31').closed.how, requestOf('32').closed.how], ['handled', 'removed']);
});
test('"Handled", and they press again: for a week they hear that an official has looked at it, not that somebody still has it', async () => {
    await fresh({ 31: [] });
    await sword('31');
    press(AMY, postAbout('31'), '31', 'Handled');
    await quiet();
    for (const day of [2, 6]) {
        later(day === 2 ? 2 * DAY : 4 * DAY);
        await sword('31');
        assert.strictEqual(toMember('31').at(-1), guildVerify.alreadyHandledDm(), `after ${day} days`);
        assert.strictEqual(requestPosts().length, 1);
    }
    later(DAY);
    await sword('31');
    assert.strictEqual(toMember('31').at(-1), guildVerify.requestSentDm());
    assert.strictEqual(requestPosts().length, 2);
});
test('"Handled", and then they had the role and lost it, or left and came back: what they ask now is new', async () => {
    for (const how of ['role', 'left']) {
        await fresh({ 31: [] });
        await sword('31');
        press(AMY, postAbout('31'), '31', 'Handled');
        await quiet();
        if (how === 'role') { await say(AMY, '!newxy <@31>'); await getsRoles('31', people['31']); } else await leaves('31');
        await minute();
        if (how === 'role') await getsRoles('31', []); else await joins('31');
        later(HOUR);
        await restart();
        await sword('31', saved['welcome-dm-messages'].filter(([, { userId }]) => userId === '31').at(-1)[0]);
        assert.strictEqual(toMember('31').at(-1), guildVerify.requestSentDm(), how);
        assert.strictEqual(buttonsFor(postAbout('31'), '31').length, 4, how);
        assert.match(JSON.stringify(saved['open-requests'].requests[0].closed), /"how":"handled".*"by":"71"/, 'who answered the first one is still known');
    }
});
test('an official put them on the list and somebody pressed "Handled": the first ⚔️ of their own reaches the officials', async () => {
    await fresh({ 31: [] });
    await say(AMY, '!waiting <@31>');
    press(BOB, theList(), '31', 'Handled');
    await quiet();
    later(DAY);
    await sword('31');
    assert.deepStrictEqual(toMember('31'), [guildVerify.requestSentDm()]);
    assert.strictEqual(requestPosts().length, 1);
    press(BOB, postAbout('31'), '31', 'Handled');
    await quiet();
    await sword('31');
    assert.strictEqual(toMember('31').at(-1), guildVerify.alreadyHandledDm(), 'the second one is held back like any other');
});
test('the role was taken away again a moment later: whoever asks then gets a post of their own, not the old one', async () => {
    await fresh({ 31: [] });
    await sword('31');
    press(AMY, postAbout('31'), '31', 'XYIAN');
    await quiet();
    people['31'] = [];
    send('GUILD_MEMBER_UPDATE', { guild_id: SERVER, ...memberData('31') });
    await sword('31');
    assert.strictEqual(requestPosts().length, 2);
    assert.strictEqual(buttonsFor(postAbout('31'), '31').length, 4);
});
test('pressed again after a week without an answer: a second post, the same place on the list, and one press answers all', async () => {
    await morning();
    later(8 * DAY);
    await sword('31');
    const posts = requestPosts().filter((m) => words(m).includes('<@31>'));
    assert.strictEqual(posts.length, 2);
    assert.match(words(posts[1]), /pressed ⚔️ to be verified again\. They first asked/);
    await minute();
    assert.deepStrictEqual(waitingOn(theList()), ['31', '32', '33']);
    press(AMY, theList(), '31', 'XYIAN');
    await quiet();
    for (const post of [...posts, theList()]) assert.match(lineOn(channels[ROUNDTABLE][post.id], '31'), /by <@71>/);
});

// ── Forgetting somebody ─────────────────────────────────────────────────────

/** Everything the officials can read, or null when somebody is in none of it. */
const readsOf = (userId) => inChannel(ROUNDTABLE).filter((m) => new RegExp(`<@${userId}>|\`m${userId}\``).test(JSON.stringify(m))).map(words);
const inFile = (userId) => JSON.stringify(saved['open-requests']).includes(`"${userId}"`);
const DELETED = '⚔️ **Guild verification request**\n🧹 The bot has deleted this request.';
/** A promise and the function that keeps it. The runner opens whatever a failed test left closed, or the next one would wait for good. */
const gates = [];
const gate = () => { let open; const until = new Promise((r) => { open = r; }); gates.push(open); return { open, until }; };

test('forgotten while they wait: the post and the list lose them, the others keep their place and their buttons', async () => {
    await morning();
    const own = postAbout('31'), old = copy(own), others = saved['open-requests'].requests.filter((r) => r.userId !== '31');
    assert.strictEqual(await desk.removeMember('31'), 0, 'no post is left as it was');
    assert.deepStrictEqual([readsOf('31'), inFile('31'), words(own), buttons(own)], [[], false, DELETED, []]);
    assert.deepStrictEqual([waitingOn(theList()), saved['open-requests'].requests], [['32', '33'], others]);
    assert.match(words(theList()), /2 members are waiting/);
    pressId(AMY, old, buttons(old)[0].custom_id);                            // an app that still shows the old buttons
    await quiet();
    assert.deepStrictEqual([whispers(AMY), rolesGiven()], [[R.text.unknown()], []]);
    press(BOB, theList(), '32', 'XYIAN');
    await quiet();
    assert.match(lineOn(theList(), '32'), /by <@72>/);
    await minute();
    await restart();
    await minute();
    assert.deepStrictEqual([readsOf('31'), inFile('31'), waitingOn(theList())], [[], false, ['33']]);
});
test('forgotten after they had their answer: the posts from the last 30 days lose the name as well, also after a restart', async () => {
    await morning();
    press(AMY, theList(), '31', 'XYIAN'); press(AMY, theList(), '32', 'Handled');
    await quiet(); await minute();
    await restart();
    later(20 * DAY);
    const own = postAbout('31');
    assert.strictEqual(await desk.removeMember('31'), 0);
    assert.deepStrictEqual([readsOf('31'), inFile('31'), words(own)], [[], false, DELETED]);
    assert.match(lineOn(postAbout('32'), '32'), /handled by <@71>/, 'nobody else');
    later(11 * DAY);
    await minute();
    assert.deepStrictEqual(saved['open-requests'].posts.filter((p) => !p.list && p.ids.length === 1 && p.done === 1), [], 'and after the 30 days the bot forgets which posts these were');
});
test('an official is forgotten: their name goes from what they answered and whom they put on the list, and the requests go on', async () => {
    await morning({ 31: [], 32: [], 33: [], 34: [] });
    press(AMY, theList(), '31', 'XYIAN'); press(AMY, theList(), '32', 'Handled');
    await quiet();
    people['35'] = [];
    await say(AMY, '!waiting <@35>');
    await sword('35');
    const waits = waitingOn(theList());
    assert.strictEqual(await desk.removeMember(AMY), 0);
    assert.ok(!inFile(AMY));
    assert.deepStrictEqual(readsOf(AMY), []);
    assert.deepStrictEqual([lineOn(postAbout('31'), '31'), lineOn(postAbout('32'), '32')], ['✅ `m31` · <@31>: **XYIAN Guild Verified**, by an official', '☑️ `m32` · <@32>: handled by an official']);
    assert.match(lineOn(theList(), '35'), /added by an official <t:/);
    assert.deepStrictEqual(waitingOn(theList()), waits);
    later(DAY);
    await sword('32');
    assert.strictEqual(toMember('32').at(-1), guildVerify.alreadyHandledDm(), 'what an official has looked at does not come back');
    press(BOB, theList(), '35', 'ProjectXY');
    await quiet();
    assert.deepStrictEqual(people['35'], [PROJECT]);
    pressId(BOB, theList(), `gv:${requestOf('31').id}:xyian:x`);
    await quiet();
    assert.strictEqual(whispers(BOB).at(-1), 'ℹ️ An official was faster: <@31> has the role **XYIAN Guild Verified** now.');
});
test('Discord does not take the change of a post: the desk says how many, and changes them later, also after a restart and 30 days on', async () => {
    for (const how of ['later', 'restart']) {
        await morning();
        press(AMY, theList(), '31', 'Handled');
        await quiet();
        before = (call) => { if (call.startsWith('PATCH')) throw no(0, 'Service Unavailable', 503); };
        assert.strictEqual(await desk.removeMember('31'), 2, 'the own post and the list');
        assert.strictEqual(inFile('31'), false, 'what is saved is gone all the same');
        asked.length = 0;
        assert.strictEqual(await desk.removeMember('31'), 2, 'typed again: they are still as they were');
        assert.strictEqual(calls('PATCH').length, 2, 'and it did try again, without waiting for the next minute');
        await minute();
        assert.strictEqual(readsOf('31').length, 2);
        before = () => {};
        if (how === 'restart') await restart(); else for (let i = 0; i < 9; i++) await minute();
        assert.deepStrictEqual(readsOf('31'), [], how);
    }
});
test('forgotten while an official gives them the role: that ends first, and nothing of it is saved', async () => {
    await morning();
    const { open, until } = gate();
    before = (call) => (call.startsWith('PUT /guilds/') ? until : undefined);
    press(AMY, theList(), '31', 'XYIAN');
    await new Promise((r) => setTimeout(r, 30));
    let done = false;
    const forgetting = desk.removeMember('31').then(() => { done = true; });
    press(BOB, theList(), '31', 'ProjectXY');
    await new Promise((r) => setTimeout(r, 30));
    assert.strictEqual(done, false);
    open();
    await forgetting; await quiet();
    assert.deepStrictEqual([people['31'], inFile('31'), readsOf('31')], [[XYIAN], false, []]);
    assert.deepStrictEqual(whispers(BOB), [R.text.unknown()], 'who comes after that hears that the request is gone');
});
test('an official is forgotten in the middle of what they do for somebody else: that ends first, it counts, and their name is nowhere', async () => {
    const given = `✅ \`m31\` · <@31>: **XYIAN Guild Verified**, by an official`;
    const cases = {
        'a button, and the role takes a while': [/^PUT \/guilds\//, () => press(AMY, theList(), '31', 'XYIAN'), given],
        'a button, and Discord takes a while to hear of it': [/^POST \/interactions\//, () => press(AMY, theList(), '31', 'XYIAN'), given],
        '"Handled"': [/^POST \/interactions\//, () => press(AMY, theList(), '31', 'Handled'), '☑️ `m31` · <@31>: handled by an official'],
        'the command': [/^PUT \/guilds\//, () => say(AMY, '!newxy <@31>'), given],
        '!waiting @user': [/^GET \/guilds\/10\/members\/35$/, () => say(AMY, '!waiting <@35>'), null],
    };
    for (const [what, [slow, act, line]] of Object.entries(cases)) {
        await morning();
        people['35'] = [];
        const { open, until } = gate();
        let held = 0;
        before = (call) => (slow.test(call) && !held++ ? until : undefined);
        act();
        for (let i = 0; i < 50 && !held; i++) await new Promise((r) => setTimeout(r, 5));
        assert.strictEqual(held, 1, what);
        let done = false;
        const forgetting = desk.removeMember(AMY).then((left) => { done = true; return left; });
        await new Promise((r) => setTimeout(r, 30));
        assert.strictEqual(done, false, `${what}: it would save who it was after the deletion`);
        open();
        assert.strictEqual(await forgetting, 0, what);
        assert.deepStrictEqual([inFile(AMY), readsOf(AMY)], [false, []], what);
        await quiet(); await minute();
        assert.deepStrictEqual([inFile(AMY), readsOf(AMY)], [false, []], `${what}, a minute later`);
        if (line) assert.deepStrictEqual([waitingOn(theList()), lineOn(postAbout('31'), '31'), people['31']], [['32', '33'], line, what === '"Handled"' ? [] : [XYIAN]], what);
        else { assert.deepStrictEqual(waitingOn(theList()), ['31', '32', '33', '35'], what); assert.match(lineOn(theList(), '35'), /added by an official <t:/); }
    }
});
test('…also what they start while the posts are being written again, whether it ends before that or after. What somebody else is doing is not waited for', async () => {
    for (const label of ['Handled', 'ProjectXY']) {
        await morning();
        press(AMY, theList(), '31', 'Handled');
        await quiet();
        const edit = gate(), role = gate(), other = gate();
        before = (call, body) => (call.startsWith('PATCH') && /by an official/.test(JSON.stringify(body)) ? edit.until : call.startsWith(`PUT /guilds/${SERVER}/members/32/`) ? role.until : call.startsWith('PUT /guilds/') ? other.until : undefined);
        press(BOB, theList(), '33', 'XYIAN');
        const forgetting = desk.removeMember(AMY);
        await new Promise((r) => setTimeout(r, 30));
        press(AMY, theList(), '32', label);
        await new Promise((r) => setTimeout(r, 30));
        edit.open();
        await new Promise((r) => setTimeout(r, 30));
        role.open();
        assert.strictEqual(await forgetting, 0);
        assert.deepStrictEqual([inFile(AMY), readsOf(AMY), Boolean(requestOf('32').closed), requestOf('33').closed], [false, [], true, undefined], label);
        other.open();
        await quiet();
        assert.match(lineOn(theList(), '33'), /by <@72>/, 'the other official keeps the name');
        assert.deepStrictEqual([inFile(AMY), readsOf(AMY)], [false, []], label);
    }
});
test('forgotten while a post with their name is on its way: it is written again when it is there', async () => {
    // Their own post, an edit of it, and the list.
    const cases = {
        own: async () => { send('MESSAGE_REACTION_ADD', { user_id: '34', channel_id: chatOf('34'), message_id: '1034', emoji: { id: null, name: '⚔️' }, type: 0, burst: false }); return '34'; },
        edit: async () => { press(AMY, postAbout('32'), '32', 'Handled'); return '32'; },
        list: async () => { say(AMY, '!waiting'); return '33'; },
    };
    for (const [what, doIt] of Object.entries(cases)) {
        await morning({ 31: [], 32: [], 33: [], 34: [] });
        if (what === 'own') { press(AMY, theList(), '34', 'XYIAN'); await quiet(); await getsRoles('34', []); }
        const { open, until } = gate();
        let held = 0;
        before = (call) => { const mine = what === 'edit' ? call.startsWith('PATCH') : call === `POST /channels/${ROUNDTABLE}/messages`; if (!mine || held++) return undefined; return until; };
        const userId = await doIt();
        for (let i = 0; i < 50 && !held; i++) await new Promise((r) => setTimeout(r, 5));
        assert.strictEqual(held, 1, what);
        const forgetting = desk.removeMember(userId);
        await new Promise((r) => setTimeout(r, 20));
        open();
        await forgetting; await quiet(); await minute();
        assert.deepStrictEqual([readsOf(userId), inFile(userId)], [[], false], what);
        assert.ok(waitingOn(theList()).includes('31'), `${what}: the others are still there`);
    }
});
test('`!forget` puts a clean state in the place of this one: the posts follow, and it hears when that could not be saved', async () => {
    await morning();
    const { saveState } = stateStore;
    stateStore.saveState = () => false;
    try { assert.strictEqual(desk.replace(R.withoutMember(desk.state(), '31')), false); } finally { stateStore.saveState = saveState; }
    await quiet();
    assert.deepStrictEqual(readsOf('31'), []);
    assert.strictEqual(desk.replace(desk.state()), true);
    assert.ok(!inFile('31'));
});
test('a forgotten member presses ⚔️ again, a moment or an hour later: a new request at once, like from anybody', async () => {
    for (const ms of [1000, HOUR]) {
        await fresh({ 31: [], 32: [] });
        await sword('31');
        press(AMY, postAbout('31'), '31', 'Handled');
        await quiet();
        await desk.removeMember('31');
        saved['welcome-dm-messages'] = saved['welcome-dm-messages'].filter(([, { userId }]) => userId !== '31');       // which the command takes out as well
        (channels[chatOf('31')] ??= {})['1031'] = { id: '1031', channel_id: chatOf('31'), type: 0, content: '', author: { id: ELDER, username: 'elder' }, embeds: [{ title: 'Welcome to Arch 2 Addicts!' }] };
        await restart();
        later(ms);
        await sword('31');
        assert.strictEqual(toMember('31').at(-1), guildVerify.requestSentDm());
        assert.strictEqual(requestPosts().length, 2, 'not the old post, which has no buttons');
        assert.strictEqual(buttonsFor(postAbout('31'), '31').length, 4);
    }
});

// ── The first start ─────────────────────────────────────────────────────────

test('requests from before this version are on the first list, and only once taken over', async () => {
    const at = Date.parse('2026-12-20T12:00:00Z');
    const welcomes = [['1041', { userId: '41', username: 'm41', asked: at }], ['1042', { userId: '42', username: 'm42', asked: at + HOUR }], ['1043', { userId: '43', username: 'm43', asked: at }], ['1044', { userId: '44', username: 'm44', asked: at }]];
    await fresh({ 31: [] }, { welcomes, at: '2026-12-23T18:00:00Z', start: false });
    Object.assign(people, { 41: [], 42: [], 43: [XYIAN] });                      // 43 is verified by now, 44 is gone
    await restart();
    assert.deepStrictEqual(waitingOn(theList()), ['41', '42']);
    assert.ok(!/<@4[34]>/.test(words(theList())));
    for (const id of ['41', '42']) press(AMY, theList(), id, 'Handled');
    await quiet();
    moveTo('2026-12-24T18:00:00Z');
    await minute();
    assert.deepStrictEqual(lists(), []);
    later(31 * DAY);
    await minute();
    assert.deepStrictEqual(saved['open-requests'].requests, [], 'the answers are gone by now, but what the welcome messages say is not');
    await restart();
    later(DAY);
    await minute();
    assert.deepStrictEqual(lists(), []);
});

// ── !waiting ────────────────────────────────────────────────────────────────

test('!waiting: the list at once, also with who asked just now, in the place of the one from this morning', async () => {
    await morning();
    const old = theList();
    people['34'] = []; saved['welcome-dm-messages'].push(['1034', { userId: '34', username: 'm34' }]);
    await restart();
    await sword('34');
    await say(AMY, '!waiting');
    assert.notStrictEqual(theList().id, old.id);
    assert.deepStrictEqual(waitingOn(theList()), ['31', '32', '33', '34']);
    assert.deepStrictEqual(replies(), [], 'the list is the answer');
    press(BOB, theList(), '34', 'ProjectXY');
    await quiet();
    assert.deepStrictEqual(people['34'], [PROJECT]);
    const { id } = theList();
    later(HOUR);
    await minute();
    assert.strictEqual(theList().id, id, 'the one of this day is done');
});
test('!waiting in another channel: the list is where the officials are, and the answer leads to it', async () => {
    await morning();
    await say(AMY, '!waiting', CROSS);
    assert.deepStrictEqual(replies(CROSS), [`📋 [Here is the list](https://discord.com/channels/${SERVER}/${ROUNDTABLE}/${theList().id}).`]);
    assert.ok(inChannel(CROSS).every((m) => !buttons(m).length));
});
test('!waiting with nobody on it says so, and posts no list', async () => {
    await fresh({ 31: [] });
    await say(AMY, '!waiting');
    assert.deepStrictEqual(replies(), [R.text.nobody()]);
    assert.deepStrictEqual(lists(), []);
});
test('!waiting before 9 does not take the place of the list at 9', async () => {
    await fresh({ 31: [] }, { at: '2026-12-22T20:00:00Z' });
    await sword('31');
    moveTo('2026-12-23T16:30:00Z');
    await say(AMY, '!waiting');
    const { id } = theList();
    moveTo('2026-12-23T17:00:00Z');
    await minute();
    assert.notStrictEqual(theList().id, id);
});
test('!waiting @user, several at once: who is on the list now, who was already, who is verified, who is a bot', async () => {
    await fresh({ 31: [], 32: [], 33: [], 34: [PROJECT], 666: [] });
    await sword('31');
    await say(AMY, '!waiting <@31> <@32><@33> <@34> <@666> <@32>');
    const [answer] = replies();
    assert.match(answer, /✅ On the list now: <@32>, <@33>\n/);
    assert.match(answer, /ℹ️ On the list already: <@31> \(asked <t:\d+:R>\)\n/);
    assert.match(answer, /ℹ️ Verified already: <@34> \(\*\*ProjectXY Guild Verified\*\*\)\n/);
    assert.match(answer, /❌ <@666> is a bot/);
    assert.deepStrictEqual(waitingOn(theList()), ['31', '32', '33']);
    assert.deepStrictEqual(requestOf('32').by, AMY);
    press(BOB, theList(), '32', 'XYIAN');
    await quiet();
    assert.deepStrictEqual(people['32'], [XYIAN]);
    assert.ok(toMember('32').at(-1).includes('Thank you'));
    assert.ok(inChannel(ROUNDTABLE).every((m) => m.allowed_mentions.parse.length === 0 && !m.allowed_mentions.users), 'nobody is pinged');
});
test('the list says what somebody is called in the server too, because the app may show their tag as "@unknown-user"', async () => {
    nicks = { 31: 'Ice Queen', 32: 'M32' };
    try {
        await fresh({ 31: [], 32: [] });
        await say(AMY, '!waiting <@31> <@32>');
        const words = partsOf(theList().components).map((c) => c.content || '').join('\n');
        assert.match(words, /\*\*Ice Queen\*\* · `m31` · <@31> · added by/);
        assert.match(words, /`m32` · <@32> · added by/, 'the same name twice helps nobody');
    } finally { nicks = {}; }
});
test('somebody an official put on the list is on the one of the next morning, however short ago that was', async () => {
    await fresh({ 31: [] }, { at: '2026-12-23T16:50:00Z' });
    await say(AMY, '!waiting <@31>');
    await sword('31');
    assert.deepStrictEqual(toMember('31'), [guildVerify.alreadyAskedDm()], 'the officials know about them');
    moveTo('2026-12-23T17:00:00Z');
    await minute();
    assert.deepStrictEqual(waitingOn(theList()), ['31']);
});
test('!waiting @user for somebody who is on it already, or is verified, posts no new list', async () => {
    await morning();
    const { id } = theList();
    people['34'] = [XYIAN];
    await say(AMY, '!waiting <@31> <@34>');
    assert.strictEqual(theList().id, id);
    assert.match(replies()[0], /On the list already: <@31>[^]*Verified already: <@34>/);
});
test('!waiting @user, and the list cannot be posted: they are on it all the same', async () => {
    await fresh({ 31: [] });
    before = (call, body) => { if (call.startsWith('POST /channels/') && body.flags === R.COMPONENTS_V2) throw no(0, 'Service Unavailable', 503); };
    await say(AMY, '!waiting <@31>');
    assert.match(replies()[0], /On the list now: <@31>\n⚠️ .*may be missing/);
    before = () => {};
    await say(AMY, '!waiting');
    assert.deepStrictEqual(waitingOn(theList()), ['31']);
});
test('!waiting, and only the reply fails: nobody reads that the list is missing, because it is there', async () => {
    for (const lost of [false, true]) {
        await fresh({ 31: [] });
        const fail = (call) => { if (call === `POST /channels/${CROSS}/messages`) { before = after = () => {}; throw no(0, 'Service Unavailable', 503); } };
        if (lost) after = fail; else before = fail;
        await say(AMY, '!waiting <@31>', CROSS);
        assert.deepStrictEqual(waitingOn(theList()), ['31']);
        assert.ok(!replies(CROSS).some((r) => r.includes(R.text.listFailed())), replies(CROSS).join('\n'));
        assert.ok(logged.some((l) => /!waiting: could not reply/.test(l)), logged.join('\n'));
    }
});
test('!waiting, and the answer to the list gets lost: the official does not read that there is none', async () => {
    await fresh({ 31: [] });
    after = (call, body) => { if (call === `POST /channels/${ROUNDTABLE}/messages` && body.flags === R.COMPONENTS_V2) throw new Error('other side closed'); };
    await say(AMY, '!waiting <@31>');
    assert.match(replies()[0], /^✅ On the list now: <@31>\n⚠️ .*may be missing/);
    after = () => {};
    await minute();
    assert.deepStrictEqual(waitingOn(theList()), ['31']);
});
test('!waiting @user, and something is wrong with some of them: every name is in the answer', async () => {
    await fresh({ 31: [], 32: [], 34: [] });
    delete people['32'];
    before = (call) => { if (call.endsWith('/members/34')) throw no(0, 'Service Unavailable', 503); };
    send('MESSAGE_CREATE', { id: String(7000 + seq++), channel_id: ROUNDTABLE, guild_id: SERVER, type: 0, content: '!waiting <@31> <@32> <@34> @m35 `Joe', author: { id: AMY, username: 'm71' }, member: { roles: people[AMY] },
        timestamp: new Date().toISOString(), attachments: [], embeds: [], mentions: ['31', '32', '34'].map((id) => memberData(id).user), mention_roles: [] });
    await quiet();
    const [answer] = replies();
    assert.match(answer, /^✅ On the list now: <@31>$/m);
    assert.match(answer, /^❌ <@32> is not in this server\.$/m);
    assert.match(answer, /^❌ <@34>: .*try again/m, 'nobody knows whether they are here');
    assert.match(answer, /^❌ Left out: `@m35 'Joe`\. .*turns blue/m);
    assert.deepStrictEqual(waitingOn(theList()), ['31']);
});
test('put on the list by an official: the list says by whom, and their own first ⚔️ is not called another one', async () => {
    await fresh({ 31: [] });
    await say(AMY, '!waiting <@31>');
    const { at } = requestOf('31');
    assert.strictEqual(lineOn(theList(), '31'), `\`m31\` · <@31> · added by <@71> <t:${Math.floor(at / 1000)}:R>`);
    await say(BOB, '!waiting <@31>');
    assert.match(replies().at(-1), /^ℹ️ On the list already: <@31> \(added by <@71> <t:\d+:R>\)$/);
    later(8 * DAY);
    await sword('31');
    assert.match(words(postAbout('31')), /pressed ⚔️ to be verified\. <@71> put them on the list <t:\d+:R>\./);
});
test('!waiting is for officials', async () => {
    await morning();
    const { id } = theList();
    await say('31', '!waiting <@32>');
    assert.match(replies()[0], /`!waiting` needs \*\*Moderator\*\*/);
    assert.strictEqual(theList().id, id);
});
test('!help names it, for officials', () => {
    const lines = helpAbout(/!waiting/);
    assert.deepStrictEqual(Object.keys(lines), ['officials']);
    assert.match(lines.officials[0], /^`!waiting`: .*`!waiting @user`/);
});
test('the picture votes still get their presses through the one listener', async () => {
    await fresh();
    channels[CROSS] = {};
    pressId(AMY, { id: '1', channel_id: CROSS, type: 0, content: '', author: { id: ELDER, username: 'elder' }, components: [] }, 'pv:gone:0');
    await quiet();
    assert.match(asked.find((a) => a.call.startsWith('POST /interactions/'))?.body.data?.content || '', /closed/);
});

(async () => {
    const only = process.argv[2];
    let failed = 0;
    const chosen = tests.filter(([name]) => !only || name.includes(only));
    for (const [name, fn] of chosen) {
        try { await fn(); real.log(`  ✓ ${name}`); }
        catch (e) { failed++; real.error(`  ✗ ${name}\n    ${only ? e.stack : e.message}${only ? `\n${logged.join('\n')}` : ''}`); }
        for (const open of gates.splice(0)) open();
    }
    real.log(failed ? `\n${failed} failed` : `\nAll ${chosen.length} passed`);
    process.exit(failed ? 1 : 0);                          // the health server and the timers keep running otherwise
})();
