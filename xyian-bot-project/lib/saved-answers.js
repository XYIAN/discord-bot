'use strict';

// ── Suggestions by one tap ──────────────────────────────────────────────────
// Members explain the game to each other every day, and Arch AI never hears of it. With "Save for Arch AI"
// (hold a message, then Apps) an answer goes on the list of suggestions, with the credit for its author. And
// officials decide with a button, also about what came with `!suggest` or from a screenshot. Pure: rules and
// texts. The Discord half is in lib/saved-answers-desk.js.
//
// A SAVED MESSAGE IS A SUGGESTION like any other in data/suggestions.json, so the review, the weekly backup, the
// merge at boot and the ranks know it already. It has some fields more: `source: 'message'`, `saved_from` ("channel/message",
// so that nobody saves it twice), `savedBy` with `savedByName`, who saved it, and `original_text`, the words of the author, when they
// changed them. In public the bot only says THAT they were changed: whoever saves could make it say anything under the message of
// somebody else. The officials see both.
// An answer to something Arch AI did not know has `source: 'question'`.
//
// ITS AUTHOR DID NOT ASK FOR THIS. The bot says so under their message, and they can take it back until an official has
// added it. Then the words are deleted, and only the number of the message stays, or the next one would save it again.
//
// THE NUMBER OF A SUGGESTION IS NOT ENOUGH to know it again. When an older copy of the ledger is put back, the next new one gets a
// number that was used before, and there are still posts with that number on them. So posts and buttons know a suggestion by
// its number and the time it was made (refOf), and nothing that belongs to the old one does anything to the new one.

const crypto = require('crypto');
const { NAMELESS } = require('./contributions');

const LIMITS = {
    least: 10,                  // the same as for `!suggest`
    text: 1500,                 // in the box, for one that is saved from a message
    question: 200,
    reason: 300,
    shown: 1300,                // of the words of one suggestion on the post, which may have 2000 characters in all
    shownBefore: 450,           // of these, for the words of the author, when they were changed
    shownOfMany: 1000,          // of several together
    shownWhenDone: 100,         // of each of those, once it is decided
    box: 4000,                  // the most Discord takes in a text box
    atOnce: 5,                  // suggestions on one post: a message has five rows of buttons
};
const NO_PINGS = { parse: [] };
const COMMAND = 'Save for Arch AI';

