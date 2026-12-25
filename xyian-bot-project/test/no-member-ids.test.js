'use strict';

// No Discord id of a member in this repo: it is public. Run:
//   node xyian-bot-project/test/no-member-ids.test.js
//
// Discord ids are numbers of 17 to 20 digits. A member's id cannot be told from a
// channel's, so every such number has to be on the list below. If this test fails:
//   - a member's id: take it out. seeds/suggestions.json names people by key, and the
//     environment holds who they are (docs/ENV-AND-CHANNELS.md, CONTRIBUTORS and OWNER_ID).
//     It does not go on the list, not even with a comment.
//   - a server, channel, role, emoji or message: add it to its group.
//   - a sample in a test: build it, for example '7'.repeat(18), or give it ten zeros in a
//     row, which no real id has. Then it needs no entry.
// Not seen: an id that is split up, or written in base64 or hex.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const KNOWN = {
    'our server': `
    1419944148701679686`,
    'our channels, and those of old guides': `
    1424322391160393790 1419944464608268410 1424785709914521701 1424784471395274803 1419521725418180618 1419944149410648115
    1425322796820725760 1419944149410648116 1540418122996121720 1424329611969433703 1424530610059350086 1429497007814479903
    1547116531161497600 1498069222801277038 1585131714437451866 1487582861912444979 1421930658737164531 1419944602651197511
    1421948149827895498 1429496650627551332 1487582830702759936 1487582836327186482 1487582841507151883 1487582846548971620
    1487582851808624731 1487582856732606596 1487582867822215300 1487582873094721789 1563903165903016058 1424140203152375989
    1539266485648760844 1424147322811580518 1487167727608266863 1487167728556052752 1487167729910677564 1425139641199235133
    1487099280228614194 1487095169743327303 1425139850599731365 1425139939758178375 1585748042173259980`,
    'our roles': `
    1492192809426620566 1424599883502977024 1488667635326386226 1488667640384979012 1488667645741105203 1488667650841116693
    1424144223501815808 1424144920096014448 1424146498475659415 1539266483022987275 1539266483794747452`,
    'messages of the bot': `
    1478934754848931930 1477906768272166925 1478172709719380081 1580722084126924821 1580726076299157606
    1585740775310889043`,
    'the official Archero 2 server: itself, its channels, forum posts and messages': `
    1268830572743102505 1268897602645000235 1351173174792032306 1279024218473758770 1301516076445732915 1268835262159654932
    1328676420263743531 1268897372264730645 1326343230119477362 1298597301463420939 1442528656126902382 1367289688267816980
    1268897760728449064 1319050172751282297 1268830572743102508 1385569804383158293 1318206509917802517 1507120948669841479
    1546626243204489236 1582914970323001344 1583162535152976015 1582915532284366959 1545622014155554927 1577245697101537281
    1409849031802486877 1417465303591424000 1422052262527766613 1430075100769816606 1437728646751064074 1450327577515266214
    1450443084486807724 1450443180439765294 1450695370572042383 1452550349453004911 1461361911403647078 1461361985940619450
    1468489816759992413 1468489856463409152 1481247660290605229 1481247763562889216 1481247811210051717 1485940389335793674
    1493155732546125884 1493155780730290196 1493155818382688317 1493155856416636978 1503943842288766977 1503945129516335144
    1509829221944659999 1510920633817763960 1510921132386291762 1510921197053939813 1510921456299540562 1518466603887628431
    1521809920368836748 1521809978443305041 1521810006436085821 1521833122029764629 1522510882398011393 1526862522060378183
    1529745476973236305 1531961326572933201 1531961374521954345 1537293820947865600 1545267409156309003 1545374003496230952
    1545374421571870740 1545375392825610261 1549062283446067254 1549062349904805929 1557963802203529299 1557963855378907137
    1557963932709159034 1557964401284227153 1564557140780388463 1567437003660988519 1570751485720137751 1579799680630530129 1477213689022120019`,
    'samples, invented for tests, and one emoji': `
    123456789012345678 555000111222333444 555000111222333555 111111111111111111 222222222222222222 333333333333333333
    444444444444444444 555555555555555555 1499866829911363765 987654321098765432`,
};
const LISTED = new Set(Object.values(KNOWN).join(' ').split(/\s+/).filter(Boolean));

const ROOT = path.join(__dirname, '..', '..');

