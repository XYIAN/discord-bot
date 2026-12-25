'use strict';

// Drives the REAL message handler in bot.js for server records. Run:
//   node xyian-bot-project/test/server-records.bot.test.js
//
// Same set-up as thanks.bot.test.js: the login is a no-op, state lives in memory,
// and channels record what is sent to them. Everything between a member's message
// and channel.send() is the shipped code.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const { Client, Collection, PermissionsBitField } = require('discord.js');
const stateStore = require('../lib/state-store');
const A = require('../lib/achievements');
const { helpAbout } = require('./fixtures/help');

const DEBUG = '1424329611969433703', ROUNDTABLE = '1498069222801277038', FEED = '1547116531161497600', CLIPS = '1419944149410648116', GENERAL = 'general-id', RECRUIT = '1419944464608268410', ARCH_AI = '1424322391160393790', JUNGLE = '1487167728556052752', TOWER = '1487582846548971620';
const IMAGE = 'https://cdn.discordapp.com/attachments/1/2/shot.png?ex=soon';
const saved = {};
// As the volume looks after a restart in the middle of an approval: the ledger has it, the badge store does not.
const ledger = { version: 1, entries: [{ id: 1, type: 'jungle', value: 1800, userId: 'eve', username: 'eve_name', link: 'https://discord.com/channels/g/1/1', channelId: CLIPS, at: 1, status: 'approved', reviewedBy: 'off', reviewedByName: 'off_name', reviewedAt: 2 }] };
const store = A.rebuild(null, { community: { channels: { exclude: [] } } }, [], '2026-12-22T00:00:00Z');
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };
stateStore.loadState = (name, defaults) => ({ achievements: store, 'server-records': ledger }[name] || defaults);

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const quiet = {}; for (const k of ['log', 'warn']) { quiet[k] = console[k]; console[k] = () => {}; }
require('../lib/home-server').id = 'g';                 // the server these tests play in
require('../lib/draw-apart').drawApart = async () => { throw new Error('nothing is drawn in this test'); };     // so `!rank` answers in words. With its card: rank-card.bot.test.js
require('../bot.js');
for (const k of ['log', 'warn']) console[k] = quiet[k];
const healed = JSON.parse(JSON.stringify(saved.achievements || null));

// ── a small Discord ─────────────────────────────────────────────────────────

const sent = [];
const everyone = { id: 'g', name: '@everyone' };
const channelNamed = (id, name, seen = ['ViewChannel']) => ({ id, name, type: 0, isThread: () => false, permissionsFor: (who) => (who === everyone ? new PermissionsBitField(seen) : null), sendTyping: async () => {},
    send: async (payload) => { sent.push({ to: id, ...(typeof payload === 'string' ? { content: payload } : payload) }); return { id: 'sent' }; } });
const channels = { [DEBUG]: channelNamed(DEBUG, 'debug-logs'), [ROUNDTABLE]: channelNamed(ROUNDTABLE, 'leadership-roundtable'), [FEED]: channelNamed(FEED, 'achievements'), [CLIPS]: channelNamed(CLIPS, 'clips-and-highlights'), [GENERAL]: channelNamed(GENERAL, 'general'), [RECRUIT]: channelNamed(RECRUIT, 'guild-recruit'), [ARCH_AI]: channelNamed(ARCH_AI, 'arch-ai'), [JUNGLE]: channelNamed(JUNGLE, 'shackled-jungle', []) };
client.channels.fetch = async (id) => { if (!channels[id]) throw new Error('Unknown Channel'); return channels[id]; };

