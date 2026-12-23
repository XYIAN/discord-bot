'use strict';

// Server records: reading a command, the ledger, the texts, and the badge.
//   node xyian-bot-project/test/server-records.test.js
// The commands inside the real bot.js: test/server-records.bot.test.js.

const assert = require('assert');
const { PermissionsBitField } = require('discord.js');
const R = require('../lib/server-records');
const { createRecordDesk } = require('../lib/server-records-desk');
const A = require('../lib/achievements');
const { buildTracks } = require('../lib/achievement-tracks');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const NOW = Date.parse('2026-12-22T20:00:00Z');
const HOUR = 3600e3;
const OFFICIAL = { id: 'off', name: 'official' };
const link = (n) => `https://discord.com/channels/g/c/${n}`;
let n = 0;
/** Submit and approve in one go. */
function hold(state, typeId, value, userId, ts = NOW + (n += 1)) {
    const s = R.submit(state, { typeId, value, userId, username: `${userId}_name`, link: link(n), channelId: 'c', now: ts });
    assert.ok(s.ok, `${typeId} ${value} should be a record`);
    const a = R.approve(s.state, s.entry.id, { by: OFFICIAL, now: ts });
    assert.ok(a.ok, a.reason);
    return a.state;
}
const send = (state, typeId, value, userId, ts = NOW + (n += 1)) => R.submit(state, { typeId, value, userId, username: `${userId}_name`, link: link(n), channelId: 'c', now: ts });

// ── config ──────────────────────────────────────────────────────────────────

test('the record types: complete, unique, in both directions, and every example is readable', () => {
    assert.ok(R.RECORD_TYPES.length >= 5 && R.RECORD_TYPES.length <= 8);
    const names = R.RECORD_TYPES.flatMap((t) => [t.id, ...t.aliases]);
    assert.strictEqual(new Set(names).size, names.length, 'two types answer to the same name');
    for (const t of R.RECORD_TYPES) {
        assert.match(t.id, /^[a-z0-9]+$/);
        assert.ok(['lower', 'higher'].includes(t.better) && R.UNITS[t.unit] && t.label && t.proof && t.emoji, t.id);
        assert.notStrictEqual(R.parseValue(t.example, t.unit), null, `${t.id}: ${t.example}`);
        for (const name of names.filter((x) => t.id === x || t.aliases.includes(x))) assert.strictEqual(R.parseSubmission(`${name} ${t.example}`).type.id, t.id);
    }
    assert.deepStrictEqual(new Set(R.RECORD_TYPES.map((t) => t.better)), new Set(['lower', 'higher']));
});

test('every record badge can be reached with the types there are', () => {
    const badges = Object.values(A.CATALOG).filter((a) => a.stat === 'recordsHeld');
    assert.strictEqual(badges.length, 3);
    assert.strictEqual(Math.min(...badges.map((a) => a.threshold)), 1, 'the first approval already gives one');
    for (const a of badges) assert.ok(a.threshold <= R.RECORD_TYPES.length, `${a.name} needs ${a.threshold} types`);
});

// ── reading a command ───────────────────────────────────────────────────────

test('values: the ways members write them', () => {
    const cases = [
        ['9.8m', 'power', 9800000], ['9,8M', 'power', 9800000], ["2'7m", 'power', 2700000], ['9.812m', 'power', 9812000], ['9.8 million', 'power', 9800000],
        ['9,812,345', 'power', 9812345], ['9.812.345', 'power', 9812345], ['9812345', 'power', 9812345], ['power 9.8m', 'power', 9800000], ['9.8m power', 'power', 9800000],
        ['4120', 'floor', 4120], ['4,120', 'floor', 4120], ['4.120', 'floor', 4120], ['floor 4120', 'floor', 4120], ['4120 finally did it!', 'floor', 4120], ['4120 the best', 'floor', 4120], ['<4120>', 'floor', 4120],
        ['1.5t', 'damage', 1.5e12], ['350b', 'damage', 350e9], ['1,234.56B', 'damage', 1234.56e9], ['267T', 'damage', 267e12],
        ['5,480B', 'damage', 5.48e12], ['12.512t', 'damage', 12.512e12], ['999.9t', 'damage', 999.9e12],
        ['4 120', 'floor', 4120], ['floor 4 120', 'floor', 4120], ['4 120 finally!', 'floor', 4120], ['4120 155 tries', 'floor', 4120], ['9 812 345', 'power', 9812345], ['1 234.5b', 'damage', 1234.5e9],
    ];
    for (const [text, unit, want] of cases) assert.strictEqual(R.parseValue(text, unit), want, text);
});

