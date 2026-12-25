'use strict';

// Tests for the hero vote. Run:
//   node xyian-bot-project/test/hero-vote.test.js
//
// `world()` is a small Discord plus a disk. restart() throws the running vote
// away and starts a new one from what was really saved, like a Railway redeploy.
const assert = require('assert');
const { MessagePayload } = require('discord.js');
const H = require('../lib/hero-vote');
const CONFIG = require('../lib/hero-vote-config');
const { buildDailyReset } = require('../lib/daily-reset');
const knowledge = require('../data/knowledge.json');
const { ringer, ONLY, POLL_LINE, POLL_HINT } = require('./fixtures/pings');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const T = (iso) => Date.parse(iso);
const HOUR = 3600e3, DAY = 24 * HOUR, MINUTE = 60e3;
const WEEKLY = { ...CONFIG, every: 'week' };
const TYPED_ON = T('2026-12-23T20:00:00Z'), JAN_1 = T('2027-01-01T18:00:00Z');   // 10 AM PST

function world({ at = TYPED_ON, cfg = CONFIG, pings = null } = {}) {
    const w = { pings, now: at, disk: '{}', messages: [], sends: 0, reports: [], votes: {}, final: true, dropResults: false, onSend: null, saveWorks: true, exists: new Set(['chat']) };
    let seq = 0;
    const gone = () => Object.assign(new Error('Unknown Message'), { code: 10008 });
    const raw = (m) => {
        const out = { id: m.id, author: { id: 'elder' }, embeds: m.embeds || [] };
        if (m.poll) {
            const counts = w.votes[m.poll.question.text.includes('PvP') ? 'pvp' : 'pve'] || {};
            out.poll = { question: m.poll.question, expiry: new Date(m.closesAt).toISOString() };
            if (!w.dropResults) out.poll.results = { is_finalized: w.final, answer_counts: m.poll.answers.map((a, i) => ({ id: i + 1, count: counts[a.text.split(' (')[0]] || 0 })).filter((a) => a.count) };
        }
        return out;
    };
    const channel = {
        guildId: 'g',
        async send(payload) {
            w.sends++;
            const known = w.messages.find((m) => m.nonce === payload.nonce && w.now - m.at < 3 * MINUTE);
            const m = known || { id: String((BigInt(H.idAt(w.now)) + BigInt(++seq))), at: w.now, closesAt: payload.poll && w.now + payload.poll.duration * HOUR, ...payload };
            if (w.onSend) w.onSend('before', payload);
            if (!known) w.messages.push(m);
            if (w.onSend) w.onSend('after', payload);
            return { id: m.id, poll: payload.poll ? { expiresTimestamp: m.closesAt } : null };
        },
        messages: { delete: async (id) => { const i = w.messages.findIndex((m) => m.id === id); if (i < 0) throw gone(); w.messages.splice(i, 1); } },
    };
    const only = (id) => { if (!w.exists.has(id)) throw Object.assign(new Error('Unknown Channel'), { code: 10003 }); };
    const client = {
        user: { id: 'elder' },
        channels: { fetch: async (id) => { only(id); return channel; } },
        rest: { async get(route, opts) {
            only(route.split('/')[2]);
            const id = /messages\/(\d+)$/.exec(route);
            if (!id) return w.messages.filter((m) => BigInt(m.id) > BigInt(opts.query.get('after'))).map(raw).slice(0, Number(opts.query.get('limit'))).reverse();
            const m = w.messages.find((x) => x.id === id[1]);
            if (!m) throw gone();
            return raw(m);
        } },
    };
    w.restart = (channelId = 'chat') => {
        w.vote = H.createHeroVote({ client, channelId, cfg, pings: w.pings, now: () => w.now, state: JSON.parse(w.disk),
            save: (s) => { if (w.saveWorks) w.disk = JSON.stringify(s); return w.saveWorks; }, report: async (t) => { w.reports.push(t); } });
        return w;
    };
    w.polls = () => w.messages.filter((m) => m.poll);
    w.results = () => w.messages.filter((m) => m.embeds).map((m) => m.embeds[0]);
    w.say = (text) => w.vote.command(text);
    /** Let time pass with the timer running, checking every `every`. */
    w.run = async (until, every = HOUR) => { while (w.now < until) { w.now = Math.min(until, w.now + every); await w.vote.tick(); } return w; };
    return w.restart();
}
/** A world where the owner turned it on in December and the January polls are open. */
async function january(options) {
    const w = world(options);
    await w.say('on');
    w.now = JAN_1;
    await w.vote.tick();
    return w;
}
const quietly = async (fn) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };
const text = (reply) => (typeof reply === 'string' ? reply : reply.embeds[0].description);

