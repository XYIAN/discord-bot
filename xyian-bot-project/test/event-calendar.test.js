'use strict';

// The event lines in the daily reset. Run:
//   node xyian-bot-project/test/event-calendar.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EVENTS, calendarLines, eventStatus, gameDay, parseDay, dayLabel, SOON_DAYS, RECENT_DAYS, STARTED_DAYS } = require('../lib/event-calendar');
const knowledge = require('../data/knowledge.json');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

const at = (iso) => Date.parse(iso);
const DAY = 86_400_000;
const event = (over) => ({ name: 'Test Event', start: '2027-03-10', end: null, why: 'it matters.', ...over });
const on = (iso, over) => calendarLines(at(`${iso}T00:00:00Z`), [event(over)]).join('\n');
const textAt = (p) => { const v = p.split('.').reduce((o, k) => o?.[k], knowledge); return typeof v === 'string' ? v : JSON.stringify(v); };
const withYear = (iso) => `${dayLabel(parseDay(iso))} ${iso.slice(0, 4)}`;

console.log('event-calendar: the entries');

test('every entry is complete and its dates are real', () => {
    for (const e of EVENTS) {
        assert.ok(e.name && e.why.endsWith('.'), `${e.name}: why should be one sentence`);
        assert.notStrictEqual(parseDay(e.start), null, `${e.name}: bad start ${e.start}`);
        assert.ok(e.end === null || parseDay(e.end) >= parseDay(e.start), `${e.name}: bad end ${e.end}`);
        assert.ok(fs.existsSync(path.join(__dirname, '..', e.source)), `${e.name}: no such source ${e.source}`);
    }
});

test('the bot would answer the same date: each start is in the knowledge base', () => {
    for (const e of EVENTS.filter((x) => !(x.round > 1))) {
        const text = textAt(e.knowledge);
        assert.ok(text, `${e.name}: nothing at ${e.knowledge}`);
        assert.ok(text.includes(withYear(e.start)), `${e.name}: ${e.knowledge} does not say ${withYear(e.start)}`);
    }
});

test('each end is in the knowledge base too, or is the Guild Expedition sign-up window', () => {
    for (const e of EVENTS.filter((x) => x.end)) {
        if (e.name === 'Guild Expedition sign-up') {
            assert.strictEqual(knowledge.guild.guild_expedition.weekly_schedule.registration.slice(0, 21), 'Mon 00:00 - Tue 23:59');
            assert.strictEqual(new Date(e.start).getUTCDay(), 1, 'sign-up opens on a Monday');
            assert.strictEqual(new Date(e.end).getUTCDay(), 2, 'sign-up closes on a Tuesday');
        } else {
            assert.ok(textAt(e.knowledge).includes(withYear(e.end)), `${e.name}: ${e.knowledge} does not say ${withYear(e.end)}`);
        }
    }
});

test('the sign-up comes back every Monday for the 12 rounds the knowledge base gives a season', () => {
    const rounds = EVENTS.filter((e) => e.name === 'Guild Expedition sign-up');
    assert.ok(knowledge.guild.guild_expedition.season_structure.includes('across 12 rounds of 1 week each'));
    assert.strictEqual(rounds.length, 12);
    assert.deepStrictEqual([rounds[1].start, rounds[1].end, rounds[11].start], ['2027-01-04', '2027-01-05', '2027-03-15']);
});

test('a length is told only where no end is printed, and Season 6 has the one the bot answers', () => {
    for (const e of EVENTS.filter((x) => x.lasts)) {
        assert.ok(e.end === null && e.told !== 'always' && /^[A-Z].*\.$/.test(e.lasts), e.name);
        // /events does not say that it may be over already, so it has to go away on the day after that length.
        const [, count, unit] = /(\d+) (week|day)s?\b/.exec(e.lasts);
        assert.strictEqual(parseDay(e.told), parseDay(e.start) + count * (unit === 'week' ? 7 : 1) - 1, `${e.name}: told and lasts`);
    }
    const season = EVENTS.find((e) => e.name === 'Guild Expedition Season 6');
    assert.ok(season.lasts && knowledge.guild.guild_expedition.season_structure.startsWith(season.lasts.slice(0, -1)), 'the same words');
});

