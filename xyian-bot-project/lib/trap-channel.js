'use strict';

// ── Trap channel: rules and texts ───────────────────────────────────────────
// A channel where nobody should write. Spam bots and hacked accounts write into every
// channel they can see, so whoever writes there gives themselves away. The account is
// muted at once, its messages of the last hour are deleted, and the officials decide
// with two buttons: ban, or let them write again (the owner's decision, December 2026).
// A real member who slips loses nothing else: no role and no badge is touched.
//
// Pure: no Discord, no clock, no disk, and nothing changes its arguments.
// lib/trap-channel-desk.js does the rest.
//
// WHAT IS SAVED (data/trap-channel.json), as `cases`, one for each time an account is caught:
//   id, userId, at    who and when. The id is on the buttons, so they work even if the file is lost
//   until             when the mute ends
//   muted, swept, told, deleted, places, problems, raid, done    what is done so far, for a restart in between
//   said              what they wrote, ONLY until the post to the officials is up. From then on it is in that post alone
//   post              the post to the officials
//   end, shown        how it ended, who decided, when, and whether the post says so
// Once the post shows the end, only what KEPT names is left, and 30 days later nothing.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const LIMITS = {
    muteMs: 7 * DAY_MS,
    /** How far back their messages are deleted, and how far back "Ban" goes. */
    sweepMs: HOUR_MS,
    banSeconds: DAY_MS / 1000,
    /** Written in the same moment in another channel, before the mute worked: for this long it is deleted too. */
    lateMs: 60 * 1000,
    /** Characters of what they wrote, on the officials' post. */
    said: 300,
    keptMs: 30 * DAY_MS,
};
/** More accounts than this within this time look like a raid. */
const RAID = { accounts: 5, ms: 10 * 60 * 1000 };
/** How fast the bot goes about it. An object, so that a test of the whole bot can be quick. */
const PACE = {
    gatherMs: 300,                    // what arrives in this time is deleted with one request per channel
    readMs: 250,                      // between two looks into a channel after a restart
    letterMs: 1000,                   // between two private messages: Discord blocks bots that open many chats at once
    postWithinMs: 5000,               // the officials hear of it after this long, also when something still takes its time
    editMs: 2000,
    lookMs: HOUR_MS,
    tickMs: 60 * 1000,
};
const KEPT = ['id', 'userId', 'at', 'post', 'end', 'shown'];

const NO_PINGS = { parse: [] };
const COLORS = { open: 0xe74c3c, freed: 0x2ecc71, over: 0x95a5a6 };
const WROTE = 'What they wrote', DID = 'What I did', FAILED = '⚠️ Did not work', DECIDED = 'Decided';
const FIELD_MOST = 1024;              // Discord's limit for one field of an embed
const TITLE = '🪤 Somebody wrote in the trap channel';

const stamp = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;
const count = (n, what) => `${n.toLocaleString('en-US')} ${what}${n === 1 ? '' : 's'}`;
/** When a Discord id was made: an account, a message or a channel. */
const timeOf = (id) => Number(BigInt(id) >> 22n) + 1420070400000;

