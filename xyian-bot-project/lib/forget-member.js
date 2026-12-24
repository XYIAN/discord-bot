'use strict';

// ── Forgetting one member ───────────────────────────────────────────────────
// `!forget`: what is saved about one member, and how it goes. The privacy page
// (legal/xy-elder-privacy.md) promises this. Pure: no discord.js, no files. The order
// of the steps is in lib/forget-member-desk.js, how to use it in docs/FORGET-A-MEMBER.md.
//
// EVERY FILE THE BOT WRITES IS IN ONE OF TWO LISTS: in PLACES with how it is read and
// cleaned, or in NO_MEMBER_DATA with why there is nothing to do.
// test/forget-member.test.js finds the writes in the code and fails when a file is in neither.
//
// `who` is { id, names, until }. `names` are for the places where only a username is
// saved. With `until` (a time) only what is from before it goes: a boot uses that, so that
// what somebody sends after they were forgotten is treated like anybody's.

const { NAMELESS } = require('./contributions');
const { monthLabel } = require('./monthly-award');

/** Who is not counted: { [id]: { at, back?, names? } }. The file with this list is the only one that has to keep the id. */
const LIST_STORE = 'forgotten';
const AN_OFFICIAL = 'an official';
/** In the place of the id of whoever approved a suggestion. Empty would not do: the boot writes the owner's id into empty ones. */
const NO_ID = 'removed';

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const without = (object, key) => Object.fromEntries(Object.entries(object).filter(([k]) => k !== key));
const mapValues = (object, fn) => Object.fromEntries(Object.entries(object || {}).map(([k, v]) => [k, fn(v, k)]));

/** "ana (via suggestion)" and "ana (at approval)" are both ana. */
const nameIn = (credit) => String(credit || '').replace(/ \((?:via [^)]*|at approval)\)$/, '');
const isTheirName = (who, credit) => typeof credit === 'string' && who.names.includes(nameIn(credit));
const renamed = (credit, to) => to + String(credit || '').slice(nameIn(credit).length);
/** From before they were forgotten, or without a date. A day like 2026-12-23 counts from its start. */
const isOld = (who, when) => who.until === undefined || !(new Date(when ?? NaN).getTime() > who.until);

// ── Texts ───────────────────────────────────────────────────────────────────

/** `fn` for every text in there, however deep: (text, field, object it is in, path). */
function mapTexts(value, fn, key = '', owner = null, path = []) {
    if (typeof value === 'string') return fn(value, key, owner, path);
    if (!value || typeof value !== 'object') return value;
    const each = Object.entries(value).map(([k, v]) => [k, mapTexts(v, fn, k, value, [...path, Array.isArray(value) ? Number(k) : k])]);
    // What did not change stays the same object: lib/picture-vote-desk.js can be waiting for Discord with one in its hand.
    if (each.every(([k, v]) => v === value[k])) return value;
    return Array.isArray(value) ? each.map(([, v]) => v) : Object.fromEntries(each);
}
function findTexts(value, test) {
    const found = [];
    mapTexts(value, (...text) => { if (test(...text)) found.push(text[3]); return text[0]; });
    return found;
}

const tagOf = (who) => new RegExp(`<@!?${who.id}>`, 'g');
/** Somebody typed @them. */
const untagged = (data, who) => mapTexts(data, (text, key, owner) => (isOld(who, owner && (owner.at ?? owner.added_at)) ? text.replace(tagOf(who), NAMELESS) : text));
const tags = (data, who) => {
    const n = findTexts(data, (text) => text.search(tagOf(who)) !== -1).length;
    return { key: 'tags', n, text: `${count(n, 'text')} with a tag of them` };
};

/** Their name inside a sentence. Nobody but a person can say whether it is them, so it is only pointed out. */
function named(data, who, where) {
    const names = who.names.filter((n) => n.length > 3).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!names.length) return { key: 'named', n: 0 };
    const inText = new RegExp(`(?<![\\p{L}\\p{N}_.])(?:${names.join('|')})(?![\\p{L}\\p{N}_])`, 'iu');
    const found = [...new Set(findTexts(data, (text, key) => !/(?:^|_)by(?:Name)?$|^approvedByName$/.test(key) && inText.test(text)).map(where))];
    return { key: 'named', n: found.length, stays: true, text: `their name in the words of ${count(found.length, 'entry', 'entries')} (${found.slice(0, 5).join(', ')}${found.length > 5 ? ', …' : ''}): change these by hand` };
}

