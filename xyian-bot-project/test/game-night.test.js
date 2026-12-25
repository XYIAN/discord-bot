'use strict';

// Tests for the game night poll. Run:
//   node xyian-bot-project/test/game-night.test.js
//
// `world()` is a small Discord plus a disk. restart() throws the running half away and
// starts a new one from what was really saved, like a Railway redeploy.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { MessagePayload } = require('discord.js');
const G = require('../lib/game-night');
const { createGameNight } = require('../lib/game-night-desk');
const { idAt } = require('../lib/hero-vote');
const { STORES, NO_MEMBER_DATA } = require('../lib/forget-member');
const { ringer, ONLY, POLL_LINE, POLL_HINT } = require('./fixtures/pings');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const MINUTE = 60e3, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const START = Date.parse('2027-02-02T20:00:00Z');                     // a Tuesday, noon Pacific
const CONSOLE = { error: console.error, log: console.log };
const failure = (message, more = {}) => Object.assign(new Error(message), more);
const NO = { status: 403, code: 50013 }, GONE = { status: 404, code: 10008 };
/** Whoever types the command. */
const TYPIST = { id: '4'.repeat(18), username: 'typist_name' };

function world({ at = START, pings = null } = {}) {
    const w = { pings, now: at, disk: 'null', posts: [], sends: 0, votes: [], final: true, dropResults: false, saves: true, nonces: false, onSend: null, onRead: null, errors: [], files: [], routes: [] };
    let seq = 0;
    const raw = (m) => ({
        id: m.id, author: { id: m.by || 'elder' }, content: m.content,
        ...(m.poll ? { poll: { question: m.poll.question, expiry: new Date(m.closesAt).toISOString(),
            ...(w.dropResults ? {} : { results: { is_finalized: w.final, answer_counts: w.votes.map((count, i) => ({ id: i + 1, count })).filter((a) => a.count) } }) } } : {}),
    });
    const channel = (id) => ({
        id,
        async send(p) {
            w.sends++;
            if (w.onSend) w.onSend('before', id, p);
            const same = w.nonces && p.enforceNonce && w.posts.find((x) => x.nonce === p.nonce);       // Discord gives back the message it has, whatever the channel
            if (same) return { id: same.id, poll: null };
            const m = { where: id, id: String(BigInt(idAt(w.now)) + BigInt(++seq)), closesAt: p.poll && w.now + p.poll.duration * HOUR, ...p };
            w.posts.push(m);
            if (w.onSend) w.onSend('after', id, p);
            return { id: m.id, poll: m.poll ? { expiresTimestamp: m.closesAt } : null };
        },
        messages: { delete: async (mid) => { if (w.onRead) w.onRead('delete', id); const i = w.posts.findIndex((m) => m.id === mid); if (i < 0) throw failure('Unknown Message', GONE); w.posts.splice(i, 1); } },
    });
    const client = {
        user: { id: 'elder' },
        channels: { fetch: async (id) => channel(id) },
        rest: { async get(route, opts) {
            const [, , where, , mid] = route.split('/');
            w.routes.push(route);
            if (w.onRead) w.onRead(mid ? 'one' : 'list', where);
            if (!mid) return w.posts.filter((m) => m.where === where && BigInt(m.id) > BigInt(opts.query.get('after'))).map(raw).slice(0, 100).reverse();
            const m = w.posts.find((x) => x.id === mid && x.where === where);
            if (!m) throw failure('Unknown Message', GONE);
            return raw(m);
        } },
    };
    w.restart = () => {
        w.desk = createGameNight({
            client, channelId: 'votes', pings: w.pings, now: () => w.now, state: JSON.parse(w.disk), officialIds: () => ['officials', 'log'],
            save: (s) => { if (w.saves) w.files.push(w.disk = JSON.stringify(s)); return w.saves; },
            tellOfficials: async (p) => { for (const id of ['officials', 'log']) { try { return await channel(id).send(p); } catch { /* the next one, as sendToOfficials does */ } } return null; },
        });
        return w;
    };
    w.say = (words = '', where = 'beta') => quietly(() => w.desk.command(words, { guildId: 'g', channel: { id: where }, author: TYPIST, member: { id: TYPIST.id, displayName: TYPIST.username, user: TYPIST } }));
    w.tick = () => quietly(() => w.desk.tick());
    w.run = async (until, every = MINUTE) => { while (w.now < until) { w.now = Math.min(until, w.now + every); await w.tick(); } return w; };
    const quietly = async (fn) => {
        console.error = console.log = (line) => { w.errors.push(line); };
        try { return await fn(); } finally { Object.assign(console, CONSOLE); }
    };
    w.polls = (where = 'votes') => w.posts.filter((m) => m.poll && m.where === where);
    w.lines = (where = 'officials') => w.posts.filter((m) => !m.poll && m.where === where).map((m) => m.content);
    w.saved = () => JSON.parse(w.disk);
    return w.restart();
}
/** Switched on, and the poll is open. */
async function open(options) {
    const w = world(options);
    await w.say('on');
    await w.say();
    return w;
}
/** The bot is killed at this moment of the next send: nothing after it is saved. */
function killAt(w, phase) {
    w.onSend = (p) => { if (p === phase) { w.saves = false; throw failure('SIGKILL'); } };
    w.onRead = () => { if (!w.saves) throw failure('SIGKILL'); };
}
/** Discord answers nothing at all, until `up()`. */
const down = (w) => { w.onSend = w.onRead = () => { throw failure('Service Unavailable', { status: 503 }); }; };
const up = (w) => { w.onSend = w.onRead = null; };
const revive = (w) => { Object.assign(w, { onSend: null, onRead: null, saves: true }); return w.restart(); };
const PT = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric' }).replace(/\s/g, ' ');
const days = (now) => G.evenings(Date.parse(now)).map(PT);

