'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createCapture, PER_FEED, STALE_MS, RECORD_MS } = require('../apps/adas_debug/capture');
const { FEEDS, INSTANCE, packagedFeeds, sample, subscribeFeedGroup } = require('../apps/adas_debug/feeds');
const { createLog, appDataPermissions, NAME, TMP, MAX_BYTES } = require('../apps/adas_debug/local-log');
const spec = require('../apps/adas_debug/app.json');
const flush = () => new Promise((resolve) => setImmediate(resolve));
const { loadConfig, samples } = require('./fixtures');
const interfaces = new Set(FEEDS.map(f => f.iface)).size;
const byId = (id) => FEEDS.find((f) => f.id === id);
const good = {
    acc: { activeCruiseControl: 0 },
    sign: { presentClassLimitSpeed: 10, unitOfMeasurementSpeedLimit: 0, presentWithdrawalLimitSpeed: 1 },
    gap: { gapVehicleDrivingAhead: 10, statusMeasurementVehicleDrivingAhead: 1 },
    front: { frontVehicleGapX: 160, frontVehicleObjectID: 215 },
    steering: -30,
    yaw: { arbitraryMember: 500 },
    adv: {},
    lateral: {},
    lca: {},
    objects: [],
};

Object.assign(good, samples);

function testBoundary() {
    assert.deepStrictEqual(spec.mguHmi, ['ID7']);
    assert.strictEqual(spec.autostart, undefined);
    assert.strictEqual(spec.startWidget, undefined);
    const manifest = {};
    for (const f of FEEDS) {
        const entry = manifest[f.iface] || (manifest[f.iface] = { _instances: INSTANCE });
        if (f.event) (entry._broadcasts || (entry._broadcasts = [])).push(f.name);
        else entry[f.name] = 's';
    }
    const source = JSON.parse(JSON.stringify(spec.signals));
    Object.keys(source).forEach((iface) => delete source[iface]._optional);
    assert.deepStrictEqual(manifest, source);
    assert.deepStrictEqual(packagedFeeds({ proxies: {
        [byId('acc').iface]: { instances: '1', attributes: { functionalLibraryData: 's' } },
        [byId('gap').iface]: { instances: '1', attributes: { GapVehicleDrivingAhead: 'rs', DataFrontVehicle: 's' } },
    } }).map((feed) => feed.id), ['acc', 'front']);
    const info = { uid: 12201, gid: 12221, mode: 0o770, isDirectory: () => true };
    assert(appDataPermissions(info, 12221, 12221));
    assert(!appDataPermissions(info, 12222, 12222));
    assert(!appDataPermissions(Object.assign({}, info, { mode: 0o772 }), 12221, 12221));

    const acc = byId('acc');
    const big = 'x'.repeat(1024 * 1024);
    for (const value of [0, 1, 255, false, true]) assert.deepStrictEqual(sample(acc, { activeCruiseControl: value }), { activeCruiseControl: value });
    for (const value of [NaN, Infinity, -1, 256, 0.5, '0', big, {}, [], null, undefined]) {
        assert.strictEqual(sample(acc, { activeCruiseControl: value }), null);
    }
    assert.strictEqual(sample(acc, Object.create({ activeCruiseControl: 1 })), null);
    assert.deepStrictEqual(sample(acc, { activeCruiseControl: { symbolACC: 'LDM_CAR_OFF', bars: 4, ignored: big } }),
        { symbolACC: 'LDM_CAR_OFF', bars: 4 });
    assert.deepStrictEqual(sample(acc, { activeCruiseControl: { symbolACC: big }, accBarsHUD: 0 }), { bars: 0 });
    assert.strictEqual(sample(acc, { wrapper: { activeCruiseControl: { symbolACC: 1 } } }), null);
    let invoked = false;
    assert.strictEqual(sample(acc, { get activeCruiseControl() { invoked = true; return 0; } }), null);
    assert.strictEqual(invoked, false);
    assert.deepStrictEqual(sample(byId('front'), good.front), { frontVehicleGapX: 160 });
    assert.deepStrictEqual(sample(byId('steering'), good.steering), { raw: -30 });
    assert.deepStrictEqual(sample(byId('yaw'), good.yaw), {});
    assert.deepStrictEqual(sample(byId('objects'), { raw: big, coordinates: [1, 2], vin: 'SYNTHETIC_ID' }), {});
}

