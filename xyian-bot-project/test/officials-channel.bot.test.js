'use strict';

// Where officials are asked to check something. Run:
//   node xyian-bot-project/test/officials-channel.bot.test.js
//
// New suggestions and new server records go to #leadership-roundtable, because only
// some of the officials can open #debug-logs (Kyle, 2026-12-22: a suggestion had
// waited there for ten days). Lines that ask nobody for anything stay in #debug-logs.
//
// Drives the REAL bot.js, as thanks.bot.test.js does: the login is a no-op, OpenAI is
// a stub, and every file the bot writes stays in memory, data/knowledge.json included.
process.env.OPENAI_API_KEY = 'test';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Client, Collection, PermissionsBitField } = require('discord.js');
const OpenAI = require('openai');
const stateStore = require('../lib/state-store');

const ROUNDTABLE = '1498069222801277038', DEBUG = '1424329611969433703', ARCH_AI = '1424322391160393790', CROSS = '1425322796820725760', FEED = '1547116531161497600';

const SUGGESTIONS = path.join(__dirname, '..', 'data', 'suggestions.json');
const files = { [SUGGESTIONS]: '[]' };
const readFile = fs.readFileSync;
fs.readFileSync = (file, ...rest) => (file in files ? files[file] : readFile(file, ...rest));
fs.writeFileSync = (file, data) => { files[file] = String(data); };
let saves = true;                                                    // whether the volume takes a write
stateStore.saveState = (name, value) => { if (saves && name === 'suggestions') files[SUGGESTIONS] = JSON.stringify(value); return saves; };
stateStore.loadState = (name, defaults) => (name === 'welcome-dm-messages' ? [['dm1', { userId: 'newbie', username: 'newbie_name' }]] : defaults);

const FACT = 'The Frostbite set bonus also works in Abyssal Tide';
OpenAI.Chat.Completions.prototype.create = async () => ({ choices: [{ message: { content: `A fine build.\n=== CANDIDATES ===\n[{"text":"${FACT}","category":"runes","key":"frostbite","confidence":"high"}]` } }] });

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const quiet = {}; for (const k of ['log', 'warn', 'error']) { quiet[k] = console[k]; console[k] = () => {}; }
require('../lib/home-server').id = 'g';                 // the server these tests play in
require('../bot.js');
for (const k of ['log', 'warn', 'error']) console[k] = () => {};                 // the bot also logs what these tests break on purpose

// ── a small Discord ─────────────────────────────────────────────────────────

const sent = [];
const everyone = { id: 'g', name: '@everyone' };
const everything = ['ViewChannel', 'SendMessages', 'EmbedLinks', 'ReadMessageHistory', 'AttachFiles'];
const channelNamed = (id, name) => ({ id, name, type: 0, may: everything, isThread: () => false, sendTyping: async () => {},
    permissionsFor(who) { return new PermissionsBitField(who === everyone ? ['ViewChannel'] : this.may); },
    messages: { fetch: async () => new Collection() },
    send: async (p) => { sent.push({ to: id, ...(typeof p === 'string' ? { content: p } : p) }); return { id: 'sent' }; } });
const named = { [ROUNDTABLE]: 'leadership-roundtable', [DEBUG]: 'debug-logs', [ARCH_AI]: 'arch-ai', [CROSS]: 'cross-server', [FEED]: 'achievements' };
const channels = Object.fromEntries(Object.entries(named).map(([id, name]) => [id, channelNamed(id, name)]));
client.user = { id: '900', username: 'elder', tag: 'elder', bot: true };
client.channels.fetch = async (id) => { if (!channels[id]) throw new Error('Unknown Channel'); return channels[id]; };

const role = (name) => ({ id: `r-${name}`, name });
const members = {};
function member(id, ...held) {
    const user = { id, username: `${id}_name`, tag: id, bot: false, send: async (p) => { sent.push({ to: `dm:${id}`, ...(typeof p === 'string' ? { content: p } : p) }); }, displayAvatarURL: () => 'https://example.com/a.png' };
    members[id] = { id, displayName: id, user, roles: { cache: new Collection(held.map((n) => [n, role(n)])), add: async () => {} }, permissions: { has: () => false } };
}
for (const id of ['ana', 'ben', 'cat', 'dan']) member(id, 'AI Enabled');
member('eve', 'AI Enabled', 'Arch Legend'); member('fay', 'AI Enabled', 'Arch Legend'); member('newbie'); member('off', 'Moderator'); member('chief', 'XYIAN OFFICIAL');
client.users.fetch = async (id) => members[id].user;
const guild = { id: 'g', channels: { cache: new Collection() }, members: { cache: new Collection(), fetch: async (id) => (id ? members[id] : new Collection()) }, roles: { cache: new Collection(), everyone } };

