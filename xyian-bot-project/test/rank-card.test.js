'use strict';

// The rank card: what is on it, the letters, the drawing, and what is kept. Run:
//   node xyian-bot-project/test/rank-card.test.js
//
// The drawings are real, through the process that lib/rank-card.js starts, and the test looks at the dots that come out.
// Every avatar in here is made in here.
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const A = require('../lib/achievements');
const { buildTracks } = require('../lib/achievement-tracks');
const { makeBoard } = require('../lib/vote-board');
const R = require('../lib/rank-card');
const { library, drawable, fitName, widthOf, LETTERS } = require('../lib/rank-card-draw');

const { LAYOUT: L, RANKS, LIMITS } = R;
const ART = path.join(__dirname, '..', 'assets', 'rank-card');
const TRACKS = buildTracks({ strategy: ['s'], communityExclude: [], crossServer: 'x', clips: 'c', dabCorner: 'd', archAi: 'a', runeBuilds: 'r', guildHalls: ['g'] });
const LADDER = [R.BASE_RANK, ...TRACKS.community.tiers.map((t) => t.role)];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'rank-card-'));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const reason = (promise) => promise.then(() => 'it was made', (e) => e.message);

/** The community with these points, by id. */
function community(points) {
    const state = A.emptyState();
    for (const [id, msgs] of Object.entries(points)) A.ensureUser(state, 'community', id, `${id}_name`).msgs = msgs;
    return state;
}
const cardFor = (id, state, { hide, ...more } = {}) => R.cardOf({ id, name: 'Mira', view: A.rankView(state, TRACKS, id, { hide }), board: A.leaderboard(state, TRACKS, 'community', Infinity), ...more });
const allWords = (card) => [...card.points, card.next, ...card.badges, ...card.place];

// ── What is on it ───────────────────────────────────────────────────────────

test('every rank of the ladder has a card, with all its pictures, and there is no picture for a rank that is gone', () => {
    assert.deepStrictEqual(Object.keys(RANKS), LADDER, 'a new rank needs a look in RANKS and in scripts/make-rank-card-art.js');
    const wanted = [...Object.values(RANKS).flatMap(({ key }) => ['back', 'ring', 'bar'].map((part) => `${part}-${key}.webp`)), 'month.webp', 'letters-bold.png', 'letters-plain.png', 'letters.json', 'OFL.txt'];
    assert.deepStrictEqual(fs.readdirSync(ART).sort(), wanted.sort());
    assert.match(fs.readFileSync(path.join(ART, 'OFL.txt'), 'utf8'), /Montserrat[^]*SIL OPEN FONT LICENSE Version 1\.1/, 'the licence of the font stays beside its letters');
});
test('the numbers on it: points, how many more, badges, and the same place as on the leaderboard', () => {
    const state = community({ ana: 6000, ben: 1852, cal: 300, dee: 99, eve: 0 });
    state.tracks.community.users.ben.unlocked = { 'first-words': 'x', regular: 'x', 'tier:Arch Veteran': 'x' };
    const { badges, ...ben } = cardFor('ben', state);
    assert.deepStrictEqual(ben, { rank: 'Arch Veteran', name: 'Mira', month: false, points: ['1,852', '/ 5,000 points'], next: '3,148 more to Arch Warlord', part: 1852 / 5000, place: ['#2', 'of 4'] });
    const { unlocked, total } = A.rankView(state, TRACKS, 'ben').badges;
    assert.deepStrictEqual(badges, [String(unlocked), `of ${total}`]);
    assert.strictEqual(unlocked, 2, 'a rank is no badge');
    assert.deepStrictEqual([cardFor('dee', state).rank, cardFor('dee', state).next, cardFor('dee', state).place], ['ArchAddict', '1 more to Arch Tactician', ['#4', 'of 4']]);
    for (const [i, { userId }] of A.leaderboard(state, TRACKS, 'community', 4).entries()) assert.strictEqual(cardFor(userId, state).place[0], `#${i + 1}`);
});
test('somebody new, somebody at the top, and a rank from when it needed less', () => {
    const state = community({ ana: 21480, ben: 60, eve: 0 });
    for (const id of ['nobody', 'eve']) assert.deepStrictEqual(cardFor(id, state), { rank: 'ArchAddict', name: 'Mira', month: false, points: ['0', '/ 100 points'], next: '100 more to Arch Tactician', part: 0, badges: ['0', cardFor(id, state).badges[1]], place: ['', 'none yet'] });
    const top = cardFor('ana', state);
    assert.deepStrictEqual([top.rank, top.points, top.next, top.part], ['Arch Legend', ['21,480', 'points'], 'The highest rank there is!', 1]);
    state.tracks.community.users.ben.unlocked['tier:Arch Tactician'] = 'x';
    const old = cardFor('ben', state);
    assert.deepStrictEqual([old.rank, old.points, old.next, old.part], ['Arch Tactician', ['60', '/ 300 points'], '240 more to Arch Veteran', 0.2]);
    assert.ok(!JSON.stringify([top, old]).match(/undefined|null|NaN/));
});
test('what a channel hides is not counted on the card either', () => {
    const state = community({ ana: 400 });
    const all = cardFor('ana', state).badges[1], some = cardFor('ana', state, { hide: ['thanked', ...A.QUIZ_STATS] }).badges[1];
    assert.strictEqual(Number(all.slice(3)) - Number(some.slice(3)), 9, '6 for thanks and 3 for the quiz');
});
test('a rank without a look is no card, and says which', () => {
    const view = { tracks: [{ ladder: { pts: 5, current: { role: 'Arch Emperor' }, next: null } }], badges: { unlocked: 0, total: 0 } };
    assert.throws(() => R.cardOf({ id: 'a', name: 'a', view }), /no card for the rank Arch Emperor/);
});

