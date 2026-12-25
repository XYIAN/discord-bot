'use strict';

// For the tests of the desks that ping a role: what lib/ping-roles-desk.js hands them, without a Discord behind it.
const assert = require('assert');
const P = require('../../lib/ping-roles');

const ROLE = '77', TAG = `<@&${ROLE}>`, COMMAND = '</notifications:5>', GENERAL = '500';
/** `role: null`: nobody has it. `asked`: for which kinds it was asked. */
const ringer = ({ role = ROLE, command = COMMAND } = {}) => { const asked = []; return { asked, bell: async (id) => { asked.push(id); return P.bell(role, command, GENERAL); } }; };
/** Only this role, and with `users` or `everyone` in there it would be more. */
const ONLY = { parse: [], roles: [ROLE] };
/** A text in #general: with the role, and when nobody has it. */
const LINE = P.bell(ROLE, COMMAND).line, HINT = P.bell(null, COMMAND).line;
/** A poll in #community-votes, the same two. */
const POLL_LINE = P.bell(ROLE, COMMAND, GENERAL).pollLine, POLL_HINT = P.bell(null, COMMAND, GENERAL).pollLine;
/** A post with buttons: this line, and the button. When nobody has the role, only the button. */
const TAG_LINE = `-# 🔔 ${TAG}`, BUTTON = 'pr:open';

/** The ids of the buttons of a post, row by row. */
function rows(list) { return (list || []).flatMap((c) => (c.type === 1 ? [c.components.map((b) => b.custom_id)] : rows(c.components))); }
/** Whether the button about the pings is there. Then it is the last one, and never the first: that is how the bot finds its own posts. */
function hasButton({ components }) {
    const ids = rows(components).flat(), at = ids.indexOf(BUTTON);
    assert.ok(at === -1 || (at > 0 && at === ids.length - 1), `not at the end: ${ids.join(' ')}`);
    return at > 0;
}

module.exports = { ROLE, TAG, COMMAND, GENERAL, ONLY, LINE, HINT, POLL_LINE, POLL_HINT, TAG_LINE, BUTTON, ringer, rows, hasButton };
