'use strict';

/**
 * The texts somebody reads who has just joined: the post in #general, the private
 * message, and the line in #cross-server that asks everybody to say hi.
 *
 * SHORT ON PURPOSE. Until v3.53.0 the post had 176 words and named 16 channels, and the
 * private message had 375. Of the 20 people who joined between 24 October and 23 December 2026, 9 never
 * wrote anything. test/welcome.test.js holds the two to 85 and 170 words: for something new in
 * here, something else has to go.
 *
 * What both of them say is written once: the guilds in lib/guild-requirements.js, and how to
 * get AI access in aiAccess(). The words of the post and of the line in #cross-server are the ones Kyle
 * approved on 23 December 2026: show Kyle a change first. Who gets what and when is in lib/newcomers.js.
 *
 * CHANNELS is what these texts point at. bot.js's CONFIG.channels is where the bot
 * sends things. They overlap, but a channel can be worth showing without the bot
 * ever posting there.
 */

const guildReqs = require('./guild-requirements');

const CHANNELS = Object.freeze({
    crossServer:    { id: '1425322796820725760', name: 'cross-server' },
    communityAi:    { id: '1424785709914521701', name: 'community-ai-discussion' },
    archAi:         { id: '1424322391160393790', name: 'arch-ai' },
    guildRecruit:   { id: '1419944464608268410', name: 'guild-recruit-chat' },
    rules:          { id: '1425139850599731365', name: 'archero-addicts-community-rules-and-safety' },
    // Not in a welcome: where the server records are announced for everybody.
    skyTower:       { id: '1487582846548971620', name: 'sky-tower-and-challenges' },
});

/** `<#id>` mention. Renders as a clickable channel link in-server and in DMs. */
function ch(key) {
    if (!CHANNELS[key]) throw new Error(`welcome: unknown channel key "${key}"`);
    return `<#${CHANNELS[key].id}>`;
}

/** The one place where a newcomer gets access to the AI: the 🤖 under their welcome post. `under` is how that post is called here. */
const aiAccess = (emoji, under) => `For access, tap ${emoji} under ${under}.`;

/** The post in #general. The bot puts the 🤖 under it. */
function publicWelcome({ memberMention, username, emoji }) {
    return {
        title: `Welcome to Arch 2 Addicts, ${username}!`,
        description:
            `Hi ${memberMention}, good to have you here!\n\n` +
            `- Meet everybody in ${ch('crossServer')}.\n` +
            `- Ask our AI in ${ch('archAi')}. ${aiAccess(emoji, 'this post')}\n` +
            `- Want to join a guild? Write your power in ${ch('guildRecruit')}.\n` +
            `- Please read the rules: ${ch('rules')}\n\n` +
            guildReqs.applications({ brief: true }),
        footer: 'Arch 2 Addicts',
    };
}

const hasPostTitle = (message) => Boolean(message.embeds?.[0]?.title?.startsWith('Welcome to Arch 2 Addicts, '));
/** Is this message a post in #general for a new member, from this version or an older one? The 🤖 under it gives the role. */
const isWelcomePost = (message, botId) => message.author?.id === botId && hasPostTitle(message);
/** Is it the one for this member? */
const isPublicWelcome = (message, userId) => hasPostTitle(message) && Boolean(message.embeds[0].description?.includes(`<@${userId}>`));

/**
 * The title of the join DM, the same since it first offered the ⚔️ (v3.7.0). Older ones are
 * recognized by it, so keep it, or accept both.
 */
const DM_TITLE = 'Welcome to Arch 2 Addicts!';

/** Is this message a join DM from the bot? */
const isDmWelcome = (message, botId) => message.author?.id === botId && message.embeds?.[0]?.title === DM_TITLE;

/**
 * The private message: what a newcomer needs on the first day.
 *
 * `postUrl` is their welcome post in #general. Without one the 🤖 is on the pinned message in
 * #community-ai-discussion. The guild channel is a full URL, not <#id>: channel mentions usually
 * resolve in a private chat, but this is the link we most need to work.
 */
function dmWelcome({ username, emoji, guildId, postUrl }) {
    return {
        title: DM_TITLE,
        description:
            `Glad you're here, ${username}! This is all you need on your first day:\n\n` +
            `💬 **Chat:** ${ch('crossServer')}. Tell us your power and your main hero.\n` +
            `🧠 **Ask our AI:** ${ch('archAi')}. ${aiAccess(emoji, postUrl ? `[your welcome post](${postUrl})` : `the pinned message in ${ch('communityAi')}`)}\n` +
            `📜 **Rules:** ${ch('rules')}. Please read them.\n` +
            `❓ **All commands:** type \`!help\` in ${ch('archAi')}.\n\n` +
            `${guildReqs.recruitPointer(`https://discord.com/channels/${guildId}/${CHANNELS.guildRecruit.id}`)}\n` +
            `${guildReqs.guildsInShort()}\n\n` +
            '⚔️ **Are you in one of them already?** Tap ⚔️ under this message. An official checks it and gives you your role.\n\n' +
            '💜 Thank you for joining us!',
        footer: 'Arch 2 Addicts',
    };
}

/** The line in #cross-server. It pings the new member and nobody else: whoever sends it has to say so in allowedMentions. */
const hello = (userId) => `👋 Say hi to <@${userId}>! What is your power, and who is your main hero?`;
const isHello = (message, userId) => String(message.content || '').startsWith(`👋 Say hi to <@${userId}>!`);

module.exports = { CHANNELS, publicWelcome, isWelcomePost, isPublicWelcome, dmWelcome, isDmWelcome, hello, isHello };
