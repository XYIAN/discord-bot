// Golden + structural tests for lib/prompt.js.
//
// The prompt IS the bot's instructions. A silent change to it is a silent
// change to every answer, so the first tests are golden hashes — same posture
// as test/knowledge-render.test.js pins the rendered facts.
//
// The last two tests are the ones that matter most. They assert that bot.js
// and scripts/answer-check.js hold NO second copy of the prompt text. Three
// copies existed before this module: askAI(), askAIWithVision() (repeating the
// persona verbatim), and answer-check.js. v3.22.0 fixed exactly this shape for
// the render suppression list, where a comment claimed a test kept two copies
// in step and no test actually compared them. A comment is not a guard.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
    PERSONA, TEXT_RULES, FACTS_HEADER, JOINING_NOTE, visionRules, todayNote, buildTextPrompt, buildVisionPrompt,
} = require('../lib/prompt');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  \u2713 ${name}`); }
    catch (e) { console.error(`  \u2717 ${name}\n    ${e.message}`); process.exitCode = 1; }
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

console.log('golden \u2014 what the bot is told must not change by accident');
test('persona is pinned', () => {
    assert.strictEqual(PERSONA.length, 412);
    assert.strictEqual(sha(PERSONA), '518a8e27af62a752efd8e679907534638d7149bab56471f51f7e4fcb43b3f396');
});
test('text rules are pinned', () => {
    assert.strictEqual(TEXT_RULES.length, 1075);
    assert.strictEqual(sha(TEXT_RULES), '96a0c2ea115ea51e30e96ac79baa70874508754ab4235a83400661baf30d3f4d');
});
test('vision rules are pinned', () => {
    const v = visionRules('CATEGORIES');
    assert.strictEqual(v.length, 2733);
    assert.strictEqual(sha(v), '8180e3dbf95ef530b7c0c9bce96ca18cbed1e6ebc600b28dfc12a497edd81d81');
});
test('the note about joining our guilds is pinned', () => {
    assert.strictEqual(JOINING_NOTE.length, 964);
    assert.strictEqual(sha(JOINING_NOTE), '270fd711ff2109efe3f8df1b86c6c48e4a78c39aae02630f865ccfd1826771c5');
});
test('the note about today is pinned', () => {
    assert.strictEqual(todayNote(0, []).length, 485);
    assert.strictEqual(sha(todayNote(0, [])), '81c685a00c69271e613c4b115ea4ee259460fd851a350806148a022697f74711');
});

console.log('composition');
test('the text prompt is persona + rules + facts + joining + today, in that order', () => {
    const now = Date.parse('2026-12-23T12:00:00Z');
    const out = buildTextPrompt('SOME FACTS', now);
    assert.ok(out.startsWith(PERSONA));
    assert.ok(out.indexOf(TEXT_RULES) === PERSONA.length);
    assert.ok(out.endsWith(FACTS_HEADER + 'SOME FACTS' + JOINING_NOTE + todayNote(now)));
});
test('the vision prompt reuses the SAME persona, byte for byte', () => {
    // It used to be a second hand-written copy inside askAIWithVision().
    assert.ok(buildVisionPrompt('f', 'c').startsWith(PERSONA));
});
test('the category whitelist is injected, not hardcoded', () => {
    const out = buildVisionPrompt('', 'runes, characters');
    assert.ok(out.includes('runes, characters'));
    assert.ok(!out.includes('knowledgeCategoryList'), 'leaked the bot.js helper name');
});
test('an empty knowledge block still yields a valid prompt', () => {
    // knowledgeAsText() returns '' if knowledge.json failed to load. The prompt
    // must still be well-formed rather than throwing on undefined.
    for (const v of [undefined, null, '']) {
        assert.ok(buildTextPrompt(v, 0).endsWith(FACTS_HEADER + JOINING_NOTE + todayNote(0)));
        assert.ok(buildVisionPrompt(v, 'c', 0).endsWith(FACTS_HEADER + JOINING_NOTE + todayNote(0)));
    }
});
test('the model is told the game day, which turns over at midnight UTC', () => {
    const says = (iso) => todayNote(Date.parse(iso)).match(/Today is (.+?) in game time/)[1];
    assert.strictEqual(says('2026-12-23T12:00:00Z'), 'Wednesday, 23 December 2026');
    assert.strictEqual(says('2027-01-01T15:58:00-08:00'), 'Friday, 1 January 2027');
    assert.strictEqual(says('2027-01-01T16:00:00-08:00'), 'Saturday, 2 January 2027');
});
test('what has started and what has not is in both prompts', () => {
    const now = Date.parse('2026-12-23T12:00:00Z');
    for (const out of [buildTextPrompt('f', now), buildVisionPrompt('f', 'c', now)]) {
        assert.match(out, /\nHas started: 2nd Anniversary Celebration \(/);
        assert.match(out, /\nHas NOT started yet: Treasure Rush \(from 26 December 2026/);
    }
});
test('the bot leaves the date to the prompt, for text and for screenshots', () => {
    const src = read('bot.js');
    assert.ok(src.includes('prompts.buildTextPrompt(knowledgeAsText());'));
    assert.ok(src.includes('prompts.buildVisionPrompt(knowledgeAsText(), knowledgeCategoryList());'));
});
test('without a date both prompts use the present moment', () => {
    for (const out of [buildTextPrompt('f'), buildVisionPrompt('f', 'c')]) assert.ok(out.endsWith(todayNote(Date.now())));
});
test('everything before the date is the same every day, so OpenAI can keep it in its cache', () => {
    const [a, b] = ['2026-12-23', '2027-01-02'].map((d) => buildTextPrompt('SOME FACTS', Date.parse(d)));
    const same = a.slice(0, a.indexOf('--- TODAY ---'));
    assert.ok(same.endsWith(`SOME FACTS${JOINING_NOTE}\n\n`) && b.startsWith(same) && a !== b);
});

console.log('safety rules that must survive any edit');
test('the PRICES rule is present \u2014 it guards real-money claims', () => {
    assert.ok(TEXT_RULES.includes('PRICES:'));
    assert.ok(/may be out of date|check in-game/i.test(TEXT_RULES));
});
test('the never-fabricate rule is present in both modes', () => {
    assert.ok(/Never guess or fabricate/i.test(TEXT_RULES));
    assert.ok(/not fabrication|Do not invent/i.test(visionRules('c')));
});
test('"guild" never "clan" survives in both modes', () => {
    assert.ok(TEXT_RULES.includes('never "clan"'));
    assert.ok(visionRules('c').includes('never "clan"'));
});

console.log('single source \u2014 no second copy anywhere');
const PROMPT_FINGERPRINT = 'You are Arch AI \u2014 a cybernetic wizard';
test('bot.js holds no inline copy of the prompt', () => {
    const bot = read('bot.js');
    assert.ok(!bot.includes(PROMPT_FINGERPRINT),
        'bot.js has its own copy of the prompt again \u2014 it must call lib/prompt.js');
});
test('answer-check.js holds no inline copy of the prompt', () => {
    // This is the copy that caused the trouble: a verification script with its
    // own prompt keeps passing while validating a prompt that no longer ships.
    const ac = read('scripts/answer-check.js');
    assert.ok(!ac.includes(PROMPT_FINGERPRINT),
        'answer-check.js has its own copy of the prompt again \u2014 it must call lib/prompt.js');
});

console.log(`\n${passed} passed`);
