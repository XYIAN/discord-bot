'use strict';

/**
 * Posts of the bot that follow what is saved. Nobody "changes a post": whoever changes the data calls follow(), and every
 * post that shows something else now is written again, also after a restart or when Discord did not answer.
 *
 * A post is { key, kind, ids, where, replyTo, messageId, at, sentAt, shown, over, gone, round }. `where` is its channel, null for "ask the
 * officials". `sentAt` is saved BEFORE Discord is asked, so with it and without `messageId` the post may be there already, and the bot looks
 * for it first. `shown` is emptied in the same way before a post is changed: whatever Discord made of it, it is written again. `round`: how often it was
 * sent anew, see again(). `over`: nothing more is done with it, because it is gone (`gone`) or because Discord does not take a change. `replyTo` is the number of a message by a
 * member. It is only needed to answer it, so it goes as soon as that is done: `!forget` does not look into these files.
 *
 *   show(post)     { mark, payload }: what it has to show. null: it has to go. undefined: nobody can say right now, so it stays as it is.
 *                  `payload` can be (message) => payload, made from what the post says now. null from there: it is fine as it is.
 *   isIt(post, m)  whether this message, as Discord's API returns it, is that post
 *   refused(post)  a post for a channel that Discord does not take, now or for a day
 */
const { idAt } = require('./hero-vote');

const MINUTE_MS = 60 * 1000;
/** After an error a message can still appear some time later. */
const ARRIVES_MS = 2 * MINUTE_MS;
const GIVE_UP_MS = 24 * 60 * MINUTE_MS;

const isGone = (e) => e.code === 10003 || e.code === 10008;
/** Only a 4xx is a no from Discord. After anything else nobody knows. */
const isNo = (e) => e.status >= 400 && e.status < 500;

