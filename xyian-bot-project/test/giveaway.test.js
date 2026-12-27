'use strict';

// Tests for giveaways, written from the specification. Run:
//   node xyian-bot-project/test/giveaway.test.js
//
// First lib/giveaway.js (pure). Then lib/giveaway-desk.js against `world()`: a small
// Discord, one state file and a clock. restart() throws the running desk away and starts a
// new one from what was really saved, like a Railway redeploy, and stopAt() does that in the
// middle, before or after any single thing the desk does. Nothing here touches the network.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { MessagePayload, Options } = require('discord.js');
const home = require('../lib/home-server');
const { GUILDS } = require('../lib/guild-verify');
const G = require('../lib/giveaway');
const { createGiveaways } = require('../lib/giveaway-desk');
const { ringer, ONLY, TAG_LINE, BUTTON, rows, hasButton } = require('./fixtures/pings');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const T0 = Date.parse('2026-12-23T20:00:00Z');
const V2 = 32768, ONLY_YOU = 64;
const XY = GUILDS.xyian.roleName, PXY = GUILDS.projectxy.roleName;
const BOSS = '9001', BOSS2 = '9002';                    // officials. The members are '1', '2', …
home.id = 'server';

// ── What Discord takes ──────────────────────────────────────────────────────

const TARGET = { client: { options: { jsonTransformer: Options.createDefault().jsonTransformer || ((x) => x) } } };
const body = (payload) => JSON.parse(JSON.stringify(new MessagePayload(TARGET, typeof payload === 'string' ? { content: payload } : payload).resolveBody().body));
function* nodes(list) { for (const c of list || []) { yield c; yield* nodes(c.components); } }
const all = (b) => [...nodes(b.components)];
const buttons = (b) => all(b).filter((c) => c.type === 2);
const said = (b) => [b.content, ...(b.embeds || []).flatMap((e) => [e.title, e.description]), ...all(b).filter((c) => c.type === 10).map((c) => c.content)].filter(Boolean).join('\n');
/** Discord's limits for one message, from docs/DISCORD-TOOLKIT.md. Every message in these tests goes through here. */
function fits(b) {
    if ((b.flags || 0) & V2) {
        assert.ok(!b.content && !(b.embeds || []).length, 'no plain text and no embed beside a container');
        assert.ok(all(b).length <= 40, `${all(b).length} parts`);
        assert.ok(all(b).filter((c) => c.type === 10).reduce((n, c) => n + c.content.length, 0) <= 4000, 'too much text');
    } else {
        assert.ok(b.content || (b.embeds || []).length, 'an empty message');
        assert.ok((b.content || '').length <= 2000, `${(b.content || '').length} characters`);
        for (const e of b.embeds || []) assert.ok((e.title || '').length <= 256 && (e.description || '').length <= 4096, `an embed of ${(e.title || '').length} and ${(e.description || '').length}`);
        assert.ok((b.components || []).every((c) => c.type === 1), 'only rows without a container');
    }
    for (const r of all(b).filter((c) => c.type === 1)) assert.ok(r.components.length >= 1 && r.components.length <= 5, 'buttons in a row');
    for (const x of buttons(b)) {
        assert.ok(x.label.length <= 38, x.label);
        assert.strictEqual(x.style === 5, Boolean(x.url) && !x.custom_id, 'a link has no id, everything else has one');
        if (x.custom_id && x.custom_id !== BUTTON) assert.match(x.custom_id, /^gw:[a-z0-9]+:(enter|out|start|drop)$/);
    }
    return b;
}
const pings = (b) => { const { parse, users = [] } = b.allowed_mentions; assert.deepStrictEqual(parse, []); return users; };

// ── lib/giveaway.js ─────────────────────────────────────────────────────────

const giveaway = (over = {}) => ({ ...G.create({ id: 'g1', prize: '500 gems', winners: 2, ms: 3 * DAY, who: 'everyone', test: false, by: BOSS, guildId: 'server', channelId: 'c' }, { n: 7, now: T0 }), messageId: '5', ...over });

test('LIMITS are the numbers of the specification', () => {
    assert.deepStrictEqual(G.LIMITS, { prize: 200, winners: 20, minMs: 10 * MINUTE, maxMs: 30 * DAY, testMinMs: MINUTE, running: 5, drafts: 5, listed: 10 });
    assert.deepStrictEqual([G.KEEP_MS, G.DRAFT_MS], [7 * DAY, DAY]);
});
test('parse: the prize, how many winners, how long, and who', () => {
    for (const [typed, prize, winners, ms, who] of [
        ['500 gems | 2 | 3 days', '500 gems', 2, 3 * DAY, 'everyone'], ['  A  Chaos\nrelic|1 winner|12h|pxy', 'A Chaos relic', 1, 12 * HOUR, 'projectxy'],
        ['Skin | 20 winners | 1 week | both guilds |', 'Skin', 20, 7 * DAY, 'both'], ['Skin | 3 | for 10 minutes | XYIAN', 'Skin', 3, 10 * MINUTE, 'xyian'], ['Skin | 1 | 30 days | | ', 'Skin', 1, 30 * DAY, 'everyone'],
    ]) assert.deepStrictEqual(G.parse(typed), { ok: true, prize, winners, ms, who }, typed);
    for (const [typed, reason] of [['', 'usage'], [undefined, 'usage'], ['gems', 'usage'], ['gems | 2', 'usage'], [' | 2 | 3 days', 'usage'], ['a | 1 | 1 day | pxy | xy', 'usage'], [`${'p'.repeat(201)} | 1 | 1 day`, 'prize'],
        ['gems | 0 | 1 day', 'winners'], ['gems | 21 | 1 day', 'winners'], ['gems | two | 1 day', 'winners'], ['gems | 3 days | 2', 'winners'], ['gems | 1.5 | 1 day', 'winners'],
        ['gems | 1 | 9 minutes', 'time'], ['gems | 1 | 31 days', 'time'], ['gems | 1 | tomorrow', 'time'], ['gems | 1 | 3', 'time'], ['gems | 1 | 1 month', 'time'], ['gems | 1 | 0 days', 'time'], ['gems | 1 | 3 days 2 hours', 'time'],
        ['gems | 1 | 1 day | my friends', 'who'], ['gems | 1 | 1 day | guild', 'who']]) {
        assert.deepStrictEqual(G.parse(typed), { ok: false, reason }, String(typed));
        assert.ok(G.text.parse[reason]().startsWith('❌'), reason);
    }
    assert.deepStrictEqual(G.parse('x | 1 | 1 minute', { test: true }), { ok: true, prize: 'x', winners: 1, ms: MINUTE, who: 'everyone' }, 'a test can be short');
    assert.strictEqual(G.parse('', { test: true }).ok, true, 'and needs no words at all');
});
test('parseWho never guesses: two guilds are both, and an unknown word is no answer', () => {
    const is = { everyone: ['', 'everyone', '@everyone', 'Everybody', 'all', 'all members', 'anyone'], xyian: ['xyian', 'xy', 'XYIAN OFFICIAL', 'only xyian guild', 'XYIAN Guild Verified'], projectxy: ['pxy', 'ProjectXY', 'project xy', 'Project-XY guild'],
        both: ['both', 'both guilds', 'all guilds', 'xyian and pxy', 'pxy + xy', 'our two guilds both', 'everyone in our guilds', 'everybody in both guilds', 'all members of both guilds'] };
    for (const [who, typed] of Object.entries(is)) for (const t of typed) assert.strictEqual(G.parseWho(t), who, t);
    for (const t of ['guild', 'the guild', 'guilds', 'xyian friends', 'everyone xyian', 'not pxy', '?', 'no', '💜']) assert.strictEqual(G.parseWho(t), null, t);
    // Whoever types this means one guild, and the bot cannot know which. "Everyone" would open it to the whole server.
    for (const t of ['everyone in the guild', 'everybody in our guild', 'everyone in guild', 'all guild members', 'all members of the guild', 'all verified members', 'anyone with... the guild role', 'everyone verified', 'all, only the role'])
        assert.deepStrictEqual([G.parseWho(t), G.parse(`500 gems | 1 | 1 day | ${t}`)], [null, { ok: false, reason: 'who' }], t);
});
test('split: end, list and so on are commands, but a prize may start with such a word', () => {
    for (const [typed, action, rest] of [['', null, ''], [undefined, null, ''], ['LIST', 'list', ''], ['end 3 real', 'end', '3 real'], ['test', 'test', ''], ['test Gems | 1 | 1 day', 'test', 'Gems | 1 | 1 day'],
        ['End of season skin | 1 | 3 days', 'new', 'End of season skin | 1 | 3 days'], ['500 gems', 'new', '500 gems']]) assert.deepStrictEqual(G.split(typed), { action, rest }, String(typed));
    for (const [typed, is] of [['3', { n: 3, real: false }], ['#3 real', { n: 3, real: true }], ['3 REAL', { n: 3, real: true }], ['', null], ['real', null], ['3 4', null], ['3 really', null], ['-1', null]]) assert.deepStrictEqual(G.parseNumber(typed), is, typed);
});

/** Every row of answers that randomInt could give, and which order comes out: { order: how often }. */
function everyOrder(shuffle, n) {
    const seen = {}, ids = Array.from({ length: n }, (_, k) => String(k));
    const walk = (row) => {
        const sizes = [];
        const order = shuffle(ids, (max) => { sizes.push(max); return row[sizes.length - 1] ?? 0; });
        if (sizes.length > row.length) { for (let k = 0; k < sizes[row.length]; k++) walk([...row, k]); return; }
        seen[order.join('')] = (seen[order.join('')] || 0) + 1;
    };
    walk([]);
    return seen;
}
const factorial = (n) => (n < 2 ? 1 : n * factorial(n - 1));
const isEven = (seen, n) => Object.keys(seen).length === factorial(n) && new Set(Object.values(seen)).size === 1;
/** How far the counts are from equal ones: chi squared. */
const spread = (counts, expected) => counts.reduce((sum, c) => sum + (c - expected) ** 2 / expected, 0);

