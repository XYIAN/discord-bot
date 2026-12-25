// Binds lib/guild-requirements.js to every surface that states a requirement.
//
// Before this module the numbers lived in three unrelated bot.js strings and
// again in data/knowledge.json, with nothing comparing them. That is the shape
// v3.22.0 fixed for the render suppression list: two lists, a comment claiming
// a test kept them in step, and no test that actually compared them.
//
// The knowledge-base assertions are the important half. bot.js strings are what
// a member READS in a channel; knowledge.json is what the bot SAYS when asked.
// If they disagree, a member is told one number by the recruitment ad and
// another by Arch AI in the next channel — and on gpt-4o-mini a contradiction
// in the corpus is a coin-flip on which one comes out (see CLAUDE.md).
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { GUILDS, SHARED, applications, powerSummary, recruitmentBullets, powerField, guildLines, guildsInShort, recruitPointer, applyLine, recruitmentAd } = require('../lib/guild-requirements');
const { publicWelcome, dmWelcome } = require('../lib/welcome');
const { buildTextPrompt, buildVisionPrompt } = require('../lib/prompt');
const { renderKnowledge, PRODUCTION_OPTIONS } = require('../lib/knowledge-render');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const KNOWLEDGE = JSON.parse(read('data/knowledge.json'));

console.log('the data itself');
test('both guilds are defined with an id and a power minimum', () => {
    for (const [key, g] of Object.entries(GUILDS)) {
        assert.ok(g.name, `${key} has no name`);
        assert.match(g.id, /^\d{6}$/, `${key} id looks wrong: ${g.id}`);
        assert.match(g.power, /^\d+M\+$/, `${key} power looks wrong: ${g.power}`);
    }
});
test('the two guilds have DIFFERENT power minimums', () => {
    // The whole reason this module exists. If these ever match, the split has
    // been undone somewhere and the surfaces below are saying nothing useful.
    assert.notStrictEqual(GUILDS.xyian.power, GUILDS.projectxy.power);
});
test('the donation minimum is above 1, because the first is free', () => {
    // A 1/day minimum asks a member for the free donation and measures nothing.
    assert.ok(SHARED.donations >= 2, 'donation minimum must exceed the free one');
});

console.log('every rendered surface carries every number');
test('the recruitment bullets state both power minimums', () => {
    const out = recruitmentBullets();
    for (const g of Object.values(GUILDS)) {
        assert.ok(out.includes(g.power), `recruitment post is missing ${g.power}`);
        assert.ok(out.includes(g.name), `recruitment post is missing ${g.name}`);
    }
    assert.ok(out.includes(`Daily donations in Guild Research — ${SHARED.donations}x minimum`), 'missing the donation minimum');
    assert.strictEqual(out.match(/research/gi).length, 1, 'research is asked for a second time: it is the same as donating');
    assert.ok(out.includes(SHARED.monsterInvasionAlias), 'missing the MI alias');
});
test('the short lines in the welcome DM state both power minimums, with guild ids', () => {
    const out = guildsInShort();
    for (const g of Object.values(GUILDS)) assert.ok([g.power, g.name, g.short, g.id].every((x) => out.includes(x)), `missing something of ${g.name}`);
});
test('the requirements embed field states both, with guild ids', () => {
    const out = powerField();
    for (const g of Object.values(GUILDS)) assert.ok(out.includes(g.power) && out.includes(g.id));
});
test('powerSummary honours the separator it is given', () => {
    assert.ok(powerSummary(' | ').includes(' | '));
    assert.ok(!powerSummary(' | ').includes(' · '));
});

console.log('bot.js holds no loose copy');
test('no power literal is hardcoded in bot.js', () => {
    // Every surface must render from this module. A bare "8M+" in bot.js is a
    // fourth copy waiting to drift.
    const bot = read('bot.js');
    for (const g of Object.values(GUILDS)) {
        assert.ok(!bot.includes(g.power),
            `bot.js hardcodes ${g.power} again — render it from lib/guild-requirements.js`);
    }
});

test('guildLines() names every guild with its short name and in-game id', () => {
    const out = guildLines();
    for (const g of Object.values(GUILDS)) {
        assert.ok(out.includes(g.name) && out.includes(g.short) && out.includes(g.id), `guildLines is missing ${g.name}`);
    }
});
test('recruitPointer() carries the channel ref it was given, and promises nobody a place', () => {
    const out = recruitPointer('<#123>');
    assert.ok(out.includes('<#123>'));
    assert.doesNotMatch(out, /get you in/i);
});
test('the power exception renders beside the floor on every surface', () => {
    // A floor stated without the exception reads as a hard no. Since
    // 2026-11-03 the exception is PXY-only (XYIAN's floor is firm), and
    // every surface says exactly that, so a below-floor player is redirected
    // to PXY rather than flatly refused.
    for (const out of [recruitmentBullets(), guildsInShort(), powerField()]) {
        assert.ok(out.includes(SHARED.powerException), `a surface states the floor without the exception: ${out.slice(0, 60)}…`);
    }
});
test('applyLine() sends applicants to BOTH guild ids with the right floor beside each', () => {
    // The old ad sent everyone to ProjectXY only, with XYIAN marked "currently full".
    const out = applyLine();
    for (const g of Object.values(GUILDS)) assert.ok(out.includes(g.id) && out.includes(g.power), `applyLine is missing ${g.name}`);
});

