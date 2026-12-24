'use strict';

// ── Pictures from members: rules and texts ──────────────────────────────────
// `!picvote collect <question>` posts a button. Members send in one picture each through
// a pop-up, the officials look at every one first and pick up to six, and `!picvote new`
// without a picture sets up the vote with those.
//
// Pure: no Discord, no clock, no disk, and nothing changes its arguments.
// lib/picture-collect-desk.js does the posting. The vote is lib/picture-vote.js.
//
// What is kept while it runs, and all of it goes when it is over:
//   { id, question, guildId, channelId, messageId, by, startedAt, closesAt, closedAt, entries, tries, panels }
//   entries: { id, by, name, file, at, channelId, messageId, picked, replaces }
//     file: the name of the picture on the message to the officials. No messageId: whether that message arrived is not known yet
//     picked: 1 is the first one that was picked. The vote has them in that order
//     replaces: { name, picked }, the picture of the same member that this one takes the place of
//     web: true when the pop-up said that the picture can get on a public web page. Only then a vote with it gets one by itself
//   tries: how many pictures somebody has sent in
//   panels: { id, entries }, the setup panels of `!picvote new` that were filled from here, and with which pictures. Such a vote ends the collection

const P = require('./picture-vote');
const { cleanPicture } = require('./clean-picture');

const DAY_MS = 24 * 60 * 60 * 1000;
const LIMITS = {
    name: P.LIMITS.choice,                // it becomes a choice of the vote
    picks: P.LIMITS.maxChoices,
    bytes: 4 * 1024 * 1024,               // six of them still fit into one post
    minSide: 256, maxSide: 4096,
    tries: 3,                             // for each member
    waiting: 25,
    days: P.LIMITS.days, minDays: P.LIMITS.minDays, maxDays: P.LIMITS.maxDays,
};
/** After the end, the officials have this long to make a vote of it. Then the bot forgets everything. */
const KEEP = { ms: 7 * DAY_MS };

const COMPONENTS_V2 = 1 << 15;
const TYPE = { row: 1, button: 2, textInput: 4, text: 10, gallery: 12, container: 17, label: 18, upload: 19, checkboxes: 22 };
/** Discord's marks for a picture that is not for everybody: explicit, gore, self-harm. On the picture any mark counts, also one that is new. */
const FLAGGED_FILE = 16 | 64 | 128;

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const mb = (bytes) => `${(Math.ceil(bytes / 1024 / 1024 * 10) / 10)} MB`;
const some = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** The name of a picture in a text: bold, and as it was typed. */
const called = (name) => `**${P.asTyped(name)}**`;

// ── Starting one ────────────────────────────────────────────────────────────

/** One word, or words that sound like a command. The post goes up at once, so `!picvote collect stop` must not ask every member for pictures for “stop”. */
const isSlip = (question) => !question.includes('?') && /^(\S+|(close|drop|stop|end|cancel|delete|remove)\s.*)$/i.test(question);

/** `<question> [| 3 days]`: { ok, question, days } or { ok: false, reason }. */
function parse(argText) {
    const no = (reason) => ({ ok: false, reason });
    const [first, ...rest] = String(argText ?? '').split('|').map(oneLine);
    const [time, ...more] = rest.filter(Boolean);
    if (!first || more.length) return no('usage');
    if (first.length > P.LIMITS.question) return no('question');
    if (/^(preview|test)\s/i.test(first)) return no('preview');
    if (isSlip(first)) return no('slip');
    if (!time) return { ok: true, question: first, days: LIMITS.days };
    const [, a, b] = /^(?:days\s*[=:]?\s*(\d+)|(\d+)\s*days?)$/i.exec(time) || [];
    const days = Number(a || b);
    return days >= LIMITS.minDays && days <= LIMITS.maxDays ? { ok: true, question: first, days } : no('days');
}

const emptyState = () => ({ collection: null, chores: [] });
const create = ({ id, question, days, guildId, channelId, by, now }) => ({
    id, question, guildId, channelId, messageId: null, by, startedAt: now, closesAt: now + days * DAY_MS, entries: [], tries: {}, panels: [],
});

