'use strict';

// ── Server records ──────────────────────────────────────────────────────────
// A member posts a feat with a screenshot, an official approves it, and it
// stands until somebody beats it (Kyle, 2026-12-22, after #world-records on the
// official Archero 2 server).
//
// Pure: no discord.js, no file I/O. The Discord half is lib/server-records-desk.js.
//
// THE LEDGER IS THE ONLY TRUTH. `state.entries` holds every submission with its
// status. Nothing else is stored: the current record is the best approved entry,
// and the badge count is worked out from the same list. So removing a wrong
// record brings the one before it back by itself, and there is no second number
// that a restart could leave out of step.
//
// Every function that changes something returns a NEW state and leaves the old one
// alone, so a failed save can simply be dropped.

/**
 * The record types. Adding one is one more entry here.
 *
 * Milestones come from what members were posting in December 2026: Campaign
 * chapters 181 to 200, Hard Mode 147 to 155, Sky Tower floors around 3,950,
 * and personal bests in Abyssal Tide and Monster Invasion. The three "lowest
 * power" types are the ones an 8M player can take from a 15M one.
 *
 * Seal Battle is left out on purpose: another boss-damage board, and nobody was
 * posting results from it.
 *
 * `proof` is what the screenshot has to show. Never rename an `id`: the ledger uses it.
 */
const RECORD_TYPES = Object.freeze([
    { id: 'campaign200', emoji: '⚔️', label: 'Lowest power to clear Campaign Chapter 200', better: 'lower', unit: 'power', example: '9.8m', proof: 'Campaign Chapter 200 cleared, and the power', aliases: ['chapter200', 'campaignchapter200'] },
    { id: 'hard150', emoji: '💀', label: 'Lowest power to clear Hard Mode Chapter 150', better: 'lower', unit: 'power', example: '10.5m', proof: 'Hard Mode Chapter 150 cleared, and the power', aliases: ['hardmode150', 'hardchapter150', 'hardmodechapter150', 'heroic150'] },
    { id: 'tower4000', emoji: '🪜', label: 'Lowest power to clear Sky Tower Floor 4000', better: 'lower', unit: 'power', example: '11.2m', proof: 'Sky Tower Floor 4000 cleared, and the power', aliases: ['skytower4000', 'floor4000', 'towerfloor4000', 'skytowerfloor4000'] },
    { id: 'tower', emoji: '🗼', label: 'Highest Sky Tower floor cleared', better: 'higher', unit: 'floor', example: '4120', proof: 'the cleared floor number', aliases: ['skytower'] },
    { id: 'jungle', emoji: '🌴', label: 'Highest Shackled Jungle stage cleared', better: 'higher', unit: 'stage', example: '1900', proof: 'the cleared stage number', aliases: ['shackledjungle'] },
    { id: 'tide', emoji: '🌊', label: 'Most damage in one Abyssal Tide run', better: 'higher', unit: 'damage', example: '12.5t', proof: 'the damage on the result screen', aliases: ['abyssaltide', 'abyssal'] },
    { id: 'mi', emoji: '👾', label: 'Most damage in one Monster Invasion run', better: 'higher', unit: 'damage', example: '1.5t', proof: 'the damage on the result screen', aliases: ['invasion', 'monsterinvasion'] },
]);

/**
 * How each unit is read and shown. The limits only catch typing mistakes, such as
 * `9.8` without its `m`, or `12,512t` for 12.512T; an official judges the rest. They
 * are not the game's own limits: Sky Tower had 4,500 floors in December 2026 and
 * grows with updates.
 */
const UNITS = Object.freeze({
    power: { min: 1e6, max: 1e8, whole: false, show: (n) => `**${n}** power`, noun: 'power' },
    floor: { min: 1, max: 1e4, whole: true, show: (n) => `floor **${n}**`, noun: 'a floor number' },
    stage: { min: 1, max: 1e4, whole: true, show: (n) => `stage **${n}**`, noun: 'a stage number' },
    damage: { min: 1e6, max: 1e15, whole: false, show: (n) => `**${n}** damage`, noun: 'damage' },
});

/** Per member in any 24 hours. More than one try at every type, and still a stop for someone who floods the review channel. */
const DAILY_MAX = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

const typeById = (id) => RECORD_TYPES.find((t) => t.id === id) || null;

// ── reading a command ───────────────────────────────────────────────────────

