'use strict';

// Dependency-free RGBA PNG for the ID7 graphic cell. Glyphs are 64 px alpha masks.
const zlib = require('zlib');
let font;
function loadFont() {
    if (font) return font;
    const data = zlib.inflateSync(require('fs').readFileSync(require('path').join(__dirname, 'glyphs.pack')));
    const start = data.indexOf(10) + 1;
    const metrics = JSON.parse(data.toString('utf8', 0, start));

    // A valid compressed stream can still contain a truncated mask table.
    for (const char of Object.keys(metrics).concat(['?', '開', '始'])) {
        const glyph = metrics[char];
        if (!Array.isArray(glyph) || !Number.isInteger(glyph[0]) || glyph[0] < 0 ||
            !Number.isInteger(glyph[1]) || glyph[1] <= 0 || start + glyph[0] + 80 * glyph[1] > data.length) {
            throw new Error('Invalid glyphs.pack');
        }
    }
    font = { metrics, data, start };
    return font;
}

function chunk(type, payload) {
    const out = Buffer.alloc(12 + payload.length);
    out.writeUInt32BE(payload.length, 0);
    out.write(type, 4);
    payload.copy(out, 8);
    let crc = -1;
    for (let i = 4; i < out.length - 4; i++) {
        crc ^= out[i];
        for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    out.writeUInt32BE(~crc >>> 0, out.length - 4);
    return out;
}

function canvas(width, height) {
    const stride = width * 4 + 1;
    const rgba = Buffer.alloc(height * stride); // first byte of each row = filter None
    function rect(x, y, w, h, color) {
        const pixel = Buffer.from([color >> 16, color >> 8, color, 255]);
        for (let i = y; i < y + h; i++) {
            const at = i * stride + 1 + x * 4;
            rgba.fill(pixel, at, at + w * 4);
        }
    }
    function circle(x, y, r, color) {
        for (let i = -r; i <= r; i++) {
            const dx = Math.round(Math.sqrt(r * r - i * i));
            rect(x - dx, y + i, 2 * dx + 1, 1, color);
        }
    }
    function text(value, x, y, size, color, center) {
        const { metrics, data, start } = loadFont();
        const glyphs = Array.from(String(value), c => {
            if (!metrics[c]) throw new Error('Missing glyph: ' + c);
            return metrics[c];
        });
        const scale = size / 64;
        const widths = glyphs.map(g => Math.round(g[1] * scale));
        if (center) x -= Math.round(widths.reduce((a, b) => a + b, 0) / 2);
        const ink = [color >> 16, (color >> 8) & 255, color & 255];
        glyphs.forEach(([offset, w], n) => {
            for (let j = 0; j < Math.floor(80 * scale); j++) {
                const row = start + offset + Math.floor(j / scale) * w;
                let p = (y + j - Math.round(60 * scale)) * stride + 1 + x * 4;
                for (let i = 0; i < widths[n]; i++, p += 4) {
                    const a = data[row + Math.floor(i / scale)];
                    if (!a) continue;
                    for (let k = 0; k < 3; k++) rgba[p+k] += (ink[k] - rgba[p+k]) * a / 255;
                }
            }
            x += widths[n];
        });
    }
    function png() {
        const header = Buffer.alloc(13);
        header.writeUInt32BE(width, 0);
        header.writeUInt32BE(height, 4);
        header[8] = 8;
        header[9] = 6;
        return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
            chunk('IDAT', zlib.deflateSync(rgba, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
    }
    function pixels() {
        const data = Buffer.alloc(width * height * 4);
        for (let i = 0; i < height; i++) rgba.copy(data, i * width * 4, i * stride + 1, (i + 1) * stride);
        return data;
    }
    return { text, rect, circle, png, pixels };
}

module.exports = { canvas };
