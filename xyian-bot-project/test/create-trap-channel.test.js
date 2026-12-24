'use strict';

// scripts/create-trap-channel.js, against a made-up Discord. Run:
//   node xyian-bot-project/test/create-trap-channel.test.js
const assert = require('assert');
const { PermissionFlagsBits: P } = require('discord.js');
const T = require('../lib/trap-channel');
const { parseArgs, create } = require('../scripts/create-trap-channel');

const SERVER = '10', BOT = '900';

function discord() {
    const d = { calls: [], messages: {}, fail: null, next: 100, channels: [
        { id: '1', name: 'Text Channels', type: 4, position: 0, parent_id: null }, { id: '2', name: 'Voice', type: 4, position: 1, parent_id: null },
        { id: '11', name: 'general', type: 0, position: 0, parent_id: '1' }, { id: '12', name: 'memes', type: 0, position: 1, parent_id: '1' }, { id: '13', name: 'clips', type: 0, position: 2, parent_id: '1' }, { id: '21', name: 'talk', type: 2, position: 0, parent_id: '2' },
    ] };
    d.fetch = async (url, { method, headers, body }) => {
        const route = url.replace('https://discord.com/api/v10', ''), data = body && JSON.parse(body), call = `${method} ${route}`;
        assert.strictEqual(headers.Authorization, 'Bot test');
        d.calls.push(call);
        const answer = (status, json) => ({ ok: status < 300, status, json: async () => { if (json === undefined) throw new Error('empty'); return JSON.parse(JSON.stringify(json)); } });
        if (d.fail && call.startsWith(d.fail)) return answer(403, { message: 'Missing Permissions', code: 50013 });
        const [, , id, , mid, pin] = route.split('?')[0].split('/');
        if (call === `GET /guilds/${SERVER}/channels`) return answer(200, d.channels);
        if (call === 'GET /users/@me') return answer(200, { id: BOT });
        if (call === `POST /guilds/${SERVER}/channels`) { const c = { id: String(d.next++), position: Math.max(...d.channels.map((x) => x.position)) + 1, ...data }; d.channels.push(c); d.messages[c.id] = []; return answer(201, c); }
        if (call === `PATCH /guilds/${SERVER}/channels`) { for (const { id: which, position } of data) d.channels.find((c) => c.id === which).position = position; return answer(204); }
        if (method === 'PATCH') { Object.assign(d.channels.find((c) => c.id === id), data); return answer(200, {}); }
        const all = d.messages[id] ||= [];
        if (method === 'GET') return answer(200, [...all].reverse());
        if (method === 'POST') { const m = { id: String(d.next++), type: 0, author: { id: BOT }, pinned: false, content: data.content, sent: data }; all.push(m); return answer(200, m); }
        if (method === 'PUT') { assert.strictEqual(mid, 'pins'); all.find((m) => m.id === pin).pinned = true; all.push({ id: String(d.next++), type: 6, author: { id: BOT }, pinned: false, content: '' }); return answer(204); }
        if (method === 'DELETE') { all.splice(all.findIndex((m) => m.id === mid), 1); return answer(204); }
        throw new Error(`not made up: ${call}`);
    };
    d.lines = [];
    d.run = (...argv) => create(argv, { token: 'test', guildId: SERVER, fetch: d.fetch, log: (l) => d.lines.push(l) });
    d.changes = () => d.calls.filter((c) => !c.startsWith('GET'));
    d.order = (parent = '1') => d.channels.filter((c) => c.parent_id === parent && c.type === 0).sort((a, b) => a.position - b.position || a.id - b.id).map((c) => c.name);
    d.trap = () => d.channels.find((c) => c.name === 'do-not-post-here');
    return d;
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('without --apply nothing changes, and the plan is shown', async () => {
    const d = discord();
    for (const more of [[], ['--dry']]) await d.run('--below', 'general', ...more);
    assert.deepStrictEqual(d.changes(), []);
    const said = d.lines.join('\n');
    assert.match(said, /A new channel #do-not-post-here, below #general/);
    assert.ok(said.includes(T.notice().content) && /Nothing was changed/.test(said));
});
test('--apply: everybody can read and write, no threads, no slow mode, and the pinned notice is all there is in it', async () => {
    const d = discord();
    await d.run('--below', 'general', '--apply');
    const c = d.trap();
    assert.deepStrictEqual([c.type, c.parent_id, c.topic, c.rate_limit_per_user], [0, '1', T.TOPIC, 0]);
    const [{ id, type, allow, deny }] = c.permission_overwrites;
    assert.deepStrictEqual([id, type, c.permission_overwrites.length], [SERVER, 0, 1]);
    for (const right of ['ViewChannel', 'SendMessages', 'ReadMessageHistory']) assert.ok(BigInt(allow) & P[right], right);
    assert.strictEqual(BigInt(deny), P.CreatePublicThreads | P.CreatePrivateThreads | P.SendMessagesInThreads);
    const [notice, ...rest] = d.messages[c.id];
    assert.deepStrictEqual([notice.content, notice.pinned, rest], [T.notice().content, true, []]);
    assert.deepStrictEqual(notice.sent.allowed_mentions, { parse: [] });
    assert.ok(d.lines.some((l) => l.includes(`ID=${c.id}`)) && d.lines.at(-1).includes(`CONFIG.channels.trap = '${c.id}'`));
});
test('it goes where it was told to', async () => {
    for (const [args, order] of [
        [['--below', 'general'], ['general', 'do-not-post-here', 'memes', 'clips']],
        [['--above', '#general'], ['do-not-post-here', 'general', 'memes', 'clips']],
        [['--below', 'clips'], ['general', 'memes', 'clips', 'do-not-post-here']],
        [['--category', 'Text Channels'], ['general', 'memes', 'clips', 'do-not-post-here']],
    ]) {
        const d = discord();
        await d.run(...args, '--apply');
        assert.deepStrictEqual(d.order(), order);
    }
});
test('a second run changes nothing that is right already, and a run that broke off is finished', async () => {
    for (const fail of [null, `PATCH /guilds/${SERVER}`, 'POST /channels', 'PUT', 'DELETE']) {
        const d = discord();
        d.fail = fail;
        if (fail) await assert.rejects(d.run('--below', 'general', '--apply'), /Discord answered 403/);
        else await d.run('--below', 'general', '--apply');
        assert.ok(d.lines.some((l) => /ID=\d+/.test(l)), 'the id is known, whatever fails after it');
        d.fail = null;
        d.calls.length = 0;
        await d.run('--below', 'general', '--apply');
        assert.strictEqual(d.channels.filter((c) => c.name === 'do-not-post-here').length, 1);
        assert.deepStrictEqual(d.messages[d.trap().id].map((m) => [m.content, m.pinned]), [[T.notice().content, true]], String(fail));
        assert.deepStrictEqual(d.order(), ['general', 'do-not-post-here', 'memes', 'clips']);
        if (!fail) assert.deepStrictEqual(d.changes(), [`PATCH /channels/${d.trap().id}`]);
    }
});
test('a channel with that name that is used for something is left alone, also when only the bot writes in it', async () => {
    const d = discord(), by = (id, k, more) => ({ id: String(50 + k), type: 0, author: { id }, content: 'hi', ...more });
    for (const there of [[by('400', 0)], Array.from({ length: 40 }, (_, k) => by(BOT, k)), [by(BOT, 0, { content: T.notice().content }), by(BOT, 1)], [by('400', 0, { content: T.notice().content })]]) {
        d.messages['12'] = there;
        await assert.rejects(d.run('--below', 'general', '--name', 'memes', '--apply'), /other messages in it, so it is a channel for something else/);
    }
    await assert.rejects(d.run('--below', 'general', '--name', 'talk', '--apply'), /something else called/);
    assert.deepStrictEqual(d.changes(), []);
});
test('the plan says what goes in a channel that is there already: an older notice, its topic and its rights', async () => {
    const d = discord();
    Object.assign(d.channels.find((c) => c.id === '12'), { permission_overwrites: [{ id: SERVER }, { id: '77' }] });
    d.messages['12'] = [{ id: '50', type: 0, author: { id: BOT }, pinned: true, content: '# ⛔ Do not post here\nolder words' }, { id: '51', type: 6, author: { id: BOT }, content: '' }];
    await d.run('--below', 'general', '--name', 'memes');
    assert.deepStrictEqual(d.changes(), []);
    assert.match(d.lines.join('\n'), /its topic, its place and its rights \(2 roles or members[\s\S]*Deleted in it: 2 old lines/);
    await d.run('--below', 'general', '--name', 'memes', '--apply');
    assert.deepStrictEqual(d.messages['12'].map((m) => [m.content, m.pinned]), [[T.notice().content, true]]);
});
test('the bot recognizes the notice that the script pins', async () => {
    const d = discord();
    await d.run('--below', 'general', '--apply');
    assert.ok(T.isNotice(d.messages[d.trap().id][0].content));
});
test('what it does not understand, it does not do', async () => {
    for (const [args, words] of [[[], /where it goes/], [['--below'], /needs a value/], [['--below', '--apply'], /needs a value/], [['--below', 'a', '--above', 'b'], /one place/], [['--aply', '--below', 'a'], /not understood/], [['--below', 'a', '--name', 'Do Not'], /lower case/], [['--below', 'a', '--topic', 'x'.repeat(1025)], /1024/]]) assert.throws(() => parseArgs(args), words);
    const d = discord();
    await assert.rejects(d.run('--below', 'nowhere', '--apply'), /no text channel called "nowhere"/);
    await assert.rejects(d.run('--category', 'general', '--apply'), /no category called/);
    await assert.rejects(create(['--below', 'general'], { token: null }), /DISCORD_TOKEN/);
    assert.deepStrictEqual(d.changes(), []);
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