// ── Which evenings ──────────────────────────────────────────────────────────

test('the next Friday, Saturday and Sunday at 6 PM Pacific that are at least 4 days away, the earliest first', () => {
    assert.deepStrictEqual(days('2027-02-01T20:00:00Z'), ['Fri, 2/5, 6 PM', 'Sat, 2/6, 6 PM', 'Sun, 2/7, 6 PM'], 'typed on a Monday');
    assert.deepStrictEqual(days('2027-02-03T20:00:00Z'), ['Sun, 2/7, 6 PM', 'Fri, 2/12, 6 PM', 'Sat, 2/13, 6 PM'], 'typed on a Wednesday');
    assert.deepStrictEqual(days('2027-02-02T01:59:00Z'), ['Fri, 2/5, 6 PM', 'Sat, 2/6, 6 PM', 'Sun, 2/7, 6 PM'], 'exactly 4 days and a minute');
    assert.deepStrictEqual(days('2027-02-02T02:01:00Z'), ['Sat, 2/6, 6 PM', 'Sun, 2/7, 6 PM', 'Fri, 2/12, 6 PM'], 'a minute short of 4 days');
});
test('never on 24, 25, 31 December or 1 January: that weekday moves on by a week, or by two', () => {
    assert.deepStrictEqual(days('2026-12-23T20:00:00Z'), ['Sun, 12/27, 6 PM', 'Sat, 1/2, 6 PM', 'Fri, 1/8, 6 PM'], '25 December and 1 January are Fridays');
    assert.deepStrictEqual(days('2026-12-20T20:00:00Z'), ['Sat, 12/26, 6 PM', 'Sun, 12/27, 6 PM', 'Fri, 1/8, 6 PM']);
});
test('at every time of the day through two years: three different evenings, 6 PM, not too soon and never on those days', () => {
    for (let now = Date.parse('2026-12-01T00:30:00Z'); now < Date.parse('2028-12-31T00:00:00Z'); now += 11 * HOUR) {
        const list = G.evenings(now), shown = list.map(PT);
        assert.deepStrictEqual(shown.map((s) => s.slice(0, 3)).sort(), ['Fri', 'Sat', 'Sun']);
        assert.ok(shown.every((s) => s.endsWith(', 6 PM') && !/ (12\/24|12\/25|12\/31|1\/1),/.test(s)), shown.join(' | '));
        assert.ok(list[0] - now >= 4 * DAY && list[0] < list[1] && list[1] < list[2] && list[2] - now < 25 * DAY, new Date(now).toISOString());
    }
});
test('the answers name the day with the Pacific and the Eastern time, in winter and in summer', () => {
    assert.strictEqual(G.label(Date.parse('2027-01-09T02:00:00Z')), 'Friday, Jan 8, 6 PM Pacific / 9 PM Eastern');
    assert.strictEqual(G.label(Date.parse('2027-07-11T01:00:00Z')), 'Saturday, Jul 10, 6 PM Pacific / 9 PM Eastern');
});
test('the settings: the poll is over before its first evening, also when posting it took a day', () => {
    assert.ok(G.CONFIG.openHours * HOUR + DAY <= G.CONFIG.minDays * DAY);
    assert.ok(G.CONFIG.hour < 21, 'later than that, it is the next day in the East');
});

