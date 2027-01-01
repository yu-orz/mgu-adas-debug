'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const https = require('https');
const { endpoint, postJson, wireSettings, gapTarget, clusterItems } = require('../apps/adas_debug/settings');
const { createCluster, badge } = require('../apps/adas_debug/cluster');
const { createCapture } = require('../apps/adas_debug/capture');
const { FEEDS, subscribeFeedGroup } = require('../apps/adas_debug/feeds');
const { rawSample } = require('../apps/adas_debug/diagnostics');

async function diagnostics() {
    const feeds = FEEDS.filter(f => ['brake', 'stage', 'front'].includes(f.id));
    const callbacks = {};
    const signals = {
        proxy: async () => ({ shutdown() {} }),
        loadConfig: () => ({ fields: {} }),
        async watch(proxy, name, receive, lost) { callbacks[name] = { receive, lost }; },
        async on() {},
    };
    let records, sources;
    const capture = createCapture((...args) => subscribeFeedGroup(signals, ...args),
        () => true, (rows, status) => { records = rows; sources = status; }, () => 1, feeds);
    capture.start();
    await new Promise(resolve => setImmediate(resolve));
    callbacks.StabilizationManagement.lost();
    callbacks.InformationVehicleDrive.receive({ dummy2: { value: 245 }, vin: 'private' });
    callbacks.InformationVehicleDrive.receive({ dummy2: 7 });
    capture.stop();
    const row = id => sources.find(f => f.id === id);
    assert(row('brake').schemaMismatch && row('brake').received && row('brake').receivedAtMs > 0);
    assert.strictEqual(row('brake').usable, 0);
    assert.strictEqual(row('stage').received, false);
    assert(row('stage').lostAtMs > 0);
    assert.strictEqual(row('front').health, 'awaiting');
    assert.strictEqual(row('front').receivedAtMs, null);
    assert.strictEqual(row('acc').health, 'omitted');
    assert.deepStrictEqual(records.map(r => r.raw), [{ dummy2: 245 }, { dummy2: 7 }]);
    const obj = { objectPosition: { x: -1, y: 12 }, objectID: 99, gps: 23, vin: 'private' };
    obj.self = obj;
    assert.deepStrictEqual(rawSample({ id: 'objects' }, obj), { 'objectPosition.x': -1, 'objectPosition.y': 12 });
    assert.deepStrictEqual(rawSample({ id: 'lateral' }, { lsaState: 'FOLLOW_PRIVATE' }), {});
}

async function upload() {
    for (const url of ['', 'http://a', 'https://u:p@a', 'https://a/?q=1', 'https://a/#x', 'https://a:65536'])
        assert.strictEqual(endpoint(url), null);
    const actions = {}, messages = {};
    const ui = {
        onClick(name, fn) { actions[name] = fn; },
        text(name, value) { messages[name] = value; },
    };
    let url = '', calls = 0, status = 302;
    const body = '{"schema":2}';
    const original = https.request;
    https.request = (opts, cb) => {
        calls++;
        assert.strictEqual(opts.hostname, 'logs.example.invalid');
        assert.strictEqual(opts.port, '8443');
        assert.strictEqual(opts.path, '/adas');
        assert.strictEqual(opts.method, 'POST');
        assert(opts.rejectUnauthorized);
        assert.strictEqual(opts.headers['Content-Type'], 'application/json');
        const req = new EventEmitter();
        req.end = data => {
            assert.strictEqual(data, body);
            setImmediate(() => status ? cb({ statusCode: status, destroy() {} }) : req.emit('error', Error('private')));
        };
        return req;
    };
    try {
        wireSettings({ ui, settings: { get: () => url } }, () => {}, () => body);
        await actions.BTN_SEND();
        assert(messages.RESULT.includes('保存済み'));
        assert.strictEqual(calls, 0);
        url = 'https://logs.example.invalid:8443/adas';
        await Promise.all([actions.BTN_SEND(), actions.BTN_SEND()]);
        assert.strictEqual(calls, 1);
        assert(messages.RESULT.includes('失敗'));
        status = 0;
        await actions.BTN_SEND();
        assert(messages.RESULT.includes('失敗') && !messages.RESULT.includes('private'));
        status = 204;
        await actions.BTN_SEND();
        assert.strictEqual(messages.RESULT, '送信完了');
        assert.strictEqual(calls, 3);
    } finally { https.request = original; }
}

