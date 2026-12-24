'use strict';

const { ChannelType } = require('discord.js');

/**
 * Hear a reaction in a private chat, also when the bot has restarted since it wrote there.
 *
 * It takes two things. Without either of them the reaction is dropped, and nothing says so:
 *   1. The intent DirectMessageReactions (bot.js), or Discord does not send it.
 *   2. This function. After a restart the bot knows none of its private chats, and discord.js
 *      14.28.1 cannot build one from a reaction, because that comes without the type of its
 *      channel. Whatever happens in a server names the server, so a reaction that names none
 *      is from the private chat with whoever added it.
 *
 * Partials.Channel is not the way: it does not help with 2, and it does harm elsewhere.
 * discord.js then also builds the chat from a button press, which need not say who the chat
 * is with. It never finds such a chat again and asks Discord for it before every further
 * message to that member. And it builds threads it does not know, without their parent.
 *
 * `client.actions` is not a public part of discord.js. test/welcome-verification.bot.test.js
 * sends a real packet through it and fails when an update changes it.
 */
function hearReactions(client) {
    const action = client.actions.MessageReactionAdd;
    if (typeof action?.getChannel !== 'function') return console.error('❌ Private chats: discord.js has changed, so reactions there are not heard (lib/private-chats.js)');
    const getChannel = action.getChannel.bind(action);
    const chatWith = (data) => client.channels._add({ id: data.id, type: ChannelType.DM, recipients: [{ id: data.user_id }] });
    action.getChannel = (data) => getChannel(data) ?? (data.guild_id ? undefined : chatWith(data));
}

module.exports = { hearReactions };
