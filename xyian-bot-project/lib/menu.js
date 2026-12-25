'use strict';

// ── The menu: rules and texts ───────────────────────────────────────────────
// What members look up, behind one tap: "What do you want to do?" with a button for each thing. The
// same answers come from the / commands. Whoever taps gets the answer alone, and can show it to everybody.
//
// Pure: no Discord, no clock, no disk. lib/menu-desk.js does the rest.
//
// The ids of the buttons, all with `mn:` in front:
//   mn:rank, mn:badges, …          a button of the panel. On a standing post its code follows: mn:rank:<id>
//   mn:menu                        opens the panel
//   mn:to:<board>                  the other leaderboard, in the same answer
//   mn:show:<what>:<of what>       "Show everyone" under an answer
//   mn:help                        the menu with the sections of `!help`, see lib/help.js
//
// Saved, in data/menu.json: { posts: [{ id, channelId, messageId, at, triedAt, removing }] }, one for each `!menu post`.
//   id: on its buttons, so that the bot knows this post again. No messageId: whether it arrived is not known yet.
//   triedAt: when Discord answered it with an error. removing: somebody typed `!menu remove`

const { nowAndNext, parseDay } = require('./event-calendar');
const { LATE } = require('./picture-vote');

const DAY_MS = 24 * 60 * 60 * 1000;
const COMPONENTS_V2 = 1 << 15, EPHEMERAL = 1 << 6;
const TYPE = { row: 1, button: 2, text: 10, container: 17 };
const STYLE = { blue: 1, gray: 2, link: 5 };
const COLOR = { menu: 0x9b59b6, events: 0x3498db };
const NO_PINGS = { parse: [] };
/** Discord allows 4,000 characters in the texts of one message. */
const TEXT_MOST = 3800;

const words = (content) => ({ type: TYPE.text, content });
const button = (id, label, emoji, style = STYLE.gray) => ({ type: TYPE.button, style, custom_id: `mn:${id}`, label, emoji: { name: emoji } });
const link = (label, url, emoji) => ({ type: TYPE.button, style: STYLE.link, label, url, ...(emoji ? { emoji: { name: emoji } } : {}) });
const row = (...components) => ({ type: TYPE.row, components });
const box = (color, ...components) => ({ flags: COMPONENTS_V2, components: [{ type: TYPE.container, accent_color: color, components }], allowedMentions: NO_PINGS });
const stamp = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;

// ── The panel ───────────────────────────────────────────────────────────────

/**
 * "What do you want to do?" Two buttons in a row, with short names, because that is what fits next to each other on a phone.
 * `mark`: the code of a standing post. Nothing in here may change by itself, or every start would edit those posts.
 */
function panel({ mark, notify, aiUrl }) {
    const b = (id, ...look) => button(mark ? `${id}:${mark}` : id, ...look);
    const all = [
        b('rank', 'My rank', '🏅'), b('badges', 'My badges', '🏆'),
        b('board', 'Leaderboard', '📊'), b('records', 'Records', '🏁'),
        b('events', 'Events', '📅'), b('vote', 'Picture vote', '🖼️'),
        ...(notify ? [b('notify', 'Notifications', '🔔')] : []), link('Ask AI', aiUrl, '🧠'),
    ];
    const rows = [];
    for (let i = 0; i < all.length; i += 2) rows.push(row(...all.slice(i, i + 2)));
    return box(COLOR.menu, words('## What do you want to do?\nTap a button. Only you see the answer.'), ...rows, words('-# You can also type `/menu` to get these buttons.'));
}

/** Under the welcome post of a new member in #general. */
const welcomeRow = () => row(button('menu', 'What can I do here?', '👋', STYLE.blue));

function* nodes(components) { for (const c of components || []) { yield c; yield* nodes(c.components); } }
/** The code of the standing post that this message is, as Discord's API returns it. Of any other message it is undefined. */
const codeOf = (message) => [...nodes(message.components)].map((c) => /^mn:rank:(.+)$/.exec(c.custom_id)?.[1]).find(Boolean);

/** Discord adds fields of its own to what it was sent, and can leave out the invisible sign after some emojis. So only what somebody sees or taps is compared. */
function look(components) {
    const plain = (s) => (s ? String(s).replace(/\ufe0f/g, '').trim() : undefined);
    const of = (c) => [c.type, plain(c.content), plain(c.label), c.style, c.custom_id, c.url, plain(c.emoji?.name), c.accent_color, (c.components || []).map(of)].map((v) => v ?? null);
    return JSON.stringify((components || []).map(of));
}

