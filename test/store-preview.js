'use strict';

// Run the Store package via Node's package.json lookup and the real kit.run.
// Only the vehicle SDK is substituted. No synthetic visibility or focus events.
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
const state = require(path.join(rhmi, 'uiDescriptions/ID7/uiDescription.json')).containers['1'];
const controls = { MAIN: new EventEmitter() };
for (const c of Object.values(state.components)) controls[c.name] = new EventEmitter();
const frames = [], titles = [], handles = new Set();
let rejectGraphic = scenario === 'graphic';
let opened = 0, mapped, initialized = false;
const bundle = {
    createResourceHandles([file]) { handles.add(file); },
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
            getResourceBundle: () => bundle,
            async mapEntryState(id, screen) { assert.strictEqual(screen, controls.MAIN); mapped = id; },
            async openEntryState(id) { assert.strictEqual(id, mapped); opened++; },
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
    if (scenario === 'safe' || scenario === 'startup') {
        await waitFor(() => titles.some(t => t.includes(scenario === 'safe' ? 'SAFE MODE' : 'START ERROR')));
        return;
    }
    if (scenario === 'glyphs' || scenario === 'graphic') {
        await waitFor(() => titles.some(t => t.includes('DISPLAY ERROR')));
        if (rejectGraphic) {
            assert.strictEqual(handles.size, 0);
            rejectGraphic = false;
        } else fs.renameSync(glyphs + '.bak', glyphs);
        await waitFor(() => titles.includes('運転支援モニター（推定表示）'));
    }
    await waitFor(() => frames.some(f => f.opened));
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
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(log)).records, []);
    }
    assert.strictEqual(opened, 1);
})().then(() => {
    console.log('PASS: Store preview ' + scenario);
    process.exit(0);
}, e => { console.error(e); process.exit(1); });
