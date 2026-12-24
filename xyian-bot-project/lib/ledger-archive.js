'use strict';

// ── The public ledger, for the scripts ───────────────────────────────────────
// seeds/suggestions.json is the repo's copy of who contributed what: keys instead of
// Discord ids, because the repo is public. The live ledger is on the Railway volume;
// the bot adds to it whatever it lacks from here at its next boot.
//
// The scripts used to read a missing ledger as an empty one. sync-facts.js would then
// have credited everybody again in a new file, and nothing would have said so. Here a
// ledger that cannot be read is an error.

const fs = require('fs');
const path = require('path');
const { readLedger } = require('./weekly-backup');
const { parseContributors, keysWithoutEntry, wrongKeys } = require('./contributors');
const { creditedAccounts } = require('./contributions');

const ARCHIVE_PATH = path.join(__dirname, '..', 'seeds', 'suggestions.json');

/** @returns {{records: Array, people: Map, problem: string|null}} problem: why no key can be named */
function loadArchive() {
    let ledger;
    try { ledger = readLedger(fs.readFileSync(ARCHIVE_PATH, 'utf8')); } catch (e) { ledger = readLedger(null, e); }
    if (!ledger.ok) throw new Error(`seeds/suggestions.json cannot be used: ${ledger.problem}`);
    return { records: ledger.records, ...parseContributors(process.env.CONTRIBUTORS) };
}

function keyOf(people, userId) {
    const hit = [...people].find(([, p]) => p.id === String(userId));
    return hit ? hit[0] : null;
}

/** The username a record is credited to, or its key when CONTRIBUTORS does not say. */
function nameOf(people, key) {
    return people.has(key) ? people.get(key).by : key;
}

/** Why nothing may be written yet, in words. Empty when all is well. */
function refusals({ archive, strangers = [], wrong = new Map() }) {
    if (archive.problem) return [archive.problem];
    const without = keysWithoutEntry(archive.records, archive.people);
    const broken = [
        ...(without.length ? [`CONTRIBUTORS has no entry for ${without.join(', ')}`] : []),
        ...[...wrong].map(([key, why]) => `CONTRIBUTORS is wrong for ${key}: ${why}`),
    ];
    // First things first: a person whose own entry is missing or wrong looks like a new one, and must not get a second key.
    return broken.length ? broken
        : strangers.map((s) => `${s.username} has no key yet. Add ${s.key}=<their Discord user id>:${s.username} to CONTRIBUTORS, in Railway and in the .env (Discord: right-click the member, Copy User ID)`);
}

/**
 * Credit contributions the archive does not have.
 *
 * @param {Array<{text, username, userId, date}>} contributions `!addfact` messages
 * @param {Array<{text, userId}>} [messages] every contribution command in the channel, to check the keys against
 * @returns {{uncredited: Array, add: Array, strangers: Array<{key, username}>, wrong: Map}}
 *          add: records for the archive, by key. Complete only when nobody is a stranger.
 */
function planCredits({ archive, contributions, messages = contributions }) {
    const { records, people } = archive;
    const head = (t) => String(t || '').toLowerCase().substring(0, 40);
    const have = records.map((r) => head(r.text)).filter(Boolean);
    const uncredited = contributions.filter((c) => !have.some((t) => t.includes(head(c.text)) || head(c.text).includes(t)));

    const last = Math.max(0, ...[...people.keys(), ...records.map((r) => r.contributor || '')].map((key) => Number(key.slice(1)) || 0));
    const unknown = [...new Map(uncredited.filter((c) => !keyOf(people, c.userId)).map((c) => [c.userId, c.username])).values()];
    const strangers = unknown.map((username, i) => ({ key: `c${last + 1 + i}`, username }));

    let id = Math.max(0, ...records.map((r) => r.id || 0));
    const add = uncredited.filter((c) => keyOf(people, c.userId)).map((c) => ({
        id: ++id, text: c.text.substring(0, 200), contributor: keyOf(people, c.userId),
        at: new Date(c.date).toISOString(), status: 'approved', approvedVia: 'fact_sync',
    }));
    const authors = creditedAccounts(records, messages.map((m) => ({ text: m.text, userId: m.userId, status: 'approved' })));
    return { uncredited, add, strangers, wrong: wrongKeys(people, { authors }) };
}

module.exports = { ARCHIVE_PATH, loadArchive, keyOf, nameOf, refusals, planCredits };
