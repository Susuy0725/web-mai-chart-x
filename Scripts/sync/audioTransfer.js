const AUDIO_FRAME_SIZE = 16 * 1024;
const DEFAULT_MAX_MESSAGE_SIZE = 65536;
export const MAX_AUDIO_CHUNKS = 8192;

function base64ToUint8Array(base64) {
    if (typeof atob === 'function') {
        const binary = atob(base64);
        const len = binary.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
    }
    return Uint8Array.from(Buffer.from(base64, 'base64'));
}

export class AudioTransfer {
    pending = new Map();

    async ready() {
        await Promise.allSettled(this.pending.values());
    }

    async send(file, targets) {
        if (!file || !targets.length) return;
        const buffer = readAudio(file);
        await Promise.all(targets.map((target) => {
            const channel = target?.channel ?? target;
            const rawMax = target?.maxMessageSize;
            const maxMessageSize = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : DEFAULT_MAX_MESSAGE_SIZE;
            return this.enqueue(channel, async () => sendAudio(channel, file, await buffer, maxMessageSize), buffer);
        }));
    }

    async clear(channels) {
        await Promise.all(channels.map(channel =>
            this.enqueue(channel, () => channel.send(JSON.stringify({ action: 'audio_clear' })))));
    }

    enqueue(channel, send, buffer) {
        const previous = this.pending.get(channel);
        const transfer = Promise.all([previous?.catch(() => {}), buffer]).then(() => {
            if (channel.readyState === 'open') return send();
        });
        this.pending.set(channel, transfer);
        return transfer.finally(() => {
            if (this.pending.get(channel) === transfer) this.pending.delete(channel);
        });
    }
}

/**
 * 接收並重組分塊傳輸的音訊資源，集中驗證上限、索引與完整度
 */
export class AudioReceiver {
    constructor({ onProgress = null, onAudio = null, onAudioClear = null, onError = null } = {}) {
        this.onProgress = onProgress;
        this.onAudio = onAudio;
        this.onAudioClear = onAudioClear;
        this.onError = onError;
        this._chunks = null;
        this._meta = null;
        this._receivedCount = 0;
    }

    reset() {
        this._chunks = null;
        this._meta = null;
        this._receivedCount = 0;
    }

    async handleMessage(msg) {
        if (!msg || !msg.action) return { handled: false };

        if (msg.action === 'audio_clear') {
            this.reset();
            if (typeof this.onAudioClear === 'function') {
                await this.onAudioClear();
            }
            this.onProgress?.({
                stage: 'cleared',
                fileName: '',
                mediaKind: 'audio',
                percent: 100,
                completed: true
            });
            return { handled: true };
        }

        if (msg.action === 'audio_start') {
            if (!Number.isInteger(msg.totalChunks) || msg.totalChunks <= 0 || msg.totalChunks > MAX_AUDIO_CHUNKS) {
                this.reset();
                return { handled: true, failed: true };
            }
            this._meta = msg;
            this._chunks = new Array(msg.totalChunks);
            this._receivedCount = 0;
            this.onProgress?.({
                stage: 'start',
                fileName: msg.fileName || 'track',
                mediaKind: msg.mediaKind || 'audio',
                percent: 50,
                completed: false
            });
            return { handled: true };
        }

        if (msg.action === 'audio_chunk') {
            if (
                this._chunks &&
                Number.isInteger(msg.chunkIndex) &&
                msg.chunkIndex >= 0 &&
                msg.chunkIndex < this._chunks.length &&
                typeof msg.data === 'string' &&
                msg.data.length > 0
            ) {
                let u8;
                try {
                    u8 = base64ToUint8Array(msg.data);
                } catch (err) {
                    this.reset();
                    throw err;
                }
                if (this._chunks[msg.chunkIndex] === undefined) {
                    this._receivedCount++;
                }
                this._chunks[msg.chunkIndex] = u8;
                const total = this._chunks.length;
                const pct = Math.min(95, Math.floor(50 + (this._receivedCount / total) * 45));
                this.onProgress?.({
                    stage: 'chunk',
                    fileName: this._meta?.fileName || 'track',
                    mediaKind: this._meta?.mediaKind || 'audio',
                    percent: pct,
                    completed: false
                });
            }
            return { handled: true };
        }

        if (msg.action === 'audio_end') {
            if (!this._chunks || this._chunks.length === 0) {
                return { handled: true };
            }
            const meta = this._meta;
            const chunks = this._chunks;
            const receivedCount = this._receivedCount;
            try {
                if (receivedCount !== chunks.length || chunks.some(chunk => !chunk)) {
                    throw new Error('incompleteAudioChunks');
                }
                this.onProgress?.({
                    stage: 'assembling',
                    fileName: meta?.fileName || 'track',
                    mediaKind: meta?.mediaKind || 'audio',
                    percent: 98,
                    completed: false
                });
                const mimeType = meta?.mimeType || 'audio/mp3';
                const audioBlob = new Blob(chunks, { type: mimeType });
                if (typeof this.onAudio === 'function') {
                    await this.onAudio(audioBlob, meta);
                }
                this.reset();
                this.onProgress?.({
                    stage: 'complete',
                    fileName: meta?.fileName || 'track',
                    mediaKind: meta?.mediaKind || 'audio',
                    percent: 100,
                    completed: true
                });
                return { handled: true };
            } catch (err) {
                this.reset();
                this.onError?.(err);
                throw err;
            }
        }

        return { handled: false };
    }
}

