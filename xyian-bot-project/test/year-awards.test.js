'use strict';

// The awards of a year: lib/year-awards.js (rules and words) and lib/year-awards-desk.js (the command and the post). Run:
//   node xyian-bot-project/test/year-awards.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const W = require('../lib/year-awards');
const { createYearAwards } = require('../lib/year-awards-desk');
const { buildTracks } = require('../lib/achievement-tracks');

const TRACKS = buildTracks({ communityExclude: ['debug'], strategy: ['lab'], runeBuilds: 'runes', guildHalls: ['hall-1', 'hall-2'], crossServer: 'cross', clips: 'clips', dabCorner: 'dab', archAi: 'ai' });
const MIN = 60 * 1000, DAY = 24 * 60 * MIN, JUNE = Date.parse('2026-06-01T18:00:00Z');
const wrote = (userId, ts, channelId = 'chat', more = {}) => ({ type: 'message', messageId: `${userId}${ts}`, userId, username: `${userId}_name`, channelId, parentId: null, ts, attachments: 0, ...more });
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const chat = (userId, n, from = JUNE) => many(n, (i) => wrote(userId, from + i * 2 * MIN));
const numbersOf = (events, id) => W.numbersOf(events, TRACKS)[id];

test('the six awards, by the names that were chosen', () => {
    assert.deepEqual(W.AWARDS.map((a) => a.name), ['Top Chatter 2026', 'Badge Collector 2026', 'Most Curious 2026', '2026 Guild Expert', 'Cross Server God 2026', 'Helping Hand 2026']);
});
test('a tie shares the place, and the next one is left out', () => {
    const places = (numbers, least = 1) => W.winnersOf(Object.fromEntries(numbers.map((n, i) => [`m${i}`, n])), least, () => false).map((w) => w.place);
    assert.deepEqual(places([14, 10, 10, 8]), [1, 2, 2]);
    assert.deepEqual(places([20, 17, 13, 13, 12]), [1, 2, 3, 3]);
    assert.deepEqual(places([9, 9, 9, 9, 8]), [1, 1, 1, 1]);
    assert.deepEqual(places([5, 4, 3], 5), [1], 'below the least number there is no place');
    assert.deepEqual(places([4]  , 5), []);
});
test('who is out is skipped, and the next one moves up', () => {
    assert.deepEqual(W.winnersOf({ owner: 50, gone: 40, ana: 30, ben: 20 }, 1, (id) => ['owner', 'gone'].includes(id)), [{ place: 1, id: 'ana', number: 30 }, { place: 2, id: 'ben', number: 20 }]);
});
test('only 2026 counts, Pacific time, to the minute', () => {
    const first = Date.parse('2026-01-01T08:00:00Z'), end = Date.parse('2027-01-01T08:00:00Z');
    const all = W.numbersOf([wrote('ana', first - MIN), wrote('ana', first), wrote('ana', end - MIN), wrote('ana', end)], TRACKS);
    assert.equal(all['top-chatter'].ana, 2);
});
test('each award counts its own thing', () => {
    const events = [
        ...chat('ana', 12),
        ...many(3, (i) => wrote('ben', JUNE + i * DAY, 'hall-1')), wrote('ben', JUNE + 3 * DAY, 'hall-2'), wrote('ben', JUNE + 3 * DAY + 5 * MIN, 'hall-2'),
        ...many(2, (i) => wrote('ben', JUNE + i * DAY + 9 * MIN, 'cross')),
        ...many(4, (i) => ({ type: 'aiQuestion', messageId: `q${i}`, userId: 'ana', username: 'ana_name', channelId: 'ai', parentId: null, ts: JUNE + i * 5 * MIN })),
        wrote('ana', JUNE + 5 * DAY, 'chat', { thankedUserId: 'ben', thankedUsername: 'ben_name', isReply: true, repliedToUserId: 'ben' }),
    ];
    const all = W.numbersOf(events, TRACKS);
    assert.equal(all['top-chatter'].ana, 13);
    assert.equal(all['guild-expert'].ben, 4, 'days, not messages, and both guilds together');
    assert.equal(all['cross-server-god'].ben, 2);
    assert.equal(all['most-curious'].ana, 4);
    assert.equal(all['helping-hand'].ben, 1);
    assert.ok(all['badge-collector'].ana >= 3);
});
test('a badge of #dab-corner is not one of the badges', () => {
    const only = (channel) => W.numbersOf([wrote('ana', JUNE, channel)], TRACKS)['badge-collector'].ana;
    assert.equal(only('dab'), only('chat'));
});

// ── the command and the post ────────────────────────────────────────────────

const YEAR = [...chat('ana', 130), ...chat('ben', 130), ...chat('cat', 110), ...chat('owner', 200), ...chat('gone', 180), ...chat('dan', 99)];
function desk({ saved = null, out = [], people = ['ana', 'ben', 'cat', 'dan', 'owner'] } = {}) {
    const box = { files: [], sent: [], there: [], saves: true, people, out, fails: null, counted: 0, historyFails: null };
    box.desk = createYearAwards({
        state: saved, save: (s) => { if (box.saves) box.files.push(structuredClone(s)); return box.saves; }, tracks: TRACKS,
        history: async () => { box.counted++; if (box.historyFails) throw box.historyFails; return { events: YEAR, skipped: [] }; },
        members: async () => { if (box.membersFail) throw box.membersFail; return new Map(box.people.map((id) => [id, { name: id === 'ana' ? '*Ana* @everyone' : id, bot: false }])); },
        isOut: (id) => id === 'owner' || box.out.includes(id), botId: () => 'bot',
        feed: async () => ({
            messages: { fetch: async () => new Map(box.there.map((m) => [m.id, m])) },
            send: async (p) => { if (box.fails) throw box.fails; const m = { id: `p${box.sent.length + 1}`, author: { id: 'bot' }, content: p.content }; box.sent.push(p); box.there.push(m); return m; },
        }),
        now: () => Date.parse('2027-01-02T20:00:00Z'), log: () => null,
    });
    return box;
}

