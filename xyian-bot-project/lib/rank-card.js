'use strict';

// ── The rank card ───────────────────────────────────────────────────────────
// `!rank` answers with a picture: the member's avatar in a ring, their name, their community rank, how far it is to the
// next one, their badges and their place. Each rank has a card of its own, richer with every step, and whoever is Member
// of the Month has a ribbon and a wreath on it.
//
// This file says what is on a card (`cardOf`), keeps finished ones for a short while (`createRankCards`) and has the post
// around it (`answer`). lib/rank-card-draw.js draws, in a process of its own: lib/draw-apart.js says why.
//
// The server has no fonts we can count on. So nothing is ever written with one: the letters are pictures as well, made
// once on a Mac and kept in assets/rank-card/, like all the rest of the card. How to make them again:
// scripts/make-rank-card-letters.js and scripts/make-rank-card-art.js.
//
// A card is a nice extra. When it cannot be made in time, the answer is the one there was before.

const path = require('path');
const apart = require('./draw-apart');

const DRAW = path.join(__dirname, 'rank-card-draw.js');
const BASE_RANK = 'ArchAddict';
/** Every rank of the community ladder, by the name of its role. `accent` is the color of that role, bright enough for the night. */
const RANKS = {
    'ArchAddict': { key: 'addict', accent: '#b479ff', light: '#ecdcff' },
    'Arch Tactician': { key: 'tactician', accent: '#7da2ff', light: '#e2ebff' },
    'Arch Veteran': { key: 'veteran', accent: '#37e38c', light: '#d8ffe9' },
    'Arch Warlord': { key: 'warlord', accent: '#ffc93c', light: '#fff3c4' },
    'Arch Legend': { key: 'legend', accent: '#3df2ff', light: '#eaffff' },
};
/**
 * Where everything is. A `y` of a text is the line its letters stand on. On a phone the card is about 360 wide, less than a third of
 * this, so nothing on it may be smaller than 36: that is 11 there, about the small print of a post.
 */
const LAYOUT = {
    width: 1200, height: 675, radius: 48,
    avatar: { x: 232, y: 252, r: 140 },
    medal: { x: 232, y: 420, r: 62 },
    ribbon: { x: 62, y: 524, width: 340, height: 92 },
    right: { x: 440, width: 700 },
    name: { y: 142, size: 78, least: 44, width: 676 },
    rank: { y: 230, size: 71 },
    points: { y: 318, size: 56, small: 41 },
    bar: { x: 446, y: 340, width: 686, height: 46 },
    next: { y: 447, size: 41 },
    badges: { x: 440, y: 480, width: 338, height: 136 },
    place: { x: 802, y: 480, width: 338, height: 136 },
    value: { x: 28, y: 112, size: 60, small: 41 },
};
const LIMITS = {
    ms: 4000,                                 // from the question to the picture, with everything in between. Whoever asked is waiting
    avatarMs: 1500,
    avatarBytes: 2 * 1024 * 1024,             // Discord makes them smaller than 100 KB in the size we ask for
    bytes: 2 * 1024 * 1024,
    keepMs: 5 * 60 * 1000,
    keep: 20,                                 // about 200 KB each
};
const FILE = 'rank-card.webp';
const COMPONENTS_V2 = 1 << 15;

const number = (n) => Number(n).toLocaleString('en-US');

/**
 * What is on a card, in the words that are on it.
 * @param {object} who
 * @param {string} who.name
 * @param {object} who.view        from achievements.rankView(), with what is to be hidden taken out
 * @param {object[]} [who.board]   from achievements.leaderboard(), all of it
 * @param {string} who.id
 * @param {boolean} [who.month]    holds the role of the Member of the Month now
 */
function cardOf({ id, name, view, board = [], month }) {
    const { ladder } = view.tracks.find((t) => t.ladder), role = ladder.current ? ladder.current.role : BASE_RANK;
    if (!RANKS[role]) throw new Error(`there is no card for the rank ${role}`);
    const { pts, next } = ladder, counted = board.filter((r) => r.msgs > 0), place = counted.findIndex((r) => r.userId === id) + 1;
    return {
        rank: role, name: String(name || '').slice(0, 100), month: Boolean(month),
        points: next ? [number(pts), `/ ${number(next.threshold)} points`] : [number(pts), pts === 1 ? 'point' : 'points'],
        next: next ? `${number(next.threshold - pts)} more to ${next.role}` : 'The highest rank there is!',
        part: next ? Math.max(0, Math.min(1, pts / next.threshold)) : 1,        // of the numbers beside it, not from the last rank on, or the two would not fit together
        badges: [number(view.badges.unlocked), `of ${number(view.badges.total)}`],
        place: place ? [`#${number(place)}`, `of ${number(counted.length)}`] : ['', 'none yet'],
    };
}

