'use strict';

// ── What the weekly report saves ─────────────────────────────────────────────
// The report in #debug-logs carries the only copies of two files that live on the
// Railway volume and nowhere else: the knowledge base, and the suggestions ledger
// that every contributor rank is counted from.
//
// Pure: bot.js reads the file, posts and keeps the state.
//
// The report used to be skipped in a quiet week, and to count as done when only
// its text got through. Harmless for a digest, not for a backup. So a ledger that
// changed since it was last saved is always due, only a post that really carried
// the ledger counts as saving it, and a post always says what it does not carry.

const crypto = require('crypto');

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const LABEL = { knowledge: 'the full knowledge base', ledger: 'the suggestions ledger' };

/**
 * The ledger file as it stands on disk, or why there is nothing worth saving. An empty
 * list is a problem too: attached as a file, it would look like a good backup of a
 * ledger that has just been lost.
 *
 * `damaged` and `unreadable` are not the same as missing: there is a ledger, and nothing
 * may be written over it.
 *
 * @param {string|null} raw the text of the file, null when it could not be read
 * @param {Error} [error] what the read failed with
 */
function readLedger(raw, error) {
    if (typeof raw !== 'string') {
        return error && error.code !== 'ENOENT'
            ? { ok: false, unreadable: true, records: [], problem: `the file cannot be read (${error.code || error.message})` }
            : { ok: false, records: [], problem: 'the file is missing' };
    }
    let records;
    try { records = JSON.parse(raw); } catch { return { ok: false, damaged: true, records: [], problem: 'the file is damaged' }; }
    if (!Array.isArray(records)) return { ok: false, damaged: true, records: [], problem: 'the file is not a list' };
    records = records.filter(Boolean);
    if (!records.length) return { ok: false, records, problem: 'it is empty' };
    return { ok: true, records, raw, mark: crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16) };
}

/** Has the ledger changed since a post last carried it? */
function ledgerUnsaved(state, ledger) {
    return ledger.ok && ledger.mark !== (state || {}).ledgerMark;
}

function daysSince(at, now) {
    const then = new Date(at || NaN).getTime();
    return Number.isFinite(then) ? (now - then) / DAY_MS : Infinity;
}

/**
 * Should this run post? `news`: something new, or something waiting for a review. `newMembers`: the line of
 * lib/newcomers.js. A week in which somebody joined is due until it was in a report, also when one was posted by hand on
 * Wednesday: the report of the next Sunday is about the next week.
 */
function isDue({ force = false, state, ledger, now, news, newMembers }) {
    if (force || ledgerUnsaved(state, ledger)) return true;
    if ((state || {}).uploadFailed) return true;
    if (newMembers?.joined > 0 && newMembers.week !== (state || {}).newMembersWeek) return true;
    // Not twice in one week: a redeploy arms the timer again.
    return news && daysSince((state || {}).lastWeeklyReportAt, now) >= 6;
}

// The weekly run: Sunday 10:00 in Los Angeles. Found by stepping through the hours, so
// a clock change moves it in UTC and never past it.
const SLOT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short', hour: '2-digit', hourCycle: 'h23' });
function slotFrom(t, step) {
    const isSlot = () => { const { weekday, hour } = Object.fromEntries(SLOT.formatToParts(t).map((p) => [p.type, p.value])); return weekday === 'Sun' && hour === '10'; };
    while (!isSlot()) t += step * HOUR_MS;
    return t;
}
/** The last run that is due at `now` or was before it, and the first one after it. */
const lastSlot = (now) => slotFrom(Math.floor(now / HOUR_MS) * HOUR_MS, -1);
const nextSlot = (now) => slotFrom((Math.floor(now / HOUR_MS) + 1) * HOUR_MS, 1);

/**
 * Should a boot post now instead of waiting for Sunday? Only when the ledger is
 * unsaved and no report went out since the last Sunday run was due (the timer does not
 * survive a restart), or the ledger was never part of a report. Counted from that run
 * and not from the last report: one posted by hand on Wednesday is no reason to skip a
 * Sunday. A failed upload waits a week like any other, so a day with ten deploys does
 * not bring ten posts.
 */
function isOverdue({ state, ledger, now }) {
    if (!ledgerUnsaved(state, ledger)) return false;
    return !('ledgerMark' in (state || {})) || !(new Date(state.lastWeeklyReportAt).getTime() >= lastSlot(now));
}

