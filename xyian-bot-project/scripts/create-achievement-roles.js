#!/usr/bin/env node
/**
 * Create the Discord roles the achievements system grants, and put new ones
 * where their color shows. The list is ACHIEVEMENT_ROLES in
 * lib/achievement-tracks.js; where each one goes is lib/role-placement.js.
 *
 * Roles are granted BY NAME, so run this BEFORE deploying a version that grants
 * a new one. Safe to run again: existing roles stay where they are, except a
 * listed one sitting below ArchAddict (a run that died halfway), which is moved
 * up. It reads the list back afterwards and exits 1 if anything is misplaced.
 *
 *   node scripts/create-achievement-roles.js --dry
 *   node scripts/create-achievement-roles.js
 */
const path = require('path');
require('dotenv').config({ quiet: true, path: path.join(__dirname, '..', '.env') });
const { ACHIEVEMENT_ROLES } = require('../lib/achievement-tracks');
const { planRoles, misplaced, ordered } = require('../lib/role-placement');
const TOKEN = process.env.DISCORD_TOKEN, GUILD_ID = process.env.GUILD_ID;
if (!TOKEN || !GUILD_ID) { console.error('DISCORD_TOKEN and GUILD_ID must be set'); process.exit(1); }
const isDry = process.argv.includes('--dry');

async function api(method, p, body) {
    for (let attempt = 1; ; attempt++) {
        const res = await fetch('https://discord.com/api/v10' + p, {
            method, headers: { Authorization: 'Bot ' + TOKEN, ...(body ? { 'Content-Type': 'application/json' } : {}), 'X-Audit-Log-Reason': 'achievements engine roles' },
            body: body ? JSON.stringify(body) : undefined,
        });
        if (res.status === 429 && attempt < 5) { await new Promise((r) => setTimeout(r, 1000 * Number(res.headers.get('retry-after') || 1) + 100)); continue; }
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${await res.text()}`);
        return res.json();
    }
}

(async () => {
    const me = await api('GET', '/users/@me');
    const bot = { id: me.id, roles: (await api('GET', `/guilds/${GUILD_ID}/members/${me.id}`)).roles };
    const getRoles = () => api('GET', `/guilds/${GUILD_ID}/roles`);
    const show = (label, roles) => console.log(`${label}: ${ordered(roles).filter((r) => r.name !== '@everyone').map((r) => r.name).join(' > ')}`);

    // Planned in full before the first write: if there is no way to place them, nothing is created.
    let roles = await getRoles();
    const plan = planRoles(roles, ACHIEVEMENT_ROLES, bot);
    for (const w of ACHIEVEMENT_ROLES) {
        const state = plan.create.includes(w) ? (isDry ? '[dry] would create' : 'creating') : plan.move.some((m) => m.name === w.name) ? 'exists, but too low to show its color' : 'exists';
        console.log(`• ${w.name}: ${state}`);
    }
    if (isDry) { show('[dry] order would be', plan.after); roles = plan.after; }
    else {
        for (const w of plan.create) await api('POST', `/guilds/${GUILD_ID}/roles`, { name: w.name, color: w.color, hoist: Boolean(w.hoist), mentionable: false, permissions: '0' });
        if (plan.move.length) {
            roles = await getRoles();
            await api('PATCH', `/guilds/${GUILD_ID}/roles`, plan.move.map((m) => ({ id: roles.find((r) => r.name === m.name).id, position: m.position })));
        }
        roles = await getRoles();
        show('Order now', roles);
        const wrong = [...ACHIEVEMENT_ROLES.filter((w) => !roles.some((r) => r.name === w.name)).map((w) => `${w.name} does not exist`), ...misplaced(roles, ACHIEVEMENT_ROLES, plan.move.map((m) => m.name), bot)];
        if (wrong.length) throw new Error(`the roles exist, but not where they should be: ${wrong.join('; ')}. Run this again, or drag them in Server Settings.`);
        console.log('✓ every role exists and is where it should be');
    }

    // A member's highest role decides who can moderate them, and a "top" role is near the top.
    const top = ACHIEVEMENT_ROLES.find((w) => w.place === 'top');
    const members = await api('GET', `/guilds/${GUILD_ID}/members?limit=1000`);
    const order = ordered(roles);
    const rank = new Map(order.map((r, i) => [r.id, order.length - i]));
    const topRank = rank.get(order.find((r) => r.name === top.name).id);
    const MOD = 2n | 4n | 8n | (1n << 40n);         // kick, ban, administrator, timeout
    const weaker = members.filter((m) => !m.user.bot && m.roles.some((id) => BigInt((roles.find((r) => r.id === id) || { permissions: '0' }).permissions) & MOD)
        && Math.max(...m.roles.map((id) => rank.get(id) || 0)) < topRank);
    console.log(weaker.length ? `⚠️  could not moderate whoever holds ${top.name}: ${weaker.map((m) => m.user.username).join(', ')}` : `✓ every moderator still outranks whoever holds ${top.name}${members.length === 1000 ? ' (first 1000 members only)' : ''}`);
})().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
