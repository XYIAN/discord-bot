#!/usr/bin/env node
'use strict';

// Make everything on the rank card that is the same for all members of a rank: the night behind it, the frame, the ring
// around the avatar, the medal, the name of the rank and the words on the two fields. Into assets/rank-card/.
//
//   node xyian-bot-project/scripts/make-rank-card-art.js <folder of the package @fontsource/montserrat>
//
// All of it is drawn in here, by us. There is no picture of the game or of anybody else in it, and there must never be one.
// Where things are comes from LAYOUT in lib/rank-card.js, which the drawing reads too. Every rank of the community ladder needs an
// entry in RANKS, and test/rank-card.test.js fails without one. Run this again after a change, look at the cards, and commit the pictures.

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { shoot, dataUrl } = require('./rank-card-chrome');
const { LAYOUT: L, RANKS: LOOKS } = require('../lib/rank-card');

const OUT = path.join(__dirname, '..', 'assets', 'rank-card');
const { width: W, height: H } = L;
const GOLD = ['#5a3200', '#d99a2b', '#fff3b8', '#f0b93e', '#8a5200', '#ffe48a', '#b87412', '#fff0b0', '#6e3d00'];
const SILVER = ['#2a3350', '#93a5d0', '#f6faff', '#a9badf', '#47557f', '#e0eaff', '#7687b4', '#f2f7ff', '#36415f'];
const IRON = ['#1b1230', '#6d5a94', '#cdbcf0', '#7a66a4', '#33254f', '#a996d2', '#54437a', '#bfaee6', '#241839'];
const BRONZE = ['#2f1e08', '#b98645', '#ffe6b5', '#c99750', '#5d3b12', '#eac183', '#94652a', '#ffdca2', '#3b2509'];
const LIGHT = ['#2a5f86', '#9fe9ff', '#ffffff', '#ffe9a6', '#b9822a', '#ffffff', '#8fdcff', '#fff6d2', '#3a6f96'];

/** `second`: a cloud of another color far away. `haze`: how much smoke there is in the color of the rank, 1 if left out: gold on blue gets grey. `bar`: how the bar begins. `rich`: how much ornament the rank has earned, 0 to 4. */
const ART = {
    'ArchAddict':     { deep: '#3d1478', second: '#4a7dff', bar: '#6a3dff', metal: IRON,   rich: 0, seed: 11, emblem: 'bow' },
    'Arch Tactician': { deep: '#1c3a96', second: '#3ec9ff', bar: '#2f62ff', metal: SILVER, rich: 1, seed: 27, emblem: 'arrows' },
    'Arch Veteran':   { deep: '#0a6b46', second: '#2f9dff', bar: '#0ea577', metal: BRONZE, rich: 2, seed: 35, emblem: 'shield' },
    'Arch Warlord':   { deep: '#8a4300', second: '#2f7bff', bar: '#ff6a2b', metal: GOLD,   rich: 3, seed: 48, haze: .45, emblem: 'crown' },
    'Arch Legend':    { deep: '#0b5fae', second: '#b87bff', bar: '#8a5bff', metal: LIGHT,  rich: 4, seed: 63, emblem: 'star' },
};
/** With the colors from lib/rank-card.js, which the drawing uses as well. */
const RANKS = Object.fromEntries(Object.entries(LOOKS).map(([name, look]) => [name, { ...look, ...ART[name] }]));

// ── Small tools ─────────────────────────────────────────────────────────────

