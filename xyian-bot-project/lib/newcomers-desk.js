'use strict';

// ── New members: the Discord half ───────────────────────────────────────────
// Somebody joins: they get the ArchAddict role, a post in #general with the 🤖 for AI access, a line in
// #cross-server so that people talk to them, and a private message. For 7 days the bot then remembers whether
// they wrote something, and after that only the numbers. The rules are in lib/newcomers.js, the texts in lib/welcome.js.
//
// NEVER TWICE, AND NOTHING IS LOST: a member is saved before the first step, and every step once it is done. After a
// restart the open ones are done, and each looks first whether its message is there already. start() also finds who
// joined while the bot was away.

const { Routes, SnowflakeUtil } = require('discord.js');
const N = require('./newcomers');
const W = require('./welcome');

/** Unknown Member and Unknown User. */
const isGone = (e) => e.code === 10007 || e.code === 10013;
/** Discord said no. Anything else, for example no answer, can still work later. */
const isNo = (e) => Number.isInteger(e.code);

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {() => import('discord.js').Guild|undefined} deps.server
 * @param {object|null} deps.state                      what was saved last
 * @param {(state: object) => boolean} deps.save
 * @param {(text: string) => Promise<*>} deps.report    a line for #debug-logs
 * @param {string} deps.emoji                           the one that gives AI access
 * @param {{id: () => string, send: Function}} deps.general       #general. `send` gives the message, or null after saying why in the log
 * @param {{id: () => string, send: Function}} deps.crossServer   the same for #cross-server
 * @param {(messageId: string) => void} deps.onPost     the 🤖 under this message has to give the role
 * @param {(messageId: string, info: object) => void} deps.onDm   the ⚔️ under this private message has to work
 * @param {() => number} [deps.now]
 */
function createNewcomers({ client, server, state: saved, save, report, emoji, general, crossServer, onPost, onDm, now = Date.now }) {
    let state = N.readState(saved, now());
    const commit = (next) => { if (next !== state) { state = next; save(state); } };
    const nameOf = (member) => `<@${member.id}> (${member.user.username})`;
    /** Discord makes no second message with the same one within minutes, also when it is slow and discord.js tries again. */
    const once = (member, step) => ({ nonce: `nc-${member.id}-${step}`, enforceNonce: true });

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
     * One step each: returns { line, more }, a line for #debug-logs and what a later step has to know.
     * `again`: it may have been done already. A step that throws stays open, and tick() tries it again.
     */
    const steps = {
        async role(member) {
            const role = member.guild.roles.cache.find((r) => r.name === 'ArchAddict');
            try { if (role && !member.roles.cache.has(role.id)) await member.roles.add(role); }
            catch (e) { return { line: `⚠️ **Welcome role** — Failed to add ArchAddict for ${nameOf(member)}: ${e.message}` }; }
            return {};
        },

        async general(member, again) {
            const { title, description, footer } = W.publicWelcome({ memberMention: `<@${member.id}>`, username: member.user.username, emoji });
            const embed = { title, description, color: 0x00ff88, thumbnail: { url: member.user.displayAvatarURL() }, footer: { text: footer }, timestamp: new Date(now()).toISOString() };
            const sent = (again && await findSent(general.id(), member, (m) => W.isPublicWelcome(m, member.id)))
                || await general.send({ embeds: [embed], ...once(member, 'g') });
            if (!sent) return { line: `❌ **Welcome #general failed** — ${nameOf(member)} got no welcome there. The line above says why.` };
            onPost(sent.id);
            const problem = await sent.react(emoji).then(() => '', (e) => ` — ⚠️ the ${emoji} under it is missing (${e.message}), so they have to add it themselves for AI access`);
            return { more: { post: sent.id }, line: `👋 **Welcome #general** — ${nameOf(member)} — msg \`${sent.id}\`${problem}` };
        },

        async hello(member, again) {
            if (!N.getsHello(state, member.id)) return {};
            if (again && await findSent(crossServer.id(), member, (m) => W.isHello(m, member.id))) return {};
            await crossServer.send({ content: W.hello(member.id), allowedMentions: { users: [member.id] }, ...once(member, 'h') });
            return {};
        },

        async dm(member, again) {
            const { post } = state.people[member.id], guildId = member.guild.id;
            const { title, description, footer } = W.dmWelcome({ username: member.user.username, emoji, guildId, postUrl: post && `https://discord.com/channels/${guildId}/${general.id()}/${post}` });
            try {
                const sent = (again && await findSent((await member.user.createDM()).id, member, (m) => W.isDmWelcome(m, client.user.id)))
                    || await member.user.send({ embeds: [{ title, description, color: 0x5a017a, footer: { text: footer } }], ...once(member, 'd') });
                onDm(sent.id, { userId: member.id, username: member.user.username });
                await sent.react('⚔️');            // last: one that the member adds works as well
            } catch (e) { if (!isNo(e)) throw e; }   // they do not take private messages
            return {};
        },
    };

    /** Who is being welcomed right now, so that tick() does not do the same at the same time. */
    const busy = new Set();
    async function welcome(member, again) {
        if (busy.has(member.id)) return;
        busy.add(member.id);
        try {
            for (const step of N.todoOf(state, member.id)) {
                try {
                    const { line, more } = await steps[step](member, again);
                    commit(N.done(state, member.id, step, more));
                    if (line) await report(line);
                } catch (e) {
                    console.error(`❌ Welcome, step "${step}" for ${member.user.username} (tried again within the hour): ${e.message}`);
                }
            }
        } finally { busy.delete(member.id); }
    }

    /** Somebody joined. Whoever comes back within 7 days gets the role again, which they lost by leaving, and no second welcome. */
    async function joined(member) {
        if (member.user.bot) return;
        if (state.people[member.id]) {
            const { line } = await steps.role(member);
            if (line) await report(line);
            return;
        }
        commit(N.join(state, member.id, member.joinedTimestamp || now()));
        await welcome(member, false);
    }

    /** Somebody wrote in the server. Discord also writes a message in their name when they join: that is none of theirs. */
    function wrote(message) {
        if (message.guildId && !message.system) commit(N.wrote(state, message.author.id, now()));
    }

    /** What a restart or an error left open, and whose 7 days are over. */
    async function tick() {
        for (const [id, person] of Object.entries(state.people)) {
            if (N.todoOf(state, id).length && N.isTooLate(person, now())) commit(N.stop(state, id));
            const over = N.isOver(person, now());
            if (!over && (busy.has(id) || !N.todoOf(state, id).length)) continue;
            try {
                const member = await server().members.fetch({ user: id, force: true }).catch((e) => { if (isGone(e)) return null; throw e; });
                if (over) commit(N.count(state, id, { left: !member, now: now() }));
                else if (member) await welcome(member, true);
                else commit(N.stop(state, id));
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
        const missed = (await everybody())
            .filter((m) => m.joinedTimestamp >= state.since && !N.isTooLate({ at: m.joinedTimestamp }, now()) && !state.people[m.id])
            .sort((a, b) => a.joinedTimestamp - b.joinedTimestamp);
        for (const member of missed) await joined(member);
    }

    return { joined, wrote, tick, start, weekLine: () => N.weekLine(state, now()) };
}

module.exports = { createNewcomers };
