'use strict';

// Read data properties only. Never persist native structures or identifiers.
function member(obj, key) {
    if (!obj || typeof obj !== 'object') return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(obj, key);
    return descriptor && descriptor.value;
}
const number = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
const byte = v => Number.isInteger(v) && number(v, 0, 255);
function enumeration(v) {
    if (v && typeof v === 'object') {
        const name = member(v, 'name');
        return name === undefined ? member(v, 'value') : name;
    }
    return v;
}

function brakeDecoder(feed, config) {
    const sw = feed.id === 'brake';
    const key = sw ? 'dummy2' : 'statusBrakingDriver';
    const field = config.fields[feed.name].schema.e.find(f => f.n === key);
    if (!sw) {
        if (field.t !== 'UInt8' || field.bw !== 6) throw Error('Unexpected brake stage schema');
        return payload => {
            const raw = enumeration(member(payload, key));
            if (!byte(raw) || raw >= 64) return null;
            const level = raw >= 16 && raw < 32 ? [0, 1, 3, 7].indexOf(raw & 7) : -1;
            return { raw, level };
        };
    }
    const on = 'BLS_MINUS_BETAETIGUNG', off = 'KEINE_BLS_MINUS_BETAETIGUNG';
    const a = field.e[on], b = field.e[off];
    if (!Number.isInteger(a) || !Number.isInteger(b) || a === b) throw Error('Unknown BLS enum');
    return payload => {
        const raw = enumeration(member(payload, key));
        if (raw === a || raw === on) return { raw, on: true };
        if (raw === b || raw === off) return { raw, on: false };
        return null;
    };
}

// ADV broadcasts can wrap the actual structure in arrays or named arguments.
function walk(root, visit) {
    const visited = new Set();
    let budget = 1024;
    function scan(v, depth) {
        if (!v || typeof v !== 'object' || depth > 7 || visited.has(v) || ArrayBuffer.isView(v)) return;
        visited.add(v);
        if (visit(v)) return;
        for (const key of Object.keys(v).slice(0, 96)) {
            if (--budget < 0) break;
            scan(member(v, key), depth + 1);
        }
    }
    scan(root, 0);
}

const directions = ['NO_WARNING', 'WARNING_LEFT', 'WARNING_RIGHT', 'WARNING_BOTH_SIDES'];
const lights = ['AMPEL_OHNE_PRAEDIKTION', 'AMPEL_UNSICHER', 'AMPEL_ROT', 'AMPEL_ROT_GELB',
    'AMPEL_GELB', 'AMPEL_GRUEN', 'AMPEL_GRUEN_PULSIEREND', 'AMPEL_GRUEN_SCHILD_RECHTS_OBEN',
    'AMPEL_GRUEN_SCHILD_RECHTS_UNTEN'];
const signLabels = {
    SPEED_LIMIT: '速度', STOP: '一時停止', STOP_SIGN: '一時停止', YIELD: '譲れ', GIVE_WAY: '譲れ',
    DS_CHILDREN: '子供注意', DS_TRAFFIC_LIGHTS: '信号機あり', TRAFFIC_LIGHT_AHEAD: '信号機あり',
    NO_PASSING: '追越禁止', NO_OVERTAKING: '追越禁止',
};

function objects(root) {
    const out = {};
    walk(root, obj => {
        const pos = member(obj, 'objectPosition');
        if (!pos || member(obj, 'objectID') === undefined) return false;
        out.count = (out.count || 0) + 1;
        const lane = enumeration(member(member(obj, 'objectPrediction'), 'laneAssignment'));
        const side = ['left', 'ego', 'right'][typeof lane === 'string' ?
            ['LEFT', 'EGO', 'RIGHT'].indexOf(lane) : Number.isInteger(lane) ? lane - 2 : -1];
        const x = member(pos, 'x'), y = member(pos, 'y');
        if (!side || !number(x, 0, 19999) || (out[side] && out[side].x <= x)) return true;
        const car = { lane, x };
        if (number(y, -20000, 20000)) car.y = y;
        const brake = enumeration(member(member(obj, 'objectProperties'), 'brakeLight'));
        if (byte(brake) || brake === 'ON' || brake === 'OFF') car.brake = brake;
        out[side] = car;
        return true;
    });
    return out;
}

function boundaries(v) {
    const out = {};
    const qualifier = enumeration(member(v, 'eventDataQualifier'));
    if (qualifier !== undefined && ![0, 1, 'EVENT_DATA_AVAILABLE'].includes(qualifier)) return out;
    for (let i = 0; i < 4; i++) {
        const line = member(member(v, 'laneBoundaryFront'), i);
        const point = member(line, 'pointSegment1'), y = member(point, 'y');
        const status = enumeration(member(line, 'statusMeasurement'));
        const model = enumeration(member(line, 'modelQualifier'));
        const probability = member(line, 'existenceProbability');
        const named = x => typeof x === 'string' && !/INVALID|UNFILLED|NOT_AVAILABLE|UNKNOWN/.test(x);
        if ((!named(model) && ![0, 1].includes(model)) ||
            (!named(status) && (!byte(status) || status > 5)) ||
            (member(line, 'laneBoundaryInvalidFlags') & 1) ||
            !number(probability, 0.35, 1) || !number(y, -6, 6) || y === 0 ||
            (member(point, 'commonPoint2DInvalidFlags') & 3)) continue;
        const side = y < 0 ? 'left' : 'right';
        if (out[side] && Math.abs(out[side].y) <= Math.abs(y)) continue;
        const props = member(member(v, 'laneBoundaryPropertiesFront'), i);
        const info = member(props, 'typeInfo'), type = enumeration(member(info, 'type'));
        const item = { y, probability };
        if (byte(status)) item.status = status;
        if (!(member(info, 'laneBoundaryTypeInfoInvalidFlags') & 1) &&
            (byte(type) || ['DASHED', 'SOLID', 'DOTTED', 'DOUBLE', 'CURB'].includes(type))) item.type = type;
        const pattern = member(info, 'markingPattern');
        const dash = member(pattern, 'lengthMarking');
        if (!(member(pattern, 'markingPatternInvalidFlags') & 1) && number(dash, 0.3, 7)) item.dash = dash;
        out[side] = item;
    }
    return out;
}

