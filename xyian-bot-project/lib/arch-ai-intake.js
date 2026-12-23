'use strict';

/**
 * #arch-ai intake — what happens to a message BEFORE it can reach the model.
 *
 * Extracted from bot.js (2026-12-07) after reading a fortnight of #arch-ai:
 *
 *  1. A member typed `addfact! <fact>` — bang on the wrong side. Only a message
 *     that STARTS with `!` is a command, so it went to gpt-4o-mini as a
 *     question. On 20 November the model answered "Noted! The best PvE mixed
 *     set is now updated" — nothing was saved. On 23 November the same syntax
 *     got "came up empty" twice, then "I can't add facts". Three different
 *     answers to one mistake, one of them a false confirmation of a write.
 *     A small model will not reliably say "that is a mistyped command", so the
 *     system has to: detectBareCommand() catches it and bareCommandReply() says
 *     the one true thing — nothing was saved, here is the line to send.
 *
 *  2. The access gate replied "You need the AI Enabled role… Ask an admin!" to
 *     EVERY message from a member without the role, including one member
 *     replying to another, and it sent a newcomer with a real question to an
 *     admin when the role is self-serve (react 🤖). isMemberToMemberReply()
 *     keeps the bot out of conversations it was not part of; accessGateText()
 *     is the single copy of the instructions, pointing where the welcome DM
 *     already points.
 *
 * Pure functions, no discord.js — bot.js does the sending.
 */

const welcome = require('./welcome');

/** Discord's hard cap is 2000 chars per message; leave room for the wrapper. */
const MAX_ECHO_CHARS = 1500;
/** `!addfact`, `!suggest` and `!opinion` all reject anything shorter. */
const MIN_ARG_CHARS = 10;

function hit(cmd, argText) {
    return { cmd: cmd.replace(/\s+/g, '').toLowerCase(), argText: String(argText || '').trim() };
}

/**
 * Does this non-command message look like a mistyped command?
 * Returns `{ cmd: 'addfact'|'suggest'|'opinion'|'record', argText }` or null.
 *
 * Deliberately narrow, because a false positive swallows a real question:
 *  - "suggest", "opinion" and "record" are ordinary English ("suggest a build for
 *    PvE", "opinion on Oracle?"), so they only count with the bang attached, at
 *    the very start: `suggest! …`, `opinion! …`, `record! …`.
 *  - "addfact" is not a word, so it counts at the start in any form
 *    (`addfact …`, `addfact! …`, `add fact: …`), and mid-message when a bang
 *    is attached AND a fact-sized text follows — the 23 November message was
 *    "oracle armor is like the last priority! addfact! Best oracle pieces…".
 *    "what does !addfact do" has no fact after it and stays a question.
 */
function detectBareCommand(content) {
    const text = String(content || '').trim();
    if (!text || text.startsWith('!')) return null;

    // Bang on the wrong side, at the start.
    let m = text.match(/^(add\s?fact|suggest|opinion|record)\s?!+\s*([\s\S]*)$/i);
    if (m) return hit(m[1], m[2]);

    // No bang at all, at the start.
    m = text.match(/^addfact\b\s*[:\-–—]?\s*([\s\S]*)$/i)
        || text.match(/^add fact\s*[:\-–—]\s*([\s\S]*)$/i);
    if (m) return hit('addfact', m[1]);

    // Mid-message, bang attached on either side, a fact after it.
    m = text.match(new RegExp(`\\s(?:!addfact!?|addfact!+)\\s+([\\s\\S]{${MIN_ARG_CHARS},})$`, 'i'));
    if (m) return hit('addfact', m[1]);

    return null;
}

/** Make member text safe to echo inside a ``` block, and short enough to send. */
function echoable(argText) {
    let s = String(argText || '').replace(/`/g, "'").trim();
    if (s.length > MAX_ECHO_CHARS) s = `${s.slice(0, MAX_ECHO_CHARS - 1)}…`;
    return s;
}

/**
 * The reply to a mistyped command. Always leads with the fact the model got
 * wrong — nothing was saved — then hands back a line that WILL work for this
 * member: a member who cannot add facts directly is given `!suggest` instead
 * of a command that would only bounce them a second time. A record is not a fact
 * and needs a screenshot, so it has its own text.
 *
 * @param {object} o
 * @param {string} o.cmd                    from detectBareCommand
 * @param {string} o.argText                from detectBareCommand
 * @param {boolean} o.canAddFact            member's tier allows !addfact
 * @param {boolean} o.canAddOpinion         member's tier allows !opinion
 * @param {{name: string, threshold: number}} [o.scholarTier]  the first tier that can add facts
 */
function bareCommandReply({ cmd, argText, canAddFact, canAddOpinion, scholarTier }) {
    if (cmd === 'record') return '⚠️ **Nothing was sent.** Start with the `!` and attach your screenshot to the same message: `!record tower 4120`';

    const allowed = cmd === 'suggest'
        || (cmd === 'addfact' && canAddFact)
        || (cmd === 'opinion' && canAddOpinion);
    const use = allowed ? cmd : 'suggest';
    const text = echoable(argText);

    const lines = [
        `⚠️ **Nothing was saved.** A command has to start with \`!\` as the very first character — \`!${cmd}\`, not \`${cmd}!\` — so that message reached me as a question instead.`,
    ];

    if (!allowed) {
        const how = scholarTier
            ? `the **${scholarTier.name}** role (${scholarTier.threshold} approved suggestions)`
            : 'a higher contributor role';
        const what = cmd === 'opinion' ? 'Adding opinions directly' : 'Adding facts directly';
        lines.push(`${what} needs ${how}. Send it as a suggestion and the team will review it:`);
    } else {
        lines.push(text.length >= MIN_ARG_CHARS ? 'Send this instead:' : 'Usage:');
    }

    lines.push(text.length >= MIN_ARG_CHARS
        ? `\`\`\`\n!${use} ${text}\n\`\`\``
        : `\`!${use} <your text>\` (at least ${MIN_ARG_CHARS} characters)`);

    return lines.join('\n');
}

/**
 * Is this message a reply to another (human) member? `repliedUser` is
 * discord.js's `message.mentions.repliedUser` — the author of the message
 * being replied to, null when it is not a reply or the original is gone.
 * A reply to the bot, or to one of its webhook posts, is addressed to the bot.
 */
function isMemberToMemberReply(repliedUser) {
    return !!repliedUser && !repliedUser.bot;
}

/**
 * The one copy of "you don't have AI access yet". The role is self-serve, so
 * this says how to get it rather than sending people to an admin, and points
 * at the same channel the welcome DM does (the pinned 🤖 message there is a
 * tracked reaction-role message).
 */
function accessGateText({ emoji, roleName }) {
    return `🔒 **Arch AI needs the ${roleName} role.**\n` +
        `React with ${emoji} on the pinned message in <#${welcome.CHANNELS.communityAi.id}> and you'll have it straight away — no admin needed. Then ask again here.\n\n` +
        `Already in one of the guilds? An admin can verify you instead.`;
}

module.exports = {
    MIN_ARG_CHARS, MAX_ECHO_CHARS,
    detectBareCommand, bareCommandReply, isMemberToMemberReply, accessGateText,
};
