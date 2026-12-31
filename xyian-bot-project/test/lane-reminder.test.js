'use strict';

// The Thursday reminder that lanes lock. Run:
//   node xyian-bot-project/test/lane-reminder.test.js
//
// Discord and the disk are small fakes in here, so a restart can be tried between any two
// steps. The wiring in bot.js is tested in lane-reminder.bot.test.js.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const knowledge = require('../data/knowledge.json');
const { EVENTS } = require('../lib/event-calendar');
const { createLaneReminder, knownLocks, fridayOf, reminder, noRoundLine, missedLine } = require('../lib/lane-reminder');
const { ringer, TAG, COMMAND, ONLY } = require('./fixtures/pings');

const at = (iso) => Date.parse(iso);
const MIN = 60000, HOUR = 60 * MIN;
const XY = '1001', PXY = '1002', LOG = '1003';
const FIRST = at('2027-01-01T12:00Z'), LAST = at('2027-03-19T12:00Z');
const DUE = at('2026-12-31T18:00Z');                    // the first Thursday, 18 hours before FIRST

// ── a small Discord and a disk ──────────────────────────────────────────────

/**
 * `crash: { step, after }` stops the running bot at its step number `step` (a save, a send, a delete, a read), before or
 * after that step took effect. From then on that bot does nothing any more, as after a SIGKILL. boot() starts the next one.
 */
function world({ now = at('2026-12-23T20:00Z'), disk = null } = {}) {
    const w = { now, disk, steps: 0, crash: null, gone: new Set(), closed: new Set(), tries: [], refuse: null, loseAnswer: 0, diskFull: false, chat: { [XY]: [], [PXY]: [], [LOG]: [] }, history: [], sent: [] };
    let seq = 0;
    w.put = (channelId, message) => { const m = { id: String((BigInt(w.now - 1420070400000) << 22n) + BigInt(seq++)), at: w.now, content: '', embeds: [], ...message }; w.chat[channelId].push(m); return m; };
    w.boot = (locks) => {
        const life = { dead: false };
        const doing = async (effect) => {
            if (life.dead) throw new Error('killed');
            const hit = w.crash && ++w.steps === w.crash.step;
            if (hit && !w.crash.after) { life.dead = true; w.crash = null; throw new Error('killed'); }
            const result = effect();
            if (hit) { life.dead = true; w.crash = null; throw new Error('killed'); }
            return result;
        };
        const mayUse = (id) => { if (w.closed.has(id)) throw Object.assign(new Error('Missing Access'), { status: 403, code: 50001 }); };
        const reach = (id) => { if (w.gone.has(id)) throw Object.assign(new Error('Unknown Channel'), { status: 404, code: 10003 }); };
        const client = {
            user: { id: 'elder' },
            channels: { fetch: async (id) => { reach(id); return {
                send: (p) => doing(() => {
                    w.tries.push({ to: id, at: w.now }); mayUse(id);
                    if (w.refuse && w.refuse(id)) throw new Error('Discord says no');
                    const m = w.put(id, { author: { id: 'elder' }, content: p.content || '', embeds: p.embeds || [] });
                    w.sent.push({ to: id, ...p }); w.history.push({ to: id, at: w.now });
                    if (w.loseAnswer > 0) { w.loseAnswer--; throw new Error('the answer got lost'); }
                    return m;
                }),
                messages: { delete: (mid) => doing(() => {
                    const i = w.chat[id].findIndex((m) => m.id === mid);
                    if (i < 0) throw Object.assign(new Error('Unknown Message'), { code: 10008, status: 404 });
                    if (w.keep) throw new Error('Discord is busy');
                    w.chat[id].splice(i, 1);
                }) },
            }; } },
            rest: { get: (url, { query }) => doing(() => {
                const id = url.split('/')[2]; reach(id); mayUse(id);
                return w.chat[id].filter((m) => BigInt(m.id) > BigInt(query.get('after'))).slice(0, Number(query.get('limit'))).reverse();
            }) },
        };
        // The real save is synchronous, so a crash can only be before or after it.
        const save = (state) => {
            if (life.dead) return false;
            const hit = w.crash && ++w.steps === w.crash.step;
            if (hit && !w.crash.after) { life.dead = true; w.crash = null; return false; }
            if (w.diskFull) return false;
            w.disk = JSON.stringify(state);
            if (hit) { life.dead = true; w.crash = null; return false; }
            return true;
        };
        w.bot = createLaneReminder({ client, channelIds: w.channels || [XY, PXY], logId: LOG, state: w.disk ? JSON.parse(w.disk) : {}, save, pings: w.pings, now: () => w.now, ...(locks ? { locks } : {}) });
        return w.bot;
    };
    /** Tick every `every` until `until`. `restart` gives a fresh bot before each tick. */
    w.run = async (until, { every = MIN, restart = false } = {}) => { for (; w.now <= until; w.now += every) { if (restart) w.boot(); await w.bot.tick(); } };
    w.ours = (id) => w.chat[id].filter((m) => m.author.id === 'elder');
    w.lines = () => w.ours(LOG).map((m) => m.content);
    return w;
}
/** A bot that is on since before the season. */
async function running(options) { const w = world(options); w.boot(); await w.bot.command('on'); return w; }
const about = (m) => Number(/<t:(\d+):F>/.exec(m.embeds[0].description)[1]) * 1000;

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ── when ────────────────────────────────────────────────────────────────────

