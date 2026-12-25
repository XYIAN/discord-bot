'use strict';

// Drives the REAL message handler in bot.js for thank-you points. Run:
//   node xyian-bot-project/test/thanks.bot.test.js
//
// bot.js cannot be required on its own: it logs in and writes to data/. Here the
// login is a no-op, state lives in memory, there is no OpenAI key, and channels
// record what is sent to them. Everything between a member's message and
// channel.send() is the shipped code.
process.env.OPENAI_API_KEY = '';
process.env.DISCORD_TOKEN = 'test';
process.env.OWNER_ID = 'owner';
process.env.PORT = '0';

const assert = require('assert');
const { Client, Collection } = require('discord.js');
const stateStore = require('../lib/state-store');
const A = require('../lib/achievements');

const DEBUG = '1424329611969433703', FEED = '1547116531161497600', ARCH_AI = '1424322391160393790', GENERAL = 'general-id', RUNES = '1487582861912444979', DAB = '1540418122996121720', DAB_THREAD = 'dab-thread-id';
const saved = {};
/** The store as it is after a rebuild. bot.js keeps this very object, so a test can change what it finds in it. */
const store = A.rebuild(null, { community: { channels: { exclude: [] } } }, [], '2026-12-22T00:00:00Z');
stateStore.saveState = (name, value) => { saved[name] = JSON.parse(JSON.stringify(value)); return true; };
stateStore.loadState = (name, defaults) => (name === 'achievements' ? store : defaults);

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const quiet = {}; for (const k of ['log', 'warn']) { quiet[k] = console[k]; console[k] = () => {}; }
require('../lib/home-server').id = 'g';                 // the server these tests play in
require('../lib/draw-apart').drawApart = async () => { throw new Error('nothing is drawn in this test'); };     // so `!rank` answers in words. With its card: rank-card.bot.test.js
require('../bot.js');
for (const k of ['log', 'warn']) console[k] = quiet[k];

// ── a small Discord ─────────────────────────────────────────────────────────

const sent = [];                                      // everything the bot posts, anywhere
const savedPoints = () => (saved.achievements ? Object.values(saved.achievements.tracks.community.users).reduce((n, u) => n + (u.thanked || 0), 0) : 0);
const channelNamed = (id, name) => ({ id, name, type: 0, isThread: () => false, sendTyping: async () => {},
    send: async (payload) => { sent.push({ to: id, savedBy: savedPoints(), ...(typeof payload === 'string' ? { content: payload } : payload) }); return { id: 'sent', react: async () => {} }; } });
const channels = { [DEBUG]: channelNamed(DEBUG, 'debug-logs'), [FEED]: channelNamed(FEED, 'achievements'), [ARCH_AI]: channelNamed(ARCH_AI, 'arch-ai'), [GENERAL]: channelNamed(GENERAL, 'general'), [RUNES]: channelNamed(RUNES, 'rune-and-gear-builds'),
    [DAB]: channelNamed(DAB, 'dab-corner'), [DAB_THREAD]: { ...channelNamed(DAB_THREAD, 'a thread'), isThread: () => true, parentId: DAB } };
client.channels.fetch = async (id) => { if (!channels[id]) throw new Error('Unknown Channel'); return channels[id]; };