// ── What it says ────────────────────────────────────────────────────────────

const ROUND = { evenings: G.evenings(START), hours: G.CONFIG.openHours };
test('the post fits Discord as discord.js really sends it, and pings nobody', () => {
    for (const round of [ROUND, { ...ROUND, hours: 1, preview: true }]) {
        const { body } = new MessagePayload({ client: { options: {} } }, G.post(round)).resolveBody();
        assert.ok(body.content.length <= 2000 && !/@|https?:/.test(body.content));
        assert.deepStrictEqual(body.allowed_mentions, { parse: [] });
        assert.ok(body.poll.question.text.length <= 300);
        assert.strictEqual(body.poll.answers.length, 4);
        assert.ok(body.poll.answers.every((a) => a.poll_media.text.length <= 55 && a.poll_media.emoji.name));
        assert.strictEqual(body.poll.answers[3].poll_media.text, 'None of these');
        assert.strictEqual(body.poll.allow_multiselect, true);
        assert.strictEqual(body.poll.duration, round.hours);
    }
    assert.strictEqual(G.CONFIG.openHours, 72);
});
test('the message shows each evening as a time stamp, in the order and with the number of the answers', () => {
    const { content, poll } = G.post(ROUND);
    ROUND.evenings.forEach((at, i) => {
        assert.ok(content.includes(`${poll.answers[i].emoji} <t:${at / 1000}:F>`), content);
        assert.strictEqual(poll.answers[i].text, G.label(at));
    });
    for (const word of ['Putt Party', 'up to 8 players', 'Sketch Heads', 'nothing to download', "don't need a microphone", 'open for 3 days']) assert.ok(content.includes(word), word);
});
test('the line to the officials: a winner, a tie of two or three, nobody, only "None of these", and no numbers', () => {
    const [a, b, c] = ROUND.evenings.map((at) => `**${G.label(at)}** (<t:${at / 1000}:F> for you)`), say = (counts) => G.result(ROUND, counts, 'LINK');
    assert.strictEqual(say([2, 7, 1, 0]), `🎲 **The game night poll is over.** ${b} won with 7 votes. Who plans it? LINK`);
    assert.strictEqual(say([1, 0, 0, 3]), `🎲 **The game night poll is over.** ${a} won with 1 vote. “None of these” got 3 votes. Who plans it? LINK`);
    assert.strictEqual(say([4, 1, 4, 0]), `🎲 **The game night poll is over.** It is a tie with 4 votes each: ${a} and ${c}. Who picks one and plans it? LINK`);
    assert.ok(say([4, 4, 4, 1]).includes(`${a}, ${b} and ${c}. “None of these” got 1 vote.`));
    assert.strictEqual(say([0, 0, 0, 0]), '🎲 **The game night poll is over.** Nobody voted. LINK');
    assert.strictEqual(say([0, 0, 0, 2]), '🎲 **The game night poll is over.** No evening got a vote. “None of these” got 2 votes. LINK');
    assert.match(say(null), /could not read the votes, so please look at it\. LINK$/);
    assert.ok([say([4, 4, 4, 1]), say(null)].every((line) => !line.includes('\n') && line.length < 1000), 'one line');
});

// ── Off, on, and once ───────────────────────────────────────────────────────

test('off until it is switched on, also with a lost state file, and the switch survives a restart', async () => {
    const w = world();
    assert.match(await w.say(), /This is off/);
    await w.run(START + DAY, HOUR);
    assert.strictEqual(w.sends, 0);
    assert.match(await w.say('on'), /\*\*on\*\*, and nothing is posted yet/);
    assert.strictEqual(w.sends, 0);
    w.restart();
    assert.match(await w.say(), /^✅ The poll is up: https:\/\/discord\.com\/channels\/g\/votes\/\d+/);
    assert.strictEqual(w.polls().length, 1);
    await w.say('off');
    w.restart();
    assert.match(await w.say('what'), /it is \*\*off\*\*/);
});
test('typed twice, also after a restart and at the same moment: one poll, and the link to it', async () => {
    const w = world();
    await w.say('on');
    await Promise.all([w.say(), w.say(), w.tick()]);
    const link = `https://discord.com/channels/g/votes/${w.polls()[0].id}`;
    assert.ok((await w.say()).includes(link));
    w.now += DAY;
    w.restart();
    const again = await w.say('', 'elsewhere');
    assert.ok(again.includes(link) && again.includes(`<t:${(START + 3 * DAY) / 1000}:F>`), again);
    assert.strictEqual(w.polls().length, 1);
    assert.strictEqual(w.sends, 1);
});
test('a typo posts nothing and shows what there is', async () => {
    const w = await open();
    for (const words of ['prevew', 'cancel it', 'start', 'constructor', 'on now']) assert.match(await w.say(words), /Game night poll/, words);
    assert.strictEqual(w.sends, 1);
});
test('when the state cannot be saved nothing is sent, because it could not be remembered', async () => {
    const w = world();
    await w.say('on');
    w.saves = false;
    assert.match(await w.say(), /^❌ Nothing was posted: could not save/);
    assert.strictEqual(w.sends, 0);
    w.saves = true;
    await w.say();
    assert.strictEqual(w.polls().length, 1);
});