/** What to try to attach, in order. The ledger comes before the knowledge base: it is small, and the repo has no other copy of what changed live. */
function attempts(available) {
    const tries = [available, ...['ledger', 'knowledge'].filter((n) => available.includes(n)).map((n) => [n]), []];
    return tries.filter((t, i) => tries.findIndex((o) => o.join() === t.join()) === i);
}

/**
 * The last lines of the post: what is attached and, just as loud, what is not. With the
 * number of records, so a backup of a ledger that had just been lost is easy to tell.
 */
function backupNote({ attached, available, problem, records }) {
    const list = (names) => names.map((n) => LABEL[n] + (n === 'ledger' ? ` (${records} records)` : '')).join(' and ');
    const missing = available.filter((n) => !attached.includes(n));
    return [
        attached.length ? `Attached as dated backups: ${list(attached)}.` : '',
        attached.includes('ledger') ? 'The ledger holds member ids: keep it in this channel.' : '',
        missing.length ? `⚠️ **Not backed up, the upload failed:** ${list(missing)}. Tried again next Sunday; \`!syncreport\` tries now.` : '',
        problem ? `⚠️ **The suggestions ledger is not backed up:** ${problem}. Contributor ranks are counted from it.` : '',
    ].filter(Boolean).join('\n');
}

/** The state after a post that reached the channel. A ledger that was not attached stays unsaved. */
function afterPost(state, { attached, available, ledger, now, newMembers }) {
    const saved = attached.includes('ledger');
    return {
        ...state,
        lastWeeklyReportAt: new Date(now).toISOString(),
        ledgerMark: saved ? ledger.mark : (state || {}).ledgerMark || null,
        ledgerSavedAt: saved ? new Date(now).toISOString() : (state || {}).ledgerSavedAt || null,
        uploadFailed: available.some((n) => !attached.includes(n)),
        ...(newMembers ? { newMembersWeek: newMembers.week } : {}),
    };
}

// ── Putting a backup back (scripts/restore-backup.js) ────────────────────────

/** Which of the two files this is, how much is in it, and what to do once it is in place. Or why it is neither. */
function readBackup(raw) {
    const ledger = readLedger(raw);
    if (ledger.ok) {
        if (!ledger.records.some((r) => r.userId)) return { problem: 'it is a ledger that names nobody, so not a backup of the live one' };
        const approved = ledger.records.filter((r) => r.status === 'approved').length;
        return { file: 'suggestions.json', size: `${ledger.records.length} records, ${approved} of them approved`, next: `No restart needed. !contributions must now say "${approved} approved contributions total"; then type !reconcile dry. If anybody was ever deleted with !forget, restart all the same: that takes them out of the file again.` };
    }
    let facts = null;
    try { facts = JSON.parse(raw).custom_facts; } catch { /* not JSON, or null */ }
    if (!Array.isArray(facts)) return { problem: 'it is neither the suggestions ledger nor the knowledge base' };
    return { file: 'knowledge.json', size: `${texts(JSON.parse(raw)).size} texts, ${facts.length} of them custom facts`, next: 'Restart the service NOW: the bot holds the old one in memory, and its next save would write that back.' };
}

function texts(o, found = new Set()) {
    if (typeof o === 'string') found.add(o);
    else if (o && typeof o === 'object') for (const v of Object.values(o)) texts(v, found);
    return found;
}

/** What is in the live file and would be gone with the backup in its place, in lines without a name or an id. */
function lostBy(raw, live) {
    if (live === null || readBackup(live).file !== readBackup(raw).file) return [];
    const [backup, now] = [raw, live].map((t) => JSON.parse(t));
    if (!Array.isArray(now)) {
        const [had, kept] = [texts(now), texts(backup)];
        const gone = [...had].filter((t) => !kept.has(t)).length;
        return gone ? [`${gone} texts are only in the file that is in place now, and would be gone.`] : [];
    }
    const same = (a) => backup.find((b) => b && b.text === a.text && b.userId === a.userId);
    const numbers = (list) => list.map((r) => `#${r.id}`).join(', ');
    const gone = now.filter((r) => r && !same(r));
    const older = now.filter((r) => r && same(r) && same(r).status !== r.status);
    return [
        ...(gone.length ? [`Only in the file that is in place now, and would be gone: ${numbers(gone)}`] : []),
        ...(older.length ? [`Would go back to an older status: ${numbers(older)}`] : []),
    ];
}

module.exports = { readLedger, ledgerUnsaved, isDue, isOverdue, nextSlot, attempts, backupNote, afterPost, readBackup, lostBy };
