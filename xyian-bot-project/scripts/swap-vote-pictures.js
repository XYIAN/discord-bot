#!/usr/bin/env node
'use strict';

// Exchange the pictures inside an OPEN picture vote and keep every vote.
//
//   node xyian-bot-project/scripts/swap-vote-pictures.js <link to the vote> 1.png=<file> 2.png=<file> …            # changes nothing
//   node xyian-bot-project/scripts/swap-vote-pictures.js <link to the vote> 1.png=<file> 2.png=<file> … --apply          # a test vote
//   node xyian-bot-project/scripts/swap-vote-pictures.js <link to the vote> 1.png=<file> 2.png=<file> … --apply --real   # the real one
//
// The votes are in the bot's own records, not in the post, so only the post changes. The pictures keep their
// names (1.png, 2.png, …): the running bot points at those names with every edit, and takes the winner's picture for
// the result from the post. The large picture of a vote is one picture made of all of them (board.webp, or board-other.webp
// with the tile for Other on it). It is made new here, without asking for it. A vote from before version 3.52.0 has none, and
// there the tile (other.png) is added.
//
// Refuses anything but an open vote, any other set of names, a post whose numbers changed while it was working, and
// the real vote without the word --real: a rehearsal with the wrong link must not reach the vote members are using.
// Before it changes the post it keeps the old one and its pictures under screenshots/, which git ignores, and
// it prints the command that puts them back. When to do this, and Kyle's yes: .claude/skills/vote-picture-swap.

const fs = require('fs');
const path = require('path');
const { BOARD_WITH_OTHER, LIMITS, isBoard, mediaOf, roomForBoard } = require('../lib/picture-vote');
const { OPEN } = require('../lib/ping-roles');
const board = require('../lib/vote-board');

const API = 'https://discord.com/api/v10';
const OTHER_TILE = path.join(__dirname, '..', 'assets', 'picture-vote-other.png');
const KEPT = path.join(__dirname, '..', '..', 'screenshots');
const TYPES = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** { guildId, channelId, messageId, files: { '1.png': path }, apply, real }. Throws when something is not understood. */
function parseArgs(argv) {
    const args = { files: {}, apply: false, real: false };
    for (const a of argv) {
        const link = /^<?https:\/\/(?:\w+\.)?discord\.com\/channels\/(\d{17,20})\/(\d{17,20})\/(\d{17,20})>?$/.exec(a);
        const file = /^([\w-]+\.\w+)=(.+)$/.exec(a);
        if (a === '--apply') args.apply = true;
        else if (a === '--real') args.real = true;
        else if (link && !args.messageId) [, args.guildId, args.channelId, args.messageId] = link;
        else if (file && !args.files[file[1]]) args.files[file[1]] = file[2];
        else throw new Error(`"${a}" is not understood, or is there twice`);
    }
    if (!args.messageId) throw new Error('say which vote: the link to its post, as `!picvote` shows it');
    return args;
}

/** What the first bytes of a file say it is. The name of a file proves nothing. */
function typeOf(data) {
    const start = data.subarray(0, 12).toString('latin1');
    if (start.startsWith('\x89PNG')) return 'png';
    if (start.startsWith('\xff\xd8\xff')) return 'jpg';
    if (start.startsWith('GIF8')) return 'gif';
    return start.startsWith('RIFF') && start.endsWith('WEBP') ? 'webp' : null;
}
/** Width and height, for a PNG. The other kinds hide them too well for a check this small. */
const sizeOf = (data) => (typeOf(data) === 'png' ? `${data.readUInt32BE(16)}x${data.readUInt32BE(20)}` : null);

const parts = (list) => (list || []).flatMap((c) => [c, ...parts(c.components), ...parts(c.items), ...(c.accessory ? [c.accessory] : [])]);
const nameOf = (media) => media.url.split('?')[0].split('/').pop();

