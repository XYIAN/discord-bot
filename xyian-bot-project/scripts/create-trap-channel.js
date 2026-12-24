#!/usr/bin/env node
'use strict';

// Make the trap channel: everybody can read it and write in it, and nobody should. Whoever does is muted
// by the bot, once its id is in CONFIG.channels.trap and that version is running (lib/trap-channel.js).
//
//   node xyian-bot-project/scripts/create-trap-channel.js --below <channel>            # changes nothing, shows the plan
//   node xyian-bot-project/scripts/create-trap-channel.js --below <channel> --apply
//
//   --above <channel> | --below <channel> | --category <name>    where it goes. One of them is needed
//   --name <name>       do-not-post-here, if left out
//   --topic <text>      the line under the name. A good one is there, if left out
//
// Safe to run again: it does what is missing and nothing twice. It stops when a channel with that name has
// anything in it but the notice, no matter from whom, because then it is a channel for something else.
// Take --apply only with the owner's yes: it is a new public channel. Never write in it, not even to try it
// out, except with an account made for testing.

const fs = require('fs');
const path = require('path');
const { PermissionFlagsBits: P } = require('discord.js');
const T = require('../lib/trap-channel');
const home = require('../lib/home-server');

const API = 'https://discord.com/api/v10';
const TEXT = 0, CATEGORY = 4;
/** "… pinned a message to this channel", which Discord writes in the name of the bot. */
const PINNED = 6;
const bits = (...all) => String(all.reduce((sum, bit) => sum | bit, 0n));
/** For everybody, whatever the category says. The bot has its rights from its role. */
const overwrite = (guildId) => ({ id: guildId, type: 0,
    allow: bits(P.ViewChannel, P.SendMessages, P.ReadMessageHistory),
    deny: bits(P.CreatePublicThreads, P.CreatePrivateThreads, P.SendMessagesInThreads) });

