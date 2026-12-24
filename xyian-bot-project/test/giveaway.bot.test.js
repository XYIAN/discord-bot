'use strict';

// Drives the REAL bot.js for `!giveaway`: typed messages go to its message handler, and
// clicks arrive as the JSON that Discord sends, through discord.js itself. So do the
// members the draw asks for. Run:
//   node xyian-bot-project/test/giveaway.bot.test.js
//
// The login is a no-op, state lives in memory, and nothing reaches the network. What the
// feature does is tested in giveaway.test.js; this checks who may do what, that roles are
// read as discord.js hands them over, and the wiring.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Client, Collection, MessagePayload, Options } = require('discord.js');
const stateStore = require('../lib/state-store');

const DEBUG = '1424329611969433703', LAB = '1600000000000000001', GENERAL = '1600000000000000002';
const SERVER = '1600000000000000009', OFFICIAL_ROLE = '1600000000000000008', XY_ROLE = '1600000000000000007', PXY_ROLE = '1600000000000000005', APP = '1600000000000000006';
const id = (n) => String(1600000000000001000n + BigInt(n));
const ANA = id(1), EVE = id(2), BEN = id(3), MIA = id(4), LEO = id(5);

require('../lib/home-server').id = SERVER;              // the server these tests play in

const saved = {};
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };
stateStore.loadState = (name, defaults) => defaults;
global.fetch = async (url) => { throw new Error(`a request in a test: ${url}`); };
for (const name of ['https', 'http']) { const mod = require(name); mod.request = mod.get = () => { throw new Error(`${name} request in a test`); }; }

const wiring = {};
{ const mod = require('../lib/giveaway-desk'), real = mod.createGiveaways; mod.createGiveaways = (deps) => { wiring.deps = deps; return wiring.made = real(deps); }; }
let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const quiet = {}; for (const k of ['log', 'warn']) { quiet[k] = console[k]; console[k] = () => {}; }
require('../bot.js');

// ── A small Discord ─────────────────────────────────────────────────────────

const TARGET = { client: { options: { jsonTransformer: Options.createDefault().jsonTransformer || ((x) => x) } } };
const asPayload = (p) => (typeof p === 'string' ? { content: p } : p);
const body = (p) => JSON.parse(JSON.stringify(new MessagePayload(TARGET, asPayload(p)).resolveBody().body));
function* nodes(list) { for (const c of list || []) { yield c; yield* nodes(c.components); } }
const said = (b) => [b.content, ...(b.embeds || []).flatMap((e) => [e.title, e.description]), ...[...nodes(b.components)].filter((c) => c.type === 10).map((c) => c.content)].filter(Boolean).join('\n');
const buttons = (b) => [...nodes(b.components)].filter((c) => c.type === 2);

let seq = 0;
const snowflake = () => String(((BigInt(Date.now()) - 1420070400000n) << 22n) + BigInt(++seq));
const posted = [], wire = [], channels = {}, inServer = new Map();             // inServer: the roles of everybody who is in the server
const gone = (code) => Object.assign(new Error('Unknown'), { code, status: 404 });
const channelNamed = (cid, name) => channels[cid] = {
    id: cid, name, type: 0, guildId: SERVER, guild: { id: SERVER }, isThread: () => false, isTextBased: () => true, sendTyping: async () => {},
    send: async (p) => { const m = { id: snowflake(), to: cid, body: body(p) }; posted.push(m); return { id: m.id, channelId: cid, guildId: SERVER }; },
    messages: {
        edit: async (mid, p) => { const m = posted.find((x) => x.to === cid && x.id === String(mid)); if (!m) throw gone(10008); Object.assign(m.body, body(p)); return { id: m.id }; },
        delete: async (mid) => { const k = posted.findIndex((x) => x.to === cid && x.id === String(mid)); if (k < 0) throw gone(10008); posted.splice(k, 1); },
    },
};
for (const [cid, name] of [[DEBUG, 'debug-logs'], [LAB, 'bot-lab'], [GENERAL, 'general']]) channelNamed(cid, name);
client.user = { id: APP };
const role = (rid, name) => ({ id: rid, name, permissions: '0' });
client.guilds._add({ id: SERVER, name: 'server', roles: [role(SERVER, '@everyone'), role(OFFICIAL_ROLE, 'XYIAN OFFICIAL'), role(XY_ROLE, 'XYIAN Guild Verified'), role(PXY_ROLE, 'ProjectXY Guild Verified')], channels: [], members: [], emojis: [], stickers: [] });
client.channels.fetch = async (cid) => channels[cid] || channelNamed(cid, `channel-${cid}`);
const memberOf = (from, roles) => ({ user: { id: from, username: 'a_member', discriminator: '0', avatar: null }, roles, joined_at: '2026-01-01T00:00:00Z', deaf: false, mute: false, flags: 0 });
client.rest.get = async (route) => {
    const [, what, , , who] = route.split('/');
    if (what === 'guilds') { wire.push({ method: 'get', route }); if (!inServer.has(who)) throw gone(10007); return memberOf(who, inServer.get(who)); }
    return [];
};
const answer = (method) => async (route, options = {}) => { wire.push({ method, route, body: options.body }); return route.startsWith('/webhooks/') ? { id: snowflake(), channel_id: LAB, author: { id: APP, username: 'elder', discriminator: '0', avatar: null }, content: '', embeds: [], components: [], attachments: [], mentions: [], mention_roles: [], type: 0, timestamp: new Date().toISOString(), edited_timestamp: null, flags: 0 } : undefined; };
client.rest.post = answer('post'); client.rest.patch = answer('patch');

