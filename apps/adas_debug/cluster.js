'use strict';

// robertnisipeanu/idrive-apps native/cluster-render/PROTOCOL.md v1.
const map = { target: 'map', x: 256, y: 374, w: 84, h: 26 };

function placement(target, targets, expanded) {
    if (typeof targets !== 'string') return null;
    const entries = targets.split(',');
    if (target === 'map') {
        if (!entries.includes('map:1088x480')) return null;
        return expanded ? Object.assign({}, map, { w: 204, h: 52 }) : map;
    }
    if (target !== 'hud') return null;
    const size = /^hud:([1-9]\d*)x([1-9]\d*)$/.exec(entries.find(t => t.startsWith('hud:')));
    if (!size) return null;
    const width = Number(size[1]), height = Number(size[2]);
    const w = expanded ? 280 : 120, h = expanded ? 70 : 36;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < w || height < h) return null;
    // Keep the upper HUD clear and leave a small margin at the bottom.
    return { target, x: Math.floor((width - w) / 2), y: Math.max(0, height - h - 12), w, h };
}

function badge(distance, layer = map, trip) {
    const { w, h, target } = layer;
    const cv = require('./canvas').canvas(w, h);
    cv.rect(2, 1, w - 4, h - 2, 0x071322);
    const hud = target === 'hud';
    const gap = distance == null ? '' : Number(distance.toFixed(1)) + ' m';
    if (!trip) {
        cv.text(gap, w / 2, hud ? 28 : 20, hud ? 26 : 19, 0x58deff, true);
    } else {
        const size = hud ? 24 : 17, y = hud ? 27 : 20;
        const km = (trip.odo === undefined ? '--' : trip.odo) + ' km';
        cv.text(km, gap ? Math.round(w * 0.31) : w / 2, y, size, 0xf3f8ff, true);
        if (gap) cv.text(gap, Math.round(w * 0.8), y, size, 0x58deff, true);
        cv.text(trip.start + '   +' + trip.duration, w / 2, y + h / 2, size, 0xffcf77, true);
    }
    return cv;
}

function message(type, body) {
    const head = Buffer.alloc(5);
    head.writeUInt32LE(body.length + 1, 0);
    head.write(type, 4);
    return Buffer.concat([head, body]);
}
const json = obj => message('J', Buffer.from(JSON.stringify(obj)));

function createCluster(connect = () => require('net').createConnection('/dev/shm/cluster-render/render.sock')) {
    let socket, target, expanded, layer, last, blocked, nextTry = 0, sequence = 0;
    function close() {
        const s = socket;
        socket = null;
        layer = last = null;
        blocked = false;
        if (s) s.destroy(); // protocol drops all refs on disconnect
    }

    function open() {
        const s = socket = connect();
        let bytes = Buffer.alloc(0);
        const fail = () => {
            if (socket !== s) return;
            close();
            nextTry = Date.now() + 5000;
        };
        s.on('error', fail);
        s.on('close', fail);
        s.setTimeout(2500, fail);
        s.on('drain', () => { if (socket === s) blocked = false; });
        s.on('data', chunk => {
            if (socket !== s) return;
            try {
                bytes = Buffer.concat([bytes, chunk]);
                while (bytes.length >= 5) {
                    const size = bytes.readUInt32LE(0);
                    if (size < 2 || size > 65536 || bytes[4] !== 74) return fail();
                    if (bytes.length < size + 4) return;
                    const ev = JSON.parse(bytes.toString('utf8', 5, size + 4));
                    bytes = bytes.slice(size + 4);
                    if (ev.ev === 'error' || ev.ev === 'quarantine') return fail();
                    if (ev.ev !== 'hello') continue;
                    if (layer || ev.proto !== 1 || ev.backend !== 'id7') return fail();
                    const box = placement(target, ev.targets, expanded);
                    if (!box) return fail();
                    s.setTimeout(0); // An unchanged distance can stay idle indefinitely.
                    layer = Object.assign({
                        op: 'layer', ref: 1, kind: 'image', class: 'overlay',
                        exclusive: 0, contend: 0, guide_hold: 0, yield: 1,
                    }, box);
                    s.write(json(layer));
                }
            } catch (e) { fail(); }
        });
        s.write(json({ op: 'hello', proto: 1, app: 'adas_debug' }));
    }

    return function update(distance, requested, trip) {
        if (requested !== target || expanded !== !!trip) {
            close();
            target = requested;
            expanded = !!trip;
            nextTry = 0;
        }
        if (target !== 'map' && target !== 'hud') return;
        const gap = Number.isFinite(distance) && distance > 0 && distance < 256 ? Number(distance.toFixed(1)) : null;
        if (!trip && gap === null) return close();
        if (Date.now() < nextTry) return;
        try {
            if (!socket) open();
            const value = trip ? JSON.stringify([gap, trip]) : gap;
            if (!layer || blocked || value === last) return;
            const header = Buffer.alloc(14); // ref, uint64 frame id, zero rectangles (full RGBA)
            header.writeUInt32LE(layer.ref, 0);
            header.writeUInt32LE(++sequence, 4);
            // A HUD frame can exceed the stream high-water mark.
            blocked = !socket.write(message('F', Buffer.concat([header, badge(gap, layer, trip).pixels()])));
            last = value;
        } catch (e) {
            close();
            nextTry = Date.now() + 5000;
        }
    };
}

module.exports = { createCluster, badge, placement };
