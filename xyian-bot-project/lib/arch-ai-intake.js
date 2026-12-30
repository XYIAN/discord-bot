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
 *     is the single copy of the instructions, and since v3.54.0 the 🤖 that
 *     gives the role is right under it.
 *
 *  3. Members WITH the role still got an AI answer to every line they said to
 *     each other: 7 of 57 answers in 120 days, plus one to a lone emoji. And
 *     three remarks in a row brought the access notice three times. Since
 *     2026-12-22 decide() is the one place that says what happens to a message.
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
 * A reply to your own message adds to your own question.
 */
function isMemberToMemberReply(repliedUser, authorId) {
    return !!repliedUser && !repliedUser.bot && repliedUser.id !== authorId;
}

/** Text that holds no words: links (the bot cannot open them; a GIF is posted as one), custom emoji, mentions, emoji, and :D or <3. */
const NOT_WORDS = [
    /https?:\/\/\S+/gi,
    /<a?:\w+:\d+>/g,
    /<(?:@[!&]?|#)\d+>/g,
    /\p{RGI_Emoji}/gv,
    /(?<!\S)(?:[:;=]['’]?-?[()DPO|/\\]+|<3+)(?!\S)/gi,
];

/**
 * One word that is only a reaction, however far it is stretched ("looool").
 * Kept short on purpose: a word left out costs one extra answer, a word too many
 * swallows a question. So no yes/no (it may answer the bot) and no greetings.
 */
const REACTION = new RegExp(`^(?:${[
    'l+(?:o+l+)+', 'lm+f?a+o+', 'rofl', 'a*(?:ha+){2,}h*', '(?:he+){2,}h*', 'x+d+', 'kekw?',
    'o+k+(?:a+y+)?', 'k+', 'ni+ce+', 'coo+l+', 'grea+t+', 'gg+', 'wo+w+', 'omg', 'oo+f+', 'bru+h+', 'da+mn+', 'a+h+', 'o+h+', 'h+m+',
    'thanks', 'thx', 'ty', 'tysm', 'tyvm',
].join('|')})$`, 'iu');

/** Nothing to answer: no words at all, or only reactions such as "lol", "ok nice" and "thank you". */
function hasNothingToAnswer(content) {
    const text = NOT_WORDS.reduce((s, re) => s.replace(re, ' '), String(content || '')).replace(/\bthank\s+(?:you|u)\b/gi, 'thanks');
    const words = text.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) || [];
    return words.every((w) => REACTION.test(w));
}

/** Does it ask something? A question mark outside of a link. `？` is the wide one of Chinese and Japanese keyboards. */
function asksSomething(content) {
    return /[?？]/.test(String(content || '').replace(/https?:\/\/\S+/gi, ' '));
}

/** How much of the message that was replied to the model gets. */
const MAX_REPLIED_CHARS = 500;

/**
 * The question for the model when it was asked in a reply to another member: with what that member wrote, or the
 * question makes no sense ("So that saves me the resources?"). Their text is data in a question, cut to 500
 * characters and to one line, with no double quote that could end ours.
 */
function withRepliedText(question, repliedText) {
    const said = String(repliedText || '').replace(/\s+/g, ' ').replace(/"/g, "'").trim().slice(0, MAX_REPLIED_CHARS);
    return said ? `Another member wrote: "${said}"\n\nMy question about that: ${question}` : question;
}

/** Is this attachment an image? A video or a text file is not: the bot cannot look at those. */
function isImage({ contentType, name, url }) {
    return Boolean((contentType && contentType.startsWith('image/'))
        || (name && /\.(png|jpe?g|gif|webp)$/i.test(name))
        || (url && /\.(png|jpe?g|gif|webp)(\?|$)/i.test(url)));
}

/** The images on a discord.js message, as the URLs the vision API takes. */
function extractImageUrls(message) {
    return message.attachments ? [...message.attachments.values()].filter(isImage).map((att) => att.url) : [];
}

/** How long the access notice stays quiet for a member who has just had it. */
const NOTICE_EVERY_MS = 24 * 60 * 60 * 1000;

/** `notices` is { userId: when they last got the notice, in ms }. Never had it means it is due. */
function isNoticeDue(notices, userId, now) {
    return !(now - notices[userId] < NOTICE_EVERY_MS);
}

/** The notices that still hold one back. Only these are kept on disk. */
function recentNotices(notices, now) {
    return Object.fromEntries(Object.entries(notices).filter(([id]) => !isNoticeDue(notices, id, now)));
}

/**
 * What happens to a message in #arch-ai that is not a `!command`:
 *
 *   'quiet'    nothing: it was not meant for the bot, or there is nothing to answer
 *   'notice'   the member needs the AI role, and has not been told for a while
 *   'command'  a mistyped command (in `command`), answered without the model
 *   'answer'   a question for the model
 *
 * When unsure it answers. Swallowing a real question is worse than one extra
 * answer, so a remark that is not a reply still gets one, question mark or not.
 *
 * A reply to another member is theirs, with one exception since 28 December 2026: the
 * author is talking with the bot (it answered them in the last ten minutes) and asks
 * something. A member asked the bot about gear swapping, another one added a remark,
 * and two follow-up questions, typed as replies to that remark, got nothing. Such an
 * answer has `toMember`, so that the model is told what the other member wrote.
 *
 * @param {object} m
 * @param {string} m.content
 * @param {string} m.authorId
 * @param {{id: string, bot?: boolean}|null} [m.repliedUser]  message.mentions.repliedUser
 * @param {boolean} [m.mentionsBot]    the message @mentions the bot
 * @param {boolean} [m.thanksMember]   it thanks another member (lib/thanks.js)
 * @param {boolean} [m.hasImage]
 * @param {boolean} m.hasAccess        the member may use the AI
 * @param {boolean} m.noticeDue        from isNoticeDue
 * @param {boolean} [m.inConversation] the bot answered this member a moment ago (bot.js: its ten minutes of context)
 * @returns {{action: 'quiet'|'notice'|'command'|'answer', command?: {cmd: string, argText: string}, toMember?: true}}
 */
function decide({ content, authorId, repliedUser, mentionsBot, thanksMember, hasImage, hasAccess, noticeDue, inConversation }) {
    const command = detectBareCommand(content);
    if (thanksMember && !command) return { action: 'quiet' };

    // Meant for the bot, whatever it says and whoever it replies to.
    const forBot = Boolean(command || mentionsBot || (repliedUser && repliedUser.bot));
    if (!forBot) {
        if (isMemberToMemberReply(repliedUser, authorId)) {
            return inConversation && hasAccess && asksSomething(content) ? { action: 'answer', toMember: true } : { action: 'quiet' };
        }
        if (!hasImage && hasNothingToAnswer(content)) return { action: 'quiet' };
    }

    if (!hasAccess) return { action: noticeDue ? 'notice' : 'quiet' };
    return command ? { action: 'command', command } : { action: 'answer' };
}

// ── Getting the AI role ─────────────────────────────────────────────────────
// It is self-serve: a 🤖 under the notice, under the welcome post or under the pinned message
// in #community-ai-discussion, or a 🤖 typed there. Three members typed it before that worked.

const NOTICE_START = '🔒 **Arch AI needs the ';

/**
 * The one copy of "you don't have AI access yet". bot.js puts the emoji under it, and that
 * one gives the role, so nobody is sent to another channel or to an admin.
 */
function accessGateText({ emoji, roleName }) {
    return `${NOTICE_START}${roleName} role.**\n` +
        `Tap ${emoji} under this message, and you have it. Then ask again.`;
}

/** Is this message such a notice from the bot? Also one from before v3.54.0, which had no 🤖 under it. */
const isAccessNotice = (message, botId) => message.author?.id === botId && Boolean(message.embeds?.[0]?.description?.startsWith(NOTICE_START));

/** Only a 🤖, or more of them. Not every device turns `:robot:` into one. */
const isTypedRobot = (content) => /^\s*(?:(?:🤖|:robot:)\uFE0F?\s*)+$/u.test(String(content || ''));

/**
 * Is this message a 🤖 that asks for the role? Takes what decide() takes. From somebody who has access, or as an
 * answer to another member, it is a lone emoji like any other and gets no answer.
 */
const asksForAccess = ({ content, authorId, repliedUser, hasAccess }) => !hasAccess && isTypedRobot(content) && !isMemberToMemberReply(repliedUser, authorId);

/** What somebody hears who typed it: 'given' or 'failed'. */
function robotAnswer(how, roleName) {
    return {
        given: `🤖 Done, you have the **${roleName}** role now! Ask me anything about Archero 2 in <#${welcome.CHANNELS.archAi.id}>.`,
        failed: `😕 Sorry, I could not give you the **${roleName}** role. Please ask an official for it.`,
    }[how];
}

/** The private message to somebody who tapped it. */
function accessGivenDm(roleName) {
    return `🤖 You have the **${roleName}** role now! Ask me anything about Archero 2 in <#${welcome.CHANNELS.archAi.id}>.\n\n💜 Thank you for being here!`;
}

module.exports = {
    MIN_ARG_CHARS, MAX_ECHO_CHARS, NOTICE_EVERY_MS,
    detectBareCommand, bareCommandReply, isMemberToMemberReply, hasNothingToAnswer,
    isImage, extractImageUrls, isNoticeDue, recentNotices, decide, withRepliedText,
    accessGateText, isAccessNotice, asksForAccess, robotAnswer, accessGivenDm,
};
