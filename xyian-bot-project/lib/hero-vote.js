'use strict';

// ── Hero vote ───────────────────────────────────────────────────────────────
// Discord polls for the best PvP and PvE hero, and a ranking when they close.
// The heroes and the timing are in lib/hero-vote-config.js.
//
// OFF until the owner types `!herovote on`. A lost or unreadable state file also
// means off, so a wiped volume makes the vote stop, never repeat.
//
// NEVER TWICE. Railway can stop the bot between a send and the save that records
// it. So every send is preceded by a saved "about to send" time (`triedAt`), and
// a retry first looks in the channel for that message. See postOnce().
//
// The result is what members think. It stays in data/hero-vote.json and must not
// be written to data/knowledge.json.

const { dayKey, HOUR_MS } = require('./schedule');
const CONFIG = require('./hero-vote-config');

const DAY_MS = 24 * HOUR_MS;
const RARITIES = ['Legendary', 'Epic', 'Rare'];
const MEDALS = ['🥇', '🥈', '🥉'];
const COLOR = 0x9b59b6;

/** Discord recounts a poll after it ends. Wait this long for the exact numbers, then use the ones it has. */
const RECOUNT_MS = HOUR_MS;

/** Discord's "Unknown Channel" and "Unknown Message": deleted, so asking again will not help. */
const isGone = (e) => e.code === 10003 || e.code === 10008;

// ── When ────────────────────────────────────────────────────────────────────

/** `hour` o'clock Pacific on `day`, as a timestamp. Pacific is UTC-8 or UTC-7. */
function pacificTime(day, hour) {
    const at = Date.parse(`${day}T00:00:00Z`) + (hour + 8) * HOUR_MS;
    const shown = Number(new Date(at).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }));
    return shown === hour ? at : at - HOUR_MS;
}

