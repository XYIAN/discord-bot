'use strict';

// ── Hero vote: the post, the picks and the words ────────────────────────────
// One post with two parts, PvP and PvE. Each has a picture with our heroes, a
// button for each of them, and "Other…", where a member types a hero. Discord's own
// polls can show no pictures and take no typed answers.
//
// Pure: no Discord, no clock, no disk, and nothing changes its arguments.
// lib/hero-vote.js does the posting. The pattern is the one of lib/picture-vote.js.

const { onPost } = require('./ping-roles');
const { cleanIdea, asRead, asTyped, stamp } = require('./picture-vote');

const COMPONENTS_V2 = 1 << 15;
const NO_PINGS = { parse: [] };
const TYPE = { row: 1, button: 2, textInput: 4, text: 10, gallery: 12, separator: 14, container: 17, label: 18 };
const BUTTON = { grey: 2, green: 3, red: 4 };
const RARITIES = ['Legendary', 'Epic', 'Rare'];
/** The longest name there is now has 17 letters. */
const TYPED_MOST = 40;
/** Typed heroes on the post, for each part. The rest is counted. Discord allows 4,000 characters in one message. */
const TYPED_SHOWN = 6;
const BAR = 6;

/** What stands in the file in place of words that an official took off. */
const HIDDEN = '(taken off)';

const nameOf = (poll) => `${poll.emoji} ${poll.label}`;
const keyOf = (round) => round.id.toString(36);

