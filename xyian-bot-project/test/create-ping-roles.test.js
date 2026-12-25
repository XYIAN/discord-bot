'use strict';

// scripts/create-ping-roles.js, against a made-up Discord. Run:
//   node xyian-bot-project/test/create-ping-roles.test.js
const assert = require('assert');
const { KINDS } = require('../lib/ping-roles');
const { create } = require('../scripts/create-ping-roles');

/** The one that waits is only made with `--with game`. */
const SERVER = '10', BOT = '900', NAMES = KINDS.filter((k) => k.id !== 'game').map((k) => k.role), WAITING = 'Game Night Pings';
/** What the real Discord gives a new role that was asked for without a word about rights: those of everybody. */
const LIKE_EVERYONE = '1024';
const plain = { permissions: '0', color: 0, hoist: false, mentionable: false, managed: false };

function discord(...more) {
    const d = { calls: [], lines: [], next: 500, busy: 0, change: {}, channels: [{ id: '70', name: 'general', permission_overwrites: [{ id: SERVER, type: 0, allow: '2048', deny: '0' }] }, { id: '71', name: 'officials' }], roles: [
        { ...plain, id: SERVER, name: '@everyone', position: 0, permissions: LIKE_EVERYONE }, { ...plain, id: '20', name: 'ArchAddict', position: 4 },
        { ...plain, id: '30', name: 'bot', position: 9, permissions: '8', managed: true }, { ...plain, id: '40', name: 'an old one', position: 1 }, ...more,
    ] };
    d.fetch = async (url, { method, headers, body }) => {
        const call = `${method} ${url.replace('https://discord.com/api/v10', '')}`;
        assert.strictEqual(headers.Authorization, 'Bot test');
        const answer = (status, json) => ({ ok: status < 300, status, json: async () => structuredClone(json) });
        if (d.busy-- > 0) return answer(429, { retry_after: 0.001 });
        d.calls.push(call);
        if (call === `GET /guilds/${SERVER}/roles`) return answer(200, d.roles);
        if (call === `POST /guilds/${SERVER}/roles`) { const role = { ...plain, permissions: LIKE_EVERYONE, id: String(d.next++), position: 1, ...JSON.parse(body), ...d.change }; d.roles.push(role); return answer(200, role); }
        if (call === `GET /guilds/${SERVER}/channels`) return answer(200, d.channels);
        if (call === 'GET /users/@me') return answer(200, { id: BOT });
        if (call === `GET /guilds/${SERVER}/members/${BOT}`) return answer(200, { roles: ['30'] });
        throw new Error(`not made up: ${call}`);
    };
    d.run = (...argv) => create(argv, { token: 'test', guildId: SERVER, fetch: d.fetch, log: (l) => d.lines.push(l) });
    d.made = () => d.calls.filter((c) => !c.startsWith('GET')).length;
    return d;
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('--dry shows what is missing and changes nothing', async () => {
    const d = discord();
    await d.run('--dry');
    assert.strictEqual(d.made(), 0);
    for (const name of NAMES) assert.ok(d.lines.some((l) => l.startsWith(`[dry] would make ${name}:`)), name);
    assert.match(d.lines.at(-1), /Nothing was changed/);
});
test('it makes each of them once, and they can do nothing', async () => {
    const d = discord();
    d.busy = 2;                                                                 // "too many requests" is waited for
    await d.run();
    assert.deepStrictEqual(d.roles.slice(4).map(({ id, position, managed, ...r }) => r), NAMES.map((name) => ({ name, permissions: '0', color: 0, hoist: false, mentionable: false })));
    d.calls.length = 0;
    await d.run();
    assert.strictEqual(d.made(), 0, 'and nothing on a second run');
});
test('only what is missing is made', async () => {
    const d = discord({ ...plain, id: '60', name: NAMES[1], position: 2 });
    await d.run();
    assert.strictEqual(d.made(), NAMES.length - 1);
});
test('the one for the surprise is left out, that is said and is no mistake, and it is made when somebody asks for it. A wrong word stops it before anything is made', async () => {
    const d = discord();
    await d.run('--dry'); await d.run();
    assert.deepStrictEqual(d.roles.filter((r) => / Pings$/.test(r.name)).map((r) => r.name).sort(), ['Giveaway Pings', 'Guild War Pings', 'Quiz Pings', 'Vote Pings']);
    assert.ok(d.lines.some((l) => /Game Night Pings is left out\. It is made with --with game/.test(l)) && /without game/.test(d.lines.at(-1)), d.lines.join('\n'));
    await d.run('--with', 'game', '--dry'); assert.ok(!d.roles.some((r) => r.name === WAITING));
    await d.run('--with', 'game');
    assert.ok(d.roles.some((r) => r.name === WAITING), 'later it is made like the others');
    d.lines.length = 0; await d.run(); assert.ok(d.lines.includes(`✓ ${WAITING} is there`), 'and then it stays'); assert.ok(!/without/.test(d.lines.at(-1)), d.lines.at(-1));
    for (const wrong of [['--with', 'gaem'], ['--with'], ['game'], ['--without', 'game'], ['--with', 'vote']]) { const e = discord(); await assert.rejects(e.run(...wrong), /is not understood/); assert.ok(!e.roles.some((r) => / Pings$/.test(r.name))); }
});
test('a role that is not as it should be is left alone and reported, also in a dry run', async () => {
    for (const [change, words] of [
        [{ permissions: '8192' }, /Vote Pings: it has rights/], [{ mentionable: true }, /every member can ping it/], [{ hoist: true }, /shown separately/],
        [{ color: 5 }, /has a color/], [{ position: 7 }, /above ArchAddict/], [{ managed: true }, /belongs to an app/],
    ]) for (const flags of [[], ['--dry']]) {
        const d = discord({ ...plain, id: '60', name: NAMES[0], position: 2, ...change });
        await assert.rejects(d.run(...flags), words);
        assert.deepStrictEqual(d.roles[4], { ...plain, id: '60', name: NAMES[0], position: 2, ...change });
    }
    const open = discord({ ...plain, id: '60', name: NAMES[0], position: 2 });
    open.channels[1].permission_overwrites = [{ id: '60', type: 0, allow: '1024', deny: '0' }];
    for (const flags of [[], ['--dry']]) await assert.rejects(open.run(...flags), /Vote Pings: it has rights in #officials\. The bot gives it to nobody/);
    open.channels[1].permission_overwrites[0] = { id: '60', type: 0, allow: '0', deny: '1024' };
    await open.run();                                                           // what a channel forbids does no harm
    const twice = discord(...['60', '61'].map((id) => ({ ...plain, id, name: NAMES[0], position: 2 })));
    await assert.rejects(twice.run(), /2 roles called Vote Pings/);
    const other = discord();
    other.change = { mentionable: true };                                       // Discord made something else than was asked for
    await assert.rejects(other.run(), /every member can ping it/);
});
test('it says when the bot cannot give or ping them', async () => {
    const d = discord();
    for (const [permissions, words] of [['268435456', /its posts do not ping them/], ['131072', /cannot give them/]]) {
        d.roles[2].permissions = permissions;
        await assert.rejects(d.run('--dry'), words);
    }
    d.roles[2].permissions = '268566528';                                      // both, and no administrator
    await d.run('--dry');
});
test('a no from Discord, a missing token and an unknown word stop it', async () => {
    const d = discord();
    await assert.rejects(d.run('--aply'), /"--aply" is not understood/);
    await assert.rejects(create([], { fetch: d.fetch, log: () => {} }), /DISCORD_TOKEN/);
    assert.deepStrictEqual(d.calls, []);
    const no = { ok: false, status: 403, json: async () => ({ message: 'Missing Permissions' }) };
    await assert.rejects(create([], { token: 'test', fetch: async () => no, log: () => {} }), /Discord answered 403 to GET/);
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.stack}`); }
    }
    console.log(failed ? `\n${failed} of ${tests.length} FAILED` : `\nAll ${tests.length} passed`);
    process.exit(failed ? 1 : 0);
})();
