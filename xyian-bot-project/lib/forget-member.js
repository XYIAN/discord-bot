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
// `who` is { id, names, marks, until }. `names` are for the places where only a username is
// saved, `marks` are names they had when they were forgotten, see markOf(). With `until` (a
// time) only what is from before it goes: a boot uses that, so that what somebody sends
// after they were forgotten is treated like anybody's.

const crypto = require('crypto');
const { NAMELESS } = require('./contributions');
const { monthLabel } = require('./monthly-award');
const { withoutMember } = require('./picture-collect');
const { draftIsOver } = require('./picture-vote');
const requests = require('./open-requests');
const newcomers = require('./newcomers');
const trap = require('./trap-channel');
const quizzes = require('./quiz');
const giveaways = require('./giveaway');
const { withoutMember: heroWithout } = require('./hero-ballot');

/** Who is not counted: { [id]: { at, marks?, back?, names? } }. The file with this list is the only one that has to keep the id. `names` only until a deletion is finished. */
const LIST_STORE = 'forgotten';
const AN_OFFICIAL = 'an official';
/** In the place of the id of whoever approved a suggestion. Empty would not do: the boot writes the owner's id into empty ones. */
const NO_ID = 'removed';

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const without = (object, key) => Object.fromEntries(Object.entries(object).filter(([k]) => k !== key));
const mapValues = (object, fn) => Object.fromEntries(Object.entries(object || {}).map(([k, v]) => [k, fn(v, k)]));

/** The id as a whole number: a mistyped one with a digit missing is inside the real one. */
const holdsId = (text, id) => new RegExp(`(?<!\\d)${id}(?!\\d)`).test(text);

/**
 * A username in the form the list keeps it. It cannot be read there, but the bot knows the name again when it sees it:
 * a backup of the facts that is put back has only names, and the bot must not need them in plain text for that.
 */
const markOf = (id, name) => crypto.createHash('sha256').update(`${id} ${name}`).digest('hex').slice(0, 16);

/** "ana (via suggestion)" and "ana (at approval)" are both ana. */
const nameIn = (credit) => String(credit || '').replace(/ \((?:via [^)]*|at approval)\)$/, '');
const isName = ({ id, names, marks = [] }, name) => names.includes(name) || (marks.length > 0 && marks.includes(markOf(id, name)));
const isTheirName = (who, credit) => typeof credit === 'string' && credit !== '' && isName(who, nameIn(credit));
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

/** Every way a fact names who it is from: `added_by`, and what topics have beside it: `all_star_added_by`, `added_by_community`. */
const isCredit = (key) => /(?:^|_)added_by(?:_|$)/.test(key);

/** Not looked for inside a sentence: they are in too many ordinary words. The answer says so. */
const isShort = (name) => name.length <= 3;
/** Their name inside a sentence. Nobody but a person can say whether it is them, so it is only pointed out. */
function named(data, who, where) {
    const names = who.names.filter((n) => !isShort(n)).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!names.length) return { key: 'named', n: 0 };
    const inText = new RegExp(`(?<![\\p{L}\\p{N}_.])(?:${names.join('|')})(?![\\p{L}\\p{N}_])`, 'iu');
    const found = [...new Set(findTexts(data, (text, key) => !isCredit(key) && !/(?:^|_)by$|^username$|ByName$/.test(key) && inText.test(text)).map(where))];
    return { key: 'named', n: found.length, stays: true, text: `their username is a word in ${count(found.length, 'entry', 'entries')} (${found.slice(0, 5).join(', ')}${found.length > 5 ? ', …' : ''}): change by hand only what means this member` };
}

// ── The places ──────────────────────────────────────────────────────────────
// look(data, who): items { key, n, text }, and `stays: true` for what is left on purpose, `byName: true` for
// what was found by a username alone, `official: true` for what stays without their name because it is about somebody
// else, `undecided: true` for what an official has to decide before it can go. clean(data, who): the new content. Neither changes `data`.

/** In the place of whoever gave a thank-you. Two who are forgotten must not look like one: ben gets one point a day from each. */
const giverOf = (id) => markOf(id, '');
/** "ana>ben" is that ana thanked ben today. Ben keeps his point, so the pair stays, without ana. See countable(). */
function withoutGiver(pair, id) {
    const [giver, thanked] = pair.split('>');
    return thanked === id ? [] : [giver === id ? `${giverOf(id)}>${thanked}` : pair];
}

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
        ...(data.thanksToday ? { thanksToday: mapValues(data.thanksToday, (pairs) => (Array.isArray(pairs) ? pairs.flatMap((p) => withoutGiver(String(p), id)) : pairs)) } : {}),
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
/** Only a username says that it was them. */
const byNameOnly = (r, who) => r.approvedBy !== who.id;
const checkedIt = (r, who) => ((r.approvedBy === who.id || (!r.approvedBy && isTheirName(who, r.approvedByName)) || isTheirName(who, r.reviewed_by)) && isOld(who, r.reviewed_at))
    || (isTheirName(who, r.edited_by) && isOld(who, r.edited_at));

/** With "Save for Arch AI", for the message of somebody else. */
const savedIt = (r, who) => r.savedBy === who.id && r.userId !== who.id && isOld(who, r.at);

