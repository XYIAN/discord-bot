'use strict';

// ── The rank card: the drawing ──────────────────────────────────────────────
// lib/rank-card.js starts this file as a process of its own: the avatar comes in through stdin, the finished card goes out
// through stdout, and what went wrong through stderr. Never load it in the bot. An avatar can be made to break the library
// that reads it, or to eat its memory, and then only this process ends.
//
// NO FONT IS USED HERE, because the server may not have one, and then every letter is a box. The letters are cut out of
// assets/rank-card/letters-*.png. library() forbids the two ways to a font: the text of the library, and SVG.

const fs = require('fs');
const path = require('path');
const { LAYOUT: L, RANKS } = require('./rank-card');

const ART = path.join(__dirname, '..', 'assets', 'rank-card');
/** We ask for 512 x 512. More than this is no avatar from Discord. */
const MOST_DOTS = 1024 * 1024;
const QUALITIES = [90, 75, 50];
const WHITE = [255, 255, 255], SOFT = [205, 217, 250], DARK = [2, 5, 18];

const no = (why) => Object.assign(new Error(why), { plain: true });
const rgb = (color) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));

function library() {
    const sharp = require('sharp');
    sharp.cache(false);
    sharp.concurrency(1);
    // Nothing is loaded but the kinds an avatar and our own pictures have. An SVG could write letters and lead to other files.
    sharp.block({ operation: ['VipsForeignLoad', 'VipsText'] });
    sharp.unblock({ operation: ['VipsForeignLoadPngBuffer', 'VipsForeignLoadJpegBuffer', 'VipsForeignLoadWebpBuffer', 'VipsForeignLoadNsgifBuffer'] });
    return sharp;
}

// ── Letters ─────────────────────────────────────────────────────────────────

const LETTERS = JSON.parse(fs.readFileSync(path.join(ART, 'letters.json'), 'utf8'));
const signsOf = ({ signs }) => signs;

/** Small capitals, which many names are written in. No standard says which letters they stand for. */
const SMALL_CAPITALS = new Map([...'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡʏᴢғ'].map((c, i) => [c, 'ABCDEFGHIJKLMNOPQRSTUVWYZF'[i]]));
/** The same letter in a plain form: 𝓚 and Ｋ are a K, ǎ is an a. '' when the sheet has nothing for it. */
function plain(sign, signs) {
    if (SMALL_CAPITALS.has(sign)) return SMALL_CAPITALS.get(sign);
    const parts = [...sign.normalize('NFKD').replace(/\p{M}/gu, '')];
    return parts.length && parts.every((c) => signs[c]) ? parts.join('') : '';
}

/**
 * A name with only the signs we have. '' when too little is left of it to be that name: half of its letters and numbers or less.
 */
function drawable(name, signs = signsOf(LETTERS.bold)) {
    const isLetter = (c) => /[\p{L}\p{N}]/u.test(c);
    let letters = 0, kept = 0, lost = false;
    const text = [...String(name).normalize('NFC')].map((c) => {
        if (/\s/u.test(c)) return ' ';
        const shown = signs[c] ? c : plain(c, signs);
        if (isLetter(c)) { letters++; if (shown) kept++; }
        if (!shown) lost = true;
        return shown;
    }).join('').replace(/ +/g, ' ').trim();
    return (letters ? kept * 2 > letters : !lost) ? text : '';
}

/** Where every sign of a text goes, in the size of the sheet: { places: [[sign, x]], width }. */
function setLine(text, font) {
    const places = [];
    let x = 0, last = '';
    for (const c of text) {
        if (c === ' ') { x += font.space; last = ''; continue; }
        x += font.pairs[last + c] || 0;
        places.push([c, x]);
        x += font.signs[c][4];
        last = c;
    }
    return { places, width: x };
}
const widthOf = (text, font, size) => setLine(text, font).width * size / font.em;

/** The size a name gets: smaller when it is long, and then its end is cut. */
function fitName(name, { width = L.name.width, size = L.name.size, least = L.name.least } = {}, font = LETTERS.bold) {
    const fits = Math.min(size, Math.floor(size * width / widthOf(name, font, size)));
    if (fits >= least) return { text: name, size: fits };
    let short = [...name];
    while (short.length && widthOf(`${short.join('').trimEnd()}…`, font, least) > width) short.pop();
    return { text: `${short.join('').trimEnd()}…`, size: least };
}

// ── Dots ────────────────────────────────────────────────────────────────────
// A picture is { data, width, height } with four bytes for each dot: red, green, blue, and how solid it is.

/** One dot of `color` over what is there, `a` from 0 to 1. */
function dot(to, at, r, g, b, a) {
    const under = to[at + 3] / 255 * (1 - a), all = a + under;
    if (all <= 0) return;
    to[at] = (r * a + to[at] * under) / all;
    to[at + 1] = (g * a + to[at + 1] * under) / all;
    to[at + 2] = (b * a + to[at + 2] * under) / all;
    to[at + 3] = all * 255;
}

/** `picture` over the card. `coverage(x, y)`: how much of each dot is taken. */
function put(card, picture, left = 0, top = 0, coverage = () => 1) {
    for (let y = 0; y < picture.height; y++) {
        for (let x = 0; x < picture.width; x++) {
            const from = (y * picture.width + x) * 4, solid = picture.data[from + 3];
            if (!solid) continue;
            const a = solid / 255 * coverage(x, y);
            if (a > 0) dot(card.data, ((top + y) * card.width + left + x) * 4, picture.data[from], picture.data[from + 1], picture.data[from + 2], a);
        }
    }
}
/** Inside a circle. Half a dot at the line makes it smooth. */
const inCircle = (cx, cy, r) => (x, y) => Math.min(1, Math.max(0, r + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy)));

