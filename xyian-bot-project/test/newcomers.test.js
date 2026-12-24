'use strict';

// New members: who gets what, once, and what is left of them after 7 days. Run:
//   node xyian-bot-project/test/newcomers.test.js
//
// The rules (lib/newcomers.js) and the Discord half (lib/newcomers-desk.js) against a small
// Discord that can stop at any moment. The real bot.js is in newcomers.bot.test.js.

const assert = require('assert');
const { SnowflakeUtil, DiscordAPIError } = require('discord.js');
const N = require('../lib/newcomers');
const { createNewcomers } = require('../lib/newcomers-desk');
const { hello, publicWelcome, dmWelcome } = require('../lib/welcome');

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const at = (iso) => Date.parse(iso);
const START = at('2027-01-05T12:00:00Z');
/** Discord refuses, as discord.js throws it. */
const no = (message, code, status) => new DiscordAPIError({ message, code }, code, status, 'POST', 'https://discord.com/api', {});
/** No answer in time, as discord.js throws it after its last try. It has a `code` as well: 20. */
const noAnswer = () => new DOMException('This operation was aborted', 'AbortError');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ── The rules ───────────────────────────────────────────────────────────────

/** Everybody in `people`: [id, joined, wrote, left], 7 days later. */
const counted = (since, people) => people.reduce((state, [id, joined, wrote, left]) => {
    let next = N.join(state, id, at(joined));
    if (wrote) next = N.wrote(next, id, at(joined) + HOUR);
    return N.count(next, id, { left: Boolean(left), now: at(joined) + 7 * DAY });
}, N.readState(null, at(since)));

test('the report on a Sunday is about the week that ended 7 days before, from Sunday to Saturday', () => {
    const state = counted('2026-12-01T00:00:00Z', [
        ['before', '2027-01-02T23:59:59Z', true], ['a', '2027-01-03T00:00:00Z', true], ['b', '2027-01-06T12:00:00Z', true, true], ['c', '2027-01-09T23:59:59Z'], ['after', '2027-01-10T00:00:00Z', true],
    ]);
    const sunday = at('2027-01-17T18:00:00Z');          // 10 AM in Los Angeles
    assert.deepStrictEqual(N.weekLine(state, sunday), { joined: 3, week: '2027-01-03', text: '**New members, 3 January to 9 January:** 3 joined. In their first 7 days 2 of them wrote something, and 1 left again.' });
    for (const later of [HOUR, 6 * DAY]) assert.deepStrictEqual(N.weekLine(state, sunday + later), N.weekLine(state, sunday), '!syncreport in between says the same');
});
test('everybody in that week has had their 7 days when it is reported', () => {
    for (const day of ['2027-01-03', '2027-03-14', '2027-11-07']) {
        const lastMoment = at(`${day}T00:00:00Z`) + 7 * DAY - 1;
        assert.ok(N.isOver({ at: lastMoment }, at(`${day}T00:00:00Z`) + 14 * DAY), day);
        assert.ok(!N.isOver({ at: lastMoment }, lastMoment + 7 * DAY - 1), day);
    }
});
test('nothing is said about a week before the counting began, and the first one starts where it began', () => {
    const state = counted('2026-12-24T20:00:00Z', [['a', '2026-12-25T00:00:00Z']]);
    assert.strictEqual(N.weekLine(state, at('2026-12-27T18:00:00Z')), null);
    assert.match(N.weekLine(state, at('2027-01-03T18:00:00Z')).text, /^\*\*New members, 24 December to 26 December:\*\* 1 joined/);
    assert.deepStrictEqual(N.weekLine(state, at('2027-01-10T18:00:00Z')), { joined: 0, week: '2026-12-27', text: '**New members, 27 December to 2 January:** nobody joined.' });
});
test('counted means forgotten: no id is left, and old weeks go', () => {
    const state = counted('2026-12-01T00:00:00Z', [['member-one', '2026-12-08T00:00:00Z', true], ['member-two', '2027-01-04T00:00:00Z', true]]);
    assert.doesNotMatch(JSON.stringify(state), /member-/);
    assert.deepStrictEqual(Object.keys(state.weeks), ['2027-01-03'], 'the one from December has been reported');
});
test('writing counts for 7 days, and for nobody who is not new', () => {
    const state = N.join(N.readState(null, 0), 'a', 0);
    assert.strictEqual(N.wrote(state, 'b', HOUR), state);
    assert.strictEqual(N.wrote(state, 'a', 7 * DAY), state);
    const active = N.wrote(state, 'a', 7 * DAY - 1);
    assert.strictEqual(active.people.a.wrote, true);
    assert.strictEqual(N.wrote(active, 'a', HOUR), active, 'saved once, not with every message');
});
test('a damaged file never stops the bot', () => {
    for (const broken of [null, undefined, [], 'x', 7, { people: 'x', weeks: 3 }, { since: 'soon', people: { a: null, b: { at: 'x' }, c: 5 }, weeks: { '2027-01-03': { joined: 'x' } } }]) {
        assert.deepStrictEqual(N.readState(broken, 5), { since: 5, people: {}, weeks: {} }, JSON.stringify(broken));
    }
    const good = { since: 1, people: { a: { at: 2, wrote: true } }, weeks: { '2027-01-03': { joined: 1, wrote: 0, left: 0 } } };
    assert.deepStrictEqual(N.readState(good, 5), good);
});

