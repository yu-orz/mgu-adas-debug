'use strict';

const { FEEDS } = require('./feeds');
const { directions, lights, signLabels } = require('./decode');
const bg = 0x071322, panel = 0x102337, track = 0x324a60;
const white = 0xf3f8ff, muted = 0xa9bfd5, cyan = 0x58deff, amber = 0xffcf77;
const raw = v => v === undefined ? '--' : String(v);
const phases = { idle: '開始待ち', running: '購読中', stopping: '停止中', stopped: '停止済み' };
const errors = { log: 'ログ保存失敗', close: '解除未確認・再開不可' };

function interpret(summary) {
    const live = summary.phase === 'running';
    const total = summary.feeds.filter(row => row.health !== 'omitted').length;
    const subscribed = summary.feeds.filter(row => row.health === 'awaiting').length;
    const title = live ? 'RUNNING ' + subscribed + '/' + total :
        summary.error ? summary.error.toUpperCase() + ' ERROR' :
        summary.phase === 'idle' ? (total ? 'READY' : 'READY 0/0') : summary.phase.toUpperCase();
    const data = {};
    const status = errors[summary.error] || phases[summary.phase];
    const debug = FEEDS.map(({ id, label }, i) => {
        const row = summary.feeds[i];
        const ok = live && !row.stale && row.health !== 'failed' && row.health !== 'omitted';
        data[id] = ok && row.latest || {};
        let detail = live ? '待機' : '停止';
        if (row.health === 'omitted') detail = '対象外';
        else if (row.health === 'failed') detail = '失敗';
        else if (live) {
            if (row.stale) detail = '途絶';
            else if (row.latest) detail = Object.keys(row.latest).length ? '受信' : '通知のみ';
            else if (row.seen) detail = '値なし';
            else detail = row.health === 'setup' ? '設定中' : '待機';
        }
        return label + ' ' + detail + ' ' + (row.seen > 99999 ? '99999+' : row.seen);
    });
    const gap = data.gap.gapVehicleDrivingAhead, x = data.front.frontVehicleGapX;
    const measurement = data.gap.statusMeasurementVehicleDrivingAhead;
    const fine = !data.front.invalid && x > 0 && x < 4090;
    const coarse = gap > 0 && gap < 250 && measurement >= 1 && measurement <= 4;
    const distance = fine ? x / 16 : coarse ? gap : null;
    const lead = distance !== null ? 'あり' : gap === 0 || measurement === 0 || x === 0 ? 'なし' : '不明';
    const { brake, stage, adv, dds2, lateral, lca, objects, lines, lanes } = data;
    const level = brake.on === undefined ? null : !brake.on ? 0 : stage.level > 0 ? stage.level : -1;
    const lsa = lateral.lsa;
    const assist = typeof lsa === 'string' ? /^(FOLLOW|HOO_|LANECHANGEASSISTANT|EMERGENCYSTOPASSISTANT|ACTIVE_CONTROL)/.test(lsa) :
        [5, 12, 13, 14, 15, 16, 17, 18, 19, 20].includes(lsa);
    const direction = typeof lca.direction === 'string' ? directions.indexOf(lca.direction) : lca.direction;
    const event = data.light.code;
    const light = typeof event === 'string' ? lights.indexOf(event) + 10 : event;
    const acc = data.acc;
    const code = acc.symbolACC === undefined ? acc.activeCruiseControl : acc.symbolACC;
    const state = [0, false, 'LDM_CAR_OFF'].includes(code) ? 'オフ' :
        [1, true].includes(code) ? 'オン' : '不明';
    const { presentClassLimitSpeed: cls, unitOfMeasurementSpeedLimit: unit, presentWithdrawalLimitSpeed: wd } = data.sign;
    const speed = cls > 0 && cls <= 30 && cls !== 29 && wd === 1 && (unit === 0 || unit === 1) ? cls * 5 : null;
    return {
        status, title, odo: data.odo.mileageKilometre,
        idle: summary.phase === 'idle',
        unavailable: total === 0,
        failed: live && summary.feeds.every(row => row.health === 'omitted' || row.health === 'failed'),
        lead, gap, x, measurement, distance, kind: data.kind.type,
        set: dds2.color !== 0 && dds2.set > 0 ? dds2.set : acc.set > 0 && acc.set < 400 ? acc.set :
            adv.set > 0 && adv.state !== 0 ? adv.set : undefined,
        state, code, bars: acc.bars === undefined ? adv.bars : acc.bars, speed, cls, unit, wd,
        velocity: data.velocity.raw, level, sw: brake.raw, stage: stage.raw,
        lsa, assist, direction, lca, objects, lines, lanes, adv,
        event, light, lamp: data.lamp, signs: data.camera.signs,
        steering: data.steering.raw, yaw: data.yaw.raw, debug,
    };
}

