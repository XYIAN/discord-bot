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
    MIN_ARG_CHARS, MAX_ECHO_CHARS, NOTICE_EVERY_MS,
    detectBareCommand, bareCommandReply, isMemberToMemberReply, hasNothingToAnswer,
    isNoticeDue, recentNotices, decide, withRepliedText, accessGateText, isAccessNotice, asksForAccess, robotAnswer, accessGivenDm,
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

console.log('isMemberToMemberReply — when the bot stays out of it');
test('a reply to another member is a conversation', () => {
    assert.strictEqual(isMemberToMemberReply({ id: '1', bot: false }, 'me'), true);
});
test('a reply to your own message is not', () => {
    assert.strictEqual(isMemberToMemberReply({ id: 'me', bot: false }, 'me'), false);
});
test('a reply to the bot, or to a webhook post, is addressed to the bot', () => {
    assert.strictEqual(isMemberToMemberReply({ id: '2', bot: true }), false);
});
test('not a reply, or the original is gone', () => {
    assert.strictEqual(isMemberToMemberReply(null), false);
    assert.strictEqual(isMemberToMemberReply(undefined), false);
});

console.log('hasNothingToAnswer');
test('emoji, stickers and files, punctuation, GIF links and bare mentions', () => {
    for (const t of ['', '   ', null, undefined, '😂', '😂😂 ❤️', '👍🏽', '👨‍👩‍👧', '🇵🇱', '1️⃣', 'ℹ️', '<:laugh:123456789012345678>', '<a:dance:123456789012345678> <:laugh:123456789012345678>',
        '...', '?', '!?', ':)', ':D', ';-)', '<3', 'https://example.com/gifs/sad-sigh-7', '<@123456789012345678>', '<#123456789012345678>']) {
        assert.strictEqual(hasNothingToAnswer(t), true, JSON.stringify(t));
    }
});
test('a word that is only a reaction, stretched or doubled', () => {
    for (const t of ['lol', 'LOL', 'looool', 'lolol', 'lmao', 'haha', 'Hahahaha!!', 'hehe', 'xD', 'ok', 'Ok.', 'okay', 'okk', 'k', 'nice', 'Niiice!', 'cool', 'great', 'gg', 'wow', 'hmm...', 'oh ok', 'ok nice 👍', 'lol 😂',
        'thanks', 'ty!', 'Thank you', 'ok thank u']) {
        assert.strictEqual(hasNothingToAnswer(t), true, t);
    }
});
test('anything with something in it is left for the bot', () => {
    for (const t of ['best pve build for dragoon', 'dragoon or oracle', 'thor', 'why', 'how?', 'huh?', 'yes', 'no', 'pvp', 'hi', '3', '10%', 'nice build for thor?', 'ok so which rune next', 'cool what about pvp', 'lol is that right',
        'is this good? https://example.com/x', '😂 which one', 'was ist besser', '龙骑士怎么玩', 'дракон или оракул', 'thank you, and which ring?', 'hero', 'heh', 'ohm', 'thanks to who?']) {
        assert.strictEqual(hasNothingToAnswer(t), false, t);
    }
});

// ── decide: the messages of 20 November to 22 December 2026 that got an answer or
// the access notice, reworded. `member` is another member, `elder` is the bot.
const member = { id: 'other', bot: false }, elder = { id: 'elder', bot: true };
const says = (content, more = {}) => decide({ content, authorId: 'me', repliedUser: null, mentionsBot: false, thanksMember: false, hasImage: false, hasAccess: true, noticeDue: true, ...more }).action;

