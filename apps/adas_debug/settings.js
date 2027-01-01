'use strict';

const prefix = 'https://';
const pairHost = 'mgu-debug.p-yamasoft.jp';
const pairBase = prefix + pairHost + '/pair';
function endpoint(value) {
    if (typeof value !== 'string' || value.length > 128 ||
        !/^https:\/\/[a-zA-Z0-9.-]+(:[0-9]{1,5})?(\/[a-zA-Z0-9._~/-]*)?$/.test(value)) return null;
    try {
        const url = new (require('url').URL)(value);
        return url.hostname && url.port !== '0' ? url : null;
    } catch (e) { return null; }
}

function isPairedUrl(url) {
    return url.hostname === pairHost && url.pathname.startsWith('/ingest/adas/');
}

function post(url, body) {
    return request(url, body, false);
}

function postJson(url, body) {
    return request(url, typeof body === 'string' ? body : JSON.stringify(body), true);
}

function request(url, body, readJson) {
    return new Promise((resolve, reject) => {
        let timer;
        function fail() {
            clearTimeout(timer);
            reject(new Error('network'));
        }
        const req = require('https').request({
            hostname: url.hostname, port: url.port || 443, path: url.pathname,
            method: 'POST', rejectUnauthorized: true,
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
        }, res => {
            const ok = res.statusCode >= 200 && res.statusCode < 300;
            if (!readJson || !ok) {
                clearTimeout(timer);
                resolve(readJson ? null : ok);
                res.destroy();
                return;
            }
            let size = 0;
            const chunks = [];
            res.on('error', fail);
            res.on('aborted', fail);
            res.on('data', chunk => {
                size += Buffer.byteLength(chunk);
                if (size > 16 * 1024) {
                    clearTimeout(timer);
                    resolve(null);
                    res.destroy();
                    return;
                }
                chunks.push(Buffer.from(chunk));
            });
            res.on('end', () => {
                clearTimeout(timer);
                try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
                catch (e) { resolve(null); }
            });
        });
        timer = setTimeout(() => { reject(new Error('timeout')); req.destroy(); }, 10000);
        req.on('error', fail);
        req.end(body);
    });
}

// Match legacy booleans strictly. Kit aliases coerce keys to strings.
function gapTarget(value) {
    if (value === true || value === 'map') return 'map';
    return value === 'hud' ? 'hud' : 'off';
}

function clusterItems(value) {
    return value === 'trip' || value === 'both' ? value : 'gap';
}