console.log('applying: the same words everywhere, and no "open" or "full"');
// Kyle's words, 23 December 2026, "from 8M power on" since the 24th. Arch AI gets them with the minimums, #general without the last sentence.
const TEXT = "XYIAN OFFICIAL and ProjectXY both take applications. If XYIAN is full, you go on its waitlist, or, from 8M power on, you join ProjectXY right away. If the game says you don't meet the server conditions, your server is out of our range. Then you can't join, but you're welcome here.";
const TEXT_BRIEF = TEXT.replace(" Then you can't join, but you're welcome here.", '');
const TEXT_WITH_POWER = TEXT.replace('XYIAN OFFICIAL', `XYIAN OFFICIAL (${GUILDS.xyian.power} power)`).replace('ProjectXY', `ProjectXY (${GUILDS.projectxy.power})`);
/** Kyle approved these words without the minimums. The private message with them comes at the same moment. */
const IN_GENERAL = 'the welcome in #general';
/** Everything that says how to get into a guild, as members read it and as Arch AI is told it. */
const SURFACES = {
    'the recruitment ad': recruitmentAd().description,
    [IN_GENERAL]: publicWelcome({ memberMention: '<@1>', username: 'x', emoji: '🤖' }).description,
    'the welcome DM': dmWelcome({ username: 'x', emoji: '🤖', guildId: '1', postUrl: 'https://discord.com/channels/1/2/3' }).description,
    'the prompt for a question': buildTextPrompt(renderKnowledge(KNOWLEDGE, PRODUCTION_OPTIONS)),
    'the prompt for a screenshot': buildVisionPrompt(renderKnowledge(KNOWLEDGE, PRODUCTION_OPTIONS), 'c'),
};
test('it says what is true whether or not a guild is full', () => {
    // An 11M player heard on 21 December 2026 that XYIAN is full. The ad of the next day still said "both recruiting".
    assert.strictEqual(applications(), TEXT);
    assert.strictEqual(applications({ withPower: true }), TEXT_WITH_POWER);
    assert.strictEqual(applications({ brief: true }), TEXT_BRIEF);
});
test('the ad, both welcomes and both prompts say it word for word, once', () => {
    for (const [where, text] of Object.entries(SURFACES)) {
        const wanted = where === IN_GENERAL ? TEXT_BRIEF : where.startsWith('the prompt') ? TEXT_WITH_POWER : TEXT;
        assert.strictEqual(text.split(wanted).length, 2, where);
    }
});
test('"right away" is only true from a certain power: the sentence says from which, and everything but the post in #general names the minimums beside it', () => {
    assert.ok(TEXT.includes(`from ${GUILDS.projectxy.power.replace('+', '')} power on, you join ${GUILDS.projectxy.name} right away`));
    for (const [where, text] of Object.entries(SURFACES)) if (where !== IN_GENERAL) for (const g of Object.values(GUILDS)) assert.ok(text.replace(renderKnowledge(KNOWLEDGE, PRODUCTION_OPTIONS), '').includes(g.power), `${where}: ${g.name}`);
    for (const prompt of ['the prompt for a question', 'the prompt for a screenshot']) assert.ok(SURFACES[prompt].includes(`"Right away" is only for players with ${GUILDS.projectxy.power} power`), prompt);
});
/** Only XYIAN OFFICIAL has a waitlist. */
const WRONG_WAITLIST = /\bif one is full\b|\bthe waitlist\b|\bboth (?:guilds )?have a waitlist\b|\b(?:ProjectXY|PXY)(?:'s| has a) waitlist\b/i;
test('neither they nor the changelog say that ProjectXY has a waitlist too', () => {
    for (const [where, text] of Object.entries({ ...SURFACES, 'the changelog': read('CHANGELOG.md') })) assert.doesNotMatch(text, WRONG_WAITLIST, where);
    assert.match('Both guilds take applications. If one is full, you go on the waitlist.', WRONG_WAITLIST, 'the search has to find it');
});
/** A claim about how it is right now. "never say that one is full, open or recruiting" and "If XYIAN is full" are none. */
const STATUS = /\bboth (?:are |now )?(?:recruiting|open|full)\b|\b(?:currently|now|still|again) (?:recruiting|open|full)\b|(?<!\bif )\b(?:XYIAN(?: OFFICIAL)?|ProjectXY|P?XY) is (?:recruiting|open|full)\b|\bnow recruiting\b/i;
test('none of them claims that a guild is open or full', () => {
    for (const [where, text] of Object.entries(SURFACES)) assert.doesNotMatch(text.replace(renderKnowledge(KNOWLEDGE, PRODUCTION_OPTIONS), ''), STATUS, where);
    assert.doesNotMatch(JSON.stringify(KNOWLEDGE.guild), STATUS);
    for (const old of ['**Our guilds — both recruiting:**', 'XYIAN OFFICIAL is currently full', 'both are open']) assert.match(old, STATUS, 'the search has to find it');
});
test('there is no second copy, in the knowledge base or in bot.js', () => {
    for (const file of ['data/knowledge.json', 'seeds/knowledge.json', 'bot.js']) assert.doesNotMatch(read(file), /waitlist|both recruiting|out of our range/i, file);
    assert.match(read('bot.js'), /guildReqs\.recruitmentAd\(\)/);
});
test('the ad fits in an embed and keeps its numbers', () => {
    const { title, description } = recruitmentAd();
    assert.ok(title.length <= 256 && description.length <= 4096);
    for (const part of [guildLines(), recruitmentBullets(), applyLine()]) assert.ok(description.includes(part));
});

test('the welcome never again claims a guild is "currently full" or a "home for new members"', () => {
    // Both went stale the day XY reopened, and the second is the little-brother
    // framing Kyle rejects. Copy about the guilds renders from the module now.
    const bot = read('bot.js');
    assert.ok(!/currently full/i.test(bot), 'bot.js still says a guild is currently full');
    assert.ok(!/primary home for new members/i.test(bot), 'bot.js still frames PXY as the starter guild');
});

console.log('knowledge.json agrees — what the bot SAYS matches what members READ');
const reqs = KNOWLEDGE.guild && KNOWLEDGE.guild.requirements;
test('guild.requirements exists at all', () => {
    // It did not until v3.32.0: the bot could not answer "what power do I need
    // for my own guild?" while three channels displayed the answer.
    assert.ok(reqs, 'knowledge.json has no guild.requirements');
});
test('each guild has a short name, and the two are distinct', () => {
    // XY and PXY are what members type. "XY" must not resolve by substring to
    // ProjectXY, whose full name also contains those letters.
    for (const g of Object.values(GUILDS)) assert.match(g.short, /^[A-Z]{2,4}$/, `${g.name} short name looks wrong`);
    assert.notStrictEqual(GUILDS.xyian.short, GUILDS.projectxy.short);
});
test('the knowledge base states each short name beside its FULL guild name', () => {
    // Beside, not merely somewhere: a small model reads the line it retrieved.
    const blob = JSON.stringify(reqs);
    for (const g of Object.values(GUILDS)) {
        const re = new RegExp(`${g.name}[^.]{0,40}\\b${g.short}\\b`);
        assert.ok(re.test(blob), `knowledge.json never says ${g.name} is ${g.short}`);
    }
});
test('each guild power minimum appears in the knowledge base', () => {
    const blob = JSON.stringify(reqs);
    for (const g of Object.values(GUILDS)) {
        assert.ok(blob.includes(g.power), `knowledge.json never states ${g.name} = ${g.power}`);
        assert.ok(blob.includes(g.id), `knowledge.json never states ${g.name}'s id ${g.id}`);
    }
});
test('the knowledge base states the exception INSIDE each guild power line, not just somewhere', () => {
    // gpt-4o-mini reads the line it retrieved. "requires 8M+" alone becomes a
    // flat refusal; the exception has to sit in the same value.
    for (const key of ['xyian_official_power', 'projectxy_power']) {
        assert.match(reqs[key], /exception/i, `${key} states the floor without the exception`);
        assert.match(reqs[key], /active daily/i, `${key} does not say what earns an exception`);
    }
    assert.ok(reqs.power_exception, 'no dedicated power_exception entry');
});
test('the knowledge base states the SAME donation minimum as the code', () => {
    assert.ok(new RegExp(`${SHARED.donations}x minimum`).test(reqs.shared_activity),
        `shared_activity does not state ${SHARED.donations}x donations: ${reqs.shared_activity}`);
    assert.match(reqs.shared_activity, /research are the same thing/, 'donations and research read like two duties again');
});
test('the knowledge base names Monster Invasion and its alias', () => {
    assert.ok(/Monster Invasion/i.test(reqs.shared_activity));
    assert.ok(reqs.shared_activity.includes(SHARED.monsterInvasionAlias));
});
test('no surface still asks for a daily BARGAIN as the requirement', () => {
    // Bargain and donation are different systems in different menus. The
    // recruitment post asked for a daily bargain while the embed asked for a
    // daily donation; at most one could be right, and it was the donation.
    assert.ok(!/bargain/i.test(recruitmentBullets()), 'recruitment post still asks for a bargain');
    assert.ok(!/bargain/i.test(reqs.shared_activity), 'knowledge base still asks for a bargain');
});

console.log(`\n${passed} passed`);
