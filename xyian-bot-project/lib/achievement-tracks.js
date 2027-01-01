'use strict';

// ── Track configuration for the achievements engine ─────────────────────────
// Tracks are CONFIG. Every rung and badge below is a `stat >= threshold`
// predicate evaluated by lib/achievements.js; a new demographic channel is one
// more entry here, not code. Thresholds were calibrated on 90+ days of real
// traffic (2026-06 → 09) and the arithmetic is recorded beside each one — an
// achievement nobody reaches is indistinguishable from a broken feature.
//
// bot.js calls buildTracks() with the real channel ids; the tests call it with
// stand-ins and run validateTracks() plus the #dab-corner constraint over the
// result, so a bad threshold or a forbidden metric cannot ship.

/**
 * @param {object} ch  channel ids
 * @param {string[]} ch.strategy         the 14 strategy channels
 * @param {string[]} ch.communityExclude channels that never count for the community track
 * @param {string}   ch.crossServer
 * @param {string}   ch.clips
 * @param {string}   ch.dabCorner
 * @param {string}   ch.archAi
 * @param {string}   ch.runeBuilds       #rune-and-gear-builds (also one of the strategy channels)
 * @param {string[]} ch.guildHalls       both guilds' own channels
 * @param {string}   [ch.owner]          the owner's id, who takes no part in the badges of a year
 */
