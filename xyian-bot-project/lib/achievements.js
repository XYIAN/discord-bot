'use strict';

// ── Community achievements engine ───────────────────────────────────────────
// Pure: no discord.js, no file I/O. bot.js feeds it events and persists the
// state it returns through lib/state-store.js.
//
// WHY THIS EXISTS. The activity XP ladder (Arch Tactician 100 … Legend 1500,
// strategy channels only, 1 point/min) had 0/0/0/0 holders after five months.
// Two causes, both measured: every point earned before the Railway volume
// mounted (2026-05-07) was lost, and the thresholds were ~10× what the real
// traffic supports — the best member's ALL-TIME total was 64 against a first
// rung of 100, and only 3.6% of human messages happened in channels that
// counted. An achievement nobody reaches is indistinguishable from a broken
// feature, and this server ran that experiment for months.
//
// So: one reducer, tracks as config. Every achievement and every tier is a
// `stat >= threshold` predicate over a per-(track, user) record, which means
// progress is always renderable, a threshold change is a number plus a rebuild,
// and a new channel's track is a config entry, not code.
//
// Stats are deliberately about SHOWING UP, peer approval and conversation —
// never volume-of-anything that a member could read as consumption. The one
// exception, `attachments`, is OPT-IN per track and exists for
// #clips-and-highlights, where posting clips is the whole point; #dab-corner
// can never record it (see docs/brainstorms/dab-corner-gamification.md), and
// test/achievements.test.js pins that mechanically.

const { dayKey } = require('./schedule');

const COOLDOWN_MS = 60_000;

/** Every stat the engine knows. A track may restrict which of these it records. */
const STATS = Object.freeze(['msgs', 'days', 'streak', 'bestStreak', 'appreciated', 'replies', 'aiQuestions', 'attachments', 'roleGrants', 'thanked', 'recordsHeld', 'quizRounds', 'quizPerfect', 'quizWins']);

const STAT_LABELS = Object.freeze({
    msgs: 'messages',
    days: 'active days',
    streak: 'day streak',
    bestStreak: 'best day streak',
    appreciated: 'appreciated posts',
    replies: 'replies to others',
    aiQuestions: 'AI questions',
    attachments: 'clips & screenshots posted',
    roleGrants: 'members verified or granted access',
    thanked: 'thank-you points',
    recordsHeld: 'different records held',
    quizRounds: 'quizzes finished',
    quizPerfect: 'quizzes with every answer right',
    quizWins: 'quizzes won with 5 or more players',
});

/**
 * The shared catalog. A track lists the ids it uses and may override name,
 * threshold, role or description per entry (see resolveTrack). Thresholds here
 * are the community-track defaults, calibrated on 90 days of real traffic
 * (2026-06 → 09) so that each rung is reached by a meaningful minority.
 */
