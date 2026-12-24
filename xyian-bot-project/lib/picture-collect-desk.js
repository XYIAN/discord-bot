'use strict';

// ── Pictures from members: the Discord half ─────────────────────────────────
// `!picvote collect`, the button and its pop-up, the messages to the officials and their
// buttons. The rules and every text are in lib/picture-collect.js. Commands and clicks
// come from lib/picture-vote-desk.js, which has the only listener for clicks.
//
// A VOTE NEVER WAITS FOR THIS. There is a queue and a state file of its own, and the vote
// asks only two things: the pictures for `!picvote new`, before its own turn starts, and
// from memory whether a setup still has only picked pictures. That a vote was started is
// found out by looking, once a minute.
//
// SAVED FIRST, like a vote. A picture is in the state before its message goes out, and
// one whose answer got lost is found again by its buttons, never sent twice. The file is
// not on our disk: until that message is there, a restart loses it, and then it was no try.
//
// CHORES are messages of ours that have to say something else or go away. Each one is
// saved together with what makes it necessary, and tried until it is done:
//   { id, guildId, channelId, messageId, since, at, show }
//     id: of the collection or the picture it is about. Without messageId it is looked for, sent after `since`
//     show: the new message. Without it the old one is deleted

const { idAt } = require('./hero-vote');
const P = require('./picture-vote');
const C = require('./picture-collect');

/** After this a chore is given up, with a line that asks for a hand. */
const CHORE_MS = 7 * 24 * 60 * 60 * 1000;
const PANELS_KEPT = 20;

/** Discord's "Unknown Channel" and "Unknown Message": deleted. */
const isGone = (e) => e.code === 10003 || e.code === 10008;
/** A channel without anything of ours to find: deleted, or closed to the bot. */
const isNoPlace = (e) => e.code === 10003 || e.code === 50001;
/** Discord understood and refused, so nothing was posted. After any other error that is not known. */
const isNo = (e) => e.status >= 400 && e.status < 500;

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {string} deps.channelId                  where the button goes
 * @param {() => (string|null)[]} deps.officialIds where the pictures go: the first channel, or the next one if Discord says no to it
 * @param {object} deps.state                      as loaded: { collection, chores }
 * @param {(state: object) => boolean} deps.save   false when the write failed
 * @param {(text: string, options?: { act?: boolean }) => Promise<*>} deps.report   one line for the log; `act`: an official has to do something
 * @param {(attachment: object) => Promise<Buffer>} deps.download
 * @param {(interaction: object) => boolean} deps.mayPick   the same people who may type `!picvote collect`
 * @param {(id: string) => string|null} deps.voteFrom       the link to the real vote that the panel with this id has started
 * @param {boolean} [deps.web]                     votes get a web page, so members and officials have to read that a picture can be on it
 * @param {() => number} [deps.now]
 */
