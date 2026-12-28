'use strict';

const mgu = require('./kit/mgu');
const fs = require('fs');
const path = require('path');

// Native title remains usable even if PNGs or the Japanese glyph pack fail.
function title(ctx, text) {
    Promise.resolve().then(() => ctx.ui.text('MAIN_TITLE', 'ADAS v' + ctx.spec.version + ' ' + text))
        .catch(e => ctx.log.warn('RHMI title failed: ' + e));
}

function showError(ctx, message) {
    title(ctx, message);
    ctx.ui.onVisible((name, visible) => {
        if (name === 'MAIN' && visible) title(ctx, message);
    });
}

mgu.run({
    safeMode(ctx) { showError(ctx, 'SAFE MODE - CHECK LOG'); },
    start(ctx) {
        title(ctx, 'START');
        try {
            if (ctx.spec.config && ctx.spec.config.dashboard) return startDashboard(ctx);
            ctx.log.info('ADAS canvas probe v' + ctx.spec.version);
            const display = createDisplay(ctx);
            ctx.ui.onVisible((name, visible) => {
                if (name === 'MAIN' && visible) display(true);
            });
            display(true);
            const timer = setInterval(() => display(false), 5000);
            return { stop() { clearInterval(timer); } };
        } catch (e) {
            showError(ctx, 'START ERROR - CHECK LOG');
            throw e; // Preserve the runtime's crash-loop protection.
        }
    },
});

function startDashboard(ctx) {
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
        if (/^adas_[a-z0-9]+_[0-3]\.png(\.tmp)?$/.test(name)) {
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
    let lastPush = 0, blue;
    let busy = false, last = '', sequence = 0, redraw = false, failed = false;
    let stage;
    function report(e, forced) {
        if (!failed || forced) {
            ctx.log.warn('RHMI frame failed at ' + stage + ': ' + e);
            title(ctx, 'DISPLAY ERROR ' + stage);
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
            stage = 'PNG';
            const { canvas } = require('./canvas');
            const dashboard = capture && require('./dashboard');
            const model = capture && dashboard.interpret(capture.summary());
            const key = capture ? JSON.stringify(model) : 'blue';
            if (!forced && key === last && !failed && Date.now() - lastPush < 5000) return;
            const announce = forced || failed || !sequence;
            if (announce) title(ctx, 'PNG');
            let png = blue;
            if (!png) {
                const cv = canvas(1600, 520);
                if (capture) dashboard.draw(cv, model);
                else cv.rect(0, 0, 1600, 520, 0x0066ff);
                png = cv.png();
                if (!capture) blue = png;
            }
            stage = 'FILE';
            if (!sequence) prepareResources(dir);
            const file = path.join(dir, prefix + (sequence % 4) + '.png');
            fs.writeFileSync(file + '.tmp', png);
            fs.renameSync(file + '.tmp', file);
            stage = 'HANDLE';
            if (announce) title(ctx, stage);
            const bundle = ui.rhmi.getResourceBundle();
            watchdog = setTimeout(() => report('RHMI pending after 4 s', forced), 4000);
            await bundle.createResourceHandles([file]);
            try {
                const handle = bundle.getResourceHandle(file);
                if (handle == null) throw new Error('missing resource handle');
                stage = 'GRAPHIC';
                if (announce) title(ctx, stage);
                await ui.comp('MAIN_GFX').setValue(0, 'Graphic', handle, 'Asset');
            } catch (e) {
                report(e, forced);
                await bundle.destroyResourceHandles([file]);
                return;
            }
            if (!sequence) ctx.log.info('ADAS first frame sent');
            sequence++;
            held.push(file);
            last = key;
            lastPush = Date.now();
            stage = 'RELEASE';
            if (held.length > 2) await bundle.destroyResourceHandles([held.shift()]);
            if (announce || failed) title(ctx, capture ? 'DASH SENT' : 'BLUE SENT');
            failed = false;
        } catch (e) {
            report(e, forced);
        } finally {
            clearTimeout(watchdog);
            busy = false;
            if (redraw && ui.isVisible('MAIN')) display(true);
        }
    };
}
