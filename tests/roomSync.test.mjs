import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_PAIR_SERVER_URL, RoomSync, normalizePairServerUrl } from '../Scripts/sync/roomSync.js';

test('DEFAULT_PAIR_SERVER_URL 預設為空字串', () => {
    assert.equal(DEFAULT_PAIR_SERVER_URL, '');
});

test('normalizePairServerUrl 可正確正規化或回退空值', () => {
    for (const invalid of ['', null, undefined, '   ', 'ftp://example.com', 'not-a-url']) {
        assert.equal(normalizePairServerUrl(invalid), '');
    }
    assert.equal(normalizePairServerUrl('https://example.com///'), 'https://example.com');
});

test('未設定配對伺服器時 createRoom 與 joinRoom 直接拒絕且不建立 WebSocket', async (t) => {
    let wsConstructed = 0;
    const originalWebSocket = globalThis.WebSocket;
    globalThis.WebSocket = class {
        constructor() {
            wsConstructed += 1;
        }
    };
    t.after(() => {
        if (originalWebSocket === undefined) {
            delete globalThis.WebSocket;
        } else {
            globalThis.WebSocket = originalWebSocket;
        }
    });

    const sync = new RoomSync();
    await assert.rejects(() => sync.createRoom(), { message: 'pairServerUnconfigured' });
    await assert.rejects(() => sync.joinRoom('123456'), { message: 'pairServerUnconfigured' });
    assert.equal(wsConstructed, 0);
});

test('setPairServerUrl 可正規化並清空配對伺服器位址', () => {
    const sync = new RoomSync();
    assert.equal(sync.setPairServerUrl('https://example.com/'), 'https://example.com');
    assert.equal(sync.pairServerUrl, 'https://example.com');
    assert.equal(sync.setPairServerUrl(''), '');
    assert.equal(sync.pairServerUrl, '');
});

test('openSignaling 保留 pairServerUrl 子路徑前綴', async (t) => {
    const capturedUrls = [];
    const originalWebSocket = globalThis.WebSocket;
    globalThis.WebSocket = class {
        constructor(url) {
            capturedUrls.push(String(url));
        }
        close() {
            this.onclose?.({ code: 1000, reason: '' });
        }
    };
    t.after(() => {
        if (originalWebSocket === undefined) {
            delete globalThis.WebSocket;
        } else {
            globalThis.WebSocket = originalWebSocket;
        }
    });

    const sync = new RoomSync({ pairServerUrl: 'https://example.com/proxy' });
    const pending = sync.createRoom().catch(() => {});
    assert.equal(capturedUrls[0], 'wss://example.com/proxy/api/room/create');
    sync.disconnect();
    await pending;
});

test('disconnect 清理 disconnectTimer 且 cancelStart 會觸發 onStartCancelled', async () => {
    let disconnectTimerFired = false;
    let startCancelledCount = 0;
    const sync = new RoomSync({
        onStartCancelled: () => {
            startCancelledCount += 1;
        }
    });

    const disconnectTimer = setTimeout(() => {
        disconnectTimerFired = true;
    }, 5);
    const startTimer = setTimeout(() => {}, 5000);
    sync.peers.set('p1', {
        timer: null,
        disconnectTimer,
        channel: { close() {} },
        pc: { close() {} }
    });
    sync.groupStart = { id: 'g1', timer: startTimer, members: new Map() };

    sync.disconnect();
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(startCancelledCount, 1);
    assert.equal(sync.groupStart, null);
    assert.equal(disconnectTimerFired, false);
});

test('信令回傳 invalidSignal 與房主關房 hostLeft 皆保留語意錯誤碼', async (t) => {
    let lastSocket = null;
    const originalWebSocket = globalThis.WebSocket;
    globalThis.WebSocket = class {
        constructor() {
            lastSocket = this;
        }
        close() {
            queueMicrotask(() => this.onclose?.({ code: 1000, reason: '' }));
        }
    };
    t.after(() => {
        if (originalWebSocket === undefined) {
            delete globalThis.WebSocket;
        } else {
            globalThis.WebSocket = originalWebSocket;
        }
    });

    const sync = new RoomSync({ pairServerUrl: 'https://example.com' });
    const invalidPromise = sync.joinRoom('123456');
    lastSocket.onmessage({ data: JSON.stringify({ type: 'error', code: 'invalidSignal' }) });
    await assert.rejects(() => invalidPromise, { message: 'invalidSignal' });

    const statusChanges = [];
    const clientSync = new RoomSync({
        pairServerUrl: 'https://example.com',
        onStatusChange: (status, detail) => statusChanges.push({ status, detail })
    });
    const joinPromise = clientSync.joinRoom('123456');
    lastSocket.onclose({ code: 1000, reason: 'hostLeft' });
    await assert.rejects(() => joinPromise, { message: 'roomUnavailable' });
    assert.deepEqual(statusChanges.at(-1), { status: 'disconnected', detail: 'hostLeft' });
});
