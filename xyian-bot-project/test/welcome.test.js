'use strict';

// What somebody reads who has just joined. Run:
//   node xyian-bot-project/test/welcome.test.js
//
// Short is the point of these texts, so their length is a test. And Discord has limits: a
// private message over them is refused, and nobody would notice, because a member who takes
// no private messages looks the same.

const assert = require('assert');
const { EmbedBuilder } = require('discord.js');
const welcome = require('../lib/welcome');
const guildReqs = require('../lib/guild-requirements');

const NEWCOMER = '123456789012345678', POST = 'https://discord.com/channels/987654321098765432/1/2';
const SAMPLE = { memberMention: `<@${NEWCOMER}>`, username: 'TestPlayer', emoji: '🤖', guildId: '987654321098765432', postUrl: POST };
const post = welcome.publicWelcome(SAMPLE), dm = welcome.dmWelcome(SAMPLE), dmWithoutPost = welcome.dmWelcome({ ...SAMPLE, postUrl: null });
/** Words as somebody counts them: a channel, a name and a link are one, an emoji alone is none. */
const words = (text) => text.replace(/<[#@]\d+>/g, 'x').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const channelsIn = (text) => [...text.matchAll(/<#(\d+)>/g)].map(([, id]) => Object.keys(welcome.CHANNELS).find((key) => welcome.CHANNELS[key].id === id) || id);

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

console.log('welcome.test.js');

test('the post in #general stays within 85 words, the private message within 170', () => {
    assert.ok(words(post.description) <= 85, `${words(post.description)} words`);
    for (const { description } of [dm, dmWithoutPost]) assert.ok(words(description) <= 170, `${words(description)} words`);
});
test('Discord accepts both, also with the longest name', () => {
    const long = { ...SAMPLE, username: 'x'.repeat(32) };
    for (const w of [welcome.publicWelcome(long), welcome.dmWelcome(long)]) assert.doesNotThrow(() => new EmbedBuilder().setTitle(w.title).setDescription(w.description).setFooter({ text: w.footer }).toJSON());
});
test('nothing is missing in the texts', () => {
    for (const w of [post, dm, dmWithoutPost]) assert.doesNotMatch(`${w.title}${w.description}${w.footer}`, /undefined|null|\[object Object\]|NaN/);
});
test('the post says exactly what Kyle approved', () => {
    const [cross, ai, guilds, rules] = ['crossServer', 'archAi', 'guildRecruit', 'rules'].map((key) => `<#${welcome.CHANNELS[key].id}>`);
    assert.strictEqual(post.title, 'Welcome to Arch 2 Addicts, TestPlayer!');
    assert.strictEqual(post.description, `Hi <@${NEWCOMER}>, good to have you here!\n\n` +
        `- Meet everybody in ${cross}.\n- Ask our AI in ${ai}. For access, tap 🤖 under this post.\n` +
        `- Want to join a guild? Write your power in ${guilds}.\n- Please read the rules: ${rules}\n\n` +
        "XYIAN OFFICIAL and ProjectXY both take applications. If XYIAN is full, you go on its waitlist, or, from 8M power on, you join ProjectXY right away. If the game says you don't meet the server conditions, your server is out of our range.");
    assert.strictEqual(welcome.hello(NEWCOMER), `👋 Say hi to <@${NEWCOMER}>! What is your power, and who is your main hero?`);
});
test('the post has three places to go and the rules', () => {
    assert.deepStrictEqual(channelsIn(post.description), ['crossServer', 'archAi', 'guildRecruit', 'rules']);
});
test('the private message: where people talk, the AI, the rules, the guilds, the ⚔️', () => {
    assert.deepStrictEqual(channelsIn(dm.description), ['crossServer', 'archAi', 'rules', 'archAi']);
    assert.ok(dm.description.includes(`https://discord.com/channels/${SAMPLE.guildId}/${welcome.CHANNELS.guildRecruit.id}.`), 'a full link to the guild channel');
    assert.match(dm.description, /already\?\*\* Tap ⚔️ under this message/);
    assert.ok(dm.description.includes(guildReqs.guildsInShort()));
});
test('the private message ends with a short thank-you', () => {
    assert.match(dm.description.split('\n').at(-1), /^💜 Thank you/);
});
test('AI access is explained once in each, in the same words, and leads to the same 🤖', () => {
    const line = (w) => w.description.split('\n').filter((l) => l.includes('🤖')).map((l) => l.slice(l.indexOf('For access')));
    assert.strictEqual(line(post).length, 1);
    assert.deepStrictEqual(line(dm).map((l) => l.replace(`[your welcome post](${POST})`, 'this post')), line(post));
    assert.ok(![post, dm].some((w) => w.footer.includes('🤖')), 'not a second time in the footer');
    assert.ok(line(dmWithoutPost)[0].endsWith(`under the pinned message in <#${welcome.CHANNELS.communityAi.id}>.`), 'without a welcome post there is still a 🤖 somewhere');
});
test('channel ids look like Discord ids', () => {
    for (const [key, c] of Object.entries(welcome.CHANNELS)) assert.match(c.id, /^\d{17,20}$/, key);
});

test('a join DM is recognized by its author and title, also years later', () => {
    // The ⚔️ under it has to work on the ones members got since March 2026, whose ids were
    // not saved. So the title is pinned here word for word.
    const old = { author: { id: 'elder' }, embeds: [{ title: 'Welcome to Arch 2 Addicts!', description: 'Hey x, thanks for joining — seriously.' }] };
    const now = { author: { id: 'elder' }, embeds: [{ title: dm.title, description: dm.description }] };
    for (const message of [old, now]) assert.ok(welcome.isDmWelcome(message, 'elder'));
    assert.ok(!welcome.isDmWelcome({ ...old, author: { id: 'somebody' } }, 'elder'));
    assert.ok(!welcome.isDmWelcome({ ...old, embeds: [] }, 'elder'));
});
test('the post in #general is known again by its member, and only by that one', () => {
    const message = { embeds: [{ title: post.title, description: post.description }] };
    assert.ok(welcome.isPublicWelcome(message, NEWCOMER));
    assert.ok(!welcome.isPublicWelcome(message, NEWCOMER.slice(0, -1)));
    assert.ok(!welcome.isPublicWelcome({ embeds: [{ title: '🔄 Daily Reset Reminder!', description: `<@${NEWCOMER}>` }] }, NEWCOMER));
    assert.ok(!welcome.isPublicWelcome({}, NEWCOMER));
});
test('a post in #general is known as one of ours, also one from before v3.54.0: the 🤖 under it gives the role', () => {
    const old = { author: { id: 'elder' }, embeds: [{ title: 'Welcome to Arch 2 Addicts, x!', description: 'Hey <@1>! Glad to have you here.' }] };
    for (const message of [old, { ...old, embeds: [{ title: post.title }] }]) assert.ok(welcome.isWelcomePost(message, 'elder'));
    assert.ok(!welcome.isWelcomePost({ ...old, author: { id: 'somebody' } }, 'elder'));
    assert.ok(!welcome.isWelcomePost({ ...old, embeds: [{ title: dm.title }] }, 'elder'), 'not the private message');
    assert.ok(!welcome.isWelcomePost({ ...old, embeds: [] }, 'elder'));
});
test('so is the line in #cross-server', () => {
    assert.strictEqual(welcome.hello(NEWCOMER), `👋 Say hi to <@${NEWCOMER}>! What is your power, and who is your main hero?`);
    assert.ok(welcome.isHello({ content: welcome.hello(NEWCOMER) }, NEWCOMER));
    assert.ok(!welcome.isHello({ content: welcome.hello(NEWCOMER) }, NEWCOMER.slice(0, -1)));
    assert.ok(!welcome.isHello({ content: `thanks <@${NEWCOMER}>` }, NEWCOMER));
});

console.log(`\n${passed} passed`);
