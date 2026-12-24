'use strict';

// ── New members: what each of them still gets, and how many stay ────────────
// Pure: no discord.js, no files, no clock. Who sends what: lib/newcomers-desk.js. The texts: lib/welcome.js.
//
// The state, in data/newcomers.json:
//   since    when this began to count. Who joined before was welcomed by an older version
//   people   { [id]: { at, todo?, back?, post?, wrote?, uncounted? } } for 7 days after they joined, then the id is gone
//              at      when they joined
//              todo    the steps that are not done yet. A restart goes on from there
//              back    when they joined again after they had left; only while there is a todo
//              post    their welcome post in #general, for the link in the private message; only while there is a todo
//              wrote   they wrote something in the server
//              uncounted   they are on the list of who is not counted (`!forget`), so they are in no number, and there is
//                      never a `wrote`. The row is only there so that the welcome comes once
//   weeks    { [first day]: { joined, wrote, left } } of the people whose 7 days are over. No ids, no names
//
// A week starts on Sunday, midnight UTC. The report on a Sunday is about the week that ended 7 days before: everybody
// in it has had their 7 days. It is read from `weeks` and changes nothing, so the same report twice says the same.
//
// Whoever is forgotten before their 7 days are over is counted at that moment: they joined, they wrote something by then
// or not, they are still here or not. The row goes with it, so nobody is counted twice and nobody is missing.

const { dayLabel } = require('./event-calendar');

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
/** In this order. The private message comes last: nothing in the server waits for one. */
const STEPS = ['role', 'general', 'hello', 'dm'];
/** After a longer break nobody is welcomed any more. */
const LATEST_MS = DAY_MS;
/** This many get a line in #cross-server within this time. More at once are often not people, and each line is a ping. */
const HELLOS = 3, HELLOS_IN_MS = 10 * 60 * 1000;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const without = (object, key) => Object.fromEntries(Object.entries(object).filter(([k]) => k !== key));

/** The saved state, or a new one. Whatever is damaged is left out. */
function readState(saved, now) {
    const { since, people, weeks } = isObject(saved) ? saved : {};
    const good = (object, test) => Object.fromEntries(Object.entries(isObject(object) ? object : {}).filter(([, v]) => isObject(v) && test(v)));
    return {
        since: Number.isFinite(since) ? since : now,
        people: good(people, (p) => Number.isFinite(p.at)),
        weeks: good(weeks, (w) => ['joined', 'wrote', 'left'].every((key) => Number.isFinite(w[key]))),
    };
}

const withPerson = (state, id, person) => ({ ...state, people: { ...state.people, [id]: person } });
const todoOf = (state, id) => state.people[id]?.todo || [];

const join = (state, id, at, { uncounted } = {}) => withPerson(state, id, { at, todo: STEPS, ...(uncounted ? { uncounted: true } : {}) });
/** They left, which took the role from them, and are here again. What they got already does not come twice. */
const back = (state, id, at) => withPerson(state, id, { ...state.people[id], back: at, todo: STEPS.filter((s) => s === 'role' || todoOf(state, id).includes(s)) });

/** What is needed for counting them, and nothing else. */
const onlyCounted = ({ at, wrote: active, uncounted }) => ({ at, ...(active ? { wrote: true } : {}), ...(uncounted ? { uncounted: true } : {}) });

/** `step` is done. `more` is what a later step needs to know. */
function done(state, id, step, more = {}) {
    const person = state.people[id];
    if (!person) return state;
    const todo = todoOf(state, id).filter((s) => s !== step);
    return withPerson(state, id, todo.length ? { ...person, ...more, todo } : onlyCounted(person));
}
/** Nothing more is sent to them. */
const stop = (state, id) => (state.people[id] ? withPerson(state, id, onlyCounted(state.people[id])) : state);

/** Too late to welcome them. */
const isTooLate = (person, now) => now - (person.back ?? person.at) > LATEST_MS;

/** Does the line in #cross-server go out for them? Not when enough others joined in the minutes before. */
function getsHello(state, id) {
    const { at } = state.people[id];
    return Object.entries(state.people).filter(([other, p]) => other !== id && p.at <= at && p.at > at - HELLOS_IN_MS).length < HELLOS;
}

/** The state after they wrote something, or the same one when that changes nothing. */
function wrote(state, id, now) {
    const person = state.people[id];
    return !person || person.wrote || person.uncounted || isOver(person, now) ? state : withPerson(state, id, { ...person, wrote: true });
}

/** Their 7 days are over, so they have to be counted, and their id has to go. */
const isOver = (person, now) => now - person.at >= WEEK_MS;

/** The first moment of the week `t` is in: Sunday, midnight UTC. 1 January 1970 was a Thursday. */
const weekStart = (t) => Math.floor((t - 3 * DAY_MS) / WEEK_MS) * WEEK_MS + 3 * DAY_MS;
const weekKey = (t) => new Date(weekStart(t)).toISOString().slice(0, 10);
/** The week the report is about: the newest one in which everybody's 7 days are over. */
const reportedWeek = (now) => weekStart(now) - 2 * WEEK_MS;

/** Their row turned into a number. A damaged row, or one that is not counted, only goes. */
function addUp(state, id, left) {
    const person = state.people[id], people = without(state.people, id);
    if (!Number.isFinite(person?.at) || person.uncounted) return { ...state, people };
    const key = weekKey(person.at), week = state.weeks[key] || { joined: 0, wrote: 0, left: 0 };
    return { ...state, people, weeks: { ...state.weeks, [key]: { joined: week.joined + 1, wrote: week.wrote + (person.wrote ? 1 : 0), left: week.left + (left ? 1 : 0) } } };
}
/** Count somebody, and forget who it was. `left`: they are not in the server any more. */
function count(state, id, { left, now }) {
    if (!state.people[id]) return state;
    const next = addUp(state, id, left), oldest = weekKey(reportedWeek(now));
    return { ...next, weeks: Object.fromEntries(Object.entries(next.weeks).filter(([k]) => k >= oldest)) };
}
/** `!forget`, for a state as it is in the file: the desk has asked Discord by then whether they left, so here they are still in the server. */
const withoutMember = (state, id) => (isObject(state?.people) && Object.hasOwn(state.people, id) ? addUp({ ...state, weeks: isObject(state.weeks) ? state.weeks : {} }, id, false) : state);

/**
 * The line for the weekly report: { text, joined, week }. `week` is its first day, so that the report knows which one it
 * had already. Null as long as nothing was counted in that week.
 */
function weekLine(state, now) {
    const from = reportedWeek(now), to = from + WEEK_MS - 1;
    if (state.since > to) return null;
    const { joined, wrote: active, left } = state.weeks[weekKey(from)] || { joined: 0, wrote: 0, left: 0 };
    const day = (t) => dayLabel(Math.floor(t / DAY_MS));
    const numbers = joined ? `${joined} joined. In their first 7 days ${active} of them wrote something, and ${left} left again.` : 'nobody joined.';
    return { joined, week: weekKey(from), text: `**New members, ${day(Math.max(from, state.since))} to ${day(to)}:** ${numbers}` };
}

module.exports = { STEPS, WEEK_MS, LATEST_MS, readState, join, back, done, stop, todoOf, isTooLate, getsHello, wrote, isOver, count, withoutMember, weekLine };
