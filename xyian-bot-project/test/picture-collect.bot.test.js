'use strict';

// Drives the REAL bot.js for `!picvote collect`: typed messages go to its message
// handler, and clicks and pop-ups arrive as the JSON that Discord sends, through
// discord.js itself down to the requests it would make. Run:
//   node xyian-bot-project/test/picture-collect.bot.test.js
//
// The login is a no-op, state lives in memory, and nothing reaches the network. What the
// feature does is tested in picture-collect.test.js; this checks that a file from a
// pop-up is read as discord.js hands it over, who may do what, and the wiring.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Client, Collection, MessagePayload, Options } = require('discord.js');
const stateStore = require('../lib/state-store');

const VOTES = '1585131714437451866', DEBUG = '1424329611969433703', ROUNDTABLE = '1498069222801277038', LAB = '1600000000000000001';
const SERVER = '1600000000000000009', OFFICIAL_ROLE = '1600000000000000008', MOD_ROLE = '1600000000000000007', APP = '1600000000000000006';
const id = (n) => String(1600000000000001000n + BigInt(n));
const ANA = id(1), EVE = id(2), BEN = id(3), MIA = id(4);

require('../lib/home-server').id = SERVER;              // the server these tests play in

const saved = {};
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };
stateStore.loadState = (name, defaults) => defaults;
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const chunk = (name, data = '') => { const all = Buffer.concat([Buffer.from(name), Buffer.from(data)]); return Buffer.concat([u32(all.length - 4), all, u32(zlib.crc32(all))]); };
const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', Buffer.concat([u32(300), u32(300), Buffer.from([8, 0, 0, 0, 0])])), chunk('tEXt', 'Place\0SECRET PLACE'), chunk('IDAT', zlib.deflateSync(Buffer.alloc(300 * 301))), chunk('IEND')]);
const fetched = [];
global.fetch = async (url) => { fetched.push(String(url)); return new Response(PNG, { status: 200 }); };
for (const name of ['https', 'http']) { const mod = require(name); mod.request = mod.get = () => { throw new Error(`${name} request in a test`); }; }

// What bot.js hands to the two desks.
const wiring = {};
for (const [file, make] of [['../lib/picture-vote-desk', 'createPictureVote'], ['../lib/picture-collect-desk', 'createPictureCollect']]) { const mod = require(file), real = mod[make]; mod[make] = (deps) => { wiring[make] = deps; return wiring[`${make} made`] = real(deps); }; }
let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const quiet = {}; for (const k of ['log', 'warn']) { quiet[k] = console[k]; console[k] = () => {}; }
require('../bot.js');

// ── A small Discord ─────────────────────────────────────────────────────────

const TARGET = { client: { options: { jsonTransformer: Options.createDefault().jsonTransformer || ((x) => x) } } };
const asPayload = (p) => (typeof p === 'string' ? { content: p } : p);
const body = (p) => JSON.parse(JSON.stringify(new MessagePayload(TARGET, asPayload(p)).resolveBody().body));
function* nodes(list) { for (const c of list || []) { yield c; yield* nodes(c.components); if (c.accessory) yield* nodes([c.accessory]); } }
const said = (b) => [b.content, ...(b.embeds || []).map((e) => e.description), ...[...nodes(b.components)].filter((c) => c.type === 10).map((c) => c.content)].filter(Boolean).join('\n');
const buttons = (b) => [...nodes(b.components)].filter((c) => c.type === 2);