const TYPE = { row: 1, button: 2, menu: 3, textInput: 4, label: 18 };
const button = (ref, what, label, style) => ({ type: TYPE.button, style, label, custom_id: `sa:${ref}:${what}` });
const row = (...components) => ({ type: TYPE.row, components });
const field = (label, description, component) => ({ type: TYPE.label, label, ...(description ? { description } : {}), component });

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
/** What somebody typed shows as they typed it: no bold, no tag and no link in the bot's own post. */
const plain = (s) => String(s ?? '').replace(/[\\*_~`|[\]()<>#@:]/g, '\\$&');
const name = (s) => `**${plain(s)}**`;
/** The same, up to `most` characters as they are sent, in a quote. { text, cut } */
function fitted(s, most) {
    let text = '', size = 0;
    for (const sign of String(s ?? '')) {
        size += plain(sign).length + (sign === '\n' ? 2 : 0);
        if (size > most) return { text: `${text.trimEnd()}…`, cut: true };
        text += plain(sign);
    }
    return { text, cut: false };
}
const quoted = (text) => text.split('\n').map((line) => `> ${line}`).join('\n');

// ── From a message to a suggestion ──────────────────────────────────────────

/** Tags hold the number of a member, and the bot's own emoji mean nothing to the AI. Lines stay. `channelName`: what a channel is called, or null. */
function cleanWords(typed, channelName = () => null) {
    return String(typed ?? '')
        .replace(/<#(\d+)>/g, (_, id) => { const called = channelName(id); return called ? `#${called}` : ''; })
        .replace(/<@[!&]?\d+>|<a?:\w+:\d+>/g, ' ')
        .split('\n').map(oneLine).join('\n').replace(/\n{2,}/g, '\n').trim();
}

/** Why this message cannot be saved, whoever wants to, or null. `message` as discord.js has it. */
function problemWith(message) {
    if (!message.author || message.author.bot || message.webhookId || message.system) return 'notAPerson';
    return cleanWords(message.content) ? null : 'noWords';
}

/** What goes on the list. The question goes in front: a fact has to make sense without the talk around it. */
function compose(question, words, channelName) {
    const asked = oneLine(cleanWords(question, channelName)), answer = cleanWords(words, channelName);
    if (!asked || !answer) return answer;
    return `${/[?!.]$/.test(asked) ? asked : `${asked}?`} ${answer}`;
}

const keyOf = (message) => `${message.channelId}/${message.id}`;
const isFrom = (record, channelId, messageId) => record.saved_from === `${channelId}/${messageId}`;
const find = (records, id) => records.find((r) => r && r.id === id);
/** `at` never changes, whatever happens to a suggestion. */
const refOf = (record) => `${record.id}-${(Date.parse(record.at) || 0).toString(36)}`;
/** undefined: no suggestion has this number right now. null: another one has it, see the top of this file. */
function byRef(records, ref) {
    const record = find(records, parseInt(ref, 10));
    return record && refOf(record) !== ref ? null : record;
}
/** Not the words of the author any more. */
const isChanged = (record) => Boolean(record.original_text) && record.original_text !== record.text;
/** The words are the same, with only a question in front of them: `asked` is saved with it, because the words alone cannot show that. */
const hasQuestion = (record) => Boolean(record.asked) && !record.edited_by && isChanged(record);
const isAsked = (words, original) => words !== original && words.endsWith(` ${original}`) && words.slice(0, -original.length).trimEnd().endsWith('?');
const isWaiting = (record) => record.status === 'pending';
/** Did the author save it themselves? */
const isOwn = (record) => Boolean(record.savedBy) && record.savedBy === record.userId;

/** Taken back by its author, or by an official: without the words, and never waiting again. The number of the message stays, see above. `by` null: nobody knows who. */
function takenBack(record, { by, at }) {
    const { id, by: author, userId, source, saved_from: from } = record, own = Boolean(by) && by.id === userId;
    return {
        id, text: '', by: author, userId, at: record.at, status: 'rejected', reason: own ? 'taken back by the author' : by ? 'taken back by somebody else' : BEFORE,
        withdrawn: true, ...(source ? { source } : {}), ...(from ? { saved_from: from } : {}), ...(own || !by ? {} : { reviewed_by: by.username }), reviewed_at: at,
    };
}
/** The record of a message that is saved. `saver`: who does it, null when they are on the list of `!forget`. */
const fromMessage = ({ message, words, saver, original, asked, at }) => ({
    text: words, by: message.author.username, userId: message.author.id, at, status: 'pending', source: 'message', saved_from: keyOf(message),
    ...(saver ? { savedBy: saver.id, savedByName: saver.username } : {}), ...(words === original ? {} : { original_text: original, ...(asked && isAsked(words, original) ? { asked } : {}) }),
});
/** Who took it back is in the copy of the list that is not there any more. */
const BEFORE = 'taken back before';

/** The bot could not tell the author, so it was never really saved. Nothing about anybody stays, and the message can be saved again. */
const NOT_TOLD = 'the author could not be told';
const undone = ({ id, at }) => ({ id, text: '', by: NAMELESS, at, status: 'rejected', reason: NOT_TOLD });
const isUndone = (record) => record.reason === NOT_TOLD && !record.text;

// ── Posts ───────────────────────────────────────────────────────────────────
// They follow the ledger. A mark says which state a post shows, so that it is written again when that changes, also by a
// command, by `!forget` or after a restart. It is made from names and words, but nobody can read them in it.

const SHOWN = ['status', 'text', 'original_text', 'by', 'reviewed_by', 'edited_by', 'edited_at', 'reason', 'savedByName', 'withdrawn', 'approved_locator'];
const markOf = (records) => crypto.createHash('sha256').update(JSON.stringify(records.map((r) => SHOWN.map((key) => r[key] ?? null)))).digest('hex').slice(0, 12);

const linkTo = (server, record) => `https://discord.com/channels/${server}/${record.saved_from}`;

/** `most`: how much of the reason. */
function outcome(record, most = LIMITS.reason) {
    const official = record.reviewed_by ? name(record.reviewed_by) : 'An official';
    if (record.status === 'approved') return `✅ ${official} added it${record.approved_locator ? ` to \`${record.approved_locator}\`` : ''}.`;
    if (record.reason === BEFORE) return '🗑️ It was taken back.';
    if (record.withdrawn) return record.reviewed_by ? `🗑️ ${official} took it back.` : '🗑️ The author does not want it to be used.';
    if (!record.text) return '🗑️ It was deleted.';
    const reason = record.reason && record.reason !== NO_REASON ? ` ${fitted(oneLine(record.reason), most).text}` : '';
    return `🗑️ ${official} said no${reason ? `:${reason}` : '.'}`;
}
/** What `!reject` writes when nobody gave one. */
const NO_REASON = 'No reason given';

/** How two lines for the officials start. They go when a post is `outdated`. */
const MORE = 'There is more', TO_TOPIC = 'To put it under a topic';
const topic = (r) => (r.proposed_category ? `\`${r.proposed_category}.${r.proposed_key || 'auto'}\`` : null);

