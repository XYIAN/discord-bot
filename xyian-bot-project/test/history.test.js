'use strict';

// Tests for the channel-history walk. Run:
//   node xyian-bot-project/test/history.test.js
//
// `!achievements rebuild` replaces every member's stats with what this returns,
// so a truncated or miskeyed walk is a mass wipe that looks like a success.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const A = require('../lib/achievements');
const { buildTracks } = require('../lib/achievement-tracks');
const { channelsFor, collectHistory, withLive, reactedByOthers } = require('../lib/history');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

/** The slice of discord.js's Collection the walk uses. */
class Coll extends Map {
    filter(fn) { return new Coll([...this].filter(([, v]) => fn(v))); }
    some(fn) { return [...this.values()].some(fn); }
    last() { return [...this.values()].pop(); }
}
/** `supers` left a Super Reaction. Like Discord: the count has both kinds, a lookup returns one, normal by default. */
const reaction = (count, me, userIds = [], supers = []) => ({ count, me, countDetails: { normal: count - supers.length, burst: supers.length },
    users: { fetch: async ({ type = 0 } = {}) => new Coll((type === 1 ? supers : userIds).map((id) => [id, { id, bot: id.startsWith('bot') }])) } });
let id = 100000;
function message(over = {}) {
    return { id: String(id--), author: { id: 'u1', username: 'ana', bot: false }, guildId: 'g', content: 'hello', createdTimestamp: 1000, reactions: { cache: new Coll() }, ...over };
}
/** A channel whose messages.fetch pages newest-first, like Discord. */
function channel(chId, messages, extra = {}) {
    const calls = [];
    return { id: chId, name: chId, type: 0, calls, messages: { fetch: async ({ limit, before }) => {
        calls.push(before);
        const from = before ? messages.findIndex((m) => m.id === before) + 1 : 0;
        return new Coll(messages.slice(from, from + limit).map((m) => [m.id, m]));
    } }, ...extra };
}
const guild = (...chs) => ({ members: { me: null }, channels: { cache: new Coll(chs.map((c) => [c.id, c])), fetch: async () => { throw new Error('unknown channel'); } } });

