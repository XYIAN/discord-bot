'use strict';

// Pings that members pick themselves. Run:
//   node xyian-bot-project/test/ping-roles.test.js
//
// `world()` is a server with roles and members, as much of it as the desk uses. Which post
// pings is tested with each of the posts, and the wiring in ping-roles.bot.test.js.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { MessagePayload, Options } = require('discord.js');
const home = require('../lib/home-server');
const P = require('../lib/ping-roles');
const { createPingRoles } = require('../lib/ping-roles-desk');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const V2 = 32768, ONLY_YOU = 64, COMMAND = '</notifications:5>', GENERAL = '500';
const ALL = P.KINDS.map((k) => k.id), NAMES = P.KINDS.map((k) => k.role);
const TARGET = { client: { options: { jsonTransformer: Options.createDefault().jsonTransformer || ((x) => x) } } };
const body = (p) => JSON.parse(JSON.stringify(new MessagePayload(TARGET, p).resolveBody().body));
function* nodes(list) { for (const c of list || []) { yield c; yield* nodes(c.components); if (c.accessory) yield c.accessory; } }
const all = (b) => [...nodes(b.components)];
const said = (b) => all(b).filter((c) => c.type === 10).map((c) => c.content).join('\n');
const buttons = (b) => all(b).filter((c) => c.type === 2);
/** Which switches are on, as the message says it. */
const on = (b) => buttons(b).filter((x) => x.label === 'Turn off').map((x) => x.custom_id.split(':')[1]);
const error = (message, more = {}) => Object.assign(new Error(message), more);
const NO = () => error('Missing Permissions', { code: 50013, status: 403 }), DOWN = () => error('socket hang up');
const flush = async () => { for (let k = 0; k < 20; k++) await new Promise((done) => setImmediate(done)); };

