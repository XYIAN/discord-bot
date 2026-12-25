'use strict';

// Posts that follow what is saved. Run:
//   node xyian-bot-project/test/kept-posts.test.js
//
// The desks that use them are tested with the real bot in saved-answers.bot.test.js. Here is what takes a long time or bad luck.
const assert = require('assert');
const { createKeptPosts } = require('../lib/kept-posts');

const quiet = { ...console };
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const MINUTE = 60e3, HOUR = 60 * MINUTE;
const refusedBy = (status, code) => Object.assign(new Error(`status ${status}`), { status, code });

/** A bot with one channel. `want` is what every post has to show. `on` can fail: (what) => void. */
function world({ posts = [], want = { mark: 'a', payload: { content: 'a' } } } = {}) {
    const w = { now: 1e12, posts, want, there: new Map(), calls: [], refused: [], on: () => {}, after: () => {}, n: 0, lines: [] };
    const act = async (what, fn) => { w.calls.push(what); await w.on(what); const r = fn(); await w.after(what); return r; };
    const make = (payload) => { const m = { id: String(++w.n), channelId: 'c', author: { id: 'elder' }, ...payload }; w.there.set(m.id, m); return m; };
    const messages = { fetch: ({ message: id }) => act('fetch', () => { if (!w.there.has(id)) throw refusedBy(404, 10008); return { ...w.there.get(id) }; }), edit: (id, p) => act('edit', () => { if (!w.there.has(id)) throw refusedBy(404, 10008); Object.assign(w.there.get(id), p); }), delete: (id) => act('delete', () => { if (!w.there.delete(id)) throw refusedBy(404, 10008); }) };
    const client = { user: { id: 'elder' }, channels: { fetch: async () => ({ send: (p) => act('send', () => make(p)), messages }) }, rest: { get: () => act('look', () => [...w.there.values()]) } };
    w.kept = createKeptPosts({
        client, load: () => w.posts, save: (all) => { w.posts = all; }, show: () => w.want, isIt: (post, m) => m.content !== undefined, refused: (p) => w.refused.push(p.key),
        toOfficials: (p) => act('send', () => make(p)).catch(() => null), officialIds: () => ['c'], now: () => w.now,
    });
    w.pass = async (ms) => { w.now += ms; await w.kept.followAll(); };
    return w;
}
const NOTE = { key: 'n1', kind: 'note', ids: [1], where: 'c', replyTo: '5' };

