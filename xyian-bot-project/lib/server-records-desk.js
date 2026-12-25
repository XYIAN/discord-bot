'use strict';

// ── Server records: the Discord half ────────────────────────────────────────
// What each command does with a message. The rules and every text are in
// lib/server-records.js. bot.js hands in what only it has (permissions, channels,
// the badge store) and routes the commands here, so the monolith stays small.
//
// In every handler the check, the save and the badge happen before the first
// `await`. Two officials approving at the same moment are therefore handled one
// after the other, and the second sees what the first one did.

const R = require('./server-records');

/**
 * @param {object} deps
 * @param {() => object} deps.load               the saved ledger, or an empty one
 * @param {(state: object) => boolean} deps.save  false when the write failed
 * @param {(message: object) => boolean} deps.hasImage
 * @param {(payload: object) => Promise<object|null>} deps.sendToReview  asks the officials, where suggestions go too; null when it could not post
 * @param {(payload: object) => Promise<object|null>} deps.sendToLog     a line that asks nobody for anything
 * @param {(member: object) => boolean} deps.isModerator  may approve and reject
 * @param {(member: object) => boolean} deps.isAdmin      may remove
 * @param {(message: object, cmd: string, who: string) => Promise} deps.deny
 * @param {{moderator: string, admin: string}} deps.roleNames  who `deny` says can
 * @param {string} deps.feedId                   where records are announced
 * @param {string} deps.publicChannelId          named when a record was sent where not everyone can look
 * @param {string} deps.commandChannelId         named when a command was typed in #general
 * @param {(channel: object) => boolean} deps.isGeneral  `!approve` and `!reject` are ignored there
 * @param {(id: string) => Promise<object|null>} deps.fetchChannel
 * @param {(id: string) => Promise<object|null>} deps.fetchUser
 * @param {(held: object, opts?: {revokeFor: string}) => {unlocked: object[], revoked: object[]}} deps.syncBadges  saves what it changes
 * @param {(channel: object, guild: object, unlocked: object[], named: object) => Promise} deps.announceUnlocks
 * @param {() => number} [deps.now]
 */
