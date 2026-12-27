'use strict';

// ── Open requests: the rules and the texts ──────────────────────────────────
// A member presses ⚔️ under the welcome message, because they are in one of our guilds
// and want its role. Until v3.53.0 that made one post for the officials, and nobody
// noticed when it got no answer. Now each of these requests stays open until it has one:
// its post has buttons, and once a day a list shows everybody who is still waiting.
//
// Pure: no discord.js, no files. lib/open-requests-desk.js does the talking.
//
// The state, in data/open-requests.json:
//   requests  { id, userId, at, via, by?, again?, closed? }
//             via     'reaction' (the ⚔️) or 'official' (`!waiting @user`, and `by` is who typed it)
//             again   when they last pressed ⚔️, if that was more than once
//             closed  { how, at, guild?, by?, over? }. how: 'given' (an official gave the role), 'handled' (an official
//                     took them off: taken care of in another way), 'removed' (an official took them off: wrong, or
//                     not allowed), 'verified' (they have the role, however they got it) or 'left' (the server)
//                     over: after 'handled' or 'removed' they had the role, or were gone from the server
//   posts     { key, ids, channelId, messageId, done, at, list?, day?, drop? }, in the order they were made
//             ids     the requests it shows. `list`: it is the list, and `day` the day it is for
//             done    how many of them were closed when the post was last written. -1: somebody on it was
//                     forgotten since then, so it has to be written again in any case
//             drop    a newer list has taken its place, so it has to go
//   day       the last day whose list is done
//   adopted   when the requests from before there was a list were taken over
//   deletions how many times `!forget` took requests out. No request can say that any more, see ask() in the desk
//
// A request is open and then closed, never the other way round: whoever asks again gets a new one.
// That is why counting is enough to know whether a post still says the right thing.
//
// `!forget` takes the requests of a member out, and an official who is forgotten out of the requests of the others:
// `by` and `closed.by` are not there any more then, and the texts say "an official". Nothing else about them changes.

const { dayKey } = require('./schedule');
const { GUILDS, escapeMarkdown } = require('./guild-verify');

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const ZONE = 'America/Los_Angeles';

/** The list comes at 9 in the morning, Pacific time. */
const LIST_HOUR = 9;
/** A request with a post of its own that is younger than this is not on the list of the day. */
const FRESH_MS = 12 * HOUR_MS;
/** For this long after a ⚔️, another one of the same member does not go to the officials. */
const AGAIN_MS = 7 * DAY_MS;
/** How long a closed request is kept. The privacy page says so too. */
const KEEP_MS = 30 * DAY_MS;

/** Discord's limits for one message with components. */
const MAX_PARTS = 40, MAX_TEXT = 4000;
/** Members with buttons on one list. Each takes 6 parts: the line, the row and four buttons. Box, title and last lines take 3. */
const ROWS = Math.floor((MAX_PARTS - 3) / 6);
/** Lines about closed requests on one list, the newest ones. */
const DONE_LINES = 12;

const COMPONENTS_V2 = 1 << 15;
const TYPE = { row: 1, button: 2, text: 10, container: 17 };
const COLOR = { waiting: 0xe67e22, done: 0x2ecc71 };
const NO_PINGS = { parse: [] };

/**
 * What a button does. `via` is the command that does the same. The two without a guild only take the name off the list,
 * and which one it was is all that tells "verified elsewhere" from "should never have been on it" later: `off` is what
 * is saved as `closed.how`.
 */
const ACTIONS = {
    xyian: { label: 'XYIAN', style: 1, guild: GUILDS.xyian, via: 'newxy' },
    projectxy: { label: 'ProjectXY', style: 3, guild: GUILDS.projectxy, via: 'newpxy' },
    handled: { label: 'Handled', style: 2, via: 'waiting', off: 'handled' },
    remove: { label: 'Remove', emoji: { name: '🗑️' }, style: 4, via: 'waiting', off: 'removed' },
};
/** An official took them off the list without a role. */
const isOff = (closed) => closed?.how === 'handled' || closed?.how === 'removed';

const emptyState = () => ({ requests: [], posts: [] });

// ── Requests ────────────────────────────────────────────────────────────────

const find = (state, id) => state.requests.find((r) => r.id === id) || null;
/** Everybody without an answer, whoever has waited longest first. */
const waiting = (state) => state.requests.filter((r) => !r.closed).sort((a, b) => a.at - b.at);
const openOf = (state, userId) => state.requests.find((r) => r.userId === userId && !r.closed) || null;
const newestOf = (state, userId) => state.requests.filter((r) => r.userId === userId).at(-1) || null;

