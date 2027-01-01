'use strict';

// The scripts that credit contributors from the public, keyed ledger. Run:
//   node xyian-bot-project/test/ledger-archive.test.js
//
// The scripts run for real in a child process, with a made-up Discord, a made-up
// ledger, and every file they write caught in memory. No .env is read.
const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseContributors } = require('../lib/contributors');
const { planCredits, refusals, keyOf, nameOf } = require('../lib/ledger-archive');

const at = (...p) => path.join(__dirname, '..', ...p);
const SEED = at('seeds', 'suggestions.json'), KNOWLEDGE = at('data', 'knowledge.json'), SEED_KNOWLEDGE = at('seeds', 'knowledge.json');
const ID = (n) => String(n).repeat(18);
const MEMBER = /(\d)\1{16}/;                                  // any of the made-up ids
const PEOPLE = `c1=${ID(1)}:ana_name, c2=${ID(2)}:ben_name`;
const KNOWN = [
    { id: 1, text: 'The first fact that ana sent, about runes', contributor: 'c1', at: '2026-03-01T00:00:00.000Z', status: 'approved' },
    { id: 3, text: 'The first fact that ben sent, about gear', contributor: 'c2', at: '2026-03-02T00:00:00.000Z', status: 'approved' },
];
const said = (n, username, text, day = '2026-12-20') => ({ id: `m${text.length}`, content: text, author: { id: ID(n), username }, timestamp: `${day}T10:11:12.000Z` });
const OLD = [said(1, 'ana_name', `!addfact ${KNOWN[0].text}`), said(2, 'ben_name', `!addfact ${KNOWN[1].text}`)];
const NEW = said(1, 'ana_name', '!addfact A second fact by ana, on the island event');
const STRANGER = said(3, 'cat_name', '!addfact Something cat found out about hatching eggs');

let passed = 0;
const test = (name, fn) => {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
};

