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

const DAY_MS = 24 * 60 * 60 * 1000;
const LABEL = { knowledge: 'the full knowledge base', ledger: 'the suggestions ledger' };

/**
 * The ledger file as it stands on disk (`null`: it could not be read), or why there
 * is nothing worth saving. An empty list is a problem too: attached as a file, it
 * would look like a good backup of a ledger that has just been lost.
 */
function readLedger(raw) {
    if (typeof raw !== 'string') return { ok: false, records: [], problem: 'the file is missing or unreadable' };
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

/** Should this run post? `news`: something new, or something waiting for a review. */
function isDue({ force = false, state, ledger, now, news }) {
    if (force || ledgerUnsaved(state, ledger)) return true;
    if ((state || {}).uploadFailed) return true;
    // Not twice in one week: a redeploy arms the timer again.
    return news && daysSince((state || {}).lastWeeklyReportAt, now) >= 6;
}

/**
 * Should a boot post now instead of waiting for Sunday? Only when the ledger is
 * unsaved and Sunday's run was missed (the timer does not survive a restart), or the
 * ledger was never part of a report. A failed upload waits a week like any other, so
 * a day with ten deploys does not bring ten posts.
 */
function isOverdue({ state, ledger, now }) {
    if (!ledgerUnsaved(state, ledger)) return false;
    return !('ledgerMark' in (state || {})) || daysSince(state.lastWeeklyReportAt, now) > 7;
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
function afterPost(state, { attached, available, ledger, now }) {
    const saved = attached.includes('ledger');
    return {
        ...state,
        lastWeeklyReportAt: new Date(now).toISOString(),
        ledgerMark: saved ? ledger.mark : (state || {}).ledgerMark || null,
        ledgerSavedAt: saved ? new Date(now).toISOString() : (state || {}).ledgerSavedAt || null,
        uploadFailed: available.some((n) => !attached.includes(n)),
    };
}

module.exports = { readLedger, ledgerUnsaved, isDue, isOverdue, attempts, backupNote, afterPost };