const mentorRole = { id: 'r-mentor', name: 'Arch Mentor' }, aiRole = { id: 'r-ai', name: 'AI Enabled' };
const roles = new Collection([[mentorRole.id, mentorRole], [aiRole.id, aiRole]]);
const members = {};
function member(id, displayName, held = []) {
    const cache = new Collection(held.map((r) => [r.id, r]));
    const user = { id, username: `${id}_name`, bot: false, send: async (p) => { sent.push({ to: `dm:${id}`, ...p }); }, displayAvatarURL: () => 'https://example.com/a.png' };
    members[id] = { id, displayName, user, roles: { cache, add: async (r) => { cache.set(r.id, r); } }, permissions: { has: () => false } };
    return members[id];
}
const guild = { id: 'g', channels: { cache: new Collection(), fetch: async () => null }, members: { fetch: async (id) => { if (!members[id]) throw new Error('Unknown Member'); return members[id]; } }, roles: { cache: roles } };
const elder = { id: 'elder', username: 'elder', bot: true };
let t = Date.parse('2026-12-22T20:00:00Z'), id = 1;
function build({ from, text, replied = null, mentions = [], channel = GENERAL, at = (t += 61000) }) {
    return {
        id: String(id++), author: members[from].user, member: members[from], guild, guildId: 'g', channel: channels[channel], content: text,
        createdTimestamp: at, webhookId: null, system: false, partial: false, reference: replied ? { messageId: 'm0' } : null, attachments: new Collection(), embeds: [], reactions: { cache: new Collection() },
        mentions: { repliedUser: replied && (replied.user || replied), users: new Collection(mentions.map((u) => [u.id, u.user || u])), members: new Collection() },
        reply: async (payload) => { sent.push({ to: channel, reply: true, ...(typeof payload === 'string' ? { content: payload } : payload) }); return { id: 'r', react: async () => {} }; },
    };
}
async function deliver(m) {
    sent.length = 0;
    for (const fn of client.listeners('messageCreate')) await fn(m);
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));      // the bot does not wait for the post about a new badge
    return sent.slice();
}
const say = (what) => deliver(build(what));
const inChannel = (posts, id) => posts.filter((p) => p.to === id);
const DAY = 86400e3;

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

member('ana', 'Ana', [aiRole]); member('ben', '@everyone **Ben**'); member('cal', 'Cal', [aiRole]); member('dee', 'Dee');

