'use strict';

// Sending a message with one picture from a script, as XY Elder. Nothing in here retries by itself except when Discord says "wait": after any
// other error nobody knows whether the message is there. So `sure` on an error says whether Discord clearly refused it.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const API = 'https://discord.com/api/v10';
const TEXT_MAX = 2000, FILE_MAX = 8 * 1024 * 1024;
const KINDS = { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg' };

/** The same message gets the same code, and Discord refuses to make it twice within some minutes. */
const nonceOf = (...parts) => crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 24);

/** What is sent: { body, file }. Mentions are always off. */
function messageOf({ text, image, nonce }) {
    const content = String(text).replace(/\s+$/, ''), kind = KINDS[path.extname(image).toLowerCase()], size = fs.statSync(image).size;
    if (!content) throw new Error('There is no text.');
    if (content.length > TEXT_MAX) throw new Error(`The text has ${content.length} characters, Discord takes ${TEXT_MAX}.`);
    if (!kind) throw new Error('The picture has to be a .webp, .png or .jpg.');
    if (!size || size > FILE_MAX) throw new Error(`The picture has ${size} bytes, it may have up to ${FILE_MAX}.`);
    // A fixed name: the one on the disk can be the id of a member.
    const name = `arch-2-addicts${path.extname(image).toLowerCase()}`;
    return { body: { content, allowed_mentions: { parse: [] }, attachments: [{ id: 0, filename: name }], nonce, enforce_nonce: true }, file: { path: image, name, kind, size } };
}

function createDiscord({ token, fetch: ask = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    async function api(method, where, message) {
        for (let n = 1; ; n++) {
            const headers = { Authorization: `Bot ${token}` };
            let body;
            if (message && message.file) {
                body = new FormData();
                body.append('payload_json', JSON.stringify(message.body));
                body.append('files[0]', new Blob([fs.readFileSync(message.file.path)], { type: message.file.kind }), message.file.name);
            } else if (message) { body = JSON.stringify(message); headers['Content-Type'] = 'application/json'; }
            const res = await ask(API + where, { method, headers, body }), answer = await res.json().catch(() => ({}));
            if (res.ok) return answer;
            if (res.status === 429 && n < 5) { await wait((answer.retry_after || 1) * 1000 + 250); continue; }
            throw Object.assign(new Error(`Discord answered ${res.status} (${answer.code || 'no code'}: ${answer.message || 'no reason'})`), { status: res.status, code: answer.code, sure: res.status >= 400 && res.status < 500 });
        }
    }
    return { api };
}

module.exports = { nonceOf, messageOf, createDiscord };
