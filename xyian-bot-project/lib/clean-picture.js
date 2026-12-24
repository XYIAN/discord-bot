'use strict';

// ── A picture without what the camera wrote into it ─────────────────────────
// A photo can carry the place where it was taken, the phone, a second small copy
// of itself, even a short film. A picture that a member sends in goes to other
// people, so all of that is cut out first.
//
// PNG, JPEG and WebP are lists of blocks. Only the blocks that draw the picture are
// copied, and everything else stays behind, known or not. So a new kind of note that
// somebody invents tomorrow stays behind as well. The picture itself is not touched:
// no quality is lost and no library is needed.
//
// Pure: bytes in, bytes out. What the file is called and what the sender's phone says
// about it counts for nothing.

const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** The picture, its colors, and how wide a pixel is. */
const PNG_KEPT = new Set(['IHDR', 'PLTE', 'tRNS', 'bKGD', 'cHRM', 'cICP', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'pHYs', 'IDAT', 'IEND']);
const WEBP_KEPT = new Set(['VP8X', 'ICCP', 'ALPH', 'VP8 ', 'VP8L']);

const no = (reason) => ({ ok: false, reason });
const nameAt = (data, at) => data.toString('latin1', at, at + 4);
const startsWith = (data, word) => data.toString('latin1', 0, word.length) === word;

function cleanPng(data) {
    const kept = [PNG_START];
    let size = null, drawn = false;
    for (let at = PNG_START.length; at + 12 <= data.length;) {
        const name = nameAt(data, at + 4), length = data.readUInt32BE(at), end = at + 12 + length;
        if (end > data.length) break;
        if (name === 'acTL') return no('moving');
        if (name === 'IHDR' && !size && length === 13) size = { width: data.readUInt32BE(at + 8), height: data.readUInt32BE(at + 12) };
        else if (!size || name === 'IHDR') break;
        if (PNG_KEPT.has(name)) kept.push(data.subarray(at, end));
        if (name === 'IDAT') drawn = true;
        if (name === 'IEND') return drawn ? { ok: true, type: 'png', ...size, data: Buffer.concat(kept) } : no('broken');   // whatever follows is no part of the picture
        at = end;
    }
    return no('broken');
}

/** Which way up a photo is: 1 to 8, 1 is upright. A phone stores every photo lying down and writes this beside it. */
function turnOf(tiff) {
    const big = startsWith(tiff, 'MM');
    const u16 = (at) => (big ? tiff.readUInt16BE(at) : tiff.readUInt16LE(at));
    try {
        const list = big ? tiff.readUInt32BE(4) : tiff.readUInt32LE(4);
        for (let k = 0; k < u16(list); k++) {
            const at = list + 2 + 12 * k;
            if (u16(at) === 0x0112) return u16(at + 8) <= 8 ? u16(at + 8) || 1 : 1;
        }
    } catch (e) {
        if (!(e instanceof RangeError)) throw e;                               // a list that leads out of the block
    }
    return 1;
}
/** A new block with nothing but that in it. Without it the photo would lie on its side. */
const turnBlock = (turn) => Buffer.from([0xff, 0xe1, 0, 34, ...Buffer.from('Exif\0\0MM\0*'), 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0]);

/** What stays of a block of a JPEG, or null. */
function jpegBlock(marker, body) {
    const whole = () => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff]), body]);
    if (marker >= 0xc0 && marker <= 0xcf) return whole();                       // its size and how it is packed
    if (marker >= 0xda && marker <= 0xdd) return whole();                       // the picture, and the numbers to unpack it
    if (marker === 0xee && startsWith(body, 'Adobe')) return whole();           // which colors the numbers mean
    if (marker === 0xe2 && startsWith(body, 'ICC_PROFILE\0')) return whole();   // the same, more exactly
    // Without the small copy that can be in there: it can show what was cut off the picture later.
    if (marker === 0xe0 && startsWith(body, 'JFIF\0') && body.length >= 14) return Buffer.concat([Buffer.from([0xff, 0xe0, 0, 16]), body.subarray(0, 12), Buffer.alloc(2)]);
    return null;
}

