'use strict';

// The HTTP surface Railway probes. One route, GET /health, which the service's
// settings in Railway name as the health check: a non-200 here fails the deploy,
// and the version before it goes on running.
//
// It lives outside bot.js so a test can start it. bot.js cannot be required
// from a test (it logs in to Discord on load), which left the one endpoint the
// deploy depends on with nothing checking it across the Express 4 -> 5 upgrade.

const express = require('express');

/**
 * @param {() => object} getStatus  called per request; its result is the JSON body
 * @returns {import('express').Express}
 */
function createHealthApp(getStatus) {
    const app = express();
    app.disable('x-powered-by');
    app.get('/health', (_req, res) => {
        res.json(getStatus());
    });
    return app;
}

module.exports = { createHealthApp };