const isOpen = (collection, now) => !collection.closedAt && now < collection.closesAt;
const picks = ({ entries }) => entries.filter((e) => e.picked).sort((a, b) => a.picked - b.picked);
const waiting = ({ entries }) => entries.filter((e) => !e.picked);
const triesOf = ({ tries }, userId) => (Object.hasOwn(tries, userId) ? tries[userId] : 0);
/** How many people have sent one in. */
const people = ({ tries }) => Object.keys(tries).length;

// ── Sending one in ──────────────────────────────────────────────────────────

/** Why this person cannot send one in now, or null. None of these answers may show that an official refused their last one. */
function closedTo(collection, userId, now) {
    if (!isOpen(collection, now)) return text.over();
    if (triesOf(collection, userId) >= LIMITS.tries) return text.noTriesLeft();
    // Their own one that is waiting makes room.
    return waiting(collection).filter((e) => e.by !== userId).length >= LIMITS.waiting ? text.crowded() : null;
}

/** What somebody typed as the name of their picture, in the form that is kept. */
const cleanName = (typed) => P.cleanIdea(typed);
/** What is wrong with it, or null. Two names are the same when the vote would say so. */
function wrongName({ entries }, userId, name) {
    if (!name) return text.name.empty();
    if (name.length > LIMITS.name) return text.name.long();
    if (name.includes('|')) return text.name.bar();
    if (/^other[\p{P}\p{S}\s]*$/u.test(P.asRead(name))) return text.name.other();
    return entries.some((e) => e.by !== userId && P.asRead(e.name) === P.asRead(name)) ? text.name.taken(name) : null;
}

/** What to send on: { type, data }, without anything the camera wrote into it. Or { why }. */
function checkPicture(data) {
    if (data.length > LIMITS.bytes) return { why: text.picture.big(data.length) };
    const { ok, reason, type, width, height, data: clean } = cleanPicture(data);
    if (!ok) return { why: text.picture[reason]() };
    if (Math.min(width, height) < LIMITS.minSide) return { why: text.picture.small(width, height) };
    if (Math.max(width, height) > LIMITS.maxSide) return { why: text.picture.large(width, height) };
    return { type, data: clean };
}

/**
 * The collection with a new picture that is on its way to the officials: { collection, entry }. It never takes over what was decided about
 * an earlier one. That one stays until the new one has arrived, see arrived().
 */
function handIn(collection, { id, by, name, type, now, web }) {
    const old = collection.entries.find((e) => e.by === by);
    // Nobody has decided about the old one yet? Then what that one took the place of may still be news.
    const before = old && (!old.picked && old.replaces && old.replaces.picked ? old.replaces : { name: old.name, picked: Boolean(old.picked) });
    const entry = { id, by, name, file: `picture.${type}`, at: now, ...(before ? { replaces: before } : {}), ...(web ? { web } : {}) };
    return { entry, collection: { ...collection, entries: [...collection.entries, entry], tries: { ...collection.tries, [by]: triesOf(collection, by) + 1 } } };
}
/** It is with the officials: { collection, old }. `old`: the earlier ones of the same member, which go now. */
function arrived(collection, id, { channelId, messageId }) {
    const mine = collection.entries.findIndex((e) => e.id === id), { by } = collection.entries[mine];
    // Only what came before it: a later one can be on its way too, and that one counts then.
    const old = collection.entries.slice(0, mine).filter((e) => e.by === by);
    return { old, collection: { ...collection, entries: collection.entries.filter((e) => !old.includes(e)).map((e) => (e.id === id ? { ...e, channelId, messageId } : e)) } };
}
/** It never arrived, so it was no try. */
function lost(collection, id) {
    const { by } = collection.entries.find((e) => e.id === id);
    const { [by]: tries, ...others } = collection.tries;
    return { ...without(collection, id), tries: tries > 1 ? { ...others, [by]: tries - 1 } : others };
}

