'use strict';

/**
 * What starts, what is running and what ends soon in Archero 2.
 *
 * Dates are UTC calendar days, because that is how the game's notices print
 * them and because the game day turns over at midnight UTC. The daily reset is
 * posted at that same moment, so 4 PM Pacific on 25 December is the first
 * minute of 26 December here. Never convert an entry to Pacific.
 *
 * ADDING AN EVENT: one entry below, from a transcribed source.
 *   name       what members see in game
 *   start      first UTC day, 'YYYY-MM-DD'
 *   end        last UTC day, or null when no source prints one. Null means the
 *              post never mentions an end. Do not guess.
 *   why        one short sentence on why a member cares, shown on the first day
 *   lastCall   optional, shown instead of `why` while it is ending
 *   source     the file the date comes from
 *   knowledge  the path in data/knowledge.json that states the same date.
 *              Members read the date here and can also ask the bot for it, so
 *              test/event-calendar.test.js fails when the two disagree.
 * The same thing every week: wrap the first one in weekly(rounds, entry).
 *   told       optional, only with `end: null`: the last day on which the AI is told "has started". Without it that is
 *              four weeks, because after that nobody can say whether it still runs. 'always' for a change that stays.
 *   lasts      optional, only with `end: null`: one sentence with the length, when a source prints that but no end. The event
 *              list and /events say it instead of "The game does not say when it ends". `told` is then its last day.
 * Old entries drop out of the post by themselves and can be deleted any time.
 *
 * The same entries are the events in Discord's own event list (lib/event-list.js), once `!events on` was typed. There a
 * corrected date changes the event, but a new `name` makes a new one, and whoever pressed "Interested" has to press again.
 */

const V120 = 'docs/game-knowledge/updates/2026-12-07-version-1.2.0.md';
const ADVICE = 'docs/game-knowledge/updates/2026-12-22-community-advice.md';
const HELLO = 'docs/game-knowledge/updates/2026-12-30-hello-2027-notice.md';
const GUILD = 'docs/game-knowledge/guild.md';

/**
 * The same entry once a week, `rounds` times. Only the first round is announced in the days before it: a reminder on
 * five days out of seven, for months, is one nobody reads.
 */