// ── Restarts and lost answers ───────────────────────────────────────────────

test('stopped before the poll went out: it goes out after the restart, once', async () => {
    const w = world();
    await w.say('on');
    killAt(w, 'before');
    await w.say();
    assert.strictEqual(w.polls().length, 0);
    revive(w);
    await w.run(w.now + 2 * HOUR);
    assert.strictEqual(w.polls().length, 1);
});
test('stopped after the poll went out and before that was saved: it is found again, not sent again', async () => {
    const w = world();
    await w.say('on');
    killAt(w, 'after');
    await w.say();
    assert.strictEqual(w.polls().length, 1);
    revive(w);
    w.now += 40 * MINUTE;                                             // long after Discord forgot the nonce
    await w.run(w.now + 2 * HOUR);
    assert.strictEqual(w.sends, 1);
    assert.strictEqual(w.saved().real.messageId, w.polls()[0].id);
    assert.strictEqual(w.saved().real.closesAt, START + 3 * DAY);
});
test('Discord posts it but its answer is lost: found at once, or by the timer when Discord does not answer that either', async () => {
    const w = world();
    await w.say('on');
    w.onSend = (phase) => { if (phase === 'after') throw failure('socket hang up'); };
    assert.match(await w.say(), /^✅ The poll is up/);
    assert.strictEqual(w.sends, 1);

    const v = world();
    await v.say('on');
    v.onSend = w.onSend;
    v.onRead = () => { throw failure('503', { status: 503 }); };
    assert.match(await v.say(), /^⏳ That did not go through yet: 503/);
    v.onSend = v.onRead = null;
    await v.run(v.now + 10 * MINUTE);
    assert.strictEqual(v.sends, 1);
    assert.match(await v.say(), /There is a poll already/);
});
test('a refusal by Discord is said at once and not tried again', async () => {
    const w = world();
    await w.say('on');
    w.onSend = () => { throw failure('Missing Permissions', NO); };
    assert.strictEqual(await w.say(), '❌ Nothing was posted: Missing Permissions');
    await w.run(w.now + DAY, HOUR);
    assert.strictEqual(w.sends, 1);
    w.onSend = null;
    assert.match(await w.say(), /^✅/);
});
test('Discord is down: tried again, slower each time, one line in the log, and given up after a day', async () => {
    const w = world();
    await w.say('on');
    w.onSend = () => { throw failure('503', { status: 503 }); };
    await w.say();
    await w.run(START + 6 * HOUR);
    assert.ok(w.sends > 5 && w.sends < 14, `${w.sends} tries in 6 hours`);
    assert.strictEqual(w.errors.length, 1);
    await w.run(START + 30 * HOUR);
    assert.strictEqual(w.saved().real, null);
    assert.strictEqual(w.errors.length, 2);
    w.onSend = null;
    await w.run(START + 40 * HOUR);
    assert.strictEqual(w.polls().length, 0, 'the evenings would be too close by now');
});

// ── The result ──────────────────────────────────────────────────────────────