test('PROOF that the draw is even: of all possible answers of randomInt, each order of up to 7 people comes from exactly one', () => {
    for (let n = 0; n <= 7; n++) {
        const seen = everyOrder(G.shuffle, n);
        assert.ok(isEven(seen, n), `${n} people`);
        assert.ok(Object.values(seen).every((c) => c === 1));
    }
});
test('that proof notices a wrong shuffle: the well-known naive one, one that never leaves its place, one that forgets the first', () => {
    const swap = (out, a, b) => { [out[a], out[b]] = [out[b], out[a]]; };
    const wrong = {
        naive: (ids, r) => { const out = [...ids]; for (let k = 0; k < out.length; k++) swap(out, k, r(out.length)); return out; },
        'never in place': (ids, r) => { const out = [...ids]; for (let k = out.length - 1; k > 0; k--) swap(out, k, r(k)); return out; },
        'stops early': (ids, r) => { const out = [...ids]; for (let k = out.length - 1; k > 1; k--) swap(out, k, r(k + 1)); return out; },
        sorted: (ids) => [...ids],
    };
    for (const [name, shuffle] of Object.entries(wrong)) assert.ok(!isEven(everyOrder(shuffle, 4), 4), name);
});
test('and with the real chance: 60,000 draws of 3 from 10, everybody wins equally often, in every place, and every pair too', () => {
    const N = 60000, ids = [...'0123456789'], wins = Array(10).fill(0), first = Array(10).fill(0), pairs = {};
    for (let k = 0; k < N; k++) {
        const won = G.shuffle(ids).slice(0, 3);
        assert.strictEqual(new Set(won).size, 3);
        won.forEach((id) => { wins[id]++; });
        first[won[0]]++;
        const pair = won.slice(0, 2).sort().join(''); pairs[pair] = (pairs[pair] || 0) + 1;
    }
    // Chance alone goes above these limits less than once in a hundred million runs.
    assert.ok(spread(wins, N * 0.3) < 60, `wins: ${wins}`);
    assert.ok(spread(first, N / 10) < 60, `first places: ${first}`);
    assert.strictEqual(Object.keys(pairs).length, 45);
    assert.ok(spread(Object.values(pairs), N / 45) < 140, `pairs: ${Object.values(pairs)}`);
    // That measure notices a small lean: one person with 5 percent more than the others.
    assert.ok(spread(wins.map((w, k) => (k ? w : w + N * 0.3 * 0.05)), N * 0.3) > spread(wins, N * 0.3));
});
test('the chance comes from crypto.randomInt and from nowhere else', () => {
    const [rules, desk] = ['giveaway.js', 'giveaway-desk.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'lib', f), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, ''));
    assert.match(rules, /randomInt = crypto\.randomInt/);
    assert.ok(!/Math\.random/.test(rules + desk) && !/randomInt/.test(desk));
});
test('refusal: whoever started it never, a guild only with its role, and in a test the starter may', () => {
    const why = (who, userId, roles, more) => G.refusal({ who, by: BOSS, ...more }, { userId, roles });
    assert.deepStrictEqual([why('everyone', '1', []), why('everyone', BOSS, []), why('xyian', BOSS, [XY]), why('everyone', BOSS, [], { test: true })], [null, 'starter', 'starter', null]);
    assert.deepStrictEqual([why('xyian', '1', []), why('xyian', '1', [PXY]), why('xyian', '1', [XY]), why('projectxy', '1', [XY]), why('projectxy', '1', [PXY])], ['role', 'role', null, 'role', null]);
    assert.deepStrictEqual([why('both', '1', []), why('both', '1', ['XYIAN OFFICIAL']), why('both', '1', [XY]), why('both', '1', [PXY])], ['role', 'role', null, null]);
});
test('a round never has somebody who won before, and nothing changes its arguments', () => {
    const g = Object.freeze(giveaway({ entries: Object.freeze(['1', '2', '3', '4']) }));
    const one = G.withWinners(G.withRound(g, 2, T0), ['1', '3']), two = G.withRound(one, 1, T0);
    assert.deepStrictEqual([...two.rounds[1].order].sort(), ['2', '4']);
    assert.deepStrictEqual([one.rounds[0].order, g.rounds], [undefined, []], 'and the order goes when the winners are known');
});
test('every post, with the longest words Discord could get from us, keeps the limits of Discord', () => {
    const long = { prize: `${'W'.repeat(199)}!`, winners: 20 }, ids = Array.from({ length: 20 }, (_, k) => '7'.repeat(17) + String(100 + k)), by = '7'.repeat(20);
    for (const test of [true, false]) for (const who of ['everyone', 'xyian', 'projectxy', 'both']) {
        const g = giveaway({ ...long, by, who, test, entries: ids });
        const done = { ...G.withLast(G.withWinners(G.withRound(g, 20, T0), ids), { messageId: '9' }) }, url = `https://discord.com/channels/${by}/${by}/${by}`;
        for (const p of [G.post(g, T0), G.post(g, T0 + 4 * DAY), G.post(done, T0, url), G.post({ ...g, cancelledAt: T0 }, T0), G.post(G.asUnposted(done, T0), T0), G.preview({ ...g, ms: DAY, at: T0 }, T0), G.result(done, 0, url), G.askOut(g)]) fits(body(p));
        for (const t of [G.text.entered(g), G.text.roleLost(g), G.text.out(g), G.text.refused.role(g), G.text.sureGiveUp(g), G.text.gaveUp(done, done.rounds[0]), G.text.unposted(done, done.rounds[0]), G.text.later(done, { message: 'W'.repeat(200) }), G.text.started(g, url), G.text.ended(done, url), G.text.sureEnd(g), G.text.sureCancel(g), G.text.log.started(g, url), G.text.log.lost(done, done.rounds[0], 'W'.repeat(200)), G.text.usage(), ...Object.values(G.text.parse).map((f) => f())]) assert.ok(t.length <= 1900, `${t.length} characters: ${t.slice(0, 80)}`);
    }
    const many = Array.from({ length: 40 }, (_, k) => giveaway({ ...long, id: `x${k}`, n: 100000 + k, who: 'both', test: true, ...(k > 4 ? { rounds: [{ at: T0, winners: ids, messageId: '9' }] } : {}) }));
    const { embeds: [e] } = fits(body(G.list(many, T0, () => `https://discord.com/channels/${by}/${by}/${by}`)));
    assert.ok(e.description.includes('#100004') && e.description.includes('#100039') && !e.description.includes('#100029'), 'all running ones, and the newest of the others');
});
test('isPostOf: the post of that giveaway, never its preview, which has the same button', () => {
    const g = giveaway(), like = (p) => ({ components: body(p).components });
    assert.deepStrictEqual([like(G.post(g, T0)), like(G.preview({ ...g, ms: DAY }, T0)), like(G.post(giveaway({ id: 'g11' }), T0)), {}].map((m) => G.isPostOf(m, 'g1')), [true, false, false, false]);
});
test('the post says everything: the prize, how many winners, who, when, how many entered', () => {
    const t = said(body(G.post(giveaway({ who: 'projectxy', entries: ['1', '2'] }), T0)));
    for (const part of ['## 🎁 500 gems', '2 winners', 'Only for the ProjectXY guild', `**${PXY}**`, `<t:${(T0 + 3 * DAY) / 1000}:F>`, '**2** people have entered']) assert.ok(t.includes(part), part);
    assert.ok(!t.includes('🧪'));
    assert.match(said(body(G.post(giveaway({ test: true }), T0))), /🧪 This is a test\. There is no prize\./);
    assert.match(said(body(G.post(giveaway({ entries: ['1'] }), T0))), /\*\*1\*\* person has entered/);
    // "XYIAN OFFICIAL" is a role for leaders too, so only the names of roles are bold: see lib/guild-verify.js.
    for (const who of ['xyian', 'both']) for (const x of [said(body(G.post(giveaway({ who }), T0))), G.text.refused.role({ who }), G.text.entered(giveaway({ who }))]) assert.ok(x.includes(`**${XY}**`) && !x.includes('**XYIAN OFFICIAL**'), x);
});

// ── A small Discord ─────────────────────────────────────────────────────────

const flush = async () => { for (let k = 0; k < 30; k++) await new Promise((done) => setImmediate(done)); };
const error = (message, more) => Object.assign(new Error(message), more);
const GONE = () => error('Unknown Message', { code: 10008, status: 404 }), NO_CHANNEL = () => error('Unknown Channel', { code: 10003, status: 404 });
const FORBIDDEN = () => error('Missing Permissions', { code: 50013, status: 403 }), LEFT = () => error('Unknown Member', { code: 10007, status: 404 }), DOWN = () => error('socket hang up');
const STOPPED = 'the bot was stopped';

function world(bells = null) {
    const w = { bells, now: T0, disk: null, messages: [], reports: [], timers: [], members: new Map(), roles: [XY, PXY, 'Moderator'], logs: [], names: new Map(), trouble: {}, ops: [], stop: null, takes: 0, full: false, lostChannels: new Set() };
    let seq = 0;
    const snowflake = () => String(((BigInt(w.now) - 1420070400000n) << 22n) + BigInt(++seq));
    /** What happens the next times the desk does `what`: 'lost' = it happened, but the answer never came. 'late' = the same, and it only happens when w.arrive() is called; the error comes after `w.takes`. Or an error: it did not happen. */
    w.next = (what, ...events) => { w.trouble[what] = [...(w.trouble[what] || []), ...events]; };

    /** One thing the desk does to the world. `alive`: whether the bot that does it still runs. */
    async function act(alive, what, effect) {
        if (!alive.yes) return new Promise(() => {});
        const k = w.ops.push(what) - 1, stop = w.stop && w.stop.at === k ? w.stop : null;
        if (stop && !stop.after) { alive.yes = false; return new Promise(() => {}); }
        const event = (w.trouble[what] || []).shift();
        if (event === 'late') { w.arrive = effect; w.now += w.takes; throw error('Gateway Timeout', { status: 504 }); }
        if (event && event !== 'lost') throw typeof event === 'function' ? event() : event;
        if (w.hold && w.hold.what === what) await w.hold.until;                 // sent, and Discord has not answered yet
        let result, no;
        try { result = effect(); } catch (e) { no = e; }                        // a plain no from Discord is an answer too
        if (stop) { alive.yes = false; return new Promise(() => {}); }
        if (no) throw no;
        await new Promise((done) => setImmediate(done));
        if (event) throw DOWN();
        return result;
    }
    const add = (to, payload, by) => {
        if (w.lostChannels.has(to)) throw NO_CHANNEL();
        const b = fits(body(payload));
        // Within minutes, Discord itself would drop a second message with the same nonce. Not here, so that this must not be what saves us.
        if (b.nonce) assert.ok(b.nonce.length <= 25 && b.enforce_nonce);
        const m = { id: snowflake(), to, body: b, at: w.now, by }; w.messages.push(m);
        return { id: m.id };
    };
    const there = (to, id) => { const m = w.messages.find((x) => x.to === to && x.id === String(id)); if (!m) throw GONE(); return m; };
    const channel = (alive, id) => ({
        id, guildId: 'server',
        send: (p) => act(alive, 'send', () => add(id, p, 'bot')),
        messages: { edit: (mid, p) => act(alive, 'edit', () => { const m = there(id, mid), b = body(p); fits({ ...m.body, ...b }); Object.assign(m.body, b); m.edits = (m.edits || 0) + 1; return { id: m.id }; }), delete: (mid) => act(alive, 'delete', () => { w.messages.splice(w.messages.indexOf(there(id, mid)), 1); }) },
    });

    w.start = () => {
        const alive = { yes: true };
        // Like discord.js: whoever was asked for is known from then on, until the next start. `w.names`: [username, name in the server].
        const known = new Map(), here = new Map(), learn = (id) => { const [username, displayName] = w.names.get(id) || []; known.set(id, { id, username, displayName: username }); return displayName; };
        const fetchMember = ({ user, force }) => act(alive, 'member', () => { assert.strictEqual(force, true, 'fresh from Discord'); if (!w.members.has(user)) throw LEFT(); here.set(user, { displayName: learn(user) }); return w.member(user); });
        const guild = { id: 'server', roles: { cache: { some: (fn) => w.roles.some((name) => fn({ name })) } }, members: { cache: here, fetch: fetchMember } };
        const client = {
            user: { id: 'bot' }, users: { cache: known, fetch: async (id) => { if (!w.names.has(id)) throw DOWN(); learn(id); return known.get(id); } }, guilds: { cache: new Map([['server', guild]]) },
            channels: { fetch: async (id) => { if (w.lostChannels.has(id)) throw NO_CHANNEL(); return channel(alive, id); } },
            rest: { get: (route, { query }) => act(alive, 'look', () => {
                const [, , cid] = route.split('/'); if (w.lostChannels.has(cid)) throw NO_CHANNEL();
                return w.messages.filter((m) => m.to === cid && BigInt(m.id) > BigInt(query.get('after'))).slice(0, 100).reverse().map((m) => ({ id: m.id, author: { id: m.by }, components: m.body.components }));
            }) },
        };
        w.alive = alive;
        w.desk = createGiveaways({
            client, pings: w.bells, state: w.disk ? JSON.parse(w.disk) : null,
            save: (state) => {
                if (!alive.yes) return false;
                const k = w.ops.push('save') - 1, stop = w.stop && w.stop.at === k ? w.stop : null;
                if (stop && !stop.after) { alive.yes = false; return false; }
                if (w.full) return false;
                w.disk = JSON.stringify(state);
                if (stop) alive.yes = false;
                return true;
            },
            report: async (line, options = {}) => { if (alive.yes) w.reports.push({ line, act: Boolean(options.act) }); },
            mayRun: ({ user }) => [BOSS, BOSS2].includes(user.id),
            isGeneral: ({ name }) => name === 'general', now: () => w.now, later: (fn, ms) => { w.timers.push({ at: w.now + ms, fn, alive }); },
        });
        return w.desk;
    };
    w.member = (id) => ({ id, roles: { cache: new Map((w.members.get(id) || []).map((name) => [name, { name }])) } });
    w.join = (roles, ...ids) => { for (const id of ids) w.members.set(id, roles); };
    w.restart = async () => { w.alive.yes = false; w.timers = []; w.stop = null; w.trouble = {}; w.start(); await w.tick(); };
    w.tick = async () => { w.desk.tick(); await flush(); };
    /** Time goes by. Timers that are due run, and the bot looks after everything once a minute. */
    w.pass = async (ms) => {
        const end = w.now + ms;
        for (;;) {
            const next = w.timers.filter((t) => t.alive.yes && t.at <= end).sort((a, b) => a.at - b.at)[0];
            if (!next) break;
            w.timers.splice(w.timers.indexOf(next), 1);
            w.now = Math.max(w.now, next.at);
            next.fn(); await flush();
        }
        w.now = end;
        await w.tick();
    };
    /** Somebody types a command. Returns the answer. */
    w.type = async (from, typed, { channel: where = 'c', name = 'chat', guildId = 'server' } = {}) => {
        const { alive } = w, answers = [];
        const message = { author: { id: from }, member: w.member(from), guildId, channel: { id: where, name }, reply: (p) => act(alive, 'reply', () => { answers.push(fits(body(p))); return add(where, p, 'bot'); }) };
        w.desk.command(message, typed); await flush();
        return answers.length ? said(answers.at(-1)) : '';
    };
    /** Somebody presses a button. Returns { heard, payload }, what only they see. */
    w.press = async (from, customId, { on, answers = true } = {}) => {
        const { alive } = w, heard = [], m = on || w.messages.find((x) => buttons(x.body).some((b) => b.custom_id === customId));
        const say = (kind) => async (p) => { if (!answers) throw DOWN(); if (!alive.yes) return; if (p) heard.push({ kind, body: fits(body(p)) }); else heard.push({ kind }); i.deferred ||= kind === 'deferUpdate'; i.replied ||= kind === 'reply'; };
        const i = { customId, user: { id: from }, member: w.member(from), channelId: m ? m.to : 'c', message: { id: m ? m.id : '1' }, deferred: false, replied: false, isButton: () => true, reply: say('reply'), update: say('update'), followUp: say('followUp'), deferUpdate: say('deferUpdate') };
        w.desk.interaction(i);
        const atOnce = heard.length;
        await flush();
        const last = heard.filter((x) => x.body).at(-1);
        if (last && last.kind !== 'update') assert.strictEqual(last.body.flags & ONLY_YOU, ONLY_YOU, 'only they see it');
        if (last) assert.deepStrictEqual(pings(last.body), []);
        return { heard: last ? said(last.body) : '', payload: last && last.body, atOnce, kinds: heard.map((x) => x.kind) };
    };
    w.state = () => JSON.parse(w.disk || 'null');
    w.one = () => w.state().all[0];
    w.posts = () => w.messages.filter((m) => m.by === 'bot' && said(m.body).startsWith('## 🎁'));
    w.results = () => w.messages.filter((m) => buttons(m.body).some((b) => b.style === 5));
    w.previews = () => w.messages.filter((m) => /This is a preview/.test(said(m.body)));
    /** From the command to the open post. */
    w.open = async (typed = '500 gems | 2 | 3 days', { by = BOSS, ...more } = {}) => {
        await w.type(by, typed, more);
        const [draft] = w.state().drafts.slice(-1);
        await w.press(by, `gw:${draft.id}:start`);
        return w.state().all.at(-1);
    };
    w.enter = async (g, ...ids) => { for (const id of ids) assert.match((await w.press(id, `gw:${g.id}:enter`)).heard, /You are in/, id); };
    w.start();
    return w;
}
const many = (n) => Array.from({ length: n }, (_, k) => String(k + 1));

// ── The command, the preview and the post ───────────────────────────────────

test('the command posts nothing: it shows a preview with Start and Cancel, and only whoever typed it can press them', async () => {
    const w = world();
    assert.match(await w.type(BOSS, '500 gems | 2 | 3 days | pxy'), /This is a preview, nothing is posted yet[^]*3 days\) starts when you press[^]*500 gems[^]*2 winners[^]*ProjectXY/);
    const [preview] = w.previews(), [draft] = w.state().drafts;
    assert.deepStrictEqual(buttons(preview.body).map((b) => [b.label, Boolean(b.disabled)]), [['Enter', true], ['Start', false], ['Cancel', false]]);
    assert.deepStrictEqual([w.state().all, w.posts().length], [[], 0]);
    for (const [who, what] of [['1', 'start'], ['1', 'drop'], [BOSS2, 'start'], [BOSS2, 'drop']]) assert.match((await w.press(who, `gw:${draft.id}:${what}`)).heard, new RegExp(`Only <@${BOSS}>`), `${who} ${what}`);
    assert.deepStrictEqual([w.state().all, w.state().drafts.length, w.previews().length], [[], 1, 1]);

    const { heard, kinds } = await w.press(BOSS, `gw:${draft.id}:start`);
    assert.strictEqual(kinds[0], 'deferUpdate', 'answered at once');
    assert.match(heard, /✅ Giveaway \*\*#1\*\*.*is open until/);
    const [post] = w.posts();
    assert.ok(heard.includes(`https://discord.com/channels/server/c/${post.id}`));
    assert.deepStrictEqual([w.previews().length, w.posts().length, w.state().drafts, buttons(post.body).map((b) => [b.label, b.disabled])], [0, 1, [], [['Enter', undefined]]]);
    assert.deepStrictEqual(pings(post.body), []);
    assert.strictEqual(w.one().closesAt, T0 + 3 * DAY);
    assert.deepStrictEqual(w.reports.map((r) => r.act), [false]);
});
test('the time starts at Start, not at the preview, and Cancel leaves nothing behind', async () => {
    const w = world();
    await w.type(BOSS, 'Skin | 1 | 2 hours'); await w.pass(HOUR);
    await w.press(BOSS, `gw:${w.state().drafts[0].id}:start`);
    assert.strictEqual(w.one().closesAt, w.now + 2 * HOUR);
    await w.type(BOSS, 'Another | 1 | 2 hours');
    const { id } = w.state().drafts[0], before = w.messages.length;
    assert.match((await w.press(BOSS, `gw:${id}:drop`)).heard, /Nothing was posted/);
    assert.deepStrictEqual([w.state().drafts, w.messages.length, w.state().all.length], [[], before - 1, 1]);
    assert.match((await w.press(BOSS, `gw:${id}:start`)).heard, /does not work any more/);
    assert.strictEqual(w.state().all.length, 1);
});
test('pressing Start twice, also at the same moment, posts one', async () => {
    const w = world();
    await w.type(BOSS, 'Skin | 1 | 2 hours');
    const { id } = w.state().drafts[0], [on] = w.previews();
    const [a, b] = await Promise.all([w.press(BOSS, `gw:${id}:start`, { on }), w.press(BOSS, `gw:${id}:start`, { on })]);
    assert.deepStrictEqual([w.posts().length, w.state().all.length], [1, 1]);
    assert.match(a.heard + b.heard, /is open until[^]*has started already/);
});
test('a preview works for a day, 5 are kept, and somebody who is no official any more cannot start theirs', async () => {
    const w = world();
    for (let k = 0; k < 6; k++) { await w.type(BOSS, `Prize ${k} | 1 | 1 day`); await w.pass(SECOND); }
    assert.deepStrictEqual(w.state().drafts.map((d) => d.prize), ['Prize 1', 'Prize 2', 'Prize 3', 'Prize 4', 'Prize 5']);
    const { id } = w.state().drafts[0];
    await w.pass(DAY);
    assert.deepStrictEqual(w.state().drafts, [], 'and tick() clears them away');
    assert.match((await w.press(BOSS, `gw:${id}:start`)).heard, /does not work any more/);
    await w.type('5', 'Prize | 1 | 1 day');                                     // bot.js refuses that; here it stands for a role that was taken away since
    assert.match((await w.press('5', `gw:${w.state().drafts[0].id}:start`)).heard, /Only officials/);
    assert.strictEqual(w.posts().length, 0);
});
test('wrong words, a private chat, a missing role and a full list are answered, and nothing changes', async () => {
    const w = world();
    assert.match(await w.type(BOSS, ''), /Type it like this/);
    assert.match(await w.type(BOSS, 'help'), /Type it like this/);
    assert.match(await w.type(BOSS, '500 gems'), /with a `\|` between them/);
    assert.match(await w.type(BOSS, 'gems | 1 | 1 day', { guildId: null }), /in the channel of the server/);
    assert.match(await w.type(BOSS, 'test', { name: 'general' }), /another channel/);
    w.roles = [XY];
    assert.match(await w.type(BOSS, 'gems | 1 | 1 day | both'), new RegExp(`The role \\*\\*${PXY}\\*\\* does not exist`));
    assert.strictEqual(w.disk, null);
    for (let k = 0; k < 5; k++) await w.open(`Prize ${k} | 1 | ${k + 1} days`);
    assert.match(await w.type(BOSS, 'gems | 1 | 1 day'), /5 giveaways are running/);
    await w.pass(DAY + MINUTE);
    assert.match(await w.type(BOSS, 'gems | 1 | 1 day'), /This is a preview/, 'one is over, so there is room');
    assert.match(await w.type(BOSS, 'gems | 1 | 1 day', { name: 'general' }), /This is a preview/, 'a real one may be in #general');
    const [a, b] = w.state().drafts;
    await w.press(BOSS, `gw:${a.id}:start`);
    assert.match((await w.press(BOSS, `gw:${b.id}:start`)).heard, /5 giveaways are running/, 'asked again at Start');
    assert.strictEqual(w.previews().length, 1, 'and that preview can still be used later');
});

// ── Enter ───────────────────────────────────────────────────────────────────

test('Enter: saved and answered at once, the post counts, and a second press asks before it takes the entry back', async () => {
    const w = world(), g = await w.open(), enter = `gw:${g.id}:enter`;
    const first = await w.press('1', enter);
    assert.strictEqual(first.atOnce, 1, 'the answer is out before anything is waited for');
    assert.match(first.heard, /You are in\. Good luck/);
    await w.enter(g, '2', '3');
    assert.deepStrictEqual(w.one().entries, ['1', '2', '3']);
    await w.pass(10 * SECOND);
    assert.match(said(w.posts()[0].body), /\*\*3\*\* people have entered/);
    assert.ok(w.posts()[0].edits <= 2, 'and not one edit for each press');

    const again = await w.press('1', enter);
    assert.match(again.heard, /You have entered already\. Do you want your entry back\?/);
    assert.deepStrictEqual(w.one().entries, ['1', '2', '3'], 'nothing happens before they say so');
    const [out] = buttons(again.payload);
    const { heard, payload, atOnce } = await w.press('1', out.custom_id);
    assert.strictEqual(atOnce, 1);
    assert.match(heard, /You have your entry back/);
    assert.deepStrictEqual([payload.components, w.one().entries], [[], ['2', '3']]);
    assert.match((await w.press('1', out.custom_id)).heard, /not in this giveaway/);
    await w.enter(g, '1');
    assert.deepStrictEqual(w.one().entries, ['2', '3', '1'], 'and they can come back');
});
test('who may not enter hears why, in a friendly way, and is not counted', async () => {
    const w = world(), press = async (g, id) => (await w.press(id, `gw:${g.id}:enter`)).heard;
    w.join([], '1'); w.join([XY], '2', BOSS); w.join([PXY], '3');
    const pxy = await w.open('A | 1 | 1 day | pxy'), both = await w.open('B | 1 | 1 day | both'), open = await w.open('C | 1 | 1 day');
    for (const id of ['1', '2']) assert.match(await press(pxy, id), new RegExp(`only for members of the ProjectXY guild[^]*\\*\\*${PXY}\\*\\*[^]*Ask an official`));
    assert.match(await press(pxy, '3'), /You are in/);
    assert.match(await press(both, '1'), /only for members of our guilds XYIAN OFFICIAL and ProjectXY/);
    for (const id of ['2', '3']) assert.match(await press(both, id), /You are in/);
    for (const g of [pxy, both, open]) assert.match(await press(g, BOSS), /You started this giveaway, so you cannot win it/);
    assert.match(await press(open, BOSS2), /You are in/, 'another official can');
    assert.deepStrictEqual(w.state().all.map((g) => g.entries), [['3'], ['2', '3'], [BOSS2]]);
});
test('who is in and has lost the role hears it while there is time to get it back, and is not told that all is well', async () => {
    const w = world(); w.join([PXY], '1', '2'); w.join([XY], '3');
    const g = await w.open('A | 1 | 1 day | pxy'), both = await w.open('B | 1 | 1 day | both'), enter = `gw:${g.id}:enter`;
    await w.enter(g, '1', '2'); await w.enter(both, '3');
    w.join([], '1', '3');
    const lost = await w.press('1', enter);
    assert.match(lost.heard, new RegExp(`you don't have the role \\*\\*${PXY}\\*\\* any more[^]*you cannot win[^]*Ask an official[^]*<t:${g.closesAt / 1000}:F>`));
    assert.ok(!/you are in|don't have to do anything/i.test(lost.heard), lost.heard);
    assert.match((await w.press('3', `gw:${both.id}:enter`)).heard, new RegExp(`\\*\\*${XY}\\*\\* or \\*\\*${PXY}\\*\\* any more`));
    assert.match((await w.press('2', enter)).heard, /you don't have to do anything: you are in/, 'and whoever still has it hears the same as before');
    assert.deepStrictEqual(w.state().all[0].entries, ['1', '2'], 'the entry stays: the role may come back');
    w.join([PXY], '1');
    assert.match((await w.press('1', enter)).heard, /you are in/);
    w.join([], '1');
    assert.match((await w.press('1', buttons(lost.payload)[0].custom_id)).heard, /You have your entry back/, 'and they can still take it back');
});
test('nobody gets in or out once the time is up, also before the bot has noticed', async () => {
    const w = world(), g = await w.open('Skin | 1 | 1 hour');
    w.join([], '1', '2'); await w.enter(g, '1');
    w.now += HOUR;                                                              // no tick, no timer
    for (const [who, what] of [['2', 'enter'], ['1', 'enter'], ['1', 'out']]) assert.match((await w.press(who, `gw:${g.id}:${what}`)).heard, /is over/);
    assert.deepStrictEqual(w.one().entries, ['1']);
    assert.match((await w.press('1', 'gw:nosuch:enter')).heard, /is over/);
});
test('an entry that could not be saved is none, and an entry whose answer got lost is one', async () => {
    const w = world(), g = await w.open();
    w.full = true;
    assert.match((await w.press('1', `gw:${g.id}:enter`)).heard, /could not be saved, so nothing changed/);
    w.full = false;
    assert.match((await w.press('1', `gw:${g.id}:enter`)).heard, /You are in/);
    await w.press('2', `gw:${g.id}:enter`, { answers: false });
    assert.deepStrictEqual(w.one().entries, ['1', '2']);
});

// ── The draw ────────────────────────────────────────────────────────────────

test('when the time is up: one result, its winners entered, only they are pinged, and it says how to get the prize', async () => {
    const w = world(), g = await w.open('500 gems | 3 | 2 hours'), ids = many(10);
    w.join([], ...ids); await w.enter(g, ...ids);
    await w.pass(2 * HOUR); await w.pass(5 * MINUTE); await w.pass(HOUR);
    const [r, ...more] = w.results(), { rounds: [round] } = w.one();
    assert.strictEqual(more.length, 0);
    assert.strictEqual(new Set(round.winners).size, 3);
    assert.ok(round.winners.every((id) => ids.includes(id)));
    assert.deepStrictEqual(pings(r.body), round.winners, 'nobody else gets a ping, the starter neither');
    assert.strictEqual(r.body.content, `🎉 Congratulations, <@${round.winners[0]}>, <@${round.winners[1]}> and <@${round.winners[2]}>!`);
    assert.match(said(r.body), new RegExp(`500 gems[^]*10 people entered\\.[^]*Winners:\\*\\* to get your prize, send a private message to <@${BOSS}>[^]*Thank you`));
    const [post] = w.posts();
    assert.ok(said(post.body).includes(`This giveaway is over. 10 people entered. [See the result](https://discord.com/channels/server/c/${r.id})`));
    assert.deepStrictEqual(buttons(post.body), []);
    assert.deepStrictEqual(w.reports.map((x) => x.line).filter((l) => ids.some((id) => l.includes(`<@${id}>`))), [], 'the log names nobody who entered');
});
test('nobody waits at the clock: the draw comes at its time, not up to a minute later', async () => {
    const w = world(), g = await w.open('Skin | 1 | 1 hour');
    w.join([], '1'); await w.enter(g, '1');
    for (let k = 0; k < 59; k++) await w.pass(MINUTE);
    await w.pass(59 * SECOND); assert.strictEqual(w.results().length, 0);
    const due = w.timers.filter((t) => t.at > w.now);
    assert.ok(due.some((t) => t.at - g.closesAt < SECOND), 'a timer is set for it');
    w.now += 1100; for (const t of w.timers.splice(0)) { t.fn(); } await flush();
    assert.strictEqual(w.results().length, 1);
});
test('the roles and the server are asked again at the draw: who left, lost the role or has the wrong one is out', async () => {
    for (let run = 0; run < 25; run++) {
        const w = world(); w.join([PXY], ...many(8));
        const g = await w.open('Skin | 5 | 1 hour | pxy'); await w.enter(g, ...many(8));
        w.members.delete('1'); w.members.delete('2'); w.join([], '3'); w.join([XY], '4');
        await w.pass(HOUR + MINUTE);
        assert.deepStrictEqual([...w.one().rounds[0].winners].sort(), ['5', '6', '7', '8']);
        assert.match(said(w.results()[0].body), /8 people entered\. Some of them have left the server or lost the role they need, so there are only 4 winners/);
    }
});
test('fewer entries than winners: everybody wins. Nobody, or nobody left: it says so kindly and pings nobody', async () => {
    const run = async (n, leave = []) => {
        const w = world(); w.join([], ...many(5));
        const g = await w.open('Skin | 5 | 1 hour'); await w.enter(g, ...many(n)); leave.forEach((id) => w.members.delete(id));
        await w.pass(HOUR + MINUTE);
        return { text: said(w.results()[0].body), pinged: pings(w.results()[0].body), post: said(w.posts()[0].body), n: w.results().length };
    };
    const three = await run(3), one = await run(1), none = await run(0), gone = await run(2, ['1', '2']);
    assert.match(three.text, /3 people entered, and all of them win/); assert.deepStrictEqual(three.pinged.sort(), ['1', '2', '3']);
    assert.match(one.text, /Congratulations, <@1>![^]*Only 1 person entered, and wins/);
    assert.match(none.text, /Nobody entered, so nobody wins\. Maybe next time!/); assert.match(none.post, /Nobody entered this time/);
    assert.match(gone.text, /2 people entered, but all of them have left the server\. So nobody wins this time/);
    for (const r of [none, gone]) { assert.deepStrictEqual([r.pinged, r.n], [[], 1]); assert.ok(!/Congratulations|send a private/.test(r.text)); }
    assert.ok(!/Thank you to everybody/.test(none.text), 'there is nobody to thank');
    for (const r of [three, one]) assert.ok(!/you won/i.test(r.text), 'everybody in the channel reads it');
});
test('the bot was off at that moment, for minutes or for ten days: it draws once when it is back', async () => {
    for (const late of [MINUTE, 10 * DAY]) {
        const w = world(), g = await w.open('Skin | 2 | 1 hour'); w.join([], ...many(6)); await w.enter(g, ...many(6));
        w.alive.yes = false; w.now += HOUR + late;
        await w.restart(); await w.pass(MINUTE); await w.restart(); await w.pass(MINUTE);
        assert.deepStrictEqual([w.results().length, w.one().rounds.length, w.one().rounds[0].winners.length], [1, 1, 2]);
        assert.match(await w.type(BOSS, `reroll ${g.n}`), /One more winner/, 'and there are 7 days from there');
    }
});
test('an error in the middle never draws again: the order is saved first, and nobody is skipped because Discord did not answer', async () => {
    const w = world(), g = await w.open('Skin | 2 | 1 hour'); w.join([], ...many(6)); await w.enter(g, ...many(6));
    w.next('member', DOWN, DOWN, () => error('Internal Server Error', { status: 500 }));
    await w.pass(HOUR + SECOND);
    const { order, winners } = w.one().rounds[0];
    assert.deepStrictEqual([order.length, winners, w.results().length], [6, undefined, 0]);
    await w.pass(5 * MINUTE); await w.pass(5 * MINUTE); await w.restart(); await w.pass(MINUTE);
    assert.deepStrictEqual(w.one().rounds[0].winners, order.slice(0, 2));
    assert.strictEqual(w.results().length, 1);
});
test('a role that was renamed is no reason to say that nobody won: the draw waits, and an official is asked', async () => {
    const w = world(); w.join([PXY], '1');
    const g = await w.open('Skin | 1 | 1 hour | pxy'); await w.enter(g, '1');
    w.roles = [XY, 'Something else'];
    for (let k = 0; k < 40; k++) await w.pass(k ? MINUTE : HOUR);
    assert.strictEqual(w.results().length, 0);
    const asked = w.reports.filter((r) => r.act);
    assert.strictEqual(asked.length, 1, 'once');
    assert.match(asked[0].line, new RegExp(`the winners cannot be drawn yet: the role ${PXY} is not there`));
    w.roles = [XY, PXY]; await w.pass(HOUR);
    assert.deepStrictEqual(w.one().rounds[0].winners, ['1']);
});
test('EVEN through the whole desk: 3,000 giveaways, 2 winners of 6, and one of the 6 has left', async () => {
    const N = 3000, wins = {}, w = world(); w.join([], ...many(5));
    for (let k = 0; k < N; k++) {
        // The state right after the last entry, so that each one is only a draw.
        w.disk = JSON.stringify({ last: 1, drafts: [], all: [giveaway({ id: `d${k}`, channelId: `c${k}`, entries: many(6), startedAt: w.now - HOUR, closesAt: w.now, messageId: '42' })] });
        w.messages = [{ id: '42', to: `c${k}`, by: 'bot', at: 0, body: { flags: V2, components: [] } }]; w.timers = []; w.alive.yes = false; w.start();
        await w.desk.tick();
        for (const id of w.one().rounds[0].winners) wins[id] = (wins[id] || 0) + 1;
    }
    assert.deepStrictEqual(Object.keys(wins).sort(), many(5));
    assert.ok(spread(Object.values(wins), N * 2 / 5) < 45, JSON.stringify(wins));
});

// ── Never twice ─────────────────────────────────────────────────────────────

/** Do the same thing again and again, and stop the bot before or after each single step of it. `what(w)` prepares, and returns what to do. */
async function stopEverywhere(what, check) {
    let stops = 0;
    for (const after of [false, true]) for (const off of [0, 10 * MINUTE]) for (let k = 0; ; k++) {
        const w = world(), go = await what(w), from = w.ops.length;
        w.stop = { at: from + k, after };
        await go(); await flush();
        const step = w.ops[from + k];
        if (step === undefined) { assert.ok(k > 3, 'there were steps'); break; }
        assert.strictEqual(w.alive.yes, false, 'it was stopped');
        stops++;
        w.now += off; await w.restart(); for (let m = 0; m < 3; m++) await w.pass(MINUTE);
        await check(w, `stopped ${after ? 'after' : 'before'} step ${k} (${step}), back after ${off / MINUTE} minutes`);
    }
    return stops;
}
test('a restart between any two steps of Start: never two posts, and either there is one or Start can be pressed again', async () => {
    const stops = await stopEverywhere(async (w) => {
        await w.type(BOSS, 'Skin | 1 | 1 hour');
        const { id } = w.state().drafts[0];
        return () => w.press(BOSS, `gw:${id}:start`);
    }, async (w, when) => {
        const { all, drafts } = w.state();
        assert.strictEqual(w.posts().length, all.length, when);
        assert.strictEqual(all.length + drafts.length, 1, when);
        if (drafts.length) { await w.press(BOSS, `gw:${drafts[0].id}:start`); assert.deepStrictEqual([w.posts().length, w.state().all.length], [1, 1], when); }
        else assert.strictEqual(w.one().messageId, w.posts()[0].id, when);
    });
    assert.ok(stops >= 16, `${stops}`);
});
test('a restart between any two steps of the draw: one result, one draw, and the post says that it is over', async () => {
    const stops = await stopEverywhere(async (w) => {
        const g = await w.open('Skin | 2 | 1 hour'); w.join([], ...many(5)); await w.enter(g, ...many(6)); await w.pass(HOUR - 2 * MINUTE); w.now += 2 * MINUTE; w.timers = [];
        return () => w.tick();
    }, async (w, when) => {
        const g = w.one();
        assert.deepStrictEqual([w.results().length, g.rounds.length, g.rounds[0].winners.length], [1, 1, 2], when);
        assert.deepStrictEqual([pings(w.results()[0].body), g.rounds[0].messageId], [g.rounds[0].winners, w.results()[0].id], `${when}: the ones on the post are the ones on file`);
        assert.match(said(w.posts()[0].body), /This giveaway is over\. 6 people entered\. \[See the result\]/, when);
    });
    assert.ok(stops >= 36, `${stops}`);
});
test('a restart between any two steps of `reroll`: one more winner or none, never two, and never the same one again', async () => {
    await stopEverywhere(async (w) => {
        const g = await w.open('Skin | 1 | 1 hour'); w.join([], ...many(4)); await w.enter(g, ...many(4)); await w.pass(HOUR + MINUTE);
        return () => w.type(BOSS, `reroll ${g.n}`);
    }, async (w, when) => {
        const { rounds } = w.one();
        assert.strictEqual(w.results().length, rounds.length, when);
        assert.ok(rounds.length <= 2, when);
        assert.strictEqual(new Set(rounds.flatMap((r) => r.winners)).size, rounds.length, when);
    });
});
test('a restart between any two steps of `cancel`: it is still running, or its post says that it is cancelled', async () => {
    await stopEverywhere(async (w) => {
        const g = await w.open('Skin | 1 | 1 day'); w.join([], '1'); await w.enter(g, '1'); await w.pass(MINUTE);
        return () => w.type(BOSS, `cancel ${g.n} real`);
    }, async (w, when) => {
        const { all } = w.state(), t = said(w.posts()[0].body);
        assert.deepStrictEqual([w.results().length, w.posts().length], [0, 1], when);
        assert.match(t, all.length ? /1\*\* person has entered/ : /was cancelled/, when);
        if (all.length) assert.deepStrictEqual(all[0].entries, ['1'], when);
    });
});
test("Discord's answer gets lost: the message is found again, at once or later, and never sent twice", async () => {
    const w = world();
    await w.type(BOSS, 'Skin | 1 | 1 hour');
    w.next('send', 'lost');
    assert.match((await w.press(BOSS, `gw:${w.state().drafts[0].id}:start`)).heard, /is open until/);
    assert.deepStrictEqual([w.posts().length, w.one().messageId], [1, w.posts()[0].id]);

    const g = w.one(); w.join([], ...many(3)); await w.enter(g, ...many(3));
    w.next('send', 'lost');
    await w.pass(HOUR + SECOND);
    assert.deepStrictEqual([w.results().length, w.one().rounds[0].messageId], [1, undefined], 'it is there, and the bot does not know');
    await w.pass(3 * HOUR);
    assert.deepStrictEqual([w.results().length, w.one().rounds[0].messageId], [1, w.results()[0].id]);

    // Start, and even the look for the post fails. The preview stays, a press on it later finds the post.
    await w.type(BOSS, 'Other | 1 | 1 hour');
    const { id } = w.state().drafts[0]; w.next('send', 'lost'); w.next('look', DOWN);
    assert.match((await w.press(BOSS, `gw:${id}:start`)).heard, /That did not work[^]*in a minute/);
    assert.strictEqual(w.previews().length, 1);
    assert.match((await w.press(BOSS, `gw:${id}:start`)).heard, /has started already/);
    assert.deepStrictEqual([w.posts().length, w.previews().length], [2, 0]);
});
test('Discord answers Start with an error, and the post appears some seconds later: that giveaway runs, and there is no second one', async () => {
    const w = world(); w.join([], '1');
    await w.type(BOSS, 'Skin | 1 | 1 hour');
    const { id } = w.state().drafts[0], [on] = w.previews(), press = (what) => w.press(BOSS, `gw:${id}:${what}`, { on });
    w.next('send', 'late');
    assert.match((await press('start')).heard, /Gateway Timeout[^]*in a minute/);
    for (const what of ['start', 'drop']) assert.match((await press(what)).heard, /not clear yet[^]*in a minute/, `${what}, too early`);
    assert.match(await w.type(BOSS, 'cancel 1 real'), /not clear yet[^]*in a minute/);
    assert.deepStrictEqual([w.posts().length, w.previews().length], [0, 1], 'nothing is posted blindly, and the preview stays');
    await w.pass(5 * SECOND);
    assert.deepStrictEqual([w.state().all.length, w.reports], [1, []], 'and the log does not say yet that it could not be posted');
    w.arrive();
    assert.match((await w.press('1', `gw:${id}:enter`)).heard, /You are in/, 'it counts from the first moment');
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.one().messageId, w.one().entries, w.state().drafts], [w.posts()[0].id, ['1'], []]);
    await w.pass(10 * MINUTE);
    assert.match((await press('start')).heard, /has started already/);
    await w.pass(HOUR);
    assert.deepStrictEqual([w.posts().length, w.results().length, w.one().rounds[0].winners], [1, 1, ['1']]);
});
test('the same when Discord needed longer than that minute for its error: the minute starts with the error', async () => {
    const w = world();
    await w.type(BOSS, 'Skin | 1 | 1 hour');
    w.takes = 90 * SECOND; w.next('send', 'late');
    await w.press(BOSS, `gw:${w.state().drafts[0].id}:start`);
    await w.pass(5 * SECOND); w.arrive(); await w.pass(MINUTE);
    assert.deepStrictEqual([w.posts().length, w.one().messageId, w.one().triedAt], [1, w.posts()[0].id, undefined]);
});
test('and when it never appears, the giveaway goes away after a minute, the log says so, and Start works again', async () => {
    for (const restart of [false, true]) {
        const w = world();
        await w.type(BOSS, 'Skin | 1 | 1 hour');
        const { id } = w.state().drafts[0];
        w.next('send', DOWN); await w.press(BOSS, `gw:${id}:start`);
        if (restart) await w.restart();
        assert.strictEqual(w.state().all.length, 1);
        await w.pass(MINUTE);
        assert.deepStrictEqual([w.state().all, w.state().drafts.length], [[], 1]);
        assert.match(w.reports.at(-1).line, /could not be posted[^]*\*\*Start\*\* again/);
        assert.match((await w.press(BOSS, `gw:${id}:start`)).heard, /is open until/);
        assert.strictEqual(w.posts().length, 1);
    }
});
test('a reroll right after the draw whose answer gets lost is not mistaken for the first result, which has the same link', async () => {
    const w = world(), g = await w.open('Skin | 1 | 1 hour'); w.join([], ...many(3)); await w.enter(g, ...many(3));
    await w.pass(HOUR + SECOND);
    w.next('send', DOWN);                                                       // it never arrived
    assert.match(await w.type(BOSS, `reroll ${g.n}`), /one more winner is drawn, but the result is not out yet: socket hang up[^]*do not type it again/);
    assert.match(await w.type(BOSS, `reroll ${g.n}`), /One more winner/, 'typed again all the same: that finishes the first one');
    const { rounds } = w.one();
    assert.deepStrictEqual([w.results().length, rounds.length, new Set(rounds.map((r) => r.messageId)).size], [2, 2, 2]);
    assert.deepStrictEqual(pings(w.results()[1].body), rounds[1].winners);
});
test('Discord says no: nothing is sent blindly, the bot keeps trying, and after a while it asks an official, once', async () => {
    const w = world(), g = await w.open('Skin | 1 | 1 hour'); w.join([], '1'); await w.enter(g, '1');
    w.next('send', ...Array(8).fill(FORBIDDEN));
    await w.pass(HOUR + SECOND); const { winners } = w.one().rounds[0];
    for (let k = 0; k < 12; k++) await w.pass(5 * MINUTE);
    assert.deepStrictEqual([w.results().length, w.reports.filter((r) => r.act).length], [0, 1]);
    for (let k = 0; k < 6; k++) await w.pass(HOUR);
    assert.deepStrictEqual([w.results().length, w.one().rounds[0].winners], [1, winners]);
    // At the start a no means that there is nothing, and Start works again.
    await w.type(BOSS, 'Other | 1 | 1 hour'); w.next('send', FORBIDDEN); w.next('look', DOWN);
    const { id } = w.state().drafts[0];
    assert.match((await w.press(BOSS, `gw:${id}:start`)).heard, /Missing Permissions/);
    assert.strictEqual(w.state().all.length, 1);
    await w.press(BOSS, `gw:${id}:start`);
    assert.strictEqual(w.state().all.length, 2);
});
test('the post cannot be changed when the time is up, as in a thread that went to sleep: the draw does not wait for that', async () => {
    const w = world(), g = await w.open('Skin | 1 | 1 hour'); w.join([], '1'); await w.enter(g, '1'); await w.pass(MINUTE);
    w.next('edit', () => error('Thread is archived', { code: 50083, status: 400 }));
    await w.pass(HOUR);
    assert.strictEqual(w.results().length, 1);
    assert.match(said(w.posts()[0].body), /This giveaway is over/);
});
test('nothing is posted when it cannot be saved first', async () => {
    const w = world();
    await w.type(BOSS, 'Skin | 1 | 1 hour'); const { id } = w.state().drafts[0]; w.full = true;
    assert.match((await w.press(BOSS, `gw:${id}:start`)).heard, /could not save/);
    assert.strictEqual(w.posts().length, 0);
    w.full = false; await w.press(BOSS, `gw:${id}:start`);
    const g = w.one(); w.join([], '1'); await w.enter(g, '1');
    w.full = true; await w.pass(HOUR + MINUTE); await w.pass(5 * MINUTE);
    assert.strictEqual(w.results().length, 0);
    w.full = false; await w.pass(HOUR);
    assert.strictEqual(w.results().length, 1);
});

// ── When the result cannot go out ───────────────────────────────────────────

/** A giveaway for the ProjectXY guild whose time is up, with the entries of 1 to 4. `why`: what is in the way. */
async function stuck(why, typed = 'Skin | 1 | 1 hour | pxy') {
    const w = world(); w.join([PXY], ...many(4));
    const g = await w.open(typed); await w.enter(g, ...many(4));
    if (why === 'role') w.roles = [XY]; else w.next('send', ...Array(400).fill(FORBIDDEN));
    await w.pass(HOUR + MINUTE);
    assert.strictEqual(w.results().length, 0);
    return w;
}
test('time up, but the winners cannot be drawn: every command says why, and `cancel` gets it out of the way', async () => {
    const w = await stuck('role'), why = new RegExp(`the winners cannot be drawn yet: the role ${PXY} is not there any more[^]*\`!giveaway cancel 1\``);
    for (const typed of ['reroll 1', 'end 1', 'end 1 real']) {
        const heard = await w.type(BOSS, typed);
        assert.match(heard, why, typed);
        assert.ok(!/not over yet|over already|message/.test(heard), heard);
    }
    for (let k = 0; k < 4; k++) await w.open(`Prize ${k} | 1 | 9 days`);
    assert.match(await w.type(BOSS, 'Another | 1 | 1 day'), /5 giveaways are running/);
    assert.match(await w.type(BOSS, 'cancel 1'), /4 entries are lost[^]*`!giveaway cancel 1 real`/);
    assert.match(await w.type(BOSS, 'cancel 1 real'), /is cancelled, and its post says so/);
    assert.match(said(w.posts()[0].body), /was cancelled, so there is no winner/);
    assert.match(await w.type(BOSS, 'Another | 1 | 1 day'), /This is a preview/, 'there is room again');
    w.roles = [XY, PXY]; await w.pass(DAY);
    assert.strictEqual(w.results().length, 0, 'and it is never drawn');
});
test('cancelled after a draw that nobody knows about: no id stays, not even until the post says so', async () => {
    const w = await stuck('role');
    w.next('edit', DOWN); await w.type(BOSS, 'cancel 1 real');
    assert.deepStrictEqual([w.one().entries, w.one().rounds, /"([1-4]|9001)"/.test(w.disk)], [[], [], false]);
});
test('the winners are drawn, but the bot may not write there: `cancel` gives up, and the officials hear who won', async () => {
    for (const kind of ['', 'test ']) {
        const w = await stuck('send', `${kind}Skin | 2 | 1 hour | pxy`), { winners } = w.one().rounds[0], names = `<@${winners[0]}> and <@${winners[1]}>`;
        assert.match(await w.type(BOSS, 'reroll 1'), /the winners are drawn, but the result is not out yet: Missing Permissions[^]*`!giveaway cancel 1`/);
        assert.strictEqual(w.one().rounds.length, 1, 'no second draw on top');
        if (!kind) assert.match(await w.type(BOSS, 'cancel 1'), /The winners of[^]*are drawn already[^]*cannot be undone[^]*`!giveaway cancel 1 real`/);
        const heard = await w.type(BOSS, `cancel 1${kind ? '' : ' real'}`);
        assert.ok(heard.includes(`Please tell the winners: ${names}.`), heard);
        const asked = w.reports.filter((r) => r.act && r.line.includes(names));
        assert.strictEqual(asked.length, kind ? 0 : 1);
        assert.match(said(w.posts()[0].body), /This giveaway is over, but the result could not be posted here[^]*ask an official/);
        w.trouble = {}; await w.pass(DAY);
        assert.strictEqual(w.results().length, 0, 'the bot has really stopped');
        assert.match(await w.type(BOSS, 'list'), /No giveaway is running/);
        assert.match(await w.type(BOSS, 'reroll 1'), /One more winner/, 'and one more can be drawn');
        assert.ok(!winners.includes(w.one().rounds[1].winners[0]));
    }
});
test('when only the answer got lost, `cancel` finds the result and gives nothing up', async () => {
    const w = world(); w.join([], ...many(3));
    const g = await w.open('Skin | 1 | 1 hour'); await w.enter(g, ...many(3));
    w.next('send', 'lost'); await w.pass(HOUR + SECOND);
    assert.match(await w.type(BOSS, 'cancel 1 real'), new RegExp(`is over, and the result is out: https:[^ ]*/${w.results()[0].id}`));
    assert.deepStrictEqual([w.results().length, w.one().rounds.length, w.one().rounds[0].messageId], [1, 1, w.results()[0].id]);
    assert.match(said(w.posts()[0].body), /\[See the result\]/);
});
test('`reroll` before the result is out finishes the draw, and draws nobody on top', async () => {
    const w = await stuck('role'), { order } = w.one().rounds[0];
    w.roles = [XY, PXY];
    assert.match(await w.type(BOSS, 'reroll 1'), /is over, and the result is out/);
    assert.deepStrictEqual([w.results().length, w.one().rounds.length, w.one().rounds[0].winners], [1, 1, [order[0]]]);
});
test('7 days and still no result: the post says so, the officials hear the real reason, and who entered is forgotten', async () => {
    for (const why of ['role', 'send']) {
        const w = await stuck(why), { winners } = w.one().rounds[0], { messageId } = w.one();
        for (let d = 0; d < 8; d++) await w.pass(DAY);
        assert.deepStrictEqual([w.results().length, w.state().all], [0, []], why);
        const post = said(w.messages.find((m) => m.id === messageId).body);
        assert.match(post, /This giveaway is over, but the result could not be posted here[^]*ask an official/);
        assert.ok(!/in a moment/.test(post), post);
        const last = w.reports.at(-1);
        assert.deepStrictEqual([last.act, /channel is gone/.test(last.line)], [true, false], last.line);
        assert.match(last.line, why === 'role' ? new RegExp(`could not be posted: the role ${PXY} is not there any more\\. Nobody was drawn`) : new RegExp(`could not be posted: Missing Permissions\\. Please tell the winner: <@${winners && winners[0]}>`));
    }
});
test('at the end of the 7 days the names go at once, also when the post cannot be changed right then', async () => {
    const w = await stuck('role');
    for (let k = 0; k < 6; k++) await w.pass(DAY);
    w.next('edit', DOWN, DOWN); await w.pass(DAY);
    assert.strictEqual(w.state().all.length, 1, 'the post still has to be changed');
    assert.ok(!/"(1|2|3|4|9001)"/.test(w.disk), w.disk);
    await w.pass(HOUR); await w.pass(HOUR);
    assert.deepStrictEqual(w.state().all, []);
    assert.match(said(w.posts()[0].body), /could not be posted here/);
    assert.strictEqual(w.reports.filter((r) => /could not be posted/.test(r.line)).length, 1);
});
test('drawn, then the bot was off for more than 7 days: the result still goes out when it is back', async () => {
    const w = world(); w.join([], ...many(3));
    const g = await w.open('Skin | 1 | 1 hour'); await w.enter(g, ...many(3));
    w.next('member', DOWN); await w.pass(HOUR + SECOND);
    const [first] = w.one().rounds[0].order;
    w.alive.yes = false; w.now += 8 * DAY; await w.restart(); await w.pass(MINUTE);
    assert.deepStrictEqual([w.results().map((r) => pings(r.body)), w.state().all], [[[first]], []]);
    assert.match(said(w.posts()[0].body), /\[See the result\]/);
});
test('the very last try gets through and only the answer is lost: nobody hears that it did not', async () => {
    const w = await stuck('send'), { winners } = w.one().rounds[0];
    for (let k = 0; k < 6; k++) await w.pass(DAY);
    w.now += DAY; w.trouble = {}; w.next('send', 'lost'); await w.tick();
    assert.deepStrictEqual([w.results().map((r) => pings(r.body)), w.state().all], [[winners], []]);
    assert.ok(w.reports.every((r) => !/could not be posted/.test(r.line)));
    assert.match(said(w.posts()[0].body), /\[See the result\]/);
});
test('an open giveaway whose number cannot be changed is no news for the officials, also after many restarts', async () => {
    const ASLEEP = () => error('Thread is archived', { code: 50083, status: 400 });
    for (const [no, tries] of [[ASLEEP, 1], [DOWN, 12]]) {
        const w = world(), g = await w.open('Skin | 1 | 3 days'); w.join([], '1', '2'); await w.enter(g, '1'); await w.pass(MINUTE);
        for (let k = 0; k < 3; k++) {
            await w.restart(); w.next('edit', ...Array(100).fill(no)); await w.press(String(k), `gw:${g.id}:enter`);
            const from = w.ops.length;
            for (let m = 0; m < 40; m++) await w.pass(MINUTE);
            assert.ok(w.ops.slice(from).filter((x) => x === 'edit').length <= tries, `${no().message}: ${w.ops.slice(from).filter((x) => x === 'edit').length} tries`);
        }
        assert.deepStrictEqual(w.reports.filter((r) => r.act), []);
        w.trouble = {}; await w.enter(g, '7'); await w.pass(HOUR);
        assert.match(said(w.posts()[0].body), /\*\*4\*\* people have entered/, 'the next entry tries again');
        w.join([], '0', '7'); await w.pass(3 * DAY);
        assert.strictEqual(w.results().length, 1);
    }
});
test('the draw does not wait longer because the number failed before, and its own errors are counted from the start', async () => {
    const w = world(), g = await w.open('Skin | 1 | 3 hours'); w.join([], '1'); await w.pass(MINUTE);
    w.next('edit', ...Array(9).fill(DOWN)); await w.enter(g, '1');
    for (let k = 0; k < 178; k++) await w.pass(MINUTE);
    w.trouble = {}; w.next('member', ...Array(5).fill(DOWN));
    await w.pass(g.closesAt - w.now + SECOND); assert.strictEqual(w.results().length, 0);
    assert.ok(w.reports.every((r) => !r.act), 'one error is not worth a message');
    w.trouble = {}; await w.pass(2 * MINUTE);
    assert.strictEqual(w.results().length, 1, 'a minute or two later, not an hour');
    const x = await w.open('Other | 1 | 3 hours'); await w.pass(MINUTE);
    w.next('edit', ...Array(9).fill(DOWN)); await w.enter(x, '1');
    for (let k = 0; k < 178; k++) await w.pass(MINUTE);
    w.trouble = {}; w.next('member', ...Array(99).fill(DOWN));
    for (let k = 0; k < 60; k++) await w.pass(MINUTE);
    assert.strictEqual(w.reports.filter((r) => r.act).length, 1, 'but a draw that keeps failing is');
});
test('no answer claims something that did not happen: the channel or the post is gone', async () => {
    for (const kind of ['', 'test ']) {
        const w = world(); w.join([], ...many(3));
        const g = await w.open(`${kind}Skin | 1 | 1 hour`); await w.enter(g, ...many(3)); await w.pass(HOUR + MINUTE);
        w.lostChannels.add('c');
        const heard = await w.type(BOSS, 'reroll 1', { channel: 'd' }), { lost, winners: [winner] } = w.one().rounds[1];
        assert.strictEqual(lost, true);
        assert.ok(heard.includes(`the channel is gone. Please tell the winner: <@${winner}>.`) && !/✅|https:/.test(heard), heard);

        const h = await w.open(`${kind}Other | 1 | 1 hour`, { channel: 'e' }); await w.enter(h, '1');
        w.messages = w.messages.filter((m) => m.id !== h.messageId);
        const answer = await w.type(BOSS, 'cancel 2 real', { channel: 'e' });
        assert.match(answer, /is cancelled\. Its post was gone already/); assert.ok(!/says so/.test(answer), answer);
    }
    const w = world(); w.join([], '1');
    const g = await w.open('Skin | 1 | 1 hour'); await w.enter(g, '1');
    w.next('send', () => { w.lostChannels.add('c'); return NO_CHANNEL(); });
    const heard = await w.type(BOSS, 'end 1 real', { channel: 'd' });
    assert.ok(heard.includes('Please tell the winner: <@1>.') && !/✅|https:/.test(heard), heard);
});
test('a cancel that the post does not show yet says exactly that, and it is no news for the officials', async () => {
    const w = world(), g = await w.open('Skin | 1 | 1 day'); w.join([], '1'); await w.enter(g, '1'); await w.pass(MINUTE);
    w.next('edit', ...Array(9).fill(DOWN));
    const heard = await w.type(BOSS, 'cancel 1 real');
    assert.match(heard, /is cancelled, and nobody can enter any more[^]*the post does not say so yet: socket hang up/);
    assert.ok(!/list/.test(heard), 'the list does not show it any more');
    assert.match((await w.press('2', `gw:${g.id}:enter`)).heard, /is over/);
    assert.ok(!/"1"/.test(w.disk), 'the entries are gone at once');
    for (let k = 0; k < 20; k++) await w.pass(HOUR);
    assert.match(said(w.posts()[0].body), /was cancelled/);
    assert.deepStrictEqual([w.state().all, w.reports.filter((r) => r.act)], [[], []]);
});
test('the result is out and only the post is behind: the answer to `end` says exactly that', async () => {
    const w = world(), g = await w.open('Skin | 1 | 1 day'); w.join([], '1'); await w.enter(g, '1'); await w.pass(MINUTE);
    w.next('edit', FORBIDDEN, DOWN);
    assert.match(await w.type(BOSS, 'end 1 real'), /the result is out, but the post of the giveaway does not say so yet: socket hang up/);
    assert.strictEqual(w.results().length, 1);
    await w.pass(MINUTE); await w.pass(MINUTE);
    assert.match(said(w.posts()[0].body), /\[See the result\]/);
});
test('nobody is left for one more draw: the answer says why, and nothing advises a `reroll` that cannot find anybody', async () => {
    const w = world(); w.join([PXY], '1', '2');
    const none = await w.open('A | 1 | 1 hour'), all = await w.open('B | 2 | 1 hour | pxy'), one = await w.open('C | 1 | 1 hour');
    await w.enter(all, '1', '2'); await w.enter(one, '1', '2');
    await w.pass(HOUR + MINUTE); assert.strictEqual(w.results().length, 3);
    for (const typed of ['end 1', 'cancel 1', 'end 2', 'cancel 2']) { const heard = await w.type(BOSS, typed); assert.match(heard, /is over already\.$/, heard); }
    assert.match(await w.type(BOSS, 'end 3'), /is over already\. `!giveaway reroll 3`/);
    const list = await w.type(BOSS, 'list');
    assert.strictEqual(list.match(/reroll until/g).length, 1, list);
    assert.match(await w.type(BOSS, 'reroll 1'), /Nobody entered[^]*#1/);
    assert.match(await w.type(BOSS, 'reroll 2'), /everybody who entered has won, left the server or lost the role\. Nothing was posted/);
    await w.type(BOSS, 'reroll 3');
    assert.match(await w.type(BOSS, 'reroll 3'), /everybody who entered has won or left the server\. Nothing was posted/);
    const x = await w.open('D | 1 | 1 day'); await w.enter(x, '1');
    assert.ok(!/reroll/.test(await w.type(BOSS, 'end 4 real')), 'the only one who entered has won');
    assert.ok(none && one);
});

// ── Looking after them ──────────────────────────────────────────────────────

test('end: asks for the word real, then draws at once. A test needs no word', async () => {
    const w = world(), g = await w.open('Skin | 1 | 3 days'); w.join([], ...many(4)); await w.enter(g, ...many(4));
    assert.match(await w.type(BOSS2, 'end 1'), /cannot be undone[^]*`!giveaway end 1 real`/);
    assert.strictEqual(w.results().length, 0);
    assert.match(await w.type(BOSS2, 'end 1 real'), /is over, and the result is out[^]*`!giveaway reroll 1`/);
    assert.deepStrictEqual([w.results().length, w.one().rounds[0].winners.length], [1, 1]);
    assert.match(await w.type(BOSS2, 'end 1 real'), /is over already/);
    assert.strictEqual(w.results().length, 1);
    await w.open('test Try | 1 | 1 hour');
    assert.match(await w.type(BOSS, 'end 2'), /is over, and the result is out/);
});
test('cancel: asks for the word real too, then the post says so, the entries are gone, and nothing is ever drawn', async () => {
    const w = world(), g = await w.open('Skin | 1 | 1 day'); w.join([], '1'); await w.enter(g, '1');
    assert.match(await w.type(BOSS, 'cancel 1'), /1 entry is lost[^]*`!giveaway cancel 1 real`/);
    assert.match(await w.type(BOSS, 'cancel 1 real'), /is cancelled/);
    assert.match(said(w.posts()[0].body), /was cancelled, so there is no winner/);
    assert.deepStrictEqual([buttons(w.posts()[0].body), w.state().all], [[], []]);
    assert.match((await w.press('1', `gw:${g.id}:enter`)).heard, /is over/);
    await w.pass(2 * DAY); assert.strictEqual(w.results().length, 0);
    assert.match(await w.type(BOSS, 'cancel 1 real'), /There is no giveaway #1/);
    await w.open('Next | 1 | 1 day');
    assert.strictEqual(w.one().n, 2, 'a number is never used again');
});
test('reroll: one new winner from the others, until 7 days after the draw. Then the bot has forgotten who took part', async () => {
    const w = world(), g = await w.open('Skin | 2 | 1 hour'); w.join([], ...many(5)); await w.enter(g, ...many(5));
    assert.match(await w.type(BOSS, 'reroll 1'), /is not over yet/);
    await w.pass(HOUR + SECOND); const drawnAt = w.one().rounds[0].at;
    w.members.delete('5');
    await w.pass(DAY);
    const was = w.one().rounds[0].winners;
    let left = ['1', '2', '3', '4'].filter((id) => !was.includes(id)).length;
    for (; left; left--) assert.match(await w.type(BOSS, 'reroll 1'), /One more winner[^]*https:/);
    const all = w.one().rounds.flatMap((r) => r.winners), before = w.results().length;
    assert.strictEqual(new Set(all).size, all.length);
    assert.match(said(w.results()[1].body), /Congratulations, <@\d>![^]*one more winner for this giveaway\.[^]*Winner:\*\*[^]*send a private message/);
    assert.match(await w.type(BOSS, 'reroll 1'), /Nobody is left to draw/);
    assert.deepStrictEqual([w.results().length, w.one().rounds.length], [before, all.length - 1]);
    await w.pass(drawnAt + 7 * DAY - w.now - 1);
    assert.strictEqual(w.state().all.length, 1);
    await w.pass(1);
    assert.deepStrictEqual(w.state().all, [], 'all of it');
    assert.ok(!w.disk.includes(`"${was[0]}"`));
    assert.match(await w.type(BOSS, 'reroll 1'), /There is no giveaway #1/);
    assert.match(said(w.posts()[0].body), /This giveaway is over/, 'the posts stay');
});
test('list: the running ones, and the ones that are over while reroll works', async () => {
    const w = world();
    assert.match(await w.type(BOSS, 'list'), /No giveaway is running/);
    const a = await w.open('Skin | 1 | 1 hour'); await w.open('Gems | 3 | 2 days | both'); await w.enter(a, '1', '2');
    const list = await w.type(BOSS2, 'list');
    assert.ok(list.includes(`**#1** · Skin · 1 winner · everyone · 2 entered · ends <t:${(T0 + HOUR) / 1000}:R> · [open](https://discord.com/channels/server/c/${a.messageId})`), list);
    assert.match(list, /\*\*#2\*\* · Gems · 3 winners · XYIAN OFFICIAL and ProjectXY/);
    assert.ok(!list.includes('**Over**'));
    await w.pass(HOUR + MINUTE);
    assert.match(await w.type(BOSS2, 'list'), /\*\*Running\*\*\n\*\*#2\*\*[^]*\*\*Over\*\*\n\*\*#1\*\*/);
    for (const [typed, answer] of [['end', /Which one\?/], ['cancel all', /Which one\?/], ['reroll', /Which one\?/], ['end 9 real', /no giveaway #9/]]) assert.match(await w.type(BOSS, typed), answer, typed);
});
test('the post or its channel was deleted by hand: it ends without a winner, or an official hears who won', async () => {
    const w = world(), g = await w.open('Skin | 1 | 1 hour'); w.join([], '1'); await w.enter(g, '1');
    w.messages = w.messages.filter((m) => m.id !== g.messageId);
    await w.pass(HOUR + MINUTE); await w.pass(HOUR);
    assert.deepStrictEqual([w.results().length, w.state().all], [0, []]);
    assert.match(w.reports.at(-1).line, /its post was deleted, so it ended without a winner/);

    const early = await w.open('Third | 1 | 1 day'); w.messages = w.messages.filter((m) => m.id !== early.messageId);
    await w.enter(early, '1'); await w.pass(10 * SECOND);
    assert.deepStrictEqual(w.state().all, [], 'the next entry already shows it');

    const h = await w.open('Other | 1 | 1 hour'); await w.enter(h, '1');
    w.next('send', DOWN); await w.pass(HOUR + SECOND);                          // drawn, and not out yet
    w.lostChannels.add('c'); await w.pass(HOUR); await w.pass(HOUR);
    const asked = w.reports.filter((r) => r.act);
    assert.strictEqual(asked.length, 1);
    assert.match(asked[0].line, /could not be posted: the channel is gone[^]*Please tell the winner: <@1>/);
});
test('a test: marked everywhere, whoever started it can win it, no line in the log, and nothing in #general', async () => {
    const w = world();
    assert.match(await w.type(BOSS, 'test'), /preview[^]*A prize that does not exist[^]*🧪 This is a test\. There is no prize/);
    await w.press(BOSS, `gw:${w.state().drafts[0].id}:start`); w.join([], BOSS);
    const g = w.one();
    assert.match(said(w.posts()[0].body), /In a test, whoever started it can win too[^]*🧪/);
    assert.match((await w.press(BOSS, `gw:${g.id}:enter`)).heard, /You are in[^]*🧪/);
    await w.pass(5 * MINUTE + SECOND);
    assert.match(said(w.results()[0].body), new RegExp(`Congratulations, <@${BOSS}>![^]*In a real giveaway, the winner would now write[^]*🧪`));
    assert.match(said(w.posts()[0].body), /over[^]*🧪/);
    assert.match(await w.type(BOSS, 'list'), /#1\*\* · 🧪 test/);
    assert.deepStrictEqual(w.reports, []);
});
test('what older or broken files hold does not stop the bot, and a press on anything else is not answered', async () => {
    const w = world();
    for (const disk of ['null', '{}', '[]', '{"all":{}}', '"x"']) { w.disk = disk; w.start(); assert.match(await w.type(BOSS, 'list'), /No giveaway is running/, disk); await w.tick(); }
    for (const id of ['pv:x:0', 'pc:x:send', 'gw:x:nothing', 'gw::enter', 'gw:x:enter:1']) assert.deepStrictEqual((await w.press('1', id)).kinds, [], id);
    const i = { customId: 'gw:x:enter', isButton: () => false, reply: () => assert.fail('a menu') }; await w.desk.interaction(i);
});

// ── `!forget` ───────────────────────────────────────────────────────────────
// lib/forget-member-desk.js calls removeMember(), and later replace() with what is clean.

/** The file, and nothing of `id` in it. */
const without = (w, id) => assert.ok(!w.disk.includes(`"${id}"`), w.disk);
const twoWins = (order, id, count = 2) => order.filter((x) => x !== id).slice(0, count);

test('withoutMember: from an open giveaway they are gone as if they had taken their entry back. Nothing else changes, and the second time nothing at all', () => {
    const open = giveaway({ entries: ['1', '2', '3'] }), other = giveaway({ id: 'g2', n: 8, entries: ['3'] }), draft = (id, by) => ({ id, by, at: T0 });
    const state = Object.freeze({ last: 8, drafts: [draft('a', '2'), draft('b', BOSS)], all: [Object.freeze(open), Object.freeze(other)] }), next = G.withoutMember(state, '2');
    assert.deepStrictEqual(next, { last: 8, drafts: [draft('b', BOSS)], all: [{ ...open, entries: ['1', '3'] }, other] });
    assert.strictEqual(next.all[1], other);
    assert.strictEqual(G.withoutMember(next, '2'), next);
    assert.strictEqual(G.withoutMember(state, '9'), state);
    assert.match(said(body(G.post(next.all[0], T0))), /\*\*2\*\* people have entered/);
});
test('PROOF that forgetting somebody changes no draw: whoever it is, the others keep their order and their wins, and no `reroll` can find them', () => {
    const ids = many(5), g = giveaway({ entries: ids, winners: 2 });
    for (const id of ids) {
        const drawn = G.withRound(g, 2, T0), { order } = drawn.rounds[0], after = G.withoutMember({ last: 7, drafts: [], all: [drawn] }, id).all[0];
        assert.deepStrictEqual(after.rounds[0].order, order.filter((x) => x !== id), 'the saved order, without a new shuffle');
        const won = G.withWinners(drawn, order.slice(0, 2)), done = G.withLast(won, { messageId: '9' }), later = G.withoutMember({ last: 7, drafts: [], all: [done] }, id).all[0];
        assert.deepStrictEqual(later.rounds, [{ ...done.rounds[0], winners: order.slice(0, 2).filter((x) => x !== id) }]);
        // Every answer that randomInt could give: the rest is still drawn evenly, and nobody who was forgotten or has won.
        const rest = order.slice(2).filter((x) => x !== id), seen = everyOrder((places, r) => G.withRound(later, 1, T0, r).rounds[1].order.map((x) => String(rest.indexOf(x))), rest.length);
        assert.ok(isEven(seen, rest.length) && !Object.keys(seen).some((x) => x.includes('-1')), JSON.stringify(seen));
    }
});
test('withoutMember: how many entered stays true once it is drawn, and so does every sentence about why there are fewer winners', () => {
    const forget = (g, ...ids) => ids.reduce((state, id) => G.withoutMember(state, id), { last: 7, drafts: [], all: [g] }).all[0];
    const drawn = (winners, more) => G.withWinners(G.withRound(giveaway({ entries: many(3), ...more }), 2, T0), winners), text = (g) => said(body(G.result(g, 0, 'https://x.example/1')));
    assert.match(text(forget(drawn(['1', '2']), '3')), /<@1> and <@2>![^]*3 people entered\.\n/);
    assert.match(text(forget(drawn(['1', '2']), '2')), /Congratulations, <@1>![^]*3 people entered\. There is only 1 winner this time\./);
    assert.match(text(forget(drawn(['1', '2', '3'], { winners: 3 }), '2')), /3 people entered\.\n/, 'as many as were to be drawn');
    assert.match(text(forget(G.withWinners(G.withRound(giveaway({ entries: many(4) }), 3, T0), ['1', '2', '3']), '2')), /4 people entered\. There are only 2 winners this time\./);
    for (const [g, n] of [[forget(drawn(['1', '2']), '1', '2'), '3 people'], [forget(drawn(['1', '2']), '1', '2', '3'), '3 people'], [forget(G.withWinners(G.withRound(giveaway({ entries: ['1'] }), 1, T0), ['1']), '1'), '1 person']]) {
        assert.ok(text(g).includes(`${n} entered, but nobody wins this time.`), text(g));
        assert.ok(!/Congratulations|left the server|Nobody entered|send a private/.test(text(g)) && /Thank you to everybody/.test(text(g)), text(g));
    }
    const over = { ...G.withLast(forget(drawn(['1', '2']), '1', '2', '3'), { messageId: '9' }), shown: true };
    assert.match(said(body(G.post(over, T0, 'https://x.example/1'))), /over\. 3 people entered\. \[See/);
    assert.match(said(body(G.list([over], T0, () => 'https://x.example/2'))), /3 entered/);
    assert.match(G.text.nobodyLeft(over), /Nobody is left to draw[^]*everybody who entered has won or cannot win any more\. Nothing was posted/);
    assert.match(G.text.log.drawn(over, 'x'), /3 people entered/);
});
test('withoutMember, whoever started it: no text has a hole where the name was, and while it is open they still cannot win it', () => {
    const forget = (g) => G.withoutMember({ last: 7, drafts: [], all: [g] }, BOSS).all[0], why = (g, userId) => G.refusal(g, { userId, roles: [] });
    const open = forget(giveaway({ entries: ['1', '2'] }));
    assert.deepStrictEqual([open.by, why(open, BOSS), why(open, '1'), JSON.stringify(open).includes(BOSS)], [null, 'starter', null, false]);
    assert.strictEqual(forget(giveaway({ test: true })).starter, undefined, 'in a test they can, so there is nothing to keep');
    const drawn = G.withWinners(G.withRound(open, 1, T0), ['1']);
    assert.strictEqual('starter' in drawn, false, 'nobody can enter any more, so that goes too');
    assert.strictEqual(forget(G.withRound(giveaway({ entries: ['1'] }), 1, T0)).starter, undefined);
    assert.match(said(body(G.result(drawn, 0, 'https://x.example/1'))), /\*\*Winner:\*\* to get your prize, ask an official\./);
    assert.match(said(body(G.result({ ...drawn, test: true }, 0, 'https://x.example/1'))), /the winner would now write to an official to get the prize/);
    const texts = [G.text.log.started(open, 'x'), G.text.log.dropped(open), G.text.log.lost(drawn, drawn.rounds[0], 'no'), G.text.log.cancelled(open, BOSS2), said(body(G.post(open, T0)))];
    for (const t of texts) assert.ok(!/null|undefined|<@>/.test(t), t);
    assert.match(texts[0], /started by an official/); assert.match(texts[1], /could not be posted\. The command has to be typed again\./); assert.ok(!/The prize comes from/.test(texts[2]));
});
test('removeMember, open: they cannot win any more, the number on the post goes down, and they can enter again like anybody', async () => {
    for (let run = 0; run < 10; run++) {
        const w = world(), g = await w.open('Skin | 3 | 1 hour'); w.join([], ...many(3)); await w.enter(g, ...many(3)); await w.pass(MINUTE);
        await w.desk.removeMember('2'); without(w, '2');
        await w.pass(2 * SECOND);
        assert.match(said(w.posts()[0].body), /\*\*2\*\* people have entered/);
        if (run) { await w.pass(HOUR); assert.deepStrictEqual([...w.one().rounds[0].winners].sort(), ['1', '3']); assert.match(said(w.results()[0].body), /2 people entered, and all of them win/); }
        else { assert.match((await w.press('2', `gw:${g.id}:out`)).heard, /not in this giveaway/); await w.enter(g, '2'); }
    }
});
test('removeMember, whoever started it: they cannot get into it, the winners hear whom to ask, and their preview is gone', async () => {
    const w = world(), g = await w.open('Skin | 1 | 1 hour'); w.join([], '1', BOSS); await w.enter(g, '1'); await w.pass(MINUTE);
    await w.type(BOSS, 'Another | 1 | 1 hour'); const [on] = w.previews(), { id } = w.state().drafts[0];
    await w.desk.removeMember(BOSS); without(w, BOSS);
    assert.match((await w.press(BOSS, `gw:${g.id}:enter`)).heard, /You started this giveaway, so you cannot win it/);
    assert.match((await w.press(BOSS2, `gw:${id}:start`, { on })).heard, /does not work any more\. Type the command again/);
    assert.deepStrictEqual([w.previews().length, w.posts().length], [0, 1]);
    await w.pass(HOUR);
    assert.match(said(w.results()[0].body), /Congratulations, <@1>![^]*to get your prize, ask an official\./);
    assert.strictEqual(w.one().starter, undefined);
});
test('removeMember in the middle of the draw: the saved order goes on without them, wherever they were in it. Also for a `reroll`', async () => {
    for (let place = 0; place < 4; place++) for (const again of [false, true]) {
        const w = world(), g = await w.open(`Skin | ${again ? 1 : 2} | 1 hour`), ids = many(again ? 5 : 4); w.join([], ...ids); await w.enter(g, ...ids);
        if (again) await w.pass(HOUR + SECOND);
        w.next('member', ...Array(9).fill(DOWN));
        if (again) await w.type(BOSS, 'reroll 1'); else await w.pass(HOUR + SECOND);
        const k = again ? 1 : 0, { order, winners } = w.one().rounds[k], gone = order[place];
        assert.deepStrictEqual([order.length, winners], [4, undefined]);
        await w.desk.removeMember(gone); without(w, gone);
        w.trouble = {}; await w.restart(); await w.pass(5 * MINUTE);
        assert.deepStrictEqual(w.one().rounds[k].winners, twoWins(order, gone, again ? 1 : 2), `place ${place}`);
        assert.deepStrictEqual(pings(w.results().at(-1).body), w.one().rounds[k].winners);
        for (let n = 0; n < 5; n++) await w.type(BOSS, 'reroll 1');
        assert.ok(!w.one().rounds.flatMap((r) => r.winners).includes(gone), 'never, however often one more is drawn');
        assert.strictEqual(w.one().rounds.flatMap((r) => r.winners).length, ids.length - 1, 'and everybody else could be');
    }
});
test('removeMember while the result goes out: that ends first. Then they are out of it, and nobody else has lost or won anything', async () => {
    const w = world(), g = await w.open('Skin | 2 | 1 hour'); w.join([], ...many(5)); await w.enter(g, ...many(5));
    w.now += HOUR; w.timers = [];
    w.desk.tick();                                                              // no flush: it is in the middle of it
    const gone = w.one().rounds[0]?.order[0] ?? '1', forgetting = w.desk.removeMember(gone);
    assert.strictEqual(w.results().length, 0);
    await flush(); await forgetting;
    const [r] = w.results(), named = pings(r.body);
    assert.strictEqual(named.length, 2, 'the result was drawn and sent as it was');
    assert.deepStrictEqual([w.one().rounds[0].winners, w.one().rounds[0].messageId, w.one().shown], [named.filter((x) => x !== gone), r.id, true]);
    without(w, gone);
    await w.restart(); await w.pass(HOUR);
    assert.strictEqual(w.results().length, 1);
    while (/One more winner/.test(await w.type(BOSS, 'reroll 1')));
    assert.deepStrictEqual(w.one().rounds.flatMap((x) => x.winners).sort(), many(5).filter((x) => x !== gone));
});
test('removeMember is not done before a post that is on its way is out: after it nothing with their name can appear any more', async () => {
    for (const what of ['the giveaway', 'the result', 'one more winner']) {
        const w = world(); w.join([], ...many(4)); let open;
        const slowly = (fn) => { w.hold = { what: 'send', until: new Promise((done) => { open = done; }) }; const sends = w.ops.filter((x) => x === 'send').length; const run = fn(); return flush().then(() => { assert.strictEqual(w.ops.filter((x) => x === 'send').length, sends + 1, what); return { run }; }); };
        let going, gone = BOSS;
        if (what === 'the giveaway') {
            await w.type(BOSS, 'Skin | 1 | 1 hour'); const [on] = w.previews();
            going = await slowly(() => w.press(BOSS, `gw:${w.state().drafts[0].id}:start`, { on }));
        } else {
            const g = await w.open('Skin | 1 | 1 hour'); await w.enter(g, ...many(4)); if (what === 'one more winner') await w.pass(HOUR + SECOND);
            going = await slowly(() => (what === 'one more winner' ? w.type(BOSS, 'reroll 1') : w.type(BOSS, 'end 1 real')));
            [gone] = w.one().rounds.at(-1).winners;
        }
        let ended = false;
        const forgetting = w.desk.removeMember(gone).then(() => { ended = true; });
        await flush();
        assert.deepStrictEqual([ended, w.disk.includes(`"${gone}"`)], [false, true], what);
        w.hold = null; open(); await forgetting; await going.run;
        without(w, gone);
        const { messageId, rounds } = w.one();
        assert.ok(messageId && rounds.every((r) => r.messageId && !r.lost), `${what}: it is out, and the bot knows where`);
        assert.strictEqual(w.results().length, { 'the giveaway': 0, 'the result': 1, 'one more winner': 2 }[what]);
    }
});
test('removeMember of a winner before the result could go out: it names the others, says nothing wrong, and one more can be drawn', async () => {
    for (const count of [2, 1]) {
        const w = world(), g = await w.open(`Skin | ${count} | 1 hour`); w.join([], ...many(4)); await w.enter(g, ...many(4));
        w.next('send', ...Array(9).fill(FORBIDDEN)); await w.pass(HOUR + SECOND);
        const [gone, ...others] = w.one().rounds[0].winners;
        await w.desk.removeMember(gone); without(w, gone);
        w.trouble = {}; await w.restart(); await w.pass(MINUTE);
        assert.deepStrictEqual(w.results().map((r) => pings(r.body)), [others]);
        assert.match(said(w.results()[0].body), count === 2 ? /4 people entered\. There is only 1 winner this time\./ : /4 people entered, but nobody wins this time\./);
        assert.match(await w.type(BOSS, 'reroll 1'), /One more winner/);
        assert.ok(![gone, ...others].includes(pings(w.results()[1].body)[0]));
    }
});
test('removeMember of the one more winner before anybody heard of it: nothing is posted without a winner, and `reroll` draws the next one', async () => {
    const w = world(), g = await w.open('Skin | 1 | 1 hour'); w.join([], ...many(4)); await w.enter(g, ...many(4)); await w.pass(HOUR + SECOND);
    w.next('send', FORBIDDEN); await w.type(BOSS, 'reroll 1');
    const [gone] = w.one().rounds[1].winners;
    await w.desk.removeMember(gone); without(w, gone);
    await w.pass(HOUR); await w.restart(); await w.pass(HOUR);
    assert.deepStrictEqual([w.results().length, w.reports.filter((r) => r.act)], [1, []]);
    assert.match(await w.type(BOSS, 'reroll 1'), /One more winner/);
    assert.deepStrictEqual([w.results().length, w.one().rounds.length, pings(w.results()[1].body)], [2, 3, w.one().rounds[2].winners]);
});
test('removeMember when only the answer of Discord got lost: the result is out, with their name, and it is not sent again', async () => {
    for (const again of [false, true]) {
        const w = world(), g = await w.open('Skin | 1 | 1 hour'); w.join([], ...many(3)); await w.enter(g, ...many(3));
        if (again) await w.pass(HOUR + SECOND);
        w.next('send', 'lost'); if (again) await w.type(BOSS, 'reroll 1'); else await w.pass(HOUR + SECOND);
        const k = again ? 1 : 0, sent = w.results().at(-1), [gone] = w.one().rounds[k].winners;
        assert.strictEqual(w.one().rounds[k].messageId, undefined);
        await w.desk.removeMember(gone); without(w, gone);
        assert.deepStrictEqual([w.one().rounds[k].messageId, w.one().rounds[k].lost], [sent.id, undefined]);
        await w.pass(HOUR);
        assert.strictEqual(w.results().length, k + 1);
    }
});
test('replace: somebody who is taken out while the bot asks Discord who may win is not drawn', async () => {
    const w = world(), g = await w.open('Skin | 3 | 1 hour'); w.join([], ...many(4)); await w.enter(g, ...many(4));
    w.now += HOUR; w.timers = []; w.desk.tick();
    for (let k = 0; !w.ops.includes('member') && k < 100; k++) await new Promise((done) => setImmediate(done));
    const { order } = w.one().rounds[0];
    assert.strictEqual(w.desk.replace(G.withoutMember(w.desk.state(), order[0])), true);
    await flush();
    assert.deepStrictEqual([w.one().rounds[0].winners, pings(w.results()[0].body)], [order.slice(1), order.slice(1)]);
    without(w, order[0]);
});
test('removeMember and replace: no file for somebody who is in none, and a save that fails changes nothing and says so', async () => {
    const w = world();
    await w.desk.removeMember('1');
    assert.strictEqual(w.disk, null);
    const g = await w.open(); await w.enter(g, '1', '2'); await w.pass(MINUTE);
    const before = w.disk, saves = w.ops.length;
    await w.desk.removeMember('9');
    assert.deepStrictEqual([w.disk, w.ops.length], [before, saves]);
    w.full = true;
    await w.desk.removeMember('1');
    assert.deepStrictEqual([w.desk.replace(G.withoutMember(w.desk.state(), '1')), w.disk, w.desk.state().all[0].entries], [false, before, ['1', '2']], 'what is in the file and what the bot knows stay the same');
    w.full = false;
    assert.strictEqual(w.desk.replace(G.withoutMember(w.desk.state(), '1')), true);
    without(w, '1'); await w.pass(2 * SECOND);
    assert.match(said(w.posts()[0].body), /\*\*1\*\* person has entered/);
});
test('a giveaway that is cancelled, or never got its result, keeps nothing of whoever started it', async () => {
    const w = world(), g = await w.open('Skin | 1 | 1 day'); await w.enter(g, '1'); await w.pass(MINUTE); await w.desk.removeMember(BOSS);
    assert.ok(w.one().starter);
    w.next('edit', DOWN); await w.type(BOSS2, 'cancel 1 real');
    assert.deepStrictEqual([w.one().starter, w.one().by, w.one().entries], [undefined, null, []]);
});

// ── Names for the officials ─────────────────────────────────────────────────

test('officials who have to tell the winners read their names too, also after a restart: the app does not show everybody it is asked to tag', async () => {
    const w = await stuck('send', 'Skin | 2 | 1 hour | pxy'), { winners } = w.one().rounds[0];
    for (const id of many(4)) w.names.set(id, [`user_${id}`, 'In the server']);
    const names = `\`user_${winners[0]}\` · <@${winners[0]}> and \`user_${winners[1]}\` · <@${winners[1]}>.`;
    w.alive.yes = false; w.timers = []; w.start(); await w.tick();              // a restart, and it still may not post
    assert.strictEqual(w.results().length, 0);
    const heard = await w.type(BOSS, 'cancel 1 real');
    assert.ok(heard.includes(`Please tell the winners: ${names}`), heard);
    assert.ok(w.reports.at(-1).act && w.reports.at(-1).line.includes(names), w.reports.at(-1).line);

    const x = await stuck('send'), [winner] = x.one().rounds[0].winners; x.names.set(winner, ['ana_x', 'ana_x']);
    for (let d = 0; d < 8; d++) await x.pass(DAY);
    assert.ok(x.reports.at(-1).line.includes(`\`ana_x\` · <@${winner}>`), x.reports.at(-1).line);

    const y = world(); y.join([], '1'); y.names.set('1', ['ana_x', 'Ana']); const g = await y.open('Skin | 1 | 1 hour'); await y.enter(g, '1');
    y.next('send', () => { y.lostChannels.add('c'); return NO_CHANNEL(); });
    assert.match(await y.type(BOSS, 'end 1 real', { channel: 'd' }), /Please tell the winner: \*\*Ana\*\* · `ana_x` · <@1>\./);
});
test('20 winners with the longest names: what the officials read still fits, and names everybody', () => {
    const ids = Array.from({ length: 20 }, (_, k) => '7'.repeat(17) + String(100 + k)), nameOf = (id) => [`${id.slice(-3)}${'u'.repeat(29)}`, 'N'.repeat(32)];
    const g = giveaway({ prize: 'W'.repeat(200), winners: 20, by: '7'.repeat(20), entries: ids }), done = G.withWinners(G.withRound(g, 20, T0), ids), [round] = done.rounds;
    for (const t of [G.text.gaveUp(done, round, nameOf), G.text.unposted(done, round, nameOf), G.text.log.lost(done, round, 'W'.repeat(200), nameOf)]) {
        assert.ok(t.length <= 2000, `${t.length} characters`);
        for (const id of ids) assert.ok(t.includes(`<@${id}>`) && t.includes(nameOf(id)[0]), id);
    }
});

// ── The ping ────────────────────────────────────────────────────────────────

test('a giveaway for everyone pings the role and nobody else, and has the button beside Enter. No edit, no draw and no preview pings', async () => {
    const w = world(ringer()); w.join([], '1', '2', '3');
    await w.type(BOSS, 'Skin | 1 | 1 day');
    assert.ok(!said(w.previews()[0].body).includes('🔔') && !rows(w.previews()[0].body.components).flat().includes(BUTTON) && w.bells.asked.length === 0);
    await w.press(BOSS, `gw:${w.state().drafts[0].id}:start`);
    const [post] = w.posts();
    assert.deepStrictEqual([post.body.allowed_mentions, w.bells.asked], [ONLY, ['giveaway']]);
    assert.ok(said(post.body).endsWith(`\n${TAG_LINE}`), said(post.body));
    assert.deepStrictEqual([rows(post.body.components), hasButton(post.body)], [[[`gw:${w.one().id}:enter`, BUTTON]], true]);
    assert.match(said(post.body), /-# Press the button \*\*Enter\*\* to take part\. Press it again/, 'there are two buttons, so it says which');
    assert.ok(!said(post.body).includes('notifications'), 'nobody has to type anything');
    await w.enter(w.one(), '1', '2'); await w.pass(HOUR);
    assert.ok(post.edits > 0);
    assert.deepStrictEqual([post.body.allowed_mentions, said(post.body).endsWith(`\n${TAG_LINE}`), hasButton(post.body)], [{ parse: [] }, true, true]);
    await w.pass(DAY);
    assert.strictEqual(w.results().length, 1);
    assert.deepStrictEqual([said(post.body).includes('🔔'), rows(post.body.components)], [false, []], 'over');
    for (const m of w.messages) assert.ok(!m.body.allowed_mentions?.roles?.length);
    assert.deepStrictEqual(w.bells.asked, ['giveaway']);
});
test('one for a guild, and a test: no ping, no line and no button, because not everybody with the role could win it', async () => {
    for (const typed of ['Skin | 1 | 1 day | xyian', 'Skin | 1 | 1 day | pxy', 'Skin | 1 | 1 day | both', 'test Skin | 1 | 1 day']) {
        const w = world(ringer());
        await w.open(typed);
        const [post] = w.posts();
        assert.deepStrictEqual([post.body.allowed_mentions, said(post.body).includes('🔔'), w.bells.asked, 'bell' in w.one(), rows(post.body.components)], [{ parse: [] }, false, [], false, [[`gw:${w.one().id}:enter`]]], typed);
    }
});
test('nobody has the role: only the button. Without a role everything is as it was', async () => {
    const w = world(ringer({ role: null })); await w.open();
    assert.deepStrictEqual([w.posts()[0].body.allowed_mentions, said(w.posts()[0].body).includes('🔔'), hasButton(w.posts()[0].body)], [{ parse: [] }, false, true]);
    const none = world({ bell: async () => null }), before = world(); await none.open(); await before.open();
    const like = (x) => JSON.stringify([x.messages, x.state()]).replaceAll(x.one().id, 'ID');
    assert.strictEqual(like(none), like(before));
    assert.match(said(none.posts()[0].body), /-# Press the button to enter\. Press it again/, 'there is only one');
});
test('one with a ping whose answer got lost is found by its button, and one from before there were pings ends as before', async () => {
    const w = world(ringer()); w.join([], '1');
    await w.type(BOSS, 'Skin | 1 | 1 day');
    w.next('send', 'lost');
    await w.press(BOSS, `gw:${w.state().drafts[0].id}:start`); await w.pass(5 * MINUTE);
    assert.deepStrictEqual([w.posts().length, w.one().messageId, w.one().bell], [1, w.posts()[0].id, { role: '77' }]);
    await w.enter(w.one(), '1'); await w.pass(HOUR);
    assert.ok(said(w.posts()[0].body).endsWith(`\n${TAG_LINE}`) && hasButton(w.posts()[0].body));

    const old = world(); old.join([], '1'); await old.open('Skin | 1 | 1 day');
    old.bells = ringer(); await old.restart(); await old.enter(old.one(), '1'); await old.pass(HOUR);
    assert.ok(old.posts()[0].edits > 0);
    assert.deepStrictEqual(rows(old.posts()[0].body.components), [[`gw:${old.one().id}:enter`]], 'changed, and without the button');
    await old.pass(2 * DAY);
    assert.deepStrictEqual([old.results().length, old.posts().length, said(old.posts()[0].body).includes('🔔')], [1, 1, false]);
});

(async () => {
    const quiet = {}; for (const k of ['warn', 'error']) { quiet[k] = console[k]; console[k] = () => {}; }     // the desk talks about what goes wrong here on purpose
    process.on('unhandledRejection', (e) => { quiet.error(`  ✗ an error nobody caught: ${e.stack}`); process.exit(1); });
    let passed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { quiet.error(`  ✗ ${name}\n    ${e.message}\n${String(e.stack).split('\n').filter((l) => /giveaway/.test(l)).slice(0, 4).join('\n')}`); process.exitCode = 1; }
    }
    console.log(`\n${passed}/${tests.length} passed`);
})();