// ── The config ──────────────────────────────────────────────────────────────

test('both polls fit Discord: 10 answers of 55, a question of 300, 32 days, as discord.js really sends them', () => {
    for (const cfg of [CONFIG, WEEKLY]) for (const p of cfg.polls) {
        const payload = H.pollPayload(p, H.periodLabel('2027-09-27', cfg), H.ballot(p, cfg), cfg);
        const { body } = new MessagePayload({ client: { options: {} } }, payload).resolveBody();
        assert.ok(body.poll.answers.length >= 2 && body.poll.answers.length <= 10);
        assert.ok(body.poll.answers.every((a) => a.poll_media.text.length <= 55));
        assert.ok(body.poll.question.text.length <= 300);
        assert.ok(Number.isInteger(body.poll.duration) && body.poll.duration <= 32 * 24);
        assert.strictEqual(body.poll.allow_multiselect, false);
    }
});
test('rarities match what Arch AI says, and every hero in a poll is listed once', () => {
    for (const [name, rarity] of Object.entries(CONFIG.heroes)) {
        assert.strictEqual(rarity.toLowerCase(), knowledge.characters[name.toLowerCase().replace(/ /g, '_')].rarity, name);
    }
    for (const p of CONFIG.polls) {
        assert.strictEqual(new Set(p.heroes).size, p.heroes.length);
        assert.ok(p.heroes.every((h) => CONFIG.heroes[h]), p.id);
    }
});
test('a vote is over before the next one is due, and a late start cannot reach the next one', () => {
    const days = CONFIG.every === 'week' ? 7 : 28;
    assert.ok(CONFIG.openDays <= days && CONFIG.catchUpDays < days);
});

// ── When ────────────────────────────────────────────────────────────────────

test('10 AM Pacific in winter, in summer and on the days the clock changes', () => {
    assert.strictEqual(H.pacificTime('2027-01-01', 10), T('2027-01-01T18:00:00Z'));
    assert.strictEqual(H.pacificTime('2027-07-01', 10), T('2027-07-01T17:00:00Z'));
    assert.strictEqual(H.pacificTime('2026-11-01', 10), T('2026-11-01T18:00:00Z'), 'back to PST that night');
    assert.strictEqual(H.pacificTime('2027-03-14', 10), T('2027-03-14T17:00:00Z'), 'to PDT that night');
});
test('monthly is the 1st, weekly is Monday', () => {
    assert.deepStrictEqual(H.scheduled(T('2026-12-23T20:00:00Z'), 1, CONFIG), { period: '2027-01-01', at: JAN_1 });
    assert.strictEqual(H.scheduled(JAN_1 - 1, -1, CONFIG).period, '2026-12-01');
    assert.strictEqual(H.scheduled(JAN_1, -1, CONFIG).period, '2027-01-01');
    assert.deepStrictEqual(H.scheduled(T('2026-12-23T20:00:00Z'), 1, WEEKLY), { period: '2026-12-28', at: T('2026-12-28T18:00:00Z') });
    assert.strictEqual(H.periodLabel('2027-01-01', CONFIG), 'January 2027');
    assert.strictEqual(H.periodLabel('2027-01-04', WEEKLY), 'week of January 4, 2027');
});

// ── Off until the owner says so ─────────────────────────────────────────────

