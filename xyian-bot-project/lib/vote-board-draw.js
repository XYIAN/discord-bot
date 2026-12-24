'use strict';

// ── The board of a picture vote: the drawing ────────────────────────────────
// lib/vote-board.js starts this file as a process of its own: the pictures come in
// through stdin, the finished board goes out through stdout, and what went wrong
// through stderr. Never load it in the bot. A picture can be made to break the
// library that reads it, or to eat its memory, and then only this process ends.

const { layout } = require('./vote-board');

/** 4096 x 4096. Some pictures have to be unpacked whole before the first line can be used, 4 bytes for each dot. */
const MOST_WHOLE = 4096 * 4096;
/** The others are read some lines at a time, so even a photo of 48 megapixels needs little. */
const MOST_IN_LINES = 50e6;
/** But then a line must not be endless: one of a million dots takes 2.6 GB, one of 20,000 no more than any other picture. A panorama from a phone has 16,000. */
const LONGEST_SIDE = 20_000;
/**
 * The first one that fits is taken. 90 looks like the original, and even pure noise is no more than 2.4 MB with it. The others are for
 * large pictures that leave little room in the post.
 * `effort: 0` further down packs a board in half the time, for a file a fifth larger that looks the same.
 */
const QUALITIES = [90, 75, 50];
/** Below this a dot can be seen through. */
const SOLID = 250;
const KINDS = ['png', 'jpeg', 'webp', 'gif'];

const no = (why) => Object.assign(new Error(why), { plain: true });

function library() {
    const sharp = require('sharp');
    sharp.cache(false);
    sharp.concurrency(1);
    // Only the four kinds a vote takes, whatever a file says it is: an SVG, for example, can lead to other files.
    sharp.block({ operation: ['VipsForeignLoad'] });
    sharp.unblock({ operation: ['VipsForeignLoadPngBuffer', 'VipsForeignLoadJpegBuffer', 'VipsForeignLoadWebpBuffer', 'VipsForeignLoadNsgifBuffer'] });
    return sharp;
}

/** How large a picture is when it stands upright, and which way up it is stored. Throws when it is none for a board. */
async function look(sharp, data, name) {
    const read = async () => sharp(data, { limitInputPixels: MOST_IN_LINES }).metadata();             // async, because sharp() itself throws for an empty file
    const { format, width, height, pages = 1, orientation = 1, isProgressive } = await read()
        .catch((e) => { throw no(`${name}: ${/exceeds pixel limit/.test(e.message) ? 'it is too large' : 'it cannot be read'}`); });
    if (!KINDS.includes(format)) throw no(`${name}: it is no PNG, JPEG, WebP or GIF`);
    if (pages > 1) throw no(`${name}: it moves, and a board cannot`);
    if (Math.max(width, height) > LONGEST_SIDE) throw no(`${name}: it is too large`);
    const turned = orientation > 4;
    // The picture has to be there whole before it is turned, or when it was saved to appear blurred first and sharp later. A JPEG gets smaller while it is read.
    const whole = isProgressive || (format !== 'jpeg' && (format !== 'png' || turned));
    if (whole && width * height > MOST_WHOLE) throw no(`${name}: it is too large`);
    return turned ? { width: height, height: width } : { width, height };
}

/** The dots of a picture in the size it gets, four bytes each. */
const shrink = (sharp, data, { width, height }) => sharp(data, { limitInputPixels: MOST_IN_LINES, failOn: 'error' })
    .autoOrient().resize(width, height, { fit: 'fill' }).toColourspace('srgb').ensureAlpha().raw().toBuffer();

/** Soft corners, but only for a picture that goes all the way into its corners. One with a shape of its own stays as it is. */
function roundCorners(dots, { width, height }, radius) {
    const alpha = (x, y) => (y * width + x) * 4 + 3;
    const corners = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]];
    if (corners.some(([x, y]) => dots[alpha(x, y)] < SOLID)) return;
    const r = Math.min(radius, Math.floor(width / 2), Math.floor(height / 2));
    for (let y = 0; y < r; y++) {
        for (let x = 0; x < r; x++) {
            // How much of this dot is inside the round corner. Half a dot at the line makes it smooth.
            const inside = Math.min(1, Math.max(0, r + 0.5 - Math.hypot(r - x - 0.5, r - y - 0.5)));
            if (inside === 1) continue;
            for (const at of [alpha(x, y), alpha(width - 1 - x, y), alpha(x, height - 1 - y), alpha(width - 1 - x, height - 1 - y)]) dots[at] = Math.round(dots[at] * inside);
        }
    }
}

