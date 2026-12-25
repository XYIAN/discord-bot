'use strict';

// ── Quiz: rules and texts ───────────────────────────────────────────────────
// Once a week, 5 questions about Archero 2. One post with the button "Play"; whoever
// presses it gets the questions one after the other, and only that person sees them.
//
// Pure: no Discord, no clock, no disk, and nothing changes its arguments.
// lib/quiz-desk.js does the posting. The day, the hour and the length are in
// lib/quiz-config.js, the questions in lib/quiz-questions.js.
//
// A round has its own copy of its questions, with the answers in their mixed order. So a
// release in the middle of a round, with a question changed or taken out, changes nothing
// for the people who are playing.
//
// The buttons have ids that start with `qz:`
//   qz:<round>:play        on the public post. The one beside it is about the pings, see lib/ping-roles.js
//   qz:<round>:go          "Start" and "Next question", on the message only that member sees
//   qz:<round>:<n>:<a>     answer a (0 to 3, in the mixed order) to question n (from 0)

const { onPost } = require('./ping-roles');

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const LEVELS = ['easy', 'medium', 'hard'];
/** What a question may have at most. Discord allows 80 on a button. */
const LIMITS = { text: 100, answer: 60, why: 160, answers: 4 };
/** Names in the ranking of a result. The rest is counted: "and 12 more". That is close to the 4,000 characters of one message. */
const NAMES_SHOWN = 90;
/** With more winners than this, the headline counts them, and their names are in the first line of the ranking. */
const WINNERS_NAMED = 5;
/** With fewer players than this, nobody is told how many had a question right: with one or two, that shows who picked what. */
const COUNTS_FROM = 3;
const COMPONENTS_V2 = 1 << 15;
const TYPE = { row: 1, button: 2, text: 10, separator: 14, container: 17 };
const STYLE = { blue: 1, grey: 2, green: 3, red: 4, link: 5 };
const COLOR = { quiz: 0xe67e22, right: 0x2ecc71, wrong: 0xe74c3c, badge: 0x5865f2 };
const NO_PINGS = { parse: [] };
const MEDALS = ['🥇', '🥈', '🥉'];
const TEST_NOTE = '🧪 This is a test. It does not count for anything.';
const THANKS = '💜 Thanks for playing!';
/** The start of the line to the officials, by which the bot finds it again. */
const NO_QUIZ = '**Quiz** — no quiz this week.';

const stamp = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;
const people = (n) => (n === 1 ? '1 person' : `${n} people`);
const listed = (all) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]);
const mention = (id) => `<@${id}>`;

/** `news`: new badges that still have to be announced. */
const emptyState = () => ({ enabledAt: null, open: [], past: [], used: [], players: {}, news: [] });

// ── When ────────────────────────────────────────────────────────────────────

/** Within the hours around midnight UTC that belong to the daily reset. */
function nearReset(ms, cfg) {
    const intoDay = ms % DAY_MS, margin = cfg.resetHours * HOUR_MS;
    return intoDay < margin || intoDay >= DAY_MS - margin;
}

/** The same moment, or the first one after the daily reset when it would be too close to it. */
function awayFromReset(ms, cfg) {
    const margin = cfg.resetHours * HOUR_MS;
    return nearReset(ms, cfg) ? Math.floor((ms + margin) / DAY_MS) * DAY_MS + margin : ms;
}

/** The last weekly start up to `now` (step -1), or the first one after it (step 1). */
function scheduled(now, step, cfg) {
    const midnight = Math.floor(now / DAY_MS) * DAY_MS;
    let at = midnight + (cfg.day - new Date(midnight).getUTCDay()) * DAY_MS + cfg.hour * HOUR_MS;
    while (at > now) at -= 7 * DAY_MS;
    while (at + 7 * DAY_MS <= now) at += 7 * DAY_MS;
    return step < 0 ? at : at + 7 * DAY_MS;
}

const realOpen = (state) => state.open.find((r) => !r.test) || null;

