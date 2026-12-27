'use strict';

// Open requests: the rules and the texts. Pure, so nothing here talks to Discord. Run:
//   node xyian-bot-project/test/open-requests.test.js
// What the bot does with them on Discord: open-requests.bot.test.js.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const R = require('../lib/open-requests');

let passed = 0;
const test = (name, fn) => {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
};

const HOUR = 60 * 60 * 1000, DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-23T18:00:00Z');            // 10 AM in Los Angeles
const GIVEN = { how: 'given', guild: 'xyian', by: '71' }, HANDLED = { how: 'handled', by: '71' }, REMOVED = { how: 'removed', by: '71' };

/** A state with one open request for each of these: { userId: hours ago }. */
const asked = (hoursAgo, state = R.emptyState()) => Object.entries(hoursAgo).reduce((s, [userId, h]) => R.add(s, { userId, at: NOW - h * HOUR, now: NOW, via: 'reaction' }), state);
const idOf = (state, userId) => R.newestOf(state, userId).id;
const closed = (state, userId, answer = GIVEN, now = NOW) => R.close(state, idOf(state, userId), { ...answer, now });
/** With a post that shows them, and what it looks like. */
function withPost(state, more = {}) {
    const post = { key: R.newId(state, NOW), ids: R.waiting(state).map((r) => r.id), channelId: '5', messageId: '6', done: 0, at: NOW, ...more };
    return { post, state: { ...state, posts: [...state.posts, post] } };
}
const names = (userId) => [`m${userId}`];

/** Everything in a message that Discord counts as a part. */
const partsOf = (components) => components.flatMap((c) => [c, ...partsOf(c.components || [])]);
const textOf = (message) => message.content ?? partsOf(message.components).filter((c) => c.type === 10).map((c) => c.content).join('\n');
const buttonsOf = (message) => partsOf(message.components).filter((c) => c.type === 2);

// ── Asking ──────────────────────────────────────────────────────────────────

