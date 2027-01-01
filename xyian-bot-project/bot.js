#!/usr/bin/env node
/**
 * XYIAN Bot - Archero 2 community bot
 *
 * Features:
 *   - Daily reset reminder (midnight UTC — 4pm PST / 5pm PDT) → general chat
 *   - Guild recruitment (every other day) → recruit channel
 *   - OpenAI-powered Q&A in #arch-ai (verified roles + AI Enabled)
 *   - !addfact / !removefact / !listfacts for facts
 *   - !opinion / !removeopinion / !listopinions for community opinions
 *   - !suggest for community corrections → admin review queue
 *   - Activity leveling in strategy channels (XP per message → tier roles)
 *   - !rank / !leaderboard for activity progress
 *   - Welcome message for new members
 *   - Thumbs-up/down feedback on Q&A replies
 *   - !forget: what is saved about one member, and how it goes (owner)
 *   - Deploy notification → #debug-logs on startup
 *   - Auto-delete stale scheduled messages when no user activity
 *   - Debug/errors → #debug-logs
 *
 * ⚠️  CHANGELOG RULE: ALWAYS update CHANGELOG.md BEFORE a release to `production`.
 *     The bot parses CHANGELOG.md on startup to determine the version and
 *     post release notes. Newest version MUST be the first ## [x.x.x] entry.
 *     If the changelog is wrong, the deploy is invisible (no debug log, no
 *     release notes). See .cursorrules and README for full rules.
 *
 * Env (required): DISCORD_TOKEN. Every post goes out with the bot token; there
 *   are no channel webhooks (removed in v3.39.0, see lib/channel-post.js).
 * Env (optional): OPENAI_API_KEY, OWNER_ID, CONTRIBUTORS, PORT
 * See docs/ENV-AND-CHANNELS.md for the full list.
 */

const { Client, GatewayIntentBits, Partials, EmbedBuilder, SnowflakeUtil } = require('discord.js');
const fs = require('fs');
const path = require('path');
const { createHealthApp } = require('./lib/health');
const { createLogForwarder, attachConsole } = require('./lib/log-forwarder');
const { reconcilePlan, backfillApprovers, approvedCountFor, restorePlan, restoreReport, unconfirmedKeys, saveProblem, mergeCustomFacts, mergeSeedTopics, applyCustomFactRepairs, earnedTierNames, NAMELESS } = require('./lib/contributions');
const { parseContributors } = require('./lib/contributors');
const achievements = require('./lib/achievements');
const achievementTracks = require('./lib/achievement-tracks');
const monthlyAward = require('./lib/monthly-award');
const rankCard = require('./lib/rank-card');
const { createHeroVote } = require('./lib/hero-vote');
const { createLaneReminder } = require('./lib/lane-reminder');
const gameNight = require('./lib/game-night');
const { createGameNight } = require('./lib/game-night-desk');
const { createPictureVote } = require('./lib/picture-vote-desk');
const { createPictureCollect } = require('./lib/picture-collect-desk');
const { createVotePages } = require('./lib/vote-page');
const { createEventList } = require('./lib/event-list-desk');
const { createTrapChannel } = require('./lib/trap-channel-desk');
const { createGiveaways } = require('./lib/giveaway-desk');
const { createMyYear } = require('./lib/my-year-desk');
const { createYearAwards } = require('./lib/year-awards-desk');
const { threadParentId, messageEvent, channelsFor, collectHistory, withLive, reactedByOthers } = require('./lib/history');
const { thanksReply } = require('./lib/thanks');
const serverRecords = require('./lib/server-records');
const { createRecordDesk } = require('./lib/server-records-desk');
const { createQuiz } = require('./lib/quiz-desk');
const modRules = require('./lib/moderation');
const forgetMember = require('./lib/forget-member');
const { createForgetDesk } = require('./lib/forget-member-desk');
const changelog = require('./lib/changelog');
const usageLib = require('./lib/usage');
const knowledgeRender = require('./lib/knowledge-render');
const prompts = require('./lib/prompt');
const { CHAT_MODEL, CLIENT_SETTINGS, chatSettings } = require('./lib/ai-model');
const guildReqs = require('./lib/guild-requirements');
const welcomeCopy = require('./lib/welcome');
const { createNewcomers } = require('./lib/newcomers-desk');
const priceGuard = require('./lib/price-guard');
const { dropFalseEmptyOpener } = require('./lib/empty-opener');
const visionResponse = require('./lib/vision-response');
const stateStore = require('./lib/state-store');
const feedbackLog = require('./lib/feedback-log');
const guildVerify = require('./lib/guild-verify');
const { createRequestDesk } = require('./lib/open-requests-desk');
const rotatingPost = require('./lib/rotating-post');
const channelPost = require('./lib/channel-post');
const home = require('./lib/home-server');
const { createAppCommands, whisper } = require('./lib/app-commands');
const savedAnswerRules = require('./lib/saved-answers');
const { createSavedAnswers } = require('./lib/saved-answers-desk');
const menuTexts = require('./lib/menu');
const { createMenu } = require('./lib/menu-desk');
const helpTexts = require('./lib/help');
const { createPingRoles } = require('./lib/ping-roles-desk');
const privateChats = require('./lib/private-chats');
const schedule = require('./lib/schedule');
const weeklyBackup = require('./lib/weekly-backup');
const dailyReset = require('./lib/daily-reset');
const archAiIntake = require('./lib/arch-ai-intake');
const { intakeFacts } = require('./lib/history');
require('dotenv').config({ quiet: true });

// Single source of truth: version + changelog are parsed from CHANGELOG.md.
// The parsing itself lives in lib/changelog.js so it can be tested — it
// silently returned nothing for two prose-written releases and the only symptom
// was a "no changelog entries" line in the deploy log.
function readChangelogFile() {
    return fs.readFileSync(path.join(__dirname, 'CHANGELOG.md'), 'utf-8');
}

function parseChangelog() {
    try {
        return changelog.parseChangelog(readChangelogFile());
    } catch (e) {
        console.error('⚠️  Could not parse CHANGELOG.md:', e.message);
        return { version: '0.0.0', lines: [], style: 'prose' };
    }
}

// Look up the release notes for a specific historical version. Used by
// !post-changelog <version> to re-post any release whose original deploy
// failed to get its embed out (e.g. v3.12.0 whose description blew the
// 4096-char limit before chunking was added, or v3.17.0/v3.18.0 which parsed
// to nothing at all).
function getChangelogLinesForVersion(targetVersion) {
    try {
        return changelog.linesForVersion(readChangelogFile(), targetVersion);
    } catch {
        return null;
    }
}

// Build one or more EmbedBuilders so a long changelog body fits inside
// Discord's 4096-char embed description limit. Bullets stay whole — we never
// split mid-bullet, even if it means a chunk is shorter than the limit.
// Discord allows up to 10 embeds per message; if a release somehow exceeds
// that, postChangelogToChannel splits across multiple sends.
function buildChangelogEmbeds(version, blocks) {
    const HARD_LIMIT = 3900; // Headroom under 4096 for safety + embed rendering.
    // Bullets get a glyph and sit tight against each other, the way a list
    // should. Prose is left alone — a bullet in front of three sentences reads
    // badly — and gets a blank line before it so paragraphs stay legible.
    // Discord renders the `###` and `**bold**` markup as-is.
    const rendered = (blocks || []).map((b, i) => {
        const isBullet = b.kind === 'bullet';
        const prev = i > 0 ? blocks[i - 1] : null;
        // Tight only between two consecutive bullets; everything else breathes.
        const sep = prev && isBullet && prev.kind === 'bullet' ? '\n' : '\n\n';
        return { text: isBullet ? `• ${b.text}` : b.text, sep };
    });

    const chunks = [];
    let current = '';
    for (const r of rendered) {
        if (current && current.length + r.text.length + r.sep.length > HARD_LIMIT) {
            chunks.push(current);
            current = '';
        }
        // If a single block itself is over the limit, hard-truncate it so we
        // don't drop the post entirely. Vanishingly rare in practice.
        const safe = r.text.length > HARD_LIMIT ? r.text.slice(0, HARD_LIMIT - 3) + '...' : r.text;
        current += (current ? r.sep : '') + safe;
    }
    if (current) chunks.push(current);
    if (chunks.length === 0) chunks.push('• (no entries)');

    return chunks.map((desc, idx) => {
        const e = new EmbedBuilder().setDescription(desc).setColor(0x00ff88);
        if (idx === 0) e.setTitle(`📦 XYIAN Bot v${version}`);
        const isLast = idx === chunks.length - 1;
        const footer = chunks.length > 1
            ? `XYIAN Bot — Changelog (part ${idx + 1}/${chunks.length})`
            : 'XYIAN Bot — Changelog';
        e.setFooter({ text: footer });
        if (isLast) e.setTimestamp();
        return e;
    });
}

// Post a versioned changelog entry to a channel, splitting across messages
// if it produces more than Discord's 10-embed-per-message ceiling.
async function postChangelogToChannel(channel, version, blocks) {
    const embeds = buildChangelogEmbeds(version, blocks);
    const MAX_PER_MSG = 10;
    for (let i = 0; i < embeds.length; i += MAX_PER_MSG) {
        await channel.send({ embeds: embeds.slice(i, i + MAX_PER_MSG) });
    }
    return embeds.length;
}

const { version: BOT_VERSION, lines: BOT_CHANGELOG, blocks: BOT_CHANGELOG_BLOCKS } = parseChangelog();

// ── Config ──────────────────────────────────────────────────────────────────

const CONFIG = {
    channels: {
        archAi: '1424322391160393790',
        archAiDiscussion: '1424785709914521701',
        guildRecruit: '1419944464608268410',
        changelog: '1424784471395274803',
        // Re-resolved on ready by channel name. The id is the fallback, so the
        // daily reset still has somewhere to go if that lookup fails.
        general: '1419944149410648115',
        crossServer: '1425322796820725760',
        clips: '1419944149410648116',
        dabCorner: '1540418122996121720',
        debugLogs: '1424329611969433703',
        aiData: '1424530610059350086',
        betaTesting: '1429497007814479903',
        achievements: '1547116531161497600',   // the feed every badge / rank-up post goes to
        leadership: '1498069222801277038',     // #leadership-roundtable — officials read this, not #debug-logs
        communityVotes: '1585131714437451866', // #community-votes — read-only for members: the hero vote's polls and rankings
        // Where the button "Send in a picture" goes: #community-votes. Discord does not say whether a member who may not write in
        // a channel can send a file from a pop-up there. If that does not work, use #general instead: '1419944149410648115'.
        pictureCollect: '1585131714437451866',
        quiz: '1585131714437451866',           // where the weekly quiz and its result go: #community-votes for now
        runeBuilds: '1487582861912444979',     // #rune-and-gear-builds — also in strategyChannelIds
        // Where the Thursday reminder that lanes lock goes: #gvg-expedition-strategy. Both guilds talk about Guild Expedition
        // there, so it is one post, not one per guild (Kyle, 2026-12-31). It is in guildHallChannelIds too.
        lanes: '1424147322811580518',
        trap: '1585748042173259980',           // do-not-post-here. Whoever writes there is muted, see lib/trap-channel.js. null: off
    },
    ignoreChannelNames: ['guild-recruit-chat', 'xyian-guild', 'guild-chat', 'recruit', 'guild-recruit'],
    generalChatNames: ['general', 'general-chat', 'main-chat', 'arch-2-addicts'],
    features: {
        tipOfTheDay: false,
        // Master kill switch for the OpenAI-backed Q&A in #arch-ai (text + vision).
        // Toggleable at runtime by the owner via !ai on / !ai off; the choice persists (data/ai-switch.json).
        aiEnabled: true,
        // Vision-specific flag. If false but aiEnabled is true, image attachments
        // are stripped and the message is treated as a text-only question.
        visionEnabled: true,
        // Vision cost guardrails — keep these tight: an image costs far more
        // than a line of text, and it can come from anyone with the role.
        visionMaxImages: 2,
        visionDetail: 'low',          // 'low' | 'high' | 'auto' — 'low' is ~85 tokens/image
        visionCooldownMs: 60_000,     // per-user vision cooldown
    },
    // Roles allowed to use vision (image attachments) in #arch-ai. Anyone else
    // who attaches an image gets a redirect embed and zero OpenAI calls.
    visionTrustedRoleNames: ['XYIAN OFFICIAL', 'ProjectXY Official', 'Admin', 'Moderator', 'Arch Legend'],
    reactionRole: {
        emoji: '🤖',
        roleName: 'AI Enabled',
        messageIds: ['1477906768272166925', '1478172709719380081', '1478934754848931930'],
    },
    roleTiers: [
        { name: 'AI Enabled',   threshold: 0,  canAsk: true,  canSuggest: true,  canAddFact: false, canAddOpinion: false, canRemoveFact: false, canListFacts: false },
        { name: 'Arch Scholar',  threshold: 5,  canAsk: true,  canSuggest: true,  canAddFact: true,  canAddOpinion: true,  canRemoveFact: false, canListFacts: true  },
        { name: 'Arch Sage',    threshold: 15, canAsk: true,  canSuggest: true,  canAddFact: true,  canAddOpinion: true,  canRemoveFact: true,  canListFacts: true  },
    ],
    // The 14 strategy channels — the old XP ladder's scope plus airship-trade-mode, now the `strategy` achievement track.
    strategyChannelIds: new Set([
        '1421930658737164531', // arch2-wiki
        '1419944602651197511', // umbral-tempest
        '1421948149827895498', // arena-pvp
        '1429496650627551332', // fishing-event
        '1487582830702759936', // gem-spending
        '1487582836327186482', // campaign-and-hard-mode
        '1487582841507151883', // peak-arena
        '1487582846548971620', // sky-tower-and-challenges
        '1487582851808624731', // abyssal-tide
        '1487582856732606596', // boss-strategy
        '1487582861912444979', // rune-and-gear-builds
        '1487582867822215300', // event-guides
        '1487582873094721789', // all-star-cup
        '1563903165903016058', // airship-trade-mode
    ]),
    // Both guilds' own channels, for the Guild Hall achievements track.
    guildHallChannelIds: [
        '1424140203152375989', // official-xyian-guild
        '1539266485648760844', // official-projectxy-guild
        '1424147322811580518', // gvg-expedition-strategy
        '1487167727608266863', // boss-strategy (the guild one; the public one is in strategyChannelIds)
        '1487167728556052752', // shackled-jungle
        '1487167729910677564', // rune-gear-strategy-and-presets
    ],
};

/**
 * The channels the bot posts to on its own: the daily reset, the recruitment
 * ad, every #debug-logs line, what officials have to check, the hello to a new member,
 * and the lane reminder.
 *
 * These were three webhook URLs in the environment until v3.39.0. They are
 * channel ids now and the bot posts as itself — see lib/channel-post.js for
 * why. A function, not a constant, because #general is re-resolved by name on
 * ready.
 */
function postTargets() {
    return {
        general: CONFIG.channels.general,
        recruit: CONFIG.channels.guildRecruit,
        admin: CONFIG.channels.debugLogs,
        officials: CONFIG.channels.leadership,
        crossServer: CONFIG.channels.crossServer,
        lanes: CONFIG.channels.lanes,
    };
}

/**
 * Check, once at boot, that the bot can post in each of those channels.
 *
 * A failed post returns null, which almost no caller distinguishes from
 * success — that is what hid a #general outage long enough for it to need its
 * own changelog entry. This reads the bot's real permissions, so a channel it
 * cannot see or speak in is named at boot, not at 4pm when the reset is due.
 * #debug-logs is the worst case: it is the alert channel, so its failure
 * silences the very mechanism that would report a failure. That one is logged
 * hard to stdout, where Railway will still show it.
 */
