'use strict';

// Tests for the quiz. Run:
//   node xyian-bot-project/test/quiz.test.js
//
// `world()` is a small Discord plus a disk with two files: the quiz and the badges. restart()
// throws the running quiz away and starts a new one from what was really saved, like a Railway
// redeploy.
const assert = require('assert');
const { MessagePayload, Options } = require('discord.js');
const Q = require('../lib/quiz');
const { createQuiz } = require('../lib/quiz-desk');
const { idAt } = require('../lib/hero-vote');
const { QUESTIONS } = require('../lib/quiz-questions');
const CONFIG = require('../lib/quiz-config');
const A = require('../lib/achievements');
const { buildTracks } = require('../lib/achievement-tracks');
const { ringer, ONLY, TAG_LINE, BUTTON, rows, hasButton } = require('./fixtures/pings');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const T = (iso) => Date.parse(iso);
const MINUTE = 60e3, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const WEDNESDAY = T('2027-01-06T12:00:00Z'), FRIDAY = T('2027-01-08T17:00:00Z'), MONDAY = T('2027-01-11T17:00:00Z');
const CHECKED = QUESTIONS.map((q) => ({ ...q, checked: true }));

/** Numbers in a fixed order that look random, so a failing test fails again. */
function dice(seed = 1) { let s = seed; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; }

function world({ at = WEDNESDAY, questions = CHECKED, cfg = CONFIG, pings = null } = {}) {
    const w = { pings, now: at, disk: 'null', badgeDisk: JSON.stringify({ ...A.emptyState(), rebuiltAt: '2026-12-22T00:00:00Z' }), messages: [], reports: [], saveWorks: true, exists: new Set(['chat', 'lab', 'main', 'feed', 'officials', 'debug']), onStep: null, answersLost: false, refuses: {}, questions, seen: {}, notCounted: new Set() };
    let seq = 0;
    const step = (what) => { if (w.onStep) w.onStep(what); };
    const error = (message, code, status) => Object.assign(new Error(message), { code, status });
    const only = (id) => { if (!w.exists.has(id)) throw error('Unknown Channel', 10003, 404); };
    const body = (payload) => new MessagePayload({ client: { options: Options.createDefault() } }, payload).resolveBody().body;    // as discord.js really sends it
    const channelOf = (id) => ({
        id, guildId: 'g',
        async send(payload) {
            if (!w.pings) assert.deepStrictEqual(payload.allowedMentions, { parse: [] });
            step('before send');
            if (w.refuses[id]) throw error('refused', ...w.refuses[id]);
            const known = w.messages.find((m) => m.nonce === payload.nonce && w.now - m.at < 3 * MINUTE);
            const m = known || { id: String(BigInt(idAt(w.now)) + BigInt(++seq)), channelId: id, at: w.now, nonce: payload.nonce, body: body(payload), edits: 0 };
            assert.ok(payload.enforceNonce && payload.nonce.length <= 25);
            if (!known) w.messages.push(m);
            step('after send');
            return { id: m.id };
        },
        messages: { async edit(messageId, payload) {
            step('before edit');
            const m = w.messages.find((x) => x.id === messageId);
            if (!m) throw error('Unknown Message', 10008, 404);
            m.body = body(payload);
            m.edits++;
            step('after edit');
        } },
    });
    const client = {
        user: { id: 'elder' },
        channels: { fetch: async (id) => { only(id); return channelOf(id); } },
        users: { createDM: async (id) => { step('open the private chat'); await w.chatOpens; w.exists.add(`dm-${id}`); return channelOf(`dm-${id}`); } },
        rest: { async get(route, { query }) {
            const id = route.split('/')[2];
            only(id);
            step('look');
            return [...w.messages, ...w.reports].filter((m) => m.channelId === id && BigInt(m.id) > BigInt(query.get('after'))).slice(0, Number(query.get('limit'))).map((m) => ({ id: m.id, author: { id: 'elder' }, content: m.line || '', components: [], embeds: [], ...m.body })).reverse();
        } },
    };
    w.random = dice();
    const save = (disk) => (s) => { step('before save'); if (w.saveWorks) w[disk] = JSON.stringify(s); step('after save'); return w.saveWorks; };
    w.restart = () => {
        let badges = JSON.parse(w.badgeDisk);
        w.quiz = createQuiz({
            client, channelId: 'chat', cfg, pings: w.pings, questions: w.questions, now: () => w.now, random: w.random, state: JSON.parse(w.disk),
            save: save('disk'),
            // Like reportOnVotes() in bot.js: never throws, and null when it did not go out or the answer got lost.
            report: async (line, options = {}) => {
                const m = { id: String(BigInt(idAt(w.now)) + BigInt(++seq)), line, act: Boolean(options.act), channelId: options.act ? 'officials' : 'debug' };
                if (options.act) try { step('before notice'); w.reports.push(m); step('after notice'); return m; } catch { return null; }
                w.reports.push(m);
                return m;
            },
            officialIds: () => ['officials', 'debug'], isGeneral: ({ id }) => id === 'main', isCounted: (user) => !w.notCounted.has(user),
            // The same as in bot.js.
            badges: {
                feedId: 'feed',
                counts: () => A.quizCounts(badges),
                sync(counts, note) {
                    const next = structuredClone(badges), { unlocked, changed } = A.syncQuiz(next, TRACKS, counts, { ts: w.now });
                    if (!changed) return;
                    note(unlocked);
                    if (w.badgesFull || !save('badgeDisk')(next)) throw new Error('could not save');
                    badges = next;
                },
            },
        });
        return w;
    };
    w.state = () => JSON.parse(w.disk);
    w.badgesOf = (user) => { const { quiz } = JSON.parse(w.badgeDisk).tracks, u = quiz && quiz.users[user]; return u ? { counts: A.QUIZ_STATS.map((s) => u[s]), badges: Object.keys(u.unlocked).sort() } : null; };
    /** What was announced: in the feed, or in the private chat with somebody. */
    w.news = (where = 'feed') => w.messages.filter((m) => m.channelId === where).map(words);
    w.say = (text, where = 'lab') => w.quiz.command({ channel: { id: where }, author: { id: 'boss' } }, text);
    w.run = async (until, every = 10 * MINUTE) => { while (w.now < until) { w.now = Math.min(until, w.now + every); await w.quiz.tick(); } return w; };
    /** A click. What the member sees then is in w.seen[user]. */
    w.press = async (user, customId) => {
        const show = (kind) => async (payload) => {
            if (w.answersLost) throw error('Unknown interaction', 10062, 404);
            assert.deepStrictEqual(payload.allowedMentions, { parse: [] });
            if (kind === 'reply') assert.strictEqual(payload.flags, 64, 'only for the one who pressed');
            w.seen[user] = { kind, ...body(payload) };
        };
        await w.quiz.interaction({ isButton: () => true, customId, user: { id: user, username: `${user}_name` }, reply: show('reply'), update: show('update') });
        return w.seen[user];
    };
    w.posts = (channelId = 'chat') => w.messages.filter((m) => m.channelId === channelId && !words(m).includes('Quiz result'));
    w.results = (channelId = 'chat') => w.messages.filter((m) => m.channelId === channelId && words(m).includes('Quiz result'));
    w.round = (isTest = false) => w.state().open.find((r) => r.test === isTest);
    return w.restart();
}
const TRACKS = buildTracks(new Proxy({}, { get: (_, key) => `channel-${String(key)}` }));
const everyPart = (parts) => parts.flatMap((p) => [p, ...everyPart(p.components || [])]);
const words = ({ body, components, embeds }) => [...everyPart((body || { components }).components || []).filter((p) => p.type === 10).map((p) => p.content), ...((body || { embeds }).embeds || []).map((e) => `${e.title}\n${e.description}`)].join('\n');
const buttons = (shown) => everyPart((shown.body || shown).components).filter((p) => p.type === 2);
const quietly = async (fn) => { const { warn, error } = console; console.warn = console.error = () => {}; try { return await fn(); } finally { Object.assign(console, { warn, error }); } };

/** One member plays: `right` questions right, and the others wrong. `stop`: gives up after that many answers. */
async function play(w, user, right, { stop = 5, isTest = false, between = async () => {} } = {}) {
    const { id, questions } = w.round(isTest);
    await w.press(user, `qz:${id}:play`);
    for (let n = 0; n < stop; n++) {
        await between();
        await w.press(user, `qz:${id}:go`);
        await between();
        await w.press(user, `qz:${id}:${n}:${n < right ? questions[n].right : (questions[n].right + 1) % 4}`);
    }
    return w.seen[user];
}
/** A world with an open quiz that started by itself on a Friday. */
async function friday(options) {
    const w = world(options);
    await w.say('on');
    w.now = FRIDAY;
    await w.quiz.tick();
    assert.strictEqual(w.posts().length, 1);
    return w;
}

// ── The config ──────────────────────────────────────────────────────────────

