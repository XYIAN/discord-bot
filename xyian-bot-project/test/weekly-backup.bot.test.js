'use strict';

// The weekly report as bot.js posts it, with its two backups. Run:
//   node xyian-bot-project/test/weekly-backup.bot.test.js
//
// Drives the REAL bot.js, as officials-channel.bot.test.js does: the login is a no-op,
// and the ledger file and every state file stay in memory.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Client, Collection } = require('discord.js');
const stateStore = require('../lib/state-store');

const DEBUG = '1424329611969433703';
const SUGGESTIONS = path.join(__dirname, '..', 'data', 'suggestions.json');
const RAW = JSON.stringify([{ id: 1, text: 'gold is for talent cards', by: 'ana_name', userId: 'ana', at: '2026-03-01T00:00:00.000Z', status: 'approved', approvedBy: 'owner' }], null, 2);
let ledgerFile = RAW;
// A small knowledge base with nothing recent in it, and nothing for the boot to restore, so a week can be quiet.
const SEED_LEDGER = path.join(__dirname, '..', 'seeds', 'suggestions.json');
const KNOWLEDGE = ['data', 'seeds'].map((dir) => path.join(__dirname, '..', dir, 'knowledge.json'));
const readFile = fs.readFileSync;
fs.readFileSync = (file, ...rest) => {
    if (KNOWLEDGE.includes(file)) return JSON.stringify({ custom_facts: [{ text: 'an old fact about gold', added_by: 'ana_name', added_at: '2026-01-05' }] });
    if (file === SEED_LEDGER) return '[]';
    if (file !== SUGGESTIONS) return readFile(file, ...rest);
    if (ledgerFile === null) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return ledgerFile;
};
fs.writeFileSync = (file, data) => { if (file === SUGGESTIONS) ledgerFile = String(data); };
const states = {};
// New members: nobody in the week this Sunday's report is about, 5 in the one of next Sunday. A week starts on Sunday, UTC.
const DAY = 86_400_000, sundayOf = (t) => Math.floor((t - 3 * DAY) / (7 * DAY)) * 7 * DAY + 3 * DAY;
let ahead = 0;
const clock = Date.now;
Date.now = () => clock() + ahead;
states.newcomers = { since: Date.now() - 60 * DAY, people: {}, weeks: { [new Date(sundayOf(Date.now()) - 7 * DAY).toISOString().slice(0, 10)]: { joined: 5, wrote: 3, left: 1 } } };
stateStore.loadState = (name, defaults) => states[name] || defaults;
stateStore.saveState = (name, value) => { states[name] = JSON.parse(JSON.stringify(value)); return true; };
const report = () => states['sync-report-state'];

// The Sunday timer is caught instead of waited for.
let sunday = null;
const realTimeout = global.setTimeout;
global.setTimeout = (fn, ms, ...rest) => (String(fn).includes('postWeeklyKnowledgeReport') ? ((sunday = fn), { unref() {} }) : realTimeout(fn, ms, ...rest));

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const quiet = {}; const said = [];
for (const k of ['log', 'warn', 'error']) { quiet[k] = console[k]; console[k] = () => {}; }
require('../lib/home-server').id = 'g';                 // the server these tests play in
require('../bot.js');
for (const k of ['log', 'warn', 'error']) console[k] = (...a) => said.push(a.join(' '));

const sent = [];
let refuse = () => false;                                            // which posts Discord turns down
const channel = { id: DEBUG, name: 'debug-logs', type: 0, isThread: () => false, permissionsFor: () => null, messages: { fetch: async () => new Collection() },
    send: async (p) => { if (refuse(p)) throw new Error('Request entity too large'); sent.push(p); return { id: 'sent' }; } };
client.user = { id: '900', username: 'elder', tag: 'elder', bot: true };
client.channels.fetch = async (id) => { if (id !== DEBUG) throw new Error('Unknown Channel'); return channel; };
const mod = { id: 'off', displayName: 'off', user: { id: 'off', username: 'off_name', bot: false }, roles: { cache: new Collection([['r', { id: 'r', name: 'Moderator' }]]) }, permissions: { has: () => false } };
const reports = () => sent.filter((p) => p.embeds && /Weekly Knowledge Sync/.test(p.embeds[0].data.title));
const files = (p) => (p.files || []).map((f) => f.name.replace(/\d{4}-\d\d-\d\d/, 'DAY'));
const words = (p) => p.embeds[0].data.description;
const settle = () => new Promise((r) => realTimeout(r, 30));
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString();

