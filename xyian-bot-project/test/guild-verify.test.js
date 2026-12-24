'use strict';

// Tests for guild-verification argument parsing. Run:
//   node xyian-bot-project/test/guild-verify.test.js
const assert = require('assert');
const { GUILDS, resolveGuildArg, guildOf, usageLine, escapeMarkdown, memberLabel, verifiedReply, verifiedDm, requestSentDm, requestFailedDm, alreadyAskedDm, alreadyHandledDm, alreadyVerifiedDm, mismatchReply } = require('../lib/guild-verify');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

console.log('guild-verify');

test('the two canonical names resolve', () => {
    assert.strictEqual(resolveGuildArg('xyian').roleName, 'XYIAN Guild Verified');
    assert.strictEqual(resolveGuildArg('projectxy').roleName, 'ProjectXY Guild Verified');
});

test('mod-typed variants resolve: case, punctuation, aliases, game guild ids', () => {
    assert.strictEqual(resolveGuildArg('XYIAN').key, 'xyian');
    assert.strictEqual(resolveGuildArg('ProjectXY').key, 'projectxy');
    assert.strictEqual(resolveGuildArg('official').key, 'xyian');
    assert.strictEqual(resolveGuildArg('pxy').key, 'projectxy');
    assert.strictEqual(resolveGuildArg('xy').key, 'xyian', 'XY is the everyday short name');
    assert.strictEqual(resolveGuildArg('XY').key, 'xyian');
    assert.strictEqual(resolveGuildArg('213797').key, 'xyian');
    assert.strictEqual(resolveGuildArg('214890').key, 'projectxy');
    assert.strictEqual(resolveGuildArg('Project-XY').key, 'projectxy');
});

test('the guild arg is found even with the mention token in the text', () => {
    // argText for "!verify @user projectxy" arrives as "<@123456> projectxy".
    assert.strictEqual(resolveGuildArg('<@123456789> projectxy').key, 'projectxy');
    assert.strictEqual(resolveGuildArg('<@!123456789> xyian').key, 'xyian');
});

test('NO DEFAULT: missing or unknown guild returns null, never a guess', () => {
    // Two guilds means a silent default verifies people into the wrong one.
    assert.strictEqual(resolveGuildArg(''), null);
    assert.strictEqual(resolveGuildArg(null), null);
    assert.strictEqual(resolveGuildArg('<@123456789>'), null);
    assert.strictEqual(resolveGuildArg('yes please'), null);
});

test('descriptors carry what the DM and admin log need', () => {
    assert.strictEqual(GUILDS.xyian.gameGuildId, '213797');
    assert.strictEqual(GUILDS.projectxy.gameGuildId, '214890');
    assert.strictEqual(GUILDS.projectxy.label, 'ProjectXY');
});

// ── Wording ─────────────────────────────────────────────────────────────────
// The main guild is NAMED "XYIAN OFFICIAL", the same as the leadership role.
// "verified as **XYIAN OFFICIAL**" left the leader who ran it unsure and the
// owner asking how to take the leadership role off; "added to the XYIAN OFFICIAL
// guild" claimed the bot adds people to the in-game guild. These pin the fix.

const ALL = [GUILDS.xyian, GUILDS.projectxy];
const bold = (s) => `**${s}**`;
const MISMATCHES = [
    mismatchReply({ cmd: 'newxy', fixed: GUILDS.xyian, named: GUILDS.projectxy }),
    mismatchReply({ cmd: 'newpxy', fixed: GUILDS.projectxy, named: GUILDS.xyian }),
];
const everyText = () => [
    ...ALL.map((guild) => verifiedReply({ displayName: 'Name', username: 'name', guild })),
    ...ALL.map((guild) => verifiedDm(guild, 'ARCH2 Addicts')),
    ...ALL.map((guild) => verifiedDm(guild)),
    requestSentDm(), requestFailedDm(), alreadyAskedDm(), alreadyHandledDm(),
    ...ALL.map((guild) => alreadyVerifiedDm(guild)),
    ...MISMATCHES,
    usageLine(),
];

test('the verify reply names the ROLE it gave, in bold', () => {
    for (const guild of ALL) {
        const reply = verifiedReply({ displayName: 'Name', username: 'name', guild });
        assert.ok(reply.includes(`the ${bold(guild.roleName)} role`), reply);
    }
});

test('a guild name always reads as a guild: never bold, never bare, never "verified as"', () => {
    for (const text of everyText()) {
        for (const guild of ALL) {
            assert.ok(!text.includes(bold(guild.label)), `guild name is bold: ${text}`);
            // "XYIAN OFFICIAL" on its own is the leadership role's name. Every use must be
            // "the XYIAN OFFICIAL guild" (or part of a role name like "ProjectXY Guild Verified").
            const bare = new RegExp(`${guild.label}(?! guild| Guild Verified)`);
            assert.ok(!bare.test(text), `bare "${guild.label}" in: ${text}`);
        }
        assert.ok(!/verified as \*\*/i.test(text), text);
    }
});

test('the verify reply does not claim the bot added anyone to the in-game guild', () => {
    for (const guild of ALL) {
        const reply = verifiedReply({ displayName: 'Name', username: 'name', guild });
        assert.ok(!/added to|joined|accepted/i.test(reply), reply);
        assert.ok(reply.includes(`the ${guild.label} guild (Guild ID ${guild.gameGuildId})`), reply);
    }
});

