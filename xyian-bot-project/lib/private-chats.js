'use strict';

const { ChannelType } = require('discord.js');

/**
 * Hear a reaction in a private chat, also when the bot has restarted since it wrote there.
 *
 * It takes three things. Without any one of them the reaction is dropped, and nothing says so:
 *   1. The intent DirectMessageReactions (bot.js), or Discord does not send it.
 *   2. Partials.Channel (bot.js), because after a restart the bot knows none of its private chats.
 *   3. This function. A reaction comes without the type of its channel, and without a type
 *      discord.js 14.28.1 builds no channel, not even with Partials.Channel. Whatever happens
 *      in a server names the server, so a reaction that names none is from a private chat.
 *
 * `client.actions` is not a public part of discord.js. test/welcome-verification.bot.test.js
 * sends a real packet through it and fails when an update changes it.
 */
function hearReactions(client) {
    const action = client.actions.MessageReactionAdd;
    if (typeof action?.getChannel !== 'function') return console.error('❌ Private chats: discord.js has changed, so reactions there are not heard (lib/private-chats.js)');
    const getChannel = action.getChannel.bind(action);
    action.getChannel = (data) => getChannel(data.guild_id ? data : { type: ChannelType.DM, ...data });
}

module.exports = { hearReactions };