/** The open vote in a message as Discord's API returns it: { names, texts, buttons, test }. Throws when it is none. */
function readVote(message, now) {
    const all = parts(message.components);
    const pressed = all.filter((c) => c.custom_id);
    const buttons = pressed.map((c) => c.custom_id);
    if (!buttons.some((id) => /^pv:[a-z0-9]+:0$/.test(id))) throw new Error('this post is not an open picture vote. A closed vote and a result have no vote buttons');
    // A setup has menus and buttons of its own, and a preview has the buttons of a vote, switched off.
    // The button about the pings is the same on every post.
    if (pressed.some((c) => c.disabled || (c.custom_id !== OPEN && !/^pv:[a-z0-9]+:(\d+|other|who)$/.test(c.custom_id)))) throw new Error('this is a setup or a preview, not a vote');
    const texts = all.filter((c) => typeof c.content === 'string').map((c) => c.content);
    const closes = Number((/closes <t:(\d+):R>/.exec(texts.at(-1)) || [])[1]) * 1000;
    if (!(closes > now)) throw new Error('this vote is over, or its closing time cannot be read');
    return { names: [...new Set(all.filter((c) => c.media).map((c) => nameOf(c.media)))].sort(), texts, buttons, test: /This is a test/.test(texts[0]) };
}

/** What is wrong with the new pictures ({ '1.png': Buffer }) for a post that shows `names`, or null. */
function problemWith(pictures, names) {
    const given = Object.keys(pictures).sort();
    if (!same(given, names)) return `the post shows ${names.join(', ')}, and these were given: ${given.join(', ') || 'none'}. The names have to be the same`;
    for (const [name, data] of Object.entries(pictures)) {
        const type = typeOf(data);
        if (type !== name.split('.').pop()) return `the file for ${name} is ${type ? `a ${type}` : 'not a picture'}. It has to be what the name says`;
        if (data.length > LIMITS.imageBytes) return `the file for ${name} is ${mb(data.length)}. The most is ${mb(LIMITS.imageBytes)}`;
    }
    const total = Object.entries(pictures).reduce((sum, [name, data]) => sum + (isBoard(name) ? 0 : data.length), 0);          // the board fits into what they leave
    return total > LIMITS.totalBytes ? `the pictures are ${mb(total)} together. The most is ${mb(LIMITS.totalBytes)}` : null;
}

/** The same parts, pointing at new files with the same names. The numbers of the parts are left out: Discord gives them. */
function withFiles(value) {
    if (Array.isArray(value)) return value.map(withFiles);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'id')
        .map(([key, v]) => [key, key === 'media' ? { url: `attachment://${nameOf(v)}` } : withFiles(v)]));
}

/** The board, made of these pictures ({ '1.png': Buffer }). Their numbers are the order of the choices. */
async function boardFor(name, pictures, makeBoard) {
    const inOrder = Object.keys(pictures).sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).map((key) => pictures[key]);
    const tile = name === BOARD_WITH_OTHER ? fs.readFileSync(OTHER_TILE) : undefined;
    return makeBoard(inOrder, { tile, maxBytes: roomForBoard(inOrder.map((attachment) => ({ attachment }))) })
        .catch((e) => { throw new Error(`the pictures could not be put together into one: ${e.message}${/sharp is missing/.test(e.message) ? '. Run npm ci in this folder first' : ''}`); });
}

