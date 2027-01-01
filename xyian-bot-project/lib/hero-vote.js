'use strict';

// ── Hero vote ───────────────────────────────────────────────────────────────
// Every three months one post where members vote for the best PvP and the best PvE
// hero, and a ranking when it closes. The heroes and the timing are in
// lib/hero-vote-config.js, the post and the picks in lib/hero-ballot.js.
//
// The round of January 2027 was two of Discord's own polls. Such a round has `polls`
// where a new one has `ballots`; it is read and closed here, and never posted again.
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

const fs = require('fs');
const path = require('path');
const { dayKey, HOUR_MS } = require('./schedule');
const B = require('./hero-ballot');
const CONFIG = require('./hero-vote-config');

const DAY_MS = 24 * HOUR_MS;
const MEDALS = ['🥇', '🥈', '🥉'];
const COLOR = 0x9b59b6;

/** Places in the ranking of one part. Members can type any number of heroes, and an embed holds 4,096 characters. */
const MOST_PLACES = 10;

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
    if (cfg.every === 'week') return new Date(`${day}T12:00:00Z`).getUTCDay() === 1;
    return (cfg.every === 'quarter' ? /-(?:01|04|07|10)-01$/ : /-01$/).test(day);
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

/** Votes to places: most votes first, equal votes share a place and the next one is skipped (1, 2, 2, 4). No votes, no place. */
function rank(rows) {
    const sorted = [...rows].sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
    return sorted.map((r) => ({ ...r, place: r.votes ? 1 + sorted.filter((o) => o.votes > r.votes).length : null }));
}

/** The newest earlier ranking of this part, or null. Votes that were cancelled or too small are skipped. */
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

const votes = (n) => `${n} vote${n === 1 ? '' : 's'}`;

function resultSection(poll, result, before, cfg) {
    const title = `**${B.nameOf(poll)}: best hero**`;
    if (!result) return `${title}\nNo result: the post was removed.`;
    const { rows, total, ranked, hidden } = result;
    if (!ranked) return `${title} · ${votes(total)}\nNot enough votes for a ranking. It takes at least ${cfg.minVotes}.`;
    const placed = rows.filter((r) => r.place), none = rows.filter((r) => !r.place).map((r) => r.name);
    // The place is bold because Discord turns lines starting with "4. " into a list and counts on by itself: 4, 5, 6 for a tie.
    const lines = placed.slice(0, MOST_PLACES).map((r) => {
        const tie = rows.some((o) => o !== r && o.place === r.place) ? ' (tie)' : '';
        return `${MEDALS[r.place - 1] || `**${r.place}.**`} **${r.name}**${r.rarity ? ` (${r.rarity})` : ''}: ${votes(r.votes)}${tie}${change(r, before)}`;
    });
    return [
        `${title} · ${votes(total)}${before ? ` · compared with ${before.label}` : ''}`,
        ...lines,
        ...(placed.length > MOST_PLACES ? [`and ${placed.length - MOST_PLACES} more`] : []),
        ...(none.length ? [`No votes: ${none.join(', ')}`] : []),
        ...(hidden ? [`Taken off by an official: ${votes(hidden)}`] : []),
    ].join('\n');
}

const resultTitle = ({ label, test }) => `🗳️ Hero vote results${test ? ' (test)' : ''}: ${label}`;