let id = 100;
async function say(from, content, { channel = CROSS, image = false } = {}) {
    const mid = String(id++);
    const m = {
        id: mid, author: members[from].user, member: members[from], guild, guildId: 'g', channel: channels[channel], content, url: `https://discord.com/channels/g/${channel}/${mid}`,
        createdTimestamp: Date.now(), webhookId: null, system: false, partial: false, reference: null, embeds: [], reactions: { cache: new Collection() },
        attachments: new Collection(image ? [['a', { url: 'https://example.com/shot.png', name: 'shot.png', contentType: 'image/png' }]] : []),
        mentions: { repliedUser: null, users: new Collection(), members: new Collection() },
        reply: async (p) => { sent.push({ to: 'reply', ...(typeof p === 'string' ? { content: p } : p) }); return { id: 'r', react: async () => {}, createReactionCollector: () => ({ on: () => {} }) }; },
    };
    sent.length = 0;
    for (const fn of client.listeners('messageCreate')) await fn(m);
    return sent.slice();
}
const words = (p) => p.content || (p.embeds[0].data || p.embeds[0]).description;
const to = (posts, where) => posts.filter((p) => p.to === where).map(words);
const answer = (posts) => { const r = to(posts, 'reply'); assert.strictEqual(r.length, 1, JSON.stringify(posts)); return r[0]; };
const queue = () => JSON.parse(files[SUGGESTIONS]);
const about = (posts, where, what) => to(posts, where).filter((t) => what.test(t));

