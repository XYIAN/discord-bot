'use strict';

// Drives the REAL handlers in bot.js for `!quiz`: the message handler, the listener for
// buttons, and the start of the bot. Run:
//   node xyian-bot-project/test/quiz.bot.test.js
//
// Same approach as officials-channel.bot.test.js: the login is a no-op, every file the bot
// writes stays in memory, and channels record what is sent. `boot()` starts the bot, more than once, with the state that is
// `stored` then. The quiz itself is tested in quiz.test.js; this checks who may do what, that bot.js is wired to it, and that
// its badges reach the member.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Client, Collection, MessagePayload, Options } = require('discord.js');
const stateStore = require('../lib/state-store');
const achievements = require('../lib/achievements');

const DEBUG = '1424329611969433703', ROUNDTABLE = '1498069222801277038', VOTES = '1585131714437451866', FEED = '1547116531161497600', GENERAL = 'general-id', LAB = 'lab-id';
const copy = (x) => JSON.parse(JSON.stringify(x));
const saved = {}, stored = {};
const files = { [path.join(__dirname, '..', 'data', 'suggestions.json')]: '[]' };
const readFile = fs.readFileSync;
fs.readFileSync = (file, ...rest) => (file in files ? files[file] : readFile(file, ...rest));
fs.writeFileSync = (file, data) => { files[file] = String(data); };
stateStore.saveState = (name, value) => { saved[name] = copy(value); return true; };
stateStore.loadState = (name, defaults) => stored[name] || defaults;
/** The file with the badges: `quiz` is what is in it about the quiz. Before `rebuiltAt`, new badges are not announced. */
const badgeFile = (quiz = {}, rebuiltAt = '2026-12-22T00:00:00.000Z') => ({ ...achievements.emptyState(), tracks: { quiz: { users: Object.fromEntries(Object.entries(quiz).map(([u, more]) => [u, { ...achievements.emptyUser(`${u}_name`), ...more }])) } }, rebuiltAt });
/** Stopped after a quiz was saved and before its badges were: 'old' has finished 5. */
const quizFile = () => ({ enabledAt: null, open: [], past: [], used: [], players: { old: { name: 'old_name', rounds: 5, perfect: 0, wins: 0 } } });

// The real questions wait for an official (`checked: false`). For these tests somebody has checked them.
const { QUESTIONS } = require('../lib/quiz-questions');
const asShipped = QUESTIONS.map((q) => q.checked);
const checkAll = (yes) => QUESTIONS.forEach((q) => { q.checked = yes; });
checkAll(false);

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const quiet = {}; for (const k of ['log', 'warn', 'error']) quiet[k] = console[k];
require('../lib/home-server').id = 'g';                 // the server these tests play in
require('../lib/draw-apart').drawApart = async () => { throw new Error('nothing is drawn in this test'); };     // so `!rank` answers in words. With its card: rank-card.bot.test.js

const target = { client: { options: Options.createDefault() } };
const body = (p) => new MessagePayload(target, typeof p === 'string' ? { content: p } : p).resolveBody().body;
const parts = (list) => (list || []).flatMap((c) => [c, ...parts(c.components)]);
/** Every word a reader sees. */
const said = (p) => { const b = body(p); return [b.content, ...(b.embeds || []).map((e) => `${e.title}\n${e.description}`), ...parts(b.components).map((c) => c.content)].filter(Boolean).join('\n'); };
const buttons = (p) => parts(body(p).components).filter((c) => c.type === 2);

