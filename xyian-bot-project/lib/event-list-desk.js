'use strict';

// ── The game's events in Discord's event list: the Discord half ─────────────
// What belongs in the list, and every text, is in lib/event-list.js. This file asks Discord what is there, sends the
// difference, and answers `!events`.
//
// OFF until the owner types `!events on`. A lost or unreadable state file also means off.
//
// NEVER TWICE. Discord does not refuse the same event a second time, as it does with a message that has a nonce. So:
//   - Every comparison starts with reading the list. An event whose answer got lost is in it, with our code in its
//     last line, and is taken over instead of made again.
//   - discord.js repeats a request by itself when no answer came. For making an event that is switched off, see post().
//   - Two minutes after something was made it looks again, and removes what is there twice (two bots can run for a
//     moment while Railway changes from the old one to the new one).
//
// There is no listener: nothing here waits for an event from Discord, so home.only() has nothing to guard. The server
// is home.of(client), never another one.

const fs = require('fs');
const path = require('path');
const { REST, Routes } = require('discord.js');
const home = require('./home-server');
const R = require('./event-list');

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** The day turns at midnight UTC. Wait this long, so that Discord has closed what ended at that moment. */
const SETTLE_MS = 10 * MINUTE_MS;
const LOOK_AGAIN_MS = 2 * MINUTE_MS;

/** Discord's "Unknown Guild Scheduled Event" and "Cannot update a finished event": it is over or gone, so there is nothing left to do. */
const isGone = (e) => e.code === 10070 || e.code === 180000;
/** Discord read this one event and refused it. The others can still go through. After any other error none would. */
const isAboutThisOne = (e) => e.status === 400;

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {object} deps.state          as loaded: { enabledAt, clearing, comparedDay, made: { code: { id, start, cover? } } }. `id` is an
 *                                     event of ours. Nothing about a person may get in here, see NO_MEMBER_DATA in lib/forget-member.js
 * @param {(state: object) => boolean} deps.save    false when the write failed
 * @param {(text: string) => Promise<*>} deps.report   one line to #debug-logs
 * @param {() => number} [deps.now]
 * @param {Array} [deps.events]        defaults to the real calendar
 * @param {object} [deps.cfg]
 */
