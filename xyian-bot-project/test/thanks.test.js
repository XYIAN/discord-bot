'use strict';

// Tests for thank-you points: the wording, who gets the point, the daily cap,
// and that a rebuild from history gives what live counting gave. Run:
//   node xyian-bot-project/test/thanks.test.js
//
// What bot.js does with a point (one message, no ping, quiet in #arch-ai) is in
// thanks.bot.test.js.
const assert = require('assert');
const fs = require('fs');
const A = require('../lib/achievements');
const { buildTracks } = require('../lib/achievement-tracks');
const { saysThanks, thankedMember, thanksReply } = require('../lib/thanks');
const { collectHistory, messageEvent, channelsFor } = require('../lib/history');
const stateStore = require('../lib/state-store');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const TRACKS = buildTracks({
    strategy: ['s1', 'runes'], communityExclude: ['debug', 'recruit'], crossServer: 'cs', clips: 'clips',
    dabCorner: 'dab', archAi: 'ai', runeBuilds: 'runes', guildHalls: ['hall'],
});
const T = (iso) => Date.parse(iso);
const NOON = T('2026-12-22T20:00:00Z');                       // noon Pacific
const user = (id, bot = false) => ({ id, username: `user-${id}`, bot });
const ana = user('ana'), ben = user('ben'), cal = user('cal'), elder = user('elder', true);

/** A discord.js message, as far as this feature reads it. `replied` is null when the original is deleted. */
let nextId = 900000;
function message({ from = ana, text = 'thanks', replied = null, isReply = Boolean(replied), mentions = [], ts = NOON, ...over } = {}) {
    return {
        id: String(nextId--), author: from, guildId: 'g', content: text, createdTimestamp: ts, webhookId: null, system: false,
        reference: isReply ? { messageId: 'm0' } : null,
        mentions: { repliedUser: replied, users: new Map(mentions.map((u) => [u.id, u])) },
        reactions: { cache: new Map() }, attachments: new Map(), ...over,
    };
}
// The walk calls these two Collection methods.
class Coll extends Map {
    some(fn) { return [...this.values()].some(fn); }
    last() { return [...this.values()].pop(); }
    filter(fn) { return new Coll([...this].filter(([, v]) => fn(v))); }
}
const live = (state, m, channelId = 'general', parentId = null) => A.applyMessage(state, TRACKS, messageEvent(m, { channelId, parentId }));
const points = (state, id, track = 'community') => ((state.tracks[track] && state.tracks[track].users[id]) || {}).thanked || 0;

// ── wording ─────────────────────────────────────────────────────────────────

