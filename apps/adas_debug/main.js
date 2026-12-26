'use strict';

// Use native RHMI controls/PNG and the app clock. This avoids the toolkit's
// optional renderer-controller watch and startup cluster-clock watch.
process.env.MGU_RENDERER = 'software';
process.env.TZ = 'UTC';
const mgu = require('./kit/mgu');
const fs = require('fs');
const path = require('path');
const { createCapture } = require('./capture');
const { createLog } = require('./local-log');
const { FEEDS, packagedFeeds, subscribeFeedGroup, format } = require('./feeds');

function declaredFeeds() {
    try { return packagedFeeds(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'))); }
    catch (e) { return []; }
}

mgu.run({
    start(ctx) {
        const ui = ctx.ui;
        let panic = false;
        const eligible = () => !panic && ui.id8 !== true &&
            ui.isVisible('MAIN') === true && typeof ui.hasFocus === 'function' &&
            ui.hasFocus('MAIN') === true && !(ctx.display && ctx.display.sheet);
        const expected = path.resolve(__dirname, '..', '..', 'data');
        const capture = createCapture((feeds, receive, status) => subscribeFeedGroup(ctx.signals, feeds, receive, status), eligible,
            createLog(ctx.dataDir, expected), undefined, declaredFeeds());
        const stop = () => capture.stop();
        const lostMain = (name, yes) => { if (name === 'MAIN' && yes !== true) stop(); };
        ui.onVisible(lostMain);
        if (ui.onFocus) ui.onFocus(lostMain);
        if (ctx.onPanic) ctx.onPanic((on) => { panic = on !== false; if (panic) capture.stop(); });
        ui.onClick('BTN_START', () => capture.start());
        ui.onClick('BTN_STOP', stop);

        const label = { idle: 'Not started', running: 'Capturing', stopping: 'Stopping', stopped: 'Stopped' };
        const errors = { log: 'Cannot save local log', close: 'Cleanup unconfirmed; restart blocked' };
        ctx.loop('MAIN', 3, () => {
            if (!eligible()) capture.stop();
            const s = capture.summary(), t = ctx.theme();
            const cv = ctx.canvas(1600, 520).clear(t.bg);
            cv.text('ADAS Feeds', 76, 76, 48, t.text, { font: 'bold' });
            cv.text((errors[s.error] || label[s.phase] || 'Unavailable') + '  /  Usable / callbacks', 76, 117, 26, t.dim);
            cv.text('Display and chassis', 76, 166, 30, t.text);
            cv.text('ADV candidates (receipt only)', 830, 166, 30, t.text);
            let core = 0, candidates = 0;
            FEEDS.forEach((feed, i) => {
                const row = s.feeds[i];
                const x = feed.candidate ? 830 : 76;
                const y = 213 + (feed.candidate ? candidates++ : core++) * 53;
                let detail = 'Unseen';
                if (row.latest) detail = (row.stale ? 'Stale: ' : s.phase !== 'running' ? 'Last: ' : '') + format(feed, row.latest);
                else if (row.seen) detail = 'Callback, no usable value';
                else if (s.phase === 'running' && row.health === 'setup') detail = 'Subscribing';
                else if (s.phase === 'running' && row.health === 'awaiting') detail = 'Awaiting first event';
                if (row.health === 'omitted') detail = 'Not packaged';
                if (row.health === 'failed') detail = row.latest ? 'Setup failed / ' + detail : 'Setup failed';
                cv.text(feed.label + '  ' + row.usable + '/' + row.seen, x, y, 27, t.text);
                cv.text(detail, x, y + 25, 22, t.dim);
            });
            return ui.image('MAIN_GFX', cv);
        });
    },
});