function camera(v) {
    const n = member(member(v, 'trafficSignRecognition'), 'numberSigns');
    const mode = enumeration(member(v, 'extendedQualifier'));
    if (typeof mode === 'string' && mode !== 'NORMAL_OPERATION_MODE') return {};
    if (!byte(n) || n > 32 || ![0, 1, 'EVENT_DATA_AVAILABLE'].includes(enumeration(member(v, 'eventDataQualifier')))) return {};
    const found = [];
    for (let i = 0; i < n && found.length < 2; i++) {
        const sign = member(member(v, 'trafficSign'), i);
        const type = enumeration(member(sign, 'type'));
        const location = member(sign, 'location');
        if (member(location, 'locationInvalidFlags') || (!(typeof type === 'string' && Object.prototype.hasOwnProperty.call(signLabels, type)) && !byte(type))) continue;
        const value = member(sign, 'value');
        found.push(type === 'SPEED_LIMIT' && byte(value) ? type + ' ' + value : type);
    }
    return found.length ? { signs: found } : {};
}

function decode(id, v) {
    const out = {};
    if (id === 'objects') return objects(v);
    if (id === 'lines' || id === 'camera') {
        const name = id === 'lines' ? 'laneBoundaryFront' : 'trafficSign';
        let holder;
        walk(v, obj => {
            if (!holder && Array.isArray(member(obj, name))) holder = obj;
            return !!holder;
        });
        return id === 'lines' ? boundaries(holder) : camera(holder);
    }
    if (id === 'front') {
        const q = enumeration(member(v, 'qualifierEventDataFunctionFrontVehicle'));
        const oid = member(v, 'frontVehicleObjectID');
        if (q === 2 || q === 15 || (typeof q === 'string' && /NOT_AVAILABLE|UNBEFUELLT|INVALID/.test(q)) ||
            (oid !== undefined && (!byte(oid) || oid >= 250))) out.invalid = true;
        if (byte(q)) out.quality = q;
        return out;
    }
    walk(v, obj => {
        const get = key => enumeration(member(obj, key));
        function take(key, name, max) {
            const value = get(key);
            if (number(value, 0, max)) out[name] = value;
        }
        switch (id) {
        case 'velocity': take('speedVehicleCentreOfGravity', 'raw', 25600); break;
        case 'kind': {
            const type = get('frontVehicleExtendedObjectType');
            if (byte(type) || ['PKW', 'LKW', 'CAR', 'TRUCK', 'MOTORCYCLE'].includes(type)) out.type = type;
            break;
        }
        case 'dds2':
            take('ldmSetSpeedValue', 'set', 399);
            take('ldmSetSpeedColour', 'color', 2);
            if (get('ldmSetSpeedColour') === 'OFF') out.color = 0;
            break;
        case 'adv':
            take('assistedDrivingViewDispXcc', 'set', 399);
            take('assistedDrivingViewStateXcc', 'state', 255);
            take('assistedDrivingViewDispGapChoice', 'bars', 6);
            take('assistedDrivingViewACCTargetDistance', 'distance', 65535);
            break;
        case 'lateral': {
            const s = get('lsaState');
            if (byte(s) || (typeof s === 'string' && /^(FOLLOW|HOO_|LANECHANGEASSISTANT|EMERGENCYSTOPASSISTANT|ACTIVE_CONTROL|OFF|INACTIVE|STANDBY)[A-Z_0-9]{0,22}$/.test(s))) out.lsa = s;
            break;
        }
        case 'lca': {
            const dir = get('directionLaneDepartureWarning');
            if (byte(dir) || directions.includes(dir)) out.direction = dir;
            for (const side of ['Left', 'Right']) {
                const w = get('statusLaneChangeWarning' + side);
                if ((byte(w) && w < 255) || (typeof w === 'string' && /^(NO_)?WARNING[A-Z_0-9]{0,15}$/.test(w))) out[side] = w;
            }
            break;
        }
        case 'lanes':
            for (const side of ['Left', 'Right']) {
                const value = member(obj, 'lane' + side);
                const lane = Array.isArray(value) ? member(value, 0) : value;
                const p = member(lane, 'lane_existence_probability');
                const t = enumeration(member(lane, 'laneType'));
                if (number(p, 0, 1)) out[side] = { p, type: byte(t) || t === 'ONCOMING' ? t : undefined };
            }
            break;
        case 'light': {
            const code = get('dispForesightEvent');
            if (byte(code) || lights.includes(code)) out.code = code;
            break;
        }
        case 'lamp':
            take('trafficLightColor', 'color', 255);
            take('qualityRecognitionTrafficLight', 'quality', 255);
            break;
        }
    });
    return out;
}

module.exports = { member, walk, decode, brakeDecoder, directions, lights, signLabels };