test('the reply shows the name the leader tagged, with the exact username in code style', () => {
    const reply = verifiedReply({ displayName: 'TenAgent', username: 'agentnegro23.', guild: GUILDS.xyian });
    assert.strictEqual(reply,
        '✅ Gave **TenAgent** (`agentnegro23.`) the **XYIAN Guild Verified** role. '
        + "They're a verified member of the XYIAN OFFICIAL guild (Guild ID 213797).");
    assert.strictEqual(memberLabel({ displayName: 'blanco12374', username: 'blanco12374' }), '`blanco12374`');
    assert.strictEqual(memberLabel({ displayName: '', username: 'solo' }), '`solo`');
});

test('names cannot turn into formatting, masked links or mention tokens', () => {
    // A live member is "._qahnaarin_.": in bold, Discord italicises it and drops both underscores.
    assert.strictEqual(memberLabel({ displayName: '._qahnaarin_.', username: '._qahnaarin_.' }), '`._qahnaarin_.`');
    assert.strictEqual(memberLabel({ displayName: '*Ten*_Agent_', username: 'ten_agent' }), '**\\*Ten\\*\\_Agent\\_** (`ten_agent`)');
    assert.strictEqual(memberLabel({ displayName: '[free gems](https://x.y)', username: 'x' }), '**\\[free gems\\](https://x.y)** (`x`)');
    assert.strictEqual(memberLabel({ displayName: '<@123456789012345678>', username: 'x' }), '**\\<@123456789012345678\\>** (`x`)');
    assert.strictEqual(escapeMarkdown('a\\b|c~d`e'), 'a\\\\b\\|c\\~d\\`e');
});

test('the member DM names their role, their guild as a guild, and the server it means', () => {
    for (const guild of ALL) {
        const dm = verifiedDm(guild, 'ARCH2 Addicts');
        assert.ok(dm.includes(`the ${bold(guild.roleName)} role`), dm);
        assert.ok(dm.includes(`member of the ${guild.label} guild`), dm);
        assert.ok(dm.includes('private guild channels in the ARCH2 Addicts server'), dm);
        assert.ok(!/ here\b/.test(dm), `a DM is not "here": ${dm}`);
        assert.ok(!/guild chat/.test(dm), `#guild-chat is XYIAN-only: ${dm}`);
        assert.ok(verifiedDm(guild).includes('in our Discord server'), verifiedDm(guild));
    }
});

test('which guild somebody is verified for goes by the exact name of the role', () => {
    const member = (...names) => ({ roles: { cache: names.map((name) => ({ name })) } });
    for (const guild of ALL) assert.strictEqual(guildOf(member('Moderator', guild.roleName)), guild);
    assert.strictEqual(guildOf(member('XYIAN OFFICIAL', 'ProjectXY Official', 'AI Enabled')), undefined, 'the leadership roles are something else');
});

test('the answer to a ⚔️ says whether the request was sent, and what to do if not', () => {
    assert.match(requestSentDm(), /request was sent/);
    assert.match(requestFailedDm(), /did not go through/);
    assert.ok(!/\bsent\b/.test(requestFailedDm()), requestFailedDm());
    assert.match(requestFailedDm(), /ask an official in the server/);
    assert.match(requestFailedDm(), /add it again/, 'the welcome DM stays open, so a second try works');
});

test('the other answers to a ⚔️: asked already, handled already, verified already', () => {
    assert.match(alreadyAskedDm(), /already have your guild verification request/);
    assert.match(alreadyAskedDm(), /Ask an official in the server/, 'who waits for long must have a way on');
    assert.ok(!/already have|don't have to/.test(alreadyHandledDm()), 'nobody has it any more, so nobody will answer it');
    assert.match(alreadyHandledDm(), /ask an official in the server/);
    for (const guild of ALL) assert.ok(alreadyVerifiedDm(guild).includes(`**${guild.roleName}**`));
});

test('every answer to a ⚔️, and the news that they are verified, ends with a thank-you, like every private message to a member', () => {
    for (const dm of [requestSentDm(), requestFailedDm(), alreadyAskedDm(), alreadyHandledDm(), alreadyVerifiedDm(GUILDS.xyian), ...ALL.map((guild) => verifiedDm(guild, 'ours'))]) assert.match(dm.split('\n').at(-1), /^💜 Thank you /, dm);
});

test('the wrong-guild error, both directions: guilds as guilds, and the role each command gives', () => {
    assert.ok(MISMATCHES[0].startsWith('❌ `!newxy` is for the XYIAN OFFICIAL guild, but you also named the ProjectXY guild.'), MISMATCHES[0]);
    assert.ok(MISMATCHES[1].startsWith('❌ `!newpxy` is for the ProjectXY guild, but you also named the XYIAN OFFICIAL guild.'), MISMATCHES[1]);
    for (const msg of MISMATCHES) {
        assert.ok(msg.includes(`\`!newxy @user\` (gives ${bold('XYIAN Guild Verified')})`), msg);
        assert.ok(msg.includes(`\`!newpxy @user\` (gives ${bold('ProjectXY Guild Verified')})`), msg);
    }
});

test('the usage hint gives the role for all four forms', () => {
    const line = usageLine();
    assert.ok(line.includes(`\`!verify @user xy\` or \`!newxy @user\` gives ${bold('XYIAN Guild Verified')}`), line);
    assert.ok(line.includes(`\`!verify @user pxy\` or \`!newpxy @user\` gives ${bold('ProjectXY Guild Verified')}`), line);
});

test('every alias in the usage hint resolves to the guild whose role it names', () => {
    assert.strictEqual(resolveGuildArg('xy').roleName, 'XYIAN Guild Verified');
    assert.strictEqual(resolveGuildArg('pxy').roleName, 'ProjectXY Guild Verified');
});

console.log(`  ${passed} passed`);
