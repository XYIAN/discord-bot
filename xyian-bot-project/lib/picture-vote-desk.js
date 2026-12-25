'use strict';

// ── Picture vote: the Discord half ──────────────────────────────────────────
// `!picvote`, the setup panel, the buttons, the text boxes and the closing time. The
// rules and every text are in lib/picture-vote.js; bot.js routes commands and clicks here.
//
// A click is checked and saved before the first `await`, so two people clicking
// at the same moment are handled one after the other.
//
// NEVER TWICE. Railway can stop the bot between a send and the save that records
// it. So the vote, and the time its result is about to be sent, are saved first,
// and after a restart the bot looks in the channel before it sends again. Same
// approach as lib/hero-vote.js. A vote started from a panel has the id of its draft,
// and the draft goes in the same save that records the post. So a second press finds
// the vote instead of opening another one.
//
// NOBODY KNOWS. When Discord answers a new post with an error, the post can still appear
// a while later. The vote stays open without a message id for up to 10 minutes, and the bot
// looks for the post. Until then no vote of that kind can start, the setup or the offer it
// came from can neither run out nor be changed, and whoever asks is told so. A press on one
// of its buttons shows that the post is there. `cancel` ends it at once: then the setup or
// the offer goes too, and lib/picture-vote-errands.js deletes the post if it still comes.
//
// PRIVATE MESSAGES (letters) are the least important thing here. They have a queue of
// their own, which nothing waits for: not a click, not a closing, not a result. The last
// call in #general and the question to the officials after a tie have another one, in
// lib/picture-vote-errands.js. An open vote is changed the way a click is taken: checked
// and saved before the first `await`, and never once its time is up.
//
// THE WEB PAGE of a real vote is less important still, and has a queue of its own too, in
// lib/vote-page-desk.js. Here it is only told when a vote starts, changes or ends, and asked
// for the link. Without the program that makes the pages, all of that does nothing.
//
// "WHO VOTED?" only reads, so it waits for nothing: no save, no closing, no private message.
//
// THE BOARD, all pictures in one, is made once before a new vote or a setup is posted. A
// closing, a click or an edit never needs one. When it cannot be made, the vote goes on
// with its single pictures, and only the log knows why.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const P = require('./picture-vote');
const { createErrands } = require('./picture-vote-errands');
const { createPageDesk } = require('./vote-page-desk');
const board = require('./vote-board');
const { idAt } = require('./hero-vote');

const NEEDS = { new: 'admin', start: 'admin', test: 'admin', preview: 'admin', close: 'admin', cancel: 'admin', edit: 'admin', collect: 'admin', hide: 'moderator', history: null };
/** What the parts of a panel are, by the last word of their custom id. */
const PANEL = { edit: 'button', start: 'button', test: 'button', drop: 'button', days: 'menu', color: 'menu', options: 'menu', words: 'box' };
/** The same for the answer to `!picvote edit`, whose ids name the vote. */
const EDIT = { reword: 'button', rewords: 'box', more: 'menu' };
const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const PAST_KEPT = 200;
/** Closed test votes that show who voted for what. */
const TRIALS_KEPT = 5;
const OTHER_TILE = path.join(__dirname, '..', 'assets', 'picture-vote-other.png');

/** Numbers on the post: soon after the first click, then at most one edit every 5 seconds. Discord allows about one a second. */
const FIRST_EDIT_MS = 1500;
const EDIT_EVERY_MS = 5000;
/** Without clicks, one edit an hour: it is how the bot notices that somebody deleted the post. */
const LOOK_EVERY_MS = 60 * 60 * 1000;

/** Private messages: the first one soon after the click, so that a second thought is in it already, then one a second. */
const FIRST_LETTER_MS = 2000;
const LETTER_EVERY_MS = 1000;
/** Somebody pressing buttons all day: their message changes at once, then after 1 minute, 2, 4 and so on, up to an hour. After a quiet hour it starts over. */
const LETTER_EDIT_MS = 60 * 1000;
const LETTER_EDIT_MOST_MS = 60 * 60 * 1000;
/** Every failed save is a line in #debug-logs, so private messages do not try again every second. */
const DISK_PAUSE_MS = 10 * 60 * 1000;

/** Discord's "Unknown Channel" and "Unknown Message": deleted, so asking again will not help. */
const isGone = (e) => e.code === 10003 || e.code === 10008;
/** Discord's "Missing Access": the channel is there, but the bot may no longer look into it. */
const isClosedOff = (e) => e.code === 50001;
/** Discord understood and refused, so nothing was posted. After any other error that is not known. */
const isNo = (e) => e.status >= 400 && e.status < 500;
/** Private messages closed, no server in common any more, no such person, or a bot: this person cannot get one. */
const takesNone = (e) => [50007, 50278, 50001, 50033, 10013].includes(e.code);
/** Too fast, or the bot is not signed in. Discord says no here as well, but only for now. */
const isNotNow = (e) => e.status === 429 || e.status === 401 || e.code === 40003;
/** Discord compares the nonces of everything a bot sends, not only within one channel, so every private message needs its own. 25 characters at most. */
const nonceOf = (...parts) => crypto.createHash('sha256').update(parts.join(':')).digest('base64url').slice(0, 25);

const NO_COLLECT = { command: async () => P.text.noneYet(), withLine: (answer) => answer, forPanel: async () => null, outdated: () => null, interaction: async () => {} };

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {string} deps.channelId      where real votes go
 * @param {object} deps.state          as loaded: { open, past, drafts, mailings, quiet, offers, fixes, trials, pages }; all but the first two are only there once they were needed
 * @param {(state: object) => boolean} deps.save       false when the write failed
 * @param {(text: string, options?: { act?: boolean }) => Promise<*>} deps.report   one line for the log; `act`: an official has to do something
 * @param {(attachment: object) => Promise<Buffer>} deps.download
 * @param {(channel: object) => boolean} deps.isGeneral
 * @param {(interaction: object) => boolean} [deps.mayStart]   asked again on every use of a panel: a role can be taken away in the meantime
 * @param {() => string|null} [deps.generalId]    where the last call goes
 * @param {() => (string|null)[]} [deps.officialIds]   where the officials are asked after a tie, see lib/picture-vote-errands.js
 * @param {object} [deps.collect]     the pictures that members send in, see lib/picture-collect-desk.js. Nothing in here may wait for it, except the command that asks for it
 * @param {(pictures: Buffer[], options: { tile?: Buffer, maxBytes: number }) => Promise<Buffer>} [deps.makeBoard]   all pictures in one. Throws with a reason in plain words
 * @param {object|null} [deps.pages]  what makes the web pages of votes, from createVotePages() in lib/vote-page.js. Null: there are none
 * @param {object} [deps.pings]       who gets a ping with a new vote and with the last call, see lib/ping-roles-desk.js
 * @param {() => number} [deps.now]
 * @param {(fn: Function, ms: number) => *} [deps.later]
 */
