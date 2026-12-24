'use strict';

// ── Trap channel: the Discord half ──────────────────────────────────────────
// Hears every message first, mutes whoever writes in the trap channel, cleans up after
// them and lets the officials decide. Rules and every text: lib/trap-channel.js. bot.js
// hands in what only it has: who is an official, `!ban` and `!untimeout`, where to post.
//
// ONE CASE PER ACCOUNT. It is there before the first `await`, so ten messages in one second
// are one case: the first one opens it, the others are only deleted.
//
// NOTHING WAITS FOR SOMETHING THAT CAN FAIL. The mute goes out first. Deleting, the private
// message and the post do not need it to work, and whatever does not work is said on the post.
//
// NEVER TWICE. The mute ends at a fixed time, so asking for it again changes nothing. A post
// or a private message carries a nonce, with which Discord returns the message that is there
// already instead of making a second one. That holds for minutes only, so after a restart the
// bot looks in the channel first. What is done so far is saved in the case after each step.
//
// Unlike in the picture vote, a failed save does not undo anything: muting a spam bot matters
// more. The bot goes on from memory, says so on the post, and saves as soon as that works.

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
/** 25 characters at most, and Discord compares the nonces of everything a bot sends. */
const nonceOf = (...parts) => crypto.createHash('sha256').update(parts.join(':')).digest('base64url').slice(0, 25);

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {string|null} deps.channelId       the trap. Without one the whole feature is off
 * @param {object|null} deps.state           as loaded: { cases }
 * @param {(state: object) => boolean} deps.save      false when the write failed
 * @param {() => object} deps.guild          our server
 * @param {(payload: object) => Promise<object|null>} deps.ask      posts to the officials; null when that failed, or when it is not known
 * @param {() => (string|null)[]} deps.officialIds    the channels `ask` posts to, to find a post again
 * @param {(text: string) => Promise<*>} deps.log     one line for #debug-logs
 * @param {(userId: string, member: object|null) => boolean} deps.isProtected   never muted: officials, the owners, whoever stands above the bot
 * @param {(member: object, action: 'ban'|'untimeout') => boolean} deps.may     may use that command
 * @param {(i: object, action: string, target: object) => string|null} deps.guard   may use it on this member: null, or what to answer
 * @param {(what: object) => Promise<*>} deps.ban     what `!ban` does: { guild, target, by, reason, deleteMessageSeconds }
 * @param {(what: object) => Promise<*>} deps.unmute  what `!untimeout` does: { guild, target, by, reason }
 * @param {{ ban: string, untimeout: string }} deps.whoMay   the roles that may, in words
 * @param {() => number} [deps.now]
 * @param {(fn: Function, ms: number) => *} [deps.later]
 */