test('the weekly start is far from the daily reset, and a round is over before the next one', () => {
    assert.ok(Number.isInteger(CONFIG.day) && CONFIG.day >= 0 && CONFIG.day <= 6 && Number.isInteger(CONFIG.hour));
    assert.strictEqual(Q.nearReset(CONFIG.hour * HOUR, CONFIG), false);
    assert.ok(CONFIG.openDays >= 1 && CONFIG.openDays + CONFIG.catchUpDays < 7);
    assert.strictEqual(Object.values(CONFIG.levels).reduce((a, b) => a + b), 5);
    assert.ok(CONFIG.resetHours >= 1);
});
test('the hour before and after midnight UTC belongs to the daily reset', () => {
    for (const [time, near] of [['22:59', false], ['23:00', true], ['23:59', true], ['00:00', true], ['00:59', true], ['01:00', false], ['17:00', false]]) assert.strictEqual(Q.nearReset(T(`2027-01-08T${time}:00Z`), CONFIG), near, time);
    assert.strictEqual(Q.awayFromReset(T('2027-01-08T23:30:00Z'), CONFIG), T('2027-01-09T01:00:00Z'));
    assert.strictEqual(Q.awayFromReset(T('2027-01-09T00:30:00Z'), CONFIG), T('2027-01-09T01:00:00Z'));
    assert.strictEqual(Q.awayFromReset(FRIDAY, CONFIG), FRIDAY);
});
test('the start is every Friday at 17:00 UTC, whatever day it is asked', () => {
    for (let now = T('2027-01-08T17:00:00Z'); now < T('2027-01-15T17:00:00Z'); now += 5 * HOUR) {
        assert.strictEqual(Q.scheduled(now, -1, CONFIG), FRIDAY);
        assert.strictEqual(Q.scheduled(now, 1, CONFIG), FRIDAY + 7 * DAY);
    }
    assert.strictEqual(Q.scheduled(FRIDAY - 1, 1, CONFIG), FRIDAY);
});

// ── Off until the owner says so ─────────────────────────────────────────────

test('nothing real is posted before it is turned on, not even by hand, and a lost or broken state file means off', async () => {
    for (const disk of ['null', '{}', '{"enabledAt":1}', '{"open":{},"past":[]}']) {
        const w = world();
        w.disk = disk;
        w.restart();
        await w.run(FRIDAY + 9 * DAY, HOUR);
        assert.match(await w.say('start'), /is off/);
        await w.say('');
        assert.strictEqual(w.messages.length, 0, disk);
    }
});
test('turning it on posts nothing by itself and says when the first one comes; off stops the next one, but not the open one', async () => {
    const w = world();
    assert.match(await w.say('on'), new RegExp(`starts <t:${FRIDAY / 1000}:F> in <#chat>`));
    assert.strictEqual(w.messages.length, 0);
    w.restart();
    await w.run(FRIDAY - MINUTE);
    assert.strictEqual(w.messages.length, 0);
    await w.run(FRIDAY);
    assert.strictEqual(w.posts().length, 1);
    await play(w, 'ana', 4);
    assert.match(await w.say('off'), /open goes on/);
    await w.run(FRIDAY + 20 * DAY, HOUR);
    assert.deepStrictEqual([w.posts().length, w.results().length], [1, 1]);
});
test('12 weeks, with a restart every few hours: one quiz a week, 60 different questions, and only then the first one again', async () => {
    const w = world();
    await w.say('on');
    let hours = 0;
    while (w.now < FRIDAY + 11 * 7 * DAY) { w.now += HOUR; if (++hours % 7 === 0) w.restart(); await w.quiz.tick(); }
    assert.strictEqual(w.posts().length, 12);
    const { used } = w.state();
    assert.strictEqual(used.length, 60);
    assert.strictEqual(new Set(used).size, 60);
    for (const m of w.posts()) assert.strictEqual(new Date(m.at).toISOString().slice(11, 16), '17:00');
    await w.run(FRIDAY + 12 * 7 * DAY, HOUR);
    const again = w.round().questions.map((q) => q.id);
    assert.deepStrictEqual([...again].sort(), used.slice(0, 5).sort(), 'the ones that were asked longest ago');
    assert.strictEqual(w.state().used.length, 60);
});
test('a round has 2 easy, 2 medium and 1 hard question, in that order, and the answers are mixed', async () => {
    const places = [0, 0, 0, 0], orders = new Set(), random = dice(7);
    for (let i = 0; i < 400; i++) {
        const { questions } = Q.createRound({ id: 'a', now: FRIDAY, pool: CHECKED, used: [], cfg: CONFIG, random });
        assert.deepStrictEqual(questions.map((q) => q.level), ['easy', 'easy', 'medium', 'medium', 'hard']);
        for (const q of questions) {
            const source = CHECKED.find((c) => c.id === q.id);
            assert.strictEqual(q.answers[q.right], source.right);
            assert.deepStrictEqual([...q.answers].sort(), [source.right, ...source.wrong].sort());
            places[q.right]++;
        }
        orders.add(questions.map((q) => q.right).join(''));
    }
    assert.ok(places.every((n) => n > 400 && n < 600), `places of the right answer: ${places}`);
    assert.ok(orders.size > 200);
});
test('new questions come first, and one is only repeated when all others of its level were used', () => {
    const pool = CHECKED.filter((q) => q.level === 'easy').slice(0, 5).concat(CHECKED.filter((q) => q.level !== 'easy'));
    let used = [];
    const easy = [];
    for (let i = 0; i < 25; i++) {
        const round = { questions: Q.pick({ pool, used, cfg: CONFIG, random: dice(i + 1) }) };
        used = Q.nowUsed(used, round);
        easy.push(...round.questions.slice(0, 2).map((q) => q.id));
    }
    for (let i = 0; i + 5 <= easy.length; i++) assert.strictEqual(new Set(easy.slice(i, i + 5)).size, 5, `from number ${i}`);
});
test('only checked questions are asked. With too few there is no quiz that week, and the officials are told once', async () => {
    const few = QUESTIONS.map((q, i) => ({ ...q, checked: q.level !== 'hard' && i % 2 === 0 }));
    const w = world({ questions: few });
    assert.match(await w.say('on'), /It cannot start yet\.\*\* It takes more checked questions: 0 of 1 hard\./);
    assert.match(await w.say('start'), /Not started.*0 of 1 hard/);
    await w.run(FRIDAY + 2 * DAY);
    assert.strictEqual(w.messages.length, 0);
    assert.strictEqual(w.reports.length, 1);
    assert.ok(w.reports[0].act && !w.state().owed);
    assert.match(w.reports[0].line, /no quiz this week.*0 of 1 hard/);
    w.questions = few.map((q) => (q.level === 'hard' ? { ...q, checked: true } : q));
    w.restart();
    await w.run(FRIDAY + 7 * DAY, HOUR);
    assert.strictEqual(w.posts().length, 1);
    assert.ok(w.round().questions.every((q) => w.questions.find((x) => x.id === q.id).checked));
    for (const wrong of ['yes', 1, undefined]) { const x = world({ questions: CHECKED.map((q) => ({ ...q, checked: wrong })) }); await x.say('on'); assert.match(await x.say('start'), /Not started/, `checked: ${wrong}`); }
});

test('the officials hear once why there is no quiz, also when Discord is down, its answer gets lost or the bot stops', async () => quietly(async () => {
    const none = { questions: QUESTIONS.map((q) => ({ ...q, checked: false })) };
    const notices = (w) => w.reports.filter((r) => r.act).length;
    let w = world(none);
    await w.say('on');
    w.onStep = (what) => { if (what === 'before notice') throw new Error('Service Unavailable'); };
    await w.run(FRIDAY + 5 * HOUR);
    assert.strictEqual(notices(w), 0);
    w.onStep = null;
    await w.run(FRIDAY + 7 * HOUR);
    assert.strictEqual(notices(w), 1, 'as soon as it works again');
    let k = 0;
    for (let stopped = true; stopped;) for (const restart of [true, false]) {
        w = world(none);
        await w.say('on');
        w.now = FRIDAY;
        const over = crashAt(w, restart ? ++k : k);
        await w.quiz.tick();
        stopped = over();
        if (restart) w.restart();
        await w.run(FRIDAY + 2 * DAY, 5 * MINUTE);
        assert.strictEqual(notices(w), 1, `step ${k}, ${restart ? 'with' : 'without'} a restart`);
    }
    assert.ok(k > 5, `only ${k} steps`);
}));

// ── Around the start ────────────────────────────────────────────────────────

