'use strict';

// ── The menu: the Discord half ──────────────────────────────────────────────
// The / commands for members, the panel behind /menu and `!menu`, the standing posts of `!menu post`, the
// button "Show everyone", and the sections of `!help`. The rules and texts are in lib/menu.js and lib/help.js.
//
// An answer is for the one who asked: a whisper. bot.js makes the answers, the same ones as for the `!` commands.
//
// SHOW EVERYONE goes out once. The button goes away before the answer is posted, and comes back when Discord says no.
//
// A STANDING POST IS THERE ONCE. Its place is saved before it is sent, and its buttons have a code. After an error that is no
// clear no, nobody knows whether it arrived: the bot looks for that code, and only after 10 minutes without it there is
// no post. After a restart start() does the same, and it also puts new words or buttons on the posts that are there.
// One that comes even later is found by its button at the next `!menu post` or `!menu remove` in that channel. When there are
// two by then, `!menu post` keeps the newest.

const { Routes } = require('discord.js');
const M = require('./menu');
const H = require('./help');
const { whisper, FAILED } = require('./app-commands');
const { idAt } = require('./hero-vote');
const { LATE } = require('./picture-vote');                // how long after an error a post can still appear

/** A post that Discord did not take away is tried again after this long. */
const REMOVE_AGAIN_MS = 60 * 1000;
/** What did not work at a start is tried again after this long, and so many times. */
const AGAIN_MS = 10 * 60 * 1000, TRIES = 6;
/** So many answers that were shown to everybody are remembered, for a second press at the same moment. */
const SHOWN_KEPT = 500;

/** Discord's "Unknown Channel" and "Unknown Message": deleted. */
const isGone = (e) => e.code === 10003 || e.code === 10008;
/** Discord understood and refused, so nothing happened. After any other error that is not known. */
const isNo = (e) => e.status >= 400 && e.status < 500;

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {object|null} deps.state                      as loaded: { posts }
 * @param {(state: object) => boolean} deps.save        false when the write failed
 * @param {object} deps.answers                         what the `!` commands answer:
 * @param {(user: object, channel: object) => object|Promise<object>} deps.answers.rank    `channel`: where it will stand
 * @param {(user: object, channel: object) => object|Promise<object>} deps.answers.badges
 * @param {(board: string) => object|Promise<object>} deps.answers.board
 * @param {() => string|object} deps.answers.vote       the open picture vote or the last result
 * @param {() => object} deps.answers.records
 * @param {(channel: object) => boolean} deps.mayShow   false where the bot does not answer commands
 * @param {(user: object) => boolean} deps.isOwner
 * @param {(o: { isOwner: boolean }) => object} deps.help   sections() of lib/help.js, with the owner's secret line only for the owner
 * @param {() => object} deps.overview                  the answer to `!help`
 * @param {string} deps.aiUrl                           a link to #arch-ai
 * @param {{ open: (i: object) => Promise<*> }|null} [deps.notify]   what "Notifications" opens. Without it there is no such button
 * @param {() => number} [deps.now]
 * @param {(fn: Function, ms: number) => *} [deps.later]
 */
