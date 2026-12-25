'use strict';

// New members and AI access in the REAL bot.js, from Discord's packet to what is sent. Run:
//   node xyian-bot-project/test/newcomers.bot.test.js
//
// As in welcome-verification.bot.test.js: the client is the one bot.js builds, discord() hands it a
// packet the way Discord does, and client.rest.request answers what it asks. Nothing touches data/.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const { Client, Status, DiscordAPIError } = require('discord.js');
const stateStore = require('../lib/state-store');
const intake = require('../lib/arch-ai-intake');
const { hello } = require('../lib/welcome');

const SERVER = '10', ELDER = '900', ADDICT = '20', AI = '21';
const GENERAL = '1419944149410648115', CROSS = '1425322796820725760', DEBUG = '1424329611969433703', ARCH_AI = '1424322391160393790', DISCUSSION = '1424785709914521701';
const TRACKED = 'reaction-role-messages', HOUR = 3600e3;

const saved = { [TRACKED]: Array.from({ length: 500 }, (_, i) => String(5000 + i)) };          // as full as it gets
stateStore.loadState = (name, defaults) => (name in saved ? JSON.parse(JSON.stringify(saved[name])) : defaults);
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const real = {}; for (const k of ['log', 'warn', 'error']) { real[k] = console[k]; console[k] = () => {}; }
require('../lib/home-server').id = SERVER;                 // the server these tests play in
require('../bot.js');
const logged = [];
for (const k of ['log', 'warn', 'error']) console[k] = (...args) => { logged.push(args.join(' ')); };

// ── Discord's half ──────────────────────────────────────────────────────────

const chatOf = (userId) => `5${userId}`;                   // the private chat with somebody
const asked = [], messages = {}, roles = {};
let nextId = 2000, first = () => {};
const elder = { id: ELDER, username: 'elder', bot: true };
const memberData = (id) => ({ user: { id, username: `m${id}`, discriminator: '0' }, roles: roles[id] || [], joined_at: new Date().toISOString() });
client.rest.request = async ({ method, fullRoute, body }) => {
    const call = `${method} ${decodeURIComponent(fullRoute)}`;
    asked.push({ call, body });
    await first(call, body);
    if (call === 'POST /users/@me/channels') return { id: chatOf(body.recipient_id), type: 1, last_message_id: null, recipients: [{ id: body.recipient_id, username: `m${body.recipient_id}` }] };
    const [, memberId, role] = call.match(/\/members\/(\d+)(?:\/roles\/(\d+))?$/) || [];
    if (memberId && method === 'PUT') { (roles[memberId] ??= []).push(role); return undefined; }
    if (memberId) return memberData(memberId);
    const [, channelId, messageId] = call.match(/^\w+ \/channels\/(\d+)\/messages(?:\/(\d+))?/);
    if (method === 'POST') { const m = { id: String(nextId++), channel_id: channelId, type: 0, content: '', author: elder, ...JSON.parse(JSON.stringify(body)) }; messages[m.id] = m; return m; }
    if (method === 'GET') return messages[messageId] || { id: messageId, channel_id: channelId, type: 0, author: { id: '77', username: 'm77' }, content: 'my best run', embeds: [] };
    return undefined;                                      // PUT, a reaction
};
const sentTo = (channelId) => asked.filter((a) => a.call === `POST /channels/${channelId}/messages`).map((a) => a.body);
const words = (body) => body.content || body.embeds[0].description;
const gotRole = (userId, role) => asked.filter((a) => a.call === `PUT /guilds/${SERVER}/members/${userId}/roles/${role}`).length;
const robotUnder = (channelId, id) => asked.some((a) => a.call === `PUT /channels/${channelId}/messages/${id}/reactions/🤖/@me`);

const shard = { id: 0, status: Status.Ready, checkReady() {} };
/** A packet as Discord sends it, and as long as the bot needs to deal with it. */
async function discord(t, d) {
    client.ws.handlePacket({ op: 0, t, d }, shard);
    await new Promise((r) => setTimeout(r, 25));
}
const joins = (id, user = {}) => discord('GUILD_MEMBER_ADD', { guild_id: SERVER, ...memberData(id), user: { ...memberData(id).user, ...user } });
const says = (id, content, { channelId = CROSS, type = 0, ...more } = {}) => discord('MESSAGE_CREATE', { id: String(nextId++), channel_id: channelId, guild_id: SERVER, type, content, author: { id, username: `m${id}` }, member: { roles: roles[id] || [] },
    timestamp: new Date().toISOString(), attachments: [], embeds: [], mentions: [], mention_roles: [], ...more });