function buildTracks(ch) {
    return {
        // Every channel except the bot's own plumbing and the recruit channel.
        // Full-history replay (16k messages, 2026-09-08) at 50/150: Tactician 18,
        // Veteran 13. Kyle then doubled the ladder (2026-09-14): at 100/300 it is
        // 15 / 10, six members drop a rung (handled by !achievements recalibrate).
        // Top poster is 1,852 over ~12 months (~155/month): Warlord 5,000 ≈ 20
        // months away for one person, Legend 20,000 ≈ a decade — meant to last.
        community: {
            name: 'Community', emoji: '🏘️',
            channels: { exclude: ch.communityExclude },
            tiers: [
                { role: 'Arch Tactician', threshold: 100,  emoji: '⚔️' },
                { role: 'Arch Veteran',   threshold: 300,  emoji: '🛡️' },
                { role: 'Arch Warlord',   threshold: 5000, emoji: '👑' },
                { role: 'Arch Legend',    threshold: 20000, emoji: '🌟' },  // gates vision access — stays scarce
            ],
            // Listed because `thanked` is opt-in, and naming one stat means naming them all.
            // This is the only track that may have it (see trackRecords).
            stats: ['msgs', 'days', 'streak', 'bestStreak', 'appreciated', 'replies', 'thanked'],
            // 2026-11-03 expansion: every spine gets mid rungs with holders
            // today and top rungs at the ~5-year horizon (arithmetic beside
            // each entry in the catalog, from the full-history replay).
            achievements: [
                'first-words', 'warming-up',
                'regular', 'fixture', 'resident', 'mainstay', 'year-rounder', 'perennial',
                'on-a-roll', 'locked-in', 'fortnight-flame', 'iron-streak', 'seasoned-streak', 'unbroken',
                'crowd-pleaser', 'applauded', 'fan-favorite', 'beloved', 'community-idol', 'living-legend',
                'good-company', 'social-glue', 'conversationalist', 'voice-of-the-arch', 'grand-orator',
                'battle-buddy', { id: 'arch-mentor', role: 'Arch Mentor' }, 'field-guide', 'quartermaster', 'master-at-arms', 'hero-of-the-arch',
            ],
            leaderboard: true,
        },

        // The old ladder's channels keep a "strategy contributor" identity
        // without the dead points ladder. 14 posters in 90d, 26 lifetime.
        strategy: {
            name: 'Strategy', emoji: '🧠',
            channels: { include: ch.strategy },
            achievements: [
                'strategist', 'lab-assistant', { id: 'build-theorist', role: 'Build Theorist' },
                'theorycrafter', 'meta-breaker', 'archmind', 'walking-wiki', 'unified-theory',
                'study-group', 'resident-scholar', 'tenured',
                'lab-partner', 'build-doctor', 'lead-researcher', 'head-of-the-lab', 'nobel-material',
            ],
            leaderboard: false,
        },

        // 15% of all chat (90 days to 2026-12-22) and the busiest strategy
        // channel by far, so it gets its own ladder. A post here counts for
        // Strategy as well: same message, two different questions.
        'rune-forge': {
            name: 'Rune Forge', emoji: '⚒️',
            channels: { include: [ch.runeBuilds] },
            achievements: [
                { id: 'runesmith', role: 'Runesmith' }, 'rune-engraver', 'master-engraver', 'runelord',
                'forge-apprentice', 'keeper-of-the-forge', 'forgemaster', 'everburning-forge',
                'fine-craft', 'masterwork',
            ],
            leaderboard: false,
        },

        // 37% of all chat, more than any public channel. Both guilds share one
        // track on purpose: nobody is ranked against the other guild, and a
        // member who moves between them keeps their days. No leaderboard.
        'guild-hall': {
            name: 'Guild Hall', emoji: '🏮',
            channels: { include: ch.guildHalls },
            achievements: [
                'seat-by-the-fire', { id: 'hearthguard', role: 'Hearthguard' }, 'banner-bearer', 'pillar-of-the-hall', 'hall-eternal',
                'war-council', 'right-hand', 'voice-of-the-hall',
                'hall-favorite', 'hall-hero', 'saga-of-the-hall',
            ],
            leaderboard: false,
        },

        // Kyle: "chatterbox bronze silver and gold tiers", then "10X it — past
        // silver should be harder". Thresholds and arithmetic in the catalog.
        'cross-server': {
            name: 'Cross-Server', emoji: '🌐',
            channels: { include: [ch.crossServer] },
            achievements: [
                'chatterbox-bronze', 'chatterbox-silver', 'chatterbox-gold', 'chatterbox-platinum',
                { id: 'ambassador', role: 'Ambassador' }, 'envoy', 'world-traveler',
                'well-received', 'cross-server-celebrity', 'legend-abroad',
            ],
            leaderboard: true,
        },

        // Kyle: a video or image in #clips-and-highlights is "showboating".
        // The ONLY track that records attachments (opt-in — see trackRecords).
        // Lifetime: 13 members have posted one, 1 has posted 25.
        clips: {
            name: 'Clips & Highlights', emoji: '🎬',
            channels: { include: [ch.clips] },
            stats: ['msgs', 'days', 'streak', 'bestStreak', 'appreciated', 'replies', 'attachments'],
            achievements: [
                'showboat', { id: 'double-feature', role: 'Clip Director' }, 'film-reel', 'highlight-reel', 'blockbuster', 'hall-of-fame',
                'audience-favorite', 'standing-ovation',
            ],
            leaderboard: false,
        },

        // Presence, peer approval, conversation — never volume, never images
        // (docs/brainstorms/dab-corner-gamification.md). No ladder, no
        // leaderboard. 5 messages in its first 17 days: only the first-post
        // badge fires this quarter, and that is the honest state.
        'dab-corner': {
            name: 'Dab Corner', emoji: '🌿',
            channels: { include: [ch.dabCorner] },
            stats: ['msgs', 'days', 'streak', 'bestStreak', 'appreciated', 'replies'],
            // A thank-you said here still counts for Community, but the bot says nothing
            // about it here: "7 so far" in this channel would read as a seller's rating.
            quietThanks: true,
            // 2026-11-03 expansion: the corner's own 420-themed ladder — the
            // theme lives in names and numbers (4, 42, 210, 420); the stats
            // stay presence, approval and conversation per the brainstorm's
            // hard constraint.
            achievements: [
                'pulled-up-a-chair',
                'three-timer',
                { id: 'regular',       name: 'Corner Regular', role: 'Dab Corner Regular' },
                { id: 'fixture',       name: 'Corner Fixture' },
                { id: 'crowd-pleaser', name: 'Crowd Favorite' },
                { id: 'good-company',  threshold: 5, description: 'Replied to other people 5 times' },
                'blunt-rotation',
                'munchie-run', 'half-baked', 'four-twenty-club',
                'highdays', 'evergreen',
                'dank-content', 'puff-puff-pass',
            ],
            leaderboard: false,
        },

        // Kyle: "when someone does their first arch ai message they should
        // auto get tier 1 like arch adept". First rung of the AI ladder, under
        // Arch Scholar (5 approved suggestions) and Arch Sage (15).
        'arch-ai': {
            name: 'Arch AI', emoji: '🧙',
            channels: { include: [ch.archAi] },
            stats: ['aiQuestions'],
            achievements: [
                { id: 'first-question', role: 'Arch Adept' },
                'curious-mind', 'scrying-pool', 'archive-delver', 'oracles-equal',
            ],
            leaderboard: false,
        },

        // Kyle: "achievements for granting roles… start easy and get harder…
        // leadership roundtable style theme". Fed by the audited role-grant
        // path (verify / newxy / newpxy / grant / invite-ai / role add), from
        // whatever channel the command ran in. Nothing to replay — counts from
        // v3.36.0 onward.
        leadership: {
            name: 'Leadership', emoji: '🛡️',
            channels: { include: [] },            // never matches a message — fed only by applyRoleGrant

            stats: ['roleGrants'],
            achievements: ['door-opener', 'recruiter', 'roundtable-steward', 'roundtable-marshal', 'realm-builder'],
            leaderboard: false,
        },

        // Feats an official approved (lib/server-records.js). No message feeds it and there
        // is nothing to replay: the records ledger sets the count (syncRecordsHeld).
        records: {
            name: 'Server Records', emoji: '🏁',
            channels: { include: [] },
            stats: ['recordsHeld'],
            achievements: ['record-holder', 'triple-crown', 'one-for-the-books'],
            leaderboard: false,
        },

        // The weekly quiz (lib/quiz.js). Its own file has the counts, and syncQuiz() sets them.
        // No roles and no leaderboard: the result of each quiz is its ranking.
        quiz: {
            name: 'Quiz', emoji: '🎯',
            channels: { include: [] },
            stats: ['quizRounds', 'quizPerfect', 'quizWins'],
            achievements: ['quiz-regular', 'flawless', 'quiz-champion'],
            leaderboard: false,
        },

        // Only what happens in 2027, in the channels of Community. No roles, and no count of
        // messages. When the year is over, only who has one of these still sees them, so the
        // track stays here for good. docs/ACHIEVEMENTS.md, "The badges of 2027".
        'year-2027': {
            name: 'Year 2027', emoji: '🗓️',
            year: 2027,
            without: ch.owner ? [ch.owner] : [],
            channels: { exclude: ch.communityExclude },
            stats: ['days', 'appreciated', 'replies', 'aiQuestions'],
            achievements: [
                'certified-addict-2027', 'hooked-2027', 'habit-forming-2027', 'beyond-saving-2027',
                'one-more-question-2027', 'enabler-2027', 'lives-here-now-2027',
            ],
            leaderboard: false,
        },
    };
}