function createRecordDesk(deps) {
    const now = deps.now || Date.now;
    let state = deps.load();
    if (!state || !Array.isArray(state.entries)) state = R.emptyState();

    /** Memory follows the disk: when the write fails, nothing has happened. */
    function commit(next) {
        if (!deps.save(next)) return false;
        state = next;
        return true;
    }

    /** Texts name members with a mention, so that a name is always current. It must not ping them. */
    const reply = (message, payload) => message.reply({ ...(typeof payload === 'string' ? { content: payload } : payload), allowedMentions: { parse: [], repliedUser: true } });
    const official = (message) => ({ id: message.author.id, name: message.author.username });
    const reasonFrom = (argText) => argText.trim().split(/\s+/).slice(1).join(' ').slice(0, 500) || 'No reason given';

    /**
     * The message link is the only proof a record has, so everyone has to be able to
     * open it. discord.js answers for a thread with its parent's permissions; only a
     * private thread (type 12) is closed while its parent is open.
     */
    function isPublic({ channel, guild }) {
        const everyone = channel.permissionsFor(guild.roles.everyone);
        return channel.type !== 12 && Boolean(everyone && everyone.has('ViewChannel'));
    }

    async function submit(message, argText) {
        if (!argText.trim()) return reply(message, R.text.usage());
        if (!message.guild) return reply(message, R.text.serverOnly());
        if (!isPublic(message)) return reply(message, R.text.privateChannel(deps.publicChannelId));
        const { type, valueText } = R.parseSubmission(argText);
        if (!type) return reply(message, R.text.unknownType());
        if (!valueText) return reply(message, R.text.missingValue(type));
        const value = R.parseValue(valueText, type.unit);
        if (value === null) return reply(message, R.text.badValue(type));

        const sent = R.submit(state, {
            typeId: type.id, value, userId: message.author.id, username: message.author.username,
            link: message.url, channelId: message.channel.id, now: now(),
        });
        // Before the image check: no point in fetching a screenshot for something that is no record.
        if (!sent.ok) return reply(message, sent.reason === 'not-better' ? R.text.notBetter(type, sent.current, message.author.id) : R.text.dailyLimit());
        if (!deps.hasImage(message)) return reply(message, R.text.missingImage(type, value));
        if (!commit(sent.state)) return reply(message, R.text.notSaved());
        const posted = await deps.sendToReview({ content: R.text.review(sent), allowedMentions: { parse: [] } });
        return reply(message, R.text.submitted(sent, deps.feedId, Boolean(posted)));
    }

    async function list(message, argText) {
        if (deps.hasImage(message)) return submit(message, argText);          // "!records tower 4120" with a screenshot is a submission
        const word = argText.trim().toLowerCase();
        if (word === 'pending') {
            if (!deps.isModerator(message.member)) return deps.deny(message, 'records pending', deps.roleNames.moderator);
            if (deps.isGeneral(message.channel)) return reply(message, R.text.pendingElsewhere(deps.commandChannelId));
            return reply(message, { embeds: [R.pendingEmbed(state)] });
        }
        if (!word) return reply(message, { embeds: [R.recordsEmbed(state)] });
        const { type } = R.parseSubmission(word);
        return reply(message, type ? { embeds: [R.historyEmbed(state, type)] } : R.text.unknownType());
    }

    /** Post to #achievements, or to the channel the member used when that fails. Returns the channel, or null. */
    async function announce(entry, previous, badges) {
        for (const id of [deps.feedId, entry.channelId]) {
            const channel = await deps.fetchChannel(id);
            if (!channel) { console.error(`❌ Server record R${entry.id}: channel ${id} is not reachable`); continue; }
            try { await channel.send(R.announcement(entry, previous, badges)); return channel; }
            catch (e) { console.error(`❌ Server record R${entry.id}: announcement failed in #${channel.name || id}: ${e.message}`); }
        }
        return null;
    }

    /** `!approve R5`. bot.js has checked the moderator role, as for a suggestion. */
    async function approve(message, argText) {
        const done = R.approve(state, R.parseRecordId(argText), { by: official(message), now: now() });
        if (!done.ok) {
            return reply(message, {
                unknown: () => R.text.unknownId(),
                settled: () => R.text.settled(done.entry),
                own: () => R.text.own(),
                'not-better': () => R.text.overtaken(done.entry, done.current),
            }[done.reason]());
        }
        if (!commit(done.state)) return reply(message, R.text.notSaved());
        const { unlocked } = deps.syncBadges(R.recordsHeld(state));

        const mine = unlocked.filter((u) => u.userId === done.entry.userId);
        const channel = await announce(done.entry, done.previous, mine.map((u) => u.achievement));
        // The announcement names the badge, so announceUnlocks only adds the DM (its rule for a thank-you badge).
        await deps.announceUnlocks(channel || message.channel, message.guild, unlocked, channel ? { userId: done.entry.userId, quiet: false } : null);
        return reply(message, R.text.approved(done.entry, channel && channel.id));
    }

    /** `!reject R5 <reason>` */
    async function reject(message, argText) {
        const done = R.reject(state, R.parseRecordId(argText), { by: official(message), now: now(), reason: reasonFrom(argText) });
        if (!done.ok) return reply(message, done.reason === 'unknown' ? R.text.unknownId() : R.text.settled(done.entry));
        if (!commit(done.state)) return reply(message, R.text.notSaved());
        let told = false;
        try {
            const user = await deps.fetchUser(done.entry.userId);
            await user.send({ content: R.text.rejectedDm(done.entry), allowedMentions: { parse: [] } });
            told = true;
        } catch { /* DMs closed: the reply says so */ }
        return reply(message, R.text.rejected(done.entry, told));
    }

    /** `!removerecord R5 [reason]`, admins only. */
    async function remove(message, argText) {
        if (!deps.isAdmin(message.member)) return deps.deny(message, 'removerecord', deps.roleNames.admin);
        const id = R.parseRecordId(argText);
        if (id === null) return reply(message, R.text.removeUsage());
        const done = R.remove(state, id, { by: official(message), now: now(), reason: reasonFrom(argText) });
        if (!done.ok) return reply(message, done.reason === 'unknown' ? R.text.unknownId() : R.text.notApproved(done.entry));
        if (!commit(done.state)) return reply(message, R.text.notSaved());
        const { revoked } = deps.syncBadges(R.recordsHeld(state), { revokeFor: done.entry.userId });
        const summary = R.text.removed(done, revoked.map((r) => r.achievement));
        await deps.sendToLog({ content: `${summary}\nBy ${message.author.username} (${message.author.id}). Reason: ${reasonFrom(argText)}`, allowedMentions: { parse: [] } });
        return reply(message, summary);
    }

    /** `!forget` puts a ledger without somebody in the place of this one. The badges follow, as after `!removerecord`. False when it could not be saved. */
    function replace(next, forgotten) {
        if (!commit(next)) return false;
        deps.syncBadges(R.recordsHeld(state), { revokeFor: forgotten });
        return true;
    }

    return {
        submit, list, approve, reject, remove, replace,
        isRecordId: (argText) => R.parseRecordId(argText) !== null,
        held: () => R.recordsHeld(state),
        /** The answer to `!records`, for /records. */
        board: () => ({ embeds: [R.recordsEmbed(state)] }),
    };
}

module.exports = { createRecordDesk };
