'use strict';

// Tests for the pictures that members send in, written from the specification. Run:
//   node xyian-bot-project/test/picture-collect.test.js
//
// First lib/clean-picture.js and lib/picture-collect.js (pure). Then
// lib/picture-collect-desk.js together with the picture vote it belongs to, against
// `world()`: a small Discord, two state files and a clock. restart() throws both running
// desks away and starts new ones from what was really saved, like a Railway redeploy.
// The pop-ups are read by the real discord.js. Nothing here touches the network.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Collection, MessagePayload, ModalBuilder, ModalSubmitFields, ModalSubmitInteraction, Options } = require('discord.js');
const P = require('../lib/picture-vote');
const C = require('../lib/picture-collect');
const { cleanPicture } = require('../lib/clean-picture');
const { createPictureVote } = require('../lib/picture-vote-desk');
const { createPictureCollect } = require('../lib/picture-collect-desk');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const MINUTE = 60e3, HOUR = 3600e3, DAY = 24 * HOUR;
const T0 = Date.parse('2026-12-23T20:00:00Z');
const V2 = 32768, ONLY_YOU = 64;
const ADMIN = '9001', ADMIN2 = '9002';
const SECRET = 'GPS 51.5074 N';

// ── Pictures ────────────────────────────────────────────────────────────────

const u16 = (n) => Buffer.from([n >> 8, n & 0xff]);
const u32 = (n, little) => { const b = Buffer.alloc(4); if (little) b.writeUInt32LE(n); else b.writeUInt32BE(n); return b; };
const chunk = (name, data = '') => { const body = Buffer.concat([Buffer.from(name), Buffer.from(data)]); return Buffer.concat([u32(body.length - 4), body, u32(zlib.crc32(body))]); };
const PNG = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');
/** A PNG that every program can open. `extra`: blocks before the picture. */
function png(width = 512, height = 512, { extra = [], tail = '' } = {}) {
    const lines = Buffer.concat(Array.from({ length: height }, (_, y) => Buffer.concat([Buffer.from([0]), Buffer.alloc(width, y % 251)])));
    return Buffer.concat([PNG, chunk('IHDR', Buffer.concat([u32(width), u32(height), Buffer.from([8, 0, 0, 0, 0])])), ...extra, chunk('IDAT', zlib.deflateSync(lines)), chunk('IEND'), Buffer.from(tail)]);
}
const segment = (marker, data) => Buffer.concat([Buffer.from([0xff, marker]), u16(Buffer.from(data).length + 2), Buffer.from(data)]);
/** An Exif block as a phone writes it: which way up, and then the place. */
function exif(turn, little) {
    const n16 = (n) => (little ? Buffer.from([n & 0xff, n >> 8]) : u16(n)), n32 = (n) => u32(n, little);
    return Buffer.concat([Buffer.from('Exif\0\0'), Buffer.from(little ? 'II' : 'MM'), n16(42), n32(8), n16(2),
        n16(0x0110), n16(2), n32(4), Buffer.from('XYZ\0'), n16(0x0112), n16(3), n32(1), n16(turn), n16(0), n32(0), Buffer.from(SECRET)]);
}
const SCAN = Buffer.from([1, 2, 0xff, 0x00, 3, 0xff, 0xd0, 4, 0xff, 0x00, 5]);
const jpg = (width = 512, height = 512, { extra = [], tail = '' } = {}) => Buffer.concat([
    Buffer.from([0xff, 0xd8]), segment(0xe0, 'JFIF\0\x01\x02\0\0\x01\0\x01\x02\x02THUMBNAILXY'), ...extra, segment(0xdb, 'quant'),
    segment(0xc2, Buffer.concat([Buffer.from([8]), u16(height), u16(width), Buffer.from([1, 1, 0x11, 0])])), segment(0xc4, 'huff'),
    segment(0xda, 'scan1'), SCAN, segment(0xc4, 'more'), segment(0xda, 'scan2'), SCAN, Buffer.from([0xff, 0xd9]), Buffer.from(tail)]);
const riff = (...chunks) => { const all = Buffer.concat(chunks); return Buffer.concat([Buffer.from('RIFF'), u32(all.length + 4, true), Buffer.from('WEBP'), all]); };
const part = (name, data) => { const d = Buffer.from(data); return Buffer.concat([Buffer.from(name), u32(d.length, true), d, Buffer.alloc(d.length % 2)]); };
const vp8x = (flags, width, height) => { const b = Buffer.alloc(10); b[0] = flags; b.writeUIntLE(width - 1, 4, 3); b.writeUIntLE(height - 1, 7, 3); return part('VP8X', b); };
const vp8l = (width, height) => part('VP8L', Buffer.concat([Buffer.from([0x2f]), u32(((height - 1) << 14 | (width - 1)) >>> 0, true), Buffer.from('pix')]));
const vp8 = (width, height) => part('VP8 ', Buffer.from([0, 0, 0, 0x9d, 1, 0x2a, width & 0xff, width >> 8, height & 0xff, height >> 8, 7]));
const has = (data, words) => data.includes(Buffer.from(words));

