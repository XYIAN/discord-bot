'use strict';

// Discord's own commands: which ones there are, and that whoever uses one always hears something. Run:
//   node xyian-bot-project/test/app-commands.test.js
const assert = require('assert');
const { createAppCommands, whisper, same, FAILED } = require('../lib/app-commands');

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const quiet = async (fn) => {
    const real = { log: console.log, error: console.error }, lines = [];
    console.log = console.error = (...a) => lines.push(a.join(' '));
    try { await fn(lines); } finally { Object.assign(console, real); }
};
const chat = (name, more = {}) => ({ name, description: `About ${name}`, ...more });
const command = (data, run = async (i) => i.reply('ok')) => ({ data, run });
/** Discord sends back more than it was given, under other names. */
const stored = (data) => ({ id: '1', applicationId: '2', guildId: '3', version: '4', nsfw: false, type: 1, nameLocalizations: null, ...data, defaultMemberPermissions: data.default_member_permissions ? { bitfield: BigInt(data.default_member_permissions) } : null,
    options: (data.options || []).map((o) => ({ nameLocalizations: null, required: false, ...o, minLength: o.min_length, default_member_permissions: undefined })), default_member_permissions: undefined });
function guild(there = [], { fetch = null, set = null } = {}) {
    const g = { sets: [], commands: { fetch: fetch || (async () => new Map(there.map((c, i) => [String(i), c]))), set: async (list) => { if (set) await set(); g.sets.push(list); } } };
    return g;
}
function interaction(name, { type = 1, ...more } = {}) {
    const said = [];
    return { said, commandName: name, commandType: type, replied: false, deferred: false, isCommand: () => true, isAutocomplete: () => false,
        async reply(p) { said.push(['reply', p]); this.replied = true; }, async followUp(p) { said.push(['followUp', p]); }, ...more };
}