test('when it ends the officials get one line, once, and then a new poll can be posted', async () => {
    const w = await open();
    w.votes = [1, 5, 2, 1];
    const link = `https://discord.com/channels/g/votes/${w.polls()[0].id}`;
    await w.run(START + 3 * DAY - MINUTE, HOUR);
    assert.deepStrictEqual(w.lines(), []);
    await w.run(START + 5 * DAY, HOUR);
    assert.deepStrictEqual(w.lines(), [G.result({ evenings: G.evenings(START) }, [1, 5, 2, 1], link)]);
    assert.deepStrictEqual(w.lines('log'), []);
    assert.deepStrictEqual(w.posts.find((m) => m.where === 'officials').allowedMentions, { parse: [] });
    assert.match(await w.say(), /^✅ The poll is up/);
    assert.strictEqual(w.polls().length, 2);
});
test('a restart every hour changes nothing: one poll and one line', async () => {
    const w = await open();
    for (let i = 0; i < 100; i++) { w.restart(); await w.run(w.now + HOUR, HOUR); }
    assert.strictEqual(w.sends, 2);
});
for (const phase of ['before', 'after']) test(`stopped right ${phase} the line to the officials went out: it is there once`, async () => {
    const w = await open();
    await w.run(START + 3 * DAY - MINUTE, HOUR);
    killAt(w, phase);
    w.now += MINUTE;
    await w.tick();
    assert.strictEqual(w.lines().length, phase === 'after' ? 1 : 0);
    revive(w);
    w.now += 40 * MINUTE;
    await w.run(w.now + 3 * HOUR);
    assert.strictEqual(w.lines().length, 1);
    assert.strictEqual(w.saved().real, null);
});
test('the officials cannot be reached: tried until it works, and found in the log channel too', async () => {
    const w = await open();
    w.onSend = () => { throw failure('Missing Access', { status: 403, code: 50001 }); };
    await w.run(START + 4 * DAY, HOUR);
    assert.strictEqual(w.errors.length, 1);
    w.onSend = (phase, where) => { if (where === 'officials') throw failure('Missing Access', NO); if (phase === 'after') w.saves = false; };
    await w.run(w.now + HOUR);
    assert.strictEqual(w.lines('log').length, 1);
    revive(w);
    await w.run(w.now + 3 * HOUR);
    assert.strictEqual(w.lines('log').length, 1);
    assert.strictEqual(w.saved().real, null);
});
test('it waits for the exact count, and takes the count there is after an hour', async () => {
    const w = await open();
    w.votes = [3]; w.final = false;
    await w.run(START + 3 * DAY + 59 * MINUTE, 59 * MINUTE);
    assert.strictEqual(w.lines().length, 0);
    assert.match(await w.say(), /The last poll is over, and its result is on the way.*\n.*can take an hour, sometimes longer.*`!executeorder66 cancel real`/);
    await w.run(w.now + 2 * MINUTE);
    assert.match(w.lines()[0], /won with 3 votes/);
});
test('the answer about the line to the officials gets lost: the log channel does not get a second one, because of the nonce', async () => {
    const w = await open();
    w.nonces = true;
    w.onSend = (phase, where) => { if (phase === 'after' && where === 'officials') throw failure('socket hang up'); };
    await w.run(START + 4 * DAY, HOUR);
    assert.deepStrictEqual([w.lines().length, w.lines('log').length], [1, 0]);
    assert.strictEqual(w.saved().real, null);
});
test('votes that Discord leaves out are unknown, not zero: a day later the line says so', async () => {
    const w = await open();
    w.dropResults = true;
    await w.run(START + 3 * DAY + 20 * HOUR, HOUR);
    assert.strictEqual(w.lines().length, 0);
    await w.run(START + 4 * DAY + 3 * HOUR, HOUR);
    assert.match(w.lines()[0], /could not read the votes/);
});
test('the bot was away for a week when it ended: the line still comes, with the numbers', async () => {
    const w = await open();
    w.votes = [0, 2, 2];
    w.now = START + 10 * DAY;
    w.restart();
    await w.tick();
    assert.match(w.lines()[0], /It is a tie with 2 votes each/);
});
test('the poll was deleted by hand: no line to the officials, one in the log', async () => {
    const w = await open();
    w.posts.length = 0;
    await w.run(START + 4 * DAY, HOUR);
    assert.strictEqual(w.lines().length, 0);
    assert.match(w.errors[0], /⚠️ .*deleted before its end/);
    assert.strictEqual(w.saved().real, null);
});
test('the poll was deleted by hand and the command is typed again: a new poll, not a link that leads nowhere', async () => {
    const w = await open(), [old] = w.polls();
    w.posts.length = 0;
    w.now += HOUR;
    const answer = await w.say();
    assert.match(answer, /^✅ The poll is up/);
    assert.ok(!answer.includes(old.id) && answer.includes(w.polls()[0].id));
    w.posts.length = 0;
    assert.match(await w.say('on'), /nothing is posted yet/);

    const v = await open();
    down(v);
    assert.match(await v.say(), /There is a poll already/, 'when Discord does not answer, that is no proof that it was deleted');
    up(v);
    assert.strictEqual(v.polls().length, 1);
});

