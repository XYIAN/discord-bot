'use strict';

// Drives the REAL bot.js for the menu: the / commands, buttons and menus arrive as the JSON that Discord sends, through
// discord.js itself, and what it would send back is read as JSON. Also `!help`, and what a start does with the standing
// posts and with the notes in #changelog. Run:
//   node xyian-bot-project/test/menu.bot.test.js
//
// The login is a no-op, state lives in memory, and nothing reaches the network. Lost answers and errors are in menu.test.js.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = '1600000000000001009';
process.env.PORT = '0';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { Client, Collection, Message, MessagePayload, Options, PermissionsBitField } = require('discord.js');
const stateStore = require('../lib/state-store');
const M = require('../lib/menu');
const secret = require('../lib/game-night').text.help();
const apart = require('../lib/draw-apart');

/** The card behind `/rank`. Without this the answer is in words, as when it cannot be drawn. */
let drawing = null;
/** What Discord says to a message with a file. */
let refuses = null;
apart.drawApart = async () => { if (!drawing) throw new Error('nothing is drawn in this test'); return drawing; };
const mayPost = (files) => { if (refuses && files?.length) throw Object.assign(new Error('refused'), refuses); };

const SERVER = '1600000000000000009', APP = '1600000000000000006';
const DEBUG = '1424329611969433703', CHANGELOG = '1424784471395274803', LOUNGE = '1600000000000000001', GENERAL = '1600000000000000002', ADS = '1600000000000000003', ADS_THREAD = '1600000000000000004';
const idIn = (name) => fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8').match(new RegExp(`\\b${name}: '(\\d+)'`))[1];
const TRAP = idIn('trap'), CROSS = idIn('crossServer'), QUIET = idIn('dabCorner');         // `quietThanks` in lib/achievement-tracks.js
const id = (n) => String(1600000000000001000n + BigInt(n));
const ANA = id(1), BEN = id(2), MIA = id(3), ROBOT = id(4), GONE = id(5), FORGOTTEN = id(6), OWNER = id(9);

require('../lib/home-server').id = SERVER;              // the server these tests play in

const saved = {};
const files = { forgotten: { [FORGOTTEN]: { at: '2026-12-20T00:00:00.000Z', marks: [] } } };
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };
stateStore.loadState = (name, defaults) => files[name] ?? defaults;
global.fetch = async (url) => { throw new Error(`a request in a test: ${url}`); };
for (const name of ['https', 'http']) { const mod = require(name); mod.request = mod.get = () => { throw new Error(`${name} request in a test`); }; }
global.setInterval = () => ({ unref() {} });             // a start arms timers; none is waited for