/** An id for a request or a post. Ids stand on buttons, so none is used twice. */
function newId(state, now) {
    const taken = new Set([...state.requests.map((r) => r.id), ...state.posts.map((p) => p.key)]);
    let t = now;
    while (taken.has(t.toString(36))) t++;
    return t.toString(36);
}

const add = (state, { userId, at, now = at, ...more }) => ({ ...state, requests: [...state.requests, { id: newId(state, now), userId, at, ...more }] });

/**
 * Why a ⚔️ does not go to the officials: 'waiting' (they have it already), 'handled' (one of them pressed "Handled"
 * or "Remove" for it; the member reads the same for both), or null when it does go there. Only asked about somebody without a Guild Verified role. So whoever had it,
 * or was gone from the server, asks for something new. `asked`: what the welcome message says about it.
 */
function heldBack(state, userId, { asked, now }) {
    const last = newestOf(state, userId), closed = last?.closed;
    if (closed && (!isOff(closed) || closed.over)) return null;
    // Whom an official put on the list has not pressed yet. Once that is closed, their first ⚔️ is not another one.
    const at = !last || (closed && last.via === 'official' && !last.again) ? 0 : last.again || last.at;
    return now - Math.max(Number(asked) || 0, at) >= AGAIN_MS ? null : closed ? 'handled' : 'waiting';
}
/** The handled ones that still hold a ⚔️ back. The desk looks whether these members get the role or leave. */
const handledLately = (state, now) => state.requests.filter((r) => isOff(r.closed) && !r.closed.over && now - (r.again || r.at) < AGAIN_MS);
/** They did, so the next ⚔️ asks for something new. Who handled this one stays. */
const setOver = (state, id) => ({ ...state, requests: state.requests.map((r) => (r.id === id ? { ...r, closed: { ...r.closed, over: true } } : r)) });

/** Somebody pressed ⚔️. Whoever is still waiting keeps the place in the list. */
function ask(state, userId, now) {
    const open = openOf(state, userId);
    if (!open) return add(state, { userId, at: now, via: 'reaction' });
    return { ...state, requests: state.requests.map((r) => (r === open ? { ...r, again: now } : r)) };
}

/**
 * Discord refused the post for it: everything as before. Unless somebody answered it in the meantime. Only the time of this
 * ⚔️ is taken back and `before` is not put in its place, because that one can name an official who was forgotten since then.
 */
function takeBack(state, id, key, before) {
    const asBefore = ({ again, ...r }) => (before.again ? { ...r, again: before.again } : r);
    const requests = state.requests.flatMap((r) => (r.id !== id || r.closed ? [r] : before ? [asBefore(r)] : []));
    return { ...withoutPost(state, key), requests };
}

/** The same state when it was closed before. So of two answers the first one counts. */
function close(state, id, { how, guild, by, now }) {
    const request = find(state, id);
    if (!request || request.closed) return state;
    const closed = { how, at: now, ...(guild ? { guild } : {}), ...(by ? { by } : {}) };
    return { ...state, requests: state.requests.map((r) => (r === request ? { ...r, closed } : r)) };
}

/** Once: what was asked before there was a list. `welcomes`: what is saved about the welcome messages, { userId, asked }. */
function takeOver(state, welcomes, now) {
    const newest = new Map();
    for (const { userId, asked } of welcomes) if (userId && Number.isFinite(asked)) newest.set(userId, Math.max(asked, newest.get(userId) || 0));
    let next = { ...state, adopted: now };
    for (const [userId, at] of newest) if (!newestOf(state, userId)) next = add(next, { userId, at, now, via: 'reaction' });
    return next;
}

/** What is old enough goes. The same state when there is nothing to do. A post that may still show somebody who was forgotten stays until it is written again. */
function cleanUp(state, now) {
    const requests = state.requests.filter((r) => !r.closed || now - r.closed.at < KEEP_MS);
    const known = new Set(requests.map((r) => r.id));
    const posts = state.posts.filter((p) => mayShowForgotten(p) || (p.list ? !p.drop || now - p.at < KEEP_MS : p.ids.some((id) => known.has(id))));
    return requests.length === state.requests.length && posts.length === state.posts.length ? state : { ...state, requests, posts };
}

/** Not written again yet since somebody on it was forgotten. */
const mayShowForgotten = (post) => post.done < 0;

/**
 * `!forget`: their requests go. For what they did as an official, the request of the other member stays as it is, only without
 * who it was. Every post that shows one of these has to be written again. The same state when nothing is about them.
 */
