'use strict';

// Putting a weekly backup back in place. Run:
//   node xyian-bot-project/test/restore-backup.test.js
//
// Runs the real script in a child process on a folder of its own, with the backup behind
// a link on a small web server on this machine, as it is behind one in #debug-logs.
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'restore-backup.js');
const record = (id, text, status = 'approved', extra = {}) => ({ id, text, by: 'ana_name', userId: 'ana', at: '2026-12-01T00:00:00.000Z', status, ...extra });
const LEDGER = JSON.stringify([record(1, 'the first fact'), record(2, 'the second fact'), record(3, 'a third one', 'pending')], null, 2);
const KNOWLEDGE = JSON.stringify({ custom_facts: [{ text: 'gold is for talent cards' }], runes: { fire: { text: 'burns' } } });

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-backup-'));
const at = (name) => path.join(folder, name);
const inFolder = () => fs.readdirSync(folder).map((f) => f.replace(/\d{13}/, 'TIME')).sort();
const served = { '/ledger': LEDGER, '/knowledge': KNOWLEDGE };
const server = http.createServer((req, res) => { res.statusCode = served[req.url] === undefined ? 404 : 200; res.end(served[req.url] || 'gone'); });
const link = (name) => `http://127.0.0.1:${server.address().port}/${name}`;

/** Starts with only these files in the folder. */
function run(files, ...args) {
    for (const f of fs.readdirSync(folder)) fs.unlinkSync(at(f));
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(at(name), text);
    return new Promise((done) => execFile(process.execPath, [SCRIPT, ...args, '--data', folder], { env: { PATH: process.env.PATH } }, (e, out, err) => done({ code: e ? e.code : 0, out: out + err })));
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a lost volume: the ledger comes back byte for byte, and the count to compare is the one !contributions shows', async () => {
    const { code, out } = await run({}, link('ledger'), '--apply');
    assert.strictEqual(code, 0, out);
    assert.strictEqual(fs.readFileSync(at('suggestions.json'), 'utf8'), LEDGER);
    assert.deepStrictEqual(inFolder(), ['suggestions.json']);
    assert.match(out, /3 records, 2 of them approved[\s\S]*!contributions must now say "2 approved contributions total"/);
});
test('without --apply nothing changes, and what would be lost is named by number only', async () => {
    const live = JSON.stringify([record(1, 'the first fact'), record(2, 'the second fact'), record(3, 'a third one'), record(4, 'sent this morning', 'pending')]);
    const { code, out } = await run({ 'suggestions.json': live }, link('ledger'));
    assert.strictEqual(code, 0, out);
    assert.strictEqual(fs.readFileSync(at('suggestions.json'), 'utf8'), live);
    assert.deepStrictEqual(inFolder(), ['suggestions.json']);
    assert.match(out, /would be gone: #4\n.*older status: #3\n[\s\S]*Nothing was changed\. Add --apply/);
    assert.ok(!/ana/.test(out), out);
});
test('the file that was in place is kept, also a damaged one', async () => {
    for (const live of [JSON.stringify([record(4, 'sent this morning')]), '[{"id":1,"te']) {
        const { code, out } = await run({ 'suggestions.json': live }, link('ledger'), '--apply');
        assert.strictEqual(code, 0, out);
        assert.deepStrictEqual(inFolder(), ['suggestions.before-restore-TIME.json', 'suggestions.json']);
        assert.strictEqual(fs.readFileSync(at(fs.readdirSync(folder).find((f) => /before/.test(f))), 'utf8'), live);
        assert.strictEqual(fs.readFileSync(at('suggestions.json'), 'utf8'), LEDGER);
    }
});
test('the knowledge base goes to its own file, and has to be followed by a restart', async () => {
    const { code, out } = await run({ 'suggestions.json': LEDGER, 'knowledge.json': JSON.stringify({ custom_facts: [{ text: 'only live' }] }) }, link('knowledge'), '--apply');
    assert.strictEqual(code, 0, out);
    assert.strictEqual(fs.readFileSync(at('knowledge.json'), 'utf8'), KNOWLEDGE);
    assert.strictEqual(fs.readFileSync(at('suggestions.json'), 'utf8'), LEDGER);
    assert.match(out, /1 texts are only in the file that is in place now[\s\S]*Restart the service NOW/);
});
test('a file downloaded before works like a link', async () => {
    const file = path.join(folder, 'download.json');
    const { code, out } = await run({ 'download.json': LEDGER }, file, '--apply');
    assert.strictEqual(code, 0, out);
    assert.deepStrictEqual(inFolder(), ['download.json', 'suggestions.json']);
});
test('a file that is no backup never replaces anything', async () => {
    const bad = {
        'cut short': [LEDGER.slice(0, 90), /neither the suggestions ledger nor the knowledge base/], 'empty list': ['[]', /neither/], 'no list': ['{"a":1}', /neither/], 'nothing': ['null', /neither/],
        'a ledger without ids, like a public copy': [JSON.stringify([{ id: 1, text: 'x', contributor: 'c1', status: 'approved' }]), /names nobody/],
    };
    for (const [what, [text, why]] of Object.entries(bad)) {
        served['/bad'] = text;
        const { code, out } = await run({ 'suggestions.json': LEDGER }, link('bad'), '--apply');
        assert.strictEqual(code, 1, what);
        assert.match(out, /^❌ Nothing was changed: /, what);
        assert.match(out, why, what);
        assert.deepStrictEqual([inFolder(), fs.readFileSync(at('suggestions.json'), 'utf8')], [['suggestions.json'], LEDGER], what);
    }
});
test('an old link, or none, says what to do', async () => {
    const old = await run({}, link('expired'), '--apply');
    assert.deepStrictEqual([old.code, inFolder()], [1, []]);
    assert.match(old.out, /answered 404\. .*copy it again/);
    assert.match((await run({}, '--apply')).out, /say which backup/);
});

(async () => {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    let passed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
    }
    server.close();
    fs.rmSync(folder, { recursive: true, force: true });
    console.log(`\n${passed}/${tests.length} passed`);
})();
