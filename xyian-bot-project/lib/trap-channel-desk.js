'use strict';

// ── Trap channel: the Discord half ──────────────────────────────────────────
// Hears every message first, mutes whoever writes in the trap channel, cleans up after
// them and lets the officials decide. Rules and every text: lib/trap-channel.js. bot.js
// hands in what only it has: who is an official, `!ban` and `!untimeout`, where to post.
//
// ONLY IN THE TRAP. An id copied wrong would mute a whole channel, so the bot does nothing
// before it has found its own notice pinned there. See arm(). Nor is anybody muted for what they wrote
// while the trap was off, for example between the day the channel was made and the release with its id.
//
// ONE CASE PER ACCOUNT. It is there before the first `await`, so ten messages in one second
// are one case: the first one opens it, the others are only deleted.
//
// WHAT IS DELETED goes by the time a message was written, never by when the bot hears of it:
// T.deletedUntil(). Somebody who can write after the mute was let go, so that is not touched.
//
// NOTHING WAITS FOR SOMETHING THAT CAN FAIL. The mute goes out first. Deleting, the private
// message and the post do not need it to work, and whatever does not work is said on the post.
// A no from Discord is final. No answer is not: a case is `done` when nothing is open any more.
//
// NEVER TWICE. The mute ends at a fixed time, so asking for it again changes nothing. A post
// or a private message carries a nonce, with which Discord returns the message that is there
// already instead of making a second one. That holds for minutes only, so after a restart the
// bot looks in the channel first. What is done so far is saved in the case after each step.
//
// Unlike in the picture vote, a failed save does not undo anything: muting a spam bot matters
// more. The bot goes on from memory, says so on the post, and saves as soon as that works.
//
// `!forget` (lib/forget-member-desk.js) goes through removeMember(), because this memory is what gets saved the next
// time. It takes only what is over. Without the case nobody knows any more that it was dealt with, so for a message in
// the trap and for an old button wasForgotten() has to say it: or somebody who was let go would be muted once more.

const crypto = require('crypto');
const T = require('./trap-channel');
const { idAt } = require('./hero-vote');

const { LIMITS, PACE, NO_PINGS } = T;
const REASON = 'Wrote in the trap channel';
/** So that a broken channel cannot keep the bot reading: at most this many times 100 messages. */
const PAGES = 10;
const RIGHTS = { ModerateMembers: 'Time out members', ManageMessages: 'Manage messages', ReadMessageHistory: 'Read message history', BanMembers: 'Ban members' };

/** Unknown Channel, Unknown Message: deleted, so asking again will not help. */
const isGone = (e) => e.code === 10003 || e.code === 10008;
const isNoMember = (e) => e.code === 10007;
/** Discord understood and refused. After any other error it is not known whether it happened. */
const isNo = (e) => e.status >= 400 && e.status < 500;
/** This no is about the whole channel, so it would be the same for every message in it. */
const isAboutChannel = (e) => [10003, 50001, 50013].includes(e.code);
/** 25 characters at most, and Discord compares the nonces of everything a bot sends. */
const nonceOf = (...parts) => crypto.createHash('sha256').update(parts.join(':')).digest('base64url').slice(0, 25);

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {string|null} deps.channelId       the trap. Without one the whole feature is off
 * @param {object|null} deps.state           as loaded: { cases, armed }
 * @param {(state: object) => boolean} deps.save      false when the write failed
 * @param {() => object} deps.guild          our server
 * @param {(payload: object) => Promise<object|null>} deps.ask      posts to the officials; null when that failed, or when it is not known
 * @param {() => (string|null)[]} deps.officialIds    the channels `ask` posts to, to find a post again
 * @param {(text: string) => Promise<*>} deps.log     one line for #debug-logs
 * @param {(userId: string, member: object|null) => boolean} deps.isProtected   never muted: officials, the owners, whoever stands above the bot
 * @param {(member: object, action: 'ban'|'untimeout') => boolean} deps.may     may use that command
 * @param {(i: object, action: string, target: object) => string|null} deps.guard   may use it on this member: null, or what to answer
 * @param {(what: object) => Promise<*>} deps.ban     what `!ban` does: { guild, target, by, reason, deleteMessageSeconds }
 * @param {(what: object) => Promise<*>} deps.unmute  what `!untimeout` does: { guild, target, by, reason }. It calls lifted()
 * @param {{ ban: string, untimeout: string }} deps.whoMay   the roles that may, in words
 * @param {(userId: string, at: number) => boolean} [deps.wasForgotten]   what happened at `at` is from before they were forgotten
 * @param {() => number} [deps.now]
 * @param {(fn: Function, ms: number) => *} [deps.later]
 */