/**
 * Has this week had its quiz? One that somebody started by hand counts when it began at most as long before the weekly start as a round
 * is open, so two never follow each other within days. One whose post was deleted, for example started by mistake, only counts from the
 * weekly start on. A week that was skipped because of too few checked questions counts as well. Looks at all rounds, not only at the
 * newest: that one can be the mistake.
 */
function isCovered(state, at, cfg) {
    return [...state.past, ...state.open.filter((r) => !r.test)].some((r) => r.startedAt >= at - (r.removed ? 0 : cfg.openDays * DAY_MS)) || (state.skipped || 0) >= at;
}

/** The weekly start that should happen right now, or null. One from before the quiz was turned on does not count. */
function dueStart(state, now, cfg) {
    if (!state.enabledAt || realOpen(state) || nearReset(now, cfg)) return null;
    const at = scheduled(now, -1, cfg);
    return at < state.enabledAt || now - at > cfg.catchUpDays * DAY_MS || isCovered(state, at, cfg) ? null : at;
}

function nextStart(state, now, cfg) {
    let at = scheduled(now, 1, cfg);
    while (isCovered(state, at, cfg)) at += 7 * DAY_MS;
    return at;
}

// ── The questions of a round ────────────────────────────────────────────────

/** Fisher-Yates. `random` like Math.random. */
function shuffled(all, random) {
    const out = [...all];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

/** The levels without enough questions in the pool: [{ level, have, need }]. Empty when a round can be made. */
const missing = (pool, cfg) => Object.entries(cfg.levels).map(([level, need]) => ({ level, need, have: pool.filter((q) => q.level === level).length })).filter(({ have, need }) => have < need);

/**
 * The questions of the next round, easy ones first. `used` has the ids of all earlier rounds, the newest last. New questions come
 * first, in any order, and then the ones that were asked longest ago: so none comes again before all others of its level were used.
 */
function pick({ pool, used, cfg, random }) {
    const lastAsked = (q) => used.lastIndexOf(q.id);
    return Object.entries(cfg.levels).flatMap(([level, n]) => shuffled(pool.filter((q) => q.level === level), random).sort((a, b) => lastAsked(a) - lastAsked(b)).slice(0, n));
}

/** The copy that a round keeps: the answers in a new order, and which of them is right. */
function mixed({ id, level, text, right, wrong, why }, random) {
    const answers = shuffled([right, ...wrong], random);
    return { id, level, text, answers, right: answers.indexOf(right), why };
}

/** `bell`: what its post shows about the pings, see onPost() in lib/ping-roles.js. It stays there with every edit, so it is kept with the round. */
function createRound({ id, test, now, guildId, channelId, pool, used, cfg, random, bell }) {
    return {
        id, test: Boolean(test), guildId, channelId, startedAt: now,
        closesAt: test ? now + cfg.testHours * HOUR_MS : awayFromReset(now + cfg.openDays * DAY_MS, cfg),
        questions: pick({ pool, used, cfg, random }).map((q) => mixed(q, random)),
        players: {}, ...(bell ? { bell } : {}),
    };
}

/** `used` after a round went out. */
const nowUsed = (used, round) => { const ids = round.questions.map((q) => q.id); return [...used.filter((id) => !ids.includes(id)), ...ids]; };

// ── Playing ─────────────────────────────────────────────────────────────────

const answersOf = (round, userId) => (Object.hasOwn(round.players, userId) ? round.players[userId].answers : []);
const rightOf = (round, answers) => answers.filter((a, n) => a === round.questions[n].right).length;
const isOpen = (round, now) => now < round.closesAt;

/**
 * The first answer counts, and the questions are answered in their order. Returns the changed round, or null when this answer does not count.
 * `uncounted`: somebody `!forget` has deleted plays again. That stays with this round, also when they are counted again before it closes.
 */
function give(round, { userId, name, n, choice, now, uncounted = false }) {
    const answers = answersOf(round, userId);
    if (!isOpen(round, now) || n !== answers.length || n >= round.questions.length || choice >= round.questions[n].answers.length) return null;
    const marked = uncounted || (answers.length > 0 && round.players[userId].uncounted);
    return { ...round, players: { ...round.players, [userId]: { name, answers: [...answers, choice], ...(marked ? { uncounted: true } : {}) } } };
}

// ── The result ──────────────────────────────────────────────────────────────

/** What is kept of a closed round. Who gave which answer is not in it, only how many each person had right. `right` of a question is null when that would show it. */
function summary(round, { url, resultId = null }) {
    const { id, startedAt, closesAt, questions, players } = round;
    const howMany = (n, right) => (Object.keys(players).length < COUNTS_FROM ? null : Object.values(players).filter((p) => p.answers[n] === right).length);
    return {
        id, startedAt, closedAt: closesAt, url, resultId, ...(round.forgotten ? { forgotten: round.forgotten } : {}),
        questions: questions.map((q, n) => ({ id: q.id, text: q.text, answer: q.answers[q.right], right: howMany(n, q.right) })),
        players: Object.entries(players).map(([userId, p]) => ({ id: userId, name: p.name, right: rightOf(round, p.answers), all: p.answers.length === questions.length })),
    };
}

/**
 * Most right answers first. Equal ones share a place, and the next place is skipped (1, 1, 3): [{ place, right, n, ids }].
 * `n` is how many are there, `ids` who: somebody who was forgotten is in a closed quiz without an id.
 */
function standings({ players }) {
    return [...new Set(players.map((p) => p.right))].sort((a, b) => b - a).map((right) => {
        const here = players.filter((p) => p.right === right);
        return { right, place: 1 + players.filter((p) => p.right > right).length, n: here.length, ids: here.filter((p) => p.id).map((p) => p.id) };
    });
}

/** The first place, as in standings(). Null when nobody had a question right. */
const winners = (entry) => { const [first] = standings(entry); return first && first.right ? first : null; };
/**
 * Did enough people play for a win to count? With those who were forgotten while it was open, or it would cost the winner the win.
 * Somebody who then plays again is in it twice: better one too many than one too few.
 */
const isBigEnough = ({ players, forgotten = 0 }, minPlayers) => players.length + forgotten >= minPlayers;

/**
 * The counts for the badges after this round: { [userId]: { name, rounds, perfect, wins } }.
 *   rounds    all questions answered. Who stops after one has not played the round
 *   perfect   every question right
 *   wins      first place, alone or shared, when enough people played for it to mean something
 * Somebody who is not counted keeps what they have, and still is one of those who played. But they take the win from nobody:
 * after `!forget` they can play the same quiz again, and know the answers by then.
 */
function countUp(players, entry, cfg, isCounted = () => true) {
    const next = { ...players }, counted = entry.players.filter(({ id }) => isCounted(id));
    const first = isBigEnough(entry, cfg.minPlayersForWin) && winners({ players: counted }), won = first ? first.ids : [];
    for (const p of counted) {
        const old = Object.hasOwn(players, p.id) ? players[p.id] : { rounds: 0, perfect: 0, wins: 0 };
        next[p.id] = { name: p.name, rounds: old.rounds + (p.all ? 1 : 0), perfect: old.perfect + (p.right === entry.questions.length ? 1 : 0), wins: old.wins + (won.includes(p.id) ? 1 : 0) };
    }
    return next;
}

/** `players` again, from the counts that lib/achievements.js has. For when data/quiz.json is gone. */
const playersFrom = (counts) => Object.fromEntries(Object.entries(counts).map(([id, c]) => [id, { name: c.username, rounds: c.quizRounds, perfect: c.quizPerfect, wins: c.quizWins }]));

/**
 * New badges as they wait to be announced: one entry for each member, [{ userId, lines, at }]. What is already waiting is left out,
 * because the bot can stop between noting a badge here and saving it, and then finds the same one as new again.
 */
function newsOf(unlocked, waiting, at) {
    const news = new Map();
    for (const { userId, achievement: a } of unlocked) {
        const line = `${a.emoji} **${a.name}** — ${a.description}`;
        if (!waiting.some((w) => w.userId === userId && w.lines.includes(line))) news.set(userId, [...(news.get(userId) || []), line]);
    }
    return [...news].map(([userId, lines]) => ({ userId, lines, at }));
}

/**
 * For `!forget`: the state without this member, or the very same one when nothing of theirs is in it. Of a closed quiz it stays how many
 * they had right, without who it was: or the number of players, the places and the winners of the others would not be true any more.
 * Of an open one only that somebody was taken out (`forgotten`, a number): see isBigEnough().
 */
function withoutMember(state, id) {
    const { open, past, players = {}, news = [] } = state;
    const has = (all) => Object.hasOwn(all, id), omit = ({ [id]: _, ...others }) => others;
    if (!has(players) && !open.some((r) => has(r.players)) && !past.some((e) => e.players.some((p) => p.id === id)) && !news.some((x) => x.userId === id)) return state;
    return {
        ...state,
        open: open.map((r) => (has(r.players) ? { ...r, players: omit(r.players), forgotten: (r.forgotten || 0) + 1 } : r)),
        past: past.map((e) => ({ ...e, players: e.players.map((p) => (p.id === id ? { right: p.right, all: p.all } : p)) })),
        players: omit(players),
        news: news.filter((x) => x.userId !== id),
    };
}

// ── What it looks like ──────────────────────────────────────────────────────

const words = (content) => ({ type: TYPE.text, content });
const row = (...components) => ({ type: TYPE.row, components });
const button = (custom_id, label, style, more) => ({ type: TYPE.button, style, label, custom_id, ...more });
const container = (components) => ({ flags: COMPONENTS_V2, components: [{ type: TYPE.container, accent_color: COLOR.quiz, components }], allowedMentions: NO_PINGS });

/** The public post. When it is closed, the button is gone. */
function post(round, { closed = false } = {}) {
    const played = Object.keys(round.players).length, pings = onPost(closed ? null : round.bell);
    const ends = closed ? `Closed ${stamp(round.closesAt, 'D')} · ${played ? `${people(played)} played` : 'nobody played this time'}`
        : `Closes ${stamp(round.closesAt, 'R')}${played ? ` · ${people(played)} played so far` : ''}`;
    return container([
        words(`## 🎯 Archero quiz\nHow well do you know Archero 2? ${round.questions.length} questions, ${LIMITS.answers} answers each.${round.test ? `\n-# ${TEST_NOTE}` : ''}`),
        ...(closed ? [] : [words('• Press **Play**. Only you see your questions and your answers.\n• Take your time. Speed gives no points.\n• Everybody can play once.')]),
        { type: TYPE.separator },
        words(`${ends}${closed ? '' : '\n-# The result shows the names of everybody who played, and how many they had right.'}${pings.line}`),
        ...(closed ? [] : [row(button(`qz:${round.id}:play`, 'Play', STYLE.green, { emoji: { name: '🎯' } }), ...pings.buttons)]),
    ]);
}

/** A message only one member sees. Always with all three parts, because it takes the place of the one before. */
const own = (title, description, color, components = []) => ({ content: '', embeds: [{ title, description, color }], components, allowedMentions: NO_PINGS });

/** The first message after "Play". It says what becomes public before there is a question. */
function intro(round) {
    return own('🎯 Archero quiz', [
        ...(round.test ? [`${TEST_NOTE}\n`] : []),
        `👥 **Read this first:** when the quiz closes, everybody can see the result in <#${round.channelId}>. It has the names of all who played, and how many questions they had right. It does not show which answers you picked.`,
        `If you do not want that, do not press Start. Nothing is saved before your first answer.\n`,
        `• There are ${round.questions.length} questions. Your first answer counts, and you cannot change it.`,
        '• You can stop and come back later: press **Play** again.',
        '• A question without an answer counts as not right.',
    ].join('\n'), COLOR.quiz, [row(button(`qz:${round.id}:go`, 'Start', STYLE.green))]);
}

const heading = (round, n) => `Question ${n + 1} of ${round.questions.length}`;

/** One button under the other, because Discord cuts long ones when they are side by side on a phone. */
function ask(round, n) {
    const { text, answers, level } = round.questions[n];
    return own(heading(round, n), `**${text}**\n-# ${level[0].toUpperCase()}${level.slice(1)}${round.test ? ` · ${TEST_NOTE}` : ''}`, COLOR.quiz,
        answers.map((label, a) => row(button(`qz:${round.id}:${n}:${a}`, label, STYLE.blue))));
}

/** "4 of 5 right", and one sign for each question. */
function score(round, answers) {
    return `**You had ${rightOf(round, answers)} of ${round.questions.length} right.**  ${round.questions.map((q, n) => (answers[n] === q.right ? '✅' : '❌')).join('')}`;
}
const comesAt = (round, now) => (isOpen(round, now) ? `The result comes ${stamp(round.closesAt, 'R')} in <#${round.channelId}>.` : `The result is on its way to <#${round.channelId}>.`);

/** After an answer: whether it was right, and why. After the last one also how it went. */
function reveal(round, answers, n, now = round.startedAt) {
    const { text, answers: labels, right, why } = round.questions[n], picked = answers[n], ok = picked === right;
    const last = n === round.questions.length - 1;
    const verdict = ok ? `✅ **Right!** ${why}` : `❌ **Not right.** The right answer is **${labels[right]}**. ${why}`;
    const styleOf = (a) => (a === right ? STYLE.green : a === picked ? STYLE.red : STYLE.grey);
    return own(heading(round, n), `**${text}**\n\n${verdict}${last ? `\n\n${score(round, answers)}\n${comesAt(round, now)}\n${THANKS}` : ''}`, ok ? COLOR.right : COLOR.wrong, [
        ...labels.map((label, a) => row(button(`qz:${round.id}:${n}:${a}`, label, styleOf(a), { disabled: true }))),
        ...(last ? [] : [row(button(`qz:${round.id}:go`, 'Next question', STYLE.blue))]),
    ]);
}

const done = (round, answers, now) => own('🎯 You have played this quiz', `${score(round, answers)}\n${comesAt(round, now)}\n${THANKS}`, COLOR.quiz);
/** For a button of a round that is over. No `round` when it is not known any more: its result is out, it was a test, or its post was deleted. */
function over(round, answers = []) {
    const next = round && Object.keys(round.players).length ? comesAt(round, round.closesAt) : 'Type `!quiz` to see the last result, or when the next quiz starts.';
    return own('🎯 This quiz is closed', answers.length ? `${score(round, answers)}\n${next}\n${THANKS}` : next, COLOR.quiz);
}

/** What a member sees after "Play" (`fresh`), "Start" and "Next question". */
function view(round, userId, { now, fresh = false }) {
    const answers = answersOf(round, userId);
    if (!isOpen(round, now)) return over(round, answers);
    if (answers.length >= round.questions.length) return done(round, answers, now);
    return fresh && !answers.length ? intro(round) : ask(round, answers.length);
}

/** The lines of the ranking, with at most NAMES_SHOWN names in all of them together. */
function ranking(entry) {
    let room = NAMES_SHOWN;
    return standings(entry).map(({ place, right, n, ids }) => {
        const shown = ids.slice(0, room), more = n - shown.length;
        room -= shown.length;
        const names = !shown.length ? people(n) : `${shown.map(mention).join(', ')}${more ? ` and ${more} more` : ''}`;
        // The place is bold because Discord turns lines starting with "4. " into a list and counts on by itself. No medal for nothing right.
        return `${(right && MEDALS[place - 1]) || `**${place}.**`} **${right} of ${entry.questions.length}:** ${names}`;
    });
}

function headline(entry) {
    const won = winners(entry);
    if (!entry.players.length) return 'Nobody played this time.';
    if (!won) return 'Nobody had a question right this time. The next one is yours!';
    const { right, n, ids } = won, more = n - ids.length;
    return `${n > WINNERS_NAMED || !ids.length ? `**${people(n)}**` : listed([...ids.map(mention), ...(more ? [`${more} more`] : [])])} won with **${right} of ${entry.questions.length}** right! 🎉`;
}

/**
 * The post with the result, from what is kept of a round. The link to the quiz is also how the bot finds this message again after a restart.
 * `minPlayers`: with fewer, the winner is named but the win does not count for the badge, and that has to stand there.
 */
function result(entry, { test = false, note, minPlayers = 0 } = {}) {
    const played = entry.players.length, tooFew = !isBigEnough(entry, minPlayers) && winners(entry) !== null;
    return container([
        words(`## 🏆 Quiz result\n${headline(entry)}\n-# ${people(played)} played · closed ${stamp(entry.closedAt, 'D')}${tooFew ? `\n-# A win counts for the badge when at least ${minPlayers} people play.` : ''}${test ? `\n-# ${TEST_NOTE}` : ''}`),
        ...(played ? [{ type: TYPE.separator }, words(ranking(entry).join('\n'))] : []),
        { type: TYPE.separator },
        words(`**The questions and the right answers**\n${entry.questions.map((q, n) => `**${n + 1}.** ${q.text}\n✅ **${q.answer}**${q.right === null ? '' : ` · ${q.right} of ${played} had it right`}`).join('\n')}${note ? `\n\n${note}` : ''}`),
        row({ type: TYPE.button, style: STYLE.link, label: 'See the quiz', url: entry.url }),
    ]);
}

// A new badge looks like every other one: see announceUnlocks() in bot.js.
const badgePost = ({ userId, lines }, channelId) => ({ embeds: [{ title: '🏆 Achievement unlocked', description: `${mention(userId)}\n${lines.join('\n')}\n-# in <#${channelId}>`, color: COLOR.badge, footer: { text: '!rank · !achievements · !leaderboard' } }], allowedMentions: NO_PINGS });
const badgeLetter = ({ lines }, feedId) => ({ embeds: [{ title: '🏆 Achievement unlocked!', description: `${lines.join('\n')}\n\nSee your badges and the next ones to aim for with \`!achievements\`, and your overall progress with \`!rank\`. This was also posted in <#${feedId}>.\n\n${THANKS}`, color: COLOR.badge, footer: { text: 'Arch 2 Addicts — Achievements' } }], allowedMentions: NO_PINGS });

const partsOf = (message) => JSON.stringify(message.components || []);
const isPostOf = (message, id) => partsOf(message).includes(`"qz:${id}:play"`);
const isResultOf = (message, url) => partsOf(message).includes(`"url":"${url}"`);
/** Is this the post about these badges, or the private message? In a private chat there is nobody else, so the member is not named there. */
const isNewsOf = (message, { userId, lines }, step) => (message.embeds || []).some(({ description = '' }) => (step === 'letter' || description.startsWith(mention(userId))) && lines.every((line) => description.includes(line)));
const isSkipNotice = (message) => String(message.content).includes(NO_QUIZ);

// ── Answers to commands ─────────────────────────────────────────────────────

const text = {
    notSaved: () => '❌ Your answer could not be saved, so it does not count yet. Please press it again.',
    none: (next) => ({ embeds: [{ title: '🎯 Archero quiz', description: `${next ? '' : 'There is no quiz right now. '}5 questions about Archero 2, and everybody can play.${next ? ` The next one starts ${stamp(next, 'F')}.` : ''}`, color: COLOR.quiz }] }),
    open: (round, url) => ({ embeds: [{ title: '🎯 Archero quiz', description: `The quiz is open! ${round.questions.length} questions about Archero 2, and it closes ${stamp(round.closesAt, 'R')}.\n\n**[Go to the quiz and press Play](${url})**`, color: COLOR.quiz }] }),
    beingPosted: (round) => `⏳ The quiz is being posted in <#${round.channelId}>. Look again in a few minutes.`,
    closing: (round) => `⏳ The quiz is closed. The result is on its way to <#${round.channelId}>.`,
    next: (at) => `The next quiz starts ${stamp(at, 'F')}.`,
    tooFew: (few) => `It takes more checked questions: ${few.map(({ level, have, need }) => `${have} of ${need} ${level}`).join(', ')}. An official reads them, and then they get \`checked: true\` in \`lib/quiz-questions.js\`.`,
    on: ({ at, channelId, days, few }) => `✅ The quiz is **on**. The next one starts ${stamp(at, 'F')} in <#${channelId}>, and then one every week, open for ${days} days. Nothing is posted before that.${few.length ? `\n⚠️ **It cannot start yet.** ${text.tooFew(few)}` : ''}\n\`!quiz start\` starts one now, \`!quiz test\` shows it only here, \`!quiz off\` turns it off.`,
    off: (round) => `⏸️ The quiz is **off**. No new one starts.${round ? ' The one that is open goes on, and its result is still posted. `!quiz close real` ends it now.' : ''}`,
    isOff: () => '⏸️ The quiz is off. The owner turns it on with `!quiz on`. `!quiz test` works without that.',
    already: (round, url) => `🎯 There is a ${round.test ? 'test' : 'quiz'} open already: ${url}\n\`!quiz close${round.test ? '' : ' real'}\` ends it with a result.`,
    notInGeneral: () => '❌ Not here, because everybody would see the test. Please type it in a channel for testing.',
    cannotStart: (few) => `❌ Not started. ${text.tooFew(few)}`,
    started: (round, url) => `✅ The ${round.test ? 'test' : 'quiz'} is open until ${stamp(round.closesAt, 'F')}: ${url}\n${round.test ? '`!quiz close` ends it and shows the result here. It also has questions that nobody has checked yet.' : 'Started by mistake? Delete that post, and the quiz ends without a result.'}`,
    noTest: (real) => (real ? '❓ There is no test open. To end the quiz for everybody, type `!quiz close real`.' : 'There is no quiz open.'),
    noReal: () => 'There is no quiz open.',
    closed: (round) => `✅ Closed. ${Object.keys(round.players).length ? `The result is in <#${round.channelId}>.` : 'Nobody played, so there is no result.'}`,
    gone: () => 'The post was deleted, so the quiz ended without a result.',
    failed: (e) => `❌ That did not work: ${e.message}. \`!quiz\` shows what is open.`,
    log: {
        open: (round, url) => `🎯 **Quiz** — open in <#${round.channelId}> until ${stamp(round.closesAt, 'F')}: ${url}`,
        closed: (round, entry) => `🎯 **Quiz** — closed, ${people(entry.players.length)} played${entry.players.length ? `, result posted in <#${round.channelId}>. ${standings(entry).map((s) => `${s.right} right: ${s.ids.length}`).join(' · ')}` : ', so there is no result'}${entry.players.length < COUNTS_FROM ? '' : `. Right answers per question: ${entry.questions.map((q) => `\`${q.id}\` ${q.right}`).join(', ')}`}`,
        gone: (round) => `🎯 **Quiz** — the ${round.test ? 'test' : 'post'} in <#${round.channelId}> was deleted, so it ends without a result.`,
        skipped: (few) => `⚠️ ${NO_QUIZ} ${text.tooFew(few)}`,
        regained: (n) => `❌ **Quiz** — \`data/quiz.json\` is gone or cannot be read. Nobody loses a count: the ones of ${people(n)} are back, from the file with the badges. Lost are the old results, the list of used questions, and a quiz if one was open. The quiz is **off** until the owner types \`!quiz on\`.`,
        failing: (e) => `❌ **Quiz** — something did not go through and is tried again until it does: ${e.message}`,
    },
};

module.exports = {
    LEVELS, LIMITS, NAMES_SHOWN, NO_PINGS, emptyState, nearReset, awayFromReset, scheduled, isCovered, dueStart, nextStart, realOpen,
    missing, pick, mixed, createRound, nowUsed, answersOf, rightOf, isOpen, give, summary, standings, countUp, playersFrom, newsOf, withoutMember,
    post, intro, ask, reveal, done, over, view, result, badgePost, badgeLetter, isPostOf, isResultOf, isNewsOf, isSkipNotice, stamp, text,
};