test('forgotten within the 7 days: the row goes, and the week keeps the numbers it had', () => {
    const [ana, ben, cat] = ['2027-01-03T10:00:00Z', '2027-01-04T10:00:00Z', '2027-01-05T10:00:00Z'].map(at);
    const all = N.wrote(N.wrote(N.join(N.join(N.join(N.readState(null, ana), 'ana', ana), 'ben', ben), 'cat', cat), 'ana', ana + HOUR), 'ben', ben + HOUR);
    const over = (state) => ['ana', 'ben', 'cat'].reduce((s, id) => N.count(s, id, { left: id === 'cat', now: ana + 9 * DAY }), state);
    const gone = N.withoutMember(all, 'ana');
    assert.doesNotMatch(JSON.stringify(gone), /ana/);
    assert.deepStrictEqual(gone.weeks, { '2027-01-03': { joined: 1, wrote: 1, left: 0 } }, 'counted at once, because nobody looks later');
    assert.deepStrictEqual([gone.people.ben, gone.people.cat, gone.since], [all.people.ben, all.people.cat, all.since]);
    assert.deepStrictEqual(over(gone).weeks, over(all).weeks);
    assert.strictEqual(N.withoutMember(gone, 'ana'), gone, 'not counted twice');
    assert.strictEqual(N.withoutMember(all, 'dee'), all);
    for (const broken of [{ people: { ana: null } }, { people: { ana: { at: 'x' } }, weeks: {} }]) assert.doesNotMatch(JSON.stringify(N.withoutMember(broken, 'ana')), /ana|joined/, 'a damaged row goes without a number');
});
test('somebody who is not counted joins: no note whether they wrote, and no number afterwards', () => {
    let state = N.join(N.readState(null, 0), 'ana', START, { uncounted: true });
    assert.deepStrictEqual(state.people.ana.todo, N.STEPS, 'the welcome is the same');
    for (const step of N.STEPS) state = N.done(state, 'ana', step);
    assert.deepStrictEqual(state.people.ana, { at: START, uncounted: true });
    assert.strictEqual(N.wrote(state, 'ana', START + HOUR), state);
    assert.strictEqual(N.back(state, 'ana', START + DAY).people.ana.uncounted, true, 'also when they leave and come back once more');
    for (const after of [N.count(state, 'ana', { left: true, now: START + 7 * DAY }), N.withoutMember(state, 'ana')]) assert.deepStrictEqual([after.people, after.weeks], [{}, {}]);
});

// ── A small Discord ─────────────────────────────────────────────────────────

const ELDER = 'elder', GENERAL = 'g', CROSS = 'x';
const never = new Promise(() => {});

/**
 * Our server. `run()` starts the bot on it, with what the last one saved. `stop` = { at: 5, answered: false } pulls the
 * plug at the fifth thing the bot does: before it happens, or after it, but before the bot hears of it.
 */
