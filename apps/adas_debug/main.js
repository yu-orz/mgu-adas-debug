'use strict';

const { canvas } = require('./canvas');
const { interpret, draw } = require('./dashboard');
const mgu = require('./kit/mgu');
const fs = require('fs');
const path = require('path');
const { createCapture } = require('./capture');
const { createLog } = require('./local-log');
const { packagedFeeds, subscribeFeedGroup } = require('./feeds');

function declaredFeeds() {
    try { return packagedFeeds(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'))); }
    catch (e) { return []; }
}

mgu.run({
    start(ctx) {
        const ui = ctx.ui;
        let panic = false;
        const feeds = declaredFeeds();
        const hasAcc = feeds.some((feed) => feed.id === 'acc');
        function eligible() {
            try {
                return hasAcc && !panic && ui.id8 !== true && typeof ui.isVisible === 'function' &&
                    typeof ui.hasFocus === 'function' && ui.isVisible('MAIN') === true &&
                    ui.hasFocus('MAIN') === true && !(ctx.display && ctx.display.sheet);
            } catch (e) { return false; }
        }
        const expected = path.resolve(__dirname, '..', '..', 'data');
        const capture = createCapture((feeds, receive, status) => subscribeFeedGroup(ctx.signals, feeds, receive, status), eligible,
            createLog(ctx.dataDir, expected), undefined, feeds);
        const stop = () => capture.stop();
        const lostMain = (name, yes) => { if (name === 'MAIN' && yes !== true) stop(); };
        ui.onVisible(lostMain);
        if (typeof ui.onFocus === 'function') ui.onFocus(lostMain);
        if (typeof ctx.onPanic === 'function') ctx.onPanic((on) => { panic = on !== false; if (panic) capture.stop(); });
        ui.onClick('BTN_START', () => capture.start());
        ui.onClick('BTN_STOP', stop);

        const display = createDisplay(ctx, capture);
        ui.onVisible((name, visible) => {
            if (name === 'MAIN' && visible) display(true);
        });
        const timer = setInterval(() => display(false), 333);
        display(true);
        return { stop() { clearInterval(timer); stop(); } };
    },
});

// RHMI reads PNG resources asynchronously. Retain the current and previous frame.
function createDisplay(ctx, capture) {
    const ui = ctx.ui;
    const dir = path.resolve(__dirname, '../../rhmiData/resources');
    const prefix = 'adas_' + Date.now().toString(36) + '_';
    const held = [];
    let busy = false, last = '', sequence = 0;
    for (const name of fs.readdirSync(dir)) {
        if (/^adas_[a-z0-9]+_[0-3]\.png$/.test(name)) {
            try { fs.unlinkSync(path.join(dir, name)); } catch (e) { /* previous run */ }
        }
    }
    return async function display(force) {
        if (force) last = '';
        if (busy || !ui.isVisible('MAIN')) return;
        busy = true;
        try {
            const model = interpret(capture.summary());
            const key = JSON.stringify(model);
            if (key === last) return;
            const cv = canvas(1600, 520);
            draw(cv, model);
            const file = path.join(dir, prefix + (sequence % 4) + '.png');
            fs.writeFileSync(file, cv.png());
            const bundle = ui.rhmi.getResourceBundle();
            await bundle.createResourceHandles([file]);
            try {
                await ui.comp('MAIN_GFX').setValue(0, 'Graphic', bundle.getResourceHandle(file), 'Asset');
            } catch (e) {
                await bundle.destroyResourceHandles([file]);
                throw e;
            }
            sequence++;
            held.push(file);
            last = key;
            if (held.length > 2) await bundle.destroyResourceHandles([held.shift()]);
        } catch (e) {
            ctx.log.warn('RHMI frame failed: ' + e);
        } finally { busy = false; }
    };
}