async function jsonRequests() {
    const original = https.request;
    const url = endpoint('https://logs.example.invalid/pair/start');
    const body = { app: 'adas' };
    let status = 200, response = '{"message":"成功"}', destroyed;
    https.request = (opts, cb) => {
        assert.strictEqual(opts.hostname, url.hostname);
        assert.strictEqual(opts.path, url.pathname);
        assert.strictEqual(opts.method, 'POST');
        assert.strictEqual(opts.rejectUnauthorized, true);
        assert.strictEqual(opts.headers['Content-Type'], 'application/json');
        assert.strictEqual(opts.headers['Content-Length'], Buffer.byteLength(JSON.stringify(body)));
        const req = new EventEmitter();
        req.end = data => {
            assert.strictEqual(data, JSON.stringify(body));
            const res = new EventEmitter();
            res.statusCode = status;
            res.destroy = () => { destroyed = true; };
            destroyed = false;
            cb(res);
            if (!response) return res.emit('aborted');
            const bytes = Buffer.from(response);
            if (!destroyed) res.emit('data', bytes.slice(0, 14));
            if (!destroyed) res.emit('data', bytes.slice(14));
            if (!destroyed) res.emit('end');
        };
        return req;
    };
    try {
        assert.deepStrictEqual(await postJson(url, body), { message: '成功' });
        status = 302;
        assert.strictEqual(await postJson(url, body), null);
        status = 200;
        response = '{';
        assert.strictEqual(await postJson(url, body), null);
        response = JSON.stringify('あ'.repeat(6000));
        assert.strictEqual(await postJson(url, body), null);
        assert(destroyed);
        response = null;
        const error = await postJson(url, body).catch(e => e);
        assert.strictEqual(error.message, 'network');
    } finally { https.request = original; }
}

