'use strict';

// ── New members: the Discord half ───────────────────────────────────────────
// Somebody joins: they get the ArchAddict role, a post in #general with the 🤖 for AI access, a line in
// #cross-server so that people talk to them, and a private message. For 7 days the bot then remembers whether
// they wrote something, and after that only the numbers. The rules are in lib/newcomers.js, the texts in lib/welcome.js.
//
// NEVER TWICE, AND NOTHING IS LOST: a member is saved before the first step, and every step once it is done. After a
// restart the open ones are done, and each looks first whether its message is there already. start() also finds who
// joined while the bot was away. When Discord says no, a step is over; when it says nothing, tick() tries it again.
//
// FORGOTTEN (`!forget`): removeMember() counts them and takes the row out. Without the row they look like somebody whom
// the bot has missed, so `wasForgotten` has to say no. When they join again after that, they get the whole welcome like
// anybody else. The row is there again for 7 days so that it comes only once, but nothing about them is counted.
//
// THEY WROTE IN THE TRAP CHANNEL (`isCaught`): most are spam bots, so nobody is asked to say hi to them. What is left of
// the welcome waits. If an official lets them go within the day, tick() sends it.

const { Routes, SnowflakeUtil } = require('discord.js');
const N = require('./newcomers');
const W = require('./welcome');
const { resolveChannel } = require('./channel-post');

/** Unknown Member and Unknown User. */
const isGone = (e) => e.code === 10007 || e.code === 10013;
/**
 * Discord understood and refused, and not only for now (too fast, not signed in). Anything else can still work later, and
 * the message may be there. Not by `code`: no answer in time has one too, the 20 of every AbortError.
 */
const isNo = (e) => e.status >= 400 && e.status < 500 && ![401, 429].includes(e.status) && e.code !== 40003;

/** The line for #debug-logs when Discord refuses a step. None for the private message: many people take none. */
const REFUSED = {
    role: '⚠️ **Welcome role** — Failed to add ArchAddict for',
    general: '❌ **Welcome #general failed** — no welcome there for',
    hello: '❌ **Welcome #cross-server failed** — no line there for',
};

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {() => import('discord.js').Guild|undefined} deps.server
 * @param {object|null} deps.state                      what was saved last
 * @param {(state: object) => boolean} deps.save
 * @param {(text: string) => Promise<*>} deps.report    a line for #debug-logs
 * @param {string} deps.emoji                           the one that gives AI access
 * @param {() => string} deps.generalId
 * @param {() => string} deps.crossServerId
 * @param {object} [deps.under]                         a row of buttons under the post in #general
 * @param {(messageId: string) => void} deps.onPost     the 🤖 under this message has to give the role
 * @param {(messageId: string, info: object) => void} deps.onDm   the ⚔️ under this private message has to work
 * @param {(userId: string) => boolean} [deps.isCaught]                   an official still has to decide about them
 * @param {(userId: string) => boolean} [deps.isCounted]                  false for somebody who asked to be forgotten
 * @param {(userId: string, at: number) => boolean} [deps.wasForgotten]   what happened at `at` is from before that
 * @param {() => number} [deps.now]
 */
