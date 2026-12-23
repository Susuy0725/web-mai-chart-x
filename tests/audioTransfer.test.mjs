import assert from 'node:assert/strict';
import test from 'node:test';
import { AudioReceiver, AudioTransfer, MAX_AUDIO_CHUNKS } from '../Scripts/sync/audioTransfer.js';

function encodeBase64(bytes) {
    return Buffer.from(bytes).toString('base64');
}

test('AudioReceiver 正確重組音訊分塊並回報進度', async () => {
    const progressEvents = [];
    let receivedBlob = null;
    let receivedMeta = null;
    const receiver = new AudioReceiver({
        onProgress: evt => progressEvents.push(evt),
        onAudio: (blob, meta) => {
            receivedBlob = blob;
            receivedMeta = meta;
        }
    });

    await receiver.handleMessage({
        action: 'audio_start',
        fileName: 'song.mp3',
        mimeType: 'audio/mpeg',
        totalChunks: 2
    });
    await receiver.handleMessage({
        action: 'audio_chunk',
        chunkIndex: 1,
        totalChunks: 2,
        data: encodeBase64([4, 5, 6])
    });
    await receiver.handleMessage({
        action: 'audio_chunk',
        chunkIndex: 0,
        totalChunks: 2,
        data: encodeBase64([1, 2, 3])
    });
    await receiver.handleMessage({ action: 'audio_end' });

    assert.ok(receivedBlob instanceof Blob);
    assert.equal(receivedBlob.type, 'audio/mpeg');
    assert.deepEqual(Array.from(new Uint8Array(await receivedBlob.arrayBuffer())), [1, 2, 3, 4, 5, 6]);
    assert.equal(receivedMeta.fileName, 'song.mp3');
    assert.equal(progressEvents.at(-1).stage, 'complete');
    assert.equal(progressEvents.at(-1).percent, 100);
});

test('AudioReceiver 缺漏分塊時於 audio_end 拋出 incompleteAudioChunks 且不觸發 onAudio', async () => {
    let called = false;
    const receiver = new AudioReceiver({
        onAudio: () => { called = true; }
    });

    await receiver.handleMessage({ action: 'audio_start', totalChunks: 2 });
    await receiver.handleMessage({ action: 'audio_chunk', chunkIndex: 0, data: encodeBase64([1, 2]) });
    // 重複同一個分塊不得充當第二塊
    await receiver.handleMessage({ action: 'audio_chunk', chunkIndex: 0, data: encodeBase64([1, 2]) });

    await assert.rejects(
        () => receiver.handleMessage({ action: 'audio_end' }),
        { message: 'incompleteAudioChunks' }
    );
    assert.equal(called, false);
});

test('AudioReceiver 拒絕超出上限或無效的 totalChunks，並忽略越界索引', async () => {
    const receiver = new AudioReceiver();
    const tooMany = await receiver.handleMessage({ action: 'audio_start', totalChunks: MAX_AUDIO_CHUNKS + 1 });
    assert.equal(tooMany.failed, true);

    const invalid = await receiver.handleMessage({ action: 'audio_start', totalChunks: 0 });
    assert.equal(invalid.failed, true);

    await receiver.handleMessage({ action: 'audio_start', totalChunks: 1 });
    await receiver.handleMessage({ action: 'audio_chunk', chunkIndex: -1, data: encodeBase64([9]) });
    await receiver.handleMessage({ action: 'audio_chunk', chunkIndex: 1, data: encodeBase64([9]) });
    await assert.rejects(
        () => receiver.handleMessage({ action: 'audio_end' }),
        { message: 'incompleteAudioChunks' }
    );
});

test('AudioReceiver 收到 audio_clear 時重置暫存並觸發 onAudioClear', async () => {
    let cleared = false;
    let loaded = false;
    const receiver = new AudioReceiver({
        onAudioClear: () => { cleared = true; },
        onAudio: () => { loaded = true; }
    });

    await receiver.handleMessage({ action: 'audio_start', totalChunks: 1 });
    await receiver.handleMessage({ action: 'audio_clear' });
    await receiver.handleMessage({ action: 'audio_end' });

    assert.equal(cleared, true);
    assert.equal(loaded, false);
});

test('AudioReceiver 收到非法 base64 分塊時拋錯並重設暫存', async () => {
    const receiver = new AudioReceiver();
    await receiver.handleMessage({ action: 'audio_start', totalChunks: 1 });
    await assert.rejects(
        () => receiver.handleMessage({ action: 'audio_chunk', chunkIndex: 0, data: '!!!invalid-base64!!!' })
    );
    assert.equal(receiver._chunks, null);
    assert.equal(receiver._meta, null);
    assert.equal(receiver._receivedCount, 0);
});

test('AudioTransfer 依對端 maxMessageSize 動態切塊並可正確重組', async () => {
    const maxMessageSize = 1024;
    const payload = new Uint8Array(2500);
    for (let i = 0; i < payload.length; i++) payload[i] = i % 256;
    const messages = [];
    const channel = {
        readyState: 'open',
        bufferedAmount: 0,
        send(json) {
            assert.ok(Buffer.byteLength(json) <= maxMessageSize);
            messages.push(JSON.parse(json));
        }
    };
    const transfer = new AudioTransfer();
    await transfer.send(new Blob([payload], { type: 'audio/wav' }), [{ channel, maxMessageSize }]);
    assert.ok(messages.length > 3);

    let received = null;
    const receiver = new AudioReceiver({ onAudio: blob => { received = blob; } });
    for (const msg of messages) {
        await receiver.handleMessage(msg);
    }
    assert.ok(received instanceof Blob);
    assert.deepEqual(new Uint8Array(await received.arrayBuffer()), payload);
});

test('AudioTransfer 超過 MAX_AUDIO_CHUNKS 時直接拋錯不送出訊息', async () => {
    let sent = 0;
    const channel = {
        readyState: 'open',
        bufferedAmount: 0,
        send() { sent += 1; }
    };
    const huge = new ArrayBuffer(1024 * 1024 * 2);
    const transfer = new AudioTransfer();
    await assert.rejects(
        () => transfer.send(huge, [{ channel, maxMessageSize: 256 }]),
        /maximum chunk limit/
    );
    assert.equal(sent, 0);
});