test('nothing is posted before it is turned on, not even by hand, and a lost state file means off', async () => {
    const w = world();
    await w.run(T('2027-03-05T00:00:00Z'));
    assert.match(await w.say('start'), /is off/);
    assert.match(await w.say('preview'), /nothing is posted/);
    await w.say('');
    assert.strictEqual(w.sends, 0);
});
test('turning it on posts nothing by itself: the first vote is the next 1st at 10 AM', async () => {
    const w = world();
    assert.match(await w.say('on'), new RegExp(`goes out <t:${JAN_1 / 1000}:F>`));
    await w.run(JAN_1 - MINUTE);
    assert.strictEqual(w.sends, 0);
    await w.run(JAN_1);
    assert.strictEqual(w.polls().length, 2);
});
test('turned on just after a start, it waits for the next one instead of catching up', async () => {
    const w = world({ at: T('2027-01-02T20:00:00Z') });
    await w.say('on');
    await w.run(T('2027-01-31T00:00:00Z'));
    assert.strictEqual(w.sends, 0);
    await w.run(T('2027-02-01T18:00:00Z'));
    assert.match(w.polls()[0].poll.question.text, /^February 2027/);
});
test('only the owner turns it on or off, admins do the rest, everyone may look', () => {
    const { vote } = world();
    assert.deepStrictEqual(['on', ' OFF ', 'preview', 'start', 'cancel', '', 'wukong', 'constructor'].map(vote.needs), ['owner', 'owner', 'admin', 'admin', 'admin', null, null, null]);
});

// ── Restarts and double posts ───────────────────────────────────────────────

test('a whole month with a restart every hour: two polls, one ranking', async () => {
    const w = await january();
    for (let i = 0; i < 29 * 24; i++) { w.restart(); await w.run(w.now + HOUR); }
    assert.strictEqual(w.polls().length, 2);
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(w.sends, 3);
});
for (const [when, sentBefore] of [['before the first poll reached Discord', 0], ['after the first poll, before it was saved', 1], ['after the second poll, before it was saved', 2]]) {
    test(`stopped ${when}: the next start finishes the job without a repeat`, async () => {
        const w = world();
        await w.say('on');
        w.now = JAN_1;
        let kill = false;
        w.onSend = (phase) => { kill = sentBefore === 0 ? phase === 'before' : phase === 'after' && w.messages.length === sentBefore; if (kill) { w.saveWorks = false; throw new Error('SIGKILL'); } };
        await quietly(() => w.vote.tick());
        assert.strictEqual(w.messages.length, sentBefore);
        w.onSend = null; w.saveWorks = true;
        w.now += 40 * MINUTE;                     // long after Discord forgot the nonce
        w.restart();
        await w.run(w.now + 2 * HOUR);
        assert.deepStrictEqual(w.polls().map((m) => m.poll.question.text.includes('PvP')), [true, false]);
        await w.run(JAN_1 + 8 * DAY);
        assert.strictEqual(w.results().length, 1);
    });
}
test('stopped after the ranking was sent but before it was saved: it is not sent again', async () => {
    const w = await january();
    await w.run(JAN_1 + 7 * DAY - MINUTE);
    w.onSend = (phase) => { if (phase === 'after') { w.saveWorks = false; throw new Error('SIGKILL'); } };
    w.now = JAN_1 + 7 * DAY;
    await quietly(() => w.vote.tick());
    w.onSend = null; w.saveWorks = true;
    w.now += DAY;
    w.restart();
    await w.run(w.now + DAY);
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(JSON.parse(w.disk).open, null);
});
test('when the state cannot be saved nothing is sent, because it could not be remembered', async () => {
    const w = world();
    await w.say('on');
    w.now = JAN_1; w.saveWorks = false;
    await quietly(() => w.run(JAN_1 + DAY));
    assert.strictEqual(w.sends, 0);
    w.saveWorks = true;
    await w.run(w.now + 2 * HOUR);
    assert.strictEqual(w.polls().length, 2);
});
test('Discord being down is retried, slower each time, and reported once', async () => {
    const w = world();
    await w.say('on');
    w.now = JAN_1 - MINUTE;
    w.onSend = () => { throw new Error('503'); };
    await quietly(() => w.run(JAN_1 + 6 * HOUR, MINUTE));
    assert.ok(w.sends > 4 && w.sends < 12, `${w.sends} tries in 6 hours`);
    assert.strictEqual(w.reports.length, 1);
    w.onSend = null;
    await w.run(w.now + 2 * HOUR);
    assert.strictEqual(w.polls().length, 2);
});
test('a command and the timer at the same moment make one vote', async () => {
    const w = world();
    await w.say('on');
    w.now = JAN_1 + MINUTE;                       // so the two differ in id, and Discord's nonce check cannot hide a double
    await Promise.all([w.vote.tick(), w.say('start'), w.vote.tick(), w.say('start')]);
    assert.strictEqual(w.polls().length, 2);
});

