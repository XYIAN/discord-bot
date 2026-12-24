'use strict';

/**
 * The game's events in Discord's own event list: what belongs in it, and the words.
 *
 * The dates come from lib/event-calendar.js and from nowhere else. This file compares them with what Discord has
 * and says what to make, change and remove; it sends nothing. lib/event-list-desk.js does that.
 *
 * WHAT DISCORD DEMANDS of an event that is in no voice channel ("external"):
 *   - An end. Most entries of the calendar have none, because the game prints none. Such an event is shown for its first
 *     24 hours, and its text says that the game does not say when it ends, or how long it lasts when a source prints that
 *     (`lasts` in the calendar). No text here may ever name an end for one.
 *   - A start in the future. What has begun already cannot be put in the list any more, so it is left out: a later
 *     start would be a wrong date. Once an event has begun, its start cannot be changed, and once it is over nothing can.
 *   - Discord starts and ends it by itself, at the two times.
 *
 * WHICH ONES ARE OURS. Its id is in our state, because we made it, or the bot is the creator and the last line of its
 * text has our code (markOf). Everything else belongs to a person and is never touched, also when it looks like one of
 * ours. That line finds an event again after its answer got lost: when it changes, the old one still has to be read.
 *
 * The code comes from the name in the calendar, not from the date: a corrected date changes the event, and whoever
 * pressed "Interested" stays on it. A new name is a new event.
 *
 * VOTES ARE NOT IN THE LIST, on purpose. They open the moment they are posted, and Discord takes only a start in the
 * future. They can be closed early, cancelled or given more days, so the list would have a second source. And they are
 * announced already: in the daily reset, in the last call, and by the post itself.
 */

const { createHash } = require('crypto');
const { EVENTS, parseDay, dayLabel, longDayLabel, sentence } = require('./event-calendar');

const DAY_MS = 24 * 60 * 60 * 1000;

const CONFIG = Object.freeze({
    /** An event is put in the list this many days before it starts. */
    daysAhead: 14,

    /** Discord asks where it takes place. */
    place: 'In the game',

    /**
     * One picture on top of every event: the name of a PNG or JPG in assets/, 800 x 320 or larger in that shape.
     * null: no picture. Give it a new file name when you change it, because the name is what the bot compares.
     */
    cover: null,
});

/** Discord's own limits. The number of events counts those of people too, and only the ones that are not over. */
const LIMITS = Object.freeze({ name: 100, description: 1000, place: 100, events: 100 });

/** Discord's numbers for how far an event is. Cancelled and completed ones are over. */
const STATUS = Object.freeze({ scheduled: 1, active: 2 });
const EXTERNAL = 3;
const SERVER_ONLY = 2;

/** So close to its start an event is not made any more: the request could arrive after it. */
const TOO_LATE_MS = 60 * 1000;

const short = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

// ── One entry of the calendar as an event ───────────────────────────────────

/**
 * "Guild Expedition sign-up" → "guild-expedition-sign-up". Every round of a weekly entry has the same one.
 * A name with letters that do not fit in there, such as 龍, also gets a short hash: without it all of them had the same code.
 */
function codeOf(entry) {
    const name = short(entry.name, LIMITS.name).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
    const code = name.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (code && !/[\p{L}\p{N}]/u.test(name.replace(/[a-z0-9]/g, ''))) return code;
    return `${code && `${code}-`}${createHash('sha256').update(name).digest('hex').slice(0, 8)}`;
}

/** The code in the last line of an event's text, or null when we did not write it. */
function markOf(description) {
    const last = String(description || '').trim().split('\n').at(-1);
    const found = /^Made by XY Elder · code ([a-z0-9-]+)$/.exec(last.trim());
    return found ? found[1] : null;
}

/**
 * Start and end as timestamps, or null for a mistyped date. The days are UTC days: it starts at midnight UTC, and it
 * ends at the midnight that closes its last day. Without a printed end that is the first day.
 */
