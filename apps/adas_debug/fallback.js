'use strict';

// Five columns per character, top pixel in bit 0. Independent of glyphs.pack and cv.text.
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 -./?';
const columns = [
    '7e0909097e','7f49494936','3e41414122','7f4141221c','7f49494941','7f09090901',
    '3e41415172','7f0808087f','00417f4100','2040413f01','7f08142241','7f40404040',
    '7f020c027f','7f0408107f','3e4141413e','7f09090906','3e4151215e','7f09192946',
    '4649494931','01017f0101','3f4040403f','1f2040201f','7f2018207f','6314081463',
    '0304780403','6151494543','3e4549513e','00427f4000','6251494946','2241494936',
    '1814127f10','2745454539','3c4a494930','0171090503','3649494936','064949291e',
    '0000000000','0808080808','0060600000','2010080402','0201510906',
].map(hex => Buffer.from(hex, 'hex'));

function draw({ rect }, d) {
    function line(value, y, scale, color) {
        let x = 800 - (value.length * 3 - 0.5) * scale;
        for (const c of value) {
            const bits = columns[alphabet.indexOf(c)] || columns[alphabet.indexOf('?')];
            for (let i = 0; i < 5; i++) {
                for (let j = 0; j < 7; j++) {
                    if (bits[i] & (1 << j)) rect(x + i * scale, y + j * scale, scale, scale, color);
                }
            }
            x += 6 * scale;
        }
    }
    const white = 0xf3f8ff, amber = 0xffcf77;
    rect(0, 0, 1600, 520, 0x071322);
    rect(80, 48, 1440, 424, 0x102337);
    line('ADAS  ' + d.title, 95, 8, 0x58deff);
    if (d.unavailable || d.failed) {
        line(d.unavailable ? 'NO SIGNALS AVAILABLE' : 'ALL SUBSCRIPTIONS FAILED', 220, 8, amber);
        line(d.unavailable ? 'CHECK VEHICLE CATALOG' : 'PRESS STOP THEN START TO RETRY', 350, 6, white);
    } else if (d.idle || d.title === 'STOPPED') {
        line('PRESS START', 210, 12, white);
        line('START REPLACES THE PREVIOUS LOG', 350, 6, amber);
    } else if (d.title.startsWith('RUNNING')) {
        const speed = d.velocity === undefined ? '--' : Math.round(d.velocity / 64);
        const brake = d.level === null ? '--' : d.level ? 'ON' : 'OFF';
        line('EST SPEED ' + speed + ' KM/H    BRAKE ' + brake, 200, 6, white);
        line('EST GAP ' + (d.distance === null ? '--' : d.distance.toFixed(1)) + ' M    ACC SET ' + (d.set || '--'), 282, 6, white);
        line('LIMIT ' + (d.speed ? d.speed + (d.unit ? ' MPH' : ' KM/H') : '--') +
            '    OBJECTS ' + (d.objects.count === undefined ? '--' : d.objects.count), 364, 6, white);
    } else {
        line(d.title === 'STOPPING' ? 'PLEASE WAIT' : 'CHECK LOG', 230, 10, amber);
    }
}

module.exports = { draw };