async function syncreport() {
    sent.length = 0;
    const m = { id: '1', author: mod.user, member: mod, guild: { id: 'g', roles: { cache: new Collection() } }, guildId: 'g', channel: { ...channel, id: '5', name: 'cross-server' }, content: '!syncreport', createdTimestamp: Date.now(),
        webhookId: null, system: false, partial: false, reference: null, embeds: [], attachments: new Collection(), reactions: { cache: new Collection() },
        mentions: { repliedUser: null, users: new Collection(), members: new Collection() }, reply: async () => ({ id: 'r' }) };
    for (const fn of client.listeners('messageCreate')) await fn(m);
    return reports();
}
async function sundayRun() { sent.length = 0; said.length = 0; sunday(); await settle(); return reports(); }

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('!syncreport posts one report with both files, the ledger exactly as it is on the volume', async () => {
    const [post, ...more] = await syncreport();
    assert.strictEqual(more.length, 0);
    assert.deepStrictEqual(files(post), ['knowledge-DAY.json', 'suggestions-DAY.json']);
    assert.strictEqual(post.files[1].attachment.toString('utf8'), RAW);
    assert.ok(JSON.parse(post.files[0].attachment.toString('utf8')).custom_facts.length > 0);
    assert.match(words(post), /the full knowledge base and the suggestions ledger/);
    assert.ok(report().ledgerMark && report().ledgerSavedAt);
    assert.match(words(post), /^\*\*New members, \d+ \w+ to \d+ \w+:\*\* nobody joined\.$/m);
});
test('after a boot, a missing report brings the first backup without waiting for Sunday', async () => {
    states['sync-report-state'] = { lastWeeklyReportAt: daysAgo(2) };   // what the version before this one wrote
    sent.length = 0;
    client.guilds.cache.clear();
    client.emit('clientReady');
    for (let i = 0; i < 200 && !reports().length; i++) await settle();
    await settle();
    assert.deepStrictEqual(reports().map(files), [['knowledge-DAY.json', 'suggestions-DAY.json']]);
    assert.ok(sunday, 'and the Sunday timer is armed');
});
test('quiet Sunday, ledger unchanged: nothing is posted', async () => {
    states['sync-report-state'].lastWeeklyReportAt = daysAgo(7);
    assert.deepStrictEqual((await sundayRun()).map(files), []);
});
test('quiet Sunday, but people joined: the report goes out with the line about them', async () => {
    ahead = 7 * DAY;
    const posts = await sundayRun();
    ahead = 0;
    assert.strictEqual(posts.length, 1);
    assert.match(words(posts[0]), /^\*\*New members, .*:\*\* 5 joined\. In their first 7 days 3 of them wrote something, and 1 left again\.$/m);
    states['sync-report-state'].lastWeeklyReportAt = daysAgo(7);
});
test('a report by hand on Wednesday does not cost the week that Sunday is about', async () => {
    states['sync-report-state'].newMembersWeek = 'the week before';
    ahead = 7 * DAY;
    states['sync-report-state'].lastWeeklyReportAt = daysAgo(4);
    const first = await sundayRun(), second = await sundayRun();
    ahead = 0;
    assert.deepStrictEqual([first.length, second.length], [1, 0], 'once');
    assert.match(words(first[0]), /5 joined\./);
    states['sync-report-state'].lastWeeklyReportAt = daysAgo(7);
});
test('quiet Sunday, ledger changed: the report goes out for the ledger alone', async () => {
    ledgerFile = RAW.replace('talent cards', 'talent cards and weapons');
    const [post] = await sundayRun();
    assert.match(words(post), /\*\*New facts this week:\*\* 0/);
    assert.match(post.files[1].attachment.toString('utf8'), /cards and weapons/);
});
test('both files refused: the ledger goes alone, and the post says what is missing', async () => {
    refuse = (p) => (p.files || []).length > 1;
    const [post] = await syncreport();
    assert.deepStrictEqual(files(post), ['suggestions-DAY.json']);
    assert.match(words(post), /Not backed up, the upload failed:\*\* the full knowledge base/);
    assert.strictEqual(report().uploadFailed, true);
});
test('every file refused: text only, which is not a backup, so a quiet Sunday tries again', async () => {
    ledgerFile = RAW.replace('talent cards', 'talent cards only');
    const mark = report().ledgerMark;
    refuse = (p) => (p.files || []).length > 0;
    const [post] = await syncreport();
    assert.match(words(post), /Not backed up, the upload failed:\*\* the full knowledge base and the suggestions ledger/);
    assert.strictEqual(report().ledgerMark, mark, 'still the last good one');
    refuse = () => false;
    assert.deepStrictEqual((await sundayRun()).map(files), [['knowledge-DAY.json', 'suggestions-DAY.json']]);
    assert.notStrictEqual(report().ledgerMark, mark);
});
test('nothing reaches the channel: the week is not counted as done', async () => {
    const before = JSON.stringify(report());
    refuse = () => true;
    assert.deepStrictEqual((await syncreport()).map(files), []);
    assert.strictEqual(JSON.stringify(report()), before);
    refuse = () => false;
});
test('a lost or damaged ledger is reported, and no file pretends to be its backup', async () => {
    const mark = report().ledgerMark;
    for (const broken of [null, '[{"id":1,', '[]']) {
        ledgerFile = broken;
        said.length = 0;
        const [post] = await syncreport();
        assert.deepStrictEqual(files(post), ['knowledge-DAY.json'], String(broken));
        assert.match(words(post), /The suggestions ledger is not backed up/);
        assert.ok(said.some((l) => /^❌ Weekly backup: the suggestions ledger cannot be saved/.test(l)));
        assert.strictEqual(report().ledgerMark, mark);
        assert.strictEqual(ledgerFile, broken, 'the report never writes the ledger');
    }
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
