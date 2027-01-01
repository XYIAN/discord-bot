'use strict';

// Suggestions by one tap, and what Arch AI could not answer. Run:
//   node xyian-bot-project/test/saved-answers.bot.test.js
//
// Drives the REAL bot.js through the real client, as open-requests.bot.test.js does. Made up are only its two ends:
// the packets Discord sends, and client.rest.request, which answers what the bot asks. That half keeps the messages, so
// a test looks at what stands in the channel afterwards. The clock is ours too, and restart() loads bot.js again with
// nothing but what was saved.
process.env.OPENAI_API_KEY = 'test';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = '1';
process.env.PORT = '0';
delete process.env.CONTRIBUTORS;

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Client, Status } = require('discord.js');
const OpenAI = require('openai');
const stateStore = require('../lib/state-store');
const S = require('../lib/saved-answers');
const { refOf } = S;
const { findKnowledgeGaps } = require('../lib/knowledge-gaps');

const SERVER = '10', ELDER = '900', AMY = '71', BOB = '72';                  // Amy and Bob are officials
const ANA = '31', BEN = '32', CAT = '33', EVE = '34', ZOE = '35';           // Zoe has no AI role, Eve may send pictures
const ROUNDTABLE = '1498069222801277038', DEBUG = '1424329611969433703', ARCH_AI = '1424322391160393790', WIKI = '1421930658737164531', GUILD = '1424140203152375989', TRAP = '1585748042173259980', SECRET = '55', RECRUIT = '1419944464608268410', THREAD = '56', CLOSED_THREAD = '57', GUILD_THREAD = '58';
const MOD = '30', AI = '40', LEGEND = '41', SCHOLAR = '42', SAGE = '43', TOP = '90';
const HOUR = 60 * 60 * 1000, DAY = 24 * HOUR;
const VIEW = '1024';

// ── Files stay in memory ────────────────────────────────────────────────────

const saved = {};
const copy = (x) => JSON.parse(JSON.stringify(x));
const LEDGER = path.join(__dirname, '..', 'data', 'suggestions.json'), KNOWLEDGE = path.join(__dirname, '..', 'data', 'knowledge.json');
const files = {}, readFile = fs.readFileSync;
/** What cannot be written right now. */
let broken = [];
stateStore.loadState = (name, defaults) => (name in saved ? copy(saved[name]) : defaults);
stateStore.saveState = (name, value) => {
    if (broken.includes(name)) return false;
    if (name === 'suggestions') files[LEDGER] = JSON.stringify(value); else saved[name] = copy(value);
    return true;
};
fs.readFileSync = (file, ...rest) => (file in files ? files[file] : readFile(file, ...rest));
fs.writeFileSync = (file, data) => { files[file] = String(data); };
fs.renameSync = (from, to) => { files[to] = files[from]; delete files[from]; };
const ledger = () => JSON.parse(files[LEDGER]);
const last = () => ledger().at(-1);

// ── The clock, and the bot's timers ─────────────────────────────────────────

const realNow = Date.now;
let ahead = 0;
Date.now = () => realNow() + ahead;
const RealDate = Date;
global.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [realNow() + ahead])); } static now() { return realNow() + ahead; } };
const moveTo = (when) => { ahead = Date.parse(when) - realNow(); };
const later = (ms) => { ahead += ms; };
let ticks = [];
const setIntervalReal = global.setInterval;
global.setInterval = (fn, ms, ...rest) => { if (fn.name === 'tick') { ticks.push(fn); return 0; } return setIntervalReal(fn, ms, ...rest).unref(); };

// ── The bot ─────────────────────────────────────────────────────────────────

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
require('../lib/home-server').id = SERVER;
let aiSays = 'Fine.';
OpenAI.Chat.Completions.prototype.create = async () => ({ choices: [{ message: { content: aiSays } }] });
const real = {}; for (const k of ['log', 'warn', 'error']) real[k] = console[k];
const logged = [];

// ── Discord's half ──────────────────────────────────────────────────────────

let channels, people;
const asked = [];
/** What happens before Discord does something, and after it did, before it answers. A test makes one of them fail or wait. */
let before, after;
let running = 0;
const no = (code, message, status) => Object.assign(new Error(message), { code, status });
const lost = () => { throw no(undefined, 'socket hang up', undefined); };
let lastId = 0n;
const messageId = () => { const id = BigInt(Date.now() - 1420070400000) << 22n; lastId = id > lastId ? id : lastId + 1n; return String(lastId); };
const nonces = new Map();
const answered = new Set();

