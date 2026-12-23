'use strict';

// ── Picture vote: rules and texts ───────────────────────────────────────────
// A post with pictures and vote buttons, plus "Other", which opens a text box.
// Discord's own polls can show no pictures and take no typed answers.
//
// Pure: no Discord, no clock, no disk, and nothing changes its arguments.
// lib/picture-vote-desk.js does the posting.
//
// Typed ideas are public right away, with the member's name (the owner's
// decision, December 2026). `!picvote hide @user` takes one off.

const LIMITS = {
    question: 200,
    choice: 60,                       // Discord allows 80 on a button, but it cuts long ones on a phone
    minChoices: 2,
    maxChoices: 6,                    // 7 would still fit Discord's 40 components per message, 8 would not
    idea: 200,
    minDays: 1,
    maxDays: 14,
    days: 7,
    imageBytes: 8 * 1024 * 1024,
    totalBytes: 24 * 1024 * 1024,     // Discord refuses a whole message above 25 MB
};
/** On the post itself. The rest is counted: "and 3 more". Discord allows 4,000 characters for the whole message. */
const IDEAS_SHOWN = 8;
const IDEAS_CHARS = 1800;

const DAY_MS = 24 * 60 * 60 * 1000;
const COLOR = 0x9b59b6;
const COMPONENTS_V2 = 1 << 15;
const TYPE = { row: 1, button: 2, textInput: 4, section: 9, text: 10, thumbnail: 11, gallery: 12, separator: 14, container: 17, label: 18 };
const NO_PINGS = { parse: [] };

const stamp = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;
const count = (n) => `${n} vote${n === 1 ? '' : 's'}`;
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Characters that show nothing: blanks that do not count as spaces, and marks that turn the text around them backwards. */
const UNSEEN = /[\u00ad\u061c\u115f\u1160\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\uffa0]/g;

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

// ── Starting one ────────────────────────────────────────────────────────────

/** `<question> | <choice> | <choice> … [| 3 days]` */
function parseStart(argText) {
    const parts = String(argText ?? '').split('|').map(oneLine);
    const question = parts.shift();
    if (!question) return { ok: false, reason: 'usage' };
    let choices = parts.filter(Boolean);
    let days = LIMITS.days;
    const last = /^(?:days\s*[=:]?\s*(\d+)|(\d+)\s*days?)$/i.exec(choices.at(-1) || '');
    if (last) {
        days = Number(last[1] || last[2]);
        choices.pop();
    } else if (/^\d+(?:[.,]\d+)?\s*(?:d|h|w|days?|hours?|weeks?|months?)$/i.test(choices.at(-1) || '')) {
        // A time in a form we do not take, or a choice such as "3D"? Asking beats a wrong button on a public post.
        return { ok: false, reason: 'time' };
    }
    choices = choices.filter((c) => c.toLowerCase() !== 'other');          // always added, with its own text box

    const no = (reason) => ({ ok: false, reason });
    if (question.length > LIMITS.question) return no('question-long');
    if (choices.length < LIMITS.minChoices) return no('few');
    if (choices.length > LIMITS.maxChoices) return no('many');
    if (choices.some((c) => c.length > LIMITS.choice)) return no('choice-long');
    if (new Set(choices.map((c) => c.toLowerCase())).size < choices.length) return no('twice');
    if (days < LIMITS.minDays || days > LIMITS.maxDays) return no('days');
    return { ok: true, question, choices, days };
}

const emptyState = () => ({ open: [], past: [] });

function createVote({ id, question, choices, days, images, guildId, channelId, test = false, by, now }) {
    return {
        id, question, choices, days, images, guildId, channelId, test: Boolean(test), by,
        startedAt: now, closesAt: now + days * DAY_MS, messageId: null, ballots: {},
    };
}

// ── Voting ──────────────────────────────────────────────────────────────────

const ballotOf = (vote, userId) => (Object.hasOwn(vote.ballots, userId) ? vote.ballots[userId] : null);