test('an exclude list means every other channel people post in, forums included; include lists are taken as written', () => {
    const g = guild(channel('a', []), channel('b', []), { id: 'voice', type: 2 }, { id: 'category', type: 4 }, { id: 'thread', type: 11 });
    assert.deepStrictEqual([...channelsFor(g, [{ channels: { exclude: ['b'] } }, { channels: { include: ['z'] } }])], ['a', 'z']);
});
test('it pages to the end of a channel', async () => {
    const c = channel('a', Array.from({ length: 250 }, () => message()));
    const r = await collectHistory(guild(c), new Set(['a']));
    assert.strictEqual(r.fetched, 250);
    assert.strictEqual(r.events.length, 250);
    assert.strictEqual(c.calls.length, 3);
});
test('`since` drops older messages and stops paging once it has passed them', async () => {
    const c = channel('a', [...Array.from({ length: 120 }, () => message({ createdTimestamp: 5000 })), ...Array.from({ length: 400 }, () => message({ createdTimestamp: 10 }))]);
    const r = await collectHistory(guild(c), new Set(['a']), { since: 1000 });
    assert.strictEqual(r.events.length, 120);
    assert.strictEqual(c.calls.length, 2, 'the second page reaches past `since`; the other 300 old messages are never fetched');
});
test('a page that keeps failing THROWS rather than returning a short history', async () => {
    const c = channel('a', []); c.messages.fetch = async () => { throw new Error('500'); };
    const realTimeout = global.setTimeout; global.setTimeout = (fn) => realTimeout(fn, 0);
    try { await assert.rejects(collectHistory(guild(c), new Set(['a'])), /#a: 500/); }
    finally { global.setTimeout = realTimeout; }
});
test('a channel the bot cannot read is reported, not replayed as empty', async () => {
    const c = channel('a', [message()], { permissionsFor: () => new Set(['ViewChannel']) });
    const g = guild(c); g.members.me = {};
    const r = await collectHistory(g, new Set(['a', 'gone']));
    assert.deepStrictEqual(r.skipped, ['a (no read access)', 'gone']);
    assert.strictEqual(r.events.length, 0);
});
test('forum posts reach Community and the monthly award, as they do live', async () => {
    const post = channel('post', [message()]);
    const forum = { id: 'wiki', name: 'wiki', type: 15, threads: { fetchActive: async () => ({ threads: new Coll([['post', post]]) }), fetchArchived: async () => ({ threads: new Coll() }) } };
    const g = guild(forum);
    const r = await collectHistory(g, channelsFor(g, [{ channels: { exclude: [] } }]));
    assert.deepStrictEqual(r.events.map((e) => [e.channelId, e.parentId]), [['post', 'wiki']]);
});
test('a thread list that keeps failing THROWS too, and one that recovers does not', async () => {
    let calls = 0;
    const c = (failures) => { calls = 0; return channel('a', [message()], { threads: { fetchActive: async () => { if (++calls <= failures) throw new Error('503'); return { threads: new Coll() }; }, fetchArchived: async () => ({ threads: new Coll(), hasMore: true }) } }); };
    const realTimeout = global.setTimeout; global.setTimeout = (fn) => realTimeout(fn, 0);
    try {
        await assert.rejects(collectHistory(guild(c(9)), new Set(['a'])), /#a: 503/);
        const r = await collectHistory(guild(c(2)), new Set(['a']));
        assert.strictEqual(r.events.length, 1);
        assert.deepStrictEqual(r.skipped, ['a (threads past the newest 100 archived)'], 'a cut-off list is reported');
    } finally { global.setTimeout = realTimeout; }
});
test('thread posts are keyed to the parent channel', async () => {
    const th = channel('thread', [message()]);
    const c = channel('a', [], { threads: { fetchActive: async () => ({ threads: new Coll([['thread', th]]) }), fetchArchived: async () => ({ threads: new Coll() }) } });
    const r = await collectHistory(guild(c), new Set(['a']));
    assert.deepStrictEqual(r.events.map((e) => [e.channelId, e.parentId]), [['thread', 'a']]);
});
test('bots, commands and join notices are skipped; #arch-ai messages also count as a question', async () => {
    const c = channel('ai', [message(), message({ content: '!rank' }), message({ system: true }), message({ author: { id: 'b', username: 'b', bot: true } })]);
    const r = await collectHistory(guild(c), new Set(['ai']), { archAiId: 'ai' });
    assert.deepStrictEqual(r.events.map((e) => e.type), ['message', 'aiQuestion']);
});

// ── what counts as an AI question ───────────────────────────────────────────
// [what it is, does the bot answer it, content, and what else the message has]
const ELDER = { id: 'elder', username: 'elder', bot: true }, OTHER = { id: 'u2', username: 'ben' };
const IN_ARCH_AI = [
    ['a plain question', true, 'best pve build for dragoon'],
    ['an "ok" in a reply to the bot', true, 'ok', { replied: ELDER }],
    ['a reply to a member that @mentions the bot', true, '<@elder> is that right?', { replied: OTHER, mentions: [OTHER, ELDER] }],
    ['a picture without words', true, '', { file: { type: 'image/png', name: 'build.png' } }],
    ['a reply to a member', false, 'she needs the top skin', { replied: OTHER, mentions: [OTHER] }],
    ['a picture in a reply to a member', false, 'mine', { replied: OTHER, file: { type: 'image/png', name: 'build.png' } }],
    ['a "lol"', false, 'lol'],
    ['a video without words', false, '', { file: { type: 'video/mp4', name: 'run.mp4' } }],
    ['a mistyped command', false, 'addfact! Griffin Amulet caps at level 5'],
    ['a thank-you to a member', false, 'thanks! which ring?', { replied: OTHER }],
];
const ANSWERED = IN_ARCH_AI.filter(([, answered]) => answered).length;
/** One of the above as discord.js gives it to the bot. */
const asMessage = ([, , content, { replied = null, mentions = [], file } = {}]) => message({
    content, reference: replied ? { messageId: 'm0' } : null, mentions: { repliedUser: replied, users: new Coll(mentions.map((u) => [u.id, u])) },
    attachments: new Coll(file ? [['f', { contentType: file.type, name: file.name, url: `https://example.com/${file.name}` }]] : []),
});
/** The same message as Discord's REST API gives it to scripts/achievements-report.js. */
const asRest = ([, , content, { replied = null, mentions = [], file } = {}]) => ({
    id: String(id--), type: replied ? 19 : 0, timestamp: '2026-12-22T20:00:00Z', author: { id: 'u1', username: 'ana' }, content, mentions,
    ...(replied ? { message_reference: { message_id: 'm0' }, referenced_message: { author: replied } } : {}),
    attachments: file ? [{ content_type: file.type, filename: file.name, url: `https://example.com/${file.name}` }] : [],
});

test('a rebuild counts as a question what the bot answers, and nothing it stays quiet on', async () => {
    for (const one of IN_ARCH_AI) {
        const g = guild(channel('ai', [asMessage(one)])); g.members.me = ELDER;
        const { events } = await collectHistory(g, new Set(['ai']), { archAiId: 'ai' });
        assert.deepStrictEqual(events.map((e) => e.type), one[1] ? ['message', 'aiQuestion'] : ['message'], one[0]);
    }
});
test('so a member who only talked to other members does not get Arch Adept', async () => {
    const TRACKS = buildTracks({ strategy: [], communityExclude: [], crossServer: 'x', clips: 'x', dabCorner: 'x', archAi: 'ai', runeBuilds: 'x', guildHalls: [] });
    const owed = async (list) => {
        const g = guild(channel('ai', list.map(asMessage))); g.members.me = ELDER;
        const { events } = await collectHistory(g, new Set(['ai']), { archAiId: 'ai' });
        return [...A.rolesOwed(A.rebuild(null, TRACKS, events, 'now'), TRACKS, 'u1')];
    };
    assert.ok(!(await owed(IN_ARCH_AI.filter(([, answered]) => !answered))).includes('Arch Adept'));
    assert.ok((await owed(IN_ARCH_AI)).includes('Arch Adept'));
});
test('a post in a thread of #arch-ai is not a question: the bot answers in the channel only', async () => {
    const th = channel('thread', [asMessage(IN_ARCH_AI[0])]);
    const c = channel('ai', [], { threads: { fetchActive: async () => ({ threads: new Coll([['thread', th]]) }), fetchArchived: async () => ({ threads: new Coll() }) } });
    const { events } = await collectHistory(guild(c), new Set(['ai']), { archAiId: 'ai' });
    assert.deepStrictEqual(events.map((e) => e.type), ['message']);
});
test('scripts/achievements-report.js, the preview of a rebuild, counts the same questions', () => {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'report-')), 'state.json');
    const replies = { '/users/@me': ELDER, '/guilds/g/channels': [{ id: '1424322391160393790', name: 'arch-ai', type: 0 }],
        '/channels/1424322391160393790/messages?limit=100': IN_ARCH_AI.map(asRest) };
    // The script runs as it is. Only fetch is replaced, so nothing reaches Discord.
    const code = `const replies = ${JSON.stringify(replies)};
        global.fetch = async (url) => ({ ok: true, status: 200, json: async () => replies[url.replace('https://discord.com/api/v10', '')] || [] });
        require(${JSON.stringify(path.join(__dirname, '..', 'scripts', 'achievements-report.js'))});`;
    try {
        const r = spawnSync(process.execPath, ['-e', code, 'report', '--json', out], { encoding: 'utf8', env: { ...process.env, DISCORD_TOKEN: 'test', GUILD_ID: 'g' } });
        assert.strictEqual(r.status, 0, r.stderr);
        const user = JSON.parse(fs.readFileSync(out, 'utf8')).tracks['arch-ai'].users.u1;
        assert.strictEqual(user.aiQuestions, ANSWERED);
    } finally { fs.rmSync(path.dirname(out), { recursive: true, force: true }); }
});