test('values that cannot be right are refused: no unit, half a floor, nonsense', () => {
    for (const [text, unit] of [['9.8', 'power'], ['9812', 'power'], ['9.8t', 'power'], ['1.5', 'damage'], ['4120.5', 'floor'], ['0', 'floor'], ['99999', 'floor'], ['abc', 'floor'], ['', 'floor'], ['-5', 'floor'], ['1,,2', 'floor'], ['4120x', 'floor'], ['9.8mm', 'power'], ['12,512t', 'damage'], ['12 512t', 'damage']]) {
        assert.strictEqual(R.parseValue(text, unit), null, `${text} as ${unit}`);
    }
});

test('the type may have spaces in it, and the longest name that leaves a value wins', () => {
    const read = (s) => { const { type, valueText } = R.parseSubmission(s); return [type && type.id, valueText]; };
    assert.deepStrictEqual(read('tower 4120'), ['tower', '4120']);
    assert.deepStrictEqual(read('Sky Tower 4120 wow'), ['tower', '4120 wow']);
    assert.deepStrictEqual(read('tower4000 11.2m'), ['tower4000', '11.2m']);
    assert.deepStrictEqual(read('tower 4000 11.2m'), ['tower4000', '11.2m']);
    assert.deepStrictEqual(read('tower 4000'), ['tower', '4000'], 'floor 4000, not a record without a value');
    assert.deepStrictEqual(read('hard mode chapter 150 10.5m'), ['hard150', '10.5m']);
    for (const s of ['4000 finally!', '4000 🎉', '4000 <:pog:1234567890>', '4 000', '4,000 at last']) assert.deepStrictEqual(read(`tower ${s}`), ['tower', s], 'words after the floor do not make it a power record');
    for (const s of ['11.2', 'at 9.8m']) assert.deepStrictEqual(read(`tower 4000 ${s}`), ['tower4000', s], 'a second number is a power, also when it is typed wrong');
    assert.deepStrictEqual(read('sky tower floor 4000 9.8m'), ['tower4000', '9.8m']);
    assert.deepStrictEqual(read('sky tower floor 4000'), ['tower', 'floor 4000']);
    assert.deepStrictEqual(read('campaign 200 finally'), ['campaign200', 'finally'], 'the member is told how to write the power');
    assert.deepStrictEqual(read('<tower> 4120'), ['tower', '4120']);
    assert.deepStrictEqual(read('tower'), ['tower', '']);
    assert.deepStrictEqual(read('campaign 205 9.8m'), [null, ''], 'a chapter without a record is not guessed at');
});

test('R5 is a record and 5 stays a suggestion', () => {
    assert.strictEqual(R.parseRecordId('R5'), 5);
    assert.strictEqual(R.parseRecordId('r12 blurry screenshot'), 12);
    for (const s of ['5', '#5', '5 runes frostshard_rune', 'runes', 'R5x', '']) assert.strictEqual(R.parseRecordId(s), null, s);
});

test('numbers are never rounded, and what is shown can be typed back in', () => {
    assert.strictEqual(R.formatNumber(9800000, 'power'), '9.8M');
    assert.strictEqual(R.formatNumber(9812345, 'power'), '9,812,345');
    assert.strictEqual(R.formatNumber(1.5e12, 'damage'), '1.5T');
    assert.strictEqual(R.formatNumber(4120, 'floor'), '4,120');
    for (const [v, unit] of [[9812000, 'power'], [9812345, 'power'], [1234567e6, 'damage'], [267e12, 'damage'], [4120, 'floor']]) assert.strictEqual(R.parseValue(R.formatNumber(v, unit), unit), v, String(v));
});