/** The heroes of one part, best rarity first and then by name, so the order favors nobody. */
function ballot(poll, cfg) {
    return poll.heroes
        .map((name) => ({ name, rarity: cfg.heroes[name] }))
        .sort((a, b) => RARITIES.indexOf(a.rarity) - RARITIES.indexOf(b.rarity) || a.name.localeCompare(b.name));
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
/** The picture of a part. The heroes are in its name, so a list that changed can never go out with the old picture. */
const pictureName = (poll, heroes) => `${poll.id}-${heroes.map((h) => slug(h.name)).join('-')}.webp`;

const lettersOf = (s) => asRead(s).replace(/[^\p{L}\p{N}]/gu, '');
/** The hero somebody means, or null: "wukong", "WK" and "Wu Kong" are Wukong. */
function heroCalled(typed, cfg) {
    const wanted = lettersOf(typed);
    return Object.keys(cfg.heroes).find((name) => lettersOf(name) === wanted) || (Object.hasOwn(cfg.alsoCalled, wanted) ? cfg.alsoCalled[wanted] : null);
}

const ballotOf = (round, userId) => (Object.hasOwn(round.ballots, userId) ? round.ballots[userId] : {});

/**
 * One pick per person in each part: a new one takes the place of the old one. `choice`: the number of a button, or `typed`.
 * A typed hero that has a button counts for that button. Returns { ok, round, name, changed } or { ok: false, reason }.
 */
function cast(round, { userId, poll, choice, typed, now }, cfg) {
    const no = (reason) => ({ ok: false, reason });
    if (now >= round.closesAt) return no('closed');
    const heroes = round.heroes[poll];
    let pick;
    if (typed === undefined) {
        if (!heroes || !heroes[choice]) return no('unknown');
        pick = { hero: heroes[choice].name };
    } else {
        const text = cleanIdea(typed).slice(0, TYPED_MOST).trim();
        if (!heroes || !text) return no('empty');
        const hero = heroCalled(text, cfg);
        pick = !hero ? { typed: text } : heroes.some((h) => h.name === hero) ? { hero } : { hero, typed: hero };
    }
    const mine = ballotOf(round, userId), old = mine[poll], name = pick.hero || pick.typed;
    if (mine.hidden && pick.typed) pick = { typed: HIDDEN };
    if (old && old.hero === pick.hero && old.typed === pick.typed) return no('same');
    const n = (round.counter || 0) + 1;
    return {
        ok: true, name, changed: Boolean(old),
        round: { ...round, counter: n, ballots: { ...round.ballots, [userId]: { ...mine, [poll]: { ...pick, n } } } },
    };
}

/** An official takes off what somebody typed. Their picks still count, and nothing they type later in this vote is shown. */
function hide(round, userId) {
    const mine = ballotOf(round, userId);
    if (mine.hidden || !['pvp', 'pve'].some((id) => mine[id] && mine[id].typed)) return null;
    // The words go for good, not only from the post.
    const wiped = Object.fromEntries(Object.entries(mine).map(([id, pick]) => [id, pick.typed ? { ...pick, typed: HIDDEN } : pick]));
    return { ...round, ballots: { ...round.ballots, [userId]: { ...wiped, hidden: true } } };
}

const withoutMember = (round, userId) => (Object.hasOwn(round.ballots || {}, userId) ? { ...round, ballots: Object.fromEntries(Object.entries(round.ballots).filter(([id]) => id !== userId)) } : round);

/** { total, rows: [{ name, rarity, votes }] for our heroes, typed: [{ userId, name, hidden }], the newest first }. */
function tally(round, pollId) {
    const picks = Object.entries(round.ballots).filter(([, b]) => b[pollId]).map(([userId, b]) => ({ userId, hidden: Boolean(b.hidden), ...b[pollId] }));
    return {
        total: picks.length,
        rows: round.heroes[pollId].map((h) => ({ ...h, votes: picks.filter((p) => !p.typed && p.hero === h.name).length })),
        typed: picks.filter((p) => p.typed).sort((a, b) => b.n - a.n).map(({ userId, typed, hero, hidden }) => ({ userId, name: typed, ...(hero ? { rarity: round.rarities[hero] } : {}), hidden })),
    };
}

/** What is kept after the vote: our heroes and each typed hero with its votes, and nobody's id. `hidden`: votes for what was taken off. */
function finalRows(round, pollId) {
    const { rows, typed, total } = tally(round, pollId), more = new Map(), seen = typed.filter((t) => !t.hidden);
    for (const { name, rarity } of seen) {
        const key = lettersOf(name) || name, known = more.get(key);
        if (known) known.votes++;
        else more.set(key, { name: rarity ? name : asTyped(name), ...(rarity ? { rarity } : {}), votes: 1 });
    }
    return { rows: [...rows, ...more.values()], total, hidden: typed.length - seen.length };
}

// ── What it looks like ──────────────────────────────────────────────────────

const text = (content) => ({ type: TYPE.text, content });

function line(name, votes, total, square) {
    const full = !votes ? 0 : votes === total ? BAR : Math.min(BAR - 1, Math.max(1, Math.round((votes / total) * BAR)));
    return `${square.repeat(full)}${'⬛'.repeat(BAR - full)} **${name}** · ${votes}`;
}

function typedLines(typed) {
    const seen = typed.filter((t) => !t.hidden), shown = seen.slice(0, TYPED_SHOWN).map(({ name, userId }) => `> ${asTyped(name)} · <@${userId}>`);
    return seen.length > shown.length ? [...shown, `> and ${seen.length - shown.length} more`] : shown;
}

/** Three in a row, here and in the picture above the buttons. On a phone a row of four buttons wraps. */
const inRows = (all) => Array.from({ length: Math.ceil(all.length / 3) }, (_, i) => all.slice(i * 3, i * 3 + 3));

function part(round, poll, { state, pictures }) {
    const { total, rows, typed } = tally(round, poll.id);
    const buttons = [...rows.map((r, i) => ({ type: TYPE.button, style: BUTTON[poll.button], label: r.name, custom_id: `hv:${keyOf(round)}:${poll.id}:${i}` })),
        { type: TYPE.button, style: BUTTON.grey, label: 'Other…', custom_id: `hv:${keyOf(round)}:${poll.id}:other` }].map((b) => (state === 'preview' ? { ...b, disabled: true } : b));
    return {
        type: TYPE.container, accent_color: poll.color,
        components: [
            text(`## ${nameOf(poll)}: who is the best hero?`),
            ...(pictures ? [{ type: TYPE.gallery, items: [{ media: { url: `attachment://${pictureName(poll, round.heroes[poll.id])}` }, description: `${poll.label}: ${rows.map((r) => r.name).join(', ')}, or another hero` }] }] : []),
            text([...rows.map((r) => line(r.name, r.votes, total, poll.square)), line('Other', typed.length, total, poll.square), ...(state === 'closed' ? [] : typedLines(typed))].join('\n')),
            ...(state === 'closed' ? [] : inRows(buttons).map((components) => ({ type: TYPE.row, components }))),
        ],
    };
}

/** state: 'open', 'preview' (buttons that do nothing) or 'closed' (none). `note`: one more small line under the title. `pictures: false`: without them, in a preview when they are missing. */
function render(round, { state, cfg, note, pictures = true }) {
    const voters = Object.values(round.ballots).filter((b) => cfg.polls.some((p) => b[p.id])).length;
    const pings = onPost(state === 'closed' ? null : round.bell);
    const people = `${voters} member${voters === 1 ? '' : 's'} voted`;
    return {
        flags: COMPONENTS_V2,
        components: [
            text(`# 🗳️ Hero vote: ${round.label}\nTwo votes in one post: ${cfg.polls.map(nameOf).join(' and ')}. Pick one hero in each. Compare them all ${cfg.assume}.${round.test ? '\n-# 🧪 This is a test. The votes do not count for anything.' : ''}${note ? `\n-# ${note}` : ''}${pings.line}`),
            ...cfg.polls.filter((p) => round.heroes[p.id]).map((p) => part(round, p, { state, pictures })),
            text(state === 'closed' ? `Closed ${stamp(round.closesAt, 'D')} · ${people}`
                : `${people} · closes ${state === 'preview' ? `${cfg.openDays} days after it starts` : stamp(round.closesAt, 'R')}\n-# One pick in each. You can change it until it closes. What you type under Other shows up here with your name.`),
            ...(state !== 'closed' && pings.buttons.length ? [{ type: TYPE.row, components: pings.buttons }] : []),
        ],
        allowedMentions: NO_PINGS,
    };
}

/** Whether a message, as Discord's API returns it, is the post of this vote. */
const isPostOf = ({ components }, round) => JSON.stringify(components || []).includes(`"hv:${keyOf(round)}:`);

function modal(round, poll, userId) {
    const old = ballotOf(round, userId)[poll.id];
    return {
        custom_id: `hv:${keyOf(round)}:${poll.id}:idea`, title: `${nameOf(poll)}: another hero`,
        components: [{
            type: TYPE.label, label: 'Who is the best hero?', description: 'Everyone can see it, with your name.',
            component: { type: TYPE.textInput, custom_id: 'idea', style: 1, required: true, min_length: 1, max_length: TYPED_MOST, ...(old && old.typed && old.typed !== HIDDEN ? { value: old.typed } : {}) },
        }],
    };
}

/** The answers that only the member who pressed can see. */
const say = {
    voted(round, poll, { userId, name, changed }, cfg) {
        const mine = ballotOf(round, userId), open = cfg.polls.filter((p) => round.heroes[p.id] && !mine[p.id]);
        const isHidden = mine.hidden && mine[poll.id].typed;
        return `✅ ${nameOf(poll)}: your pick is ${changed ? 'now ' : ''}**${asTyped(name)}**.${isHidden ? ' It counts, but it is not shown on the post.' : ''}${open.length ? ` Now pick one for ${open.map(nameOf).join(' and ')} too.` : ''}`;
    },
    same: (poll) => `That is your pick for ${nameOf(poll)} already.`,
    empty: () => 'Type the name of a hero.',
    unknown: () => 'That button is from another vote.',
    closed: () => 'This vote is closed.',
    notSaved: () => '❌ Your pick could not be saved. Try again in a minute.',
};

module.exports = { TYPED_MOST, slug, nameOf, keyOf, ballot, pictureName, heroCalled, cast, hide, withoutMember, tally, finalRows, render, isPostOf, modal, say };