function timesOf(entry) {
    const first = parseDay(entry.start);
    const last = entry.end === null ? first : parseDay(entry.end);
    if (first === null || last === null || last < first) return null;
    return { start: first * DAY_MS, end: (last + 1) * DAY_MS };
}

/** What the text says about the end. Members see an end on Discord's card either way, so this has to be clear. */
function endLine(entry) {
    if (entry.end !== null) return `The last day is ${longDayLabel(parseDay(entry.end))} (UTC, the game's clock). Do not wait for the last hour.`;
    const firstDayOnly = 'Here you see only its first day.';
    if (entry.told === 'always') return `This change stays. ${firstDayOnly}`;
    return entry.lasts ? `${entry.lasts} ${firstDayOnly}` : `The game does not say when it ends. ${firstDayOnly} It can go on after that.`;
}

function describe(entry) {
    const name = short(entry.name, LIMITS.name);
    const rest = [
        endLine(entry),
        `Want to know more? Ask XY Elder in #arch-ai: “Tell me about ${name}”\nPress “Interested” and Discord tells you when it starts.`,
        `Made by XY Elder · code ${codeOf(entry)}`,
    ].join('\n\n');
    // Only the reason is ever shortened: without the last line the event could not be found again.
    return `${short(sentence(entry.why), LIMITS.description - rest.length - 2)}\n\n${rest}`;
}

/**
 * The events the list should have, each as { code, name, description, place, start, end, endKnown, weekly, later }, the
 * next one first. Of entries with the same name only the first that is not over: a weekly one is in the list once, not
 * twelve times. The rounds after it are in `later`, for when that one cannot be put in the list any more.
 */
function wanted(now, events = EVENTS, cfg = CONFIG) {
    const rounds = new Map();
    for (const entry of events) {
        const times = timesOf(entry);
        if (!times || times.end <= now) continue;
        const code = codeOf(entry);
        const card = { code, name: short(entry.name, LIMITS.name), description: describe(entry), place: cfg.place, ...times, endKnown: entry.end !== null, weekly: Boolean(entry.round) };
        rounds.set(code, [...(rounds.get(code) || []), card]);
    }
    const nextFirst = (a, b) => a.start - b.start || a.name.localeCompare(b.name);
    return [...rounds.values()].map((cards) => { const [card, ...later] = cards.sort(nextFirst); return { ...card, later }; }).sort(nextFirst);
}

// ── As Discord writes it ────────────────────────────────────────────────────

const iso = (ms) => new Date(ms).toISOString();
/** What each field of ours is called at Discord, and how to read it back from an event. */
const FIELDS = {
    name: { write: (v) => ({ name: v }), read: (e) => e.name },
    description: { write: (v) => ({ description: v }), read: (e) => String(e.description || '').replace(/\r\n/g, '\n').trim() },
    place: { write: (v) => ({ entity_metadata: { location: v } }), read: (e) => (e.entity_metadata ? e.entity_metadata.location : null) },
    start: { write: (v) => ({ scheduled_start_time: iso(v) }), read: (e) => Date.parse(e.scheduled_start_time) },
    end: { write: (v) => ({ scheduled_end_time: iso(v) }), read: (e) => Date.parse(e.scheduled_end_time) },
};
/** The body of a request with only these fields. Discord refuses some fields of a running event, so unchanged ones stay out. The picture is a file, and the desk adds it. */
const bodyWith = (card, fields) => Object.assign({}, ...fields.filter((f) => f !== 'cover').map((f) => FIELDS[f].write(card[f])));
/** The body of the request that makes an event. */
const newBody = (card) => ({ ...bodyWith(card, Object.keys(FIELDS)), entity_type: EXTERNAL, privacy_level: SERVER_ONLY });

// ── What to do ──────────────────────────────────────────────────────────────

/** Our events in `list` that are not over, the oldest first. `made` is { code: { id, start } } from our state. */
function ownEvents({ list, made, botId, now }) {
    const ids = new Set(Object.values(made).map((m) => m.id));
    return list
        .filter((e) => e.entity_type === EXTERNAL && (ids.has(e.id) || (botId && e.creator_id === botId && markOf(e.description))))
        .filter((e) => Object.values(STATUS).includes(e.status) && FIELDS.end.read(e) > now)
        .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
}