async function swap(argv, { token, fetch = globalThis.fetch, now = Date.now, keepIn = KEPT, log = console.log, makeBoard = board.makeBoard }) {
    const { guildId, channelId, messageId, files, apply, real } = parseArgs(argv);
    if (!token) throw new Error('DISCORD_TOKEN is not set (.env or environment)');
    const url = `${API}/channels/${channelId}/messages/${messageId}`;
    async function api(method, body) {
        const res = await fetch(url, { method, headers: { Authorization: `Bot ${token}` }, body });
        const answer = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(`Discord answered ${res.status}: ${JSON.stringify(answer).slice(0, 400)}`), { status: res.status });
        return answer;
    }

    const before = await api('GET');
    const vote = readVote(before, now());
    if (vote.names.includes('other.png') && !files['other.png']) files['other.png'] = OTHER_TILE;
    const pictures = Object.fromEntries(Object.entries(files).map(([name, file]) => [name, fs.readFileSync(file)]));
    const made = vote.names.find((name) => isBoard(name) && !files[name]);       // the way back brings the old one along
    const problem = problemWith(pictures, vote.names.filter((name) => name !== made));
    if (problem) throw new Error(problem);
    if (made) pictures[made] = await boardFor(made, pictures, makeBoard);

    log(`${vote.test ? '🧪 A test vote' : '🖼️ The REAL vote'}: ${vote.texts[0].split('\n')[0].replace(/^## 🖼️ /, '')}`);
    for (const name of vote.names) {
        if (name === made) { log(`  ${name} <- made new of these pictures, ${mb(pictures[name].length)}`); continue; }
        const { width, height } = mediaOf(before, name), old = `${width}x${height}`, size = sizeOf(pictures[name]);
        log(`  ${name} <- ${path.basename(files[name])}, ${mb(pictures[name].length)}${size ? `, ${size}` : ''}${size === old ? '' : `  ⚠️ it was ${old}${size ? '' : ', check the size of the new one'}`}`);
    }
    const yes = vote.test ? '--apply' : '--apply --real';
    if (!apply) return log(`\nNothing was changed. Add ${yes} to exchange the pictures.`);
    if (!vote.test && !real) throw new Error('this is the real vote, the one members are using. With a yes to the swap, run it again with --apply --real');

    const folder = path.join(keepIn, `vote-${messageId}-${now()}`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'message.json'), JSON.stringify(before, null, 2));
    for (const name of vote.names) {
        const res = await fetch(mediaOf(before, name).url);                 // not Discord's API, so without the token
        if (!res.ok) throw new Error(`the old ${name} could not be kept, its link answered ${res.status}`);
        fs.writeFileSync(path.join(folder, name), Buffer.from(await res.arrayBuffer()));
    }
    // The full path of this script, so that it works from any folder.
    const back = `node "${__filename}" https://discord.com/channels/${guildId}/${channelId}/${messageId} ${vote.names.map((n) => `${n}="${path.join(folder, n)}"`).join(' ')} ${yes}`;

    // The bot writes new numbers after every vote. Sending the old ones back would hide a vote until the next one comes in.
    const latest = await api('GET');
    if (!same(readVote(latest, now()), vote)) throw new Error('somebody voted just now, so the numbers on the post changed. Run the same command again');

    const form = new FormData();
    form.append('payload_json', JSON.stringify({ components: withFiles(latest.components), attachments: vote.names.map((filename, id) => ({ id, filename })), allowed_mentions: { parse: [] } }));
    vote.names.forEach((name, i) => form.append(`files[${i}]`, new Blob([pictures[name]], { type: TYPES[name.split('.').pop()] }), name));
    const after = await api('PATCH', form).catch((e) => {
        // A plain no means nothing happened. After anything else that is not known.
        if (e.status >= 400 && e.status < 500) throw e;
        throw Object.assign(new Error(`${e.message}\nThe post may have changed. Look at it. To go back:\n${back}`), { unsure: true });
    });

    const fresh = vote.names.every((name) => mediaOf(after, name) && mediaOf(after, name).url.split('?')[0] !== mediaOf(latest, name).url.split('?')[0]);
    if (!fresh || !same(readVote(after, now()), vote)) throw Object.assign(new Error(`The post changed, but not only its pictures. Look at it now. To go back:\n${back}`), { unsure: true });
    log(`\n✅ ${vote.names.length} new pictures. The texts, the numbers and the buttons are the same.\nThe old post is kept in ${folder}. To go back:\n${back}`);
    if (pageNote(vote)) log(`\n${pageNote(vote)}`);
}

/** The bot does not know about the swap, so the web page of the vote keeps the old pictures until somebody says so. Null when the post leads to none. */
const pageNote = ({ texts }) => (/\[Web page to share\]\(/.test(texts.at(-1)) ? '🔗 The web page of this vote still has the pictures from before. Type `!picvote page` where the bot reads it, and it is made again.\n   If one of them must not be seen any more, type `!picvote page remove` first. Only that deletes the old ones.' : null);

/** Like the other scripts here: the environment first, then the bot's .env. */
function tokenFrom(file) {
    if (process.env.DISCORD_TOKEN) return process.env.DISCORD_TOKEN;
    try { return /^\s*DISCORD_TOKEN\s*=\s*(.*)$/m.exec(fs.readFileSync(file, 'utf8'))[1].trim().replace(/^["']|["']$/g, ''); }
    catch { return null; }
}

if (require.main === module) {
    swap(process.argv.slice(2), { token: tokenFrom(path.join(__dirname, '..', '.env')) }).catch((e) => {
        console.error(e.unsure ? `❌ ${e.message}` : `❌ Nothing was changed: ${e.message}`);
        process.exit(1);
    });
}

module.exports = { parseArgs, typeOf, readVote, problemWith, withFiles, swap };
