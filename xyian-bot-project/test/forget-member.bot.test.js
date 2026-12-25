'use strict';

// The rehearsal for `!forget`: the REAL bot.js on REAL files. Run:
//   node xyian-bot-project/test/forget-member.bot.test.js
//
// The bot, its lib/ and a full made-up set of files are copied into a folder of their own
// and started there. So what is checked is what is on the disk, also after more starts and
// after the merge with seeds/. The login is a no-op, Discord is a small fake, and nothing
// reaches the network.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Client, Collection } = require('discord.js');
const { ID, ANA, BEN, CAL, SAMPLES } = require('./fixtures/forget-member');
const { markOf } = require('../lib/forget-member');
const { NAMELESS } = require('../lib/contributions');

const HOME = path.join(__dirname, '..'), OWNER = ID(8), BOT = ID(7), STRANGER = ID(6), GONE = ID(5);
Object.assign(process.env, { OPENAI_API_KEY: 'test', DISCORD_TOKEN: 'test', OWNER_ID: OWNER, PORT: '0', CONTRIBUTORS: `c1=${ANA}:ana_name, c2=${BEN}:ben_name` });
for (const name of ['https', 'http']) { const mod = require(name); mod.request = mod.get = () => { throw new Error(`${name} request in a test`); }; }
global.fetch = async () => { throw new Error('fetch in a test'); };

// No question leaves the test: the AI answers from here.
const { Completions } = require('openai').Chat;
let asked = [];
Completions.prototype.create = async ({ messages }) => (asked = messages.map((m) => m.content)) && ({ choices: [{ message: { content: 'Runes are the best ones, of course.' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });

// ── a folder of its own ─────────────────────────────────────────────────────

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'forget-')));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const at = (...p) => path.join(root, 'bot', ...p);
for (const dir of ['data', 'seeds']) fs.mkdirSync(at(dir), { recursive: true });
for (const item of ['bot.js', 'CHANGELOG.md', 'lib', 'assets']) fs.cpSync(path.join(HOME, item), at(item), { recursive: true });
// The trap channel is switched off here: this small Discord has no such channel, and no muted members. With the
// trap on, test/trap-channel.test.js has somebody who is forgotten in every state of a case.
const withTrap = fs.readFileSync(at('bot.js'), 'utf8'), noTrap = withTrap.replace(/^( +trap: )'\d{17,20}',/m, '$1null,');
assert.match(noTrap, /^ +trap: null,/m, 'the trap channel has to be off in this copy');
fs.writeFileSync(at('bot.js'), noTrap);
fs.symlinkSync(path.join(require.resolve('discord.js'), '..', '..', '..'), path.join(root, 'node_modules'));
process.chdir(root);                                                 // so that no .env is read

const write = (name, value) => fs.writeFileSync(at('data', `${name}.json`), JSON.stringify(value, null, 2));
const raw = (name) => fs.readFileSync(at('data', `${name}.json`), 'utf8');
const file = (name) => JSON.parse(raw(name));
const now = new Date(), lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15)).toISOString().slice(0, 7);
const samples = SAMPLES(now.getTime()), HOUR = 3600e3;
samples['monthly-award'].months = { [lastMonth]: { userId: ANA, username: 'ana_name', posts: 21, at: 'a' }, '2026-01': { userId: BEN, username: 'ben_name', posts: 30, at: 'b' } };
samples['picture-vote'].quiet = [ANA];
samples.newcomers.people[CAL].wrote = true;                           // he types a command below
samples.quiz.news = [];                                               // the start would announce it before anybody is forgotten
samples.quiz.players[ANA].rounds = 4; samples.quiz.players[ANA].perfect = samples.quiz.players[BEN].perfect = 0;      // the same: no badge yet
delete samples.achievements;                                         // comes from the history below, with a rebuild
for (const [name, value] of Object.entries(samples)) write(name, value);
for (const [name, value] of Object.entries({ 'sync-report-state': { ledgerMark: null, lastWeeklyReportAt: now.toISOString() }, 'schedule-state': { lastRecruitmentPostedAt: now.toISOString() }, usage: {}, 'rotating-posts': {}, 'hero-vote': {}, 'lane-reminder': { enabledAt: null, posts: { '1424147322811580518': { lock: Date.parse('2027-01-01T12:00:00Z'), triedAt: 1, messageId: '702', old: [] } } }, 'ai-switch': { on: true, by: 'XYIAN' }, 'reaction-role-messages': ['701'] })) write(name, value);
/** An open poll, that nobody's deletion and no start may touch. */
const GAME_NIGHT = { on: true, real: { id: 'g1', preview: false, guildId: 'g', channelId: '5', evenings: [1, 2, 3], hours: 72, startedAt: 1, triedAt: 1, messageId: '66', closesAt: 9e15 }, preview: null };
write('game-night', GAME_NIGHT);
fs.writeFileSync(at('data', 'suggestions.before-restore-1.json'), JSON.stringify([{ id: 1, by: 'ana_name', text: 'x' }]));
fs.mkdirSync(at('data', 'knowledge-fragments'));
// What the public code has: one contribution and one fact of hers that the volume lacks, so the next start brings them.
const seed = [{ id: 1, text: 'accepted one', contributor: 'c1', at: '2026-03-01T00:00:00.000Z', status: 'approved' }, { id: 70, text: 'only in the public code', contributor: 'c1', at: '2026-03-09T00:00:00.000Z', status: 'approved' }, { id: 4, text: 'one of ben', contributor: 'c2', at: '2026-03-04T00:00:00.000Z', status: 'approved' }];
fs.writeFileSync(at('seeds', 'suggestions.json'), JSON.stringify(seed));
fs.writeFileSync(at('seeds', 'knowledge.json'), JSON.stringify({ custom_facts: [{ text: 'accepted one', added_by: 'ana_name', added_at: '2026-03-01' }] }));

// ── a small Discord ─────────────────────────────────────────────────────────

const DEBUG = '1424329611969433703', TALK = '1419944149410648115', LAB = '1600000000000000001', ARCH_AI = '1424322391160393790', GENERAL = '1600000000000000002';
const sent = [], edited = [], removed = [], said = [], looked = [];
let failEdits = false;
const payload = (p) => (typeof p === 'string' ? { content: p } : p);
const channelNamed = (id, name) => ({
    id, name, type: 0, guildId: 'g', guild: { id: 'g' }, isTextBased: () => true, isThread: () => false, sendTyping: async () => {}, permissionsFor: () => null,
    send: async (p) => { sent.push({ to: id, ...payload(p) }); return { id: 'sent', channelId: id, guildId: 'g', react: async () => {} }; },
    messages: { fetch: async ({ before, message: one } = {}) => (one ? { embeds: [{ toJSON: () => trapEmbed(one) }] } : id === TALK && !before ? history() : new Collection()), edit: async (mid, p) => { if (failEdits) throw Object.assign(new Error('503'), { status: 503 }); edited.push({ id: mid, ...payload(p) }); return { id: mid }; }, delete: async (mid) => { removed.push(mid); } },
});
/** The posts about the trap channel in the made-up files. */
const trapEmbed = (id) => {
    const [who, by] = { 95: [ANA, CAL], 96: [CAL, ANA], 98: [ANA] }[id];
    return { type: 'rich', title: '🪤 Somebody wrote in the trap channel', description: `**${members[who].user.username}** · <@${who}>`, fields: [{ name: 'What they wrote', value: `words of ${members[who].user.username}` }, { name: 'What I did', value: '🔇 Muted' }, ...(by ? [{ name: 'Decided', value: `✅ They can write again, thanks to <@${by}>.` }] : [])] };
};
const channels = new Collection([[DEBUG, 'debug-logs'], [TALK, 'cross-talk'], [LAB, 'bot-lab'], [ARCH_AI, 'arch-ai'], [GENERAL, 'general']].map(([id, name]) => [id, channelNamed(id, name)]));
const START = Date.parse('2026-11-02T10:00:00Z');
const TIERS = ['AI Enabled', 'Arch Scholar', 'Arch Sage', 'Arch Tactician', 'Arch Mentor', 'Member of the Month', 'XYIAN Guild Verified', 'XYIAN OFFICIAL'];
const roles = new Collection(TIERS.map((name) => [name, { id: name, name }]));
const members = {};
const servers = {};
/** Her row in newcomers.json says the same. */
const joined = { [ANA]: samples.newcomers.people[ANA].at };
function member(id, username, held, bot = false) {
    const guild = servers.g;
    const user = { id, username, bot, displayAvatarURL: () => 'https://example.com/a.png', send: async (p) => { sent.push({ to: `dm:${username}`, ...payload(p) }); return { id: 'dm', channelId: `dm-${username}`, react: async () => {} }; }, createDM: async () => channelNamed(`dm:${username}`, 'dm') };
    const cache = new Collection(held.map((n) => [n, roles.get(n)]));
    return members[id] = { id, displayName: username, user, guild, joinedTimestamp: joined[id] || START, roles: { cache, add: async (r) => { cache.set(r.id, r); }, remove: async (r) => { if (r.stuck) throw new Error('Missing Permissions'); cache.delete(r.id); } }, permissions: { has: () => false } };
}
member(ANA, 'ana_name', ['AI Enabled', 'Arch Scholar', 'Member of the Month', 'XYIAN Guild Verified']); member(BEN, 'ben_name', ['AI Enabled']); member(CAL, 'cal_name', []); member(OWNER, 'XYIAN', ['Arch Sage', 'XYIAN OFFICIAL']); member(STRANGER, 'dee_name', []); member(BOT, 'elder', [], true);
const notFound = (code) => Object.assign(new Error('Unknown'), { code });
const guild = {
    id: 'g', name: 'g', ownerId: OWNER, channels: { cache: channels, fetch: async (id) => (id ? channels.get(id) || null : channels) }, roles: { cache: roles, everyone: { id: 'g' } },
    commands: { list: [], fetch: async () => new Collection(guild.commands.list.map((c, i) => [String(i), c])), set: async (list) => { guild.commands.list = list; } },
    members: {
        cache: new Collection(), me: null, list: async () => new Collection(Object.entries(members)),
        fetch: async (what) => { const id = what && what.user ? what.user : what; if (!id) return new Collection(Object.entries(members)); if (!members[id]) throw notFound(10007); return members[id]; },
    },
};
servers.g = guild;
for (const m of Object.values(members)) m.guild = guild;                                    // whoever was made before the server was there

