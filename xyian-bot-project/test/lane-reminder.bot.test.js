'use strict';

// Drives the REAL bot.js for `!lanes` and the Thursday post. Run:
//   node xyian-bot-project/test/lane-reminder.bot.test.js
//
// Same approach as hero-vote.bot.test.js: the login is a no-op, state lives in memory, and
// channels record what is sent. The reminder itself is tested in lane-reminder.test.js; this
// checks who may do what, that it is wired to both guild channels, and that a start posts it.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const { Client, Collection, PermissionsBitField } = require('discord.js');
const stateStore = require('../lib/state-store');

// The bot believes it is the evening of Thursday, 31 December 2026, in Europe: 19:30 UTC, an hour and a half after the post was due.
const realNow = Date.now, shift = Date.parse('2026-12-31T19:30:00Z') - realNow();
Date.now = () => realNow() + shift;

const DEBUG = '1424329611969433703', GVG = '1424147322811580518', PXY = '1539266485648760844', CROSS = '1425322796820725760', GENERAL = 'general-id';
const saved = {};
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };
stateStore.loadState = (name, defaults) => defaults;

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const quiet = {}; for (const k of ['log', 'warn', 'error']) { quiet[k] = console[k]; console[k] = () => {}; }
require('../lib/home-server').id = 'g';                 // the server these tests play in
require('../bot.js');

const sent = [];
const asPayload = (p) => (typeof p === 'string' ? { content: p } : p);
const everything = ['ViewChannel', 'SendMessages', 'EmbedLinks', 'ReadMessageHistory', 'AttachFiles'];
const channelNamed = (id, name) => ({ id, name, type: 0, guildId: 'g', may: everything, isThread: () => false, permissionsFor() { return new PermissionsBitField(this.may); },
    send: async (p) => { sent.push({ to: id, ...asPayload(p) }); return { id: String(sent.length) }; } });
const channels = { [DEBUG]: channelNamed(DEBUG, 'debug-logs'), [GVG]: channelNamed(GVG, 'gvg-expedition-strategy'), [PXY]: channelNamed(PXY, 'official-projectxy-guild'), [CROSS]: channelNamed(CROSS, 'cross-server'), [GENERAL]: channelNamed(GENERAL, 'general') };
client.user = { id: '900', username: 'elder', tag: 'elder', bot: true };
client.channels.fetch = async (id) => { if (!channels[id]) throw new Error('Unknown Channel'); return channels[id]; };

let id = 1;
async function say(from, text, { channel = CROSS, held = [] } = {}) {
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
    return { reply: sent.find((p) => p.reply), log: sent.filter((p) => p.to === DEBUG), posts: sent.filter((p) => !p.reply && p.to !== DEBUG) };
}
const ADMIN = { held: ['ProjectXY Official'] };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a member is refused, with a line in #debug-logs, and nothing changes', async () => {
    for (const word of ['', ' on', ' off', ' preview']) {
        const { reply, log, posts } = await say('ana', `!lanes${word}`);
        assert.match(reply.content, /owner-only|needs \*\*XYIAN OFFICIAL\*\*/, word);
        assert.match(log[0].content, /Denied.*!lanes/);
        assert.deepStrictEqual(posts, []);
    }
    assert.strictEqual(saved['lane-reminder'], undefined);
});
test('an official sees the preview where they type it, and that it is off, but cannot turn it on', async () => {
    const { reply, posts } = await say('ben', '!lanes preview', { ...ADMIN, channel: PXY });
    assert.strictEqual(reply.to, PXY);
    assert.match(reply.content, /nothing is posted[^]*is \*\*off\*\*/);
    assert.match(reply.embeds[0].description, /<t:1798804800:F>[^]*Your arena preset[^]*Your lane/);
    assert.deepStrictEqual(posts, []);
    for (const word of ['on', 'off']) assert.match((await say('ben', `!lanes ${word}`, ADMIN)).reply.content, /owner-only/);
    assert.strictEqual(saved['lane-reminder'], undefined);
});
test('it is shown where it is typed, also in #general, which is closed to most commands', async () => {
    const { reply, posts } = await say('ben', '!lanes preview', { ...ADMIN, channel: GENERAL });
    assert.match(reply.embeds[0].title, /lanes lock soon/);
    assert.deepStrictEqual([reply.to, posts], [GENERAL, []]);
});
test('the owner turns it on; the command itself posts nothing', async () => {
    const { reply, posts } = await say('owner', '!lanes on');
    assert.match(reply.content, new RegExp(`is \\*\\*on\\*\\*\\. The next one goes out in the next few minutes in <#${GVG}> and <#${PXY}>`));
    assert.deepStrictEqual(posts, []);
    assert.ok(saved['lane-reminder'].enabledAt);
});
test('a start posts the reminder that is due, once per guild, with no ping; and says which channel it may not read back', async () => {
    channels[PXY].may = everything.filter((p) => p !== 'ReadMessageHistory');
    sent.length = 0;
    client.emit('clientReady');
    const posts = () => sent.filter((p) => p.embeds && /lanes lock soon/.test(p.embeds[0].title));
    const alert = () => sent.find((p) => p.to === DEBUG && /Post channel degraded/.test(p.content || ''));
    for (let i = 0; i < 400 && !(posts().length >= 2 && alert()); i++) await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 50));
    assert.deepStrictEqual(posts().map((p) => p.to), [GVG, PXY]);
    assert.ok(posts().every((p) => p.allowedMentions.parse.length === 0 && p.enforceNonce));
    assert.deepStrictEqual(Object.keys(saved['lane-reminder'].posts).sort(), [GVG, PXY]);
    assert.match(alert().content, /`lanes-projectxy` — missing permission\(s\): ReadMessageHistory/);
    assert.doesNotMatch(alert().content, /lanes-xyian/);
    assert.match((await say('ben', '!lanes', ADMIN)).reply.content, /is \*\*on\*\*\. The next one goes out <t:1799344800:F>/);
});
test('it saves nothing about members, and never writes the knowledge base', async () => {
    assert.strictEqual(saved.knowledge, undefined);
    assert.deepStrictEqual(Object.keys(saved['lane-reminder']).sort(), ['enabledAt', 'posts']);
    for (const slot of Object.values(saved['lane-reminder'].posts)) assert.deepStrictEqual(Object.keys(slot).sort(), ['lock', 'messageId', 'old', 'triedAt']);
});
test('the owner turns it off', async () => {
    assert.match((await say('owner', '!lanes off')).reply.content, /is \*\*off\*\*\. No new ones go out/);
    assert.strictEqual(saved['lane-reminder'].enabledAt, null);
});
test('!help names it in a field of its own, so that it takes no room from the rest, and still fits in an embed', async () => {
    const { title, description, fields, footer } = (await say('ana', '!help')).reply.embeds[0].data;
    assert.match(fields.find((f) => /Lane reminder/.test(f.name)).value, /!lanes preview/);
    assert.match(description, /Door Opener → Recruiter → Roundtable Steward → Marshal/);
    assert.ok(description.length <= 4096, `${description.length} characters`);
    assert.ok(fields.every((f) => f.name.length <= 256 && f.value.length <= 1024));
    const all = title.length + description.length + footer.text.length + fields.reduce((sum, f) => sum + f.name.length + f.value.length, 0);
    assert.ok(all <= 6000, `${all} characters in the whole embed`);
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