console.log('decide — members talking to each other');
test('a reply to another member gets no AI answer', () => {
    for (const t of [
        'Right, I only meant how it works together with laser',
        'That answer is out of date since the dragoon changes',
        'In pvp I run helix, cleo and otta. Is any epic worth it for pve then? Dracoola or seraph?',
        'Seraph is the better pick but she needs the top skin. Thor does more than a low cleo right now',
    ]) assert.strictEqual(says(t, { repliedUser: member }), 'quiet', t);
});
test('nor the access notice', () => {
    assert.strictEqual(says('haha you taught the bot faster than the patch notes', { repliedUser: member, hasAccess: false }), 'quiet');
});
test('a screenshot in a reply to another member is for them too', () => {
    assert.strictEqual(says('mine looks like this', { repliedUser: member, hasImage: true }), 'quiet');
});
test('unless it @mentions the bot', () => {
    assert.strictEqual(says('<@1> is that right?', { repliedUser: member, mentionsBot: true }), 'answer');
});
// 28 December 2026, reworded: a member asked the bot about Godforge and gear swapping and got an answer. Another
// member added a remark, and the first one asked two more questions as replies to that remark. Both got nothing.
test('a question in a reply to another member is answered while its author is talking with the bot', () => {
    for (const t of [
        'I want to swap my whole chaotic griffin set to dragoon. Can I then salvage dragoon pieces for godforge?',
        'Hmm. So does the swap turn my godforged griffin pieces into godforged dragoon pieces? I want to be sure.',
        '那神铸等级会一起换过去吗？',
    ]) assert.deepStrictEqual(decide({ content: t, authorId: 'me', repliedUser: member, hasAccess: true, noticeDue: true, inConversation: true }), { action: 'answer', toMember: true }, t);
});
test('not without a question mark, and not from somebody the bot has not just answered', () => {
    assert.strictEqual(says('Right, so the levels move with the swap', { repliedUser: member, inConversation: true }), 'quiet');
    assert.strictEqual(says('see https://example.com/a?b=1', { repliedUser: member, inConversation: true }), 'quiet', 'a ? inside a link is no question');
    assert.strictEqual(says('Is any epic worth it for pve then? Dracoola or seraph?', { repliedUser: member }), 'quiet');
    assert.strictEqual(says('Is any epic worth it for pve then?', { repliedUser: member, inConversation: false }), 'quiet');
});
test('a plain answer does not say toMember', () => {
    assert.deepStrictEqual(decide({ content: 'and for pvp?', authorId: 'me', repliedUser: elder, hasAccess: true, noticeDue: true, inConversation: true }), { action: 'answer' });
    assert.deepStrictEqual(decide({ content: '<@1> is that right?', authorId: 'me', repliedUser: member, mentionsBot: true, hasAccess: true, noticeDue: true, inConversation: true }), { action: 'answer' });
});
test('what the model is told about the message that was replied to', () => {
    assert.strictEqual(withRepliedText('Can I salvage them?', 'You can forge Mythic 3s'), 'Another member wrote: "You can forge Mythic 3s"\n\nMy question about that: Can I salvage them?');
    assert.strictEqual(withRepliedText('Can I salvage them?', '  '), 'Can I salvage them?');
    assert.strictEqual(withRepliedText('Can I salvage them?', null), 'Can I salvage them?');
    assert.strictEqual(withRepliedText('Why?', 'x'.repeat(900)).length, 'Another member wrote: ""\n\nMy question about that: Why?'.length + 500, 'at most 500 characters of it');
    assert.strictEqual(withRepliedText('Why?', 'a "quoted" word\nand a line'), 'Another member wrote: "a \'quoted\' word and a line"\n\nMy question about that: Why?');
});
test('"thanks" to another member stays quiet, also in a reply to the bot', () => {
    assert.strictEqual(says('thanks <@2>', { thanksMember: true }), 'quiet');
    assert.strictEqual(says('thanks <@2>', { thanksMember: true, repliedUser: elder }), 'quiet');
    assert.strictEqual(says('thanks <@2>', { thanksMember: true, hasAccess: false }), 'quiet');
});

console.log('decide — meant for the bot');
test('a reply to the bot is always for the bot', () => {
    for (const t of ['and for pvp?', 'that is wrong, armor comes last', 'yes', 'ok', '😂']) assert.strictEqual(says(t, { repliedUser: elder }), 'answer', t);
});
test('a reply to your own message adds to your question', () => {
    assert.strictEqual(says('for pve I mean', { repliedUser: { id: 'me', bot: false } }), 'answer');
});
test('a plain message is answered, question mark or not', () => {
    for (const t of [
        'best pve build for dragoon',
        'which dragoon piece do I godforge after the crossbow?',
        'the etched rune life surge, what is it for',
        'So it goes by power, not runes?',
        'I had sphynx, cleo and thor for pve. With the dragoon changes, what should I go for? Heroes and runes',
        'that is outdated',
        'Epics add little in pvp now, I would take helix and later wukong with the skin, and otta for the explosions',
    ]) assert.strictEqual(says(t), 'answer', t);
});
test('a reply whose original is gone is a plain message', () => {
    assert.strictEqual(says('which one is better for pve', { repliedUser: null }), 'answer');
});

