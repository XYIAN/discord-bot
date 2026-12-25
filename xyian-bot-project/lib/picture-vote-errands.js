'use strict';

// ── Picture vote: errands ───────────────────────────────────────────────────
// The messages around a vote that are only a comfort: the last call in #general,
// the question to the officials after a tie, and whatever of ours has to say
// something else later on. lib/picture-vote-desk.js runs the votes themselves.
//
// They have a queue of their own, one after the other, which nothing waits for: not
// a click, not a closing, not a result. What there is to do is read from the state
// every time, so a restart loses nothing.
//
// NEVER TWICE, as for a vote: the time of a try is saved before the message goes out,
// and before the next try the bot looks whether it is there already.
//
// WHAT KEEPS FAILING STOPS: each try waits longer than the one before, up to an hour.
// When the time for it is over, it ends with one line in the log.
//
// In the state, and only there once it was needed:
//   vote.call   the last call of an open vote, see lib/picture-vote.js
//   offers      ties the officials can still turn into a run-off
//   fixes       messages that have to change: { id, channelId, messageId, content, at, question, test }, and `since` and `url` to
//               find it when messageId is not known. content null: it has to go. Or { id, result, at, … }: a past result to draw again.
//               Or with `post`, the id of a vote that was cancelled before anybody knew if its post is there: that post has to go

const P = require('./picture-vote');

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {() => object} deps.state          the newest one
 * @param {(state: object) => void} deps.mustCommit   throws when it cannot be saved
 * @param {Function} deps.findSent           (where, since, match): our own message, as Discord's API returns it, or null
 * @param {(vote: object) => string} deps.urlOf
 * @param {(vote: object) => string} deps.nameOf
 * @param {(line: string) => Promise<*>} deps.tell    one line for the log
 * @param {(fn: Function) => Promise<*>} deps.inTurn  after every command and closing that is under way. Nothing slow in there: the next closing waits for it
 * @param {(id: string) => boolean} deps.inUse        a vote with this id is being posted right now
 * @param {(e: Error) => boolean} deps.isGone
 * @param {(e: Error) => boolean} deps.isClosedOff
 * @param {() => string|null} [deps.generalId]        where the last call goes. Without it there is none
 * @param {(e: Error) => boolean} deps.isNo          Discord said no, so nothing was posted
 * @param {() => (string|null)[]} [deps.officialIds]  where the officials are asked: the first channel, or the next one if Discord says no to it.
 *                                                    The order of sendToOfficials(), which cannot be used: it does not tell a no from a lost answer
 * @param {(id: string) => string|undefined} [deps.pageOf]   the link to the web page of a vote, see lib/vote-page-desk.js
 * @param {object} [deps.pings]              who gets a ping with the last call, see lib/ping-roles-desk.js
 * @param {() => number} deps.now
 */