let seq = 0;
function message(from, content, { channel = TALK, ts = Date.now(), repliedUser = null, tagged = null, reacted = 0 } = {}) {
    const m = {
        id: `m${++seq}`, author: members[from].user, member: members[from], guild, guildId: 'g', channel: channels.get(channel), content, createdTimestamp: ts, webhookId: null, system: false, partial: false, embeds: [],
        reference: repliedUser ? { messageId: 'x' } : null, attachments: new Collection(), mentions: { repliedUser, users: new Collection(tagged ? [[tagged, members[tagged].user]] : []), members: new Collection(tagged ? [[tagged, members[tagged]]] : []) },
        reactions: { cache: new Collection(reacted ? [['👍', { count: reacted, me: false, users: { fetch: async () => new Collection([[CAL, members[CAL].user]]) } }]] : []) },
        reply: async (p) => { sent.push({ to: channel, reply: true, ...payload(p) }); return { id: 'r', react: async () => {} }; },
    };
    return m;
}
// What was written before all this: 120 messages of hers, some of the others, and thank-yous both ways.
const old = Array.from({ length: 160 }, (_, i) => message(i % 4 ? ANA : BEN, i % 40 === 0 ? 'thanks a lot' : `message number ${i}`, { ts: START + i * 3600e3, repliedUser: i % 40 === 0 ? members[ANA].user : null }));
old.push(message(ANA, 'thanks!', { ts: START + 200 * 3600e3, repliedUser: members[BEN].user }));
const written = [...old];
const history = () => new Collection([...written].reverse().map((m) => [m.id, m]));

// ── one start of the bot ────────────────────────────────────────────────────

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const realTimeout = global.setTimeout;
global.setInterval = () => ({ unref() {} });
global.setTimeout = (fn, ms, ...rest) => (ms > 1000 ? { unref() {} } : realTimeout(fn, ms, ...rest));
const pause = (ms = 30) => new Promise((r) => realTimeout(r, ms));
const real = {}; for (const k of ['log', 'warn', 'error']) real[k] = console[k];
const store = () => require(at('lib', 'state-store.js'));
/** Each start loads bot.js again, as a deploy does. What was said comes back. */
async function boot() {
    for (const list of [sent, said, looked]) list.length = 0;
    for (const k of ['log', 'warn', 'error']) console[k] = (...a) => said.push(a.join(' '));
    for (const key of Object.keys(require.cache)) if (key.startsWith(at(''))) delete require.cache[key];
    if (fs.existsSync(at('lib', 'home-server.js'))) require(at('lib', 'home-server.js')).id = 'g';       // came to main with 3.49.2, after this was started
    require(at('bot.js'));
    client.user = { id: ID(9), username: 'elder', tag: 'elder', bot: true };
    client.channels.fetch = async (id) => channels.get(id) || channelNamed(id, `channel ${String(id).slice(-3)}`);
    client.users.fetch = async (id) => { looked.push(id); if (!members[id]) throw notFound(10013); return members[id].user; };
    client.rest.get = async () => [];
    client.guilds.cache.set('g', guild);
    await client.listeners('clientReady')[0].call(client);
    await pause();
    return said.slice();
}
async function say(from, content, options) {
    sent.length = 0;
    for (const fn of client.listeners('messageCreate')) await fn(message(from, content, options));
    return sent.slice();
}
/** What the owner is told, over all pages. In every answer: no id, no tag, nobody pinged, and nothing said anywhere else, also not privately. */
async function forget(argument, options = {}) {
    const posts = await say(OWNER, `!forget ${argument}`, { channel: DEBUG, ...options });
    assert.ok(posts.length && posts.every((p) => p.to === (options.channel || DEBUG)), JSON.stringify(posts.map((p) => p.to)));
    for (const p of posts) {
        assert.ok(p.content.length <= 2000, String(p.content.length));
        assert.ok(!/\d{17,20}|<@|undefined|null|NaN/.test(p.content.replace(`<#${DEBUG}>`, '')), p.content);
        assert.deepStrictEqual(p.allowedMentions.parse, []);
    }
    return posts.map((p) => p.content).join('\n');
}
/** The same while other commands run: only what this one answers. */
async function forgetAlone(argument) {
    const m = message(OWNER, `!forget ${argument}`, { channel: DEBUG }), said = [];
    m.reply = async (p) => { said.push(payload(p).content); return { id: 'r' }; };
    for (const fn of client.listeners('messageCreate')) await fn(m);
    return said.join('\n');
}
const everything = () => Object.fromEntries(fs.readdirSync(at('data')).filter((f) => f.endsWith('.json')).map((f) => [f, fs.readFileSync(at('data', f), 'utf8')]));
const holding = (what) => Object.entries(everything()).filter(([, text]) => text.includes(what)).map(([name]) => name).sort();
async function rebuild() {
    await say(OWNER, '!achievements rebuild', { channel: DEBUG });
    for (let i = 0; i < 100 && !sent.some((p) => /Rebuild done|Rebuild failed/.test(p.content)); i++) await pause(10);
    assert.ok(sent.some((p) => /Rebuild done/.test(p.content)), JSON.stringify(sent));
}
/** `!reconcile`, and that it really ran. */
async function reconcile(more = '') {
    const answer = JSON.stringify(await say(OWNER, `!reconcile${more}`, { channel: DEBUG }));
    assert.match(answer, /already hold their earned roles|Granted|Dry run/);
    return answer;
}
const preview = () => (sent.find((p) => /preview\*\* —/.test(p.content)) || {}).content;
const counted = (id) => Object.values(file('achievements').tracks).some((t) => t.users && t.users[id]);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
let before;

// ── before ──────────────────────────────────────────────────────────────────

