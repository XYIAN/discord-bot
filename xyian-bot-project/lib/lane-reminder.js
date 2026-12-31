'use strict';

// ── Lane reminder ───────────────────────────────────────────────────────────
// Every Thursday of a Guild Expedition season, one post in each channel it is given: lanes
// lock on Friday, so check your arena preset and your lane. It replaces the post of the
// week before. The bot gives it one channel, the one both guilds use for Guild Expedition.
// A post in a channel it is no longer given goes away once its lanes are locked: retire().
//
// OFF until the owner types `!lanes on`. A lost or unreadable state file also means off.
//
// WHICH WEEKS. Only those with a "Guild Expedition sign-up" in lib/event-calendar.js. No
// date is worked out beyond them: a week without one gets no post, only a line in
// #debug-logs. The next season is a new weekly() entry there, nothing changes here.
//
// NEVER TWICE. Railway can stop the bot between a send and the save that records it. So
// every send is preceded by a saved "about to send" time (`triedAt`), and a retry first
// looks in the channel for that message. See putUp().

const { HOUR_MS } = require('./schedule');
const { EVENTS } = require('./event-calendar');
const { idAt } = require('./hero-vote');
const rotatingPost = require('./rotating-post');
const { small } = require('./ping-roles');

const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

/** Its key in lib/rotating-post.js. */
const POST = 'lane-reminder';

/** The calendar entry that opens every round, on a Monday. The in-game rules lock lanes on the Friday after it, at 12:00 UTC. */
const SIGN_UP = 'Guild Expedition sign-up';
const LOCK_AFTER_MS = 4 * DAY_MS + 12 * HOUR_MS;

/**
 * The post goes out this long before the lock: Thursday 18:00 UTC. That is 10 AM Pacific, 1 PM Eastern, 6 PM in London and
 * 7 PM in Berlin in winter, so everybody is awake and still has the evening. After the daily reset, 4 PM Pacific, it is
 * past midnight in Europe, and the lock comes there at noon or 1 PM the next day.
 */
const BEFORE_MS = 18 * HOUR_MS;
/** A bot that was off posts it late, until this long before the lock: midnight Pacific, in winter. After that it would come too late to help. */
const LATEST_MS = 4 * HOUR_MS;

// ── When ────────────────────────────────────────────────────────────────────

/** When lanes lock, for every round the calendar knows, oldest first. A sign-up that does not open on a Monday is a typing error and is left out. */
function knownLocks(events = EVENTS) {
    return events.filter((e) => e.name === SIGN_UP)
        .map((e) => Date.parse(`${e.start}T00:00:00Z`) + LOCK_AFTER_MS)
        .filter((at) => new Date(at).getUTCDay() === 5)
        .sort((a, b) => a - b);
}

/** The Friday 12:00 UTC that `now` belongs to, with or without a round: from Thursday 18:00 UTC until the next Thursday 18:00 UTC. */
function fridayOf(now) {
    const first = 36 * HOUR_MS;                         // 1 January 1970 was a Thursday
    return first + Math.floor((now + BEFORE_MS - first) / WEEK_MS) * WEEK_MS;
}

// ── What it says ────────────────────────────────────────────────────────────

const stamp = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;
/** The first words of a post that pings. */
const TAGGED = '⚔️ Lanes lock soon!';
const list = (channelIds) => channelIds.map((id) => `<#${id}>`).join(' and ');

/**
 * The post. No weekday and no "tomorrow" in its words: Friday 12:00 UTC is Saturday in New Zealand, and one that goes out
 * late is read on the day itself. The time stamp says it right for everybody.
 * `bell`: what it gets because of the pings (lib/ping-roles.js). A tag in an embed pings nobody, so it stands above it, see isPost().
 */
