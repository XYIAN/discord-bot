'use strict';

// Drives the REAL bot.js for `!events`. Run:
//   node xyian-bot-project/test/event-list.bot.test.js
//
// The login is a no-op, state lives in memory, channels record what is sent, and the network answers for Discord's
// event list. What belongs in the list is tested in event-list.test.js; this checks who may type what, and that bot.js
// is wired to it. Nothing here may depend on today's date: the calendar runs out one day.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const { execFileSync } = require('child_process');
const { Client, Collection } = require('discord.js');
const stateStore = require('../lib/state-store');

const DEBUG = '1424329611969433703', TESTING = '1429497007814479903', GENERAL = 'general-id', US = '7'.repeat(18), ELDER = '9'.repeat(18);
const saved = {};
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };
const defaultOf = {};
stateStore.loadState = (name, defaults) => { defaultOf[name] = defaults; return name === 'event-list' ? { enabledAt: 1 } : defaults; };   // it was turned on before this start

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const quiet = {}; for (const k of ['log', 'warn']) { quiet[k] = console[k]; console[k] = () => {}; }
require('../lib/home-server').id = US;                  // the server these tests play in
require('../bot.js');

const sent = [];
const asPayload = (p) => (typeof p === 'string' ? { content: p } : p);
const channelNamed = (id, name) => ({ id, name, type: 0, guildId: US, isThread: () => false, send: async (p) => { sent.push({ to: id, ...asPayload(p) }); return { id: String(sent.length) }; } });
const channels = { [DEBUG]: channelNamed(DEBUG, 'debug-logs'), [TESTING]: channelNamed(TESTING, 'beta-testing'), [GENERAL]: channelNamed(GENERAL, 'general') };
client.channels.fetch = async (id) => { if (!channels[id]) throw new Error('Unknown Channel'); return channels[id]; };
client.user = { id: ELDER, tag: 'elder', username: 'elder' };
client.guilds.cache.set(US, { id: US, channels: { fetch: async () => new Collection() }, members: { me: { permissions: { has: () => true } }, fetch: async () => { throw new Error('nobody'); } }, roles: { cache: new Collection() } });

/** The event list of the server: one event of ours, one of a person. */
const oldEvents = () => [ELDER, '6'.repeat(18)].map((creator_id, i) => ({ id: String(i + 1).repeat(18), guild_id: US, creator_id, entity_type: 3, status: 1, name: i ? 'Movie night' : 'Old event', description: i ? '' : 'x\n\nMade by XY Elder · code old-event',
    entity_metadata: { location: 'In the game' }, scheduled_start_time: new Date(Date.now() + 864e5).toISOString(), scheduled_end_time: new Date(Date.now() + 2 * 864e5).toISOString() }));
const list = oldEvents();
const requests = [];
const makeRequest = async (url, { method, body }) => {
    assert.ok(url.includes(`/guilds/${US}/scheduled-events`), url);
    requests.push(method.toUpperCase());
    if (method.toUpperCase() === 'DELETE') { list.splice(list.findIndex((e) => url.endsWith(e.id)), 1); return new Response(null, { status: 204 }); }
    const made = method.toUpperCase() === 'POST' && { ...JSON.parse(body), id: String(BigInt('3'.repeat(18)) + BigInt(list.length)), guild_id: US, creator_id: ELDER, status: 1 };
    if (made) list.push(made);
    return new Response(JSON.stringify(made || list), { status: 200, headers: { 'content-type': 'application/json' } });
};
client.rest.options.makeRequest = client.options.rest.makeRequest = makeRequest;
client.rest.setToken(client.token);                     // login() does that, and there was none