async function checkPostTargets() {
    const results = await channelPost.checkTargets({
        targets: postTargets(),
        fetchChannel: (id) => client.channels.fetch(id),
        permissionsFor: (channel) => (typeof channel.permissionsFor === 'function' ? channel.permissionsFor(client.user) : null),
        extra: {
            // The daily reset reads what was posted since the last one before
            // it cleans up; without history that check fails closed and the
            // resets pile up. There and in #cross-server the bot also looks, after a
            // restart, whether a new member was welcomed already. Without the right
            // Discord shows an empty list, no error, and they would be pinged twice.
            general: ['ReadMessageHistory'],
            crossServer: ['ReadMessageHistory'],
            // The weekly knowledge backup is posted to #debug-logs as a file.
            admin: ['AttachFiles'],
            // After a restart the lane reminder looks for its own post first. Without history it finds none and posts again.
            lanes: ['ReadMessageHistory'],
        },
    });

    const broken = results.filter((r) => !r.ok);
    if (!broken.length) {
        console.log(`✅ Post channels healthy: ${results.map((r) => r.name).join(', ')}`);
        return results;
    }

    for (const b of broken) {
        // stdout, unconditionally — if admin is the broken one, this is the
        // only place the problem can surface.
        console.error(`🚨 POST CHANNEL DEGRADED: ${b.name} — ${b.reason}`);
    }
    const adminBroken = broken.some((b) => b.name === 'admin');
    if (!adminBroken) {
        await sendToAdmin({
            content: `🚨 **Post channel degraded at boot**\n${broken.map((b) => `• \`${b.name}\` — ${b.reason}`).join('\n')}\n\nCheck the channel still exists and that XY Elder can view it, send messages and embed links there.`,
        });
    }
    return results;
}

// ── OpenAI (optional) ───────────────────────────────────────────────────────

let openai = null;
try {
    const OpenAI = require('openai');
    if (process.env.OPENAI_API_KEY) {
        openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, ...CLIENT_SETTINGS });
        console.log('✅ OpenAI loaded');
    } else {
        console.log('⚠️  No OPENAI_API_KEY — AI Q&A disabled');
    }
} catch {
    console.log('⚠️  openai package not installed — AI Q&A disabled');
}

// ── Knowledge base ──────────────────────────────────────────────────────────

const KNOWLEDGE_PATH = path.join(__dirname, 'data', 'knowledge.json');
const DATA_DIR = path.join(__dirname, 'data');
const SEEDS_DIR = path.join(__dirname, 'seeds');

// First-mount volume seeder. Railway volumes mount empty on first attach and
// shadow files baked into the image at the mount path, so files committed
// under data/ would appear missing on the very first deploy. We keep an
// authoritative snapshot of knowledge.json under seeds/ (outside any mount
// path) and copy it in when the live file is missing. Idempotent and
// non-destructive — never overwrites an existing target. Other data files
// (activity/feedback) already treat "missing" as empty, so they don't need
// seeding.
function seedDataFiles() {
    if (!fs.existsSync(DATA_DIR)) {
        try { fs.mkdirSync(DATA_DIR, { recursive: true }); }
        catch (e) { console.error('❌ Could not create data dir:', e.message); return; }
    }
    if (!fs.existsSync(SEEDS_DIR)) return;
    // Not suggestions.json, the contribution ledger: its seed has keys instead of
    // member ids, and a raw copy would leave records that count for nobody and that
    // no later merge repairs. restoreSuggestionsLedger() rebuilds it at ready.
    const seedables = ['knowledge.json'];
    for (const filename of seedables) {
        const target = path.join(DATA_DIR, filename);
        const seed = path.join(SEEDS_DIR, filename);
        if (fs.existsSync(target)) continue;
        if (!fs.existsSync(seed)) continue;
        try {
            fs.copyFileSync(seed, target);
            const bytes = fs.statSync(target).size;
            console.log(`📦 Seeded ${filename} from seeds/ (${bytes} bytes) — first-mount volume hydration`);
        } catch (e) {
            console.error(`❌ Failed to seed ${filename}:`, e.message);
        }
    }
}

seedDataFiles();

let knowledge = loadKnowledge();

function loadKnowledge() {
    try {
        return JSON.parse(fs.readFileSync(KNOWLEDGE_PATH, 'utf8'));
    } catch (e) {
        console.error('❌ Failed to load knowledge.json:', e.message);
        return { custom_facts: [] };
    }
}

// ── LLM usage accounting ────────────────────────────────────────────────────
// Records what each OpenAI call actually consumed, so prompt-size changes can
// be measured instead of argued about. Deliberately best-effort throughout: a
// failure to write the ledger must never stop the bot answering a question.
const USAGE_PATH = path.join(__dirname, 'data', 'usage.json');

function loadUsage() {
    try {
        return JSON.parse(fs.readFileSync(USAGE_PATH, 'utf8'));
    } catch {
        return usageLib.emptyState();
    }
}

let usageState = loadUsage();

/** ISO date in Pacific — the timezone every other report in this bot uses. */
function usageDayKey() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
}

function recordApiUsage(model, usage, promptChars) {
    try {
        usageState = usageLib.recordUsage(usageState, {
            dayKey: usageDayKey(), model, usage, promptChars,
        });
        fs.writeFileSync(USAGE_PATH, JSON.stringify(usageState, null, 2));
    } catch (e) {
        console.error('⚠️  Could not record API usage:', e.message);
    }
}

function saveKnowledge() {
    try {
        fs.writeFileSync(KNOWLEDGE_PATH, JSON.stringify(knowledge, null, 2));
        return true;
    } catch (e) {
        console.error('❌ Failed to save knowledge.json:', e.message);
        return false;
    }
}

// Suppression list and render options live in lib/knowledge-render.js so there
// is exactly one copy — this used to be duplicated between here and the test
// file, which could silently disagree.
const SUPPRESSED_FROM_PROMPT = knowledgeRender.PRODUCTION_OPTIONS.suppress;

function knowledgeAsText() {
    // Rendering lives in lib/knowledge-render.js so it can be unit-tested — this
    // text is the bot's entire factual grounding, and a silent change to it is a
    // silent change to every answer. A golden test pins its exact output.
    return knowledgeRender.renderKnowledge(knowledge, knowledgeRender.PRODUCTION_OPTIONS);
}

function countFacts() {
    let count = 0;
    for (const [key, val] of Object.entries(knowledge)) {
        if (key === 'custom_facts' || key === 'opinions') {
            count += Array.isArray(val) ? val.length : 0;
        } else if (typeof val === 'object' && val !== null) {
            count += Object.keys(val).length;
        }
    }
    return count;
}

function getRandomFact() {
    const all = [];
    for (const [key, val] of Object.entries(knowledge)) {
        if (key === 'custom_facts' || key === 'opinions') {
            if (Array.isArray(val)) val.forEach(f => all.push(f.text));
        } else if (key === 'tips' && typeof val === 'object') {
            Object.values(val).forEach(t => all.push(t));
        } else if (typeof val === 'object') {
            for (const entry of Object.values(val)) {
                if (entry.note) all.push(entry.note);
                if (entry.description) all.push(entry.description);
            }
        }
    }
    return all.length ? all[Math.floor(Math.random() * all.length)] : null;
}

// ── Feedback log ────────────────────────────────────────────────────────────

// Also entered in the bot's page in Discord's developer portal, and linked in the privacy channel.
const LEGAL_URL = 'https://github.com/XYIAN/discord-bot/blob/production/legal';       // what is true for the bot that is live

/** Which answer got 👍 or 👎, and from whom. */
function logFeedback(question, answer, emoji, user) {
    stateStore.saveState('feedback', feedbackLog.addRating(stateStore.loadState('feedback', []), { question, answer, emoji, user }));
}

// ── Suggestions system ──────────────────────────────────────────────────────

const SUGGESTIONS_PATH = path.join(__dirname, 'data', 'suggestions.json');
const suggestCooldown = new Map();
const SUGGEST_COOLDOWN_MS = 60 * 1000;
const SUGGEST_DAILY_MAX = 5;

/** The ledger as it is on disk. A file that is not there is an empty ledger; one that cannot be used is not. */
function readLedgerFile() {
    try { return weeklyBackup.readLedger(fs.readFileSync(SUGGESTIONS_PATH, 'utf8')); }
    catch (e) { return weeklyBackup.readLedger(null, e); }
}

function loadSuggestions() {
    const ledger = readLedgerFile();
    if (ledger.damaged || ledger.unreadable) console.error(`❌ The suggestions ledger cannot be used: ${ledger.problem}`);
    return keepForgotten('suggestions', ledger.records);            // a backup can be put back at any moment, without a restart
}

function saveSuggestions(suggestions) {
    // Returns whether the write landed. !suggest and !approve used to reply
    // "saved" / "approved" regardless — and this ledger is what ranks are
    // computed from, so a swallowed failure silently cost someone a role.
    const problem = saveProblem(readLedgerFile(), suggestions);
    if (problem) { console.error(`❌ The suggestions ledger was not saved: ${problem}`); return false; }
    if (!stateStore.saveState('suggestions', suggestions)) return false;
    followSuggestions();                                            // the posts about them show what is in there now
    return true;
}
/** Set where savedAnswers is made, further down. Until then there is no post to write again. */
let followSuggestions = () => {};
const NOT_SAVED = '❌ Could not save that, so nothing was changed. Try again in a minute, or tell an admin (it is logged).';

// A damaged ledger is set aside while this file loads, before the login: members can
// write as soon as the bot is connected, and `ready` needs a while to get to the ledger.
// Nothing reaches #debug-logs that early, so restoreSuggestionsLedger() says it.
let ledgerSetAside = null;
function setDamagedLedgerAside() {
    if (!readLedgerFile().damaged) return;
    const name = `suggestions.damaged-${Date.now()}.json`;
    try { fs.renameSync(SUGGESTIONS_PATH, path.join(DATA_DIR, name)); ledgerSetAside = name; }
    catch (e) { console.error(`❌ The suggestions ledger is damaged and could not be set aside: ${e.message}`); }
}
setDamagedLedgerAside();

// Generate the next suggestion ID. Always max(id) + 1 — never length + 1,
// because deletes/edits would otherwise cause ID collisions across the
// !suggest, vision-candidate, and sync-facts entry points.
function nextSuggestionId(suggestions) {
    if (!Array.isArray(suggestions) || suggestions.length === 0) return 1;
    return suggestions.reduce((max, s) => Math.max(max, s.id || 0), 0) + 1;
}

function canSuggest(userId) {
    const now = Date.now();
    const tracker = suggestCooldown.get(userId) || { count: 0, firstAt: now, lastAt: 0 };
    if (now - tracker.lastAt < SUGGEST_COOLDOWN_MS) return { ok: false, reason: 'Please wait a minute between suggestions.' };
    if (now - tracker.firstAt > 24 * 60 * 60 * 1000) {
        tracker.count = 0;
        tracker.firstAt = now;
    }
    if (tracker.count >= SUGGEST_DAILY_MAX) return { ok: false, reason: `You've hit the daily limit (${SUGGEST_DAILY_MAX} suggestions). Try again tomorrow!` };
    return { ok: true, tracker };
}

function recordSuggestion(userId) {
    const now = Date.now();
    const tracker = suggestCooldown.get(userId) || { count: 0, firstAt: now, lastAt: 0 };
    tracker.count++;
    tracker.lastAt = now;
    suggestCooldown.set(userId, tracker);
}

// Parse !approve arg syntax:
//   !approve 5
//   !approve 5 runes
//   !approve 5 runes frostshard
//   !approve 5 | cleaned-up text
//   !approve 5 runes frostshard | cleaned-up text
// The pipe separator lets a moderator override the suggestion's text in place
// at approval time without needing a separate !edit step.
function parseApproveArgs(argText) {
    const sepIdx = argText.indexOf('|');
    const left = (sepIdx === -1 ? argText : argText.slice(0, sepIdx)).trim();
    const overrideRaw = sepIdx === -1 ? '' : argText.slice(sepIdx + 1).trim();
    const tokens = left.split(/\s+/).filter(Boolean);
    return {
        id: parseInt(tokens[0], 10),
        category: tokens[1] ? tokens[1].toLowerCase() : null,
        key: tokens[2] ? tokens[2].toLowerCase() : null,
        overrideText: overrideRaw.length > 0 ? overrideRaw : null,
    };
}

// Build a short snake_case key from free text. Used when an approver doesn't
// specify one and the vision pass didn't propose one either.
function autoKey(text, fallbackId) {
    const words = (text || '').toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(w => w.length > 1 && !['the', 'and', 'for', 'with', 'this', 'that'].includes(w));
    const slug = words.slice(0, 3).join('_').slice(0, 30);
    return slug || `note_${fallbackId}`;
}

// Apply an approved suggestion to the knowledge base in the right category.
// Returns { ok: true, locator, undo } on success, { ok: false, error } on failure. It is only in memory until saveKnowledge(),
// and undo() takes it out again. When it is in there already, because the bot stopped before the suggestion was marked, that one counts.
//
// Shape rules:
//   - custom_facts / opinions stay arrays of { text, added_by, added_at }.
//   - Structured top-level categories (weapons, runes, characters, ...) are
//     keyed objects. Approved entries are written as
//       { text, added_by, added_at, source }
//     so they share one shape regardless of origin (suggestion / vision /
//     addfact). Pre-existing curated entries (objects with skill_levels etc.)
//     remain valid — knowledgeAsText() prefers .text when present and falls
//     back to JSON-serializing the structured shape.
/**
 * The fact that came from this suggestion, wherever it was put: { locator, text, isShared, inCode, remove }, or null. Only by `from` in the fact,
 * the refOf() of every suggestion that brought these words: words and names alone would hit the fact of somebody else.
 * remove() takes the suggestion off, and the fact goes when it was the only one. It returns what puts it back.
 */
function factFrom(ref) {
    const isIt = (e) => Boolean(e) && Array.isArray(e.from) && e.from.includes(ref);
    for (const [category, all] of Object.entries(knowledge)) {
        if (!all || typeof all !== 'object') continue;
        const key = Object.keys(all).find((k) => isIt(all[k]));
        if (key === undefined) continue;
        const fact = all[key], { from, text } = fact, isList = Array.isArray(all), isShared = from.length > 1;
        const remove = () => {
            if (isShared) { fact.from = from.filter((x) => x !== ref); return () => { fact.from = from; }; }
            if (isList) { all.splice(Number(key), 1); return () => all.splice(Number(key), 0, fact); }
            delete all[key];
            return () => { all[key] = fact; };
        };
        // What a start would bring back: seeds/ is merged into the knowledge base, facts of their own by their words and the rest by their place.
        const inCode = () => { try { const seed = JSON.parse(fs.readFileSync(path.join(SEEDS_DIR, 'knowledge.json'), 'utf8'))[category] || {}; return isList ? Object.values(seed).some((e) => e && e.text === text) : Object.hasOwn(seed, key); } catch { return false; } };
        return { locator: isList ? category : `${category}.${key}`, text, isShared, inCode, remove };
    }
    return null;
}
function applyApprovedToKnowledge({ category, key, text, by, suggestionId, ref, source }) {
    const today = new Date().toISOString().split('T')[0];
    const credit = `${by} (via suggestion)`;
    const entrySource = source || 'suggestion';
    const from = ref ? { from: [ref] } : {};
    // The same words by the same member are there once, and know both suggestions. 'before': from a time when nobody noted that.
    const isIt = (e) => Boolean(e) && e.text === text && e.added_by === credit;
    const together = (e, locator) => {
        const before = e.from;
        if (ref) e.from = [...(before || ['before']), ref];
        return { ok: true, locator, undo: () => { if (before) e.from = before; else delete e.from; } };
    };

    if (!category || category === 'custom_facts') {
        if (!knowledge.custom_facts) knowledge.custom_facts = [];
        if (knowledge.custom_facts.some(isIt)) return together(knowledge.custom_facts.find(isIt), 'custom_facts');
        knowledge.custom_facts.push({ text, added_by: credit, added_at: today, source: entrySource, ...from });
        return { ok: true, locator: 'custom_facts', undo: () => knowledge.custom_facts.pop() };
    }
    if (category === 'opinions') {
        if (!knowledge.opinions) knowledge.opinions = [];
        if (knowledge.opinions.some(isIt)) return together(knowledge.opinions.find(isIt), 'opinions');
        knowledge.opinions.push({ text, added_by: credit, added_at: today, source: entrySource, ...from });
        return { ok: true, locator: 'opinions', undo: () => knowledge.opinions.pop() };
    }
    if (!KNOWLEDGE_CATEGORIES.has(category)) {
        return { ok: false, error: `Unknown category \`${category}\`. Valid: ${[...KNOWLEDGE_CATEGORIES, 'custom_facts', 'opinions'].join(', ')}` };
    }
    if (!knowledge[category] || typeof knowledge[category] !== 'object' || Array.isArray(knowledge[category])) {
        knowledge[category] = {};
    }
    const there = Object.keys(knowledge[category]).find((k) => isIt(knowledge[category][k]));
    if (there) return together(knowledge[category][there], `${category}.${there}`);
    let finalKey = key || autoKey(text, suggestionId);
    if (Object.prototype.hasOwnProperty.call(knowledge[category], finalKey)) {
        // Collision: append a numeric suffix until free.
        let n = 2;
        while (Object.prototype.hasOwnProperty.call(knowledge[category], `${finalKey}_${n}`)) n++;
        finalKey = `${finalKey}_${n}`;
    }
    knowledge[category][finalKey] = {
        text,
        added_by: credit,
        added_at: today,
        ...from,
        source: entrySource,
    };
    return { ok: true, locator: `${category}.${finalKey}`, undo: () => { delete knowledge[category][finalKey]; } };
}

// ── What officials do with a suggestion ─────────────────────────────────────
// `!approve`, `!edit` and `!reject`, and the buttons under the post about it (lib/saved-answers-desk.js). From reading the
// ledger to saving it nothing waits, so when two officials decide at once, the second one gets `gone`.

/** A pending one, in a ledger of its own to change and save. */
function pendingSuggestion(id) {
    const all = loadSuggestions();
    return { all, record: all.find((s) => s.id === id && s.status === 'pending') };
}

/** Returns { ok, record, locator }, { gone: true }, { error }, or {} when it could not be saved. Then nothing was changed, and it can be tried again. */
async function approveSuggestion({ id, category, key, overrideText, by, guild }) {
    const { all, record } = pendingSuggestion(id);
    if (!record) return { gone: true };
    const finalText = overrideText || record.text;
    const finalCategory = category || record.proposed_category || 'custom_facts';
    // In already: the bot was stopped between the two saves below. It goes to where this official wants it.
    const ref = savedAnswerRules.refOf(record), there = factFrom(ref), putBack = there ? there.remove() : () => {};
    const result = applyApprovedToKnowledge({
        category: finalCategory,
        key: key || record.proposed_key || null,
        text: finalText,
        by: record.by,
        suggestionId: record.id,
        ref,
        source: record.source || 'suggestion',
    });
    if (!result.ok) { putBack(); return { error: result.error }; }
    const undo = () => { result.undo(); putBack(); };

    record.status = 'approved';
    record.reviewed_by = by.username;
    record.reviewed_at = new Date().toISOString();
    // Durable approver attribution (id + name), matching the
    // backfill so every approval records contributor AND approver.
    record.approvedBy = by.id;
    record.approvedByName = by.username;
    record.approved_category = finalCategory;
    record.approved_locator = result.locator;
    if (overrideText) {
        if (!record.original_text) record.original_text = record.text;
        record.text = finalText;
        record.edited_by = by.username + ' (at approval)';
        record.edited_at = record.reviewed_at;
    }

    // The fact first. If the bot is stopped between the two, the suggestion still waits, and the next look finds the fact (catchUp). The other
    // way round it said "added" about a fact that nobody has.
    if (!saveKnowledge()) { undo(); return {}; }
    if (!saveSuggestions(all)) { undo(); saveKnowledge(); return {}; }

    // Check if the contributor earned a tier upgrade. Reconcile
    // afterwards as a safety net: if the grant above failed for any
    // reason, this catches it instead of losing the rank silently.
    if (record.userId && guild) {
        await checkTierUpgrade(guild, record.userId, record.by);
        reconcileContributorRoles(guild, { reason: 'post-approval' })
            .catch(e => console.error(`❌ Post-approval reconcile failed: ${e.message}`));
    }

    // DM the contributor
    if (record.userId) {
        try {
            const contributor = await client.users.fetch(record.userId);
            const approvedTotal = getApprovedCountForUser(record.userId);
            const nextTier = CONFIG.roleTiers.find(t => t.threshold > approvedTotal);
            const progressLine = nextTier
                ? `You now have **${approvedTotal}** approved suggestion${approvedTotal === 1 ? '' : 's'}. ${nextTier.threshold - approvedTotal} more until **${nextTier.name}**!`
                : `You now have **${approvedTotal}** approved suggestions. You've reached the highest tier!`;
            // They did not send this one in themselves.
            const byOthers = record.source === 'message' && !savedAnswerRules.isOwn(record);
            const sourceLine = record.source === 'vision'
                ? '_(spotted from your screenshot — thanks for sharing!)_\n\n'
                : byOthers ? '_(from a message of yours that was saved for Arch AI)_\n\n' : '';
            await contributor.send(
                `✅ **${byOthers ? 'Arch AI has learned something from you!' : 'Your suggestion was approved!'}**\n\n` +
                sourceLine +
                `> ${finalText.substring(0, 300)}\n\n` +
                `Filed under \`${result.locator}\`. This is now part of the bot's knowledge base and will be used to answer questions.\n\n` +
                `${progressLine}\n\n` +
                (byOthers ? 'You don\'t want it to be used? Tell an official, and they take it out.\n\n' : '') +
                `*Thank you for making the bot smarter for everyone!*`
            );
        } catch { /* DMs disabled */ }
    }
    return { ok: true, record, locator: result.locator };
}

function editSuggestion({ id, text, by }) {
    const { all, record } = pendingSuggestion(id);
    if (!record) return { gone: true };
    if (!record.original_text) record.original_text = record.text;
    record.text = text;
    record.edited_by = by.username;
    record.edited_at = new Date().toISOString();
    return saveSuggestions(all) ? { ok: true, record } : {};
}

/** `told`: until the member had their private message, or refused it. */
function rejectSuggestion({ id, reason, by }) {
    const { all, record } = pendingSuggestion(id);
    if (!record) return { gone: true };
    record.status = 'rejected';
    record.reason = reason;
    record.reviewed_by = by.username;
    record.reviewed_at = new Date().toISOString();
    if (!saveSuggestions(all)) return {};
    // Whoever did not send it in themselves gets no "no" about it: the bot's message under theirs just goes.
    const told = !record.userId || (record.source === 'message' && !savedAnswerRules.isOwn(record)) ? null
        : client.users.fetch(record.userId).then((contributor) => contributor.send(
            `📝 **Update on your suggestion:**\n\n` +
            `> ${record.text.substring(0, 300)}\n\n` +
            `This one wasn't added to the knowledge base.\n` +
            `**Reason:** ${reason}\n\n` +
            `Don't be discouraged! You can always send another one with \`!suggest\`. Thank you for helping Arch AI!`
        )).catch(() => null);                                       // DMs disabled
    return { ok: true, told };
}

/**
 * An official takes out again what came from a suggestion. Returns { ok, found, isShared, comesBack }, { gone: true }, or {} when it could not
 * be saved. `isShared`: another suggestion brought the same words, so the fact stays. `comesBack`: seeds/ has it too.
 */
function takeOutSuggestion({ id, by }) {
    const all = loadSuggestions(), record = all.find((s) => s.id === id && s.status === 'approved');
    if (!record) return { gone: true };
    const fact = factFrom(savedAnswerRules.refOf(record)), comesBack = Boolean(fact) && !fact.isShared && fact.inCode(), putBack = fact && fact.remove();
    if (fact && !saveKnowledge()) { putBack(); return {}; }
    if (!saveSuggestions(all.map((s) => (s === record ? savedAnswerRules.takenBack(s, { by, at: new Date().toISOString() }) : s)))) {
        if (fact) { putBack(); saveKnowledge(); }
        return {};
    }
    return { ok: true, found: Boolean(fact), isShared: Boolean(fact) && fact.isShared, comesBack };
}

// ── Members who are not counted ─────────────────────────────────────────────
// `!forget` (lib/forget-member.js) keeps this list. Everything that counts members goes past it.

let forgottenList = forgetMember.readList(stateStore.loadState(forgetMember.LIST_STORE, {})) || {};
function saveForgottenList(next) {
    if (!stateStore.saveState(forgetMember.LIST_STORE, next)) return false;
    forgottenList = next;
    return true;
}
const isForgotten = (userId) => forgetMember.isOut(forgottenList, userId, Date.now());
/** Also when they are counted again: what was there before stays gone. */
const wasForgotten = (userId) => Object.hasOwn(forgottenList, userId);
/** The event, or null when whoever did it is not counted. */
const counted = (evt) => forgetMember.countable(evt, forgottenList);
/** Facts or the ledger without what a merge with seeds/ or a restored backup brought back about them. */
const keepForgotten = (store, data) => forgetMember.keepOut(store, data, forgottenList);

// ── Community achievements ──────────────────────────────────────────────────
// Replaces the activity XP ladder, which had 0/0/0/0 holders after five months
// (thresholds ~10× the real traffic; points lost before the volume mounted; no
// way to recompute). One engine, tracks as config — see lib/achievements.js
// and lib/achievement-tracks.js. State lives on the volume via state-store.

const TRACKS = achievementTracks.buildTracks({
    strategy: [...CONFIG.strategyChannelIds],
    communityExclude: [CONFIG.channels.debugLogs, CONFIG.channels.changelog, CONFIG.channels.aiData, CONFIG.channels.betaTesting, CONFIG.channels.guildRecruit, CONFIG.channels.trap],
    crossServer: CONFIG.channels.crossServer,
    clips: CONFIG.channels.clips,
    dabCorner: CONFIG.channels.dabCorner,
    archAi: CONFIG.channels.archAi,
    runeBuilds: CONFIG.channels.runeBuilds,
    guildHalls: CONFIG.guildHallChannelIds,
    owner: configuredOwnerId(),
});
for (const problem of achievements.validateTracks(TRACKS)) console.error(`❌ achievement tracks: ${problem}`);

const ACHIEVEMENTS_STORE = 'achievements';
let achievementState = stateStore.loadState(ACHIEVEMENTS_STORE, achievements.emptyState());
if (!achievementState.perkUse) achievementState.perkUse = {};
achievements.tracksNotReplayed(achievementState, TRACKS);      // records which tracks the store covers, before live messages add more
function saveAchievements() { stateStore.saveState(ACHIEVEMENTS_STORE, achievementState); }

// The owner's !ai on/off choice outlives a redeploy.
const AI_SWITCH_STORE = 'ai-switch';
{
    const sw = stateStore.loadState(AI_SWITCH_STORE, null);
    if (sw && typeof sw.aiEnabled === 'boolean') {
        CONFIG.features.aiEnabled = sw.aiEnabled;
        if (!sw.aiEnabled) console.error(`🤖 AI Q&A is OFF (persisted by ${sw.by || 'owner'} at ${sw.at || '?'}) — \`!ai on\` to re-enable.`);
    }
}

/**
 * "<name> got a thank-you point! 7 so far.", in the channel where the thanks was
 * said. It names whatever the point unlocked, so the channel gets one message.
 * It pings nobody: names are free text, and a thank-you is not an alert.
 * Not called where the track config says `quietThanks` (#dab-corner).
 */
async function announceThanks(message, thanks) {
    // Before the first await: a rebuild can replace the state while the member is looked up,
    // and this point was counted in the old one.
    const count = achievements.isReplayed(achievementState, TRACKS, 'community', 'thanked') ? thanks.count : null;
    const badges = achievementState.rebuiltAt ? thanks.unlocked.map((u) => u.achievement) : [];
    const member = await message.guild.members.fetch(thanks.userId).catch(() => null);
    const content = thanksReply({ name: member ? member.displayName : thanks.username, count, badges });
    try { await message.channel.send({ content, allowedMentions: { parse: [] } }); }
    catch (e) { console.error(`❌ Thank-you message failed in #${message.channel.name || message.channel.id}: ${e.message}`); }
}

/** A member's total for !rank and !achievements. Before the first rebuild it says that older ones are missing. */
function thanksTotal(userId) {
    const community = achievementState.tracks.community;
    const user = community && community.users[userId];
    return `**${(user && user.thanked) || 0}**${achievements.isReplayed(achievementState, TRACKS, 'community', 'thanked') ? '' : ' (older ones are still being added)'}`;
}

/**
 * The rank card of a member (lib/rank-card.js): { picture, card }. Null when there is none in time, or when the bot may not
 * send a file into `channel`. A rank is then told in words only, as it was before there were cards.
 */
const rankCards = rankCard.createRankCards();
async function rankCardFor(user, guild, channel) {
    try {
        const mine = channel.permissionsFor?.(client.user);
        if (mine && !mine.has('AttachFiles')) return null;
        const until = Date.now() + rankCard.LIMITS.ms;                           // for all of it: Discord can be slow to say who this is
        const member = guild ? await rankCards.before(until, guild.members.fetch(user.id).catch(() => null)) : null, shown = member || user;
        if (isForgotten(user.id)) return null;
        const card = rankCard.cardOf({
            id: user.id, name: shown.displayName || user.username,
            view: achievements.rankView(achievementState, TRACKS, user.id, { hide: hiddenStats(channel) }),
            board: achievements.leaderboard(achievementState, TRACKS, 'community', Infinity) || [],
            month: Boolean(member && member.roles.cache.some((r) => r.name === monthlyAward.AWARD_ROLE)),
        });
        const picture = await rankCards.get(user.id, card, shown.displayAvatarURL({ extension: 'webp', forceStatic: true, size: 512 }), until);
        return isForgotten(user.id) ? null : { picture, card };                 // it can have been typed meanwhile
    } catch (e) {
        console.error(`🖼️ No rank card for ${user.username}, so only the words: ${e.message}`);
        return null;
    }
}

/**
 * Posts `answer`, which can have a card on it, with `post`. When Discord refuses that one: what `words` says. Only after a clear no,
 * a 4xx. After any other error nobody knows whether the first one is there, so there is no second.
 */
async function postCard(post, answer, words, username) {
    try { return await post(answer); } catch (e) {
        if (!answer.files || !(e.status >= 400 && e.status < 500)) throw e;
        console.error(`🖼️ Discord refused the rank card for ${username}, so only the words: ${e.message}`);
        return post(await words());
    }
}

/** What a command run in this channel must not show: anything about thanks where the track config says `quietThanks`, and the quiz until there is one. */
function hiddenStats(channel) {
    const quietThanks = achievements.quietAboutThanks(TRACKS, { id: channel.id, parentId: threadParentId(channel) });
    return [...(quietThanks ? ['thanked'] : []), ...(quiz.isInUse() ? [] : achievements.QUIZ_STATS)];
}

/**
 * Persist first, announce second — a crash in between loses an embed, never duplicates one.
 * `thanks` is the point this message gave, if any. Its badge is not posted in the channel
 * where the thanks was said: announceThanks() named it there already, or the channel is a
 * quiet one, and then the #achievements post does not name the channel either. The role, the
 * DM and the #achievements post still happen.
 */
async function announceUnlocks(channel, guild, unlocked, thanks = null) {
    if (!unlocked.length) return;
    // Until the first rebuild, every returning member's first message would post a
    // public "First Words" embed. Record silently; the rebuild's reconcile grants roles.
    if (!achievementState.rebuiltAt) return;
    // One feed for every unlock (#achievements); the originating channel is named in
    // the embed so the context is not lost. Falls back to that channel if the feed is gone.
    const feed = CONFIG.channels.achievements ? await client.channels.fetch(CONFIG.channels.achievements).catch(() => null) : null;
    const target = feed || channel;
    const origin = feed && channel && channel.id !== feed.id ? `\n-# in <#${channel.id}>` : '';
    const byUser = new Map();
    for (const u of unlocked) {
        if (!byUser.has(u.userId)) byUser.set(u.userId, { username: u.username, items: [] });
        byUser.get(u.userId).items.push(u);
    }
    for (const [userId, { username, items }] of byUser) {
        const forThanks = Boolean(thanks && thanks.userId === userId);
        const member = guild ? await guild.members.fetch(userId).catch(() => null) : null;
        if (isForgotten(userId)) continue;                                      // since this message was counted
        // Roles: loud on failure. The old ladder's silent `continue` is how a dead feature hid.
        for (const it of items) {
            const roleName = it.achievement.role;
            if (!roleName || !member) continue;
            const role = guild.roles.cache.find((r) => r.name === roleName);
            if (!role) { console.error(`❌ Achievement role "${roleName}" not found in guild — cannot grant to ${username}`); continue; }
            if (member.roles.cache.has(role.id)) continue;
            try {
                await member.roles.add(role);
                console.log(`🏅 Granted ${roleName} to ${username} (${it.trackId})`);
            } catch (e) {
                console.error(`❌ FAILED to grant ${roleName} to ${username}: ${e.message}`);
            }
        }
        const tiers = items.filter((it) => it.achievement.tier);
        const badges = items.filter((it) => !it.achievement.tier);
        const lines = [];
        for (const it of tiers) lines.push(`${it.achievement.emoji} Promoted to **${it.achievement.role}** — ${it.achievement.description} in ${TRACKS[it.trackId].name}`);
        for (const it of badges) lines.push(`${it.achievement.emoji} **${it.achievement.name}** — ${it.achievement.description}${it.achievement.role ? ` · role **${it.achievement.role}**` : ''}`);
        const posted = !(forThanks && target.id === channel.id);
        const card = posted && tiers.length && member ? await rankCardFor(member.user, guild, target) : null;
        if (isForgotten(userId)) continue;                                      // while the card was drawn
        const embed = new EmbedBuilder()
            .setTitle(tiers.length ? '🏆 Rank up!' : '🏆 Achievement unlocked')
            .setDescription(`<@${userId}>\n${lines.join('\n')}${forThanks && thanks.quiet ? '' : origin}`)
            .setColor(tiers.length ? 0xffd700 : 0x5865f2)
            .setFooter({ text: '!rank · !achievements · !leaderboard' });
        if (posted) {
            const words = { embeds: [embed] }, withCard = card && { embeds: [EmbedBuilder.from(embed).setImage(`attachment://${rankCard.FILE}`)], files: [rankCard.fileOf(card.picture)] };
            try { await postCard((post) => target.send(post), withCard || words, () => words, username); }
            catch (e) { console.error(`❌ Achievement announce failed in #${target.name || target.id}: ${e.message}`); }
        }
        // DM mirror for EVERY unlock, badges included — tiers used to be the
        // only DM, so a member who never watched #achievements never learned
        // they'd earned anything (Kyle, 3 Nov 2026). One DM per batch: the
        // engine already groups a single event's unlocks per user, so this
        // cannot send more DMs than events that crossed a threshold.
        if (member) {
            const dmEmbed = new EmbedBuilder()
                .setTitle(tiers.length ? '🏆 You ranked up!' : '🏆 Achievement unlocked!')
                .setDescription(`${lines.join('\n')}\n\nSee your badges and the next ones to aim for with \`!achievements\`, and your overall progress with \`!rank\`. This was also posted in <#${CONFIG.channels.achievements}>.`)
                .setColor(tiers.length ? 0xffd700 : 0x5865f2)
                .setFooter({ text: 'Arch 2 Addicts — Achievements' });
            try { await member.user.send({ embeds: [dmEmbed] }); }
            catch { /* DMs disabled — the public post already went out */ }
        }
        if (tiers.length) {
            const last = tiers[tiers.length - 1];
            const t = last.achievement;
            await sendToAdmin({ content: `🏅 **${t.role}** — ${username} (${userId}) reached ${t.threshold} ${achievements.STAT_LABELS[t.stat]} in ${TRACKS[last.trackId].name}` });
        }
    }
}

/** One list per rebuild in progress, of what members do while it reads the history. See withLive() in lib/history.js. */
const liveDuringRebuild = new Set();
function noteForRebuild(evt) { for (const list of liveDuringRebuild) list.push(evt); }

async function recordMessageActivity(message) {
    if (!achievements.eligibleMessage({ authorBot: message.author.bot, webhookId: message.webhookId, system: message.system, guildId: message.guildId, content: message.content })) return;
    const evt = counted(messageEvent(message, { channelId: message.channel.id, parentId: threadParentId(message.channel) }));
    if (!evt) return;
    noteForRebuild(evt);
    const { unlocked, changed, thanks } = achievements.applyMessage(achievementState, TRACKS, evt);
    if (changed) saveAchievements();
    if (thanks && !thanks.quiet) await announceThanks(message, thanks);
    // Not waited for: the picture of a new rank can take seconds, and the message can be a question to the AI.
    announceUnlocks(message.channel, message.guild, unlocked, thanks).catch((e) => console.error(`❌ Achievement announcement: ${e.message}`));
}

async function recordAiQuestion(message) {
    const evt = counted({ type: 'aiQuestion', messageId: message.id, userId: message.author.id, username: message.author.username, channelId: message.channel.id, parentId: threadParentId(message.channel), ts: Date.now() });
    if (!evt) return;
    noteForRebuild(evt);
    const { unlocked, changed } = achievements.applyAiQuestion(achievementState, TRACKS, evt);
    if (changed) saveAchievements();
    await announceUnlocks(message.channel, message.guild, unlocked);
}

async function recordRoleGrant(message) {
    if (isForgotten(message.author.id)) return;
    const { unlocked, changed } = achievements.applyRoleGrant(achievementState, TRACKS, { userId: message.author.id, username: message.author.username, ts: Date.now() });
    if (changed) saveAchievements();
    await announceUnlocks(message.channel, message.guild, unlocked);
}

async function recordReactionActivity(reaction, user) {
    if (!reaction.message.guildId) return;                 // a private chat: nothing counts there, so fetch nothing
    if (reaction.partial) await reaction.fetch();
    const m = reaction.message;
    if (m.partial) await m.fetch();
    if (!m.guild || !m.author) return;
    if (!achievements.eligibleMessage({ authorBot: m.author.bot, webhookId: m.webhookId, system: m.system, guildId: m.guildId, content: m.content })) return;
    const evt = counted({
        type: 'reaction', messageId: m.id, authorId: m.author.id, authorUsername: m.author.username, reactorId: user.id,
        channelId: m.channel.id, parentId: threadParentId(m.channel), ts: Date.now(), messageTs: m.createdTimestamp,
    });
    if (!evt) return;
    noteForRebuild(evt);
    const { unlocked, changed } = achievements.applyReaction(achievementState, TRACKS, evt);
    if (changed) saveAchievements();
    await announceUnlocks(m.channel, m.guild, unlocked);
}

/** Grant every earned-but-missing achievement role. Runs with the contributor reconcile. */
async function reconcileAchievementRoles(guild, { dryRun = false, reason = 'scheduled' } = {}) {
    const held = new Map();
    for (const t of Object.values(achievementState.tracks || {})) {
        for (const id of Object.keys(t.users || {})) {
            if (held.has(id) || !achievements.rolesOwed(achievementState, TRACKS, id).size) continue;
            const member = await guild.members.fetch(id).catch(() => null);
            held.set(id, member ? member.roles.cache.map((r) => r.name) : null);
        }
    }
    const plan = achievements.reconcilePlan(achievementState, TRACKS, (id) => (held.has(id) ? held.get(id) : null));
    const granted = [];
    for (const entry of plan) {
        const member = await guild.members.fetch(entry.userId).catch(() => null);
        if (!member) continue;
        for (const roleName of entry.missing) {
            if (isForgotten(entry.userId)) break;                               // `!forget` can run at the same time, or was stopped before it got to the counts
            const role = guild.roles.cache.find((r) => r.name === roleName);
            if (!role) { console.error(`❌ Achievement reconcile: role "${roleName}" not found — cannot grant to ${entry.username}`); continue; }
            if (dryRun) { granted.push({ ...entry, roleName, dryRun: true }); continue; }
            try { await member.roles.add(role); granted.push({ ...entry, roleName }); console.log(`✅ Achievement reconcile: granted ${roleName} to ${entry.username}`); }
            catch (e) { console.error(`❌ Achievement reconcile: FAILED to grant ${roleName} to ${entry.username}: ${e.message}`); }
        }
    }
    if (granted.length) {
        const lines = granted.map((g) => `• **${g.username}** → ${g.roleName}`);
        await sendToAdmin({ content: clip(`🏅 **Achievement roles reconciled** (${reason})${dryRun ? ' — DRY RUN' : ''} — ${granted.length}\n${lines.join('\n')}`) });
    }
    return { granted };
}

/** Discord's 2000-char message cap; sendToChannel drops an oversized post with only a log line. */
function clip(text, max = 1900) {
    return text.length <= max ? text : `${text.slice(0, max)}\n… (${text.length - max} more chars)`;
}

/**
 * Replay channel history through the engine. Stats are recomputed; unlocks are
 * merged (never removed). Announces NOTHING per user — one admin summary only.
 * `hide` leaves stats out of the summary it returns, which is posted where the
 * command was run; the one in #debug-logs is always complete.
 */
async function rebuildAchievements(guild, { dryRun = false, hide = [] } = {}) {
    const live = [];
    liveDuringRebuild.add(live);
    let walk;
    try { walk = await collectHistory(guild, channelsFor(guild, Object.values(TRACKS)), { archAiId: CONFIG.channels.archAi }); }
    finally { liveDuringRebuild.delete(live); }
    const { fetched, skipped } = walk;
    const events = withLive(walk.events, live).map(counted).filter(Boolean);       // after the walk: somebody can be forgotten while it runs
    const next = achievements.rebuild(achievementState, TRACKS, events, new Date().toISOString());
    next.perkUse = achievementState.perkUse || {};
    const summarize = (hidden = []) => Object.entries(TRACKS).map(([trackId, t]) => {
        const users = (next.tracks[trackId] && next.tracks[trackId].users) || {};
        const line = [];
        for (const a of achievements.resolveTrack(trackId, t)) {
            const n = Object.values(users).filter((u) => u.unlocked[a.key]).length;
            if (n && !hidden.includes(a.stat)) line.push(`${a.emoji} ${a.name} ${n}`);
        }
        return `**${t.emoji} ${t.name}** — ${Object.keys(users).length} members${line.length ? ' · ' + line.join(' · ') : ''}`;
    });
    if (!dryRun) {
        achievementState = next;
        saveAchievements();
        await reconcileAchievementRoles(guild, { reason: 'rebuild' });
    }
    await sendToAdmin({ content: clip(`🏆 **Achievements rebuild${dryRun ? ' — DRY RUN' : ''}** — ${fetched} messages scanned, ${events.length} events${skipped.length ? `, ${skipped.length} channel(s) unreadable` : ''}\n${summarize().join('\n')}`) });
    return { fetched, events: events.length, summary: summarize(hide) };
}

// ── Member of the Month ─────────────────────────────────────────────────────
// Rules and arithmetic live in lib/monthly-award.js. This half reads Discord,
// moves the role and posts.

const MONTHLY_AWARD_STORE = 'monthly-award';
const monthlyAwardState = stateStore.loadState(MONTHLY_AWARD_STORE, { months: {} });
if (!monthlyAwardState.months) monthlyAwardState.months = {};
const MONTHLY_AWARD_CHECK_MS = 60 * 60 * 1000;
let monthlyAwardRunning = false;

/** Rank a month from history. `winner` is null when nobody clears the bar. */
async function computeMonthlyAward(guild, month) {
    const { events: all, fetched, skipped } = await collectHistory(guild, channelsFor(guild, [TRACKS.community]), { since: monthlyAward.fetchFrom(month), keepMessages: true });
    const events = all.map(counted).filter(Boolean);
    const rows = monthlyAward.rankMonth(events, month, TRACKS.community);
    const excluded = monthlyAward.restingWinners(monthlyAwardState, month);
    excluded.add(guild.ownerId);
    if (configuredOwnerId()) excluded.add(configuredOwnerId());
    // The whole member list in one request: whoever is not on it has left. A failed request throws, so it cannot cost anyone the award.
    const members = await guild.members.fetch();
    for (const r of rows) if (!members.has(r.userId)) excluded.add(r.userId);
    const winner = await monthlyAward.pickWinner(rows, {
        excluded,
        verify: async (row) => {
            const posts = events.filter((e) => e.type === 'reaction' && e.authorId === row.userId && monthlyAward.monthKey(e.ts) === month);
            let n = 0;
            for (const e of posts) if (await reactedByOthers(e.message)) n++;
            return n;
        },
    });
    return { winner, rows, excluded, members, fetched, skipped };
}

async function runMonthlyAward(guild, month) {
    // Checked before the replay: without the role there is nothing to award, and the hourly check would redo the work.
    const role = guild.roles.cache.find((r) => r.name === monthlyAward.AWARD_ROLE);
    if (!role) { console.error(`❌ Monthly award: role "${monthlyAward.AWARD_ROLE}" not found in guild — run scripts/create-achievement-roles.js`); return; }
    const { winner, members, skipped } = await computeMonthlyAward(guild, month);
    const label = monthlyAward.monthLabel(month);
    const unread = skipped.length ? ` · ${skipped.length} channel(s) unreadable` : '';
    const member = winner && members.get(winner.userId);
    await monthlyAward.settleMonth({
        state: monthlyAwardState, month, winner, member, role,
        holders: [...members.filter((m) => m.roles.cache.has(role.id)).values()],
        save: (state) => stateStore.saveState(MONTHLY_AWARD_STORE, state),
    });
    if (!winner) {
        await sendToAdmin({ content: `🌟 **${monthlyAward.AWARD_ROLE}** — nobody reached ${monthlyAward.MIN_POSTS} appreciated posts in ${label}, so there is no award this month.${unread}` });
        return;
    }
    const embed = new EmbedBuilder()
        .setTitle(`🌟 ${monthlyAward.AWARD_ROLE}: ${label}`)
        .setDescription(`<@${winner.userId}> had **${winner.posts}** posts other members reacted to in ${label}.\n\nThey hold the **${monthlyAward.AWARD_ROLE}** role until next month. Want it next? Help people out and post things worth reacting to.`)
        .setColor(role.color || 0x7cffcb)
        .setThumbnail(member.user.displayAvatarURL({ dynamic: true }))
        .setFooter({ text: '!motm for past winners' });
    try {
        const feed = await client.channels.fetch(CONFIG.channels.achievements);
        await feed.send({ embeds: [embed] });
    } catch (e) { console.error(`❌ Monthly award announce failed: ${e.message}`); }
    try { await member.user.send({ embeds: [embed] }); }
    catch { /* DMs disabled — the public post already went out */ }
    await sendToAdmin({ content: `🌟 **${monthlyAward.AWARD_ROLE}** — ${label}: ${winner.username} (${winner.userId}), ${winner.posts} appreciated posts${unread}` });
}

async function maybeRunMonthlyAward() {
    const month = monthlyAward.dueMonth(monthlyAwardState, Date.now());
    const guild = home.of(client);
    if (!month || !guild || monthlyAwardRunning) return;
    monthlyAwardRunning = true;
    try { await runMonthlyAward(guild, month); }
    finally { monthlyAwardRunning = false; }
}

function setupMonthlyAward() {
    let reported = false;
    const check = () => {
        maybeRunMonthlyAward().catch((e) => {
            console.error(`❌ Monthly award failed (will retry within the hour): ${e.message}`);
            if (!reported) sendToAdmin({ content: clip(`❌ **${monthlyAward.AWARD_ROLE}** could not be settled and is retried every hour until the ${monthlyAward.WINDOW_DAYS}th: ${e.message}`) });
            reported = true;
        });
    };
    setInterval(check, MONTHLY_AWARD_CHECK_MS);
    check();
    console.log(`✅ ${monthlyAward.AWARD_ROLE} scheduled (first of each month, 9 AM Pacific)`);
}

// ── Role helpers ────────────────────────────────────────────────────────────

/** Whether OWNER_ID is configured at all. When it isn't, NOBODY is the owner
 *  and every owner-only command is dead — which used to look identical to
 *  "you personally are not the owner". See ownerDenialMessage(). */
function ownerIdConfigured() {
    return Boolean(configuredOwnerId());
}

/**
 * The owner id, trimmed. Every consumer must use this rather than reading the
 * env var directly: matchesOwner() trims, so a stray space in the Railway value
 * would let someone be recognised as owner for PERMISSIONS while failing the
 * raw-string comparison that protects the owner from being moderated.
 */
function configuredOwnerId() {
    return String(process.env.OWNER_ID || '').trim();
}

/**
 * Accepts a User/GuildMember object or a raw id string. It took both forms
 * already — `isOwner(message.author.id)` at the `setupreaction` call site read
 * `.id` off a string, got undefined, and so could never match. That one had an
 * isAdmin fallback so nothing visibly broke, which is exactly why it survived.
 */
function isOwner(memberOrId) {
    return modRules.matchesOwner(memberOrId, configuredOwnerId());
}

/** Tell the truth about *why* an owner-only command was refused. */
function ownerDenialMessage() {
    return ownerIdConfigured()
        ? '❌ This command is owner-only.'
        : '❌ This command is owner-only, but `OWNER_ID` is not set on this deployment, '
          + 'so no one can run it. Set `OWNER_ID` to your Discord user id and redeploy.';
}

function isAdmin(member) {
    if (!member || !member.roles) return false;
    return member.roles.cache.some(r => r.name === 'XYIAN OFFICIAL' || r.name === 'ProjectXY Official' || r.name === 'Admin');
}

function isModerator(member) {
    if (!member || !member.roles) return false;
    return isAdmin(member) || member.roles.cache.some(r => r.name === 'Moderator');
}

const MOD_ROLES_TEXT = '**Moderator**, **XYIAN OFFICIAL**, **ProjectXY Official** or **Admin**';

/**
 * A member tried a command they cannot run. Reply with WHO can, and log it —
 * Kyle: "if someone tried it who doesn't have the right rank … it should be logged".
 */
async function denyAndLog(message, cmd, needed) {
    await sendToAdmin({ content: `🚫 **Denied** \`!${cmd}\` — ${message.author.username} (${message.author.id}) in <#${message.channel.id}> — needs ${needed}`, allowedMentions: { parse: [] } });
    return message.reply({ content: `❌ \`!${cmd}\` needs ${needed}. This attempt was logged.`, allowedMentions: { parse: [], repliedUser: true } });
}

/**
 * Every role handed out by a member command goes through here, so the audit
 * trail in #debug-logs is uniform — who granted what to whom, via which command —
 * and every failure mode replies clearly AND is logged: role missing, already
 * held, above the bot in the hierarchy, or Discord refusing the add.
 *
 * Returns true on a real grant, false otherwise (callers decide the DM/reply).
 */
const LEADERSHIP_COUNTS = new Set(['verify', 'newxy', 'newpxy', 'grant', 'invite-ai']);

async function grantRoleAudited({ message, target, roleName, via, reason }) {
    const actor = `${message.author.username} (${message.author.id})`;
    const who = `${target.user.username} (${target.id})`;
    const role = message.guild.roles.cache.find((r) => r.name === roleName);
    if (!role) {
        await sendToAdmin({ content: `⚠️ **Grant failed** \`!${via}\` — role **${roleName}** does not exist — ${actor} → ${who}` });
        await message.reply(`❌ The role **${roleName}** doesn't exist in this server — an admin needs to create it. Logged.`);
        return false;
    }
    if (target.roles.cache.has(role.id)) {
        await sendToAdmin({ content: `ℹ️ **Already held** \`!${via}\` — ${who} already has **${roleName}** — attempted by ${actor}` });
        await message.reply(`ℹ️ \`${target.user.username}\` already has **${roleName}** — nothing to do.`);
        return false;
    }
    const botTop = message.guild.members.me ? message.guild.members.me.roles.highest.position : 0;
    if (role.position >= botTop) {
        await sendToAdmin({ content: `⚠️ **Grant failed** \`!${via}\` — **${roleName}** sits above the bot's role — ${actor} → ${who}` });
        await message.reply(`❌ **${roleName}** sits above my role in the server settings, so I can't assign it. Logged for an admin.`);
        return false;
    }
    try {
        await target.roles.add(role, `${reason || via} by ${message.author.tag}`).catch(async (e) => {
            // Discord may have given it, and only its answer got lost. Then it counts.
            if (!(await target.fetch(true).catch(() => null))?.roles.cache.has(role.id)) throw e;
        });
    } catch (e) {
        console.error(`❌ grantRoleAudited: ${roleName} → ${who} by ${actor}: ${e.message}`);
        await sendToAdmin({ content: `❌ **Grant failed** \`!${via}\` — **${roleName}** → ${who} by ${actor}: ${e.message}` });
        await message.reply(`❌ Discord refused the role change: ${e.message}. Logged.`);
        return false;
    }
    await sendToAdmin({ content: `🛡️ **Role granted** — **${roleName}** → ${who}\nBy: ${actor} · via \`!${via}\` in <#${message.channel.id}>` });
    // Leadership achievements: bringing OTHER people in is what the roundtable is for —
    // verification and access grants only, never a role you gave yourself.
    if (LEADERSHIP_COUNTS.has(via) && target.id !== message.author.id) {
        try { await recordRoleGrant(message); } catch (e) { console.error(`❌ Achievement role-grant hook: ${e.message}`); }
    }
    return true;
}

/**
 * Who is the command about? The first <@mention> typed in the text wins (not a
 * reply-ping, not whichever mention discord.js lists first). Failing that, an
 * EXACT username; failing that, an EXACT display name — never a prefix match,
 * because a prefix can hand a guild role to a stranger, and never when two
 * members match, because nicknames are self-set and impersonation is free.
 * Returns { member } or { error } so the caller can explain the miss.
 */
async function resolveMemberArg(message, text) {
    const raw = String(text || '');
    const idMatch = /<@!?(\d+)>/.exec(raw);
    if (idMatch) {
        const m = message.mentions.members && message.mentions.members.get(idMatch[1]);
        if (m) return { member: m };
        const fetched = await message.guild.members.fetch(idMatch[1]).catch(() => null);
        return fetched ? { member: fetched } : { error: 'That mention is not a member of this server.' };
    }
    // Skip anything that reads as a guild word (single source: lib/guild-verify.js), take the first remaining word.
    const words = raw.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/^@/, ''));
    const name = words.find((w) => !guildVerify.resolveGuildArg(w));
    if (!name) return { error: null };
    const lower = name.toLowerCase();
    const hits = await message.guild.members.search({ query: name, limit: 25 }).catch(() => null);
    if (!hits || !hits.size) return { error: `No member named **${name}** — @mention them so it turns blue.` };
    const byUsername = hits.filter((m) => m.user.username.toLowerCase() === lower);
    const byDisplay = byUsername.size ? byUsername : hits.filter((m) => (m.displayName || '').toLowerCase() === lower);
    if (byDisplay.size === 1) return { member: byDisplay.first() };
    if (byDisplay.size > 1) return { error: `**${name}** matches more than one member — @mention the right one.` };
    const near = hits.first();
    return { error: `No exact match for **${name}**${near ? ` (did you mean **${near.user.username}**?)` : ''} — @mention them so it turns blue.` };
}