/** `names`: the roles that exist. Each has its place in the list as its id, from 11 on. */
function world(names = NAMES, { command = COMMAND, countMs } = {}) {
    const w = { roles: new Map(), members: { ana: ['1'], ben: [] }, calls: [], logs: [], edits: [], heard: [], fail: {}, count: null, hold: null, typeIn: GENERAL, channels: new Map([['1', {}], ['2', { permissionOverwrites: { cache: new Map() } }]]) };
    names.forEach((name) => { const id = String(11 + NAMES.indexOf(name)); w.roles.set(id, { id, name, managed: false, permissions: { bitfield: 0n }, members: new Map() }); });
    w.roles.find = (fn) => [...w.roles.values()].find(fn);
    w.channels.some = (fn) => [...w.channels.values()].some(fn);                 // the first one is a thread: it has no rights of its own
    w.allow = (kind, bits, deny = 0n) => w.channels.get('2').permissionOverwrites.cache.set(w.role(kind).id, { allow: { bitfield: bits }, deny: { bitfield: deny } });
    w.role = (kind) => w.roles.find((r) => r.name === P.kindOf(kind).role);
    const change = (what) => async ({ user, role, reason }) => {
        assert.ok(reason);
        const call = `${what} ${user} ${w.roles.get(role).name}`, event = w.fail[what];
        w.calls.push(call);
        if (w.hold) await w.hold;
        const effect = () => { const has = new Set(w.members[user]); has[what === 'give' ? 'add' : 'delete'](role); w.members[user] = [...has]; };
        if (event === 'lost') { effect(); throw DOWN(); }
        if (event) throw event();
        effect();
    };
    const guild = {
        id: 'server', roles: { cache: w.roles }, channels: { cache: w.channels },
        members: {
            fetch: async ({ user, force }) => { assert.strictEqual(force, true, 'fresh from Discord'); if (w.fail.look) throw w.fail.look(); return { roles: { cache: new Map(w.members[user].map((r) => [r, {}])) } }; },
            addRole: change('give'), removeRole: change('take'),
        },
    };
    const client = {
        guilds: { cache: new Map([[home.id, guild]]) },
        rest: { get: async (route) => {
            assert.strictEqual(route, '/guilds/server/roles/member-counts');
            if (w.count) return w.count();
            return Object.fromEntries([...w.roles.keys()].map((id) => [id, Object.values(w.members).filter((has) => has.includes(id)).length]));
        } },
    };
    w.desk = createPingRoles({ client, mentionCommand: (name) => { assert.strictEqual(name, 'notifications'); return command; }, typeIn: () => w.typeIn, ...(countMs ? { countMs } : {}) });
    /** A "/" command, or a press of a button that belongs to somebody else. `raw`: the member as Discord sends it, without discord.js having made a member of it. */
    w.open = async (user, { raw = false, ...more } = {}) => {
        const heard = [], say = (kind) => async (p) => { heard.push([kind, body(p)]); };
        await w.desk.open({ user: { id: user }, member: { roles: raw ? w.members[user] : { cache: new Map(w.members[user].map((r) => [r, {}])) } }, reply: say('reply'), followUp: say('followUp'), ...more });
        assert.strictEqual(heard.length, 1);
        return { kind: heard[0][0], b: heard[0][1] };
    };
    w.press = (user, customId, { button = true, answers = true } = {}) => {
        const has = [...w.members[user]], order = [];
        const run = w.desk.interaction({ customId, user: { id: user }, member: { roles: { cache: new Map(has.map((r) => [r, {}])) } }, isButton: () => button,
            reply: async (p) => { order.push('reply'); if (!answers) throw DOWN(); w.heard.push(body(p)); },
            deferUpdate: async () => { order.push('deferUpdate'); if (!answers) throw DOWN(); }, editReply: async (p) => { order.push('editReply'); if (!answers) throw DOWN(); w.edits.push(body(p)); } });
        return { order, atOnce: [...order], done: run };
    };
    w.turn = async (user, id, to, more) => { const p = w.press(user, `pr:${id}:${to}`, more); await p.done; return w.edits.at(-1); };
    return w;
}
/** What the bot logs meanwhile: warnings stay in Railway, errors reach #debug-logs. */
async function logged(fn) {
    const { log, warn, error: err } = console, lines = { log: [], warn: [], error: [] };
    for (const k of Object.keys(lines)) console[k] = (line) => lines[k].push(line);
    try { await fn(); } finally { Object.assign(console, { log, warn, error: err }); }
    return lines;
}
/** A message as a phone can show it and Discord takes it. */
function fits(b) {
    assert.ok(b.flags & V2 && !b.content);
    assert.ok(all(b).length <= 40 && said(b).length <= 4000);
    for (const s of all(b).filter((c) => c.type === 9)) assert.ok(s.components.length === 1 && s.accessory.type === 2);
    for (const x of buttons(b)) assert.ok(x.label.length <= 12 && x.custom_id.startsWith('pr:') && x.custom_id.length <= 100);
    assert.deepStrictEqual(b.allowed_mentions, { parse: [] });
    return b;
}

// ── The list and the texts ──────────────────────────────────────────────────