function createMenu({ client, state: saved, save, answers, mayShow, isOwner, help, overview, aiUrl, notify = null, postCard = (post, answer) => post(answer), now = Date.now, later = (fn, ms) => setTimeout(fn, ms) }) {
    let state = M.readState(saved);
    /** Memory follows the disk: when the write fails, nothing has happened. */
    function commit(next) {
        if (!save(next)) return false;
        state = next;
        return true;
    }
    const mustCommit = (next) => { if (!commit(next)) throw new Error('could not save data/menu.json'); };

    const panel = (mark) => M.panel({ mark, aiUrl, notify: Boolean(notify) });

    // ── The answers ─────────────────────────────────────────────────────────

    const channelOf = (i) => i.channel || { id: i.channelId };                 // a thread the bot has not seen yet is not there
    const make = {
        rank: async (i, userId, how) => answers.rank(await userOf(i, userId), channelOf(i), how),
        badges: async (i, userId) => answers.badges(await userOf(i, userId), channelOf(i)),
        board: (i, board) => answers.board(board),
    };
    const userOf = (i, userId) => (userId === i.user.id ? i.user : client.users.fetch(userId));

    /** May this be shown to everybody here: the bot answers commands in this channel, and both of them may write in it. */
    function canShow({ channel, member, memberPermissions: theirs, appPermissions: ours }) {
        if (!channel || !theirs || !mayShow(channel) || member?.isCommunicationDisabled?.()) return false;
        if (channel.locked && !theirs.has('ManageThreads')) return false;
        const right = channel.isThread?.() ? 'SendMessagesInThreads' : 'SendMessages';
        return theirs.has(right) && Boolean(ours?.has([right, 'EmbedLinks']));
    }
    /** Answers that everybody has seen: the message with it, and what it was. */
    const shown = new Set();
    const keyOf = (i, what, of) => `${i.message?.id}:${what}:${of}`;
    /** For `!forget`: whose rank or badges they were. */
    const about = (id) => [...shown].filter((key) => key.endsWith(`:${id}`));
    const shownAbout = { has: (id) => about(id).length > 0, delete: (id) => about(id).forEach((key) => shown.delete(key)) };

    /** The answer for the one who asked, with the button to show it to everybody. */
    async function withShow(i, what, of, how) {
        const payload = await make[what](i, of, how);
        const buttons = [...(what === 'board' ? [M.otherBoard(of)] : []), ...(canShow(i) && !(i.message && shown.has(keyOf(i, what, of))) ? [M.showButton(what, of)] : [])];
        return M.withButtons(payload, ...buttons);
    }
    /** The rank can take longer than the 3 seconds that Discord waits, because of its picture. */
    async function slowly(i, what, of) {
        await i.deferReply({ flags: M.EPHEMERAL });
        const put = ({ flags = 0, ...payload }) => i.editReply({ allowedMentions: M.NO_PINGS, ...payload, ...(flags & ~M.EPHEMERAL ? { flags: flags & ~M.EPHEMERAL } : {}) });
        await postCard(put, await withShow(i, what, of), () => withShow(i, what, of, { card: false }), i.user.username);
    }
    const quickly = async (i, answer) => i.reply(whisper(await answer));

    /** By its name: what a / command does, and the button of the panel. */
    const open = {
        menu: (i) => quickly(i, panel()),
        rank: (i, user = i.user) => slowly(i, 'rank', user.id),
        badges: (i, user = i.user) => slowly(i, 'badges', user.id),
        board: (i, board = 'community') => quickly(i, withShow(i, 'board', board)),
        events: (i) => quickly(i, M.events(now(), aiUrl)),
        vote: (i) => quickly(i, answers.vote()),
        records: (i) => quickly(i, answers.records()),
    };

    const picked = (i) => i.options.getUser('member') || undefined;
    const run = {
        menu: open.menu, events: open.events, vote: open.vote, records: open.records,
        rank: (i) => open.rank(i, picked(i)),
        badges: (i) => open.badges(i, picked(i)),
        leaderboard: (i) => open.board(i, i.options.getString('board') || undefined),
    };
    const commands = M.COMMANDS.map((data) => ({ data, run: run[data.name] }));

    // ── Show everyone ───────────────────────────────────────────────────────

    /** With the same nonce Discord gives back the message that is there already, so a lost answer can be asked for again. */
    async function sendOnce(channel, payload) {
        try { return await channel.send(payload); } catch (e) { if (isNo(e)) throw e; }
        return channel.send(payload);
    }
    async function show(i, what, of) {
        if (!Object.hasOwn(make, what)) return quickly(i, M.text.oldButton());
        if (!canShow(i)) return quickly(i, M.text.notHere());
        const key = keyOf(i, what, of), before = i.message.components.map((c) => c.toJSON());
        if (shown.has(key)) return i.deferUpdate();
        shown.add(key);
        for (const oldest of shown) { if (shown.size <= SHOWN_KEPT) break; shown.delete(oldest); }
        try { await i.deferUpdate(); } catch (e) { shown.delete(key); throw e; }
        let sending = false;
        try {
            await i.editReply({ components: M.withoutShow(before) }).catch(() => null);       // it can stay: `shown` keeps a second press away
            const payload = await make[what](i, of);
            sending = true;
            const put = (p) => sendOnce(i.channel, { ...M.withLine(p, M.text.sharedBy(i.user.id)), allowedMentions: M.NO_PINGS, nonce: `mn-${i.id}`, enforceNonce: true });
            await postCard(put, payload, () => make[what](i, of, { card: false }), i.user.username);
        } catch (e) {
            const nothingSent = !sending || isNo(e);
            console.error(`❌ Menu: could not show the ${what} in #${i.channel.name || i.channelId}: ${e.message}`);
            if (nothingSent) {
                shown.delete(key);
                await i.editReply({ components: M.asSent(before) }).catch(() => null);
            }
            await i.followUp(whisper(!sending ? FAILED : nothingSent ? M.text.refused() : M.text.notSure()));
        }
    }

    // ── Buttons and menus ───────────────────────────────────────────────────

    const press = {
        ...Object.fromEntries(Object.entries(open).map(([name, fn]) => [name, (i) => fn(i)])),
        notify: (i) => (notify ? notify.open(i) : quickly(i, M.text.oldButton())),
        show,
        to: async (i, board) => (Object.hasOwn(M.BOARDS, board) ? i.update({ allowedMentions: M.NO_PINGS, ...M.instead(await withShow(i, 'board', board)) }) : quickly(i, M.text.oldButton())),
        /** The first section is a new whisper. From there on the next one takes its place. */
        help(i) {
            const owner = isOwner(i.user), all = help({ isOwner: owner }), [key] = i.values;
            if (!Object.hasOwn(all, key)) return quickly(i, M.text.oldButton());
            const payload = H.section(all, key, { isOwner: owner });
            return i.message.flags?.has('Ephemeral') ? i.update({ allowedMentions: M.NO_PINGS, ...M.instead(payload) }) : quickly(i, payload);
        },
    };

    async function interaction(i) {
        const [, what, ...rest] = i.customId.split(':');
        try {
            await (Object.hasOwn(press, what) ? press[what](i, ...rest) : quickly(i, M.text.oldButton()));
        } catch (e) {
            console.error(`❌ Menu, button "${what}": ${e.message}`);
            await (i.deferred || i.replied ? i.followUp(whisper(FAILED)) : i.reply(whisper(FAILED))).catch(() => null);
        }
    }

    // ── Standing posts ──────────────────────────────────────────────────────

    const find = (id) => state.posts.find((p) => p.id === id) || null;
    const patch = (id, change) => mustCommit({ posts: state.posts.map((p) => (p.id === id ? { ...p, ...change } : p)) });
    const drop = (id) => mustCommit({ posts: state.posts.filter((p) => p.id !== id) });
    const urlOf = (p) => `https://discord.com/channels/${p.guildId}/${p.channelId}/${p.messageId}`;
    const inChannel = (channelId) => state.posts.filter((p) => p.channelId === channelId);
    const messagesOf = async (p) => (await client.channels.fetch(p.channelId)).messages;

    // One at a time: two officials must not post the second one while the first one is on its way.
    let turn = Promise.resolve();
    const inTurn = (fn) => { const next = turn.then(fn); turn = next.catch(() => {}); return next; };

    function newId() {
        let t = now();
        while (find(t.toString(36))) t++;
        return t.toString(36);
    }

    /** Look after a post again later. One timer for each. */
    const waiting = new Set();
    function lookAgain(id, ms) {
        if (waiting.has(id)) return;
        waiting.add(id);
        later(() => { waiting.delete(id); return checkAll(); }, ms);
    }
    /** The standing posts among the messages of a channel, as [code, message]. */
    const standingIn = async (channelId, query) => (await client.rest.get(Routes.channelMessages(channelId), { query: new URLSearchParams({ limit: '100', ...query }) }))
        .filter((m) => m.author.id === client.user.id).map((m) => [M.codeOf(m), m]).filter(([code]) => code);

    /** Saved without a message id, because the bot stopped or Discord did not answer. Look for the post. After LATE.ms without one there is none. */
    async function settle(p) {
        const soFar = now() - (p.triedAt || p.at);                             // before the look: what comes while we look does not count as "not there"
        const [, sent] = (await standingIn(p.channelId, { after: idAt(p.at - 60 * 1000) })).find(([code]) => code === p.id) || [];
        if (sent) patch(p.id, { messageId: sent.id, triedAt: undefined });
        else if (soFar >= LATE.ms) drop(p.id);
        else lookAgain(p.id, Math.max(LATE.first, Math.min(soFar, LATE.ms - soFar)));
    }
    /** One that came after we had stopped looking is in no file. Among the last messages of the channel it is found by its button. */
    async function takeOver({ channel, guildId }) {
        for (const [id, m] of await standingIn(channel.id)) if (!find(id)) mustCommit({ posts: [...state.posts, { id, guildId, channelId: channel.id, messageId: m.id, at: now() }] });
    }
    /** One post as it has to be: there, with the words and buttons of today, or taken away. */
    async function check(id) {
        try {
            if (!find(id).messageId) await settle(find(id));
            const p = find(id);
            if (!p || !p.messageId) return;
            if (p.removing) {
                await (await messagesOf(p)).delete(p.messageId);
                return drop(id);
            }
            const there = await client.rest.get(Routes.channelMessage(p.channelId, p.messageId)), wanted = panel(id);
            if (M.look(there.components) !== M.look(wanted.components)) {
                await (await messagesOf(p)).edit(p.messageId, wanted);
                console.log(`👆 The buttons in <#${p.channelId}> are up to date again`);
            }
        } catch (e) {
            if (!isGone(e)) throw e;
            drop(id);                                                          // somebody deleted it, or its channel
        }
    }
    async function checkAll(tries = 1) {
        let again = false;
        await inTurn(async () => {
            for (const { id, channelId } of [...state.posts]) await check(id).catch((e) => {
                const last = isNo(e) || tries >= TRIES;
                console[last ? 'error' : 'warn'](`${last ? '❌' : '⚠️ '} Menu: could not look after the buttons in <#${channelId}>${last ? '' : ' (will retry)'}: ${e.message}`);
                again ||= !last;
            });
        });
        if (again) later(() => checkAll(tries + 1), AGAIN_MS);
    }

    /** Take these posts away. What gets no answer from Discord is tried again later. Returns Discord's no, if there was one: that post stays. */
    async function takeAway(posts) {
        let no = null;
        for (const { id } of posts) {
            patch(id, { removing: true });
            try { await check(id); }
            catch (e) {
                if (isNo(e)) { patch(id, { removing: undefined }); no = e; } else lookAgain(id, REMOVE_AGAIN_MS);
            }
        }
        return no;
    }
    /** The ids of messages go by time. One without an id, because nobody knows yet if it is up, comes last. */
    const newestFirst = (a, b) => Number(b.messageId || 0) - Number(a.messageId || 0);

    const actions = {
        async post(message) {
            const channelId = message.channel.id;
            await takeOver(message);
            for (const p of inChannel(channelId)) {
                if (p.removing && !p.messageId) patch(p.id, { removing: undefined });        // they want it after all
                await check(p.id);                                             // somebody may have deleted it by hand
            }
            const [up, ...others] = inChannel(channelId).sort(newestFirst);
            if (up && !up.messageId) return M.text.postNotSure();
            if (up) {
                await takeAway(others);                                        // also one that is still on its way
                return M.text.already(...inChannel(channelId).filter((p) => p.messageId && !p.removing).map(urlOf));
            }
            const id = newId();
            mustCommit({ posts: [...state.posts, { id, guildId: message.guildId, channelId, messageId: null, at: now() }] });
            try {
                const { id: messageId } = await message.channel.send({ ...panel(id), nonce: `mn-${id}`, enforceNonce: true });
                patch(id, { messageId });
            } catch (e) {
                if (isNo(e)) { drop(id); return M.text.postRefused(e.message); }
                console.warn(`⚠️  Menu: it is not known yet if the buttons are up in <#${channelId}>: ${e.message}`);
                if (!find(id).messageId) patch(id, { triedAt: now() });
                await settle(find(id)).catch(() => lookAgain(id, LATE.first));
            }
            return find(id)?.messageId ? M.text.posted(urlOf(find(id))) : M.text.postNotSure();
        },
        async remove(message) {
            const here = () => inChannel(message.channel.id);
            await takeOver(message).catch((e) => { if (!here().length) throw e; });         // what is in our file can go all the same
            if (!here().length) return M.text.noneHere(state.posts.filter((p) => p.messageId).map(urlOf));
            const no = await takeAway(here());
            if (no) return M.text.removeRefused(no.message);
            return here().length ? M.text.removeLater() : M.text.removed();
        },
    };

    /** The answer to `!menu <argText>`. Ask needs() first who may run it. Never throws. */
    async function command(message, argText) {
        const action = M.actionOf(argText), reply = (answer) => message.reply({ ...(typeof answer === 'string' ? { content: answer } : answer), allowedMentions: { ...M.NO_PINGS, repliedUser: true } });
        try { return await reply(action ? await inTurn(() => actions[action](message)) : panel()); }
        catch (e) {
            console.error(`❌ !menu ${action || ''}: ${e.message}`);
            return reply(M.text.failed(e.message)).catch(() => null);
        }
    }
    /** `!help` */
    const helpCommand = (message) => message.reply({ ...overview(), allowedMentions: { ...M.NO_PINGS, repliedUser: true } });

    return { commands, interaction, command, helpCommand, needs: (argText) => (M.actionOf(argText) ? 'admin' : null), start: () => checkAll(), state: () => state, shown: shownAbout };
}

module.exports = { createMenu };