test('the calendar gives 12 locks, every Friday 12:00 UTC from 1 January to 19 March 2027', () => {
    const locks = knownLocks();
    assert.strictEqual(locks.length, 12);
    assert.deepStrictEqual([locks[0], locks.at(-1)], [FIRST, LAST]);
    locks.forEach((lock, i) => assert.strictEqual(lock, FIRST + i * 7 * 24 * HOUR));
});
test('the knowledge base says the same: the hour of the lock, and one round a week for 12 weeks', () => {
    const { weekly_schedule: week, season_structure: season } = knowledge.guild.guild_expedition;
    assert.match(week.note, /all times UTC\+0/);
    assert.match(week.battle_phase, /Deployments and character progress lock at Fri 12:00 UTC/);
    assert.match(season, /12 weeks \(84 days\) across 12 rounds of 1 week each/);
});
test('a sign-up with a mistyped date gives no lock, and other events never do', () => {
    const signUp = EVENTS.find((e) => e.name === 'Guild Expedition sign-up');
    assert.deepStrictEqual(knownLocks([{ ...signUp, start: '2027-01-05' }, { ...signUp, start: '2027-02-31' }, { ...signUp, start: 'soon' }]), []);
    assert.deepStrictEqual(knownLocks(EVENTS.filter((e) => e !== signUp && e.name !== signUp.name)), []);
});
test('a week goes from Thursday 18:00 UTC to the next: 10 AM Pacific, 7 PM in Berlin', () => {
    assert.strictEqual(fridayOf(DUE - 1), FIRST - 7 * 24 * HOUR);
    for (const now of [DUE, FIRST - 1, FIRST, FIRST + 1, DUE + 7 * 24 * HOUR - 1]) assert.strictEqual(fridayOf(now), FIRST);
    const clock = (timeZone) => new Date(DUE).toLocaleString('en-US', { timeZone, weekday: 'long', hour: 'numeric' });
    assert.deepStrictEqual(['America/Los_Angeles', 'America/New_York', 'Europe/London', 'Europe/Berlin'].map(clock), ['Thursday 10 AM', 'Thursday 1 PM', 'Thursday 6 PM', 'Thursday 7 PM']);
});

// ── what it says ────────────────────────────────────────────────────────────

test('the post, word for word', () => {
    const { embeds: [post], content } = reminder(FIRST);
    assert.strictEqual(content, undefined);
    assert.strictEqual(post.title, '⚔️ Guild Expedition: lanes lock soon');
    assert.strictEqual(post.description, [
        '🔒 **<t:1798804800:F>** (<t:1798804800:R>)',
        '',
        'Please check two things before that:',
        '• **Your arena preset.** You fight with it, so make sure the right one is in.',
        '• **Your lane:** left, middle or right. Is it wrong? Tell your guild leader or a vice leader.',
        '',
        'After that, lanes and progress are locked for this round.',
    ].join('\n'));
    assert.strictEqual(new Date(1798804800000).toISOString(), '2027-01-01T12:00:00.000Z');
    assert.strictEqual(post.footer.text, 'The time above is in your own time zone.');
    assert.doesNotMatch(JSON.stringify(post), /tomorrow|@|clan/i);
    assert.doesNotMatch(JSON.stringify(post), /(mon|tues|wednes|thurs|fri|satur|sun)day/i, 'the same moment is Saturday in New Zealand: only the time stamp names a day');
});