test('the command counts and shows the post. Nothing is posted, and `/badges` says nothing yet', async () => {
    const d = desk(), [preview, note] = await d.desk.command('');
    assert.match(preview, /^🏆 \*\*Our 2026 awards\*\*/);
    assert.match(preview, /\*\*Top Chatter 2026\*\* \(most messages\)\n🥇 .*Ana.* and ben, 130\n🥉 cat, 110/);
    assert.ok(!/owner|gone|dan\b/.test(preview));
    assert.match(note, /!yearawards post/);
    assert.equal(d.sent.length, 0);
    assert.deepEqual(d.desk.linesFor('ana'), []);
});
test('the post is the same text as the preview, pings nobody, and comes once', async () => {
    const d = desk(), [preview] = await d.desk.command('');
    const [said] = await d.desk.command('post');
    assert.match(said, /posted/i);
    assert.equal(d.sent[0].content, preview);
    assert.deepEqual(d.sent[0].allowedMentions, { parse: [] });
    assert.equal(d.sent[0].enforceNonce, true);
    assert.ok(!/<@/.test(preview));
    assert.ok(preview.includes('\\*Ana\\*'), 'a name cannot change how the post looks');
    assert.match((await d.desk.command('post'))[0], /already/);
    assert.match((await d.desk.command(''))[0], /already/);
    assert.equal(d.sent.length, 1);
    assert.equal(d.counted, 1);
});
test('`/badges` shows the awards once they are posted, also after a restart. Thank-yous stay out where they are quiet', async () => {
    const d = desk(); await d.desk.command(''); await d.desk.command('post');
    const after = desk({ saved: d.files.at(-1) });
    assert.deepEqual(after.desk.linesFor('cat'), ['🥉 Top Chatter 2026']);
    assert.deepEqual(after.desk.linesFor('dan'), []);
    const helper = desk({ saved: { year: 2026, counted: 'x', posted: 'p1', awards: { 'helping-hand': [{ place: 1, id: 'ana', number: 9 }] } } });
    assert.deepEqual(helper.desk.linesFor('ana'), ['🥇 Helping Hand 2026']);
    assert.deepEqual(helper.desk.linesFor('ana', { hide: ['thanked'] }), []);
});
test('`post` without a count, and a word it does not know', async () => {
    const d = desk();
    assert.match((await d.desk.command('post'))[0], /!yearawards`/);
    assert.match((await d.desk.command('psot'))[0], /!yearawards post/);
    assert.equal(d.counted + d.sent.length, 0);
});
test('Discord does not answer while it counts: nothing is saved', async () => {
    for (const what of ['historyFails', 'membersFail']) {
        const d = desk(); d[what] = new Error('no answer');
        assert.match((await d.desk.command(''))[0], /no answer/);
        assert.equal(d.files.length, 0);
    }
});
test('the file cannot be saved: no post', async () => {
    const d = desk(); d.saves = false;
    assert.match((await d.desk.command(''))[0], /could not save/i);
    assert.match((await d.desk.command('post'))[0], /!yearawards`/);
});
test('the answer to the post got lost: the next try finds it and does not post again', async () => {
    const d = desk(), [preview] = await d.desk.command('');
    d.fails = new Error('timeout'); d.there.push({ id: 'p9', author: { id: 'bot' }, content: preview });
    await d.desk.command('post');
    d.fails = null;
    assert.match((await d.desk.command('post'))[0], /posted/i);
    assert.equal(d.sent.length, 0);
    assert.equal(d.files.at(-1).posted, 'p9');
});
test('Discord refuses the post: it says so, and it can be tried again', async () => {
    const d = desk(); await d.desk.command('');
    d.fails = Object.assign(new Error('Missing Access'), { status: 403 });
    assert.match((await d.desk.command('post'))[0], /Missing Access/);
    d.fails = null;
    await d.desk.command('post');
    assert.equal(d.sent.length, 1);
});
test('a winner left or was forgotten between the preview and the post: it has to be counted again', async () => {
    for (const change of [(d) => { d.people = ['ana', 'ben', 'dan']; }, (d) => { d.out = ['cat']; }]) {
        const d = desk(); await d.desk.command(''); change(d);
        assert.match((await d.desk.command('post'))[0], /again/);
        assert.equal(d.sent.length, 0);
        const [preview] = await d.desk.command('');
        assert.ok(!preview.includes('cat'));
    }
});
test('two commands at once count once', async () => {
    const d = desk(), answers = await Promise.all([d.desk.command(''), d.desk.command('')]);
    assert.equal(d.counted, 1);
    assert.match(answers[1][0], /moment/);
});
test('the longest names still fit one message, and an award without a winner is not in the post', () => {
    const names = new Map(many(30, (i) => [`m${i}`, `${'W'.repeat(30)}${String(i).padStart(2, '0')}`]));
    const three = many(4, (i) => ({ place: i === 3 ? 3 : i + 1, id: `m${i}`, number: 12345 }));
    assert.ok(W.postText(Object.fromEntries(W.AWARDS.map((a) => [a.id, three])), (id) => names.get(id)).length <= 2000);
    assert.ok(!W.postText({ 'top-chatter': three }, (id) => names.get(id)).includes('Guild Expert'));
});
