'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Y = require('../lib/year-card');
const post = require('../scripts/post-year-card').main;
const letters = require('../scripts/send-year-cards');

const user = (more) => ({ username: 'x', msgs: 0, days: 0, bestStreak: 0, replies: 0, appreciated: 0, aiQuestions: 0, unlocked: {}, ...more });
const state = (community, ai = {}, more = {}) => ({ tracks: { community: { users: community }, 'arch-ai': { users: ai }, ...more } });
const everybody = async (id) => ({ id, name: id });

test('badges count by their date in Pacific time, without ranks and without #dab-corner', () => {
    const full = state({ ana: user({ unlocked: { late: '2026-01-01T07:59:00Z', first: '2026-01-01T08:00:00Z', last: '2027-01-01T07:59:00Z', next: '2027-01-01T08:00:00Z', 'tier:Arch Veteran': '2026-05-01T00:00:00Z' } }) }, {}, { 'dab-corner': { users: { ana: user({ unlocked: { chair: '2026-05-01T00:00:00Z' } }) } } });
    assert.equal(Y.numbersOf(state({}), full, 2026).ana.badges, 2);
});

test('the top: highest first, a tie goes to more active days, whoever may not be in it is passed over', async () => {
    const all = Y.numbersOf(state({ a: user({ msgs: 9, days: 1 }), b: user({ msgs: 9, days: 5 }), c: user({ msgs: 20 }), d: user({ msgs: 7 }), e: user({ msgs: 1 }), f: user() }), state({}), 2026);
    const rows = await Y.topOf(all, 'chat', async (id) => (id === 'c' ? null : everybody(id)));
    assert.deepEqual(rows.map((r) => [r.rank, r.id, r.number]), [[1, 'b', 9], [2, 'a', 9], [3, 'd', 7]]);
    assert.equal((await Y.topOf(all, 'ai', everybody)).length, 0, 'nobody is in a list with nothing');
});

test('a member reads the three numbers they stand highest with, and none that is small', () => {
    const all = Y.numbersOf(state({ a: user({ msgs: 500, days: 2, replies: 90, appreciated: 4 }), b: user({ msgs: 900, days: 80, replies: 10 }) }, { a: user({ aiQuestions: 8 }) }), state({}), 2026);
    assert.deepEqual(Y.bestOf(all, 'a').map((s) => s.number), [8, 90, 500]);
});

test('messages in all: the events without the questions and the reactions', () => {
    const s = state({ a: user({ msgs: 5, appreciated: 2 }), b: user() }, { a: user({ aiQuestions: 3 }) });
    assert.deepEqual(Y.totalsOf(s, 15, Y.numbersOf(s, state({}), 2026)), { members: 1, messages: 10, achievements: 0, questions: 3 });
});

const evil = '<img src=x onerror=alert(1)>"\'&';
const top = (name) => ({ year: 2026, totals: { members: 9, messages: 1234, achievements: 5, questions: 6 }, categories: Y.CATEGORIES.map((c) => ({ ...c, rows: [{ rank: 1, id: 'a', name, number: 1234 }] })) });
test('a name is only ever text on a card, a long one is cut by its box, and nothing is too small for a phone', () => {
    const member = { id: 'a', name: evil, stats: [{ label: 'messages', number: 12345 }] };
    const background = 'data:,';
    for (const [kind, html] of [['server', Y.serverCard(top(evil))], ['server', Y.serverCard(top(evil), { background })], ['member', Y.memberCard({ year: 2026, member })]]) {
        assert.ok(!html.includes('<img'), 'no tag from a name');
        assert.match(html, /class="(?:name )?cut"/);
        for (const [, size] of html.matchAll(/font-size:(\d+)px/g)) assert.ok(Number(size) >= Y.LEAST[kind], `${size} is too small`);
    }
    assert.match(Y.serverCard(top('ana')), /1,234/);
});
test('the podium: first in the middle and highest, second left, third right', () => {
    const t = top('x'); t.categories = [{ title: 'c', rows: [1, 2, 3].map((rank) => ({ rank, id: `m${rank}`, name: 'x', number: 9 })) }];
    const at = [...Y.serverCard(t).matchAll(/class="plaque p(\d)" style="left:(\d+)px;top:(\d+)px/g)].map(([, rank, x, y]) => ({ rank, x: +x, y: +y }));
    assert.deepEqual([...at].sort((a, b) => a.x - b.x).map((p) => p.rank), ['2', '1', '3']);
    assert.deepEqual([...at].sort((a, b) => a.y - b.y).map((p) => p.rank), ['1', '2', '3']);
});
test('a name cannot tag, link or make bold in a private message', () => {
    const text = Y.dmText({ name: '**@everyone** [x](https://x.y)', stats: [{ label: 'messages', number: 2000 }] }, 2026);
    assert.ok(!/[^\\]@everyone|[^\\]\]\(/.test(text));
    assert.equal(text.split('\n').length, 3);
});

// ── The two that send ───────────────────────────────────────────────────────

const env = { DISCORD_TOKEN: 't', GUILD_ID: 'g' };
function folder() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'year-test-')), at = (name) => path.join(dir, name);
    for (const id of ['ana', 'ben', 'cleo']) { fs.writeFileSync(at(`${id}.webp`), 'picture'); fs.writeFileSync(at(`${id}.txt`), `Hello ${id} @everyone`); }
    fs.writeFileSync(at('top.json'), JSON.stringify({ members: ['ana', 'ben', 'cleo'].map((id) => ({ id, name: id })) }));
    return { at, args: ['--top', at('top.json'), '--cards', dir, '--sent', at('sent.json')], sent: () => JSON.parse(fs.readFileSync(at('sent.json'), 'utf8')) };
}
/** Discord, as far as the scripts know it. `says(path, body)` may give another answer: [status, body]. */
function discord(says = () => null) {
    const calls = [];
    return { calls, posts: () => calls.filter((c) => c.method === 'POST' && c.url.endsWith('/messages')), fetch: async (url, { method, body }) => {
        const payload = body instanceof FormData ? JSON.parse(body.get('payload_json')) : body ? JSON.parse(body) : null;
        calls.push({ method, url, payload, file: body instanceof FormData ? body.get('files[0]') : null });
        const [status, answer] = says(url, payload) || [200, url.endsWith('/channels') && method === 'GET' ? [{ id: '5', name: 'general', type: 0 }] : { id: payload && payload.recipient_id ? `chat-${payload.recipient_id}` : '9' }];
        return { ok: status < 300, status, json: async () => answer };
    } };
}
const quiet = { env, log: () => {}, wait: async () => {} };

