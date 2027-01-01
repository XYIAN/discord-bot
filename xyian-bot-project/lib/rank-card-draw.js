'use strict';

// ── The rank card: the drawing ──────────────────────────────────────────────
// lib/rank-card.js starts this file as a process of its own: the avatar comes in through stdin, the finished card goes out
// through stdout, and what went wrong through stderr. Never load it in the bot. An avatar can be made to break the library
// that reads it, or to eat its memory, and then only this process ends.
//
// The letters and everything else that is not about ranks are in lib/card-kit.js.

const { LAYOUT: L, RANKS } = require('./rank-card');
const { library, drawable, widthOf, LETTERS, WHITE, SOFT, no, dot, put, inCircle, pen, run, ...kit } = require('./card-kit');

const rgb = (color) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
/** The size a name gets on this card. */
const fitName = (name, { width = L.name.width, size = L.name.size, least = L.name.least } = {}, font = LETTERS.bold) => kit.fitName(name, { width, size, least }, font);

function draw(sharp) {
    const { load: picture, write, face, finish } = pen(sharp), load = (name) => picture(`rank-card/${name}`);
    /** A large number and small words after it. Both get smaller together when there is no room. */
    async function pair(card, [large, small], x, y, room, size, smaller, colors) {
        const gap = large && small ? size * .22 : 0, need = widthOf(large, LETTERS.bold, size) + gap + widthOf(small, LETTERS.plain, smaller), scale = Math.min(1, room / need);
        const wide = large ? await write(card, large, LETTERS.bold, size * scale, x, y, colors) : 0;
        if (small) await write(card, small, LETTERS.plain, smaller * scale, x + wide + gap * scale, y, [SOFT, SOFT]);
    }

    return async function drawCard(what, avatar, maxBytes) {
        const rank = RANKS[what.rank];
        if (!rank) throw no(`there is no card for the rank ${what.rank}`);
        const light = rgb(rank.light), numbers = [WHITE, light], card = await load(`back-${rank.key}.webp`);
        if (avatar) put(card, await face(avatar, 2 * L.avatar.r), L.avatar.x - L.avatar.r, L.avatar.y - L.avatar.r, inCircle(L.avatar.r, L.avatar.r, L.avatar.r));
        put(card, await load(`ring-${rank.key}.webp`));
        if (what.month) put(card, await load('month.webp'));

        const { bar } = L, half = bar.height / 2;
        if (what.part > 0) {
            const wide = Math.max(bar.height, Math.round(bar.width * what.part)), round = inCircle(wide - half, half, half);
            put(card, await load(`bar-${rank.key}.webp`), bar.x, bar.y, (x, y) => (x >= wide ? 0 : x < wide - half ? 1 : round(x, y)));
            // A light where it ends, so that one sees at once how far it is.
            if (wide < bar.width) for (let y = -26; y <= 26; y++) for (let x = -26; x <= 26; x++) {
                const a = Math.max(0, 1 - Math.hypot(x, y) / 26) ** 2 * .85;
                if (a > 0) dot(card.data, ((bar.y + Math.floor(half) + y) * card.width + bar.x + wide - Math.floor(half) + x) * 4, 255, 255, 255, a);
            }
        }

        const name = drawable(what.name), x = L.right.x;
        if (name) { const { text, size } = fitName(name); await write(card, text, LETTERS.bold, size, x, L.name.y, [WHITE, [226, 234, 255]]); }
        await pair(card, what.points, x, L.points.y, L.right.width, L.points.size, L.points.small, numbers);
        await write(card, what.next, LETTERS.plain, Math.min(L.next.size, L.next.size * L.right.width / widthOf(what.next, LETTERS.plain, L.next.size)), x, L.next.y, [SOFT, SOFT]);
        for (const field of ['badges', 'place']) await pair(card, what[field], L[field].x + L.value.x, L[field].y + L.value.y, L[field].width - 2 * L.value.x, L.value.size, L.value.small, numbers);

        return finish(card, maxBytes);
    };
}

module.exports = { library, drawable, fitName, widthOf, LETTERS };

if (require.main === module) run(draw);