const CATALOG = Object.freeze({
    'first-words':      { name: 'First Words',      emoji: '💬', stat: 'msgs',        threshold: 1,   description: 'Posted your first message' },
    'warming-up':       { name: 'Warming Up',       emoji: '🔥', stat: 'msgs',        threshold: 10,  description: '10 messages' },
    'regular':          { name: 'Regular',          emoji: '📅', stat: 'days',        threshold: 7,   description: 'Active on 7 different days' },
    'fixture':          { name: 'Fixture',          emoji: '🏛️', stat: 'days',        threshold: 30,  description: 'Active on 30 different days' },
    'year-rounder':     { name: 'Year-Rounder',     emoji: '🌍', stat: 'days',        threshold: 365, description: 'Active on 365 different days' },
    'on-a-roll':        { name: 'On a Roll',        emoji: '🎲', stat: 'bestStreak',  threshold: 3,   description: '3 days in a row' },
    'locked-in':        { name: 'Locked In',        emoji: '🔒', stat: 'bestStreak',  threshold: 7,   description: '7 days in a row' },
    'iron-streak':      { name: 'Iron Streak',      emoji: '⛓️', stat: 'bestStreak',  threshold: 30,  description: '30 days in a row' },
    'crowd-pleaser':    { name: 'Crowd Pleaser',    emoji: '👏', stat: 'appreciated', threshold: 5,   description: '5 of your posts got a reaction from someone else' },
    'fan-favorite':     { name: 'Fan Favorite',     emoji: '⭐', stat: 'appreciated', threshold: 100, description: '100 appreciated posts' },
    'good-company':     { name: 'Good Company',     emoji: '🤝', stat: 'replies',     threshold: 10,  description: 'Replied to other people 10 times' },
    'conversationalist':{ name: 'Conversationalist',emoji: '🗣️', stat: 'replies',     threshold: 250, description: '250 replies to others' },
    'strategist':       { name: 'Strategist',       emoji: '🧠', stat: 'msgs',        threshold: 1,   description: 'Posted in a strategy channel' },
    'theorycrafter':    { name: 'Theorycrafter',    emoji: '📐', stat: 'msgs',        threshold: 100, description: '100 strategy-channel messages' },
    'pulled-up-a-chair':{ name: 'Pulled Up a Chair',emoji: '🪑', stat: 'msgs',        threshold: 1,   description: 'First post in the corner' },
    'three-timer':      { name: 'Three-Timer',      emoji: '3️⃣', stat: 'days',        threshold: 3,   description: 'Around on 3 different days' },
    'first-question':   { name: 'Arch Adept',       emoji: '🧙', stat: 'aiQuestions', threshold: 1,   description: 'Asked Arch AI your first question' },
    // Cross-server chatter. Kyle: keep bronze/silver reachable, everything past silver
    // hard. Lifetime #cross-server: >=50 → 11 members, >=200 → 7, >=1000 → 0 (top 844).
    // Gold ≈ 10-16 months for the top poster at today's pace; Platinum is his "10,000":
    // 4-7 years for that one person, adjustable later.
    'chatterbox-bronze':{ name: 'Chatterbox Bronze',emoji: '🥉', stat: 'msgs',        threshold: 50,  description: '50 cross-server messages' },
    'chatterbox-silver':{ name: 'Chatterbox Silver',emoji: '🥈', stat: 'msgs',        threshold: 200, description: '200 cross-server messages' },
    'chatterbox-gold':  { name: 'Chatterbox Gold',  emoji: '🥇', stat: 'msgs',        threshold: 2500,description: '2,500 cross-server messages' },
    'chatterbox-platinum':{ name: 'Chatterbox Platinum', emoji: '💎', stat: 'msgs',    threshold: 10000,description: '10,000 cross-server messages' },
    // #clips-and-highlights: the only track allowed to record attachments (see validateTracks).
    'showboat':         { name: 'Showboat',         emoji: '🎬', stat: 'attachments', threshold: 1,   description: 'Posted your first clip or screenshot' },
    'highlight-reel':   { name: 'Highlight Reel',   emoji: '🎞️', stat: 'attachments', threshold: 25,  description: '25 posts with a clip or screenshot' },
    // Leadership (roundtable theme): earned by verifying members and granting access via the
    // bot's commands. Starts easy, gets hard — no history to replay, so it counts from launch.
    'door-opener':      { name: 'Door Opener',      emoji: '🚪', stat: 'roleGrants',  threshold: 1,   description: 'Verified your first member or granted their access' },
    'recruiter':        { name: 'Recruiter',        emoji: '📜', stat: 'roleGrants',  threshold: 5,   description: '5 members verified or granted access' },
    'roundtable-steward':{ name: 'Roundtable Steward', emoji: '🍷', stat: 'roleGrants', threshold: 25, description: '25 members brought in' },
    'roundtable-marshal':{ name: 'Roundtable Marshal', emoji: '⚔️', stat: 'roleGrants', threshold: 100, description: '100 members brought in' },
    'realm-builder':    { name: 'Realm Builder',    emoji: '🏰', stat: 'roleGrants',  threshold: 250, description: '250 members brought in' },

    // ── 2026-11-03 expansion ────────────────────────────────────────────────
    // Calibrated on a full-history replay (scripts/achievements-report.js,
    // 19,866 messages over ~14 months; per-threshold holder counts recorded
    // beside each number as "N now"). Design target: the badge catalog was
    // saturating — most tracks' top badge was within months for an active
    // member — so every spine gains mid rungs reachable this year and top
    // rungs sized for the ~5-year horizon at today's measured pace. Badges
    // are never removed by a rebuild, so a threshold here is a floor forever.

    // Community — days (top member: 260 active days in ~14 months ≈ 18.5/month).
    'resident':         { name: 'Resident',         emoji: '🏠', stat: 'days',        threshold: 90,  description: 'Active on 90 different days' },   // 10 now
    'mainstay':         { name: 'Mainstay',         emoji: '🗿', stat: 'days',        threshold: 180, description: 'Active on 180 different days' },  // 2 now
    'perennial':        { name: 'Perennial',        emoji: '🌳', stat: 'days',        threshold: 730, description: 'Active on 730 different days' },  // 0 now; ~2.5 years for the most consistent member
    // Community — streaks (top bestStreak: 49; four members have hit 30).
    'fortnight-flame':  { name: 'Fortnight Flame',  emoji: '🕯️', stat: 'bestStreak',  threshold: 14,  description: '14 days in a row' },              // 9 now
    'seasoned-streak':  { name: 'Seasoned Streak',  emoji: '⚙️', stat: 'bestStreak',  threshold: 60,  description: '60 days in a row' },              // 0 now; past the best ever recorded (49)
    'unbroken':         { name: 'Unbroken',         emoji: '🌋', stat: 'bestStreak',  threshold: 120, description: '120 days in a row' },             // 0 now; a multi-year ambition
    // Community — appreciation (top: 371 ≈ 26/month).
    'applauded':        { name: 'Applauded',        emoji: '🙌', stat: 'appreciated', threshold: 25,  description: '25 appreciated posts' },          // 14 now
    'beloved':          { name: 'Beloved',          emoji: '💖', stat: 'appreciated', threshold: 250, description: '250 appreciated posts' },         // 4 now
    'community-idol':   { name: 'Community Idol',   emoji: '🎖️', stat: 'appreciated', threshold: 500, description: '500 appreciated posts' },         // 0 now; ~6 months past the top member
    'living-legend':    { name: 'Living Legend',    emoji: '💫', stat: 'appreciated', threshold: 1000, description: '1,000 appreciated posts' },      // 0 now; ~2-3 years for the top member
    // Community — replies (top: 502 ≈ 36/month).
    'social-glue':      { name: 'Social Glue',      emoji: '🧩', stat: 'replies',     threshold: 50,  description: 'Replied to other people 50 times' },   // 13 now
    'voice-of-the-arch':{ name: 'Voice of the Arch',emoji: '📣', stat: 'replies',     threshold: 500, description: '500 replies to others' },         // 1 now
    'grand-orator':     { name: 'Grand Orator',     emoji: '🎙️', stat: 'replies',     threshold: 1000, description: '1,000 replies to others' },      // 0 now; ~1.5 years for the top member

    // Strategy — theorycrafting ladder (top strategy poster: 226 msgs; 3 members past 100).
    'lab-assistant':    { name: 'Lab Assistant',    emoji: '🧪', stat: 'msgs',        threshold: 25,  description: '25 strategy-channel messages' },  // 18 now
    'meta-breaker':     { name: 'Meta Breaker',     emoji: '🧬', stat: 'msgs',        threshold: 250, description: '250 strategy-channel messages' }, // 2 now; just past the top member (226)
    'archmind':         { name: 'Archmind',         emoji: '🦉', stat: 'msgs',        threshold: 500, description: '500 strategy-channel messages' }, // 0 now; years at today's pace
    'study-group':      { name: 'Study Group',      emoji: '📚', stat: 'days',        threshold: 30,  description: 'In the strategy channels on 30 different days' },  // 5 now
    'resident-scholar': { name: 'Resident Scholar', emoji: '🎓', stat: 'days',        threshold: 100, description: 'In the strategy channels on 100 different days' }, // 0 now (top: 69)

    // Cross-server — diplomat ladder beside the Chatterbox medals
    // (top cross-server days: 140 ≈ 10/month; top appreciated there: 147).
    'ambassador':       { name: 'Ambassador',       emoji: '🧳', stat: 'days',        threshold: 30,  description: 'In #cross-server on 30 different days' },   // 10 now
    'envoy':            { name: 'Envoy',            emoji: '🕊️', stat: 'days',        threshold: 100, description: 'In #cross-server on 100 different days' },  // 1 now
    'world-traveler':   { name: 'World Traveler',   emoji: '🗺️', stat: 'days',        threshold: 365, description: 'In #cross-server on 365 different days' },  // 0 now; ~3 years for the top member
    'well-received':    { name: 'Well Received',    emoji: '📬', stat: 'appreciated', threshold: 25,  description: '25 appreciated #cross-server posts' },      // 8 now
    'cross-server-celebrity': { name: 'Cross-Server Celebrity', emoji: '🎇', stat: 'appreciated', threshold: 100, description: '100 appreciated #cross-server posts' }, // 1 now
    'legend-abroad':    { name: 'Legend Abroad',    emoji: '🌠', stat: 'appreciated', threshold: 365, description: '365 appreciated #cross-server posts' },     // 0 now; ~2+ years for the top member

    // Clips — cinema ladder (top: 30 attachments ≈ 2/month; 21 appreciated).
    'double-feature':   { name: 'Double Feature',   emoji: '🎟️', stat: 'attachments', threshold: 5,   description: '5 posts with a clip or screenshot' },        // 5 now
    'film-reel':        { name: 'Film Reel',        emoji: '📽️', stat: 'attachments', threshold: 10,  description: '10 posts with a clip or screenshot' },       // 2 now
    'blockbuster':      { name: 'Blockbuster',      emoji: '🍿', stat: 'attachments', threshold: 50,  description: '50 posts with a clip or screenshot' },       // 0 now; ~1 year past the top member
    'hall-of-fame':     { name: 'Hall of Fame',     emoji: '🏆', stat: 'attachments', threshold: 100, description: '100 posts with a clip or screenshot' },      // 0 now; the ~4-year reel
    'audience-favorite':{ name: 'Audience Favorite',emoji: '🎭', stat: 'appreciated', threshold: 10,  description: '10 appreciated clips' },          // 2 now
    'standing-ovation': { name: 'Standing Ovation', emoji: '🥂', stat: 'appreciated', threshold: 50,  description: '50 appreciated clips' },          // 0 now (top: 21)

    // Dab Corner — 420-themed, within the hard constraint
    // (docs/brainstorms/dab-corner-gamification.md): every stat is presence,
    // peer approval or conversation — the THEME is in the names and the
    // numbers (4, 42, 210, 420), never in what is measured. The channel is
    // young (created 2026-08-21; 60 messages, 7 members, top 13 msgs / 4
    // days), so these are the corner's long game; a rebuild recalibrates if
    // it takes off.
    'blunt-rotation':   { name: 'Blunt Rotation',   emoji: '🔄', stat: 'bestStreak',  threshold: 4,   description: '4 days in a row — keep the rotation going' },  // 0 now (top streak: 1)
    'munchie-run':      { name: 'Munchie Run',      emoji: '🍪', stat: 'msgs',        threshold: 42,  description: '42 corner messages' },            // 0 now (top: 13)
    'half-baked':       { name: 'Half Baked',       emoji: '🥧', stat: 'msgs',        threshold: 210, description: '210 corner messages — halfway to the big one' },
    'four-twenty-club': { name: 'Four-Twenty Club', emoji: '🏵️', stat: 'msgs',        threshold: 420, description: '420 corner messages. The big one.' },
    'highdays':         { name: 'Highdays',         emoji: '🌞', stat: 'days',        threshold: 42,  description: 'Around on 42 different days' },   // 0 now (top: 4)
    'evergreen':        { name: 'Evergreen',        emoji: '🌲', stat: 'days',        threshold: 120, description: 'Around on 120 different days' },
    'dank-content':     { name: 'Dank Content',     emoji: '💚', stat: 'appreciated', threshold: 10,  description: '10 corner posts someone else appreciated' },   // 0 now (top: 4)
    'puff-puff-pass':   { name: 'Puff Puff Pass',   emoji: '🌬️', stat: 'replies',     threshold: 10,  description: 'Passed the conversation back 10 times' },      // 1 now

    // Arch AI — wizard ladder above Arch Adept (top asker: 34 questions ≈ 2.4/month).
    // Distinct from Arch Scholar / Arch Sage, which are the CONTRIBUTION ladder.
    'curious-mind':     { name: 'Curious Mind',     emoji: '🔍', stat: 'aiQuestions', threshold: 10,  description: '10 Arch AI questions asked' },    // 4 now
    'scrying-pool':     { name: 'Scrying Pool',     emoji: '🔮', stat: 'aiQuestions', threshold: 50,  description: '50 Arch AI questions asked' },    // 0 now; ~6 months past the top asker
    'archive-delver':   { name: 'Archive Delver',   emoji: '🗝️', stat: 'aiQuestions', threshold: 100, description: '100 Arch AI questions asked' },   // ~2.5 years for the top asker
    'oracles-equal':    { name: "Oracle's Equal",   emoji: '🧿', stat: 'aiQuestions', threshold: 250, description: '250 Arch AI questions asked' },   // the ~5-year horizon

    // ── 2026-12-22 expansion: the channels people actually use ──────────────
    // Measured over the previous 90 days: guild channels 37% of all chat,
    // #cross-server 23%, #rune-and-gear-builds 15%, #arch-ai 1.4%. None of the
    // busy three earned a role. "N now" and paces are from a full-history
    // replay on 2026-12-22; paces are the last 90 days, per month.

    // Strategy — messages (top: 294 at 45/mo; the fastest poster does 51/mo). Archmind (500)
    // was "years away" in November; it is now ~5 months away, hence the rungs above it.
    'build-theorist':   { name: 'Build Theorist',   emoji: '🔭', stat: 'msgs',        threshold: 50,   description: '50 strategy-channel messages' },    // 10 now — the role rung
    'walking-wiki':     { name: 'Walking Wiki',     emoji: '📖', stat: 'msgs',        threshold: 1000, description: '1,000 strategy-channel messages' }, // 0 now; ~15 months for the top member
    'unified-theory':   { name: 'Unified Theory',   emoji: '🌌', stat: 'msgs',        threshold: 2500, description: '2,500 strategy-channel messages' }, // 0 now; ~4 years
    // Strategy — days (top: 88 at 13/mo, so Resident Scholar's 100 is a month away).
    'tenured':          { name: 'Tenured',          emoji: '🪶', stat: 'days',        threshold: 365,  description: 'In the strategy channels on 365 different days' }, // 0 now; ~21 months
    // Strategy — replies to other people: the helper ladder (top: 107 at 19/mo).
    'lab-partner':      { name: 'Lab Partner',      emoji: '🥽', stat: 'replies',     threshold: 10,   description: '10 replies to others in the strategy channels' },     // 13 now
    'build-doctor':     { name: 'Build Doctor',     emoji: '🩺', stat: 'replies',     threshold: 25,   description: '25 replies to others in the strategy channels' },     // 4 now
    'lead-researcher':  { name: 'Lead Researcher',  emoji: '🔬', stat: 'replies',     threshold: 100,  description: '100 replies to others in the strategy channels' },    // 1 now
    'head-of-the-lab':  { name: 'Head of the Lab',  emoji: '🥼', stat: 'replies',     threshold: 250,  description: '250 replies to others in the strategy channels' },    // 0 now; ~8 months for the top helper
    'nobel-material':   { name: 'Nobel Material',   emoji: '🏅', stat: 'replies',     threshold: 1000, description: '1,000 replies to others in the strategy channels' },  // 0 now; ~4 years

    // Rune Forge — #rune-and-gear-builds on its own (top: 121 msgs at 30/mo, 39 days at 8/mo,
    // 17 appreciated at 2-3/mo). Quiet until October 2026, 190-290 messages a month since.
    'forge-apprentice': { name: 'Forge Apprentice', emoji: '🔨', stat: 'days',        threshold: 7,    description: 'In #rune-and-gear-builds on 7 different days' },     // 13 now
    'keeper-of-the-forge': { name: 'Keeper of the Forge', emoji: '🧯', stat: 'days',  threshold: 30,   description: 'In #rune-and-gear-builds on 30 different days' },    // 1 now
    'forgemaster':      { name: 'Forgemaster',      emoji: '🏗️', stat: 'days',        threshold: 100,  description: 'In #rune-and-gear-builds on 100 different days' },   // 0 now; ~8 months
    'everburning-forge':{ name: 'Everburning Forge',emoji: '☄️', stat: 'days',        threshold: 365,  description: 'In #rune-and-gear-builds on 365 different days' },   // 0 now; ~3.5 years
    'runesmith':        { name: 'Runesmith',        emoji: '⚒️', stat: 'msgs',        threshold: 25,   description: '25 messages in #rune-and-gear-builds' },             // 7 now — the role rung
    'rune-engraver':    { name: 'Rune Engraver',    emoji: '🪨', stat: 'msgs',        threshold: 100,  description: '100 messages in #rune-and-gear-builds' },            // 1 now, second place at 95
    'master-engraver':  { name: 'Master Engraver',  emoji: '💠', stat: 'msgs',        threshold: 500,  description: '500 messages in #rune-and-gear-builds' },            // 0 now; ~13 months
    'runelord':         { name: 'Runelord',         emoji: '🌀', stat: 'msgs',        threshold: 1500, description: '1,500 messages in #rune-and-gear-builds' },          // 0 now; ~4 years
    'fine-craft':       { name: 'Fine Craft',       emoji: '💍', stat: 'appreciated', threshold: 10,   description: '10 appreciated #rune-and-gear-builds posts' },       // 2 now
    'masterwork':       { name: 'Masterwork',       emoji: '👁️', stat: 'appreciated', threshold: 100,  description: '100 appreciated #rune-and-gear-builds posts' },      // 0 now; ~2.5 years

    // Guild Hall — both guilds' own channels, counted together (top: 228 days at 24/mo,
    // 280 replies at 45/mo, 230 appreciated; the fastest earns 20/mo). Days carry the ladder:
    // turning up for your guild is the point, not how much you type.
    'seat-by-the-fire': { name: 'Seat by the Fire', emoji: '🪵', stat: 'days',        threshold: 7,    description: 'In your guild channels on 7 different days' },       // 19 now
    'hearthguard':      { name: 'Hearthguard',      emoji: '🏮', stat: 'days',        threshold: 30,   description: 'In your guild channels on 30 different days' },      // 12 now — the role rung
    'banner-bearer':    { name: 'Banner Bearer',    emoji: '🚩', stat: 'days',        threshold: 100,  description: 'In your guild channels on 100 different days' },     // 5 now
    'pillar-of-the-hall':{ name: 'Pillar of the Hall', emoji: '🏟️', stat: 'days',     threshold: 365,  description: 'In your guild channels on 365 different days' },     // 0 now; ~6 months for the top member
    'hall-eternal':     { name: 'Hall Eternal',     emoji: '♾️', stat: 'days',        threshold: 1000, description: 'In your guild channels on 1,000 different days' },   // 0 now; ~2.5 years for the top member, more for anyone else
    'war-council':      { name: 'War Council',      emoji: '🗡️', stat: 'replies',     threshold: 50,   description: '50 replies to guildmates' },                         // 8 now
    'right-hand':       { name: 'Right Hand',       emoji: '🫱', stat: 'replies',     threshold: 200,  description: '200 replies to guildmates' },                        // 3 now
    'voice-of-the-hall':{ name: 'Voice of the Hall',emoji: '📯', stat: 'replies',     threshold: 1000, description: '1,000 replies to guildmates' },                      // 0 now; ~16 months
    'hall-favorite':    { name: 'Hall Favorite',    emoji: '🍗', stat: 'appreciated', threshold: 25,   description: '25 appreciated guild-channel posts' },               // 10 now
    'hall-hero':        { name: 'Hall Hero',        emoji: '🦸', stat: 'appreciated', threshold: 100,  description: '100 appreciated guild-channel posts' },              // 6 now
    'saga-of-the-hall': { name: 'Saga of the Hall', emoji: '🎻', stat: 'appreciated', threshold: 500,  description: '500 appreciated guild-channel posts' },              // 0 now; ~14 months

    // ── 2026-12-22: thank-you points ────────────────────────────────────────
    // Community — a point when another member thanks you, once a day per thanker
    // (lib/thanks.js). Full-history replay on 2026-12-22: 351 thank-yous, 138 of
    // them aimed at one member, 135 points after the daily cap, 30 members with at
    // least one. About 16 points a month across the server over the last 90 days
    // (top: 25 at 4.7/mo; second: 14 at 1.7/mo).
    'battle-buddy':     { name: 'Battle Buddy',     emoji: '🪖', stat: 'thanked',     threshold: 1,    description: 'Another member thanked you' },                       // 30 now
    'arch-mentor':      { name: 'Arch Mentor',      emoji: '🎯', stat: 'thanked',     threshold: 5,    description: 'Thanked 5 times by other members' },                 // 10 now — the role rung
    'field-guide':      { name: 'Field Guide',      emoji: '🧭', stat: 'thanked',     threshold: 10,   description: 'Thanked 10 times by other members' },                // 4 now
    'quartermaster':    { name: 'Quartermaster',    emoji: '🎒', stat: 'thanked',     threshold: 25,   description: 'Thanked 25 times by other members' },                // 1 now; ~7 months for second place
    'master-at-arms':   { name: 'Master-at-Arms',   emoji: '🏹', stat: 'thanked',     threshold: 50,   description: 'Thanked 50 times by other members' },                // 0 now; ~5 months for the top member, ~1.5 years for the next two
    'hero-of-the-arch': { name: 'Hero of the Arch', emoji: '🎗️', stat: 'thanked',     threshold: 100,  description: 'Thanked 100 times by other members' },               // 0 now; ~16 months for the top member

    // ── 2026-12-22: server records ──────────────────────────────────────────
    // How many DIFFERENT record types a member holds or has held (lib/server-records.js).
    // 0 now for all three: the board opens empty, and no old feats are filled in. There are
    // 7 types, so the first 7 approvals can each be somebody's first badge. A strong player
    // can reach 3 on the four "highest" types alone. 5 needs at least one "lowest power"
    // type as well, and those favor smaller accounts, so it takes both kinds of feat.
    // A test fails if a threshold is higher than the number of types there are.
    'record-holder':    { name: 'Record Holder',    emoji: '🏁', stat: 'recordsHeld', threshold: 1,    description: 'Held a server record' },
    'triple-crown':     { name: 'Triple Crown',     emoji: '🔱', stat: 'recordsHeld', threshold: 3,    description: 'Held 3 different server records' },
    'one-for-the-books':{ name: 'One for the Books',emoji: '📕', stat: 'recordsHeld', threshold: 5,    description: 'Held 5 different server records' },

    // ── 2026-12-23: the quiz ────────────────────────────────────────────────
    // Counts from the quiz's own file (lib/quiz.js), 0 for everybody at the start. There is no
    // traffic to measure yet, so there are only three, one for each count, and all of them low
    // enough to be reached within the first months of a weekly quiz. No higher rungs before
    // there are numbers: docs/ACHIEVEMENTS.md, "Quiz", says what to measure after the first 4 rounds.
    // Nothing for a first quiz: everybody who plays would get it at the same moment, with a
    // post and a private message each.
    'quiz-regular':     { name: 'Quiz Regular',     emoji: '📚', stat: 'quizRounds',  threshold: 5,    description: 'Finished 5 quizzes' },                             // 5 weeks at the earliest; about half a year for somebody who plays every fifth week
    'flawless':         { name: 'Flawless',         emoji: '💯', stat: 'quizPerfect', threshold: 1,    description: 'Had every answer of a quiz right' },               // pure guessing: 1 in 1,024
    'quiz-champion':    { name: 'Quiz Champion',    emoji: '🧠', stat: 'quizWins',    threshold: 3,    description: 'Won 3 quizzes with 5 or more players, alone or shared' },   // 3 weeks at the earliest. The 5 is minPlayersForWin in lib/quiz-config.js; a test compares them

    // ── 2027-01-01: the badges of 2027 ──────────────────────────────────────
    // Only for the track `year-2027`, which counts that one year. The names and bars are Kyle's
    // choice. Beside each: how many would have had it in 2026, without the owner.
    'certified-addict-2027': { name: 'Certified Addict 2027', emoji: '🪪', stat: 'days',      threshold: 10,  description: '10 days here in 2027. It always starts with one quick chapter' },   // 31
    'hooked-2027':      { name: 'Hooked 2027',      emoji: '🪝', stat: 'days',        threshold: 50,   description: '50 days here in 2027. Just one more run, right?' },       // 12
    'habit-forming-2027': { name: 'Habit-Forming 2027', emoji: '🫶', stat: 'appreciated', threshold: 150, description: '150 of your posts got a reaction in 2027. People check your posts like their dailies' },   // 6
    'beyond-saving-2027': { name: 'Beyond Saving 2027', emoji: '🫠', stat: 'days',     threshold: 150,  description: '150 days here in 2027. Your gear gets more rest than you do' },   // 5
    'one-more-question-2027': { name: 'One More Question 2027', emoji: '🪄', stat: 'aiQuestions', threshold: 10, description: '10 questions to Arch AI in 2027. The Elder is out of energy. You are not' },   // 4
    'enabler-2027':     { name: 'Enabler 2027',     emoji: '😈', stat: 'replies',     threshold: 500,  description: '500 replies to others in 2027. You are the guildmate who says "one more run"' },   // 1
    'lives-here-now-2027': { name: 'Lives Here Now 2027', emoji: '🛋️', stat: 'days',  threshold: 250,  description: '250 days here in 2027. We put your name on the couch' },   // 0; the next member had 204
});

