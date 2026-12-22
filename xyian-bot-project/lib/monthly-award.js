'use strict';

// ── Member of the Month ─────────────────────────────────────────────────────
// One role, one holder, moved on the first of each month to the member with the
// most appreciated posts of the month before (a post counts once, however many
// reactions it got — the achievements engine's own rule).
//
// Pure apart from the injected `verify`: no discord.js, no file I/O.
//
// WHY IT REPLAYS HISTORY INSTEAD OF COUNTING LIVE. A counter would start at
// zero on the day it shipped, lose whatever happened during a redeploy, and
// drift from what `!achievements rebuild` says. The month's messages are still
// in Discord on the first, so the award reads them and is right by
// construction, including for the month it shipped in.

const { dayKey } = require('./schedule');
const achievements = require('./achievements');

const AWARD_ROLE = 'Member of the Month';

/** Below this the month was too quiet to single anyone out. Simulated winners, Jul-Nov 2026: 20 to 45. */
const MIN_POSTS = 10;

/** A winner sits out the next two awards, so one busy member cannot hold it all year. */
const COOLDOWN_MONTHS = 3;

/**
 * Only award last month during the first days of this one. Without a limit, a
 * first boot (or a lost store) on the 23rd would announce last month's winner
 * three weeks late.
 */
const WINDOW_DAYS = 7;

/** Nobody wants the announcement at midnight: the new month starts at 9 AM Pacific. */
const START_HOUR = 9;

const HOUR_MS = 60 * 60 * 1000;

/** 'YYYY-MM' on the same Pacific calendar the badges use. */
function monthKey(ts) {
    return dayKey(ts).slice(0, 7);
}

function shiftMonth(month, by) {
    const [y, m] = month.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1 + by, 15)).toISOString().slice(0, 7);
}

/** "December 2026" */
function monthLabel(month) {
    return new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** The month that should be awarded right now, or null. `state.months` holds every month already settled. */
function dueMonth(state, now) {
    const day = dayKey(now - START_HOUR * HOUR_MS);
    if (Number(day.slice(8)) > WINDOW_DAYS) return null;
    const last = shiftMonth(day.slice(0, 7), -1);
    return state && state.months && state.months[last] ? null : last;
}

/** A timestamp safely before the month starts in Pacific time — where to stop paging back. */
function fetchFrom(month) {
    return Date.parse(`${month}-01T00:00:00Z`);
}

/**
 * Rank the month. Runs the events through the achievements reducer with the
 * community track's channel rules, so "an appreciated post" means exactly what
 * it means for badges. Ties go to whoever was around on more days.
 */
function rankMonth(events, month, communityTrack) {
    const track = { name: 'month', emoji: '', channels: communityTrack.channels, achievements: [] };
    const inMonth = events.filter((e) => e.type !== 'aiQuestion' && monthKey(e.ts) === month);
    const state = achievements.rebuild(null, { community: track }, inMonth, 'n/a');
    const users = (state.tracks.community && state.tracks.community.users) || {};
    return Object.entries(users)
        .map(([userId, u]) => ({ userId, username: u.username, posts: u.appreciated, days: u.days }))
        .filter((r) => r.posts > 0)
        .sort((a, b) => b.posts - a.posts || b.days - a.days || (a.userId < b.userId ? -1 : 1));
}

/** Who won recently enough to sit this one out. */
function restingWinners(state, month) {
    const out = new Set();
    for (let i = 1; i < COOLDOWN_MONTHS; i++) {
        const w = state && state.months && state.months[shiftMonth(month, -i)];
        if (w && w.userId) out.add(w.userId);
    }
    return out;
}

/**
 * The winner, or null for a month with nobody over the bar.
 *
 * History shows how many people reacted to a post, not who, so a member could
 * react to their own posts and climb. `verify(row)` returns the count with
 * self-reactions removed. It costs API calls, so only the current leader is
 * checked, and re-ranked, until the leader is one who has been checked.
 */
async function pickWinner(rows, { excluded, verify }) {
    const field = rows.filter((r) => r.posts >= MIN_POSTS && !excluded.has(r.userId)).map((r) => ({ ...r, verified: false }));
    for (;;) {
        field.sort((a, b) => b.posts - a.posts || b.days - a.days || (a.userId < b.userId ? -1 : 1));
        const lead = field[0];
        if (!lead || lead.posts < MIN_POSTS) return null;
        if (lead.verified) return lead;
        lead.posts = Math.min(lead.posts, await verify(lead));
        lead.verified = true;
    }
}

/**
 * Make a month final: the role goes to the winner and comes off everyone else,
 * then the month is saved. `winner` is null when nobody cleared the bar; the
 * role is then vacant, because it stands for the month before, not the last win.
 *
 * Throws when any step fails, and leaves the month unsettled so the hourly check
 * tries again. Every step can be repeated. Announce only after this returns:
 * a month that could not be saved would be announced again after a restart.
 */
async function settleMonth({ state, month, winner, member, role, holders, save }) {
    if (winner) await member.roles.add(role);
    for (const old of holders) if (!winner || old.id !== winner.userId) await old.roles.remove(role);
    const at = new Date().toISOString();
    state.months[month] = winner ? { userId: winner.userId, username: winner.username, posts: winner.posts, at } : { userId: null, at };
    if (!save(state)) {
        delete state.months[month];
        throw new Error('could not save the result');
    }
}

/** Settled months, newest first, for `!motm`. */
function pastWinners(state, limit = 6) {
    return Object.entries((state && state.months) || {})
        .filter(([, w]) => w && w.userId)
        .sort((a, b) => (a[0] < b[0] ? 1 : -1))
        .slice(0, limit)
        .map(([month, w]) => ({ month, ...w }));
}

module.exports = {
    AWARD_ROLE, MIN_POSTS, COOLDOWN_MONTHS, WINDOW_DAYS,
    monthKey, shiftMonth, monthLabel, dueMonth, fetchFrom, rankMonth, restingWinners, pickWinner, settleMonth, pastWinners,
};