/**
 * Compare the calendar with Discord. Pure: `list` is what Discord sent for our server.
 *
 *   make       [card]                         missing, and it starts within the next `daysAhead` days
 *   change     [{ card, event, fields }]
 *   remove     [{ event, why, copy }]         ours, and the calendar does not have it like that any more, or a second copy
 *   keep       [{ card, event }]              as it should be
 *   late       [card]                         has begun and is not in the list: Discord takes no start in the past. Of a weekly
 *                                             one the next round takes its place at once
 *   takenDown  [card]                         we made it and somebody removed it. It stays away
 *   noRoom     [card]                         the list of the server is full
 */
function plan({ now, list, made, botId, events = EVENTS, cfg = CONFIG }) {
    const result = { make: [], change: [], remove: [], keep: [], late: [], takenDown: [], noRoom: [] };
    const codeOfId = new Map(Object.entries(made).map(([code, m]) => [m.id, code]));
    const ours = new Map();
    for (const event of ownEvents({ list, made, botId, now })) {
        const code = codeOfId.get(event.id) || markOf(event.description);
        ours.set(code, [...(ours.get(code) || []), event]);
    }

    for (const { later, ...first } of wanted(now, events, cfg)) {
        const { code } = first, known = made[code], found = ours.get(code) || [];
        ours.delete(code);
        // Discord changes only the start of an event that has not begun, and only to a time in the future. Of two copies the
        // older one stays, whichever of them we remember: two bots that clean up at the same moment then keep the same one.
        const eventFor = (c) => found.find((e) => FIELDS.start.read(e) === c.start || (e.status === STATUS.active) === (c.start <= now));
        const rounds = [first, ...later];
        while (rounds.length && !eventFor(rounds[0]) && rounds[0].start <= now + TOO_LATE_MS) result.late.push(rounds.shift());
        const [card] = rounds, event = card && eventFor(card);
        for (const e of found) if (e !== event) result.remove.push({ event: e, why: event ? 'it was in the list twice' : 'the calendar has another day now', copy: Boolean(event) });

        if (event) {
            const active = event.status === STATUS.active;
            const fields = Object.keys(FIELDS).filter((f) => !(f === 'start' && active) && FIELDS[f].read(event) !== card[f]);
            if (cfg.cover !== null && (!known || known.cover !== cfg.cover)) fields.push('cover');
            result[fields.length ? 'change' : 'keep'].push({ card, event, ...(fields.length ? { fields } : {}) });
        } else if (card && card.start <= now + cfg.daysAhead * DAY_MS) {
            result[!found.length && known && known.start === card.start ? 'takenDown' : 'make'].push(card);
        }
    }
    for (const event of [...ours.values()].flat()) result.remove.push({ event, why: 'the calendar does not have it any more', copy: false });

    const room = Math.max(0, LIMITS.events - list.filter((e) => Object.values(STATUS).includes(e.status)).length + result.remove.length);
    result.noRoom = result.make.splice(room);
    return result;
}

// ── What it says ────────────────────────────────────────────────────────────

const COLOR = 0x5865f2;
const stamp = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;
/** "26 December, 00:00 UTC", and the same moment in the reader's own time. Both, so that a wrong hour is seen. */
const when = (ms) => `${dayLabel(Math.floor(ms / DAY_MS))}, ${iso(ms).slice(11, 16)} UTC (${stamp(ms, 'f')} for you)`;
const lastDay = (card) => (card.endKnown ? `last day ${dayLabel(card.end / DAY_MS - 1)}` : 'end not announced');
const linkTo = (event) => `https://discord.com/events/${event.guild_id}/${event.id}`;
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const names = (cards) => cards.map((c) => c.name).join(', ');
/** The same, with `words` behind a weekly one: only that round is meant. */
const namesOfRounds = (cards, words) => cards.map((c) => (c.weekly ? `${c.name} (${words})` : c.name)).join(', ');
const WORD_OF = { name: 'the name', description: 'the text', place: 'the place', cover: 'the picture', end: 'the end' };

