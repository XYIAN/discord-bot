'use strict';

// ── What the drawn cards share ──────────────────────────────────────────────
// For the rank card (lib/rank-card-draw.js) and the year card (lib/year-card-draw.js): letters, dots, an avatar, and the process
// around a drawing. Only for those two, which are processes of their own. Never load it in the bot: lib/draw-apart.js says why.
//
// NO FONT IS USED HERE, because the server may not have one, and then every letter is a box. The letters are cut out of
// assets/rank-card/letters-*.png. library() forbids the two ways to a font: the text of the library, and SVG.

const fs = require('fs');
const path = require('path');

const ASSETS = path.join(__dirname, '..', 'assets'), ART = path.join(ASSETS, 'rank-card');
/** We ask for 512 x 512. More than this is no avatar from Discord. */
const MOST_DOTS = 1024 * 1024;
const QUALITIES = [90, 75, 50];
const WHITE = [255, 255, 255], SOFT = [205, 217, 250], DARK = [2, 5, 18];

const no = (why) => Object.assign(new Error(why), { plain: true });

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
function fitName(name, { width, size, least }, font = LETTERS.bold) {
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

/** What a drawing needs from the library: our pictures, writing, an avatar, and the finished file. */
function pen(sharp) {
    /** One of our own pictures, by its name in assets/. */
    const load = async (name) => {
        const { data, info } = await sharp(fs.readFileSync(path.join(ASSETS, name))).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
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

    /** The dots of the avatar in the size it gets. */
    async function face(avatar, side) {
        const read = () => sharp(avatar, { limitInputPixels: MOST_DOTS, failOn: 'error' });
        const { data } = await read().resize(side, side, { fit: 'cover' }).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
            .catch((e) => { throw no(`the avatar cannot be used (${e.message.split('\n')[0]})`); });
        return { data, width: side, height: side };
    }

    /** The card as WebP, in the best quality that fits. */
    async function finish(card, maxBytes) {
        for (const quality of QUALITIES) {
            const done = await sharp(card.data, { raw: { width: card.width, height: card.height, channels: 4 } }).webp({ quality, effort: 2, smartSubsample: true }).toBuffer();
            if (done.length <= maxBytes) return done;
        }
        throw no('it comes out too large');
    }

    return { load, write, face, finish };
}

/** The whole life of a drawing process: the card as its argument, the avatar through stdin, the picture out through stdout, a reason through stderr. */
async function drawOne(draw) {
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

function run(draw) {
    drawOne(draw).catch((e) => {
        process.stderr.write(e.code === 'MODULE_NOT_FOUND' ? 'the package sharp is missing' : e.plain ? e.message : `it could not be drawn: ${e.message}`.split('\n')[0]);
        process.exitCode = 1;
    });
}

module.exports = { library, drawable, fitName, widthOf, LETTERS, WHITE, SOFT, no, dot, put, inCircle, pen, run };