function namelessRecord(record, who) {
    let r = record;
    if (wroteIt(r, who)) {
        // `saved_from` leads to their message, and who saved it is nobody's business once it is from "a member".
        const { userId: _, screenshot_url: __, saved_from: ___, savedBy: ____, savedByName: _____, ...rest } = r;
        // Theirs were the first words. What was accepted is what somebody made of them, and that stays like any other fact.
        if (r.source === 'message') delete rest.original_text;
        const { id, at, archiveId } = r;
        r = r.status === 'approved' ? { ...rest, by: NAMELESS }
            : { id, text: '', by: NAMELESS, at, status: 'rejected', ...(archiveId === undefined ? {} : { archiveId }) };
    }
    if (savedIt(r, who)) { const { savedBy: _, savedByName: __, ...rest } = r; r = rest; }
    if (checkedIt(r, who)) {
        if (r.approvedBy === who.id || isTheirName(who, r.approvedByName)) r = { ...r, approvedBy: NO_ID, approvedByName: renamed(r.approvedByName, AN_OFFICIAL) };
        for (const field of ['reviewed_by', 'edited_by']) if (isTheirName(who, r[field])) r = { ...r, [field]: renamed(r[field], AN_OFFICIAL) };
    }
    return r;
}

const suggestionsPlace = {
    title: 'Suggestions',
    look(data, who) {
        const records = data.filter(Boolean), all = records.filter((r) => wroteIt(r, who));
        const theirs = all.filter((r) => r.userId), loose = all.filter((r) => !r.userId);
        const of = (...states) => theirs.filter((r) => states.includes(r.status)).length;
        const waiting = of('pending'), accepted = of('approved'), down = theirs.length - waiting - accepted;
        const looseWaiting = loose.filter((r) => r.status === 'pending').length;
        const saved = records.filter((r) => savedIt(r, who)).length;
        const seen = records.filter((r) => checkedIt(r, who)), seenLoose = seen.filter((r) => byNameOnly(r, who)).length, checked = seen.length - seenLoose;
        return [
            { key: 'accepted', n: accepted, text: `${accepted} accepted` },
            { key: 'waiting', n: waiting, text: `${waiting} waiting for a decision` },
            { key: 'down', n: down, text: `${down} turned down` },
            { key: 'saved', n: saved, text: `${count(saved, 'message')} of others that they saved for Arch AI` },
            { key: 'checked', n: checked, official: true, text: `${checked} that they checked or edited as an official` },
            { key: 'loose', n: loose.length, byName: true, text: `${count(loose.length, 'suggestion')} with their name and no id${looseWaiting ? ` (${looseWaiting} waiting for a decision)` : ''}` },
            { key: 'checkedLoose', n: seenLoose, official: true, byName: true, text: `their name on ${count(seenLoose, 'suggestion')} as the official who checked or edited it` },
            tags(records, who),
            named(records, who, ([i]) => `#${records[i].id}`),
        ];
    },
    clean: (data, who) => untagged(data.map((r) => (r ? namelessRecord(r, who) : r)), who),
};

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
    look({ entries = [] }, who) {
        const { id } = who;
        const theirs = entries.filter((e) => e.userId === id), of = (status) => theirs.filter((e) => e.status === status).length;
        const board = of('approved'), waiting = of('pending'), old = theirs.length - board - waiting;
        const checked = entries.filter((e) => e.reviewedBy === id || e.removedBy === id).length;
        return [
            { key: 'board', n: board, text: `${board} approved` },
            { key: 'waiting', n: waiting, text: `${waiting} waiting for a decision` },
            { key: 'old', n: old, text: `${old} turned down, replaced or removed` },
            { key: 'checked', n: checked, official: true, text: `${checked} that they checked or removed as an official` },
            // In the reason an official typed. Theirs go as a whole.
            tags(entries.filter((e) => e.userId !== id), who),
            named(entries, who, ([i]) => `R${entries[i].id}`),
        ];
    },
    /** The number stays, without anything else, so that no later record gets it. */
    clean: (data, who) => untagged({
        ...data,
        entries: (data.entries || []).map((e) => {
            const { id } = who;
            if (e.userId === id) return { id: e.id, type: e.type, status: 'deleted' };
            let kept = e;
            if (e.reviewedBy === id) kept = { ...without(kept, 'reviewedBy'), reviewedByName: AN_OFFICIAL };
            if (e.removedBy === id) kept = { ...without(kept, 'removedBy'), removedByName: AN_OFFICIAL };
            return kept;
        }),
    }, who),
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

const VOTE_KIND = { open: 'open vote', past: 'closed vote', trials: 'closed test vote', drafts: 'setup' };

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
            named(without(data, 'quiet'), who, ([list, i]) => `${VOTE_KIND[list] || list} ${i + 1}`),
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

// Who rated an answer is in there since 3.49.3, and was until 3.49.1 without the id. The answers have names in them too: under an
// opinion the AI is told "(by ana)" and says it like that, so these are credits and go. Any other mention is only pointed out.
const ratedIt = (r, who) => (r.userId ? r.userId === who.id : isTheirName(who, r.username));
const CREDIT_IN_ANSWER = /(\(by )([a-z0-9._]{2,32})(?=[ )]|$)/g;
const uncredited = (text, who) => text.replace(CREDIT_IN_ANSWER, (all, by, name) => (isName(who, name) ? by + NAMELESS : all));

