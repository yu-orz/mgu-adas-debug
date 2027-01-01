'use strict';

const INSTANCE = '1';
const FEEDS = [
    { id: 'acc', label: 'ACC', iface: 'de.bmw.infotainment.displaydataserver.DisplayDataServer',
        name: 'functionalLibraryData' },
    { id: 'sign', label: '標識', iface: 'de.bmw.dass.TrafficSignRecognition', name: 'TrafficSignRecognition', event: true,
        members: ['presentClassLimitSpeed', 'unitOfMeasurementSpeedLimit', 'presentWithdrawalLimitSpeed'], max: 255 },
    { id: 'gap', ttl: 1500, label: '車間', iface: 'de.bmw.dass.GapVehicleAhead', name: 'GapVehicleDrivingAhead',
        members: ['gapVehicleDrivingAhead', 'statusMeasurementVehicleDrivingAhead'], max: 65535 },
    { id: 'front', ttl: 1000, label: '前方', iface: 'de.bmw.dass.GapVehicleAhead', name: 'DataFrontVehicle',
        members: ['frontVehicleGapX'], max: 65535 },
    { id: 'steering', label: '操舵', iface: 'de.bmw.chassis.SteeringAngle', name: 'ActualSteeringAngleDriver', scalar: true },
    { id: 'yaw', label: 'ヨー', iface: 'de.bmw.infotainment.vehicle.CDS2', name: 'statusYawVelocityVehicle', scalar: true },
    { id: 'adv', label: 'ADV', iface: 'de.bmw.dass.AssistedDrivingViewFunctionInput',
        name: 'assistedDrivingViewFunctionInputIbVip', event: true },
    { id: 'lateral', ttl: 1500, label: '横方向', iface: 'de.bmw.dass.pad.communication.AssistedDrivingViewLateralFunctionInput',
        name: 'lateralFunctionInputAssistedDrivingView', event: true },
    { id: 'lca', ttl: 1000, label: 'LCA', iface: 'de.bmw.dass.driverassistanceapplications.AssistedDrivingViewLateralCollisionAvoidance',
        name: 'assistedDrivingViewLcaInput', event: true },
    { id: 'objects', ttl: 1000, label: '物体', iface: 'de.bmw.dass.pad.communication.ObjectListSuAAR',
        name: 'suAARObjectList', event: true },
    { id: 'brake', label: 'スイッチ', iface: 'de.bmw.powertrain.Powertrain',
        name: 'InformationVehicleDrive', ttl: 1000, brake: true },
    { id: 'stage', label: '制動段', iface: 'de.bmw.chassis.VehicleStabilizationManagement',
        name: 'StabilizationManagement', ttl: 500, brake: true },
    { id: 'velocity', label: '車速', iface: 'de.bmw.infotainment.vehicle.Vehicle2',
        name: 'statusCarSpeed2', ttl: 1500 },
    { id: 'dds2', label: '設定速', iface: 'de.bmw.infotainment.displaydata.DisplayDataServer2',
        name: 'functionalLibraryData', ttl: 10000 },
    { id: 'lines', label: '境界', iface: 'de.bmw.environmentalmodel.LaneBoundaries',
        name: 'LaneBoundaries', ttl: 1000, event: true },
    { id: 'lanes', label: '隣車線', iface: 'de.bmw.environmentalmodel.Lanes',
        name: 'LanesDetection', ttl: 1000, event: true },
    { id: 'camera', label: 'カメラ', iface: 'de.bmw.environmentalmodel.SignRecognitionFrontCamera',
        name: 'TrafficSignRecognitionFrontCamera', ttl: 1500, event: true },
    { id: 'light', label: '信号機', iface: 'de.bmw.dass.driverassistanceapplications.TrafficSignDisplayControl',
        name: 'displayForesight', ttl: 1500 },
    { id: 'lamp', label: '灯色', iface: 'de.bmw.environmentalmodel.TrafficLightRecognitionFrontCameraLegacy',
        name: 'RecognitionTrafficLightCamera', ttl: 1000, event: true },
    { id: 'kind', label: '車種', iface: 'de.bmw.dass.GapVehicleAhead',
        name: 'DataFrontVehicleExtended', ttl: 1000 },
    { id: 'odo', label: 'ODO', iface: 'de.bmw.infotainment.KombiIF', name: 'statusRangeTankStatus',
        members: ['mileageKilometre'], max: 16777214, ttl: Infinity },
    { id: 'clock', label: 'TIME', iface: 'de.bmw.infotainment.KombiIF', name: 'statusShowTimeDate',
        members: ['displayHour', 'displayMinute', 'displaySecond', 'statusDisplayClockTimeDate',
            'displayDateYear', 'displayDateMonth', 'displayDateDay'] },
];

function packagedFeeds(manifest) {
    const declared = manifest && manifest.proxies;
    return FEEDS.filter((feed) => {
        const entry = declared && declared[feed.iface];
        if (!entry || (entry.instances !== INSTANCE &&
            !(Array.isArray(entry.instances) && entry.instances.includes(INSTANCE)))) return false;
        return feed.event ? Array.isArray(entry.broadcasts) && entry.broadcasts.includes(feed.name) :
            !!entry.attributes && entry.attributes[feed.name] === 's';
    });
}