console.log('event-calendar: what the AI is told');

test('an event moves from "not yet" to "started" on its UTC day, and goes away after its end', () => {
    const says = (iso, over) => eventStatus(at(iso), [event(over)]);
    assert.deepStrictEqual(says('2027-03-09T15:58:00-08:00'), ['Has NOT started yet: Test Event (from 10 March 2027, end not announced).']);
    assert.deepStrictEqual(says('2027-03-09T16:00:00-08:00'), ['Has started: Test Event (since 10 March 2027, end not announced).']);
    assert.deepStrictEqual(says('2027-03-12T00:00:00Z', { end: '2027-03-12' }), ['Has started: Test Event (since 10 March 2027 until 12 March 2027).']);
    assert.deepStrictEqual(says('2027-03-13T00:00:00Z', { end: '2027-03-12' }), []);
    const later = (days) => eventStatus(at('2027-03-10T00:00:00Z') + days * DAY, [event()]).length;
    assert.deepStrictEqual([later(STARTED_DAYS), later(STARTED_DAYS + 1)], [1, 0], 'nobody knows if it still runs');
});

test('of a weekly event the AI is told one round only: the present one, else the next', () => {
    const says = (iso) => eventStatus(at(`${iso}T00:00:00Z`), EVENTS.filter((e) => e.round)).join();
    assert.strictEqual(says('2026-12-24'), 'Has NOT started yet: Guild Expedition sign-up (from 28 December 2026 until 29 December 2026).');
    assert.strictEqual(says('2026-12-29'), 'Has started: Guild Expedition sign-up (since 28 December 2026 until 29 December 2026).');
    assert.strictEqual(says('2026-12-30'), 'Has NOT started yet: Guild Expedition sign-up (from 4 January 2027 until 5 January 2027).');
});

test('the anniversary activities go with the celebration, a change for good stays', () => {
    const names = (iso) => eventStatus(at(`${iso}T00:00:00Z`)).join(' ');
    const party = EVENTS.find((e) => e.name.includes('Anniversary Celebration'));
    const inside = EVENTS.filter((e) => e.told === party.end);
    assert.strictEqual(inside.length, 11);
    for (const e of inside) {
        assert.ok(names('2027-01-08').includes(`${e.name} (since`), `${e.name} is still on`);
        // With "(since": "Guild Raid opens again" of 9 January is another entry, and its name begins the same.
        assert.ok(!names('2027-01-09').includes(`${e.name} (since`), `${e.name} is not told any more`);
    }
    assert.match(names('2027-01-09'), /^Has started: Rumble Squad .*Guild Expedition Season 6 .*New Island Treasure Hunt rewards \(since 2 January 2027\), Zone Showdown \(since 4 January 2027, end not announced\), .*Guild Raid opens again \(since 9 January 2027, end not announced\), [^.]*\. Has NOT/);
    assert.ok(names('2027-03-21').includes('Season 6') && !names('2027-03-22').includes('Season 6'), '84 days');
    assert.strictEqual(names('2028-06-01'), 'Has started: New Island Treasure Hunt rewards (since 2 January 2027).');
    for (const e of EVENTS.filter((x) => x.told && x.told !== 'always')) assert.ok(e.end === null && parseDay(e.told) >= parseDay(e.start), e.name);
});

console.log('event-calendar: what a day says');

test('a weekly sign-up is announced ahead only the first time, then on its two days', () => {
    const says = (iso) => calendarLines(at(`${iso}T00:00:00Z`), EVENTS.filter((e) => e.round)).join('\n');
    assert.match(says('2026-12-26'), /^\*\*On 28 December:\*\* Guild Expedition sign-up$/);
    assert.strictEqual(says('2027-01-02'), '');
    assert.strictEqual(says('2027-01-03'), '');
    assert.match(says('2027-01-04'), /^\*\*Starts today:\*\*\n• \*\*Guild Expedition sign-up \(until 5 January\):\*\*/);
    assert.match(says('2027-01-05'), /^\*\*Ends today:\*\* Guild Expedition sign-up\. /);
    assert.strictEqual(says('2027-01-06'), '');
    assert.strictEqual(says('2027-03-22'), '', 'the season is over');
});

