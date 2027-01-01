'use strict';

// Run the Store package via Node's package.json lookup and the real kit.run.
// Substitute the vehicle SDK, including an entry during OnlineApp.start().
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const [stage, scenario] = process.argv.slice(2);
const source = path.join(stage, 'source');
const data = path.join(stage, 'data');
const rhmi = path.join(stage, 'rhmiData');
const uuid = require(path.join(rhmi, 'application.json')).application.entryPoints[0].uuid;
const states = require(path.join(rhmi, 'uiDescriptions/ID7/uiDescription.json')).containers;
const controls = {};
for (const state of Object.values(states)) {
    controls[state.name] = new EventEmitter();
    for (const c of Object.values(state.components)) {
        controls[c.name] = new EventEmitter();
        controls[c.name].setValue = (row, key, value) => { controls[c.name][key] = value; };
    }
}
const frames = [], titles = [], handles = new Set();

const version = require(path.join(source, 'package.json')).version;
let updates = 0;
controls.MAIN.updateResources = async () => {
    assert(initialized && updates === opened);
    updates++;
};
let rejectGraphic = scenario === 'graphic';
let opened = 0, mapped, initialized = false;
const bundle = {
    createResourceHandles([file]) {
        if (scenario === 'handle') throw new Error('handle unavailable');
        handles.add(file);
    },
    destroyResourceHandles([file]) { handles.delete(file); },
    getResourceHandle(file) { return file; },
};
controls.MAIN_GFX.setValue = (row, key, file, type) => {
    if (rejectGraphic) throw new Error('Graphic unavailable');
    assert(handles.has(file));
    assert.deepStrictEqual([row, key, type], [0, 'Graphic', 'Asset']);
    const png = fs.readFileSync(file);
    assert.strictEqual(png.toString('hex', 0, 8), '89504e470d0a1a0a');
    frames.push({ png, opened });
};
controls.MAIN_TITLE.setValue = (row, key, value) => titles.push(value);
class OnlineApp extends EventEmitter {
    async start() {
        this.rhmiApplication = Object.assign(new EventEmitter(), {
            getByName: name => controls[name],
            async openState(name) { controls[name].emit('visible', { visible: true }); },
            async closeState(name) { controls[name].emit('visible', { visible: false }); },
            getResourceBundle: () => bundle,
            async mapEntryState(id, screen) { assert.strictEqual(screen, controls.MAIN); mapped = id; },
            async openEntryState(id) { assert.strictEqual(id, mapped); assert.strictEqual(updates, opened + 1); opened++; },
        });
        this.emit('entryPointExecute', uuid, 'ENTRY_POINT', 'ADAS');
    }
    registerActive() {}
    initialized() { initialized = true; }
}
const load = Module._load;
Module._load = function (name) {
    if (name === 'oap-sdk') return { OnlineApp, logging: { getSDKLogger: () => null } };
    return load.apply(this, arguments);
};