// ── the ledger ──────────────────────────────────────────────────────────────

test('higher wins: more beats, the same or less does not', () => {
    const s = hold(R.emptyState(), 'tower', 4100, 'ana');
    assert.strictEqual(send(s, 'tower', 4099, 'ben').reason, 'not-better');
    assert.strictEqual(send(s, 'tower', 4100, 'ben').reason, 'not-better', 'a tie');
    assert.strictEqual(R.currentRecord(hold(s, 'tower', 4101, 'ben'), 'tower').userId, 'ben');
});

test('lower wins: less beats, the same or more does not', () => {
    const s = hold(R.emptyState(), 'campaign200', 9.8e6, 'ana');
    assert.strictEqual(send(s, 'campaign200', 9.9e6, 'ben').reason, 'not-better');
    assert.strictEqual(send(s, 'campaign200', 9.8e6, 'ben').reason, 'not-better', 'a tie');
    assert.strictEqual(R.currentRecord(hold(s, 'campaign200', 9.7e6, 'ben'), 'campaign200').userId, 'ben');
});

test('an official cannot approve their own record, and it stays in the queue', () => {
    const { state, entry } = send(R.emptyState(), 'tower', 4100, 'off');
    assert.strictEqual(R.approve(state, entry.id, { by: OFFICIAL, now: NOW }).reason, 'own');
    assert.strictEqual(R.pending(state).length, 1);
    assert.ok(R.approve(state, entry.id, { by: { id: 'other', name: 'other' }, now: NOW }).ok);
});

test('two approvals of one type in a row: both kept when each beats the last', () => {
    let s = send(send(R.emptyState(), 'tower', 4100, 'ana').state, 'tower', 4200, 'ben').state;
    for (const id of [1, 2]) s = R.approve(s, id, { by: OFFICIAL, now: NOW + id }).state;
    assert.deepStrictEqual(R.history(s, 'tower').map((e) => [e.userId, e.value]), [['ana', 4100], ['ben', 4200]]);
    assert.strictEqual(R.currentRecord(s, 'tower').userId, 'ben');
});

test('two approvals of one type in a row: the second is stopped when the first overtook it', () => {
    let s = send(send(R.emptyState(), 'tower', 4100, 'ana').state, 'tower', 4200, 'ben').state;
    s = R.approve(s, 2, { by: OFFICIAL, now: NOW }).state;
    const late = R.approve(s, 1, { by: OFFICIAL, now: NOW + 1 });
    assert.strictEqual(late.reason, 'not-better');
    assert.strictEqual(late.current.userId, 'ben');
    assert.strictEqual(R.history(s, 'tower').length, 1);
});

test('the same record cannot be approved, rejected or counted twice', () => {
    const s = hold(R.emptyState(), 'tower', 4100, 'ana');
    assert.strictEqual(R.approve(s, 1, { by: OFFICIAL, now: NOW }).reason, 'settled');
    assert.strictEqual(R.reject(s, 1, { by: OFFICIAL, now: NOW, reason: 'x' }).reason, 'settled');
    assert.strictEqual(R.approve(s, 99, { by: OFFICIAL, now: NOW }).reason, 'unknown');
    assert.strictEqual(R.approve(s, null, { by: OFFICIAL, now: NOW }).reason, 'unknown');
});

test('a second try at the same type replaces the one that is waiting; other types and members are left alone', () => {
    let s = send(R.emptyState(), 'tower', 4100, 'ana').state;
    s = send(s, 'tower', 4050, 'ben').state;
    s = send(s, 'jungle', 1900, 'ana').state;
    const again = send(s, 'tower', 4110, 'ana');
    assert.strictEqual(again.replaced.id, 1);
    assert.deepStrictEqual(again.alsoWaiting.map((e) => e.id), [2]);
    assert.deepStrictEqual(R.pending(again.state).map((e) => e.id), [2, 3, 4]);
    assert.match(R.text.settled(again.state.entries[0]), /replaced by a newer one/);
});

