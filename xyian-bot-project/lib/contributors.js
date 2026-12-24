'use strict';

// ── Who the keys in the public ledger stand for ──────────────────────────────
// This repo is public, so seeds/suggestions.json names its contributors by key: c1,
// c2 and so on. Which Discord account a key stands for is in one environment
// variable, set in Railway for the bot and in the local .env for the scripts:
//
//   CONTRIBUTORS=c1=<Discord user id>:<username>, c2=<Discord user id>:<username>
//
// The username is the one the ledger credits. It stays as it is when a member renames.
//
// Pure. Nothing here ever puts an id into a message: these lines reach logs.

const ENTRY = /^(c[1-9]\d{0,3})=(\d{17,20}):([a-z0-9._]{2,32})$/;

/** c2 before c10, and a record without a key last. */
const byKey = (a, b) => (Number(a.slice(1)) || Infinity) - (Number(b.slice(1)) || Infinity) || 0;

/**
 * Read the variable. All or nothing: a value with one damaged entry was cut or
 * pasted wrong, and then the entries beside it cannot be trusted either.
 *
 * @returns {{people: Map<string, {id: string, by: string}>, problem: string|null}}
 */
function parseContributors(raw) {
    const none = (problem) => ({ people: new Map(), problem });
    const entries = String(raw || '').split(/[,\n]/).map((e) => e.trim()).filter(Boolean);
    if (!entries.length) return none('CONTRIBUTORS is not set');
    const people = new Map();
    for (const [i, entry] of entries.entries()) {
        const [, key, id, by] = ENTRY.exec(entry) || [];
        if (!key) return none(`CONTRIBUTORS cannot be read: entry ${i + 1} of ${entries.length} is not written as key=id:username`);
        if (people.has(key)) return none(`CONTRIBUTORS cannot be read: ${key} is in it twice`);
        for (const [other, p] of people) {
            if (p.id === id) return none(`CONTRIBUTORS cannot be read: ${other} and ${key} have the same id`);
            if (p.by === by) return none(`CONTRIBUTORS cannot be read: ${other} and ${key} have the same username`);
        }
        people.set(key, { id, by });
    }
    return { people, problem: null };
}

/** Keys the public ledger uses and the variable has no entry for. */
function keysWithoutEntry(records, people) {
    return [...new Set((records || []).map((r) => r && r.contributor).filter(Boolean))].filter((key) => !people.has(key)).sort(byKey);
}

/**
 * Which keys must not be used. A key is only a label, so nothing here knows the right
 * person; it looks for something that contradicts the variable:
 *
 *  - `ids`: the same contribution is credited to another account in the live ledger.
 *    One is enough. `restored`: the bot put those live records there itself, so what
 *    disagrees is an earlier value of the variable, and either of the two may be wrong.
 *  - `names`: knowledge.json credits these texts in public to another username, and
 *    none of them to this one.
 *  - `authors`: the same, for who wrote the messages in Discord (scripts/sync-facts.js).
 *  - `accounts`: Discord knows no such account, or calls it by the username of another
 *    key. Any other name is taken for a member who renamed, and only reported.
 *
 * What it cannot catch: the id of a stranger beside the right username, for a key the
 * live ledger has no contribution of (a new one, or anybody after a lost volume).
 * That is only reported.
 *
 * @param {Map} people from parseContributors
 * @param {Array<{key: string, any: string[], restored: boolean}>} evidence.ids per contribution, every account credited for it
 * @param {Array<{key: string, any: string[]}>} evidence.names  per contribution, every username credited for it
 * @param {Array<{key: string, any: string[]}>} evidence.authors per contribution, every account that wrote it
 * @param {Map<string, string|null>} evidence.accounts  id → username now, null for no such account
 * @returns {Map<string, string>} key → what contradicts it
 */
function wrongKeys(people, { ids = [], names = [], authors = [], accounts = new Map() } = {}) {
    const wrong = new Map();
    for (const [key, person] of people) {
        const of = (list, value) => {
            const mine = list.filter((e) => e.key === key);
            const other = mine.filter((e) => !e.any.includes(value));
            return { agree: mine.length - other.length, differ: other.length, restored: other.every((e) => e.restored) };
        };
        const live = of(ids, person.id);
        const credit = of(names, person.by);
        const wrote = of(authors, person.id);
        const twin = [...people].find(([other, p]) => other !== key && p.by === accounts.get(person.id));
        const hint = live.restored ? '. The bot restored those itself, from an earlier CONTRIBUTORS value, so one of the two values is wrong'
            : live.agree ? ' (the others agree, so look at that live record first)' : '';
        if (live.differ) wrong.set(key, `the same contribution belongs to another account in ${live.differ} of ${live.agree + live.differ} records${hint}`);
        else if (credit.differ && !credit.agree) wrong.set(key, `knowledge.json credits another username for ${credit.differ} of its contributions`);
        else if (wrote.differ && !wrote.agree) wrong.set(key, `another account wrote ${wrote.differ} of its contributions in Discord`);
        else if (accounts.get(person.id) === null) wrong.set(key, 'Discord knows no account with this id');
        else if (twin) wrong.set(key, `Discord calls this account by the username of ${twin[0]}`);
    }
    return wrong;
}

module.exports = { parseContributors, keysWithoutEntry, wrongKeys, byKey };