// ── The answers ─────────────────────────────────────────────────────────────

const isV2 = (payload) => Boolean((payload.flags || 0) & COMPONENTS_V2);
/** For putting it in the place of another answer: what that one had and this one has not is gone. */
const instead = (payload) => (isV2(payload) ? payload : { content: '', embeds: [], components: [], ...payload });
/** With a line on top. */
const withLine = (payload, line) => (isV2(payload) ? { ...payload, components: [words(line), ...payload.components] }
    : { ...payload, content: [line, payload.content].filter(Boolean).join('\n') });
/** With buttons under it. */
const withButtons = (payload, ...buttons) => (buttons.length ? { ...payload, components: [...(payload.components || []), row(...buttons)] } : payload);

const showButton = (what, of) => button(`show:${what}:${of}`, 'Show everyone', '📣');
const isShow = (c) => String(c.custom_id || '').startsWith('mn:show:');
/** A picture that is already on the message goes by its file name. Discord takes the address it sent us for a new one. */
const fileNamed = (url) => (/^https:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\/(?:ephemeral-)?attachments\/[^?]*\/([^/?]+)/.exec(url) || [])[1];
function sendable(c) {
    const out = Object.fromEntries(Object.entries(c).map(([key, v]) => [key, Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? sendable(x) : x)) : v && typeof v === 'object' ? sendable(v) : v]));
    if (typeof c.url !== 'string' || c.type === TYPE.button) return out;
    return { url: fileNamed(c.url) ? `attachment://${fileNamed(c.url)}` : c.url };
}
/** What is on an answer, as Discord sent it, in the form in which it can be sent back. */
const asSent = (components) => components.map(sendable);
/** The same without "Show everyone". */
const withoutShow = (components) => asSent(components)
    .map((c) => (c.type === TYPE.row ? { ...c, components: c.components.filter((x) => !isShow(x)) } : c))
    .filter((c) => c.type !== TYPE.row || c.components.length);

/** The two leaderboards: the choices of the / command, and the button that leads to the other one. */
const BOARDS = { community: { label: 'Everybody', emoji: '🏘️' }, 'cross-server': { label: '#cross-server', emoji: '🌐' } };
const otherBoard = (id) => { const [other] = Object.keys(BOARDS).filter((key) => key !== id); return button(`to:${other}`, BOARDS[other].label, BOARDS[other].emoji); };

/**
 * What is on in the game, what has started, and what comes next. A start is midnight UTC of its day, and everybody reads it in
 * their own time. In America that is the day before, so for what is still to come the hour stands there as well.
 * Of an end only the day is known, so no hour stands there: noon of that day is the same date almost everywhere.
 * Without a printed end nobody can say that something is still on, so it has a heading of its own. With a known length (`lasts`)
 * the calendar takes it away when it is over, so the note that it may be over already is not about that one.
 */
function events(now, aiUrl, list) {
    const { on, started, changed, next } = nowAndNext(now, list);
    const open = started.filter((e) => !e.lasts), [one, some] = open.length < started.length ? ['the other one', 'the others'] : ['this one', 'these'];
    const note = open.length && `-# The game does not say when ${open.length > 1 ? `${some} end, so some` : `${one} ends, so it`} may be over already.`;
    const startOf = (e) => parseDay(e.start) * DAY_MS, last = (e) => stamp((parseDay(e.end) + 0.5) * DAY_MS, 'D');
    const byStart = (all, heading, nameOf) => [...new Set(all.map(startOf))].map((at) => `- ${heading(at)}: ${all.filter((e) => startOf(e) === at).map(nameOf).join(', ')}`);
    const named = (e) => `**${e.name}**${e.lasts ? ` (${e.lasts[0].toLowerCase()}${e.lasts.slice(1).replace(/\.$/, '')})` : ''}`;
    const parts = [
        ['On now', on.map((e) => `- **${e.name}** (last day ${last(e)})`)],
        ['Started', byStart(started, (at) => stamp(at, 'D'), named), note],
        ['New in the game', byStart(changed, (at) => `Since ${stamp(at, 'D')}`, named)],
        ['Coming up', byStart(next, (at) => `${stamp(at, 'f')} (${stamp(at, 'R')})`, (e) => `${named(e)}${e.end === null ? '' : ` (last day ${last(e)})`}`)],
    ].filter(([, lines]) => lines.length).flatMap(([heading, lines, under], i) => [`${i ? '\n' : ''}**${heading}**`, ...lines, ...(under ? [under] : [])]);
    const none = 'I have no dates of events right now. When the game announces new ones, they come here.';
    let content = '## 📅 Events in the game\n';
    if (!parts.length) content += none;
    // The next ones come first, so what does not fit is the furthest away.
    for (const [i, part] of parts.entries()) {
        if (content.length + part.length > TEXT_MOST) { content += '\n- And more after that.'; break; }
        content += `${i ? '\n' : ''}${part}`;
    }
    return box(COLOR.events, words(content), row(link('Ask our AI', aiUrl, '🧠')));
}