test('it is told apart from a button', () => {
    const c = createAppCommands({ commands: [] });
    assert.strictEqual(c.handles(interaction('rank')), true);
    assert.strictEqual(c.handles({ customId: 'pv:1:0', isCommand: () => false }), false);
    assert.strictEqual(c.handles({ customId: 'pv:1:0' }), false, 'the tests of the other desks send presses without isCommand');
});
test('a "/" command and one on a message may have the same name', async () => {
    const seen = [];
    const c = createAppCommands({ commands: [command(chat('save'), async () => seen.push('chat')), command({ name: 'save', type: 3 }, async () => seen.push('message'))] });
    await c.run(interaction('save', { type: 3 }));
    await c.run(interaction('save'));
    assert.deepStrictEqual(seen, ['message', 'chat']);
    assert.throws(() => createAppCommands({ commands: [command(chat('a')), command(chat('a'))] }), /Two commands/);
});
test('nothing is sent to Discord when it has them already', async () => {
    const list = [chat('rank', { options: [{ type: 6, name: 'member', description: 'Whose' }] }), chat('menu'), { name: 'Save it', type: 3, default_member_permissions: '8' }];
    const g = guild([...list].reverse().map(stored));
    assert.strictEqual(await createAppCommands({ commands: list.map((d) => command(d)) }).register(g), true);
    assert.deepStrictEqual(g.sets, []);
});
test('every difference is noticed', () => {
    const base = chat('rank', { options: [{ type: 3, name: 'board', description: 'Which', choices: [{ name: 'All', value: 'all' }] }] });
    const other = (change) => { const c = JSON.parse(JSON.stringify(base)); change(c); return [stored(c)]; };
    assert.ok(same([base], [stored(base)]));
    for (const change of [(c) => { c.name = 'ranks'; }, (c) => { c.description = 'x'; }, (c) => { c.type = 2; }, (c) => { c.default_member_permissions = '8'; }, (c) => { c.options = []; }, (c) => { c.options[0].required = true; },
        (c) => { c.options[0].choices[0].value = 'none'; }, (c) => { c.options[0].choices.push({ name: 'b', value: 'b' }); }, (c) => { c.options[0].description = 'y'; }, (c) => { c.options[0].min_length = 3; }]) assert.ok(!same([base], other(change)), String(change));
    assert.ok(!same([], [stored(base)]), 'one that is gone from the bot goes away on Discord too');
});
test('new ones are sent, all in one go', () => quiet(async (lines) => {
    const g = guild([stored(chat('train'))]);
    assert.strictEqual(await createAppCommands({ commands: [command(chat('rank')), command({ name: 'Save it', type: 3 })] }).register(g), true);
    assert.deepStrictEqual(g.sets.map((s) => s.map((c) => c.name)), [['rank', 'Save it']]);
    assert.match(lines[0], /2 command\(s\): \/rank, Save it/);
}));
test('a text names a command so that it can be tapped, as soon as its id is known', () => quiet(async () => {
    const c = createAppCommands({ commands: [command(chat('rank')), command({ name: 'rank', type: 2 })] });
    assert.strictEqual(c.mention('rank'), '`/rank`');
    const g = guild();
    g.commands.set = async () => new Map([['7', { ...stored({ name: 'rank', type: 2 }), id: '7' }], ['8', { ...stored(chat('rank')), id: '8' }]]);
    await c.register(g);
    assert.strictEqual(c.mention('rank'), '</rank:8>');
    const d = createAppCommands({ commands: [command(chat('rank'))] });
    await d.register(guild([{ ...stored(chat('rank')), id: '9' }]));
    assert.strictEqual(d.mention('rank'), '</rank:9>', 'also when there was nothing to send');
}));
test('when Discord says no, there is a line about it and the start goes on', () => quiet(async (lines) => {
    const broken = async () => { throw Object.assign(new Error('Missing Access'), { status: 403 }); };
    assert.strictEqual(await createAppCommands({ commands: [command(chat('rank'))] }).register(guild([], { set: broken })), false);
    assert.strictEqual(await createAppCommands({ commands: [command(chat('rank'))] }).register(guild([], { fetch: broken })), false);
    assert.ok(lines.length === 2 && lines.every((l) => l.startsWith('❌') && l.includes('Missing Access')));
}));
test('Discord has a problem for a moment: the bot tries again by itself, and says so in the log once', () => quiet(async (lines) => {
    const real = console.warn, small = []; console.warn = (l) => small.push(l);
    try {
        for (const [bad, wait] of [[4, [1, 2, 4, 8]], [99, [1, 2, 4, 8, 15, 30, 60, 60, 60]]]) {
            lines.length = small.length = 0;
            const waiting = [], g = guild(); let n = 0;
            g.commands.fetch = async () => { if (n++ < bad) throw Object.assign(new Error('Service Unavailable'), n % 2 ? { status: 503 } : {}); return new Map(); };
            const c = createAppCommands({ commands: [command(chat('rank'))], later: (fn, ms) => waiting.push([fn, ms / 60000]) });
            assert.strictEqual(await c.register(g), false);
            const waited = [];
            while (waiting.length) { const [fn, minutes] = waiting.shift(); waited.push(minutes); await fn(); }
            assert.deepStrictEqual([waited, g.sets.length], [wait, bad === 4 ? 1 : 0]);
            assert.deepStrictEqual(lines.map((l) => l.slice(0, 2)), (bad === 4 ? ['⚠️', '⌨️', '⚠️'] : ['⚠️', '❌']).map((l) => l.padEnd(2).slice(0, 2)), 'the ones with ⚠️ and ❌ get into #debug-logs');
            if (bad === 4) assert.match(lines.at(-1), /all is well again/);
            assert.strictEqual(small.length, bad === 4 ? 3 : 8);
        }
    } finally { console.warn = real; }
}));
test('whoever uses a command that breaks hears it, whatever was said before', () => quiet(async (lines) => {
    const c = createAppCommands({ commands: [command(chat('rank'), async () => { throw new Error('oh'); }), command(chat('late'), async (i) => { i.deferred = true; throw new Error('oh'); })] });
    const a = interaction('rank'); await c.run(a);
    const b = interaction('late'); await c.run(b);
    assert.deepStrictEqual(a.said, [['reply', whisper(FAILED)]]);
    assert.deepStrictEqual(b.said, [['followUp', whisper(FAILED)]]);
    assert.strictEqual(lines.length, 2);
    await c.run(interaction('rank', { reply: async () => { throw new Error('Unknown interaction'); } }));       // nothing more can be done, but nothing breaks
}));
test('a command from an older version gets an answer', async () => {
    const i = interaction('train');
    await createAppCommands({ commands: [] }).run(i);
    assert.match(i.said[0][1].content, /This command is gone/);
    assert.strictEqual(i.said[0][1].flags, 64);
});
test('a whisper stays a whisper, with other flags too, and pings nobody', () => {
    assert.deepStrictEqual(whisper('a'), { allowedMentions: { parse: [] }, content: 'a', flags: 64 });
    assert.strictEqual(whisper({ flags: 32768 }).flags, 32768 | 64);
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.stack}`); }
    }
    console.log(failed ? `\n${failed} failed` : '\nAll app command tests passed');
    process.exit(failed ? 1 : 0);
})();
