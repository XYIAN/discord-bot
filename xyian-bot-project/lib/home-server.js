'use strict';

/**
 * The one server this bot works for.
 *
 * Officials are recognized by the NAME of their role ("Admin", "XYIAN OFFICIAL"). Anybody
 * can make a role with that name in a server of their own, so until v3.49.2 an official
 * command would have been obeyed there too, on our votes and our knowledge. Every event
 * that comes from a server goes through only(): a message, a reaction, a press on a
 * button, a new member. A new client.on() for a server event belongs behind it as well,
 * also a second one for the same event; test/home-server.bot.test.js fails if one is not.
 *
 * Private messages have no server and stay allowed: there is no member there, so no role.
 */
const home = {
    /** ARCH2 Addicts. The tests of the whole bot set their own before they load bot.js. */
    id: '1419944148701679686',

    /** Our server, or no server at all (a private message). */
    is: (guildId) => guildId === null || guildId === undefined || guildId === home.id,

    /** `handler`, but deaf to every other server. `guildIdOf` says where an event is from. */
    only: (guildIdOf, handler) => (event, ...rest) => (home.is(guildIdOf(event)) ? handler(event, ...rest) : undefined),

    /** Our server as the client knows it, or undefined before it is there. */
    of: (client) => client.guilds.cache.get(home.id),
};

module.exports = home;
