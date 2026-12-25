'use strict';

// All pictures of a vote in one. Run:
//   node xyian-bot-project/test/vote-board.test.js
//
// The first tests are about where everything goes. The others draw real boards, through the process that lib/vote-board.js starts,
// and look at the dots that come out. Every picture in here is made in here.
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const sharp = require('sharp');
const { LIMITS, layout, makeBoard } = require('../lib/vote-board');

const TILE = fs.readFileSync(path.join(__dirname, '..', 'assets', 'picture-vote-other.png'));
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'vote-board-'));
const RED = [220, 30, 30], GREEN = [30, 180, 60], BLUE = [30, 60, 220], GOLD = [240, 190, 20], PINK = [240, 120, 200], TEAL = [0, 140, 140];
const COLORS = [RED, GREEN, BLUE, GOLD, PINK, TEAL];

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

/** A picture of one color, with a frame in another one, so that a cut side shows. */
const FRAME = [250, 250, 250];
function plain(color, width = 500, height = width, { frame = Math.ceil(Math.min(width, height) * 0.06), alpha } = {}) {
    const channels = alpha === undefined ? 3 : 4, dots = Buffer.alloc(width * height * channels);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const at = (y * width + x) * channels, edge = x < frame || y < frame || x >= width - frame || y >= height - frame;
        [...(edge ? FRAME : color), ...(channels === 4 ? [alpha(x, y)] : [])].forEach((v, k) => { dots[at + k] = v; });
    }
    return sharp(dots, { raw: { width, height, channels } });
}
const png = (...a) => plain(...a).png().toBuffer();

/** What a board shows: { width, height, at(x, y) } with the four numbers of a dot. */
async function seen(board) {
    const { data, info } = await sharp(board).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { ...info, at: (x, y) => [...data.subarray((Math.round(y) * info.width + Math.round(x)) * 4, (Math.round(y) * info.width + Math.round(x)) * 4 + 4)] };
}
const near = (dot, color, what, off = 26) => assert.ok(dot[3] > 250 && color.every((v, k) => Math.abs(dot[k] - v) <= off), `${what}: ${dot}, not ${color}`);
const clear = (dot, what) => assert.ok(dot[3] < 5, `${what} is not see-through: ${dot}`);
/** This picture is in this place, with all four sides of its frame. */
function whole(view, { left, top, width, height }, color, what) {
    const cx = left + width / 2, cy = top + height / 2, f = Math.min(width, height) * 0.03;
    near(view.at(cx, cy), color, `${what}, the middle`);
    for (const [side, x, y] of [['left', left + f, cy], ['right', left + width - 1 - f, cy], ['top', cx, top + f], ['bottom', cx, top + height - 1 - f]]) near(view.at(x, y), FRAME, `${what}, the frame ${side}`);
    for (const [side, x, y] of [['left', left - 3, cy], ['right', left + width + 2, cy], ['above', cx, top - 3], ['below', cx, top + height + 2]]) clear(view.at(x, y), `${what}, ${side}`);
}
const reason = (promise) => promise.then(() => 'it was made', (e) => e.message);

// ── Where everything goes ───────────────────────────────────────────────────

const square = { width: 1000, height: 1000 }, wide = { width: 1920, height: 1080 }, tall = { width: 1170, height: 2532 }, strip = { width: 3000, height: 500 }, tiny = { width: 128, height: 128 };
/** The place that a picture is in the middle of. */
const middle = (p) => [p.left + p.width / 2, p.top + p.height / 2];

