'use strict';

// All six features in one bot, next to origin/main. Only on the branch try/all-six. Run:
//   node xyian-bot-project/test/all-features.bot.test.js
//
// Every run is the real bot.js with the real discord.js in a process of its own, see test/fixtures/whole-bot.js. Only
// the clock and Discord are made up. The same things happen to both versions, and then every request they sent to
// Discord is compared: posts, edits, deletions, reactions, roles, private messages, in this order and at this second.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, execFile } = require('child_process');
const S = require('./fixtures/whole-bot-scenes');

const MAIN = 'cd1f053';                 // v3.55.0, what runs now
const HERE = path.join(__dirname, '..'), REPO = path.join(HERE, '..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'all-six-')));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const mainCode = path.join(tmp, 'main', 'xyian-bot-project');
fs.mkdirSync(path.join(tmp, 'main'));
execFileSync('tar', ['-x', '-C', path.join(tmp, 'main')], { input: execFileSync('git', ['archive', MAIN, 'xyian-bot-project'], { cwd: REPO, maxBuffer: 1e9 }) });

let runs = 0;
/** One life of the bot. `after`: an earlier run whose files and whose Discord it finds. `notes`: 'own' is CHANGELOG.md as it stands here, 'released' with a number for the section on top. */
function live(code, scene, from, { to = null, after = null, on = false, latency = 0, notes = MAIN } = {}) {
    const root = path.join(tmp, `run-${++runs}`), bot = path.join(root, 'bot'), out = path.join(root, 'out.json'), world = path.join(root, 'world.json');
    fs.mkdirSync(path.join(bot, 'data'), { recursive: true });
    fs.symlinkSync(path.join(path.dirname(require.resolve('discord.js')), '..', '..'), path.join(root, 'node_modules'));
    for (const f of ['bot.js', 'lib', 'assets', 'seeds']) fs.cpSync(path.join(code, f), path.join(bot, f), { recursive: true });
    const changelog = fs.readFileSync(path.join(notes === MAIN ? mainCode : HERE, 'CHANGELOG.md'), 'utf8');
    fs.writeFileSync(path.join(bot, 'CHANGELOG.md'), notes === 'released' ? changelog.replace('## [Unreleased]', '## [3.56.0] - 2026-12-24') : changelog);
    if (after) { fs.cpSync(path.join(after.root, 'bot', 'data'), path.join(bot, 'data'), { recursive: true }); fs.copyFileSync(path.join(after.root, 'world.json'), world); }
    else fs.copyFileSync(path.join(code, 'data', 'knowledge.json'), path.join(bot, 'data', 'knowledge.json'));
    const job = path.join(root, 'job.json');
    fs.writeFileSync(job, JSON.stringify({ root, scene, from, to, on, latency, world, out, server: '10', owner: S.OWNER, contributors: S.CONTRIBUTORS, map: { channels: S.CHANNELS, roles: S.ROLES, members: S.MEMBERS } }));
    return new Promise((done, failed) => execFile(process.execPath, [path.join(__dirname, 'fixtures', 'whole-bot.js'), job], { timeout: 90e3 }, (e, stdout, stderr) => {
        if (e) return failed(new Error(`${scene}: ${e.message}\n${stderr}`));
        const o = JSON.parse(fs.readFileSync(out, 'utf8'));
        if (o.failure) return failed(new Error(`${scene}: ${o.failure}`));
        done({ ...o, root });
    }));
}

const channel = (name) => S.CHANNELS.find((c) => c.name === name).id;
const line = (a) => JSON.stringify(a);
/** What the second one asked Discord for and the first one did not, and the other way round. */
function differences(a, b) {
    const count = (list) => list.reduce((m, x) => m.set(line(x), (m.get(line(x)) || 0) + 1), new Map()), ca = count(a), cb = count(b);
    const only = (x, y) => [...x].filter(([k, n]) => (y.get(k) || 0) < n).map(([k]) => JSON.parse(k));
    return { onlyMain: only(ca, cb), onlySix: only(cb, ca) };
}
const isHelp = (a) => a.body?.embeds?.[0]?.title === '🤖 XYIAN Bot — Commands';
const isRebuild = (a) => /^(🏆 \*\*Achievements rebuild\*\*|✅ Rebuild done)/.test(a.body?.content || '');
const summary = (list) => list.map((a) => `${new Date(a.t).toISOString()} ${a.call} ${JSON.stringify(a.body || '').slice(0, 200)}`).join('\n');
/** Message ids count up, so one more message moves all the later ones. Here the first id gets the number 1, and so on. */
function numbered(list) {
    const seen = new Map();
    return JSON.parse(JSON.stringify(list).replace(/(?<!\d)1\d{18}(?!\d)/g, (id) => { if (!seen.has(id)) seen.set(id, `#${seen.size}`); return seen.get(id); }));
}
const posts = (run, name) => run.asked.filter((a) => a.call === `POST /channels/${channel(name)}/messages`);
const helpSize = ({ title, description, fields, footer }) => title.length + description.length + (footer?.text || '').length + fields.reduce((n, f) => n + f.name.length + f.value.length, 0);

let passed = 0;
const test = (name, fn) => {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; }
};

