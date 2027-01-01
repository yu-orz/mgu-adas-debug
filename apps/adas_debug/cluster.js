'use strict';

// robertnisipeanu/idrive-apps native/cluster-render/PROTOCOL.md v1.
// ID7 map only. Let stock content, ADV and turn guidance keep priority.
const layer = {
    op: 'layer', ref: 1, target: 'map', kind: 'image', class: 'overlay',
    x: 256, y: 374, w: 84, h: 26, exclusive: 0, contend: 0, guide_hold: 0, yield: 1,
};

function badge(distance) {
    const cv = require('./canvas').canvas(layer.w, layer.h);
    cv.rect(2, 1, 80, 24, 0x071322);
    cv.text(Number(distance.toFixed(1)) + ' m', 42, 20, 19, 0x58deff, true);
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
    let socket, ready, nextTry = 0, sequence = 0;
    function close() {
        if (socket) socket.destroy(); // protocol drops all refs on disconnect
        socket = null;
        ready = false;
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
                    if (ev.proto !== 1 || ev.backend !== 'id7' ||
                        !String(ev.targets).split(',').includes('map:1088x480')) return fail();
                    s.write(json(layer));
                    ready = true;
                }
            } catch (e) { fail(); }
        });
        s.write(json({ op: 'hello', proto: 1, app: 'adas_debug' }));
    }

    return function update(distance) {
        if (!Number.isFinite(distance) || distance <= 0 || distance >= 256) return close();
        if (Date.now() < nextTry) return;
        try {
            if (!socket) open();
            if (!ready) return;
            const header = Buffer.alloc(14); // ref, uint64 frame id, zero rectangles (full RGBA)
            header.writeUInt32LE(layer.ref, 0);
            header.writeUInt32LE(++sequence, 4);
            if (!socket.write(message('F', Buffer.concat([header, badge(distance).pixels()])))) close();
        } catch (e) {
            close();
            nextTry = Date.now() + 5000;
        }
    };
}

module.exports = { createCluster, badge };
