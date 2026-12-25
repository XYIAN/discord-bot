'use strict';

// Drives the REAL bot.js for `/notifications` and for a post that pings: commands and presses
// arrive as the JSON that Discord sends, through discord.js itself. Run:
//   node xyian-bot-project/test/ping-roles.bot.test.js
//
// The login is a no-op, state lives in memory, and nothing reaches the network. What the
// feature does is tested in ping-roles.test.js; this checks the wiring, and that roles and
// members are read as discord.js hands them over.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const { Client, Collection, MessagePayload, Options } = require('discord.js');
const stateStore = require('../lib/state-store');
const { KINDS } = require('../lib/ping-roles');

const LAB = '1600000000000000001', SERVER = '1600000000000000009', OFFICIAL_ROLE = '1600000000000000008', APP = '1600000000000000006', COMMAND = '1600000000000000005';
const id = (n) => String(1600000000000001000n + BigInt(n));
const ANA = id(1), BEN = id(3);
const roleId = (kind) => id(100 + KINDS.findIndex((k) => k.id === kind));

require('../lib/home-server').id = SERVER;              // the server these tests play in

stateStore.saveState = () => true;
stateStore.loadState = (name, defaults) => defaults;
global.fetch = async (url) => { throw new Error(`a request in a test: ${url}`); };
for (const name of ['https', 'http']) { const mod = require(name); mod.request = mod.get = () => { throw new Error(`${name} request in a test`); }; }

/** What each feature that posts was given. */
const given = {}, made = {};
for (const [file, create] of [['hero-vote', 'createHeroVote'], ['lane-reminder', 'createLaneReminder'], ['picture-vote-desk', 'createPictureVote'], ['quiz-desk', 'createQuiz'], ['giveaway-desk', 'createGiveaways'], ['game-night-desk', 'createGameNight'], ['ping-roles-desk', 'createPingRoles'], ['app-commands', 'createAppCommands']]) {
    const mod = require(`../lib/${file}`), real = mod[create];
    mod[create] = (deps) => { given[create] = deps; return made[create] = real(deps); };
}
let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const quiet = {}; for (const k of ['log', 'warn']) { quiet[k] = console[k]; console[k] = () => {}; }
require('../bot.js');

// ── A small Discord ─────────────────────────────────────────────────────────

const TARGET = { client: { options: { jsonTransformer: Options.createDefault().jsonTransformer || ((x) => x) } } };
const body = (p) => JSON.parse(JSON.stringify(new MessagePayload(TARGET, typeof p === 'string' ? { content: p } : p).resolveBody().body));
function* nodes(list) { for (const c of list || []) { yield c; yield* nodes(c.components); if (c.accessory) yield c.accessory; } }
const said = (b) => [b.content, ...[...nodes(b.components)].filter((c) => c.type === 10).map((c) => c.content)].filter(Boolean).join('\n');
const buttons = (b) => [...nodes(b.components)].filter((c) => c.type === 2);
const on = (b) => buttons(b).filter((x) => x.label === 'Turn off').map((x) => x.custom_id.split(':')[1]);

let seq = 0;
const snowflake = () => String(((BigInt(Date.now()) - 1420070400000n) << 22n) + BigInt(++seq));
const wire = [], posted = [], inServer = new Map([[ANA, []], [BEN, [OFFICIAL_ROLE]]]);
const channel = { id: LAB, name: 'bot-lab', type: 0, guildId: SERVER, guild: { id: SERVER }, isThread: () => false, isTextBased: () => true, sendTyping: async () => {},
    send: async (p) => { const m = { id: snowflake(), body: body(p) }; posted.push(m); return { id: m.id }; }, messages: { delete: async () => {}, edit: async () => {} } };
