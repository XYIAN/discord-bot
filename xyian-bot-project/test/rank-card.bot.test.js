'use strict';

// Drives the REAL bot.js for the rank card: `!rank` and the post about a new rank. Run:
//   node xyian-bot-project/test/rank-card.bot.test.js
//
// The login is a no-op, state lives in memory, and channels record what is sent to them. The first test draws for real, in the
// process the bot starts for it. In the others the drawing is a stand-in, so that a test can say how it ends.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const sharp = require('sharp');
const { Client, Collection } = require('discord.js');
const stateStore = require('../lib/state-store');
const A = require('../lib/achievements');
const apart = require('../lib/draw-apart');
const { FILE, LIMITS } = require('../lib/rank-card');

const DEBUG = '1424329611969433703', FEED = '1547116531161497600', GENERAL = 'general-id', DAB = '1540418122996121720';
const V2 = 1 << 15, AVATAR = 'https://cdn.discordapp.com/avatars/1/a.webp';
const store = A.rebuild(null, { community: { channels: { exclude: [] } } }, [], '2026-12-22T00:00:00Z');
A.ensureUser(store, 'community', 'eve', 'eve_name');
const community = store.tracks.community.users;
/** Who is forgotten. bot.js keeps this very object, so a test can put somebody on the list at any moment. */
const forgotten = {};
require('../lib/forget-member').readList = (list) => list;
stateStore.saveState = () => true;
stateStore.loadState = (name, defaults) => ({ achievements: store, forgotten }[name] || defaults);

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const real = {}, said = [];
for (const k of ['log', 'warn', 'error']) { real[k] = console[k]; console[k] = (...a) => said.push(`${k}: ${a.join(' ')}`); }
require('../lib/home-server').id = 'g';                 // the server these tests play in
const drawForReal = apart.drawApart, drawn = [];
/** What the stand-in does. It gets the task that the drawing would get. */
let drawing;
let cards = 0;
const fine = async () => Buffer.from(`card ${++cards}`);
apart.drawApart = (options) => { drawn.push(options.task); return drawing(options); };
let avatarOf;
const loaded = [];
global.fetch = async (url) => { loaded.push(String(url)); if (!String(url).startsWith(AVATAR)) throw new Error(`fetch of ${url} in a test`); return new Response(await avatarOf()); };
require('../bot.js');

// ── a small Discord ─────────────────────────────────────────────────────────

