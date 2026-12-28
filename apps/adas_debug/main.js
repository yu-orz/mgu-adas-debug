'use strict';

const mgu = require('./kit/mgu');
const fs = require('fs');
const path = require('path');

// Native title remains usable even if PNGs or the Japanese glyph pack fail.
function title(ctx, text) {
    Promise.resolve().then(() => ctx.ui.text('MAIN_TITLE', text))
        .catch(e => ctx.log.warn('RHMI title failed: ' + e));
}

function showError(ctx, message) {
    title(ctx, message);
    ctx.ui.onVisible((name, visible) => {
        if (name === 'MAIN' && visible) title(ctx, message);
    });
}

mgu.run({
    safeMode(ctx) { showError(ctx, 'ADAS SAFE MODE - CHECK LOG'); },
    start(ctx) {
        try { return start(ctx); }
        catch (e) {
            showError(ctx, 'ADAS START ERROR - CHECK LOG');
            throw e; // Preserve the runtime's crash-loop protection.
        }
    },
});

function start(ctx) {
    const { createCapture } = require('./capture');
    const { createLog } = require('./local-log');
    const { packagedFeeds, subscribeFeedGroup } = require('./feeds');
    const ui = ctx.ui;
    let panic = false;
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    const feeds = packagedFeeds(manifest);
    ctx.log.info('ADAS declared feeds: ' + feeds.length);
    function eligible() {
        try {
            return !panic && ui.id8 !== true && ui.isVisible('MAIN') === true &&
                ui.hasFocus('MAIN') === true && !(ctx.display && ctx.display.sheet);
        } catch (e) { return false; }
    }
    const expected = path.resolve(__dirname, '..', '..', 'data');
    const capture = createCapture((feeds, receive, status) => subscribeFeedGroup(ctx.signals, feeds, receive, status), eligible,
        createLog(ctx.dataDir, expected), undefined, feeds);
    const stop = () => capture.stop();
    const display = createDisplay(ctx, capture);
    ui.onVisible((name, visible) => {
        if (name !== 'MAIN') return;
        if (visible === true) display(true);
        else stop();
    });
    ui.onFocus((name, focused) => { if (name === 'MAIN' && focused !== true) stop(); });
    if (typeof ctx.onPanic === 'function') ctx.onPanic((on) => { panic = on !== false; if (panic) stop(); });
    ui.onClick('BTN_START', () => capture.start());
    ui.onClick('BTN_STOP', stop);

    // Prime the graphic before the first visibility event. Never start recording here.
    display(true);
    const timer = setInterval(() => display(false), 333);
    return { stop() { clearInterval(timer); stop(); } };
}

function prepareResources(dir) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
    for (const name of fs.readdirSync(dir)) {
        if (/^adas_[a-z0-9]+_[0-3]\.png$/.test(name)) {
            try { fs.unlinkSync(path.join(dir, name)); } catch (e) { /* previous run */ }
        }
    }
}

// RHMI reads PNG resources asynchronously. Retain the current and previous frame.
function createDisplay(ctx, capture) {
    const ui = ctx.ui;
    const dir = path.resolve(__dirname, '../../rhmiData/resources');
    const prefix = 'adas_' + Date.now().toString(36) + '_';
    const held = [];
    let busy = false, last = '', sequence = 0, redraw = false, failed = false;
    function report(e, forced) {
        if (!failed || forced) {
            ctx.log.warn('RHMI frame failed: ' + e);
            title(ctx, 'ADAS DISPLAY ERROR - CHECK LOG');
        }
        failed = true;
    }
    return async function display(force) {
        if (force) redraw = true;
        if (busy) return;
        busy = true;
        const forced = redraw;
        redraw = false;
        let watchdog;
        try {
            if (!forced && !ui.isVisible('MAIN')) return;
            const { canvas } = require('./canvas');
            const { interpret, draw } = require('./dashboard');
            const model = interpret(capture.summary());
            const key = JSON.stringify(model);
            if (!forced && key === last && !failed) return;
            if (!sequence) prepareResources(dir);
            const cv = canvas(1600, 520);
            draw(cv, model);
            const file = path.join(dir, prefix + (sequence % 4) + '.png');
            fs.writeFileSync(file, cv.png());
            const bundle = ui.rhmi.getResourceBundle();
            watchdog = setTimeout(() => report('RHMI pending after 4 s', forced), 4000);
            await bundle.createResourceHandles([file]);
            try {
                await ui.comp('MAIN_GFX').setValue(0, 'Graphic', bundle.getResourceHandle(file), 'Asset');
            } catch (e) {
                report(e, forced);
                await bundle.destroyResourceHandles([file]);
                return;
            }
            if (!sequence) ctx.log.info('ADAS first frame sent');
            sequence++;
            held.push(file);
            last = key;
            if (held.length > 2) await bundle.destroyResourceHandles([held.shift()]);
            if (failed) title(ctx, ctx.spec.screens[0].title);
            failed = false;
        } catch (e) {
            report(e, forced);
        } finally {
            clearTimeout(watchdog);
            busy = false;
        }
    };
}
