#!/usr/bin/env node
'use strict';

// Who was at the top in a year, as a file with names for the year cards. Read-only on Discord (GET). THE FILE HOLDS NAMES AND IDS: keep it out of the repo.
//
//   node scripts/achievements-report.js --since 2026-01-01T08:00:00Z --json year.json > year.txt
//   node scripts/achievements-report.js --json full.json > full.txt
//   node --env-file=<.env> scripts/year-top.js --year 2026 --since-state year.json --since-report year.txt --full-state full.json --out top-2026.json
//
// The owner of the server is not in it, as for Member of the Month, nor is anybody who left. It prints counts, never a name.
// It cannot see data/forgotten.json on the server: check by hand that nobody in the file asked to be forgotten.

const fs = require('fs');
const { parseArgs } = require('util');
const Y = require('../lib/year-card');

const { values: a } = parseArgs({ options: Object.fromEntries(['year', 'since-state', 'since-report', 'full-state', 'out'].map((k) => [k, { type: 'string' }])) });
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

(async () => {
    const { DISCORD_TOKEN: token, GUILD_ID: guild } = process.env;
    if (!token || !guild) throw new Error('DISCORD_TOKEN and GUILD_ID must be set (node --env-file=…).');
    const year = Number(a.year), yearState = json(a['since-state']), events = Number(/, ([\d,]+) events/.exec(fs.readFileSync(a['since-report'], 'utf8'))[1].replace(/,/g, ''));
    async function get(path) {
        for (;;) {
            const res = await fetch(`https://discord.com/api/v10${path}`, { headers: { Authorization: `Bot ${token}` } });
            if (res.status === 429) { const { retry_after: s = 1 } = await res.json(); await new Promise((r) => setTimeout(r, s * 1000 + 100)); continue; }
            if (res.ok) return res.json();
            const body = await res.json().catch(() => ({}));
            if (body.code === 10007) return null;                                 // no member here any more. Anything else is an error, not "gone"
            throw new Error(`Discord answered ${res.status} (${body.code || 'no code'})`);
        }
    }
    const { owner_id: owner } = await get(`/guilds/${guild}`), known = new Map();
    let gone = 0;
    async function who(id) {
        if (id === owner) return null;
        if (!known.has(id)) {
            const m = await get(`/guilds/${guild}/members/${id}`);
            if (!m) gone++;
            known.set(id, m && { id, name: m.nick || m.user.global_name || m.user.username, avatar: m.avatar ? `https://cdn.discordapp.com/guilds/${guild}/users/${id}/avatars/${m.avatar}.png?size=512` : m.user.avatar ? `https://cdn.discordapp.com/avatars/${id}/${m.user.avatar}.png?size=512` : null });
        }
        return known.get(id);
    }
    const all = Y.numbersOf(yearState, json(a['full-state']), year), categories = [];
    for (const c of Y.CATEGORIES) categories.push({ ...c, rows: await Y.topOf(all, c.id, who) });
    const ids = [...new Set(categories.flatMap((c) => c.rows.map((r) => r.id)))];
    const totals = Y.totalsOf(yearState, events, all);
    fs.writeFileSync(a.out, JSON.stringify({ year, counted: new Date().toISOString(), totals, categories, members: ids.map((id) => ({ ...known.get(id), stats: Y.bestOf(all, id) })) }, null, 1), { mode: 0o600 });
    for (const c of categories) console.log(`${c.title}: ${c.rows.map((r) => r.number).join(', ')}`);
    console.log(`Totals: ${JSON.stringify(totals)}. ${ids.length} different members, ${gone} who left were passed over.`);
})().catch((e) => { console.error(`Failed: ${e.message}`); process.exit(1); });