function withoutMember(state, userId) {
    const touched = new Set();
    const nameless = (r) => {
        if (r.by !== userId && r.closed?.by !== userId) return r;
        touched.add(r.id);
        const { by, closed, ...rest } = r, { by: closedBy, ...answer } = closed || {};
        return { ...rest, ...(by && by !== userId ? { by } : {}), ...(closed ? { closed: { ...answer, ...(closedBy && closedBy !== userId ? { by: closedBy } : {}) } } : {}) };
    };
    const requests = state.requests.filter((r) => r.userId !== userId || !touched.add(r.id)).map(nameless);
    if (!touched.size) return state;
    const deletions = requests.length < state.requests.length ? { deletions: (state.deletions || 0) + 1 } : {};
    return { ...state, ...deletions, requests, posts: state.posts.map((p) => (p.ids.some((id) => touched.has(id)) ? { ...p, done: -1 } : p)) };
}

// ── The list of the day ─────────────────────────────────────────────────────

/** The day whose list is due now, or null. By the clock on the wall, because twice a year a day has 23 or 25 hours. */
function dueDay(state, now) {
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: 'numeric', hourCycle: 'h23' }).format(now));
    const day = dayKey(now, ZONE);
    return hour >= LIST_HOUR && !(state.day >= day) ? day : null;
}

/** Who is on it. Somebody who asked only just now has a post of their own that is still fresh. */
function forToday(state, now) {
    const withPost = new Set(state.posts.filter((p) => !p.list && p.messageId).flatMap((p) => p.ids));
    return waiting(state).filter((r) => now - r.at >= FRESH_MS || !withPost.has(r.id));
}

// ── Posts ───────────────────────────────────────────────────────────────────

const withoutPost = (state, key) => ({ ...state, posts: state.posts.filter((p) => p.key !== key) });
const setPost = (state, key, change) => ({ ...state, posts: state.posts.map((p) => (p.key === key ? { ...p, ...change } : p)) });
const withoutLists = (posts) => posts.map((p) => (p.list && p.messageId && !p.drop ? { ...p, drop: true } : p));

/** The post is there. A list takes the place of the ones before it, and its day is done. */
function posted(state, key, messageId) {
    const post = state.posts.find((p) => p.key === key);
    if (!post) return state;
    const next = setPost(state, key, { messageId });
    if (!post.list) return next;
    const newest = next.posts.filter((p) => p.list && p.messageId).at(-1).key;
    return {
        ...next, ...(post.day > (state.day || '') ? { day: post.day } : {}),
        posts: next.posts.map((p) => (p.key === newest ? p : withoutLists([p])[0])),
    };
}

/** How many requests on this post are closed. One that is no longer kept was closed too, or its member was forgotten. */
const doneOn = (state, post) => post.ids.filter((id) => { const r = find(state, id); return !r || r.closed; }).length;
/** Nobody has waited long enough for the list of this day: there is none. One from before goes too, unless `!waiting` made it for somebody who is still waiting. */
const nobodyToday = (state, day) => ({ ...state, day, posts: state.posts.flatMap((p) => (doneOn(state, p) < p.ids.length ? p : withoutLists([p]))) });

/** Does it say something that is no longer right? */
const isStale = (state, post) => Boolean(post.messageId) && (Boolean(post.drop) || doneOn(state, post) > post.done);

/** Every button names its post too. That is how the bot finds a post again whose id it never got. */
const buttonId = (request, action, post) => `gv:${request.id}:${action}:${post.key}`;
const readButton = (customId) => {
    const [, id, action, key] = /^gv:([a-z0-9]+):([a-z]+):([a-z0-9]+)$/.exec(customId) || [];
    return Object.hasOwn(ACTIONS, action) ? { id, action, key } : null;
};
const isPost = (message, post) => JSON.stringify(message.components || []).includes(`:${post.key}"`);

const buttons = (request, post) => ({
    type: TYPE.row,
    components: Object.entries(ACTIONS).map(([action, { label, style, emoji }]) => ({ type: TYPE.button, style, label, ...(emoji ? { emoji } : {}), custom_id: buttonId(request, action, post) })),
});

// ── What officials read ─────────────────────────────────────────────────────