function hasVerifiedRole(member) {
    if (!member || !member.roles) return false;
    const allowed = ['XYIAN OFFICIAL', 'XYIAN Guild Verified', 'ProjectXY Official', 'ProjectXY Guild Verified', 'Admin', 'Moderator', 'Server Booster'];
    return member.roles.cache.some(r => allowed.includes(r.name));
}

function hasAIAccess(member) {
    if (!member || !member.roles) return false;
    return hasVerifiedRole(member) || member.roles.cache.some(r =>
        CONFIG.roleTiers.some(t => t.name === r.name)
    );
}

// Vision (image attachments in #arch-ai) is gated tighter than text Q&A —
// only trusted contributors per CONFIG.visionTrustedRoleNames. Keeps the
// expensive multimodal calls out of reach for new / random members.
function hasVisionAccess(member) {
    if (!member || !member.roles) return false;
    return member.roles.cache.some(r =>
        CONFIG.visionTrustedRoleNames.includes(r.name)
    );
}

// ── Moderation ──────────────────────────────────────────────────────────────
// Permission rules live in lib/moderation.js (pure + unit tested); everything
// here is Discord plumbing. Ported from the Tempest bot so both stay in step.

function modActorContext(member) {
    return {
        isOwner: Boolean(isOwner(member)),
        isAdmin: isAdmin(member),
        isModerator: isModerator(member),
    };
}

/**
 * Shared gate: may this member run the action, and may they act on this target?
 * Returns an error string to reply with, or null when it is allowed.
 */
function modGuard(message, action, targetMember) {
    const actor = modActorContext(message.member);
    if (!modRules.canRunAction(actor, action)) {
        return actor.isModerator && !actor.isAdmin
            ? '❌ That one is admin-only — moderators can manage roles and timeouts.'
            : '❌ You do not have permission to do that.';
    }
    if (!targetMember) return null;
    const check = modRules.canTargetMember({
        actorId: message.author.id,
        targetId: targetMember.id,
        ownerId: configuredOwnerId(),
        guildOwnerId: message.guild.ownerId,
        actorTopRole: message.member.roles.highest.position,
        targetTopRole: targetMember.roles.highest.position,
        botTopRole: message.guild.members.me ? message.guild.members.me.roles.highest.position : 0,
        targetIsBot: targetMember.user.bot,
        actorIsOwner: actor.isOwner,
    });
    return check.ok ? null : `❌ ${check.reason}`;
}

/** Every moderation action is announced so staff are accountable to staff. */
async function logModAction({ action, actor, target, detail, reason }) {
    const lines = [
        `🛡️ **${action}**`,
        `**Target:** ${target}`,
        `**By:** ${actor}`,
        detail ? `**Details:** ${detail}` : null,
        `**Reason:** ${reason}`,
    ].filter(Boolean);
    try { await sendToAdmin(lines.join('\n')); } catch (e) {
        console.error(`❌ Failed to log moderation action: ${e.message}`);
    }
}

/** What `!ban` does once it is allowed, and the button under a post about the trap channel: tell them, ban, log. `by` is a user. */
async function banMember({ guild, target, by, reason, deleteMessageSeconds }) {
    const { id, user: { tag } } = target;
    // Before they are told, or somebody who can still write here has read that they are banned.
    if (!target.bannable) throw Object.assign(new Error('Missing Permissions'), { code: 50013, status: 403 });
    try {
        await target.send(
            `🔨 You have been banned from **${guild.name}**.\n\n**Reason:** ${reason}`);
    } catch { /* DMs closed */ }
    await guild.bans.create(id, { reason: `${reason} — by ${by.tag}`, deleteMessageSeconds });
    await logModAction({ action: 'Ban', actor: `<@${by.id}>`, target: `${tag} (\`${id}\`)`, reason });
}

/** The same for `!untimeout`. The trap channel saves who did it, so `!forget` has to know that it is on its way. */
const liftTimeout = ({ target, by, reason }) => trapChannel.doneBy(by.id, (async () => {
    await target.timeout(null, `${reason} — by ${by.tag}`);
    trapChannel.lifted(target.id, by.id);
    await logModAction({ action: 'Timeout lifted', actor: `<@${by.id}>`, target: `<@${target.id}>`, reason });
})());

/** Resolve `!cmd @user reason` into a member + reason, replying on failure. */
async function resolveModTarget(message, argText) {
    const { userId, rest } = modRules.parseTarget(argText);
    if (!userId) {
        await message.reply('❌ Mention a member or give their user ID.');
        return null;
    }
    const target = await message.guild.members.fetch(userId).catch(() => null);
    if (!target) {
        await message.reply('❌ That member is not in this server.');
        return null;
    }
    return { target, reason: rest || 'No reason given' };
}

function getMemberTier(member) {
    if (!member || !member.roles) return null;
    for (let i = CONFIG.roleTiers.length - 1; i >= 0; i--) {
        if (member.roles.cache.some(r => r.name === CONFIG.roleTiers[i].name)) {
            return CONFIG.roleTiers[i];
        }
    }
    return null;
}

function canMemberDo(member, permission) {
    if (isAdmin(member)) return true;
    if (hasVerifiedRole(member)) return true;
    const tier = getMemberTier(member);
    return tier ? tier[permission] === true : false;
}

function getApprovedCountForUser(userId) {
    return approvedCountFor(loadSuggestions(), userId);
}

// ── Contributor role reconciliation ─────────────────────────────────────────
// The ledger is the source of truth for what a member earned; Discord roles are
// what actually grant permissions. Those drifted badly (all historical
// approvals were script-written and never triggered a tier upgrade, so earned
// roles were never granted). This recomputes the truth and re-applies it, so a
// missed grant self-heals instead of being lost forever.
async function reconcileContributorRoles(guild, { dryRun = false, reason = 'scheduled' } = {}) {
    if (!guild) return { granted: [], checked: 0 };
    const suggestions = loadSuggestions();

    // Resolve members up front so the plan is computed from real role state.
    const held = new Map();
    for (const s of suggestions) {
        if (s.status !== 'approved' || !s.userId || held.has(s.userId)) continue;
        const member = await guild.members.fetch(s.userId).catch(() => null);
        held.set(s.userId, member ? { member, names: member.roles.cache.map(r => r.name) } : null);
    }

    const plan = reconcilePlan(suggestions, CONFIG.roleTiers, (uid) => (held.get(uid) ? held.get(uid).names : null));
    const granted = [];

    for (const entry of plan) {
        const rec = held.get(entry.userId);
        if (!rec) continue;
        for (const roleName of entry.missing) {
            const role = guild.roles.cache.find(r => r.name === roleName);
            if (!role) {
                console.error(`❌ Reconcile: role "${roleName}" not found in guild — cannot grant to ${entry.by}`);
                continue;
            }
            if (dryRun) { granted.push({ ...entry, roleName, dryRun: true }); continue; }
            // `!forget` may have emptied their records since the plan was made.
            if (!earnedTierNames(CONFIG.roleTiers, getApprovedCountForUser(entry.userId)).includes(roleName)) continue;
            try {
                await rec.member.roles.add(role);
                granted.push({ ...entry, roleName });
                console.log(`✅ Reconcile: granted ${roleName} to ${entry.by} (${entry.count} approved)`);
            } catch (e) {
                // Loud, not silent — a failed grant is exactly how this bug hid.
                console.error(`❌ Reconcile: FAILED to grant ${roleName} to ${entry.by}: ${e.message}`);
            }
        }
    }

    if (granted.length > 0) {
        const lines = granted.map(g => `• **${g.by}** → ${g.roleName} (${g.count} approved)`).join('\n');
        await sendToAdmin({
            content: `🔧 **Contributor roles reconciled** (${reason})${dryRun ? ' — DRY RUN' : ''}\n${lines}`,
        });
    }
    try { await reconcileAchievementRoles(guild, { dryRun, reason }); }
    catch (e) { console.error(`❌ Achievement reconcile failed: ${e.message}`); }
    return { granted, checked: held.size };
}

// Restore contribution history that the Railway volume shadowed away.
//
// A volume mounts empty and hides files baked into the image, so the committed
// suggestions ledger disappeared in production — every member's approved-count
// silently reset to zero and their earned ranks became unreachable. seeds/
// lives outside the mount, so it survives. Merge is additive only (live wins,
// nothing is overwritten or removed), making this safe on every boot.
//
// The seed is public and has keys instead of ids. CONTRIBUTORS says who they are; what
// it cannot say, or says wrong, is held back and reported here on every boot.
async function restoreSuggestionsLedger() {
    setDamagedLedgerAside();                                        // again, in case the first try failed
    if (ledgerSetAside) {
        console.error(`❌ The suggestions ledger was damaged. It is kept as data/${ledgerSetAside}; restore the last weekly backup (docs/FACT-SYNC.md).`);
        ledgerSetAside = null;
    }
    const { damaged, unreadable, problem } = readLedgerFile();
    if (damaged || unreadable) {
        console.error(`❌ The suggestions ledger: ${problem}. Nothing was restored, and nothing is saved to it until it can be read. Check the data volume, then restart.`);
        return 0;
    }

    const seedPath = path.join(SEEDS_DIR, 'suggestions.json');
    if (!fs.existsSync(seedPath)) return 0;
    let archived;
    try { archived = JSON.parse(fs.readFileSync(seedPath, 'utf8')); }
    catch (e) { console.error(`❌ Could not read archived ledger: ${e.message}`); return 0; }

    const contributors = parseContributors(process.env.CONTRIBUTORS);
    // Nothing live confirms the key of somebody who was forgotten, and that is right: no need to ask Discord about it.
    const accounts = await accountNames(unconfirmedKeys(archived, loadSuggestions(), contributors.people).map((key) => contributors.people.get(key).id).filter((id) => !wasForgotten(id)));

    // From here to the save nothing may wait: a !suggest in between would be lost.
    // As it is in the file, so that somebody a backup brought back leaves the file too.
    const live = readLedgerFile().records;
    const plan = restorePlan({ live, archived, contributors, knowledge, accounts, tiers: CONFIG.roleTiers });
    const records = keepForgotten('suggestions', plan.records);
    plan.raised = plan.raised.filter(({ key }) => !wasForgotten(contributors.people.get(key).id));
    if ((plan.restored > 0 || records !== plan.records) && !saveSuggestions(records)) {
        console.error('❌ Archived contributions could not be restored: the ledger was not saved. The next boot tries again.');
        return 0;
    }
    for (const line of restoreReport(plan, live.length)) console.error(line);
    return plan.restored;
}

/** id → the username Discord shows now, or null when Discord knows no such account. An id it could not look up is left out. */
async function accountNames(ids) {
    const names = new Map();
    for (const id of ids) {
        try { names.set(id, (await client.users.fetch(id)).username); }
        catch (e) { if (e.code === 10013) names.set(id, null); }          // Unknown User
    }
    return names;
}

// Merge curated facts (patch notes, audited history) from seeds/ into the live
// knowledge base. First-mount seeding can't deliver these because the volume
// already has a knowledge.json, so this additive merge is how curated drops
// reach production. Live always wins. Facts are compared by their whole text, so
// a boot that has nothing new to bring writes nothing.
function restoreCuratedFacts() {
    const seedPath = path.join(SEEDS_DIR, 'knowledge.json');
    if (!fs.existsSync(seedPath)) return 0;
    let seed;
    try { seed = JSON.parse(fs.readFileSync(seedPath, 'utf8')); }
    catch (e) { console.error(`❌ Could not read seed knowledge: ${e.message}`); return 0; }

    // Curated TOPICS first. seedDataFiles() only hydrates a missing file, so a
    // topic added to seeds/ after the volume already existed had no route into
    // production at all — that gap silently stranded an entire knowledge import.
    // Additive only: live wins on anything that already exists.
    const { knowledge: withTopics, addedPaths } = mergeSeedTopics(knowledge, seed);
    if (addedPaths.length > 0) {
        knowledge = withTopics;
        const preview = addedPaths.slice(0, 8).join(', ');
        console.log(`📚 Merged ${addedPaths.length} curated topic key(s) from seeds/: ${preview}${addedPaths.length > 8 ? ', …' : ''}`);
    }

    // Corrections BEFORE additions: a corrected fact's new text must replace
    // its stale entry, not be appended beside it by the dedup-by-text merge.
    const { knowledge: corrected, repaired, removed } = applyCustomFactRepairs(knowledge, seed);
    if (repaired + removed > 0) {
        knowledge = corrected;
        console.log(`📚 Applied ${repaired} custom fact repair(s) from seeds/, removed ${removed} superseded duplicate(s)`);
    }

    const { knowledge: merged, added, heldBack } = mergeCustomFacts(knowledge, seed);
    if (added > 0) {
        knowledge = merged;
        console.log(`📚 Merged ${added} curated fact(s) from seeds/ into the knowledge base`);
    }
    for (const { fact, liveNumber } of heldBack) {
        console.error(`⚠️ A fact from seeds/ was not added: live fact #${liveNumber} opens with the same words and goes on differently. Ours: "${fact.text.slice(0, 60)}…". What to do: docs/KNOWLEDGE-GUIDE.md, "How a repair reaches production".`);
    }
    if (addedPaths.length > 0 || added > 0 || repaired + removed > 0) saveKnowledge();
    return added + addedPaths.length + repaired + removed;
}

// One-time (idempotent) attribution backfill so every approval records who
// approved it, not just who contributed it.
function backfillApproverAttribution() {
    const suggestions = loadSuggestions();
    const ownerId = process.env.OWNER_ID || '';
    const { records, changed } = backfillApprovers(suggestions, { ownerId, ownerName: 'XYIAN' });
    if (changed > 0 && saveSuggestions(records)) {
        console.log(`📝 Backfilled approver attribution on ${changed} record(s)`);
    }
    return changed;
}

async function checkTierUpgrade(guild, userId, username) {
    const count = getApprovedCountForUser(userId);
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) return;

    const tierMessages = {
        'Arch Scholar': {
            dm: `🎓 **You've earned the rank of Arch Scholar.**\n\n` +
                `${username}, **${count} of your suggestions** have been reviewed, approved, and added to the bot's permanent knowledge. That's not nothing — that's real contributions that every player in this community benefits from.\n\n` +
                `You've gone from asking questions to shaping the answers. That's a big deal.\n\n` +
                `**What's new for you:**\n` +
                `• \`!addfact <text>\` — Add facts directly to the knowledge base\n` +
                `• \`!opinion <text>\` — Share gameplay opinions and theories\n` +
                `• \`!faq\` — View all knowledge categories\n` +
                `• \`!listfacts\` — Browse all custom facts\n` +
                `• \`!listopinions\` — Browse community opinions\n\n` +
                `And this isn't the end — at **15 approved suggestions**, you'll reach **Arch Sage**, the highest rank in the community. Keep going.`,
            debug: `🎓 **Tier upgrade: Arch Scholar**\nUser: **${username}** (${userId})\nApproved suggestions: ${count}\nNew access: !addfact, !opinion, !faq, !listfacts, !listopinions`,
        },
        'Arch Sage': {
            dm: `🧙 **${username}, you are now an Arch Sage.**\n\n` +
                `This is the highest rank a community member can achieve — and you earned it. **${count} approved suggestions.** Every single one made the bot smarter, more accurate, and more useful for players who will never even know your name but will benefit from what you built.\n\n` +
                `There are no more tiers. No more thresholds. You've reached the top.\n\n` +
                `From here, you have full access to manage the knowledge base:\n` +
                `• \`!addfact\` / \`!opinion\` — Add facts or opinions\n` +
                `• \`!removefact\` / \`!removeopinion\` — Remove incorrect info\n` +
                `• \`!listfacts\` / \`!listopinions\` / \`!faq\` — Full visibility into everything the bot knows\n\n` +
                `You're not just a contributor anymore — you're a guardian of this community's knowledge. We built this together, and it wouldn't be the same without you.\n\n` +
                `Thank you. Genuinely.`,
            debug: `🧙 **Tier upgrade: Arch Sage** 🎉\nUser: **${username}** (${userId})\nApproved suggestions: ${count}\nNew access: !removefact (full knowledge management)\n*Highest community rank achieved.*`,
        },
    };

    for (const tier of CONFIG.roleTiers) {
        if (tier.threshold === 0) continue;
        if (count >= tier.threshold && !member.roles.cache.some(r => r.name === tier.name)) {
            const role = guild.roles.cache.find(r => r.name === tier.name);
            if (!role) {
                // Loud: a missing role silently dropped earned ranks for months.
                console.error(`❌ Tier upgrade: role "${tier.name}" not found in guild — ${username} (${userId}) earned it with ${count} approved`);
                continue;
            }
            try {
                await member.roles.add(role);
            } catch (e) {
                console.error(`❌ Tier upgrade: FAILED to grant ${tier.name} to ${username} (${userId}): ${e.message} — will retry on next reconcile`);
                continue;
            }

            const msgs = tierMessages[tier.name];
            if (msgs) {
                await sendToAdmin({ content: msgs.debug });
                try { await member.user.send(msgs.dm); } catch { /* DMs disabled */ }
            }
        }
    }
}

// ── Channel senders (with stale-message cleanup) ────────────────────────────