const weekly = (rounds, entry) => Array.from({ length: rounds }, (_, i) => {
    const later = (iso) => new Date(Date.parse(iso) + i * 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    return { ...entry, start: later(entry.start), end: later(entry.end), round: i + 1 };
});

/** The activities of the anniversary have no printed end of their own, but none of them outlives the celebration. */
const CELEBRATION_END = '2027-01-08';

const EVENTS = Object.freeze([
    {
        name: '2nd Anniversary Celebration', start: '2026-12-12', end: '2027-01-08',
        why: 'login rewards, the Celebration Shop and a new event every week.',
        lastCall: 'Claim your rewards and check the Celebration Shop now. The closing hour is not announced.',
        source: V120, knowledge: 'game_modes.events.second_anniversary_celebration',
    },

    // Week 1
    {
        name: 'Celestial Dominion Summon (Gilgamesh)', start: '2026-12-19', end: null, told: CELEBRATION_END,
        why: 'the event for Gilgamesh, the new Legendary hero.',
        source: V120, knowledge: 'game_modes.events.celestial_dominion_summon_event',
    },
    {
        name: 'Hero Arena', start: '2026-12-19', end: null, told: CELEBRATION_END,
        why: 'it is back, with its own points ranking.',
        source: V120, knowledge: 'game_modes.events.hero_arena',
    },
    {
        name: 'Guild Raid', start: '2026-12-19', end: null, told: CELEBRATION_END,
        why: 'work toward a shared goal with your guild.',
        source: V120, knowledge: 'guild.guild_raid.overview',
    },
    {
        name: 'Carnival Tasks phase 1', start: '2026-12-19', end: null, told: CELEBRATION_END,
        why: 'the three phases give 50 Demon King Atreus shards in total.',
        source: V120, knowledge: 'game_modes.events.carnival_tasks',
    },
    {
        name: 'Rumble Squad', start: '2026-12-21', end: null,
        why: 'a new mode in the Rumble Ladder.',
        source: V120, knowledge: 'game_modes.arena.rumble_squad',
    },

    // Week 2
    {
        name: 'Treasure Rush', start: '2026-12-26', end: null, told: CELEBRATION_END,
        why: 'one of the three events that give skin cores. The new Anniversary Artifacts debut with it.',
        source: V120, knowledge: 'game_modes.events.treasure_rush',
    },
    {
        name: 'Calamity Rift', start: '2026-12-26', end: null, told: CELEBRATION_END,
        why: 'rifts can appear in Campaign, Hard Mode and Quick Hunt. Team up to beat the Rift Lord.',
        source: V120, knowledge: 'game_modes.events.calamity_rift',
    },
    {
        name: 'Guild Bounty', start: '2026-12-26', end: null, told: CELEBRATION_END,
        why: 'do bounties with your guild for personal and guild rewards.',
        source: V120, knowledge: 'guild.guild_bounty',
    },
    {
        name: 'Carnival Tasks phase 2', start: '2026-12-26', end: null, told: CELEBRATION_END,
        why: 'the three phases give 50 Demon King Atreus shards in total.',
        source: V120, knowledge: 'game_modes.events.carnival_tasks',
    },

    // The notice gives the season's first day. The knowledge base says that a season lasts 84 days. The sign-up window is the weekly
    // schedule every round follows: Monday 00:00 to Tuesday 23:59 UTC.
    {
        name: 'Guild Expedition Season 6', start: '2026-12-28', end: null, told: '2027-03-21', lasts: 'A season lasts 12 weeks.',
        why: 'a new season, with better reward distribution.',
        source: V120, knowledge: 'guild.guild_expedition.season_6_december_2026',
    },
    // A season is 12 rounds of one week each. lib/lane-reminder.js reads from these when lanes lock: the Friday after each start.
    ...weekly(12, {
        name: 'Guild Expedition sign-up', start: '2026-12-28', end: '2026-12-29',
        why: 'every member signs up for themselves. You get rewards even if you are not picked to fight.',
        source: GUILD, knowledge: 'guild.guild_expedition.season_6_december_2026',
    }),

    // Week 3
    {
        // A change to the rewards, not an opening. The event starts again every 4 weeks since 25 April 2026, and counted on
        // from there a run starts on this day too, but no post prints that, so nothing here says so.
        name: 'New Island Treasure Hunt rewards', start: '2027-01-02', end: null, told: 'always',
        why: 'the next time you play it, popular hero shards and Artifacts need fewer points.',
        source: ADVICE, knowledge: 'game_modes.events.island_treasure_hunt',
    },
    {
        name: 'Contract Mystling', start: '2027-01-02', end: null, told: CELEBRATION_END,
        why: 'Starhorn Calf, the new Legendary Mystling, is on the list.',
        source: V120, knowledge: 'game_modes.events.contract_mystling',
    },
    {
        name: 'Ghost Trail', start: '2027-01-02', end: null, told: CELEBRATION_END,
        why: 'a relaxed number gate game for the anniversary.',
        source: V120, knowledge: 'game_modes.events.ghost_trial',
    },
    {
        name: 'Carnival Tasks phase 3', start: '2027-01-02', end: null, told: CELEBRATION_END,
        why: 'the last phase, with a 7-day Privilege Trial Card to claim.',
        source: V120, knowledge: 'game_modes.events.carnival_tasks',
    },

    // January 2027, from the notice "Hello 2027" (captured 30 December 2026). It prints day and month, no year, no hour and
    // no end. Two of them were in the list before under the same name, and a name is the code of an event in Discord's
    // list, so these say "again".
    {
        name: 'Zone Showdown', start: '2027-01-04', end: null,
        why: 'a new mode. Four Zones compete: guild tasks from Monday to Friday, a boss at the weekend.',
        source: HELLO, knowledge: 'game_modes.zone_showdown',
    },
    {
        name: 'Airship Trade is back', start: '2027-01-04', end: null,
        why: 'the ships fly again. A cabin holds 7 now, and Personal Trade has a free 3rd berth.',
        source: HELLO, knowledge: 'game_modes.airship_trade.overview',
    },
    {
        name: "Angler's Bounty", start: '2027-01-09', end: null,
        why: 'the fishing event, one of the main ways to get Etched runes.',
        source: HELLO, knowledge: 'game_modes.events.january_2027_events',
    },
    {
        name: 'Guild Raid opens again', start: '2027-01-09', end: null,
        why: 'work toward a shared goal with your guild.',
        source: HELLO, knowledge: 'guild.guild_raid.overview',
    },
    {
        name: 'Seal Extermination', start: '2027-01-09', end: null,
        why: 'new by name. The notice in the game gives only the name and the date.',
        source: HELLO, knowledge: 'game_modes.events.january_2027_events',
    },
    {
        name: 'Celestial Dominion returns (Gilgamesh)', start: '2027-01-16', end: null,
        why: 'the summon for Gilgamesh is back for a limited time.',
        source: HELLO, knowledge: 'game_modes.events.celestial_dominion_summon_event',
    },
    {
        name: 'Guild Bounty opens again', start: '2027-01-16', end: null,
        why: 'at 30,000 Bounty Coins your guild gets 2 Mythic Artifact Shard Choice Chests.',
        source: HELLO, knowledge: 'guild.guild_bounty',
    },
    {
        name: 'Starfall Wheel', start: '2027-01-23', end: null,
        why: 'new by name. The notice in the game gives only the name and the date.',
        source: HELLO, knowledge: 'game_modes.events.january_2027_events',
    },
    {
        name: 'Eternal Vein', start: '2027-01-23', end: null,
        why: 'an event with digging. The notice in the game gives no rules.',
        source: HELLO, knowledge: 'game_modes.events.eternal_vein',
    },
    {
        name: 'Cavern Extermination', start: '2027-01-23', end: null,
        why: 'new by name. The notice in the game gives only the name and the date.',
        source: HELLO, knowledge: 'game_modes.events.january_2027_events',
    },
    {
        name: 'New round of Island Treasure Hunt', start: '2027-01-30', end: null,
        why: 'the dice event starts again.',
        source: HELLO, knowledge: 'game_modes.events.island_treasure_hunt',
    },
]);

const DAY_MS = 24 * 60 * 60 * 1000;
/** A long timer can fire a moment before midnight UTC. That post is for the new day. */
const EARLY_TIMER_MS = 60 * 1000;
/** Announce a start this many days ahead, and an end this many days before it. */
const SOON_DAYS = 3;
/** With no known end, say "Started <date>" for the rest of its first week, then stop. */
const RECENT_DAYS = 6;
/** With no known end, the AI is told "has started" for four weeks. After that nobody can say whether it still runs. */
const STARTED_DAYS = 28;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The game day a moment belongs to, as a count of UTC days. */
function gameDay(now) {
    return Math.floor((new Date(now).getTime() + EARLY_TIMER_MS) / DAY_MS);
}

/** 'YYYY-MM-DD' → day number, or null when it is not a real date. */
function parseDay(iso) {
    const ms = Date.parse(`${iso}T00:00:00Z`);
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== iso) return null;
    return ms / DAY_MS;
}

