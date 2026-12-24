'use strict';

// ── Contribution / tier logic ────────────────────────────────────────────────
// Pure, dependency-free helpers for computing contributor standing from the
// suggestions ledger. Extracted so the rules that decide a member's rank are
// unit-testable without Discord.
//
// Background: every approval in the ledger was historically written by scripts
// (fact_sync / arch_ai_audit) that bypassed the tier-upgrade path, and
// permissions are gated on the Discord ROLE rather than the ledger count. So
// earned roles were silently never granted. reconcilePlan() closes that gap by
// recomputing the truth from the ledger so it can be re-applied at any time.

const { wrongKeys, keysWithoutEntry, byKey } = require('./contributors');

/** In the place of a username that was taken out with `!forget` (lib/forget-member.js). No username has a space in it. */
const NAMELESS = 'a member';

/** Count a user's approved contributions from the ledger. */
function approvedCountFor(suggestions, userId) {
    if (!Array.isArray(suggestions) || !userId) return 0;
    return suggestions.filter((s) => s && s.status === 'approved' && s.userId === userId).length;
}

/** Every distinct contributor with their approved count: [{userId, by, count}] */
function contributorTotals(suggestions) {
    const map = new Map();
    for (const s of suggestions || []) {
        if (!s || s.status !== 'approved' || !s.userId) continue;
        const cur = map.get(s.userId) || { userId: s.userId, by: s.by || 'unknown', count: 0 };
        cur.count++;
        if (s.by) cur.by = s.by;
        map.set(s.userId, cur);
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
}

/**
 * Highest tier earned for a count. `tiers` is CONFIG.roleTiers
 * ([{name, threshold, ...}] ascending). Returns null below the lowest.
 */
function earnedTier(tiers, count) {
    let best = null;
    for (const t of tiers || []) {
        if (count >= t.threshold) best = t;
    }
    return best;
}

/** All tier roles earned at `count` (a member should hold every one at/below). */
function earnedTierNames(tiers, count) {
    return (tiers || []).filter((t) => count >= t.threshold).map((t) => t.name);
}

/**
 * Diff ledger truth against currently-held roles.
 * @param {Array} suggestions ledger
 * @param {Array} tiers CONFIG.roleTiers
 * @param {(userId:string)=>string[]|null} getHeldRoleNames — null = member not resolvable
 * @returns {{userId,by,count,missing:string[]}[]} only members missing something
 */
function reconcilePlan(suggestions, tiers, getHeldRoleNames) {
    const plan = [];
    for (const c of contributorTotals(suggestions)) {
        const held = getHeldRoleNames(c.userId);
        if (!held) continue; // left the guild / unresolvable — skip, never fail
        const shouldHave = earnedTierNames(tiers, c.count);
        const missing = shouldHave.filter((n) => !held.includes(n));
        if (missing.length) plan.push({ ...c, missing });
    }
    return plan;
}

/**
 * Backfill approver attribution on records that predate it. Historical
 * script-written approvals are attributed to their script; anything else
 * falls back to the provided owner. Returns {records, changed}.
 */
function backfillApprovers(suggestions, { ownerId, ownerName }) {
    let changed = 0;
    const records = (suggestions || []).map((s) => {
        if (!s || s.status !== 'approved' || s.approvedBy) return s;
        const via = s.approvedVia;
        const isScript = ['fact_sync', 'arch_ai_audit', 'history_audit'].includes(via);
        changed++;
        return {
            ...s,
            approvedBy: ownerId,
            approvedByName: isScript ? `${ownerName} (via ${via})` : ownerName,
        };
    });
    return { records, changed };
}

function normalizeText(t, length = 60) {
    return String(t || '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase().slice(0, length);
}

/** Facts are compared whole: two different ones can open with the same 60 characters, and so do a fact and its correction. */
const wholeText = (t) => normalizeText(t, Infinity);

/** The same words, or the same up to where one of them was cut: the fact sync stores 200 characters. */
function sameText(a, b) {
    const [x, y] = [a, b].map(wholeText);
    const n = Math.min(x.length, y.length);
    return x === y ? n > 0 : n >= 150 && x.slice(0, n) === y.slice(0, n);
}

/**
 * Is this live record the archived one, whatever its text says now? Same number and
 * same date, or the number it had in the archive (see mergeLedgers).
 */
function sameRecord(live, rec) {
    if (rec.id === undefined) return false;
    return live.archiveId === rec.id || (live.id === rec.id && Boolean(live.at) && live.at === rec.at);
}

/**
 * Non-destructively merge an archived ledger into the live one.
 *
 * A Railway volume mounts empty and shadows files baked into the image, so the
 * committed contribution ledger silently vanished in production — wiping every
 * member's earned standing. This restores archived records that the live ledger
 * is missing while NEVER overwriting or reordering live data (live always
 * wins), so it's safe to run on every boot.
 *
 * A number is not a contribution: members go on suggesting while records are
 * missing, and the new suggestions take their numbers. Such a record gets a free
 * number and remembers its old one, so a later boot still knows it.
 *
 * @returns {{records:Array, restored:number, from:Array}} from: the archived records that were added
 */
function mergeLedgers(live, archived) {
    const liveArr = Array.isArray(live) ? live : [];
    const archArr = Array.isArray(archived) ? archived : [];
    const known = liveArr.filter(Boolean);
    const seenIds = new Set(known.map((s) => s.id).filter((v) => v !== undefined));
    const seenText = new Set(known.flatMap((s) => [normalizeText(s.text), normalizeText(s.original_text)]).filter(Boolean));
    let free = Math.max(0, ...[...known, ...archArr].map((s) => (s && Number(s.id)) || 0)) + 1;

    const additions = [];
    const from = [];
    for (const rec of archArr) {
        if (!rec) continue;
        const t = normalizeText(rec.text);
        if (t && seenText.has(t)) continue;
        if (known.some((s) => sameRecord(s, rec))) continue;
        const taken = rec.id !== undefined && seenIds.has(rec.id);
        additions.push({ ...rec, ...(taken ? { id: free++, archiveId: rec.id } : {}), restoredFromArchive: true });
        from.push(rec);
        if (rec.id !== undefined) seenIds.add(rec.id);
        if (t) seenText.add(t);
    }
    return { records: liveArr.concat(additions), restored: additions.length, from };
}

/**
 * Why this list must not be written over the ledger that is on disk, or null. Nothing in
 * the bot takes a record out of the ledger, so a list that lacks one was built on a read
 * that failed.
 *
 * @param {object} onDisk from readLedger() (lib/weekly-backup.js), read just before the save
 */
function saveProblem(onDisk, records) {
    if (onDisk.damaged || onDisk.unreadable) return onDisk.problem;
    // The date too: a list built on nothing starts again at number 1.
    const same = (r) => `${r.id} ${r.at}`;
    const kept = new Set(records.filter(Boolean).map(same));
    const lost = onDisk.records.filter((r) => !kept.has(same(r))).length;
    return lost ? `${lost} record(s) in the file are not in the new list` : null;
}

/**
 * Put the ids and usernames back into the archived ledger, which has keys instead
 * (lib/contributors.js). A record whose key is unknown is held back, never passed on
 * half: once saved without an id, its text would keep the good one out for ever.
 *
 * @returns {{known: Array<{key, record}>, heldBack: Array<{key, record}>}}
 */
function resolveContributors(archived, people) {
    const known = [];
    const heldBack = [];
    for (const rec of Array.isArray(archived) ? archived : []) {
        if (!rec) continue;
        const { contributor: key, id, text, ...rest } = rec;
        const person = people.get(key);
        if (person) known.push({ key, record: { id, text, by: person.by, userId: person.id, ...rest } });
        else heldBack.push({ key: key || 'no key', record: rec });
    }
    return { known, heldBack };
}

/** For each archived record, every account an approved record of the same contribution is credited to. `restored`: all of those came from an earlier boot restore. */
function creditedAccounts(archived, live) {
    const approved = (live || []).filter((s) => s && s.status === 'approved' && s.userId);
    return (archived || []).filter((r) => r && r.contributor).map((rec) => {
        const same = approved.filter((s) => sameRecord(s, rec) || sameText(s.text, rec.text));
        return { key: rec.contributor, any: same.map((s) => String(s.userId)), restored: same.every((s) => s.restoredFromArchive === true) };
    }).filter((e) => e.any.length);
}

/** For each archived record, every username the knowledge base credits in public for the same text. */
function creditedNames(archived, knowledge) {
    const facts = [];
    const walk = (o) => {
        if (!o || typeof o !== 'object') return;
        // A name that was taken out says nothing about whose key it is.
        if (typeof o.text === 'string' && typeof o.added_by === 'string' && !o.added_by.startsWith(NAMELESS)) facts.push(o);
        Object.values(o).forEach(walk);
    };
    walk(knowledge);
    return (archived || []).filter((r) => r && r.contributor)
        .map((rec) => ({ key: rec.contributor, any: facts.filter((f) => sameText(f.text, rec.text)).map((f) => f.added_by.replace(/ \(via [^)]*\)$/, '')) }))
        .filter((e) => e.any.length);
}

/** Keys whose account nothing in the live ledger confirms. Worth a look at what Discord calls them. */
function unconfirmedKeys(archived, live, people) {
    const accounts = creditedAccounts(archived, live);
    return [...people.keys()].filter((key) => !accounts.some((e) => e.key === key && e.any.includes(people.get(key).id)));
}

/**
 * The whole boot restore, decided but not written: which archived records the live
 * ledger lacks, whose they are, and what has to be held back.
 *
 * @param {Array} args.live  @param {Array} args.archived the keyed seed
 * @param {{people: Map, problem: string|null}} args.contributors from parseContributors
 * @param {object} [args.knowledge] for its public credits
 * @param {Map<string, string|null>} [args.accounts] id → username Discord shows now, null for no such account
 * @returns {{records: Array, restored: number, renumbered: number, perKey: object, heldBack: object, wrong: Map, renamed: string[], problem: string|null, raised: Array}}
 *          perKey and heldBack: key → number of records the live ledger lacks; problem: what CONTRIBUTORS lacks
 */
function restorePlan({ live, archived, contributors, knowledge, accounts, tiers = [] }) {
    const wrong = wrongKeys(contributors.people, { ids: creditedAccounts(archived, live), names: creditedNames(archived, knowledge), accounts });
    const usable = new Map([...contributors.people].filter(([key]) => !wrong.has(key)));
    const { known, heldBack } = resolveContributors(archived, usable);
    const count = (list) => {
        const merged = mergeLedgers(live, list.map((k) => k.record));
        const tally = {};
        for (const { key } of list.filter((k) => merged.from.includes(k.record))) tally[key] = (tally[key] || 0) + 1;
        return { merged, tally };
    };
    const { merged, tally: perKey } = count(known);
    const without = keysWithoutEntry(archived, contributors.people);
    const raised = Object.keys(perKey).flatMap((key) => {
        const [before, after] = [live, merged.records].map((l) => approvedCountFor(l, usable.get(key).id));
        const gained = earnedTierNames(tiers, after).filter((n) => !earnedTierNames(tiers, before).includes(n));
        return gained.length ? [{ key, before, after, gained }] : [];
    });
    return {
        records: merged.records, restored: merged.restored,
        renumbered: merged.records.slice((live || []).length).filter((r) => r.archiveId !== undefined).length,
        perKey, heldBack: count(heldBack).tally, wrong, raised,
        problem: contributors.problem || (without.length ? `CONTRIBUTORS has no entry for ${without.join(', ')}` : null),
        renamed: [...usable].filter(([, p]) => accounts && accounts.has(p.id) && accounts.get(p.id) !== p.by).map(([key]) => key),
    };
}

/** What a boot has to say about it, in keys and numbers only. Empty on a healthy boot. */
function restoreReport(plan, had) {
    const list = (tally) => Object.keys(tally).sort(byKey).map((key) => `${key}: ${tally[key]}`).join(', ');
    const sum = (tally) => Object.values(tally).reduce((a, b) => a + b, 0);
    const lines = [];
    if (plan.restored) {
        lines.push(`🛟 Restored ${plan.restored} contribution record(s) the live ledger did not have (${list(plan.perKey)}). It had ${had}, now ${plan.records.length}.`
            + (plan.renumbered ? ` ${plan.renumbered} got a new number, because another suggestion had taken theirs.` : ''));
    }
    for (const r of plan.raised) lines.push(`🎓 That takes ${r.key} from ${r.before} to ${r.after} approved, which earns ${r.gained.join(' and ')}. The role is given without a post or a DM.`);
    for (const [key, why] of plan.wrong) lines.push(`❌ CONTRIBUTORS is not used for ${key}: ${why}. Nothing live was changed. What to do: docs/FACT-SYNC.md, "Swapped or wrong keys".`);
    if (plan.renamed.length) lines.push(`⚠️ Discord shows another username than CONTRIBUTORS for ${plan.renamed.join(', ')}, and the live ledger has nothing to confirm the id. Fine if they renamed; otherwise the id is wrong.`);
    const missing = sum(plan.heldBack);
    if (plan.problem) lines.push(`${missing ? '❌' : '⚠️'} ${plan.problem}. ${missing ? '' : 'Nothing is missing today, but a lost volume could not be rebuilt without it.'}`.trim());
    if (missing) lines.push(`❌ ${missing} archived contribution(s) are missing from the live ledger and held back (${list(plan.heldBack)}), because CONTRIBUTORS does not say whose they are. Ranks may be too low. The next boot with a correct CONTRIBUTORS restores them.`);
    return lines;
}

/**
 * Merge archived custom_facts into a live knowledge base: additive only, live wins.
 * This is how curated fact drops (e.g. patch notes) reach production — the volume
 * already has a knowledge.json so first-mount seeding won't fire for it.
 *
 * A fact is known when its WHOLE text is live, as a fact or as a topic. One that only
 * opens like a live fact is added, unless that live fact is no text of ours: then
 * somebody wrote their own version, and ours beside it would contradict it. It is held
 * back, and the caller has to say so.
 * @returns {{knowledge:object, added:number, heldBack:Array<{fact:object, liveNumber:number}>}}
 *          liveNumber: which fact is in the way, counted as !removefact counts
 */
function mergeCustomFacts(liveKb, seedKb) {
    const live = liveKb && typeof liveKb === 'object' ? liveKb : {};
    const seed = seedKb && typeof seedKb === 'object' ? seedKb : {};
    const seedFacts = (Array.isArray(seed.custom_facts) ? seed.custom_facts : []).filter((f) => f && typeof f.text === 'string');
    const liveFacts = Array.isArray(live.custom_facts) ? live.custom_facts : [];
    const seen = new Set();
    const walk = (o) => {
        if (typeof o === 'string') seen.add(wholeText(o));
        else if (o && typeof o === 'object') Object.values(o).forEach(walk);
    };
    // A volume that began as a copy of the seed has its repair lists too. They name texts, they are not facts.
    const { _repairs, _custom_facts_repairs, ...liveKnowledge } = live;
    walk(liveKnowledge);

    const ours = new Set(seedFacts.map((f) => wholeText(f.text)));
    const ownVersions = new Map(liveFacts.flatMap((f, i) => (f && !ours.has(wholeText(f.text)) ? [[normalizeText(f.text), i + 1]] : [])));
    const additions = [];
    const heldBack = [];
    for (const rec of seedFacts) {
        const t = wholeText(rec.text);
        if (!t || seen.has(t)) continue;
        const liveNumber = ownVersions.get(normalizeText(t));
        if (liveNumber) heldBack.push({ fact: rec, liveNumber });
        else additions.push(rec);
        seen.add(t);
    }
    if (additions.length === 0) return { knowledge: live, added: 0, heldBack };
    return { knowledge: { ...live, custom_facts: [...liveFacts, ...additions] }, added: additions.length, heldBack };
}


/**
 * Apply seed-carried custom_facts REPAIRS to the live ledger.
 *
 * mergeCustomFacts() is additive and dedups by text, so when a curated fact is
 * CORRECTED in the repo (scripts/merge-knowledge.js --repair custom_facts), the
 * next boot ADDED the corrected text as a brand-new fact and left the stale one
 * standing beside it — a contradiction the small model resolves by coin-flip.
 *
 * Matched by the WHOLE text, never by index and never by its opening: a correction
 * usually opens like the text it corrects, and two facts can open alike. By the first
 * 60 characters, a repair hit the wrong Twinborn fact and deleted it. If the corrected
 * text is already live (an earlier boot added it), the stale entry is REMOVED rather
 * than rewritten, so no duplicate survives. A repair whose match_text is absent is
 * a no-op, which is what makes every boot idempotent.
 *
 * @returns {{knowledge: object, repaired: number, removed: number}}
 */
function applyCustomFactRepairs(liveKb, seedKb) {
    const live = liveKb && typeof liveKb === 'object' ? liveKb : {};
    const seed = seedKb && typeof seedKb === 'object' ? seedKb : {};
    const repairs = Array.isArray(seed._custom_facts_repairs) ? seed._custom_facts_repairs : [];
    if (repairs.length === 0 || !Array.isArray(live.custom_facts)) return { knowledge: live, repaired: 0, removed: 0 };
    const facts = live.custom_facts.slice();
    let repaired = 0;
    let removed = 0;
    for (const r of repairs) {
        const from = wholeText(r && r.match_text);
        const to = wholeText(r && r.text);
        if (!from || !to) continue;
        // A repair of capitals or spacing alone still matches its own result: that is no stale entry.
        const nextStale = () => facts.findIndex((f) => f && wholeText(f.text) === from && f.text !== r.text);
        // Until none is left: a member can have sent the same fact twice.
        for (let idx = nextStale(); idx !== -1; idx = nextStale()) {
            const alreadyLive = facts.some((f, i) => i !== idx && f && wholeText(f.text) === to);
            if (alreadyLive) {
                facts.splice(idx, 1);
                removed++;
            } else {
                facts[idx] = {
                    ...facts[idx],
                    text: r.text,
                    ...(r.reason ? { repair_reason: r.reason } : {}),
                    ...(r.repaired_at ? { repaired_at: r.repaired_at } : {}),
                };
                repaired++;
            }
        }
    }
    if (repaired === 0 && removed === 0) return { knowledge: live, repaired: 0, removed: 0 };
    return { knowledge: { ...live, custom_facts: facts }, repaired, removed };
}

/**
 * Merge curated TOPICS from the seed snapshot into the live knowledge base.
 *
 * seedDataFiles() only hydrates a MISSING file, and mergeCustomFacts() only
 * appends custom_facts records — so a curated topic added to seeds/ after the
 * volume already existed could never reach production. That gap silently
 * stranded an entire knowledge import.
 *
 * ADDITIVE ONLY. Live always wins on any key that already exists, because live
 * carries community contributions that seeds/ does not know about. Repairs to
 * existing values are deliberately NOT handled here — those go through
 * scripts/merge-knowledge.js with an explicit --repair flag, so a human has
 * looked at them before they ship.
 *
 * @returns {{knowledge: object, addedPaths: string[]}}
 */
function mergeSeedTopics(liveKb, seedKb) {
    const live = liveKb && typeof liveKb === 'object' ? liveKb : {};
    const seed = seedKb && typeof seedKb === 'object' ? seedKb : {};
    // Explicit repair allowlist. A seed file may carry `_repairs: ["a.b", ...]`
    // naming paths that ARE permitted to overwrite live. This exists because
    // additive-only merging cannot fix DAMAGED live values — and production has
    // entries truncated mid-sentence since v3.9.9. Listing each path in the seed
    // file keeps the decision reviewable in a diff, and the merge is a no-op
    // once live already matches.
    const repairs = new Set(Array.isArray(seed._repairs) ? seed._repairs : []);
    // custom_facts and opinions are community-owned and handled elsewhere;
    // never let a stale seed snapshot resurrect or reorder them here.
    const SKIP = new Set(['custom_facts', 'opinions', '_meta', '_custom_facts_repairs']);
    const addedPaths = [];
    const next = { ...live };

    const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

    const walk = (target, source, prefix) => {
        for (const key of Object.keys(source)) {
            if (!prefix && (SKIP.has(key) || key === '_repairs')) continue;
            if (key === '_meta') continue;
            const path = prefix ? `${prefix}.${key}` : key;
            if (target[key] === undefined) {
                target[key] = JSON.parse(JSON.stringify(source[key]));
                addedPaths.push(path);
            } else if (isObj(target[key]) && isObj(source[key])) {
                // Copy-on-write so we never mutate the caller's live object.
                target[key] = { ...target[key] };
                walk(target[key], source[key], path);
            } else if (repairs.has(path) && JSON.stringify(target[key]) !== JSON.stringify(source[key])) {
                target[key] = JSON.parse(JSON.stringify(source[key]));
                addedPaths.push(`${path} (repair)`);
            }
            // Otherwise the existing leaf stands: live wins. That is the point.
        }
    };
    walk(next, seed, '');
    return { knowledge: addedPaths.length ? next : live, addedPaths };
}

module.exports = {
    NAMELESS,
    saveProblem,
    resolveContributors,
    creditedAccounts,
    creditedNames,
    unconfirmedKeys,
    restorePlan,
    restoreReport,
    applyCustomFactRepairs,
    mergeSeedTopics,
    approvedCountFor,
    contributorTotals,
    earnedTier,
    earnedTierNames,
    reconcilePlan,
    backfillApprovers,
    mergeLedgers,
    mergeCustomFacts,
};
