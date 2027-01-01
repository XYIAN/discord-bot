'use strict';

// ── My 2026: the Discord half ───────────────────────────────────────────────
// bot.js routes every button that starts with `yr:` here. A button works by its id alone, so it still works after a restart.
//
// THE NUMBERS. achievements.json has one total for everything, and it goes on growing, so 2026 cannot be read from it. The first start
// reads the history of the server once (some minutes, as for `!achievements rebuild`) and saves for each member only what is on their
// card, in data/year-cards.json. Until then the button says that it is still counting.
//
// NO PRIVATE MESSAGE WITHOUT A TAP. And none of the answers pings anybody.

const path = require('path');
const A = require('./achievements');
const Y = require('./year-card');
const M = require('./my-year');
const apart = require('./draw-apart');
const { createRankCards, LIMITS, fetchAvatar } = require('./rank-card');
const { whisper, FAILED } = require('./app-commands');

const DRAW = path.join(__dirname, 'year-card-draw.js');
/** The picture, as WebP. `avatar`: its bytes, or null. Throws with a reason in plain words. */
const drawYearCard = (card, avatar, { ms }) => apart.drawApart({ script: DRAW, task: { card, avatar: avatar ? avatar.length : 0, maxBytes: LIMITS.bytes }, inputs: avatar ? [avatar] : [], maxBytes: LIMITS.bytes, ms });

/** Discord understood and refused, so nothing happened. After any other error that is not known. */
const isNo = (e) => e.status >= 400 && e.status < 500;

/** From the events of all time: what is on the card of everybody who was active in 2026. */
function countYear(events, tracks, isOut) {
    const before = events.filter((e) => e.ts < M.UNTIL), iso = new Date(M.UNTIL).toISOString();
    const all = Y.numbersOf(A.rebuild(null, tracks, before.filter((e) => e.ts >= M.SINCE), iso), A.rebuild(null, tracks, before, iso), M.YEAR);
    return Object.fromEntries(Object.keys(all).filter((id) => (all[id].chat || all[id].ai) && !isOut(id)).map((id) => [id, Y.shownOf(all, id)]));
}

/**
 * @param {object} deps
 * @param {object|null} deps.state                      as loaded: { year, counted, members: { [id]: [{ label, number }] } }
 * @param {(state: object) => boolean} deps.save        false when the write failed
 * @param {() => Promise<{events: object[], skipped: string[]}>} deps.history   everything ever written, from lib/history.js
 * @param {object} deps.tracks
 * @param {(line: string) => void} deps.tell          for #debug-logs: counted, could not count (once), deleted. Without it: the log
 * @param {(userId: string) => boolean} deps.isOut      somebody who asked to be forgotten
 */