function wireSettings(ctx, stop, snapshot, send = post, pair = {}) {
    const { ui, settings } = ctx;
    const result = msg => ui.text('RESULT', msg);
    const current = () => settings.get('uploadUrl');
    function destination() {
        const value = current();
        const url = endpoint(value);
        return ui.text('DESTINATION', url ? '設定済み（' + url.hostname + '）' :
            (value ? 'URL が無効です' : '送信先未設定'));
    }
    const labels = { off: 'オフ', map: 'メーター（map）', hud: 'HUD' };
    const gap = () => gapTarget(settings.get('clusterGap'));
    const showGap = () => ui.text('BTN_GAP', '表示先　' + labels[gap()]);
    ui.onClick('BTN_GAP', () => {
        const next = { off: 'map', map: 'hud', hud: 'off' };
        settings.set('clusterGap', next[gap()], 'user');
        return showGap();
    });
    const items = () => clusterItems(settings.get('clusterItems'));
    const itemLabels = { gap: '距離', trip: 'オド＋開始・経過', both: '両方' };
    const showItems = () => ui.text('BTN_ITEMS', '表示項目　' + itemLabels[items()]);
    ui.onClick('BTN_ITEMS', () => {
        settings.set('clusterItems', { gap: 'trip', trip: 'both', both: 'gap' }[items()], 'user');
        return showItems();
    });
    let busy = false;
    ui.onClick('BTN_SETTINGS', async () => {
        stop();
        await showGap();
        await showItems();
        await destination();
        return ui.open('SETTINGS');
    });
    ui.onClick('BTN_PAIR', async () => {
        if (busy) return;
        busy = true;
        const postPair = pair.postJson || postJson;
        const delay = pair.delay || (ms => new Promise(resolve => setTimeout(resolve, ms)));
        const now = pair.now || Date.now;
        const failure = 'ペアリング失敗。もう一度お試しください（停車中のみ）';
        const expired = 'ペアリング期限切れ／失敗。もう一度お試しください';
        try {
            await result('ペアリング開始中…');
            const started = now();
            const info = await postPair(endpoint(pairBase + '/start'), { app: 'adas' });
            if (!info || info.ok !== true || typeof info.pairing_id !== 'string' ||
                !info.pairing_id.length || info.pairing_id.length > 128 ||
                typeof info.code !== 'string' || !/^\d{6}$/.test(info.code)) return result(failure);
            const seconds = Number.isFinite(info.expires_in) ?
                Math.max(1, Math.min(300, info.expires_in)) : 300;
            const deadline = started + seconds * 1000;
            await result('スマホで ' + pairHost + '/pair を開き、コード ' + info.code + ' を入力してください');
            const poll = endpoint(pairBase + '/poll');
            while (now() < deadline) {
                await delay(Math.min(3000, deadline - now()));
                if (now() >= deadline) break;
                let reply;
                try { reply = await postPair(poll, { pairing_id: info.pairing_id }); }
                catch (e) { continue; }
                if (now() >= deadline || !reply || reply.ok !== true) break;
                if (reply.status === 'pending') continue;
                if (reply.status !== 'approved') break;
                const url = endpoint(reply.ingest_url);
                if (!url || !isPairedUrl(url)) return result(failure);
                settings.set('uploadUrl', reply.ingest_url, 'user');
                await destination();
                return result('ペアリング完了');
            }
            return result(expired);
        } catch (e) { return result(failure); }
        finally { busy = false; }
    });
    ui.onClick('BTN_SEND', async () => {
        if (busy) return;
        const body = snapshot();
        if (!body) return result('今回の記録なし。開始後に停止してから送信してください');
        if (!current()) return result('data/adas-capture.json に保存済み。「サーバーとペアリング」で設定して再度送信してください');
        const url = endpoint(current());
        if (!url) return result('送信先を確認してください（HTTPS のみ）');
        busy = true;
        try {
            result('送信中…');
            if (await send(url, body)) return result('送信完了');
        } catch (e) { /* Never log request details or server text. */ }
        finally { busy = false; }
        return result('送信失敗。保存済みのログは再送できます');
    });

    // ID7 kit has buttons but no free-text editor. Page through character sets.
    const groups = ['abcdefghij', 'klmnopqrst', 'uvwxyz.-/:', '0123456789', 'ABCDEFGHIJ', 'KLMNOPQRST', 'UVWXYZ_~'];
    let draft, group;
    function refresh() {
        ui.text('DRAFT', prefix + draft);
        for (let i = 0; i < 10; i++) ui.text('CHAR_' + i, groups[group][i] || ' ');
        ui.text('NEXT_GROUP', '文字切替  ' + groups[group]);
    }
    ui.onClick('BTN_URL', () => {
        if (busy) return;
        const value = current();
        const url = endpoint(value);
        draft = url && !isPairedUrl(url) ? value.slice(prefix.length) : '';
        group = 0;
        refresh();
        return ui.open('EDITOR');
    });
    ui.onClick('NEXT_GROUP', () => { group = (group + 1) % groups.length; refresh(); });
    for (let i = 0; i < 10; i++) ui.onClick('CHAR_' + i, () => {
        if (draft.length < 120) draft += groups[group][i] || '';
        return ui.text('DRAFT', prefix + draft);
    });
    ui.onClick('DELETE_CHAR', () => { draft = draft.slice(0, -1); return ui.text('DRAFT', prefix + draft); });
    ui.onClick('CLEAR_URL', () => { draft = ''; return ui.text('DRAFT', prefix); });
    ui.onClick('SAVE_URL', () => {
        if (draft && !endpoint(prefix + draft)) return ui.text('DRAFT', 'URL が無効です  ' + prefix + draft);
        settings.set('uploadUrl', draft ? prefix + draft : '', 'user');
        destination();
        result('送信前に送信先を確認してください');
        return ui.close('EDITOR');
    });
}

module.exports = { wireSettings, endpoint, post, postJson, gapTarget, clusterItems };
