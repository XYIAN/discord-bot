#!/usr/bin/env node
'use strict';

// A private message with their own year card to each member in the file of year-top.js, and to nobody else. Without --send it sends nothing.
//
//   node --env-file=<.env> scripts/send-year-cards.js --top top-2026.json --cards <folder of make-year-cards.js> --sent sent.json [--only <id>] [--pause 8000] [--send]
//
// Discord wants a member's own permission before a bot writes to them, so keep this list short. NOBODY GETS IT TWICE: whoever is in --sent is
// left out. They are written down BEFORE the message goes out, so one that may or may not have arrived is not sent again either.
// Keep --sent, like the other files, out of the repo: it has ids.

const fs = require('fs');
const path = require('path');
const { parseArgs } = require('util');
const { nonceOf, messageOf, createDiscord } = require('../lib/discord-send');

const PAUSE = 2500;
/** After these there is no point in going on: a wrong token, or Discord says that the bot opens too many private chats. */
const STOP = (e) => e.status === 401 || e.status === 429 || e.code === 40003 || e.code === 20026;

async function main(argv, { env = process.env, log = console.log, fetch: ask, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    const { values: a } = parseArgs({ args: argv, options: { top: { type: 'string' }, cards: { type: 'string' }, sent: { type: 'string' }, only: { type: 'string' }, pause: { type: 'string' }, send: { type: 'boolean' }, dry: { type: 'boolean' } } });
    if (!a.top || !a.cards || !a.sent) throw new Error('Usage: send-year-cards.js --top <file> --cards <folder> --sent <file> [--only <id>] [--send]');
    const pause = a.pause === undefined ? PAUSE : Number(a.pause);
    if (!Number.isInteger(pause) || pause < PAUSE) throw new Error(`--pause is in milliseconds and at least ${PAUSE}.`);
    const real = Boolean(a.send && !a.dry), sent = fs.existsSync(a.sent) ? JSON.parse(fs.readFileSync(a.sent, 'utf8')) : {};
    const members = JSON.parse(fs.readFileSync(a.top, 'utf8')).members.filter((m) => !a.only || m.id === a.only);
    if (!members.length) throw new Error('There is nobody to send to.');
    // All of them are looked at before the first one goes out.
    const letters = members.map((m) => ({ m, message: messageOf({ text: fs.readFileSync(path.join(a.cards, `${m.id}.txt`), 'utf8'), image: path.join(a.cards, `${m.id}.webp`), nonce: nonceOf('year', m.id) }) }));
    if (real && !env.DISCORD_TOKEN) throw new Error('DISCORD_TOKEN must be set (node --env-file=…).');
    const { api } = createDiscord({ token: env.DISCORD_TOKEN, fetch: ask, wait });
    const note = (id, state) => {
        sent[id] = { state, at: new Date().toISOString() };
        fs.writeFileSync(`${a.sent}.tmp`, JSON.stringify(sent, null, 1), { mode: 0o600 });
        fs.renameSync(`${a.sent}.tmp`, a.sent);
    };
    const count = { sent: 0, closed: 0, unknown: 0, before: 0 };
    let first = true;
    for (const { m, message } of letters) {
        if (Object.hasOwn(sent, m.id)) { count.before++; log(`- ${m.name}: left out, already "${sent[m.id].state}"`); continue; }
        if (!real) { log(`[dry run] would write to ${m.name} (${m.id}), with ${message.file.path} (${message.file.size} bytes):\n${message.body.content}\n`); continue; }
        if (!first) await wait(pause);
        first = false;
        note(m.id, 'unknown');
        try {
            const chat = await api('POST', '/users/@me/channels', { recipient_id: m.id });
            await api('POST', `/channels/${chat.id}/messages`, message);
            note(m.id, 'sent'); count.sent++; log(`✓ ${m.name}`);
        } catch (e) {
            if (STOP(e)) { delete sent[m.id]; fs.writeFileSync(a.sent, JSON.stringify(sent, null, 1), { mode: 0o600 }); throw new Error(`${e.message}. Stopped at ${m.name}, who got nothing. ${count.sent} sent before.`); }
            const state = e.sure ? 'closed' : 'unknown';
            note(m.id, state); count[state]++; log(`✗ ${m.name}: ${state === 'closed' ? 'takes no private messages' : 'nobody knows if it arrived'} (${e.message})`);
        }
    }
    log(real ? `Done: ${count.sent} sent, ${count.closed} refused, ${count.unknown} unknown, ${count.before} from before.` : `[dry run] nothing was sent. ${letters.length - count.before} would get one.`);
    return count;
}

module.exports = { main, PAUSE };
if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error(`Failed: ${e.message}`); process.exit(1); });
