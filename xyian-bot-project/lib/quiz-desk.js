'use strict';

// ── Quiz: the Discord half ──────────────────────────────────────────────────
// `!quiz`, the buttons, the weekly start and the closing time. The rules and every text
// are in lib/quiz.js; bot.js routes commands and clicks here.
//
// OFF until the owner types `!quiz on`. A lost or unreadable state file also means off, but
// not that nobody has played: the counts then come back from the file with the badges.
//
// An answer is checked and saved before the first `await`, so it counts even when Discord
// never hears our reply, and pressing twice cannot count twice.
//
// NEVER TWICE. Railway can stop the bot between a send and the save that records it. So a
// round, and the time its result is about to be sent, are saved first, and after a restart
// or a lost answer the bot looks in the channel before it sends again. Same approach as
// lib/hero-vote.js and lib/picture-vote-desk.js.
//
// The badges are not counted up here. counts() is the whole truth, and the numbers in the
// file with the badges are set from it after each quiz and at every boot. New badges wait in
// `news` until they are announced, so a restart or an error in between loses none.
//
// FORGOTTEN (`!forget`): removeMember() takes out everything about them. Playing again after
// that is up to them: their answers and the result are saved like anybody's, but it gives them
// no counts and no badges, also not when they are counted again before that quiz closes.

const crypto = require('crypto');
const CONFIG = require('./quiz-config');
const { QUESTIONS } = require('./quiz-questions');
const { idAt } = require('./hero-vote');
const Q = require('./quiz');

const NEEDS = { on: 'owner', off: 'owner', test: 'admin', start: 'admin', close: 'admin' };

const MINUTE_MS = 60 * 1000;
/** Without new players, one edit an hour: it is how the bot notices that somebody deleted the post. */
const LOOK_EVERY_MS = 60 * MINUTE_MS;
/** A private message about a badge that does not go through for this long is given up. The post about it is there. */
const LETTER_GIVE_UP_MS = 24 * LOOK_EVERY_MS;
/** A test whose result does not go through for this long, for example because the bot may no longer write there, is thrown away. */
const TEST_GIVE_UP_MS = 24 * LOOK_EVERY_MS;

/** Discord's "Unknown Channel" and "Unknown Message": deleted, so asking again will not help. */
const isGone = (e) => e.code === 10003 || e.code === 10008;
/** Discord's "Missing Access": the channel is there, but the bot may no longer look into it. */
const isClosedOff = (e) => e.code === 50001;
/** Private messages closed, no server in common any more, no such person, or a bot: this person cannot get one. */
const takesNone = (e) => [50007, 50278, 50001, 50033, 10013].includes(e.code);
/** Discord compares the nonces of everything a bot sends, not only within one channel, so every private message needs its own. 25 characters at most. */
const nonceOf = (...parts) => crypto.createHash('sha256').update(parts.join(':')).digest('base64url').slice(0, 25);

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {string} deps.channelId      where the quiz goes
 * @param {object} deps.state          as loaded: { enabledAt, open, past, used, players, news, skipped, owed }
 * @param {(state: object) => boolean} deps.save       false when the write failed
 * @param {(text: string, options?: { act?: boolean }) => Promise<*>} deps.report   one line for the log; `act`: an official has to do something. Null when it did not go out
 * @param {() => string[]} deps.officialIds            the channels where a line with `act` can be
 * @param {(channel: object) => boolean} deps.isGeneral
 * @param {(userId: string) => boolean} [deps.isCounted]   false for who was forgotten
 * @param {object} deps.badges
 * @param {string} deps.badges.feedId                  where new badges are announced
 * @param {() => object} deps.badges.counts            the counts as the file with the badges has them, in the shape of counts() below
 * @param {(counts: object, note: (unlocked: object[]) => void) => void} deps.badges.sync   sets them there. Calls `note` with the new badges first, and changes nothing when that or its own save fails: then it throws
 * @param {object} [deps.pings]                        who gets a ping, see lib/ping-roles-desk.js
 * @param {object[]} [deps.questions]
 * @param {() => number} [deps.now]
 * @param {() => number} [deps.random]
 */