// ── The standing posts ──────────────────────────────────────────────────────

/** The saved state, without anything damaged. */
const readState = (saved) => ({ posts: (Array.isArray(saved?.posts) ? saved.posts : []).filter((p) => p && p.id && p.channelId && Number.isFinite(p.at)) });

/** What `!menu <word>` needs: the panel is for everybody, a standing post is up to the officials. */
const ACTIONS = ['post', 'remove'];
const actionOf = (argText) => { const word = String(argText || '').trim().toLowerCase().split(/\s+/)[0]; return ACTIONS.includes(word) ? word : null; };

// ── The / commands ──────────────────────────────────────────────────────────

const USER = 6, STRING = 3;
const memberOption = (what) => ({ type: USER, name: 'member', description: `Whose ${what}? Leave it empty for your own` });
const COMMANDS = [
    { name: 'menu', description: 'What do you want to do? Everything on buttons' },
    { name: 'rank', description: 'Your rank and your points', options: [memberOption('rank')] },
    { name: 'badges', description: 'Your badges, and the next ones', options: [memberOption('badges')] },
    { name: 'leaderboard', description: 'The top 10', options: [{ type: STRING, name: 'board', description: 'Which one? Leave it empty for everybody', choices: Object.entries(BOARDS).map(([value, { label }]) => ({ name: label, value })) }] },
    { name: 'events', description: 'What is on in the game, and what comes next' },
    { name: 'vote', description: 'The open picture vote, or the last result' },
    { name: 'records', description: 'Who holds each server record' },
];

const text = {
    sharedBy: (userId) => `📣 <@${userId}> shows this to everybody.`,
    notHere: () => '❌ I cannot show this to everybody in this channel. You still see it here.',
    refused: () => '❌ I am not allowed to post this here, so only you see it.',
    notSure: () => '⚠️ Discord did not answer me. Please look at the channel first: maybe everybody can see it already.',
    oldButton: () => 'This button does not work any more. Type `/menu` to get the new ones.',

    // For officials.
    posted: (url) => `✅ The buttons are up: ${url}\nThey stay there, also when I start again. \`!menu remove\` in this channel takes them away.`,
    already: (...urls) => `The buttons are in this channel already: ${urls.join(' ')}\nTo move them down, type \`!menu remove\` and then \`!menu post\`.`,
    postRefused: (reason) => `❌ Nothing was posted: ${reason}`,
    postNotSure: () => `⏳ Discord did not answer me, so I do not know yet if the buttons are up. I keep looking for them, which can take ${LATE.ms / 60000} minutes. If they are not there after that, type \`!menu post\` again.`,
    removed: () => '🗑️ The buttons are gone from this channel.',
    noneHere: (urls) => `I found no buttons of mine in this channel that stay.${urls.length ? ` Others are here:\n${urls.join('\n')}` : ''}`,
    removeLater: () => '⏳ Discord did not answer me. I keep trying to take the buttons away.',
    removeRefused: (reason) => `❌ I could not take them away: ${reason}`,
    failed: (reason) => `❌ That did not work: ${reason}`,
};

module.exports = {
    COMPONENTS_V2, EPHEMERAL, NO_PINGS, BOARDS, COMMANDS,
    panel, welcomeRow, codeOf, look, nodes,
    instead, withLine, withButtons, showButton, asSent, withoutShow, otherBoard, link, events,
    readState, actionOf, text,
};