const sent = [];
const payload = (p) => (typeof p === 'string' ? { content: p } : p);
/** A file is refused: with the right missing (`right`), or with this error from Discord. */
let refuses = null;
const channelNamed = (id, name) => ({
    id, name, type: 0, isThread: () => false, sendTyping: async () => {}, permissionsFor: () => ({ has: (what) => !(refuses === 'right' && what === 'AttachFiles') }),
    send: async (p) => { mayPost(p); sent.push({ to: id, ...payload(p) }); return { id: 'sent', react: async () => {} }; },
});
function mayPost(p) { if (p.files && refuses && refuses !== 'right') throw Object.assign(new Error('refused'), refuses); }
const channels = Object.fromEntries([[DEBUG, 'debug-logs'], [FEED, 'achievements'], [GENERAL, 'general'], [DAB, 'dab-corner']].map(([id, name]) => [id, channelNamed(id, name)]));
client.channels.fetch = async (id) => { if (!channels[id]) throw new Error('Unknown Channel'); return channels[id]; };
client.user = { id: 'elder', username: 'elder', bot: true };
const roleNames = ['Arch Tactician', 'Arch Veteran', 'Member of the Month'];
const roles = new Collection(roleNames.map((name) => [name, { id: name, name }]));
const members = {};
function member(id, displayName, { msgs = null, held = [], unlocked = [] } = {}) {
    const cache = new Collection(held.map((name) => [name, roles.get(name)]));
    const avatar = (where) => (o = {}) => `${AVATAR}?of=${id}&${where}&size=${o.size}&kind=${o.extension}&still=${o.forceStatic}`;
    const user = { id, username: `${id}_name`, displayName: `${id} everywhere`, bot: false, send: async (p) => { sent.push({ to: `dm:${id}`, ...p }); }, displayAvatarURL: avatar('everywhere') };
    members[id] = { id, displayName, user, displayAvatarURL: avatar('here'), roles: { cache, add: async (r) => { cache.set(r.id, r); } }, permissions: { has: () => false } };
    if (msgs !== null) { delete community[id]; Object.assign(A.ensureUser(store, 'community', id, `${id}_name`), { msgs, unlocked: Object.fromEntries(['first-words', ...unlocked].map((k) => [k, 'x'])) }); }
    return members[id];
}
/** How long Discord takes to say who a member is. */
let lookup = 0;
const guild = { id: 'g', channels: { cache: new Collection(), fetch: async () => null }, members: { fetch: async (id) => { if (lookup) await new Promise((done) => setTimeout(done, lookup)); if (!members[id]) throw new Error('Unknown Member'); return members[id]; } }, roles: { cache: roles } };
client.guilds.cache.set('g', guild);
let t = Date.parse('2026-12-24T20:00:00Z'), id = 1;
async function say(from, text, { channel = GENERAL, tagged = [], wait = true } = {}) {
    sent.length = drawn.length = said.length = 0;
    t += 61000;
    const message = {
        id: String(id++), author: members[from].user, member: members[from], guild, guildId: 'g', channel: channels[channel], content: text,
        createdTimestamp: t, webhookId: null, system: false, partial: false, reference: null, attachments: new Collection(), embeds: [], reactions: { cache: new Collection() },
        mentions: { repliedUser: null, users: new Collection(tagged.map((u) => [u.id, u.user || u])), members: new Collection() },
        reply: async (p) => { mayPost(p); sent.push({ to: channel, reply: true, ...payload(p) }); return { id: 'r', react: async () => {} }; },
    };
    for (const fn of client.listeners('messageCreate')) await fn(message);
    if (wait) for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));       // the bot does not wait for the post about a new rank
    return sent.slice();
}
const replyOf = (posts) => { const mine = posts.filter((p) => p.reply); assert.strictEqual(mine.length, 1, JSON.stringify(posts)); return mine[0]; };
const wordsOf = (post) => post.components.find((c) => c.type === 10).content;
const failures = () => said.filter((l) => /^error: 🖼️/.test(l));
/** `!rank` of somebody whose rank is told in words only. */
function inWords(post, title) {
    assert.ok(!post.flags && !post.files && !post.components, JSON.stringify(post));
    const e = post.embeds[0].toJSON();
    assert.strictEqual(e.title, title);
    assert.ok(!e.image);
    return e.description;
}

const tests = [];
const test = (name, fn) => tests.push([name, (...a) => { drawing = fine; refuses = null; lookup = 0; avatarOf = async () => Buffer.from('face'); for (const k of Object.keys(forgotten)) delete forgotten[k]; return fn(...a); }]);

