'use strict';

const fs = require('fs');
const path = require('path');
const { FEEDS, INSTANCE } = require('./feeds');
const { PER_FEED } = require('./capture');

const { safeValue } = require('./diagnostics');
const NAME = 'adas-capture.json';
const TMP = '.adas-capture.tmp';
const MAX_BYTES = 64 * 1024;
const MAINAPP_UID = 12201; // Pinned toolkit's documented OAP directory owner.
const CRASH_TEMP_MS = 30000;

function appDataPermissions(info, uid, gid) {
    return info.isDirectory() && !(info.mode & 0o002) &&
        (!(info.mode & 0o020) || info.gid === gid) &&
        (info.uid === uid || (info.uid === MAINAPP_UID && info.gid === gid));
}

function openTemp(temp) {
    try { return fs.openSync(temp, 'wx', 0o600); }
    catch (e) {
        if (e.code !== 'EEXIST') throw e;
        // Single app writer. Recover only a sufficiently old, private regular
        // file owned by this app; never dereference or unlink a symlink.
        const old = fs.lstatSync(temp);
        if (!old.isFile() || old.uid !== process.geteuid() || old.nlink !== 1 ||
            (old.mode & 0o077) || Date.now() - old.mtimeMs < CRASH_TEMP_MS) throw e;
        const again = fs.lstatSync(temp);
        if (!again.isFile() || again.ino !== old.ino || again.dev !== old.dev || again.mtimeMs !== old.mtimeMs) throw e;
        fs.unlinkSync(temp);
        return fs.openSync(temp, 'wx', 0o600);
    }
}

function createLog(dir, expected) {
    return (records, sources) => {
        if (typeof dir !== 'string' || path.resolve(dir) !== expected || fs.realpathSync(dir) !== expected) {
            throw new Error('App data directory unavailable');
        }
        const info = fs.statSync(expected);
        if (!appDataPermissions(info, process.geteuid(), process.getegid())) throw new Error('App data directory unavailable');
        if (records.length > FEEDS.length * PER_FEED) throw new Error('Log record limit exceeded');
        const header = JSON.stringify({
            schema: 2, sources,
            sourceDefinitions: FEEDS.map(({ id, iface, name }) => ({ id, iface, name, instance: INSTANCE })),
        }).slice(0, -1) + ',"records":[';
        // Retain the newest complete records when large object/lane samples fill the file.
        const tail = ']}\n';
        let bytes = Buffer.byteLength(header + tail);
        if (bytes > MAX_BYTES) throw new Error('Log header limit exceeded');
        const rows = [];
        for (let i = records.length - 1; i >= 0; i--) {
            const { feed, receivedAtMs, raw, values } = records[i];
            const row = JSON.stringify({ feed, receivedAtMs, raw, values }, safeValue);
            bytes += Buffer.byteLength(row) + (rows.length ? 1 : 0);
            if (bytes > MAX_BYTES) break;
            rows.push(row);
        }
        const data = header + rows.reverse().join(',') + tail;
        const target = path.join(expected, NAME);
        const temp = path.join(expected, TMP);
        // Exclusive fixed temp path: no symlink following or per-crash file buildup.
        const fd = openTemp(temp);
        let created;
        let committed = false;
        try {
            try {
                created = fs.fstatSync(fd);
                fs.writeFileSync(fd, data, 'utf8');
            } finally { fs.closeSync(fd); }
            fs.renameSync(temp, target);
            committed = true;
            return data;
        } finally {
            if (!committed && created) {
                try {
                    const file = fs.lstatSync(temp);
                    if (file.isFile() && file.ino === created.ino && file.dev === created.dev) fs.unlinkSync(temp);
                } catch (e) {}
            }
        }
    };
}

module.exports = { createLog, appDataPermissions, NAME, TMP, MAX_BYTES };