const SUFFIX = { k: 1e3, thousand: 1e3, m: 1e6, mil: 1e6, million: 1e6, b: 1e9, bil: 1e9, billion: 1e9, t: 1e12, tril: 1e12, trillion: 1e12 };
const VALUE = /^(\d[\d.,'’]*)\s*(trillion|tril|t|billion|bil|b|million|mil|m|thousand|k)?(?![\p{L}\p{N}])/iu;

/** "9.8", "9,8" and "9'8" are all nine point eight; "4,120" and "9.812.345" are thousands. Members write all of these. */
function readDigits(digits, hasSuffix) {
    const parts = digits.split(/[.,'’]/);
    if (parts.includes('')) return NaN;
    if (parts.length === 1) return Number(digits);
    const seps = digits.match(/[.,'’]/g);
    const last = seps[seps.length - 1];
    const grouped = parts.slice(1).every((p) => p.length === 3) && seps.every((s) => s === last);
    // With a suffix, one dot and three digits is a decimal: the game shows "9.812M".
    if (grouped && (seps.length > 1 || !hasSuffix || last === ',')) return Number(parts.join(''));
    const whole = parts.slice(0, -1);
    if (whole.slice(1).some((p) => p.length !== 3)) return NaN;
    return Number(`${whole.join('')}.${parts[parts.length - 1]}`);
}

/** The number at the start of `text`, or null. "4 120" is 4,120. What follows the number ("4120 finally!", "4120 155 tries") is ignored. */
function parseValue(text, unitName) {
    const unit = UNITS[unitName];
    const m = VALUE.exec(String(text || '').replace(/[<>*`]/g, '').trim()
        .replace(/^(?:power|pwr|damage|dmg|floor|stage)\s+/i, '')
        .replace(/^\d{1,3}(?: \d{3})+(?!\d)/, (grouped) => grouped.replace(/ /g, '')));
    if (!m) return null;
    const raw = readDigits(m[1].replace(/[.,'’]+$/, ''), Boolean(m[2])) * (m[2] ? SUFFIX[m[2].toLowerCase()] : 1);
    if (!Number.isFinite(raw)) return null;
    const value = Math.round(raw);
    if (unit.whole && Math.abs(raw - value) > 1e-6) return null;
    return value >= unit.min && value <= unit.max ? value : null;
}

/**
 * `tower 4000 11.2m` → { type: tower4000, valueText: '11.2m' }.
 * The type may be typed with spaces ("sky tower 4120"). The longest name that still
 * leaves a number for the value wins, so `tower 4000` and `tower 4000 finally!` are
 * floor 4000 on `tower`. The number does not have to be a good one: `tower 4000 11.2`
 * is a power without its `m`, and the member is told so.
 */
function parseSubmission(argText) {
    const words = String(argText || '').trim().split(/\s+/).filter(Boolean);
    let bare = null;
    for (let n = Math.min(4, words.length); n > 0; n--) {
        const name = words.slice(0, n).join('').toLowerCase().replace(/[^a-z0-9]/g, '');
        const type = RECORD_TYPES.find((t) => t.id === name || t.aliases.includes(name));
        if (!type) continue;
        const valueText = words.slice(n).join(' ');
        if (/\d/.test(valueText.replace(/<a?:\w+:\d+>/g, ''))) return { type, valueText };          // a custom emoji has digits in its id
        bare = bare || { type, valueText };
    }
    return bare || { type: null, valueText: '' };
}

/** `!approve` serves both queues: `R5` is a record, a plain `5` is a suggestion. The R is required. */
function parseRecordId(text) {
    const m = /^#?r#?(\d+)(?![\p{L}\p{N}])/iu.exec(String(text || '').trim());
    return m ? Number(m[1]) : null;
}

// ── the ledger ──────────────────────────────────────────────────────────────

function emptyState() {
    return { version: 1, entries: [] };
}

function isBetter(type, value, than) {
    return type.better === 'lower' ? value < than : value > than;
}

/** Approved entries of one type, in the order they were approved. */
function history(state, typeId) {
    return state.entries.filter((e) => e.type === typeId && e.status === 'approved').sort((a, b) => a.reviewedAt - b.reviewedAt || a.id - b.id);
}

/** The best approved entry, or null. On a tie the earlier one keeps it. */
function currentRecord(state, typeId) {
    const type = typeById(typeId);
    if (!type) return null;
    return history(state, typeId).reduce((best, e) => (!best || isBetter(type, e.value, best.value) ? e : best), null);
}

function beatsCurrent(state, typeId, value) {
    const current = currentRecord(state, typeId);
    return !current || isBetter(typeById(typeId), value, current.value);
}

/** Waiting for an official, oldest first. */
function pending(state, typeId = null) {
    return state.entries.filter((e) => e.status === 'pending' && (!typeId || e.type === typeId)).sort((a, b) => a.id - b.id);
}

function withEntry(state, id, patch) {
    return { ...state, entries: state.entries.map((e) => (e.id === id ? { ...e, ...patch } : e)) };
}

/**
 * A new submission. `link` is the member's message: Discord's image addresses
 * expire, so the image itself is never stored. A second submission for the same
 * type replaces the member's one that is still waiting, which is also how they
 * fix a typo.
 */
function submit(state, { typeId, value, userId, username, link, channelId, now }) {
    const current = currentRecord(state, typeId);
    if (!beatsCurrent(state, typeId, value)) return { ok: false, reason: 'not-better', current };
    if (state.entries.filter((e) => e.userId === userId && now - e.at < DAY_MS).length >= DAILY_MAX) return { ok: false, reason: 'daily-limit' };
    const replaced = pending(state, typeId).find((e) => e.userId === userId) || null;
    const base = replaced ? withEntry(state, replaced.id, { status: 'replaced' }) : state;
    const entry = {
        id: base.entries.reduce((max, e) => Math.max(max, e.id), 0) + 1,
        type: typeId, value, userId, username, link, channelId, at: now, status: 'pending',
    };
    return { ok: true, state: { ...base, entries: [...base.entries, entry] }, entry, current, replaced, alsoWaiting: pending(base, typeId) };
}

/** `by` is { id, name }. What counts is the record at this moment, not the one at the time of posting. */
function approve(state, id, { by, now }) {
    const entry = state.entries.find((e) => e.id === id) || null;
    if (!entry || !typeById(entry.type)) return { ok: false, reason: 'unknown' };
    if (entry.status !== 'pending') return { ok: false, reason: 'settled', entry };
    if (entry.userId === by.id) return { ok: false, reason: 'own', entry };
    const previous = currentRecord(state, entry.type);
    if (!beatsCurrent(state, entry.type, entry.value)) return { ok: false, reason: 'not-better', entry, current: previous };
    const patch = { status: 'approved', reviewedBy: by.id, reviewedByName: by.name, reviewedAt: now };
    return { ok: true, state: withEntry(state, id, patch), entry: { ...entry, ...patch }, previous };
}

function reject(state, id, { by, now, reason }) {
    const entry = state.entries.find((e) => e.id === id) || null;
    if (!entry) return { ok: false, reason: 'unknown' };
    if (entry.status !== 'pending') return { ok: false, reason: 'settled', entry };
    const patch = { status: 'rejected', reviewedBy: by.id, reviewedByName: by.name, reviewedAt: now, reason };
    return { ok: true, state: withEntry(state, id, patch), entry: { ...entry, ...patch } };
}

/** Take back a wrong approval. The entry stays in the ledger, marked, and stops counting. */
function remove(state, id, { by, now, reason }) {
    const entry = state.entries.find((e) => e.id === id) || null;
    if (!entry) return { ok: false, reason: 'unknown' };
    if (entry.status !== 'approved') return { ok: false, reason: 'not-approved', entry };
    const before = currentRecord(state, entry.type);
    const next = withEntry(state, id, { status: 'removed', removedBy: by.id, removedByName: by.name, removedAt: now, reason });
    return { ok: true, state: next, entry, wasCurrent: Boolean(before && before.id === id), current: currentRecord(next, entry.type) };
}

/**
 * What the badges count: how many DIFFERENT types each member holds or has held.
 * Counting approvals instead would reward posting floor 4,001, 4,002, 4,003.
 * @returns {Object<string, {username: string, count: number}>}
 */
function recordsHeld(state) {
    const types = {};
    const names = {};
    for (const e of state.entries) {
        if (e.status !== 'approved') continue;
        (types[e.userId] = types[e.userId] || new Set()).add(e.type);
        names[e.userId] = e.username;
    }
    return Object.fromEntries(Object.entries(types).map(([id, set]) => [id, { username: names[id], count: set.size }]));
}

// ── what people read ────────────────────────────────────────────────────────

const STEPS = [['T', 1e12], ['B', 1e9], ['M', 1e6]];

/** Never rounds: two results that differ must not look the same. 9812345 → "9,812,345", 9800000 → "9.8M". */
function formatNumber(value, unitName) {
    const step = UNITS[unitName].whole ? null : STEPS.find(([, size]) => value >= size && value % (size / 1000) === 0);
    return step ? `${(value / step[1]).toLocaleString('en-US', { maximumFractionDigits: 3 })}${step[0]}` : value.toLocaleString('en-US');
}

/** "floor **4,120**", "**9.8M** power" */
function result(entry) {
    const type = typeById(entry.type);
    return type ? UNITS[type.unit].show(formatNumber(entry.value, type.unit)) : `**${entry.value.toLocaleString('en-US')}**`;
}

const labelOf = (entry) => (typeById(entry.type) || { label: entry.type }).label;
const at = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;

const typeList = () => RECORD_TYPES.map((t) => `${t.emoji} \`${t.id}\` ${t.label}`).join('\n');

const text = {
    usage: () => `🏁 **Send a server record**\nAttach your screenshot and write the type and your result in the same message, like this: \`!record tower 4120\`\n\n${typeList()}\n\nAn official checks it. \`!records\` shows who holds each one.`,
    unknownType: () => `❌ I do not know that record type. Pick one of these:\n\n${typeList()}\n\nExample: \`!record tower 4120\`, with your screenshot attached.`,
    missingValue: (type) => `❌ Add your result after the type, like this: \`!record ${type.id} ${type.example}\``,
    badValue: (type) => `❌ I could not read that as ${UNITS[type.unit].noun}. Write it like this: \`!record ${type.id} ${type.example}\``,
    missingImage: (type, value) => `❌ Attach your screenshot to the same message and send \`!record ${type.id} ${formatNumber(value, type.unit)}\` again. It has to show: ${type.proof}.`,
    notBetter: (type, current, userId) => `❌ That does not beat the record. **${type.label}** is at ${result(current)}, held by ${current.userId === userId ? 'you' : `<@${current.userId}>`}. You need a ${type.better} number; a tie does not count.`,
    dailyLimit: () => `⏳ That is ${DAILY_MAX} records in 24 hours. Try again tomorrow.`,
    serverOnly: () => '❌ Post it in the server, so an official can open your screenshot.',
    privateChannel: (publicId) => `❌ Not everyone can open this channel, and your screenshot is the proof. Send it again in a public one, for example <#${publicId}>.`,
    notSaved: () => '❌ I could not save that, so nothing has changed. Try again in a minute, or tell an admin (it is logged).',
    submitted: ({ entry, replaced }, feedId, reached) =>
        `📨 **${labelOf(entry)}**: ${result(entry)}. ${reached
            ? 'Sent to the officials.'
            : 'It is saved, but I could not reach the officials. Ask one of them to run `!records pending`.'}${replaced ? ` This replaces the one you sent before (R${replaced.id}).` : ''}\n` +
        `If it is approved you get a ping in <#${feedId}>. If not, you get a DM with the reason.`,

    // For officials.
    pendingElsewhere: (channelId) => `Use \`!records pending\` in another channel, for example <#${channelId}>. \`!approve\` and \`!reject\` do not work here.`,
    review: ({ entry, current, alsoWaiting }) =>
        `🏁 **Record R${entry.id}** from ${entry.username} (${entry.userId})\n` +
        `**${labelOf(entry)}**: ${result(entry)}\n` +
        `${current ? `Beats ${result(current)} by ${current.username}` : 'Nobody holds this one yet'}\n` +
        `The screenshot has to show: ${typeById(entry.type).proof}\n${entry.link}\n` +
        (alsoWaiting.length ? `Also waiting for this record: ${alsoWaiting.map((e) => `R${e.id} (${result(e)})`).join(', ')}. Check the older one first.\n` : '') +
        `\`!approve R${entry.id}\` or \`!reject R${entry.id} <reason>\``,
    unknownId: () => '❌ There is no record with that number. `!records pending` shows what is waiting.',
    settled: (entry) => `❌ R${entry.id} is not waiting any more: it was ${{ replaced: 'replaced by a newer one from the same member', removed: 'approved, then removed', deleted: 'deleted, with everything else about that member' }[entry.status] || `${entry.status} by ${entry.reviewedByName}`}.`,
    own: () => '❌ You cannot approve your own record. Another official has to check it.',
    overtaken: (entry, current) => `❌ R${entry.id} (${result(entry)}) does not beat the record any more. It is at ${result(current)}, held by <@${current.userId}>. Close it with \`!reject R${entry.id} <reason>\`.`,
    approved: (entry, postedIn) => `✅ R${entry.id} approved: **${labelOf(entry)}**, ${result(entry)} by <@${entry.userId}>. ${postedIn ? `Announced in <#${postedIn}>.` : 'It counts, but I could not post the announcement (it is logged).'}`,
    rejected: (entry, told) => `🗑️ R${entry.id} rejected. Reason: ${entry.reason}\n${told ? 'They got a DM with the reason.' : 'Their DMs are closed, so please tell them yourself.'}`,
    rejectedDm: (entry) => `📝 **Your server record was not approved**\n\n**${labelOf(entry)}**: ${result(entry)}\n**Reason:** ${entry.reason}\n\nYou can fix it and send it again with \`!record\`.\n${entry.link}`,
    removeUsage: () => 'Usage: `!removerecord R5 [reason]`. `!records <type>` shows the numbers, for example `!records tower`.',
    notApproved: (entry) => `❌ R${entry.id} is not an approved record (it is ${entry.status}), so there is nothing to remove.`,
    removed: ({ entry, wasCurrent, current }, lostBadges) =>
        `🗑️ R${entry.id} removed: **${labelOf(entry)}**, ${result(entry)} by <@${entry.userId}>. ` +
        (!wasCurrent ? 'The current record does not change.' : current ? `The record is back at ${result(current)}, held by <@${current.userId}>.` : 'Nobody holds this record now.') +
        (lostBadges.length ? `\nBadge taken back: ${lostBadges.map((a) => `${a.emoji} **${a.name}**`).join(', ')}.` : ''),
};

const COLOR = 0xffd700;

/** The public post. The ping is in `content`, because a mention inside an embed notifies nobody. */
function announcement(entry, previous, badges = []) {
    const beat = !previous ? 'It is the first one on the board.'
        : previous.userId === entry.userId ? `It beats their own ${result(previous)}.`
            : `It beats ${result(previous)} by <@${previous.userId}>.`;
    return {
        content: `<@${entry.userId}>`,
        embeds: [{
            title: '🏁 New server record!',
            description: `<@${entry.userId}> holds **${labelOf(entry)}** with ${result(entry)}.\n${beat}\n[See the screenshot](${entry.link})${badges.map((a) => `\n\n${a.emoji} New badge: **${a.name}**`).join('')}`,
            color: COLOR,
            footer: { text: '!records for the full list · !record to send yours' },
        }],
        allowedMentions: { users: [entry.userId] },
    };
}

/** `!records` */
function recordsEmbed(state) {
    const lines = RECORD_TYPES.map((t) => {
        const r = currentRecord(state, t.id);
        return `${t.emoji} **${t.label}**\n${r ? `${result(r)} · <@${r.userId}> · [screenshot](${r.link})` : `Nobody yet. Try \`!record ${t.id} ${t.example}\` with your screenshot.`}`;
    });
    return { title: '🏁 Server records', description: lines.join('\n\n'), color: COLOR, footer: { text: '!record to send yours · !records <type> for past holders' } };
}

/** `!records tower`: newest first. The R numbers are what `!removerecord` takes. */
function historyEmbed(state, type) {
    const rows = history(state, type.id).reverse();
    const lines = rows.slice(0, 10).map((e) => `R${e.id} · ${result(e)} · <@${e.userId}> · ${at(e.reviewedAt, 'D')} · [screenshot](${e.link})`);
    if (rows.length > 10) lines.push(`and ${rows.length - 10} older`);
    return { title: `${type.emoji} ${type.label}`, description: lines.join('\n') || `Nobody yet. Try \`!record ${type.id} ${type.example}\` with your screenshot.`, color: COLOR };
}

/** `!records pending`, for officials. */
function pendingEmbed(state) {
    const rows = pending(state);
    const lines = rows.slice(0, 15).map((e) => `**R${e.id}** · ${labelOf(e)}: ${result(e)} · <@${e.userId}> · ${at(e.at, 'R')} · [open](${e.link})${typeById(e.type) && !beatsCurrent(state, e.type, e.value) ? ' · does not beat the record any more' : ''}`);
    if (rows.length > 15) lines.push(`and ${rows.length - 15} more`);
    return { title: `🏁 Records to check (${rows.length})`, description: lines.join('\n') || 'Nothing is waiting.', color: COLOR, footer: { text: '!approve R5 · !reject R5 <reason>' } };
}

module.exports = {
    RECORD_TYPES, UNITS, DAILY_MAX,
    parseValue, parseSubmission, parseRecordId,
    emptyState, currentRecord, history, pending, submit, approve, reject, remove, recordsHeld,
    formatNumber, result, text, announcement, recordsEmbed, historyEmbed, pendingEmbed,
};
