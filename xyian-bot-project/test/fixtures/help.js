'use strict';

// The lines of `!help` about one thing, for the tests of the features that have some there. That the real bot shows
// these sections, and who may read which one, is in test/menu.bot.test.js.
const { sections } = require('../../lib/help');

const all = (options = {}) => sections({ mention: (name) => `/${name}`, visionRoles: ['Admin'], ...options });
/** { [section]: its lines that fit }, without the sections that have none. */
const helpAbout = (pattern, from = all()) => Object.fromEntries(Object.entries(from)
    .map(([key, { blocks }]) => [key, blocks.flatMap((b) => b.lines).filter((line) => pattern.test(line))]).filter(([, lines]) => lines.length));

module.exports = { helpAbout, all };
