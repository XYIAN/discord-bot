'use strict';

// Tests for posting with the bot token. Run:
//   node xyian-bot-project/test/channel-post.test.js
//
// The boot check is the point. With webhooks, a deleted URL only showed up when
// the 4pm daily reset failed. checkTargets must name, at boot, every channel
// the bot cannot post to, and say why.
const assert = require('assert');
const { POST_PERMISSIONS, missingPermissions, toPayload, resolveChannel, checkTargets } = require('../lib/channel-post');

let passed = 0;
function test(name, fn) {
    const r = fn();
    const done = () => { passed++; console.log(`  ✓ ${name}`); };
    const fail = (e) => { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; };
    if (r && typeof r.then === 'function') return r.then(done, fail);
    try { done(); } catch (e) { fail(e); }
}

const permsOf = (...names) => ({ has: (p) => names.includes(p) });
const ALL = permsOf('ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles');

(async () => {
    console.log('channel-post');

    await test('a scheduled post needs view, send and embed', () => {
        assert.deepStrictEqual(POST_PERMISSIONS, ['ViewChannel', 'SendMessages', 'EmbedLinks']);
    });

    await test('missingPermissions names exactly what is absent', () => {
        assert.deepStrictEqual(missingPermissions((p) => p !== 'EmbedLinks'), ['EmbedLinks']);
        assert.deepStrictEqual(missingPermissions(() => true), []);
        assert.deepStrictEqual(missingPermissions(() => false, ['SendMessages']), ['SendMessages']);
    });

    await test('a bare string becomes { content }', () => {
        assert.deepStrictEqual(toPayload('hello'), { content: 'hello' });
    });

    await test('the webhook-only `wait` option is dropped, everything else kept', () => {
        const embeds = [{ title: 't' }];
        assert.deepStrictEqual(toPayload({ embeds, wait: true, allowedMentions: { parse: [] } }), { embeds, allowedMentions: { parse: [] } });
    });

    await test('nothing in, empty payload out', () => {
        assert.deepStrictEqual(toPayload(null), {});
        assert.deepStrictEqual(toPayload(undefined), {});
    });

    await test('resolveChannel returns the channel it was asked for', async () => {
        const channel = { id: '1', send: async () => ({ id: 'm' }) };
        assert.strictEqual(await resolveChannel({ fetchChannel: async () => channel, channelId: '1' }), channel);
    });

    await test('resolveChannel throws a named reason instead of returning nothing', async () => {
        await assert.rejects(resolveChannel({ fetchChannel: async () => ({}), channelId: null }), /no channel id/);
        await assert.rejects(resolveChannel({ fetchChannel: async () => null, channelId: '1' }), /not found, or the bot cannot see it/);
        await assert.rejects(resolveChannel({ fetchChannel: async () => ({ id: '1' }), channelId: '1' }), /not a channel the bot can post in/);
        await assert.rejects(resolveChannel({ fetchChannel: async () => { throw new Error('Missing Access'); }, channelId: '1' }), /Missing Access/);
    });

    await test('every reachable channel with full permissions is healthy', async () => {
        const results = await checkTargets({
            targets: { general: '1', recruit: '2', admin: '3' },
            fetchChannel: async (id) => ({ id }),
            permissionsFor: () => ALL,
            extra: { admin: ['AttachFiles'] },
        });
        assert.deepStrictEqual(results, [
            { name: 'general', ok: true }, { name: 'recruit', ok: true }, { name: 'admin', ok: true },
        ]);
    });

    await test('an unresolved channel id is reported, not skipped', async () => {
        const [r] = await checkTargets({ targets: { general: null }, fetchChannel: async () => ({}), permissionsFor: () => ALL });
        assert.strictEqual(r.ok, false);
        assert.match(r.reason, /no channel id/);
    });

    await test('a channel the bot cannot see is reported', async () => {
        const [r] = await checkTargets({ targets: { recruit: '2' }, fetchChannel: async () => null, permissionsFor: () => ALL });
        assert.strictEqual(r.ok, false);
        assert.match(r.reason, /not found, or the bot cannot see it/);
    });

    await test('a fetch that throws is reported with its message, and the rest still run', async () => {
        const results = await checkTargets({
            targets: { general: '1', admin: '3' },
            fetchChannel: async (id) => { if (id === '1') throw new Error('Missing Access'); return { id }; },
            permissionsFor: () => ALL,
        });
        assert.strictEqual(results[0].ok, false);
        assert.match(results[0].reason, /Missing Access/);
        assert.deepStrictEqual(results[1], { name: 'admin', ok: true });
    });

    await test('a missing permission is named', async () => {
        const [r] = await checkTargets({
            targets: { general: '1' },
            fetchChannel: async (id) => ({ id }),
            permissionsFor: () => permsOf('ViewChannel', 'SendMessages'),
        });
        assert.deepStrictEqual(r, { name: 'general', ok: false, reason: 'missing permission(s): EmbedLinks' });
    });

    await test('an extra permission applies only to its own target', async () => {
        const results = await checkTargets({
            targets: { general: '1', admin: '3' },
            fetchChannel: async (id) => ({ id }),
            permissionsFor: () => permsOf('ViewChannel', 'SendMessages', 'EmbedLinks'),
            extra: { admin: ['AttachFiles'] },
        });
        assert.deepStrictEqual(results[0], { name: 'general', ok: true });
        assert.deepStrictEqual(results[1], { name: 'admin', ok: false, reason: 'missing permission(s): AttachFiles' });
    });

    await test('unreadable permissions are a failure, not a pass', async () => {
        const [r] = await checkTargets({ targets: { general: '1' }, fetchChannel: async (id) => ({ id }), permissionsFor: () => null });
        assert.strictEqual(r.ok, false);
        assert.match(r.reason, /could not read the bot's permissions/);
    });

    console.log(`${passed} passed`);
})();