// ── The places ──────────────────────────────────────────────────────────────
// look(data, who): items { key, n, text }, and `stays: true` for what is left on purpose, `byName: true` for
// what was found by a username alone. clean(data, who): the new content. Neither changes `data`.

const achievementsPlace = {
    title: 'Badges and counts',
    look(data, { id }) {
        const mine = Object.values(data.tracks || {}).map((t) => (t.users || {})[id]).filter(Boolean);
        const badges = mine.reduce((n, u) => n + Object.keys(u.unlocked || {}).length, 0);
        const most = (stat) => Math.max(0, ...mine.map((u) => u[stat] || 0));
        const thanks = Object.values(data.thanksToday || {}).flat().filter((pair) => String(pair).split('>').includes(id)).length;
        return [
            { key: 'badges', n: badges, text: count(badges, 'badge or rank', 'badges and ranks') },
            { key: 'counts', n: mine.length, text: `counts for ${count(mine.length, 'group')} of channels (${count(most('msgs'), 'message')}, ${count(most('days'), 'active day')})` },
            { key: 'thanks', n: thanks, text: `${count(thanks, 'line')} on the list of recent thank-yous` },
            { key: 'perks', n: Object.hasOwn(data.perkUse || {}, id) ? 1 : 0, text: 'the day they last used a perk' },
        ];
    },
    clean: (data, { id }) => ({
        ...data,
        tracks: mapValues(data.tracks, (t) => (t.users ? { ...t, users: without(t.users, id) } : t)),
        ...(data.perkUse ? { perkUse: without(data.perkUse, id) } : {}),
        ...(data.thanksToday ? { thanksToday: mapValues(data.thanksToday, (pairs) => (Array.isArray(pairs) ? pairs.filter((p) => !String(p).split('>').includes(id)) : pairs)) } : {}),
    }),
};

const awardPlace = {
    title: 'Member of the Month',
    look(data, { id }) {
        const months = Object.entries(data.months || {}).filter(([, w]) => w && w.userId === id).map(([month]) => month);
        return [{ key: 'wins', n: months.length, text: `won it for ${months.map(monthLabel).join(', ')}` }];
    },
    /** The month stays, without a winner: a month that is not there would be awarded again. */
    clean: (data, { id }) => ({ ...data, months: mapValues(data.months, (w) => (w && w.userId === id ? { userId: null, at: w.at } : w)) }),
};

// The ledger. A record is never taken out: saveProblem() in lib/contributions.js refuses that, and the merge at the
// next start would bring an archived one back. Its number and date stay, and that is how it is known again.
const wroteIt = (r, who) => (r.userId ? r.userId === who.id : isTheirName(who, r.by)) && isOld(who, r.at);
const checkedIt = (r, who) => ((r.approvedBy === who.id || (!r.approvedBy && isTheirName(who, r.approvedByName)) || isTheirName(who, r.reviewed_by)) && isOld(who, r.reviewed_at))
    || (isTheirName(who, r.edited_by) && isOld(who, r.edited_at));

function namelessRecord(record, who) {
    let r = record;
    if (wroteIt(r, who)) {
        const { userId: _, screenshot_url: __, ...rest } = r;
        const { id, at, archiveId } = r;
        r = r.status === 'approved' ? { ...rest, by: NAMELESS }
            : { id, text: '', by: NAMELESS, at, status: 'rejected', ...(archiveId === undefined ? {} : { archiveId }) };
    }
    if (checkedIt(r, who)) {
        if (r.approvedBy === who.id || isTheirName(who, r.approvedByName)) r = { ...r, approvedBy: NO_ID, approvedByName: renamed(r.approvedByName, AN_OFFICIAL) };
        for (const field of ['reviewed_by', 'edited_by']) if (isTheirName(who, r[field])) r = { ...r, [field]: renamed(r[field], AN_OFFICIAL) };
    }
    return r;
}