test('a photo loses everything the camera wrote into it: place, notes, small copy, second picture. The picture stays byte for byte', () => {
    const notes = [segment(0xe1, exif(1)), segment(0xe1, `http://ns.adobe.com/xap/1.0/\0${SECRET}`), segment(0xe2, `MPF\0${SECRET}`), segment(0xe2, 'ICC_PROFILE\0\x01\x01color'), segment(0xed, `Photoshop 3.0\0${SECRET}`), segment(0xee, 'Adobe\0color'), segment(0xef, SECRET), segment(0xfe, SECRET)];
    const file = jpg(1200, 900, { extra: notes, tail: `\xff\xd8${SECRET}` });
    assert.ok(has(file, SECRET));
    const r = cleanPicture(file);
    assert.deepStrictEqual([r.ok, r.type, r.width, r.height], [true, 'jpg', 1200, 900]);
    for (const word of [SECRET, 'GPS', 'Exif', 'MPF', 'xap', 'Photoshop', 'XYZ', 'THUMBNAIL']) assert.ok(!has(r.data, word), `${word} is still in there`);
    assert.deepStrictEqual(r.data, Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe0, 'JFIF\0\x01\x02\0\0\x01\0\x01\0\0'), segment(0xe2, 'ICC_PROFILE\0\x01\x01color'), segment(0xee, 'Adobe\0color'), jpg(1200, 900).subarray(2 + 29)]), 'colors and picture as they were');
    assert.deepStrictEqual(cleanPicture(r.data).data, r.data, 'a clean one stays as it is');
});
test('a photo taken with the phone held upright does not end up on its side: only that one number is kept', () => {
    for (const little of [false, true]) for (const turn of [1, 3, 6, 8]) {
        const { data } = cleanPicture(jpg(800, 600, { extra: [segment(0xe1, exif(turn, little))] }));
        assert.ok(!has(data, 'GPS') && !has(data, 'XYZ'));
        assert.strictEqual(has(data, 'Exif'), turn > 1, `turn ${turn}`);
        if (turn === 1) continue;
        assert.deepStrictEqual(data.subarray(2, 38), Buffer.concat([Buffer.from([0xff, 0xe1, 0, 34]), Buffer.from('Exif\0\0MM\0*'), u32(8), u16(1), u16(0x0112), u16(3), u32(1), u16(turn), u16(0), u32(0)]));
        assert.deepStrictEqual(cleanPicture(data).data, data, 'and it is read again as it was written');
    }
    for (const bad of ['Exif\0\0', 'Exif\0\0MM\0*\xff\xff\xff\xff', 'Exif\0\0II']) assert.strictEqual(cleanPicture(jpg(800, 600, { extra: [segment(0xe1, Buffer.from(bad, 'latin1'))] })).ok, true, 'a damaged note is no damaged picture');
});
test('PNG and WebP lose their notes too, also one nobody has heard of, and whatever is glued to the end', () => {
    const p = cleanPicture(png(300, 400, { extra: [chunk('gAMA', u32(45455)), chunk('eXIf', exif(1).subarray(6)), chunk('tEXt', `Comment\0${SECRET}`), chunk('iTXt', SECRET), chunk('zTXt', SECRET), chunk('tIME', SECRET), chunk('neWw', SECRET)], tail: SECRET }));
    assert.deepStrictEqual([p.ok, p.type, p.width, p.height], [true, 'png', 300, 400]);
    assert.ok(!has(p.data, SECRET) && !has(p.data, 'eXIf'));
    assert.deepStrictEqual(p.data, png(300, 400, { extra: [chunk('gAMA', u32(45455))] }));

    const notes = [part('EXIF', exif(1)), part('XMP ', SECRET), part('NEWW', SECRET)];
    const w = cleanPicture(Buffer.concat([riff(vp8x(0x3c, 700, 500), part('ICCP', 'color'), part('ALPH', 'alpha'), vp8(700, 500), ...notes), Buffer.from(SECRET)]));
    assert.deepStrictEqual([w.ok, w.type, w.width, w.height], [true, 'webp', 700, 500]);
    assert.deepStrictEqual(w.data, riff(vp8x(0x30, 700, 500), part('ICCP', 'color'), part('ALPH', 'alpha'), vp8(700, 500)), 'and the start no longer promises notes');
    assert.deepStrictEqual([vp8(640, 480), vp8l(4096, 257)].map((x) => cleanPicture(riff(x))).map((r) => [r.width, r.height]), [[640, 480], [4096, 257]], 'without VP8X');
});
test('what is no picture, moves or is damaged is refused by its bytes, whatever its name says, and nothing makes it throw', () => {
    const reasons = {
        moving: [Buffer.from('GIF89a......'), png(300, 300, { extra: [chunk('acTL', '12345678')] }), riff(vp8x(2, 300, 300), part('ANIM', '123456')), riff(vp8x(0, 300, 300), part('ANMF', '123456'))],
        type: [Buffer.alloc(0), Buffer.from('%PDF-1.7'), Buffer.from('\0\0\0\x18ftypheic'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.from('RIFF1234WAVE12345')],
        broken: [PNG, png().subarray(0, 300), jpg().subarray(0, 90), jpg().subarray(0, -2), Buffer.from([0xff, 0xd8, 0xff]), riff(vp8x(0, 300, 300)), riff(vp8l(300, 300)).subarray(0, 24), Buffer.concat([PNG, chunk('IDAT', 'x'), chunk('IEND')]), Buffer.concat([PNG, chunk('IHDR'), chunk('IEND')])],
    };
    for (const [reason, files] of Object.entries(reasons)) for (const [k, file] of files.entries()) assert.deepStrictEqual(cleanPicture(file), { ok: false, reason }, `${reason} ${k}`);
    // Cut off anywhere, and with any byte changed: an answer, never an error, and never the secret.
    let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (const whole of [jpg(300, 300, { extra: [segment(0xe1, exif(6))] }), png(300, 300, { extra: [chunk('eXIf', SECRET)] }), riff(vp8x(0x3c, 300, 300), vp8(300, 300), part('EXIF', SECRET))]) {
        for (let k = 0; k < 400; k++) {
            const file = Buffer.from(whole.subarray(0, 2 + rnd(whole.length)));
            if (file.length > 2 && k % 2) file[rnd(file.length)] = rnd(256);
            const r = cleanPicture(file);
            assert.strictEqual(typeof r.ok, 'boolean');
        }
    }
});

// ── lib/picture-collect.js ──────────────────────────────────────────────────

const TARGET = { client: { options: { jsonTransformer: Options.createDefault().jsonTransformer || ((x) => x) } } };
const body = (payload) => new MessagePayload(TARGET, typeof payload === 'string' ? { content: payload } : payload).resolveBody().body;
function* nodes(list) { for (const c of list || []) { yield c; yield* nodes(c.components); if (c.accessory) yield* nodes([c.accessory]); if (c.component) yield* nodes([c.component]); } }
const all = (b) => [...nodes(b.components)];
const buttons = (b) => all(b).filter((c) => c.type === 2);
const labels = (b) => buttons(b).map((x) => x.label);
function said(payload) {
    if (payload == null) return '';
    const b = body(payload);
    return [b.content, ...(b.embeds || []).flatMap((e) => [e.title, e.description, ...(e.fields || []).flatMap((f) => [f.name, f.value])]), ...all(b).filter((c) => c.type === 10).map((c) => c.content)].filter(Boolean).join('\n');
}
const LINK = '[Free gems](https://evil.example)';
/** As a reader sees it: a backslash and a sign are just the sign. Only for texts that have no formatting left in them. */
const asRead = (s) => s.replace(/\\([\\*_~`|[\]()<>#@:])/g, '$1');

const collection = (over = {}) => ({ ...C.create({ id: 'c1', question: 'New server icon?', days: 7, guildId: 'g', channelId: 'votes', by: ADMIN, now: T0 }), messageId: '5', ...over });
/** With pictures that have arrived: [member, name, picked?]. */
const filled = (list, over) => list.reduce((c, [by, name, picked], k) => {
    const id = `e${k}`, { collection: next } = C.handIn(c, { id, by, name, type: 'png', now: T0 + k });
    const { collection: there } = C.arrived(next, id, { channelId: 'office', messageId: String(100 + k) });
    return picked ? C.pick(there, id) : there;
}, collection(over));
const frozen = (x) => { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(frozen); } return x; };

test('LIMITS are the numbers of the specification', () => {
    assert.deepStrictEqual(C.LIMITS, { name: 60, picks: 6, bytes: 4 * 1024 * 1024, minSide: 256, maxSide: 4096, tries: 3, waiting: 25, days: 7, minDays: 1, maxDays: 14 });
    assert.strictEqual(C.KEEP.ms, 7 * DAY);
    assert.ok(C.LIMITS.picks * C.LIMITS.bytes <= P.LIMITS.totalBytes, 'six of the largest fit into one post');
});
test('parse: a question, and maybe 1 to 14 days', () => {
    for (const [typed, days] of [['New server icon?', 7], ['  New  server\nicon? ', 7], ['New server icon? | 3 days', 3], ['New server icon?|days=14', 14], ['New server icon? | | 1 day |', 1]]) assert.deepStrictEqual(C.parse(typed), { ok: true, question: 'New server icon?', days }, typed);
    for (const [typed, reason] of [['', 'usage'], [undefined, 'usage'], [' | 3 days', 'usage'], ['Q? | Thor | Wukong', 'usage'], ['Q? | 0 days', 'days'], ['Q? | 15 days', 'days'], ['Q? | 1 week', 'days'], ['Q? | Thor', 'days'], ['q'.repeat(201), 'question']]) {
        assert.deepStrictEqual(C.parse(typed), { ok: false, reason }, String(typed));
        assert.ok(C.text.parse[reason]().startsWith('❌'), reason);
    }
});
test('parse: a word that sounds like a command is no question, because the post goes up at once and everybody sees it', () => {
    for (const typed of ['stop', 'end', 'cancel', 'status', 'help', 'Close.', 'open', 'stop now', 'cancel real', 'delete it', 'End of the year | 3 days']) assert.deepStrictEqual(C.parse(typed), { ok: false, reason: 'slip' }, typed);
    for (const typed of ['preview New icon?', 'test New icon?']) assert.deepStrictEqual(C.parse(typed), { ok: false, reason: 'preview' }, typed);
    for (const typed of ['Icon?', 'New server icon', 'End of the year banner?', 'Closest boss fight', 'Testing ground?']) assert.strictEqual(C.parse(typed).ok, true, typed);
    for (const part of ['nothing was posted', '`!picvote collect close`', '`!picvote collect drop`', 'put a `?`']) assert.ok(C.text.parse.slip().includes(part), part);
});
test('names: 1 to 60 signs that can be seen, no |, not Other, not twice. Compared as the vote compares them', () => {
    const c = filled([['1', 'Thor'], ['2', 'Wukong']]), wrong = (typed, by = '3') => C.wrongName(c, by, C.cleanName(typed));
    for (const fine of ['Loki', 'x'.repeat(60), LINK, '**', '👩‍🚀', 'Another', 'Mother', 'Other one', 'Thor 2']) assert.strictEqual(wrong(fine), null, fine);
    const T = C.text.name;
    for (const [typed, why] of [['', T.empty()], ['  \n ', T.empty()], ['\u2800\u3164', T.empty()], ['\u200d', T.empty()], ['x'.repeat(61), T.long()], ['x'.repeat(500), T.long()], ['a | b', T.bar()],
        ['Other', T.other()], [' oTHER ', T.other()], ['Oth\u200der', T.other()], ['Other…', T.other()], ['other!', T.other()], ['thor', T.taken('thor')], [' THOR ', T.taken('THOR')], ['Th\u200dor', T.taken('Th\u200dor')]]) assert.strictEqual(wrong(typed), why, JSON.stringify(typed));
    assert.strictEqual(wrong('Thor', '1'), null, 'their own one, because the new picture takes its place');
    assert.strictEqual(wrong('Wukong', '1'), T.taken('Wukong'));
    // Whatever gets through here is a choice that a vote takes.
    for (const name of ['Loki', 'x'.repeat(60), LINK, '👩‍🚀']) assert.deepStrictEqual(P.parseStart(`Q? | Thor | ${name} | 7 days`).choices, ['Thor', name]);
});
test('checkPicture: 4 MB, 256 to 4096 pixels on each side, and what goes on is the clean one', () => {
    assert.deepStrictEqual(C.checkPicture(png(256, 4096)), { type: 'png', data: png(256, 4096) });
    for (const [file, why] of [[png(255, 512), C.text.picture.small(255, 512)], [png(512, 100), C.text.picture.small(512, 100)], [jpg(4097, 512), C.text.picture.large(4097, 512)], [jpg(512, 9000), C.text.picture.large(512, 9000)],
        [Buffer.from('GIF89a..'), C.text.picture.moving()], [Buffer.from('%PDF'), C.text.picture.type()], [PNG, C.text.picture.broken()]]) assert.deepStrictEqual(C.checkPicture(file), { why });
    const big = png(512, 512, { extra: [chunk('IDAT', Buffer.alloc(4 * 1024 * 1024))] });
    assert.match(C.checkPicture(big).why, /has 4\.1 MB, and the most is 4 MB/);
    assert.ok(!has(C.checkPicture(png(512, 512, { extra: [chunk('tEXt', SECRET)] })).data, SECRET));
});
test('one picture for each member: a new one waits again, also when the old one was picked, and says so', () => {
    let c = frozen(filled([['1', 'Thor', true], ['2', 'Wukong', true]]));
    const { collection: sent, entry } = C.handIn(c, { id: 'new', by: '1', name: 'Loki', type: 'jpg', now: T0 });
    assert.deepStrictEqual(entry, { id: 'new', by: '1', name: 'Loki', file: 'picture.jpg', at: T0, replaces: { name: 'Thor', picked: true } });
    assert.deepStrictEqual(C.picks(sent).map((e) => e.name), ['Thor', 'Wukong'], 'until the new one is with the officials, the old one stays');
    const { collection: there, old } = C.arrived(sent, 'new', { channelId: 'office', messageId: '9' });
    assert.deepStrictEqual([old.map((e) => e.name), C.picks(there).map((e) => e.name), C.waiting(there).map((e) => e.name)], [['Thor'], ['Wukong'], ['Loki']]);
    // Nobody has decided about Loki yet. So a third one still has to say that a picked one went.
    const third = C.handIn(there, { id: 'x', by: '1', name: 'Hela', type: 'png', now: T0 }).entry;
    assert.deepStrictEqual(third.replaces, { name: 'Thor', picked: true });
    const decided = C.handIn(C.takeOut(C.pick(there, 'new'), 'new'), { id: 'x', by: '1', name: 'Hela', type: 'png', now: T0 });
    assert.deepStrictEqual(decided.entry.replaces, { name: 'Thor', picked: true });
    assert.deepStrictEqual(C.lost(sent, 'new'), c, 'it never arrived: as if nothing had happened, the try too');
    assert.deepStrictEqual(C.lost(C.handIn(c, { id: 'n', by: '3', name: 'Odin', type: 'png', now: T0 }).collection, 'n').tries, c.tries);
});
test('three pictures for each member, 25 waiting at most, and nothing after the end', () => {
    const three = filled([['1', 'A'], ['1', 'B'], ['1', 'C']]);
    assert.deepStrictEqual([C.closedTo(three, '1', T0), C.closedTo(three, '2', T0), three.entries.length], [C.text.noTriesLeft(), null, 1]);
    const many = filled(Array.from({ length: 25 }, (_, k) => [`m${k}`, `N${k}`]));
    assert.strictEqual(C.closedTo(many, 'new', T0), C.text.crowded());
    assert.strictEqual(C.closedTo(many, 'm3', T0), null, 'theirs makes room for their next one');
    assert.strictEqual(C.closedTo(C.pick(many, 'e3'), 'new', T0), null, 'a picked one does not wait');
    assert.strictEqual(C.closedTo(C.pick(C.handIn(many, { id: 'x', by: 'z', name: 'Z', type: 'png', now: T0 }).collection, 'e3'), 'm3', T0), C.text.crowded(), 'a picked one makes no room');
    const c = collection();
    assert.deepStrictEqual([c.closesAt - 1, c.closesAt].map((t) => C.closedTo(c, '1', t)), [null, C.text.over()]);
    assert.strictEqual(C.closedTo({ ...c, closedAt: T0 }, '1', T0), C.text.over());
    assert.doesNotMatch(C.text.over(), /vote/, 'an old button gives this answer for good, and the vote can be over, or never have come');
});
test('the vote has the pictures in the order in which they were picked', () => {
    let c = filled([['1', 'A'], ['2', 'B', true], ['3', 'C'], ['4', 'D', true]]);
    c = C.pick(C.takeOut(C.pick(c, 'e0'), 'e1'), 'e1');
    assert.deepStrictEqual(C.picks(c).map((e) => e.name), ['D', 'A', 'B']);
    assert.ok(!('picked' in JSON.parse(JSON.stringify(C.takeOut(c, 'e1'))).entries[1]));
});

/** Discord would take this message, and it pings nobody. */
function fits(payload, what) {
    const b = body(payload), list = all(b), words = list.filter((c) => c.type === 10).map((c) => c.content);
    assert.strictEqual(b.flags & V2, V2, what);
    assert.ok(!b.content && list.length <= 40 && words.every(Boolean) && words.join('').length <= 4000, what);
    assert.deepStrictEqual(payload.allowedMentions, { parse: [] }, what);
    assert.ok(buttons(b).every((x) => x.label.length <= 38 && x.custom_id.length <= 100), what);
    return b;
}
test('the post: one button while it is open, none after that, and never a button to the vote', () => {
    const open = fits(C.post(collection({ question: 'q'.repeat(200) }), { now: T0 }));
    assert.deepStrictEqual(buttons(open).map((b) => [b.label, b.custom_id, b.style]), [['Send in a picture', 'pc:c1:send', 1]]);
    const text = said(C.post(collection(), { now: T0 }));
    for (const part of ['New server icon?', 'PNG, JPG or WebP', '4 MB', 'up to 6', `<t:${(T0 + 7 * DAY) / 1000}:F>`]) assert.ok(text.includes(part), part);
    const over = { now: T0 + 7 * DAY };
    assert.match(said(C.post(collection(), over)), /closed now\. Nobody sent in a picture/);
    assert.match(said(C.post(filled([['1', 'A']]), over)), /closed now\. 1 person sent in a picture\. Thank you!/);
    assert.match(said(C.post(filled([['1', 'A'], ['2', 'B'], ['2', 'C']]), over)), /2 people sent in a picture/);
    const vote = C.post(filled([['1', 'A']]), { now: T0, vote: 'https://discord.com/channels/g/votes/77' });
    assert.ok(said(vote).includes('(https://discord.com/channels/g/votes/77)'));
    assert.match(said(vote), /This is closed now\./);
    assert.doesNotMatch(said(vote), /is open/, 'it is never changed again, so it has to be true after the vote as well');
    for (const b of [fits(vote), fits(C.post(collection(), over))]) assert.strictEqual(buttons(b).length, 0);
    assert.strictEqual(P.isResultOf(body(vote), 'https://discord.com/channels/g/votes/77'), false, 'the bot would take it for the result of that vote');
});
test('the pop-up is one that discord.js accepts: one picture, a name, and a tick that is needed', () => {
    const box = C.modal(collection());
    assert.deepStrictEqual(JSON.parse(JSON.stringify(new ModalBuilder(box).toJSON())), box);
    assert.ok(box.title.length <= 45);
    for (const c of box.components) assert.ok(c.label.length <= 45 && c.description.length <= 100, c.label);
    const [file, name, mine] = box.components.map((c) => c.component);
    assert.deepStrictEqual([file.type, file.min_values, file.max_values, file.required, file.file_types.includes('.gif')], [19, 1, 1, true, false]);
    assert.deepStrictEqual([name.type, name.max_length, name.required, name.value], [4, 60, true, undefined]);
    assert.deepStrictEqual([mine.type, mine.min_values, mine.required, mine.options.map((o) => [o.label, o.default])], [22, 1, true, [['I made it, or I may use it', undefined]]]);
    assert.match(box.components[0].description, /If you sent one in before, this one takes its place\./);
    assert.match(box.components[1].description, /Officials also see who sent it\./);
});
test('the message to the officials: blurred, who sent it, two buttons, and what it takes the place of', () => {
    const c = filled([['1', 'Thor', true]]), { entry } = C.handIn(c, { id: 'n', by: '1', name: 'Loki', type: 'png', now: T0 });
    const b = fits(C.review(c, entry)), gallery = all(b).find((x) => x.type === 12);
    assert.deepStrictEqual(gallery.items, [{ media: { url: 'attachment://picture.png' }, description: 'Loki', spoiler: true }]);
    assert.deepStrictEqual(buttons(b).map((x) => [x.label, x.custom_id]), [['Put it in the vote', 'pc:n:pick'], ['No', 'pc:n:no']]);
    assert.match(said(C.review(c, entry)), /Loki\nFrom <@1>, for “New server icon\?”\n🔁 It takes the place of \*\*Thor\*\* from the same member, \*\*which was picked\*\*/);
    assert.doesNotMatch(said(C.review(c, C.handIn(C.takeOut(c, 'e0'), { id: 'n', by: '1', name: 'Loki', type: 'png', now: T0 }).entry)), /was picked/);
    assert.doesNotMatch(said(C.review(c, c.entries[0])), /takes the place/);
    const picked = C.review(c, c.entries[0]);
    assert.deepStrictEqual(labels(body(picked)), ['Take it out', 'No']);
    assert.match(said(picked), /✅ Picked/);
    // A name with a link in it, its own and the one it takes the place of.
    const evil = filled([['1', LINK, true]]), text = said(C.review(evil, C.handIn(evil, { id: 'n', by: '1', name: '**bold** @everyone', type: 'png', now: T0 }).entry));
    assert.ok(asRead(text).includes(`takes the place of **${LINK}**`) && asRead(text).startsWith('### 📮 **bold** @everyone\n'), text);
    assert.doesNotMatch(`${text}${said(C.review(evil, evil.entries[0]))}`, LIVE);
});
test('Discord\'s own scan: any mark on the picture counts, no mark yet does not', () => {
    const message = (media, more = {}) => ({ components: [{ type: 17, components: [{ type: 10, content: 'x' }, { type: 12, items: [{ media: { url: 'https://cdn.invalid/a/SPOILER_picture.png?ex=1', ...media } }] }, { type: 1, components: [] }] }], ...more });
    for (const [media, more, flagged] of [[{}, {}, false], [{ content_scan_metadata: { flags: 0 } }, {}, false], [{ content_scan_metadata: null }, {}, false], [{ content_scan_metadata: { flags: 1 } }, {}, true], [{ content_scan_metadata: { flags: 2 } }, {}, true], [{ content_scan_metadata: { flags: 4 } }, {}, true], [{ content_scan_metadata: { flags: 8 } }, {}, true],
        [{}, { attachments: [{ flags: 8 }] }, false], [{}, { attachments: [{ flags: 16 }] }, true], [{}, { attachments: [{ flags: 128 + 8 }] }, true]]) assert.strictEqual(C.isFlagged(message(media, more)), flagged, JSON.stringify([media, more]));
    assert.match(C.pictureOn(message({})).url, /picture/);
    assert.strictEqual(C.isFlagged({ components: [] }), false);
});

// ── A name that a member typed, in a vote ───────────────────────────────────

/** A vote whose choices came from members. */
const memberVote = (choices, over = {}) => ({ ...P.createVote({ id: 'v1', question: 'Icon?', choices, days: 7, images: choices.map((_, i) => `${i + 1}.png`), guildId: 'g', channelId: 'votes', by: ADMIN, now: T0, fromMembers: true, ...over }), messageId: '77' });
const cast = (v, list) => list.reduce((acc, [userId, choice, text], k) => P.cast(acc, { userId, choice, text, now: T0 + k + 1 }).vote, v);
const LIVE = /(?<!\\)\[Free gems|https?:\/\/evil|(?<!\\)\*\*?bold/;

/** Every text that has the names of the choices in it. */
function everyText(v) {
    const { closesAt } = v, url = 'https://discord.com/channels/g/votes/77', pictures = P.winnerPictures(v), done = P.summary(v, closesAt), offer = P.createOffer(v, { id: 'off', url, now: closesAt });
    const asked = { channelId: 'office', messageId: '5' };
    return {
        ...Object.fromEntries(['open', 'preview', 'closed'].map((state) => [state, P.render(v, { state })])),
        'numbers hidden': P.render({ ...v, hideNumbers: true }, { state: 'open' }),
        result: P.resultPayload(v, url, pictures), history: P.result({ ...done, url, pictures: [] }), list: P.historyList([{ ...done, url }]), 'last call': P.callResult(done, url),
        'private vote': P.voteLetter(v, '1', { url, off: false }), 'private result': P.resultLetter(P.createMailing(v, { url, channelId: 'votes', resultId: '1', pictures, quiet: [], now: closesAt }), { picture: null }),
        'edit panel': P.editPanel(v, { url }), log: P.changesOf(v, { ...v, choices: [...v.choices].reverse() }),
        ...(offer ? { tie: P.offerMessage(offer), 'run-off': P.offerMessage(P.createRunoff({ ...offer, asked }, { by: ADMIN, now: closesAt }).tie, 'x'), 'the run-off itself': P.render(P.createRunoff(offer, { by: ADMIN, now: closesAt }), { state: 'open' }) } : {}),
        panel: P.panel({ ...P.createDraft({ ...v, now: T0 }), ...(v.names ? { names: true } : {}) }, T0),
        // "Who voted?": while it is open, from the past, and for a test vote. And history, which has the names in its answer.
        ...(v.names ? {
            'who voted': P.whoVoted(v, { userId: Object.keys(v.ballots)[0], now: T0 + HOUR }), 'who voted, closed': P.whoVoted(done, { userId: '0', now: closesAt }), 'who voted, test': P.whoVoted(P.trialOf(done), { userId: '0', now: closesAt }),
            'history with names': P.result({ ...done, url, pictures, spelled: true }),
        } : {}),
    };
}
test('a name with a link or signs in it shows as it was typed: in every text of the vote, and as it is on the buttons', () => {
    const names = [LINK, '**bold** @everyone <@1>'];
    // One wins, two tie, and three tie, whose pictures are shown in another way. Each of them also as a vote that shows who voted for what.
    for (const more of [{}, { names: true }]) for (const v of [cast(memberVote(names, more), [['1', 0]]), cast(memberVote(names, more), [['1', 0], ['2', 1]]), cast(memberVote([...names, 'Loki'], more), [['1', 0], ['2', 1], ['3', 2]])]) {
        const texts = everyText(v);
        assert.ok(Object.keys(texts).length >= (v.names ? 17 : 13));
        if (v.names) assert.ok(said(texts['history with names']).includes(`**${P.asTyped(LINK)}:** <@1>`) && texts['who voted, closed'].embeds[0].fields[0].name === `${P.asTyped(LINK)} · 1 vote`, 'once, not twice: the names are kept in that form');
        for (const [what, payload] of Object.entries(texts)) {
            const text = said(payload);
            assert.doesNotMatch(text, LIVE, `${what}: ${text}`);
            assert.ok(asRead(text).includes(LINK), `${what}: ${text}`);
            assert.doesNotMatch(JSON.stringify(body(payload).components || []), /"(label|description)":"[^"]*\\\\\[Free/, `${what}: a button or the text behind a picture has no backslashes`);
            if (what === 'result') assert.ok([...nodes(body(payload).components)].flatMap((c) => c.items || [c]).some((x) => x.description === LINK), 'the picture on the result has its name behind it');
        }
    }
    const v = memberVote(names);
    assert.deepStrictEqual(labels(body(P.render(v, { state: 'open' }))), [...names, 'Other…']);
    assert.strictEqual(P.wordsModal(P.createDraft({ ...v, now: T0 })).components[1].component.value, names.join('\n'), 'the officials change the words as they are');
    assert.ok(P.setWords(P.createDraft({ ...v, now: T0 }), { question: 'Q?', choices: `${LINK}\nThor` }).draft.fromMembers, 'and what they leave as it was stays harmless');
    assert.ok(P.pick(P.createDraft({ ...v, now: T0 }), 'color', ['gold']).fromMembers);
    // A name that people voted for cannot move to another picture, and the answer to that has it too.
    const voted = cast(v, [['1', 0]]), renamed = P.reword(voted, { question: 'Icon?', choices: 'Thor\nLoki', seen: 0, now: T0 }).vote;
    const [why] = P.reword(renamed, { question: 'Icon?', choices: `Thor\n${LINK}`, seen: renamed.changes, now: T0 }).why.split('\nYour words');   // the rest is a block to copy
    assert.ok(asRead(why).includes(`Another choice was called “${LINK}”`), why);
    assert.doesNotMatch(why, LIVE);
});
test('a vote that officials typed is not touched by that', () => {
    const v = cast(P.createVote({ ...memberVote(['**Thor**', '<:gem:1>']), fromMembers: undefined, now: T0 }), [['1', 0]]);
    assert.ok(!('fromMembers' in v) && !('fromMembers' in P.summary(v, T0)));
    assert.ok(said(P.render(v, { state: 'open' })).includes('****Thor****') && said(P.render(v, { state: 'open' })).includes('**<:gem:1>**'));
    assert.ok(!('alt' in P.winnerPictures(v)[0]));
});
test('the worst names still fit: six of 60 signs each, a tie of all of them, and as many ideas as fit. Also with "Who voted?" and a crowd', () => {
    const names = Array.from({ length: 6 }, (_, k) => '*'.repeat(60 - k)), crowd = (who, many, ...what) => Array.from({ length: many }, (_, n) => [String(10n ** 19n + BigInt(who * 1000 + n)), ...what]);
    for (const [more, each, ideas] of [[{}, 7, 6], [{ names: true }, 7, 6], [{ names: true }, 40, 39]]) {
        const v = cast(memberVote(names, { question: 'q'.repeat(200), ...more }), [...names.flatMap((_, k) => crowd(k, each, k)), ...crowd(9, ideas, 'other', '*'.repeat(200))]);
        v.reworded = [names];
        for (const [what, payload] of Object.entries(everyText({ ...v, ballots: { ...v.ballots, 1: v.ballots[10n ** 19n] } }))) {
            const b = body(payload), long = `${what}: ${said(payload).length}`;
            if (b.flags & V2) assert.ok(all(b).filter((c) => c.type === 10).map((c) => c.content).join('').length <= 4000 && all(b).length <= 40, long);
            else if (what !== 'log') assert.ok((b.content || '').length <= 2000 && (b.embeds || []).every((e) => e.title.length <= 256 && e.description.length <= 4096 && (e.fields || []).every((f) => f.name.length <= 256 && f.value.length <= 1024)) && said(b.embeds ? payload : '').length <= 6000, long);
        }
        // `!picvote` while members can send in pictures for the next vote: the last result and one more line.
        const url = `https://discord.com/channels/${10n ** 19n}/${10n ** 19n}/${10n ** 19n}`, status = said(P.result({ ...P.summary(v, T0), url, runoff: url, pictures: [] })), line = C.text.line({ question: 'q'.repeat(200), closesAt: T0 }, url);
        assert.ok(status.length > 3000 && status.length + line.length <= 4000, `${status.length} and ${line.length}`);
    }
    assert.ok(P.asTyped('x'.repeat(60)) === 'x'.repeat(60) && P.asTyped('*'.repeat(60)).length <= 91 && P.asTyped('*'.repeat(45)) === '\\*'.repeat(45));
});

// ── A small Discord, two state files and a clock ────────────────────────────

const settle = async () => { for (let k = 0; k < 25; k++) await new Promise((done) => setImmediate(done)); };
const quietly = async (fn) => { const { error, log, warn } = console; console.error = console.log = console.warn = () => {}; try { return await fn(); } finally { Object.assign(console, { error, log, warn }); } };
const no = (message, code, status) => Object.assign(new Error(message), { code, status });
const unknownMessage = () => no('Unknown Message', 10008, 404), unavailable = () => no('503 Service Unavailable', undefined, 503);
let fileSeq = 0;
/** What Discord sends along with a pop-up for a file that somebody put into it. */
function upload(data = png(), { filename = 'IMG 1.png', size = data.length, content_type = 'image/png' } = {}) {
    const id = String(700000 + ++fileSeq), url = `https://cdn.invalid/ephemeral-attachments/${id}/x?ex=1`;
    return { data, raw: { id, filename, size, url, proxy_url: url, content_type, ephemeral: true, width: 512, height: 512 } };
}
/** The answers to a pop-up, as Discord sends them, read by the real discord.js. */
function filledIn(modal, { name, file, ticked = true }) {
    const answer = { 19: { values: file ? [file.raw.id] : [] }, 4: { value: name }, 22: { values: ticked ? ['yes'] : [] } };
    const raw = modal.components.map(({ component: c }, k) => ({ type: 18, id: 2 * k + 1, component: { type: c.type, id: 2 * k + 2, custom_id: c.custom_id, ...answer[c.type] } }));
    const resolved = file ? { attachments: { [file.raw.id]: file.raw } } : undefined;
    return new ModalSubmitFields(raw.map((c) => ModalSubmitInteraction.transformComponent(c, resolved, {})), null);
}

/** `pages`: what makes the web pages of votes, see vote-page.test.js. Without it there are none. */
function world({ at = T0, voteState = null, collectState = null, pages = null } = {}) {
    const w = {
        boards: [], pages,
        now: at, disk: { vote: JSON.stringify(voteState), collect: JSON.stringify(collectState) }, saves: true, messages: [], replies: [], reports: [], cdn: new Map(), downloads: [], scans: new Map(),
        allowed: (id) => [ADMIN, ADMIN2].includes(id), dead: false, calls: 0, breakAt: null, onCall: null, log: [], timers: [],
    };
    let seq = 0;
    const alive = () => { if (w.dead) throw new Error('SIGKILL'); };
    /** Around everything Discord is asked. `breakAt` breaks one of them: { call, when, stop }. When 'after', Discord has done it, and only the answer is lost. */
    const around = async (what, where, act) => {
        alive();
        const broken = (when) => {
            if (!w.breakAt || w.breakAt.call !== w.calls || w.breakAt.when !== when) return;
            const { stop } = w.breakAt;
            w.breakAt = null; w.dead = stop;
            throw stop ? new Error('SIGKILL') : unavailable();
        };
        w.calls++; w.log.push(`${what} ${where}`);
        if (w.onCall) await w.onCall(what, where);
        alive();
        broken('before');
        const done = act();
        broken('after');
        return done;
    };
    const filesOf = (payload) => (payload.files || []).map((f) => ({ name: f.name, bytes: typeof f.attachment === 'string' ? fs.readFileSync(f.attachment) : f.attachment }));
    const shows = (m) => { for (const [, name] of JSON.stringify(m.body.components || []).matchAll(/attachment:\/\/([^"]+)/g)) assert.ok(m.files.some((f) => f.name === name), `Discord refuses a message that shows ${name} without that file`); return m; };
    const put = (channelId, payload) => { const m = shows({ id: String(((BigInt(w.now) - 1420070400000n) << 22n) + BigInt(++seq)), channelId, at: w.now, nonce: payload.nonce, body: JSON.parse(JSON.stringify(body(payload))), files: filesOf(payload), payload }); w.messages.push(m); return m; };
    const theOne = (channelId, id) => { const m = w.messages.find((x) => x.channelId === channelId && x.id === String(id)); if (!m) throw unknownMessage(); return m; };
    const channel = (id) => ({
        id, guildId: 'g', name: id,
        send: (payload) => around('send', id, () => {
            assert.ok(payload.enforceNonce && String(payload.nonce).length <= 25, 'every post has a nonce');
            const m = w.messages.find((x) => x.nonce === payload.nonce && w.now - x.at < 3 * MINUTE) || put(id, payload);
            return { id: m.id, channelId: id, guildId: 'g' };
        }),
        messages: {
            edit: (mid, payload) => around('edit', id, () => { const m = theOne(id, mid); m.body = { ...m.body, ...JSON.parse(JSON.stringify(body(payload))) }; if (payload.files) m.files = filesOf(payload); shows(m); return { id: m.id }; }),
            delete: (mid) => around('delete', id, () => { w.messages.splice(w.messages.indexOf(theOne(id, mid)), 1); }),
        },
    });
    const raw = (m) => ({ id: m.id, author: { id: 'elder' }, content: m.body.content || '', attachments: [], components: JSON.parse(JSON.stringify(m.body.components || []), (key, x) => (key === 'media' ? { url: `https://cdn.invalid/attachments/${m.id}/${x.url.replace('attachment://', '')}?ex=fresh`, ...(w.scans.has(m.id) ? { content_scan_metadata: { flags: w.scans.get(m.id) } } : {}) } : x)) });
    w.client = {
        user: { id: 'elder' },
        users: { createDM: async () => { throw no('Cannot send messages to this user', 50007, 403); } },
        channels: { fetch: async (id) => { alive(); if (!['votes', 'office', 'admin', 'lab', 'general'].includes(id)) throw no('Unknown Channel', 10003, 404); return channel(id); } },
        rest: { get: (route, { query } = {}) => { const [, , id, , mid] = route.split('/'); return around(mid ? 'read' : 'look', id, () => (mid ? raw(theOne(id, mid)) : w.messages.filter((m) => m.channelId === id && BigInt(m.id) > BigInt(query.get('after'))).slice(0, 100).reverse().map(raw))); } },
    };
    const download = (a) => around('download', a.url, () => {
        w.downloads.push(a.url);
        if (w.cdn.has(a.url)) return w.cdn.get(a.url);
        const [, mid, name] = /attachments\/(\d+)\/([^?]+)/.exec(a.url) || [], m = w.messages.find((x) => x.id === mid);
        if (!m) throw new Error('a picture could not be downloaded (404)');
        return m.files.find((f) => f.name === name).bytes;
    });
    const report = async (line, { act } = {}) => { w.reports.push({ line: String(line), act: Boolean(act) }); };
    const save = (which) => (state) => { if (w.dead || !w.saves) return false; w.disk[which] = JSON.stringify(state); return true; };
    /** A redeploy: only what was saved is left. */
    w.restart = () => {
        w.dead = false; w.timers = [];
        const officials = () => ['office', 'admin'], may = (i) => w.allowed(i.user.id);
        const collect = w.collect = createPictureCollect({ client: w.client, channelId: 'votes', officialIds: officials, state: JSON.parse(w.disk.collect), save: save('collect'), report, download, mayPick: may, voteFrom: (id) => w.desk.voteFrom(id), web: Boolean(w.pages), now: () => w.now });
        w.desk = createPictureVote({ client: w.client, channelId: 'votes', generalId: () => 'general', officialIds: officials, state: JSON.parse(w.disk.vote), save: save('vote'), report, download, isGeneral: (c) => c.id === 'general', mayStart: may, collect, pages: w.pages, makeBoard: async (pictures, { tile }) => { w.boards.push(pictures); return Buffer.from(`one picture of ${pictures.length}${tile ? ' and Other' : ''}`); }, now: () => w.now, later: (fn, ms) => w.timers.push({ fn, ms }) });
        return w;
    };
    w.tick = async () => { await Promise.all([w.desk.tick(), w.collect.tick()]); await settle(); };
    /** Time passes, with a look every hour, or more often. */
    w.pass = async (ms, step = HOUR) => { for (const end = w.now + ms; w.now < end;) { w.now = Math.min(end, w.now + step); await w.tick(); } };
    /** `!picvote <text>`: the words of the answer. The message is w.last. */
    w.say = async (text, { files = [], from = ADMIN, channel: where = 'lab' } = {}) => {
        const message = {
            author: { id: from }, guildId: 'g', channel: { id: where }, reference: null, attachments: new Collection(files.map((f) => [f.raw.id, { id: f.raw.id, url: f.raw.url, size: f.raw.size, contentType: f.raw.content_type }])),
            reply: async (payload) => { alive(); const m = put(where, payload); w.replies.push(m); w.last = m; return { id: m.id }; },
        };
        for (const f of files) w.cdn.set(f.raw.url, f.data);
        w.last = null;
        await w.desk.command(message, text);
        await settle();
        return w.last ? said(w.last.payload) : '';
    };
    /** A click, or a pop-up that was sent. NOT awaited: i.done is what the bot is still doing. */
    w.press = (userId, customId, { fields, on, values } = {}) => {
        const at = on || w.messages.find((m) => JSON.stringify(m.body.components || []).includes(`"${customId}"`)) || { id: '1', channelId: 'votes' };
        const first = () => { alive(); assert.ok(!i.replied && !i.deferred, 'an interaction is answered once'); };
        const i = {
            customId, user: { id: userId }, member: { id: userId }, guildId: 'g', channelId: at.channelId, message: { id: at.id }, fields, values, component: values && all(at.body).find((c) => c.custom_id === customId), replied: false, deferred: false, heard: [], modals: [], open: false,
            isButton: () => !fields && !values, isModalSubmit: () => Boolean(fields), isStringSelectMenu: () => Boolean(values),
            async reply(p) { first(); assert.strictEqual(p.flags, ONLY_YOU); i.replied = true; i.heard.push(said(p)); [i.list] = p.embeds || []; assert.deepStrictEqual(p.allowedMentions, { parse: [] }); },
            async deferReply(p) { first(); assert.strictEqual(p.flags, ONLY_YOU); i.deferred = i.open = true; },
            async deferUpdate() { first(); i.deferred = true; },
            async editReply(p) { alive(); assert.ok(i.open && !i.replied); i.replied = true; i.heard.push(said(p)); assert.deepStrictEqual(p.allowedMentions, { parse: [] }); },
            async followUp(p) { alive(); assert.ok((i.deferred || i.replied) && !i.open, 'nothing to follow up on'); assert.strictEqual(p.flags, ONLY_YOU); i.heard.push(said(p)); },
            async showModal(m) { first(); assert.ok(!fields); i.replied = true; i.modals.push(JSON.parse(JSON.stringify(new ModalBuilder(m).toJSON()))); },
        };
        i.done = w.desk.interaction(i);
        return i;
    };
    w.click = async (userId, customId, more) => { const i = w.press(userId, customId, more); await i.done; await settle(); return i.heard.join('\n'); };
    /** Opens the pop-up. */
    w.box = async (userId) => { const i = w.press(userId, `pc:${w.state().collection.id}:send`); await i.done; return i.modals[0] || i.heard[0]; };
    /** The whole way of a member: the button, the pop-up, a picture and its name. What they read at the end. */
    w.send = async (userId, name, { file = upload(), ticked } = {}) => {
        const box = await w.box(userId);
        if (typeof box === 'string') return box;
        if (file) w.cdn.set(file.raw.url, file.data);
        return w.click(userId, box.custom_id, { fields: filledIn(box, { name, file, ticked }) });
    };
    /** What "Who voted?" answers to this person: the names under each choice, or the words when there is no list. */
    w.who = async (userId, id) => {
        const i = w.press(userId, `pv:${id}:who`);
        await i.done; await settle();
        assert.strictEqual(i.heard.length, 1);
        assert.doesNotMatch(i.heard[0], LIVE);
        return i.list ? Object.fromEntries(i.list.fields.map((f) => [f.name, f.value])) : i.heard[0];
    };
    w.state = () => JSON.parse(w.disk.collect) || C.emptyState();
    w.votes = () => JSON.parse(w.disk.vote) || { open: [], past: [], drafts: [] };
    w.entry = (name) => w.state().collection.entries.find((e) => e.name === name);
    w.in = (channelId) => w.messages.filter((m) => m.channelId === channelId);
    w.about = (name) => w.in('office').filter((m) => said({ ...m.body, flags: V2 }).startsWith(`### 📮 ${P.asTyped(name)}\n`));
    w.pick = (name, by = ADMIN) => w.click(by, `pc:${w.entry(name).id}:pick`);
    /** The post with the button. */
    w.post = () => w.in('votes').find((m) => /^## 📮 /.test(said({ ...m.body })));
    return w.restart();
}
const text = (m) => said({ ...m.body });
/** A world where members can send in pictures, with some that are there: [member, name, picked?]. */
async function open(pictures = [], options) {
    const w = world(options);
    const answer = await w.say('collect New server icon?');
    assert.match(answer, /^✅ Members can send in pictures/);
    for (const [by, name, picked] of pictures) {
        assert.match(await w.send(by, name), /^✅ /);
        if (picked) assert.match(await w.pick(name), /^✅ /);
    }
    return w;
}

// ── lib/picture-collect-desk.js ─────────────────────────────────────────────

test('`!picvote collect` posts one button in the vote channel, only for officials to type, and only one at a time', async () => {
    const w = world();
    assert.deepStrictEqual(['collect', 'COLLECT Q?', 'collect close', 'collect\ndrop'].map(w.desk.needs), Array(4).fill('admin'));
    assert.match(await w.say('collect'), /^Type the question of the vote/);
    assert.match(await w.say('collect Q? | Thor | Wukong'), /^❌ That needs only a question/);
    assert.match(await w.say('collect close'), /^Nobody is collecting/);
    assert.strictEqual(w.in('votes').length, 0);
    const answer = await w.say('collect New server icon? | 3 days');
    const post = w.post(), { collection } = w.state();
    assert.ok(answer.includes(`https://discord.com/channels/g/votes/${post.id}`) && answer.includes('<#office>'), answer);
    assert.deepStrictEqual([collection.question, collection.closesAt - T0, collection.messageId, collection.by], ['New server icon?', 3 * DAY, post.id, ADMIN]);
    assert.deepStrictEqual(buttons(post.body).map((b) => b.custom_id), [`pc:${collection.id}:send`]);
    assert.deepStrictEqual(post.body.allowed_mentions.parse, []);
    assert.deepStrictEqual(w.reports.map((r) => r.act), [false]);
    for (const again of ['collect', 'collect Another one?']) assert.match(await w.say(again), /^📮 Members can send in pictures for “New server icon\?” until/);
    assert.strictEqual(w.in('votes').length, 1);
    assert.match(await w.say(''), /There has been no picture vote yet\.\n\n📮 \*\*Pictures wanted\*\* for “New server icon\?”/);
});
test('a member sends one in: private answer, and the officials get it blurred, clean and with who sent it', async () => {
    const w = await open(), file = upload(jpg(600, 600, { extra: [segment(0xe1, exif(6))], tail: SECRET }), { filename: `${SECRET}.png` });
    const heard = await w.send('1001', '  Thor \n the  Great ', { file });
    assert.match(heard, /^✅ \*\*Thor the Great\*\* is with the officials\. They look at every picture first, and not every one gets into the vote\.\n.*2 more times\.\n💜 Thank you for joining in!$/);
    const [m] = w.in('office'), entry = w.entry('Thor the Great');
    assert.strictEqual(w.in('office').length, 1);
    assert.match(text(m), /Thor the Great\nFrom <@1001>, for “New server icon\?”/);
    assert.deepStrictEqual(m.body.allowed_mentions.parse, []);
    assert.strictEqual(all(m.body).find((c) => c.type === 12).items[0].spoiler, true);
    assert.deepStrictEqual(m.files.map((f) => f.name), ['picture.jpg']);
    assert.ok(!has(m.files[0].bytes, SECRET) && has(m.files[0].bytes, 'Exif'));
    assert.ok(!JSON.stringify(m.body).includes('GPS'), 'the name of the file does not go on either');
    assert.deepStrictEqual([entry.by, entry.messageId, entry.channelId, w.state().collection.tries], ['1001', m.id, 'office', { 1001: 1 }]);
    assert.deepStrictEqual(w.downloads, [file.raw.url], 'copied right away');
});
test('a refusal says why in plain words, sends nothing on and is no try; the fourth picture does not even get a pop-up', async () => {
    const w = await open([['2002', 'Loki']]);
    for (const [name, options, why] of [
        ['Thor', { file: upload(Buffer.from('GIF89a')) }, /GIFs and other moving/], ['Thor', { file: upload(Buffer.from('%PDF-1.7')) }, /no PNG, JPG or WebP/], ['Thor', { file: upload(png(100, 100)) }, /only 100 x 100 pixels/],
        ['Thor', { file: upload(png(), { size: 6.02 * 1024 * 1024 }) }, /has 6\.1 MB, and the most is 4 MB/], ['Thor', { file: upload(Buffer.concat([png(), Buffer.alloc(4 * 1024 * 1024)]), { size: 5 }) }, /the most is 4 MB/],
        ['LOKI', {}, /Another picture is called \*\*LOKI\*\* already/], ['Other', {}, /button called Other/], ['a|b', {}, /The sign `\|` does not work/], ['Thor', { ticked: false }, /needs your tick/], ['Thor', { file: null }, /no picture/],
    ]) {
        const heard = await w.send('1001', name, options);
        assert.match(heard, why);
        assert.match(heard, /^❌ [^]*Nothing was sent, and this does not count as a try/, heard);
    }
    assert.strictEqual(w.in('office').length, 1);
    assert.ok(!w.downloads.includes(undefined) && w.downloads.length === 1 + 4, 'what is too big by its number, or has a wrong name, is not even loaded');
    for (const name of ['A', 'B', 'C']) assert.match(await w.send('1001', name), /^✅/);
    assert.match(await w.send('1001', 'D'), /^You have sent in 3 pictures/);
    assert.strictEqual((await w.box('3003')).title, 'Send in a picture');
    assert.deepStrictEqual(w.in('office').map((m) => text(m).split('\n')[0]), ['### 📮 Loki', '### 📮 C'], 'the last one counts, the others are gone');
});
test('DISCORD WAITS 3 SECONDS: a member who sends a picture in is answered before the bot loads it, however long that takes', async () => {
    const w = await open(), box = await w.box('1001'), file = upload();
    w.onCall = (what) => (what === 'download' ? new Promise(() => {}) : undefined);
    const i = w.press('1001', box.custom_id, { fields: filledIn(box, { name: 'Thor', file }) });
    await settle();
    assert.deepStrictEqual([i.deferred, w.log.at(-1).split(' ')[0]], [true, 'download']);
});
test('a member cannot see that their picture was refused: the pop-up and the answers are the same as before', async () => {
    const w = await open([['1001', 'A'], ['1001', 'B']]), before = await w.box('1001');
    await w.click(ADMIN, `pc:${w.entry('B').id}:no`);
    assert.deepStrictEqual(await w.box('1001'), before);
    await w.send('1001', 'C');
    const full = await w.box('1001');
    await w.click(ADMIN, `pc:${w.entry('C').id}:no`);
    assert.strictEqual(await w.box('1001'), full);
    assert.strictEqual(full, 'You have sent in 3 pictures, and that is the most. Thank you!', 'nothing about one that counts: it may be gone');
});
test('whoever sends two at the same moment has sent one, and the 25 that wait are never more', async () => {
    const w = await open(), box = await w.box('1001'), sent = [upload(), upload()];
    for (const f of sent) w.cdn.set(f.raw.url, f.data);
    const both = sent.map((file, k) => w.press('1001', box.custom_id, { fields: filledIn(box, { name: `N${k}`, file }) }));
    await Promise.all(both.map((i) => i.done)); await settle();
    assert.match(both[0].heard[0], /^✅/);
    assert.match(both[1].heard[0], /still on its way/);
    assert.deepStrictEqual([w.in('office').length, w.state().collection.tries], [1, { 1001: 1 }]);

    const boxes = await Promise.all(Array.from({ length: 26 }, async (_, k) => [`3${k}`, await w.box(`3${k}`)]));
    const all26 = boxes.map(([who, b], k) => { const file = upload(); w.cdn.set(file.raw.url, file.data); return w.press(who, b.custom_id, { fields: filledIn(b, { name: k === 3 ? 'M2' : `M${k}`, file }) }); });
    await Promise.all(all26.map((i) => i.done)); await settle();
    const heard = all26.map((i) => i.heard[0]);
    assert.deepStrictEqual([heard.filter((x) => x.startsWith('✅')).length, heard.filter((x) => x === C.text.crowded()).length, heard.filter((x) => /called \*\*M2\*\* already/.test(x)).length], [24, 1, 1]);
    assert.strictEqual(C.waiting(w.state().collection).length, 25);
    assert.strictEqual(await w.send('zed', 'Z'), C.text.crowded());
});
test('the officials pick: six at most, "Take it out" and back again, in the order of picking; members cannot', async () => {
    const w = await open([...'ABCDEFG'].map((n, k) => [`10${k}`, n]));
    assert.match(await w.click('1001', `pc:${w.entry('A').id}:pick`), /Only officials/);
    assert.match(await w.click('1001', `pc:${w.entry('A').id}:no`), /Only officials/);
    assert.strictEqual(C.picks(w.state().collection).length, 0);
    assert.match(await w.pick('B'), /^✅ \*\*B\*\* is picked\. 1 of 6 are picked\. A vote needs at least two\.$/);
    assert.deepStrictEqual(labels(w.about('B')[0].body), ['Take it out', 'No']);
    for (const n of 'ACDE') await w.pick(n);
    // Two officials at the same moment, and one place left.
    const both = ['F', 'G'].map((n, k) => w.press([ADMIN, ADMIN2][k], `pc:${w.entry(n).id}:pick`));
    await Promise.all(both.map((i) => i.done)); await settle();
    assert.match(both[0].heard[0], /^✅ \*\*F\*\* is picked\. 6 of 6/);
    assert.strictEqual(both[1].heard[0], C.text.full());
    assert.match(await w.click(ADMIN, `pc:${w.entry('B').id}:out`), /^↩️ \*\*B\*\* is out again\. 5 of 6/);
    assert.deepStrictEqual(labels(w.about('B')[0].body), ['Put it in the vote', 'No']);
    assert.match(await w.pick('G'), /6 of 6/);
    assert.deepStrictEqual(C.picks(w.state().collection).map((e) => e.name), [...'ACDEFG']);
    // Pressed twice, or on a message that was not drawn again: the same answer, and the button is put right.
    const old = w.about('G')[0], { id } = w.entry('G');
    old.body = { ...old.body, components: JSON.parse(JSON.stringify(body(C.review(w.state().collection, { ...w.entry('G'), picked: undefined })).components)) };
    assert.match(await w.click(ADMIN2, `pc:${id}:pick`), /\*\*G\*\* is picked/);
    assert.deepStrictEqual(labels(w.about('G')[0].body), ['Take it out', 'No']);
});
test('a new picture takes the place of a picked one and waits: nothing that no official has seen is ever picked', async () => {
    const w = await open([['1001', 'Thor', true], ['2002', 'Loki', true]]), old = w.entry('Thor').id;
    assert.match(await w.send('1001', 'Hela', { file: upload(png(300, 300)) }), /^✅ \*\*Hela\*\* is with the officials/);
    assert.deepStrictEqual([C.picks(w.state().collection).map((e) => e.name), C.waiting(w.state().collection).map((e) => e.name)], [['Loki'], ['Hela']]);
    assert.strictEqual(w.about('Thor').length, 0, 'the message with the old one is gone');
    assert.match(text(w.about('Hela')[0]), /It takes the place of \*\*Thor\*\* from the same member, \*\*which was picked\*\* and is out now/);
    assert.deepStrictEqual(labels(w.about('Hela')[0].body), ['Put it in the vote', 'No']);
    assert.strictEqual(await w.click(ADMIN, `pc:${old}:pick`), C.text.gone(), 'a press that was on its way');
    assert.strictEqual(await w.click(ADMIN, `pc:${old}:out`), C.text.gone());
    assert.match(await w.say('new'), /Only one picture is picked/);
});
test('"No": the message goes, one line in the log says who, and the member hears nothing', async () => {
    const w = await open([['1001', LINK], ['2002', 'Loki', true]]), before = w.reports.length;
    assert.match(await w.click(ADMIN2, `pc:${w.entry(LINK).id}:no`), /is refused/);
    const [line, ...more] = w.reports.slice(before);
    assert.deepStrictEqual([more.length, line.act], [0, false]);
    assert.ok(line.line.includes('<@1001>') && line.line.includes(`<@${ADMIN2}>`) && asRead(line.line).includes(LINK), line.line);
    assert.doesNotMatch(line.line, LIVE);
    assert.strictEqual(w.about(LINK).length, 0);
    await w.click(ADMIN, `pc:${w.entry('Loki').id}:no`);
    assert.deepStrictEqual([w.in('office').length, w.state().collection.entries, w.state().chores], [0, [], []], 'a picked one too');
    assert.match(await w.send('1001', 'Second try'), /once more/, 'it was a try, and there are more');
});
test('what Discord has marked cannot be picked, and the mark is read when the button is pressed', async () => {
    const w = await open([['1001', 'Thor'], ['2002', 'Loki', true], ['3003', 'Hela', true]]);
    w.scans.set(w.entry('Thor').messageId, 1);
    assert.strictEqual(await w.pick('Thor'), C.text.flagged());
    assert.ok(!w.entry('Thor').picked);
    w.scans.set(w.entry('Thor').messageId, 0);
    assert.match(await w.pick('Thor'), /is picked/);
    w.onCall = (what) => { if (what === 'read') throw unavailable(); };
    await w.click(ADMIN, `pc:${w.entry('Thor').id}:out`);
    assert.strictEqual(await quietly(() => w.pick('Thor')), C.text.notChecked(), 'not known is not the same as fine');
    w.onCall = null;
    w.scans.set(w.entry('Hela').messageId, 2);                                  // the mark came after the pick
    assert.match(await w.say('new'), /^❌ \*\*Hela\*\* cannot be used/);
    assert.deepStrictEqual([C.picks(w.state().collection).map((e) => e.name), w.about('Hela').length, w.votes().drafts || []], [['Loki'], 0, []]);
});
test('`!picvote new` without a picture: the picked ones with their names and the question, and from there everything is as always', async () => {
    const w = world(), files = { Thor: png(400, 400), Loki: jpg(500, 500), [LINK]: png(300, 300) };
    await w.say('collect New server icon?');
    for (const [k, name] of ['Hela', 'Thor', 'Loki', LINK].entries()) await w.send(`100${k}`, name, files[name] ? { file: upload(files[name]) } : {});
    for (const name of ['Loki', LINK, 'Thor']) await w.pick(name);
    await w.say('new');
    const panel = w.last, [draft] = w.votes().drafts;
    assert.deepStrictEqual([draft.question, draft.choices, draft.images, draft.days, draft.by, draft.fromMembers], ['New server icon?', ['Loki', LINK, 'Thor'], ['1.jpg', '2.png', '3.png'], 7, ADMIN, true]);
    assert.deepStrictEqual(panel.files.map((f) => f.name), ['1.jpg', '2.png', '3.png', 'board-other.webp']);
    assert.ok(w.boards.length === 1 && w.boards[0].every((b, k) => b.equals(panel.files[k].bytes)), 'one picture of them all, made of the clean ones');
    assert.strictEqual(String(panel.files[3].bytes), 'one picture of 3 and Other');
    assert.ok(['Loki', LINK, 'Thor'].every((name, k) => panel.files[k].bytes.equals(cleanPicture(files[name]).data)), 'each picture with its own name');
    assert.doesNotMatch(text(panel), LIVE);
    assert.strictEqual(w.in('office').length, 4, 'nothing goes before the vote has started');

    // Trying it out is not the vote.
    await w.click(ADMIN, `pv:${draft.id}:test`, { on: panel });
    await w.tick();
    assert.ok(w.votes().open.find((v) => v.test) && w.state().collection.entries.length === 4);
    await w.say('cancel test');

    await w.click(ADMIN, `pv:${draft.id}:start`, { on: panel });
    const vote = w.votes().open.find((v) => !v.test), post = w.in('votes').find((m) => m.id === vote.messageId);
    assert.deepStrictEqual([vote.id, vote.choices, post.files.length], [draft.id, ['Loki', LINK, 'Thor'], 4]);
    await w.tick();
    assert.deepStrictEqual(w.state(), { collection: null, chores: [] }, 'nothing says any more who sent what');
    assert.strictEqual(w.in('office').length, 0);
    assert.ok(text(w.post()).includes(`https://discord.com/channels/g/votes/${vote.messageId}`));
    assert.strictEqual(buttons(w.post().body).length, 0);
    assert.strictEqual(await w.click('1001', `pv:${vote.id}:1`, { on: post }), `✅ Your vote: **${P.asTyped(LINK)}**. Press another button if you change your mind.`);
    const same = await w.click('1001', `pv:${vote.id}:1`, { on: post });
    assert.ok(asRead(same).includes(`You already voted for **${LINK}**`) && !LIVE.test(same), same);
    assert.strictEqual(await w.click('5005', `pc:${draft.id}:send`), C.text.over());
    // The post with the link in it is not taken for the result, which goes into the same channel.
    w.now = vote.closesAt;
    await w.tick();
    assert.strictEqual(w.votes().past.length, 1);
    assert.strictEqual(w.in('votes').filter((m) => /🏆 .* wins/.test(text(m))).length, 1);
    for (const m of w.in('votes')) assert.doesNotMatch(text(m), LIVE);
});
test('a picture that was refused, taken out or replaced after the setup was opened does not get into a vote with it', async () => {
    const changes = {
        refused: (w) => w.click(ADMIN2, `pc:${w.entry('Loki').id}:no`),
        'taken out': (w) => w.click(ADMIN2, `pc:${w.entry('Loki').id}:out`),
        replaced: (w) => w.send('2002', 'Hela'),
    };
    for (const [what, change] of Object.entries(changes)) {
        const w = await open([['1001', 'Thor', true], ['2002', 'Loki', true], ['3003', 'Odin', true]]);
        await w.say('new');
        const panel = w.last, [{ id }] = w.votes().drafts;
        await change(w);
        w.restart();
        for (const button of ['start', 'test']) assert.strictEqual(await w.click(ADMIN, `pv:${id}:${button}`, { on: panel }), C.text.outdated(), `${what}: ${button}`);
        assert.deepStrictEqual([w.votes().open, w.votes().drafts.length], [[], 1], what);
        await w.say('new');
        await w.click(ADMIN, `pv:${w.votes().drafts[1].id}:start`, { on: w.last });
        assert.deepStrictEqual(w.votes().open[0].choices, ['Thor', 'Odin'], what);
    }
    // Taken out and picked again is the same picture. And refused while Start loads the pictures is refused in time.
    const w = await open([['1001', 'Thor', true], ['2002', 'Loki', true], ['3003', 'Odin', true]]);
    await w.say('new');
    const panel = w.last, start = `pv:${w.votes().drafts[0].id}:start`, { id } = w.entry('Loki');
    await w.click(ADMIN, `pc:${id}:out`); await w.pick('Loki');
    w.onCall = (call) => { if (call === 'download') { w.onCall = null; return w.click(ADMIN2, `pc:${id}:no`); } };
    assert.strictEqual(await w.click(ADMIN, start, { on: panel }), C.text.outdated());
    assert.deepStrictEqual(w.votes().open, []);
});
test('a setup with only good pictures starts, also when the collection it came from is long forgotten', async () => {
    for (const late of [false, true]) {
        const w = await open([['1001', 'Thor', true], ['2002', 'Loki', true], ['3003', 'Hela']]);
        await w.say('collect close');
        if (late) await w.pass(7 * DAY - HOUR, 6 * HOUR);
        await w.say('new');
        const panel = w.last;
        if (late) await w.pass(2 * HOUR); else await w.click(ADMIN, `pc:${w.entry('Hela').id}:no`);
        assert.strictEqual(w.state().collection === null, late);
        await w.click(ADMIN, `pv:${w.votes().drafts[0].id}:start`, { on: panel });
        assert.deepStrictEqual(w.votes().open[0].choices, ['Thor', 'Loki']);
    }
});
test('as soon as the vote has started nobody can send one in, also in the minute before the bot looks', async () => {
    const w = await open([['1001', 'Thor', true], ['2002', 'Loki', true]]), box = await w.box('3003'), file = upload();
    await w.say('new');
    await w.click(ADMIN, `pv:${w.votes().drafts[0].id}:start`, { on: w.last });
    w.cdn.set(file.raw.url, file.data);
    assert.strictEqual(await w.click('3003', box.custom_id, { fields: filledIn(box, { name: 'Late', file }) }), C.text.over());
    assert.strictEqual(await w.box('4004'), C.text.over());
    assert.doesNotMatch(await w.say(''), /Pictures wanted/);
    assert.deepStrictEqual([w.state().collection.entries.length, w.in('office').length], [2, 2]);
});
test('the post stays true: after the vote, after a cancelled one, and when the vote is over before the bot looks', async () => {
    for (const end of ['close real', 'cancel real', 'close real at once']) {
        const w = await open([['1001', 'Thor', true], ['2002', 'Loki', true]]);
        await w.say('new');
        await w.click(ADMIN, `pv:${w.votes().drafts[0].id}:start`, { on: w.last });
        const { messageId } = w.votes().open[0];
        if (!end.includes('at once')) await w.tick();
        if (end === 'cancel real') assert.match(await w.say('cancel'), /Its pictures came from members and go with it, so save the ones you still need\.\nIf you mean it, type `!picvote cancel real`/);
        assert.doesNotMatch(await w.say('close'), /Its pictures/);
        await w.say(end.replace(' at once', ''));
        assert.strictEqual(w.votes().open.length, 0);
        await w.pass(DAY);
        assert.strictEqual(w.state().collection, null, end);
        assert.match(text(w.post()), /^## 📮 New server icon\?\nThis is closed now\./, end);
        assert.ok(text(w.post()).includes(`/${messageId})`) && !/is open/.test(text(w.post())), end);
    }
});
test('a panel that was filled before the collection ended still ends it, and the one from an earlier restart too', async () => {
    const w = await open([['1001', 'Thor', true], ['2002', 'Loki', true], ['3003', 'Hela']]);
    await w.say('new'); const first = w.last;
    await w.say('new');
    await w.say('collect close');
    w.restart(); await w.tick();
    await w.click(ADMIN, `pv:${w.votes().drafts[0].id}:start`, { on: first });
    assert.strictEqual(w.votes().open.length, 1);
    w.restart(); await w.tick();
    assert.deepStrictEqual([w.state(), w.in('office').length], [{ collection: null, chores: [] }, 0]);
});
test('`!picvote new` with too little: it says what is missing, and with pictures of its own nothing changes', async () => {
    const w = await open([['1001', 'Thor'], ['2002', 'Loki']]);
    assert.match(await w.say('new'), /^❌ There is no picture\.[^]*Or pick from what members sent in for “New server icon\?”\. There are 2 pictures, none of them picked\. The buttons are in <#office>/);
    await w.pick('Thor');
    assert.match(await w.say('new'), /^❌ Only one picture is picked for the vote: \*\*Thor\*\*\. A vote needs at least two\. Pick another one in <#office>\. Or save that picture, and attach it to `!picvote new` together with one of your own\.$/);
    await w.pick('Loki');
    assert.match(await w.say('new Which one? | A | B'), /There is no picture\.[^]*Or type only `!picvote new`/);
    assert.deepStrictEqual(w.votes().drafts || [], []);
    await w.say('new Which one? | A | B', { files: [upload(), upload()] });
    assert.deepStrictEqual([w.votes().drafts[0].choices, 'fromMembers' in w.votes().drafts[0], w.state().collection.panels], [['A', 'B'], false, []]);
    // Somebody deleted the message by hand, and the picture with it.
    w.messages.splice(w.messages.indexOf(w.about('Loki')[0]), 1);
    assert.match(await w.say('new'), /\*\*Loki\*\* cannot be used[^]*Type `!picvote new` again/);
    assert.match(await w.say('new'), /Only one picture is picked/);
    const plainWorld = world();
    assert.strictEqual(await plainWorld.say('new'), P.text.noPictures('new'), 'without a collection it is as before');
});
test('the end: by itself when the time is up, with one line for the officials; early with `close`; and after 7 more days everything is forgotten', async () => {
    for (const early of [false, true]) {
        const w = await open([['1001', 'Thor', true], ['2002', 'Loki']]), before = w.reports.length;
        if (early) assert.match(await w.say('collect close'), /No more pictures come in[^]*There are 2 pictures, 1 of them picked/);
        else await w.pass(7 * DAY, 6 * HOUR);
        const ended = w.now;
        assert.deepStrictEqual(w.reports.slice(before).map((r) => r.act), [!early]);
        assert.match(w.reports.at(-1).line, /closed.*There are 2 pictures, 1 of them picked\. `!picvote new` without a picture/);
        assert.ok(w.reports.at(-1).line.endsWith(` The bot deletes them on <t:${(ended + 7 * DAY) / 1000}:F>.`), 'nobody loses a picture without having been told');
        assert.strictEqual(buttons(w.post().body).length, 0);
        assert.match(text(w.post()), /2 people sent in a picture/);
        assert.strictEqual(await w.click('3003', `pc:${w.state().collection.id}:send`), C.text.over());
        assert.doesNotMatch(await w.say(''), /Pictures wanted/);
        assert.match(await w.say('collect close'), /No more pictures come in/);
        assert.match(await w.pick('Loki'), /2 of 6/, 'picking goes on');
        await w.pass(7 * DAY - HOUR, 6 * HOUR);
        assert.strictEqual(w.in('office').length, 2);
        const pick = w.entry('Loki').id;
        await w.pass(HOUR);
        assert.ok(w.now - ended >= 7 * DAY);
        assert.deepStrictEqual([w.state(), w.in('office').length], [{ collection: null, chores: [] }, 0]);
        assert.strictEqual(await w.click(ADMIN, `pc:${pick}:out`), C.text.gone());
        assert.match(await w.say('collect Next one?'), /^✅/);
    }
});
test('a second collection does not throw away what was sent in for the first, picked or not: that takes the word `drop`', async () => {
    const w = await open([['1001', 'Thor', true], ['2002', 'Loki']]);
    assert.match(await w.say('collect drop'), /can still send in/);
    await w.say('collect close');
    assert.match(await w.say('collect Next one?'), /To throw these pictures away and start another one, type `!picvote collect drop` first/);
    assert.strictEqual(w.in('office').length, 2);
    assert.match(await w.say('collect drop'), /thrown away/);
    assert.match(w.reports.at(-1).line, new RegExp(`thrown away by <@${ADMIN}>`));
    assert.strictEqual(w.in('office').length, 0);
    assert.match(await w.say('collect Next one?'), /^✅/);
    // The officials have 7 days to look at them, also when nothing is picked yet.
    await w.send('1001', 'Thor'); await w.say('collect close');
    assert.match(await w.say('collect Third one?'), /There is 1 picture, not picked yet\.[^]*The bot deletes it on <t:\d+:F>\.\nTo throw these pictures away/);
    assert.deepStrictEqual([w.state().collection.question, w.in('office').length], ['Next one?', 1]);
    // Nobody waits for an answer about a refused one.
    await w.click(ADMIN, `pc:${w.entry('Thor').id}:no`);
    assert.match(await w.say('collect Third one?'), /^✅/);
    assert.strictEqual(w.state().collection.question, 'Third one?');
});
test('a word that is no question is not posted, `real` changes nothing, and a post that was a mistake can be taken back', async () => {
    const w = world();
    for (const typed of ['collect stop', 'collect cancel real', 'collect preview New icon?']) assert.match(await w.say(typed), /^❌ .*(nothing was posted|Nothing was posted)/, typed);
    for (const typed of ['collect close real', 'collect drop real']) assert.match(await w.say(typed), /^Nobody is collecting/, typed);
    assert.strictEqual(w.in('votes').length, 0);
    await w.say('collect Wrong channel?');
    assert.match(await w.say('collect close real'), /No more pictures come in/);
    assert.match(await w.say('collect drop'), /Nobody has sent in a picture for “Wrong channel\?”, so its post is deleted\. You can start another one now\./);
    assert.deepStrictEqual([w.in('votes').length, w.state()], [0, { collection: null, chores: [] }]);
    // Somebody has sent one in: the post stays, and says that it is closed.
    await w.say('collect Icon?'); await w.send('1001', 'Thor'); await w.say('collect close');
    assert.match(await w.say('collect drop'), /The pictures for “Icon\?” are thrown away/);
    assert.match(text(w.post()), /This is closed now\. 1 person sent in a picture/);
});
test('in the minute between the end and the next look, no command leaves the post behind with its button', async () => {
    for (const [typed, answer] of [['collect Next one?', /^✅/], ['collect drop', /^🗑️/], ['collect close', /No more pictures/], ['collect', /No more pictures/]]) for (const sent of [false, true]) {
        const w = await open(sent ? [['1001', 'Thor']] : []), post = w.post().id;
        if (sent) await w.click(ADMIN, `pc:${w.entry('Thor').id}:no`);          // so that nothing stands in the way of the next one
        w.now += 7 * DAY + 20e3;
        assert.match(await w.say(typed), answer, typed);
        await w.pass(5 * MINUTE, MINUTE);
        const old = w.in('votes').find((m) => m.id === post);
        assert.ok(old ? !buttons(old.body).length && /This is closed now/.test(text(old)) : typed === 'collect drop' && !sent, `${typed}, ${sent}`);
        assert.strictEqual(w.in('votes').filter((m) => buttons(m.body).length).length, typed.endsWith('?') ? 1 : 0, typed);
    }
    // The same when the vote has just started.
    const w = await open([['1001', 'Thor', true], ['2002', 'Loki', true]]);
    await w.say('new');
    await w.click(ADMIN, `pv:${w.votes().drafts[0].id}:start`, { on: w.last });
    assert.match(await w.say('collect Next one?'), /^✅/);
    const old = w.in('votes').find((m) => /New server icon\?\nThis is closed now\. The officials picked/.test(text(m)));
    assert.ok(old && !buttons(old.body).length);
});

// ── Such a vote, and "Who voted?" ───────────────────────────────────────────

const TOLD = '👥 Everybody who votes here can see who voted for what. Once it closes, everybody can.';
const whoButtons = (m) => labels(m.body).filter((x) => x === 'Who voted?').length;
const NAME = P.asTyped(LINK);
/** Three picked pictures, one of them with a link as its name, in a setup with "Show who voted for what" ticked. The panel is w.panel. */
async function named() {
    const w = await open([['1001', LINK, true], ['2002', 'Loki', true], ['3003', 'Thor', true]]);
    await w.say('new');
    w.panel = w.last;
    [w.draft] = w.votes().drafts;
    await w.click(ADMIN, `pv:${w.draft.id}:options`, { on: w.panel, values: ['other', 'dms', 'call', 'names'] });
    return w;
}
/** Started, and the bot has seen it. */
async function namedVote() {
    const w = await named();
    await w.click(ADMIN, `pv:${w.draft.id}:start`, { on: w.panel });
    await w.tick();
    return w;
}
test('a vote from members\' pictures that shows who voted for what, from the setup to the history: the names stay as they were typed', async () => {
    const w = await named(), { id } = w.draft, voteAt = () => w.in('votes').find((m) => m.id === w.votes().open[0].messageId);
    const options = () => { const [d] = w.votes().drafts; return [d.names, d.fromMembers, d.color, d.choices]; };
    assert.deepStrictEqual(options(), [true, true, undefined, [LINK, 'Loki', 'Thor']]);
    assert.ok(text(w.panel).includes(TOLD) && !LIVE.test(text(w.panel)) && whoButtons(w.panel) === 1, text(w.panel));
    assert.ok(all(w.panel.body).find((c) => c.custom_id === `pv:${id}:options`).options.find((o) => o.value === 'names').default, 'and the menu shows the tick');
    w.restart();
    await w.click(ADMIN, `pv:${id}:color`, { on: w.panel, values: ['gold'] });
    assert.deepStrictEqual(options(), [true, true, 'gold', [LINK, 'Loki', 'Thor']], 'the other menus leave both alone');
    await w.click(ADMIN, `pv:${id}:start`, { on: w.panel });
    await w.tick();
    assert.deepStrictEqual([w.votes().open[0].id, w.votes().open[0].names, w.votes().open[0].fromMembers, w.state()], [id, true, true, { collection: null, chores: [] }]);
    assert.ok(text(voteAt()).includes(TOLD) && whoButtons(voteAt()) === 1);

    assert.strictEqual(await w.who('5001', id), P.text.who.first());
    assert.strictEqual(await w.click('5001', `pv:${id}:0`), `✅ Your vote: **${NAME}**. Press another button if you change your mind.\n👥 Press **Who voted?** to see the other votes. The others can see yours too.`);
    assert.strictEqual(await w.click('5001', `pv:${id}:0`), `You already voted for **${NAME}**. Press another button to change it.`);
    await w.click('5002', `pv:${id}:1`); await w.click('5002', `pv:${id}:0`);
    const names = { [`${NAME} · 2 votes`]: '<@5001>, <@5002>' };
    assert.deepStrictEqual(await w.who('5001', id), { ...names, 'Loki · 0 votes': 'Nobody yet', 'Thor · 0 votes': 'Nobody yet', 'Other · 0 votes': 'Nobody yet' });

    w.now = w.votes().open[0].closesAt;
    await w.tick(); w.restart();
    const [result] = w.in('votes').filter((m) => /🏆 .* wins/.test(text(m))), last = { ...names, 'Loki · 0 votes': 'Nobody', 'Thor · 0 votes': 'Nobody', 'Other · 0 votes': 'Nobody' };
    assert.deepStrictEqual([labels(result.body), result.files.length], [['See the vote', 'Who voted?'], 1]);
    assert.deepStrictEqual(await w.who('4242', id), last, 'for everybody now');
    const again = await w.say('history 1');
    assert.ok(again.includes(`**Who voted for what**\n**${NAME}:** <@5001>, <@5002>`), again);
    assert.strictEqual(whoButtons(w.last), 0);
    // The last result, with its button, and what members are asked for next are in one answer.
    await w.say('collect Next one?');
    assert.match(await w.say(''), /🏆 [^]*Pictures wanted\*\* for “Next one\?”/);
    assert.strictEqual(whoButtons(w.last), 1);
    for (const m of w.messages) assert.doesNotMatch(text(m), LIVE);
});
test('a setup that cannot start any more says that the options have to be set again: the next one does not show who voted for what by itself', async () => {
    const w = await named();
    await w.click(ADMIN2, `pc:${w.entry('Loki').id}:no`);
    const answer = await w.click(ADMIN, `pv:${w.draft.id}:start`, { on: w.panel });
    assert.strictEqual(answer, C.text.outdated());
    assert.match(answer, /`!picvote new` again .* set the options again/);
    await w.say('new');
    assert.deepStrictEqual(w.votes().drafts.map((d) => !!d.names), [true, false]);
    assert.ok(!text(w.last).includes(TOLD) && whoButtons(w.last) === 0, text(w.last));
});
test('a tie of members\' pictures in such a vote: the run-off shows its own voters, with the names as typed, and goes away like any other', async () => {
    for (const end of ['close real', 'cancel real']) {
        const w = await namedVote(), { id } = w.draft;
        await w.click('5001', `pv:${id}:0`); await w.click('5002', `pv:${id}:1`);
        await w.say('close real'); await w.tick();
        const [offer] = w.votes().offers, ask = w.in('office').find((m) => /^🤝/.test(text(m)));
        assert.deepStrictEqual([offer.choices, offer.fromMembers, offer.names, /500\d/.test(JSON.stringify(offer))], [[LINK, 'Loki'], true, true, false]);
        assert.ok(text(ask).includes(`\n${NAME} and Loki have 1 vote each.`), text(ask));
        assert.doesNotMatch(text(ask), /500\d/, 'the officials are not told here who it was');

        w.restart();
        assert.match(await w.click(ADMIN2, `pv:${offer.id}:again`), /^✅ The vote is open/);
        const [vote] = w.votes().open, post = w.in('votes').find((m) => m.id === vote.messageId);
        assert.deepStrictEqual([vote.choices, vote.names, vote.fromMembers, vote.tie.fromMembers, vote.ballots], [[LINK, 'Loki'], true, true, true, {}]);
        assert.ok(text(post).includes(TOLD) && text(post).includes(`**${NAME}**`) && whoButtons(post) === 1, text(post));
        assert.strictEqual(await w.who('5001', vote.id), P.text.who.first(), 'a vote in the first one does not count here');
        await w.click('5003', `pv:${vote.id}:0`);
        assert.deepStrictEqual(await w.who('5003', vote.id), { [`${NAME} · 1 vote`]: '<@5003>', 'Loki · 0 votes': 'Nobody yet' });

        assert.doesNotMatch(await w.say('cancel'), /Its pictures/, 'they are still on the post of the first one');
        await w.say(end); await w.tick(); w.restart();
        const first = { [`${NAME} · 1 vote`]: '<@5001>', 'Loki · 1 vote': '<@5002>', 'Thor · 0 votes': 'Nobody', 'Other · 0 votes': 'Nobody' };
        assert.deepStrictEqual(await w.who('4242', id), first, 'the first list stays');
        if (end === 'close real') assert.deepStrictEqual(await w.who('4242', vote.id), { [`${NAME} · 1 vote`]: '<@5003>', 'Loki · 0 votes': 'Nobody' });
        else {
            assert.strictEqual(await w.who('4242', vote.id), P.text.who.gone());
            assert.ok(!w.disk.vote.includes('5003'), 'nothing is kept of a cancelled one');
            assert.ok(text(ask).includes(P.text.runoff.removed()) && text(ask).includes(NAME), text(ask));
        }
        for (const m of w.messages) assert.doesNotMatch(text(m), LIVE);
    }
});
test('trying such a vote out: it shows its voters, before and after closing, and the pictures from the members stay where they are', async () => {
    const w = await named(), before = w.state(), attempt = `pv:${w.draft.id}:test`;
    assert.match(await w.click(ADMIN, attempt, { on: w.panel }), /^✅ The test vote is open/);
    const [vote] = w.votes().open, post = w.in('lab').find((m) => m.id === vote.messageId);
    assert.deepStrictEqual([vote.test, vote.names, vote.fromMembers, whoButtons(post)], [true, true, true, 1]);
    await w.click('5001', `pv:${vote.id}:0`);
    assert.strictEqual((await w.who('5001', vote.id))[`${NAME} · 1 vote`], '<@5001>');
    await w.say('close test'); await w.tick(); w.restart();
    assert.strictEqual((await w.who('4242', vote.id))[`${NAME} · 1 vote`], '<@5001>', 'under the result, although no history has it');
    assert.deepStrictEqual([w.votes().past, w.votes().trials.length], [[], 1]);

    // And one that is cancelled leaves nothing.
    await w.click(ADMIN, attempt, { on: w.panel });
    const [second] = w.votes().open;
    await w.click('5002', `pv:${second.id}:0`);
    assert.match(await w.say('cancel test'), /is removed, without a result/);
    assert.strictEqual(await w.who('5002', second.id), P.text.who.gone());
    assert.deepStrictEqual([w.votes().open, w.votes().trials.length, w.disk.vote.includes('5002')], [[], 1, false]);

    await w.tick();
    assert.deepStrictEqual(w.state(), before, 'a test is not the vote');
    await w.click(ADMIN, `pv:${w.draft.id}:start`, { on: w.panel }); await w.tick();
    assert.deepStrictEqual([w.votes().open.map((v) => [v.id, v.names]), w.state().collection], [[[w.draft.id, true]], null]);
});
test('such a vote that is cancelled: it asks first and names the pictures, and then nobody can see any more who voted for what', async () => {
    const w = await namedVote(), { id } = w.draft;
    await w.click('5001', `pv:${id}:0`); await w.click('5002', `pv:${id}:1`);
    assert.match(await w.say('cancel'), /2 votes so far\./);
    assert.match(w.last.body.content, /Its pictures came from members and go with it, so save the ones you still need\./);
    assert.strictEqual(w.votes().open.length, 1);
    assert.match(await w.say('cancel real'), /is removed, without a result/);
    await w.tick(); w.restart();
    assert.strictEqual(await w.who('5001', id), P.text.who.gone());
    assert.ok(!/500[12]/.test(w.disk.vote) && !/500[12]/.test(w.disk.collect), 'no list, no message still to send');
    assert.deepStrictEqual([w.votes().open, w.votes().past, w.state()], [[], [], { collection: null, chores: [] }]);
    assert.match(await w.say('collect Second try?'), /^✅ Members can send in pictures/);
});

// ── When something goes wrong ───────────────────────────────────────────────

/** Everything there is agrees with everything else. */
function agrees(w, what) {
    const { collection, chores } = w.state();
    assert.deepStrictEqual(chores, [], `${what}: something is still to do`);
    const here = w.in('office').filter((m) => /"pc:/.test(JSON.stringify(m.body.components)));
    const entries = collection ? collection.entries : [];
    assert.deepStrictEqual(here.map((m) => m.id).sort(), entries.map((e) => e.messageId).sort(), `${what}: one message for each picture, and no other`);
    for (const e of entries) assert.strictEqual(labels(here.find((m) => m.id === e.messageId).body)[0], e.picked ? 'Take it out' : 'Put it in the vote', `${what}: the button of ${e.name}`);
    assert.strictEqual(new Set(entries.map((e) => e.by)).size, entries.length, `${what}: one picture for each member`);
    if (collection) assert.deepStrictEqual(entries.filter((e) => !(collection.tries[e.by] >= 1)), [], what);
    const posts = w.in('votes').filter((m) => /^## 📮/.test(text(m)));
    assert.ok(posts.length <= 1, `${what}: ${posts.length} posts`);
    assert.strictEqual(posts.filter((m) => buttons(m.body).length).length, collection && !collection.closedAt ? 1 : 0, `${what}: the button`);
    const voting = w.votes().open.filter((v) => !v.test).length;
    assert.strictEqual(w.in('votes').filter((m) => /"pv:/.test(JSON.stringify(m.body.components)) && buttons(m.body).length).length, voting, `${what}: the posts of the vote`);
}
/** From the start to the vote. Whoever gets no answer, or a bad one, tries again, as people do. */
async function wholeWay(w) {
    const until = async (fn, fine) => { for (let k = 0; k < 6; k++) { if (w.dead) { w.restart(); await w.tick(); } const r = await fn(); if (!w.dead && fine(r)) return; w.now += 5 * MINUTE; if (w.dead) w.restart(); await w.tick(); } throw new Error(`never went through: ${fn}`); };
    await until(() => w.say('collect Icon?'), () => w.state().collection && w.state().collection.messageId);
    for (const [by, name] of [['1', 'A'], ['2', 'B'], ['1', 'C']]) await until(() => (w.state().collection.entries.some((e) => e.name === name && e.messageId) ? '✅' : w.send(by, name)), (r) => /^✅/.test(r));
    for (const name of ['B', 'C']) await until(() => w.pick(name), () => w.entry(name).picked);
    await until(async () => { await w.say('new'); return w.last && /Preview/.test(text(w.last)) && w.last; }, Boolean);
    const panel = w.last;
    await until(() => w.click(ADMIN, `pv:${w.votes().drafts.at(-1) ? w.votes().drafts.at(-1).id : w.votes().open[0].id}:start`, { on: panel }), () => w.votes().open.some((v) => v.messageId));
}
test('NEVER TWICE, NEVER LOST: Discord fails or the bot is stopped at any step of the whole way, before or after it went through', async () => {
    const calm = world();
    await wholeWay(calm); await calm.tick();
    agrees(calm, 'nothing goes wrong');
    const steps = calm.calls;
    assert.ok(steps >= 20, `${steps} steps`);
    await quietly(async () => {
        for (let call = 1; call <= steps; call++) for (const when of ['before', 'after']) for (const stop of [false, true]) {
            const w = world(), what = `step ${call} (${calm.log[call - 1]}), ${when}, ${stop ? 'stopped' : 'failed'}`;
            w.breakAt = { call, when, stop };
            await wholeWay(w).catch((e) => { throw new Error(`${what}: ${e.message}`); });
            for (let k = 0; k < 6; k++) { if (w.dead) w.restart(); await w.pass(5 * MINUTE, 5 * MINUTE); }
            assert.strictEqual(w.breakAt, null, `${what}: nothing went wrong, so this shows nothing`);
            agrees(w, what);
            assert.deepStrictEqual([w.votes().open.length, w.votes().open[0].choices, w.state().collection], [1, ['B', 'C'], null], what);
        }
    });
});
test('an answer from Discord that gets lost is no second picture: it is found by its buttons, and the member hears that it is there', async () => {
    const w = await open();
    w.breakAt = { call: w.calls + 2, when: 'after', stop: false };              // the download comes first
    assert.match(await w.send('1001', 'Thor'), /^✅ \*\*Thor\*\* is with the officials/);
    assert.deepStrictEqual([w.in('office').length, w.entry('Thor').messageId], [1, w.in('office')[0].id]);
    // Discord is down altogether: an honest answer, no try used, nothing left behind.
    w.onCall = (what) => { if (what !== 'download') throw unavailable(); };
    assert.strictEqual(await quietly(() => w.send('2002', 'Loki')), C.text.notSent());
    w.onCall = null;
    await w.tick();
    assert.deepStrictEqual([w.state().collection.entries.map((e) => e.name), w.state().collection.tries], [['Thor'], { 1001: 1 }]);
});
test('an answer that gets lost in the second channel: the message is found there, by looking or because an official presses its button', async () => {
    for (const pressed of [false, true]) {
        const w = await open();
        // #leadership-roundtable says no, the next channel takes it, and then nothing can be found out for a while.
        let sends = 0;
        w.onCall = (what, where) => {
            if (what === 'look') throw unavailable();
            if (what === 'send' && where === 'office') throw no('Missing Permissions', 50013, 403);
            if (what === 'send' && ++sends === 1) w.breakAt = { call: w.calls, when: 'after', stop: false };
        };
        assert.strictEqual(await quietly(() => w.send('1001', 'Thor')), C.text.notSent());
        w.onCall = null;
        assert.deepStrictEqual([w.in('admin').length, w.entry('Thor').messageId], [1, undefined]);
        if (pressed) assert.match(await w.pick('Thor'), /\*\*Thor\*\* is picked/); else await w.tick();
        const { channelId, messageId, picked } = w.entry('Thor');
        assert.deepStrictEqual([channelId, messageId, Boolean(picked)], ['admin', w.in('admin')[0].id, pressed]);
    }
});
test('two pictures of one member, and of neither it is known whether it arrived: the later one counts, and no message is left over', async () => {
    for (const first of [true, false]) for (const second of [true, false]) {
        const w = await open(), what = `first ${first}, second ${second}`;
        for (const [name, arrives] of [['Thor', first], ['Loki', second]]) {
            const box = await w.box('1001'), file = upload();
            w.cdn.set(file.raw.url, file.data);
            w.onCall = (call) => { if (call === 'look' || (call === 'send' && !arrives)) throw unavailable(); };
            if (arrives) w.breakAt = { call: w.calls + 2, when: 'after', stop: false };
            assert.strictEqual(await quietly(() => w.click('1001', box.custom_id, { fields: filledIn(box, { name, file }) })), C.text.notSent(), what);
            w.onCall = null;
        }
        assert.strictEqual(w.state().collection.entries.filter((e) => !e.messageId).length, 2, what);
        if (first) await w.pass(4 * MINUTE, 4 * MINUTE); else { w.restart(); await w.tick(); await w.tick(); }
        agrees(w, what);
        assert.deepStrictEqual(w.state().collection.entries.map((e) => e.name), second ? ['Loki'] : first ? ['Thor'] : [], what);
    }
});
test('the first channel does not take the picture: it goes to the next one, and everything works there', async () => {
    const w = await open();
    w.onCall = (what, where) => { if (where === 'office') throw no('Missing Permissions', 50013, 403); };
    assert.match(await quietly(() => w.send('1001', 'Thor')), /^✅/);
    assert.deepStrictEqual([w.in('admin').length, w.entry('Thor').channelId], [1, 'admin']);
    assert.match(await w.pick('Thor'), /is picked/);
    w.onCall = (what, where) => { if (what === 'send') throw no('Missing Permissions', 50013, 403); };
    assert.strictEqual(await quietly(() => w.send('2002', 'Loki')), C.text.notSent());
    assert.deepStrictEqual(w.state().collection.tries, { 1001: 1 });
});
test('nothing is said to be done that could not be saved', async () => {
    const w = await open([['1001', 'Thor']]), before = w.disk.collect;
    w.saves = false;
    await quietly(async () => {
        assert.strictEqual(await w.send('2002', 'Loki'), C.text.notSent());
        assert.strictEqual(await w.pick('Thor'), C.text.notSaved());
        assert.strictEqual(await w.click(ADMIN, `pc:${w.entry('Thor').id}:no`), C.text.notSaved());
        assert.match(await w.say('collect close'), /^❌ That did not work/);
        await w.tick();
    });
    w.saves = true;
    assert.strictEqual(w.disk.collect, before);
    assert.deepStrictEqual([w.in('office').length, labels(w.about('Thor')[0].body)[0], buttons(w.post().body).length], [1, 'Put it in the vote', 1]);
    assert.match(await w.pick('Thor'), /is picked/);
});
test('a message that cannot be deleted is tried again for 7 days, less and less often, and then an official is asked to do it', async () => {
    const w = await open([['1001', 'Thor'], ['2002', 'Loki']]), stuck = w.entry('Thor').messageId;
    let tries = 0;
    w.onCall = (what, where) => { if (what === 'delete' && where === 'office') { tries++; throw no('Missing Access', 50001, 403); } };
    await quietly(async () => {
        await w.click(ADMIN, `pc:${w.entry('Thor').id}:no`);
        await w.pass(HOUR, MINUTE);
        assert.ok(tries >= 5 && tries <= 8, `${tries} tries in an hour`);
        assert.match(await w.pick('Loki'), /is picked/);
        assert.deepStrictEqual(labels(w.about('Loki')[0].body)[0], 'Take it out', 'the others do not wait for it');
        await w.pass(7 * DAY);
    });
    const line = w.reports.filter((r) => /by hand/.test(r.line));
    assert.deepStrictEqual([line.length, line[0].act, line[0].line.includes(`https://discord.com/channels/g/office/${stuck}`)], [1, true, true]);
    assert.deepStrictEqual(w.state().chores, []);
});

// ── An open vote comes first ────────────────────────────────────────────────

test('AN OPEN VOTE NEVER WAITS: every call about these pictures hangs, and the vote takes votes, closes and posts its result', async () => {
    const w = await open([['1001', 'Thor', true], ['2002', 'Loki', true], ['5005', 'Odin'], ['6006', 'Freya']]);
    await w.say('start Best cake? | Apple | Berry | 2 days', { files: [upload(), upload()] });
    const vote = w.votes().open[0], post = w.in('votes').find((m) => m.id === vote.messageId);
    const never = new Promise(() => {}), file = upload();
    const box = await w.box('3003');
    w.cdn.set(file.raw.url, file.data);
    const mine = [w.post().id, ...w.in('office').map((m) => m.id)];
    w.onCall = (what, where) => ((what === 'download' && (where === file.raw.url || mine.some((id) => where.includes(id)))) || where === 'office' ? never : undefined);
    w.press('3003', box.custom_id, { fields: filledIn(box, { name: 'Hela', file }) });
    w.press(ADMIN, `pc:${w.entry('Odin').id}:no`);
    w.press(ADMIN, `pc:${w.entry('Freya').id}:pick`);
    await settle();
    const answers = [], typed = (text) => w.desk.command({ author: { id: ADMIN }, attachments: new Collection(), channel: { id: 'lab' }, reply: async (p) => answers.push(said(p)) }, text);
    typed('new'); typed('collect close');
    await settle();
    assert.deepStrictEqual(answers, [], 'all of it hangs');
    assert.match(await w.click('4004', `pv:${vote.id}:1`, { on: post }), /Your vote: \*\*Berry\*\*/);
    assert.match(await w.say('hide 4004'), /has no idea/, 'commands go through too');
    w.now = vote.closesAt;
    w.collect.tick();
    await w.desk.tick(); await settle();
    assert.strictEqual(w.votes().past.length, 1);
    assert.ok(w.in('votes').some((m) => /🏆 Berry wins/.test(text(m))));
});
test('a state file that makes no sense does no harm: the vote and its commands work, and nothing is thrown', async () => {
    for (const collectState of [{ collection: { id: 'x' }, chores: [] }, { collection: null, chores: [null, 7, {}] }, { collection: 5, chores: [] }, { chores: 'x' }, [], 'x', { collection: { ...collection(), entries: [null] }, chores: [] }]) {
        const w = world({ collectState }), what = JSON.stringify(collectState);
        await quietly(async () => {
            await w.tick(); await w.tick();
            await w.say('start Best cake? | Apple | Berry | 2 days', { files: [upload(), upload()] });
            assert.strictEqual(w.votes().open.length, 1, what);
            assert.match(await w.say(''), /Best cake/, what);
            for (const part of ['x:send', 'c1:send', 'x:pick', 'c1:no', 'zz', '::']) await w.press(ADMIN, `pc:${part}`).done;
            await w.say('collect'); await w.say('collect Q?'); await w.say('new');
            await w.say('new Q? | A | B', { files: [upload(), upload()] });
            assert.strictEqual(w.votes().drafts.length, 1, what);
            w.now += 2 * DAY; await w.tick();
            assert.strictEqual(w.votes().past.length, 1, what);
        });
    }
});
test('a vote that an earlier version opened is not changed by any of this: loaded, drawn, closed', async () => {
    for (const version of ['3.47.0', '3.48.0', '3.49.0']) {                              // more about them, and about 3.46.2, in picture-vote.test.js
        const old = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', `picture-vote-${version}.json`), 'utf8'));
        const w = world({ voteState: old.state, at: old.now }), [vote] = old.state.open;
        w.messages = old.messages.map(({ id, channelId, at, files, ...m }) => ({ id, channelId, at, files: ['1', '2', '3', '4', '5', 'other'].map((n) => ({ name: `${n}.png`, bytes: png(256, 256) })), body: m, payload: m }));
        await w.say('collect New server icon?');
        assert.match(await w.click('1009', `pv:${vote.id}:1`), /Berry/, version);
        const now = w.votes().open[0];
        assert.deepStrictEqual({ ...now, ballots: 0, counter: 0, letters: 0 }, { ...vote, ballots: 0, counter: 0, letters: 0 }, version);
        assert.deepStrictEqual(Object.keys(now.ballots), [...Object.keys(vote.ballots), '1009'], version);
        w.now = vote.closesAt;
        await quietly(() => w.tick());
        assert.deepStrictEqual(w.votes().past.at(-1).rows.map((x) => [x.label, x.votes]), [['Apple', 2], ['Berry', 1], ['Cocoa', 1]], version);
        assert.ok(!w.disk.vote.includes('fromMembers'), version);
    }
});
test('the privacy page says what is kept about a picture that somebody sends in', () => {
    const page = path.join(__dirname, '..', '..', 'legal', 'xy-elder-privacy.md');
    const lines = fs.readFileSync(page, 'utf8').split('\n'), row = lines.find((l) => /^\| (A picture|Pictures) you send in/.test(l)) || '';
    for (const part of [/\bid\b/, /name/, /7 days/]) assert.match(row, part, 'legal/xy-elder-privacy.md needs a row: | A picture you send in for a vote, its name and your id | … | until the vote starts, or 7 days after … |');
    assert.match(lines.find((l) => l.startsWith('- **Staff channels**')) || '', /pictures/, 'and officials see them in a staff channel');
    assert.match(lines.find((l) => /^- \*\*Vote ideas,.* ask an official\./.test(l)) || '', /pictures for a vote/, 'and an official can remove one');
});
test('the terms say that everybody can see such a picture, and that it has to be your own or one you may use', () => {
    const page = path.join(__dirname, '..', '..', 'legal', 'xy-elder-terms.md');
    const line = fs.readFileSync(page, 'utf8').split('\n').find((l) => l.startsWith('- **What you share.**')) || '';
    for (const part of [/picture you send in for a vote/, /without your username/, /you made or may use/]) assert.match(line, part);
});
test('`!forget`: what one member sent in goes, from the officials too, also a picture that is on its way. Nothing of anybody else, and no vote starts with it', async () => {
    const w = await open([['1001', 'Thor', true], ['2002', 'Loki', true], ['3003', 'Odin', true]]);
    await w.say('new');
    const panel = w.last, [{ id }] = w.votes().drafts, box = await w.box('2002'), file = upload();
    w.saves = false;
    await assert.rejects(w.collect.removeMember('2002'), /could not save/);
    w.saves = true;
    assert.deepStrictEqual([w.about('Loki').length, w.entry('Loki').by], [1, '2002'], 'not saved, so nothing has happened');

    let arrive;
    w.cdn.set(file.raw.url, file.data);
    w.onCall = (what, where) => (what === 'send' && where === 'office' ? new Promise((done) => { arrive = done; }) : undefined);
    const i = w.press('2002', box.custom_id, { fields: filledIn(box, { name: 'Hela', file }) });
    await settle();
    const removing = w.collect.removeMember('2002');
    await settle();
    w.onCall = null; arrive();
    await Promise.all([i.done, removing]); await settle();
    assert.deepStrictEqual(['Loki', 'Hela', 'Thor', 'Odin'].map((name) => w.about(name).length), [0, 0, 1, 1]);
    assert.ok(!w.disk.collect.includes('2002'));
    assert.deepStrictEqual([w.state().collection.tries, w.state().chores], [{ 1001: 1, 3003: 1 }, []]);
    assert.strictEqual(await w.click(ADMIN, `pv:${id}:start`, { on: panel }), C.text.outdated());
    await w.collect.removeMember('9999');
    assert.strictEqual(w.state().collection.entries.length, 2);
});
test('the state file is ignored by git, and holds nothing about anybody once it is over', () => {
    const ignored = fs.readFileSync(path.join(__dirname, '..', '..', '.gitignore'), 'utf8');
    assert.ok(ignored.split('\n').includes('xyian-bot-project/data/picture-collect.json'));
});

// vote-page.test.js plays in the same world.
module.exports = { world, open, upload, png, jpg, filledIn, said, all, buttons, fits, collection, filled, settle };

if (require.main === module) (async () => {
    let passed = 0, running = '';
    // Something that waits for ever is not an error to Node: it runs out of work and ends, and that must not look like a pass.
    process.on('exit', () => { if (running) { console.error(`  ✗ never came to an end: ${running}`); process.exitCode = 1; } });
    for (const [name, fn] of tests) {
        running = name;
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.message}\n${String(e.stack).split('\n').filter((l) => /picture-|clean-/.test(l)).slice(0, 4).join('\n')}`); process.exitCode = 1; }
    }
    running = '';
    console.log(`\n${passed}/${tests.length} passed`);
})();