const ago = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;
const tag = (userId) => `<@${userId}>`;
/** Who answered, or put somebody on the list. An official who was forgotten since then has no name here any more. */
const official = (by, start = 'an') => (by ? tag(by) : `${start} official`);
/**
 * The names first, the tag last. The app shows "@unknown-user" for a tag of somebody it has not loaded, which is nearly
 * everybody who never writes, and a number for somebody who left. These posts ping nobody, so Discord sends no names with
 * them and the bot cannot change that: on a phone a line that began with the tag began with "@unknown-user" (26 December
 * 2026: 5 of 6 on the list, and all 6 were in the server). The tag stays, because where it is loaded it opens the profile.
 * `names` is [username, name in the server], or only the first one. A name is text, whatever is in it.
 */
function who(userId, names) {
    if (!names) return tag(userId);
    const [username, shown] = names;
    return [...(shown ? [`**${plain(shown)}**`] : []), `\`${String(username).replace(/`/g, "'")}\``, tag(userId)].join(' · ');
}
/** A name as text in bold. An address in it would still become a link, so it gets a sign nobody sees after the colon. */
const plain = (name) => escapeMarkdown(name).replace(/:\/\//g, ':\u200b//');
/**
 * The way it was before v3.63.0, tag first: for the giveaway's line about winners nobody was told (lib/giveaway.js).
 * Its texts were measured with names in code style, where no sign needs a second one in front of it.
 */
const tagWithNames = (userId, names) => (names ? `${tag(userId)} (${[...names].reverse().map((name) => `\`${String(name).replace(/`/g, "'")}\``).join(' · ')})` : tag(userId));
const roleOf = (key) => `**${GUILDS[key].roleName}**`;
/** Since when somebody is on the list. An official who put them there knows more about it. */
const since = ({ via, by, at }) => (via === 'official' ? `added by ${official(by)} ${ago(at)}` : `asked ${ago(at)}`);
const OFF_NOTE = '**Handled**: taken care of another way. 🗑️ **Remove**: wrong or not allowed. Both only take the name off the list.';

/** One line about a request that is closed. */
function doneLine({ userId, closed }, nameOf) {
    const them = who(userId, nameOf(userId));
    if (closed.how === 'given') return `✅ ${them}: ${roleOf(closed.guild)}, by ${official(closed.by)}`;
    if (closed.how === 'handled') return `☑️ ${them}: handled by ${official(closed.by)}`;
    if (closed.how === 'removed') return `🗑️ ${them}: removed by ${official(closed.by)}`;
    if (closed.how === 'left') return `👋 ${them} left the server`;
    return `✅ ${them} has the role ${roleOf(closed.guild)}`;
}

/** The post about one request. `nameOf(userId)`: the names as who() takes them, or null. */
function askMessage(state, post, nameOf) {
    const request = find(state, post.ids[0]), title = '⚔️ **Guild verification request**';
    if (!request || request.closed) return { content: `${title}\n${request ? doneLine(request, nameOf) : '🧹 The bot has deleted this request.'}`, components: [], allowedMentions: NO_PINGS };
    const names = nameOf(request.userId), name = names && names[0];
    const before = !request.again ? '' : request.via === 'official' ? `. ${official(request.by, 'An')} put them on the list ${ago(request.at)}` : ` again. They first asked ${ago(request.at)}`;
    const like = name ? `, like \`!newxy @${name}\` and \`!newpxy @${name}\`` : '';
    return {
        content: `${title}\n${who(request.userId, names)} pressed ⚔️ to be verified${before}.\n`
            + 'Which guild are they in? If you can\'t tell, ask them for their name in the game.\n'
            + `-# **XYIAN** and **ProjectXY** give the Guild Verified role${like}. It opens Arch AI too. ${OFF_NOTE}`,
        components: [buttons(request, post)],
        allowedMentions: NO_PINGS,
    };
}

/** The list. Whoever is done stays as a line without buttons, and the next one moves up. */
function listMessage(state, post, nameOf) {
    const shown = post.ids.map((id) => find(state, id)).filter(Boolean);
    const open = shown.filter((r) => !r.closed);
    const closed = shown.filter((r) => r.closed).sort((a, b) => b.closed.at - a.closed.at).slice(0, DONE_LINES);
    const rows = open.slice(0, ROWS), more = open.length - rows.length;

    const parts = [];
    let lines = [];
    // Lines that follow each other are one part, so lines without buttons cost nothing.
    const flush = () => { if (lines.length) parts.push({ type: TYPE.text, content: lines.join('\n') }); lines = []; };
    parts.push({ type: TYPE.text, content: open.length ? `### ⚔️ ${open.length === 1 ? '1 member is' : `${open.length} members are`} waiting to be verified` : shown.length ? '### ✅ Everybody on this list has an answer' : '### ✅ Nobody is on this list any more' });
    for (const request of shown) {
        if (closed.includes(request)) lines.push(doneLine(request, nameOf));
        if (!rows.includes(request)) continue;
        lines.push(`${who(request.userId, nameOf(request.userId))} · ${since(request)}`);
        flush();
        parts.push(buttons(request, post));
    }
    if (more) lines.push(`**${more} more ${more === 1 ? 'is' : 'are'} waiting.** They move up when somebody above is done.`);
    if (open.length) lines.push(`-# **XYIAN** and **ProjectXY** give the Guild Verified role. ${OFF_NOTE}`);
    flush();
    return { flags: COMPONENTS_V2, components: [{ type: TYPE.container, accent_color: open.length ? COLOR.waiting : COLOR.done, components: parts }], allowedMentions: NO_PINGS };
}