function cleanJpeg(data) {
    const kept = [];
    let size = null, drawn = false, turn = 1;
    for (let at = 2; at + 2 <= data.length;) {
        if (data[at] !== 0xff) break;
        if (data[at + 1] === 0xff) { at++; continue; }                          // a filler
        const marker = data[at + 1];
        at += 2;
        if (marker === 0xd9) {
            // Whatever follows is no part of the picture: phones put a second one there, or a short film.
            if (!size || !drawn) break;
            const start = [Buffer.from([0xff, 0xd8]), ...(turn > 1 ? [turnBlock(turn)] : [])];
            return { ok: true, type: 'jpg', ...size, data: Buffer.concat([...start, ...kept, Buffer.from([0xff, 0xd9])]) };
        }
        const end = at + 2 <= data.length ? at + data.readUInt16BE(at) : Infinity;
        if (end < at + 2 || end > data.length) break;
        const body = data.subarray(at + 2, end);
        const isSize = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
        if (isSize && body.length < 5) break;
        if (isSize) size = { width: body.readUInt16BE(3), height: body.readUInt16BE(1) };
        if (marker === 0xe1 && startsWith(body, 'Exif\0\0') && turn === 1) turn = turnOf(body.subarray(6));
        const block = jpegBlock(marker, body);
        if (block) kept.push(block);
        at = end;
        if (marker !== 0xda) continue;
        // The picture itself, up to the next block. In there, FF 00 is only a number, and FF D0 to FF D7 are marks between its parts.
        let next = at;
        for (;;) {
            next = data.indexOf(0xff, next);
            if (next < 0 || next + 1 >= data.length) return no('broken');
            if (data[next + 1] !== 0 && !(data[next + 1] >= 0xd0 && data[next + 1] <= 0xd7)) break;
            next += 2;
        }
        kept.push(data.subarray(at, next));
        drawn = true;
        at = next;
    }
    return no('broken');
}

function cleanWebp(data) {
    const kept = [], stop = Math.min(data.length, 8 + data.readUInt32LE(4));
    let size = null, drawn = false;
    for (let at = 12; at + 8 <= stop;) {
        const name = nameAt(data, at), length = data.readUInt32LE(at + 4), end = at + 8 + length;
        if (end > data.length) return no('broken');
        const body = Buffer.from(data.subarray(at + 8, end));
        if (name === 'ANIM' || name === 'ANMF') return no('moving');
        if (name === 'VP8X' && length >= 10) {
            size = { width: body.readUIntLE(4, 3) + 1, height: body.readUIntLE(7, 3) + 1 };
            body[0] &= 0x30;                                                    // it has colors of its own, it can be seen through. Nothing else is in there any more
        }
        if (name === 'VP8 ' && length >= 10) size ||= { width: body.readUInt16LE(6) & 0x3fff, height: body.readUInt16LE(8) & 0x3fff };
        if (name === 'VP8L' && length >= 5) size ||= { width: (body.readUInt32LE(1) & 0x3fff) + 1, height: ((body.readUInt32LE(1) >>> 14) & 0x3fff) + 1 };
        if (name === 'VP8 ' || name === 'VP8L') drawn = true;
        if (WEBP_KEPT.has(name)) kept.push(data.subarray(at, at + 8), body, Buffer.alloc(length % 2));
        at = end + (length % 2);
    }
    if (!size || !drawn) return no('broken');
    const all = Buffer.concat(kept), start = Buffer.from('RIFF\0\0\0\0WEBP');
    start.writeUInt32LE(all.length + 4, 4);
    return { ok: true, type: 'webp', ...size, data: Buffer.concat([start, all]) };
}

/**
 * { ok: true, type: 'png' | 'jpg' | 'webp', width, height, data } or { ok: false, reason }:
 * 'type' (none of the three), 'moving' (a GIF, or another one that moves) or 'broken'.
 */
function cleanPicture(data) {
    if (data.subarray(0, 8).equals(PNG_START)) return cleanPng(data);
    if (data.length > 2 && data.readUInt16BE(0) === 0xffd8) return cleanJpeg(data);
    if (data.length > 12 && startsWith(data, 'RIFF') && nameAt(data, 8) === 'WEBP') return cleanWebp(data);
    return no(startsWith(data, 'GIF8') ? 'moving' : 'type');
}

module.exports = { cleanPicture };