const START = '2026-12-20T12:00:00Z', RELEASE = '2026-12-24T09:05:00Z', END = '2027-01-06T12:00:00Z';

(async () => {
    // Four days on main from nothing, and the same four days with all six: a picture vote, pictures from members, new members, requests, a hero vote.
    const [before, beforeSix, ...slow] = await Promise.all([live(mainCode, 'prepare', START), live(HERE, 'prepare', START), live(mainCode, 'prepare', START, { latency: 270 }), live(HERE, 'prepare', START, { latency: 270 })]);
    const [liveMain, liveSix, waiting, released, slowMain, slowSix] = await Promise.all([
        live(mainCode, 'days', RELEASE, { to: END, after: before }), live(HERE, 'days', RELEASE, { to: END, after: before }), live(HERE, 'days', RELEASE, { to: END, after: before, notes: 'own' }), live(HERE, 'days', RELEASE, { to: END, after: before, notes: 'released' }),
        live(mainCode, 'days', RELEASE, { to: END, after: before, latency: 270 }), live(HERE, 'days', RELEASE, { to: END, after: before, latency: 270 }),
    ]);
    const [all, allSlow, spam, forgot] = await Promise.all([live(HERE, 'everything', RELEASE, { to: '2027-01-08T12:00:00Z', after: before, on: true }), live(HERE, 'everything', RELEASE, { to: '2027-01-08T12:00:00Z', after: before, on: true, latency: 270 }),
        live(HERE, 'spamOnArrival', RELEASE, { after: before, on: true, latency: 250 }), live(HERE, 'forgetOne', RELEASE, { after: before, on: true })]);
    const outage = await live(HERE, 'beforeTheOutage', RELEASE, { after: before, on: true, latency: 270 });
    const [late, october, twoNotes] = await Promise.all([live(HERE, 'idle', '2027-01-01T18:30:00Z', { to: '2027-01-01T18:45:00Z', after: outage, on: true, latency: 270 }), live(HERE, 'idle', '2027-10-01T16:50:00Z', { to: '2027-10-01T17:05:00Z', after: outage, on: true, latency: 270 }),
        live(HERE, 'notes', RELEASE, { after: before, notes: 'released' })]);
    const notesAgain = await live(HERE, 'idle', '2026-12-24T12:05:00Z', { to: '2026-12-24T12:06:00Z', after: twoNotes, notes: 'released' });
    const trapOn = await live(HERE, 'idle', RELEASE, { to: '2026-12-24T12:00:00Z', after: await live(mainCode, 'wroteBefore', '2026-12-24T08:00:00Z', { after: before }), on: true });
    const [again, back] = await Promise.all([live(HERE, 'forgetAgain', '2026-12-24T11:30:00Z', { after: forgot, on: true }), live(mainCode, 'idle', '2027-01-08T12:05:00Z', { to: '2027-01-10T12:00:00Z', after: all })]);

    console.log('Nobody types a new command');
    for (const [name, a, b] of [['from nothing, four days', before, beforeSix], ['the same with a slow Discord', ...slow]]) {
        test(`${name}: exactly what main does, but the answer to "!achievements rebuild" has a line for the quiz`, () => {
            const { onlyMain, onlySix } = differences(a.asked, b.asked);
            assert.ok(a.asked.length > 250 && onlyMain.every(isRebuild) && onlySix.every(isRebuild), `${summary(onlyMain)}\n---\n${summary(onlySix)}`);
            assert.strictEqual(onlySix.length, 2);
            assert.deepStrictEqual(onlySix.map((x) => x.body.content.replace('\n**🎯 Quiz** — 0 members', '')), onlyMain.map((x) => x.body.content));
        });
    }
    for (const [name, a, b] of [['two weeks on the files of the live bot', liveMain, liveSix], ['the same with a slow Discord', slowMain, slowSix]]) {
        test(`${name}: exactly what main does, but the answer to !help`, () => {
            const { onlyMain, onlySix } = differences(a.asked, b.asked);
            assert.ok(a.asked.length > 450 && onlyMain.every(isHelp) && onlySix.every(isHelp), `${summary(onlyMain)}\n---\n${summary(onlySix)}`);
            assert.strictEqual(onlySix.length, 1);
            assert.deepStrictEqual(b.asked.filter((x) => !isHelp(x)).map(line), a.asked.filter((x) => !isHelp(x)).map(line), 'and in the same order');
        });
    }
    test('those two weeks had something of everything in them', () => {
        const all = liveMain.asked.map((a) => `${a.call} ${JSON.stringify(a.body || '')}`).join('\n');
        for (const what of ['Daily Reset Reminder', 'Guild Recruitment', 'members? (is|are) waiting to be verified', 'Welcome to Arch 2 Addicts', 'Say hi to', 'Last call!', 'A tie:|is decided', 'Hero vote', 'Member of the Month', 'Weekly Knowledge Sync', 'Achievement unlocked', 'Forgotten\\.', 'thank-you point', 'AI access given', 'PUT /guilds/10/members/\\d+/roles', '/reactions/', 'DELETE /channels', 'PATCH /channels'])
            assert.match(all, new RegExp(what), what);
        assert.strictEqual(liveSix.prompts.length, 8);
        assert.deepStrictEqual(liveSix.prompts, liveMain.prompts, 'the AI is asked the same');
    });
    test('no file of a new feature is written while nobody uses it, and every other file is the same', () => {
        assert.deepStrictEqual(Object.keys(liveSix.data), Object.keys(liveMain.data));
        const changed = Object.keys(liveMain.data).filter((f) => liveMain.data[f] !== liveSix.data[f]);
        assert.deepStrictEqual(changed, ['achievements.json']);
        assert.strictEqual(liveSix.data['achievements.json'].replace(/\s*"quiz(Rounds|Perfect|Wins)": ?0,?/g, '').replace(/,(\s*})/g, '$1'), liveMain.data['achievements.json'].replace(/,(\s*})/g, '$1'), 'only counts for the quiz, all zero');
    });
    test('the log names the four switches that are off, the two more channels, and nothing else', () => {
        const only = liveSix.logs.filter((l) => !liveMain.logs.some((m) => m.line === l.line));
        assert.deepStrictEqual(only.map((l) => l.k), only.map(() => 'log'));
        assert.deepStrictEqual(only.map((l) => l.line.replace(/ (off|healthy).*/s, ' $1')).sort(), ['ℹ️  Event list is off', 'ℹ️  Lane reminder is off', 'ℹ️  Quiz is off', 'ℹ️  Trap channel is off', '✅ Post channels healthy'].sort());
    });
    test('while its notes have no number they are not posted: not one request more or less than with the notes of main', () => {
        assert.deepStrictEqual(waiting.asked.map(line), liveSix.asked.map(line));
    });
    test('with a number for the notes on top the release adds the post in #changelog and the number in #debug-logs, once, and only for those', () => {
        const mine = (a) => a.call === `POST /channels/${channel('changelog')}/messages` || (a.body?.content || '').startsWith('🚀 **Bot deployed!**') || isHelp(a);
        assert.deepStrictEqual(numbered(released.asked.filter((a) => !mine(a))).map(line), numbered(liveMain.asked.filter((a) => !mine(a))).map(line));
        assert.deepStrictEqual(posts(released, 'changelog').map((a) => a.body.embeds[0].title), ['📦 XYIAN Bot v3.56.0']);
        assert.doesNotMatch(line(posts(released, 'changelog')), /do-not-post-here/, 'the notes below it wait');
    });

    console.log('All six switched on');
    const text = (run) => run.asked.map((a) => JSON.stringify(a.body || '')).join('\n');
    test('each one does its work in the same two weeks, and nothing is refused, sent twice or too long', () => {
        for (const run of [all, allSlow, forgot, again, spam]) assert.deepStrictEqual(run.problems, []);
        for (const run of [all, allSlow]) {
            assert.deepStrictEqual(run.logs.filter((l) => l.k !== 'log' && !/CONTRIBUTORS/.test(l.line)).map((l) => l.line), [], 'no error and no warning');
            for (const name of ['gvg-expedition-strategy', 'official-projectxy-guild']) assert.strictEqual(posts(run, name).filter((a) => /lanes lock soon/.test(line(a))).length, 2, `lanes in #${name}`);
            assert.strictEqual(run.asked.filter((a) => /^POST .*scheduled-events$/.test(a.call)).length, 12, 'events');
            assert.strictEqual(posts(run, 'community-votes').filter((a) => /Quiz result/.test(line(a))).length, 2, 'quiz results');
            assert.strictEqual(posts(run, 'general').filter((a) => /Congratulations/.test(line(a))).length, 3, 'giveaways');
            assert.strictEqual(posts(run, 'leadership-roundtable').filter((a) => /Somebody wrote in the trap channel/.test(line(a))).length, 1, 'trap');
            assert.strictEqual(posts(run, 'leadership-roundtable').filter((a) => /game night poll is over/.test(line(a))).length, 2, 'game night');
            assert.strictEqual(posts(run, 'community-votes').filter((a) => /best hero for Pv[PE]\?/.test(line(a))).length, 2, 'hero vote');
        }
    });
    test('no two features share the start of a button id or of a nonce', () => {
        const starts = new Set([all, forgot, liveSix].flatMap((r) => [...text(r).matchAll(/"custom_id":"([a-z]+:)/g)].map((m) => m[1])));
        assert.deepStrictEqual([...starts].sort(), ['gv:', 'gw:', 'pv:', 'qz:', 'tc:']);       // and pc:, for which nobody sent a picture here
        const nonces = [all, forgot, liveSix].flatMap((r) => r.asked.map((a) => a.body?.nonce).filter((n) => /^[a-z]+-/.test(n || '')));
        assert.deepStrictEqual([...new Set(nonces.map((n) => n.split('-')[0]))].sort(), ['gn', 'gv', 'gw', 'hv', 'lane', 'nc', 'pv', 'qz'].sort());
        assert.ok(nonces.every((n) => n.length <= 25));
    });
    test('every press got one answer', () => {
        const answers = all.asked.map((a) => /^POST \/interactions\/(\d+)\//.exec(a.call)?.[1]).filter(Boolean);
        assert.ok(answers.length > 150);
        assert.strictEqual(new Set(answers).size, answers.length);
    });
    test('!help fits, for everybody and for the owner', () => {
        const helps = all.asked.filter(isHelp).map((a) => a.body.embeds[0]);
        assert.strictEqual(helps.length, 3);
        for (const h of helps) {
            console.log(`      description ${h.description.length} of 4096, ${h.fields.map((f) => `${f.name} ${f.value.length} of 1024`).join(', ')}, all ${helpSize(h)} of 6000`);
            assert.ok(h.description.length <= 4096 && h.fields.every((f) => f.value.length <= 1024) && helpSize(h) <= 6000);
        }
        assert.match(line(helps[0]), /executeorder66/);
        for (const h of helps.slice(1)) assert.doesNotMatch(line(h), /executeorder66/);
    });

    console.log('!forget for a member who is in all of them');
    test('while an official has not decided, the trap channel holds it up', () => assert.match(forgot.result.whileOpen, /no official has decided about that yet/));
    test('it finds all of it, deletes it, and finds nothing more', () => {
        for (const place of ['Badges and counts', 'Suggestions', 'Requests for a guild role', 'New members', 'Trap channel', 'Quiz', 'Giveaways']) {
            assert.ok(forgot.result.before.includes(`**${place}:**`), place);
            assert.ok(forgot.result.real.includes(`**${place}:**`), place);
            assert.ok(!forgot.result.after.includes(`**${place}:**`), place);
        }
        assert.match(forgot.result.real, /Forgotten\.\*\* Checked again in the files/);
        assert.match(forgot.result.after, /Nothing that can be deleted/);
        assert.deepStrictEqual(forgot.result.left, ['forgotten.json', 'picture-vote.json'], 'her pick in an open vote stays until it closes');
    });
    test('a restart and eight days later nothing of her is back, and the others got their prizes', () => {
        assert.match(again.result.after, /Nothing that can be deleted/);
        assert.match(again.result.later, /Nothing that can be deleted/);
        assert.deepStrictEqual(again.result.left, ['forgotten.json']);
        assert.ok(!text(again).replace(/🔎 \*\*Saved about .*/g, '').includes(S.ANA), 'no post names her');
        assert.strictEqual(posts(again, 'general').filter((a) => /Congratulations/.test(line(a))).length, 2);
    });

    console.log('Around it');
    test('back after an outage with everything of 1 January due at once: all of it comes, once', () => {
        assert.deepStrictEqual(late.problems, []);
        assert.deepStrictEqual(late.logs.filter((l) => l.k !== 'log' && !/CONTRIBUTORS/.test(l.line)).map((l) => l.line), []);
        assert.strictEqual(posts(late, 'community-votes').length, 3, 'two polls and the quiz');
        assert.strictEqual(posts(late, 'general').filter((a) => /Congratulations/.test(line(a))).length, 2);
        assert.strictEqual(posts(late, 'leadership-roundtable').length, 1);
        assert.match(text(late), /Lane reminder\*\*: not posted/);
    });
    test('when the 1st is a Friday in summer, the quiz comes after both polls of the hero vote', () => {
        assert.deepStrictEqual(posts(october, 'community-votes').map((a) => a.body.nonce.replace(/-[a-z0-9]+/, '')), ['hv-pvp', 'hv-pve', 'qz']);
    });
    test('known: after `!post-changelog` for older notes, the next start posts the newest ones a second time (main)', () => {
        assert.deepStrictEqual(posts(notesAgain, 'changelog').map((a) => a.body.embeds[0].title), ['📦 XYIAN Bot v3.56.0']);
    });
    test('back to main with everything that was used: it starts, and goes on with what it knows', () => {
        assert.deepStrictEqual(back.problems, []);
        assert.deepStrictEqual(back.logs.filter((l) => l.k !== 'log' && !/CONTRIBUTORS/.test(l.line)).map((l) => l.line), []);
        assert.match(text(back), /Hero vote results/);
    });
    test('who writes in the trap seconds after joining gets no more of the welcome, only the message about the mute', () => {
        assert.strictEqual(spam.result.hello.length, 0);
        assert.strictEqual(spam.result.dms.length, 1);
        assert.doesNotMatch(spam.result.dms[0], /Welcome/);
    });
    test('who wrote in the trap channel before the trap was there is not muted: the message goes, and nobody is told', () => {
        const trap = channel('do-not-post-here'), calls = trapOn.asked.map((a) => a.call);
        assert.strictEqual(calls.filter((c) => c.startsWith(`DELETE /channels/${trap}/messages`)).length, 1);
        assert.deepStrictEqual(calls.filter((c) => /^PATCH \/guilds\/10\/members/.test(c)), []);
        assert.strictEqual(posts(trapOn, 'leadership-roundtable').length, 0);
        assert.deepStrictEqual(trapOn.problems, []);
    });
    test('it costs little: requires, start and memory', () => {
        console.log(`      main: loaded ${liveMain.loaded.toFixed(0)} ms, ${(liveMain.rss / 1048576).toFixed(0)} MB, ${liveMain.timers.length} timers · all six: ${liveSix.loaded.toFixed(0)} ms, ${(liveSix.rss / 1048576).toFixed(0)} MB, ${liveSix.timers.length} timers`);
        assert.ok(liveSix.rss - liveMain.rss < 40 * 1048576);
    });
    console.log(`\n${passed} passed`);
})().catch((e) => { console.error(e.stack); process.exitCode = 1; });