test('!rank, drawn for real: one picture, then who it is and only what is not on the card', async () => {
    drawing = drawForReal;
    avatarOf = () => sharp({ create: { width: 512, height: 512, channels: 3, background: { r: 230, g: 30, b: 30 } } }).webp().toBuffer();
    member('ana', 'Lady Rowan', { msgs: 1851, held: ['Arch Veteran'], unlocked: ['tier:Arch Tactician', 'tier:Arch Veteran'] }); member('zoe', 'Zoe', { msgs: 9000, unlocked: ['tier:Arch Warlord'] });
    const post = replyOf(await say('ana', '!rank'));
    assert.strictEqual(post.flags, V2);
    assert.deepStrictEqual(post.components.map((c) => c.type), [12, 10]);
    assert.deepStrictEqual(post.components[0], { type: 12, items: [{ media: { url: `attachment://${FILE}` } }] });
    assert.strictEqual(wordsOf(post), '🏅 <@ana> is **Arch Veteran**\n🎓 Contribution rank: **none yet** (0 approved suggestions)\n🙏 Thank-you points: **0**\n🔓 Perks: 🎉 `!cheer @user [why]` 🔦 `!spotlight @user` 🤖 `!invite-ai @user`\n-# You get points for writing in our channels, one a minute at most. See your badges: `/badges`');
    assert.deepStrictEqual(post.allowedMentions, { parse: [] });
    assert.deepStrictEqual(loaded, [`${AVATAR}?of=ana&here&size=512&kind=webp&still=true`], 'the one they have in this server, small and without movement');
    const { card } = drawn[0], { width, height, format } = await sharp(post.files[0].attachment).metadata();
    assert.deepStrictEqual([format, width, height], ['webp', 1200, 675]);
    const [red, green] = await sharp(await sharp(post.files[0].attachment).extract({ left: 212, top: 232, width: 40, height: 40 }).toBuffer()).resize(1, 1).raw().toBuffer();
    assert.ok(red > 180 && green < 80, 'their own avatar is on it');
    assert.deepStrictEqual([card.name, card.rank, card.points, card.next, card.place, card.month], ['Lady Rowan', 'Arch Veteran', ['1,851', '/ 5,000 points'], '3,149 more to Arch Warlord', ['#2', 'of 2'], false], 'and a command is no message that counts');
    assert.deepStrictEqual(failures(), []);
});
test('!rank @somebody shows theirs, and Member of the Month is on the card and in the words', async () => {
    member('ben', 'Ben', { msgs: 20, held: ['Member of the Month'] });
    const post = replyOf(await say('ana', '!rank', { tagged: [members.ben] }));
    assert.match(wordsOf(post), /^🏅 <@ben> is \*\*ArchAddict\*\* and \*\*Member of the Month\*\*\n/);
    assert.deepStrictEqual([drawn[0].card.name, drawn[0].card.month, drawn[0].card.points[0]], ['Ben', true, '20']);
});
test('somebody who left the server, or never wrote: the name of the account, and zeros', async () => {
    const gone = { id: 'gone', username: 'gone_name', displayName: 'Gone Friend', displayAvatarURL: () => `${AVATAR}?of=gone` };
    const post = replyOf(await say('ana', '!rank', { tagged: [gone] }));
    assert.match(wordsOf(post), /^🏅 <@gone> is \*\*ArchAddict\*\*\n/);
    assert.deepStrictEqual([drawn[0].card.name, drawn[0].card.points, drawn[0].card.place], ['Gone Friend', ['0', '/ 100 points'], ['', 'none yet']]);
});
test('in #dab-corner the card and the words leave out everything about thanks', async () => {
    const all = (await say('ana', '!rank'), drawn[0].card.badges[1]), post = replyOf(await say('ana', '!rank', { channel: DAB }));
    assert.doesNotMatch(wordsOf(post), /thank/i);
    assert.strictEqual(Number(all.slice(3)) - Number(drawn[0].card.badges[1].slice(3)), 6);
});
test('asked again: the same picture. After one more point: a new one', async () => {
    await say('ana', '!rank');
    const first = replyOf(await say('ana', '!rank'));
    assert.strictEqual(drawn.length, 0, 'kept');
    community.ana.msgs++;
    const next = replyOf(await say('ana', '!rank'));
    assert.strictEqual(drawn.length, 1);
    assert.notStrictEqual(String(first.files[0].attachment), String(next.files[0].attachment));
});
test('no picture: the answer as it always was, and one line in the log', async () => {
    member('cal', 'Cal', { msgs: 187, unlocked: ['tier:Arch Tactician'] });
    drawing = async () => { throw new Error('no paint'); };
    const post = replyOf(await say('cal', '!rank'));
    const text = inWords(post, '🏅 cal_name — Arch Tactician');
    assert.match(text, /^\*\*187\*\* community points \(messages across the server, 1\/min\)\n█+░+ 187\/300 → next: \*\*Arch Veteran\*\* \(113 to go\)\n\n🎓 Contribution: \*\*none yet\*\* \(0 approved suggestions\)\n🙏 Thank-you points: [^\n]*\n\n🏆 Badges: \*\*1\/\d+\*\*/);
    assert.deepStrictEqual(failures(), ['error: 🖼️ No rank card for cal_name, so only the words: no paint']);
});
test('a drawing that takes too long: the words come after about 4 seconds', async () => {
    drawing = ({ ms }) => new Promise((_, no) => setTimeout(() => no(new Error('ended')), ms + 300));
    member('dee', 'Dee', { msgs: 3 });
    const start = Date.now(), post = replyOf(await say('dee', '!rank'));
    inWords(post, '🏅 dee_name — ArchAddict');
    assert.ok(Date.now() - start > 3500 && Date.now() - start < 5000, `${Date.now() - start} ms`);
    assert.match(failures()[0], /took longer than 4 seconds/);
});
test('Discord is slow to say who it is: that is part of the 4 seconds, and the drawing only gets the rest', async () => {
    const { ms } = LIMITS, timed = async (who) => { const start = Date.now(), post = replyOf(await say('ana', '!rank', { tagged: [members[who]] })); return [post, Date.now() - start]; };
    member('kai', 'Kai', { msgs: 3 }); member('lou', 'Lou', { msgs: 3 });
    LIMITS.ms = 1500;
    try {
        lookup = 4000;
        const [post, took] = await timed('kai');
        inWords(post, '🏅 kai_name — ArchAddict');
        assert.ok(took < 3500, `${took} ms`);
        assert.deepStrictEqual([drawn.length, failures().length], [0, 1]);
        lookup = 800; drawing = () => new Promise((done) => setTimeout(() => done(Buffer.from('late')), 1000));
        const [late] = await timed('lou');
        inWords(late, '🏅 lou_name — ArchAddict');
        assert.strictEqual(drawn.length, 1);
        await new Promise((done) => setTimeout(done, 500));                      // so that this drawing is over
    } finally { LIMITS.ms = ms; }
});
test('Discord refuses the answer with the card: the words, once, and one line in the log', async () => {
    member('mia', 'Mia', { msgs: 3 });
    for (const status of [400, 403, 413]) {
        refuses = { status };
        inWords(replyOf(await say('mia', '!rank')), '🏅 mia_name — ArchAddict');
        assert.deepStrictEqual(failures(), ['error: 🖼️ Discord refused the rank card for mia_name, so only the words: refused']);
    }
    refuses = { status: 413 };
    inWords(replyOf(await say('ana', '!level', { tagged: [members.mia] })), '🏅 mia_name — ArchAddict');
});
test('any other error: nobody knows whether the answer is there, so there is no second one', async () => {
    for (const error of [{ status: 500 }, { status: 503 }, { code: 'ECONNRESET' }, { name: 'AbortError', code: 20 }]) {
        refuses = error;
        await assert.rejects(say('mia', '!rank'), /refused/);
        assert.deepStrictEqual(sent, [], JSON.stringify(error));
    }
});
test('where the bot may not send files nothing is drawn, and that is no error', async () => {
    refuses = 'right';
    inWords(replyOf(await say('cal', '!rank')), '🏅 cal_name — Arch Tactician');
    assert.deepStrictEqual([drawn.length, failures().length], [0, 0]);
});
test('whoever is forgotten has no card, also when that is typed while it is drawn', async () => {
    member('ned', 'Ned', { msgs: 3 }); forgotten.ned = { at: 'x', names: [] };
    const before = loaded.length;
    assert.ok(!replyOf(await say('ana', '!rank', { tagged: [members.ned] })).files);
    assert.deepStrictEqual([drawn.length, loaded.length - before], [0, 0], 'their name and avatar are not used at all');
    drawing = async () => { forgotten.cal = { at: 'x', names: [] }; return Buffer.from('late'); };
    assert.ok(!replyOf(await say('ana', '!rank', { tagged: [members.cal] })).files);
    assert.strictEqual(drawn.length, 1);
    assert.ok(!replyOf(await say('ana', '!rank', { tagged: [members.cal] })).files);
    assert.strictEqual(drawn.length, 0);
});
test('!forget knows about a card that is kept', async () => {
    const eva = '9'.repeat(18);
    member(eva, 'Eva', { msgs: 5 }); delete community[eva];
    client.users.fetch = async (who) => members[who].user;
    member('owner', 'Owner');
    const look = async () => (await say('owner', `!forget <@${eva}>`, { channel: DEBUG })).map((p) => p.content).join('\n');
    assert.doesNotMatch(await look(), /Until the next restart/);
    await say('ana', '!rank', { tagged: [members[eva]] });
    assert.match(await look(), /Until the next restart/);
});
test('a new rank: the post in #achievements has the new card, the private message stays in words', async () => {
    member('eve', 'Eve', { msgs: 99 });
    const posts = await say('eve', 'number one hundred');
    const [post, ...more] = posts.filter((p) => p.to === FEED);
    assert.strictEqual(more.length, 0);
    const e = post.embeds[0].toJSON();
    assert.strictEqual(e.title, '🏆 Rank up!');
    assert.match(e.description, /^<@eve>\n\S+ Promoted to \*\*Arch Tactician\*\*/);
    assert.strictEqual(e.image.url, `attachment://${FILE}`);
    assert.deepStrictEqual(post.files.map((f) => f.name), [FILE]);
    assert.deepStrictEqual([drawn.length, drawn[0].card.rank, drawn[0].card.points[0], drawn[0].card.next], [1, 'Arch Tactician', '100', '200 more to Arch Veteran'], 'the card is the new one');
    assert.ok(members.eve.roles.cache.has('Arch Tactician'));
    const dm = posts.find((p) => p.to === 'dm:eve');
    assert.ok(dm && !dm.files && !dm.embeds[0].toJSON().image);
});
test('the bot goes on with the message while the new card is drawn: it can be a question to the AI', async () => {
    member('kim', 'Kim', { msgs: 99 });
    let finish; drawing = () => new Promise((done) => { finish = () => done(Buffer.from('late')); });
    const posts = await say('kim', 'one hundred', { wait: false });              // comes back although nothing is drawn yet
    assert.deepStrictEqual(posts.filter((p) => p.to === FEED), []);
    for (let i = 0; i < 200 && !finish; i++) await new Promise((r) => setTimeout(r, 1));
    finish(); await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(sent.filter((p) => p.to === FEED).length, 1, 'and then it is there');
});
test('a badge without a rank has no card', async () => {
    member('fay', 'Fay'); delete community.fay;
    const post = (await say('fay', 'hello')).find((p) => p.to === FEED);
    assert.strictEqual(post.embeds[0].toJSON().title, '🏆 Achievement unlocked');
    assert.ok(!post.files && !post.embeds[0].toJSON().image);
    assert.strictEqual(drawn.length, 0);
});
test('a new rank without a picture, or refused with it: the post is there in words, once', async () => {
    const plain = (posts) => { const mine = posts.filter((p) => p.to === FEED); assert.strictEqual(mine.length, 1); assert.ok(!mine[0].files && !mine[0].embeds[0].toJSON().image); assert.match(mine[0].embeds[0].toJSON().title, /Rank up/); };
    member('gil', 'Gil', { msgs: 99 }); drawing = async () => { throw new Error('no paint'); };
    plain(await say('gil', 'one hundred'));
    drawing = fine; refuses = { status: 413 }; member('hal', 'Hal', { msgs: 99 });
    plain(await say('hal', 'one hundred'));
    assert.deepStrictEqual(failures(), ['error: 🖼️ Discord refused the rank card for hal_name, so only the words: refused']);
    refuses = { status: 500 }; member('ivy', 'Ivy', { msgs: 99 });
    assert.deepStrictEqual((await say('ivy', 'one hundred')).filter((p) => p.to === FEED), [], 'nobody knows whether that one arrived, so not a second time');
    assert.ok(said.some((l) => /^error: ❌ Achievement announce failed/.test(l)));
});
test('forgotten while the card for a new rank is drawn: no post and no message', async () => {
    member('jan', 'Jan', { msgs: 99 });
    drawing = async () => { forgotten.jan = { at: 'x', names: [] }; return Buffer.from('late'); };
    assert.deepStrictEqual((await say('jan', 'one hundred')).filter((p) => p.to === FEED || p.to === 'dm:jan'), []);
});

(async () => {
    let passed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; real.log(`  ✓ ${name}`); }
        catch (e) { real.error(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; }
    }
    real.log(`\n${passed}/${tests.length} passed`);
    process.exit(process.exitCode || 0);                // the health server and the timers keep running otherwise
})();