function createEventList({ client, state, save, report, now = Date.now, events, cfg = R.CONFIG }) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) state = {};
    state.enabledAt ||= null;
    state.clearing ||= false;
    state.comparedDay ??= null;
    if (!state.made || typeof state.made !== 'object') state.made = {};

    const mustSave = (next = state) => { if (!save(next)) throw new Error('could not save data/event-list.json'); };
    /** For the commands that make or remove something: when it cannot be saved, nothing has happened. */
    const commit = (change) => { mustSave({ ...state, ...change }); Object.assign(state, change); };
    const tell = (line) => Promise.resolve(report(line)).catch((e) => console.error(`⚠️  Event list: could not report: ${e.message}`));

    function ourServer() {
        const guild = home.of(client);
        if (!guild) throw new Error('the bot is not in its own server');
        return guild;
    }
    /** "Create Events" is enough: with it a bot can also change and remove what it made itself, and nothing else. */
    async function allowed() {
        const { members } = ourServer();
        const me = members.me || await members.fetchMe();
        return me.permissions.has('CreateEvents');
    }

    // ── Talking to Discord ──

    let withoutRepeats;
    /** Makes an event. Not with client.rest: that one sends the request again when the answer is lost, and the server has the event twice. */
    function post(route, options) {
        withoutRepeats ||= new REST({ ...client.options.rest, retries: 0 });
        return withoutRepeats.setToken(client.token).post(route, options);
    }
    const reason = 'From the game calendar (!events)';
    const route = (event) => Routes.guildScheduledEvent(ourServer().id, event.id);
    /** What is in the list now: planned and running events, of everybody. */
    const read = () => client.rest.get(Routes.guildScheduledEvents(ourServer().id), { query: new URLSearchParams({ with_user_count: 'true' }) });
    const compare = (list) => R.plan({ now: now(), list, made: state.made, botId: client.user.id, events, cfg });

    /** The picture as Discord wants it, inside the request. */
    function picture() {
        const type = /\.png$/i.test(cfg.cover) ? 'png' : 'jpeg';
        return `data:image/${type};base64,${fs.readFileSync(path.join(__dirname, '..', 'assets', cfg.cover)).toString('base64')}`;
    }
    const picturePart = () => (cfg.cover === null ? {} : { image: picture() });
    const remember = (card, event) => { state.made[card.code] = { id: event.id, start: card.start, ...(cfg.cover === null ? {} : { cover: cfg.cover }) }; };
    const forget = (id) => { for (const [code, m] of Object.entries(state.made)) if (m.id === id) delete state.made[code]; };

    // ── Doing it ──

    let first = true;       // after a start, and after `!events on`
    let trouble = null;     // the error #debug-logs was told about, until it went through
    let lookAgainAt = Infinity;

    const today = () => Math.floor((now() - SETTLE_MS) / DAY_MS);

    async function bringInLine() {
        const plan = compare(await read());
        const done = { made: [], found: [], changed: [], removed: [] }, refused = [];

        // What we know about each event now. The ones that were only found by their code are taken over: we made them, and
        // the answer got lost.
        for (const { card, event } of [...plan.keep, ...plan.change]) {
            const known = state.made[card.code];
            if (known && known.id === event.id) continue;
            state.made[card.code] = { id: event.id, start: Date.parse(event.scheduled_start_time) };
            done.found.push(card.name);
        }
        for (const { card, event } of plan.keep) remember({ ...card, start: Date.parse(event.scheduled_start_time) }, event);
        const wanted = new Set([...plan.keep, ...plan.change].map((x) => x.card.code).concat(plan.takenDown.map((c) => c.code)));
        for (const code of Object.keys(state.made)) if (!wanted.has(code)) delete state.made[code];

        const work = [
            ...plan.remove.map(({ event, copy }) => [event.name, async () => {
                await client.rest.delete(route(event), { reason }).catch((e) => { if (!isGone(e)) throw e; });
                forget(event.id);
                done.removed.push(copy ? `a second ${event.name}` : event.name);
            }]),
            ...plan.change.map(({ card, event, fields }) => [card.name, async () => {
                try {
                    await client.rest.patch(route(event), { body: { ...R.bodyWith(card, fields), ...(fields.includes('cover') ? picturePart() : {}) }, reason });
                } catch (e) {
                    if (isGone(e)) return;                       // it ended or was removed a moment ago: the next comparison sees that
                    throw e;
                }
                remember(card, event);
                done.changed.push(card.name);
            }]),
            ...plan.make.map((card) => [card.name, async () => {
                const event = await post(Routes.guildScheduledEvents(ourServer().id), { body: { ...R.newBody(card), ...picturePart() }, reason });
                lookAgainAt = now() + LOOK_AGAIN_MS;
                remember(card, event);
                done.made.push(card.name);
            }]),
        ];
        if (work.length && !await allowed()) throw new Error('my role needs the right "Create Events" (Server Settings, Roles)');
        try {
            for (const [name, step] of work) {
                if (!state.enabledAt) break;                     // `!events off` came in between
                try { await step(); } catch (e) { if (!isAboutThisOne(e)) throw e; refused.push({ name, why: e.message.replace(/\s+/g, ' ') }); }
                mustSave();
            }
        } finally {
            const line = R.text.done(done);
            if (line) await tell(line);
        }
        if (!state.enabledAt) return;
        if (refused.length) throw Object.assign(new Error(R.text.refused(refused)), { refused: true });
        if (plan.noRoom.length) await tell(R.text.noRoom(plan.noRoom));
        state.comparedDay = today();
        mustSave();
    }

    async function clear() {
        const own = R.ownEvents({ list: await read(), made: state.made, botId: client.user.id, now: now() });
        for (const event of own) {
            await client.rest.delete(route(event), { reason }).catch((e) => { if (!isGone(e)) throw e; });
        }
        state.made = {};
        state.clearing = false;
        trouble = null;
        mustSave();
        await tell(R.text.cleared(own.length));
    }

    async function step() {
        if (state.clearing) return clear();
        if (!state.enabledAt || !(first || state.comparedDay !== today() || now() >= lookAgainAt)) return undefined;
        lookAgainAt = Infinity;
        await bringInLine();
        first = false;
        if (trouble && state.enabledAt) await tell(R.text.fine());
        trouble = null;
        return undefined;
    }

    // Commands that read the list and the timer take turns.
    let turn = Promise.resolve();
    const inTurn = (fn) => { const run = turn.then(fn); turn = run.catch(() => {}); return run; };

    let failures = 0;
    let retryAt = 0;

    /** Call often: it costs nothing unless something is due. Never throws. After an error it waits 5 minutes, then longer, up to an hour. */
    const tick = () => inTurn(async () => {
        if (now() < retryAt) return;
        try {
            await step();
            failures = 0;
        } catch (e) {
            first = true;
            retryAt = now() + Math.min(60, 5 * 2 ** failures++) * MINUTE_MS;
            console.error(`❌ Event list failed (will retry): ${e.message}`);
            if (!state.enabledAt && !state.clearing) return;     // turned off in the meantime: nothing is retried
            // Once, and again when Discord refuses another event than the one we told about.
            if (failures > 1 && !(e.refused && e.message !== trouble)) return;
            trouble = e.message;
            await tell(R.text.failed(e.message));
        }
    });
    /** Start at once, without making the answer to a command wait for it. */
    const startNow = () => { first = true; retryAt = 0; failures = 0; tick(); };

    // ── Commands ──

    /** How often `off` or `off clear` was typed. An `on` that was typed before one of them changes nothing any more. */
    let stops = 0;

    const actions = {
        '': () => inTurn(async () => {
            const [list, may] = [await read(), await allowed()];
            return R.text.status({ list, made: state.made, botId: client.user.id, now: now(), enabledAt: state.enabledAt, clearing: state.clearing, allowed: may });
        }),
        preview: (number) => inTurn(async () => {
            const plan = compare(await read());
            if (number === undefined) return R.text.preview(plan, { enabledAt: state.enabledAt, allowed: await allowed() });
            const cards = R.numbered(plan), card = cards[number - 1];
            return card ? R.text.card(card) : R.text.noSuchNumber(cards.length);
        }),
        on: () => {
            const before = stops;
            return inTurn(async () => {
                if (!await allowed()) return R.text.noRight();
                const list = await read();
                // All of that can take long, and the last word counts. From here to the save nothing waits any more.
                if (stops !== before) return R.text.overtaken();
                // Typed again it also brings back what somebody removed by hand: forget what is not in the list.
                const made = Object.fromEntries(Object.entries(state.made).filter(([, m]) => list.some((e) => e.id === m.id)));
                commit({ made, enabledAt: state.enabledAt || now(), clearing: false });
                const answer = R.text.on(compare(list));
                startNow();
                return answer;
            });
        },
        // Not in turn: these two stop a comparison that is still sending, and an `on` that is still waiting.
        off: () => {
            stops++;
            trouble = null;
            state.enabledAt = null;
            mustSave();
            return state.clearing ? R.text.clearing() : R.text.off();
        },
        clear: () => {
            stops++;
            commit({ enabledAt: null, clearing: true });
            startNow();
            return R.text.clearing();
        },
    };

    /** The words after `!events` → what to do, or null. Strict, because `!events of clear` must not do anything. */
    function actionOf(argText) {
        const words = argText.trim().toLowerCase().replace(/\s+/g, ' ');
        const one = /^preview (\d{1,3})$/.exec(words);
        if (one) return () => actions.preview(Number(one[1]));
        const known = { '': actions[''], preview: () => actions.preview(), on: actions.on, off: actions.off, 'off clear': actions.clear };
        return Object.hasOwn(known, words) ? known[words] : null;
    }

    return {
        tick,
        isOn: () => Boolean(state.enabledAt),
        /** Resolves when nothing is being done any more. For tests. */
        idle: async () => { let seen; do { seen = turn; await seen; } while (seen !== turn); },
        /** The answer to `!events <argText>`. The caller checks that it is the owner. Never throws. */
        async command(argText) {
            const action = actionOf(argText);
            if (!action) return R.text.usage();
            try {
                return await action();
            } catch (e) {
                console.error(`❌ !events ${argText} failed: ${e.message}`);
                return `❌ That did not work: ${e.message}. \`!events\` shows what is in the list.`;
            }
        },
    };
}

module.exports = { createEventList, SETTLE_MS, LOOK_AGAIN_MS };