// ── Missed times ────────────────────────────────────────────────────────────

test('missed start: down on the 1st, it posts when it is back and stays open for the full 7 days', async () => {
    const w = world();
    await w.say('on');
    w.now = T('2027-01-03T12:00:00Z');
    w.restart();
    await w.vote.tick();
    assert.match(w.polls()[0].poll.question.text, /^January 2027/);
    assert.strictEqual(JSON.parse(w.disk).open.polls.pvp.closesAt, w.now + 7 * DAY);
});
test('missed start by too long: that month is skipped and the next one is on time', async () => {
    const w = world();
    await w.say('on');
    w.now = T('2027-01-09T12:00:00Z');
    w.restart();
    await w.run(T('2027-02-01T17:59:00Z'));
    assert.strictEqual(w.sends, 0);
    await w.run(T('2027-02-01T18:00:00Z'));
    assert.strictEqual(w.polls().length, 2);
});
test('missed close: down when the polls closed, the ranking is posted two weeks later', async () => {
    const w = await january();
    w.votes = { pvp: { Wukong: 6 }, pve: { Thor: 5 } };
    w.now = JAN_1 + 21 * DAY;
    w.restart();
    await w.vote.tick();
    assert.match(w.results()[0].description, /🥇 \*\*Wukong\*\* \(Legendary\): 6 votes/);
    assert.strictEqual(w.polls().length, 2);
});

// ── Counting ────────────────────────────────────────────────────────────────