/** Day number → "26 December". */
function dayLabel(day) {
    const d = new Date(day * DAY_MS);
    return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** Day number → "Saturday, 26 December". */
function longDayLabel(day) {
    return `${WEEKDAYS[new Date(day * DAY_MS).getUTCDay()]}, ${dayLabel(day)}`;
}

/** Where one entry stands on a day. Null means the post says nothing about it. */
function phaseOf(event, day) {
    const start = parseDay(event.start);
    const end = event.end === null ? null : parseDay(event.end);
    // A mistyped date is left out rather than guessed at. The test catches it before a deploy.
    if (start === null || (event.end !== null && end === null)) return null;

    if (day < start) return start - day <= SOON_DAYS && !(event.round > 1) ? 'upcoming' : null;
    if (end !== null && day > end) return null;
    if (day === start) return 'starts';
    if (end === null) return day - start <= RECENT_DAYS ? 'recent' : null;
    if (day === end) return 'endsToday';
    return end - day <= SOON_DAYS ? 'endsSoon' : 'running';
}

/** One line per date: "**Started 26 December:** Treasure Rush, Calamity Rift". */
function groupByDate(events, field, heading) {
    const byDate = new Map();
    for (const e of events) byDate.set(e[field], [...(byDate.get(e[field]) || []), e.name]);
    return [...byDate].map(([iso, names]) => `**${heading(parseDay(iso))}:** ${names.join(', ')}`);
}

/**
 * The event lines for the post made at `now`, most urgent first. Pure.
 * Returns [] when there is nothing to say.
 */
function calendarLines(now, events = EVENTS) {
    const day = gameDay(now);
    const inPhase = (phase) => events.filter((e) => phaseOf(e, day) === phase);
    const oldestFirst = (a, b) => a.start.localeCompare(b.start);
    const newestFirst = (a, b) => b.start.localeCompare(a.start);
    const lines = [];

    for (const e of inPhase('endsToday')) {
        lines.push(`**Ends today:** ${e.name}. ${sentence(e.lastCall || e.why)}`);
    }
    const starts = inPhase('starts');
    if (starts.length) lines.push('**Starts today:**');
    for (const e of starts) {
        const until = e.end && e.end !== e.start ? ` (until ${dayLabel(parseDay(e.end))})` : '';
        lines.push(`• **${e.name}${until}:** ${e.why}`);
    }
    for (const e of inPhase('endsSoon')) {
        lines.push(`**Ends ${dayLabel(parseDay(e.end))}:** ${e.name}. ${sentence(e.lastCall || e.why)}`);
    }
    lines.push(...groupByDate(inPhase('upcoming').sort(oldestFirst), 'start',
        (d) => (d === day + 1 ? `Tomorrow, ${dayLabel(d)}` : `On ${dayLabel(d)}`)));
    lines.push(...groupByDate(inPhase('running'), 'end', (d) => `On now, until ${dayLabel(d)}`));
    lines.push(...groupByDate(inPhase('recent').sort(newestFirst), 'start', (d) => `Started ${dayLabel(d)}`));
    return lines;
}

/** The last day on which anybody may still name it: its end, or how long an event without one is told as "has started". */
function lastDay(e) {
    if (e.end !== null) return parseDay(e.end);
    return e.told === 'always' ? Infinity : e.told ? parseDay(e.told) : parseDay(e.start) + STARTED_DAYS;
}
/** What is on or still to come. Of a weekly event only the present or next round. */
function notOver(day, events) {
    const next = new Set();
    return events.filter((e) => lastDay(e) >= day && (!e.round || (!next.has(e.name) && next.add(e.name))));
}

/**
 * For the list that members can open, each part with the first one first. `on` is only what has a known end: without one, nobody
 * can say that it still runs, only that it has `started`. `changed`: a change that stays. It is news for as long as those.
 */
function nowAndNext(now, events = EVENTS) {
    const day = Math.floor(now / DAY_MS), changes = (e) => e.told === 'always', old = (e) => changes(e) && parseDay(e.start) + STARTED_DAYS < day;
    const shown = notOver(day, events.filter((e) => parseDay(e.start) !== null)).filter((e) => !old(e)).sort((a, b) => a.start.localeCompare(b.start));
    const begun = shown.filter((e) => parseDay(e.start) <= day);
    return {
        on: begun.filter((e) => e.end !== null), started: begun.filter((e) => e.end === null && !changes(e)), changed: begun.filter((e) => e.end === null && changes(e)),
        next: shown.filter((e) => !begun.includes(e)),
    };
}

/**
 * The same events for the AI, which cannot be trusted to compare two dates: what has started and what has not is worked
 * out here. Of a weekly event only the present or next round. Returns [] when there is nothing to say.
 */
function eventStatus(now, events = EVENTS) {
    const day = gameDay(now);
    const withYear = (iso) => `${dayLabel(parseDay(iso))} ${iso.slice(0, 4)}`;
    const shown = notOver(day, events);
    const started = shown.filter((e) => parseDay(e.start) <= day);
    const list = (some, word) => some.map((e) => `${e.name} (${word} ${withYear(e.start)}${e.end ? ` until ${withYear(e.end)}` : e.told === 'always' ? '' : ', end not announced'})`).join(', ');
    const coming = shown.filter((e) => !started.includes(e));
    return [
        ...(started.length ? [`Has started: ${list(started, 'since')}.`] : []),
        ...(coming.length ? [`Has NOT started yet: ${list(coming, 'from')}.`] : []),
    ];
}

function sentence(text) {
    return text[0].toUpperCase() + text.slice(1);
}

module.exports = { EVENTS, calendarLines, eventStatus, nowAndNext, phaseOf, gameDay, parseDay, dayLabel, longDayLabel, sentence, SOON_DAYS, RECENT_DAYS, STARTED_DAYS };