async function readAudio(file) {
    if (file instanceof Blob) return file.arrayBuffer();
    if (file instanceof ArrayBuffer) return file;
    const response = await fetch(file);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.arrayBuffer();
}

async function sendAudio(channel, file, buffer, maxMessageSize = DEFAULT_MAX_MESSAGE_SIZE) {
    if (!buffer.byteLength) return;
    const totalSize = buffer.byteLength;
    const limit = Math.min(AUDIO_FRAME_SIZE, maxMessageSize);
    const headerSize = JSON.stringify({
        action: 'audio_chunk',
        chunkIndex: MAX_AUDIO_CHUNKS,
        totalChunks: MAX_AUDIO_CHUNKS,
        data: ''
    }).length;
    const chunkSize = 3 * Math.floor((limit - headerSize) / 4);
    if (chunkSize <= 0) {
        throw new Error('Audio exceeds data channel message limit');
    }
    const totalChunks = Math.ceil(totalSize / chunkSize);
    if (totalChunks > MAX_AUDIO_CHUNKS) {
        throw new Error('Audio exceeds maximum chunk limit');
    }
    const fileName = file.name || 'track.mp3';
    const mimeType = file.type || 'audio/mp3';
    const mediaKind = file.mediaKind || 'audio';
    const hash = file.hash || null;
    const send = message => channel.send(JSON.stringify(message));
    if (channel.readyState !== 'open') return;
    const startMsg = JSON.stringify({ action: 'audio_start', fileName, mimeType, mediaKind, ...(hash ? { hash } : {}), totalSize, totalChunks });
    if (new TextEncoder().encode(startMsg).length > limit) {
        throw new Error('Audio exceeds data channel message limit');
    }
    channel.send(startMsg);
    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
        while (channel.readyState === 'open' && channel.bufferedAmount > 65536) {
            await new Promise(resolve => setTimeout(resolve, 25));
        }
        if (channel.readyState !== 'open') return;
        const bytes = new Uint8Array(buffer, chunkIndex * chunkSize, Math.min(chunkSize, totalSize - chunkIndex * chunkSize));
        let binary = '';
        for (const byte of bytes) binary += String.fromCharCode(byte);
        send({ action: 'audio_chunk', chunkIndex, totalChunks, data: btoa(binary) });
    }
    if (channel.readyState === 'open') {
        send({ action: 'audio_end', fileName, mediaKind, ...(hash ? { hash } : {}), totalSize, totalChunks });
    }
}
