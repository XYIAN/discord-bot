#!/usr/bin/env node
'use strict';

// Find links to files that do not exist, in every tracked .md file.
//
//   node xyian-bot-project/scripts/check-links.js
//
// Checks two things: relative markdown links `[text](path)` everywhere, and
// repo paths written in backticks (`xyian-bot-project/…`, `.claude/skills/…`)
// in CLAUDE.md and the skills, which agents follow as if they were links.
// Offline: web links are not fetched. Exits 1 if anything is dead.
//
// Written after v3.39.1 found the docs index linking to nine files that did
// not exist.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
// Untracked files count too, so a new doc is checked before its first commit.
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.md'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter((f) => f && fs.existsSync(path.join(ROOT, f)));

const LINK = /\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g;
const REPO_PATH = /`((?:xyian-bot-project|\.claude\/skills|\.github)\/[^`\s]*)`/g;
const isAgentFile = (f) => f === 'CLAUDE.md' || f.startsWith('.claude/skills/');

let checked = 0;
const dead = [];
for (const file of files) {
    // Fenced code blocks hold examples, not links.
    let fenced = false;
    fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*```/.test(line)) { fenced = !fenced; return; }
        if (fenced) return;
        const check = (target, base) => {
            checked++;
            if (!fs.existsSync(path.resolve(base, target))) dead.push(`${file}:${i + 1}  ${target}`);
        };
        for (const [, href] of line.matchAll(LINK)) {
            if (/^([a-z][a-z0-9+.-]*:|#)/i.test(href)) continue;   // web links, same-page anchors
            check(decodeURIComponent(href.split('#')[0]), path.dirname(path.join(ROOT, file)));
        }
        if (!isAgentFile(file)) return;
        for (const [, p] of line.matchAll(REPO_PATH)) {
            if (!/[<*…{]/.test(p)) check(p, ROOT);                 // skip placeholders and globs
        }
    });
}

console.log(`${checked} links and paths checked in ${files.length} files`);
if (dead.length) { console.log(`${dead.length} dead:\n${dead.map((d) => '  ' + d).join('\n')}`); process.exit(1); }
console.log('No dead links');