function world() {
    const w = { now: START, saved: null, channels: { [GENERAL]: [], [CROSS]: [] }, members: new Map(), roles: new Set(), lines: [], tracked: new Set(), dms: new Map(), log: [], refuse: () => null, calls: 0, forgotten: {}, waits: null, caught: new Set() };
    let nextId = 1;
    const post = (channelId, authorId, body) => { const m = { id: `m${nextId++}`, author: { id: authorId }, channelId, at: w.now, reactions: [], embeds: [], ...body }; (w.channels[channelId] ??= []).push(m); return m; };
    w.post = post;
    w.person = (id, { bot = false } = {}) => ({ id, bot });

    w.run = ({ stop } = {}) => {
        let count = 0, dead = false;
        /** One thing the bot does to the world. */
        const does = (what, act) => {
            if (dead) return { hangs: true };
            const last = stop && ++count === stop.at;
            if (last && !stop.happens) { dead = true; return { hangs: true }; }
            w.calls++;
            const problem = w.refuse(what);
            if (problem) throw problem;
            const result = act();
            if (last) { dead = true; return { hangs: true }; }
            return { result };
        };
        /** `w.waits` = [what, promise]: Discord takes as long as the promise for that one. */
        const call = async (what, act) => { const { hangs, result } = does(what, act); if (w.waits?.[0] === what) await w.waits[1]; return hangs ? never : result; };
        const sentIn = (channelId) => (m) => ({ id: m.id, react: (e) => call(`react ${e} ${channelId}`, () => { if (!m.reactions.includes(e)) m.reactions.push(e); }) });
        const send = (channelId) => (body) => call(`send ${channelId}`, () => post(channelId, ELDER, body)).then(sentIn(channelId));

        const memberOf = (id) => {
            const p = w.members.get(id);
            return {
                id, joinedTimestamp: p.joined, guild,
                user: { id, username: `${id}_name`, bot: p.bot, displayAvatarURL: () => 'https://example.com/a.png', send: send(`dm-${id}`), createDM: () => call(`open dm-${id}`, () => ({ id: `dm-${id}` })) },
                roles: { cache: { has: (role) => w.roles.has(`${id} ${role}`) }, add: (role) => call('role', () => { if (!w.members.has(id)) throw no('Unknown Member', 10007, 404); w.roles.add(`${id} ${role.id}`); }) },
            };
        };
        const guild = {
            id: 'our-server', roles: { cache: new Map([['r', { id: 'r', name: 'ArchAddict' }]]) },
            members: {
                fetch: ({ user }) => call('members', () => {
                    if (!w.members.has(user)) throw no('Unknown Member', 10007, 404);
                    return memberOf(user);
                }),
                list: ({ limit, after }) => call('members', () => new Map([...w.members.keys()].sort().filter((id) => !after || id > after).slice(0, limit).map((id) => [id, memberOf(id)]))),
            },
        };
        guild.roles.cache.find = (fn) => [...guild.roles.cache.values()].find(fn);
        const rest = {
            get: (route, { query }) => call(`look ${route}`, () => {
                const all = w.channels[route.split('/')[2]] || [], after = query.get('after'), known = all.findIndex((m) => m.id === after);
                const later = known >= 0 ? all.slice(known + 1) : all.filter((m) => m.at > SnowflakeUtil.timestampFrom(after));
                return later.slice(0, Number(query.get('limit'))).reverse();
            }),
            put: (route) => call(`react ${route}`, () => { const [, , channelId, , id, , e] = route.split('/'); const m = w.channels[channelId].find((x) => x.id === id); if (!m.reactions.includes(decodeURIComponent(e))) m.reactions.push(decodeURIComponent(e)); }),
        };
        const desk = createNewcomers({
            client: { user: { id: ELDER }, rest, channels: { fetch: async (id) => ({ send: send(id) }) } }, server: () => guild, state: JSON.parse(JSON.stringify(w.saved)), now: () => w.now, emoji: '🤖',
            save: (state) => { does('save', () => { w.saved = JSON.parse(JSON.stringify(state)); }); return true; },
            report: (line) => call('line', () => { w.lines.push(line); }),
            generalId: () => GENERAL, crossServerId: () => CROSS,
            onPost: (id) => { does('track', () => { w.tracked.add(id); }); },
            onDm: (id, info) => { does('note', () => { w.dms.set(id, info); }); },
            isCaught: (id) => w.caught.has(id), isCounted: (id) => !w.forgotten[id], wasForgotten: (id, joined) => joined <= w.forgotten[id],
        });
        return {
            ...desk,
            /** `!forget`: the list first, then this desk. */
            forgets: (id) => { w.forgotten[id] = w.now; return desk.removeMember(id); },
            joins: (id, options) => { w.members.set(id, { joined: w.now, ...options }); return desk.joined(memberOf(id)); },
            things: () => count,
        };
    };
    w.in = (channelId) => w.channels[channelId] || [];
    return w;
}
/** The moment everything that can still happen has happened. */
const settle = async () => { for (let i = 0; i < 60; i++) await null; await new Promise((r) => setImmediate(r)); };
const quietly = async (fn) => { const real = [console.error, console.warn]; const said = []; console.error = console.warn = (...a) => said.push(a.join(' ')); try { await fn(); } finally { [console.error, console.warn] = real; } return said; };

/** Everything a new member has to have, exactly once. */
function assertWelcomed(w, id, where = '', { linked = true } = {}) {
    const [post, ...posts] = w.in(GENERAL).filter((m) => m.embeds[0].description.includes(`<@${id}>`));
    const [line, ...lines] = w.in(CROSS).filter((m) => m.content.includes(`<@${id}>`));
    const [dm, ...dms] = w.in(`dm-${id}`);
    assert.ok(post && line && dm, `${where}: something is missing: ${[post, line, dm].map(Boolean)}`);
    assert.deepStrictEqual([posts.length, lines.length, dms.length], [0, 0, 0], `${where}: something came twice`);
    assert.ok(w.roles.has(`${id} r`), `${where}: the role`);
    assert.deepStrictEqual(post.reactions, ['🤖'], `${where}: 🤖 under the post`);
    assert.ok(w.tracked.has(post.id), `${where}: the 🤖 gives the role`);
    assert.deepStrictEqual(dm.reactions, ['⚔️'], `${where}: ⚔️ under the private message`);
    assert.ok(w.dms.has(dm.id), `${where}: the ⚔️ is known`);
    if (linked) assert.ok(dm.embeds[0].description.includes(`/our-server/${GENERAL}/${post.id})`), `${where}: the private message leads to the post`);
    assert.deepStrictEqual(Object.keys(w.saved.people[id]), ['at'], `${where}: only what is counted stays`);
}

// ── Somebody joins ──────────────────────────────────────────────────────────