/**
 * Every Discord role this system hands out, besides the four community ranks.
 * One list for scripts/create-achievement-roles.js (which makes them) and the
 * tests (which fail if a track grants a role that is not here): roles are
 * granted BY NAME, and a role nobody created is a grant that never happens.
 *
 * `place` is where the script puts a new one. Discord drops a new role at the
 * very bottom, under ArchAddict, which everyone has and which has a color, so
 * its own color would never show.
 *   'channel' — between ArchAddict and the lowest rank
 *   'top'     — right under the bot's own role: above the ranks, below every staff role
 */
const ACHIEVEMENT_ROLES = Object.freeze([
    { name: 'Arch Adept',         color: 0x3498db },
    { name: 'Dab Corner Regular', color: 0x3ba55d },
    { name: 'Arch Mentor',        color: 0xc5e86c, place: 'channel' },
    { name: 'Runesmith',          color: 0xd98e4a, place: 'channel' },
    { name: 'Build Theorist',     color: 0xa29bfe, place: 'channel' },
    { name: 'Ambassador',         color: 0x85c1e9, place: 'channel' },
    { name: 'Hearthguard',        color: 0xff7f6b, place: 'channel' },
    { name: 'Clip Director',      color: 0xff9ec7, place: 'channel' },
    // Not a badge: one holder at a time, moved by lib/monthly-award.js.
    { name: 'Member of the Month', color: 0x7cffcb, place: 'top', hoist: true },
]);

/**
 * Perks: commands an achievement unlocks. Kyle: "it would be cool if each one
 * unlocked skills they can use like commands". `requires.any` lists unlocked
 * keys on `requires.track` — a tier key is `tier:<role>`.
 */
const PERKS = Object.freeze([
    {
        command: 'cheer', name: 'Cheer', emoji: '🎉',
        requires: { track: 'community', any: ['regular', 'tier:Arch Tactician'] },
        usage: '!cheer @user [why]',
        description: 'Post a celebration for someone in the channel',
    },
    {
        command: 'spotlight', name: 'Spotlight', emoji: '🔦',
        requires: { track: 'community', any: ['fixture', 'tier:Arch Veteran'] },
        usage: '!spotlight @user',
        description: "Show off someone's badges and rank to the channel",
    },
    {
        command: 'invite-ai', name: 'AI Invite', emoji: '🤖',
        requires: { track: 'community', any: ['tier:Arch Veteran'] },
        usage: '!invite-ai @user',
        description: 'Grant a member AI access yourself — one per day',
    },
]);

/** Which perks a member has unlocked. */
function perksFor(state, userId) {
    const out = [];
    for (const p of PERKS) {
        const track = state && state.tracks && state.tracks[p.requires.track];
        const user = track && track.users && track.users[userId];
        if (user && p.requires.any.some((k) => user.unlocked[k])) out.push(p);
    }
    return out;
}

function perkAllowed(state, userId, command) {
    return perksFor(state, userId).some((p) => p.command === command);
}

/** The perk a member is closest to, for the "locked" hint in !achievements. */
function perkByCommand(command) {
    return PERKS.find((p) => p.command === command) || null;
}

/** Every perk must point at keys a track can actually unlock. Run by the tests against buildTracks(). */
function validatePerks(tracks) {
    const errors = [];
    const { resolveTrack } = require('./achievements');
    for (const p of PERKS) {
        const t = tracks[p.requires.track];
        if (!t) { errors.push(`perk ${p.command}: unknown track ${p.requires.track}`); continue; }
        const keys = new Set(resolveTrack(p.requires.track, t).map((a) => a.key));
        for (const k of p.requires.any) if (!keys.has(k)) errors.push(`perk ${p.command}: "${k}" is not an achievement on ${p.requires.track}`);
    }
    return errors;
}

module.exports = { buildTracks, ACHIEVEMENT_ROLES, PERKS, perksFor, perkAllowed, perkByCommand, validatePerks };
