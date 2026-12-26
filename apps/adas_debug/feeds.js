'use strict';

const INSTANCE = '1';
const FEEDS = [
    { id: 'acc', label: 'ACC display', iface: 'de.bmw.infotainment.displaydataserver.DisplayDataServer',
        name: 'functionalLibraryData' },
    { id: 'sign', label: 'Speed-limit sign', iface: 'de.bmw.dass.TrafficSignRecognition', name: 'TrafficSignRecognition', event: true,
        members: ['presentClassLimitSpeed', 'unitOfMeasurementSpeedLimit', 'presentWithdrawalLimitSpeed'], max: 255 },
    { id: 'gap', label: 'Lead gap', iface: 'de.bmw.dass.GapVehicleAhead', name: 'GapVehicleDrivingAhead',
        members: ['gapVehicleDrivingAhead', 'statusMeasurementVehicleDrivingAhead'], max: 65535 },
    { id: 'front', label: 'Front vehicle', iface: 'de.bmw.dass.GapVehicleAhead', name: 'DataFrontVehicle',
        members: ['frontVehicleGapX'], max: 65535 },
    { id: 'steering', label: 'Steering', iface: 'de.bmw.chassis.SteeringAngle', name: 'ActualSteeringAngleDriver', scalar: true },
    { id: 'yaw', label: 'Yaw', iface: 'de.bmw.infotainment.vehicle.CDS2', name: 'statusYawVelocityVehicle', scalar: true },
    { id: 'adv', label: 'ADV function', iface: 'de.bmw.dass.AssistedDrivingViewFunctionInput',
        name: 'assistedDrivingViewFunctionInputIbVip', event: true, candidate: true },
    { id: 'lateral', label: 'ADV lateral', iface: 'de.bmw.dass.pad.communication.AssistedDrivingViewLateralFunctionInput',
        name: 'lateralFunctionInputAssistedDrivingView', event: true, candidate: true },
    { id: 'lca', label: 'ADV lateral collision', iface: 'de.bmw.dass.driverassistanceapplications.AssistedDrivingViewLateralCollisionAvoidance',
        name: 'assistedDrivingViewLcaInput', event: true, candidate: true },
    { id: 'objects', label: 'ADV object list', iface: 'de.bmw.dass.pad.communication.ObjectListSuAAR',
        name: 'suAARObjectList', event: true, candidate: true },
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

function member(obj, name) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
    const d = Object.getOwnPropertyDescriptor(obj, name);
    return d && Object.prototype.hasOwnProperty.call(d, 'value') ? d.value : undefined;
}

function unsigned(v, max) { return Number.isInteger(v) && v >= 0 && v <= max; }

function accFields(payload) {
    const acc = member(payload, 'activeCruiseControl');
    if (typeof acc === 'boolean' || unsigned(acc, 255)) return { activeCruiseControl: acc === 0 ? 0 : acc };
    const symbol = member(acc, 'symbolACC');
    const nestedBars = member(acc, 'bars');
    const bars = unsigned(nestedBars, 255) ? nestedBars : member(payload, 'accBarsHUD');
    const result = {};
    if (typeof symbol === 'boolean' || unsigned(symbol, 255) || symbol === 'LDM_CAR_OFF') result.symbolACC = symbol;
    if (unsigned(bars, 255)) result.bars = bars;
    return Object.keys(result).length ? result : null;
}

function sample(feed, payload) {
    const object = payload !== null && typeof payload === 'object';
    if (feed.candidate || feed.scalar) {
        // No public fixed struct member layout. Record structured receipts without inspecting them.
        if (object) return {};
        if (typeof payload === 'number' && Number.isFinite(payload) && payload >= -65536 && payload <= 65535) {
            return feed.scalar ? { raw: payload } : {};
        }
        return null;
    }
    try {
        if (!object || Array.isArray(payload)) return null;
        if (feed.id === 'acc') return accFields(payload);
        const values = {};
        for (const name of feed.members) {
            const v = member(payload, name);
            if (unsigned(v, feed.max)) values[name] = v === 0 ? 0 : v;
        }
        return Object.keys(values).length ? values : null;
    } catch (e) { return null; }
}

// One proxy per interface, independent outcome per event. The pinned toolkit's
// on() registers a notifier without watch()'s automatic getter.
function subscribeFeedGroup(signals, feeds, receive, status) {
    let proxy, cancelled = false, closing, cleanupUnknown = false;
    const ready = Promise.resolve().then(() => {
        if (!cancelled) return signals.proxy(feeds[0].iface, INSTANCE);
    }).then((handle) => {
        proxy = handle;
        if (cancelled) return;
        if (!proxy || typeof proxy.shutdown !== 'function') throw new Error('Missing proxy shutdown');
        return Promise.all(feeds.map((feed) => Promise.resolve().then(() => {
            if (!cancelled) return signals.on(proxy, feed.name, (payload) => { if (!cancelled) receive(feed, payload); });
        }).then(() => { if (!cancelled) status(feed, true); }, () => { if (!cancelled) status(feed, false); })));
    }).catch((error) => {
        cleanupUnknown = !!error && error.code === 'ADAS_PROXY_CLEANUP_UNKNOWN';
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

function format(feed, values) {
    if (!Object.keys(values).length) return 'Receipt only';
    const present = (v) => v === undefined ? '-' : v;
    if (feed.id === 'acc') return values.activeCruiseControl !== undefined ? 'Raw ' + values.activeCruiseControl :
        'Raw symbol ' + present(values.symbolACC) + ' / bars ' + present(values.bars);
    if (feed.id === 'sign') {
        const { presentClassLimitSpeed: cls, unitOfMeasurementSpeedLimit: unit, presentWithdrawalLimitSpeed: wd } = values;
        if (Number.isInteger(cls) && cls > 0 && cls <= 30 && cls !== 29 && wd === 1 && (unit === 0 || unit === 1)) {
            return cls * 5 + (unit === 0 ? ' km/h' : ' mph') + ' sign';
        }
        return 'Raw class ' + present(cls) + ', unit ' + present(unit) + ', withdrawal ' + present(wd);
    }
    if (feed.id === 'gap') return 'Raw gap ' + present(values.gapVehicleDrivingAhead) +
        ' / status ' + present(values.statusMeasurementVehicleDrivingAhead);
    if (feed.id === 'front') return 'Raw X gap ' + values.frontVehicleGapX;
    return 'Raw ' + values.raw;
}

module.exports = { INSTANCE, FEEDS, packagedFeeds, sample, subscribeFeedGroup, format };