async function pairing() {
    const host = 'mgu-debug.p-yamasoft.jp';
    const base = 'https://' + host;
    const start = { ok: true, pairing_id: 'dummy-pair-id', code: '012345', expires_in: 10 };
    const approved = { ok: true, status: 'approved', ingest_url: base + '/ingest/adas/DUMMY_TOKEN' };
    const pending = { ok: true, status: 'pending' };
    const actions = {}, messages = {}, writes = [], calls = [];
    let time = 0, replies = [], sends = 0, saved = 'https://logs.example.invalid/old';
    const ui = {
        open(name) { assert.strictEqual(name, 'EDITOR'); },
        onClick(name, fn) { actions[name] = fn; },
        text(name, value) { messages[name] = value; },
    };
    const settings = {
        get() { return saved; },
        set(key, value, by) { writes.push([key, value, by]); saved = value; },
    };
    wireSettings({ ui, settings }, () => {}, () => '{}', async () => { sends++; }, {
        now: () => time,
        async delay(ms) { time += ms; },
        async postJson(url, body) {
            calls.push([time, url.href, body, messages.RESULT]);
            const reply = replies.shift();
            if (reply instanceof Error) throw reply;
            return reply;
        },
    });
    for (const invalid of [null, Error('offline'), { code: '12345' }, { code: 123456 },
        { pairing_id: '' }, { pairing_id: 'x'.repeat(129) }, { ok: 1 }]) {
        replies = [invalid && !(invalid instanceof Error) ? Object.assign({}, start, invalid) : invalid];
        calls.length = 0;
        await actions.BTN_PAIR();
        assert.strictEqual(calls.length, 1);
        assert(messages.RESULT.includes('失敗') && messages.RESULT.includes('もう一度'));
    }
    for (const reply of [null, { ok: true, status: 'expired' }, Object.assign({}, approved, { ok: false }),
        Object.assign({}, approved, { ingest_url: 'https://other.invalid/ingest/adas/DUMMY_TOKEN' }),
        Object.assign({}, approved, { ingest_url: base + '/ingest/other/DUMMY_TOKEN' }),
        Object.assign({}, approved, { ingest_url: base + '/ingest/adas/../other/DUMMY_TOKEN' })]) {
        replies = [start, reply];
        calls.length = 0;
        await actions.BTN_PAIR();
        assert.strictEqual(calls.length, 2);
        assert(messages.RESULT.includes('失敗'));
    }
    for (const seconds of [0, 7, 600, 'invalid', undefined]) {
        time = 0;
        replies = [Object.assign({}, start, { expires_in: seconds })].concat(Array(100).fill(Error('offline')));
        await actions.BTN_PAIR();
        assert.strictEqual(time, seconds === 0 ? 1000 : seconds === 7 ? 7000 : 300000);
        assert(messages.RESULT.includes('期限切れ'));
    }
    assert.deepStrictEqual(writes, []);
    assert.strictEqual(saved, 'https://logs.example.invalid/old');
    await actions.BTN_URL();
    assert.strictEqual(messages.DRAFT, saved);

    calls.length = 0;
    time = 0;
    replies = [start, pending, Error('offline'), approved];
    await Promise.all([actions.BTN_PAIR(), actions.BTN_PAIR(), actions.BTN_SEND()]);
    const prompt = 'スマホで mgu-debug.p-yamasoft.jp/pair を開き、コード 012345 を入力してください';
    assert.deepStrictEqual(calls, [
        [0, base + '/pair/start', { app: 'adas' }, 'ペアリング開始中…'],
        [3000, base + '/pair/poll', { pairing_id: start.pairing_id }, prompt],
        [6000, base + '/pair/poll', { pairing_id: start.pairing_id }, prompt],
        [9000, base + '/pair/poll', { pairing_id: start.pairing_id }, prompt],
    ]);
    assert.deepStrictEqual(writes, [['uploadUrl', approved.ingest_url, 'user']]);
    assert.strictEqual(messages.RESULT, 'ペアリング完了');
    assert.strictEqual(messages.DESTINATION, '設定済み（' + host + '）');
    await actions.BTN_URL();
    assert.strictEqual(messages.DRAFT, 'https://');
    assert.strictEqual(sends, 0);
    await actions.BTN_SEND();
    assert.strictEqual(sends, 1);
}