function reminder(lock, bell) {
    return {
        ...(bell && bell.role ? { content: `${TAGGED} ${bell.role}`, allowedMentions: bell.allowedMentions } : {}),
        embeds: [{
            title: '⚔️ Guild Expedition: lanes lock soon',
            description: [
                `🔒 **${stamp(lock, 'F')}** (${stamp(lock, 'R')})`,
                '',
                'Please check two things before that:',
                '• **Your arena preset.** You fight with it, so make sure the right one is in.',
                '• **Your lane:** left, middle or right. Is it wrong? Tell your guild leader or a vice leader.',
                '',
                'After that, lanes and progress are locked for this round.',
                ...(bell && bell.hint ? [small(bell.hint)] : []),
            ].join('\n'),
            color: 0xc0392b,
            footer: { text: 'The time above is in your own time zone.' },
        }],
    };
}

/** Whether one of our messages is a post. It has no text beside its embed, or only the tag. A `!lanes preview` typed in the same channel has a longer one. */
const isPost = ({ content }) => !content || content.startsWith(`${TAGGED} <@&`);

const LOG = '**Lane reminder**';
const ADD_SEASON = 'When the next season is announced, add it to `lib/event-calendar.js`.';

/** For #debug-logs, in a week without a round. */
function noRoundLine(lock, locks) {
    const next = locks.find((at) => at > lock);
    return `ℹ️ ${LOG}: no post this week. The calendar has no guild war round that locks ${stamp(lock, 'F')}. ${next ? `The next one it has locks ${stamp(next, 'F')}.` : ADD_SEASON}`;
}

/** For #debug-logs, when it is too late to post. */
const missedLine = (lock, channelIds) => `⚠️ ${LOG}: not posted in ${list(channelIds)}. Lanes lock ${stamp(lock, 'F')}, and until ${LATEST_MS / HOUR_MS} hours before that the bot was off or could not post there. Tell the guild yourself if it still helps.`;

// ── Running it ──────────────────────────────────────────────────────────────

const NEEDS = { on: 'owner', off: 'owner' };

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {string[]} deps.channelIds   where the post goes; the tests use two
 * @param {string} deps.logId          #debug-logs
 * @param {object} deps.state          as loaded: { enabledAt, posts: { <channel id>: { lock, triedAt, messageId, old } } }
 * @param {(state: object) => boolean} deps.save
 * @param {object} [deps.pings]        who gets a ping, see lib/ping-roles-desk.js
 */