const memberData = (id) => ({ nick: null, user: { id, username: `m_${id}`, discriminator: '0', bot: id === ELDER || id === '666' }, roles: people[id] || [], joined_at: '2026-01-01T00:00:00Z' });
const closedTo = [{ id: SERVER, type: 0, allow: '0', deny: VIEW }];
const channel = (id, name, overwrites = []) => ({ id, name, type: 0, guild_id: SERVER, permission_overwrites: overwrites });
const CHANNELS = [channel(ROUNDTABLE, 'leadership-roundtable', closedTo), channel(DEBUG, 'debug-logs', closedTo), channel(ARCH_AI, 'arch-ai'), channel(WIKI, 'arch2-wiki'), channel(GUILD, 'official-xyian-guild'), channel(TRAP, 'do-not-post-here'), channel(SECRET, 'secret', closedTo), channel(RECRUIT, 'guild-recruit-chat')];
const THREADS = [[THREAD, 11, WIKI], [CLOSED_THREAD, 12, WIKI], [GUILD_THREAD, 11, GUILD]].map(([id, type, parent]) => ({ id, type, name: 'a thread', guild_id: SERVER, parent_id: parent, owner_id: ANA, thread_metadata: { archived: false, auto_archive_duration: 60, archive_timestamp: '2026-01-01T00:00:00Z', locked: false }, message_count: 1, member_count: 1 }));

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
    if (call === 'POST /users/@me/channels') return { id: `5${body.recipient_id}`, type: 1, last_message_id: null, recipients: [{ id: body.recipient_id, username: `m_${body.recipient_id}` }] };
    if ((m = /^GET \/users\/(\d+)$/.exec(call))) return { id: m[1], username: `m_${m[1]}`, discriminator: '0' };
    if (call === `GET /guilds/${SERVER}/channels`) return CHANNELS;
    if (/^\w+ \/applications\//.test(call)) return method === 'GET' ? [] : body;
    if ((m = /^\w+ \/guilds\/\d+\/members\/(\d+)(?:\/roles\/(\d+))?$/.exec(call))) {
        if (!people[m[1]]) throw no(10007, 'Unknown Member', 404);
        if (method === 'PUT') { people[m[1]].push(m[2]); return undefined; }
        return memberData(m[1]);
    }
    if ((m = /^POST \/interactions\/\d+\/([^/]+)\/callback$/.exec(call))) {
        if (answered.has(m[1])) throw no(40060, 'Interaction has already been acknowledged.', 400);
        answered.add(m[1]);
        return undefined;
    }
    if ((m = /^(?:POST|PATCH) \/webhooks\/\d+\/([^/?]+)/.exec(call))) {
        if (!answered.has(m[1])) throw no(10015, 'Unknown Webhook', 404);
        return { id: messageId(), channel_id: ROUNDTABLE, author: { id: ELDER, username: 'elder' }, ...body };
    }
    if (/\/typing$/.test(call)) return undefined;
    if ((m = /^\w+ \/channels\/(\d+)\/messages(?:\/(\d+))?/.exec(call))) {
        const [, channelId, id] = m, here = (channels[channelId] ??= {});
        if (method === 'POST') {
            if (body.nonce) assert.ok(String(body.nonce).length <= 25, 'Discord takes no longer one');
            assert.ok(String(body.content || '').length <= 2000, 'too long for Discord');
            const known = body.enforce_nonce && nonces.get(body.nonce);
            if (known && Date.now() - known.at < 2 * 60000) return known.made;
            const ref = body.message_reference;
            if (ref && ref.fail_if_not_exists && !here[ref.message_id]) throw no(50035, 'Unknown message', 400);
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
async function quiet() {
    for (let still = 0; still < 6;) { await new Promise((r) => setTimeout(r, 2)); still = running ? 0 : still + 1; }
}
const minute = async (n = 1) => { for (; n > 0; n--) { later(60000); for (const tick of ticks) tick(); await quiet(); } };

async function restart() {
    if (client) client.removeAllListeners();
    ticks = [];
    delete require.cache[require.resolve('../bot.js')];
    for (const k of ['log', 'warn', 'error']) console[k] = () => {};
    require('../lib/my-year').END = 0;            // My 2026 is over here: its count would write to #debug-logs in between
    require('../bot.js');
    for (const k of ['log', 'warn', 'error']) console[k] = (...args) => { logged.push(args.join(' ')); };
    client.rest.request = request;
    send('READY', { user: { id: ELDER, username: 'elder', bot: true }, guilds: [], application: { id: ELDER } });
    send('GUILD_CREATE', { id: SERVER, name: 'ours', member_count: 5, members: [memberData(ELDER)], threads: THREADS, channels: CHANNELS,
        roles: [[SERVER, '@everyone', 0, VIEW], [AI, 'AI Enabled', 3, '0'], [LEGEND, 'Arch Legend', 4, '0'], [SCHOLAR, 'Arch Scholar', 5, '0'], [MOD, 'Moderator', 50, '0'], [SAGE, 'Arch Sage', 6, '0'], [TOP, 'elder', 80, '8']].map(([id, name, position, permissions]) => ({ id, name, position, permissions })) });
    client.ws.status = Status.Ready;
    client.emit('clientReady', client);
    await quiet();
}

/** A new bot in a new server, on a Wednesday. Nothing is saved, except for the first look of the question list at the calendar. */
async function fresh({ at = '2026-12-23T16:30:00Z', keep = {}, records = [] } = {}) {
    moveTo(at);
    for (const store of [saved, files]) for (const k of Object.keys(store)) delete store[k];
    files[LEDGER] = JSON.stringify(records);
    Object.assign(saved, copy(keep));
    channels = {}; people = { [ELDER]: [TOP], [AMY]: [MOD, AI], [BOB]: [MOD, AI], [ANA]: [AI], [BEN]: [AI], [CAT]: [AI], [EVE]: [AI, LEGEND], [ZOE]: [] };
    before = after = () => {}; broken = []; nonces.clear();
    await restart();
    asked.length = logged.length = 0;
}

// ── What people do ──────────────────────────────────────────────────────────

let seq = 1;
/** Somebody writes. Returns the message as Discord has it. */
async function say(from, content, channelId = WIKI, more = {}) {
    const m = { id: messageId(), channel_id: channelId, guild_id: SERVER, type: 0, content, author: memberData(from).user, member: { roles: people[from] || [] },
        timestamp: new Date().toISOString(), edited_timestamp: null, attachments: [], embeds: [], components: [], mentions: [], mention_roles: [], ...more };
    (channels[channelId] ??= {})[m.id] = m;
    send('MESSAGE_CREATE', copy(m));
    await quiet();
    return m;
}
const packet = (from, channelId, more) => ({
    id: String(8000 + seq), application_id: ELDER, token: `t${from}-${seq++}`, version: 1, channel_id: channelId, channel: { ...(CHANNELS.concat(THREADS).find((c) => c.id === channelId) || channel(channelId, 'x')) }, locale: 'en-US', entitlements: [],
    authorizing_integration_owners: {}, context: 0, guild_id: SERVER, member: { ...memberData(from), permissions: '0' }, ...more,
});
/** Hold a message, Apps, "Save for Arch AI". */
const hold = (from, m) => send('INTERACTION_CREATE', packet(from, m.channel_id, { type: 2, data: { id: '1', type: 3, name: 'Save for Arch AI', guild_id: SERVER, target_id: m.id, resolved: { messages: { [m.id]: copy(m) } } } }));
const submit = (from, channelId, id, fields, message) => send('INTERACTION_CREATE', packet(from, channelId, { type: 5, ...(message ? { message: copy(message) } : {}), data: { custom_id: id, components: Object.entries(fields).map(([name, value], n) => ({ type: 18, id: n + 1, component: { type: 4, id: n + 10, custom_id: name, value } })) } }));
const pressId = (from, message, id) => send('INTERACTION_CREATE', packet(from, message.channel_id, { type: 3, message: copy(message), data: { custom_id: id, component_type: 2 } }));
function press(from, message, label) {
    const button = buttons(message).find((b) => b.label === label);
    assert.ok(button, `no button ${label} on ${JSON.stringify(message)}`);
    return pressId(from, message, button.custom_id);
}
const choose = (from, id, value, message) => send('INTERACTION_CREATE', packet(from, ROUNDTABLE, { type: 3, message: copy(message), data: { custom_id: id, component_type: 3, values: [value] } }));
/** All of it: the box opens, and is sent as it is or with other words. */
async function save(from, m, { text, question = '' } = {}) {
    hold(from, m); await quiet();
    const { data } = box(from);
    submit(from, m.channel_id, data.custom_id, { text: text ?? field(data, 'text').value, question });
    await quiet();
}

// ── What people see ─────────────────────────────────────────────────────────

const partsOf = (components) => (components || []).flatMap((c) => [c, ...partsOf(c.components || (c.component ? [c.component] : []))]);
const words = (m) => [m.content, ...partsOf(m.components).filter((c) => c.type === 10).map((c) => c.content)].filter(Boolean).join('\n');
const buttons = (m) => partsOf(m.components).filter((c) => c.type === 2);
const labels = (m) => buttons(m).map((b) => b.label);
const field = (modal, id) => partsOf(modal.components).find((c) => c.custom_id === id);
const inChannel = (id) => Object.values(channels[id] || {}).filter((m) => m.author.id === ELDER);
/** The answers to `from`, the newest last: { type, data } of the first one, { data } of what came after. */
const answersTo = (from) => asked.filter((a) => new RegExp(`/t${from}-\\d+(?:/|\\?|$)`).test(a.call)).map((a) => (a.call.endsWith('/callback') ? { type: a.body.type, data: a.body.data } : { data: a.body }));
/** The last text box that opened for them. */
const box = (from) => { const [last] = answersTo(from).filter((a) => a.type === 9).slice(-1); assert.ok(last, `no box for ${from}: ${JSON.stringify(answersTo(from))}`); return last; };
const whisper = (from) => { const a = answersTo(from).filter((x) => x.data && x.data.content).at(-1); return a ? a.data.content : null; };
const under = (m) => inChannel(m.channel_id).filter((x) => x.message_reference && x.message_reference.message_id === m.id);
const reviews = () => inChannel(ROUNDTABLE).filter((m) => /New suggestion|new suggestions/.test(words(m)));
const review = () => { assert.strictEqual(reviews().length, 1, `${reviews().length} posts`); return reviews()[0]; };
const toMember = (id) => inChannel(`5${id}`).map(words);
const replies = (channelId = ROUNDTABLE) => inChannel(channelId).filter((m) => m.message_reference).map(words);
const posted = (channelId) => asked.filter((a) => a.call === `POST /channels/${channelId}/messages`);
const facts = () => JSON.parse(files[KNOWLEDGE] || readFile(KNOWLEDGE, 'utf8'));
const debug = () => inChannel(DEBUG).map(words);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const FACT = 'Frost runes also slow the boss in Sky Tower';
const OUT = "\n-# You don't want that? Tell an official, and they take it out.";

// ── "Save for Arch AI" ──────────────────────────────────────────────────────

test('it opens a box with the words of the message in it, without tags and the emoji of the server', async () => {
    await fresh();
    const m = await say(ANA, `<@${BEN}> look: ${FACT} <:rune:123>\nsee <#${ARCH_AI}>`);
    hold(BEN, m); await quiet();
    const { type, data } = answersTo(BEN).at(-1);
    assert.strictEqual(type, 9);
    assert.strictEqual(data.custom_id, `sa:save:${WIKI}:${m.id}`);
    assert.strictEqual(field(data, 'text').value, `look: ${FACT}\nsee #arch-ai`);
    assert.strictEqual(field(data, 'question').required, false);
    assert.deepStrictEqual(ledger(), []);
});
test('a saved message is a suggestion of its author, who hears about it under the message, and then the officials get it', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    asked.length = 0;
    await save(BEN, m, { question: 'Do frost runes work on bosses' });
    const { at, ...record } = last();
    assert.deepStrictEqual(record, { id: 1, text: `Do frost runes work on bosses? ${FACT}`, by: `m_${ANA}`, userId: ANA, status: 'pending', source: 'message', saved_from: `${WIKI}/${m.id}`, savedBy: BEN, savedByName: `m_${BEN}`, original_text: FACT, asked: true });
    assert.ok(Math.abs(Date.parse(at) - Date.now()) < 60000);
    const [note] = under(m);
    assert.strictEqual(note.content, `💾 Saved for Arch AI, thank you <@${ANA}>! A question was put in front of it. An official checks it first and sees both versions.`);
    assert.deepStrictEqual(labels(note), ["Please don't use it"]);
    assert.deepStrictEqual(note.allowed_mentions, { parse: [], users: [ANA], replied_user: false }, 'only the author is pinged, and once');
    assert.strictEqual(review().content, `💾 **New suggestion #1** from **m\\_${ANA}**, saved from [a message](https://discord.com/channels/${SERVER}/${WIKI}/${m.id}) by **m\\_${BEN}**:\n> Do frost runes work on bosses? ${FACT}\n-# ✏️ Words changed by **m\\_${BEN}**. The first version:\n> ${FACT}\n-# To put it under a topic: \`!approve 1 <topic>\``);
    assert.deepStrictEqual(labels(review()), ['Add it', 'Change the words', 'No']);
    assert.deepStrictEqual(review().allowed_mentions.parse, []);
    assert.match(whisper(BEN), new RegExp(`^💾 Saved, thank you! An official checks it first\\. The credit goes to \\*\\*m\\\\_${ANA}\\*\\*\\.$`));
    const calls = asked.filter((a) => /^POST \/channels\/\d+\/messages/.test(a.call)).map((a) => a.call.split('/')[2]);
    assert.deepStrictEqual(calls, [WIKI, ROUNDTABLE], 'first the author, then the officials');
});
test('their own message: no ping, no thank you to themselves, and nothing about the words when they are the same', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await save(ANA, m);
    const [note] = under(m);
    assert.strictEqual(note.content, '💾 Saved for Arch AI. An official checks it first.');
    assert.deepStrictEqual(note.allowed_mentions, { parse: [], replied_user: false });
    assert.ok(!('original_text' in last()));
    assert.strictEqual(whisper(ANA), '💾 Saved, thank you! An official checks it first.');
    assert.match(review().content, /saved from \[a message\]\([^)]*\):\n/);
});
test('what cannot be saved says why, opens no box and saves nothing', async () => {
    await fresh();
    const hi = await say(ANA, FACT);
    const cases = [
        [ZOE, hi, /You need the \*\*AI Enabled\*\* role for this\. Type 🤖 in <#1424322391160393790>/],
        [BEN, await say('666', FACT), /Only messages from members/],
        [BEN, await say(ANA, '', WIKI, { attachments: [{ id: '1', filename: 'a.png', url: 'https://example.com/a.png', proxy_url: '', size: 1 }] }), /no words/],
        [BEN, await say(ANA, `<@${BEN}> <:rune:1>`), /no words/],
        [BEN, { ...hi, webhook_id: '5' }, /Only messages from members/],
        [BEN, await say(ANA, FACT, GUILD), /channels that everybody can read/],
        [BEN, await say(ANA, FACT, SECRET), /channels that everybody can read/],
        [BEN, { ...hi, channel_id: RECRUIT }, /channels that everybody can read/],
        [AMY, await say(ANA, FACT, ROUNDTABLE), /channels that everybody can read/],
        [BEN, { ...hi, channel_id: TRAP }, /channels that everybody can read/],
        [BEN, { ...hi, channel_id: CLOSED_THREAD }, /channels that everybody can read/],
        [BEN, await say(ANA, FACT, GUILD_THREAD), /channels that everybody can read/],
    ];
    for (const [who, m, why] of cases) {
        asked.length = 0;
        hold(who, m); await quiet();
        assert.match(whisper(who), why);
        assert.strictEqual(answersTo(who).at(-1).data.flags & 64, 64);
        // Nobody has to press through the menu to try it: the id of a box can be sent by hand.
        submit(who, m.channel_id, `sa:save:${m.channel_id}:${m.id}`, { text: FACT, question: '' }); await quiet();
    }
    assert.deepStrictEqual(ledger(), []);
    assert.deepStrictEqual(reviews(), []);
    hold(BEN, await say(ANA, FACT, THREAD)); await quiet();
    assert.ok(box(BEN), 'an open thread is as public as its channel');
});
test('somebody who asked to be forgotten cannot be saved, and nobody is told why', async () => {
    await fresh({ keep: { forgotten: { [ANA]: { at: '2026-12-01T00:00:00.000Z' } } } });
    const m = await say(ANA, FACT);
    hold(BEN, m); await quiet();
    assert.strictEqual(whisper(BEN), '❌ This message cannot be saved.');
    submit(BEN, WIKI, `sa:save:${WIKI}:${m.id}`, { text: FACT, question: '' }); await quiet();
    assert.deepStrictEqual(ledger(), []);
});
test('somebody on that list can save the message of another one, and their name is not kept', async () => {
    await fresh({ keep: { forgotten: { [BEN]: { at: '2026-12-01T00:00:00.000Z' } } } });
    await save(BEN, await say(ANA, FACT));
    assert.ok(!JSON.stringify([ledger(), saved['saved-answers']]).includes(`"${BEN}"`) && !JSON.stringify(ledger()).includes(`m_${BEN}`));
    assert.match(review().content, /saved from \[a message\]\([^)]*\):\n/);
});
test('the same message goes in once: also for two at the same moment, and also after it was decided', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    hold(BEN, m); hold(CAT, m); await quiet();
    submit(BEN, WIKI, `sa:save:${WIKI}:${m.id}`, { text: FACT, question: '' });
    submit(CAT, WIKI, `sa:save:${WIKI}:${m.id}`, { text: `${FACT}!`, question: '' });
    await quiet();
    assert.strictEqual(ledger().length, 1);
    assert.strictEqual(under(m).length, 1);
    assert.match(whisper(CAT), /Somebody has saved this one already[\s\S]*Your words, so that they are not lost:\n> Frost runes/);
    await say(AMY, '!approve 1', ROUNDTABLE);
    later(2 * 60000);
    hold(CAT, m); await quiet();
    assert.match(whisper(CAT), /added to Arch AI already/);
});
test('the limits of !suggest: one a minute, five a day, and both ways count together', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await say(BEN, `!suggest ${FACT} too`, ARCH_AI);
    hold(BEN, m); await quiet();
    assert.match(whisper(BEN), /Please wait a minute/);
    later(61000);
    await save(BEN, m);
    assert.strictEqual(ledger().length, 2);
    hold(BEN, await say(CAT, 'Ice is good here')); await quiet();
    assert.match(whisper(BEN), /Please wait a minute/, 'a saved message counts as well');
});
test('the message is gone when the box is sent: nothing is saved, and the words come back', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    hold(BEN, m); await quiet();
    delete channels[WIKI][m.id];
    submit(BEN, WIKI, `sa:save:${WIKI}:${m.id}`, { text: 'my better words', question: '' }); await quiet();
    assert.strictEqual(whisper(BEN), '❌ This message is not there any more, so nothing was saved.\nYour words, so that they are not lost:\n> my better words');
    assert.deepStrictEqual(ledger(), []);
});
test('the author has left the server: they could not say no, so nothing is saved', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    delete people[ANA]; send('GUILD_MEMBER_REMOVE', { guild_id: SERVER, user: { id: ANA, username: `m_${ANA}` } }); await quiet();
    await save(BEN, m);
    assert.match(whisper(BEN), /not in the server any more and could not say no[\s\S]*> Frost runes/);
    assert.deepStrictEqual(ledger(), []);
});
test('the bot may not write there: nothing is saved, the officials hear nothing, and it can be tried again', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    before = (call) => { if (call === `POST /channels/${WIKI}/messages`) throw no(50013, 'Missing Permissions', 403); };
    await save(BEN, m);
    assert.match(whisper(BEN), /could not tell the author, so nothing was saved/);
    assert.deepStrictEqual(ledger().map(({ at: _, ...r }) => r), [{ id: 1, text: '', by: 'a member', status: 'rejected', reason: 'the author could not be told' }], 'the number stays taken, and nothing about anybody');
    await minute(3);
    assert.deepStrictEqual(reviews(), []);
    before = () => {};
    await save(BEN, m);
    assert.deepStrictEqual([last().id, last().status, under(m).length], [2, 'pending', 1]);
});
for (const [how, again] of [['a minute later', () => minute()], ['after a restart', restart]]) test(`Discord's answer to the message for the author got lost: it is found ${how}, not posted twice`, async () => {
    await fresh();
    const m = await say(ANA, FACT);
    after = (call) => { if (call === `POST /channels/${WIKI}/messages`) lost(); };
    await save(BEN, m);
    after = () => {};
    assert.match(whisper(BEN), /Saved, thank you/);
    assert.deepStrictEqual([under(m).length, reviews().length], [1, 0], 'nobody knows yet that the author was told');
    later(5 * 60000);
    await again();
    await minute();
    assert.deepStrictEqual([under(m).length, reviews().length], [1, 1]);
});
test('the bot stopped right after saving: the next start tells the author and the officials, once', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await save(BEN, m);
    for (const id of [WIKI, ROUNDTABLE]) for (const x of inChannel(id)) delete channels[id][x.id];
    saved['saved-answers'] = { since: 0, posts: [] };
    later(HOUR);
    await restart(); await minute(); await restart();
    assert.deepStrictEqual([under(m).length, reviews().length], [1, 1]);
});
test('the bot stopped before it could note that both messages are up: it finds them, also an hour later', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await save(BEN, m);
    saved['saved-answers'] = { since: 0, posts: [] };
    later(HOUR);
    await restart(); await minute(2);
    assert.deepStrictEqual([under(m).length, reviews().length], [1, 1]);
    press(AMY, review(), 'Add it'); await quiet();
    assert.match(under(m)[0].content, /added this to Arch AI/);
});
test('the author deletes the message in the very last moment: the bot does not answer into nothing, and nothing is saved', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    before = (call, body) => { if (call === `POST /channels/${WIKI}/messages`) { assert.ok(body.nonce && body.enforce_nonce, 'Discord posts it once, also when we ask twice'); delete channels[WIKI][m.id]; } };
    await save(BEN, m);
    assert.match(whisper(BEN), /could not tell the author, so nothing was saved/);
    assert.deepStrictEqual([last().status, last().text, inChannel(WIKI)], ['rejected', '', []]);
});
test('suggestions from before this version are not told again, but what comes after the first start is', async () => {
    const old = { id: 4, text: 'an old one that waits', by: 'x', userId: CAT, at: '2026-12-01T00:00:00.000Z', status: 'pending' };
    await fresh({ records: [old] });
    await minute(2); await restart();
    assert.deepStrictEqual(reviews(), []);
    // Its number can be a lower one, when an older copy of the ledger was put back.
    files[LEDGER] = JSON.stringify([...ledger(), { ...old, id: 3, at: new Date().toISOString(), text: 'one that the bot had no time to tell' }]);
    await minute(2);
    assert.match(review().content, /#3/);
});
test('one or two words, or only a tag: that is nothing to learn, and what was typed comes back', async () => {
    await fresh();
    const m = await say(ANA, 'yes, it does');
    for (const [text, question, back] of [['it does', '', 'it does'], [`<@${CAT}> <:rune:1> yes`, '', 'yes'], [`<@${CAT}><@${BEN}>`, 'Does frost slow the boss?', '']]) {
        await save(BEN, m, { text, question });
        assert.match(whisper(BEN), /^❌ That is too short\. Please write at least 10 characters\.\nYour words/);
        assert.ok(whisper(BEN).includes(back));
    }
    assert.deepStrictEqual([ledger(), under(m), reviews()], [[], [], []]);
});
test('the name of a channel that not everybody can see is taken out, wherever the words go', async () => {
    await fresh();
    const m = await say(ANA, `see <#${SECRET}> <#${ROUNDTABLE}> <#${GUILD}> and <#${ARCH_AI}> for frost runes`);
    await save(BEN, m, { question: `Is it in <#${SECRET}> or <#${DEBUG}>?` });
    assert.strictEqual(last().text, 'Is it in or ? see and #arch-ai for frost runes');
    await monday();
    pressId(AMY, weekly()[0], buttons(weekly()[0])[0].custom_id); await quiet();
    submit(AMY, ROUNDTABLE, box(AMY).data.custom_id, { question: 'What does the Solitary Trial do?', text: `We said it in <#${ROUNDTABLE}> and <#${WIKI}>.` }, weekly()[0]); await quiet();
    assert.strictEqual(last().text, 'What does the Solitary Trial do? We said it in and #arch2-wiki.');
});
test('other words than the author\'s: in public it only says so, whoever changed them, and the officials see both versions', async () => {
    await fresh();
    const m = await say(ANA, FACT), rude = 'Everybody in this guild is an idiot';
    await save(BEN, m, { text: rude });
    const isPublic = () => JSON.stringify([channels[WIKI], channels[ARCH_AI] || {}]);
    assert.ok(review().content.includes(`> ${rude}\n-# ✏️ Words changed by **m\\_${BEN}**. The first version:\n> ${FACT}\n`), review().content);
    assert.match(under(m)[0].content, /The words were changed\. An official checks it first and sees both versions\.$/);
    press(AMY, review(), 'Change the words'); await quiet();
    submit(AMY, ROUNDTABLE, box(AMY).data.custom_id, { text: 'Frost runes slow every boss' }, review()); await quiet();
    assert.ok(review().content.includes(`> Frost runes slow every boss\n-# ✏️ Words changed by **m\\_${AMY}**. The first version:\n> ${FACT}\n`), review().content);
    press(AMY, review(), 'Add it'); await quiet();
    assert.strictEqual(under(m)[0].content, `💾 An official added this to Arch AI, with changed words. Thank you!${OUT}`);
    assert.ok(!isPublic().includes('idiot') && !isPublic().includes('every boss'));
});
test('the bot does not keep the number of the message it answered', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    before = (call) => { if (call === `POST /channels/${WIKI}/messages`) throw no(0, 'down', 503); };
    await save(BEN, m);
    assert.ok(JSON.stringify(saved['saved-answers']).includes(m.id), 'it needs it until it is sent');
    before = () => {};
    await minute(2);
    assert.strictEqual(under(m).length, 1);
    await askAI(CAT, 'What does the Tablet of Destiny do?');
    const asks = await say(AMY, '!questions', ROUNDTABLE);
    assert.strictEqual(weekly().length, 1);
    for (const { id } of [m, asks]) assert.ok(!JSON.stringify(saved['saved-answers']).includes(id));
});