test('the ranking waits for the exact count, and takes the count there is after an hour', async () => {
    const w = await january();
    w.votes = { pvp: { Wukong: 6 }, pve: { Thor: 6 } }; w.final = false;
    await w.run(JAN_1 + 7 * DAY + 59 * MINUTE, 59 * MINUTE);
    assert.strictEqual(w.results().length, 0);
    await w.run(w.now + 2 * MINUTE, MINUTE);
    assert.strictEqual(w.results().length, 1);
});
test('results that Discord leaves out are unknown, not zero votes', async () => {
    const w = await january();
    w.votes = { pvp: { Wukong: 6 }, pve: { Thor: 6 } }; w.dropResults = true;
    await quietly(() => w.run(JAN_1 + 8 * DAY));
    assert.strictEqual(w.results().length, 0);
    w.dropResults = false;
    await w.run(w.now + 2 * HOUR);
    assert.match(w.results()[0].description, /\*\*Wukong\*\*/);
});
test('ties share a place, the next place is skipped, and heroes without votes are not ranked', () => {
    const rows = H.rank([['Thor', 3], ['Cleo', 5], ['Otta', 5], ['Loki', 0], ['Helix', 1], ['Phynx', 3]].map(([name, votes]) => ({ name, votes })));
    assert.deepStrictEqual(rows.map((r) => [r.name, r.place]), [['Cleo', 1], ['Otta', 1], ['Phynx', 3], ['Thor', 3], ['Helix', 5], ['Loki', null]]);
});
test('ties and few votes in the message itself', async () => {
    const w = await january();
    w.votes = { pvp: { Wukong: 3, Thor: 3, Cleo: 1 }, pve: { Wukong: 4 } };
    await w.run(JAN_1 + 7 * DAY);
    const [{ title, description }] = w.results();
    assert.strictEqual(title, '🗳️ Hero vote results: January 2027');
    assert.ok(description.startsWith([
        '**Best hero for PvP** · 7 votes',
        '🥇 **Thor** (Legendary): 3 votes (tie)',
        '🥇 **Wukong** (Legendary): 3 votes (tie)',
        '🥉 **Cleo** (Legendary): 1 vote',
        'No votes: Artemis, Demon King Atreus, Gilgamesh, Helix, Loki, Otta, Phynx',
        '',
        '**Best hero for PvE** · 4 votes',
        'Not enough votes for a ranking. It takes at least 5.',
    ].join('\n')), description);
});
test('nobody voted: it says so instead of naming a winner', async () => {
    const w = await january();
    await w.run(JAN_1 + 7 * DAY);
    assert.strictEqual(w.results()[0].description.match(/· 0 votes\nNot enough votes/g).length, 2);
    assert.doesNotMatch(w.results()[0].description, /🥇/);
});
test('the change is against the last real ranking, and a month without enough votes does not count as one', async () => {
    const w = await january();
    w.votes = { pvp: { Wukong: 6, Thor: 4, Otta: 2, Cleo: 1 } };
    await w.run(T('2027-02-01T18:00:00Z'));
    w.votes = { pvp: { Cleo: 2 } };
    await w.run(T('2027-03-01T18:00:00Z'));
    w.votes = { pvp: { Thor: 7, Wukong: 5, Otta: 3, Loki: 1 } };
    await w.run(T('2027-03-09T18:00:00Z'));
    assert.strictEqual(w.results().length, 3);
    assert.ok(w.results()[2].description.startsWith([
        '**Best hero for PvP** · 16 votes · compared with January 2027',
        '🥇 **Thor** (Legendary): 7 votes · up 1',
        '🥈 **Wukong** (Legendary): 5 votes · down 1',
        '🥉 **Otta** (Legendary): 3 votes · same place',
        '**4.** **Loki** (Epic): 1 vote · new in the ranking',
    ].join('\n')), w.results()[2].description);
});
test('a poll removed by hand has no result, and with both gone nothing is posted', async () => {
    const one = await january();
    one.votes = { pve: { Thor: 9 } };
    one.messages.shift();
    await one.run(JAN_1 + 7 * DAY);
    assert.match(one.results()[0].description, /\*\*Best hero for PvP\*\*\nNo result: the poll was removed\.\n\n\*\*Best hero for PvE\*\* · 9 votes/);
    const both = await january();
    both.messages.length = 0;
    await both.run(JAN_1 + 8 * DAY);
    assert.strictEqual(both.messages.length, 0);
    assert.match(both.reports.at(-1), /polls were removed/);
});
test('ties below third place are not written as a Markdown list, which Discord would number 4, 5, 6', async () => {
    const w = await january();
    w.votes = { pvp: { Wukong: 4, Thor: 3, Otta: 2, Cleo: 1, Loki: 1, Phynx: 1 } };
    await w.run(JAN_1 + 7 * DAY);
    const { description } = w.results()[0];
    assert.doesNotMatch(description, /^\s*(\d+[.)]|[-*+])\s/m);
    assert.strictEqual(description.match(/^\*\*4\.\*\* .*: 1 vote \(tie\)$/gm).length, 3, description);
});
test('changing the hero list while a vote is open does not mix up its votes', async () => {
    const cfg = structuredClone(CONFIG);
    const w = await january({ cfg });
    w.votes = { pvp: { Wukong: 9 } };
    cfg.polls[0].heroes = ['Alex', 'Hela', 'Mymu'];
    w.restart();
    await w.run(JAN_1 + 7 * DAY);
    assert.match(w.results()[0].description, /🥇 \*\*Wukong\*\* \(Legendary\): 9 votes/);
});