let id = 1;
const sent = [], edits = [], letters = [];
const channelNamed = (channelId, name) => ({
    id: channelId, name, type: 0, guildId: 'g', isThread: () => false,
    send: async (p) => { sent.push({ to: channelId, payload: p }); return { id: String(++id) }; },
    messages: { edit: async (messageId, p) => { edits.push({ messageId, payload: p }); } },
});
const channels = Object.fromEntries([[DEBUG, 'debug-logs'], [ROUNDTABLE, 'leadership-roundtable'], [VOTES, 'community-votes'], [FEED, 'achievements'], [GENERAL, 'general'], [LAB, 'beta-testing']].map(([c, name]) => [c, channelNamed(c, name)]));
const userNamed = (from) => ({ id: from, username: `${from}_name`, bot: false, displayAvatarURL: () => 'https://example.com/a.png', send: async (p) => { letters.push({ to: from, payload: p }); return { id: 'dm' }; } });
const memberNamed = (from, held = []) => ({ id: from, displayName: from, user: userNamed(from), send: userNamed(from).send, permissions: { has: () => false }, roles: { cache: new Collection(held.map((name) => [name, { id: name, name }])), add: async () => { throw new Error('the quiz gives no roles'); } } });
const guild = { id: 'g', channels: { cache: new Collection() }, members: { fetch: async (u) => memberNamed(u) }, roles: { cache: new Collection() } };
/** Start the bot from what is `stored`, and wait until it has done what it does at the start. Returns the new badges in #achievements and the lines in #debug-logs. */
async function boot(files) {
    for (const name of Object.keys(stored)) delete stored[name];
    Object.assign(stored, copy(files));
    for (const name of Object.keys(saved)) delete saved[name];
    sent.length = letters.length = 0;
    if (client) client.removeAllListeners();
    for (const k of ['log', 'warn', 'error']) console[k] = () => {};
    delete require.cache[require.resolve('../bot.js')];
    require('../bot.js');
    for (const k of ['log', 'warn', 'error']) console[k] = () => {};
    client.user = { id: '900', username: 'elder', tag: 'elder', bot: true };
    client.channels.fetch = async (c) => { if (!channels[c]) throw new Error('Unknown Channel'); return channels[c]; };
    client.guilds.cache.set('g', guild);
    client.users.fetch = async (u) => userNamed(u);
    client.users.createDM = async (u) => ({ id: `dm-${u}`, send: userNamed(u).send });
    client.rest.get = async () => [];
    client.emit('clientReady');
    for (let i = 0; i < 200 && !to(DEBUG).some((p) => /Bot deployed/.test(said(p))); i++) await settled();
    for (let i = 0; i < 5; i++) await settled();
    return { feed: to(FEED).map(said), log: to(DEBUG).map(said), posts: to(VOTES).filter((p) => JSON.stringify(body(p)).includes('qz:')).length };
}

