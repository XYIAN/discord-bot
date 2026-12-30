'use strict';

// Drives the REAL message handler in bot.js for #arch-ai. Run:
//   node xyian-bot-project/test/arch-ai-intake.bot.test.js
//
// lib/arch-ai-intake.js decides, and its own test covers the rules. This one
// checks that bot.js hands it the right facts and does what it says. As in
// thanks.bot.test.js the login is a no-op and nothing touches data/ or the
// network: OpenAI is a stub that records what it was asked.
process.env.OPENAI_API_KEY = 'test';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const fs = require('fs');
const { Client, Collection } = require('discord.js');
const OpenAI = require('openai');
const stateStore = require('../lib/state-store');
const { collectHistory } = require('../lib/history');

const ARCH_AI = '1424322391160393790', NOTICES = 'access-notices', HOUR = 3600e3;
const saved = {};
/** What the volume held when the bot started: one notice from an hour ago, one from two days ago. */
const onDisk = { [NOTICES]: { hourago: Date.now() - HOUR, daysago: Date.now() - 48 * HOUR } };
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };
stateStore.loadState = (name, defaults) => onDisk[name] || defaults;
fs.writeFileSync = () => {};                                                    // the AI usage file

const asked = [];                                                               // what reached the model
OpenAI.Chat.Completions.prototype.create = async ({ messages }) => {
    asked.push(messages.at(-1).content);
    return { choices: [{ message: { content: 'An answer from the model.' } }] };
};

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const quiet = {}; for (const k of ['log', 'warn']) { quiet[k] = console[k]; console[k] = () => {}; }
require('../lib/home-server').id = 'g';                 // the server these tests play in
require('../bot.js');

// ── a small Discord ─────────────────────────────────────────────────────────

const elder = { id: '900', username: 'elder', bot: true };
client.user = elder;
let referenced = null;                                   // the message a reply points at, when Discord has it
const channel = { id: ARCH_AI, name: 'arch-ai', type: 0, isThread: () => false, sendTyping: async () => {}, send: async () => ({ id: 's' }),
    messages: { fetch: async () => { if (!referenced) throw new Error('Unknown Message'); return referenced; } } };
client.channels.fetch = async () => channel;
const aiRole = { id: 'r-ai', name: 'AI Enabled' }, trusted = { id: 'r-legend', name: 'Arch Legend' };
const members = {};
function member(id, held = []) {
    const user = { id, username: `${id}_name`, bot: false, send: async () => {}, displayAvatarURL: () => 'https://example.com/a.png' };
    members[id] = { id, displayName: id, user, roles: { cache: new Collection(held.map((r) => [r.id, r])), add: async () => {} }, permissions: { has: () => false } };
    return members[id];
}
const guild = { id: 'g', channels: { cache: new Collection() }, members: { fetch: async (id) => members[id] }, roles: { cache: new Collection() } };
const image = new Collection([['a', { url: 'https://example.com/build.png', name: 'build.png', contentType: 'image/png' }]]);
let id = 1;
const delivered = [];

/** One message in #arch-ai. Returns what the model was asked and what the bot replied. */
async function say(from, text, { replied = null, mentions = [], attachments = new Collection(), replyFails = false } = {}) {
    asked.length = 0;
    const replies = [];
    const m = {
        id: String(id++), author: members[from].user, member: members[from], guild, guildId: 'g', channel, content: text,
        createdTimestamp: Date.now(), webhookId: null, system: false, partial: false, reference: replied ? { messageId: 'm0' } : null, attachments, embeds: [], reactions: { cache: new Collection() },
        mentions: { repliedUser: replied && (replied.user || replied), users: new Collection(mentions.map((u) => [u.id, u.user || u])), members: new Collection() },
        reply: async (p) => {
            if (replyFails) throw new Error('Discord said no');
            replies.push(typeof p === 'string' ? p : p.content || p.embeds[0].data.description);
            return { id: 'r', react: async () => {}, createReactionCollector: () => ({ on: () => {} }) };
        },
    };
    delivered.unshift(m);                               // newest first, as Discord pages it
    for (const fn of client.listeners('messageCreate')) await fn(m);
    return { asked: asked.slice(), replies };
}
const SILENT = { asked: [], replies: [] };
const isNotice = (r) => r.asked.length === 0 && r.replies.length === 1 && /needs the AI Enabled role/.test(r.replies[0]);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

member('ana', [aiRole]); member('ben', [aiRole]); member('leg', [aiRole, trusted]);
for (const name of ['dee', 'eve', 'fay', 'hourago', 'daysago']) member(name);