function createTrapChannel({ client, channelId, state, save, guild, ask, officialIds, log, isProtected, may, guard, ban, unmute, whoMay, now = Date.now, later = (fn, ms) => setTimeout(fn, ms) }) {
    if (!state || !Array.isArray(state.cases)) state = T.emptyState();

    let unsaved = false;
    function persist() {
        state = T.withoutOld(state, now());
        unsaved = !save(state);
        return !unsaved;
    }
    const wait = (ms) => new Promise((done) => later(done, ms));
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
        if (!live.has(kase.id)) live.set(kase.id, { seen: new Set(), inTurn: queue(), drawing: queue(), tries: 0, retryAt: 0 });
        return live.get(kase.id);
    }
    // From before this start. Here and not in start(), because messages arrive before that.
    for (const kase of state.cases) {
        if (kase.shown) continue;
        Object.assign(runOf(kase), { resumed: true, unsure: true });
        if (!kase.swept && !kase.found && !kase.end) problem(kase, 'restart', true);
    }

    // ── Who wrote what, during the last hour ────────────────────────────────
    // Ids only, and only in memory: message, channel, author, time.

    const recent = new Map();
    let cleanedAt = 0;
    function remember(id, inChannel, userId, forgetAt) {
        recent.set(id, { id, channelId: inChannel, userId, at: T.timeOf(id), forgetAt });
        if (now() - cleanedAt < 60000) return;
        cleanedAt = now();
        for (const [key, x] of recent) if (x.forgetAt < now()) recent.delete(key);
    }

    /** Since when this list has every message. It starts anew whenever the bot signs in to Discord anew. */
    let listensSince = Infinity, filledFrom = Infinity;
    /** Channels that could not be read back. */
    const unread = new Set();
    client.on('shardReady', () => { listensSince = now(); filledFrom = Infinity; unread.clear(); });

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
                const all = await readSince(id, since, (m) => { if (!m.author.bot && !m.webhook_id) remember(m.id, id, m.author.id, now() + LIMITS.sweepMs); });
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
            const go = () => erase(where, batch.map((x) => x.id));
            const error = await go().catch((e) => { if (isNo(e)) throw e; return go(); }).then(() => null, (e) => (isGone(e) ? null : e));
            for (const x of batch) x.done(error);
        }
        heaps.delete(where);
    }
    const erase = (where, ids) => (ids.length === 1 ? client.rest.delete(`/channels/${where}/messages/${ids[0]}`, { reason: REASON })
        : client.rest.post(`/channels/${where}/messages/bulk-delete`, { body: { messages: ids }, reason: REASON }));

    /** Delete one message of a caught account and count it, once. */
    async function discard(kase, id, where) {
        const { seen } = runOf(kase);
        if (seen.has(id)) return;
        seen.add(id);
        const error = await remove(where, id);
        if (kase.shown) return;                                                 // over, and what was counted until then is on the post
        if (error) {
            const { erase: before = {} } = kase.problems;
            problem(kase, 'erase', { ...before, [where]: { n: (before[where]?.n || 0) + 1, why: T.why(error) } });
        } else {
            set(kase, { deleted: kase.deleted + 1, places: [...new Set([...kase.places, where])] });
        }
        touch(kase);
    }

    const sweep = (kase) => Promise.all([...recent.values()]
        .filter((x) => x.userId === kase.userId && x.at >= kase.at - LIMITS.sweepMs && x.at <= kase.at + LIMITS.lateMs)
        .map((x) => discard(kase, x.id, x.channelId)));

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
        run.mutedAt = now();
        const go = async () => {
            if (kase.end || now() >= kase.until) return;                        // over already, or it took 7 days
            await guild().members.edit(kase.userId, { communicationDisabledUntil: new Date(kase.until), reason: REASON });
            set(kase, { muted: true });
        };
        try {
            await go().catch((e) => { if (isNo(e)) throw e; return go(); });
            problem(kase, 'mute', undefined);
        } catch (e) {
            problem(kase, 'mute', T.why(e));
            await look(kase).catch(() => {});                                   // gone already, or muted after all and only the answer got lost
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
                const chat = await client.users.createDM(kase.userId);
                let there = false;
                if (runOf(kase).resumed) await readSince(chat.id, kase.at - 60000, (m) => (there ||= m.author.id === client.user.id && m.content.startsWith('🪤')));
                const content = T.text.caught({ server: guild().name, channelId, muted: kase.muted });
                const send = () => chat.send({ content, allowedMentions: NO_PINGS, nonce: nonceOf(kase.id, 'caught'), enforceNonce: true });
                if (!there) await send().catch((e) => { if (isNo(e)) throw e; return send(); });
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
        return { username: user?.username, joined: member?.joinedTimestamp };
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
        const ended = Boolean(kase.end);                                        // it can end while this edit is on its way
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
        if (!ended) return;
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

    /** Everything there is to do. Also for a case that is half done: what is done already is not done again. */
    async function work(kase) {
        const run = runOf(kase);
        run.working = true;
        try {
            run.muting = kase.muted ? Promise.resolve() : mute(kase);           // first. Nothing here is waited for before it
            const steps = Promise.all([run.muting, kase.swept ? null : clean(kase), run.muting.then(() => tell(kase))]);
            steps.catch(() => {});                                              // awaited below, but not when the post fails
            await Promise.race([steps, wait(PACE.postWithinMs)]);
            await post(kase);
            await steps;
            if (kase.shown) return;
            kase.done = true;
            persist();
            await draw(kase);
        } finally {
            run.working = false;
        }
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
        const kase = T.newCase(m.author.id, now());
        const run = runOf(kase);
        kase.said = T.wrote(m);
        run.who = { username: m.author.username, joined: m.member?.joinedTimestamp };
        run.lookedAt = now();
        state = { ...state, cases: [...state.cases, kase] };
        if (!persist()) problem(kase, 'save', true);
        work(kase).catch((e) => failed(kase, e));
    }

    /** The same account, with its case still open. */
    function again(kase, m) {
        const run = runOf(kase);
        discard(kase, m.id, m.channelId);
        const said = T.wrote(m);
        if (kase.said && !kase.said.text && said.text) kase.said = { text: said.text, notes: [...kase.said.notes, ...said.notes] };      // first a picture, then the words
        if (run.working || run.checking || now() - kase.at <= LIMITS.lateMs) return;
        if (!kase.muted) {
            if (now() - run.mutedAt < 60000) return;                            // Discord has just said no
            run.muting = mute(kase).then(() => touch(kase));
            return;
        }
        // They can write although they are muted: somebody ended the mute, and the hourly look has not seen it yet.
        run.checking = true;
        run.inTurn(() => look(kase))
            .catch((e) => console.warn(`⚠️  Trap channel: could not check a mute: ${e.message}`))
            .then(() => { run.checking = false; if (kase.end && !T.openCaseOf(state, m.author.id)) begin(m); });
    }

    function end(kase, how, by = null) {
        if (kase.end) return;
        kase.end = { how, by, at: now() };
        persist();
        draw(kase).catch((e) => console.warn(`⚠️  Trap channel: could not finish a post (will retry): ${e.message}`));
    }

    const isBanned = (userId) => guild().bans.fetch({ user: userId, force: true }).then(() => true, (e) => { if (e.code === 10026) return false; throw e; });

    /** Did it end in another way? */
    async function look(kase) {
        const member = await guild().members.fetch({ user: kase.userId, force: true }).catch((e) => { if (isNoMember(e)) return null; throw e; });
        const banned = !member && await isBanned(kase.userId);
        if (kase.end) return;
        if (!member) {
            problem(kase, 'mute', undefined);
            return end(kase, banned ? 'banned' : 'left');
        }
        const until = member.communicationDisabledUntilTimestamp || 0;
        if (until > now()) {
            if (kase.muted || Math.abs(until - kase.until) > 5000) return;      // the second one is somebody else's mute
            set(kase, { muted: true });
            problem(kase, 'mute', undefined);
            return touch(kase);
        }
        if (now() >= kase.until) end(kase, 'over');
        else if (kase.muted) end(kase, 'unmuted');
    }

    /** Every minute: what is not finished yet, and once an hour a look at every open case. Never throws. */
    async function tick() {
        if (unsaved && persist()) for (const kase of state.cases) if (kase.problems?.save) { problem(kase, 'save', undefined); touch(kase); }
        for (const kase of state.cases) {
            if (kase.shown) continue;
            const run = runOf(kase);
            if (run.working || now() < run.retryAt) continue;
            if (!kase.found && !kase.done && !(kase.end && kase.post)) {
                work(kase).then(() => { run.tries = 0; }, (e) => failed(kase, e));   // not waited for: it can take minutes
                continue;
            }
            try {
                if (kase.end || run.dirty) await draw(kase);
                if (!kase.end && (now() - (run.lookedAt ?? -Infinity) >= PACE.lookMs || (now() >= kase.until && run.lookedAt < kase.until))) {
                    run.lookedAt = now();
                    await run.inTurn(() => look(kase));
                }
                run.tries = 0;
            } catch (e) {
                failed(kase, e);
            }
        }
        if (T.withoutOld(state, now()).cases.length < state.cases.length) persist();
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

    /** Banned or gone a moment ago, and their last messages arrive only now: nothing to mute, and no second post. */
    const gone = (userId) => state.cases.find((k) => k.userId === userId && k.end && ['banned', 'left'].includes(k.end.how) && now() - k.end.at <= LIMITS.lateMs);

    /** Before anything else happens with a message. True: it is dealt with, and must not count or be answered. Never throws. */
    function message(m) {
        if (!channelId || !m.guildId) return false;
        const trapped = isTrap(m);
        try {
            const robot = m.author.bot || Boolean(m.webhookId);
            if (!robot) remember(m.id, m.channelId, m.author.id, now() + LIMITS.sweepMs);
            if (m.author.id === client.user.id) return trapped;                 // the notice
            const kase = robot ? null : T.openCaseOf(state, m.author.id);
            if (!trapped) {
                if (!kase || now() - kase.at > LIMITS.lateMs) return false;
                discard(kase, m.id, m.channelId);                               // written in the same moment, before the mute
                return true;
            }
            if (robot || isProtected(m.author.id, m.member)) onlyRemove(m).catch((e) => console.warn(`⚠️  Trap channel: ${e.message}`));
            else if (kase) again(kase, m);
            else if (gone(m.author.id)) discard(gone(m.author.id), m.id, m.channelId);
            else begin(m);
        } catch (e) {
            console.error(`❌ Trap channel: could not deal with a message: ${e.message}`);
        }
        return trapped;
    }

    // ── The buttons ─────────────────────────────────────────────────────────

    /** An answer only that person sees. */
    const whisper = (i, answer) => i.reply({ ...(typeof answer === 'string' ? { content: answer } : answer), flags: 64, allowedMentions: NO_PINGS });

    const nameOf = (userId) => { const user = client.users.cache.get(userId); return user ? `**${T.plain(user.username)}**` : `<@${userId}>`; };

    /** The case of a button. If it is in no file any more, the button itself says who it is about. */
    function caseOf({ id, userId, at }, on) {
        const known = state.cases.find((k) => k.id === id);
        if (known) {
            if (on && !known.post && !known.shown) known.post = on;             // Discord's answer to the post got lost, but here it is
            return known;
        }
        const kase = { ...T.newCase(userId, at), id, muted: true, found: true, ...(on ? { post: on } : {}) };
        state = { ...state, cases: [...state.cases, kase] };
        persist();
        return kase;
    }

    /** What the press leads to, as the answer to it. In turn, so of two officials the second one finds what the first one did. */
    async function decide(i, kase, action) {
        const { userId } = kase;
        await runOf(kase).muting;                                               // or the mute could arrive after its end
        if (kase.end) return T.text.already(kase.end, i.user.id);
        const target = await guild().members.fetch({ user: userId, force: true }).catch((e) => { if (isNoMember(e)) return null; throw e; });
        if (!target) {
            await look(kase);
            return kase.end ? T.text.gone(kase.end) : T.text.didNotWork({});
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
            if (press.action === 'ban') return await whisper(i, kase.end ? T.text.already(kase.end, i.user.id) : T.askToBan(kase.id, nameOf(kase.userId)));
            // Discord wants an answer within 3 seconds. What was pressed counts without it too.
            const heard = (press.action === 'yes' ? i.deferUpdate() : i.deferReply({ flags: 64 })).catch((e) => console.warn(`⚠️  Trap channel: could not answer a press in time: ${e.message}`));
            // In line before the first `await`, so who pressed first comes first.
            const answer = await runOf(kase).inTurn(() => heard.then(() => decide(i, kase, action))).catch((e) => {
                console.error(`❌ Trap channel: ${action} did not work: ${e.message}`);
                return T.text.didNotWork(e);
            });
            await i.editReply({ content: answer, components: [], allowedMentions: NO_PINGS });
        } catch (e) {
            console.warn(`⚠️  Trap channel: could not answer a press: ${e.message}`);
        }
    }

    // ── Start ───────────────────────────────────────────────────────────────

    async function checkRights() {
        await client.channels.fetch(channelId).catch((e) => console.error(T.text.noChannel(e)));
        const me = guild().members.me;
        const missing = me ? Object.entries(RIGHTS).filter(([right]) => !me.permissions.has(right)).map(([, name]) => name) : [];
        if (missing.length) console.error(T.text.missing(missing));
    }

    /** Once, when the bot is ready. What a restart interrupted goes on, and every open case is looked at. */
    function start() {
        if (!channelId) return console.log(T.text.off());
        console.log(T.text.on(state.cases.filter((k) => !k.end).length));
        checkRights().catch((e) => console.warn(`⚠️  Trap channel: could not check the rights: ${e.message}`));
        const loop = () => tick().catch((e) => console.error(`❌ Trap channel: ${e.message}`)).then(() => later(loop, PACE.tickMs));
        loop();
    }

    return { message, interaction, start, tick };
}

module.exports = { createTrapChannel };