function shiftDay(day, by) {
    return new Date(Date.parse(`${day}T12:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10);
}

function isStartDay(day, cfg) {
    return cfg.every === 'week' ? new Date(`${day}T12:00:00Z`).getUTCDay() === 1 : day.endsWith('-01');
}

/** The last scheduled start up to `now` (step -1) or the first one after it (step 1): { period: 'YYYY-MM-DD', at }. */
function scheduled(now, step, cfg) {
    for (let day = dayKey(now); ; day = shiftDay(day, step)) {
        if (!isStartDay(day, cfg)) continue;
        const at = pacificTime(day, cfg.hour);
        if (step < 0 ? at <= now : at > now) return { period: day, at };
    }
}

/** "January 2027", or "week of January 4, 2027". */
function periodLabel(period, cfg) {
    const show = (o) => new Date(`${period}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', ...o });
    return cfg.every === 'week' ? `week of ${show({ day: 'numeric' })}` : show({});
}

const isUsed = (state, period) => state.past.some((r) => r.period === period) || Boolean(state.open && state.open.period === period);

/** The scheduled vote that should go out right now, or null. Starts from before the vote was turned on do not count. */
function dueStart(state, now, cfg) {
    if (!state.enabledAt || state.open) return null;
    const start = scheduled(now, -1, cfg);
    if (start.at < state.enabledAt || now - start.at > cfg.catchUpDays * DAY_MS) return null;
    return isUsed(state, start.period) ? null : start;
}

function nextStart(state, now, cfg) {
    let next = scheduled(now, 1, cfg);
    while (isUsed(state, next.period)) next = scheduled(next.at, 1, cfg);
    return next;
}

// ── What it says ────────────────────────────────────────────────────────────

/** The heroes of one poll, best rarity first and then by name, so the order favours nobody. */
function ballot(poll, cfg) {
    return poll.heroes
        .map((name) => ({ name, rarity: cfg.heroes[name] }))
        .sort((a, b) => RARITIES.indexOf(a.rarity) - RARITIES.indexOf(b.rarity) || a.name.localeCompare(b.name));
}

function question(poll, label, cfg) {
    return `${label[0].toUpperCase()}${label.slice(1)}: who is the best hero for ${poll.label}? Compare them all ${cfg.assume}.`;
}

function pollPayload(poll, label, heroes, cfg) {
    return {
        poll: {
            question: { text: question(poll, label, cfg) },
            answers: heroes.map((h) => ({ text: `${h.name} (${h.rarity})` })),
            duration: cfg.openDays * 24,
            allowMultiselect: false,
        },
    };
}

/** Votes to places: most votes first, equal votes share a place and the next one is skipped (1, 2, 2, 4). No votes, no place. */
function rank(rows) {
    const sorted = [...rows].sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
    return sorted.map((r) => ({ ...r, place: r.votes ? 1 + sorted.filter((o) => o.votes > r.votes).length : null }));
}

/** The newest earlier ranking of this poll, or null. Votes that were cancelled or too small are skipped. */
function previous(past, pollId) {
    const round = past.filter((r) => r.results && r.results[pollId] && r.results[pollId].ranked).at(-1);
    return round ? { label: round.label, rows: round.results[pollId].rows } : null;
}

function change(row, before) {
    if (!before) return '';
    const old = before.rows.find((r) => r.name === row.name);
    if (!old || !old.place) return ' · new in the ranking';
    if (old.place === row.place) return ' · same place';
    return old.place > row.place ? ` · up ${old.place - row.place}` : ` · down ${row.place - old.place}`;
}

/** Above the first poll of a vote: one ping for all of them. A poll can never be edited, so this stands there for good, and it never says that the vote is open. */
const announcement = (bell, label, cfg) => ({ content: `🗳️ **Hero vote: ${label}.** One pick ${cfg.polls.length > 1 ? 'in each poll' : 'each'}.\n${bell.pollLine}`, allowedMentions: bell.allowedMentions });

const votes = (n) => `${n} vote${n === 1 ? '' : 's'}`;

function resultSection(poll, result, before, cfg) {
    if (!result) return `**Best hero for ${poll.label}**\nNo result: the poll was removed.`;
    const { rows, total, ranked } = result;
    if (!ranked) return `**Best hero for ${poll.label}** · ${votes(total)}\nNot enough votes for a ranking. It takes at least ${cfg.minVotes}.`;
    // The place is bold because Discord turns lines starting with "4. " into a list and counts on by itself: 4, 5, 6 for a tie.
    const lines = rows.filter((r) => r.place).map((r) => {
        const tie = rows.some((o) => o !== r && o.place === r.place) ? ' (tie)' : '';
        return `${MEDALS[r.place - 1] || `**${r.place}.**`} **${r.name}** (${r.rarity}): ${votes(r.votes)}${tie}${change(r, before)}`;
    });
    const none = rows.filter((r) => !r.place).map((r) => r.name);
    return [
        `**Best hero for ${poll.label}** · ${votes(total)}${before ? ` · compared with ${before.label}` : ''}`,
        ...lines,
        ...(none.length ? [`No votes: ${none.join(', ')}`] : []),
    ].join('\n');
}

const resultTitle = (label) => `🗳️ Hero vote results: ${label}`;

/** `earlier` is every round before this one, for the change since the last vote. */
function resultEmbed(round, earlier, cfg) {
    const sections = cfg.polls.filter((p) => p.id in round.results).map((p) => resultSection(p, round.results[p.id], previous(earlier, p.id), cfg));
    return {
        title: resultTitle(round.label),
        description: `${sections.join('\n\n')}\n\nThis is what our members voted, not an official tier list. They were asked to compare all heroes ${cfg.assume}.`,
        color: COLOR,
        footer: { text: 'Type !herovote in #general to see the open vote or the last result' },
    };
}

/** Raw poll results from Discord to rows. An answer without votes is missing from the counts. */
function countVotes(heroes, results, cfg) {
    const counts = new Map(results.answer_counts.map((a) => [a.id, a.count]));
    const rows = rank(heroes.map((h, i) => ({ ...h, votes: counts.get(i + 1) || 0 })));   // answer ids start at 1, in the order sent
    const total = rows.reduce((n, r) => n + r.votes, 0);
    return { rows, total, ranked: total >= cfg.minVotes };
}

// ── Running it ──────────────────────────────────────────────────────────────

const stamp = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;

/** The id a message sent at `ms` would have, to ask Discord for what came after it. */
const idAt = (ms) => String(BigInt(Math.floor(ms) - 1420070400000) << 22n);

const NEEDS = { on: 'owner', off: 'owner', preview: 'admin', start: 'admin', cancel: 'admin' };

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {string} deps.channelId      where the polls and the ranking go
 * @param {object} deps.state          as loaded: { enabledAt, open, past }
 * @param {(state: object) => boolean} deps.save
 * @param {(text: string) => Promise<*>} deps.report   one line to #debug-logs
 * @param {object} [deps.pings]        who gets a ping, see lib/ping-roles-desk.js
 */
function createHeroVote({ client, channelId, state, save, report, pings = null, now = Date.now, cfg = CONFIG }) {
    if (!state || typeof state !== 'object') state = {};
    state.enabledAt ||= null;
    state.open ||= null;
    state.past ||= [];

    const mustSave = () => { if (!save(state)) throw new Error('could not save data/hero-vote.json'); };
    const send = async (round, payload, nonce) => (await client.channels.fetch(round.channelId)).send({ allowedMentions: { parse: [] }, ...payload, nonce, enforceNonce: true });

    /** Our own message matching `match`, sent since `since`. Raw REST, like readPoll(): the cached copy can hold old vote counts. */
    async function findSent(round, since, match) {
        const query = new URLSearchParams({ after: idAt(since - 60000), limit: '100' });
        const messages = await client.rest.get(`/channels/${round.channelId}/messages`, { query });
        return messages.find((m) => m.author.id === client.user.id && match(m)) || null;
    }

    /**
     * Send a message once, whatever happens in between. `slot` lives in the saved
     * state. The nonce also makes Discord itself refuse a repeat within minutes.
     */
    async function postOnce(round, slot, { payload, nonce, match }) {
        const found = slot.triedAt ? await findSent(round, slot.triedAt, match) : null;
        if (!found) {
            slot.triedAt = now();
            mustSave();
        }
        const message = found || await send(round, payload, nonce);
        slot.messageId = message.id;
        return message;
    }

    const labelOf = (period) => periodLabel(period, cfg);
    const linkTo = (round, slot) => `https://discord.com/channels/${round.guildId}/${round.channelId}/${slot.messageId}`;
    const slots = (round) => cfg.polls.map((poll) => ({ poll, slot: round.polls[poll.id] })).filter((s) => s.slot);
    const closesAt = (round) => Math.max(...slots(round).map(({ slot }) => slot.closesAt || 0));

    async function openRound({ period, at }) {
        const channel = await client.channels.fetch(channelId);
        state.open = {
            id: at, period, label: labelOf(period), startedAt: now(), guildId: channel.guildId, channelId,   // a vote stays in the channel it began in
            polls: Object.fromEntries(cfg.polls.map((p) => [p.id, { heroes: ballot(p, cfg) }])),
            result: {},
        };
        await postPolls(state.open);
    }

    async function postPolls(round) {
        for (const { poll, slot } of slots(round)) {
            if (slot.messageId) continue;
            const text = question(poll, round.label, cfg);
            const bell = pings && poll === cfg.polls[0] ? await pings.bell('vote') : null;
            const message = await postOnce(round, slot, {
                payload: { ...(bell && bell.pollLine ? announcement(bell, round.label, cfg) : {}), ...pollPayload(poll, round.label, slot.heroes, cfg) },
                nonce: `hv-${round.id.toString(36)}-${poll.id}`,
                match: (m) => m.poll && m.poll.question.text === text,
            });
            const expiry = message.poll && (message.poll.expiresTimestamp || Date.parse(message.poll.expiry));
            slot.closesAt = expiry || slot.triedAt + cfg.openDays * DAY_MS;
            mustSave();
        }
        await report(`🗳️ **Hero vote** — ${round.label} is open in <#${round.channelId}> until ${stamp(closesAt(round), 'F')}`);
    }

    /** The counts of one closed poll. null = the poll or its channel was deleted, undefined = Discord is still counting. */
    async function readPoll(round, slot) {
        let message;
        try {
            message = await client.rest.get(`/channels/${round.channelId}/messages/${slot.messageId}`);
        } catch (e) {
            if (isGone(e)) return null;
            throw e;
        }
        const results = message.poll && message.poll.results;
        if (!results) throw new Error(`Discord sent no results for poll ${slot.messageId}`);   // documented as "unknown", not "no votes"
        if (!results.is_finalized && now() < slot.closesAt + RECOUNT_MS) return undefined;
        return countVotes(slot.heroes, results, cfg);
    }

    function archive(round, extra) {
        // Cancelled before the scheduled vote it would have replaced: that one still goes out.
        const period = extra.cancelled && now() < pacificTime(round.period, cfg.hour) ? null : round.period;
        state.past.push({ period, label: round.label, startedAt: round.startedAt, ...extra });
        state.open = null;
        mustSave();
    }

    async function closeRound(round) {
        const read = await Promise.all(slots(round).filter(({ slot }) => slot.messageId).map(async ({ poll, slot }) => [poll.id, await readPoll(round, slot)]));
        if (read.some(([, r]) => r === undefined)) return;
        round.results = Object.fromEntries(read);
        if (read.every(([, r]) => r === null)) {
            archive(round, { cancelled: true });
            await report(`🗳️ **Hero vote** — ${round.label}: the polls were removed, so there is no result.`);
            return;
        }
        const embed = resultEmbed(round, state.past, cfg);
        await postOnce(round, round.result, {
            payload: { embeds: [embed] },
            nonce: `hv-${round.id.toString(36)}-result`,
            match: (m) => m.embeds.some((e) => e.title === embed.title),
        });
        archive(round, { closedAt: closesAt(round), results: round.results });
        await report(`🗳️ **Hero vote** — ${round.label}: ranking posted in <#${round.channelId}>`);
    }

    async function step() {
        const round = state.open;
        if (round) {
            const missing = slots(round).some(({ slot }) => !slot.messageId);
            const late = now() - round.startedAt > cfg.catchUpDays * DAY_MS;
            if (missing && !late && state.enabledAt) await postPolls(round);
            else if (missing && !closesAt(round)) {
                archive(round, { cancelled: true });
                await report(`⚠️ **Hero vote** — ${round.label} could not be posted for ${cfg.catchUpDays} days and is skipped.`);
            } else if (now() >= closesAt(round)) await closeRound(round);
        }
        const start = dueStart(state, now(), cfg);
        if (start) await openRound(start);
    }

    // A command and the timer must not post at the same moment, so they take turns.
    let turn = Promise.resolve();
    const inTurn = (fn) => { const run = turn.then(fn); turn = run.catch(() => {}); return run; };

    let failures = 0;
    let retryAt = 0;

    /** Call often: it costs nothing unless something is due. Never throws. After an error it waits 5 minutes, then longer, up to an hour. */
    const tick = () => inTurn(async () => {
        if (now() < retryAt) return;
        try {
            await step();
            failures = 0;
        } catch (e) {
            retryAt = now() + Math.min(60, 5 * 2 ** failures++) * 60000;
            console.error(`❌ Hero vote failed (will retry): ${e.message}`);
            if (failures === 1) await report(`❌ **Hero vote** did not go through and is retried until it does: ${e.message}`).catch(() => {});
        }
    });

    function status() {
        const next = state.enabledAt ? `starts ${stamp(nextStart(state, now(), cfg).at, 'F')}.` : null;
        if (state.open) {
            const open = slots(state.open).filter(({ slot }) => slot.messageId);
            const links = open.map(({ poll, slot }) => `• [Best hero for ${poll.label}](${linkTo(state.open, slot)})`).join('\n');
            const description = !open.length ? `Being posted in <#${state.open.channelId}>. Look again in a few minutes.`
                : now() >= closesAt(state.open) ? `Closed. The ranking is on its way to <#${state.open.channelId}>.`
                    : `Open now, closes ${stamp(closesAt(state.open), 'R')}. One pick in each poll:\n${links}\n\nThe ranking is posted in <#${state.open.channelId}> when it closes.`;
            return { embeds: [{ title: `🗳️ Hero vote: ${state.open.label}`, description, color: COLOR }] };
        }
        const last = state.past.findLastIndex((r) => r.results);
        if (last < 0) return { embeds: [{ title: '🗳️ Hero vote', description: `Members vote for the best PvP and the best PvE hero. There has been no vote yet.${next ? ` The first one ${next}` : ''}`, color: COLOR }] };
        const embed = resultEmbed(state.past[last], state.past.slice(0, last), cfg);
        return { embeds: [{ ...embed, description: `${embed.description}${next ? `\n\nThe next vote ${next}` : ''}` }] };
    }

    const actions = {
        on() {
            if (!state.enabledAt) { state.enabledAt = now(); mustSave(); }
            return `✅ The hero vote is **on**. The next one goes out ${stamp(nextStart(state, now(), cfg).at, 'F')} in <#${channelId}>: ${cfg.polls.length} polls, open for ${cfg.openDays} days. Nothing is posted before that.\n\`!herovote preview\` shows the text, \`!herovote start\` posts it now, \`!herovote off\` turns it off.`;
        },
        off() {
            state.enabledAt = null;
            if (state.open && !closesAt(state.open)) archive(state.open, { cancelled: true });   // still trying to post: stop
            mustSave();
            return `⏸️ The hero vote is **off**. No new votes go out.${state.open ? ` The ${state.open.label} vote stays open and its ranking is still posted. \`!herovote cancel\` removes it.` : ''}`;
        },
        preview() {
            const { period, at } = nextStart(state, now(), cfg);
            const text = cfg.polls.map((p) => `**${question(p, labelOf(period), cfg)}**\n${ballot(p, cfg).map((h) => `○ ${h.name} (${h.rarity})`).join('\n')}`).join('\n\n');
            return `👀 **Preview, nothing is posted.** The vote is ${state.enabledAt ? `**on**, next one ${stamp(at, 'F')}` : '**off**, the owner turns it on with `!herovote on`'}. Channel: <#${channelId}>, open for ${cfg.openDays} days.\n\n${text}`;
        },
        async start() {
            if (!state.enabledAt) return '⏸️ The hero vote is off. The owner turns it on with `!herovote on`.';
            if (state.open) return `🗳️ The ${state.open.label} vote is not finished yet. \`!herovote\` shows it, \`!herovote cancel\` removes it.`;
            // Counts as the vote of the period it closes in, so one started on 28 December replaces the one of 1 January instead of running into it.
            const { period } = scheduled(now() + cfg.openDays * DAY_MS, -1, cfg);
            await openRound({ period, at: now() });
            return `✅ The ${state.open.label} vote is open in <#${channelId}> until ${stamp(closesAt(state.open), 'F')}.`;
        },
        async cancel() {
            const round = state.open;
            if (!round) return 'There is no open hero vote.';
            const unlessGone = (e) => { if (!isGone(e)) throw e; };
            const channel = await client.channels.fetch(round.channelId).catch(unlessGone);
            for (const { slot } of slots(round)) {
                if (channel && slot.messageId) await channel.messages.delete(slot.messageId).catch(unlessGone);
            }
            archive(round, { cancelled: true });
            return `🗑️ The ${round.label} vote is removed, without a result.${state.enabledAt ? ` The next one goes out ${stamp(nextStart(state, now(), cfg).at, 'F')}.` : ''}`;
        },
    };

    const actionOf = (argText) => { const word = argText.trim().toLowerCase(); return Object.hasOwn(NEEDS, word) ? word : null; };

    return {
        tick,
        /** Resolves when it is not posting right now. Never rejects, and starts nothing. */
        idle: () => inTurn(() => {}),
        isOn: () => Boolean(state.enabledAt),
        /**
         * The vote members can take part in right now, for other posts to mention:
         * { closesAt, channelId, polls: ['PvP', 'PvE'] }, or null. Changes nothing and
         * never throws, so a broken state file cannot stop the daily reset.
         */
        openVote() {
            try {
                const polls = state.open ? slots(state.open).filter(({ slot }) => slot.messageId && now() < slot.closesAt).map(({ poll }) => poll.label) : [];
                return polls.length ? { closesAt: closesAt(state.open), channelId: state.open.channelId, polls } : null;
            } catch (e) {
                console.error(`⚠️  Hero vote: could not read data/hero-vote.json: ${e.message}`);
                return null;
            }
        },
        /** Who may run it: 'owner', 'admin' or null for everyone. */
        needs: (argText) => NEEDS[actionOf(argText)] || null,
        /** The reply to `!herovote <argText>`. Check needs() first. Never throws. */
        async command(argText) {
            const action = actionOf(argText) || 'status';
            try {
                return action === 'status' ? status() : await inTurn(actions[action]);
            } catch (e) {
                console.error(`❌ !herovote ${action} failed: ${e.message}`);
                return `❌ That did not work: ${e.message}. \`!herovote\` shows where the vote stands.`;
            }
        },
    };
}

module.exports = {
    createHeroVote, pacificTime, scheduled, periodLabel, dueStart, nextStart,
    ballot, question, announcement, pollPayload, rank, countVotes, resultEmbed, idAt,
};