// ── Picking ─────────────────────────────────────────────────────────────────

const without = (collection, id) => ({ ...collection, entries: collection.entries.filter((e) => e.id !== id) });
/** For `!forget`: without a member, as if they had never sent one in or started it. */
const withoutMember = (collection, userId) => ({
    ...collection,
    by: collection.by === userId ? null : collection.by,
    entries: collection.entries.filter((e) => e.by !== userId),
    tries: Object.fromEntries(Object.entries(collection.tries).filter(([id]) => id !== userId)),
});
const setPicked = (collection, id, picked) => ({ ...collection, entries: collection.entries.map((e) => (e.id === id ? { ...e, picked } : e)) });
const pick = (collection, id) => setPicked(collection, id, 1 + Math.max(0, ...picks(collection).map((e) => e.picked)));
const takeOut = (collection, id) => setPicked(collection, id, undefined);

/** The picture on one of our messages to the officials, as Discord's API returns it: { url, … }. There is only one. */
const pictureOn = (message) => (message.components || []).flatMap((c) => c.components || []).flatMap((c) => c.items || []).map((x) => x.media).find((m) => m && m.url);
/** Whether Discord's own scan has marked it. The mark can come a while after the message. None means "not scanned yet", not "clean". */
function isFlagged(message) {
    const { flags } = (pictureOn(message) || {}).content_scan_metadata || {};
    return Boolean(flags) || (message.attachments || []).some((a) => (a.flags || 0) & FLAGGED_FILE);
}

// ── What it looks like ──────────────────────────────────────────────────────

const words = (content) => ({ type: TYPE.text, content });
const box = (...components) => ({ flags: COMPONENTS_V2, components: [{ type: TYPE.container, accent_color: P.colorOf({}).accent, components }], allowedMentions: P.NO_PINGS });
const button = (id, what, label, style) => ({ type: TYPE.button, style, label, custom_id: `pc:${id}:${what}` });

/**
 * The post with the button. `vote`: the link to the vote that came of it. That is the last change, so the words have to be true after that
 * vote as well. Only a link in the text: a button to a vote is how the bot recognizes the result of that vote in this channel.
 * `web`, here and below: votes get a web page, so a picture from a member can end up on the public web. Everybody has to read that first.
 */
function post(collection, { now, vote, web = false }) {
    const { id, question, closesAt } = collection, title = `## 📮 ${question}`, n = people(collection);
    if (vote) return box(words(`${title}\nThis is closed now. The officials picked some of your pictures for this vote: [go to the vote](${vote})`));
    if (!isOpen(collection, now)) return box(words(`${title}\nThis is closed now. ${n ? `${n} ${n === 1 ? 'person' : 'people'} sent in a picture. Thank you!` : 'Nobody sent in a picture this time.'}`));
    return box(
        words(`${title}\n**Send in your picture for this vote!** The officials look at every one first, see who sent it, and pick up to ${LIMITS.picks}.\n-# PNG, JPG or WebP, up to ${mb(LIMITS.bytes)}. Square ones look best. One picture each, and a new one takes the place of your old one.${web ? ' The picked ones can also be on a public web page, without your name.' : ''} Open until ${P.stamp(closesAt, 'F')}.`),
        { type: TYPE.row, components: [button(id, 'send', 'Send in a picture', 1)] },
    );
}

/**
 * The pop-up. The same for everybody: with the last name in it, somebody whose picture was refused would see that it is gone.
 * With the sentence about the web page it has another id. So one that was opened without that sentence, before a restart, cannot count as read.
 */