const suggestionsPlace = {
    title: 'Suggestions',
    look(data, who) {
        const records = data.filter(Boolean), theirs = records.filter((r) => wroteIt(r, who));
        const of = (...states) => theirs.filter((r) => states.includes(r.status)).length;
        const waiting = of('pending'), accepted = of('approved'), down = theirs.length - waiting - accepted;
        const checked = records.filter((r) => checkedIt(r, who)).length;
        return [
            { key: 'accepted', n: accepted, text: `${accepted} accepted` },
            { key: 'waiting', n: waiting, text: `${waiting} waiting for a decision` },
            { key: 'down', n: down, text: `${down} turned down` },
            { key: 'checked', n: checked, text: `${checked} that they checked or edited as an official` },
            tags(records, who),
            named(records, who, ([i]) => `#${records[i].id}`),
        ];
    },
    clean: (data, who) => untagged(data.map((r) => (r ? namelessRecord(r, who) : r)), who),
};

/** `added_by`, and the two that topics have beside it: `all_star_added_by` and `community_added_by`. */
const isCredit = (key) => /(?:^|_)added_by$/.test(key);
const creditsTo = (who) => (text, key, owner) => isCredit(key) && isTheirName(who, text) && isOld(who, owner.added_at);

const knowledgePlace = {
    title: 'Facts and opinions',
    look(data, who) {
        const all = findTexts(data, creditsTo(who)), opinions = all.filter(([category]) => category === 'opinions').length, facts = all.length - opinions;
        return [
            { key: 'facts', n: facts, byName: true, text: `their name on ${count(facts, 'fact')}` },
            { key: 'opinions', n: opinions, byName: true, text: `their name on ${count(opinions, 'opinion')}` },
            tags(data, who),
            // Keys with _ in front are lists for the boot, not facts.
            named(Object.fromEntries(Object.entries(data).filter(([category]) => !category.startsWith('_'))), who, ([category, entry]) => (Array.isArray(data[category]) ? `${category === 'opinions' ? 'opinion' : 'fact'} ${entry + 1}` : `${category}.${entry}`)),
        ];
    },
    clean: (data, who) => untagged(mapTexts(data, (text, key, owner) => (creditsTo(who)(text, key, owner) ? renamed(text, NAMELESS) : text)), who),
};

const recordsPlace = {
    title: 'Server records',
    look({ entries = [] }, { id }) {
        const theirs = entries.filter((e) => e.userId === id), of = (status) => theirs.filter((e) => e.status === status).length;
        const board = of('approved'), waiting = of('pending'), old = theirs.length - board - waiting;
        const checked = entries.filter((e) => e.reviewedBy === id || e.removedBy === id).length;
        return [
            { key: 'board', n: board, text: `${board} approved` },
            { key: 'waiting', n: waiting, text: `${waiting} waiting for a decision` },
            { key: 'old', n: old, text: `${old} turned down, replaced or removed` },
            { key: 'checked', n: checked, text: `${checked} that they checked or removed as an official` },
        ];
    },
    /** The number stays, without anything else, so that no later record gets it. */
    clean: (data, { id }) => ({
        ...data,
        entries: (data.entries || []).map((e) => {
            if (e.userId === id) return { id: e.id, type: e.type, status: 'deleted' };
            let kept = e;
            if (e.reviewedBy === id) kept = { ...without(kept, 'reviewedBy'), reviewedByName: AN_OFFICIAL };
            if (e.removedBy === id) kept = { ...without(kept, 'removedBy'), removedByName: AN_OFFICIAL };
            return kept;
        }),
    }),
};

