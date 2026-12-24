'use strict';

/**
 * Welcome copy — the public #general embed and the join DM.
 *
 * Extracted from bot.js (2026-11-03) for the same reason guild-requirements.js
 * exists: the channel tour appears on two surfaces (public welcome + DM), and
 * two hand-maintained copies WILL drift. The tour lives here once; both
 * surfaces render from it, and test/welcome.test.js fails if either embed
 * outgrows Discord's 4096-char description limit.
 *
 * CHANNELS below is the welcome tour's own channel directory. bot.js's
 * CONFIG.channels is the TRANSPORT config (where the bot sends things); this
 * is the MAP we hand new members. They overlap but serve different masters —
 * a channel can be worth touring without the bot ever posting to it
 * (#guild-requirements), and worth posting to without touring (#debug-logs).
 */

const guildReqs = require('./guild-requirements');

const CHANNELS = Object.freeze({
    general:        { id: '1419944149410648115', name: 'general' },
    crossServer:    { id: '1425322796820725760', name: 'cross-server' },
    communityAi:    { id: '1424785709914521701', name: 'community-ai-discussion' },
    archAi:         { id: '1424322391160393790', name: 'arch-ai' },
    achievements:   { id: '1547116531161497600', name: 'achievements' },
    clips:          { id: '1419944149410648116', name: 'clips-and-highlights' },
    dabCorner:      { id: '1540418122996121720', name: 'dab-corner' },
    guildRecruit:   { id: '1419944464608268410', name: 'guild-recruit-chat' },
    guildReqsInfo:  { id: '1425139641199235133', name: 'guild-requirements' },
    rules:          { id: '1425139850599731365', name: 'archero-addicts-community-rules-and-safety' },
    // Strategy section — named in the tour so new players find the deep dives.
    runeBuilds:     { id: '1487582861912444979', name: 'rune-and-gear-builds' },
    campaign:       { id: '1487582836327186482', name: 'campaign-and-hard-mode' },
    skyTower:       { id: '1487582846548971620', name: 'sky-tower-and-challenges' },
    bossStrategy:   { id: '1487582856732606596', name: 'boss-strategy' },
    umbralTempest:  { id: '1419944602651197511', name: 'umbral-tempest' },
    peakArena:      { id: '1487582841507151883', name: 'peak-arena' },
    allStarCup:     { id: '1487582873094721789', name: 'all-star-cup' },
    gemSpending:    { id: '1487582830702759936', name: 'gem-spending' },
    eventGuides:    { id: '1487582867822215300', name: 'event-guides' },
});

/** `<#id>` mention. Renders as a clickable channel link in-server and in DMs. */
function ch(key) {
    if (!CHANNELS[key]) throw new Error(`welcome: unknown channel key "${key}"`);
    return `<#${CHANNELS[key].id}>`;
}

/** The strategy-section one-liner, shared verbatim by both surfaces. */
function strategyLine() {
    return `${ch('runeBuilds')} · ${ch('campaign')} · ${ch('skyTower')} · ${ch('bossStrategy')} · ${ch('umbralTempest')} · ${ch('peakArena')} · ${ch('allStarCup')} · ${ch('gemSpending')} · ${ch('eventGuides')}`;
}

/**
 * The public welcome embed for #general.
 *
 * Scannable on purpose: this lands in a busy channel, so it tours the core
 * rooms and points at the Strategy section in one line rather than itemizing
 * it — the DM is where the full map lives.
 */
function publicWelcome({ memberMention, username, emoji, roleName }) {
    return {
        title: `Welcome to Arch 2 Addicts, ${username}!`,
        description:
            `Hey ${memberMention}! Glad to have you here.\n\n` +
            '**Find your way around:**\n' +
            `💬 ${ch('crossServer')} — **start here!** main chat, everyone's welcome\n` +
            `🧠 ${ch('archAi')} — ask our AI anything Archero 2 (get access below 👇)\n` +
            `🏆 ${ch('achievements')} — badges and rank-ups as they happen. \`!achievements\` shows yours\n` +
            `🎬 ${ch('clips')} — share your best runs and highlights\n` +
            `🌿 ${ch('dabCorner')} — 420-friendly hangout\n` +
            `📚 Strategy section — deep dives per mode:\n${strategyLine()}\n\n` +
            `**${emoji} Want AI access?**\n` +
            `React with ${emoji} on this message to get the **${roleName}** role and start asking Archero 2 questions in ${ch('archAi')} — no command needed.\n\n` +
            '**Our guilds — both recruiting:**\n' +
            guildReqs.guildLines() + '\n' +
            guildReqs.welcomeLine() + '\n\n' +
            guildReqs.recruitPointer(ch('guildRecruit')) + ` Full requirements: ${ch('guildReqsInfo')}.`,
        footer: `Arch 2 Addicts — React ${emoji} for AI access!`,
    };
}

