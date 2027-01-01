#!/usr/bin/env node
'use strict';

// Make the year cards from the file of year-top.js: server.webp, and one <member id>.webp and .txt for each member in it. Posts nothing.
// Needs Chrome, runs on a Mac. THE RESULT HOLDS NAMES: keep the folder out of the repo.
//
//   node scripts/make-year-cards.js --top top-2026.json --out <folder> [--server-background painting.png] [--member-background painting.png]

const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseArgs } = require('util');
const sharp = require('sharp');
const { shoot, dataUrl } = require('./rank-card-chrome');
const { fetchAvatar } = require('../lib/rank-card');
const Y = require('../lib/year-card');

const { values: a } = parseArgs({ options: { top: { type: 'string' }, out: { type: 'string' }, 'server-background': { type: 'string' }, 'member-background': { type: 'string' } } });

(async () => {
    const top = JSON.parse(fs.readFileSync(a.top, 'utf8')), painting = (kind) => (a[`${kind}-background`] ? dataUrl(a[`${kind}-background`]) : null), faces = {};
    fs.mkdirSync(a.out, { recursive: true });
    for (const m of top.members) {
        // Through sharp, so that what Chrome opens is a picture for sure.
        if (m.avatar) faces[m.id] = `data:image/png;base64,${(await sharp(await fetchAvatar(m.avatar, { ms: 10_000 })).resize(300, 300, { fit: 'cover' }).png().toBuffer()).toString('base64')}`;
    }
    async function make(kind, html, name) {
        const size = Y.SIZES[kind];
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'year-card-')), png = path.join(folder, 'card.png');
        try {
            shoot(html, png, size.width, size.height);
            const { width, height, size: bytes } = await sharp(png).webp({ quality: 92 }).toFile(path.join(a.out, name));
            if (width !== size.width || height !== size.height) throw new Error(`a card came out ${width} x ${height}`);
            return bytes;
        } finally { fs.rmSync(folder, { recursive: true, force: true }); }
    }
    console.log(`server.webp: ${await make('server', Y.serverCard(top, { background: painting('server'), faces }), 'server.webp')} bytes`);
    for (const member of top.members) {
        await make('member', Y.memberCard({ year: top.year, member }, { background: painting('member'), faces }), `${member.id}.webp`);
        fs.writeFileSync(path.join(a.out, `${member.id}.txt`), Y.dmText(member, top.year));
    }
    console.log(`${top.members.length} personal cards with their texts`);
})().catch((e) => { console.error(`Failed: ${e.message}`); process.exit(1); });