function createKeptPosts({ client, load, save, show, isIt, refused, toOfficials, officialIds, now = Date.now }) {
    const all = load;
    const find = (key) => all().find((p) => p.key === key);
    const withoutReplyTo = ({ replyTo: _, ...post }) => post;
    const set = (key, change) => save(all().map((p) => {
        if (p.key !== key) return p;
        const next = { ...p, ...change };
        return next.messageId || next.over ? withoutReplyTo(next) : next;
    }));

    // ── One step at a time for each post ────────────────────────────────────

    const busy = new Map();                                        // key -> { again, work }
    const troubles = new Map();                                    // key -> { tries, from, until }

    /** Until this post shows what is saved, or Discord has a problem. Never throws. */
    function follow(key) {
        const running = busy.get(key);
        if (running) { running.again = true; return running.work; }
        const mine = { again: true };
        mine.work = (async () => {
            await null;                                            // so that whoever asks again meanwhile finds this one
            while (mine.again) { mine.again = false; await step(key); }
            troubles.delete(key);
        })().catch((e) => inTrouble(key, e)).finally(() => busy.delete(key));
        busy.set(key, mine);
        return mine.work;
    }

    function inTrouble(key, e) {
        const t = troubles.get(key) || { tries: 0, from: now() };
        t.tries++;
        t.until = now() + Math.min(60, 2 ** (t.tries - 1)) * MINUTE_MS;
        troubles.set(key, t);
        const line = `Post ${key}: ${e.message}`;
        if (now() - t.from >= GIVE_UP_MS) {
            troubles.delete(key);
            const post = find(key);
            console.error(`❌ ${line}. Tried for a day, so that was the last time`);
            set(key, { over: true });
            if (post && !post.messageId) refused(post);
        } else if (t.tries === 3) console.error(`⚠️ ${line}. The bot tries again by itself`);
        else console.warn(`⚠️ ${line}`);
    }

    /** A look at every post that has to be there: after a start, and once a minute. */
    const followAll = () => Promise.all(all().filter((p) => !p.over && !(troubles.has(p.key) && now() < troubles.get(p.key).until) && isBehind(p)).map((p) => follow(p.key)));
    function isBehind(post) {
        const want = show(post);
        return want !== undefined && (!post.messageId || !want || want.mark !== post.shown);
    }

    async function step(key) {
        for (let looked = false; ;) {
            const post = find(key);
            if (!post || post.over) return;
            if (!post.messageId && post.sentAt && !looked) {
                looked = true;
                const sent = await look(post);
                if (sent) set(key, { messageId: sent.id, where: sent.channel_id });
                continue;                                          // what it has to show can be something else by now
            }
            const want = show(post);
            if (want === undefined) return;
            if (post.messageId) {
                if (want && want.mark === post.shown) return;
                await change(post, want);
            } else if (want) await send(post, want);
            else if (post.sentAt && now() - post.sentAt < ARRIVES_MS) throw new Error('it may still appear, and then it has to go');
            else set(key, { over: true });
        }
    }

    /** Our post, when a try to send it got through and only the answer was lost. */
    async function look(post) {
        for (const channelId of post.where ? [post.where] : officialIds()) {
            const query = new URLSearchParams({ after: idAt(post.sentAt - MINUTE_MS), limit: '100' });
            const messages = await client.rest.get(`/channels/${channelId}/messages`, { query }).catch((e) => { if (isNo(e)) return []; throw e; });
            const sent = messages.find((m) => m.author.id === client.user.id && isIt(post, m));
            if (sent) return { channel_id: channelId, ...sent };
        }
        return null;
    }

    async function send(post, { mark, payload }) {
        if (!post.sentAt) set(post.key, { sentAt: now() });
        const body = { ...payload, nonce: `sa-${post.key}${post.round ? `-${post.round}` : ''}`, enforceNonce: true };
        let sent;
        if (post.where) {
            try {
                sent = await (await client.channels.fetch(post.where)).send({ ...body, reply: { messageReference: post.replyTo, failIfNotExists: true } });
            } catch (e) {
                if (!isNo(e)) throw e;
                console.log(`ℹ️ Post ${post.key}: Discord does not take it (${e.message})`);
                set(post.key, { over: true });
                return refused(post);
            }
        } else {
            sent = await toOfficials(body);
            if (!sent) throw new Error('the officials could not be reached');
        }
        set(post.key, { messageId: sent.id, where: sent.channelId || post.where || officialIds()[0], shown: mark });
    }

    async function change(post, want) {
        try {
            const channel = await client.channels.fetch(post.where), { messages } = channel;
            if (channel.archived) await channel.setArchived(false);                 // nothing in a closed thread can be changed
            if (post.shown) set(post.key, { shown: null });
            const payload = want && (typeof want.payload === 'function' ? want.payload(await messages.fetch({ message: post.messageId, force: true })) : want.payload);
            if (!want) await messages.delete(post.messageId);
            else if (payload) await messages.edit(post.messageId, payload);
        } catch (e) {
            if (!isNo(e)) throw e;
            if (!isGone(e)) console.error(`⚠️ Post ${post.key} cannot be ${want ? 'changed' : 'deleted'}: ${e.message}`);
            return set(post.key, { over: true, gone: isGone(e) });
        }
        return set(post.key, want ? { shown: want.mark } : { over: true, gone: true });
    }

    // ── What the desks use ──────────────────────────────────────────────────

    /** A new post. The same key a second time is the same post. Resolves when it is up, or when Discord has a problem. */
    function add(post) {
        if (!find(post.key)) save([...all(), { at: now(), ...post }]);
        return follow(post.key);
    }

    /** A post that is gone has to be there once more, as a new message. */
    function again(post, more) {
        set(post.key, { ...more, over: false, gone: false, messageId: null, sentAt: null, shown: null, round: (post.round || 0) + 1 });
        return follow(post.key);
    }

    /** Somebody pressed a button on this message, so it is there. That can be news: its answer got lost, or it is from before the file was. */
    function seen(message, post) {
        const known = all().find((p) => p.messageId === message.id);
        if (known) { if (known.over) set(known.key, { over: false, gone: false, shown: null }); return; }
        const place = { messageId: message.id, where: message.channelId, over: false, gone: false };
        const lost = all().find((p) => p.kind === post.kind && !p.messageId && String(p.ids) === String(post.ids));
        if (lost) { set(lost.key, place); troubles.delete(lost.key); }
        else save([...all(), { at: message.createdTimestamp ?? now(), shown: null, ...post, key: find(post.key) ? `${post.key}-${message.id}` : post.key, ...place }]);
    }

    return { all, find, set, add, again, seen, follow, followAll };
}

module.exports = { createKeptPosts, isNo, isGone };
