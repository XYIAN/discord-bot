'use strict';

// ── Web pages of picture votes: what they are told, and how ─────────────────
// A real vote can have a page on the web, for people who are not in Discord. A small program of
// its own makes and shows it. That program is not in this repo. The bot only sends it the facts
// of a vote and its pictures, over the private network of the server both run on.
//
// It gets what stands on the post: the question, the names of the pictures, the closing time, and
// once the vote is closed who won and the numbers. NEVER the name or the id of a member, and
// never what somebody typed under Other. So hiding an idea has nothing to change there.
//
// Pure, except for createVotePages(), which does the sending. When something is sent, and what the
// bot does when it does not work, is in lib/vote-page-desk.js.

const P = require('./picture-vote');

// ── The facts ───────────────────────────────────────────────────────────────

const NAME_MOST = 30;
/** Discord's ids have 17 digits or more. The program refuses every text with that many, so that no id gets on a page by mistake. */
const ID_LIKE = /\d{17,}/;
/** An é comes apart into a plain letter and a mark. These do not. */
const PLAIN = [[/ß/g, 'ss'], [/æ/g, 'ae'], [/œ/g, 'oe'], [/ø/g, 'o'], [/đ/g, 'd'], [/ł/g, 'l'], [/ı/g, 'i']];

/** How the link of a vote ends: some words from the start of its question, and its id. Made once and kept, also when the question changes, or a link that is out would lead nowhere. */
function linkEnd(question, id) {
    const unmarked = question.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '');
    const [first, ...others] = PLAIN.reduce((s, [letter, plain]) => s.replace(letter, plain), unmarked).replace(/[^a-z0-9]+/g, ' ').trim().split(' ');
    let name = first.slice(0, NAME_MOST);
    for (const word of others) {
        if (name.length + 1 + word.length > NAME_MOST) break;
        name += `-${word}`;
    }
    return `${name && !ID_LIKE.test(name) ? name : 'vote'}-${id}`;
}

/** The page is purple itself, so the bot's normal purple would not be seen on it. That one becomes orange. */
const pageColor = (color) => (color === P.colorOf({}).accent ? '#d9791f' : `#${color.toString(16).padStart(6, '0')}`);

const NAMES_OF_IDS = [
    [/\\?<@&\d+>/g, 'a role'], [/\\?<@!?\d+>/g, 'a member'], [/\\?<(?:#\d+|id:\w+)>/g, 'a channel'],
    [/<a?:(\w+):\d+>/g, '$1'], [/<\/([^:<>]+):\d+>/g, '/$1'], [/<t:-?\d+(?::\w)?>/g, 'a date'],
];
/** What officials type can be bold, a link and so on. Nested ones come off one after the other. */
const SIGNS = [
    [/\[([^\]]+)\]\(<?https?:\/\/[^)\s]+\)/g, '$1'], [/`+([^`]+)`+/g, '$1'], [/(\*{1,3})(?=[^\s*])(.*?[^\s*])\1/g, '$2'], [/__(?=\S)(.*?\S)__/g, '$1'],
    [/(?<![\p{L}\p{N}_])_(?=\S)([^_]*?\S)_(?![\p{L}\p{N}_])/gu, '$1'], [/~~(.+?)~~/g, '$1'], [/\|\|(.+?)\|\|/g, '$1'],
];
/** A sign with a backslash before it stands for itself. While the others come off, it is a character that nobody types. */
const KEPT = 0xe000;
const keepEscaped = (s) => s.replace(/[\ue000-\ue0ff]/g, '').replace(/\\([!-/:-@[-`{-~])/g, (_, sign) => String.fromCharCode(KEPT + sign.charCodeAt(0)));
const showEscaped = (s) => s.replace(/[\ue000-\ue0ff]/g, (c) => String.fromCharCode(c.charCodeAt(0) - KEPT));