test('two in a row, all the same size, with the same gap around each of them', () => {
    for (let n = 2; n <= 6; n += 2) {
        const { width, height, places } = layout(Array(n).fill(square)), { gap } = LIMITS, side = places[0].width;
        assert.deepStrictEqual([width, height], [2 * side + 3 * gap, (n / 2) * (side + gap) + gap]);
        assert.deepStrictEqual(places, places.map((_, i) => ({ left: gap + (i % 2) * (side + gap), top: gap + Math.floor(i / 2) * (side + gap), width: side, height: side })));
    }
    assert.strictEqual(layout(Array(4).fill(square)).width, 1400);
});
test('an odd number: the tile for Other is in the last place, and without it the last picture stands below in the middle', () => {
    for (const n of [3, 5]) {
        const alone = layout(Array(n).fill(square)), full = layout([...Array(n).fill(square), { width: 600, height: 600 }], { hasTile: true });
        assert.deepStrictEqual(alone.places.slice(0, -1), full.places.slice(0, n - 1));
        assert.strictEqual(middle(alone.places.at(-1))[0], alone.width / 2);
        assert.strictEqual(full.places.length, n + 1);
        assert.deepStrictEqual([alone.width, alone.height], [full.width, full.height]);
        assert.deepStrictEqual(middle(full.places.at(-1)), [middle(full.places[1])[0], middle(full.places[n - 1])[1]], 'right of the last one');
    }
});
test('whatever the shapes: whole, never stretched, never over the edge or on each other, at most 1400 wide and twice as large', () => {
    const shapes = [square, wide, tall, strip, tiny, { width: 1, height: 1 }, { width: 4096, height: 20 }, { width: 20, height: 4096 }, { width: 257, height: 256 }];
    let looked = 0;
    for (const a of shapes) for (const b of shapes) for (let n = 2; n <= 6; n++) for (const hasTile of n % 2 ? [true, false] : [false]) {
        const sizes = [...Array.from({ length: n }, (_, i) => (i % 2 ? b : a)), ...(hasTile ? [{ width: 600, height: 600 }] : [])], what = `${n} of ${JSON.stringify([a, b])}`;
        const { width, height, radius, places } = layout(sizes, { hasTile });
        assert.ok([width, height, radius, ...places.flatMap(Object.values)].every(Number.isInteger), what);
        assert.ok(width <= LIMITS.width && height <= LIMITS.height + 4, `${what}: ${width}x${height}`);
        places.forEach((p, i) => {
            const { width: w, height: h } = sizes[i];
            assert.ok(p.width >= 1 && p.height >= 1 && p.width <= 2 * w && p.height <= 2 * h, `${what}: ${JSON.stringify(p)}`);
            assert.ok(Math.abs(p.width / w - p.height / h) <= 0.5 / w + 0.5 / h + 1e-9 || Math.min(p.width, p.height) === 1, `${what}: stretched to ${p.width}x${p.height}`);
            assert.ok(p.left >= LIMITS.gap && p.top >= LIMITS.gap && p.left + p.width <= width - LIMITS.gap + 1 && p.top + p.height <= height - LIMITS.gap + 1, `${what}: ${JSON.stringify(p)} of ${width}x${height}`);
            for (const q of places.slice(0, i)) assert.ok(p.left >= q.left + q.width + LIMITS.gap - 1 || q.left >= p.left + p.width + LIMITS.gap - 1 || p.top >= q.top + q.height + LIMITS.gap - 1, `${what}: too close`);
        });
        looked++;
    }
    assert.strictEqual(looked, 81 * 7);
});
test('pictures of one shape fill their places; small ones get small places and do not swim in large ones', () => {
    for (const shape of [square, wide, tall]) {
        const { places } = layout(Array(4).fill(shape));
        assert.ok(Math.abs(places[1].left - places[0].left - places[0].width - LIMITS.gap) <= 1, 'only the gap between them');
        assert.ok(Math.abs(places[2].top - places[0].top - places[0].height - LIMITS.gap) <= 1);
    }
    assert.deepStrictEqual(layout([tiny, tiny]).places.map((p) => p.width), [256, 256]);
    assert.strictEqual(layout([tiny, tiny]).width, 2 * 256 + 3 * LIMITS.gap);
    assert.strictEqual(layout([tiny, square]).places[0].width, 256, 'beside a large one it is still only twice as large');
    assert.strictEqual(layout([tiny, tiny, tiny, { width: 600, height: 600 }], { hasTile: true }).width, layout([tiny, tiny]).width, 'the tile makes nothing larger');
});
test('one long strip among the others does not make them tiny; strips among themselves fill their places', () => {
    const thin = { width: 3000, height: 100 }, line = { width: 20000, height: 1 }, high = { width: 100, height: 3000 }, tile = { width: 600, height: 600 };
    for (const long of [thin, line, high]) for (let n = 2; n <= 6; n++) for (const hasTile of n % 2 ? [true, false] : [false]) {
        const { places } = layout([long, ...Array(n - 1).fill(square), ...(hasTile ? [tile] : [])], { hasTile });
        for (const p of places.slice(1)) assert.ok(Math.min(p.width, p.height) >= 200, `${n} with ${JSON.stringify(long)}: ${JSON.stringify(p)}`);
    }
    for (const long of [strip, thin]) {
        const { places, height } = layout(Array(4).fill(long));
        assert.ok(places[0].width >= 655, `${places[0].width} of 664`);
        assert.strictEqual(height, 2 * places[0].height + 3 * LIMITS.gap, 'no empty space above and below them');
    }
});