test('a ⚔️ goes to the officials the first time, and again only after a week', () => {
    const why = (state, asked, now = NOW) => R.heldBack(state, '1', { asked, now });
    assert.strictEqual(why(R.emptyState()), null);
    const s = asked({ 1: 0 });
    assert.strictEqual(why(s, NOW, NOW + 7 * DAY - 1), 'waiting');
    assert.strictEqual(why(s, NOW, NOW + 7 * DAY), null);
    assert.strictEqual(why(closed(s, '1', HANDLED), NOW, NOW + 7 * DAY - 1), 'handled', 'an official has answered it, and the member must not hear that it is still with them');
    assert.strictEqual(why(closed(s, '1', HANDLED), NOW, NOW + 7 * DAY), null);
    assert.strictEqual(why(R.emptyState(), NOW - DAY), 'waiting', 'what is saved about the welcome message still counts');
    assert.strictEqual(R.heldBack(s, '2', { now: NOW }), null, 'somebody else');
});
test('whom an official put on the list: while that is open the officials know about them. After "Handled" their first ⚔️ counts', () => {
    const s = R.add(R.emptyState(), { userId: '1', at: NOW, via: 'official', by: '71' }), later = { now: NOW + DAY };
    assert.strictEqual(R.heldBack(s, '1', later), 'waiting');
    assert.strictEqual(R.heldBack(closed(s, '1', HANDLED), '1', later), null);
    assert.strictEqual(R.heldBack(closed(s, '1', HANDLED), '1', { ...later, asked: NOW - DAY }), 'handled', 'not when they had pressed before that');
    assert.strictEqual(R.heldBack(closed(R.ask(s, '1', NOW), '1', HANDLED), '1', later), 'handled', 'nor when they pressed while it was open');
});
test('a handled request holds a ⚔️ back only until they had the role or were gone', () => {
    const s = closed(asked({ 1: 1, 2: 8 * 24, 3: 1 }), '1', HANDLED), all = closed(s, '2', HANDLED);
    assert.deepStrictEqual(R.handledLately(all, NOW).map((r) => r.userId), ['1'], 'the one from last week holds nothing back any more, and the open one is no such');
    const over = R.setOver(all, idOf(all, '1'));
    assert.deepStrictEqual(R.handledLately(over, NOW), []);
    assert.strictEqual(R.heldBack(over, '1', { asked: NOW - HOUR, now: NOW }), null);
    assert.deepStrictEqual(R.newestOf(over, '1').closed, { how: 'handled', at: NOW, by: '71', over: true });
});
test('"Remove" holds a ⚔️ back exactly as "Handled" does, and is saved as something else', () => {
    const s = asked({ 1: 0 }), gone = closed(s, '1', REMOVED);
    assert.deepStrictEqual(gone.requests[0].closed, { how: 'removed', at: NOW, by: '71' });
    for (const [state, asked, now, why] of [[gone, NOW, NOW + 7 * DAY - 1, 'handled'], [gone, NOW, NOW + 7 * DAY, null]]) assert.strictEqual(R.heldBack(state, '1', { asked, now }), why);
    assert.deepStrictEqual(R.handledLately(gone, NOW + DAY).map((r) => r.userId), ['1'], 'the desk looks whether they get the role or leave');
    assert.strictEqual(R.heldBack(R.setOver(gone, idOf(gone, '1')), '1', { asked: NOW, now: NOW + DAY }), null);
    const put = closed(R.add(R.emptyState(), { userId: '1', at: NOW, via: 'official', by: '71' }), '1', REMOVED);
    assert.strictEqual(R.heldBack(put, '1', { now: NOW + DAY }), null, 'they never pressed, so their first ⚔️ counts');
});
test('whoever lost the role, or left and came back, can ask at once: the officials have nothing from them', () => {
    const s = asked({ 1: 1 });
    for (const how of [GIVEN, { how: 'verified', guild: 'projectxy' }, { how: 'left' }]) assert.strictEqual(R.heldBack(closed(s, '1', how), '1', { asked: NOW - HOUR, now: NOW }), null, how.how);
});
test('asking again keeps the place in the list while the first request is open, and makes a new one after that', () => {
    const s = asked({ 1: 9 * 24 }), again = R.ask(s, '1', NOW);
    assert.strictEqual(again.requests.length, 1);
    assert.deepStrictEqual([again.requests[0].at, again.requests[0].again], [NOW - 9 * DAY, NOW]);
    assert.strictEqual(R.heldBack(again, '1', { now: NOW + DAY }), 'waiting', 'the week counts from the last time');
    const anew = R.ask(closed(s, '1'), '1', NOW);
    assert.strictEqual(anew.requests.length, 2);
    assert.strictEqual(R.openOf(anew, '1').at, NOW);
    assert.notStrictEqual(anew.requests[0].id, anew.requests[1].id);
});
test('a post that Discord refused: everything is as before, unless it was answered meanwhile', () => {
    const first = R.ask(R.emptyState(), '1', NOW), { id } = first.requests[0];
    const { state, post } = withPost(first);
    assert.deepStrictEqual(R.takeBack(state, id, post.key, null), R.emptyState());
    const old = asked({ 1: 9 * 24 }), again = withPost(R.ask(old, '1', NOW));
    assert.deepStrictEqual(R.takeBack(again.state, idOf(old, '1'), again.post.key, old.requests[0]), old);
    assert.ok(R.takeBack(closed(state, '1'), id, post.key, null).requests[0].closed, 'the answer stays');
});
test('of two answers the first one counts', () => {
    const s = closed(asked({ 1: 1 }), '1');
    assert.strictEqual(R.close(s, idOf(s, '1'), { how: 'handled', by: '72', now: NOW + 1 }), s);
    assert.strictEqual(R.close(s, 'gone', { how: 'handled', by: '72', now: NOW }), s);
});
test('requests from before there was a list are taken over: the newest of each member, and only with a time', () => {
    const welcomes = [{ userId: '1', asked: NOW - 3 * DAY }, { userId: '1', asked: NOW - DAY }, { userId: '2' }, { userId: '3', asked: true }, { userId: '4', asked: NOW - 2 * DAY }, { asked: NOW }];
    const s = R.takeOver(asked({ 4: 1 }), welcomes, NOW);
    assert.deepStrictEqual(R.waiting(s).map((r) => [r.userId, r.at]), [['1', NOW - DAY], ['4', NOW - HOUR]]);
    assert.ok(s.adopted);
});
test('closed requests are kept for 30 days and then gone, with everything about them', () => {
    const two = asked({ 1: 1, 2: 1 });
    const { state } = withPost(closed(two, '1'), { ids: [idOf(two, '1')], done: 1 });
    assert.strictEqual(R.cleanUp(state, NOW + 30 * DAY - 1), state, 'nothing to do, nothing to save');
    const later = R.cleanUp(state, NOW + 30 * DAY);
    assert.deepStrictEqual(later.requests.map((r) => r.userId), ['2'], 'an open one stays for as long as it takes');
    assert.deepStrictEqual(later.posts, []);
    assert.ok(!JSON.stringify(later).includes('"71"'), 'the official who answered it, too');
});