// Track the last message ID we sent per channel so we can delete it if
// nobody else posted since then (keeps channels tidy).
// Keyed by WHAT THE POST IS, not which channel it lands in — see
// lib/rotating-post.js. Keying on the channel is what let welcome messages
// inherit the daily reset's delete slot and get removed.
//
// PERSISTED, because this used to be a module-level object and Railway wipes
// those on every deploy — so "only one daily reset visible" silently stopped
// holding across a redeploy, and there were 32 deploys in a fortnight.
//
// Each entry keeps the message we last posted AND a pending list of earlier
// ones we still want gone. A cleanup skipped because a member posted is
// deferred, not forgotten; the old code overwrote the id unconditionally, so a
// skipped delete stranded that message forever and the posts stacked up anyway.
const ROTATING_POSTS_STORE = 'rotating-posts';
const rotatingPosts = stateStore.loadState(ROTATING_POSTS_STORE, {});

function rotatingRecord(key) {
    const r = rotatingPosts[key] || {};
    return { lastId: r.lastId || null, pending: Array.isArray(r.pending) ? r.pending : [] };
}

function saveRotatingRecord(key, record) {
    rotatingPosts[key] = record;
    stateStore.saveState(ROTATING_POSTS_STORE, rotatingPosts);
}

/**
 * Has a real person posted since our last message in this channel?
 *
 * Kyle's rule: "ideally no, it won't be deleted if someone posts between the
 * reset messages." The bot's own posts are not "someone" — a welcome landing
 * between two resets used to block cleanup permanently.
 */
async function memberPostedSinceOurs(channelId, previousId) {
    if (!previousId || !channelId || !client.isReady()) return false;
    try {
        const channel = await client.channels.fetch(channelId);
        if (!channel) return false;
        const after = await channel.messages.fetch({ after: previousId, limit: 50 });
        // No webhook is ours any more, so any webhook post counts as someone.
        return rotatingPost.memberPostedSince(
            [...after.values()].map((m) => ({ webhookId: m.webhookId, authorId: m.author?.id, system: m.system, type: m.type })),
            { botUserId: client.user?.id },
        );
    } catch (e) {
        // Unknown means unsafe: assume a member posted rather than risk
        // deleting something somebody replied to.
        console.log(`⚠️  Could not check for member posts after ${previousId}: ${e.message} — skipping cleanup`);
        return true;
    }
}

/**
 * Post to one of postTargets() as the bot. Returns the sent message, or null
 * when it could not be sent — the contract the webhook sender had, so the 49
 * call sites did not change. The reason is always logged first.
 *
 * The channel comes from the cache, which survives a gateway reconnect, and
 * send() is plain REST: a post still goes out while the websocket is down.
 * Before the first ready there is no guild in the cache and nothing can be
 * posted; those lines reach Railway's log only.
 *
 * @param {'general'|'recruit'|'admin'|'officials'} target
 * @param {string|null} trackingKey  a lib/rotating-post.js key, or null for a permanent post
 */
async function sendToChannel(target, trackingKey, content) {
    const label = trackingKey || target;
    const channelId = postTargets()[target];
    let channel;
    try {
        channel = await channelPost.resolveChannel({ fetchChannel: (id) => client.channels.fetch(id), channelId });
    } catch (e) {
        console.error(`❌ sendToChannel(${label}) failed:`, e.message);
        return null;
    }
    const payload = channelPost.toPayload(content);

    // Permanent posts — welcomes, admin alerts — are a plain send. They neither
    // delete anything nor become deletable.
    if (!rotatingPost.isRotatingPost(trackingKey)) {
        try {
            return await channel.send(payload);
        } catch (e) {
            console.error(`❌ sendToChannel(${label}) failed:`, e.message);
            return null;
        }
    }

    // Rotating posts: SEND FIRST, then clean up. Deleting first meant a failed
    // send left the channel empty until the next cycle — 48 hours for
    // recruitment.
    const record = rotatingRecord(trackingKey);
    const backlog = record.lastId ? [...record.pending, record.lastId] : [...record.pending];

    // Recruitment always collapses to one ad. The daily reset defers to members.
    const mayDelete = rotatingPost.mayDeleteFor(
        trackingKey,
        trackingKey === 'recruitment' ? false : await memberPostedSinceOurs(channelId, record.lastId),
    );

    let outcome;
    try {
        outcome = await rotatingPost.replacePrevious({
            send: () => channel.send(payload),
            // The bot's own posts need no permission to delete. The posts
            // tracked before v3.39.0 were written by the webhooks, and
            // deleting those needs Manage Messages (held in both channels,
            // checked 2026-12-15). Without it the delete fails and the id is
            // kept for the next cycle; nothing is lost.
            deleteMessage: (id) => channel.messages.delete(id),
            pending: backlog,
            mayDelete,
        });
    } catch (e) {
        console.error(`❌ sendToChannel(${label}) failed:`, e.message);
        return null;
    }

    if (!outcome.sent?.id) {
        // Nothing replaced it, so nothing was removed and the backlog stands.
        saveRotatingRecord(trackingKey, { lastId: record.lastId, pending: record.pending });
        return null;
    }

    saveRotatingRecord(trackingKey, { lastId: outcome.sent.id, pending: outcome.pending });

    if (outcome.deleted.length) {
        console.log(`🗑️ Cleaned ${outcome.deleted.length} old ${trackingKey} message(s)`);
    }
    if (!mayDelete && backlog.length) {
        console.log(`⏸️  ${trackingKey}: a member posted since — deferring ${backlog.length} cleanup(s) to the next cycle`);
    }
    if (outcome.failed.length) {
        const detail = outcome.failed.map((f) => `${f.id} (${f.message})`).join(', ');
        console.warn(`⚠️  ${trackingKey}: ${outcome.failed.length} delete(s) failed, will retry — ${detail}`);
        if (outcome.pending.length > 10) {
            await sendToAdmin({ content: `⚠️ **${trackingKey} cleanup backlog is ${outcome.pending.length}** — deletes keep failing: ${detail}` });
        }
    }
    return outcome.sent;
}

// Continuous debug-log forwarder: streams console errors/warnings to
// #debug-logs, deduped against the explicit sendToAdmin alerts below so the
// same event isn't posted twice. Sends straight to the channel (never through
// sendToAdmin, which logs its failures to the intercepted console) so a failing
// send can't feed itself. A throw here is swallowed by the forwarder.
const logForwarder = createLogForwarder({
    send: async (text) => {
        const channel = await channelPost.resolveChannel({
            fetchChannel: (id) => client.channels.fetch(id),
            channelId: postTargets().admin,
        });
        await channel.send({ content: text, allowedMentions: { parse: [] } });
    },
});

// Real stdout output is preserved for Railway's own logs; a filtered copy is
// captured for forwarding. attachConsole lives in the tested module.
function installConsoleForwarding() {
    attachConsole(logForwarder);
    logForwarder.start();
}

async function sendToAdmin(content) {
    // A bare string used to be object-spread into an empty payload and
    // swallowed — every logModAction() line (timeout, kick, ban, role remove)
    // silently never reached #debug-logs. Normalise here so no caller can repeat it.
    if (typeof content === 'string') content = { content };
    // Record for dedup, but never let it block the actual alert.
    try { logForwarder.noteExplicitAlert(content); } catch { /* best effort */ }
    return sendToChannel('admin', null, content);
}

/**
 * Ask the officials to check something: a new suggestion, a new server record.
 *
 * #leadership-roundtable, because only some of them can open #debug-logs: a
 * suggestion waited there unseen from 12 to 22 December 2026. When that post fails
 * it goes to #debug-logs after all. Members wrote part of the text, so it pings
 * nobody. A line that asks nobody for anything belongs in sendToAdmin.
 *
 * Returns the message, or null when neither channel took it.
 */
async function sendToOfficials(content) {
    const payload = { ...channelPost.toPayload(content), allowedMentions: { parse: [] } };
    return await sendToChannel('officials', null, payload) || sendToAdmin(payload);
}

/**
 * Post to #general. PERMANENT by default.
 *
 * The default used to be "deletable", which meant a new caller had to know to
 * opt out or its message would be removed by the next recurring post. Welcome
 * messages did not know, and were deleted. Inverting the default is the fix:
 * permanence is now what you get for free, and joining the rotating-cleanup
 * pool is an explicit, named choice.
 *
 * @param {string|null} trackingKey  'daily-reset' to rotate; omit for permanent
 */
async function sendToGeneral(content, trackingKey = null) {
    return sendToChannel('general', trackingKey, content);
}

async function sendToRecruit(content) {
    return sendToChannel('recruit', 'recruitment', content);
}

async function sendToChangelog(content) {
    if (!CONFIG.channels.changelog || !client.isReady()) return;
    try {
        const channel = await client.channels.fetch(CONFIG.channels.changelog);
        if (channel) await channel.send(content);
    } catch (e) {
        console.log(`⚠️  Could not post to changelog: ${e.message}`);
    }
}

// ── OpenAI Q&A (with per-user conversation memory) ──────────────────────────

const conversationHistory = new Map();
const CONTEXT_MAX_EXCHANGES = 3;
const CONTEXT_EXPIRY_MS = 10 * 60 * 1000;

function getUserContext(userId) {
    const entry = conversationHistory.get(userId);
    if (!entry) return [];
    if (Date.now() - entry.lastActive > CONTEXT_EXPIRY_MS) {
        conversationHistory.delete(userId);
        return [];
    }
    return entry.messages;
}

function storeExchange(userId, question, answer) {
    const entry = conversationHistory.get(userId) || { messages: [], lastActive: 0 };
    entry.messages.push(
        { role: 'user', content: question },
        { role: 'assistant', content: answer },
    );
    while (entry.messages.length > CONTEXT_MAX_EXCHANGES * 2) {
        entry.messages.splice(0, 2);
    }
    entry.lastActive = Date.now();
    conversationHistory.set(userId, entry);
    if (conversationHistory.size > 200) {
        const oldest = conversationHistory.keys().next().value;
        conversationHistory.delete(oldest);
    }
}

async function askAI(question, username, userId) {
    if (!openai) return null;

    const systemPrompt = prompts.buildTextPrompt(knowledgeAsText());

    const priorContext = getUserContext(userId);

    try {
        const res = await openai.chat.completions.create({
            ...chatSettings(600),
            messages: [
                { role: 'system', content: systemPrompt },
                ...priorContext,
                { role: 'user', content: question },
            ],
        });
        recordApiUsage(CHAT_MODEL, res.usage, systemPrompt.length);
        const raw = res.choices[0]?.message?.content?.trim();
        // The prompt asks for a staleness caveat on any real-money figure; the
        // model follows that inconsistently, so enforce it here instead of
        // hoping. No-op unless the answer actually quotes a price.
        // Same idea for "came up empty" in front of a real answer.
        const answer = priceGuard.appendPriceCaveat(dropFalseEmptyOpener(raw, question));
        if (answer && answer.length > 5) {
            storeExchange(userId, question, answer);
            return answer;
        }
        return null;
    } catch (e) {
        console.error('❌ OpenAI error:', e.message);
        await sendToAdmin({ content: `🚨 OpenAI error: ${e.message}` });
        const isRateLimit = e.status === 429 || e.message?.includes('rate') || e.message?.includes('quota') || e.message?.includes('billing');
        return isRateLimit ? '__RATE_LIMITED__' : null;
    }
}

// ── Vision Q&A (screenshots) ────────────────────────────────────────────────
// The model reads images too (lib/ai-model.js) — we hand it Discord's CDN image URLs
// alongside the text question. The vision pass also returns a structured
// CANDIDATES block of new facts the bot doesn't already know, which we route
// into the suggestions queue for admin review.
//
// Guardrails enforced here + at the messageCreate handler:
//   - CONFIG.features.visionMaxImages    (cap images per call)
//   - CONFIG.features.visionDetail       ('low' clamps each image to ~85 tokens)
//   - CONFIG.features.visionCooldownMs   (per-user cooldown between vision calls)
//   - hasVisionAccess(member)            (trusted-roles-only gate)

// Per-user cooldown timestamps for vision calls. Keyed by Discord user ID.
// In-memory only — resets on Railway redeploy, which is fine.
const visionCooldown = new Map();

// Returns 0 if the user can call vision now, or the remaining ms until they can.
function getVisionCooldownRemainingMs(userId) {
    const last = visionCooldown.get(userId);
    if (!last) return 0;
    const remaining = CONFIG.features.visionCooldownMs - (Date.now() - last);
    return remaining > 0 ? remaining : 0;
}

function stampVisionCooldown(userId) {
    visionCooldown.set(userId, Date.now());
    // Bound the map to avoid unbounded growth across many distinct users.
    if (visionCooldown.size > 500) {
        const oldest = visionCooldown.keys().next().value;
        visionCooldown.delete(oldest);
    }
}

// Whitelist of categories a vision candidate can be filed under. Matches the
// top-level keys in knowledge.json. Anything outside this list falls back to
// custom_facts on approval. opinions and custom_facts are excluded as proposal
// targets — those are special arrays, not categorical buckets.
const { KNOWLEDGE_CATEGORIES } = require('./lib/knowledge-categories');

function knowledgeCategoryList() {
    return Array.from(KNOWLEDGE_CATEGORIES).join(', ');
}

// Best-effort parse of the trailing CANDIDATES JSON block emitted by the
// vision model. Returns { reply, candidates } where reply is the user-facing
// text with the block stripped, and candidates is a (possibly empty) array.
function splitVisionResponse(rawAnswer) {
    // Parsing lives in lib/vision-response.js so it can be tested — it handles
    // untrusted model output that flows into the moderator review queue.
    return visionResponse.splitVisionResponse(rawAnswer, KNOWLEDGE_CATEGORIES);
}

async function askAIWithVision(question, imageUrls, username, userId) {
    if (!openai) return { reply: null, candidates: [] };
    if (!imageUrls || imageUrls.length === 0) {
        const reply = await askAI(question, username, userId);
        return { reply, candidates: [] };
    }

    const visionPrompt = prompts.buildVisionPrompt(knowledgeAsText(), knowledgeCategoryList());

    const priorContext = getUserContext(userId);

    const userContent = [];
    const trimmedQuestion = (question || '').trim();
    userContent.push({
        type: 'text',
        text: trimmedQuestion
            ? trimmedQuestion
            : 'I shared a screenshot — tell me what you see and anything noteworthy about my setup.'
    });
    for (const url of imageUrls.slice(0, CONFIG.features.visionMaxImages)) {
        userContent.push({
            type: 'image_url',
            image_url: { url, detail: CONFIG.features.visionDetail },
        });
    }

    try {
        const res = await openai.chat.completions.create({
            ...chatSettings(1000),  // more than a text answer: leaves room for the CANDIDATES block
            messages: [
                { role: 'system', content: visionPrompt },
                ...priorContext,
                { role: 'user', content: userContent },
            ],
        });
        recordApiUsage(CHAT_MODEL, res.usage, visionPrompt.length);
        const raw = res.choices[0]?.message?.content?.trim();
        if (raw && raw.length > 5) {
            const { reply: rawReply, candidates } = splitVisionResponse(raw);
            const reply = priceGuard.appendPriceCaveat(rawReply);
            if (reply && reply.length > 5) {
                // Stash text-only summary into conversation history.
                const ctxQ = trimmedQuestion
                    ? `[shared a screenshot] ${trimmedQuestion}`
                    : '[shared a screenshot]';
                storeExchange(userId, ctxQ, reply);
                return { reply, candidates };
            }
        }
        return { reply: null, candidates: [] };
    } catch (e) {
        console.error('❌ OpenAI vision error:', e.message);
        await sendToAdmin({ content: `🚨 OpenAI vision error: ${e.message}` });
        const isRateLimit = e.status === 429 || e.message?.includes('rate') || e.message?.includes('quota') || e.message?.includes('billing');
        return { reply: isRateLimit ? '__RATE_LIMITED__' : null, candidates: [] };
    }
}

// Take vision-extracted candidates and append them to the suggestions queue.
// Each candidate becomes its own pending suggestion, marked source:'vision',
// with the screenshot URL stored for admin review.
function queueVisionCandidates(candidates, screenshotUrls, message) {
    if (!candidates || candidates.length === 0) return [];
    const suggestions = loadSuggestions();
    const queued = [];
    for (const c of candidates) {
        const entry = {
            id: nextSuggestionId(suggestions),
            text: c.text,
            by: message.author.username,
            userId: message.author.id,
            at: new Date().toISOString(),
            status: 'pending',
            source: 'vision',
            screenshot_url: screenshotUrls[0] || null,
            proposed_category: c.proposed_category || null,
            proposed_key: c.proposed_key || null,
            confidence: c.confidence || 'medium',
        };
        suggestions.push(entry);
        queued.push(entry);
    }
    return saveSuggestions(suggestions) ? queued : [];
}

// ── Scheduled messages ──────────────────────────────────────────────────────

function setupDailyResetMessaging() {
    // Named scheduleNext, not schedule — the schedule module is imported at the
    // top of this file and a local `schedule` would shadow it inside here.
    const scheduleNext = () => {
        const now = Date.now();
        // The game resets at midnight UTC — 4pm Pacific in winter, 5pm in
        // summer. lib/schedule.js owns the anchor and the DST story.
        const next = schedule.nextDailyReset(now);
        const ms = Math.max(0, next.getTime() - now);
        console.log(`⏰ Next daily reset: ${next.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' })} (${schedule.resetTimeLabel(now)} / midnight UTC)`);
        setTimeout(() => { sendGeneralResetMessage(); scheduleNext(); }, ms);
    };
    scheduleNext();
    console.log(`✅ Daily reset scheduled (midnight UTC — currently ${schedule.resetTimeLabel(Date.now())})`);
}

let resetLock = null; // the game day being posted, held for five minutes
async function sendGeneralResetMessage({ force = false } = {}) {
    // Both guards go by the game day the post NAMES, so a restart in the reset
    // window cannot post it twice. By Pacific day, a `!reset` in the morning
    // counted as that afternoon's post, and the new game day was never announced.
    const now = Date.now();
    const day = dailyReset.gameDay(now);
    if (resetLock === day) return;
    if (!force && scheduleState.lastResetDayKey === day) {
        console.log('⏭️  Daily reset already posted for this game day — skipping');
        return;
    }
    resetLock = day;
    try {
        // The text is lib/daily-reset.js: events from lib/event-calendar.js, the
        // question from lib/knowledge-gaps.js. Any day can be previewed there.
        const post = dailyReset.buildDailyReset({ now, knowledge, archAiChannelId: CONFIG.channels.archAi, vote: heroVote.openVote(), pictureVote: pictureVote.openVote() });
        const embed = new EmbedBuilder().setTitle(post.title).setDescription(post.description).addFields(post.fields);
        if (CONFIG.features.tipOfTheDay) {
            const tip = getRandomFact();
            if (tip) embed.addFields({ name: '💡 Arch AI Alpha — Tip of the Day', value: tip, inline: false });
        }
        embed.setColor(0x00ff88).setTimestamp().setFooter({ text: 'Arch 2 Addicts — Daily Reset' });
        const sent = await sendToGeneral({ embeds: [embed] }, 'daily-reset');
        if (!sent) {
            // sendToChannel swallows send errors and returns null (a missing
            // channel, a lost permission). Surface it loudly instead of
            // logging a false success — this is what hid the outage.
            const reason = CONFIG.channels.general
                ? `the send to channel ${CONFIG.channels.general} failed — the error is logged just above. Check XY Elder can still view #general, send messages and embed links there.`
                : '#general has no channel id: it was not resolved by name at boot.';
            console.error(`❌ Daily reset NOT delivered: ${reason}`);
            await sendToAdmin({ content: `🚨 Daily reset NOT delivered to #general — ${reason}` });
            return;
        }
        scheduleState.lastResetDayKey = day;
        saveScheduleState();
        console.log('✅ Daily reset message sent');
    } catch (e) {
        console.error('❌ Daily reset error:', e);
        await sendToAdmin({ content: `🚨 Daily reset failed: ${e.message}` });
    } finally {
        setTimeout(() => { if (resetLock === day) resetLock = null; }, 5 * 60 * 1000);
    }
}

/**
 * Clocks for the recurring posts, PERSISTED.
 *
 * Recruitment previously used a module-level counter and a boot-anchored
 * setInterval: first send 48h after BOOT, counter reset by every deploy. With
 * 32 deploys in the last fortnight and only 2 gaps over 48h, the ad had
 * effectively never posted by itself — only !recruit ever ran it.
 */
const SCHEDULE_STORE = 'schedule-state';
const scheduleState = stateStore.loadState(SCHEDULE_STORE, {
    lastRecruitmentPostedAt: null,
    lastResetDayKey: null, // dailyReset.gameDay(), a number. Up to v3.41.1 a Pacific 'YYYY-MM-DD', which never equals one.
});

function saveScheduleState() {
    stateStore.saveState(SCHEDULE_STORE, scheduleState);
}

const RECRUITMENT_INTERVAL_HOURS = 48;
/** How often we CHECK whether recruitment is due. Cheap, and survives drift. */
const RECRUITMENT_CHECK_MS = 60 * 60 * 1000;

async function maybeSendRecruitment({ force = false } = {}) {
    const now = Date.now();
    if (!force && !schedule.isDue(scheduleState.lastRecruitmentPostedAt, now, RECRUITMENT_INTERVAL_HOURS)) {
        return false;
    }
    const sent = await sendGuildRecruitment();
    // Only advance the clock on an actual send, so a failed post retries on the
    // next check instead of waiting another full interval.
    if (sent) {
        scheduleState.lastRecruitmentPostedAt = new Date(now).toISOString();
        saveScheduleState();
        console.log('✅ Guild recruitment sent');
    } else {
        console.warn('⚠️  Guild recruitment did not send — will retry on the next check');
    }
    return Boolean(sent);
}

function setupDailyMessaging() {
    const check = () => { maybeSendRecruitment().catch((e) => console.error('❌ Recruitment check failed:', e.message)); };
    setInterval(check, RECRUITMENT_CHECK_MS);
    check(); // catch up at boot if the interval has already elapsed
    const waitMs = schedule.msUntilDue(scheduleState.lastRecruitmentPostedAt, Date.now(), RECRUITMENT_INTERVAL_HOURS);
    console.log(`✅ Guild recruit scheduled (every ${RECRUITMENT_INTERVAL_HOURS}h, anchored on last post — ${waitMs === 0 ? 'due now' : `next in ~${Math.round(waitMs / 3600000)}h`})`);
}

async function sendGuildRecruitment() {
    const ad = guildReqs.recruitmentAd();
    const embed = new EmbedBuilder()
        .setTitle(ad.title)
        .setDescription(ad.description)
        .setColor(0xffa500)
        .setTimestamp()
        .setFooter({ text: ad.footer });
    // Returned so the caller can tell a real send from a swallowed failure.
    // sendToChannel returns null on a failed send, and without this the
    // schedule clock would advance on a post that never happened — or, worse,
    // never advance and re-post every check.
    return sendToRecruit({ embeds: [embed] });
}

// ── Weekly knowledge sync report ────────────────────────────────────────────
// Read-only: summarizes what the knowledge base gained this week and posts a
// digest to #debug-logs with two dated backups, the full knowledge base and the
// suggestions ledger. When it is due and what counts as saved: lib/weekly-backup.js.
// One line in it says how many people joined, wrote something and left: lib/newcomers.js.
// How to restore from them: docs/FACT-SYNC.md. Never writes knowledge/suggestions;
// ingestion stays the job of scripts/sync-facts.js.

const SYNC_REPORT_STORE = 'sync-report-state';

// Collect every knowledge entry carrying an added_at date, from both the
// custom_facts/opinions arrays and the structured category objects.
function collectDatedFacts(kb) {
    const out = [];
    for (const val of Object.values(kb || {})) {
        if (Array.isArray(val)) {
            for (const e of val) if (e && typeof e === 'object' && e.added_at) out.push(e);
        } else if (val && typeof val === 'object') {
            for (const e of Object.values(val)) if (e && typeof e === 'object' && e.added_at) out.push(e);
        }
    }
    return out;
}

async function postWeeklyKnowledgeReport(force = false) {
    // It may ask Discord who left. The backup never fails with it.
    const newMembers = await newcomers.weekLine().catch((e) => { console.error(`❌ Weekly report without the line about new members: ${e.message}`); return null; });
    const now = new Date();
    const state = stateStore.loadState(SYNC_REPORT_STORE, {});
    const ledger = readLedgerFile();
    if (!ledger.ok) console.error(`❌ Weekly backup: the suggestions ledger cannot be saved, ${ledger.problem}`);

    const weekAgoDate = new Date(now.getTime() - 7 * 86_400_000).toISOString().split('T')[0]; // YYYY-MM-DD
    const weekAgoIso = new Date(now.getTime() - 7 * 86_400_000).toISOString();

    const dated = collectDatedFacts(knowledge);
    const newFacts = dated.filter(f => f.added_at && f.added_at >= weekAgoDate);

    const pending = ledger.records.filter(s => s.status === 'pending');
    const approvedThisWeek = ledger.records.filter(s => s.status === 'approved' && s.at && s.at >= weekAgoIso);

    if (!weeklyBackup.isDue({ force, state, ledger, now: now.getTime(), news: newFacts.length > 0 || pending.length > 0, newMembers })) {
        console.log('🧠 Weekly knowledge report skipped: nothing new, and the suggestions ledger has not changed since its last backup');
        return;
    }

    const contribCounts = {};
    for (const f of newFacts) if (f.added_by) contribCounts[f.added_by] = (contribCounts[f.added_by] || 0) + 1;
    const topContribs = Object.entries(contribCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([name, n]) => `${name} (${n})`)
        .join(', ') || 'none';

    const day = now.toISOString().split('T')[0];
    const files = {
        knowledge: { attachment: Buffer.from(JSON.stringify(knowledge, null, 2), 'utf8'), name: `knowledge-${day}.json` },
        ...(ledger.ok ? { ledger: { attachment: Buffer.from(ledger.raw, 'utf8'), name: `suggestions-${day}.json` } } : {}),
    };
    const available = Object.keys(files);
    const report = (attached) => new EmbedBuilder()
        .setTitle('🧠 Weekly Knowledge Sync')
        .setColor(0x5865f2)
        .setDescription([
            `**New facts this week:** ${newFacts.length}`,
            `**Approved suggestions this week:** ${approvedThisWeek.length}`,
            `**Awaiting review:** ${pending.length}${pending.length > 0 ? ' — run `!suggestions` to review' : ''}`,
            `**Total dated facts:** ${dated.length}`,
            `**Contributors this week:** ${topContribs}`,
            ...(newMembers ? [newMembers.text] : []),
            '',
            weeklyBackup.backupNote({ attached, available, problem: ledger.problem, records: ledger.records.length }),
        ].join('\n'))
        .setTimestamp()
        .setFooter({ text: 'Automatic weekly knowledge sync' });

    let attached = null;
    for (const names of weeklyBackup.attempts(available)) {
        if (await sendToAdmin({ embeds: [report(names)], files: names.map((n) => files[n]) })) { attached = names; break; }
    }
    if (!attached) {
        console.error('❌ Weekly knowledge report and backups could not be posted; tried again next Sunday, or now with `!syncreport`');
        return;
    }
    stateStore.saveState(SYNC_REPORT_STORE, weeklyBackup.afterPost(state, { attached, available, ledger, now: now.getTime(), newMembers }));
    console.log(`🧠 Weekly knowledge report posted: ${newFacts.length} new, ${pending.length} pending, backed up: ${attached.join(' + ') || 'nothing'}`);
}

function setupWeeklyKnowledgeReport() {
    // scheduleNext, not schedule — see setupDailyResetMessaging; a local
    // `schedule` shadows the module imported at the top of this file.
    const scheduleNext = () => {
        const next = new Date(weeklyBackup.nextSlot(Date.now()));
        const ms = Math.max(0, next.getTime() - Date.now());
        console.log(`🧠 Next weekly knowledge report: ${next.toISOString()} (~${Math.round(ms / 3_600_000)}h)`);
        setTimeout(() => {
            postWeeklyKnowledgeReport().catch(e => console.log(`⚠️  Weekly report error: ${e.message}`));
            scheduleNext();
        }, ms);
    };
    scheduleNext();

    // A bot that was down or restarting on Sunday morning would leave a changed
    // ledger unsaved for another week.
    const state = stateStore.loadState(SYNC_REPORT_STORE, {});
    if (weeklyBackup.isOverdue({ state, ledger: readLedgerFile(), now: Date.now() })) {
        console.log('🧠 The suggestions ledger has no recent backup: posting the weekly report now');
        postWeeklyKnowledgeReport().catch(e => console.log(`⚠️  Weekly report error: ${e.message}`));
    }
}

// ── Discord client ──────────────────────────────────────────────────────────

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessageReactions,
        // For the ⚔️ under the welcome DM. Not DirectMessages, so Discord does not send the bot what members write there.
        GatewayIntentBits.DirectMessageReactions,
    ],
    // Not Partials.Channel, also not for private chats: lib/private-chats.js says why.
    partials: [Partials.Message, Partials.Reaction, Partials.User],
});
privateChats.hearReactions(client);

// ── Pings that members pick themselves ──────────────────────────────────────
// /notifications gives and takes the roles in lib/ping-roles.js, and the posts below ping them. Its buttons have ids with `pr:`, also the one on those posts.

const pings = createPingRoles({
    client,
    mentionCommand: (name) => appCommands.mention(name),      // defined further down
    typeIn: () => postTargets().general,
});

// ── Hero vote ───────────────────────────────────────────────────────────────
// lib/hero-vote.js runs it; the heroes and the timing are in lib/hero-vote-config.js.
// Off until the owner types `!herovote on`.

const heroVote = createHeroVote({
    client,
    channelId: CONFIG.channels.communityVotes,
    testChannelId: CONFIG.channels.debugLogs,
    state: stateStore.loadState('hero-vote', {}),
    save: (state) => stateStore.saveState('hero-vote', state),
    report: (text) => sendToAdmin({ content: clip(text) }),
    pings,
});