const rest = async () => { for (let k = 0; k < 40; k++) await new Promise((done) => setImmediate(done)); };
/** A message typed by somebody. Runs every messageCreate listener of the real bot. Returns the answers to it. */
async function say(from, text, { held = [], channel = LAB, server = SERVER } = {}) {
    const user = { id: from, username: 'typed_name', bot: false, displayAvatarURL: () => 'https://example.com/a.png' }, answers = [];
    const member = { id: from, displayName: from, user, permissions: { has: () => false }, roles: { cache: new Collection(held.map((name) => [name, { id: name, name }])), add: async () => {} } };
    const message = {
        id: snowflake(), author: user, member, guild: { id: server, channels: { cache: new Collection() }, members: { fetch: async () => member }, roles: { cache: new Collection() } }, guildId: server, channel: channels[channel], channelId: channel, content: text,
        createdTimestamp: Date.now(), webhookId: null, system: false, partial: false, reference: null, attachments: new Collection(), embeds: [], reactions: { cache: new Collection() },
        mentions: { repliedUser: null, users: new Collection(), members: new Collection(), roles: new Collection() }, fetchReference: async () => { throw gone(10008); },
        reply: async (p) => { const m = { id: snowflake(), to: channel, body: body(p) }; answers.push(m); posted.push(m); return { id: m.id }; },
    };
    for (const fn of client.listeners('messageCreate')) await fn(message);
    await rest();
    return answers;
}
/** What Discord sends for a click. Returns what the bot asked Discord to do in answer to it, and what that person reads. */
async function click(from, roles, customId, { server = SERVER } = {}) {
    const start = wire.length, token = `token-${++seq}`, on = posted.find((x) => buttons(x.body).some((b) => b.custom_id === customId)) || { id: snowflake(), to: LAB };
    client.actions.InteractionCreate.handle({
        id: snowflake(), application_id: APP, type: 3, token, version: 1, guild_id: server, channel: { id: on.to, type: 0, guild_id: server, name: 'x' }, locale: 'en-US', guild_locale: 'en-US', app_permissions: '0', entitlements: [], authorizing_integration_owners: {}, context: 0,
        member: { ...memberOf(from, roles), permissions: '0' }, data: { component_type: 2, custom_id: customId },
        message: { id: on.id, channel_id: on.to, author: { id: APP, username: 'elder', discriminator: '0', avatar: null }, content: '', embeds: [], components: [], attachments: [], mentions: [], mention_roles: [], type: 0, timestamp: '2026-01-01T00:00:00Z', edited_timestamp: null, flags: 32768 },
    });
    await rest();
    const mine = wire.slice(start).filter((x) => x.route.includes(token)), data = mine.map((x) => (x.route.endsWith('/callback') ? x.body.data : x.body)).filter((b) => b && b.content);
    return { mine, data: data.at(-1), heard: data.map((b) => b.content).join('\n') };
}
const state = () => saved.giveaway;
const ADMIN = { held: ['XYIAN OFFICIAL'] };
const post = () => posted.find((m) => /^## 🎁/.test(said(m.body)));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a start of the bot without `!giveaway`: no file, no post, and nobody is asked for anything', async () => {
    await wiring.made.tick(); await rest();
    assert.deepStrictEqual([saved.giveaway, posted, wire], [undefined, [], []]);
});