test('it is saved that we ask before we ask', async () => {
    const w = world(); let before;
    w.on = () => { before = { ...w.posts[0] }; };
    await w.kept.add(NOTE);
    assert.deepStrictEqual([before.sentAt, before.messageId, w.posts[0].messageId, w.posts[0].shown], [w.now, undefined, '1', 'a']);
});
test('nothing to do: Discord is not asked anything', async () => {
    const w = world(); await w.kept.add(NOTE); w.calls.length = 0;
    await w.pass(MINUTE); await w.kept.follow('n1');
    assert.deepStrictEqual(w.calls, []);
});
test('something else has to be shown while the message is on its way: it is written again right after', async () => {
    const w = world();
    w.after = (what) => { if (what === 'send') { w.want = { mark: 'b', payload: { content: 'b' } }; w.kept.follow('n1'); } };
    await w.kept.add(NOTE);
    assert.deepStrictEqual([w.calls, w.there.get('1').content], [['send', 'edit'], 'b']);
});
test('the answer to a change got lost, and then it has to show what it showed before: it is written again', async () => {
    const w = world(); await w.kept.add(NOTE);
    w.want = { mark: 'b', payload: { content: 'b' } };
    w.after = (what) => { if (what === 'edit') throw new Error('socket hang up'); };
    await w.kept.follow('n1');
    assert.deepStrictEqual([w.there.get('1').content, w.posts[0].shown], ['b', null]);
    w.after = () => {}; w.want = { mark: 'a', payload: { content: 'a' } };
    await w.pass(2 * MINUTE);
    assert.deepStrictEqual([w.there.get('1').content, w.posts[0].shown], ['a', 'a']);
});
test('one that is gone has to be there once more: a new message, with a nonce of its own', async () => {
    const w = world();
    await w.kept.add(NOTE); w.there.clear(); w.want = { mark: 'b', payload: { content: 'b' } };
    await w.kept.follow('n1');
    assert.strictEqual(w.posts[0].over, true);
    await w.kept.again(w.posts[0], { where: 'c', replyTo: '5' });
    assert.deepStrictEqual([w.there.size, w.posts[0].over, w.posts[0].round, 'replyTo' in w.posts[0], [...w.there.values()][0].nonce], [1, false, 1, false, 'sa-n1-1']);
});
test('it is not needed any more while it is on its way: it goes right after', async () => {
    const w = world();
    w.after = (what) => { if (what === 'send') w.want = null; };
    await w.kept.add(NOTE);
    assert.deepStrictEqual([w.there.size, w.posts[0].over], [0, true]);
});
test('it is not needed any more and nobody knows whether it is there: the bot goes on looking for two minutes', async () => {
    const w = world();
    w.on = (what) => { if (what === 'send') throw new Error('socket hang up'); };
    await w.kept.add(NOTE);
    w.want = null;
    await w.pass(MINUTE);
    assert.ok(!w.posts[0].over);
    w.there.set('9', { id: '9', content: 'late', author: { id: 'elder' } });
    await w.pass(2 * MINUTE);
    assert.deepStrictEqual([w.there.size, w.posts[0].over], [0, true]);
    const never = world();
    never.on = w.on; await never.kept.add(NOTE); never.want = null;
    await never.pass(3 * MINUTE);
    assert.strictEqual(never.posts[0].over, true);
});
test('nobody can say what it has to show: it stays as it is', async () => {
    const w = world(); await w.kept.add(NOTE); w.want = undefined; w.calls.length = 0;
    await w.pass(HOUR);
    assert.deepStrictEqual([w.calls, w.there.size], [[], 1]);
});
test('Discord says no to a new post: that is said once, and nobody asks again', async () => {
    const w = world(); w.on = (what) => { if (what === 'send') throw refusedBy(403); };
    await w.kept.add(NOTE); await w.pass(HOUR); await w.kept.add(NOTE);
    assert.deepStrictEqual([w.refused, w.calls], [['n1'], ['send']]);
});
test('Discord is down for a day: the bot asks less and less often, says it once, and then gives up', async () => {
    const w = world(); w.on = () => { throw refusedBy(503); };
    const errors = []; console.error = (line) => errors.push(line);
    await w.kept.add(NOTE);
    for (let i = 0; i < 26 * 60; i++) await w.pass(MINUTE);
    assert.ok(w.calls.length < 60, `${w.calls.length} times`);
    assert.deepStrictEqual([errors.length, w.refused, w.posts[0].over], [2, ['n1'], true]);
});
test('it was deleted by hand: it stays deleted, and also a change does not bring it back', async () => {
    const w = world(); await w.kept.add(NOTE); w.there.clear(); w.want = { mark: 'b', payload: { content: 'b' } };
    await w.pass(MINUTE); w.want = { mark: 'c', payload: { content: 'c' } }; await w.pass(MINUTE);
    assert.deepStrictEqual([w.there.size, w.posts[0].over, w.posts[0].gone, w.refused], [0, true, true, []]);
});
test('Discord does not take a change: nothing more is done with it, but it is not gone', async () => {
    const w = world(); await w.kept.add(NOTE);
    w.on = (what) => { if (what === 'edit') throw refusedBy(400); }; w.want = { mark: 'b', payload: { content: 'b' } };
    console.error = () => {};
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.there.size, w.posts[0].over, w.posts[0].gone], [1, true, false]);
});
test('a press on a post that the bot does not know, or thought was gone, makes it known', async () => {
    const w = world(); w.there.set('7', { id: '7', content: 'old' });
    w.kept.seen({ id: '7', channelId: 'c', createdTimestamp: 5 }, { key: 'r1', kind: 'review', ids: [1] });
    await w.kept.followAll();
    assert.deepStrictEqual([w.there.get('7').content, w.posts[0].at, w.posts[0].messageId], ['a', 5, '7']);
    w.kept.set('r1', { over: true }); w.want = { mark: 'b', payload: { content: 'b' } };
    w.kept.seen({ id: '7', channelId: 'c' }, { key: 'r1', kind: 'review', ids: [1] });
    await w.kept.followAll();
    assert.deepStrictEqual([w.there.get('7').content, w.posts.length], ['b', 1]);
});

test('the number of the message it answers is only kept until it is sent: that message is by a member, and !forget does not look here', async () => {
    const w = world(); let before;
    w.on = () => { before = { ...w.posts[0] }; throw new Error('socket hang up'); };
    await w.kept.add(NOTE);
    assert.deepStrictEqual([before.replyTo, w.posts[0].replyTo], ['5', '5'], 'it is still needed');
    w.on = () => {}; await w.pass(MINUTE);
    assert.deepStrictEqual([w.posts[0].messageId, 'replyTo' in w.posts[0]], ['1', false]);
    const no = world(); no.on = (what) => { if (what === 'send') throw refusedBy(403); };
    await no.kept.add(NOTE);
    assert.deepStrictEqual([no.posts[0].over, 'replyTo' in no.posts[0]], [true, false]);
    const found = world(); found.on = () => { throw new Error('socket hang up'); };
    await found.kept.add(NOTE);
    found.there.set('7', { id: '7', content: 'a' }); found.on = () => {};
    found.kept.seen({ id: '7', channelId: 'c' }, { key: 'n1', kind: 'note', ids: [1] });
    assert.deepStrictEqual([found.posts[0].messageId, 'replyTo' in found.posts[0]], ['7', false]);
});
test('what a post has to show can be made from what it says now, and "it is fine as it is" is an answer', async () => {
    const w = world(); await w.kept.add(NOTE);
    w.on = () => {}; w.want = { mark: 'b', payload: ({ content }) => ({ content: `${content} and more` }) };
    await w.pass(MINUTE); await w.pass(MINUTE);
    assert.deepStrictEqual([w.there.get('1').content, w.calls], ['a and more', ['send', 'fetch', 'edit']], 'once');
    w.want = { mark: 'c', payload: () => null };
    await w.pass(MINUTE); await w.pass(MINUTE);
    assert.deepStrictEqual([w.there.get('1').content, w.posts[0].shown, w.calls.length], ['a and more', 'c', 4]);
});

(async () => {
    let passed = 0;
    for (const [name, fn] of tests) {
        for (const k of ['log', 'warn', 'error']) console[k] = () => {};
        try { await fn(); passed++; quiet.log(`  ✓ ${name}`); }
        catch (e) { quiet.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
    }
    quiet.log(`\n${passed}/${tests.length} passed`);
})();