function rig(save, syncClock) {
    let tick = 0, eligible = true;
    const opens = [], closes = [], registrations = [], callbacks = new Map();
    const setup = new Map(), native = new Map(), closeFailure = new Set();
    const transport = {
        proxy(iface, instance) {
            assert.strictEqual(instance, '1');
            opens.push(iface);
            const proxy = { iface, shutdown() {
                closes.push(iface);
                if (closeFailure.has(iface)) throw new Error('sensitive detail');
            } };
            return setup.has(iface) ? setup.get(iface)(proxy) : Promise.resolve(proxy);
        },
        on(proxy, name, fn) {
            const f = FEEDS.find((feed) => feed.name === name && proxy.iface === feed.iface);
            assert(f);
            registrations.push(f.id);
            callbacks.set(f.id, fn);
            return native.has(f.id) ? native.get(f.id)() : Promise.resolve();
        },
        loadConfig,
        watch(proxy, name, fn) { return this.on(proxy, name, fn); },
        call() { throw new Error('no methods'); },
        set() { throw new Error('no setters'); },
    };
    const capture = createCapture((feeds, receive, status) => subscribeFeedGroup(transport, feeds, receive, status),
        () => eligible, save || (() => {}), () => tick, FEEDS, syncClock);
    return {
        capture, opens, closes, registrations, callbacks, setup, native, closeFailure,
        hide: () => { eligible = false; }, advance: (ms) => { tick += ms; },
        emit: (id, value) => callbacks.get(id)(value),
        row: (id) => capture.summary().feeds[FEEDS.indexOf(byId(id))],
    };
}