test('five roles, with names and ids of their own', () => {
    assert.deepStrictEqual(NAMES, ['Vote Pings', 'Quiz Pings', 'Giveaway Pings', 'Game Night Pings', 'Guild War Pings']);
    assert.strictEqual(new Set(ALL).size, 5);
    for (const id of ALL) assert.deepStrictEqual(P.wish(`pr:${id}:on`), { kind: P.kindOf(id), on: true });
    for (const strange of ['pr:vote', 'pr:vote:on:x', 'pr:vote:maybe', 'pr:cake:on', 'pr:constructor:on', 'pv:vote:on', '', undefined]) assert.strictEqual(P.wish(strange), null, String(strange));
});
test('every text is short and plain, and none says that something is there right now', () => {
    const texts = [P.panel(ALL, ALL), P.panel(ALL, []), P.panel([], []), P.panel(ALL, [], { vote: P.REFUSED, quiz: P.UNSURE })].map((p) => said(fits(body(p))));
    for (const t of texts) { assert.doesNotMatch(t, /—|–|undefined|null|\bpr:|@everyone|!\w/, t); for (const line of t.split('\n')) assert.ok(line.length <= 90, line); }
    for (const k of P.KINDS) assert.doesNotMatch(k.about, /\b(is|are) (open|on|running)\b/, k.about);
});
test('what a post gets: the ping, how to get it, or nothing', () => {
    const some = { saved: { role: '7' }, role: '<@&7>', allowedMentions: { parse: [], roles: ['7'] } }, nobody = { saved: { role: null }, role: null, allowedMentions: { parse: [] } };
    const hint = `Want a ping next time? ${COMMAND}`;
    assert.deepStrictEqual(P.bell('7', COMMAND, GENERAL), { ...some, hint, line: `-# 🔔 <@&7> · Get these pings: ${COMMAND}`, pollLine: '-# 🔔 <@&7> · Get these pings: type `/notifications` in <#500>' });
    assert.deepStrictEqual(P.bell(null, COMMAND, GENERAL), { ...nobody, hint, line: `-# 🔔 ${hint}`, pollLine: '-# 🔔 Want a ping next time? Type `/notifications` in <#500>' });
    // Without an id a command is only words that do nothing when somebody taps them, and it may not even be there.
    assert.deepStrictEqual(P.bell('7', '`/notifications`', GENERAL), { ...some, hint: null, line: '-# 🔔 <@&7>', pollLine: '-# 🔔 <@&7>' });
    assert.deepStrictEqual(P.bell(null, '`/notifications`', GENERAL), { ...nobody, hint: null, line: null, pollLine: null });
    // No channel to type it in: then a poll does not say it, because where the poll is they cannot.
    assert.deepStrictEqual([P.bell('7', COMMAND, null).pollLine, P.bell(null, COMMAND).pollLine], ['-# 🔔 <@&7>', null]);
});
test('no line can be taken for the prize or the vote: each says that it is about pings', () => {
    for (const role of ['7', null]) for (const b of [P.bell(role, COMMAND, GENERAL)]) for (const line of [b.line, b.pollLine, b.hint]) assert.match(line, /Get these pings: |Want a ping next time\? /, line);
});
test('a post with buttons gets one more, grey and small, and a line that only names the role', () => {
    const { line, buttons: [b, ...more] } = P.onPost(P.bell('7', COMMAND, GENERAL).saved);
    assert.deepStrictEqual([line, b, more], ['\n-# 🔔 <@&7>', { type: 2, style: 2, label: 'Pings', emoji: { name: '🔔' }, custom_id: 'pr:open' }, []]);
    assert.deepStrictEqual(P.onPost(P.bell(null, '`/notifications`').saved), { line: '', buttons: [b] }, 'the button needs no command');
    for (const none of [undefined, null]) assert.deepStrictEqual(P.onPost(none), { line: '', buttons: [] }, 'a post from before');
    assert.strictEqual(P.wish(P.OPEN), null, 'it switches nothing');
});

// ── For a post ──────────────────────────────────────────────────────────────