test('the daily limit counts one member over 24 hours', () => {
    let s = R.emptyState();
    for (let i = 0; i < R.DAILY_MAX; i++) s = send(s, 'tower', 4000 + i, 'ana', NOW + i).state;
    assert.strictEqual(send(s, 'tower', 4500, 'ana', NOW + HOUR).reason, 'daily-limit');
    assert.ok(send(s, 'tower', 4500, 'ben', NOW + HOUR).ok);
    assert.ok(send(s, 'tower', 4500, 'ana', NOW + 25 * HOUR).ok);
});

test('removing a wrong record brings back the one before it, and the ledger keeps every entry', () => {
    let s = hold(hold(R.emptyState(), 'tower', 4100, 'ana'), 'tower', 9000, 'ben');
    const gone = R.remove(s, 2, { by: OFFICIAL, now: NOW, reason: 'edited picture' });
    assert.ok(gone.wasCurrent);
    assert.strictEqual(gone.current.userId, 'ana');
    s = gone.state;
    assert.strictEqual(R.currentRecord(s, 'tower').value, 4100);
    assert.strictEqual(s.entries.length, 2);
    assert.strictEqual(s.entries[1].status, 'removed');
    assert.strictEqual(R.remove(s, 2, { by: OFFICIAL, now: NOW, reason: 'x' }).reason, 'not-approved');
    assert.strictEqual(send(s, 'tower', 4200, 'cal').entry.id, 3, 'a number is never used twice');
});

test('nothing changes the state it was given', () => {
    const s = hold(R.emptyState(), 'tower', 4100, 'ana');
    const before = JSON.stringify(s);
    const next = send(s, 'tower', 4200, 'ben').state;
    R.approve(next, 2, { by: OFFICIAL, now: NOW }); R.reject(next, 2, { by: OFFICIAL, now: NOW, reason: 'x' }); R.remove(s, 1, { by: OFFICIAL, now: NOW, reason: 'x' });
    assert.strictEqual(JSON.stringify(s), before);
    assert.strictEqual(R.pending(next).length, 1);
});

test('the badge counts different types, not approvals: one floor at a time earns nothing extra', () => {
    let s = R.emptyState();
    for (let f = 4001; f < 4008; f++) s = hold(s, 'tower', f, 'ana', NOW + f * 25 * HOUR);
    assert.deepStrictEqual(R.recordsHeld(s), { ana: { username: 'ana_name', count: 1 } });
    s = hold(hold(s, 'jungle', 1900, 'ana', NOW + 5000 * 25 * HOUR), 'tower', 4100, 'ben', NOW + 5001 * 25 * HOUR);
    assert.strictEqual(R.recordsHeld(s).ana.count, 2, 'a record that was beaten since still counts');
});

test('the embeds stay inside what Discord accepts, with every board full', () => {
    let s = R.emptyState();
    let ts = NOW;
    const id = (i) => `1${String(i).padStart(18, '0')}`;
    const long = 'https://discord.com/channels/1419944148701679686/1424329611969433703/1580722084126924821';
    for (const t of R.RECORD_TYPES) {
        for (let i = 0; i < 14; i++) {
            const value = t.unit === 'power' ? 99123456 - i * 1001 : t.unit === 'damage' ? 123456789012345 + i * 1001 : 1000 + i;
            const sent = R.submit(s, { typeId: t.id, value, userId: id(i), username: 'a'.repeat(32), link: long, channelId: 'c', now: ts += 25 * HOUR });
            s = R.approve(sent.state, sent.entry.id, { by: OFFICIAL, now: ts }).state;
        }
    }
    for (let i = 20; i < 40; i++) s = send(s, 'tower', 5000 + i, id(i), ts += 1).state;
    for (const e of [R.recordsEmbed(s), R.pendingEmbed(s), ...R.RECORD_TYPES.map((t) => R.historyEmbed(s, t))]) assert.ok(e.description.length <= 4096, `${e.title}: ${e.description.length}`);
    assert.match(R.historyEmbed(s, R.RECORD_TYPES[0]).description, /and 4 older/);
    assert.match(R.pendingEmbed(s).description, /and 5 more/);
});