async function testMixedAndBounded(dir) {
    const save = createLog(dir, dir);
    const a = rig(save);
    a.setup.set(byId('yaw').iface, () => Promise.reject(new Error('missing config')));
    a.native.set('front', () => Promise.reject(new Error('notifier not available')));
    assert.strictEqual(a.capture.summary().phase, 'idle');
    assert(a.capture.start());
    assert.strictEqual(a.capture.start(), false);
    await flush();
    assert.strictEqual(a.opens.length, interfaces);
    assert.strictEqual(a.opens.filter((iface) => iface === byId('gap').iface).length, 1);
    assert.strictEqual(a.row('yaw').health, 'failed');
    assert.strictEqual(a.row('front').health, 'failed');
    assert.strictEqual(a.row('gap').health, 'awaiting');
    assert.strictEqual(a.row('acc').latest, null);
    a.emit('acc', { private: 'bad' });
    assert.strictEqual(a.row('acc').seen, 1);
    assert.strictEqual(a.row('acc').usable, 0);
    a.emit('acc', good.acc);
    assert.deepStrictEqual(a.row('acc').latest, { activeCruiseControl: 0 });
    a.advance(STALE_MS);
    assert.strictEqual(a.row('acc').stale, true);
    a.emit('acc', 'bad');
    assert.strictEqual(a.row('acc').latest, null);
    a.emit('front', good.front);
    assert.strictEqual(a.row('front').seen, 0);
    a.emit('acc', good.acc);
    assert.strictEqual(a.row('acc').stale, false);
    const activeFeeds = FEEDS.filter((f) => f.id !== 'yaw' && f.id !== 'front');
    const payload = { presentClassLimitSpeed: 10, unitOfMeasurementSpeedLimit: 0, presentWithdrawalLimitSpeed: 1,
        vin: 'TEST_ID', gps: 'TEST_LOCATION', buffer: 'x'.repeat(1024 * 1024) };
    payload.circular = payload;
    for (let i = 0; i < PER_FEED + 10; i++) {
        a.advance(RECORD_MS);
        for (let j = 0; j < 250; j++) {
            for (const f of activeFeeds) a.emit(f.id, f.id === 'sign' ? payload : good[f.id]);
        }
    }
    assert.strictEqual(a.row('sign').retained, PER_FEED);
    assert.strictEqual(a.row('sign').usable, (PER_FEED + 10) * 250);
    const file = path.join(dir, NAME);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).records, []);
    a.hide();
    a.emit('acc', { activeCruiseControl: 99 });
    await flush();
    assert.strictEqual(a.capture.summary().phase, 'stopped');
    assert.strictEqual(a.closes.length, interfaces - 1);
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    assert(Buffer.byteLength(raw, 'utf8') <= MAX_BYTES && !raw.includes('TEST_'));
    assert.strictEqual(data.schema, 2);
    assert.strictEqual(data.sources.length, FEEDS.length);
    assert.strictEqual(data.sources.find(s => s.id === 'yaw').received, false);
    assert.strictEqual(data.sources.find(s => s.id === 'yaw').health, 'failed');
    assert.strictEqual(data.sources.find(s => s.id === 'brake').raw.dummy2, 7);
    assert.strictEqual(data.records.length, activeFeeds.length * PER_FEED);
    for (const f of activeFeeds) assert.strictEqual(data.records.filter((r) => r.feed === f.id).length, PER_FEED);
    for (const r of data.records) {
        assert.deepStrictEqual(Object.keys(r), ['feed', 'receivedAtMs', 'raw', 'values']);
        assert(Number.isSafeInteger(r.receivedAtMs) && r.receivedAtMs > 0);
        assert(!JSON.stringify(r.values).includes('objectID'));
    }
    assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    assert.strictEqual(fs.existsSync(path.join(dir, TMP)), false);
    const last = a.row('acc').latest;
    a.emit('acc', { activeCruiseControl: 42 });
    assert.deepStrictEqual(a.row('acc').latest, last);
    const missing = rig(createLog(dir, path.join(dir, 'not-our-data')));
    assert.strictEqual(missing.capture.start(), false);
    assert.strictEqual(missing.capture.summary().error, 'log');
    fs.writeFileSync(path.join(dir, TMP), 'interrupted write', { mode: 0o600, flag: 'wx' });
    const occupied = rig(save);
    assert.strictEqual(occupied.capture.start(), false);
    assert.strictEqual(occupied.capture.summary().error, 'log');
    assert.strictEqual(occupied.opens.length, 0);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), raw);
    const tmp = path.join(dir, TMP);
    const old = new Date(Date.now() - 60000);
    fs.utimesSync(tmp, old, old);
    save([]);
    assert.strictEqual(fs.existsSync(tmp), false);
    save(Array.from({ length: 200 }, (_, i) => ({ feed: 'objects', receivedAtMs: i, values: { test: Array(250).fill(1) } })));
    const bounded = JSON.parse(fs.readFileSync(file, 'utf8')).records;
    assert(fs.statSync(file).size <= MAX_BYTES && bounded.length < 200);
    assert.strictEqual(bounded[bounded.length - 1].receivedAtMs, 199);
    save([]);
    fs.symlinkSync(file, tmp);
    assert.throws(() => save([]));
    assert(fs.lstatSync(tmp).isSymbolicLink());
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).records, []);
}

