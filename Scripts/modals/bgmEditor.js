import { openTapBpm } from './tapBpmModal.js';

/**
 * 將 AudioBuffer 轉換為 16-bit PCM WAV Blob
 */
export function audioBufferToWav(buffer) {
    const numOfChan = buffer.numberOfChannels;
    const sampleRate = buffer.sampleRate;
    const format = 1; // 1 = raw PCM
    const bitDepth = 16;

    let result;
    if (numOfChan === 2) {
        result = interleave(buffer.getChannelData(0), buffer.getChannelData(1));
    } else {
        result = buffer.getChannelData(0);
    }

    return writeWavFile(result, numOfChan, sampleRate, format, bitDepth);
}

function interleave(inputL, inputR) {
    const length = inputL.length + inputR.length;
    const result = new Float32Array(length);
    let index = 0;
    let inputIndex = 0;
    while (index < length) {
        result[index++] = inputL[inputIndex];
        result[index++] = inputR[inputIndex];
        inputIndex++;
    }
    return result;
}

function writeWavFile(samples, numOfChan, sampleRate, format, bitDepth) {
    const blockAlign = numOfChan * (bitDepth / 8);
    const byteRate = sampleRate * blockAlign;
    const dataSize = samples.length * (bitDepth / 8);
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeString(view, 8, 'WAVE');
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, format, true);
    view.setUint16(22, numOfChan, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitDepth, true);
    writeString(view, 36, 'data');
    view.setUint32(40, dataSize, true);

    let offset = 44;
    for (let i = 0; i < samples.length; i++, offset += 2) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }

    return new Blob([view], { type: 'audio/wav' });
}

function writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i));
    }
}

/**
 * 音訊緩衝區管理器（負責音訊運算、備份與復原）
 */
export class BgmEditorBufferManager {
    constructor(audioManager) {
        this.audioManager = audioManager;
        // 核心儲存：保留最原始的音訊備份
        this.originalBuffer = audioManager.bgmBuffer;
        // 當前編輯中的緩衝區
        this.currentBuffer = audioManager.bgmBuffer;
    }

    get buffer() { return this.currentBuffer; }
    get duration() { return this.currentBuffer ? this.currentBuffer.duration : 0; }
    get sampleRate() { return this.currentBuffer ? this.currentBuffer.sampleRate : 44100; }

    /** 復原功能：還原至最原始匯入的狀態 */
    restoreOriginal() {
        this.currentBuffer = this.originalBuffer;
        this.audioManager.bgmBuffer = this.originalBuffer;
    }

    /** 建立新的 AudioBuffer 並複製資料 */
    createNewBuffer(newLength, copyCallback) {
        const ctx = this.audioManager.ctx;
        const oldBuf = this.currentBuffer;
        const newBuffer = ctx.createBuffer(oldBuf.numberOfChannels, newLength, oldBuf.sampleRate);

        for (let ch = 0; ch < oldBuf.numberOfChannels; ch++) {
            const oldData = oldBuf.getChannelData(ch);
            const newData = newBuffer.getChannelData(ch);
            copyCallback(oldData, newData);
        }

        this.currentBuffer = newBuffer;
        this.audioManager.bgmBuffer = newBuffer;
        return newBuffer;
    }

    /** 裁切音訊：刪除起點前或指定長度的音訊 */
    cropStart(offsetTime) {
        const startSample = Math.floor(offsetTime * this.sampleRate);
        const newLen = this.currentBuffer.length - startSample;
        if (newLen <= 0) return false;

        this.createNewBuffer(newLen, (oldData, newData) => {
            newData.set(oldData.subarray(startSample));
        });
        return true;
    }

    /** 補白音訊：在開頭插入指定秒數的靜音 */
    padStart(seconds) {
        const padSamples = Math.floor(seconds * this.sampleRate);
        const newLen = this.currentBuffer.length + padSamples;

        this.createNewBuffer(newLen, (oldData, newData) => {
            newData.set(oldData, padSamples); // 前面自動補 0 靜音
        });
    }
}

/**
 * 開啟 BGM 編輯器（相容轉導至音訊與變速視窗的音訊開頭分頁）
 */
export function openBgmEditor(options = {}) {
    openTapBpm({
        ...options,
        initialTab: 'audio'
    });
}

export { openTapBpm } from './tapBpmModal.js';