test('nothing is called started before its UTC day, on any day', () => {
    for (let t = at('2026-12-01T00:00:00Z'); t < at('2027-03-01T00:00:00Z'); t += DAY) {
        for (const e of EVENTS.filter((x) => t < at(`${x.start}T00:00:00Z`))) {
            for (const line of calendarLines(t, [e])) {
                assert.match(line, /^\*\*(On \d|Tomorrow, )/, `${new Date(t).toISOString()}: ${line}`);
            }
        }
    }
});

test('the day turns over at midnight UTC, which is 4 PM Pacific the day before', () => {
    const lines = (iso) => calendarLines(at(iso)).join('\n');
    assert.match(lines('2026-12-25T15:30:00-08:00'), /\*\*Tomorrow, 26 December:\*\* Treasure Rush/);
    assert.match(lines('2026-12-25T16:00:00-08:00'), /\*\*Starts today:\*\*\n• \*\*Treasure Rush:\*\*/);
    assert.match(lines('2026-12-26T15:58:00-08:00').split('\n')[0], /Starts today/);
});

test('a timer that fires a moment early still posts the new day', () => {
    assert.strictEqual(gameDay(at('2026-12-25T23:59:59.950Z')), gameDay(at('2026-12-26T00:00:00Z')));
    assert.strictEqual(gameDay(at('2026-12-25T23:50:00Z')), gameDay(at('2026-12-25T00:00:00Z')));
});

test('an unknown end is never mentioned, and the entry stops after its first week', () => {
    for (let d = -10; d < 40; d++) {
        const iso = new Date(at('2027-03-10T00:00:00Z') + d * DAY).toISOString().slice(0, 10);
        const text = on(iso);
        assert.doesNotMatch(text, /\bends?\b|until|on now/i, iso);
        assert.strictEqual(text !== '', d >= -SOON_DAYS && d <= RECENT_DAYS, `${iso}: "${text}"`);
    }
});

test('a known end: starts, runs, ends soon, ends today, gone', () => {
    const end = '2027-03-20';
    assert.match(on('2027-03-10', { end }), /^\*\*Starts today:\*\*\n• \*\*Test Event \(until 20 March\):\*\* it matters\.$/);
    assert.strictEqual(on('2027-03-16', { end }), '**On now, until 20 March:** Test Event');
    assert.strictEqual(on('2027-03-17', { end }), '**Ends 20 March:** Test Event. It matters.');
    assert.strictEqual(on('2027-03-20', { end, lastCall: 'Spend it.' }), '**Ends today:** Test Event. Spend it.');
    assert.strictEqual(on('2027-03-21', { end }), '');
});

test('events that share a date share a line', () => {
    const two = [event({ name: 'A' }), event({ name: 'B' }), event({ name: 'C', start: '2027-03-11' })];
    assert.deepStrictEqual(calendarLines(at('2027-03-09T00:00:00Z'), two), ['**Tomorrow, 10 March:** A, B', '**On 11 March:** C']);
    assert.deepStrictEqual(calendarLines(at('2027-03-12T00:00:00Z'), two), ['**Started 11 March:** C', '**Started 10 March:** A, B']);
});

test('an empty calendar, a finished one and a mistyped date all say nothing', () => {
    assert.deepStrictEqual(calendarLines(at('2026-12-26T00:00:00Z'), []), []);
    assert.deepStrictEqual(calendarLines(at('2027-06-01T00:00:00Z')), []);
    assert.strictEqual(on('2027-03-10', { start: '2027-02-31' }), '');
    assert.strictEqual(on('2027-03-10', { end: '20 March' }), '');
});

console.log(`${passed} passed`);
