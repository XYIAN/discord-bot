#!/usr/bin/env node
/**
 * Create the Discord roles the achievements system grants, and put new ones
 * where their color shows. Idempotent: a role that exists is left alone,
 * position included, so anything moved by hand stays moved.
 *
 * The list is ACHIEVEMENT_ROLES in lib/achievement-tracks.js. Roles are granted
 * BY NAME, so run this BEFORE deploying a version that grants a new one.
 *
 *   node scripts/create-achievement-roles.js --dry
 *   node scripts/create-achievement-roles.js
 */
const path = require('path');
require('dotenv').config({ quiet: true, path: path.join(__dirname, '..', '.env') });
const { ACHIEVEMENT_ROLES } = require('../lib/achievement-tracks');
const TOKEN = process.env.DISCORD_TOKEN, GUILD_ID = process.env.GUILD_ID;
if (!TOKEN || !GUILD_ID) { console.error('DISCORD_TOKEN and GUILD_ID must be set'); process.exit(1); }
const isDry = process.argv.includes('--dry');
const LOWEST_RANK = 'Arch Tactician';

async function api(method, p, body) {
    const res = await fetch('https://discord.com/api/v10' + p, {
        method, headers: { Authorization: 'Bot ' + TOKEN, ...(body ? { 'Content-Type': 'application/json' } : {}), 'X-Audit-Log-Reason': 'achievements engine roles' },
        body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${await res.text()}`);
    return res.json();
}

/** Highest first. Equal positions fall back to the lower id, as Discord does. */
const ordered = (roles) => [...roles].sort((a, b) => b.position - a.position || (BigInt(a.id) < BigInt(b.id) ? -1 : 1));

/** The role list, highest first, with each new role moved to its place. */
function arrange(roles, fresh, botRole) {
    const rest = ordered(roles).filter((r) => !fresh.some((f) => f.name === r.name));
    const pick = (place) => fresh.filter((f) => f.place === place).map((f) => roles.find((r) => r.name === f.name));
    const at = (role) => rest.findIndex((r) => r.id === role.id);
    const lowest = rest.find((r) => r.name === LOWEST_RANK);
    if (!lowest) throw new Error(`role "${LOWEST_RANK}" not found, so there is no place to put the channel roles`);
    rest.splice(at(lowest) + 1, 0, ...pick('channel'));
    rest.splice(at(botRole) + 1, 0, ...pick('top'));
    return rest;
}

(async () => {
    let roles = await api('GET', `/guilds/${GUILD_ID}/roles`);
    const missing = ACHIEVEMENT_ROLES.filter((w) => !roles.some((r) => r.name === w.name));
    for (const w of ACHIEVEMENT_ROLES) if (!missing.includes(w)) console.log(`• ${w.name} already exists`);
    if (!missing.length) return;

    const me = await api('GET', '/users/@me');
    const bot = await api('GET', `/guilds/${GUILD_ID}/members/${me.id}`);
    for (const w of missing) {
        if (isDry) {
            console.log(`[dry] would create ${w.name}`);
            roles = roles.map((r) => (r.position > 0 ? { ...r, position: r.position + 1 } : r));
            roles.push({ id: String(10n ** 19n + BigInt(roles.length)), name: w.name, position: 1, permissions: '0' });
            continue;
        }
        const r = await api('POST', `/guilds/${GUILD_ID}/roles`, { name: w.name, color: w.color, hoist: Boolean(w.hoist), mentionable: false, permissions: '0' });
        console.log(`✓ created ${w.name} — id ${r.id}`);
    }
    if (!isDry) roles = await api('GET', `/guilds/${GUILD_ID}/roles`);

    const placed = missing.filter((w) => w.place);
    const botTop = ordered(roles).find((r) => bot.roles.includes(r.id));
    // The bot's own integration role, not its highest: the bot also holds XYIAN OFFICIAL, and
    // "just under that" would put an award above Admin.
    const botRole = roles.find((r) => r.tags && r.tags.bot_id === me.id);
    if (!botRole) throw new Error('the bot has no integration role to place the award under');
    const next = arrange(roles, placed, botRole);
    const moves = next.map((r, i) => ({ id: r.id, name: r.name, from: r.position, position: next.length - 1 - i })).filter((m) => m.from !== m.position);
    // Everything at or above the bot's own role must stay put; Discord would refuse the whole request.
    const above = next.slice(0, next.findIndex((r) => r.id === botTop.id) + 1).map((r) => r.id);
    if (moves.some((m) => above.includes(m.id))) throw new Error('the new order would move a role above the bot; place the new roles by hand in Server Settings');
    if (placed.length && !isDry) await api('PATCH', `/guilds/${GUILD_ID}/roles`, moves.map(({ id, position }) => ({ id, position })));
    console.log(`${isDry ? '[dry] order would be' : 'Order now'}: ${next.filter((r) => r.name !== '@everyone').map((r) => r.name).join(' > ')}`);

    // A member's highest role decides who can moderate them, and a "top" role is near the top.
    const top = placed.find((w) => w.place === 'top');
    if (top) {
        const members = await api('GET', `/guilds/${GUILD_ID}/members?limit=1000`);
        const rank = new Map(next.map((r, i) => [r.id, next.length - i]));
        const topRank = rank.get(next.find((r) => r.name === top.name).id);
        const MOD = 2n | 4n | 8n | (1n << 40n);         // kick, ban, administrator, timeout
        const weaker = members.filter((m) => !m.user.bot && m.roles.some((id) => BigInt((roles.find((r) => r.id === id) || { permissions: '0' }).permissions) & MOD)
            && Math.max(...m.roles.map((id) => rank.get(id) || 0)) < topRank);
        console.log(weaker.length ? `⚠️  could not moderate whoever holds ${top.name}: ${weaker.map((m) => m.user.username).join(', ')}` : `✓ every moderator still outranks whoever holds ${top.name}`);
    }
})().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