/** For the officials, about one suggestion. */
function reviewOne(record, server) {
    const { id, source, by, savedByName, text } = record;
    const icon = { message: '💾', question: '🙋', vision: '📸' }[source] || '💡';
    const from = by === NAMELESS ? 'a member' : name(by);
    const how = source === 'message' && record.saved_from ? `, saved from [a message](${linkTo(server, record)})${isOwn(record) || !savedByName ? '' : ` by ${name(savedByName)}`}`
        : source === 'question' ? ', about something Arch AI could not answer'
            : source === 'vision' ? `, read from a screenshot${topic(record) ? ` for ${topic(record)}` : ''} (${record.confidence || 'medium'} confidence)` : '';
    const both = isWaiting(record) && isChanged(record), before = both ? fitted(record.original_text, LIMITS.shownBefore).text : '';
    const { text: words, cut } = fitted(text, LIMITS.shown - (both ? LIMITS.shownBefore : 0));
    const changedBy = record.edited_by || (source === 'message' && isChanged(record) && savedByName);
    const changed = changedBy ? `✏️ Words changed by ${name(changedBy)}` : '✏️ The words were changed';
    return [
        `${icon} **New suggestion #${id}** from ${from}${how}:`,
        ...(text ? [quoted(words)] : []),
        ...(isWaiting(record) && cut ? [`-# ${MORE}. Press **Change the words** to read all of it.`] : []),
        ...(both ? [`-# ${changed}. The first version:`, quoted(before)] : text && (record.edited_by || isChanged(record)) ? [`-# ${changed}`] : []),
        ...(isWaiting(record) ? [] : [outcome(record)]),
    ].join('\n');
}

/** For the officials, about what was read from one screenshot. */
function reviewMany(records) {
    const each = Math.floor(LIMITS.shownOfMany / records.length), by = records[0].by;
    let isCut = false;
    const lines = records.map((r) => {
        const { text, cut } = fitted(oneLine(r.text), isWaiting(r) ? each : LIMITS.shownWhenDone);
        isCut ||= cut && isWaiting(r);
        const words = [topic(r) ? `→ ${topic(r)}` : '', text].filter(Boolean).join(' ');
        return isWaiting(r) ? `• **#${r.id}** (${r.confidence || 'medium'} confidence) ${words}` : [`• **#${r.id}** ${words}`, outcome(r, 60)].join('\n');
    });
    return [
        `📸 **${records.length} new suggestions** from ${by === NAMELESS ? 'a member' : name(by)}, read from a screenshot:`,
        ...lines,
        ...(isCut ? [`-# ${MORE} in one of them. Press **Change** to read all of it.`] : []),
    ].join('\n');
}