// ── the badge and the rebuild ───────────────────────────────────────────────

const TRACKS = buildTracks({ strategy: ['s'], communityExclude: ['debug'], crossServer: 'cs', clips: 'clips', dabCorner: 'dab', archAi: 'ai', runeBuilds: 'runes', guildHalls: ['hall'] });
const user = (state, id = 'ana') => state.tracks.records && state.tracks.records.users[id];
const threeTypes = () => hold(hold(hold(R.emptyState(), 'tower', 4100, 'ana'), 'jungle', 1900, 'ana'), 'tide', 2e12, 'ana');

test('A REBUILD KEEPS THE BADGE: approvals are not messages, so the count is carried over', () => {
    const state = A.emptyState();
    const { unlocked } = A.syncRecordsHeld(state, TRACKS, R.recordsHeld(threeTypes()), { ts: NOW });
    assert.deepStrictEqual(unlocked.map((u) => u.achievement.id), ['record-holder', 'triple-crown']);
    const events = [{ type: 'message', userId: 'ana', username: 'ana', channelId: 's', parentId: null, ts: NOW }];
    let rebuilt = A.rebuild(state, TRACKS, events, '2026-12-23T00:00:00Z');
    rebuilt = A.rebuild(rebuilt, TRACKS, events, '2026-12-24T00:00:00Z');         // and again
    assert.strictEqual(user(rebuilt).recordsHeld, 3);
    assert.deepStrictEqual(user(rebuilt).unlocked, user(state).unlocked);
    assert.strictEqual(rebuilt.tracks.community.users.ana.msgs, 1, 'the messages were replayed');
    assert.deepStrictEqual(A.syncRecordsHeld(rebuilt, TRACKS, R.recordsHeld(threeTypes()), { ts: NOW }), { unlocked: [], revoked: [], changed: false }, 'and the ledger agrees with it');
    assert.deepStrictEqual(A.waitingForRebuild(rebuilt, TRACKS), []);
});

test('the badge is worked out again from the ledger: running it twice adds nothing, a lost store comes back', () => {
    const held = R.recordsHeld(threeTypes());
    const state = A.emptyState();
    assert.ok(A.syncRecordsHeld(state, TRACKS, held, { ts: NOW }).changed);
    assert.deepStrictEqual(A.syncRecordsHeld(state, TRACKS, held, { ts: NOW }), { unlocked: [], revoked: [], changed: false });
    const lost = A.rebuild(A.emptyState(), TRACKS, [], '2026-12-23T00:00:00Z');
    assert.strictEqual(user(lost), undefined);
    A.syncRecordsHeld(lost, TRACKS, held, { ts: NOW });
    assert.ok(user(lost).unlocked['triple-crown']);
});

test('the release does not ask for a rebuild on account of records', () => {
    const old = A.rebuild(null, TRACKS, [], 'x');
    old.rebuiltTracks = old.rebuiltTracks.filter((t) => t !== 'records');
    old.rebuiltStats = old.rebuiltStats.filter((s) => s !== 'recordsHeld');
    assert.deepStrictEqual(A.waitingForRebuild(old, TRACKS), []);
});

test('only a removed record takes a badge back, and only from that member', () => {
    const state = A.emptyState();
    let ledger = hold(threeTypes(), 'mi', 2e12, 'ben');
    A.syncRecordsHeld(state, TRACKS, R.recordsHeld(ledger), { ts: NOW });
    user(state, 'ben').unlocked['triple-crown'] = 'earned when it took one';           // as after a raised threshold
    ledger = R.remove(ledger, 3, { by: OFFICIAL, now: NOW, reason: 'x' }).state;
    const { revoked } = A.syncRecordsHeld(state, TRACKS, R.recordsHeld(ledger), { ts: NOW, revokeFor: 'ana' });
    assert.deepStrictEqual(revoked.map((r) => [r.userId, r.achievement.id]), [['ana', 'triple-crown']]);
    assert.ok(user(state).unlocked['record-holder']);
    assert.ok(user(state, 'ben').unlocked['triple-crown']);
    assert.strictEqual(user(A.rebuild(state, TRACKS, [], 'x')).unlocked['triple-crown'], undefined, 'a rebuild does not bring it back');
});

