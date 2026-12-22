'use strict';

// ── Reading channel history back into achievement events ────────────────────
// Used by `!achievements rebuild` (all of it) and by Member of the Month (one
// month). Reads Discord, writes nothing. Extracted from bot.js so the walk can
// be tested: a rebuild REPLACES everyone's stats with what this returns.

const achievements = require('./achievements');

/** Uploaded files only. Link unfurls arrive later via MESSAGE_UPDATE, which nothing hooks, so counting embeds would make live and rebuild disagree. */
function countMediaAttachments(message) {
    return message.attachments ? message.attachments.size : 0;
}

/** The engine's `parentId` means THREAD parent. A text channel's discord.js parentId is its category — never pass that. */
function threadParentId(channel) {
    return channel && typeof channel.isThread === 'function' && channel.isThread() ? channel.parentId : null;
}

/** Every channel the given tracks count: include lists as written, exclude lists as "every other text channel". */
function channelsFor(guild, tracks) {
    const wanted = new Set();
    for (const t of tracks) {
        const c = t.channels || {};
        if (Array.isArray(c.include)) c.include.forEach((id) => wanted.add(id));
        else if (Array.isArray(c.exclude)) guild.channels.cache.filter((ch) => ch.type === 0 && !c.exclude.includes(ch.id)).forEach((ch) => wanted.add(ch.id));
    }
    return wanted;
}

/**
 * Walk channel history into engine events. Shared by the achievements rebuild
 * (everything) and the monthly award (`since` = the start of the month, with
 * `keepMessages` so it can look up who reacted). A full rebuild must not keep
 * them: that would hold every reacted-to message in the server in memory.
 */
async function collectHistory(guild, wanted, { archAiId, since = 0, keepMessages = false } = {}) {
    const events = [];
    let fetched = 0;
    const skipped = [];
    // Threads and forum posts count for their parent, live — so the replay must walk them too,
    // or every rebuild would wipe what members earned there.
    const targets = [];
    const me = guild.members.me;
    for (const id of wanted) {
        const ch = guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null);
        if (!ch) { skipped.push(id); continue; }
        // A channel the bot cannot read is REPORTED, not replayed as empty — an empty replay would erase what members earned there.
        const perms = me && typeof ch.permissionsFor === 'function' ? ch.permissionsFor(me) : null;
        if (perms && !(perms.has('ViewChannel') && perms.has('ReadMessageHistory'))) { skipped.push(`${ch.name || id} (no read access)`); continue; }
        if (ch.messages && typeof ch.messages.fetch === 'function') targets.push({ ch, parentId: null });
        if (ch.threads && typeof ch.threads.fetchActive === 'function') {
            const active = await ch.threads.fetchActive().catch(() => null);
            if (active) for (const th of active.threads.values()) targets.push({ ch: th, parentId: ch.id });
            const archived = await ch.threads.fetchArchived({ limit: 100 }).catch(() => null);
            if (archived) for (const th of archived.threads.values()) targets.push({ ch: th, parentId: ch.id });
        }
    }
    async function fetchPage(ch, before) {
        for (let attempt = 1; attempt <= 3; attempt++) {
            try { return await ch.messages.fetch({ limit: 100, ...(before ? { before } : {}) }); }
            catch (e) { if (attempt === 3) throw new Error(`#${ch.name || ch.id}: ${e.message}`); await new Promise((r) => setTimeout(r, 1500 * attempt)); }
        }
        return null;
    }
    for (const { ch, parentId } of targets) {
        const keyChannel = parentId || ch.id;
        let before;
        for (let page = 0; page < 200; page++) {                         // ≤ 20k messages per channel
            // A failed page THROWS — replacing everyone's stats with a truncated replay is the one thing a rebuild must never do.
            const batch = await fetchPage(ch, before);
            if (!batch || batch.size === 0) break;
            for (const m of batch.values()) {
                fetched++;
                if (m.createdTimestamp < since) continue;
                if (!achievements.eligibleMessage({ authorBot: m.author.bot, webhookId: m.webhookId, system: m.system, guildId: m.guildId, content: m.content })) continue;
                const repliedUser = m.mentions && m.mentions.repliedUser;
                events.push({ type: 'message', userId: m.author.id, username: m.author.username, channelId: ch.id, parentId, ts: m.createdTimestamp,
                    isReply: Boolean(m.reference && m.reference.messageId), repliedToUserId: repliedUser ? repliedUser.id : null, attachments: countMediaAttachments(m) });
                if (keyChannel === archAiId) {
                    // History cannot tell which messages were answered; a member's message in #arch-ai IS a question.
                    events.push({ type: 'aiQuestion', userId: m.author.id, username: m.author.username, channelId: ch.id, parentId, ts: m.createdTimestamp + 1 });
                }
                if (m.reactions.cache.some((r) => r.count > (r.me ? 1 : 0))) {
                    // Who reacted is not in the history payload; ≥1 reaction (not the bot's own) counts as appreciated once.
                    events.push({ type: 'reaction', messageId: m.id, authorId: m.author.id, authorUsername: m.author.username, reactorId: 'history', channelId: ch.id, parentId, ts: m.createdTimestamp + 1, ...(keepMessages ? { message: m } : {}) });
                }
            }
            before = batch.last().id;
            if (batch.size < 100 || batch.last().createdTimestamp < since) break;
        }
    }
    return { events, fetched, skipped };
}

/** Did anyone other than the author (and bots) react? History only gives counts, so ambiguous posts are looked up. */
async function reactedByOthers(message) {
    const counts = [...message.reactions.cache.values()].map((r) => ({ r, others: r.count - (r.me ? 1 : 0) }));
    // One person can use an emoji once, so two on the same emoji means somebody else did.
    if (counts.some((c) => c.others > 1)) return true;
    for (const { r, others } of counts) {
        if (others < 1) continue;
        const users = await r.users.fetch({ limit: 5 });
        if (users.some((u) => !u.bot && u.id !== message.author.id)) return true;
    }
    return false;
}

module.exports = { countMediaAttachments, threadParentId, channelsFor, collectHistory, reactedByOthers };
