'use strict';

// ── Game night: the Discord half ────────────────────────────────────────────
// The rules and every text are in lib/game-night.js, and why nobody may learn about it.
//
// OFF until the owner switches it on. A lost state file means off as well.
//
// NEVER TWICE. A round is saved before its poll goes out, and so is the time of a try. Before
// the next try the bot looks whether the poll is there: Discord's answer can get lost, and
// Railway can stop the bot between a send and the save. The line with the result, the same.
//
// In data/game-night.json: { on, real, preview }. Nothing about a member, so `!forget` leaves it alone. Keep it
// that way, or give it a place in lib/forget-member.js. A round is there until its result is out:
//   { id, preview, guildId, channelId, evenings, hours, startedAt }
//   triedAt                       the poll may be on Discord
//   messageId, closesAt           it is
//   toldAt                        the line with the result may be
//   calledOffAt                   by `cancel` or `off`: it only has to disappear. Saved before anything
//                                 is asked of Discord, so that no later `on` can bring it back

const { idAt } = require('./hero-vote');
const { HOUR_MS } = require('./schedule');
const G = require('./game-night');

const KINDS = ['real', 'preview'];
/** Discord recounts a poll after it ends. Wait this long for the exact numbers, then use the ones it has. */
const RECOUNT_MS = HOUR_MS;
/** After a day a poll is not posted any more, nor looked for to remove it, and a result that cannot be read goes out without numbers. */
const isLate = (now, since) => now - since > G.DAY_MS;

/** Discord's "Unknown Channel" and "Unknown Message": deleted. */
const isGone = (e) => e.code === 10003 || e.code === 10008;
/** Discord understood and refused, so nothing was posted. After any other error that is not known. */
const isNo = (e) => e.status >= 400 && e.status < 500;

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {string} deps.channelId               where the real poll goes
 * @param {object} deps.state                   as loaded: { on, real, preview }
 * @param {(state: object) => boolean} deps.save   false when the write failed
 * @param {(payload: object) => Promise<object|null>} deps.tellOfficials   sendToOfficials: null when it did not get through
 * @param {() => (string|null)[]} deps.officialIds   the channels where that line can be
 * @param {object} [deps.pings]                 who gets a ping, see lib/ping-roles-desk.js
 * @param {() => number} [deps.now]
 */