// ── Cancel, off and the preview ─────────────────────────────────────────────

test('cancel needs the word real, then poll and result are gone for good', async () => {
    const w = await open();
    assert.match(await w.say('cancel'), /Nothing was removed.*cancel real/);
    assert.strictEqual(w.polls().length, 1);
    assert.match(await w.say('cancel  REAL'), /is removed, without a result/);
    assert.strictEqual(w.polls().length, 0);
    await w.run(START + 5 * DAY, HOUR);
    assert.strictEqual(w.lines().length, 0);
    assert.match(await w.say('cancel real'), /no open poll/);
    assert.match(await w.say('cancel'), /no open poll/);
    await w.say();
    assert.strictEqual(w.polls().length, 1);
});
test('cancel also finds a poll whose answer got lost, and one that somebody deleted already', async () => {
    const w = world();
    await w.say('on');
    killAt(w, 'after');
    await w.say();
    revive(w);
    await w.say('cancel real');
    assert.strictEqual(w.polls().length, 0);
    await w.say();
    w.posts.length = 0;
    assert.match(await w.say('cancel real'), /removed/);
    assert.strictEqual(w.saved().real, null);
});
test('off: an open poll stays and its result comes, one that is not out yet does not go out', async () => {
    const w = await open();
    assert.match(await w.say('off'), /The poll you posted stays/);
    await w.run(START + 4 * DAY, HOUR);
    assert.strictEqual(w.lines().length, 1);

    for (const reading of [null, () => { throw failure('503', { status: 503 }); }]) {
        const v = world();
        await v.say('on');
        v.onSend = () => { throw failure('503', { status: 503 }); };
        await v.say();
        v.onRead = reading;
        await v.say('off');
        v.onSend = v.onRead = null;
        await v.run(v.now + 5 * HOUR);
        assert.strictEqual(v.posts.length, 0);
        assert.strictEqual(v.saved().real, null);
    }
});
test('off, and at once on again, while Discord is down: the poll that was called off never goes out', async () => {
    for (const stop of ['off', 'cancel real']) for (const lost of [false, true]) {
        const w = world(), word = `${stop}, ${lost ? 'and the poll was there after all' : 'not sent yet'}`;
        await w.say('on');
        down(w);
        if (lost) w.onSend = (phase) => { if (phase === 'after') throw failure('socket hang up'); };
        assert.match(await w.say(), /^⏳ That did not go through yet/, word);
        assert.strictEqual(w.polls().length, lost ? 1 : 0, word);
        down(w);
        assert.match(await w.say(stop), /is called off.*\n.*could not remove it yet: Service Unavailable/, word);
        if (stop === 'off') assert.strictEqual(w.saved().on, false);
        w.restart();
        const on = await w.say('on');
        assert.ok(/is \*\*on\*\*/.test(on) && /is called off/.test(on) && !/nothing is posted/.test(on), on);
        assert.match(await w.say(), /is called off/, word);
        const { sends } = w;
        up(w);
        await w.run(w.now + 2 * HOUR);
        assert.deepStrictEqual([w.posts.length, w.sends - sends, w.saved().real], [0, 0, null], word);
        assert.match(await w.say(), /^✅ The poll is up/, word);
        assert.strictEqual(w.polls().length, 1, word);
    }
});
test('stopped between two steps of calling it off: after the restart it does not go out, and a later "on" does not bring it back', async () => {
    const w = world();
    await w.say('on');
    down(w);
    await w.say();
    w.onRead = () => { w.saves = false; throw failure('SIGKILL'); };                    // the next thing after the save of `off`
    await w.say('off');
    revive(w);
    await w.say('on');
    await w.run(w.now + 2 * HOUR);
    assert.strictEqual(w.posts.length, 0);
});
test('called off with a new one typed right after: the old one is removed first, so there is only the new one', async () => {
    const w = await open(), [old] = w.polls();
    down(w);
    assert.match(await w.say('cancel real'), /is called off/);
    up(w);
    w.now += MINUTE;
    assert.match(await w.say(), /^✅ The poll is up/);
    assert.strictEqual(w.polls().length, 1);
    assert.notStrictEqual(w.polls()[0].id, old.id);
});
test('an open poll that is called off while Discord is down gets no result, and after a day it is given up', async () => {
    const w = await open();
    down(w);
    await w.say('cancel real');
    await w.run(w.now + DAY - HOUR);
    assert.ok(w.saved().real);
    await w.run(w.now + 3 * HOUR);
    assert.strictEqual(w.saved().real, null);
    assert.match(w.errors.at(-1), /It is given up/);
    up(w);
    await w.run(START + 5 * DAY, HOUR);
    assert.strictEqual(w.lines().length, 0);
});
test('"on" says what is there: nothing, an open poll, one that is still on its way, or a result that is still to come', async () => {
    const w = world();
    assert.match(await w.say('on'), /nothing is posted yet/);
    down(w);
    await w.say();
    assert.match(await w.say('on'), /is \*\*on\*\*\.\n⏳ The poll is not out yet/);
    up(w);
    await w.say();
    const link = `https://discord.com/channels/g/votes/${w.polls()[0].id}`;
    for (const words of ['on', 'off', 'on']) {
        const answer = await w.say(words);
        assert.ok(!/nothing is posted/.test(answer), answer);
        if (words === 'on') assert.ok(answer.includes(link) && /There is a poll already/.test(answer), answer);
    }
    w.final = false;
    w.now = START + 3 * DAY + 10 * MINUTE;
    assert.match(await w.say('on'), /The last poll is over/);
    assert.strictEqual(w.polls().length, 1);
});
test('the link is there also when it is switched off, and "cancel" names the preview when only that is open', async () => {
    const w = await open();
    await w.say('off');
    assert.ok((await w.say()).includes(w.polls()[0].id));
    await w.say('cancel real');
    assert.match(await w.say(), /This is off/);
    await w.say('preview');
    for (const words of ['cancel', 'cancel real']) assert.match(await w.say(words), /no open poll.*`!executeorder66 cancel preview`/, words);
    assert.strictEqual(w.polls('beta').length, 1);
    await w.say('cancel preview');
    assert.ok(!(await w.say('cancel')).includes('preview'));
});
test('the preview works while it is off: one hour, marked, in the channel where it is typed, and so is its result', async () => {
    const w = world();
    assert.match(await w.say('preview'), /This is the preview/);
    const [poll] = w.polls('beta');
    assert.match(poll.content, /^🧪 \*\*Preview, only a test\.\*\*/);
    assert.match(poll.poll.question.text, /^Preview: /);
    assert.strictEqual(poll.poll.duration, 1);
    assert.match(await w.say('preview', 'elsewhere'), /There is a poll already/);
    w.votes = [1];
    w.restart();
    await w.run(START + 2 * HOUR);
    assert.match(w.lines('beta')[0], /^🧪 \*\*Preview\.\*\* After the real poll, the officials get this line: 🎲 .* won with 1 vote/);
    assert.strictEqual(w.posts.length, 2, 'nothing anywhere else');
});
test('a preview and the real poll do not get in each other\'s way', async () => {
    const w = await open();
    w.now += MINUTE;
    await w.say('preview', 'votes');
    assert.strictEqual(w.polls().length, 2);
    await w.say('cancel preview');
    assert.strictEqual(await w.say('cancel preview'), 'There is no open preview.', 'the real poll is open');
    assert.deepStrictEqual(w.polls().map((m) => m.poll.duration), [72]);
    w.now += MINUTE;
    await w.say('preview');
    await w.run(START + 3 * HOUR);
    assert.ok(w.saved().real && !w.saved().preview);
});