/** Always the same "chance" for the same number, so that the pictures come out the same again. */
function chance(seed) {
    let a = seed * 2654435761 >>> 0;
    return (from = 0, to = 1) => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return from + (to - from) * ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const n = (x) => Math.round(x * 100) / 100;
const on = (cx, cy, r, deg) => [n(cx + r * Math.cos(deg * Math.PI / 180)), n(cy + r * Math.sin(deg * Math.PI / 180))];
const stops = (colors) => colors.map((c, i) => `<stop offset="${n(i / (colors.length - 1))}" stop-color="${c}"/>`).join('');
const gradient = (id, colors, [x1, y1, x2, y2], units = 'objectBoundingBox') => `<linearGradient id="${id}" gradientUnits="${units}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops(colors)}</linearGradient>`;
const glow = (id, by, times = 1) => `<filter id="${id}" x="-60%" y="-60%" width="220%" height="220%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${by}" result="b"/><feMerge>${'<feMergeNode in="b"/>'.repeat(times)}<feMergeNode in="SourceGraphic"/></feMerge></filter>`;
const blur = (id, by) => `<filter id="${id}" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="${by}"/></filter>`;
/** Smoke in one color. `wide` and `high`: how long its threads are. */
const smoke = (id, color, seed, wide, high, strength, from) => {
    const [r, g, b] = [1, 3, 5].map((i) => n(parseInt(color.slice(i, i + 2), 16) / 255));
    return `<filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency="${wide} ${high}" numOctaves="5" seed="${seed}"/><feColorMatrix values="0 0 0 0 ${r} 0 0 0 0 ${g} 0 0 0 0 ${b} ${strength} 0 0 0 ${-from}"/></filter>`;
};

const defs = (rank) => `<defs>
${gradient('metal', rank.metal, [0, 0, W, H], 'userSpaceOnUse')}
${gradient('metalSmall', rank.metal, [0, 0, 1, 1])}
${gradient('metalDown', [rank.metal[2], rank.metal[3], rank.metal[4], rank.metal[1], rank.metal[5]], [0, 0, 0, 1])}
${gradient('jewel', [rank.light, rank.accent, rank.deep], [0.2, 0, 0.8, 1])}
${gradient('rankText', ['#ffffff', rank.light, rank.accent, rank.accent], [0, 0, 0, 1])}
${glow('glow4', 4)}${glow('glow10', 10, 2)}${glow('glow18', 18, 2)}${blur('blur2', 2)}${blur('blur6', 6)}${blur('blur30', 30)}${blur('blur60', 60)}
<filter id="drop" x="-40%" y="-40%" width="180%" height="190%"><feDropShadow dx="0" dy="6" stdDeviation="7" flood-color="#01030d" flood-opacity=".8"/></filter>
</defs>`;

const svg = (body, rank, { width = W, height = H, box = `0 0 ${width} ${height}` } = {}) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${box}">${defs(rank)}${body}</svg>`;
const page = (body, css = '') => `<!doctype html><meta charset="utf-8"><style>${css}*{margin:0}body{overflow:hidden}svg{display:block}</style>${body}`;

// ── Shapes ──────────────────────────────────────────────────────────────────

/** A cut stone of four faces, with light on the upper left one. */
const gem = (x, y, w, h = w * 1.35) => `<g transform="translate(${n(x)} ${n(y)})">
<path d="M0 ${-h - 5}L${w + 5} 0L0 ${h + 5}L${-w - 5} 0Z" fill="url(#metalSmall)" stroke="#060a1c" stroke-width="2"/>
<path d="M0 ${-h}L${w} 0L0 ${h}L${-w} 0Z" fill="url(#jewel)"/><path d="M0 ${-h}L${-w} 0L0 0Z" fill="#fff" opacity=".55"/><path d="M0 ${-h}L${w} 0L0 0Z" fill="#fff" opacity=".18"/><path d="M0 ${h}L${w} 0L0 0Z" fill="#000" opacity=".28"/></g>`;
/** A light with four rays. */
const spark = (x, y, r, color = '#fff', o = 1) => `<path transform="translate(${n(x)} ${n(y)})" opacity="${o}" fill="${color}" d="M0 ${-r}Q${r * .08} ${-r * .08} ${r} 0Q${r * .08} ${r * .08} 0 ${r}Q${-r * .08} ${r * .08} ${-r} 0Q${-r * .08} ${-r * .08} 0 ${-r}Z"/>`;

const leaf = 'M0 0C9 -7 11 -21 0 -34C-11 -21 -9 -7 0 0Z';
const feather = (len, w) => `M0 0C${n(len * .3)} ${-w} ${n(len * .8)} ${-w} ${len} 0C${n(len * .75)} ${n(w * .55)} ${n(len * .3)} ${n(w * .6)} 0 0Z`;

/** The five signs of the ranks, about 100 wide around 0,0. */
const EMBLEMS = {
    bow: `<g fill="none" stroke-linecap="round"><path d="M-16 -44C26 -34 34 34 -16 44" stroke="url(#metalSmall)" stroke-width="11"/><path d="M-16 -44C26 -34 34 34 -16 44" stroke="#fff" stroke-opacity=".5" stroke-width="2.5" transform="translate(-2 0)"/><path d="M-16 -44L-30 0L-16 44" stroke="#f4eaff" stroke-width="3"/></g>
<path d="M-34 -3.5H30V3.5H-34Z" fill="url(#metalSmall)"/><path d="M50 0L26 -14L32 0L26 14Z" fill="url(#jewel)" stroke="#fff" stroke-opacity=".7" stroke-width="2"/><path d="M-30 0L-44 -11H-34L-20 0L-34 11H-44Z" fill="url(#jewel)"/>`,
    arrows: [-45, 45].map((a) => `<g transform="rotate(${a})"><path d="M-4 -30H4V40H-4Z" fill="url(#metalSmall)" stroke="#0a1230" stroke-width="1.5"/><path d="M0 -56L16 -26L0 -34L-16 -26Z" fill="url(#jewel)" stroke="#fff" stroke-opacity=".8" stroke-width="2"/><path d="M0 26L13 38V54L0 42L-13 54V38Z" fill="url(#jewel)" stroke="#0a1230" stroke-width="1.5"/></g>`).join('') + gem(0, 0, 9),
    shield: `<path d="M0 -50C16 -40 30 -37 44 -37C46 6 30 38 0 54C-30 38 -46 6 -44 -37C-30 -37 -16 -40 0 -50Z" fill="url(#metalSmall)" stroke="#061510" stroke-width="2"/>
<path d="M0 -38C13 -30 23 -28 34 -27C35 5 23 30 0 42C-23 30 -35 5 -34 -27C-23 -28 -13 -30 0 -38Z" fill="url(#jewel)"/><path d="M0 -38C-13 -30 -23 -28 -34 -27C-35 5 -23 30 0 42Z" fill="#fff" opacity=".2"/>
${[-8, 10].map((y) => `<path d="M-22 ${y + 12}L0 ${y - 6}L22 ${y + 12}V${y + 24}L0 ${y + 6}L-22 ${y + 24}Z" fill="#fff" opacity=".92"/>`).join('')}`,
    crown: `<path d="M-46 30L-54 -26L-26 0L0 -46L26 0L54 -26L46 30Z" fill="url(#metalSmall)" stroke="#2a1500" stroke-width="2.5" stroke-linejoin="round"/><path d="M-46 30L-54 -26L-26 0L0 -46V30Z" fill="#fff" opacity=".22"/>
<path d="M-46 34H46V46H-46Z" fill="url(#metalSmall)" stroke="#2a1500" stroke-width="2.5"/>${[[-54, -30, 7], [0, -51, 9], [54, -30, 7]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#jewel)" stroke="#fff6cf" stroke-width="2"/>`).join('')}
<path d="M0 -8L13 12L0 28L-13 12Z" fill="#ff4a3d" stroke="#fff1c0" stroke-width="2.5"/><path d="M0 -8L-13 12H0Z" fill="#fff" opacity=".45"/>`,
    star: `${[1, -1].map((s) => `<g transform="scale(${s} 1)">${[[-30, 66, 13], [-10, 58, 12], [12, 47, 10]].map(([a, len, w]) => `<path transform="translate(16 6) rotate(${a})" d="${feather(len, w)}" fill="url(#metalSmall)" stroke="#07233f" stroke-width="1.5"/>`).join('')}</g>`).join('')}