function setupHeroVote() {
    setInterval(heroVote.tick, 60 * 1000);
    heroVote.tick();
    console.log(heroVote.isOn() ? '✅ Hero vote is on' : 'ℹ️  Hero vote is off until the owner types !herovote on');
}

// ── Lane reminder ───────────────────────────────────────────────────────────
// Thursdays in a guild war season, one post in the channel both guilds use for it: lanes lock on Friday. All of it is in lib/lane-reminder.js.
// Off until the owner types `!lanes on`.

const laneReminder = createLaneReminder({
    client,
    channelIds: [CONFIG.channels.lanes],
    logId: CONFIG.channels.debugLogs,
    state: stateStore.loadState('lane-reminder', {}),
    save: (state) => stateStore.saveState('lane-reminder', state),
    pings,
});

function setupLaneReminder() {
    setInterval(laneReminder.tick, 60 * 1000);
    laneReminder.tick();
    console.log(laneReminder.isOn() ? '✅ Lane reminder is on' : 'ℹ️  Lane reminder is off until the owner types !lanes on');
}

// ── Picture vote ────────────────────────────────────────────────────────────
// Pictures with vote buttons and a text box for other ideas, and a panel to set one
// up. The rules are in lib/picture-vote.js, the Discord half in lib/picture-vote-desk.js,
// the last call in #general and the question after a tie in lib/picture-vote-errands.js.
// Pictures that members send in for one: lib/picture-collect.js and lib/picture-collect-desk.js. Their buttons have ids with `pc:`.
// The web page of one: lib/vote-page.js and lib/vote-page-desk.js.

/** What makes the web pages, see docs/ENV-AND-CHANNELS.md. Null without both variables: then there are none, and nothing speaks of them. */
const votePages = createVotePages({ url: process.env.VOTE_PAGES_URL, site: process.env.VOTE_PAGES_SITE });
if (votePages) console.log(`✅ Picture votes get a web page: ${votePages.site}`);
else if (process.env.VOTE_PAGES_URL || process.env.VOTE_PAGES_SITE) console.warn('⚠️  Picture votes get no web page: VOTE_PAGES_URL and VOTE_PAGES_SITE have to be there together, and the second one has to start with https://');

const downloadPicture = async (attachment) => {
    const response = await fetch(attachment.url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`a picture could not be downloaded (${response.status})`);
    return Buffer.from(await response.arrayBuffer());
};
/** The same people as `needs` for `!picvote start` and `!picvote collect`. Giveaways too. */
const mayStartVotes = ({ user, member }) => isOwner(user) || isAdmin(member);
/** The same order as sendToOfficials(). */
const officialIds = () => [postTargets().officials, postTargets().admin];
// What an official has to act on goes where every official can see it.
const reportOnVotes = (text, { act } = {}) => (act ? sendToOfficials : sendToAdmin)({ content: clip(text), allowedMentions: { parse: [] } });

const pictureCollect = createPictureCollect({
    client,
    channelId: CONFIG.channels.pictureCollect,
    officialIds,
    state: stateStore.loadState('picture-collect', null),
    save: (state) => stateStore.saveState('picture-collect', state),
    report: reportOnVotes,
    download: downloadPicture,
    mayPick: mayStartVotes,
    voteFrom: (panelId) => pictureVote.voteFrom(panelId),
    web: Boolean(votePages),
});

const loadedVotes = stateStore.loadState('picture-vote', null);
/** The very object lib/picture-vote-desk.js works with: `!forget` changes it in place. */
let pictureVotes = loadedVotes && Array.isArray(loadedVotes.open) && Array.isArray(loadedVotes.past) ? loadedVotes : { open: [], past: [] };

const pictureVote = createPictureVote({
    client,
    channelId: CONFIG.channels.communityVotes,
    state: pictureVotes,
    save: (state) => {
        if (!stateStore.saveState('picture-vote', forgetMember.keepOutOfVotes(state, forgottenList))) return false;
        pictureVotes = state;
        return true;
    },
    report: reportOnVotes,
    isGeneral: (channel) => isGeneralChat(channel),          // defined further down
    mayStart: mayStartVotes,
    generalId: () => postTargets().general,
    officialIds,
    download: downloadPicture,
    collect: pictureCollect,
    pages: votePages,
    pings,
});

function setupPictureVote() {
    setInterval(pictureVote.tick, 60 * 1000);
    pictureVote.tick();
    setInterval(pictureCollect.tick, 60 * 1000);
    pictureCollect.tick();
}

// ── Trap channel ────────────────────────────────────────────────────────────
// Whoever writes there is muted, and the officials decide with two buttons. The rules are in
// lib/trap-channel.js, the Discord half in lib/trap-channel-desk.js. Off without an id in CONFIG.channels.

const trapChannel = createTrapChannel({
    client,
    channelId: CONFIG.channels.trap,
    state: stateStore.loadState('trap-channel', null),
    save: (state) => stateStore.saveState('trap-channel', state),
    guild: () => home.of(client),
    ask: sendToOfficials,
    officialIds: () => [postTargets().officials, postTargets().admin],        // the same order as sendToOfficials()
    log: (text) => sendToAdmin({ content: clip(text), allowedMentions: { parse: [] } }),
    // Everybody whom `!timeout` refuses to touch, every official, and administrators, whom Discord lets nobody mute.
    isProtected: (userId, member) => {
        const { ownerId, members: { me } } = home.of(client);
        return isModerator(member) || Boolean(member?.permissions.has('Administrator')) || !modRules.canTargetMember({
            actorId: client.user.id, targetId: userId, ownerId: configuredOwnerId(), guildOwnerId: ownerId, targetIsBot: false, actorIsOwner: true,
            targetTopRole: member ? member.roles.highest.position : 0, botTopRole: me ? me.roles.highest.position : Infinity,
        }).ok;
    },
    may: (member, action) => modRules.canRunAction(modActorContext(member), action),
    guard: (i, action, target) => modGuard({ member: i.member, author: i.user, guild: i.guild }, action, target),
    ban: banMember,
    unmute: liftTimeout,
    whoMay: { ban: '**XYIAN OFFICIAL**, **ProjectXY Official** or **Admin**', untimeout: MOD_ROLES_TEXT },
    // Not isFromBefore() of lib/forget-member.js: an entry without a time, repaired by hand, must not let anybody write in the trap.
    wasForgotten: (userId, at) => at <= Date.parse(forgottenList[userId]?.at),
});

// ── Quiz ────────────────────────────────────────────────────────────────────
// 5 questions a week, which only the member who plays can see. The rules are in lib/quiz.js, the
// Discord half in lib/quiz-desk.js, day and hour in lib/quiz-config.js, the questions in
// lib/quiz-questions.js. Its buttons have ids with `qz:`. Off until the owner types `!quiz on`.

const quiz = createQuiz({
    client,
    channelId: CONFIG.channels.quiz,
    state: stateStore.loadState('quiz', null),
    save: (state) => stateStore.saveState('quiz', state),
    report: reportOnVotes,
    officialIds,
    isGeneral: (channel) => isGeneralChat(channel),          // defined further down
    isCounted: (userId) => !isForgotten(userId),
    pings,
    badges: {
        feedId: CONFIG.channels.achievements,
        counts: () => achievements.quizCounts(achievementState),
        sync(counts, note) {
            const next = structuredClone(achievementState);
            const { unlocked, changed } = achievements.syncQuiz(next, TRACKS, counts, { ts: Date.now() });
            if (!changed) return;
            if (next.rebuiltAt) note(unlocked);              // as in announceUnlocks(): none before the first rebuild
            if (!stateStore.saveState(ACHIEVEMENTS_STORE, next)) throw new Error('could not save data/achievements.json');
            achievementState = next;
        },
    },
});

/** After setupHeroVote(): when both are due in the same minute, which is the 1st on a Friday in summer, the quiz comes after the vote. */
function setupQuiz() {
    const tick = () => heroVote.idle().then(quiz.tick);
    setInterval(tick, 60 * 1000);
    tick();
    console.log(quiz.isOn() ? '✅ Quiz is on' : 'ℹ️  Quiz is off until the owner types !quiz on');
}

// ── Event list ──────────────────────────────────────────────────────────────
// The dated entries of lib/event-calendar.js as events in Discord's own event list. What belongs in it is in
// lib/event-list.js, the Discord half in lib/event-list-desk.js. Off until the owner types `!events on`.

const eventList = createEventList({
    client,
    state: stateStore.loadState('event-list', {}),
    save: (state) => stateStore.saveState('event-list', state),
    report: (text) => sendToAdmin({ content: clip(text), allowedMentions: { parse: [] } }),
});

function setupEventList() {
    setInterval(eventList.tick, 60 * 1000);
    eventList.tick();
    console.log(eventList.isOn() ? '✅ Event list is on' : 'ℹ️  Event list is off until the owner types !events on');
}

// ── Giveaways ───────────────────────────────────────────────────────────────
// The rules are in lib/giveaway.js, the Discord half in lib/giveaway-desk.js. Nothing
// happens until an official types `!giveaway`. The buttons have ids with `gw:`.

const giveaways = createGiveaways({
    client,
    state: stateStore.loadState('giveaway', null),
    save: (state) => stateStore.saveState('giveaway', state),
    report: reportOnVotes,
    mayRun: mayStartVotes,
    pings,
    isGeneral: (channel) => isGeneralChat(channel),          // defined further down
});

function setupGiveaways() {
    setInterval(giveaways.tick, 60 * 1000);
    giveaways.tick();
}

// ── Game night poll ─────────────────────────────────────────────────────────
// The owner's secret command. lib/game-night.js has the texts and says what keeps it a
// secret, lib/game-night-desk.js runs it. Off until the owner switches it on.

const gameNightDesk = createGameNight({
    client,
    channelId: CONFIG.channels.communityVotes,
    state: stateStore.loadState('game-night', null),
    save: (state) => stateStore.saveState('game-night', state),
    tellOfficials: sendToOfficials,
    officialIds,
    pings,
});

function setupGameNight() {
    setInterval(gameNightDesk.tick, 60 * 1000);
    gameNightDesk.tick();
}

// ── Reaction-role system ────────────────────────────────────────────────────

/**
 * Message ids that grant a role when reacted to.
 *
 * PERSISTED. This used to be an in-memory Set rebuilt at boot from the three
 * hardcoded ids in CONFIG.reactionRole.messageIds. Every welcome added its own
 * id at runtime and lost it on the next deploy — so a member who joined
 * yesterday, reacted 🤖 today, and was told in the embed that this grants AI
 * access, got nothing at all. The handler returns before it logs, so there was
 * no trace of it anywhere.
 */
const REACTION_ROLE_STORE = 'reaction-role-messages';
/** So that a file that lives long cannot grow without limit. */
const MAX_TRACKED_REACTION_MESSAGES = 500;

const reactionRoleMessages = new Set([
    ...(CONFIG.reactionRole.messageIds || []),
    ...stateStore.loadState(REACTION_ROLE_STORE, []),
]);

/** Record a message as reaction-role bearing, and remember it across deploys. */
function trackReactionRoleMessage(messageId) {
    if (!messageId || reactionRoleMessages.has(messageId)) return;
    reactionRoleMessages.add(messageId);
    // The hardcoded CONFIG ids are re-added at load, so they need not be stored. They are the pinned
    // messages and the first ones in the Set, so they must not be what a new one pushes out.
    const configIds = new Set(CONFIG.reactionRole.messageIds || []);
    const stored = [...reactionRoleMessages].filter((id) => !configIds.has(id));
    for (const oldest of stored.splice(0, stored.length - MAX_TRACKED_REACTION_MESSAGES)) reactionRoleMessages.delete(oldest);
    stateStore.saveState(REACTION_ROLE_STORE, stored);
}

/**
 * Give somebody the AI role. `via` is how they asked for it, for #debug-logs. True when they
 * have it now and did not before. Throws when Discord says no, or when there is no such role.
 */
async function giveAiRole(member, via) {
    const { roleName } = CONFIG.reactionRole;
    const role = member.guild.roles.cache.find((r) => r.name === roleName);
    if (!role) throw new Error(`role "${roleName}" not found`);
    if (member.roles.cache.has(role.id)) return false;
    await member.roles.add(role);
    console.log(`🤖 AI role: "${roleName}" for ${member.user.username}, ${via}`);
    await sendToAdmin({
        content: `🤖 **AI access given**\n` +
            `User: **${member.user.username}** (${member.id})\n` +
            `Role: **${roleName}**\n` +
            `Via: ${via}`,
    });
    return true;
}

/**
 * "You need the AI role", with the 🤖 that gives it under it. Throws when it could not be sent.
 * Nobody waits for the 🤖: without it, one that the member adds works as well.
 */
async function offerAiAccess(message) {
    const { emoji } = CONFIG.reactionRole;
    const embed = new EmbedBuilder().setDescription(archAiIntake.accessGateText(CONFIG.reactionRole)).setColor(0xff6b6b).setFooter({ text: 'XYIAN Bot' });
    const notice = await message.reply({ embeds: [embed] });
    trackReactionRoleMessage(notice.id);
    notice.react(emoji).catch((e) => console.error(`❌ No ${emoji} under the AI access notice ${notice.id}: ${e.message}`));
}

/** Somebody without the role typed the 🤖 instead of adding it as a reaction. */
async function answerTypedRobot(message) {
    const { roleName } = CONFIG.reactionRole;
    const reply = (content) => message.reply({ content, allowedMentions: { parse: [], repliedUser: false } });
    try { await giveAiRole(message.member, `typed the emoji in #${message.channel.name}`); }
    catch (e) {
        console.error(`❌ AI role for ${message.author.username}, who typed the emoji: ${e.message}`);
        return reply(archAiIntake.robotAnswer('failed', roleName));
    }
    return reply(archAiIntake.robotAnswer('given', roleName));
}

/**
 * The newest 500 welcome DMs, and when the officials last got a request from it (`asked`).
 *
 * PERSISTED — this was an in-memory Map, and that is why ZERO guild
 * verification requests exist in the entire admin channel history: every
 * deploy (32 in one fortnight) wiped the tracked ids, so a member reacting
 * ⚔️ more than a few hours after joining hit a dead map and got silence.
 * The welcome DM promised a flow that structurally could not hear them.
 * That was half of it: until v3.50.1 no reaction in a private chat reached
 * the bot at all (lib/private-chats.js).
 *
 * A welcome DM that is not in here still works: one from before the ids were saved
 * (v3.30.1), or one that 500 newer ones pushed out. It is recognized by its title.
 */
const WELCOME_DM_STORE = 'welcome-dm-messages';
const welcomeDmMessages = new Map(stateStore.loadState(WELCOME_DM_STORE, []));

function saveWelcomeDm(messageId, info) {
    welcomeDmMessages.set(messageId, info);
    if (welcomeDmMessages.size > 500) {
        const oldest = welcomeDmMessages.keys().next().value;
        welcomeDmMessages.delete(oldest);
    }
    stateStore.saveState(WELCOME_DM_STORE, [...welcomeDmMessages.entries()]);
}

/**
 * Give somebody the Guild Verified role of `guild` and tell them. The only way to do it, for `!verify`, `!newxy`,
 * `!newpxy` and the buttons of an open request. `via` is the command, also for the button that does the same.
 */
async function giveGuildRole({ message, target, guild, via }) {
    const ok = await grantRoleAudited({ message, target, roleName: guild.roleName, via, reason: `guild verification: ${guild.label}` });
    // Nobody waits for it: the officials see what they did at once, and a member can refuse private messages.
    if (ok) target.user.send(guildVerify.verifiedDm(guild, message.guild && message.guild.name)).catch(() => {});
    return ok;
}

// Who asked to be verified and has no answer yet: the posts with buttons, the list at 9 AM Pacific and `!waiting`.
// The rules and texts are in lib/open-requests.js, the Discord half in lib/open-requests-desk.js.
const requestDesk = createRequestDesk({
    client,
    server: () => home.of(client),
    channelId: () => postTargets().officials,
    state: stateStore.loadState('open-requests', null),
    save: (state) => stateStore.saveState('open-requests', state),
    welcomes: () => [...welcomeDmMessages.values()],
    give: giveGuildRole,
    mayAnswer: (member) => isModerator(member),
    deny: (message, cmd) => denyAndLog(message, cmd, MOD_ROLES_TEXT),
    roles: MOD_ROLES_TEXT,
    findMember: resolveMemberArg,
    log: (text) => sendToAdmin({ content: text, allowedMentions: { parse: [] } }),
});

function setupOpenRequests() {
    setInterval(requestDesk.tick, 60 * 1000);
    requestDesk.tick();
}

// ── The menu ────────────────────────────────────────────────────────────────
// What members look up, behind a tap: the / commands, `!menu`, the buttons that stay in a channel, and the sections of
// `!help`. lib/menu.js and lib/help.js have the texts, lib/menu-desk.js the Discord half.

/** More lines for `!help`, by section: see lib/help.js. `taps`: more / commands, as [name, what it does]. */
const HELP_EXTRA = { taps: [['notifications', 'Pick your pings']], members: [], ai: [], contributors: [], officials: [], owner: [] };
const helpSections = ({ isOwner: owner }) => helpTexts.sections({
    mention: appCommands.mention, visionRoles: CONFIG.visionTrustedRoleNames, webPages: Boolean(votePages), extra: HELP_EXTRA,
    secret: owner ? gameNight.text.help() : null,               // for nobody else, see lib/game-night.js
});

/** The bot answers no command there. */
const isRecruitChannel = ({ id, name }) => id === CONFIG.channels.guildRecruit || Boolean(name) && name.toLowerCase().includes('recruit');
const isTrap = ({ id }) => id === CONFIG.channels.trap;

const menu = createMenu({
    client,
    state: stateStore.loadState('menu', null),
    save: (state) => stateStore.saveState('menu', state),
    answers: { rank: rankAnswer, badges: badgesAnswer, board: leaderboardAnswer, vote: () => pictureVote.overview(), records: () => recordDesk.board() },
    mayShow: (channel) => [channel, channel.isThread?.() && channel.parent].every((c) => !c || !(isRecruitChannel(c) || isTrap(c))),
    isOwner,
    postCard,
    help: helpSections,
    overview: () => helpTexts.overview({ all: helpSections({ isOwner: false }), mention: appCommands.mention, legalUrl: LEGAL_URL, more: HELP_EXTRA.taps }),
    aiUrl: `https://discord.com/channels/${home.id}/${CONFIG.channels.archAi}`,
    notify: pings,
});

// "Save for Arch AI" under "Apps", the buttons of the officials under a new suggestion, and what Arch AI could not answer.
// The rules and texts are in lib/saved-answers.js and lib/open-questions.js, the Discord half in the files with `-desk`. lib/kept-posts.js keeps the posts.
/** Where everybody can read. The closed ones are named as well, so that opening one for a day changes nothing. */
function mayBeSavedFrom(channel) {
    const closed = [...CONFIG.guildHallChannelIds, CONFIG.channels.guildRecruit, CONFIG.channels.leadership, CONFIG.channels.debugLogs, CONFIG.channels.aiData, CONFIG.channels.betaTesting, CONFIG.channels.trap];
    if (!channel.guild || channel.type === 12 || closed.includes(channel.id) || closed.includes(channel.parentId)) return false;
    return Boolean(channel.permissionsFor(channel.guild.roles.everyone)?.has('ViewChannel'));
}
const savedAnswers = createSavedAnswers({
    client,
    state: stateStore.loadState('saved-answers', null),
    save: (state) => stateStore.saveState('saved-answers', state),
    questions: { state: stateStore.loadState('open-questions', null), save: (state) => stateStore.saveState('open-questions', state) },
    ledger: { load: loadSuggestions, save: saveSuggestions, nextId: nextSuggestionId },
    server: () => home.of(client)?.id || home.id,
    officialIds,
    toOfficials: sendToOfficials,
    access: hasAIAccess,
    roleName: CONFIG.roleTiers[0].name,
    askChannelId: CONFIG.channels.archAi,
    limit: canSuggest,
    countOne: recordSuggestion,
    isOpen: mayBeSavedFrom,
    isHere: (userId) => home.of(client).members.fetch(userId).then(() => true, (e) => { if (e.code === 10007 || e.code === 10013) return false; throw e; }),
    isForgotten,
    categories: () => [...KNOWLEDGE_CATEGORIES],
    mayDecide: isModerator,
    // The line for the log is sent first, and Discord waits only 3 seconds for an answer.
    deny: async (i, cmd) => { await i.deferReply(whisper({})); return denyAndLog({ author: i.user, channel: { id: i.channelId }, reply: (p) => i.editReply(p) }, cmd, MOD_ROLES_TEXT); },
    approve: approveSuggestion,
    edit: editSuggestion,
    reject: rejectSuggestion,
    takeOut: takeOutSuggestion,
    factOf: (ref) => factFrom(ref),
});
followSuggestions = savedAnswers.changed;

function setupSavedAnswers() {
    setInterval(savedAnswers.tick, 60 * 1000);
    savedAnswers.tick();
}

// ── My 2026 ─────────────────────────────────────────────────────────────────
// The button under the New Year post (lib/my-year.js, lib/my-year-desk.js).

const myYear = createMyYear({
    state: stateStore.loadState('year-cards', null),
    save: (state) => stateStore.saveState('year-cards', state),
    history: () => collectHistory(home.of(client), channelsFor(home.of(client), Object.values(TRACKS)), { archAiId: CONFIG.channels.archAi }),
    tracks: TRACKS,
    isOut: isForgotten,
    tell: (line) => { console.log(line); sendToAdmin(line); },
});

// The six awards of 2026 (lib/year-awards.js). Only `!yearawards` starts anything.
const yearAwards = createYearAwards({
    state: stateStore.loadState('year-awards', null),
    save: (state) => stateStore.saveState('year-awards', state),
    history: () => collectHistory(home.of(client), channelsFor(home.of(client), Object.values(TRACKS)), { archAiId: CONFIG.channels.archAi }),
    tracks: TRACKS,
    members: async () => new Map([...(await home.of(client).members.fetch()).values()].map((m) => [m.id, { name: m.displayName, bot: m.user.bot }])),
    isOut: (id) => isForgotten(id) || id === home.of(client).ownerId || id === configuredOwnerId(),
    feed: () => client.channels.fetch(CONFIG.channels.achievements),
    botId: () => client.user.id,
});

// ── Buttons, menus and text boxes ───────────────────────────────────────────
// The bot's only listener for them, and for the / commands. The first three characters of an id say whose it is.
// The pictures from members (`pc:`) are heard by the picture vote, which passes them on.

const DESKS = {
    'pv:': pictureVote,
    'pc:': pictureVote,
    'hv:': heroVote,
    'gv:': requestDesk,
    'tc:': trapChannel,
    'qz:': quiz,
    'gw:': giveaways,
    'mn:': menu,
    'pr:': pings,
    'sa:': savedAnswers,
    'yr:': myYear,
};

// Discord's own commands (lib/app-commands.js). Each feature brings its own list.
const appCommands = createAppCommands({ commands: [...menu.commands, ...pings.commands, savedAnswers.command] });

client.on('interactionCreate', home.only((i) => i.guildId, (i) => (appCommands.handles(i) ? appCommands.run(i) : DESKS[String(i.customId).slice(0, 3)]?.interaction(i))));

/**
 * Somebody pressed ⚔️ in their private chat: ask the officials to verify them.
 *
 * The request stands in #leadership-roundtable, which every official reads, or it is on the
 * next list there. Only when Discord refuses its post is there none: the member hears so, and
 * the same ⚔️ can be pressed again. When it asks them again after that is in heldBack() in
 * lib/open-requests.js. #debug-logs gets a line about it.
 *
 * Returns what to tell the member, or null for nothing.
 */
async function requestVerification(message, user) {
    const known = welcomeDmMessages.get(message.id);
    if (!known && !welcomeCopy.isDmWelcome(await message.fetch(), client.user.id)) {
        // Visibility, mirroring the 🤖 fix: the silent path is how a dead flow went
        // unnoticed for its entire life. log, not warn: only that reaches #debug-logs.
        console.log(`⚠️  ⚔️ in a private chat, by ${user.tag || user.id}, on message ${message.id}: not a welcome DM, so no verification request sent`);
        return null;
    }

    const member = await home.of(client).members.fetch(user.id).catch((e) => {
        if (e.code === 10007) return null;                 // Unknown Member
        throw e;
    });
    if (!member) {
        console.log(`⚔️ ${user.tag || user.id} is not in the server any more, so no verification request sent`);
        return null;
    }
    const verified = guildVerify.guildOf(member);
    if (verified) return guildVerify.alreadyVerifiedDm(verified);
    const heldBack = requestDesk.heldBack(user.id, known?.asked);
    if (heldBack) return heldBack === 'handled' ? guildVerify.alreadyHandledDm() : guildVerify.alreadyAskedDm();

    const { username } = member.user;                      // the one of today: the commands look for it
    if (!await requestDesk.ask(user.id)) {
        console.error(`❌ Guild verification request from ${username} (${user.id}) did not reach the officials. They can press ⚔️ again`);
        return guildVerify.requestFailedDm();
    }
    saveWelcomeDm(message.id, { userId: user.id, username, asked: Date.now() });
    await sendToAdmin({ content: `⚔️ **Guild verification request** from <@${user.id}> (\`${username}\`), waiting in <#${postTargets().officials}>`, allowedMentions: { parse: [] } });
    return guildVerify.requestSentDm();
}

/** Messages whose ⚔️ is being dealt with right now, each with { userId, work }, so that a second press does not make a second request. */
const verificationsOnTheWay = new Map();

async function answerVerification(message, user) {
    if (verificationsOnTheWay.has(message.id)) return;
    const work = requestAndTell(message, user).finally(() => verificationsOnTheWay.delete(message.id));
    verificationsOnTheWay.set(message.id, { userId: user.id, work });
    await work;
}
async function requestAndTell(message, user) {
    try {
        const answer = await requestVerification(message, user).catch((e) => {
            console.error('❌ Guild verify request error:', e.message);
            return guildVerify.requestFailedDm();
        });
        // A nonce of its own for every answer: discord.js tries again when Discord is slow, and that must not say it twice.
        if (answer) await user.send({ content: answer, nonce: SnowflakeUtil.generate().toString(), enforceNonce: true });
    } catch (e) {
        const asked = welcomeDmMessages.get(message.id)?.asked;
        console.log(`⚠️  ${user.tag || user.id} could not be told about their ⚔️ (${e.message}).${asked ? ' The officials have the request' : ''}`);
    }
}

/**
 * Is this the notice about AI access or a welcome post, without its id among the tracked ones? The bot can have been
 * stopped between posting it and saving that, Discord's answer with the id can be lost, or 500 newer ones pushed it out.
 */
async function offersAiRole(message) {
    if (!message.guildId) return false;
    const whole = message.partial ? await message.fetch().catch(() => null) : message, me = client.user?.id;
    return Boolean(whole) && (archAiIntake.isAccessNotice(whole, me) || welcomeCopy.isWelcomePost(whole, me));
}

client.on('messageReactionAdd', home.only((r) => r.message.guildId, async (reaction, user) => {
    if (user.bot) return;

    try { await recordReactionActivity(reaction, user); }
    catch (e) { console.error(`❌ Achievement reaction hook: ${e.message}`); }

    // ⚔️ Guild verification request via DM, also when the emoji comes without its variation
    // selector. On a server message a ⚔️ asks for nothing.
    if (reaction.emoji.name?.replace('\uFE0F', '') === '⚔') {
        if (!reaction.message.guildId) await answerVerification(reaction.message, user);
        return;
    }

    if (reaction.emoji.name !== '🤖') return;
    if (!reactionRoleMessages.has(reaction.message.id) && !await offersAiRole(reaction.message)) {
        // Used to be a bare `return`. The silence is why nobody noticed that
        // every welcome stopped granting the role after a deploy — a member
        // reacted, nothing happened, and no log line existed to explain it.
        console.warn(`⚠️  🤖 reaction on untracked message ${reaction.message.id} by ${user.tag || user.id} — no role granted`);
        return;
    }

    try {
        if (reaction.partial) await reaction.fetch();
        if (reaction.message.partial) await reaction.message.fetch();

        const guild = reaction.message.guild;
        if (!guild) return;

        const member = await guild.members.fetch(user.id);
        if (!await giveAiRole(member, `reaction on message ${reaction.message.id}`)) return;
        try { await user.send(archAiIntake.accessGivenDm(CONFIG.reactionRole.roleName)); }
        catch { /* DMs may be disabled */ }
    } catch (e) {
        console.error('❌ Reaction-role error:', e.message);
    }
}));

// ── New members ─────────────────────────────────────────────────────────────
// The ArchAddict role, the post in #general, the line in #cross-server and the private message, then a count
// without names. lib/newcomers.js has the rules, lib/newcomers-desk.js sends it, lib/welcome.js has the texts.

const newcomers = createNewcomers({
    client,
    server: () => home.of(client),
    state: stateStore.loadState('newcomers', null),
    save: (state) => stateStore.saveState('newcomers', state),
    report: (text) => sendToAdmin({ content: text }),
    emoji: CONFIG.reactionRole.emoji,
    generalId: () => postTargets().general,
    crossServerId: () => postTargets().crossServer,
    under: menuTexts.welcomeRow(),
    onPost: trackReactionRoleMessage,
    onDm: saveWelcomeDm,
    isCaught: (userId) => trapChannel.isCaught(userId),
    isCounted: (userId) => !isForgotten(userId),
    wasForgotten: (userId, at) => forgetMember.isFromBefore(forgottenList, userId, at),
});
client.on('guildMemberAdd', home.only((m) => m.guild.id, newcomers.joined));