const ratingsPlace = {
    title: 'Rated answers',
    look(data, who) {
        const ratings = data.filter(isObject), theirs = ratings.filter((r) => ratedIt(r, who)), loose = theirs.filter((r) => !r.userId).length;
        const credits = findTexts(data, (text) => uncredited(text, who) !== text).length;
        return [
            { key: 'rated', n: theirs.length - loose, text: `${count(theirs.length - loose, 'answer')} they rated` },
            { key: 'ratedLoose', n: loose, byName: true, text: `their name on ${count(loose, 'rating')}` },
            { key: 'credits', n: credits, byName: true, text: `their name as the source in ${count(credits, 'answer')}` },
            tags(data, who),
            named(mapTexts(data, (text) => uncredited(text, who)), who, ([i]) => `rating ${i + 1}`),
        ];
    },
    /** The rating stays: it says something about an answer. */
    clean: (data, who) => untagged(mapTexts(data.map((r) => (isObject(r) && ratedIt(r, who) ? without(without(r, 'userId'), 'username') : r)), (text) => uncredited(text, who)), who),
};

// Pictures that members send in for a vote. The officials have each one in a message, which has to go as well, so
// removeMember() in lib/picture-collect-desk.js comes first. What it could not save makes the whole command stop.
const collectPlace = {
    title: 'Pictures for a vote',
    look({ collection }, who) {
        if (!collection) return [];
        const { id } = who, sent = collection.entries.filter((e) => e.by === id).length;
        return [
            { key: 'sent', n: sent, text: `${count(sent, 'picture')} they sent in` },
            { key: 'tries', n: Object.hasOwn(collection.tries, id) ? 1 : 0, text: 'how often they sent one in' },
            { key: 'started', n: collection.by === id ? 1 : 0, text: 'that they asked the members for pictures' },
            tags(collection, who),
            named(collection.entries.filter((e) => e.by !== id), who, () => 'a picture of somebody else'),
        ];
    },
    clean: (data, who) => untagged(data.collection ? { ...data, collection: withoutMember(data.collection, who.id) } : data, who),
};

// Who asked for a guild role, for 30 days after the answer. The officials have it in posts, which are written again: so
// removeMember() in lib/open-requests-desk.js comes first. A request of somebody else that they answered stays, without them.
const requestsPlace = {
    title: 'Requests for a guild role',
    look(data, { id }) {
        const theirs = data.requests.filter((r) => r.userId === id), others = data.requests.filter((r) => r.userId !== id);
        const open = theirs.filter((r) => !r.closed).length, closed = theirs.length - open;
        const put = others.filter((r) => r.by === id).length, answered = others.filter((r) => r.closed && r.closed.by === id).length;
        return [
            { key: 'open', n: open, text: `${open} waiting for an answer` },
            { key: 'closed', n: closed, text: `${closed} closed` },
            { key: 'put', n: put, official: true, text: `${count(put, 'member')} they put on the list as an official` },
            { key: 'answered', n: answered, official: true, text: `${answered} that they answered as an official` },
        ];
    },
    clean: (data, { id }) => requests.withoutMember(data, id),
};

// Who joined in the last 7 days. removeMember() in lib/newcomers-desk.js comes first: it stops a welcome that is not done,
// and asks Discord whether they left, for the numbers of the week.
const STEP_NAMES = { role: 'the ArchAddict role', general: 'the post in #general', hello: 'the line in #cross-server', dm: 'the private message' };
const newcomersPlace = {
    title: 'New members',
    look({ people }, { id }) {
        const row = isObject(people) && Object.hasOwn(people, id) && isObject(people[id]) ? people[id] : null;
        if (!row) return [];
        const todo = Array.isArray(row.todo) ? row.todo : [], wrote = row.wrote ? 'that they wrote something since' : 'that they have not written anything yet';
        return [
            { key: 'joined', n: 1, text: `when they joined${row.uncounted ? '' : `, and ${wrote} (they stay in the numbers of that week, which have no names)`}` },
            { key: 'welcome', n: todo.length ? 1 : 0, text: `the rest of their welcome: ${todo.map((step) => STEP_NAMES[step]).join(', ')}` },
        ];
    },
    clean: (data, { id }) => newcomers.withoutMember(data, id),
};

// Who wrote in the trap channel, until 30 days after it ended. removeMember() in lib/trap-channel-desk.js comes first: what
// it is doing about them ends, and the posts are written again. A case that is not over stays, whatever happens: it is
// what keeps a spam bot muted, and what the buttons of the officials are about.
const trapPlace = {
    title: 'Trap channel',
    look({ cases }, who) {
        const { id } = who, theirs = cases.filter((k) => k.userId === id), decided = cases.filter((k) => k.end && k.end.by === id).length;
        const open = theirs.filter((k) => !k.end).length, over = theirs.filter(trap.isOver).length, closing = theirs.length - open - over;
        return [
            { key: 'open', n: open, undecided: true, text: `${count(open, 'case')} that nobody has decided yet` },
            { key: 'closing', n: closing, text: `${count(closing, 'case')} that ${closing === 1 ? 'is' : 'are'} over, but ${closing === 1 ? 'its post does' : 'their posts do'} not say so yet` },
            { key: 'over', n: over, text: `${count(over, 'case')} that ${over === 1 ? 'is' : 'are'} over` },
            { key: 'decided', n: decided, official: true, text: `${count(decided, 'case')} they decided as an official` },
            tags(cases, who),
        ];
    },
    clean: (data, who) => untagged(trap.withoutMember(data, who.id), who),
};

