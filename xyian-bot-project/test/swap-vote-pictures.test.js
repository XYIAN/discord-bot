'use strict';

// Exchanging the pictures inside an open vote. Run:
//   node xyian-bot-project/test/swap-vote-pictures.test.js
//
// The posts are the ones lib/picture-vote.js really makes, turned into what Discord's API returns. The whole script runs
// against a made-up Discord that keeps one message, with everything it writes in a folder of its own. No .env is read.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../lib/picture-vote');
const { parseArgs, typeOf, readVote, problemWith, withFiles, swap } = require('../scripts/swap-vote-pictures');

const NOW = Date.parse('2026-12-23T20:00:00Z');
const [GUILD, CHANNEL, MESSAGE] = ['1', '2', '3'].map((n) => n.repeat(18));
const LINK = `https://discord.com/channels/${GUILD}/${CHANNEL}/${MESSAGE}`;
const CDN = 'https://cdn.discordapp.com/attachments';
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'swap-pictures-'));

/** The first bytes of a PNG of this size, and something that tells it apart from others. */
function png(mark, size = 1024) {
    const head = Buffer.alloc(24);
    head.write('\x89PNG\r\n\x1a\n', 'latin1');
    head.writeUInt32BE(size, 16);
    head.writeUInt32BE(size, 20);
    return Buffer.concat([head, Buffer.from(mark)]);
}
const JPG = Buffer.from('\xff\xd8\xff\xe0 a photo', 'latin1');
const BOARD = Buffer.from('RIFF1234WEBP all in one', 'latin1');
const onDisk = (name, data) => { const file = path.join(folder, name); fs.writeFileSync(file, data); return file; };
const NEW = ['1.png', '2.png', '3.png'].map((name) => `${name}=${onDisk(`new-${name}`, png(`new ${name}`))}`);