<path d="${Array.from({ length: 16 }, (_, i) => `${i ? 'L' : 'M'}${on(0, 0, i % 2 ? 17 : i % 4 ? 33 : 54, i * 22.5 - 90).join(' ')}`).join('')}Z" fill="url(#jewel)" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>
<path d="M0 -54L6 -15L0 0L-54 0L-15 -6Z" fill="#fff" opacity=".6"/><circle r="10" fill="#fff"/>`,
};

/** A mountain with its top at x,y: a side in the light, a side in the shadow, and snow on top. */
function mountain(random, x, y, wide, foot) {
    const left = x - wide * random(.85, 1.1), right = x + wide * random(.85, 1.1), high = foot - y, down = (part) => n(y + high * part);
    const rib = [[x + wide * .10, .22], [x - wide * .04, .42], [x + wide * .13, .68], [x + wide * .05, 1]].map(([a, part]) => `L${n(a)} ${down(part)}`).join('');
    const cap = [[-.27, .30], [-.17, .26], [-.11, .37], [-.03, .28], [.05, .40], [.11, .27], [.19, .35], [.28, .29]].map(([a, part]) => `L${n(x + wide * a)} ${down(part)}`).join('');
    return `<path d="M${n(x)} ${n(y)}L${n(left)} ${foot}H${n(right)}Z" fill="url(#ground)"/><path d="M${n(x)} ${n(y)}${rib}H${n(left)}Z" fill="#8fb4ff" opacity=".16"/><path d="M${n(x)} ${n(y)}${cap}Z" fill="#eaf2ff" opacity=".62"/><path d="M${n(x)} ${n(y)}L${n(x + wide * .1)} ${down(.22)}L${n(x + wide * .05)} ${down(.40)}L${n(x + wide * .11)} ${down(.27)}L${n(x + wide * .19)} ${down(.35)}L${n(x + wide * .28)} ${down(.29)}Z" fill="#5d79bd" opacity=".55"/>`;
}
/** A tree with snow on its branches. */
const pine = (x, y, r) => [0, 1, 2].map((k) => { const w = r * (.42 + k * .27), top = y - r * (3 - k * .85), low = top + r * 1.35; return `<path d="M${n(x)} ${n(top)}L${n(x + w)} ${n(low)}H${n(x - w)}Z" fill="#050b24"/><path d="M${n(x)} ${n(top)}L${n(x - w)} ${n(low)}L${n(x - w * .45)} ${n(low - r * .22)}L${n(x - w * .1)} ${n(low - r * .5)}Z" fill="#c4d6ff" opacity=".42"/>`; }).reverse().join('');

// ── The night behind everything ─────────────────────────────────────────────

const { x: AX, y: AY, r: AR } = L.avatar;
const RING = AR + 27;

function night(rank) {
    const random = chance(rank.seed), rays = [];
    for (let k = 0; k < 26; k++) {
        const a = random(0, 360), w = random(1.2, 5.5), far = 1300;
        rays.push(`<path d="M${on(AX, AY, 60, a - w / 2)}L${on(AX, AY, far, a - w)}L${on(AX, AY, far, a + w)}L${on(AX, AY, 60, a + w / 2)}Z" opacity="${n(random(.25, 1))}"/>`);
    }
    const stars = Array.from({ length: 90 }, () => `<circle cx="${n(random(20, W - 20))}" cy="${n(random(20, 420))}" r="${n(random(.7, 2.1))}" fill="#dfe9ff" opacity="${n(random(.15, .75))}"/>`).join('');
    // The high ones only where no words are: light letters on snow are hard to read.
    const mountains = [[1102, 418, 190], [700, 486, 190], [900, 480, 170], [500, 486, 130], [90, 440, 170], [322, 462, 140]].map(([x, y, wide]) => mountain(random, x + random(-14, 14), y + random(-12, 12), wide, H)).join('');
    const hill = `<path d="M0 604C120 574 230 588 340 606S620 640 780 622S1080 600 ${W} 616V${H}H0Z" fill="url(#ground2)"/>`;
    const trees = [[64, 20], [104, 28], [148, 19], [318, 21], [356, 30], [398, 22]].map(([x, r]) => pine(x + random(-6, 6), 616 + random(-3, 5), r)).join('');
    return `<defs>${gradient('sky', ['#040819', '#0a1540', '#10235f', '#0a1338'], [0, 0, 0, 1])}
