'use strict';

/**
 * Guild-verification argument parsing: which guild is the member in, and which
 * Verified role does that map to?
 *
 * Written when ProjectXY (Guild ID 214890) joined XYIAN OFFICIAL (213797) as
 * the family's one sub-guild. The ⚔️ flow used to say "verify they're in XYIAN
 * OFFICIAL and use !grant" — but !grant assigns the AI-access role, not a
 * guild role, so verification was half-wired even for one guild. With two
 * guilds the admin must SAY which one they verified, so `!verify` takes the
 * guild as an argument and refuses to guess.
 */

const GUILDS = {
    xyian: {
        key: 'xyian',
        label: 'XYIAN OFFICIAL',
        gameGuildId: '213797',
        roleName: 'XYIAN Guild Verified',
    },
    projectxy: {
        key: 'projectxy',
        label: 'ProjectXY',
        gameGuildId: '214890',
        roleName: 'ProjectXY Guild Verified',
    },
};

/** Everything a mod might reasonably type for each guild. */
const ALIASES = new Map([
    ['xyian', 'xyian'], ['xy', 'xyian'], ['official', 'xyian'], ['xyianofficial', 'xyian'],
    ['main', 'xyian'], ['213797', 'xyian'],
    ['projectxy', 'projectxy'], ['project', 'projectxy'], ['pxy', 'projectxy'],
    ['sub', 'projectxy'], ['214890', 'projectxy'],
]);

/**
 * Resolve the guild argument of `!verify @user <guild>`.
 *
 * Returns the guild descriptor, or null when the argument is missing or
 * unrecognised — the caller shows usage. Deliberately NO default: with two
 * guilds, defaulting would verify people into the wrong one silently, and the
 * admin notification names both so the mod always knows which to type.
 */