const vote = (more = {}) => P.createVote({ id: 'abc1', question: 'New icon?', choices: ['A', 'B', 'C'], days: 7, images: ['1.png', '2.png', '3.png'], guildId: GUILD, channelId: CHANNEL, by: 'ana', now: NOW, ...more });
const pressed = (v, userId, choice, text) => P.cast(v, { userId, choice, text, now: NOW }).vote;
/** As Discord returns it: every part has a number, and every picture a link of its own. */
function returned({ components }, batch = 'old') {
    let n = 0;
    const walk = (x) => (Array.isArray(x) ? x.map(walk) : !x || typeof x !== 'object' ? x : {
        ...(x.type ? { id: ++n } : {}),
        ...Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'media' ? { id: '9'.repeat(18), url: `${CDN}/${batch}/${v.url.split('/').pop()}?ex=1&is=2`, width: 1024, height: 1024, content_type: 'image/png' } : walk(v)])),
    });
    return { id: MESSAGE, components: walk(components), attachments: [] };
}
const post = (v, state = 'open') => returned(P.render(v, { state }));
/** The command to go back, as a shell would read it: ['node', script, ...arguments]. */
const goBack = (printed) => printed.split('\n').at(-1).match(/(?:[^\s"]|"[^"]*")+/g).map((a) => a.replace(/"/g, ''));

/** One message, and what was asked of it. `between` runs before the second look, `answer` can refuse the change. */
function discord(message, { between, answer, makeBoard } = {}) {
    const calls = [], boards = [];
    makeBoard ||= async (pictures, options) => { boards.push({ pictures, options }); return BOARD; };
    let looks = 0;
    const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    const fetch = async (url, { method = 'GET', headers = {}, body } = {}) => {
        calls.push({ method, url, token: headers.Authorization });
        if (url.startsWith(CDN)) return { ok: true, status: 200, arrayBuffer: async () => png(`old ${url.split('?')[0].split('/').pop()}`) };
        if (method === 'GET') { if (++looks === 2 && between) message = between; return json(message); }
        if (answer) return answer(json);
        const sent = JSON.parse(body.get('payload_json'));
        const files = await Promise.all(sent.attachments.map(async ({ id }) => ({ name: body.get(`files[${id}]`).name, type: body.get(`files[${id}]`).type, data: Buffer.from(await body.get(`files[${id}]`).arrayBuffer()) })));
        calls.at(-1).sent = sent;
        calls.at(-1).files = files;
        return json(message = returned(sent, 'new'));
    };
    const patches = () => calls.filter((c) => c.method === 'PATCH');
    return { calls, boards, patches, run: async (...argv) => {
        const lines = [], keepIn = fs.mkdtempSync(path.join(folder, 'kept-'));
        const error = await swap(argv, { token: 'secret', fetch, now: () => NOW, keepIn, log: (l) => lines.push(l), makeBoard }).then(() => null, (e) => e);
        return { error, out: lines.join('\n'), kept: fs.readdirSync(keepIn).map((d) => path.join(keepIn, d)) };
    } };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('the command line: a link, the files by name, and nothing it does not know', () => {
    assert.deepStrictEqual(parseArgs([LINK, '1.png=/a b/x=y.png', '--apply']), { guildId: GUILD, channelId: CHANNEL, messageId: MESSAGE, files: { '1.png': '/a b/x=y.png' }, apply: true, real: false });
    assert.deepStrictEqual([parseArgs([`<${LINK}>`]).apply, parseArgs([LINK, '--real']).apply, parseArgs([LINK, '--real']).real], [false, false, true]);
    assert.throws(() => parseArgs(['1.png=/x']), /which vote/);
    for (const wrong of ['--aply', '/x/1.png', LINK]) assert.throws(() => parseArgs([LINK, wrong]), /not understood/, wrong);
    assert.throws(() => parseArgs([LINK, '1.png=/x', '1.png=/y']), /there twice/);
});
test('the kind of a picture comes from its bytes', () => {
    assert.deepStrictEqual([png('x'), JPG, Buffer.from('GIF89a…'), Buffer.from('RIFF1234WEBPVP8 '), Buffer.from('<svg>'), Buffer.alloc(0)].map(typeOf), ['png', 'jpg', 'gif', 'webp', null, null]);
});
test('an open vote is read with its pictures, its numbers and its buttons', () => {
    const { names, buttons, texts, test: isTest } = readVote(post(pressed(vote(), 'ana', 1)), NOW);
    assert.deepStrictEqual(names, ['1.png', '2.png', '3.png', 'other.png']);
    assert.deepStrictEqual(buttons, ['pv:abc1:0', 'pv:abc1:1', 'pv:abc1:2', 'pv:abc1:other']);
    assert.match(texts.join('\n'), /\*\*B\*\* · 1 vote · 100%/);
    assert.deepStrictEqual([isTest, readVote(post(vote({ test: true })), NOW).test], [false, true]);
    assert.deepStrictEqual(readVote(post(vote({ other: false, hideNumbers: true })), NOW).names, ['1.png', '2.png', '3.png']);
    assert.deepStrictEqual(readVote(post(vote({ images: ['1.png'] })), NOW).names, ['1.png']);
    assert.deepStrictEqual(readVote(post(vote({ names: true })), NOW).buttons, ['pv:abc1:0', 'pv:abc1:1', 'pv:abc1:2', 'pv:abc1:other', 'pv:abc1:who'], 'also one that shows who voted for what');
});
test('everything else that shows pictures is refused', () => {
    const v = pressed(vote(), 'ana', 1);
    const draft = P.createDraft({ ...v, by: 'ana', now: NOW });
    const refused = {
        'a closed vote': [post(v, 'closed'), /not an open picture vote/],
        'a result': [returned(P.resultPayload(v, LINK, [{ name: '2.png', label: 'B' }])), /not an open picture vote/],
        'a plain message': [{ content: 'hello', components: [] }, /not an open picture vote/],
        'a preview': [post(v, 'preview'), /setup or a preview/],
        'a setup': [returned(P.panel(draft, NOW)), /setup or a preview/],
        'a result that shows who voted for what': [returned(P.resultPayload({ ...v, names: true }, LINK, [{ name: '2.png', label: 'B' }])), /not an open picture vote/],
    };
    for (const [what, [message, why]] of Object.entries(refused)) assert.throws(() => readVote(message, NOW), why, what);
    assert.throws(() => readVote(post(v), v.closesAt), /is over/);
});
test('the new pictures have to have the same names, be what the name says, and fit', () => {
    const names = ['1.png', '2.jpg'];
    assert.strictEqual(problemWith({ '2.jpg': JPG, '1.png': png('x') }, names), null);
    assert.match(problemWith({ '1.png': png('x') }, names), /shows 1\.png, 2\.jpg, and these were given: 1\.png\./);
    assert.match(problemWith({ '1.png': png('x'), '2.png': png('y') }, names), /names have to be the same/);
    assert.match(problemWith({ '1.png': png('x'), '2.jpg': png('y') }, names), /2\.jpg is a png/);
    assert.match(problemWith({ '1.png': Buffer.from('text'), '2.jpg': JPG }, names), /1\.png is not a picture/);
    const big = (bytes) => Buffer.concat([png('x'), Buffer.alloc(bytes)]);
    assert.match(problemWith({ '1.png': big(P.LIMITS.imageBytes), '2.jpg': JPG }, names), /1\.png is 8\.0 MB/);
    const four = ['1.png', '2.png', '3.png', '4.png'];
    assert.match(problemWith(Object.fromEntries(four.map((n) => [n, big(7 * 1024 * 1024)])), four), /28\.0 MB together/);
});
test('the post that is sent is the one the bot would make itself', () => {
    const v = pressed(pressed(vote(), 'ana', 1), 'ben', 'other', 'A green one');
    assert.deepStrictEqual(withFiles(post(v).components), JSON.parse(JSON.stringify(P.render(v, { state: 'open' }).components)));
});

test('without --apply nothing is changed or kept, and a picture of another size is pointed out', async () => {
    const d = discord(post(vote()));
    const { error, out, kept } = await d.run(LINK, NEW[0], NEW[1], `3.png=${onDisk('small.png', png('x', 600))}`);
    assert.strictEqual(error, null);
    assert.match(out, /^🖼️ The REAL vote: New icon\?\n {2}1\.png <- new-1\.png.*1024x1024\n[\s\S]*3\.png <- small\.png.*600x600 {2}⚠️ it was 1024x1024[\s\S]*Nothing was changed\. Add --apply --real/);
    assert.deepStrictEqual([d.calls.map((c) => c.method), kept], [['GET'], []]);
    // The size of a JPEG is not read, so it says what to compare with.
    const jpegs = await discord(post(vote({ images: ['1.jpg'], test: true }))).run(LINK, `1.jpg=${onDisk('one.jpg', JPG)}`);
    assert.match(jpegs.out, /1\.jpg <- one\.jpg.*⚠️ it was 1024x1024, check the size of the new one\n[\s\S]*Add --apply to exchange/);
});
test('the real vote is changed only with the word --real, and so is the way back', async () => {
    const d = discord(post(vote()));
    const refused = await d.run(LINK, ...NEW, '--apply');
    assert.match(refused.error.message, /this is the real vote.*--apply --real/);
    assert.deepStrictEqual([d.calls.map((c) => c.method), refused.kept, Boolean(refused.error.unsure)], [['GET'], [], false]);

    const { error, out } = await d.run(LINK, ...NEW, '--apply', '--real');
    assert.deepStrictEqual([error, d.patches().length], [null, 1]);
    assert.strictEqual((await discord(post(vote())).run(...goBack(out).slice(2))).error, null, 'the printed command works on the real vote');
});
test('--apply exchanges every picture, adds the tile, keeps the old post, and says how to go back', async () => {
    const v = pressed(vote({ test: true }), 'ana', 1), before = post(v);
    const d = discord(before);
    const { error, out, kept } = await d.run(LINK, ...NEW, '--apply');
    assert.strictEqual(error, null);
    const [{ sent, files }, ...more] = d.patches();
    assert.strictEqual(more.length, 0);
    assert.deepStrictEqual(files.map((f) => [f.name, f.type]), ['1.png', '2.png', '3.png', 'other.png'].map((n) => [n, 'image/png']));
    assert.deepStrictEqual(files[1].data, png('new 2.png'));
    assert.deepStrictEqual(files[3].data, fs.readFileSync(path.join(__dirname, '..', 'assets', 'picture-vote-other.png')));
    assert.deepStrictEqual(sent.allowed_mentions, { parse: [] });
    assert.deepStrictEqual(sent.components, JSON.parse(JSON.stringify(P.render(v, { state: 'open' }).components)));
    assert.match(out, /^🧪 A test vote[\s\S]*✅ 4 new pictures/);

    assert.strictEqual(kept.length, 1);
    assert.deepStrictEqual(fs.readdirSync(kept[0]).sort(), ['1.png', '2.png', '3.png', 'message.json', 'other.png']);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(kept[0], 'message.json'))), before);
    assert.deepStrictEqual(fs.readFileSync(path.join(kept[0], '2.png')), png('old 2.png'));
    const [node, script, ...back] = goBack(out);
    assert.deepStrictEqual([node, path.isAbsolute(script), script], ['node', true, require.resolve('../scripts/swap-vote-pictures')], 'the way back works from any folder');
    assert.strictEqual((await discord(post(v)).run(...back)).error, null, 'the printed command works');
    assert.ok(d.calls.every((c) => Boolean(c.token) === c.url.startsWith('https://discord.com/')), 'the token goes to Discord only');
});
test('a vote with the button about the pings is a vote like any other, and keeps the button and the line', async () => {
    const v = { ...vote(), bell: { role: '77' } }, d = discord(post(v));
    assert.deepStrictEqual(readVote(post(v), NOW).buttons, ['pv:abc1:0', 'pv:abc1:1', 'pv:abc1:2', 'pv:abc1:other', 'pr:open']);
    const { error, out } = await d.run(LINK, ...NEW, '--apply', '--real');
    assert.deepStrictEqual([error, d.patches().length], [null, 1]);
    assert.match(out, /The REAL vote: New icon\?\n/);
    assert.deepStrictEqual(d.patches()[0].sent.components, JSON.parse(JSON.stringify(P.render(v, { state: 'open' }).components)));
    const off = post(v);
    JSON.stringify(off, (key, x) => { if (x && x.custom_id === 'pr:open') x.custom_id = 'pr:vote:on'; return x; });
    assert.throws(() => readVote(off, NOW), /a setup or a preview/, 'only that one');
});
test('a vote that comes in while it works stops it, so no number goes back', async () => {
    const v = vote();
    const d = discord(post(v), { between: post(pressed(v, 'ana', 1)) });
    const { error } = await d.run(LINK, ...NEW, '--apply', '--real');
    assert.match(error.message, /somebody voted just now/);
    assert.deepStrictEqual([d.patches().length, Boolean(error.unsure)], [0, false]);
});
test('a vote with a board gets a new one, made of the new pictures in their order, and the way back brings the old one', async () => {
    for (const [more, name, tile] of [[{}, 'board-other.webp', true], [{ other: false }, 'board.webp', false]]) {
        const v = pressed(vote({ test: true, board: name, ...more }), 'ana', 1), d = discord(post(v));
        const { error, out, kept } = await d.run(LINK, NEW[2], NEW[0], NEW[1], '--apply');
        assert.strictEqual(error, null);
        const [{ pictures, options }, ...others] = d.boards;
        assert.deepStrictEqual([others.length, pictures], [0, [1, 2, 3].map((n) => png(`new ${n}.png`))]);
        assert.ok(tile ? options.tile && options.tile.equals(fs.readFileSync(path.join(__dirname, '..', 'assets', 'picture-vote-other.png'))) : options.tile === undefined, `the tile for Other on ${name}`);
        assert.ok(options.maxBytes > 20 * 1024 * 1024);
        const [{ sent, files }] = d.patches();
        assert.deepStrictEqual(files.map((f) => [f.name, f.type]), [['1.png', 'image/png'], ['2.png', 'image/png'], ['3.png', 'image/png'], [name, 'image/webp']], 'and no tile of its own');
        assert.deepStrictEqual(files[3].data, BOARD);
        assert.deepStrictEqual(sent.components, JSON.parse(JSON.stringify(P.render(v, { state: 'open' }).components)));
        assert.match(out, new RegExp(`${name.replace('.', '\\.')} <- made new of these pictures`));
        assert.deepStrictEqual(fs.readdirSync(kept[0]).sort(), ['1.png', '2.png', '3.png', name, 'message.json'].sort());

        const again = discord(post(v));
        fs.writeFileSync(path.join(kept[0], name), 'RIFF1234WEBP the old one');
        assert.strictEqual((await again.run(...goBack(out).slice(2))).error, null, 'the printed command works');
        assert.deepStrictEqual([again.boards.length, String(again.patches()[0].files[3].data)], [0, 'RIFF1234WEBP the old one']);
    }
});
test('the new board cannot be made: nothing is changed, and it says why, also without --apply', async () => {
    for (const [why, said] of [['picture 2: it moves, and a board cannot', /into one: picture 2: it moves, and a board cannot$/], ['the package sharp is missing', /Run npm ci in this folder first$/]]) for (const yes of [[], ['--apply']]) {
        const d = discord(post(vote({ test: true, board: 'board-other.webp' })), { makeBoard: async () => { throw new Error(why); } });
        const { error, kept } = await d.run(LINK, ...NEW, ...yes);
        assert.match(error.message, said);
        assert.deepStrictEqual([d.calls.map((c) => c.method), kept, Boolean(error.unsure)], [['GET'], [], false]);
    }
});
test('a vote from before the board gets none', async () => {
    const d = discord(post(vote({ test: true })));
    assert.strictEqual((await d.run(LINK, ...NEW, '--apply')).error, null);
    assert.deepStrictEqual([d.boards.length, d.patches()[0].files.map((f) => f.name)], [0, ['1.png', '2.png', '3.png', 'other.png']]);
});
test('a wrong set of files is refused before anything is sent', async () => {
    for (const files of [NEW.slice(1), [...NEW, `4.png=${onDisk('4.png', png('x'))}`]]) {
        const d = discord(post(vote()));
        assert.match((await d.run(LINK, ...files, '--apply')).error.message, /names have to be the same/);
        assert.deepStrictEqual(d.calls.map((c) => c.method), ['GET']);
    }
});
test('a plain no from Discord means nothing changed. After anything else, or with the old pictures still there, it says to look, and how to go back', async () => {
    const no = (await discord(post(vote()), { answer: (json) => json({ message: 'Missing Permissions' }, 403) }).run(LINK, ...NEW, '--apply', '--real')).error;
    assert.deepStrictEqual([/403.*Missing Permissions/.test(no.message), Boolean(no.unsure)], [true, false]);
    for (const answer of [(json) => json({}, 502), () => { throw new Error('the connection broke'); }, (json) => json(post(vote({ question: 'Something else?' }))), (json) => json(post(vote()))]) {
        const { error } = await discord(post(vote()), { answer }).run(LINK, ...NEW, '--apply', '--real');
        assert.strictEqual(error.unsure, true);
        assert.match(error.message, /To go back:\nnode ".*swap-vote-pictures\.js" .* --apply --real$/);
    }
});

(async () => {
    let passed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
    }
    fs.rmSync(folder, { recursive: true, force: true });
    console.log(`\n${passed}/${tests.length} passed`);
})();