let id = 1;
async function say(from, text, { channel = TESTING, held = [], guildId = US } = {}) {
    sent.length = 0;
    const user = { id: from, username: `${from}_name`, bot: false, displayAvatarURL: () => 'https://example.com/a.png' };
    const member = { id: from, displayName: from, user, permissions: { has: () => false }, roles: { cache: new Collection(held.map((name) => [name, { id: name, name }])), add: async () => {} } };
    const guild = { id: guildId, channels: { cache: new Collection() }, members: { fetch: async () => member }, roles: { cache: new Collection() } };
    const message = {
        id: String(id++), author: user, member, guild, guildId, channel: channels[channel], content: text, createdTimestamp: Date.now(), webhookId: null, system: false, partial: false, reference: null,
        attachments: new Collection(), embeds: [], reactions: { cache: new Collection() }, mentions: { repliedUser: null, users: new Collection(), members: new Collection() },
        reply: async (p) => { sent.push({ to: channel, reply: true, ...asPayload(p) }); return { id: 'r' }; },
    };
    for (const fn of client.listeners('messageCreate')) await fn(message);
    return { reply: sent.find((p) => p.reply), log: sent.filter((p) => p.to === DEBUG) };
}
const until = async (what) => { for (let i = 0; i < 400 && !what(); i++) await new Promise((r) => { setTimeout(r, 5); }); assert.ok(what(), `did not happen: ${what}`); };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('nobody but the owner can use it, not even to look: a line in #debug-logs and no request', async () => {
    for (const held of [[], ['Moderator'], ['XYIAN OFFICIAL', 'Admin']]) for (const text of ['!events', '!events preview', '!events on', '!events off', '!events off clear']) {
        const { reply, log } = await say('ben', text, { held });
        assert.match(reply.content, /owner-only/, text);
        assert.match(log[0].content, /Denied.*!events/);
    }
    assert.deepStrictEqual([requests, saved['event-list']], [[], undefined]);
});
test('not in #general, and not from another server', async () => {
    assert.strictEqual((await say('owner', '!events', { channel: GENERAL })).reply, undefined);
    assert.strictEqual((await say('owner', '!events on', { guildId: '8'.repeat(18) })).reply, undefined);
    assert.strictEqual(requests.length, 0);
});
test('a start brings the list in line by itself when it was turned on, and without a state file it is off', async () => {
    client.emit('clientReady');
    await until(() => saved['event-list'] && saved['event-list'].comparedDay);
    assert.strictEqual(requests[0], 'GET');
    assert.ok(!list.some((e) => e.name === 'Old event') && list.some((e) => e.name === 'Movie night'));
    assert.deepStrictEqual(defaultOf['event-list'], {});
});
test('the owner turns it off, looks, and gets the preview in the channel it was typed in, and nothing changes', async () => {
    assert.match((await say('owner', '!events off')).reply.content, /is \*\*off\*\*/);
    list.splice(0, list.length, ...oldEvents());
    delete saved['event-list'];
    requests.length = 0;
    const look = await say('owner', '!events');
    assert.match(look.reply.embeds[0].description, /Off\.[^]*Made by me: 1[^]*Old event[^]*1 other event in the list/);
    const preview = await say('owner', '!events preview');
    assert.strictEqual(preview.reply.to, TESTING);
    assert.match(preview.reply.embeds[0].description, /Nothing is made or changed[^]*I would remove 1\*\*\n• Old event/);
    assert.ok(requests.every((m) => m === 'GET'));
    assert.strictEqual(saved['event-list'], undefined);
});
test('on: saved in its own file, brought in line at once, one line in #debug-logs. off clear takes ours away and leaves the rest', async () => {
    assert.match((await say('owner', '!events on')).reply.content, /is \*\*on\*\*/);
    await until(() => sent.some((p) => p.to === DEBUG && /Event list\*\*: .*removed Old event/.test(p.content) && p.allowedMentions.parse.length === 0));
    assert.ok(saved['event-list'].enabledAt);
    assert.ok(!list.some((e) => e.name === 'Old event') && list.some((e) => e.name === 'Movie night'));
    assert.match((await say('owner', '!events off clear')).reply.content, /take my own events away/);
    await until(() => saved['event-list'].clearing === false);
    assert.deepStrictEqual(list.map((e) => e.name), ['Movie night']);
    assert.strictEqual(saved['event-list'].enabledAt, null);
});
test('!help names it in a field of its own, because the text above is nearly full', async () => {
    const { description, fields, title, footer } = (await say('ana', '!help')).reply.embeds[0].data;
    const [ours] = fields.filter((f) => f.value.includes('`!events`'));
    assert.ok(ours && /owner/i.test(ours.name) && ours.value.length <= 1024);
    assert.ok(!description.includes('!events'), 'nothing of ours in it');
    assert.ok(description.length <= 4096, `${description.length} characters`);
    const all = [title, description, footer.text, ...fields.flatMap((f) => [f.name, f.value])].join('').length;
    assert.ok(all <= 6000, `${all} characters`);         // Discord's limit for all of an embed together
    quiet.log(`    (${description.length} of 4096 characters, ${all} of 6000 with the fields)`);
});
test('its file is never committed', () => {
    const file = 'xyian-bot-project/data/event-list.json';
    assert.strictEqual(execFileSync('git', ['check-ignore', file], { cwd: require('path').join(__dirname, '..', '..'), encoding: 'utf8' }).trim(), file);
});

(async () => {
    let passed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; quiet.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; }
    }
    quiet.log(`\n${passed}/${tests.length} passed`);
    process.exit(process.exitCode || 0);                // the health server and the timers keep running otherwise
})();
