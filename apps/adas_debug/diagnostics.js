'use strict';

const { member, walk, lights, directions, signLabels } = require('./decode');

// Raw fields before validity/scale checks. Never copy a native object, its
// arbitrary keys, or free-form strings. See README for public signal sources.
const fields = {
    acc: 'activeCruiseControl symbolACC bars accBarsHUD cruiseCtrlSpeedHUD',
    front: 'frontVehicleGapX qualifierEventDataFunctionFrontVehicle',
    steering: 'actualValueSteeringAngleDriver',
    yaw: 'yawVelocityVehicle',
    adv: 'assistedDrivingViewDispXcc assistedDrivingViewStateXcc assistedDrivingViewDispGapChoice assistedDrivingViewACCTargetDistance',
    lateral: 'lsaState',
    lca: 'directionLaneDepartureWarning statusLaneChangeWarningLeft statusLaneChangeWarningRight',
    objects: 'objectPosition.x objectPosition.y objectPrediction.laneAssignment objectProperties.brakeLight',
    brake: 'dummy2',
    stage: 'statusBrakingDriver statusUnitRunDSC qualifierFunctionABS qualifierFunctionASC qualifierFunctionFDR',
    velocity: 'speedVehicleCentreOfGravity',
    dds2: 'ldmSetSpeedValue ldmSetSpeedColour',
    lines: 'eventDataQualifier pointSegment1.y modelQualifier statusMeasurement existenceProbability typeInfo.type',
    lanes: 'laneType lane_existence_probability',
    camera: 'eventDataQualifier numberSigns trafficSign.0.type trafficSign.0.value',
    light: 'dispForesightEvent',
    lamp: 'trafficLightColor qualityRecognitionTrafficLight',
    kind: 'frontVehicleExtendedObjectType',
};
const names = new Set(lights.concat(directions, Object.keys(signLabels), [
    'BLS_MINUS_BETAETIGUNG', 'KEINE_BLS_MINUS_BETAETIGUNG', 'LDM_CAR_OFF',
    'ON', 'OFF', 'LEFT', 'RIGHT', 'EGO', 'EVENT_DATA_AVAILABLE', 'FOLLOW',
    'INACTIVE', 'STANDBY', 'CAR', 'TRUCK', 'PKW', 'LKW', 'MOTORCYCLE', 'ONCOMING',
    'DASHED', 'SOLID', 'DOTTED', 'DOUBLE', 'CURB',
]));

function primitive(v) {
    return typeof v === 'boolean' || (Number.isFinite(v) && Math.abs(v) <= 4294967295) || names.has(v);
}

const selectors = new Map();
function rawSample(feed, payload) {
    const out = {};
    try {
        if (primitive(payload)) return { scalar: payload };
        if (!selectors.has(feed.id)) {
            const keys = (fields[feed.id] || '').split(' ').filter(Boolean).concat(feed.members || []);
            selectors.set(feed.id, keys.map(key => ({ key, path: key.split('.') })));
        }
        const keys = selectors.get(feed.id);
        walk(payload, obj => {
            for (const { key, path } of keys) {
                let value = path.reduce(member, obj);
                if (value && typeof value === 'object') {
                    const code = member(value, 'value');
                    value = primitive(code) ? code : member(value, 'name');
                }
                if (!primitive(value)) continue;
                if (out[key] === undefined) out[key] = value;
                else if (!Array.isArray(out[key])) out[key] = [out[key], value];
                else if (out[key].length < 4) out[key].push(value);
            }
        });
    } catch (e) { /* malformed native payload */ }
    return out;
}

// Display heuristics may accept unknown enum prefixes. Keep only exact names on disk.
function safeValue(key, value) {
    return key !== 'feed' && typeof value === 'string' && !names.has(value) ? undefined : value;
}
module.exports = { rawSample, safeValue };