function setupNewcomers() {
    setInterval(newcomers.tick, 60 * 60 * 1000);
    newcomers.start().catch((e) => console.error(`❌ New members: could not look for who joined while the bot was away: ${e.message}`));
}

// ── Server records ──────────────────────────────────────────────────────────
// Rules and texts: lib/server-records.js. What each command does: lib/server-records-desk.js.

const SERVER_RECORDS_STORE = 'server-records';

/** Set every member's record badges from the ledger. Safe to run at any time: it sets, it does not add. */
function syncRecordBadges(all, { revokeFor } = {}) {
    const held = Object.fromEntries(Object.entries(all).filter(([id]) => !isForgotten(id)));
    const { unlocked, revoked, changed } = achievements.syncRecordsHeld(achievementState, TRACKS, held, { ts: Date.now(), revokeFor });
    if (changed) saveAchievements();
    return { unlocked, revoked };
}

/** #general and its like. Only the commands in GENERAL_OK work there. */
const isGeneralChat = ({ name }) => Boolean(name) && (CONFIG.generalChatNames.includes(name) || name.toLowerCase().includes('general'));

const recordDesk = createRecordDesk({
    load: () => stateStore.loadState(SERVER_RECORDS_STORE, serverRecords.emptyState()),
    save: (state) => stateStore.saveState(SERVER_RECORDS_STORE, state),
    hasImage: (message) => archAiIntake.extractImageUrls(message).length > 0,
    sendToReview: sendToOfficials,                 // where !suggest goes
    sendToLog: sendToAdmin,
    isModerator, isAdmin, deny: denyAndLog,
    roleNames: { moderator: MOD_ROLES_TEXT, admin: '**XYIAN OFFICIAL**, **ProjectXY Official** or **Admin**' },
    feedId: CONFIG.channels.achievements,
    publicChannelId: welcomeCopy.CHANNELS.skyTower.id,
    commandChannelId: CONFIG.channels.archAi,
    isGeneral: isGeneralChat,
    fetchChannel: (id) => client.channels.fetch(id).catch(() => null),
    fetchUser: (id) => client.users.fetch(id),
    syncBadges: syncRecordBadges,
    announceUnlocks,
});
syncRecordBadges(recordDesk.held());               // a restart between saving an approval and saving its badge heals here

// ── Message handler ─────────────────────────────────────────────────────────

const spamTracker = new Map();

// Who got the "you need the AI role" notice in #arch-ai, and when. On disk, because
// Railway redeploys often and "once a day" would mean "once a deploy" in memory.
const ACCESS_NOTICE_STORE = 'access-notices';
const accessNotices = stateStore.loadState(ACCESS_NOTICE_STORE, {});

// ── Forgetting one member ───────────────────────────────────────────────────
// `!forget`: what is saved about somebody, and how it goes. Every file and every text is in
// lib/forget-member.js, the order of the steps in lib/forget-member-desk.js. A file that is
// also in memory needs both changed here: the memory after the file, and only when it was saved.

/** Everybody who holds on to `object` sees the new content. */
function fill(object, content) {
    for (const key of Object.keys(object)) if (!(key in content)) delete object[key];
    return Object.assign(object, content);
}
/** Save it, and then change the memory. */
const savedThen = (store, change) => (next) => {
    if (!stateStore.saveState(store, next)) return false;
    change(next);
    return true;
};

/** The Discord roles somebody holds: `mine` were given by the bot for what is in the files, `ask` can also have been given by hand. */
async function forgettableRoles(message, userId, files) {
    const member = await message.guild.members.fetch(userId).catch((e) => {
        if (e.code === 10007) return null;                                      // Unknown Member: they left, and their roles with them
        throw Object.assign(e, { discord: true });
    });
    if (!member) return { mine: [], ask: [] };
    const ranks = CONFIG.roleTiers.filter((t) => t.threshold > 0);              // not AI Enabled: they asked for that one with 🤖
    const [lastWinner] = monthlyAward.pastWinners(monthlyAwardState, 1);
    const earned = new Set([
        ...achievements.rolesOwed(achievementState, TRACKS, userId),
        ...earnedTierNames(ranks, approvedCountFor(files.suggestions, userId)),
        ...(lastWinner && lastWinner.userId === userId ? [monthlyAward.AWARD_ROLE] : []),
    ]);
    const possible = new Set([...achievementTracks.ACHIEVEMENT_ROLES.map((r) => r.name), ...Object.values(TRACKS).flatMap((t) => (t.tiers || []).map((x) => x.role)), ...ranks.map((t) => t.name)]);
    const held = [...member.roles.cache.values()];
    return { member, mine: held.filter((r) => earned.has(r.name)), ask: held.filter((r) => possible.has(r.name) && !earned.has(r.name)) };
}

/** `!picvote hide`, which also takes the idea off the posts. First for a test vote: that command stops there, so that trying it out changes nothing real. */
async function hideTypedIdeas(userId) {
    const tests = pictureVotes.open.filter((v) => v.test && v.ballots[userId] && v.ballots[userId].text && !v.ballots[userId].hidden);
    for (const channelId of [...tests.map((v) => v.channelId), 'none']) await pictureVote.command({ channel: { id: channelId }, reply: async () => null }, `hide ${userId}`);
}

/** Their requests for a guild role. A ⚔️ of theirs that is on its way ends first: the last thing it does is to save them again. */
async function dropRequests(userId) {
    const posts = await requestDesk.removeMember(userId);
    await Promise.all([...verificationsOnTheWay.values()].filter((v) => v.userId === userId).map((v) => v.work));
    return posts;
}

const readSeed = (name) => JSON.parse(fs.readFileSync(path.join(SEEDS_DIR, name), 'utf8'));

const forgetDesk = createForgetDesk({
    channelId: CONFIG.channels.debugLogs, dataDir: DATA_DIR,
    list: () => forgottenList, saveList: saveForgottenList,
    held: {
        achievements: () => achievementState, 'monthly-award': () => monthlyAwardState, knowledge: () => knowledge, suggestions: loadSuggestions,
        'picture-vote': () => pictureVotes, 'picture-collect': pictureCollect.state, 'open-requests': requestDesk.state, newcomers: newcomers.state, 'trap-channel': trapChannel.state, quiz: quiz.state, giveaway: giveaways.state, 'hero-vote': heroVote.state, 'open-questions': savedAnswers.questions.state, 'year-cards': myYear.state, 'year-awards': yearAwards.state,
        'welcome-dm-messages': () => [...welcomeDmMessages.entries()], 'access-notices': () => accessNotices,
    },
    save: {
        achievements: savedThen('achievements', (next) => { achievementState = next; }),
        'monthly-award': savedThen('monthly-award', (next) => fill(monthlyAwardState, next)),
        knowledge: savedThen('knowledge', (next) => { knowledge = next; }),
        suggestions: saveSuggestions,
        'server-records': recordDesk.replace,
        'picture-vote': savedThen('picture-vote', (next) => fill(pictureVotes, next)),
        'picture-collect': pictureCollect.replace,
        'open-requests': requestDesk.replace,
        newcomers: newcomers.replace,
        'trap-channel': trapChannel.replace,
        quiz: quiz.replace,
        giveaway: giveaways.replace,
        'hero-vote': heroVote.replace,
        'open-questions': savedAnswers.questions.replace,
        'year-cards': myYear.replace,
        'year-awards': yearAwards.replace,
        'welcome-dm-messages': savedThen('welcome-dm-messages', (next) => { welcomeDmMessages.clear(); for (const [id, info] of next) welcomeDmMessages.set(id, info); }),
        'access-notices': savedThen('access-notices', (next) => fill(accessNotices, next)),
    },
    saveState: stateStore.saveState,
    memory: [conversationHistory, visionCooldown, suggestCooldown, rankCards.kept, menu.shown, ...myYear.memory],
    seeds: () => ({ knowledge: readSeed('knowledge.json'), suggestions: readSeed('suggestions.json') }),
    people: () => parseContributors(process.env.CONTRIBUTORS).people,
    ownerId: configuredOwnerId,
    fetchUser: (id) => client.users.fetch(id, { force: true }),
    rolesOf: forgettableRoles,
    hideIdeas: hideTypedIdeas,
    dropPictures: pictureCollect.removeMember,
    dropNewcomer: newcomers.removeMember,
    dropCases: trapChannel.removeMember,
    dropQuiz: quiz.removeMember,
    dropGiveaways: giveaways.removeMember,
    dropRequests,
    isBusy: () => monthlyAwardRunning,
});

// ── What members look up ────────────────────────────────────────────────────
// The same answer for the `!` command, the / command and the button. `channel` is where it will stand: some channels leave things out.
// When a / command does what a text sends members to, name that one, with appCommands.mention(): one tap, and only they see the answer.

/** `!rank`, for anybody: the card, and in words what is not on it. Without a card everything in words. It can take 4 seconds. Post it with postCard(). */
async function rankAnswer(targetUser, channel, { card = true } = {}) {
    const shown = card && await rankCardFor(targetUser, channel.guild || home.of(client), channel);
    const hide = hiddenStats(channel);
    const view = achievements.rankView(achievementState, TRACKS, targetUser.id, { hide });
    const community = view.tracks.find((t) => t.id === 'community');
    const ladder = community.ladder;
    const tierName = ladder.current ? ladder.current.role : 'ArchAddict';
    const progress = ladder.next
        ? `${ladder.bar} ${ladder.pts}/${ladder.next.threshold} → next: **${ladder.next.role}** (${ladder.next.threshold - ladder.pts} to go)`
        : '██████████ MAX — the highest community rank';
    // Contribution tier is a SEPARATE ladder (approved suggestions) — show it so
    // "everyone is ArchAddict" can never again be read as "Scholar/Sage are broken".
    const approved = approvedCountFor(loadSuggestions(), targetUser.id);
    const contribTier = [...CONFIG.roleTiers].reverse().find((t) => approved >= t.threshold && t.name !== 'AI Enabled');
    const others = view.tracks.filter((t) => t.id !== 'community' && t.user).map((t) => {
        const u = t.user;
        const bits = [];
        if (t.id === 'arch-ai') bits.push(`${u.aiQuestions} questions`);
        else if (t.id === 'leadership') bits.push(`${u.roleGrants} members let in`);
        else if (t.id === 'records') bits.push(`${u.recordsHeld} record type${u.recordsHeld === 1 ? '' : 's'} held`);
        else if (t.id === 'quiz') bits.push(`${u.quizRounds} quiz${u.quizRounds === 1 ? '' : 'zes'} finished`, `${u.quizWins} won with 5 or more players`);
        else if (t.id.startsWith('year-')) bits.push(`${u.days} day${u.days === 1 ? '' : 's'}`);
        else { bits.push(`${u.msgs} msgs`); if (u.days) bits.push(`${u.days} days`); }
        return `${t.emoji} ${t.name}: ${bits.join(' · ')} · ${t.badges.unlocked}/${t.badges.total} badges`;
    });
    const perks = achievementTracks.perksFor(achievementState, targetUser.id).map((p) => `${p.emoji} \`${p.usage}\``);
    if (shown) return rankCard.answer(shown.picture, shown.card, { userId: targetUser.id, lines: [
        `🎓 Contribution rank: **${contribTier ? contribTier.name : 'none yet'}** (${approved} approved suggestion${approved === 1 ? '' : 's'})`,
        hide.includes('thanked') ? null : `🙏 Thank-you points: ${thanksTotal(targetUser.id)}`,
        perks.length ? `🔓 Perks: ${perks.join(' ')}` : null,
        `-# You get points for writing in our channels, one a minute at most. See your badges: ${appCommands.mention('badges')}`,
    ] });
    const rankEmbed = new EmbedBuilder()
        .setTitle(`🏅 ${targetUser.username} — ${tierName}`)
        .setDescription(
            `**${ladder.pts}** community points (messages across the server, 1/min)\n${progress}\n\n` +
            `🎓 Contribution: **${contribTier ? contribTier.name : 'none yet'}** (${approved} approved suggestion${approved === 1 ? '' : 's'})\n` +
            (hide.includes('thanked') ? '' : `🙏 Thank-you points: ${thanksTotal(targetUser.id)}\n`) +
            (others.length ? others.join('\n') + '\n' : '') +
            `\n🏆 Badges: **${view.badges.unlocked}/${view.badges.total}**. See yours: ${appCommands.mention('badges')}` +
            (perks.length ? `\n🔓 Perks: ${perks.join(' ')}` : '')
        )
        .setColor(ladder.current ? 0xffd700 : 0x808080)
        .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }))
        .setTimestamp()
        .setFooter({ text: 'XYIAN Bot — points come from talking anywhere in the server' });
    return { embeds: [rankEmbed] };
}

/** `!leaderboard`: 'community' or 'cross-server'. */
function leaderboardAnswer(trackId) {
    const rows = achievements.leaderboard(achievementState, TRACKS, trackId, 10);
    if (!rows || !rows.length) return { content: 'No activity recorded yet — it starts counting from the first message.' };
    const medals = ['🥇', '🥈', '🥉'];
    const lines = rows.map((r, i) => `${medals[i] || `**${i + 1}.**`} **${r.username}** — ${r.msgs} pts${r.tier ? ` (${r.tier.role})` : ''}`).join('\n');
    const lbEmbed = new EmbedBuilder()
        .setTitle(`🏆 ${TRACKS[trackId].name} Leaderboard`)
        .setDescription(lines + `\n\n*1 point per message, once a minute${trackId === 'community' ? ', anywhere in the server' : ', in #cross-server'}.*\nYour own rank: ${appCommands.mention('rank')}\n${trackId === 'community' ? '#cross-server has its own: pick it in' : 'The one for everybody:'} ${appCommands.mention('leaderboard')}`)
        .setColor(0x00FFFF)
        .setTimestamp()
        .setFooter({ text: 'XYIAN Bot' });
    return { embeds: [lbEmbed] };
}

/** `!achievements`, for anybody. */
function badgesAnswer(targetUser, channel) {
    const hide = hiddenStats(channel);
    const view = achievements.achievementsView(achievementState, TRACKS, targetUser.id, { hide });
    const perks = achievementTracks.PERKS.map((p) => `${achievementTracks.perkAllowed(achievementState, targetUser.id, p.command) ? '🔓' : '🔒'} ${p.emoji} \`${p.usage}\` — ${p.description}`);
    const awards = yearAwards.linesFor(targetUser.id, { hide });
    const embed = new EmbedBuilder()
        .setTitle(`🏆 ${targetUser.username}'s achievements`)
        .setDescription(hide.includes('thanked') ? null : `🙏 Thank-you points: ${thanksTotal(targetUser.id)} — reply "thanks" to someone who helped you and they get one`)
        .addFields(awards.length ? [{ name: '🏆 Year awards', value: awards.join('\n') }] : [])
        .addFields(achievements.achievementFields(view))
        .addFields({ name: '🔑 Perks', value: perks.join('\n') })
        .setColor(0x5865f2)
        .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }))
        .setFooter({ text: 'Badges unlock on the spot; perks unlock commands' });
    return { embeds: [embed] };
}

