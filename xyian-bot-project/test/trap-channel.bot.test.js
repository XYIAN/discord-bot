'use strict';

// The trap channel in the real bot: from Discord's packet, through the real client that
// bot.js builds, to the requests the bot sends. Run:
//   node xyian-bot-project/test/trap-channel.bot.test.js
//
// Only the two ends are made up: discord() hands the client a packet the way Discord does,
// and client.rest.request answers what it asks. The rules are in trap-channel.test.js.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = '39';
process.env.PORT = '0';

const assert = require('assert');
const fs = require('fs');
const { Client, Status, PermissionFlagsBits: P } = require('discord.js');
const T = require('../lib/trap-channel');
const desk = require('../lib/trap-channel-desk');
const stateStore = require('../lib/state-store');

// The start of the bot is part of this test, and it must not write into the repo.
for (const k of ['writeFileSync', 'copyFileSync', 'renameSync', 'unlinkSync', 'mkdirSync', 'appendFileSync']) fs[k] = () => {};

const SERVER = '10', ELDER = '900', TRAP = '1001', CHAT = '1002', VOICE = '1003', THREAD = '1004', TRAP_THREAD = '1005';
const ROUNDTABLE = '1498069222801277038', DEBUG = '1424329611969433703', GENERAL = '1419944149410648115', CROSS = '1425322796820725760';
const MODERATOR = '300', OFFICIAL = '301', OFFICIAL_2 = '302', ABOVE = '303', ADMIN = '304', GUILD_OWNER = '38', OWNER = '39';
const ROLE = { moderator: '20', official: '21', elder: '22', above: '23', badge: '24', friend: '25' };
const HOUR = 60 * 60 * 1000;

let seq = 0;
const idOf = (at = Date.now()) => String((BigInt(at - 1420070400000) << 22n) + BigInt(++seq));

/** What the bot has to find again after a restart: 70 was caught and not finished, 71 has a post and is gone by now. */
const hourAgo = Date.now() - HOUR;
const unfinished = { ...T.newCase('70', hourAgo), muted: hourAgo, said: { text: 'spam from before the restart', notes: [] } };
const waiting = { ...T.newCase('71', hourAgo), muted: hourAgo, swept: true, told: true, deleted: 4, places: [CHAT], done: true, post: { channelId: ROUNDTABLE, messageId: idOf(hourAgo + 1000) } };
// 40012 is on the list of who was forgotten, repaired by hand, so without a time.
const saved = { 'trap-channel': { cases: [unfinished, waiting], armed: { channelId: TRAP, at: hourAgo } }, forgotten: { 40012: {} } };
stateStore.loadState = (name, defaults) => (name in saved ? JSON.parse(JSON.stringify(saved[name])) : defaults);
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };
/** Is this id in there, as a whole number? The ids here have five digits, and a time or a message id can contain the same five by chance. */
const mentions = (value, id) => new RegExp(`(?<!\\d)${id}(?!\\d)`).test(JSON.stringify(value));
const casesOf = (userId) => saved['trap-channel'].cases.filter((k) => k.userId === userId);

// Everything as bot.js wires it, except the id, which is null until the channel exists.
const { createTrapChannel } = desk;
desk.createTrapChannel = (deps) => createTrapChannel({ ...deps, channelId: TRAP });
Object.assign(T.PACE, { gatherMs: 20, readMs: 1, letterMs: 5, postWithinMs: 300, editMs: 20 });

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const real = {}; for (const k of ['log', 'warn', 'error']) { real[k] = console[k]; console[k] = () => {}; }
require('../lib/home-server').id = SERVER;                 // the server these tests play in
require('../lib/my-year').END = 0;            // My 2026 is over here: its count would write to #debug-logs in between
require('../bot.js');
const logged = [];
for (const k of ['log', 'warn', 'error']) console[k] = (...args) => { logged.push(args.join(' ')); };

// ── Discord's half ──────────────────────────────────────────────────────────

