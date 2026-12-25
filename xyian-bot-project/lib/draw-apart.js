'use strict';

// ── Drawing, in a process of its own ────────────────────────────────────────
// For the board of a picture vote (lib/vote-board.js) and the rank card (lib/rank-card.js). Never in the bot, because:
//   - the bot goes on working meanwhile, and its memory is free again afterwards
//   - a picture made to break or to fill up the library that reads it cannot take the bot with it
//   - whatever takes too long is really over
//
// There is ONE queue for all of them. The server is small, and two drawings at the same time need twice the memory.

const { execFile } = require('child_process');

/** All the drawing process gets from the environment. It has no business with the token of the bot. */
const ENVIRONMENT = ['PATH', 'LD_LIBRARY_PATH', 'HOME', 'TMPDIR', 'TEMP', 'SystemRoot'];

/** What the drawing process says went wrong, in a few words. */
function reasonOf(error, said, ms) {
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'it comes out too large';
    if (error.killed) return `it took longer than ${ms / 1000} seconds`;
    if (error.signal) return `the program that draws it stopped (${error.signal})`;
    return String(said).trim().split('\n').at(-1).slice(0, 200) || 'the program that draws it did not start';
}

/**
 * Starts `script` with `task` as its only argument (as JSON) and `inputs` one after the other in its stdin.
 * Resolves to what it writes to stdout. Rejects with a reason in plain words.
 */
const drawApart = ({ script, task, inputs, maxBytes, ms }) => new Promise((done, failed) => {
    const env = Object.fromEntries(ENVIRONMENT.filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
    const child = execFile(process.execPath, [script, JSON.stringify(task)], { encoding: 'buffer', env, timeout: ms, killSignal: 'SIGKILL', maxBuffer: maxBytes, windowsHide: true }, (error, picture, said) => {
        if (error) failed(new Error(reasonOf(error, said, ms)));
        else done(picture);
    });
    if (!child.stdin) return;                                                   // it could not even start, and the callback hears that
    child.stdin.on('error', () => {});                                          // it ended before it had read everything, and it says why itself
    for (const input of inputs) child.stdin.write(input);
    child.stdin.end();
});

let turn = Promise.resolve();
/**
 * Runs `draw` when everything before it is done, also when that failed. The queue keeps nothing of it: it held the last
 * picture, with somebody's name and avatar, until the next one was drawn, and the privacy page promises 5 minutes.
 */
function inTurn(draw) {
    const run = turn.then(draw);
    turn = run.then(() => {}, () => {});
    return run;
}

module.exports = { drawApart, inTurn };
