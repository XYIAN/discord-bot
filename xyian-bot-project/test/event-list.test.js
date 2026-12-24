'use strict';

// Tests for the game's events in Discord's event list. Run:
//   node xyian-bot-project/test/event-list.test.js
//
// `world()` is a small Discord plus a disk. The requests go through the REAL library (discord.js, with its own repeats)
// and only the last step, the network, is ours. This Discord refuses what the real one is documented to refuse, and
// starts and ends events by itself. restart() throws the running list away and starts a new one from what was saved.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Client, SnowflakeUtil } = require('discord.js');
const home = require('../lib/home-server');
const R = require('../lib/event-list');
const { createEventList, SETTLE_MS, LOOK_AGAIN_MS } = require('../lib/event-list-desk');
const { EVENTS } = require('../lib/event-calendar');
const intake = require('../lib/arch-ai-intake');
const forget = require('../lib/forget-member');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const T = (iso) => Date.parse(iso);
const MINUTE = 60e3, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const ELDER = '7'.repeat(18), PERSON = '6'.repeat(18);
const TYPED_ON = T('2027-03-01T15:00:00Z');
const entry = (over = {}) => ({ name: 'Test Event', start: '2027-03-10', end: null, why: 'it matters.', ...over });
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const EVE = T('2026-12-24T06:00:00Z');
/** The calendar as it was on 24 December 2026. Old entries get deleted from the real one, and these tests must not notice. */
const DECEMBER = [
    entry({ name: '2nd Anniversary Celebration', start: '2026-12-12', end: '2027-01-08' }),
    ...['Hero Arena', 'Guild Raid'].map((name) => entry({ name, start: '2026-12-19' })),
    ...['Treasure Rush', 'Calamity Rift', 'Guild Bounty', 'Carnival Tasks phase 2'].map((name) => entry({ name, start: '2026-12-26', why: `all about ${name}.` })),
    entry({ name: 'Guild Expedition Season 6', start: '2026-12-28' }),
    ...Array.from({ length: 12 }, (_, i) => entry({ name: 'Guild Expedition sign-up', start: day(T('2026-12-28') + i * 7 * DAY), end: day(T('2026-12-29') + i * 7 * DAY), round: i + 1 })),
    entry({ name: 'New Island Treasure Hunt rewards', start: '2027-01-02', told: 'always' }),
    ...['Contract Mystling', 'Ghost Trail', 'Carnival Tasks phase 3'].map((name) => entry({ name, start: '2027-01-02' })),
];

function world({ at = TYPED_ON, events = [entry()], cfg = R.CONFIG } = {}) {
    const w = { now: at, events, cfg, disk: '{}', list: [], requests: [], reports: [], allowed: true, saveWorks: true, onRequest: null, slowToClose: 0, life: 0 };
    let seq = 0;
    const json = (status, body) => (status === 204 ? new Response(null, { status }) : new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
    const no = (code, message, status = 400) => json(status, { code, message });
    /** Discord starts and ends such an event by itself. */
    const settle = () => { for (const e of w.list) {
        if (e.status === 1 && T(e.scheduled_start_time) <= w.now) e.status = 2;
        if (e.status === 2 && T(e.scheduled_end_time) + w.slowToClose <= w.now) e.status = 3;
    } };
    const wrong = (e, sent) => {
        if (!e.name || e.name.length > 100) return 'name: 1 to 100';
        if ((e.description || '').length > 1000) return 'description: up to 1000';
        if (e.entity_type === 3 && !(e.entity_metadata && e.entity_metadata.location && e.entity_metadata.location.length <= 100)) return 'location is missing';
        if (e.entity_type === 3 && !e.scheduled_end_time) return 'an external event needs an end';
        if ('scheduled_start_time' in sent && (e.status === 2 || T(e.scheduled_start_time) <= w.now)) return 'cannot schedule an event in the past';
        if (e.scheduled_end_time && T(e.scheduled_end_time) <= T(e.scheduled_start_time)) return 'the end is before the start';
        return null;
    };
    const answer = (method, id, body) => {
        settle();
        const open = w.list.filter((e) => e.status < 3);
        if (method === 'GET') return json(200, open.map((e) => ({ ...e, user_count: 4 })));
        if (!w.allowed) return no(50013, 'Missing Permissions', 403);
        if (method === 'POST') {
            const e = { id: String(SnowflakeUtil.generate({ timestamp: w.now }) + BigInt(++seq)), guild_id: home.id, creator_id: ELDER, status: 1, ...body };
            const why = wrong(e, body) || (e.privacy_level !== 2 && 'privacy_level');
            if (why) return no(50035, `Invalid Form Body: ${why}`);
            if (open.length >= 100) return no(30038, 'Maximum number of uncompleted guild scheduled events reached (100)');
            w.list.push(e);
            return json(200, e);
        }
        const e = w.list.find((x) => x.id === id);
        if (!e) return no(10070, 'Unknown Guild Scheduled Event', 404);
        if (method === 'DELETE') { w.list.splice(w.list.indexOf(e), 1); return json(204); }
        if (e.status > 2) return no(180000, 'Cannot update a finished event');
        const why = wrong({ ...e, ...body }, body);
        if (why) return no(50035, `Invalid Form Body: ${why}`);
        Object.assign(e, body);
        return json(200, e);
    };
    async function makeRequest(url, init) {
        if (this.life !== w.life) return new Promise(() => {});           // sent by a bot that is gone already
        const method = init.method.toUpperCase(), [, id] = /scheduled-events\/(\d+)/.exec(url) || [];
        assert.ok(url.includes(`/guilds/${home.id}/scheduled-events`), `only our server: ${url}`);
        const request = { method, id, body: init.body ? JSON.parse(init.body) : null };
        w.requests.push(request);
        if (w.onRequest) await w.onRequest('before', request);
        const response = answer(method, id, request.body);
        if (w.onRequest) await w.onRequest('after', request);
        return response;
    }
    w.restart = () => {
        const client = new Client({ intents: [], rest: { makeRequest: makeRequest.bind({ life: ++w.life }) } });
        client.token = 'test';
        client.rest.setToken('test');
        client.user = { id: ELDER };
        client.guilds.cache.set(home.id, { id: home.id, members: { me: { permissions: { has: (p) => { assert.strictEqual(p, 'CreateEvents'); return w.allowed; } } } } });
        w.client = client;
        w.desk = createEventList({ client, cfg: w.cfg, events: w.events, now: () => w.now, state: JSON.parse(w.disk),
            save: (s) => { if (w.saveWorks) w.disk = JSON.stringify(s); return w.saveWorks; }, report: async (t) => { w.reports.push(t); } });
        return w;
    };
    /** A second bot that runs at the same time, with its own copy of the state. */
    w.twin = () => createEventList({ client: w.client, cfg: w.cfg, events: w.events, now: () => w.now, state: JSON.parse(w.disk), save: () => true, report: async (t) => { w.reports.push(t); } });
    w.say = async (text) => { const reply = await w.desk.command(text); await w.desk.idle(); return typeof reply === 'string' ? reply : reply.embeds[0].description; };
    w.tick = async () => { await w.desk.tick(); return w; };
    /** Let time pass with the timer running. */
    w.run = async (until, every = HOUR) => { while (w.now < until) { w.now = Math.min(until, w.now + every); await w.desk.tick(); if (w.each) w.each(); } return w; };
    /** The calendar changed, so a release: the bot starts again with it. */
    w.release = async (events) => { w.events = events; w.restart(); await w.desk.tick(); return w; };
    w.byHand = (over) => { const e = { id: String(SnowflakeUtil.generate({ timestamp: w.now }) + BigInt(++seq)), guild_id: home.id, creator_id: PERSON, status: 1, entity_type: 3, name: 'Movie night', description: 'Bring snacks',
        entity_metadata: { location: 'Our voice chat' }, scheduled_start_time: new Date(w.now + 5 * DAY).toISOString(), scheduled_end_time: new Date(w.now + 5 * DAY + 2 * HOUR).toISOString(), ...over }; w.list.push(e); return e; };
    w.sent = (method) => w.requests.filter((r) => r.method === method);
    w.names = () => { settle(); return w.list.filter((e) => e.status < 3).map((e) => e.name).sort(); };
    w.writes = () => w.requests.filter((r) => r.method !== 'GET').length;
    return w.restart();
}
/** A world where it was turned on, and the first comparison is done. */
async function on(options) { const w = world(options); assert.match(await w.say('on'), /is \*\*on\*\*/); return w; }
const quietly = async (fn) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };
/** What discord.js sees when Discord does not answer in time. */
const noAnswer = () => Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });

// ── What an entry becomes ───────────────────────────────────────────────────

test('a day begins at midnight UTC: that is what Discord is sent, for the start and for the end', async () => {
    const w = await on({ at: EVE, events: DECEMBER });
    const sent = Object.fromEntries(w.sent('POST').map(({ body }) => [body.name, [body.scheduled_start_time, body.scheduled_end_time]]));
    assert.deepStrictEqual(sent['Treasure Rush'], ['2026-12-26T00:00:00.000Z', '2026-12-27T00:00:00.000Z'], 'no printed end: its first 24 hours');
    assert.deepStrictEqual(sent['Guild Expedition sign-up'], ['2026-12-28T00:00:00.000Z', '2026-12-30T00:00:00.000Z'], 'Monday 00:00 to the end of Tuesday');
    assert.deepStrictEqual(sent['Ghost Trail'], ['2027-01-02T00:00:00.000Z', '2027-01-03T00:00:00.000Z']);
    for (const [start, end] of Object.values(sent)) assert.ok(start.endsWith('T00:00:00.000Z') && end.endsWith('T00:00:00.000Z'));
    assert.strictEqual(new Date(sent['Treasure Rush'][0]).toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }), '12/25/2026, 4:00:00 PM', 'the moment of the daily reset');
});
test('the clock of the computer does not matter', () => {
    const { spawnSync } = require('child_process');
    const code = `const R=require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'event-list'))});console.log(JSON.stringify(R.wanted(Date.parse('2027-03-01T00:00:00Z'),[{name:'A',start:'2027-03-14',end:'2027-03-15',why:'b.'}]).map(R.newBody)))`;
    const [a, b, c] = ['America/Los_Angeles', 'Pacific/Kiritimati', 'UTC'].map((TZ) => spawnSync(process.execPath, ['-e', code], { env: { ...process.env, TZ }, encoding: 'utf8' }).stdout);
    assert.match(a, /"scheduled_start_time":"2027-03-14T00:00:00.000Z","scheduled_end_time":"2027-03-16T00:00:00.000Z"/, 'the night the clocks change in America');
    assert.ok(a === b && b === c);
});
test('the request is an event outside of Discord, for our server, in the words of the calendar', async () => {
    const w = await on({ events: [entry({ name: 'Treasure Rush', why: 'one of three events with skin cores.' })] });
    const [{ body }] = w.sent('POST');
    assert.deepStrictEqual(Object.keys(body).sort(), ['description', 'entity_metadata', 'entity_type', 'name', 'privacy_level', 'scheduled_end_time', 'scheduled_start_time']);
    assert.deepStrictEqual([body.name, body.entity_type, body.privacy_level, body.entity_metadata], ['Treasure Rush', 3, 2, { location: 'In the game' }]);
    assert.strictEqual(body.description, [
        'One of three events with skin cores.', '',
        'The game does not say when it ends. Here you see only its first day. It can go on after that.', '',
        'Want to know more? Ask XY Elder in #arch-ai: “Tell me about Treasure Rush”', 'Press “Interested” and Discord tells you when it starts.', '',
        'Made by XY Elder · code treasure-rush'].join('\n'));
});
test('every entry of the calendar fits Discord on every day, and says the truth about its end', () => {
    const seen = new Set(), days = EVENTS.flatMap((e) => [T(e.start), T(e.end || e.start)]);
    for (let now = Math.min(...days) - DAY; now <= Math.max(...days); now += DAY) {
        for (const card of R.wanted(now)) {
            seen.add(`${card.name} ${card.start}`);
            const source = EVENTS.find((e) => e.name === card.name && T(`${e.start}T00:00:00Z`) === card.start);
            assert.ok(card.name.length >= 1 && card.name.length <= 100 && card.description.length <= 1000 && card.end > card.start, card.name);
            assert.ok(card.description.toLowerCase().startsWith(source.why.toLowerCase()), `${card.name}: in the calendar's own words`);
            assert.strictEqual(R.markOf(card.description), card.code);
            assert.doesNotMatch(card.description, /@|<[#@]/, 'nobody is pinged');
            if (source.end) assert.match(card.description, /The last day is \w+day, \d+ \w+ \(UTC/);
            else {
                assert.strictEqual(card.end - card.start, DAY);
                assert.ok(card.description.includes(`\n\n${source.told === 'always' ? 'This change stays.' : source.lasts || 'The game does not say when it ends.'} Here you see only its first day.`), card.description);
                assert.doesNotMatch(card.description.replace('The game does not say when it ends.', ''), /\bends?\b|last day|until|\bover\b/i, card.name);
            }
        }
    }
    assert.strictEqual(seen.size, EVENTS.length, 'each one was looked at');
});
test('an entry whose length is known says it, and not that nobody knows: Season 6 is 12 weeks long, as the bot answers too', () => {
    const [card] = R.wanted(EVE, [entry({ start: '2026-12-28', told: '2027-03-21', lasts: 'A season lasts 12 weeks.' })]);
    assert.match(card.description, /^It matters\.\n\nA season lasts 12 weeks\. Here you see only its first day\.\n\nWant to know more/);
    const season = EVENTS.find((e) => e.name === 'Guild Expedition Season 6');
    if (season) assert.ok(R.describe(season).includes('\n\nA season lasts 12 weeks. Here you see only its first day.\n\n'));   // the entry is deleted one day
});
test('names and reasons that are too long are cut, the end and our code never', () => {
    const [card] = R.wanted(TYPED_ON, [entry({ name: 'N'.repeat(300), why: `${'w'.repeat(3000)}.` })]);
    assert.strictEqual(card.name.length, 100);
    assert.ok(card.description.length <= 1000 && card.description.length > 950);
    assert.match(card.description, /…\n\nThe game does not say when it ends/);
    assert.strictEqual(R.markOf(card.description), card.code);
});
test('no two entries share a code by accident: same code, same name', () => {
    const names = new Map();
    for (const e of EVENTS) { const code = R.codeOf(e); assert.match(code, /^[a-z0-9]+(-[a-z0-9]+)*$/); assert.strictEqual(names.get(code) || e.name, e.name); names.set(code, e.name); }
});
test('names without Latin letters are told apart, and found again after the ids are lost', async () => {
    const events = [entry({ name: '龍' }), entry({ name: '王' }), entry({ name: '龍 2' }), entry({ name: '王 2' }), entry({ name: '🎉' })];
    const codes = events.map(R.codeOf);
    assert.strictEqual(new Set(codes).size, 5, codes.join());
    for (const code of codes) assert.match(code, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.strictEqual(R.codeOf({ name: 'Fête d’Été, part 2' }), 'fete-d-ete-part-2', 'an accent is no reason for a hash');
    const w = await on({ events });
    w.disk = JSON.stringify({ enabledAt: 1 });
    await w.restart().tick();
    assert.deepStrictEqual([w.list.length, w.sent('POST').length], [5, 5]);
});
test('the question we tell members to ask reaches the AI', () => {
    for (const card of R.wanted(0)) {
        const [, content] = /in #arch-ai: “(.+)”/.exec(card.description);
        assert.ok(content.includes(card.name));
        assert.strictEqual(intake.decide({ content, authorId: 'a', hasAccess: true, noticeDue: true }).action, 'answer', content);
    }
});
test('a mistyped date is left out, as in the daily reset', () => {
    assert.deepStrictEqual(R.wanted(TYPED_ON, [entry({ start: '2027-02-31' }), entry({ name: 'B', end: '20 March' }), entry({ name: 'C', end: '2027-03-09' })]), []);
});

// ── Off until the owner says so ─────────────────────────────────────────────

test('off: not one request to Discord in months, and a lost or broken state file means off', async () => {
    for (const disk of ['{}', 'null', '[]', '"x"']) {
        const w = world({ events: DECEMBER, at: T('2026-12-01T00:00:00Z') });
        w.disk = disk;
        w.restart();
        await w.run(T('2027-04-01T00:00:00Z'), 6 * HOUR);
        assert.strictEqual(w.requests.length, 0);
        assert.ok(!w.desk.isOn());
    }
});
test('looking and the preview change nothing, on or off', async () => {
    const w = world({ events: DECEMBER, at: EVE });
    const text = await w.say('preview');
    assert.match(text, /Nothing is made or changed\. The event list is \*\*off\*\*/);
    assert.match(text, /➕ I would make 10[^]*Treasure Rush · starts 26 December, 00:00 UTC \(<t:1798243200:f> for you\) · end not announced/);
    assert.match(text, /sign-up · starts 28 December[^\n]* · last day 29 December/);
    assert.match(text, /Already started[^\n]*\n2nd Anniversary Celebration$/);
    assert.match(await w.say('preview 4'), /^All about Treasure Rush\.\n/);
    assert.match(await w.say('preview 99'), /only numbers 1 to 10/);
    assert.match(await w.say(''), /Off\.[^]*None of the events in the list is mine/);
    assert.deepStrictEqual([w.writes(), w.disk], [0, '{}']);
    await w.say('on');
    const before = w.writes();
    assert.match(await w.say('preview'), /✅ Stays as it is: 10/);
    assert.strictEqual(w.writes(), before);
});
test('a word it does not know does nothing: "off claer" removes nothing and stops nothing', async () => {
    const w = await on(), before = w.requests.length;
    for (const text of ['off claer', 'of clear', 'clear', 'on now', 'preview x', 'preview 1 2', 'constructor', '__proto__']) assert.match(await w.say(text), /^I know these/, text);
    assert.ok(w.desk.isOn());
    assert.strictEqual(w.requests.length, before);
});

// ── Keeping the list ────────────────────────────────────────────────────────

test('an event is made 14 days before it starts, not earlier, and only once', async () => {
    const w = await on({ at: T('2027-02-01T12:00:00Z') });
    assert.deepStrictEqual(w.names(), []);
    await w.run(T('2027-02-24T00:00:00Z') + SETTLE_MS - 1, 10 * MINUTE);
    assert.deepStrictEqual(w.names(), []);
    await w.run(T('2027-02-24T00:20:00Z'), 10 * MINUTE);
    assert.deepStrictEqual(w.names(), ['Test Event']);
    await w.run(T('2027-03-20T00:00:00Z'));
    assert.strictEqual(w.sent('POST').length, 1);
    assert.strictEqual(w.writes(), 1, 'Discord starts and ends it by itself');
    assert.deepStrictEqual(w.names(), [], 'gone after its first day');
});
test('it asks Discord once a day and after a start, not every minute', async () => {
    const w = await on({ events: [] });
    w.requests.length = 0;
    await w.run(T('2027-03-04T15:00:00Z'), MINUTE);
    assert.strictEqual(w.requests.length, 3, 'three midnights');
    w.restart();
    await w.run(w.now + HOUR, MINUTE);
    assert.strictEqual(w.requests.length, 4, 'one start');
});
test('a restart makes nothing twice, whatever was saved', async () => {
    const w = await on({ at: EVE, events: DECEMBER });
    const names = w.names();
    assert.strictEqual(names.length, 10);
    for (let i = 0; i < 3; i++) await w.restart().tick();
    w.disk = JSON.stringify({ enabledAt: 1 });              // the ids are lost: our line in the text finds them
    await w.restart().tick();
    assert.strictEqual(Object.keys(JSON.parse(w.disk).made).length, 10);
    assert.deepStrictEqual([w.sent('POST').length, w.names()], [10, names]);
});
test('of a weekly entry only the next round is in the list, for the whole season', async () => {
    const w = await on({ at: EVE, events: DECEMBER }), rounds = new Map();
    const signUps = () => w.list.filter((e) => e.status < 3 && e.name === 'Guild Expedition sign-up');
    w.each = () => {
        w.names();
        assert.ok(signUps().length <= 1, `${new Date(w.now).toISOString()}: ${signUps().length}`);
        for (const e of signUps()) if (!rounds.has(e.id)) rounds.set(e.id, [e.scheduled_start_time.slice(0, 10), day(w.now)]);
    };
    w.each();
    await w.run(T('2027-04-01T00:00:00Z'));
    const seen = [...rounds.values()];
    assert.strictEqual(seen.length, 12);
    assert.deepStrictEqual([seen[0], seen[1], seen[11]], [['2026-12-28', '2026-12-24'], ['2027-01-04', '2026-12-30'], ['2027-03-15', '2027-03-10']], 'made on the day after the last round');
    assert.deepStrictEqual(w.names(), [], 'the season is over');
    assert.deepStrictEqual([w.sent('DELETE').length, w.sent('PATCH').length, w.reports.filter((r) => /❌|⚠️/.test(r)).length], [0, 0, 0]);
});
test('turned on while a round is running: the next round is in the list at once, and stays', async () => {
    const w = await on({ at: T('2026-12-28T10:00:00Z'), events: DECEMBER });
    const signUps = () => w.list.filter((e) => e.status < 3 && e.name === 'Guild Expedition sign-up').map((e) => e.scheduled_start_time.slice(0, 10));
    assert.deepStrictEqual(signUps(), ['2027-01-04']);
    assert.match(await w.say('preview'), /Already started, and Discord takes no start in the past\*\*\n[^\n]*Guild Expedition sign-up \(this round\)/);
    await w.run(T('2027-01-03T23:00:00Z'));
    assert.deepStrictEqual(signUps(), ['2027-01-04']);
    assert.deepStrictEqual([w.sent('PATCH').length, w.sent('DELETE').length, w.sent('POST').filter((r) => /sign-up/.test(r.body.name)).length], [0, 0, 1], 'the comparisons of these days leave it alone');
    await w.run(T('2027-01-06T01:00:00Z'));
    assert.deepStrictEqual(signUps(), ['2027-01-11'], 'and then it goes on as always');
});
test('a round that Discord has not closed yet at midnight is not mistaken for the next one', async () => {
    const weekly = [1, 8].map((d, i) => entry({ name: 'Sign-up', start: day(T('2027-03-01T00:00:00Z') + d * DAY), end: day(T('2027-03-02T00:00:00Z') + d * DAY), round: i + 1 }));
    const w = await on({ events: weekly });
    w.slowToClose = 3 * HOUR;
    await w.run(T('2027-03-04T00:15:00Z'), 5 * MINUTE);
    assert.deepStrictEqual(w.list.map((e) => [e.status, e.scheduled_start_time.slice(0, 10)]), [[2, '2027-03-02'], [1, '2027-03-09']]);
    assert.strictEqual(w.sent('PATCH').length + w.sent('DELETE').length, 0);
});
test('what has begun already is not put in the list with a wrong start', async () => {
    const w = await on({ at: T('2027-03-10T00:00:30Z'), events: [entry(), entry({ name: 'Long one', start: '2027-03-01', end: '2027-03-30' })] });
    assert.strictEqual(w.writes(), 0);
    assert.match(await w.say('preview'), /Already started, and Discord takes no start in the past\*\*\nLong one, Test Event/);
});
test('the bot was off for a week: it goes on where the calendar is now', async () => {
    const w = await on({ events: DECEMBER, at: EVE });
    w.now = T('2027-01-01T06:00:00Z');
    await w.restart().tick();
    assert.deepStrictEqual(w.names(), ['Carnival Tasks phase 3', 'Contract Mystling', 'Ghost Trail', 'Guild Expedition sign-up', 'New Island Treasure Hunt rewards']);
});

// ── The calendar changes ────────────────────────────────────────────────────

test('a corrected date changes the same event, so whoever is interested stays', async () => {
    const w = await on(), [{ id }] = w.list;
    await w.release([entry({ start: '2027-03-11' })]);
    assert.deepStrictEqual(w.sent('PATCH'), [{ method: 'PATCH', id, body: { scheduled_start_time: '2027-03-11T00:00:00.000Z', scheduled_end_time: '2027-03-12T00:00:00.000Z' } }], 'only what changed');
    assert.deepStrictEqual([w.list.length, w.sent('POST').length, w.sent('DELETE').length], [1, 1, 0]);
    await w.release([entry({ start: '2027-04-20' })]);
    assert.deepStrictEqual([w.list[0].id, w.list[0].scheduled_start_time], [id, '2027-04-20T00:00:00.000Z'], 'also to a day far away');
    await w.restart().tick();
    assert.strictEqual(w.sent('PATCH').length, 2, 'and then it is as it should be');
});
test('an event that has begun: new words and an end go through, the start is never sent', async () => {
    const w = await on(), [{ id }] = w.list;
    w.now = T('2027-03-10T09:00:00Z');
    await w.release([entry({ end: '2027-03-15', why: 'now we know more.' })]);
    const [change] = w.sent('PATCH');
    assert.deepStrictEqual([change.id, Object.keys(change.body).sort()], [id, ['description', 'scheduled_end_time']]);
    assert.strictEqual(w.list[0].scheduled_end_time, '2027-03-16T00:00:00.000Z');
    assert.match(w.list[0].description, /^Now we know more\.\n\nThe last day is Monday, 15 March/);
    await w.release([entry({ start: '2027-03-09', end: '2027-03-15', why: 'now we know more.' })]);
    assert.strictEqual(w.sent('PATCH').length, 1, 'a start in the past cannot be put right, so it is left');
    assert.ok(!w.reports.some((r) => /❌/.test(r)), w.reports.join());
});
test('moved to a later day after it began: the old one goes away, a new one comes', async () => {
    const w = await on(), [{ id }] = w.list;
    w.now = T('2027-03-10T09:00:00Z');
    await w.release([entry({ start: '2027-03-17' })]);
    assert.deepStrictEqual(w.list.map((e) => [e.id !== id, e.status, e.scheduled_start_time]), [[true, 1, '2027-03-17T00:00:00.000Z']]);
});
test('moved to a day that is past already: it goes away, because it would show a wrong start', async () => {
    const w = await on();
    w.now = T('2027-03-06T09:00:00Z');
    await w.release([entry({ start: '2027-03-05', end: '2027-03-20' })]);
    assert.deepStrictEqual(w.names(), []);
});
test('taken out of the calendar: it goes away, before it begins and while it runs', async () => {
    const w = await on({ events: [entry(), entry({ name: 'Other', start: '2027-03-02' })] });
    w.now = T('2027-03-02T09:00:00Z');
    await w.release([]);
    assert.deepStrictEqual([w.names(), w.sent('DELETE').length], [[], 2]);
    assert.match(w.reports.at(-1), /removed Other, Test Event/);
});
test('a change somebody made by hand to one of ours is put right again', async () => {
    const w = await on();
    Object.assign(w.list[0], { name: 'Tset', description: 'no line of ours', entity_metadata: { location: 'here' } });
    await w.restart().tick();
    assert.deepStrictEqual([w.list[0].name, w.list[0].entity_metadata.location, R.markOf(w.list[0].description)], ['Test Event', 'In the game', 'test-event']);
    assert.strictEqual(w.list.length, 1);
});

// ── Other people's events ───────────────────────────────────────────────────

test('events made by people are never touched, not even one that looks exactly like ours', async () => {
    const w = world({ events: [entry()] });
    const theirs = [w.byHand(), w.byHand({ name: 'Test Event' }), w.byHand({ name: 'Test Event', description: 'Copied\n\nMade by XY Elder · code test-event' }), w.byHand({ description: 'x\n\nMade by XY Elder · code gone', creator_id: undefined }),
        w.byHand({ entity_type: 2, channel_id: '5', entity_metadata: null, scheduled_end_time: null })];
    const before = JSON.stringify(theirs);
    await w.say('on');
    assert.strictEqual(w.list.length, 6, 'ours is made beside them');
    await w.release([]);
    await w.say('on');
    assert.match(await w.say(''), /5 other events in the list\. I never touch those\./);
    await w.say('off clear');
    assert.strictEqual(JSON.stringify(w.list), before);
    assert.ok(w.requests.every((r) => !r.id || !theirs.some((e) => e.id === r.id)));
});
test('one of ours that somebody removed stays away, until the owner types on again', async () => {
    const w = await on({ events: [entry(), entry({ name: 'Other' })] });
    w.list.splice(w.list.findIndex((e) => e.name === 'Other'), 1);
    await w.run(w.now + 3 * DAY);
    await w.restart().tick();
    assert.deepStrictEqual(w.names(), ['Test Event']);
    assert.match(await w.say('preview'), /Somebody removed these, so they stay away\*\*\nOther\./);
    assert.match(await w.say('on'), /make 1 event \(Other\)/);
    assert.deepStrictEqual(w.names(), ['Other', 'Test Event']);
});
test('a removed round does not keep the next round away', async () => {
    const w = await on({ events: [entry({ name: 'Sign-up', start: '2027-03-02', end: '2027-03-03', round: 1 }), entry({ name: 'Sign-up', start: '2027-03-09', end: '2027-03-10', round: 2 })] });
    w.list.length = 0;
    await w.run(T('2027-03-01T23:00:00Z'));
    await w.restart().tick();
    assert.deepStrictEqual(w.names(), [], 'this round stays away');
    assert.match(await w.say('preview'), /so they stay away\*\*\nSign-up \(only this round\)\. `!events on` brings them back\./);
    await w.run(T('2027-03-04T01:00:00Z'));
    assert.deepStrictEqual(w.list.map((e) => e.scheduled_start_time.slice(0, 10)), ['2027-03-09']);
});

test('its file never holds anything about a person, whatever happens, so !forget has nothing to do there', async () => {
    const w = world({ events: [entry(), entry({ name: 'Other' }), entry({ name: 'Sign-up', start: '2027-03-02', end: '2027-03-03', round: 1 })] });
    const person = { creator_id: PERSON, creator: { id: PERSON, username: 'movie_fan' } };
    const files = [], ours = new Set();
    /** Everything that was ever on the disk, not only the end of it. */
    let disk = w.disk;
    Object.defineProperty(w, 'disk', { get: () => disk, set: (text) => { disk = text; files.push(JSON.parse(text)); for (const e of w.list) if (e.creator_id === ELDER) ours.add(e.id); } });
    w.byHand(person);
    w.byHand({ ...person, name: 'Test Event', description: 'Copied\n\nMade by XY Elder · code test-event' });
    await w.say('on');
    await w.say('preview');
    Object.assign(w.list.find((e) => e.name === 'Other'), { description: 'by movie_fan' });
    w.list.splice(w.list.findIndex((e) => e.name === 'Sign-up'), 1);
    await w.release([entry({ start: '2027-03-11' }), entry({ name: 'New' })]);
    await w.run(w.now + 20 * DAY);
    await w.say('off');
    await w.say('on');
    await w.say('off clear');

    assert.ok(files.length > 10 && ours.size >= 4, `${files.length} files, ${ours.size} events`);
    for (const { enabledAt, clearing, comparedDay, made, ...more } of files) {
        assert.deepStrictEqual(more, {}, 'nothing else in it: a new field needs a look at lib/forget-member.js');
        assert.deepStrictEqual([enabledAt === null || Number.isSafeInteger(enabledAt), typeof clearing, comparedDay === null || comparedDay < 1e6], [true, 'boolean', true]);
        for (const [code, { id, start, ...rest }] of Object.entries(made)) {
            assert.ok(['test-event', 'other', 'sign-up', 'new'].includes(code), code);
            assert.deepStrictEqual([ours.has(id), Number.isSafeInteger(start), rest], [true, true, {}], 'the number of an event of ours, and when it starts');
        }
    }
    assert.match(forget.NO_MEMBER_DATA['event-list'], /own events/);
});

// ── When something goes wrong ───────────────────────────────────────────────

test('an answer that got lost: the event is found again, not made twice', async () => {
    const w = world({ events: [entry(), entry({ name: 'Other' })] });
    let lost = 0;
    w.onRequest = (when, r) => { if (when === 'after' && r.method === 'POST' && !lost++) throw noAnswer(); };
    await quietly(() => w.say('on'));
    assert.strictEqual(w.sent('POST').length, 1, 'the library must not send it again by itself');
    assert.strictEqual(w.list.length, 1, 'Discord has it');
    assert.deepStrictEqual(JSON.parse(w.disk).made, {}, 'and we do not know that');
    await quietly(() => w.run(w.now + 10 * MINUTE, MINUTE));
    assert.deepStrictEqual([w.names(), w.sent('POST').length], [['Other', 'Test Event'], 2]);
    assert.match(w.reports[0], /^❌ \*\*Event list\*\* did not go through/);
    assert.deepStrictEqual(w.reports.slice(1), ['📅 **Event list**: made Test Event · found again Other', '✅ **Event list**: it went through now.'], 'and the log says how it ended, once');
    await w.run(w.now + 2 * DAY);
    assert.strictEqual(w.reports.length, 3);
});
test('an answer that got lost, and the event needs a change that Discord refuses: found again is said once', async () => {
    const w = world();
    w.onRequest = (when, r) => { if (when === 'after' && r.method === 'POST') throw noAnswer(); if (when === 'before' && r.method === 'PATCH') r.body.description = 'x'.repeat(1001); };
    await quietly(() => w.say('on'));
    await quietly(() => w.release([entry({ why: 'other words.' })]));
    await quietly(() => w.run(w.now + 6 * HOUR));
    assert.deepStrictEqual([w.sent('POST').length, w.reports.filter((r) => /found again Test Event/.test(r)).length], [1, 1]);
    assert.ok(w.sent('PATCH').length > 3);
});
test('turned off while a request gets lost: the log does not promise another try', async () => {
    const w = world();
    w.onRequest = (when, r) => { if (when === 'after' && r.method === 'POST') { w.desk.command('off'); throw noAnswer(); } };
    await quietly(() => w.say('on'));
    await w.run(w.now + 2 * DAY);
    assert.deepStrictEqual([w.reports, w.requests.length], [[], 3], 'the read of on, the read of the comparison, the one POST');
    w.onRequest = null;
    await w.say('off clear');
    assert.deepStrictEqual(w.names(), [], 'and off clear still finds it');
});
test('the log says that all is well only after it was, not because it was turned off', async () => {
    const w = world();
    let down = true;
    w.onRequest = (when, r) => { if (down && r.method === 'POST') throw noAnswer(); };
    await quietly(() => w.say('on'));
    await w.say('off');
    down = false;
    await w.run(w.now + DAY);
    assert.deepStrictEqual(w.reports.length, 1, w.reports.join('\n'));
    await w.say('on');
    assert.deepStrictEqual(w.reports.slice(1), ['📅 **Event list**: made Test Event']);
});
test('that test can fail: sent the usual way, the same lost answers make the event again and again', async () => {
    const w = world();
    w.onRequest = (when, r) => { if (when === 'after' && r.method === 'POST') throw noAnswer(); };
    await w.client.rest.post(`/guilds/${home.id}/scheduled-events`, { body: R.newBody(R.wanted(w.now, [entry()])[0]) }).catch(() => {});
    assert.strictEqual(w.list.length, 4);
});
test('no answer because nothing arrived: it is made at the next try', async () => {
    const w = world();
    let down = true;
    w.onRequest = (when, r) => { if (when === 'before' && down && r.method === 'POST') throw noAnswer(); };
    await quietly(async () => { await w.say('on'); await w.run(w.now + 3 * HOUR, MINUTE); });
    assert.deepStrictEqual(w.names(), []);
    assert.ok(w.sent('POST').length < 10, 'it waits longer each time');
    assert.strictEqual(w.reports.length, 1, 'and says it once');
    down = false;
    await quietly(() => w.run(w.now + 2 * HOUR, MINUTE));
    assert.deepStrictEqual(w.names(), ['Test Event']);
});
test('stopped between any two steps, in any order: the list ends up right and nothing is ever there twice', async () => {
    const old = [entry({ name: 'Moves' }), entry({ name: 'Goes' }), entry({ name: 'Stays' }), entry({ name: 'Begun', start: '2027-03-02', end: '2027-03-09' })];
    const next = [entry({ name: 'Moves', start: '2027-03-12' }), entry({ name: 'Stays' }), entry({ name: 'New' }), entry({ name: 'Newer' }), entry({ name: 'Begun', start: '2027-03-08' })];
    let stops = 0;
    for (const when of ['before', 'after', 'save']) for (let n = 1; ; n++) {
        const w = await on({ events: old });
        w.now = T('2027-03-02T09:00:00Z');
        w.events = next;
        let left = n, stopped = false;
        const never = new Promise(() => {});
        const stop = () => { if (--left === 0) { stopped = true; w.life++; w.killed(); return true; } return false; };
        w.onRequest = (at, r) => (at === when && r.method !== 'GET' && stop() ? never : undefined);
        const death = new Promise((resolve) => { w.killed = resolve; });
        w.restart();
        if (when === 'save') {                             // the disk is as it was before the n-th save, and the process is gone
            const save = (s) => { if (!stopped && !stop()) w.disk = JSON.stringify(s); return true; };
            w.desk = createEventList({ client: w.client, events: next, now: () => w.now, state: JSON.parse(w.disk), save, report: async () => {} });
        }
        await Promise.race([w.desk.tick(), death]);
        w.onRequest = null;
        if (!stopped) { assert.ok(n > 3, `${when}: only ${n - 1} steps`); break; }
        stops++;
        assert.strictEqual(new Set(w.names()).size, w.names().length, `${when} ${n}: twice`);
        await w.restart().tick();
        assert.deepStrictEqual(w.names(), ['Begun', 'Moves', 'New', 'Newer', 'Stays'], `${when} ${n}`);
        assert.deepStrictEqual(Object.keys(JSON.parse(w.disk).made).sort(), ['begun', 'moves', 'new', 'newer', 'stays']);
        assert.strictEqual(w.list.find((e) => e.name === 'Moves').scheduled_start_time, '2027-03-12T00:00:00.000Z');
    }
    assert.ok(stops >= 15, `${stops} stops tried`);
});
test('two bots at the same moment, as during a deploy: two minutes later each event is there once', async () => {
    const w = await on();
    w.list.push({ ...w.list[0], id: String(BigInt(w.list[0].id) + 5n) });
    await w.run(w.now + LOOK_AGAIN_MS + MINUTE, MINUTE);
    assert.strictEqual(w.list.length, 1);
    assert.strictEqual(w.list[0].id, JSON.parse(w.disk).made['test-event'].id);
});
test('and when both of them clean up at the same moment, they keep the same one', async () => {
    const w = world();
    w.disk = JSON.stringify({ enabledAt: 1 });
    w.restart();
    const other = w.twin(), both = () => Promise.all([w.desk.tick(), other.tick()]);
    w.onRequest = (when, r) => (when === 'after' && r.method === 'GET' ? new Promise((done) => { setTimeout(done, 20); }) : undefined);
    await both();
    assert.deepStrictEqual(w.names(), ['Test Event', 'Test Event'], 'each made one');
    const [{ id }] = w.list;
    w.now += LOOK_AGAIN_MS;
    await both();
    assert.deepStrictEqual(w.list.map((e) => e.id), [id], 'the older one stays');
    assert.ok(w.reports.some((r) => /removed a second Test Event/.test(r)) && !w.reports.some((r) => /removed Test Event/.test(r)), 'the log does not say that the event is gone');
    for (let i = 0; i < 3; i++) { w.now += DAY; await both(); }
    assert.deepStrictEqual(w.list.map((e) => e.id), [id]);
    assert.match(await w.say('preview'), /Stays as it is: 1/, 'and nobody thinks that somebody removed it');
});
test('one event that Discord refuses does not keep the others away', async () => {
    const w = world({ events: [entry({ name: 'A' }), entry({ name: 'Bad' }), entry({ name: 'C' }), entry({ name: 'Bad later', start: '2027-03-17' })] });
    w.onRequest = (when, r) => { if (when === 'before' && r.method === 'POST' && /^Bad/.test(r.body.name)) r.body.description = 'x'.repeat(1001); };
    await quietly(() => w.say('on'));
    assert.deepStrictEqual(w.names(), ['A', 'C']);
    assert.match(w.reports.at(-1), /Discord refused Bad \(Invalid Form Body: description: up to 1000\)/, 'the line says which one');
    const lines = w.reports.length;
    await quietly(() => w.run(T('2027-03-02T23:00:00Z')));
    assert.strictEqual(w.reports.length, lines, 'said once');
    await quietly(() => w.run(T('2027-03-04T03:00:00Z')));
    assert.deepStrictEqual(w.reports.slice(lines).map((r) => /refused (Bad \(.*\), Bad later \(.*\))/.test(r)), [true], 'and once more when there is another one');
    w.onRequest = null;
    await w.run(w.now + 2 * HOUR);
    assert.deepStrictEqual(w.names(), ['A', 'Bad', 'Bad later', 'C']);
    assert.match(w.reports.at(-1), /it went through now/);
});
test('without the right it stays off and says which one is missing', async () => {
    const w = world();
    w.allowed = false;
    assert.match(await w.say('on'), /not allowed to make events[^]*\*\*Create Events\*\*/);
    assert.deepStrictEqual([w.requests.length, w.disk, w.desk.isOn()], [0, '{}', false]);
    assert.match(await w.say(''), /needs the right \*\*Create Events\*\*/);
});
test('the right is taken away later: one line in the log, no request that would fail, and it goes on once it is back', async () => {
    const w = await on({ events: [entry(), entry({ name: 'Later', start: '2027-03-20' })] });
    w.allowed = false;
    await quietly(() => w.run(T('2027-03-08T00:00:00Z')));
    assert.deepStrictEqual([w.names(), w.writes()], [['Test Event'], 1]);
    assert.strictEqual(w.reports.filter((r) => /Create Events/.test(r)).length, 1);
    w.allowed = true;
    await w.run(w.now + 2 * HOUR);
    assert.deepStrictEqual(w.names(), ['Later', 'Test Event']);
});
test('the list of the server is full: the next ones come first, the rest is named', async () => {
    const w = world({ events: [entry({ name: 'Soon', start: '2027-03-05' }), entry({ name: 'Late' })] });
    for (let i = 0; i < 99; i++) w.byHand();
    await w.say('on');
    assert.ok(w.names().includes('Soon') && !w.names().includes('Late'));
    assert.match(w.reports.join('\n'), /allows 100 events in one server and the list is full\. Not made: Late\./);
    assert.strictEqual(w.sent('POST').length, 1, 'no request that Discord would refuse');
});
test('the disk is full: on and off clear say so and do nothing, off still stops it', async () => {
    const w = world();
    w.saveWorks = false;
    assert.match(await quietly(() => w.say('on')), /could not save data\/event-list\.json/);
    await w.run(w.now + DAY);
    assert.deepStrictEqual([w.desk.isOn(), w.writes()], [false, 0]);
    w.saveWorks = true;
    await w.say('on');
    w.saveWorks = false;
    assert.match(await quietly(() => w.say('off clear')), /could not save/);
    assert.deepStrictEqual([w.desk.isOn(), w.names()], [true, ['Test Event']]);
    assert.match(await quietly(() => w.say('off')), /could not save/);
    assert.ok(!w.desk.isOn(), 'until the next start');
});

// ── Off, and off clear ──────────────────────────────────────────────────────

test('off leaves what is there and stops, also in the middle', async () => {
    const w = await on({ at: EVE, events: DECEMBER }), names = w.names();
    assert.match(await w.say('off'), /is \*\*off\*\*\. The events that are in it stay/);
    const requests = w.requests.length;
    await w.release([]);
    await w.run(w.now + DAY);
    assert.deepStrictEqual([w.requests.length, w.names()], [requests, names]);

    const half = world({ at: EVE, events: DECEMBER });
    half.onRequest = (when, r) => { if (when === 'after' && r.method === 'POST' && half.sent('POST').length === 3) half.desk.command('off'); };
    await half.say('on');
    assert.strictEqual(half.list.length, 3);
    assert.strictEqual(Object.keys(JSON.parse(half.disk).made).length, 3);
    assert.strictEqual(JSON.parse(half.disk).enabledAt, null);
});
for (const last of ['off', 'off clear']) test(`"${last}" typed while "on" still waits for Discord is the last word`, async () => {
    const slowly = (w) => { w.onRequest = (when, r) => (when === 'before' && r.method === 'GET' ? new Promise((done) => { setTimeout(done, 60); }) : undefined); };
    const soon = () => new Promise((done) => { setTimeout(done, 20); });
    const w = world({ at: EVE, events: DECEMBER });
    slowly(w);
    const first = w.desk.command('on');
    await soon();
    assert.match(await w.desk.command(last), /is \*\*off\*\*/);
    assert.match(await first, /^⏸️ You typed `!events off` after this/);
    await w.desk.idle();
    await w.run(w.now + 2 * DAY);
    assert.deepStrictEqual([w.desk.isOn(), w.sent('POST').length, JSON.parse(w.disk).enabledAt, JSON.parse(w.disk).clearing], [false, 0, null, false]);

    // The same while "on" waits for a comparison that is running, with events that are there already.
    const busy = await on({ at: EVE, events: DECEMBER });
    slowly(busy);
    busy.restart();
    const running = busy.desk.tick(), again = busy.desk.command('on');
    await soon();
    await busy.desk.command(last);
    assert.match(await again, /You typed `!events off` after this/);
    await Promise.all([running, busy.desk.idle()]);
    assert.deepStrictEqual([busy.desk.isOn(), busy.names().length], [false, last === 'off' ? 10 : 0]);

    // And "on" typed after it counts again.
    const back = world({ at: EVE, events: DECEMBER });
    slowly(back);
    const answers = [back.desk.command('on')];
    await soon();
    answers.push(back.desk.command(last), back.desk.command('on'), back.desk.command('on'));
    const said = await Promise.all(answers);
    await back.desk.idle();
    assert.deepStrictEqual(said.map((t) => /is \*\*on\*\*/.test(t)), [false, false, true, true]);
    assert.deepStrictEqual([back.desk.isOn(), back.names().length], [true, 10]);
});
test('off clear removes ours and only ours, also after the ids are lost, and a restart in between does not stop it', async () => {
    const w = await on({ at: EVE, events: DECEMBER });
    const theirs = w.byHand({ name: 'Treasure Rush' });
    w.now = T('2026-12-26T06:00:00Z');                      // four of them are running
    w.disk = '{}';
    w.restart();
    const never = new Promise(() => {});
    w.onRequest = (when, r) => (when === 'after' && r.method === 'DELETE' && w.sent('DELETE').length === 4 ? never : undefined);
    assert.match(await w.desk.command('off clear'), /I now take my own events away/);
    await new Promise((r) => { setTimeout(r, 30); });
    assert.strictEqual(w.sent('DELETE').length, 4);
    w.onRequest = null;
    await w.restart().tick();
    assert.deepStrictEqual(w.list.filter((e) => e.status < 3).map((e) => e.id), [theirs.id]);
    assert.deepStrictEqual(JSON.parse(w.disk), { enabledAt: null, clearing: false, comparedDay: null, made: {} });
    await w.run(w.now + 2 * DAY);
    assert.strictEqual(w.sent('POST').length, 10, 'and nothing comes back');
    await w.say('on');
    assert.ok(w.names().includes('Ghost Trail'));
});

// ── The picture ─────────────────────────────────────────────────────────────

test('no picture is sent today. Once one is named in the config, each event gets it once', async () => {
    assert.strictEqual(R.CONFIG.cover, null);
    const w = await on({ events: [entry(), entry({ name: 'Later', start: '2027-03-12' })] });
    assert.ok(w.sent('POST').every((r) => !('image' in r.body)));
    w.cfg = { ...R.CONFIG, cover: 'picture-vote-other.png' };
    await w.restart().tick();
    const png = fs.readFileSync(path.join(__dirname, '..', 'assets', 'picture-vote-other.png')).toString('base64');
    assert.deepStrictEqual(w.sent('PATCH').map((r) => r.body), Array(2).fill({ image: `data:image/png;base64,${png}` }));
    await w.restart().tick();
    assert.strictEqual(w.sent('PATCH').length, 2);
});

// ── The answers ─────────────────────────────────────────────────────────────

test('the list shows ours with a link and how many are interested, as a number only', async () => {
    const w = await on();
    w.byHand();
    const text = await w.say('');
    assert.match(text, new RegExp(`Made by me: 1\\*\\*\\n• \\[Test Event\\]\\(https://discord\\.com/events/${home.id}/${w.list[0].id}\\) · starts 10 March, 00:00 UTC \\(<t:${T('2027-03-10T00:00:00Z') / 1000}:f> for you\\) · 4 interested`));
    assert.match(text, /1 other event in the list\. I never touch that one\./);
    w.now = T('2027-03-10T05:00:00Z');
    assert.match(await w.say(''), /· has started · 4 interested/);
});
test('the preview says what would change, with both times', async () => {
    const w = await on({ events: [entry(), entry({ name: 'Goes' })] });
    w.events = [entry({ start: '2027-03-11', why: 'new words.' })];
    w.restart();
    const text = await w.say('preview');
    assert.match(text, /✏️ I would change 1\*\*\n\*\*1\*\* · Test Event · the text, the start, from 10 March, 00:00 UTC \(<t:\d+:f> for you\) to 11 March, 00:00 UTC \(<t:\d+:f> for you\), the end/);
    assert.match(text, /🗑️ I would remove 1\*\*\n• Goes, because the calendar does not have it any more/);
    assert.deepStrictEqual([w.names(), w.writes()], [['Goes', 'Test Event'], 2], 'and does not do it, although the list is on');
});
test('the longest answers still fit Discord', async () => {
    const many = Array.from({ length: 100 }, (_, i) => entry({ name: `${'Very long name '.repeat(6)}${i}` }));
    const w = world({ events: many });
    const lengths = [(await w.say('preview')).length, (await w.say('on')).length, (await w.say('')).length, (await w.say('preview')).length];
    assert.ok(lengths[0] <= 4096 && lengths[1] <= 2000 && lengths[2] <= 4096 && lengths[3] <= 4096, lengths.join());
    assert.match(await w.say(''), /… and \d+ more lines\.$/);
});
test('Discord does not answer: a command says so and throws nothing', async () => {
    const w = world();
    w.onRequest = () => { throw new Error('socket hang up'); };
    for (const text of ['', 'preview', 'on']) assert.match(await quietly(() => w.say(text)), /^❌ That did not work: socket hang up/);
    assert.ok(!w.desk.isOn());
});

(async () => {
    let passed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.stack.split('\n').slice(0, 14).join('\n    ')}`); process.exitCode = 1; }
    }
    console.log(`\n${passed}/${tests.length} passed`);
    process.exit(process.exitCode || 0);
})();