/** The post to the officials about these suggestions, whatever state they are in. */
function review(records, server) {
    const waiting = records.filter(isWaiting), one = records.length === 1;
    const how = waiting.length ? `\n-# ${TO_TOPIC}: \`!approve ${waiting[0].id} <topic>\`` : '';
    return { content: (one ? reviewOne(records[0], server) : reviewMany(records)) + how, components: rows(records, one), allowedMentions: NO_PINGS };
}
/** A second press before the words are gone. `words`: what Arch AI has now, somebody can have corrected it. */
const takeOutSure = (r, words) => ({ content: `Take suggestion #${r.id} out of Arch AI again? The words are deleted, and the credit for it goes too:\n${quoted(fitted(words || r.text || '(no words left)', LIMITS.shown).text)}`, components: [row(button(refOf(r), 'gone', 'Yes, take it out', 4))] });
/** What officials can do with each of them. `one`: it is the only one on the post. */
const rows = (records, one) => records.filter((r) => isWaiting(r) || r.status === 'approved').map((r) => row(...(isWaiting(r) ? [
    button(refOf(r), 'add', one ? 'Add it' : `Add #${r.id}`, 3), button(refOf(r), 'edit', one ? 'Change the words' : `Change #${r.id}`, 2), button(refOf(r), 'no', one ? 'No' : `No to #${r.id}`, 4),
] : [button(refOf(r), 'undo', one ? 'Take it out again' : `Take out #${r.id}`, 2)])));

/**
 * The same post, when an older copy of the ledger was put back and others have these numbers now. The ledger does not have
 * the words any more, so they stay here, but without buttons. null: everything on it was decided already, and that stays true.
 * `content`: what it says now. `lost`: the numbers. `there`: what is still in the ledger from this post.
 */
function outdated({ content, components }, lost, there) {
    if (!idsOn({ components }, 'add').length) return null;
    const numbers = lost.map((id) => `#${id}`), many = numbers.length > 1;
    const which = numbers.length + there.length === 1 ? 'this suggestion' : `${many ? `${numbers.slice(0, -1).join(', ')} and ` : ''}${numbers.at(-1)} from this post`;
    const line = `-# ⚠️ An older copy of the list was put back, and ${which} ${many ? 'are' : 'is'} not on it. Still useful? ${content.startsWith('💾') ? 'Then open the message and save it again, so that the author gets the credit.' : `Then please ask for ${many ? 'them' : 'it'} again, so that the credit goes to the same member.`}`;
    const kept = content.split('\n').filter((l) => ![MORE, TO_TOPIC, '⚠️'].some((start) => l.startsWith(`-# ${start}`))).join('\n');
    return { content: `${kept.slice(0, 1999 - line.length)}\n${line}`, components: rows(there, false), allowedMentions: NO_PINGS };
}

/** What the bot says under the message it saved, or null when there is nothing to say any more. Then it goes: a public "no" helps nobody. */
function note(record) {
    const changed = isChanged(record), asked = hasQuestion(record);
    if (record.status === 'approved') return { content: `💾 An official added this to Arch AI${asked ? ', with a question in front of it' : changed ? ', with changed words' : ''}. Thank you!${isOwn(record) ? '' : "\n-# You don't want that? Tell an official, and they take it out."}`, components: [], allowedMentions: { ...NO_PINGS, repliedUser: false } };
    if (!isWaiting(record)) return null;
    const own = isOwn(record);
    return {
        content: `💾 Saved for Arch AI${own ? '. ' : `, thank you <@${record.userId}>! `}${changed ? `${asked ? 'A question was put in front of it.' : 'The words were changed.'} An official checks it first and sees both versions.` : 'An official checks it first.'}`,
        components: [row(button(refOf(record), 'out', "Please don't use it", 2))],
        // The only one who is told. Not by the reply itself: whether that pings depends on what they set.
        allowedMentions: { ...NO_PINGS, ...(own ? {} : { users: [record.userId] }), repliedUser: false },
    };
}