async function testLifecycle() {
    const near = rig();
    near.capture.start();
    near.capture.stop();
    await flush();
    assert.strictEqual(near.opens.length, 0);
    const late = rig();
    let release, subscribe;
    late.setup.set(byId('sign').iface, (p) => new Promise((resolve) => { release = () => resolve(p); }));
    late.native.set('gap', () => new Promise((resolve) => { subscribe = resolve; }));
    late.capture.start();
    await flush();
    late.capture.stop();
    late.emit('gap', good.gap);
    assert.strictEqual(late.row('gap').seen, 0);
    assert.strictEqual(late.capture.start(), false);
    release();
    subscribe();
    await flush();
    assert(!late.registrations.includes('sign'));
    assert.strictEqual(late.closes.length, interfaces);
    assert.strictEqual(late.capture.summary().phase, 'stopped');
    assert(late.capture.start());
    const old = late.callbacks.get('acc');
    old(good.acc);
    assert.strictEqual(late.row('acc').seen, 0);
    late.capture.stop();
    await flush();

    const malformed = rig();
    malformed.setup.set(byId('acc').iface, () => ({}));
    malformed.capture.start();
    await flush();
    assert.strictEqual(malformed.capture.summary().error, 'close');
    assert.strictEqual(malformed.capture.start(), false);
    assert.strictEqual(malformed.closes.length, interfaces - 1);

    const pending = rig();
    pending.setup.set(byId('acc').iface, () => new Promise((resolve) => { release = resolve; }));
    pending.capture.start();
    await flush();
    pending.capture.stop();
    release(null);
    await flush();
    assert.strictEqual(pending.capture.summary().error, 'close');
    assert.strictEqual(pending.capture.start(), false);

    const broken = rig((rows) => { if (rows.length) throw new Error('disk full'); });
    broken.closeFailure.add(byId('steering').iface);
    broken.capture.start();
    await flush();
    broken.emit('acc', good.acc);
    broken.capture.stop();
    await flush();
    assert.strictEqual(broken.capture.summary().error, 'close');
    assert.strictEqual(broken.closes.length, interfaces);
    assert.strictEqual(broken.capture.start(), false);
}

async function testDashboard() {
    const { interpret } = require('../apps/adas_debug/dashboard');
    const a = rig();
    const view = () => interpret(a.capture.summary());
    assert.strictEqual(view().lead, '不明');
    a.capture.start();
    await flush();
    a.emit('acc', { activeCruiseControl: true, accBarsHUD: 3 });
    assert.strictEqual(view().bars, 3);
    assert.strictEqual(view().state, 'オン');
    a.emit('acc', { activeCruiseControl: { symbolACC: 'LDM_CAR_OFF', bars: 0 } });
    assert.strictEqual(view().state, 'オフ');
    assert.strictEqual(view().bars, 0);
    a.emit('acc', { activeCruiseControl: 255 });
    assert.strictEqual(view().state, '不明');
    assert.strictEqual(view().bars, undefined);
    for (const unit of [0, 1]) {
        a.emit('sign', Object.assign({}, good.sign, { unitOfMeasurementSpeedLimit: unit }));
        assert.strictEqual(view().speed, 50);
        assert.strictEqual(view().unit, unit);
    }
    for (const overrides of [
        { presentClassLimitSpeed: 29 }, { presentClassLimitSpeed: 0 }, { presentWithdrawalLimitSpeed: 2 },
        { unitOfMeasurementSpeedLimit: 3 }, { presentWithdrawalLimitSpeed: undefined },
    ]) {
        a.emit('sign', Object.assign({}, good.sign, overrides));
        assert.strictEqual(view().speed, null);
    }
    a.emit('front', { frontVehicleGapX: 65535 });
    assert.strictEqual(view().lead, '不明');
    a.emit('gap', { gapVehicleDrivingAhead: 0 });
    assert.strictEqual(view().lead, 'なし');
    a.emit('front', good.front);
    assert.strictEqual(view().lead, 'あり');
    assert.strictEqual(view().distance, 10);
    a.emit('gap', good.gap);
    assert.strictEqual(view().distance, 10);
    a.emit('front', {});
    assert.strictEqual(view().distance, 10);
    a.emit('front', good.front);
    a.emit('steering', -35.7);
    a.emit('yaw', 1.3);
    a.emit('sign', good.sign);
    a.advance(STALE_MS - 1);
    assert.strictEqual(view().steering, -35.7);
    assert.strictEqual(view().yaw, 1.3);
    a.emit('gap', good.gap);
    a.advance(1);
    assert.strictEqual(view().distance, 10);
    for (const key of ['x', 'steering', 'yaw', 'code', 'cls']) assert.strictEqual(view()[key], undefined);
    assert.strictEqual(view().speed, null);
    a.advance(STALE_MS);
    assert.strictEqual(view().lead, '不明');
    assert.strictEqual(view().distance, null);
    a.emit('front', good.front);
    assert.strictEqual(view().lead, 'あり');
    a.capture.stop();
    assert.strictEqual(view().distance, null);
    await flush();
}

