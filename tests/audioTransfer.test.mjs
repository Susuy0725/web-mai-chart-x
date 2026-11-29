import assert from 'node:assert/strict';
import test from 'node:test';
import { AudioReceiver, MAX_AUDIO_CHUNKS } from '../Scripts/sync/audioTransfer.js';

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