/** Nothing in it becomes bold, a mention or a link. For names and for what Discord answers. */
const plain = (s) => String(s ?? '').replace(/[\\*_~`|[\]()<>#@:]/g, '\\$&');
/** Characters that show nothing, or turn the text around them backwards. */
const UNSEEN = /[\u00ad\u061c\u115f\u1160\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\uffa0]/g;

// ── Cases ───────────────────────────────────────────────────────────────────

const emptyState = () => ({ cases: [] });
const newCase = (userId, at) => ({ id: `${userId}-${at.toString(36)}`, userId, at, until: at + LIMITS.muteMs, deleted: 0, places: [], problems: {} });
const openCaseOf = (state, userId) => state.cases.find((k) => k.userId === userId && !k.end) || null;

/** What a button says: { action, id, userId, at }, or null when it is not one of ours. */
function parseId(customId) {
    const [, action, id, userId, at] = /^tc:(ban|yes|free):((\d+)-([a-z0-9]+))$/.exec(String(customId)) || [];
    return action ? { action, id, userId, at: parseInt(at, 36) } : null;
}

/** Without the cases that ended more than 30 days ago. */
const withoutOld = (state, now) => ({ ...state, cases: state.cases.filter((k) => !k.end || now - k.end.at <= LIMITS.keptMs) });

/** How many accounts were caught in the last 10 minutes. */
const accountsLately = (state, now) => new Set(state.cases.filter((k) => now - k.at < RAID.ms).map((k) => k.userId)).size;

// ── What they wrote ─────────────────────────────────────────────────────────

/**
 * What somebody wrote, as { text, notes }. In a code block nothing is a link, a mention, a picture or
 * bold, so all it takes is that nobody can end the block. The notes say what is not shown.
 */
function wrote(message) {
    const forwarded = message.messageSnapshots ? [...message.messageSnapshots.values()] : [];
    const all = [message, ...forwarded];
    const seen = all.map((m) => String(m.content || '').replace(UNSEEN, '').replaceAll('`', 'ˋ').trim()).find(Boolean) || '';
    const letters = [...seen];
    const files = all.reduce((n, m) => n + (m.attachments?.size || 0), 0);
    const stickers = all.reduce((n, m) => n + (m.stickers?.size || 0), 0);
    return {
        text: letters.length > LIMITS.said ? `${letters.slice(0, LIMITS.said).join('')}…` : seen,
        notes: [
            letters.length > LIMITS.said && `The first ${LIMITS.said} of ${count(letters.length, 'character')}.`,
            forwarded.length && 'A forwarded message.',
            files && `${count(files, 'picture or file').replace('picture or files', 'pictures or files')}, not shown here.`,
            stickers && `${count(stickers, 'sticker')}, not shown here.`,
            message.poll && 'A poll, not shown here.',
        ].filter(Boolean),
    };
}

const wroteText = ({ text: said, notes }) => [said && `\`\`\`\n${said}\n\`\`\``, ...notes.map((n) => `-# ${n}`)].filter(Boolean).join('\n') || '-# Nothing that can be shown here.';

// ── What went wrong ─────────────────────────────────────────────────────────

/** Discord's answer in plain words. */
function why(e) {
    if (e.code === 50013 || e.code === 50001) return 'I don\'t have the right to';
    if (e.code === 10007) return 'they are not in the server any more';
    if (e.code === 10003) return 'the channel is gone';
    if (e.status >= 400 && e.status < 500) return plain(String(e.message).slice(0, 100));
    return 'no answer from Discord';
}
/** Private messages closed, no server in common, no such person: this person cannot get one. */
const takesNone = (e) => [50007, 50278, 50001, 50033, 10013].includes(e.code);
const whyNotTold = (e) => (takesNone(e) ? 'they take no private messages from me' : why(e));

function placesText(ids) {
    const shown = ids.slice(0, 10).map((id) => `<#${id}>`).join(', ');
    return ids.length > 10 ? `${shown} and ${count(ids.length - 10, 'more channel')}` : shown;
}

/** `problems` of a case: mute, dm (why), erase ({ channelId: { n, why } }), read (channel ids), restart, save (true). */
function problemLines({ mute, erase, read, dm, restart, save } = {}) {
    const byReason = new Map();
    for (const [channelId, { n, why: reason }] of Object.entries(erase || {})) {
        const same = byReason.get(reason) || { n: 0, ids: [] };
        byReason.set(reason, { n: same.n + n, ids: [...same.ids, channelId] });
    }
    return [
        mute && `🔇 **They are not muted:** ${mute}. They can still write.`,
        ...[...byReason].map(([reason, { n, ids }]) => `🗑️ ${count(n, 'message')} not deleted in ${placesText(ids)}: ${reason}.`),
        read && `🔎 I could not look for more of their messages in ${placesText(read)}.`,
        dm && `✉️ They got no private message: ${dm}.`,
        restart && '🔁 I was restarted in the middle of this, so more messages may be deleted than I counted.',
        save && '💾 I could not save this. The buttons work, but after a restart I may not notice when it is over.',
    ].filter(Boolean);
}

// ── The post to the officials ───────────────────────────────────────────────

const buttons = (id) => [{ type: 1, components: [
    { type: 2, style: 4, label: 'Ban', emoji: { name: '🔨' }, custom_id: `tc:ban:${id}` },
    { type: 2, style: 3, label: 'Let them write again', emoji: { name: '✅' }, custom_id: `tc:free:${id}` },
] }];

const raidLine = (accounts) => `⚠️ **This looks like a raid:** ${count(accounts, 'account')} wrote in the trap channel within 10 minutes.`;

/** What ended it. `by` is an official, or null when it happened in another way. */
const ENDS = {
    banned: ({ by }) => (by ? `🔨 Banned by <@${by}>. Their messages of the last day are deleted too.` : '🔨 They were banned in another way.'),
    freed: ({ by }) => `✅ They can write again, thanks to <@${by}>.`,
    unmuted: () => '✅ Their mute was ended in another way, so they can write again.',
    left: () => '👋 They are not in the server any more.',
    over: () => '⌛ The 7 days are over and nobody decided, so they can write again.',
};
const endText = (end) => ENDS[end.how](end);

/** Lines that fit into a field. The rest is counted, never cut in the middle. */
function fitted(lines) {
    const kept = [];
    for (const line of lines) {
        if ([...kept, line].join('\n').length > FIELD_MOST - 20) return [...kept, `and ${lines.length - kept.length} more`].join('\n');
        kept.push(line);
    }
    return kept.join('\n');
}

function didLines({ muted, until, swept, deleted, places, told, problems, end }) {
    return [
        muted ? `🔇 Muted until ${stamp(until, 'f')}` : !end && !problems.mute && '🔇 Muting them. Discord has not answered yet',
        deleted > 0 && `🗑️ Deleted ${count(deleted, 'message')} of the last hour, in ${count(places.length, 'channel')}`,
        !swept && !end && '🔎 Still looking for more of their messages',
        told && '✉️ Told them in a private message',
    ].filter(Boolean);
}

/** Who it is. The mention is in an embed, which pings nobody. `joined` and `username` can be missing: somebody who left at once. */
function whoText(userId, { username, joined } = {}) {
    return [
        `${username ? `**${plain(username)}** · ` : ''}<@${userId}>`,
        `Account made ${stamp(timeOf(userId), 'D')}, ${stamp(timeOf(userId), 'R')}`,
        joined && `Joined ${stamp(joined, 'D')}, ${stamp(joined, 'R')}`,
        `-# Id ${userId}`,
    ].filter(Boolean).join('\n');
}

/**
 * The post, drawn again. Who it is and what they wrote are taken from the post itself (`embed`), because
 * the bot does not keep them. `found`: the case was rebuilt from the button, so what was done is not known either.
 */
function redraw(kase, embed) {
    const old = (name) => (embed.fields || []).filter((f) => f.name === name).map(({ value }) => ({ name, value }));
    const field = (name, lines) => (kase.found ? old(name) : lines.length ? [{ name, value: fitted(lines) }] : []);
    const { end } = kase;
    return {
        content: kase.raid && !end ? raidLine(kase.raid) : '',
        embeds: [{
            title: TITLE,
            description: embed.description,
            color: !end ? COLORS.open : end.how === 'freed' ? COLORS.freed : COLORS.over,
            fields: [
                ...old(WROTE),
                ...field(DID, didLines(kase)),
                ...field(FAILED, problemLines(kase.problems)),
                ...(end ? [{ name: DECIDED, value: `${endText(end)}\n${stamp(end.at, 'f')}` }] : []),
            ],
            ...(end ? {} : { footer: { text: 'A real member who slipped keeps all roles and badges.' } }),
        }],
        components: end ? [] : buttons(kase.id),
        allowedMentions: NO_PINGS,
    };
}

/** The post as it goes out first. `kase.said` is what they wrote. */
const post = (kase, who) => redraw(kase, { description: whoText(kase.userId, who), fields: [{ name: WROTE, value: wroteText(kase.said || { text: '', notes: [] }) }] });

/** Whether a message, as Discord's API returns it, is the post about this case. Without buttons it is found by whom it names. */
const isPostOf = (message, { id, userId, end }) => JSON.stringify(message.components || []).includes(`"tc:ban:${id}"`)
    || Boolean(end) && (message.embeds || []).some((e) => e.title === TITLE && String(e.description).includes(`<@${userId}>`));

/** The question after "Ban", which only the one who pressed it sees. */
const askToBan = (id, name) => ({
    content: `Ban ${name}?\nThey get a private message about it, and their messages of the last day are deleted.`,
    components: [{ type: 1, components: [{ type: 2, style: 4, label: 'Yes, ban', emoji: { name: '🔨' }, custom_id: `tc:yes:${id}` }] }],
    allowedMentions: NO_PINGS,
});

// ── The channel itself ──────────────────────────────────────────────────────

/** The pinned notice. Plain text, not an embed: people can switch embeds off, and then they would see an empty channel. */
const notice = () => ({
    content: [
        '# ⛔ Do not post here',
        'This channel is a trap for spam bots. They write into every channel they can see. Nobody else has a reason to write here.',
        '',
        '**If you write anything here, also just one word or a picture:**',
        '- you are muted in the whole server',
        '- your messages of the last hour are deleted',
        '- an official looks at it, and bans you if you are a spam bot',
        '',
        '**Are you a real member? Then you don\'t need to do anything.** There is nothing to press, answer or confirm here.',
        '',
        '-# Wrote here by mistake? An official can let you write again. You keep all your roles and badges.',
    ].join('\n'),
    allowedMentions: NO_PINGS,
});
const TOPIC = '⛔ Do not post here. This is a trap for spam bots: whoever writes here is muted at once. Real members don\'t need to do anything.';

// ── Texts ───────────────────────────────────────────────────────────────────

const text = {
    /** To whoever was caught. It has to be true for a member who slipped, and for the owner of a hacked account. */
    caught: ({ server, channelId, muted }) => `🪤 **You wrote in <#${channelId}> in ${plain(server)}. Nobody should write there:** it is a trap for spam bots.\n\n`
        + `${muted ? 'You can\'t write in the server for now, and your' : 'Your'} messages of the last hour there are deleted. An official will look at it.\n\n`
        + '**Was it a slip?** Then you don\'t need to do anything. You keep all your roles and badges, and the official can let you write again.\n'
        + '**Was it not you?** Then somebody else uses your account. Change your Discord password now.\n\n'
        + '💜 Thank you for your patience!',
    freed: ({ server, channelId }) => `✅ **You can write in ${plain(server)} again.** An official looked at it. You still have all your roles and badges.\n\n`
        + `Please stay out of <#${channelId}>: whoever writes there is muted at once.\n\n`
        + '💜 Thank you for your patience, and for being here!',

    /** The line in #debug-logs about somebody who is never muted. */
    spared: (name, userId, problem) => `🪤 **${plain(name)}** (${userId}) wrote in the trap channel. Officials and bots are never muted, so ${problem ? `nothing happened to them, but I could not delete the message: ${problem}. Please delete it.` : 'I only deleted the message.'}`,

    needs: (what, who) => `❌ To ${what}, you need ${who}.`,
    already: (end, userId) => {
        if (!end.by) return `This is over already. ${endText(end)}`;
        return end.by === userId ? `You did that already. ${endText(end)}` : `<@${end.by}> was faster. ${endText(end)}`;
    },
    gone: (end) => `Nothing to do any more. ${endText(end)}`,
    banned: (name) => `🔨 ${name} is banned.`,
    freedAnswer: (name, told) => `✅ ${name} can write again.${told ? ' I told them.' : ' They got no private message about it, that did not work.'}`,
    didNotWork: (e) => `❌ That did not work: ${why(e)}. You can try it again.`,

    off: () => 'ℹ️  Trap channel is off: CONFIG.channels.trap has no channel id',
    on: (open) => `✅ Trap channel is on${open ? `, ${open} waiting for a decision` : ''}`,
    missing: (rights) => `🚨 Trap channel: the bot is missing ${rights.join(', ')}, so it cannot do all of its work there`,
    noChannel: (e) => `🚨 Trap channel: the bot cannot open it (${e.message}). Check CONFIG.channels.trap`,
};

module.exports = {
    LIMITS, RAID, PACE, KEPT, NO_PINGS, TOPIC, emptyState, newCase, openCaseOf, parseId, withoutOld, accountsLately, timeOf, plain,
    wrote, why, whyNotTold, problemLines, post, redraw, isPostOf, askToBan, notice, text,
};