<radialGradient id="aura"><stop offset="0" stop-color="${rank.accent}" stop-opacity=".95"/><stop offset=".45" stop-color="${rank.accent}" stop-opacity=".28"/><stop offset="1" stop-color="${rank.accent}" stop-opacity="0"/></radialGradient>
<radialGradient id="aura2"><stop offset="0" stop-color="${rank.second}" stop-opacity=".7"/><stop offset="1" stop-color="${rank.second}" stop-opacity="0"/></radialGradient>
<radialGradient id="fade" gradientUnits="userSpaceOnUse" cx="${AX}" cy="${AY}" r="900"><stop offset=".12" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<radialGradient id="right" gradientUnits="userSpaceOnUse" cx="1060" cy="120" r="760"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<radialGradient id="edge" cx=".5" cy=".46" r=".74"><stop offset=".55" stop-color="#02040f" stop-opacity="0"/><stop offset="1" stop-color="#02040f" stop-opacity=".85"/></radialGradient>
<mask id="nearRing"><rect width="${W}" height="${H}" fill="url(#fade)"/></mask><mask id="atRight"><rect width="${W}" height="${H}" fill="url(#right)"/></mask>
${gradient('ground', ['#1d3b8f', '#0a1438'], [0, 0, 0, 1])}${gradient('ground2', ['#152a68', '#060c24'], [0, 0, 0, 1])}<linearGradient id="mist" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${rank.accent}" stop-opacity="0"/><stop offset=".75" stop-color="${rank.accent}" stop-opacity=".22"/><stop offset="1" stop-color="#0a1438" stop-opacity=".5"/></linearGradient>
${smoke('smokeA', rank.accent, rank.seed, .0022, .0085, 3.1, 1.42)}${smoke('smokeB', '#3f86ff', rank.seed + 5, .003, .010, 2.7, 1.28)}${smoke('smokeC', rank.second, rank.seed + 9, .0028, .0075, 3, 1.4)}</defs>
<rect width="${W}" height="${H}" fill="url(#sky)"/>${stars}
<g style="mix-blend-mode:screen"><rect width="${W}" height="${H}" filter="url(#smokeB)" opacity=".55"/><g mask="url(#atRight)"><rect width="${W}" height="${H}" filter="url(#smokeC)" opacity=".8"/></g><g mask="url(#nearRing)"><rect width="${W}" height="${H}" filter="url(#smokeA)" opacity="${rank.haze || 1}"/></g></g>
<g style="mix-blend-mode:screen"><circle cx="${AX}" cy="${AY}" r="430" fill="url(#aura)" opacity=".75"/><ellipse cx="1120" cy="70" rx="560" ry="330" fill="url(#aura2)" opacity=".55"/><g mask="url(#nearRing)" fill="${rank.light}" opacity="${n(.10 + rank.rich * .035)}">${rays.join('')}</g></g>
<g transform="translate(985 236) scale(3.6) rotate(-8)" opacity=".10" style="mix-blend-mode:screen">${EMBLEMS[rank.emblem]}</g>
<g opacity=".80">${mountains}</g><rect y="380" width="${W}" height="${H - 380}" fill="url(#mist)"/>${hill}${trees}
<rect width="${W}" height="${H}" fill="url(#edge)"/>`;
}

/** Snow far away and near, and sparks in the color of the rank. Not where letters are. */
function snow(rank) {
    const random = chance(rank.seed + 100), out = [];
    const quiet = (x, y) => x > L.right.x - 20 && y > 60 && y < 640;
    for (let k = 0; k < 150; k++) {
        const x = random(30, W - 30), y = random(24, H - 24), r = random(1.4, 4.2);
        out.push(`<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="#fff" opacity="${n(random(.25, .9) * (quiet(x, y) ? .32 : 1))}"/>`);
    }
    for (let k = 0; k < 18; k++) { const x = random(40, W - 40), y = random(30, H - 30); if (!quiet(x, y)) out.push(`<circle cx="${n(x)}" cy="${n(y)}" r="${n(random(6, 13))}" fill="#fff" opacity="${n(random(.10, .32))}" filter="url(#blur2)"/>`); }
    for (let k = 0; k < 10 + rank.rich * 7; k++) { const [x, y] = on(AX, AY, random(RING + 14, RING + 100), random(0, 360)); if (x > 30 && y > 30 && x < L.right.x - 24) out.push(spark(x, y, random(5, 11 + rank.rich * 3), k % 3 ? rank.light : '#fff', n(random(.55, 1)))); }
    return `<g>${out.join('')}</g>`;
}

// ── The frame ───────────────────────────────────────────────────────────────

const inset = (by, r) => `<rect x="${by}" y="${by}" width="${W - 2 * by}" height="${H - 2 * by}" rx="${r}"`;
const R = L.radius;

/** One corner, at 0,0. The other three are mirrored. Each rank has all that the one before has, and more. The vines only at the `top`: below is no room for them. */
function corner(rank, top) {
    const { rich } = rank, long = 104 + rich * 24, from = 9;
    // A plate that lies on the frame and runs out to a point on both sides.
    const plate = `M${from} ${long}C${from + 3} ${long * .62} 25 ${long * .55} 30 66C34 46 46 34 66 30C${long * .55} 25 ${long * .62} ${from + 3} ${long} ${from}H58C28 ${from} ${from} 28 ${from} 58Z`;
    const side = (along) => [[long + 14, 45], [long - 26, 39], [long - 40, 62], [long - 22, 67], [long - 8, 70], [long - 6, 54], [long - 18, 54], [long - 34, 54], [94, 42], [70, 62]].map((p) => (along ? p : [p[1], p[0]]).join(' ')).reduce((d, p, i) => d + (i === 0 ? 'M' : i === 1 || i === 4 || i === 7 ? 'C' : ' ') + p, '');
    const vine = side(true) + side(false);
    return `${rich >= 2 && top ? `<path d="${vine}" fill="none" stroke="#050817" stroke-width="7" stroke-linecap="round"/><path d="${vine}" fill="none" stroke="url(#metalSmall)" stroke-width="3.6" stroke-linecap="round"/>` : ''}
