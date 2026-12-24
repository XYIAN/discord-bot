'use strict';

// What a real boot does with the contribution ledger, and what it posts. Run:
//   node xyian-bot-project/test/ledger-restore.bot.test.js
//
// Drives the REAL bot.js, as officials-channel.bot.test.js does: the login is a no-op,
// and every file it writes stays in memory. Its clientReady handler runs once per boot
// here, so one process can go through several.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';
delete process.env.CONTRIBUTORS;

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Client, Collection } = require('discord.js');
const stateStore = require('../lib/state-store');

const DEBUG = '1424329611969433703';
const at = (...p) => path.join(__dirname, '..', ...p);
const LEDGER = at('data', 'suggestions.json'), SEED = at('seeds', 'suggestions.json'), KNOWLEDGE = [at('data', 'knowledge.json'), at('seeds', 'knowledge.json')];
const ID = (n) => String(n).repeat(18);
const RIGHT = `c1=${ID(1)}:ana_name, c2=${ID(2)}:ben_name`;
// Four contributions of c1, six of c2.
const seed = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, text: `contribution number ${i + 1} about the game`, contributor: i < 4 ? 'c1' : 'c2', at: `2026-03-${10 + i}T00:00:00.000Z`, status: 'approved', approvedVia: 'fact_sync' }));
const inLedger = (r) => ({ id: r.id, text: r.text, by: r.contributor === 'c1' ? 'ana_name' : 'ben_name', userId: ID(r.contributor === 'c1' ? 1 : 2), at: r.at, status: 'approved', approvedBy: 'owner', approvedByName: 'XYIAN' });

// ── files in memory ─────────────────────────────────────────────────────────