const green = 0x51e4a5, orange = 0xff923d, red = 0xff575c;
function draw(cv, d) {
    const { rect, text, circle } = cv;
    const center = (v, x, y, size, color) => text(v, x, y, size, color || white, true);
    const fit = (v, x, y, size, width, color) => {
        const str = String(v);
        const units = Array.from(str).reduce((n, c) => n + (c.charCodeAt(0) > 127 || /[MW]/.test(c) ? 1 : 0.72), 0);
        center(str, x, y, Math.min(size, Math.floor(width / units)), color);
    };
    rect(0, 0, 1600, 520, bg);
    if (d.idle || d.failed) {
        rect(80, 48, 1440, 424, panel);
        center('運転支援モニター', 800, 155, 58, cyan);
        if (d.unavailable || d.failed) {
            center(d.unavailable ? '対象の信号がありません' : 'すべての信号の購読に失敗', 800, 295, 72, amber);
            center(d.unavailable ? '車載カタログと信号宣言を確認してください' :
                '「停止」を押してから再度「開始」を押してください', 800, 397, 39);
        } else {
            center('「開始」を押してください', 800, 295, 82);
            center('信号の購読と記録を開始し、前回の記録を上書きします', 800, 397, 39, muted);
        }
        return;
    }
    rect(16, 12, 408, 382, panel);
    rect(1176, 12, 408, 382, panel);
    center('自車速度', 122, 53, 26, muted);
    center(d.velocity === undefined ? '--' : Math.round(d.velocity / 64), 122, 132, 82, white);
    center('km/h  推定', 122, 167, 22, cyan);
    fit('生値 ' + raw(d.velocity), 122, 197, 19, 194, muted);
    circle(317, 92, 50, d.speed ? red : track);
    circle(317, 92, 42, d.speed ? white : panel);
    center(d.speed || '--', 317, 106, 40, d.speed ? bg : muted);
    center('制限 ' + (d.speed ? d.unit ? 'mph' : 'km/h' : '--'), 317, 182, 20, white);
    center([d.cls, d.unit, d.wd].map(raw).join('/'), 317, 205, 17, muted);
    rect(42, 220, 355, 2, track);
    fit('ACC  ' + d.state + '  ' + raw(d.code), 139, 263, 23, 224, white);
    center('設定速', 111, 315, 25, muted);
    fit(raw(d.set), 110, 370, 53, 175, cyan);
    center('設定車間  ' + raw(d.bars), 309, 313, 24, muted);
    const count = d.bars > 4 && d.bars <= 6 ? 6 : 4;
    const step = Math.floor(180 / count);
    for (let i = 0; i < count; i++) rect(220 + i * step, 340, step - 6, 22, i < d.bars && d.bars <= count ? cyan : track);
    fit('XCC ' + raw(d.adv.state), 319, 263, 20, 151, muted);

    center('先行車  ' + d.lead + '   /   推定', 800, 36, 24, muted);
    center(d.distance === null ? '-- m' : Number(d.distance.toFixed(1)) + ' m', 800, 87, 49, cyan);
    center('gap ' + raw(d.gap) + '   gapX ' + raw(d.x) + '   状態 ' + raw(d.measurement), 800, 116, 19, muted);
    center('物体 ' + raw(d.objects.count), 520, 31, 20, muted);
    fit('車種 ' + raw(d.kind), 520, 57, 18, 164, muted);
    fit('ADV 距離 ' + raw(d.adv.distance), 520, 83, 17, 164, muted);
    center('操舵支援', 1064, 39, 22, muted);
    fit((d.assist ? '作動 ' : '') + raw(d.lsa), 1064, 72, 23, 188, d.assist ? green : white);
    const car = (x, y, w, color, braking) => {
        const box = (dx, dy, width, height, fill) => {
            const scale = n => Math.round(n * 0.75);
            rect(x + scale(dx), y + scale(dy), scale(width), scale(height), fill);
        };
        box(-w, 17, w * 2, 30, color);
        box(-w + 8, 8, w * 2 - 16, 12, color);
        box(-w + 13, 0, w * 2 - 26, 14, color);
        box(-w + 17, 5, w * 2 - 34, 12, panel);
        for (const edge of [-w + 4, w - 19]) {
            box(edge, 27, 15, 7, braking ? red : bg);
            box(edge, 47, 15, 5, track);
        }
        box(-10, 35, 20, 6, panel);
    };
    for (const side of ['Left', 'Right']) {
        const left = side === 'Left', dir = left ? -1 : 1;
        const key = side.toLowerCase(), line = d.lines[key], lane = d.lanes[side];
        const warn = d.direction === 3 || d.direction === (left ? 1 : 2);
        const change = d.lca[side], alert = typeof change === 'string' ? /^WARNING/.test(change) : change > 0;
        const color = warn ? orange : !line ? track : d.assist ? green : white;
        const offset = line ? Math.min(180, Math.max(70, Math.round(Math.abs(line.y) * 70))) : 130;
        const dashed = !line || line.dash || [1, 3, 'DASHED', 'DOTTED'].includes(line.type);
        for (let y = 136; y < 359; y++) {
            if (dashed && (y - 136) % 46 > 27) continue;
            const dx = Math.round(offset * (0.61 + (y - 136) / 550));
            rect(800 + dir * dx - 3, y, line || warn ? 7 : 3, 1, color);
        }
        const x = 800 + dir * 251;
        fit((left ? '左' : '右') + '境界 ' + (line ? line.y + ' / ' + raw(line.type) : '--'), x, 122, 19, 211, color);
        const obj = d.objects[key];
        if (obj) {
            const y = 253 - Math.round(Math.min(obj.x / 6000, 1) * 108);
            car(x, y, 36, cyan, ['ON', 2, 3].includes(obj.brake));
            fit('x ' + obj.x + '  y ' + raw(obj.y), x, y + 62, 18, 210, muted);
            fit('灯 ' + raw(obj.brake), x, y + 84, 16, 180, muted);
        }
        fit('隣 ' + (lane ? raw(lane.type) + '/' + lane.p : '--') + '  変更 ' + raw(change), x, 383, 18, 221, alert ? orange : muted);
    }
    const ego = d.objects.ego;
    if (d.distance !== null || (d.lead === '不明' && ego)) {
        const y = 215 - Math.round(Math.min(1, (d.distance === null ? ego.x / 100 : d.distance) / 80) * 83);
        car(800, y, 38, cyan, ego && ['ON', 2, 3].includes(ego.brake));
        rect(798, y + 44, 4, 288 - y - 44, track);
    }
    car(800, 302, 52, white, !!d.level);
    const departure = ['なし', '左', '右', '両側'][d.direction] || '';
    fit('逸脱 ' + departure + raw(d.lca.direction) + '   x ' + raw(ego && ego.x) + '  灯 ' + raw(ego && ego.brake), 800, 383, 19, 270, d.direction ? orange : muted);

    center('ブレーキ  ' + (d.level === null ? '--' : d.level ? 'オン' : 'オフ'), 1380, 53, 29);
    if (d.level !== null) {
        circle(1247, 94, 14, d.level ? red : muted);
        if (!d.level) circle(1247, 94, 10, panel);
        if (d.level !== -1) for (let i = 0; i < 3; i++) rect(1290 + i * 84, 80, 74, 28, i < d.level ? red : track);
    }
    fit('生値 ' + raw(d.sw) + ' / ' + raw(d.stage), 1380, 146, 20, 365, muted);
    rect(1200, 163, 360, 2, track);
    const label = ['予測なし', '不確実', '赤', '赤黄', '黄', '青', '青点滅', '右上矢印', '右下矢印'][d.light - 10];
    fit('信号機 ' + (label || '--') + '  ' + raw(d.event), 1380, 205, 25, 366, white);
    fit('カメラ灯色 ' + raw(d.lamp.color) + '  品質 ' + raw(d.lamp.quality), 1380, 238, 19, 360, muted);
    const signs = d.signs || ['--'];
    const meaning = signLabels[String(signs[0]).split(' ')[0]];
    fit('標識 ' + (meaning ? meaning + '  ' : '') + signs.join(' / '), 1380, 279, 24, 366, amber);
    rect(1200, 298, 360, 2, track);
    for (const pair of [[1280, '操舵角', d.steering], [1470, 'ヨー', d.yaw]]) {
        center(pair[1] + ' 生値', pair[0], 331, 20, muted);
        fit(raw(pair[2]), pair[0], 375, 36, 182, cyan);
    }

    fit(d.status, 106, 448, 22, 195, amber);
    center('状態 / 受信数', 106, 487, 19, muted);
    d.debug.forEach((line, i) => text(line, 222 + (i % 6) * 229, 424 + Math.floor(i / 6) * 28, 17, muted));
}

module.exports = { interpret, draw };