async function waitFor(test) {
    for (let i = 0; i < 100; i++) {
        if (test()) return;
        await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.fail(scenario + ': ' + fs.readFileSync(path.join(data, 'adas_debug.log'), 'utf8'));
}

(async () => {
    const glyphs = path.join(source, 'javascript/glyphs.pack');
    if (scenario === 'glyphs') fs.renameSync(glyphs, glyphs + '.bak');
    if (scenario === 'safe') fs.writeFileSync(path.join(data, 'safeboot.json'), '{"fails":2}');
    if (scenario === 'startup') fs.writeFileSync(path.join(source, 'manifest.json'), '{');
    require(source);
    await waitFor(() => initialized && opened);
    assert.strictEqual(mapped, uuid);
    assert(titles.every(t => t.startsWith('ADAS v' + version + ' ')));
    if (scenario === 'handle') {
        await waitFor(() => titles.some(t => t.endsWith('DISPLAY ERROR HANDLE')));
        assert.strictEqual(frames.length, 0);
        return;
    }
    if (scenario === 'safe' || scenario === 'startup') {
        await waitFor(() => titles.some(t => t.includes(scenario === 'safe' ? 'SAFE MODE' : 'START ERROR')));
        return;
    }
    if (rejectGraphic) {
        await waitFor(() => titles.some(t => t.includes('DISPLAY ERROR GRAPHIC')));
        assert.strictEqual(handles.size, 0);
        rejectGraphic = false;
    }
    const ready = 'ADAS v' + version + (scenario === 'empty' ? ' READY 0/0' : ' READY');
    await waitFor(() => frames.some(f => f.opened) && titles.includes(ready));
    const png = frames[0].png;
    assert.strictEqual(png.readUInt32BE(16), 1600);
    assert.strictEqual(png.readUInt32BE(20), 520);
    assert.strictEqual(png[25], 6);
    if (scenario === 'glyphs') {
        assert(!titles.some(t => t.includes('DISPLAY ERROR')));
        assert(fs.readFileSync(path.join(data, 'adas_debug.log'), 'utf8').includes('English display'));
    }
    if (scenario === 'reopen') {
        const count = frames.length;
        controls.MAIN.emit('visible', {visible: false});
        controls.MAIN.emit('visible', {visible: true});
        await waitFor(() => frames.length > count && handles.size === 2);
        const now = Date.now;
        Date.now = () => now() + 6000;
        const reopened = frames.length;
        await waitFor(() => frames.length > reopened);
        Date.now = now;
        assert(frames[frames.length - 1].png.equals(png));
    }
    if (scenario === 'full') assert.strictEqual(frames[0].opened, 0);
    const log = path.join(data, 'adas-capture.json');
    assert(!fs.existsSync(log));
    controls.BTN_START.emit('action');
    if (scenario === 'empty') {
        await new Promise(resolve => setTimeout(resolve, 400));
        assert(!fs.existsSync(log));
    } else {
        // No native SOME/IP binding. Every declared proxy must fail independently.
        await waitFor(() => fs.existsSync(log) && frames.some(f => !f.png.equals(frames[0].png)));
        const total = scenario === 'no-acc' ? 1 : 22;
        await waitFor(() => titles.includes('ADAS v' + version + ' RUNNING 0/' + total));
        controls.BTN_STOP.emit('action');
        await waitFor(() => titles.includes('ADAS v' + version + ' STOPPED'));
        const dataLog = JSON.parse(fs.readFileSync(log));
        assert.deepStrictEqual(dataLog.records, []);
        assert.strictEqual(dataLog.sources.filter(s => s.health === 'failed' && !s.received).length, total);
        if (scenario === 'full') {
            controls.BTN_SETTINGS.emit('action');
            await waitFor(() => controls.DESTINATION.Text === '送信先未設定');
            controls.BTN_SEND.emit('action');
            await waitFor(() => controls.RESULT.Text && controls.RESULT.Text.includes('adas-capture.json'));
            assert.strictEqual(controls.BTN_GAP.Text, '表示先　オフ');
            for (const [target, label] of [['map', 'メーター（map）'], ['hud', 'HUD'], ['off', 'オフ']]) {
                controls.BTN_GAP.emit('action');
                await waitFor(() => controls.BTN_GAP.Text === '表示先　' + label);
                assert.strictEqual(JSON.parse(fs.readFileSync(path.join(data, 'settings.json'))).clusterGap, target);
            }
            assert.strictEqual(controls.BTN_ITEMS.Text, '表示項目　距離');
            for (const [mode, label] of [['trip', 'オド＋開始・経過'], ['both', '両方'], ['gap', '距離']]) {
                controls.BTN_ITEMS.emit('action');
                await waitFor(() => controls.BTN_ITEMS.Text === '表示項目　' + label);
                assert.strictEqual(JSON.parse(fs.readFileSync(path.join(data, 'settings.json'))).clusterItems, mode);
            }
            controls.BTN_URL.emit('action');
            await waitFor(() => controls.DRAFT.Text === 'https://');
            controls.CHAR_0.emit('action');
            await waitFor(() => controls.DRAFT.Text === 'https://a');
            controls.SAVE_URL.emit('action');
            await waitFor(() => controls.DESTINATION.Text === 'https://a');
            const prefs = JSON.parse(fs.readFileSync(path.join(data, 'settings.json')));
            assert.strictEqual(prefs.uploadUrl, 'https://a');
            assert.strictEqual(prefs.clusterGap, 'off');
        }
    }
    assert.strictEqual(opened, 1);
})().then(() => {
    console.log('PASS: Store preview ' + scenario);
    process.exit(0);
}, e => { console.error(e); process.exit(1); });