function modal(collection, { web = false } = {}) {
    const field = (label, description, component) => ({ type: TYPE.label, label, description, component });
    return {
        custom_id: `pc:${collection.id}:${web ? 'told' : 'sent'}`,
        title: 'Send in a picture',
        components: [
            field('Your picture', `PNG, JPG or WebP, up to ${mb(LIMITS.bytes)}. If you sent one in before, this one takes its place.`, {
                type: TYPE.upload, custom_id: 'picture', min_values: 1, max_values: 1, required: true, file_types: ['.png', '.jpg', '.jpeg', '.webp'],
            }),
            field('Its name', web ? 'If picked, all see the picture and name, maybe on a public web page. Only officials see who sent it.' : 'Everybody sees it if it gets into the vote. Officials also see who sent it.', { type: TYPE.textInput, custom_id: 'name', style: 1, required: true, min_length: 1, max_length: LIMITS.name }),
            field('Is it yours?', 'Pictures you may not use cannot go into a vote.', {
                type: TYPE.checkboxes, custom_id: 'mine', min_values: 1, max_values: 1, required: true, options: [{ value: 'yes', label: 'I made it, or I may use it' }],
            }),
        ],
    };
}

/** The message to the officials, with the picture blurred. Its buttons are how the bot finds it again when Discord's answer got lost. */
function review({ question }, { id, by, name, file, picked, replaces, web: told }, { web = false } = {}) {
    const instead = replaces ? `\n🔁 It takes the place of ${called(replaces.name)} from the same member${replaces.picked ? ', **which was picked** and is out now' : ''}.` : '';
    const page = !web ? '' : told ? '\n-# 🔗 It can also get on a public web page. The member has read that.' : '\n-# 🔗 The member was not told about web pages. With this picture in a vote, its web page is switched off in the setup.';
    return box(
        words(`### 📮 ${P.asTyped(name)}\nFrom <@${by}>, for “${question}”${instead}${page}`),
        { type: TYPE.gallery, items: [{ media: { url: `attachment://${file}` }, description: name, spoiler: true }] },
        words(picked ? '✅ Picked for the vote.' : '-# Not picked. Click the picture to see it.'),
        { type: TYPE.row, components: [picked ? button(id, 'out', 'Take it out', 2) : button(id, 'pick', 'Put it in the vote', 3), button(id, 'no', 'No', 4)] },
    );
}
/** Whether a message, as Discord's API returns it, is the post of this collection or the message about this picture. */
const isAbout = (message, id) => JSON.stringify(message.components || []).includes(`"custom_id":"pc:${id}:`);

// ── Texts ───────────────────────────────────────────────────────────────────

const NEW = '`!picvote new` without a picture';
const picked = (collection) => `${picks(collection).length} of ${LIMITS.picks} are picked`;
function soFar(collection) {
    const all = collection.entries.length, chosen = picks(collection).length;
    if (all < 2) return all ? `There is 1 picture, ${chosen ? 'and it is picked' : 'not picked yet'}.` : 'There is no picture.';
    return `There are ${all} pictures, ${chosen || 'none'} of them picked.`;
}
/** After the end: how long the pictures are still there. */
const until = ({ entries, closedAt }) => (entries.length ? ` The bot deletes ${entries.length > 1 ? 'them' : 'it'} on ${P.stamp(closedAt + KEEP.ms, 'F')}.` : '');
/** The next step for the officials. */
const next = (collection, office) => (picks(collection).length ? ` ${NEW} sets up the vote with the picked ones.` : collection.entries.length ? ` Pick some in <#${office}>, then ${NEW} sets up the vote.` : '');