// ── Real boards ─────────────────────────────────────────────────────────────

test('two to six pictures, with and without the tile: a WebP that can be seen through, every picture whole and in its place', async () => {
    for (let n = 2; n <= 6; n++) for (const tile of n % 2 ? [TILE, undefined] : [undefined]) {
        const pictures = await Promise.all(COLORS.slice(0, n).map((c) => png(c)));
        const board = await makeBoard(pictures, { tile }), { format, hasAlpha, width, height } = await sharp(board).metadata(), view = await seen(board);
        assert.deepStrictEqual([format, hasAlpha], ['webp', true]);
        const plan = layout([...Array(n).fill({ width: 500, height: 500 }), ...(tile ? [{ width: 600, height: 600 }] : [])], { hasTile: Boolean(tile) });
        assert.deepStrictEqual([width, height], [plan.width, plan.height]);
        plan.places.slice(0, n).forEach((p, i) => whole(view, p, COLORS[i], `${n} pictures, number ${i + 1}`));
        if (tile) { const [x, y] = [plan.places.at(-1).left + plan.places.at(-1).width * 0.1, middle(plan.places.at(-1))[1]]; assert.ok(view.at(x, y)[3] > 250 && view.at(x, y)[2] > view.at(x, y)[1] + 30, `no tile: ${view.at(x, y)}`); }
        clear(view.at(2, 2), 'the background'); clear(view.at(width / 2, height / 2), 'the gap in the middle');
    }
});
test('different shapes: each one whole, in its own shape, in the middle of its place', async () => {
    const sizes = [[640, 360], [300, 650], [500, 500], [900, 200]];
    const view = await seen(await makeBoard(await Promise.all(sizes.map(([w, h], i) => png(COLORS[i], w, h)))));
    layout(sizes.map(([width, height]) => ({ width, height }))).places.forEach((p, i) => whole(view, p, COLORS[i], `number ${i + 1}`));
});
test('PNG, JPEG, WebP and GIF, also grey, with few colors, 16 bits deep or made for printing', async () => {
    const kinds = {
        png: plain(RED).png(), jpeg: plain(RED).jpeg({ quality: 95 }), 'progressive jpeg': plain(RED).jpeg({ quality: 95, progressive: true }), webp: plain(RED).webp({ quality: 95 }), gif: plain(RED).gif(),
        'few colors': plain(RED).png({ palette: true }), 'interlaced png': plain(RED).png({ progressive: true }), '16 bits': plain(RED).toColourspace('rgb16').png(), cmyk: plain(RED).toColourspace('cmyk').jpeg({ quality: 95 }),
        grey: plain([90, 90, 90]).toColourspace('b-w').png(), 'grey jpeg': plain([90, 90, 90]).toColourspace('b-w').jpeg({ quality: 95 }),
    };
    const place = layout(Array(2).fill({ width: 500, height: 500 })).places[0];
    for (const [kind, made] of Object.entries(kinds)) {
        const view = await seen(await makeBoard([await made.toBuffer(), await png(BLUE)]));
        const dot = view.at(...middle(place));
        if (kind === 'cmyk') assert.ok(dot[3] > 250 && dot[0] > 150 && dot[1] < 110 && dot[2] < 110, `${kind}: ${dot}`);              // ink has other reds
        else whole(view, place, /grey/.test(kind) ? [90, 90, 90] : RED, kind);
    }
});
test('a photo that a phone stored lying down stands upright', async () => {
    const lying = await sharp(Buffer.concat([Buffer.alloc(300 * 200 * 3, Buffer.from(RED)), Buffer.alloc(300 * 200 * 3, Buffer.from(GREEN))]), { raw: { width: 300, height: 400, channels: 3 } }).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toBuffer();
    const view = await seen(await makeBoard([lying, await png(BLUE, 400, 300)])), [p] = layout(Array(2).fill({ width: 400, height: 300 })).places;
    assert.strictEqual(view.width, layout(Array(2).fill({ width: 400, height: 300 })).width, 'it counts as wide, not as tall');
    near(view.at(p.left + p.width * 0.75, p.top + p.height / 2), RED, 'the top of the stored picture is on the right');
    near(view.at(p.left + p.width * 0.25, p.top + p.height / 2), GREEN, 'and its bottom on the left');
});
test('soft corners for a picture that fills its square; one with see-through corners keeps its own shape', async () => {
    const round = (x, y) => (Math.hypot(x - 249.5, y - 249.5) < 240 ? 255 : 0), veil = () => 120;
    const view = await seen(await makeBoard([await png(RED), await png(GREEN, 500, 500, { frame: 0, alpha: round }), await png(BLUE, 500, 500, { frame: 0, alpha: veil }), await png(GOLD)]));
    const { places: [a, b, c, d], radius } = layout(Array(4).fill({ width: 500, height: 500 }));
    assert.ok(radius > 20 && radius < 40);
    for (const p of [a, d]) for (const [x, y, dx, dy] of [[p.left, p.top, 1, 1], [p.left + p.width - 1, p.top, -1, 1], [p.left, p.top + p.height - 1, 1, -1], [p.left + p.width - 1, p.top + p.height - 1, -1, -1]]) {
        clear(view.at(x + dx, y + dy), 'the corner');
        assert.ok(view.at(x + dx * radius, y + dy)[3] > 240 && view.at(x + dx, y + dy * radius)[3] > 240 && view.at(x + dx * radius * 0.4, y + dy * radius * 0.4)[3] > 240, 'and nothing but the corner');
    }
    clear(view.at(b.left + b.width * 0.1, b.top + b.height * 0.1), 'outside the circle');
    near(view.at(...middle(b)), GREEN, 'the circle');
    for (const [x, y] of [middle(c), [c.left + 2, c.top + 2]]) assert.ok(Math.abs(view.at(x, y)[3] - 120) < 8, `half see-through stays half see-through: ${view.at(x, y)}`);
});
test('beside icons with a margin and round corners the tile for Other has the same shape, so it does not look larger than they do', async () => {
    const icon = (margin, r) => (x, y) => { const lo = margin + r, hi = 499 - margin - r, dx = Math.max(lo - x, 0, x - hi), dy = Math.max(lo - y, 0, y - hi); return Math.hypot(dx, dy) <= r ? 255 : 0; };
    const icons = await Promise.all([RED, GREEN, BLUE].map((c) => png(c, 500, 500, { frame: 0, alpha: icon(30, 100) })));
    const p = layout([...Array(3).fill({ width: 500, height: 500 }), { width: 600, height: 600 }], { hasTile: true }).places.at(-1), margin = p.width * 0.06;
    const view = await seen(await makeBoard(icons, { tile: TILE })), [, cy] = middle(p);
    clear(view.at(p.left + margin - 5, cy), 'the margin'); assert.ok(view.at(p.left + margin + 5, cy)[3] > 240, 'the tile begins where the icons begin');
    clear(view.at(p.left + margin + 15, p.top + margin + 15), 'its corners are round too');
    // One picture without a margin is enough, and the tile fills its place.
    const full = await seen(await makeBoard([...icons.slice(1), await png(GOLD)], { tile: TILE }));
    assert.ok(full.at(p.left + 3, cy)[3] > 240);
});
test('nothing that was written into a picture is on the board', async () => {
    const told = await plain(RED).withExif({ IFD0: { Copyright: 'SECRET PLACE', ImageDescription: 'SECRET PLACE' } }).jpeg().toBuffer();
    assert.ok(told.includes('SECRET PLACE'));
    const board = await makeBoard([told, await png(BLUE)]);
    assert.ok(!board.includes('SECRET') && !board.includes('Exif') && !board.includes('ICCP'));
});
test('pure noise in the largest size stays within the limits; a tight one is kept too, or it says that it cannot be', async () => {
    let n = 1;
    const noise = await sharp(Buffer.from(Uint8Array.from({ length: 1000 * 1000 * 3 }, () => (n = (n * 48271) % 2147483647) & 255)), { raw: { width: 1000, height: 1000, channels: 3 } }).png().toBuffer();
    const six = Array(6).fill(noise), board = await makeBoard(six), { width, height } = await sharp(board).metadata();
    assert.ok(board.length <= LIMITS.bytes && width <= 1400 && height <= 2104, `${board.length} bytes, ${width}x${height}`);
    const tight = Math.round(board.length * 0.75);
    assert.ok((await makeBoard(six, { maxBytes: tight })).length <= tight);
    assert.strictEqual(await reason(makeBoard(six, { maxBytes: 20_000 })), 'it comes out too large');
    for (const none of [0, -5]) assert.match(await reason(makeBoard(six, { maxBytes: none })), /no room left/);
});