// The picture vote. A pick in an open vote stays: it counts, it is secret, and it goes away when the vote closes.
// An idea in a closed vote is on a post as well. `!picvote hide` takes it off the post first and then out of the file, so
// what is still in the file means that the post could not be changed. clean() leaves it, and then it shows up as left.
const listOf = (data, key) => (Array.isArray(data[key]) ? data[key] : []);
const ballotIn = (vote, id) => (Object.hasOwn(vote.ballots || {}, id) ? vote.ballots[id] : null);
const noMail = { over: true, refused: true };
/** With the option to show who voted for what, a closed vote has `who`: one list of ids per choice. */
const hasPicker = (vote, id) => Array.isArray(vote.who) && vote.who.some((ids) => Array.isArray(ids) && ids.includes(id));
const withoutPicker = (vote, id) => (hasPicker(vote, id) ? { ...vote, who: vote.who.map((ids) => (Array.isArray(ids) ? ids.filter((x) => x !== id) : ids)) } : vote);

const picturePlace = {
    title: 'Picture votes',
    look(data, who) {
        const { id } = who, open = listOf(data, 'open'), closed = [...listOf(data, 'past'), ...listOf(data, 'trials')].filter(Boolean);
        const ideas = open.filter((v) => (ballotIn(v, id) || {}).text).length + closed.filter((v) => (v.ideas || []).some((x) => x.userId === id)).length;
        const shown = closed.filter((v) => hasPicker(v, id)).length;
        const picks = open.filter((v) => ballotIn(v, id));
        const letters = open.filter((v) => (v.letters || {})[id] && !v.letters[id].refused).length + listOf(data, 'mailings').filter((m) => m && (m.left || []).includes(id)).length;
        const setups = listOf(data, 'drafts').filter((d) => d.by === id).length + open.filter((v) => v.by === id).length;
        return [
            { key: 'ideas', n: ideas, text: count(ideas, 'typed idea') },
            { key: 'shown', n: shown, text: `what they voted for in ${count(shown, 'closed vote')}` },
            { key: 'letters', n: letters, text: `${count(letters, 'note')} about private messages` },
            { key: 'setups', n: setups, text: `who set up ${count(setups, 'vote')}` },
            tags(data, who),
            { key: 'picks', n: picks.length, stays: true, text: `their pick in ${count(picks.length, 'open vote')} (goes away when the vote closes${picks.some((v) => v.names) ? ', but one of them shows until then who voted for what' : ', and nobody sees it'})` },
            { key: 'quiet', n: listOf(data, 'quiet').includes(id) ? 1 : 0, stays: true, text: 'their wish to get no messages about votes' },
        ];
    },
    clean(data, who) {
        const { id } = who;
        const open = listOf(data, 'open').map((vote) => {
            const ballot = ballotIn(vote, id);
            let v = vote.by === id ? without(vote, 'by') : vote;
            // Hidden, or the vote would list an idea without words. No private message about this vote any more, also not with the result.
            if (ballot && ballot.text) v = { ...v, ballots: { ...v.ballots, [id]: { ...without(ballot, 'text'), hidden: true } } };
            if (ballot) return { ...v, letters: { ...v.letters, [id]: noMail } };
            return v.letters ? { ...v, letters: without(v.letters, id) } : v;
        });
        const lists = {
            past: (v) => v && withoutPicker(v, id), trials: (v) => v && withoutPicker(v, id),
            mailings: (m) => (m && (m.left || []).includes(id) ? { ...m, refused: (m.refused || 0) + 1, left: m.left.filter((x) => x !== id) } : m),
        };
        const next = { ...data, open };
        for (const [key, fn] of Object.entries(lists)) if (Array.isArray(data[key])) next[key] = data[key].map(fn);
        if (Array.isArray(data.drafts)) next.drafts = data.drafts.filter((d) => d.by !== id);
        return untagged(next, who);
    },
};

