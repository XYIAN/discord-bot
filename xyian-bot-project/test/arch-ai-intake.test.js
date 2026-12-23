'use strict';

// Tests for #arch-ai intake. Run:
//   node xyian-bot-project/test/arch-ai-intake.test.js
//
// Every "real message" below is copied from #arch-ai, 20–23 November 2026. A
// member typed `addfact!` with the bang on the wrong side; the message went to
// the model, which said "Noted! … now updated" once (nothing was saved) and
// "came up empty" twice. These pin the deterministic half: a mistyped command
// is recognised before any model is asked, and the reply never claims a write.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
    MIN_ARG_CHARS, MAX_ECHO_CHARS,
    detectBareCommand, bareCommandReply, isMemberToMemberReply, accessGateText,
} = require('../lib/arch-ai-intake');
const welcome = require('../lib/welcome');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

const SCHOLAR = { name: 'Arch Scholar', threshold: 5 };

console.log('detectBareCommand — the real messages');
test('20 Nov: "addfact! Best PvE mixed set is…"', () => {
    const r = detectBareCommand('addfact! Best PvE mixed set is Dragoon Crossbow, ring and boots with oracle necklace, helmet and armor');
    assert.strictEqual(r.cmd, 'addfact');
    assert.ok(r.argText.startsWith('Best PvE mixed set is Dragoon Crossbow'));
});
test('23 Nov: "addfact! Best oracle pieces…" (sent twice, "came up empty" twice)', () => {
    const r = detectBareCommand('addfact! Best oracle pieces to godforge after weapon are necklace and then helmet');
    assert.deepStrictEqual(r, { cmd: 'addfact', argText: 'Best oracle pieces to godforge after weapon are necklace and then helmet' });
});
test('23 Nov: the command buried mid-message after a remark', () => {
    const r = detectBareCommand('oracle armor is like the last priority! addfact! Best oracle pieces to godforge after weapon are necklace and then helmet');
    assert.strictEqual(r.cmd, 'addfact');
    assert.strictEqual(r.argText, 'Best oracle pieces to godforge after weapon are necklace and then helmet');
});

console.log('detectBareCommand — other ways to get it wrong');
test('no bang at all', () => {
    assert.strictEqual(detectBareCommand('addfact Griffin Amulet caps at level 5').cmd, 'addfact');
    assert.strictEqual(detectBareCommand('Addfact: Griffin Amulet caps at level 5').argText, 'Griffin Amulet caps at level 5');
});
test('two words, with a bang or a colon', () => {
    assert.strictEqual(detectBareCommand('add fact! Griffin Amulet caps at level 5').cmd, 'addfact');
    assert.strictEqual(detectBareCommand('add fact: Griffin Amulet caps at level 5').cmd, 'addfact');
});
test('suggest! and opinion! with the bang on the wrong side', () => {
    assert.deepStrictEqual(detectBareCommand('suggest! the Oracle order is wrong, armor is last'),
        { cmd: 'suggest', argText: 'the Oracle order is wrong, armor is last' });
    assert.strictEqual(detectBareCommand('Opinion! Dragoon beats Oracle for PvE').cmd, 'opinion');
});
test('record! with the bang on the wrong side', () => {
    assert.deepStrictEqual(detectBareCommand('record! tower 4120'), { cmd: 'record', argText: 'tower 4120' });
    assert.strictEqual(detectBareCommand('Record !').cmd, 'record');
});
test('"!addfact" mid-message with a fact after it', () => {
    assert.strictEqual(detectBareCommand('ok then !addfact Griffin Amulet caps at level 5').cmd, 'addfact');
});
test('a bare command with nothing after it is still caught', () => {
    assert.deepStrictEqual(detectBareCommand('addfact!'), { cmd: 'addfact', argText: '' });
});