test('a new member gets the role, the post, the line and the private message, in this order', async () => {
    const w = world(), bot = w.run();
    await bot.joins('ana');
    assertWelcomed(w, 'ana');
    const [line] = w.in(CROSS);
    assert.strictEqual(line.content, hello('ana'));
    assert.deepStrictEqual(line.allowedMentions, { users: ['ana'] }, 'a ping for the new member and nobody else');
    assert.ok(Number(w.in(GENERAL)[0].id.slice(1)) < Number(line.id.slice(1)) && Number(line.id.slice(1)) < Number(w.in('dm-ana')[0].id.slice(1)));
    for (const m of [w.in(GENERAL)[0], line, w.in('dm-ana')[0]]) assert.ok(m.enforceNonce && m.nonce.length <= 25, 'Discord makes no second one when it is slow');
    assert.strictEqual(w.lines.length, 1);
});
test('a restart at any moment: nothing comes twice, and nothing is missing', async () => {
    const all = world().run();
    await all.joins('ana');
    await settle();
    let tried = 0;
    await quietly(async () => {
        const first = world(), run = first.run({ stop: { at: Infinity } });
        await run.joins('ana');
        const things = run.things();
        assert.ok(things >= 14, `only ${things} things to interrupt`);
        for (let n = 1; n <= things; n++) for (const happens of [false, true]) {
            const w = world();
            w.saved = { since: START - DAY, people: {}, weeks: {} };
            w.run({ stop: { at: n, happens } }).joins('ana');
            await settle();
            w.now += MINUTE;
            await w.run().start();
            assertWelcomed(w, 'ana', `stopped ${happens ? 'after' : 'before'} thing ${n}`);
            await w.run().start();
            assertWelcomed(w, 'ana', `and once more, ${n}`);
            assert.ok(w.lines.length <= 1);
            tried++;
        }
    });
    assert.ok(tried >= 28);
});
test('more than 3 within 10 minutes: only the first 3 get a line in #cross-server, all get the rest', async () => {
    const w = world(), bot = w.run();
    for (const id of ['a', 'b', 'c', 'd', 'e']) { await bot.joins(id); w.now += MINUTE; }
    assert.deepStrictEqual(w.in(CROSS).map((m) => m.content), ['a', 'b', 'c'].map(hello));
    assert.strictEqual(w.in(GENERAL).length, 5);
    for (const id of ['d', 'e']) assert.strictEqual(w.in(`dm-${id}`).length, 1);
    w.now = START + 14 * MINUTE + 1;                       // the last one came at minute 4
    await bot.joins('f');
    assert.strictEqual(w.in(CROSS).length, 4);
});
test('250 messages between joining and the welcome, then a restart: it finds its own all the same', async () => {
    const w = world();
    await w.run().start();
    w.members.set('ana', { joined: w.now += MINUTE });
    for (const channelId of [GENERAL, CROSS]) for (let i = 0; i < 250; i++) w.post(channelId, 'ben', { content: `line ${i}`, embeds: [{ description: '' }], at: w.now + i });
    w.now += 5 * HOUR;
    // Stopped a little later each time, until the post is out and the bot has not heard of it.
    let sent = 0;
    for (let n = 1; !sent && n < 30; n++) {
        const before = JSON.stringify(w.saved);
        w.run({ stop: { at: n, happens: true } }).start();
        await settle();
        sent = w.in(GENERAL).filter((m) => m.author.id === ELDER).length;
        if (!sent) { w.saved = JSON.parse(before); w.roles.clear(); }
    }
    await w.run().start();
    w.channels[GENERAL] = w.in(GENERAL).filter((m) => m.author.id === ELDER);
    w.channels[CROSS] = w.in(CROSS).filter((m) => m.author.id === ELDER);
    assertWelcomed(w, 'ana');
});
test('5 who joined while the bot was away: the same rule', async () => {
    const w = world();
    await w.run().start();
    for (const id of ['a', 'b', 'c', 'd', 'e']) { w.now += MINUTE; w.members.set(id, { joined: w.now }); }
    w.now += HOUR;
    await w.run().start();
    assert.deepStrictEqual(w.in(CROSS).map((m) => m.content), ['a', 'b', 'c'].map(hello));
    assert.strictEqual(w.in(GENERAL).length, 5);
});
test('a start welcomes nobody who was there before, and nobody from more than a day ago', async () => {
    const w = world();
    w.members.set('old', { joined: START - HOUR });
    await w.run().start();
    assert.deepStrictEqual([w.in(GENERAL).length, w.lines.length], [0, 0], 'the first start of this version');
    w.members.set('late', { joined: w.now + HOUR });
    w.now += 26 * HOUR;
    await w.run().start();
    assert.strictEqual(w.in(GENERAL).length, 0);
    assert.strictEqual(w.saved.since, START);
});
test('they joined in time and wait for their turn at a start: the 24 hours end when the bot looks who it has missed, not while it welcomes the others', async () => {
    const w = world();
    await w.run().start();
    for (const id of ['ana', 'ben']) w.members.set(id, { joined: w.now += MINUTE });
    w.now += DAY - 3 * MINUTE;                              // two more minutes for ana, three for ben
    w.refuse = () => { w.now += 20_000; return null; };     // whatever the bot does takes 20 seconds
    await w.run().start();
    assert.ok(w.now - w.members.get('ben').joined > DAY + MINUTE, 'his 24 hours were over long before his turn was');
    for (const id of ['ana', 'ben']) assertWelcomed(w, id, id);
});
test('in a server with more members than Discord lists at once, a missed one is still found', async () => {
    const w = world();
    await w.run().start();
    for (let i = 0; i < 2000; i++) w.members.set(`m${String(i).padStart(4, '0')}`, { joined: START - DAY });
    w.now += HOUR;
    w.members.set('zoe', { joined: w.now });
    await w.run().start();
    assertWelcomed(w, 'zoe');
    assert.strictEqual(w.in(GENERAL).length, 1);
});
test('a bot that joins gets nothing and is not counted, also when it came while ours was away', async () => {
    const w = world();
    await w.run().start();
    await w.run().joins('mee', { bot: true });
    await w.run().start();
    assert.deepStrictEqual([w.in(GENERAL), w.in(CROSS), w.in('dm-mee'), w.saved.people], [[], [], [], {}]);
});
test('whoever comes back within 7 days gets the role again and no second welcome', async () => {
    const w = world(), bot = w.run();
    await bot.joins('ana');
    w.members.delete('ana'); w.roles.clear();
    w.now += 2 * DAY;
    await w.run().joins('ana');
    assertWelcomed(w, 'ana');
    assert.strictEqual(w.saved.people.ana.at, START, 'and counts once');
});
test('no private messages: Discord says no, and that is the end of it', async () => {
    const w = world(), bot = w.run();
    w.refuse = (what) => (what === 'send dm-ana' ? no('Cannot send messages to this user', 50007, 403) : null);
    const said = await quietly(() => bot.joins('ana'));
    assert.deepStrictEqual([said, Object.keys(w.saved.people.ana)], [[], ['at']]);
});
test('no answer from Discord: each message is tried again, and only if it is not there', async () => {
    const link = `https://discord.com/channels/our-server/${GENERAL}/m1`;
    const lost = {                                         // what Discord got, although the bot never heard of it
        dm: ['dm-ana', { embeds: [dmWelcome({ username: 'ana_name', emoji: '🤖', guildId: 'our-server', postUrl: link })] }],
        general: [GENERAL, { embeds: [publicWelcome({ memberMention: '<@ana>', username: 'ana_name', emoji: '🤖' })] }],
        hello: [CROSS, { content: hello('ana') }],
    };
    for (const [step, [channelId, body]] of Object.entries(lost)) for (const arrived of [false, true]) for (const error of [noAnswer(), new Error('other side closed'), no('Too many', 0, 429), no('Oops', 0, 500)]) {
        const where = `${step}, ${error.name} ${error.status || ''}, arrived: ${arrived}`;
        const w = world(), bot = w.run();
        w.refuse = (what) => { if (what !== `send ${channelId}`) return null; if (arrived) w.post(channelId, ELDER, body); return error; };
        const said = await quietly(() => bot.joins('ana'));
        assert.match(said.join(), new RegExp(`step "${step}" for ana_name`), where);
        assert.deepStrictEqual(w.saved.people.ana.todo, [step], `${where}: the others are done`);
        assert.doesNotMatch(w.lines.join(), /failed/, `${where}: nobody knows that yet`);
        w.refuse = () => null;
        w.now += HOUR;
        await bot.tick();
        if (step === 'general') assert.match(w.in('dm-ana')[0].embeds[0].description, /under the pinned message in/, where);
        assertWelcomed(w, 'ana', where, { linked: step !== 'general' });
        const calls = w.calls;
        await bot.tick();
        assert.strictEqual(w.calls, calls, 'an hour with nothing to do asks Discord nothing');
    }
});
test('no answer for the role: tried again; Discord says no: one line, and that is the end of it', async () => {
    const w = world(), bot = w.run();
    w.refuse = (what) => (what === 'role' ? noAnswer() : null);
    await quietly(() => bot.joins('ana'));
    assert.deepStrictEqual([w.saved.people.ana.todo, w.in(CROSS).length], [['role'], 1]);
    w.refuse = () => null;
    await bot.tick();
    assertWelcomed(w, 'ana');
    w.refuse = (what) => (what === 'role' ? no('Missing Permissions', 50013, 403) : null);
    await bot.joins('ben');
    assert.match(w.lines.at(-2), /Welcome role.*<@ben> \(ben_name\): Missing Permissions/);
    assert.deepStrictEqual(Object.keys(w.saved.people.ben), ['at']);
});
test('they left before the welcome: nobody is asked to say hi to them, and if they come back they get it', async () => {
    const w = world(), bot = w.run();
    const real = console.log; console.log = () => {};
    try {
        w.refuse = (what) => { if (what === 'role') w.members.delete('ana'); return null; };
        await bot.joins('ana');
        await bot.tick();
        assert.deepStrictEqual([w.in(GENERAL), w.in(CROSS), w.in('dm-ana'), w.lines], [[], [], [], []]);
    } finally { console.log = real; }
    w.refuse = () => null;
    w.now += HOUR;
    await bot.joins('ana');
    assertWelcomed(w, 'ana');
    assert.strictEqual(w.saved.people.ana.at, START, 'and counts once');
});
test('they write in the trap channel before the welcome is done: nobody is asked to say hi to a spam bot. An official lets them go, and the rest comes', async () => {
    const w = world(), bot = w.run();
    w.refuse = (what) => { if (what === `send ${GENERAL}`) w.caught.add('ana'); return null; };
    await bot.joins('ana');
    w.now += HOUR; await bot.tick();
    assert.deepStrictEqual([w.in(GENERAL).length, w.in(CROSS), w.in('dm-ana'), w.roles.has('ana r')], [1, [], [], true]);
    w.caught.clear();
    w.now += HOUR; await bot.tick();
    assertWelcomed(w, 'ana');
});
test('nobody decides about them for a day: no welcome after that, and they are still counted', async () => {
    const w = world(), bot = w.run();
    w.caught.add('ana');
    await bot.joins('ana');
    assert.deepStrictEqual([w.roles.has('ana r'), w.in(GENERAL)], [true, []], 'the role is theirs, whatever an official decides later');
    w.now += 25 * HOUR; await bot.tick();
    w.caught.clear();
    w.now = START + 7 * DAY; await bot.tick();
    assert.deepStrictEqual([w.in(GENERAL), w.in(CROSS), w.in('dm-ana'), w.saved.weeks], [[], [], [], { '2027-01-03': { joined: 1, wrote: 0, left: 0 } }]);
});
test('they left before the welcome and stay away: joined once, left once', async () => {
    const w = world(), bot = w.run();
    const real = console.log; console.log = () => {};
    try {
        w.refuse = (what) => { if (what === 'role') w.members.delete('ana'); return null; };
        await bot.joins('ana');
        w.now += 2 * DAY; await bot.tick();
        const calls = w.calls;
        await bot.tick();
        assert.strictEqual(w.calls, calls, 'after a day Discord is not asked every hour any more');
        w.now = START + 7 * DAY; await bot.tick();
    } finally { console.log = real; }
    assert.deepStrictEqual([w.saved.people, w.saved.weeks], [{}, { '2027-01-03': { joined: 1, wrote: 0, left: 1 } }]);
});
test('an older version welcomed them, or this one could not save it: a start sends nothing twice', async () => {
    const w = world();
    await w.run().start();
    w.members.set('ana', { joined: w.now += MINUTE });
    // Word for word as v3.51.0 sent them. That version had no line in #cross-server.
    w.post(GENERAL, ELDER, { embeds: [{ title: 'Welcome to Arch 2 Addicts, ana_name!', description: 'Hey <@ana>! Glad to have you here.\n\n**Find your way around:**' }] });
    w.post('dm-ana', ELDER, { embeds: [{ title: 'Welcome to Arch 2 Addicts!', description: 'Hey ana_name, thanks for joining — seriously.' }] });
    w.now += HOUR;
    await w.run().start();
    assert.deepStrictEqual([GENERAL, CROSS, 'dm-ana'].map((c) => w.in(c).length), [1, 1, 1]);
    assert.ok(w.tracked.has(w.in(GENERAL)[0].id) && w.roles.has('ana r'));

    const v = world();
    await v.run().start();
    const before = JSON.stringify(v.saved);
    v.now += MINUTE;
    await v.run().joins('ana');
    v.saved = JSON.parse(before);                          // the disk was full
    v.now += HOUR;
    await v.run().start();
    assertWelcomed(v, 'ana');
});
test('whoever left and came back while the bot was away gets the role again, and nothing else', async () => {
    const w = world();
    await w.run().joins('ana');
    w.roles.clear();
    w.members.set('ana', { joined: w.now += 2 * DAY });
    w.now += 2 * DAY;                                      // too late for a welcome, not for the role
    await w.run().start();
    assertWelcomed(w, 'ana');
    assert.strictEqual(w.saved.people.ana.at, START);
});
test('the role for somebody who came back gets no answer: tried again, also when they joined days ago', async () => {
    const w = world(), bot = w.run();
    await bot.joins('ana');
    w.roles.clear(); w.now += 3 * DAY;
    w.refuse = (what) => (what === 'role' ? noAnswer() : null);
    await quietly(() => bot.joins('ana'));
    w.refuse = () => null;
    w.now += HOUR;
    await w.run().tick();
    assertWelcomed(w, 'ana');
});
test('#general cannot be written in: one line says so, the rest goes on, and the 🤖 is the pinned one', async () => {
    const w = world(), bot = w.run();
    w.refuse = (what) => (what === `send ${GENERAL}` ? no('Missing Access', 50001, 403) : null);
    await bot.joins('ana');
    assert.match(w.lines.join(), /Welcome #general failed\*\* — no welcome there for <@ana> \(ana_name\): Missing Access/);
    assert.deepStrictEqual(Object.keys(w.saved.people.ana), ['at'], 'not tried again');
    assert.strictEqual(w.in(CROSS).length, 1);
    assert.match(w.in('dm-ana')[0].embeds[0].description, /under the pinned message in/);
});
test('the 🤖 could not be put under the post: the officials read it, and the post still works', async () => {
    const w = world(), bot = w.run();
    w.refuse = (what) => (what === `react 🤖 ${GENERAL}` ? new Error('Missing Permissions') : null);
    await bot.joins('ana');
    assert.match(w.lines.join(), /🤖 under it is missing \(Missing Permissions\)/);
    assert.ok(w.tracked.has(w.in(GENERAL)[0].id));
});

// ── Counting ────────────────────────────────────────────────────────────────

test('from joining to the report: who wrote, who left, and then no id any more', async () => {
    const w = world(), bot = w.run();
    await bot.joins('ana'); await bot.joins('ben'); await bot.joins('cat');
    const say = (id, more) => bot.wrote({ guildId: 'our-server', author: { id }, system: false, ...more });
    say('ana'); say('ana');
    say('ben', { system: true });                          // "ben just joined", which Discord writes in ben's name
    say('ben', { guildId: null });                         // a private chat
    say('somebody else');
    assert.deepStrictEqual(Object.entries(w.saved.people).map(([id, p]) => [id, Boolean(p.wrote)]), [['ana', true], ['ben', false], ['cat', false]]);
    w.members.delete('cat');
    w.now = START + 7 * DAY - 1;
    await bot.tick();
    assert.strictEqual(Object.keys(w.saved.people).length, 3, 'not before the 7 days are over');
    w.now = START + 7 * DAY;
    await w.run().tick();                                  // after a restart
    assert.deepStrictEqual(w.saved.people, {});
    assert.deepStrictEqual(w.saved.weeks, { '2027-01-03': { joined: 3, wrote: 1, left: 1 } });
    w.now = at('2027-01-17T18:00:00Z');
    assert.deepStrictEqual(await w.run().weekLine(), { joined: 3, week: '2027-01-03', text: '**New members, 5 January to 9 January:** 3 joined. In their first 7 days 1 of them wrote something, and 1 left again.' });
});
test('a report during the start counts first whose 7 days ended while the bot was away', async () => {
    const w = world(), bot = w.run();
    w.now = at('2027-01-09T12:00:00Z');
    await bot.joins('ana'); await bot.joins('ben');
    bot.wrote({ guildId: 'our-server', author: { id: 'ana' }, system: false });
    w.now = at('2027-01-17T18:00:00Z');
    const later = w.run(), started = later.start();
    assert.match((await later.weekLine()).text, /2 joined\. In their first 7 days 1 of them wrote something, and 0 left again\.$/);
    await started;
    assert.deepStrictEqual(w.saved.weeks, { '2027-01-03': { joined: 2, wrote: 1, left: 0 } }, 'and nobody counts twice');
});
test('Discord cannot say whether somebody is still here: asked again, but the id goes after a day', async () => {
    const w = world(), bot = w.run();
    await bot.joins('ana');
    w.refuse = (what) => (what === 'members' ? new Error('no answer') : null);
    await quietly(async () => {
        w.now = START + 7 * DAY;
        await bot.tick();
        assert.strictEqual(Object.keys(w.saved.people).length, 1);
        w.now = START + 8 * DAY;
        await bot.tick();
    });
    assert.deepStrictEqual([w.saved.people, w.saved.weeks], [{}, { '2027-01-03': { joined: 1, wrote: 0, left: 0 } }]);
});
test('nothing but ids, times and yes or no is saved', async () => {
    const w = world(), bot = w.run();
    await bot.joins('ana');
    assert.doesNotMatch(JSON.stringify(w.saved), /_name/);
    assert.deepStrictEqual(w.saved.people, { ana: { at: START } });
});

// ── Forgetting somebody ─────────────────────────────────────────────────────

/** A promise and the function that keeps it. */
const gate = () => { let open; const until = new Promise((r) => { open = r; }); return { open, until }; };
/** How many messages the bot has sent about them, wherever. */
const about = (w, id) => [GENERAL, CROSS, `dm-${id}`].map((c) => w.in(c).filter((m) => m.author.id === ELDER && (c.startsWith('dm-') || JSON.stringify(m).includes(`<@${id}>`))).length);

test('forgotten: the row goes, and no start and no tick brings it back or sends anything, also when the old posts were deleted by hand', async () => {
    const w = world(), bot = w.run();
    await bot.joins('ana'); await bot.joins('ben');
    bot.wrote({ guildId: 'our-server', author: { id: 'ana' }, system: false });
    w.now += HOUR;
    await bot.forgets('ana');
    assert.deepStrictEqual([Object.keys(w.saved.people), w.saved.weeks], [['ben'], { '2027-01-03': { joined: 1, wrote: 1, left: 0 } }]);
    for (const c of [GENERAL, CROSS, 'dm-ana']) w.channels[c] = w.in(c).filter((m) => !JSON.stringify(m).includes('ana'));
    const lines = w.lines.length;
    for (let i = 0; i < 3; i++) { w.now += HOUR; const next = w.run(); await next.start(); await next.tick(); next.wrote({ guildId: 'our-server', author: { id: 'ana' }, system: false }); }
    assert.deepStrictEqual([about(w, 'ana'), w.lines.length, Object.keys(w.saved.people)], [[0, 0, 0], lines, ['ben']]);
    w.now = START + 8 * DAY; await w.run().tick();
    assert.deepStrictEqual(w.saved.weeks, { '2027-01-03': { joined: 2, wrote: 1, left: 0 } }, 'everybody who joined is in the number once');
});
test('forgotten after they had left: counted as left, and when Discord does not answer, as still here', async () => {
    for (const [answers, left] of [[true, 1], [false, 0]]) {
        const w = world(), bot = w.run();
        await bot.joins('ana');
        w.members.delete('ana');
        if (!answers) w.refuse = (what) => (what === 'members' ? new Error('no answer') : null);
        await bot.forgets('ana');
        assert.deepStrictEqual([w.saved.people, w.saved.weeks], [{}, { '2027-01-03': { joined: 1, wrote: 0, left } }]);
    }
});
test('forgotten in the middle of the welcome: the step that is running ends, nothing comes after it, and the desk waits for it', async () => {
    for (const [slow, sent] of [['role', [0, 0, 0]], [`send ${GENERAL}`, [1, 0, 0]], [`send ${CROSS}`, [1, 1, 0]], ['send dm-ana', [1, 1, 1]]]) {
        const w = world(), bot = w.run(), { open, until } = gate();
        w.waits = [slow, until];
        const said = await quietly(async () => {
            const joining = bot.joins('ana');
            await settle();
            let done = false;
            const forgetting = bot.forgets('ana').then(() => { done = true; });
            await settle();
            assert.strictEqual(done, false, `${slow}: what it still writes down would come after the deletion`);
            open(); w.waits = null;
            await Promise.all([joining, forgetting]);
        });
        assert.deepStrictEqual([about(w, 'ana'), w.saved.people, said], [sent, {}, []], slow);
        w.now += HOUR;
        await w.run().start();
        assert.deepStrictEqual(about(w, 'ana'), sent, `${slow}, and after a restart`);
        assert.strictEqual(w.saved.weeks['2027-01-03'].joined, 1);
    }
});
test('forgotten while tick() or start() is waiting for Discord: neither welcomes them nor counts them twice', async () => {
    const w = world(), bot = w.run();
    w.refuse = (what) => (what === `send ${CROSS}` ? noAnswer() : null);
    await quietly(() => bot.joins('ana'));
    w.refuse = () => null;
    for (const start of [false, true]) {
        const { open, until } = gate(), running = start ? w.run() : bot, before = JSON.stringify(w.saved);
        w.waits = ['members', until];
        const work = start ? running.start() : running.tick();
        await settle();
        const forgetting = running.forgets('ana');
        open(); w.waits = null;
        await Promise.all([work, forgetting]);
        assert.deepStrictEqual([about(w, 'ana')[1], w.saved.people, w.saved.weeks], [0, {}, { '2027-01-03': { joined: 1, wrote: 0, left: 0 } }], start ? 'start' : 'tick');
        if (!start) { w.saved = JSON.parse(before); w.forgotten = {}; }
    }
    // Two were missed while the bot was away. While the first one is welcomed, the second one is forgotten.
    const v = world(), { open, until } = gate();
    await v.run().start();
    for (const id of ['ben', 'cat']) v.members.set(id, { joined: v.now += MINUTE });
    v.waits = [`send ${GENERAL}`, until];
    const next = v.run(), starting = next.start();
    await settle();
    await next.forgets('cat');
    open(); v.waits = null;
    await starting;
    assert.deepStrictEqual([about(v, 'ben'), about(v, 'cat'), Object.keys(v.saved.people)], [[1, 1, 1], [0, 0, 0], ['ben']]);
});
test('the bot was stopped after they were put on the list, and before the rest: the next start sends them nothing any more', async () => {
    const w = world(), bot = w.run();
    w.refuse = (what) => (what === `send ${CROSS}` ? noAnswer() : null);
    await quietly(() => bot.joins('ana'));
    w.refuse = () => null;
    w.forgotten.ana = w.now += MINUTE;
    await w.run().start();
    assert.deepStrictEqual([about(w, 'ana')[1], w.saved.people.ana], [0, { at: START }]);
    await w.run().forgets('ana');
    assert.deepStrictEqual(w.saved.people, {});
});
test('they leave and join again after they were forgotten: the whole welcome once, and nothing is counted', async () => {
    const w = world(), bot = w.run();
    await bot.joins('ana'); await bot.joins('ben');
    await bot.forgets('ana');
    for (const c of [GENERAL, CROSS, 'dm-ana']) w.channels[c] = [];
    w.members.delete('ana'); w.roles.clear(); w.dms.clear(); w.tracked.clear();
    const { weeks } = w.saved;
    w.now += DAY;
    await bot.joins('ana');
    assert.deepStrictEqual([about(w, 'ana'), w.roles.has('ana r'), w.saved.people.ana], [[1, 1, 1], true, { at: w.now, uncounted: true }]);
    bot.wrote({ guildId: 'our-server', author: { id: 'ana' }, system: false });
    assert.deepStrictEqual(w.saved.people.ana, { at: w.now, uncounted: true }, 'whether they write something is not saved');
    w.now += HOUR;
    await w.run().start();
    assert.deepStrictEqual(about(w, 'ana'), [1, 1, 1]);
    w.now += 7 * DAY;
    await w.run().tick();
    assert.deepStrictEqual([w.saved.people, w.saved.weeks], [{}, { '2027-01-03': { ...weeks['2027-01-03'], joined: 2 } }], 'ben is in it, and she is not in it twice');
});
test('the desk gives its state and takes another one: false when it could not be saved', async () => {
    const w = world(), bot = w.run();
    await bot.joins('ana');
    assert.deepStrictEqual(bot.state().people, { ana: { at: START } });
    assert.strictEqual(bot.replace(N.withoutMember(bot.state(), 'ana')), true);
    assert.deepStrictEqual([bot.state().people, w.saved.people], [{}, {}]);
    const desk = createNewcomers({ client: {}, server: () => null, state: null, save: () => false, now: () => START });
    assert.strictEqual(desk.replace(desk.state()), false);
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.message}`); }
    }
    console.log(failed ? `\n${failed} failed` : `\nAll ${tests.length} passed`);
    process.exit(failed ? 1 : 0);
})();