const PLACES = {
    achievements: achievementsPlace,
    'monthly-award': awardPlace,
    suggestions: suggestionsPlace,
    knowledge: knowledgePlace,
    'server-records': recordsPlace,
    'picture-vote': picturePlace,
    'welcome-dm-messages': {
        title: 'Welcome message',
        look: (data, { id }) => { const n = data.filter(([, info]) => info && info.userId === id).length; return [{ key: 'welcome', n, text: 'where it is, so that ⚔️ under it asks for the guild role' }]; },
        clean: (data, { id }) => data.filter(([, info]) => !info || info.userId !== id),
    },
    'access-notices': {
        title: 'Note about the AI role',
        look: (data, { id }) => [{ key: 'notice', n: Object.hasOwn(data, id) ? 1 : 0, text: 'when they got it last' }],
        clean: (data, { id }) => without(data, id),
    },
    feedback: {
        title: 'Rated answers',
        look: (data, who) => [tags(data, who)],
        clean: untagged,
    },
    // Not written since 3.35.0, but it may still be on the volume.
    activity: {
        title: 'Old activity points',
        look: (data, { id }) => [{ key: 'points', n: Object.hasOwn(data, id) ? 1 : 0, text: 'their points from before the badges' }],
        clean: (data, { id }) => without(data, id),
    },
};
const STORES = Object.keys(PLACES);

/** Files of the bot with nothing about a member in them. */
const NO_MEMBER_DATA = {
    usage: 'what the AI cost per day: tokens and dollars',
    'rotating-posts': 'ids of the bot\'s own posts',
    'schedule-state': 'when the bot last posted what',
    'sync-report-state': 'when the last weekly backup went out',
    'hero-vote': 'the polls and how many votes each hero got; who voted is only known to Discord',
    'reaction-role-messages': 'ids of the bot\'s own posts',
    'ai-switch': 'on or off, and the username of the owner, who cannot be forgotten',
};

// ── Look and clean ──────────────────────────────────────────────────────────

/** What is there: [{ store, title, items }], only places with something in them. `files`: { [store]: content }, without the ones that do not exist. */
function look(files, who) {
    return STORES.filter((store) => files[store]).map((store) => ({ store, title: PLACES[store].title, items: PLACES[store].look(files[store], who).filter((i) => i.n > 0) }))
        .filter(({ items }) => items.length);
}

/** The new content of one file, or the very same object when there is nothing to change. */
function clean(store, data, who) {
    const next = PLACES[store].clean(data, who);
    return JSON.stringify(next) === JSON.stringify(data) ? data : next;
}

/** Where their id may still be after cleaning, see picturePlace. */
const MAY_STAY = { 'picture-vote': /^(?:open\.\d+\.(?:ballots|letters)\.ID|quiet\.\d+|(?:past|trials)\.\d+\.ideas\.\d+\.userId)$/ };
/** Is the id somewhere in a file that clean() does not reach? Then the bot saves something this file knows nothing about. */
function hasStray(store, data, who) {
    const holds = (value, at) => {
        if (typeof value === 'string') return value.includes(who.id) && !(MAY_STAY[store] || /^$/).test(at.join('.'));
        if (!value || typeof value !== 'object') return false;
        return Object.entries(value).some(([k, v]) => {
            const path = [...at, k === who.id ? 'ID' : k];
            if (k.includes(who.id)) return !(MAY_STAY[store] || /^$/).test(path.join('.'));
            return holds(v, path);
        });
    };
    return holds(clean(store, data, who), []);
}

/** Every username that stands beside an id, as [id, name]. */
function namesInFiles(files) {
    const pairs = [];
    const add = (id, name) => { if (id && id !== NO_ID && name && ![NAMELESS, AN_OFFICIAL].includes(nameIn(name))) pairs.push([String(id), nameIn(name)]); };
    for (const t of Object.values((files.achievements || {}).tracks || {})) for (const [id, u] of Object.entries(t.users || {})) add(id, u.username);
    for (const w of Object.values((files['monthly-award'] || {}).months || {})) if (w) add(w.userId, w.username);
    for (const r of files.suggestions || []) if (r) { add(r.userId, r.by); add(r.approvedBy, r.approvedByName); }
    for (const e of (files['server-records'] || {}).entries || []) { add(e.userId, e.username); add(e.reviewedBy, e.reviewedByName); add(e.removedBy, e.removedByName); }
    for (const [, info] of files['welcome-dm-messages'] || []) if (info) add(info.userId, info.username);
    for (const [id, u] of Object.entries(files.activity || {})) if (u) add(id, u.username);
    return pairs;
}

/**
 * The usernames to look for where no id is saved: { names, shared }. A name that also stands beside another account
 * is in `shared` and is not used: nobody can say whose facts those are.
 */
