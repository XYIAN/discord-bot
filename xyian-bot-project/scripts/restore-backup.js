#!/usr/bin/env node
'use strict';

// Put a weekly backup from #debug-logs back in place: the suggestions ledger or the
// knowledge base, whichever the file is. Steps: docs/FACT-SYNC.md.
//
//   node xyian-bot-project/scripts/restore-backup.js '<link or file>'            # changes nothing
//   node xyian-bot-project/scripts/restore-backup.js '<link or file>' --apply
//
// Runs INSIDE the Railway service (`railway ssh`), because the volume is only there.
// `--data <folder>` works on another folder, to rehearse on a copy.
//
// The live file is kept beside the new one, and the new one gets its name only when it
// is complete: the bot reads the ledger at any moment, and takes half a file for none.

const fs = require('fs');
const path = require('path');
const { readBackup, lostBy } = require('../lib/weekly-backup');

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const DATA = args.includes('--data') ? path.resolve(args[args.indexOf('--data') + 1] || '') : path.join(__dirname, '..', 'data');
const source = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--data');

function stop(why) { console.error(`❌ Nothing was changed: ${why}`); process.exit(1); }

async function read(from) {
    if (!/^https?:/.test(from)) return fs.readFileSync(from, 'utf8');
    const res = await fetch(from);
    if (!res.ok) throw new Error(`the link answered ${res.status}. Discord's links to files stop working after about a day; copy it again from the post`);
    return res.text();
}

(async () => {
    if (!source) stop("say which backup, for example: restore-backup.js '<link to the file in #debug-logs>'");
    if (!fs.existsSync(DATA)) stop(`there is no folder ${DATA}`);
    const raw = await read(source);
    const backup = readBackup(raw);
    if (backup.problem) stop(`this file cannot be used, ${backup.problem}`);

    const target = path.join(DATA, backup.file);
    const live = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
    console.log(`Backup:   ${backup.file}, ${backup.size}`);
    console.log(`In place: ${live === null ? 'no such file' : readBackup(live).size || `a file that cannot be used, ${readBackup(live).problem}`}`);
    for (const line of lostBy(raw, live)) console.log(`⚠️  ${line}`);
    if (!apply) { console.log('\nNothing was changed. Add --apply to put the backup in place.'); return; }

    if (live !== null) {
        const kept = path.join(DATA, `${path.basename(target, '.json')}.before-restore-${Date.now()}.json`);
        fs.copyFileSync(target, kept);
        console.log(`\nThe file that was in place is kept as ${path.basename(kept)}`);
    }
    try {
        fs.writeFileSync(`${target}.tmp`, raw);
        fs.renameSync(`${target}.tmp`, target);
    } catch (e) { fs.rmSync(`${target}.tmp`, { force: true }); throw e; }                 // a full volume
    console.log(`✅ ${backup.file} is the backup now, ${backup.size}.\n${backup.next}`);
})().catch((e) => stop(e.message));