// The quiz. removeMember() in lib/quiz-desk.js comes first: a result or a new badge that is being posted ends before the file is
// cleaned. The counts are also in the file with the badges, and every start sets them there from this one, so both have to go.
const quizPlace = {
    title: 'Quiz',
    look({ open, past, players = {}, news = [] }, { id }) {
        const answers = open.filter((r) => Object.hasOwn(r.players, id)).length, results = past.filter((e) => e.players.some((p) => p.id === id)).length;
        const own = Object.hasOwn(players, id) ? players[id] : null, badges = news.filter((x) => x.userId === id).flatMap((x) => x.lines).length;
        return [
            { key: 'answers', n: answers, text: `their answers in ${count(answers, 'open quiz', 'open quizzes')}` },
            { key: 'results', n: results, text: `how many questions they had right in ${count(results, 'closed quiz', 'closed quizzes')} (${results === 1 ? 'the number stays' : 'the numbers stay'}, without who it was)` },
            { key: 'counts', n: own ? 1 : 0, text: own && `their counts (${count(own.rounds, 'quiz', 'quizzes')} finished, ${own.perfect} with every answer right, ${own.wins} won)` },
            { key: 'news', n: badges, text: `${count(badges, 'new badge')} that ${badges === 1 ? 'has' : 'have'} not been announced yet` },
        ];
    },
    clean: (data, { id }) => quizzes.withoutMember(data, id),
};

// Giveaways, until 7 days after the draw. removeMember() in lib/giveaway-desk.js comes first: it lets a draw or a result that is on
// its way end, and looks for a result that is in the channel without the bot knowing. A giveaway of somebody else stays as it was drawn.
const giveawayPlace = {
    title: 'Giveaways',
    look(data, who) {
        const { id } = who, theirs = data.all.filter((g) => g.by === id), entered = data.all.filter((g) => g.entries.includes(id)).length;
        const won = data.all.filter((g) => giveaways.winnersOf(g).includes(id)), running = theirs.filter((g) => !giveaways.isOver(g));
        const previews = data.drafts.filter((d) => d.by === id).length;
        const numbers = (all) => all.filter((g) => !g.test).map((g) => `#${g.n}`);                     // a test has no prize, so nobody has to do anything
        return [
            { key: 'entered', n: entered, text: `${entered} they entered` },
            { key: 'won', n: won.length, numbers: numbers(won), text: `${won.length} they won` },
            { key: 'running', n: running.length, numbers: numbers(running), official: true, text: `${running.length} they started that ${running.length === 1 ? 'has' : 'have'} no result yet` },
            { key: 'started', n: theirs.length - running.length, official: true, text: `${theirs.length - running.length} they started that ${theirs.length - running.length === 1 ? 'is' : 'are'} over` },
            { key: 'previews', n: previews, text: `${count(previews, 'preview')} of theirs` },
            tags(data, who),
            named(data, who, ([list, k]) => (list === 'all' ? `#${data.all[k].n}` : 'a preview')),
        ];
    },
    clean: (data, who) => untagged(giveaways.withoutMember(data, who.id), who),
};

// What Arch AI could not answer, for 30 days. Nobody saved who asked it, and tags are taken out before. So only a name that
// somebody typed as a word can be in there, and that is pointed out like in every text. `!questions remove` takes one away.
const questionsPlace = {
    title: 'Questions Arch AI could not answer',
    look: (data, who) => [tags(data, who), named(data, who, ([, i]) => `question ${data.questions[i].id}`)],
    clean: (data, who) => untagged(data, who),
};

