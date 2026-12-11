#!/usr/bin/env node
'use strict';

// Post a message to a channel AS XY ELDER, using the bot token.
//
//   node xyian-bot-project/scripts/post-message.js leadership-roundtable --file reply.txt --reply-to 1580722084126924821
//   echo "hello" | node xyian-bot-project/scripts/post-message.js arch-ai
//   node xyian-bot-project/scripts/post-message.js leadership-roundtable --file fixed.txt --edit 1580726076299157606
//   ... --dry      print what would be sent, send nothing
//
// --edit rewrites a message XY Elder already sent (a reply stays a reply); it
// refuses any message the bot did not author.
//
// The text comes from --file or stdin, never argv: shell quoting mangles the
// backticks, `!commands` and line breaks that bot replies are made of.
// Message ids for --reply-to: read-channel.js prints them.
//
// Written after a reply meant for a guild leader was only DRAFTED, and the
// fallback offered was to type it as Kyle through his browser. Member-facing
// replies come from the bot, sent from the CLI. Same .env and REST calls as
// read-channel.js and the one-off post-*.js scripts.
//
// Mentions: a reply pings the member replied to, and a deliberate <@id> pings
// that user; @everyone, @here and role mentions never ping from this script.

const fs = require('fs');
const path = require('path');

function loadEnv() {
    const out = { ...process.env };
    try {
        const raw = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8');
        for (const line of raw.split('\n')) {
            const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
            if (m && out[m[1]] === undefined) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
        }
    } catch { /* no .env — rely on the environment */ }
    return out;
}

function parseArgs(argv) {
    const args = { channel: null, file: null, replyTo: null, edit: null, dry: false };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--dry') args.dry = true;
        else if (a === '--file') args.file = argv[++i];
        else if (a === '--reply-to') args.replyTo = argv[++i];
        else if (a === '--edit') args.edit = argv[++i];
        else if (!a.startsWith('--') && !args.channel) args.channel = a.replace(/^#/, '');
        else throw new Error(`Unknown argument: ${a}`);
    }
    return args;
}

function readStdin() {
    if (process.stdin.isTTY) return '';
    return fs.readFileSync(0, 'utf8');
}

const DISCORD_MAX = 2000;

(async () => {
    const args = parseArgs(process.argv.slice(2));
    if (!args.channel) throw new Error('Usage: post-message.js <channel-name> [--file <path>] [--reply-to <message id> | --edit <message id>] [--dry]');
    if (args.replyTo && args.edit) throw new Error('--reply-to and --edit cannot be combined: an edit keeps the original reply target.');
    for (const flag of ['replyTo', 'edit']) {
        if (args[flag] && !/^\d{17,20}$/.test(args[flag])) throw new Error(`--${flag === 'replyTo' ? 'reply-to' : 'edit'} needs a message id, got "${args[flag]}"`);
    }

    const content = (args.file ? fs.readFileSync(args.file, 'utf8') : readStdin()).replace(/\s+$/, '');
    if (!content) throw new Error('No message text — pass --file or pipe it on stdin.');
    if (content.length > DISCORD_MAX) throw new Error(`Message is ${content.length} characters; Discord's limit is ${DISCORD_MAX}.`);

    const env = loadEnv();
    const token = env.DISCORD_TOKEN;
    const guildId = env.GUILD_ID || env.ARCH_GUILD_ID;
    if (!token || !guildId) throw new Error('DISCORD_TOKEN and GUILD_ID must be set (.env or environment).');

    async function api(method, p, body) {
        const res = await fetch(`https://discord.com/api/v10${p}`, {
            method,
            headers: { Authorization: `Bot ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined,
        });
        if (!res.ok) throw new Error(`${res.status} ${res.statusText} on ${method} ${p}: ${await res.text()}`);
        return res.json();
    }

    const channels = await api('GET', `/guilds/${guildId}/channels`);
    const channel = channels.find((c) => c.name === args.channel && c.type === 0);
    if (!channel) throw new Error(`No text channel named "${args.channel}". Try read-channel.js --list.`);

    let replyLine = '';
    if (args.replyTo) {
        // Fetch first: a wrong id should fail loudly here, not post an unthreaded message.
        const target = await api('GET', `/channels/${channel.id}/messages/${args.replyTo}`);
        replyLine = `replying to ${target.author.username}: "${(target.content || '').slice(0, 80)}"`;
    }

    let editLine = '';
    if (args.edit) {
        const [me, existing] = await Promise.all([
            api('GET', '/users/@me'),
            api('GET', `/channels/${channel.id}/messages/${args.edit}`),
        ]);
        if (existing.author.id !== me.id) throw new Error(`Message ${args.edit} was sent by ${existing.author.username}, not ${me.username}: the bot can only edit its own messages.`);
        editLine = `editing ${me.username}'s message ${args.edit}`;
        if (existing.referenced_message) editLine += ` (a reply to ${existing.referenced_message.author.username})`;
    }

    const payload = {
        content,
        allowed_mentions: { parse: ['users'], replied_user: true },
        ...(args.replyTo ? { message_reference: { message_id: args.replyTo, channel_id: channel.id } } : {}),
    };

    if (args.dry) {
        console.log(`[dry run] would ${args.edit ? 'edit in' : 'post to'} #${channel.name} (${channel.id})${replyLine ? `, ${replyLine}` : ''}${editLine ? `, ${editLine}` : ''}:\n`);
        console.log(content);
        console.log(`\n(${content.length}/${DISCORD_MAX} characters)`);
        return;
    }

    if (args.edit) {
        const { content: text, allowed_mentions } = payload;
        const msg = await api('PATCH', `/channels/${channel.id}/messages/${args.edit}`, { content: text, allowed_mentions });
        console.log(`✓ edited in #${channel.name}: ${editLine}`);
        console.log(`  https://discord.com/channels/${guildId}/${channel.id}/${msg.id}`);
        return;
    }

    const msg = await api('POST', `/channels/${channel.id}/messages`, payload);
    console.log(`✓ posted to #${channel.name} as ${msg.author.username}${replyLine ? `, ${replyLine}` : ''}`);
    console.log(`  message ${msg.id} — https://discord.com/channels/${guildId}/${channel.id}/${msg.id}`);
})().catch((e) => {
    console.error(`Failed: ${e.message}`);
    process.exit(1);
});
