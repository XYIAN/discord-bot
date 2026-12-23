'use strict';

// Tests for where new achievement roles land. Run:
//   node xyian-bot-project/test/role-placement.test.js
const assert = require('assert');
const { planRoles, misplaced, ordered } = require('../lib/role-placement');
const { ACHIEVEMENT_ROLES } = require('../lib/achievement-tracks');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const BOT = { id: 'bot', roles: ['100', '103'] };
const role = (id, name, position, extra = {}) => ({ id: String(id), name, position, permissions: '0', ...extra });
/** The live server's shape on 2026-12-22, after the rank order fix: contiguous, bot's own role fourth from the top. */
const LIVE = () => [
    role(100, 'XYIAN OFFICIAL', 24), role(101, 'Admin', 23), role(102, 'XYIAN Guild Verified', 22), role(103, 'arch2', 21, { tags: { bot_id: 'bot' } }),
    role(104, 'Supreme Arena', 20), role(126, 'Arch Legend', 14), role(125, 'Arch Warlord', 13), role(124, 'Arch Veteran', 12), role(123, 'Arch Tactician', 11),
    role(110, 'ArchAddict', 10), role(111, 'Moderator', 9), role(130, 'Arch Adept', 2), role(131, 'Dab Corner Regular', 1), role(1, '@everyone', 0),
];
/** Discord, as observed: a new role goes to position 1 and nothing else moves; a PATCH sets positions, then everything is renumbered in order. */
const create = (roles, wanted, firstId = 200) => roles.concat(wanted.map((w, i) => role(firstId + i, w.name, 1)));
const patch = (roles, moves) => { const o = ordered(roles.map((r) => { const m = moves.find((x) => x.name === r.name); return m ? { ...r, position: m.position } : r; })); return o.map((r, i) => ({ ...r, position: o.length - 1 - i })); };
const names = (roles) => ordered(roles).map((r) => r.name);
const EXPECTED = ['XYIAN OFFICIAL', 'Admin', 'XYIAN Guild Verified', 'arch2', 'Member of the Month', 'Supreme Arena', 'Arch Legend', 'Arch Warlord', 'Arch Veteran', 'Arch Tactician',
    'Arch Mentor', 'Runesmith', 'Build Theorist', 'Ambassador', 'Hearthguard', 'Clip Director', 'ArchAddict', 'Moderator', 'Arch Adept', 'Dab Corner Regular', '@everyone'];

test('a full run ends in exactly the order the dry run printed', () => {
    const plan = planRoles(LIVE(), ACHIEVEMENT_ROLES, BOT);
    assert.deepStrictEqual(plan.create.map((w) => w.name), ['Arch Mentor', 'Runesmith', 'Build Theorist', 'Ambassador', 'Hearthguard', 'Clip Director', 'Member of the Month']);
    assert.deepStrictEqual(names(plan.after), EXPECTED);
    const live = patch(create(LIVE(), plan.create), plan.move);
    assert.deepStrictEqual(names(live), EXPECTED);
    assert.deepStrictEqual(misplaced(live, ACHIEVEMENT_ROLES, plan.move.map((m) => m.name), BOT), []);
});
test('only new roles are moved, and never to the height of the bot\'s highest role', () => {
    const { move } = planRoles(LIVE(), ACHIEVEMENT_ROLES, BOT);
    assert.ok(move.every((m) => !LIVE().some((r) => r.name === m.name)));
    assert.ok(move.every((m) => m.position < 24));
});
test('creating without placing is caught: this is what the first version of the script left behind', () => {
    const stranded = create(LIVE(), ACHIEVEMENT_ROLES.filter((w) => w.place));
    assert.strictEqual(misplaced(stranded, ACHIEVEMENT_ROLES, ACHIEVEMENT_ROLES.map((w) => w.name), BOT).length, 7);
});
test('a run that died after creating is finished by the next one', () => {
    const two = ACHIEVEMENT_ROLES.filter((w) => ['Arch Mentor', 'Member of the Month'].includes(w.name));
    const half = create(LIVE(), two);
    const plan = planRoles(half, ACHIEVEMENT_ROLES, BOT);
    assert.strictEqual(plan.create.length, 5);
    assert.strictEqual(plan.move.length, 7, 'the two stranded ones move as well');
    assert.deepStrictEqual(names(patch(create(half, plan.create, 300), plan.move)), EXPECTED);
});
test('when everything is in place it does nothing, even if a role was dragged somewhere else above ArchAddict', () => {
    const plan = planRoles(LIVE(), ACHIEVEMENT_ROLES, BOT);
    const live = patch(create(LIVE(), plan.create), plan.move);
    assert.deepStrictEqual(planRoles(live, ACHIEVEMENT_ROLES, BOT).move, []);
    const dragged = patch(live, [{ name: 'Runesmith', position: live.find((r) => r.name === 'Arch Legend').position }]);
    const again = planRoles(dragged, ACHIEVEMENT_ROLES, BOT);
    assert.deepStrictEqual([again.create.length, again.move.length], [0, 0]);
});
test('ties at the bottom do not matter: the list as it was before the rank order fix, ranks aside', () => {
    const tied = LIVE().map((r) => (['Moderator', 'Arch Adept', 'Dab Corner Regular'].includes(r.name) ? { ...r, position: 1 } : r));
    assert.deepStrictEqual(names(planRoles(tied, ACHIEVEMENT_ROLES, BOT).after).slice(0, 16), EXPECTED.slice(0, 16));
});
test('it refuses BEFORE creating anything when there is no right place', () => {
    const without = (name) => LIVE().filter((r) => r.name !== name);
    assert.throws(() => planRoles(without('Arch Tactician'), ACHIEVEMENT_ROLES, BOT), /Arch Tactician.*not found/);
    assert.throws(() => planRoles(without('arch2'), ACHIEVEMENT_ROLES, BOT), /bot's own role not found/);
    assert.throws(() => planRoles(LIVE(), ACHIEVEMENT_ROLES, { id: 'bot', roles: ['103'] }), /not below the bot's highest role/);
    // The ranks tied at the bottom under ArchAddict: the state the server really was in that morning.
    const morning = LIVE().map((r) => (/^Arch (Legend|Warlord|Veteran|Tactician)$/.test(r.name) ? { ...r, position: 1 } : r));
    assert.throws(() => planRoles(morning, ACHIEVEMENT_ROLES, BOT), /below ArchAddict/);
});

let passed = 0;
for (const [name, fn] of tests) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}
console.log(`\n${passed}/${tests.length} passed`);
