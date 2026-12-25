'use strict';

// ── Picture vote: rules and texts ───────────────────────────────────────────
// A post with pictures and vote buttons, plus "Other", which opens a text box.
// Discord's own polls can show no pictures and take no typed answers.
//
// `!picvote new` sets one up in a panel first: a draft, shown as the vote it will
// be, with menus under it.
//
// Pure: no Discord, no clock, no disk, and nothing changes its arguments.
// lib/picture-vote-desk.js does the posting.
//
// Typed ideas are public right away, with the member's name (the owner's
// decision, December 2026). `!picvote hide @user` takes one off.
//
// People who vote get private messages, called letters here: one with their vote,
// which changes along with it, and one with the result.
//
// Around a vote: a last call in #general, `!picvote edit` for its words and for more
// days, and an offer to the officials to vote again after a tie, called a run-off.
//
// A vote can show who voted for what (`names`). That is chosen before it starts and said
// on its post, and never changed later: people have voted by then. Only of such a vote is
// it kept, in `who`, once it is closed. No text may tell its voters that it is a secret.
//
// The pictures of a vote go up as ONE picture, the board, and small beside the choices. A
// vote without `board` is older than that, or its board could not be made. It looks the
// way votes did before: two pictures side by side, whose sides a phone cuts off.
//
// Where a text takes `page`, that is the link to the web page of the vote, see lib/vote-page-desk.js. It is
// only ever a link in a text: a button with a link is how the bot recognizes its own results.

const { onPost } = require('./ping-roles');

const LIMITS = {
    question: 200,
    choice: 60,                       // Discord allows 80 on a button, but it cuts long ones on a phone
    minChoices: 2,
    maxChoices: 6,                    // 7 would not fit Discord's 40 components per message together with "Who voted?"
    idea: 200,
    minDays: 1,
    maxDays: 14,
    days: 7,
    imageBytes: 8 * 1024 * 1024,
    totalBytes: 24 * 1024 * 1024,     // Discord refuses a whole message above 25 MB
};
/** How large the board may be: whatever these pictures leave of the 25 MB, without the last bit, which the words of the post need. */
const roomForBoard = (files) => LIMITS.totalBytes + 900 * 1024 - files.reduce((sum, f) => sum + f.attachment.length, 0);
/** On the post itself. The rest is counted: "and 3 more". Discord allows 4,000 characters for the whole message. */
const IDEAS_SHOWN = 8;
const IDEAS_CHARS = 1800;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Panels of `!picvote new`: a new one pushes the oldest out, unless its vote is being posted. */
const DRAFTS = { kept: 5, ms: DAY_MS };
/** The private messages with a result go out for at most this long. After that the news is old. */
const LETTERS = { ms: DAY_MS };
/** The button that starts a run-off works this long, and the run-off is open this long. */
const RUNOFF = { ms: 7 * DAY_MS, days: 2 };
/** The line in #general: this long before the closing, never in the last hour, and only for a vote that is open long enough to be forgotten. */
const CALL = { before: DAY_MS / 2, notAfter: DAY_MS / 24, minOpen: 2 * DAY_MS };
/** Whatever else goes wrong around a vote is tried for this long, and then left as it is. */
const ERRANDS = { ms: DAY_MS };
/**
 * When Discord answers a new post with an error, the post can still appear, mostly within seconds. It is looked for this long after the
 * error, first after `first`, and then each time after as long again as it has taken so far. Only then does "not there" mean that it never comes.
 */
const LATE = { ms: 10 * 60 * 1000, first: 5000 };
/** What "Add days" offers for a vote that is open. */
const MORE_DAYS = [1, 2, 3, 7];
const HISTORY_SHOWN = 10;
const NAMES_SHOWN = 6;
/** Under "Who voted?", for each choice. The rest is counted: "and 12 more". With 7 rows that is close to what an embed can hold. */
const VOTERS_SHOWN = 25;
const TEXT_MOST = 4000;                   // characters in one message made of components, all texts together
const WORDS_BOX = 1000;                   // room for more than six long choices, so that too many get an answer instead of a dead key
const COMPONENTS_V2 = 1 << 15;
const MAX_COMPONENTS = 40;                // Discord's limit for one message, nested ones included
const TYPE = { row: 1, button: 2, menu: 3, textInput: 4, section: 9, text: 10, thumbnail: 11, gallery: 12, separator: 14, container: 17, label: 18 };
const NO_PINGS = { parse: [] };
const NO_EMBEDS = 1 << 2;                 // Discord shows no preview of a link in that message
const TEST_NOTE = '🧪 This is a test. The votes do not count for anything.';
/** In a private message. There is one switch for all votes, so whoever tries it out here has really switched the messages off. */
const LETTER_TEST_NOTE = `${TEST_NOTE} The switch below does, for real votes too.`;
/** In a private message too, about a vote that shows who voted for what. It has to stay true when that vote closes or is cancelled. */
const letterNamesNote = ({ names, hideNumbers }) => (names ? `\n👥 This vote is not secret: ${hideNumbers ? 'the result' : 'it'} shows who voted for what.` : '');

const stamp = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;
const count = (n) => `${n} vote${n === 1 ? '' : 's'}`;
const daysLong = (n) => `${n} day${n === 1 ? '' : 's'}`;
const listed = (all) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]);
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Characters that show nothing: blanks that do not count as spaces, and marks that turn the text around them backwards. */
const UNSEEN = /[\u00ad\u061c\u115f\u1160\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\uffa0]/g;

/** What a reader sees of a name. Two that look the same are the same one, whatever unseen characters are between the letters. */
const asRead = (s) => oneLine(s.replace(UNSEEN, '').replace(/\p{Default_Ignorable_Code_Point}/gu, '')).toLowerCase();

/** One line without unseen characters, at most 200 long. Empty when nothing in it can be seen, such as only joiners. */
function cleanIdea(s) {
    const idea = oneLine(String(s ?? '').replace(UNSEEN, '')).slice(0, LIMITS.idea).replace(/[\ud800-\udbff]$/, '').trim();
    return /[\p{L}\p{N}\p{P}\p{S}]/u.test(idea) ? idea : '';
}

/**
 * Discord shows a backslash and a sign as just the sign, so nothing a member types becomes bold, a mention or a link.
 * The colon is what stops links: a web address stays readable, but nobody can put a clickable one in the bot's post.
 */