client.on('messageCreate', home.only((m) => m.guildId, async (message) => {
    if (trapChannel.message(message)) return;                  // first: what is written there counts for nothing and gets no answer
    if (message.author.bot) return;

    // Achievements: every eligible message feeds the engine before any gate below can drop it.
    try { await recordMessageActivity(message); }
    catch (e) { console.error(`❌ Achievement message hook: ${e.message}`); }

    newcomers.wrote(message);

    const isCommand = message.content.startsWith('!');
    const isDM = message.channel.type === 1;
    const isAIChannel = message.channel.id === CONFIG.channels.archAi;

    // Ignore recruit channels entirely
    if (isRecruitChannel(message.channel)) return;

    // General chat: only these commands
    if (isGeneralChat(message.channel)) {
        const GENERAL_OK = ['help', 'menu', 'ping', 'rank', 'level', 'lb', 'leaderboard', 'achievements', 'badges', 'cheer', 'spotlight', 'invite-ai', 'motm', 'herovote', 'picvote', 'picturevote', 'lanes', 'quiz', 'record', 'records', 'giveaway', 'giveaways'];
        const word = isCommand ? message.content.slice(1).split(/\s+/)[0].toLowerCase() : '';
        if (!isCommand || !GENERAL_OK.includes(word)) return;
    }

    // The AI role for a 🤖 that was typed instead of tapped
    if ((isAIChannel || message.channel.id === CONFIG.channels.archAiDiscussion)
        && archAiIntake.asksForAccess({ ...intakeFacts(message, client.user?.id), hasAccess: hasAIAccess(message.member) })) return answerTypedRobot(message);

    // Outside arch-ai / DMs: only respond to commands
    if (!isAIChannel && !isDM && !isCommand) return;

    // ── Commands ──

    if (isCommand) {
        const rest = message.content.slice(1).trim();
        const spaceIdx = rest.search(/\s/);               // a line break too: on a phone, Enter adds one
        const cmd = (spaceIdx === -1 ? rest : rest.slice(0, spaceIdx)).toLowerCase();
        const argText = spaceIdx === -1 ? '' : rest.slice(spaceIdx + 1).trim();

        // Before the list, so that for everybody else it is a word the bot does not know.
        if (cmd === gameNight.COMMAND && isOwner(message.author)) return message.reply(await gameNightDesk.command(argText, message));

        switch (cmd) {
            case 'ping':
                return message.reply(`🏓 Pong! v${BOT_VERSION} — ${countFacts()} facts loaded`);

            case 'help':
                return menu.helpCommand(message);

            case 'menu':
                if (menu.needs(argText) && !mayStartVotes({ user: message.author, member: message.member })) return denyAndLog(message, `menu ${menuTexts.actionOf(argText)}`, '**XYIAN OFFICIAL**, **ProjectXY Official** or **Admin**');
                return menu.command(message, argText);

            case 'faq': {
                if (!canMemberDo(message.member, 'canListFacts') && !isDM) {
                    return message.reply('❌ You need the **Arch Scholar** role or higher to use this command. Earn it by getting 5 suggestions approved!');
                }
                const categories = Object.keys(knowledge).filter(k => k !== 'custom_facts' && k !== 'opinions');
                const list = categories.map(c => `• **${c.replace(/_/g, ' ')}** (${typeof knowledge[c] === 'object' ? Object.keys(knowledge[c]).length : 1} entries)`).join('\n');
                const factsCount = (knowledge.custom_facts || []).length;
                const opinionsCount = (knowledge.opinions || []).length;
                const embed = new EmbedBuilder()
                    .setTitle('📚 FAQ — What can I answer?')
                    .setDescription(`I know about these topics:\n\n${list}\n\nPlus **${factsCount} custom facts** and **${opinionsCount} community opinions**.\n\nJust ask your question in **#arch-ai**!`)
                    .setColor(0x00bfff).setTimestamp().setFooter({ text: 'XYIAN Bot' });
                return message.reply({ embeds: [embed] });
            }

            case 'contributors': {
                const allSuggestions = loadSuggestions();
                const approved = allSuggestions.filter(s => s.status === 'approved' && s.by !== NAMELESS);
                if (!approved.length) return message.reply('No approved contributions yet. Be the first — use `!suggest`!');
                const counts = {};
                approved.forEach(s => {
                    const key = s.by || 'Unknown';
                    counts[key] = (counts[key] || 0) + 1;
                });
                const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
                const medals = ['🥇', '🥈', '🥉'];
                const leaderboard = sorted.map(([name, count], i) => {
                    const medal = medals[i] || `**${i + 1}.**`;
                    const tierLabel = count >= 15 ? ' 🧙 Sage' : count >= 5 ? ' 🎓 Scholar' : '';
                    return `${medal} **${name}** — ${count} approved${tierLabel}`;
                }).join('\n');
                const embed = new EmbedBuilder()
                    .setTitle('🏆 Top Contributors')
                    .setDescription(leaderboard + '\n\n*Get 5 approved suggestions → **Arch Scholar**\nGet 15 approved suggestions → **Arch Sage***')
                    .setColor(0xf39c12).setTimestamp().setFooter({ text: 'XYIAN Bot — !suggest to contribute' });
                return message.reply({ embeds: [embed] });
            }

            case 'rank':
            case 'level': {
                const who = message.mentions.users.first() || message.author;
                return postCard((answer) => message.reply(answer), await rankAnswer(who, message.channel), () => rankAnswer(who, message.channel, { card: false }), who.username);
            }
            case 'leaderboard':
            case 'lb':
                return message.reply(leaderboardAnswer(/cross/i.test(argText) ? 'cross-server' : 'community'));
            case 'achievements':
            case 'badges': {
                const sub = argText.trim().toLowerCase();
                if (sub.startsWith('recalibrate')) {
                    // Owner-only, deliberate: after RAISING a tier threshold, members below
                    // the new bar lose that tier and its role. Badges are never touched.
                    if (!isOwner(message.author)) { await sendToAdmin({ content: `🚫 **Denied** \`!achievements recalibrate\` — ${message.author.username} (${message.author.id})` }); return message.reply(ownerDenialMessage()); }
                    const dryRun = /dry/.test(sub);
                    const plan = achievements.recalibratePlan(achievementState, TRACKS);
                    if (!plan.length) return message.reply('✅ Everyone holding a tier still meets its threshold — nothing to recalibrate.');
                    const removed = [];
                    if (!dryRun) {
                        for (const d of plan) {
                            const member = await message.guild.members.fetch(d.userId).catch(() => null);
                            const role = message.guild.roles.cache.find((r) => r.name === d.role);
                            if (member && role && member.roles.cache.has(role.id)) {
                                try { await member.roles.remove(role); removed.push(d); }
                                catch (e) { console.error(`❌ recalibrate: could not remove ${d.role} from ${d.username}: ${e.message}`); }
                            }
                        }
                        achievements.applyRecalibration(achievementState, plan);
                        saveAchievements();
                    }
                    const lines = plan.map((d) => `• **${d.username}** — ${d.role} (${d.have}/${d.need})`);
                    const text = clip(`🔧 **Tier recalibration${dryRun ? ' — DRY RUN' : ''}** — ${plan.length} demotion(s)${dryRun ? '' : `, ${removed.length} role(s) removed`}\n${lines.join('\n')}`);
                    await sendToAdmin({ content: text });
                    return message.reply(text);
                }
                if (sub.startsWith('rebuild')) {
                    if (!isOwner(message.author)) { await sendToAdmin({ content: `🚫 **Denied** \`!achievements rebuild\` — ${message.author.username} (${message.author.id})` }); return message.reply(ownerDenialMessage()); }
                    const dryRun = /dry/.test(sub);
                    await message.reply(`🏆 Rebuilding achievements from channel history${dryRun ? ' (dry run)' : ''} — this scans every tracked channel and takes a few minutes. Summary lands in <#${CONFIG.channels.debugLogs}>.`);
                    rebuildAchievements(message.guild, { dryRun, hide: hiddenStats(message.channel) })
                        .then((r) => message.reply(clip(`✅ Rebuild${dryRun ? ' (dry run)' : ''} done — ${r.fetched} messages scanned, ${r.events} events.\n${r.summary.join('\n')}`)))
                        .catch((e) => { console.error(`❌ Achievements rebuild failed: ${e.message}`); message.reply(`❌ Rebuild failed: ${e.message}`); });
                    return;
                }
                return message.reply(badgesAnswer(message.mentions.users.first() || message.author, message.channel));
            }
            case 'motm': {
                if (/^preview/i.test(argText.trim())) {
                    // Owner-only: live standings would turn the award into a race for reactions.
                    if (!isOwner(message.author)) { await sendToAdmin({ content: `🚫 **Denied** \`!motm preview\` — ${message.author.username} (${message.author.id})` }); return message.reply(ownerDenialMessage()); }
                    if (monthlyAwardRunning) return message.reply('⏳ A monthly award run is already in progress.');
                    monthlyAwardRunning = true;
                    const month = monthlyAward.monthKey(Date.now());
                    // Must not throw: the flag above is only cleared by the chain below, and while it is set the real award cannot run.
                    await message.reply(`🌟 Working out ${monthlyAward.monthLabel(month)} so far. The result lands in <#${CONFIG.channels.debugLogs}>; nothing is awarded.`)
                        .catch((e) => console.error(`⚠️  !motm preview: could not reply: ${e.message}`));
                    computeMonthlyAward(message.guild, month)
                        .then(({ winner, rows, excluded }) => sendToAdmin({ content: clip(`🌟 **${monthlyAward.AWARD_ROLE} preview** — ${monthlyAward.monthLabel(month)} so far: ${winner ? `**${winner.username}** (${winner.posts})` : 'nobody over the bar yet'}\n${rows.slice(0, 8).map((r) => `• ${r.username} — ${r.posts}${excluded.has(r.userId) ? ' (not eligible)' : ''}`).join('\n')}`) }))
                        .catch((e) => { console.error(`❌ Monthly award preview failed: ${e.message}`); return sendToAdmin({ content: clip(`❌ Monthly award preview failed: ${e.message}`) }); })
                        .finally(() => { monthlyAwardRunning = false; });
                    return;
                }
                const past = monthlyAward.pastWinners(monthlyAwardState);
                const embed = new EmbedBuilder()
                    .setTitle(`🌟 ${monthlyAward.AWARD_ROLE}`)
                    .setDescription(`On the first of each month, the member with the most posts others reacted to holds the **${monthlyAward.AWARD_ROLE}** role for the month. One reaction or ten, a post counts once. Winners sit out the next two months, and the server owner is not in the running.\n\n${past.length ? past.map((w) => `**${monthlyAward.monthLabel(w.month)}** — <@${w.userId}> (${w.posts} posts)`).join('\n') : 'No winner yet. The next one is announced on the first of the month.'}`)
                    .setColor(0x7cffcb);
                return message.reply({ embeds: [embed] });
            }
            case 'herovote': {
                const needs = heroVote.needs(argText);
                if (needs === 'owner' && !isOwner(message.author)) { await sendToAdmin({ content: `🚫 **Denied** \`!herovote ${argText}\` — ${message.author.username} (${message.author.id})` }); return message.reply(ownerDenialMessage()); }
                if (needs === 'admin' && !isOwner(message.author) && !isAdmin(message.member)) return denyAndLog(message, `herovote ${argText}`, '**XYIAN OFFICIAL**, **ProjectXY Official** or **Admin**');
                return message.reply(await heroVote.command(argText, { channelId: message.channel.id }));
            }
            case 'lanes': {
                const needs = laneReminder.needs(argText);
                if (needs === 'owner' && !isOwner(message.author)) { await sendToAdmin({ content: `🚫 **Denied** \`!lanes ${argText}\` — ${message.author.username} (${message.author.id})` }); return message.reply(ownerDenialMessage()); }
                if (needs === 'admin' && !isOwner(message.author) && !isAdmin(message.member)) return denyAndLog(message, 'lanes', '**XYIAN OFFICIAL**, **ProjectXY Official** or **Admin**');
                return message.reply(await laneReminder.command(argText));
            }
            case 'quiz': {
                const needs = quiz.needs(argText), word = argText.split(/\s/)[0].toLowerCase();
                if (needs === 'owner' && !isOwner(message.author)) { await sendToAdmin({ content: `🚫 **Denied** \`!quiz ${word}\` — ${message.author.username} (${message.author.id})` }); return message.reply(ownerDenialMessage()); }
                if (needs === 'admin' && !mayStartVotes({ user: message.author, member: message.member })) return denyAndLog(message, `quiz ${word}`, '**XYIAN OFFICIAL**, **ProjectXY Official** or **Admin**');
                const answer = await quiz.command(message, argText);
                return message.reply({ ...(typeof answer === 'string' ? { content: answer } : answer), allowedMentions: { parse: [], repliedUser: true } });
            }
            case 'events': {
                if (!isOwner(message.author)) { await sendToAdmin({ content: `🚫 **Denied** \`!events\` — ${message.author.username} (${message.author.id})` }); return message.reply(ownerDenialMessage()); }
                return message.reply(await eventList.command(argText));
            }
            case 'picvote':
            case 'picturevote': {
                const needs = pictureVote.needs(argText);
                const may = !needs || isOwner(message.author) || (needs === 'admin' ? isAdmin(message.member) : isModerator(message.member));
                if (!may) return denyAndLog(message, `picvote ${argText.split(/\s/)[0].toLowerCase()}`, needs === 'admin' ? '**XYIAN OFFICIAL**, **ProjectXY Official** or **Admin**' : MOD_ROLES_TEXT);
                return pictureVote.command(message, argText);
            }
            case 'giveaway':
            case 'giveaways': {
                if (!mayStartVotes({ user: message.author, member: message.member })) return denyAndLog(message, 'giveaway', '**XYIAN OFFICIAL**, **ProjectXY Official** or **Admin**');
                return giveaways.command(message, argText);
            }
            case 'cheer': {
                if (!achievementTracks.perkAllowed(achievementState, message.author.id, 'cheer')) {
                    return message.reply('🔒 `!cheer` unlocks with **Regular** (7 active days) or **Arch Tactician**. Check `!achievements`.');
                }
                const target = message.mentions.users.first();
                if (!target || target.id === message.author.id) return message.reply('Usage: `!cheer @user [why]` — cheer for someone else!');
                const why = argText.replace(/<@!?\d+>/g, '').trim();
                const embed = new EmbedBuilder()
                    .setTitle('🎉 Cheers!')
                    .setDescription(`<@${message.author.id}> is cheering for <@${target.id}>${why ? ` — *${why.slice(0, 200)}*` : ''} 🎉`)
                    .setColor(0xff69b4);
                return message.channel.send({ embeds: [embed] });
            }
            case 'spotlight': {
                if (!achievementTracks.perkAllowed(achievementState, message.author.id, 'spotlight')) {
                    return message.reply('🔒 `!spotlight` unlocks with **Fixture** (30 active days) or **Arch Veteran**. Check `!achievements`.');
                }
                const target = message.mentions.users.first();
                if (!target) return message.reply('Usage: `!spotlight @user`');
                const view = achievements.rankView(achievementState, TRACKS, target.id);
                const ladder = view.tracks.find((t) => t.id === 'community').ladder;
                const badges = achievements.achievementsView(achievementState, TRACKS, target.id, { hide: hiddenStats(message.channel) }).flatMap((t) => t.unlocked.map((a) => `${a.emoji} ${a.name}`));
                const embed = new EmbedBuilder()
                    .setTitle(`🔦 Spotlight on ${target.username}`)
                    .setDescription(`Put there by <@${message.author.id}>.\n\n🏅 **${ladder.current ? ladder.current.role : 'ArchAddict'}** · ${ladder.pts} community points\n${badges.length ? badges.join(' · ') : 'No badges yet — the story starts today.'}`)
                    .setColor(0xffa500)
                    .setThumbnail(target.displayAvatarURL({ dynamic: true }));
                return message.channel.send({ embeds: [embed] });
            }
            case 'invite-ai': {
                if (!achievementTracks.perkAllowed(achievementState, message.author.id, 'invite-ai')) {
                    await sendToAdmin({ content: `🚫 **Denied** \`!invite-ai\` — ${message.author.username} (${message.author.id}) has not unlocked the perk (Arch Veteran)` });
                    const vet = TRACKS.community.tiers.find((t) => t.role === 'Arch Veteran');
                    return message.reply(`🔒 \`!invite-ai\` unlocks at **Arch Veteran** (${vet ? vet.threshold : '?'} community points). Check \`!rank\`. This attempt was logged.`);
                }
                const target = message.mentions.members && message.mentions.members.first();
                if (!target || target.id === message.author.id) return message.reply('Usage: `!invite-ai @user` — grant someone else AI access.');
                if (target.user.bot) return message.reply('Bots do not need AI access.');
                const today = schedule.dayKey(Date.now());
                const use = achievementState.perkUse[message.author.id] || {};
                if (use['invite-ai'] === today) return message.reply('⏳ One `!invite-ai` per day — yours is used. Tomorrow!');
                const role = message.guild.roles.cache.find((r) => r.name === CONFIG.reactionRole.roleName);
                const ok = await grantRoleAudited({ message, target, roleName: CONFIG.reactionRole.roleName, via: 'invite-ai', reason: 'AI access (perk)' });
                if (!ok) return;
                achievementState.perkUse[message.author.id] = { ...use, 'invite-ai': today };
                saveAchievements();
                try { await target.user.send(`🤖 **${message.author.username} invited you to Arch AI!** You now have the **${role.name}** role — head to <#${CONFIG.channels.archAi}> and ask any Archero 2 question.`); } catch { /* DMs disabled */ }
                return message.reply(`🤖 Done — <@${target.id}> now has **${role.name}**. Nice one.`);
            }
            case 'listfacts': {
                if (!canMemberDo(message.member, 'canListFacts') && !isDM) {
                    return message.reply('❌ You need the **Arch Scholar** role or higher to use this command. Earn it by getting 5 suggestions approved!');
                }
                const facts = knowledge.custom_facts || [];
                if (!facts.length) {
                    return message.reply('No entries in the **custom facts** queue right now — most knowledge lives in categories (weapons, runes, guild, gold, etc.). Try `!faq` for the full topic list. Use `!addfact <text>` for facts or `!opinion <text>` for gameplay theories.');
                }
                const list = facts.map((f, i) => `**${i + 1}.** ${f.text}`).join('\n');
                const embed = new EmbedBuilder()
                    .setTitle(`📋 Custom Facts (${facts.length})`)
                    .setDescription(list.length > 4000 ? list.slice(0, 4000) + '\n...' : list)
                    .setColor(0x00bfff).setTimestamp().setFooter({ text: 'XYIAN Bot' });
                return message.reply({ embeds: [embed] });
            }

            case 'addfact': {
                if (!canMemberDo(message.member, 'canAddFact')) {
                    return message.reply('❌ You need the **Arch Scholar** role or higher to add facts. Earn it by getting 5 suggestions approved!');
                }
                if (!argText || argText.length < 10) {
                    return message.reply('Usage: `!addfact <fact text>` (at least 10 characters)');
                }
                if (!knowledge.custom_facts) knowledge.custom_facts = [];
                knowledge.custom_facts.push({
                    text: argText,
                    added_by: message.author.username,
                    added_at: new Date().toISOString().split('T')[0],
                });
                saveKnowledge();
                return message.reply(`✅ Fact added! I now know **${countFacts()}** facts total.`);
            }

            case 'removefact': {
                if (!canMemberDo(message.member, 'canRemoveFact')) {
                    return message.reply('❌ You need the **Arch Sage** role to remove facts. Earn it by getting 15 suggestions approved!');
                }
                const idx = parseInt(argText, 10);
                const facts = knowledge.custom_facts || [];
                if (isNaN(idx) || idx < 1 || idx > facts.length) {
                    return message.reply(`Usage: \`!removefact <number>\` (1–${facts.length}). Use \`!listfacts\` to see them.`);
                }
                const removed = facts.splice(idx - 1, 1)[0];
                if (!saveKnowledge()) { facts.splice(idx - 1, 0, removed); return message.reply(NOT_SAVED); }
                // From a message that somebody saved: the bot still says under it that Arch AI knows this.
                const isFrom = (s) => s.status === 'approved' && s.source === 'message' && (removed.from || []).includes(savedAnswerRules.refOf(s)), all = loadSuggestions();
                if (all.some(isFrom)) saveSuggestions(all.map((s) => (isFrom(s) ? savedAnswerRules.takenBack(s, { by: message.author, at: new Date().toISOString() }) : s)));
                return message.reply(`🗑️ Removed fact #${idx}: "${removed.text.substring(0, 80)}..."\n**${countFacts()}** facts remaining.`);
            }

            case 'opinion': {
                if (!canMemberDo(message.member, 'canAddOpinion')) {
                    return message.reply('❌ You need the **Arch Scholar** role or higher to share opinions. Earn it by getting 5 suggestions approved!');
                }
                if (!argText || argText.length < 10) {
                    return message.reply('Usage: `!opinion <your take>` (at least 10 characters). Opinions are gameplay theories or preferences — things that might help others but aren\'t fully confirmed.');
                }
                if (!knowledge.opinions) knowledge.opinions = [];
                knowledge.opinions.push({
                    text: argText,
                    added_by: message.author.username,
                    added_at: new Date().toISOString().split('T')[0],
                });
                saveKnowledge();
                return message.reply(`💬 Opinion logged! The community now has **${(knowledge.opinions || []).length}** opinions on file.`);
            }

            case 'listopinions': {
                if (!canMemberDo(message.member, 'canListFacts') && !isDM) {
                    return message.reply('❌ You need the **Arch Scholar** role or higher to use this command. Earn it by getting 5 suggestions approved!');
                }
                const opinions = knowledge.opinions || [];
                if (!opinions.length) {
                    return message.reply('No community opinions yet. Be the first — use `!opinion <your take>` to share a gameplay theory or preference!');
                }
                const opList = opinions.map((o, i) => `**${i + 1}.** ${o.text} *(${o.added_by})*`).join('\n');
                const opEmbed = new EmbedBuilder()
                    .setTitle('💬 Community Opinions')
                    .setDescription(`These are player opinions and theories — not verified facts.\n\n${opList}`)
                    .setColor(0xf39c12).setTimestamp().setFooter({ text: 'XYIAN Bot — opinions are not verified' });
                return message.reply({ embeds: [opEmbed] });
            }

            case 'removeopinion': {
                if (!canMemberDo(message.member, 'canRemoveFact')) {
                    return message.reply('❌ You need the **Arch Sage** role to remove opinions. Earn it by getting 15 suggestions approved!');
                }
                const opIdx = parseInt(argText, 10);
                const opinions = knowledge.opinions || [];
                if (isNaN(opIdx) || opIdx < 1 || opIdx > opinions.length) {
                    return message.reply(`Usage: \`!removeopinion <number>\` (1–${opinions.length}). Use \`!listopinions\` to see them.`);
                }
                const removedOp = opinions.splice(opIdx - 1, 1)[0];
                saveKnowledge();
                return message.reply(`🗑️ Removed opinion #${opIdx}: "${removedOp.text.substring(0, 80)}..."\n**${opinions.length}** opinions remaining.`);
            }

            case 'recruit': {
                if (!isAdmin(message.member)) {
                    return message.reply('❌ This command requires the **XYIAN OFFICIAL**, **ProjectXY Official** or **Admin** role.');
                }
                await maybeSendRecruitment({ force: true });
                return message.reply('🏰 Guild recruitment sent!');
            }

            case 'post-guild-requirements': {
                if (!isAdmin(message.member)) {
                    return message.reply('❌ This command requires the **XYIAN OFFICIAL**, **ProjectXY Official** or **Admin** role.');
                }
                const reqEmbed = new EmbedBuilder()
                    .setTitle('🏰 Guild Requirements — XYIAN OFFICIAL & ProjectXY')
                    .setDescription('**Requirements for active members of both guilds**')
                    .addFields(
                        // Power is the ONLY requirement that differs between the two
                        // guilds; every number here comes from lib/guild-requirements.js
                        // so this embed cannot drift from the recruitment post or from
                        // knowledge.json guild.requirements.
                        { name: '💪 Power Level', value: guildReqs.powerField(), inline: false },
                        { name: `⚔️ Daily Monster Invasion (${guildReqs.SHARED.monsterInvasionAlias})`, value: `**${guildReqs.SHARED.monsterInvasion} per day**\n• The guild boss battle\n• Required for active status`, inline: false },
                        { name: '💰 Guild Donations', value: `**${guildReqs.SHARED.donations} per day minimum**\n• You donate in Guild Research\n• The first donation of the day is free, which is why the minimum is ${guildReqs.SHARED.donations}\n• You may donate up to 5; the next 4 cost 20 → 40 → 60 → 80 gems (200 total if all 5)`, inline: false },
                        { name: '📊 Activity', value: '**Daily participation in Discord**\n• Inactive players may be removed\n• Exceptions for valid reasons', inline: false }
                    )
                    .setColor(0xFFD700)
                    .setTimestamp()
                    .setFooter({ text: 'XYIAN OFFICIAL + ProjectXY — Arch 2 Addicts' });
                await message.channel.send({ embeds: [reqEmbed] });
                return message.reply('✅ Guild requirements embed posted. You can delete the old message and this reply.');
            }

            case 'reset': {
                if (!isAdmin(message.member)) {
                    return message.reply('❌ This command requires the **XYIAN OFFICIAL**, **ProjectXY Official** or **Admin** role.');
                }
                await sendGeneralResetMessage({ force: true });
                return message.reply('🔄 Daily reset message sent!');
            }

            case 'ai': {
                // Owner-only kill switch for the OpenAI-backed Q&A in #arch-ai.
                // Persisted via state-store: it used to reset to ON with every
                // Railway redeploy (~32 a fortnight), which silently undid an
                // \`!ai off\` in the one direction that spends money.
                if (!isOwner(message.author)) {
                    return message.reply(ownerDenialMessage());
                }
                const sub = (argText || 'status').trim().toLowerCase();
                const fmtBool = b => b ? '✅ on' : '❌ off';
                if (sub === 'status') {
                    const cooldownActive = visionCooldown.size;
                    const lines = [
                        '🤖 **AI subsystem status**',
                        `• AI Q&A: ${fmtBool(CONFIG.features.aiEnabled)}`,
                        `• Vision: ${fmtBool(CONFIG.features.visionEnabled)} (max ${CONFIG.features.visionMaxImages} img, detail \`${CONFIG.features.visionDetail}\`, ${CONFIG.features.visionCooldownMs / 1000}s cooldown)`,
                        `• OpenAI key: ${openai ? '✅ loaded' : '❌ missing'}`,
                        `• Users currently in vision cooldown: ${cooldownActive}`,
                        '',
                        '_Use_ `!ai on` _or_ `!ai off` _to toggle the master switch._',
                    ];
                    return message.reply(lines.join('\n'));
                }
                if (sub === 'on') {
                    CONFIG.features.aiEnabled = true;
                    stateStore.saveState(AI_SWITCH_STORE, { aiEnabled: true, by: message.author.username, at: new Date().toISOString() });
                    await sendToAdmin({
                        content: `🤖 **AI Q&A enabled** by ${message.author.username} via \`!ai on\`.`,
                    });
                    return message.reply('🤖 AI Q&A is now **on**. Try `!ai status` to confirm.');
                }
                if (sub === 'off') {
                    CONFIG.features.aiEnabled = false;
                    stateStore.saveState(AI_SWITCH_STORE, { aiEnabled: false, by: message.author.username, at: new Date().toISOString() });
                    await sendToAdmin({
                        content: `🤖 **AI Q&A disabled** by ${message.author.username} via \`!ai off\`. Users in #arch-ai will see the offline embed.`,
                    });
                    return message.reply('🤖 AI Q&A is now **off**. `#arch-ai` will reply with an offline notice. Re-enable with `!ai on`.');
                }
                return message.reply('Usage: `!ai status` · `!ai on` · `!ai off` (owner only)');
            }

            case 'role': {
                // Moderator+: !role @user add|remove <role name>
                if (!message.guild) return message.reply('❌ Run this in the server.');
                const resolved = await resolveModTarget(message, argText);
                if (!resolved) return;
                const denied = modGuard(message, 'role', resolved.target);
                if (denied) {
                    await sendToAdmin({ content: `🚫 **Denied** \`!role\` — ${message.author.username} (${message.author.id}) → ${resolved.target.user.username}: ${denied.replace(/[*_`]/g, '')}` });
                    return message.reply(denied);
                }

                const m = /^(add|remove)\s+([\s\S]+)$/i.exec(resolved.reason);
                if (!m) return message.reply('❌ Usage: `!role @user add <role name>` or `!role @user remove <role name>`');
                const adding = m[1].toLowerCase() === 'add';
                const roleName = m[2].trim();
                const role = message.guild.roles.cache.find(r => r.name.toLowerCase() === roleName.toLowerCase());
                if (!role) return message.reply(`❌ No role called "${roleName}".`);

                if (adding) {
                    const ok = await grantRoleAudited({ message, target: resolved.target, roleName: role.name, via: 'role add', reason: 'manual role add' });
                    if (!ok) return;
                    return message.reply(`✅ Added **${role.name}** to ${resolved.target.user.tag}.`);
                }
                if (!resolved.target.roles.cache.has(role.id)) {
                    await sendToAdmin({ content: `ℹ️ **Not held** \`!role remove\` — ${resolved.target.user.username} (${resolved.target.id}) does not have **${role.name}** — attempted by ${message.author.username} (${message.author.id})` });
                    return message.reply(`ℹ️ **${resolved.target.user.username}** doesn't have **${role.name}** — nothing to remove.`);
                }
                try { await resolved.target.roles.remove(role, `by ${message.author.tag}`); }
                catch (e) {
                    await sendToAdmin({ content: `❌ **Remove failed** \`!role remove\` — **${role.name}** from ${resolved.target.user.username} by ${message.author.username}: ${e.message}` });
                    return message.reply(`❌ Discord refused the role change: ${e.message}. Logged.`);
                }
                await logModAction({
                    action: 'Role removed',
                    actor: `<@${message.author.id}>`, target: `<@${resolved.target.id}>`,
                    detail: role.name, reason: 'No reason given',
                });
                return message.reply(`✅ Removed **${role.name}** from ${resolved.target.user.tag}.`);
            }

            case 'timeout': {
                // Moderator+: !timeout @user 30m being disruptive
                if (!message.guild) return message.reply('❌ Run this in the server.');
                const resolved = await resolveModTarget(message, argText);
                if (!resolved) return;
                const denied = modGuard(message, 'timeout', resolved.target);
                if (denied) return message.reply(denied);

                const parts = resolved.reason.split(/\s+/);
                const parsed = modRules.parseDuration(parts[0] || '');
                if (!parsed.ok) return message.reply(`❌ ${parsed.reason}`);
                const why = parts.slice(1).join(' ').trim() || 'No reason given';

                await resolved.target.timeout(parsed.minutes * 60000, `${why} — by ${message.author.tag}`);
                // Public action AND a DM — additive, never either/or.
                try {
                    await resolved.target.send(
                        `⏳ You have been timed out in **${message.guild.name}** for ${parsed.minutes} minute(s).\n\n**Reason:** ${why}`);
                } catch { /* DMs closed — not a failure */ }
                await logModAction({
                    action: 'Timeout', actor: `<@${message.author.id}>`,
                    target: `<@${resolved.target.id}>`, detail: `${parsed.minutes} minute(s)`, reason: why,
                });
                return message.reply(`✅ Timed out ${resolved.target.user.tag} for ${parsed.minutes} minute(s).`);
            }

            case 'untimeout': {
                if (!message.guild) return message.reply('❌ Run this in the server.');
                const resolved = await resolveModTarget(message, argText);
                if (!resolved) return;
                const denied = modGuard(message, 'untimeout', resolved.target);
                if (denied) return message.reply(denied);
                await liftTimeout({ target: resolved.target, by: message.author, reason: resolved.reason });
                return message.reply(`✅ Lifted the timeout on ${resolved.target.user.tag}.`);
            }

            case 'kick': {
                // ADMIN ONLY — enforced in modGuard via lib/moderation.
                if (!message.guild) return message.reply('❌ Run this in the server.');
                const resolved = await resolveModTarget(message, argText);
                if (!resolved) return;
                const denied = modGuard(message, 'kick', resolved.target);
                if (denied) return message.reply(denied);
                // DM BEFORE removing: afterwards the bot shares no guild with
                // them and the DM silently fails.
                try {
                    await resolved.target.send(
                        `👋 You have been removed from **${message.guild.name}**.\n\n**Reason:** ${resolved.reason}\n\nYou can rejoin with a new invite.`);
                } catch { /* DMs closed */ }
                await resolved.target.kick(`${resolved.reason} — by ${message.author.tag}`);
                await logModAction({
                    action: 'Kick', actor: `<@${message.author.id}>`,
                    target: `${resolved.target.user.tag} (\`${resolved.target.id}\`)`, reason: resolved.reason,
                });
                return message.reply(`✅ Kicked ${resolved.target.user.tag}.`);
            }

            case 'ban': {
                // ADMIN ONLY.
                if (!message.guild) return message.reply('❌ Run this in the server.');
                const resolved = await resolveModTarget(message, argText);
                if (!resolved) return;
                const denied = modGuard(message, 'ban', resolved.target);
                if (denied) return message.reply(denied);
                const { tag } = resolved.target.user;
                await banMember({ guild: message.guild, target: resolved.target, by: message.author, reason: resolved.reason });
                return message.reply(`✅ Banned ${tag}.`);
            }

            case 'unban': {
                // ADMIN ONLY. Takes an id — the user is not in the guild.
                if (!message.guild) return message.reply('❌ Run this in the server.');
                const denied = modGuard(message, 'unban', null);
                if (denied) return message.reply(denied);
                const { userId, rest } = modRules.parseTarget(argText);
                if (!userId) return message.reply('❌ Usage: `!unban <user id> [reason]`');
                const why = rest || 'No reason given';
                try {
                    await message.guild.bans.remove(userId, `${why} — by ${message.author.tag}`);
                } catch {
                    return message.reply('❌ Could not unban that ID — check it is correct and that they are actually banned.');
                }
                await logModAction({
                    action: 'Unban', actor: `<@${message.author.id}>`,
                    target: `\`${userId}\``, reason: why,
                });
                return message.reply(`✅ Unbanned \`${userId}\`.`);
            }

            case 'reconcile': {
                // Moderator+: re-apply earned contributor roles from the ledger.
                // `!reconcile dry` previews without changing anything.
                if (!isModerator(message.member)) {
                    return message.reply(`❌ \`!reconcile\` needs ${MOD_ROLES_TEXT}.`);
                }
                if (!message.guild) return message.reply('❌ Run this in the server.');
                const dryRun = /^\s*dry/i.test(argText || '');
                const { granted, checked } = await reconcileContributorRoles(message.guild, {
                    dryRun, reason: `manual by ${message.author.username}`,
                });
                if (granted.length === 0) {
                    return message.reply(`✅ All ${checked} contributor(s) already hold their earned roles — nothing to fix.`);
                }
                const lines = granted.map(g => `• ${g.by} → **${g.roleName}** (${g.count} approved)`).join('\n');
                return message.reply(
                    `${dryRun ? '🔍 **Dry run** — would grant:' : '🔧 **Granted:**'}\n${lines}` +
                    `\n\n_Checked ${checked} contributor(s)._`
                );
            }

            case 'contributions': {
                // Anyone: show the contribution ledger with approver attribution.
                const suggestions = loadSuggestions();
                const totals = require('./lib/contributions').contributorTotals(suggestions);
                if (totals.length === 0) return message.reply('No approved contributions yet.');
                const lines = totals.slice(0, 15).map((t, i) => {
                    const tier = [...CONFIG.roleTiers].reverse().find(x => t.count >= x.threshold);
                    return `**${i + 1}.** ${t.by} — ${t.count} approved${tier ? ` · _${tier.name}_` : ''}`;
                });
                const embed = new EmbedBuilder()
                    .setTitle('🏆 Community Contributors')
                    .setDescription(lines.join('\n'))
                    .setColor(0x00ae86)
                    .setFooter({ text: `${suggestions.filter(s => s.status === 'approved').length} approved contributions total` })
                    .setTimestamp();
                return message.reply({ embeds: [embed] });
            }

            case 'post-changelog':
            case 'postchangelog': {
                // Owner-only manual changelog post. Used to backfill releases
                // whose automatic startup post failed (e.g. v3.12.0 blew the
                // 4096-char embed limit). Argument is the semver string, or
                // omitted to post the latest entry from CHANGELOG.md.
                if (!isOwner(message.author)) {
                    return message.reply(ownerDenialMessage());
                }
                if (!CONFIG.channels.changelog) {
                    return message.reply('❌ No changelog channel configured.');
                }
                const targetVersion = (argText || '').trim() || BOT_VERSION;
                if (!/^\d+\.\d+\.\d+$/.test(targetVersion)) {
                    return message.reply('Usage: `!post-changelog [x.y.z]` — version must be `major.minor.patch`. Omit to post the current version.');
                }
                const entry = getChangelogLinesForVersion(targetVersion);
                const lines = entry ? entry.lines : [];
                if (!entry || lines.length === 0) {
                    return message.reply(`❌ No CHANGELOG entries found for v${targetVersion}.`);
                }
                try {
                    const channel = await client.channels.fetch(CONFIG.channels.changelog);
                    const embedCount = await postChangelogToChannel(channel, targetVersion, entry.blocks);
                    await sendToAdmin({
                        content: `📋 **Manual changelog post** by ${message.author.username}: v${targetVersion} (${lines.length} block${lines.length === 1 ? '' : 's'}, ${embedCount} embed${embedCount === 1 ? '' : 's'}).`,
                    });
                    return message.reply(`✅ Posted v${targetVersion} to <#${CONFIG.channels.changelog}> (${embedCount} embed${embedCount === 1 ? '' : 's'}).`);
                } catch (e) {
                    return message.reply(`❌ Post failed: ${e.message}`);
                }
            }

            case 'suggest': {
                if (!hasAIAccess(message.member)) {
                    return offerAiAccess(message);
                }
                if (!argText || argText.length < 10) {
                    return message.reply('Usage: `!suggest <your correction or suggestion>` (at least 10 characters)');
                }
                const check = canSuggest(message.author.id);
                if (!check.ok) return message.reply(`⏳ ${check.reason}`);
                const suggestions = loadSuggestions();
                const suggestionId = nextSuggestionId(suggestions);
                const suggestion = {
                    id: suggestionId,
                    text: argText,
                    by: message.author.username,
                    userId: message.author.id,
                    at: new Date().toISOString(),
                    status: 'pending',
                };
                suggestions.push(suggestion);
                if (!saveSuggestions(suggestions)) return message.reply('❌ Could not save your suggestion — nothing was recorded. Try again in a minute, or tell an admin (it is logged).');
                recordSuggestion(message.author.id);
                await savedAnswers.ask([suggestion]);
                return message.reply('💡 Thanks! Your suggestion has been submitted for admin review.');
            }

            case 'record': return recordDesk.submit(message, argText);
            case 'records': return recordDesk.list(message, argText);
            case 'removerecord': return recordDesk.remove(message, argText);

            case 'forget': {
                if (!isOwner(message.author)) { await sendToAdmin({ content: `🚫 **Denied** \`!forget\` — ${message.author.username} (${message.author.id})` }); return message.reply(ownerDenialMessage()); }
                return forgetDesk.command(message, argText);
            }

            case 'yearawards': {
                if (!isOwner(message.author)) return message.reply(ownerDenialMessage());
                if (message.channel.id !== CONFIG.channels.debugLogs) return message.reply(`That only works in <#${CONFIG.channels.debugLogs}>, because it shows the winners before the post.`);
                if (!argText) await message.reply('🏆 Counting the year. This takes some minutes.').catch(() => null);
                for (const content of await yearAwards.command(argText)) await message.channel.send({ content, allowedMentions: { parse: [] } });
                return;
            }

            case 'syncreport': {
                if (!isModerator(message.member)) return denyAndLog(message, cmd, MOD_ROLES_TEXT);
                // The weekly knowledge report + dated backups, on demand. Exists
                // so a fact sync into the repo can use a backup that includes
                // TODAY's approvals instead of waiting for Sunday's timer.
                await message.reply('🧠 Generating knowledge report + backups…');
                // force=true: the weekly guard skips silently within 6 days of
                // the Sunday run, which is exactly when a manual sync is
                // wanted. First version omitted this and no-opped after the
                // "Generating…" reply.
                await postWeeklyKnowledgeReport(true);
                return;
            }

            case 'suggestions': {
                if (!isModerator(message.member)) return denyAndLog(message, cmd, MOD_ROLES_TEXT);
                const all = loadSuggestions();
                const pending = all.filter(s => s.status === 'pending');
                if (!pending.length) return message.reply('📭 No pending suggestions!');
                const list = pending.slice(-15).map(s => {
                    const badges = [];
                    if (s.source === 'vision') badges.push('📸');
                    if (s.source === 'message') badges.push('💾');
                    if (s.source === 'question') badges.push('🙋');
                    if (s.confidence) badges.push(s.confidence);
                    if (s.proposed_category) badges.push(`→ ${s.proposed_category}${s.proposed_key ? '.' + s.proposed_key : ''}`);
                    if (s.edited_by) badges.push(`✏️ edited by ${s.edited_by}`);
                    const badgeStr = badges.length ? ` [${badges.join(' · ')}]` : '';
                    const screenshot = s.screenshot_url ? ' 🖼️' : '';
                    return `**#${s.id}**${badgeStr} (${s.by})${screenshot} — ${s.text.substring(0, 100)}${s.text.length > 100 ? '...' : ''}`;
                }).join('\n');
                const embed = new EmbedBuilder()
                    .setTitle(`💡 Pending Suggestions (${pending.length})`)
                    .setDescription(list)
                    .setColor(0xffa500).setTimestamp()
                    .setFooter({ text: '!approve <#> [category] [key] [| override] · !edit <#> <text> · !reject <#> [reason]' });
                return message.reply({ embeds: [embed] });
            }

            case 'edit': {
                if (!isModerator(message.member)) return denyAndLog(message, cmd, MOD_ROLES_TEXT);
                const editParts = argText.split(/\s+/);
                const editId = parseInt(editParts[0], 10);
                const newText = editParts.slice(1).join(' ').trim();
                if (!editId || !newText || newText.length < 10) {
                    return message.reply('Usage: `!edit <#> <new text>` — replaces the suggestion text in place (min 10 chars). Useful for fixing OCR errors before approval.');
                }
                const edited = editSuggestion({ id: editId, text: newText, by: message.author });
                if (edited.gone) return message.reply(`❌ No pending suggestion #${editId}. Use \`!suggestions\` to see the queue.`);
                if (!edited.ok) return message.reply(NOT_SAVED);
                const editTarget = edited.record;
                return message.reply(
                    `✏️ Suggestion #${editId} updated.\n` +
                    `**Was:** ${editTarget.original_text.substring(0, 180)}\n` +
                    `**Now:** ${newText.substring(0, 180)}\n\n` +
                    `Approve with \`!approve ${editId}\`` +
                    (editTarget.proposed_category ? ` (defaults to \`${editTarget.proposed_category}${editTarget.proposed_key ? '.' + editTarget.proposed_key : ''}\`)` : '') +
                    `, or pick a category: \`!approve ${editId} <category> [key]\`.`
                );
            }

            case 'approve': {
                if (!isModerator(message.member)) return denyAndLog(message, cmd, MOD_ROLES_TEXT);
                if (recordDesk.isRecordId(argText)) return recordDesk.approve(message, argText);
                const args = parseApproveArgs(argText);
                if (!args.id || Number.isNaN(args.id)) {
                    return message.reply('Usage: `!approve <#> [category] [key] [| override text]`\nExamples:\n`!approve 5` — files into custom_facts\n`!approve 5 runes frostshard_rune` — files into knowledge.runes.frostshard_rune\n`!approve 5 weapons | Cleaned up text` — categorize + override the text in one shot');
                }
                const approved = await approveSuggestion({ ...args, by: message.author, guild: message.guild });
                if (approved.gone) return message.reply(`❌ No pending suggestion #${args.id}. Use \`!suggestions\` to see the queue.`);
                if (!approved.ok) return message.reply(approved.error ? `❌ ${approved.error}` : NOT_SAVED);
                const { record: target, locator } = approved;
                const approvedCount = getApprovedCountForUser(target.userId);
                const overrideNote = args.overrideText ? ' *(text overridden at approval)*' : '';
                return message.reply(
                    `✅ Suggestion #${args.id} approved and filed under \`${locator}\`!${overrideNote}\n` +
                    `> ${target.text.substring(0, 200)}\n` +
                    `**${countFacts()}** facts total. (${target.by} now has ${approvedCount} approved)`
                );
            }

            case 'reject': {
                if (!isModerator(message.member)) return denyAndLog(message, cmd, MOD_ROLES_TEXT);
                if (recordDesk.isRecordId(argText)) return recordDesk.reject(message, argText);
                const parts = argText.split(/\s+/);
                const rejectId = parseInt(parts[0], 10);
                const reason = parts.slice(1).join(' ') || savedAnswerRules.NO_REASON;
                const rejected = rejectSuggestion({ id: rejectId, reason, by: message.author });
                if (rejected.gone) return message.reply(`❌ No pending suggestion #${rejectId}. Use \`!suggestions\` to see the queue.`);
                if (!rejected.ok) return message.reply(NOT_SAVED);
                await rejected.told;
                return message.reply(`🗑️ Suggestion #${rejectId} rejected. Reason: ${reason}`);
            }

            case 'questions': {
                if (!isModerator(message.member)) return denyAndLog(message, cmd, MOD_ROLES_TEXT);
                return savedAnswers.questions.command(message, argText);
            }

            case 'verify':
            case 'newxy':
            case 'newpxy': {
                if (!isModerator(message.member)) return denyAndLog(message, cmd, MOD_ROLES_TEXT);
                // !newxy @user / !newpxy @user fix the guild; !verify @user <guild> names it.
                // NO default guild: with two guilds a silent default would verify people into the wrong one.
                const fixed = cmd === 'newxy' ? guildVerify.GUILDS.xyian : cmd === 'newpxy' ? guildVerify.GUILDS.projectxy : null;
                const named = guildVerify.resolveGuildArg(argText);
                if (fixed && named && named.key !== fixed.key) {
                    return message.reply(guildVerify.mismatchReply({ cmd, fixed, named }));
                }
                const guild = fixed || named;
                const found = await resolveMemberArg(message, argText);
                if (!found.member || !guild) {
                    return message.reply(`${found.error ? found.error + '\n' : ''}Usage: ${guildVerify.usageLine()}. Pick the member from the @ popup so it turns blue; an exact username also works.`);
                }
                const target = found.member;
                // Wording lives in lib/guild-verify.js: the guild "XYIAN OFFICIAL" shares its name with
                // the leadership role, and this reply has been wrong twice.
                if (!await requestDesk.verify({ message, target, guild, via: cmd })) return;
                // It echoes a self-set display name, so no mention in it may ping (an "@everyone" nickname).
                return message.reply({
                    content: guildVerify.verifiedReply({ displayName: target.displayName, username: target.user.username, guild }),
                    allowedMentions: { parse: [], repliedUser: true },
                });
            }

            case 'waiting': {
                if (!isModerator(message.member)) return denyAndLog(message, cmd, MOD_ROLES_TEXT);
                return requestDesk.command(message, argText);
            }

            case 'grant': {
                if (!isModerator(message.member)) return denyAndLog(message, cmd, MOD_ROLES_TEXT);
                const foundG = await resolveMemberArg(message, argText);
                if (!foundG.member) return message.reply(`${foundG.error ? foundG.error + '\n' : ''}Usage: \`!grant @user\` — gives AI access (the **AI Enabled** role).`);
                const mentioned = foundG.member;
                const grantRoleName = CONFIG.reactionRole.roleName;
                const ok = await grantRoleAudited({ message, target: mentioned, roleName: grantRoleName, via: 'grant', reason: 'AI access' });
                if (!ok) return;
                try {
                    await mentioned.user.send(
                        `🤖 **You've been granted the ${grantRoleName} role!**\n\n` +
                        `An admin has given you access to the Arch AI bot.\n\n` +
                        `Head to <#${CONFIG.channels.archAi}> and ask any Archero 2 question — no command needed!\n\n` +
                        `**Useful commands:**\n` +
                        `• \`!suggest <text>\` — Submit a correction or new info\n` +
                        `• \`!help\` — See all commands\n` +
                        `• \`!contributors\` — See the leaderboard\n\n` +
                        `*Get 5 suggestions approved to reach **Arch Scholar** and unlock more abilities!*`
                    );
                } catch { /* DMs disabled */ }
                return message.reply(`✅ Assigned **${grantRoleName}** to ${mentioned.user.username}.`);
            }

            case 'usage': {
                // Moderator+ : what the AI has actually cost. Reads the ledger
                // written on every OpenAI call — real token counts from the API,
                // not an estimate of the prompt size.
                if (!isModerator(message.member) && !isAdmin(message.member) && !isOwner(message.author)) {
                    return message.reply(`❌ \`!usage\` needs ${MOD_ROLES_TEXT}.`);
                }
                const windowDays = Math.min(60, Math.max(1, parseInt(argText, 10) || 7));
                const sum = usageLib.summarise(usageState, { days: windowDays });
                if (!sum.calls) {
                    return message.reply('No AI calls recorded yet. Usage tracking started in v3.20.0 — ask me something and check back.');
                }
                // Keep the row narrow enough not to wrap on mobile Discord —
                // a wrapped monospace table is harder to read than fewer columns.
                const lines = [`${'day'.padEnd(10)}${'calls'.padStart(6)}${'prompt'.padStart(10)}${'cached'.padStart(9)}${'out'.padStart(7)}`]
                    .concat(sum.perDay.slice(-14).map(d =>
                        `${d.day.padEnd(10)}${String(d.calls).padStart(6)}${String((d.promptTokens || 0).toLocaleString()).padStart(10)}${String((d.cachedTokens || 0).toLocaleString()).padStart(9)}${String((d.completionTokens || 0).toLocaleString()).padStart(7)}`));
                const embed = new EmbedBuilder()
                    .setTitle(`📊 AI usage — last ${sum.dayCount} day${sum.dayCount === 1 ? '' : 's'}`)
                    .setColor(0x00ff88)
                    .setDescription(
                        `${usageLib.formatSummary(sum)}\n\n` +
                        '```\n' + lines.join('\n') + '\n```\n' +
                        '_Costs are estimated from a local copy of published pricing and may drift._')
                    .setFooter({ text: 'XYIAN Bot — usage' })
                    .setTimestamp();
                return message.reply({ embeds: [embed] });
            }

            case 'setupreaction': {
                if (!isOwner(message.author) && !isAdmin(message.member)) {
                    return message.reply('❌ This command requires the **XYIAN OFFICIAL**, **ProjectXY Official** or **Admin** role.');
                }
                const roleName = CONFIG.reactionRole.roleName;
                const emoji = CONFIG.reactionRole.emoji;
                const setupEmbed = new EmbedBuilder()
                    .setTitle(`${emoji} Introducing: Arch AI (Alpha)`)
                    .setDescription(
                        `We're building an AI-powered Q&A bot for Archero 2 right here in this server. It can answer questions about characters, skills, star-ups, resonance, privilege cards, and more — all powered by verified in-game data.\n\n` +
                        `**Want access?**\n` +
                        `React with ${emoji} below and you'll get the **${roleName}** role automatically.\n\n` +
                        `**How to use it:**\n` +
                        `Head to <#${CONFIG.channels.archAi}> and just type your question — no command needed.\n` +
                        `*Examples: "What does Phynx's Desert Tribunal do?" • "How does resonance work?" • "What are Cleo's skill levels?"*\n\n` +
                        `**See something wrong?**\n` +
                        `Type \`!suggest <text>\` to submit a correction — it goes to the team for review.\n\n` +
                        `**Commands:** \`!help\` for the full list • \`!ping\` for bot status\n\n` +
                        `*This is an alpha — answers won't always be perfect. Your questions and suggestions help make it better.*`
                    )
                    .setColor(0x00ff88)
                    .setTimestamp()
                    .setFooter({ text: 'XYIAN Bot — React 🤖 for access!' });
                const posted = await message.channel.send({ embeds: [setupEmbed] });
                await posted.react(emoji);
                trackReactionRoleMessage(posted.id);
                await sendToAdmin({
                    content: `📌 **Reaction-role message posted**\nChannel: <#${message.channel.id}>\nMessage ID: ${posted.id}\nRole: **${roleName}**\nEmoji: ${emoji}`,
                });
                return message.reply(`✅ Reaction-role message posted! Message ID: \`${posted.id}\`\nTracked and persisted — it will keep working across restarts.`);
            }

            default:
                if (isAIChannel || isDM) {
                    return message.reply('Unknown command. Try `!help`.');
                }
                return;
        }
    }

    // ── Q&A in arch-ai ──

    if (!isAIChannel) return;

    // Duplicate prevention
    const spamKey = `${message.id}_${message.channel.id}`;
    if (spamTracker.has(spamKey)) return;
    spamTracker.set(spamKey, true);
    if (spamTracker.size > 1000) spamTracker.delete(spamTracker.keys().next().value);

    // lib/arch-ai-intake.js decides what happens to the message; this only acts on it.
    const intake = archAiIntake.decide({
        ...intakeFacts(message, client.user && client.user.id),
        hasAccess: hasAIAccess(message.member),
        noticeDue: archAiIntake.isNoticeDue(accessNotices, message.author.id, Date.now()),
    });
    if (intake.action === 'quiet') return;

    if (intake.action === 'notice') {
        // Noted before the send, so three quick messages cannot bring three notices.
        accessNotices[message.author.id] = Date.now();
        try { await offerAiAccess(message); }
        catch (e) { delete accessNotices[message.author.id]; throw e; }     // they never saw it
        // Of somebody who is not counted, only in memory.
        const recent = Object.entries(archAiIntake.recentNotices(accessNotices, Date.now())).filter(([id]) => !isForgotten(id));
        stateStore.saveState(ACCESS_NOTICE_STORE, Object.fromEntries(recent));
        return;
    }

    // A mistyped knowledge command ("addfact! …") must never reach the model:
    // it has answered "Noted! … now updated" to one, with nothing saved.
    // Before the kill switch on purpose — this needs no AI.
    if (intake.action === 'command') {
        return message.reply({
            content: archAiIntake.bareCommandReply({
                ...intake.command,
                canAddFact: canMemberDo(message.member, 'canAddFact'),
                canAddOpinion: canMemberDo(message.member, 'canAddOpinion'),
                scholarTier: CONFIG.roleTiers.find(t => t.canAddFact),
            }),
            allowedMentions: { parse: [], repliedUser: true },
        });
    }

    // Owner-controlled global kill switch (toggleable via !ai on / !ai off).
    // Applies to everyone — including the owner — so the off-state is honest.
    if (!CONFIG.features.aiEnabled) {
        const embed = new EmbedBuilder()
            .setTitle('🧙 Arch AI is offline')
            .setDescription('AI Q&A is paused right now. The owner has temporarily disabled it — try again later.')
            .setColor(0xff6b6b).setTimestamp().setFooter({ text: 'XYIAN Bot — !ai status' });
        return message.reply({ embeds: [embed] });
    }

    // OpenAI not configured at all (no key, package missing, etc.).
    if (!openai) {
        const embed = new EmbedBuilder()
            .setTitle('❓ Archero 2 Q&A')
            .setDescription('AI features are currently offline. An admin needs to configure the OpenAI API key.')
            .setColor(0xff6b6b).setTimestamp().setFooter({ text: 'XYIAN Bot' });
        return message.reply({ embeds: [embed] });
    }

    // ── Vision gating ──
    // Vision is the expensive path (~10–50× a text call). Layer the gates
    // before any OpenAI call: feature flag → trusted-roles → per-user cooldown.
    let imageUrls = archAiIntake.extractImageUrls(message);
    let visionStripped = false;
    if (imageUrls.length > 0) {
        if (!CONFIG.features.visionEnabled) {
            // Vision feature is paused. Strip images and answer the text-only
            // portion (or a generic prompt if there is no text).
            imageUrls = [];
            visionStripped = true;
        } else if (!hasVisionAccess(message.member)) {
            // Non-trusted user attached an image — redirect, no OpenAI call.
            const trustedList = CONFIG.visionTrustedRoleNames.map(n => `**${n}**`).join(', ');
            const embed = new EmbedBuilder()
                .setTitle('📸 Vision is for trusted contributors')
                .setDescription(
                    `Image analysis in <#${CONFIG.channels.archAi}> is currently limited to ${trustedList}.\n\n` +
                    `Drop your **text** question here in <#${CONFIG.channels.archAi}> and I'll do my best, ` +
                    `or chat about your screenshot in <#${CONFIG.channels.archAiDiscussion}>.`
                )
                .setColor(0xff6b6b).setTimestamp().setFooter({ text: 'XYIAN Bot — vision access' });
            return message.reply({ embeds: [embed] });
        } else {
            // Trusted user — enforce the per-user cooldown.
            const remainingMs = getVisionCooldownRemainingMs(message.author.id);
            if (remainingMs > 0) {
                const seconds = Math.ceil(remainingMs / 1000);
                const embed = new EmbedBuilder()
                    .setTitle('📸 Vision cooldown')
                    .setDescription(
                        `My circuits need a moment. Try the screenshot again in **${seconds}s**, ` +
                        `or ask a text question now and I'll answer right away.`
                    )
                    .setColor(0xf39c12).setTimestamp().setFooter({ text: 'XYIAN Bot — vision cooldown' });
                return message.reply({ embeds: [embed] });
            }
        }
    }

    try {
        await message.channel.sendTyping();

        // If the user attached image(s) AND vision is enabled AND they are
        // trusted, route through the vision-capable path. Otherwise, behavior
        // is unchanged from text-only Q&A.
        let answer;
        let visionCandidates = [];
        if (imageUrls.length > 0) {
            // Stamp BEFORE the call so a duplicate within the OpenAI roundtrip
            // window also gets gated.
            stampVisionCooldown(message.author.id);
            recordAiQuestion(message).catch((e) => console.error(`❌ Achievement AI hook: ${e.message}`));
            const result = await askAIWithVision(message.content, imageUrls, message.author.username, message.author.id);
            answer = result.reply;
            visionCandidates = result.candidates || [];
        } else {
            const textQuestion = visionStripped && !message.content.trim()
                ? 'I shared a screenshot, but vision is paused right now — anything general you can tell me?'
                : message.content;
            recordAiQuestion(message).catch((e) => console.error(`❌ Achievement AI hook: ${e.message}`));
            answer = await askAI(textQuestion, message.author.username, message.author.id);
        }

        if (answer === '__RATE_LIMITED__') {
            const rateLimitMessages = [
                "I've been answering questions all day and my circuits are... warm. Very warm. I need a minute. Try again shortly.",
                "Turns out even a cybernetic wizard has limits. I've hit mine for the moment — give me a bit and I'll be back at full power.",
                "My knowledge is vast. My API budget is not. I've been temporarily throttled — try again in a few minutes.",
                "I just tried to think and got a 'please hold' message from my own brain. That's new. Check back in a bit.",
            ];
            const msg = rateLimitMessages[Math.floor(Math.random() * rateLimitMessages.length)];
            const embed = new EmbedBuilder()
                .setTitle('🧙 Arch AI is recharging...')
                .setDescription(msg)
                .setColor(0xf39c12).setTimestamp().setFooter({ text: 'Arch AI — Back shortly' });
            return message.reply({ embeds: [embed] });
        }

        if (!answer) {
            const failMessages = [
                "I searched every corner of my memory and came up blank on that one. Try rephrasing, or if you know the answer — `!suggest` it and help a wizard out.",
                "That question stumped me. Either I don't have the data yet, or I need more coffee. Try asking differently, or use `!suggest` to add what you know.",
                "I... genuinely don't know. And I'm not going to pretend I do. If you have the answer, `!suggest` it — the guild will thank you.",
            ];
            const msg = failMessages[Math.floor(Math.random() * failMessages.length)];
            const embed = new EmbedBuilder()
                .setTitle('🧙 Arch AI')
                .setDescription(msg)
                .setColor(0xff6b6b).setTimestamp().setFooter({ text: 'Arch AI — !suggest to help fill the gaps' });
            return message.reply({ embeds: [embed] });
        }

        // If the vision pass surfaced new candidate facts, queue them for
        // admin review and append a transparent footer to the wizard's reply.
        let queuedCandidates = [];
        let answerWithCandidates = answer;
        if (visionStripped) {
            answerWithCandidates =
                `_Vision is paused right now — answering the text part only._\n\n` + answer;
        }
        if (visionCandidates.length > 0) {
            queuedCandidates = queueVisionCandidates(visionCandidates, imageUrls, message);
            if (queuedCandidates.length > 0) {
                const sample = queuedCandidates[0].text.length > 80
                    ? queuedCandidates[0].text.slice(0, 77) + '...'
                    : queuedCandidates[0].text;
                const more = queuedCandidates.length > 1 ? ` (+${queuedCandidates.length - 1} more)` : '';
                answerWithCandidates =
                    answer +
                    `\n\n📸 *I noticed ${queuedCandidates.length} thing${queuedCandidates.length === 1 ? '' : 's'} ` +
                    `I don't have on file yet — queued for admin review:* "${sample}"${more}`;
                // Tell the officials that the queue grew. A post has room for the buttons of five.
                const { atOnce } = savedAnswerRules.LIMITS;
                for (let k = 0; k < queuedCandidates.length; k += atOnce) await savedAnswers.ask(queuedCandidates.slice(k, k + atOnce));
            }
        }

        const footerText = hasVerifiedRole(message.member)
            ? 'XYIAN Bot — React 👍/👎 to give feedback'
            : 'Something wrong? Use !suggest to report incorrect info  •  React 👍/👎';

        const embed = new EmbedBuilder()
            .setTitle('❓ Archero 2 Q&A')
            .setDescription(answerWithCandidates)
            .setColor(0x00bfff)
            .setTimestamp()
            .setFooter({ text: footerText });

        const reply = await message.reply({ embeds: [embed] });

        // An answer that says "I don't know" puts the question on the list for the officials. Without who asked, and only words: a question about a picture means nothing without it.
        if (!archAiIntake.extractImageUrls(message).length && !isForgotten(message.author.id)) savedAnswers.questions.answered(message.content, answer);

        // Add feedback reactions
        await reply.react('👍');
        await reply.react('👎');

        const filter = (reaction, user) => ['👍', '👎'].includes(reaction.emoji.name) && !user.bot;
        const collector = reply.createReactionCollector({ filter, time: 5 * 60 * 1000 });
        collector.on('collect', (reaction, user) => {
            logFeedback(message.content, answer, reaction.emoji.name, user);
            console.log(`${reaction.emoji.name} on: "${message.content.substring(0, 50)}"`);
        });

    } catch (e) {
        console.error('❌ Q&A error:', e);
        await sendToAdmin({ content: `🚨 Q&A error: ${e.message}\nQuestion: ${message.content.substring(0, 100)}` });
        try { await message.reply('Something went wrong. Please try again later.'); } catch { /* best effort */ }
    }
}));