function createPictureCollect({ client, channelId, officialIds, state, save, report, download, mayPick, voteFrom, web = false, now = Date.now }) {
    if (!state || !Array.isArray(state.chores)) state = C.emptyState();

    /** Memory follows the disk: when the write fails, nothing has happened. */
    function commit(next) {
        if (!save(next)) return false;
        state = next;
        return true;
    }
    const mustCommit = (next) => { if (!commit(next)) throw Object.assign(new Error('could not save data/picture-collect.json'), { notSaved: true }); };
    /** The collection after a change, and what that makes necessary. */
    const change = (collection, ...chores) => mustCommit({ collection, chores: [...state.chores.filter((c) => !chores.some((x) => x.id === c.id)), ...chores] });

    const current = (id) => (state.collection && state.collection.id === id ? state.collection : null);
    const urlOf = (c) => `https://discord.com/channels/${c.guildId}/${c.channelId}${c.messageId ? `/${c.messageId}` : ''}`;
    const places = () => officialIds().filter(Boolean);
    /** The vote that came of it. It has started as soon as this is there, up to a minute before tick() sees it. */
    const voteOf = ({ panels }) => panels.map((p) => voteFrom(p.id)).find(Boolean);
    const tell = (line, options) => Promise.resolve(report(line, options)).catch((e) => console.error(`⚠️  Pictures from members: could not report: ${e.message}`));

    function newId() {
        const c = state.collection, taken = new Set([...(c ? [c.id, ...c.entries.map((e) => e.id)] : []), ...state.chores.map((x) => x.id)]);
        let t = now();
        while (taken.has(t.toString(36))) t++;
        return t.toString(36);
    }

    // Commands, new pictures and officials' buttons take turns, so nothing changes while one of them waits for Discord.
    let turn = Promise.resolve();
    const inTurn = (fn) => { const run = turn.then(fn); turn = run.catch(() => {}); return run; };

    /** Our own message about `id`, sent since `since`: { channelId, messageId } or null. */
    async function find(id, since, channelIds) {
        for (const where of channelIds) {
            const query = new URLSearchParams({ after: idAt(since - 60000), limit: '100' });
            const messages = await client.rest.get(`/channels/${where}/messages`, { query }).catch((e) => { if (isNoPlace(e)) return []; throw e; });
            const there = messages.find((m) => m.author.id === client.user.id && C.isAbout(m, id));
            if (there) return { channelId: where, messageId: there.id };
        }
        return null;
    }

    /** To the first channel that takes it. */
    async function sendTo([where, ...others], payload, id) {
        try {
            const sent = await (await client.channels.fetch(where)).send({ ...payload, nonce: `pc-${id}`, enforceNonce: true });
            return { channelId: where, messageId: sent.id };
        } catch (e) {
            if (!isNo(e) || !others.length) throw e;
            return sendTo(others, payload, id);
        }
    }
    /** The same, and when the answer gets lost, a look whether it is there. Throws `unknown` when that cannot be found out either. */
    async function post(channelIds, payload, id, since) {
        try { return await sendTo(channelIds, payload, id); }
        catch (e) {
            const there = isNo(e) ? null : await find(id, since, channelIds).catch(() => { throw Object.assign(e, { unknown: true }); });
            if (there) return there;
            throw e;
        }
    }

    // ── Chores ──────────────────────────────────────────────────────────────

    const about = ({ id, channelId: where = null, messageId = null, at, startedAt }, show) => ({ id, guildId: state.collection.guildId, channelId: where, messageId, since: at || startedAt, at: now(), ...(show ? { show } : {}) });

    async function doChore({ id, since, show, ...known }) {
        const { channelId: where, messageId } = known.messageId ? known : await find(id, since, known.channelId ? [known.channelId] : places()) || {};
        if (!messageId) return;
        const { messages } = await client.channels.fetch(where);
        await (show ? messages.edit(messageId, show) : messages.delete(messageId));
    }

    /** Per chore: { tries, retryAt }. Only in memory: after a restart each one gets a try at once. */
    const pauses = new WeakMap();
    let busy = false;
    /** Everything that is due, one after the other. Never throws, and nobody waits for it. */
    async function runChores() {
        if (busy) return;
        busy = true;
        try {
            for (;;) {
                const chore = state.chores.find((c) => now() >= (pauses.get(c) || { retryAt: 0 }).retryAt);
                if (!chore) return;
                const { tries } = pauses.get(chore) || { tries: 0 };
                // First, so that a failed save below does not mean the same thing again right away.
                pauses.set(chore, { tries: tries + 1, retryAt: now() + Math.min(60, 2 ** tries) * 60000 });
                const over = tries > 0 && now() - chore.at >= CHORE_MS;
                try {
                    if (!over) await doChore(chore).catch((e) => { if (!isGone(e)) throw e; });
                    mustCommit({ ...state, chores: state.chores.filter((c) => c !== chore) });
                    if (over) await tell(C.text.log.stuck(chore), { act: true });
                } catch (e) {
                    console.warn(`⚠️  Pictures from members: a message could not be ${chore.show ? 'changed' : 'deleted'} (will retry): ${e.message}`);
                }
            }
        } catch (e) {
            console.warn(`⚠️  Pictures from members: old messages stay as they are: ${e.message}`);
        } finally {
            busy = false;
        }
    }

    // ── The collection ──────────────────────────────────────────────────────

    /** Saved without a message id: the bot stopped while posting, or Discord's answer got lost. False when it is not there. */
    async function settle(collection) {
        const there = await find(collection.id, collection.startedAt, [collection.channelId]);
        if (there) change({ ...state.collection, ...there });
        else change(null, ...leftovers());
        return Boolean(there);
    }

    async function start(message, { question, days }) {
        const channel = await client.channels.fetch(channelId);
        const fresh = C.create({ id: newId(), question, days, guildId: channel.guildId || message.guildId, channelId, by: message.author.id, now: now() });
        change(fresh, ...leftovers());
        let there;
        try { there = await post([channelId], C.post(fresh, { now: now(), web }), fresh.id, fresh.startedAt); }
        catch (e) {
            if (!e.unknown) change(null);                                       // otherwise tick() looks again
            throw e;
        }
        change({ ...state.collection, ...there });
        await tell(C.text.log.open(state.collection));
        return C.text.started(state.collection, urlOf(state.collection), places()[0]);
    }

    /** What is still with the officials has to go with the collection, and with it who sent what. */
    const leftovers = () => (state.collection ? state.collection.entries.map((e) => about(e)) : []);

    /** `by`: who ended it early. */
    async function close(by) {
        const collection = { ...state.collection, closedAt: now() };
        change(collection, about(collection, C.post(collection, { now: now() })));
        await tell(C.text.log.closed(collection, places()[0], by), { act: !by && collection.entries.length > 0 });
    }

    /** The end of it. `last`: what becomes of its post, if that has to change once more. */
    const forget = (...last) => change(null, ...leftovers(), ...last);

    let broken = null;
    /** Call every minute: it costs nothing unless something is due. Never throws. */
    function tick() {
        runChores();
        return inTurn(lookAfter).then(() => { broken = null; }, (e) => {
            if (broken !== e.message) console.warn(`⚠️  Pictures from members (will retry): ${e.message}`);
            broken = e.message;                                                 // once, not every minute
        }).then(() => { runChores(); });
    }

    async function lookAfter() {
        const lost = state.collection;
        if (!lost) return;
        if (!lost.messageId && !await settle(lost)) return void await tell(C.text.log.lost(lost), { act: true });
        for (const { id, at } of state.collection.entries.filter((e) => !e.messageId)) {
            const there = await find(id, at, places());
            if (there) arrive(id, there);
            else change(C.lost(state.collection, id));
        }
        const { collection } = state, { closedAt, closesAt } = collection, vote = voteOf(collection);
        if (vote) return forget(about(collection, C.post(collection, { now: now(), vote })));
        if (!closedAt && now() >= closesAt) await close();
        else if (closedAt && now() - closedAt >= C.KEEP.ms) forget();
    }

    // ── Commands ────────────────────────────────────────────────────────────

    async function collect(message, rest) {
        if (state.collection && !state.collection.messageId) await settle(state.collection);
        // What tick() would do within the next minute: a collection that is over must not be taken for a running one, or be forgotten with its button still there.
        await lookAfter();
        const word = rest.trim().toLowerCase().replace(/\s+real$/, ''), { collection } = state;      // `real` as in `!picvote close real`
        const running = collection && !collection.closedAt ? collection : null;
        if (word === 'close') {
            if (!running) return collection ? C.text.ended(collection, places()[0]) : C.text.none();
            await close(message.author.id);
            return C.text.ended(state.collection, places()[0]);
        }
        if (word === 'drop') {
            if (!collection) return C.text.none();
            if (running) return C.text.stillOpen();
            // Without a picture nobody misses the post. That also takes back one that was a mistake.
            forget(...(C.people(collection) ? [] : [about(collection)]));
            await tell(C.text.log.dropped(collection, message.author.id));
            return C.text.dropped(collection);
        }
        if (running) return C.text.already(running, urlOf(running), places()[0]);
        if (!word) return collection ? C.text.ended(collection, places()[0]) : C.text.usage();
        const asked = C.parse(rest);
        if (!asked.ok) return C.text.parse[asked.reason]();
        return collection && collection.entries.length ? C.text.leftOver(collection, places()[0]) : start(message, asked);
    }

    /** The answer to `!picvote collect <rest>`. Never throws. */
    async function command(message, rest) {
        try { return await inTurn(() => collect(message, rest)); }
        catch (e) {
            console.error(`❌ !picvote collect failed: ${e.message}`);
            return C.text.failed(e);
        } finally {
            runChores();
        }
    }

    /** The answer to `!picvote`, with a line about the pictures. As it was when there is nothing to say, or anything goes wrong. */
    function withLine(answer) {
        try {
            const c = state.collection;
            if (!c || !c.messageId || !C.isOpen(c, now()) || voteOf(c)) return answer;
            const line = C.text.line(c, urlOf(c));
            if (typeof answer === 'string') return `${answer}\n\n${line}`;
            if (answer.embeds) return { ...answer, embeds: answer.embeds.map((e, i) => (i ? e : { ...e, description: `${e.description}\n\n${line}` })) };
            return { ...answer, components: [...answer.components, { type: 10, content: line }] };
        } catch (e) {
            console.warn(`⚠️  Pictures from members: nothing about them under !picvote: ${e.message}`);
            return answer;
        }
    }

    // ── For `!picvote new` ──────────────────────────────────────────────────

    /** The picked pictures, from the messages the officials saw: { files } or { missing }, the ones that cannot be used. */
    async function pictures(picks) {
        const missing = [];
        const files = await Promise.all(picks.map(async (entry, i) => {
            const message = await client.rest.get(`/channels/${entry.channelId}/messages/${entry.messageId}`).catch((e) => { if (isGone(e)) return null; throw e; });
            const media = message && C.pictureOn(message);
            if (!media || C.isFlagged(message)) return void missing.push(entry);
            return { attachment: await download(media), name: `${i + 1}.${entry.file.split('.').pop()}` };
        }));
        return missing.length ? { missing } : { files };
    }

    /**
     * What `!picvote new` sets up when nothing is attached to it: { ok, question, choices, days, files, images, fromMembers, used }, or { error },
     * or null when that is no business of ours. `used(id)` has to be called with the id of the panel. Never throws.
     */
    async function forPanel(argText, attached) {
        try {
            const { collection } = state;
            if (!collection || (await attached()).length) return null;
            const picks = C.picks(collection), [office] = places();
            if (!picks.length) return collection.entries.length ? { error: `${P.text.noPictures('new')}\n${C.text.nonePicked(collection, office)}` } : null;
            if (argText.trim()) return { error: `${P.text.noPictures('new')}\n${C.text.withoutWords(collection)}` };
            if (picks.length < P.LIMITS.minChoices) return { error: C.text.onlyOne(picks, office) };
            const { files, missing } = await pictures(picks);
            if (missing) {
                await inTurn(() => { if (current(collection.id)) change(missing.reduce((c, e) => C.without(c, e.id), state.collection), ...missing.map((e) => about(e))); });
                runChores();
                return { error: C.text.missing(missing.map((e) => e.name)) };
            }
            return {
                ok: true, question: collection.question, choices: picks.map((e) => e.name), days: P.LIMITS.days, files, images: files.map((f) => f.name), fromMembers: true, ...(web && picks.every((e) => e.web) ? { told: true } : {}),
                used: (id) => {
                    const c = current(collection.id);
                    if (c && !commit({ ...state, collection: { ...c, panels: [...c.panels, { id, entries: picks.map((e) => e.id) }].slice(-PANELS_KEPT) } })) console.warn('⚠️  Pictures from members: the bot will not notice when their vote starts');
                },
            };
        } catch (e) {
            console.error(`❌ !picvote new with pictures from members failed: ${e.message}`);
            return { error: P.text.failed(e) };
        }
    }

    /**
     * Why the panel with this id must not start a vote, or null. It has copies of its pictures, and one that was refused after it was opened must
     * not get into the vote that way. Only a look into memory, so a vote waits for nothing. Never throws.
     */
    function outdated(panelId) {
        try {
            const { entries } = state.collection.panels.find((p) => p.id === panelId), picked = C.picks(state.collection).map((e) => e.id);
            return entries.every((id) => picked.includes(id)) ? null : C.text.outdated();
        } catch {
            return null;                                                        // the collection is over, or it knows nothing about that panel
        }
    }

    // ── Sending one in ──────────────────────────────────────────────────────

    /** Why this person cannot send one in now, or null. */
    function closedFor(userId, id) {
        const collection = current(id);
        return !collection || voteOf(collection) ? C.text.over() : C.closedTo(collection, userId, now());
    }

    /** An answer only that person sees. */
    const whisper = (i, content) => {
        const answer = { content, allowedMentions: P.NO_PINGS };
        return i.replied ? i.followUp({ ...answer, flags: 64 }) : i.deferred ? i.editReply(answer) : i.reply({ ...answer, flags: 64 });
    };

    /** Whose picture is on its way: one at a time for each member. */
    const sending = new Set();

    /** The pop-up was sent. Its file is only there for a while, so it is copied right now. */
    async function take(i, id, told) {
        const userId = i.user.id, name = C.cleanName(i.fields.getTextInputValue('name'));
        /** Why it cannot go on, as things are now. Asked again after every wait. */
        const refusal = () => {
            const closed = closedFor(userId, id);
            if (closed) return closed;
            const wrong = (i.fields.getCheckboxGroup('mine') || []).includes('yes') ? C.wrongName(current(id), userId, name) : C.text.notTicked();
            return wrong && C.text.refused(wrong);
        };
        const no = refusal();
        if (no) return whisper(i, no);
        if (sending.has(userId)) return whisper(i, C.text.stillSending());
        const file = [...(i.fields.getUploadedFiles('picture') || new Map()).values()][0];
        if (!file) return whisper(i, C.text.refused(C.text.noFile()));
        if (file.size > C.LIMITS.bytes) return whisper(i, C.text.refused(C.text.picture.big(file.size)));
        sending.add(userId);
        try {
            await i.deferReply({ flags: 64 });
            const picture = await download(file).then(C.checkPicture, (e) => {
                console.warn(`⚠️  Pictures from members: a picture did not come through: ${e.message}`);
                return { why: C.text.picture.lost() };
            });
            const answer = picture.why ? C.text.refused(picture.why) : await inTurn(() => refusal() || pass(userId, name, picture, told)).catch((e) => {
                console.error(`❌ Pictures from members: one could not be taken: ${e.message}`);
                return C.text.notSent();
            });
            await whisper(i, answer);
        } finally {
            sending.delete(userId);
        }
    }

    /** On to the officials. Runs in turn. Returns the answer for the member. */
    async function pass(by, name, { type, data }, told) {
        const { entry, collection } = C.handIn(state.collection, { id: newId(), by, name, type, now: now(), web: told });
        change(collection);
        try {
            arrive(entry.id, await post(places(), { ...C.review(collection, entry, { web }), files: [{ attachment: data, name: entry.file }] }, entry.id, entry.at));
        } catch (e) {
            console.error(`❌ Pictures from members: one did not get to the officials: ${e.message}`);
            // Discord said no, or it is not there: then it was no try. When that is not known, tick() looks again.
            if (!e.unknown && !e.notSaved) change(C.lost(state.collection, entry.id));
            return C.text.notSent();
        }
        return C.text.thanks(state.collection, by, name);
    }

    /** It is there, so the member's earlier one goes. */
    function arrive(id, there) {
        const { collection, old } = C.arrived(state.collection, id, there);
        change(collection, ...old.map((e) => about(e)));
        runChores();
    }

    // ── The officials' buttons ──────────────────────────────────────────────

    const decide = {
        async pick(entry) {
            const { collection } = state;
            if (entry.picked) return { entry, answer: C.text.picked(collection, entry) };
            if (C.picks(collection).length >= C.LIMITS.picks) return { answer: C.text.full() };
            // Fresh, because Discord's scan can take longer than the message.
            const message = await client.rest.get(`/channels/${entry.channelId}/messages/${entry.messageId}`).catch((e) => {
                console.warn(`⚠️  Pictures from members: a picture could not be checked: ${e.message}`);
                return null;
            });
            if (!message) return { answer: C.text.notChecked() };
            if (C.isFlagged(message)) return { answer: C.text.flagged() };
            return { collection: C.pick(state.collection, entry.id), say: C.text.picked };
        },
        out: ({ id }) => ({ collection: C.takeOut(state.collection, id), say: C.text.out }),
        no: (entry, i) => ({ collection: C.without(state.collection, entry.id), say: (_, e) => C.text.refusedOne(e), line: C.text.log.refused(state.collection, entry, i.user.id) }),
    };

    /** Runs in turn. Returns the answer. */
    async function press(i, id, what) {
        const known = state.collection && state.collection.entries.find((e) => e.id === id);
        if (!known) return C.text.gone();
        // Here is the message, also when Discord's answer to it got lost.
        const entry = { ...known, channelId: i.channelId, messageId: i.message.id };
        if (!known.messageId) arrive(id, entry);
        const done = await decide[what](entry, i);
        const collection = done.collection || state.collection, after = collection.entries.find((e) => e.id === id);
        // The message is drawn again also when nothing changed: whoever pressed may have seen an old button.
        if (done.collection || done.entry) change(collection, about(after || entry, after && C.review(collection, after, { web })));
        runChores();
        if (done.line) await tell(done.line);
        return done.answer || done.say(collection, entry);
    }

    /** For every click whose id starts with `pc:`. Never throws. */
    async function interaction(i) {
        try {
            const [, id, what] = /^pc:([a-z0-9]+):(send|sent|told|pick|out|no)$/.exec(i.customId) || [];
            if (what === 'send' && i.isButton()) {
                const no = closedFor(i.user.id, id);
                return await (no ? whisper(i, no) : i.showModal(C.modal(current(id), { web })));
            }
            if ((what === 'sent' || what === 'told') && i.isModalSubmit()) return await take(i, id, what === 'told');
            if (!Object.hasOwn(decide, what) || !i.isButton()) return;
            if (!mayPick(i)) return await whisper(i, C.text.onlyOfficials());
            await i.deferUpdate().catch((e) => console.warn(`⚠️  Pictures from members: could not answer a click: ${e.message}`));   // it counts without that too
            const answer = await inTurn(() => press(i, id, what)).catch((e) => {
                console.error(`❌ Pictures from members: a button did not work: ${e.message}`);
                return e.notSaved ? C.text.notSaved() : C.text.failed(e);
            });
            await i.followUp({ content: answer, flags: 64, allowedMentions: P.NO_PINGS });
        } catch (e) {
            console.error(`⚠️  Pictures from members: could not answer a click: ${e.message}`);     // what was saved still counts
        }
    }

    /** For `!forget`. In turn, so that a picture on its way has arrived or is lost by then. Throws when it could not be saved. */
    async function removeMember(userId) {
        await inTurn(() => {
            const { collection } = state;
            if (collection && JSON.stringify(collection).includes(`"${userId}"`)) change(C.withoutMember(collection, userId), ...collection.entries.filter((e) => e.by === userId).map((e) => about(e)));
        });
        runChores();
    }

    return { tick, command, interaction, withLine, forPanel, outdated, removeMember, state: () => state, replace: commit };
}

module.exports = { createPictureCollect };