function resolveGuildArg(argText) {
    const words = String(argText || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    for (const w of words) {
        // Mentions arrive as <@123…> tokens — skip anything mention-shaped.
        if (w.startsWith('<@')) continue;
        const key = ALIASES.get(w.replace(/[^a-z0-9]/g, ''));
        if (key) return GUILDS[key];
    }
    return null;
}

/** The guild whose Verified role this member has, or undefined. */
const guildOf = (member) => Object.values(GUILDS).find((g) => member.roles.cache.some((r) => r.name === g.roleName));

// ── What leaders and members read ───────────────────────────────────────────
// The main guild's in-game name, "XYIAN OFFICIAL", is ALSO the name of the
// leadership role. Every message below therefore names the ROLE each command
// gives, in bold, and mentions a guild only as "the <name> guild", never bold.
//   ≤ v3.38.4  "verified as **XYIAN OFFICIAL**" read as giving a new member the
//              leadership role. The leader who ran it couldn't tell whether they
//              had done it right, and the owner asked how to take the role off.
//   v3.38.5    "added to the XYIAN OFFICIAL guild" claimed the bot adds people to
//              the in-game guild. A leader does that in game; the bot only gives
//              the Discord role.
// The bot cannot give XYIAN OFFICIAL at all: it is the bot's own highest role,
// and Discord forbids managing a role at or above that.
// test/guild-verify.test.js pins all of it.

/** Both ways to verify into each guild, and the role they give. */
function usageLine() {
    return `\`!verify @user xy\` or \`!newxy @user\` gives **${GUILDS.xyian.roleName}**; `
        + `\`!verify @user pxy\` or \`!newpxy @user\` gives **${GUILDS.projectxy.roleName}**`;
}

/**
 * Display names are free text: stop * _ ~ ` | < > [ ] turning into formatting,
 * masked links or <@…> mention tokens. A bare URL still autolinks, and an
 * "@everyone" stays text; bot.js sends the reply with mentions switched off.
 */
function escapeMarkdown(text) {
    return String(text).replace(/[\\*_~`|<>[\]]/g, '\\$&');
}

/**
 * "**TenAgent** (`agentnegro23.`)": the name the leader tagged, then the unique
 * username in code style so it shows exactly. Usernames are only a-z, 0-9, _
 * and ., but in bold "._name_." loses its underscores to italics. A leader
 * tagged @TenAgent and the old reply answered only "agentnegro23.".
 */
function memberLabel({ displayName, username }) {
    const user = `\`${String(username).replace(/`/g, "'")}\``;
    if (!displayName || displayName === username) return user;
    return `**${escapeMarkdown(displayName)}** (${user})`;
}

/** The channel reply after a successful verify. bot.js sends it with mentions switched off. */
function verifiedReply({ displayName, username, guild }) {
    return `✅ Gave ${memberLabel({ displayName, username })} the **${guild.roleName}** role. `
        + `They're a verified member of the ${guild.label} guild (Guild ID ${guild.gameGuildId}).`;
}

/** The DM the verified member gets. It arrives outside the server, so it names the server. */
function verifiedDm(guild, serverName) {
    const where = serverName ? `the ${serverName} server` : 'our Discord server';
    return `⚔️ **You're verified as a member of the ${guild.label} guild!**\n\n`
        + `You now have the **${guild.roleName}** role and access to the private guild channels in ${where}.\n\n`
        + 'Welcome to the family — see you in the guild!\n\n'
        + '💜 Thank you for being part of it!';
}

// The answers to a ⚔️ under the welcome DM. Like every private message to a member
// they end with a thank-you: the owner's rule.

/** The request stands in #leadership-roundtable. */
function requestSentDm() {
    return '⚔️ **Your guild verification request was sent!**\n\n'
        + 'An official will check it and give you your role. They may ask for your name in the game.\n\n'
        + '💜 Thank you for joining us! It\'s good to have you here.';
}

/** It does not, so nobody will look at it. */
function requestFailedDm() {
    return '⚔️ **Sorry, your guild verification request did not go through.** That is our mistake, not yours.\n\n'
        + 'Please ask an official in the server to verify you. Or try again later: take your ⚔️ off the welcome message and add it again.\n\n'
        + '💜 Thank you for your patience, and for being here!';
}

/** They pressed it before, and that request reached the officials. */
function alreadyAskedDm() {
    return '⚔️ **The officials already have your guild verification request.** You don\'t have to send it again.\n\n'
        + 'Have you been waiting for a while? Ask an official in the server.\n\n'
        + '💜 Thank you for your patience, and for being here!';
}

/** They pressed it before, and an official pressed "Handled" or "Remove" for that request: it is on no list any more. */
function alreadyHandledDm() {
    return '⚔️ **An official has already looked at your guild verification request.**\n\n'
        + 'Has something changed since then? Or did nobody write to you? Please ask an official in the server.\n\n'
        + '💜 Thank you for your patience, and for being here!';
}

/** They have the role of `guild`, so there is nothing to ask the officials for. */
function alreadyVerifiedDm(guild) {
    return `⚔️ **You're already verified!** You have the **${guild.roleName}** role, so there is nothing left to do.\n\n`
        + 'Are you in a different guild now? Ask an official in the server.\n\n'
        + '💜 Thank you for being here!';
}

/**
 * `!newpxy @user xy`: the command fixes one guild and the text names the other.
 * "named", not "wrote": the leader typed an alias (xy, pxy, 213797 …), not the label.
 */
function mismatchReply({ cmd, fixed, named }) {
    return `❌ \`!${cmd}\` is for the ${fixed.label} guild, but you also named the ${named.label} guild. `
        + `Use \`!newxy @user\` (gives **${GUILDS.xyian.roleName}**) or \`!newpxy @user\` (gives **${GUILDS.projectxy.roleName}**).`;
}

module.exports = {
    GUILDS, resolveGuildArg, guildOf, usageLine, escapeMarkdown, memberLabel, verifiedReply, verifiedDm, requestSentDm, requestFailedDm, alreadyAskedDm, alreadyHandledDm, alreadyVerifiedDm, mismatchReply,
};