function cluster() {
    assert.strictEqual(gapTarget(true), 'map');
    assert.strictEqual(gapTarget('map'), 'map');
    assert.strictEqual(gapTarget('hud'), 'hud');
    for (const value of [false, undefined, null, 'off', 'panel', 'true', 1, ['map'], {}])
        assert.strictEqual(gapTarget(value), 'off');

    for (const value of [undefined, true, ['trip'], 'invalid']) assert.strictEqual(clusterItems(value), 'gap');
    const sockets = [];
    const update = createCluster(() => {
        const s = Object.assign(new EventEmitter(), {
            frames: [],
            setTimeout(ms) { this.timeout = ms; },
            destroy() { this.closed = true; this.emit('close'); },
            write(buf) {
                assert.strictEqual(buf.readUInt32LE(0), buf.length - 4);
                this.frames.push(buf[4] === 74 ? JSON.parse(buf.toString('utf8', 5)) : buf);
                return buf.length < 16384;
            },
        });
        sockets.push(s);
        return s;
    });
    function hello(target, targets, trip) {
        const count = sockets.length;
        update(28.5, target, trip);
        assert.strictEqual(sockets.length, count + 1);
        const s = sockets[count];
        assert.strictEqual(s.frames[0].op, 'hello');
        const packet = Buffer.from('0000J' + JSON.stringify({ ev: 'hello', backend: 'id7', proto: 1, targets }));
        packet.writeUInt32LE(packet.length - 4, 0);
        s.emit('data', packet.slice(0, 3));
        s.emit('data', packet.slice(3));
        return s;
    }
    function check(s, target) {
        const layer = s.frames[1];
        assert.strictEqual(s.timeout, 0);
        assert.deepStrictEqual([layer.target, layer.class, layer.contend, layer.exclusive, layer.guide_hold, layer.yield],
            [target, 'overlay', 0, 0, 0, 1]);
        update(28.5, target);
        assert.strictEqual(s.frames[2][4], 70);
        assert.strictEqual(s.frames[2].length, 19 + layer.w * layer.h * 4);
        assert(!s.closed);
        s.emit('drain');
        update(28.54, target);
        assert.strictEqual(s.frames.length, 3);
        update(28.6, target);
        assert.strictEqual(s.frames.length, 4);
        assert(!s.frames[2].slice(19).equals(s.frames[3].slice(19)));
        return layer;
    }
    update(null, 'map');
    update(28.5, 'off');
    assert.strictEqual(sockets.length, 0);
    const targets = 'map:1088x480,panel:1920x720';
    let previous = hello('map', targets);
    const map = check(previous, 'map');
    assert.deepStrictEqual([map.x, map.y, map.w, map.h], [256, 374, 84, 26]);
    assert(previous.frames[2].slice(19).equals(badge(28.5).pixels()));
    update(28.5, 'map');
    for (const [w, h] of [[800, 480], [480, 240], [123, 37]]) {
        const s = hello('hud', targets + ',hud:' + w + 'x' + h);
        assert(previous.closed);
        const layer = check(s, 'hud');
        assert(layer.x >= 0 && layer.y >= 0 && layer.x + layer.w <= w && layer.y + layer.h <= h);
        assert.deepStrictEqual([layer.w, layer.h], [120, 36]);
        s.emit('drain');
        update(28.5, 'hud');
        if (w !== 123) {
            update(null, 'hud');
            assert(s.closed);
        }
        previous = s;
    }
    const trip = { odo: 23817, start: '09:15', duration: '00:27' };
    for (const target of ['hud', 'map']) {
        const s = hello(target, targets + ',hud:480x240', trip);
        const layer = s.frames[1];
        assert.deepStrictEqual([layer.target, layer.exclusive, layer.contend, layer.yield], [target, 0, 0, 1]);
        assert.deepStrictEqual([layer.w, layer.h], target === 'hud' ? [280, 70] : [204, 52]);
        update(28.5, target, trip);
        s.emit('drain');
        update(null, target, trip);
        assert(!s.closed);
        assert(s.frames[3].slice(19).equals(badge(null, layer, trip).pixels()));
        assert(!s.frames[3].equals(s.frames[2]));
        s.emit('drain');
        update(null, target, trip);
        assert.strictEqual(s.frames.length, 4);
        update(null, target, Object.assign({}, trip, { duration: '00:28' }));
        assert.strictEqual(s.frames.length, 5);
        update(null);
        assert(s.closed);
    }
    assert(hello('hud', 'hud:240x120', trip).closed);
    const again = hello('map', targets);
    assert(previous.closed);
    check(again, 'map');
    update(28.6, 'off');
    assert(again.closed);
    for (const bad of [targets, 'hud:800x', 'hud:0x240', 'hud:80x20', null]) {
        const s = hello('hud', bad);
        update(28.5, 'hud');
        assert(s.closed);
        assert.strictEqual(s.frames.length, 1);
        update(null);
    }
    createCluster(() => { throw Error('missing'); })(12, 'map');
    hello('map', targets).emit('error', Error('missing'));
}

(async () => {
    await diagnostics();
    await upload();
    await jsonRequests();
    await pairing();
    cluster();
    console.log('PASS: raw diagnostics, HTTPS opt-in, pairing and retry, gap migration, map/HUD frames and disconnect');
})().catch(e => { console.error(e); process.exitCode = 1; });