const changed = ({ card, event, fields }) => fields.map((f) => (f === 'start' ? `the start, from ${when(FIELDS.start.read(event))} to ${when(card.start)}` : WORD_OF[f])).join(', ');

/** Discord refuses an embed over 4,096 characters. Whole lines only, and it says how many are missing. */
function fit(lines, max = 3900) {
    const shown = [];
    let used = 0;
    for (const line of lines) {
        if (used + line.length + 1 > max) return [...shown, `… and ${many(lines.length - shown.length, 'more line')}.`].join('\n');
        shown.push(line);
        used += line.length + 1;
    }
    return shown.join('\n');
}

/** The events of a plan that `!events preview <number>` can show in full. */
const numbered = (p) => [...p.make, ...p.change.map((c) => c.card), ...p.keep.map((k) => k.card)];

const NOTHING_CHANGED = 'Preview. Nothing in the event list was changed.';

const text = {
    usage: () => 'I know these: `!events` (what is in the list), `!events preview`, `!events preview 1` (one of them in full), `!events on`, `!events off`, `!events off clear`.',

    noRight: () => '❌ I am not allowed to make events. Give my role the right **Create Events** (Server Settings, Roles), then type `!events on` again. Nothing was changed.',

    on: (p) => {
        const work = [
            p.make.length && `make ${many(p.make.length, 'event')} (${short(names(p.make), 1000)})`,
            p.change.length && `change ${p.change.length}`,
            p.remove.length && `remove ${p.remove.length}`,
        ].filter(Boolean).join(', ');
        return `✅ The event list is **on**. ${work ? `I am going to ${work}. #debug-logs says when that is done.` : 'Nothing has to be done right now.'}\nI compare it with the game calendar once a day and after every start. \`!events\` shows the list, \`!events off\` stops it, \`!events off clear\` also takes my events away.`;
    },
    off: () => '⏸️ The event list is **off**. The events that are in it stay, and nobody looks after them now. `!events off clear` takes mine away.',
    /** The answer to an `!events on` that was still waiting for Discord when `!events off` was typed. */
    overtaken: () => '⏸️ You typed `!events off` after this `!events on`, so this one changed nothing.',
    clearing: () => '🗑️ The event list is **off**, and I now take my own events away. Events made by people stay. #debug-logs says when it is done.',

    /** The line for #debug-logs, or null when nothing was done. */
    done: ({ made, found, changed: edited, removed }) => {
        const parts = [made.length && `made ${made.join(', ')}`, found.length && `found again ${found.join(', ')}`, edited.length && `changed ${edited.join(', ')}`, removed.length && `removed ${removed.join(', ')}`].filter(Boolean);
        return parts.length ? `📅 **Event list**: ${parts.join(' · ')}` : null;
    },
    failed: (why) => `❌ **Event list** did not go through and is retried until it does: ${why}`,
    /** What goes wrong with one event does not stop the others, so the line says which ones. */
    refused: (some) => `Discord refused ${some.map(({ name, why }) => `${name} (${short(why, 200)})`).join(', ')}`,
    fine: () => '✅ **Event list**: it went through now.',
    cleared: (n) => `📅 **Event list**: it is off, and ${n ? `${many(n, 'event')} of mine ${n === 1 ? 'is' : 'are'} removed` : 'there was nothing of mine to remove'}.`,
    noRoom: (cards) => `⚠️ **Event list**: Discord allows ${LIMITS.events} events in one server and the list is full. Not made: ${names(cards)}. Somebody has to remove old ones.`,

    /** `!events` */
    status({ list, made, botId, now, enabledAt, clearing, allowed }) {
        const own = ownEvents({ list, made, botId, now });
        const others = list.filter((e) => !own.includes(e) && !(FIELDS.end.read(e) <= now)).length;
        const lines = own.sort((a, b) => FIELDS.start.read(a) - FIELDS.start.read(b)).map((e) => {
            const interested = typeof e.user_count === 'number' ? ` · ${e.user_count} interested` : '';
            return `• [${e.name}](${linkTo(e)}) · ${e.status === STATUS.active ? 'has started' : `starts ${when(FIELDS.start.read(e))}`}${interested}`;
        });
        const state = clearing ? '🗑️ **Off.** I am taking my events away.' : enabledAt ? '✅ **On.** I compare it with the game calendar once a day and after every start.' : '⏸️ **Off.** `!events preview` shows what I would do, `!events on` does it.';
        return { embeds: [{
            title: '📅 The game events in the event list',
            description: fit([
                state,
                ...(allowed ? [] : ['⚠️ I am not allowed to make events: my role needs the right **Create Events**.']),
                '',
                lines.length ? `**Made by me: ${lines.length}**` : 'None of the events in the list is mine.',
                ...lines,
                ...(others > 0 ? ['', `${many(others, 'other event')} in the list. I never touch ${others === 1 ? 'that one' : 'those'}.`] : []),
            ]),
            color: COLOR,
        }] };
    },

    /** `!events preview` */
    preview(p, { enabledAt, allowed }) {
        const numberOf = new Map(numbered(p).map((card, i) => [card, i + 1]));
        const line = (card, more) => `**${numberOf.get(card)}** · ${card.name} · ${more}`;
        const part = (title, lines) => (lines.length ? ['', `**${title}**`, ...lines] : []);
        return { embeds: [{
            title: '👀 Preview of the event list',
            description: fit([
                `Nothing is made or changed. The event list is ${enabledAt ? '**on**' : '**off**, `!events on` turns it on'}.`,
                ...(allowed ? [] : ['⚠️ I am not allowed to make events: my role needs the right **Create Events**.']),
                ...(numberOf.size ? ['`!events preview 1` shows number 1 in full.'] : []),
                ...part(`➕ I would make ${p.make.length}`, p.make.map((c) => line(c, `starts ${when(c.start)} · ${lastDay(c)}`))),
                ...(p.make.length ? ['Discord can show every new event as news to members who have not muted new events.'] : []),
                ...part(`✏️ I would change ${p.change.length}`, p.change.map((c) => line(c.card, changed(c)))),
                ...part(`🗑️ I would remove ${p.remove.length}`, p.remove.map((r) => `• ${r.event.name}, because ${r.why}`)),
                ...part(`✅ Stays as it is: ${p.keep.length}`, p.keep.map((k) => line(k.card, `starts ${when(k.card.start)} · ${lastDay(k.card)}`))),
                ...part('🙈 Somebody removed these, so they stay away', p.takenDown.length ? [`${namesOfRounds(p.takenDown, 'only this round')}. \`!events on\` brings them back.`] : []),
                ...part('⏭️ Already started, and Discord takes no start in the past', p.late.length ? [namesOfRounds(p.late, 'this round')] : []),
                ...part('⚠️ No room: Discord allows 100 events', p.noRoom.length ? [names(p.noRoom)] : []),
                ...(numberOf.size + p.remove.length + p.takenDown.length + p.late.length + p.noRoom.length ? [] : ['', 'The calendar has nothing for the list right now.']),
            ]),
            color: COLOR,
        }] };
    },

    /** `!events preview <number>`: the words and times of one event, close to how Discord shows it. */
    card: (card) => ({ embeds: [{
        title: card.name,
        description: card.description,
        fields: [
            { name: 'Starts', value: when(card.start), inline: true },
            { name: card.endKnown ? 'Ends' : 'Gone from the list', value: when(card.end), inline: true },
            { name: 'Where', value: card.place, inline: true },
        ],
        color: COLOR,
        footer: { text: NOTHING_CHANGED },
    }] }),
    noSuchNumber: (n) => (n ? `There are only numbers 1 to ${n}. \`!events preview\` shows them.` : 'There is nothing to show right now. `!events preview` says why.'),
};

module.exports = { CONFIG, LIMITS, STATUS, TOO_LATE_MS, codeOf, markOf, timesOf, describe, wanted, bodyWith, newBody, ownEvents, plan, numbered, fit, text };
