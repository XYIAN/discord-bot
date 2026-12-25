'use strict';

// ── Guild membership requirements ───────────────────────────────────────────
// The single source for what the two guilds ask of their members.
//
// These numbers were previously written out in three unrelated bot.js strings
// (the recurring recruitment post, the new-member welcome, and the
// !post-guild-requirements embed) plus again in data/knowledge.json, with
// nothing binding them. When the power minimum last changed, all three code
// strings had to be found by grep — and the knowledge base was never updated at
// all, so the bot could not answer "what power do I need?" for its own guild.
//
// Four copies that can disagree is worse than a coin flip here: production runs
// gpt-4o-mini, and CLAUDE.md is explicit that a contradiction in the knowledge
// base is a coin-flip on the answer. A member could read one number in the
// recruitment ad and be told another by the bot in the next channel.
//
// test/guild-requirements.test.js asserts that data/knowledge.json agrees with
// this module and that bot.js holds no loose power literal, so a future change
// here cannot silently leave a surface behind.

/**
 * The two guilds. Power is the ONLY requirement that differs between them.
 *
 * `short` is what members actually type — XY and PXY are the everyday names in
 * chat, and a question about "XY" has to land on XYIAN OFFICIAL, not on
 * ProjectXY (whose full name also contains the letters XY).
 */
const GUILDS = Object.freeze({
    xyian: Object.freeze({
        name: 'XYIAN OFFICIAL',
        short: 'XY',
        badge: '🏆',
        id: '213797',
        power: '15M+',   // raised from 12M+ on 2026-12-22 (Kyle); was 8M+ until 2026-11-03
        blurb: 'our founding guild',
    }),
    projectxy: Object.freeze({
        name: 'ProjectXY',
        short: 'PXY',
        badge: '🔥',
        id: '214890',
        power: '8M+',    // raised from 4M+ on 2026-11-03 (Kyle); was 6M+ until 2026-09-07
        blurb: 'our sister guild — same standards, same ambition, and where most new members land',
    }),
});

/**
 * Requirements every member of either guild carries.
 *
 * `donations` is 2/day rather than 1 because the first donation of the day is
 * free — asking for one costs a member nothing and measures nothing.
 * Donating IS guild research (Kyle, 24 December 2026): since April 2026 the game takes donations in
 * Guild Research. The ad asked for both, which read like four a day.
 * `monsterInvasion` is the guild boss battle, called MI in chat; the alias is
 * recorded so the knowledge base and the bot answer to both names.
 */
const SHARED = Object.freeze({
    /**
     * The below-floor exception is ProjectXY-ONLY. Kyle, 2026-11-03, raising
     * the floors (12M/8M then): exceptions for daily-active Discord members apply
     * to PXY; XYIAN's floor is firm. (His 2026-09-07 "we make exceptions…"
     * covered both guilds at the old floors.) Still rendered beside the floors
     * on every surface, so no surface reads as a hard no — a below-floor
     * player is pointed at PXY, never turned away flatly.
     */
    powerException: 'Less power? ProjectXY makes exceptions for players who are active every day, in the game and on our Discord. XYIAN does not.',
    donations: 2,
    monsterInvasion: 2,
    monsterInvasionAlias: 'MI',
    discordActive: true,
});

/**
 * What happens to somebody who applies (Kyle's words, 23 December 2026). Only XYIAN OFFICIAL has a
 * waitlist, ProjectXY has none. It says of no guild that it is open or full, on purpose: the ad and both
 * welcomes once said "currently full", then "both recruiting", and each went on saying it when it was
 * wrong. The ad, both welcomes and the prompt of Arch AI render these sentences; knowledge.json has no
 * copy. Test: guild-requirements.test.js.
 *
 * "Right away" is only true for somebody who has ProjectXY's power minimum, so the sentence says it itself
 * (Kyle, 24 December 2026). `withPower` adds both minimums for Arch AI. The post in #general comes without
 * the last sentence (`brief`): the private message has it.
 */