<path d="${plate}" fill="url(#metalSmall)" stroke="#050817" stroke-width="3" stroke-linejoin="round"/><path d="M${from + 6} ${long * .8}C${from + 7} ${long * .55} 20 ${long * .5} 25 63C29 43 43 29 63 25C${long * .5} 20 ${long * .55} ${from + 7} ${long * .8} ${from + 6}" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="1.6"/>
${rich >= 3 ? [135, 104, 166].map((a, k) => `<path transform="translate(50 50) rotate(${a}) scale(${k ? 1.1 : 1.35})" d="${leaf}" fill="url(#metalSmall)" stroke="#050817" stroke-width="1.6"/>`).join('') : ''}
${gem(38, 38, 12 + rich * 1.8)}`;
}

function frame(rank) {
    const { rich } = rank;
    const corners = [[1, 1, 0, 0], [-1, 1, W, 0], [1, -1, 0, H], [-1, -1, W, H]].map(([sx, sy, x, y]) => `<g transform="translate(${x} ${y}) scale(${sx} ${sy})">${corner(rank, sy > 0)}</g>`).join('');
    const bar = (y, s) => `<g transform="translate(${W / 2} ${y}) scale(1 ${s})">${rich >= 1 ? `<path d="M-150 0C-90 0 -70 10 -34 10H34C70 10 90 0 150 0C90 -12 -90 -12 -150 0Z" fill="url(#metal)" stroke="#050817" stroke-width="2"/>` : ''}${rich >= 3 ? [-1, 1].map((k) => `<path transform="translate(${k * 40} 6) rotate(${k * 74}) scale(1.2)" d="${leaf}" fill="url(#metalSmall)" stroke="#050817"/>`).join('') : ''}${rich >= 1 ? gem(0, 6, 12 + rich * 1.5, 15 + rich * 1.5) : ''}</g>`;
    return `${inset(8, R - 6)} fill="none" stroke="#040716" stroke-width="16"/>${inset(11, R - 9)} fill="none" stroke="url(#metal)" stroke-width="${10 + rich}"/>${inset(7.5, R - 6)} fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1.5"/>