const aiRole = { id: 'r-ai', name: 'AI Enabled' }, modRole = { id: 'r-mod', name: 'Moderator' }, adminRole = { id: 'r-admin', name: 'XYIAN OFFICIAL' };
const members = {};
function member(id, held = []) {
    const user = { id, username: `${id}_name`, bot: false, send: async (p) => { sent.push({ to: `dm:${id}`, ...p }); }, displayAvatarURL: () => 'https://example.com/a.png' };
    members[id] = { id, displayName: id, user, roles: { cache: new Collection(held.map((r) => [r.id, r])), add: async () => {} }, permissions: { has: () => false } };
    return members[id];
}
client.users.fetch = async (id) => { if (!members[id]) throw new Error('Unknown User'); return members[id].user; };
const guild = { id: 'g', channels: { cache: new Collection(), fetch: async () => null }, members: { fetch: async (id) => { if (!members[id]) throw new Error('Unknown Member'); return members[id]; } }, roles: { cache: new Collection(), everyone } };
let id = 100;
async function say(from, text, { image = false, channel = CLIPS, dm = false } = {}) {
    const mid = String(id++);
    const m = {
        id: mid, author: members[from].user, member: dm ? null : members[from], guild: dm ? null : guild, guildId: dm ? null : 'g', channel: dm ? { ...channelNamed('dm', null), type: 1 } : channels[channel], content: text,
        url: `https://discord.com/channels/g/${channel}/${mid}`, createdTimestamp: Date.now(), webhookId: null, system: false, partial: false, reference: null,
        attachments: new Collection(image ? [['a', { url: IMAGE, name: 'shot.png', contentType: 'image/png' }]] : []), embeds: [], reactions: { cache: new Collection() },
        mentions: { repliedUser: null, users: new Collection(), members: new Collection() },
        reply: async (payload) => { sent.push({ to: 'reply', ...(typeof payload === 'string' ? { content: payload } : payload) }); return { id: 'r' }; },
    };
    sent.length = 0;
    for (const fn of client.listeners('messageCreate')) await fn(m);
    return sent.slice();
}
const answer = (posts) => { const r = posts.filter((p) => p.to === 'reply'); assert.strictEqual(r.length, 1, JSON.stringify(posts)); return r[0].content || r[0].embeds[0].description || r[0].embeds[0].data.description; };
const to = (posts, where) => posts.filter((p) => p.to === where);
const records = () => saved['server-records'].entries;
const badgesOf = (who) => Object.keys(((saved.achievements.tracks.records || { users: {} }).users[who] || { unlocked: {} }).unlocked);