/** Run `fn` with #leadership-roundtable out of reach, in each way that can happen. */
async function withoutRoundtable(fn) {
    const real = channels[ROUNDTABLE];
    const ways = { 'the channel is gone': undefined, 'the bot may not post there': { ...real, send: async () => { throw new Error('Missing Permissions'); } } };
    for (const [how, channel] of Object.entries(ways)) {
        if (channel) channels[ROUNDTABLE] = channel; else delete channels[ROUNDTABLE];
        try { await fn(how); } finally { channels[ROUNDTABLE] = real; }
    }
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('!suggest asks the officials in #leadership-roundtable, once, and pings nobody', async () => {
    const posts = await say('ana', '!suggest @everyone Griffin Amulet caps at level 5', { channel: ARCH_AI });
    assert.deepStrictEqual(to(posts, ROUNDTABLE), ['💡 **New suggestion #1** from **ana\\_name**:\n> \\@everyone Griffin Amulet caps at level 5\n-# To put it under a topic: `!approve 1 <topic>`']);
    assert.deepStrictEqual(posts.find((p) => p.to === ROUNDTABLE).allowedMentions, { parse: [] }, 'members type this text');
    assert.deepStrictEqual(about(posts, DEBUG, /suggestion/i), []);
    assert.match(answer(posts), /submitted for admin review/);
});
test('a fact read from a screenshot asks in the same place, and pings nobody', async () => {
    const posts = await say('eve', 'what do you think?', { channel: ARCH_AI, image: true });
    const [ask] = to(posts, ROUNDTABLE);
    assert.match(ask || '', new RegExp(`New suggestion #2\\*\\* from \\*\\*eve.*screenshot for \`runes\\.frostbite\`[\\s\\S]*${FACT}[\\s\\S]*!approve 2 <topic>`));
    assert.deepStrictEqual(posts.find((p) => p.to === ROUNDTABLE).allowedMentions, { parse: [] });
    assert.deepStrictEqual(about(posts, DEBUG, /suggestion/i), []);
    assert.strictEqual(queue().at(-1).source, 'vision');
});
test('a new server record asks in the same place', async () => {
    const posts = await say('ana', '!record tower 4100', { image: true });
    assert.match(to(posts, ROUNDTABLE)[0] || '', /Record R1[\s\S]*`!approve R1` or `!reject R1 <reason>`/);
    assert.deepStrictEqual(about(posts, DEBUG, /Record R/), []);
    assert.match(answer(posts), /Sent to the officials/);
});
test('#leadership-roundtable out of reach: #debug-logs gets it, so nothing waits unseen', async () => {
    const members = ['ben', 'cat'];
    let floor = 4200;
    await withoutRoundtable(async (how) => {
        const suggestion = await say(members.shift(), '!suggest Griffin Amulet caps at level 6', { channel: ARCH_AI });
        assert.strictEqual(about(suggestion, DEBUG, /New suggestion/).length, 1, how);
        const record = await say('dan', `!record tower ${floor++}`, { image: true });
        assert.strictEqual(about(record, DEBUG, /`!approve R\d`/).length, 1, how);
        assert.match(answer(record), /Sent to the officials/, how);
    });
});
test('neither channel can be reached: the member with a record is told what to do', async () => {
    const debug = channels[DEBUG];
    delete channels[DEBUG];
    try { await withoutRoundtable(async (how) => assert.match(answer(await say('dan', '!record jungle 1900', { image: true })), /could not reach the officials/, how)); }
    finally { channels[DEBUG] = debug; }
});
test('every review command works when it is typed in #leadership-roundtable', async () => {
    const here = { channel: ROUNDTABLE };
    const [first, second] = queue().filter((s) => s.status === 'pending').map((s) => s.id);
    assert.match(answer(await say('off', '!suggestions', here)), new RegExp(`\\*\\*#${first}\\*\\*`));
    assert.match(answer(await say('off', `!edit ${first} Griffin Amulet caps at level 7`, here)), /updated/);
    assert.match(answer(await say('off', `!approve ${first}`, here)), /approved and filed under/);
    assert.match(answer(await say('off', `!reject ${second} not sure`, here)), /rejected\. Reason: not sure/);
    assert.deepStrictEqual(queue().slice(0, 2).map((s) => s.status), ['approved', 'rejected']);
    assert.match(answer(await say('off', '!records pending', here)), /\*\*R1\*\*/);
    assert.match(answer(await say('off', '!approve R1', here)), /R1 approved/);
    assert.match(answer(await say('off', '!reject R3 blurry', here)), /R3 rejected/);
});
test('lines that ask nobody for anything stay in #debug-logs: a denial, a removed record', async () => {
    const denied = await say('ben', '!approve R1');
    assert.match(to(denied, DEBUG)[0], /Denied/);
    const removed = await say('chief', '!removerecord R1 wrong floor');
    assert.match(to(removed, DEBUG)[0], /R1 removed[\s\S]*Reason: wrong floor/);
    assert.deepStrictEqual([...to(denied, ROUNDTABLE), ...to(removed, ROUNDTABLE)], []);
});
test('a ledger that could not be saved: nobody is told that it was, and nobody gets a DM about it', async () => {
    await say('dan', '!suggest Volcano bosses drop the fire rune twice');
    const { id } = queue().at(-1), before = files[SUGGESTIONS];
    saves = false;
    try {
        for (const command of [`!edit ${id} Volcano bosses drop the fire rune once`, `!reject ${id} not true`]) {
            const posts = await say('off', command);
            assert.match(answer(posts), /^❌ Could not save that, so nothing was changed/, command);
            assert.deepStrictEqual(to(posts, 'dm:dan'), [], command);
        }
        const posts = await say('fay', 'and what about this one?', { channel: ARCH_AI, image: true });     // not eve: one screenshot a minute
        assert.strictEqual(answer(posts), 'A fine build.');
        assert.deepStrictEqual(to(posts, ROUNDTABLE), []);
    } finally { saves = true; }
    assert.strictEqual(files[SUGGESTIONS], before);
});
test('a guild verification request still reaches both channels', async () => {
    sent.length = 0;
    client.guilds.cache.set('g', guild);
    for (const fn of client.listeners('messageReactionAdd')) await fn({ emoji: { name: '⚔️' }, message: { id: 'dm1' } }, members.newbie.user);
    client.guilds.cache.delete('g');                    // the test after this one starts without it
    for (const where of [ROUNDTABLE, DEBUG]) assert.strictEqual(about(sent, where, /Guild verification request/).length, 1, where);
});
test('at boot the bot says so when it cannot post in #leadership-roundtable, or cannot read back in #cross-server', async () => {
    channels[ROUNDTABLE].may = ['ViewChannel'];
    channels[CROSS].may = everything.filter((p) => p !== 'ReadMessageHistory');      // without it a new member would be pinged twice after a restart
    sent.length = 0;
    client.emit('clientReady');
    const alert = () => about(sent, DEBUG, /Post channel degraded/)[0];
    for (let i = 0; i < 200 && !alert(); i++) await new Promise((r) => setTimeout(r, 5));
    assert.match(alert() || JSON.stringify(sent.map(words)), /`officials` — missing permission\(s\): SendMessages, EmbedLinks/);
    assert.match(alert(), /`crossServer` — missing permission\(s\): ReadMessageHistory/);
});

(async () => {
    let passed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; quiet.log(`  ✓ ${name}`); }
        catch (e) { quiet.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
    }
    quiet.log(`\n${passed}/${tests.length} passed`);
    process.exit(process.exitCode || 0);                // the health server and the timers keep running otherwise
})();