/** Where a number that is not on the list stands, as "file:line". Never the number: this output is public too. */
function unlisted(file, data) {
    // A checksum (64 signs) can have 17 digits in a row by chance. It is no id, and nothing else is that long.
    const hits = (t) => [...t.replace(/\b[0-9a-f]{64}\b/g, '').matchAll(/(?<!\d)\d{17,20}(?!\d)/g)].some(([n]) => !LISTED.has(n) && !/0{10}/.test(n));
    // Byte by byte, so no encoding hides a digit; without the zero bytes too, which UTF-16 puts between them.
    const bytes = Buffer.from(data).toString('latin1');
    const lines = new Set([bytes, bytes.replaceAll('\0', '')].flatMap((text) => text.split('\n').flatMap((line, i) => (hits(line) ? [i + 1] : []))));
    return [...(hits(file) ? [`the name of a file in ${path.dirname(file).replace(/\d{17,20}/g, '…')}`] : []), ...[...lines].map((n) => `${file}:${n}`)];
}

/** Every file git has or would take with `git add`, so a new file is seen before its first commit. */
function repoFiles() {
    return [...new Set(execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8 }).split('\0').filter(Boolean))];
}

let passed = 0;
const test = (name, fn) => {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
};

test('no file in the repo holds a long number that is not on the list', () => {
    let read = 0;
    const found = repoFiles().flatMap((file) => {
        let data;
        try { data = fs.readFileSync(path.join(ROOT, file)); }
        catch (e) { if (['ENOENT', 'EISDIR'].includes(e.code)) return []; throw e; }       // deleted, or a linked folder
        read++;
        return unlisted(file, data);
    });
    assert.ok(read > 100, `only ${read} files were read`);
    assert.deepStrictEqual(found, [], `long numbers that are not on the list, see the top of this test:\n    ${found.join('\n    ')}`);
});
test('the live ledger is not tracked, and git ignores it', () => {
    const tracked = execFileSync('git', ['ls-files', 'xyian-bot-project/data'], { cwd: ROOT, encoding: 'utf8' });
    assert.ok(!/suggestions/.test(tracked), 'data/suggestions.json is tracked');
    for (const name of ['suggestions.json', 'suggestions.damaged-1.json']) execFileSync('git', ['check-ignore', '-q', `xyian-bot-project/data/${name}`], { cwd: ROOT });
});
test('no file is skipped for its encoding: UTF-16 from a spreadsheet, a stray zero byte, text inside a picture', () => {
    const id = '7'.repeat(18), csv = `name,id\nsomeone,${id}\n`;
    const forms = {
        'UTF-16, little end first': Buffer.from(csv, 'utf16le'), 'UTF-16, big end first': Buffer.from(csv, 'utf16le').swap16(),
        'a zero byte elsewhere': Buffer.from(`a\0b\n${id}`), 'a zero byte inside the id': Buffer.from(`\n${id.slice(0, 9)}\0${id.slice(9)}`),
        'zero bytes between ids': Buffer.from(`\n${id}\0${id}`), 'a picture': Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13, 0xff, 0x0a]), Buffer.from(`tEXtComment\0by ${id}`)]),
    };
    for (const [what, data] of Object.entries(forms)) assert.deepStrictEqual(unlisted('a/b.csv', data), ['a/b.csv:2'], what);
});
test('an invented number with ten zeros in a row needs no entry', () => {
    for (const n of ['1000000000000000001', '1451000000000000000', '200000000000000000']) assert.deepStrictEqual(unlisted('a.md', `url/${n}/x`), [], n);
    assert.deepStrictEqual(unlisted('a.md', `1${'0'.repeat(9)}${'7'.repeat(8)}`), ['a.md:1']);
});
test('the search finds an id in every form it has been written in, and does not repeat it', () => {
    const id = '7'.repeat(18);
    const forms = [`"userId": "${id}",`, `const OWNER_ID = process.env.OWNER_ID || '${id}';`, `Thanks to <@${id}>!`, `| someone | \`${id}\` |`, `const PEOPLE = ['${id}'];`, `new Set([${id}n])`, `{ ${id}: 'someone' }`, `at=${id}&x`, id];
    for (const form of forms) assert.deepStrictEqual(unlisted('a/b.md', `one\n${form}\nthree`), ['a/b.md:2'], form);
    assert.deepStrictEqual(unlisted(`notes/${id}.json`, ''), ['the name of a file in notes']);
    assert.deepStrictEqual(unlisted('a.md', `${'7'.repeat(16)} ${'7'.repeat(21)} ${[...LISTED][0]}`), []);
});

console.log(`\n${passed} passed${process.exitCode ? ', with FAILURES' : ''}`);