function createErrands({ client, state, mustCommit, findSent, urlOf, nameOf, tell, inTurn, inUse, isGone, isClosedOff, isNo, generalId = () => null, officialIds = () => [], pageOf = () => undefined, pings = null, now }) {
    const list = (key) => (Array.isArray(state()[key]) ? state()[key].filter((x) => x && Number.isFinite(x.at)) : []);
    const offers = () => list('offers');
    const fixes = () => list('fixes');
    /** One whose vote is being posted does not run out. */
    const ranOut = (offer) => P.offerIsOver(offer, now()) && !inUse(offer.id);
    const offerOf = (id) => offers().find((o) => o.id === id && !ranOut(o)) || null;
    const openVote = (id) => state().open.find((v) => v.id === id) || null;

    // ── What goes into the save of a closing, a start or an end ─────────────
    // Never throws: a mistake in here must not cost a result.

    const comfort = (what, make) => {
        try { return make(); }
        catch (e) { console.warn(`⚠️  Picture vote: ${what}: ${e.message}`); return {}; }
    };
    /** With these messages to change. A newer change of the same message takes the place of the older one. */
    const withFixes = (...more) => (more.length ? { fixes: [...fixes().filter((f) => !more.some((x) => x.id === f.id)), ...more.map((x) => ({ ...x, at: now() }))] } : {});
    const about = ({ question, test }) => ({ question, ...(test ? { test: true } : {}) });

    /** The line in #general, once its vote is over. It may be out without the bot knowing it. */
    function callFix(vote, content) {
        const { call } = vote;
        if (!call || !call.triedAt || call.over) return [];
        return [{ id: `call-${vote.id}`, channelId: call.channelId, messageId: call.messageId || null, since: call.triedAt, url: urlOf(vote), content, ...about(vote) }];
    }

    /** `done`: what goes into the past. `newId()`: for the run-off, and only asked if there is one. */
    const atClose = (vote, done, newId) => {
        const url = urlOf({ ...vote, messageId: done.resultId });
        const line = comfort('the last call stays as it is', () => withFixes(...callFix(vote, P.callResult(done, url))));
        const { offer } = comfort('nobody is asked about a run-off', () => {
            const tie = P.createOffer(vote, { id: null, url, now: now() });
            return { offer: tie && { ...tie, id: newId() } };
        });
        return { ...line, ...(offer ? { offers: [...offers(), offer] } : {}) };
    };

    /**
     * The vote ended without a result, so nothing may lead to it. When its post was not found so far, it can still come, and then it is
     * deleted. No other post may ever have the same id, or that one would be deleted: so the offer goes too, and the desk drops the setup.
     */
    const atEnd = (vote) => comfort('what leads to a vote that is gone stays', () => {
        const tied = state().past.find((p) => p.runoff === urlOf(vote));
        const { runoff: _, ...before } = tied || {};
        const all = [...callFix(vote, null), ...(tied ? [resultFix(tied)] : []), ...(vote.tie ? offerFix(vote.tie, P.text.runoff.removed()) : []), ...(vote.messageId ? [] : [latePost(vote)])];
        return {
            ...withFixes(...all), ...(tied ? { past: state().past.map((p) => (p === tied ? before : p)) } : {}),
            ...(offers().some((o) => o.id === vote.id) ? { offers: offers().filter((o) => o.id !== vote.id) } : {}),
        };
    });
    /** The ids of these posts, which nothing else may have. */
    const latePosts = () => fixes().flatMap((f) => (f.post ? [f.post] : []));
    const latePost = (vote) => ({ id: `post-${vote.id}`, post: vote.id, channelId: vote.channelId, messageId: null, since: vote.startedAt, content: null, ...about(vote) });
    const resultFix = (past) => ({ id: `result-${past.id}`, result: past.id, ...about(past) });

    /** The post of a run-off is up: the offer goes in the same save, and whatever is about the tie leads to the run-off. */
    const atStart = (vote) => {
        const offer = vote.runoffOf && offers().find((o) => o.id === vote.id);
        if (!offer) return {};
        return {
            offers: offers().filter((o) => o !== offer),
            ...comfort('nothing leads to the run-off', () => {
                const tied = state().past.find((p) => p.id === vote.runoffOf), url = urlOf(vote);
                return {
                    ...withFixes(...offerFix(offer, P.text.runoff.by(vote.by, url)), ...(tied ? [resultFix(tied)] : [])),
                    ...(tied ? { past: state().past.map((p) => (p === tied ? { ...p, runoff: url } : p)) } : {}),
                };
            }),
        };
    };
    /** The message to the officials without its button. */
    const offerFix = (offer, then) => (offer.asked ? [{ id: `offer-${offer.id}`, ...offer.asked, content: P.offerMessage(offer, then).content, ...about(offer) }] : []);

    /** An offer that is of no use any more. `why`: what its message says from now on. */
    const endOffer = (id, why) => mustCommit({ ...state(), ...withFixes(...offerFix(offers().find((o) => o.id === id), why)), offers: offers().filter((o) => o.id !== id) });
    const dropOffer = (id) => mustCommit({ ...state(), offers: offers().filter((o) => o.id !== id) });
    const setOffer = (id, change) => mustCommit({ ...state(), offers: offers().map((o) => (o.id === id ? { ...o, ...change } : o)) });

    // ── The last call ───────────────────────────────────────────────────────

    const setCall = (id, change) => mustCommit({ ...state(), open: state().open.map((v) => (v.id === id ? { ...v, call: { ...v.call, ...change } } : v)) });

    /** True when an earlier try got through after all. Its answer was lost, or the bot was stopped. */
    async function callIsThere(id) {
        const { call } = openVote(id), url = urlOf(openVote(id));
        const there = call && call.triedAt ? await findSent({ channelId: call.channelId }, call.triedAt, (m) => P.isCallOf(m, url)) : null;
        if (there && openVote(id)) setCall(id, { messageId: there.id, text: there.content });
        return Boolean(there);
    }

    async function sendCall(id) {
        if (await callIsThere(id)) return;
        const bell = pings && await pings.bell('vote');
        const vote = openVote(id), channelId = generalId();                     // only now: it can have ended, or have more days
        if (!vote || !P.callDue(vote, now())) return;
        setCall(id, { for: vote.closesAt, channelId, triedAt: now(), missed: undefined, bell: bell?.line || undefined });   // with more days it can be missed a second time
        const payload = P.callMessage(openVote(id), urlOf(vote), pageOf(id));
        const sent = await (await client.channels.fetch(channelId)).send({ ...payload, ...(bell ? { allowedMentions: bell.allowedMentions } : {}), nonce: `pv-${id}-c`, enforceNonce: true });
        if (openVote(id)) return setCall(id, { messageId: sent.id, text: payload.content });
        // The vote ended while this was on its way, and what the line has to say now is waiting for it.
        mustCommit({ ...state(), fixes: fixes().map((f) => (f.id === `call-${id}` ? { ...f, messageId: sent.id } : f)) });
    }

    /** The vote has more days, and nobody knows whether the line for the old time is there. If it is, it needs the new one. */
    async function lookForCall(id) {
        if (!await callIsThere(id) && openVote(id)) forgetCall(id);
    }
    const forgetCall = (id) => setCall(id, { triedAt: undefined });

    /** Too late for another try. False when there is nothing to report. */
    async function missCall(id) {
        if (await callIsThere(id).catch(() => false) || !openVote(id)) return false;
        setCall(id, { missed: true });
        return true;
    }

    /** What the line has to say now. */
    const callNow = (vote) => P.callText(vote, urlOf(vote), pageOf(vote.id));
    /** After `!picvote edit`: other words or more days. Or the link to the web page is another one. */
    async function changeCall(id) {
        const vote = openVote(id), payload = P.callMessage(vote, urlOf(vote), pageOf(id));
        const over = await editMessage(vote.call, payload).then(() => false, (e) => { if (!isGone(e)) throw e; return true; });
        if (openVote(id)) setCall(id, over ? { over } : { text: payload.content });
    }

    function callJobs(vote) {
        const { id, call } = vote, key = `call-${id}`, line = (what) => `${nameOf(vote)}: the last call in <#${(call && call.channelId) || generalId()}> ${what}`;
        if (!generalId()) return [];
        if (P.callDue(vote, now())) return [{ key, until: vote.closesAt - P.CALL.notAfter + 1, run: () => sendCall(id) }];
        if (P.callMissed(vote, now())) return [{ key, over: true, end: () => missCall(id), line: line('did not get through, so there is none') }];
        if (call && call.triedAt && !P.hasCall(vote) && now() < vote.closesAt - P.CALL.before) {
            return [{ key, until: vote.changedAt + P.ERRANDS.ms, run: () => lookForCall(id), end: () => forgetCall(id), line: line('may still have the old closing time') }];
        }
        if (!P.hasCall(vote) || call.over || now() >= vote.closesAt || callNow(vote) === call.text) return [];
        return [{ key, until: Math.max(vote.changedAt || 0, call.triedAt) + P.ERRANDS.ms, run: () => changeCall(id), end: () => setCall(id, { text: callNow(openVote(id)) }), line: line('could not be changed and stays as it is') }];
    }

    // ── Messages that have to change ────────────────────────────────────────

    const editMessage = async ({ channelId, messageId }, payload) => (await client.channels.fetch(channelId)).messages.edit(messageId, payload);
    const drop = (fix) => mustCommit({ ...state(), fixes: fixes().filter((f) => f !== fix) });

    async function mend(fix) {
        const { channelId, since, url, content, post } = fix, over = now() - fix.at >= P.LATE.ms;
        const messageId = fix.messageId || (await findSent({ channelId }, since, (m) => (post ? P.isPostOf(m, post) : P.isCallOf(m, url))) || {}).id;
        if (!messageId && post && !over) throw new Error('its post is not there yet');       // so one() looks again, each time a bit later
        if (!messageId) return;
        if (content === null) await (await client.channels.fetch(channelId)).messages.delete(messageId);
        else await editMessage({ channelId, messageId }, { content, components: [], allowedMentions: P.NO_PINGS });
    }
    const pastOf = (id) => state().past.find((p) => p.id === id);
    /** Not in turn, because a closing would have to wait for it. So `hide` can have taken an idea off while this was on its way, and this brought it back. */
    async function redrawResult(id) {
        const past = pastOf(id);
        if (!past) return;
        await editMessage({ channelId: past.channelId, messageId: past.resultId }, P.result({ ...past, page: pageOf(id) }));
        if (await inTurn(() => pastOf(id) !== past)) await redrawResult(id);    // once every command before this one is through
    }

    /** What goes into the save that changes the link to the web page of a vote: its result is drawn again. Nothing while it has none. */
    const redrawing = (id) => comfort('a result keeps the old link to its web page', () => (pastOf(id) ? withFixes(resultFix(pastOf(id))) : {}));

    const fixJob = (fix) => ({
        key: `fix-${fix.id}-${fix.at}`, until: fix.at + P.ERRANDS.ms,
        run: async () => {
            await (fix.result ? redrawResult(fix.result) : mend(fix)).catch((e) => { if (!isGone(e)) throw e; });
            drop(fix);
        },
        end: () => drop(fix), line: `${nameOf(fix)}: ${fix.result ? 'its result' : `a message in <#${fix.channelId}>`} could not be changed and stays as it is`,
    });

    // ── The question to the officials ───────────────────────────────────────

    const placesFor = (offer) => (offer.test ? [offer.channelId] : officialIds()).filter(Boolean);

    async function findAsked(offer) {
        for (const channelId of placesFor(offer)) {
            const there = await findSent({ channelId }, offer.triedAt, (m) => P.isOfferOf(m, offer)).catch((e) => { if (isGone(e) || isClosedOff(e)) return null; throw e; });
            if (there) return { channelId, messageId: there.id };
        }
        return null;
    }

    /** To the first channel that takes it. */
    async function sendTo([channelId, ...others], message) {
        try { return await (await client.channels.fetch(channelId)).send(message); }
        catch (e) {
            if (!isNo(e) || !others.length) throw e;
            return sendTo(others, message);
        }
    }

    async function ask({ id }) {
        const offer = () => offers().find((o) => o.id === id);
        let asked = offer().triedAt ? await findAsked(offer()) : null;
        if (!asked) {
            if (!offer()) return;
            setOffer(id, { triedAt: now() });
            const sent = await sendTo(placesFor(offer()), { ...P.offerMessage(offer()), nonce: `pv-${id}-o`, enforceNonce: true });
            asked = { channelId: sent.channelId, messageId: sent.id };
        }
        if (!offer()) return;                                                   // the button was faster than Discord's answer
        if (offer().last) dropOffer(id);
        else setOffer(id, { asked });
    }

    const offerJob = (offer) => ({
        key: `offer-${offer.id}`, until: offer.at + P.ERRANDS.ms, run: () => ask(offer),
        end: () => dropOffer(offer.id), line: `${nameOf(offer)}: it is a tie, and the question about a run-off did not get through to the officials`,
    });
    const ranOutJob = (offer) => ({
        key: `over-${offer.id}`, until: offer.at + P.RUNOFF.ms + P.ERRANDS.ms, run: () => endOffer(offer.id, P.text.runoff.ranOut()),
        end: () => dropOffer(offer.id), line: `${nameOf(offer)}: the button for a run-off has run out, and its message could not be changed`,
    });

    // ── The queue ───────────────────────────────────────────────────────────

    const jobs = () => [
        ...state().open.flatMap((vote) => (vote.test ? [] : callJobs(vote))),
        ...fixes().map(fixJob),
        ...offers().filter(ranOut).map(ranOutJob),
        ...offers().filter((o) => !o.asked && !ranOut(o) && placesFor(o).length).map(offerJob),
    ];

    /** Per job: { tries, retryAt, reason }. Only in memory: after a restart everything gets one more try, however late it is. */
    const pauses = new Map();
    const isLate = ({ key, over, until }) => over || (now() >= until && pauses.has(key));

    async function one(job) {
        const pause = pauses.get(job.key) || { tries: 0, retryAt: 0, reason: 'the bot was stopped meanwhile' };
        try {
            if (!isLate(job)) await job.run();
            else if (await job.end() !== false) {
                const line = `⚠️ ${job.line}. ${pause.reason}`;
                console.log(line);                                              // #debug-logs may be what does not work
                await tell(line);
            }
            pauses.delete(job.key);
        } catch (e) {
            const retryAt = now() + Math.min(60, 2 ** pause.tries) * 60000;
            pauses.set(job.key, { tries: pause.tries + 1, retryAt: now() < job.until ? Math.min(retryAt, job.until) : retryAt, reason: String((e && e.message) || e) });
        }
    }

    let busy = false, broken = null;
    /** Everything that is due, one after the other. Never throws, and nobody waits for it. */
    async function run() {
        if (busy) return;
        busy = true;
        const done = new Set();
        try {
            for (;;) {
                const all = jobs();
                for (const key of pauses.keys()) if (!all.some((job) => job.key === key)) pauses.delete(key);
                const job = all.find(({ key }) => !done.has(key) && now() >= (pauses.get(key) || { retryAt: 0 }).retryAt);
                if (!job) break;
                done.add(job.key);
                await one(job);
            }
            broken = null;
        } catch (e) {
            if (broken !== e.message) console.warn(`⚠️  Picture vote: the last call and the like do not work: ${e.message}`);
            broken = e.message;                                                 // once, not every minute
        } finally {
            busy = false;
        }
    }

    return { run, atClose, atEnd, atStart, latePosts, redrawing, offers, offerOf, setOffer, endOffer };
}

module.exports = { createErrands };