function knownNames(files, id, more = []) {
    const pairs = namesInFiles(files);
    const all = [...new Set([...more.filter(Boolean), ...pairs.filter(([other]) => other === id).map(([, name]) => name)])];
    const isShared = (name) => pairs.some(([other, theirs]) => other !== id && theirs === name);
    return { names: all.filter((n) => !isShared(n)), shared: all.filter(isShared) };
}

/** What stands in the public code: { facts, suggestions, key }. `people`: from CONTRIBUTORS, see lib/contributors.js. */
function inPublicCode(seeds, who, people = new Map()) {
    const [key] = [...people].find(([, p]) => p.id === who.id) || [];
    return {
        key,
        facts: findTexts(seeds.knowledge || {}, (text, field) => isCredit(field) && isTheirName(who, text)).length,
        suggestions: key ? (seeds.suggestions || []).filter((r) => r && r.contributor === key).length : 0,
    };
}

// ── Not counted any more ────────────────────────────────────────────────────

const entryOf = (list, id) => (isObject(list) && Object.hasOwn(list, id) ? list[id] : null);
/** Was this person not to be counted at that time? After `back` only what is newer counts, or a rebuild would bring everything back. */
function isOut(list, id, ts) {
    const entry = entryOf(list, id);
    return Boolean(entry) && !(entry.back && ts >= Date.parse(entry.back));
}

/** An event for the badges (lib/history.js), or null when it must not count. A thank-you to somebody on the list gives no point. */
function countable(evt, list) {
    if (isOut(list, evt.type === 'reaction' ? evt.authorId : evt.userId, evt.ts)) return null;
    return evt.thankedUserId && isOut(list, evt.thankedUserId, evt.ts) ? { ...evt, thankedUserId: null, thankedUsername: null } : evt;
}

/**
 * At every start: the facts and the ledger after the merge with seeds/, or after somebody put a backup back. Whatever came
 * back about somebody on the list goes again. `names` come from CONTRIBUTORS: the list itself does not keep them.
 */
function keepOut(store, data, list, people = new Map()) {
    return Object.entries(isObject(list) ? list : {}).reduce((kept, [id, entry]) => {
        const credited = [...people.values()].find((p) => p.id === id);
        const { names } = knownNames({ [store]: kept }, id, [...(entry.names || []), credited && credited.by]);
        return clean(store, kept, { id, names, until: Date.parse(entry.at) });
    }, data);
}

/**
 * A vote that was open when somebody was forgotten writes down who voted for what when it closes, if it has that option.
 * Called for every save of the picture vote. It changes `state` itself, because lib/picture-vote-desk.js goes on with it.
 */
function keepOutOfVotes(state, list) {
    for (const [id, entry] of Object.entries(isObject(list) ? list : {})) {
        for (const key of ['past', 'trials']) {
            if (Array.isArray(state[key])) state[key] = state[key].map((v) => (v && v.startedAt < Date.parse(entry.at) ? withoutPicker(v, id) : v));
        }
    }
    return state;
}

// ── The answers ─────────────────────────────────────────────────────────────
// Never an id, and never a tag: for somebody who left, Discord shows the number instead of a name.