test('every agreed way of saying thanks counts, in any case, with anything around it', () => {
    for (const t of ['thanks', 'Thank you', 'thank u', 'thankyou', 'THX', 'ty', 'TYSM', 'tyvm', 'Cheers', 'appreciate it', 'I appreciate you!',
        'ok ty!', 'Thanks, that fixed it', '(thanks)', 'thanks🙏', 'thank  you', '**ty**', 'no problem, thanks', 'Is it up? No. Thanks for asking']) {
        assert.strictEqual(saysThanks(t), true, t);
    }
});
test('whole words only', () => {
    for (const t of ['Thanksgiving event', 'party', 'typo', 'pretty', 'empty', 'county', 'tyrant', 'duty', 'ty4', 'thankful', 'appreciate items', 'cheerspeople', 'спасибоty', '', null, undefined]) {
        assert.strictEqual(saysThanks(t), false, String(t));
    }
});
test('"no thanks" and "no thank you" do not count, but a thank-you after one does', () => {
    for (const t of ['no thanks', 'No thank you', 'no, thanks', 'NO THX', 'nah, no ty', 'no  thank  you']) assert.strictEqual(saysThanks(t), false, t);
    assert.strictEqual(saysThanks('no thanks needed, but thank you for the build'), true);
    assert.strictEqual(saysThanks('casino thanks'), true, 'a word that ends in "no" is not a no');
});
test('asking for help is not thanking for it, but a real thank-you next to a request counts', () => {
    for (const t of ["I'd appreciate it if you could post your build", 'I’d appreciate it', 'id appreciate it', 'would appreciate it if someone told me the best rune for Oracle', 'I would really appreciate it',
        "I'd very much appreciate it", "we'd appreciate you if you joined", 'Really appreciate it if you can check', 'appreciate it, if you have time', 'If you could post your build I would appreciate it', 'WOULD APPRECIATE IT IF', "I'd appreciate it, we would all appreciate it, id appreciate it"]) {
        assert.strictEqual(saysThanks(t), false, t);
    }
    for (const t of ["Thanks! I'd appreciate it if you could post the runes too", "no, I'd appreciate it, thanks", 'I really appreciate it', 'that would be great, appreciate it', 'that would help appreciate it',
        'appreciate it! If I find more I will post it', "I'd like to say thank you", 'appreciate it iffy phone but it worked', 'madrid appreciate it']) {
        assert.strictEqual(saysThanks(t), true, t);
    }
});
test('a link, a quote or the name of an emoji is not the member saying it', () => {
    assert.strictEqual(saysThanks('https://example.com/thanks/ty'), false);
    for (const t of ['<:no_thanks:1234567890123>', '<a:pretty_ty:1>', 'sure <:thanks:1234567890123>', '>>> how do I do it\nthanks', 'look:\n>>> a\nthanks']) assert.strictEqual(saysThanks(t), false, t);
    assert.strictEqual(saysThanks('thanks <:slay:1499866829911363765>'), true);
    assert.strictEqual(saysThanks('thanks!\n>>> how do I do it'), true);
    assert.strictEqual(saysThanks('> thanks for the help\nwhat did you mean here?'), false);
    assert.strictEqual(saysThanks('> what does it do\nthanks!'), true);
});

// ── who is thanked ──────────────────────────────────────────────────────────

const who = (m) => { const e = messageEvent(m, { channelId: 'general', parentId: null }); return e.thankedUserId; };
test('a reply thanks the person it replies to, also with the reply ping turned off', () => {
    assert.strictEqual(who(message({ replied: ben, mentions: [ben] })), 'ben');
    assert.strictEqual(who(message({ replied: ben, mentions: [] })), 'ben', 'ping off: Discord leaves them out of the mentions');
    assert.strictEqual(who(message({ replied: ben, mentions: [ben, cal], text: 'thanks, <@cal> look' })), 'ben', 'the reply decides');
});
test('without a reply it has to @mention exactly one member; a name in plain text is not a mention', () => {
    assert.strictEqual(who(message({ mentions: [ben] })), 'ben');
    assert.strictEqual(who(message({})), null, 'a loose thanks credits nobody');
    assert.strictEqual(who(message({ text: 'Thanks user-ben! thanks @user-ben' })), null, 'plain text');
    assert.strictEqual(who(message({ mentions: [ben, cal] })), null, 'two named: nobody');
    assert.strictEqual(who(message({ mentions: [ben], text: 'hello <@ben>' })), null, 'no thanks in it');
});
test('nobody can thank themselves or a bot', () => {
    assert.strictEqual(who(message({ replied: ana })), null);
    assert.strictEqual(who(message({ mentions: [ana] })), null);
    assert.strictEqual(who(message({ replied: elder, mentions: [elder] })), null);
    assert.strictEqual(who(message({ mentions: [elder] })), null);
    assert.strictEqual(who(message({ replied: elder, mentions: [elder, ben] })), 'ben', 'thanks @ben, in a reply to the bot, is for ben');
    assert.strictEqual(who(message({ replied: ana, mentions: [ben] })), 'ben', 'thanks @ben, in a reply to your own post, is for ben');
});
test('a reply to a deleted message: the ping still says who it was, and without one nobody is credited', () => {
    assert.strictEqual(who(message({ isReply: true, replied: null, mentions: [ben] })), 'ben');
    assert.strictEqual(who(message({ isReply: true, replied: null, mentions: [] })), null);
    assert.strictEqual(who(message({ isReply: true, replied: undefined, mentions: [], text: 'ty' })), null);
});
test('thankedMember copes with a message that carries no mentions at all', () => {
    assert.strictEqual(thankedMember({ content: 'ty', authorId: 'ana' }), null);
    assert.strictEqual(messageEvent({ ...message(), mentions: undefined }, { channelId: 'x', parentId: null }).thankedUserId, null);
});

