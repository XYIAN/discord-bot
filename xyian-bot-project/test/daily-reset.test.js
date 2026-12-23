'use strict';

// The whole daily reset post. Run:
//   node xyian-bot-project/test/daily-reset.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EmbedBuilder } = require('discord.js');
const { buildDailyReset, TITLE } = require('../lib/daily-reset');
const { SHARED } = require('../lib/guild-requirements');
const knowledge = require('../data/knowledge.json');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

const at = (iso) => Date.parse(iso);
const build = (iso, over) => buildDailyReset({ now: at(iso), knowledge, archAiChannelId: '1424322391160393790', ...over });
const all = (p) => [p.title, p.description, ...p.fields.flatMap((f) => [f.name, f.value])].join('\n');

console.log('daily-reset');

test('a year of posts: Discord accepts each one, and each one stays short', () => {
    for (let t = at('2026-12-23T00:00:00Z'), i = 0; i < 365; i++, t += 86_400_000) {
        const p = buildDailyReset({ now: t, knowledge, archAiChannelId: '1' });
        const day = new Date(t).toISOString();
        assert.doesNotThrow(() => new EmbedBuilder().setTitle(p.title).setDescription(p.description).addFields(p.fields).toJSON(), day);
        assert.ok(all(p).length < 1400, `${day}: ${all(p).length} characters`);
        assert.doesNotMatch(all(p), /undefined|null|NaN|\*\*\*\*/, day);
        for (const [, bold] of all(p).matchAll(/\*\*(.+?)\*\*/g)) assert.strictEqual(bold, bold.trim(), day);
    }
});

test('it names the UTC day and the reset time in Pacific, winter and summer', () => {
    assert.match(build('2026-12-26T00:00:00Z').description, /\*\*Saturday, 26 December\*\* \(UTC/);
    assert.match(build('2026-12-26T00:00:00Z').description, /4:00 PM PST/);
    assert.match(build('2027-07-01T00:00:00Z').description, /5:00 PM PDT/);
});

test('with no events and no question it is still a complete post', () => {
    const p = build('2027-01-21T00:00:00Z', { events: [], knowledge: {} });
    assert.doesNotMatch(all(p), /Events|question/);
    assert.match(p.description, /finish today's tasks\.$/);
    assert.strictEqual(p.fields.length, 1);
});

test('the same moment always gives the same post', () => {
    assert.deepStrictEqual(build('2026-12-28T00:00:00Z'), build('2026-12-28T00:00:00Z'));
});

test('the guild numbers come from lib/guild-requirements.js', () => {
    const [guild] = build('2027-01-21T00:00:00Z').fields;
    assert.ok(guild.value.includes(`Monster Invasion ${SHARED.monsterInvasion}x`));
    assert.ok(guild.value.includes(`Donations ${SHARED.donations}x`));
});

test('bot.js posts this text, still rotating under the same key, and keeps no copy', () => {
    const bot = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8');
    assert.match(bot, /dailyReset\.buildDailyReset\(\{ now: Date\.now\(\), knowledge,/);
    assert.match(bot, /sendToGeneral\(\{ embeds: \[embed\] \}, 'daily-reset'\)/);
    assert.doesNotMatch(bot, /findKnowledgeGaps|dailyQuestionTemplates|Motivational Message|New challenges to conquer/);
});

test('the title is the one the health check looks for', () => {
    const skill = fs.readFileSync(path.join(__dirname, '..', '..', '.claude', 'skills', 'elder-health', 'SKILL.md'), 'utf8');
    assert.ok(skill.includes("grep -B1 'Daily Reset Reminder'") && TITLE.includes('Daily Reset Reminder'));
});

console.log(`${passed} passed`);