/** An avatar, only from Discord's own picture server, whole and not too large. Throws otherwise. */
async function fetchAvatar(address, { ms = LIMITS.avatarMs, most = LIMITS.avatarBytes } = {}) {
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.host !== 'cdn.discordapp.com') throw new Error('it is not on the picture server of Discord');
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(ms) });
    if (!response.ok || !response.body) throw new Error(`Discord answered ${response.status}`);
    const parts = [];
    let size = 0;
    for await (const part of response.body) {                                   // leaving the loop ends the download
        size += part.length;
        if (size > most) throw new Error('it is too large');
        parts.push(part);
    }
    return Buffer.concat(parts);
}

/** The picture of a card, as WebP. `avatar`: its bytes, or null for the sign of the rank in its place. Throws with a reason in plain words. */
const drawCard = (card, avatar, { ms, script = DRAW } = {}) => apart.drawApart({ script, task: { card, avatar: avatar ? avatar.length : 0, maxBytes: LIMITS.bytes }, inputs: avatar ? [avatar] : [], maxBytes: LIMITS.bytes, ms });

/**
 * The cards of the last minutes, one for each member. A card is only used again when everything on it is still the same, so nobody ever
 * sees an old number, and people who ask at the same moment wait for the same picture. The cards of the year use it too: `title` is for the log.
 */
function createRankCards({ draw = drawCard, loadAvatar = fetchAvatar, now = Date.now, limits = LIMITS, title = 'Rank card' } = {}) {
    const kept = new Map();
    let clock;
    /** Takes away what is too old, now and again when the next one is. Nobody has to ask for a card for that: the privacy page says how long they stay. */
    function tidy() {
        clearTimeout(clock);
        for (const [id, k] of kept) if (now() >= k.until) kept.delete(id);
        const [oldest] = kept.values();                                         // they are in the order they came
        if (oldest) (clock = setTimeout(tidy, oldest.until - now())).unref();
    }

    /** What `work` comes to. Throws when that is not there at `until`. */
    function before(until, work) {
        let alarm;
        const late = new Promise((_, failed) => { alarm = setTimeout(() => failed(new Error(`it took longer than ${limits.ms / 1000} seconds`)), Math.max(0, until - now())); });
        return Promise.race([work, late]).finally(() => clearTimeout(alarm));
    }

    async function make(card, avatarUrl, until) {
        // Without the avatar the card has the sign of the rank there. The next one tries again.
        const avatar = avatarUrl ? await loadAvatar(avatarUrl).catch((e) => { console.log(`🖼️ ${title}: an avatar could not be loaded: ${e.message}`); return null; }) : null;
        let face = avatar;
        const attempt = () => {
            const ms = until - now();                                           // the board of a vote can have been drawn meanwhile
            if (ms <= 0) throw new Error('others were drawn first');
            return draw(card, face, { ms });
        };
        const picture = await apart.inTurn(async () => {
            try { return await attempt(); } catch (e) {
                if (!face || now() >= until) throw e;
                face = null;                                                    // it can be what stopped the drawing
                const without = await attempt();
                console.log(`🖼️ ${title}: drawn without the avatar, because with it: ${e.message}`);
                return without;
            }
        });
        return { picture, whole: Boolean(face) || !avatarUrl };
    }

    /** The picture of this member's card. Throws when there is none at `until`: whoever asked can have waited for something else before. */
    async function get(userId, card, avatarUrl, until = now() + limits.ms) {
        const what = JSON.stringify([card, avatarUrl]);
        tidy();
        const there = kept.get(userId);
        if (there && there.what === what) return (await before(until, there.made)).picture;
        const entry = { what, until: now() + limits.keepMs, made: before(until, make(card, avatarUrl, until)) };
        const drop = () => { if (kept.get(userId) === entry) kept.delete(userId); };
        kept.delete(userId);                                                    // so that it goes to the end
        kept.set(userId, entry);
        while (kept.size > limits.keep) kept.delete(kept.keys().next().value);
        tidy();
        entry.made.then(({ whole }) => { if (!whole) drop(); }, drop);
        return (await entry.made).picture;
    }

    return { get, before, kept };
}

const fileOf = (picture) => ({ attachment: picture, name: FILE });

/**
 * The answer to `!rank`: the card, and below it only what is not on it. `lines`: those lines.
 * The picture has no description, because Discord prints "ALT" over one that has. So the first line says who this is, for everybody
 * who cannot see it. A mention, because a name can have signs in it that change how a text looks. It pings nobody.
 */
function answer(picture, card, { userId, lines }) {
    return {
        flags: COMPONENTS_V2,
        files: [fileOf(picture)],
        components: [
            { type: 12, items: [{ media: { url: `attachment://${FILE}` } }] },
            { type: 10, content: [`🏅 <@${userId}> is **${card.rank}**${card.month ? ' and **Member of the Month**' : ''}`, ...lines].filter(Boolean).join('\n') },
        ],
        allowedMentions: { parse: [] },
    };
}

module.exports = { LAYOUT, RANKS, LIMITS, FILE, BASE_RANK, cardOf, fetchAvatar, drawCard, createRankCards, fileOf, answer };