test('a role is pinged only while it exists and somebody has it', async () => {
    const w = world();
    assert.deepStrictEqual(await w.desk.mention('vote'), null, 'nobody has it');
    assert.strictEqual((await w.desk.bell('vote')).line, `-# 🔔 Want a ping next time? ${COMMAND}`);
    assert.match((await w.desk.bell('vote')).pollLine, /in <#500>$/);
    w.typeIn = null;
    assert.strictEqual((await w.desk.bell('vote')).pollLine, null, 'asked again for every post');
    w.members.ana.push('11');
    assert.deepStrictEqual(await w.desk.mention('vote'), { text: '<@&11>', allowedMentions: { parse: [], roles: ['11'] } });
    assert.strictEqual(await w.desk.mention('quiz'), null, 'only the one that somebody has');
    const without = world(NAMES.slice(1));
    for (const id of ['vote', 'cake', undefined]) assert.deepStrictEqual([await without.desk.mention(id), await without.desk.bell(id)], [null, null], String(id));
});
test('Discord does not say how many have it, or takes too long: the members the bot knows decide, and the post never waits long', async () => {
    for (const count of [() => { throw DOWN(); }, () => { throw NO(); }, () => new Promise(() => {})]) {
        const w = world(NAMES, { countMs: 20 });
        w.count = count;
        const lines = await logged(async () => {
            assert.strictEqual(await w.desk.mention('vote'), null);
            w.role('vote').members.set('ana', {});
            assert.strictEqual((await w.desk.mention('vote')).text, '<@&11>');
        });
        assert.deepStrictEqual([lines.warn.length, lines.error.length], [2, 0]);
    }
});
test('whatever goes wrong with the pings, a post hears "none" and not an error', async () => {
    const w = world();
    Object.defineProperty(w.role('vote'), 'permissions', { get() { throw new Error('boom'); } });
    await logged(async () => assert.strictEqual(await w.desk.bell('vote'), null));
    const nowhere = createPingRoles({ client: { guilds: { cache: new Map() } }, mentionCommand: () => COMMAND });
    assert.deepStrictEqual([await nowhere.bell('vote'), await nowhere.mention('vote')], [null, null], 'before the bot knows its server');
});

// ── /notifications ──────────────────────────────────────────────────────────

test('/notifications shows a switch for each, and what is on. It works for a command and for a button, answered or not', async () => {
    const w = world();
    w.members.ana.push('11', '15');
    for (const more of [{}, { raw: true }]) {
        const { kind, b } = await w.open('ana', more);
        fits(b);
        assert.deepStrictEqual([kind, b.flags & ONLY_YOU, on(b), buttons(b).length], ['reply', ONLY_YOU, ['vote', 'war'], 5]);
        assert.match(said(b), /🖼️ \*\*Votes\*\* · ✅ on\n[^]*🧠 \*\*Quiz\*\* · off\n/);
    }
    for (const more of [{ deferred: true }, { replied: true }]) assert.strictEqual((await w.open('ana', more)).kind, 'followUp');
    assert.deepStrictEqual(on((await w.open('ben')).b), []);
    const [{ data, run }] = w.desk.commands;
    assert.deepStrictEqual([data.name, run, w.desk.commands.length], ['notifications', w.desk.open, 1]);
    assert.match(data.name, /^[a-z]{1,32}$/); assert.ok(data.description.length <= 100);
    assert.deepStrictEqual(w.calls, [], 'looking changes nothing');
});
test('the button on a post shows the switches to whoever pressed it, changes nothing, and leaves the post alone', async () => {
    const w = world();
    w.members.ana.push('12');
    const p = w.press('ana', 'pr:open');
    await p.done;
    assert.deepStrictEqual([p.order, w.calls, w.edits, w.heard.length], [['reply'], [], [], 1]);
    fits(w.heard[0]);
    assert.deepStrictEqual([w.heard[0].flags & ONLY_YOU, on(w.heard[0])], [ONLY_YOU, ['quiz']]);
    await w.press('ben', 'pr:open', { button: false }).done;
    assert.strictEqual(w.heard.length, 1, 'only a button');
    const lines = await logged(() => w.press('ana', 'pr:open', { answers: false }).done);
    assert.deepStrictEqual([lines.warn.length, lines.error.length], [1, 0], 'Discord is away: a line, and nothing breaks');
    const none = world([]);                                                     // a post can be older than the last role that was deleted
    await none.press('ana', 'pr:open').done;
    assert.match(said(fits(none.heard[0])), /nothing to switch on yet/);
});
test('a role that does not exist has no switch, and without any there is a friendly line', async () => {
    assert.deepStrictEqual(buttons((await world(['Quiz Pings', 'Guild War Pings']).open('ana')).b).map((x) => x.custom_id), ['pr:quiz:on', 'pr:war:on']);
    const { b } = await world([]).open('ana');
    fits(b);
    assert.deepStrictEqual([buttons(b), b.flags & ONLY_YOU], [[], ONLY_YOU]);
    assert.match(said(b), /nothing to switch on yet/);
});
test('a press gives or takes exactly that role, for whoever pressed, and shows what is on now', async () => {
    const w = world();
    w.members.ben.push('12');
    const p = w.press('ana', 'pr:quiz:on');
    assert.deepStrictEqual(p.atOnce, ['deferUpdate'], 'Discord hears something at once');
    await p.done;
    assert.deepStrictEqual([w.calls, w.members, on(fits(w.edits.at(-1)))], [['give ana Quiz Pings'], { ana: ['1', '12'], ben: ['12'] }, ['quiz']]);
    assert.ok(!(w.edits.at(-1).flags & ONLY_YOU), 'Discord takes that flag only with a new message');
    assert.deepStrictEqual(on(await w.turn('ana', 'war', 'on')), ['quiz', 'war']);
    assert.deepStrictEqual(on(await w.turn('ana', 'quiz', 'off')), ['war']);
    assert.deepStrictEqual([w.members.ana, w.members.ben], [['1', '15'], ['12']]);
    w.calls.length = 0;
    assert.deepStrictEqual([on(await w.turn('ana', 'war', 'on')), on(await w.turn('ana', 'vote', 'off')), w.calls], [['war'], ['war'], []], 'nothing to change, so nothing is asked');
});
test('two quick presses end as the last one says, in any order, and the message says the same', async () => {
    for (const [presses, end] of [[['quiz:on', 'quiz:on'], ['quiz']], [['quiz:on', 'quiz:off'], []], [['quiz:on', 'quiz:off', 'quiz:on'], ['quiz']], [['vote:on', 'war:on'], ['vote', 'war']]]) {
        const w = world();
        let go; w.hold = new Promise((done) => { go = done; });
        const all = presses.map((x) => w.press('ana', `pr:${x}`));
        assert.ok(all.every((p) => p.atOnce[0] === 'deferUpdate'), 'each is answered at once');
        const other = w.press('ben', 'pr:game:on');
        await flush();
        assert.strictEqual(w.calls.length, 2, 'one at a time for each member, and nobody waits for somebody else');
        go(); await Promise.all([...all, other].map((p) => p.done));
        assert.deepStrictEqual([w.members.ana.filter((r) => r !== '1').map((r) => ALL[r - 11]), w.members.ben, on(w.edits.at(-1)).length ? on(w.edits.at(-1)) : []], [end, ['14'], end], presses.join(' '));
    }
});
test('Discord refuses one: the message says which, nothing else changes, and the log says why without a name', async () => {
    for (const [what, to] of [['give', 'on'], ['take', 'off']]) {
        const w = world();
        w.members.ana.push('11', ...(to === 'off' ? ['12'] : []));
        w.fail[what] = NO;
        const before = [...w.members.ana];
        const lines = await logged(() => w.turn('ana', 'quiz', to));
        const b = fits(w.edits.at(-1));
        assert.deepStrictEqual([w.members.ana, on(b)], [before, to === 'off' ? ['vote', 'quiz'] : ['vote']]);
        assert.ok(said(b).includes(`🧠 **Quiz** · ${to === 'off' ? '✅ on' : 'off'}\n-# ⚠️ Discord did not let me change this. Please tell an official.`), said(b));
        assert.strictEqual(said(b).split('⚠️').length, 2, 'only that one');
        assert.strictEqual(lines.error.length, 1);
        assert.match(lines.error[0], /Quiz Pings: Missing Permissions/); assert.doesNotMatch(lines.error[0], /\bana\b/);
        delete w.fail[what];
        assert.ok(!said(await w.turn('ana', 'vote', 'off')).includes('⚠️'), 'gone with the next press');
    }
});
test('an answer that got lost is looked up: it worked after all, or "try again"', async () => {
    const w = world();
    w.fail.give = 'lost';
    assert.deepStrictEqual([on(await w.turn('ana', 'quiz', 'on')), said(w.edits.at(-1)).includes('⚠️')], [['quiz'], false]);
    w.fail.give = DOWN;
    const lines = await logged(() => w.turn('ana', 'war', 'on'));
    assert.deepStrictEqual(on(w.edits.at(-1)), ['quiz']);
    assert.match(said(w.edits.at(-1)), /⚔️ \*\*Guild war\*\* · off\n-# ⚠️ That did not work\. Please try again in a minute\./);
    assert.deepStrictEqual([lines.error.length, lines.warn.length], [0, 1]);
});
test('Discord does not say which roles somebody has: the switch still works, from what came with the press', async () => {
    const w = world();
    w.members.ana.push('11');
    w.fail.look = DOWN;
    assert.deepStrictEqual([on(await w.turn('ana', 'quiz', 'on')), w.members.ana], [['vote', 'quiz'], ['1', '11', '12']]);
});
test('the answer cannot be shown: the switch counts all the same, and the next press works', async () => {
    const w = world();
    await logged(() => w.turn('ana', 'quiz', 'on', { answers: false }));
    assert.deepStrictEqual(w.members.ana, ['1', '12']);
    assert.deepStrictEqual(on(await w.turn('ana', 'vote', 'on')), ['vote', 'quiz']);
});
test('a role that can do something in the server is never given out, whatever it is called', async () => {
    for (const change of [{ permissions: { bitfield: 8n } }, { permissions: { bitfield: 1024n } }, { managed: true }]) {
        const w = world();
        const old = (await w.open('ana')).b;
        Object.assign(w.role('quiz'), change);
        w.members.ben.push('12');
        assert.ok(!buttons((await w.open('ana')).b).some((x) => x.custom_id.includes('quiz')));
        const { custom_id: stale } = buttons(old).find((x) => x.custom_id.includes('quiz'));
        await w.press('ana', stale).done;
        assert.deepStrictEqual([w.calls, w.members.ana, await w.desk.bell('quiz')], [[], ['1'], null], 'nor with a button from before');
        assert.match((await logged(() => w.desk.check())).error[0], /Quiz Pings can do something in the server/);
    }
});
test('nor is one that a channel allows something, for example to see it. What a channel forbids does no harm', async () => {
    const w = world();
    w.allow('quiz', 1024n);
    const { b } = await w.open('ana');
    assert.deepStrictEqual(buttons(b).map((x) => x.custom_id), ['pr:vote:on', 'pr:giveaway:on', 'pr:game:on', 'pr:war:on']);
    await w.press('ana', 'pr:quiz:on').done;
    assert.deepStrictEqual([w.calls, w.members.ana, await w.desk.bell('quiz')], [[], ['1'], null]);
    assert.match((await logged(() => w.desk.check())).error[0], /Quiz Pings can do something in the server or in a channel/);
    w.allow('quiz', 0n, 1024n);
    await w.turn('ana', 'quiz', 'on');
    assert.deepStrictEqual([w.calls, (await logged(() => w.desk.check())).error], [['give ana Quiz Pings'], []]);
});
test('a button from before, for a role that is gone, changes nothing and shows what there is', async () => {
    const w = world(['Vote Pings']);
    assert.deepStrictEqual([buttons(await w.turn('ana', 'quiz', 'on')).length, w.calls], [1, []]);
    await w.press('ana', 'pr:cake:on').done; await w.press('ana', 'pr:vote:on', { button: false }).done;
    assert.deepStrictEqual([w.calls, w.edits.length], [[], 1], 'and what is not ours is left alone');
});
test('the start says which roles are missing', async () => {
    const line = async (names) => { const { log, error: err } = await logged(() => world(names).desk.check()); assert.deepStrictEqual([log.length, err.length], [1, 0]); return log[0]; };
    assert.strictEqual(await line(NAMES), '✅ Pings: all roles are there');
    assert.match(await line(NAMES.slice(1)), /do not exist[^:]*: Vote Pings\./);
    assert.match(await line([]), /Vote Pings, Quiz Pings, [^]*create-ping-roles\.js/);
});
test('nothing is saved: the two files have no disk', () => {
    for (const name of ['ping-roles', 'ping-roles-desk']) assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'lib', `${name}.js`), 'utf8'), /state-store|require\('(node:)?fs'\)|writeFile/);
});

(async () => {
    process.exitCode = 1;                               // until all are through
    const awake = setInterval(() => {}, 1000);          // the desk never keeps node running just to wait
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.stack}`); }
    }
    console.log(failed ? `\n${failed} of ${tests.length} FAILED` : `\nAll ${tests.length} passed`);
    process.exitCode = failed ? 1 : 0;
    clearInterval(awake);
})();