/** Runs in the child, before the script. */
function preload({ seed, knowledge, messages, paths, script }) {
    const fs = require('fs'), https = require('https'), Module = require('module');
    const files = { [paths.SEED]: seed, [paths.KNOWLEDGE]: knowledge, [paths.SEED_KNOWLEDGE]: knowledge };
    const written = {}, posts = [];
    const load = Module._load;
    Module._load = function (name, ...rest) { return name === 'dotenv' ? { config: () => ({}) } : load.call(this, name, ...rest); };
    const read = fs.readFileSync;
    fs.readFileSync = (file, ...rest) => {
        if (/\.env/.test(String(file))) throw new Error('a test read an .env file');
        if (!(file in files)) return read(file, ...rest);
        if (files[file] === null) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        return files[file];
    };
    fs.writeFileSync = (file, data) => { written[file] = String(data); };
    https.request = (options, done) => {
        let body = '';
        return { on() {}, write(d) { body += d; }, end() {
            if (options.method !== 'GET') posts.push({ path: options.path, body: JSON.parse(body) });
            const answer = options.method !== 'GET' ? { id: 'dm' } : /before=/.test(options.path) ? [] : messages;
            const res = { statusCode: 200, on(event, fn) { if (event === 'data') fn(JSON.stringify(answer)); if (event === 'end') fn(); } };
            setImmediate(() => done(res));
        } };
    };
    globalThis.fetch = async (url, { body }) => { posts.push({ path: new URL(url).pathname, body: JSON.parse(body) }); return Response.json({ id: 'dm' }); };
    process.on('exit', () => require('fs').writeSync(1, `\n@@${JSON.stringify({ written, posts })}`));
    const { main } = require(script);                       // one that gives out main() starts by itself only from the command line
    main?.(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}

function run(script, args = [], { contributors = PEOPLE, owner = ID(9), messages = OLD, seed = JSON.stringify(KNOWN) } = {}) {
    const knowledge = JSON.stringify({ custom_facts: KNOWN.map((r) => ({ text: r.text })) });
    const input = { seed, knowledge, messages, paths: { SEED, KNOWLEDGE, SEED_KNOWLEDGE }, script: at('scripts', script) };
    const env = { PATH: process.env.PATH, DISCORD_TOKEN: 'test' };
    if (contributors) env.CONTRIBUTORS = contributors;
    if (owner) env.OWNER_ID = owner;
    // "-" stands where the script's own path would be in process.argv.
    const child = spawnSync(process.execPath, ['-e', `(${preload})(${JSON.stringify(input)})`, '--', '-', ...args], { env, encoding: 'utf8' });
    const [out, rest] = child.stdout.split('\n@@');
    assert.ok(rest, `${script} did not get to its end: ${child.stderr}`);
    const text = out + child.stderr;
    assert.ok(!MEMBER.test(text), `${script} printed a member id`);
    return { code: child.status, out: text, ...JSON.parse(rest) };
}

// ── the rules ───────────────────────────────────────────────────────────────

const archive = (raw = PEOPLE) => ({ records: KNOWN, ...parseContributors(raw) });
const fact = (n, username, text) => ({ text, username, userId: ID(n), date: '2026-12-20' });

test('a contribution that is not in the archive becomes a record with a key', () => {
    const plan = planCredits({ archive: archive(), contributions: [fact(1, 'ana_name', KNOWN[0].text), fact(2, 'ben_name', 'x'.repeat(300))] });
    assert.deepStrictEqual(plan.add, [{ id: 4, text: 'x'.repeat(200), contributor: 'c2', at: '2026-12-20T00:00:00.000Z', status: 'approved', approvedVia: 'fact_sync' }]);
    assert.deepStrictEqual(refusals({ archive: archive(), ...plan }), []);
});
test('a person who has no key yet is named, with the next free key, once', () => {
    const plan = planCredits({ archive: archive(), contributions: [fact(3, 'cat_name', 'one new thing'), fact(3, 'cat_name', 'another new thing'), fact(4, 'dan_name', 'a third thing')] });
    assert.deepStrictEqual(plan.strangers, [{ key: 'c3', username: 'cat_name' }, { key: 'c4', username: 'dan_name' }]);
    assert.deepStrictEqual(plan.add, []);
    assert.match(refusals({ archive: archive(), ...plan })[0], /cat_name has no key yet\. Add c3=<their Discord user id>:cat_name/);
});
test('the variable is checked before anything else, and every key of the archive must be in it', () => {
    assert.deepStrictEqual(refusals({ archive: archive('') }), ['CONTRIBUTORS is not set']);
    assert.deepStrictEqual(refusals({ archive: archive(`c1=${ID(1)}:ana_name`) }), ['CONTRIBUTORS has no entry for c2']);
});
test('a person whose own key is missing or wrong in the variable is never told to take a second one', () => {
    const news = [fact(2, 'ben_name', 'one new thing by ben'), fact(3, 'cat_name', 'one new thing by cat')];
    const missing = archive(PEOPLE.split(', ')[0]);
    assert.deepStrictEqual(refusals({ archive: missing, ...planCredits({ archive: missing, contributions: news }) }), ['CONTRIBUTORS has no entry for c2']);
    const wrong = archive(`c1=${ID(1)}:ana_name, c2=${ID(7)}:ben_name`);
    const lines = refusals({ archive: wrong, ...planCredits({ archive: wrong, contributions: [fact(2, 'ben_name', KNOWN[1].text), ...news] }) });
    assert.strictEqual(lines.length, 1);
    assert.match(lines[0], /wrong for c2: another account wrote 1/);
});
test('keys swapped in the variable are seen from who wrote the messages', () => {
    const swapped = archive(`c1=${ID(2)}:ben_name, c2=${ID(1)}:ana_name`);
    const plan = planCredits({ archive: swapped, contributions: KNOWN.map((r) => fact(Number(r.contributor[1]), '', r.text)) });
    assert.deepStrictEqual([...plan.wrong.keys()], ['c1', 'c2']);
    assert.match(refusals({ archive: swapped, ...plan }).join('\n'), /wrong for c1: another account wrote 1[\s\S]*wrong for c2/);
});
test('keyOf and nameOf', () => {
    const { people } = archive();
    assert.deepStrictEqual([keyOf(people, ID(2)), keyOf(people, ID(3)), nameOf(people, 'c1'), nameOf(people, 'c7')], ['c2', null, 'ana_name', 'c7']);
});

// ── sync-facts.js ───────────────────────────────────────────────────────────

test('sync-facts dry run: writes nothing, keeps the lines the health check greps', () => {
    const { code, out, written, posts } = run('sync-facts.js', [], { messages: [...OLD, NEW] });
    assert.deepStrictEqual([code, written, posts], [0, {}, []]);
    assert.match(out, /NEW facts to add: +1\b/);
    assert.match(out, /Approved suggestions not synced: 0/);
    assert.match(out, /ana_name \(c1\): 2 total contributions, 1 already credited, 1 to credit → 2 total approved/);
});
test('sync-facts --apply: the credit goes to the seed, by key, without an id or a username', () => {
    const { code, written, posts } = run('sync-facts.js', ['--apply'], { messages: [...OLD, NEW] });
    assert.strictEqual(code, 0);
    assert.deepStrictEqual(Object.keys(written).sort(), [KNOWLEDGE, SEED, SEED_KNOWLEDGE].sort());
    const records = JSON.parse(written[SEED]);
    assert.deepStrictEqual(records.slice(0, 2), KNOWN);
    assert.deepStrictEqual(records[2], { id: 4, text: 'A second fact by ana, on the island event', contributor: 'c1', at: '2026-12-20T00:00:00.000Z', status: 'approved', approvedVia: 'fact_sync' });
    assert.ok(!MEMBER.test(Object.values(written).join('')));
    assert.deepStrictEqual(posts.map((p) => p.path), ['/api/v10/users/@me/channels', '/api/v10/channels/dm/messages'], 'one DM, to ana');
});
test('sync-facts with a person who has no key yet: writes and sends nothing, and says what to add', () => {
    for (const mode of ['--apply', '--notify']) {
        const { code, out, written, posts } = run('sync-facts.js', [mode], { messages: [...OLD, NEW, STRANGER] });
        assert.deepStrictEqual([code, written, posts], [1, {}, []], mode);
        assert.match(out, /❌ Nothing was written:[\s\S]*cat_name has no key yet\. Add c3=/);
    }
    const dry = run('sync-facts.js', [], { messages: [...OLD, STRANGER] });
    assert.strictEqual(dry.code, 0);
    assert.match(dry.out, /cat_name \(not in CONTRIBUTORS\)[\s\S]*--apply would refuse to write:/);
});
test('sync-facts --apply without a usable variable, or without OWNER_ID: writes and sends nothing', () => {
    const cases = { 'CONTRIBUTORS is not set': { contributors: '' }, 'CONTRIBUTORS cannot be read': { contributors: `${PEOPLE}, c3` }, 'CONTRIBUTORS has no entry for c2': { contributors: PEOPLE.split(', ')[0] }, 'CONTRIBUTORS is wrong for c1': { contributors: `c1=${ID(2)}:ben_name, c2=${ID(1)}:ana_name` }, 'OWNER_ID is not set': { owner: '' } };
    for (const [why, how] of Object.entries(cases)) {
        const { code, out, written, posts } = run('sync-facts.js', ['--notify'], { messages: [...OLD, NEW], ...how });
        assert.deepStrictEqual([code, written, posts], [1, {}, []], why);
        assert.ok(out.includes(why), `${why}: ${out}`);
    }
});
test('no script takes a missing, damaged or empty ledger for one without records', () => {
    for (const script of ['sync-facts.js', 'send-sync-dm.js', 'audit-contributions.js', 'audit-arch-ai-full.js']) {
        for (const seed of [null, '[{"id":', '{}', '[]']) {
            const { code, out, written, posts } = run(script, script.startsWith('send') ? ['ana_name'] : ['--apply'], { messages: [...OLD, NEW], seed });
            assert.deepStrictEqual([code, written, posts], [1, {}, []], `${script} with ${seed}`);
            assert.match(out, /seeds\/suggestions\.json cannot be used/, `${script} with ${seed}`);
        }
    }
});

// ── the others ──────────────────────────────────────────────────────────────

test('send-sync-dm finds the person by username and counts their key', () => {
    const { code, posts } = run('send-sync-dm.js', ['Ana_Name']);
    assert.strictEqual(code, 0);
    assert.strictEqual(posts[0].body.recipient_id, ID(1));
    assert.match(posts[1].body.content, /You now have \*\*1\*\* approved contribution\./);
    for (const [who, how, why] of [['cat_name', {}, /nobody called "cat_name"/], ['ana_name', { contributors: '' }, /CONTRIBUTORS is not set/]]) {
        const no = run('send-sync-dm.js', [who], how);
        assert.deepStrictEqual([no.code, no.posts], [1, []]);
        assert.match(no.out, why);
    }
});
test('the audits say who by key, never by id', () => {
    const messages = [...OLD, NEW, STRANGER, said(2, 'ben_name', `!suggest ${KNOWN[1].text}`)];
    assert.match(run('audit-contributions.js', [], { messages }).out, /ana_name +posted= +2 +unrecorded= +1 +\(c1\)[\s\S]*cat_name .*\(not in CONTRIBUTORS\)/);
    const { written } = run('audit-arch-ai-full.js', ['--json'], { messages: messages.map((m, i) => ({ ...m, id: String(4194304 * (i + 1)) })) });
    const report = JSON.parse(Object.values(written)[0]);
    assert.ok(!MEMBER.test(JSON.stringify(report)));
    assert.deepStrictEqual([report.allSuggests[0].contributor, report.allSuggests[0].repoBy], ['c2', 'ben_name']);
});

console.log(`\n${passed} passed${process.exitCode ? ', with FAILURES' : ''}`);
