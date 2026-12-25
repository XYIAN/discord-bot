'use strict';

/**
 * Discord half of what Arch AI could not answer: the list in data/open-questions.json, the post on Mondays and `!questions`.
 * Rules and texts: lib/open-questions.js. Its posts are kept by lib/kept-posts.js, and lib/saved-answers-desk.js passes the presses on.
 *
 * There is one weekly post and one list from `!questions`. A new one takes the place of the old one, so the officials never have two
 * answers to press for the same question. Both follow the list: after 30 days a question is also gone from there.
 */
const Q = require('./open-questions');
const { answerModal } = require('./saved-answers');

function createQuestionDesk({ state: loaded, save, posts, now = Date.now }) {
    let state = Q.isUsable(loaded) ? loaded : Q.emptyState();
    /** On disk first. Without that it did not happen. */
    function commit(next) {
        if (next === state) return true;
        if (!save(next)) return false;
        state = next;
        posts().followAll();
        return true;
    }

    /** Arch AI has answered a question. Nothing about who asked comes in here. */
    function answered(question, answer) {
        if (Q.saysItDoesNotKnow(question, answer)) commit(Q.add(state, question, now()));
    }

    // ── The posts ───────────────────────────────────────────────────────────

    const isWeekly = (post) => post.key.startsWith('w');
    const show = (post) => (post.old || Q.isEmpty(state, post) ? null : { mark: Q.signOf(state, post), payload: Q.render(state, { ...post, weekly: isWeekly(post) }) });
    const isIt = (post, message) => Q.buttonsOn(message).key === post.key;
    /** Those up to now go when the new one is there. */
    function clearOld() {
        const mine = posts().all().filter((p) => p.kind === 'questions' && !p.over && !p.old);
        for (const post of mine) if (mine.some((p) => p !== post && p.messageId && p.at > post.at && isWeekly(p) === isWeekly(post))) posts().set(post.key, { old: true });
        return posts().followAll();
    }
    async function put(post) {
        await posts().add({ kind: 'questions', ...post });
        await clearOld();
    }

    function tick() {
        commit(Q.cleanUp(state, now()));
        if (!state.week) commit({ ...state, week: Q.weekOf(now()) });
        const week = Q.dueWeek(state, now());
        if (!week) return clearOld();
        const ids = Q.open(state).slice(0, Q.LIMITS.post).map((q) => q.id);
        // First the post and then the week. When the bot stops between the two, the same key makes sure that it is one post.
        const work = ids.length ? put({ key: `w${week}`, ids, where: null }) : null;
        commit({ ...state, week });
        return work;
    }

    /** `!questions`, for officials. `!questions remove 7` takes the words of one away at once. */
    async function command(message, argText) {
        const [, id] = /^(?:remove|delete)\s+#?(\d+)$/i.exec(argText.trim()) || [];
        if (id) {
            const q = Q.find(state, Number(id));
            if (!q) return message.reply(Q.text.notThere(id));
            return message.reply(commit(Q.remove(state, q.id)) ? Q.text.removed(q.id) : Q.text.notSaved());
        }
        const ids = Q.open(state).map((q) => q.id);
        if (!ids.length) return message.reply(Q.text.empty());
        return put({ key: `l${now().toString(36)}`, ids: ids.slice(0, Q.LIMITS.post), more: ids.slice(Q.LIMITS.post, Q.LIMITS.post + Q.LIMITS.more), where: message.channel.id, replyTo: message.id });
    }

    // ── What an official presses ────────────────────────────────────────────

    /** The question `id`, or why there is nothing to do with it any more. */
    function waiting(id) {
        const q = Q.find(state, id);
        return !q ? { why: Q.text.gone() } : q.done ? { why: Q.text.alreadyDone(q) } : { q };
    }
    const boxFor = (q) => answerModal(q);
    const setDone = (id, done, answer) => commit(Q.setDone(state, id, done, answer));
    /** The ledger changed. */
    const reopen = (isLost) => commit(Q.reopen(state, isLost));

    function seen(message) {
        const { ids, key } = Q.buttonsOn(message);
        if (ids.length) posts().seen(message, { key, kind: 'questions', ids });
    }

    return {
        answered, tick, command, show, isIt, waiting, boxFor, setDone, reopen, seen,
        state: () => state,
        /** For `!forget`. */
        replace: (next) => commit(next),
    };
}

module.exports = { createQuestionDesk };