// ── Forgetting somebody ─────────────────────────────────────────────────────

/** 1 waits, 2 was answered by 71, 3 was put on the list by 71 and waits, 4 was put there by 71 and handled by 72. */
function busyDay() {
    let s = closed(asked({ 1: 30, 2: 20 }), '2');
    s = R.add(s, { userId: '3', at: NOW - 9 * HOUR, now: NOW, via: 'official', by: '71' });
    s = closed(R.add(s, { userId: '4', at: NOW - 8 * HOUR, now: NOW, via: 'official', by: '71' }), '4', { how: 'handled', by: '72' });
    s = { ...s, day: '2026-12-23', adopted: 5 };
    const post = (key, users, more) => ({ key, ids: users.map((u) => idOf(s, u)), channelId: '5', messageId: `m${key}`, at: NOW, done: users.filter((u) => R.newestOf(s, u).closed).length, ...more });
    return { ...s, posts: [post('own1', ['1']), post('own2', ['2']), post('list', ['1', '2', '3', '4'], { list: true, day: '2026-12-23' }), post('own4', ['4'])] };
}
const nameless = (r) => { const { by, ...rest } = r; return rest; };
test('forgotten: their requests go, open and answered, and everything about the others stays', () => {
    const s = busyDay();
    for (const [userId, posts] of [['1', ['own1', 'list']], ['2', ['own2', 'list']]]) {
        const after = R.withoutMember(s, userId);
        assert.deepStrictEqual(after.requests, s.requests.filter((r) => r.userId !== userId));
        assert.deepStrictEqual([after.day, after.adopted], ['2026-12-23', 5], 'or the list would come twice, and the old requests would be taken over again');
        assert.deepStrictEqual(after.posts.filter((p) => R.isStale(after, p)).map((p) => p.key), posts, 'only the posts that show them are written again');
        assert.strictEqual(R.withoutMember(after, userId), after, 'nothing to do the second time');
    }
    assert.strictEqual(R.withoutMember(s, '9'), s);
});
test('an official is forgotten: the requests of the others are as useful as before, only without who it was', () => {
    const s = busyDay(), after = R.withoutMember(s, '71');
    const [one, two, three, four] = s.requests;
    assert.deepStrictEqual(after.requests, [one, { ...two, closed: nameless(two.closed) }, nameless(three), nameless(four)]);
    assert.deepStrictEqual(R.waiting(after).map((r) => r.id), R.waiting(s).map((r) => r.id), 'the same people wait, in the same order');
    for (const [userId, now] of [['1', NOW], ['2', NOW], ['3', NOW + HOUR], ['4', NOW + HOUR]]) assert.strictEqual(R.heldBack(after, userId, { now }), R.heldBack(s, userId, { now }), userId);
    assert.deepStrictEqual(R.handledLately(after, NOW).map((r) => r.id), R.handledLately(s, NOW).map((r) => r.id));
    assert.deepStrictEqual(after.posts.filter((p) => R.isStale(after, p)).map((p) => p.key), ['own2', 'list', 'own4']);
    assert.ok(!JSON.stringify(after).includes('"71"'));
    assert.strictEqual(R.withoutMember(s, '72').requests[3].by, '71', 'the other official stays');
});
test('Discord refuses the post for a second ⚔️, and the official who put them on the list was forgotten in between: the request is as before, and the name stays away', () => {
    for (const more of [{}, { again: NOW - 8 * DAY }]) {
        const put = R.add(R.emptyState(), { userId: '1', at: NOW - 9 * DAY, now: NOW, via: 'official', by: '71', ...more }), before = put.requests[0];
        const { state, post } = withPost(R.ask(put, '1', NOW)), refused = (s) => R.takeBack(s, before.id, post.key, before);
        assert.deepStrictEqual(refused(state).requests, [before]);
        assert.deepStrictEqual(refused(R.withoutMember(state, '71')).requests, [nameless(before)]);
        assert.deepStrictEqual(refused(R.withoutMember(state, '1')).requests, [], 'the member was forgotten: there is no request to go back to');
    }
});
test('what officials read then: no name, no tag, and no sentence with a hole in it', () => {
    const s = busyDay(), list = s.posts[2], text = (state, key) => textOf(R.render(state, state.posts.find((p) => p.key === key), names));
    const gone = R.withoutMember(s, '1');
    assert.strictEqual(text(gone, 'own1'), '⚔️ **Guild verification request**\n🧹 The bot has deleted this request.');
    assert.deepStrictEqual(R.render(gone, gone.posts[0], names).components, [], 'no buttons');
    assert.ok(!/<@1>|m1`/.test(text(gone, 'list')));
    assert.match(text(gone, 'list'), /^### ⚔️ 1 member is waiting to be verified/);
    const after = R.withoutMember(s, '71');
    assert.match(text(after, 'own2'), /: \*\*XYIAN Guild Verified\*\*, by an official$/);
    assert.match(text(after, 'list'), /`m3` · <@3> · added by an official <t:\d+:R>/);
    assert.match(textOf(R.render(R.withoutMember(s, '72'), list, names)), /☑️ `m4` · <@4>: handled by an official/);
    const pressed = R.ask(after, '3', NOW), { state, post } = withPost(pressed, { ids: [idOf(pressed, '3')] });
    assert.match(textOf(R.render(state, post, names)), /pressed ⚔️ to be verified\. An official put them on the list <t:\d+:R>\./);
    assert.strictEqual(R.text.tooLate({ userId: '2', closed: after.requests[1].closed }, '72'), 'ℹ️ An official was faster: <@2> has the role **XYIAN Guild Verified** now.');
    assert.match(R.text.putOn({ added: [], there: [after.requests[2]], verified: [], problems: [] }), /<@3> \(added by an official <t:\d+:R>\)/);
    const nobody = ['1', '2', '3', '4'].reduce(R.withoutMember, s);
    assert.strictEqual(text(nobody, 'list'), '### ✅ Nobody is on this list any more');
    for (const state of [gone, after, nobody]) for (const p of state.posts) assert.doesNotMatch(JSON.stringify(R.render(state, p, names)), /undefined|null|<@>/);
});
test('a post that could not be written again yet is not lost, however old its request is', () => {
    const s = R.withoutMember(busyDay(), '1'), cleaned = R.cleanUp(s, NOW + 31 * DAY);
    assert.deepStrictEqual(cleaned.posts.map((p) => p.key), ['own1', 'list']);
    const written = R.setPost(s, 'own1', { done: 1 });
    assert.ok(!R.isStale(written, written.posts[0]));
    assert.ok(!R.cleanUp(written, NOW).posts.some((p) => p.key === 'own1'), 'and then it goes');
});

// ── The list of the day ─────────────────────────────────────────────────────

/** Every quarter of an hour of a time, and when the list is due the first time. */
const firstDue = (from, state = {}) => { for (let t = Date.parse(from); ; t += 15 * 60000) if (R.dueDay(state, t)) return new Date(t).toISOString(); };
test('it is due at 9 AM in Los Angeles, in winter and in summer', () => {
    assert.strictEqual(firstDue('2026-12-23T08:00:00Z'), '2026-12-23T17:00:00.000Z');
    assert.strictEqual(firstDue('2027-07-01T07:00:00Z'), '2027-07-01T16:00:00.000Z');
});
test('also on the two days when the clock changes', () => {
    assert.strictEqual(firstDue('2027-03-14T08:00:00Z'), '2027-03-14T16:00:00.000Z', 'summer time starts at 2 AM');
    assert.strictEqual(firstDue('2027-11-07T07:00:00Z'), '2027-11-07T17:00:00.000Z', 'it ends at 2 AM');
    assert.strictEqual(firstDue('2027-03-14T16:00:00Z', { day: '2027-03-14' }), '2027-03-15T16:00:00.000Z', 'once on that day');
    assert.strictEqual(firstDue('2027-11-07T17:00:00Z', { day: '2027-11-07' }), '2027-11-08T17:00:00.000Z');
});
test('once a day, and later on the same day when the bot was not there at 9', () => {
    const at = (t, state = {}) => R.dueDay(state, Date.parse(t));
    assert.strictEqual(at('2026-12-24T07:45:00Z'), '2026-12-23', 'a quarter to midnight');
    assert.strictEqual(at('2026-12-24T07:45:00Z', { day: '2026-12-23' }), null);
    assert.strictEqual(at('2026-12-24T08:00:00Z'), null, 'midnight: too late for that day, too early for the next one');
    assert.strictEqual(at('2026-12-24T17:00:00Z', { day: '2026-12-23' }), '2026-12-24');
});
test('on it: whoever is still waiting, the oldest first. A request whose own post is younger than 12 hours is not', () => {
    const s = closed(asked({ 1: 13, 2: 50, 3: 11, 4: 20, 5: 12 }), '4');
    const own = withPost(s, { ids: ['1', '2', '3', '4', '5'].map((u) => idOf(s, u)) }).state;
    assert.deepStrictEqual(R.forToday(own, NOW).map((r) => r.userId), ['2', '1', '5']);
    assert.deepStrictEqual(R.forToday(s, NOW).map((r) => r.userId), ['2', '1', '5', '3'], 'without a post of its own nobody has seen it yet');
    const lost = withPost(s, { ids: [idOf(s, '3')], messageId: null }).state;
    assert.ok(R.forToday(lost, NOW).some((r) => r.userId === '3'), 'nor when nobody knows whether the post is there');
});

// ── Posts ───────────────────────────────────────────────────────────────────

test('a new list takes the place of the old ones once it is there, and its day is done', () => {
    const s = asked({ 1: 20 });
    let { state } = withPost(s, { key: 'own' });
    state = withPost(state, { key: 'old', list: true, day: '2026-12-22' }).state;
    state = withPost(state, { key: 'new', list: true, day: '2026-12-23', messageId: null }).state;
    assert.ok(state.posts.every((p) => !p.drop));
    const after = R.posted(state, 'new', '7');
    assert.deepStrictEqual(after.posts.map((p) => [p.key, Boolean(p.drop)]), [['own', false], ['old', true], ['new', false]]);
    assert.strictEqual(after.day, '2026-12-23');
    assert.strictEqual(R.posted(after, 'gone', '8'), after);
    const late = R.posted(withPost({ ...after, posts: [{ ...after.posts[2], key: 'lost', messageId: null, day: '2026-12-22' }, ...after.posts] }, { key: 'x' }).state, 'lost', '9');
    assert.deepStrictEqual(late.posts.filter((p) => p.drop).map((p) => p.key), ['lost', 'old'], 'an older one that is found later does not push the newest out');
    assert.strictEqual(late.day, '2026-12-23');
});
test('a day without a list is done too, and the old one goes, unless somebody on it is still waiting', () => {
    const { state } = withPost(asked({ 1: 2, 2: 2 }), { list: true });
    const after = R.nobodyToday(state, '2026-12-23');
    assert.strictEqual(after.day, '2026-12-23');
    assert.ok(!after.posts[0].drop, 'made by !waiting a moment ago, for somebody who asked only just now');
    assert.ok(!R.nobodyToday(closed(state, '1'), '2026-12-23').posts[0].drop);
    assert.ok(R.nobodyToday(closed(closed(state, '1'), '2'), '2026-12-23').posts[0].drop);
});
test('a post is out of date once one of its requests is closed that it still shows as open', () => {
    const { state, post } = withPost(asked({ 1: 20, 2: 20 }));
    assert.strictEqual(R.isStale(state, post), false);
    const after = closed(state, '1');
    assert.strictEqual(R.isStale(after, post), true);
    assert.strictEqual(R.isStale(after, { ...post, done: 1 }), false);
    assert.strictEqual(R.isStale(after, { ...post, messageId: null }), false, 'nobody knows where it is');
    assert.strictEqual(R.isStale(state, { ...post, drop: true }), true);
});
test('a button is read the way it was written, and nothing else is taken for one', () => {
    const { state, post } = withPost(asked({ 1: 20 }));
    const message = R.render(state, post, names);
    assert.deepStrictEqual(buttonsOf(message).map((b) => R.readButton(b.custom_id)), Object.keys(R.ACTIONS).map((action) => ({ id: idOf(state, '1'), action, key: post.key })));
    assert.ok(R.isPost(message, post) && !R.isPost(message, { key: `${post.key}0` }) && !R.isPost({}, post));
    for (const id of ['pv:a:0', 'gv:a:xyian', 'gv:a:toString:b', 'gv:a:nothing:b', 'gv:', undefined]) assert.strictEqual(R.readButton(id), null, String(id));
});

// ── What officials read ─────────────────────────────────────────────────────

test('the post about one request: who, what to do, four buttons in one row, and no ping', () => {
    const { state, post } = withPost(asked({ 31: 0 }));
    const message = R.render(state, post, names);
    assert.match(message.content, /^⚔️ \*\*Guild verification request\*\*\n`m31` · <@31> pressed ⚔️ to be verified\.\n/);
    assert.match(message.content, /`!newxy @m31` and `!newpxy @m31`/);
    assert.deepStrictEqual(message.components.map((row) => row.components.map((b) => b.label)), [['XYIAN', 'ProjectXY', 'Handled', 'Remove']]);
    assert.deepStrictEqual(message.allowedMentions, { parse: [] });
    assert.match(R.render(R.ask(state, '31', NOW), post, names).content, /pressed ⚔️ to be verified again\. They first asked <t:\d+:R>\./);
    assert.ok(!R.render(state, post).content.includes('null'), 'the username can be unknown');
    const both = R.render(state, post, () => ['m31', 'Ice `Queen`']).content;
    assert.match(both, /^\*\*Ice \\`Queen\\`\*\* · `m31` · <@31> pressed/m, 'the name people know comes first');
    assert.match(both, /`!newxy @m31`/, 'the commands take the username');
    const added = R.add(R.emptyState(), { userId: '31', at: NOW - 8 * DAY, now: NOW, via: 'official', by: '71' }), own = withPost(R.ask(added, '31', NOW));
    assert.match(R.render(own.state, own.post, names).content, /pressed ⚔️ to be verified\. <@71> put them on the list <t:\d+:R>\.\n/, 'their first ⚔️ is not another one');
});
test('once it is answered, it says what was done and by whom, and has no buttons', () => {
    const { state, post } = withPost(asked({ 31: 5 }));
    const line = (answer) => { const m = R.render(closed(state, '31', answer), post, names); assert.deepStrictEqual(m.components, []); return m.content.split('\n').slice(1).join('\n'); };
    assert.strictEqual(line({ how: 'given', guild: 'xyian', by: '71' }), '✅ `m31` · <@31>: **XYIAN Guild Verified**, by <@71>');
    assert.strictEqual(line({ how: 'handled', by: '71' }), '☑️ `m31` · <@31>: handled by <@71>');
    assert.strictEqual(line({ how: 'verified', guild: 'projectxy' }), '✅ `m31` · <@31> has the role **ProjectXY Guild Verified**');
    assert.strictEqual(line({ how: 'left' }), '👋 `m31` · <@31> left the server');
    assert.strictEqual(line({ how: 'removed', by: '71' }), '🗑️ `m31` · <@31>: removed by <@71>');
    assert.strictEqual(line({ how: 'removed' }), '🗑️ `m31` · <@31>: removed by an official', 'that official was forgotten');
});
test('the name comes first and the tag last, because a phone shows "@unknown-user" for a tag it has not loaded', () => {
    assert.strictEqual(R.who('31', ['m31', 'Ice Queen']), '**Ice Queen** · `m31` · <@31>');
    assert.strictEqual(R.who('31', ['m31']), '`m31` · <@31>');
    assert.strictEqual(R.who('31', null), '<@31>', 'nothing is known but the id');
    assert.strictEqual(R.who('31', ['m31', '**x** [a](http://b) `c` <@&9> _d_']), '**\\*\\*x\\*\\* \\[a\\](http:\u200b//b) \\`c\\` \\<@&9\\> \\_d\\_** · `m31` · <@31>', 'a name is text, whatever is in it');
    assert.strictEqual(R.who('31', ['a`b']), "`a'b` · <@31>");
    assert.strictEqual(R.who('31', ['m31', 'see https://x.example']), '**see https:\u200b//x.example** · `m31` · <@31>', 'an address in a name is no link');
    assert.strictEqual(R.tagWithNames('31', ['m31', 'Ice `Queen`']), "<@31> (`Ice 'Queen'` · `m31`)", 'the giveaway keeps the line it was measured with');
    assert.strictEqual(R.tagWithNames('31', null), '<@31>');
});
test('the fourth button is red, has the bin on it, and the small print says what the two without a role are for', () => {
    const { state, post } = withPost(asked({ 1: 50 }), { list: true }), own = withPost(asked({ 1: 0 }));
    for (const message of [R.render(state, post, names), R.render(own.state, own.post, names)]) {
        const remove = buttonsOf(message).at(-1);
        assert.deepStrictEqual([remove.label, remove.style, remove.emoji, R.readButton(remove.custom_id).action], ['Remove', 4, { name: '🗑️' }, 'remove']);
        assert.match(textOf(message), /\*\*XYIAN\*\* and \*\*ProjectXY\*\* give the Guild Verified role[^\n]*\*\*Handled\*\*: taken care of another way\. 🗑️ \*\*Remove\*\*: wrong or not allowed\. Both only take the name off the list\.$/);
    }
    assert.strictEqual(R.ROWS, 6, 'a member takes 6 parts now: the line, the row and four buttons');
    assert.strictEqual(R.text.leftLog({ userId: '31' }, ['m31']), '👋 **Verification list:** `m31` · <@31> left the server, so they are off the list.');
});
test('the list: one short line for each member with how long they have waited, then their buttons', () => {
    const { state, post } = withPost(asked({ 1: 50, 2: 30, 3: 13 }), { list: true });
    const message = R.render(state, post, names), [box] = message.components;
    assert.strictEqual(message.flags, R.COMPONENTS_V2);
    assert.strictEqual(message.content, undefined, 'Discord takes no plain text next to this kind of post');
    assert.deepStrictEqual(box.components.map((c) => c.type), [10, 10, 1, 10, 1, 10, 1, 10]);
    assert.strictEqual(box.components[0].content, '### ⚔️ 3 members are waiting to be verified');
    assert.deepStrictEqual([1, 3, 5].map((n) => box.components[n].content), [[1, 50], [2, 30], [3, 13]].map(([u, h]) => `\`m${u}\` · <@${u}> · asked <t:${(NOW - h * HOUR) / 1000}:R>`));
    assert.deepStrictEqual(message.allowedMentions, { parse: [] });
    assert.match(R.render(...Object.values(withPost(asked({ 1: 50 }), { list: true })).reverse(), names).components[0].components[0].content, /1 member is waiting/);
});
test('somebody who is done stays in their place on the list, without buttons', () => {
    const { state, post } = withPost(asked({ 1: 50, 2: 30, 3: 13 }), { list: true });
    const message = R.render(closed(state, '2'), post, names);
    assert.match(textOf(message), /2 members are waiting[^]*<@1>[^]*✅ `m2` · <@2>: \*\*XYIAN Guild Verified\*\*, by <@71>\n`m3` · <@3>/);
    assert.deepStrictEqual([...new Set(buttonsOf(message).map((b) => R.readButton(b.custom_id).id))], [idOf(state, '1'), idOf(state, '3')]);
});
test('when everybody is done, the list says so and has no buttons', () => {
    const { state, post } = withPost(asked({ 1: 50, 2: 30 }), { list: true });
    const message = R.render(closed(closed(state, '1'), '2'), post, names);
    assert.deepStrictEqual(buttonsOf(message), []);
    assert.match(textOf(message), /Everybody on this list has an answer[^]*<@1>[^]*<@2>/);
    assert.ok(!/give the Guild Verified role|Handled/.test(textOf(message)), 'nothing about buttons that are not there');
});