/** Without half emojis, unseen characters and line breaks. */
const inOneLine = (s) => P.cleanIdea(String(s ?? '').replace(/\p{Cs}/gu, '').replace(/[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g, ''));

/** A text of a vote as a web page can show it. `signs: false`: it is no text of an official, so a star in it is a star. */
function clean(text, most, fallback, { signs = true } = {}) {
    let s = inOneLine(text);
    for (const [id, words] of NAMES_OF_IDS) s = s.replace(id, words);
    if (signs) s = showEscaped([...SIGNS, ...SIGNS].reduce((t, [sign, words]) => t.replace(sign, words), keepEscaped(s)));
    s = s.replace(new RegExp(ID_LIKE, 'g'), 'a number');                        // last, because taking signs away can bring digits together
    return inOneLine(s).slice(0, most).replace(/[\ud800-\udbff]$/, '').trim() || fallback;
}

const seconds = (ms) => Math.floor(ms / 1000);
/** Who came first and the numbers, from the rows of tally(). The page makes its own sentence of it. */
function resultOf(rows, other) {
    const own = other === false ? null : rows.at(-1), choices = own ? rows.slice(0, -1) : rows;
    return { first: choices.flatMap((r, i) => (r.leads ? [i] : [])), other: Boolean(own && own.leads), votes: choices.map((r) => r.votes), ...(own ? { otherVotes: own.votes } : {}) };
}
function facts({ question, choices, fromMembers, other, color, closesAt, url, rows }) {
    return {
        state: rows ? 'closed' : 'open',
        question: clean(question, P.LIMITS.question, 'Community vote'),
        choices: choices.map((name, i) => clean(name, P.LIMITS.choice, `Picture ${i + 1}`, { signs: !fromMembers })),
        other: other !== false, closes: seconds(closesAt), accent: pageColor(P.colorOf({ color }).accent), vote: url,
        ...(rows ? { result: resultOf(rows, other) } : {}),
    };
}
/** Of a vote from the open ones. `closed`: its time is up, and the numbers are the last ones. */
const factsOf = (vote, url, { closed = false } = {}) => facts({ ...vote, url, rows: closed && P.tally(vote).rows });
/** Of a past vote, when the bot could not do that as it closed. Its rows have the names as they stand in a text of Discord. */
const pastFacts = (past) => facts({
    ...past, closesAt: past.closedAt,
    choices: (past.other === false ? past.rows : past.rows.slice(0, -1)).map((r) => (past.fromMembers ? r.label.replace(/\\([\\*_~`|[\]()<>#@:])/g, '$1') : r.label)),
});

// ── Sending them ────────────────────────────────────────────────────────────

/** The start of an address and nothing more, or null: it goes into links in public posts. */
function originOf(text, kinds) {
    try {
        const { protocol, pathname, search, hash, username, origin } = new URL(String(text ?? '').trim());
        return kinds.includes(protocol) && pathname === '/' && !search && !hash && !username ? origin : null;
    } catch {
        return null;
    }
}

const WHO = 'The program that makes the pages';
/** Why there was no answer, in words for the log of the officials, so without the private address. */
function reasonOf(e, ms) {
    if (e && e.name === 'TimeoutError') return `${WHO} gave no answer within ${ms / 1000} seconds.`;
    const code = [e && e.cause && e.cause.code, e && e.code].find((c) => typeof c === 'string');
    return `${WHO} does not answer${code ? ` (${code})` : ''}.`;
}

/**
 * The program that makes the pages, or null: then the bot makes none, and everything about them is as if it did not exist.
 * @param {string} deps.url    where the bot reaches it, on the private network
 * @param {string} deps.site   where everybody sees the pages, https only
 */
function createVotePages({ url, site, fetch = (...args) => globalThis.fetch(...args), ms = 30000 }) {
    const inside = originOf(url, ['http:', 'https:']), outside = originOf(site, ['https:']);
    if (!inside || !outside) return null;

    /** Its answer. An error has `status` when the program said no, and none when nobody knows what became of the request. */
    async function ask(method, path, body) {
        let status, text, said = {};
        try {
            const response = await fetch(`${inside}${path}`, { method, body, signal: AbortSignal.timeout(ms), redirect: 'error' });
            status = response.status;
            text = await response.text();
        } catch (e) {
            throw new Error(reasonOf(e, ms));
        }
        try { said = JSON.parse(text) || {}; } catch { /* its status says enough */ }
        if (status !== 200) throw Object.assign(new Error(`${WHO} answered ${status}${said.error ? `: ${String(said.error).slice(0, 200)}` : ''}.`), { status });
        return said;
    }
    const strange = () => new Error(`${WHO} gave an answer that the bot does not understand.`);

    return {
        site: outside,
        /** Everything about a vote at once, so that sending it again also repairs a page. `files`: one for each choice, or one for all. */
        async send(facts, files) {
            const form = new FormData();
            form.set('facts', JSON.stringify(facts));
            files.forEach((data, i) => form.append('picture', new Blob([data]), String(i + 1)));
            const said = await ask('PUT', `/votes/${facts.id}`, form);
            if (said.id !== facts.id || said.n !== facts.n) throw strange();
        },
        /** What it has: { votes: { id: version }, drawing }. */
        async list() {
            const { votes, drawing } = await ask('GET', '/votes');
            if (!votes || typeof votes !== 'object') throw strange();
            return { votes, drawing };
        },
    };
}

// ── Texts ───────────────────────────────────────────────────────────────────

const text = {
    // For the log of the officials, after the name of the vote.
    up: ({ link }) => `: its web page is up: ${link}`,
    down: () => ': its web page is down.',
    /** `up`: an older version of it is there. `how`: the command. */
    failed: ({ up, how, why }) => (up ? `: its web page could not be changed, so it still shows how things were before. The vote is not affected. ${how} tries again. ${why}` : `: its web page could not be made. The vote is not affected. ${how} tries again. ${why}`),
    /** The vote was cancelled, or its post was deleted by hand. `up`: the page was up for sure. Otherwise every answer about it was lost, or it never came up. */
    stays: ({ up, why }) => (up ? ` ended without a result, but its web page still shows it. The bot keeps trying to change that. ${why}` : ` ended without a result. It is not known if its web page is up, so the bot keeps trying to change it. ${why}`),
    staysForGood: ({ up, why }) => (up ? ` ended without a result, but its web page still shows it, and trying again does not help. ${why}` : ` ended without a result. It is not known if its web page is up, and trying again does not help. ${why}`),
    stillUp: ({ up, why }) => (up ? `: its web page could not be taken down so far. The bot keeps trying. ${why}` : `: it is not known if its web page is up. The bot keeps trying to take it down. ${why}`),
    stillUpForGood: ({ up, how, why }) => (up ? `: its web page could not be taken down. ${how} tries again. ${why}` : `: it is not known if its web page is up. ${how} tries again to take it down. ${why}`),
    noDrawing: ({ why }) => `⚠️ Web pages of picture votes cannot be drawn right now: ${why}`,

    // The answers to `!picvote page`.
    making: ({ question, link }) => `🔗 The bot is making the web page of “${question}” again, with the pictures that are on its post now. Look at it in a minute: <${link}>`,
    /** The post of a vote that is over cannot be drawn again. */
    taking: ({ question, link, how, past }) => `🗑️ The bot is taking the web page of “${question}” down. ${past ? 'The link on the result goes too. If the closed post has one, it stays, and leads to a page that says it is gone.' : 'The link on the post goes too, and the one in the last call.'} Look in a minute if the page is gone: <${link}>\nThe pictures can still open for up to a day for whoever has their address, and Discord and other apps keep their own copy of the preview.\n${how} brings it back.`,
    /** It never came up, or it is down already. */
    notUp: ({ question, link, how }) => `🗑️ The web page of “${question}” is not up, as far as the bot knows. If it is up after all, the bot takes it down: <${link}>\n${how} makes it.`,
    none: () => 'The bot makes no web page for this vote. That is decided when a vote starts.',
    onlyReal: () => 'A test vote never gets a web page. For a past vote, add its number from `!picvote history`, for example `!picvote page 1`.',
    noneOpen: () => 'There is no open picture vote. For a past one, add its number from `!picvote history`, for example `!picvote page 1` or `!picvote page remove 1`.',
    usage: () => '`!picvote page` makes the web page of the open vote again. `!picvote page remove` takes it down. For a past vote, add its number from `!picvote history`, for example `!picvote page 1`.',
};

module.exports = { linkEnd, pageColor, clean, factsOf, pastFacts, createVotePages, text };