test('a plain message reaches the model, question mark or not', async () => {
    const r = await say('ana', 'best pve build for dragoon');
    assert.deepStrictEqual(r.asked, ['best pve build for dragoon']);
    assert.match(r.replies[0], /An answer from the model/);
});
test('a reply to another member does not, and nothing is said', async () => {
    assert.deepStrictEqual(await say('ana', 'Seraph is the better pick, but she needs the top skin', { replied: members.ben }), SILENT);
});
test('a reply to another member that @mentions the bot does', async () => {
    assert.strictEqual((await say('ana', '<@900> is that right?', { replied: members.ben, mentions: [members.ben, elder] })).asked.length, 1);
});
test('a reply to the bot and a reply to your own message do', async () => {
    assert.strictEqual((await say('ana', 'and for pvp?', { replied: elder })).asked.length, 1);
    assert.strictEqual((await say('ana', 'for pve I mean', { replied: members.ana })).asked.length, 1);
});
// Ben and nobody else: the rebuild at the end counts Ana's and Leg's questions, and history cannot know who was
// talking with the bot at that moment.
test('a question in a reply to another member reaches the model, with that message, while its author talks with the bot', async () => {
    assert.deepStrictEqual(await say('ben', 'So the godforge levels move with the swap?', { replied: members.ana }), SILENT, 'the bot has not answered Ben yet');
    assert.strictEqual((await say('ben', 'can I godforge a swapped set')).asked.length, 1);
    referenced = { content: 'Need 1 chaotic to unlock it, but you can forge Mythic 3s' };
    const r = await say('ben', 'So the godforge levels move with the swap?', { replied: members.ana });
    assert.deepStrictEqual(r.asked, ['Another member wrote: "Need 1 chaotic to unlock it, but you can forge Mythic 3s"\n\nMy question about that: So the godforge levels move with the swap?']);
    assert.match(r.replies[0], /An answer from the model/);
    assert.deepStrictEqual(await say('ben', 'ok, that is what I thought', { replied: members.ana }), SILENT, 'no question mark');
    referenced = null;                                  // Discord does not give us the message
    assert.deepStrictEqual((await say('ben', 'And weapon skins?', { replied: members.ana })).asked, ['And weapon skins?']);
});
test('a lone emoji and a "lol" bring nothing', async () => {
    assert.deepStrictEqual(await say('ana', '<:laugh:123456789012345678>'), SILENT);
    assert.deepStrictEqual(await say('ana', 'lol'), SILENT);
});
test('an image without words still takes the image path', async () => {
    const r = await say('leg', '', { attachments: image });
    assert.strictEqual(r.asked[0].find((part) => part.type === 'image_url').image_url.url, 'https://example.com/build.png');
    assert.match((await say('ana', '', { attachments: image })).replies[0], /currently limited to/, 'without image access: the same pointer as before');
});
test('a mistyped command in a reply is caught before the model', async () => {
    const r = await say('ana', 'armor comes last! addfact! After the oracle weapon, godforge the necklace', { replied: members.ben });
    assert.deepStrictEqual(r.asked, []);
    assert.match(r.replies[0], /Nothing was saved[\s\S]*!suggest After the oracle weapon, godforge the necklace/);
});
test('the access notice comes once for three messages, also when they arrive together', async () => {
    const first = await say('dee', 'been wondering what piercing arrow does');
    assert.ok(isNotice(first), JSON.stringify(first));
    assert.deepStrictEqual(await say('dee', 'that is outdated'), SILENT);
    const together = await Promise.all(['one thing', 'another thing', 'a third thing'].map((t) => say('eve', t)));
    assert.strictEqual(together.flatMap((r) => r.replies).length, 1);
});
test('it is on disk, so a redeploy does not start it over; old ones are dropped', async () => {
    assert.deepStrictEqual(await say('hourago', 'which rune first?'), SILENT);
    assert.ok(isNotice(await say('daysago', 'which rune first?')));
    assert.deepStrictEqual(Object.keys(saved[NOTICES]).sort(), ['daysago', 'dee', 'eve', 'hourago']);
    assert.ok(Date.now() - saved[NOTICES].daysago < HOUR, 'the new time, not the one from two days ago');
});
test('a notice that could not be sent does not count', async () => {
    await assert.rejects(say('fay', 'which rune first?', { replyFails: true }), /Discord said no/);
    assert.ok(isNotice(await say('fay', 'which rune first?')));
});
test('a rebuild over all of this counts the questions that were counted live', async () => {
    // Left out: members without the role, which history does not show, and the picture from one without image access.
    const withRole = delivered.filter((m) => ['ana', 'leg'].includes(m.author.id) && !(m.author.id === 'ana' && m.attachments.size));
    const history = { ...channel, messages: { fetch: async () => new Collection(withRole.map((m) => [m.id, m])) } };
    const { events } = await collectHistory({ members: { me: elder }, channels: { cache: new Collection([[ARCH_AI, history]]) } }, new Set([ARCH_AI]), { archAiId: ARCH_AI });
    const replayed = (who) => events.filter((e) => e.type === 'aiQuestion' && e.userId === who).length;
    const live = saved.achievements.tracks['arch-ai'].users;
    assert.deepStrictEqual([replayed('ana'), replayed('leg')], [live.ana.aiQuestions, live.leg.aiQuestions]);
    assert.ok(withRole.length > live.ana.aiQuestions + live.leg.aiQuestions, 'some of them were not questions');
});

(async () => {
    let passed = 0;
    console.log = quiet.log;
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log(`  ✓ ${name}`); }
        catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
    }
    console.log(`\n${passed}/${tests.length} passed`);
    process.exit(process.exitCode || 0);                // the health server and the timers keep running otherwise
})();