function createMyYear({ state: saved, save, history, tracks, isOut, draw = drawYearCard, loadAvatar = fetchAvatar, now = Date.now, later = (fn, ms) => setTimeout(fn, ms).unref(), log = console.log, tell = log }) {
    let state = saved && saved.year === M.YEAR && saved.members ? saved : null;
    /** Memory follows the disk: when the write fails, nothing has happened. */
    function replace(next) {
        if (!save(next)) return false;
        state = next;
        return true;
    }
    const isOver = () => now() >= M.END;

    // ── The numbers ─────────────────────────────────────────────────────────

    let counting = null, failed = false;
    async function count() {
        try {
            const { events, skipped } = await history(), members = countYear(events, tracks, isOut);
            if (!Object.keys(members).length) throw new Error('nobody was found');
            if (!replace({ year: M.YEAR, counted: new Date(now()).toISOString(), members })) throw new Error('could not save data/year-cards.json');
            tell(`🎆 My ${M.YEAR}: counted, ${Object.keys(members).length} members have a card${skipped.length ? `. Not read: ${skipped.join(', ')}` : ''}`);
        } catch (e) {
            (failed ? log : tell)(`⚠️ My ${M.YEAR}: could not count, next try in ${M.AGAIN_MS / 60000} minutes: ${e.message}`);
            failed = true;
            later(start, M.AGAIN_MS);
        }
    }
    /** Once at the end of January: who was how active in 2026 is nobody's business after that. */
    function putAway() {
        if (!isOver()) return later(putAway, M.LOOK_MS);
        if (!state || Object.keys(state.members).length) {
            if (replace({ year: M.YEAR, members: {} })) tell(`🎆 My ${M.YEAR}: the numbers are deleted`);
            else later(putAway, M.LOOK_MS);
        }
    }
    async function start() {
        if (isOver() || state) return;
        counting ||= count().finally(() => { counting = null; });
        await counting;
    }

    // ── The answers ─────────────────────────────────────────────────────────

    const cards = createRankCards({ draw, loadAvatar, now, limits: { ...LIMITS, ms: M.DRAW_MS }, title: `My ${M.YEAR}` });
    const tapped = new Map(), copied = new Map();                              // who, and when
    /** True when this member did it less than `ms` ago. Otherwise it is noted now. */
    function tooSoon(list, id, ms) {
        for (const [who, at] of list) { if (now() - at < ms) break; list.delete(who); }       // they are in the order they came
        if (list.has(id)) return true;
        list.set(id, now());
        return false;
    }

    /** The message for this member: words and card, or only words when there is no picture. Null when there is nothing about them. */
    async function cardFor({ user, member }) {
        const stats = !isOut(user.id) && Object.hasOwn(state.members, user.id) ? state.members[user.id] : null;
        if (!stats) return null;
        const shown = member?.displayAvatarURL ? member : user, name = member?.displayName || user.displayName || user.username, content = Y.dmText({ name, stats }, M.YEAR);
        try {
            const picture = await cards.get(user.id, { year: M.YEAR, name: name.slice(0, 100), stats }, shown.displayAvatarURL({ extension: 'webp', forceStatic: true, size: 512 }));
            if (isOut(user.id)) return null;                                   // it can have been typed meanwhile
            return { content, files: [{ attachment: picture, name: M.FILE }] };
        } catch (e) {
            log(`⚠️ My ${M.YEAR}: no picture, so only the words: ${e.message}`);
            return { content };
        }
    }
    const NO_PINGS = { parse: [] };
    /** Posts it with `post`. When Discord clearly refuses the picture: the words alone. */
    async function put(post, payload) {
        try { return await post(payload); } catch (e) {
            if (!payload.files || !isNo(e) || e.code === 50007) throw e;
            const { files, ...words } = payload;
            log(`⚠️ My ${M.YEAR}: Discord refused the picture, so only the words: ${e.message}`);
            return post(words);
        }
    }

    const press = {
        async card(i) {
            if (tooSoon(tapped, i.user.id, M.REST_MS)) return i.reply(whisper(M.text.slower()));
            await i.deferReply(whisper({}));
            const payload = await cardFor(i);
            return put((p) => i.editReply({ allowedMentions: NO_PINGS, ...p }), payload ? { ...payload, components: [M.copyRow()] } : { content: M.text.none() });
        },
        async copy(i) {
            if (tooSoon(copied, i.user.id, M.COPY_MS)) return i.reply(whisper(M.text.copyThere()));
            await i.deferReply(whisper({}));
            const answer = (content) => i.editReply({ content, allowedMentions: NO_PINGS });
            const payload = await cardFor(i);
            if (!payload) return answer(M.text.none());
            try {
                // With a nonce Discord gives back the message that is there, when discord.js tries a second time.
                await put((p) => i.user.send({ ...p, allowedMentions: NO_PINGS, nonce: `yr-${i.id}`, enforceNonce: true }), payload);
            } catch (e) {
                if (!isNo(e)) return answer(M.text.copyUnsure());
                copied.delete(i.user.id);
                return answer(e.code === 50007 ? M.text.copyClosed() : FAILED);
            }
            return answer(M.text.copySent());
        },
    };

    async function interaction(i) {
        const [, what, year] = i.customId.split(':');
        try {
            if (isOver() || year !== String(M.YEAR) || !Object.hasOwn(press, what)) return await i.reply(whisper(M.text.over()));
            if (!state) return await i.reply(whisper(M.text.counting()));
            await press[what](i);
        } catch (e) {
            console.error(`❌ My ${M.YEAR}, button "${what}": ${e.message}`);
            tapped.delete(i.user.id);
            await (i.deferred || i.replied ? i.followUp(whisper(FAILED)) : i.reply(whisper(FAILED))).catch(() => null);
        }
    }

    return {
        interaction, replace,
        start: () => { putAway(); return start(); },
        state: () => state || { members: {} },
        /** For `!forget`: what is only in memory, by id. */
        memory: [cards.kept, tapped, copied],
    };
}

module.exports = { createMyYear, drawYearCard, countYear };