const CUT = '[{"id":1,"text":"cut in the mid';
const files = { [SEED]: JSON.stringify(seed), [KNOWLEDGE[0]]: '{"custom_facts":[]}', [KNOWLEDGE[1]]: '{"custom_facts":[]}' };   // no ledger: an empty volume
const real = { read: fs.readFileSync, exists: fs.existsSync, save: stateStore.saveState };
const mine = (file) => [LEDGER, SEED, ...KNOWLEDGE].includes(file) || String(file).startsWith(at('data', 'suggestions'));
fs.readFileSync = (file, ...rest) => {
    if (!mine(file)) return real.read(file, ...rest);
    if (file === LEDGER && badReads-- > 0) throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' });
    if (!(file in files)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return files[file];
};
fs.existsSync = (file) => (mine(file) ? file in files : real.exists(file));
let badReads = 0;                                                    // how many reads of the ledger fail from here on
let full = false;                                                    // a full volume: a write empties the file first, and only then fails
fs.writeFileSync = (file, data) => { files[file] = full ? '' : String(data); if (full) throw new Error('ENOSPC'); };
fs.renameSync = (from, to) => { if (full) throw new Error('EROFS'); files[to] = files[from]; delete files[from]; };
fs.unlinkSync = (file) => { delete files[file]; };
fs.copyFileSync = (from, to) => { files[to] = files[from]; };
stateStore.loadState = (name, defaults) => (name === 'sync-report-state' ? { ledgerMark: null, lastWeeklyReportAt: new Date().toISOString() } : defaults);
stateStore.saveState = (name, value) => (name === 'suggestions' ? real.save(name, value) : true);
const ledger = () => JSON.parse(files[LEDGER]);

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const realTimeout = global.setTimeout;
global.setInterval = () => ({ unref() {} });                         // a boot arms daily timers; none is waited for
const quiet = {}; const said = [];
for (const k of ['log', 'warn', 'error']) { quiet[k] = console[k]; console[k] = (...a) => said.push(a.join(' ')); }
// Loaded twice, because some of it happens before any message or event: on an empty volume, then on a damaged ledger.
require('../lib/home-server').id = 'g';                 // the server these tests play in
require('../bot.js');
const onEmptyVolume = files[LEDGER];
files[LEDGER] = CUT;
delete require.cache[require.resolve('../bot.js')];
require('../bot.js');
const ready = client.listeners('clientReady')[0];

// ── a small Discord ─────────────────────────────────────────────────────────

const sent = [];
const channelNamed = (id, name) => ({ id, name, type: 0, isTextBased: () => true, isThread: () => false, permissionsFor: () => null, messages: { fetch: async () => new Collection() },
    send: async (p) => { sent.push({ to: name, ...(typeof p === 'string' ? { content: p } : p) }); return { id: 'sent' }; } });
const debug = channelNamed(DEBUG, 'debug-logs');
client.user = { id: '900', username: 'elder', tag: 'elder', bot: true };
client.channels.fetch = async (id) => (id === DEBUG ? debug : channelNamed(id, `channel ${id.slice(-3)}`));
const roles = new Collection(['AI Enabled', 'Arch Scholar', 'Arch Sage'].map((name) => [name, { id: name, name }]));
const members = {};
const member = (id, username, held) => {
    const user = { id, username, bot: false, send: async (p) => { sent.push({ to: `dm:${username}`, content: p.content || p }); } };
    members[id] = { id, displayName: username, user, granted: [], roles: { cache: new Collection(held.map((n) => [n, { id: n, name: n }])), add: async (r) => { members[id].granted.push(r.name); members[id].roles.cache.set(r.name, r); } }, permissions: { has: () => false } };
};
const looked = [];
client.users.fetch = async (id) => { looked.push(id); if (!members[id]) throw Object.assign(new Error('Unknown User'), { code: 10013 }); return members[id].user; };
const guild = { id: 'g', name: 'g', channels: { cache: new Collection(), fetch: async () => new Collection() }, members: { cache: new Collection(), me: {}, fetch: async (id) => (id ? members[id] || Promise.reject(new Error('Unknown Member')) : new Collection()) }, roles: { cache: roles, everyone: { id: 'g' } } };
client.guilds.cache.set('g', guild);

/** `!suggest`, from a member who may. Returns what the bot answered. One person can send one a minute. */
async function suggest(text, who = 3) {
    member(ID(who), 'cat', ['AI Enabled']);
    const answers = [];
    const m = { id: '1', author: members[ID(who)].user, member: members[ID(who)], guild, guildId: 'g', channel: channelNamed('5', 'cross-server'), content: `!suggest ${text}`, createdTimestamp: Date.now(), webhookId: null, system: false, partial: false, reference: null, embeds: [],
        attachments: new Collection(), reactions: { cache: new Collection() }, mentions: { repliedUser: null, users: new Collection(), members: new Collection() }, reply: async (p) => { answers.push(p.content || p); return { id: 'r' }; } };
    for (const fn of client.listeners('messageCreate')) await fn(m);
    return answers.join();
}
const kept = () => Object.keys(files).filter((f) => /suggestions\.damaged-\d+\.json$/.test(f));

/** One boot. Returns the lines it wrote about the ledger. */
async function boot(contributors, { held = [['AI Enabled'], ['AI Enabled']] } = {}) {
    if (contributors === undefined) delete process.env.CONTRIBUTORS; else process.env.CONTRIBUTORS = contributors;
    member(ID(1), 'ana_name', held[0]); member(ID(2), 'ben_name', held[1]);
    for (const list of [sent, said, looked]) list.length = 0;
    await ready.call(client);
    await new Promise((r) => realTimeout(r, 20));
    return said.filter((l) => /Restored|CONTRIBUTORS|archived|That takes|ledger/i.test(l));
}
/** Everything posted that is about a member. The deploy notice and the channel check are not. */
const aboutMembers = () => sent.filter((p) => /ana_name|ben_name|Scholar|Sage/.test(JSON.stringify(p)));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('an empty volume is not given a raw copy of the seed', () => {
    assert.strictEqual(onEmptyVolume, undefined);
});
test('a damaged ledger is set aside before the bot is connected, so a !suggest during the boot cannot write over it', async () => {
    assert.deepStrictEqual([kept().map((f) => files[f]), files[LEDGER]], [[CUT], undefined], 'before the first message or ready');
    assert.match(await suggest('a suggestion sent during the boot'), /submitted for admin review/);
    assert.deepStrictEqual(ledger().map((r) => r.text), ['a suggestion sent during the boot']);
    const lines = (await boot(RIGHT)).join('\n');
    assert.match(lines, /❌ The suggestions ledger was damaged\. It is kept as data\/suggestions\.damaged-\d+\.json; [\s\S]*Restored 10 .*It had 1, now 11/, 'said once #debug-logs can hear it');
    assert.deepStrictEqual(kept().map((f) => files[f]), [CUT]);
    delete files[kept()[0]]; delete files[LEDGER];                   // the tests below start with an empty volume
});
test('empty volume, no variable: no ledger is written, and #debug-logs hears why', async () => {
    const lines = (await boot(undefined)).join('\n');
    assert.strictEqual(files[LEDGER], undefined);
    assert.match(lines, /❌ CONTRIBUTORS is not set/);
    assert.match(lines, /❌ 10 archived contribution\(s\).*\(c1: 4, c2: 6\)/);
    assert.deepStrictEqual(members[ID(1)].granted, []);
});
test('one boot later the variable is there: all come back beside what a member sent meanwhile', async () => {
    const own = { id: 1, text: 'a brand new suggestion', by: 'cat', userId: ID(3), at: '2026-12-24T10:00:00.123Z', status: 'pending' };
    files[LEDGER] = JSON.stringify([own]);
    const lines = (await boot(RIGHT)).join('\n');
    assert.match(lines, /🛟 Restored 10 .*\(c1: 4, c2: 6\)\. It had 1, now 11\. 1 got a new number/);
    assert.deepStrictEqual(ledger()[0], own);
    assert.ok(ledger().slice(1).every((r) => /^(\d)\1{17}$/.test(r.userId) && r.approvedBy === 'owner' && !r.contributor), 'whole records, approver filled in');
});
test('the roles they earn are given without a DM or a public post', async () => {
    assert.deepStrictEqual([members[ID(1)].granted, members[ID(2)].granted], [[], ['Arch Scholar']]);
    const posts = aboutMembers();
    assert.deepStrictEqual(posts.map((p) => p.to), ['debug-logs'], JSON.stringify(posts));
    assert.match(posts[0].content, /Contributor roles reconciled\*\* \(startup\)\n• \*\*ben_name\*\* → Arch Scholar \(6 approved\)$/);
    assert.ok(said.some((l) => /That takes c2 from 0 to 6 approved, which earns Arch Scholar/.test(l)));
});
test('a second boot restores nothing, writes nothing and asks Discord nothing', async () => {
    const before = files[LEDGER];
    const lines = await boot(RIGHT, { held: [['AI Enabled'], ['AI Enabled', 'Arch Scholar']] });
    assert.ok(!lines.some((l) => /Restored|❌|⚠️/.test(l)), lines.join('\n'));
    assert.strictEqual(files[LEDGER], before);
    assert.deepStrictEqual([looked, aboutMembers(), members[ID(2)].granted], [[], [], []]);
});
test('passing 5 because of one restored record: the same, a role and a line in #debug-logs', async () => {
    files[LEDGER] = JSON.stringify(seed.filter((r) => r.id > 5 || r.id < 5).map(inLedger).filter((r) => r.id !== 6));   // ben has 4
    await boot(RIGHT);
    assert.deepStrictEqual(members[ID(2)].granted, ['Arch Scholar']);
    assert.deepStrictEqual(aboutMembers().map((p) => p.to), ['debug-logs']);
});
test('swapped keys: the ledger stays as it is, and the log says which keys', async () => {
    files[LEDGER] = JSON.stringify(seed.filter((r) => r.id !== 4).map(inLedger));
    const before = files[LEDGER];
    const lines = (await boot(`c1=${ID(2)}:ben_name, c2=${ID(1)}:ana_name`)).join('\n');
    assert.strictEqual(files[LEDGER], before);
    assert.match(lines, /not used for c1[\s\S]*not used for c2[\s\S]*1 archived contribution\(s\).*\(c1: 1\)/);
});
test('only the ids swapped, on an empty volume: Discord is asked, and nothing is restored', async () => {
    delete files[LEDGER];
    const lines = (await boot(`c1=${ID(2)}:ana_name, c2=${ID(1)}:ben_name`)).join('\n');
    assert.strictEqual(files[LEDGER], undefined);
    assert.match(lines, /c1: Discord calls this account by the username of c2/);
});
test('an id that is no Discord account is not used; one Discord could not look up is', async () => {
    delete files[LEDGER];
    await boot(`c1=${ID(7)}:ana_name, c2=${ID(2)}:ben_name`);
    assert.deepStrictEqual([...new Set(ledger().map((r) => r.by))], ['ben_name']);
    delete files[LEDGER];
    const fetch = client.users.fetch;
    client.users.fetch = async () => { throw new Error('503'); };
    try { await boot(RIGHT); } finally { client.users.fetch = fetch; }
    assert.strictEqual(ledger().length, 10);
});
test('a malformed variable does not stop the boot or touch the ledger', async () => {
    files[LEDGER] = JSON.stringify(seed.slice(1).map(inLedger));
    const before = files[LEDGER];
    const lines = (await boot('{"c1":')).join('\n');
    assert.strictEqual(files[LEDGER], before);
    assert.match(lines, /CONTRIBUTORS cannot be read[\s\S]*📒 Contribution ledger: 9 record/);
});
test('a ledger that is there but cannot be read is not an empty one: nothing is restored and nothing saved', async () => {
    const live = JSON.stringify([...seed.slice(0, 9).map(inLedger), { id: 60, text: 'only in the live ledger', by: 'cat', userId: ID(3), at: '2026-12-24T10:00:00.123Z', status: 'approved', approvedBy: 'owner' }]);
    files[LEDGER] = live;
    badReads = Infinity;
    try {
        const lines = (await boot(RIGHT)).join('\n');
        assert.match(lines, /❌ .*cannot be read \(EIO\)[\s\S]*Nothing was restored/);
        assert.ok(!/🛟|EMPTY/.test(lines), lines);
        assert.match(await suggest('a suggestion on a bad day', 4), /Could not save your suggestion/);
    } finally { badReads = 0; }
    assert.strictEqual(files[LEDGER], live);
    assert.match((await boot(RIGHT)).join('\n'), /Restored 1 .*It had 10, now 11/, 'the next boot restores');
});
test('one failed read is enough to refuse the save, also when the file can be read again a moment later', async () => {
    files[LEDGER] = JSON.stringify(seed.map(inLedger));
    const before = files[LEDGER];
    badReads = 1;
    said.length = 0;
    assert.match(await suggest('a suggestion after a failed read', 5), /Could not save your suggestion/);
    assert.strictEqual(files[LEDGER], before);
    assert.ok(said.some((l) => /❌ The suggestions ledger was not saved: 10 record\(s\) in the file are not in the new list/.test(l)), said.join('\n'));
});
test('a full volume: nothing is reported as restored, and the ledger is as it was', async () => {
    for (const content of [undefined, JSON.stringify(seed.slice(1).map(inLedger)), CUT]) {
        if (content) files[LEDGER] = content; else delete files[LEDGER];
        full = true;
        let lines;
        try { lines = (await boot(RIGHT)).join('\n'); } finally { full = false; }
        assert.ok(!/🛟/.test(lines), lines);
        assert.match(lines, content === CUT ? /damaged and could not be set aside/ : /could not be restored: the ledger was not saved/);
        assert.strictEqual(files[LEDGER], content);
        assert.deepStrictEqual(Object.keys(files).filter((f) => /\.tmp$/.test(f)), [], 'no half file is left');
    }
});
test('none of these lines held an id', () => {
    assert.ok(!said.some((l) => /CONTRIBUTORS|archived/.test(l) && /\d{17}/.test(l)));
});

(async () => {
    let passed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; quiet.log(`  ✓ ${name}`); }
        catch (e) { quiet.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
    }
    quiet.log(`\n${passed}/${tests.length} passed`);
    process.exit(process.exitCode || 0);                // the health server and the timers keep running otherwise
})();