console.log('detectBareCommand — must NOT swallow a real question');
test('real commands are left to the command path', () => {
    assert.strictEqual(detectBareCommand('!addfact Griffin Amulet caps at level 5'), null);
    assert.strictEqual(detectBareCommand('!suggest something long enough'), null);
});
test('"suggest" and "opinion" as ordinary English', () => {
    for (const q of [
        'suggest a build for PvE please',
        'Suggest me a good rune setup',
        'opinion on the Oracle set?',
        'can you suggest! a build',            // bang, but not at the start
        "that's just my opinion! what is the best rune",
        'record tower floor so far?',
        'new record! how do I get past 4120',
        'records! who holds them',
    ]) assert.strictEqual(detectBareCommand(q), null, q);
});
test('questions ABOUT the command', () => {
    for (const q of [
        'what does !addfact do',
        'how do I use !addfact?',
        'who can use addfact',
        'add facts about Oracle gear to your answer please',
    ]) assert.strictEqual(detectBareCommand(q), null, q);
});
test('the questions members actually asked that fortnight', () => {
    for (const q of [
        "what's the best mixed set for PvE purposes?",
        'Which dragoon piece should be godforged second after crossbow?',
        'What oracle gear should i godforge after the weapon?',
        'What’s the best way to spend gold',
        'https://klipy.com/gifs/sad-sigh-7',
    ]) assert.strictEqual(detectBareCommand(q), null, q);
});
test('empty and non-string input', () => {
    for (const v of ['', '   ', null, undefined, 42]) assert.strictEqual(detectBareCommand(v), null);
});