test('moving the vote to another channel does not lose the one that is open', async () => {
    const w = await january();
    w.votes = { pvp: { Wukong: 9 } };
    w.restart('another-channel');
    await w.run(JAN_1 + 7 * DAY);
    assert.match(w.results()[0].description, /🥇 \*\*Wukong\*\*/);
});

// ── Commands ────────────────────────────────────────────────────────────────

test('!herovote shows the open vote with links, then the last result with the next date', async () => {
    const w = world();
    assert.match(text(await w.say('')), /no vote yet\.$/);
    await w.say('on');
    assert.match(text(await w.say('')), new RegExp(`The first one starts <t:${JAN_1 / 1000}:F>`));
    await w.run(JAN_1);
    const open = text(await w.say(''));
    for (const m of w.polls()) assert.ok(open.includes(`https://discord.com/channels/g/chat/${m.id}`));
    assert.match(open, new RegExp(`closes <t:${(JAN_1 + 7 * DAY) / 1000}:R>`));
    w.votes = { pvp: { Wukong: 6 } };
    await w.run(JAN_1 + 7 * DAY);
    assert.match(text(await w.say('')), new RegExp(`Wukong[^]*The next vote starts <t:${T('2027-02-01T18:00:00Z') / 1000}:F>`));
});
test('started by hand on 28 December it is the January vote, so 1 January does not bring a second one', async () => {
    const w = world({ at: T('2026-12-28T20:00:00Z') });
    await w.say('on');
    assert.match(await w.say('start'), /January 2027 vote is open/);
    await w.run(T('2027-02-01T17:00:00Z'));
    assert.strictEqual(w.polls().length, 2);
    await w.run(T('2027-02-01T18:00:00Z'));
    assert.strictEqual(w.polls().length, 4);
});
test('started by hand on 23 December it is over in December, and 1 January goes ahead', async () => {
    const w = world();
    await w.say('on');
    assert.match(await w.say('start'), /December 2026 vote is open/);
    await w.run(JAN_1);
    assert.strictEqual(w.polls().length, 4);
});
test('cancel removes the polls, does not repost them, and a new vote can be started right away', async () => {
    const w = await january();
    assert.match(await w.say('cancel'), new RegExp(`removed, without a result\\. The next one goes out <t:${T('2027-02-01T18:00:00Z') / 1000}:F>`));
    await w.run(JAN_1 + 2 * MINUTE, MINUTE);
    assert.strictEqual(w.messages.length, 0);
    await w.say('start');
    assert.strictEqual(w.polls().length, 2);
});
test('a vote tried out on 28 December and cancelled does not use up the one of 1 January', async () => {
    const w = world({ at: T('2026-12-28T20:00:00Z') });
    await w.say('on');
    await w.say('start');
    w.now += MINUTE;
    assert.match(await w.say('cancel'), new RegExp(`The next one goes out <t:${JAN_1 / 1000}:F>`));
    await w.run(JAN_1 - MINUTE);
    assert.strictEqual(w.messages.length, 0);
    await w.run(T('2027-01-31T00:00:00Z'));
    assert.strictEqual(w.polls().length, 2);
});
test('the same when it could not be posted and the vote was turned off and on again', async () => {
    const w = world({ at: T('2026-12-28T20:00:00Z') });
    await w.say('on');
    w.onSend = () => { throw new Error('Missing Permissions'); };
    await quietly(() => w.say('start'));
    w.onSend = null;
    await w.say('off');
    assert.match(await w.say('on'), new RegExp(`goes out <t:${JAN_1 / 1000}:F>`));
    await w.run(JAN_1);
    assert.strictEqual(w.polls().length, 2);
});
test('started on 28 December and cancelled on 2 January, it did stand in for 1 January: nothing is reposted', async () => {
    const w = world({ at: T('2026-12-28T20:00:00Z') });
    await w.say('on');
    await w.say('start');
    await w.run(T('2027-01-02T18:00:00Z'));
    assert.match(await w.say('cancel'), new RegExp(`goes out <t:${T('2027-02-01T18:00:00Z') / 1000}:F>`));
    await w.run(T('2027-01-31T00:00:00Z'));
    assert.strictEqual(w.messages.length, 0);
});
for (const how of ['cancel', 'waiting for the close']) {
    test(`the channel is deleted while a vote is open: ${how} ends it, and the next vote goes to the new channel`, async () => {
        const w = await january();
        w.now = JAN_1 + DAY;
        w.messages.length = 0; w.exists = new Set(['new-channel']);
        w.restart('new-channel');
        if (how === 'cancel') assert.match(await quietly(() => w.say('cancel')), /January 2027 vote is removed/);
        await quietly(() => w.run(T('2027-01-31T00:00:00Z')));
        assert.strictEqual(JSON.parse(w.disk).open, null);
        assert.strictEqual(w.messages.length, 0);
        await quietly(() => w.run(T('2027-02-01T18:00:00Z')));
        assert.strictEqual(w.polls().length, 2);
        assert.match(w.polls()[0].poll.question.text, /^February 2027/);
    });
}
test('turned off while a vote is open: that one still gets its ranking, and no new one comes', async () => {
    const w = await january();
    assert.match(await w.say('off'), /January 2027 vote stays open/);
    await w.run(T('2027-04-01T00:00:00Z'));
    assert.strictEqual(w.polls().length, 2);
    assert.strictEqual(w.results().length, 1);
});
test('turned off while it could not post: it stops trying', async () => {
    const w = world();
    await w.say('on');
    w.now = JAN_1;
    w.onSend = () => { throw new Error('Missing Permissions'); };
    await quietly(() => w.vote.tick());
    await w.say('off');
    w.onSend = null;
    await w.run(JAN_1 + 10 * DAY);
    assert.strictEqual(w.messages.length, 0);
});