/** The suggestions a message has buttons for (refOf): 'add' and 'undo' on the officials' post, 'out' on the one under the message. */
const idsOn = (message, ...what) => [...JSON.stringify(message.components || []).matchAll(/"sa:(\d+-\w+):(\w+)"/g)].filter(([, , w]) => what.includes(w)).map(([, ref]) => ref);

// ── Text boxes and the menu ─────────────────────────────────────────────────

const area = (id, most, more = {}) => ({ type: TYPE.textInput, custom_id: id, style: 2, required: true, min_length: LIMITS.least, max_length: most, ...more });
const questionField = (value) => field('What question does this answer?', 'Leave it empty if the text says it already.', { type: TYPE.textInput, custom_id: 'question', style: 1, required: false, max_length: LIMITS.question, placeholder: 'Which rune is best for PvP?', ...(value ? { value } : {}) });

function saveModal(message, channelName) {
    const words = cleanWords(message.content, channelName);
    return {
        custom_id: `sa:save:${message.channelId}:${message.id}`,
        title: COMMAND,
        components: [
            field('What should Arch AI learn?', `Make it short and clear.${words.length > LIMITS.text ? ' The message is longer than this box.' : ''} The author gets the credit.`, area('text', LIMITS.text, { min_length: 1, value: words.slice(0, LIMITS.text) })),
            questionField(),
        ],
    };
}

/** The version of the words is in the id, so that an old box cannot write over newer ones. */
const versionOf = (record) => (record.edited_at ? Date.parse(record.edited_at).toString(36) : '0');
const wordsModal = (record) => ({
    custom_id: `sa:${refOf(record)}:words:${versionOf(record)}`,
    title: `Suggestion #${record.id}`,
    components: [field('What Arch AI will learn', 'Saving does not add it yet.', area('text', LIMITS.box, { min_length: Math.min(LIMITS.least, record.text.length), value: record.text.slice(0, LIMITS.box) }))],
});

const reasonModal = (record) => ({
    custom_id: `sa:${refOf(record)}:why`,
    title: `No to suggestion #${record.id}`,
    components: [field('Why not?', record.source === 'message' && !isOwn(record) ? 'You can leave it empty.' : 'The member reads this in a private message. You can leave it empty.', area('reason', LIMITS.reason, { required: false, min_length: 0 }))],
});

const answerModal = ({ id, text }) => ({
    custom_id: `sa:q${id}:answer`,
    title: 'I know this',
    components: [
        field('The question', 'You can make it clearer.', { type: TYPE.textInput, custom_id: 'question', style: 1, required: true, max_length: LIMITS.question, value: text.slice(0, LIMITS.question) }),
        field('Your answer', 'It goes on the list of suggestions, with your name.', area('text', LIMITS.text, { min_length: 2 })),
    ],
});

/** Discord takes 25 topics in one menu, and there are more. */
function topicMenus(ref, categories) {
    const all = ['custom_facts', 'opinions', ...[...categories].sort()], menus = [];
    for (let i = 0; i < all.length; i += 25) {
        const part = all.slice(i, i + 25);
        menus.push(row({
            type: TYPE.menu, custom_id: `sa:${ref}:topic:${menus.length}`, placeholder: `Topic, ${part[i ? 0 : 2].replace(/_/g, ' ')} to ${part.at(-1).replace(/_/g, ' ')}`,
            options: part.map((value) => ({ value, label: { custom_facts: 'No topic: a fact on its own', opinions: 'An opinion' }[value] || value.replace(/_/g, ' ') })),
        }));
    }
    return menus;
}