function createTrapChannel({ client, channelId, state, save, guild, ask, officialIds, log, isProtected, may, guard, ban, unmute, whoMay, wasForgotten = () => false, now = Date.now, later = (fn, ms) => setTimeout(fn, ms) }) {
    if (!state || !Array.isArray(state.cases)) state = T.emptyState();

    let unsaved = false;
    function persist() {
        state = T.withoutOld(state, now());
        unsaved = !save(state);
        return !unsaved;
    }
    const wait = (ms) => new Promise((done) => later(done, ms));
    /** Ask again while Discord does not answer, but not for long. Rejects with its no, or with the last error. */
    async function insist(fn) {
        for (const ms of PACE.againMs) {
            try { return await fn(); } catch (e) { if (isNo(e)) throw e; }
            await wait(ms);
        }
        return fn();
    }
    /** One after the other. Returns what `fn` returns, and a failed one does not stop the next. */
    function queue() {
        let last = Promise.resolve();
        return (fn) => { const run = last.then(fn); last = run.catch(() => {}); return run; };
    }

    /** Change a case. Not once it is over and its post says so: then only what KEPT names is left of it. */
    const set = (kase, change) => { if (!kase.shown) Object.assign(kase, change); };
    /** Say on the post that something did not work, or with undefined that it does now. */
    const problem = (kase, what, about) => set(kase, { problems: { ...kase.problems, [what]: about } });

    /** What only memory knows about a case. After a restart it starts empty. */
    const live = new Map();
    function runOf(kase) {
        if (!live.has(kase.id)) live.set(kase.id, { inTurn: queue(), drawing: queue(), tries: 0, retryAt: 0, triedAt: -Infinity, lookAt: 0 });
        return live.get(kase.id);
    }
    // From before this start. Here and not in start(), because messages arrive before that.
    for (const kase of state.cases) {
        if (kase.shown) continue;
        Object.assign(runOf(kase), { resumed: true, unsure: true });
        if (!kase.swept) problem(kase, 'restart', true);
    }

    // ── Who wrote what, during the last hour ────────────────────────────────
    // Ids only, and only in memory: message, channel, author, time.

    const recent = new Map();
    function remember(id, where, userId) {
        if (!recent.has(id)) recent.set(id, { id, where, userId, at: T.timeOf(id), taken: false });
        return recent.get(id);
    }
    /** What is older than an hour, except of somebody whose messages the bot is looking for right now. */
    function forget() {
        const wanted = new Set(state.cases.filter((k) => !k.shown && !k.swept).map((k) => k.userId));
        for (const [id, x] of recent) if (now() - x.at > LIMITS.sweepMs && !wanted.has(x.userId)) recent.delete(id);
        for (const [id, at] of spared) if (now() - at >= LIMITS.lateMs) spared.delete(id);
    }

    /** Since when this list has every message. It starts anew whenever the bot signs in to Discord anew. */
    let listensSince = Infinity, filledFrom = Infinity;
    /** Channels that could not be read back. */
    const unread = new Set();
    client.on('shardReady', () => { listensSince = now(); filledFrom = Infinity; unread.clear(); scanned = false; });

    /** The messages of a channel since then, as Discord's API returns them. `each` can return true to stop. False when there were more than PAGES. */
    async function readSince(where, since, each) {
        let after = idAt(since);
        for (let page = 0; page < PAGES; page++) {
            const messages = await client.rest.get(`/channels/${where}/messages`, { query: new URLSearchParams({ after, limit: '100' }) });
            for (const m of messages) if (each(m)) return true;
            if (messages.length < 100) return true;
            after = messages.reduce((most, m) => (BigInt(m.id) > BigInt(most) ? m.id : most), after);
            await wait(PACE.readMs);
        }
        return false;
    }

    const reading = queue();
    /**
     * Fill the list with what was written before the bot listened. One channel after the other, only those with a new
     * message, and once for everybody: after a restart, twenty accounts at the same moment cost as much as one.
     * Returns the channels that could not be read.
     */
    const fillIn = (since) => reading(async () => {
        if (since >= listensSince) return [];
        const active = [...client.channels.cache.values()].filter((c) => c.guildId === guild().id && c.isTextBased() && c.lastMessageId && T.timeOf(c.lastMessageId) >= since).map((c) => c.id);
        for (const id of since < filledFrom ? active : [...unread]) {
            try {
                const all = await readSince(id, since, (m) => { if (!m.author.bot && !m.webhook_id && T.isTyped(m)) remember(m.id, id, m.author.id); });
                if (all) unread.delete(id); else unread.add(id);
            } catch (e) {
                if (isGone(e)) unread.delete(id); else unread.add(id);
            }
            await wait(PACE.readMs);
        }
        filledFrom = Math.min(filledFrom, since);
        return [...unread];
    });

    // ── Deleting ────────────────────────────────────────────────────────────

    /** Per channel, what waits to be deleted. Ten messages of one account, or of ten accounts, are one request. */
    const heaps = new Map();
    /** Resolves to null when the message is gone, or to the error. Never rejects. */
    const remove = (where, id) => new Promise((done) => {
        if (!heaps.has(where)) { heaps.set(where, []); later(() => clear(where), PACE.gatherMs); }
        heaps.get(where).push({ id, done });
    });
    async function clear(where) {
        const heap = heaps.get(where);
        while (heap.length) {
            const batch = heap.splice(0, 100);
            const error = await erase(where, batch.map((x) => x.id));
            // One message can be the reason for a no to all of them, and so can an id that is in it twice.
            const oneByOne = error && isNo(error) && !isAboutChannel(error) && batch.length > 1;
            for (const { id, done } of batch) done(oneByOne ? await erase(where, [id]) : error);
        }
        heaps.delete(where);
    }
    const erase = (where, ids) => insist(() => (ids.length === 1 ? client.rest.delete(`/channels/${where}/messages/${ids[0]}`, { reason: REASON })
        : client.rest.post(`/channels/${where}/messages/bulk-delete`, { body: { messages: ids }, reason: REASON }))).then(() => null, (e) => (isGone(e) ? null : e));

    /** Delete one message of a caught account and count it. The first case that takes a message has it, so it is asked for once and counted once. */
    async function discard(kase, x) {
        if (x.taken) return;
        x.taken = true;
        const error = await remove(x.where, x.id);
        if (kase.shown) return;                                                 // over, and what was counted until then is on the post
        const open = Boolean(error) && !isNo(error);                            // it may be gone or not. work() tries again
        const { [x.id]: before, ...erased } = kase.problems.erase || {};
        if (error) erased[x.id] = { where: x.where, why: T.why(error), open };
        else set(kase, { deleted: kase.deleted + 1, places: [...new Set([...kase.places, x.where])] });
        if (open) { x.taken = false; kase.done = false; }
        problem(kase, 'erase', Object.keys(erased).length ? erased : undefined);
        touch(kase);
    }

    const sweep = (kase, from = kase.at - LIMITS.sweepMs, to = T.deletedUntil(kase)) => Promise.all([...recent.values()]
        .filter((x) => x.userId === kase.userId && x.at >= from && x.at <= to)
        .map((x) => discard(kase, x)));

    /** Once more what Discord did not answer. */
    const sweepAgain = (kase) => Promise.all(Object.entries(kase.problems.erase || {})
        .filter(([, x]) => x.open)
        .map(([id, { where }]) => discard(kase, remember(id, where, kase.userId))));

    /** What the list knows, and then what was written before the bot listened. */
    async function clean(kase) {
        const since = kase.at - LIMITS.sweepMs;
        await sweep(kase);
        if (since < listensSince) {
            const missed = await fillIn(since);
            await sweep(kase);
            problem(kase, 'read', missed.length ? missed : undefined);
        }
        set(kase, { swept: true });
        persist();
    }

    // ── The mute ────────────────────────────────────────────────────────────

    async function mute(kase) {
        const run = runOf(kase);
        run.triedAt = now();
        try {
            await insist(async () => {
                if (kase.end || run.deciding || now() >= kase.until) return;    // over already, or an official is at it, or it took 7 days
                await guild().members.edit(kase.userId, { communicationDisabledUntil: new Date(kase.until), reason: REASON });
                set(kase, { muted: now() });
            });
            if (kase.muted) problem(kase, 'mute', undefined);
        } catch (e) {
            if (isNoMember(e)) await gone(kase);
            else {
                set(kase, isNo(e) ? { muted: false } : { muted: undefined, done: false });
                problem(kase, 'mute', T.why(e));
                await look(kase).catch(() => {});                               // muted after all, and only the answers got lost
            }
        }
        persist();
    }

    // ── The private message ─────────────────────────────────────────────────

    const letters = queue();
    let wroteAt = -Infinity;
    async function tell(kase) {
        const due = () => kase.told === undefined && !kase.end && now() < kase.until;
        if (!due()) return;
        await letters(async () => {
            await wait(Math.max(0, wroteAt + PACE.letterMs - now()));
            if (!due()) return;
            try {
                const chat = await insist(() => client.users.createDM(kase.userId));
                let there = false;
                if (runOf(kase).resumed) await readSince(chat.id, kase.at - 60000, (m) => (there ||= m.author.id === client.user.id && m.content.startsWith('🪤')));
                const content = T.text.caught({ server: guild().name, channelId, muted: kase.muted });
                if (!there) await insist(() => chat.send({ content, allowedMentions: NO_PINGS, nonce: nonceOf(kase.id, 'caught'), enforceNonce: true }));
                set(kase, { told: true });
            } catch (e) {
                set(kase, { told: false });
                problem(kase, 'dm', T.whyNotTold(e));
            }
            wroteAt = now();
            persist();
        });
    }

    // ── The post to the officials ───────────────────────────────────────────

    /** Their name, and since when they are here. Whoever left at once still has a name. */
    async function whoIs(userId) {
        const member = guild().members.cache.get(userId) || await guild().members.fetch(userId).catch(() => null);
        const user = member?.user || await client.users.fetch(userId).catch(() => null);
        return { username: user?.username, shown: member?.displayName || user?.displayName, joined: member?.joinedTimestamp };
    }

    /** The post about this case, when it is there although nobody told us so. */
    async function findPost(kase) {
        for (const where of new Set(officialIds().filter(Boolean))) {
            let found = null;
            await readSince(where, kase.at - 60000, (m) => { if (m.author.id === client.user.id && T.isPostOf(m, kase)) found = m; return found; })
                .catch((e) => { if (!isNo(e)) throw e; });                      // a channel the bot may not read has no post of ours
            if (found) return { channelId: where, messageId: found.id };
        }
        return null;
    }

    const posting = queue();
    const post = (kase) => posting(async () => {
        const run = runOf(kase);
        if (kase.post) return;
        kase.post = run.unsure ? await findPost(kase) : null;
        if (!kase.post) {
            const who = run.who ||= await whoIs(kase.userId);
            const accounts = T.accountsLately(state, now());
            if (accounts > T.RAID.accounts) kase.raid = accounts; else delete kase.raid;
            const payload = T.post(kase, who);
            run.unsure = true;
            const sent = await ask({ ...payload, nonce: nonceOf(kase.id, 'post'), enforceNonce: true });
            if (!sent) throw new Error('the post to the officials did not go out');
            kase.post = { channelId: sent.channelId || officialIds()[0], messageId: sent.id };
            run.embed = payload.embeds[0];
            run.look = JSON.stringify(payload);
            // One line for the whole raid, on the newest post.
            if (kase.raid) for (const other of state.cases) if (other !== kase && other.raid) { delete other.raid; touch(other); }
        }
        delete kase.said;                                                       // from now on it is on the post, and only there
        persist();
        if (kase.end) await draw(kase);
    });

    /** Bring the post up to date. Always from the newest state, and one edit after the other. */
    const draw = (kase) => runOf(kase).drawing(async () => {
        const run = runOf(kase);
        if (!kase.post || kase.shown) return;
        // It can be over while this edit is on its way. And it is not over while something is still to be deleted.
        const over = Boolean(kase.end && kase.done);
        try {
            const { messages } = await client.channels.fetch(kase.post.channelId);
            if (!run.embed) {
                const [embed] = (await messages.fetch({ message: kase.post.messageId, force: true })).embeds;
                run.embed = embed ? embed.toJSON() : T.post(kase, await whoIs(kase.userId)).embeds[0];
            }
            const payload = T.redraw(kase, run.embed), look = JSON.stringify(payload);
            if (look !== run.look) await messages.edit(kase.post.messageId, payload);
            run.look = look;
            run.dirty = false;
        } catch (e) {
            run.dirty = true;
            if (!isGone(e)) throw e;                                            // tick() tries again
        }
        if (!over) return;
        for (const key of Object.keys(kase)) if (!T.KEPT.includes(key)) delete kase[key];
        kase.shown = true;
        live.delete(kase.id);
        persist();
    });

    /** Soon, and once for everything that happens until then. */
    function touch(kase) {
        const run = runOf(kase);
        if (run.touched || !kase.post || kase.shown) return;
        run.touched = true;
        later(() => {
            run.touched = false;
            persist();
            draw(kase).catch((e) => console.warn(`⚠️  Trap channel: could not update a post (will retry): ${e.message}`));
        }, PACE.editMs);
    }

    // ── A case from beginning to end ────────────────────────────────────────

    /** Everything there is to do. Also for a case that is half done: what is done already is not done again. `working` is the promise of it. */
    function work(kase) {
        const run = runOf(kase);
        run.working = allSteps(kase, run).finally(() => { run.working = null; });
        return run.working;
    }
    async function allSteps(kase, run) {
        run.muting = kase.muted === undefined ? mute(kase) : Promise.resolve();         // first. Nothing here is waited for before it
        const steps = Promise.all([run.muting, kase.swept ? sweepAgain(kase) : clean(kase), run.muting.then(() => tell(kase))]);
        steps.catch(() => {});                                                  // awaited below, but not when the post fails
        await Promise.race([steps, wait(PACE.postWithinMs)]);
        await post(kase);
        await steps;
        if (kase.shown) return;
        kase.done = !T.isWaiting(kase, now());
        persist();
        await draw(kase);
        if (!kase.done && !kase.shown) throw new Error('Discord does not answer');
    }

    /** Try again later: after 1 minute, then 2, 4 and so on, up to an hour. */
    function failed(kase, e) {
        const run = runOf(kase);
        run.tries++;
        run.retryAt = now() + Math.min(60, 2 ** (run.tries - 1)) * 60000;
        // Errors are copied to #debug-logs, so only the first one is one.
        console[run.tries === 1 ? 'error' : 'warn'](`❌ Trap channel: a case is not finished (will retry): ${e.message}`);
    }

    function begin(m) {
        const kase = T.newCase(m.author.id, T.timeOf(m.id));
        const run = runOf(kase);
        kase.said = T.wrote(m);
        run.who = { username: m.author.username, shown: m.member?.displayName || m.author.displayName, joined: m.member?.joinedTimestamp };
        run.lookAt = nextLook(kase);
        state = { ...state, cases: [...state.cases, kase] };
        if (!persist()) problem(kase, 'save', true);
        work(kase).catch((e) => failed(kase, e));
    }

    const complain = (e) => console.warn(`⚠️  Trap channel: could not check a mute (will retry): ${e.message}`);

    /** The same account writes there, with its case still open. */
    function again(kase, m, x) {
        const run = runOf(kase);
        if (!kase.muted || x.at <= T.deletedUntil(kase)) {
            discard(kase, x);
            const said = T.wrote(m);
            if (kase.said && !kase.said.text && said.text) kase.said = { text: said.text, notes: [...kase.said.notes, ...said.notes] };      // first a picture, then the words
            if (kase.muted || run.working || now() - run.triedAt < 60000) return;       // muted, or Discord has just said no
            if (kase.muted === undefined) run.retryAt = 0;                      // tick() tries it within a minute
            else run.muting = mute(kase).then(() => kase.muted && sweep(kase, x.at - LIMITS.sweepMs, now())).then(() => touch(kase));
            return;
        }
        // They can write although they were muted, so somebody let them go and this post does not know it yet. Then this is a new case: end() opens it.
        run.wrote ||= m;
        check(kase).catch(complain).then(() => { if (T.lastCaseOf(state, kase.userId) === kase) discard(kase, x); });
    }

    /** Somebody with a case writes in another channel. True when that goes, so that nothing else may happen with it. */
    function elsewhere(kase, x) {
        if (x.at <= T.deletedUntil(kase)) { discard(kase, x); return true; }
        // As above: they were let go. What they write now stays, and the post has to say so.
        if (!kase.end && kase.muted) check(kase).then(() => { if (!kase.end && x.at - kase.muted < LIMITS.lateMs) discard(kase, x); }, complain);      // still muted: then our clock is wrong
        return false;
    }

    function end(kase, how, by = null) {
        if (kase.end) return;
        const { wrote } = runOf(kase);
        kase.end = { how, by, at: now() };
        persist();
        draw(kase).catch((e) => console.warn(`⚠️  Trap channel: could not finish a post (will retry): ${e.message}`));
        if (wrote && !by && how !== 'banned') begin(wrote);                     // not when an official has just decided
    }

    const isBanned = (userId) => guild().bans.fetch({ user: userId, force: true }).then(() => true, (e) => { if (e.code === 10026) return false; throw e; });

    /** They are not in the server. Whether they were banned is nice to know, but nothing waits for it. */
    async function gone(kase) {
        const banned = await isBanned(kase.userId).catch(() => false);
        problem(kase, 'mute', undefined);
        end(kase, banned ? 'banned' : 'left');
    }

    const nextLook = ({ until }) => Math.min(now() + PACE.lookMs, until > now() ? until : Infinity);
    /** Did it end in another way? */
    async function look(kase) {
        const { muted } = kase;                                                 // before Discord is asked: the mute can work while it answers
        const member = await guild().members.fetch({ user: kase.userId, force: true }).catch((e) => { if (isNoMember(e)) return null; throw e; });
        if (kase.end) return;
        if (!member) return gone(kase);
        runOf(kase).lookAt = nextLook(kase);
        const until = member.communicationDisabledUntilTimestamp || 0;
        if (until > now()) {
            runOf(kase).wrote = null;                                           // not let go, so it is no new case
            if (kase.muted || Math.abs(until - kase.until) > 5000) return;      // the second one is somebody else's mute
            set(kase, { muted: now() });
            problem(kase, 'mute', undefined);
            return touch(kase);
        }
        if (now() >= kase.until) end(kase, 'over');
        else if (muted) end(kase, 'unmuted');
    }
    /** Look now. Whoever asks while that is going on gets the same answer. */
    function check(kase) {
        const run = runOf(kase);
        run.checking ||= run.inTurn(() => look(kase)).catch((e) => { run.lookAt = now() + 5 * 60000; throw e; }).finally(() => { run.checking = null; });
        return run.checking;
    }

    /** Every minute: what is not finished yet, and once an hour a look at every open case. Never throws. */
    async function tick() {
        watch().catch((e) => console.error(`❌ Trap channel: ${e.message}`));   // not waited for, like the cases: it can take minutes
        forget();
        if (unsaved && persist()) for (const kase of state.cases) if (kase.problems?.save) { problem(kase, 'save', undefined); touch(kase); }
        for (const kase of state.cases) {
            if (kase.shown) continue;
            const run = runOf(kase), fine = () => { run.tries = 0; }, notYet = (e) => failed(kase, e);
            if (!run.working && now() >= run.retryAt) {
                if (!kase.done) work(kase).then(fine, notYet);
                else if (kase.end || run.dirty) await draw(kase).then(fine, notYet);
            }
            if (!kase.end && now() >= run.lookAt) await check(kase).catch(complain);
        }
        await tidy();
    }

    /** What is left to do about cases that are over. Also while the trap is off. Never rejects. */
    async function tidy() {
        for (const kase of state.cases) {
            if (kase.redo && kase.shown && now() >= runOf(kase).retryAt) await rewrite(kase).catch((e) => failed(kase, e));
        }
        if (T.withoutOld(state, now()).cases.length < state.cases.length) persist();
    }

    const rewriting = queue();
    /** The post still shows somebody who was forgotten. In turn, and what stays on it comes from the post itself, so nothing older can bring a name back. */
    const rewrite = (kase) => rewriting(async () => {
        const { post: { channelId: where, messageId } } = kase;
        if (!kase.redo) return;
        try {
            const { messages } = await client.channels.fetch(where);
            const [embed] = (await messages.fetch({ message: messageId, force: true })).embeds;
            await messages.edit(messageId, T.withoutName(kase, embed ? embed.toJSON() : {}));
        } catch (e) {
            if (!isGone(e)) throw e;
        }
        delete kase.redo;
        live.delete(kase.id);
        if (!kase.userId) state = { ...state, cases: state.cases.filter((k) => k !== kase) };
        persist();
    });

    // ── The channel ─────────────────────────────────────────────────────────

    /** Is the trap on? undefined: not known yet. Then nobody is muted, and what is written there is looked at as soon as it is known. */
    let on, checkAt = 0;
    /** Whether it was read since the bot signed in. */
    let scanned = false;

    /** Since when is on disk: a restart does not end it, but switching the trap off does, and so does another channel. */
    function turn(isOn) {
        const { armed, ...rest } = state;
        on = isOn;
        if (isOn ? armed?.channelId === channelId : !armed) return;
        state = isOn ? { ...rest, armed: { channelId, at: now() } } : rest;
        persist();
    }

    /** An id that was copied wrong would mute everybody who talks in that channel. So the bot looks for its own notice first. */
    async function arm() {
        checkAt = now() + PACE.lookMs;
        const first = on === undefined;
        try {
            const { name } = await client.channels.fetch(channelId);
            const { items } = await client.rest.get(`/channels/${channelId}/messages/pins`);
            turn(items.some(({ message: { author, content } }) => author.id === client.user.id && T.isNotice(content)));
            if (on) console.log(T.text.on(name, state.cases.filter((k) => !k.end).length));
            else if (first) console.error(T.text.noNotice(name));
            if (on && !first) { listensSince = now(); filledFrom = Infinity; }  // while it was off, it did not listen
            const { members: { me }, systemChannelId } = guild();
            const missing = me ? Object.entries(RIGHTS).filter(([right]) => !me.permissions.has(right)).map(([, what]) => what) : [];
            if (first && missing.length) console.error(T.text.missing(missing));
            if (first && systemChannelId === channelId) console.error(T.text.isSystemChannel());
        } catch (e) {
            if (!isNo(e)) { checkAt = 0; return console.warn(`⚠️  Trap channel: could not look for the notice (will retry): ${e.message}`); }
            turn(false);
            if (first) console.error(T.text.noChannel(e));
        }
    }

    /** What was written there while the bot did not listen, for example during a release. Nothing belongs there but the notice. */
    async function scan() {
        scanned = true;
        const threads = [...client.channels.cache.values()].filter((c) => c.parentId === channelId).map((c) => c.id);
        for (const where of [channelId, ...threads]) {
            try {
                const { messages } = await client.channels.fetch(where), all = [];
                for (let page = 0, more = {}; more && page < PAGES; page++) {
                    const some = [...(await messages.fetch({ limit: 100, cache: false, ...more })).values()];
                    all.push(...some);
                    more = some.length === 100 && { before: some.at(-1).id };
                }
                // Their roles say whether they may be muted, so they have to be there first.
                const people = new Set(all.filter((m) => !m.author.bot && !m.webhookId).map((m) => m.author.id));
                for (const id of people) await guild().members.fetch(id).catch((e) => { if (!isNoMember(e)) throw e; });
                all.reverse().forEach(message);
            } catch (e) {
                if (!isNo(e)) scanned = false;
                console.warn(`⚠️  Trap channel: could not read it${isNo(e) ? '' : ' (will retry)'}: ${e.message}`);
            }
        }
    }

    let watching = false;
    async function watch() {
        if (watching) return;
        watching = true;
        try {
            if (!on && now() >= checkAt) await arm();
            if (on && !scanned) await scan();
        } finally {
            watching = false;
        }
    }

    // ── Every message in the server ─────────────────────────────────────────

    const isTrap = ({ channel, channelId: id }) => id === channelId || Boolean(channel?.isThread?.()) && channel.parentId === channelId;

    /** Somebody who is never muted. One line a minute for each of them, also when they flood the channel. */
    const spared = new Map();
    async function onlyRemove(m) {
        const error = await remove(m.channelId, m.id);
        if (now() - (spared.get(m.author.id) ?? -Infinity) < 60000) return;
        spared.set(m.author.id, now());
        await log(T.text.spared(m.author.username, m.author.id, error && T.why(error)));
    }

    /** Before anything else happens with a message. True: it is dealt with, and must not count or be answered. Never throws. */
    function message(m) {
        if (!channelId || !m.guildId || on === false) return false;
        const trapped = isTrap(m);
        if (trapped && !on) return true;                                        // scan() reads it, once it is known that this is the trap
        try {
            const userId = m.author.id;
            if (userId === client.user.id) return trapped;                      // the notice
            const only = m.author.bot || m.webhookId || (trapped && T.isTyped(m) && isProtected(userId, m.member));
            if (only) { if (trapped) onlyRemove(m).catch((e) => console.warn(`⚠️  Trap channel: ${e.message}`)); return trapped; }
            if (!T.isTyped(m)) { if (trapped) remove(m.channelId, m.id); return trapped; }      // "… joined": nobody wrote that
            const x = remember(m.id, m.channelId, userId), kase = T.lastCaseOf(state, userId);
            if (!trapped) return Boolean(kase) && elsewhere(kase, x);
            if (x.at < state.armed.at) remove(m.channelId, m.id);               // the trap was off, so nobody was caught then
            else if (kase && !kase.end) again(kase, m, x);
            else if (kase && x.at <= kase.end.at + LIMITS.slackMs) discard(kase, x);     // written before it was over, and arrives only now
            // The mute for it would be over by now, or there was a case about it, and they were forgotten since then.
            else if (now() - x.at >= LIMITS.muteMs || wasForgotten(userId, x.at)) remove(m.channelId, m.id);
            else begin(m);
        } catch (e) {
            console.error(`❌ Trap channel: could not deal with a message: ${e.message}`);
        }
        return trapped;
    }

    /** `!untimeout` and the button do the same, so the post says the same. And nothing may mute them again after that. */
    function lifted(userId, by) {
        const kase = T.lastCaseOf(state, userId);
        if (kase) end(kase, 'freed', by);
    }

    /** They wrote in the trap, and it is not decided yet. */
    const isCaught = (userId) => state.cases.some((k) => k.userId === userId && !k.end);

    // ── The buttons ─────────────────────────────────────────────────────────

    /** An answer only that person sees. */
    const whisper = (i, answer) => i.reply({ ...(typeof answer === 'string' ? { content: answer } : answer), flags: 64, allowedMentions: NO_PINGS });

    const nameOf = (userId) => {
        const user = client.users.cache.get(userId);
        return T.nameText({ username: user?.username, shown: guild().members.cache.get(userId)?.displayName || user?.displayName }) || `<@${userId}>`;
    };

    /** The case of a button. If it is in no file any more, the button itself says who it is about. Null when it was over, and they were forgotten. */
    function caseOf({ id, userId, at }, under) {
        const known = state.cases.find((k) => k.id === id);
        if (known) {
            if (under && !known.post && !known.shown) known.post = under;       // Discord's answer to the post got lost, but here it is
            return known;
        }
        if (wasForgotten(userId, at)) return null;
        const kase = { ...T.newCase(userId, at), id, muted: at, swept: true, done: true, found: true, ...(under ? { post: under } : {}) };
        state = { ...state, cases: [...state.cases, kase] };
        persist();
        return kase;
    }

    /** What the press leads to, as the answer to it. In turn, so of two officials the second one finds what the first one did. */
    async function decide(i, kase, action) {
        const { userId } = kase;
        await runOf(kase).muting;                                               // or the mute could arrive after its end
        if (kase.end) return T.text.already(kase, i.user.id);
        const target = await guild().members.fetch({ user: userId, force: true }).catch((e) => { if (isNoMember(e)) return null; throw e; });
        if (!target) {
            await gone(kase);
            return T.text.gone(kase);
        }
        const no = guard(i, action, target);
        if (no) return no;
        const name = nameOf(userId);
        if (action === 'ban') {
            await ban({ guild: guild(), target, by: i.user, reason: 'Wrote in the trap channel', deleteMessageSeconds: LIMITS.banSeconds }).catch(async (e) => {
                if (isNo(e) || !await isBanned(userId)) throw e;
                await log(`🛡️ **Ban** — ${name} (${userId}) by <@${i.user.id}>, from the trap channel. Discord's answer got lost, but the ban is there.`);
            });
            end(kase, 'banned', i.user.id);
            return T.text.banned(name);
        }
        await unmute({ guild: guild(), target, by: i.user, reason: 'Wrote in the trap channel by mistake' }).catch(async (e) => {
            const after = isNo(e) ? null : await guild().members.fetch({ user: userId, force: true });
            if (!after || after.communicationDisabledUntilTimestamp > now()) throw e;
            await log(`🛡️ **Timeout lifted** — ${name} (${userId}) by <@${i.user.id}>, from the trap channel. Discord's answer got lost, but it is lifted.`);
        });
        end(kase, 'freed', i.user.id);
        const told = await client.users.createDM(userId)
            .then((chat) => chat.send({ content: T.text.freed({ server: guild().name, channelId }), allowedMentions: NO_PINGS, nonce: nonceOf(kase.id, 'freed'), enforceNonce: true }))
            .then(() => true, () => false);
        return T.text.freedAnswer(name, told);
    }

    /** For every press on a button whose id starts with `tc:`. Never throws. */
    async function interaction(i) {
        try {
            const press = i.isButton() ? T.parseId(i.customId) : null;
            if (!press) return;
            const action = press.action === 'free' ? 'untimeout' : 'ban';
            if (!may(i.member, action)) return await whisper(i, T.text.needs(action === 'ban' ? 'ban somebody' : 'let somebody write again', whoMay[action]));
            const kase = caseOf(press, press.action === 'yes' ? null : { channelId: i.channelId, messageId: i.message.id });
            if (!kase) return await whisper(i, T.text.deleted());
            if (press.action === 'ban') return await whisper(i, kase.end ? T.text.already(kase, i.user.id) : T.askToBan(kase.id, nameOf(kase.userId)));
            // Discord wants an answer within 3 seconds. What was pressed counts without it too.
            const heard = (press.action === 'yes' ? i.deferUpdate() : i.deferReply({ flags: 64 })).catch((e) => console.warn(`⚠️  Trap channel: could not answer a press in time: ${e.message}`));
            // In line before the first `await`, so who pressed first comes first.
            const run = runOf(kase);
            const answer = await run.inTurn(() => { run.deciding = true; return heard.then(() => decide(i, kase, action)).finally(() => { run.deciding = false; }); }).catch((e) => {
                console.error(`❌ Trap channel: ${action} did not work: ${e.message}`);
                return T.text.didNotWork(e);
            });
            await i.editReply({ content: answer, components: [], allowedMentions: NO_PINGS });
        } catch (e) {
            console.warn(`⚠️  Trap channel: could not answer a press: ${e.message}`);
        }
    }

    // ── `!forget` ───────────────────────────────────────────────────────────

    /** What somebody is doing right now that is saved with their name: { userId, work }. removeMember() waits for these. */
    const doing = new Set();
    function doneBy(userId, work) {
        const entry = { userId, work: work.catch(() => {}).then(() => { doing.delete(entry); }) };
        doing.add(entry);
        return work;
    }
    const doingsOf = (userId) => [...doing].filter((d) => d.userId === userId).map((d) => d.work);

    /**
     * The state without somebody. A case that was in memory stays the same object, with the new content: work() can be
     * waiting for Discord with it in its hand. False when it could not be saved. Then tick() saves it later.
     */
    function replace(next) {
        const known = new Map(state.cases.map((kase) => [kase.id, kase]));
        state = { ...next, cases: next.cases.map((kase) => {
            const mine = known.get(kase.id);
            return mine ? Object.assign(mine, kase) : kase;
        }) };
        const isSaved = persist();
        tidy();
        return isSaved;
    }

    /** It is over, but something is still on its way, or the post does not say so yet: now, and not in a minute. */
    async function finish(kase) {
        const run = runOf(kase);
        while (run.working) await run.working.catch(() => {});                  // whoever started it hears about the error
        if (!kase.shown) await (kase.done ? draw(kase) : work(kase)).catch((e) => failed(kase, e));
    }

    /**
     * Their cases that are over, and their name on what they decided as an official. What they are doing as one ends first.
     * A case that is not over stays: a mute goes on, and nobody is let go by being forgotten. Returns how many posts that
     * show somebody who was forgotten Discord did not let the bot write again. tidy() goes on trying, also after a restart.
     */
    async function removeMember(userId) {
        const isClean = () => T.withoutMember(state, userId) === state;
        do {
            await Promise.all(doingsOf(userId));
            for (const kase of state.cases) if (kase.end && !kase.shown && [kase.userId, kase.end.by].includes(userId)) await finish(kase);
            if (!isClean()) replace(T.withoutMember(state, userId));
            for (const kase of state.cases) if (kase.redo) runOf(kase).retryAt = 0;
            await tidy();
        } while (doingsOf(userId).length || !isClean());                        // once more for what they began in the meantime
        return state.cases.filter((kase) => kase.redo).length;
    }

    // ── Start ───────────────────────────────────────────────────────────────

    /** Once, when the bot is ready. What a restart interrupted goes on, and every open case is looked at. */
    function start() {
        if (!channelId) { console.log(T.text.off()); turn(false); }
        const round = channelId ? tick : tidy;
        const loop = () => round().catch((e) => console.error(`❌ Trap channel: ${e.message}`)).then(() => later(loop, PACE.tickMs));
        loop();
    }

    return {
        message, lifted, isCaught, start, tick, doneBy, state: () => state, replace, removeMember, remembers: () => recent.size,
        interaction: (i) => doneBy(i.user.id, interaction(i)),
    };
}

module.exports = { createTrapChannel };