/**
 * The shape of a picture inside its place: { margin } see-through on every side, and { round }, how round its corners are, both as a part of
 * the shorter side. Icons with a frame often have both. 0 and 0 for a picture that fills its place.
 */
function shapeOf(dots, { width, height }) {
    const solid = (x, y) => dots[(y * width + x) * 4 + 3] >= 128, side = Math.min(width, height);
    let left = width, right = -1, top = height, bottom = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (!solid(x, y)) continue;
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            bottom = y;
        }
    }
    if (right < 0) return { margin: 0, round: 0 };
    // From each corner of what can be seen, how far it is to the picture. A round corner is 0.29 of its radius away.
    const far = [[left, top, 1, 1], [right, top, -1, 1], [left, bottom, 1, -1], [right, bottom, -1, -1]].map(([x, y, dx, dy]) => {
        let k = 0;
        while (k < side / 2 && !solid(x + k * dx, y + k * dy)) k++;
        return k;
    });
    return { margin: Math.min(left, top, width - 1 - right, height - 1 - bottom) / side, round: Math.min(...far) / (1 - Math.SQRT1_2) / side };
}
/** The tile for Other gets the shape that all the pictures have in common, or it would look larger than what people can vote for. */
function likeThe(shapes, { left, top, width, height }, radius) {
    const least = (key, most) => Math.min(most, ...shapes.map((s) => s[key]));
    const inset = Math.round(least('margin', 0.2) * Math.min(width, height)), side = Math.min(width, height) - 2 * inset;
    return { place: { left: left + inset, top: top + inset, width: width - 2 * inset, height: height - 2 * inset }, radius: Math.max(radius, Math.round(least('round', 0.25) * side)) };
}

/** One picture made of all of them, in their order, as WebP. `hasTile`: the last one is the tile for Other. */
async function draw(pictures, { hasTile, maxBytes }) {
    const sharp = library(), isTile = (i) => hasTile && i === pictures.length - 1, nameOf = (i) => (isTile(i) ? 'the tile for Other' : `picture ${i + 1}`);
    const sizes = [];
    for (const [i, data] of pictures.entries()) sizes.push(await look(sharp, data, nameOf(i)));
    const { width, height, radius, places } = layout(sizes, { hasTile });

    const board = Buffer.alloc(width * height * 4);                             // every dot see-through
    const shapes = [];
    for (const [i, own] of places.entries()) {
        const { place, radius: round } = isTile(i) ? likeThe(shapes, own, radius) : { place: own, radius };
        const dots = await shrink(sharp, pictures[i], place).catch((e) => { throw no(`${nameOf(i)}: it is broken (${e.message.split('\n')[0]})`); });
        if (hasTile) shapes.push(shapeOf(dots, place));
        roundCorners(dots, place, round);
        for (let y = 0; y < place.height; y++) dots.copy(board, ((place.top + y) * width + place.left) * 4, y * place.width * 4, (y + 1) * place.width * 4);
    }
    for (const quality of QUALITIES) {
        const done = await sharp(board, { raw: { width, height, channels: 4 } }).webp({ quality, effort: 0 }).toBuffer();
        if (done.length <= maxBytes) return done;
    }
    throw no('it comes out too large');
}

/** The pictures from stdin, one after the other without anything between them. Into one piece of memory, because together they can have 24 MB. */
async function read(sizes) {
    const all = Buffer.allocUnsafeSlow(sizes.reduce((sum, n) => sum + n, 0));
    let at = 0;
    for await (const chunk of process.stdin) at += chunk.copy(all, at);
    if (at < all.length) throw no('the pictures did not arrive whole');
    let from = 0;
    return sizes.map((n) => all.subarray(from, from += n));
}

async function main() {
    const os = require('os');
    // The bot's own work goes first. And if the server runs out of memory, it should end this process and not the bot.
    try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* then it is only not as polite */ }
    try { require('fs').writeFileSync('/proc/self/oom_score_adj', '1000'); } catch { /* only Linux has that */ }
    const { sizes, tile, maxBytes } = JSON.parse(process.argv[2]);
    process.stdout.write(await draw(await read(sizes), { hasTile: tile, maxBytes }));
}

if (require.main === module) {
    main().catch((e) => {
        process.stderr.write(e.code === 'MODULE_NOT_FOUND' ? 'the package sharp is missing' : e.plain ? e.message : `it could not be drawn: ${e.message}`.split('\n')[0]);
        process.exitCode = 1;
    });
}