async function testTrip() {
    const { createTrip } = require('../apps/adas_debug/trip');
    const { interpret } = require('../apps/adas_debug/dashboard');
    const trip = createTrip(new Date(2027, 0, 1, 7, 8));
    let sources;
    const a = rig((records, state) => { sources = state; }, s => trip.sync(s, 125));
    const odo = () => interpret(a.capture.summary()).odo;
    a.capture.start();
    await flush();
    assert.strictEqual(sources.find(s => s.id === 'odo').received, false);
    for (const patch of [{ displayHour: 24 }, { displayMinute: 60 }, { displaySecond: 60 },
        { statusDisplayClockTimeDate: 15 }, { displayDateYear: 0, displayDateMonth: 0, displayDateDay: 0 }]) {
        a.emit('clock', Object.assign({}, samples.clock, patch));
    }
    assert.deepStrictEqual(trip.read(odo(), 59), { odo: undefined, start: '07:08', duration: '00:00' });
    a.emit('clock', { displayHour: 0, displayMinute: 1, displaySecond: 4, vin: 'PRIVATE' });
    a.emit('clock', samples.clock);
    assert.strictEqual(trip.read(odo(), 125).start, '23:58');
    a.emit('odo', samples.odo);
    a.advance(600000);
    assert.deepStrictEqual(trip.read(odo(), 90060), { odo: 23817, start: '23:58', duration: '25:01' });
    a.emit('odo', { mileageKilometre: 0 });
    assert.strictEqual(odo(), 0);
    for (const value of [-1, 1.5, '42', 16777215]) {
        a.emit('odo', { mileageKilometre: value, vin: 'PRIVATE' });
        assert.strictEqual(odo(), undefined);
    }
    a.capture.stop();
    await flush();
    const source = id => sources.find(s => s.id === id);
    assert.strictEqual(source('odo').received, true);
    assert.deepStrictEqual(source('odo').raw, { mileageKilometre: 16777215 });
    assert.deepStrictEqual(source('clock').raw, samples.clock);
    assert.strictEqual(source('clock').usable, 2);
    assert(!JSON.stringify(sources).includes('PRIVATE'));
}

