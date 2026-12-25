#!/usr/bin/env node
'use strict';

// Make the letters of the rank card: assets/rank-card/letters-*.webp and letters.json.
//
//   node xyian-bot-project/scripts/make-rank-card-letters.js <folder of the package @fontsource/montserrat>
//
// The server has no fonts we can count on, so nothing on the card is written there. Every sign a card can need is
// drawn once, here, with headless Chrome, and lib/rank-card-draw.js puts the signs side by side. Run this again only
// for more signs or another size. The package is not among those of the bot: any copy of it will do.
// Montserrat is under the SIL Open Font License, and its text is kept beside the pictures (OFL.txt).

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { open, shoot, dataUrl } = require('./rank-card-chrome');

const OUT = path.join(__dirname, '..', 'assets', 'rank-card');
/** The size the signs are drawn in. The largest text on a card is a little smaller, so they only ever get smaller. */
const EM = 96;
/** Above and below the line the signs stand on: enough for a capital with two marks, and for the tail of a "g". */
const UP = 116, DOWN = 36;
const WIDE = 2048, GAP = 6;

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i));
const ASCII = range(0x21, 0x7e);
const PUNCTUATION = [...'–—‘’‚“”„•…‹›€™'];
/** What a name can have: Western and Central Europe, Vietnamese, Russian and its neighbors. */
const NAMES = [...ASCII, ...range(0xa1, 0xac), ...range(0xae, 0x17f), ...'ƠơƯư', ...'ȘșȚț', ...range(0x1ea0, 0x1ef9), ...range(0x401, 0x40c), ...range(0x40e, 0x44f), ...range(0x451, 0x45c), ...'ўџҐґ', ...PUNCTUATION];
const WEIGHTS = [
    { name: 'bold', weight: 800, parts: ['latin', 'latin-ext', 'vietnamese', 'cyrillic', 'cyrillic-ext'], signs: NAMES },
    { name: 'plain', weight: 600, parts: ['latin'], signs: ASCII },
];
/** Two signs closer together, as in "AV" or "To". Between plain letters and numbers: an accent changes nothing about it. */
const CLOSE = [...range(0x41, 0x5a), ...range(0x61, 0x7a), ...range(0x30, 0x39), ...".,'-/#"];

/** Runs in Chrome. Puts what it measured into the page, and draws the sheet when it is told where every sign goes. */
function inChrome({ em, up, down, signs, close, places, wide, high }) {
    const font = `${em}px "sheet"`, canvas = document.createElement('canvas'), x = canvas.getContext('2d');
    const measure = (text, other = '') => { x.font = `${font}${other}`; x.fontKerning = 'normal'; return x.measureText(text); };
    if (places) {
        canvas.width = wide; canvas.height = high; document.body.append(canvas);
        measure('x'); x.fillStyle = '#fff';
        for (const [sign, left, top, before] of places) x.fillText(sign, left + before, top + up);
        return;
    }
    // A sign the font does not have comes from the font after it, and then it is as wide as over there.
    const there = signs.filter((s) => measure(s, ', monospace').width === measure(s, ', serif').width || measure(s, ', monospace').width === measure(s, ', cursive').width);
    const letters = there.map((s) => { const m = measure(s); return [s, m.width, Math.ceil(m.actualBoundingBoxLeft) + 1, Math.ceil(m.actualBoundingBoxRight) + 1, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent]; });
    const pairs = [];
    for (const a of close) for (const b of close) { const k = measure(a + b).width - measure(a).width - measure(b).width; if (Math.abs(k) >= 0.5) pairs.push([a + b, Math.round(k * 10) / 10]); }
    const tall = letters.filter((l) => l[4] > up || l[5] > down).map((l) => l[0]);
    document.body.textContent = JSON.stringify({ letters, pairs, tall, space: measure(' ').width, cap: measure('H').actualBoundingBoxAscent });
}

async function main() {
    const from = process.argv[2];
    if (!from || !fs.existsSync(path.join(from, 'files'))) throw new Error('Where is @fontsource/montserrat? Give its folder.');
    fs.mkdirSync(OUT, { recursive: true });
    const sheets = {};
    for (const { name, weight, parts, signs } of WEIGHTS) {
        const css = parts.map((p) => {
            const range = fs.readFileSync(path.join(from, `${weight}.css`), 'utf8').split('/*').find((block) => block.startsWith(` montserrat-${p}-${weight}-normal `)).match(/unicode-range: ([^;]+);/)[1];
            return `@font-face{font-family:"sheet";src:url(${dataUrl(path.join(from, 'files', `montserrat-${p}-${weight}-normal.woff2`))});unicode-range:${range}}`;
        }).join('');
        const page = (task) => `<!doctype html><meta charset="utf-8"><style>${css}*{margin:0}canvas{display:block}</style><body><script>
            const task = ${JSON.stringify(task)};
            Promise.all([...document.fonts].map((f) => f.load())).then(() => (${inChrome})(task));</script>`;
        const base = { em: EM, up: UP, down: DOWN, signs: [...new Set(signs)], close: CLOSE };
        const { letters, pairs, tall, space, cap } = JSON.parse(open(page(base)));
        if (tall.length) throw new Error(`Too tall for the sheet: ${tall.join(' ')}`);
        const missing = base.signs.filter((s) => !letters.some((l) => l[0] === s));
        console.log(`${name}: ${letters.length} signs, ${pairs.length} pairs${missing.length ? `, not in the font: ${missing.join(' ')}` : ''}`);

        let left = 0, top = 0;
        const signsOf = {}, places = [];
        for (const [sign, width, before, after] of letters) {
            if (left + before + after > WIDE) { left = 0; top += UP + DOWN; }
            signsOf[sign] = [left, top, before + after, before, Math.round(width * 10) / 10];
            places.push([sign, left, top, before]);
            left += before + after + GAP;
        }
        const high = top + UP + DOWN, png = path.join(OUT, `${name}.png`);
        shoot(page({ ...base, places, wide: WIDE, high }), png, WIDE, high);
        // Only how much of each dot is covered: white on nothing, so one number for each dot is enough.
        const { data, info } = await sharp(png).extractChannel(3).raw().toBuffer({ resolveWithObject: true });
        await sharp(data, { raw: info }).png({ compressionLevel: 9, palette: false }).toFile(path.join(OUT, `letters-${name}.png`));
        fs.rmSync(png);
        sheets[name] = { file: `letters-${name}.png`, em: EM, up: UP, down: DOWN, cap: Math.round(cap * 10) / 10, space: Math.round(space * 10) / 10, signs: signsOf, pairs: Object.fromEntries(pairs) };
    }
    fs.writeFileSync(path.join(OUT, 'letters.json'), `${JSON.stringify({ about: 'Made by scripts/make-rank-card-letters.js. A sign is [left, top, width, how far it reaches to the left of its place, how far to the next one].', ...sheets })}\n`);
    fs.copyFileSync(path.join(from, 'LICENSE'), path.join(OUT, 'OFL.txt'));
}

main().catch((e) => { console.error(`❌ ${e.message}`); process.exitCode = 1; });