const many = (n) => asked(Object.fromEntries(Array.from({ length: n }, (_, i) => [101 + i, 500 - i])));
const shownOn = (state, message) => [...new Set(buttonsOf(message).map((b) => R.find(state, R.readButton(b.custom_id).id).userId))];
test('more than fit: the oldest first, with a line that says how many more there are, and they move up', () => {
    const { state, post } = withPost(many(R.ROWS + 2), { list: true });
    const first = R.render(state, post, names);
    assert.deepStrictEqual(shownOn(state, first), Array.from({ length: R.ROWS }, (_, i) => String(101 + i)));
    assert.match(textOf(first), new RegExp(`${R.ROWS + 2} members are waiting[^]*\\*\\*2 more are waiting\\.\\*\\*`));
    const next = closed(state, '102'), second = R.render(next, post, names);
    assert.deepStrictEqual(shownOn(next, second), ['101', ...Array.from({ length: R.ROWS - 1 }, (_, i) => String(103 + i))]);
    assert.match(textOf(second), /\*\*1 more is waiting\.\*\*/);
    assert.ok(!/more (is|are) waiting/.test(textOf(R.render(closed(next, '101'), post, names))));
});
test('every list fits into Discord\'s limits, with the longest names and however many are done', () => {
    const long = '1'.repeat(20);
    const name = () => ['w'.repeat(32), '*'.repeat(32)];                    // every sign of such a name gets a second one in front
    let most = 0;
    for (const n of [1, R.ROWS, R.ROWS + 1, 60]) {
        let s = many(n);
        s = { ...s, requests: s.requests.map((r, i) => ({ ...r, userId: long.slice(3) + String(100 + i) })) };
        const { state, post } = withPost(s, { list: true });
        let now = state;
        for (let i = 0; i <= n; i++) {
            const message = R.render(now, post, name);
            most = Math.max(most, partsOf(message.components).length);
            assert.ok(partsOf(message.components).length <= R.MAX_PARTS, `${partsOf(message.components).length} parts with ${i} of ${n} done`);
            assert.ok(textOf(message).length <= R.MAX_TEXT, `${textOf(message).length} characters with ${i} of ${n} done`);
            assert.strictEqual(shownOn(now, message).length, Math.min(R.ROWS, n - i), 'done lines take nobody\'s place');
            for (const b of buttonsOf(message)) assert.ok(b.custom_id.length <= 100);
            // Every other one from the end, so that done and open ones are mixed.
            const open = R.waiting(now), who = open[i % 2 ? open.length - 1 : 0];
            if (who) now = R.close(now, who.id, { how: 'given', guild: 'projectxy', by: long, now: NOW + i });
        }
    }
    assert.ok(most > R.MAX_PARTS - 5, `only ${most} parts, so one more member would fit`);
});
test('the answer to somebody who was too late says who was faster, or that it was them', () => {
    const late = (answer, me = '72') => R.text.tooLate({ userId: '1', closed: answer }, me);
    assert.strictEqual(late(GIVEN), 'ℹ️ <@71> was faster: <@1> has the role **XYIAN Guild Verified** now.');
    assert.strictEqual(late(GIVEN, '71'), 'ℹ️ You did this already: <@1> has the role **XYIAN Guild Verified** now.');
    assert.strictEqual(late({ how: 'handled', by: '71' }), 'ℹ️ <@71> was faster: <@1> is off the list.');
    assert.strictEqual(late({ how: 'removed', by: '71' }), 'ℹ️ <@71> was faster: <@1> is off the list.');
    assert.match(late({ how: 'verified', guild: 'projectxy' }), /has the role \*\*ProjectXY Guild Verified\*\* already/);
    assert.match(late({ how: 'left' }), /left the server/);
});

