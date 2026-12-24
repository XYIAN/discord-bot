'use strict';

// Drives the REAL command handler in bot.js for `!executeorder66`. Run:
//   node xyian-bot-project/test/game-night.bot.test.js
//
// The poll itself is tested in game-night.test.js. This checks that bot.js is wired to it,
// that only the owner can use it, and that nobody else can find out that it exists: for
// them everything has to be the same as for a word the bot does not know.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Client, Collection, PermissionsBitField } = require('discord.js');
const stateStore = require('../lib/state-store');
const { idAt } = require('../lib/hero-vote');
const { text } = require('../lib/game-night');

const OFFICIALS = '1498069222801277038', DEBUG = '1424329611969433703', VOTES = '1585131714437451866', ARCH_AI = '1424322391160393790', BETA = '1429497007814479903', GENERAL = 'general-id', GUILD = 'guild-id';
const saved = {};
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };
stateStore.loadState = (name, defaults) => defaults;

let client, desk, later = 0;
Client.prototype.login = async function () { client = this; return 'test'; };
const deskModule = require('../lib/game-night-desk'), create = deskModule.createGameNight;
deskModule.createGameNight = (deps) => (desk = create({ ...deps, now: () => Date.now() + later }));
const quiet = {}; for (const k of ['log', 'warn']) { quiet[k] = console[k]; console[k] = () => {}; }
require('../lib/home-server').id = 'g';                 // the server these tests play in
require('../bot.js');
for (const k of ['log', 'warn']) console[k] = quiet[k];

const sent = [];
const asPayload = (p) => (typeof p === 'string' ? { content: p } : p);
const everyone = { id: 'g', name: '@everyone' };
/** `open`: everybody in the server can read it. Not open does not mean secret: the whole guild reads #requests. */
const channelNamed = (id, name, open) => ({ id, name, type: 0, guildId: 'g', isThread: () => false, sendTyping: async () => {},
    permissionsFor: () => new PermissionsBitField(open ? ['ViewChannel'] : []),
    send: async (p) => { const m = { to: id, id: String(BigInt(idAt(Date.now())) + BigInt(sent.length)), ...asPayload(p) }; sent.push(m); return m; } });
const channels = Object.fromEntries([[OFFICIALS, 'leadership-roundtable', false], [DEBUG, 'debug-logs', false], [VOTES, 'community-votes', true], [ARCH_AI, 'arch-ai', true], [BETA, 'beta-testing', false], [GENERAL, 'general', true], [GUILD, 'requests', false]].map((c) => [c[0], channelNamed(...c)]));
client.user = { id: 'elder', username: 'elder', bot: true };
client.rest.get = async () => ({});                    // every message is there, and nothing here ever calls Discord
client.channels.fetch = async (id) => { if (!channels[id]) throw new Error('Unknown Channel'); return channels[id]; };