test('bot down at the start: it starts late, but not next to the daily reset, and not days later', async () => {
    const w = world();
    await w.say('on');
    w.now = T('2027-01-08T23:20:00Z');
    w.restart();
    await w.quiz.tick();
    assert.strictEqual(w.messages.length, 0, 'the daily reset is close');
    await w.run(T('2027-01-09T00:59:00Z'), MINUTE);
    assert.strictEqual(w.messages.length, 0);
    await w.run(T('2027-01-09T01:00:00Z'), MINUTE);
    assert.strictEqual(w.posts().length, 1);
    assert.strictEqual(w.round().closesAt, T('2027-01-12T01:00:00Z'), 'three days from then');

    const late = world();
    await late.say('on');
    late.now = FRIDAY + CONFIG.catchUpDays * DAY + MINUTE;
    await late.run(FRIDAY + 7 * DAY - MINUTE, HOUR);
    assert.strictEqual(late.messages.length, 0, 'this week is over');
    await late.run(FRIDAY + 7 * DAY);
    assert.strictEqual(late.posts().length, 1);
});
test('one that was started by hand shortly before is the quiz of that week', async () => {
    const w = world();
    await w.say('on');
    assert.match(await w.say('start'), /The quiz is open until/);
    assert.match(await w.say('start'), /open already/);
    assert.strictEqual(w.round().closesAt, WEDNESDAY + 3 * DAY);
    await w.say('close real');
    assert.match(await w.say('on'), new RegExp(`starts <t:${(FRIDAY + 7 * DAY) / 1000}:F>`));
    await w.run(FRIDAY + 6 * DAY, HOUR);
    assert.strictEqual(w.posts().length, 1);
    await w.run(FRIDAY + 7 * DAY, HOUR);
    assert.strictEqual(w.posts().length, 2);
});
test('a quiz played shortly before still counts for the week when another one was started by mistake after it', async () => {
    const w = world();
    await w.say('on');
    await w.say('start');
    await play(w, 'ana', 3);
    await w.say('close real');
    w.now += HOUR;
    await w.say('start');
    w.messages.length = 0;
    await w.say('close real');
    assert.strictEqual(w.state().past.at(-1).removed, true);
    assert.match(await w.say('on'), new RegExp(`starts <t:${(FRIDAY + 7 * DAY) / 1000}:F>`));
    await w.run(FRIDAY + 7 * DAY - MINUTE, HOUR);
    assert.strictEqual(w.posts().length, 0);
    await w.run(FRIDAY + 7 * DAY);
    assert.strictEqual(w.posts().length, 1);
});
test('a deleted post is noticed when somebody asks, so nobody gets a dead link and a new one can start at once', async () => {
    const w = world();
    await w.say('on');
    await w.say('start');
    await w.quiz.tick();
    w.now += 2 * MINUTE;
    w.messages.length = 0;
    assert.match(words(await w.say('')), /The next one starts/);
    assert.strictEqual(w.round(), undefined);
    assert.match(await w.say('start'), /The quiz is open until/);
    w.messages.length = 0;                                       // at once, before anything has looked at it
    assert.match(await w.say('start'), /The quiz is open until/);
    assert.deepStrictEqual([w.posts().length, w.state().open.length, w.state().past.filter((p) => p.removed).length], [1, 1, 2]);
    await w.say('test');
    w.messages.splice(w.messages.findIndex((m) => m.channelId === 'lab'), 1);
    assert.match(await w.say('test'), /The test is open until/);
    assert.match(await w.say('test'), /There is a test open already/);
});
test('looking after the post: `!quiz` does it at most once a minute, and without an answer from Discord the quiz stays open', async () => quietly(async () => {
    const w = await friday(), [post] = w.posts();
    await w.quiz.tick();
    const { edits } = post;
    for (let i = 0; i < 20; i++) await w.say('');
    assert.strictEqual(post.edits, edits);
    w.now += MINUTE;
    for (let i = 0; i < 20; i++) await w.say('');
    assert.strictEqual(post.edits, edits + 1);
    w.now += MINUTE;
    w.onStep = (what) => { if (what === 'before edit') throw Object.assign(new Error('Service Unavailable'), { status: 503 }); };
    assert.match(words(await w.say('')), /The quiz is open!/);
    assert.match(await w.say('start'), /There is a quiz open already/);
    assert.ok(w.round());
}));
test('started by mistake: deleting the post ends it without a result, and the weekly one still comes', async () => {
    const w = world();
    await w.say('on');
    await w.say('start');
    await play(w, 'ana', 5);
    w.messages.length = 0;
    await w.run(WEDNESDAY + 2 * MINUTE, MINUTE);
    assert.strictEqual(w.round(), undefined);
    assert.match(w.reports.at(-1).line, /deleted, so it ends without a result/);
    assert.deepStrictEqual(w.state().players, {}, 'and it counts for nobody');
    await w.run(FRIDAY);
    assert.strictEqual(w.posts().length, 1);
    w.messages.length = 0;                                       // the weekly one deleted: that is what they wanted
    await w.run(FRIDAY + 6 * DAY, HOUR);
    assert.strictEqual(w.messages.length, 0);
});

// ── Playing ─────────────────────────────────────────────────────────────────