// ── A secret, and only its own file ─────────────────────────────────────────

test('no line for the log and no line of the changelog names the command', async () => {
    const w = world();
    await w.say('on');
    w.onSend = () => { throw failure('Missing Permissions', NO); };
    await w.say(); await w.say('preview');
    w.onSend = () => { throw failure('503', { status: 503 }); };
    await w.say();
    await w.run(START + 26 * HOUR, HOUR);
    w.saves = false;
    await w.say('off');
    assert.ok(w.errors.length >= 3);
    const secret = new RegExp(G.COMMAND, 'i');
    assert.ok(w.errors.every((line) => !secret.test(line)), w.errors.join('\n'));
    assert.ok(!secret.test(fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8')), 'the bot posts it in #changelog');
});
test('nothing that members read names it either', () => {
    const real = { ...ROUND, preview: false }, all = [G.post(real).content, G.post(real).poll.question.text, G.result(real, [1, 1, 1, 1], 'LINK'), G.result(real, null, 'LINK')];
    assert.ok(all.every((t) => !t.toLowerCase().includes(G.COMMAND)));
});
test('!forget has nothing to do here: the file never says who typed or who voted, and the bot asks Discord only how many voted', async () => {
    const w = await open();
    w.votes = [2, 1];
    for (const words of ['preview', 'off', 'on', 'cancel', '']) await w.say(words);
    await w.run(START + 4 * DAY, HOUR);                               // both have their result
    down(w);
    await w.say(); await w.say('cancel real');
    up(w);
    await w.run(w.now + HOUR);
    assert.deepStrictEqual([w.lines().length, w.saved().real, w.saved().preview], [1, null, null]);
    const files = w.files.map(JSON.parse), rounds = files.flatMap((f) => [f.real, f.preview]).filter(Boolean);
    const fields = (objects) => [...new Set(objects.flatMap(Object.keys))].sort();
    assert.deepStrictEqual(fields(files), ['on', 'preview', 'real']);
    assert.deepStrictEqual(fields(rounds), ['calledOffAt', 'channelId', 'closesAt', 'evenings', 'guildId', 'hours', 'id', 'messageId', 'preview', 'startedAt', 'toldAt', 'triedAt'], 'a new one that says something about a member belongs into PLACES of lib/forget-member.js');
    for (const text of w.files) assert.ok(!text.includes(TYPIST.id) && !text.includes(TYPIST.username), text);
    assert.ok(w.routes.length > 3 && w.routes.every((r) => /^\/channels\/[^/]+\/messages(\/\d+)?$/.test(r)), 'not the list of who voted');
    assert.ok(Object.hasOwn(NO_MEMBER_DATA, 'game-night') && !STORES.includes('game-night'));
});
test('the poll pings the role and nobody else. A preview, the result and the log do not', async () => {
    const w = await open({ pings: ringer() });
    const [poll] = w.polls();
    assert.ok(poll.content.endsWith(`\n${POLL_LINE}`), poll.content);
    assert.deepStrictEqual([poll.allowedMentions, w.pings.asked], [ONLY, ['game']]);
    await w.say('preview');
    const [preview] = w.polls('beta');
    assert.ok(preview && !preview.content.includes('🔔'));
    w.votes = [2, 1];
    await w.run(START + 4 * DAY, HOUR);
    for (const m of w.posts.filter((x) => x !== poll)) assert.deepStrictEqual(m.allowedMentions, { parse: [] }, m.content);
    assert.deepStrictEqual(w.pings.asked, ['game']);
    assert.ok(!w.files.some((f) => f.includes('🔔')), 'a poll cannot be edited, so nothing has to remember the line');
});
test('nobody has the role: how to get it. Without a role the poll is as it was. Always within 2,000 characters', async () => {
    const w = await open({ pings: ringer({ role: null }) }), [poll] = w.polls();
    assert.deepStrictEqual([poll.content.split('\n').at(-1), poll.allowedMentions], [POLL_HINT, { parse: [] }]);
    const sent = (x) => x.polls().map(({ id, ...m }) => m);
    assert.deepStrictEqual(sent(await open({ pings: { bell: async () => null } })), sent(await open()));
    for (const [role, words] of [[null, []], ['77', ['-# 🔔 <@&77>']]]) {        // before Discord has said the id of the command
        const [plain] = (await open({ pings: ringer({ role, command: '`/notifications`' }) })).polls();
        assert.deepStrictEqual(plain.content.split('\n').slice(-1 - words.length), [G.post(ROUND).content.split('\n').at(-1), ...words]);
    }
    assert.ok(poll.content.length < 1500, `${poll.content.length}`);
});
test('a poll with a ping whose answer got lost is found again, and pings once', async () => {
    const w = world({ pings: ringer() });
    await w.say('on');
    w.onSend = (phase) => { if (phase === 'after') { w.onRead = () => { throw failure('Service Unavailable', { status: 503 }); }; throw failure('socket hang up'); } };
    await w.say();
    up(w); w.now += 10 * MINUTE; w.restart();
    await w.run(w.now + HOUR);
    assert.deepStrictEqual([w.polls().length, w.saved().real.messageId], [1, w.polls()[0].id]);
});
test('the state file is ignored by git, because it only lives on the volume', () => {
    assert.strictEqual(spawnSync('git', ['check-ignore', '-q', 'data/game-night.json'], { cwd: path.join(__dirname, '..') }).status, 0);
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.message}`); }
    }
    console.log(`\n${tests.length - failed}/${tests.length} passed`);
    process.exitCode = failed ? 1 : 0;
})();