const PLACES = {
    achievements: achievementsPlace,
    'monthly-award': awardPlace,
    suggestions: suggestionsPlace,
    knowledge: knowledgePlace,
    'server-records': recordsPlace,
    'picture-vote': picturePlace,
    'picture-collect': collectPlace,
    'open-requests': requestsPlace,
    newcomers: newcomersPlace,
    'trap-channel': trapPlace,
    quiz: quizPlace,
    giveaway: giveawayPlace,
    'open-questions': questionsPlace,
    // Their picks in a vote that is open, and a hero they typed. A closed one has no ids.
    'hero-vote': {
        title: 'Hero vote',
        look(data, { id }) {
            const n = ['open', 'trial'].filter((key) => data[key] && Object.hasOwn(data[key].ballots || {}, id)).length;
            return [{ key: 'picks', n, text: `their picks in ${count(n, 'open hero vote')}` }];
        },
        clean(data, { id }) {
            const open = data.open && heroWithout(data.open, id), trial = data.trial && heroWithout(data.trial, id);
            return open === data.open && trial === data.trial ? data : { ...data, open, trial };
        },
    },
    'year-awards': {
        title: 'Year awards',
        look({ awards = {} }, { id }) {
            const n = Object.values(awards).flat().filter((w) => w.id === id).length;
            return [{ key: 'awards', n, text: `${count(n, 'award')} of 2026 (the post in #achievements stays: edit it by hand)` }];
        },
        clean: (data, { id }) => ({ ...data, awards: Object.fromEntries(Object.entries(data.awards || {}).map(([award, list]) => [award, list.filter((w) => w.id !== id)])) }),
    },
    'year-cards': {
        title: 'My 2026',
        look: ({ members = {} }, { id }) => [{ key: 'year', n: Object.hasOwn(members, id) ? 1 : 0, text: 'the numbers on their card of 2026' }],
        clean: (data, { id }) => ({ ...data, members: without(data.members || {}, id) }),
    },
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
    feedback: ratingsPlace,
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
    'sync-report-state': 'when the last weekly backup went out, and which week of new members it had',
    'lane-reminder': 'since when it is on, and the ids of the bot\'s own posts; not who turned it on',
    'event-list': 'ids of the bot\'s own events in the event list of the server; who pressed "Interested" is only known to Discord',
    menu: 'where the buttons of `!menu post` are: ids of the bot\'s own posts; not who posted them',
    'game-night': 'where the poll is and which evenings it offers; the bot never asks Discord who voted',
    'reaction-role-messages': 'ids of the bot\'s own posts',
    'saved-answers': 'where the bot\'s own posts about suggestions and questions are, and the numbers of those; who and what is in the ledger. The number of a message by a member is there only until the bot has answered it',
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

/** Where their id may still be after cleaning, see picturePlace and trapPlace. */
const MAY_STAY = {
    'picture-vote': /^(?:open\.\d+\.(?:ballots|letters)\.ID|quiet\.\d+|(?:past|trials)\.\d+\.ideas\.\d+\.userId)$/,
    'trap-channel': /^cases\.\d+\.(?:id|userId)$/,
};
/** Is the id somewhere in a file that clean() does not reach? Then the bot saves something this file knows nothing about. */
function hasStray(store, data, who) {
    const holds = (value, at) => {
        if (typeof value === 'string') return holdsId(value, who.id) && !(MAY_STAY[store] || /^$/).test(at.join('.'));
        if (!value || typeof value !== 'object') return false;
        return Object.entries(value).some(([k, v]) => {
            const path = [...at, k === who.id ? 'ID' : k];
            if (holdsId(k, who.id)) return !(MAY_STAY[store] || /^$/).test(path.join('.'));
            return holds(v, path);
        });
    };
    return holds(clean(store, data, who), []);
}

/** Every username that stands beside an id, as [id, name]. */
function namesInFiles(files) {
    const pairs = [];
    const list = (data) => (Array.isArray(data) ? data.filter(Boolean) : []);
    const add = (id, name) => { if (id && id !== NO_ID && name && ![NAMELESS, AN_OFFICIAL].includes(nameIn(name))) pairs.push([String(id), nameIn(name)]); };
    for (const t of Object.values((files.achievements || {}).tracks || {})) for (const [id, u] of Object.entries(t.users || {})) add(id, u.username);
    for (const w of Object.values((files['monthly-award'] || {}).months || {})) if (w) add(w.userId, w.username);
    for (const r of list(files.suggestions)) { add(r.userId, r.by); add(r.approvedBy, r.approvedByName); add(r.savedBy, r.savedByName); }
    for (const r of list(files.feedback)) add(r.userId, r.username);
    for (const e of list((files['server-records'] || {}).entries)) { add(e.userId, e.username); add(e.reviewedBy, e.reviewedByName); add(e.removedBy, e.removedByName); }
    for (const [, info] of list(files['welcome-dm-messages'])) if (info) add(info.userId, info.username);
    for (const [id, u] of Object.entries(files.activity || {})) if (u) add(id, u.username);
    const { open, past, players } = files.quiz || {};
    for (const [id, p] of [...list(open).map((r) => r.players), players].flatMap((all) => Object.entries(all || {}))) if (p) add(id, p.name);
    for (const p of list(past).flatMap((e) => list(e.players))) add(p.id, p.name);
    return pairs;
}

/**
 * The usernames to look for where no id is saved: { names, shared, marks }. A name that also stands beside another account
 * is in `shared` and is not used: nobody can say whose facts those are. The same goes for `marks`, names from an earlier deletion.
 */
function knownNames(files, id, more = [], marks = []) {
    const pairs = namesInFiles(files);
    const all = [...new Set([...more.filter(Boolean), ...pairs.filter(([other]) => other === id).map(([, name]) => name)])];
    const isShared = (name) => pairs.some(([other, theirs]) => other !== id && theirs === name);
    const others = new Set(marks.length ? pairs.filter(([other]) => other !== id).map(([, theirs]) => markOf(id, theirs)) : []);
    return { names: all.filter((n) => !isShared(n)), shared: all.filter(isShared), marks: marks.filter((m) => !others.has(m)) };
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

/**
 * How many setups for a vote that somebody else has open use a picture they sent in. Such a setup has a copy of it, so it
 * cannot start once the picture is gone: outdated() in lib/picture-collect-desk.js.
 */
function openSetups(files, id, now) {
    const { collection } = files['picture-collect'] || {};
    if (!collection) return 0;
    const theirs = new Set(listOf(collection, 'entries').filter((e) => e.by === id && e.picked).map((e) => e.id));
    const open = new Set(listOf(files['picture-vote'] || {}, 'drafts').filter((d) => d.by !== id && !draftIsOver(d, now)).map((d) => d.id));
    return listOf(collection, 'panels').filter((p) => open.has(p.id) && p.entries.some((e) => theirs.has(e))).length;
}

// ── Not counted any more ────────────────────────────────────────────────────

/**
 * The list as it came from the disk, or null when that is no list. It gets repaired by hand, and a start must not break on
 * what somebody left in it: an entry that is none becomes an empty one, so that this person stays on the list.
 */
function readList(saved) {
    const isUsable = ([key, value]) => !['names', 'marks'].includes(key) || Array.isArray(value);
    return isObject(saved) ? mapValues(saved, (entry) => (isObject(entry) ? Object.fromEntries(Object.entries(entry).filter(isUsable)) : {})) : null;
}

const entryOf = (list, id) => (isObject(list) && Object.hasOwn(list, id) ? list[id] : null);
/** Was this person not to be counted at that time? After `back` only what is newer counts, or a rebuild would bring everything back. */
function isOut(list, id, ts) {
    const entry = entryOf(list, id);
    return Boolean(entry) && !(entry.back && ts >= Date.parse(entry.back));
}

/** Is what happened at `ts` from before they were forgotten? That stays true when they are counted again. An entry without a time is one that was repaired by hand: then it is everything. */
function isFromBefore(list, id, ts) {
    const entry = entryOf(list, id);
    return Boolean(entry) && !(ts > Date.parse(entry.at));
}

/** A message without its author. The badges only look at whom it thanked: that point belongs to somebody else. */
const NOBODY = { userId: null, username: null, isReply: false, repliedToUserId: null, attachments: 0 };

/**
 * An event for the badges (lib/history.js), or null when it must not count. A thank-you to somebody on the list gives no
 * point. One from them still does, as their reactions do, or a rebuild would take points from the people they thanked.
 */
function countable(evt, list) {
    const thanks = evt.thankedUserId && !isOut(list, evt.thankedUserId, evt.ts);
    if (isOut(list, evt.type === 'reaction' ? evt.authorId : evt.userId, evt.ts)) return thanks && evt.thankedUserId !== evt.userId ? { ...evt, ...NOBODY, giver: giverOf(evt.userId) } : null;
    return evt.thankedUserId && !thanks ? { ...evt, thankedUserId: null, thankedUsername: null } : evt;
}

/** What stays on the list once everything is deleted. Names from an earlier deletion can come back with a backup too, so their marks stay. */
function doneEntry(id, { at, names = [], marks = [] }) {
    const all = [...new Set([...marks, ...names.map((n) => markOf(id, n))])];
    return { at, ...(all.length ? { marks: all } : {}) };
}

/**
 * The facts and the ledger without what a merge with seeds/ or a backup brought back about somebody on the list. Only by the
 * id and by the names the deletion itself used: a name that was left alone then, because somebody else has it too, stays.
 */
function keepOut(store, data, list) {
    return Object.entries(isObject(list) ? list : {}).reduce((kept, [id, { at, names = [], marks = [] }]) => clean(store, kept, { id, names, marks, until: Date.parse(at) }), data);
}

/**
 * A vote that was open when somebody was forgotten writes down who voted for what when it closes, if it has that option.
 * A closed test vote does not say when it started, so the name goes from all of those. Called for every save of the picture vote. It changes `state` itself, because lib/picture-vote-desk.js goes on with it.
 */
function keepOutOfVotes(state, list) {
    for (const [id, entry] of Object.entries(isObject(list) ? list : {})) {
        for (const key of ['past', 'trials']) {
            if (Array.isArray(state[key])) state[key] = state[key].map((v) => (v && !(v.startedAt >= Date.parse(entry.at)) ? withoutPicker(v, id) : v));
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
    usage: () => 'Usage: `!forget @user` shows what is saved about somebody and changes nothing. `!forget @user real` deletes it. `!forget @user back` counts them again, from zero. For somebody who left, use the number of their account instead of @user, and also for somebody who can read this channel: a tag pings them.',
    wrongChannel: (channelId) => `❌ \`!forget\` only works in <#${channelId}>, because of what it shows.`,
    owner: () => '❌ That is the owner of the bot. The owner cannot be forgotten: the bot needs to know who that is.',
    bot: () => '❌ That is a bot. Nothing is saved about bots.',
    noAnswer: () => '❌ Discord did not say who that is, so nothing was changed. Try again in a minute.',
    busy: () => '⏳ Member of the Month is being worked out right now. Nothing was changed. Try again in a few minutes.',
    stopped: () => '❌ That stopped halfway (the reason is in the log). `!forget @user` shows what is still there. Type the same command again to finish it.',
    notStarted: () => `❌ ${fileName(LIST_STORE)} could not be saved, so nothing was deleted. Try again in a minute.`,
    /** `unread`: files that could not be read, so they may be in there. */
    unknown: (unread) => ['❌ Discord knows no account with this number, and it is in none of the files. Nothing was changed. Is a digit missing?', ...text.unread(unread)],
    listChanged: () => `❌ ${fileName(LIST_STORE)}, the list of who is not counted, is not the one the bot is working with. Nothing was changed. Until a restart \`!forget\` can only look, because saving the list now would lose what is in the file. Restart the bot, then type it again.`,
    listBroken: () => `❌ ${fileName(LIST_STORE)}, the list of who is not counted, is damaged. Nothing was changed. Until it is repaired \`!forget\` can only look, because saving the list now would lose everybody on it. See docs/FORGET-A-MEMBER.md.`,
    back: () => '✅ The bot counts them again. They start at zero: what they wrote before now stays out, also after `!achievements rebuild`.',
    backNotYet: () => '❌ Their deletion is not finished, so they would not start at zero. Nothing was changed. Type `!forget @user real` first.',
    notOut: () => 'ℹ️ They are counted already, so nothing was changed.',
    backNotSaved: () => `❌ ${fileName(LIST_STORE)} could not be saved, so nothing was changed. Try again in a minute.`,

    /** In every answer. `publicCode`: from inPublicCode(). `copies`: old files on the volume that still have them. */
    notReached({ publicCode, copies }) {
        const { facts, suggestions, key } = publicCode;
        const inCode = [facts && count(facts, 'fact'), suggestions && count(suggestions, 'suggestion')].filter(Boolean).join(' and ');
        return [
            `**Not reached:** other posts in channels, the web pages of votes, private messages, logs, the weekly backups, and the public code on GitHub${inCode ? ` (${inCode} of theirs there` : ' (nothing of theirs in the facts and suggestions there'}; its changelog, docs and tests were not searched).`,
            ...(key ? [`Their entry ${key} in \`CONTRIBUTORS\`, in Railway and in the \`.env\`, is not touched either. Leave it there until the public code is clean: docs/FORGET-A-MEMBER.md.`] : []),
            ...(copies.length ? [`Old copies on the volume still have them. Delete these by hand: ${copies.map((c) => `\`${c}\``).join(', ')}.`] : []),
        ];
    },
    shared: (names) => (names.length ? [`⚠️ ${names.map((n) => `**${plain(n)}**`).join(', ')} is also the name of another account in the files. Facts with only that name are left alone.`] : []),
    /** `n`: from openSetups(). */
    setups: (n) => (n ? [`⚠️ A picture of theirs is in ${count(n, 'open setup')} for a vote. Without it ${n === 1 ? 'that setup' : 'those setups'} cannot start: \`!picvote new\` has to be typed again.`] : []),
    short: (names) => (names.some(isShort) ? [`A name with three letters or fewer (${names.filter(isShort).map(plain).join(', ')}) is not looked for inside texts.`] : []),
    unread: (stores) => (stores.length ? [`❌ ${stores.map(fileName).join(', ')} could not be read, so nobody knows what is in there. See docs/FORGET-A-MEMBER.md.`] : []),
    roles: ({ mine, ask }) => [
        ...(mine.length ? [`Roles the bot gave them, which go too: ${bold(mine)}.`] : []),
        ...(ask.length ? [`Roles to look at yourself, because the files do not say that the bot gave them: ${bold(ask)}.`] : []),
    ],

    /** They have an open request for a guild role. */
    waits: (found) => (found.some((p) => p.store === 'open-requests' && p.items.some((i) => i.key === 'open')) ? ['⚠️ They are waiting for a guild role right now. Answer that first, or nobody sees it any more until they press ⚔️ again or an official types `!waiting @user`.'] : []),
    /** They have an open case in the trap channel. Without it nobody would look at them any more, so `!forget` leaves it alone. */
    undecided: (found) => (found.some((p) => p.items.some((i) => i.undecided)) ? ['⚠️ They wrote in the trap channel, and no official has decided about that yet. This command does not touch that, and no mute either. Decide it first, with the buttons under the post for the officials. Then type `!forget @user real`.'] : []),
    /** What an official has to know about the giveaways they won or started: nothing here happens by itself. */
    giveaways(found) {
        const numbersOf = (key) => found.filter((p) => p.store === 'giveaway').flatMap((p) => p.items).filter((i) => i.key === key).flatMap((i) => i.numbers);
        const names = (all) => `giveaway${all.length > 1 ? 's' : ''} ${giveaways.listed(all)}`, running = numbersOf('running'), won = numbersOf('won');
        return [
            ...(running.length ? [`⚠️ They started ${names(running)}, and ${running.length > 1 ? 'the results are' : 'its result is'} not out yet. Without their name ${running.length > 1 ? 'they tell' : 'it tells'} the winners to ask an official for the prize. Make sure that somebody has it.`] : []),
            ...(won.length ? [`⚠️ They won ${names(won)}. Nobody else gets ${won.length > 1 ? 'those prizes' : 'that prize'} by itself. \`!giveaway reroll ${won[0].slice(1)}\` draws one more winner, up to 7 days after the draw.`] : []),
        ];
    },
    /** `n`: from removeMember() in the desk that wrote the posts. Not "them": it can be a post about somebody who was forgotten before. */
    posts: (n, about = 'requests for a guild role') => (n ? [`⚠️ ${count(n, 'post')} about ${about} could not be changed yet, so ${n === 1 ? 'it' : 'they'} may still show somebody who was forgotten. The bot tries that again by itself.`] : []),

    strays: (stores) => (stores.length ? [`❌ The number of their account is in ${stores.map(fileName).join(', ')}, in a place this command does not know. It needs a look at the code.`] : []),

    show({ who, shared, found, unread, strays, roles, memory, setups, publicCode, copies, entry }) {
        const [name] = [...who.names, ...shared];
        const byName = only(found, (i) => i.byName).flatMap((p) => p.items.map((i) => i.text));
        const goes = only(found, (i) => !i.stays && !i.undecided), stays = only(found, (i) => i.stays), deletes = goes.length > 0 || memory > 0;
        const counted = !entry || entry.back;
        return [
            `🔎 **Saved about ${name ? plain(name) : 'this account'}.** Nothing was changed.`,
            ...(deletes ? bullets(goes) : ['• Nothing that can be deleted.']),
            ...(memory ? ['• **Until the next restart:** things like their last questions to the AI'] : []),
            ...(byName.length ? [`Found by the username alone${who.names.length ? ` (${who.names.map(plain).join(', ')})` : ''}, because no id is saved there: ${byName.join(', ')}.`] : []),
            ...text.short(who.names), ...text.shared(shared), ...text.unread(unread), ...text.strays(strays),
            ...(entry && entry.names ? ['⚠️ A `!forget @user real` for them was not finished. Type it again.'] : []),
            '',
            ...(deletes ? ['`!forget @user real` deletes this. Facts, opinions, accepted suggestions and ratings stay in the bot, without the name. Suggestions that wait or were turned down lose their words. Records leave the board, and the one before takes the place again.'] : []),
            ...(only(goes, (i) => i.official).length ? ['What they did as an official stays, without the name.'] : []),
            ...text.waits(found), ...text.undecided(found), ...text.giveaways(found), ...text.setups(setups), ...text.roles(roles),
            ...(stays.length ? ['**Stays:**', ...bullets(stays)] : []),
            counted ? 'After `!forget @user real` the bot does not count them any more, until `!forget @user back`.' : 'The bot does not count them. `!forget @user back` changes that.',
            '',
            ...text.notReached({ publicCode, copies }),
        ];
    },

    done({ who, before, after, unread, failed, strays, listFailed, roles, memory, setups, posts, trapPosts, shared, publicCode, copies }) {
        const deleted = gone(before, after), left = only(after, (i) => !i.stays), stays = only(after, (i) => i.stays);
        const finished = isFinished({ after, unread, failed, strays, listFailed });
        return [
            finished ? '🧹 **Forgotten.** Checked again in the files.' : '⚠️ **Not finished.** Type the same command again. What is done stays done.',
            ...(failed.length ? [`❌ Could not be saved: ${failed.map(fileName).join(', ')}.`] : []),
            ...(listFailed ? [`❌ ${fileName(LIST_STORE)} could not be saved, and it still has their name.`] : []),
            ...text.unread(unread),
            ...(left.length ? ['**Still there:**', ...bullets(left)] : []),
            ...(left.some((p) => p.items.some((i) => i.key === 'ideas')) ? ['An idea that is still there is on a post that could not be changed.'] : []),
            ...text.undecided(left),
            ...text.strays(strays),
            ...(deleted.length || memory ? ['**Deleted:**', ...bullets(deleted), ...(memory ? ['• **Until the next restart:** things like their last questions to the AI'] : [])] : ['There was nothing to delete.']),
            ...(deleted.some((p) => ['knowledge', 'suggestions', 'feedback'].includes(p.store)) ? ['Facts, opinions, accepted suggestions and ratings are still in the bot, without the name.'] : []),
            ...(only(deleted, (i) => i.official).length ? ['What they did as an official is still there, without the name.'] : []),
            ...text.posts(posts), ...text.posts(trapPosts, 'the trap channel'), ...text.giveaways(before), ...text.setups(setups),
            ...(roles.taken.length ? [`Roles taken off: ${bold(roles.taken)}.`] : []),
            ...(roles.failed.length ? [`❌ Take these roles off yourself, Discord said no: ${bold(roles.failed)}.`] : []),
            ...(roles.ask.length ? [`Look at these roles yourself, the files do not say that the bot gave them: ${bold(roles.ask)}.`] : []),
            ...text.short(who.names), ...text.shared(shared),
            ...(stays.length ? ['**Left on purpose:**', ...bullets(stays)] : []),
            finished
                ? 'The bot does not count them any more. For that it keeps a list with the number of their account, the date, and a code made from their username, to know the name again in an old backup. `!forget @user back` counts them again, from zero.'
                : `The bot does not count them any more.${who.names.length ? ' Until this is finished, the list it keeps for that has their username too.' : ''}`,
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
    look, clean, hasStray, holdsId, markOf, isTheirName, knownNames, inPublicCode, openSetups,
    readList, isOut, isFromBefore, countable, doneEntry, keepOut, keepOutOfVotes, isFinished, isUnfinished, pages, text,
};
