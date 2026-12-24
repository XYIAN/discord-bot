'use strict';

// Drives the REAL handlers in bot.js for `!picvote`: the message handler and the
// `interactionCreate` listener. Run:
//   node xyian-bot-project/test/picture-vote.bot.test.js
//
// Same approach as hero-vote.bot.test.js: the login is a no-op, state lives in
// memory, channels record what is sent, and nothing reaches the network (fetch is
// a stub that hands back a few bytes). The vote itself is tested in
// picture-vote.test.js; this checks who may do what, that a refusal repeats
// nothing a member typed, and that bot.js is wired to the feature.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const zlib = require('zlib');
const { ButtonInteraction, Client, Collection, DMChannel, Message, MessageComponentInteraction, MessagePayload, Options } = require('discord.js');
const stateStore = require('../lib/state-store');
const P = require('../lib/picture-vote');

const DEBUG = '1424329611969433703', ROUNDTABLE = '1498069222801277038', GENERAL = 'general-id', RESET = '1419944149410648115', LAB = '1600000000000000001', OFFICE = '1600000000000000002';
const V2 = 32768, ONLY_YOU = 64;

const saved = {};
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };
stateStore.loadState = (name, defaults) => defaults;

// No network: pictures "download" from here, and anything else that tries is an error.
const fetched = [];
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const chunk = (name, data = '') => { const all = Buffer.concat([Buffer.from(name), Buffer.from(data)]); return Buffer.concat([u32(all.length - 4), all, u32(zlib.crc32(all))]); };
/** A real one, because the bot makes one picture out of them, in a process of its own. */
const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', Buffer.concat([u32(300), u32(300), Buffer.from([8, 0, 0, 0, 0])])), chunk('IDAT', zlib.deflateSync(Buffer.alloc(300 * 301))), chunk('IEND')]);
let download = () => PNG;
global.fetch = async (url) => { fetched.push(String(url)); return new Response(download(String(url)), { status: 200, headers: { 'content-type': 'image/png' } }); };
for (const name of ['https', 'http']) { const mod = require(name); mod.request = mod.get = () => { throw new Error(`${name} request in a test`); }; }

// What bot.js hands to the vote, for the parts that only show hours before a vote closes.
const desk = require('../lib/picture-vote-desk'), { createPictureVote } = desk;
let wiring;
desk.createPictureVote = (deps) => createPictureVote(wiring = deps);

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const quiet = {}; for (const k of ['log', 'warn']) { quiet[k] = console[k]; console[k] = () => {}; }
require('../lib/home-server').id = 'g';                 // the server these tests play in
require('../bot.js');
for (const k of ['log', 'warn']) console[k] = quiet[k];

// ── a small Discord ─────────────────────────────────────────────────────────

const TARGET = { client: { options: { jsonTransformer: Options.createDefault().jsonTransformer || ((x) => x) } } };
const asPayload = (p) => (typeof p === 'string' ? { content: p } : p);
/** What discord.js would put on the wire. */
const body = (p) => new MessagePayload(TARGET, asPayload(p)).resolveBody().body;
function* nodes(list) { for (const c of list || []) { yield c; yield* nodes(c.components); if (c.accessory) yield* nodes([c.accessory]); if (c.component) yield* nodes([c.component]); } }
const buttons = (p) => [...nodes(body(p).components)].filter((c) => c.type === 2);
const embedText = (e) => [e.title, e.description, ...(e.fields || []).flatMap((f) => [f.name, f.value]), e.footer && e.footer.text].filter(Boolean).join('\n');
/** Every word a reader sees. */
const said = (p) => { if (!p) return ''; const b = body(p); return [b.content, ...(b.embeds || []).map(embedText), ...[...nodes(b.components)].filter((c) => c.type === 10).map((c) => c.content)].filter(Boolean).join('\n'); };
const isVote = (p) => Boolean(body(p).flags & V2);