test("the bot's own reaction is not appreciation, and messages are kept only when asked for", async () => {
    const mine = message({ reactions: { cache: new Coll([['x', reaction(1, true)]]) } });
    const real = message({ reactions: { cache: new Coll([['x', reaction(2, true)]]) } });
    const c = () => channel('a', [mine, real]);
    const plain = (await collectHistory(guild(c()), new Set(['a']))).events.filter((e) => e.type === 'reaction');
    assert.deepStrictEqual(plain.map((e) => e.messageId), [real.id]);
    assert.ok(!('message' in plain[0]), 'a full rebuild must not hold every message in memory');
    const kept = (await collectHistory(guild(c()), new Set(['a']), { keepMessages: true })).events.find((e) => e.type === 'reaction');
    assert.strictEqual(kept.message, real);
});
test('withLive adds what the walk missed and nothing it already has', async () => {
    const seen = message();
    const { events } = await collectHistory(guild(channel('ai', [seen])), new Set(['ai']), { archAiId: 'ai' });
    const live = [{ type: 'message', messageId: seen.id }, { type: 'aiQuestion', messageId: seen.id }, { type: 'message', messageId: 'later' }, { type: 'reaction', messageId: seen.id }];
    assert.deepStrictEqual(withLive(events, live).slice(events.length), [live[2], live[3]]);
});
test('reactedByOthers: only a self-reaction or a bot does not count', async () => {
    const m = (...rs) => message({ reactions: { cache: new Coll(rs.map((r, i) => [String(i), r])) } });
    assert.strictEqual(await reactedByOthers(m(reaction(1, false, ['u1']))), false, 'the author alone');
    assert.strictEqual(await reactedByOthers(m(reaction(1, false, ['u1']), reaction(1, false, ['u1']))), false, 'the author, two emoji');
    assert.strictEqual(await reactedByOthers(m(reaction(2, true, ['bot-me', 'u1']))), false, 'the author and this bot');
    assert.strictEqual(await reactedByOthers(m(reaction(1, false, ['bot-x']))), false, 'another bot');
    assert.strictEqual(await reactedByOthers(m(reaction(1, false, ['u1']), reaction(1, false, ['u2']))), true, 'the author and a peer');
    assert.strictEqual(await reactedByOthers(m(reaction(2, false, ['u1', 'bot-x']))), false, 'the author and another bot on one emoji');
    assert.strictEqual(await reactedByOthers(m(reaction(1, false, [], ['u2']))), true, 'a Super Reaction from a peer');
    assert.strictEqual(await reactedByOthers(m(reaction(1, false, [], ['u1']))), false, 'a Super Reaction from the author');
});

(async () => {
    let passed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
    }
    console.log(`\n${passed}/${tests.length} passed`);
})();
