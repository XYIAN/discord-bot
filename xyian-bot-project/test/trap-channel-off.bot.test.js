'use strict';

// Without a channel id the trap channel is off, in the real bot too. Run:
//   node xyian-bot-project/test/trap-channel-off.bot.test.js
//
// With the id it is trap-channel.bot.test.js, which explains how these tests work.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = '39';
process.env.PORT = '0';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Client, Status } = require('discord.js');
const T = require('../lib/trap-channel');
const desk = require('../lib/trap-channel-desk');
const stateStore = require('../lib/state-store');

for (const k of ['writeFileSync', 'copyFileSync', 'renameSync', 'unlinkSync', 'mkdirSync', 'appendFileSync']) fs[k] = () => {};
const saved = {};
stateStore.loadState = (name, defaults) => defaults;
stateStore.saveState = (name, value) => { saved[name] = value; return true; };
const print = console.log;
// The notes of a release go to #changelog at the first start. These ones are about a channel.
const notes = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8').split(/^(?=## \[)/m).filter((part) => /^## \[\d/.test(part) && part.includes('#do-not-post-here'));
const hasId = /^\s*trap: '\d{17,20}'/m.test(fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8'));
if (notes.length && !hasId) {
    print('  ✗ CHANGELOG.md tells every member about #do-not-post-here, but CONFIG.channels.trap in bot.js has no id. First the channel, with scripts/create-trap-channel.js, then the release\n\n1 failed');
    process.exit(1);
}
print('  ✓ the notes for members do not name a trap channel that is not there');

const { createTrapChannel } = desk;
desk.createTrapChannel = (deps) => createTrapChannel({ ...deps, channelId: null });

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const logged = [];
for (const k of ['log', 'warn', 'error']) console[k] = (...args) => { logged.push(args.join(' ')); };
require('../lib/home-server').id = '10';
require('../bot.js');

const asked = [];
client.rest.request = async ({ method, fullRoute, body }) => { asked.push(`${method} ${fullRoute}`); return method === 'GET' ? [] : { id: '5000', channel_id: '1001', type: 0, author: { id: '900', username: 'elder', bot: true }, content: '', ...body }; };
const discord = (t, d) => client.ws.handlePacket({ op: 0, t, d }, { id: 0, status: Status.Ready, checkReady() {} });
const user = { id: '400', username: 'm400' };

(async () => {
    discord('READY', { user: { id: '900', username: 'elder', bot: true }, guilds: [], application: { id: '900' } });
    discord('GUILD_CREATE', { id: '10', name: 'ours', owner_id: '38', member_count: 1, members: [], roles: [{ id: '10', name: '@everyone', permissions: '0' }], channels: [{ id: '1001', name: 'a-channel', type: 0, permission_overwrites: [] }] });
    client.ws.status = Status.Ready;
    client.emit('clientReady', client);
    await new Promise((r) => setTimeout(r, 200));
    assert.strictEqual(logged.filter((l) => /trap/i.test(l)).length, 1, 'one line at the start');
    assert.ok(logged.includes(T.text.off()));

    asked.length = 0;
    discord('MESSAGE_CREATE', { id: String(BigInt(Date.now() - 1420070400000) << 22n), channel_id: '1001', guild_id: '10', type: 0, content: '!ping', author: user, member: { user, roles: [], joined_at: '2025-01-01T00:00:00Z' }, timestamp: new Date().toISOString(), attachments: [], embeds: [], mentions: [], mention_roles: [] });
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(asked.includes('POST /channels/1001/messages'), `a command is answered as always: ${asked}`);
    assert.ok(!asked.some((a) => /^PATCH|^DELETE|bulk-delete/.test(a)), asked.join('\n'));
    assert.ok(!('trap-channel' in saved));
    print('  ✓ no channel id: one line at the start, and every message is treated as before\n\nAll 2 passed');
    process.exit(0);                                       // the health server and the timers keep running otherwise
})().catch((e) => { print(`  ✗ no channel id\n    ${e.message}\n\n1 failed`); process.exit(1); });