// ── Error handling ──────────────────────────────────────────────────────────

client.on('error', (e) => {
    console.error('Discord client error:', e);
    sendToAdmin({ content: `🚨 **Discord client error**: ${e.message}` });
});

process.on('unhandledRejection', (e) => {
    console.error('Unhandled rejection:', e);
    sendToAdmin({ content: `🚨 **Unhandled rejection**: ${e}` });
});

// ── Ready ───────────────────────────────────────────────────────────────────

// 'clientReady' replaced 'ready' in discord.js v14.16 (the old name warns on
// every boot and is removed in v15).
client.once('clientReady', async () => {
    console.log(`✅ Logged in as ${client.user.tag} (v${BOT_VERSION})`);

    // Fold seeds/ into the volume BEFORE anything counts or reports the
    // knowledge base. This used to run near the end of boot, so the fact count
    // in the log and the deploy notice described the volume as it was *before*
    // this release's merge — always exactly one deploy stale. v3.18.0 shipped
    // 75 new keys and reported the pre-merge 242; the 317 then showed up under
    // v3.18.1, which had changed no knowledge at all. Nothing was lost, but the
    // headline number pointed at the wrong release.
    // Kept in its own try/catch: a seed problem must not stop the bot booting.
    try {
        restoreCuratedFacts();
        const kept = keepForgotten('knowledge', knowledge);
        if (kept !== knowledge) { knowledge = kept; saveKnowledge(); }
    } catch (e) {
        console.error('⚠️  Could not merge curated seeds:', e.message);
    }

    console.log(`📊 ${countFacts()} facts loaded from knowledge.json`);
    {
        const trackCount = Object.keys(achievementState.tracks || {}).length;
        const userCount = Object.values(achievementState.tracks || {}).reduce((n, t) => n + Object.keys(t.users || {}).length, 0);
        console.log(`🏆 Achievements: ${userCount} member record(s) across ${trackCount} track(s)${achievementState.rebuiltAt ? ` (last rebuild ${achievementState.rebuiltAt})` : ''}`);
        if (!achievementState.rebuiltAt) console.error('🏆 Achievements store has never been rebuilt from history — run `!achievements rebuild dry`, then `!achievements rebuild`.');
    }
    if (SUPPRESSED_FROM_PROMPT.length) {
        // Never let content vanish from the prompt invisibly — say how much and
        // why, every boot.
        console.log(`🚫 ${SUPPRESSED_FROM_PROMPT.length} path(s) held back from the AI prompt (stale pricing): ${SUPPRESSED_FROM_PROMPT.join(', ')}`);
    }

    // Resolve general channel ID for stale-message cleanup
    try {
        const guild = home.of(client);
        if (!guild) console.error(`❌ The bot is not in its own server (${home.id}, lib/home-server.js), so it answers nobody.`);
        if (guild) {
            const channels = await guild.channels.fetch();
            const general = channels.find(ch =>
                ch.isTextBased() && CONFIG.generalChatNames.some(n => ch.name === n)
            );
            if (general) {
                CONFIG.channels.general = general.id;
                console.log(`📍 General channel resolved: #${general.name} (${general.id})`);
            }
        }
    } catch (e) {
        console.log(`⚠️  Could not resolve general channel: ${e.message}`);
    }

    // Release notes → changelog channel (only if version is new)
    let changelogStatus = '⏭️ no changelog entries';
    if (BOT_CHANGELOG.length > 0 && CONFIG.channels.changelog) {
        try {
            const changelogChannel = await client.channels.fetch(CONFIG.channels.changelog);
            if (changelogChannel) {
                const recent = await changelogChannel.messages.fetch({ limit: 100 });
                if (changelog.isPosted([...recent.values()], { version: BOT_VERSION, botId: client.user.id })) {
                    changelogStatus = `⏭️ v${BOT_VERSION} already posted — skipped`;
                    console.log(`📋 Changelog v${BOT_VERSION} already posted — skipping`);
                } else {
                    await postChangelogToChannel(changelogChannel, BOT_VERSION, BOT_CHANGELOG_BLOCKS);
                    changelogStatus = `📋 v${BOT_VERSION} posted to #changelog`;
                    console.log(changelogStatus);
                }
            }
        } catch (e) {
            changelogStatus = `⚠️ changelog post failed: ${e.message}`;
            console.log(`⚠️  Could not post to changelog: ${e.message}`);
        }
    }

    if (home.of(client)) appCommands.register(home.of(client));                 // not waited for: the bot works without them
    pings.check();

    const listProblem = forgetDesk.listProblem();                                // here, because nothing gets into #debug-logs before this
    if (listProblem) console.error(listProblem);
    if (forgetMember.isUnfinished(forgottenList)) console.error('⚠️ A `!forget … real` was stopped before it was done. Type the same command again to finish it.');

    // An unset OWNER_ID silently disables every owner-only command, and the
    // only symptom is a flat "owner-only" refusal aimed at the person who IS
    // the owner. Say it once a deploy, where the other boot status already is.
    if (!ownerIdConfigured()) {
        console.log('⚠️  OWNER_ID not set — owner-only commands are disabled for everyone');
    }

    // A new track or stat counts from zero until the rebuild, and members see their old posts missing. Said on every boot until it is run.
    const notReplayed = achievements.waitingForRebuild(achievementState, TRACKS);
    if (notReplayed.length) console.error(`🏆 Past posts are not counted yet for: ${notReplayed.join(', ')} — run \`!achievements rebuild dry\`, then \`!achievements rebuild\``);

    // Deploy notification → debug channel (includes changelog status)
    await sendToAdmin({
        content: `🚀 **Bot deployed!** v${BOT_VERSION}\n` +
            `📊 ${countFacts()} facts loaded\n` +
            `🤖 OpenAI: ${openai ? '✅ ready' : '❌ not configured'}\n` +
            `${changelogStatus}\n` +
            (ownerIdConfigured() ? '' : '⚠️ `OWNER_ID` unset — owner-only commands disabled\n') +
            (notReplayed.length ? `⚠️ Past posts are not counted yet for **${notReplayed.join(', ')}**. Run \`!achievements rebuild dry\`, then \`!achievements rebuild\`.\n` : '') +
            `⏰ ${new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles' })} Pacific`,
    });

    // The Set is built at declaration from CONFIG ids + the persisted store,
    // so there is nothing to seed here — just report what survived the deploy.
    console.log(`📌 Tracking ${reactionRoleMessages.size} reaction-role message(s) (persisted across deploys)`);

    checkPostTargets().catch((e) => console.error('⚠️  Post channel check failed:', e.message));

    setupDailyResetMessaging();
    setupDailyMessaging();
    setupMonthlyAward();
    setupHeroVote();
    setupLaneReminder();
    setupGameNight();
    setupPictureVote();
    setupQuiz();
    setupEventList();
    setupNewcomers();
    setupOpenRequests();
    trapChannel.start();
    setupGiveaways();
    menu.start();
    setupSavedAnswers();
    myYear.start();
    setupWeeklyKnowledgeReport();

    // Self-heal contributor ranks: backfill approver attribution, then make
    // sure every earned role is actually held. Runs at boot and daily, so a
    // missed grant can never become permanent again.
    try {
        const restored = await restoreSuggestionsLedger();
        // restoreCuratedFacts() already ran at the top of boot, before the fact
        // count and deploy notice — see the comment there.
        backfillApproverAttribution();
        const { records: { length: ledgerSize }, unreadable, damaged } = readLedgerFile();
        console.log(`📒 Contribution ledger: ${ledgerSize} record(s)${restored ? ` (${restored} restored this boot)` : ''}`);
        if (ledgerSize === 0 && !unreadable && !damaged) {
            console.error('❌ Contribution ledger is EMPTY — contributor ranks cannot be computed. Check the data volume.');
        }
        const guild = home.of(client);
        if (guild) {
            await reconcileContributorRoles(guild, { reason: 'startup' });
            setInterval(() => {
                const g = home.of(client);
                if (g) reconcileContributorRoles(g, { reason: 'daily' }).catch(e => console.error(`❌ Daily reconcile failed: ${e.message}`));
            }, 24 * 60 * 60 * 1000);
        }
    } catch (e) {
        console.error(`❌ Startup reconciliation failed: ${e.message}`);
    }
});

// ── Health check (Railway) ──────────────────────────────────────────────────

const app = createHealthApp(() => ({
    status: 'ok',
    version: BOT_VERSION,
    uptime: process.uptime(),
    facts: countFacts(),
    discord: client.isReady() ? 'connected' : 'disconnected',
    openai: openai ? 'configured' : 'not configured',
}));
const port = process.env.PORT || 3000;
// Express 5 hands a bind failure (EADDRINUSE, EACCES) to this callback instead
// of emitting an unhandled 'error' as Express 4 did. Rethrow it: a bot with no
// health server must crash and be restarted, not run on reporting nothing.
app.listen(port, (err) => {
    if (err) throw err;
    console.log(`🏥 Health check on port ${port}`);
});

// ── Login ───────────────────────────────────────────────────────────────────

installConsoleForwarding(); // start streaming errors/warnings to #debug-logs

// Exit promptly on shutdown. Railway SIGTERMs the old container during a
// redeploy and SIGKILLs it if it lingers — a SIGKILL is reported as a "crash",
// which is where the spurious deployment-failed emails come from. Data is
// written synchronously (writeFileSync), so there's nothing to flush; just
// close the gateway and exit. Idempotent against repeat signals.
let shuttingDown = false;
function gracefulShutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`👋 ${signal} received — shutting down`);
    try { client.destroy(); } catch { /* already closing */ }
    setTimeout(() => process.exit(0), 250).unref();
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

client.login(process.env.DISCORD_TOKEN).catch((err) => {
    console.error('❌ Login failed:', err);
    setTimeout(() => client.login(process.env.DISCORD_TOKEN), 5000);
});
