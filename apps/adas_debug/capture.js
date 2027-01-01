'use strict';

const { FEEDS, sample } = require('./feeds');
const { rawSample } = require('./diagnostics');
const PER_FEED = 16;
const RECORD_MS = 250;
const FLUSH_MS = 2000;
const STALE_MS = 10000;
const origin = process.hrtime();
function monotonicMs() {
    const t = process.hrtime(origin);
    return t[0] * 1000 + Math.floor(t[1] / 1000000);
}

function rows(enabled) {
    return new Map(FEEDS.map((feed) => [feed.id, {
        health: enabled.has(feed.id) ? 'idle' : 'omitted', seen: 0, usable: 0, latest: null, last: -Infinity,
        receivedAtMs: null, lostAtMs: null, raw: {}, schemaMismatch: false, loggedAt: -Infinity, records: [], next: 0,
    }]));
}

function createCapture(subscribe, eligible, save, now = monotonicMs, feeds = FEEDS, syncClock) {
    const enabled = new Set(feeds.map((feed) => feed.id));
    const groups = new Map();
    feeds.forEach((feed) => {
        if (!groups.has(feed.iface)) groups.set(feed.iface, []);
        groups.get(feed.iface).push(feed);
    });
    let phase = 'idle', current = null, error = null;
    let state = rows(enabled);

    function sources() {
        return FEEDS.map(({ id }) => {
            const { health, seen, usable, receivedAtMs, lostAtMs, schemaMismatch, raw } = state.get(id);
            return { id, health, received: seen > 0, seen, usable, receivedAtMs, lostAtMs, schemaMismatch, raw };
        });
    }

    function changed(run) {
        run.dirty = true;
        if (!run.timer) run.timer = setTimeout(() => { if (!flush(run)) stop('log'); }, FLUSH_MS);
    }

    function flush(run) {
        clearTimeout(run.timer);
        run.timer = null;
        if (!run.dirty) return true;
        const all = [];
        for (const cell of state.values()) {
            all.push(...cell.records.slice(cell.next), ...cell.records.slice(0, cell.next));
        }
        // Order by monotonic receipt (app wall clock can step backwards).
        all.sort((a, b) => a.tick - b.tick || a.order - b.order);
        try {
            save(all, sources());
            run.dirty = false;
            return true;
        } catch (e) { return false; }
    }

    function stop(reason) {
        const run = current;
        if (!run || run.stopping) return;
        run.stopping = true;
        const closing = run.handles.map((handle) => {
            try { return Promise.resolve(handle.shutdown()).then(() => true, () => false); }
            catch (e) { return Promise.resolve(false); }
        });
        if (reason !== 'log' && !flush(run)) reason = 'log';
        clearTimeout(run.timer);
        error = reason || null;
        phase = 'stopping';
        Promise.all(closing).then((results) => {
            if (results.indexOf(false) >= 0) {
                error = 'close';
                phase = 'error'; // No new session after an uncertain close.
                return;
            }
            current = null;
            phase = error ? 'error' : 'stopped';
        });
    }

    function active(run) {
        if (current !== run || run.stopping) return false;
        if (eligible() === true) return true;
        stop();
        return false;
    }

    function receive(run, feed, payload, decoder, lost) {
        if (!active(run)) return;
        const cell = state.get(feed.id);
        if (!cell || cell.health === 'failed') return;
        if (lost) {
            cell.latest = null;
            if (feed.id === 'brake') state.get('stage').latest = null;
            cell.lostAtMs = Date.now();
            changed(run);
            return;
        }
        const values = sample(feed, payload, decoder);
        if (feed.id === 'brake' && !(values && values.on)) state.get('stage').latest = null;
        if (!active(run)) return;
        if (cell.seen < Number.MAX_SAFE_INTEGER) cell.seen++;
        if (values && cell.usable < Number.MAX_SAFE_INTEGER) cell.usable++;
        const at = now();
        if (feed.id === 'clock' && values && syncClock) syncClock(values.seconds);
        cell.latest = values;
        cell.last = at;
        cell.receivedAtMs = Date.now();
        changed(run);
        const raw = rawSample(feed, payload);
        const edge = feed.brake && JSON.stringify(raw) !== JSON.stringify(cell.raw);
        cell.raw = raw;
        if (!edge && at - cell.loggedAt < RECORD_MS) return;
        cell.loggedAt = at;
        cell.records[cell.next] = { feed: feed.id, tick: at, order: run.order++, receivedAtMs: cell.receivedAtMs, raw, values };
        cell.next = (cell.next + 1) % PER_FEED;
    }

    function start() {
        if (current || !groups.size || eligible() !== true) return false;
        state = rows(enabled);
        state.forEach(cell => { if (cell.health !== 'omitted') cell.health = 'setup'; });
        try { save([], sources()); } catch (e) {
            error = 'log';
            phase = 'error';
            return false;
        }
        const run = { handles: [], order: 0, dirty: false, timer: null, stopping: false };
        current = run;
        error = null;
        phase = 'running';
        changed(run);
        for (const feeds of groups.values()) {
            try {
                run.handles.push(subscribe(feeds, (feed, payload, decoder, lost) => receive(run, feed, payload, decoder, lost),
                    (feed, ok, cleanupUnknown, mismatch) => {
                    if (!active(run)) return;
                    changed(run);
                    state.get(feed.id).schemaMismatch = !!mismatch;
                    if (cleanupUnknown) {
                        feeds.forEach((failed) => { state.get(failed.id).health = 'failed'; });
                        stop();
                    } else state.get(feed.id).health = ok ? 'awaiting' : 'failed';
                }));
            } catch (e) { feeds.forEach((feed) => { state.get(feed.id).health = 'failed'; }); }
        }
        return true;
    }

    return {
        start,
        stop,
        summary() {
            const at = now();
            return { phase, error, feeds: FEEDS.map((feed) => {
                const cell = state.get(feed.id);
                return { health: cell.health, seen: cell.seen, usable: cell.usable, latest: cell.latest && Object.assign({}, cell.latest),
                    stale: cell.latest !== null && at - cell.last >= (feed.ttl || STALE_MS), retained: cell.records.length };
            }) };
        },
    };
}

module.exports = { createCapture, PER_FEED, STALE_MS, RECORD_MS };