const plain = (s) => s.replace(/[\\*_~`|[\]()<>#@:]/g, '\\$&');
const short = (s, most) => (s.length > most ? `${s.slice(0, most - 1).replace(/[\ud800-\udbff]$/, '').trimEnd()}…` : s);
/** The name of a picture that a member sent in: it shows as it was typed too. With very many signs its end is cut off, or six of them would not fit into one post. */
function asTyped(name) {
    let out = '';
    for (const sign of name) {
        if (out.length + plain(sign).length > 90) return `${out}…`;
        out += plain(sign);
    }
    return out;
}
/**
 * A choice in a text. On a button and beside a picture Discord shows it as it is. `fromMembers`: see lib/picture-collect.js. Officials may use bold and emoji in theirs.
 * The rows of tally() have it done already, also the ones that are kept after closing, so "Who voted?" and the results use them as they are.
 */
const choiceText = ({ fromMembers }, choice) => (fromMembers ? asTyped(choice) : choice);

// ── Options ─────────────────────────────────────────────────────────────────

/** The line at the side of the post, and the squares of the vote bars. */
const COLORS = {
    purple: { name: 'Purple', accent: 0x9b59b6, square: '🟪' },
    gold: { name: 'Gold', accent: 0xf1c40f, square: '🟨' },
    blue: { name: 'Blue', accent: 0x3498db, square: '🟦' },
    green: { name: 'Green', accent: 0x2ecc71, square: '🟩' },
    red: { name: 'Red', accent: 0xe74c3c, square: '🟥' },
};
const colorOf = ({ color }) => (Object.hasOwn(COLORS, color) ? COLORS[color] : COLORS.purple);

/**
 * Only what differs from a plain vote. A vote stored before there were options has none of these fields, and stays what it was.
 * `web`: a web page for it, see wantsPage(). Kept when it is not what that vote would get anyway.
 */
const optionsOf = ({ other, hideNumbers, dms, lastCall, names, color, fromMembers, web }) => ({
    ...(other === false ? { other: false } : {}),
    ...(hideNumbers ? { hideNumbers: true } : {}),
    ...(dms === false ? { dms: false } : {}),
    ...(lastCall === false ? { lastCall: false } : {}),
    ...(names ? { names: true } : {}),
    ...(colorOf({ color }) !== COLORS.purple ? { color } : {}),
    ...(fromMembers ? { fromMembers: true } : {}),
    ...(web === Boolean(fromMembers) ? { web } : {}),
});
/** Whether a vote gets a web page, when the bot makes them. A test never does. One with pictures from members only when somebody said so, because it puts their pictures on the public web. */
const wantsPage = ({ test, web, fromMembers }) => !test && (web ?? !fromMembers);

/** Other is always the last row, unless the vote has none. */
const choiceRows = ({ rows, other }) => (other === false ? rows : rows.slice(0, -1));
const otherRow = ({ rows, other }) => (other === false ? null : rows.at(-1));

// ── Starting one ────────────────────────────────────────────────────────────

const isOther = (choice) => oneLine(choice).toLowerCase() === 'other';

/** The question and the choices, whichever way they were typed: { ok, question, choices } or { ok: false, reason }. */
function checkWords(question, parts) {
    const no = (reason) => ({ ok: false, reason });
    const choices = parts.map(oneLine).filter((c) => c && !isOther(c));                      // Other is an option, with its own text box
    if (question.length > LIMITS.question) return no('question-long');
    if (!question || choices.length < LIMITS.minChoices) return no('few');
    if (choices.length > LIMITS.maxChoices) return no('many');
    if (choices.some((c) => c.length > LIMITS.choice)) return no('choice-long');
    if (new Set(choices.map(asRead)).size < choices.length) return no('twice');
    return { ok: true, question, choices };
}

/** `<question> | <choice> | <choice> … [| 3 days]` */
function parseStart(argText) {
    const parts = String(argText ?? '').split('|').map(oneLine);
    const question = parts.shift();
    if (!question) return { ok: false, reason: 'usage' };
    const choices = parts.filter(Boolean);
    let days = LIMITS.days;
    const last = /^(?:days\s*[=:]?\s*(\d+)|(\d+)\s*days?)$/i.exec(choices.at(-1) || '');
    if (last) {
        days = Number(last[1] || last[2]);
        choices.pop();
    } else if (/^\d+(?:[.,]\d+)?\s*(?:d|h|w|days?|hours?|weeks?|months?)$/i.test(choices.at(-1) || '')) {
        // A time in a form we do not take, or a choice such as "3D"? Asking beats a wrong button on a public post.
        return { ok: false, reason: 'time' };
    }
    const words = checkWords(question, choices);
    if (words.ok && (days < LIMITS.minDays || days > LIMITS.maxDays)) return { ok: false, reason: 'days' };
    return words.ok ? { ...words, days } : words;
}

/** For `!picvote new` without a text. One picture is for the whole vote, so its choices are not pictures. */
function defaultWords(pictures) {
    const name = pictures > 1 ? 'Picture' : 'Choice';
    const words = checkWords('Which one is the best?', Array.from({ length: Math.max(pictures, LIMITS.minChoices) }, (_, i) => `${name} ${i + 1}`));
    return words.ok ? { ...words, days: LIMITS.days } : words;
}

/** One picture for the whole vote, or one for each choice. */
const picturesFit = (pictures, choices) => pictures === 1 || pictures === choices;

const emptyState = () => ({ open: [], past: [] });

/**
 * For a vote without a board. Every picture has to be the same size, or the vote is not fair. Discord makes the first of three bigger and cuts four
 * to a wide strip, but two square ones side by side stay whole on a computer. (A phone cuts an eighth off the left and the right of each. That is
 * why there are boards.) So the pictures go up in pairs, and an odd one gets a tile for Other beside it. The desk attaches the tile under this name. Without Other nothing fits beside the odd one, so then every
 * picture is only shown small, next to its choice.
 */
const OTHER_TILE = 'other.png';
const isOdd = (images, choices) => images.length === choices.length && images.length % 2 === 1;
const picture = (name, label) => ({ media: { url: `attachment://${name}` }, description: label });
const inPairs = (pictures) => pictures.flatMap((_, i) => (i % 2 ? [] : [{ type: TYPE.gallery, items: pictures.slice(i, i + 2) }]));

/** The two names of a board, which lib/vote-board.js draws. In a setup, Other can be switched off, and then an odd number of pictures takes another board. */
const BOARD = 'board.webp', BOARD_WITH_OTHER = 'board-other.webp';
const isBoard = (name) => name === BOARD || name === BOARD_WITH_OTHER;
/** The name of the board that fits these pictures, or null when there is only one picture. */
const boardName = ({ images, choices, other }) => (images.length !== choices.length ? null : isOdd(images, choices) && other !== false ? BOARD_WITH_OTHER : BOARD);
/** Without a description: Discord would print "ALT" over the pictures, and the rows below name each of them. */
const boardOf = ({ board }) => ({ type: TYPE.gallery, items: [{ media: { url: `attachment://${board}` } }] });

/**
 * `board`: the name of the one that was made for it, or nothing. `messageId` stays null until the bot knows that its post is there, and
 * `lostAt` is only in there while nobody knows: when Discord answered the post with an error. `bell`, which the desk adds: what the
 * post shows about the pings, see onPost() in lib/ping-roles.js. Every edit draws it again from there, or it would be gone after the first vote.
 */
function createVote({ id, question, choices, days, images, board, guildId, channelId, test = false, by, now, runoffOf, ...more }) {
    const options = optionsOf(more);
    return {
        id, question, choices, days, images, ...(board ? { board } : isOdd(images, choices) && options.other !== false ? { tile: OTHER_TILE } : {}), ...options, guildId, channelId, test: Boolean(test), by, ...(runoffOf ? { runoffOf } : {}),
        startedAt: now, closesAt: now + days * DAY_MS, messageId: null, ballots: {},
    };
}

/** Whether a message, as Discord's API returns it, is the post of the vote with this id. A panel shows the same buttons, but with another id. */
const isPostOf = ({ components }, id) => JSON.stringify(components || []).includes(`"pv:${id}:0"`);

// ── The panel of `!picvote new` ─────────────────────────────────────────────
// A draft becomes a vote with the SAME id, so one panel can never open two.

/**
 * `board`: the name of the one on the panel. False when it cannot be made, so that nobody tries again. A panel from before version 3.52.0 has neither.
 * `told`: every member whose picture is in it has read that it can be on a public web page. Then it gets one, unless that is switched off.
 * `untold`: the pictures are from a message of somebody else, who has read nothing. Then it gets one only when that is switched on.
 */
const createDraft = ({ id, question, choices, days, images, board, by, now, fromMembers, told, untold }) => ({ id, question, choices, days, images, ...(board === undefined ? {} : { board }), by, at: now, ...(fromMembers ? { fromMembers } : {}), ...(fromMembers && told ? { web: true, told } : {}), ...(untold ? { web: false, untold } : {}) });
/** The panel shows no board yet, or one that does not fit any more. */
const needsBoard = (draft) => draft.board !== false && Boolean(boardName(draft)) && draft.board !== boardName(draft);
const draftIsOver = (draft, now) => now - draft.at >= DRAFTS.ms;
/** Without the oldest ones that are too many. `inUse(id)`: that one has to stay. */
function newestDrafts(drafts, inUse) {
    let extra = drafts.length - DRAFTS.kept;
    return drafts.filter((d) => inUse(d.id) || extra-- <= 0);
}

/** The days in the menu, with the number that was typed after the command if it is another one. */
const daysFor = (draft) => [...new Set([1, 2, 3, 5, 7, 10, 14, draft.days])].sort((a, b) => a - b);

/**
 * What a menu does to a draft. A value that is not in the menu changes nothing. `offered`: what that menu had in it. A panel from the
 * version before can still be in use, and what it does not show was not unticked by anybody.
 */
function pick(draft, menu, values, offered) {
    if (menu === 'days') return daysFor(draft).includes(Number(values[0])) ? { ...draft, days: Number(values[0]) } : draft;
    if (menu === 'color' && !Object.hasOwn(COLORS, values[0])) return draft;
    const { other, hideNumbers, dms, lastCall, names, color, web, ...rest } = draft, { fromMembers } = draft;
    if (menu === 'color') return { ...rest, ...optionsOf({ other, hideNumbers, dms, lastCall, names, web, fromMembers, color: values[0] }) };
    const ticked = (value, before) => (offered && !offered.includes(value) ? before : values.includes(value));
    // Only there when the bot makes web pages. Without them nothing about them is stored.
    const page = offered && offered.includes('web') ? values.includes('web') : web;
    return { ...rest, ...optionsOf({ other: ticked('other', other), hideNumbers: ticked('hide', hideNumbers), dms: ticked('dms', dms), lastCall: ticked('call', lastCall), names: ticked('names', names), web: page, fromMembers, color }) };
}

/** The box with the words was sent. `why` says what is wrong with them; then they are only kept for the next time the box opens. */
function setWords({ typed: _, ...draft }, { question, choices }) {
    const lines = String(choices ?? '').split(/[\n|]/);
    const words = checkWords(oneLine(question), lines);
    // With Other switched off, dropping that line without a word would leave out a choice.
    const reason = draft.other === false && lines.some(isOther) ? 'reserved' : !words.ok ? words.reason : picturesFit(draft.images.length, words.choices.length) ? null : 'count';
    const why = reason && (text.box[reason] || text.parse[reason])(draft);
    if (why) return { why, draft: { ...draft, typed: { question: String(question ?? '').slice(0, LIMITS.question), choices: String(choices ?? '').slice(0, WORDS_BOX) } } };
    return { why, draft: { ...draft, question: words.question, choices: words.choices } };
}

// ── Voting ──────────────────────────────────────────────────────────────────

const ballotOf = (vote, userId) => (Object.hasOwn(vote.ballots, userId) ? vote.ballots[userId] : null);

/** One vote per person: a new one takes the place of the old one. */
function cast(vote, { userId, choice, text, now }) {
    const no = (reason) => ({ ok: false, reason });
    if (now >= vote.closesAt) return no('closed');
    if (choice === 'other' ? vote.other === false : !(Number.isInteger(choice) && choice >= 0 && choice < vote.choices.length)) return no('unknown');
    const old = ballotOf(vote, userId);
    if (choice !== 'other' && old && old.choice === choice) return no('same');
    const idea = choice === 'other' ? cleanIdea(text) : null;
    if (idea === '') return no('empty');

    const n = (vote.counter || 0) + 1;                                     // the order of votes; two can share a millisecond
    const ballot = { ...old, choice, at: now, n, ...(idea ? { text: idea } : {}), ...(vote.names ? { told: true } : {}) };   // keeps `hidden`, and the old idea for the text box
    return { ok: true, vote: { ...vote, counter: n, ballots: { ...vote.ballots, [userId]: ballot } }, before: old ? old.choice : null };
}

const showsIdea = (b) => b.choice === 'other' && !b.hidden;

/**
 * A moderator takes an idea off. The vote stays, and nothing this person types later is shown. It also works while they
 * vote for a picture: otherwise pressing one just before the command would keep the idea, and one more press bring it back.
 */
function hideIdea(vote, userId) {
    const ballot = ballotOf(vote, userId);
    if (!ballot || !ballot.text || ballot.hidden) return { ok: false };
    return { ok: true, showing: showsIdea(ballot), vote: { ...vote, ballots: { ...vote.ballots, [userId]: { ...ballot, hidden: true } } } };
}

function tally(vote) {
    const ballots = Object.entries(vote.ballots);
    const total = ballots.length;
    const rows = [...vote.choices, ...(vote.other === false ? [] : ['Other'])].map((label, i) => {
        const choice = i < vote.choices.length ? i : 'other';
        const votes = ballots.filter(([, b]) => b.choice === choice).length;
        // 199 of 200 is not 100%, and 1 of 300 is not 0%.
        const rounded = Math.min(99, Math.max(1, Math.round((votes / total) * 100)));
        return { label: choiceText(vote, label), votes, percent: !votes ? 0 : votes === total ? 100 : rounded };
    });
    const most = Math.max(...rows.map((r) => r.votes));
    return {
        total,
        rows: rows.map((r) => ({ ...r, leads: most > 0 && r.votes === most })),
        ideas: ballots.filter(([, b]) => showsIdea(b)).sort(([, a], [, b]) => b.n - a.n).map(([userId, b]) => ({ userId, text: b.text })),
    };
}

/**
 * Who voted for what: a list of ids for each row of tally(), in the order of the votes. Only whoever had it on the post when they
 * voted (`told`). If an older version of the bot has to run for a while, its post does not say it, and those voters are only counted.
 */
function votersOf(vote) {
    const ballots = Object.entries(vote.ballots).filter(([, b]) => b.told).sort(([, a], [, b]) => a.n - b.n);
    return [...vote.choices.keys(), ...(vote.other === false ? [] : ['other'])].map((choice) => ballots.filter(([, b]) => b.choice === choice).map(([userId]) => userId));
}

/**
 * What is kept after closing: the totals, and the typed ideas with the names that were public anyway. Who pressed which picture
 * is not, unless the vote was started as one that shows it.
 */
function summary(vote, now) {
    const { total, rows, ideas } = tally(vote);
    return { id: vote.id, question: vote.question, startedAt: vote.startedAt, closedAt: now, total, rows, ideas, ...(vote.names ? { who: votersOf(vote) } : {}), ...(vote.reworded ? { reworded: true } : {}), ...(vote.board ? { board: true } : {}), ...optionsOf(vote) };
}

/** The open vote for the daily reset to mention, or null. A test vote is not mentioned. Never throws: a broken file must not stop the reset. */
function openForReset(state, now) {
    try {
        const vote = state.open.find((v) => !v.test && v.messageId && now < v.closesAt);
        return vote ? { question: vote.question, closesAt: vote.closesAt, channelId: vote.channelId } : null;
    } catch {
        return null;
    }
}

// ── What it looks like ──────────────────────────────────────────────────────

/**
 * Emoji squares, because every device draws them equally wide; letters such as ▰ and ▱ come out different, so a full bar
 * looked shorter than an empty one. One vote always shows, and only all of them fill the bar.
 */
const BAR = 8;                                                             // more would wrap next to a picture on a phone
function bar({ votes, percent }, square) {
    const full = !votes ? 0 : percent === 100 ? BAR : Math.min(BAR - 1, Math.max(1, Math.round((percent / 100) * BAR)));
    return square.repeat(full) + '⬛'.repeat(BAR - full);
}
const rowText = (r, won, square) => `${won && r.leads ? '🏆 ' : ''}**${r.label}** · ${count(r.votes)} · ${r.percent}%\n${bar(r, square)}`;

function ideaLines(ideas, { counted = true } = {}) {
    const lines = [];
    let used = 0;
    for (const { userId, text } of ideas.slice(0, IDEAS_SHOWN)) {
        const line = `> “${plain(text)}” <@${userId}>`;
        if (used + line.length > IDEAS_CHARS) break;
        used += line.length;
        lines.push(line);
    }
    const more = ideas.length - lines.length;
    return more ? [...lines, counted ? `> and ${more} more` : '> and more'] : lines;
}

/** On the post, so that nobody is surprised by a message from a bot. Short: on a phone the small print is three lines already. */
const LETTERS_NOTE = 'XY Elder sends you your vote and the result as private messages.';
/** On a post that shows who voted for what: a line of its own above the rest, so that everybody has read it before they press a button. */
const namesNote = ({ names, hideNumbers }) => (!names ? '' : hideNumbers
    ? '👥 When it closes, everybody can see who voted for what, but not before.'                   // the names would give the numbers away
    : '👥 Everybody who votes here can see who voted for what. Once it closes, everybody can.');
const whoButton = ({ id }) => ({ type: TYPE.button, style: 2, label: 'Who voted?', custom_id: `pv:${id}:who` });
/** On everything that says who won or what somebody picked. Only when somebody had voted already: then the words they voted for are not the ones that stand there now. */
const REWORDED_NOTE = 'An official changed the wording after the first votes were in.';

/** In the answer to `!picvote preview`: whoever uses `start` has to know it before. */
const GOES_PUBLIC = '🔗 `!picvote start` also makes a public web page with these pictures. `!picvote new` can leave it off.';
/** The link to the web page of a vote, on its post and its result. A line of its own, so that nobody takes it for the link to the vote. */
const pageLine = (page) => (page ? `\n🔗 [Web page to share](${page})` : '');

/**
 * The post. state: 'open', 'preview' (buttons that do nothing) or 'closed' (no buttons, and no ideas: the result lists them, and there
 * `hide` can still take one off). `buttons: false` leaves them out of a preview that has no room for them.
 * The link to the web page is in the last text, because scripts/swap-vote-pictures.js reads the closing time there.
 * `goesPublic`: only for `!picvote preview`, when the vote would get a web page. A panel has an option that says it.
 */
function render(vote, { state, buttons: withButtons = true, page, goesPublic = false }) {
    const { total, rows, ideas } = tally(vote);
    const closed = state === 'closed';
    const secret = Boolean(vote.hideNumbers) && !closed;
    const own = otherRow({ rows, other: vote.other });
    const { accent, square } = colorOf(vote);
    const text = (content) => ({ type: TYPE.text, content });
    const line = (r) => (secret ? `**${r.label}**` : rowText(r, closed, square));
    const onePerChoice = vote.images.length === vote.choices.length;

    const pictures = vote.images.map((name, i) => picture(name, onePerChoice ? vote.choices[i] : vote.question));
    if (vote.tile) pictures.push(picture(vote.tile, 'Other: your own idea'));

    const choices = choiceRows({ rows, other: vote.other }).map((r, i) => (onePerChoice
        ? { type: TYPE.section, components: [text(line(r))], accessory: { type: TYPE.thumbnail, ...picture(vote.images[i], vote.choices[i]) } }
        : text(line(r))));
    const rules = ['One vote each. You can change it until it closes.', secret && 'The numbers appear when it closes.', own && 'What you type under Other shows up here with your name.', vote.dms !== false && LETTERS_NOTE, vote.reworded && REWORDED_NOTE].filter(Boolean).join(' ');
    const ends = closed
        ? `Closed ${stamp(vote.closesAt, 'D')} · ${count(total)}${pageLine(page)}${vote.reworded ? `\n-# ${REWORDED_NOTE}` : ''}`
        : `${count(total)} · closes ${state === 'preview' ? `${daysLong(vote.days)} after it starts` : stamp(vote.closesAt, 'R')}${pageLine(page)}${vote.names ? `\n-# ${namesNote(vote)}` : ''}\n-# ${rules}${withButtons ? '' : '\n-# The vote buttons do not fit into this preview. The vote has them.'}`;

    const buttons = [...vote.choices, ...(own ? ['Other…'] : [])].map((label, i) => ({
        type: TYPE.button,
        style: i < vote.choices.length ? 1 : 2,
        label,
        custom_id: `pv:${vote.id}:${i < vote.choices.length ? i : 'other'}`,
        ...(state === 'preview' ? { disabled: true } : {}),
    }));
    const buttonRows = [];
    for (let i = 0; !closed && withButtons && i < buttons.length; i += 5) buttonRows.push({ type: TYPE.row, components: buttons.slice(i, i + 5) });
    // In a row of their own, because they are no choices.
    const pings = onPost(closed ? null : vote.bell);
    const others = [...(vote.names && !vote.hideNumbers ? [{ ...whoButton(vote), ...(state === 'preview' ? { disabled: true } : {}) }] : []), ...pings.buttons];
    if (buttonRows.length && others.length) buttonRows.push({ type: TYPE.row, components: others });

    return {
        flags: COMPONENTS_V2,
        components: [{
            type: TYPE.container,
            accent_color: accent,
            components: [
                text(`## 🖼️ ${vote.question}${state === 'preview' ? `\n-# 👀 Preview. Nothing is posted yet.${goesPublic ? `\n-# ${GOES_PUBLIC}` : ''}` : ''}${vote.test ? `\n-# ${TEST_NOTE}` : ''}${pings.line}`),
                ...(vote.board ? [boardOf(vote)] : !own && isOdd(vote.images, vote.choices) ? [] : inPairs(pictures)),
                ...choices,
                ...(own ? [text([line(own), ...(closed ? [] : ideaLines(ideas, { counted: !secret }))].join('\n'))] : []),
                { type: TYPE.separator },
                text(ends),
                ...buttonRows,
            ],
        }],
        allowedMentions: NO_PINGS,
    };
}

function ideaModal(vote, userId) {
    const old = ballotOf(vote, userId);
    return {
        custom_id: `pv:${vote.id}:idea`,
        title: 'Your own idea',
        components: [{
            type: TYPE.label,
            label: 'What would you like instead?',
            description: 'Everyone can see it, with your name.',
            component: {
                type: TYPE.textInput, custom_id: 'idea', style: 2, required: true, min_length: 1, max_length: LIMITS.idea,
                ...(old && old.text ? { value: old.text } : {}),
            },
        }],
    };
}

const size = (components = []) => components.reduce((n, c) => n + 1 + size(c.components) + (c.accessory ? 1 : 0), 0);

/** The vote a draft would become. Its id is not a real one: in the vote channel, the bot looks for its post by the ids of the buttons. */
const previewOf = (draft, now) => createVote({ ...draft, id: 'preview', now });

/** The entry about the web page. What it says about pictures from members has to be true whether it is ticked or not. */
const pageOption = (draft) => ({
    label: 'Make a web page to share', value: 'web', default: wantsPage(draft),
    description: draft.untold ? 'Puts the pictures on the public web. They are from somebody else, so ask them first'
        : !draft.fromMembers ? 'Anybody with the link sees the pictures, and later the result. It names no member'
            : draft.told ? 'Puts the pictures on the public web. The members read that when they sent them in'
                : 'Puts the pictures on the public web. Not every member was told that, so ask them first',
});

/** `web`: the bot makes web pages, so there is a choice. */
function panel(draft, now, { web = false } = {}) {
    const id = (what) => `pv:${draft.id}:${what}`;
    const row = (...components) => ({ type: TYPE.row, components });
    const button = (what, label, style) => ({ type: TYPE.button, style, label, custom_id: id(what) });
    const menu = (what, options, more) => row({ type: TYPE.menu, custom_id: id(what), options, ...more });
    const { days, other, hideNumbers, dms, lastCall, names } = draft;
    const controls = [
        row(button('edit', 'Edit the words', 1)),
        menu('days', daysFor(draft).map((n) => ({ label: `Open for ${daysLong(n)}`, value: String(n), default: n === days }))),
        menu('color', Object.entries(COLORS).map(([value, c]) => ({ label: c.name, value, emoji: { name: c.square }, default: c === colorOf(draft) }))),
        menu('options', [
            { label: 'Let people type their own idea', description: 'Adds the button Other, with a text box', value: 'other', default: other !== false },
            { label: 'Hide the numbers until it closes', description: 'Until then: how many voted, and the typed ideas', value: 'hide', default: Boolean(hideNumbers) },
            { label: 'Message the voters', description: 'XY Elder sends them their vote, and later the result', value: 'dms', default: dms !== false },
            { label: 'Last call in #general', description: `One line there, 12 hours before it closes, if it is open for ${CALL.minOpen / DAY_MS} days or longer`, value: 'call', default: lastCall !== false },
            { label: 'Show who voted for what', description: `${hideNumbers ? 'To everybody once it closes, and to nobody before' : 'To those who have voted, and once it closes to everybody'}. The post says so`, value: 'names', default: Boolean(names) },
            ...(web ? [pageOption(draft)] : []),
        ], { min_values: 0, max_values: web ? 6 : 5, placeholder: 'Options: none picked' }),
        row(button('start', 'Start the vote', 3), button('test', 'Try it here', 2), button('drop', 'Throw away', 4)),
    ];
    const withPreview = (buttons) => [...render(previewOf(draft, now), { state: 'preview', buttons }).components, ...controls];
    const whole = withPreview(true);
    return { flags: COMPONENTS_V2, components: size(whole) > MAX_COMPONENTS ? withPreview(false) : whole, allowedMentions: NO_PINGS };
}

/** What stays of a panel: one line. Its pictures go. */
const panelLine = (content) => ({ flags: COMPONENTS_V2, components: [{ type: TYPE.text, content }], attachments: [], allowedMentions: NO_PINGS });

/** Filled in with the words of the draft, or with the ones that were refused last time. For an open vote, see rewordModal(). */
function wordsModal(draft, { customId = `pv:${draft.id}:words`, title = 'Edit the words', which } = {}) {
    const { question, choices } = draft.typed || { question: draft.question, choices: draft.choices.join('\n') };
    const field = (label, description, input) => ({ type: TYPE.label, label, ...(description ? { description } : {}), component: { type: TYPE.textInput, required: true, ...input } });
    const n = draft.images.length;
    return {
        custom_id: customId,
        title,
        components: [
            field('Question', null, { custom_id: 'question', style: 1, max_length: LIMITS.question, ...(question ? { value: question } : {}) }),
            field('Choices, one per line', `${which || (n > 1 ? `One for each of the ${n} pictures, in the same order` : `${LIMITS.minChoices} to ${LIMITS.maxChoices} choices`)}, at most ${LIMITS.choice} characters each`,
                { custom_id: 'choices', style: 2, max_length: WORDS_BOX, ...(choices ? { value: choices } : {}) }),
        ],
    };
}

/** Who won, as a title, and what else has to be said about it: { title, more }. */
function headline({ total, rows, other }) {
    const first = rows.filter((r) => r.leads);
    const choices = choiceRows({ rows, other });
    const under = (title, more = '') => ({ title, more });
    if (!total) return under('🖼️ Nobody voted');
    if (first.length > 1) return under(`🤝 A tie: ${first.map((r) => r.label).join(' and ')}`);
    if (first[0] !== otherRow({ rows, other })) return under(`🏆 ${first[0].label} wins`);
    // Many different ideas are not one winner.
    const most = Math.max(...choices.map((r) => r.votes));
    const best = choices.filter((r) => r.votes === most).map((r) => `**${r.label}**`);
    return under('✍️ Other ideas got the most votes', most ? `\nOf the choices, ${best.join(' and ')} came first with ${count(most)}${best.length > 1 ? ' each' : ''}.` : '');
}

/** Many different ideas are not one winner, so they get no trophy either. */
const ideasLead = ({ rows, other }) => Boolean(otherRow({ rows, other })?.leads) && !choiceRows({ rows, other }).some((r) => r.leads);

/** Every choice with its bar, the best one first and Other last. */
function standings({ rows, other, color }) {
    const own = otherRow({ rows, other });
    const ranked = [...[...choiceRows({ rows, other })].sort((a, b) => b.votes - a.votes), ...(own ? [own] : [])];
    return ranked.map((r) => rowText(r, r !== own || !ideasLead({ rows, other }), colorOf({ color }).square)).join('\n');
}

/** The pictures that belong on the result: the winner's, all of them in a tie, or the only one there is. */
function winnerPictures(vote) {
    if (vote.images.length !== vote.choices.length) return vote.images.map((name) => ({ name, label: vote.question }));
    return choiceRows({ ...tally(vote), other: vote.other }).flatMap((r, i) => (r.leads ? [{ name: vote.images[i], label: r.label, ...(r.label === vote.choices[i] ? {} : { alt: vote.choices[i] }) }] : []));
}

const written = (components = []) => components.reduce((n, c) => n + (c.content || '').length + written(c.components), 0);

/**
 * The result, from a summary with its `url` and `pictures` ([{ name, label }], attached to this message).
 * The button to the vote is also how the bot recognizes this message after a restart: see isResultOf(). `runoff` is only a link in
 * the text: a second button would make this look like the result of the run-off. `spelled`: with the names of the voters in it, if
 * the vote shows them and there is room for all. Otherwise "Who voted?" shows them. `board`: the vote had one.
 */
function result({ id, question, closedAt, total, rows, ideas, url, pictures = [], test = false, other, color, runoff, reworded, names, who, board, spelled = false, page }) {
    const text = (content) => ({ type: TYPE.text, content });
    const { title, more } = headline({ total, rows, other });
    const typed = ideaLines(ideas);
    // One picture is shown large. Tied ones are all small, because a phone cuts off the sides of two next to each other, and of three or five the
    // last would come out bigger. The results of votes from before there were boards keep their pairs.
    const shown = pictures.length > 1 && (board || pictures.length % 2)
        ? pictures.map((p) => ({ type: TYPE.section, components: [text(`**${p.label}**`)], accessory: { type: TYPE.thumbnail, ...picture(p.name, p.alt || p.label) } }))
        : inPairs(pictures.map((p) => picture(p.name, p.alt || p.label)));
    const words = [
        text(`## ${title}\n${question}${more}\n-# ${count(total)} · closed ${stamp(closedAt, 'D')}${test ? '\n-# 🧪 This was a test. The votes do not count for anything.' : ''}${reworded ? `\n-# ${REWORDED_NOTE}` : ''}${runoff ? `\n🔁 This tie goes to a run-off: [see the second vote](${runoff})` : ''}${pageLine(page)}`),
        ...shown,
        text(standings({ rows, other, color })),
        ...(typed.length ? [{ type: TYPE.separator }, text(`**Typed under Other**\n${typed.join('\n')}`)] : []),
    ];
    const voted = names && total > 0;
    const voters = voted && spelled && Array.isArray(who) ? [{ type: TYPE.separator }, text(`**Who voted for what**\n${rows.flatMap((r, i) => (r.votes ? [`**${r.label}:** ${voterNames(who[i], r.votes)}`] : [])).join('\n')}`)] : [];
    const allFit = voters.length > 0 && written([...words, ...voters]) <= TEXT_MOST;
    const buttons = [...(url ? [{ type: TYPE.button, style: 5, label: 'See the vote', url }] : []), ...(voted && !allFit ? [whoButton({ id })] : [])];
    return {
        flags: COMPONENTS_V2,
        components: [{
            type: TYPE.container,
            accent_color: colorOf({ color }).accent,
            components: [...words, ...(allFit ? voters : []), ...(buttons.length ? [{ type: TYPE.row, components: buttons }] : [])],
        }],
        allowedMentions: NO_PINGS,
    };
}

const resultPayload = (vote, url, pictures, page) => result({ ...summary(vote, vote.closesAt), url, pictures, test: vote.test, page });

/** Whether a message, as Discord's API returns it, has a button to `url`. It is how the bot knows what it has already sent. */
const leadsTo = (message, url) => JSON.stringify(message.components || []).includes(`"url":"${url}"`);
/** The result of the vote at `url`. */
const isResultOf = leadsTo;

/** Where one of our messages, as Discord's API returns it, shows the picture with this name: { url, … }. */
function mediaOf(message, name) {
    const shown = (message.components || []).flatMap((c) => c.components || []).flatMap((c) => (c.items || (c.accessory ? [c.accessory] : [])));
    return shown.map((x) => x.media).find((m) => m && String(m.url).split('?')[0].endsWith(`/${name}`));
}

// ── "Who voted?" ────────────────────────────────────────────────────────────
// Only for a vote with `names`. While it is open: for whoever has voted, and with hidden numbers for nobody. After that: for
// everybody, from `who` in the past entry. It never has a typed idea in it. Those are on the post, where `hide` can take one off.

/** They ping nobody: every message with these goes out with mentions off. */
function voterNames(ids, votes) {
    const names = ids.slice(0, VOTERS_SHOWN).map((userId) => `<@${userId}>`), more = votes - names.length;
    if (votes && !names.length) return `${count(votes)} without a name`;     // see votersOf()
    return [names.join(', '), more > 0 && `${more} more`].filter(Boolean).join(' and ');
}

/** An embed, because it holds more than any other form of message: every choice has room for 25 names. */
const voterList = ({ question, total, rows, who, color, reworded }, { open }) => ({
    embeds: [{
        title: '👥 Who voted for what', color: colorOf({ color }).accent,
        description: `${question}\n${count(total)}${open ? ' so far. Press the button again later, because votes can change.' : ''}${reworded ? `\n${REWORDED_NOTE}` : ''}`,
        fields: rows.map((r, i) => ({ name: `${r.label} · ${count(r.votes)}`, value: voterNames(who[i], r.votes) || (open ? 'Nobody yet' : 'Nobody') })),
    }],
});

/** The answer to the button, for that person only: a text or the list. `vote`: an open one, one from the past, or nothing. */
function whoVoted(vote, { userId, now }) {
    if (!vote) return text.who.gone();
    if (!vote.names) return text.who.secret();
    if (!vote.ballots) return Array.isArray(vote.who) ? voterList(vote, { open: false }) : text.who.gone();
    const open = now < vote.closesAt;
    if (open && vote.hideNumbers) return text.who.later();
    if (open && !ballotOf(vote, userId)) return text.who.first();
    return voterList(summary(vote, vote.closesAt), { open });
}

/** What is kept of a test vote, which never gets into the past: enough for the button under its result. */
const trialOf = ({ id, question, total, rows, who, names, reworded, color }) => ({ id, question, total, rows, who, names, ...(reworded ? { reworded } : {}), ...(color ? { color } : {}) });

// ── Private messages ────────────────────────────────────────────────────────
// `vote.letters` has an entry for everybody who gets one, and goes away with the vote, so it is no record of who voted:
//   { n: 0, at }                  saved with the click, not sent yet
//   { n, channelId, messageId }   sent, and it shows their vote number n
//   { over: true }                nothing more to do, because they deleted it
//   { over: true, refused: true } they take no messages, so they get no result either
// Whoever voted before version 3.48.0 has no entry until they change their vote. The result is for them too.

const lettersOf = ({ letters }) => (letters && typeof letters === 'object' ? letters : {});
const letterOf = (vote, userId) => (Object.hasOwn(lettersOf(vote), userId) && lettersOf(vote)[userId]) || null;
const setLetter = (vote, userId, letter) => ({ ...vote, letters: { ...lettersOf(vote), [userId]: letter } });

/** The vote with a private message to write. Goes into the same save as the click, so that a restart cannot lose it. */
const oweLetter = (vote, userId, now) => (vote.dms === false || letterOf(vote, userId) ? vote : setLetter(vote, userId, { n: 0, at: now }));

/** Who has none yet, or one that shows an older vote of theirs. It needs the link to the post, and nobody can change a vote that is over. */
function lettersDue(vote, now) {
    if (vote.dms === false || !vote.messageId || now >= vote.closesAt) return [];
    return Object.keys(lettersOf(vote)).filter((userId) => {
        const letter = letterOf(vote, userId), ballot = ballotOf(vote, userId);
        return letter && ballot && !letter.over && letter.n !== ballot.n;
    });
}

/**
 * Who still gets the result, saved together with the closing. Ids only, never what somebody voted for, not even when the vote shows
 * it, and gone when everybody has it.
 * The typed ideas are left out: `hide` cannot take one out of somebody's private messages. The button leads to them.
 * Null when nobody gets one. `quiet`: who has switched these messages off.
 */
function createMailing(vote, { url, channelId, resultId, pictures = [], quiet, now }) {
    const voters = Object.keys(vote.ballots);
    if (vote.dms === false || !voters.length) return null;
    const left = voters.filter((userId) => !quiet.includes(userId) && !(letterOf(vote, userId) || {}).refused);
    const { ideas: _, who: __, ...numbers } = summary(vote, vote.closesAt);
    return {
        ...numbers, ...(vote.test ? { test: true } : {}), url, channelId, resultId,
        // Two of a tie would not come out equally large in there, and one alone would look like the winner.
        ...(pictures.length === 1 ? { picture: pictures[0].name } : {}),
        at: now, voters: voters.length, sent: 0, refused: voters.length - left.length, failed: 0, left,
    };
}
const mailingIsOver = (mailing, now) => !mailing.left.length || now - mailing.at >= LETTERS.ms;
/** One person less. what: 'sent', 'refused' or 'failed'. */
const checkOff = (mailing, userId, what) => ({ ...mailing, [what]: mailing[what] + 1, left: mailing.left.filter((id) => id !== userId) });

/** Every private message ends with a short thank-you: the owner's rule. */
const THANKS = '💜 Thanks for voting!';
/** Under the result, where it stays for good. The id of the vote says which one, so everybody reads the same, and mostly another one the next time. */
const RESULT_THANKS = [
    '💜 Thank you for voting! People who join in, like you, are what makes this server so much fun.',
    '💜 Thanks for being part of this community! Every vote helps make it a better place.',
    '💜 Thank you for taking part! This server is only as good as the people in it, and we\'re glad you\'re one of them.',
    '💜 Thanks for having your say! Deciding things together is what makes this community fun.',
];
const thanksFor = ({ id }) => RESULT_THANKS[[...String(id)].reduce((n, c) => n + c.codePointAt(0), 0) % RESULT_THANKS.length];

const letterButtons = ({ label, url, off }) => [{
    type: TYPE.row,
    components: [
        { type: TYPE.button, style: 5, label, url },
        { type: TYPE.button, style: 2, label: off ? 'Turn them back on' : 'No more vote messages', custom_id: `pv:dm:${off ? 'on' : 'off'}` },
    ],
}];
/** What the message about a vote says before the sentence about the result, which ends its line. What comes below that line stays. */
const UNTIL = /(\nYou can change it until <t:\d+:f>, unless the vote ends early\. ).*/;
/**
 * The switch of a private message the other way round, when that vote is over. The sentence about the result would say the opposite of what was just
 * pressed. A message with a result has no such sentence: only its buttons change, so its picture stays as it is.
 */
function switched(message, off) {
    const { label, url } = message.components.flatMap((row) => row.components).find((button) => button.style === 5);
    const { title, description = '', color } = message.embeds[0] || {};
    const words = description.replace(UNTIL, `$1Vote messages are ${off ? 'switched off' : 'on again'}.`);
    return { ...(words === description ? {} : { embeds: [{ title, description: words, color }] }), components: letterButtons({ label, url, off }) };
}

/**
 * Embeds, not the containers of the public posts: Discord changes the buttons of these without needing the rest again.
 * No numbers in here: they would be old a minute later, and some votes hide them.
 */
function voteLetter(vote, userId, { url, off }) {
    const { choice, text: idea, hidden } = ballotOf(vote, userId);
    const what = choice !== 'other' ? `You voted for **${choiceText(vote, vote.choices[choice])}**.` : hidden ? text.ideaHidden() : `You voted for your own idea: “${plain(idea)}”`;
    // Nothing corrects this when the vote is cancelled or closed early. So it has to stay true then.
    const then = off ? 'Vote messages are switched off, so the result does not come here.' : 'The result comes here once there is one.';
    return {
        embeds: [{ title: `🖼️ ${vote.question}`, description: `${what}\nYou can change it until ${stamp(vote.closesAt, 'f')}, unless the vote ends early. ${then}${letterNamesNote(vote)}${vote.reworded ? `\n${REWORDED_NOTE}` : ''}${vote.test ? `\n${LETTER_TEST_NOTE}` : ''}\n${THANKS}`, color: colorOf(vote).accent }],
        components: letterButtons({ label: 'See the vote', url, off }), allowedMentions: NO_PINGS,
    };
}

function resultLetter(mailing, { picture }) {
    const { question, total, closedAt, url, test, reworded } = mailing;
    const { title, more } = headline(mailing);
    return {
        embeds: [{
            title: short(title, 250), color: colorOf(mailing).accent,
            description: `**${question}**${more}\n${count(total)} · closed ${stamp(closedAt, 'D')}${reworded ? `\n${REWORDED_NOTE}` : ''}${test ? `\n${LETTER_TEST_NOTE}` : ''}\n\n${standings(mailing)}\n\n${thanksFor(mailing)}`,
            ...(picture ? { image: { url: `attachment://${picture}` } } : {}),
        }],
        components: letterButtons({ label: 'See the result', url, off: false }), allowedMentions: NO_PINGS,
    };
}

// ── Changing an open vote ───────────────────────────────────────────────────
// Only the words and more time. A ballot says which choice by its position, so the choices keep their number and their order.
// `vote.reworded`: the names of the choices before each change that came after the first vote. A name that somebody may have voted
// for never moves to another choice: two changes in a row could otherwise swap two names, and the votes under them.

/** The vote after a change. Whatever is out and names the vote says something old now, so the private messages are due again. */
function changed(vote, what, now) {
    const letters = Object.entries(lettersOf(vote)).map(([userId, letter]) => [userId, letter && letter.messageId ? { ...letter, n: 0 } : letter]);
    return { ...vote, ...what, changes: (vote.changes || 0) + 1, changedAt: now, ...(letters.length ? { letters: Object.fromEntries(letters) } : {}) };
}

/**
 * The box with the words of an open vote was sent: { vote } or { why }, the answer for whoever typed it. `seen`: how many changes there
 * were when the box was opened. `stale`: there were more since then, so the panel it came from shows something old.
 */
function reword(vote, { question, choices, seen, now }) {
    const lines = String(choices ?? '').split(/[\n|]/).map(oneLine);
    const n = lines.filter((c) => c && !isOther(c)).length, words = checkWords(oneLine(question), lines);
    const no = (why, more) => ({ why: text.edit.refused(why, { question, choices }), ...more });
    if (seen !== (vote.changes || 0)) return no(text.edit.stale(), { stale: true });
    if (vote.other === false && lines.some(isOther)) return no(text.edit.reserved());
    if (n !== vote.choices.length) return no(text.edit.number(vote, n));
    if (!words.ok) return no((text.box[words.reason] || text.parse[words.reason])(vote));
    /** The first new name that one of the others has in this list. */
    const moved = (names) => words.choices.find((c, i) => c !== vote.choices[i] && names.some((name, j) => i !== j && asRead(name) === asRead(c)));
    if (moved(vote.choices)) return no(text.edit.order());
    const before = vote.reworded || [], taken = before.map(moved).find(Boolean);
    if (taken) return no(text.edit.taken(choiceText(vote, taken)));
    if (words.question === vote.question && words.choices.every((c, i) => c === vote.choices[i])) return { why: text.edit.nothing() };
    const voted = Object.keys(vote.ballots).length > 0;
    return { vote: changed(vote, { question: words.question, choices: words.choices, ...(voted ? { reworded: [...before, vote.choices] } : {}) }, now) };
}

/** `days` more, answered like reword(). Counted from now it may not be open for longer than a new vote. The same pick twice, or by two people at once, adds days once. */
function addDays(vote, days, { seen, now }) {
    if (!MORE_DAYS.includes(days)) return { why: text.unknown() };
    if (seen !== (vote.changes || 0)) return { why: text.edit.staleDays(vote), stale: true };
    const closesAt = vote.closesAt + days * DAY_MS;
    return closesAt > now + LIMITS.maxDays * DAY_MS ? { why: text.edit.tooLong(vote) } : { vote: changed(vote, { closesAt }, now) };
}

const rewordModal = (vote) => wordsModal({ ...vote, typed: null }, {
    // With the number of changes: a box that was opened before somebody else's change must not undo it.
    customId: `pv:${vote.id}:rewords:${vote.changes || 0}`,
    title: 'Change the words',
    which: `The same ${vote.choices.length} choices in the same order`,
});

/** The answer to `!picvote edit`. Nothing about it is saved: the ids say which vote it is for. `done`: what was just changed. */
function editPanel(vote, { url, done }) {
    const { total } = tally(vote);
    return {
        content: `${done ? `${done}\n\n` : ''}✏️ **Change the ${vote.test ? 'test ' : ''}vote:** “${vote.question}”\n${vote.choices.map((c, i) => `${i + 1}. ${choiceText(vote, c)}`).join('\n')}\nOpen until ${stamp(vote.closesAt, 'F')}, ${count(total)} so far. Every vote stays with its choice. [Go to the vote](${url})`,
        flags: NO_EMBEDS,
        components: [
            { type: TYPE.row, components: [{ type: TYPE.button, style: 1, label: 'Change the words', custom_id: `pv:${vote.id}:reword` }] },
            { type: TYPE.row, components: [{ type: TYPE.menu, custom_id: `pv:${vote.id}:more:${vote.changes || 0}`, placeholder: 'Add days (cannot be taken back)', options: MORE_DAYS.map((n) => ({ label: `${n} more day${n === 1 ? '' : 's'}`, value: String(n) })) }] },
        ],
        allowedMentions: NO_PINGS,
    };
}

/** What changed, for the officials' log: before and after. */
function changesOf(before, after) {
    const line = (what, a, b) => (a === b ? [] : [`${what}: ${a} → ${b}`]);
    return [
        ...line('Question', `“${before.question}”`, `“${after.question}”`),
        ...before.choices.flatMap((c, i) => line(`Choice ${i + 1}`, `“${choiceText(before, c)}”`, `“${choiceText(after, after.choices[i])}”`)),
        ...line('Open until', stamp(before.closesAt, 'f'), stamp(after.closesAt, 'f')),
    ].join('\n');
}

// ── The last call in #general ───────────────────────────────────────────────
// `vote.call`, once it is about to go out:
//   { for, channelId, triedAt }   for: the closing time it was meant for. Whether it arrived is not known yet
//   { …, messageId, text }        it is there, and that is what it says
//   { …, over: true }             somebody deleted it, so it is not touched any more
//   { …, missed: true }           it never got through in time
//   { …, bell }                   the line about the pings it was sent with, see lib/ping-roles.js. It stays there when the words change

const getsCall = (vote) => !vote.test && vote.lastCall !== false && Boolean(vote.messageId) && vote.closesAt - vote.startedAt >= CALL.minOpen;
const hasCall = ({ call }) => Boolean(call && call.messageId);
/** Whether it has to go out now. After a time the bot was down it is late, but not in the last hour. */
const callDue = (vote, now) => getsCall(vote) && !hasCall(vote) && now >= vote.closesAt - CALL.before && now <= vote.closesAt - CALL.notAfter;
/** It was tried, and now it is too late. */
const callMissed = (vote, now) => Boolean(getsCall(vote) && !hasCall(vote) && vote.call && vote.call.triedAt && !vote.call.missed && now > vote.closesAt - CALL.notAfter && now < vote.closesAt);

/** Other words than the daily reset has, which can stand right above it. */
const callText = (vote, url, page) => (vote.call.for < vote.closesAt
    ? `⏰ **More time:** “${vote.question}” stays open until ${stamp(vote.closesAt, 'F')}. [Go to the vote](${url})`
    : `⏰ **Last call!** “${vote.question}” closes ${stamp(vote.closesAt, 'R')}. One press is enough: [go to the vote](${url})`) + (page ? ` · 🔗 [web page to share](${page})` : '') + (vote.call.bell ? `\n${vote.call.bell}` : '');
const callMessage = (vote, url, page) => ({ content: callText(vote, url, page), flags: NO_EMBEDS, allowedMentions: NO_PINGS });
/** Whether a message, as Discord's API returns it, is that line. The bot's answers to commands can have the same link in them. */
const isCallOf = ({ content }, url) => /^⏰ \*\*/.test(content) && content.includes(`](${url})`);

/** The same line when the vote is over. */
function callResult({ question, total, rows, other }, url) {
    const first = rows.filter((r) => r.leads);
    const how = !total ? `🖼️ “${question}” is over. Nobody voted.`
        : first.length > 1 ? `🤝 “${question}” ended in a tie: ${listed(first.map((r) => `**${r.label}**`))}.`
            : first[0] === otherRow({ rows, other }) ? `✍️ “${question}” is over. Other ideas got the most votes.`
                : `🏆 “${question}” is decided: **${first[0].label}** won with ${count(first[0].votes)}.`;
    return `${how} [See the result](${url})`;
}

// ── A run-off after a tie ───────────────────────────────────────────────────
// An offer becomes a vote with the SAME id, like a draft, so one button can never open two.
//   { id, of, question, choices, votes, images, …options, guildId, channelId, messageId, url, at }
//   of, question, channelId, messageId: the vote that tied, whose post has the pictures. url: its result
//   last: it was a run-off itself. triedAt, asked: when the message to the officials was sent, and where it is
// The run-off keeps in `tie` what that message says and where it is, because the offer is gone once it is open.

/** For the officials, or null when no two pictures share the first place. Other never goes into a run-off. */
function createOffer(vote, { id, url, now }) {
    const rows = choiceRows({ ...tally(vote), other: vote.other });
    const tied = rows.flatMap((r, i) => (r.leads ? [i] : []));
    if (tied.length < 2) return null;
    const { question, choices, images, guildId, channelId, messageId, test, runoffOf } = vote;
    return {
        id, of: vote.id, question, choices: tied.map((i) => choices[i]), votes: rows[tied[0]].votes,
        images: images.length === choices.length ? tied.map((i) => images[i]) : images,      // or the one picture for the whole vote
        ...optionsOf({ ...vote, other: false }), guildId, channelId, messageId, url, ...(test ? { test: true } : {}), ...(runoffOf ? { last: true } : {}), at: now,
    };
}
const offerIsOver = (offer, now) => now - offer.at >= RUNOFF.ms;
function createRunoff(offer, { by, now }) {
    const { id, question, choices, votes, url, asked, test } = offer;
    const vote = createVote({ ...offer, question: short(`Run-off: ${question}`, LIMITS.question), days: RUNOFF.days, runoffOf: offer.of, by, now });
    return { ...vote, tie: { id, question, choices, votes, url, asked, ...(offer.fromMembers ? { fromMembers: true } : {}), ...(test ? { test } : {}) } };
}

const tieLine = ({ question, choices, votes, url, last, fromMembers }) => `🤝 **${last ? 'The run-off is a tie too' : 'A tie'}:** “${question}”\n${listed(choices.map((c) => choiceText({ fromMembers }, c)))} have ${count(votes)} each. [See the result](${url})`;
/** The message to the officials. `then` takes the place of the button, once that is of no use any more. */
function offerMessage(offer, then) {
    const asks = !offer.last && !then;
    const more = then || (offer.last ? 'There is no third vote. Now it is up to you to decide.' : `Want to settle it? The button starts a second vote with only these ${offer.choices.length}, open for ${daysLong(RUNOFF.days)}. It works until ${stamp(offer.at + RUNOFF.ms, 'F')}.`);
    return {
        content: `${tieLine(offer)}\n${more}${offer.test ? `\n-# ${TEST_NOTE}` : ''}`, flags: NO_EMBEDS,
        components: asks ? [{ type: TYPE.row, components: [{ type: TYPE.button, style: 1, label: `Vote again (${daysLong(RUNOFF.days)})`, custom_id: `pv:${offer.id}:again` }] }] : [],
        allowedMentions: NO_PINGS,
    };
}
/** Whether a message, as Discord's API returns it, is the one about this tie. */
const isOfferOf = ({ content }, { url }) => /^🤝 \*\*/.test(content) && content.includes(`](${url})`);

// ── Past votes ──────────────────────────────────────────────────────────────

/** Who won, in a few words. */
function outcome({ total, rows, other }) {
    const first = rows.filter((r) => r.leads);
    if (!total) return 'nobody voted';
    if (first.length > 1) return `🤝 a tie: ${short(first.map((r) => r.label).join(' and '), 90)}`;
    return first[0] === otherRow({ rows, other }) ? '✍️ other ideas' : `🏆 ${first[0].label}`;
}

/** The answer to `!picvote history`. `past` is as stored, the oldest first; number 1 is the newest. */
function historyList(past) {
    const lines = past.slice(-HISTORY_SHOWN).reverse().map((p, i) => `**${i + 1}.** ${stamp(p.closedAt, 'd')} · **${short(p.question, 80)}** · ${outcome(p)} · ${count(p.total)} · [See the vote](${p.url})`);
    const more = past.length > lines.length ? `These are the newest ${lines.length} of ${past.length}. ` : '';
    return { embeds: [{ title: '🖼️ Past picture votes', description: `${lines.join('\n')}\n\n${more}\`!picvote history ${Math.min(3, past.length)}\` shows number ${Math.min(3, past.length)} again, with all its numbers.`, color: COLORS.purple.accent }] };
}

/** Votes by their question, and past ones by their date too: with `!picvote new` alone they all have the same question. Many long ones would not fit into one message. */
function namesOf(votes) {
    const all = votes.slice(0, NAMES_SHOWN).map((v) => `“${votes.length > 1 ? short(v.question, 60) : v.question}”${v.closedAt ? ` (${stamp(v.closedAt, 'd')})` : ''}`);
    if (votes.length > NAMES_SHOWN) all.push(`${votes.length - NAMES_SHOWN} more`);
    return listed(all);
}

/** The word that makes `close` and `cancel` mean this vote. */
const word = (vote) => (vote.test ? 'test' : 'real');

/** The example to copy, with the word that was typed: `start` posts at once, so nobody who typed `new` may be shown that one. */
const how = (mode) => `\`!picvote ${mode} New server icon? | Thor | Wukong | 7 days\`${mode === 'new' ? '\nThe words can also wait: `!picvote new` with only the pictures is enough.' : ''}`;
/** In a block of its own, which Discord shows as it is and lets people copy. */
const copyBlock = (s, most) => (oneLine(s) ? `\n\`\`\`\n${String(s).slice(0, most).replaceAll('```', "'''")}\n\`\`\`` : '');
const besidesOther = ({ other }) => (other === false ? '' : ' besides Other');

const GETS_PAGE = '🔗 It gets a public web page to share. The link shows up on the post as soon as the page is there. `!picvote page remove` takes the page down.';

/** The answers to a command or a click. */
const text = {
    /** `web`: the bot makes web pages. */
    usage: (mode, web = false) => `Attach the pictures and type the question and the choices, with \`|\` between them:\n${how(mode)}\nOne picture for all, or one per choice in the same order. "Other" is always added. Pictures can also come from a message you reply to.\n\`!picvote preview …\` only shows it, \`!picvote test …\` tries it out in the channel you type it in. \`!picvote new\` with the pictures sets it up with buttons and menus.${web ? '\nA real vote also gets a public web page with the pictures, unless they are from somebody else\'s message. `!picvote new` lets you choose.' : ''}`,
    parse: {
        usage: (mode, web) => (mode === 'new' ? text.parse.few(mode) : text.usage(mode, web)),
        few: (mode) => `❌ That needs a question and at least ${LIMITS.minChoices} choices besides Other, with \`|\` between them:\n${how(mode)}`,
        many: () => `❌ That is too many choices. The most is ${LIMITS.maxChoices}, and Other is added to them.`,
        twice: () => '❌ Two of the choices are the same.',
        time: () => '❌ Is the last part the time? Then write it in days, for example `| 3 days`. If it is a choice, add the time after it, for example `| 7 days`.',
        days: () => `❌ A vote can be open for ${LIMITS.minDays} to ${LIMITS.maxDays} days.`,
        'question-long': () => `❌ The question is too long. The most is ${LIMITS.question} characters.`,
        'choice-long': () => `❌ One of the choices is too long for a button. The most is ${LIMITS.choice} characters.`,
    },
    /** For the text box of a panel, where there is no `|` to type and nothing to attach. The rest is as in `parse`. */
    box: {
        few: (draft) => `❌ That needs a question and at least ${LIMITS.minChoices} choices${besidesOther(draft)}.`,
        many: (draft) => (draft.other === false ? `❌ That is too many choices. The most is ${LIMITS.maxChoices}.` : text.parse.many()),
        count: (draft) => `❌ There are ${draft.images.length} pictures, so there have to be ${draft.images.length} choices${besidesOther(draft)}.`,
        reserved: () => '❌ Other is the button for typing your own idea, and it is switched off here. Pick “Let people type their own idea” in the menu to have it, or give that choice another name.',
    },
    noPictures: (mode) => `❌ There is no picture. Attach them to the command, or reply to a message that has them.\n${how(mode)}`,
    pictureCount: (pictures, choices) => `❌ ${pictures} pictures do not match ${choices} choices. Attach one picture for the whole vote, or one per choice in the same order.`,
    /** For `!picvote new` without a text, where nobody typed a choice. */
    tooManyPictures: (n) => `❌ That is ${n} pictures. The most is ${LIMITS.maxChoices}, one for each choice.`,
    pictureType: () => '❌ Only PNG, JPEG, GIF and WebP pictures work.',
    pictureSize: () => `❌ One of the pictures is too big. The most is ${LIMITS.imageBytes / 1024 / 1024} MB each.`,
    totalSize: (bytes) => `❌ The pictures are ${Math.ceil(bytes / 1024 / 1024)} MB together. The most for one post is ${LIMITS.totalBytes / 1024 / 1024} MB.`,
    alreadyOpen: (vote, url) => `🖼️ There is already an open ${vote.test ? 'test ' : ''}vote: ${url}\nEnd it first with \`!picvote close ${word(vote)}\` (with a result) or \`!picvote cancel ${word(vote)}\` (without).`,
    notInGeneral: () => '❌ Not in #general. Type it in #beta-testing or #debug-logs, and the test vote appears there.',
    /** For a panel in #general: the command is already typed there, so "type it elsewhere" would not say what to do. */
    notTriedInGeneral: () => '❌ A test vote does not go in #general. Type `!picvote new` with the pictures in #beta-testing and try it there. **Start the vote** works from here.',
    /** `page`: it gets a web page, which is made after the post. `borrowed`: it gets none, because of whose pictures they are. */
    started: (vote, url, { page = false, borrowed = false } = {}) => `✅ The ${vote.test ? 'test ' : ''}vote is open until ${stamp(vote.closesAt, 'F')}: ${url}\n\`!picvote close ${word(vote)}\` ends it early with a result, \`!picvote cancel ${word(vote)}\` removes it, \`!picvote edit ${word(vote)}\` changes the words or adds days.${page ? `\n${GETS_PAGE}` : borrowed ? '\n🔗 It gets no web page, because the pictures are from somebody else\'s message. For a vote with a page, ask them first and use `!picvote new`.' : ''}`,
    /** Discord answered the post with an error, so it may be up or not, see LATE. For officials, whatever they just tried to do with that vote. */
    unsure: (vote) => `⏳ Discord did not say if the ${vote.test ? 'test ' : ''}vote got through. The bot keeps looking for it in <#${vote.channelId}>, which can take ${LATE.ms / 60000} minutes. If it is there, it works like any other vote. If it never shows up, you can start it again after that. \`!picvote cancel ${word(vote)}\` removes it right away.`,
    /** The same for everybody, who can ask with `!picvote`. Also true in the second before a post is up. */
    onTheWay: (vote) => `⏳ A new picture vote, “${vote.question}”, is being posted in <#${vote.channelId}>. It is not known yet if it got through. Look again in a few minutes.`,
    noneYet: () => 'There has been no picture vote yet.',
    noPastYet: () => 'There is no past picture vote yet. `!picvote` shows the open one.',
    noSuchPast: (n) => (n === 1 ? 'There is only one past vote: `!picvote history 1`.' : `There are ${n} past votes. Type a number from 1 to ${n}, for example \`!picvote history 2\`.`),
    noneOpen: () => 'There is no open picture vote.',
    noTestOpen: () => 'There is no open test vote.',
    elsewhere: (vote) => `The only open vote is the test vote in <#${vote.channelId}>. Add the word \`test\` to mean that one.`,
    sure: (action, vote) => `⚠️ This would ${action === 'close' ? 'end the real vote now' : 'delete the real vote with all its votes'}: “${vote.question}”, ${count(Object.keys(vote.ballots).length)} so far.${action === 'cancel' && vote.fromMembers && !vote.tie ? ' Its pictures came from members and go with it, so save the ones you still need.' : ''}\nIf you mean it, type \`!picvote ${action} real\`.`,
    closed: (vote) => `✅ The ${vote.test ? 'test ' : ''}vote is closed and the result is posted in <#${vote.channelId}>.`,
    endedByHand: () => 'The post was already deleted, so the vote ended without a result.',
    /** `unsure`: nobody knows if its post is still to come. */
    cancelled: (vote, unsure) => `🗑️ The ${vote.test ? 'test ' : ''}vote “${vote.question}” is removed, without a result.${unsure ? ` If its post still shows up in <#${vote.channelId}> in the next minutes, the bot deletes it.` : ''}`,
    hideUsage: () => 'Usage: `!picvote hide @user` takes their typed idea off the vote, and off past results.',
    hidden: (userId, vote) => `✅ <@${userId}>'s idea is off the ${vote.test ? 'test ' : ''}vote. It still counts as a vote for Other.`,
    hiddenAway: (userId, vote) => `✅ <@${userId}> votes for a picture now, so the idea was not showing. It stays off “${vote.question}” if they go back to Other.`,
    /** `done` and `failed` are past votes. `closedOff`: channels the bot cannot look into any more, so their posts are as they were. */
    hiddenLater: (userId, done, failed, closedOff = []) => [
        ...(done.length ? [`✅ <@${userId}>'s ${done.length > 1 ? 'ideas are off the results' : 'idea is off the result'} of ${namesOf(done)}.`] : []),
        ...(closedOff.length ? [`⚠️ The bot cannot open ${closedOff.map((id) => `<#${id}>`).join(' and ')} anymore, so a result there may still show it. Delete that one by hand.`] : []),
        ...(done.length ? ['Copies that `!picvote` or `!picvote history` showed in a channel stay. Delete those by hand.'] : []),
        ...(failed.length ? [`❌ That did not work for ${namesOf(failed)}. Type the same command again in a minute.`] : []),
    ].join('\n'),
    /** After a hide on a test vote, which leaves real votes alone. */
    hidesMore: (votes) => `They also typed something on ${namesOf(votes)}. Type the same command again to take that off too.`,
    nothingToHide: (userId) => `<@${userId}> has no idea on the open vote or on a past result.`,
    failed: (e) => `❌ That did not work: ${e.message}. \`!picvote\` shows where the vote stands.`,

    notYours: () => '❌ Only the person who opened this setup can use it.',
    noLongerAllowed: () => '❌ Only officials and admins can start a vote.',
    wrongWords: (why) => `${why}\nNothing changed. Press **Edit the words** to fix it, with one choice per line. What you typed is still there.`,
    onItsWay: () => 'The vote is on its way. Give it a moment.',
    /** `page`: as in started(). The setup can be from before there were pages, and then its options did not say so. */
    panelStarted: (vote, url, { page = false } = {}) => `✅ The vote is open until ${stamp(vote.closesAt, 'F')}: ${url}${page ? `\n${GETS_PAGE}` : ''}`,
    panelDropped: () => '🗑️ Thrown away. The real vote was not started.',
    panelOver: () => `⌛ This setup is over. A setup lasts ${DRAFTS.ms / 3600000} hours, and only the newest ${DRAFTS.kept} are kept. \`!picvote new\` with the pictures makes a new one.`,
    panelGone: () => '❌ The setup was deleted, and the pictures with it. `!picvote new` with the pictures makes a new one.',
    notRedrawn: () => 'That is saved, but the preview could not be redrawn. The next change shows both.',

    onlyOfficials: () => '❌ Only officials and admins can use this button.',
    /** About `!picvote edit`. */
    edit: {
        which: () => 'There is a real vote and a test vote open. Type `!picvote edit real` or `!picvote edit test`.',
        over: () => '⌛ That vote is closed, so it cannot be changed anymore.',
        saved: () => '✅ Saved. The post shows it in a few seconds.',
        /** Nothing in the panel makes the time shorter again. */
        savedDays: (vote) => `${text.edit.saved()} \`!picvote close ${word(vote)}\` ends the vote earlier.`,
        /** With what was typed, because the box opens with the words of the vote again. */
        refused: (why, { question, choices }) => `${why}\nYour words are not saved. Here they are, to copy them into the box again:${copyBlock(question, LIMITS.question)}${copyBlock(choices, WORDS_BOX)}`,
        stale: () => '❌ This vote was changed while you were typing. Press **Change the words** again to see how it is now.',
        staleDays: ({ closesAt }) => `❌ This vote was changed in the meantime, so no days were added. It is open until ${stamp(closesAt, 'F')}. If that is not enough, pick the days again.`,
        nothing: () => 'Those are the words it has already, so nothing changed.',
        number: ({ choices }, n) => `❌ This vote has ${choices.length} choices, and there are ${n} in your list. The number has to stay the same, because every vote stays with its choice.`,
        order: () => '❌ The choices have to stay in their order, because every vote stays with its choice. Give each line only a better name for the same choice.',
        taken: (name) => `❌ Another choice was called “${name}” when people voted. Every vote stays with its choice, so give this one another name.`,
        reserved: () => '❌ Other is the button for typing your own idea, and this vote has none. Give that choice another name.',
        tooLong: ({ closesAt }) => `❌ That is too long, so no days were added. A vote can close at most ${LIMITS.maxDays} days from today, and this one is open until ${stamp(closesAt, 'F')} already.`,
    },
    /** About the button "Vote again" and what comes of it. */
    runoff: {
        by: (userId, url) => `✅ <@${userId}> started the run-off: [go to the vote](${url})`,
        removed: () => '🗑️ The run-off was removed without a result. `!picvote new` with the pictures sets up another one.',
        already: (url) => `The run-off was started already: ${url}`,
        waits: (vote, url, offer) => {
            const until = offer.at + RUNOFF.ms;
            const then = vote.closesAt < until ? `This button keeps working until ${stamp(until, 'F')}.`
                : `This button only works until ${stamp(until, 'F')}, and that vote is open for longer. End that one early with \`!picvote close ${word(vote)}\`, or set up a second vote later with \`!picvote new\` and the pictures.`;
            return `🖼️ Another ${vote.test ? 'test ' : ''}vote is open right now, and that one has to close first: ${url}\n${then}`;
        },
        /** Somebody may have pressed it while another vote was open. */
        ranOut: () => `⌛ The ${daysLong(RUNOFF.ms / DAY_MS)} are over, so there is no run-off.`,
        over: () => `⌛ This button does not work anymore. It starts one run-off, within ${daysLong(RUNOFF.ms / DAY_MS)} after the tie.`,
        noPictures: () => '❌ The post of that vote is gone, and the pictures with it. `!picvote new` with the pictures sets up a second vote.',
    },

    /** For the officials' log. Numbers only, no names. */
    delivered: ({ sent, voters, refused, failed, left }) => {
        const lost = failed + left.length;
        return `result sent to ${sent} of ${voters} voter${voters === 1 ? '' : 's'}.${refused ? ` ${refused} take${refused === 1 ? 's' : ''} no messages.` : ''}${lost ? ` ${lost} could not be reached.` : ''}`;
    },

    /** About the button "Who voted?", and what else is said about a vote that has it. */
    who: {
        first: () => 'Vote first, then you can see it.',
        later: () => 'Everybody can see that when the vote closes, but not before.',
        secret: () => 'This vote does not show who voted for what.',
        gone: () => 'The bot does not keep that list anymore.',
        /** Under the answer to a click that counted. Discord adds "Only you can see this" to that answer, which is not true of the vote. */
        yours: ({ names, hideNumbers }) => (!names ? '' : hideNumbers ? '\n👥 When the vote closes, everybody can see who voted for what.' : '\n👥 Press **Who voted?** to see the other votes. The others can see yours too.'),
    },

    voted: (label, changed) => `✅ ${changed ? 'Changed. ' : ''}Your vote: **${label}**. Press another button if you change your mind.`,
    same: (label) => `You already voted for **${label}**. Press another button to change it.`,
    ideaIn: () => '✅ Your idea is on the board and counts as your vote. Press **Other…** again to change it.',
    ideaHidden: () => 'Your vote counts for **Other**. An official took your idea off this vote, so what you type is not shown.',
    empty: () => '❌ That was empty, so nothing changed. Press **Other…** and type your idea.',
    voteClosed: () => 'This vote is closed.',
    unknown: () => '❌ That choice is not part of this vote.',
    /** For the officials' log. */
    noBoard: (why) => `its pictures could not be put together into one: ${why}. So they are shown one by one, and a phone may cut off their sides.`,
    notSaved: () => '❌ That could not be saved, so it does not count. Please try again in a minute.',
};

module.exports = {
    LIMITS, NO_PINGS, ERRANDS, LATE, wantsPage, CALL, RUNOFF, BOARD_WITH_OTHER, isBoard, parseStart, defaultWords, picturesFit, roomForBoard, boardName, needsBoard, emptyState, createVote, isPostOf, cast, hideIdea, tally, summary, openForReset,
    createDraft, draftIsOver, newestDrafts, pick, setWords, previewOf, panel, panelLine, wordsModal,
    reword, addDays, rewordModal, editPanel, changesOf, callDue, callMissed, hasCall, callText, callMessage, isCallOf, callResult,
    createOffer, offerIsOver, createRunoff, offerMessage, isOfferOf,
    whoVoted, trialOf,
    letterOf, setLetter, oweLetter, lettersDue, createMailing, mailingIsOver, checkOff, switched, voteLetter, resultLetter,
    render, ideaModal, winnerPictures, result, resultPayload, isResultOf, leadsTo, mediaOf, historyList, colorOf, stamp, count, text,
    cleanIdea, asRead, asTyped, choiceText,
};