console.log('bareCommandReply — never claims a write, always hands back a working line');
test('a member who can add facts gets the corrected !addfact line', () => {
    const out = bareCommandReply({ cmd: 'addfact', argText: 'Best oracle pieces to godforge after weapon are necklace and then helmet', canAddFact: true, canAddOpinion: true, scholarTier: SCHOLAR });
    assert.match(out, /Nothing was saved/);
    assert.match(out, /```\n!addfact Best oracle pieces to godforge after weapon are necklace and then helmet\n```/);
    assert.doesNotMatch(out, /!suggest/);
});
test('record: nothing was sent, and no word about facts or suggestions', () => {
    for (const canAddFact of [true, false]) {
        const out = bareCommandReply({ cmd: 'record', argText: 'tower 4120', canAddFact, canAddOpinion: canAddFact, scholarTier: SCHOLAR });
        assert.match(out, /Nothing was sent.*attach your screenshot to the same message: `!record tower 4120`/);
        assert.doesNotMatch(out, /suggest|fact|Arch Scholar/i);
    }
});
test('a member who cannot is given !suggest, not a command that bounces again', () => {
    const out = bareCommandReply({ cmd: 'addfact', argText: 'Best oracle pieces to godforge after weapon are necklace and then helmet', canAddFact: false, canAddOpinion: false, scholarTier: SCHOLAR });
    assert.match(out, /Nothing was saved/);
    assert.match(out, /\*\*Arch Scholar\*\* role \(5 approved suggestions\)/);
    assert.match(out, /```\n!suggest Best oracle pieces/);
    assert.doesNotMatch(out, /```\n!addfact/);
});
test('opinion follows its own permission', () => {
    const args = { cmd: 'opinion', argText: 'Dragoon beats Oracle for PvE', scholarTier: SCHOLAR };
    assert.match(bareCommandReply({ ...args, canAddFact: false, canAddOpinion: true }), /```\n!opinion Dragoon/);
    assert.match(bareCommandReply({ ...args, canAddFact: true, canAddOpinion: false }), /```\n!suggest Dragoon/);
});
test('suggest! is corrected to !suggest for anyone', () => {
    const out = bareCommandReply({ cmd: 'suggest', argText: 'the Oracle order is wrong, armor is last', canAddFact: false, canAddOpinion: false, scholarTier: SCHOLAR });
    assert.match(out, /```\n!suggest the Oracle order is wrong, armor is last\n```/);
    assert.doesNotMatch(out, /Arch Scholar/);
});
test('too little text gets usage, not an echo that the command would reject', () => {
    const out = bareCommandReply({ cmd: 'addfact', argText: '', canAddFact: true, canAddOpinion: true, scholarTier: SCHOLAR });
    assert.match(out, /Nothing was saved/);
    assert.match(out, new RegExp(`\`!addfact <your text>\` \\(at least ${MIN_ARG_CHARS} characters\\)`));
    assert.doesNotMatch(out, /```/);
});
test('the reply never says anything was added, noted or updated', () => {
    for (const can of [true, false]) {
        const out = bareCommandReply({ cmd: 'addfact', argText: 'Griffin Amulet caps at level 5', canAddFact: can, canAddOpinion: can, scholarTier: SCHOLAR });
        assert.doesNotMatch(out, /\b(noted|added|updated|fact added)\b/i);
    }
});
test('backticks in member text cannot break out of the code block', () => {
    const out = bareCommandReply({ cmd: 'addfact', argText: 'use ```this``` and `that` together', canAddFact: true, canAddOpinion: true, scholarTier: SCHOLAR });
    assert.strictEqual(out.split('```').length, 3, 'exactly one fenced block');
});
test('a very long fact still fits in one Discord message', () => {
    const out = bareCommandReply({ cmd: 'addfact', argText: 'x'.repeat(5000), canAddFact: false, canAddOpinion: false, scholarTier: SCHOLAR });
    assert.ok(out.length < 2000, `reply is ${out.length} chars`);
    assert.ok(MAX_ECHO_CHARS < 2000);
});
test('works without a scholar tier configured', () => {
    const out = bareCommandReply({ cmd: 'addfact', argText: 'Griffin Amulet caps at level 5', canAddFact: false, canAddOpinion: false });
    assert.match(out, /higher contributor role/);
});

console.log('isMemberToMemberReply — when the gate stays quiet');
test('a reply to another member is a conversation', () => {
    assert.strictEqual(isMemberToMemberReply({ id: '1', bot: false }), true);
});
test('a reply to the bot, or to a webhook post, is addressed to the bot', () => {
    assert.strictEqual(isMemberToMemberReply({ id: '2', bot: true }), false);
});
test('not a reply, or the original is gone', () => {
    assert.strictEqual(isMemberToMemberReply(null), false);
    assert.strictEqual(isMemberToMemberReply(undefined), false);
});

console.log('accessGateText — self-serve, one copy');
test('names the configured emoji and role and points at #community-ai-discussion', () => {
    const out = accessGateText({ emoji: '🤖', roleName: 'AI Enabled' });
    assert.match(out, /AI Enabled/);
    assert.match(out, /React with 🤖/);
    assert.ok(out.includes(`<#${welcome.CHANNELS.communityAi.id}>`));
});
test('does not send people to an admin for a self-serve role', () => {
    assert.doesNotMatch(accessGateText({ emoji: '🤖', roleName: 'AI Enabled' }), /ask an admin for access/i);
});
test('points where the welcome DM points', () => {
    const dm = welcome.dmWelcome({ username: 'x', emoji: '🤖', roleName: 'AI Enabled', guildId: '1' });
    assert.ok(JSON.stringify(dm).includes(`<#${welcome.CHANNELS.communityAi.id}>`));
});

console.log('bot.js wiring');
const botSrc = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8');
test('the old "Ask an admin" gate strings are gone from bot.js', () => {
    assert.doesNotMatch(botSrc, /Ask an admin for access/);
    assert.doesNotMatch(botSrc, /role or a verified guild role to (ask questions here|use this)/);
});
test('bot.js uses the module for the gate, the reply filter and the command catch', () => {
    assert.ok((botSrc.match(/archAiIntake\.accessGateText\(/g) || []).length >= 2, 'gate text on both surfaces');
    assert.match(botSrc, /archAiIntake\.isMemberToMemberReply\(/);
    assert.match(botSrc, /archAiIntake\.detectBareCommand\(/);
});
test('the command catch runs before any OpenAI call in the handler', () => {
    const at = botSrc.indexOf('archAiIntake.detectBareCommand(');
    const firstModelCall = botSrc.indexOf('openai.chat.completions.create', at);
    const anyBefore = botSrc.slice(botSrc.indexOf("client.on('messageCreate'"), at).includes('openai.chat.completions.create');
    assert.ok(at > 0 && !anyBefore, 'no model call between the handler start and the catch');
    assert.ok(firstModelCall === -1 || firstModelCall > at);
});

console.log(`\n${passed} passed`);