test('the post: nothing goes out without --send, and with it exactly one, with the picture and without a ping', async () => {
    const f = folder(), args = ['general', '--file', f.at('ana.txt'), '--image', f.at('ana.webp')];
    for (const more of [[], ['--dry'], ['--send', '--dry']]) { const d = discord(); await post([...args, ...more], { ...quiet, fetch: d.fetch }); assert.equal(d.calls.filter((c) => c.method !== 'GET').length, 0); }
    const d = discord(); await post([...args, '--send'], { ...quiet, fetch: d.fetch });
    assert.equal(d.posts().length, 1);
    const [{ payload, file }] = d.posts();
    assert.deepEqual(payload.allowed_mentions, { parse: [] });
    assert.equal(file.name, 'arch-2-addicts.webp'); assert.equal(payload.enforce_nonce, true); assert.ok(payload.nonce.length <= 25);
    await assert.rejects(post([...args, '--send'], { ...quiet, fetch: discord((u) => (u.endsWith('/messages') ? [502, {}] : null)).fetch }), /may be there/);
});

test('private messages: nothing without --send, a pause between two, closed ones are passed over, nobody gets a second one', async () => {
    const f = folder(), dry = discord();
    await letters.main(f.args, { ...quiet, fetch: dry.fetch });
    assert.equal(dry.calls.length, 0); assert.ok(!fs.existsSync(f.at('sent.json')));
    const waits = [], d = discord((url) => (url.includes('chat-ben') ? [403, { code: 50007 }] : null)), io = { ...quiet, fetch: d.fetch, wait: async (ms) => { waits.push(ms); } };
    assert.deepEqual(await letters.main([...f.args, '--send'], io), { sent: 2, closed: 1, unknown: 0, before: 0 });
    assert.ok(waits.length === 2 && waits.every((ms) => ms >= 2000));
    assert.ok(d.posts().every((c) => c.payload.allowed_mentions.parse.length === 0));
    assert.deepEqual(Object.values(f.sent()).map((s) => s.state), ['sent', 'closed', 'sent']);
    const before = d.posts().length;
    await letters.main([...f.args, '--send'], io);
    assert.equal(d.posts().length, before);
});

test('private messages: a lost answer is not tried again, and "too fast" stops it all and can go on later', async () => {
    const f = folder(), lost = discord((url) => (url.includes('chat-ana') ? [500, {}] : null));
    assert.equal((await letters.main([...f.args, '--only', 'ana', '--send'], { ...quiet, fetch: lost.fetch })).unknown, 1);
    assert.equal(f.sent().ana.state, 'unknown');
    const fast = discord((url, body) => (body && body.recipient_id ? [400, { code: 40003 }] : null));
    await assert.rejects(letters.main([...f.args, '--send'], { ...quiet, fetch: fast.fetch }), /Stopped/);
    assert.deepEqual(Object.keys(f.sent()), ['ana']); assert.equal(fast.posts().length, 0);
});

test('private messages: --pause makes it slower, never faster', async () => {
    const f = folder(), waits = [], d = discord(), io = { ...quiet, fetch: d.fetch, wait: async (ms) => { waits.push(ms); } };
    for (const bad of ['100', '0', 'x', '']) await assert.rejects(letters.main([...f.args, '--pause', bad, '--send'], io), /at least 2500/);
    assert.equal(d.calls.length, 0);
    await letters.main([...f.args, '--pause', '8000', '--send'], io);
    assert.deepEqual(waits, [8000, 8000]);
});