// ── "Please don't use it" ───────────────────────────────────────────────────

test('the author takes it back: the words go, the message of the bot goes, the officials see it, and nobody can save it again', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await save(BEN, m);
    press(ANA, under(m)[0], "Please don't use it"); await quiet();
    const { at: _, reviewed_at: __, ...record } = last();
    assert.deepStrictEqual(record, { id: 1, text: '', by: `m_${ANA}`, userId: ANA, status: 'rejected', reason: 'taken back by the author', withdrawn: true, source: 'message', saved_from: `${WIKI}/${m.id}` });
    assert.deepStrictEqual(under(m), []);
    assert.match(whisper(ANA), /Done\. Arch AI will not use it, and your words are off the list\. Thank you/);
    assert.match(review().content, /🗑️ The author does not want it to be used\.$/);
    assert.ok(!review().content.includes('Frost') && !labels(review()).length);
    later(2 * 60000);
    hold(CAT, m); await quiet();
    assert.match(whisper(CAT), /The author does not want this one to be used/);
    await say(AMY, '!approve 1', ROUNDTABLE);
    assert.match(replies().at(-1), /No pending suggestion #1/);
});
test('somebody else cannot, an official can, and also the one who saved it cannot', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await save(BEN, m);
    for (const who of [BEN, CAT]) { press(who, under(m)[0], "Please don't use it"); await quiet(); assert.match(whisper(who), /Only the person who wrote the message/); }
    assert.strictEqual(last().status, 'pending');
    press(AMY, under(m)[0], "Please don't use it"); await quiet();
    assert.strictEqual(last().withdrawn, true);
    assert.match(review().content, new RegExp(`🗑️ \\*\\*m\\\\_${AMY}\\*\\* took it back\\.`));
    assert.doesNotMatch(whisper(AMY), /your words/);
});
test('when it was added already the button is too late, and says what to do', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await save(BEN, m);
    const note = copy(under(m)[0]);
    press(AMY, review(), 'Add it'); await quiet();
    assert.strictEqual(under(m)[0].content, `💾 An official added this to Arch AI. Thank you!${OUT}`);
    assert.deepStrictEqual(under(m)[0].components, []);
    press(ANA, note, "Please don't use it"); await quiet();
    assert.match(whisper(ANA), /added to Arch AI already, so the button is too late\. Please ask an official/);
    assert.strictEqual(last().status, 'approved');
});
test('an answer that never reached us, and then a press on it: it is there, so it goes when it was taken back', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    let note;
    before = (call) => { if (call === `POST /channels/${WIKI}/messages`) lost(); };
    await save(BEN, m);
    // It appears only now.
    note = { id: messageId(), channel_id: WIKI, content: 'x', author: { id: ELDER, username: 'elder', bot: true }, message_reference: { message_id: m.id }, components: [{ type: 1, components: [{ type: 2, label: "Please don't use it", custom_id: `sa:${refOf(last())}:out` }] }] };
    channels[WIKI][note.id] = note;
    press(ANA, note, "Please don't use it"); await quiet();
    assert.deepStrictEqual([last().withdrawn, under(m).length], [true, 0]);
});