let seq = 0;
const snowflake = () => String(((BigInt(Date.now()) - 1420070400000n) << 22n) + BigInt(++seq));
const posted = [], replies = [], wire = [], channels = {};
const gone = () => Object.assign(new Error('Unknown Message'), { code: 10008, status: 404 });
const channelNamed = (cid, name) => channels[cid] = {
    id: cid, name, type: 0, guildId: SERVER, guild: { id: SERVER }, isThread: () => false, isTextBased: () => true, sendTyping: async () => {},
    send: async (p) => { const m = { id: snowflake(), to: cid, body: body(p), files: asPayload(p).files || [] }; posted.push(m); return { id: m.id, channelId: cid, guildId: SERVER }; },
    messages: {
        edit: async (mid, p) => { const m = posted.find((x) => x.to === cid && x.id === String(mid)); if (!m) throw gone(); Object.assign(m.body, body(p)); return { id: m.id }; },
        delete: async (mid) => { const k = posted.findIndex((x) => x.to === cid && x.id === String(mid)); if (k < 0) throw gone(); posted.splice(k, 1); },
    },
};
for (const [cid, name] of [[VOTES, 'community-votes'], [DEBUG, 'debug-logs'], [ROUNDTABLE, 'leadership-roundtable'], [LAB, 'bot-lab']]) channelNamed(cid, name);
client.user = { id: APP };
client.guilds._add({ id: SERVER, name: 'server', roles: [{ id: SERVER, name: '@everyone', permissions: '0' }, { id: OFFICIAL_ROLE, name: 'XYIAN OFFICIAL', permissions: '0' }, { id: MOD_ROLE, name: 'Moderator', permissions: '0' }], channels: [], members: [], emojis: [], stickers: [] });
client.channels.fetch = async (cid) => channels[cid] || channelNamed(cid, `channel-${cid}`);
client.rest.get = async (route) => {
    const [, , cid, , mid] = route.split('/');
    const raw = (m) => ({ id: m.id, author: { id: APP }, attachments: [], components: JSON.parse(JSON.stringify(m.body.components || []).replace(/attachment:\/\//g, `https://cdn.invalid/attachments/${m.id}/`)) });
    if (mid) { const m = posted.find((x) => x.to === cid && x.id === mid); if (!m) throw gone(); return raw(m); }
    return posted.filter((m) => m.to === cid).reverse().map(raw);
};
const answer = (method) => async (route, options = {}) => { wire.push({ method, route, body: options.body }); return route.startsWith('/webhooks/') ? { id: snowflake(), channel_id: LAB, author: { id: APP, username: 'elder', discriminator: '0', avatar: null }, content: '', embeds: [], components: [], attachments: [], mentions: [], mention_roles: [], type: 0, timestamp: new Date().toISOString(), edited_timestamp: null, flags: 0 } : undefined; };
client.rest.post = answer('post'); client.rest.patch = answer('patch');

const rest = async () => { for (let k = 0; k < 40; k++) await new Promise((done) => setImmediate(done)); };
/** A message typed by somebody. Runs every messageCreate listener of the real bot. */
async function say(from, text, { held = [], files = [], channel = LAB, server = SERVER } = {}) {
    const before = replies.length, user = { id: from, username: 'typed_name', bot: false, displayAvatarURL: () => 'https://example.com/a.png' };
    const member = { id: from, displayName: from, user, permissions: { has: () => false }, roles: { cache: new Collection(held.map((name) => [name, { id: name, name }])), add: async () => {} } };
    const message = {
        id: snowflake(), author: user, member, guild: { id: server, channels: { cache: new Collection() }, members: { fetch: async () => member }, roles: { cache: new Collection() } }, guildId: server, channel: channels[channel], channelId: channel, content: text,
        createdTimestamp: Date.now(), webhookId: null, system: false, partial: false, reference: null, attachments: new Collection(files.map((f) => [f.id, f])), embeds: [], reactions: { cache: new Collection() },
        mentions: { repliedUser: null, users: new Collection(), members: new Collection(), roles: new Collection() }, fetchReference: async () => { throw gone(); },
        reply: async (p) => { const m = { id: snowflake(), to: channel, body: body(p), files: asPayload(p).files || [] }; replies.push(m); posted.push(m); return { id: m.id }; },
    };
    for (const fn of client.listeners('messageCreate')) await fn(message);
    await rest();
    return replies.slice(before);
}
/** What Discord sends for a click or a pop-up. Returns what the bot asked Discord to do in answer to it. */
async function arrives(from, roles, type, data, { on, channel = VOTES, server = SERVER } = {}) {
    const start = wire.length, token = `token-${++seq}`;
    client.actions.InteractionCreate.handle({
        id: snowflake(), application_id: APP, type, token, version: 1, guild_id: server, channel: { id: channel, type: 0, guild_id: server, name: 'x' }, locale: 'en-US', guild_locale: 'en-US', app_permissions: '0', entitlements: [], authorizing_integration_owners: {}, context: 0,
        member: { user: { id: from, username: 'a_member', discriminator: '0', avatar: null }, roles, permissions: '0', joined_at: '2026-01-01T00:00:00Z', deaf: false, mute: false, flags: 0 }, data,
        ...(on ? { message: { id: on, channel_id: channel, author: { id: APP, username: 'elder', discriminator: '0', avatar: null }, content: '', embeds: [], components: [], attachments: [], mentions: [], mention_roles: [], type: 0, timestamp: '2026-01-01T00:00:00Z', edited_timestamp: null, flags: 32768 } } : {}),
    });
    await rest();
    const mine = wire.slice(start).filter((x) => x.route.includes(token));
    return { mine, modal: (mine.find((x) => x.body.type === 9) || { body: {} }).body.data, heard: mine.map((x) => (x.route.endsWith('/callback') ? x.body.data : x.body)).filter((b) => b && b.content).map((b) => b.content).join('\n') };
}
const click = (from, roles, customId, options) => { const m = posted.find((x) => buttons(x.body).some((b) => b.custom_id === customId)) || { id: snowflake(), to: VOTES }; return arrives(from, roles, 3, { component_type: 2, custom_id: customId }, { on: m.id, channel: m.to, ...options }); };
/** A pop-up, filled in. The answers have the form of Discord's API: `values` for the file and the tick, and the file itself under `resolved`. */
async function send(from, name, { ticked = true, type = 'image/png' } = {}) {
    const { modal, heard } = await click(from, [], `pc:${state().collection.id}:send`);
    if (!modal) return heard;
    const [file, words, mine] = modal.components.map((c) => c.component), fid = snowflake(), url = `https://cdn.invalid/ephemeral-attachments/${fid}/my%20photo.png?ex=1`;
    return (await arrives(from, [], 5, {
        custom_id: modal.custom_id,
        components: [
            { type: 18, id: 1, component: { type: file.type, id: 2, custom_id: file.custom_id, values: [fid] } },
            { type: 18, id: 3, component: { type: words.type, id: 4, custom_id: words.custom_id, value: name } },
            { type: 18, id: 5, component: { type: mine.type, id: 6, custom_id: mine.custom_id, values: ticked ? ['yes'] : [] } },
        ],
        resolved: { attachments: { [fid]: { id: fid, filename: 'my photo.png', size: PNG.length, url, proxy_url: url, content_type: type, width: 300, height: 300, ephemeral: true } } },
    })).heard;
}
const state = () => saved['picture-collect'];
const inOffice = () => posted.filter((m) => m.to === ROUNDTABLE);
const ADMIN = { held: ['XYIAN OFFICIAL'] };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('only officials can type it: a member and a moderator are refused, and nothing is posted', async () => {
    for (const [who, held] of [[ANA, []], [MIA, ['Moderator']]]) for (const typed of ['collect New icon?', 'collect', 'collect close', 'collect drop', 'COLLECT ` @everyone x']) {
        const [reply, ...more] = await say(who, `!picvote ${typed}`, { held });
        assert.strictEqual(more.length, 0);
        assert.match(said(reply.body), /needs \*\*|owner-only/, typed);
        assert.ok(!said(reply.body).includes('everyone'));
    }
    assert.strictEqual(state(), undefined);
    assert.strictEqual(posted.filter((m) => m.to === VOTES).length, 0);
});
test('from the command to the vote, with everything that Discord sends read by discord.js', async () => {
    const [started] = await say(BEN, '!picvote collect New server icon? | 3 days', ADMIN);
    assert.match(said(started.body), /^✅ Members can send in pictures/);
    const [post] = posted.filter((m) => m.to === VOTES);
    assert.match(said(post.body), /New server icon\?/);

    const { modal, mine } = await click(ANA, [], `pc:${state().collection.id}:send`);
    assert.deepStrictEqual([mine.length, mine[0].body.type], [1, 9], 'the answer to the click is the pop-up');
    assert.deepStrictEqual(modal.components.map((c) => [c.type, c.component.type]), [[18, 19], [18, 4], [18, 22]], 'a label around a file, a text and a tick');

    const heard = await send(ANA, '[Free gems](https://evil.example)');
    assert.match(heard, /is with the officials/);
    assert.ok(heard.includes('\\[Free gems\\]\\('), heard);
    const answers = wire.slice(-2);
    assert.deepStrictEqual([answers[0].body.type, answers[0].body.data.flags & 64, answers[1].method], [5, 64, 'patch'], 'a private "thinking", and then the answer in its place');
    assert.deepStrictEqual(answers[1].body.allowed_mentions.parse, []);
    const [m] = inOffice();
    assert.ok(said(m.body).includes(`From <@${ANA}>`));
    assert.deepStrictEqual([m.files.length, m.files[0].attachment.includes('SECRET PLACE'), m.files[0].attachment.length], [1, false, PNG.length - chunk('tEXt', 'Place\0SECRET PLACE').length]);
    assert.match(await send(EVE, 'Wukong', { ticked: false }), /needs your tick/);
    assert.match(await send(EVE, 'Wukong'), /is with the officials/);

    const [first, second] = inOffice().map((x) => buttons(x.body)[0].custom_id);
    for (const roles of [[], [MOD_ROLE]]) assert.match((await click(MIA, roles, first)).heard, /Only officials/);
    assert.strictEqual(state().collection.entries.filter((e) => e.picked).length, 0);
    assert.match((await click(BEN, [OFFICIAL_ROLE], first)).heard, /is picked\. 1 of 6/);
    assert.match((await click(BEN, [OFFICIAL_ROLE], second)).heard, /2 of 6/);
    assert.deepStrictEqual(inOffice().map((x) => buttons(x.body)[0].label), ['Take it out', 'Take it out']);

    const [panel] = await say(BEN, '!picvote new', ADMIN);
    const [draft] = saved['picture-vote'].drafts;
    assert.deepStrictEqual([draft.question, draft.choices, panel.files.length], ['New server icon?', ['[Free gems](https://evil.example)', 'Wukong'], 2]);
    await arrives(BEN, [OFFICIAL_ROLE], 3, { component_type: 3, custom_id: `pv:${draft.id}:options`, values: ['other', 'dms', 'call', 'names'] }, { on: panel.id, channel: LAB });
    await click(BEN, [OFFICIAL_ROLE], `pv:${draft.id}:start`);
    assert.strictEqual(saved['picture-vote'].open.length, 1);
    await wiring['createPictureCollect made'].tick(); await rest();
    assert.deepStrictEqual(state(), { collection: null, chores: [] });
    assert.strictEqual(inOffice().length, 0);
    const vote = posted.find((x) => x.id === saved['picture-vote'].open[0].messageId);
    assert.ok(said(vote.body).includes('\\[Free gems\\]\\(') && !/(?<!\\)\[Free gems/.test(said(vote.body)));
    assert.match((await click(EVE, [], `pv:${draft.id}:0`)).heard, /Your vote:/, 'and the vote takes votes');
    // It was started as one that shows who voted for what.
    assert.ok(/Everybody who votes here can see who voted for what/.test(said(vote.body)));
    assert.match((await click(ANA, [], `pv:${draft.id}:who`)).heard, /^Vote first/);
    const { body: { data: list } } = (await click(EVE, [], `pv:${draft.id}:who`)).mine[0];
    assert.deepStrictEqual([list.flags & 64, list.allowed_mentions.parse, list.embeds[0].fields.slice(0, 2)], [64, [], [
        { name: '\\[Free gems\\]\\(https\\://evil.example\\) · 1 vote', value: `<@${EVE}>` }, { name: 'Wukong · 0 votes', value: 'Nobody yet' }]]);
});
test('from another server nothing works, not even for somebody with the role of that name there: no command, no button, no pop-up', async () => {
    const server = '1600000000000000099', before = JSON.stringify(saved), count = posted.length;
    assert.deepStrictEqual(await say(BEN, '!picvote collect Their icon?', { ...ADMIN, server }), []);
    const [vote] = saved['picture-vote'].open;
    for (const customId of [`pv:${vote.id}:1`, `pv:${vote.id}:who`, 'pc:x:send', 'pc:x:pick']) assert.deepStrictEqual((await click(BEN, [OFFICIAL_ROLE], customId, { server })).mine, [], customId);
    assert.deepStrictEqual((await arrives(BEN, [OFFICIAL_ROLE], 5, { custom_id: 'pc:x:sent', components: [] }, { server })).mine, []);
    assert.deepStrictEqual([JSON.stringify(saved), posted.length], [before, count]);
    assert.match((await click(BEN, [OFFICIAL_ROLE], 'pc:x:send')).heard, /This is closed/, 'the same press from our own server is answered');
});
test('the wiring: one listener for the clicks of both, one setting for the channel, a state file of its own, the officials where sendToOfficials() writes', () => {
    // Other features have a listener of their own, and each ignores what is not its own.
    const listeners = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8').match(/^client\.on\('interactionCreate'.*$/gm);
    assert.strictEqual(client.listenerCount('interactionCreate'), listeners.length);
    assert.deepStrictEqual(listeners.filter((line) => /picture/.test(line)), ["client.on('interactionCreate', home.only((i) => i.guildId, pictureVote.interaction));"]);
    const deps = wiring.createPictureCollect;
    assert.deepStrictEqual([deps.channelId, deps.officialIds()], [VOTES, [ROUNDTABLE, DEBUG]]);
    assert.strictEqual(wiring.createPictureVote.collect, wiring['createPictureCollect made']);
    assert.strictEqual(deps.mayPick, wiring.createPictureVote.mayStart, 'the same people as for the vote');
    assert.ok(deps.save !== wiring.createPictureVote.save);
    assert.deepStrictEqual(Object.keys(saved).filter((name) => /picture|knowledge/.test(name)).sort(), ['picture-collect', 'picture-vote']);
    // The login is a no-op here, so nothing ever is "ready", and this can only be read.
    const source = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8');
    assert.match(source, /setInterval\(pictureCollect\.tick, 60 \* 1000\);\n\s*pictureCollect\.tick\(\);/, 'it is looked after once a minute, and right after the start');
});
test('!help names it', async () => {
    const [reply] = await say(BEN, '!help', ADMIN);
    const all = JSON.stringify(reply.body.embeds);
    assert.match(all, /`!picvote collect <question>`/);
    assert.ok(reply.body.embeds.every((e) => (e.description || '').length <= 4096));
});
test('nothing but the pictures was loaded', () => {
    assert.ok(fetched.length >= 4 && fetched.every((url) => url.startsWith('https://cdn.invalid/')), JSON.stringify(fetched));
});

(async () => {
    let passed = 0;
    console.log = quiet.log;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.message}\n${String(e.stack).split('\n').slice(1, 4).join('\n')}`); process.exitCode = 1; }
    }
    console.log(`\n${passed}/${tests.length} passed`);
    process.exit(process.exitCode || 0);                // the health server and the vote's edit timers keep running otherwise
})();
