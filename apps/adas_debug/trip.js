'use strict';

const pad = n => String(n).padStart(2, '0');
const hhmm = minutes => pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60);

function createTrip(start = new Date(), origin = process.hrtime()) {
    let vehicleStart;
    const localStart = hhmm(start.getHours() * 60 + start.getMinutes());
    function elapsedSeconds() {
        const [s, ns] = process.hrtime(origin);
        return s + ns / 1e9;
    }
    return {
        // Anchor once at receipt, including when capture starts well after launch.
        sync(seconds, elapsed = elapsedSeconds()) {
            if (vehicleStart !== undefined) return;
            const startSeconds = ((seconds - elapsed) % 86400 + 86400) % 86400;
            vehicleStart = hhmm(Math.floor(startSeconds / 60));
        },
        read(odo, elapsed = elapsedSeconds()) {
            return {
                odo, start: vehicleStart || localStart,
                duration: elapsed >= 3600000 ? '999h+' : hhmm(Math.floor(elapsed / 60)),
            };
        },
    };
}

module.exports = { createTrip };
