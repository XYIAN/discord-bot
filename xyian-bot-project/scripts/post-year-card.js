#!/usr/bin/env node
'use strict';

// One post as XY Elder with a text and ONE picture. Without --send it only prints what it would do. It pings nobody.
//
//   node --env-file=<.env> scripts/post-year-card.js general --file post.txt --image server.webp          # dry run
//   node --env-file=<.env> scripts/post-year-card.js general --file post.txt --image server.webp --send
//
// It failed with --send and does not say "nothing was posted"? Look into the channel before you try again.

const fs = require('fs');
const { parseArgs } = require('util');
const { nonceOf, messageOf, createDiscord } = require('../lib/discord-send');

async function main(argv, { env = process.env, log = console.log, fetch: ask } = {}) {
    const { values: a, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { file: { type: 'string' }, image: { type: 'string' }, send: { type: 'boolean' }, dry: { type: 'boolean' } } });
    const name = (positionals[0] || '').replace(/^#/, '');
    if (!name || positionals.length > 1 || !a.file || !a.image) throw new Error('Usage: post-year-card.js <channel> --file <text> --image <picture> [--send]');
    if (!env.DISCORD_TOKEN || !env.GUILD_ID) throw new Error('DISCORD_TOKEN and GUILD_ID must be set (node --env-file=…).');
    const { api } = createDiscord({ token: env.DISCORD_TOKEN, fetch: ask });
    const channel = (await api('GET', `/guilds/${env.GUILD_ID}/channels`)).find((c) => c.name === name && c.type === 0);
    if (!channel) throw new Error(`No text channel named "${name}".`);
    const text = fs.readFileSync(a.file, 'utf8'), message = messageOf({ text, image: a.image, nonce: nonceOf(channel.id, text) });
    log(`${a.send && !a.dry ? 'Posting' : '[dry run] would post'} to #${channel.name}, pinging nobody, with ${message.file.path} (${message.file.size} bytes):\n\n${message.body.content}\n`);
    if (!a.send || a.dry) return null;
    try {
        const made = await api('POST', `/channels/${channel.id}/messages`, message);
        log(`✓ posted: https://discord.com/channels/${env.GUILD_ID}/${channel.id}/${made.id}`);
        return made;
    } catch (e) { throw new Error(`${e.message}. ${e.sure ? 'Nothing was posted.' : 'It may be there: look into the channel before you try again.'}`); }
}

module.exports = { main };
if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error(`Failed: ${e.message}`); process.exit(1); });