test('no other track records it, so #dab-corner and the rest stay as they were', () => {
    const recording = Object.entries(TRACKS).filter(([, t]) => (t.stats || []).includes('recordsHeld')).map(([id]) => id);
    assert.deepStrictEqual(recording, ['records']);
    const state = A.emptyState();
    A.syncRecordsHeld(state, TRACKS, { ana: { username: 'ana', count: 1 } }, { ts: NOW });
    assert.deepStrictEqual(Object.keys(state.tracks), ['records']);
});

// ── the desk: restart, failed save, two at once ─────────────────────────────

function deskOn(disk, over = {}) {
    const log = { review: [], staff: [], feed: [], dm: [], badges: 0 };
    const desk = createRecordDesk({
        load: () => (disk.json ? JSON.parse(disk.json) : R.emptyState()),
        save: (s) => { if (disk.full) return false; disk.json = JSON.stringify(s); return true; },
        hasImage: (m) => m.image !== false,
        sendToReview: async (p) => { log.review.push(p.content); return {}; },
        sendToLog: async (p) => { log.staff.push(p.content); return {}; },
        isModerator: () => true, isAdmin: () => true, deny: async () => 'denied', roleNames: {},
        feedId: 'feed', publicChannelId: 'open', commandChannelId: 'bots', isGeneral: () => false,
        fetchChannel: async (id) => ({ id, name: id, send: async (p) => { log.feed.push(p); } }),
        fetchUser: async () => ({ send: async (p) => { log.dm.push(p.content); } }),
        syncBadges: () => { log.badges++; return { unlocked: [], revoked: [] }; },
        announceUnlocks: async () => {}, now: () => NOW + (n += 1), ...over,
    });
    return { desk, log };
}
/** `seen`: what @everyone may do there. discord.js answers for a thread with its parent's permissions, and null when it has none. */
const EVERYONE = { id: 'g' };
const channel = (seen = ['ViewChannel'], type = 0) => ({ id: 'c', type, permissionsFor: (who) => (who === EVERYONE && seen ? new PermissionsBitField(seen) : null) });
const message = (id, over = {}) => ({ author: { id, username: `${id}_name` }, member: {}, guild: { roles: { everyone: EVERYONE } }, channel: channel(), url: link(id), said: [], async reply(p) { this.said.push(p.content || p.embeds[0]); return p; }, ...over });
const say = async (desk, cmd, id, argText, over) => { const m = message(id, over); await desk[cmd](m, argText); return m.said[0]; };

test('A RESTART between the submission and the approval loses nothing and doubles nothing', async () => {
    const disk = {};
    await say(deskOn(disk).desk, 'submit', 'ana', 'tower 4100');
    const after = deskOn(disk);                                                          // a new process, same file
    assert.match(await say(after.desk, 'approve', 'off', 'R1'), /R1 approved/);
    assert.strictEqual(after.log.feed.length, 1);
    const again = deskOn(disk);
    assert.match(await say(again.desk, 'approve', 'off', 'R1'), /not waiting any more: it was approved by off_name/);
    assert.strictEqual(again.log.feed.length, 0);
    assert.deepStrictEqual(again.desk.held(), { ana: { username: 'ana_name', count: 1 } });
});

