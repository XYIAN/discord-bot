'use strict';

// One full made-up set of the files the bot writes about members, for test/forget-member.test.js
// and test/forget-member.bot.test.js. ANA is the one who is forgotten. She has had two usernames.
// CAL is an official, DAN has nothing but an open case in the trap channel.
const ID = (n) => String(n).repeat(18);
const ANA = ID(1), BEN = ID(2), CAL = ID(3), DAN = '12'.repeat(9);

const user = (username, more = {}) => ({ username, msgs: 0, days: 0, unlocked: {}, ...more });
const vote = (id, more) => ({ id, question: `Vote ${id}?`, choices: ['Thor', 'Wukong'], images: ['1.png', '2.png'], startedAt: 1000, closesAt: 9e15, channelId: '5', messageId: `m${id}`, test: false, ballots: {}, ...more });
const HOUR = 3600e3, DAY = 24 * HOUR;
const question = (id) => ({ id, level: 'easy', text: `Question ${id}?`, answers: ['a', 'b', 'c', 'd'], right: 1, why: 'Because.' });
const giveaway = (n, { over, ...more }) => ({
    id: `g${n}`, n, prize: `Prize ${n}`, winners: 1, who: 'everyone', test: false, by: CAL, guildId: 'g', channelId: '5', messageId: `9${n}`, startedAt: 1000, closesAt: 9e15, entries: [], rounds: [], ...(over ? { closesAt: over, shown: true } : {}), ...more,
});
/** A full made-up set. Everything of BEN and CAL has to come out as it went in. `now`: for what the bot throws away by itself when it is old. */
const SAMPLES = (now = Date.parse('2026-12-23T12:00:00Z')) => ({
    achievements: {
        version: 1, rebuiltAt: '2026-12-01T00:00:00.000Z',
        tracks: {
            community: { users: { [ANA]: user('ana_name', { msgs: 812, days: 40, unlocked: { 'first-words': 'x', regular: 'x' }, appreciatedIds: ['900'] }), [BEN]: user('ben_name', { msgs: 5 }) } },
            strategy: { users: { [ANA]: user('ana_old', { msgs: 20, days: 7 }) } },
        },
        perkUse: { [ANA]: { cheer: '2026-12-20' }, [BEN]: { cheer: '2026-12-21' } },
        thanksToday: { '2026-12-23': [`${ANA}>${BEN}`, `${BEN}>${ANA}`, `${BEN}>${CAL}`] },
    },
    'monthly-award': { months: { '2026-10': { userId: ANA, username: 'ana_old', posts: 21, at: 'a' }, '2026-11': { userId: BEN, username: 'ben_name', posts: 30, at: 'b' }, '2026-09': { userId: null, at: 'c' } } },
    suggestions: [
        { id: 1, text: 'accepted one', by: 'ana_name', userId: ANA, at: '2026-03-01T00:00:00.000Z', status: 'approved', reviewed_by: 'cal_name', approvedBy: CAL, approvedByName: 'cal_name', screenshot_url: 'https://cdn.invalid/1.png' },
        { id: 2, text: 'waiting one', by: 'ana_name', userId: ANA, at: '2026-03-02T00:00:00.000Z', status: 'pending', source: 'vision', proposed_category: 'runes' },
        { id: 3, text: 'turned down one', by: 'ana_old', userId: ANA, at: '2026-03-03T00:00:00.000Z', status: 'rejected', reason: 'ana_name is wrong here', reviewed_by: 'cal_name' },
        { id: 4, text: 'one of ben', by: 'ben_name', userId: BEN, at: '2026-03-04T00:00:00.000Z', status: 'approved', reviewed_by: 'ana_name', approvedBy: ANA, approvedByName: 'ana_name', edited_by: 'ana_name (at approval)' },
        { id: 5, text: `ask <@${ANA}> about it, ana_name knows`, by: 'ben_name', userId: BEN, at: '2026-03-05T00:00:00.000Z', status: 'pending' },
        { id: 6, text: 'from the archive', by: 'ana_name', userId: ANA, at: '2026-03-06T00:00:00.000Z', status: 'approved', approvedVia: 'fact_sync', restoredFromArchive: true, archiveId: 60 },
        { id: 7, text: 'waiting, and saved without an id', by: 'ana_name', at: '2026-03-07T00:00:00.000Z', status: 'pending' },
        { id: 8, text: 'another one of ben', by: 'ben_name', userId: BEN, at: '2026-03-08T00:00:00.000Z', status: 'rejected', reviewed_by: 'ana_name', reason: 'known already' },
        // Two messages that somebody held and saved for Arch AI: hers, and one of Ben that she saved.
        { id: 9, text: 'what ana wrote in a channel', original_text: 'what ana first wrote', by: 'ana_name', userId: ANA, at: '2026-03-09T00:00:00.000Z', status: 'approved', source: 'message', saved_from: '5/601', savedBy: CAL, savedByName: 'cal_name', reviewed_by: 'cal_name' },
        { id: 10, text: 'what ben wrote in a channel', by: 'ben_name', userId: BEN, at: '2026-03-10T00:00:00.000Z', status: 'pending', source: 'message', saved_from: '5/602', savedBy: ANA, savedByName: 'ana_name' },
    ],
    knowledge: {
        runes: { frost: { text: 'cold', added_by: 'ana_name (via suggestion)', added_at: '2026-03-01' }, fire: { text: 'hot', added_by: 'ben_name' } },
        game_modes: { arena: { best: 'x', all_star_added_by: 'ana_old' } }, privilege_cards: { community_added_by: 'ana_name', a: 1 }, gold: { added_by_community: 'ana_name' },
        custom_facts: [{ text: 'fact of ana', added_by: 'ana_name', added_at: '2026-04-01' }, { text: 'thanks to Ana_Name for this', added_by: 'ben_name' }, { text: 'fact of another one', added_by: 'ana_name2' }],
        opinions: [{ text: 'opinion of ana', added_by: 'ana_old', added_at: '2026-04-02' }],
        _custom_facts_repairs: [{ match_text: 'ana_name old', text: 'ana_name new' }],
    },
    'server-records': {
        version: 1, entries: [
            { id: 1, type: 'tower', value: 4000, userId: BEN, username: 'ben_name', link: 'l1', channelId: '5', at: 1, status: 'approved', reviewedBy: ANA, reviewedByName: 'ana_name', reviewedAt: 2 },
            { id: 2, type: 'tower', value: 4100, userId: ANA, username: 'ana_name', link: 'l2', channelId: '5', at: 3, status: 'approved', reviewedBy: CAL, reviewedByName: 'cal_name', reviewedAt: 4 },
            { id: 3, type: 'tide', value: 1e12, userId: ANA, username: 'ana_name', link: 'l3', channelId: '5', at: 5, status: 'pending' },
            { id: 4, type: 'tide', value: 1e11, userId: ANA, username: 'ana_name', link: 'l4', channelId: '5', at: 5, status: 'rejected', reviewedBy: CAL, reviewedByName: 'cal_name', reviewedAt: 6, reason: 'blurred' },
            { id: 5, type: 'tide', value: 1e10, userId: BEN, username: 'ben_name', link: 'l5', channelId: '5', at: 7, status: 'removed', reviewedBy: CAL, reviewedByName: 'cal_name', reviewedAt: 8, removedBy: ANA, removedByName: 'ana_name', removedAt: 9, reason: `<@${ANA}> was first, ana_name has a picture of it` },
        ],
    },
    'picture-vote': {
        open: [
            vote('a', { by: ANA, ballots: { [ANA]: { choice: 'other', at: 5, n: 1, text: 'a cat with a hat' }, [BEN]: { choice: 1, at: 6, n: 2 } }, letters: { [ANA]: { n: 1, channelId: '880', messageId: '881' }, [BEN]: { n: 0, at: 6 } } }),
            vote('b', { test: true, names: true, by: CAL, ballots: { [ANA]: { choice: 0, at: 5, n: 1 } } }),
        ],
        past: [
            { id: 'p1', question: 'Old?', startedAt: 1, closedAt: 2, total: 2, rows: [], ideas: [{ userId: ANA, text: 'my idea' }, { userId: BEN, text: 'his idea' }], url: 'u', channelId: '5', resultId: '6', pictures: [] },
            { id: 'p3', question: 'Who next?', startedAt: 1, closedAt: 2, total: 1, rows: [], ideas: [{ userId: BEN, text: 'ana_name for president' }], url: 'u', channelId: '5', resultId: '7', pictures: [] },
            { id: 'p2', question: 'With names?', startedAt: 1, closedAt: 2, total: 3, rows: [], ideas: [], names: true, who: [[ANA, BEN], [CAL]] },
        ],
        trials: [{ id: 't1', question: 'Try?', total: 1, rows: [], who: [[ANA], []], names: true }],            // as trialOf() in lib/picture-vote.js writes it, so without a time
        drafts: [{ id: 'd1', by: ANA, at: 1 }, { id: 'd2', by: CAL, at: 1 }],
        mailings: [{ id: 'm1', left: [ANA, BEN], voters: 3, sent: 1, refused: 0, failed: 0, at: 1 }],
        quiet: [ANA, BEN],
        fixes: [{ id: 'offer-x', channelId: '5', messageId: '6', content: `✅ <@${ANA}> started the run-off`, at: 1 }],
    },
    'hero-vote': {
        enabledAt: 1, past: [{ period: '2027-01-01', label: 'January 2027', startedAt: 1, closedAt: 2, results: {} }], trial: null,
        open: { id: 5, period: '2027-04-01', label: 'April 2027', startedAt: 1, closesAt: 9e15, channelId: '5', counter: 3, heroes: { pvp: [], pve: [] }, ballots: { [ANA]: { pvp: { hero: 'Thor', n: 1 }, pve: { typed: 'my own', n: 2 } }, [BEN]: { pvp: { hero: 'Otta', n: 3 } } }, post: { messageId: '6' }, result: {} },
    },
    'picture-collect': {
        collection: {
            id: 'c1', question: 'New icon?', guildId: 'g', channelId: '5', messageId: '6', by: ANA, startedAt: 1, closesAt: 9e15, tries: { [ANA]: 2, [BEN]: 1 }, panels: [{ id: 'd2', entries: ['e1', 'e2'] }],
            entries: [
                { id: 'e1', by: ANA, name: 'my cat', file: 'picture.png', at: 2, channelId: '7', messageId: '71', picked: 1 },
                { id: 'e2', by: BEN, name: 'ana_name rules', file: 'picture.png', at: 3, channelId: '7', messageId: '72' },
            ],
        },
        chores: [],
    },
    // She waits, was answered once before, and as an official she put BEN on the list and answered his first request.
    'open-requests': {
        requests: [
            { id: 'r1', userId: ANA, at: now - 9 * DAY, via: 'reaction', closed: { how: 'handled', at: now - 8 * DAY, by: CAL } },
            { id: 'r2', userId: BEN, at: now - 7 * DAY, via: 'reaction', closed: { how: 'given', guild: 'xyian', at: now - 6 * DAY, by: ANA } },
            { id: 'r3', userId: ANA, at: now - 2 * DAY, via: 'reaction' },
            { id: 'r4', userId: BEN, at: now - DAY, via: 'official', by: ANA, again: now - HOUR },
        ],
        posts: [
            { key: 'k1', ids: ['r1'], channelId: '7', messageId: '81', done: 1, at: now - 9 * DAY },
            { key: 'k2', ids: ['r2'], channelId: '7', messageId: '82', done: 1, at: now - 7 * DAY },
            { key: 'k3', ids: ['r3'], channelId: '7', messageId: '83', done: 0, at: now - 2 * DAY },
            { key: 'k5', ids: ['r3', 'r4'], channelId: '7', messageId: '85', done: 0, at: now - HOUR, list: true, day: '2099-01-01' },
        ],
        day: '2099-01-01', adopted: 1,                 // the list of the day has been there, whatever time it is
    },
    newcomers: {
        since: now - 20 * DAY,
        people: { [ANA]: { at: now - HOUR, todo: ['hello', 'dm'], post: '90', wrote: true }, [BEN]: { at: now - 2 * HOUR, wrote: true }, [CAL]: { at: now - 3 * HOUR } },
        weeks: { [new Date(now - 14 * DAY).toISOString().slice(0, 10)]: { joined: 4, wrote: 2, left: 1 } },
    },
    // She was caught once and let go, DAN is still muted and nobody has decided yet, and as an official she let CAL write again.
    'trap-channel': {
        cases: [
            { id: `${ANA}-t1`, userId: ANA, at: now - 9 * DAY, until: now - 2 * DAY, muted: now - 9 * DAY, post: { channelId: '7', messageId: '95' }, end: { how: 'freed', by: CAL, at: now - 8 * DAY }, shown: true },
            { id: `${CAL}-t2`, userId: CAL, at: now - 6 * DAY, until: now + DAY, muted: now - 6 * DAY, post: { channelId: '7', messageId: '96' }, end: { how: 'freed', by: ANA, at: now - 5 * DAY }, shown: true },
            { id: `${DAN}-t3`, userId: DAN, at: now - DAY, until: now + 6 * DAY, muted: now - DAY, post: { channelId: '7', messageId: '97' }, deleted: 2, places: ['5'], problems: {}, swept: true, told: true, done: true },
        ],
    },
    // She plays right now, also in a test, won once, shared a place once, and has a badge that nobody has been told about.
    quiz: {
        enabledAt: null, used: ['q1', 'q2'], skipped: 5, owed: null,
        open: [
            { id: 'z3', test: false, guildId: 'g', channelId: '5', messageId: '93', startedAt: 1000, closesAt: 9e12, questions: [question('q1'), question('q2')], players: { [ANA]: { name: 'ana_name', answers: [1] }, [BEN]: { name: 'ben_name', answers: [1, 0] } } },
            { id: 'z4', test: true, guildId: 'g', channelId: '5', messageId: '94', startedAt: 1000, closesAt: 9e12, questions: [question('q1')], players: { [ANA]: { name: 'ana_name', answers: [2] } } },
        ],
        past: [
            { id: 'z1', startedAt: 1, closedAt: 2, url: 'u1', resultId: '91', questions: [{ id: 'q1', text: 'Question q1?', answer: 'b', right: 2 }, { id: 'q2', text: 'Question q2?', answer: 'b', right: 1 }], players: [{ id: ANA, name: 'ana_old', right: 2, all: true }, { id: BEN, name: 'ben_name', right: 1, all: true }, { id: CAL, name: 'cal_name', right: 0, all: false }] },
            { id: 'z2', startedAt: 3, closedAt: 4, url: 'u2', resultId: '92', questions: [{ id: 'q1', text: 'Question q1?', answer: 'b', right: null }], players: [{ id: BEN, name: 'ben_name', right: 1, all: true }, { id: ANA, name: 'ana_name', right: 1, all: true }] },
        ],
        players: { [ANA]: { name: 'ana_name', rounds: 5, perfect: 1, wins: 2 }, [BEN]: { name: 'ben_name', rounds: 2, perfect: 1, wins: 1 } },
        news: [{ userId: ANA, lines: ['📚 **Quiz Regular** — Finished 5 quizzes'], at: 4 }, { userId: BEN, lines: ['💯 **Flawless** — Had every answer of a quiz right'], at: 4, post: 5, posted: true }],
    },
    // Two are open: she entered the first one, and the second one is hers. Two are over: she won the third one, then Ben was drawn as well.
    giveaway: {
        last: 4,
        drafts: [{ id: 'q1', prize: 'a key', winners: 1, ms: DAY, who: 'everyone', test: false, by: ANA, guildId: 'g', channelId: '5', at: now - HOUR }, { id: 'q2', prize: 'a hat', winners: 1, ms: DAY, who: 'both', test: false, by: CAL, guildId: 'g', channelId: '5', at: now - HOUR }],
        all: [
            giveaway(1, { entries: [BEN, ANA] }),
            giveaway(2, { by: ANA, entries: [BEN] }),
            giveaway(3, { over: now - DAY, prize: `a hat like the one of <@${ANA}>`, entries: [ANA, BEN], rounds: [{ at: now - DAY, count: 1, winners: [ANA], messageId: '96' }, { at: now - HOUR, count: 1, winners: [BEN], messageId: '97' }] }),
            giveaway(4, { over: now - DAY, by: ANA, prize: 'the skin ana_name has', entries: [BEN, CAL], rounds: [{ at: now - DAY, count: 1, winners: [CAL], messageId: '98' }] }),
        ],
    },
    'open-questions': {
        last: 2, week: '2026-12-21',
        questions: [{ id: 1, text: 'What does the Tablet of Destiny do?', count: 3, at: now - 2 * DAY, last: now - HOUR }, { id: 2, text: 'Which rune does ana_name use for bosses?', count: 1, at: now - DAY, last: now - DAY }],
    },
    'welcome-dm-messages': [['700', { userId: ANA, username: 'ana_name' }], ['701', { userId: BEN, username: 'ben_name' }]],
    'access-notices': { [ANA]: 1, [BEN]: 2 },
    'year-awards': { year: 2026, counted: '2027-01-02T20:00:00Z', posted: '900', awards: { 'top-chatter': [{ place: 1, id: ANA, number: 200 }, { place: 2, id: BEN, number: 150 }], 'most-curious': [{ place: 1, id: ANA, number: 9 }] } },
    'year-cards': { year: 2026, counted: '2027-01-01T18:00:00Z', members: { [ANA]: [{ label: 'messages', number: 12 }], [BEN]: [{ label: 'messages', number: 7 }] } },
    feedback: [
        { question: `is <@${ANA}> right?`, answer: 'yes', emoji: '👍', userId: BEN, username: 'ben_name', timestamp: '2026-12-01T00:00:00.000Z' },
        { question: 'what is a rune?', answer: 'a rune', emoji: '👎', userId: ANA, username: 'ana_name', timestamp: '2026-12-02T00:00:00.000Z' },
        { question: 'an older rating', answer: 'without an id', emoji: '👍', username: 'ana_old' },
        { question: 'what build does ana_name use?', answer: 'Frost is best (by ana_name). Fire too (by ben_name).', emoji: '👍' },
    ],
    activity: { [ANA]: { points: 64, lastPointAt: 1, username: 'ana_name' }, [BEN]: { points: 3, lastPointAt: 1, username: 'ben_name' } },
});

module.exports = { ID, ANA, BEN, CAL, DAN, vote, SAMPLES };