/** One vote per person: a new one takes the place of the old one. */
function cast(vote, { userId, choice, text, now }) {
    const no = (reason) => ({ ok: false, reason });
    if (now >= vote.closesAt) return no('closed');
    if (choice !== 'other' && !(Number.isInteger(choice) && choice >= 0 && choice < vote.choices.length)) return no('unknown');
    const old = ballotOf(vote, userId);
    if (choice !== 'other' && old && old.choice === choice) return no('same');
    const idea = choice === 'other' ? cleanIdea(text) : null;
    if (idea === '') return no('empty');

    const n = (vote.counter || 0) + 1;                                     // the order of votes; two can share a millisecond
    const ballot = { ...old, choice, at: now, n, ...(idea ? { text: idea } : {}) };   // keeps `hidden`, and the old idea for the text box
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
    const rows = [...vote.choices, 'Other'].map((label, i) => {
        const choice = i < vote.choices.length ? i : 'other';
        const votes = ballots.filter(([, b]) => b.choice === choice).length;
        return { label, votes, percent: total ? Math.round((votes / total) * 100) : 0 };
    });
    const most = Math.max(...rows.map((r) => r.votes));
    return {
        total,
        rows: rows.map((r) => ({ ...r, leads: most > 0 && r.votes === most })),
        ideas: ballots.filter(([, b]) => showsIdea(b)).sort(([, a], [, b]) => b.n - a.n).map(([userId, b]) => ({ userId, text: b.text })),
    };
}