function createGameNight({ client, channelId, state, save, tellOfficials, officialIds, pings = null, now = Date.now }) {
    state = { on: false, real: null, preview: null, ...state };

    /** Memory follows the disk: when the write fails, nothing has happened. */
    function commit(change) {
        const next = { ...state, ...change };
        if (!save(next)) throw new Error('could not save data/game-night.json');
        state = next;
    }

    const urlOf = (round) => `https://discord.com/channels/${round.guildId}/${round.channelId}/${round.messageId}`;
    const channelOf = (round) => client.channels.fetch(round.channelId);

    /** Our own message in a channel, sent since `since`, or undefined. */
    async function find(where, since, match) {
        const query = new URLSearchParams({ after: idAt(since - 60000), limit: '100' });
        const messages = await client.rest.get(`/channels/${where}/messages`, { query });
        return messages.find((m) => m.author.id === client.user.id && match(m));
    }
    const findPoll = (round) => find(round.channelId, round.triedAt, (m) => Boolean(m.poll) && m.poll.question.text === G.post(round).poll.question.text);

    /** Posts the poll of a saved round, once. Throws when it is not there; if it is given up, the round is gone from the state then. */
    async function post(kind) {
        const late = isLate(now(), state[kind].startedAt);
        const giveUp = (e) => { commit({ [kind]: null }); throw e; };
        let message = state[kind].triedAt ? await findPoll(state[kind]).catch((e) => { if (late) giveUp(e); throw e; }) : undefined;
        if (!message && late) giveUp(new Error('Discord did not take it for a day'));
        if (!message) {
            const bell = pings && kind === 'real' ? await pings.bell('game') : null;
            commit({ [kind]: { ...state[kind], triedAt: now() } });
            const round = state[kind];
            try {
                message = await (await channelOf(round)).send({ ...G.post(round, bell), nonce: `gn-${round.id}`, enforceNonce: true });
            } catch (e) {
                if (isNo(e)) giveUp(e);
                message = await findPoll(round);
                if (!message) throw e;
            }
        }
        const { poll } = message, closesAt = poll && (poll.expiresTimestamp || Date.parse(poll.expiry));
        commit({ [kind]: { ...state[kind], messageId: message.id, closesAt: closesAt || now() + state[kind].hours * HOUR_MS } });
    }

    /** The votes of a closed poll: an array, null when Discord does not give them, 'counting' or 'gone'. */
    async function read(round) {
        try {
            const { poll } = await client.rest.get(`/channels/${round.channelId}/messages/${round.messageId}`);
            if (!poll || !poll.results) throw new Error('Discord sent no votes');            // documented as "unknown", not "no votes"
            return poll.results.is_finalized || now() >= round.closesAt + RECOUNT_MS ? G.countVotes(round, poll.results) : 'counting';
        } catch (e) {
            if (isGone(e)) return 'gone';
            if (isLate(now(), round.closesAt)) return null;
            throw e;
        }
    }

    async function isTold(round) {
        const places = round.preview ? [round.channelId] : officialIds().filter(Boolean);
        for (const where of places) {
            const there = await find(where, round.toldAt, (m) => m.content.includes(G.OVER) && m.content.includes(urlOf(round))).catch((e) => { if (!isNo(e)) throw e; });
            if (there) return true;
        }
        return false;
    }

    async function finish(kind) {
        const round = state[kind], counts = await read(round);
        if (counts === 'counting') return;
        if (counts === 'gone') {
            console.log('⚠️  Game night poll: it was deleted before its end, so there is no result.');      // reaches #debug-logs
        } else if (!round.toldAt || !await isTold(round)) {
            commit({ [kind]: { ...round, toldAt: now() } });
            const line = { content: G.result(round, counts, urlOf(round)), allowedMentions: G.NO_PINGS, nonce: `gn-${round.id}-r`, enforceNonce: true };
            // When only the answer of #leadership-roundtable gets lost, sendToOfficials goes on to #debug-logs. The nonce is the
            // same there, and Discord gives back the message it has instead of posting a second one.
            const sent = round.preview ? await (await channelOf(round)).send(line) : await tellOfficials(line);
            if (!sent) throw new Error('its result did not reach the officials');
        }
        commit({ [kind]: null });
    }

    async function step(kind) {
        const round = state[kind];
        if (!round) return;
        if (round.calledOffAt) await clear(kind);
        else if (!round.messageId) await post(kind);
        else if (now() >= round.closesAt) await finish(kind);
    }

    // A command and the timer must not post at the same moment, so they take turns.
    let turn = Promise.resolve();
    const inTurn = (fn) => { const run = turn.then(fn); turn = run.catch(() => {}); return run; };

    /** What failed waits 5 minutes, then longer, up to an hour. In memory: after a restart it is tried at once. */
    const pauses = {};

    /** Call often: it costs nothing unless something is due. Never throws. */
    const tick = () => inTurn(async () => {
        for (const kind of KINDS) {
            const { id, tries, retryAt } = pauses[kind] || {};
            const again = state[kind] && state[kind].id === id;
            if (again && now() < retryAt) continue;
            try {
                await step(kind);
                delete pauses[kind];
            } catch (e) {
                const round = state[kind], before = again ? tries : 0;
                if (round) pauses[kind] = { id: round.id, tries: before + 1, retryAt: now() + Math.min(60, 5 * 2 ** before) * 60000 };
                if (!round || !before) console.error(`❌ Game night poll: ${e.message}. ${round ? 'It is tried again until it works.' : 'It is given up.'}`);
            }
        }
    });

    /** Removes what was called off. Throws when that is not certain; if it is given up, the round is gone from the state then. */
    async function clear(kind) {
        const round = state[kind], unlessGone = (e) => { if (!isGone(e)) throw e; };
        let problem;
        try {
            const messageId = round.messageId || (round.triedAt && ((await findPoll(round).catch(unlessGone)) || {}).id);
            const channel = messageId && await channelOf(round).catch(unlessGone);
            if (channel) await channel.messages.delete(messageId).catch(unlessGone);
        } catch (e) {
            if (!isLate(now(), round.calledOffAt)) throw e;
            problem = e;
        }
        commit({ [kind]: null });
        if (problem) throw problem;
    }

    /** What the owner has to know about the round there is, or null: then there is none, or it is still to be posted. */
    async function look(kind) {
        const round = state[kind];
        if (!round) return null;
        if (round.calledOffAt) {
            try { await clear(kind); } catch (e) { if (state[kind]) return G.text.isLeaving(e.message); }
            return null;
        }
        if (!round.messageId) return null;
        const deleted = await client.rest.get(`/channels/${round.channelId}/messages/${round.messageId}`).then(() => false, isGone);
        if (deleted) { commit({ [kind]: null }); return null; }
        return now() < round.closesAt ? G.text.isOpen(urlOf(round), round.closesAt, kind) : G.text.isCounted(urlOf(round), kind);
    }

    async function open(kind, message) {
        const preview = kind === 'preview';
        try {
            if (!state[kind]) {
                commit({ [kind]: {
                    id: now().toString(36), preview, guildId: message.guildId, channelId: preview ? message.channel.id : channelId,
                    evenings: G.evenings(now()), hours: preview ? G.CONFIG.previewHours : G.CONFIG.openHours, startedAt: now(),
                } });
            }
            await post(kind);
        } catch (e) {
            return state[kind] ? G.text.waiting(e.message, kind) : G.text.refused(e.message);
        }
        return preview ? G.text.previewed() : G.text.posted(urlOf(state[kind]));
    }

    /** Null when it is gone, or the words for "not yet": then step() goes on with it. */
    function callOff(kind, change) {
        commit({ ...change, [kind]: { ...state[kind], calledOffAt: now() } });
        return look(kind);
    }
    const nothingOpen = () => G.text.nothingOpen(Boolean(state.preview));

    const actions = {
        '': async (message) => await look('real') || (state.on ? open('real', message) : G.text.isOff()),
        preview: async (message) => await look('preview') || open('preview', message),
        cancel: () => (state.real ? G.text.askReal() : nothingOpen()),
        'cancel real': async () => (state.real ? await callOff('real') || G.text.removed() : nothingOpen()),
        'cancel preview': async () => (state.preview ? await callOff('preview') || G.text.removed() : G.text.noPreview()),
        async on() {
            const there = await look('real') || (state.real && G.text.isTrying());
            commit({ on: true });
            return G.text.on(channelId, there);
        },
        async off() {
            const { real } = state;
            if (real && (real.calledOffAt || !real.messageId)) return G.text.off(await callOff('real', { on: false }));
            commit({ on: false });
            return G.text.off(real && G.text.stays());
        },
    };

    return {
        tick,
        /** The answer to the command. Only for the owner: bot.js checks that. Never throws. */
        async command(argText, message) {
            const words = argText.trim().toLowerCase().replace(/\s+/g, ' ');
            if (!Object.hasOwn(actions, words)) return G.text.usage(state.on);             // a typo must not post the real one
            try { return await inTurn(() => actions[words](message)); }
            catch (e) {
                console.error(`❌ Game night poll: ${e.message}`);
                return G.text.failed(e.message);
            }
        },
    };
}

module.exports = { createGameNight };