test('a thank-you gets one message in the same channel, which pings nobody', async () => {
    await say({ from: 'ana', text: 'hello all' });
    const posts = await say({ from: 'ana', text: 'ty!', replied: members.ben });
    const here = inChannel(posts, GENERAL);
    assert.strictEqual(here.length, 1, JSON.stringify(posts));
    assert.match(here[0].content, /got a thank-you point! 1 so far\.\n🪖 New badge: \*\*Battle Buddy\*\*/, 'the badge is in the same message');
    assert.deepStrictEqual(here[0].allowedMentions, { parse: [] });
    assert.ok(!here[0].reply, 'a reply would ping the person who said thanks');
    assert.strictEqual(inChannel(posts, FEED).length, 1, '#achievements still lists the badge');
});
test('the daily cap is silent', async () => {
    assert.deepStrictEqual(await say({ from: 'ana', text: 'thanks again', replied: members.ben }), []);
});
test('a loose thanks, a no-thanks, a thanks to a bot and one that names two are silent', async () => {
    assert.deepStrictEqual(await say({ from: 'cal', text: 'hi' }).then(() => say({ from: 'cal', text: 'thanks' })), []);
    assert.deepStrictEqual(await say({ from: 'cal', text: 'no thanks', replied: members.ben }), []);
    assert.deepStrictEqual(await say({ from: 'cal', text: 'thanks', replied: elder }), []);
    assert.deepStrictEqual(await say({ from: 'cal', text: 'thanks', mentions: [members.ana, members.ben] }), []);
});
test('the point and the cap are saved before anything is posted', async () => {
    const before = savedPoints();
    const posts = await say({ from: 'cal', text: 'cheers', replied: members.dee });
    assert.strictEqual(posts[0].savedBy, before + 1, 'a crash in between must lose the message, not the point');
    assert.ok(Object.values(saved.achievements.thanksToday).flat().includes('cal>dee'));
});
test('until past thank-yous are replayed the message leaves out the total', async () => {
    const stats = store.rebuiltStats; delete store.rebuiltStats;       // as the store is right after this release deploys
    try { assert.strictEqual(inChannel(await say({ from: 'dee', text: 'ty', replied: members.ben }), GENERAL)[0].content, '🙏 **@everyone \\*\\*Ben\\*\\*** got a thank-you point!'); }
    finally { store.rebuiltStats = stats; }
});
test('until then !rank and !achievements say that older ones are missing', async () => {
    const stats = store.rebuiltStats; delete store.rebuiltStats;
    try { for (const text of ['!rank', '!achievements']) assert.match(JSON.stringify((await say({ from: 'ben', text }))[0].embeds), /Thank-you points: \*\*2\*\* \(older ones are still being added\)/); }
    finally { store.rebuiltStats = stats; }
});
test('the fifth point grants Arch Mentor and still makes one message in the channel', async () => {
    let posts;
    const start = t;
    for (let d = 1; d <= 3; d++) posts = await say({ from: 'ana', text: 'thx', replied: members.ben, at: start + d * DAY, channel: RUNES });
    t = start + 3 * DAY;
    const here = inChannel(posts, RUNES);
    assert.strictEqual(here.length, 1);
    assert.match(here[0].content, /5 so far\.\n🎯 New badge and role: \*\*Arch Mentor\*\*/);
    assert.ok(members.ben.roles.cache.has(mentorRole.id));
    assert.ok(posts.some((p) => p.to === 'dm:ben'), 'the usual unlock DM');
});
test('said in #achievements itself, the badge is not posted a second time there', async () => {
    const posts = await say({ from: 'ana', text: 'thanks', replied: member('fay', 'Fay'), channel: FEED });
    assert.strictEqual(inChannel(posts, FEED).length, 1);
    assert.match(inChannel(posts, FEED)[0].content, /Battle Buddy/);
});
test('when #achievements is gone the badge does not fall back to a second message either', async () => {
    const feed = channels[FEED]; delete channels[FEED];
    try { assert.strictEqual(inChannel(await say({ from: 'cal', text: 'thanks', replied: members.ana }), GENERAL).length, 1); }
    finally { channels[FEED] = feed; }
});
test('#dab-corner and its threads: the point, the role and the DM happen, and nothing is said there', async () => {
    member('jo', 'Jo');
    for (const from of ['kim', 'lou', 'mia', 'ned']) member(from, from);
    const thankJo = (from, channel) => say({ from, text: 'thanks', replied: members.jo, channel });
    const count = () => saved.achievements.tracks.community.users.jo.thanked;
    for (const from of ['kim', 'lou']) await say({ from, text: 'hi', channel: DAB });       // their own first-post badges are not the point here

    const first = await thankJo('kim', DAB);
    assert.strictEqual(count(), 1, 'it still counts for Community');
    assert.deepStrictEqual(inChannel(first, DAB), []);
    assert.strictEqual(inChannel(first, FEED).length, 1, '#achievements still lists Battle Buddy');
    assert.match(JSON.stringify(inChannel(first, FEED)[0].embeds), /Battle Buddy/);
    assert.ok(!JSON.stringify(first).includes(DAB), 'and neither that post nor the DM says where');
    assert.ok(first.some((p) => p.to === 'dm:jo'));

    await thankJo('lou', DAB_THREAD);
    assert.strictEqual(count(), 2);
    await thankJo('mia', GENERAL); await thankJo('ned', GENERAL);
    const start = t;
    const fifth = await say({ from: 'kim', text: 'ty', replied: members.jo, channel: DAB_THREAD, at: start + DAY });
    t = start + DAY;
    assert.strictEqual(count(), 5);
    assert.ok(members.jo.roles.cache.has(mentorRole.id), 'Arch Mentor is granted');
    assert.deepStrictEqual(fifth.filter((p) => p.to === DAB || p.to === DAB_THREAD), []);
    assert.match(JSON.stringify(inChannel(fifth, FEED)[0].embeds), /Arch Mentor/);
    assert.ok(!JSON.stringify(fifth).includes(DAB_THREAD), 'a thread is not named either');
});
test('#dab-corner stays quiet when #achievements is gone, instead of getting the badge post itself', async () => {
    const feed = channels[FEED]; delete channels[FEED];
    try { assert.deepStrictEqual(inChannel(await say({ from: 'kim', text: 'thanks', replied: member('oli', 'Oli'), channel: DAB }), DAB), []); }
    finally { channels[FEED] = feed; }
    assert.strictEqual(saved.achievements.tracks.community.users.oli.thanked, 1);
});
test('commands in #dab-corner and its threads show nothing about thanks; elsewhere they do', async () => {
    A.ensureUser(store, 'community', 'kim', 'kim').unlocked.fixture = 'x';                  // !spotlight is a perk
    const names = Object.values(A.CATALOG).filter((a) => a.stat === 'thanked').map((a) => a.name);
    const about = new RegExp(['thank', '🙏', ...names].join('|'), 'i');
    assert.strictEqual(names.length, 6);
    const run = async (text, channel) => {
        const posts = inChannel(await say({ from: 'kim', text: `${text} <@jo>`, mentions: [members.jo], channel }), channel);
        assert.strictEqual(posts.length, 1, `${text} answers in ${channel}`);
        return JSON.stringify(posts[0].embeds);
    };
    for (const text of ['!rank', '!level', '!achievements', '!badges', '!spotlight']) {
        assert.match(await run(text, GENERAL), about, `${text} elsewhere`);
        for (const channel of [DAB, DAB_THREAD]) assert.doesNotMatch(await run(text, channel), about, `${text} in ${channel}`);
    }
    // The totals shrink too: "2 of 90" beside a list of none would give it away.
    const badges = (json) => json.match(/Badges: \*\*(\d+)\/(\d+)/).slice(1).map(Number);
    const [had, of] = badges(await run('!rank', GENERAL));
    assert.deepStrictEqual(badges(await run('!rank', DAB)), [had - 2, of - 6]);
});
test('elsewhere the #achievements post still says where it happened', async () => {
    const posts = await say({ from: 'kim', text: 'thanks', replied: member('pat', 'Pat'), channel: RUNES });
    assert.ok(JSON.stringify(inChannel(posts, FEED)[0].embeds).includes(`in <#${RUNES}>`));
});
test('#arch-ai: thanks to a member brings no AI answer, with or without AI access', async () => {
    const withAccess = await say({ from: 'cal', text: 'thanks! which rune next?', replied: members.dee, channel: ARCH_AI });
    assert.deepStrictEqual(inChannel(withAccess, ARCH_AI).map((p) => p.content), ['🙏 **Dee** got a thank-you point! 2 so far.']);
    await say({ from: 'dee', text: 'hi' });
    const without = await say({ from: 'dee', text: 'thanks <@cal>', mentions: [members.cal], channel: ARCH_AI });
    assert.strictEqual(inChannel(without, ARCH_AI).length, 1, 'no "you need the AI Enabled role" notice');
    assert.match(inChannel(without, ARCH_AI)[0].content, /Cal\*\* got a thank-you point/);
});
test('#arch-ai: a request in a reply is a question, not a thank-you', async () => {
    member('rae', 'Rae', [aiRole]);
    client.user = elder;                               // @mentioned below: without that, a reply to a member is not for the bot
    const posts = await say({ from: 'rae', text: "<@elder> I'd appreciate it if someone told me the best rune for Oracle", replied: members.dee, mentions: [elder], channel: ARCH_AI });
    assert.ok(posts.some((p) => JSON.stringify(p.embeds || '').includes('AI features are currently offline')), 'reached the Q&A path');
    assert.ok(!posts.some((p) => /thank-you point/.test(p.content || '')));
});
test('#arch-ai: a capped thanks is silent too, not passed on to the model', async () => {
    assert.deepStrictEqual(await say({ from: 'cal', text: 'ty', replied: members.dee, channel: ARCH_AI }), []);
    assert.deepStrictEqual(await say({ from: 'dee', text: 'ty', replied: members.cal, channel: ARCH_AI }), []);
});
test('#arch-ai: questions still reach the bot, and the access notice still shows', async () => {
    const asked = await say({ from: 'cal', text: 'best rune for Oracle?', channel: ARCH_AI });
    assert.ok(asked.some((p) => p.reply && JSON.stringify(p.embeds).includes('AI features are currently offline')), 'reached the Q&A path');
    const gated = await say({ from: 'dee', text: 'best rune for Oracle?', channel: ARCH_AI });
    assert.ok(gated.some((p) => p.reply && JSON.stringify(p.embeds).includes('AI Enabled')));
});
test('!rank and !achievements show the count', async () => {
    const rank = await say({ from: 'ben', text: '!rank' });
    assert.match(JSON.stringify(rank[0].embeds), /Thank-you points: \*\*5\*\*/);
    const badges = await say({ from: 'ben', text: '!achievements' });
    assert.match(JSON.stringify(badges[0].embeds), /Thank-you points: \*\*5\*\*/);
    const nobody = await say({ from: 'dee', text: '!rank', mentions: [member('eve', 'Eve')] });
    assert.match(JSON.stringify(nobody[0].embeds), /Thank-you points: \*\*0\*\*/);
});

