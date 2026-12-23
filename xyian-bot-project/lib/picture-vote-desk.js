'use strict';

// ── Picture vote: the Discord half ──────────────────────────────────────────
// `!picvote`, the buttons, the text box and the closing time. The rules and every
// text are in lib/picture-vote.js; bot.js routes commands and clicks here.
//
// A click is checked and saved before the first `await`, so two people clicking
// at the same moment are handled one after the other.
//
// NEVER TWICE. Railway can stop the bot between a send and the save that records
// it. So the vote, and the time its result is about to be sent, are saved first,
// and after a restart the bot looks in the channel before it sends again. Same
// approach as lib/hero-vote.js.

const path = require('path');
const P = require('./picture-vote');
const { idAt } = require('./hero-vote');

const NEEDS = { start: 'admin', test: 'admin', preview: 'admin', close: 'admin', cancel: 'admin', hide: 'moderator' };
const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const PAST_KEPT = 50;
const OTHER_TILE = path.join(__dirname, '..', 'assets', 'picture-vote-other.png');

/** Numbers on the post: soon after the first click, then at most one edit every 5 seconds. Discord allows about one a second. */
const FIRST_EDIT_MS = 1500;
const EDIT_EVERY_MS = 5000;
/** Without clicks, one edit an hour: it is how the bot notices that somebody deleted the post. */
const LOOK_EVERY_MS = 60 * 60 * 1000;

/** Discord's "Unknown Channel" and "Unknown Message": deleted, so asking again will not help. */
const isGone = (e) => e.code === 10003 || e.code === 10008;

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {string} deps.channelId      where real votes go
 * @param {object} deps.state          as loaded: { open, past }
 * @param {(state: object) => boolean} deps.save       false when the write failed
 * @param {(text: string, options?: { act?: boolean }) => Promise<*>} deps.report   one line for the log; `act`: an official has to do something
 * @param {(attachment: object) => Promise<Buffer>} deps.download
 * @param {(channel: object) => boolean} deps.isGeneral
 * @param {() => number} [deps.now]
 * @param {(fn: Function, ms: number) => *} [deps.later]
 */
