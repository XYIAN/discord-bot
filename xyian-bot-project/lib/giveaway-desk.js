'use strict';

// ── Giveaways: the Discord half ─────────────────────────────────────────────
// `!giveaway`, its preview, the button "Enter" and the draw when the time is up. The
// rules and every text are in lib/giveaway.js; bot.js routes commands and clicks here.
//
// A press on Enter is checked and saved before the first `await`, so nobody gets in after
// the time is up, and two people pressing at once are handled one after the other.
//
// NEVER TWICE. Railway can stop the bot between any two steps, so each one is saved before
// the next begins, and step() goes on where the last one ended:
//   1. saved: the time is up, and the shuffled order. That is the draw, and there is only one
//   2. saved: the winners, the first ones in that order who are still here and have the role
//   3. saved: "about to send the result", then the message, then its id. After a restart
//      the bot looks for that message in the channel before it sends one
//   4. the post says that it is over
// `!forget` (lib/forget-member-desk.js) goes through removeMember(), because this memory is what gets saved the next time.
//
// A giveaway has the id of its preview, and the preview goes in the same save that records
// the post. So a second press on Start finds the giveaway instead of posting another one.

const G = require('./giveaway');
const home = require('./home-server');
const { idAt } = require('./hero-vote');
const { NO_PINGS } = require('./picture-vote');
const { namesOf } = require('./open-requests-desk');

/** The number of entries on the post: soon after the first press, then at most one edit every 5 seconds. */
const FIRST_EDIT_MS = 1500;
const EDIT_EVERY_MS = 5000;
/** tick() comes once a minute. What ends before the next one gets a timer, so that nobody waits at the clock. */
const TICK_MS = 60 * 1000;
/** After this many errors in a row, about a quarter of an hour, an official is asked to look. Only when a result is due: a number or a line that is missing on the post is no reason. */
const ASK_AFTER = 5;
/** After an error a post can still appear, some seconds later. Only this long after it does "not there" mean that it never comes. */
const ARRIVES_MS = 60 * 1000;
const ONLY_YOU = 64;

/** Discord's "Unknown Channel" and "Unknown Message": deleted. */
const isGone = (e) => e.code === 10003 || e.code === 10008;
/** Discord's "Missing Access": the channel is there, but the bot may no longer look into it. */
const isClosedOff = (e) => e.code === 50001;
/** Discord's "Unknown Member" and "Unknown User": left the server, or the account is gone. */
const hasLeft = (e) => e.code === 10007 || e.code === 10013;
/** Discord understood and refused, so nothing was posted. After any other error that is not known. */
const isNo = (e) => e.status >= 400 && e.status < 500;

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {object} deps.state                          as loaded: { last, drafts, all }
 * @param {(state: object) => boolean} deps.save       false when the write failed
 * @param {(text: string, options?: { act?: boolean }) => Promise<*>} deps.report   one line for the log; `act`: an official has to do something
 * @param {(who: { user: object, member: object }) => boolean} deps.mayRun   the same people who may type `!giveaway`. Asked again at every press on a preview
 * @param {(channel: object) => boolean} deps.isGeneral
 * @param {object} [deps.pings]                        who gets a ping, see lib/ping-roles-desk.js
 * @param {() => number} [deps.now]
 * @param {(fn: Function, ms: number) => *} [deps.later]
 */