for (const m of ['ana', 'ben', 'eve', 'owner']) member(m);
member('fay', [aiRole]); member('off', [modRole]); member('off2', [modRole]); member('chief', [adminRole]);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('at boot a badge missing from the store is worked out from the ledger, without a post', () => {
    assert.ok(healed && healed.tracks.records.users.eve.unlocked['record-holder']);
    assert.strictEqual(healed.tracks.records.users.eve.recordsHeld, 1);
});
test('missing type, value or image: one short reply, and officials hear nothing', async () => {
    const cases = [
        ['!record', /Send a server record[\s\S]*`tower`/, true], ['!record chapter 9.8m', /do not know that record type[\s\S]*`campaign200`/, true],
        ['!record tower', /Add your result after the type, like this: `!record tower 4120`/, true], ['!record campaign200 9.8', /could not read that as power.*`!record campaign200 9\.8m`/, true],
        ['!record tower 4,100', /Attach your screenshot to the same message and send `!record tower 4,100` again.*cleared floor number/, false],
    ];
    for (const [text, want, image] of cases) {
        const posts = await say('ana', text, { image });
        assert.match(answer(posts), want, text);
        assert.strictEqual(posts.length, 1, `${text}: ${JSON.stringify(posts)}`);
    }
    assert.strictEqual(saved['server-records'], undefined, 'nothing was stored');
});
test('a guild-only channel is refused before anything is saved, and the reply names a public one', async () => {
    const posts = await say('ana', '!record jungle 1900', { image: true, channel: JUNGLE });
    assert.match(answer(posts), new RegExp(`Not everyone can open this channel.*<#${TOWER}>`));
    assert.strictEqual(posts.length, 1, JSON.stringify(posts));
    assert.strictEqual(saved['server-records'], undefined, 'nothing was stored');
});
test('"record! tower 4120" in #arch-ai is told that nothing was sent, and goes no further', async () => {
    const posts = await say('fay', 'record! tower 4120', { image: true, channel: ARCH_AI });
    assert.match(answer(posts), /Nothing was sent[\s\S]*`!record tower 4120`/);
    assert.deepStrictEqual([to(posts, ROUNDTABLE), to(posts, DEBUG), saved['server-records']], [[], [], undefined], 'no official is asked and nothing is stored');
});
test('a submission goes to the channel suggestions use, with the message link and never the image address', async () => {
    const posts = await say('ana', '!record tower 4100 finally!', { image: true });
    assert.match(answer(posts), /Highest Sky Tower floor cleared\*\*: floor \*\*4,100\*\*\. Sent to the officials/);
    const [review] = to(posts, ROUNDTABLE);
    assert.deepStrictEqual(to(posts, DEBUG), []);
    assert.match(review.content, /Record R2[\s\S]*ana_name[\s\S]*Nobody holds this one yet[\s\S]*https:\/\/discord\.com\/channels\/g\/[\s\S]*`!approve R2` or `!reject R2 <reason>`/);
    assert.deepStrictEqual(review.allowedMentions, { parse: [] });
    assert.ok(!JSON.stringify(saved).includes('cdn.discordapp') && !JSON.stringify(posts).includes('cdn.discordapp'));
});
test('only the roles that review suggestions can review a record', async () => {
    for (const text of ['!approve R2', '!reject R2 no', '!records pending']) {
        const posts = await say('ben', text);
        assert.match(answer(posts), /needs \*\*Moderator\*\*/, text);
        assert.match(to(posts, DEBUG)[0].content, /Denied/);
    }
    assert.match(answer(await say('off', '!removerecord R1')), /needs \*\*XYIAN OFFICIAL\*\*, \*\*ProjectXY Official\*\* or \*\*Admin\*\*/, 'removing is for admins');
    assert.match(answer(await say('off', '!records pending')), /\*\*R2\*\*/);
});
test('a plain number is still a suggestion, never a record', async () => {
    assert.match(answer(await say('off', '!approve 2')), /No pending suggestion #2/);
    assert.match(answer(await say('off', '!reject 2 no')), /No pending suggestion #2/);
    assert.strictEqual(records().find((e) => e.id === 2).status, 'pending');
});
test('the approval: one announcement that pings only the holder and names the badge, one DM, no second post', async () => {
    const posts = await say('off', '!approve R2', { channel: ROUNDTABLE });
    const feed = to(posts, FEED);
    assert.strictEqual(feed.length, 1, JSON.stringify(posts));
    assert.strictEqual(feed[0].content, '<@ana>');
    assert.deepStrictEqual(feed[0].allowedMentions, { users: ['ana'] });
    assert.match(feed[0].embeds[0].description, /<@ana> holds \*\*Highest Sky Tower floor cleared\*\* with floor \*\*4,100\*\*\.\nIt is the first one on the board\.[\s\S]*New badge: \*\*Record Holder\*\*/);
    assert.strictEqual(to(posts, 'dm:ana').length, 1);
    assert.match(answer(posts), /R2 approved.*Announced in <#1547116531161497600>/);
    assert.deepStrictEqual(badgesOf('ana'), ['record-holder']);
});
test('what does not beat the record is told so at once, image or not', async () => {
    for (const image of [true, false]) {
        const posts = await say('ben', '!record tower 4100', { image });
        assert.match(answer(posts), /does not beat the record.*floor \*\*4,100\*\*, held by <@ana>\. You need a higher number; a tie does not count/);
        assert.strictEqual(posts.length, 1);
    }
});
test('the next holder: the announcement says what it beat, and pings only the new one', async () => {
    await say('ben', '!record sky tower 4,200', { image: true, channel: GENERAL });
    const posts = await say('off', '!approve r3');
    const [feed] = to(posts, FEED);
    assert.match(feed.embeds[0].description, /It beats floor \*\*4,100\*\* by <@ana>\./);
    assert.deepStrictEqual(feed.allowedMentions, { users: ['ben'] });
    assert.deepStrictEqual(badgesOf('ana'), ['record-holder'], 'having held it is enough');
});
test('an official cannot approve their own, and another one can', async () => {
    await say('off', '!record campaign200 9.8m', { image: true });
    assert.match(answer(await say('off', '!approve R4')), /cannot approve your own record/);
    assert.strictEqual(records().find((e) => e.id === 4).status, 'pending');
    assert.match(answer(await say('off2', '!approve R4')), /R4 approved/);
    assert.match(answer(await say('ben', '!record campaign200 9.9m', { image: true })), /You need a lower number/);
});
test('a rejection reaches the member by DM with the reason, and nothing is public', async () => {
    await say('ana', '!record tide 1.5t', { image: true });
    const posts = await say('off', '!reject R5 the damage is cut off');
    assert.match(to(posts, 'dm:ana')[0].content, /was not approved[\s\S]*\*\*1\.5T\*\* damage[\s\S]*the damage is cut off/);
    assert.deepStrictEqual(to(posts, FEED), []);
    assert.match(answer(posts), /R5 rejected\. Reason: the damage is cut off\nThey got a DM/);
});
test('!records lists every type, works in #general and in a DM, and shows past holders', async () => {
    const all = answer(await say('ana', '!records', { channel: GENERAL }));
    assert.match(all, /floor \*\*4,200\*\* · <@ben>/);
    assert.match(all, /Monster Invasion run\*\*\nNobody yet/);
    assert.strictEqual(answer(await say('ana', '!records', { dm: true })), all);
    assert.match(answer(await say('ana', '!records tower')), /^R3 · floor \*\*4,200\*\* · <@ben>[^\n]*\nR2 · floor \*\*4,100\*\* · <@ana>/);
    assert.match(answer(await say('ana', '!records nonsense')), /do not know that record type/);
});
test('the queue is not shown in #general, where !approve does not work', async () => {
    const reply = answer(await say('off', '!records pending', { channel: GENERAL }));
    assert.strictEqual(reply, `Use \`!records pending\` in another channel, for example <#${ARCH_AI}>. \`!approve\` and \`!reject\` do not work here.`);
    assert.deepStrictEqual(await say('off', '!approve R2', { channel: GENERAL }), [], 'why it says so');
    assert.match(answer(await say('off', '!records pending', { channel: ARCH_AI })), /Nothing is waiting|R\d/);
});
test('a line break after the command word is a space, in every channel', async () => {
    for (const channel of [GENERAL, CLIPS, ARCH_AI]) {
        assert.match(answer(await say('ana', '!record\ntower 4100', { image: true, channel })), /does not beat the record/, channel);
        assert.match(answer(await say('ana', '!records\ntower', { channel })), /R3 · floor/, channel);
    }
});
test('a submission needs the server, and "!records" typed with a screenshot is taken as one', async () => {
    assert.match(answer(await say('ana', '!record tide 1.6t', { dm: true, image: true })), /Post it in the server/);
    assert.match(answer(await say('ana', '!records tide 1.6t', { image: true })), /Sent to the officials/);
    assert.deepStrictEqual(await say('ana', '!record tide 1.7t', { image: true, channel: RECRUIT }), [], 'the recruit channel stays silent, as for every command');
});
test('THE REAL REBUILD keeps the badge, also for a record approved while it runs', async () => {
    guild.channels.cache.set(CLIPS, channels[CLIPS]);
    let once = false;
    channels[CLIPS].messages = { fetch: async () => { if (!once) { once = true; await say('ana', '!approve R6'); await say('off', '!approve R6'); sent.length = 0; } return new Collection(); } };
    await say('owner', '!achievements rebuild');
    const done = () => sent.find((p) => /Rebuild done/.test(p.content || ''));
    for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 5));
    assert.ok(done(), JSON.stringify(sent));
    assert.ok(once);
    assert.match(done().content, /Server Records.*Record Holder 4/);
    assert.notStrictEqual(saved.achievements.rebuiltAt, '2026-12-22T00:00:00Z', 'this is the rebuilt store');
    assert.strictEqual(saved.achievements.tracks.records.users.ana.recordsHeld, 2, 'tower before, tide during');
    for (const who of ['ana', 'ben', 'off', 'eve']) assert.deepStrictEqual(badgesOf(who), ['record-holder'], who);
});
test('removing a wrong record: the one before it is back, the badge it gave is gone, and it is logged', async () => {
    const posts = await say('chief', '!removerecord R3 edited picture');
    assert.match(answer(posts), /R3 removed.*The record is back at floor \*\*4,100\*\*, held by <@ana>\.\nBadge taken back: 🏁 \*\*Record Holder\*\*/);
    assert.deepStrictEqual(to(posts, ROUNDTABLE), [], 'nobody has to act on it');
    assert.match(to(posts, DEBUG)[0].content, /By chief_name \(chief\)\. Reason: edited picture/);
    assert.deepStrictEqual(badgesOf('ben'), []);
    assert.deepStrictEqual(badgesOf('ana'), ['record-holder']);
    assert.match(answer(await say('chief', '!removerecord 2')), /Usage: `!removerecord R5/);
    assert.match(answer(await say('chief', '!removerecord R3')), /not an approved record/);
    assert.strictEqual(records().length, 6, 'the ledger keeps them all');
});
test('!rank, !achievements and !help know about records', async () => {
    assert.match(answer(await say('ana', '!rank')), /🏁 Server Records: 2 record types held · 1\/3 badges/);
    assert.match(answer(await say('eve', '!rank')), /1 record type held/);
    const [badges] = to(await say('ana', '!achievements'), 'reply');
    assert.match(JSON.stringify(badges.embeds), /Triple Crown\*\* — 2\/3 different records held/);
    const { members, officials } = helpAbout(/record/i);
    for (const command of ['`!record <type>', '`!records`']) assert.ok(members.some((l) => l.startsWith(command)), command);
    for (const command of ['`!records pending`', '`!approve R', '`!removerecord R']) assert.ok(officials.some((l) => l.includes(command)), command);
});

(async () => {
    let passed = 0;
    console.log = quiet.log;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
    }
    console.log(`\n${passed}/${tests.length} passed`);
    process.exit(process.exitCode || 0);                // the health server and the timers keep running otherwise
})();
