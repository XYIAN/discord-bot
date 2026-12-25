'use strict';

// For the tests of the desks that ping a role: what lib/ping-roles-desk.js hands them, without a Discord behind it.
const P = require('../../lib/ping-roles');

const ROLE = '77', TAG = `<@&${ROLE}>`, COMMAND = '</notifications:5>';
/** `role: null`: nobody has it. `asked`: for which kinds it was asked. */
const ringer = ({ role = ROLE, command = COMMAND } = {}) => { const asked = []; return { asked, bell: async (id) => { asked.push(id); return P.bell(role, command); } }; };
/** Only this role, and with `users` or `everyone` in there it would be more. */
const ONLY = { parse: [], roles: [ROLE] };
const LINE = P.bell(ROLE, COMMAND).line, HINT = P.bell(null, COMMAND).line;

module.exports = { ROLE, TAG, COMMAND, ONLY, LINE, HINT, ringer };