function createGiveaways({ client, state, save, report, mayRun, isGeneral, pings = null, now = Date.now, later = (fn, ms) => setTimeout(fn, ms) }) {
    if (!state || !Array.isArray(state.all) || !Array.isArray(state.drafts)) state = G.emptyState();

    /** Memory follows the disk: when the write fails, nothing has happened. */
    function commit(next) {
        if (!save(next)) return false;
        state = next;
        return true;
    }
    const mustCommit = (next) => { if (!commit(next)) throw new Error('could not save data/giveaway.json'); };

    const find = (id) => state.all.find((g) => g.id === id) || null;
    const having = (g) => ({ ...state, all: state.all.map((x) => (x.id === g.id ? g : x)) });
    const without = (id) => ({ ...state, all: state.all.filter((g) => g.id !== id) });
    /** Always from the newest state: somebody may have pressed Enter while we were waiting for Discord. */
    const patch = (id, change) => { mustCommit(having({ ...find(id), ...change })); return find(id); };
    const patchRound = (id, change) => { mustCommit(having(G.withLast(find(id), change))); return find(id); };

    const isOver = (draft) => G.draftIsOver(draft, now()) && !find(draft.id);  // one whose post may be up already stays
    const draftOf = (id) => state.drafts.find((d) => d.id === id && !isOver(d)) || null;
    const withoutDraft = (id, from = state) => ({ ...from, drafts: from.drafts.filter((d) => d.id !== id) });
    const running = () => state.all.filter((g) => !G.isOver(g));

    const linkTo = (g, messageId) => `https://discord.com/channels/${g.guildId}/${g.channelId}${messageId ? `/${messageId}` : ''}`;
    const urlOf = (g) => linkTo(g, g.messageId);
    const resultUrl = (g, k = 0) => (g.rounds[k] && g.rounds[k].messageId ? linkTo(g, g.rounds[k].messageId) : null);
    const tell = (line, options) => Promise.resolve(report(line, options)).catch((e) => console.error(`⚠️  Giveaway: could not report: ${e.message}`));
    /** The names of the winners, for officials who have to tell them: the app shows "@unknown-user" for a tag of somebody it has not loaded. */
    const nameOf = (userId) => namesOf(client, home.of(client), userId);
    /** After a restart discord.js does not know them. Then Discord is asked, and if it does not say, there is only the tag. */
    async function learnNames({ winners = [] }) { for (const id of winners) if (!nameOf(id)) await client.users.fetch(id).catch(() => null); }
    /** A test is nobody's business. */
    const tellOf = (g, line, options) => (g.test ? undefined : tell(line, options));

    function newId() {
        const taken = new Set([...state.drafts, ...state.all].map((x) => x.id));
        let t = now();
        while (taken.has(t.toString(36))) t++;
        return t.toString(36);
    }

    // Commands, previews and the timer must not post at the same moment, so they take turns. A press on Enter does not wait.
    let turn = Promise.resolve();
    const inTurn = (fn) => { const run = turn.then(fn); turn = run.catch(() => {}); return run; };

    /** Our own message matching `match`, sent since `since`. */
    async function findSent(g, since, match) {
        const query = new URLSearchParams({ after: idAt(since - 60000), limit: '100' });
        const messages = await client.rest.get(`/channels/${g.channelId}/messages`, { query });
        return messages.find((m) => m.author.id === client.user.id && match(m)) || null;
    }
    const send = async (g, payload, nonce) => (await client.channels.fetch(g.channelId)).send({ ...payload, nonce, enforceNonce: true });
    async function editPost(id) {
        const { messages } = await client.channels.fetch(find(id).channelId);
        const g = find(id);                                                    // again: the newest entries
        await messages.edit(g.messageId, G.post(g, now(), resultUrl(g)));
    }

    // ── The number on the post ──────────────────────────────────────────────

    /** Per giveaway: { dirty, waiting, last }. After a restart every open post gets one edit, because the last entries may not be on it. */
    const numbers = new Map(state.all.map((g) => [g.id, { dirty: true }]));
    const numbersOf = (id) => { if (!numbers.has(id)) numbers.set(id, {}); return numbers.get(id); };

    function touch(id) {
        const e = numbersOf(id);
        e.dirty = true;
        if (e.waiting) return;
        e.waiting = true;
        later(async () => {
            e.waiting = false;
            await refresh(id).catch((err) => { if (!isGone(err)) console.warn(`⚠️  Giveaway ${id}: could not update the number: ${err.message}`); });
        }, Math.max(FIRST_EDIT_MS, (e.last ?? -Infinity) + EDIT_EVERY_MS - now()));
    }
    async function refresh(id) {
        const g = find(id), e = numbersOf(id);
        if (!g || !g.messageId || !e.dirty || !G.isOpen(g, now())) return;
        e.dirty = false;
        e.last = now();
        // After a plain no, for example in a thread that has gone to sleep, only the next entry or the draw tries again. A deleted post is for step().
        await editPost(id).catch((err) => { e.dirty = isGone(err) || !isNo(err); throw err; });
    }

    // ── Posting one ─────────────────────────────────────────────────────────

    /** The post is up. One save for both: from now on the preview leads to this giveaway. */
    const posted = (id, messageId) => { const { triedAt: _, ...g } = find(id); mustCommit(withoutDraft(id, having({ ...g, messageId }))); return find(id); };
    const remove = (id) => { mustCommit(without(id)); numbers.delete(id); };

    /**
     * Saved without a message id: the bot stopped while posting, or Discord answered with an error. Returns the giveaway if its post is there.
     * If not, it never began, and it goes. But not before ARRIVES_MS: until then find() still has it, entries count, and nobody may post it again.
     */
    async function settle(id) {
        const g = find(id);
        const sent = await findSent(g, g.startedAt, (m) => G.isPostOf(m, id)).catch((e) => { if (isGone(e) || isClosedOff(e)) return null; throw e; });
        if (sent) return posted(id, sent.id);
        if (now() - (g.triedAt || g.startedAt) >= ARRIVES_MS) remove(id);
        return null;
    }

    /** `allowedMentions`: whom the post pings. An edit of it never pings anybody. */
    async function put(g, { allowedMentions = NO_PINGS } = {}) {
        mustCommit({ ...state, last: g.n, all: [...state.all, g] });
        try {
            return posted(g.id, (await send(g, { ...G.post(g, now()), allowedMentions }, `gw-${g.id}`)).id);
        } catch (e) {
            // Discord said no, so it is not there. After any other error we look, and when it is not there yet or that fails too, tick() looks again.
            if (isNo(e)) commit(without(g.id));
            else commit(having({ ...find(g.id), triedAt: now() }));
            const there = find(g.id) && await settle(g.id).catch(() => null);
            if (there) return there;
            throw e;
        }
    }

    // ── From the end of the time to the result ──────────────────────────────

    /**
     * The first `count` of the saved order who may still win. Each one is asked for at Discord, because what the bot remembers about a member
     * can be old. An error here stops the round, and the next try goes on with the same order: whoever is skipped has really lost their place.
     */
    async function stillIn(g, { order, count }) {
        const guild = home.of(client);
        if (!guild) throw new Error('the server is not there right now');
        const missing = missingRoles(g.who, guild);
        if (missing.length) throw new Error(`the role ${missing.join(' and ')} is not there any more`);
        const winners = [];
        for (const userId of order) {
            if (winners.length === count) break;
            const member = await guild.members.fetch({ user: userId, force: true }).catch((e) => { if (hasLeft(e)) return null; throw e; });
            if (member && !G.refusal(g, { userId, roles: rolesOf(member) })) winners.push(userId);
        }
        // Somebody in it was forgotten while we asked Discord, and that must not come back with what is saved now.
        const latest = lastOf(g.id);
        return latest.order === order ? winners : stillIn(g, latest);
    }
    const rolesOf = (member) => (member && member.roles && member.roles.cache ? [...member.roles.cache.values()].map((r) => r.name) : []);
    /** Without its role nobody could enter or win, and the bot would say that nobody was left. */
    const missingRoles = (who, guild) => G.guildsOf(who).map((x) => x.roleName).filter((name) => !guild.roles.cache.some((r) => r.name === name));

    /** The result of the last round, if a try to send it got through and only the answer was lost. */
    async function findResult(g) {
        const { triedAt } = g.rounds.at(-1), known = new Set(g.rounds.map((r) => r.messageId));                        // an earlier round has the same link
        return triedAt ? findSent(g, triedAt, (m) => G.isResultOf(m, urlOf(g)) && !known.has(m.id)) : null;
    }
    async function tellLost(g, round, why) {
        await learnNames(round);
        await tellOf(g, G.text.log.lost(g, round, why, nameOf), { act: true });
    }
    /** The result of the last round will never be posted. The draw counts, so the officials hear who won. */
    async function loseResult(id, why) {
        const g = patchRound(id, { lost: true });
        await tellLost(g, g.rounds.at(-1), why);
    }
    /** Send the result of the last round, once. */
    async function announce(id) {
        const g = find(id), k = g.rounds.length - 1, url = urlOf(g);
        try {
            const found = await findResult(g);
            if (!found) patchRound(id, { triedAt: now() });
            patchRound(id, { messageId: (found || await send(g, G.result(find(id), k, url), `gw-${id}-${k}`)).id });
        } catch (e) {
            if (!isGone(e)) throw e;
            return loseResult(id, 'the channel is gone');                      // so asking again will not help
        }
        const done = find(id);
        await tellOf(g, k ? G.text.log.rerolled(done, resultUrl(done, k)) : G.text.log.drawn(done, resultUrl(done)));
    }

    /** Everything that is due for one giveaway, from where the last try ended. Runs in turn. Returns 'no post' when it was to change the post of a cancelled one, and that was deleted. */
    async function step(id) {
        let g = find(id);
        if (g && !g.messageId) {
            const lost = g;
            g = await settle(id);
            if (!g && !find(id)) await tellOf(lost, G.text.log.dropped(lost));
        }
        if (!g) return;
        if (G.isOpen(g, now())) return refresh(id).catch((e) => { if (isGone(e)) return endGone(id); if (!isNo(e)) throw e; });
        if (g.cancelledAt) {
            let how;
            if (!G.isOld(g, now())) await editPost(id).catch((e) => { if (!isGone(e)) throw e; how = 'no post'; });
            remove(id);
            return how;
        }
        // 7 days after the draw all of it goes. What is not done by then gets one last try, for example because the bot was off.
        const old = G.isOld(g, now());
        try { await finish(id); } catch (e) { if (!old) throw e; return stopTrying(id, e); }
        if (old) remove(id);
    }
    /** The draw, the result and the last change of the post, as far as they are not done yet. */
    async function finish(id) {
        let g = find(id);
        if (!g.rounds.length) {
            // Nobody can enter any more. If the post was deleted by hand, somebody wanted to stop it. If Discord does not let us change it,
            // for example in a thread that has gone to sleep, the draw goes on: the result wakes the thread up.
            try { await editPost(id); }
            catch (e) { if (isGone(e)) return endGone(id); if (!isNo(e)) throw e; }
            g = find(id);
            mustCommit(having(G.withRound(g, g.winners, now())));
        }
        if (!lastOf(id).winners) {
            const winners = await stillIn(find(id), lastOf(id));
            if (!winners.length && find(id).rounds.length > 1) {                // nobody left for a `reroll`, so there is nothing to post
                g = patch(id, { rounds: find(id).rounds.slice(0, -1) });
                return void await tellOf(g, G.text.log.nobodyLeft(g));
            }
            mustCommit(having(G.withWinners(find(id), winners)));
        }
        if (!G.isDone(lastOf(id))) await announce(id);
        if (!find(id).shown) {
            await editPost(id).catch((e) => { if (!isGone(e)) throw e; });
            patch(id, { shown: true });
        }
    }
    const lastOf = (id) => find(id).rounds.at(-1);

    /** The post was deleted by hand while it was running. */
    async function endGone(id) {
        const g = find(id);
        remove(id);
        await tellOf(g, G.text.log.gone(g));
    }
    /** 7 days after the draw, and the last try did not work either. Who entered is forgotten on time, but the post must not go on promising a result. */
    async function stopTrying(id, e) {
        const g = find(id), round = g.rounds.at(-1);
        const sent = G.isDone(round) ? null : await findResult(g).catch(() => null);                                  // maybe only the answer to the last try got lost
        if (sent) { patchRound(id, { messageId: sent.id }); return step(id); }
        if (G.isOver(g)) remove(id); else mustCommit(having(G.asUnposted(g, now())));
        if (!G.isDone(round)) await tellLost(g, round, e.message);
        if (find(id)) await step(id);
    }

    /** Per giveaway: { failures, open, retryAt }. `open`: people could still enter at the last failure. Only in memory: after a restart each one gets a try at once. */
    const pauses = new Map();
    const soon = new Set();
    let cleanUpAt = 0;

    /** Call every minute: it costs nothing unless something is due. Never throws. After an error a giveaway waits 1 minute, then longer, up to an hour. */
    const tick = () => inTurn(lookAfter).catch((e) => console.error(`❌ Giveaways: ${e.message}`));

    async function lookAfter() {
        // Every failed save is a line in #debug-logs, so this one does not try again every minute.
        if (now() >= cleanUpAt && state.drafts.some(isOver) && !commit({ ...state, drafts: state.drafts.filter((d) => !isOver(d)) })) cleanUpAt = now() + 60 * TICK_MS;
        for (const { id } of [...state.all]) {
            let pause = pauses.get(id);
            // What failed while it was open was only the number on the post. The draw starts to count anew, and does not wait.
            if (!pause || (pause.open && !G.isOpen(find(id), now()))) pause = { failures: 0, retryAt: 0 };
            if (now() < pause.retryAt) continue;
            try {
                await step(id);
                pauses.delete(id);
            } catch (e) {
                const g = find(id), open = G.isOpen(g, now()), failures = pause.failures + 1;
                pauses.set(id, { failures, open, retryAt: now() + Math.min(60, 2 ** (failures - 1)) * TICK_MS });
                // Errors are copied to #debug-logs, so only the first one is one. The repeats stay in Railway's log.
                console[failures === 1 ? 'error' : 'warn'](`❌ Giveaway #${g.n} did not go through (will retry): ${e.message}`);
                if (failures === ASK_AFTER && G.isDue(g, now())) await tellOf(g, G.text.log.stuck(g, e), { act: true });
            }
        }
        for (const { id, closesAt, messageId } of state.all) {
            const left = closesAt - now();
            if (!messageId || !G.isOpen(find(id), now()) || left > TICK_MS || soon.has(id)) continue;
            soon.add(id);
            later(() => { soon.delete(id); return tick(); }, left + 50);
        }
    }

    // ── Commands ────────────────────────────────────────────────────────────

    const reply = (message, payload) => message.reply({ ...(typeof payload === 'string' ? { content: payload } : payload), allowedMentions: { ...NO_PINGS, repliedUser: true } });

    /** Shows it, and posts nothing. */
    async function propose(message, rest, test) {
        if (test && isGeneral(message.channel)) return G.text.notInGeneral();
        const asked = G.parse(rest, { test });
        if (!asked.ok) return G.text.parse[asked.reason]();
        const guild = home.of(client), missing = guild ? missingRoles(asked.who, guild) : [];
        if (missing.length) return G.text.noRole(missing);
        if (running().length >= G.LIMITS.running) return G.text.tooMany();
        const { ok: _, ...words } = asked;
        const draft = { ...words, id: newId(), test, by: message.author.id, guildId: message.guildId, channelId: message.channel.id, at: now() };
        // The oldest ones go, but none whose post is on its way.
        const others = state.drafts.filter((d) => !isOver(d)), spare = others.filter((d) => !find(d.id)).slice(0, Math.max(0, others.length + 1 - G.LIMITS.drafts));
        mustCommit({ ...state, drafts: [...others.filter((d) => !spare.includes(d)), draft] });
        try {
            await reply(message, G.preview(draft, now()));
        } catch (e) {
            if (isNo(e)) commit(withoutDraft(draft.id));                       // after any other error the preview may be there
            throw e;
        }
        return null;
    }

    /** What is due after a command, at once. The answer, or what to say when Discord does not play along: it is saved, so tick() goes on with it. */
    async function carryOut(id, answer) {
        let how;
        try { how = await step(id); }
        catch (e) {
            const g = find(id);
            console.error(`❌ Giveaway #${g.n} did not go through (will retry): ${e.message}`);
            return G.text.later(g, e);
        }
        return answer(how);
    }
    /** Go on until the first result is out, and say what came of it. */
    const finishNow = (g) => carryOut(g.id, () => {
        const done = find(g.id);
        return !done ? G.text.postGone(g) : resultUrl(done) ? G.text.ended(done, resultUrl(done)) : G.text.unposted(done, done.rounds[0], nameOf);
    });

    /** Each one runs in turn. `g`: the giveaway with the number they typed. */
    const actions = {
        async end(g, real) {
            if (G.isOver(g)) return G.text.endedAlready(g);
            if (G.isOpen(g, now()) && !g.test && !real) return G.text.sureEnd(g);
            if (G.isOpen(g, now())) patch(g.id, { closesAt: now() });           // from here on nobody can enter
            return finishNow(g);
        },
        async cancel(g, real, by) {
            if (G.isOver(g)) return G.text.endedAlready(g);
            const drawn = Boolean(g.rounds.length && g.rounds[0].winners);      // then there are winners, and they must not just vanish
            if (!g.test && !real) return drawn ? G.text.sureGiveUp(g) : G.text.sureCancel(g);
            if (drawn) {
                if (await findResult(g).catch(() => null)) return finishNow(g);  // it is out after all, only the answer got lost
                await loseResult(g.id, 'an official told the bot to stop trying');
                await step(g.id).catch((e) => console.warn(`⚠️  Giveaway #${g.n}: could not change the post (tick() will retry): ${e.message}`));
                return G.text.gaveUp(g, g.rounds[0], nameOf);
            }
            const line = G.text.log.cancelled(g, by);
            patch(g.id, { cancelledAt: now(), by: null, starter: undefined, entries: [], rounds: [] });     // nobody's id stays: the order in `rounds` has them too
            await tellOf(g, line);
            return carryOut(g.id, (how) => G.text.cancelled(g, how === 'no post'));
        },
        async reroll(g) {
            if (G.isOpen(g, now())) return G.text.stillRunning(g);
            if (!G.isOver(g)) return finishNow(g);                              // nobody has seen a winner yet, so there is none to replace
            const waiting = !G.isDone(g.rounds.at(-1)), k = g.rounds.length - (waiting ? 1 : 0);
            if (!waiting) {                                                     // otherwise an earlier one is still on its way out, and there is no second one on top
                const next = G.withRound(g, 1, now());
                if (!next.rounds[k].order.length) return G.text.nobodyLeft(g);
                mustCommit(having(next));
            }
            return carryOut(g.id, () => {
                const done = find(g.id), round = done.rounds[k];
                return !round ? G.text.nobodyLeft(g) : round.lost ? G.text.unposted(done, round, nameOf) : G.text.rerolled(g, resultUrl(done, k));
            });
        },
    };

    /** In turn: the one with that number, or the answer that there is none. */
    async function change(message, action, { n, real }) {
        const known = state.all.find((g) => g.n === n);
        const g = known && !known.messageId ? await settle(known.id) : known;
        if (known && !g && find(known.id)) return G.text.notSure();
        if (!g || g.cancelledAt || G.isOld(g, now())) return G.text.unknown(n);
        return actions[action](g, real, message.author.id);
    }

    /** The answer to `!giveaway <argText>`. Check who may run it first. Never throws. */
    async function command(message, argText) {
        const { action, rest } = G.split(argText);
        try {
            const answer = !message.guildId ? G.text.onlyInServer()
                : action === 'new' || action === 'test' ? await propose(message, rest, action === 'test')
                    : action === 'list' ? G.list(state.all, now(), urlOf)
                        : Object.hasOwn(actions, action || '') ? (G.parseNumber(rest) ? await inTurn(() => change(message, action, G.parseNumber(rest))) : G.text.which(action))
                            : G.text.usage();
            return answer && await reply(message, answer);
        } catch (e) {
            console.error(`❌ !giveaway ${action || ''} failed: ${e.message}`);
            return reply(message, G.text.failed(e)).catch((x) => console.error(`⚠️  !giveaway: could not reply: ${x.message}`));
        }
    }

    // ── Start and Cancel under a preview ────────────────────────────────────

    /** An answer only that person sees. */
    const whisper = (i, answer) => i[i.deferred || i.replied ? 'followUp' : 'reply']({ ...(typeof answer === 'string' ? { content: answer } : answer), flags: ONLY_YOU, allowedMentions: NO_PINGS });

    /** Runs in turn. Returns { answer, done }; `done`: the preview can go. */
    const decide = {
        async start(id) {
            const before = find(id), mine = before && !before.messageId ? await settle(id) : before;
            if (mine) return { answer: G.text.alreadyStarted(mine, urlOf(mine)), done: true };
            if (find(id)) return { answer: G.text.notSure() };
            const draft = draftOf(id);
            if (!draft) return { answer: G.text.previewOver(), done: true };
            if (running().length >= G.LIMITS.running) return { answer: G.text.tooMany() };
            const bell = pings && G.mayPing(draft) ? await pings.bell('giveaway') : null;
            const g = await put(G.create(draft, { n: state.last + 1, now: now(), bell: bell?.saved }), bell || {});
            await tellOf(g, G.text.log.started(g, urlOf(g)));
            return { answer: G.text.started(g, urlOf(g)), done: true };
        },
        async drop(id) {
            const before = find(id), mine = before && !before.messageId ? await settle(id) : before;
            if (mine) return { answer: G.text.alreadyStarted(mine, urlOf(mine)), done: true };
            if (find(id)) return { answer: G.text.notSure() };
            if (draftOf(id)) mustCommit(withoutDraft(id));
            return { answer: G.text.dropped(), done: true };
        },
    };

    async function usePreview(i, id, what) {
        const { by } = draftOf(id) || find(id) || {};
        if (!mayRun(i)) return whisper(i, by && by !== i.user.id ? G.text.notYours(by) : G.text.onlyOfficials());
        if (by && by !== i.user.id) return whisper(i, G.text.notYours(by));
        // Discord wants an answer within 3 seconds. What was pressed counts without it too.
        await i.deferUpdate().catch((e) => console.warn(`⚠️  Giveaway: could not answer a preview: ${e.message}`));
        const { answer, done } = await inTurn(() => decide[what](id)).catch((e) => {
            console.error(`❌ Giveaway: a preview could not be used: ${e.message}`);
            return { answer: G.text.notStarted(e) };
        });
        await whisper(i, answer).catch((e) => console.warn(`⚠️  Giveaway: could not answer a preview: ${e.message}`));
        // The channel is for the giveaway. If this fails, the next press on the old preview tries again.
        if (done) await client.channels.fetch(i.channelId).then((c) => c.messages.delete(i.message.id)).catch((e) => { if (!isGone(e)) console.warn(`⚠️  Giveaway: an old preview stays: ${e.message}`); });
    }

    // ── The button "Enter" ──────────────────────────────────────────────────

    /** Returns the answer. No `await` in here. */
    function enter({ user, member }, id) {
        const g = find(id);
        if (!g || !G.isOpen(g, now())) return G.text.over();
        const no = G.refusal(g, { userId: user.id, roles: rolesOf(member) });
        if (g.entries.includes(user.id)) return G.askOut(g, no === 'role');
        if (no) return G.text.refused[no](g);
        if (!commit(having({ ...g, entries: [...g.entries, user.id] }))) return G.text.notSaved();
        touch(id);
        return G.text.entered(g);
    }
    /** "Take my entry back". No `await` in here either. */
    function leave({ user }, id) {
        const g = find(id);
        if (!g || !G.isOpen(g, now())) return G.text.over();
        if (!g.entries.includes(user.id)) return G.text.notIn();
        if (!commit(having({ ...g, entries: g.entries.filter((x) => x !== user.id) }))) return G.text.notSaved();
        touch(id);
        return G.text.out(g);
    }

    /** For every `interactionCreate`. Ignores what is not ours. Never throws. */
    async function interaction(i) {
        try {
            const [, id, what] = (i.isButton() && /^gw:([a-z0-9]+):(enter|out|start|drop)$/.exec(i.customId)) || [];
            if (what === 'enter') await whisper(i, enter(i, id));
            else if (what === 'out') await i.update({ content: leave(i, id), components: [], allowedMentions: NO_PINGS });
            else if (what) await usePreview(i, id, what);
        } catch (e) {
            console.error(`⚠️  Giveaway: could not answer a click: ${e.message}`);   // an entry that was saved still counts
        }
    }

    // ── `!forget` ───────────────────────────────────────────────────────────

    /** Puts a clean state in the place of this one. Always saved: the file can have something in it that the memory does not. False when that failed, and then nothing has changed. */
    function replace(next) {
        const before = new Map(state.all.map((g) => [g.id, g]));
        if (!commit(next)) return false;
        for (const g of state.all) if (g !== before.get(g.id) && G.isOpen(g, now())) touch(g.id);
        return true;
    }
    /**
     * Their entries, their wins, and who it was that started one. In turn, so what is being posted or drawn right now ends first. What cannot be saved
     * is still there, and the command says so.
     */
    const removeMember = (userId) => inTurn(async () => {
        // The answer to a result can have got lost. If it is in the channel, it is out, and nobody has to post it any more.
        for (const { id, messageId, rounds } of state.all) {
            const last = rounds.at(-1);
            if (!messageId || !last || G.isDone(last) || !(last.winners || []).includes(userId)) continue;
            await findResult(find(id)).then((sent) => sent && patchRound(id, { messageId: sent.id })).catch((e) => console.warn(`⚠️  Giveaway ${id}: could not look for its result: ${e.message}`));
        }
        const next = G.withoutMember(state, userId);
        if (next !== state) replace(next);
    });

    return { tick, command, interaction, state: () => state, replace, removeMember };
}

module.exports = { createGiveaways };