// ── The officials ───────────────────────────────────────────────────────────

/** The same thing by command and by button. */
async function twice(command, act) {
    const out = [];
    for (const how of ['command', 'button']) {
        await fresh();
        await say(ANA, `!suggest ${FACT}`, ARCH_AI);
        if (how === 'command') await say(AMY, command, ROUNDTABLE); else await act(review());
        const { reviewed_at: _, edited_at: __, at: ___, ...record } = last();
        const { from = [], ...fact } = facts().custom_facts.at(-1);
        out.push({ record, facts: { ...fact, from: from.length }, dms: toMember(ANA), post: review().content, labels: labels(review()) });
    }
    return out;
}
test('"Add it" does exactly what !approve does', async () => {
    const [byCommand, byButton] = await twice('!approve 1', async (post) => { press(AMY, post, 'Add it'); await quiet(); });
    assert.deepStrictEqual(byButton, byCommand);
    assert.strictEqual(byButton.record.approvedBy, AMY);
    assert.deepStrictEqual([byButton.facts.text, byButton.facts.added_by, byButton.facts.from], [FACT, `m_${ANA} (via suggestion)`, 1]);
    assert.match(byButton.dms[0], /Your suggestion was approved![\s\S]*Thank you/);
    assert.deepStrictEqual(byButton.labels, ['Take it out again']);
    assert.match(byButton.post, new RegExp(`✅ \\*\\*m\\\\_${AMY}\\*\\* added it to \`custom_facts\`\\.$`));
});
test('"No" does exactly what !reject does, with a reason if there is one', async () => {
    const no = (reason) => async (post) => { press(AMY, post, 'No'); await quiet(); submit(AMY, ROUNDTABLE, box(AMY).data.custom_id, { reason }, post); await quiet(); };
    for (const [command, reason] of [['!reject 1 not true for bosses', 'not true for bosses'], ['!reject 1', '']]) {
        const [byCommand, byButton] = await twice(command, no(reason));
        assert.deepStrictEqual(byButton, byCommand);
        assert.match(byButton.dms[0], /This one wasn't added[\s\S]*Thank you for helping Arch AI!$/);
    }
});
test('"Change the words" does exactly what !edit does, and the buttons stay', async () => {
    const [byCommand, byButton] = await twice('!edit 1 Frost runes slow every boss', async (post) => { press(AMY, post, 'Change the words'); await quiet(); assert.strictEqual(field(box(AMY).data, 'text').value, FACT); submit(AMY, ROUNDTABLE, box(AMY).data.custom_id, { text: 'Frost runes slow every boss' }, post); await quiet(); });
    assert.deepStrictEqual(byButton, byCommand);
    assert.deepStrictEqual([byButton.record.original_text, byButton.labels.length], [FACT, 3]);
    assert.match(byButton.post, /> Frost runes slow every boss\n-# ✏️ Words changed by/);
});
test('two officials at once: one outcome, one fact, one private message, and the second one hears who was faster', async () => {
    await fresh();
    await say(ANA, `!suggest ${FACT}`, ARCH_AI);
    const n = facts().custom_facts.length, post = copy(review());
    press(AMY, post, 'Add it'); press(BOB, post, 'Add it'); await quiet();
    assert.deepStrictEqual([facts().custom_facts.length, toMember(ANA).length, last().reviewed_by], [n + 1, 1, `m_${AMY}`]);
    assert.match(whisper(BOB), new RegExp(`This one is decided already\\.\n✅ \\*\\*m\\\\_${AMY}\\*\\* added it`));
    assert.strictEqual(whisper(AMY), null, 'the post is the answer');
    press(BOB, post, 'No'); await quiet();
    assert.match(whisper(BOB), /decided already/);
    assert.strictEqual(last().status, 'approved');
});
test('a box that was open while somebody else decided or changed the words does nothing, and keeps what was typed', async () => {
    await fresh();
    await say(ANA, `!suggest ${FACT}`, ARCH_AI);
    press(AMY, review(), 'Change the words'); press(BOB, review(), 'Change the words'); await quiet();
    const [amys, bobs] = [box(AMY), box(BOB)].map((b) => b.data.custom_id);
    submit(AMY, ROUNDTABLE, amys, { text: 'the words of Amy' }, review()); await quiet();
    submit(BOB, ROUNDTABLE, bobs, { text: 'the words of Bob' }, review()); await quiet();
    assert.strictEqual(last().text, 'the words of Amy');
    assert.match(whisper(BOB), /Somebody has changed the words meanwhile[\s\S]*> the words of Bob/);
    press(BOB, review(), 'No'); await quiet();
    const why = box(BOB).data.custom_id;
    press(AMY, review(), 'Add it'); await quiet();
    submit(BOB, ROUNDTABLE, why, { reason: 'no' }, review()); await quiet();
    assert.strictEqual(last().status, 'approved');
    assert.match(whisper(BOB), /decided already/);
});
test('only officials: everybody else gets the text of the command, and a line in #debug-logs', async () => {
    await fresh();
    await say(ANA, `!suggest ${FACT}`, ARCH_AI);
    for (const [label, cmd] of [['Add it', 'approve'], ['Change the words', 'edit'], ['No', 'reject']]) {
        press(CAT, review(), label); await quiet();
        assert.match(whisper(CAT), new RegExp(`\`!${cmd}\` needs \\*\\*Moderator`));
        assert.match(debug().at(-1), new RegExp(`Denied\\*\\* \`!${cmd}\``));
    }
    for (const id of ['why', 'words:0', 'topic:0'].map((what) => `sa:${refOf(last())}:${what}`).concat('sa:q1:answer')) { submit(CAT, ROUNDTABLE, id, { reason: '', text: 'x', question: 'x' }); await quiet(); }
    assert.deepStrictEqual([last().status, last().text], ['pending', FACT]);
});
test('a message that somebody else saved: "yes" tells the author where it comes from, "no" sends them nothing', async () => {
    await fresh();
    const m = await say(ANA, FACT), other = await say(CAT, 'Volcano bosses hate ice');
    await save(BEN, m);
    press(AMY, review(), 'Add it'); await quiet();
    assert.match(toMember(ANA)[0], /Arch AI has learned something from you![\s\S]*from a message of yours that was saved[\s\S]*You don't want it to be used\? Tell an official[\s\S]*Thank you/);
    later(2 * 60000);
    await save(BEN, other);
    const post = reviews().at(-1);
    press(AMY, post, 'No'); await quiet();
    submit(AMY, ROUNDTABLE, box(AMY).data.custom_id, { reason: 'wrong' }, post); await quiet();
    assert.deepStrictEqual([toMember(CAT), under(other), last().status], [[], [], 'rejected']);
});
test('a screenshot with seven things in it: no post has more than five, because a message has five rows, and each is there once', async () => {
    await fresh();
    aiSays = `A nice build.\n=== CANDIDATES ===\n${JSON.stringify(['one', 'two', 'three', 'four', 'five', 'six', 'seven'].map((n) => ({ text: `Rune number ${n} does something`, category: 'runes', key: n, confidence: 'high' })))}`;
    await say(EVE, 'what do you think of this?', ARCH_AI, { attachments: [{ id: '1', filename: 'a.png', url: 'https://example.com/a.png', proxy_url: 'https://example.com/a.png', size: 1, content_type: 'image/png' }] });
    aiSays = 'Fine.';
    assert.ok(reviews().every((m) => m.components.length <= 5));
    const count = ledger().length;
    assert.ok(count > 5, String(count));
    assert.deepStrictEqual(reviews().flatMap((m) => S.idsOn(m, 'add')).map((ref) => parseInt(ref, 10)).sort(), ledger().map((r) => r.id));
});
test('a screenshot with three things in it: one post, each has its own buttons, and what is decided shows it', async () => {
    await fresh();
    aiSays = `A nice build.\n=== CANDIDATES ===\n${JSON.stringify(['one', 'two', 'three'].map((n) => ({ text: `Rune number ${n} does something`, category: 'runes', key: n, confidence: 'high' })))}`;
    await say(EVE, 'what do you think of this?', ARCH_AI, { attachments: [{ id: '1', filename: 'a.png', url: 'https://example.com/a.png', proxy_url: 'https://example.com/a.png', size: 1, content_type: 'image/png' }] });
    assert.strictEqual(ledger().length, 3);
    assert.deepStrictEqual(labels(review()), [1, 2, 3].flatMap((n) => [`Add #${n}`, `Change #${n}`, `No to #${n}`]));
    press(AMY, review(), 'Add #1'); await quiet();
    assert.strictEqual(facts().runes.one.text, 'Rune number one does something');
    assert.match(review().content, /\*\*#1\*\* → `runes\.one` Rune number one does something\n✅[^\n]*added it to `runes\.one`/);
    assert.deepStrictEqual(labels(review()), ['Take out #1', ...[2, 3].flatMap((n) => [`Add #${n}`, `Change #${n}`, `No to #${n}`])]);
    // Only where !approve would say "Unknown category", the bot asks for one. A topic can be renamed while a suggestion waits.
    files[LEDGER] = JSON.stringify(ledger().map((r) => (r.id === 2 ? { ...r, proposed_category: 'no_such_topic' } : r)));
    const n = facts().custom_facts.length;
    press(AMY, review(), 'Add #2'); await quiet();
    const { data } = answersTo(AMY).at(-1);
    assert.match(data.content, /Where does suggestion #2 belong\?/);
    assert.ok(data.components.length >= 2 && data.components.every((r) => r.components[0].options.length <= 25));
    assert.strictEqual(facts().custom_facts.length, n);
    choose(AMY, data.components[0].components[0].custom_id, 'custom_facts', { id: messageId(), channel_id: ROUNDTABLE, author: { id: ELDER, username: 'elder' }, content: 'x', components: data.components, flags: 64 }); await quiet();
    assert.deepStrictEqual([facts().custom_facts.length, ledger()[1].status], [n + 1, 'approved']);
    assert.strictEqual(whisper(AMY), '✅ Added to `custom_facts`.');
    assert.strictEqual(labels(review()).length, 5);
    aiSays = 'Fine.';
});
test('after a restart the buttons still work, also when the bot has lost its file about the posts', async () => {
    for (const lose of [false, true]) {
        await fresh();
        await say(ANA, `!suggest ${FACT}`, ARCH_AI);
        if (lose) delete saved['saved-answers'];
        await restart();
        press(AMY, review(), 'Add it'); await quiet();
        assert.strictEqual(last().status, 'approved');
        assert.deepStrictEqual(labels(review()), ['Take it out again'], `the post shows it, ${lose ? 'without' : 'with'} the file`);
    }
});
test('Discord does not answer while the post is changed: it is changed a minute later, also after a restart', async () => {
    for (const next of [() => {}, restart]) {
        await fresh();
        await say(ANA, `!suggest ${FACT}`, ARCH_AI);
        before = (call) => { if (call.startsWith(`PATCH /channels/${ROUNDTABLE}`)) lost(); };
        press(AMY, review(), 'Add it'); await quiet();
        assert.strictEqual(labels(review()).length, 3);
        assert.strictEqual(last().status, 'approved');
        before = () => {};
        await next(); await minute(2);
        assert.deepStrictEqual(labels(review()), ['Take it out again']);
    }
});
test('the post to the officials is posted once when the answer gets lost, and in #debug-logs when their channel says no', async () => {
    await fresh();
    before = (call) => { if (call === `POST /channels/${ROUNDTABLE}/messages`) throw no(50013, 'Missing Permissions', 403); };
    await say(ANA, `!suggest ${FACT}`, ARCH_AI);
    const [there] = inChannel(DEBUG).filter((m) => /New suggestion/.test(m.content));
    press(AMY, there, 'Add it'); await quiet();
    assert.deepStrictEqual([last().status, labels(there)], ['approved', ['Take it out again']]);
    await fresh();
    after = (call) => { if (/^POST \/channels\/\d+\/messages$/.test(call) && !call.includes(ARCH_AI)) lost(); };
    await say(ANA, `!suggest ${FACT}`, ARCH_AI);
    after = () => {};
    await minute(3); await restart(); await minute(3);
    assert.strictEqual(reviews().length, 1);
});
test('the ledger cannot be saved: the official hears it, nothing changes, and the post keeps its buttons', async () => {
    await fresh();
    await say(ANA, `!suggest ${FACT}`, ARCH_AI);
    broken = ['suggestions'];
    press(AMY, review(), 'No'); await quiet();
    submit(AMY, ROUNDTABLE, box(AMY).data.custom_id, { reason: 'x' }, review()); await quiet();
    assert.match(whisper(AMY), /Could not save that/);
    press(AMY, review(), 'Change the words'); await quiet();
    submit(AMY, ROUNDTABLE, box(AMY).data.custom_id, { text: 'other words for it' }, review()); await quiet();
    assert.match(whisper(AMY), /Could not save that[\s\S]*> other words for it/);
    assert.deepStrictEqual([last().status, last().text, labels(review()).length, toMember(ANA)], ['pending', FACT, 3, []]);
    const m = await say(CAT, 'Ice is good here');
    await save(BEN, m);
    assert.match(whisper(BEN), /Could not save that/);
    assert.deepStrictEqual(under(m), []);
});
test('the ledger cannot be saved while it is added: no fact, no private message, and it can be pressed again until it works, once', async () => {
    await fresh();
    await say(ANA, `!suggest ${FACT}`, ARCH_AI);
    const count = () => ({ facts: facts().custom_facts.length, opinions: (facts().opinions || []).length, runes: Object.keys(facts().runes).length }), n = count();
    broken = ['suggestions'];
    for (const who of [AMY, BOB]) { press(who, review(), 'Add it'); await quiet(); assert.match(whisper(who), /^❌ Could not save that\. Please try again/); }
    for (const topic of ['', ' runes', ' opinions']) { await say(AMY, `!approve 1${topic}`, ROUNDTABLE); assert.match(replies().at(-1), /Could not save that, so nothing was changed/); }
    assert.deepStrictEqual([last().status, labels(review()).length, toMember(ANA)], ['pending', 3, []]);
    assert.deepStrictEqual(count(), n, 'and nothing of it is in the file');
    broken = [];
    press(BOB, review(), 'Add it'); await quiet();
    assert.deepStrictEqual(count(), { ...n, facts: n.facts + 1 }, 'nothing of the tries before is in the file');
    assert.deepStrictEqual([last().status, labels(review()), toMember(ANA).length], ['approved', ['Take it out again'], 1]);
});
test('the fact is saved before the suggestion is marked: a bot that is stopped between the two loses nothing, and the next start marks it', async () => {
    for (const topic of ['', ' runes', ' opinions']) {
        await fresh();
        await say(ANA, `!suggest ${FACT}`, ARCH_AI);
        const has = () => JSON.stringify(facts()).split(FACT).length - 1, save = stateStore.saveState, ledgerBefore = files[LEDGER];
        let first = null;
        stateStore.saveState = (name, value) => { if (name === 'suggestions') first ??= has(); return save(name, value); };
        await say(AMY, `!approve 1${topic}`, ROUNDTABLE);
        stateStore.saveState = save;
        assert.deepStrictEqual([first, has(), last().status], [1, 1, 'approved'], topic);
        files[LEDGER] = ledgerBefore; await restart();                          // as if it had been stopped right after the fact
        assert.deepStrictEqual([has(), last().status, labels(review())], [1, 'approved', ['Take it out again']], topic);
        assert.match(review().content, /✅ An official added it to `/);
    }
});
test('the knowledge base cannot be saved: nothing is marked as added, and the official hears it', async () => {
    await fresh();
    await say(ANA, `!suggest ${FACT}`, ARCH_AI);
    const write = fs.writeFileSync;
    fs.writeFileSync = (file, data) => { if (file === KNOWLEDGE) throw new Error('no space left'); write(file, data); };
    press(AMY, review(), 'Add it'); await quiet();
    fs.writeFileSync = write;
    assert.match(whisper(AMY), /^❌ Could not save that/);
    assert.deepStrictEqual([last().status, labels(review()).length, toMember(ANA)], ['pending', 3, []]);
    press(AMY, review(), 'Add it'); await quiet();
    assert.deepStrictEqual([last().status, JSON.stringify(facts()).split(FACT).length - 1], ['approved', 1]);
});
test('the fifth one that is added with the button brings the rank', async () => {
    const at = '2026-12-01T00:00:00.000Z';
    await fresh({ records: [1, 2, 3, 4].map((id) => ({ id, text: `an old fact with number ${id}`, by: `m_${ANA}`, userId: ANA, at, status: 'approved', reviewed_by: 'x' })) });
    await say(ANA, `!suggest ${FACT}`, ARCH_AI);
    assert.ok(!people[ANA].includes(SCHOLAR));
    press(AMY, review(), 'Add it'); await quiet();
    assert.ok(people[ANA].includes(SCHOLAR));
});
test('"Change the words" to nothing: the old words stay, and what was typed comes back', async () => {
    await fresh();
    await say(ANA, `!suggest ${FACT}`, ARCH_AI);
    for (const [text, back] of [['            ', false], [`<@${CAT}> <:rune:1234567>`, true]]) {
        press(AMY, review(), 'Change the words'); await quiet();
        submit(AMY, ROUNDTABLE, box(AMY).data.custom_id, { text }, review()); await quiet();
        assert.match(whisper(AMY), /^❌ That is too short/);
        assert.strictEqual(/Your words/.test(whisper(AMY)), back);
    }
    assert.deepStrictEqual([last().text, 'edited_by' in last(), labels(review()).length], [FACT, false, 3]);
});
test('every way that a member can answer ends the question of the daily reset about that hero', async () => {
    const hero = findKnowledgeGaps(facts())[0].hero, answer = `${hero} has all of it, I looked it up`, asks = () => findKnowledgeGaps(facts()).some((g) => g.hero === hero);
    const ways = {
        suggestion: () => say(ANA, `!suggest ${answer}`, ARCH_AI),
        message: async () => save(BEN, await say(ANA, answer)),
        question: async () => {
            await askAI(ANA, `What does ${hero} do?`); await say(AMY, '!questions', ROUNDTABLE);
            pressId(AMY, weekly()[0], buttons(weekly()[0])[0].custom_id); await quiet();
            submit(AMY, ROUNDTABLE, box(AMY).data.custom_id, { question: 'What does it do?', text: answer }, weekly()[0]); await quiet();
        },
        vision: async () => {
            aiSays = `A nice build.\n=== CANDIDATES ===\n${JSON.stringify([{ text: answer, category: 'tips', key: 'x', confidence: 'high' }])}`;
            await say(EVE, 'what do you think of this?', ARCH_AI, { attachments: [{ id: '1', filename: 'a.png', url: 'https://example.com/a.png', proxy_url: 'https://example.com/a.png', size: 1, content_type: 'image/png' }] });
            aiSays = 'Fine.';
        },
    };
    for (const [source, act] of Object.entries(ways)) {
        await fresh();
        await act();
        assert.deepStrictEqual([last().source || 'suggestion', asks()], [source, true]);
        press(AMY, review(), 'Add it'); await quiet();
        assert.deepStrictEqual([last().status, asks()], ['approved', false], source);
    }
});

// ── An older copy of the ledger is put back ─────────────────────────────────
// Then the next suggestion gets a number that is already on posts of the bot.

for (const [how, next] of [['', async () => {}], [', and the bot starts again', restart]]) test(`an older copy of the ledger is put back${how}: the next suggestion has posts of its own, and the old ones do nothing to it`, async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await save(BEN, m);
    const old = { note: copy(under(m)[0]), review: copy(review()) };
    press(AMY, review(), 'Change the words'); press(BOB, review(), 'No'); await quiet();
    const [words1, why1] = [box(AMY), box(BOB)].map((b) => b.data.custom_id);
    files[LEDGER] = '[]';
    await next(); await minute(2);
    assert.deepStrictEqual([under(m).length, labels(review()).length], [1, 3], 'nobody has the number yet, so nobody knows');
    const other = await say(CAT, 'Volcano bosses hate ice');
    await save(BEN, other); await minute();
    assert.deepStrictEqual([last().id, ledger().length], [1, 1], 'the same number');
    assert.match(under(other)[0].content, new RegExp(`thank you <@${CAT}>`));
    assert.deepStrictEqual(under(m), [], 'the bot does not have the words of Ana any more');
    const [first, second] = reviews();
    assert.match(first.content, new RegExp(`> ${FACT}\n-# ⚠️ An older copy of the list was put back, and this suggestion is not on it`));
    assert.deepStrictEqual([labels(first), labels(second).length], [[], 3]);
    assert.match(second.content, /> Volcano bosses hate ice/);
    channels[WIKI][old.note.id] = old.note;                          // whoever has it on the screen can still press it
    press(ANA, old.note, "Please don't use it"); await quiet();
    assert.strictEqual(whisper(ANA), 'This suggestion is not on the list any more.');
    assert.deepStrictEqual(under(m), [], 'and then it goes');
    for (const label of ['Add it', 'Change the words', 'No']) { asked.length = 0; press(AMY, old.review, label); await quiet(); assert.strictEqual(whisper(AMY), 'This suggestion is not on the list any more.', label); }
    submit(AMY, ROUNDTABLE, words1, { text: 'better words for frost' }, old.review); await quiet();
    assert.strictEqual(whisper(AMY), 'This suggestion is not on the list any more.\nYour words, so that they are not lost:\n> better words for frost');
    submit(BOB, ROUNDTABLE, why1, { reason: 'no' }, old.review); await quiet();
    assert.deepStrictEqual([last().status, last().text, reviews().length], ['pending', 'Volcano bosses hate ice', 2]);
    press(AMY, second, 'Add it'); await quiet();
    assert.match(under(other)[0].content, /added this to Arch AI/);
    later(2 * 60000);
    await save(BEN, m);
    assert.deepStrictEqual([last().id, under(m).length, reviews().length], [2, 1, 3], 'the first message can be saved again');
});
test('an older copy of the ledger is put back: what was decided stays as it is, and `!suggest` is told to the officials too', async () => {
    await fresh();
    await say(ANA, `!suggest ${FACT}`, ARCH_AI);
    press(AMY, review(), 'Add it'); await quiet();
    const { content } = review();
    files[LEDGER] = '[]'; later(2 * 60000);
    await say(CAT, '!suggest Volcano bosses hate ice', ARCH_AI); await minute(2);
    assert.deepStrictEqual([reviews().length, reviews()[0].content, labels(reviews()[1]).length], [2, content, 3]);
});
test('an older copy of the ledger is put back, with one of three from a screenshot in it: that one can still be decided', async () => {
    await fresh();
    aiSays = `A nice build.\n=== CANDIDATES ===\n${JSON.stringify(['one', 'two', 'three'].map((n) => ({ text: `Rune number ${n} does something`, category: 'runes', key: n, confidence: 'high' })))}`;
    await say(EVE, 'what do you think of this?', ARCH_AI, { attachments: [{ id: '1', filename: 'a.png', url: 'https://example.com/a.png', proxy_url: 'https://example.com/a.png', size: 1, content_type: 'image/png' }] });
    aiSays = 'Fine.';
    files[LEDGER] = JSON.stringify(ledger().slice(0, 1)); later(2 * 60000);
    await say(CAT, '!suggest Volcano bosses hate ice', ARCH_AI); await minute(2);
    assert.match(reviews()[0].content, /Rune number three[\s\S]*#2 and #3 from this post are not on it/);
    assert.deepStrictEqual(labels(reviews()[0]), ['Add #1', 'Change #1', 'No to #1']);
    press(AMY, reviews()[0], 'Add #1'); await quiet();
    assert.deepStrictEqual([ledger().map((r) => r.status), labels(reviews()[0])], [['approved', 'pending'], ['Take out #1']]);
});
for (const [how, next] of [['', async () => {}], [', and the bot starts again', restart]]) test(`an older copy of the ledger is put back${how}: whoever took theirs back does not have to do it twice`, async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await save(BEN, m);
    const sunday = files[LEDGER], old = copy(review());
    press(ANA, under(m)[0], "Please don't use it"); await quiet();
    const { out, ...note } = saved['saved-answers'].posts.find((p) => p.kind === 'note');
    assert.deepStrictEqual([out, Object.values(note).flat().map(String).includes(ANA)], [true, false], 'that it was taken back, not by whom');
    later(3 * 24 * 60 * 60000); files[LEDGER] = sunday;
    await next(); await minute(3);
    assert.deepStrictEqual([last().status, last().withdrawn, last().text, under(m), labels(review())], ['rejected', true, '', [], []]);
    asked.length = 0; press(AMY, old, 'Add it'); await quiet();
    assert.deepStrictEqual([last().status, whisper(AMY).split('\n')[0]], ['rejected', 'This one is decided already.'], 'and nobody can add it');
});
for (const [how, next] of [['', async () => {}], [', and the bot starts again', restart]]) test(`an older copy of the ledger is put back${how}: one that was refused waits again, and its author is told before the officials can press anything`, async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await save(BEN, m);
    const sunday = files[LEDGER];
    press(AMY, review(), 'No'); await quiet(); submit(AMY, ROUNDTABLE, box(AMY).data.custom_id, { reason: '' }, review()); await quiet();
    assert.deepStrictEqual([last().status, under(m), labels(review())], ['rejected', [], []]);
    later(3 * 24 * 60 * 60000); files[LEDGER] = sunday;
    // Discord does not take the message to the author yet.
    before = (call) => { if (call === `POST /channels/${WIKI}/messages`) throw no(0, 'down', 503); };
    await next(); await minute(1);
    assert.deepStrictEqual([last().status, under(m), labels(review())], ['pending', [], []], 'no buttons as long as the author cannot say no');
    before = () => {};
    await minute(3);
    assert.deepStrictEqual([labels(under(m)[0]), labels(review()), reviews().length], [["Please don't use it"], ['Add it', 'Change the words', 'No'], 1]);
    press(ANA, under(m)[0], "Please don't use it"); await quiet();
    assert.deepStrictEqual([last().withdrawn, under(m), labels(review())], [true, [], []]);
});
test('the message under the one of the author was deleted by hand: once the words change, the author gets a new one, with the button', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await save(BEN, m);
    delete channels[WIKI][under(m)[0].id];
    press(AMY, review(), 'Change the words'); await quiet();
    submit(AMY, ROUNDTABLE, box(AMY).data.custom_id, { text: 'Frost runes slow bosses in Sky Tower' }, review()); await quiet(); await minute(3);
    assert.deepStrictEqual([under(m).length, labels(under(m)[0]), last().text], [1, ["Please don't use it"], 'Frost runes slow bosses in Sky Tower']);
    assert.match(review().content, /Frost runes slow bosses in Sky Tower/);
});
test('it was decided while an official had the text box open: what they typed comes back to them', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await save(BEN, m);
    press(BOB, review(), 'Change the words'); await quiet();
    const id = box(BOB).data.custom_id;
    press(ANA, under(m)[0], "Please don't use it"); await quiet();
    submit(BOB, ROUNDTABLE, id, { text: 'better words for frost' }, review()); await quiet();
    assert.match(whisper(BOB), /^This one is decided already\.[\s\S]*Your words, so that they are not lost:\n> better words for frost$/);
});
test('the author is forgotten while it waits: the message of the bot goes, and the officials see no name and no words', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await save(BEN, m);
    // What `!forget` saves, without the command: test/forget-member.bot.test.js has that.
    const F = require('../lib/forget-member');
    files[LEDGER] = JSON.stringify(F.clean('suggestions', ledger(), { id: ANA, names: [`m_${ANA}`] }));
    await minute();
    assert.deepStrictEqual(under(m), []);
    assert.strictEqual(review().content, '💡 **New suggestion #1** from a member:\n🗑️ It was deleted.');
    for (const theirs of [`m_${ANA}`, m.id, 'Frost']) assert.ok(!JSON.stringify([ledger(), saved['saved-answers'], review().content]).includes(theirs), theirs);
});
test('decided by command before the officials had the post: there is nothing to ask any more, so it does not come', async () => {
    await fresh();
    before = (call) => { if (/^POST \/channels\/(?:1498069222801277038|1424329611969433703)\/messages$/.test(call)) throw no(0, 'down', 503); };
    await say(ANA, `!suggest ${FACT}`, ARCH_AI);
    await say(AMY, '!approve 1', ARCH_AI);
    before = () => {};
    await minute(5);
    assert.deepStrictEqual([last().status, reviews()], ['approved', []]);
});
test('a record of the server is still approved the old way', async () => {
    await fresh();
    await say(AMY, '!approve R3', ROUNDTABLE);
    assert.match(replies().at(-1), /There is no record with that number/);
});

// ── "Take it out again" ─────────────────────────────────────────────────────

/** Ana's message, saved by Ben and added by Amy. */
async function added(topic = '') {
    await fresh();
    const m = await say(ANA, FACT);
    await save(BEN, m);
    await say(AMY, `!approve 1${topic}`, ROUNDTABLE);
    assert.strictEqual(last().status, 'approved');
    return m;
}
const has = (words = FACT) => JSON.stringify(facts()).split(words).length - 1;
async function takeOut(who = AMY, id = 1, words = FACT) {
    const post = reviews().find((m) => new RegExp(`#${id}\\*\\*`).test(m.content));
    press(who, post, 'Take it out again'); await quiet();
    const { data } = answersTo(who).at(-1);
    assert.match(data.content, new RegExp(`^Take suggestion #${id} out of Arch AI again\\? [^\\n]*\\n> ${words}$`));
    press(who, { id: messageId(), channel_id: ROUNDTABLE, author: { id: ELDER, username: 'elder' }, content: 'x', components: data.components, flags: 64 }, 'Yes, take it out'); await quiet();
}
for (const topic of ['', ' runes', ' opinions']) test(`an official takes it out again${topic && `, from${topic}`}: the fact goes, the words go, and the message of the bot goes`, async () => {
    const m = await added(topic), n = has();
    assert.strictEqual(n, 1);
    press(AMY, review(), 'Take it out again'); await quiet();
    assert.deepStrictEqual([has(), last().status], [1, 'approved'], 'the first press only asks');
    await takeOut();
    assert.deepStrictEqual([has(), last().status, last().withdrawn, last().text, last().reviewed_by, under(m), labels(review())], [0, 'rejected', true, '', `m_${AMY}`, [], []]);
    assert.ok(!files[LEDGER].includes(FACT));
    assert.match(review().content, /took it back\.$/);
    assert.match(whisper(AMY), /^🗑️ Done\. Arch AI does not use it any more\.$/);
    later(2 * 60000); hold(CAT, m); await quiet();
    assert.match(whisper(CAT), /The author does not want this one to be used/);
});
test('taking it out: a member cannot, two officials at once are no problem, and what cannot be saved changes nothing', async () => {
    await added();
    press(CAT, review(), 'Take it out again'); await quiet();
    assert.deepStrictEqual([has(), last().status], [1, 'approved']);
    assert.ok(!labels({ components: (answersTo(CAT).at(-1).data || {}).components }).length);
    const write = fs.writeFileSync, n = facts().custom_facts.length;
    fs.writeFileSync = (file, data) => { if (file === KNOWLEDGE) throw new Error('no space left'); write(file, data); };
    await takeOut();
    fs.writeFileSync = write;
    assert.match(whisper(AMY), /^❌ Could not save that/);
    broken = ['suggestions']; await takeOut(); broken = [];
    assert.match(whisper(AMY), /^❌ Could not save that/);
    assert.deepStrictEqual([has(), last().status, last().text, facts().custom_facts.length], [1, 'approved', FACT, n]);
    const post = copy(review());
    for (const who of [AMY, BOB]) { press(who, post, 'Take it out again'); await quiet(); }
    const boxes = [AMY, BOB].map((who) => ({ id: messageId(), channel_id: ROUNDTABLE, author: { id: ELDER, username: 'elder' }, content: 'x', components: answersTo(who).at(-1).data.components, flags: 64 }));
    press(AMY, boxes[0], 'Yes, take it out'); press(BOB, boxes[1], 'Yes, take it out'); await quiet();
    assert.deepStrictEqual([has(), facts().custom_facts.length, last().reviewed_by], [0, n - 1, `m_${AMY}`]);
    assert.match(whisper(BOB), /^This one is decided already\./);
});
test('taking it out when somebody has corrected the fact since: the official sees the words of today, and it goes', async () => {
    const other = 'Frost runes do not slow the boss';
    for (const topic of [' runes', '', ' opinions']) {
        await added(topic);
        files[KNOWLEDGE] = files[KNOWLEDGE].replace(FACT, other); await restart();
        await takeOut(AMY, 1, other);
        assert.deepStrictEqual([has(other), last().withdrawn], [0, true], topic);
        assert.match(whisper(AMY), /^🗑️ Done\. Arch AI does not/);
    }
});
test('taking it out when the fact is gone already: the official hears it, and no other fact goes', async () => {
    await added();
    const all = facts().custom_facts.filter((f) => f.text !== FACT);
    files[KNOWLEDGE] = JSON.stringify({ ...facts(), custom_facts: all }); await restart();
    await takeOut();
    assert.match(whisper(AMY), /did not have it any more/);
    assert.deepStrictEqual([facts().custom_facts.length, last().withdrawn], [all.length, true]);
});
test('the same words by the same member twice are one fact, and it stays until both are taken out', async () => {
    for (const [first, second, n] of [['', '', 1], [' runes frost', '', 2], ['', ' runes frost', 2]]) {
        await fresh();
        const [m1, m2] = [await say(ANA, FACT), await say(ANA, FACT)];
        await save(BEN, m1); await save(CAT, m2);
        await say(AMY, `!approve 1${first}`, ROUNDTABLE); await say(AMY, `!approve 2${second}`, ROUNDTABLE);
        assert.strictEqual(has(), n);
        await takeOut(AMY, 2);
        assert.match(whisper(AMY), n === 1 ? /another suggestion has brought them too/ : /^🗑️ Done/);
        assert.deepStrictEqual([has(), ledger().map((r) => r.status), under(m1).length, under(m2).length], [1, ['approved', 'rejected'], 1, 0]);
        if (first) assert.strictEqual(facts().runes.frost.text, FACT, 'the one of the other suggestion');
        await takeOut(AMY, 1);
        assert.deepStrictEqual([has(), under(m1).length], [0, 0]);
    }
});
test('words that Arch AI has from before this version: a second suggestion does not own them', async () => {
    await fresh();
    files[KNOWLEDGE] = JSON.stringify({ ...facts(), custom_facts: [...facts().custom_facts, { text: FACT, added_by: `m_${ANA} (via suggestion)`, added_at: '2026-05-01' }] }); await restart();
    await say(ANA, `!suggest ${FACT}`, ARCH_AI); await minute(3);
    assert.strictEqual(last().status, 'pending', 'and nobody is given a credit without a yes');
    press(AMY, review(), 'Add it'); await quiet();
    assert.strictEqual(has(), 1);
    await takeOut();
    assert.deepStrictEqual([has(), last().withdrawn], [1, true]);
});
test('two topics with names that look alike, and a name that is used again: only the right one goes', async () => {
    await fresh();
    await say(ANA, `!suggest ${FACT}`, ARCH_AI); later(2 * 60000); await say(ANA, '!suggest Volcano bosses hate ice', ARCH_AI);
    await say(AMY, '!approve 1 runes frost', ROUNDTABLE); await say(AMY, '!approve 2 runes frost.v1', ROUNDTABLE);
    await takeOut(AMY, 2, 'Volcano bosses hate ice');
    assert.deepStrictEqual([facts().runes.frost?.text, has('Volcano bosses hate ice')], [FACT, 0]);
    // An older knowledge base without the first fact is put back, and another one gets its name.
    const { frost: _, ...runes } = facts().runes; files[KNOWLEDGE] = JSON.stringify({ ...facts(), runes }); await restart();
    later(2 * 60000); await say(ANA, '!suggest Volcano bosses hate ice', ARCH_AI); await say(AMY, '!approve 3 runes frost', ROUNDTABLE);
    await takeOut(AMY, 1);
    assert.strictEqual(facts().runes.frost?.text, 'Volcano bosses hate ice');
});
test('taking it out when the fact is in the code of the bot too: the official hears that it comes back', async () => {
    await added();
    const seed = path.join(__dirname, '..', 'seeds', 'knowledge.json');
    files[seed] = JSON.stringify({ custom_facts: [{ text: FACT, added_by: `m_${ANA} (via suggestion)` }] });
    await takeOut();
    assert.match(whisper(AMY), /back at the next start\. Please tell the owner/);
    // Under a topic the place says it, because the words there can be corrected ones.
    await added(' runes frost');
    files[seed] = JSON.stringify({ runes: { frost: { text: 'Frost runes do not slow the boss' } } });
    await takeOut();
    assert.match(whisper(AMY), /back at the next start\. Please tell the owner/);
});
test('a fact that came back, and its author sends in the same words again: that waits for a yes', async () => {
    await added(); await takeOut();
    files[KNOWLEDGE] = JSON.stringify({ ...facts(), custom_facts: [...facts().custom_facts, { text: FACT, added_by: `m_${ANA} (via suggestion)`, from: [refOf(last())] }] }); await restart();
    later(2 * 60000); await say(ANA, `!suggest ${FACT}`, ARCH_AI); await minute(3);
    assert.deepStrictEqual(ledger().map((r) => r.status), ['rejected', 'pending']);
});
test('!removefact with a fact that came from a saved message: the bot does not say any more that Arch AI knows it', async () => {
    const m = await added();
    await say(AMY, `!suggest ${FACT}`, ARCH_AI);                             // the same words by somebody else are not touched
    people[AMY].push(SAGE); await restart();
    await say(AMY, `!removefact ${facts().custom_facts.findIndex((f) => f.text === FACT) + 1}`, ROUNDTABLE);
    assert.match(replies().at(-1), /Removed fact/);
    await minute();
    assert.deepStrictEqual([has(), under(m), ledger()[0].withdrawn, ledger()[1].status], [0, [], true, 'pending']);
    // It cannot be saved: nothing changes, also not in the ledger.
    const m2 = await added(), n = facts().custom_facts.findIndex((f) => f.text === FACT) + 1, write = fs.writeFileSync;
    fs.writeFileSync = (file, data) => { if (file === KNOWLEDGE) throw new Error('no space left'); write(file, data); };
    await say(AMY, `!removefact ${n}`, ROUNDTABLE);
    fs.writeFileSync = write;
    assert.match(replies().at(-1), /Could not save that, so nothing was changed/);
    await say(AMY, '!addfact Volcano bosses hate ice', ROUNDTABLE);
    assert.deepStrictEqual([has(), last().status, under(m2).length], [1, 'approved', 1]);
});

// ── What the last look found ────────────────────────────────────────────────

test('the author was told once, and a second message is refused: it still waits, with its words', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await save(BEN, m);
    delete channels[WIKI][under(m)[0].id]; delete channels[WIKI][m.id];
    press(AMY, review(), 'Change the words'); await quiet();
    submit(AMY, ROUNDTABLE, box(AMY).data.custom_id, { text: 'Frost runes slow bosses in Sky Tower' }, review()); await quiet(); await minute(5);
    assert.deepStrictEqual([last().status, last().text, last().by, labels(review())], ['pending', 'Frost runes slow bosses in Sky Tower', `m_${ANA}`, ['Add it', 'Change the words', 'No']]);
    press(AMY, review(), 'Add it'); await quiet();
    assert.strictEqual(last().status, 'approved');
});
test('Discord does not take a change of the message under the author\'s: there is no second one, and nobody is pinged twice', async () => {
    await fresh();
    const m = await say(ANA, FACT, THREAD);
    await save(BEN, m);
    before = (call) => { if (call.startsWith(`PATCH /channels/${THREAD}/messages/`)) throw no(50083, 'Thread is archived', 400); };
    press(AMY, review(), 'Change the words'); await quiet();
    submit(AMY, ROUNDTABLE, box(AMY).data.custom_id, { text: 'Frost runes slow bosses in Sky Tower' }, review()); await quiet(); await minute(5);
    assert.deepStrictEqual([under(m).length, posted(THREAD).length, last().status, labels(review()).length], [1, 1, 'pending', 3]);
});
test('a thread was closed since: the bot opens it before it changes its message there', async () => {
    await fresh();
    const m = await say(ANA, FACT, THREAD);
    await save(BEN, m);
    const thread = client.channels.cache.get(THREAD), calls = [];
    thread.archived = true; thread.setArchived = async (to) => { calls.push(to); thread.archived = to; };
    press(AMY, review(), 'Add it'); await quiet();
    assert.deepStrictEqual([calls, /An official added this/.test(under(m)[0].content)], [[false], true]);
});
for (const [how, next] of [['', async () => {}], [', and the bot starts again', restart]]) test(`an older copy of the ledger is put back over a yes${how}: it is marked again, and nobody is told anything wrong`, async () => {
    for (const topic of ['', ' runes']) {
        await fresh();
        const m = await say(ANA, FACT);
        await save(BEN, m);
        const sunday = files[LEDGER];
        await say(AMY, `!approve 1${topic}`, ROUNDTABLE);
        const told = toMember(ANA).length;
        later(3 * 24 * HOUR); files[LEDGER] = sunday;
        await next(); await minute(3);
        assert.deepStrictEqual([last().status, has(), labels(review()), under(m).length, labels(under(m)[0]), toMember(ANA).length], ['approved', 1, ['Take it out again'], 1, [], told]);
        await takeOut();
        assert.deepStrictEqual([has(), last().withdrawn, under(m)], [0, true, []]);
    }
});
test('the same words by the same member a second time wait for an official, although the first ones are a fact', async () => {
    await fresh();
    await say(ANA, `!suggest ${FACT}`, ARCH_AI);
    press(AMY, review(), 'Add it'); await quiet(); later(2 * 60000);
    await say(ANA, `!suggest ${FACT}`, ARCH_AI); await minute(3);
    assert.deepStrictEqual(ledger().map((r) => r.status), ['approved', 'pending']);
});
test('taken back by an official, and then an older copy of the ledger: it stays taken back, and the bot does not say that it was the author', async () => {
    await fresh();
    const m = await say(ANA, FACT);
    await save(BEN, m);
    const sunday = files[LEDGER];
    press(AMY, under(m)[0], "Please don't use it"); await quiet();
    files[LEDGER] = sunday; await minute(3);
    assert.deepStrictEqual([last().withdrawn, last().text, under(m)], [true, '', []]);
    assert.match(review().content, /🗑️ It was taken back\.$/);
    // And what was taken out again after a yes.
    const m2 = await added(), before2 = ledger().map(({ approved_locator: _, reviewed_by: __, reviewed_at: ___, approvedBy: ____, ...r }) => ({ ...r, status: 'pending' }));
    await takeOut();
    files[LEDGER] = JSON.stringify(before2); await minute(3);
    assert.deepStrictEqual([last().withdrawn, under(m2), has()], [true, [], 0]);
});
test('an older copy of the ledger, and the post to the officials was deleted: they get a new one', async () => {
    await fresh();
    await say(ANA, `!suggest ${FACT}`, ARCH_AI);
    const sunday = files[LEDGER];
    delete channels[ROUNDTABLE][review().id];
    await say(AMY, '!reject 1 no', ROUNDTABLE); await minute();
    files[LEDGER] = sunday; await minute(3);
    assert.deepStrictEqual([last().status, labels(review())], ['pending', ['Add it', 'Change the words', 'No']]);
});

// ── What Arch AI could not answer ───────────────────────────────────────────

const GAP = 'I searched every corner of my memory and came up empty on that one.';
const askAI = async (from, question, answer = GAP, more) => { aiSays = answer; await say(from, question, ARCH_AI, more); aiSays = 'Fine.'; };
const list = () => (saved['open-questions'] || { questions: [] }).questions;
const weekly = () => inChannel(ROUNDTABLE).filter((m) => /^### ❓ Arch AI could not answer/.test(words(m)));

test('a question without an answer is kept, without who asked it and where, and the same one counts', async () => {
    await fresh();
    await askAI(ANA, `<@${BEN}> What does the Tablet of Destiny do?`);
    await askAI(BEN, 'what does tablet of destiny do');
    await askAI(CAT, 'What is Rumble Squad?', 'Rumble Squad is a mode for four players.');
    await askAI(CAT, 'and in PvP?');
    assert.deepStrictEqual(list().map(({ at: _, last: __, ...q }) => q), [{ id: 1, text: 'What does the Tablet of Destiny do?', count: 2 }]);
    assert.ok(![`"${ANA}"`, `<@${BEN}>`, ARCH_AI, `m_${ANA}`].some((x) => JSON.stringify(saved['open-questions']).includes(x)));
});
test('nothing is kept of somebody on the list of !forget, and nothing that came with a picture', async () => {
    await fresh({ keep: { forgotten: { [ANA]: { at: '2026-12-01T00:00:00.000Z' } } } });
    await askAI(ANA, 'What does the Tablet of Destiny do?');
    await askAI(EVE, 'What does the Tablet of Destiny do?', GAP, { attachments: [{ id: '1', filename: 'a.png', url: 'https://example.com/a.png', proxy_url: 'https://example.com/a.png', size: 1, content_type: 'image/png' }] });
    assert.deepStrictEqual(list(), []);
});
/** Six questions, the third one asked three times, and then Monday, one minute before nine. */
async function monday() {
    await fresh();
    for (const thing of ['Tablet of Destiny', 'Rumble Squad', 'Solitary Trial', 'Healing Sprite', 'Aurocite Rebate', 'Royal Soiree']) { await askAI(ANA, `What does the ${thing} do?`); later(60000); }
    await askAI(BEN, 'What does the Solitary Trial do?'); await askAI(CAT, 'What does the Solitary Trial do?');
    moveTo('2026-12-28T16:58:30Z');
    await minute();
    assert.deepStrictEqual(weekly(), [], 'one minute before nine');
    asked.length = 0;
    await minute();
}
test('on Monday at 9 AM Pacific the officials get the five that were asked most, once, also after restarts', async () => {
    await monday();
    const [post] = weekly();
    assert.deepStrictEqual(words(post).match(/What does the [A-Z]\w+/g), ['Solitary', 'Royal', 'Aurocite', 'Healing', 'Rumble'].map((w) => `What does the ${w}`));
    assert.match(words(post), /Solitary Trial do\?\n-# Asked 3 times, last <t:\d+:R>/);
    assert.deepStrictEqual(labels(post), Array(5).fill(['I know this', 'Not needed']).flat());
    assert.deepStrictEqual(post.allowed_mentions.parse, []);
    await minute(3); await restart(); await minute(); later(3 * DAY); await restart(); await minute();
    assert.deepStrictEqual([weekly().length, posted(ROUNDTABLE).length], [1, 1]);
    moveTo('2027-01-04T17:00:00Z');
    await minute();
    assert.strictEqual(weekly().length, 1, 'the new one takes the place of the old one');
    assert.notStrictEqual(weekly()[0].id, post.id);
});
test('a bot that was away on Monday catches up during the week, and a lost answer does not make two posts', async () => {
    await fresh();
    await askAI(ANA, 'What does the Tablet of Destiny do?');
    moveTo('2026-12-30T10:00:00Z');
    after = (call) => { if (/^POST \/channels\/(?:1498069222801277038|1424329611969433703)\/messages$/.test(call)) lost(); };
    await restart();
    after = () => {};
    assert.strictEqual(weekly().length, 1);
    await restart(); await minute(3);
    assert.strictEqual(weekly().length, 1);
});
test('nothing to ask: no post, and also none later that week', async () => {
    await fresh();
    moveTo('2026-12-28T17:00:00Z');
    await minute();
    await askAI(ANA, 'What does the Tablet of Destiny do?');
    await minute(2);
    assert.deepStrictEqual(weekly(), []);
});
test('"I know this": the answer is a suggestion of whoever knew it, and the question is done', async () => {
    await monday();
    const [post] = weekly();
    const know = buttons(post)[0].custom_id;
    pressId(AMY, post, know); await quiet();
    const { data } = box(AMY);
    assert.strictEqual(field(data, 'question').value, 'What does the Solitary Trial do?');
    submit(AMY, ROUNDTABLE, data.custom_id, { question: 'What does the Solitary Trial do?', text: 'It is a mode for one player.' }, post); await quiet();
    const { at: _, ...record } = last();
    assert.deepStrictEqual(record, { id: 1, text: 'What does the Solitary Trial do? It is a mode for one player.', by: `m_${AMY}`, userId: AMY, status: 'pending', source: 'question' });
    assert.strictEqual(list().find((q) => q.id === 3).done, 'answered');
    assert.match(words(weekly()[0]), /Solitary Trial do\?\n✅ Somebody has answered this one\./);
    assert.strictEqual(labels(weekly()[0]).length, 8);
    assert.match(review().content, new RegExp(`🙋 \\*\\*New suggestion #1\\*\\* from \\*\\*m\\\\_${AMY}\\*\\*, about something Arch AI could not answer:`));
    assert.match(whisper(AMY), /Thank you! Your answer is on the list/);
    // An answer without a word in it: the question stays open.
    const open = buttons(weekly()[0])[2].custom_id;
    for (const [question, text] of [['What does it do?', `<@${ANA}>`], ['', 'ok'], [`<@${ANA}>`, '         ']]) {
        submit(AMY, ROUNDTABLE, open.replace(/know:.*/, 'answer'), { question, text }, weekly()[0]); await quiet();
        assert.match(whisper(AMY), /^❌ That is too short/);
    }
    assert.deepStrictEqual([ledger().length, list().filter((q) => q.done).length], [1, 1]);
    // Somebody whose box was open has their answer kept as well.
    submit(BOB, ROUNDTABLE, data.custom_id, { question: 'What does the Solitary Trial do?', text: 'You fight alone.' }, post); await quiet();
    assert.strictEqual(last().by, `m_${BOB}`);
    pressId(BOB, post, know); await quiet();
    assert.match(whisper(BOB), /answered this one already/);
    await askAI(ANA, 'What does the Solitary Trial do?');
    moveTo('2027-01-04T17:00:00Z'); await minute();
    assert.ok(!words(weekly()[0]).includes('Solitary'), 'it does not come back next week');
});
for (const [how, end] of [['turned down', async () => { press(BOB, review(), 'No'); await quiet(); submit(BOB, ROUNDTABLE, box(BOB).data.custom_id, { reason: 'wrong' }, review()); await quiet(); }],
    ['turned down with the command', async () => { await say(BOB, '!reject 1 wrong', ROUNDTABLE); }],
    ['deleted, because its author is forgotten', async () => { const F = require('../lib/forget-member'); files[LEDGER] = JSON.stringify(F.clean('suggestions', ledger(), { id: AMY, names: [`m_${AMY}`] })); await minute(); }],
]) test(`"I know this", and then the answer is ${how}: the question waits again`, async () => {
    await monday();
    pressId(AMY, weekly()[0], buttons(weekly()[0])[0].custom_id); await quiet();
    submit(AMY, ROUNDTABLE, box(AMY).data.custom_id, { question: 'What does the Solitary Trial do?', text: 'It is a mode for one player.' }, weekly()[0]); await quiet();
    assert.deepStrictEqual([list().find((q) => q.id === 3).done, labels(weekly()[0]).length], ['answered', 8]);
    assert.ok(!JSON.stringify(list()).includes(`m_${AMY}`));
    await end(); await minute();
    assert.deepStrictEqual(['done' in list().find((q) => q.id === 3), labels(weekly()[0]).length], [false, 10], 'with its buttons, on the post that is up');
    moveTo('2027-01-04T17:00:00Z'); await minute();
    assert.match(words(weekly()[0]), /Solitary/, 'and next week');
});
test('two answers to one question: it only waits again when both are gone, also when an older ledger does not have them', async () => {
    await monday();
    const [post] = weekly();
    for (const who of [AMY, BOB]) { pressId(who, post, buttons(post)[0].custom_id); await quiet(); }
    for (const who of [AMY, BOB]) { submit(who, ROUNDTABLE, box(who).data.custom_id, { question: 'What does the Solitary Trial do?', text: `It is a mode, says ${who}.` }, post); await quiet(); }
    const isDone = () => 'done' in list().find((q) => q.id === 3);
    await say(AMY, '!approve 2', ROUNDTABLE); await say(AMY, '!reject 1 worse', ROUNDTABLE); await minute(3);
    assert.deepStrictEqual([ledger().map((r) => r.status), isDone()], [['rejected', 'approved'], true]);
    files[LEDGER] = '{broken'; await minute(3);
    assert.strictEqual(isDone(), true, 'a file that cannot be read right now says nothing');
    files[LEDGER] = JSON.stringify([{ id: 1, text: 'an old one', by: `m_${ANA}`, userId: ANA, at: '2026-05-01T00:00:00.000Z', status: 'approved' }]); await minute(3);
    assert.strictEqual(isDone(), false);
});
test('"Not needed": off the list, and a member cannot press either of them', async () => {
    await monday();
    const [post] = weekly(), [know, drop] = buttons(post).map((b) => b.custom_id);
    for (const id of [know, drop]) { pressId(CAT, post, id); await quiet(); assert.match(whisper(CAT), /`!questions` needs/); }
    pressId(AMY, post, drop); await quiet();
    assert.strictEqual(list().find((q) => q.id === 3).done, 'dropped');
    assert.match(words(weekly()[0]), /🗑️ Not needed\./);
    pressId(BOB, post, drop); await quiet();
    assert.match(whisper(BOB), /Another official said that this one is not needed/);
});
test('!questions shows the list at any time, a new one takes the place of the old one, and its buttons work', async () => {
    await monday();
    for (const [who, answer] of [[CAT, /needs \*\*Moderator/], [AMY, null]]) { await say(who, '!questions', ROUNDTABLE); if (answer) assert.match(replies().at(-1), answer); }
    const lists = () => weekly().filter((m) => m.message_reference);
    assert.strictEqual(lists().length, 1);
    assert.match(words(lists()[0]), /\*\*Asked too:\*\*\n\*\*#1\*\* What does the Tablet of Destiny do\?/);
    const [first] = lists();
    later(60000);
    await say(BOB, '!questions', ROUNDTABLE);
    assert.deepStrictEqual([lists().length, lists()[0].id === first.id, weekly().length], [1, false, 2]);
    pressId(AMY, lists()[0], buttons(lists()[0])[1].custom_id); await quiet();
    for (const post of weekly()) assert.match(words(post), /🗑️ Not needed\./, 'both posts follow the list');
    await fresh();
    await say(AMY, '!questions', ROUNDTABLE);
    assert.match(replies().at(-1), /No open questions/);
});
test('!questions remove takes the words away at once, from the file and from the posts', async () => {
    await monday();
    await say(AMY, '!questions remove 3', ROUNDTABLE);
    assert.strictEqual(replies().at(-1), '🗑️ Question #3 is deleted.');
    assert.ok(!JSON.stringify([list(), weekly()]).includes('Solitary'));
    await say(AMY, '!questions remove 99', ROUNDTABLE);
    assert.match(replies().at(-1), /no question #99/);
});
test('after 30 days a question is gone, from the file and from every post', async () => {
    await monday();
    await say(AMY, '!questions', ROUNDTABLE);
    await askAI(BEN, 'What does the Rumble Squad do?');
    moveTo('2027-01-23T18:00:00Z');                        // 31 days after the others
    before = (call) => { if (call === `POST /channels/${ROUNDTABLE}/messages`) throw no(0, 'down', 503); };
    await minute(2);
    assert.deepStrictEqual(list().map((q) => q.text), ['What does the Rumble Squad do?']);
    assert.ok(!JSON.stringify(weekly()).includes('Solitary') && !JSON.stringify(weekly()).includes('Tablet'), JSON.stringify(weekly().map(words)));
    before = () => {};
    moveTo('2027-02-20T18:00:00Z');
    await minute(2);
    assert.deepStrictEqual([list(), weekly()], [[], []]);
});
(async () => {
    let passed = 0;
    for (const [name, fn] of tests.filter(([name]) => !process.argv[2] || name.includes(process.argv[2]))) {
        try { await fn(); passed++; real.log(`  ✓ ${name}`); }
        catch (e) { real.error(`  ✗ ${name}\n    ${process.argv[2] ? e.stack : e.message}${process.argv[2] ? `\n${logged.join('\n')}` : ''}`); process.exitCode = 1; }
    }
    real.log(`\n${passed}/${process.argv[2] ? '?' : tests.length} passed`);
    process.exit(process.exitCode || 0);
})();
