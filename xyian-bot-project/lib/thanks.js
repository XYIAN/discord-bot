'use strict';

// ── Thank-you points: is this a thank-you, and to whom? ─────────────────────
// Members already thank each other in chat. This turns "ty" in a reply into a
// point for the person who helped (Kyle, 2026-12-22, after the Thanks app on
// the official Archero 2 server).
//
// Pure: no discord.js. The daily cap, the count and the badges are in
// lib/achievements.js. The live hook and the history replay both come through
// here (lib/history.js messageEvent), so they cannot disagree about a message.

const { escapeMarkdown } = require('./guild-verify');

/** Whole words, any case. "No thanks" and "no, thank you" are the opposite of one, so a "no" right in front rules it out. */
const THANKS = /(?<![\p{L}\p{N}])(?<!(?<![\p{L}\p{N}])no[\s,]+)(?:thanks|thank\s*(?:you|u)|thx|ty|tysm|tyvm|cheers|appreciate\s+(?:it|you))(?![\p{L}\p{N}])/iu;

/** Does the member say thanks? Quotes ("> " one line, ">>> " the rest), links and the names of custom emoji (<:no_thanks:123>) are not their words. */
function saysThanks(content) {
    const own = String(content || '').replace(/^>>> [\s\S]*/m, ' ').replace(/^> .*$/gm, ' ').replace(/https?:\/\/\S+/gi, ' ').replace(/<a?:\w+:\d+>/g, ' ');
    return THANKS.test(own);
}

/**
 * The member this message thanks, as { id, username }, or null.
 *
 * A reply thanks the person it replies to. Otherwise the message has to name
 * exactly one member: a loose "thanks", or one that names two, credits nobody.
 * Bots and the author are never the one thanked, so they do not count as named
 * either: a reply to the bot that says "thanks @helper" is for the helper.
 *
 * `repliedUser` is discord.js's mentions.repliedUser. It comes from the replied-to
 * message, not from the ping list, so it is there when the reply has its ping
 * turned off. It is null once that message is deleted; if the reply did ping,
 * its author is still in `mentioned`, and the point still finds them.
 *
 * @param {object} m
 * @param {string} m.content
 * @param {string} m.authorId
 * @param {{id: string, username: string, bot?: boolean}|null} [m.repliedUser]
 * @param {{id: string, username: string, bot?: boolean}[]} [m.mentioned]
 */
function thankedMember({ content, authorId, repliedUser, mentioned }) {
    if (!saysThanks(content)) return null;
    const other = (u) => Boolean(u) && !u.bot && u.id !== authorId;
    const named = (mentioned || []).filter(other);
    const to = other(repliedUser) ? repliedUser : named.length === 1 ? named[0] : null;
    return to ? { id: to.id, username: to.username } : null;
}

/**
 * What the bot says in the channel. One message, whatever the point unlocked.
 * `count` is null while past thank-yous still wait for a rebuild: "1 so far" to
 * somebody with twenty would be wrong, so the total is left out until it is right.
 */
function thanksReply({ name, count, badges = [] }) {
    const lines = [`🙏 **${escapeMarkdown(name)}** got a thank-you point!${count == null ? '' : ` ${count} so far.`}`];
    for (const b of badges) lines.push(`${b.emoji} New ${b.role ? 'badge and role' : 'badge'}: **${b.name}**`);
    return lines.join('\n');
}

module.exports = { saysThanks, thankedMember, thanksReply };
