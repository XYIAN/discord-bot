'use strict';

// ── Reading channel history back into achievement events ────────────────────
// Used by `!achievements rebuild` (all of it) and by Member of the Month (one
// month). Reads Discord, writes nothing. Extracted from bot.js so the walk can
// be tested: a rebuild REPLACES everyone's stats with what this returns.

const achievements = require('./achievements');
const { thankedMember } = require('./thanks');
const archAiIntake = require('./arch-ai-intake');

/** Uploaded files only. Link unfurls arrive later via MESSAGE_UPDATE, which nothing hooks, so counting embeds would make live and rebuild disagree. */
function countMediaAttachments(message) {
    return message.attachments ? message.attachments.size : 0;
}

/** The engine's `parentId` means THREAD parent. A text channel's discord.js parentId is its category — never pass that. */
function threadParentId(channel) {
    return channel && typeof channel.isThread === 'function' && channel.isThread() ? channel.parentId : null;
}

/** Who a discord.js message thanks, or null. */
function thankedBy(message) {
    const { repliedUser, users } = message.mentions || {};
    return thankedMember({ content: message.content, authorId: message.author.id, repliedUser, mentioned: users ? [...users.values()] : [] });
}

/**
 * One message as the engine sees it. The live hook and the replay both build it
 * here: a rebuild REPLACES the live counts, so the two have to agree. The text
 * stays behind; only who was thanked leaves this function.
 */
function messageEvent(message, { channelId, parentId }) {
    const repliedUser = message.mentions && message.mentions.repliedUser;
    const thanked = thankedBy(message);
    return {
        type: 'message', messageId: message.id, userId: message.author.id, username: message.author.username, channelId, parentId, ts: message.createdTimestamp,
        isReply: Boolean(message.reference && message.reference.messageId), repliedToUserId: repliedUser ? repliedUser.id : null,
        attachments: countMediaAttachments(message),
        thankedUserId: thanked ? thanked.id : null, thankedUsername: thanked ? thanked.username : null,
    };
}

/** What decide() in lib/arch-ai-intake.js needs to know about a discord.js message. The live handler and the replay both read it here. */
function intakeFacts(message, botId) {
    const { repliedUser, users } = message.mentions || {};
    return {
        content: message.content, authorId: message.author.id, repliedUser,
        mentionsBot: Boolean(botId && users && users.has(botId)),
        thanksMember: Boolean(thankedBy(message)),
        hasImage: archAiIntake.extractImageUrls(message).length > 0,
    };
}

/** Channel types an exclude list covers: text, announcement, forum. Live, a forum post counts for Community, so the replay must read forums too. */
const POSTABLE = new Set([0, 5, 15]);

/** Every channel the given tracks count: include lists as written, exclude lists as "every other channel people post in". */
function channelsFor(guild, tracks) {
    const wanted = new Set();
    for (const t of tracks) {
        const c = t.channels || {};
        if (Array.isArray(c.include)) c.include.forEach((id) => wanted.add(id));
        else if (Array.isArray(c.exclude)) guild.channels.cache.filter((ch) => POSTABLE.has(ch.type) && !c.exclude.includes(ch.id)).forEach((ch) => wanted.add(ch.id));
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
    // Anything that keeps failing THROWS. A rebuild replaces everyone's stats and the monthly award is settled
    // once, so neither may run on a history that is quietly missing something.
    async function attempt(name, fn) {
        for (let n = 1; ; n++) {
            try { return await fn(); }
            catch (e) { if (n === 3) throw new Error(`#${name}: ${e.message}`); await new Promise((r) => setTimeout(r, 1500 * n)); }
        }
    }
    for (const id of wanted) {
        const ch = guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null);
        if (!ch) { skipped.push(id); continue; }
        // A channel the bot cannot read is REPORTED, not replayed as empty — an empty replay would erase what members earned there.
        const perms = me && typeof ch.permissionsFor === 'function' ? ch.permissionsFor(me) : null;
        if (perms && !(perms.has('ViewChannel') && perms.has('ReadMessageHistory'))) { skipped.push(`${ch.name || id} (no read access)`); continue; }
        if (ch.messages && typeof ch.messages.fetch === 'function') targets.push({ ch, parentId: null });
        if (ch.threads && typeof ch.threads.fetchActive === 'function') {
            const active = await attempt(ch.name || id, () => ch.threads.fetchActive());
            for (const th of active.threads.values()) targets.push({ ch: th, parentId: ch.id });
            const archived = await attempt(ch.name || id, () => ch.threads.fetchArchived({ limit: 100 }));
            for (const th of archived.threads.values()) targets.push({ ch: th, parentId: ch.id });
            if (archived.hasMore) skipped.push(`${ch.name || id} (threads past the newest 100 archived)`);
        }
    }
    for (const { ch, parentId } of targets) {
        let before;
        for (let page = 0; page < 200; page++) {                         // ≤ 20k messages per channel
            const batch = await attempt(ch.name || ch.id, () => ch.messages.fetch({ limit: 100, ...(before ? { before } : {}) }));
            if (!batch || batch.size === 0) break;
            for (const m of batch.values()) {
                fetched++;
                if (m.createdTimestamp < since) continue;
                if (!achievements.eligibleMessage({ authorBot: m.author.bot, webhookId: m.webhookId, system: m.system, guildId: m.guildId, content: m.content })) continue;
                const evt = messageEvent(m, { channelId: ch.id, parentId });
                events.push(evt);
                // A question is what the bot would answer, by the rule it uses live: in the channel itself, not in
                // its threads. History does not say who had the AI role back then, so everyone counts as if they had it.
                // Nor whom the bot had just answered: a question in a reply to another member (`inConversation`) is not counted here.
                if (ch.id === archAiId && archAiIntake.decide({ ...intakeFacts(m, me && me.id), hasAccess: true }).action === 'answer') {
                    events.push({ type: 'aiQuestion', messageId: m.id, userId: m.author.id, username: m.author.username, channelId: ch.id, parentId, ts: m.createdTimestamp + 1 });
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

/**
 * The walk takes minutes, and a rebuild then REPLACES everyone's stats with it.
 * What members did in the meantime was counted live and would be wiped if its
 * channel had already been read: "2 so far" in the channel, 1 in the store, and
 * the day's thank-you open again. So bot.js keeps those events and they are
 * added here, except the ones the walk saw as well.
 */
function withLive(events, live) {
    const key = (e) => `${e.type}:${e.messageId}`;
    const seen = new Set(events.map(key));
    return events.concat(live.filter((e) => !seen.has(key(e))));
}

/** Discord's reaction types. A count includes both; a lookup returns one, normal unless told otherwise. */
const NORMAL = 0, SUPER = 1;

/** Did anyone other than the author (and bots) react? History only gives counts, so the reactors are looked up. */
async function reactedByOthers(message) {
    for (const r of message.reactions.cache.values()) {
        const detail = r.countDetails || { normal: r.count, burst: 0 };
        for (const [type, n] of [[NORMAL, detail.normal], [SUPER, detail.burst]]) {
            if (!n) continue;
            const users = await r.users.fetch({ type, limit: 10 });
            if (users.some((u) => !u.bot && u.id !== message.author.id)) return true;
        }
    }
    return false;
}

module.exports = { threadParentId, thankedBy, messageEvent, intakeFacts, channelsFor, collectHistory, withLive, reactedByOthers };
