#!/usr/bin/env node
/**
 * Add every PNG and GIF of a folder to the server as an emoji, named like its file.
 * The rules are in lib/emoji-upload.js. It posts nothing, and it never replaces or deletes an emoji.
 *
 *   node --env-file=<.env> scripts/upload-emojis.js <folder>             # shows the plan, changes nothing
 *   node --env-file=<.env> scripts/upload-emojis.js <folder> --upload
 *
 * It does not try again, also not after "too many requests": look at what is there first. Running it again after
 * an error refuses the names that made it, so move those files out of the folder.
 */
const fs = require('fs');
const path = require('path');
const { planUpload, slotsOf, upload, missingAfter } = require('../lib/emoji-upload');

const PAUSE_MS = 3000;
const { DISCORD_TOKEN: TOKEN, GUILD_ID } = process.env;
const args = process.argv.slice(2), isUpload = args.includes('--upload'), [folder] = args.filter((a) => !a.startsWith('--'));
const unknown = args.filter((a) => a.startsWith('--') && a !== '--upload');
if (!TOKEN || !GUILD_ID) { console.error('DISCORD_TOKEN and GUILD_ID must be set'); process.exit(1); }
if (!folder || unknown.length) { console.error('Usage: upload-emojis.js <folder> [--upload]'); process.exit(1); }

async function api(method, p, body) {
    const res = await fetch(`https://discord.com/api/v10/guilds/${GUILD_ID}${p}`, {
        method, headers: { Authorization: `Bot ${TOKEN}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${(await res.text()).slice(0, 300)}`);
    return res.json();
}

(async () => {
    const files = fs.readdirSync(folder).filter((f) => /\.(png|gif)$/i.test(f)).sort().map((file) => ({ file, data: fs.readFileSync(path.join(folder, file)) }));
    const tier = (await api('GET', '')).premium_tier, before = await api('GET', '/emojis');
    const show = (label, list) => { const s = slotsOf(list, tier); console.log(`${label}: ${s.still} still, ${s.animated} animated, ${s.each} slots for each`); };
    const { items, problems } = planUpload({ files, existing: before, tier });
    show('Before', before);
    for (const i of items) console.log(`• ${i.name}: ${i.animated ? 'animated' : 'still'}, ${i.width} x ${i.height}, ${i.data.length} bytes`);
    if (problems.length) throw new Error(`nothing was uploaded:\n  ${problems.join('\n  ')}`);
    if (!isUpload) { console.log(`Plan only: ${items.length} new emojis. Add --upload to do it.`); return; }

    const { done, error } = await upload(items, { create: (body) => api('POST', '/emojis', body), pause: () => new Promise((r) => setTimeout(r, PAUSE_MS)) });
    console.log(`Uploaded: ${done.join(', ') || 'none'}`);
    if (error) throw new Error(`stopped at ${error}`);
    const after = await api('GET', '/emojis'), wrong = missingAfter(items, before, after);
    show('After', after);
    if (wrong.length) throw new Error(wrong.join('; '));
    console.log(`✓ all ${items.length} are there, and so is every emoji from before`);
})().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