const taps = (userId, messageId, channelId) => discord('MESSAGE_REACTION_ADD', { user_id: userId, channel_id: channelId, message_id: messageId, guild_id: SERVER, emoji: { id: null, name: '🤖' }, type: 0, burst: false, member: { user: { id: userId, username: `m${userId}` }, roles: roles[userId] || [] } });
const newestIn = (channelId) => Object.values(messages).filter((m) => m.channel_id === channelId).at(-1);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ── Joining ─────────────────────────────────────────────────────────────────

test('a new member: the role, the post with the 🤖, the line in #cross-server, the private message with a link to the post', async () => {
    await joins('31');
    assert.strictEqual(gotRole('31', ADDICT), 1);
    const [post, ...more] = sentTo(GENERAL);
    assert.strictEqual(more.length, 0);
    assert.match(post.embeds[0].description, /<@31>/);
    assert.deepStrictEqual(post.components, [require('../lib/menu').welcomeRow()], 'the button that opens the menu');
    assert.ok(sentTo(chatOf('31')).every((b) => !b.components?.length), 'and none in the private message');
    const { id } = newestIn(GENERAL);
    assert.ok(robotUnder(GENERAL, id) && saved[TRACKED].includes(id));
    assert.deepStrictEqual(sentTo(CROSS).map((b) => [b.content, b.allowed_mentions]), [[hello('31'), { users: ['31'] }]]);
    assert.ok(words(sentTo(chatOf('31'))[0]).includes(`(https://discord.com/channels/${SERVER}/${GENERAL}/${id})`));
    assert.ok(saved['welcome-dm-messages'].some(([, info]) => info.userId === '31'), 'the ⚔️ under it works');
    assert.match(sentTo(DEBUG).map(words).join('\n'), /Welcome #general\*\* — <@31> \(m31\) — msg `\d+`$/m);
    assert.deepStrictEqual(Object.keys(saved.newcomers.people['31']), ['at']);
});
test('a tap on the 🤖 under the post gives the AI role, and the private message about it says thank you', async () => {
    const { id } = newestIn(GENERAL);
    await taps('31', id, GENERAL);
    assert.strictEqual(gotRole('31', AI), 1);
    assert.deepStrictEqual(sentTo(chatOf('31')).map(words), [intake.accessGivenDm('AI Enabled')]);
    assert.match(sentTo(DEBUG).map(words).join(), /AI access given/);
    asked.length = 0;
    await taps('31', id, GENERAL);
    assert.deepStrictEqual([gotRole('31', AI), sentTo(DEBUG).length], [0, 0], 'a second tap changes nothing');
});
test('the message Discord writes when somebody joins is not theirs; the first one they write is', async () => {
    await says('31', '', { channelId: GENERAL, type: 7 });
    assert.ok(!saved.newcomers.people['31'].wrote);
    await says('31', 'hi all, 12M and Thor');
    assert.strictEqual(saved.newcomers.people['31'].wrote, true);
});
test('the post got through but the answer was lost: nobody is told it failed, and the 🤖 a member adds there works at once', async () => {
    first = (call, body) => {
        if (call !== `POST /channels/${GENERAL}/messages`) return;
        messages['7100'] = { id: '7100', channel_id: GENERAL, type: 0, content: '', author: elder, embeds: JSON.parse(JSON.stringify(body.embeds)), components: JSON.parse(JSON.stringify(body.components)) };
        throw new DOMException('This operation was aborted', 'AbortError');
    };
    await joins('33');
    assert.deepStrictEqual(saved.newcomers.people['33'].todo, ['general'], 'tried again within the hour');
    assert.doesNotMatch(sentTo(DEBUG).map(words).join(), /failed/);
    assert.ok(logged.some((l) => /step "general" for m33 \(tried again within the hour\)/.test(l)));
    await taps('33', '7100', GENERAL);
    assert.strictEqual(gotRole('33', AI), 1);
});
test('no answer in time for the private message is not a member who takes none', async () => {
    first = (call) => { if (call === `POST /channels/${chatOf('34')}/messages`) throw new DOMException('This operation was aborted', 'AbortError'); };
    await joins('34');
    assert.deepStrictEqual(saved.newcomers.people['34'].todo, ['dm']);
});
test('somebody who joined and left at once: no post, no ping, no line', async () => {
    first = (call) => { if (call.includes(`/members/35/roles/${ADDICT}`)) throw new DiscordAPIError({ message: 'Unknown Member', code: 10007 }, 10007, 404, 'PUT', '', {}); };
    await joins('35');
    assert.deepStrictEqual([GENERAL, CROSS, DEBUG, chatOf('35')].flatMap(sentTo), []);
    assert.ok('35' in saved.newcomers.people, 'they count as joined');
});
test('Discord refuses the post: one line with the reason, and not tried again', async () => {
    first = (call) => { if (call === `POST /channels/${GENERAL}/messages`) throw new DiscordAPIError({ message: 'Missing Access', code: 50001 }, 50001, 403, 'POST', '', {}); };
    await joins('36');
    assert.match(sentTo(DEBUG).map(words).join(), /Welcome #general failed\*\* — no welcome there for <@36> \(m36\): Missing Access/);
    assert.deepStrictEqual(Object.keys(saved.newcomers.people['36']), ['at']);
});
test('a bot that joins gets nothing', async () => {
    await joins('32', { bot: true });
    assert.deepStrictEqual(asked, []);
    assert.ok(!('32' in saved.newcomers.people));
});

// ── AI access on the spot ───────────────────────────────────────────────────

test('no access in #arch-ai: the notice with a 🤖 under it, and one tap gives the role', async () => {
    await says('41', 'which rune first?', { channelId: ARCH_AI });
    const [notice, ...more] = sentTo(ARCH_AI);
    assert.strictEqual(more.length, 0);
    assert.strictEqual(words(notice), intake.accessGateText({ emoji: '🤖', roleName: 'AI Enabled' }));
    const { id } = newestIn(ARCH_AI);
    assert.ok(robotUnder(ARCH_AI, id) && saved[TRACKED].includes(id), 'and it goes on working after a restart');
    await taps('41', id, ARCH_AI);
    assert.strictEqual(gotRole('41', AI), 1);
});
test('the notice still comes once in 24 hours', async () => {
    await says('42', 'which rune first?', { channelId: ARCH_AI });
    await says('42', 'hello?', { channelId: ARCH_AI });
    assert.strictEqual(sentTo(ARCH_AI).length, 1);
    assert.ok(Date.now() - saved['access-notices']['42'] < HOUR);
});
test('the 🤖 could not be put there: the notice counts all the same, and one the member adds works', async () => {
    first = (call) => { if (call.includes('/reactions/🤖')) throw new Error('Missing Permissions'); };
    await says('43', 'which rune first?', { channelId: ARCH_AI });
    assert.ok(saved['access-notices']['43']);
    assert.ok(logged.some((l) => /No 🤖 under the AI access notice/.test(l)));
    await taps('43', newestIn(ARCH_AI).id, ARCH_AI);
    assert.strictEqual(gotRole('43', AI), 1);
});
test('the bot stopped before it saved the id of a notice: a tap still works, on any other message it does not', async () => {
    messages['7001'] = { id: '7001', channel_id: ARCH_AI, type: 0, content: '', author: elder, embeds: [{ description: intake.accessGateText({ emoji: '🤖', roleName: 'AI Enabled' }) }] };
    messages['7002'] = { ...messages['7001'], id: '7002', author: { id: '77', username: 'm77' } };
    await taps('44', '7002', ARCH_AI);
    await taps('44', '7003', CROSS);
    assert.strictEqual(gotRole('44', AI), 0);
    await taps('44', '7001', ARCH_AI);
    assert.strictEqual(gotRole('44', AI), 1);
});
test('!suggest without access brings the same notice, with the 🤖', async () => {
    await says('45', '!suggest armor comes after the oracle weapon');
    assert.match(words(sentTo(CROSS)[0]), /needs the AI Enabled role/);
    assert.ok(robotUnder(CROSS, newestIn(CROSS).id));
});
test('a typed 🤖 in #community-ai-discussion gives the role, with a short answer that pings nobody', async () => {
    await says('46', '🤖', { channelId: DISCUSSION });
    assert.strictEqual(gotRole('46', AI), 1);
    const [answer, ...more] = sentTo(DISCUSSION);
    assert.strictEqual(more.length, 0);
    assert.strictEqual(answer.content, intake.robotAnswer('given', 'AI Enabled'));
    assert.deepStrictEqual(answer.allowed_mentions, { parse: [], replied_user: false });
});
test('no answer for somebody who has it, for one that is an answer to another member, with words around it, or in another channel', async () => {
    roles['47'] = [AI];
    await says('47', '🤖', { channelId: DISCUSSION });
    const ben = { id: '77', username: 'm77' };
    await says('48', '🤖', { channelId: DISCUSSION, type: 19, mentions: [ben], message_reference: { message_id: '7200', channel_id: DISCUSSION, guild_id: SERVER },
        referenced_message: { id: '7200', channel_id: DISCUSSION, type: 0, content: 'look at this', author: ben, attachments: [], embeds: [], mentions: [], mention_roles: [], timestamp: new Date().toISOString() } });
    await says('48', 'the 🤖 is great', { channelId: DISCUSSION });
    await says('48', '🤖', { channelId: CROSS });
    await says('47', '🤖', { channelId: ARCH_AI });
    assert.deepStrictEqual(asked, []);
});
test('typed in #arch-ai by somebody without access: the role instead of the notice', async () => {
    await says('49', '🤖', { channelId: ARCH_AI });
    assert.strictEqual(gotRole('49', AI), 1);
    assert.deepStrictEqual(sentTo(ARCH_AI).map(words), [intake.robotAnswer('given', 'AI Enabled')]);
});
test('Discord does not let the bot give the role: the member hears whom to ask', async () => {
    first = (call) => { if (call.includes(`/roles/${AI}`)) throw new Error('Missing Permissions'); };
    await says('50', '🤖', { channelId: DISCUSSION });
    assert.deepStrictEqual(sentTo(DISCUSSION).map(words), [intake.robotAnswer('failed', 'AI Enabled')]);
    assert.ok(logged.some((l) => /❌ AI role for m50.*Missing Permissions/.test(l)));
});
test('!help names a way to get access that always works', async () => {
    await says('48', '!help');
    assert.match(JSON.stringify(sentTo(CROSS)[0].components), new RegExp(`No access\\? Type 🤖 in <#${DISCUSSION}>`));
});
test('500 newer messages with a 🤖 do not push out the pinned ones', async () => {
    assert.strictEqual(saved[TRACKED].length, 500);
    assert.ok(!saved[TRACKED].includes('5000'), 'the oldest made room');
    const pinned = require('fs').readFileSync(require('path').join(__dirname, '..', 'bot.js'), 'utf8').match(/messageIds: \[([^\]]*)\]/)[1].match(/\d{17,20}/g);
    assert.ok(pinned.length > 0);
    for (const [i, id] of pinned.entries()) {
        await taps(`6${i}`, id, DISCUSSION);
        assert.strictEqual(gotRole(`6${i}`, AI), 1, id);
    }
});

(async () => {
    const text = (id, name) => ({ id, name, type: 0, permission_overwrites: [] });
    await discord('READY', { user: elder, guilds: [], application: { id: ELDER } });
    await discord('GUILD_CREATE', { id: SERVER, name: 'ours', member_count: 5, members: [], roles: [{ id: SERVER, name: '@everyone', permissions: '0' }, { id: ADDICT, name: 'ArchAddict', permissions: '0' }, { id: AI, name: 'AI Enabled', permissions: '0' }],
        channels: [text(GENERAL, 'general'), text(CROSS, 'cross-server'), text(DEBUG, 'debug-logs'), text(ARCH_AI, 'arch-ai'), text(DISCUSSION, 'community-ai-discussion')] });
    client.ws.status = Status.Ready;

    let failed = 0;
    for (const [name, fn] of tests) {
        asked.length = 0; logged.length = 0; first = () => {};
        try { await fn(); real.log(`  ✓ ${name}`); }
        catch (e) { failed++; real.error(`  ✗ ${name}\n    ${e.message}`); }
    }
    real.log(failed ? `\n${failed} failed` : `\nAll ${tests.length} passed`);
    process.exit(failed ? 1 : 0);                          // the health server and the timers keep running otherwise
})();