const render = (state, post, nameOf = () => null) => (post.list ? listMessage : askMessage)(state, post, nameOf);

/** The answers to a press, which only that person sees, and to `!waiting`. */
const text = {
    onlyOfficials: (roles) => `❌ These buttons are for ${roles}.`,
    unknown: () => '❌ I don\'t have this request any more. `!newxy @user` and `!newpxy @user` still work.',
    failed: () => '❌ That did not work, because Discord did not answer or said no. The request stays open. Please try again in a minute.',
    left: ({ userId }) => `👋 ${tag(userId)} left the server, so this request is closed.`,
    /** For #debug-logs, once for each request that closes this way. */
    leftLog: ({ userId }, names) => `👋 **Verification list:** ${who(userId, names)} left the server, so they are off the list.`,
    hasRole: ({ userId }, guild) => `ℹ️ ${tag(userId)} has the role **${guild.roleName}** already, so this request is closed.`,
    /** Somebody else was faster, or the same person pressed twice. */
    tooLate({ userId, closed }, me) {
        if (closed.how === 'left') return text.left({ userId });
        if (closed.how === 'verified') return text.hasRole({ userId }, GUILDS[closed.guild]);
        const what = closed.how === 'given' ? `${tag(userId)} has the role ${roleOf(closed.guild)} now` : `${tag(userId)} is off the list`;
        return closed.by === me ? `ℹ️ You did this already: ${what}.` : `ℹ️ ${official(closed.by, 'An')} was faster: ${what}.`;
    },
    nobody: () => '✅ Nobody is waiting to be verified. `!waiting @user` puts somebody on the list.',
    listIsIn: (url) => `📋 [Here is the list](${url}).`,
    /** Also when only Discord's answer got lost, and the list is there. */
    listFailed: () => '⚠️ Discord had trouble with the list, so it may be missing. Nobody is lost: it comes at 9 AM Pacific, or try `!waiting` again.',
    usage: () => 'Usage: `!waiting` shows who is waiting to be verified. `!waiting @user` puts somebody on the list, also several at once. Pick each name from the @ popup, so that it turns blue.',
    tooMany: (most) => `❌ ${most} members at once at most.`,
    isBot: (userId) => `${tag(userId)} is a bot.`,
    notHere: (userId) => `${tag(userId)} is not in this server.`,
    noAnswer: (userId) => `${tag(userId)}: Discord did not answer. Please try again in a minute.`,
    leftOut: (words) => `Left out: \`${words.join(' ').replace(/`/g, "'").slice(0, 100)}\`. Pick each name from the @ popup, so that it turns blue.`,
    putOn({ added, there, verified, problems }) {
        return [
            added.length ? `✅ On the list now: ${added.map(tag).join(', ')}` : '',
            there.length ? `ℹ️ On the list already: ${there.map((r) => `${tag(r.userId)} (${since(r)})`).join(', ')}` : '',
            verified.length ? `ℹ️ Verified already: ${verified.map(({ userId, guild }) => `${tag(userId)} (**${guild.roleName}**)`).join(', ')}` : '',
            ...problems.map((problem) => `❌ ${problem}`),
        ].filter(Boolean).join('\n');
    },
};

module.exports = {
    LIST_HOUR, FRESH_MS, AGAIN_MS, KEEP_MS, MAX_PARTS, MAX_TEXT, ROWS, DONE_LINES, COMPONENTS_V2, ACTIONS, NO_PINGS,
    emptyState, find, waiting, openOf, newestOf, newId, add, heldBack, handledLately, setOver, ask, takeBack, close, takeOver, cleanUp, mayShowForgotten, withoutMember,
    dueDay, forToday, withoutPost, setPost, posted, nobodyToday, doneOn, isStale, readButton, isPost, who, tagWithNames, render, text,
};