test('a channel that not everyone can open is refused, because the message link is the proof', async () => {
    const disk = {};
    const { desk, log } = deskOn(disk);
    const closed = { 'hidden channel': channel([]), 'other permissions only': channel(['SendMessages']), 'private thread in a public channel': channel(['ViewChannel'], 12), 'thread without a parent': channel(null, 11) };
    for (const [what, where] of Object.entries(closed)) assert.match(await say(desk, 'submit', 'ana', 'tower 4100', { channel: where }), /Not everyone can open this channel.*<#open>/, what);
    assert.match(await say(desk, 'list', 'ana', 'tower 4100', { channel: channel([]) }), /Not everyone can open this channel/, '"!records tower 4100" with a screenshot is the same submission');
    assert.deepStrictEqual([disk.json, log.review], [undefined, []], 'nothing is saved and no official is asked');
    assert.match(await say(desk, 'submit', 'ana', 'tower 4100', { channel: channel(['ViewChannel'], 11) }), /Sent to the officials/, 'a public thread is fine');
});

test('two officials approving at the same moment: one announcement', async () => {
    const { desk, log } = deskOn({});
    await say(desk, 'submit', 'ana', 'tower 4100');
    const answers = await Promise.all([say(desk, 'approve', 'off', 'R1'), say(desk, 'approve', 'off2', 'R1')]);
    assert.strictEqual(log.feed.length, 1);
    assert.strictEqual(answers.filter((a) => /R1 approved/.test(a)).length, 1, answers.join(' | '));
    assert.strictEqual(answers.filter((a) => /not waiting any more/.test(a)).length, 1);
});

test('when the write fails nothing has happened, and the member or official is told', async () => {
    const disk = {};
    const { desk, log } = deskOn(disk);
    disk.full = true;
    assert.match(await say(desk, 'submit', 'ana', 'tower 4100'), /could not save/);
    assert.strictEqual(log.review.length, 0);
    disk.full = false;
    await say(desk, 'submit', 'ana', 'tower 4100');
    disk.full = true;
    assert.match(await say(desk, 'approve', 'off', 'R1'), /could not save/);
    assert.deepStrictEqual([log.feed.length, log.badges], [0, 0]);
    disk.full = false;
    assert.match(await say(desk, 'approve', 'off', 'R1'), /R1 approved/, 'and it can be approved after that');
});

test('the review channel is down: the member is told what to do, and the record waits', async () => {
    const { desk } = deskOn({}, { sendToReview: async () => null });
    assert.match(await say(desk, 'submit', 'ana', 'tower 4100'), /could not reach the officials.*!records pending/);
    assert.match((await say(desk, 'list', 'off', 'pending', { image: false })).description, /\*\*R1\*\*/);
});

test('#achievements is gone: the channel the member used gets the announcement', async () => {
    const posts = [];
    const err = console.error; console.error = () => {};
    try {
        const { desk } = deskOn({}, { fetchChannel: async (id) => (id === 'feed' ? null : { id, send: async () => { posts.push(id); } }) });
        await say(desk, 'submit', 'ana', 'tower 4100');
        assert.match(await say(desk, 'approve', 'off', 'R1'), /Announced in <#c>/);
        assert.deepStrictEqual(posts, ['c']);
        const { desk: nowhere } = deskOn({}, { fetchChannel: async () => null });
        await say(nowhere, 'submit', 'ana', 'tower 4100');
        assert.match(await say(nowhere, 'approve', 'off', 'R1'), /It counts, but I could not post/);
    } finally { console.error = err; }
});

test('a reject with closed DMs asks the official to pass it on', async () => {
    const { desk } = deskOn({}, { fetchUser: async () => ({ send: async () => { throw new Error('Cannot send messages to this user'); } }) });
    await say(desk, 'submit', 'ana', 'tower 4100');
    assert.match(await say(desk, 'reject', 'off', 'R1 too blurry'), /Reason: too blurry\nTheir DMs are closed/);
});

test('a damaged file starts empty instead of crashing the bot', () => {
    assert.deepStrictEqual(deskOn({ json: '{"version":1}' }).desk.held(), {});
    assert.deepStrictEqual(deskOn({ json: 'null' }).desk.held(), {});
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.message}`); }
    }
    console.log(failed ? `${failed} of ${tests.length} FAILED` : `server-records.test.js: all ${tests.length} passed`);
    process.exitCode = failed ? 1 : 0;
})();