console.log('decide — nothing to answer');
test('a lone emoji, a GIF link, a "lol" and a sticker get no answer and no notice', () => {
    for (const t of ['<:laugh:123456789012345678>', 'https://example.com/gifs/sad-sigh-7', 'lol', '']) {
        assert.strictEqual(says(t), 'quiet', t);
        assert.strictEqual(says(t, { hasAccess: false }), 'quiet', t);
    }
});
test('an image is something to answer, with or without words', () => {
    for (const t of ['', 'lol', 'rate my build']) assert.strictEqual(says(t, { hasImage: true }), 'answer', t);
});

console.log('decide — the access notice');
test('a first question from a member without the role gets it', () => {
    assert.strictEqual(says('been wondering what piercing arrow does', { hasAccess: false }), 'notice');
    assert.strictEqual(says('and for pvp?', { hasAccess: false, repliedUser: elder }), 'notice');
});
test('three remarks in a row get it once, and again a day later', () => {
    const notices = {};
    const at = (now, t) => {
        const action = says(t, { hasAccess: false, noticeDue: isNoticeDue(notices, 'me', now) });
        if (action === 'notice') notices.me = now;
        return action;
    };
    const t0 = Date.parse('2026-12-16T13:00:00Z');
    assert.deepStrictEqual([
        at(t0, 'that is outdated'),
        at(t0 + 60e3, 'for pvp it is dragoon now, with an oracle chest and a griffin neck'),
        at(t0 + 100e3, 'with a starred wukong that is your pve set as well'),
        at(t0 + NOTICE_EVERY_MS - 1, 'only worth it with demeter'),
        at(t0 + NOTICE_EVERY_MS, 'which rune next?'),
    ], ['notice', 'quiet', 'quiet', 'quiet', 'notice']);
});
test('one member having had it says nothing about another', () => {
    assert.strictEqual(isNoticeDue({ me: 1000 }, 'me', 2000), false);
    assert.strictEqual(isNoticeDue({ me: 1000 }, 'other', 2000), true);
});
test('only notices from the last day are kept', () => {
    assert.deepStrictEqual(recentNotices({ old: 0, fresh: NOTICE_EVERY_MS }, NOTICE_EVERY_MS + 5), { fresh: NOTICE_EVERY_MS });
});

console.log('decide — mistyped commands');
test('caught in a plain message and inside a reply, whoever it is to', () => {
    const typed = 'armor comes last! addfact! After the oracle weapon, godforge the necklace and then the helmet';
    for (const repliedUser of [null, member, elder]) {
        assert.deepStrictEqual(decide({ content: typed, authorId: 'me', repliedUser, hasAccess: true, noticeDue: true }),
            { action: 'command', command: { cmd: 'addfact', argText: 'After the oracle weapon, godforge the necklace and then the helmet' } });
    }
});
test('caught next to a thank-you: the sender would think it was saved', () => {
    assert.strictEqual(says('thanks! addfact! Griffin Amulet caps at level 5', { repliedUser: member, thanksMember: true }), 'command');
});
test('without the role it brings the notice, also inside a reply', () => {
    assert.strictEqual(says('addfact! Griffin Amulet caps at level 5', { hasAccess: false }), 'notice');
    assert.strictEqual(says('addfact! Griffin Amulet caps at level 5', { hasAccess: false, repliedUser: member }), 'notice');
});