function createNewcomers({ client, server, state: saved, save, report, emoji, generalId, crossServerId, under = null, onPost, onDm, isCaught = () => false, isCounted = () => true, wasForgotten = () => false, now = Date.now }) {
    let state = N.readState(saved, now());
    const commit = (next) => { if (next !== state) { state = next; save(state); } };
    const nameOf = (member) => `<@${member.id}> (${member.user.username})`;
    /** Discord makes no second message with the same one within minutes, also when it is slow and discord.js tries again. */
    const once = (member, step) => ({ nonce: `nc-${member.id}-${step}`, enforceNonce: true });

    /** Not with sendToChannel() of bot.js: that turns every error into null, and here a no and a lost answer are not the same. */
    const send = async (channelId, payload) => (await resolveChannel({ fetchChannel: (id) => client.channels.fetch(id), channelId })).send(payload);

    /** Our own message that fits, sent since they joined, as something the 🤖 or ⚔️ can go under. */
    async function findSent(channelId, member, fits) {
        let after = SnowflakeUtil.generate({ timestamp: state.people[member.id].at - 60_000 }).toString(), page, found;
        do {                                         // each page has the 100 messages that came after it, newest first
            page = await client.rest.get(Routes.channelMessages(channelId), { query: new URLSearchParams({ after, limit: '100' }) });
            found = page.find((m) => m.author.id === client.user.id && fits(m));
            after = page[0]?.id;
        } while (!found && page.length === 100);
        return found && { id: found.id, react: (e) => client.rest.put(Routes.channelMessageOwnReaction(channelId, found.id, encodeURIComponent(e))) };
    }

    /**
     * One step each: returns { line, more }, a line for #debug-logs and what a later step has to know, or throws what
     * Discord threw. `again`: it may have been done already.
     */
    const steps = {
        async role(member) {
            const role = member.guild.roles.cache.find((r) => r.name === 'ArchAddict');
            if (role && !member.roles.cache.has(role.id)) await member.roles.add(role);
            return {};
        },

        async general(member, again) {
            const { title, description, footer } = W.publicWelcome({ memberMention: `<@${member.id}>`, username: member.user.username, emoji });
            const embed = { title, description, color: 0x00ff88, thumbnail: { url: member.user.displayAvatarURL() }, footer: { text: footer }, timestamp: new Date(now()).toISOString() };
            const sent = (again && await findSent(generalId(), member, (m) => W.isPublicWelcome(m, member.id)))
                || await send(generalId(), { embeds: [embed], ...(under ? { components: [under] } : {}), ...once(member, 'g') });
            onPost(sent.id);
            const problem = await sent.react(emoji).then(() => '', (e) => ` — ⚠️ the ${emoji} under it is missing (${e.message}), so they have to add it themselves for AI access`);
            return { more: { post: sent.id }, line: `👋 **Welcome #general** — ${nameOf(member)} — msg \`${sent.id}\`${problem}` };
        },

        async hello(member, again) {
            if (!N.getsHello(state, member.id)) return {};
            if (again && await findSent(crossServerId(), member, (m) => W.isHello(m, member.id))) return {};
            await send(crossServerId(), { content: W.hello(member.id), allowedMentions: { users: [member.id] }, ...once(member, 'h') });
            return {};
        },

        async dm(member, again) {
            const { post } = state.people[member.id], guildId = member.guild.id;
            const { title, description, footer } = W.dmWelcome({ username: member.user.username, emoji, guildId, postUrl: post && `https://discord.com/channels/${guildId}/${generalId()}/${post}` });
            const sent = (again && await findSent((await member.user.createDM()).id, member, (m) => W.isDmWelcome(m, client.user.id)))
                || await member.user.send({ embeds: [{ title, description, color: 0x5a017a, footer: { text: footer } }], ...once(member, 'd') });
            onDm(sent.id, { userId: member.id, username: member.user.username });
            await sent.react('⚔️');                // last: one that the member adds works as well
            return {};
        },
    };

    /** Who is being welcomed right now, each with the promise of it, so that tick() does not do the same at the same time. */
    const busy = new Map();
    async function welcome(member, again) {
        if (busy.has(member.id)) return;
        const work = allSteps(member, again).finally(() => busy.delete(member.id));
        busy.set(member.id, work);
        await work;
    }
    async function allSteps(member, again) {
        for (const step of N.todoOf(state, member.id)) {
            if (!N.todoOf(state, member.id).includes(step)) continue;           // they were forgotten during the step before
            if (step !== 'role' && isCaught(member.id)) return;
            try {
                const { line, more } = await steps[step](member, again);
                commit(N.done(state, member.id, step, more));
                if (line) await report(line);
            } catch (e) {
                // They left already: nobody is asked to say hi to them. The steps stay open in case they come back.
                if (isGone(e)) return console.log(`👋 ${member.user.username} left before the welcome, step "${step}"`);
                if (!isNo(e)) { console.error(`❌ Welcome, step "${step}" for ${member.user.username} (tried again within the hour): ${e.message}`); continue; }
                commit(N.done(state, member.id, step));
                if (REFUSED[step]) await report(`${REFUSED[step]} ${nameOf(member)}: ${e.message}`);
            }
        }
    }

    /**
     * Somebody joined. Whoever comes back within 7 days gets the role again, which they lost by leaving, and no second
     * welcome. `again`: an older version of the bot may have welcomed them, or this one before it could save it.
     */
    async function arrived(member, again) {
        if (member.user.bot) return;
        const at = member.joinedTimestamp || now(), known = Boolean(state.people[member.id]);
        commit(known ? N.back(state, member.id, at) : N.join(state, member.id, at, { uncounted: !isCounted(member.id) }));
        await welcome(member, again || known);
    }

    /** Somebody wrote in the server. Discord also writes a message in their name when they join: that is none of theirs. */
    function wrote(message) {
        if (message.guildId && !message.system) commit(N.wrote(state, message.author.id, now()));
    }

    /** What a restart or an error left open, and whose 7 days are over. */
    async function tick() {
        for (const [id, person] of Object.entries(state.people)) {
            // Forgotten, and the bot was stopped before that was done: nothing goes out to them any more.
            if (N.todoOf(state, id).length && (N.isTooLate(person, now()) || wasForgotten(id, person.back ?? person.at))) commit(N.stop(state, id));
            const over = N.isOver(person, now());
            if (!over && (busy.has(id) || !N.todoOf(state, id).length)) continue;
            try {
                const member = await server().members.fetch({ user: id, force: true }).catch((e) => { if (isGone(e)) return null; throw e; });
                if (over) commit(N.count(state, id, { left: !member, now: now() }));
                else if (member) await welcome(member, true);
            } catch (e) {
                console.warn(`⚠️  New member ${id}: ${e.message}. Tried again within the hour`);
                // The privacy page says 7 days. Whoever Discord cannot be asked about counts as still here.
                if (now() - person.at >= N.WEEK_MS + 24 * 60 * 60 * 1000) commit(N.count(state, id, { left: false, now: now() }));
            }
        }
    }

    /**
     * Everybody in the server, asked for in pages. Not with members.fetch(): Discord answers that only once in 30 seconds,
     * and the contributor ranks ask that way during the same boot.
     */
    async function everybody() {
        const all = [];
        for (let page; !page || page.size === 1000;) {
            page = await server().members.list({ limit: 1000, after: all.at(-1)?.id, cache: false });
            all.push(...page.values());
        }
        return all;
    }

    /** Once after a start: go on where the bot stopped, and welcome who joined while it was away. */
    async function start() {
        save(state);                                 // `since` has to survive the next restart
        if (!server()) return;
        await tick();
        const all = await everybody(), t = now();   // one time for all of them: nobody may get too late while others are welcomed
        const isMissed = ({ id, joinedTimestamp: at }) => !wasForgotten(id, at) && (state.people[id]
            ? at > (state.people[id].back ?? state.people[id].at)      // left and came back
            : at >= state.since && !N.isTooLate({ at }, t));
        const missed = all.filter(isMissed).sort((a, b) => a.joinedTimestamp - b.joinedTimestamp);
        for (const member of missed) if (isMissed(member)) await arrived(member, true);       // each one takes a while
    }

    /** The line for the weekly report. A bot that was away counts first whose 7 days ended in the meantime. */
    async function weekLine() {
        await tick();
        return N.weekLine(state, now());
    }

    /** `!forget`: nothing more is sent to them, the step that is running ends, and then they are only a number. */
    async function removeMember(id) {
        commit(N.stop(state, id));
        await Promise.resolve(busy.get(id)).catch(() => {});
        if (!state.people[id]) return;
        // When Discord does not say that they left, they count as still here, like in tick().
        const left = await server().members.fetch({ user: id, force: true }).then(() => false, isGone);
        commit(N.count(state, id, { left, now: now() }));
    }
    /** For `!forget` too: a clean state in the place of this one. Always saved, because the file can have something in it that the memory does not. False when that failed. */
    function replace(next) {
        state = next;
        return save(state) !== false;
    }

    return { joined: (member) => arrived(member, false), wrote, tick, start, weekLine, state: () => state, replace, removeMember };
}

module.exports = { createNewcomers };
