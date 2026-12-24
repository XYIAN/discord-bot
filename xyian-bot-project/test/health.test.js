'use strict';

// Starts the real health server on an ephemeral port and probes it the way
// Railway does. Run:
//   node xyian-bot-project/test/health.test.js
//
// Written for the Express 4 -> 5 upgrade: /health is what Railway's health check
// asks (docs/ENV-AND-CHANNELS.md, "Railway settings"), and nothing exercised it.
const assert = require('assert');
const { createHealthApp } = require('../lib/health');

let passed = 0;
async function test(name, fn) {
    try { await fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

function listen(app) {
    return new Promise((resolve, reject) => {
        // Express 5 passes a bind error to the callback rather than emitting it.
        const server = app.listen(0, '127.0.0.1', (err) => (err ? reject(err) : resolve(server)));
    });
}

(async () => {
    console.log('health.test.js');

    let calls = 0;
    const app = createHealthApp(() => ({ status: 'ok', version: '1.2.3', calls: ++calls }));
    const server = await listen(app);
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
        await test('GET /health returns 200 and the status object as JSON', async () => {
            const res = await fetch(`${base}/health`);
            assert.strictEqual(res.status, 200);
            assert.match(res.headers.get('content-type'), /^application\/json/);
            assert.deepStrictEqual(await res.json(), { status: 'ok', version: '1.2.3', calls: 1 });
        });

        await test('status is read per request, not captured at startup', async () => {
            const body = await (await fetch(`${base}/health`)).json();
            assert.strictEqual(body.calls, 2);
        });

        await test('any other path is a 404, not a 200', async () => {
            const res = await fetch(`${base}/`);
            assert.strictEqual(res.status, 404);
        });

        await test('does not advertise the framework', async () => {
            const res = await fetch(`${base}/health`);
            assert.strictEqual(res.headers.get('x-powered-by'), null);
        });
    } finally {
        server.close();
    }

    if (!process.exitCode) console.log(`health.test.js: all passed (${passed})`);
})();
