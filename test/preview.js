'use strict';

// Run against an SDK-free stage, using the pinned toolkit's simulated HMI.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { packagedFeeds } = require('../apps/adas_debug/feeds');
const args = process.argv.slice(2);
if (args.length !== 3) throw new Error('Usage: node test/preview.js <staged-toolkit> <staged-app> <new-output-dir>');
const [toolkit, stage, out] = args.map((p) => path.resolve(p));
const sdk = path.join(stage, 'source', 'node_modules', 'oap-sdk');
const declared = packagedFeeds(JSON.parse(fs.readFileSync(path.join(stage, 'source', 'manifest.json'), 'utf8')));
const ids = new Set(declared.map((f) => f.id));
const groups = new Set(declared.map((f) => f.iface)).size;
assert(ids.has('acc') && ids.has('sign'), 'Preview fixtures require the ACC and sign declarations');
assert(!fs.existsSync(path.join(sdk, 'index.js')) && !fs.existsSync(path.join(sdk, 'package.json')), 'Use --preview-only');
fs.mkdirSync(out, 0o700);
const dataDir = path.join(stage, 'data');
fs.mkdirSync(dataDir, 0o700);
process.env.MGU_PANIC_DIR = out;
process.env.MGU_RENDERER = 'software';
const { headUnit } = require(path.join(toolkit, 'kit', 'tools', 'hu-stub'));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let texts = [], frame = null, fault = false;
const hu = headUnit(stage, {
    live: true, dataDir,
    log: { info() {}, warn() {}, debug() {}, error() { fault = true; console.error.apply(console, arguments); } },
    image: (name, cv) => { if (name === 'MAIN_GFX') frame = Buffer.isBuffer(cv) ? cv : cv.png(); },
});
const canvas = hu.ctx.canvas;
hu.ctx.canvas = (w, h) => {
    texts = [];
    const cv = canvas(w, h), text = cv.text;
    cv.text = function (value) { texts.push(value); return text.apply(this, arguments); };
    return cv;
};
const emit = new Map();
let opened = 0, closed = 0;
let focus = true, onFocus;
hu.ui.hasFocus = () => focus;
hu.ui.onFocus = (fn) => { onFocus = fn; };
hu.ctx.signals = {
    proxy(iface, instance) {
        assert(declared.some((f) => f.iface === iface));
        assert.strictEqual(instance, '1');
        opened++;
        return Promise.resolve({ iface, shutdown() { closed++; } });
    },
    on(handle, field, fn) {
        const feed = declared.find((f) => f.iface === handle.iface && f.name === field);
        assert(feed);
        if (feed.id === 'yaw') return Promise.reject(new Error('test notifier error'));
        emit.set(feed.id, fn);
        return Promise.resolve();
    },
};
async function expect(name, predicate) {
    for (let i = 0; i < 50 && !(frame && predicate()); i++) await wait(100);
    assert(frame && predicate(), 'Missing preview frame: ' + name);
    fs.writeFileSync(path.join(out, name + '.png'), frame);
}

(async () => {
    try {
        hu.start();
        await expect('idle', () => texts.some((s) => s.startsWith('Not started')) && texts.includes('Unseen'));
        assert.strictEqual(opened, 0);
        hu.ui.comp('BTN_START').emit('action');
        const other = ids.has('yaw') ? 'Setup failed' : 'Not packaged';
        await expect('awaiting', () => texts.includes('Awaiting first event') && texts.includes(other));
        emit.get('acc')({ noAccField: 1 });
        emit.get('acc')({ activeCruiseControl: 0, vin: 'SYNTHETIC_TEST_ID' });
        emit.get('sign')({ presentClassLimitSpeed: 10, unitOfMeasurementSpeedLimit: 0, presentWithdrawalLimitSpeed: 1 });
        if (ids.has('lateral')) emit.get('lateral')({ unknown: { keys: ['TEST'] } });
        await expect('received', () => texts.includes('Raw 0') && texts.includes('50 km/h sign') &&
            (!ids.has('lateral') || texts.includes('Receipt only')) && texts.includes('ACC display  1/2') && texts.includes(other));
        await wait(300);
        emit.get('acc')({ activeCruiseControl: { symbolACC: 'LDM_CAR_OFF', bars: 0, vin: 'SYNTHETIC_TEST_ID' } });
        await expect('acc-struct', () => texts.includes('Raw symbol LDM_CAR_OFF / bars 0'));
        hu.ui.home();
        await hu.ui.open('MAIN');
        await expect('stopped', () => texts.some((s) => s.startsWith('Stopped')) && texts.includes('Last: Raw symbol LDM_CAR_OFF / bars 0'));
        const log = fs.readFileSync(path.join(dataDir, 'adas-capture.json'), 'utf8');
        const records = JSON.parse(log).records;
        assert.strictEqual(records.find((r) => r.feed === 'acc').values.activeCruiseControl, 0);
        assert.deepStrictEqual(records.filter((r) => r.feed === 'acc')[1].values, { symbolACC: 'LDM_CAR_OFF', bars: 0 });
        if (ids.has('lateral')) assert.deepStrictEqual(records.find((r) => r.feed === 'lateral').values, {});
        assert(!log.includes('SYNTHETIC_TEST_ID'));
        assert.strictEqual(opened, groups);
        assert.strictEqual(closed, groups);
        hu.ui.comp('BTN_START').emit('action');
        await expect('restarted', () => texts.includes('Awaiting first event'));
        focus = false;
        onFocus('MAIN', false);
        emit.get('acc')({ activeCruiseControl: true });
        focus = true;
        await expect('focus-lost', () => texts.some((s) => s.startsWith('Stopped')) && texts.includes('ACC display  0/0'));
        assert.strictEqual(opened, 2 * groups);
        assert.strictEqual(closed, 2 * groups);
        assert.strictEqual(fault, false);
        console.log('PASS: SDK-free ID7 preview (mixed outcomes, ACC zero, signs, receipt only and teardown)');
    } finally {
        hu.ui.home();
        if (hu.panic) hu.panic.close();
    }
})().catch((e) => { console.error(e); process.exitCode = 1; });