const text = {
    // For members, only for the one who pressed.
    over: () => '⌛ This is closed, so no more pictures can be sent in.',
    noTriesLeft: () => `You have sent in ${LIMITS.tries} pictures, and that is the most. Thank you!`,
    crowded: () => '⏳ So many pictures are waiting for the officials that there is no room right now. Please try again later.',
    stillSending: () => '⏳ Your last picture is still on its way. Give it a moment.',
    /** After the pop-up, when the picture or its name does not work. */
    refused: (why) => `❌ ${why}\nNothing was sent, and this does not count as a try. Press **Send in a picture** to try again.`,
    notTicked: () => 'That needs your tick: you made the picture, or you may use it.',
    noFile: () => 'There was no picture.',
    name: {
        empty: () => 'The picture needs a name that people can read.',
        long: () => `That name is too long. The most is ${LIMITS.name} characters.`,
        bar: () => 'The sign `|` does not work in a name.',
        other: () => 'Votes have a button called Other already. Give your picture another name.',
        taken: (name) => `Another picture is called ${called(name)} already. Give yours another name.`,
    },
    picture: {
        type: () => 'That file is no PNG, JPG or WebP picture. Save it as one of these.',
        moving: () => 'GIFs and other moving pictures do not work. Send one that stands still, as PNG, JPG or WebP.',
        broken: () => 'That file is damaged. Open the picture and save it again as PNG or JPG.',
        big: (bytes) => `That picture has ${mb(bytes)}, and the most is ${mb(LIMITS.bytes)}. Make it smaller, or save it as JPG.`,
        small: (width, height) => `That picture has only ${width} x ${height} pixels. Each side needs at least ${LIMITS.minSide}.`,
        large: (width, height) => `That picture has ${width} x ${height} pixels. The most is ${LIMITS.maxSide} on each side, so make it smaller.`,
        lost: () => 'The picture did not come through.',
    },
    thanks: (collection, userId, name) => {
        const left = LIMITS.tries - triesOf(collection, userId);
        return `✅ ${called(name)} is with the officials. They look at every picture first, and not every one gets into the vote.\n${left ? `Changed your mind? A new picture takes the place of this one. You can do that ${left === 1 ? 'once more' : `${left} more times`}.` : 'That was your last try, so this one counts.'}\n💜 Thank you for joining in!`;
    },
    notSent: () => '❌ That did not work, sorry. Please try again in a few minutes.',

    // For officials.
    onlyOfficials: () => P.text.onlyOfficials(),
    gone: () => '⌛ This picture is not waiting anymore. Somebody has decided already, the member has sent in a new one, or the collection is over.',
    picked: (collection, { name }) => `✅ ${called(name)} is picked. ${picked(collection)}. ${picks(collection).length > 1 ? `${NEW} sets up the vote.` : 'A vote needs at least two.'}`,
    out: (collection, { name }) => `↩️ ${called(name)} is out again. ${picked(collection)}.`,
    refusedOne: ({ name }) => `🗑️ ${called(name)} is refused, and its message goes away. The member is not told.`,
    full: () => `❌ ${LIMITS.picks} pictures are picked already, and a vote cannot have more. Press **Take it out** on one of them first.`,
    flagged: () => '❌ Discord has marked this picture as not suitable for everybody, so it cannot go into a vote. **No** removes it.',
    notChecked: () => '❌ The picture could not be checked right now, so it is not picked. Please try again in a minute.',
    notSaved: () => '❌ That could not be saved, so nothing changed. Please try again in a minute.',

    usage: () => `Type the question of the vote: \`!picvote collect New server icon?\`\nMembers can then send in pictures for ${LIMITS.days} days. Add \`| 3 days\` for another time, ${LIMITS.maxDays} days at most. The choices come from the pictures.`,
    parse: {
        usage: () => `❌ That needs only a question, and maybe the days.\n${text.usage()}`,
        question: () => P.text.parse['question-long'](),
        slip: () => `❌ That does not look like a question, so nothing was posted. \`!picvote collect close\` ends a collection, and then \`!picvote collect drop\` throws its pictures away. If it is your question, put a \`?\` at the end.\n${text.usage()}`,
        preview: () => `❌ There is no preview and no test for this: the post goes up at once, where everybody sees it. Nothing was posted now.\n${text.usage()}`,
        days: () => `❌ Members can send in pictures for ${LIMITS.minDays} to ${LIMITS.maxDays} days. Write the time like this: \`| 3 days\`.`,
    },
    started: ({ closesAt }, url, office) => `✅ Members can send in pictures until ${P.stamp(closesAt, 'F')}: ${url}\nEvery picture comes to <#${office}> first. \`!picvote collect close\` ends it early.`,
    /** The answer to `!picvote collect` alone, or to a second one. */
    already: (collection, url, office) => `📮 Members can send in pictures for “${collection.question}” until ${P.stamp(collection.closesAt, 'F')}: ${url}\n${soFar(collection)}${next(collection, office)} \`!picvote collect close\` ends this early.`,
    ended: (collection, office) => `📮 No more pictures come in for “${collection.question}”. ${soFar(collection)}${next(collection, office)}${until(collection)}`,
    /** Somebody wants to start the next one. */
    leftOver: (collection, office) => `${text.ended(collection, office)}\nTo throw these pictures away and start another one, type \`!picvote collect drop\` first.`,
    dropped: (collection) => `🗑️ ${people(collection) ? `The pictures for “${collection.question}” are thrown away.` : `Nobody has sent in a picture for “${collection.question}”, so its post is deleted.`} You can start another one now.`,
    stillOpen: () => '❌ Members can still send in pictures. `!picvote collect close` ends that first.',
    none: () => `Nobody is collecting pictures right now.\n${text.usage()}`,
    failed: (e) => `❌ That did not work: ${e.message}. \`!picvote collect\` shows where it stands.`,

    /** For `!picvote new` when no picture is attached. */
    onlyOne: ([{ name }], office) => `❌ Only one picture is picked for the vote: ${called(name)}. A vote needs at least two. Pick another one in <#${office}>. Or save that picture, and attach it to \`!picvote new\` together with one of your own.`,
    nonePicked: (collection, office) => `📮 Or pick from what members sent in for “${collection.question}”. ${soFar(collection)} The buttons are in <#${office}>.`,
    withoutWords: (collection) => `📮 Or type only \`!picvote new\`: that takes the ${some(picks(collection).length, 'picture')} picked for “${collection.question}”.`,
    missing: (names) => `❌ ${names.map(called).join(' and ')} cannot be used: the message with the picture is gone, or Discord has marked the picture as not suitable for everybody. ${names.length > 1 ? 'They are' : 'It is'} out now. Type \`!picvote new\` again to go on without ${names.length > 1 ? 'them' : 'it'}.`,

    /** Start or Try on a panel, when one of its pictures is not picked any more. */
    outdated: () => '❌ Since you opened this setup, one of its pictures was refused, taken out, or replaced by the member. So this one cannot start. Type `!picvote new` again to get the pictures that are picked now, and set the options again too.',

    /** Under the answer to `!picvote`. */
    line: ({ question, closesAt }, url) => `📮 **Pictures wanted** for “${question}”, until ${P.stamp(closesAt, 'F')}: [send one in](${url})`,

    // For the log.
    log: {
        open: ({ question, channelId, closesAt }) => `📮 **Pictures from members** for “${question}”: open in <#${channelId}> until ${P.stamp(closesAt, 'F')}`,
        closed: (collection, office, by) => `📮 **Pictures from members** for “${collection.question}”: closed${by ? ` by <@${by}>` : ''}. ${soFar(collection)}${next(collection, office)}${until(collection)}`,
        refused: ({ question }, { name, by }, official) => `🗑️ **Pictures from members** for “${question}”: ${called(name)} from <@${by}> was refused by <@${official}>.`,
        dropped: ({ question }, by) => `🗑️ **Pictures from members** for “${question}”: thrown away by <@${by}>.`,
        lost: ({ question }) => `⚠️ **Pictures from members** for “${question}” could not be posted. Start it again.`,
        stuck: (chore) => `⚠️ **Pictures from members**: a message${chore.messageId ? ` (https://discord.com/channels/${chore.guildId}/${chore.channelId}/${chore.messageId})` : ''} could not be ${chore.show ? 'changed' : 'deleted'}. Please ${chore.show ? 'look at it' : 'delete it by hand'}.`,
    },
};

module.exports = {
    LIMITS, KEEP, parse, emptyState, create, isOpen, picks, waiting, people, closedTo, cleanName, wrongName, checkPicture,
    handIn, arrived, lost, without, withoutMember, pick, takeOut, pictureOn, isFlagged, post, modal, review, isAbout, text,
};