let id = 1;
/** Everything the bot sent because of this message. */
async function say(from, text, { channel = BETA, held = [] } = {}) {
    sent.length = 0;
    const user = { id: from, username: `${from}_name`, bot: false, displayAvatarURL: () => 'https://example.com/a.png' };
    const member = { id: from, displayName: from, user, permissions: { has: () => false }, roles: { cache: new Collection(held.map((name) => [name, { id: name, name }])), add: async () => {} } };
    const guild = { id: 'g', channels: { cache: new Collection() }, members: { fetch: async () => member }, roles: { cache: new Collection(), everyone } };
    const message = {
        id: String(id++), author: user, member, guild, guildId: 'g', channel: channels[channel], content: text, createdTimestamp: Date.now(), webhookId: null, system: false, partial: false, reference: null,
        attachments: new Collection(), embeds: [], reactions: { cache: new Collection() }, mentions: { repliedUser: null, users: new Collection(), members: new Collection() },
        reply: async (p) => { sent.push({ to: 'reply', ...asPayload(p) }); return { id: 'r' }; },
    };
    for (const fn of client.listeners('messageCreate')) await fn(message);
    return sent.slice();
}
const reply = (posts) => { const all = posts.filter((p) => p.to === 'reply'); assert.strictEqual(all.length, 1, JSON.stringify(posts)); return all[0]; };
const PEOPLE = { ana: [], mia: ['Moderator'], ben: ['XYIAN OFFICIAL', 'ProjectXY Official', 'Admin'] };
const WORDS = ['', ' on', ' off', ' preview', ' cancel real', ' what'];

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a start of the bot, with nobody typing anything: nothing is posted, nothing is saved, and no line says that it exists', async () => {
    const lines = [], real = { ...console };
    for (const k of ['log', 'warn', 'error']) console[k] = (...a) => lines.push(a.join(' '));
    try { for (later of [0, 60000, 5 * 24 * 3600e3]) await desk.tick(); } finally { Object.assign(console, real); later = 0; }
    assert.deepStrictEqual([sent, lines.filter((l) => !l.startsWith('🏥')), Object.hasOwn(saved, 'game-night')], [[], [], false]);
});
test('for everybody else it is a word the bot does not know, in every channel and also for an Admin', async () => {
    await say('owner', '!executeorder66 on');
    for (const [who, held] of Object.entries(PEOPLE)) for (const channel of [BETA, ARCH_AI, GENERAL, DEBUG]) for (const words of WORDS) {
        const unknown = await say(who, `!nosuchword${words}`, { channel, held }), secret = await say(who, `!executeorder66${words}`, { channel, held });
        assert.deepStrictEqual(secret, unknown, `${who} in ${channels[channel].name}: ${words}`);
        assert.strictEqual(secret.length, channel === ARCH_AI ? 1 : 0, 'only #arch-ai answers "Unknown command", and #debug-logs gets no line');
    }
    assert.deepStrictEqual(saved['game-night'], { on: true, real: null, preview: null });
    await say('owner', '!executeorder66 off');
});
test('!help names it to the owner only, and only in #debug-logs and #beta-testing', async () => {
    const help = async (who, channel, held = []) => reply(await say(who, '!help', { channel, held })).embeds[0].toJSON();
    const names = (embed) => JSON.stringify(embed).includes('executeorder66');
    for (const [who, held] of Object.entries(PEOPLE)) for (const channel of Object.keys(channels)) if (channel !== VOTES) assert.ok(!names(await help(who, channel, held)), who);
    for (const channel of [GENERAL, ARCH_AI, GUILD, OFFICIALS]) assert.ok(!names(await help('owner', channel)), `${channels[channel].name}: more people than the owner read there`);
    const embed = await help('owner', BETA);
    assert.ok(names(embed) && names(await help('owner', DEBUG)));
    const { permissionsFor } = channels[BETA];
    channels[BETA].permissionsFor = channels[GENERAL].permissionsFor;
    assert.ok(!names(await help('owner', BETA)), 'nor there, should it ever be opened for everybody');
    channels[BETA].permissionsFor = permissionsFor;
    assert.ok(embed.description.length <= 4096, `${embed.description.length} characters`);
    assert.ok(embed.fields.every((f) => f.name.length <= 256 && f.value.length <= 1024));
    assert.ok([embed.title, embed.description, embed.footer.text, ...embed.fields.flatMap((f) => [f.name, f.value])].join('').length <= 6000);
});
test('in !help it is one short line at the end of the owner\'s commands, and all the rest is what everybody sees', async () => {
    const help = async (who, channel) => ({ ...reply(await say(who, '!help', { channel })).embeds[0].toJSON(), timestamp: null });
    const line = text.help(), everybody = await help('ana', BETA);
    assert.ok(typeof line === 'string' && !line.includes('\n') && line.length <= 100 && line.includes('executeorder66') && /secret/.test(line), String(line));
    for (const channel of [GENERAL, ARCH_AI, GUILD, OFFICIALS]) assert.deepStrictEqual(await help('owner', channel), everybody);
    everybody.fields.find((f) => f.name === 'Owner only').value += `\n${line}`;
    for (const channel of [BETA, DEBUG]) assert.deepStrictEqual(await help('owner', channel), everybody);
});
test('the owner: off at first, then one poll in #community-votes, and the link the second time', async () => {
    const early = await say('owner', '!executeorder66');
    assert.match(reply(early).content, /This is off/);
    await say('owner', '!executeorder66 on');
    const posts = await say('owner', '!ExecuteOrder66');
    assert.deepStrictEqual(posts.map((p) => p.to), [VOTES, 'reply']);
    const [poll] = posts;
    assert.strictEqual(poll.poll.answers.length, 4);
    assert.ok(poll.enforceNonce && poll.nonce.length <= 25);
    assert.deepStrictEqual(poll.allowedMentions, { parse: [] });
    assert.ok(reply(posts).content.includes(`https://discord.com/channels/g/${VOTES}/${poll.id}`));
    const again = await say('owner', '!executeorder66');
    assert.deepStrictEqual(again.map((p) => p.to), ['reply']);
    assert.ok(again[0].content.includes(poll.id));
});
test('in #general it does nothing at all, as every command that is not for there', async () => {
    assert.deepStrictEqual(await say('owner', '!executeorder66', { channel: GENERAL }), []);
});
test('the preview goes into the channel where it is typed', async () => {
    const posts = await say('owner', '!executeorder66 preview');
    assert.deepStrictEqual(posts.map((p) => p.to), [BETA, 'reply']);
    assert.strictEqual(posts[0].poll.duration, 1);
    channels[BETA].messages = { delete: async () => {} };
    assert.match(reply(await say('owner', '!executeorder66 cancel preview')).content, /removed/);
});
test('when the poll is over, the line goes to #leadership-roundtable through sendToOfficials', async () => {
    const { real } = saved['game-night'];
    client.rest.get = async (route) => {
        assert.strictEqual(route, `/channels/${VOTES}/messages/${real.messageId}`);
        return { poll: { results: { is_finalized: true, answer_counts: [{ id: 2, count: 4 }] } } };
    };
    sent.length = 0;
    later = real.closesAt + 60000 - Date.now();
    await desk.tick();
    assert.deepStrictEqual(sent.map((p) => p.to), [OFFICIALS]);
    assert.match(sent[0].content, /won with 4 votes/);
    assert.deepStrictEqual(sent[0].allowedMentions, { parse: [] });
    assert.ok(sent[0].enforceNonce && sent[0].nonce.length <= 25, 'sendToOfficials passes them on');
    assert.strictEqual(saved['game-night'].real, null);
});
test('it only ever writes its own file, never the knowledge base', () => {
    assert.deepStrictEqual(Object.keys(saved).filter((name) => /vote|knowledge|game/.test(name)), ['game-night']);
});
test('it is looked after once a minute, and right after the start', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8');
    assert.match(source, /setInterval\(gameNightDesk\.tick, 60 \* 1000\);\n\s*gameNightDesk\.tick\(\);/);
    assert.match(source.slice(source.indexOf("client.once('clientReady'")), /\n    setupGameNight\(\);/);
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.message}`); }
    }
    console.log(`\n${tests.length - failed}/${tests.length} passed`);
    process.exit(failed ? 1 : 0);                       // the health server keeps running otherwise
})();