// ── The letters ─────────────────────────────────────────────────────────────

test('every sign the card itself can need is on both sheets, and every text has room', () => {
    for (const [i, { threshold }] of [{ threshold: 0 }, ...TRACKS.community.tiers].entries()) {
        for (const pts of [threshold, threshold + 1, threshold + 88]) {
            const card = cardFor('ana', community({ ana: pts, ...Object.fromEntries(Array.from({ length: 998 }, (_, k) => [`o${k}`, 1 + k * 30])) }));
            assert.strictEqual(card.rank, LADDER[i]);
            for (const text of allWords(card)) for (const c of text.replaceAll(' ', '')) for (const font of [LETTERS.bold, LETTERS.plain]) assert.ok(font.signs[c], `${c} in "${text}"`);
            assert.ok(widthOf(card.next, LETTERS.plain, L.next.size) <= L.right.width, card.next);
            for (const [field, size, room] of [['points', L.points, L.right.width], ['badges', L.value, L.badges.width - 2 * L.value.x], ['place', L.value, L.place.width - 2 * L.value.x]]) {
                const [large, small] = card[field];
                assert.ok(widthOf(large, LETTERS.bold, size.size) + size.size * .22 + widthOf(small, LETTERS.plain, size.small) <= room * 1.12, `${field}: ${large} ${small}`);
            }
        }
    }
});
test('nothing is so small that it cannot be read at the 360 dots of a phone', () => {
    const small = [L.name.least, L.rank.size, L.points.size, L.points.small, L.next.size, L.value.size, L.value.small];
    assert.ok(Math.min(...small) * 360 / L.width >= 11, String(Math.min(...small)));
    assert.ok(Math.min(...Object.values(LETTERS).filter((f) => f.em).map((f) => f.em)) >= Math.max(...small), 'letters only ever get smaller than on the sheet, or they would be blurred');
});
test('a name: signs we do not have are left out, letters in fancy forms are read, and too little left is no name', () => {
    for (const [name, shown] of [
        ['Mira', 'Mira'], ['Lady Rowan', 'Lady Rowan'], ['  a \n b  ', 'a b'], ['Žofie Đặng', 'Žofie Đặng'], ['Müller & Söhne', 'Müller & Söhne'], ['Иван Ёж', 'Иван Ёж'], ['x_X-[42]-X_x', 'x_X-[42]-X_x'],
        ['🔥 Kévin 👑', 'Kévin'], ['K🔥ng', 'Kng'], ['🔥', ''], ['', ''], ['---', '---'], ['~✦~', ''],
        ['𝓚𝔂𝓵𝓮', 'Kyle'], ['Ｎｏｖａ', 'Nova'], ['ᴅʀᴀɢᴏɴ', 'DRAGON'], ['ǎbc', 'abc'], ['a\u0301bc', 'ábc'], ['Z\u0335\u0321a\u0336\u0322l\u0334go', 'Zalgo'], ['a\u200bb', 'ab'],
        ['雷神の弓', ''], ['雷神 Bo', ''], ['Bow 弓', 'Bow'], ['محمد', ''], ['ab雷神', ''], ['1️⃣Ace', '1Ace'],
    ]) assert.strictEqual(drawable(name), shown, name);
});
test('a long name gets smaller, and then its end is cut; it always fits', () => {
    assert.deepStrictEqual(fitName('Mira'), { text: 'Mira', size: L.name.size });
    const longer = fitName('Wolfgang Amadeus Müller');
    assert.ok(longer.text === 'Wolfgang Amadeus Müller' && longer.size < L.name.size && longer.size >= L.name.least);
    for (const name of ['W'.repeat(32), 'xX_TheUnbreakableDragonSlayer_Xx', 'i'.repeat(32), 'Wolfgang Amadeus Müller', 'M M M M M M M M M M M M M M M M', 'Mira']) {
        const { text, size } = fitName(name);
        assert.ok(widthOf(text, LETTERS.bold, size) <= L.name.width, name);
        assert.ok(text === name || (text.endsWith('…') && size === L.name.least && !/ …$/.test(text)), text);
    }
});
test('no font is used: the library may neither write a text nor read an SVG here, and nothing asks it to', async () => {
    // In a process of its own, because it is forbidden there for good.
    const code = `const { library } = require(${JSON.stringify(require.resolve('../lib/rank-card-draw'))}); const sharp = library(); const no = (p) => p.then(() => 'works', () => 'forbidden');
        (async () => console.log(await no(sharp({ text: { text: 'Mira' } }).png().toBuffer()), await no(sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><text>a</text></svg>')).png().toBuffer()), await no(sharp(Buffer.alloc(300), { raw: { width: 10, height: 10, channels: 3 } }).composite([{ input: { text: { text: 'a' } } }]).png().toBuffer()), await no(sharp(Buffer.alloc(300), { raw: { width: 10, height: 10, channels: 3 } }).png().toBuffer())))()`;
    assert.strictEqual(execFileSync(process.execPath, ['-e', code], { encoding: 'utf8' }).trim(), 'forbidden forbidden forbidden works');
    assert.strictEqual(typeof library, 'function');
    const source = fs.readFileSync(require.resolve('../lib/rank-card-draw'), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');
    assert.doesNotMatch(source, /<svg|<text|text:\s*\{|fontfile|font-family/i);
});

// ── The drawing ─────────────────────────────────────────────────────────────

const BLUE = [20, 60, 240], RED = [230, 30, 30];
const plain = (color, side = 512) => sharp({ create: { width: side, height: side, channels: 3, background: { r: color[0], g: color[1], b: color[2] } } });
const avatar = (color) => plain(color).webp().toBuffer();
async function seen(picture) {
    const { data, info } = await sharp(picture).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { ...info, data, at: (x, y) => [...data.subarray((Math.round(y) * info.width + Math.round(x)) * 4, (Math.round(y) * info.width + Math.round(x)) * 4 + 4)] };
}
const near = (dot, color, off = 30) => color.every((v, k) => Math.abs(dot[k] - v) <= off);
/** How much two cards differ inside a box, from 0 to 255 for each dot. */
function apart(a, b, { x, y, width, height }) {
    let sum = 0;
    for (let yy = y; yy < y + height; yy += 2) for (let xx = x; xx < x + width; xx += 2) sum += Math.max(...a.at(xx, yy).slice(0, 3).map((v, k) => Math.abs(v - b.at(xx, yy)[k])));
    return sum / (width * height / 4);
}
const draw = (card, face = null, more = {}) => R.drawCard(card, face, { ms: 20_000, ...more });
const base = (change = {}) => ({ ...cardFor('ana', community({ ana: 1000 })), ...change });
const NAME = { x: L.right.x, y: L.name.y - 62, width: 676, height: 70 };

test('every rank: a WebP in the right size with see-through corners, the avatar inside the ring and nowhere else', async () => {
    const face = await avatar(BLUE), backs = [];
    for (const rank of LADDER) {
        const view = await seen(await draw(base({ rank }), face)), { x, y, r } = L.avatar;
        assert.deepStrictEqual([view.width, view.height], [L.width, L.height]);
        for (const [cx, cy] of [[1, 1], [L.width - 2, 1], [1, L.height - 2], [L.width - 2, L.height - 2]]) assert.ok(view.at(cx, cy)[3] < 5, `${rank}: a corner is filled`);
        for (const [dx, dy] of [[0, 0], [0, -r + 12], [-r + 12, 0], [r - 12, 0]]) assert.ok(near(view.at(x + dx, y + dy), BLUE), `${rank}: the avatar at ${dx},${dy} is ${view.at(x + dx, y + dy)}`);
        for (const [dx, dy] of [[-r * .96, -r * .96], [r * .96, -r * .96], [-r * .96, r * .96], [r + 14, 0], [0, r + 60]]) assert.ok(!near(view.at(x + dx, y + dy), BLUE), `${rank}: the avatar is outside of the ring`);
        backs.push(view);
    }
    for (let i = 1; i < backs.length; i++) assert.ok(apart(backs[i], backs[i - 1], { x: 0, y: 0, width: L.width, height: L.height }) > 12, `${LADDER[i]} looks like ${LADDER[i - 1]}`);
});
test('the bar is as full as the numbers say: empty, a little, half, whole', async () => {
    const y = L.bar.y + L.bar.height * .7, at = (part) => L.bar.x + L.bar.width * part, dark = ([r, g, b]) => r + g + b < 170;
    for (const [part, full, empty] of [[0, [], [.02, .1, .5, .97]], [.001, [.03], [.12, .5, .97]], [.5, [.03, .25, .44], [.56, .8, .97]], [1, [.03, .5, .9, .98], []]]) {
        const view = await seen(await draw(base({ rank: 'Arch Veteran', part })));
        for (const p of full) assert.ok(!dark(view.at(at(p), y)), `${part}: empty at ${p}`);
        for (const p of empty) assert.ok(dark(view.at(at(p), y)), `${part}: ${view.at(at(p), y)} at ${p}`);
    }
});
test('the name is on it, the numbers are too, and each of them changes only its own place', async () => {
    const a = await seen(await draw(base({ name: 'Mira' })));
    const none = await seen(await draw(base({ name: '雷神の弓' }))), long = await seen(await draw(base({ name: 'W'.repeat(32) })));
    assert.ok(apart(a, none, { ...NAME, width: 180 }) > 60, 'the name');
    assert.ok(apart(a, none, { x: L.badges.x, y: L.badges.y, width: 700, height: 130 }) < 2, 'and nothing else');
    assert.ok(apart(long, none, NAME) > 40);
    assert.ok(apart(long, none, { x: L.right.x + L.right.width, y: 60, width: 56, height: 90 }) < 2, 'a long one stays inside');
    for (const [field, change, place] of [['badges', ['99', 'of 116'], L.badges], ['place', ['#7', 'of 20'], L.place], ['next', '77 more to Arch Legend', { x: L.right.x, y: L.next.y - 36, width: 600, height: 40 }], ['points', ['7', '/ 8 points'], { x: L.right.x, y: L.points.y - 42, width: 460, height: 44 }]]) {
        const other = await seen(await draw(base({ name: 'Mira', [field]: change })));
        assert.ok(apart(a, other, place) > 3, field);
        assert.ok(apart(a, other, { ...NAME, width: 180 }) < 2, `${field} changes the name`);
    }
});
test('the Member of the Month has a ribbon and a wreath, and still the own rank', async () => {
    const face = await avatar(RED), without = await seen(await draw(base({ rank: 'Arch Warlord' }), face)), month = await seen(await draw(base({ rank: 'Arch Warlord', month: true }), face));
    assert.ok(apart(month, without, L.ribbon) > 60, 'the ribbon');
    assert.ok(apart(month, without, { x: 40, y: 150, width: 50, height: 200 }) > 25, 'the wreath');
    assert.ok(apart(month, without, { x: L.right.x + 10, y: 80, width: 600, height: 530 }) < 2, 'the words are the same');
    assert.ok(near(month.at(L.avatar.x, L.avatar.y), RED), 'it does not cover the face');
});
test('avatars as PNG, JPEG, WebP and GIF, small, wide and half see-through', async () => {
    const { x, y, r } = L.avatar;
    for (const [kind, face] of [['png', await plain(RED).png().toBuffer()], ['jpeg', await plain(RED).jpeg().toBuffer()], ['gif', await plain(RED).gif().toBuffer()], ['small', await plain(RED, 64).png().toBuffer()], ['wide', await sharp({ create: { width: 600, height: 200, channels: 3, background: { r: 230, g: 30, b: 30 } } }).png().toBuffer()]]) {
        const view = await seen(await draw(base(), face));
        for (const [dx, dy] of [[0, 0], [0, -r + 12], [-r + 12, 0]]) assert.ok(near(view.at(x + dx, y + dy), RED), `${kind}: ${view.at(x + dx, y + dy)}`);
    }
    const clear = await sharp({ create: { width: 200, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    assert.ok((await seen(await draw(base(), clear))).at(x, y)[3] > 250, 'the card itself is never see-through there');
});
test('an avatar that is broken, too large or something else: a reason, and the next card is made', async () => {
    const huge = await plain(RED, 1500).png().toBuffer();
    for (const bad of [Buffer.from('no picture'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="99" height="99"/>'), huge, (await plain(RED).png().toBuffer()).subarray(0, 300)]) assert.match(await reason(draw(base(), bad)), /^the avatar cannot be used/);
    assert.match(await reason(draw(base({ rank: 'Arch Emperor' }))), /no card for the rank/);
    assert.ok((await draw(base())).length < LIMITS.bytes / 4, 'and a normal one is far from the limit');
});
test('whatever takes too long is ended, a crash is only a reason, and nothing secret goes into that process', async () => {
    const hangs = path.join(folder, 'hangs.js'), crashes = path.join(folder, 'crashes.js'), spy = path.join(folder, 'spy.js');
    // It ends by itself after 10 seconds. Killed in the middle, this test could not end it, and one ran on a full core for 20 hours.
    fs.writeFileSync(hangs, 'const end = Date.now() + 10000; while (Date.now() < end);');
    fs.writeFileSync(crashes, "process.kill(process.pid, 'SIGSEGV'); setTimeout(() => {}, 5000);");
    fs.writeFileSync(spy, 'process.stdout.write(Object.keys(process.env).join());');
    const start = Date.now();
    assert.strictEqual(await reason(draw(base(), null, { ms: 400, script: hangs })), 'it took longer than 0.4 seconds');
    assert.ok(Date.now() - start < 3000);
    assert.strictEqual(await reason(draw(base(), null, { script: crashes })), 'the program that draws it stopped (SIGSEGV)');
    process.env.DISCORD_TOKEN = 'secret';
    try { assert.doesNotMatch(String(await draw(base(), null, { script: spy })), /TOKEN|KEY/); } finally { delete process.env.DISCORD_TOKEN; }
});
test('the bot never loads the library or the drawing itself', () => {
    const out = execFileSync(process.execPath, ['-e', `const R = require(${JSON.stringify(require.resolve('../lib/rank-card'))}); R.drawCard(${JSON.stringify(base())}, null, { ms: 20000 }).then((b) => console.log(b.length > 1000, Object.keys(require.cache).filter((f) => /node_modules|rank-card-draw|letters/.test(f)).length))`], { encoding: 'utf8' });
    assert.strictEqual(out.trim(), 'true 0');
});

test('every picture that a text about the card names is there', () => {
    const root = path.join(__dirname, '..'), art = fs.readdirSync(path.join(root, 'assets', 'rank-card')), named = [];
    for (const file of ['lib/rank-card.js', 'lib/rank-card-draw.js', 'scripts/make-rank-card-art.js', 'scripts/make-rank-card-letters.js', 'scripts/README.md']) {
        for (const [name] of fs.readFileSync(path.join(root, file), 'utf8').matchAll(/\b(?:letters|back|ring|bar|month)(?:-(?:\*|\$\{[^}]*\}))?\.(?:webp|png|json)\b/g)) named.push([file, name]);
    }
    assert.ok(named.length > 8, `only ${named.length} found`);
    for (const [file, name] of named) {
        const like = new RegExp(`^${name.replace('.', '\\.').replace(/\*|\$\{[^}]*\}/, '[a-z]+')}$`);
        assert.ok(art.some((there) => like.test(there)), `${file} names ${name}`);
    }
});

// ── What is kept ────────────────────────────────────────────────────────────

const URL_A = 'https://cdn.discordapp.com/avatars/1/a.webp?size=512';
/** Cards whose drawing only counts. `take`: how long one takes. */
function counting({ take = 5, limits = {}, loadAvatar = async () => Buffer.from('face'), fail = null } = {}) {
    const drawn = [], clock = { at: 1000 };
    const cards = R.createRankCards({ now: () => clock.at, loadAvatar, limits: { ...LIMITS, ...limits }, draw: async (card, face) => { drawn.push([card.points[0], face && String(face)]); await new Promise((done) => setTimeout(done, take)); if (fail) throw new Error(fail); return Buffer.from(`card ${drawn.length}`); } });
    return { ...cards, drawn, clock, ask: (id, change, url = URL_A) => cards.get(id, base(change), url).then(String) };
}
test('ten people who ask for one card at the same moment get the same drawing', async () => {
    const c = counting();
    assert.deepStrictEqual([...new Set(await Promise.all(Array.from({ length: 10 }, () => c.ask('ana'))))], ['card 1']);
    assert.strictEqual(await c.ask('ana'), 'card 1');
    assert.strictEqual(c.drawn.length, 1);
});
test('never an old card: a new number, name, avatar or ribbon is a new drawing, at once', async () => {
    const c = counting();
    await c.ask('ana');
    for (const [change, url] of [[{}, `${URL_A}&other`], [{ points: ['1,001', '/ 5,000 points'] }], [{ name: 'Mirabel' }], [{ month: true }], [{ badges: ['5', 'of 9'] }], [{ place: ['#1', 'of 2'] }], [{}, `${URL_A}&new`]]) {
        const before = c.drawn.length;
        await c.ask('ana', change, url);
        assert.strictEqual(c.drawn.length, before + 1, JSON.stringify(change));
    }
    assert.strictEqual(c.kept.size, 1, 'one for each member, the newest');
    const at = c.drawn.length;
    c.clock.at += LIMITS.keepMs - 1; await c.ask('ana', {}, `${URL_A}&new`); assert.strictEqual(c.drawn.length, at);
    c.clock.at += 1; await c.ask('ana', {}, `${URL_A}&new`); assert.strictEqual(c.drawn.length, at + 1, 'and after some minutes it is gone');
});
test('only so many are kept, and one that went wrong is not', async () => {
    const c = counting({ limits: { keep: 3 }, take: 0 });
    for (const id of ['a', 'b', 'c', 'd', 'e']) await c.ask(id);
    assert.deepStrictEqual([...c.kept.keys()], ['c', 'd', 'e']);
    const bad = counting({ fail: 'no paint' });
    for (const all of [2, 4]) { assert.strictEqual(await reason(bad.ask('ana')), 'no paint'); assert.strictEqual(bad.drawn.length, all, 'with the avatar and without, each time anew'); }
    assert.strictEqual(bad.kept.size, 0);
});
test('a card goes away by itself, each after its own time, also when nobody asks for one again', async () => {
    const keepMs = 400, wait = (ms) => new Promise((done) => setTimeout(done, ms));
    const [only, cards] = [1, 2].map(() => R.createRankCards({ limits: { ...LIMITS, keepMs }, loadAvatar: async () => null, draw: async () => Buffer.from('x') }));
    const until = async (there) => { for (const start = Date.now(); !there();) { assert.ok(Date.now() - start < 5000, 'still kept'); await wait(5); } };
    await only.get('ana', base(), null); assert.strictEqual(only.kept.size, 1);
    await cards.get('ana', base(), null); await cards.get('cal', base(), null);
    await wait(200);
    const later = Date.now();
    await cards.get('ben', base(), null); await cards.get('cal', base({ name: 'Mirabel' }), null);
    await until(() => !cards.kept.has('ana'));
    if (Date.now() < later + keepMs) assert.deepStrictEqual([...cards.kept.keys()], ['ben', 'cal'], 'the new card of Cal stays longer than the one before');
    await until(() => !cards.kept.size); await until(() => !only.kept.size);
    assert.ok(Date.now() >= later + keepMs, 'and none goes too early');
});
test('a card that is not kept any more is out of memory, also when nothing is drawn after it', async () => {
    require('v8').setFlagsFromString('--expose_gc');
    const collect = require('vm').runInNewContext('gc');
    let picture;
    const made = R.createRankCards({ loadAvatar: async () => null, draw: async () => { const drawn = Buffer.alloc(300000, 1); picture = new WeakRef(drawn); return drawn; } });
    await made.get('ana', { name: 'Ana' }, null);
    assert.strictEqual(made.kept.size, 1);
    made.kept.delete('ana');
    for (let n = 0; n < 20 && picture.deref(); n++) { await new Promise((done) => setTimeout(done, 10)); collect(); }
    assert.ok(!picture.deref(), 'the queue still holds the last picture, with a name and an avatar on it');
});
test('whoever has less time left does not wait longer, also not for a card that somebody else asked for', async () => {
    const drawn = [], cards = R.createRankCards({ loadAvatar: async () => null, draw: async (card, face, { ms }) => { drawn.push(ms); await new Promise((done) => setTimeout(done, 1500)); return Buffer.from('x'); } });
    const start = Date.now(), first = cards.get('ana', base(), null);
    assert.strictEqual(await reason(cards.get('ana', base(), null, start + 100)), 'it took longer than 4 seconds');
    assert.ok(Date.now() - start < 1200, `${Date.now() - start} ms`);
    assert.strictEqual(String(await first), 'x', 'and the first one still gets it');
    await cards.get('ben', base(), null, Date.now() + 3000);
    assert.ok(drawn.length === 2 && drawn[1] <= 3000, `the drawing gets the rest: ${drawn}`);
});
test('without the avatar there is still a card, and the next one tries to load it again', async () => {
    let there = false;
    const c = counting({ loadAvatar: async () => { if (!there) throw new Error('gone'); return Buffer.from('face'); } });
    const log = console.log; console.log = () => {};
    try { await c.ask('ana'); } finally { console.log = log; }
    there = true; await c.ask('ana'); await c.ask('ana');
    assert.deepStrictEqual(c.drawn.map((d) => d[1]), [null, 'face']);
});
test('an avatar that stops the drawing: once more without it, and that card is not kept', async () => {
    const card = base(), cards = R.createRankCards({ limits: { ...LIMITS, ms: 20_000 }, loadAvatar: async () => Buffer.from('no picture') }), log = console.log, said = [];
    console.log = (line) => said.push(line);
    try {
        const { x, y } = L.avatar, view = await seen(await cards.get('ana', card, URL_A)), without = await seen(await draw(card));
        assert.ok(apart(view, without, { x: 0, y: 0, width: L.width, height: L.height }) < 1);
        assert.ok(view.at(x, y)[3] > 250, 'the sign of the rank is there');
    } finally { console.log = log; }
    assert.match(said.join(), /without the avatar, because with it: the avatar cannot be used/);
    await new Promise((done) => setTimeout(done, 5));
    assert.strictEqual(cards.kept.size, 0);
});
test('an answer comes in time, also when others are drawn first, and then nothing is drawn for nobody', async () => {
    const real = { ...LIMITS, ms: 150 }, drawn = [];
    const cards = R.createRankCards({ limits: real, loadAvatar: async () => null, draw: async (card) => { drawn.push(card.name); await new Promise((done) => setTimeout(done, 1000)); return Buffer.from('x'); } });
    const start = Date.now(), all = await Promise.all(['a', 'b', 'c'].map((id) => reason(cards.get(id, base({ name: id }), null))));
    assert.ok(Date.now() - start < 900, 'nobody waits longer than the limit');
    assert.deepStrictEqual(all, Array(3).fill('it took longer than 0.15 seconds'));
    await new Promise((done) => setTimeout(done, 1200));
    assert.deepStrictEqual(drawn, ['a'], 'the others were not waited for any more');
});
test('a board of a vote and a card are never drawn at the same time', async () => {
    const spy = path.join(folder, 'both.js'), log = path.join(folder, 'both.log');
    fs.writeFileSync(spy, `const fs = require('fs'); fs.appendFileSync(${JSON.stringify(log)}, 'in\\n'); process.stdin.resume(); setTimeout(() => { fs.appendFileSync(${JSON.stringify(log)}, 'out\\n'); process.stdout.write('x'); process.exit(0); }, 60);`);
    const cards = R.createRankCards({ draw: (card, face, { ms }) => R.drawCard(card, face, { ms, script: spy }) }), one = Buffer.from('p');
    await Promise.all([makeBoard([one, one], { script: spy }), cards.get('a', base(), null), makeBoard([one, one], { script: spy }), cards.get('b', base({ name: 'b' }), null)]);
    assert.deepStrictEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), Array(4).fill(['in', 'out']).flat());
});

// ── The avatar ──────────────────────────────────────────────────────────────

test('an avatar only comes from the picture server of Discord, and only a small one', async () => {
    const real = global.fetch, asked = [];
    const answers = (make) => { global.fetch = async (url, options) => { asked.push([String(url), options.redirect]); return make(options); }; };
    try {
        answers(() => new Response(Buffer.from('face')));
        assert.strictEqual(String(await R.fetchAvatar(URL_A)), 'face');
        for (const url of ['http://cdn.discordapp.com/a.png', 'https://example.com/a.png', 'https://cdn.discordapp.com.example.com/a.png', 'https://cdn.discordapp.com:8443/a.png', 'https://user@example.com/cdn.discordapp.com', 'file:///etc/passwd']) assert.match(await reason(R.fetchAvatar(url)), /not on the picture server/, url);
        assert.deepStrictEqual(asked, [[URL_A, 'error']], 'and nothing else was asked');
        answers(() => new Response('gone', { status: 404 })); assert.match(await reason(R.fetchAvatar(URL_A)), /404/);
        let sent = 0;
        answers(() => new Response(new ReadableStream({ pull(c) { sent++; c.enqueue(Buffer.alloc(100_000)); } })));
        assert.match(await reason(R.fetchAvatar(URL_A, { most: 250_000 })), /too large/);
        assert.ok(sent < 9, `${sent} parts of an endless one were loaded`);
        answers(({ signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason))));
        const start = Date.now(), awake = setInterval(() => {}, 20);             // the clock of the limit alone does not keep a process running
        assert.match(await reason(R.fetchAvatar(URL_A, { ms: 80 })), /timeout/i); clearInterval(awake); assert.ok(Date.now() - start < 1000);
    } finally { global.fetch = real; }
});

// ── The post ────────────────────────────────────────────────────────────────

test('the post: the card without a description, the lines below it, and nobody is pinged', () => {
    const post = R.answer(Buffer.from('x'), base({ month: true }), { userId: 'ana', lines: ['one', null, 'two'] });
    const [gallery, text] = post.components;
    assert.deepStrictEqual(gallery, { type: 12, items: [{ media: { url: `attachment://${R.FILE}` } }] }, 'with a description Discord prints ALT over it');
    assert.strictEqual(text.content, '🏅 <@ana> is **Arch Veteran** and **Member of the Month**\none\ntwo');
    assert.deepStrictEqual([post.files.map((f) => f.name), post.allowedMentions, post.flags], [[R.FILE], { parse: [] }, 1 << 15]);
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