// ── What cannot be a board ──────────────────────────────────────────────────

test('a picture that moves, is broken, is none, or is one of another kind: a reason in plain words that says which', async () => {
    const good = await png(GREEN), frames = Buffer.concat(COLORS.slice(0, 3).map((c) => Buffer.alloc(100 * 100 * 3, Buffer.from(c))));
    const moving = (kind) => sharp(frames, { raw: { width: 100, height: 300, channels: 3, pageHeight: 100 } })[kind]({ loop: 0 }).toBuffer();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="red"/></svg>');
    const cut = await png(RED, 900, 900, { alpha: (x, y) => (x * y) % 256 }), half = cut.subarray(0, cut.length >> 1);
    const wrong = Buffer.from(cut); wrong.fill(0x55, wrong.length >> 1, (wrong.length >> 1) + 400);
    for (const [what, data, why] of [
        ['a GIF that moves', await moving('gif'), /^picture 2: it moves, and a board cannot$/], ['a WebP that moves', await moving('webp'), /^picture 2: it moves, and a board cannot$/],
        ['words', Buffer.from('not a picture at all'), /^picture 2: it cannot be read$/], ['nothing', Buffer.alloc(0), /^picture 2: it cannot be read$/],
        ['an SVG', svg, /^picture 2: it cannot be read$/], ['a TIFF', await plain(RED).tiff().toBuffer(), /^picture 2: it cannot be read$/],
        ['half a PNG', half, /^picture 2: it is broken/], ['a damaged PNG', wrong, /^picture 2: it is broken/],
    ]) assert.match(await reason(makeBoard([good, data, good])), why, what);
    assert.match(await reason(makeBoard([good, good, good], { tile: Buffer.from('x') })), /^the tile for Other: it cannot be read$/);
    for (const n of [0, 1, 7]) assert.match(await reason(makeBoard(Array(n).fill(good))), /2 to 6/);
    assert.ok(await makeBoard([good, good]), 'and the next one works');
});
test('a small file that would unpack to a giant picture is refused by its size, before anything is unpacked', async () => {
    const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
    const chunk = (name, data) => { const all = Buffer.concat([Buffer.from(name), data]); return Buffer.concat([u32(all.length - 4), all, u32(zlib.crc32(all))]); };
    const giant = (width, height, interlaced = 0) => Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', Buffer.concat([u32(width), u32(height), Buffer.from([8, 6, 0, 0, interlaced])])), chunk('IDAT', zlib.deflateSync(Buffer.alloc(1e6))), chunk('IEND', Buffer.alloc(0))]);
    const good = await png(GREEN);
    // The last three have few dots, but one of their lines takes a lot of memory: 9,900,000 dots in a row took several GB.
    for (const [w, h, laced] of [[30000, 30000, 0], [8000, 6300, 0], [5000, 5000, 1], [9_900_000, 5, 0], [20_001, 100, 0], [100, 20_001, 0]]) {
        const start = Date.now();
        assert.strictEqual(await reason(makeBoard([giant(w, h, laced), good])), 'picture 1: it is too large', `${w}x${h}`);
        assert.ok(Date.now() - start < 3000);
    }
});
test('whatever takes too long is ended, and the next board is made', async () => {
    const hangs = path.join(folder, 'hangs.js'), good = await png(GREEN);
    // It ends by itself after 10 seconds. Killed in the middle, this test could not end it, and one ran on a full core for 20 hours.
    fs.writeFileSync(hangs, `require('fs').writeFileSync(${JSON.stringify(path.join(folder, 'pid'))}, String(process.pid)); const end = Date.now() + 10000; while (Date.now() < end);`);
    const start = Date.now();
    assert.strictEqual(await reason(makeBoard([good, good], { ms: 400, script: hangs })), 'it took longer than 0.4 seconds');
    assert.ok(Date.now() - start < 3000);
    const pid = Number(fs.readFileSync(path.join(folder, 'pid'), 'utf8'));
    assert.throws(() => process.kill(pid, 0), /ESRCH/, 'nothing goes on in the background');
    assert.ok(await makeBoard([good, good]));
});
test('the drawing crashes, or the package is not there: only a reason comes back', async () => {
    const good = await png(GREEN), crashes = path.join(folder, 'crashes.js');
    fs.writeFileSync(crashes, "process.kill(process.pid, 'SIGSEGV'); setTimeout(() => {}, 5000);");
    assert.strictEqual(await reason(makeBoard([good, good], { script: crashes })), 'the program that draws it stopped (SIGSEGV)');
    // The same files in a folder without node_modules.
    for (const name of ['draw-apart.js', 'vote-board.js', 'vote-board-draw.js']) fs.copyFileSync(path.join(__dirname, '..', 'lib', name), path.join(folder, name));
    assert.strictEqual(await reason(makeBoard([good, good], { script: path.join(folder, 'vote-board-draw.js') })), 'the package sharp is missing');
    assert.match(await reason(makeBoard([good, good], { script: path.join(folder, 'nowhere.js') })), /\S/);
});
test('the drawing does not get the secrets of the bot, one board is drawn at a time, and the bot itself never loads the library', async () => {
    const good = await png(GREEN), spy = path.join(folder, 'spy.js'), log = path.join(folder, 'log');
    fs.writeFileSync(spy, `const fs = require('fs'); fs.appendFileSync(${JSON.stringify(log)}, 'in ' + Object.keys(process.env).join() + '\\n'); process.stdin.resume(); setTimeout(() => { fs.appendFileSync(${JSON.stringify(log)}, 'out\\n'); process.exit(1); }, 60);`);
    process.env.DISCORD_TOKEN = process.env.OPENAI_API_KEY = 'secret';
    try { await Promise.all([1, 2, 3].map(() => reason(makeBoard([good, good], { script: spy })))); }
    finally { delete process.env.DISCORD_TOKEN; delete process.env.OPENAI_API_KEY; }
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n');
    assert.deepStrictEqual(lines.map((l) => l.split(' ')[0]), ['in', 'out', 'in', 'out', 'in', 'out']);
    assert.ok(lines.every((l) => !/DISCORD|OPENAI|KEY|TOKEN/.test(l)), lines[0]);
    const loaded = execFileSync(process.execPath, ['-e', `const { makeBoard } = require(${JSON.stringify(require.resolve('../lib/vote-board'))}); const p = Buffer.from(${JSON.stringify(good.toString('base64'))}, 'base64'); makeBoard([p, p]).then((b) => console.log(b.length > 100, Object.keys(require.cache).filter((f) => /node_modules|vote-board-draw/.test(f)).length))`], { encoding: 'utf8' });
    assert.strictEqual(loaded.trim(), 'true 0');
});
test('the bot goes on with its other work while a board is drawn', async () => {
    const large = await sharp(await png(RED, 1000)).resize(3000, 3000).png().toBuffer();
    let last = performance.now(), longest = 0;
    const beat = setInterval(() => { longest = Math.max(longest, performance.now() - last); last = performance.now(); }, 1);
    const start = performance.now();
    try { await makeBoard(Array(6).fill(large)); } finally { clearInterval(beat); }
    const total = performance.now() - start;
    assert.ok(longest < total / 3, `it stood still for ${Math.round(longest)} of ${Math.round(total)} ms`);
});
test('the package is pinned, and the lockfile has its files for the server too', () => {
    const root = path.join(__dirname, '..', '..'), { dependencies } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')), { packages } = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
    assert.match(dependencies.sharp, /^\d+\.\d+\.\d+$/);
    for (const name of ['sharp', '@img/sharp-linux-x64', '@img/sharp-libvips-linux-x64', '@img/sharp-darwin-arm64']) assert.ok(packages[`node_modules/${name}`]?.integrity, `${name} is not in package-lock.json`);
    assert.strictEqual(packages['node_modules/@img/sharp-linux-x64'].version, dependencies.sharp);
});

(async () => {
    process.exitCode = 1;                                // a test that waits forever ends the process without a word, and that must not look like a pass
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.stack}`); }
    }
    fs.rmSync(folder, { recursive: true, force: true });
    console.log(failed ? `\n${failed} of ${tests.length} FAILED` : `\nAll ${tests.length} passed`);
    process.exitCode = failed ? 1 : 0;
})();