const to = (channel) => sent.filter((m) => m.to === channel).map((m) => m.payload);
async function say(from, text, { channel = GENERAL, held = [] } = {}) {
    sent.length = 0;
    let reply;
    const member = memberNamed(from, held);
    const message = {
        id: String(++id), author: member.user, member, guild, guildId: 'g', channel: channels[channel], content: text, createdTimestamp: Date.now(), webhookId: null, system: false, partial: false, reference: null,
        attachments: new Collection(), embeds: [], reactions: { cache: new Collection() }, mentions: { repliedUser: null, users: new Collection(), members: new Collection() },
        reply: async (p) => { reply = p; return { id: 'r' }; },
    };
    for (const fn of client.listeners('messageCreate')) await fn(message);
    return reply;
}
/** A button. Returns what the member sees then, and nothing when nobody answered. */
async function press(from, customId, guildId = 'g') {
    const answers = [];
    const answer = (kind) => async (p) => { answers.push({ kind, payload: p }); };
    const i = { isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false, isRepliable: () => true, inGuild: () => true, customId, guildId, guild, channelId: VOTES, user: userNamed(from), member: memberNamed(from), reply: answer('reply'), update: answer('update'), followUp: answer('followUp'), deferUpdate: async () => {}, message: { id: 'm' }, channel: channels[VOTES] };
    for (const fn of client.listeners('interactionCreate')) await fn(i);
    assert.ok(answers.length <= 1, 'answered twice');
    return answers[0];
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
const ADMIN = { held: ['XYIAN OFFICIAL'] };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('data/quiz.json is gone: the counts in the file with the badges stay, and it stands in #debug-logs', async () => {
    const counts = { quizRounds: 30, quizPerfect: 4, quizWins: 9, unlocked: { 'quiz-regular': '2026-12-01', flawless: '2026-12-01', 'quiz-champion': '2026-12-01' } };
    const { feed, log } = await boot({ achievements: badgeFile({ old: counts }) });
    assert.strictEqual(log.filter((line) => /`data\/quiz\.json` is gone.*the ones of 1 person are back/.test(line)).length, 1);
    assert.strictEqual(feed.length, 0);
    assert.match(JSON.stringify(body(await say('old', '!rank', { channel: LAB }))), /🎯 Quiz: 30 quizzes finished · 9 won with 5 or more players · 3\/3 badges/);
    if (saved.achievements) assert.strictEqual(saved.achievements.tracks.quiz.users.old.quizRounds, 30);
});
test('the file with the badges is gone: the counts come back from the quiz, and old badges are not announced again', async () => {
    const { feed } = await boot({ quiz: quizFile() });
    assert.deepStrictEqual([feed.length, letters.length], [0, 0]);
    assert.strictEqual(saved.achievements.tracks.quiz.users.old.quizRounds, 5);
});
test('the start of the bot posts no quiz, and catches up on badges that were not saved, once', async () => {
    const { feed, posts } = await boot({ achievements: badgeFile(), quiz: quizFile() });
    assert.deepStrictEqual([posts, feed.length], [0, 1]);
    assert.match(feed[0], /<@old>\n📚 \*\*Quiz Regular\*\* — Finished 5 quizzes/);
    assert.deepStrictEqual(letters.map((l) => l.to), ['old']);
    assert.strictEqual(saved.achievements.tracks.quiz.users.old.quizRounds, 5);
    assert.deepStrictEqual(saved.quiz.news, []);
    const again = await boot({ achievements: copy(saved.achievements), quiz: copy(saved.quiz) });
    assert.deepStrictEqual([again.feed.length, letters.length], [0, 0]);
});
test('while there was never a quiz, `!quiz` answers everybody, and nobody sees badges for it', async () => {
    const { log, feed, posts } = await boot({ achievements: badgeFile() });
    assert.ok(!log.some((line) => /quiz\.json/.test(line)));
    assert.deepStrictEqual([feed, posts, letters, saved.quiz], [[], 0, [], undefined], 'the start itself says and saves nothing about it');
    const reply = await say('ana', '!quiz');
    assert.match(said(reply), /There is no quiz right now/);
    assert.deepStrictEqual(reply.allowedMentions, { parse: [], repliedUser: true });
    for (const command of ['!achievements', '!rank']) assert.doesNotMatch(JSON.stringify(body(await say('ana', command, { channel: LAB }))), /quiz/i, command);
});
test('a member is refused the rest, with a line in #debug-logs, and nothing changes', async () => {
    delete saved.quiz;
    for (const word of ['on', 'off', 'test', 'start', 'close', 'close real', 'START now @everyone']) {
        assert.match(said(await say('ana', `!quiz ${word}`)), /owner-only|needs \*\*XYIAN OFFICIAL\*\*/, word);
        const [log] = to(DEBUG);
        assert.match(said(log), new RegExp(`Denied.*!quiz ${word.split(' ')[0].toLowerCase()}\``));
        assert.doesNotMatch(said(log), /everyone/, 'nothing a member typed is repeated');
        assert.strictEqual(to(VOTES).length, 0);
    }
    assert.strictEqual(saved.quiz, undefined);
});
test('an official can test in a channel for testing, but not turn it on, and not start it while it is off', async () => {
    assert.match(said(await say('ben', '!quiz on', { ...ADMIN, channel: LAB })), /owner-only/);
    assert.match(said(await say('ben', '!quiz start', { ...ADMIN, channel: LAB })), /is off/);
    assert.match(said(await say('ben', '!quiz test', ADMIN)), /Not here/);
    assert.match(said(await say('ben', '!quiz test', { ...ADMIN, channel: LAB })), /The test is open until/);
    assert.match(said(to(LAB)[0]), /🧪 This is a test/);
    assert.strictEqual(to(VOTES).length, 0);
    assert.match(said(await say('ben', '!quiz close', { ...ADMIN, channel: LAB })), /Closed/);
    assert.deepStrictEqual(saved.quiz.players, {});
});
test('the owner turns it on without posting, and is told that no question has been checked', async () => {
    assert.match(said(await say('owner', '!quiz on')), /The quiz is \*\*on\*\*[^]*in <#1585131714437451866>[^]*It cannot start yet\.\*\* It takes more checked questions: 0 of 2 easy/);
    assert.strictEqual(to(VOTES).length, 0);
    assert.match(said(await say('ben', '!quiz start', ADMIN)), /Not started/);
});
test('started: one post in #community-votes, and the buttons of the real bot answer only the one who presses', async () => {
    checkAll(true);
    assert.match(said(await say('ben', '!quiz start', ADMIN)), /The quiz is open until/);
    const [post] = to(VOTES);
    assert.strictEqual(to(VOTES).length, 1);
    assert.ok(post.enforceNonce && post.nonce.length <= 25);
    assert.deepStrictEqual(post.allowedMentions, { parse: [] });
    assert.match(said(to(DEBUG)[0]), /\*\*Quiz\*\* — open in/);
    const [play] = buttons(post);
    const intro = await press('ana', play.custom_id);
    assert.deepStrictEqual([intro.kind, intro.payload.flags], ['reply', 64]);
    assert.match(said(intro.payload), /everybody can see the result/);
    assert.strictEqual(await press('ana', play.custom_id, 'another-server'), undefined, 'a click from another server is not ours');
});
test('played by five, closed by hand: the result is posted without a ping, and a new badge goes to the feed and to the member', async () => {
    const [{ id: round, questions }] = saved.quiz.open;
    sent.length = 0;
    for (const [n, from] of ['ana', 'bea', 'cat', 'dan', 'eve'].entries()) for (const [q, { right }] of questions.entries()) {
        const { kind, payload } = await press(from, `qz:${round}:${q}:${n ? (right + 1) % 4 : right}`);
        assert.strictEqual(kind, 'update');
        assert.match(said(payload), n ? /Not right/ : /Right!/);
    }
    letters.length = 0;
    assert.match(said(await say('ben', '!quiz close real', ADMIN)), /Closed/);
    await settled();
    const [result] = to(VOTES);
    assert.match(said(result), /<@ana> won with \*\*5 of 5\*\* right/);
    assert.deepStrictEqual(result.allowedMentions, { parse: [] });
    assert.strictEqual(buttons(edits.at(-1).payload).length, 0, 'the post has no button any more');
    assert.deepStrictEqual(to(FEED).map((p) => said(p).match(/<@ana>|\*\*[^*]+\*\* — .*/g)), [['<@ana>', '**Flawless** — Had every answer of a quiz right']]);
    assert.deepStrictEqual(letters.map((l) => l.to), ['ana']);
    assert.match(said(letters[0].payload), /Flawless[^]*💜 Thanks for playing!$/);
    assert.deepStrictEqual(['quizRounds', 'quizPerfect', 'quizWins'].map((s) => saved.achievements.tracks.quiz.users.ana[s]), [1, 1, 1]);
});
test('then `!quiz` shows the result to everybody, also in #general, and `!rank` and `!achievements` know the quiz', async () => {
    assert.match(said(await say('bea', '!quiz')), /<@ana> won with \*\*5 of 5\*\* right[^]*The next quiz starts/);
    assert.match(JSON.stringify(body(await say('ana', '!rank', { channel: LAB }))), /🎯 Quiz: 1 quiz finished · 1 won with 5 or more players · 1\/3 badges/);
    assert.match(JSON.stringify(body(await say('ana', '!achievements', { channel: LAB }))), /Quiz Champion/);
});
test('one listener for all buttons: a press goes to the feature its id starts with, and to no other', async () => {
    assert.strictEqual(client.listenerCount('interactionCreate'), 1);
    for (const [id, answer] of [['qz:gone:play', /This quiz is closed/], ['pv:gone:0', /^This vote is closed\.$/], ['pv:gone:qz:play', /^This vote is closed\.$/], ['gv:gone:handled:k1', /These buttons are for/]]) assert.match(said((await press('ana', id)).payload), answer, id);
});
test('the hero vote is due in the same minute: the quiz comes after both of its polls, not between them', async () => {
    const { send } = channels[VOTES], { now } = Date, at = Date.parse('2027-10-01T17:00:30Z');      // the 1st, a Friday, and summer time: 10 AM Pacific
    const on = at - 24 * 60 * 60 * 1000;
    checkAll(true);
    Date.now = () => at;
    channels[VOTES].send = async (p) => { await settled(); return send(p); };                 // as long as Discord needs
    try {
        await boot({ achievements: badgeFile(), 'hero-vote': { enabledAt: on, open: null, past: [] }, quiz: { ...quizFile(), enabledAt: on } });
        for (let i = 0; i < 20 && to(VOTES).length < 3; i++) await settled();
        assert.deepStrictEqual(to(VOTES).map((p) => p.nonce.replace(/-[a-z0-9]+/, '')), ['hv-pvp', 'hv-pve', 'qz']);
    } finally { Date.now = now; channels[VOTES].send = send; }
});
test('somebody who was forgotten: no count, no badge and no message from the quiz, also at the start, and an answer of theirs is marked', async () => {
    const news = (userId) => ({ userId, lines: ['📚 **Quiz Regular** — Finished 5 quizzes'], at: Date.now() });
    const files = { achievements: badgeFile(), forgotten: { old: { at: '2026-12-23T00:00:00.000Z', marks: [] } }, quiz: { ...quizFile(), players: { ...quizFile().players, new: { name: 'new_name', rounds: 5, perfect: 0, wins: 0 } }, news: [news('old')] } };
    const { feed } = await boot(files);
    assert.deepStrictEqual([feed.length, letters.map((l) => l.to), Object.keys(saved.achievements.tracks.quiz.users)], [1, ['new'], ['new']]);
    assert.match(feed[0], /<@new>/);
    await say('owner', '!quiz on');
    await say('ben', '!quiz start', ADMIN);
    const [{ id: round }] = saved.quiz.open;
    for (const from of ['old', 'new']) assert.strictEqual((await press(from, `qz:${round}:0:1`)).kind, 'update');
    assert.deepStrictEqual(saved.quiz.open[0].players, { old: { name: 'old_name', answers: [1], uncounted: true }, new: { name: 'new_name', answers: [1] } });
    await boot({ ...files, forgotten: { old: { at: '2026-12-23T00:00:00.000Z', marks: [], back: '2026-12-23T12:00:00.000Z' } } });
    assert.deepStrictEqual(Object.keys(saved.achievements.tracks.quiz.users).sort(), ['new', 'old'], 'counted again');
});
test('the quiz only ever writes its own file and the badges, never the knowledge base', () => {
    assert.deepStrictEqual(Object.keys(saved).filter((name) => /vote|knowledge/.test(name)), []);
    assert.ok(readFile(path.join(__dirname, '..', '..', '.gitignore'), 'utf8').split('\n').includes('xyian-bot-project/data/quiz.json'));
});
test('!help names it, with who may do what, what only the owner can do in the part for that, and still fits in an embed', async () => {
    const { description, fields } = body(await say('ana', '!help')).embeds[0], owner = fields.find((f) => f.name === 'Owner only').value;
    assert.match(description, /\*\*Everyone:\*\*[^]*`!quiz` —[^]*Admin[^]*`!quiz test` \/ `start` \/ `close real` —/);
    assert.match(owner, /`!quiz on` \/ `off` —/);
    assert.doesNotMatch(description, /!quiz on/);
    assert.ok(description.length <= 4096 && owner.length <= 1024, `${description.length} and ${owner.length}`);
});
test('no question counts as checked by accident: `checked` is true or false, nothing else', () => {
    assert.ok(asShipped.every((v) => v === true || v === false));
});

(async () => {
    let passed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; quiet.log(`  ✓ ${name}`); }
        catch (e) { quiet.error(`  ✗ ${name}\n    ${e.stack.split('\n').slice(0, 12).join('\n    ')}`); process.exitCode = 1; }
    }
    quiet.log(`\n${passed}/${tests.length} passed`);
    process.exit(process.exitCode || 0);                // the health server keeps running otherwise
})();
