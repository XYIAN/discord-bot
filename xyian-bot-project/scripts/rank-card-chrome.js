'use strict';

// Headless Chrome for the two scripts that make the pictures of the rank card (make-rank-card-letters.js and
// make-rank-card-art.js). Only on a Mac or PC with Chrome, never on the server. CHROME says where it is.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const KINDS = { '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp' };
const dataUrl = (file) => `data:${KINDS[path.extname(file)]};base64,${fs.readFileSync(file).toString('base64')}`;

function once(html, more) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'rank-card-')), page = path.join(folder, 'page.html');
    try {
        fs.writeFileSync(page, html);
        // Its clock runs ahead until the page has nothing left to do, so the fonts are there before the picture is taken.
        return spawnSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--virtual-time-budget=20000', `--user-data-dir=${path.join(folder, 'profile')}`, ...more, pathToFileURL(page).href], { encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
    } finally { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); }
}

/** Chrome sometimes does not start when another one has just ended. The next try works. */
function run(html, more) {
    for (let k = 1; ; k++) { const r = once(html, more); if (r.status === 0 || k === 4) return r; }
}

/** The text a page has once its scripts are done. */
function open(html) {
    const r = run(html, ['--dump-dom']), text = /<body[^>]*>([^]*)<\/body>/.exec(r.stdout || '');
    if (r.status !== 0 || !text) throw new Error(`Chrome failed: ${(r.stderr || '').slice(-300)}`);
    return text[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&').trim();
}

/** A page as a PNG. What it does not paint is see-through. */
function shoot(html, out, width, height) {
    const r = run(html, [`--window-size=${width},${height}`, '--force-device-scale-factor=1', '--default-background-color=00000000', `--screenshot=${out}`]);
    if (r.status !== 0 || !fs.existsSync(out)) throw new Error(`Chrome failed for ${out}: ${(r.stderr || '').slice(-300)}`);
}

module.exports = { dataUrl, open, shoot };
