'use strict';

// ── The awards of the year: the command and the post ────────────────────────
// `!yearawards` counts and shows the post, `!yearawards post` posts it, once. Nothing starts by itself, and nobody gets a ping, a
// private message or a role. bot.js checks that it is the owner, in #debug-logs.

const W = require('./year-awards');

const COUNT = '`!yearawards`', POST = '`!yearawards post`';

/**
 * @param {object} deps
 * @param {object|null} deps.state                       as loaded: { year, counted, posted, awards: { [award]: [{ place, id, number }] } }
 * @param {(state: object) => boolean} deps.save         false when the write failed
 * @param {() => Promise<{events: object[], skipped: string[]}>} deps.history
 * @param {() => Promise<Map<string, {name: string, bot: boolean}>>} deps.members   everybody who is here. Throws when Discord does not say
 * @param {(userId: string) => boolean} deps.isOut       the owner, and who was forgotten
 * @param {() => Promise<object>} deps.feed              the channel for the post
 */
function createYearAwards({ state: saved, save, history, tracks, members, isOut, feed, botId, now = Date.now, log = console.log }) {
    let state = saved && saved.year === W.YEAR && saved.awards ? saved : null, busy = false;
    function replace(next) {
        if (!save(next)) return false;
        state = next;
        return true;
    }

    async function count() {
        const { events, skipped } = await history(), here = await members();
        const numbers = W.numbersOf(events, tracks), out = (id) => isOut(id) || !here.has(id) || here.get(id).bot;
        const awards = Object.fromEntries(W.AWARDS.map((a) => [a.id, W.winnersOf(numbers[a.id], a.least, out)]));
        const winners = new Set(Object.values(awards).flat().map((w) => w.id));
        if (!winners.size) return ['❌ Nobody was found, so nothing was saved.'];
        if (!replace({ year: W.YEAR, counted: new Date(now()).toISOString(), posted: null, awards })) return ['❌ I could not save data/year-awards.json, so there is nothing to post.'];
        return [W.postText(awards, (id) => here.get(id).name), `☝️ This is the post, ${Object.values(awards).flat().length} places for ${winners.size} members. Nobody has seen it yet and nobody will be pinged. ${POST} posts it.${skipped.length ? `\n⚠️ Not read: ${skipped.join(', ')}` : ''}`];
    }

    async function post() {
        if (!state) return [`There is nothing to post yet. Count first: ${COUNT}`];
        const channel = await feed(), here = await members();
        if (Object.values(state.awards).flat().some((w) => isOut(w.id) || !here.has(w.id))) return [`❌ One of the winners is not here any more. Count again: ${COUNT}`];
        // After a lost answer it can be there already.
        const there = [...(await channel.messages.fetch({ limit: 100 })).values()].find((m) => m.author?.id === botId() && m.content.startsWith(W.TITLE));
        const message = there || await channel.send({ content: W.postText(state.awards, (id) => here.get(id).name), allowedMentions: { parse: [] }, nonce: `year-awards-${W.YEAR}`, enforceNonce: true });
        if (!replace({ ...state, posted: message.id })) return [`⚠️ It is posted, but I could not save that. Type ${POST} once more: it does not post twice.`];
        return ['✅ Posted. The winners have their awards in `/badges` now.'];
    }

    async function command(arg) {
        const what = { '': count, post }[arg.trim().toLowerCase()];
        if (!what) return [`${COUNT} counts and shows the post. ${POST} posts it.`];
        if (state?.posted) return ['The awards are posted already, so nothing changes any more.'];
        if (busy) return ['⏳ I am still at it. One moment.'];
        busy = true;
        try { return await what(); } catch (e) {
            log(`❌ Year awards: ${e.message}`);
            return [`❌ That did not work: ${e.message}. ${what === post ? `Try ${POST} again: it does not post twice.` : 'Nothing was saved.'}`];
        } finally { busy = false; }
    }

    return {
        command, replace,
        state: () => state || { awards: {} },
        /** For `/badges`, once the post is there. `hide`: counts that this channel keeps quiet about. */
        linesFor: (userId, { hide = [] } = {}) => (state?.posted ? W.AWARDS : []).filter((a) => !hide.includes(a.stat)).flatMap((a) => (state.awards[a.id] || []).filter((w) => w.id === userId).map((w) => `${W.MEDALS[w.place - 1]} ${a.name}`)),
    };
}

module.exports = { createYearAwards };