function createQuiz({ client, channelId, state, save, report, officialIds, isGeneral, isCounted = () => true, badges, pings = null, questions = QUESTIONS, cfg = CONFIG, now = Date.now, random = Math.random }) {
    // A missing file is not a quiz that nobody has played. Not saved before there is something to save, so a broken file is still there to look at.
    const lost = !(state && Array.isArray(state.open) && Array.isArray(state.past));
    state = { ...Q.emptyState(), ...(lost ? { players: Q.playersFrom(badges.counts()) } : state) };
    let regained = lost ? Object.keys(state.players).length : 0;

    /** Memory follows the disk: when the write fails, nothing has happened. */
    function commit(next) {
        if (!save(next)) return false;
        state = next;
        return true;
    }
    const mustCommit = (next) => { if (!commit(next)) throw new Error('could not save data/quiz.json'); };

    const find = (id) => state.open.find((r) => r.id === id) || null;
    const withRound = (round) => ({ ...state, open: state.open.map((r) => (r.id === round.id ? round : r)) });
    const without = (id) => ({ ...state, open: state.open.filter((r) => r.id !== id) });
    /** Always from the newest state: an answer may have come in while we were waiting for Discord. */
    const patch = (id, change) => { mustCommit(withRound({ ...find(id), ...change })); return find(id); };

    const testOpen = () => state.open.find((r) => r.test) || null;
    const checked = () => questions.filter((q) => q.checked === true);
    const urlOf = (r) => `https://discord.com/channels/${r.guildId}/${r.channelId}${r.messageId ? `/${r.messageId}` : ''}`;
    const tell = (line, options) => Promise.resolve(report(line, options)).catch((e) => console.error(`⚠️  Quiz: could not report: ${e.message}`));

    function newId() {
        const taken = new Set([...state.open, ...state.past].map((r) => r.id));
        let t = now();
        while (taken.has(t.toString(36))) t++;
        return t.toString(36);
    }

    /** Our own message matching `match`, sent since `since`. */
    async function findSent(where, since, match) {
        const query = new URLSearchParams({ after: idAt(since - MINUTE_MS), limit: '100' });
        const messages = await client.rest.get(`/channels/${where}/messages`, { query });
        return messages.find((m) => m.author.id === client.user.id && match(m)) || null;
    }
    const send = async (round, payload, nonce) => (await client.channels.fetch(round.channelId)).send({ ...payload, nonce, enforceNonce: true });
    const editPost = async (round, look) => (await client.channels.fetch(round.channelId)).messages.edit(round.messageId, Q.post(round, look));

    // ── Opening ─────────────────────────────────────────────────────────────

    /** The post is up. Only now its questions count as used, in the same save. */
    function posted(id, messageId) {
        const round = { ...find(id), messageId };
        mustCommit({ ...withRound(round), ...(round.test ? {} : { used: Q.nowUsed(state.used, round) }) });
        return find(id);
    }

    /** Saved without a message id: the bot stopped while posting, or Discord's answer got lost. Is the post there? */
    async function settle(id) {
        const round = find(id);
        const there = await findSent(round.channelId, round.startedAt, (m) => Q.isPostOf(m, id))
            .catch((e) => { if (isGone(e) || (round.test && isClosedOff(e))) return null; throw e; });
        if (there) return posted(id, there.id);
        mustCommit(without(id));
        return null;
    }

    async function open({ test, where, pool }) {
        const channel = await client.channels.fetch(where), bell = pings && !test ? await pings.bell('quiz') : null;
        const round = Q.createRound({ id: newId(), test, now: now(), guildId: channel.guildId, channelId: where, pool, used: test ? [] : state.used, cfg, random, bell: bell?.saved });
        mustCommit({ ...state, open: [...state.open, round] });
        let there = null;
        try {
            there = posted(round.id, (await send(round, { ...Q.post(round), ...(bell ? { allowedMentions: bell.allowedMentions } : {}) }, `qz-${round.id}`)).id);
        } catch (e) {
            // Still unknown after settle() itself fails: tick() asks again.
            there = find(round.id) && await settle(round.id).catch(() => null);
            if (!there) throw e;
        }
        if (!test) await tell(Q.text.log.open(there, urlOf(there)));
        return there;
    }

    // ── The number of players on the post ───────────────────────────────────

    /** Per round: { players, at } of the last edit. After a restart every open post gets one. */
    const drawn = new Map();

    /** Without new players only when the last edit is `every` ago. */
    async function refresh(round, every = LOOK_EVERY_MS) {
        const players = Object.keys(round.players).length, last = drawn.get(round.id);
        if (last && last.players === players && now() - last.at < every) return;
        try {
            await editPost(round);
            drawn.set(round.id, { players, at: now() });
        } catch (e) {
            if (!isGone(e) && !(round.test && isClosedOff(e))) throw e;
            await endGone(round.id);
        }
    }

    // ── Closing ─────────────────────────────────────────────────────────────

    /** The post or its channel was deleted by hand: the round is over, without a result. The week still had its quiz. */
    async function endGone(id) {
        const round = find(id);
        if (!round) return;
        const kept = { ...Q.summary({ ...round, players: {} }, { url: urlOf(round) }), closedAt: now(), removed: true };
        mustCommit({ ...without(id), ...(round.test ? {} : { past: [...state.past, kept].slice(-cfg.pastKept) }) });
        await tell(Q.text.log.gone(round));
    }

    const resultOf = (entry, more) => Q.result(entry, { minPlayers: cfg.minPlayersForWin, ...more });

    /** Post the result, once, and move the round to the past. Returns the closed round, or null when the post was deleted. */
    async function close(id) {
        let round = find(id);
        if (now() < round.closesAt) round = patch(id, { closesAt: now() });         // from here on no answer counts, so the result cannot change any more
        try {
            await editPost(round, { closed: true });
        } catch (e) {
            if (!isGone(e) && !(round.test && isClosedOff(e))) throw e;
            // Once the result is on its way, somebody deleting the post no longer stops it.
            if (!round.result) { await endGone(id); return null; }
        }
        round = find(id);                                                           // somebody may have been forgotten in the meantime
        if (Object.keys(round.players).length && !(round.result && round.result.messageId)) {
            const url = urlOf(round);
            let message = round.result ? await findSent(round.channelId, round.result.triedAt, (m) => Q.isResultOf(m, url)) : null;
            if (!message) {
                round = patch(id, { result: { triedAt: now() } });
                message = await send(round, resultOf(Q.summary(round, { url }), { test: round.test }), `qz-${id}-r`);
            }
            round = patch(id, { result: { ...round.result, messageId: message.id } });
        }
        const entry = Q.summary(round, { url: urlOf(round), resultId: round.result ? round.result.messageId : null });
        const counted = (userId) => isCounted(userId) && !round.players[userId].uncounted;
        mustCommit({ ...without(id), ...(round.test ? {} : { past: [...state.past, entry].slice(-cfg.pastKept), players: Q.countUp(state.players, entry, cfg, counted) }) });
        if (!round.test) {
            behind = true;
            await tell(Q.text.log.closed(round, entry));
        }
        return round;
    }

    // ── The timer ───────────────────────────────────────────────────────────

    // A command and the timer must not post at the same moment, so they take turns.
    let turn = Promise.resolve();
    const inTurn = (fn) => { const run = turn.then(fn); turn = run.catch(() => {}); return run; };

    /** Per round, and one for the weekly start: { tries, retryAt }. So a test in a channel that is gone does not hold up the real one. */
    const pauses = new Map();
    async function attempt(key, fn) {
        const { tries, retryAt } = pauses.get(key) || { tries: 0, retryAt: 0 };
        if (now() < retryAt) return;
        try {
            await fn();
            pauses.delete(key);
        } catch (e) {
            pauses.set(key, { tries: tries + 1, retryAt: now() + Math.min(60, 2 ** tries) * MINUTE_MS });
            console.warn(`⚠️  Quiz: did not go through (will retry): ${e.message}`);
            if (tries === 2) await tell(Q.text.log.failing(e));                     // the third time in a row, and once
        }
    }

    async function lookAfter({ id }) {
        const round = find(id) && (find(id).messageId ? find(id) : await settle(id));
        if (!round) return;
        if (now() < round.closesAt) return refresh(round);
        if (round.test && now() >= round.closesAt + TEST_GIVE_UP_MS) return mustCommit(without(id));
        // Nothing goes out next to the daily reset, unless this one has been on its way before.
        if (round.test || round.result || !Q.nearReset(now(), cfg)) await close(id);
    }

    async function weekly() {
        const at = Q.dueStart(state, now(), cfg);
        if (!at) return;
        const pool = checked(), few = Q.missing(pool, cfg);
        if (few.length) mustCommit({ ...state, skipped: at, owed: { triedAt: null } });
        else await open({ test: false, where: channelId, pool });
    }

    /** The officials have to hear why there was no quiz. An earlier try can have gone through although we heard nothing, so then we look first. */
    async function tellSkipped() {
        if (!state.owed) return;
        const { triedAt } = state.owed, few = Q.missing(checked(), cfg);
        const there = async (id) => Boolean(await findSent(id, triedAt, Q.isSkipNotice).catch((e) => { if (isGone(e) || isClosedOff(e)) return null; throw e; }));
        let told = !few.length;                                                    // checked in the meantime: nothing to ask for any more
        if (triedAt) for (const id of officialIds()) told = told || await there(id);
        if (!told) {
            if (!triedAt) mustCommit({ ...state, owed: { triedAt: now() } });
            if (!await report(Q.text.log.skipped(few), { act: true })) throw new Error('the officials could not be told why there is no quiz');
        }
        mustCommit({ ...state, owed: null });
    }

    /** Call every minute: it costs nothing unless something is due. Never throws. */
    async function tick() {
        if (regained) await tell(Q.text.log.regained(regained));
        regained = 0;
        await inTurn(async () => {
            for (const round of state.open) await attempt(round.id, () => lookAfter(round));
            await attempt('weekly', weekly);
            await attempt('notice', tellSkipped);
        }).catch((e) => console.error(`❌ Quiz: the timer failed: ${e.message}`));
        await announce();
    }

    // ── New badges ──────────────────────────────────────────────────────────

    /** Every member's counts, as lib/achievements.js calls them. */
    const counts = () => Object.fromEntries(Object.entries(state.players).filter(([userId]) => isCounted(userId)).map(([userId, p]) => [userId, { username: p.name, quizRounds: p.rounds, quizPerfect: p.perfect, quizWins: p.wins }]));

    /** The counts there may be older than ours. True at every start, because the bot can have stopped between saving a quiz and saving its badges. */
    let behind = true;
    /** Safe at any time: the counts are set, not added. New badges are noted here before they are saved there: stopped in between, they are found as new again. */
    async function syncBadges() {
        if (!behind) return;
        badges.sync(counts(), (unlocked) => { if (unlocked.length) mustCommit({ ...state, news: [...state.news, ...Q.newsOf(unlocked, state.news, now())] }); });
        behind = false;
    }

    const isSame = (a, b) => a.userId === b.userId && a.at === b.at;
    /** This one of the news as it is now. None when there is nothing to announce any more: `!forget` can run while we wait for Discord. */
    const stillNews = (item) => (isCounted(item.userId) && state.news.find((x) => isSame(x, item))) || null;
    const note = (item, more) => mustCommit({ ...state, news: state.news.map((x) => (isSame(x, item) ? { ...x, ...more } : x)) });
    const others = (item) => state.news.filter((x) => !isSame(x, item));

    /** Send something about one of the news, once. `step`: 'post' or 'letter', and in the news the time of its first try. */
    async function deliver(step, where, first, message) {
        const item = stillNews(first);
        if (!item || (item[step] && await findSent(where.id, item[step], (m) => Q.isNewsOf(m, item, step))) || !stillNews(item)) return;
        if (!item[step]) note(item, { [step]: now() });
        await where.send({ ...message, nonce: nonceOf(item.userId, item.at, step), enforceNonce: true });
    }

    /** The post, the private message, and then it is out of the news. */
    async function tellOne(item) {
        if (stillNews(item) && !item.posted) {
            await deliver('post', await client.channels.fetch(badges.feedId), item, Q.badgePost(item, channelId));
            if (stillNews(item)) note(item, { posted: true });
        }
        try {
            if (stillNews(item)) await deliver('letter', await client.users.createDM(item.userId), item, Q.badgeLetter(item, badges.feedId));
        } catch (e) {
            if (!takesNone(e) && now() - item.at < LETTER_GIVE_UP_MS && stillNews(item)) {
                mustCommit({ ...state, news: [...others(item), stillNews(item)] });              // the others first, next time
                throw e;
            }
        }
        if (others(item).length < state.news.length) mustCommit({ ...state, news: others(item) });
    }

    /** What is being announced right now, for removeMember(). */
    let telling = null;
    async function spreadNews() {
        while (state.news.length) await (telling = tellOne(state.news[0]));
    }

    /**
     * Beside everything else and one member after the other, so no click, command or result waits for it. Nothing is announced before
     * the badges are saved there: a badge that is not would be found as new again, and announced a second time.
     */
    let spreading = null;
    const announce = () => (spreading ??= attempt('badges', syncBadges).then(() => behind || attempt('news', spreadNews)).finally(() => { spreading = null; }));

    // ── Commands ────────────────────────────────────────────────────────────

    /** Whatever is unfinished with this round is found out first, so a command does not answer from an old state. */
    async function settled(round) {
        return round && !round.messageId ? settle(round.id) : round;
    }
    /** The open round, or null when somebody has deleted its post: the timer can take an hour to see that. No answer from Discord: then it is still there for us. */
    async function stillThere(round, every = 0) {
        const { id } = await settled(round) || {};
        if (find(id) && now() < find(id).closesAt) await refresh(find(id), every).catch(() => {});
        return find(id);
    }

    const actions = {
        on() {
            if (!state.enabledAt) mustCommit({ ...state, enabledAt: now() });
            return Q.text.on({ at: Q.nextStart(state, now(), cfg), channelId, days: cfg.openDays, few: Q.missing(checked(), cfg) });
        },
        off() {
            mustCommit({ ...state, enabledAt: null });
            return Q.text.off(Q.realOpen(state));
        },
        async test(message) {
            if (isGeneral(message.channel)) return Q.text.notInGeneral();
            const already = await stillThere(testOpen());
            if (already) return Q.text.already(already, urlOf(already));
            const round = await open({ test: true, where: message.channel.id, pool: questions });
            return Q.text.started(round, urlOf(round));
        },
        async start() {
            if (!state.enabledAt) return Q.text.isOff();
            const already = await stillThere(Q.realOpen(state));
            if (already) return Q.text.already(already, urlOf(already));
            const pool = checked(), few = Q.missing(pool, cfg);
            if (few.length) return Q.text.cannotStart(few);
            const round = await open({ test: false, where: channelId, pool });
            return Q.text.started(round, urlOf(round));
        },
        async close(message, rest) {
            const real = rest.trim().toLowerCase() === 'real';
            const round = await settled(real ? Q.realOpen(state) : testOpen());
            if (!round) return real ? Q.text.noReal() : Q.text.noTest(Boolean(Q.realOpen(state)));
            const closed = await close(round.id);
            announce();
            return closed ? Q.text.closed(closed) : Q.text.gone();
        },
    };

    async function status() {
        // Everybody can type this, so it looks after the post at most once a minute.
        const open = Q.realOpen(state);
        if (open && open.messageId) await inTurn(() => stillThere(Q.realOpen(state), MINUTE_MS));
        const round = Q.realOpen(state);
        if (round && !round.messageId) return Q.text.beingPosted(round);
        if (round) return now() < round.closesAt ? Q.text.open(round, urlOf(round)) : Q.text.closing(round);
        const next = state.enabledAt ? Q.nextStart(state, now(), cfg) : null;
        const last = state.past.findLast((p) => p.players.length);
        return last ? resultOf(last, { note: next ? Q.text.next(next) : '' }) : Q.text.none(next);
    }

    function split(argText) {
        const [, word, rest] = /^(\S*)\s*([^]*)$/.exec(String(argText || '').trim());
        const action = word.toLowerCase();
        return Object.hasOwn(NEEDS, action) ? { action, rest } : { action: null, rest: '' };
    }

    /** The answer to `!quiz <argText>`. Check needs() first. Never throws. */
    async function command(message, argText) {
        const { action, rest } = split(argText);
        try {
            return action ? await inTurn(() => actions[action](message, rest)) : await status();
        } catch (e) {
            console.error(`❌ !quiz ${action || ''} failed: ${e.message}`);
            return Q.text.failed(e);
        }
    }

    // ── Buttons ─────────────────────────────────────────────────────────────

    /** An answer only that person sees. */
    const whisper = (i, answer) => i.reply({ ...(typeof answer === 'string' ? { content: answer } : answer), flags: 64, allowedMentions: Q.NO_PINGS });

    /** What a click on an answer does, and what the member sees then. No `await` in here. A string means that nothing was saved. */
    function take(i, round, n, choice) {
        const userId = i.user.id, before = Q.answersOf(round, userId);
        if (n < before.length) return Q.reveal(round, before, n, now());             // pressed twice, or an old message: the first answer counts
        const next = Q.give(round, { userId, name: i.user.username, n, choice, now: now(), uncounted: !isCounted(userId) });
        if (!next) return Q.view(round, userId, { now: now() });
        return commit(withRound(next)) ? Q.reveal(next, Q.answersOf(next, userId), n, now()) : Q.text.notSaved();
    }

    /** For every `interactionCreate`. Ignores what is not ours. Never throws. */
    async function interaction(i) {
        try {
            if (!i.isButton() || !i.customId.startsWith('qz:')) return;
            const [, id, what, n, choice] = /^qz:([a-z0-9]+):(?:(play|go)|(\d):(\d))$/.exec(i.customId) || [];
            const round = find(id);
            if (what === 'play') return await whisper(i, round ? Q.view(round, i.user.id, { now: now(), fresh: true }) : Q.over());
            const shown = !round ? Q.over() : what === 'go' ? Q.view(round, i.user.id, { now: now() }) : take(i, round, Number(n), Number(choice));
            await (typeof shown === 'string' ? whisper(i, shown) : i.update(shown));
        } catch (e) {
            console.error(`⚠️  Quiz: could not answer a click: ${e.message}`);          // an answer that was saved still counts
        }
    }

    // ── `!forget` ───────────────────────────────────────────────────────────

    /**
     * Takes them out at once, so that nothing new goes out about them, and once more when what was on its way has ended: a badge that is
     * being announced, and a result that is being posted. A save that fails is no error here: who asked looks into the file afterwards.
     */
    async function removeMember(userId) {
        const takeOut = () => { const next = Q.withoutMember(state, userId); if (next !== state) commit(next); };
        takeOut();
        await Promise.resolve(telling).catch(() => {});
        await inTurn(takeOut);
    }

    return {
        tick, command, interaction, removeMember,
        state: () => state,
        /** For `!forget` too: a clean state in the place of this one. False when it could not be saved. */
        replace: commit,
        needs: (argText) => NEEDS[split(argText).action] || null,
        isOn: () => Boolean(state.enabledAt),
        /** Until there is a quiz to play, nobody sees badges for it. */
        isInUse: () => Boolean(state.enabledAt || Q.realOpen(state) || state.past.length || Object.keys(state.players).length),
    };
}

module.exports = { createQuiz };