/** What is kept after closing: the totals, and the typed ideas with the names that were public anyway. Who pressed which picture is not. */
function summary(vote, now) {
    const { total, rows, ideas } = tally(vote);
    return { id: vote.id, question: vote.question, startedAt: vote.startedAt, closedAt: now, total, rows, ideas };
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

const bar = (percent) => { const full = Math.round(percent / 10); return '▰'.repeat(full) + '▱'.repeat(10 - full); };
const rowText = (r, won) => `${won && r.leads ? '🏆 ' : ''}**${r.label}**\n${bar(r.percent)} ${count(r.votes)} · ${r.percent}%`;

function ideaLines(ideas) {
    const lines = [];
    let used = 0;
    for (const { userId, text } of ideas.slice(0, IDEAS_SHOWN)) {
        const line = `> “${plain(text)}” <@${userId}>`;
        if (used + line.length > IDEAS_CHARS) break;
        used += line.length;
        lines.push(line);
    }
    const more = ideas.length - lines.length;
    return more ? [...lines, `> and ${more} more`] : lines;
}

/** The post. state: 'open', 'preview' (buttons that do nothing) or 'closed' (no buttons, and no ideas: the result lists them, and there `hide` can still take one off). */
function render(vote, { state }) {
    const { total, rows, ideas } = tally(vote);
    const closed = state === 'closed';
    const text = (content) => ({ type: TYPE.text, content });
    const picture = (name, label) => ({ media: { url: `attachment://${name}` }, description: label });
    const onePerChoice = vote.images.length === vote.choices.length;

    const choices = rows.slice(0, -1).map((r, i) => (onePerChoice
        ? { type: TYPE.section, components: [text(rowText(r, closed))], accessory: { type: TYPE.thumbnail, ...picture(vote.images[i], r.label) } }
        : text(rowText(r, closed))));
    const ends = closed
        ? `Closed ${stamp(vote.closesAt, 'D')} · ${count(total)}`
        : `${count(total)} · closes ${stamp(vote.closesAt, 'R')}\n-# One vote each. You can change it until it closes. What you type under Other shows up here with your name.`;

    const buttons = [...vote.choices, 'Other…'].map((label, i) => ({
        type: TYPE.button,
        style: i < vote.choices.length ? 1 : 2,
        label,
        custom_id: `pv:${vote.id}:${i < vote.choices.length ? i : 'other'}`,
        ...(state === 'preview' ? { disabled: true } : {}),
    }));
    const buttonRows = [];
    for (let i = 0; !closed && i < buttons.length; i += 5) buttonRows.push({ type: TYPE.row, components: buttons.slice(i, i + 5) });

    return {
        flags: COMPONENTS_V2,
        components: [{
            type: TYPE.container,
            accent_color: COLOR,
            components: [
                text(`## 🖼️ ${vote.question}${state === 'preview' ? '\n-# 👀 Preview. Nothing is posted yet.' : ''}${vote.test ? '\n-# 🧪 This is a test. The votes do not count for anything.' : ''}`),
                { type: TYPE.gallery, items: vote.images.map((name, i) => picture(name, onePerChoice ? vote.choices[i] : vote.question)) },
                ...choices,
                text([rowText(rows.at(-1), closed), ...(closed ? [] : ideaLines(ideas))].join('\n')),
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

function winnerLine({ total, rows }) {
    if (!total) return 'Nobody voted.';
    const first = rows.filter((r) => r.leads);
    const choices = rows.slice(0, -1);
    if (first.length === 1 && first[0] === rows.at(-1)) {                   // many different ideas are not one winner
        const most = Math.max(...choices.map((r) => r.votes));
        const best = choices.filter((r) => r.votes === most).map((r) => `**${r.label}**`);
        return `✍️ Most votes went to other ideas: ${first[0].votes} of ${count(total)}.${most ? ` Of the choices, ${best.join(' and ')} came first with ${count(most)}${best.length > 1 ? ' each' : ''}.` : ''}`;
    }
    if (first.length > 1) return `🤝 A tie: ${first.map((r) => `**${r.label}**`).join(' and ')}, ${count(first[0].votes)} each.`;
    return `🏆 **${first[0].label}** wins with ${first[0].votes} of ${count(total)}.`;
}

/** From a summary, with its `url`. */
function resultEmbed(done) {
    const ideas = ideaLines(done.ideas);
    return {
        title: '🖼️ Picture vote result',
        description: [
            `**${done.question}**\n${winnerLine(done)}`,
            done.rows.map((r) => `${bar(r.percent)} ${r.label}: ${count(r.votes)} · ${r.percent}%`).join('\n'),
            ...(ideas.length ? [`**Typed under Other**\n${ideas.join('\n')}`] : []),
            ...(done.url ? [`[See the pictures](${done.url})`] : []),
        ].join('\n\n'),
        color: COLOR,
        footer: { text: `Picture vote ${done.id}` },
    };
}

const resultPayload = (vote, url) => ({ embeds: [resultEmbed({ ...summary(vote, vote.closesAt), url })], allowedMentions: NO_PINGS });

/** The word that makes `close` and `cancel` mean this vote. */
const word = (vote) => (vote.test ? 'test' : 'real');

/** The answers to a command or a click. */
const HOW = '`!picvote start New server icon? | Thor | Wukong | 7 days`';
const text = {
    usage: () => `Attach the pictures and type the question and the choices, with \`|\` between them:\n${HOW}\nOne picture for all, or one per choice in the same order. "Other" is always added. Pictures can also come from a message you reply to.\n\`!picvote preview …\` only shows it, \`!picvote test …\` tries it out in the channel you type it in.`,
    parse: {
        usage: () => text.usage(),
        few: () => `❌ That needs a question and at least ${LIMITS.minChoices} choices besides Other, with \`|\` between them:\n${HOW}`,
        many: () => `❌ That is too many choices. The most is ${LIMITS.maxChoices}, and Other is added to them.`,
        twice: () => '❌ Two of the choices are the same.',
        time: () => '❌ Is the last part the time? Then write it in days, for example `| 3 days`. If it is a choice, add the time after it, for example `| 7 days`.',
        days: () => `❌ A vote can be open for ${LIMITS.minDays} to ${LIMITS.maxDays} days.`,
        'question-long': () => `❌ The question is too long. The most is ${LIMITS.question} characters.`,
        'choice-long': () => `❌ One of the choices is too long for a button. The most is ${LIMITS.choice} characters.`,
    },
    noPictures: () => `❌ There is no picture. Attach them to the command, or reply to a message that has them.\n${HOW}`,
    pictureCount: (pictures, choices) => `❌ ${pictures} pictures do not match ${choices} choices. Attach one picture for the whole vote, or one per choice in the same order.`,
    pictureType: () => '❌ Only PNG, JPEG, GIF and WebP pictures work.',
    pictureSize: () => `❌ One of the pictures is too big. The most is ${LIMITS.imageBytes / 1024 / 1024} MB each.`,
    totalSize: (bytes) => `❌ The pictures are ${Math.ceil(bytes / 1024 / 1024)} MB together. The most for one post is ${LIMITS.totalBytes / 1024 / 1024} MB.`,
    alreadyOpen: (vote, url) => `🖼️ There is already an open ${vote.test ? 'test ' : ''}vote: ${url}\nEnd it first with \`!picvote close ${word(vote)}\` (with a result) or \`!picvote cancel ${word(vote)}\` (without).`,
    notInGeneral: () => '❌ Not in #general. Type it in #beta-testing or #debug-logs, and the test vote appears there.',
    started: (vote, url) => `✅ The ${vote.test ? 'test ' : ''}vote is open until ${stamp(vote.closesAt, 'F')}: ${url}\n\`!picvote close ${word(vote)}\` ends it early with a result, \`!picvote cancel ${word(vote)}\` removes it.`,
    noneOpen: () => 'There is no open picture vote.',
    noTestOpen: () => 'There is no open test vote.',
    elsewhere: (vote) => `The only open vote is the test vote in <#${vote.channelId}>. Add the word \`test\` to mean that one.`,
    sure: (action, vote) => `⚠️ This would ${action === 'close' ? 'end the real vote now' : 'delete the real vote with all its votes'}: “${vote.question}”, ${count(Object.keys(vote.ballots).length)} so far.\nIf you mean it, type \`!picvote ${action} real\`.`,
    closed: (vote) => `✅ The ${vote.test ? 'test ' : ''}vote is closed and the result is posted in <#${vote.channelId}>.`,
    endedByHand: () => 'The post was already deleted, so the vote ended without a result.',
    cancelled: (vote) => `🗑️ The ${vote.test ? 'test ' : ''}vote “${vote.question}” is removed, without a result.`,
    hideUsage: () => 'Usage: `!picvote hide @user` takes their typed idea off the vote.',
    hidden: (userId) => `✅ <@${userId}>'s idea is off the vote. It still counts as a vote for Other.`,
    hiddenAway: (userId, vote) => `✅ <@${userId}> votes for a picture now, so the idea was not showing. It stays off “${vote.question}” if they go back to Other.`,
    hiddenLater: (userId, done) => `✅ <@${userId}>'s idea is off the result of “${done.question}”.`,
    nothingToHide: (userId) => `<@${userId}> has no idea on the open vote or on the last result.`,
    failed: (e) => `❌ That did not work: ${e.message}. \`!picvote\` shows where the vote stands.`,

    voted: (label, changed) => `✅ ${changed ? 'Changed. ' : ''}Your vote: **${label}**. Press another button if you change your mind.`,
    same: (label) => `You already voted for **${label}**. Press another button to change it.`,
    ideaIn: () => '✅ Your idea is on the board and counts as your vote. Press **Other…** again to change it.',
    ideaHidden: () => 'Your vote counts for **Other**. An official took your idea off this vote, so what you type is not shown.',
    empty: () => '❌ That was empty, so nothing changed. Press **Other…** and type your idea.',
    voteClosed: () => 'This vote is closed.',
    unknown: () => '❌ That choice is not part of this vote.',
    notSaved: () => '❌ That could not be saved, so it does not count. Please try again in a minute.',
};

module.exports = {
    LIMITS, NO_PINGS, parseStart, emptyState, createVote, cast, hideIdea, tally, summary, openForReset,
    render, ideaModal, resultEmbed, resultPayload, stamp, count, text,
};
