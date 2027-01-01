'use strict';

// ── My 2026: the drawing ────────────────────────────────────────────────────
// lib/my-year-desk.js starts this file as a process of its own, like the rank card. Never load it in the bot: lib/draw-apart.js says why.
// The painting is our own (assets/year-card/README.md). Its frame is the upper half, and everything about the member is in it.

const { drawable, fitName, widthOf, LETTERS, WHITE, no, put, inCircle, pen, run } = require('./card-kit');

const GOLD = [255, 224, 138], CREAM = [255, 244, 208], LINE = [255, 208, 110];
const FACE = { r: 75, y: 222, edge: 5 };
/** Side by side. The first number is their best one, and it goes in the middle. */
const BOX = { wide: 300, number: 404, size: 92, label: 456, small: 36, next: 42 };
const number = (n) => Number(n).toLocaleString('en-US');

/** In two lines when it is too long for one. */
function linesOf(label, font, size, width) {
    if (widthOf(label, font, size) <= width) return [label];
    const words = label.split(' ');
    let first = words.shift();
    while (words.length > 1 && widthOf(`${first} ${words[0]}`, font, size) <= width) first += ` ${words.shift()}`;
    return [first, words.join(' ')].filter(Boolean);
}

function draw(sharp) {
    const { load, write, face, finish } = pen(sharp), { bold, plain } = LETTERS;
    const middle = (card, text, font, size, x, y, colors) => write(card, text, font, size, x - widthOf(text, font, size) / 2, y, colors);

    return async function drawCard({ year, name: theirs, stats }, avatar, maxBytes) {
        if (!stats.length) throw no('there is no number for the card');
        const card = await load(`year-card/personal-${year}.webp`), half = card.width / 2;
        await middle(card, `Your ${year} in Arch 2 Addicts`, bold, 54, half, 114, [GOLD, GOLD]);

        // The avatar and the name are in the middle together. Without one of them the other is there alone.
        const has = drawable(theirs), gap = 28, side = 2 * FACE.r, room = 880 - (avatar ? side + gap : 0);
        const { text, size } = has ? fitName(has, { width: room, size: 78, least: 50 }) : { text: '', size: 78 }, wide = text ? widthOf(text, bold, size) : 0;
        let x = half - (wide + (avatar ? side + (text ? gap : 0) : 0)) / 2;
        if (avatar) {
            const edge = FACE.r + FACE.edge, left = Math.round(x), ring = { data: Buffer.alloc(4 * (2 * edge) ** 2), width: 2 * edge, height: 2 * edge };
            for (let i = 0; i < ring.data.length; i += 4) ring.data.set([...CREAM, 255], i);
            put(card, ring, left - FACE.edge, FACE.y - edge, inCircle(edge, edge, edge));
            put(card, await face(avatar, side), left, FACE.y - FACE.r, inCircle(FACE.r, FACE.r, FACE.r));
            x += side + gap;
        }
        if (text) await write(card, text, bold, size, x, FACE.y + size * .35, [WHITE, WHITE]);

        const order = stats.length === 3 ? [1, 0, 2] : stats.map((_, i) => i), start = half - order.length * BOX.wide / 2;
        for (const [i, which] of order.entries()) {
            const { number: n, label } = stats[which], at = start + (i + .5) * BOX.wide, text2 = number(n), most = BOX.wide - 24;
            await middle(card, text2, bold, Math.min(BOX.size, BOX.size * most / widthOf(text2, bold, BOX.size)), at, BOX.number, [GOLD, GOLD]);
            for (const [k, line] of linesOf(label, plain, BOX.small, most).entries()) await middle(card, line, plain, BOX.small, at, BOX.label + k * BOX.next, [WHITE, WHITE]);
            if (i) {
                const rule = { data: Buffer.alloc(4 * 3 * 190), width: 3, height: 190 };
                for (let d = 0; d < rule.data.length; d += 4) rule.data.set([...LINE, 128], d);
                put(card, rule, Math.round(start + i * BOX.wide) - 1, 318);
            }
        }
        await write(card, 'Thank you, and a', plain, 42, 48, 628, [WHITE, WHITE]);
        await write(card, `happy ${year + 1}!`, plain, 42, 48, 682, [WHITE, WHITE]);
        return finish(card, maxBytes);
    };
}

if (require.main === module) run(draw);
