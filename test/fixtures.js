'use strict';

function loadConfig(iface) {
    return { iface, fields: {
        InformationVehicleDrive: { schema: { e: [{ n: 'dummy2', e: {
            BLS_MINUS_BETAETIGUNG: 7, KEINE_BLS_MINUS_BETAETIGUNG: 2,
        } }] } },
        StabilizationManagement: { schema: { e: [{ n: 'statusBrakingDriver', t: 'UInt8', bw: 6 }] } },
    } };
}
const line = y => ({ pointSegment1: { y, commonPoint2DInvalidFlags: 0 }, modelQualifier: 0,
    statusMeasurement: 1, existenceProbability: 0.95 });
const samples = {
    odo: { mileageKilometre: 23817, vin: 'SYNTHETIC_TEST_ID' },
    clock: { displayHour: 9, displayMinute: 42, displaySecond: 45, statusDisplayClockTimeDate: 0 },
    brake: { dummy2: 7 }, stage: { statusBrakingDriver: 19 },
    velocity: { speedVehicleCentreOfGravity: 2624 },
    dds2: { ldmSetSpeed: { ldmSetSpeedValue: 50, ldmSetSpeedColour: 1 } },
    adv: [{ assistedDrivingViewStateXcc: 1, assistedDrivingViewDispXcc: 49 }],
    lateral: { wrapped: { lsaState: 5 } },
    lca: { directionLaneDepartureWarning: 2, statusLaneChangeWarningLeft: 0, statusLaneChangeWarningRight: 1 },
    objects: [2, 3, 4].map((laneAssignment, i) => ({ objectID: 81234 + i,
        objectPosition: { x: [3100, 2850, 840][i], y: [335, 0, -365][i] },
        objectProperties: { brakeLight: i === 1 ? 2 : 0 }, objectPrediction: { laneAssignment } })),
    lines: { eventDataQualifier: 1, laneBoundaryFront: [line(-1.95), line(1.55)],
        laneBoundaryPropertiesFront: [{ typeInfo: { type: 1, markingPattern: { lengthMarking: 3 } } }, { typeInfo: { type: 2 } }] },
    lanes: { laneLeft: [{ laneType: 1, lane_existence_probability: 0.95 }], laneRight: { laneType: 1, lane_existence_probability: 0.8 } },
    light: { dispForesightEvent: 12 }, lamp: { trafficLightColor: 1, qualityRecognitionTrafficLight: 90 },
    camera: { eventDataQualifier: 'EVENT_DATA_AVAILABLE', trafficSignRecognition: { numberSigns: 1 },
        trafficSign: [{ type: 'DS_CHILDREN' }] },
    kind: { frontVehicleExtendedObjectType: 1 },
};
module.exports = { loadConfig, samples };