// ── the engine ──────────────────────────────────────────────────────────────

test('the point goes to the member who was thanked, and comes back with their total', () => {
    const s = A.emptyState();
    const r = live(s, message({ replied: ben }));
    assert.strictEqual(points(s, 'ben'), 1);
    assert.strictEqual(points(s, 'ana'), 0);
    assert.deepStrictEqual([r.thanks.userId, r.thanks.username, r.thanks.count], ['ben', 'user-ben', 1]);
    assert.strictEqual(r.changed, true);
    assert.strictEqual(s.tracks.community.users.ben.msgs, 0, 'being thanked is not a message');
    assert.ok(r.unlocked.some((u) => u.userId === 'ben' && u.achievement.id === 'battle-buddy'));
    assert.deepStrictEqual(r.thanks.unlocked.map((u) => u.achievement.id), ['battle-buddy'], "the author's own First Words is not part of the point");
});
test('the engine refuses a self thank-you on its own account, whatever the caller passes', () => {
    const s = A.emptyState();
    const evt = { ...messageEvent(message(), { channelId: 'general', parentId: null }), thankedUserId: 'ana', thankedUsername: 'user-ana' };
    assert.strictEqual(A.applyMessage(s, TRACKS, evt).thanks, null);
    assert.strictEqual(points(s, 'ana'), 0);
});
test('one point per thanker and helper per day; the second is silent', () => {
    const s = A.emptyState();
    live(s, message({ replied: ben }));
    assert.strictEqual(live(s, message({ replied: ben, ts: NOON + 3600e3 })).thanks, null);
    assert.strictEqual(points(s, 'ben'), 1);
    assert.strictEqual(live(s, message({ from: cal, replied: ben, ts: NOON + 3600e3 })).thanks.count, 2, 'another thanker');
    assert.strictEqual(live(s, message({ from: ben, replied: ana, ts: NOON + 3600e3 })).thanks.count, 1, 'the other way round is another pair');
    assert.strictEqual(live(s, message({ replied: ben, ts: NOON + 86400e3 })).thanks.count, 3, 'the next day');
});
test('the day is the engine\'s Pacific day, not the UTC one', () => {
    const s = A.emptyState();
    live(s, message({ replied: ben, ts: T('2026-12-22T23:30:00Z') }));       // 15:30 Pacific
    assert.strictEqual(live(s, message({ replied: ben, ts: T('2026-12-23T00:30:00Z') })).thanks, null, 'a new UTC day, the same Pacific one');
    assert.ok(live(s, message({ replied: ben, ts: T('2026-12-23T08:30:00Z') })).thanks, 'past midnight Pacific');
});
test('recorded on Community only: no other track has it, and never #dab-corner\'s', () => {
    assert.deepStrictEqual(Object.keys(TRACKS).filter((id) => (TRACKS[id].stats || []).includes('thanked')), ['community']);
    assert.ok(A.OPT_IN_STATS.includes('thanked'), 'a new track must not pick it up by default');
    assert.deepStrictEqual(Object.keys(TRACKS).filter((id) => A.resolveTrack(id, TRACKS[id]).some((a) => a.stat === 'thanked')), ['community']);
    const s = A.emptyState();
    ['runes', 'cs', 'clips', 'dab', 'hall', 'ai'].forEach((ch, i) => live(s, message({ replied: ben, ts: NOON + i * 86400e3 }), ch));
    for (const id of Object.keys(TRACKS)) assert.strictEqual(points(s, 'ben', id), id === 'community' ? 6 : 0, id);
});
test('only #dab-corner is quiet about thanks, and the point counts there all the same', () => {
    assert.deepStrictEqual(Object.keys(TRACKS).filter((id) => TRACKS[id].quietThanks), ['dab-corner']);
    const s = A.emptyState();
    const quiet = (ch, i) => live(s, message({ replied: ben, ts: NOON + i * 86400e3 }), ch).thanks.quiet;
    assert.deepStrictEqual(['dab', 'general', 'runes', 'clips', 'hall', 'ai'].map(quiet), [true, false, false, false, false, false]);
    assert.strictEqual(s.tracks.community.users.ben.thanked, 6);
});
test('hiding a stat leaves its badges, totals and progress out of both views, and changes nothing else', () => {
    const s = A.emptyState();
    for (let i = 0; i < 5; i++) live(s, message({ replied: ben, ts: NOON + i * 86400e3 }));
    live(s, message({ from: ben, text: 'hi' }));
    const hide = ['thanked'];
    const all = A.achievementsView(s, TRACKS, 'ben'), hidden = A.achievementsView(s, TRACKS, 'ben', { hide });
    const without = (list) => list.filter((a) => a.stat !== 'thanked');
    assert.deepStrictEqual(hidden, all.map((t) => ({ ...t, unlocked: without(t.unlocked), locked: without(t.locked) })));
    const rank = A.rankView(s, TRACKS, 'ben').badges, rankHidden = A.rankView(s, TRACKS, 'ben', { hide }).badges;
    assert.deepStrictEqual(rankHidden, { unlocked: rank.unlocked - 2, total: rank.total - 6 });
    assert.ok(rankHidden.unlocked > 0);
});
test('a channel that counts for nothing gives no point and does not use up the day', () => {
    const s = A.emptyState();
    assert.strictEqual(live(s, message({ replied: ben }), 'debug').thanks, null);
    assert.strictEqual(live(s, message({ replied: ben }), 'general').thanks.count, 1);
});
test('a thread counts for its parent channel', () => {
    assert.ok(live(A.emptyState(), message({ replied: ben }), 'thread-1', 's1').thanks);
    assert.strictEqual(live(A.emptyState(), message({ replied: ben }), 'thread-1', 'debug').thanks, null);
});
test('the ladder is 1, 5, 10, 25, 50, 100 and the role is Arch Mentor at 5 (Kyle, 2026-12-22)', () => {
    const rungs = A.resolveTrack('community', TRACKS.community).filter((a) => a.stat === 'thanked');
    assert.deepStrictEqual(rungs.map((a) => a.threshold), [1, 5, 10, 25, 50, 100]);
    assert.deepStrictEqual(rungs.filter((a) => a.role).map((a) => [a.name, a.role, a.threshold]), [['Arch Mentor', 'Arch Mentor', 5]]);
    const s = A.emptyState();
    for (let i = 0; i < 4; i++) live(s, message({ replied: ben, ts: NOON + i * 86400e3 }));
    assert.ok(!A.rolesOwed(s, TRACKS, 'ben').has('Arch Mentor'));
    live(s, message({ replied: ben, ts: NOON + 4 * 86400e3 }));
    assert.ok(A.rolesOwed(s, TRACKS, 'ben').has('Arch Mentor'));
});
test('a member record from before this release has no such field, and still counts from 1', () => {
    const s = A.emptyState();
    const old = A.ensureUser(s, 'community', 'ben', 'user-ben'); delete old.thanked; delete s.thanksToday;
    assert.strictEqual(live(s, message({ replied: ben })).thanks.count, 1);
});