let menu;
{ const mod = require('../lib/menu-desk'), real = mod.createMenu; mod.createMenu = (deps) => (menu = { deps, made: real(deps) }).made; }
let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const quiet = {}, logged = []; for (const k of ['log', 'warn', 'error']) { quiet[k] = console[k]; console[k] = (...a) => { logged.push(a.join(' ')); }; }
require('../lib/my-year').END = 0;            // My 2026 is over here: its count would write to #debug-logs in between
require('../bot.js');
const VERSION = require('../lib/changelog').parseChangelog(fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8')).version;

// ── A small Discord ─────────────────────────────────────────────────────────

const TARGET = { client: { options: { jsonTransformer: Options.createDefault().jsonTransformer } } };
const asPayload = (p) => (typeof p === 'string' ? { content: p } : p);
const body = (p) => JSON.parse(JSON.stringify(new MessagePayload(TARGET, asPayload(p)).resolveBody().body));
const nodes = (list) => [...M.nodes(list)];
const said = (b) => [b.content, ...(b.embeds || []).flatMap((e) => [e.title, e.description, ...(e.fields || []).flatMap((f) => [f.name, f.value])]), ...nodes(b.components).filter((c) => c.type === 10).map((c) => c.content)].filter(Boolean).join('\n');
const idsOf = (b) => nodes(b.components).map((c) => c.custom_id).filter(Boolean);
const whispered = (b) => Boolean(b.flags & 64);

let seq = 0;
const snowflake = () => String(((BigInt(Date.now()) - 1420070400000n) << 22n) + BigInt(++seq));
const posted = [], wire = [], channels = {};
const gone = (code) => Object.assign(new Error('Unknown'), { code, status: 404 });
const elder = { id: APP, username: 'elder', discriminator: '0', avatar: null, bot: true };
const channelNamed = (cid, name, more = {}) => {
    channels[cid] = {
        id: cid, name, type: 0, guildId: SERVER, guild: { id: SERVER, members: { fetch: async () => { throw gone(10007); } } }, isThread: () => false, isTextBased: () => true, permissionsFor: () => null, sendTyping: async () => {},
        send: async (p) => { mayPost(p.files); const m = { id: snowflake(), to: cid, author: elder, body: body(p) }; posted.push(m); return { id: m.id, channelId: cid, guildId: SERVER, react: async () => {} }; },
        messages: {
            cache: new Collection(), _add: (data) => new Message(client, data),
            fetch: async ({ limit } = {}) => new Collection(posted.filter((m) => m.to === cid).reverse().slice(0, limit).map((m) => [m.id, { id: m.id, author: m.author, embeds: m.body.embeds || [] }])),
            edit: async (mid, p) => { const m = posted.find((x) => x.to === cid && x.id === String(mid)); if (!m) throw gone(10008); Object.assign(m.body, body(p)); return { id: m.id }; },
            delete: async (mid) => { const k = posted.findIndex((x) => x.to === cid && x.id === String(mid)); if (k < 0) throw gone(10008); posted.splice(k, 1); },
        }, ...more,
    };
    client.channels.cache.set(cid, channels[cid]);
    return channels[cid];
};
for (const [cid, name] of [[DEBUG, 'debug-logs'], [CHANGELOG, 'changelog'], [LOUNGE, 'lounge'], [GENERAL, 'general'], [ADS, 'guild-recruiting'], [TRAP, 'do-not-post-here'], [CROSS, 'cross-server'], [QUIET, 'quiet']]) channelNamed(cid, name);
channelNamed(ADS_THREAD, 'a thread', { isThread: () => true, parentId: ADS, parent: channels[ADS] });
client.user = elder;
client.application = { id: APP };
const role = (rid, name) => ({ id: rid, name, permissions: '0' });
client.guilds._add({ id: SERVER, name: 'server', roles: [role(SERVER, '@everyone')], channels: [], members: [], emojis: [], stickers: [] });
client.channels.fetch = async (cid) => channels[cid] || channelNamed(cid, `channel-${cid}`);
client.users.fetch = async (uid) => ({ id: uid, username: `u${uid.slice(-1)}`, bot: uid === ROBOT, displayAvatarURL: () => 'https://example.com/a.png' });
client.rest.get = async (route) => {
    const [, , cid, , mid] = route.split('/');
    if (!route.startsWith('/channels/')) return [];
    const asSent = (m) => ({ id: m.id, author: m.author, components: m.body.components });
    if (!mid) return posted.filter((x) => x.to === cid).reverse().map(asSent);
    const m = posted.find((x) => x.id === mid && x.to === cid);
    if (!m) throw gone(10008);
    return asSent(m);
};
const reply = (token) => ({ id: snowflake(), channel_id: LOUNGE, author: elder, content: '', embeds: [], components: [], attachments: [], mentions: [], mention_roles: [], type: 0, timestamp: new Date().toISOString(), edited_timestamp: null, flags: 0, token });
const answer = (method) => async (route, options = {}) => { mayPost(options.files); wire.push({ method, route, body: options.body, files: options.files }); return route.startsWith('/webhooks/') ? reply() : undefined; };
client.rest.post = answer('post'); client.rest.patch = answer('patch');
/** Discord gives every / command an id. The bot sends them at a start. */
const COMMAND_ID = { badges: id(501), rank: id(502), leaderboard: id(503) };
client.rest.put = async (route, { body: list }) => (route.endsWith('/commands') ? JSON.parse(JSON.stringify(list)).map((c) => ({ ...c, id: COMMAND_ID[c.name] || id(599), application_id: APP, guild_id: SERVER, version: '1', default_member_permissions: null })) : undefined);

const rest = async () => { for (let k = 0; k < 40; k++) await new Promise((done) => setImmediate(done)); };
const WRITE = new PermissionsBitField(['ViewChannel', 'SendMessages', 'EmbedLinks', 'SendMessagesInThreads']).bitfield.toString();
const wireUser = (uid) => ({ id: uid, username: 'a_member', discriminator: '0', avatar: null, bot: uid === ROBOT });
/** What Discord sends when somebody presses, picks, or uses a command. Returns the last answer, as Discord gets it. */
async function sends(from, more, { channel = LOUNGE, server = SERVER, theirs = WRITE, ours = WRITE } = {}) {
    const start = wire.length, token = `token-${++seq}`;
    client.actions.InteractionCreate.handle({
        id: snowflake(), application_id: APP, token, version: 1, guild_id: server, channel: { id: channel, type: 0, guild_id: server, name: 'x' }, channel_id: channel, locale: 'en-US', guild_locale: 'en-US', app_permissions: ours, entitlements: [], authorizing_integration_owners: {}, context: 0,
        member: { user: wireUser(from), roles: [], joined_at: '2026-01-01T00:00:00Z', deaf: false, mute: false, flags: 0, permissions: theirs }, ...more,
    });
    await rest();
    const mine = wire.slice(start).filter((x) => x.route.includes(token));
    const answers = mine.map((x) => (x.route.endsWith('/callback') ? { ...x.body.data, kind: x.body.type } : { ...x.body, kind: x.method })).filter((b) => b.content || b.embeds || b.components);
    return { mine, answers, last: answers.at(-1), private: mine.length > 0 && (mine[0].body.type === 6 || mine[0].body.type === 7 || whispered(mine[0].body.data || {})) };
}
/** On which message a button is. `ephemeral`: on an answer only one person sees. */
const messageWith = (components, { ephemeral = true, on = LOUNGE, mid = snowflake() } = {}) => ({ ...reply(), id: mid, channel_id: on, components, flags: ephemeral ? 64 : 32768 });
const press = (from, customId, { message = messageWith([]), values, ...where } = {}) => sends(from, { type: 3, data: { component_type: values ? 3 : 2, custom_id: customId, ...(values ? { values } : {}) }, message }, where);
const slash = (from, name, options = {}, where) => sends(from, {
    type: 2, data: {
        id: '1', name, type: 1, guild_id: SERVER, options: Object.entries(options).map(([key, value]) => ({ name: key, type: key === 'member' ? 6 : 3, value })),
        resolved: options.member ? { users: { [options.member]: wireUser(options.member) } } : undefined,       // no `members`: they left
    },
}, where);
/** A message typed by somebody. Runs every messageCreate listener of the real bot. Returns the answers to it. */
async function say(from, text, { held = [], channel = LOUNGE } = {}) {
    const user = await client.users.fetch(from), answers = [];
    const member = { id: from, displayName: from, user, permissions: { has: () => false }, roles: { cache: new Collection(held.map((name) => [name, { id: name, name }])), add: async () => {} } };
    const message = {
        id: snowflake(), author: user, member, guild: { id: SERVER, channels: { cache: new Collection() }, members: { fetch: async () => member }, roles: { cache: new Collection() } }, guildId: SERVER, channel: channels[channel], channelId: channel, content: text,
        createdTimestamp: Date.now(), webhookId: null, system: false, partial: false, reference: null, attachments: new Collection(), embeds: [], reactions: { cache: new Collection() },
        mentions: { repliedUser: null, users: new Collection(), members: new Collection(), roles: new Collection() }, fetchReference: async () => { throw gone(10008); },
        reply: async (p) => { const b = body(p); answers.push(b); return { id: snowflake(), react: async () => {} }; },
    };
    for (const fn of client.listeners('messageCreate')) await fn(message);
    await rest();
    return answers;
}
const inChannel = (cid) => posted.filter((m) => m.to === cid);
const OFFICIAL = { held: ['XYIAN OFFICIAL'] };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('every / command of the menu answers through the real bot, and only the one who asked sees it', async () => {
    const words = { menu: /What do you want to do/, rank: /community points/, badges: /Community/, leaderboard: /./, events: /Events in the game/, vote: /no picture vote yet/, records: /Server records/ };
    assert.deepStrictEqual(menu.made.commands.map((c) => c.data.name), Object.keys(words));
    for (const [name, says] of Object.entries(words)) { const a = await slash(ANA, name); assert.match(said(a.last), says, name); assert.ok(a.private, name); }
    assert.deepStrictEqual(posted, [], 'nothing in the channel');
});
test('the buttons of the panel give the same answers as the commands', async () => {
    const pairs = { 'mn:rank': 'rank', 'mn:badges': 'badges', 'mn:board': 'leaderboard', 'mn:events': 'events', 'mn:vote': 'vote', 'mn:records': 'records', 'mn:menu': 'menu', 'mn:notify': 'notifications' };
    assert.deepStrictEqual(idsOf((await slash(ANA, 'menu')).last).filter((x) => !(x in pairs)), []);
    for (const [customId, name] of Object.entries(pairs)) {
        const tidy = (a) => JSON.stringify({ ...a.last, kind: 0 }).replace(/"timestamp":"[^"]*"/g, '');
        const button = await press(ANA, customId);
        assert.strictEqual(tidy(button), tidy(await slash(ANA, name)), customId);
        assert.ok(button.private);
    }
});
test('/rank and /badges of a bot, of somebody who left, and of somebody who asked to be forgotten', async () => {
    for (const member of [ROBOT, GONE, FORGOTTEN]) for (const name of ['rank', 'badges']) {
        const a = await slash(ANA, name, { member });
        assert.ok(said(a.last).length > 20 && !/did not work/.test(said(a.last)), `${name} ${member}`);
        const shown = await press(ANA, `mn:show:${name === 'rank' ? 'rank' : 'badges'}:${member}`, { message: messageWith(a.last.components) });
        assert.match(posted.pop().body.content, new RegExp(`<@${ANA}> shows this`));
        assert.ok(!shown.answers.some((b) => /did not work/.test(said(b))));
    }
    const board = await slash(ANA, 'leaderboard', { board: 'cross-server' });
    assert.deepStrictEqual(idsOf(board.last), ['mn:to:community', 'mn:show:board:cross-server']);
    assert.ok(!JSON.stringify(saved).includes(FORGOTTEN), 'and nothing about them was saved');
});
test('show everyone: one open post without a ping, and nothing about thanks where the bot is quiet about them', async () => {
    for (const [channel, thanks] of [[LOUNGE, true], [QUIET, false]]) {
        posted.length = 0;
        const a = await slash(ANA, 'rank', {}, { channel }), [customId] = idsOf(a.last), message = messageWith(a.last.components, { on: channel });
        assert.strictEqual(/Thank-you points/.test(said(a.last)), thanks);
        const shown = await press(ANA, customId, { message, channel });
        const [post, ...more] = inChannel(channel);
        assert.strictEqual(more.length, 0);
        assert.deepStrictEqual([post.body.allowed_mentions, /Thank-you points/.test(said(post.body)), post.body.content], [{ parse: [] }, thanks, M.text.sharedBy(ANA)]);
        assert.deepStrictEqual(shown.last.components, [], 'the button is gone from the answer');
        await press(ANA, customId, { message, channel });
        assert.strictEqual(inChannel(channel).length, 1);
    }
});
test('show everyone is not offered in the trap channel, not where the bot answers no commands, and not without the right to write', async () => {
    posted.length = 0;
    const READ = new PermissionsBitField(['ViewChannel']).bitfield.toString();
    for (const where of [{ channel: TRAP }, { channel: ADS }, { channel: ADS_THREAD }, { theirs: READ }, { ours: READ }]) {
        for (const name of ['rank', 'badges', 'leaderboard']) assert.ok(!idsOf((await slash(ANA, name, {}, where)).last).some((x) => x.startsWith('mn:show')), `${name} ${JSON.stringify(where)}`);
        assert.match(said((await press(ANA, `mn:show:rank:${ANA}`, where)).last), /cannot show this/);
    }
    assert.deepStrictEqual(posted, []);
    assert.ok(idsOf((await slash(ANA, 'rank', {}, { channel: GENERAL })).last).some((x) => x.startsWith('mn:show')), '`!rank` works in #general, so this does as well');
});
test('from another server nothing works', async () => {
    assert.strictEqual((await press(ANA, 'mn:menu', { server: id(77) })).mine.length, 0);
    assert.strictEqual((await slash(ANA, 'rank', {}, { server: id(77) })).mine.length, 0);
});
test('!menu is the panel for everybody, also in #general. Only officials can make it stay', async () => {
    posted.length = 0;
    for (const channel of [LOUNGE, GENERAL]) { const [panel] = await say(ANA, '!menu', { channel }); assert.ok(idsOf(panel).includes('mn:rank') && !whispered(panel)); }
    for (const held of [[], ['Moderator'], ['XYIAN Guild Verified']]) for (const typed of ['!menu post', '!MENU Remove']) {
        const [no] = await say(ANA, typed, { held });
        assert.match(no.content, /needs \*\*XYIAN OFFICIAL\*\*/);
        assert.match(inChannel(DEBUG).at(-1).body.content, /Denied\*\* `!menu (post|remove)`/);
    }
    assert.deepStrictEqual([saved.menu, inChannel(LOUNGE)], [undefined, []]);
    assert.match((await say(BEN, '!menu post', OFFICIAL))[0].content, /The buttons are up/);
    const [post] = inChannel(LOUNGE);
    assert.strictEqual(saved.menu.posts[0].messageId, post.id);
    const pressed = await press(ANA, idsOf(post.body)[0], { message: messageWith(post.body.components, { ephemeral: false, mid: post.id }) });
    assert.match(said(pressed.last), /community points/);
    assert.ok(pressed.private);
});
test('!help: short, the same for everybody, and a menu that whispers the section', async () => {
    const [help] = await say(ANA, '!help'), message = messageWith(help.components, { ephemeral: false });
    assert.match(said(help), /What I can do[^]*`\/rank`[^]*No access\? Type 🤖/);
    assert.deepStrictEqual((await say(OWNER, '!help'))[0], help);
    for (const name of [...M.COMMANDS.map((c) => c.name).filter((n) => n !== 'menu'), 'notifications']) assert.ok(said(help).includes(`/${name}`), name);
    assert.strictEqual(menu.deps.aiUrl, `https://discord.com/channels/${SERVER}/${idIn('archAi')}`);
    for (const [key, words] of Object.entries({ members: /`!lb cross`/, ai: /`!suggest <text>`/, contributors: /`!addfact <text>`/, officials: /`!syncreport`/ })) {
        const a = await press(ANA, 'mn:help', { message, values: [key] });
        assert.ok(a.private && a.last.kind === 4, key);
        assert.match(said(a.last), words, key);
    }
});
test('every command that `!help` offers to members answers in #general, or its line says that it does not', async () => {
    const all = menu.deps.help({ isOwner: false }), silent = [];
    let said = 0;
    for (const line of [...all.members.blocks, ...all.ai.blocks].flatMap((b) => b.lines)) for (const [, word] of line.matchAll(/`!([a-z-]+)/g)) {
        const answers = await say(MIA, `!${word}`, { channel: GENERAL });
        assert.ok((await say(MIA, `!${word}`)).length, `!${word} answers in another channel`);
        assert.strictEqual(answers.length === 0, /\(not in #general\)/.test(line), `!${word} in #general: ${answers.length} answers, and the line is "${line}"`);
        if (answers.length) said++; else silent.push(word);
    }
    assert.deepStrictEqual(silent, ['contributors', 'contributions', 'suggest']);
    assert.ok(said >= 15, String(said));
});
test('the section for the owner, and the secret line: in a whisper to the owner, and nowhere else', async () => {
    const [help] = await say(OWNER, '!help'), message = messageWith(help.components, { ephemeral: false }), all = [help];
    const owner = await press(OWNER, 'mn:help', { message, values: ['owner'] });
    assert.ok(owner.private && said(owner.last).endsWith(secret));
    for (const from of [ANA, BEN, MIA]) {
        const no = await press(from, 'mn:help', { message, values: ['owner'] });
        assert.match(said(no.last), /only opens for the owner/);
        for (const values of [['members'], ['ai'], ['contributors'], ['officials'], ['owner']]) for (const on of [message, messageWith(owner.last.components)]) all.push((await press(from, 'mn:help', { message: on, values })).last);
        for (const channel of [LOUNGE, DEBUG, GENERAL]) for (const typed of ['!help', '!menu']) all.push(...await say(from, typed, { channel, held: ['Admin'] }));
    }
    for (const channel of [LOUNGE, DEBUG, GENERAL]) all.push(...await say(OWNER, '!help', { channel }), ...await say(OWNER, '!menu', { channel }));
    for (const values of [['members'], ['officials']]) all.push((await press(OWNER, 'mn:help', { message, values })).last);
    assert.ok(all.length > 30 && !all.some((b) => JSON.stringify(b).includes(secret) || /secret/i.test(said(b))));
    assert.ok(!logged.some((l) => l.includes(secret)));
});
test('the wiring: one listener, "Notifications" on the panel, and the file is not in the repo', () => {
    assert.strictEqual(client.listenerCount('interactionCreate'), 1);
    assert.strictEqual(typeof menu.deps.isOwner, 'function');
    assert.strictEqual(typeof menu.deps.notify.open, 'function');
    assert.ok(!idsOf(M.panel({ aiUrl: 'x', notify: false })).includes('mn:notify'), 'without it there is no such button');
    const file = 'xyian-bot-project/data/menu.json';
    assert.strictEqual(execFileSync('git', ['check-ignore', file], { cwd: path.join(__dirname, '..', '..'), encoding: 'utf8' }).trim(), file);
});

// ── A start ─────────────────────────────────────────────────────────────────

const ready = client.listeners('clientReady')[0];
const start = async () => { await ready(client); await rest(); };
const note = (version, author = elder) => { const m = { id: snowflake(), to: CHANGELOG, author, body: { embeds: [{ title: `📦 XYIAN Bot v${version}`, description: 'x' }] } }; posted.push(m); return m; };

test('a start puts the new words on a standing post, and drops one that somebody deleted', async () => {
    const [post] = inChannel(LOUNGE);
    note(VERSION);
    nodes(post.body.components).find((c) => c.type === 10).content = 'the words of an older version';
    await start();
    assert.match(said(inChannel(LOUNGE)[0].body), /What do you want to do/);
    posted.splice(posted.indexOf(inChannel(LOUNGE)[0]), 1);
    await start();
    assert.deepStrictEqual([saved.menu.posts, inChannel(LOUNGE)], [[], []]);
});
test('the answers send members to the / commands, in a form that can be tapped, also under a `!` command', async () => {
    const tap = (name) => `</${name}:${COMMAND_ID[name]}>`;
    for (const channel of [LOUNGE, CROSS]) assert.deepStrictEqual(await say(ANA, 'hello', { channel }), []);      // or the leaderboards are empty
    const answers = {
        rank: [(await slash(ANA, 'rank')).last, (await say(ANA, '!rank'))[0], (await press(ANA, 'mn:rank')).last],
        badges: [(await slash(ANA, 'badges')).last, (await say(ANA, '!badges'))[0]],
        community: [(await slash(ANA, 'leaderboard')).last, (await say(ANA, '!lb'))[0], (await press(ANA, 'mn:to:community')).last],
        cross: [(await slash(ANA, 'leaderboard', { board: 'cross-server' })).last, (await say(ANA, '!lb cross'))[0]],
    };
    const names = { rank: ['badges'], badges: [], community: ['rank', 'leaderboard'], cross: ['rank', 'leaderboard'] };
    for (const [what, all] of Object.entries(answers)) for (const a of all) {
        assert.ok(a.embeds.length === 1, `${what}: this is the real answer, not "nobody yet"`);
        for (const name of names[what]) assert.ok(said(a).includes(tap(name)), `${what} names ${name}: ${said(a)}`);
        assert.doesNotMatch(JSON.stringify(a), /!(?:rank|level|badges|achievements|leaderboard|lb|menu|vote|picvote|records)\b/, what);
        assert.doesNotMatch(a.embeds[0].footer.text, /<\/|`/, 'nothing can be tapped in a footer');
    }
});
test('with a card: /rank and "Show everyone" show it, and its line sends everybody to their own badges', async () => {
    drawing = Buffer.from('a card');
    try {
        const a = await slash(ANA, 'rank', { member: BEN }), sent = a.mine.at(-1);
        assert.deepStrictEqual([sent.files.map((f) => f.name), sent.body.flags], [['rank-card.webp'], 32768], 'the new kind of post, and "only you" was said before');
        assert.ok(a.private && !a.last.embeds && !a.last.content);
        assert.match(said(a.last), new RegExp(`See your badges: </badges:${COMMAND_ID.badges}>`));
        assert.deepStrictEqual(idsOf(a.last), [`mn:show:rank:${BEN}`]);
        posted.length = 0;
        const shown = await press(ANA, `mn:show:rank:${BEN}`, { message: messageWith(a.last.components) });
        const [post, ...more] = inChannel(LOUNGE);
        assert.deepStrictEqual([more.length, post.body.flags, post.body.components[0].content, post.body.allowed_mentions], [0, 32768, M.text.sharedBy(ANA), { parse: [] }]);
        assert.deepStrictEqual(idsOf(shown.last), [], 'the button is gone from the answer');
    } finally { drawing = null; }
});
test('Discord refuses the card: the same answer in words. After any other error nobody knows, so there is no second one', async () => {
    drawing = Buffer.from('a card');
    const whole = await slash(ANA, 'rank');
    try {
        refuses = { status: 413 };
        const a = await slash(ANA, 'rank');
        assert.match(said(a.last), /community points/); assert.ok(a.private && a.last.embeds.length === 1 && !a.mine.at(-1).files?.length);
        assert.deepStrictEqual(idsOf(a.last), [`mn:show:rank:${ANA}`], 'and it can still be shown to everybody');
        posted.length = 0;
        const shown = await press(ANA, `mn:show:rank:${ANA}`, { message: messageWith(whole.last.components) });
        assert.deepStrictEqual(inChannel(LOUNGE).map((m) => [m.body.embeds.length, m.body.content]), [[1, M.text.sharedBy(ANA)]]);
        assert.ok(!shown.answers.some((b) => said(b).includes(M.text.refused())), 'nobody reads that the bot may not post here');
        refuses = { status: 500 };
        posted.length = 0;
        const lost = await press(ANA, `mn:show:rank:${ANA}`, { message: messageWith(whole.last.components) });
        assert.deepStrictEqual(inChannel(LOUNGE), []);
        assert.ok(lost.answers.some((b) => said(b).includes(M.text.notSure())), 'and the member hears that nobody knows');
    } finally { drawing = refuses = null; }
});
test('the line about badges is true for everybody who reads it: under the rank of somebody else, and under one that is shown to all', async () => {
    const other = await slash(ANA, 'rank', { member: BEN });
    await press(ANA, `mn:show:rank:${BEN}`, { message: messageWith(other.last.components) });
    const all = [other.last, posted.pop().body, (await slash(ANA, 'rank')).last, (await say(ANA, '!rank'))[0]];
    for (const a of all) assert.match(said(a), new RegExp(`Badges: \\*\\*\\d+/\\d+\\*\\*\\. See yours: </badges:${COMMAND_ID.badges}>`));
    assert.match(said((await slash(ANA, 'badges')).last), /a_member's achievements/, 'because that is what it answers');
});
test('#88: an older version was posted by hand under the notes of this one: a start posts nothing', async () => {
    posted.length = 0;
    note(VERSION); note('3.12.0'); note('3.17.0');
    await start();
    assert.strictEqual(inChannel(CHANGELOG).length, 3);
    assert.match(inChannel(DEBUG).map((m) => m.body.content).join('\n'), new RegExp(`v${VERSION.replace(/\./g, '\\.')} already posted`));
});
test('a quiet release, with no new version on top of the changelog: nothing in #changelog, and the deploy notice says so', async () => {
    posted.length = 0;
    note(VERSION);
    await start();
    assert.strictEqual(inChannel(CHANGELOG).length, 1, 'only the notes that were there');
    const notices = inChannel(DEBUG).map((m) => m.body.content || '').filter((c) => c.includes('Bot deployed!'));
    assert.strictEqual(notices.length, 1);
    const lines = notices[0].split('\n');
    assert.deepStrictEqual([lines[0], lines[3]], [`🚀 **Bot deployed!** v${VERSION}`, `⏭️ v${VERSION} already posted — skipped`]);
});
test('the notes of this version are not there yet: a start posts them, once', async () => {
    posted.length = 0;
    note('3.12.0'); note(`${VERSION}0`); note(VERSION, { id: ANA });
    await start(); await start();
    assert.deepStrictEqual(inChannel(CHANGELOG).slice(3).map((m) => m.body.embeds[0].title), [`📦 XYIAN Bot v${VERSION}`]);
});

(async () => {
    let passed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; quiet.log(`  ✓ ${name}`); }
        catch (e) { quiet.error(`  ✗ ${name}\n    ${e.message}\n${String(e.stack).split('\n').slice(1, 5).join('\n')}\n${logged.filter((l) => /❌/.test(l)).slice(-4).join('\n')}`); process.exitCode = 1; }
    }
    quiet.log(`\n${passed}/${tests.length} passed`);
    process.exit(process.exitCode || 0);                // the health server and the timers keep running otherwise
})();
