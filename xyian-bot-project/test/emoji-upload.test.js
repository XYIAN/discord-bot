'use strict';

// scripts/upload-emojis.js: what it plans, and that it stops at the first thing that is not right. Nothing here talks to Discord.
const assert = require('assert');
const { MAX_BYTES, readPicture, planUpload, missingAfter, upload } = require('../lib/emoji-upload');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const png = (width = 128, height = 128, size = 200) => { const b = Buffer.alloc(size); Buffer.from('89504e470d0a1a0a', 'hex').copy(b); b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20); return b; };
const gif = (frames = 2, width = 128, height = 128) => {
    const head = Buffer.alloc(13); head.write('GIF89a'); head.writeUInt16LE(width, 6); head.writeUInt16LE(height, 8);
    const frame = Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0]);      // one image with one small block of data
    return Buffer.concat([head, ...Array(frames).fill(frame), Buffer.from([0x3b])]);
};
const file = (name, data = png()) => ({ file: name, data });
const have = (name, animated = false) => ({ name, animated });
const plan = (files, existing = [], tier = 0) => planUpload({ files, existing, tier });

test('the kind and the size come from the file, not from its ending', () => {
    assert.deepStrictEqual(readPicture(png(128, 96)), { type: 'image/png', width: 128, height: 96, animated: false });
    assert.deepStrictEqual(readPicture(gif(2)), { type: 'image/gif', width: 128, height: 128, animated: true });
    assert.strictEqual(readPicture(gif(1)).animated, false, 'one frame does not move');
    assert.strictEqual(readPicture(Buffer.from('hello')), null);
});
test('a good folder: names from the files, still and animated counted apart', () => {
    const { items, problems } = plan([file('wave.png'), file('wave_anim.gif', gif())], [have('old')]);
    assert.deepStrictEqual(problems, []);
    assert.deepStrictEqual(items.map((i) => [i.name, i.animated]), [['wave', false], ['wave_anim', true]]);
});
test('a name that is taken, also in other letters, or twice in the folder', () => {
    assert.match(plan([file('wave.png')], [have('Wave')]).problems.join(), /wave.*already/);
    assert.match(plan([file('wave.png'), file('wave.gif', gif())]).problems.join(), /wave.*twice/);
});
test('a bad name, a file over the limit, another kind of file, an empty folder', () => {
    for (const name of ['a.png', 'Wave.png', 'wa-ve.png', `${'a'.repeat(33)}.png`]) assert.match(plan([file(name)]).problems.join(), /name/, name);
    assert.deepStrictEqual(plan([file('ok.png', png(128, 128, MAX_BYTES))]).problems, []);
    assert.match(plan([file('big.png', png(128, 128, MAX_BYTES + 1))]).problems.join(), /too big/);
    assert.match(plan([file('text.png', Buffer.from('hello'))]).problems.join(), /neither/);
    assert.match(plan([]).problems.join(), /no picture/);
});
test('slots: still and animated each have their own, and the boost level decides how many', () => {
    const still = (n) => Array.from({ length: n }, (_, i) => have(`s${i}`));
    assert.deepStrictEqual(plan([file('wave.png')], still(49)).problems, []);
    assert.match(plan([file('wave.png')], still(50)).problems.join(), /still/);
    assert.deepStrictEqual(plan([file('wave.gif', gif())], still(50)).problems, [], 'an animated one has room');
    assert.deepStrictEqual(plan([file('wave.png')], still(50), 1).problems, []);
});
test('the upload goes one by one with a pause in between, and sends the picture as it is', async () => {
    const { items } = plan([file('one.png'), file('two.gif', gif())]), log = [];
    const done = await upload(items, { create: async (body) => { log.push(body.name); assert.match(body.image, /^data:image\/(png|gif);base64,/); return { name: body.name, animated: body.name === 'two' }; }, pause: async () => { log.push('pause'); } });
    assert.deepStrictEqual([log, done], [['one', 'pause', 'two'], { done: ['one', 'two'], error: null }]);
});
test('the first error ends it: no second try and nothing after it', async () => {
    const { items } = plan([file('one.png'), file('two.png'), file('three.png')]), asked = [];
    const { done, error } = await upload(items, { create: async ({ name }) => { asked.push(name); if (name === 'two') throw new Error('429 Too Many Requests'); return { name, animated: false }; }, pause: async () => {} });
    assert.deepStrictEqual([asked, done], [['one', 'two'], ['one']]);
    assert.match(error, /^two: 429/);
});
test('an answer that is not what was sent ends it too', async () => {
    const { items } = plan([file('one.gif', gif()), file('two.png')]);
    const { done, error } = await upload(items, { create: async ({ name }) => ({ name, animated: false }), pause: async () => {} });
    assert.deepStrictEqual(done, []);
    assert.match(error, /^one: .*animated/);
});
test('reading back: what is missing, what does not move, and what was there before and is gone', () => {
    const { items } = plan([file('one.png'), file('two.gif', gif())], [have('old')]);
    assert.deepStrictEqual(missingAfter(items, [have('old')], [have('old'), have('one'), have('two', true)]), []);
    assert.strictEqual(missingAfter(items, [have('old')], [have('one'), have('two', false)]).length, 2);
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.message}`); }
    }
    console.log(failed ? `\n${failed} failed` : `\nAll ${tests.length} passed`);
    process.exitCode = failed ? 1 : 0;
})();