${inset(24, R - 20)} fill="none" stroke="${rank.accent}" stroke-width="2.5" opacity=".9" filter="url(#glow4)"/>${rich >= 4 ? `${inset(31, R - 26)} fill="none" stroke="#ffe9a6" stroke-width="1.5" opacity=".8"/>` : ''}
${bar(14, 1)}${bar(H - 14, -1)}${corners}`;
}

// ── The ring around the avatar, and the medal ───────────────────────────────

function ring(rank) {
    const { rich } = rank, m = L.medal, wings = [];
    if (rich >= 4) for (const s of [1, -1]) for (const [a, len, w] of [[-60, 70, 15], [-43, 82, 17], [-26, 60, 15], [-9, 36, 12]]) wings.push(`<path transform="translate(${AX} ${AY}) scale(${s} 1) rotate(${a}) translate(${RING - 12} 0)" d="${feather(len, w)}" fill="url(#metalSmall)" stroke="#07233f" stroke-width="2" opacity=".96"/>`);
    if (rich === 3) for (const a of [-126, -108, -90, -72, -54]) { const tall = a === -90 ? 40 : Math.abs(a + 90) === 18 ? 27 : 32; wings.push(`<path transform="translate(${on(AX, AY, RING + 4, a)}) rotate(${a + 90})" d="M-15 4L-9 ${-tall}L0 ${-tall - 8}L9 ${-tall}L15 4Z" fill="url(#metalSmall)" stroke="#2a1500" stroke-width="2"/><circle transform="translate(${on(AX, AY, RING + tall + 12, a)})" r="6" fill="url(#jewel)" stroke="#fff3c4" stroke-width="1.5"/>`); }
    if (rich === 2) for (const s of [1, -1]) for (let k = 0; k < 7; k++) wings.push(`<path transform="translate(${AX} ${AY}) scale(${s} 1) rotate(${-58 + k * 17}) translate(${RING - 3} 0) rotate(${64}) scale(${n(1.25 - Math.abs(k - 3) * .08)})" d="${leaf}" fill="url(#metalSmall)" stroke="#05301f" stroke-width="1.5"/>`);
    const studs = rich >= 1 ? Array.from({ length: 8 + rich * 4 }, (_, i) => on(AX, AY, RING - 11, (i + .5) * 360 / (8 + rich * 4))).map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.6" fill="${rank.light}" stroke="#060a1c" stroke-width="1.5"/>`).join('') : '';
    const at = (r, more) => `<circle cx="${AX}" cy="${AY}" r="${r}" fill="none" ${more}/>`;
    return `${at(RING + 6, `stroke="${rank.accent}" stroke-width="14" opacity=".75" filter="url(#glow18)"`)}${wings.join('')}
${at(RING - 11, 'stroke="#050817" stroke-width="32"')}${at(RING - 11, 'stroke="url(#metalSmall)" stroke-width="25"')}${at(RING - 1, 'stroke="#fff" stroke-opacity=".5" stroke-width="2"')}${studs}${at(AR + 1, `stroke="${rank.accent}" stroke-width="5" filter="url(#glow4)"`)}${at(AR + 1, 'stroke="#fff" stroke-opacity=".75" stroke-width="1.5"')}
<g transform="translate(${m.x} ${m.y})" filter="url(#drop)"><circle r="${m.r}" fill="url(#metalSmall)" stroke="#050817" stroke-width="3"/><circle r="${m.r - 10}" fill="#0b1540" stroke="${rank.accent}" stroke-width="3"/><circle r="${m.r - 12}" fill="url(#jewel)" opacity=".28"/><g transform="scale(${n(m.r / 76)})">${EMBLEMS[rank.emblem]}</g></g>`;
}

// ── The right side: words that never change, the groove of the bar, two fields ──

const small = (x, y, text) => `<text x="${x}" y="${y}" font-family="bold" font-size="36" letter-spacing="3" fill="#c3d1f6">${text}</text>`;
/** The sign of a field, about 60 wide around 0,0. */
const SIGNS = {
    badges: '<path d="M-20 -30H-4L6 -4H-10ZM20 -30H4L-6 -4H10Z" opacity=".75"/><circle cy="12" r="22"/><path d="M0 -2L4.4 7.4L14.6 8.4L7 15.2L9.2 25.2L0 20L-9.2 25.2L-7 15.2L-14.6 8.4L-4.4 7.4Z" fill="#0a1436"/>',
    place: '<path d="M-19 -30H19V-8C19 6 11 13 0 13S-19 6 -19 -8Z"/><path d="M-19 -23H-33C-33 -7 -27 1 -15 2M19 -23H33C33 -7 27 1 15 2" fill="none" stroke-width="6"/><path d="M-4 12H4V24H-4ZM-17 24H17V33H-17Z"/>',
};