const asked = [];                                          // every request the bot sends to Discord
/** What happens before Discord does it. A test refuses or delays a request here. */
let before = () => {};
const no = (code, message, status) => Object.assign(new Error(message), { code, status });
const refuse = (...parts) => (call) => { if (parts.some((p) => call.startsWith(p))) throw no(50013, 'Missing Permissions', 403); };
const members = new Map(), bans = new Set(), messages = new Map();
const join = (id, ...roles) => members.set(id, { roles, until: null });
const user = (id) => ({ id, username: `m${id}`, discriminator: '0' });
const memberData = (id) => ({ user: user(id), roles: members.get(id)?.roles || [], joined_at: '2025-01-01T00:00:00Z', communication_disabled_until: members.get(id)?.until || null });
const inChannel = (id) => { if (!messages.has(id)) messages.set(id, []); return messages.get(id); };
const elder = { id: ELDER, username: 'elder', bot: true };
const asSent = (body) => { const { nonce, enforce_nonce, allowed_mentions, flags, message_reference, ...rest } = JSON.parse(JSON.stringify(body)); return { content: '', embeds: [], components: [], ...rest }; };

for (const id of ['400', '401', '402', '403', '404', '405', '408', '409', '40010', '40011', '70']) join(id, ROLE.badge);
members.get('70').until = new Date(unfinished.until).toISOString();
join(MODERATOR, ROLE.moderator); join(OFFICIAL, ROLE.official); join(OFFICIAL_2, ROLE.official); join(ABOVE, ROLE.above); join(ADMIN, ROLE.friend); join(GUILD_OWNER); join(OWNER); join(ELDER, ROLE.elder);
inChannel(ROUNDTABLE).push({ id: waiting.post.messageId, channel_id: ROUNDTABLE, type: 0, author: elder, ...asSent(T.post(waiting, { username: 'm71' })) });

client.rest.request = async ({ method, fullRoute, body, query, reason }) => {
    const call = `${method} ${decodeURIComponent(fullRoute)}`;
    asked.push({ call, body, reason });
    await before(call);
    const parts = fullRoute.split('/').slice(1), [kind, id, sub, target] = parts;
    if (call === 'POST /users/@me/channels') return { id: `5${body.recipient_id}`, type: 1, last_message_id: null, recipients: [user(body.recipient_id)] };
    if (kind === 'users') return user(id);
    if (kind === 'guilds' && sub === 'members' && target) {
        if (!members.has(target)) throw no(10007, 'Unknown Member', 404);
        if (method === 'PATCH') members.get(target).until = body.communication_disabled_until;
        return memberData(target);
    }
    if (kind === 'guilds' && sub === 'bans') {
        if (method === 'PUT') { bans.add(target); members.delete(target); return undefined; }
        if (!bans.has(target)) throw no(10026, 'Unknown Ban', 404);
        return { user: user(target), reason: null };
    }
    if (kind === 'channels' && sub === 'messages') {
        const all = inChannel(id), i = all.findIndex((m) => m.id === target);
        if (target === 'pins') return { items: id === TRAP ? [{ pinned_at: '2026-12-23T00:00:00Z', message: { id: '5', author: elder, ...asSent(T.notice()) } }] : [], has_more: false };
        if (target === 'bulk-delete') { if (new Set(body.messages).size < body.messages.length) throw no(50035, 'Invalid Form Body', 400); messages.set(id, all.filter((m) => !body.messages.includes(m.id))); return undefined; }
        if (method === 'POST') { const m = { id: idOf(), channel_id: id, type: 0, author: elder, ...asSent(body) }; all.push(m); return JSON.parse(JSON.stringify(m)); }
        if (method === 'GET' && !target) return all.filter((m) => BigInt(m.id) > BigInt(query?.get?.('after') || 0)).reverse();
        if (parts.length > 4) return undefined;            // a reaction
        if (i < 0) throw no(10008, 'Unknown Message', 404);
        if (method === 'DELETE') { all.splice(i, 1); return undefined; }
        if (method === 'PATCH') Object.assign(all[i], asSent(body));
        return JSON.parse(JSON.stringify(all[i]));
    }
    if (kind === 'interactions' || kind === 'webhooks') return { id: idOf(), channel_id: ROUNDTABLE, type: 0, author: elder, content: '' };
    if (method === 'GET') return [];
    return undefined;
};

