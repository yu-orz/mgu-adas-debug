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
            return startDashboard(ctx);
        } catch (e) {
            showError(ctx, 'START ERROR - CHECK LOG');
            throw e; // Preserve the runtime's crash-loop protection.
        }
    },
});

function startDashboard(ctx) {
    const trip = require('./trip').createTrip();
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
    const save = createLog(ctx.dataDir, expected);
    let snapshot = null;
    const capture = createCapture((feeds, receive, status) => subscribeFeedGroup(ctx.signals, feeds, receive, status), eligible,
        (records, sources) => {
            // Only send this process's last successfully committed, filtered JSON.
            snapshot = null;
            snapshot = save(records, sources);
        }, undefined, feeds, trip.sync);
    const cluster = require('./cluster').createCluster();
    const stop = () => { cluster(null); capture.stop(); };
    const { wireSettings, gapTarget, clusterItems } = require('./settings');
    wireSettings(ctx, stop, () => snapshot);
    const meter = setInterval(() => {
        const target = gapTarget(ctx.settings && ctx.settings.get('clusterGap'));
        if (target === 'off' || !eligible()) return cluster(null);
        const summary = capture.summary();
        if (summary.phase !== 'running') return cluster(null);
        const items = clusterItems(ctx.settings.get('clusterItems'));
        const model = require('./dashboard').interpret(summary);
        cluster(items === 'trip' ? null : model.distance, target, items === 'gap' ? null : trip.read(model.odo));
    }, 250);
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
    return { stop() { clearInterval(timer); clearInterval(meter); stop(); } };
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
    let lastPush = 0, lastTitle = '', english = false;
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
            const dashboard = require('./dashboard');
            const model = dashboard.interpret(capture.summary());
            const key = JSON.stringify(model);
            if (!forced && key === last && !failed && Date.now() - lastPush < 5000) return;
            const announce = forced || failed || !sequence;
            if (announce) title(ctx, 'PNG');
            const cv = canvas(1600, 520);
            if (!english) {
                try { dashboard.draw(cv, model); }
                catch (e) {
                    ctx.log.warn('ADAS switching to English display: ' + e);
                    english = true;
                }
            }
            if (english) require('./fallback').draw(cv, model);
            const png = cv.png();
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
            if (announce || failed || lastTitle !== model.title) title(ctx, model.title);
            lastTitle = model.title;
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
