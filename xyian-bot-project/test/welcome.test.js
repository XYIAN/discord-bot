'use strict';

// Welcome copy — both embeds must fit Discord's limits and stay in sync.
//
// Discord hard limits: embed description 4096 chars, title 256, footer 2048.
// The DM is the surface most likely to breach 4096 as the tour grows — this is
// the test that catches it BEFORE a member joins and the send 400s silently
// into the `catch { /* DMs disabled */ }`.

const assert = require('assert');
const welcome = require('../lib/welcome');

const SAMPLE = {
    memberMention: '<@123456789012345678>',
    username: 'TestPlayer',
    emoji: '🤖',
    roleName: 'AI Enabled',
    guildId: '987654321098765432',
};

function run(name, fn) {
    try { fn(); console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}`); throw e; }
}

console.log('welcome.test.js');

run('public welcome fits Discord embed limits', () => {
    const w = welcome.publicWelcome(SAMPLE);
    assert.ok(w.description.length <= 4096, `public description ${w.description.length} > 4096`);
    assert.ok(w.title.length <= 256, `public title ${w.title.length} > 256`);
    assert.ok(w.footer.length <= 2048, `public footer too long`);
});

run('DM welcome fits Discord embed limits', () => {
    const w = welcome.dmWelcome(SAMPLE);
    assert.ok(w.description.length <= 4096, `DM description ${w.description.length} > 4096`);
    assert.ok(w.title.length <= 256, `DM title too long`);
    assert.ok(w.footer.length <= 2048, `DM footer too long`);
});

run('no unresolved interpolation on either surface', () => {
    for (const w of [welcome.publicWelcome(SAMPLE), welcome.dmWelcome(SAMPLE)]) {
        assert.ok(!/undefined|\[object Object\]|NaN/.test(w.description), 'leaked placeholder in description');
        assert.ok(!/undefined/.test(w.title), 'leaked placeholder in title');
    }
});

run('every channel mention points at a channel the module knows', () => {
    // A typo'd or hand-pasted id would render as a dead "#deleted-channel"
    // link for every new member. Both surfaces may only mention ids that are
    // in CHANNELS (plus none at all from elsewhere).
    const known = new Set(Object.values(welcome.CHANNELS).map((c) => c.id));
    for (const w of [welcome.publicWelcome(SAMPLE), welcome.dmWelcome(SAMPLE)]) {
        for (const [, id] of w.description.matchAll(/<#(\d+)>/g)) {
            assert.ok(known.has(id), `mention of unknown channel id ${id}`);
        }
    }
});

run('channel ids look like Discord snowflakes', () => {
    for (const [key, c] of Object.entries(welcome.CHANNELS)) {
        assert.ok(/^\d{17,20}$/.test(c.id), `${key} id "${c.id}" is not a snowflake`);
    }
});

run('both surfaces share the strategy tour verbatim', () => {
    // The single-source rule: the strategy line is built once and must appear
    // unedited on both surfaces, or they will drift like the guild power
    // minimums once did.
    const line = welcome.strategyLine();
    assert.ok(welcome.publicWelcome(SAMPLE).description.includes(line), 'public missing strategy line');
    assert.ok(welcome.dmWelcome(SAMPLE).description.includes(line), 'DM missing strategy line');
});

run('core rooms are on both surfaces', () => {
    for (const key of ['crossServer', 'archAi', 'achievements', 'clips', 'dabCorner']) {
        const mention = `<#${welcome.CHANNELS[key].id}>`;
        assert.ok(welcome.publicWelcome(SAMPLE).description.includes(mention), `public missing ${key}`);
        assert.ok(welcome.dmWelcome(SAMPLE).description.includes(mention), `DM missing ${key}`);
    }
});

run('DM-only essentials: rules, recruit URL, verification hook', () => {
    const d = welcome.dmWelcome(SAMPLE).description;
    assert.ok(d.includes(`<#${welcome.CHANNELS.rules.id}>`), 'DM missing rules channel');
    assert.ok(d.includes(`https://discord.com/channels/${SAMPLE.guildId}/${welcome.CHANNELS.guildRecruit.id}`), 'DM recruit pointer must be a full URL');
    assert.ok(d.includes('⚔️'), 'DM missing guild-verification hook');
});

run('a join DM is recognized by its author and title, also years later', () => {
    // The ⚔️ under it has to work on the ones members got since March 2026, whose ids were
    // not saved. So the title is pinned here word for word.
    const dm = { author: { id: 'elder' }, embeds: [{ title: 'Welcome to Arch 2 Addicts!' }] };
    assert.strictEqual(welcome.dmWelcome(SAMPLE).title, dm.embeds[0].title);
    assert.ok(welcome.isDmWelcome(dm, 'elder'));
    assert.ok(!welcome.isDmWelcome({ ...dm, author: { id: 'somebody' } }, 'elder'));
    assert.ok(!welcome.isDmWelcome({ ...dm, embeds: [] }, 'elder'));
});

run('AI-access instructions carry the configured emoji and role', () => {
    for (const w of [welcome.publicWelcome(SAMPLE), welcome.dmWelcome(SAMPLE)]) {
        assert.ok(w.description.includes(SAMPLE.emoji), 'missing reaction emoji');
        assert.ok(w.description.includes(`**${SAMPLE.roleName}**`), 'missing role name');
    }
});

run('guild requirements come from guild-requirements.js, not a local copy', () => {
    // Spot-check: the live power numbers surface on both, so a floor change in
    // guild-requirements.js propagates here with no welcome edit.
    const guildReqs = require('../lib/guild-requirements');
    for (const w of [welcome.publicWelcome(SAMPLE), welcome.dmWelcome(SAMPLE)]) {
        assert.ok(w.description.includes(guildReqs.guildLines()), 'guildLines() not rendered verbatim');
        assert.ok(w.description.includes(guildReqs.welcomeLine()), 'welcomeLine() not rendered verbatim');
    }
});

console.log('welcome.test.js: all passed');