// ── The line in the daily reset ─────────────────────────────────────────────

/** Run until `until`; the game days ('YYYY-MM-DD', UTC) whose reset post mentions the vote. */
async function reminded(w, until) {
    const days = [];
    for (let reset = Math.ceil(w.now / DAY) * DAY; reset <= until; reset += DAY) {
        await w.run(reset, 10 * MINUTE);
        const before = w.disk;
        if (buildDailyReset({ now: w.now, knowledge: {}, events: [], vote: w.vote.openVote() }).description.includes('Hero vote')) days.push(new Date(reset).toISOString().slice(0, 10));
        assert.strictEqual(w.disk, before, 'asking changes nothing');
    }
    return days;
}
test('the reset mentions the vote from the first post after it opens to the last one that is gone before it closes', async () => {
    const w = world();
    await w.say('on');
    assert.deepStrictEqual(await reminded(w, T('2027-01-31T00:00:00Z')), ['2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07']);
});
test('a vote that is cancelled, not posted yet or closed but not counted is not mentioned', async () => {
    const w = await january();
    assert.deepStrictEqual(w.vote.openVote(), { closesAt: JAN_1 + 7 * DAY, channelId: 'chat', polls: ['PvP', 'PvE'] });
    w.now = JAN_1 + 7 * DAY;
    assert.strictEqual(w.vote.openVote(), null, 'closed, ranking not posted yet');
    w.now = JAN_1 + DAY;
    await w.say('cancel');
    assert.strictEqual(w.vote.openVote(), null, 'cancelled');
    const stuck = world();
    await stuck.say('on');
    stuck.now = JAN_1;
    stuck.onSend = () => { throw new Error('503'); };
    await quietly(() => stuck.vote.tick());
    assert.strictEqual(stuck.vote.openVote(), null, 'not posted');
});
test('weekly: mentioned every day except the Monday it closes', async () => {
    const w = world({ cfg: WEEKLY });
    await w.say('on');
    const days = await reminded(w, T('2027-01-19T00:00:00Z'));
    const expected = [];
    for (let d = T('2026-12-29T00:00:00Z'); d <= T('2027-01-19T00:00:00Z'); d += DAY) if (new Date(d).getUTCDay() !== 1) expected.push(new Date(d).toISOString().slice(0, 10));
    assert.deepStrictEqual(days, expected);
});

