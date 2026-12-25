'use strict';

// Tests for CHANGELOG.md parsing. Run:
//   node xyian-bot-project/test/changelog.test.js
//
// Written after v3.17.0 and v3.18.0 both deployed successfully but posted
// nothing to #changelog: the parser only ever recognised `- ` bullets, and both
// entries were written as prose. The bug was silent — the deploy log said
// "no changelog entries" and that read like a statement of fact.
const assert = require('assert');
const { parseChangelog, linesForVersion, linesFromSection, isPosted } = require('../lib/changelog');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

const BULLET_ENTRY = `# Changelog

## [3.16.0] - 2026-08-03

### Moderation commands

Moderators had no way to manage roles.

- \`!role @user add|remove <role>\` — add or remove a role
- \`!timeout @user <30m>\` — temporarily mute

## [3.15.0] - 2026-08-01

- older thing
`;

const PROSE_ENTRY = `# Changelog

## [3.18.0] - 2026-08-04

### Community knowledge import, slice 5

Knowledge base 730 to 1033 keys.

**Arena modes (+55).** Ten of these collided with existing values.

## [3.16.0] - 2026-08-03

- a bullet
`;

console.log('parseChangelog — version');
test('reads the newest version', () => {
    assert.strictEqual(parseChangelog(BULLET_ENTRY).version, '3.16.0');
    assert.strictEqual(parseChangelog(PROSE_ENTRY).version, '3.18.0');
});
test('falls back to 0.0.0 rather than throwing on junk', () => {
    assert.strictEqual(parseChangelog('no entries here').version, '0.0.0');
    assert.strictEqual(parseChangelog('').version, '0.0.0');
    assert.strictEqual(parseChangelog(null).version, '0.0.0');
});

console.log('parseChangelog — bullet entries');
test('extracts bullets, strips the marker, tags them', () => {
    const r = parseChangelog(BULLET_ENTRY);
    const bullets = r.blocks.filter((b) => b.kind === 'bullet').map((b) => b.text);
    assert.deepStrictEqual(bullets, [
        '`!role @user add|remove <role>` — add or remove a role',
        '`!timeout @user <30m>` — temporarily mute',
    ]);
});
test('does not bleed into the next version entry', () => {
    assert.ok(!parseChangelog(BULLET_ENTRY).lines.some((l) => /older thing/.test(l)));
});

console.log('parseChangelog — prose entries (the v3.17/v3.18 bug)');
test('a prose entry yields lines instead of silently yielding none', () => {
    const r = parseChangelog(PROSE_ENTRY);
    assert.ok(r.lines.length > 0, 'prose entry parsed to zero lines — the original bug');
    assert.ok(r.blocks.every((b) => b.kind === 'prose'));
});
test('keeps the subheading and the paragraphs, drops the version title', () => {
    const r = parseChangelog(PROSE_ENTRY);
    assert.deepStrictEqual(r.lines, [
        '### Community knowledge import, slice 5',
        'Knowledge base 730 to 1033 keys.',
        '**Arena modes (+55).** Ten of these collided with existing values.',
    ]);
});
test('does not bleed into the next entry', () => {
    assert.ok(!parseChangelog(PROSE_ENTRY).lines.some((l) => /a bullet/.test(l)));
});

console.log('parseChangelog — MIXED entries (the v3.19.0 near-miss)');
const MIXED_ENTRY = `# Changelog

## [3.19.0] - 2026-08-04

### Characters merged

**Characters (+48).** This was the topic held back longest.

### Fix: owner-only commands were disabled for everyone

- \`OWNER_ID\` is not set, so nobody could run them.
- The refusal now says which of the two it is.
`;
test('an entry with BOTH prose and bullets keeps all of it', () => {
    // The first version of this module let bullets win outright whenever any
    // were present. v3.19.0 has substantial prose AND a bullet list, so that
    // rule would have silently dropped its entire first half — the same quiet
    // content loss this module exists to prevent.
    const r = parseChangelog(MIXED_ENTRY);
    assert.ok(r.lines.some((l) => /Characters \(\+48\)/.test(l)), 'prose half was dropped');
    assert.ok(r.lines.some((l) => /OWNER_ID.*not set/.test(l)), 'bullet half was dropped');
});
test('preserves document order and tags each block', () => {
    const kinds = parseChangelog(MIXED_ENTRY).blocks.map((b) => b.kind);
    assert.deepStrictEqual(kinds, ['prose', 'prose', 'prose', 'bullet', 'bullet']);
});

