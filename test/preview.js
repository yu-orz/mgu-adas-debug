'use strict';

// Exercise the packaged app and Ui against a synthetic RHMI resource bundle.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const stage = path.resolve(process.argv[2] || 'dist/adas_debug');
const runtime = path.join(stage, 'source/javascript');
const kit = require(path.join(runtime, 'kit/mgu'));
const { FEEDS } = require(path.join(runtime, 'feeds'));
const { draw } = require(path.join(runtime, 'dashboard'));
const dataDir = path.join(stage, 'data');
const out = path.join(stage, 'preview');
assert(!fs.existsSync(path.join(stage, 'source/node_modules/oap-sdk')));
fs.mkdirSync(dataDir, 0o700);
fs.mkdirSync(out);
const description = fs.readFileSync(path.join(stage, 'rhmiData/uiDescription/uiDescription.json'), 'utf8');
const buttons = {};
for (const state of Object.values(JSON.parse(description).containers)) {
    for (const control of Object.values(state.components)) buttons[control.name] = new EventEmitter();
}
for (const name of ['BTN_START', 'BTN_STOP', 'MAIN_GFX', 'BTN_SETTINGS', 'BTN_SEND', 'BTN_GAP', 'BTN_ITEMS']) {
    assert(description.includes(name));
    buttons[name] = new EventEmitter();
}
const titles = [];
buttons.MAIN_TITLE = { setValue(row, key, value) { titles.push(value); } };
const images = [], models = [], held = new Set();
buttons.MAIN_GFX.setValue = (row, cell, file, type) => {
    assert.deepStrictEqual([row, cell, type], [0, 'Graphic', 'Asset']);
    assert(held.has(file));
    images.push(fs.readFileSync(file));
};
const bundle = {
    createResourceHandles([file]) { assert(!held.has(file)); held.add(file); },
    getResourceHandle(file) { return file; },
    destroyResourceHandles([file]) { assert(held.delete(file)); },
};
const log = { info() {}, debug() {}, warn: assert.fail, error: assert.fail };
const ui = new kit.Ui({ rhmiApplication: { getByName: name => buttons[name], getResourceBundle: () => bundle } }, log);
const emit = new Map();
let opened = 0, closed = 0;
const { loadConfig, samples } = require('./fixtures');
const signals = {
    loadConfig,
    async watch(proxy, name, fn) { await this.on(proxy, name, fn); },
    proxy(iface, instance) {
        assert.strictEqual(instance, '1');
        opened++;
        return Promise.resolve({ iface, shutdown() { closed++; } });
    },
    on(handle, field, fn) {
        const feed = FEEDS.find(f => f.iface === handle.iface && f.name === field);
        emit.set(feed.id, fn);
    },
};
const dashboard = require(path.join(runtime, 'dashboard'));
dashboard.draw = (cv, d) => {
    models.push(d);
    draw(cv, d);
};
async function expect(name, predicate) {
    for (let i = 0; i < 40; i++) {
        if (images.length && predicate(models[images.length - 1])) {
            fs.writeFileSync(path.join(out, name + '.png'), images[images.length - 1]);
            assert(held.size <= 2);
            return;
        }
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail('Missing frame ' + name);
}

(async () => {
    let app;
    const prefs = { clusterGap: 'hud', clusterItems: 'both' };
    const settings = { get: key => prefs[key] };
    let overlay;
    require(path.join(runtime, 'cluster')).createCluster = () => (distance, target, trip) => {
        overlay = target ? { distance, target, trip } : null;
    };
    kit.run = impl => { app = impl.start({ spec: kit.loadSpec(), ui, signals, dataDir, log, settings }); };
    require(path.join(runtime, 'app'));
    try {
        ui._setFocus('MAIN', false);
        await expect('idle', d => d.idle && !d.unavailable);
        buttons.BTN_START.emit('action');
        await new Promise(resolve => setImmediate(resolve));
        ui._setVisible('MAIN', true);
        assert.strictEqual(opened, 0);
        buttons.BTN_START.emit('action');
        await expect('awaiting', d => d.debug.includes('LCA 待機 0') && d.debug.includes('ACC 待機 0'));
        emit.get('acc')({ activeCruiseControl: { symbolACC: 1, bars: 3 }, vin: 'SYNTHETIC_TEST_ID' });
        emit.get('sign')({ presentClassLimitSpeed: 10, unitOfMeasurementSpeedLimit: 0, presentWithdrawalLimitSpeed: 1 });
        emit.get('gap')({ gapVehicleDrivingAhead: 29, statusMeasurementVehicleDrivingAhead: 1 });
        emit.get('front')({ frontVehicleGapX: 456 });
        emit.get('steering')(-36.5);
        emit.get('yaw')(7.8);
        for (const id of Object.keys(samples)) emit.get(id)(samples[id]);
        await expect('received', d => d.speed === 50 && d.state === 'オン' && d.level === 2 && d.assist && d.distance === 28.5);
        await new Promise(resolve => setTimeout(resolve, 280));
        assert.strictEqual(overlay.target, 'hud');
        assert.strictEqual(overlay.distance, 28.5);
        assert.strictEqual(overlay.trip.odo, 23817);
        assert.strictEqual(overlay.trip.start, '09:42');
        const { badge, placement } = require(path.join(runtime, 'cluster'));
        const trip = { odo: models[models.length - 1].odo, start: '09:15', duration: '00:27' };
        assert.strictEqual(trip.odo, 23817);
        for (const target of ['map', 'hud']) {
            const box = placement(target, 'map:1088x480,hud:480x240', true);
            const name = target === 'map' ? 'cluster' : target;
            fs.writeFileSync(path.join(out, name + '.png'), badge(28.5, box, trip).png());
        }
        assert(titles.includes('ADAS v0.8.1 RUNNING 22/22'));
        emit.get('front')({});
        emit.get('gap')(null);
        emit.get('acc')({ activeCruiseControl: { symbolACC: 'LDM_CAR_OFF', bars: 0 } });
        await expect('invalid', d => d.lead === '不明' && d.state === 'オフ');
        ui._setVisible('MAIN', false);
        ui._setVisible('MAIN', true);
        await expect('stopped', d => d.status === '停止済み' && d.speed === null && d.code === undefined);
        assert.strictEqual(overlay, null);
        const saved = fs.readFileSync(path.join(dataDir, 'adas-capture.json'), 'utf8');
        assert(!saved.includes('SYNTHETIC_TEST_ID'));
        assert.deepStrictEqual(JSON.parse(saved).records.find(r => r.feed === 'acc').values, { symbolACC: 1, bars: 3 });
        assert.strictEqual(closed, opened);
        buttons.BTN_START.emit('action');
        await expect('restart', d => d.debug.includes('ACC 待機 0'));
        await new Promise(resolve => setTimeout(resolve, 280));
        assert.strictEqual(overlay.trip.odo, undefined);
        assert.strictEqual(overlay.trip.start, '09:42');
        ui._setFocus('MAIN', false);
        emit.get('acc')({ activeCruiseControl: true });
        await expect('focus-lost', d => d.status === '停止済み' && d.debug.includes('ACC 停止 0'));
        assert.strictEqual(opened, 2 * new Set(FEEDS.map(f => f.iface)).size);
        assert.strictEqual(closed, opened);
        ui._setFocus('MAIN', true);
        signals.proxy = () => Promise.reject(new Error('Unavailable'));
        buttons.BTN_START.emit('action');
        await expect('failed', d => d.failed && d.debug.every(line => line.includes('失敗')));
        buttons.BTN_STOP.emit('action');
        await expect('after-failure', d => d.status === '停止済み');
        console.log('PASS: packaged ID7 dashboard, resources, log, visibility and focus');
    } finally { app.stop(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
