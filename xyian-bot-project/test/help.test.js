'use strict';

// The texts of `!help` (lib/help.js): every command is in a section, nothing is in there that does not exist, and all of
// it fits into what Discord takes. Run:
//   node xyian-bot-project/test/help.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const H = require('../lib/help');
const M = require('../lib/menu');
const { all } = require('./fixtures/help');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const bot = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8');
/** The commands as bot.js knows them, with the names that do the same together: [['rank', 'level'], …]. */
function commandsOf(source) {
    const list = source.slice(source.indexOf('        switch (cmd) {'));
    const groups = [];
    for (const line of list.slice(0, list.indexOf('\n        }\n')).split('\n')) {
        const word = /^ {12}case '([^']+)':/.exec(line)?.[1];
        if (word && groups.open) groups.at(-1).push(word);
        else if (word) groups.push([word]);
        if (line.trim()) groups.open = Boolean(word) && line.trim().endsWith(':');
    }
    return groups.map((g) => [...g]);
}
const linesOf = (section) => section.blocks.flatMap((b) => b.lines);
const wordsIn = (text) => [...text.matchAll(/`!([a-z][a-z-]*)/g)].map((m) => m[1]);
const FULL = { webPages: true, secret: 'the secret line' };
const nodes = (list) => (list || []).flatMap((c) => [c, ...nodes(c.components)]);
const length = (embeds) => embeds.reduce((n, e) => n + (e.title || '').length + e.description.length, 0);

const groups = commandsOf(bot);
test('the list of commands was found in bot.js, with the names that do the same', () => {
    assert.ok(groups.length >= 45, String(groups.length));
    for (const group of [['rank', 'level'], ['leaderboard', 'lb'], ['achievements', 'badges'], ['help'], ['menu'], ['setupreaction']]) assert.ok(groups.some((g) => g.join() === group.join()), `${group}: ${JSON.stringify(groups)}`);
});
test('EVERY command that bot.js knows is in a section', () => {
    const named = new Set(Object.values(all(FULL)).flatMap((s) => wordsIn(linesOf(s).join('\n'))));
    assert.deepStrictEqual(groups.filter((g) => !g.some((word) => named.has(word))), []);
});
test('every command in a section exists', () => {
    const known = new Set(groups.flat());
    for (const [key, section] of Object.entries(all(FULL))) assert.deepStrictEqual(wordsIn(linesOf(section).join('\n')).filter((word) => !known.has(word)), [], key);
});
test('everything that `!help` of v3.61.1 named is still there', () => {
    const before = ['ping', 'help', 'menu', 'contributors', 'contributions', 'rank', 'level', 'leaderboard', 'lb', 'lb cross', 'achievements', 'badges', 'record', 'records', 'motm', 'herovote', 'picvote', 'picvote history', 'quiz', 'cheer', 'spotlight', 'invite-ai',
        'suggest', 'addfact', 'opinion', 'faq', 'listfacts', 'listopinions', 'removefact', 'removeopinion', 'suggestions', 'edit', 'approve', 'reject', 'records pending', 'approve R', 'reject R', 'waiting', 'waiting @user', 'grant', 'verify', 'newxy', 'newpxy', 'reconcile', 'role', 'timeout', 'untimeout',
        'picvote hide', 'usage', 'kick', 'ban', 'unban', 'removerecord', 'setupreaction', 'recruit', 'post-guild-requirements', 'reset', 'herovote preview', 'lanes', 'lanes preview', 'picvote new', 'picvote start', 'picvote edit', 'picvote page', 'picvote collect', 'quiz test', 'giveaway',
        'ai status', 'ai on', 'ai off', 'post-changelog', 'achievements rebuild', 'achievements recalibrate', 'motm preview', 'herovote on', 'lanes on', 'quiz on', 'events', 'forget @user', 'forget @user real'];
    const text = Object.values(all(FULL)).flatMap(linesOf).join('\n');
    assert.deepStrictEqual(before.filter((command) => !text.includes(`\`!${command}`)), []);
});
test('what is for a message, under "Apps", has no command to type, so its line says how to get there', () => {
    const { ai, officials } = all(FULL);
    assert.match(linesOf(ai).join('\n'), /Hold their message .*\*\*Apps\*\*, then \*\*Save for Arch AI\*\*/);
    assert.match(linesOf(officials).join('\n'), /`!questions`: What Arch AI could not answer/);
    assert.ok(bot.includes('savedAnswers.command'), 'the command is in the list of createAppCommands');
});
test('what only the owner can do is in no other section, and neither is what only officials can', () => {
    const { members, ai, contributors, officials, owner } = Object.fromEntries(Object.entries(all(FULL)).map(([key, s]) => [key, linesOf(s).join('\n')]));
    for (const command of ['!ai on', '!post-changelog', '!forget', '!events', '!quiz on', '!achievements rebuild']) {
        assert.ok(owner.includes(command), command);
        for (const text of [members, ai, contributors, officials]) assert.ok(!text.includes(command), command);
    }
    for (const command of ['!ban', '!menu post', '!verify', '!picvote new']) {
        assert.ok(officials.includes(command), command);
        for (const text of [members, ai, contributors, owner]) assert.ok(!text.includes(command), command);
    }
});
test('the secret line is at the end of the section for the owner, and gone without it', () => {
    assert.strictEqual(linesOf(all(FULL).owner).at(-1), 'the secret line');
    for (const key of ['members', 'ai', 'contributors', 'officials']) assert.ok(!linesOf(all(FULL)[key]).includes('the secret line'));
    assert.ok(!JSON.stringify(all()).includes('the secret line'));
});
test('the section for the owner opens for the owner only', () => {
    const sections = all(FULL), refused = H.section(sections, 'owner', { isOwner: false });
    assert.deepStrictEqual([refused.content, refused.embeds], [H.text.ownerOnly(), []]);
    assert.ok(!JSON.stringify(refused).includes('forget'));
    assert.match(H.section(sections, 'owner', { isOwner: true }).embeds[0].description, /`!forget @user`/);
    for (const key of ['members', 'ai', 'contributors', 'officials']) assert.ok(H.section(sections, key, { isOwner: false }).embeds[0].description.length > 100, key);
});
test('web pages are only named when there are any', () => {
    assert.match(linesOf(all(FULL).officials).join('\n'), /public web page[^]*`!picvote page`/);
    assert.doesNotMatch(linesOf(all().officials).join('\n'), /web page|picvote page/);
});
test('bot.js can add lines to every section, and / commands to the list', () => {
    const extra = { taps: [['newthing', 'Does something new']], members: ['m1'], ai: ['a1'], contributors: ['c1'], officials: ['o1', 'o2'], owner: ['w1'] };
    const sections = all({ extra });
    for (const [key, lines] of Object.entries({ members: ['m1'], ai: ['a1'], contributors: ['c1'], officials: ['o1', 'o2'], owner: ['w1'] })) assert.deepStrictEqual(linesOf(sections[key]).slice(-lines.length), lines, key);
    assert.ok(linesOf(sections.members).includes('/newthing Does something new'));
    assert.match(JSON.stringify(H.overview({ all: sections, mention: (n) => `/${n}`, legalUrl: 'x', more: extra.taps })), /\/newthing Does something new/);
    assert.match(bot, /const HELP_EXTRA = \{ taps: \[[^\]]*[^\n]*members: \[/);
});
test('every section fits into one message, also with 2,000 characters more, and no line is cut', () => {
    const extra = Object.fromEntries(['members', 'ai', 'contributors', 'officials', 'owner'].map((key) => [key, Array.from({ length: 20 }, (_, i) => `${key} ${i} `.padEnd(99, 'x'))]));
    for (const options of [FULL, { ...FULL, extra }]) for (const [key, section] of Object.entries(all(options))) {
        const embeds = H.embeds(section);
        assert.ok(embeds.length <= 10 && embeds.every((e) => e.description.length <= 4096) && length(embeds) <= 6000, `${key}: ${length(embeds)} characters`);
        const shown = embeds.map((e) => e.description).join('\n').split('\n');
        for (const line of linesOf(section)) assert.ok(shown.includes(line) || shown.includes(`- ${line}`), line);
    }
    assert.ok(H.embeds(all({ ...FULL, extra }).officials).length > 1, 'and the long one was split, or this proves nothing');
});
test('the overview: what a member can do, a way to get access, the menu, the sections, and both legal pages', () => {
    const post = H.overview({ all: all(), mention: (name) => `</${name}:1>`, legalUrl: 'https://legal.example' }), found = nodes(post.components);
    const text = found.filter((c) => c.type === 10).map((c) => c.content).join('\n');
    for (const { name } of M.COMMANDS) assert.ok(text.includes(`</${name}:1>`), name);
    assert.match(text, /No access\? Type 🤖 in <#\d+>/);
    assert.match(text, /xy-elder-privacy\.md[^]*xy-elder-terms\.md/);
    assert.deepStrictEqual(found.filter((c) => c.custom_id).map((c) => c.custom_id), ['mn:menu', 'mn:help']);
    assert.deepStrictEqual(found.find((c) => c.type === 3).options.map((o) => o.label), ['Members', 'Arch AI', 'Contributors', 'Officials', 'Owner']);
    assert.ok(text.length < 1000, `${text.length} characters: it is short`);
    assert.deepStrictEqual([post.flags, post.content, post.embeds], [1 << 15, undefined, undefined], 'Discord takes no other text next to these components');
});
test('the names in the menu of sections are within what Discord takes', () => {
    for (const o of nodes([H.select(all(FULL), 'ai')]).find((c) => c.type === 3).options) assert.ok(o.label.length <= 100 && o.description.length <= 60 && o.value.length <= 100, o.label);
    assert.deepStrictEqual(nodes([H.select(all(), 'ai')]).find((c) => c.type === 3).options.filter((o) => o.default).map((o) => o.value), ['ai']);
});
test('no dash as punctuation, in no text', () => {
    assert.doesNotMatch(JSON.stringify([all(FULL), H.overview({ all: all(), mention: String, legalUrl: 'x' }), H.text.ownerOnly()]), /[—–]| - /);
});

let failed = 0;
for (const [name, fn] of tests) {
    try { fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.message}`); }
}
console.log(failed ? `\n${failed} failed` : `\nAll ${tests.length} passed`);
process.exitCode = failed ? 1 : 0;
