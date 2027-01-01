'use strict';

// The rules of scripts/upload-emojis.js, without Discord and without files: what fits, what stops it, and the
// upload itself, one at a time. It never replaces an emoji and never tries one twice.

/** Discord's limit for one emoji, still and animated alike. */
const MAX_BYTES = 256 * 1024;
/** Slots by boost level. Still and animated emojis have this many each. */
const SLOTS = [50, 100, 150, 250];
/** Discord also takes capital letters. Ours are all small. */
const NAME = /^[a-z0-9_]{2,32}$/;

/** How many pictures are in a GIF? Walks its blocks, because the bytes that start a picture also turn up inside the data. */
function framesOf(gif) {
    const tableSize = (flags) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
    let at = 13 + tableSize(gif[10]), frames = 0;
    const skipData = () => { while (gif[at]) at += gif[at] + 1; at++; };
    while (at < gif.length && gif[at] !== 0x3b) {
        if (gif[at] === 0x21) at += 2;
        else if (gif[at] === 0x2c) { frames++; at += 11 + tableSize(gif[at + 9]); }
        else break;
        skipData();
    }
    return frames;
}

/** { type, width, height, animated } from the bytes of a PNG or GIF, or null for anything else. */
function readPicture(data) {
    if (data.length >= 24 && data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return { type: 'image/png', width: data.readUInt32BE(16), height: data.readUInt32BE(20), animated: false };
    if (data.length >= 13 && /^GIF8[79]a$/.test(data.toString('latin1', 0, 6))) return { type: 'image/gif', width: data.readUInt16LE(6), height: data.readUInt16LE(8), animated: framesOf(data) > 1 };
    return null;
}

/**
 * files: [{ file, data }], existing: the server's emojis, tier: its boost level.
 * Returns { items, problems }. With any problem nothing may be uploaded, not even the good ones.
 */
function planUpload({ files, existing, tier }) {
    const problems = [], items = [], taken = new Set(existing.map((e) => e.name.toLowerCase())), seen = new Set();
    for (const { file, data } of files) {
        const name = file.replace(/\.[^.]*$/, ''), picture = readPicture(data);
        if (!NAME.test(name)) problems.push(`${file}: a name has 2 to 32 small letters, digits and underscores`);
        if (taken.has(name.toLowerCase())) problems.push(`${name}: the server already has an emoji with this name`);
        if (seen.has(name)) problems.push(`${name}: twice in the folder`);
        seen.add(name);
        if (!picture) { problems.push(`${file}: neither a PNG nor a GIF`); continue; }
        if (data.length > MAX_BYTES) problems.push(`${file}: too big, ${data.length} bytes of ${MAX_BYTES}`);
        items.push({ name, file, data, ...picture });
    }
    if (!files.length) problems.push('there is no picture in the folder');
    const slots = slotsOf(existing, tier);
    for (const [kind, animated] of [['still', false], ['animated', true]]) {
        const wanted = items.filter((i) => i.animated === animated).length, free = slots.each - slots[kind];
        if (wanted > free) problems.push(`${wanted} ${kind} emojis, but only ${Math.max(0, free)} free slots`);
    }
    return { items, problems };
}

function slotsOf(existing, tier) {
    const animated = existing.filter((e) => e.animated).length;
    return { each: SLOTS[tier] || SLOTS[0], still: existing.length - animated, animated };
}

/** One at a time. `create({ name, image })` asks Discord and throws if it says no. The first error ends it. */
async function upload(items, { create, pause }) {
    const done = [];
    for (const [i, item] of items.entries()) {
        if (i) await pause();
        try {
            const made = await create({ name: item.name, image: `data:${item.type};base64,${item.data.toString('base64')}` });
            if (made.name !== item.name || Boolean(made.animated) !== item.animated) throw new Error(`Discord made "${made.name}", animated: ${Boolean(made.animated)}`);
            done.push(item.name);
        } catch (e) { return { done, error: `${item.name}: ${e.message}` }; }
    }
    return { done, error: null };
}

/** What is not as it should be afterwards: a new one missing or of the wrong kind, or an old one gone. */
function missingAfter(items, before, after) {
    const isThere = ({ name, animated }) => after.some((e) => e.name === name && Boolean(e.animated) === Boolean(animated));
    return [...items, ...before].filter((e) => !isThere(e)).map((e) => `${e.name} (${e.animated ? 'animated' : 'still'}) is not there`);
}

module.exports = { MAX_BYTES, readPicture, planUpload, slotsOf, upload, missingAfter };
