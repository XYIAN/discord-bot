'use strict';

// ── The board of a picture vote ─────────────────────────────────────────────
// All pictures of a vote in ONE picture, two in a row. Two pictures side by side in
// a post are whole on a computer, but a phone cuts an eighth off the left and the
// right of each. A single picture is shown whole on both.
//
// `layout()` is pure and says what goes where. `makeBoard()` has the picture drawn by
// lib/vote-board-draw.js, in a process of its own:
//   - the bot goes on working meanwhile, and its memory is free again afterwards
//   - a picture made to break or to fill up the library that reads it cannot take the bot with it
//   - whatever takes too long is really over
//
// It is WebP: see-through like PNG, but about a sixth of the size. Every Discord app
// shows it, because Discord turns the pictures in its posts into WebP itself.

const path = require('path');
const { execFile } = require('child_process');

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
/** All the drawing process gets from the environment. It has no business with the token of the bot. */
const ENVIRONMENT = ['PATH', 'LD_LIBRARY_PATH', 'HOME', 'TMPDIR', 'TEMP', 'SystemRoot'];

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

/** What the drawing process says went wrong, in a few words. */
function reasonOf(error, said, ms) {
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'it comes out too large';
    if (error.killed) return `it took longer than ${ms / 1000} seconds`;
    if (error.signal) return `the program that draws it stopped (${error.signal})`;
    return String(said).trim().split('\n').at(-1).slice(0, 200) || 'the program that draws it did not start';
}

const drawApart = ({ pictures, hasTile, maxBytes, ms, script }) => new Promise((done, failed) => {
    const env = Object.fromEntries(ENVIRONMENT.filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
    const task = JSON.stringify({ sizes: pictures.map((p) => p.length), tile: hasTile, maxBytes });
    const child = execFile(process.execPath, [script, task], { encoding: 'buffer', env, timeout: ms, killSignal: 'SIGKILL', maxBuffer: maxBytes, windowsHide: true }, (error, board, said) => {
        if (error) failed(new Error(reasonOf(error, said, ms)));
        else done(board);
    });
    if (!child.stdin) return;                                                   // it could not even start, and the callback hears that
    child.stdin.on('error', () => {});                                          // it ended before it had read everything, and it says why itself
    for (const picture of pictures) child.stdin.write(picture);
    child.stdin.end();
});

/** One at a time: six large pictures need a good part of what the server has. */
let turn = Promise.resolve();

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
    const run = turn.then(() => drawApart({ pictures: tile ? [...pictures, tile] : pictures, hasTile: Boolean(tile), maxBytes: most, ms, script }));
    turn = run.catch(() => {});
    return run;
}

module.exports = { LIMITS, layout, makeBoard };
