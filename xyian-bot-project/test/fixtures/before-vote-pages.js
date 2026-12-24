'use strict';

// Everything the picture vote does without web pages, from setup to result, in one story. vote-page.test.js plays it on the
// code of today, without the two variables, and compares it with before-vote-pages.json. That file was recorded with the
// code of version 3.56.0, which knew nothing about web pages:
//
//   git archive f3b1bb6 | tar -x -C <an empty folder>
//   cp xyian-bot-project/test/{picture-vote,picture-collect}.test.js <folder>/xyian-bot-project/test/
//   cp xyian-bot-project/test/fixtures/before-vote-pages.js <folder>/xyian-bot-project/test/fixtures/
//   ln -s "$PWD/node_modules" <folder>/node_modules
//   node <folder>/xyian-bot-project/test/fixtures/before-vote-pages.js > xyian-bot-project/test/fixtures/before-vote-pages.json
//
// The file has one line for each message, change, answer and saved state: where it is, a fingerprint, and its first words. When
// the test names a line that differs, run this file with --whole on both versions and compare: that prints everything.
// Record it again only when something else about a vote changes on purpose, and read the difference first.

const crypto = require('crypto');
const V = require('../picture-vote.test.js');
const C = require('../picture-collect.test.js');

const MINUTE = 60e3, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

/** What stands in a message, as it goes to Discord. */
const wire = (payload) => { const { nonce: _, ...b } = V.body(payload); return JSON.parse(JSON.stringify(b)); };
const names = (payload) => (payload.files || []).map((f) => f.name);
/** All that a world has seen and saved. Numbers that depend on what ran before are left out. */
function seen(w) {
    return {
        posts: w.messages.map((m) => ({ in: m.channelId, first: wire(m.payload), last: JSON.parse(JSON.stringify(m.body)), files: m.files.map((f) => f.name) })),
        edits: w.edits.map((e) => ({ id: e.id, at: e.at, body: wire(e.payload), files: names(e.payload) })),
        answers: w.replies.map((p) => ({ body: wire(p), files: names(p) })),
        private: w.private.map((m) => ({ to: m.to, body: JSON.parse(JSON.stringify(m.body)), files: m.files.map((f) => f.name) })),
        reports: w.reports, acts: w.acts, deleted: w.deleted, disk: w.state(),
        counts: { sends: w.sends, edits: w.editTries, gets: w.gets, downloads: w.downloads.length, saves: w.saves },       // nothing more is asked of Discord or the disk either
    };
}

/** `options` go to the world, so that vote-page.test.js can also play this with a helper that never answers. */
async function setup(options) {
    const w = await V.panelled('new Best cake? | Apple | Berry | Cocoa', undefined, options);
    await w.use('options', { values: ['other', 'dms', 'call', 'names'] });
    await w.use('color', { values: ['gold'] });
    await w.use('days', { values: ['3'] });
    const box = await w.use('edit');
    await w.use('words', V.words('Best cake ever?', 'Apple', 'Berry', 'Cocoa'));
    await w.use('test');
    await w.click('1001', 1, { isTest: true });
    await w.advance(MINUTE);
    await w.say('close test');
    await w.use('start');
    const who = await w.click('1001', 0), id = w.vote().id;
    await w.click('1002', 2); await w.idea('1003', 'Lemon'); await w.click('1004', 0);
    await w.advance(MINUTE);
    const list = w.press('1001', `pv:${id}:who`);
    await list.done;
    await w.say('hide 1003', { from: '9002' });
    const change = await V.editing(w);
    await change.words('Best cake of all?', ['Apple pie', 'Berry', 'Cocoa']);
    await change.days(1);
    await w.say('');
    await w.boot();
    await w.run(w.vote().closesAt - 11 * HOUR, 30 * MINUTE);
    const more = await V.editing(w);
    await more.days(1);
    await w.run(w.vote().closesAt + 10 * MINUTE, 30 * MINUTE);
    for (const typed of ['', 'history', 'history 1', 'page', 'page 1', 'page remove', 'web']) await w.say(typed, { from: '4242' });
    return { ...seen(w), box: box.modals[0], heard: [who, list].map((i) => i.replies.map(wire)), needs: ['page', 'page remove', 'new', 'start', 'hide', 'history', 'close'].map(w.desk.needs) };
}