// ── persistence ─────────────────────────────────────────────────────────────

test('the daily cap survives a save and load, and its memory stays small', () => {
    const name = `test-thanks-${process.pid}`;
    try {
        const s = A.emptyState();
        for (let d = 0; d < 60; d++) for (const from of [ana, cal]) live(s, message({ from, replied: ben, ts: NOON + d * 86400e3 }));
        assert.strictEqual(points(s, 'ben'), 120);
        assert.deepStrictEqual(Object.keys(s.thanksToday), ['2027-02-18', '2027-02-19'], 'only the last two days are kept');
        assert.ok(stateStore.saveState(name, s));
        const back = stateStore.loadState(name, null);
        assert.deepStrictEqual(back, s);
        assert.strictEqual(live(back, message({ replied: ben, ts: NOON + 59 * 86400e3 + 60e3 })).thanks, null, 'a redeploy must not hand out a second point');
        assert.strictEqual(points(back, 'ben'), 120);
    } finally { fs.rmSync(stateStore.filePathFor(name), { force: true }); }
});
test('a message delivered late, just after midnight, does not reopen yesterday', () => {
    const s = A.emptyState();
    live(s, message({ replied: ben, ts: T('2026-12-23T07:50:00Z') }));       // 23:50 Pacific on the 22nd
    live(s, message({ from: cal, replied: ben, ts: T('2026-12-23T08:01:00Z') }));
    assert.strictEqual(live(s, message({ replied: ben, ts: T('2026-12-23T07:59:00Z') })).thanks, null);
});

