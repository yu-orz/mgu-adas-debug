'use strict';

const { FEEDS, sample } = require('./feeds');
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
        loggedAt: -Infinity, records: [], next: 0,
    }]));
}

function createCapture(subscribe, eligible, save, now = monotonicMs, feeds = FEEDS) {
    const enabled = new Set(feeds.map((feed) => feed.id));
    const groups = new Map();
    feeds.forEach((feed) => {
        if (!groups.has(feed.iface)) groups.set(feed.iface, []);
        groups.get(feed.iface).push(feed);
    });
    let phase = 'idle', current = null, error = null;
    let state = rows(enabled);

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
            save(all);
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

    function receive(run, feed, payload, decoder) {
        if (!active(run)) return;
        const cell = state.get(feed.id);
        if (!cell || cell.health === 'failed') return;
        const values = sample(feed, payload, decoder);
        if (feed.id === 'brake' && !(values && values.on)) state.get('stage').latest = null;
        if (!active(run)) return;
        if (cell.seen < Number.MAX_SAFE_INTEGER) cell.seen++;
        if (!values) {
            cell.latest = null;
            return;
        }
        if (cell.usable < Number.MAX_SAFE_INTEGER) cell.usable++;
        const at = now();
        cell.latest = values;
        cell.last = at;
        if (at - cell.loggedAt < RECORD_MS) return;
        cell.loggedAt = at;
        cell.records[cell.next] = { feed: feed.id, tick: at, order: run.order++, receivedAtMs: Date.now(), values };
        cell.next = (cell.next + 1) % PER_FEED;
        run.dirty = true;
        if (!run.timer) run.timer = setTimeout(() => { if (!flush(run)) stop('log'); }, FLUSH_MS);
    }

    function start() {
        if (current || !groups.size || eligible() !== true) return false;
        try { save([]); } catch (e) {
            error = 'log';
            phase = 'error';
            return false;
        }
        const run = { handles: [], order: 0, dirty: false, timer: null, stopping: false };
        current = run;
        state = rows(enabled);
        error = null;
        phase = 'running';
        state.forEach((cell) => { if (cell.health !== 'omitted') cell.health = 'setup'; });
        for (const feeds of groups.values()) {
            try {
                run.handles.push(subscribe(feeds, (feed, payload, decoder) => receive(run, feed, payload, decoder), (feed, ok, cleanupUnknown) => {
                    if (!active(run)) return;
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