/** { name, topic, place: 'above'|'below'|'category', beside, apply }. Throws when something is not understood. */
function parseArgs(argv) {
    const args = { name: 'do-not-post-here', topic: T.TOPIC, apply: false };
    for (let k = 0; k < argv.length; k++) {
        const flag = argv[k], value = argv[k + 1];
        if (flag === '--apply') { args.apply = true; continue; }
        if (flag === '--dry') continue;                                         // what it does anyway
        if (!['--name', '--topic', '--above', '--below', '--category'].includes(flag)) throw new Error(`"${flag}" is not understood`);
        if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value`);
        k++;
        if (flag === '--name' || flag === '--topic') { args[flag.slice(2)] = value; continue; }
        if (args.place) throw new Error('say one place: --above, --below or --category');
        Object.assign(args, { place: flag.slice(2), beside: value.replace(/^#/, '') });
    }
    if (!args.place) throw new Error('say where it goes: --above <channel>, --below <channel> or --category <name>');
    if (!/^[^\sA-Z#]{1,100}$/.test(args.name)) throw new Error('--name has to be lower case and without spaces, as Discord writes the names of channels');
    if (args.topic.length > 1024) throw new Error('--topic has more than 1024 characters');
    return args;
}

/** The only one with that name, or an error that says what is there. */
function theOne(channels, name, isKind, what) {
    const found = channels.filter((c) => isKind(c) && c.name === name);
    if (found.length !== 1) throw new Error(`there ${found.length ? `are ${found.length} ${what}s` : `is no ${what}`} called "${name}"`);
    return found[0];
}
const inOrder = (channels) => [...channels].sort((a, b) => a.position - b.position || (BigInt(a.id) < BigInt(b.id) ? -1 : 1));

/** The text channels of the category in the order they should have, with ours in its place. */
function wantedOrder(channels, ours, { place, beside }) {
    const others = inOrder(channels.filter((c) => c.type === ours.type && (c.parent_id || null) === ours.parent_id && c.id !== ours.id));
    if (place === 'category') return [...others, ours];
    const at = others.findIndex((c) => c.name === beside) + (place === 'below' ? 1 : 0);
    return [...others.slice(0, at), ours, ...others.slice(at)];
}

async function create(argv, { token, guildId = home.id, fetch = globalThis.fetch, log = console.log }) {
    const args = parseArgs(argv);
    if (!token) throw new Error('DISCORD_TOKEN is not set (.env or environment)');
    async function api(method, route, body) {
        const res = await fetch(API + route, { method, headers: { Authorization: `Bot ${token}`, 'X-Audit-Log-Reason': 'Trap channel', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
        const answer = await res.json().catch(() => null);                      // some answers are empty
        if (!res.ok) throw new Error(`Discord answered ${res.status} to ${method} ${route}: ${JSON.stringify(answer).slice(0, 400)}`);
        return answer;
    }
    const all = () => api('GET', `/guilds/${guildId}/channels`);

    const channels = await all();
    const parent = args.place === 'category' ? theOne(channels, args.beside, (c) => c.type === CATEGORY, 'category').id
        : theOne(channels, args.beside, (c) => c.type === TEXT, 'text channel').parent_id || null;
    const plan = { name: args.name, type: TEXT, topic: args.topic, parent_id: parent, rate_limit_per_user: 0, permission_overwrites: [overwrite(guildId)] };
    const same = channels.filter((c) => c.name === args.name);
    if (same.length > 1 || (same.length && same[0].type !== TEXT)) throw new Error(`there is something else called "${args.name}" already`);
    let ours = same[0] || null;

    const me = await api('GET', '/users/@me');
    const read = async () => (ours ? api('GET', `/channels/${ours.id}/messages?limit=100`) : []);
    let messages = await read();
    const isOurs = (m) => m.author.id === me.id && (m.type === PINNED || T.isNotice(m.content));
    const others = messages.filter((m) => !isOurs(m)).length;
    if (others) throw new Error(`#${args.name} is there already, with ${others === 100 ? 'at least 100' : others} other messages in it, so it is a channel for something else. Take another --name`);
    const isRight = (m) => m.type !== PINNED && m.content === T.notice().content;
    const old = messages.filter((m) => !isRight(m)).length;

    log(`${ours ? `#${args.name} is there already (${ours.id})` : `A new channel #${args.name}`}, ${args.place === 'category' ? `at the end of "${args.beside}"` : `${args.place} #${args.beside}`}`);
    log(`Topic: ${args.topic}`);
    log('Everybody can read it and write in it. No threads, no slow mode.');
    if (ours) log(`What is set there now goes: its topic, its place and its rights (${(ours.permission_overwrites || []).length} roles or members have rights of their own there)`);
    if (old) log(`Deleted in it: ${old} old lines of the bot, older notices or "pinned a message"`);
    log(`Pinned in it:\n\n${T.notice().content}\n`);
    if (!args.apply) return log('Nothing was changed. Add --apply to do it.');

    if (!ours) {
        ours = await api('POST', `/guilds/${guildId}/channels`, plan);
        log(`✅ #${ours.name} is there. ID=${ours.id}`);                        // at once: whatever fails next, this one counts
    } else {
        await api('PATCH', `/channels/${ours.id}`, { ...plan, type: undefined });
        log(`✅ Topic, place and rights are as above. ID=${ours.id}`);
    }
    const now = await all(), wanted = wantedOrder(now, now.find((c) => c.id === ours.id), args);
    const actual = inOrder(wanted);
    if (wanted.some((c, k) => c.id !== actual[k].id)) {
        const from = actual[0].position;
        await api('PATCH', `/guilds/${guildId}/channels`, wanted.map((c, k) => ({ id: c.id, position: from + k })));
        log('✅ It is in its place');
    }

    messages = await read();
    const notice = messages.find(isRight) || await api('POST', `/channels/${ours.id}/messages`, { ...T.notice(), allowed_mentions: { parse: [] }, allowedMentions: undefined });
    if (!notice.pinned) await api('PUT', `/channels/${ours.id}/messages/pins/${notice.id}`);
    for (const m of await read()) if (isOurs(m) && m.id !== notice.id) await api('DELETE', `/channels/${ours.id}/messages/${m.id}`);      // "pinned a message", an older notice
    log('✅ The notice is there and pinned');

    log(`\nIt catches nobody until the bot knows it. Next:
1. bot.js: CONFIG.channels.trap = '${ours.id}'
2. test/no-member-ids.test.js: add the id to the listed channels
3. scripts/achievements-report.js: add it to communityExclude
4. docs/discord-trap-channels.csv and docs/ENV-AND-CHANNELS.md: put the id in
5. CHANGELOG.md: its notes wait under "Unreleased". Give them the next free number and the day
6. Release it, and look for "Trap channel is on: #${args.name}" in #debug-logs. Never write in the channel to try it out.
Leave the notice pinned: without it the bot takes the channel for another one and mutes nobody.`);
}

/** Like the other scripts here: the environment first, then the bot's .env. */
function tokenFrom(file) {
    if (process.env.DISCORD_TOKEN) return process.env.DISCORD_TOKEN;
    try { return /^\s*DISCORD_TOKEN\s*=\s*(.*)$/m.exec(fs.readFileSync(file, 'utf8'))[1].trim().replace(/^["']|["']$/g, ''); }
    catch { return null; }
}

if (require.main === module) {
    create(process.argv.slice(2), { token: tokenFrom(path.join(__dirname, '..', '.env')) }).catch((e) => {
        console.error(`❌ ${e.message}\nIf something was made before this, run the same command again: it goes on where it stopped.`);
        process.exit(1);
    });
}

module.exports = { parseArgs, wantedOrder, create };