// ── running it ──────────────────────────────────────────────────────────────

test('off until the owner turns it on: a whole month goes by without a post or a line', async () => {
    const w = world(); w.boot();
    await w.run(at('2027-01-23T00:00Z'), { every: HOUR });
    assert.deepStrictEqual([w.sent, w.disk], [[], null]);
});
test('a whole season: both channels every Thursday 18:00 UTC, one visible, nothing before or after it', async () => {
    const w = await running();
    for (; w.now < at('2027-04-10T00:00Z'); w.now += HOUR) {
        await w.bot.tick();
        for (const id of [XY, PXY]) assert.deepStrictEqual(w.ours(id).map(about), w.now < DUE ? [] : [Math.min(fridayOf(w.now), LAST)], new Date(w.now).toISOString());
    }
    for (const id of [XY, PXY]) {
        const posts = w.history.filter((p) => p.to === id).map((p) => p.at);
        assert.deepStrictEqual(posts, knownLocks().map((lock) => lock - 18 * HOUR), id);
        assert.strictEqual(about(w.ours(id)[0]), LAST);
    }
    assert.deepStrictEqual(w.history.filter((p) => p.to === LOG).map((p) => new Date(p.at).toISOString().slice(0, 13)),
        ['2026-12-24T18', '2027-03-25T18', '2027-04-01T18', '2027-04-08T18'], 'one line in each week without a round');
});
test('the same season with a restart before every single tick', async () => {
    const w = await running();
    await w.run(at('2027-04-10T00:00Z'), { every: HOUR, restart: true });
    assert.deepStrictEqual([XY, PXY, LOG].map((id) => w.history.filter((p) => p.to === id).length), [12, 12, 4]);
    assert.deepStrictEqual([XY, PXY].map((id) => w.ours(id).length), [1, 1]);
});
test('it pings nobody, and the nonce is short enough for Discord', async () => {
    const w = await running();
    await w.run(DUE + HOUR, { every: HOUR });
    assert.deepStrictEqual(w.sent.map((p) => p.to), [LOG, XY, PXY]);
    for (const p of w.sent) {
        assert.deepStrictEqual(p.allowedMentions, { parse: [] });
        assert.ok(p.enforceNonce && p.nonce.length <= 25);
    }
    assert.strictEqual(new Set(w.sent.map((p) => p.nonce)).size, 3);
});
test('a bot that was off at 18:00 posts late, until 4 hours before the lock', async () => {
    for (const back of ['2026-12-31T18:01Z', '2027-01-01T03:00Z', '2027-01-01T07:59Z']) {
        const w = await running();
        w.now = at(back); w.boot(); await w.bot.tick();
        assert.deepStrictEqual([w.ours(XY).length, w.ours(PXY).length, w.lines().length], [1, 1, 0], back);
    }
});
test('later than that it never posts: one line in #debug-logs says who got nothing', async () => {
    for (const back of ['2027-01-01T08:00Z', '2027-01-01T11:59Z', '2027-01-01T12:00Z', '2027-01-04T09:00Z', '2027-01-07T17:59Z']) {
        const w = await running();
        w.now = at(back); w.boot(); await w.bot.tick(); w.boot(); await w.bot.tick();
        assert.deepStrictEqual([w.ours(XY), w.ours(PXY)], [[], []], back);
        assert.deepStrictEqual(w.lines(), [missedLine(FIRST, [XY, PXY])], back);
    }
    assert.match(missedLine(FIRST, [XY, PXY]), /not posted in <#1001> and <#1002>\. Lanes lock <t:1798804800:F>, and until 4 hours before/);
});
test('turned on after that point: nothing is late, so nothing is said until the next Thursday', async () => {
    const w = world({ now: at('2027-01-01T09:00Z') }); w.boot();
    assert.match(await w.bot.command('on'), /goes out <t:1799344800:F>/);
    assert.strictEqual(new Date(1799344800000).toISOString(), '2027-01-07T18:00:00.000Z');
    await w.run(at('2027-01-07T17:59Z'), { every: HOUR });
    assert.deepStrictEqual(w.sent, []);
});
test('turned on during the Thursday: this week still gets it', async () => {
    const w = world({ now: at('2026-12-31T22:00Z') }); w.boot();
    assert.match(await w.bot.command('on'), /goes out in the next few minutes/);
    await w.bot.tick();
    assert.deepStrictEqual([w.ours(XY).length, w.ours(PXY).length], [1, 1]);
    assert.match(await w.bot.command('status'), /goes out <t:1799344800:F>/);
    await w.bot.command('off'); await w.bot.command('on'); await w.bot.tick();
    assert.deepStrictEqual([w.ours(XY).length, w.ours(PXY).length], [1, 1], 'off and on again posts no second one');
});
test("last week's post goes after the new one is up, also when members wrote in between; their messages stay", async () => {
    const w = await running({ now: DUE });
    await w.bot.tick();
    const old = w.ours(XY)[0];
    w.now += 2 * 24 * HOUR; w.put(XY, { author: { id: 'ana' }, content: 'left lane please' });
    w.now = DUE + 7 * 24 * HOUR;
    w.refuse = (id) => id === XY;
    await w.bot.tick();
    assert.deepStrictEqual(w.ours(XY), [old], 'the new one could not be sent, so the old one stays');
    assert.strictEqual(about(w.ours(PXY)[0]), FIRST + 7 * 24 * HOUR, 'and the other guild has its post');
    w.refuse = null; w.now += 5 * MIN; await w.bot.tick();
    assert.deepStrictEqual(w.chat[XY].map((m) => (m.author.id === 'ana' ? m.content : about(m))), ['left lane please', FIRST + 7 * 24 * HOUR]);
});
test('an old post that could not be deleted is tried again', async () => {
    const w = await running({ now: DUE });
    await w.bot.tick();
    w.now += 7 * 24 * HOUR; w.keep = true; await w.bot.tick();
    assert.strictEqual(w.ours(XY).length, 2);
    w.keep = false; w.boot(); await w.bot.tick();
    assert.deepStrictEqual([w.ours(XY).length, w.ours(PXY).length, w.history.length], [1, 1, 4]);
});
test('an answer that got lost: the post is found again, not sent twice, also the next week', async () => {
    const w = await running({ now: DUE });
    w.loseAnswer = 2; await w.bot.tick();                // both are up, the bot knows of neither
    w.now += 6 * MIN; await w.bot.tick();
    assert.deepStrictEqual([w.ours(XY).length, w.ours(PXY).length], [1, 1]);

    const late = await running({ now: FIRST - 4 * HOUR - MIN });
    late.loseAnswer = 2; await late.bot.tick();          // the last minute: no retry before it is too late
    late.now += 6 * MIN; await late.bot.tick();
    assert.deepStrictEqual(late.lines(), [], 'both are up, so nothing was missed');

    const off = await running({ now: FIRST - 4 * HOUR - MIN });
    off.loseAnswer = 2; await off.bot.tick();
    off.now = DUE + 7 * 24 * HOUR; off.boot(); await off.bot.tick();
    assert.deepStrictEqual([off.ours(XY), off.ours(PXY)].map((posts) => posts.map(about)), [[FIRST + 7 * 24 * HOUR], [FIRST + 7 * 24 * HOUR]], 'the lost one is replaced as well');
});
test('a post that somebody deletes by hand does not come back, also not after a restart', async () => {
    const w = await running({ now: DUE });
    await w.bot.tick();
    w.chat[XY].length = 0; w.chat[PXY].length = 0;
    w.now += HOUR; await w.bot.tick(); w.boot(); await w.bot.tick();
    assert.deepStrictEqual([w.history.length, w.lines()], [2, []]);
    w.now = DUE + 7 * 24 * HOUR; await w.bot.tick();
    assert.deepStrictEqual([w.ours(XY).length, w.ours(PXY).length], [1, 1], 'the next week goes on as usual');
});
test('killed at any step, before or after it took effect: one post per guild, last week\'s gone, one line at most', async () => {
    const scenes = {
        'the first post': { from: DUE, before: async () => {} },
        'the second post, which replaces the first': { from: DUE + 7 * 24 * HOUR, before: async (w) => { w.now = DUE; await w.bot.tick(); } },
        'a week without a round': { from: at('2026-12-24T18:00Z'), before: async () => {}, line: noRoundLine(at('2026-12-25T12:00Z'), knownLocks()) },
        'a week that was missed': { from: FIRST, before: async () => {}, line: missedLine(FIRST, [XY, PXY]) },
    };
    let tried = 0;
    for (const [name, { from, before, line }] of Object.entries(scenes)) {
        for (let step = 1; ; step++) {
            let reached = false;
            for (const after of [false, true]) {
                const w = await running();
                await before(w);
                w.now = from; w.steps = 0; w.crash = { step, after };
                w.boot(); await w.bot.tick();
                reached = !w.crash;
                w.crash = null;
                for (let i = 0; i < 3; i++) { w.now += MIN; w.boot(); await w.bot.tick(); }
                const where = `${name}, killed ${after ? 'after' : 'before'} step ${step}`;
                if (line) assert.deepStrictEqual([w.ours(XY), w.ours(PXY), w.lines()], [[], [], [line]], where);
                else assert.deepStrictEqual([w.ours(XY).map(about), w.ours(PXY).map(about), w.lines()], [[from + 18 * HOUR], [from + 18 * HOUR], []], where);
                tried++;
            }
            if (!reached) break;                         // there is no step with this number any more
        }
    }
    assert.ok(tried >= 40, `${tried} restarts tried`);
});
test('one guild\'s channel is gone: the other one still gets its post, and the line names the one that did not', async () => {
    const w = await running({ now: DUE });
    w.gone.add(XY);
    await w.run(FIRST, { every: 30 * MIN });
    assert.strictEqual(w.ours(PXY).length, 1);
    assert.deepStrictEqual(w.lines(), [missedLine(FIRST, [XY])]);
});
test('a channel that refuses both sending and reading: the other guild has its post, and there is one line about this one', async () => {
    const w = await running({ now: DUE });
    w.closed.add(XY);
    await w.run(FIRST + 24 * HOUR);
    assert.deepStrictEqual([w.ours(XY).length, w.ours(PXY).length, w.lines()], [0, 1, [missedLine(FIRST, [XY])]]);
});
test('after a failed try it waits 5 minutes, then twice as long each time, up to an hour', async () => {
    const w = await running({ now: DUE });
    w.refuse = (id) => id === XY;
    await w.run(DUE + 4 * HOUR);
    assert.deepStrictEqual(w.tries.filter((t) => t.to === XY).map((t) => (t.at - DUE) / MIN), [0, 5, 15, 35, 75, 135, 195]);
    w.refuse = null; await w.run(DUE + 5 * HOUR);
    assert.strictEqual(w.ours(XY).length, 1);
    w.now = DUE + 7 * 24 * HOUR; w.refuse = (id) => id === XY; w.tries = []; await w.run(w.now + 10 * MIN);
    assert.deepStrictEqual(w.tries.filter((t) => t.to === XY).length, 2, 'once it worked, the wait starts at 5 minutes again');
});
test('many ticks and a command at the same moment take turns: one post per guild', async () => {
    const w = await running({ now: DUE });
    await Promise.all([w.bot.tick(), w.bot.tick(), w.bot.command('on'), w.bot.tick(), w.bot.command(''), w.bot.tick()]);
    assert.deepStrictEqual([w.history.length, w.ours(XY).length, w.ours(PXY).length], [2, 1, 1]);
});
test('nothing is posted while the disk takes no write, and it goes out once it does', async () => {
    const w = await running({ now: DUE });
    w.diskFull = true; await w.bot.tick();
    assert.deepStrictEqual(w.sent, []);
    w.diskFull = false; w.now += 5 * MIN; await w.bot.tick();
    assert.deepStrictEqual([w.ours(XY).length, w.ours(PXY).length], [1, 1]);
});
test('a season that is added on the Thursday itself still gets its post', async () => {
    const next = at('2027-03-26T12:00Z');
    const w = await running({ now: next - 18 * HOUR });
    await w.bot.tick();
    assert.deepStrictEqual(w.lines(), [noRoundLine(next, knownLocks())]);
    assert.match(w.lines()[0], /add it to `lib\/event-calendar\.js`/);
    w.now += 3 * HOUR; w.boot([...knownLocks(), next]); await w.bot.tick();
    assert.deepStrictEqual([about(w.ours(XY)[0]), w.lines().length], [next, 1]);
});

// ── the commands ────────────────────────────────────────────────────────────

test('on and off are for the owner, the rest for officials', () => {
    const { bot } = (() => { const w = world(); w.boot(); return w; })();
    assert.deepStrictEqual(['on', ' OFF ', 'preview', '', 'constructor'].map(bot.needs), ['owner', 'owner', 'admin', 'admin', 'admin']);
});
test('what the commands answer', async () => {
    const w = world(); w.boot();
    assert.strictEqual(await w.bot.command(''), '⏸️ The lane reminder is **off**. The owner turns it on with `!lanes on`.');
    const preview = await w.bot.command('preview');
    assert.strictEqual(preview.content, '👀 **Preview, nothing is posted.** ⏸️ The lane reminder is **off**. The owner turns it on with `!lanes on`.');
    assert.deepStrictEqual(preview.embeds, reminder(FIRST).embeds);
    assert.strictEqual(await w.bot.command('on'), '✅ The lane reminder is **on**. The next one goes out <t:1798740000:F> in <#1001> and <#1002>. Those lanes lock <t:1798804800:F>.\n`!lanes preview` shows it, `!lanes off` ends it.');
    assert.strictEqual(1798740000000, DUE);
    assert.strictEqual(await w.bot.command('off'), '⏸️ The lane reminder is **off**. No new ones go out. The last one stays up.');
    w.now = at('2027-03-20T00:00Z'); await w.bot.command('on');
    assert.match(await w.bot.command(''), /nothing to post: the calendar has no guild war round after <t:1805457600:D>/);
    assert.deepStrictEqual(Object.keys(await w.bot.command('preview')), ['content'], 'no made-up date');
    assert.deepStrictEqual(w.sent, []);
});
test('while one channel fails, the answer names only that one, says why, and when the next try is', async () => {
    const w = await running({ now: DUE });
    const locks = 'Those lanes lock <t:1798804800:F>.';
    w.refuse = (id) => id === XY;
    await w.bot.tick();
    const failed = "✅ The lane reminder is **on**. ⚠️ This week's post is not up yet in <#1001>. The last try failed (<#1001>: Discord says no).";
    assert.strictEqual(await w.bot.command(''), `${failed} The next try is <t:${(DUE + 5 * MIN) / 1000}:R>. ${locks}`);
    assert.match((await w.bot.command('preview')).content, /nothing is posted\.\*\* ⚠️ This week's post is not up yet in <#1001>\. /);
    assert.ok((await w.bot.command('on')).startsWith(`${failed} The next try is in the next few minutes. ${locks}\n`), '`!lanes on` ends the wait');

    w.boot();                                             // a restart does not know of the failed try, only of the post that is up
    assert.strictEqual(await w.bot.command(''), `✅ The lane reminder is **on**. The next one goes out in the next few minutes in <#1001>. ${locks}`);

    await w.run(FIRST - 4 * HOUR - 2 * MIN);              // now it is one minute before the end, and the next try would come after it
    assert.strictEqual(await w.bot.command(''), `${failed} It is too late for another try. Tell the guild yourself if it still helps. ${locks}`);
    await w.run(FIRST);
    assert.strictEqual(await w.bot.command(''), `✅ The lane reminder is **on**. The next one goes out <t:1799344800:F> in <#1001> and <#1002>. Those lanes lock <t:1799409600:F>.`);
    assert.deepStrictEqual(w.lines(), [missedLine(FIRST, [XY])]);

    w.now = DUE + 7 * 24 * HOUR; await w.bot.tick();       // it fails once more, and works at the next try
    w.refuse = null; w.now += 5 * MIN; await w.bot.tick();
    w.now = DUE + 14 * 24 * HOUR;
    assert.match(await w.bot.command(''), /goes out in the next few minutes in <#1001> and <#1002>/, 'and the week after that, nothing is said of it any more');
});
test('a preview typed in a guild channel is not taken for the post', async () => {
    const w = await running({ now: DUE });
    const { content, embeds } = await w.bot.command('preview');
    w.put(XY, { author: { id: 'elder' }, content, embeds });
    w.crash = { step: 1, after: true }; w.steps = 0;       // the time is saved, nothing is sent
    await w.bot.tick();
    w.now += MIN; w.boot(); await w.bot.tick();
    assert.deepStrictEqual(w.ours(XY).map((m) => Boolean(m.content)), [true, false]);
});
test('a switch that cannot be saved is not switched', async () => {
    const w = world({ now: DUE }); w.boot();
    w.diskFull = true;
    const log = console.error; console.error = () => {};
    try { assert.match(await w.bot.command('on'), /^❌ That did not work: could not save/); } finally { console.error = log; }
    assert.strictEqual(w.bot.isOn(), false);
    w.diskFull = false; await w.bot.tick();
    assert.deepStrictEqual(w.sent, []);
});
test('what it saves is ignored by git', () => {
    assert.match(fs.readFileSync(path.join(__dirname, '..', '..', '.gitignore'), 'utf8'), /^xyian-bot-project\/data\/lane-reminder\.json$/m);
});

// ── The ping ────────────────────────────────────────────────────────────────

/** On since before the season, and there is a role to ping. */
async function ringing(pings, options = { now: DUE }) { const w = world(options); w.pings = pings; w.boot(); await w.bot.command('on'); return w; }

test('the post pings the role and nobody else, and says how to get it', async () => {
    const w = await ringing(ringer());
    await w.bot.tick();
    assert.deepStrictEqual(w.pings.asked, ['war', 'war']);
    for (const p of w.sent) {
        assert.deepStrictEqual([p.content, p.allowedMentions], [`⚔️ Lanes lock soon! ${TAG}`, ONLY]);
        assert.ok(p.embeds[0].description.endsWith(`\n-# 🔔 Want a ping next time? ${COMMAND}`));
    }
    await w.run(w.now + HOUR); w.boot(); await w.run(w.now + HOUR);
    assert.deepStrictEqual([w.sent.length, w.pings.asked.length], [2, 2], 'once');
    w.keep = true;                                                              // the next week the old posts cannot be deleted, so it comes back to them every minute
    await w.run(FIRST + 7 * 24 * HOUR, { every: 6 * HOUR });
    assert.deepStrictEqual([w.ours(XY).length, w.sent.length, w.pings.asked.length], [2, 4, 4], 'and who has the role is only asked for a post that is still to come');
});
test('nobody has the role: no ping and no empty line, only how to get it. Without a role everything is as it was', async () => {
    const w = await ringing(ringer({ role: null }));
    await w.bot.tick();
    for (const p of w.sent) assert.deepStrictEqual([p.content, p.allowedMentions, p.embeds[0].description.includes(COMMAND)], [undefined, { parse: [] }, true]);
    const none = await ringing({ bell: async () => null }), before = await ringing(null);
    await none.bot.tick(); await before.bot.tick();
    assert.deepStrictEqual(none.sent, before.sent);
    assert.deepStrictEqual(none.sent.map(({ to, nonce, ...p }) => p), [XY, PXY].map(() => ({ ...reminder(FIRST), allowedMentions: { parse: [] }, enforceNonce: true })));
});
test('a post with a ping is found again after a lost answer, and one from before there were pings too', async () => {
    const w = await ringing(ringer());
    w.loseAnswer = 2; await w.bot.tick();
    w.now += 6 * MIN; await w.bot.tick();
    assert.deepStrictEqual([w.ours(XY).length, w.ours(PXY).length], [1, 1]);

    const old = await ringing(null);
    old.loseAnswer = 2; await old.bot.tick();
    old.pings = ringer(); old.now += 6 * MIN; old.boot(); await old.bot.tick();
    assert.deepStrictEqual([old.ours(XY).length, old.ours(PXY).length], [1, 1]);
});
test('a preview pings nobody, and is not taken for the post', async () => {
    const w = await ringing(ringer());
    const { content, embeds } = await w.bot.command('preview');
    assert.ok(!content.includes('<@&') && w.pings.asked.length === 0);
    w.put(XY, { author: { id: 'elder' }, content, embeds });
    w.crash = { step: 1, after: true }; w.steps = 0;
    await w.bot.tick();
    w.now += MIN; w.boot(); await w.bot.tick();
    assert.deepStrictEqual(w.ours(XY).map((m) => m.content.startsWith('⚔️')), [false, true]);
});
test('last week\'s post goes as before, with or without a ping, and what the log gets pings nobody', async () => {
    const w = await ringing(ringer());
    await w.run(FIRST + 7 * 24 * HOUR, { every: 6 * HOUR });
    assert.deepStrictEqual([w.ours(XY).map(about), w.ours(PXY).map(about)], [[FIRST + 7 * 24 * HOUR], [FIRST + 7 * 24 * HOUR]]);
    const quiet = await ringing(ringer(), { now: at('2026-12-24T18:00Z') });      // no round that week
    await quiet.bot.tick();
    assert.deepStrictEqual(quiet.sent.map((p) => [p.to, p.allowedMentions]), [[LOG, { parse: [] }]]);
});
test('a channel taken off the list: its post stays until those lanes are locked, then it goes, and no new one comes there', async () => {
    const w = await running();
    await w.run(DUE + 6 * HOUR, { every: 6 * HOUR });
    assert.deepStrictEqual([w.ours(XY).length, w.ours(PXY).length], [1, 1]);
    w.channels = [XY]; w.boot();
    await w.run(FIRST - MIN, { every: HOUR });
    assert.deepStrictEqual(w.ours(PXY).map(about), [FIRST], 'still true, so it stays');
    await w.run(FIRST + HOUR, { every: 10 * MIN, restart: true });
    assert.deepStrictEqual([w.ours(XY).map(about), w.ours(PXY)], [[FIRST], []]);
    assert.deepStrictEqual(Object.keys(JSON.parse(w.disk).posts).filter((id) => id !== LOG), [XY]);
    await w.run(FIRST + 8 * 24 * HOUR, { every: 6 * HOUR });
    assert.deepStrictEqual([w.ours(XY).map(about), w.ours(PXY)], [[FIRST + 7 * 24 * HOUR], []]);
    assert.deepStrictEqual(w.lines().filter((line) => line.startsWith('⚠️')), [], 'no line that a post is missing');
});
test('such a post that somebody deleted by hand, or that Discord will not delete yet', async () => {
    const gone = await running();
    await gone.run(DUE + 6 * HOUR, { every: 6 * HOUR });
    gone.chat[PXY].length = 0; gone.channels = [XY]; gone.boot(); gone.now = FIRST + MIN;
    await gone.bot.tick();
    assert.deepStrictEqual(Object.keys(JSON.parse(gone.disk).posts).filter((id) => id !== LOG), [XY]);
    const busy = await running();
    await busy.run(DUE + 6 * HOUR, { every: 6 * HOUR });
    busy.channels = [XY]; busy.boot(); busy.now = FIRST + MIN; busy.keep = true;
    await busy.bot.tick();
    assert.strictEqual(busy.ours(PXY).length, 1);
    busy.keep = false; busy.now += 2 * HOUR;
    await busy.bot.tick();
    assert.strictEqual(busy.ours(PXY).length, 0);
});

(async () => {
    let passed = 0;
    const log = console.error;
    for (const [name, fn] of tests) {
        console.error = () => {};                          // the bot logs what these tests break on purpose
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { log(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
    }
    console.log(`\n${passed}/${tests.length} passed`);
})();