function field(rank, { x, y, width, height }, name, label) {
    return `<g filter="url(#drop)"><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="20" fill="#0a1538" fill-opacity=".80"/></g><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="20" fill="url(#pane)" stroke="${rank.accent}" stroke-opacity=".65" stroke-width="2.5"/>
<path d="M${x + 26} ${y + 1.5}H${x + width - 26}" stroke="${rank.light}" stroke-opacity=".8" stroke-width="2"/>
<g transform="translate(${x + width - 44} ${y + 38}) scale(.74)" fill="${rank.accent}" stroke="${rank.accent}" stroke-width="0">${SIGNS[name]}</g>${small(x + 28, y + 48, label)}`;
}

function words(rank, name) {
    const b = L.bar, r = b.height / 2;
    return `<defs>${gradient('pane', [`${rank.accent}38`, `${rank.accent}0a`], [0, 0, 0, 1])}</defs>
<text id="rank" x="${L.right.x}" y="${L.rank.y}" font-family="black" font-size="${L.rank.size}" fill="url(#rankText)" filter="url(#title)">${name.toUpperCase()}</text>
<filter id="title" x="-10%" y="-40%" width="120%" height="180%" color-interpolation-filters="sRGB"><feGaussianBlur in="SourceAlpha" stdDeviation="12" result="b"/><feFlood flood-color="${rank.accent}" flood-opacity=".75"/><feComposite in2="b" operator="in" result="g"/><feOffset in="SourceAlpha" dy="4" result="o"/><feGaussianBlur in="o" stdDeviation="2" result="s"/><feFlood flood-color="#01030d" flood-opacity=".9"/><feComposite in2="s" operator="in" result="d"/><feMerge><feMergeNode in="g"/><feMergeNode in="d"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<rect x="${b.x - 7}" y="${b.y - 7}" width="${b.width + 14}" height="${b.height + 14}" rx="${r + 7}" fill="#050817"/><rect x="${b.x - 5}" y="${b.y - 5}" width="${b.width + 10}" height="${b.height + 10}" rx="${r + 5}" fill="none" stroke="url(#metal)" stroke-width="4"/><rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="${r}" fill="#0c1742"/><rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height / 2}" rx="${r / 2}" fill="#000" opacity=".28"/>
${field(rank, L.badges, 'badges', 'BADGES')}${field(rank, L.place, 'place', 'PLACE')}`;
}

/** The bar when it is full. The drawing takes as much of it as there is. */
function fullBar(rank) {
    const { width, height } = L.bar, random = chance(rank.seed + 7), r = height / 2;
    const flakes = Array.from({ length: 46 }, () => `<circle cx="${n(random(8, width - 8))}" cy="${n(random(5, height - 5))}" r="${n(random(1, 3))}" fill="#fff" opacity="${n(random(.3, .9))}"/>`).join('');
    const stripes = Array.from({ length: 34 }, (_, i) => `<path d="M${i * 24} 0h11l-${height * .6} ${height}h-11Z"/>`).join('');
    return `<defs>${gradient('fill', [rank.bar, rank.accent, rank.light], [0, 0, 1, 0])}${gradient('shine', ['#ffffffb0', '#ffffff10', '#00000000', '#00000055'], [0, 0, 0, 1])}<clipPath id="round"><rect width="${width}" height="${height}" rx="${r}"/></clipPath></defs>
<g clip-path="url(#round)"><rect width="${width}" height="${height}" fill="url(#fill)"/><g fill="#fff" opacity=".10">${stripes}</g>${flakes}<rect width="${width}" height="${height}" fill="url(#shine)"/><rect x="${r * .6}" y="5" width="${width - r * 1.2}" height="7" rx="3.5" fill="#fff" opacity=".55"/></g>`;
}

// ── Member of the Month ─────────────────────────────────────────────────────

