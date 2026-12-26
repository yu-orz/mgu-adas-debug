'use strict';

// Exercise the packaged toolkit runtime, substituting only the native binding.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

if (process.argv.length !== 3) throw new Error('Usage: node test/native-wire.js <SDK-free staged app>');
const stage = path.resolve(process.argv[2]);
const source = path.join(stage, 'source');
const sdk = path.join(source, 'node_modules', 'oap-sdk');
assert(!fs.existsSync(path.join(sdk, 'index.js')) && !fs.existsSync(path.join(sdk, 'package.json')), 'Use --preview-only');
const runtime = path.join(source, 'javascript');
const { FEEDS, subscribeFeedGroup } = require(path.join(runtime, 'feeds'));
const { createCapture } = require(path.join(runtime, 'capture'));
const configs = path.join(stage, 'someipInterfaces');
fs.mkdirSync(configs, 0o700);
for (const iface of new Set(FEEDS.map((feed) => feed.iface))) {
    fs.writeFileSync(path.join(configs, iface.replace(/\./g, '_') + '.json'), JSON.stringify(require('./fixtures').loadConfig(iface)), { flag: 'wx' });
}

const failingIface = FEEDS.find((feed) => feed.id === 'yaw').iface;
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(predicate) {
    for (let i = 0; i < 100; i++) {
        if (predicate()) return;
        await tick();
    }
    throw new Error('Native fixture did not reach the expected state');
}

let trace;
const driver = {
    buildProxy({ iface }, instance) {
        assert.strictEqual(instance, '1');
        const run = trace;
        const handle = { iface, closed: 0 };
        run.handles.push(handle);
        return Promise.resolve({
            init() {
                if (iface !== failingIface || run.mode === 'nominal') return Promise.resolve();
                if (run.mode === 'pending') return new Promise((resolve, reject) => {
                    run.rejectInit = () => reject(new Error('Synthetic init rejection'));
                });
                return Promise.reject(new Error('Synthetic init rejection'));
            },
            subscribe({ name, onReceive }) {
                run.subscriptions.push({ iface, name, onReceive });
                return Promise.resolve();
            },
            shutdown() {
                handle.closed++;
                return iface === failingIface && run.mode === 'cleanup-fails' ?
                    Promise.reject(new Error('Synthetic shutdown rejection')) : Promise.resolve();
            },
            getValue() { run.unexpected.push('getter'); },
            subscribeToAvailability(fn) { handle.available = fn; },
            callMethod() { run.unexpected.push('method'); },
            setValue() { run.unexpected.push('setter'); },
        });
    },
};
let signals;
const load = Module._load;
try {
    Module._load = function (id) { return id === 'someip' ? driver : load.apply(this, arguments); };
    signals = require(path.join(runtime, 'kit', 'signals'));
} finally { Module._load = load; }

function begin(mode) {
    trace = { mode, handles: [], subscriptions: [], unexpected: [] };
    const capture = createCapture((feeds, receive, status) => subscribeFeedGroup(signals, feeds, receive, status),
        () => true, () => {});
    assert(capture.start());
    return capture;
}

function checkCleanup(capture) {
    assert.strictEqual(trace.handles.length, new Set(FEEDS.map((feed) => feed.iface)).size);
    for (const handle of trace.handles) assert.strictEqual(handle.closed, 1, handle.iface + ': shutdown count');
    assert.deepStrictEqual(trace.unexpected, []);
    const before = capture.summary();
    for (const entry of trace.subscriptions) entry.onReceive({ activeCruiseControl: true });
    assert.deepStrictEqual(capture.summary(), before, 'A stale callback changed capture state');
}

(async () => {
    const nominal = begin('nominal');
    await until(() => nominal.summary().feeds.every((f) => f.health === 'awaiting'));
    assert.deepStrictEqual(trace.subscriptions.map(({ iface, name }) => [iface, name]).sort(),
        FEEDS.map(({ iface, name }) => [iface, name]).sort());
    const brakes = trace.handles.filter(h => h.available);
    assert.strictEqual(brakes.length, 2);
    const sw = trace.subscriptions.find(s => s.name === 'InformationVehicleDrive');
    sw.onReceive({ dummy2: 7 });
    const latest = () => nominal.summary().feeds[FEEDS.findIndex(f => f.id === 'brake')].latest;
    assert(latest().on);
    brakes.find(h => h.iface === sw.iface).available(false);
    assert.strictEqual(latest(), null);
    nominal.stop();
    await until(() => nominal.summary().phase === 'stopped');
    checkCleanup(nominal);

    const initFailure = begin('init-fails');
    await until(() => initFailure.summary().feeds.every((f) => f.health === 'awaiting' || f.health === 'failed'));
    assert.strictEqual(initFailure.summary().feeds.filter((f) => f.health === 'failed').length, 1);
    assert(!trace.subscriptions.some((s) => s.iface === failingIface));
    initFailure.stop();
    await until(() => initFailure.summary().phase === 'stopped');
    checkCleanup(initFailure);
    assert(initFailure.start(), 'Verified cleanup must allow a new session');
    initFailure.stop();
    await until(() => initFailure.summary().phase === 'stopped');
    checkCleanup(initFailure);

    const pending = begin('pending');
    await until(() => !!trace.rejectInit);
    pending.stop();
    await tick();
    assert.strictEqual(pending.summary().phase, 'stopping');
    assert.strictEqual(pending.start(), false);
    trace.rejectInit();
    await until(() => pending.summary().phase === 'stopped');
    checkCleanup(pending);

    const unknown = begin('cleanup-fails');
    await until(() => unknown.summary().phase === 'error');
    assert.strictEqual(unknown.summary().error, 'close');
    assert.strictEqual(unknown.start(), false, 'Unknown cleanup must block restart');
    checkCleanup(unknown);
    console.log('PASS: packaged runtime, init failure and pending-init Stop close once; failed cleanup blocks restart; passive API only');
})().catch((e) => { console.error(e); process.exitCode = 1; });