// ── Weekly ──────────────────────────────────────────────────────────────────

test('weekly with 7 days open: every Monday the ranking comes first, then the new polls', async () => {
    const w = world({ cfg: WEEKLY });
    await w.say('on');
    await w.run(T('2027-01-19T00:00:00Z'), MINUTE * 10);
    assert.deepStrictEqual(w.messages.map((m) => (m.poll ? 'poll' : 'ranking')), ['poll', 'poll', 'ranking', 'poll', 'poll', 'ranking', 'poll', 'poll', 'ranking', 'poll', 'poll']);
    assert.match(w.polls().at(-1).poll.question.text, /^Week of January 18, 2027: /);
});

// ── The ping ────────────────────────────────────────────────────────────────

test('one ping for both polls, above the first one. The ranking and a preview ping nobody', async () => {
    const w = await january({ pings: ringer() });
    const [first, second] = w.polls();
    assert.strictEqual(first.content, `🗳️ **Hero vote: January 2027.** One pick in each poll.\n${POLL_LINE}`);
    assert.deepStrictEqual([first.allowedMentions, second.content, second.allowedMentions, w.pings.asked], [ONLY, undefined, { parse: [] }, ['vote']]);
    await w.say('preview');
    await w.run(JAN_1 + 8 * DAY);
    assert.deepStrictEqual([w.messages.length, w.messages[2].allowedMentions, w.pings.asked.length], [3, { parse: [] }, 1]);
});
test('nobody has the role: how to get it, without a ping. Without a role the polls are as they were', async () => {
    const hint = (await january({ pings: ringer({ role: null }) })).polls()[0];
    assert.deepStrictEqual([hint.content.split('\n')[1], hint.allowedMentions], [POLL_HINT, { parse: [] }]);
    const sent = (w) => w.messages.map(({ id, ...m }) => m);
    assert.deepStrictEqual(sent(await january({ pings: { bell: async () => null } })), sent(await january()));
    assert.ok(!('content' in (await january()).polls()[0]));
    assert.deepStrictEqual(sent(await january({ pings: ringer({ role: null, command: '`/notifications`' }) })), sent(await january()), 'nobody to ping, and no command yet: nothing to say');
});
test('nobody can change the line above the poll later, so it is still true when the vote is over', async () => {
    const w = await january({ pings: ringer() }), [first] = w.polls();
    await w.run(JAN_1 + 8 * DAY);
    assert.strictEqual(w.messages.length, 3, 'the ranking is there');
    assert.doesNotMatch(first.content, /\b(open|now|today|please|until|closes)\b/i, first.content);
    const say = (label, cfg) => H.announcement({ pollLine: 'x', allowedMentions: {} }, label, cfg).content.split('\n')[0];
    assert.deepStrictEqual([say('week of January 4, 2027', CONFIG), say('January 2027', { polls: [1] })], ['🗳️ **Hero vote: week of January 4, 2027.** One pick in each poll.', '🗳️ **Hero vote: January 2027.** One pick each.']);
});
test('a lost answer: the poll with the ping is found by its question, and pings once', async () => {
    const w = world({ pings: ringer() });
    await w.say('on');
    w.now = JAN_1;
    w.onSend = (phase) => { if (phase === 'after') throw new Error('socket hang up'); };
    await quietly(() => w.vote.tick());
    w.onSend = null; w.now += 40 * MINUTE; w.restart();
    await w.run(w.now + 2 * HOUR);
    assert.deepStrictEqual([w.polls().length, w.polls().filter((m) => m.content).length], [2, 1]);
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.stack}`); }
    }
    console.log(failed ? `\n${failed} FAILED` : `\nAll ${tests.length} passed`);
    process.exitCode = failed ? 1 : 0;
})();