const bullets = (found) => found.map(({ title, items }) => `• **${title}:** ${items.map((i) => i.text).join(', ')}`);
const only = (found, test) => found.map((place) => ({ ...place, items: place.items.filter((i) => test(i, place)) })).filter(({ items }) => items.length);
const bold = (names) => names.map((n) => `**${n}**`).join(', ');
const plain = (name) => name.replace(/[\\*_~`|[\]()<>#@:]/g, '\\$&');
const fileName = (store) => `\`${store}.json\``;

/** Was a deletion stopped halfway? Its names are still on the list then. */
const isUnfinished = (list) => Object.values(isObject(list) ? list : {}).some((entry) => entry.names);

/** What was there before and is not there now, from two looks at the files. */
function gone(before, after) {
    const left = (store, key) => ((after.find((p) => p.store === store) || { items: [] }).items.find((i) => i.key === key) || { n: 0 }).n;
    return only(before.map((p) => ({ ...p, items: p.items.map((i) => (left(p.store, i.key) ? { ...i, text: `${i.text} (not all of it, see above)` } : i)) })), (i, { store }) => !i.stays && left(store, i.key) < i.n);
}

const text = {
    usage: () => 'Usage: `!forget @user` shows what is saved about somebody and changes nothing. `!forget @user real` deletes it. `!forget @user back` counts them again, from zero. For somebody who left, use the number of their account instead of @user.',
    wrongChannel: (channelId) => `❌ \`!forget\` only works in <#${channelId}>, because of what it shows.`,
    owner: () => '❌ That is the owner of the bot. The owner cannot be forgotten: the bot needs to know who that is.',
    bot: () => '❌ That is a bot. Nothing is saved about bots.',
    noAnswer: () => '❌ Discord did not say who that is, so nothing was changed. Try again in a minute.',
    busy: () => '⏳ Member of the Month is being worked out right now. Nothing was changed. Try again in a few minutes.',
    stopped: () => '❌ That stopped halfway (the reason is in the log). `!forget @user` shows what is still there. Type the same command again to finish it.',
    notStarted: () => `❌ ${fileName(LIST_STORE)} could not be saved, so nothing was deleted. Try again in a minute.`,
    listBroken: () => `❌ ${fileName(LIST_STORE)}, the list of who is not counted, is damaged. Nothing was changed, because saving it now would lose everybody on it. See docs/FORGET-A-MEMBER.md.`,
    back: () => '✅ The bot counts them again. They start at zero: what they wrote before now stays out, also after `!achievements rebuild`.',
    notOut: () => 'ℹ️ They are counted already, so nothing was changed.',
    backNotSaved: () => `❌ ${fileName(LIST_STORE)} could not be saved, so nothing was changed. Try again in a minute.`,

    /** In every answer. `publicCode`: from inPublicCode(). `copies`: old files on the volume that still have them. */
    notReached({ publicCode, copies }) {
        const { facts, suggestions, key } = publicCode;
        const inCode = [facts && count(facts, 'fact'), suggestions && count(suggestions, 'suggestion')].filter(Boolean).join(' and ');
        return [
            `**Not reached:** posts in channels, private messages, logs, the weekly backups, and the public code on GitHub${inCode ? ` (${inCode} of theirs there)` : ' (nothing of theirs found there)'}.`,
            ...(key ? [`Their entry ${key} in \`CONTRIBUTORS\`, in Railway and in the \`.env\`, is not touched either. Leave it there until the public code is clean: docs/FORGET-A-MEMBER.md.`] : []),
            ...(copies.length ? [`Old copies on the volume still have them. Delete these by hand: ${copies.map((c) => `\`${c}\``).join(', ')}.`] : []),
        ];
    },
    shared: (names) => (names.length ? [`⚠️ ${names.map((n) => `**${plain(n)}**`).join(', ')} is also the name of another account in the files. Facts with only that name are left alone.`] : []),
    unread: (stores) => (stores.length ? [`❌ ${stores.map(fileName).join(', ')} could not be read, so nobody knows what is in there. See docs/FORGET-A-MEMBER.md.`] : []),
    roles: ({ mine, ask }) => [
        ...(mine.length ? [`Roles the bot gave them, which go too: ${bold(mine)}.`] : []),
        ...(ask.length ? [`Roles to look at yourself, because the files do not say that the bot gave them: ${bold(ask)}.`] : []),
    ],

    strays: (stores) => (stores.length ? [`❌ The number of their account is in ${stores.map(fileName).join(', ')}, in a place this command does not know. It needs a look at the code.`] : []),

    show({ who, shared, found, unread, strays, roles, memory, publicCode, copies, entry }) {
        const [name] = [...who.names, ...shared];
        const byName = only(found, (i) => i.byName).flatMap((p) => p.items.map((i) => i.text));
        const goes = only(found, (i) => !i.stays), stays = only(found, (i) => i.stays), deletes = goes.length > 0 || memory > 0;
        const counted = !entry || entry.back;
        return [
            `🔎 **Saved about ${name ? plain(name) : 'this account'}.** Nothing was changed.`,
            ...(deletes ? bullets(goes) : ['• Nothing that can be deleted.']),
            ...(memory ? ['• **Until the next restart:** things like their last questions to the AI'] : []),
            ...(byName.length ? [`Found by the username alone (${who.names.map(plain).join(', ')}), because no id is saved there: ${byName.join(', ')}.`] : []),
            ...text.shared(shared), ...text.unread(unread), ...text.strays(strays),
            ...(entry && entry.names ? ['⚠️ A `!forget @user real` for them was not finished. Type it again.'] : []),
            '',
            ...(deletes ? ['`!forget @user real` deletes this. Facts, opinions and accepted suggestions stay in the bot, without the name. Suggestions that wait or were turned down lose their words. Records leave the board.'] : []),
            ...text.roles(roles),
            ...(stays.length ? ['**Stays:**', ...bullets(stays)] : []),
            counted ? 'After `!forget @user real` the bot does not count them any more, until `!forget @user back`.' : 'The bot does not count them. `!forget @user back` changes that.',
            '',
            ...text.notReached({ publicCode, copies }),
        ];
    },

    done({ before, after, unread, failed, strays, listFailed, roles, memory, shared, publicCode, copies }) {
        const deleted = gone(before, after), left = only(after, (i) => !i.stays), stays = only(after, (i) => i.stays);
        const finished = isFinished({ after, unread, failed, strays, listFailed });
        return [
            finished ? '🧹 **Forgotten.** Checked again in the files.' : '⚠️ **Not finished.** Type the same command again. What is done stays done.',
            ...(failed.length ? [`❌ Could not be saved: ${failed.map(fileName).join(', ')}.`] : []),
            ...(listFailed ? [`❌ ${fileName(LIST_STORE)} could not be saved, and it still has their name.`] : []),
            ...text.unread(unread),
            ...(left.length ? ['**Still there:**', ...bullets(left)] : []),
            ...(left.some((p) => p.items.some((i) => i.key === 'ideas')) ? ['An idea that is still there is on a post that could not be changed.'] : []),
            ...text.strays(strays),
            ...(deleted.length || memory ? ['**Deleted:**', ...bullets(deleted), ...(memory ? ['• **Until the next restart:** things like their last questions to the AI'] : [])] : ['There was nothing to delete.']),
            ...(deleted.some((p) => ['knowledge', 'suggestions'].includes(p.store)) ? ['Facts, opinions and accepted suggestions are still in the bot, without the name.'] : []),
            ...(roles.taken.length ? [`Roles taken off: ${bold(roles.taken)}.`] : []),
            ...(roles.failed.length ? [`❌ Take these roles off yourself, Discord said no: ${bold(roles.failed)}.`] : []),
            ...(roles.ask.length ? [`Look at these roles yourself, the files do not say that the bot gave them: ${bold(roles.ask)}.`] : []),
            ...text.shared(shared),
            ...(stays.length ? ['**Left on purpose:**', ...bullets(stays)] : []),
            'The bot does not count them any more. For that it keeps the number of their account on a list, and nothing else. `!forget @user back` counts them again, from zero.',
            '',
            ...text.notReached({ publicCode, copies }),
        ];
    },
};

const isFinished = ({ after, unread, failed, strays, listFailed }) => !failed.length && !unread.length && !strays.length && !listFailed && !only(after, (i) => !i.stays).length;

/** Discord takes 2000 characters. Whole lines, in as few messages as possible. */
function pages(lines, max = 1900) {
    return lines.map((l) => (l.length > max ? `${l.slice(0, max - 1)}…` : l)).reduce((all, line) => {
        const last = all.at(-1);
        if (last === undefined || last.length + 1 + line.length > max) return [...all, line];
        return [...all.slice(0, -1), `${last}\n${line}`];
    }, []);
}

module.exports = {
    LIST_STORE, PLACES, STORES, NO_MEMBER_DATA,
    look, clean, hasStray, knownNames, inPublicCode, isOut, countable, keepOut, keepOutOfVotes, isFinished, isUnfinished, pages, text,
};