function createPictureVote({ client, channelId, state, save, report, download, isGeneral, mayStart = () => true, generalId, officialIds, collect = NO_COLLECT, makeBoard = board.makeBoard, pages = null, pings = null, now = Date.now, later = (fn, ms) => setTimeout(fn, ms) }) {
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

    /** For the button under the result of a test vote, which is in no history. */
    const trials = () => (Array.isArray(state.trials) ? state.trials.filter(Boolean) : []);

    const drafts = () => (Array.isArray(state.drafts) ? state.drafts : []);
    /** One entry for each Start or Try that is under way: { id }, and `dropped` when its setup was thrown away meanwhile. */
    const starting = new Set();
    const isStarting = (id) => [...starting].some((run) => run.id === id);
    /** Such a draft neither runs out nor is pushed out, and neither does one whose post may be up without the bot knowing it yet. */
    const inUse = (id) => isStarting(id) || state.open.some((v) => v.id === id && !v.messageId);
    const isOver = (draft) => P.draftIsOver(draft, now()) && !inUse(draft.id);
    const draftOf = (id) => drafts().find((d) => d.id === id && !isOver(d)) || null;
    const withDraft = (draft) => ({ ...state, drafts: drafts().map((d) => (d.id === draft.id ? draft : d)) });
    const withoutDraft = (id) => (drafts().length ? { ...state, drafts: drafts().filter((d) => d.id !== id) } : state);

    /** The post is up. One save for both: from now on the panel, or the button of an offer, leads to this vote. No `await` in here, and a second time does no harm: a press on the post can be faster than Discord's answer. */
    function posted(id, messageId) {
        const { lostAt, ...before } = find(id);
        const vote = { ...before, messageId };
        mustCommit({ ...withoutDraft(id), open: withVote(vote).open, ...errands.atStart(vote), ...web.atStart(vote) });
        delete editsOf(id).retryAt;
        web.run();
        if (lostAt && !vote.test) tell(openLine(vote));                         // whoever started it heard that nobody knows
        return find(id);
    }

    const urlOf = (vote) => `https://discord.com/channels/${vote.guildId}/${vote.channelId}${vote.messageId ? `/${vote.messageId}` : ''}`;
    const nameOf = (vote) => `🖼️ **Picture vote${vote.test ? ' (test)' : ''}** — “${vote.question}”`;
    const openLine = (vote) => `${nameOf(vote)} is open in <#${vote.channelId}> until ${P.stamp(vote.closesAt, 'F')}`;
    const droppedLine = (vote) => `⚠️ ${nameOf(vote)} could not be posted and is dropped. Start it again.`;
    const tell = (line, options) => Promise.resolve(report(line, options)).catch((e) => console.error(`⚠️  Picture vote: could not report: ${e.message}`));

    /** Our own message matching `match`, sent since `since`. */
    async function findSent(vote, since, match) {
        const query = new URLSearchParams({ after: idAt(since - 60000), limit: '100' });
        const messages = await client.rest.get(`/channels/${vote.channelId}/messages`, { query });
        return messages.find((m) => m.author.id === client.user.id && match(m)) || null;
    }

    const send = async (vote, payload, nonce) => (await client.channels.fetch(vote.channelId)).send({ ...payload, nonce, enforceNonce: true });
    /**
     * The file of the board can be gone from the post: a version without boards leaves it out, and Discord may drop a file that no post shows. Then Discord
     * finds every edit with it wrong, and the vote could never close. So it shows its single pictures, which are always there.
     */
    async function editPost(vote, look) {
        const channel = await client.channels.fetch(vote.channelId);
        const edit = (shown) => channel.messages.edit(vote.messageId, P.render(shown, { state: look, page: web.linkOf(vote.id) }));
        return edit(vote).catch((e) => {
            if (!vote.board || e.status !== 400) throw e;
            console.warn(`⚠️  Picture vote ${vote.id}: once more without its large picture: ${e.message}`);
            return edit({ ...vote, board: undefined });
        });
    }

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
        mustCommit({ ...without(id), ...errands.atEnd(vote) });
        edits.delete(id);
        errands.run();
        web.run();
        await tell(`${nameOf(vote)} was deleted, so it ends without a result.`);
    }

    /** Saved without a message id: the bot stopped while posting, or Discord answered with an error. The vote if its post is there, or null. */
    async function findPost(id) {
        const vote = find(id);
        const sent = await findSent(vote, vote.startedAt, (m) => P.isPostOf(m, id))
            // A test vote must not stay stuck in a channel the bot has lost.
            .catch((e) => { if (isGone(e) || (vote.test && isClosedOff(e))) return null; throw e; });
        if (find(id).messageId) return find(id);                                // somebody pressed a button on it meanwhile
        return sent ? posted(id, sent.id) : null;
    }
    const lostFor = ({ startedAt, lostAt = startedAt }) => now() - lostAt;
    /** The same, and when it is not there after P.LATE.ms, it never comes and the vote is dropped. Before that, null means that nobody knows, and find() still has the vote. */
    async function settle(id) {
        const over = lostFor(find(id)) >= P.LATE.ms;                            // before the look: what comes while we look does not count as "not there"
        const there = await findPost(id);
        if (there || !over) return there;
        mustCommit(without(id));
        edits.delete(id);
        return null;
    }
    /** For whoever wants something from a vote: the vote if it is up, otherwise null. After that find() says if nobody knows, or if there is none. */
    async function known(id) {
        const vote = find(id);
        if (!vote || vote.messageId) return vote;
        return settle(id).catch((e) => { console.warn(`⚠️  Picture vote ${id}: could not look for its post: ${e.message}`); return null; });
    }
    /** The open vote that has to close before a new one can start, or null. It can be one of which nobody knows if it is up. */
    async function inTheWay(test) {
        const vote = state.open.find((v) => v.test === test);
        if (!vote) return null;
        await known(vote.id);
        if (!find(vote.id)) await tell(droppedLine(vote));                      // the timer would have said so, and now it cannot any more
        return find(vote.id);
    }
    const waitFor = (vote) => (vote.messageId ? P.text.alreadyOpen(vote, urlOf(vote)) : P.text.unsure(vote));
    /** The next look for a post that was not there: after 5 seconds, 10, 20 and so on. tick() leaves the vote alone until then, and after a restart it starts with a look. */
    function lookAgain(id) {
        const soFar = lostFor(find(id)), wait = Math.max(P.LATE.first, Math.min(soFar, P.LATE.ms - soFar)), at = now() + wait;
        editsOf(id).retryAt = at;
        // Not when tick() was first, or when the post was found meanwhile.
        later(() => inTurn(() => (find(id) && editsOf(id).retryAt === at ? lookAfter(id) : null)), wait);
    }

    /** The pictures of a post, with the tile when it shows one. */
    const withTile = (files, vote) => [...files, ...(vote.tile ? [{ attachment: OTHER_TILE, name: vote.tile }] : [])];

    /**
     * What goes up for a vote, an offer or a setup: { files, board }, its pictures and the board made of them. `board` is the name of it, false when it
     * cannot be made, and undefined when there is only one picture. `files` can have the right board already, from the panel.
     */
    async function withBoard(about, files) {
        const name = P.boardName(about), pictures = files.filter((f) => about.images.includes(f.name));
        if (!name) return { files: pictures };
        if (about.board === false) return { files: pictures, board: false };
        if (files.some((f) => f.name === name)) return { files, board: name };
        try {
            const tile = name === P.BOARD_WITH_OTHER ? await fs.promises.readFile(OTHER_TILE) : undefined;
            const made = await makeBoard(pictures.map((f) => f.attachment), { tile, maxBytes: P.roomForBoard(pictures) });
            return { files: [...pictures, { attachment: made, name }], board: name };
        } catch (e) {
            tell(`⚠️ ${nameOf(about)}: ${P.text.noBoard(e.message)}`);         // nobody waits for the log
            return { files: pictures, board: false };
        }
    }
    /** The same for the setup with this id, as it is now: Other can be switched on or off while its board is being made. Null when the setup is gone. `test`: for Try it here. */
    async function withBoardFor(id, files, test = false) {
        for (;;) {
            const draft = draftOf(id);
            const made = draft && await withBoard({ ...draft, test }, files), newest = draftOf(id);
            if (!made || !newest) return null;
            if (P.boardName(newest) === P.boardName(draft)) return made;
        }
    }

    /** Without a message id when nobody knows if it is up. started() has the answer for both. */
    async function open(vote, files) {
        const opened = await put(vote, files);
        if (!vote.test && opened.messageId) await tell(openLine(opened));
        return opened;
    }
    const started = (vote, more) => (vote.messageId ? P.text.started(vote, urlOf(vote), { page: web.makes(vote.id), ...more }) : P.text.unsure(vote));

    /** The vote with what its post shows about the pings. When that cannot be saved, it goes out without: no ping is worth a vote. */
    function withBell(id, { saved }) {
        try { return patch(id, { bell: saved }); } catch (e) { console.warn(`⚠️  Picture vote ${id}: goes out without a ping: ${e.message}`); return find(id); }
    }
    async function put(vote, files) {
        mustCommit({ ...state, open: [...state.open, vote] });
        let channel;
        try {
            // After the save, so that nobody can throw the setup away meanwhile. And before the post, so that every edit finds the line.
            const bell = pings && !vote.test ? await pings.bell('vote') : null;
            if (bell) vote = withBell(vote.id, bell);
            channel = await client.channels.fetch(vote.channelId);
            const message = await channel.send({ ...P.render(vote, { state: 'open' }), ...(vote.bell ? { allowedMentions: bell.allowedMentions } : {}), files: withTile(files, vote), nonce: `pv-${vote.id}`, enforceNonce: true });
            return posted(vote.id, message.id);
        } catch (e) {
            const there = channel && await findPost(vote.id).catch(() => null);
            if (there) return there;
            if (!channel || isNo(e)) {                                          // without the channel nothing was sent
                commit(without(vote.id));
                edits.delete(vote.id);
                throw e;
            }
            console.error(`⚠️  Picture vote ${vote.id}: Discord did not say if its post got through, so the bot keeps looking for it: ${e.message}`);
            // From the error on, because discord.js may have tried for minutes. If this cannot be saved, the time counts from the start.
            commit(withVote({ ...find(vote.id), lostAt: now() }));
            lookAgain(vote.id);
            return find(vote.id);
        }
    }

    /** Post the result, once, and move the vote to the past. False when there was nothing left to close. */
    const close = (id) => closeSteps(id).catch(async (e) => {
        if (!isGone(e)) throw e;
        await endGone(id);
        return false;
    });

    const twice = (fn) => fn().catch(fn);

    /** New copies of the pictures on one of our own messages. Its links are fresh; the ones from an earlier day have expired. `extra`: one more name, which may be missing. */
    async function copies({ channelId: where, messageId }, names, extra) {
        const message = await client.rest.get(`/channels/${where}/messages/${messageId}`);
        const copy = async (name) => {
            const media = P.mediaOf(message, name);
            if (!media) throw Object.assign(new Error('a picture is no longer there'), { missing: true });
            return { attachment: await twice(() => download(media)), name };
        };
        const all = await Promise.all([...names.map(copy), ...(extra ? [copy(extra).catch(() => null)] : [])]);
        return all.filter(Boolean);
    }

    /** The winner's picture for the result: { files, pictures }. A result without a picture is better than no result. */
    async function winnersOf(vote) {
        const pictures = P.winnerPictures(vote);
        try {
            if (!pictures.length) return { files: [], pictures };
            return { files: await copies(vote, pictures.map((p) => p.name)), pictures };
        } catch (e) {
            console.warn(`⚠️  Picture vote ${vote.id}: the result goes out without a picture: ${e.message}`);
            return { files: [], pictures: [] };
        }
    }

    async function closeSteps(id) {
        let vote = find(id);
        const again = Boolean(vote.result);
        web.closing(vote);                                                      // both posts below lead to the page as it will be after them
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
                const post = (files) => send(vote, { ...P.resultPayload(vote, urlOf(vote), pictures, web.linkOf(id)), files }, `pv-${id}-r`);
                message = await post(winners.files).catch((e) => {
                    // A plain no from Discord means nothing was posted, for example without the right to attach files. Then the words go alone.
                    if (!winners.files.length || isGone(e) || !isNo(e)) throw e;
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
                .then((channel) => channel.messages.edit(vote.result.messageId, P.resultPayload(vote, urlOf(vote), vote.result.pictures, web.linkOf(id))))
                .catch((e) => { if (!isGone(e)) throw e; });
        }
        const done = { ...P.summary(vote, vote.closesAt), url: urlOf(vote), channelId: vote.channelId, resultId: vote.result.messageId, pictures: vote.result.pictures };
        const rest = without(id);
        const kept = !vote.test ? { past: [...state.past, done].slice(-PAST_KEPT) } : done.names ? { trials: [...trials(), P.trialOf(done)].slice(-TRIALS_KEPT) } : {};
        mustCommit({ ...rest, ...kept, ...withMailing(find(id), done), ...errands.atClose(find(id), done, newId) });
        edits.delete(id);
        notes.delete(id);                                                       // the result does not wait because of the messages about the votes
        writeSoon(0);
        errands.run();
        web.run();
        await tell(`${nameOf(vote)}: closed with ${P.count(done.total)}, result posted in <#${vote.channelId}>.`);
        return true;
    }

    // ── Private messages ────────────────────────────────────────────────────
    // One after the other. discord.js waits out a rate limit however long it is, and other private messages wait behind it.
    // Never twice: before a first message the bot looks whether it is there already. If that cannot be found out, nothing
    // is sent for now. So a message whose answer got lost is found again, and at worst somebody gets none.

    const mailings = () => (Array.isArray(state.mailings) ? state.mailings.filter((m) => m && Array.isArray(m.left)) : []);
    const mailingOf = (id) => mailings().find((m) => m.id === id) || null;
    /** Who has switched these messages off. */
    const quiet = () => (Array.isArray(state.quiet) ? state.quiet : []);
    const isQuiet = (userId) => quiet().includes(userId);

    /** The vote with a message to write to this person. The click counts without one too. */
    function withLetter(vote, userId) {
        try {
            return isQuiet(userId) ? vote : P.oweLetter(vote, userId, now());
        } catch (e) {
            console.warn(`⚠️  Picture vote ${vote.id}: no private message about a vote: ${e.message}`);
            return vote;
        }
    }

    /** The list for the result, to be saved with the closing. Without a list if anything is wrong with it: the closing goes first. */
    function withMailing(vote, done) {
        try {
            // Its button leads to the result. The message about the vote leads to the vote, which is how the bot tells the two apart.
            const mailing = P.createMailing(vote, { ...done, url: urlOf({ ...vote, messageId: done.resultId }), quiet: quiet(), now: now() });
            return mailing ? { mailings: [...mailings(), mailing] } : {};
        } catch (e) {
            console.warn(`⚠️  Picture vote ${vote.id}: nobody gets the result as a private message: ${e.message}`);
            return {};
        }
    }

    /** Per vote and person: { tries, retryAt, edits, editedAt }. Only in memory: after a restart everybody has a clean slate. */
    const notes = new Map();
    function noteOf(id, userId) {
        if (!notes.has(id)) notes.set(id, new Map());
        if (!notes.get(id).has(userId)) notes.get(id).set(userId, { tries: 0, retryAt: 0, edits: 0, editedAt: -Infinity });
        return notes.get(id).get(userId);
    }
    let lettersPausedUntil = 0;
    /** Like mustCommit(), and then no private message for a while. */
    function keep(next) {
        if (commit(next)) return;
        lettersPausedUntil = now() + DISK_PAUSE_MS;
        throw new Error('could not save data/picture-vote.json');
    }

    /** Whether the last change of somebody's message is long enough ago. Towards the closing that takes less: what stays in there has to be their last vote. */
    function rested({ id, closesAt }, userId) {
        const { edits: n, editedAt } = noteOf(id, userId);
        return !n || now() >= editedAt + Math.min(LETTER_EDIT_MOST_MS, LETTER_EDIT_MS * 2 ** (n - 1), (closesAt - editedAt) / 2);
    }

    /** What to do next: { id, userId, run, giveUp }, or null. Whoever failed waits longer each time, and the others go on meanwhile. */
    function nextLetter() {
        if (now() < lettersPausedUntil) return null;
        const over = mailings().find((m) => P.mailingIsOver(m, now()));
        if (over) return { id: over.id, userId: '', run: () => finishMailing(over.id), giveUp: () => {} };
        const votes = state.open.flatMap((vote) => P.lettersDue(vote, now()).filter((userId) => rested(vote, userId) && (P.letterOf(vote, userId).messageId || !isQuiet(userId)))
            .map((userId) => ({ id: vote.id, userId, run: () => writeVote(vote.id, userId), giveUp: (e) => endLetter(vote.id, userId, e) })));
        const results = mailings().flatMap((m) => m.left
            .map((userId) => ({ id: m.id, userId, run: () => writeResult(m.id, userId), giveUp: (e) => keepCheckedOff(m.id, userId, takesNone(e) ? 'refused' : 'failed') })));
        return [...votes, ...results].find(({ id, userId }) => now() >= noteOf(id, userId).retryAt) || null;
    }

    /** Our message with a button to `url` in a private chat, when it is there already. */
    const findLetter = (channelId, since, url) => findSent({ channelId }, since, (m) => P.leadsTo(m, url));

    /** Tell somebody what they voted for, or change what an earlier message says about it. */
    async function writeVote(id, userId) {
        const before = P.letterOf(find(id), userId), url = urlOf(find(id));
        const dm = before.messageId ? await client.channels.fetch(before.channelId) : await client.users.createDM(userId);
        const there = before.messageId || (await findLetter(dm.id, before.at, url) || {}).id;

        const vote = find(id), off = isQuiet(userId);                           // again: getting here can have taken a while
        if (!vote || now() >= vote.closesAt || (off && !there)) return;
        const { n } = vote.ballots[userId], { changes } = vote;
        const letter = P.voteLetter(vote, userId, { url, off });
        const messageId = there || (await dm.send({ ...letter, nonce: nonceOf(id, userId, 'vote'), enforceNonce: true })).id;
        if (there) {
            await dm.messages.edit(there, letter);
            const note = noteOf(id, userId);
            note.edits = now() - note.editedAt >= LETTER_EDIT_MOST_MS ? 1 : note.edits + 1;
            note.editedAt = now();
        }
        // The vote it shows, not the newest one. And once more if the switch was pressed or the vote was changed meanwhile.
        const still = isQuiet(userId) === off && find(id) && find(id).changes === changes;
        if (find(id)) keep(withVote(P.setLetter(find(id), userId, { n: still ? n : 0, channelId: dm.id, messageId })));
    }

    /** They deleted the message, or take none. No second one: they would get a ping for something they did not want. */
    function endLetter(id, userId, e) {
        const vote = find(id);
        if (vote) keep(withVote(P.setLetter(vote, userId, { over: true, ...(takesNone(e) ? { refused: true } : {}) })));
    }

    const keepCheckedOff = (id, userId, what) => keep({ ...state, mailings: mailings().map((m) => (m.id === id ? P.checkOff(m, userId, what) : m)) });

    /** The picture for the result that is going out, fetched once for everybody: { id, files }. Without it the words are enough. */
    let art = null;
    async function artFor({ id, channelId: where, resultId, picture }) {
        if (!art || art.id !== id) {
            const files = picture ? await copies({ channelId: where, messageId: resultId }, [picture]).catch((e) => {
                console.warn(`⚠️  Picture vote ${id}: the private messages go out without a picture: ${e.message}`);
                return [];
            }) : [];
            art = { id, files };
        }
        return art.files;
    }

    async function writeResult(id, userId) {
        const mailing = mailingOf(id);
        const files = isQuiet(userId) ? [] : await artFor(mailing);
        const dm = isQuiet(userId) ? null : await client.users.createDM(userId);
        const there = dm && await findLetter(dm.id, mailing.at, mailing.url);
        if (!there) {
            if (isQuiet(userId)) return keepCheckedOff(id, userId, 'refused');  // also when it was pressed while we were waiting for Discord
            if (P.mailingIsOver(mailing, now())) return;                        // and that wait can have been a long one
            const post = (withFiles) => dm.send({ ...P.resultLetter(mailing, { picture: withFiles.length ? mailing.picture : null }), files: withFiles, nonce: nonceOf(id, userId, 'result'), enforceNonce: true });
            await post(files).catch((e) => {
                if (!files.length || !isNo(e) || isNotNow(e) || takesNone(e)) throw e;
                art = { id, files: [] };                                        // it is the picture that Discord does not take, for the others too
                return post([]);
            });
        }
        keepCheckedOff(id, userId, 'sent');
    }

    async function finishMailing(id) {
        const mailing = mailingOf(id);
        const line = `${nameOf(mailing)}: ${P.text.delivered(mailing)}`;
        console.log(line);                                                      // the numbers go with the list, and #debug-logs may not get them
        keep({ ...state, mailings: mailings().filter((m) => m.id !== id) });
        art = null;
        await tell(line);
    }

    async function writeOne() {
        const job = nextLetter();
        if (!job) return;
        const note = noteOf(job.id, job.userId);
        try {
            await job.run();
            note.tries = 0;
        } catch (e) {
            note.tries++;                                                       // first, so that nothing below can lead to a try every second
            note.retryAt = now() + Math.min(60, 2 ** (note.tries - 1)) * 60000;
            // No ids in the log: it would say who voted.
            if (!takesNone(e)) console.warn(`⚠️  Picture vote ${job.id}: a private message did not go out: ${e.message}`);
            if (isNo(e) && !isNotNow(e)) job.giveUp(e);
        }
    }

    /** From the click to the message, and from one message to the next. A timer is waiting or a message is on its way while `writing`. */
    let writing = false;
    /** Costs nothing when there is nothing to write. Never throws: a click or a closing calls it. */
    function writeSoon(ms) {
        try {
            for (const id of notes.keys()) if (!find(id) && !mailingOf(id)) notes.delete(id);
            if (writing || !nextLetter()) return;
            writing = true;
            later(() => {
                writeOne().catch((e) => console.warn(`⚠️  Picture vote: private messages wait: ${e.message}`)).then(() => {
                    writing = false;
                    writeSoon(LETTER_EVERY_MS);
                });
            }, ms);
        } catch (e) {
            console.warn(`⚠️  Picture vote: private messages do not work: ${e.message}`);
        }
    }

    /** "No more vote messages" and "Turn them back on", pressed in a private chat, where there is no server and no member. It counts for good. */
    async function flip(i, off) {
        const userId = i.user.id;
        const letterIn = (vote) => (P.letterOf(vote, userId) || {}).messageId;
        if (isQuiet(userId) !== off) {
            const others = quiet().filter((id) => id !== userId);
            // Every message about an open vote says whether the result comes. The ones they did not press are due again.
            const open = state.open.map((v) => (letterIn(v) && letterIn(v) !== i.message.id ? P.setLetter(v, userId, { ...P.letterOf(v, userId), n: 0 }) : v));
            if (!commit({ ...state, open, quiet: off ? [...others, userId] : others })) return whisper(i, P.text.notSaved());
            writeSoon(0);
        }
        // About an open vote it is written anew. A message about a vote that is over keeps what they voted for, which nobody knows any more.
        const vote = state.open.find((v) => letterIn(v) === i.message.id);
        await i.update(vote ? P.voteLetter(vote, userId, { url: urlOf(vote), off }) : P.switched(i.message, off));
    }

    // Commands and the timer must not post at the same moment, so they take turns.
    let turn = Promise.resolve();
    const inTurn = (fn) => { const run = turn.then(fn); turn = run.catch(() => {}); return run; };

    const errands = createErrands({ client, state: () => state, mustCommit, findSent, urlOf, nameOf, tell, inTurn, inUse, isGone, isClosedOff, isNo, generalId, officialIds, pageOf: (id) => web.linkOf(id), pings, now });

    /** The link to the web page of a vote is another one now, or gone, and that is saved. A post that is closed stays as it is, because nobody can draw it again. */
    function relink(id) {
        if (find(id)) touch(id);
        errands.run();                                                          // its result, see redrawing()
    }
    const web = createPageDesk({ pages, client, state: () => state, commit, download, urlOf, nameOf, tell, relink, redrawing: errands.redrawing, isGone, now });

    async function step(id) {
        let vote = find(id);
        if (vote && !vote.messageId) {
            const lost = vote;
            vote = await settle(id);
            if (!vote && find(id)) return lookAgain(id);
            if (!vote) await tell(droppedLine(lost), { act: !lost.test });
        }
        if (!vote) return;
        const e = editsOf(id);
        if (now() - (e.last ?? vote.startedAt) >= LOOK_EVERY_MS) e.dirty = true;
        if (now() >= vote.closesAt) await close(id);
        else if (await refresh(id)) await endGone(id);
    }

    let cleanUpAt = 0;
    /** Call every minute: it costs nothing unless something is due. Never throws. After an error that vote waits 1 minute, then longer, up to an hour. */
    function tick() {
        writeSoon(0);
        errands.run();
        web.run();
        return inTurn(lookAfterVotes);
    }

    async function lookAfterVotes() {
        // Nothing waits for this one, and every failed save is a line in #debug-logs.
        if (now() >= cleanUpAt && drafts().some(isOver) && !commit({ ...state, drafts: drafts().filter((d) => !isOver(d)) })) cleanUpAt = now() + LOOK_EVERY_MS;
        for (const { id } of [...state.open]) if (now() >= (editsOf(id).retryAt || 0)) await lookAfter(id);
    }
    /** What is due for one vote. Runs in turn. Never throws. */
    async function lookAfter(id) {
        const vote = find(id), e = editsOf(id);
        try {
            await step(id);
            e.failures = 0;
        } catch (err) {
            e.failures = (e.failures || 0) + 1;
            e.retryAt = now() + Math.min(60, 2 ** (e.failures - 1)) * 60000;
            if (now() < vote.closesAt) e.retryAt = Math.min(e.retryAt, vote.closesAt);         // closing is never late because the numbers failed
            // Errors are copied to #debug-logs, so only the first one is one. The repeats stay in Railway's log.
            console[e.failures === 1 ? 'error' : 'warn'](`❌ Picture vote ${id} failed (will retry): ${err.message}`);
            const what = (find(id) || vote).messageId ? 'did not go through and is retried until it does' : 'may be up or not, and the bot cannot look for it right now. It keeps trying';
            if (e.failures === 1) await tell(`❌ ${nameOf(vote)} ${what}: ${err.message}`);
        }
    }

    // ── Commands ────────────────────────────────────────────────────────────

    const reply = (message, payload) => message.reply({ ...(typeof payload === 'string' ? { content: payload } : payload), allowedMentions: { ...P.NO_PINGS, repliedUser: true } });

    /** What is attached to the command, or else to the message it replies to: { found, borrowed }. `borrowed`: that message is from somebody else. */
    async function attachedTo(message) {
        const own = [...message.attachments.values()];
        if (own.length || !message.reference) return { found: own };
        const other = await message.fetchReference().catch(() => null);
        return other ? { found: [...other.attachments.values()], borrowed: other.author?.id !== message.author.id } : { found: [] };
    }

    /** The pictures of a command: { files, images } or { error }. */
    async function picturesFor(found, choices, mode) {
        const typeOf = (a) => IMAGE_TYPES[String(a.contentType || '').split(';')[0].trim().toLowerCase()];
        if (!found.length) return { error: P.text.noPictures(mode) };
        if (!found.every(typeOf)) return { error: P.text.pictureType() };
        if (!P.picturesFit(found.length, choices.length)) return { error: P.text.pictureCount(found.length, choices.length) };
        if (found.some((a) => a.size > P.LIMITS.imageBytes)) return { error: P.text.pictureSize() };
        const together = found.reduce((sum, a) => sum + a.size, 0);
        if (together > P.LIMITS.totalBytes) return { error: P.text.totalSize(together) };
        // Discord's links to attachments expire, so the vote carries its own copies.
        const files = await Promise.all(found.map(async (a, i) => ({ attachment: await download(a), name: `${i + 1}.${typeOf(a)}` })));
        return { files, images: files.map((f) => f.name) };
    }

    function newId() {
        const taken = new Set([...[...state.open, ...state.past, ...drafts(), ...mailings(), ...errands.offers(), ...trials(), ...web.ids()].map((x) => x.id), ...errands.latePosts()]);
        let t = now();
        while (taken.has(t.toString(36))) t++;
        return t.toString(36);
    }

    /** `ready`: the pictures and words for a panel that do not come from the message, from collect.forPanel(). */
    async function begin(message, argText, mode, ready) {
        const test = mode === 'test';
        if (test && isGeneral(message.channel)) return P.text.notInGeneral();
        const already = mode === 'preview' || mode === 'new' ? null : await inTheWay(test);
        if (already) return waitFor(already);
        const { found = [], borrowed } = ready ? {} : await attachedTo(message);
        const untold = Boolean(web.on && borrowed);                            // nobody told them that their pictures can be on a public web page
        const asked = ready || (mode === 'new' && !argText.trim() ? P.defaultWords(found.length) : P.parseStart(argText));
        if (!asked.ok && asked.reason === 'many' && !argText.trim()) return P.text.tooManyPictures(found.length);
        if (!asked.ok) return P.text.parse[asked.reason](mode, web.on);
        const pictures = ready || await picturesFor(found, asked.choices, mode);
        if (pictures.error) return pictures.error;
        const { files, board: made } = await withBoard({ ...asked, test, images: pictures.images }, pictures.files);

        if (mode === 'new') {
            const draft = P.createDraft({ ...asked, id: newId(), images: pictures.images, board: made, by: message.author.id, now: now(), untold });
            mustCommit({ ...state, drafts: [...drafts(), draft] });
            if (ready) ready.used(draft.id);
            try {
                await reply(message, { ...P.panel(draft, now(), { web: web.on }), files: withTile(files, P.previewOf(draft, now())) });
            } catch (e) {
                if (isNo(e)) commit(withoutDraft(draft.id));                   // after any other error the panel may be there
                throw e;
            }
            // Only now, so that a panel nobody ever saw does not end somebody's working one.
            const kept = P.newestDrafts(drafts(), (id) => id === draft.id || inUse(id));
            if (kept.length < drafts().length) commit({ ...state, drafts: kept });
            return null;
        }

        const target = mode === 'start' ? await client.channels.fetch(channelId) : message.channel;
        const vote = P.createVote({
            ...asked, id: newId(), images: pictures.images, board: made, test, by: message.author.id, now: now(), ...(untold ? { web: false } : {}),
            guildId: target.guildId || message.guildId, channelId: target.id || channelId,
        });
        if (mode === 'preview') return { ...P.render(vote, { state: 'preview', goesPublic: web.on && P.wantsPage(vote) }), files: withTile(files, vote) };
        return started(await open(vote, files), { borrowed: untold && !test });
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

    /** After known() found no post: nobody knows, or there is no vote any more. */
    const notUp = ({ id }) => (find(id) ? P.text.unsure(find(id)) : P.text.noneOpen());

    const typedBy = (userId) => (past) => past.ideas.some((x) => x.userId === userId);

    /** Take their ideas off every result that has one, the newest first. Each time the post first: if that fails, the same command can be typed again. */
    async function hideLater(userId) {
        const found = state.past.filter(typedBy(userId)).reverse();
        if (!found.length) return P.text.nothingToHide(userId);
        const done = [], failed = [], closedOff = new Set();
        for (const entry of found) {
            const cleaned = { ...entry, ideas: entry.ideas.filter((x) => x.userId !== userId) };
            // The results of 3.46.0 have no pictures on record and are embeds, which cannot stay beside the new form.
            const payload = { ...P.result({ ...cleaned, page: web.linkOf(entry.id) }), ...(entry.pictures ? {} : { embeds: [] }) };
            try {
                await client.channels.fetch(entry.channelId)
                    .then((channel) => channel.messages.edit(entry.resultId, payload))
                    // `!picvote history` shows what is stored, so a channel the bot has lost must not keep the idea in there.
                    .catch((e) => { if (isClosedOff(e)) closedOff.add(entry.channelId); else if (!isGone(e)) throw e; });
                // By its id: `!forget` can have put a new object there since, also with the save of the one before.
                mustCommit({ ...state, past: state.past.map((p) => (p.id === entry.id ? { ...p, ideas: p.ideas.filter((x) => x.userId !== userId) } : p)) });
                done.push(entry);
            } catch (e) {
                console.error(`❌ Picture vote ${entry.id}: could not take an idea off the result: ${e.message}`);
                failed.push(entry);
            }
        }
        return P.text.hiddenLater(userId, done, failed, [...closedOff]);
    }

    const actions = {
        start: (message, rest) => begin(message, rest, 'start'),
        test: (message, rest) => begin(message, rest, 'test'),
        preview: (message, rest) => begin(message, rest, 'preview'),
        new: (message, rest, ready) => begin(message, rest, 'new', ready),
        async close(message, rest) {
            const { vote, answer } = target(message, 'close', rest);
            if (!vote) return answer;
            if (!await known(vote.id)) return notUp(vote);
            if (now() < vote.closesAt) patch(vote.id, { closesAt: now() });      // from here on no click counts
            return await close(vote.id) ? P.text.closed(vote) : P.text.endedByHand();
        },
        async cancel(message, rest) {
            const { vote, answer } = target(message, 'cancel', rest);
            if (!vote) return answer;
            const posted = await known(vote.id), unsure = !posted && Boolean(find(vote.id));
            const unlessGone = (e) => { if (!isGone(e) && !(vote.test && isClosedOff(e))) throw e; };
            if (posted) {
                const channel = await client.channels.fetch(posted.channelId).catch(unlessGone);
                if (channel) await channel.messages.delete(posted.messageId).catch(unlessGone);
            }
            if (posted || unsure) {
                // While nobody knows, its setup is still there. It goes too, see errands.atEnd().
                mustCommit({ ...withoutDraft(vote.id), open: without(vote.id).open, ...errands.atEnd(find(vote.id)) });
                edits.delete(vote.id);
                errands.run();
                web.run();
            }
            if (!vote.test) await tell(`${nameOf(vote)} was cancelled by <@${message.author.id}> with ${P.count(P.tally(vote).total)}.`);
            return P.text.cancelled(vote, unsure);
        },
        /** It ends nothing and removes nothing, so unlike for close and cancel there is nothing to ask with only one vote open. */
        async edit(message, rest) {
            const word = rest.trim().toLowerCase();
            const [first, second] = word === 'real' ? [real()] : word === 'test' ? [testVote()] : [real(), testVote()].filter(Boolean);
            if (second) return P.text.edit.which();
            if (!first) return word === 'test' ? P.text.noTestOpen() : testVote() ? P.text.elsewhere(testVote()) : P.text.noneOpen();
            const vote = await known(first.id);
            if (!vote) return notUp(first);
            return now() < vote.closesAt ? P.editPanel(vote, { url: urlOf(vote) }) : P.text.edit.over();
        },
        async hide(message, rest) {
            const userId = (/^(?:<@!?)?(\d+)>?$/.exec(rest.trim()) || [])[1];
            if (!userId) return P.text.hideUsage();
            const [done, next] = [testHere(message), real()].filter(Boolean).map((vote) => P.hideIdea(vote, userId)).filter((x) => x.ok)
                .sort((a, b) => b.showing - a.showing);                          // the one everybody can see comes first
            if (!done) return hideLater(userId);
            mustCommit(withVote(done.vote));
            touch(done.vote.id);
            const answer = done.showing ? P.text.hidden(userId, done.vote) : P.text.hiddenAway(userId, done.vote);
            const older = state.past.filter(typedBy(userId)).reverse();
            if (!done.vote.test) return older.length ? `${answer}\n${await hideLater(userId)}` : answer;
            // Somebody trying `hide` out on a test vote must not change real votes with it.
            const left = [...(next ? [next.vote] : []), ...older];
            return left.length ? `${answer}\n${P.text.hidesMore(left)}` : answer;
        },
    };

    /** Every member can ask for these, so only one answer at a time carries pictures. Up to 24 MB each would fill the memory. */
    let showing = false;
    /** For everybody, and not in turn: it changes nothing, and a closing must not wait for its downloads. */
    async function history(message, rest) {
        if (!state.past.length) return real() ? P.text.noPastYet() : P.text.noneYet();
        if (!rest.trim()) return P.historyList(state.past);
        const n = /^\d{1,3}$/.test(rest.trim()) ? Number(rest) : 0;
        const past = n ? state.past.at(-n) : null;
        if (!past) return P.text.noSuchPast(state.past.length);
        const pictures = past.pictures || [];
        // The newest one again: an idea can have been taken off while the pictures came in.
        const answer = (more) => P.result({ ...(state.past.find((p) => p.id === past.id) || past), spelled: true, page: web.linkOf(past.id), ...more });
        if (pictures.length && !showing) {
            showing = true;
            try {
                const files = await copies({ ...past, messageId: past.resultId }, pictures.map((p) => p.name)).catch(() => null);
                if (files) {
                    await reply(message, { ...answer({ pictures }), files });
                    return null;
                }
            } catch (e) {
                if (!isNo(e)) throw e;
            } finally {
                showing = false;
            }
        }
        return answer({ pictures: [] });
    }

    function status() {
        const vote = state.open.find((v) => !v.test && v.messageId);
        if (vote && now() < vote.closesAt) {
            return { embeds: [{ title: '🖼️ Picture vote', description: `**${vote.question}**\n${P.count(P.tally(vote).total)} so far, closes ${P.stamp(vote.closesAt, 'R')}.\n\n[Look at the pictures and vote](${urlOf(vote)})`, color: P.colorOf(vote).accent }] };
        }
        if (vote) return `The vote is closed. The result is on its way to <#${vote.channelId}>.`;
        if (real()) return P.text.onTheWay(real());
        const last = state.past.at(-1);
        return last ? P.result({ ...last, pictures: [], page: web.linkOf(last.id) }) : P.text.noneYet();
    }

    /** The answer to `!picvote` with a button that leads to the open vote, for /vote. */
    function overview() {
        const vote = state.open.find((v) => !v.test && v.messageId && now() < v.closesAt), answer = collect.withLine(status());
        return vote ? { ...answer, components: [{ type: 1, components: [{ type: 2, style: 5, label: 'Go to the vote', url: urlOf(vote) }] }] } : answer;
    }

    /** Who may use what. `page` is only there when there are pages. */
    const needed = web.on ? { ...NEEDS, page: 'admin' } : NEEDS;
    function split(argText) {
        const [, word, rest] = /^(\S*)\s*([^]*)$/.exec(String(argText || '').trim());
        const action = word.toLowerCase();
        return Object.hasOwn(needed, action) ? { action, rest } : { action: null, rest: '' };
    }

    /** The answer to `!picvote <argText>`. Check needs() first. Never throws. */
    async function command(message, argText) {
        const { action, rest } = split(argText);
        try {
            // Before the turn starts, because a closing must not wait for these pictures.
            const ready = action === 'new' ? await collect.forPanel(rest, async () => (await attachedTo(message)).found) : null;
            const answer = action === 'history' ? await history(message, rest) : action === 'collect' ? await collect.command(message, rest)
                : action === 'page' ? web.command(rest) : ready && ready.error ? ready.error : action ? await inTurn(() => actions[action](message, rest, ready)) : collect.withLine(status());
            return answer && await reply(message, answer);
        } catch (e) {
            console.error(`❌ !picvote ${action || ''} failed: ${e.message}`);
            return reply(message, P.text.failed(e)).catch((x) => console.error(`⚠️  !picvote: could not reply: ${x.message}`));
        }
    }

    // ── The panel of `!picvote new` ─────────────────────────────────────────

    /** An answer only that person sees. */
    const whisper = (i, answer) => i[i.deferred || i.replied ? 'followUp' : 'reply']({ ...(typeof answer === 'string' ? { content: answer } : answer), flags: 64, allowedMentions: P.NO_PINGS });
    /** Discord wants an answer within 3 seconds. What was pressed counts without it too. */
    const seen = (i) => i.deferUpdate().catch((e) => console.warn(`⚠️  Picture vote: could not answer a panel: ${e.message}`));

    /** The panel becomes one line. When that fails, the next press on it tries again. */
    async function finish(at, line) {
        try { await (await client.channels.fetch(at.channelId)).messages.edit(at.messageId, P.panelLine(line)); }
        catch (e) { if (!isGone(e)) console.warn(`⚠️  Picture vote: could not finish a panel: ${e.message}`); }
    }

    const panelStarted = (vote) => P.text.panelStarted(vote, urlOf(vote), { page: web.makes(vote.id) });

    /** The panel was deleted by hand. Its pictures were the only copy. */
    async function panelGone(i, id) {
        commit(withoutDraft(id));
        await whisper(i, P.text.panelGone());
    }

    /** Always the newest draft. When there is none any more, whoever ended it has changed the panel already. */
    async function redraw(at, { id, images }) {
        const channel = await client.channels.fetch(at.channelId);
        const edit = async (files) => {
            const draft = draftOf(id);
            if (draft) await channel.messages.edit(at.messageId, { ...P.panel(draft, now(), { web: web.on }), ...(files ? { files: withTile(files, P.previewOf(draft, now())) } : {}) });
        };
        /** All pictures go up again, with the board that the setup needs now. */
        const upload = async () => {
            const made = await withBoardFor(id, await copies(at, images));
            if (!made) return;
            mustCommit(withDraft({ ...draftOf(id), board: made.board }));
            await edit(made.files);
        };
        const refused = await edit().then(() => false, (e) => {
            if (isGone(e) || !isNo(e)) throw e;
            return true;                                                        // the tile was off the panel for a while, and Discord may have dropped the file
        });
        // At once what the menus say, and the new board as soon as it is made. In turn, because Start reads the pictures of the panel, and they are exchanged here.
        const due = () => { const draft = draftOf(id); return draft && (refused || P.needsBoard(draft)); };
        if (due()) await inTurn(() => (due() ? upload() : null));
    }

    /** Start and Try. Runs in turn. `run`: its entry in `starting`. */
    async function launch(i, at, run, test) {
        const { id } = run;
        const mine = await known(id);                                          // it was pressed before
        if (mine) return finish(at, panelStarted(mine));
        if (find(id)) return whisper(i, P.text.unsure(find(id)));
        // Thrown away while this press waited, and then the panel says so. Or its vote was cancelled.
        if (!draftOf(id)) return run.dropped ? null : finish(at, P.text.panelOver());
        const target = await client.channels.fetch(test ? at.channelId : channelId);
        if (test && isGeneral(target)) return whisper(i, P.text.notTriedInGeneral());
        const already = await inTheWay(test);
        if (already) return whisper(i, waitFor(already));
        const pressed = draftOf(id);                                            // again: Throw away does not wait for its turn
        if (!pressed) return;
        let files;
        try { files = await copies(at, pressed.images, pressed.board); }
        catch (e) {
            if (!draftOf(id)) return;                                           // thrown away meanwhile, and its pictures went with it
            if (isGone(e)) return panelGone(i, id);
            throw e;
        }

        const made = await withBoardFor(id, files, test);
        const draft = draftOf(id);                                              // again: it can have been changed or thrown away while the pictures came in
        if (!made || !draft) return;
        // A setup from before there were boards. When none can be made, the next press does not try again. Nothing depends on this save.
        if (made.board === false && draft.board === undefined) commit(withDraft({ ...draft, board: false }));
        const outdated = draft.fromMembers && collect.outdated(id);
        if (outdated) return whisper(i, outdated);
        const vote = await open(P.createVote({
            ...draft, board: made.board, id: test ? newId() : id, test, now: now(), guildId: target.guildId || i.guildId, channelId: target.id || channelId,
        }), made.files);
        if (test || !vote.messageId) return whisper(i, started(vote));
        await finish(at, panelStarted(vote));
    }

    async function usePanel(i, id, what) {
        const at = { channelId: i.channelId, messageId: i.message.id };
        const draft = draftOf(id);
        if (!draft) {
            const vote = find(id);
            await seen(i);
            return finish(at, vote ? panelStarted(vote) : P.text.panelOver());
        }
        if (draft.by !== i.user.id) return whisper(i, P.text.notYours());
        if (!mayStart(i)) return whisper(i, P.text.noLongerAllowed());
        if (what === 'edit') return i.showModal(P.wordsModal(draft));
        if (what === 'start' || what === 'test') {
            const run = { id };
            starting.add(run);
            try {
                await seen(i);
                return await inTurn(() => launch(i, at, run, what === 'test'));
            } catch (e) {
                console.error(`❌ Picture vote: a panel could not start its vote: ${e.message}`);
                return await whisper(i, P.text.failed(e));
            } finally {
                starting.delete(run);
            }
        }
        const mine = find(id);                                                  // its post is being sent, or nobody knows if it is there: a change would come too late
        if (mine) return whisper(i, !mine.lostAt && isStarting(id) ? P.text.onItsWay() : P.text.unsure(mine));
        if (what === 'drop') {
            if (!commit(withoutDraft(id))) return whisper(i, P.text.notSaved());
            for (const run of starting) if (run.id === id) run.dropped = true;
            await seen(i);
            return finish(at, P.text.panelDropped());
        }
        const typed = (key) => i.fields.getTextInputValue(key);
        const { why, draft: changed } = what === 'words' ? P.setWords(draft, { question: typed('question'), choices: typed('choices') }) : { draft: P.pick(draft, what, i.values, i.component?.options?.map((o) => o.value)) };
        if (!commit(withDraft(changed))) return whisper(i, P.text.notSaved());
        if (why) return whisper(i, P.text.wrongWords(why));
        await seen(i);
        try { await redraw(at, draft); }
        catch (e) {
            if (isGone(e)) return panelGone(i, id);
            console.warn(`⚠️  Picture vote: could not redraw a panel: ${e.message}`);
            await whisper(i, P.text.notRedrawn());
        }
    }

    // ── `!picvote edit` ─────────────────────────────────────────────────────

    /** Any official can use it. Everything up to the save happens before the first `await`, so a closing is either before or after it. */
    async function change(i, id, part, seenChanges) {
        if (!mayStart(i)) return whisper(i, P.text.onlyOfficials());
        const vote = find(id);
        if (!vote || now() >= vote.closesAt) return i.update({ content: P.text.edit.over(), components: [], allowedMentions: P.NO_PINGS });
        if (part === 'reword') return i.showModal(P.rewordModal(vote));
        const typed = part === 'rewords' && { question: i.fields.getTextInputValue('question'), choices: i.fields.getTextInputValue('choices') };
        const answer = (shown, done) => i.update(P.editPanel(shown, { url: urlOf(shown), done })).catch((e) => console.warn(`⚠️  Picture vote: could not answer a change: ${e.message}`));
        const { why, stale, vote: changed } = part === 'more' ? P.addDays(vote, Number(i.values[0]), { seen: seenChanges, now: now() })
            : P.reword(vote, { ...typed, seen: seenChanges, now: now() });
        if (stale) await answer(vote);                                          // it was refused because the panel shows something old
        if (why) return whisper(i, why);
        if (!commit(withVote(changed))) return whisper(i, typed ? P.text.edit.refused(P.text.notSaved(), typed) : P.text.notSaved());
        touch(id);
        writeSoon(0);
        errands.run();
        web.run();
        const line = `✏️ ${nameOf(vote)} was changed by <@${i.user.id}>, with ${P.count(P.tally(vote).total)} in.\n${P.changesOf(vote, changed)}`;
        await answer(changed, part === 'more' ? P.text.edit.savedDays(changed) : P.text.edit.saved());
        await tell(line);
    }

    // ── "Vote again" after a tie ────────────────────────────────────────────

    async function voteAgain(i, id) {
        if (!mayStart(i)) return whisper(i, P.text.onlyOfficials());
        const run = { id }, inTime = Boolean(errands.offerOf(id));            // one that is in use does not run out, so this comes first
        starting.add(run);
        await seen(i);
        const answer = await inTurn(() => runOff(i, id, inTime)).catch((e) => {
            console.error(`❌ Picture vote: a run-off could not start: ${e.message}`);
            return P.text.failed(e);
        });
        starting.delete(run);
        await whisper(i, answer);
    }

    /** In turn, like launch(), so of two officials pressing at once the second one finds the vote of the first. Returns the answer. */
    async function runOff(i, id, inTime) {
        const mine = await known(id);
        if (!mine && find(id)) return P.text.unsure(find(id));
        const old = state.past.find((p) => p.id === id);
        if (mine || old) return P.text.runoff.already(mine ? urlOf(mine) : old.url);
        const offer = inTime && errands.offerOf(id);
        if (!offer) return P.text.runoff.over();
        const already = await inTheWay(Boolean(offer.test));
        if (already) return already.messageId ? P.text.runoff.waits(already, urlOf(already), offer) : P.text.unsure(already);
        // Discord's answer to that message can have been lost, but here it is.
        const asked = { channelId: i.channelId, messageId: i.message.id };
        errands.setOffer(id, { asked });
        let files;
        try { files = await copies(offer, offer.images); }
        catch (e) {
            if (!isGone(e) && !e.missing) throw e;
            errands.endOffer(id, P.text.runoff.noPictures());
            errands.run();
            return P.text.runoff.noPictures();
        }
        const made = await withBoard(offer, files);
        const vote = await open(P.createRunoff({ ...offer, asked, board: made.board }, { by: i.user.id, now: now() }), made.files);
        errands.run();
        return started(vote);
    }

    // ── Buttons and the text box ────────────────────────────────────────────

    /** What a click does, and the answer only that person sees. No `await` in here. */
    function take(i, vote, what) {
        const userId = i.user.id;
        const other = i.isModalSubmit();
        const choice = other ? 'other' : /^\d+$/.test(what) ? Number(what) : null;
        const done = P.cast(vote, { userId, choice, text: other ? i.fields.getTextInputValue('idea') : undefined, now: now() });
        if (!done.ok) {
            return { closed: P.text.voteClosed, same: () => P.text.same(P.choiceText(vote, vote.choices[choice])), unknown: P.text.unknown, empty: P.text.empty }[done.reason]();
        }
        if (!commit(withVote(withLetter(done.vote, userId)))) return P.text.notSaved();
        touch(vote.id);
        writeSoon(FIRST_LETTER_MS);
        const said = !other ? P.text.voted(P.choiceText(vote, vote.choices[choice]), done.before !== null) : done.vote.ballots[userId].hidden ? P.text.ideaHidden() : P.text.ideaIn();
        return said + P.text.who.yours(vote);
    }

    /** Only the post of a vote has these buttons, so a press shows that it is there, whatever Discord said about it. If that cannot be saved, the look finds it later. */
    function arrived(i, id) {
        const vote = find(id);
        if (!vote || vote.messageId || !i.message || i.channelId !== vote.channelId) return;
        try { posted(id, i.message.id); }
        catch (e) { console.warn(`⚠️  Picture vote ${id}: ${e.message}`); }
    }

    /** From the newest state at every press. Until the closing is saved, the vote is still among the open ones. */
    const showVoters = (i, id) => whisper(i, P.whoVoted(find(id) || [...state.past, ...trials()].find((p) => p && p.id === id), { userId: i.user.id, now: now() }));

    /** For every `interactionCreate`. Ignores what is not ours. Never throws. */
    async function interaction(i) {
        try {
            const kind = i.isButton() ? 'button' : i.isModalSubmit() ? 'box' : i.isStringSelectMenu() ? 'menu' : null;
            if (kind && i.customId.startsWith('pc:')) return await collect.interaction(i);
            if (!kind || !i.customId.startsWith('pv:')) return;
            const [, named, part, seenChanges] = /^pv:([a-z0-9]+):([a-z]+)(?::(\d+))?$/.exec(i.customId) || [];
            if (Object.hasOwn(PANEL, part) && PANEL[part] === kind) return await usePanel(i, named, part);
            if (Object.hasOwn(EDIT, part) && EDIT[part] === kind) return await change(i, named, part, Number(seenChanges));
            if (part === 'again' && kind === 'button') return await voteAgain(i, named);
            if (part === 'who' && kind === 'button') return await showVoters(i, named);
            if (kind === 'menu') return;                                        // a vote has none
            if (i.customId === 'pv:dm:off' || i.customId === 'pv:dm:on') return await flip(i, i.customId === 'pv:dm:off');
            const [, id, what] = /^pv:([a-z0-9]+):(\d+|other|idea)$/.exec(i.customId) || [];
            arrived(i, id);
            const vote = find(id);
            const isOpen = vote && now() < vote.closesAt;
            if (isOpen && kind === 'button' && what === 'other' && vote.other !== false) return await i.showModal(P.ideaModal(vote, i.user.id));
            const content = isOpen ? take(i, vote, what) : P.text.voteClosed();
            await whisper(i, content);
        } catch (e) {
            console.error(`⚠️  Picture vote: could not answer a click: ${e.message}`);   // a vote that was saved still counts
        }
    }

    /** The link to the real vote that the panel with this id has started, or null. */
    function voteFrom(id) {
        const vote = state.open.find((v) => v.id === id && !v.test && v.messageId);
        return vote ? urlOf(vote) : (state.past.find((p) => p.id === id) || {}).url || null;
    }

    return { tick, command, interaction, overview, voteFrom, needs: (argText) => needed[split(argText).action] || null, openVote: () => P.openForReset(state, now()) };
}

module.exports = { createPictureVote };