// ── state ───────────────────────────────────────────────────────────────────

function emptyState() {
    return { version: 1, rebuiltAt: null, tracks: {} };
}

function emptyUser(username) {
    return {
        username: username || '',
        msgs: 0, lastMsgAt: 0,
        days: 0, lastDay: null, streak: 0, bestStreak: 0,
        appreciated: 0, replies: 0, aiQuestions: 0, attachments: 0, roleGrants: 0, thanked: 0, recordsHeld: 0,
        quizRounds: 0, quizPerfect: 0, quizWins: 0,
        firstAt: null,
        unlocked: {},
    };
}

function ensureUser(state, trackId, userId, username) {
    if (!state.tracks[trackId]) state.tracks[trackId] = { users: {} };
    const users = state.tracks[trackId].users;
    if (!users[userId]) users[userId] = emptyUser(username);
    else if (username) users[userId].username = username;
    return users[userId];
}

// ── config resolution ───────────────────────────────────────────────────────

/**
 * A thread or forum post counts for its parent channel. `parentId` here means
 * THREAD parent only — callers must pass null for a normal text channel, whose
 * discord.js `parentId` is its CATEGORY. Keying a text channel by its category
 * made every include-list track dead and bypassed the community exclude list
 * (caught in review before it shipped).
 */