function draw(sharp) {
    const load = async (name) => {
        const { data, info } = await sharp(fs.readFileSync(path.join(ART, name))).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        return { data, width: info.width, height: info.height };
    };
    const sheets = {};
    const sheet = async (font) => sheets[font.file] || (sheets[font.file] = await sharp(fs.readFileSync(path.join(ART, font.file))).extractChannel(0).raw().toBuffer({ resolveWithObject: true }).then(({ data, info }) => ({ data, width: info.width })));

    /** Writes `text` with its first sign at x, standing on the line y. `from` and `to`: its color at the top and at the bottom. Returns how wide it is. */
    async function write(card, text, font, size, x, y, [from, to]) {
        const { places, width } = setLine(text, font);
        if (!places.length) return 0;
        const from2 = await sheet(font), pad = 24, w = Math.ceil(width) + 2 * pad, h = font.up + font.down, line = Buffer.alloc(w * h);
        for (const [c, at] of places) {
            const [left, top, wide, before] = font.signs[c], x0 = Math.round(at) - before + pad;
            for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < wide; xx++) {
                const on = from2.data[(top + yy) * from2.width + left + xx], here = yy * w + x0 + xx;
                if (x0 + xx >= 0 && x0 + xx < w && on > line[here]) line[here] = on;
            }
        }
        const scale = size / font.em, wide = Math.round(w * scale), high = Math.round(h * scale), one = { raw: { width: wide, height: high, channels: 1 } };
        const letters = await sharp(line, { raw: { width: w, height: h, channels: 1 } }).resize(wide, high, { fit: 'fill' }).toColourspace('b-w').raw().toBuffer();
        const shadow = await sharp(letters, one).blur(Math.max(1, size / 18)).toColourspace('b-w').raw().toBuffer();
        const left = Math.round(x - pad * scale), top = Math.round(y - font.up * scale), low = Math.round(size / 22), cap = font.cap * scale;
        const each = (mask, down, colorAt, strength) => {
            for (let yy = 0; yy < high; yy++) {
                const ty = top + yy + down, color = colorAt(yy);
                if (ty < 0 || ty >= card.height) continue;
                for (let xx = 0; xx < wide; xx++) {
                    const a = mask[yy * wide + xx] / 255 * strength;
                    if (a > 0 && left + xx >= 0 && left + xx < card.width) dot(card.data, (ty * card.width + left + xx) * 4, ...color, Math.min(1, a));
                }
            }
        };
        each(shadow, low, () => DARK, 1.5);
        each(letters, 0, (yy) => { const part = Math.min(1, Math.max(0, (top + yy - (y - cap)) / cap)); return from.map((v, k) => v + (to[k] - v) * part); }, 1);
        return width * scale;
    }
    /** A large number and small words after it. Both get smaller together when there is no room. */
    async function pair(card, [large, small], x, y, room, size, smaller, colors) {
        const gap = large && small ? size * .22 : 0, need = widthOf(large, LETTERS.bold, size) + gap + widthOf(small, LETTERS.plain, smaller), scale = Math.min(1, room / need);
        const wide = large ? await write(card, large, LETTERS.bold, size * scale, x, y, colors) : 0;
        if (small) await write(card, small, LETTERS.plain, smaller * scale, x + wide + gap * scale, y, [SOFT, SOFT]);
    }

    /** The dots of the avatar in the size it gets. */
    async function face(avatar) {
        const side = 2 * L.avatar.r, read = () => sharp(avatar, { limitInputPixels: MOST_DOTS, failOn: 'error' });
        const { data } = await read().resize(side, side, { fit: 'cover' }).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
            .catch((e) => { throw no(`the avatar cannot be used (${e.message.split('\n')[0]})`); });
        return { data, width: side, height: side };
    }

    return async function drawCard(what, avatar, maxBytes) {
        const rank = RANKS[what.rank];
        if (!rank) throw no(`there is no card for the rank ${what.rank}`);
        const light = rgb(rank.light), numbers = [WHITE, light], card = await load(`back-${rank.key}.webp`);
        if (avatar) put(card, await face(avatar), L.avatar.x - L.avatar.r, L.avatar.y - L.avatar.r, inCircle(L.avatar.r, L.avatar.r, L.avatar.r));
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

        for (const quality of QUALITIES) {
            const done = await sharp(card.data, { raw: { width: card.width, height: card.height, channels: 4 } }).webp({ quality, effort: 2, smartSubsample: true }).toBuffer();
            if (done.length <= maxBytes) return done;
        }
        throw no('it comes out too large');
    };
}

async function main() {
    const os = require('os');
    // The bot's own work goes first. And if the server runs out of memory, it should end this process and not the bot.
    try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* then it is only not as polite */ }
    try { require('fs').writeFileSync('/proc/self/oom_score_adj', '1000'); } catch { /* only Linux has that */ }
    const { card, avatar, maxBytes } = JSON.parse(process.argv[2]), parts = [];
    for await (const part of process.stdin) parts.push(part);
    const face = Buffer.concat(parts);
    if (face.length !== avatar) throw no('the avatar did not arrive whole');
    process.stdout.write(await draw(library())(card, avatar ? face : null, maxBytes));
}

module.exports = { library, drawable, fitName, widthOf, LETTERS };

if (require.main === module) {
    main().catch((e) => {
        process.stderr.write(e.code === 'MODULE_NOT_FOUND' ? 'the package sharp is missing' : e.plain ? e.message : `it could not be drawn: ${e.message}`.split('\n')[0]);
        process.exitCode = 1;
    });
}