test('the set-up: she has badges, a rank from her posts, and is in every file', async () => {
    await boot();
    await rebuild();
    assert.ok(counted(ANA) && counted(BEN));
    assert.ok(members[ANA].roles.cache.has('Arch Tactician'), 'the bot gave her the rank');
    before = everything();
    assert.deepStrictEqual(holding(ANA), ['access-notices', 'achievements', 'activity', 'feedback', 'giveaway', 'monthly-award', 'newcomers', 'open-requests', 'picture-collect', 'picture-vote', 'quiz', 'server-records', 'suggestions', 'trap-channel', 'welcome-dm-messages'].map((s) => `${s}.json`));
});
test('only the owner, and only in #debug-logs', async () => {
    const denied = await say(CAL, `!forget <@${ANA}> real`, { channel: DEBUG });
    assert.ok(denied.some((p) => p.reply && /owner/i.test(p.content)), JSON.stringify(denied));
    assert.ok(!denied.some((p) => /Saved about|Forgotten/.test(p.content)));
    assert.match(await forget(`<@${ANA}> real`, { channel: LAB }), /only works in <#/);
    assert.deepStrictEqual(everything(), before);
});
test('a bot, the owner, no member, a wrong word, and Discord not answering: a sentence, and nothing changes', async () => {
    assert.match(await forget(`<@${BOT}> real`), /That is a bot/);
    assert.match(await forget(`<@${OWNER}> real`), /That is the owner/);
    for (const wrong of ['', '@ana', `<@${ANA}> now`, `<@${ANA}> real now`]) assert.match(await forget(wrong), /^Usage/, wrong);
    const { fetch } = client.users;
    client.users.fetch = async () => { throw new Error('503'); };
    try { assert.match(await forget(`<@${ANA}> real`), /Discord did not say who that is/); } finally { client.users.fetch = fetch; }
    const { fetch: fetchMember } = guild.members;
    guild.members.fetch = async () => { throw new Error('503'); };
    try { assert.match(await forget(`<@${ANA}> real`), /Discord did not say who that is/); } finally { guild.members.fetch = fetchMember; }
    assert.match(await forget(`<@${ANA}> back`), /counted already/);
    assert.deepStrictEqual(everything(), before);
});
test('!help names the command, and is within every limit Discord has for an embed', async () => {
    const [{ embeds: [embed] }] = await say(OWNER, '!help', { channel: LAB });
    const { title, description, fields, footer } = embed.toJSON ? embed.toJSON() : embed;
    assert.match(JSON.stringify(fields), /!forget @user real/);
    assert.ok(description.length <= 4096, `description: ${description.length}`);
    for (const { name, value } of fields) assert.ok(value.length <= 1024 && name.length <= 256, `${name}: ${value.length}`);
    const all = [title, description, footer.text, ...fields.flatMap((f) => [f.name, f.value])].reduce((n, text) => n + text.length, 0);
    assert.ok(all <= 6000, `all together: ${all}`);
});
test('looking shows every place and changes nothing', async () => {
    const text = await forget(`<@${ANA}>`);
    for (const title of ['Badges and counts', 'Member of the Month', 'Suggestions', 'Facts and opinions', 'Server records', 'Picture votes', 'Pictures for a vote', 'Requests for a guild role', 'New members', 'Trap channel', 'Quiz', 'Giveaways', 'Welcome message', 'Note about the AI role', 'Rated answers', 'Old activity points']) assert.ok(text.includes(`**${title}:**`), title);
    assert.match(text, /which go too: \*\*Member of the Month\*\*, \*\*Arch Tactician\*\*\.\nRoles to look at yourself[^\n]*\*\*Arch Scholar\*\*/, 'two accepted suggestions are not enough for Arch Scholar, so somebody gave it to her');
    assert.match(text, /public code on GitHub \(1 fact and 2 suggestions of theirs there; its changelog, docs and tests were not searched\)/);
    assert.match(text, /Delete these by hand: `suggestions\.before-restore-1\.json`/);
    assert.deepStrictEqual(everything(), before);
});

// ── half done ───────────────────────────────────────────────────────────────

test('a list that cannot be saved: nothing starts', async () => {
    const { saveState } = store();
    store().saveState = (name, value) => name !== 'forgotten' && saveState(name, value);
    try { assert.match(await forget(`<@${ANA}> real`), /`forgotten\.json` could not be saved, so nothing was deleted/); } finally { store().saveState = saveState; }
    assert.deepStrictEqual(everything(), before);
});
test('one file that cannot be saved and a post that cannot be changed: the answer says so, and what is left', async () => {
    edited.length = 0;
    const { saveState } = store();
    store().saveState = (name, value) => name !== 'monthly-award' && saveState(name, value);
    failEdits = true;
    let text;
    try { text = await forget(`<@${ANA}> real`); } finally { store().saveState = saveState; failEdits = false; }
    assert.match(text, /^⚠️ \*\*Not finished\.\*\*/);
    assert.match(text, /Could not be saved: `monthly-award\.json`/);
    assert.match(text, /\*\*Still there:\*\*\n• \*\*Member of the Month:\*\*[^\n]*\n• \*\*Picture votes:\*\* 1 typed idea\n/);
    assert.match(text, /on a post that could not be changed/);
    assert.match(text, /⚠️ 4 posts about requests for a guild role could not be changed yet, so they may still show somebody who was forgotten\. The bot tries that again by itself\./);
    assert.match(text, /⚠️ 2 posts about the trap channel could not be changed yet, so they may still show somebody who was forgotten\./);
    assert.match(text, /\*\*Deleted:\*\*\n• \*\*Badges and counts[\s\S]*• \*\*Picture votes:\*\* 2 typed ideas \(not all of it, see above\), what/);
    assert.match(text, /Until this is finished, the list it keeps for that has their username too/);
    assert.match(await forget(`<@${ANA}>`), /was not finished\. Type it again/);
    const half = everything();
    assert.match(await forget(`<@${ANA}> back`), /not finished, so they would not start at zero\. Nothing was changed/);
    assert.deepStrictEqual(everything(), half);
    assert.ok(file('forgotten')[ANA].names.includes('ana_old'), 'the names stay until it is finished');
    assert.ok((await boot()).some((l) => /was stopped before it was done/.test(l)), 'and the next start says so');
});

// ── forgotten ───────────────────────────────────────────────────────────────

test('that start has written the posts of the officials again, without her', () => {
    assert.deepStrictEqual(edited.filter((p) => /^8\d$/.test(p.id)).map((p) => p.id).sort(), ['81', '82', '83', '85']);
    assert.ok(!/ana_|1{18}/.test(JSON.stringify(edited)), JSON.stringify(edited));
    const post = (id) => JSON.stringify(edited.find((p) => p.id === id));
    assert.match(post('82'), /XYIAN Guild Verified\*\*, by an official/);
    assert.match(post('85'), /added by an official/);
    for (const id of ['81', '83']) assert.match(post(id), /The bot has deleted this request/);
    // Also with the trap channel switched off, as it is here.
    const [mine, decided] = ['95', '96'].map((id) => edited.filter((p) => p.id === id).map((p) => p.embeds[0]));
    assert.deepStrictEqual([mine.length, decided.length], [1, 1]);
    assert.match(mine[0].description, /has deleted who it was/);
    assert.deepStrictEqual(mine[0].fields.map((f) => f.name), ['What I did', 'Decided']);
    assert.match(decided[0].description, /cal_name/);
    assert.match(decided[0].fields.at(-1).value, /thanks to an official\./);
});
test('typing it again finishes it, and the answer comes from the files', async () => {
    edited.length = 0;
    const text = await forget(`<@${ANA}> real`);
    await pause();
    assert.deepStrictEqual(removed.filter((id) => ['71', '72'].includes(id)), ['71'], 'the message with her picture went, and only hers');
    assert.deepStrictEqual([file('picture-collect').collection.entries.map((e) => e.id), file('picture-collect').chores], [['e2'], []]);
    assert.match(text, /^🧹 \*\*Forgotten\.\*\*/, text);
    assert.match(text, /\*\*Deleted:\*\*\n• \*\*Member of the Month:\*\*[^\n]*\n• \*\*Picture votes:\*\* 1 typed idea/);
    assert.match(text, /\*\*Left on purpose:\*\*[\s\S]*their pick in 2 open votes/);
    assert.ok(edited.some((p) => p.id === '6'), 'the idea is off the post as well');
    assert.deepStrictEqual(Object.keys(file('forgotten')[ANA]), ['at', 'marks'], 'only the number, the time and the marks are kept');
    assert.deepStrictEqual([...file('forgotten')[ANA].marks].sort(), ['ana_name', 'ana_old'].map((n) => markOf(ANA, n)).sort());
});
test('the bot took off the roles it had given, and no other', () => {
    assert.deepStrictEqual([...members[ANA].roles.cache.keys()], ['AI Enabled', 'Arch Scholar', 'XYIAN Guild Verified']);
});
test('her number is only left where the answer says so, and everybody else is as before', () => {
    assert.deepStrictEqual(holding(ANA), ['forgotten.json', 'picture-vote.json']);
    assert.deepStrictEqual(holding('"ana_name"').concat(holding('"ana_old"')), ['suggestions.before-restore-1.json']);
    assert.deepStrictEqual(file('achievements').tracks.community.users[BEN], JSON.parse(before['achievements.json']).tracks.community.users[BEN]);
    assert.deepStrictEqual(file('suggestions').find((r) => r.id === 4).userId, BEN);
    assert.strictEqual(file('suggestions').length, JSON.parse(before['suggestions.json']).length, 'no record is lost');
    const { requests } = file('open-requests'), was = JSON.parse(before['open-requests.json']).requests;
    assert.deepStrictEqual(requests.map((r) => [r.id, r.at, r.again, r.via, r.by]), was.filter((r) => r.userId === BEN).map((r) => [r.id, r.at, r.again, r.via, undefined]));
    const { cases } = file('trap-channel'), [, decided, open] = JSON.parse(before['trap-channel.json']).cases;
    assert.deepStrictEqual(cases, [{ ...decided, end: { ...decided.end, by: 'removed' } }, open], 'the case that is still open is as it was, and nothing is left of hers');
    const { people, weeks } = file('newcomers'), old = JSON.parse(before['newcomers.json']), sum = (all, key) => Object.values(all).reduce((n, w) => n + w[key], 0);
    assert.deepStrictEqual(people, Object.fromEntries([BEN, CAL].map((id) => [id, old.people[id]])));
    assert.deepStrictEqual(['joined', 'wrote', 'left'].map((key) => sum(weeks, key) - sum(old.weeks, key)), [1, 1, 0], 'she is one of those who joined this week, and nobody can say who');
});
test('looking again: there is nothing that can be deleted', async () => {
    const text = await forget(`<@${ANA}>`);
    assert.match(text, /• Nothing that can be deleted\./);
    assert.ok(!/deletes this/.test(text));
    assert.match(text, /The bot does not count them\. `!forget @user back` changes that/);
});
test('nothing brings her back: not a post, a question, a thank-you, a rebuild, a recalibration, a reconcile or a start', async () => {
    const check = (when) => { assert.deepStrictEqual(holding(ANA), ['forgotten.json', 'picture-vote.json'], when); assert.deepStrictEqual([...members[ANA].roles.cache.keys()].sort(), ['AI Enabled', 'Arch Scholar', 'XYIAN Guild Verified'], when); };
    written.push(message(ANA, 'hello again everybody'));
    await say(ANA, 'hello again everybody'); check('a post');
    await say(BEN, 'thanks for that', { repliedUser: members[ANA].user }); check('a thank-you');
    for (const fn of client.listeners('messageReactionAdd')) await fn({ message: message(ANA, 'a good one'), emoji: { name: '👍' }, partial: false }, members[BEN].user);
    check('a reaction');
    await rebuild(); check('a rebuild');
    assert.ok(counted(BEN), 'the others are still counted');
    assert.strictEqual(file('achievements').tracks.community.users[BEN].thanked, 1, 'and he keeps the point for the time she thanked him');
    await say(OWNER, '!achievements recalibrate', { channel: DEBUG }); check('a recalibration');
    await say(ANA, 'which rune is the best one for me?', { channel: ARCH_AI }); await pause(); check('a question to the AI');
    assert.ok(sent.some((p) => /Runes are the best/.test(JSON.stringify(p))), 'which was answered');
    const access = [...members[ANA].roles.cache.keys()];
    access.forEach((name) => members[ANA].roles.cache.delete(name));
    await say(ANA, 'and which one is the worst?', { channel: ARCH_AI });
    access.forEach((name) => members[ANA].roles.cache.set(name, roles.get(name)));
    assert.ok(sent.length && !/Runes are the best/.test(JSON.stringify(sent))); check('the note that she needs the AI role');
    members[ANA].roles.cache.set('XYIAN OFFICIAL', { id: 'XYIAN OFFICIAL', name: 'XYIAN OFFICIAL' });
    await say(ANA, `!newxy <@${STRANGER}>`, { channel: LAB, tagged: STRANGER }); members[ANA].roles.cache.delete('XYIAN OFFICIAL');
    assert.ok(members[STRANGER].roles.cache.has('XYIAN Guild Verified')); check('a role she gave as an official');
    members[STRANGER].roles.cache.clear();
    const lines = await boot(); check('a start, with the merge from seeds/');
    assert.ok(!/ana_name|1{18}/.test(JSON.stringify(sent)), 'and nobody welcomes her, though she joined an hour ago');
    assert.ok(file('suggestions').some((r) => r.text === 'only in the public code' && r.by === 'a member' && !r.userId), 'the merge did bring that record, without her');
    assert.ok(file('knowledge').custom_facts.some((f) => f.text === 'accepted one' && f.added_by === 'a member'));
    assert.ok(!lines.some((l) => /CONTRIBUTORS|c1|stopped before/.test(l)), lines.filter((l) => /CONTRIBUTORS|c1/.test(l)).join('\n'));
    assert.ok(!looked.includes(ANA), 'and Discord is not asked about her');
    await reconcile(); check('a reconcile');
    const mark = [raw('suggestions'), raw('knowledge')];
    await boot(); check('one more start');
    assert.deepStrictEqual([raw('suggestions'), raw('knowledge')], mark, 'and it writes nothing any more');
});
test('an old backup that is put back: the next start cleans it, and so does the command', async () => {
    fs.writeFileSync(at('data', 'suggestions.json'), before['suggestions.json']);
    fs.writeFileSync(at('data', 'knowledge.json'), before['knowledge.json']);
    await boot();
    assert.deepStrictEqual(holding(ANA), ['forgotten.json', 'picture-vote.json']);
    assert.ok(!raw('suggestions').includes('"ana_') && !/added_by[a-z_]*": "ana_(?:name|old)\b/.test(raw('knowledge')), 'neither of her two names');
    fs.writeFileSync(at('data', 'feedback.json'), before['feedback.json']);
    fs.writeFileSync(at('data', 'achievements.json'), before['achievements.json']);          // while the bot has the clean one in memory
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    assert.deepStrictEqual(holding(ANA), ['forgotten.json', 'picture-vote.json']);
});
test('a ledger that is put back and no restart: she is in no list and gets no role, and the next save cleans the file', async () => {
    const clean = raw('suggestions'), role = members[ANA].roles.cache;
    fs.writeFileSync(at('data', 'suggestions.json'), JSON.stringify(Array.from({ length: 5 }, (_, i) => ({ id: 80 + i, text: `number ${i} of hers`, by: 'ana_name', userId: ANA, at: '2026-05-01T00:00:00.000Z', status: 'approved', approvedBy: OWNER, approvedByName: 'XYIAN' })), null, 2));
    role.delete('Arch Scholar');
    assert.ok(!/ana_name|Arch Scholar/.test(JSON.stringify(await say(OWNER, '!contributions', { channel: LAB }))));
    await reconcile();
    assert.ok(!role.has('Arch Scholar'));
    await say(BEN, '!suggest runes of the same kind can be merged', { channel: LAB });
    assert.ok(raw('suggestions').includes('can be merged') && !raw('suggestions').includes(ANA) && !raw('suggestions').includes('ana_name'));
    role.set('Arch Scholar', roles.get('Arch Scholar'));
    fs.writeFileSync(at('data', 'suggestions.json'), clean);
});
test('a records file that is put back gives her no badges at the start', async () => {
    const now = raw('server-records');
    fs.writeFileSync(at('data', 'server-records.json'), before['server-records.json']);
    await boot();
    assert.ok(!counted(ANA));
    fs.writeFileSync(at('data', 'server-records.json'), now);
    await boot();
    const { createRecordDesk } = require('../lib/server-records-desk'), synced = [];
    const desk = createRecordDesk({ load: () => JSON.parse(before['server-records.json']), save: () => true, syncBadges: (held, options) => synced.push([Object.keys(held), options]) });
    desk.replace(JSON.parse(now), ANA);
    assert.deepStrictEqual(synced, [[[BEN], { revokeFor: ANA }]], 'her record badges go the way of !removerecord');
});
test('what the bot holds in memory is clean as well, so that the next save of anything does not bring it back', async () => {
    const clean = everything(), role = members[ANA].roles.cache;
    for (const [name, text] of Object.entries(before)) if (!/before-restore/.test(name)) fs.writeFileSync(at('data', name), text);
    fs.writeFileSync(at('data', 'forgotten.json'), '{}');
    await boot();
    await say(ANA, 'is my first question remembered?', { channel: ARCH_AI });
    await say(ANA, 'and what about it?', { channel: ARCH_AI });
    assert.ok(asked.includes('is my first question remembered?'), 'the bot sends the last questions along');
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    await say(ANA, 'and now?', { channel: ARCH_AI });
    assert.ok(asked.includes('and now?') && !asked.includes('is my first question remembered?'));
    // Now everything that is saved from memory, once.
    await say(OWNER, '!addfact a fact that comes later', { channel: LAB });
    await say(OWNER, `!picvote hide <@${BEN}>`, { channel: DEBUG });
    await say(STRANGER, 'may I ask something here?', { channel: ARCH_AI });
    members[STRANGER].guild = guild; members[STRANGER].toString = () => 'dee'; members[STRANGER].send = members[STRANGER].user.send;
    for (const fn of client.listeners('guildMemberAdd')) await fn(members[STRANGER]);
    await say(OWNER, '!waiting', { channel: LAB });
    await say(BEN, 'one more post of mine');
    await press(CAL, 'qz:z3:0:1');
    for (const [name, has] of [['knowledge', 'a fact that comes later'], ['access-notices', STRANGER], ['welcome-dm-messages', STRANGER], ['newcomers', STRANGER], ['achievements', BEN], ['quiz', CAL]]) assert.ok(raw(name).includes(has), `${name} was saved`);
    assert.ok(!raw('picture-vote').includes('his idea'), 'picture-vote was saved');
    assert.ok(file('open-requests').posts.some((p) => p.list && p.key !== 'k5'), 'open-requests was saved');
    assert.ok(!JSON.stringify(await say(OWNER, '!motm', { channel: LAB })).includes(ANA));
    assert.deepStrictEqual(holding(ANA), ['forgotten.json', 'picture-vote.json']);
    const { look } = require('../lib/forget-member');
    const left = look(Object.fromEntries(Object.keys(everything()).filter((n) => !/before-restore/.test(n)).map((n) => [n.replace('.json', ''), file(n.replace('.json', ''))])), { id: ANA, names: ['ana_name', 'ana_old'] });
    assert.deepStrictEqual(left.flatMap((p) => p.items).filter((i) => !i.stays), []);
    for (const [name, text] of Object.entries(clean)) fs.writeFileSync(at('data', name), text);
    assert.deepStrictEqual([...role.keys()].sort(), ['AI Enabled', 'Arch Scholar', 'XYIAN Guild Verified']);
    await boot();
});
test('Member of the Month: she is not in the running, and nothing is deleted while it is worked out', async () => {
    for (const who of [ANA, ANA, BEN]) written.push(message(who, 'a post people liked', { reacted: 2 }));
    await say(OWNER, '!motm preview', { channel: LAB });
    assert.match(await forget(`<@${ANA}> real`), /^⏳ Member of the Month is being worked out/);
    for (let i = 0; i < 100 && !said.some((l) => /preview/.test(l)) && !preview(); i++) await pause(10);
    assert.match(preview(), /• ben_name — 1/);
    assert.ok(!/ana_name/.test(preview()), preview());
});
test('the lists members can read do not show "a member" as somebody', async () => {
    for (const command of ['!contributors', '!contributions', '!records', '!motm', '!lb']) assert.ok(!/a member\b|ana_/.test(JSON.stringify(await say(OWNER, command, { channel: LAB })).replace(/verify a member|a member (?:you|who)/g, '')), command);
});

// ── back ────────────────────────────────────────────────────────────────────

test('back: from zero. What she writes now counts, what she wrote before does not, also after a rebuild', async () => {
    assert.match(await forget(`<@${ANA}> back`), /counts them again\. They start at zero/);
    assert.match(await forget(`<@${ANA}> back`), /counted already/);
    await rebuild();
    assert.ok(!counted(ANA), 'the old posts stay out');
    await pause(5);
    const m = message(ANA, 'a new start for me');
    written.push(m);
    for (const fn of client.listeners('messageCreate')) await fn(m);
    assert.strictEqual(file('achievements').tracks.community.users[ANA].msgs, 1);
    await rebuild();
    assert.strictEqual(file('achievements').tracks.community.users[ANA].msgs, 1);
    const lines = await boot();
    assert.ok(!raw('suggestions').includes(ANA) && !raw('knowledge').includes('"ana_name"'), 'and the old contributions stay without her');
    assert.ok(!lines.some((l) => /CONTRIBUTORS|c1/.test(l)));
});

// ── others ──────────────────────────────────────────────────────────────────

test('an official: their name goes from what they checked, and the bot does not write the owner in there', async () => {
    assert.match(await forget(`<@${CAL}> real`), /^🧹 \*\*Forgotten/);
    await boot();
    assert.ok(!raw('suggestions').includes('cal_name') && !raw('server-records').includes('cal_name'));
    const checked = file('suggestions').find((r) => r.id === 1);
    assert.deepStrictEqual([checked.approvedBy, checked.approvedByName, checked.reviewed_by], ['removed', 'an official', 'an official']);
});
test('A NAME THAT TWO ACCOUNTS HAVE HAD: the facts of the other one keep it, also after the next start', async () => {
    const saved = everything(), was = members[ANA].user.username;
    // She was ana_name, and is in CONTRIBUTORS like that. By now somebody else has that name, and shares facts.
    members[ANA].user.username = 'ana_now';
    write('activity', { [STRANGER]: { points: 3, username: 'ana_name' } });
    write('knowledge', { custom_facts: [{ text: 'accepted one', added_by: NAMELESS }, { text: 'a fact of the new ana_name', added_by: 'ana_name', added_at: '2026-11-20' }, { text: 'a fact of hers', added_by: 'ana_now', added_at: '2026-11-20' }] });
    write('forgotten', {});
    await boot();
    const credits = () => file('knowledge').custom_facts.map((f) => f.added_by);
    const text = await forget(`<@${ANA}> real`);
    assert.match(text, /^🧹 \*\*Forgotten[\s\S]*\*\*ana\\_name\*\* is also the name of another account/);
    assert.deepStrictEqual(credits(), [NAMELESS, 'ana_name', NAMELESS]);
    await boot();
    assert.deepStrictEqual(credits(), [NAMELESS, 'ana_name', NAMELESS]);
    members[ANA].user.username = was;
    for (const [name, content] of Object.entries(saved)) fs.writeFileSync(at('data', name), content);
    await boot();
});
test('somebody who is not in CONTRIBUTORS: a backup of the facts that is put back is cleaned as well', async () => {
    const saved = everything();
    member(GONE, 'gone_now', []);
    write('welcome-dm-messages', [['702', { userId: GONE, username: 'gone_before' }]]);
    write('knowledge', { custom_facts: [{ text: 'accepted one', added_by: NAMELESS }, { text: 'one', added_by: 'gone_now', added_at: '2026-11-20' }, { text: 'two', added_by: 'gone_before', added_at: '2026-11-20' }, { text: 'three', added_by: 'ben_name', added_at: '2026-11-20' }] });
    const backup = raw('knowledge');
    await boot();
    assert.match(await forget(`<@${GONE}> real`), /^🧹 \*\*Forgotten/);
    fs.writeFileSync(at('data', 'knowledge.json'), backup);
    await boot();
    assert.deepStrictEqual(file('knowledge').custom_facts.map((f) => f.added_by), [NAMELESS, NAMELESS, NAMELESS, 'ben_name']);
    // And the command finds the older name again, in the file and in a copy of it, though it stands nowhere any more.
    fs.writeFileSync(at('data', 'knowledge.json'), backup);
    fs.writeFileSync(at('data', 'knowledge.before-restore-2.json'), backup.replaceAll('gone_now', 'x'));
    const text = await forget(`<@${GONE}>`);
    assert.match(text, /their name on 2 facts/);
    assert.match(text, /Delete these by hand: `knowledge\.before-restore-2\.json`/);
    await boot();
    assert.match(await forget(`<@${GONE}> real`), /^🧹 \*\*Forgotten/);
    assert.ok(file('forgotten')[GONE].marks.includes(markOf(GONE, 'gone_before')), 'the mark of a name that was already gone this time stays');
    delete members[GONE];
    fs.rmSync(at('data', 'knowledge.before-restore-2.json'));
    for (const [name, content] of Object.entries(saved)) fs.writeFileSync(at('data', name), content);
    await boot();
});
test('a number with a digit missing: nobody knows it, and it does not get on the list', async () => {
    const saved = everything(), typo = ANA.slice(1);
    for (const word of ['', ' real']) assert.match(await forget(typo + word), /^❌ Discord knows no account with this number, and it is in none of the files\. Nothing was changed/);
    assert.deepStrictEqual(everything(), saved);
    fs.writeFileSync(at('data', 'feedback.json'), '[{');
    assert.match(await forget(`${typo} real`), /none of the files[\s\S]*`feedback\.json` could not be read/);
    assert.ok(!(typo in file('forgotten')));
    fs.writeFileSync(at('data', 'feedback.json'), saved['feedback.json']);
});
test('a number that cannot be one of an account: Discord refuses it, and that is a typing mistake as well', async () => {
    const saved = everything(), { fetch } = client.users;
    client.users.fetch = async () => { throw Object.assign(new Error('Invalid Form Body'), { code: 50035, status: 400 }); };
    try { for (const word of ['', ' real']) assert.match(await forget(`${ANA}11${word}`), /^❌ Discord knows no account with this number/); } finally { client.users.fetch = fetch; }
    assert.deepStrictEqual(everything(), saved);
});
test('typed ideas in several closed votes that show who voted for what: one try is enough', async () => {
    const saved = everything();
    const closed = (n, more) => ({ id: `q${n}`, question: `Vote ${n}?`, startedAt: 1, closedAt: 2, total: 2, rows: [], ideas: [{ userId: STRANGER, text: 'a purple owl' }, { userId: BEN, text: 'a green frog' }], url: 'u', channelId: LAB, resultId: `r${n}`, pictures: [], ...more });
    const names = { names: true, who: [[BEN], [], [STRANGER]] };
    write('picture-vote', { open: [], past: [closed(1), closed(2, names), closed(3, names), closed(4, names)] });
    write('forgotten', {});
    await boot();
    edited.length = 0;
    assert.match(await forget(`<@${STRANGER}> real`), /^🧹 \*\*Forgotten[\s\S]*4 typed ideas/);
    assert.deepStrictEqual(edited.map((p) => [p.id, /purple owl/.test(JSON.stringify(p)), /green frog/.test(JSON.stringify(p))]), ['r4', 'r3', 'r2', 'r1'].map((id) => [id, false, true]));
    const { past } = file('picture-vote');
    assert.deepStrictEqual(past.map((p) => p.ideas), Array(4).fill([{ userId: BEN, text: 'a green frog' }]));
    assert.deepStrictEqual(past.slice(1).map((p) => p.who), Array(3).fill([[BEN], [], []]));
    for (const [name, content] of Object.entries(saved)) fs.writeFileSync(at('data', name), content);
    await boot();
});
test('a picture of theirs in the setup of an official: the look says it, and so does the answer', async () => {
    const saved = everything(), sample = SAMPLES()['picture-collect'];
    sample.collection.by = CAL;
    sample.collection.panels = [{ id: 'd9', entries: ['e1', 'e2'] }];
    sample.collection.entries[1].picked = 2;
    write('picture-collect', sample);
    write('picture-vote', { open: [], past: [], drafts: [{ id: 'd9', question: 'New icon?', choices: ['my cat', 'x'], days: 3, images: ['1.png', '2.png'], by: CAL, at: Date.now(), fromMembers: true }] });
    write('forgotten', {});
    member(ANA, 'ana_name', []);
    await boot();
    const said = /⚠️ A picture of theirs is in 1 open setup for a vote\. Without it that setup cannot start/;
    assert.match(await forget(`<@${ANA}>`), said);
    assert.match(await forget(`<@${ANA}> real`), new RegExp(`^🧹 \\*\\*Forgotten[\\s\\S]*${said.source}`));
    assert.ok(!said.test(await forget(`<@${ANA}>`)), 'only as long as it is true');
    assert.strictEqual(file('picture-vote').drafts.length, 1, 'the setup itself is not hers and stays');
    for (const [name, content] of Object.entries(saved)) fs.writeFileSync(at('data', name), content);
    await boot();
});
test('somebody who left, by the number of the account, and somebody nothing is saved about', async () => {
    write('activity', { [GONE]: { points: 3, username: 'gone_name' } });
    assert.match(await forget(GONE), /Saved about gone\\_name[\s\S]*Old activity points/);
    assert.match(await forget(`${GONE} real`), /^🧹 \*\*Forgotten/);
    assert.deepStrictEqual(holding(GONE), ['forgotten.json']);
    assert.match(await forget(`<@${STRANGER}>`), /Nothing that can be deleted/);
    assert.match(await forget(`<@${STRANGER}> real`), /There was nothing to delete\.[\s\S]*does not count them any more/);
});
test('a file the command does not know, a damaged one and one with somebody\'s name twice: said, and not called finished', async () => {
    write('new-thing', { likes: { [BEN]: 1 } });
    fs.writeFileSync(at('data', 'feedback.json'), '[{"question":');
    const text = await forget(`<@${BEN}>`);
    assert.match(text, /in `new-thing\.json`, in a place this command does not know/);
    assert.match(text, /`feedback\.json` could not be read/);
    assert.match(await forget(`<@${BEN}> real`), /^⚠️ \*\*Not finished/);
    assert.strictEqual(raw('feedback'), '[{"question":', 'a damaged file is never written over');
    fs.rmSync(at('data', 'new-thing.json')); write('feedback', []);
    assert.match(await forget(`<@${BEN}> real`), /^🧹 \*\*Forgotten/);
});
test('a damaged list of who is not counted is not written over', async () => {
    const list = raw('forgotten');
    fs.writeFileSync(at('data', 'forgotten.json'), '{"11');
    for (const word of ['real', 'back']) assert.match(await forget(`<@${STRANGER}> ${word}`), /`forgotten\.json`, the list of who is not counted, is damaged/);
    assert.strictEqual(raw('forgotten'), '{"11');
    const quiet = everything();
    assert.match(await forget(`<@${STRANGER}>`), /^❌ `forgotten\.json`, the list of who is not counted, is damaged[^\n]*\n🔎 \*\*Saved about/, 'looking works, and says that the list cannot be read');
    assert.deepStrictEqual(everything(), quiet);
    // Started with the damaged one, and then it is repaired without a restart: the bot still works with an empty list.
    const lines = await boot();
    assert.ok(lines.findIndex((l) => /the list of who is not counted, is damaged/.test(l)) > lines.findIndex((l) => /Logged in as/.test(l)), 'said once more when the bot can post it in #debug-logs');
    fs.writeFileSync(at('data', 'forgotten.json'), list);
    for (const word of ['real', 'back']) assert.match(await forget(`<@${STRANGER}> ${word}`), /is not the one the bot is working with[\s\S]*Restart the bot/);
    assert.strictEqual(raw('forgotten'), list);
    await boot();
    assert.match(await forget(`<@${STRANGER}> real`), /^🧹 \*\*Forgotten/);
    assert.ok(Object.keys(JSON.parse(list)).every((id) => id in file('forgotten')), 'everybody is still on it');
});
test('a list repaired by hand to something else: the start gets through, and whoever is on it is still not counted', async () => {
    const saved = everything(), ledger = raw('suggestions');
    for (const content of ['null', '[]', '7']) {
        fs.writeFileSync(at('data', 'forgotten.json'), content);
        fs.writeFileSync(at('data', 'suggestions.json'), '[]');
        const lines = await boot();
        assert.ok(!lines.some((l) => /Cannot (?:read|convert)|reconciliation failed|Could not merge/.test(l)), `${content}: ${lines.filter((l) => /Cannot|failed/.test(l)).join('\n')}`);
        assert.ok(file('suggestions').length, `${content}: the records from the public code are back`);
        assert.match(await forget(`<@${STRANGER}>`), /is damaged[\s\S]*Saved about/, content);
        assert.match(await forget(`<@${STRANGER}> real`), /^❌ `forgotten\.json`[^\n]*is damaged/, content);
        assert.strictEqual(raw('forgotten'), content);
    }
    fs.writeFileSync(at('data', 'suggestions.json'), ledger);
    fs.writeFileSync(at('data', 'forgotten.json'), JSON.stringify({ [STRANGER]: null }));
    const lines = await boot();
    assert.ok(!lines.some((l) => /Cannot read|Could not merge|is damaged|not the one/.test(l)), lines.filter((l) => /Cannot|merge|list of who/.test(l)).join('\n'));
    assert.ok(sent.some((p) => p.to === DEBUG && /online|deploy|v\d/i.test(JSON.stringify(p))), 'and the bot says that it is there');
    await say(STRANGER, 'a post that must not count');
    assert.ok(!counted(STRANGER));
    assert.match(await forget(`<@${STRANGER}> real`), /^🧹 \*\*Forgotten/);
    assert.ok(file('forgotten')[STRANGER].at, 'and typing it again repairs the entry');
    for (const [name, content] of Object.entries(saved)) fs.writeFileSync(at('data', name), content);
    await boot();
});
test('what is only in memory: counted when looking, and gone afterwards', async () => {
    const { createForgetDesk } = require('../lib/forget-member-desk');
    const memory = [new Map([[STRANGER, ['a question']], [BEN, []]]), new Set([STRANGER])], answers = [];
    const m = { channel: { id: DEBUG, send: async (p) => answers.push(p.content) }, reply: async (p) => answers.push(p.content) };
    const desk = createForgetDesk({ channelId: DEBUG, dataDir: at('seeds'), list: () => ({}), saveList: () => true, held: {}, save: {}, saveState: () => true, memory, seeds: () => ({}), people: () => new Map(), ownerId: () => OWNER, fetchUser: async () => ({ username: 'dee_name' }), rolesOf: async () => ({ mine: [], ask: [] }), hideIdeas: async () => {}, dropPictures: async () => {}, dropNewcomer: async () => {}, dropCases: async () => 0, dropQuiz: async () => {}, dropGiveaways: async () => {}, dropRequests: async () => 0, isBusy: () => false });
    await desk.command(m, STRANGER);
    assert.match(answers.join('\n'), /Until the next restart/);
    assert.ok(memory.every((x) => x.has(STRANGER)), 'looking changes nothing');
    answers.length = 0;
    await desk.command(m, `${STRANGER} real`);
    assert.match(answers.join('\n'), /\*\*Deleted:\*\*\n• \*\*Until the next restart/);
    assert.deepStrictEqual(memory.map((x) => [...x.keys()]), [[BEN], []]);
});
test('a role that cannot be taken off is named, and the rest is done', async () => {
    member(ANA, 'ana_name', ['Arch Mentor', 'Arch Tactician']);
    const users = file('achievements');
    users.tracks.community.users[ANA] = { username: 'ana_name', msgs: 200, unlocked: { 'tier:Arch Tactician': 'x' } };
    write('achievements', users);
    await boot();
    roles.get('Arch Tactician').stuck = true;
    try {
        const text = await forget(`<@${ANA}> real`);
        assert.match(text, /^🧹 \*\*Forgotten[\s\S]*Take these roles off yourself, Discord said no: \*\*Arch Tactician\*\*\./, text);
        assert.match(text, /Look at these roles yourself[^\n]*\*\*Arch Mentor\*\*/, 'nothing says that the bot gave that one');
    } finally { delete roles.get('Arch Tactician').stuck; }
});
test('no role comes back: not while it is taken off, and not at a start after the bot was stopped in between', async () => {
    const rank = 'Arch Tactician', saved = raw('suggestions'), slow = (fn, ms) => async (...a) => { await pause(ms); return fn(...a); };
    const set = async (list) => {
        member(ANA, 'ana_name', ['AI Enabled', rank, 'Arch Scholar']);
        // The others come first: looking them up takes the reconcile until after her role is gone.
        write('suggestions', [BEN, CAL, STRANGER, OWNER, ANA, ANA, ANA, ANA, ANA].map((userId, i) => ({ id: 80 + i, text: `number ${i}`, by: members[userId].user.username, userId, at: '2026-05-01T00:00:00.000Z', status: 'approved', approvedBy: OWNER, approvedByName: 'XYIAN' })));
        write('achievements', { version: 1, rebuiltAt: 'x', tracks: { community: { users: { [ANA]: { username: 'ana_name', msgs: 900, days: 50, unlocked: { [`tier:${rank}`]: 'x' } } } } } });
        write('forgotten', list);
        await boot();
    };
    await set({ [ANA]: { at: new Date().toISOString(), names: ['ana_name'] } });             // taken off, and then the bot was stopped
    for (const name of [rank, 'Arch Scholar']) members[ANA].roles.cache.delete(name);
    await boot();
    for (const more of [' dry', '']) assert.ok(!/ana_name|Arch (?:Scholar|Tactician)/.test(await reconcile(more)), more);
    assert.deepStrictEqual([...members[ANA].roles.cache.keys()], ['AI Enabled'], 'at a start');
    for (const offset of [0, 5, 10, 15, 20, 30, 40, 60]) {
        await set({});
        assert.ok(members[ANA].roles.cache.has(rank));
        const held = members[ANA].roles, { fetch } = guild.members;
        held.remove = slow(held.remove, 15); held.add = slow(held.add, 5); guild.members.fetch = slow(fetch, 10);
        try {
            const [text] = await Promise.all([forgetAlone(`<@${ANA}> real`), (async () => { await pause(offset); for (const fn of client.listeners('messageCreate')) await fn(message(OWNER, '!reconcile', { channel: DEBUG })); })()]);
            assert.match(text, /Roles taken off: \*\*Arch Tactician\*\*, \*\*Arch Scholar\*\*/, `${offset} ms: ${text}`);
        } finally { guild.members.fetch = fetch; }
        assert.deepStrictEqual([...held.cache.keys()], ['AI Enabled'], `a reconcile ${offset} ms later gave it back`);
    }
    fs.writeFileSync(at('data', 'suggestions.json'), saved);
});
test('a badge she earned a moment before: no role and no post about it once she is forgotten', async () => {
    member(ANA, 'ana_name', []);
    write('achievements', { version: 1, rebuiltAt: 'x', tracks: { community: { users: { [ANA]: { username: 'ana_name', msgs: 99, days: 1, unlocked: {} } } } } });
    write('forgotten', {});
    await boot();
    const { fetch } = client.channels;
    let open;
    const gate = new Promise((r) => { open = r; });
    client.channels.fetch = async (id) => { await gate; return fetch(id); };                 // the bot is slow to say it
    try {
        const posting = say(ANA, 'my message number 100');
        assert.match(await forgetAlone(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
        open();
        assert.ok(!JSON.stringify(await posting).includes(ANA));
    } finally { client.channels.fetch = fetch; }
    assert.deepStrictEqual([...members[ANA].roles.cache.keys()], []);
});
test('a picture sent in for a vote: a save that fails stops everything, and nothing is half gone', async () => {
    const sample = SAMPLES()['picture-collect'];
    sample.collection.question = `Is <@${BEN}> right?`;
    write('picture-collect', sample);
    await boot();
    const was = raw('picture-collect'), { saveState } = store();
    store().saveState = (name, value) => name !== 'picture-collect' && saveState(name, value);
    removed.length = 0;
    try { assert.match(await forget(`<@${BEN}> real`), /^❌ That stopped halfway/); } finally { store().saveState = saveState; }
    await pause();
    assert.deepStrictEqual([raw('picture-collect'), removed], [was, []], 'the message to the officials is still there, and so is what the bot knows about it');
    assert.match(await forget(`<@${BEN}>`), /was not finished\. Type it again/);
    assert.match(await forget(`<@${BEN}> real`), /^🧹 \*\*Forgotten[\s\S]*Pictures for a vote:\*\* 1 picture they sent in/);
    await pause();
    assert.deepStrictEqual([removed, file('picture-collect').collection.entries.map((e) => e.id), Object.keys(file('picture-collect').collection.tries)], [['72'], ['e1'], [ANA]]);
    // The bot goes on with what is in the file: the next save does not bring the tag back. And a file that is damaged by now is written again from memory.
    fs.writeFileSync(at('data', 'picture-collect.json'), '{ "coll');
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    assert.deepStrictEqual([file('picture-collect').collection.question, file('picture-collect').collection.entries], [`Is ${NAMELESS} right?`, []]);
    await pause();
    assert.deepStrictEqual(removed, ['72', '71']);
});

// ── a guild role, and joining ───────────────────────────────────────────────

const LEAD = '1498069222801277038', CROSS = '1425322796820725760';
/** Somebody presses ⚔️ under the welcome message with this id. */
const sword = async (from, messageId) => { for (const fn of client.listeners('messageReactionAdd')) await fn({ message: { id: messageId, guildId: null, fetch: async () => ({}) }, emoji: { name: '⚔️' }, partial: false }, members[from].user); };
/** `object[key]()` waits until the test lets it. */
function slowly(object, key) {
    const fn = object[key];
    let open, waiting = false;
    const until = new Promise((r) => { open = r; });
    object[key] = async (...a) => { waiting = true; await until; return fn(...a); };
    return { open, isWaiting: () => waiting };
}
/** What the bot sends into this channel waits, or with 'edit' what it changes there. */
function slowChannel(id, what = 'send') {
    const channel = channelNamed(id, 'slow'), { fetch } = client.channels;
    client.channels.fetch = async (x) => (x === id ? channel : fetch(x));
    return { ...slowly(what === 'send' ? channel : channel.messages, what), undo: () => { client.channels.fetch = fetch; } };
}
/** A press on a button in #community-votes. Returns what they see then. */
async function press(from, customId) {
    const seen = [], show = async (p) => { seen.push(payload(p)); };
    for (const fn of client.listeners('interactionCreate')) await fn({ customId, guildId: 'g', guild, channelId: '5', user: members[from].user, member: members[from], isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false, isRepliable: () => true, inGuild: () => true, reply: show, update: show });
    return JSON.stringify(seen);
}
const inTime = async (test) => { for (let i = 0; i < 200 && !test(); i++) await pause(5); assert.ok(test()); };
const requestsOf = (id) => file('open-requests').requests.filter((r) => r.userId === id);
/** A clean start with her in it, who joined an hour ago. */
async function setHer(more = {}) {
    joined[ANA] = Date.now() - HOUR;
    member(ANA, 'ana_name', []);
    for (const [name, value] of Object.entries({ forgotten: {}, 'picture-vote': { open: [], past: [] }, 'open-requests': { requests: [], posts: [], day: '2099-01-01', adopted: 1 }, newcomers: { since: Date.now() - 100 * HOUR, people: { [ANA]: { at: joined[ANA] } }, weeks: {} }, 'welcome-dm-messages': [['700', { userId: ANA, username: 'ana_name' }]], ...more })) write(name, value);
    await boot();
}

test('she waits for a guild role: looking says what that means, and afterwards nobody sees it any more', async () => {
    await setHer();
    await sword(ANA, '700');
    assert.strictEqual(requestsOf(ANA).length, 1);
    assert.match(await forget(`<@${ANA}>`), /1 waiting for an answer[\s\S]*⚠️ They are waiting for a guild role right now\. Answer that first/);
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten[\s\S]*Requests for a guild role:\*\* 1 waiting for an answer/);
    assert.deepStrictEqual([file('open-requests').requests, holding(ANA)], [[], ['forgotten.json']]);
    assert.match(edited.at(-1).content, /The bot has deleted this request/);
});
test('she presses ⚔️ while she is being forgotten: that ends first, and leaves nothing behind', async () => {
    for (const before of [true, false]) {
        await setHer();
        const slow = slowChannel(LEAD);
        try {
            let pressing;
            if (before) { pressing = sword(ANA, '700'); await inTime(slow.isWaiting); }
            const forgetting = forgetAlone(`<@${ANA}> real`);
            if (!before) pressing = sword(ANA, '700');
            await inTime(slow.isWaiting);
            await pause(20);
            slow.open();
            await pressing;
            assert.match(await forgetting, /^🧹 \*\*Forgotten/);
        } finally { slow.undo(); }
        await pause();
        assert.deepStrictEqual([holding(ANA), requestsOf(ANA)], [['forgotten.json'], []], String(before));
        assert.match(edited.at(-1).content, /The bot has deleted this request/);
    }
});
test('…also one she presses while the posts about her are being written again', async () => {
    // An official put her on the list, so nothing holds her own first ⚔️ back.
    await setHer({ 'open-requests': { requests: [{ id: 'r9', userId: ANA, at: Date.now() - HOUR, via: 'official', by: CAL }], posts: [{ key: 'k9', ids: ['r9'], channelId: LEAD, messageId: '89', done: 0, at: Date.now() - HOUR, list: true, day: '2099-01-01' }], day: '2099-01-01', adopted: 1 } });
    const { fetch } = client.channels, slow = slowChannel(LEAD, 'edit');
    try {
        const forgetting = forgetAlone(`<@${ANA}> real`);
        await inTime(slow.isWaiting);
        const tell = slowly(members[ANA].user, 'send'), pressing = sword(ANA, '700');
        await inTime(tell.isWaiting);
        assert.ok(requestsOf(ANA).length, 'it is saved');
        slow.open();
        await pause(20);
        tell.open();
        await pressing;
        assert.match(await forgetting, /^🧹 \*\*Forgotten/);
    } finally { client.channels.fetch = fetch; }
    await pause();
    assert.deepStrictEqual([holding(ANA), requestsOf(ANA)], [['forgotten.json'], []]);
});
/** She presses the button with this id. Returns what she reads. */
const pressGiveaway = async (from, customId) => {
    const heard = [], i = { id: `i${++seq}`, customId, guildId: 'g', guild, user: members[from].user, member: members[from], message: { id: '91' }, isButton: () => true, isRepliable: () => true, reply: async (p) => { heard.push(payload(p).content); }, deferUpdate: async () => {}, deferReply: async () => {} };
    for (const fn of client.listeners('interactionCreate')) await fn(i);
    return heard.join('\n');
};
test('…and a giveaway that she enters meanwhile: she is not in it, and the others are', async () => {
    const { all: [open] } = SAMPLES().giveaway, ongoing = { requests: [{ id: 'r9', userId: ANA, at: Date.now() - HOUR, via: 'official', by: CAL }], posts: [{ key: 'k9', ids: ['r9'], channelId: LEAD, messageId: '89', done: 0, at: Date.now() - HOUR, list: true, day: '2099-01-01' }], day: '2099-01-01', adopted: 1 };
    await setHer({ 'open-requests': ongoing, giveaway: { last: 1, drafts: [], all: [{ ...open, entries: [BEN] }] } });
    const slow = slowChannel(LEAD, 'edit');
    try {
        const forgetting = forgetAlone(`<@${ANA}> real`);
        await inTime(slow.isWaiting);
        assert.match(await pressGiveaway(ANA, 'gw:g1:enter'), /You are in/);
        assert.match(await pressGiveaway(CAL, 'gw:g1:enter'), /You are in|You started/);
        assert.ok(holding(ANA).includes('giveaway.json'), 'it is saved');
        slow.open();
        assert.match(await forgetting, /^🧹 \*\*Forgotten/);
    } finally { slow.undo(); }
    await pause();
    assert.deepStrictEqual([holding(ANA), file('giveaway').all[0].entries], [['forgotten.json'], [BEN]]);
});
test('she wins while she is being forgotten: the result goes out first, and only then the answer says that she is gone', async () => {
    const { all: [open] } = SAMPLES().giveaway;
    await setHer({ giveaway: { last: 1, drafts: [], all: [{ ...open, entries: [ANA] }] } });
    const slow = slowChannel('5');
    let answered = false, ending, forgetting;
    try {
        ending = say(OWNER, '!giveaway end 1 real', { channel: LAB });
        await inTime(slow.isWaiting);
        forgetting = forgetAlone(`<@${ANA}> real`).then((text) => { answered = true; return text; });
        await pause(60);
        assert.strictEqual(answered, false);
    } finally { slow.open(); slow.undo(); }
    await ending;
    assert.ok(sent.some((x) => x.to === '5' && JSON.stringify(x).includes(ANA)), 'the result has her name');
    assert.match(await forgetting, /^🧹 \*\*Forgotten[\s\S]*Giveaways:\*\* 1 they entered/);
    assert.deepStrictEqual([holding(ANA), file('giveaway').all[0].rounds[0].messageId], [['forgotten.json'], 'sent']);
});
test('somebody put an old giveaway file back: what the bot knows is right, not what is in there', async () => {
    const { all: [open] } = SAMPLES().giveaway, old = { last: 1, drafts: [], all: [{ ...open, entries: [ANA] }] };
    await setHer({ giveaway: { ...old, all: [{ ...open, entries: [BEN, CAL] }] } });
    write('giveaway', old);
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    assert.deepStrictEqual([holding(ANA), file('giveaway').all[0].entries], [['forgotten.json'], [BEN, CAL]]);
});
test('a giveaway file that cannot be saved: the answer names it and what is left, and the same command again finishes it', async () => {
    const { all: [open, hers, over] } = SAMPLES().giveaway, { saveState } = store();
    await setHer({ giveaway: { last: 3, drafts: [], all: [open, { ...hers, n: 2 }, over] } });
    store().saveState = (name, value) => name !== 'giveaway' && saveState(name, value);
    try { assert.match(await forget(`<@${ANA}> real`), /^⚠️ \*\*Not finished[\s\S]*Could not be saved: `giveaway\.json`\.[\s\S]*Still there:\*\*\n• \*\*Giveaways:\*\* 2 they entered, 1 they won, 1 they started that has no result yet, 1 text with a tag of them\n/); }
    finally { store().saveState = saveState; }
    assert.ok(holding(ANA).includes('giveaway.json'));
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten[\s\S]*Giveaways:\*\* 2 they entered, 1 they won, 1 they started that has no result yet[\s\S]*⚠️ They started giveaway #2, and its result is not out yet[\s\S]*⚠️ They won giveaway #3/);
    assert.deepStrictEqual(holding(ANA), ['forgotten.json']);
});
test('she is forgotten while the last thing of her welcome goes out, the private message: where it is does not get saved', async () => {
    await setHer({ newcomers: { since: Date.now() - 100 * HOUR, people: {}, weeks: {} }, 'welcome-dm-messages': [] });
    await forget(`<@${ANA}> real`); await forget(`<@${ANA}> back`);
    joined[ANA] = Date.now(); member(ANA, 'ana_name', []);
    const slow = slowly(members[ANA].user, 'send'), joining = Promise.all(client.listeners('guildMemberAdd').map((fn) => fn(members[ANA])));
    await inTime(slow.isWaiting);
    const forgetting = forgetAlone(`<@${ANA}> real`);
    await pause(20);
    slow.open();
    await joining;
    assert.match(await forgetting, /^🧹 \*\*Forgotten/);
    assert.deepStrictEqual(holding(ANA), ['forgotten.json']);
});
test('she has left the server already: in the numbers of that week she is one who left', async () => {
    await setHer();
    delete members[ANA];
    assert.match(await forget(`${ANA} real`), /^🧹 \*\*Forgotten/);
    assert.deepStrictEqual([file('newcomers').people, Object.values(file('newcomers').weeks)], [{}, [{ joined: 1, wrote: 0, left: 1 }]]);
});
test('the two files are put back from an old copy while the bot runs: it goes on with what it knows, without her', async () => {
    await setHer({ 'open-requests': { requests: [{ id: 'r9', userId: ANA, at: 1, via: 'reaction', closed: { how: 'handled', at: Date.now(), by: CAL } }, { id: 'r8', userId: BEN, at: 2, via: 'reaction' }], posts: [], day: '2099-01-01', adopted: 1 } });
    const old = ['open-requests', 'newcomers'].map((name) => [name, raw(name)]);
    member(GONE, 'gone_name', []); joined[GONE] = Date.now(); members[GONE].joinedTimestamp = joined[GONE];
    for (const fn of client.listeners('guildMemberAdd')) await fn(members[GONE]);
    await sword(GONE, file('welcome-dm-messages').at(-1)[0]);
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    const now = ['open-requests', 'newcomers'].map(file);
    for (const [name, text] of old) fs.writeFileSync(at('data', `${name}.json`), text);
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    assert.deepStrictEqual(['open-requests', 'newcomers'].map(file), now);
    assert.deepStrictEqual([now[0].requests.map((r) => r.userId), Object.keys(now[1].people)], [[BEN, GONE], [GONE]]);
    delete members[GONE];
});
test('she is forgotten in the middle of her welcome: what is being sent arrives, nothing after it, and nothing is saved', async () => {
    await setHer({ newcomers: { since: Date.now() - 100 * HOUR, people: {}, weeks: {} }, 'welcome-dm-messages': [] });
    await forget(`<@${ANA}> real`); await forget(`<@${ANA}> back`);
    joined[ANA] = Date.now(); member(ANA, 'ana_name', []);
    const slow = slowChannel(GENERAL);
    sent.length = 0;
    try {
        const joining = Promise.all(client.listeners('guildMemberAdd').map((fn) => fn(members[ANA])));
        await inTime(slow.isWaiting);
        assert.ok(holding(ANA).includes('newcomers.json'));
        const forgetting = forgetAlone(`<@${ANA}> real`);
        await pause(20);
        slow.open();
        await joining;
        assert.match(await forgetting, /^🧹 \*\*Forgotten[\s\S]*New members:\*\* when they joined, and that they have not written anything yet[^\n]*the rest of their welcome: the post in #general, the line in #cross-server, the private message/);
    } finally { slow.undo(); }
    const about = sent.filter((p) => p.to !== DEBUG && JSON.stringify(p).includes(ANA)).map((p) => p.to);
    assert.deepStrictEqual([about, sent.filter((p) => p.to === 'dm:ana_name')], [[GENERAL], []]);
    assert.deepStrictEqual(holding(ANA), ['forgotten.json']);
    await boot();
    assert.deepStrictEqual([sent.filter((p) => /1{18}|ana_name/.test(JSON.stringify(p))), holding(ANA)], [[], ['forgotten.json']], 'and the next start does not go on with it');
});
test('the bot was stopped right after she got on the list: the next start sends her nothing, and typing it again finishes it', async () => {
    const week = { since: Date.now() - 100 * HOUR, people: { [ANA]: { at: Date.now() - HOUR, todo: ['general', 'hello', 'dm'] } }, weeks: {} };
    await setHer({ newcomers: week, forgotten: { [ANA]: { at: new Date().toISOString(), names: ['ana_name'], marks: [] } } });
    assert.deepStrictEqual(sent.filter((p) => /1{18}|ana_name/.test(JSON.stringify(p))), []);
    assert.deepStrictEqual(file('newcomers').people[ANA], { at: week.people[ANA].at });
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    assert.deepStrictEqual([file('newcomers').people, Object.values(file('newcomers').weeks)], [{}, [{ joined: 1, wrote: 0, left: 0 }]]);
});
test('she leaves and joins again afterwards: the whole welcome once, and ⚔️ works. Whether she writes is not saved, and no week counts her twice', async () => {
    await setHer();
    await forget(`<@${ANA}> real`);
    const { weeks } = file('newcomers');
    joined[ANA] = Date.now() + 1000; member(ANA, 'ana_name', []);
    sent.length = 0;
    for (const fn of client.listeners('guildMemberAdd')) await fn(members[ANA]);
    assert.deepStrictEqual(sent.filter((p) => p.to !== DEBUG).map((p) => p.to), [GENERAL, CROSS, 'dm:ana_name']);
    await say(ANA, 'hello, here I am again');
    assert.deepStrictEqual(file('newcomers'), { ...file('newcomers'), people: { [ANA]: { at: joined[ANA], uncounted: true } }, weeks });
    assert.deepStrictEqual(holding(ANA), ['forgotten.json', 'newcomers.json', 'welcome-dm-messages.json'], 'what the welcome needs, and no counts');
    await boot();
    assert.deepStrictEqual(sent.filter((p) => /1{18}|ana_name/.test(JSON.stringify(p))), [], 'not a second time');
    await sword(ANA, file('welcome-dm-messages')[0][0]);
    assert.strictEqual(requestsOf(ANA).length, 1, 'the officials get her request like anybody\'s');
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten[\s\S]*New members:\*\* when they joined\n/);
    assert.deepStrictEqual([holding(ANA), file('newcomers').weeks], [['forgotten.json'], weeks]);
});
test('the two files cannot be saved: the answer names them, and the next try finishes it', async () => {
    await setHer();
    await sword(ANA, '700');
    const { saveState } = store();
    store().saveState = (name, value) => !['open-requests', 'newcomers'].includes(name) && saveState(name, value);
    try { assert.match(await forget(`<@${ANA}> real`), /^⚠️ \*\*Not finished[\s\S]*Could not be saved: `open-requests\.json`, `newcomers\.json`\.[\s\S]*Still there:\*\*\n• \*\*Requests for a guild role:\*\* 1 waiting for an answer\n• \*\*New members:/); } finally { store().saveState = saveState; }
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    assert.deepStrictEqual([holding(ANA), Object.values(file('newcomers').weeks)], [['forgotten.json'], [{ joined: 1, wrote: 0, left: 0 }]]);
});
test('she wrote in the trap channel and nobody has decided yet: both answers say so, she stays muted, and it goes after the decision', async () => {
    const at = Date.now() - HOUR, kase = { id: `${ANA}-${at.toString(36)}`, userId: ANA, at, until: at + 7 * 24 * HOUR, muted: at, deleted: 1, places: ['5'], problems: {}, swept: true, told: true, done: true, post: { channelId: LEAD, messageId: '98' } };
    await setHer({ 'trap-channel': { cases: [kase] } });
    const lifted = [];
    members[ANA].timeout = async (until) => { lifted.push(until); };
    members[ANA].roles.highest = { position: 1 };
    guild.members.me = { roles: { highest: { position: 9 } } };
    const press = async (action) => {
        const answers = [], tell = async (p) => { answers.push(p.content); };
        for (const fn of client.listeners('interactionCreate')) await fn({ customId: `tc:${action}:${kase.id}`, user: members[CAL].user, member: members[CAL], guild, guildId: 'g', channelId: LEAD, message: { id: '98' }, isButton: () => true, reply: tell, editReply: tell, deferReply: async () => {}, deferUpdate: async () => {} });
        return answers.join();
    };
    Object.assign(members[CAL].roles, { highest: { position: 5 } });
    members[CAL].roles.cache.set('XYIAN OFFICIAL', roles.get('XYIAN OFFICIAL'));
    try {
        const decide = /⚠️ They wrote in the trap channel, and no official has decided about that yet/;
        const first = await forget(`<@${ANA}>`);
        assert.match(first, decide);
        assert.ok(!/Trap channel:\*\*/.test(first), 'not among what gets deleted');
        const last = await forget(`<@${ANA}> real`);
        assert.match(last, /^⚠️ \*\*Not finished[\s\S]*Still there:\*\*\n• \*\*Trap channel:\*\* 1 case that nobody has decided yet\n/);
        assert.match(last, decide);
        assert.ok(!/in a place this command does not know/.test(last));
        assert.deepStrictEqual([file('trap-channel').cases, lifted, file('newcomers').people], [[kase], [], {}], 'everything else is gone');

        assert.match(await press('free'), /can write again/);
        await inTime(() => file('trap-channel').cases[0].shown);
        assert.deepStrictEqual(lifted, [null]);
        assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten[\s\S]*Trap channel:\*\* 1 case that is over/);
        assert.deepStrictEqual([file('trap-channel').cases, holding(ANA)], [[], ['forgotten.json']]);
        assert.match(edited.at(-1).embeds[0].description, /has deleted who it was/);
        assert.match(await press('yes'), /The bot has deleted this case/, 'an old question does nothing any more');
        assert.deepStrictEqual(file('trap-channel').cases, []);
    } finally { guild.members.me = null; members[CAL].roles.cache.delete('XYIAN OFFICIAL'); }
});
test('the file of the trap channel cannot be saved: the answer names it, and the next try finishes it', async () => {
    const [kase] = SAMPLES()['trap-channel'].cases;
    await setHer({ 'trap-channel': { cases: [kase] } });
    const { saveState } = store();
    store().saveState = (name, value) => name !== 'trap-channel' && saveState(name, value);
    try { assert.match(await forget(`<@${ANA}> real`), /^⚠️ \*\*Not finished[\s\S]*Could not be saved: `trap-channel\.json`\.[\s\S]*Still there:\*\*\n• \*\*Trap channel:\*\* 1 case that is over\n/); } finally { store().saveState = saveState; }
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    assert.deepStrictEqual([file('trap-channel').cases, holding(ANA)], [[], ['forgotten.json']]);
});
test('the file of the trap channel is put back from an old copy while the bot runs: it goes on with what it knows, without her', async () => {
    const [mine, , open] = SAMPLES()['trap-channel'].cases;
    await setHer({ 'trap-channel': { cases: [mine, open] } });
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    write('trap-channel', { cases: [mine] });
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    assert.deepStrictEqual(file('trap-channel').cases, [open], 'somebody else is still muted, and the officials still have to decide');
});
// ── the quiz ────────────────────────────────────────────────────────────────

const quizCounts = (id) => { const { quiz } = file('achievements').tracks, u = quiz && quiz.users[id]; return u ? [u.quizRounds, u.quizPerfect, u.quizWins] : null; };
const playersNow = () => file('quiz').open[0].players;
/** A clean start with the quizzes of the samples, in which she is. */
const setQuiz = async (more = {}) => setHer({ quiz: { ...samples.quiz, ...more }, achievements: { version: 1, rebuiltAt: 'x', tracks: {} } });

test('the quiz: looking shows it, and afterwards everything of hers is gone, also from `!quiz`, with the numbers as they were', async () => {
    await setQuiz();
    assert.deepStrictEqual(quizCounts(ANA), [4, 0, 2]);
    assert.match(await forget(`<@${ANA}>`), /• \*\*Quiz:\*\* their answers in 2 open quizzes, how many questions they had right in 2 closed quizzes \(the numbers stay, without who it was\), their counts \(4 quizzes finished, 0 with every answer right, 2 won\)\n/);
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten[\s\S]*• \*\*Quiz:\*\* their answers in 2 open quizzes/);
    assert.deepStrictEqual([holding(ANA), quizCounts(ANA), quizCounts(BEN)], [['forgotten.json'], null, [2, 0, 1]]);
    await boot();
    assert.deepStrictEqual([holding(ANA), quizCounts(ANA)], [['forgotten.json'], null], 'and a start does not bring it back');
    // `!quiz` shows the last result while none is open.
    await setQuiz({ open: [] });
    const shown = async () => { const [{ components }] = await say(BEN, '!quiz', { channel: LAB }); return JSON.stringify(components); };
    assert.ok((await shown()).includes(`<@${BEN}> and <@${ANA}> won with`));
    await forget(`<@${ANA}> real`);
    const last = await shown();
    assert.ok(last.includes('2 people played') && last.includes(`<@${BEN}> and 1 more won with`) && !last.includes(ANA), last);
});
test('she plays the open quiz again afterwards: saved like anybody\'s, shown in the result, and never counted. Deleted once more with the same command', async () => {
    await setQuiz();
    await forget(`<@${ANA}> real`);
    assert.match(await press(ANA, 'qz:z3:play'), /Read this first/, 'the bot does not know any more that she has played');
    for (const n of [0, 1]) await press(ANA, `qz:z3:${n}:1`);
    assert.deepStrictEqual(playersNow()[ANA], { name: 'ana_name', answers: [1, 1], uncounted: true });
    assert.deepStrictEqual(holding(ANA), ['forgotten.json', 'quiz.json']);
    await say(OWNER, '!quiz close real', { channel: LAB });
    await pause();
    assert.deepStrictEqual(file('quiz').past.at(-1).players.map((p) => p.id), [BEN, ANA]);
    assert.deepStrictEqual([file('quiz').players[ANA], quizCounts(ANA), quizCounts(BEN)], [undefined, null, [3, 0, 1]]);
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten[\s\S]*• \*\*Quiz:\*\* how many questions they had right in 1 closed quiz \(the number stays/);
    assert.deepStrictEqual(holding(ANA), ['forgotten.json']);
});
test('she answers while she is being forgotten, and the result is being posted at that moment: that ends first, and nothing of it is saved', async () => {
    await setQuiz();
    const slow = slowChannel('5');
    try {
        const closing = say(OWNER, '!quiz close real', { channel: LAB });
        await inTime(slow.isWaiting);
        let done = false;
        const forgetting = forgetAlone(`<@${ANA}> real`).then((text) => { done = true; return text; });
        await press(ANA, 'qz:z4:0:1');
        await pause(20);
        assert.ok(!done, 'the result can still go out');
        slow.open();
        await closing;
        assert.match(await forgetting, /^🧹 \*\*Forgotten/);
    } finally { slow.undo(); }
    await pause();
    assert.deepStrictEqual([holding(ANA), quizCounts(ANA), file('quiz').past.length, file('quiz').past.at(-1).players.map((p) => p.id)], [['forgotten.json'], null, 3, [BEN]]);
});
test('an old quiz.json is put back while the bot runs: it goes on with what it knows, without her', async () => {
    await setQuiz();
    const old = raw('quiz');
    await press(CAL, 'qz:z3:0:1');
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    fs.writeFileSync(at('data', 'quiz.json'), old);
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    assert.deepStrictEqual([Object.keys(playersNow()), holding(ANA)], [[BEN, CAL], ['forgotten.json']]);
});
test('the quiz cannot be saved: the answer names the file, and the next try finishes it', async () => {
    await setQuiz();
    const { saveState } = store();
    store().saveState = (name, value) => name !== 'quiz' && saveState(name, value);
    try { assert.match(await forget(`<@${ANA}> real`), /^⚠️ \*\*Not finished[\s\S]*Could not be saved: `quiz\.json`\.[\s\S]*Still there:\*\*\n• \*\*Quiz:/); } finally { store().saveState = saveState; }
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    assert.deepStrictEqual(holding(ANA), ['forgotten.json']);
});
test('a bot without a quiz: neither the command nor a start writes a file for one', async () => {
    fs.rmSync(at('data', 'quiz.json'));
    await setHer();
    assert.match(await forget(`<@${ANA}> real`), /^🧹 \*\*Forgotten/);
    await boot();
    assert.ok(!fs.existsSync(at('data', 'quiz.json')));
});
test('every file in data/ is one that lib/forget-member.js knows', () => {
    const F = require('../lib/forget-member');
    const names = Object.keys(everything()).filter((n) => !/before-restore/.test(n)).map((n) => n.replace(/\.json$/, ''));
    for (const name of names) assert.ok(F.STORES.includes(name) || name in F.NO_MEMBER_DATA || name === F.LIST_STORE, name);
    assert.ok(names.length > 14, String(names));
    assert.deepStrictEqual(file('game-night'), GAME_NIGHT);
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); real.log(`  ✓ ${name}`); }
        catch (e) { failed++; real.error(`  ✗ ${name}\n    ${e.message}`); }
    }
    real.log(`\n${tests.length - failed} passed${failed ? `, ${failed} FAILED` : ''}`);
    process.exit(failed ? 1 : 0);
})();