/** `earlier` is every round before this one, for the change since the last vote. */
function resultEmbed(round, earlier, cfg) {
    const sections = cfg.polls.filter((p) => p.id in round.results).map((p) => resultSection(p, round.results[p.id], previous(earlier, p.id), cfg));
    return {
        title: resultTitle(round),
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

const NEEDS = { on: 'owner', off: 'owner', preview: 'admin', test: 'admin', start: 'admin', cancel: 'admin', hide: 'admin' };

/** A picture from scripts/make-hero-vote-pictures.js, or null when there is none for these heroes. */
function fromAssets(name) {
    try { return fs.readFileSync(path.join(__dirname, '..', 'assets', 'hero-vote', name)); } catch { return null; }
}

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {string} deps.channelId      where the post and the ranking go
 * @param {string} deps.testChannelId  the only place for `preview` and `test`
 * @param {object} deps.state          as loaded: { enabledAt, open, trial, past }. `trial`: the open vote of `!herovote test`
 * @param {(state: object) => boolean} deps.save
 * @param {(text: string) => Promise<*>} deps.report   one line to #debug-logs
 * @param {(name: string) => Buffer|null} [deps.picture]
 * @param {object} [deps.pings]        who gets a ping, see lib/ping-roles-desk.js
 */
function createHeroVote({ client, channelId, testChannelId, state, save, report, picture = fromAssets, pings = null, now = Date.now, cfg = CONFIG }) {
    if (!state || typeof state !== 'object') state = {};
    state.enabledAt ||= null;
    state.open ||= null;
    state.trial ||= null;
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
     * `payload` is called just before the send, and not when the message is there already.
     */
    async function postOnce(round, slot, { payload, nonce, match }) {
        const found = slot.triedAt ? await findSent(round, slot.triedAt, match) : null;
        if (!found) {
            slot.triedAt = now();
            mustSave();
        }
        const message = found || await send(round, await payload(), nonce);
        slot.messageId = message.id;
        return message;
    }

    const labelOf = (period) => periodLabel(period, cfg);
    const linkTo = (round, slot) => `https://discord.com/channels/${round.guildId}/${round.channelId}/${slot.messageId}`;
    /** The two polls of an old round, or the one post of a new one. */
    const slots = (round) => (round.polls ? cfg.polls.map((poll) => ({ poll, slot: round.polls[poll.id] })).filter((s) => s.slot) : [{ slot: round.post }]);
    const isPosted = (round) => slots(round).every(({ slot }) => slot.messageId);
    const closesAt = (round) => (round.polls ? Math.max(...slots(round).map(({ slot }) => slot.closesAt || 0)) : round.closesAt);
    const nameOf = (round) => `🗳️ **Hero vote${round.test ? ' (test)' : ''}**`;
    const placeOf = (round) => (round.test ? 'trial' : 'open');
    const lengthOf = (round) => (round.test ? cfg.testHours * HOUR_MS : cfg.openDays * DAY_MS);

    const newRound = ({ period, at }, more) => {
        const heroes = Object.fromEntries(cfg.polls.map((p) => [p.id, B.ballot(p, cfg)]));
        // The rarities stand here too, for the heroes that are typed: the list in the config can change while the vote is open.
        const round = { id: at, period, label: labelOf(period), startedAt: now(), heroes, rarities: cfg.heroes, ballots: {}, counter: 0, post: {}, result: {}, ...more };
        return { ...round, closesAt: now() + lengthOf(round) };
    };
    /** The pictures of a round, or none at all when one is missing: one part with a picture and one without would look broken. */
    function picturesOf(round) {
        const files = cfg.polls.map((p) => { const name = B.pictureName(p, round.heroes[p.id]); return { name, attachment: picture(name) }; });
        const missing = files.filter((f) => !f.attachment).map((f) => f.name);
        return { files: missing.length ? [] : files, missing };
    }

    async function openRound(start, { test = false } = {}) {
        const at = test ? testChannelId : channelId, channel = await client.channels.fetch(at);
        const round = newRound(start, { guildId: channel.guildId, channelId: at, ...(test ? { test } : {}) });   // a vote stays in the channel it began in
        state[placeOf(round)] = round;
        await postRound(round);
    }

    async function postRound(round) {
        const { files, missing } = picturesOf(round);
        await postOnce(round, round.post, {
            async payload() {
                const bell = pings && !round.test ? await pings.bell('vote') : null;
                // Seven days from the post, also when Discord was down for a while first.
                Object.assign(round, { closesAt: now() + lengthOf(round), pictures: !missing.length, ...(bell ? { bell: bell.saved } : {}) });
                mustSave();
                return { ...render(round, 'open'), ...(files.length ? { files } : {}), ...(bell ? { allowedMentions: bell.allowedMentions } : {}) };
            },
            nonce: `hv-${B.keyOf(round)}-post`,
            match: (m) => B.isPostOf(m, round),
        });
        mustSave();
        if (round.counter) touch(round);                                        // somebody was faster than Discord's answer
        await report(`${nameOf(round)} — ${round.label} is open in <#${round.channelId}> until ${stamp(closesAt(round), 'F')}`);
        if (missing.length) await report(`⚠️ ${nameOf(round)} went out without pictures. Missing in assets/hero-vote: ${missing.join(', ')}`);
    }

    // ── Keeping the post up to date ─────────────────────────────────────────

    const render = (round, look) => B.render(round, { state: look, cfg, pictures: round.pictures });

    async function editPost(round, look) {
        const channel = await client.channels.fetch(round.channelId);
        const edit = () => channel.messages.edit(round.post.messageId, render(round, look));
        try { await edit(); } catch (e) {
            // Discord finds every edit wrong once a picture is gone from the post, and then the vote could never close.
            if (!round.pictures || e.status !== 400) throw e;
            console.error(`⚠️  Hero vote: once more without its pictures: ${e.message}`);
            round.pictures = false;
            mustSave();
            await edit();
        }
    }

    /** Votes whose post does not show the newest picks. After a restart nobody knows, so then it is drawn once. */
    const stale = new Set([state.open, state.trial].filter((r) => r && r.post && r.post.messageId).map((r) => r.id));
    const drawing = new Set();

    /** Draw the post again. One edit at a time: what comes in meanwhile is all in the next one. What fails is left for the timer. Never throws. */
    async function redraw(round) {
        if (drawing.has(round.id)) return;
        drawing.add(round.id);
        try {
            while (stale.has(round.id) && state[placeOf(round)] === round && round.post.messageId && now() < round.closesAt) {
                stale.delete(round.id);
                try { await editPost(round, 'open'); } catch (e) {
                    stale.add(round.id);
                    console.error(`⚠️  Hero vote: could not draw the post again, the timer does it: ${e.message}`);
                    return;
                }
            }
        } finally { drawing.delete(round.id); }
    }
    const touch = (round) => { stale.add(round.id); redraw(round); };

    /** Change a round that is open, in place: a post on its way holds on to it. False, and nothing has changed, when it cannot be saved. */
    function update(round, next) {
        const before = { ...round };
        Object.assign(round, next);
        if (save(state)) return true;
        Object.assign(round, before);
        return false;
    }

    // ── Votes ───────────────────────────────────────────────────────────────

    function vote(round, poll, pick, userId) {
        const done = B.cast(round, { userId, poll: poll.id, now: now(), ...pick }, cfg);
        if (!done.ok) return B.say[done.reason](poll);
        if (!update(round, { ballots: done.round.ballots, counter: done.round.counter })) return B.say.notSaved();
        touch(round);
        return B.say.voted(round, poll, { ...done, userId }, cfg);
    }

    /** For every `interactionCreate` that starts with `hv:`. Never throws. */
    async function interaction(i) {
        try {
            const kind = i.isButton() ? 'button' : i.isModalSubmit() ? 'box' : null;
            const [, key, pollId, what] = /^hv:([a-z0-9]+):([a-z]+):(\d|other|idea)$/.exec(i.customId) || [];
            const poll = cfg.polls.find((p) => p.id === pollId);
            if (!kind || !poll || (what === 'idea') !== (kind === 'box')) return;
            const round = [state.open, state.trial].find((r) => r && !r.polls && B.keyOf(r) === key);
            const isOpen = round && now() < round.closesAt;
            if (isOpen && what === 'other') return await i.showModal(B.modal(round, poll, i.user.id));
            const content = !isOpen ? B.say.closed() : vote(round, poll, kind === 'box' ? { typed: i.fields.getTextInputValue('idea') } : { choice: Number(what) }, i.user.id);
            await i.reply({ content, flags: 64, allowedMentions: { parse: [] } });
        } catch (e) {
            console.error(`⚠️  Hero vote: could not answer a click: ${e.message}`);   // a vote that was saved still counts
        }
    }

    // ── The end ─────────────────────────────────────────────────────────────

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
        if (!round.test) state.past.push({ period, label: round.label, startedAt: round.startedAt, ...extra });
        state[placeOf(round)] = null;
        stale.delete(round.id);
        mustSave();
    }

    /** { pvp, pve }, undefined while Discord is still counting, or null when there is nothing left to have a result for. */
    async function readRound(round) {
        if (!round.polls) {
            try { await editPost(round, 'closed'); } catch (e) { if (isGone(e)) return null; throw e; }
            return Object.fromEntries(cfg.polls.filter((p) => round.heroes[p.id]).map((p) => {
                const { rows, total, hidden } = B.finalRows(round, p.id);
                return [p.id, { rows: rank(rows), total, ranked: total >= cfg.minVotes, ...(hidden ? { hidden } : {}) }];
            }));
        }
        const read = await Promise.all(slots(round).filter(({ slot }) => slot.messageId).map(async ({ poll, slot }) => [poll.id, await readPoll(round, slot)]));
        if (read.some(([, r]) => r === undefined)) return undefined;
        return read.every(([, r]) => r === null) ? null : Object.fromEntries(read);
    }

    async function closeRound(round) {
        const results = await readRound(round);
        if (results === undefined) return;
        if (!results) {
            archive(round, { cancelled: true });
            await report(`${nameOf(round)} — ${round.label} was removed, so there is no result.`);
            return;
        }
        round.results = results;
        const embed = resultEmbed(round, state.past, cfg);
        await postOnce(round, round.result, {
            payload: () => ({ embeds: [embed] }),
            nonce: `hv-${B.keyOf(round)}-result`,
            match: (m) => m.embeds.some((e) => e.title === embed.title),
        });
        archive(round, { closedAt: closesAt(round), results });
        await report(`${nameOf(round)} — ${round.label}: ranking posted in <#${round.channelId}>`);
    }

    async function stepRound(round) {
        const late = now() - round.startedAt > cfg.catchUpDays * DAY_MS;
        if (isPosted(round) || round.polls) {
            if (now() >= closesAt(round)) await closeRound(round);
            else if (stale.has(round.id)) await redraw(round);
        } else if (late) {
            archive(round, { cancelled: true });
            await report(`⚠️ ${nameOf(round)} — ${round.label} could not be posted for ${cfg.catchUpDays} days and is skipped.`);
        } else if (round.test || state.enabledAt) await postRound(round);
    }

    async function step() {
        for (const round of [state.open, state.trial]) if (round) await stepRound(round);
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
            const links = state.open.polls ? open.map(({ poll, slot }) => `• [${B.nameOf(poll)}](${linkTo(state.open, slot)})`).join('\n') : open.map(({ slot }) => `[Go to the vote](${linkTo(state.open, slot)})`).join('');
            const description = !open.length ? `Being posted in <#${state.open.channelId}>. Look again in a few minutes.`
                : now() >= closesAt(state.open) ? `Closed. The ranking is on its way to <#${state.open.channelId}>.`
                    : `Open now, closes ${stamp(closesAt(state.open), 'R')}. Pick one hero for ${cfg.polls.map(B.nameOf).join(' and one for ')}:\n${links}\n\nThe ranking is posted in <#${state.open.channelId}> when it closes.`;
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
            return `✅ The hero vote is **on**. The next one goes out ${stamp(nextStart(state, now(), cfg).at, 'F')} in <#${channelId}>: one post for ${cfg.polls.map((p) => p.label).join(' and ')}, open for ${cfg.openDays} days. Nothing is posted before that.\n\`!herovote preview\` shows it, \`!herovote start\` posts it now, \`!herovote off\` turns it off.`;
        },
        off() {
            state.enabledAt = null;
            if (state.open && !isPosted(state.open)) archive(state.open, { cancelled: true });   // still trying to post: stop
            mustSave();
            return `⏸️ The hero vote is **off**. No new votes go out.${state.open ? ` The ${state.open.label} vote stays open and its ranking is still posted. \`!herovote cancel\` removes it.` : ''}`;
        },
        preview() {
            const { period, at } = nextStart(state, now(), cfg), round = newRound({ period, at }), { files, missing } = picturesOf(round);
            const note = `👀 Preview, nothing is posted. The vote is ${state.enabledAt ? `on, the next one goes out ${stamp(at, 'F')}` : 'off, the owner turns it on with `!herovote on`'}. Channel: <#${channelId}>.${missing.length ? ` Missing pictures: ${missing.join(', ')}` : ''}`;
            return { ...B.render(round, { state: 'preview', cfg, note, pictures: !missing.length }), ...(files.length ? { files } : {}) };
        },
        async test() {
            if (state.trial && isPosted(state.trial)) {
                state.trial.closesAt = Math.min(state.trial.closesAt, now());
                await closeRound(state.trial);
                return '🧪 The test is closed. `!herovote test` opens a new one.';
            }
            if (state.trial) archive(state.trial, { cancelled: true });           // one that could not be posted
            await openRound({ period: nextStart(state, now(), cfg).period, at: now() }, { test: true });
            return `🧪 A test vote is open here for ${cfg.testHours === 1 ? 'an hour' : `${cfg.testHours} hours`}. \`!herovote test\` once more closes it and shows the result. It pings nobody and is in no history.`;
        },
        hide(userId) {
            if (!/^\d+$/.test(userId)) return 'Say whose: `!herovote hide <member id>`.';
            const changed = [state.open, state.trial].filter((r) => r && !r.polls).filter((round) => {
                const next = B.hide(round, userId);
                if (!next) return false;
                if (!update(round, { ballots: next.ballots })) throw new Error('could not save data/hero-vote.json');
                touch(round);
                return true;
            });
            return changed.length ? '🙈 What they typed is no longer on the post. Their vote still counts, and what they type next in this vote is not shown either.' : 'Nothing of theirs is on an open hero vote.';
        },
        async start() {
            if (!state.enabledAt) return '⏸️ The hero vote is off. The owner turns it on with `!herovote on`.';
            if (state.open) return `🗳️ The ${state.open.label} vote is not finished yet. \`!herovote\` shows it, \`!herovote cancel\` removes it.`;
            // Counts as the vote of the period it closes in, so one started on 28 December replaces the one of 1 January instead of running into it.
            // Between two votes it stands for itself and has the name of the month it closes in.
            const end = now() + cfg.openDays * DAY_MS, last = scheduled(end, -1, cfg);
            const period = isUsed(state, last.period) || now() - last.at > cfg.catchUpDays * DAY_MS ? dayKey(end) : last.period;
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

    const HERE_ONLY = ['preview', 'test'];
    const split = (argText) => {
        const [word, ...rest] = argText.trim().toLowerCase().split(/\s+/);
        return Object.hasOwn(NEEDS, word) && (word === 'hide' || !rest.length) ? { action: word, rest: rest.join(' ') } : { action: 'status' };
    };

    return {
        tick,
        interaction,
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
                const open = state.open && now() < closesAt(state.open) ? slots(state.open).filter(({ slot }) => slot.messageId) : [];
                const polls = !open.length ? [] : state.open.polls ? open.map(({ poll }) => poll.label) : cfg.polls.map((p) => p.label);
                return polls.length ? { closesAt: closesAt(state.open), channelId: state.open.channelId, polls } : null;
            } catch (e) {
                console.error(`⚠️  Hero vote: could not read data/hero-vote.json: ${e.message}`);
                return null;
            }
        },
        /** Who may run it: 'owner', 'admin' or null for everyone. */
        needs: (argText) => NEEDS[split(argText).action] || null,
        /** For `!forget`: what is kept, and a clean state in its place. False when that could not be saved, and then nothing has changed. */
        state: () => state,
        replace(next) {
            const before = { ...state };
            Object.assign(state, next);
            if (!save(state)) { Object.assign(state, before); return false; }
            // In place, like update().
            for (const key of ['open', 'trial']) if (before[key] && next[key] && before[key] !== next[key]) { state[key] = Object.assign(before[key], next[key]); if (!state[key].polls) touch(state[key]); }
            return true;
        },
        /** The reply to `!herovote <argText>`, typed in `at.channelId`. Check needs() first. Never throws. */
        async command(argText, at = {}) {
            const { action, rest } = split(argText);
            if (HERE_ONLY.includes(action) && at.channelId !== testChannelId) return `\`!herovote ${action}\` only works in <#${testChannelId}>, where no member sees it.`;
            try {
                return action === 'status' ? status() : await inTurn(() => actions[action](rest));
            } catch (e) {
                console.error(`❌ !herovote ${action} failed: ${e.message}`);
                return `❌ That did not work: ${e.message}. \`!herovote\` shows where the vote stands.`;
            }
        },
    };
}

module.exports = { createHeroVote, pacificTime, scheduled, periodLabel, dueStart, nextStart, rank, countVotes, resultEmbed, idAt };
