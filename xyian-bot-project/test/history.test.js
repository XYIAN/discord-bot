'use strict';

// Tests for the channel-history walk. Run:
//   node xyian-bot-project/test/history.test.js
//
// `!achievements rebuild` replaces every member's stats with what this returns,
// so a truncated or miskeyed walk is a mass wipe that looks like a success.
const assert = require('assert');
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
