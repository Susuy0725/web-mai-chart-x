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
