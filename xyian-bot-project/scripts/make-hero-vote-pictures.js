#!/usr/bin/env node
'use strict';

// Draw the two pictures of the hero vote, one for PvP and one for PvE: our heroes and "Other", in rows like the buttons below it.
// The names are drawn here, never painted. Posts nothing. Needs Chrome, runs on a Mac.
//
//   node scripts/make-hero-vote-pictures.js --paintings <folder with wukong.png, thor.png, ...> [--out assets/hero-vote] [--draft]
//
// --draft: a hero without a painting gets his first letter, to look at the layout. Such a picture is never for members.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseArgs } = require('util');
const sharp = require('sharp');
const { shoot } = require('./rank-card-chrome');
const CONFIG = require('../lib/hero-vote-config');
const B = require('../lib/hero-ballot');

const TILE = 400, BAR = 170, WIDTH = TILE * 3;
const { values: a } = parseArgs({ options: { paintings: { type: 'string' }, out: { type: 'string', default: path.join(__dirname, '..', 'assets', 'hero-vote') }, draft: { type: 'boolean', default: false } } });

const fileOf = (name) => path.join(a.paintings, `${B.slug(name)}.png`);
const tile = (name, inside) => `<div class="tile">${inside}<b class="${name.length > 12 ? 'long' : ''}">${name}</b></div>`;
/** Alone in the last row, "Other…" is a low bar across the picture. */
const isBar = (poll) => poll.heroes.length % 3 === 0;
const heightOf = (poll) => Math.floor(poll.heroes.length / 3) * TILE + (isBar(poll) ? BAR : TILE);

/** Through sharp, so that what Chrome opens is a picture for sure. */
const painting = async (file) => `data:image/png;base64,${(await sharp(file).resize(TILE, TILE, { fit: 'cover' }).png().toBuffer()).toString('base64')}`;

async function page(poll) {
    const tiles = [];
    for (const { name } of B.ballot(poll, CONFIG)) tiles.push(tile(name, fs.existsSync(fileOf(name)) ? `<img src="${await painting(fileOf(name))}">` : `<i>${name[0]}</i>`));
    const color = `#${poll.color.toString(16).padStart(6, '0')}`;
    return `<!doctype html><meta charset="utf-8"><style>
*{margin:0;box-sizing:border-box}body{width:${WIDTH}px;height:${heightOf(poll)}px;display:grid;grid-template-columns:repeat(3,${TILE}px);grid-auto-rows:${TILE}px;background:#15161c;font-family:"Avenir Next","Helvetica Neue",Arial,sans-serif}
.tile{position:relative;overflow:hidden;border:5px solid #15161c;border-radius:26px;background:radial-gradient(circle at 50% 35%,${color}66,#1f2029 75%)}
img{width:100%;height:100%;object-fit:cover;display:block}i{position:absolute;inset:0 0 70px;display:grid;place-items:center;font:800 190px "Avenir Next",Arial;color:#fff9}
b{position:absolute;left:0;right:0;bottom:0;padding:60px 8px 14px;text-align:center;font-size:54px;line-height:1;color:#fff;background:linear-gradient(transparent,#000d 62%);border-bottom:10px solid ${color}}b.long{font-size:38px}
.bar{grid-column:1/-1;height:${BAR}px;display:grid;place-items:center;background:radial-gradient(ellipse at 50% 0,${color}88,#1f2029 80%);border-bottom:15px solid ${color};border-radius:26px;color:#fff;font-weight:700;font-size:54px;box-shadow:inset 0 0 0 5px #15161c}
</style>${tiles.join('')}${isBar(poll) ? '<div class="bar">Other…</div>' : tile('Other…', '<i>?</i>')}`;
}

(async () => {
    if (!a.paintings) throw new Error('say where the paintings are: --paintings <folder>');
    const missing = [...new Set(CONFIG.polls.flatMap((p) => p.heroes))].filter((name) => !fs.existsSync(fileOf(name)));
    if (missing.length && !a.draft) throw new Error(`no painting of ${missing.join(', ')}. --draft draws them without`);
    fs.mkdirSync(a.out, { recursive: true });
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-vote-')), png = path.join(folder, 'picture.png');
    try {
        for (const poll of CONFIG.polls) {
            const tall = heightOf(poll);
            shoot(await page(poll), png, WIDTH, tall);
            const out = path.join(a.out, B.pictureName(poll, B.ballot(poll, CONFIG))), { width, height, size } = await sharp(png).webp({ quality: 88 }).toFile(out);
            if (width !== WIDTH || height !== tall) throw new Error(`a picture came out ${width} x ${height}`);
            console.log(`${out}: ${size} bytes`);
        }
    } finally { fs.rmSync(folder, { recursive: true, force: true }); }
    if (missing.length) console.log(`DRAFT, not for members. Without a painting: ${missing.join(', ')}`);
})().catch((e) => { console.error(`Failed: ${e.message}`); process.exit(1); });