client.user = { id: APP };
const role = (rid, name, permissions = '0') => ({ id: rid, name, permissions, managed: false, mentionable: false, position: 1 });
client.guilds._add({ id: SERVER, name: 'server', roles: [role(SERVER, '@everyone', '1024'), role(OFFICIAL_ROLE, 'XYIAN OFFICIAL')], channels: [], members: [], emojis: [], stickers: [] });
const guild = client.guilds.cache.get(SERVER);
const makeRoles = () => { for (const k of KINDS) guild.roles._add(role(roleId(k.id), k.role)); };
client.channels.fetch = async () => channel;
const memberOf = (from) => ({ user: { id: from, username: 'a_member', discriminator: '0', avatar: null }, roles: inServer.get(from), joined_at: '2026-01-01T00:00:00Z', deaf: false, mute: false, flags: 0 });
client.rest.get = async (route) => {
    if (route.endsWith('/roles/member-counts')) return Object.fromEntries(KINDS.map((k) => [roleId(k.id), [...inServer.values()].filter((has) => has.includes(roleId(k.id))).length]));
    if (route.startsWith('/guilds/')) return memberOf(route.split('/')[4]);
    return [];
};
const answer = (method) => async (route, options = {}) => {
    wire.push({ method, route, body: options.body, reason: options.reason });
    const [, what, , , who, , which] = route.split('/');
    if (what === 'guilds' && which) inServer.set(who, method === 'put' ? [...inServer.get(who), which] : inServer.get(who).filter((r) => r !== which));
    return route.startsWith('/webhooks/') ? { id: snowflake(), channel_id: LAB, author: { id: APP, username: 'elder', discriminator: '0', avatar: null }, content: '', embeds: [], components: [], attachments: [], mentions: [], mention_roles: [], type: 0, timestamp: new Date().toISOString(), edited_timestamp: null, flags: 0 } : undefined;
};
for (const method of ['post', 'patch', 'put', 'delete']) client.rest[method] = answer(method);
const rest = async () => { for (let k = 0; k < 40; k++) await new Promise((done) => setImmediate(done)); };