function channelKey(channel) {
    if (!channel) return null;
    return channel.parentId || channel.id || null;
}

/** Previous calendar day in the same zone — never "minus 24 h", which breaks across DST. */
function prevDayKey(day) {
    const d = new Date(`${day}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
}

/** Which tracks does a channel belong to? A track has either an include list or an exclude list. */
function tracksForChannel(tracks, key) {
    const out = [];
    for (const [id, t] of Object.entries(tracks || {})) {
        const c = t.channels || {};
        if (Array.isArray(c.include)) { if (c.include.includes(key)) out.push(id); }
        else if (Array.isArray(c.exclude)) { if (!c.exclude.includes(key)) out.push(id); }
    }
    return out;
}

/** The Pacific year of a moment. */
const yearOf = (ts) => Number(dayKey(ts).slice(0, 4));

/**
 * Does this member take part in the track, and does this moment count for it? Two optional
 * fields decide: `without` lists who is left out (the owner, in the badges of a year), and
 * `year` is the only year that counts. `ts` is the time of the message, also for a reaction.
 */
function takesPart(track, userId, ts) {
    return !isLeftOut(track, userId) && (track.year === undefined || yearOf(ts) === track.year);
}
function isLeftOut(track, userId) { return (track.without || []).includes(userId); }

/**
 * Does this channel, or the parent of this thread, belong to a track that keeps
 * thank-yous out of sight (`quietThanks`)? There the bot posts nothing about a
 * point, and its commands leave the `thanked` stat out (`hide` in the views).
 */
function quietAboutThanks(tracks, channel) {
    return tracksForChannel(tracks, channelKey(channel)).some((id) => tracks[id].quietThanks === true);
}

/** Bots, webhooks, system messages (joins!), DMs and commands never count. */
function eligibleMessage(m) {
    if (!m || m.authorBot || m.webhookId || m.system || !m.guildId) return false;
    if (typeof m.content === 'string' && m.content.startsWith('!')) return false;
    return true;
}

/**
 * Turn a track's config into a flat, ordered list of resolved achievements.
 * Tiers become achievements too (key `tier:<role>`), so one mechanism unlocks,
 * persists and reconciles everything.
 */
function resolveTrack(trackId, track) {
    const list = [];
    for (const entry of track.achievements || []) {
        const ref = typeof entry === 'string' ? { id: entry } : entry;
        const base = CATALOG[ref.id];
        if (!base) throw new Error(`track "${trackId}" references unknown achievement "${ref.id}"`);
        list.push({
            key: ref.id,
            id: ref.id,
            name: ref.name || base.name,
            emoji: ref.emoji || base.emoji,
            stat: base.stat,
            threshold: ref.threshold != null ? ref.threshold : base.threshold,
            role: ref.role || base.role || null,
            description: ref.description || base.description,
            tier: false,
        });
    }
    for (const t of track.tiers || []) {
        list.push({
            key: `tier:${t.role}`,
            id: `tier:${t.role}`,
            name: t.role,
            emoji: t.emoji || '🏅',
            stat: t.stat || 'msgs',
            threshold: t.threshold,
            role: t.role,
            description: `${t.threshold} ${STAT_LABELS[t.stat || 'msgs']}`,
            tier: true,
        });
    }
    return list;
}

/** Stats a track must NAME in `stats` to record; everything else is on by default. */
const OPT_IN_STATS = Object.freeze(['attachments', 'aiQuestions', 'roleGrants', 'thanked', 'recordsHeld', 'quizRounds', 'quizPerfect', 'quizWins']);

/** Stats that come from live commands, not from channel history — a rebuild must carry them over, not zero them. */
const UNREPLAYABLE_STATS = Object.freeze(['roleGrants', 'recordsHeld', 'quizRounds', 'quizPerfect', 'quizWins']);

/** What the quiz counts. bot.js leaves them out of `!rank` and `!achievements` until the quiz is turned on. */
const QUIZ_STATS = Object.freeze(['quizRounds', 'quizPerfect', 'quizWins']);

/**
 * Does this track record a stat? `attachments` is OPT-IN — "how much did you
 * post pictures of" is exactly the metric #dab-corner must never have — and so
 * is `aiQuestions`, which only means something on the Arch AI track. `thanked`
 * belongs to Community alone: one thank-you is one point, not one per track, and
 * a tally of thanks in #dab-corner would read as a seller's rating. Everything
 * else is on unless `stats` restricts it.
 */
function trackRecords(track, stat) {
    if (OPT_IN_STATS.includes(stat)) return Array.isArray(track.stats) && track.stats.includes(stat);
    return !Array.isArray(track.stats) || track.stats.includes(stat);
}

// ── the reducer ─────────────────────────────────────────────────────────────

function evaluate(trackId, track, user, nowIso) {
    const unlocked = [];
    for (const a of resolveTrack(trackId, track)) {
        if (user.unlocked[a.key]) continue;
        if ((user[a.stat] || 0) >= a.threshold) {
            user.unlocked[a.key] = nowIso;
            unlocked.push(a);
        }
    }
    return unlocked;
}

/**
 * One point per thanker and helper per day, on the engine's own (Pacific) day.
 * The pairs already counted live in the state, so a redeploy does not forget
 * them. Only the current day and the one before are kept, the latter for a
 * message that arrives late around midnight.
 */
function firstThanksToday(state, evt) {
    const day = dayKey(evt.ts);
    const pair = `${evt.userId || evt.giver || ''}>${evt.thankedUserId}`;
    if (!state.thanksToday) state.thanksToday = {};
    const seen = state.thanksToday[day] || (state.thanksToday[day] = []);
    if (seen.includes(pair)) return false;
    seen.push(pair);
    for (const d of Object.keys(state.thanksToday)) if (d < prevDayKey(day)) delete state.thanksToday[d];
    return true;
}

/**
 * The thank-you half of a message: the point goes to the member who was THANKED,
 * not to the author. Who that is was settled by lib/thanks.js. Returns the point
 * given (for the bot's reply) or null, which covers the daily cap as well.
 * `quiet` means the channel belongs to a track with `quietThanks`: the point
 * counts, and nothing about it may be posted in, or traced to, that channel.
 */
function applyThanks(state, tracks, trackIds, evt, nowIso) {
    const recording = trackIds.filter((id) => trackRecords(tracks[id], 'thanked'));
    // The channel is checked before the pair is: a thank-you that counts nowhere must not use up the day's one.
    if (!recording.length || !evt.thankedUserId || evt.thankedUserId === evt.userId || !firstThanksToday(state, evt)) return null;
    const unlocked = [];
    let count = 0;
    for (const trackId of recording) {
        const user = ensureUser(state, trackId, evt.thankedUserId, evt.thankedUsername);
        user.thanked = (user.thanked || 0) + 1;            // records from before v3.41.0 do not have the field
        count = user.thanked;
        for (const a of evaluate(trackId, tracks[trackId], user, nowIso)) unlocked.push({ trackId, userId: evt.thankedUserId, username: user.username, achievement: a });
    }
    return { userId: evt.thankedUserId, username: evt.thankedUsername, count, unlocked, quiet: quietAboutThanks(tracks, { id: evt.channelId, parentId: evt.parentId }) };
}

/**
 * A human message. evt = { userId, username, channelId, parentId, ts, isReply,
 * repliedToUserId, aiQuestion, attachments, thankedUserId, thankedUsername }.
 * Without a userId the author asked to be forgotten (lib/forget-member.js), and only
 * whoever was thanked gets something. `giver` is then a code that tells two such authors apart.
 * Mutates `state`; returns what newly unlocked, for the author and for whoever
 * was thanked, plus the thank-you point itself (or null).
 */
function applyMessage(state, tracks, evt) {
    const key = channelKey({ id: evt.channelId, parentId: evt.parentId });
    const unlocked = [];
    let changed = false;
    const nowIso = new Date(evt.ts).toISOString();
    const trackIds = tracksForChannel(tracks, key);
    for (const trackId of evt.userId ? trackIds : []) {
        const track = tracks[trackId];
        if (!takesPart(track, evt.userId, evt.ts)) continue;
        const user = ensureUser(state, trackId, evt.userId, evt.username);
        if (!user.firstAt) user.firstAt = nowIso;

        if (trackRecords(track, 'msgs') && evt.ts - (user.lastMsgAt || 0) >= COOLDOWN_MS) {
            user.msgs += 1;
            user.lastMsgAt = evt.ts;
            changed = true;
        }
        if (trackRecords(track, 'days')) {
            const day = dayKey(evt.ts);
            if (user.lastDay !== day) {
                user.streak = user.lastDay === prevDayKey(day) ? user.streak + 1 : 1;
                if (user.streak > user.bestStreak) user.bestStreak = user.streak;
                user.days += 1;
                user.lastDay = day;
                changed = true;
            }
        }
        if (trackRecords(track, 'replies') && evt.isReply && evt.repliedToUserId && evt.repliedToUserId !== evt.userId) {
            user.replies += 1;
            changed = true;
        }
        if (trackRecords(track, 'aiQuestions') && evt.aiQuestion) {
            user.aiQuestions += 1;
            changed = true;
        }
        if (trackRecords(track, 'attachments') && evt.attachments > 0) {
            user.attachments += 1;              // one per message, however many files it carried
            changed = true;
        }
        for (const a of evaluate(trackId, track, user, nowIso)) {
            unlocked.push({ trackId, userId: evt.userId, username: user.username, achievement: a });
            changed = true;
        }
    }
    const thanks = applyThanks(state, tracks, trackIds, evt, nowIso);
    if (thanks) { unlocked.push(...thanks.unlocked); changed = true; }
    return { unlocked, changed, thanks };
}

/**
 * An answered Arch AI question. Only tracks that opt into `aiQuestions` see it,
 * so it can never double-count a message's other stats.
 */
function applyAiQuestion(state, tracks, evt) {
    const key = channelKey({ id: evt.channelId, parentId: evt.parentId });
    const unlocked = [];
    let changed = false;
    const nowIso = new Date(evt.ts).toISOString();
    for (const trackId of tracksForChannel(tracks, key)) {
        const track = tracks[trackId];
        if (!trackRecords(track, 'aiQuestions') || !takesPart(track, evt.userId, evt.ts)) continue;
        const user = ensureUser(state, trackId, evt.userId, evt.username);
        if (!user.firstAt) user.firstAt = nowIso;
        user.aiQuestions += 1;
        changed = true;
        for (const a of evaluate(trackId, track, user, nowIso)) unlocked.push({ trackId, userId: evt.userId, username: user.username, achievement: a });
    }
    return { unlocked, changed };
}

/** How many appreciated message ids a user record remembers. A message older than this could in theory re-count; nobody scrolls that far to farm. */
const APPRECIATED_MEMORY = 500;

/**
 * A successful role grant by a member command (verify / newxy / grant / invite-ai / role add).
 * Not a channel event: it lands on every track that records `roleGrants`, wherever the
 * command was typed. evt = { userId, username, ts }.
 */
function applyRoleGrant(state, tracks, evt) {
    const unlocked = [];
    let changed = false;
    const nowIso = new Date(evt.ts).toISOString();
    for (const [trackId, track] of Object.entries(tracks || {})) {
        if (!trackRecords(track, 'roleGrants')) continue;
        const user = ensureUser(state, trackId, evt.userId, evt.username);
        if (!user.firstAt) user.firstAt = nowIso;
        user.roleGrants += 1;
        changed = true;
        for (const a of evaluate(trackId, track, user, nowIso)) unlocked.push({ trackId, userId: evt.userId, username: user.username, achievement: a });
    }
    return { unlocked, changed };
}

/**
 * Bring `recordsHeld` in line with the records ledger. `held` is the whole truth,
 * { userId: { username, count } } from lib/server-records.js, so the count is SET,
 * never added to: running this twice, or again after a restart, changes nothing.
 * It runs at boot and after every approval and removal. A rebuild carries the count
 * over (UNREPLAYABLE_STATS), because an approval is not a message it could replay.
 *
 * `revokeFor` is the member whose record was just removed as wrong. They lose the
 * badges it gave them: a badge for a record that never was is not an unlock. Nobody
 * else ever loses one here, so raising a threshold later takes nothing away.
 */
function syncRecordsHeld(state, tracks, held, { ts, revokeFor = null } = {}) {
    const unlocked = [];
    const revoked = [];
    let changed = false;
    const nowIso = new Date(ts).toISOString();
    for (const [trackId, track] of Object.entries(tracks || {})) {
        if (!trackRecords(track, 'recordsHeld')) continue;
        const known = (state.tracks[trackId] && state.tracks[trackId].users) || {};
        for (const userId of new Set([...Object.keys(known), ...Object.keys(held)])) {
            const { count, username } = held[userId] || { count: 0, username: null };
            const user = ensureUser(state, trackId, userId, username);
            if (!user.firstAt) user.firstAt = nowIso;
            if (user.recordsHeld !== count) { user.recordsHeld = count; changed = true; }
            if (userId === revokeFor) {
                for (const a of resolveTrack(trackId, track)) {
                    if (a.stat !== 'recordsHeld' || !user.unlocked[a.key] || count >= a.threshold) continue;
                    delete user.unlocked[a.key];
                    revoked.push({ trackId, userId, username: user.username, achievement: a });
                    changed = true;
                }
            }
            for (const a of evaluate(trackId, track, user, nowIso)) {
                unlocked.push({ trackId, userId, username: user.username, achievement: a });
                changed = true;
            }
        }
    }
    return { unlocked, revoked, changed };
}

/**
 * Bring the quiz counts in line with the quiz's own file, like syncRecordsHeld() above: `counts` is the whole truth,
 * { userId: { username, quizRounds, quizPerfect, quizWins } }, and the numbers are SET, never added to. So it can run after every quiz
 * and at every boot, and a restart in between neither doubles nor loses one. Badges are never taken away here.
 */
function syncQuiz(state, tracks, counts, { ts }) {
    const unlocked = [];
    let changed = false;
    const nowIso = new Date(ts).toISOString();
    for (const [trackId, track] of Object.entries(tracks || {})) {
        if (!QUIZ_STATS.some((stat) => trackRecords(track, stat))) continue;
        const known = (state.tracks[trackId] && state.tracks[trackId].users) || {};
        for (const userId of new Set([...Object.keys(known), ...Object.keys(counts)])) {
            const count = counts[userId] || {};
            const user = ensureUser(state, trackId, userId, count.username);
            if (!user.firstAt) user.firstAt = nowIso;
            for (const stat of QUIZ_STATS) if ((user[stat] || 0) !== (count[stat] || 0)) { user[stat] = count[stat] || 0; changed = true; }
            for (const a of evaluate(trackId, track, user, nowIso)) {
                unlocked.push({ trackId, userId, username: user.username, achievement: a });
                changed = true;
            }
        }
    }
    return { unlocked, changed };
}

/** The quiz counts as they stand here, in the shape syncQuiz() takes. It is all that is left of them when the quiz's own file is gone. */
function quizCounts(state) {
    const all = Object.values(state.tracks || {}).flatMap((t) => Object.entries(t.users || {})).filter(([, user]) => QUIZ_STATS.some((stat) => user[stat]));
    return Object.fromEntries(all.map(([userId, user]) => [userId, { username: user.username, ...Object.fromEntries(QUIZ_STATS.map((stat) => [stat, user[stat] || 0])) }]));
}

/**
 * A reaction from someone other than the author. A message counts as
 * appreciated ONCE, remembered by id — so toggling a reaction on and off
 * cannot farm it, and a peer reaction after the author's own still counts.
 * evt = { messageId, authorId, authorUsername, reactorId, channelId, parentId, ts, messageTs }.
 * `messageTs` is when the post was written. History has no time for a reaction, so a track with
 * a `year` goes by the post, or live counting and a rebuild would differ.
 */
function applyReaction(state, tracks, evt) {
    const unlocked = [];
    let changed = false;
    if (!evt.authorId || !evt.messageId || evt.reactorId === evt.authorId) return { unlocked, changed };
    const key = channelKey({ id: evt.channelId, parentId: evt.parentId });
    const nowIso = new Date(evt.ts).toISOString();
    for (const trackId of tracksForChannel(tracks, key)) {
        const track = tracks[trackId];
        if (!trackRecords(track, 'appreciated') || !takesPart(track, evt.authorId, evt.messageTs || evt.ts)) continue;
        const user = ensureUser(state, trackId, evt.authorId, evt.authorUsername);
        if (!Array.isArray(user.appreciatedIds)) user.appreciatedIds = [];
        if (user.appreciatedIds.includes(evt.messageId)) continue;
        user.appreciatedIds.push(evt.messageId);
        if (user.appreciatedIds.length > APPRECIATED_MEMORY) user.appreciatedIds.splice(0, user.appreciatedIds.length - APPRECIATED_MEMORY);
        user.appreciated += 1;
        changed = true;
        for (const a of evaluate(trackId, track, user, nowIso)) {
            unlocked.push({ trackId, userId: evt.authorId, username: user.username, achievement: a });
        }
    }
    return { unlocked, changed };
}

/**
 * Replay history through the same reducer. Stats are REPLACED by the replay;
 * unlocks are MERGED (union, earliest date wins) — an unlock is never taken
 * away by a threshold that moved up, and one newly reachable after a threshold
 * moved down is recorded silently. Events: {type:'message'|'reaction'|'aiQuestion', ...evt}.
 * A history replay cannot see which #arch-ai messages were answered, so the callers
 * emit an aiQuestion event for each one that decide() in lib/arch-ai-intake.js answers.
 */
function rebuild(oldState, tracks, events, nowIso) {
    const state = emptyState();
    const sorted = [...events].sort((a, b) => a.ts - b.ts);
    for (const e of sorted) {
        if (e.type === 'reaction') applyReaction(state, tracks, e);
        else if (e.type === 'aiQuestion') applyAiQuestion(state, tracks, e);
        else applyMessage(state, tracks, e);
    }
    for (const [trackId, t] of Object.entries((oldState && oldState.tracks) || {})) {
        for (const [userId, old] of Object.entries(t.users || {})) {
            const user = ensureUser(state, trackId, userId, null);
            if (!user.username && old.username) user.username = old.username;
            // History has no record of these; keep the live count (never lower it).
            for (const stat of UNREPLAYABLE_STATS) if ((old[stat] || 0) > (user[stat] || 0)) user[stat] = old[stat];
            for (const [key, when] of Object.entries(old.unlocked || {})) {
                if (!user.unlocked[key] || when < user.unlocked[key]) user.unlocked[key] = when;
            }
        }
    }
    state.rebuiltAt = nowIso || new Date().toISOString();
    state.rebuiltTracks = Object.keys(tracks);
    state.rebuiltStats = [...STATS];
    return state;
}

/**
 * Tracks whose channels were never replayed. A track added in a release starts
 * everyone at zero, whatever they posted before, until someone runs the rebuild,
 * and nothing else shows that it is due. Tracks fed by no channel (Leadership)
 * have nothing to replay.
 *
 * A store from before v3.40.0 has no list, so it gets one here, once: the tracks
 * it holds if it was ever rebuilt. Call it at load, before live messages add more.
 */
function tracksNotReplayed(state, tracks) {
    if (!Array.isArray(state.rebuiltTracks)) state.rebuiltTracks = state.rebuiltAt ? Object.keys(state.tracks || {}) : [];
    return Object.entries(tracks)
        .filter(([id, t]) => !state.rebuiltTracks.includes(id) && !(t.channels && Array.isArray(t.channels.include) && !t.channels.include.length))
        .map(([id]) => id);
}

/** What a rebuild covered before v3.41.0, the release that started writing `rebuiltStats` and added `thanked`. */
const STATS_BEFORE_LIST = Object.freeze(['msgs', 'days', 'streak', 'bestStreak', 'appreciated', 'replies', 'aiQuestions', 'attachments', 'roleGrants']);

/** Has history been replayed for this stat? Until then a count is only what happened since the release. */
function isReplayed(state, tracks, trackId, stat) {
    return !tracksNotReplayed(state, tracks).includes(trackId) && (state.rebuiltStats || STATS_BEFORE_LIST).includes(stat);
}

/**
 * What the deploy notice lists as "past posts are not counted yet for …": new
 * tracks by name, and a new STAT on a track that was replayed before the stat
 * existed, such as "Community thank-you points". Empty once a rebuild has run.
 */
function waitingForRebuild(state, tracks) {
    const newTracks = tracksNotReplayed(state, tracks);
    const out = newTracks.map((id) => tracks[id].name);
    for (const [id, t] of Object.entries(tracks)) {
        if (newTracks.includes(id)) continue;
        for (const stat of STATS) {
            if (trackRecords(t, stat) && !UNREPLAYABLE_STATS.includes(stat) && !isReplayed(state, tracks, id, stat)) out.push(`${t.name} ${STAT_LABELS[stat]}`);
        }
    }
    return out;
}

// ── recalibration ───────────────────────────────────────────────────────────

/**
 * A deliberate exception to "unlocks are never removed" (the other one is a removed
 * server record, syncRecordsHeld): when the OWNER raises a tier threshold, members
 * who no longer meet it lose that TIER (and its role). Badges are never touched — they were earned at the threshold of
 * their day. Returns the demotions without applying them.
 */
function recalibratePlan(state, tracks) {
    const plan = [];
    for (const [trackId, track] of Object.entries(tracks || {})) {
        const users = (state.tracks[trackId] && state.tracks[trackId].users) || {};
        const tiers = resolveTrack(trackId, track).filter((a) => a.tier);
        for (const [userId, user] of Object.entries(users)) {
            for (const t of tiers) {
                if (user.unlocked[t.key] && (user[t.stat] || 0) < t.threshold) {
                    plan.push({ trackId, userId, username: user.username, key: t.key, role: t.role, have: user[t.stat] || 0, need: t.threshold });
                }
            }
        }
    }
    return plan;
}

function applyRecalibration(state, plan) {
    for (const d of plan) {
        const user = state.tracks[d.trackId] && state.tracks[d.trackId].users[d.userId];
        if (user) delete user.unlocked[d.key];
    }
    return state;
}

// ── roles ───────────────────────────────────────────────────────────────────

/** Every role name a member has earned across all tracks. */
function rolesOwed(state, tracks, userId) {
    const owed = new Set();
    for (const [trackId, track] of Object.entries(tracks || {})) {
        const user = state.tracks[trackId] && state.tracks[trackId].users[userId];
        if (!user) continue;
        for (const a of resolveTrack(trackId, track)) {
            if (a.role && user.unlocked[a.key]) owed.add(a.role);
        }
    }
    return owed;
}

/**
 * Who is missing an earned role. `heldRoles(userId)` returns the member's
 * current role names, or null if the member is gone — those are skipped.
 */
function reconcilePlan(state, tracks, heldRoles) {
    const plan = [];
    const userIds = new Set();
    for (const t of Object.values(state.tracks || {})) for (const id of Object.keys(t.users || {})) userIds.add(id);
    for (const userId of userIds) {
        const owed = rolesOwed(state, tracks, userId);
        if (!owed.size) continue;
        const held = heldRoles(userId);
        if (!held) continue;
        const missing = [...owed].filter((r) => !held.includes(r));
        if (missing.length) {
            const username = Object.values(state.tracks).map((t) => t.users[userId]).find(Boolean).username;
            plan.push({ userId, username, missing });
        }
    }
    return plan;
}

// ── views ───────────────────────────────────────────────────────────────────
// `hide` lists stats to leave out, badges, totals and progress alike. `now` decides whether the year of a track is over.

/**
 * The badges of a track that this member is shown, without the tiers. None for somebody who is
 * left out. Once the year of the track is over, only what they have: the rest cannot be earned any more.
 */
function shownBadges(trackId, track, user, userId, { hide, now }) {
    if (isLeftOut(track, userId)) return [];
    const over = track.year !== undefined && yearOf(now) > track.year;
    return resolveTrack(trackId, track).filter((a) => !a.tier && !hide.includes(a.stat) && (!over || Boolean(user && user.unlocked[a.key])));
}

function progressText(a, user) {
    return `${Math.min(user[a.stat] || 0, a.threshold)}/${a.threshold} ${STAT_LABELS[a.stat]}`;
}

/** Ladder position on the track that has tiers (the community track). */
function tierStatus(track, user) {
    const tiers = [...(track.tiers || [])].sort((a, b) => a.threshold - b.threshold);
    const stat = (tiers[0] && tiers[0].stat) || 'msgs';
    const pts = user ? user[stat] || 0 : 0;
    let current = null;
    let next = tiers[0] || null;
    for (const t of tiers) {
        const earned = pts >= t.threshold || Boolean(user && user.unlocked && user.unlocked[`tier:${t.role}`]);
        if (earned) { current = t; next = tiers[tiers.indexOf(t) + 1] || null; }
    }
    const prev = current ? current.threshold : 0;
    // Clamped: a tier earned under an older, lower threshold can leave pts below `prev`.
    const filled = next ? Math.max(0, Math.min(10, Math.floor(((pts - prev) / (next.threshold - prev)) * 10))) : 10;
    return { pts, current, next, bar: '█'.repeat(filled) + '░'.repeat(10 - filled), stat };
}

function rankView(state, tracks, userId, { hide = [], now = Date.now() } = {}) {
    const out = { tracks: [], badges: { unlocked: 0, total: 0 } };
    for (const [trackId, track] of Object.entries(tracks || {})) {
        const user = state.tracks[trackId] && state.tracks[trackId].users[userId];
        const badges = shownBadges(trackId, track, user, userId, { hide, now });
        if (track.year !== undefined && !badges.length) continue;
        const unlockedCount = user ? badges.filter((a) => user.unlocked[a.key]).length : 0;
        out.badges.unlocked += unlockedCount;
        out.badges.total += badges.length;
        const view = { id: trackId, name: track.name || trackId, emoji: track.emoji || '', user: user || null, badges: { unlocked: unlockedCount, total: badges.length } };
        if (track.tiers && track.tiers.length) view.ladder = tierStatus(track, user);
        out.tracks.push(view);
    }
    return out;
}

function leaderboard(state, tracks, trackId, n) {
    const track = tracks[trackId];
    if (!track || track.leaderboard === false) return null;
    const users = (state.tracks[trackId] && state.tracks[trackId].users) || {};
    return Object.entries(users)
        .map(([userId, u]) => ({ userId, username: u.username, msgs: u.msgs, tier: tierStatus(track, u).current }))
        .sort((a, b) => b.msgs - a.msgs)
        .slice(0, n || 10);
}

function achievementsView(state, tracks, userId, { hide = [], now = Date.now() } = {}) {
    const out = [];
    for (const [trackId, track] of Object.entries(tracks || {})) {
        const user = (state.tracks[trackId] && state.tracks[trackId].users[userId]) || emptyUser('');
        const unlocked = [];
        const locked = [];
        const badges = shownBadges(trackId, track, user, userId, { hide, now });
        if (track.year !== undefined && !badges.length) continue;
        for (const a of badges) {
            if (user.unlocked[a.key]) unlocked.push({ ...a, when: user.unlocked[a.key] });
            else locked.push({ ...a, progress: progressText(a, user) });
        }
        out.push({ id: trackId, name: track.name || trackId, emoji: track.emoji || '', unlocked, locked });
    }
    return out;
}

/**
 * The `!achievements` embed fields, one per track. Earned badges by name, then
 * the NEXT locked rung on each stat, so a member always sees what is close.
 *
 * It used to list every earned badge with its description, cut at 1,024
 * characters, and show six tracks at most: a member with 18 community badges
 * lost the locked list mid-line, and the seventh track (Leadership) was never
 * shown at all. Discord rejects an embed over 6,000 characters in total, so the
 * test renders the worst case for the real config.
 */
function achievementFields(view) {
    return view.filter((t) => t.unlocked.length || t.locked.length).map((t) => {
        const next = [];
        const seen = new Set();
        for (const a of [...t.locked].sort((x, y) => x.threshold - y.threshold)) {
            if (seen.has(a.stat)) continue;
            seen.add(a.stat);
            next.push(a);
        }
        const rest = t.locked.length - next.length;
        const lines = [];
        if (t.unlocked.length) lines.push(t.unlocked.map((a) => `${a.emoji} ${a.name}`).join(' · '));
        for (const a of next) lines.push(`🔒 **${a.name}** — ${a.progress}`);
        if (rest) lines.push(`-# and ${rest} more after ${next.length === 1 ? 'that' : 'those'}`);
        return { name: `${t.emoji} ${t.name} — ${t.unlocked.length}/${t.unlocked.length + t.locked.length}`, value: lines.join('\n').slice(0, 1024) };
    });
}