function createLaneReminder({ client, channelIds, logId, state, save, pings = null, now = Date.now, locks = knownLocks() }) {
    if (!state || typeof state !== 'object') state = {};
    state.enabledAt ||= null;
    state.posts ||= {};

    const mustSave = () => { if (!save(state)) throw new Error('could not save data/lane-reminder.json'); };
    const isUp = (channelId, lock) => { const slot = state.posts[channelId]; return Boolean(slot && slot.lock === lock && slot.messageId); };

    /** A send whose answer got lost, or that was not saved any more: find the message it left. Raw REST, so nothing comes from a cache. */
    async function recover(channelId) {
        const slot = state.posts[channelId];
        if (!slot || slot.messageId || !slot.triedAt) return;
        const mark = stamp(slot.lock, 'F');
        const isOurs = channelId === logId
            ? (m) => m.content.includes(LOG) && m.content.includes(mark)
            : (m) => isPost(m) && m.embeds.some((e) => e.description && e.description.includes(mark));
        let messages;
        try {
            messages = await client.rest.get(`/channels/${channelId}/messages`, { query: new URLSearchParams({ after: idAt(slot.triedAt - 60000), limit: '100' }) });
        } catch (e) {
            if (e.status === 403 || e.status === 404) return;            // no such channel for us, so no message in it either
            throw e;
        }
        const found = messages.find((m) => m.author.id === client.user.id && isOurs(m));
        if (found) { slot.messageId = found.id; mustSave(); }
    }

    /** Send `payload` once per channel and lock, whatever happens in between. The nonce makes Discord itself refuse a repeat within minutes. */
    async function putUp(channelId, lock, payload) {
        await recover(channelId);
        const before = state.posts[channelId];
        if (!before || before.lock !== lock) {
            const old = before && channelId !== logId ? [...before.old, before.messageId].filter(Boolean) : [];
            state.posts[channelId] = { lock, triedAt: null, messageId: null, old };
        }
        const slot = state.posts[channelId];
        if (!slot.messageId) {
            const channel = await client.channels.fetch(channelId);
            if (!channel) throw new Error('the bot cannot see this channel');
            slot.triedAt = now();
            mustSave();
            const nonce = `lane-${(lock / 1000).toString(36)}-${channelId.slice(-6)}`;
            slot.messageId = (await channel.send({ allowedMentions: { parse: [] }, ...payload, nonce, enforceNonce: true })).id;
            mustSave();
        }
        return { id: slot.messageId };
    }

    /** This week's post in one channel, then last week's away. Only in this order: a failed send never empties the channel. */
    async function remind(channelId, lock) {
        if (isUp(channelId, lock) && !state.posts[channelId].old.length) return;
        const bell = pings && !isUp(channelId, lock) ? await pings.bell('war') : null;
        const sent = await putUp(channelId, lock, reminder(lock, bell));
        const slot = state.posts[channelId];
        if (!slot.old.length) return;
        const { pending, failed } = await rotatingPost.replacePrevious({
            send: async () => sent,
            deleteMessage: async (id) => (await client.channels.fetch(channelId)).messages.delete(id),
            pending: slot.old,
            mayDelete: rotatingPost.mayDeleteFor(POST),
        });
        slot.old = pending;
        mustSave();
        if (failed.length) throw new Error(`last week's post is still there: ${failed[0].message}`);
    }

    /**
     * Posts in a channel that is not on the list any more. Nothing would ever replace them, so they go, but only once their
     * lanes are locked: until then what they say is still true. A message that is gone already counts as deleted.
     */
    async function retire() {
        for (const [channelId, slot] of Object.entries(state.posts)) {
            if (channelId === logId || channelIds.includes(channelId) || now() < slot.lock) continue;
            for (const id of [...(slot.old || []), slot.messageId].filter(Boolean)) {
                try { await (await client.channels.fetch(channelId)).messages.delete(id); } catch (e) {
                    if (e.status !== 403 && e.status !== 404) throw new Error(`the post in <#${channelId}> is still there: ${e.message}`);
                }
            }
            delete state.posts[channelId];
            mustSave();
        }
    }

    async function step() {
        await retire();
        const lock = fridayOf(now());
        const tooLate = lock - LATEST_MS;
        if (!state.enabledAt || state.enabledAt >= tooLate) return;      // turned on too late for this week
        if (isUp(logId, lock) && now() >= tooLate) return;               // this week is told
        if (!locks.includes(lock)) {
            if (!isUp(logId, lock)) await putUp(logId, lock, { content: noRoundLine(lock, locks) });
            return;
        }
        const failed = [];
        const missing = [];
        for (const channelId of channelIds) {                            // one that fails does not stop the other
            try {
                if (now() < tooLate) { await remind(channelId, lock); continue; }
                if (state.posts[channelId] && state.posts[channelId].lock === lock) await recover(channelId);
                if (!isUp(channelId, lock)) missing.push(channelId);
            } catch (e) { failed.push(`<#${channelId}>: ${e.message}`); }
        }
        if (failed.length) throw new Error(failed.join('; '));
        if (missing.length) await putUp(logId, lock, { content: missedLine(lock, missing) });
    }

    // A command and the timer must not act at the same moment, so they take turns.
    let turn = Promise.resolve();
    const inTurn = (fn) => { const run = turn.then(fn); turn = run.catch(() => {}); return run; };

    let failures = 0;
    let retryAt = 0;
    let problem = '';                                                     // why the last try failed, for `!lanes`; empty when it did not

    /** Call often: it costs nothing unless something is due. Never throws. After an error it waits 5 minutes, then longer, up to an hour. */
    const tick = () => inTurn(async () => {
        if (now() < retryAt) return;
        try {
            await step();
            failures = 0;
            problem = '';
        } catch (e) {
            retryAt = now() + Math.min(60, 5 * 2 ** failures++) * 60000;
            problem = e.message;
            console.error(`❌ Lane reminder failed (will retry): ${e.message}`);     // the log forwarder brings it to #debug-logs
        }
    });

    const nextLock = () => locks.find((lock) => now() < lock - LATEST_MS && !channelIds.every((id) => isUp(id, lock)));

    function nextPost() {
        const lock = nextLock();
        if (!lock) return `There is nothing to post: the calendar has no guild war round ${locks.length ? `after ${stamp(locks.at(-1), 'D')}` : 'yet'}. ${ADD_SEASON}`;
        const due = lock - BEFORE_MS;
        const missing = list(channelIds.filter((id) => !isUp(id, lock)));       // one guild can have its post while the other channel fails
        const lanesLock = `Those lanes lock ${stamp(lock, 'F')}.`;
        if (due > now()) return `The next one goes out ${stamp(due, 'F')} in ${missing}. ${lanesLock}`;
        if (!problem) return `The next one goes out in the next few minutes in ${missing}. ${lanesLock}`;
        const next = retryAt >= lock - LATEST_MS ? 'It is too late for another try. Tell the guild yourself if it still helps.'
            : `The next try is ${retryAt > now() ? stamp(retryAt, 'R') : 'in the next few minutes'}.`;
        return `⚠️ This week's post is not up yet in ${missing}. The last try failed (${problem}). ${next} ${lanesLock}`;
    }

    /** Not saved means not changed, also in memory. */
    function turnTo(enabledAt) {
        const before = state.enabledAt;
        state.enabledAt = enabledAt;
        try { mustSave(); } catch (e) { state.enabledAt = before; throw e; }
    }

    const IS_OFF = '⏸️ The lane reminder is **off**. The owner turns it on with `!lanes on`.';
    const actions = {
        status: () => (state.enabledAt ? `✅ The lane reminder is **on**. ${nextPost()}` : IS_OFF),
        on() {
            if (!state.enabledAt) turnTo(now());
            retryAt = 0;
            return `✅ The lane reminder is **on**. ${nextPost()}\n\`!lanes preview\` shows it, \`!lanes off\` ends it.`;
        },
        off() {
            if (state.enabledAt) turnTo(null);
            return '⏸️ The lane reminder is **off**. No new ones go out. The last one stays up.';
        },
        preview() {
            const lock = nextLock();
            const about = state.enabledAt || !lock ? nextPost() : IS_OFF;
            return { content: `👀 **Preview, nothing is posted.** ${about}`, ...(lock ? reminder(lock) : {}) };
        },
    };
    const actionOf = (argText) => { const word = argText.trim().toLowerCase(); return Object.hasOwn(actions, word) ? word : 'status'; };

    return {
        tick,
        isOn: () => Boolean(state.enabledAt),
        /** Who may run it: 'owner' or 'admin'. */
        needs: (argText) => NEEDS[actionOf(argText)] || 'admin',
        /** The reply to `!lanes <argText>`: a text, or a payload. Check needs() first. Never throws. */
        async command(argText) {
            const action = actionOf(argText);
            try {
                return await inTurn(actions[action]);
            } catch (e) {
                console.error(`❌ !lanes ${action} failed: ${e.message}`);
                return `❌ That did not work: ${e.message}. \`!lanes\` shows where it stands.`;
            }
        },
    };
}

module.exports = { createLaneReminder, knownLocks, fridayOf, reminder, noRoundLine, missedLine, BEFORE_MS, LATEST_MS };