/** What Discord sends for a command or a press. Returns what the bot asked Discord to do. */
async function arrives(from, type, data, server = SERVER) {
    const start = wire.length, token = `token-${++seq}`;
    client.actions.InteractionCreate.handle({
        id: snowflake(), application_id: APP, type, token, version: 1, guild_id: server, channel: { id: LAB, type: 0, guild_id: server, name: 'x' }, locale: 'en-US', guild_locale: 'en-US', app_permissions: '0', entitlements: [], authorizing_integration_owners: {}, context: 0,
        member: { ...memberOf(from), permissions: '0' }, data,
        ...(type === 3 ? { message: { id: snowflake(), channel_id: LAB, author: { id: APP, username: 'elder', discriminator: '0', avatar: null }, content: '', embeds: [], components: [], attachments: [], mentions: [], mention_roles: [], type: 0, timestamp: '2026-01-01T00:00:00Z', edited_timestamp: null, flags: 32768 } } : {}),
    });
    await rest();
    const calls = wire.slice(start), shown = calls.filter((x) => x.route.includes(token)).map((x) => (x.route.endsWith('/callback') ? x.body.data : x.body)).filter((b) => b && b.components);
    return { calls, first: calls[0] && calls[0].body, shown: shown.at(-1) };
}
const command = (from, server) => arrives(from, 2, { id: COMMAND, name: 'notifications', type: 1 }, server);
const press = (from, customId, server) => arrives(from, 3, { component_type: 2, custom_id: customId }, server);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('at the start the bot looks at the roles, and says so when one of them has rights', async () => {
    const strong = guild.roles._add(role(roleId('quiz'), 'Quiz Pings', '8')), { log, error } = console, lines = [];
    console.log = () => {}; console.error = (line) => lines.push(String(line));
    try { client.emit('clientReady', client); for (let k = 0; k < 20; k++) await rest(); } finally { Object.assign(console, { log, error }); guild.roles.cache.delete(strong.id); }
    assert.deepStrictEqual(lines.filter((l) => l.includes('Pings:')).map((l) => /^❌ Pings: Quiz Pings can do something/.test(l)), [true], lines.join('\n'));
});
test('Discord is told about /notifications, and every feature that pings got the pings', async () => {
    assert.ok(given.createAppCommands.commands.some((c) => c.data.name === 'notifications'));
    for (const name of ['createHeroVote', 'createLaneReminder', 'createPictureVote', 'createQuiz', 'createGiveaways', 'createGameNight']) assert.strictEqual(given[name].pings, made.createPingRoles, name);
});
test('before the roles exist: a friendly line, only for whoever asked, and no post changes', async () => {
    const { calls, first, shown } = await command(ANA);
    assert.deepStrictEqual([calls.length, first.type, first.data.flags], [1, 4, 32768 | 64]);
    assert.match(said(shown), /nothing to switch on yet/);
    assert.strictEqual(await made.createPingRoles.bell('giveaway'), null);
});
test('/notifications, a press on, a press off: the role is given and taken, and the message shows it', async () => {
    makeRoles();
    const { shown } = await command(ANA);
    assert.deepStrictEqual([buttons(shown).length, on(shown)], [KINDS.length, []]);
    const got = await press(ANA, 'pr:quiz:on');
    assert.deepStrictEqual([got.first.type, on(got.shown), inServer.get(ANA)], [6, ['quiz'], [roleId('quiz')]]);
    const put = got.calls.find((x) => x.method === 'put');
    assert.deepStrictEqual([put.route, Boolean(put.reason)], [`/guilds/${SERVER}/members/${ANA}/roles/${roleId('quiz')}`, true]);
    assert.deepStrictEqual(on((await command(ANA)).shown), ['quiz'], 'also when asked again');
    assert.deepStrictEqual([on((await press(ANA, 'pr:quiz:off')).shown), inServer.get(ANA), inServer.get(BEN)], [[], [], [OFFICIAL_ROLE]]);
});
test('from another server nothing works', async () => {
    for (const { calls } of [await command(ANA, '1600000000000000099'), await press(ANA, 'pr:quiz:on', '1600000000000000099')]) assert.deepStrictEqual(calls, []);
    assert.deepStrictEqual(inServer.get(ANA), []);
});
test('a giveaway from the command to the post: it pings who picked that, and its button opens the switches', async () => {
    await made.createAppCommands.register({ commands: { fetch: async () => new Map([['a', { id: COMMAND, name: 'notifications', type: 1 }]]), set: async () => new Map([['a', { id: COMMAND, name: 'notifications', type: 1 }]]) } });
    const start = async () => {
        const user = { id: BEN, username: 'typed_name', bot: false }, held = ['XYIAN OFFICIAL'];
        const member = { id: BEN, displayName: 'x', user, permissions: { has: () => false }, roles: { cache: new Collection(held.map((name) => [name, { id: name, name }])) } };
        const before = posted.length;
        await made.createGiveaways.command({ author: user, member, guildId: SERVER, channel, channelId: LAB, reply: async (p) => { posted.push({ id: snowflake(), body: body(p) }); return { id: posted.at(-1).id }; } }, 'Gems | 1 | 1 day');
        await rest();
        const { custom_id } = buttons(posted.slice(before).at(-1).body).find((b) => /:start$/.test(b.custom_id));
        await press(BEN, custom_id);
        return posted.filter((m) => /^## 🎁/.test(said(m.body))).at(-1).body;
    };
    const hint = await start();
    assert.ok(!said(hint).includes('🔔'), said(hint));
    assert.deepStrictEqual(buttons(hint).map((b) => b.custom_id.split(':').at(-1)), ['enter', 'open']);
    assert.deepStrictEqual(hint.allowed_mentions, { parse: [] });
    await press(ANA, 'pr:giveaway:on');
    const pings = await start();
    assert.ok(said(pings).endsWith(`-# 🔔 <@&${roleId('giveaway')}>`), said(pings));
    const { custom_id } = buttons(pings).at(-1), before = structuredClone(inServer.get(ANA));
    const { calls, first, shown } = await press(ANA, custom_id);
    assert.deepStrictEqual([calls.length, first.type, first.data.flags, on(shown), inServer.get(ANA)], [1, 4, 32768 | 64, ['giveaway'], before], 'a message only for them, and nothing else happens');
    assert.deepStrictEqual(pings.allowed_mentions, { parse: [], roles: [roleId('giveaway')] });
    assert.strictEqual((await made.createPingRoles.bell('giveaway')).pollLine, `-# 🔔 <@&${roleId('giveaway')}> · Get these pings: type \`/notifications\` in <#1419944149410648115>`, 'a poll says where: #general');
});

(async () => {
    let passed = 0;
    console.log = quiet.log;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.message}\n${String(e.stack).split('\n').slice(1, 4).join('\n')}`); process.exitCode = 1; }
    }
    console.log(`\n${passed}/${tests.length} passed`);
    process.exit(process.exitCode || 0);                // the health server and the timers keep running otherwise
})();