// ── Around it ───────────────────────────────────────────────────────────────

test('the state file is ignored by git: it holds member ids, and this repo is public', () => {
    execFileSync('git', ['check-ignore', '-q', 'data/open-requests.json'], { cwd: path.join(__dirname, '..') });
});
test('the privacy page says what is saved about a request, and the number of days is the real one', () => {
    const page = fs.readFileSync(path.join(__dirname, '..', '..', 'legal', 'xy-elder-privacy.md'), 'utf-8');
    const row = page.split('\n').find((l) => l.startsWith('| Your request to be verified'));
    assert.match(row || '', new RegExp(`\\bid\\b[^]*who put you on the list[^]*who answered[^]*${R.KEEP_MS / DAY} days`));
});
test('what officials read about the list says that a new request is not on it yet, and the number of hours is the real one', () => {
    const lineIn = (file, about) => fs.readFileSync(path.join(__dirname, '..', file), 'utf-8').split('\n').find((l) => l.includes(about)) || '';
    for (const line of [lineIn('README.md', '**Nobody waits for a guild role unseen**'), lineIn('docs/DISCORD-TOOLKIT.md', '| see who waits to be verified')]) assert.match(line, new RegExp(`9 AM Pacific[^]*${R.FRESH_MS / HOUR} hours`), line);
});

console.log(`\n${passed} passed${process.exitCode ? ', with FAILURES' : ''}`);
