'use strict';
/**
 * lib/signals.js - Serialized SOME/IP proxy & subscription client for BMW MGU.
 *
 * Reads interface configs generated into oap_<uid>/someipInterfaces/ at install time
 * Serializes notification setup without getters.
 */
const fs = require('fs');
const path = require('path');

let someip = null;
try { someip = require('someip'); } catch (e) { /* host preview / tests */ }

const APP_ROOT = path.resolve(__dirname, '..', '..', '..');
const DIRS = [path.join(APP_ROOT, 'someipInterfaces'), path.join(__dirname, '..', '..', 'someipdefs')];

let queue = Promise.resolve();

function enqueue(job) {
    const result = queue.then(() => new Promise(resolve => setImmediate(resolve))).then(job);
    queue = result.catch(() => {});
    return result;
}

function loadConfig(iface) {
    const fname = iface.replace(/\./g, '_') + '.json';
    for (let i = 0; i < DIRS.length; i++) {
        try {
            return JSON.parse(fs.readFileSync(path.join(DIRS[i], fname), 'utf8'));
        } catch (e) { /* try next */ }
    }
    throw new Error('no SOME/IP config for ' + iface + ' (add it to app.json "signals")');
}

function proxy(iface, instance) {
    return enqueue(async () => {
        const handle = await someip.buildProxy(loadConfig(iface), String(instance));
        try {
            await handle.init();
            return handle;
        } catch (err) {
            try { await handle.shutdown(); }
            catch (closeError) {
                const failure = new Error('Unconfirmed proxy cleanup');
                failure.code = 'ADAS_PROXY_CLEANUP_UNKNOWN';
                throw failure;
            }
            throw err;
        }
    });
}

function on(handle, name, onReceive) {
    return enqueue(() => handle.subscribe({ name, onReceive }));
}

// Brake indicator watch on a proxy owned and closed by subscribeFeedGroup.
async function watch(handle, name, onReceive, onLost) {
    if (handle.subscribeToAvailability) {
        await enqueue(() => handle.subscribeToAvailability(available => {
            if (!available) onLost();
        }));
    }
    return on(handle, name, onReceive);
}

module.exports = { proxy, on, watch, loadConfig };