test('the first message says that names become public, before there is a question, and nothing is saved yet', async () => {
    const w = await friday(), { id, questions } = w.round(), before = w.disk;
    assert.match(words(w.posts()[0]), /The result shows the names of everybody who played/);
    const first = await w.press('ana', `qz:${id}:play`);
    assert.strictEqual(first.kind, 'reply');
    assert.match(words(first), /Read this first:\*\* when the quiz closes, everybody can see the result in <#chat>\. It has the names of all who played/);
    assert.ok(questions.every((q) => !words(first).includes(q.text)));
    assert.deepStrictEqual(buttons(first).map((b) => b.label), ['Start']);
    await w.press('ana', `qz:${id}:go`);
    assert.strictEqual(w.disk, before);
});
test('five questions, one after the other, each with 4 buttons; after each press: right or not, and why', async () => {
    const w = await friday(), { id, questions } = w.round();
    await w.press('ana', `qz:${id}:play`);
    for (const [n, q] of questions.entries()) {
        const asked = await w.press('ana', `qz:${id}:go`);
        assert.strictEqual(asked.kind, 'update', 'in the same message');
        assert.strictEqual(asked.embeds[0].title, `Question ${n + 1} of 5`);
        assert.ok(words(asked).includes(q.text));
        assert.deepStrictEqual(buttons(asked).map((b) => b.label), q.answers);
        assert.ok(!JSON.stringify(asked).includes(q.why) && new Set(buttons(asked).map((b) => b.style)).size === 1, 'nothing shows which one is right');
        const pick = n % 2 ? (q.right + 1) % 4 : q.right;
        const told = await w.press('ana', buttons(asked)[pick].custom_id);
        assert.ok(words(told).includes(n % 2 ? `Not right.** The right answer is **${q.answers[q.right]}**. ${q.why}` : `Right!** ${q.why}`));
        assert.strictEqual(buttons(told)[q.right].style, 3, 'the right one is green');
        if (n % 2) assert.strictEqual(buttons(told)[pick].style, 4, 'the pressed one is red');
        assert.ok(buttons(told).slice(0, 4).every((b) => b.disabled));
        assert.deepStrictEqual(buttons(told).slice(4).map((b) => b.label), n < 4 ? ['Next question'] : []);
    }
    assert.match(words(w.seen.ana), /You had 3 of 5 right\.\*\* {2}✅❌✅❌✅\nThe result comes <t:\d+:R> in <#chat>\.\n💜 Thanks for playing!$/);
});
test('everybody plays once: after the last question, Play shows how it went, and nothing changes any more', async () => {
    const w = await friday(), { id } = w.round();
    await play(w, 'ana', 2);
    const before = w.disk;
    for (const what of ['play', 'go', '0:0', '0:1', '0:2', '0:3', '4:0', '4:1', '4:2', '4:3', '5:0', '9:9']) await w.press('ana', `qz:${id}:${what}`);
    assert.strictEqual(w.disk, before);
    assert.match(words(await w.press('ana', `qz:${id}:play`)), /You have played this quiz\n\*\*You had 2 of 5 right/);
});
test('the first answer counts: pressing again shows it, and a question cannot be skipped', async () => {
    const w = await friday(), { id, questions: [q] } = w.round();
    await w.press('ana', `qz:${id}:1:0`);
    assert.strictEqual(words(w.seen.ana).includes(q.text), true, 'the first question first');
    assert.deepStrictEqual(w.round().players, {});
    const wrong = (q.right + 1) % 4;
    await Promise.all([w.press('ana', `qz:${id}:0:${wrong}`), w.press('ana', `qz:${id}:0:${q.right}`)]);
    assert.deepStrictEqual(w.round().players.ana.answers, [wrong]);
    assert.match(words(w.seen.ana), /Not right/);
    await w.press('ana', `qz:${id}:0:7`);
    assert.deepStrictEqual(w.round().players.ana.answers, [wrong]);
});
test('a restart between any two clicks loses nothing, and Play goes on where the member stopped', async () => {
    const w = await friday();
    await play(w, 'ana', 3, { between: async () => { w.restart(); } });
    assert.match(words(w.seen.ana), /3 of 5 right/);
    await play(w, 'ben', 1, { stop: 2 });
    w.restart();
    assert.match(words(await w.press('ben', `qz:${w.round().id}:play`)), /^Question 3 of 5/);
});
test('many people at the same moment: every answer counts, and nobody sees an answer of another', async () => {
    const w = await friday(), all = Array.from({ length: 40 }, (_, i) => `u${i}`);
    await Promise.all(all.map((user, i) => play(w, user, i % 6)));
    all.forEach((user, i) => { assert.strictEqual(Q.rightOf(w.round(), w.round().players[user].answers), i % 6); assert.match(words(w.seen[user]), new RegExp(`You had ${i % 6} of 5 right`)); });
});
test('an answer that could not be saved does not count, the member is told, and can press again', async () => {
    const w = await friday(), { id, questions: [q] } = w.round();
    w.saveWorks = false;
    assert.match((await w.press('ana', `qz:${id}:0:${q.right}`)).content, /could not be saved/);
    assert.strictEqual(w.seen.ana.kind, 'reply', 'the question with its buttons stays');
    w.saveWorks = true;
    assert.match(words(await w.press('ana', `qz:${id}:0:${q.right}`)), /Right!/);
    assert.deepStrictEqual(w.round().players.ana.answers, [q.right]);
});
test('an answer counts even when Discord never hears our reply', async () => {
    const w = await friday(), { id, questions: [q] } = w.round();
    w.answersLost = true;
    await quietly(() => w.press('ana', `qz:${id}:0:${q.right}`));
    w.answersLost = false;
    assert.deepStrictEqual(w.round().players.ana.answers, [q.right]);
    assert.match(words(await w.press('ana', `qz:${id}:play`)), /^Question 2 of 5/);
});
test('it is saved before the first answer to Discord goes out', async () => {
    const w = await friday(), { id, questions: [q] } = w.round();
    let saved;
    w.quiz.interaction({ isButton: () => true, customId: `qz:${id}:0:${q.right}`, user: { id: 'ana', username: 'a' }, reply: async () => {}, update: () => { saved = w.disk.includes('"ana"'); return new Promise(() => {}); } });
    assert.strictEqual(saved, true, 'without waiting for anything');
});
test('when the time is up no answer counts, also before the result is there', async () => {
    const w = await friday(), { id } = w.round();
    await play(w, 'ana', 2, { stop: 2 });
    w.now = MONDAY;
    const before = w.disk;
    assert.match(words(await w.press('ana', `qz:${id}:2:0`)), /This quiz is closed\n\*\*You had 2 of 5 right[^]*The result is on its way to <#chat>\.\n.*Thanks for playing/);
    assert.match(words(await w.press('ben', `qz:${id}:play`)), /This quiz is closed\nThe result is on its way to <#chat>\.$/);
    assert.strictEqual(w.disk, before);
    await w.quiz.tick();
    assert.match(words(await w.press('cat', `qz:${id}:play`)), /This quiz is closed\nType `!quiz` to see the last result/);
});
test('what a message says about the result is true when it is read: after the closing time, without players, and after a test', async () => {
    const w = await friday(), { id } = w.round();
    await play(w, 'ana', 5);
    assert.match(words(w.seen.ana), /The result comes <t:/);
    w.now = MONDAY + 3 * MINUTE;                                 // and the timer was not there yet
    assert.match(words(await w.press('ana', `qz:${id}:4:1`)), /5 of 5 right[^]*The result is on its way to <#chat>/);
    assert.doesNotMatch(words(w.seen.ana), /The result comes/);
    const empty = await friday();
    empty.now = MONDAY;
    assert.doesNotMatch(words(await empty.press('ben', `qz:${empty.round().id}:play`)), /on its way/, 'nobody played, so there will be none');
    await w.quiz.tick();
    await w.say('test');
    const lab = w.round(true).id;
    await play(w, 'ana', 5, { isTest: true });
    await w.say('close');
    assert.match(words(await w.press('ana', `qz:${lab}:play`)), /Type `!quiz` to see the last result, or when the next quiz starts/, '`!quiz` never shows the result of a test');
});
test('buttons of other features and broken ids are left alone', async () => {
    const w = await friday();
    for (const customId of ['pv:abc:0', 'pc:abc:send', 'qzz', 'xqz:1:play']) assert.strictEqual(await w.press('eve', customId), undefined, customId);
    for (const customId of ['qz:', 'qz:nope:play', 'qz:constructor:0:0', 'qz:__proto__:go']) { delete w.seen.eve; assert.match(words(await w.press('eve', customId)), /This quiz is closed/, customId); }
});

// ── The number of players on the post ───────────────────────────────────────

test('the post says how many have played, with at most one edit a minute, and none without news', async () => {
    const w = await friday(), [post] = w.posts();
    assert.doesNotMatch(words(post), /played so far/);
    for (const user of ['ana', 'ben', 'cat']) await play(w, user, 1);
    await w.run(w.now + 5 * MINUTE, MINUTE);
    assert.match(words(post), /3 people played so far/);
    const { edits } = post;
    assert.ok(edits <= 2, `${edits} edits`);
    await w.run(w.now + 50 * MINUTE, MINUTE);
    assert.strictEqual(post.edits, edits);
    assert.deepStrictEqual(buttons(post).map((b) => [b.label, b.custom_id]), [['Play', `qz:${w.round().id}:play`]]);
});

// ── The result ──────────────────────────────────────────────────────────────

test('the result: everybody who played, ranked, ties share a place, the winners named, and all right answers', async () => {
    const w = await friday(), { questions } = w.round();
    for (const [user, right] of [['ana', 5], ['ben', 3], ['cat', 5], ['dan', 0], ['eve', 3]]) await play(w, user, right);
    await play(w, 'fay', 2, { stop: 2 });
    await w.run(MONDAY);
    const [result] = w.results(), said = words(result);
    assert.match(said, /<@ana> and <@cat> won with \*\*5 of 5\*\* right!/);
    assert.match(said, /6 people played/);
    assert.ok(said.includes('🥇 **5 of 5:** <@ana>, <@cat>\n🥉 **3 of 5:** <@ben>, <@eve>\n**5.** **2 of 5:** <@fay>\n**6.** **0 of 5:** <@dan>'), said);
    const right = [5, 5, 4, 2, 2];
    questions.forEach((q, n) => assert.ok(said.includes(`**${n + 1}.** ${q.text}\n✅ **${q.answers[q.right]}** · ${right[n]} of 6 had it right`), said));
    assert.strictEqual(buttons(result)[0].url, `https://discord.com/channels/g/chat/${w.posts()[0].id}`);
    assert.match(words(w.posts()[0]), /Closed <t:\d+:D> · 6 people played/);
    assert.strictEqual(buttons(w.posts()[0]).length, 0, 'nothing to press any more');
    assert.ok(!JSON.stringify(w.state().past).includes('"answers"'), 'who picked what is not kept');
    assert.ok(w.reports.length === 2 && !w.reports.some(({ line }) => line.includes('<@')), 'no tag in a line for the officials: their app shows some of those as "@unknown-user"');
});
test('nobody had one right: no winner. Nobody played: no result at all', async () => {
    const w = await friday();
    await play(w, 'ana', 0);
    await w.run(MONDAY);
    assert.match(words(w.results()[0]), /Nobody had a question right this time[^]*\*\*1\.\*\* \*\*0 of 5:\*\* <@ana>/, 'and no medal for it');
    const empty = await friday();
    await empty.run(MONDAY);
    assert.deepStrictEqual([empty.posts().length, empty.results().length], [1, 0]);
    assert.match(words(empty.posts()[0]), /nobody played this time/);
    assert.match(empty.reports.at(-1).line, /there is no result/);
    assert.match(words(await empty.say('')), /The next one starts/, 'not an empty result');
});
test('with fewer than 5 players the winner is named, and it stands there that the win does not count for the badge', async () => {
    const line = `A win counts for the badge when at least ${CONFIG.minPlayersForWin} people play.`;
    const w = await friday();
    for (const [user, right] of [['ana', 5], ['ben', 2], ['cat', 1]]) await play(w, user, right);
    await w.run(MONDAY);
    assert.match(words(w.results()[0]), /<@ana> won with/);
    assert.ok(words(w.results()[0]).includes(line));
    assert.ok(words(await w.say('')).includes(line), 'and in `!quiz`');
    assert.strictEqual(w.state().players.ana.wins, 0);
    const full = await friday();
    for (const user of ['ana', 'ben', 'cat', 'dan', 'eve']) await play(full, user, user === 'ana' ? 5 : 1);
    await full.run(MONDAY);
    assert.ok(!words(full.results()[0]).includes(line));
    assert.strictEqual(full.state().players.ana.wins, 1);
    const nobody = await friday();
    await play(nobody, 'ana', 0);
    await nobody.run(MONDAY);
    assert.ok(!words(nobody.results()[0]).includes(line), 'nobody won');
    for (const said of [A.CATALOG['quiz-champion'].description, A.STAT_LABELS.quizWins]) assert.ok(said.includes(`${CONFIG.minPlayersForWin} or more players`), said);
});
test('nobody can work out who picked what: with one or two players it does not stand anywhere how many had a question right', async () => {
    for (const n of [1, 2, 3]) {
        const w = await friday();
        for (const user of ['ana', 'ben', 'cat'].slice(0, n)) await play(w, user, 1);
        await w.run(MONDAY);
        const [result] = w.results(), { questions } = w.state().past[0];
        for (const said of [words(result), words(await w.say('')), w.reports.at(-1).line]) assert.strictEqual(/had it right|Right answers per question/.test(said), n >= 3, `${n} players: ${said}`);
        assert.ok(questions.every((q) => (n >= 3 ? q.right >= 0 : q.right === null)));
        assert.ok(questions.every((q) => words(result).includes(`**${q.answer}**`)), 'the right answers are always there');
    }
});
test('a result stays inside one message, however many play and however long the names of the answers', () => {
    const long = (n, c) => c.repeat(n), id = (i) => String(i).padStart(4, '0') + '0'.repeat(15);
    for (const people of [0, 1, 5, 6, 89, 90, 91, 400]) for (const spread of [1, 6]) {
        const entry = {
            id: 'a', closedAt: FRIDAY, url: `https://discord.com/channels/${id(1)}/${id(2)}/${id(3)}`,
            questions: Array.from({ length: 5 }, () => ({ text: long(Q.LIMITS.text, 'W'), answer: long(Q.LIMITS.answer, 'W'), right: people })),
            players: Array.from({ length: people }, (_, i) => ({ id: id(i), name: 'n', right: spread === 1 ? 5 : i % 6, all: true })),
        };
        const { components } = Q.result(entry, { test: true, note: Q.text.next(FRIDAY) }), parts = everyPart(components);
        const total = parts.filter((p) => p.type === 10).reduce((n, p) => n + p.content.length, 0);
        assert.ok(total <= 4000 && parts.length <= 40, `${people} people: ${total} characters`);
        const said = parts.map((p) => p.content || '').join('\n');
        if (people === 400 && spread === 1) assert.match(said, /\*\*400 people\*\* won[^]*and 310 more/);
        if (people >= 1 && people <= 90) for (let i = 0; i < people; i++) assert.ok(said.includes(`<@${id(i)}>`), 'everybody is named');
    }
});
test('every message for a member fits, for every question', () => {
    for (const q of CHECKED) for (const isTest of [true, false]) {
        const round = { id: 'zzzzzzzzzz', test: isTest, channelId: '1'.repeat(19), closesAt: FRIDAY, questions: Array.from({ length: 5 }, () => Q.mixed(q, dice())), players: {} };
        for (const n of [0, 4]) for (const shown of [Q.intro(round), Q.ask(round, n), ...[0, 1, 2, 3].map((a) => Q.reveal(round, [a, a, a, a, a], n)), Q.done(round, [0, 0, 0, 0, 0]), Q.over(round, [1])]) {
            assert.ok(shown.components.length <= 5 && shown.components.every((r) => r.components.length <= 5));
            assert.ok(buttons(shown).every((b) => b.label.length <= 80 && b.custom_id.length <= 100));
            assert.strictEqual(new Set(buttons(shown).map((b) => b.custom_id)).size, buttons(shown).length);
            assert.ok(shown.embeds[0].description.length <= 4096 && shown.embeds[0].title.length <= 256);
            assert.doesNotMatch(JSON.stringify(shown), /@everyone|@here|undefined|NaN/);
        }
    }
});

// ── Never twice, never lost ─────────────────────────────────────────────────

/** Stops the bot at step `k` of whatever happens next. After that nothing goes through until the restart. */
function crashAt(w, k) {
    let n = 0;
    w.onStep = (what) => { if (++n >= k) throw Object.assign(new Error(`stopped at ${what}`), { stopped: true }); };
    return () => { w.onStep = null; return n >= k; };
}
test('stopped at any step of the start: one quiz, with its questions used once', async () => quietly(async () => {
    let k = 0;
    for (let stopped = true; stopped;) {
        const w = world();
        await w.say('on');
        w.now = FRIDAY;
        const over = crashAt(w, ++k);
        await w.quiz.tick();
        stopped = over();
        w.restart();
        await w.run(FRIDAY + 3 * HOUR, 5 * MINUTE);
        assert.strictEqual(w.posts().length, 1, `step ${k}`);
        assert.strictEqual(w.state().open.length, 1, `step ${k}`);
        assert.deepStrictEqual(w.state().used, w.round().questions.map((q) => q.id), `step ${k}`);
        assert.strictEqual(w.round().messageId, w.posts()[0].id);
        await play(w, 'ana', 5);
        assert.match(words(w.seen.ana), /5 of 5 right/, `step ${k}`);
    }
    assert.ok(k > 5, `only ${k} steps`);
}));
test('stopped at any step of the closing: one result, and everything counts once', async () => quietly(async () => {
    let k = 0;
    for (let stopped = true; stopped;) {
        const w = await friday();
        for (const user of ['ana', 'ben', 'cat', 'dan', 'eve']) await play(w, user, user === 'ana' ? 5 : 2);
        w.now = MONDAY;
        const over = crashAt(w, ++k);
        await w.quiz.tick();
        stopped = over();
        w.restart();
        await w.run(MONDAY + 3 * HOUR, 5 * MINUTE);
        assert.strictEqual(w.results().length, 1, `step ${k}`);
        assert.strictEqual(w.posts().length, 1, `step ${k}`);
        const { open, past, players } = w.state();
        assert.deepStrictEqual([open.length, past.length], [0, 1], `step ${k}`);
        assert.deepStrictEqual(players.ana, { name: 'ana_name', rounds: 1, perfect: 1, wins: 1 }, `step ${k}`);
        assert.deepStrictEqual(players.ben, { name: 'ben_name', rounds: 1, perfect: 0, wins: 0 }, `step ${k}`);
        assert.strictEqual(past[0].resultId, w.results()[0].id);
        assert.deepStrictEqual(w.badgesOf('ana'), { counts: [1, 1, 1], badges: ['flawless'] }, `step ${k}`);
        assert.deepStrictEqual([w.news().length, w.news('dm-ana').length, w.state().news.length], [1, 1, 0], `step ${k}: the new badge, once in the feed and once in private`);
    }
    assert.ok(k > 25, `only ${k} steps`);
}));
test('the same without a restart: a failed step is tried again later, and still nothing is there twice', async () => quietly(async () => {
    let k = 0;
    for (let stopped = true; stopped;) {
        const w = await friday();
        await play(w, 'ana', 5);
        w.now = MONDAY;
        const over = crashAt(w, ++k);
        await w.quiz.tick();
        stopped = over();
        await w.run(MONDAY + 3 * HOUR, 5 * MINUTE);
        assert.deepStrictEqual([w.posts().length, w.results().length, w.state().open.length, w.state().past.length], [1, 1, 0, 1], `step ${k}`);
        assert.strictEqual(w.state().players.ana.rounds, 1, `step ${k}`);
        assert.deepStrictEqual([w.news().length, w.news('dm-ana').length, w.state().news.length], [1, 1, 0], `step ${k}`);
    }
}));
test('a failed start by hand leaves nothing behind, and a lost answer is found again', async () => quietly(async () => {
    const w = world();
    await w.say('on');
    let lose = 'before send';
    w.onStep = (what) => { if (what === lose) { lose = null; throw new Error('socket hang up'); } };
    assert.match(await w.say('start'), /That did not work: socket hang up/);
    assert.deepStrictEqual([w.messages.length, w.state().open.length, w.state().used.length], [0, 0, 0]);
    lose = 'after send';
    assert.match(await w.say('start'), /The quiz is open until/, 'it is there, although the answer got lost');
    assert.strictEqual(w.posts().length, 1);
}));
test('closing by hand: `real` is needed, no answer counts from then on, and it works next to the daily reset', async () => {
    const w = await friday(), { id } = w.round();
    await play(w, 'ana', 1, { stop: 3 });
    assert.match(await w.say('close'), /no test open.*!quiz close real/);
    assert.strictEqual(w.results().length, 0);
    w.now = T('2027-01-08T23:30:00Z');
    let during;
    w.onStep = (what) => { if (what === 'before edit' && !during) during = w.press('ana', `qz:${id}:3:0`); };
    assert.match(await w.say('close real'), /Closed\. The result is in <#chat>/);
    assert.match(words(await during), /This quiz is closed/);
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(w.state().players.ana.rounds, 0, 'three answers are not a finished quiz');
    assert.match(await w.say('close real'), /no quiz open/);
});
test('the result does not go out by itself next to the daily reset', async () => {
    const w = await friday();
    await play(w, 'ana', 1);
    w.now = T('2027-01-11T23:30:00Z');                           // the bot was down since Monday 17:00
    w.restart();
    await w.run(T('2027-01-12T00:59:00Z'), MINUTE);
    assert.strictEqual(w.results().length, 0);
    await w.run(T('2027-01-12T01:00:00Z'), MINUTE);
    assert.strictEqual(w.results().length, 1);
});
test('the post deleted by hand: no result, unless that is on its way already', async () => {
    const w = await friday();
    await play(w, 'ana', 5);
    w.messages.length = 0;
    await w.run(MONDAY + HOUR);
    assert.strictEqual(w.messages.length, 0);
    assert.strictEqual(w.state().past[0].removed, true);
    assert.match(words(await w.say('')), /The next one starts/);
});
test('something that keeps failing is reported once', async () => quietly(async () => {
    const w = await friday();
    await play(w, 'ana', 5);
    w.reports.length = 0;
    w.onStep = (what) => { if (what === 'before send') throw Object.assign(new Error('Missing Permissions'), { code: 50013, status: 403 }); };
    await w.run(MONDAY + 2 * DAY);
    assert.strictEqual(w.reports.length, 1);
    assert.match(w.reports[0].line, /tried again until it does: Missing Permissions/);
    w.onStep = null;
    await w.run(MONDAY + 2 * DAY + 2 * HOUR);
    assert.strictEqual(w.results().length, 1);
}));

// ── The test form ───────────────────────────────────────────────────────────

test('a test: in the channel where it is typed, marked, also with unchecked questions, and it changes nothing real', async () => {
    const w = world({ questions: QUESTIONS.map((q) => ({ ...q, checked: false })) });
    assert.match(await w.say('test', 'main'), /Not here/);
    assert.match(await w.say('test'), /The test is open until/);
    assert.match(await w.say('test'), /There is a test open already/);
    assert.match(words(w.posts('lab')[0]), /🧪 This is a test\. It does not count for anything\./);
    const { id } = w.round(true);
    assert.match(words(await w.press('ana', `qz:${id}:play`)), /🧪 This is a test/);
    assert.match(words(await w.press('ana', `qz:${id}:go`)), /🧪 This is a test/);
    for (const user of ['ana', 'ben', 'cat', 'dan', 'eve']) await play(w, user, 5, { isTest: true });
    assert.match(await w.say('close'), /Closed\. The result is in <#lab>/);
    assert.match(words(w.results('lab')[0]), /🧪 This is a test[^]*🥇 \*\*5 of 5:\*\* <@ana>, <@ben>/);
    assert.deepStrictEqual(w.state(), Q.emptyState());
    assert.deepStrictEqual([w.badgesOf('ana'), w.news().length, w.news('dm-ana').length], [null, 0, 0]);
    assert.strictEqual(w.posts('chat').length, 0);
    assert.strictEqual(w.quiz.isInUse(), false);
    assert.match(words(await w.say('')), /There is no quiz right now/, 'and `!quiz` does not show it');
});
test('a test and a real quiz do not get in each other\'s way, and a forgotten test ends by itself', async () => {
    const w = await friday();
    await w.say('test');
    await play(w, 'ana', 5, { isTest: true });
    await play(w, 'ana', 1);
    assert.match(await w.say('close'), /result is in <#lab>/);
    assert.ok(w.round(), 'the real one is still open');
    await w.say('test');
    await w.run(FRIDAY + CONFIG.testHours * HOUR);
    assert.strictEqual(w.round(true), undefined);
    const before = world({ at: FRIDAY - 2 * HOUR });
    await before.say('test');
    assert.match(await before.say('on'), new RegExp(`starts <t:${FRIDAY / 1000}:F>`));
    await before.run(FRIDAY);
    assert.ok(before.round(true) && before.round(), 'a test that is open does not take the place of the weekly one');
    await w.run(MONDAY);
    assert.deepStrictEqual(w.state().players, { ana: { name: 'ana_name', rounds: 1, perfect: 0, wins: 0 } });
});
test('a test in a channel that is gone or closed to the bot does not hold up the real one', async () => quietly(async () => {
    const w = await friday();
    await w.say('test');
    await play(w, 'ana', 5, { isTest: true });
    await play(w, 'ana', 3);
    w.exists.delete('lab');
    await w.run(MONDAY);
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(w.state().open.length, 0);
}));
test('a test whose result the bot may not post any more is thrown away after a day', async () => quietly(async () => {
    const w = world();
    await w.say('test');
    await play(w, 'ana', 5, { isTest: true });
    w.onStep = (what) => { if (what === 'before send') throw Object.assign(new Error('Missing Permissions'), { code: 50013, status: 403 }); };
    await w.run(WEDNESDAY + (CONFIG.testHours + 23) * HOUR);
    assert.ok(w.round(true));
    await w.run(WEDNESDAY + (CONFIG.testHours + 26) * HOUR);
    assert.deepStrictEqual(w.state().open, []);
}));

// ── `!quiz`, and who may do what ────────────────────────────────────────────

test('`!quiz` shows the open one with a link, then the last result, and when the next one comes', async () => {
    const w = world();
    assert.match(words(await w.say('')), /There is no quiz right now/);
    await w.say('on');
    assert.match(words(await w.say('')), new RegExp(`next one starts <t:${FRIDAY / 1000}:F>`));
    await w.run(FRIDAY);
    assert.match(words(await w.say('')), new RegExp(`Go to the quiz and press Play\\]\\(https://discord.com/channels/g/chat/${w.posts()[0].id}\\)`));
    await play(w, 'ana', 4);
    await w.run(MONDAY + HOUR);
    const last = await w.say('whatever');
    assert.match(words(last), /Quiz result\n<@ana> won with \*\*4 of 5\*\* right[^]*The next quiz starts/);
    assert.deepStrictEqual(last.allowedMentions, { parse: [] });
});
test('the owner turns it on and off, officials test, start and close, everybody looks', () => {
    const { quiz } = world();
    assert.deepStrictEqual(['on', 'OFF', 'test', 'start', ' close real', '', 'banana', 'constructor'].map(quiz.needs), ['owner', 'owner', 'admin', 'admin', 'admin', null, null, null]);
});

// ── Badges ──────────────────────────────────────────────────────────────────

const entry = (rows) => ({ questions: Array(5).fill({}), players: rows.map(([id, right, all = true]) => ({ id, name: id, right, all })) });

test('the counts: finished, everything right, won. A first place needs enough people, and one right answer', () => {
    const five = entry([['ana', 5], ['ben', 5], ['cat', 4], ['dan', 2, false], ['eve', 0]]);
    let players = Q.countUp({}, five, CONFIG);
    assert.deepStrictEqual(players.ana, { name: 'ana', rounds: 1, perfect: 1, wins: 1 });
    assert.deepStrictEqual(players.ben, players.ana && { name: 'ben', rounds: 1, perfect: 1, wins: 1 }, 'a shared first place is one');
    assert.deepStrictEqual(players.dan, { name: 'dan', rounds: 0, perfect: 0, wins: 0 });
    players = Q.countUp(players, entry([['ana', 5], ['ben', 1]]), CONFIG);
    assert.deepStrictEqual(players.ana, { name: 'ana', rounds: 2, perfect: 2, wins: 1 }, 'two players are too few for a win');
    assert.strictEqual(Q.countUp({}, entry(['a', 'b', 'c', 'd', 'e'].map((id) => [id, 0])), CONFIG).a.wins, 0);
    const old = { ana: { name: 'ana', rounds: 3, perfect: 0, wins: 0 } };
    assert.deepStrictEqual(Object.keys(Q.countUp({}, five, CONFIG, (id) => id !== 'ana')), ['ben', 'cat', 'dan', 'eve'], 'who is forgotten is not counted');
    assert.deepStrictEqual(Q.countUp(old, five, CONFIG, (id) => id !== 'ana').ana, old.ana, 'and nothing is made of what is still there');
});
test('the badges follow the counts: set, not added, never taken away, and a rebuild keeps them', () => {
    const state = A.emptyState(), counts = { ana: { username: 'ana_name', quizRounds: 5, quizPerfect: 1, quizWins: 3 }, ben: { username: 'ben_name', quizRounds: 4, quizPerfect: 0, quizWins: 2 } };
    const { unlocked } = A.syncQuiz(state, TRACKS, counts, { ts: FRIDAY });
    assert.deepStrictEqual(unlocked.map((u) => `${u.userId} ${u.achievement.key}`).sort(), ['ana flawless', 'ana quiz-champion', 'ana quiz-regular']);
    assert.deepStrictEqual(A.syncQuiz(state, TRACKS, counts, { ts: MONDAY }), { unlocked: [], changed: false });
    const rebuilt = A.rebuild(state, TRACKS, [], new Date(MONDAY).toISOString());
    assert.strictEqual(rebuilt.tracks.quiz.users.ana.quizRounds, 5);
    assert.deepStrictEqual(A.syncQuiz(rebuilt, TRACKS, counts, { ts: MONDAY }), { unlocked: [], changed: false });
    A.syncQuiz(rebuilt, TRACKS, {}, { ts: MONDAY });
    assert.strictEqual(rebuilt.tracks.quiz.users.ana.quizRounds, 0);
    assert.strictEqual(Object.keys(rebuilt.tracks.quiz.users.ana.unlocked).length, 3);
});
/** Two people each get a badge at the closing. */
async function twoBadges() {
    const w = await friday();
    for (const user of ['ana', 'ben']) await play(w, user, 5);
    w.now = MONDAY;
    return w;
}
test('new badges: a post in the feed that says where, and a private message with a thank-you, for each member', async () => {
    const w = await twoBadges();
    await w.quiz.tick();
    assert.deepStrictEqual(w.news(), ['ana', 'ben'].map((u) => `🏆 Achievement unlocked\n<@${u}>\n💯 **Flawless** — Had every answer of a quiz right\n-# in <#chat>`));
    for (const u of ['ana', 'ben']) assert.match(w.news(`dm-${u}`).join('|'), /^🏆 Achievement unlocked!\n💯 \*\*Flawless\*\* — [^|]*This was also posted in <#feed>\.\n\n💜 Thanks for playing!$/);
    const nonces = w.messages.map((m) => m.nonce);
    assert.strictEqual(new Set(nonces).size, nonces.length);
    await w.run(MONDAY + DAY);
    w.restart();
    await w.run(MONDAY + 2 * DAY);
    assert.deepStrictEqual([w.news().length, w.news('dm-ana').length, w.news('dm-ben').length], [2, 1, 1], 'and not again');
});
test('a badge is announced late rather than never: when the feed is down, or the bot is stopped before it got to it', async () => quietly(async () => {
    const w = await twoBadges();
    w.exists.delete('feed');
    await w.run(MONDAY + 5 * HOUR);
    assert.deepStrictEqual([w.results().length, w.state().news.length, w.badgesOf('ana').badges.length], [1, 2, 1], 'the result does not wait for it');
    w.restart();
    w.exists.add('feed');
    await w.run(MONDAY + 6 * HOUR);
    assert.deepStrictEqual([w.news().length, w.state().news.length], [2, 0]);
}));
test('the badges cannot be saved for a while: nothing is announced until they are, and then once, also after a restart', async () => quietly(async () => {
    for (const restart of [true, false]) {
        const w = await twoBadges();
        w.badgesFull = true;
        await w.run(MONDAY + 3 * HOUR);
        assert.deepStrictEqual([w.results().length, w.news().length, w.badgesOf('ana')], [1, 0, null]);
        assert.strictEqual(w.reports.filter((r) => /did not go through/.test(r.line)).length, 1);
        w.badgesFull = false;
        if (restart) w.restart();
        await w.run(MONDAY + 5 * HOUR);
        assert.deepStrictEqual([w.news().length, w.news('dm-ana').length, w.badgesOf('ana').badges], [2, 1, ['flawless']]);
    }
}));
test('no private message possible: the post is there, and the next member gets theirs. One that fails for other reasons waits behind the others, for a day', async () => quietly(async () => {
    for (const why of [[50007, 403], [undefined, 503]]) {
        const w = await twoBadges();
        w.refuses['dm-ana'] = why;
        await w.run(MONDAY + 2 * HOUR);
        assert.deepStrictEqual([w.news().length, w.news('dm-ana').length, w.news('dm-ben').length], [2, 0, 1], `${why}`);
        assert.strictEqual(w.state().news.length, why[0] ? 0 : 1, `${why}`);
        await w.run(MONDAY + 26 * HOUR);
        assert.deepStrictEqual([w.state().news, w.news().length], [[], 2]);
    }
}));
test('data/quiz.json gone or broken: nobody loses a count or a badge, and it stands in the log', async () => quietly(async () => {
    const w = await twoBadges();
    await w.quiz.tick();
    const before = w.badgeDisk;
    for (const disk of ['null', '{"open":{},"past":[]}']) {
        w.disk = disk;
        w.reports.length = 0;
        w.restart();
        await w.quiz.tick();
        assert.strictEqual(w.badgeDisk, before);
        assert.strictEqual(w.disk, disk, 'a broken file is still there to look at');
        assert.strictEqual(w.reports.length, 1);
        assert.match(w.reports[0].line, /❌ \*\*Quiz\*\* — `data\/quiz\.json` is gone[^]*2 people are back[^]*\*\*off\*\* until the owner types `!quiz on`/);
        assert.ok(w.quiz.isInUse(), 'and they still see them');
    }
    await w.say('on');
    assert.deepStrictEqual(w.state().players.ana, { name: 'ana_name', rounds: 1, perfect: 1, wins: 0 });
    w.reports.length = 0;
    w.restart();
    await w.quiz.tick();
    assert.strictEqual(w.reports.length, 0, 'once it is saved again, all is well');
    await w.run(FRIDAY + 7 * DAY, HOUR);
    await play(w, 'ana', 5);
    await w.run(MONDAY + 7 * DAY, HOUR);
    assert.deepStrictEqual(w.badgesOf('ana').counts, [2, 2, 0], 'and it goes on from there');
    const fresh = world();
    await fresh.quiz.tick();
    assert.strictEqual(fresh.reports.length, 0, 'a bot that never had a quiz has not lost one');
}));
// ── `!forget` ───────────────────────────────────────────────────────────────

/** The three steps of the command that are about the quiz: on the list, the desk of the quiz, and the file. */
async function forget(w, user) {
    w.notCounted.add(user);
    await w.quiz.removeMember(user);
    const next = Q.withoutMember(w.quiz.state(), user);
    return next === w.quiz.state() || w.quiz.replace(next);
}
const five = async (w) => { for (const [user, right] of [['ana', 5], ['ben', 5], ['cat', 4], ['dan', 4], ['eve', 1]]) await play(w, user, right); };

test('forgotten after a quiz: how many played, the places and the winners stay true, without a name', async () => {
    const w = await friday();
    await five(w);
    await w.run(MONDAY);
    assert.ok(await forget(w, 'ana'));
    const said = async () => words(await w.say(''));
    assert.ok(!/ana|undefined|null/.test(w.disk), w.disk);
    assert.match(await said(), /<@ben> and 1 more won with \*\*5 of 5\*\* right! 🎉\n-# 5 people played/);
    assert.ok((await said()).includes('🥇 **5 of 5:** <@ben> and 1 more\n🥉 **4 of 5:** <@cat>, <@dan>\n**5.** **1 of 5:** <@eve>'), await said());
    await forget(w, 'ben');
    assert.match(await said(), /\*\*2 people\*\* won with[^]*🥇 \*\*5 of 5:\*\* 2 people\n🥉/);
    await forget(w, 'eve');
    assert.match(await said(), /\n\*\*5\.\*\* \*\*1 of 5:\*\* 1 person\n/);
    assert.deepStrictEqual(Object.keys(w.state().players), ['cat', 'dan']);
    const alone = await friday();
    await play(alone, 'ana', 5);
    await alone.run(MONDAY);
    await forget(alone, 'ana');
    assert.match(words(await alone.say('')), /\*\*1 person\*\* won with \*\*5 of 5\*\*[^]*1 person played[^]*A win counts for the badge when/);
});
test('the ranking with somebody who is not named: never more names than fit, and nobody is lost from the count', () => {
    const many = Q.standings({ players: [...Array.from({ length: 100 }, (_, i) => ({ id: `u${i}`, name: 'x', right: 3, all: true })), { right: 3, all: true }, { right: 0, all: false }] });
    assert.deepStrictEqual(many.map((s) => [s.place, s.n, s.ids.length]), [[1, 101, 100], [102, 1, 0]]);
    const said = words({ components: Q.result({ url: 'u', closedAt: 1, questions: [], players: [...Array.from({ length: 100 }, (_, i) => ({ id: `u${i}`, right: 3 })), { right: 3 }] }).components });
    assert.match(said, new RegExp(`<@u${Q.NAMES_SHOWN - 1}> and ${101 - Q.NAMES_SHOWN} more$`, 'm'));
    assert.match(said, /\*\*101 people\*\* won with/);
});
test('forgotten in the middle of a quiz: the answers go, the post counts one less, and playing it again is up to them, but gives no badge', async () => {
    for (const back of [false, true]) {
        const w = await friday();
        await five(w);
        await w.quiz.tick();
        assert.ok(await forget(w, 'ana'));
        assert.ok(!w.disk.includes('ana'));
        await w.run(w.now + 2 * MINUTE, MINUTE);
        assert.match(words(w.posts()[0]), /4 people played so far/);
        w.seen.ana = null;
        assert.match(words(await w.press('ana', `qz:${w.round().id}:play`)), /Read this first/, 'as if for the first time');
        await play(w, 'ana', 5, { stop: 2 });
        if (back) w.notCounted.delete('ana');                                    // `!forget … back` in the middle of it
        await play(w, 'ana', 5);
        assert.ok(words(w.seen.ana).includes('You had 5 of 5 right'));
        w.restart();
        await w.run(MONDAY + HOUR);
        assert.match(words(w.results()[0]), /<@ben> and <@ana> won with[^]*5 people played/, 'what they do afterwards is shown like anybody\'s');
        assert.deepStrictEqual([Object.keys(w.state().players).sort(), w.badgesOf('ana'), w.news('dm-ana')], [['ben', 'cat', 'dan', 'eve'], null, []], `back: ${back}`);
        assert.strictEqual(w.state().players.ben.wins, 1, 'and the others win as before');
        w.now = FRIDAY + 7 * DAY;
        await w.quiz.tick();
        await play(w, 'ana', 5);
        await w.run(MONDAY + 7 * DAY);
        assert.deepStrictEqual(w.state().players.ana, back ? { name: 'ana_name', rounds: 1, perfect: 1, wins: 0 } : undefined, 'counted again from zero, or not at all');
        assert.deepStrictEqual(w.badgesOf('ana'), back ? { counts: [1, 1, 0], badges: ['flawless'] } : null);
    }
});
test('forgotten in the middle of a quiz: nobody else loses their win, when there were five and also when they play again and know the answers', async () => {
    for (const again of [false, true]) {
        const w = await friday();
        for (const [user, right] of [['ana', 4], ['ben', 3], ['cat', 3], ['dan', 1], ['eve', 0]]) await play(w, user, right);
        assert.ok(await forget(w, 'dan'));
        assert.ok(!w.disk.includes('dan'));
        if (again) await play(w, 'dan', 5);
        w.restart();
        await w.run(MONDAY + HOUR);
        const { players } = w.state(), result = words(w.results()[0]);
        assert.deepStrictEqual(['ana', 'ben', 'cat', 'eve'].map((user) => players[user].wins), [1, 0, 0, 0], `again: ${again}`);
        assert.strictEqual(players.dan, undefined);
        assert.match(result, again ? /<@dan> won with \*\*5 of 5\*\*/ : /<@ana> won with \*\*4 of 5\*\*/);
        for (const said of [result, words(await w.say(''))]) assert.ok(!said.includes('A win counts for the badge when'), 'it does count');
    }
    const three = await friday();
    for (const user of ['ana', 'ben', 'cat']) await play(three, user, 2);
    await forget(three, 'cat');
    await three.run(MONDAY);
    assert.ok(!/had it right/.test(words(three.results()[0])), 'with two of them left, that would show who picked what');
    assert.ok(words(three.results()[0]).includes('A win counts for the badge when'), 'three were too few before, too');
});
test('on the list, and the file was not cleaned: they still get no count and no badge, and nobody is told about them', async () => {
    const w = await friday();
    await five(w);
    w.notCounted.add('ana');
    await w.run(MONDAY + HOUR);
    assert.deepStrictEqual([w.state().players.ana, w.badgesOf('ana'), w.news('dm-ana'), w.news().length], [undefined, null, [], 1]);
    const old = await friday();                                                  // the counts are from before
    await five(old);
    old.exists.delete('feed');
    await quietly(() => old.run(MONDAY));
    old.exists.add('feed');
    old.notCounted.add('ana');
    old.badgeDisk = JSON.stringify({ ...A.emptyState(), rebuiltAt: '2026-12-22T00:00:00Z' });
    old.restart();
    await old.run(MONDAY + 2 * HOUR);
    assert.deepStrictEqual([old.badgesOf('ana'), old.news('dm-ana'), old.news('dm-ben').length, old.news().length, old.state().news], [null, [], 1, 1, []]);
});
test('forgotten at any step of the closing: nothing of theirs is saved afterwards, and nobody else loses anything', async () => quietly(async () => {
    let k = 0;
    for (let during = true; during;) {
        const w = await friday();
        await five(w);
        w.now = MONDAY;
        let left = ++k, forgetting = null;
        w.onStep = () => { if (--left === 0) forgetting = forget(w, 'ana'); };
        await w.quiz.tick();
        during = Boolean(forgetting);
        w.onStep = null;
        if (forgetting) {
            assert.ok(await forgetting, `step ${k}`);
            assert.ok(!w.disk.includes('ana'), `step ${k}: ${w.disk}`);
        }
        await w.run(MONDAY + 3 * HOUR, 5 * MINUTE);
        w.restart();
        await w.run(MONDAY + 6 * HOUR, 5 * MINUTE);
        if (during) assert.ok(!w.disk.includes('ana'), `step ${k}, later: ${w.disk}`);
        const { open, past, players, news } = w.state();
        assert.deepStrictEqual([open.length, past.length, w.results().length, news], [0, 1, 1, []], `step ${k}`);
        assert.deepStrictEqual([players.ben.rounds, players.cat.rounds, players.eve.rounds], [1, 1, 1], `step ${k}`);
        assert.deepStrictEqual([w.badgesOf('ben').badges, w.news('dm-ben').length, w.news().filter((m) => m.includes('<@ben>')).length], [['flawless'], 1, 1], `step ${k}`);
        assert.ok(w.news('dm-ana').length <= 1 && w.news().filter((m) => m.includes('<@ana>')).length <= 1, `step ${k}`);
    }
    assert.ok(k > 25, `only ${k} steps`);
}));
test('what is being said about them at that moment ends first, and nothing after it is said. The command does not wait for the badges of others', async () => {
    const w = await friday();
    await five(w);
    w.now = MONDAY;
    let forgetting = null, open;
    w.chatOpens = new Promise((resolve) => { open = resolve; });                 // the first private chat is Ben's, and it hangs
    w.onStep = (what) => { if (what === 'after send' && !forgetting && w.news().some((m) => m.includes('<@ana>'))) forgetting = forget(w, 'ana'); };
    const ticking = w.quiz.tick();
    while (!forgetting) await new Promise(setImmediate);
    assert.ok(await forgetting);
    assert.deepStrictEqual([w.news('dm-ana'), w.news('dm-ben'), w.disk.includes('ana')], [[], [], false]);
    open();
    await ticking;
    assert.deepStrictEqual([w.news('dm-ana'), w.news('dm-ben').length, w.news().length, w.state().news], [[], 1, 2, []], 'no private message for her, and Ben gets his');
});
test('…and the command waits for it: it is not done while her private message can still go out', async () => {
    const w = await friday();
    await five(w);
    w.now = MONDAY;
    let forgetting = null, open, done = false;
    w.chatOpens = new Promise((resolve) => { open = resolve; });                 // this time the first private chat is hers
    w.onStep = (what) => { if (what === 'open the private chat' && !forgetting) forgetting = forget(w, 'ana').then(() => { done = true; }); };
    const ticking = w.quiz.tick();
    for (let i = 0; i < 50; i++) await new Promise(setImmediate);
    assert.deepStrictEqual([w.news().length, Boolean(forgetting), done], [1, true, false]);
    open();
    await forgetting;
    await ticking;
    assert.deepStrictEqual([w.news('dm-ana'), w.news('dm-ben').length, w.disk.includes('ana')], [[], 1, false]);
});
test('forgotten while the bot looks whether an earlier try went through: it does not try again', async () => quietly(async () => {
    for (const refused of ['feed', 'dm-ana']) {
        const w = await friday();
        await five(w);
        w.refuses[refused] = [undefined, 503];
        await w.run(MONDAY);
        w.refuses = {};
        assert.ok(w.state().news.some((x) => x.userId === 'ana'), refused);
        let forgetting = null;
        w.onStep = (what) => { if (what === 'look' && !forgetting) forgetting = forget(w, 'ana'); };
        await w.run(MONDAY + HOUR);
        await forgetting;
        assert.ok(forgetting, refused);
        assert.deepStrictEqual([w.news('dm-ana'), w.news('dm-ben').length, w.news().filter((m) => m.includes('<@ana>')).length], [[], 1, refused === 'feed' ? 0 : 1], refused);
    }
}));
test('the result is on its way when the only player is forgotten: no result with nobody in it', async () => {
    const w = await friday();
    await play(w, 'ana', 3);
    w.now = MONDAY;
    let forgetting = null;
    w.onStep = (what) => { if (what === 'before edit' && !forgetting) forgetting = forget(w, 'ana'); };
    await w.quiz.tick();
    await forgetting;
    assert.deepStrictEqual([w.results().length, w.state().past.at(-1).players, w.state().open], [0, [], []]);
});
test('a file that cannot be saved: the command hears it, and the next try finishes it', async () => {
    const w = await friday();
    await five(w);
    w.saveWorks = false;
    assert.strictEqual(await forget(w, 'ana'), false);
    assert.ok(w.disk.includes('ana') && JSON.stringify(w.quiz.state()).includes('ana'), 'memory follows the disk');
    w.saveWorks = true;
    assert.ok(await forget(w, 'ana'));
    assert.ok(!w.disk.includes('ana') && !JSON.stringify(w.quiz.state()).includes('ana'));
});
test('somebody the quiz does not know: nothing is written, also when there never was a quiz', async () => {
    const w = world();
    let saves = 0;
    w.onStep = (what) => { if (what === 'before save') saves++; };
    assert.ok(await forget(w, 'zoe'));
    assert.deepStrictEqual([saves, w.disk], [0, 'null']);
});

test('only the quiz track counts the quiz, without a role, and no release has to be followed by a rebuild because of it', () => {
    assert.deepStrictEqual(Object.entries(TRACKS).filter(([, t]) => A.QUIZ_STATS.some((s) => (t.stats || []).includes(s))).map(([id]) => id), ['quiz']);
    const badges = A.resolveTrack('quiz', TRACKS.quiz);
    assert.strictEqual(badges.length, 3);
    assert.ok(badges.every((b) => !b.role && !b.tier));
    const before = A.emptyState();
    before.rebuiltAt = '2026-12-22T00:00:00Z';
    before.rebuiltTracks = Object.keys(TRACKS).filter((id) => id !== 'quiz');
    before.rebuiltStats = A.STATS.filter((s) => !A.QUIZ_STATS.includes(s));
    assert.deepStrictEqual(A.waitingForRebuild(before, TRACKS), []);
});

// ── The ping ────────────────────────────────────────────────────────────────

test('a new quiz pings the role and nobody else, and has the button beside Play. No edit pings, and both stay until it closes', async () => {
    const w = await friday({ pings: ringer() });
    const [post] = w.posts();
    assert.deepStrictEqual([post.body.allowed_mentions, w.pings.asked], [ONLY, ['quiz']]);
    assert.ok(words(post).endsWith(`\n${TAG_LINE}`), words(post));
    assert.deepStrictEqual([rows(post.body.components), hasButton(post.body)], [[[`qz:${w.round().id}:play`, BUTTON]], true]);
    assert.ok(!words(post).includes('notifications'), 'members cannot write there');
    await play(w, 'ana', 4); w.restart(); await w.run(FRIDAY + DAY, HOUR);
    assert.ok(post.edits > 0);
    assert.deepStrictEqual([post.body.allowed_mentions, words(post).endsWith(`\n${TAG_LINE}`), hasButton(post.body)], [{ parse: [] }, true, true]);
    await w.run(FRIDAY + 7 * DAY - HOUR, HOUR);
    assert.strictEqual(w.results().length, 1);
    assert.deepStrictEqual([words(post).includes('🔔'), rows(post.body.components)], [false, []], 'closed');
    for (const m of w.messages) assert.deepStrictEqual(m.body.allowed_mentions, { parse: [] });
    assert.deepStrictEqual(w.pings.asked, ['quiz']);
});
test('a test never pings and does not ask. Nobody has the role: only the button. Without a role everything is as it was', async () => {
    const w = world({ pings: ringer() });
    await w.say('test');
    const [post] = w.posts('lab');
    assert.deepStrictEqual([post.body.allowed_mentions, words(post).includes('🔔'), w.pings.asked, 'bell' in w.round(true), hasButton(post.body)], [{ parse: [] }, false, [], false, false]);
    const [hint] = (await friday({ pings: ringer({ role: null }) })).posts();
    assert.deepStrictEqual([hint.body.allowed_mentions, words(hint).includes('🔔'), hasButton(hint.body)], [{ parse: [] }, false, true]);
    const none = await friday({ pings: { bell: async () => null } }), before = await friday();
    const like = (x) => JSON.stringify([x.messages, x.state()]).replaceAll(x.round().id, 'ID');
    assert.strictEqual(like(none), like(before));
});
test('a quiz with a ping whose answer got lost is found by its button. One from before there were pings gets no line and no button', async () => {
    const w = world({ pings: ringer() });
    await w.say('on');
    w.now = FRIDAY;
    w.onStep = (what) => { if (what === 'after send' || what === 'look') throw new Error('socket hang up'); };
    await quietly(() => w.quiz.tick());
    w.onStep = null; w.now += 10 * MINUTE; w.restart(); await w.quiz.tick();
    assert.deepStrictEqual([w.posts().length, w.round().messageId, w.round().bell], [1, w.posts()[0].id, { role: '77' }]);

    const old = await friday();
    old.pings = ringer(); old.restart(); await play(old, 'ana', 4); await old.run(FRIDAY + DAY, HOUR);
    assert.ok(old.posts()[0].edits > 0 && !words(old.posts()[0]).includes('🔔') && !hasButton(old.posts()[0].body));
    await old.run(FRIDAY + 7 * DAY - HOUR, HOUR);
    assert.strictEqual(old.results().length, 1);
});

(async () => {
    process.exitCode = 1;                               // until all are through: when one waits for ever, node just ends
    let passed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.stack.split('\n').slice(0, 14).join('\n    ')}`); }
    }
    if (passed === tests.length) process.exitCode = 0;
    console.log(`\n${passed}/${tests.length} passed`);
})();