function createPictureVote({ client, channelId, state, save, report, download, isGeneral, now = Date.now, later = (fn, ms) => setTimeout(fn, ms) }) {
    if (!state || !Array.isArray(state.open) || !Array.isArray(state.past)) state = P.emptyState();

    /** Memory follows the disk: when the write fails, nothing has happened. */
    function commit(next) {
        if (!save(next)) return false;
        state = next;
        return true;
    }
    const mustCommit = (next) => { if (!commit(next)) throw new Error('could not save data/picture-vote.json'); };

    const find = (id) => state.open.find((v) => v.id === id) || null;
    const withVote = (vote) => ({ ...state, open: state.open.map((v) => (v.id === vote.id ? vote : v)) });
    const without = (id) => ({ ...state, open: state.open.filter((v) => v.id !== id) });
    /** Always from the newest state: a click may have come in while we were waiting for Discord. */
    const patch = (id, change) => { mustCommit(withVote({ ...find(id), ...change })); return find(id); };

    const urlOf = (vote) => `https://discord.com/channels/${vote.guildId}/${vote.channelId}${vote.messageId ? `/${vote.messageId}` : ''}`;
    const nameOf = (vote) => `🖼️ **Picture vote${vote.test ? ' (test)' : ''}** — “${vote.question}”`;
    const tell = (line, options) => Promise.resolve(report(line, options)).catch((e) => console.error(`⚠️  Picture vote: could not report: ${e.message}`));

    /** Our own message matching `match`, sent since `since`. */
    async function findSent(vote, since, match) {
        const query = new URLSearchParams({ after: idAt(since - 60000), limit: '100' });
        const messages = await client.rest.get(`/channels/${vote.channelId}/messages`, { query });
        return messages.find((m) => m.author.id === client.user.id && match(m)) || null;
    }

    const send = async (vote, payload, nonce) => (await client.channels.fetch(vote.channelId)).send({ ...payload, nonce, enforceNonce: true });
    const editPost = async (vote, look) => (await client.channels.fetch(vote.channelId)).messages.edit(vote.messageId, P.render(vote, { state: look }));

    // ── The numbers on the post ─────────────────────────────────────────────

    /** Per vote: { dirty, waiting, last, failures, retryAt }. After a restart every open post gets one edit, because the last clicks may not be on it. */
    const edits = new Map(state.open.map((v) => [v.id, { dirty: true }]));
    const editsOf = (id) => { if (!edits.has(id)) edits.set(id, {}); return edits.get(id); };

    function touch(id) {
        const e = editsOf(id);
        e.dirty = true;
        if (e.waiting) return;
        e.waiting = true;
        const wait = Math.max(FIRST_EDIT_MS, (e.last ?? -Infinity) + EDIT_EVERY_MS - now());
        later(async () => {
            e.waiting = false;
            try { if (await refresh(id)) await inTurn(() => endGone(id)); }
            catch (err) { console.warn(`⚠️  Picture vote ${id}: could not update the numbers (tick() will retry): ${err.message}`); }
        }, wait);
    }

    /** True when the post is gone. After any other error the post stays "dirty", so tick() tries again. */
    async function refresh(id) {
        const vote = find(id);
        const e = editsOf(id);
        if (!vote || !vote.messageId || !e.dirty || now() >= vote.closesAt) return false;
        e.dirty = false;
        e.last = now();
        try {
            await editPost(vote, 'open');
            return false;
        } catch (err) {
            if (isGone(err)) return true;
            e.dirty = true;
            throw err;
        }
    }

    // ── Opening and closing ─────────────────────────────────────────────────

    /** The post or its channel was deleted by hand: the vote is over, without a result. */
    async function endGone(id) {
        const vote = find(id);
        if (!vote) return;
        mustCommit(without(id));
        edits.delete(id);
        await tell(`${nameOf(vote)} was deleted, so it ends without a result.`);
    }

    /** Saved without a message id: the bot stopped while posting, or Discord's answer got lost. Is the post there? */
    async function settle(id) {
        const vote = find(id);
        const sent = await findSent(vote, vote.startedAt, (m) => JSON.stringify(m.components || []).includes(`"pv:${id}:other"`))
            // 50001: the bot may no longer look into that channel. A test vote must not stay stuck there.
            .catch((e) => { if (isGone(e) || (vote.test && e.code === 50001)) return null; throw e; });
        if (sent) return patch(id, { messageId: sent.id });
        mustCommit(without(id));
        edits.delete(id);
        return null;
    }

    async function open(vote, files) {
        mustCommit({ ...state, open: [...state.open, vote] });
        try {
            const message = await send(vote, { ...P.render(vote, { state: 'open' }), files }, `pv-${vote.id}`);
            return patch(vote.id, { messageId: message.id });
        } catch (e) {
            // Still unknown after settle() itself fails: tick() asks again.
            const found = find(vote.id) && await settle(vote.id).catch(() => null);
            if (found) return found;
            throw e;
        }
    }

    /** Post the result, once, and move the vote to the past. False when there was nothing left to close. */
    const close = (id) => closeSteps(id).catch(async (e) => {
        if (!isGone(e)) throw e;
        await endGone(id);
        return false;
    });

    const twice = (fn) => fn().catch(fn);

    /**
     * The winner's picture for the result: { files, pictures }. Read from the post, whose links are fresh; the ones
     * from the start of the vote have expired. A result without a picture is better than no result.
     */
    async function winnersOf(vote) {
        const pictures = P.winnerPictures(vote);
        try {
            if (!pictures.length) return { files: [], pictures };
            const post = await client.rest.get(`/channels/${vote.channelId}/messages/${vote.messageId}`);
            const shown = post.components.flatMap((c) => c.components || []).filter((c) => c.type === 12).flatMap((g) => g.items);
            const files = await Promise.all(pictures.map(async ({ name }) => ({ attachment: await twice(() => download(shown[vote.images.indexOf(name)].media)), name })));
            return { files, pictures };
        } catch (e) {
            console.warn(`⚠️  Picture vote ${vote.id}: the result goes out without a picture: ${e.message}`);
            return { files: [], pictures: [] };
        }
    }

    async function closeSteps(id) {
        let vote = find(id);
        const again = Boolean(vote.result);
        // Once the result is on its way, somebody deleting the vote no longer stops it.
        await editPost(vote, 'closed').catch((e) => { if (!isGone(e) || !vote.result) throw e; });
        if (!vote.result || !vote.result.messageId) {
            const found = vote.result ? await findSent(vote, vote.result.triedAt, (m) => P.isResultOf(m, urlOf(vote))) : null;
            let message = found, pictures;
            if (found) {
                pictures = P.winnerPictures(vote).filter((p) => JSON.stringify(found.components).includes(`/${p.name}`));
            } else {
                const winners = await winnersOf(vote);
                pictures = winners.pictures;
                vote = patch(id, { result: { triedAt: now() } });
                const post = (files) => send(vote, { ...P.resultPayload(vote, urlOf(vote), pictures), files }, `pv-${id}-r`);
                message = await post(winners.files).catch((e) => {
                    // A plain no from Discord means nothing was posted, for example without the right to attach files. Then the words go alone.
                    if (!winners.files.length || isGone(e) || !(e.status >= 400 && e.status < 500)) throw e;
                    console.warn(`⚠️  Picture vote ${id}: the result goes out without a picture: ${e.message}`);
                    pictures = [];
                    return post([]);
                });
            }
            vote = patch(id, { result: { ...vote.result, messageId: message.id, pictures } });
        }
        if (again) {
            // The result was public while this vote still counted as open. An idea hidden in between has to go from it too.
            await client.channels.fetch(vote.channelId)
                .then((channel) => channel.messages.edit(vote.result.messageId, P.resultPayload(vote, urlOf(vote), vote.result.pictures)))
                .catch((e) => { if (!isGone(e)) throw e; });
        }
        const done = { ...P.summary(vote, vote.closesAt), url: urlOf(vote), channelId: vote.channelId, resultId: vote.result.messageId, pictures: vote.result.pictures };
        const rest = without(id);
        mustCommit(vote.test ? rest : { ...rest, past: [...state.past, done].slice(-PAST_KEPT) });
        edits.delete(id);
        await tell(`${nameOf(vote)}: closed with ${P.count(done.total)}, result posted in <#${vote.channelId}>.`);
        return true;
    }

    // Commands and the timer must not post at the same moment, so they take turns.
    let turn = Promise.resolve();
    const inTurn = (fn) => { const run = turn.then(fn); turn = run.catch(() => {}); return run; };

    async function step(id) {
        let vote = find(id);
        if (vote && !vote.messageId) {
            const lost = vote;
            vote = await settle(id);
            if (!vote) await tell(`⚠️ ${nameOf(lost)} could not be posted and is dropped. Start it again.`, { act: !lost.test });
        }
        if (!vote) return;
        const e = editsOf(id);
        if (now() - (e.last ?? vote.startedAt) >= LOOK_EVERY_MS) e.dirty = true;
        if (now() >= vote.closesAt) await close(id);
        else if (await refresh(id)) await endGone(id);
    }

    /** Call every minute: it costs nothing unless something is due. Never throws. After an error that vote waits 1 minute, then longer, up to an hour. */
    const tick = () => inTurn(async () => {
        for (const vote of [...state.open]) {
            const e = editsOf(vote.id);
            if (now() < (e.retryAt || 0)) continue;
            try {
                await step(vote.id);
                e.failures = 0;
            } catch (err) {
                e.failures = (e.failures || 0) + 1;
                e.retryAt = now() + Math.min(60, 2 ** (e.failures - 1)) * 60000;
                if (now() < vote.closesAt) e.retryAt = Math.min(e.retryAt, vote.closesAt);     // closing is never late because the numbers failed
                // Errors are copied to #debug-logs, so only the first one is one. The repeats stay in Railway's log.
                console[e.failures === 1 ? 'error' : 'warn'](`❌ Picture vote ${vote.id} failed (will retry): ${err.message}`);
                if (e.failures === 1) await tell(`❌ ${nameOf(vote)} did not go through and is retried until it does: ${err.message}`);
            }
        }
    });

    // ── Commands ────────────────────────────────────────────────────────────

    const reply = (message, payload) => message.reply({ ...(typeof payload === 'string' ? { content: payload } : payload), allowedMentions: { ...P.NO_PINGS, repliedUser: true } });

    /** The pictures of a command: { files, images } or { error }. */
    async function picturesFor(message, choices) {
        let found = [...message.attachments.values()];
        if (!found.length && message.reference) {
            const other = await message.fetchReference().catch(() => null);
            found = other ? [...other.attachments.values()] : [];
        }
        const typeOf = (a) => IMAGE_TYPES[String(a.contentType || '').split(';')[0].trim().toLowerCase()];
        if (!found.length) return { error: P.text.noPictures() };
        if (!found.every(typeOf)) return { error: P.text.pictureType() };
        if (found.length !== 1 && found.length !== choices.length) return { error: P.text.pictureCount(found.length, choices.length) };
        if (found.some((a) => a.size > P.LIMITS.imageBytes)) return { error: P.text.pictureSize() };
        const together = found.reduce((sum, a) => sum + a.size, 0);
        if (together > P.LIMITS.totalBytes) return { error: P.text.totalSize(together) };
        // Discord's links to attachments expire, so the vote carries its own copies.
        const files = await Promise.all(found.map(async (a, i) => ({ attachment: await download(a), name: `${i + 1}.${typeOf(a)}` })));
        return { files, images: files.map((f) => f.name) };
    }

    const newId = () => { let t = now(); while (find(t.toString(36))) t++; return t.toString(36); };

    async function begin(message, argText, mode) {
        const test = mode === 'test';
        if (test && isGeneral(message.channel)) return P.text.notInGeneral();
        const already = mode === 'preview' ? null : state.open.find((v) => v.test === test);
        if (already) return P.text.alreadyOpen(already, urlOf(already));
        const asked = P.parseStart(argText);
        if (!asked.ok) return P.text.parse[asked.reason]();
        const pictures = await picturesFor(message, asked.choices);
        if (pictures.error) return pictures.error;

        const target = mode === 'start' ? await client.channels.fetch(channelId) : message.channel;
        const vote = P.createVote({
            ...asked, id: newId(), images: pictures.images, test, by: message.author.id, now: now(),
            guildId: target.guildId || message.guildId, channelId: target.id || channelId,
        });
        const files = [...pictures.files, ...(vote.tile ? [{ attachment: OTHER_TILE, name: vote.tile }] : [])];
        if (mode === 'preview') return { ...P.render(vote, { state: 'preview' }), files };
        const opened = await open(vote, files);
        if (!test) await tell(`${nameOf(opened)} is open in <#${opened.channelId}> until ${P.stamp(opened.closesAt, 'F')}`);
        return P.text.started(opened, urlOf(opened));
    }

    const real = () => state.open.find((v) => !v.test) || null;
    const testVote = () => state.open.find((v) => v.test) || null;
    const testHere = (message) => state.open.find((v) => v.test && v.channelId === message.channel.id) || null;

    /**
     * What `close` or `cancel` is about: { vote } or { answer }. Neither can be undone, so the real vote needs
     * the word `real`. Without it, tidying up a test that is already over would end the vote members are using.
     */
    function target(message, action, rest) {
        const word = rest.trim().toLowerCase();
        const vote = word === 'real' ? real() : word === 'test' ? testVote() : testHere(message);
        if (vote) return { vote };
        if (word === 'test') return { answer: P.text.noTestOpen() };
        if (word !== 'real' && real()) return { answer: P.text.sure(action, real()) };
        return { answer: testVote() ? P.text.elsewhere(testVote()) : P.text.noneOpen() };
    }

    /** Take an idea off the last result. The post first: if that fails, the same command can be typed again. */
    async function hideLater(userId) {
        const last = state.past.at(-1);
        if (!last || !last.ideas.some((x) => x.userId === userId)) return P.text.nothingToHide(userId);
        const cleaned = { ...last, ideas: last.ideas.filter((x) => x.userId !== userId) };
        await client.channels.fetch(last.channelId)
            .then((channel) => channel.messages.edit(last.resultId, P.result(cleaned)))
            .catch((e) => { if (!isGone(e)) throw e; });
        mustCommit({ ...state, past: [...state.past.slice(0, -1), cleaned] });
        return P.text.hiddenLater(userId, last);
    }

    const actions = {
        start: (message, rest) => begin(message, rest, 'start'),
        test: (message, rest) => begin(message, rest, 'test'),
        preview: (message, rest) => begin(message, rest, 'preview'),
        async close(message, rest) {
            const { vote, answer } = target(message, 'close', rest);
            if (!vote) return answer;
            if (!vote.messageId && !await settle(vote.id)) return P.text.noneOpen();
            if (now() < vote.closesAt) patch(vote.id, { closesAt: now() });      // from here on no click counts
            return await close(vote.id) ? P.text.closed(vote) : P.text.endedByHand();
        },
        async cancel(message, rest) {
            const { vote, answer } = target(message, 'cancel', rest);
            if (!vote) return answer;
            const posted = vote.messageId ? vote : await settle(vote.id);
            const unlessGone = (e) => { if (!isGone(e) && !(vote.test && e.code === 50001)) throw e; };
            if (posted) {
                const channel = await client.channels.fetch(posted.channelId).catch(unlessGone);
                if (channel) await channel.messages.delete(posted.messageId).catch(unlessGone);
                mustCommit(without(posted.id));
                edits.delete(posted.id);
            }
            if (!vote.test) await tell(`${nameOf(vote)} was cancelled by <@${message.author.id}> with ${P.count(P.tally(vote).total)}.`);
            return P.text.cancelled(vote);
        },
        hide(message, rest) {
            const userId = (/^(?:<@!?)?(\d+)>?$/.exec(rest.trim()) || [])[1];
            if (!userId) return P.text.hideUsage();
            const done = [testHere(message), real()].filter(Boolean).map((vote) => P.hideIdea(vote, userId)).filter((x) => x.ok)
                .sort((a, b) => b.showing - a.showing)[0];                       // the one everybody can see comes first
            if (!done) return hideLater(userId);
            mustCommit(withVote(done.vote));
            touch(done.vote.id);
            return done.showing ? P.text.hidden(userId) : P.text.hiddenAway(userId, done.vote);
        },
    };

    function status() {
        const vote = state.open.find((v) => !v.test && v.messageId);
        if (vote && now() < vote.closesAt) {
            return { embeds: [{ title: '🖼️ Picture vote', description: `**${vote.question}**\n${P.count(P.tally(vote).total)} so far, closes ${P.stamp(vote.closesAt, 'R')}.\n\n[Look at the pictures and vote](${urlOf(vote)})`, color: 0x9b59b6 }] };
        }
        if (vote) return `The vote is closed. The result is on its way to <#${vote.channelId}>.`;
        const last = state.past.at(-1);
        return last ? P.result({ ...last, pictures: [] }) : 'There has been no picture vote yet.';
    }

    function split(argText) {
        const [, word, rest] = /^(\S*)\s*([^]*)$/.exec(String(argText || '').trim());
        const action = word.toLowerCase();
        return Object.hasOwn(NEEDS, action) ? { action, rest } : { action: null, rest: '' };
    }

    /** The answer to `!picvote <argText>`. Check needs() first. Never throws. */
    async function command(message, argText) {
        const { action, rest } = split(argText);
        try {
            return await reply(message, action ? await inTurn(() => actions[action](message, rest)) : status());
        } catch (e) {
            console.error(`❌ !picvote ${action || ''} failed: ${e.message}`);
            return reply(message, P.text.failed(e)).catch((x) => console.error(`⚠️  !picvote: could not reply: ${x.message}`));
        }
    }

    // ── Buttons and the text box ────────────────────────────────────────────

    /** What a click does, and the answer only that person sees. No `await` in here. */
    function take(i, vote, what) {
        const userId = i.user.id;
        const other = i.isModalSubmit();
        const choice = other ? 'other' : /^\d+$/.test(what) ? Number(what) : null;
        const done = P.cast(vote, { userId, choice, text: other ? i.fields.getTextInputValue('idea') : undefined, now: now() });
        if (!done.ok) {
            return { closed: P.text.voteClosed, same: () => P.text.same(vote.choices[choice]), unknown: P.text.unknown, empty: P.text.empty }[done.reason]();
        }
        if (!commit(withVote(done.vote))) return P.text.notSaved();
        touch(vote.id);
        if (other) return done.vote.ballots[userId].hidden ? P.text.ideaHidden() : P.text.ideaIn();
        return P.text.voted(vote.choices[choice], done.before !== null);
    }

    /** For every `interactionCreate`. Ignores what is not ours. Never throws. */
    async function interaction(i) {
        try {
            if (!(i.isButton() || i.isModalSubmit()) || !i.customId.startsWith('pv:')) return;
            const [, id, what] = /^pv:([a-z0-9]+):(\d+|other|idea)$/.exec(i.customId) || [];
            const vote = find(id);
            const isOpen = vote && now() < vote.closesAt;
            if (isOpen && i.isButton() && what === 'other') return await i.showModal(P.ideaModal(vote, i.user.id));
            const content = isOpen ? take(i, vote, what) : P.text.voteClosed();
            await i.reply({ content, flags: 64, allowedMentions: P.NO_PINGS });
        } catch (e) {
            console.error(`⚠️  Picture vote: could not answer a click: ${e.message}`);   // a vote that was saved still counts
        }
    }

    return { tick, command, interaction, needs: (argText) => NEEDS[split(argText).action] || null, openVote: () => P.openForReset(state, now()) };
}

module.exports = { createPictureVote };
