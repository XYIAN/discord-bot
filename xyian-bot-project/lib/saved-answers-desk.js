'use strict';

/**
 * Discord half of suggestions by one tap: "Save for Arch AI" under "Apps", the message to the author, and the buttons of the
 * officials under every new suggestion. Rules and texts: lib/saved-answers.js. What Arch AI could not answer is in
 * lib/open-questions-desk.js, and comes through here because its buttons start with `sa:` too.
 *
 * THE LEDGER IS THE TRUTH (data/suggestions.json), and the posts follow it, see lib/kept-posts.js. Every save of the ledger
 * ends in changed(), so it does not matter whether a button, a command, the author or `!forget` changed it. For the
 * same reason two officials who press at once get one outcome: what decides reads the ledger and saves it without waiting in between.
 *
 * A SAVED MESSAGE IS FIRST TOLD TO ITS AUTHOR, and only then shown to the officials. When Discord does not take the message
 * to the author, nothing is saved.
 */
const S = require('./saved-answers');
const { createKeptPosts, isGone } = require('./kept-posts');
const { createQuestionDesk } = require('./open-questions-desk');
const { whisper } = require('./app-commands');

/** So many posts that cannot change any more are still known, for `!forget`: with a name on them that goes, they are written again. */
const KEPT_POSTS = 300;