const { member, decode, brakeDecoder } = require('./decode');

function unsigned(v, max) { return Number.isInteger(v) && v >= 0 && v <= max; }

function accFields(payload) {
    const acc = member(payload, 'activeCruiseControl');
    const symbol = member(acc, 'symbolACC');
    const nestedBars = member(acc, 'bars');
    const bars = unsigned(nestedBars, 255) ? nestedBars : member(payload, 'accBarsHUD');
    const result = {};
    if (typeof acc === 'boolean' || unsigned(acc, 255)) result.activeCruiseControl = acc === 0 ? 0 : acc;
    if (typeof symbol === 'boolean' || unsigned(symbol, 255) || symbol === 'LDM_CAR_OFF') result.symbolACC = symbol;
    if (unsigned(bars, 255)) result.bars = bars;
    const set = member(payload, 'cruiseCtrlSpeedHUD');
    if (unsigned(set, 999)) result.set = set;
    return Object.keys(result).length ? result : null;
}

function sample(feed, payload, decoder) {
    const object = payload !== null && typeof payload === 'object';
    if (feed.scalar) {
        // No public fixed struct member layout. Record structured receipts without inspecting them.
        if (object) return {};
        if (typeof payload === 'number' && Number.isFinite(payload) && payload >= -65536 && payload <= 65535) {
            return { raw: payload };
        }
        return null;
    }
    try {
        if (!object) return null;
        if (feed.brake) return decoder ? decoder(payload) : null;
        if (!feed.members && feed.id !== 'acc') return decode(feed.id, payload);
        if (Array.isArray(payload)) return null;
        if (feed.id === 'acc') return accFields(payload);
        if (feed.id === 'clock') {
            const [h, m, s = 0, status, year, month, day] = feed.members.map(key => member(payload, key));
            // Reject uninitialized date structs, but accept time-only notifications.
            if (year !== undefined || month !== undefined || day !== undefined) {
                if (!unsigned(year, 2099) || year < 2020 || !unsigned(month, 12) || !month ||
                    !unsigned(day, 31) || !day || new Date(Date.UTC(year, month - 1, day)).getUTCDate() !== day) return null;
            }
            if (!unsigned(h, 23) || !unsigned(m, 59) || !unsigned(s, 59) ||
                (status !== undefined && !unsigned(status, 14))) return null;
            return { seconds: h * 3600 + m * 60 + s };
        }
        const values = feed.id === 'front' ? decode('front', payload) : {};
        for (const name of feed.members) {
            const v = member(payload, name);
            if (unsigned(v, feed.max)) values[name] = v === 0 ? 0 : v;
        }
        return Object.keys(values).length ? values : null;
    } catch (e) { return null; }
}

// One proxy per interface, independent outcome per event.
// on() registers a notifier without an initial getter.
function subscribeFeedGroup(signals, feeds, receive, status) {
    let proxy, cancelled = false, closing, cleanupUnknown = false;
    const ready = Promise.resolve().then(async () => {
        if (cancelled) return;
        proxy = await signals.proxy(feeds[0].iface, INSTANCE);
        if (!proxy || typeof proxy.shutdown !== 'function') {
            cleanupUnknown = true;
            throw new Error('Missing proxy shutdown');
        }
        if (cancelled) return;
        if (feeds[0].brake) {
            const feed = feeds[0];
            // Keep raw notifications even if this vehicle has a different schema.
            let decoder;
            try { decoder = brakeDecoder(feed, signals.loadConfig(feed.iface)); }
            catch (e) { decoder = null; }
            return signals.watch(proxy, feed.name,
                value => { if (!cancelled) receive(feed, value, decoder); },
                () => { if (!cancelled) receive(feed, null, decoder, true); }
            ).then(() => { if (!cancelled) status(feed, true, false, !decoder); });
        }
        return Promise.all(feeds.map((feed) => Promise.resolve().then(() => {
            if (!cancelled) return signals.on(proxy, feed.name, (payload) => { if (!cancelled) receive(feed, payload); });
        }).then(() => { if (!cancelled) status(feed, true); }, () => { if (!cancelled) status(feed, false); })));
    }).catch((error) => {
        if (error && error.code === 'ADAS_PROXY_CLEANUP_UNKNOWN') cleanupUnknown = true;
        if (!cancelled) feeds.forEach((feed) => status(feed, false, cleanupUnknown));
    });
    return {
        shutdown() {
            cancelled = true;
            if (!closing) closing = ready.then(() => {
                if (cleanupUnknown) throw new Error('Proxy cleanup is unconfirmed');
                if (proxy) return proxy.shutdown();
            });
            return closing;
        },
    };
}

module.exports = { INSTANCE, FEEDS, packagedFeeds, sample, subscribeFeedGroup };