function applications({ withPower = false, brief = false } = {}) {
    const { xyian, projectxy } = GUILDS;
    const [first, second] = withPower ? [` (${xyian.power} power)`, ` (${projectxy.power})`] : ['', ''];
    return `${xyian.name}${first} and ${projectxy.name}${second} both take applications. ` +
        `If XYIAN is full, you go on its waitlist, or, from ${projectxy.power.replace('+', '')} power on, you join ProjectXY right away. ` +
        'If the game says you don\'t meet the server conditions, your server is out of our range.' +
        (brief ? '' : ' Then you can\'t join, but you\'re welcome here.');
}

/** "**8M+** for XYIAN OFFICIAL · **4M+** for ProjectXY" */
function powerSummary(separator) {
    const sep = separator || ' · ';
    return Object.values(GUILDS).map((g) => `**${g.power}** for ${g.name}`).join(sep);
}

/** Bullet lines for the recurring recruitment post. */
function recruitmentBullets() {
    return [
        `• 💪 Power: ${powerSummary()}`,
        `• ⭐ ${SHARED.powerException}`,
        `• Daily Monster Invasion (${SHARED.monsterInvasionAlias}) — ${SHARED.monsterInvasion}x minimum`,
        `• Daily donations in Guild Research — ${SHARED.donations}x minimum`,
        '• Active in Discord',
    ].join('\n');
}

/** Field value for the !post-guild-requirements embed. */
function powerField() {
    return Object.values(GUILDS)
        .map((g) => `**${g.name}** (\`${g.id}\`) — **${g.power} required**`)
        .join('\n') + `\n• ${SHARED.powerException}`;
}

/**
 * One line per guild for the recruitment ad. An older copy cast ProjectXY as the
 * place new members go, a framing Kyle rejects ("we are all competitive and PXY is
 * no different").
 */
function guildLines() {
    return Object.values(GUILDS)
        .map((g) => `${g.badge} **${g.name}** (${g.short} · Guild ID \`${g.id}\`) — ${g.blurb}`)
        .join('\n');
}

/** The guilds for the welcome DM: what a newcomer needs to apply, and what happens then. */
function guildsInShort() {
    return [
        ...Object.values(GUILDS).map((g) => `${g.badge} **${g.name}** (${g.short}): ${g.power} power, Guild ID \`${g.id}\``),
        SHARED.powerException,
        applications(),
    ].join('\n');
}

/**
 * The pointer to #guild-recruit-chat. `ref` is whatever renders as the channel
 * where the text lands: `<#id>` inside the server, a full
 * https://discord.com/channels/... URL in a DM (channel mentions do not
 * reliably resolve there).
 */
function recruitPointer(ref) {
    return `🏰 **Want to join a guild?** Write your power in ${ref}.`;
}

/** "**Apply in game → search Guild ID `213797` (XYIAN OFFICIAL, 8M+) or `214890` (ProjectXY, 4M+). Welcome to the family!**" */
function applyLine() {
    const ids = Object.values(GUILDS).map((g) => `\`${g.id}\` (${g.name}, ${g.power})`).join(' or ');
    return `**Apply in game → search Guild ID ${ids}. Welcome to the family!**`;
}

/** The recruitment ad, every other day in #guild-recruit-chat. bot.js only sends it. */
function recruitmentAd() {
    return {
        title: '🏰 XYIAN Family — Guild Recruitment',
        description:
            `**One community, two guilds.** ${applications()}\n\n` +
            guildLines() + '\n\n' +
            '✨ **What we offer:**\n• Active daily community\n• Expert strategies and guides (+ our Arch AI)\n• Guild events and challenges\n• Supportive and friendly environment\n\n' +
            '🎯 **Requirements:**\n' + recruitmentBullets() + '\n\n' +
            applyLine(),
        footer: 'XYIAN OFFICIAL + ProjectXY — Arch 2 Addicts',
    };
}

module.exports = { GUILDS, SHARED, applications, powerSummary, recruitmentBullets, powerField, guildLines, guildsInShort, recruitPointer, applyLine, recruitmentAd };