test('only officials can type it: a member, a moderator and a verified guild member are refused, that is logged, and nothing is posted', async () => {
    for (const held of [[], ['Moderator'], ['XYIAN Guild Verified']]) for (const typed of ['!giveaway Gems | 1 | 1 day', '!giveaway', '!giveaway test', '!giveaway end 1 real', '!GIVEAWAYS list']) {
        const before = posted.length, [reply, ...more] = await say(ANA, typed, { held });
        assert.match(said(reply.body), /needs \*\*XYIAN OFFICIAL\*\*/, typed);
        assert.deepStrictEqual([more.length, posted.length - before, posted.at(-1) && posted.some((m) => m.to === DEBUG && /Denied.*!giveaway/.test(said(m.body)))], [0, 2, true]);
    }
    assert.strictEqual(state(), undefined);
});
test('from the command to the winner, with the roles as discord.js reads them', async () => {
    const [preview] = await say(BEN, '!giveaway Chaos relic | 1 | 3 days | pxy', ADMIN);
    assert.match(said(preview.body), /preview[^]*Chaos relic[^]*ProjectXY/);
    assert.strictEqual(state().all.length, 0);
    const start = `gw:${state().drafts[0].id}:start`;
    for (const [who, roles] of [[ANA, []], [MIA, [OFFICIAL_ROLE]]]) assert.match((await click(who, roles, start)).heard, /Only <@\d+> can use these buttons/);
    assert.match((await click(BEN, [], start)).heard, /Only officials/, 'the role was taken away since');
    const started = await click(BEN, [OFFICIAL_ROLE], start);
    assert.deepStrictEqual([started.mine[0].body.type, started.data.flags & 64], [6, 64], 'answered at once, and the rest only they see');
    assert.match(started.heard, /Giveaway \*\*#1\*\*/);
    assert.ok(post() && !posted.includes(preview));

    const enter = `gw:${state().all[0].id}:enter`;
    const no = await click(EVE, [XY_ROLE], enter);
    assert.match(no.heard, /only for members of the ProjectXY guild[^]*\*\*ProjectXY Guild Verified\*\*/);
    assert.deepStrictEqual([no.mine[0].body.type, no.data.flags & 64, no.data.allowed_mentions.parse], [4, 64, []]);
    assert.match((await click(BEN, [OFFICIAL_ROLE, PXY_ROLE], enter)).heard, /You started this giveaway/);
    for (const who of [ANA, MIA, LEO]) { assert.match((await click(who, [PXY_ROLE], enter)).heard, /You are in/); inServer.set(who, [PXY_ROLE]); }
    const again = await click(LEO, [PXY_ROLE], enter);
    assert.strictEqual(buttons(again.data)[0].label, 'Take my entry back');
    const out = await click(LEO, [PXY_ROLE], buttons(again.data)[0].custom_id);
    assert.deepStrictEqual([out.mine[0].body.type, out.data.components], [7, []], 'the question becomes the answer');
    assert.match(out.heard, /You have your entry back/);

    inServer.set(MIA, [XY_ROLE]);                                              // has another role by now
    assert.match(said((await say(BEN, '!giveaway end 1', ADMIN))[0].body), /cannot be undone/);
    assert.match(said((await say(BEN, '!giveaway end 1 real', ADMIN))[0].body), /the result is out/);
    const [result] = posted.filter((m) => m.to === LAB && /Congratulations/.test(said(m.body)));
    assert.deepStrictEqual([result.body.content, result.body.allowed_mentions], [`🎉 Congratulations, <@${ANA}>!`, { parse: [], users: [ANA] }]);
    assert.match(said(post().body), /This giveaway is over\. 2 people entered/);
    assert.ok(wire.filter((x) => x.method === 'get').every((x) => [ANA, MIA].some((who) => x.route === `/guilds/${SERVER}/members/${who}`)), 'only who entered was asked for');
});
test('a real one can be in #general, a test cannot, and the other commands of the bot are still quiet there', async () => {
    assert.match(said((await say(BEN, '!giveaway Gems | 1 | 1 day', { ...ADMIN, channel: GENERAL }))[0].body), /preview/);
    assert.match(said((await say(BEN, '!giveaway test', { ...ADMIN, channel: GENERAL }))[0].body), /another channel/);
    assert.deepStrictEqual(await say(BEN, '!reset', { ...ADMIN, channel: GENERAL }), []);
});
test('from another server nothing works, not even for somebody with the role of that name there', async () => {
    const server = '1600000000000000099', before = JSON.stringify(saved), count = posted.length;
    assert.deepStrictEqual(await say(BEN, '!giveaway Gems | 1 | 1 day', { ...ADMIN, server }), []);
    const start = `gw:${state().drafts[0].id}:start`;
    for (const customId of [start, 'gw:x:enter']) assert.deepStrictEqual((await click(BEN, [OFFICIAL_ROLE], customId, { server })).mine, [], customId);
    assert.deepStrictEqual([JSON.stringify(saved), posted.length], [before, count]);
    assert.match((await click(ANA, [], 'gw:x:enter')).heard, /is over/, 'the same press from our own server is answered');
});
test('`!forget` takes her out of an open one and out of a finished one, and what comes next goes on without her', async () => {
    const [running, finished] = [{ ...state().all[0], id: 'open1', n: 50, rounds: [], shown: undefined, closesAt: Date.now() + 3600e3, by: ANA, entries: [ANA, EVE] }, state().all[0]];
    assert.ok(finished.rounds[0].winners.includes(ANA));
    assert.strictEqual(wiring.made.replace({ ...wiring.made.state(), all: [finished, running] }), true);
    await wiring.made.removeMember(ANA);
    assert.ok(!JSON.stringify(state()).includes(ANA));
    assert.deepStrictEqual([state().all.map((g) => g.entries), state().all[0].rounds[0].messageId], [[finished.entries.filter((x) => x !== ANA), [EVE]], finished.rounds[0].messageId]);
    assert.match((await click(ANA, [], 'gw:open1:enter')).heard, /You started this giveaway, so you cannot win it/);
    assert.strictEqual(wiring.made.replace({ ...state(), all: [finished] }), true);
});
test('the wiring: its presses are answered once, it has a state file of its own, and it is looked after once a minute', async () => {
    assert.strictEqual(client.listenerCount('interactionCreate'), 1);
    for (const customId of ['gw:x:enter', 'pv:x:0', 'pc:x:send', `gv:x:${Object.keys(require('../lib/open-requests').ACTIONS)[0]}:y`]) assert.strictEqual((await click(ANA, [], customId)).mine.filter((x) => x.route.endsWith('/callback')).length, 1, `${customId}: one answer, not one from each listener`);
    assert.deepStrictEqual(Object.keys(saved).filter((name) => /vote|picture|giveaway|knowledge|record/.test(name)), ['giveaway']);
    assert.strictEqual(wiring.deps.isGeneral(channels[GENERAL]), true);
    await wiring.made.tick();
    // The login is a no-op here, so nothing ever is "ready", and this can only be read.
    const source = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8');
    assert.match(source, /setInterval\(giveaways\.tick, 60 \* 1000\);\n\s*giveaways\.tick\(\);/);
    assert.match(source, /setupPictureVote\(\);\n[^]{0,200}setupGiveaways\(\);/, 'and that is started with the others');
    assert.match(fs.readFileSync(path.join(__dirname, '..', '..', '.gitignore'), 'utf8'), /^xyian-bot-project\/data\/giveaway\.json$/m);
});
test('!help names it, and fits into what Discord takes', async () => {
    const [reply] = await say(BEN, '!help', ADMIN);
    const [e] = reply.body.embeds;
    assert.strictEqual(e.description.split('**XYIAN OFFICIAL / ProjectXY Official / Admin:**')[1].split('\n').filter((l) => /giveaway/i.test(l)).join(), '`!giveaway` — Run a giveaway (type just this to see how)', 'one line for those who may use it, because six new features have to fit in here');
    assert.ok(!/giveaway/i.test(JSON.stringify(e.fields)));
    const how = said((await say(BEN, '!giveaway', ADMIN))[0].body);
    for (const part of ['!giveaway 500 gems | 2 | 3 days | pxy', '!giveaway test', '!giveaway list']) assert.ok(how.includes(part), part);
    assert.match(said((await say(BEN, '!giveaway list', ADMIN))[0].body), /`!giveaway end [^]*`!giveaway cancel [^]*`!giveaway reroll /);
    assert.ok(e.description.length <= 4096, `${e.description.length} characters`);
    assert.ok(e.fields.every((f) => f.name.length <= 256 && f.value.length <= 1024));
    const whole = e.title.length + e.description.length + e.footer.text.length + e.fields.reduce((n, f) => n + f.name.length + f.value.length, 0);
    assert.ok(whole <= 6000, `${whole} characters together`);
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