/** Over the card of whoever holds the role: a wreath of gold, a ribbon and a shower of light. The ring and its rank stay. */
function month() {
    const { x, y, width, height } = L.ribbon, cx = x + width / 2, random = chance(2026), mint = '#7cffcb', out = [];
    const rank = { ...RANKS['Arch Warlord'], accent: mint, light: '#e4fff5', deep: '#0b7a58' };
    const lights = Array.from({ length: 44 }, () => { const [a, b] = on(AX, AY, random(RING + 20, RING + 105), random(-200, 20)); return a > L.right.x - 30 ? '' : spark(Math.max(28, a), Math.max(28, b), random(6, 19), random() > .5 ? '#fff6c8' : mint, n(random(.6, 1))); });
    for (const s of [1, -1]) {
        for (let k = 0; k < 13; k++) {
            const a = 62 - k * 11.4;
            for (const [out2, turn, size] of [[2, 26, 1.16], [-9, -32, 1.08]]) out.push(`<path transform="translate(${AX} ${AY}) scale(${s} 1) rotate(${a}) translate(${RING + 9 + out2} 0) rotate(${turn}) scale(${n(size - k * .022)})" d="${leaf}" fill="url(#metalSmall)" stroke="#4a2a00" stroke-width="1.4"/>`);
        }
    }
    const tail = (s) => `<g transform="translate(${cx} ${y}) scale(${s} 1)"><path d="M${width / 2 - 34} 20H${width / 2 + 22}L${width / 2 + 2} ${20 + height / 2}L${width / 2 + 22} ${20 + height}H${width / 2 - 34}Z" fill="#0a6b4e" stroke="url(#metal)" stroke-width="4"/><path d="M${width / 2 - 34} ${height}L${width / 2 - 12} ${height}L${width / 2 - 34} ${height + 20}Z" fill="#043526"/></g>`;
    return svg(`<defs>${gradient('ribbon', ['#2fdca0', '#10a673', '#0a7a56'], [0, 0, 0, 1])}</defs>
<g filter="url(#drop)">${out.join('')}</g><g filter="url(#glow4)">${lights.join('')}</g>${gemRow()}
<g filter="url(#drop)">${tail(1)}${tail(-1)}<path d="M${x + 8} ${y}H${x + width - 8}V${y + height}H${x + 8}Z" fill="url(#ribbon)" stroke="url(#metal)" stroke-width="5"/><path d="M${x + 16} ${y + 9}H${x + width - 16}M${x + 16} ${y + height - 9}H${x + width - 16}" stroke="#eafff6" stroke-opacity=".55" stroke-width="2"/></g>
<g text-anchor="middle" font-family="black" fill="#fff" style="paint-order:stroke" stroke="#04402d" stroke-width="7" stroke-linejoin="round"><text x="${cx}" y="${y + 42}" font-size="37">MEMBER</text><text x="${cx}" y="${y + 79}" font-size="37">OF THE MONTH</text></g>`, rank);
    function gemRow() { return gem(AX, AY - RING - 22, 17) + gem(AX - 40, AY - RING - 14, 10) + gem(AX + 40, AY - RING - 14, 10); }
}

// ── All of it ───────────────────────────────────────────────────────────────

async function main() {
    const from = process.argv[2], only = process.argv[3];
    if (!from || !fs.existsSync(path.join(from, 'files'))) throw new Error('Where is @fontsource/montserrat? Give its folder.');
    const css = [['bold', 700], ['black', 900]].map(([name, weight]) => `@font-face{font-family:"${name}";src:url(${dataUrl(path.join(from, 'files', `montserrat-latin-${weight}-normal.woff2`))})}`).join('');
    const make = async (name, body, { width = W, height = H, seeThrough = true, quality = 92 } = {}) => {
        const png = path.join(OUT, `${name}.tmp.png`);
        shoot(page(body, css), png, width, height);
        await sharp(png).webp({ quality, alphaQuality: 100, effort: 6, smartSubsample: true }).toFile(path.join(OUT, `${name}.webp`));
        fs.rmSync(png);
        console.log(`${name}.webp ${Math.round(fs.statSync(path.join(OUT, `${name}.webp`)).size / 1024)} KB`);
        return seeThrough;
    };
    for (const [name, rank] of Object.entries(RANKS)) {
        const { key } = rank;
        if (only && only !== key) continue;
        // Behind the avatar: everything but the ring. An avatar that could not be loaded leaves the sign of the rank to be seen there.
        const empty = `<circle cx="${AX}" cy="${AY}" r="${AR + 2}" fill="#081130"/><circle cx="${AX}" cy="${AY}" r="${AR + 2}" fill="url(#jewel)" opacity=".35"/><g transform="translate(${AX} ${AY}) scale(1.7)">${EMBLEMS[rank.emblem]}</g>`;
        await make(`back-${key}`, svg(`<clipPath id="card">${inset(0, R)}/></clipPath><g clip-path="url(#card)">${night(rank)}${snow(rank)}${words(rank, name)}${frame(rank)}${empty}</g>`, rank), { quality: 94 });
        await make(`ring-${key}`, svg(ring(rank), rank));
        await make(`bar-${key}`, svg(fullBar(rank), rank, L.bar), { width: L.bar.width, height: L.bar.height });
    }
    if (!only || only === 'month') await make('month', month());
}

main().catch((e) => { console.error(`❌ ${e.stack}`); process.exitCode = 1; });