// ── config guard ────────────────────────────────────────────────────────────

/**
 * Problems with a tracks config. Empty array = fine. Called by a test against
 * the real CONFIG so a bad threshold or a forbidden metric cannot ship.
 */
function validateTracks(tracks) {
    const errors = [];
    for (const [trackId, t] of Object.entries(tracks || {})) {
        const c = t.channels || {};
        if (!Array.isArray(c.include) && !Array.isArray(c.exclude)) errors.push(`${trackId}: channels needs include[] or exclude[]`);
        try { resolveTrack(trackId, t); } catch (e) { errors.push(e.message); }
        if (t.year !== undefined && !(Number.isInteger(t.year) && t.year >= 2000)) errors.push(`${trackId}: year must be a whole number such as 2027 (${t.year})`);
        if (t.without !== undefined && !Array.isArray(t.without)) errors.push(`${trackId}: without must be a list of member ids`);
        const tiers = t.tiers || [];
        for (let i = 1; i < tiers.length; i++) {
            if (!(tiers[i].threshold > tiers[i - 1].threshold)) errors.push(`${trackId}: tier thresholds must ascend (${tiers[i - 1].role} ${tiers[i - 1].threshold} → ${tiers[i].role} ${tiers[i].threshold})`);
        }
        for (const s of t.stats || []) if (!STATS.includes(s)) errors.push(`${trackId}: unknown stat "${s}"`);
        try {
            const resolved = resolveTrack(trackId, t);
            const seen = new Set();
            for (const a of resolved) {
                if (seen.has(a.key)) errors.push(`${trackId}: duplicate achievement "${a.key}"`);
                seen.add(a.key);
                if (!(Number.isFinite(a.threshold) && a.threshold > 0)) errors.push(`${trackId}: ${a.key} has a bad threshold (${a.threshold})`);
                if (!STATS.includes(a.stat)) errors.push(`${trackId}: ${a.key} uses unknown stat "${a.stat}"`);
                else if (!trackRecords(t, a.stat)) errors.push(`${trackId}: ${a.key} needs stat "${a.stat}" which this track does not record — it can never fire`);
            }
        } catch { /* reported above */ }
    }
    return errors;
}

module.exports = {
    COOLDOWN_MS, STATS, STAT_LABELS, CATALOG, OPT_IN_STATS, UNREPLAYABLE_STATS, QUIZ_STATS,
    emptyState, emptyUser, ensureUser,
    channelKey, prevDayKey, tracksForChannel, quietAboutThanks, eligibleMessage, resolveTrack,
    applyMessage, applyAiQuestion, applyRoleGrant, syncRecordsHeld, syncQuiz, quizCounts, applyReaction, rebuild, tracksNotReplayed, isReplayed, waitingForRebuild,
    rolesOwed, reconcilePlan, recalibratePlan, applyRecalibration,
    tierStatus, rankView, leaderboard, achievementsView, achievementFields, progressText,
    validateTracks,
};
