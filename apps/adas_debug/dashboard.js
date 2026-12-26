'use strict';

const { FEEDS } = require('./feeds');
const bg = 0x071322, panel = 0x102337, track = 0x324a60;
const white = 0xf3f8ff, muted = 0xa9bfd5, cyan = 0x58deff, amber = 0xffcf77;
const raw = v => v === undefined ? '--' : String(v);
const phases = { idle: '開始待ち', running: '購読中', stopping: '停止中', stopped: '停止済み' };
const errors = { log: 'ログ保存失敗', close: '解除未確認・再開不可' };

function interpret(summary) {
    const live = summary.phase === 'running';
    const data = {};
    let status = errors[summary.error] || phases[summary.phase];
    const debug = FEEDS.map(({ id, label }, i) => {
        const row = summary.feeds[i];
        if (id === 'acc' && row.health === 'omitted') status = 'ACC宣言なし';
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
    const valid = [x, gap].filter(v => v !== undefined && v !== 65535);
    const lead = !valid.length || (valid.includes(0) && valid.some(v => v > 0)) ? '不明' :
        valid[0] === 0 ? 'なし' : 'あり';
    const acc = data.acc;
    const code = acc.symbolACC === undefined ? acc.activeCruiseControl : acc.symbolACC;
    const state = [0, false, 'LDM_CAR_OFF'].includes(code) ? 'オフ' :
        [1, true].includes(code) ? 'オン' : '不明';
    const { presentClassLimitSpeed: cls, unitOfMeasurementSpeedLimit: unit, presentWithdrawalLimitSpeed: wd } = data.sign;
    const speed = cls > 0 && cls <= 30 && cls !== 29 && wd === 1 && (unit === 0 || unit === 1) ? cls * 5 : null;
    return {
        status,
        lead, gap, x, measurement: data.gap.statusMeasurementVehicleDrivingAhead,
        distance: lead === 'あり' ? valid[0] : null,
        state, code, bars: acc.bars, speed, cls, unit, wd,
        steering: data.steering.raw, yaw: data.yaw.raw, debug,
    };
}

function draw(cv, d) {
    const { rect, text, circle } = cv;
    rect(0, 0, 1600, 520, bg);
    rect(24, 16, 572, 386, panel);
    rect(610, 16, 350, 386, panel);
    rect(974, 16, 268, 386, panel);
    rect(1256, 16, 320, 386, panel);

    text('先行車', 52, 69, 34, white);
    text('推定', 176, 68, 23, amber);
    text(d.lead, 50, 151, 70, d.lead === 'あり' ? cyan : white);
    text('車間生値  単位未確認', 52, 213, 23, muted);
    text('gap', 52, 269, 28, muted);
    text(raw(d.gap), 144, 270, 43, white);
    text('gapX', 52, 328, 28, muted);
    text(raw(d.x), 144, 329, 43, white);
    text('測定状態  ' + raw(d.measurement), 52, 377, 23, muted);

    function car(y, color) {
        rect(419, y, 72, 60, color);
        rect(411, y + 20, 88, 36, color);
        rect(427, y + 6, 56, 17, bg);
        rect(418, y + 38, 15, 7, bg);
        rect(477, y + 38, 15, 7, bg);
    }
    for (let y = 45; y < 330; y += 48) {
        rect(359, y, 5, 30, track);
        rect(546, y, 5, 30, track);
    }
    car(274, white);
    text('自車', 455, 377, 23, muted, true);
    if (d.distance !== null) {
        const y = 192 - Math.round(144 * Math.min(1, d.distance / 200));
        car(y, cyan);
        rect(452, y + 68, 6, 198 - y, cyan);
    }

    text('ACC', 643, 69, 34, white);
    text('表示推定', 743, 68, 23, amber);
    text(d.state, 785, 155, 67, d.state === 'オン' ? cyan : white, true);
    text('生値  ' + raw(d.code), 785, 202, 22, muted, true);
    text('設定車間', 643, 265, 29, white);
    const bars = d.bars <= 4 ? d.bars : null;
    text(bars === null ? '--' : bars + ' 段', 875, 265, 32, cyan, true);
    for (let i = 0; i < 4; i++) rect(644 + i * 73, 293, 63, 29, i < bars ? cyan : track);
    text('バー生値  ' + raw(d.bars), 643, 377, 23, muted);

    text('制限速度', 1108, 69, 33, white, true);
    circle(1108, 192, 97, d.speed ? 0xf34c4c : track);
    circle(1108, 192, 83, d.speed ? white : panel);
    text(d.speed || '--', 1108, 217, 72, d.speed ? bg : muted, true);
    text(d.speed ? (d.unit === 0 ? 'km/h' : 'mph') + '  推定' : '判定待ち', 1108, 329, 25, amber, true);
    text('生値 ' + [d.cls, d.unit, d.wd].map(raw).join('/'), 1108, 377, 22, muted, true);

    function motion(label, v, range, y) {
        text(label, 1282, y, 31, white);
        text('推定', 1502, y, 22, amber);
        const value = v === undefined ? '--' : (v > 0 ? '+' : '') + Number(v.toFixed(2));
        text(value, 1416, y + 64, value.length > 7 ? 42 : 54, cyan, true);
        rect(1286, y + 84, 260, 10, track);
        if (v !== undefined) {
            const dx = Math.round(130 * Math.max(-1, Math.min(1, v / range)));
            if (dx) rect(1416 + Math.min(0, dx), y + 84, Math.abs(dx), 10, cyan);
        }
        rect(1414, y + 78, 4, 22, white);
        text('生値  ' + raw(v), 1416, y + 131, 19, muted, true);
    }
    motion('操舵角', d.steering, 180, 57);
    motion('ヨー', d.yaw, 30, 247);

    text(d.status, 36, 452, 21, amber);
    text('状態 / 受信数', 36, 493, 20, muted);
    d.debug.forEach((line, i) => text(line, 238 + (i % 5) * 270, i < 5 ? 452 : 493, 21, muted));
}

module.exports = { interpret, draw };