/**
 * The title of the join DM, the same since it first offered the ⚔️ (v3.7.0). Older ones are
 * recognized by it, so keep it, or accept both.
 */
const DM_TITLE = 'Welcome to Arch 2 Addicts!';

/** Is this message a join DM from the bot? */
const isDmWelcome = (message, botId) => message.author?.id === botId && message.embeds[0]?.title === DM_TITLE;

/**
 * The join DM. The full map: everything the public welcome says, plus the
 * knowledge-base pitch, role tiers, commands, and guild verification.
 * `guildId` builds the recruit link as a URL — channel mentions usually
 * resolve in DMs, but a raw link always does, and this one is the call to
 * action we most need to survive.
 */
function dmWelcome({ username, emoji, roleName, guildId }) {
    return {
        title: DM_TITLE,
        description:
            `Hey ${username}, thanks for joining — seriously. This community is small but it's full of people who genuinely help each other out, and that's what makes it special.\n\n` +
            `We're building something here that doesn't really exist for Archero 2 — a real, accurate knowledge base powered by the players themselves. No outdated wikis, no scattered info, no guesswork. Every fact in the bot was verified by someone in this community. And we'd love your help making it even better.\n\n` +
            '**🗺️ Your tour:**\n' +
            `💬 ${ch('crossServer')} — main chat, jump in anytime (${ch('general')} works too)\n` +
            `🤖 ${ch('communityAi')} — AI talk, ideas, bug reports — **and where you get AI access**\n` +
            `🧠 ${ch('archAi')} — ask the AI anything Archero 2, no command needed\n` +
            `🏆 ${ch('achievements')} — badges and rank-ups as they happen; you're already earning\n` +
            `🎬 ${ch('clips')} — clips and highlights\n` +
            `🌿 ${ch('dabCorner')} — 420-friendly hangout\n` +
            `📜 ${ch('rules')} — the rules, quick read\n\n` +
            `**📚 Strategy channels** — a deep dive for every mode:\n${strategyLine()}\n\n` +
            `**Getting AI access:**\n` +
            `Go to ${ch('communityAi')} and react with ${emoji} on the message there to get the **${roleName}** role. Then head to ${ch('archAi')} and ask away.\n\n` +
            '**Role tiers — contribute and level up:**\n' +
            `🤖 **AI Enabled** — react in ${ch('communityAi')}. Then ask questions + \`!suggest\`\n` +
            '🎓 **Arch Scholar** (5 approved suggestions) — unlock `!addfact`, `!opinion`, `!faq`, `!listfacts`, `!listopinions`\n' +
            '🧙 **Arch Sage** (15 approved suggestions) — unlock `!removefact`, `!removeopinion`\n\n' +
            '**Useful commands:**\n' +
            '`!suggest <text>` — submit a correction or new info (approved = credit + rank progress)\n' +
            '`!rank` — your activity, badges and rank · `!achievements` — every badge, earned and locked\n' +
            '`!help` — full command list · `!contributors` — top contributors\n\n' +
            '**Our guilds — both recruiting:**\n' +
            guildReqs.guildLines() + '\n' +
            guildReqs.welcomeLine() + '\n' +
            // A full URL, not <#id>: this is the one link that must work in a DM.
            guildReqs.recruitPointer(`https://discord.com/channels/${guildId}/${CHANNELS.guildRecruit.id}`) + '\n\n' +
            '⚔️ **Already in XYIAN OFFICIAL or ProjectXY?**\n' +
            'React with ⚔️ on this message to request **guild verification**. An admin will confirm and get you set up.\n\n' +
            '*Thank you in advance for being here. Whether you ask a question, drop a suggestion, or just hang out — you\'re making this community better.*',
        footer: 'Arch 2 Addicts — Built by the community, for the community',
    };
}

module.exports = { CHANNELS, publicWelcome, dmWelcome, isDmWelcome, strategyLine };