console.log('accessGateText — self-serve, one copy');
test('names the role, and the emoji right under it instead of another channel', () => {
    const out = accessGateText({ emoji: '🤖', roleName: 'AI Enabled' });
    assert.match(out, /needs the AI Enabled role/);
    assert.match(out, /Tap 🤖 under this message/);
    assert.doesNotMatch(out, /<#/);
});
test('does not send people to an admin for a self-serve role', () => {
    assert.doesNotMatch(accessGateText({ emoji: '🤖', roleName: 'AI Enabled' }), /admin/i);
});
test('a notice is known again by its author and its first words, also one from before v3.54.0', () => {
    const notice = (description, id = 'elder') => ({ author: { id }, embeds: [{ description }] });
    assert.ok(isAccessNotice(notice(accessGateText({ emoji: '🤖', roleName: 'AI Enabled' })), 'elder'));
    assert.ok(isAccessNotice(notice('🔒 **Arch AI needs the AI Enabled role.**\nReact with 🤖 on the pinned message in <#1>'), 'elder'));
    assert.ok(!isAccessNotice(notice(accessGateText({ emoji: '🤖', roleName: 'AI Enabled' }), 'somebody'), 'elder'));
    assert.ok(!isAccessNotice(notice('An answer from the model.'), 'elder'));
    assert.ok(!isAccessNotice({ author: { id: 'elder' }, embeds: [] }, 'elder'));
});
test('a typed 🤖 is only that, and nothing with words', () => {
    const asks = (content, more) => asksForAccess({ content, authorId: 'ana', repliedUser: null, hasAccess: false, ...more });
    for (const yes of ['🤖', ' 🤖 ', '🤖🤖', '🤖 🤖\n', ':robot:', '🤖\uFE0F']) assert.ok(asks(yes), yes);
    for (const no of ['', ' ', undefined, 'robot', '🤖 please', 'react with 🤖', '🤖👍', '👍']) assert.ok(!asks(no), String(no));
    for (const repliedUser of [{ id: 'elder', bot: true }, { id: 'ana', bot: false }]) assert.ok(asks('🤖', { repliedUser }), 'an answer to the bot, or to what they wrote themselves');
    assert.ok(!asks('🤖', { hasAccess: true }), 'whoever has access asks for nothing');
    assert.ok(!asks('🤖', { repliedUser: { id: 'ben', bot: false } }), 'that one is for ben');
});
test('every answer to it names the way on, and the private message ends with a thank-you', () => {
    assert.ok(robotAnswer('given', 'AI Enabled').includes(`<#${welcome.CHANNELS.archAi.id}>`));
    assert.match(robotAnswer('failed', 'AI Enabled'), /ask an official/);
    assert.match(accessGivenDm('AI Enabled'), /AI Enabled[\s\S]*💜 Thank you[^\n]*$/);
});

console.log('bot.js wiring');
const botSrc = fs.readFileSync(path.join(__dirname, '..', 'bot.js'), 'utf8');
test('the old "Ask an admin" gate strings are gone from bot.js', () => {
    assert.doesNotMatch(botSrc, /Ask an admin for access/);
    assert.doesNotMatch(botSrc, /role or a verified guild role to (ask questions here|use this)/);
});
test('bot.js uses the module for the gate text and for the decision', () => {
    assert.strictEqual((botSrc.match(/archAiIntake\.accessGateText\(/g) || []).length, 1, 'only in offerAiAccess(), which puts the 🤖 under it');
    assert.strictEqual((botSrc.match(/(?<!function )offerAiAccess\(message\)/g) || []).length, 2, 'for a question and for !suggest');
    assert.match(botSrc, /archAiIntake\.decide\(/);
    assert.doesNotMatch(botSrc, /archAiIntake\.(isMemberToMemberReply|detectBareCommand|hasNothingToAnswer)\(/, 'no second opinion next to decide()');
});
test('the decision comes before any OpenAI call in the handler', () => {
    const at = botSrc.indexOf('archAiIntake.decide(');
    const firstModelCall = botSrc.indexOf('openai.chat.completions.create', at);
    const anyBefore = botSrc.slice(botSrc.indexOf("client.on('messageCreate'"), at).includes('openai.chat.completions.create');
    assert.ok(at > 0 && !anyBefore, 'no model call between the handler start and the decision');
    assert.ok(firstModelCall === -1 || firstModelCall > at);
});

console.log(`\n${passed} passed`);