const sent = [];           // everything since the last say()
const posted = [];         // every message that exists in a channel: { id, to, payload }
const answered = [];       // the same for the bot's answers to commands
let seq = 0;
const snowflake = () => String(((BigInt(Date.now()) - 1420070400000n) << 22n) + BigInt(++seq));
const gone = () => Object.assign(new Error('Unknown Message'), { code: 10008, status: 404 });
const channels = {};
function channelNamed(id, name) {
    return channels[id] = {
        id, name, type: 0, guildId: 'g', guild: { id: 'g' }, isThread: () => false, isTextBased: () => true, sendTyping: async () => {},
        send: async (p) => { const m = { id: snowflake(), to: id, payload: asPayload(p) }; posted.push(m); sent.push({ to: id, id: m.id, ...asPayload(p) }); return { id: m.id, channelId: id, guildId: 'g', poll: null }; },
        messages: {
            edit: async (mid, p) => { const m = [...posted, ...answered].find((x) => x.to === id && x.id === String(mid)); if (!m) throw gone(); m.payload = { ...m.payload, ...asPayload(p) }; return { id: m.id }; },
            delete: async (mid) => { const i = posted.findIndex((x) => x.to === id && x.id === String(mid)); if (i < 0) throw gone(); posted.splice(i, 1); },
        },
    };
}
channelNamed(DEBUG, 'debug-logs'); channelNamed(ROUNDTABLE, 'leadership-roundtable'); channelNamed(GENERAL, 'general'); channelNamed(RESET, 'general'); channelNamed(LAB, 'bot-lab'); channelNamed(OFFICE, 'officers');
// The test does not need to know which channel the vote goes to: any other id is a channel too.
client.channels.fetch = async (id) => channels[id] || channelNamed(id, `channel-${id}`);
client.rest.get = async (route, options = {}) => {
    const [, , channelId, , messageId] = route.split('/');
    const raw = (m) => { const b = body(m.payload); return { id: m.id, channel_id: m.to, author: { id: 'elder', bot: true }, content: b.content || '', embeds: b.embeds || [], components: JSON.parse(JSON.stringify(b.components || []).replace(/attachment:\/\//g, `https://cdn.invalid/attachments/${m.id}/`)), flags: b.flags || 0 }; };
    const here = [...posted, ...answered].filter((m) => m.to === channelId);
    if (messageId) { const m = here.find((x) => x.id === messageId); if (!m) throw gone(); return raw(m); }
    const after = options.query && options.query.get && options.query.get('after');
    return here.filter((m) => !after || BigInt(m.id) > BigInt(after)).slice(0, 100).reverse().map(raw);
};

// Private chats go through the real discord.js, down to its requests: opening one, sending, changing, and the answer to a button.
client.user = { id: 'elder' };
const wire = [];           // { method, route, body, files }
const inPrivate = [];      // every private message that exists, as Discord's API has it
const fetchChannel = client.channels.fetch, getRoute = client.rest.get;
client.channels.fetch = async (id) => (String(id).startsWith('880') ? client.channels.cache.get(id) : fetchChannel(id));
client.rest.get = async (route, options) => { const id = route.split('/')[2]; return id.startsWith('880') ? inPrivate.filter((m) => m.channel_id === id) : getRoute(route, options); };
client.rest.post = async (route, options = {}) => {
    wire.push({ method: 'post', route, ...options });
    if (route === '/users/@me/channels') return { id: `880${options.body.recipient_id}`, type: 1, recipients: [{ id: options.body.recipient_id, username: 'x', discriminator: '0', avatar: null }] };
    if (route.startsWith('/interactions/')) return undefined;
    const m = { id: snowflake(), channel_id: route.split('/')[2], author: { id: 'elder', username: 'elder', discriminator: '0', avatar: null, bot: true }, content: '', embeds: [], components: [], attachments: [], mentions: [], mention_roles: [], type: 0, timestamp: new Date().toISOString(), edited_timestamp: null, flags: 0, ...JSON.parse(JSON.stringify(options.body)) };
    inPrivate.push(m);
    return m;
};
client.rest.patch = async (route, options = {}) => { wire.push({ method: 'patch', route, ...options }); const m = inPrivate.find((x) => route.endsWith(x.id)); Object.assign(m, JSON.parse(JSON.stringify(options.body))); return m; };
/** Lets the timers of the vote run fast, until something is true. */
async function until(what, ready) {
    const real = global.setTimeout;
    global.setTimeout = (fn, ms, ...rest) => real(fn, Math.min(ms, 5), ...rest);
    try { for (let k = 0; k < 1500 && !ready(); k++) await new Promise((done) => real(done, 5)); } finally { global.setTimeout = real; }
    assert.ok(ready(), `never happened: ${what}`);
}

let messageSeq = 1;
const MEMBER = {}, MOD = { held: ['Moderator'] }, ADMIN = { held: ['XYIAN OFFICIAL'] };
const picture = (n, contentType = 'image/png') => ({ id: `77${n}`, name: `my picture ${n}.png`, contentType, size: 50_000, url: `https://cdn.invalid/attachments/${n}.png`, proxyURL: `https://media.invalid/${n}.png` });
const pictures = (n) => Array.from({ length: n }, (_, i) => picture(i + 1));
/** A message typed by `from`. Runs every messageCreate listener of the real bot. */
async function say(from, text, { channel = LAB, held = [], files = [] } = {}) {
    sent.length = 0;
    const user = { id: from, username: `${from}_name`, bot: false, displayAvatarURL: () => 'https://example.com/a.png' };
    const member = { id: from, displayName: from, user, permissions: { has: () => false }, roles: { cache: new Collection(held.map((name) => [name, { id: name, name }])), add: async () => {} } };
    const guild = { id: 'g', channels: { cache: new Collection() }, members: { fetch: async () => member }, roles: { cache: new Collection() } };
    const message = {
        id: String(messageSeq++), author: user, member, guild, guildId: 'g', channel: channels[channel], channelId: channel, content: text, createdTimestamp: Date.now(), webhookId: null, system: false, partial: false, reference: null,
        attachments: new Collection(files.map((f) => [f.id, f])), embeds: [], reactions: { cache: new Collection() }, mentions: { repliedUser: null, users: new Collection(), members: new Collection(), roles: new Collection() },
        fetchReference: async () => { throw gone(); },
        reply: async (p) => { const m = { id: snowflake(), to: channel, payload: asPayload(p) }; answered.push(m); sent.push({ to: channel, reply: true, id: m.id, ...asPayload(p) }); return { id: m.id }; },
    };
    for (const fn of client.listeners('messageCreate')) await fn(message);
    const replies = sent.filter((p) => p.reply);
    return { reply: replies[0], replies, log: sent.filter((p) => p.to === DEBUG), officials: sent.filter((p) => p.to === ROUNDTABLE), votes: sent.filter((p) => !p.reply && isVote(p)), all: sent.slice() };
}
/** The menu somebody used, as discord.js finds it on the message it is under. */
const menuOn = (on, customId) => Object.getOwnPropertyDescriptor(MessageComponentInteraction.prototype, 'component').get.call({
    customId, message: new Message(client, { id: on, channel_id: LAB, components: JSON.parse(JSON.stringify(body([...posted, ...answered].find((m) => m.id === on).payload).components)) }),
});
/** A button, a menu or a text box arriving. Runs every interactionCreate listener of the real bot. */
async function press(userId, customId, { kind = 'button', text, values = [], held = [], on = '1', channel = LAB } = {}) {
    const i = {
        id: String(messageSeq++), customId, values, user: { id: userId, username: `${userId}_name` }, member: { id: userId, user: { id: userId }, roles: { cache: new Collection(held.map((name) => [name, { id: name, name }])) } }, guildId: 'g', channelId: channel, message: { id: on }, component: kind === 'menu' ? menuOn(on, customId) : null, replies: [], modals: [], updates: [], replied: false, deferred: false,
        isButton: () => kind === 'button', isModalSubmit: () => kind === 'modal', isChatInputCommand: () => false, isCommand: () => false, isContextMenuCommand: () => false, isAutocomplete: () => false, isStringSelectMenu: () => kind === 'menu', isAnySelectMenu: () => kind === 'menu', isMessageComponent: () => kind === 'button', isRepliable: () => true, inGuild: () => true,
        fields: { getTextInputValue: (key) => (key === 'idea' ? text : text[key]) },
        reply: async (p) => { i.replied = true; i.replies.push(p); return {}; },
        update: async (p) => { i.replied = true; i.updates.push(p); },
        showModal: async (m) => { i.replied = true; i.modals.push(typeof m.toJSON === 'function' ? m.toJSON() : m); },
        deferReply: async () => { i.deferred = true; }, deferUpdate: async () => { i.deferred = true; }, editReply: async (p) => { i.replies.push(p); }, followUp: async (p) => { i.replies.push(p); },
    };
    const listeners = client.listeners('interactionCreate');
    assert.ok(listeners.length >= 1, 'bot.js has no interactionCreate listener');
    for (const fn of listeners) await fn(i);
    return i;
}
/** Nobody but the author can be pinged by this message, whatever its text. A string falls back on the client's default. */
function pingsOnly(payload, author, what) {
    const m = payload.allowedMentions || client.options.allowedMentions;
    assert.ok(m, `${what}: no allowedMentions, so Discord parses every mention in the text`);
    assert.deepStrictEqual(m.parse || [], [], `${what}: parse`);
    assert.deepStrictEqual((m.roles || []).slice(), [], `${what}: roles`);
    assert.ok((m.users || []).every((id) => id === author), `${what}: users ${JSON.stringify(m.users)}`);
}
const state = () => saved['picture-vote'];
const open = (isTest = false) => ((state() || {}).open || []).find((v) => Boolean(v.test) === isTest);
const DENIED = /needs \*\*|owner-only/;
const START = '!picvote start Which banner next? | Red | Blue | 3 days';

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('any member can look, also in #general, under both names', async () => {
    for (const typed of ['!picvote', '!picturevote', '!picvote status', '!PicVote']) {
        const { reply, log, votes } = await say('ana', typed, { channel: GENERAL });
        assert.ok(reply, `${typed}: no answer in #general`);
        assert.doesNotMatch(said(reply), DENIED, typed);
        assert.ok(said(reply).length > 5, typed);
        assert.strictEqual(log.length, 0, typed);
        assert.strictEqual(votes.length, 0);
    }
    assert.ok((await say('ana', '!picvote')).reply, 'and outside #general');
});

test('a member is refused start, test, preview, edit, close, cancel and hide, with a line in #debug-logs, and nothing changes', async () => {
    for (const typed of ['start Q? | A | B', 'test Q? | A | B', 'preview Q? | A | B', 'edit', 'edit real', 'Edit TEST', 'close', 'close real', 'cancel', 'cancel real', 'cancel test', 'hide 12345', 'new', 'new Q? | A | B', 'START Q? | A | B', 'Cancel REAL']) {
        for (const channel of [LAB, GENERAL]) {
            const { reply, replies, log, votes, officials } = await say('ana', `!picvote ${typed}`, { channel, files: pictures(1) });
            const word = typed.split(' ')[0].toLowerCase();
            assert.strictEqual(replies.length, 1, typed);
            assert.match(said(reply), DENIED, typed);
            assert.strictEqual(log.length, 1, `${typed}: one line in #debug-logs`);
            assert.match(log[0].content, new RegExp(`Denied.*!picvote ${word}`), typed);
            assert.ok(log[0].content.includes('ana_name') && log[0].content.includes(`<#${channel}>`), log[0].content);
            assert.strictEqual(votes.length, 0, typed);
            assert.strictEqual(officials.length, 0, typed);
        }
    }
    assert.strictEqual(state(), undefined, 'nothing was saved');
    assert.strictEqual(posted.filter((m) => isVote(m.payload)).length, 0);
    assert.strictEqual(fetched.length, 0, 'and no picture was downloaded for someone who may not start a vote');
});

test('SECURITY: a refusal repeats nothing the member typed after the first word, and neither message can ping anyone else', async () => {
    const attacks = [
        ['!picvote start ` @everyone look ZEBRA', ['@everyone', 'look', 'ZEBRA']],
        ['!picvote start `` ``` @here <@&123456> <@999999> https://evil.example ZEBRA', ['@here', '123456', '999999', 'evil', 'ZEBRA', '```']],
        ['!picvote start\n@everyone ZEBRA | A | B', ['@everyone', 'ZEBRA']],
        ['!picvote start`@everyone ZEBRA', ['@everyone', 'ZEBRA']],
        ['!picvote start@everyone ZEBRA | A | B', ['@everyone', 'ZEBRA']],
        ['!picvote START\t@everyone\tZEBRA', ['@everyone', 'ZEBRA']],
        ['!picvote hide <@&123>', ['<@&', '123']],
        ['!picvote new @everyone ZEBRA | A | B', ['@everyone', 'ZEBRA']],
        ['!picvote history @everyone ZEBRA', ['@everyone', 'ZEBRA']],
        ['!picvote hide @everyone <@&123> ZEBRA', ['@everyone', '<@&', '123', 'ZEBRA']],
        ['!picvote hide\n<@&123>', ['<@&', '123']],
        ['!picvote cancel real @here ZEBRA', ['@here', 'ZEBRA', 'real']],
        ['!picvote close **@everyone** ZEBRA', ['@everyone', 'ZEBRA']],
        ['!picturevote test [ZEBRA](https://evil.example) @everyone | A | B', ['@everyone', 'ZEBRA', 'evil']],
        ['!picvote preview <@&123> ZEBRA', ['<@&', '123', 'ZEBRA']],
        ['!picvote @everyone ZEBRA', ['@everyone', 'ZEBRA']],
        ['!picvote <@&123> start', ['<@&', '123']],
    ];
    for (const [typed, forbidden] of attacks) {
        for (const channel of [LAB, GENERAL]) {
            const { replies, log, all, votes } = await say('ana', typed, { channel });
            assert.ok(replies.length >= 1, `${JSON.stringify(typed)}: no answer`);
            for (const p of all) {
                const where = `${JSON.stringify(typed)} → ${p.reply ? 'the answer' : `a message in ${p.to}`}`;
                const text = said(p);
                for (const piece of forbidden) assert.ok(!text.includes(piece), `${where} repeats ${JSON.stringify(piece)}: ${text}`);
                pingsOnly(p, 'ana', where);
            }
            for (const line of log) assert.strictEqual((line.content.match(/`/g) || []).length % 2, 0, `${JSON.stringify(typed)}: the log line's code marks are unbalanced: ${line.content}`);
            assert.strictEqual(votes.length, 0);
        }
    }
    const first = await say('ana', '!picvote start ` @everyone look');
    assert.match(said(first.reply), DENIED);
    assert.strictEqual(first.log.length, 1);
    assert.match(first.log[0].content, /Denied.*`!picvote start`/);
    const role = await say('ana', '!picvote hide <@&123>');
    assert.match(said(role.reply), DENIED);
    assert.match(role.log[0].content, /Denied.*`!picvote hide`/);
    assert.strictEqual(state(), undefined);
});

test('a moderator can hide, but cannot start, close or cancel', async () => {
    const hide = await say('mia', '!picvote hide 12345', MOD);
    assert.doesNotMatch(said(hide.reply), DENIED);
    assert.strictEqual(hide.log.length, 0);
    for (const word of ['new', 'start Q? | A | B', 'test Q? | A | B', 'preview Q? | A | B', 'close real', 'cancel real']) {
        const { reply, log } = await say('mia', `!picvote ${word}`, { ...MOD, files: pictures(1) });
        assert.match(said(reply), DENIED, word);
        assert.match(log[0].content, new RegExp(`Denied.*!picvote ${word.split(' ')[0]}`));
    }
    assert.strictEqual(state(), undefined);
});

test('an admin can preview: disabled buttons, said to be a preview, nothing posted or saved', async () => {
    const { reply, votes, all } = await say('ben', '!picvote preview Which banner next? | Red | Blue', { ...ADMIN, files: pictures(2) });
    assert.ok(isVote(reply), said(reply));
    assert.strictEqual(buttons(reply).length, 3);
    assert.ok(buttons(reply).every((b) => b.disabled === true));
    assert.match(said(reply), /preview/i);
    assert.ok(said(reply).includes('Which banner next?'));
    pingsOnly(reply, 'ben', 'the preview');
    assert.strictEqual(votes.length, 0);
    assert.strictEqual(all.length, 1);
    assert.strictEqual(state(), undefined);
});

test('the pictures go up in one, drawn for real; when one of them is broken they go up as before, and only #debug-logs hears why', async () => {
    const galleries = (p) => [...nodes(body(p).components)].filter((c) => c.type === 12).map((g) => g.items.map((x) => x.media.url));
    const asked = ['ben', '!picvote preview Which banner next? | Red | Blue', { ...ADMIN, files: pictures(2) }];
    const good = await say(...asked), drawn = good.reply.files.at(-1);
    assert.deepStrictEqual([galleries(good.reply), good.log.length, drawn.name], [[['attachment://board.webp']], 0, 'board.webp']);
    assert.deepStrictEqual([drawn.attachment.toString('latin1', 0, 4), drawn.attachment.toString('latin1', 8, 12)], ['RIFF', 'WEBP'], 'a real picture');
    download = (url) => (url.endsWith('/2.png') ? PNG.subarray(0, 60) : PNG);
    const bad = await say(...asked);
    download = () => PNG;
    assert.deepStrictEqual([galleries(bad.reply), bad.reply.files.map((f) => f.name)], [[['attachment://1.png', 'attachment://2.png']], ['1.png', '2.png']]);
    assert.strictEqual(said(bad.reply), said(good.reply), 'not a word about it');
    assert.deepStrictEqual([bad.log.length, bad.officials.length], [1, 0]);
    assert.match(bad.log[0].content, /^⚠️ .*“Which banner next\?”: its pictures could not be put together into one: picture 2: it /);
    pingsOnly(bad.log[0], null, 'the line in the log');
    assert.strictEqual(state(), undefined);
});

test('test is refused in #general, even for an admin', async () => {
    const { reply, votes, all } = await say('ben', '!picvote test Trial run? | A | B', { ...ADMIN, channel: GENERAL, files: pictures(1) });
    assert.ok(said(reply).length > 10);
    assert.doesNotMatch(said(reply), DENIED);
    assert.strictEqual(votes.length, 0);
    assert.strictEqual(all.filter((p) => isVote(p)).length, 0);
    assert.ok(!open(true), 'a test vote was saved');
});

test('a test vote works in the channel it was typed in', async () => {
    const { reply, votes } = await say('ben', '!picvote test Trial run? | A | B', { ...ADMIN, files: pictures(1) });
    assert.strictEqual(votes.length, 1, said(reply));
    assert.strictEqual(votes[0].to, LAB);
    assert.match(said(votes[0]), /\btest\b/i);
    assert.strictEqual(open(true).channelId, LAB);
    const i = await press('ana', `pv:${open(true).id}:0`);
    assert.strictEqual(i.replies[0].flags, ONLY_YOU);
    assert.strictEqual(P.tally(open(true)).total, 1);
});

test('with only a test vote open, cancel and close typed elsewhere do nothing', async () => {
    for (const word of ['cancel', 'close', 'cancel real', 'close real']) await say('ben', `!picvote ${word}`, { ...ADMIN, channel: OFFICE });
    assert.ok(open(true), 'the test vote is gone');
    assert.strictEqual(posted.filter((m) => m.to === LAB && isVote(m.payload)).length, 1);
});

let vote;       // the real vote's post
test('an admin starts the real vote from another channel: one post, pictures uploaded again, pinging nobody', async () => {
    const before = fetched.length;
    const { reply, votes, officials } = await say('ben', START, { ...ADMIN, files: pictures(2) });
    assert.strictEqual(votes.length, 1, said(reply));
    vote = votes[0];
    assert.notStrictEqual(vote.to, LAB, 'the real vote goes to the vote channel, not where the command was typed');
    assert.notStrictEqual(vote.to, GENERAL);
    assert.strictEqual(vote.to, open().channelId);
    pingsOnly(vote, null, 'the vote');
    assert.deepStrictEqual(vote.allowedMentions.parse, []);
    assert.strictEqual(vote.enforceNonce, true);
    assert.ok(typeof vote.nonce === 'string' && vote.nonce.length <= 25);
    assert.deepStrictEqual(vote.files.map((f) => f.name || f.data.name), ['1.png', '2.png', 'board.webp']);
    assert.deepStrictEqual(fetched.slice(before), ['https://cdn.invalid/attachments/1.png', 'https://cdn.invalid/attachments/2.png'], 'downloaded from the attachment urls');
    assert.deepStrictEqual(buttons(vote).map((b) => b.custom_id), [0, 1, 'other'].map((k) => `pv:${open().id}:${k}`));
    assert.strictEqual(open().messageId, vote.id);
    assert.strictEqual(open().question, 'Which banner next?');
    assert.strictEqual(open().closesAt - open().startedAt, 3 * 24 * 3600e3);
    assert.strictEqual(officials.length, 0);
    assert.ok(said(reply).includes(`https://discord.com/channels/g/${vote.to}/${vote.id}`) || said(reply).includes(`<#${vote.to}>`), said(reply));
});

test('a second real vote is refused while one is open', async () => {
    const { votes, reply } = await say('ben', '!picvote start Another? | A | B', { ...ADMIN, files: pictures(1) });
    assert.strictEqual(votes.length, 0, said(reply));
    assert.strictEqual(state().open.filter((v) => !v.test).length, 1);
    assert.strictEqual(open().question, 'Which banner next?');
});

test('buttons reach the feature through interactionCreate: a click counts and only that person is answered', async () => {
    const i = await press('ana', `pv:${open().id}:1`);
    assert.strictEqual(i.replies.length, 1);
    assert.strictEqual(i.replies[0].flags, ONLY_YOU);
    assert.deepStrictEqual(i.replies[0].allowedMentions.parse, []);
    assert.deepStrictEqual(P.tally(open()).rows.map((r) => r.votes), [0, 1, 0]);
    await press('ana', `pv:${open().id}:0`);
    await press('cy', `pv:${open().id}:0`);
    assert.deepStrictEqual(P.tally(open()).rows.map((r) => r.votes), [2, 0, 0]);
    assert.strictEqual(P.tally(open()).total, 2);
});

test('the text box reaches it too: Other opens it, sending it puts the idea on the board', async () => {
    const box = await press('555000111222333444', `pv:${open().id}:other`);
    assert.strictEqual(box.modals.length, 1);
    assert.strictEqual(box.replies.length, 0);
    assert.strictEqual(box.modals[0].custom_id, `pv:${open().id}:idea`);
    assert.ok(box.modals[0].title.length <= 45);
    assert.strictEqual(P.tally(open()).total, 2, 'opening the box is not a vote');
    const sentBox = await press('555000111222333444', box.modals[0].custom_id, { kind: 'modal', text: 'A green one @everyone' });
    assert.strictEqual(sentBox.replies[0].flags, ONLY_YOU);
    assert.deepStrictEqual(sentBox.replies[0].allowedMentions.parse, []);
    assert.deepStrictEqual(P.tally(open()).ideas, [{ userId: '555000111222333444', text: 'A green one @everyone' }]);
    assert.deepStrictEqual(P.tally(open()).rows.map((r) => r.votes), [2, 0, 1]);
});

test('interactions that are not the vote\'s are left alone, and a vote the bot does not know is answered as closed', async () => {
    const other = await press('ana', 'something:else:0');
    assert.deepStrictEqual([other.replies.length, other.modals.length, other.deferred], [0, 0, false]);
    const lost = await press('ana', 'pv:no-such-vote:0');
    assert.strictEqual(lost.replies.length, 1);
    assert.strictEqual(lost.replies[0].flags, ONLY_YOU);
    assert.match(lost.replies[0].content, /clos|ended|over|no longer/i);
    assert.strictEqual(P.tally(open()).total, 3);
});

test('status works in #general for any member and links to the open vote', async () => {
    const link = `https://discord.com/channels/g/${vote.to}/${vote.id}`;
    for (const typed of ['!picvote', '!picturevote']) {
        const { reply, log } = await say('ana', typed, { channel: GENERAL });
        assert.ok(said(reply).includes(link), `${typed}: ${said(reply)}`);
        assert.strictEqual(log.length, 0);
        pingsOnly(reply, 'ana', 'the status');
    }
});

// bot.js posts the reset once per game day, so the real vote and the test vote are checked in the same post.
test('the daily reset in #general mentions the open real vote (question, channel, closing date) and not the open test vote', async () => {
    assert.ok(open() && open(true), 'both votes are open for this check');
    await say('ben', '!reset', { ...ADMIN, channel: DEBUG });
    const post = sent.find((p) => p.to === RESET);
    assert.ok(post, 'the daily reset was not posted');
    assert.doesNotMatch(said(post), /Trial run\?/);
    assert.ok(!said(post).includes(`<#${LAB}>`), 'the test channel is in the reset');
    assert.strictEqual(said(post).split('\n').filter((l) => /picture vote/i.test(l)).length, 1, said(post));
    const line = said(post).split('\n').find((l) => l.includes('Which banner next?'));
    assert.ok(line, said(post));
    assert.ok(line.includes(`<#${vote.to}>`), line);
    assert.match(line, new RegExp(`<t:${Math.floor(open().closesAt / 1000)}(:[a-zA-Z])?>`));
});

test('cancel in the test channel removes the test vote and leaves the real one', async () => {
    await say('ben', '!picvote cancel', ADMIN);
    assert.ok(!open(true));
    assert.strictEqual(posted.filter((m) => m.to === LAB && isVote(m.payload)).length, 0, 'its post is deleted');
    assert.ok(open() && posted.some((m) => m.id === vote.id));
    assert.strictEqual(P.tally(open()).total, 3);
});

test('an admin\'s cancel or close without a word, and a moderator\'s, never touch the real vote; the answer says what to type', async () => {
    for (const word of ['cancel', 'close', 'cancel the test vote', 'close it']) {
        for (const channel of [LAB, OFFICE, GENERAL]) {
            const { reply } = await say('ben', `!picvote ${word}`, { ...ADMIN, channel });
            assert.ok(open(), `${word} in ${channel} ended the real vote`);
            assert.strictEqual(P.tally(open()).total, 3);
            assert.ok(posted.some((m) => m.id === vote.id), `${word}: the post was deleted`);
            assert.ok(said(reply).includes(`!picvote ${word.split(' ')[0]} real`), said(reply));
            assert.ok(said(reply).includes('Which banner next?'), said(reply));
        }
    }
    await say('mia', '!picvote cancel real', MOD);
    assert.ok(open());
});

test('a moderator hides an idea: it leaves the board, the vote still counts', async () => {
    const { reply, log } = await say('mia', '!picvote hide 555000111222333444', MOD);
    assert.doesNotMatch(said(reply), DENIED);
    assert.strictEqual(log.filter((l) => /Denied/.test(l.content)).length, 0);
    assert.deepStrictEqual(P.tally(open()).ideas, []);
    assert.deepStrictEqual(P.tally(open()).rows.map((r) => r.votes), [2, 0, 1]);
});

test('close real posts one result next to the vote and keeps the numbers, not the ballots', async () => {
    const { all, officials } = await say('ben', '!picvote close real', ADMIN);
    const results = all.filter((p) => !p.reply && p.to === vote.to && buttons(p).some((c) => c.style === 5));
    assert.strictEqual(results.length, 1);
    assert.ok(said(results[0]).includes('Red'));
    assert.ok(results[0].files.length >= 1 && results[0].files.every((f) => Buffer.isBuffer(f.attachment)), 'the picture that won is on the result');
    assert.ok(!said(results[0]).includes('A green one'), 'a hidden idea is in the result');
    assert.strictEqual(state().open.length, 0);
    assert.strictEqual(state().past.length, 1);
    assert.strictEqual(state().past[0].total, 3);
    assert.ok(!('ballots' in state().past[0]));
    assert.strictEqual(buttons(posted.find((m) => m.id === vote.id).payload).length, 0, 'the post still has buttons');
    assert.strictEqual(officials.length, 0, 'an ordinary closing does not go to #leadership-roundtable');
    for (const p of all.filter((x) => !x.reply)) pingsOnly(p, null, `a message in ${p.to}`);
    const late = await press('zed', `pv:${state().past[0].id}:0`);
    assert.match(late.replies[0].content, /clos|ended|over|no longer/i);
    const status = await say('ana', '!picvote', { channel: GENERAL });
    assert.ok(said(status.reply).length > 5);
    assert.doesNotMatch(said(status.reply), DENIED);
});

test('a cancelled real vote is reported in #debug-logs, without pings, and not to the officials', async () => {
    const started = await say('ben', '!picvote start One more? @everyone | A | B', { ...ADMIN, files: pictures(1) });
    assert.strictEqual(started.votes.length, 1, said(started.reply));
    const { log, officials, all } = await say('ben', '!picvote cancel real', ADMIN);
    assert.ok(!open());
    assert.ok(!posted.some((m) => m.id === started.votes[0].id), 'the post is still there');
    assert.ok(log.length >= 1, 'no line in #debug-logs');
    assert.strictEqual(officials.length, 0);
    for (const p of all.filter((x) => !x.reply)) pingsOnly(p, null, `a message in ${p.to}`);
    assert.strictEqual(state().past.length, 1, 'a cancelled vote has no result to keep');
});

test('any member can look at the past, also in #general, without a ping and without a line in #debug-logs', async () => {
    for (const typed of ['!picvote history', '!picturevote history 1', '!picvote HISTORY 9']) {
        const { reply, log } = await say('ana', typed, { channel: GENERAL });
        assert.doesNotMatch(said(reply), DENIED, typed);
        assert.match(said(reply), /Which banner next\?|past vote/, typed);
        assert.strictEqual(log.length, 0);
        pingsOnly(reply, 'ana', typed);
    }
});

test('an official sets a vote up in the panel: menus, words, start, through the real listener', async () => {
    const { reply, votes } = await say('ben', '!picvote new', { ...ADMIN, files: pictures(2) });
    assert.ok(isVote(reply), said(reply));
    pingsOnly(reply, 'ben', 'the panel');
    assert.strictEqual(votes.length, 0);
    const on = reply.id, draft = state().drafts[0], id = (what) => `pv:${draft.id}:${what}`;
    const panel = () => answered.find((m) => m.id === on).payload;
    const stranger = await press('ana', id('start'), { on });
    assert.deepStrictEqual([stranger.replies.length, stranger.replies[0].flags, stranger.deferred], [1, ONLY_YOU, false]);
    const demoted = await press('ben', id('start'), { on });
    assert.match(said(demoted.replies[0]), /Only officials/, 'the role was taken away after the panel was opened');
    assert.ok(!open());

    await press('ben', id('color'), { on, ...ADMIN, kind: 'menu', values: ['gold'] });
    await press('ben', id('options'), { on, ...ADMIN, kind: 'menu', values: ['hide'] });
    assert.strictEqual((await press('ben', id('edit'), { on, ...ADMIN })).modals[0].custom_id, id('words'));
    await press('ben', id('words'), { on, ...ADMIN, kind: 'modal', text: { question: 'Which frame?', choices: 'Oak\nSteel' } });
    assert.ok(said(panel()).includes('Which frame?') && said(panel()).includes('**Steel**'));
    const before = fetched.length;
    sent.length = 0;
    await press('ben', id('start'), { on, ...ADMIN });
    const post = sent.filter((p) => isVote(p));
    assert.deepStrictEqual([post.length, open().color, open().hideNumbers, open().other, open().question], [1, 'gold', true, false, 'Which frame?']);
    assert.deepStrictEqual(fetched.slice(before), ['1.png', '2.png', 'board.webp'].map((name) => `https://cdn.invalid/attachments/${on}/${name}`), 'the pictures come from the panel');
    pingsOnly(post[0], null, 'the vote');
    assert.ok(said(panel()).includes(`/${post[0].id}`));
    assert.deepStrictEqual(state().drafts, []);
    await say('ben', '!picvote cancel real', ADMIN);
});

test('a panel that 3.47.0 drew: what its menu did not offer is not switched off by using it', async () => {
    const on = (await say('ben', '!picvote new', { ...ADMIN, files: pictures(2) })).reply.id, id = `pv:${state().drafts[0].id}:options`;
    const menu = [...nodes(answered.find((m) => m.id === on).payload.components)].find((c) => c.custom_id === id);
    menu.max_values = 2;
    assert.deepStrictEqual(menu.options.splice(2).map((o) => o.value), ['dms', 'call', 'names']);
    await press('ben', id, { on, ...ADMIN, kind: 'menu', values: ['other', 'hide'] });
    assert.deepStrictEqual([state().drafts[0].hideNumbers, 'dms' in state().drafts[0], 'lastCall' in state().drafts[0], 'names' in state().drafts[0]], [true, false, false, false]);
    await press('ben', id, { on, ...ADMIN, kind: 'menu', values: ['other', 'hide'] });
    assert.deepStrictEqual([state().drafts[0].dms, state().drafts[0].lastCall], [false, false], 'the panel has been drawn again, with all of them');
    await press('ben', id.replace('options', 'drop'), { on, ...ADMIN });
});

test('private messages, through the real discord.js: the vote, a change, the switch pressed where there is no server and no member, the result', async () => {
    const [eve, sam] = ['555000111222333444', '555000111222333555'];
    await say('ben', START, { ...ADMIN, files: pictures(2) });
    const id = open().id, chat = (who) => inPrivate.filter((m) => m.channel_id === `880${who}` && JSON.stringify(m).includes(open() ? open().messageId : state().past.at(-1).resultId));
    await press(eve, `pv:${id}:0`); await press(sam, `pv:${id}:1`);
    await until('both have their message', () => chat(eve).length && chat(sam).length && Object.values(open().letters).every((l) => l.messageId));
    assert.ok(client.channels.cache.get(`880${eve}`) instanceof DMChannel);
    const first = wire.filter((x) => x.route === `/channels/880${eve}/messages`).at(-1).body;
    assert.deepStrictEqual([first.enforce_nonce, first.allowed_mentions.parse, first.nonce.length], [true, [], 25]);
    assert.match(first.embeds[0].description, /You voted for \*\*Red\*\*/);
    await press(eve, `pv:${id}:1`);
    await until('the message is changed', () => /\*\*Blue\*\*/.test(chat(eve)[0].embeds[0].description));
    assert.strictEqual(chat(eve).length, 1);

    // What Discord sends for a button in a private chat, turned into an interaction by discord.js, and through every listener.
    const raw = chat(eve)[0];
    const i = new ButtonInteraction(client, {
        id: '990', application_id: '1', type: 3, token: 'tok', version: 1, channel: { id: raw.channel_id, type: 1 }, channel_id: raw.channel_id, message: raw, app_permissions: '0', attachment_size_limit: 1, entitlements: [], authorizing_integration_owners: {},
        user: { id: eve, username: 'eve', discriminator: '0', avatar: null }, data: { component_type: 2, custom_id: raw.components[0].components[1].custom_id },
    });
    assert.deepStrictEqual([i.member, i.guild, i.guildId, i.inGuild()], [null, null, null, false]);
    for (const fn of client.listeners('interactionCreate')) await fn(i);
    assert.deepStrictEqual(state().quiet, [eve]);
    const answer = wire.at(-1);
    assert.deepStrictEqual([answer.route, answer.body.type], ['/interactions/990/tok/callback', 7], 'it changes the message, instead of writing another one');
    assert.deepStrictEqual(answer.body.data.components[0].components.map((c) => c.label), ['See the vote', 'Turn them back on']);

    await say('ben', '!picvote close real', ADMIN);
    await until('the results are out', () => !state().mailings.length);
    assert.deepStrictEqual([chat(eve).length, chat(sam).length], [0, 1]);
    const result = wire.filter((x) => x.route === `/channels/880${sam}/messages`).at(-1);
    assert.match(result.body.embeds[0].title, /Blue wins/);
    assert.deepStrictEqual([result.files.length, result.files[0].name, result.body.embeds[0].image.url], [1, '2.png', 'attachment://2.png']);
    await until('the line is there', () => sent.some((p) => p.to === DEBUG && /result sent to 1 of 2 voters\. 1 takes no messages\./.test(p.content)));
    assert.ok(!sent.some((p) => p.to === DEBUG && p.content.includes('555000')), 'no names');

    // The same switch under a result, where only the buttons may change. After a restart discord.js has never heard of this private chat.
    const late = chat(sam)[0], before = wire.length;
    client.channels.cache.delete(late.channel_id);
    client.actions.InteractionCreate.handle({ id: '991', application_id: '1', type: 3, token: 'tok', version: 1, channel: { id: late.channel_id, type: 1 }, channel_id: late.channel_id, message: late, app_permissions: '0', attachment_size_limit: 1, entitlements: [], authorizing_integration_owners: {}, user: { id: sam, username: 'sam', discriminator: '0', avatar: null }, data: { component_type: 2, custom_id: 'pv:dm:off' } });
    await until('the press is answered', () => wire.length > before);
    assert.ok(!client.channels.cache.has(late.channel_id));
    const { data } = wire.at(-1).body;
    assert.deepStrictEqual([data.embeds, data.content, data.attachments], [undefined, undefined, undefined]);
    assert.deepStrictEqual(data.components[0].components.map((c) => c.label), ['See the result', 'Turn them back on']);
    assert.deepStrictEqual(state().quiet, [eve, sam]);

    // And under the message about the vote, which is over by now. Its words can change, because it has no picture.
    client.actions.InteractionCreate.handle({ id: '992', application_id: '1', type: 3, token: 'tok', version: 1, channel: { id: raw.channel_id, type: 1 }, channel_id: raw.channel_id, message: raw, app_permissions: '0', attachment_size_limit: 1, entitlements: [], authorizing_integration_owners: {}, user: { id: eve, username: 'eve', discriminator: '0', avatar: null }, data: { component_type: 2, custom_id: 'pv:dm:on' } });
    await until('the press is answered', () => /\/992\//.test(wire.at(-1).route));
    const [words] = wire.at(-1).body.data.embeds;
    assert.deepStrictEqual([words.title, words.color], [raw.embeds[0].title, raw.embeds[0].color]);
    assert.match(words.description, /^You voted for \*\*Blue\*\*\.\n.*\. Vote messages are on again\.\n💜 Thanks for voting!$/);
    assert.deepStrictEqual(state().quiet, [sam]);
});

test('an official changes the open vote: the panel, its menu and its box, through the real listener; a member cannot', async () => {
    await say('ben', START, { ...ADMIN, files: pictures(2) });
    const { id, closesAt } = open();
    assert.match(said((await say('mia', '!picvote edit', MOD)).reply), DENIED);
    const { reply } = await say('ben', '!picvote edit', ADMIN), on = reply.id;
    assert.deepStrictEqual([...nodes(body(reply).components)].filter((c) => c.custom_id).map((c) => c.custom_id), [`pv:${id}:reword`, `pv:${id}:more:0`]);
    pingsOnly(reply, 'ben', 'the panel');
    for (const held of [MEMBER, MOD]) for (const [what, options] of [['reword', {}], ['more:0', { kind: 'menu', values: ['1'] }], ['rewords:0', { kind: 'modal', text: { question: 'X', choices: 'A\nB' } }]]) {
        const i = await press('ana', `pv:${id}:${what}`, { on, ...options, ...held });
        assert.deepStrictEqual([i.modals.length, i.updates.length, i.replies.length, i.replies[0].flags], [0, 0, 1, ONLY_YOU], what);
        assert.match(said(i.replies[0]), /Only officials/);
    }
    assert.deepStrictEqual([open().closesAt, open().question], [closesAt, 'Which banner next?']);
    sent.length = 0;
    const more = await press('ben', `pv:${id}:more:0`, { on, ...ADMIN, kind: 'menu', values: ['2'] });
    assert.deepStrictEqual([more.updates.length, open().closesAt - closesAt], [1, 2 * 86400000]);
    const box = (await press('ben', `pv:${id}:reword`, { on, ...ADMIN })).modals[0];
    await press('ben', box.custom_id, { on, ...ADMIN, kind: 'modal', text: { question: 'Which banner now?', choices: 'Dark red\nBlue' } });
    assert.deepStrictEqual([open().question, open().choices], ['Which banner now?', ['Dark red', 'Blue']]);
    const lines = sent.filter((p) => p.to === DEBUG);
    assert.strictEqual(lines.length, 2);
    assert.match(lines[1].content, /<@ben>[^]*“Which banner next\?” → “Which banner now\?”[^]*“Red” → “Dark red”/);
    for (const p of lines) pingsOnly(p, '', 'the line in the log');
    await until('the post has the new words', () => /Which banner now/.test(said(posted.find((m) => m.id === open().messageId).payload)));
    await say('ben', '!picvote cancel real', ADMIN);
});

test('a tie: the officials are asked in their channel, a member cannot press the button, an official starts the run-off', async () => {
    await say('ben', START, { ...ADMIN, files: pictures(2) });
    const first = open();
    await press('eve', `pv:${first.id}:0`); await press('sam', `pv:${first.id}:1`);
    await say('ben', '!picvote close real', ADMIN);
    await until('the officials are asked', () => sent.some((p) => p.to === ROUNDTABLE));
    const ask = sent.find((p) => p.to === ROUNDTABLE), [button] = buttons(ask);
    assert.match(said(ask), /Red and Blue have 1 vote each/);
    pingsOnly(ask, '', 'the question to the officials');
    assert.strictEqual(button.label, 'Vote again (2 days)');
    for (const held of [MEMBER, MOD]) assert.match(said((await press('eve', button.custom_id, { on: ask.id, channel: ROUNDTABLE, ...held })).replies[0]), /Only officials/);
    assert.strictEqual(open(), undefined);
    const i = await press('ben', button.custom_id, { on: ask.id, channel: ROUNDTABLE, ...ADMIN });
    assert.deepStrictEqual([open().question, open().choices, open().runoffOf, i.replies.length], ['Run-off: Which banner next?', ['Red', 'Blue'], first.id, 1]);
    await until('its message leads to the run-off', () => { const p = posted.find((m) => m.id === ask.id).payload; return !buttons(p).length && said(p).includes(open().messageId); });
    await until('and the result does', () => said(posted.find((m) => m.id === state().past.at(-1).resultId).payload).includes(open().messageId));
    await say('ben', '!picvote cancel real', ADMIN);
    await until('and no longer once it is cancelled', () => !/second vote/.test(said(posted.find((m) => m.id === state().past.at(-1).resultId).payload)));
});

test('a vote that shows who voted for what: the option in the panel, the button before and after voting, and under the result, through the real listener', async () => {
    const on = (await say('ben', '!picvote new Which frame? | Oak | Steel', { ...ADMIN, files: pictures(2) })).reply.id, { id } = state().drafts[0];
    await press('ben', `pv:${id}:options`, { on, ...ADMIN, kind: 'menu', values: ['other', 'names'] });
    await press('ben', `pv:${id}:start`, { on, ...ADMIN });
    assert.deepStrictEqual([open().id, open().names], [id, true]);
    const post = posted.find((m) => m.id === open().messageId).payload;
    assert.ok(buttons(post).some((b) => b.custom_id === `pv:${id}:who`) && said(post).includes('Everybody who votes here can see who voted for what.'));
    const ask = async (userId, held = MEMBER) => { const i = await press(userId, `pv:${id}:who`, held); assert.deepStrictEqual([i.replies.length, i.replies[0].flags], [1, ONLY_YOU]); pingsOnly(i.replies[0], '', 'the answer'); return said(i.replies[0]); };
    await press('eve', `pv:${id}:0`); await press('sam', `pv:${id}:1`); await press('sam', `pv:${id}:0`);
    assert.deepStrictEqual([await ask('zoe'), await ask('ben', ADMIN)], Array(2).fill('Vote first, then you can see it.'), 'officials have to vote as well');
    assert.match(await ask('eve'), /Oak · 2 votes\n<@eve>, <@sam>\nSteel · 0 votes\nNobody yet/);
    await say('ben', '!picvote close real', ADMIN);
    assert.ok(buttons(posted.find((m) => m.id === state().past.at(-1).resultId).payload).some((b) => b.custom_id === `pv:${id}:who`));
    assert.match(await ask('zoe'), /Oak · 2 votes\n<@eve>, <@sam>\nSteel · 0 votes\nNobody\n/);
    const { reply } = await say('zoe', '!picvote history 1', { channel: GENERAL });
    assert.ok(said(reply).includes('**Oak:** <@eve>, <@sam>'));
    pingsOnly(reply, 'zoe', 'history');
    assert.deepStrictEqual(state().past.map((p) => 'who' in p).filter(Boolean).length, 1, 'of the other votes nothing of it is kept');
});

test('the last call goes where the daily reset goes, and the officials are asked where sendToOfficials() writes', () => {
    assert.strictEqual(wiring.generalId(), RESET);
    assert.deepStrictEqual(wiring.officialIds(), [ROUNDTABLE, DEBUG]);
});

test('!help names it for members and admins, and still fits in an embed', async () => {
    for (const [who, options] of [['ana', MEMBER], ['mia', MOD], ['ben', ADMIN], ['owner', ADMIN]]) {
        const help = (await say(who, '!help', options)).reply.embeds[0].data.description;
        for (const part of ['!picvote history', '!picvote new', '!picvote edit', '!picvote hide']) assert.ok(help.includes(part), `${who}: ${part}`);
        assert.match(help, /`!picvote start [^`]*` \+ pictures — Post one right away/, `${who}: start is no setup`);
        assert.ok(help.length <= 4096, `${who}: ${help.length} characters`);
    }
});

test('the vote only ever writes its own state file, never the knowledge base or the hero vote', () => {
    assert.deepStrictEqual(Object.keys(saved).filter((name) => /vote|knowledge/.test(name)), ['picture-vote']);
    assert.deepStrictEqual(Object.keys(state()).sort(), ['drafts', 'fixes', 'mailings', 'offers', 'open', 'past', 'quiet']);
});

test('nothing but the picture downloads touched the network', () => {
    assert.ok(fetched.length >= 4 && fetched.every((url) => url.startsWith('https://cdn.invalid/attachments/')), JSON.stringify(fetched));
});

(async () => {
    let passed = 0;
    console.log = quiet.log;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
    }
    console.log(`\n${passed}/${tests.length} passed`);
    process.exit(process.exitCode || 0);                // the health server and the vote's edit timers keep running otherwise
})();