// ── What people read ────────────────────────────────────────────────────────

const text = {
    needsRole: (channelId, role) => `🔒 You need the **${role}** role for this. Type 🤖 in <#${channelId}> and you have it.`,
    problems: {
        notAPerson: () => '❌ Only messages from members can be saved.',
        noWords: () => '❌ There are no words in this message that can be saved.',
        notPublic: () => '❌ This only works in channels that everybody can read.',
        cannot: () => '❌ This message cannot be saved.',
        gone: () => '❌ This message is not there any more, so nothing was saved.',
        left: () => '❌ The author is not in the server any more and could not say no, so nothing was saved.',
    },
    already: (record) => (record.status === 'approved' ? 'ℹ️ This one was added to Arch AI already.'
        : isWaiting(record) ? 'ℹ️ Somebody has saved this one already. An official will check it.'
            : record.withdrawn ? 'ℹ️ The author does not want this one to be used.' : 'ℹ️ An official has looked at this one already, and it was not added.'),
    tooShort: () => `❌ That is too short. Please write at least ${LIMITS.least} characters.`,
    wait: (reason) => `⏳ ${reason}`,
    notSaved: () => '❌ Could not save that. Please try again in a minute.',
    noNote: () => '❌ I could not tell the author, so nothing was saved.',
    saved: (record) => `💾 Saved, thank you! An official checks it first.${isOwn(record) ? '' : ` The credit goes to ${name(record.by)}.`}`,
    keep: (words) => (words.trim() ? `\nYour words, so that they are not lost:\n${quoted(fitted(words, 1500).text)}` : ''),

    onlyAuthor: () => 'Only the person who wrote the message can press this. Officials can too.',
    takenBack: () => '🗑️ Done. Arch AI will not use it, and your words are off the list. Thank you for telling us!',
    takenBackFor: () => '🗑️ Done. Arch AI will not use it.',
    tooLateToTakeBack: () => 'This was added to Arch AI already, so the button is too late. Please ask an official to take it out.',
    notUsed: () => 'Arch AI does not use this one.',

    takenOut: () => '🗑️ Done. Arch AI does not use it any more.',
    notFound: () => '🗑️ It is off the list. But Arch AI did not have it any more, or somebody has changed it since. If it still says so, please tell the owner.',
    stillUsed: () => '🗑️ It is off the list. But Arch AI goes on using these words, because another suggestion has brought them too.',
    comesBack: () => '🗑️ Done for now. But it is also in the code of the bot, so it is back at the next start. Please tell the owner.',

    unknown: () => 'This suggestion is not on the list any more.',
    lookYourself: () => 'This suggestion is not on the list any more. If Arch AI still uses it, please tell the owner.',
    tooLate: (record) => `This one is decided already.\n${outcome(record)}`,
    newerWords: () => 'Somebody has changed the words meanwhile, so yours were not saved. Press **Change the words** again to see the new ones.',
    whichTopic: (id) => `Where does suggestion #${id} belong? The topic it came with does not exist.`,
    added: (locator) => `✅ Added to \`${locator}\`.`,
    answered: () => '🙋 Thank you! Your answer is on the list of suggestions now. An official can add it.',
    failed: () => '❌ That did not work. Please try again in a minute.',
};

module.exports = {
    LIMITS, COMMAND, NO_REASON, cleanWords, problemWith, compose, keyOf, isFrom, find, refOf, byRef, isWaiting, isOwn, fromMessage, takenBack, undone, isUndone,
    markOf, review, takeOutSure, outdated, note, outcome, idsOn, saveModal, wordsModal, reasonModal, answerModal, topicMenus, versionOf, text, plain,
};