async function testAssistance() {
    const { interpret } = require('../apps/adas_debug/dashboard');
    const { brakeDecoder } = require('../apps/adas_debug/decode');
    assert.throws(() => brakeDecoder(byId('stage'), { fields: {} }));
    const a = rig();
    const view = () => interpret(a.capture.summary());
    a.capture.start();
    await flush();
    for (const key of Object.keys(samples)) a.emit(key, samples[key]);
    const d = view();
    assert.strictEqual(d.level, 2);
    assert.strictEqual(d.velocity, 2624);
    assert.strictEqual(d.set, 50);
    assert.strictEqual(d.direction, 2);
    assert.strictEqual(d.lanes.Left.p, 0.95);
    assert.strictEqual(d.lines.left.y, -1.95);
    assert.strictEqual(d.objects.right.x, 840);
    assert.strictEqual(d.objects.count, 3);
    assert.strictEqual(d.light, 12);
    assert.deepStrictEqual(d.signs, ['DS_CHILDREN']);
    assert.strictEqual(d.lamp.quality, 90);
    assert.strictEqual(d.kind, 1);
    assert(d.assist);
    a.emit('dds2', {});
    assert.strictEqual(view().set, 49);
    a.emit('acc', { cruiseCtrlSpeedHUD: 60 });
    assert.strictEqual(view().set, 60);
    a.emit('gap', good.gap);
    for (const invalid of [{ frontVehicleGapX: 4090 }, { frontVehicleGapX: 100, frontVehicleObjectID: 250 },
        { frontVehicleGapX: 100, qualifierEventDataFunctionFrontVehicle: 2 }]) {
        a.emit('front', invalid);
        assert.strictEqual(view().distance, 10);
    }
    a.emit('gap', { gapVehicleDrivingAhead: 23, statusMeasurementVehicleDrivingAhead: 5 });
    assert.strictEqual(view().distance, null);
    a.emit('front', { frontVehicleGapX: 408 });
    assert.strictEqual(view().distance, 25.5);
    a.emit('light', { dispForesightEvent: 'AMPEL_GRUEN' });
    assert.strictEqual(view().light, 15);
    a.emit('brake', { dummy2: 2 });
    assert.strictEqual(view().level, 0);
    a.emit('brake', { dummy2: 'BLS_MINUS_BETAETIGUNG' });
    assert.strictEqual(view().level, -1);
    for (const [raw, expected] of [[16, -1], [18, -1], [32, -1], [17, 1], [27, 2], [31, 3]]) {
        a.emit('stage', { statusBrakingDriver: raw });
        assert.strictEqual(view().level, expected);
    }
    a.advance(500);
    assert.strictEqual(view().level, -1);
    a.advance(500);
    assert.strictEqual(view().level, null);
    assert.deepStrictEqual(view().objects, {});
    assert.deepStrictEqual(view().lines, {});
    assert.strictEqual(view().direction, undefined);
    assert.strictEqual(view().distance, null);
    a.advance(500);
    assert(!view().assist);
    assert.strictEqual(view().signs, undefined);
    assert.strictEqual(view().velocity, undefined);
    a.emit('lines', { nested: samples.lines });
    assert.strictEqual(view().lines.right.y, 1.55);
    a.emit('lines', Object.assign({}, samples.lines, { eventDataQualifier: 255 }));
    assert.deepStrictEqual(view().lines, {});
    let invoked = false;
    const invalid = { get objectPosition() { invoked = true; return {}; } };
    invalid.self = invalid;
    a.emit('objects', invalid);
    assert.deepStrictEqual(view().objects, {});
    assert(!invoked);
    a.capture.stop();
    await flush();
}

async function testBatch() {
    const batches = [];
    const a = rig((records) => batches.push(records.slice()));
    a.capture.start();
    await flush();
    a.emit('acc', { activeCruiseControl: false });
    a.emit('acc', { activeCruiseControl: true });
    assert.strictEqual(a.row('acc').latest.activeCruiseControl, true);
    assert.strictEqual(batches.length, 1);
    await new Promise((resolve) => setTimeout(resolve, 2200));
    assert.strictEqual(batches.length, 2);
    assert.deepStrictEqual(batches[1].map((r) => r.values), [{ activeCruiseControl: false }]);
    a.capture.stop();
    await flush();
    assert.strictEqual(batches.length, 2);
}

(async () => {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(require('os').tmpdir()), 'adas-log-test.'));
    try {
        testBoundary();
        await testDashboard();
        await testTrip();
        await testAssistance();
        await testMixedAndBounded(dir);
        await testLifecycle();
        await testBatch();
        console.log('PASS: 22 notifier declarations, mixed outcomes, stale, bounded intake, redaction and teardown');
    } finally {
        for (const file of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, file));
        fs.rmdirSync(dir);
    }
})().catch((e) => { console.error(e); process.exitCode = 1; });