const page = (messages) => new Collection(messages.map((m) => [m.id, m]));
/** Runs an owner's rebuild to its end and returns every post made meanwhile. */
async function rebuild(text, channel = GENERAL) {
    await say({ from: 'owner', text, channel });
    const done = () => sent.find((p) => p.reply && /Rebuild (\(dry run\) )?done/.test(p.content || ''));
    for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 5));
    assert.ok(done(), JSON.stringify(sent.map((p) => p.content)));
    return sent;
}
member('owner', 'Owner');

test('a point given as the first rebuild ends never says "1 so far" to somebody with more', async () => {
    delete store.rebuiltStats;                         // the first rebuild since the release
    member('quin', 'Quin'); member('late', 'Late');
    const past = ['kim', 'lou', 'mia'].map((from) => build({ from, text: 'thanks', replied: members.quin }));
    const fetch = guild.members.fetch;
    let slow = false, lookup;
    // An uncached member is a request to Discord. This one takes until after the rebuild has replaced the state.
    guild.members.fetch = async (id) => { if (slow && id === 'quin') await new Promise((r) => setTimeout(r, 60)); return fetch(id); };
    channels[GENERAL].messages = { fetch: async () => page(past) };
    channels[RUNES].messages = { fetch: async () => {
        slow = true;
        const m = build({ from: 'late', text: 'ty', replied: members.quin });
        lookup = Promise.all(client.listeners('messageCreate').map((fn) => fn(m)));
        return page([]);
    } };
    guild.channels.cache.set(GENERAL, channels[GENERAL]).set(RUNES, channels[RUNES]);
    try {
        await rebuild('!achievements rebuild');
        await lookup;
    } finally { guild.members.fetch = fetch; }
    assert.strictEqual(saved.achievements.tracks.community.users.quin.thanked, 4);
    const said = inChannel(sent, GENERAL).map((p) => p.content).filter((c) => /thank-you point!/.test(c || ''));
    assert.deepStrictEqual(said, ['🙏 **Quin** got a thank-you point!\n🪖 New badge: **Battle Buddy**']);
});
test('a thank-you said while a rebuild runs is kept, counted once, and still uses up the day', async () => {
    member('gus', 'Gus'); member('hal', 'Hal'); member('ida', 'Ida');
    const past = build({ from: 'hal', text: 'thanks', replied: members.gus });
    const inRunes = build({ from: 'ida', text: 'thx', replied: members.gus, channel: RUNES, at: past.createdTimestamp + 2000 });
    channels[GENERAL].messages = { fetch: async () => page([past]) };
    // #general has been read by now. Two more arrive: one there, which the walk missed, and one here, which it will also see.
    channels[RUNES].messages = { fetch: async () => { await deliver(build({ from: 'ana', text: 'ty', replied: members.gus, at: past.createdTimestamp + 1000 })); await deliver(inRunes); return page([inRunes]); } };
    guild.channels.cache.set(GENERAL, channels[GENERAL]).set(RUNES, channels[RUNES]);
    await rebuild('!achievements rebuild');
    assert.strictEqual(saved.achievements.tracks.community.users.gus.thanked, 3, 'one from history, one the walk missed, one it saw twice');
    assert.deepStrictEqual(await say({ from: 'ana', text: 'ty again', replied: members.gus, at: past.createdTimestamp + 3000 }), []);
});
test('the rebuild summary names no thank-you badge when it is asked for in #dab-corner; #debug-logs has it all', async () => {
    channels[GENERAL].messages = { fetch: async () => page([build({ from: 'hal', text: 'thanks', replied: members.gus })]) };
    channels[RUNES].messages = { fetch: async () => page([]) };
    for (const [channel, shown] of [[GENERAL, true], [DAB, false], [DAB_THREAD, false]]) {
        const posts = await rebuild('!achievements rebuild dry', channel);
        const answer = inChannel(posts, channel).map((p) => p.content).join('\n');
        assert.match(answer, /First Words/);
        assert.strictEqual(/Battle Buddy|Arch Mentor/.test(answer), shown, answer);
        assert.match(inChannel(posts, DEBUG).map((p) => p.content).join('\n'), /Battle Buddy/);
    }
});
test('the deploy notice asks the engine what still waits for a rebuild, tracks and stats alike', () => {
    // The boot code posts to Discord and merges knowledge, so this one reads the source.
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'bot.js'), 'utf8');
    assert.match(src, /const notReplayed = achievements\.waitingForRebuild\(achievementState, TRACKS\);/);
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