/** One picture for all, without the panel, and what goes wrong now and then. */
async function plain(options) {
    const w = await V.opened(options);
    await w.click('1001', 0); await w.click('1002', 2); await w.advance(MINUTE);
    await w.say('preview Best pie? | Apple | Berry', { files: V.pics(2) });
    await w.say('test Best pie? | Apple | Berry', { files: V.pics(2), channel: 'lab' });
    await w.say('cancel test', { channel: 'lab' });
    await w.say('close real');
    await w.boot();
    const again = w.press('9001', `pv:${w.state().offers[0].id}:again`, { on: w.messages.find((m) => /^🤝 /.test(m.body.content || '')) });
    await again.done;
    await w.advance(MINUTE);
    await w.say('cancel real');
    await w.run(w.now + HOUR);
    await w.say('start Best soup? | Leek | Pea', { files: V.pics(2) });
    w.messages.splice(w.messages.findIndex((m) => m.id === w.vote().messageId), 1);
    await w.run(w.now + 2 * HOUR);
    V.late(w, 20e3);
    await V.quietly(() => w.say('start Best tea? | Mint | Sage', { files: V.pics(2) }));
    await w.run(w.now + 15 * MINUTE);
    await w.say('close real');
    return { ...seen(w), heard: again.replies.map(wire) };
}

async function fromMembers(options) {
    const w = await C.open([['1001', 'Thor', true], ['1002', 'Wukong *bold*', true], ['1003', 'Loki']], options);
    const box = await w.box('1004');
    await w.say('new');
    const panel = w.last, id = /"pv:([a-z0-9]+):start"/.exec(JSON.stringify(panel.body))[1];
    await w.click('9001', `pv:${id}:options`, { on: panel, values: ['other', 'dms', 'call'] });
    await w.click('9001', `pv:${id}:start`, { on: panel });
    await w.pass(MINUTE, MINUTE);
    await w.click('1004', `pv:${id}:1`);
    await w.pass(8 * DAY, 6 * HOUR);
    const bare = (m) => { const { nonce: _, ...b } = m.body; return { in: m.channelId, body: b, files: m.files.map((f) => f.name) }; };
    return { box, messages: w.messages.map(bare), reports: w.reports, votes: w.votes(), collect: w.state(), log: w.log };
}

const story = async (options) => JSON.parse(JSON.stringify({ setup: await setup(options), plain: await plain(options), fromMembers: await fromMembers(options) }));

/** The first words of something, to find it again. */
const wordsOf = (x) => (typeof x === 'string' ? x : JSON.stringify(x).match(/"(?:content|title|label)":"((?:[^"\\]|\\.)*)"/)?.[1] || '').replace(/\\n[^]*|\n[^]*/, '').replace(/\d{17,}/g, '<id>').slice(0, 60);
/** One line for each part. */
const inShort = (all) => Object.entries(all).flatMap(([scene, parts]) => Object.entries(parts).flatMap(([part, list]) => (Array.isArray(list) ? list : [list])
    .map((x, i) => `${scene} ${part} ${i} ${crypto.createHash('sha256').update(JSON.stringify(x ?? null)).digest('hex').slice(0, 16)} ${wordsOf(x)}`.trim())));

module.exports = { story, inShort };

if (require.main === module) {
    const whole = process.argv.includes('--whole');
    V.quietly(() => story()).then((all) => process.stdout.write(`${JSON.stringify(whole ? all : inShort(all), null, 1)}\n`), (e) => { console.error(e); process.exit(1); });
}