// ── live equals replay ──────────────────────────────────────────────────────

/** A server whose history is `posts`: [channelId, message]. Pages come newest first, like Discord's. */
function guildWith(posts) {
    const channels = new Coll([...new Set(posts.map(([id]) => id))].map((id) => {
        const newestFirst = posts.filter(([c]) => c === id).map(([, m]) => ({ ...m, reactions: { cache: new Coll() } })).sort((a, b) => b.createdTimestamp - a.createdTimestamp);
        return [id, { id, name: id, type: 0, messages: { fetch: async ({ limit, before }) => {
            const from = before ? newestFirst.findIndex((m) => m.id === before) + 1 : 0;
            return new Coll(newestFirst.slice(from, from + limit).map((m) => [m.id, m]));
        } } }];
    }));
    return { members: { me: null }, channels: { cache: channels, fetch: async () => null } };
}
const HOUR = 3600e3;
const CONVERSATION = [
    ['general', message({ text: 'how do runes work?', ts: NOON })],
    ['general', message({ from: ben, text: 'like this', replied: ana, ts: NOON + 1 * HOUR })],
    ['general', message({ replied: ben, ts: NOON + 2 * HOUR })],
    ['s1', message({ replied: ben, text: 'ty again', ts: NOON + 3 * HOUR })],                       // capped, in another channel
    ['s1', message({ from: cal, mentions: [ben], text: 'cheers <@ben>', ts: NOON + 4 * HOUR })],
    ['general', message({ from: cal, mentions: [ana, ben], ts: NOON + 5 * HOUR })],                 // two named
    ['general', message({ from: cal, replied: ana, text: '!cheer thanks', ts: NOON + 6 * HOUR })],  // a command
    ['general', message({ from: cal, replied: ana, text: 'no thanks', ts: NOON + 7 * HOUR })],
    ['general', message({ from: elder, replied: ana, ts: NOON + 8 * HOUR })],                       // from a bot
    ['general', message({ from: ben, replied: ben, ts: NOON + 9 * HOUR })],                         // to themselves
    ['debug', message({ from: ben, replied: ana, ts: NOON + 10 * HOUR })],                          // excluded channel
    ['general', message({ replied: ben, ts: NOON + 13 * HOUR })],                                   // 1 AM Pacific, the next day
    ['dab', message({ from: ben, replied: cal, ts: NOON + 14 * HOUR })],
    ['general', message({ isReply: true, replied: null, ts: NOON + 15 * HOUR })],                   // the original is gone
];
test('replaying history gives exactly the points live counting gave', async () => {
    const liveState = A.emptyState();
    for (const [ch, m] of CONVERSATION) {
        if (A.eligibleMessage({ authorBot: m.author.bot, webhookId: m.webhookId, system: m.system, guildId: m.guildId, content: m.content })) live(liveState, m, ch);
    }
    const g = guildWith(CONVERSATION);
    const { events } = await collectHistory(g, channelsFor(g, Object.values(TRACKS)), {});
    const rebuilt = A.rebuild(null, TRACKS, events, 'now');
    assert.deepStrictEqual(rebuilt.tracks, liveState.tracks);
    assert.deepStrictEqual(rebuilt.thanksToday, liveState.thanksToday, 'so the cap still holds right after a rebuild');
    assert.deepStrictEqual(['ana', 'ben', 'cal'].map((id) => points(rebuilt, id)), [0, 3, 1]);
});
test('a rebuild does not add to the live count, it replaces it', async () => {
    const g = guildWith(CONVERSATION);
    const { events } = await collectHistory(g, channelsFor(g, Object.values(TRACKS)), {});
    const once = A.rebuild(null, TRACKS, events, 'now');
    assert.strictEqual(points(A.rebuild(once, TRACKS, events, 'now'), 'ben'), 3);
});
test('history events carry who was thanked and never the text', async () => {
    const g = guildWith([['general', message({ replied: ben, text: 'thanks SECRET-WORDS' })]]);
    const { events } = await collectHistory(g, new Set(['general']), {});
    assert.strictEqual(events[0].thankedUserId, 'ben');
    assert.ok(!JSON.stringify(events).includes('SECRET-WORDS'));
});
test('in #arch-ai a thank-you to a member is not replayed as a question, because live it is not answered', async () => {
    const g = guildWith([['ai', message({ replied: ben })], ['ai', message({ text: 'best rune?', ts: NOON - 1 })], ['ai', message({ replied: elder, ts: NOON - 2 })]]);
    const { events } = await collectHistory(g, new Set(['ai']), { archAiId: 'ai' });
    assert.strictEqual(events.filter((e) => e.type === 'aiQuestion').length, 2, 'a question, and a thanks to the bot, which it does answer');
});

