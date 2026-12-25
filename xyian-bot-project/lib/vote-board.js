'use strict';

// ── The board of a picture vote ─────────────────────────────────────────────
// All pictures of a vote in ONE picture, two in a row. Two pictures side by side in
// a post are whole on a computer, but a phone cuts an eighth off the left and the
// right of each. A single picture is shown whole on both.
//
// `layout()` is pure and says what goes where. `makeBoard()` has the picture drawn by
// lib/vote-board-draw.js, in a process of its own: lib/draw-apart.js says why.
//
// It is WebP: see-through like PNG, but about a sixth of the size. Every Discord app
// shows it, because Discord turns the pictures in its posts into WebP itself.

const path = require('path');
const { drawApart, inTurn } = require('./draw-apart');

const DRAW = path.join(__dirname, 'vote-board-draw.js');
const LIMITS = {
    min: 2, max: 6,
    width: 1400,
    height: 2100,                             // three rows of squares
    gap: 24,                                  // on a phone 6 dots, about as much as Discord leaves between two pictures
    grow: 2,                                  // a small picture gets at most this much larger
    bytes: 4 * 1024 * 1024,
    ms: 10_000,
};
/** Of the shorter side of a place. */
const CORNER = 0.045;
/** How flat a place may be made for one long strip, or how narrow: beside it, a square still gets a third of the width of a place. */
const FLATTEST = 1 / 3;

/**
 * What goes where: { width, height, radius, places: [{ left, top, width, height }] }, in the order of `sizes`.
 * All places are equally large, and every picture is in the middle of its place, whole and in its own shape.
 * @param {{ width: number, height: number }[]} sizes
 * @param {{ hasTile?: boolean }} [options]   the last one is the tile for Other, which has no say in the size and the shape of the places
 */
function layout(sizes, { hasTile = false } = {}) {
    const { gap, grow } = LIMITS;
    const rows = Math.ceil(sizes.length / 2), deciding = hasTile ? sizes.slice(0, -1) : sizes;
    // Pictures of one shape fill their places. With different ones the widest and the tallest give up equally much, but one long strip must not
    // make all the others tiny. Only strips among themselves get places as flat as they are.
    const shapes = deciding.map(({ width, height }) => height / width), flat = Math.min(...shapes), tall = Math.max(...shapes);
    const between = (low, x, high) => Math.min(high, Math.max(low, x));
    const shape = between(flat, between(FLATTEST, Math.sqrt(flat * tall), 1 / FLATTEST), tall);
    // Small pictures get small places, or they would swim in there.
    const needed = Math.max(...deciding.map(({ width, height }) => Math.max(width, height / shape) * grow));
    const widest = Math.min((LIMITS.width - 3 * gap) / 2, (LIMITS.height - (rows + 1) * gap) / rows / shape, needed);
    const wide = Math.max(1, Math.floor(widest)), high = Math.max(1, Math.round(widest * shape));
    const width = 2 * wide + 3 * gap;
    const places = sizes.map((picture, i) => {
        const scale = Math.min(wide / picture.width, high / picture.height, grow);
        const w = Math.min(wide, Math.max(1, Math.round(picture.width * scale))), h = Math.min(high, Math.max(1, Math.round(picture.height * scale)));
        const alone = i === sizes.length - 1 && i % 2 === 0;
        const left = alone ? (width - wide) / 2 : gap + (i % 2) * (wide + gap), top = gap + Math.floor(i / 2) * (high + gap);
        return { left: Math.round(left + (wide - w) / 2), top: Math.round(top + (high - h) / 2), width: w, height: h };
    });
    return { width, height: rows * (high + gap) + gap, radius: Math.round(Math.min(wide, high) * CORNER), places };
}

/**
 * The board, as a WebP. Throws with a reason in plain words when it cannot be made.
 * @param {Buffer[]} pictures      in the order of the choices
 * @param {object} [options]
 * @param {Buffer} [options.tile]  for Other, in the last place
 * @param {number} [options.maxBytes]
 * @param {number} [options.ms]
 */
async function makeBoard(pictures, { tile, maxBytes = LIMITS.bytes, ms = LIMITS.ms, script = DRAW } = {}) {
    if (pictures.length < LIMITS.min || pictures.length > LIMITS.max) throw new Error(`a board has ${LIMITS.min} to ${LIMITS.max} pictures`);
    const most = Math.min(maxBytes, LIMITS.bytes);
    if (most <= 0) throw new Error('there is no room left for it in the post');
    const all = tile ? [...pictures, tile] : pictures;
    return inTurn(() => drawApart({ script, task: { sizes: all.map((p) => p.length), tile: Boolean(tile), maxBytes: most }, inputs: all, maxBytes: most, ms }));
}

module.exports = { LIMITS, layout, makeBoard };
