#!/usr/bin/env node
'use strict';

// Puts the button "My 2026" under the New Year post that is already there. Without --send it only says what it would do.
// It changes the buttons and nothing else, and reads the post again afterwards. An edit pings nobody.
//
//   node --env-file=<.env> scripts/add-year-button.js general <message id>            # dry run
//   node --env-file=<.env> scripts/add-year-button.js general <message id> --send
//   node --env-file=<.env> scripts/add-year-button.js general <message id> --remove --send
//
// FIRST the release with lib/my-year-desk.js, and the line "My 2026: counted" in the log on Railway. Before that the button would answer nothing.

const { isDeepStrictEqual, parseArgs } = require('util');
const { createDiscord } = require('../lib/discord-send');
const { postRow } = require('../lib/my-year');

const idsOf = (m) => (m.components || []).flatMap((row) => row.components || []).map((c) => c.custom_id);
/** What must not change. The link of a picture has a code in it that is new each time. */
const restOf = (m) => ({ content: m.content, files: (m.attachments || []).map(({ id, size }) => ({ id, size })), embeds: m.embeds || [] });

async function main(argv, { env = process.env, log = console.log, fetch: ask } = {}) {
    const { values: a, positionals: [name, id, ...more] } = parseArgs({ args: argv, allowPositionals: true, options: { send: { type: 'boolean' }, dry: { type: 'boolean' }, remove: { type: 'boolean' } } });
    if (!name || !id || more.length) throw new Error('Usage: add-year-button.js <channel> <message id> [--remove] [--send]');
    if (!env.DISCORD_TOKEN || !env.GUILD_ID) throw new Error('DISCORD_TOKEN and GUILD_ID must be set (node --env-file=…).');
    const { api } = createDiscord({ token: env.DISCORD_TOKEN, fetch: ask });
    const channel = (await api('GET', `/guilds/${env.GUILD_ID}/channels`)).find((c) => c.name === name.replace(/^#/, '') && c.type === 0);
    if (!channel) throw new Error(`No text channel named "${name}".`);
    const where = `/channels/${channel.id}/messages/${id}`, [me, before] = [await api('GET', '/users/@me'), await api('GET', where)];
    if (before.author.id !== me.id) throw new Error('That post is not from the bot.');

    const ours = idsOf({ components: [postRow()] }), there = idsOf(before);
    if (there.some((c) => !ours.includes(c))) throw new Error('There are other buttons on it. Nothing was changed.');
    const components = a.remove ? [] : [postRow()], wanted = idsOf({ components });
    log(`#${channel.name}: "${before.content.split('\n')[0]}", ${before.attachments.length} picture(s), ${there.length} button(s) now`);
    if (isDeepStrictEqual(there, wanted) && a.remove) { log('There is no button to take off.'); return true; }
    log(`${a.send && !a.dry ? '' : '[dry run] would '}${a.remove ? 'take the button off' : `put the button "${postRow().components[0].emoji.name} ${postRow().components[0].label}" under it`}`);
    if (!a.send || a.dry) return null;

    await api('PATCH', where, { components });
    const after = await api('GET', where);
    if (!isDeepStrictEqual(idsOf(after), wanted)) throw new Error(a.remove ? 'The button is still there.' : 'The button is not there. Look at the post.');
    if (!isDeepStrictEqual(restOf(after), restOf(before))) throw new Error('The words or the picture are not the same as before. Look at the post.');
    log(`✓ done, read back: ${wanted.length} button(s), words and picture are the same. https://discord.com/channels/${env.GUILD_ID}/${channel.id}/${id}`);
    return true;
}

module.exports = { main };
if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error(`Failed: ${e.message}`); process.exit(1); });