// ── before the first rebuild ────────────────────────────────────────────────

test('a store from before this release reports the new stat until a rebuild, and nothing else', () => {
    const old = A.rebuild(null, TRACKS, [], 'x'); delete old.rebuiltStats;
    assert.deepStrictEqual(A.waitingForRebuild(old, TRACKS), ['Community thank-you points']);
    assert.strictEqual(A.isReplayed(old, TRACKS, 'community', 'thanked'), false);
    assert.strictEqual(A.isReplayed(old, TRACKS, 'community', 'msgs'), true);
    live(old, message({ replied: ben }));
    assert.deepStrictEqual(A.waitingForRebuild(old, TRACKS), ['Community thank-you points'], 'one live point is not a replay');
    const done = JSON.parse(JSON.stringify(A.rebuild(old, TRACKS, [], 'x')));
    assert.deepStrictEqual(A.waitingForRebuild(done, TRACKS), []);
    assert.strictEqual(A.isReplayed(done, TRACKS, 'community', 'thanked'), true);
});
test('a brand-new store lists the tracks and does not repeat Community for its stat', () => {
    const waiting = A.waitingForRebuild(A.emptyState(), TRACKS);
    assert.ok(waiting.includes('Community'));
    assert.ok(!waiting.some((w) => /thank-you/.test(w)), waiting.join(', '));
    assert.ok(!waiting.includes('Leadership'));
});

// ── the message ─────────────────────────────────────────────────────────────

test('the message: name, total, and the badge on a second line of the same message', () => {
    assert.strictEqual(thanksReply({ name: 'Ben', count: 7 }), '🙏 **Ben** got a thank-you point! 7 so far.');
    assert.strictEqual(thanksReply({ name: 'Ben', count: null }), '🙏 **Ben** got a thank-you point!');
    const mentor = A.resolveTrack('community', TRACKS.community).find((a) => a.id === 'arch-mentor');
    const buddy = A.resolveTrack('community', TRACKS.community).find((a) => a.id === 'battle-buddy');
    assert.strictEqual(thanksReply({ name: 'Ben', count: 5, badges: [mentor] }), '🙏 **Ben** got a thank-you point! 5 so far.\n🎯 New badge and role: **Arch Mentor**');
    assert.strictEqual(thanksReply({ name: 'Ben', count: 1, badges: [buddy] }), '🙏 **Ben** got a thank-you point! 1 so far.\n🪖 New badge: **Battle Buddy**');
});
test('a display name cannot format the message or smuggle in a mention token', () => {
    const out = thanksReply({ name: '**x** <@123>', count: 1 });
    assert.ok(!out.includes('<@123>') && !out.includes('****'), out);
});

(async () => {
    let passed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
    }
    console.log(`\n${passed}/${tests.length} passed`);
})();