const shard = { id: 0, status: Status.Ready, checkReady() {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const discord = (t, d) => client.ws.handlePacket({ op: 0, t, d }, shard);
/** Until it is true, or 2 seconds. */
async function until(what, isTrue) {
    for (let k = 0; k < 200; k++) { if (isTrue()) return; await sleep(10); }
    assert.fail(`this never happened: ${what}\n${asked.map((a) => `${a.call} ${a.body?.content || ''}`).join('\n')}`);
}
/** Somebody writes in the server. `unheard`: while the bot does not listen. */
function write(userId, channelId, content = 'free nitro https://evil.example', { bot = false, webhook = false, unheard = false, ...more } = {}) {
    const m = { id: idOf(), channel_id: channelId, type: 0, content, author: { ...user(userId), bot }, timestamp: new Date().toISOString(), attachments: [], embeds: [], mentions: [], mention_roles: [], ...more, ...(webhook ? { webhook_id: userId } : {}) };
    inChannel(channelId).push(m);
    if (!unheard) discord('MESSAGE_CREATE', { ...m, guild_id: SERVER, ...(webhook ? {} : { member: memberData(userId) }) });
}
const leftOf = (userId) => [...messages].filter(([id]) => !id.startsWith('5')).flatMap(([, all]) => all).filter((m) => m.author.id === userId).length;
const calls = (start) => asked.filter((a) => a.call.startsWith(start));
const muteOf = (userId) => calls(`PATCH /guilds/${SERVER}/members/${userId}`);
const toldTo = (userId) => inChannel(`5${userId}`).map((m) => m.content);
const debugLines = () => calls(`POST /channels/${DEBUG}/messages`).map((a) => a.body.content);
const postAbout = (userId) => {
    const all = [...inChannel(ROUNDTABLE), ...inChannel(DEBUG)].filter((m) => m.embeds[0]?.description?.includes(`<@${userId}>`));
    assert.ok(all.length <= 1, `${all.length} posts about ${userId}`);
    return all[0];
};
const field = (m, name) => m.embeds[0].fields.find((f) => f.name.includes(name))?.value || '';
const button = (m, label) => m.components.flatMap((r) => r.components).find((b) => b.label === label);
const finished = (userId) => until(`the case of ${userId} is done`, () => casesOf(userId)[0]?.done && postAbout(userId));

/** A press on a button. Returns what that person reads. */
async function press(userId, customId, on) {
    const id = idOf(), token = `t${id}`;
    discord('INTERACTION_CREATE', { id, application_id: ELDER, type: 3, token, version: 1, guild_id: SERVER, channel_id: ROUNDTABLE, channel: { id: ROUNDTABLE, type: 0 }, member: { ...memberData(userId), permissions: '0' }, message: { ...on, channel_id: ROUNDTABLE },
        data: { component_type: 2, custom_id: customId }, app_permissions: '0', locale: 'en-US', entitlements: [], authorizing_integration_owners: {} });
    const answers = () => asked.filter((a) => a.call.includes(token)).map((a) => a.body?.data || a.body).filter((b) => b?.content);
    await until(`${userId} gets an answer`, () => answers().length);
    const first = asked.find((a) => a.call.includes(token)).body;
    assert.ok(first.type === 6 || first.data.flags === 64, 'only the one who pressed may see it');
    return answers()[0];
}

const role = (id, name, position, permissions = 0n) => ({ id, name, position, permissions: String(permissions), color: 0, hoist: false, managed: false, mentionable: false });
/** What the bot may do, without the right to ban. */
const MINE = P.ModerateMembers | P.ManageMessages | P.ReadMessageHistory | P.ViewChannel | P.SendMessages;

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('the start of the bot finishes what a restart interrupted, closes a case that ended meanwhile, and reads what was written in the trap', async () => {
    write('70', CHAT, 'written before the bot listened');
    write('409', TRAP, 'written while the bot was off', { unheard: true }); write(OFFICIAL_2, TRAP, 'an official', { unheard: true });
    asked.length = 0;
    client.emit('clientReady', client);
    await finished('70');
    assert.ok(logged.includes(T.text.on('do-not-post-here', 2)), 'the boot line');
    assert.match(field(postAbout('70'), 'What they wrote'), /spam from before the restart/);
    assert.match(field(postAbout('70'), 'Did not work'), /restarted in the middle/);
    assert.deepStrictEqual([muteOf('70').length, toldTo('70').length], [0, 1], 'muted already, and told now');
    await until('the other post is closed', () => !postAbout('71').components.length);
    assert.match(field(postAbout('71'), 'Decided'), /not in the server any more/);
    assert.match(field(postAbout('71'), 'What I did'), /Deleted 4 messages/, 'the rest of that post is still there');
    assert.ok(!logged.some((l) => /🚨/.test(l) && /Trap/.test(l)), 'all rights are there');
    await finished('409');
    assert.match(field(postAbout('409'), 'What they wrote'), /written while the bot was off/);
    await until('all is tidy', () => leftOf('409') + leftOf(OFFICIAL_2) === 0);
    assert.deepStrictEqual([muteOf('409').length, muteOf(OFFICIAL_2).length, casesOf(OFFICIAL_2).length], [1, 0, 0]);
});
test('what Discord writes there in a member\'s name mutes nobody: a member who joined, an official who pinned the notice', async () => {
    write('401', TRAP, '', { type: 7 }); write(OFFICIAL, TRAP, '', { type: 6 });
    await until('both lines are gone', () => leftOf('401') === 0 && leftOf(OFFICIAL) === 0);
    assert.deepStrictEqual([muteOf('401').length, casesOf('401').length, debugLines().length], [0, 0, 0]);
});
test('a member writes there: muted, cleaned up in chat, voice chat and thread, one post to the officials, one private message', async () => {
    for (const where of [CHAT, VOICE, THREAD]) write('400', where);
    write('401', CHAT, 'a normal message');
    await sleep(50);
    assert.strictEqual(leftOf('400'), 3);
    asked.length = 0;
    const achievements = JSON.stringify(saved.achievements);
    write('400', TRAP, 'hey @everyone https://evil.example');
    await finished('400');
    assert.strictEqual(asked[0].call, `PATCH /guilds/${SERVER}/members/400`, 'the mute first');
    assert.ok(Math.abs(Date.parse(asked[0].body.communication_disabled_until) - Date.now() - 7 * 24 * HOUR) < 10000);
    assert.ok(!('roles' in asked[0].body), 'roles and badges are not touched');
    assert.deepStrictEqual([leftOf('400'), leftOf('401')], [0, 1]);
    const post = postAbout('400');
    assert.strictEqual(post.channel_id, ROUNDTABLE);
    assert.match(field(post, 'What they wrote'), /^```\nhey @everyone https:\/\/evil\.example\n```$/);
    assert.match(field(post, 'What I did'), /Muted until[\s\S]*Deleted 4 messages of the last hour, in 4 channels[\s\S]*Told them/);
    assert.strictEqual(field(post, 'Did not work'), '');
    assert.match(post.embeds[0].description, /\*\*m400\*\*[\s\S]*Joined <t:1735689600:D>/);
    const [{ body: sent }] = calls(`POST /channels/${ROUNDTABLE}/messages`);
    assert.deepStrictEqual([sent.allowed_mentions, sent.enforce_nonce, sent.nonce.length <= 25], [{ parse: [] }, true, true]);
    assert.ok(button(post, 'Ban') && button(post, 'Let them write again'));
    assert.strictEqual(toldTo('400').length, 1);
    assert.match(toldTo('400')[0], /in ours\. Nobody should write there[\s\S]*Thank you/);
    assert.strictEqual(JSON.stringify(saved.achievements), achievements, 'it counts for nothing');
    assert.strictEqual(calls(`POST /channels/${TRAP}`).length, 0, 'and gets no answer');
});
test('a command there gets no answer, and in a thread under it the same happens', async () => {
    write('402', TRAP_THREAD, '!help');
    await finished('402');
    assert.strictEqual(muteOf('402').length, 1);
    assert.strictEqual(leftOf('402'), 0);
    for (const where of [TRAP, TRAP_THREAD]) assert.strictEqual(calls(`POST /channels/${where}/messages`).length, 0);
});
test('a forwarded message, a sticker and a picture without words count too', async () => {
    write('403', TRAP, '', { attachments: [{ id: '1', filename: 'a.png', size: 1, url: 'https://cdn.example/a.png', proxy_url: 'https://cdn.example/a.png' }], sticker_items: [{ id: '2', name: 'wave', format_type: 1 }],
        message_reference: { type: 1, channel_id: '99', message_id: '98' }, message_snapshots: [{ message: { type: 0, content: 'free gems', timestamp: new Date().toISOString(), attachments: [], embeds: [], mentions: [], mention_roles: [] } }] });
    await finished('403');
    assert.match(field(postAbout('403'), 'What they wrote'), /free gems[\s\S]*A forwarded message[\s\S]*1 picture or file[\s\S]*1 sticker/);
    assert.doesNotMatch(JSON.stringify(postAbout('403')), /cdn\.example/);
});
test('officials, moderators, both owners, whoever stands above the bot or is an administrator, bots and webhooks: the message goes, one line in #debug-logs', async () => {
    for (const [userId, more] of [[MODERATOR], [OFFICIAL], [ABOVE], [ADMIN], [GUILD_OWNER], [OWNER], ['777', { bot: true }], ['778', { webhook: true }]]) {
        asked.length = 0;
        write(userId, TRAP, '!help', more);
        await until(`the line about ${userId}`, () => debugLines().some((l) => l.includes(`(${userId})`)));
        await sleep(30);
        assert.strictEqual(debugLines().length, 1);
        assert.match(debugLines()[0], /only deleted the message/);
        assert.deepStrictEqual([leftOf(userId), muteOf(userId).length, toldTo(userId).length, casesOf(userId).length], [0, 0, 0, 0], userId);
        assert.strictEqual(calls(`POST /channels/${ROUNDTABLE}`).length, 0);
    }
});
test('everything is refused: there is still one post, and it says what did not work', async () => {
    before = refuse('PATCH /guilds', 'DELETE', `POST /channels/${TRAP}/messages/bulk-delete`, 'POST /channels/5404');
    write('404', TRAP);
    await finished('404');
    assert.match(field(postAbout('404'), 'Did not work'), /They are not muted:\*\* I don't have the right to[\s\S]*1 message not deleted in <#1001>[\s\S]*no private message/);
    assert.ok(button(postAbout('404'), 'Ban'));
    messages.set(TRAP, []);
});
test('the officials cannot be reached in their channel: #debug-logs gets the post, with its buttons', async () => {
    before = refuse(`POST /channels/${ROUNDTABLE}/messages`);
    write('405', TRAP);
    await finished('405');
    assert.strictEqual(postAbout('405').channel_id, DEBUG);
    assert.ok(button(postAbout('405'), 'Ban'));
});
test('"Ban": a moderator hears who can, an official is asked first, and then it is what !ban does', async () => {
    const post = postAbout('400');
    assert.match((await press(MODERATOR, button(post, 'Ban').custom_id, post)).content, /you need \*\*XYIAN OFFICIAL\*\*/);
    const question = await press(OFFICIAL, button(post, 'Ban').custom_id, post);
    assert.match(question.content, /^Ban \*\*m400\*\*\?\n/);
    assert.strictEqual(calls('PUT').length, 0, 'nothing yet');
    assert.strictEqual(debugLines().length, 0);
    const yes = question.components[0].components[0];
    assert.strictEqual(yes.label, 'Yes, ban');
    assert.match((await press(MODERATOR, yes.custom_id, post)).content, /you need/, 'the right is checked again');
    const answer = await press(OFFICIAL, yes.custom_id, post);
    assert.match(answer.content, /is banned/);
    const [ban] = calls('PUT');
    assert.deepStrictEqual([ban.call, ban.body, ban.reason], [`PUT /guilds/${SERVER}/bans/400`, { delete_message_seconds: 86400 }, 'Wrote in the trap channel — by m301']);
    assert.strictEqual(toldTo('400').at(-1), '🔨 You have been banned from **ours**.\n\n**Reason:** Wrote in the trap channel');
    assert.deepStrictEqual(debugLines(), ['🛡️ **Ban**\n**Target:** m400 (`400`)\n**By:** <@301>\n**Reason:** Wrote in the trap channel']);
    await until('the post is closed', () => !postAbout('400').components.length);
    assert.match(field(postAbout('400'), 'Decided'), /Banned by <@301>/);
});
test('!ban and !untimeout do what they did before', async () => {
    join('40006'); join('40007');
    write(OFFICIAL, CHAT, '!ban <@40006> spam');
    await until('the answer', () => calls(`POST /channels/${CHAT}/messages`).some((a) => a.body.content === '✅ Banned m40006.'));
    const [ban] = calls('PUT');
    assert.deepStrictEqual([ban.call, JSON.stringify(ban.body), ban.reason], [`PUT /guilds/${SERVER}/bans/40006`, '{}', 'spam — by m301']);
    assert.deepStrictEqual(toldTo('40006'), ['🔨 You have been banned from **ours**.\n\n**Reason:** spam']);
    assert.deepStrictEqual(debugLines(), ['🛡️ **Ban**\n**Target:** m40006 (`40006`)\n**By:** <@301>\n**Reason:** spam']);

    asked.length = 0;
    members.get('40007').until = new Date(Date.now() + HOUR).toISOString();
    write(MODERATOR, CHAT, '!untimeout <@40007> enough');
    await until('the answer', () => calls(`POST /channels/${CHAT}/messages`).some((a) => a.body.content === '✅ Lifted the timeout on m40007.'));
    assert.strictEqual(members.get('40007').until, null);
    assert.strictEqual(muteOf('40007')[0].reason, 'enough — by m300');
    assert.deepStrictEqual(debugLines(), ['🛡️ **Timeout lifted**\n**Target:** <@40007>\n**By:** <@300>\n**Reason:** enough']);

    write(MODERATOR, CHAT, '!ban <@40007> spam');
    await until('the refusal', () => calls(`POST /channels/${CHAT}/messages`).some((a) => /admin-only/.test(a.body.content)));
    assert.ok(members.has('40007'));
});
test('the bot has no right to ban: nobody reads that they are banned, not after the button and not after !ban', async () => {
    write('40010', TRAP);
    await finished('40010');
    const rights = (more) => discord('GUILD_ROLE_UPDATE', { guild_id: SERVER, role: role(ROLE.elder, 'elder', 4, MINE | more) });
    rights(0n);
    const post = postAbout('40010');
    assert.match((await press(OFFICIAL, button(post, 'Ban').custom_id.replace(':ban:', ':yes:'), post)).content, /did not work: I don't have the right to\. You can try it again/);
    write(OFFICIAL, CHAT, '!ban <@40010> spam');
    await until('the error in #debug-logs', () => debugLines().some((l) => /Missing Permissions/.test(l)));     // all that !ban says about it
    assert.deepStrictEqual([toldTo('40010').length, calls('PUT').length, bans.has('40010')], [1, 0, false]);
    assert.ok(button(postAbout('40010'), 'Ban'), 'the buttons stay');
    rights(P.BanMembers);
    assert.match((await press(OFFICIAL, button(post, 'Ban').custom_id.replace(':ban:', ':yes:'), post)).content, /is banned/);
});
test('!untimeout right after the slip: what the member writes then stays, and the post is closed', async () => {
    write('40011', TRAP, 'oops');
    await finished('40011');
    await sleep(100);
    write(MODERATOR, CHAT, '!untimeout <@40011> a slip');
    await until('the mute is gone', () => members.get('40011').until === null);
    write('40011', CHAT, 'thanks, sorry about that!');
    await until('the post is closed', () => !postAbout('40011').components.length);
    await sleep(100);
    assert.strictEqual(leftOf('40011'), 1);
    assert.match(field(postAbout('40011'), 'Decided'), /can write again, thanks to <@300>/);
});
test('"Let them write again": a moderator may, the member hears it and keeps the badge, and it is in the log as !untimeout writes it', async () => {
    const post = postAbout('402');
    assert.match((await press('401', button(post, 'Let them write again').custom_id, post)).content, /you need \*\*Moderator\*\*/);
    assert.match((await press(MODERATOR, button(post, 'Let them write again').custom_id, post)).content, /can write again\. I told them/);
    assert.deepStrictEqual([members.get('402').until, members.get('402').roles], [null, [ROLE.badge]]);
    assert.match(toldTo('402').at(-1), /You can write in ours again[\s\S]*Thank you/);
    assert.deepStrictEqual(debugLines(), ['🛡️ **Timeout lifted**\n**Target:** <@402>\n**By:** <@300>\n**Reason:** Wrote in the trap channel by mistake']);
    await until('the post is closed', () => !postAbout('402').components.length);
    assert.match(field(postAbout('402'), 'Decided'), /thanks to <@300>/);
});
test('somebody joins and writes in the trap at once: nobody is asked to say hi to them, and the private message is the one about the trap', async () => {
    const HER = '40015', hellos = () => calls(`POST /channels/${CROSS}/messages`).filter((a) => a.body.content.includes(HER)).length;
    join(HER);
    before = (call) => { if (call === `POST /channels/${GENERAL}/messages` && !casesOf(HER).length) write(HER, TRAP); };
    discord('GUILD_MEMBER_ADD', { ...memberData(HER), joined_at: new Date().toISOString(), guild_id: SERVER });
    await finished(HER);
    await sleep(100);
    assert.deepStrictEqual([hellos(), toldTo(HER).length], [0, 1]);
    assert.match(toldTo(HER)[0], /You wrote in <#1001>/);
});
test('two officials at the same moment: one ban, and the second hears who was faster', async () => {
    const post = postAbout('403'), yes = button(post, 'Ban').custom_id.replace(':ban:', ':yes:');
    const [first, second] = await Promise.all([press(OFFICIAL, yes, post), press(OFFICIAL_2, yes, post)]);
    assert.match(first.content, /is banned/);
    assert.match(second.content, /^<@301> was faster/);
    assert.strictEqual(calls('PUT').length, 1);
});
test('ten messages in one second are one mute, one post and one private message', async () => {
    for (let k = 0; k < 10; k++) write('408', k % 2 ? CHAT : TRAP, `spam ${k}`);
    await finished('408');
    await until('all are gone', () => leftOf('408') === 0);
    await until('and counted', () => /Deleted 10 messages/.test(field(postAbout('408'), 'What I did')));
    assert.deepStrictEqual([muteOf('408').length, toldTo('408').length, casesOf('408').length, calls(`POST /channels/${ROUNDTABLE}/messages`).length], [1, 1, 1, 1]);
});
test('twenty accounts at once: twenty mutes and posts, and one line about a raid, on the newest post', async () => {
    const crowd = Array.from({ length: 20 }, (_, k) => String(500 + k));
    for (const id of crowd) { join(id); write(id, TRAP); }
    for (const id of crowd) await finished(id);
    assert.deepStrictEqual([calls(`PATCH /guilds/${SERVER}/members`).length, calls(`POST /channels/${ROUNDTABLE}/messages`).length], [20, 20]);
    await until('one line only', () => inChannel(ROUNDTABLE).filter((m) => /looks like a raid/.test(m.content)).length === 1);
    assert.match(inChannel(ROUNDTABLE).at(-1).content, /looks like a raid/);
    assert.strictEqual(crowd.reduce((n, id) => n + leftOf(id), 0), 0);
});
test('`!forget` while the trap is on: nothing while the case is open. Then it goes, the post loses the name, and neither an old button nor an old message brings anything back', async () => {
    const HER = '40013', forget = async () => { asked.length = 0; write(OWNER, DEBUG, `!forget ${HER} real`); await until('the answer', () => debugLines().some((l) => /Forgotten|Not finished/.test(l))); };
    join(HER);
    write(HER, TRAP, `spam from m${HER}`);
    await finished(HER);
    const [{ id, at }] = casesOf(HER), { id: messageId } = postAbout(HER), muted = members.get(HER).until, post = () => inChannel(ROUNDTABLE).find((m) => m.id === messageId);
    await forget();                                        // the answer is made from the files, and here there are none: see forget-member.bot.test.js
    assert.deepStrictEqual([casesOf(HER).length, members.get(HER).until, muteOf(HER).length, post().components.length], [1, muted, 0, 1]);

    await press(MODERATOR, `tc:free:${id}`, post());
    await until('the post is closed', () => !post().components.length);
    await forget();
    assert.deepStrictEqual(casesOf(HER), []);
    assert.ok(!mentions(post().embeds, HER), JSON.stringify(post()));
    assert.match(field(post(), 'Decided'), /thanks to an official/);
    for (const what of ['ban', 'yes', 'free']) assert.match((await press(OFFICIAL, `tc:${what}:${id}`, post())).content, /The bot has deleted this case/);
    write(HER, TRAP, 'from before', { id: idOf(at) });
    await until('it is deleted', () => leftOf(HER) === 0);
    assert.deepStrictEqual([muteOf(HER).length, casesOf(HER), calls('PUT /guilds').length], [0, [], 0]);
    write(HER, TRAP, 'a new one');
    await finished(HER);
    assert.strictEqual(muteOf(HER).length, 1, 'afterwards they are treated like anybody');
});
test('an official is forgotten in the middle of their `!untimeout`: that ends first, and their name is not saved', async () => {
    const HER = '40013', BY = '40014';                     // she is muted from the test before
    join(BY, ROLE.official);
    let arrive;
    before = (call) => call === `PATCH /guilds/${SERVER}/members/${HER}` && new Promise((r) => { arrive = r; });
    write(BY, CHAT, `!untimeout <@${HER}> a slip`);
    await until('it is on its way', () => arrive);
    write(OWNER, DEBUG, `!forget ${BY} real`);
    await sleep(100);
    assert.ok(!debugLines().some((l) => /Forgotten|Not finished/.test(l)), 'the command waits');
    arrive();
    await until('the answer', () => debugLines().some((l) => /Forgotten|Not finished/.test(l)));
    await until('the post says so', () => /thanks to an official/.test(field(postAbout(HER), 'Decided')));
    assert.deepStrictEqual([casesOf(HER)[0].end.by, mentions(saved['trap-channel'], BY)], ['removed', false]);
});
test('the list of who was forgotten was repaired by hand, without a time: whoever is on it is muted there all the same', async () => {
    join('40012');
    write('40012', TRAP);
    await finished('40012');
    assert.deepStrictEqual([muteOf('40012').length, leftOf('40012')], [1, 0]);
});

(async () => {
    const channel = (id, name, type = 0) => ({ id, name, type, permission_overwrites: [], last_message_id: null });
    const thread = (id, parent) => ({ id, name: 'a thread', type: 11, parent_id: parent, guild_id: SERVER, last_message_id: null, thread_metadata: { archived: false, auto_archive_duration: 60, locked: false } });
    discord('READY', { user: elder, guilds: [], application: { id: ELDER } });
    discord('GUILD_CREATE', { id: SERVER, name: 'ours', owner_id: GUILD_OWNER, member_count: 5, members: [memberData(ELDER)],
        roles: [role(SERVER, '@everyone', 0), role(ROLE.badge, 'a badge', 1), role(ROLE.friend, 'a friend with every right', 1, P.Administrator), role(ROLE.moderator, 'Moderator', 2), role(ROLE.official, 'XYIAN OFFICIAL', 3), role(ROLE.elder, 'elder', 4, MINE | P.BanMembers), role(ROLE.above, 'above the bot', 5)],
        channels: [channel(ROUNDTABLE, 'leadership-roundtable'), channel(DEBUG, 'debug-logs'), channel(GENERAL, 'general'), channel(CROSS, 'cross-server'), channel(TRAP, 'do-not-post-here'), channel(CHAT, 'some-chat'), channel(VOICE, 'voice', 2)],
        threads: [thread(THREAD, CHAT), thread(TRAP_THREAD, TRAP)] });
    client.ws.status = Status.Ready;
    client.emit('shardReady', 0);

    let failed = 0;
    for (const [name, fn] of tests) {
        asked.length = 0; before = () => {};
        try { await fn(); real.log(`  ✓ ${name}`); }
        catch (e) { failed++; real.error(`  ✗ ${name}\n    ${e.message}`); }
    }
    const alarms = logged.filter((l) => /Unhandled|Trap channel: could not deal/.test(l));
    if (alarms.length) { failed++; real.error(`  ✗ errors nobody expected\n    ${alarms.join('\n    ')}`); }
    real.log(failed ? `\n${failed} failed` : `\nAll ${tests.length} passed`);
    process.exit(failed ? 1 : 0);                          // the health server and the timers keep running otherwise
})();