function createSavedAnswers({
    client, state: loaded, save, questions: questionFile, ledger, server, officialIds, toOfficials,
    access, roleName, askChannelId, limit, countOne, isOpen, isHere, isForgotten, categories, mayDecide, deny, approve, edit, reject, takeOut, factOf, now = Date.now,
}) {
    // ── The ledger ──────────────────────────────────────────────────────────

    /** Read once a minute, and after every save: more than a hundred posts look into it. Whoever changes it reads it again. */
    let read = null;
    const records = () => (read ??= ledger.load());
    const record = (ref) => S.byRef(records(), ref);
    const stamp = () => new Date(now()).toISOString();

    /** `since` is when this file was made. Older suggestions were told to the officials already, without buttons. */
    let state = loaded && Array.isArray(loaded.posts) ? loaded : { since: now(), posts: [] };
    /** Memory is what counts here. If the file cannot be written, the post still has to go out, and a restart finds it again. */
    const savePosts = (all) => { state = { ...state, posts: all }; save(state); };

    // ── The posts ───────────────────────────────────────────────────────────
    // kind 'note' is the one under the message, 'review' the one to the officials, 'questions' is not ours. `ids` are S.refOf() of
    // the suggestions, never only their numbers: those are used again when an older copy of the ledger is put back.

    const KINDS = {
        note: {
            show({ ids: [ref] }) { const r = record(ref); return r && of(S.note(r), [r]); },
            isIt: (post, m) => String(S.idsOn(m, 'out')) === String(post.ids),
        },
        review: {
            show({ ids, messageId }) {
                const all = ids.map(record);
                if (all.includes(null) && messageId) return outdated(ids, all);
                if (all.includes(null)) return null;
                if (all.includes(undefined)) return undefined;                                  // not in the ledger: something is wrong with that, not with the post
                if (all.some((r) => S.isWaiting(r) && !isTold(r))) return undefined;             // first its author, see catchUp()
                if (!messageId && !all.some(S.isWaiting)) return null;                          // somebody was faster with a command: there is nothing to ask any more
                return of(S.review(all, server()), all);
            },
            isIt: (post, m) => S.idsOn(m, 'add', 'undo').some((id) => post.ids.includes(id)),
        },
    };
    const of = (payload, about) => payload && { mark: S.markOf(about), payload };
    function outdated(refs, all) {
        const there = all.filter(Boolean), lost = refs.filter((_, n) => !all[n]).map((ref) => parseInt(ref, 10));
        return { mark: `without ${lost} ${S.markOf(there)}`, payload: (message) => S.outdated(message, lost, there) };
    }

    const posts = createKeptPosts({
        client, load: () => state.posts, save: savePosts, toOfficials, officialIds, now,
        show: (post) => (post.kind === 'questions' ? questions.show(post) : KINDS[post.kind].show(post)),
        isIt: (post, m) => (post.kind === 'questions' ? questions.isIt(post, m) : KINDS[post.kind].isIt(post, m)),
        refused: (post) => { if (post.kind === 'note' && !post.round) takeOff(post.ids[0]); },
    });
    const questions = createQuestionDesk({ ...questionFile, posts: () => posts, now });

    /** The author could not be told. */
    function takeOff(ref) {
        const all = ledger.load(), r = S.byRef(all, ref);
        if (r && S.isWaiting(r)) ledger.save(all.map((x) => (x === r ? S.undone(r) : x)));
    }

    const hasPost = (kind, r) => state.posts.find((p) => p.kind === kind && p.ids.includes(S.refOf(r)));
    /**
     * Does the author know of it? One without a post at all is from before this file. Whoever had a message once and cannot be sent another
     * one (`over` without `gone`) knows: only a suggestion nobody was ever told about is dropped, see `refused`.
     */
    const isTold = (r) => { const note = r.source === 'message' && hasPost('note', r); return !note || (!note.out && !note.gone && Boolean(note.messageId || note.over)); };
    /** One post to the officials about these suggestions. Resolves when it is up, or when Discord has a problem: then the bot tries again by itself. */
    function ask(about, more = {}) {
        const ids = about.map(S.refOf);
        return posts.add({ key: `r${ids[0]}`, kind: 'review', ids, where: null, ...more });
    }
    const placeOf = (r) => { const [where, replyTo] = r.saved_from.split('/'); return { where, replyTo }; };
    function tellAuthor(r, more = {}) {
        const ref = S.refOf(r);
        return posts.add({ key: `n${ref}`, kind: 'note', ids: [ref], ...placeOf(r), ...more });
    }

    /**
     * What the bot had begun when it stopped: a suggestion without its post. It looks for that first, from when it was saved.
     * And what waits again because an older copy of the ledger was put back: whoever took theirs back does not have to do it twice
     * (`out` on the post, without saying who), and whoever has no message with the button any more gets a new one before the officials do.
     */
    function catchUp() {
        // Its fact is in already: the bot was stopped between the two saves, or an older ledger was put back over the yes. Not when another one
        // on the list brought the same words: nobody gets the credit twice.
        const waits = (r) => r && S.isWaiting(r), isCounted = (r) => records().some((x) => x && x.status === 'approved' && x.userId === r.userId && x.text === r.text);
        for (const r of records().filter(waits)) {
            const locator = factOf(r);
            if (locator && !isCounted(r)) ledger.save(ledger.load().map((x) => (waits(x) && S.refOf(x) === S.refOf(r) ? { ...x, status: 'approved', approved_locator: locator, reviewed_at: stamp() } : x)));
        }
        for (const r of records()) {
            const sentAt = Date.parse((r && r.at) || '');
            if (!r || !S.isWaiting(r) || !(sentAt >= state.since)) continue;
            const note = r.source === 'message' && r.saved_from ? hasPost('note', r) : {};
            if (!note) tellAuthor(r, { sentAt });
            else if (note.out) ledger.save(ledger.load().map((x) => (x && S.refOf(x) === S.refOf(r) ? S.takenBack(x, { by: null, at: stamp() }) : x)));
            else if (note.gone) posts.again(note, placeOf(r));
            else if (isTold(r) || !hasPost('note', r)) {
                const review = hasPost('review', r);
                if (!review) ask([r], { sentAt });
                else if (review.gone) posts.again(review, { where: null });
            }
        }
    }

    /** Posts that nobody needs any more. One about a suggestion that still waits is always needed. */
    function forgetPosts() {
        const isOver = (p) => p.ids.every((ref) => { const r = record(ref); return r === null || (r && !S.isWaiting(r)); });
        const over = state.posts.filter((p) => p.kind !== 'questions' && isOver(p)), old = new Set(over.slice(0, Math.max(0, over.length - KEPT_POSTS)));
        const kept = state.posts.filter((p) => !old.has(p) && !(p.kind === 'questions' && p.over));
        if (kept.length < state.posts.length) savePosts(kept);
    }

    /** Turned down, deleted, or not in an older ledger that was put back. */
    const isLost = (ref) => { const r = record(ref); return !r || r.status === 'rejected'; };
    /** The ledger was saved. What was taken back stays that way when an older ledger is put back, whichever way it was done (catchUp). */
    function changed() {
        read = null;
        for (const r of records()) {
            const note = r && r.withdrawn && hasPost('note', r);
            if (note && !note.out) posts.set(note.key, { out: true });
        }
        return posts.followAll();
    }
    function tick() {
        read = null;                                               // a backup can have been put back
        if (!loaded && !state.posts.length) save(state);           // `since` has to be the one of the very first start
        catchUp();
        questions.reopen(isLost);
        questions.tick();
        const work = posts.followAll();
        forgetPosts();
        return work;
    }

    // ── "Save for Arch AI" ──────────────────────────────────────────────────

    /** Only of a channel that everybody can see: what goes on the list is read in public later. */
    function channelName(id) {
        const channel = client.channels.cache.get(id);
        return channel && isOpen(channel) ? channel.name : null;
    }
    /** Why this member cannot save this message, or null. */
    function refusal(member, message) {
        if (!access(member)) return S.text.needsRole(askChannelId, roleName);
        const problem = S.problemWith(message);
        if (problem) return S.text.problems[problem]();
        if (!message.channel || !isOpen(message.channel)) return S.text.problems.notPublic();
        // It does not say why: that somebody asked the bot to forget them is nobody else's business.
        if (isForgotten(message.author.id)) return S.text.problems.cannot();
        const before = records().find((r) => r && S.isFrom(r, message.channelId, message.id));
        if (before) return S.text.already(before);
        const allowed = limit(member.id);
        return allowed.ok ? null : S.text.wait(allowed.reason);
    }

    const command = {
        data: { type: 3, name: S.COMMAND },
        run(i) {
            const why = refusal(i.member, i.targetMessage);
            return why ? i.reply(whisper(why)) : i.showModal(S.saveModal(i.targetMessage, channelName));
        },
    };

    async function saveMessage(i, channelId, messageId) {
        const typed = i.fields.getTextInputValue('text');
        const lost = (why) => i.editReply({ content: why + S.text.keep(typed), allowedMentions: { parse: [] } });
        await i.deferReply({ flags: 64 });
        // Again, and not from memory: it can be changed or deleted since the text box was opened.
        const message = await client.channels.fetch(channelId).then((c) => c.messages.fetch({ message: messageId, force: true })).catch((e) => { if (isGone(e)) return null; throw e; });
        if (!message) return lost(S.text.problems.gone());
        // Whoever left would never see that it was saved, and could not say no.
        if (!await isHere(message.author.id)) return lost(S.text.problems.left());
        // From here to the save nothing waits, so two people cannot both save it.
        read = null;
        const why = refusal(i.member, message);
        if (why) return lost(why);
        const words = S.compose(i.fields.getTextInputValue('question'), typed, channelName);
        if (words.length < S.LIMITS.least) return lost(S.text.tooShort());
        const all = ledger.load();
        const r = { id: ledger.nextId(all), ...S.fromMessage({ message, words, original: S.cleanWords(message.content, channelName), saver: isForgotten(i.user.id) ? null : i.user, asked: S.cleanWords(typed, channelName) === S.cleanWords(message.content, channelName), at: stamp() }) };
        if (!ledger.save([...all, r])) return lost(S.text.notSaved());
        countOne(i.user.id);
        await tellAuthor(r);
        const after = record(S.refOf(r)) || r;
        if (S.isUndone(after)) return lost(S.text.noNote());
        if (!S.isWaiting(after)) return i.editReply({ content: S.text.notUsed() });      // the author was faster
        await i.editReply({ content: S.text.saved(r), allowedMentions: { parse: [] } });
        return catchUp();
    }

    /** "Please don't use it" */
    async function takeBack(i, ref) {
        const r = S.byRef(ledger.load(), ref);
        const known = () => posts.seen(i.message, { key: `n${ref}`, kind: 'note', ids: [ref] });
        if (!r) { known(); changed(); return i.reply(whisper(S.text.unknown())); }
        const own = i.user.id === r.userId;
        if (!own && !mayDecide(i.member)) return i.reply(whisper(S.text.onlyAuthor()));
        known();
        if (!S.isWaiting(r)) {
            changed();
            return i.reply(whisper(r.status === 'approved' ? S.text.tooLateToTakeBack() : S.text.notUsed()));
        }
        const all = ledger.load();
        if (!ledger.save(all.map((x) => (x && x.id === r.id ? S.takenBack(x, { by: i.user, at: stamp() }) : x)))) return i.reply(whisper(S.text.notSaved()));
        return i.reply(whisper(own ? S.text.takenBack() : S.text.takenBackFor()));
    }

    // ── What officials press ────────────────────────────────────────────────

    const AS_COMMAND = { add: 'approve', topic: 'approve', edit: 'edit', words: 'edit', no: 'reject', why: 'reject', undo: 'reject', gone: 'reject', know: 'questions', drop: 'questions', answer: 'questions' };
    const topicIsKnown = (r) => !r.proposed_category || ['custom_facts', 'opinions'].includes(r.proposed_category) || categories().includes(r.proposed_category);

    async function decide(i, ref, what, extra) {
        const r = S.byRef(ledger.load(), ref);
        if (['add', 'edit', 'no', 'undo'].includes(what)) {
            const ids = S.idsOn(i.message, 'add', 'undo');
            posts.seen(i.message, { key: `r${ids[0]}`, kind: 'review', ids });
        }
        const typed = what === 'words' ? i.fields.getTextInputValue('text') : '';
        if (!r) { changed(); return i.reply(whisper(what === 'undo' || what === 'gone' ? S.text.lookYourself() : S.text.unknown() + S.text.keep(typed))); }
        const { id } = r;
        const tooLate = () => { changed(); return whisper(S.text.tooLate(S.byRef(ledger.load(), ref) || r) + S.text.keep(typed)); };
        if (what === 'undo') return i.reply(r.status === 'approved' ? whisper(S.takeOutSure(r)) : tooLate());
        if (what === 'gone') {
            const done = takeOut({ id, by: i.user });
            if (!done.ok) return i.reply(done.gone ? tooLate() : whisper(S.text.notSaved()));
            return i.update({ content: S.text[!done.found ? 'notFound' : done.comesBack ? 'comesBack' : 'takenOut'](), components: [] });
        }
        if (!S.isWaiting(r)) return i.reply(tooLate());

        if (what === 'edit') return i.showModal(S.wordsModal(r));
        if (what === 'no') return i.showModal(S.reasonModal(r));
        if (what === 'add' && !topicIsKnown(r)) return i.reply(whisper({ content: S.text.whichTopic(id), components: S.topicMenus(ref, categories()) }));

        if (what === 'words') {
            const words = typed.trim();
            if (S.versionOf(r) !== extra) return i.reply(whisper(S.text.newerWords() + S.text.keep(words)));
            if (words === r.text) return i.deferUpdate();
            // Discord counts tags, emoji and empty lines too. Nothing to learn is left of those.
            if (S.cleanWords(words, channelName).length < S.LIMITS.least) return i.reply(whisper(S.text.tooShort() + S.text.keep(words)));
            const { ok } = edit({ id, text: words, by: i.user });
            return ok ? i.deferUpdate() : i.reply(whisper(S.text.notSaved() + S.text.keep(words)));
        }
        if (what === 'why') {
            const { ok } = reject({ id, reason: i.fields.getTextInputValue('reason').trim() || S.NO_REASON, by: i.user });
            return ok ? i.deferUpdate() : i.reply(whisper(S.text.notSaved()));
        }
        // 'add' and 'topic'. Discord hears at once that the press was seen, because the rank and the private message take longer. When that
        // answer gets lost, the official is told that it failed, so the press still has to do what it says: the post shows what happened.
        await i.deferUpdate().catch((e) => console.warn(`⚠️ A press on suggestion #${id}: ${e.message}`));
        const done = await approve({ id, category: what === 'topic' ? i.values[0] : null, by: i.user, guild: i.guild });
        if (!done.ok) return i.followUp(done.gone ? tooLate() : whisper(done.error ? `❌ ${done.error}` : S.text.notSaved()));
        return what === 'topic' ? i.editReply({ content: S.text.added(done.locator), components: [] }) : null;
    }

    async function question(i, id, what) {
        if (what !== 'answer') questions.seen(i.message);
        const { q, why } = questions.waiting(id);
        if (what === 'answer') {
            // Also when somebody else was faster, or the question is too old by now: what an official typed must not be lost.
            const typed = i.fields.getTextInputValue('text'), text = S.compose(i.fields.getTextInputValue('question'), typed, channelName);
            if (text.length < S.LIMITS.least) return i.reply(whisper(S.text.tooShort() + S.text.keep(typed)));
            const all = ledger.load();
            const r = { id: ledger.nextId(all), text, by: i.user.username, userId: i.user.id, at: stamp(), status: 'pending', source: 'question' };
            if (!ledger.save([...all, r])) return i.reply(whisper(S.text.notSaved() + S.text.keep(typed)));
            questions.setDone(id, 'answered', S.refOf(r));                  // also a second answer: the question is only open again when all of them are gone
            const asked = ask([r]);
            await i.reply(whisper(S.text.answered()));
            return asked;
        }
        if (why) { posts.followAll(); return i.reply(whisper(why)); }
        if (what === 'know') return i.showModal(questions.boxFor(q));
        return questions.setDone(id, 'dropped') ? i.deferUpdate() : i.reply(whisper(S.text.notSaved()));
    }

    // ── What comes in ───────────────────────────────────────────────────────

    /** `sa:save:<channel>:<message>`, `sa:<suggestion>:<what>:…` (S.refOf) and `sa:q<question>:<what>:<post>`. */
    async function interaction(i) {
        const [, first, what, extra] = i.customId.split(':');
        try {
            if (first === 'save') return await saveMessage(i, what, extra);
            if (what === 'out') return await takeBack(i, first);
            if (!AS_COMMAND[what]) return null;
            if (!mayDecide(i.member)) return await deny(i, AS_COMMAND[what]);
            return await (first.startsWith('q') ? question(i, Number(first.slice(1)), what) : decide(i, first, what, extra));
        } catch (e) {
            console.error(`❌ ${i.customId.split(':').slice(0, 3).join(':')}: ${e.message}`);
            return (i.deferred || i.replied ? i.followUp(whisper(S.text.failed())) : i.reply(whisper(S.text.failed()))).catch(() => null);
        }
    }

    return { command, interaction, ask, changed, tick, questions, posts: () => state.posts };
}

module.exports = { createSavedAnswers };