console.log('an Unreleased section must not hijack the release notes');
const WITH_UNRELEASED = `# Changelog

## [Unreleased]

- work in progress, not shipped

## [3.22.0] - 2026-08-04

- the real release
`;
test('version and notes come from the SAME heading', () => {
    // A bare indexOf('## [') took the version from the first SEMVER heading and
    // the body from the first heading of any kind, so adding a conventional
    // Unreleased section made v3.22.0 announce the unshipped notes.
    const r = parseChangelog(WITH_UNRELEASED);
    assert.strictEqual(r.version, '3.22.0');
    assert.ok(r.lines.some((l) => /the real release/.test(l)), 'lost the real notes');
    assert.ok(!r.lines.some((l) => /work in progress/.test(l)), 'leaked Unreleased notes');
});
test('a section stops at the next heading of ANY kind', () => {
    const md = '## [2.0.0] - x\n\n- two\n\n## [Unreleased]\n\n- wip\n';
    const r = linesForVersion(md, '2.0.0');
    assert.deepStrictEqual(r.lines, ['two']);
});
test('a `## [` inside body text does not split the section', () => {
    // Only a LINE-START heading counts.
    const md = '## [1.0.0] - x\n\n- see the `## [foo]` syntax\n- second bullet\n';
    assert.strictEqual(linesForVersion(md, '1.0.0').lines.length, 2);
});
test('a file with only an Unreleased section reports no version', () => {
    const r = parseChangelog('# Changelog\n\n## [Unreleased]\n\n- wip\n');
    assert.strictEqual(r.version, '0.0.0');
});

console.log('linesForVersion');
test('finds a historical bullet release', () => {
    const r = linesForVersion(BULLET_ENTRY, '3.15.0');
    assert.deepStrictEqual(r.lines, ['older thing']);
});
test('finds a historical prose release — so !post-changelog can repair 3.17/3.18', () => {
    const r = linesForVersion(PROSE_ENTRY, '3.18.0');
    assert.ok(r.lines.length > 0);
    assert.ok(r.blocks.every((b) => b.kind === 'prose'));
});
test('returns null for a version that is not in the file', () => {
    assert.strictEqual(linesForVersion(BULLET_ENTRY, '9.9.9'), null);
});
test('distinguishes "absent" from "present but empty"', () => {
    // null means "no such release"; an empty list means "released, no notes".
    // Collapsing the two would make !post-changelog report the wrong thing.
    assert.strictEqual(linesForVersion('## [1.0.0] - x\n', '2.0.0'), null);
    assert.deepStrictEqual(linesForVersion('## [1.0.0] - x\n', '1.0.0').lines, []);
});

console.log('linesFromSection — edge cases');
test('handles an empty or missing section safely', () => {
    assert.deepStrictEqual(linesFromSection('').lines, []);
    assert.deepStrictEqual(linesFromSection(null).lines, []);
});
test('ignores a hyphen that is not a list marker', () => {
    // "-5% damage" must not be mistaken for a bullet.
    const r = linesFromSection('## [1.0.0] - x\n\n-5% damage on this build\n');
    assert.deepStrictEqual(r.blocks, [{ kind: 'prose', text: '-5% damage on this build' }]);
});

console.log('isPosted: are the notes of this version in the channel?');
const posted = (version, { author = 'elder', title = `📦 XYIAN Bot v${version}` } = {}) => ({ author: { id: author }, embeds: [{ title }] });
const isThere = (messages, version = '3.6.1') => isPosted(messages, { version, botId: 'elder' });
test('found under older ones that were posted by hand later (issue #88)', () => {
    assert.ok(isThere([posted('3.2.0'), posted('3.1.0'), posted('3.6.1'), posted('3.6.0')]));
    assert.ok(isThere([posted('3.6.1')]));
});
test('not there: never posted, only a number that starts the same, somebody else wrote it, or something else', () => {
    assert.ok(!isThere([]));
    for (const other of ['3.6.10', '3.6.0', '13.6.1', '3.6.11']) assert.ok(!isThere([posted(other)]), other);
    assert.ok(!isThere([posted('3.6.1')], '3.6.10'));
    assert.ok(!isThere([posted('3.6.1', { author: 'a member' })]));
    assert.ok(!isThere([{ author: { id: 'elder' }, embeds: [] }, { author: { id: 'elder' } }, posted('', { title: undefined }), { author: { id: 'elder' }, embeds: [{ description: 'v3.6.1' }] }]));
});

console.log('the real CHANGELOG.md');
test('every release in the repo parses to at least one line', () => {
    const fs = require('fs');
    const path = require('path');
    const md = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8');
    const versions = [...md.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((m) => m[1]);
    assert.ok(versions.length > 5, 'expected a real changelog');
    const empty = versions.filter((v) => (linesForVersion(md, v) || { lines: [] }).lines.length === 0);
    assert.deepStrictEqual(empty, [], `these releases would post nothing: ${empty.join(', ')}`);
});

console.log(`\n${passed} passed`);
