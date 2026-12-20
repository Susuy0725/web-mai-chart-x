import { idbGet, idbSet, idbDelete } from "./indexDB.js";
import { renderNonPlayChartSfx } from "./core/sfxRenderer.js";

/**
 * Utility helper to clamp volume values strictly within [min, max].
 * Prevents out-of-range volume values or invalid gain inputs.
 */
const clampVolume = (val, max = 1.0, min = 0.0) => {
    const num = Number(val);
    if (isNaN(num)) return min;
    return Math.max(min, Math.min(max, num));
};

/**
 * 剝離 MP3 檔案的 ID3v2 與 ID3v1 標籤，防止瀏覽器 AudioContext.decodeAudioData 報 EncodingError
 */
const stripId3Tags = (arrayBuffer) => {
    if (!arrayBuffer || arrayBuffer.byteLength < 10) return arrayBuffer;
    const view = new Uint8Array(arrayBuffer);
    let start = 0;
    let end = view.length;

    // 檢查開頭是否有 ID3v2 標籤
    if (view[0] === 0x49 && view[1] === 0x44 && view[2] === 0x33) {
        const tagSize = ((view[6] & 0x7F) << 21) |
            ((view[7] & 0x7F) << 14) |
            ((view[8] & 0x7F) << 7) |
            (view[9] & 0x7F);
        const hasFooter = (view[5] & 0x10) !== 0;
        start = 10 + tagSize + (hasFooter ? 10 : 0);
    }

    // 檢查結尾是否有 ID3v1 標籤
    if (end - start > 128) {
        const v1Pos = end - 128;
        if (view[v1Pos] === 0x54 && view[v1Pos + 1] === 0x41 && view[v1Pos + 2] === 0x47) {
            end -= 128;
        }
    }

    if (start > 0 || end < view.length) {
        return arrayBuffer.slice(start, end);
    }
    return arrayBuffer;
};

/**
 * 各判定等級之音高微調 (Detune in cents, 100 cents = 1 半音)
 * PERFECT: 原音高 (0)
 * GREAT: 略低 (-150 cents)
 * GOOD: 較低 (-300 cents)
 */
export const GRADE_DETUNE = {
    'CRITICAL_PERFECT': 0,
    'PERFECT': 0,
    'GREAT': -300,
    'GOOD': -600
};

class AudioManager {
    constructor() {
        this.GRADE_DETUNE = GRADE_DETUNE;
        this.globalGain = 0.65; // 全域預設音量
        this.bgmVolume = 0.8;    // BGM 預設音量
        this.sfxMasterVolume = 0.5; // 音效主音量
        this.MAX_VOLUME_LIMIT = 1.0; // 聲音音效閾值
        this.activeLongSounds = new Map();
        this._resumePromise = null;
        this._bgmSourceVolume = 1;
        this.bgmBuffer = null;
        this.bgmSource = null;
        this.bgmStartTime = 0;
        this.bgmOffset = 0;
        this.playbackRate = 1.0;
        this.playingSources = new Map();
        this.scheduledSources = new Set();

        // 初始化 Web Audio 上下文與 AudioNode 節點圖
        this.reinitContext();

        this.bufferMap = new Map();

        this.soundQueue = [];
        this.lastQueuedTimes = new Map();
        this.MIN_INTERVAL = 15; // ms (防重複發聲/機槍音)

        this.bgmReady = Promise.resolve();
        this._bgmLoadId = 0;

        // 模式標記：預設為主編輯器模式 (false)，在 _play 模式下啟用 (true)
        const isBrowserPlay = (typeof window !== 'undefined' && (window.location?.pathname?.includes('/_play') || window.location?.href?.includes('/_play')));
        this.isPlayMode = !!isBrowserPlay;

        // 預渲染音效狀態（預設關閉，由設定 useRenderedSfx 控制；模擬模式僅渲染 answer 音效）
        this.useRenderedSfx = false;
        this.minePlayAnswer = false;
        this._renderedSfxMode = 'full';
        this.sfxBuffersReady = false;
        this._sfxVersion = 0;
        this.renderedSfxBuffer = null;
        this.renderedSfxOriginTime = 0;
        this.renderedSfxSource = null;
        this.renderedSfxDirty = true;
        this._renderedSfxEmpty = false;
        this._renderedSfxKey = null;
        this.onSfxBuffersReady = null;

        this.soundFiles = {
            'clock': './Sounds/clock.ogg',
            'judge': './Sounds/judge.ogg',
            'judge_great': './Sounds/judge_great.mp3',
            'judge_good': './Sounds/judge_good.mp3',
            'judge_ex': './Sounds/judge_ex.ogg',
            'judge_break': './Sounds/judge_break.ogg',
            'answer': './Sounds/answer.ogg',
            'break': './Sounds/break.ogg',
            'slide': './Sounds/slide.ogg',
            'break_slide': './Sounds/break_slide.ogg',
            'break_slide_start': './Sounds/break_slide_start.ogg',
            'judge_break_slide': './Sounds/judge_break_slide.ogg',
            'touch': './Sounds/touch.ogg',
            'hanabi': './Sounds/hanabi.ogg',
            'touchHold_riser': './Sounds/touchHold_riser.ogg',
            'track_start': './Sounds/track_start.ogg',
            'all_perfect': './Sounds/all_perfect.ogg'
        };

        this.sfxVolumes = {
            'clock': 0.8,
            'answer': 1.0,
            'judge': 0.4,
            'judge_great': 0.4,
            'judge_good': 0.4,
            'judge_ex': 0.4,
            'judge_break': 0.4,
            'judge_break_slide': 0.4,
            'break': 0.4,
            'slide': 0.4,
            'break_slide': 0.4,
            'break_slide_start': 0.4,
            'touch': 0.4,
            'hanabi': 0.6,
            'touchHold_riser': 0.6,
            'track_start': 0.8,
            'all_perfect': 1.0,
        };

        this.loopPoints = {
            'touchHold_riser': { start: 10, end: 11.8 }
        };

        this.lastResumeAttemptTime = 0;
        this.lastReinitTime = 0;

        // 綁定手勢自動解鎖懸掛狀態的 AudioContext
        this.setupUnlockListeners();
    }

    /**
     * 判斷 AudioContext 是否處於非 running 且非 closed 的可恢復狀態（包含 suspended 與 iOS Safari 的 interrupted）
     */
    _needsResume() {
        return Boolean(this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed');
    }

    /**
     * 嘗試恢復 AudioContext，並附帶逾時保護與防重入鎖定，避免 iOS Safari 上 resume() 懸置
     */
    _resumeContext(reason = 'sync') {
        if (!this._needsResume() || this._resumePromise) return;

        const targetCtx = this.ctx;
        let timerId = null;
        let timedOut = false;

        const timeoutPromise = new Promise((resolve) => {
            timerId = setTimeout(() => {
                timedOut = true;
                resolve('timeout');
            }, 1000);
        });

        const resumeAttempt = targetCtx.resume().then(() => 'resumed').catch((err) => {
            if (timedOut) {
                console.warn(`[Audio] Late resume rejection after timeout (${reason}):`, err);
                return 'late-error';
            }
            throw err;
        });

        let currentPromise = null;
        currentPromise = Promise.race([resumeAttempt, timeoutPromise])
            .then((result) => {
                if (result === 'resumed') {
                    console.log(`[Audio] AudioContext resumed (${reason}).`);
                } else if (timedOut && this.ctx === targetCtx && this.ctx.state !== 'running') {
                    console.warn(`[Audio] AudioContext resume timed out (${reason}, state: ${this.ctx.state}). Re-initializing...`);
                    this.reinitContext();
                }
            })
            .catch((err) => {
                console.warn(`[Audio] Failed to resume AudioContext (${reason}):`, err);
            })
            .finally(() => {
                if (timerId !== null) {
                    clearTimeout(timerId);
                    timerId = null;
                }
                if (this._resumePromise === currentPromise) {
                    this._resumePromise = null;
                }
            });

        this._resumePromise = currentPromise;
    }

    /**
     * 綁定頁面互動與前景切換事件，當 AudioContext 被瀏覽器掛起或系統中斷時自動恢復
     */
    setupUnlockListeners() {
        if (typeof window === 'undefined') return;
        const unlock = () => {
            if (!this._needsResume()) return;
            this._resumeContext('gesture');
        };
        window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
        window.addEventListener('touchend', unlock, { capture: true, passive: true });
        window.addEventListener('keydown', unlock, { capture: true, passive: true });

        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible' && this._needsResume()) {
                    this._resumeContext('visibility');
                }
            });
        }
    }

    /**
     * 重新初始化 AudioContext，主要用於裝置故障、關閉重啟或恢復逾時等防禦性復原
     */
    reinitContext() {
        const now = Date.now();
        if (typeof window !== 'undefined') {
            window.__lastAudioReinitTime = window.__lastAudioReinitTime || 0;
            if (now - window.__lastAudioReinitTime < 5000) {
                return;
            }
            window.__lastAudioReinitTime = now;
        }

        try {
            this._resumePromise = null;

            const wasPlayingBGM = Boolean(this.bgmSource && this.bgmBuffer);
            let resumeOffset = Math.max(0, this.bgmOffset || 0);
            if (wasPlayingBGM && this.ctx) {
                const elapsed = Math.max(0, (this.ctx.currentTime || 0) - (this.bgmStartTime || 0));
                resumeOffset = Math.max(0, (elapsed * (this.playbackRate || 1.0)) + (this.bgmOffset || 0));
            }

            if (this.renderedSfxSource) {
                try {
                    this.renderedSfxSource.onended = null;
                    this.renderedSfxSource.stop();
                    this.renderedSfxSource.disconnect();
                } catch (e) { }
                this.renderedSfxSource = null;
            }

            if (this.bgmSource) {
                try {
                    this.bgmSource.stop();
                } catch (e) {
                    console.warn('[Audio] Failed to stop previous BGM source during reinit:', e);
                }
                this.bgmSource = null;
            }

            if (this.scheduledSources && this.scheduledSources.size > 0) {
                for (const src of this.scheduledSources) {
                    try {
                        src.stop();
                    } catch (e) {
                        console.warn('[Audio] Failed to stop scheduled source during reinit:', e);
                    }
                }
                this.scheduledSources.clear();
            }

            if (this.playingSources && this.playingSources.size > 0) {
                for (const src of this.playingSources.values()) {
                    try {
                        src.stop();
                    } catch (e) {
                        console.warn('[Audio] Failed to stop playing source during reinit:', e);
                    }
                }
                this.playingSources.clear();
            }

            if (this.ctx) {
                try {
                    this.ctx.close();
                } catch (e) {
                    console.warn('[Audio] Failed to close previous AudioContext:', e);
                }
            }

            const AudioContextClass = window.AudioContext || window.webkitAudioContext;
            this.ctx = new AudioContextClass();

            // 建立 Peak Limiter / Master Compressor 節點，防止多重音效疊加輸出超過 0dBFS 閾值爆音
            this.masterCompressor = this.ctx.createDynamicsCompressor();
            const nowTime = this.ctx.currentTime;
            this.masterCompressor.threshold.setValueAtTime(-1.5, nowTime); // -1.5 dB 門檻
            this.masterCompressor.knee.setValueAtTime(0, nowTime);         // 硬折點 (Hard knee)
            this.masterCompressor.ratio.setValueAtTime(20, nowTime);       // 20:1 Limiter 磚牆限制
            this.masterCompressor.attack.setValueAtTime(0.003, nowTime);   // 3ms 極速攻擊時間捕捉 Peak
            this.masterCompressor.release.setValueAtTime(0.1, nowTime);    // 100ms 平滑釋放時間
            this.masterCompressor.connect(this.ctx.destination);

            // 建立總音量控制節點 (Master Gain)
            this.masterGain = this.ctx.createGain();
            this.masterGain.gain.value = clampVolume(this.globalGain, this.MAX_VOLUME_LIMIT);
            this.masterGain.connect(this.masterCompressor);

            // BGM Gain 節點
            this.bgmGainNode = this.ctx.createGain();
            this.bgmGainNode.gain.value = clampVolume(this.bgmVolume, this.MAX_VOLUME_LIMIT);
            this.bgmGainNode.connect(this.masterGain);

            // SFX Master Gain 節點
            this.sfxGainNode = this.ctx.createGain();
            this.sfxGainNode.gain.value = clampVolume(this.sfxMasterVolume, this.MAX_VOLUME_LIMIT);
            this.sfxGainNode.connect(this.masterGain);

            // Long Sound Gain 節點
            this.longSoundGainNode = this.ctx.createGain();
            this.longSoundGainNode.gain.value = 1.0;

            // Long Sound Compressor
            /*this.longSoundCompressor = this.ctx.createDynamicsCompressor();
            this.longSoundCompressor.threshold.setValueAtTime(-16, nowTime);
            this.longSoundCompressor.knee.setValueAtTime(8, nowTime);
            this.longSoundCompressor.ratio.setValueAtTime(4, nowTime);
            this.longSoundCompressor.attack.setValueAtTime(0.005, nowTime);
            this.longSoundCompressor.release.setValueAtTime(0.25, nowTime);

            this.longSoundGainNode.connect(this.longSoundCompressor);
            this.longSoundCompressor.connect(this.sfxGainNode);*/
            this.longSoundGainNode.connect(this.sfxGainNode);
            if (this.activeLongSounds) this.activeLongSounds.clear();

            this.ctx.addEventListener('statechange', () => {
                console.log(`[Audio] AudioContext state changed to: ${this.ctx.state}`);
            });

            if (this.bgmBuffer && typeof this.ctx.createBuffer === 'function') {
                const oldBuf = this.bgmBuffer;
                const rebuiltBuf = this.ctx.createBuffer(oldBuf.numberOfChannels, oldBuf.length, oldBuf.sampleRate);
                for (let ch = 0; ch < oldBuf.numberOfChannels; ch++) {
                    rebuiltBuf.getChannelData(ch).set(oldBuf.getChannelData(ch));
                }
                this.bgmBuffer = rebuiltBuf;
            }

            if (this.renderedSfxBuffer && typeof this.ctx.createBuffer === 'function') {
                const oldSfxBuf = this.renderedSfxBuffer;
                const rebuiltSfxBuf = this.ctx.createBuffer(oldSfxBuf.numberOfChannels, oldSfxBuf.length, oldSfxBuf.sampleRate);
                for (let ch = 0; ch < oldSfxBuf.numberOfChannels; ch++) {
                    rebuiltSfxBuf.getChannelData(ch).set(oldSfxBuf.getChannelData(ch));
                }
                this.renderedSfxBuffer = rebuiltSfxBuf;
            }

            if (wasPlayingBGM && this.bgmBuffer && resumeOffset < this.bgmBuffer.duration) {
                this.playBGM(resumeOffset, this._bgmSourceVolume, { skipEnsure: true });
            }
        } catch (e) {
            console.error('[Audio] Failed to initialize AudioContext:', e);
        }
    }

    /**
     * 防禦性確認 AudioContext 狀態並嘗試重啟或解鎖
     */
    ensureContextSync() {
        if (!this.ctx || this.ctx.state === 'closed') {
            console.warn('[Audio] AudioContext is null or closed. Re-initializing...');
            this.reinitContext();
            return;
        }
        if (this._needsResume()) {
            const now = Date.now();
            if (typeof window !== 'undefined') {
                window.__lastAudioResumeAttemptTime = window.__lastAudioResumeAttemptTime || 0;
                if (now - window.__lastAudioResumeAttemptTime > 3000) {
                    window.__lastAudioResumeAttemptTime = now;
                    console.log(`[Audio] AudioContext is ${this.ctx.state}. Attempting to resume...`);
                    this._resumeContext('sync');
                }
            } else {
                if (!this.lastResumeAttemptTime || now - this.lastResumeAttemptTime > 3000) {
                    this.lastResumeAttemptTime = now;
                    console.log(`[Audio] AudioContext is ${this.ctx.state}. Attempting to resume...`);
                    this._resumeContext('sync');
                }
            }
        }
    }

    /**
     * 設定並載入背景音樂 (支援 URL 或 Blob/File)
     */
    async setBackgroundMusic(source, originalFile = null) {
        this.ensureContextSync();
        const currentLoadId = ++this._bgmLoadId;
        this.bgmFile = originalFile || source;

        const loadPromise = (async () => {
            try {
                let arrayBuffer;
                if (source instanceof Blob) {
                    arrayBuffer = await source.arrayBuffer();
                } else {
                    const response = await fetch(source);
                    if (!response.ok) {
                        throw new Error(`Failed to fetch BGM: HTTP ${response.status}`);
                    }
                    arrayBuffer = await response.arrayBuffer();
                }

                if (this._bgmLoadId !== currentLoadId) {
                    return;
                }

                const decoded = await this.ctx.decodeAudioData(arrayBuffer);
                if (this._bgmLoadId !== currentLoadId) {
                    return;
                }

                this.bgmBuffer = decoded;
                console.log(`[Audio] BGM 載入完成，長度: ${this.bgmBuffer.duration.toFixed(2)}s`);
            } catch (e) {
                if (this._bgmLoadId === currentLoadId) {
                    console.error(`[Audio] BGM 載入失敗`, e);
                }
            }
        })();

        this.bgmReady = loadPromise;
        return loadPromise;
    }

    async removeBackgroundMusic() {
        this._bgmLoadId++;
        this.stopBGM();
        this.bgmBuffer = null;
        this.bgmFile = null;
        this.bgmReady = Promise.resolve();
    }

    haveBGM() {
        return !!this.bgmBuffer;
    }

    getBGMFile() {
        if (this.bgmFile instanceof Blob) {
            return this.bgmFile;
        }
        if (typeof this.bgmFile === 'string') {
            return this.bgmFile;
        }
        return null;
    }

    /**
     * 調整 BGM 音量 (嚴格限制在 0.0 ~ 1.0 閾值之間)
     */
    setBGMVolume(value) {
        this.ensureContextSync();
        this.bgmVolume = clampVolume(value, this.MAX_VOLUME_LIMIT);
        this.bgmGainNode.gain.setTargetAtTime(this.bgmVolume, this.ctx.currentTime, 0.05);
    }

    /**
     * 設定背景音樂播放速率
     */
    setPlaybackRate(rate) {
        this.ensureContextSync();
        this.playbackRate = Math.max(0.1, Math.min(4.0, Number(rate) || 1.0));
        if (this.bgmSource) {
            this.bgmSource.playbackRate.setTargetAtTime(this.playbackRate, this.ctx.currentTime, 0.05);
        }
        if (this.renderedSfxSource) {
            this.renderedSfxSource.playbackRate.setTargetAtTime(this.playbackRate, this.ctx.currentTime, 0.05);
        }
    }

    /**
     * 播放背景音樂
     */
    playBGM(startTime = 0, volume = 1, options = {}) {
        if (!this.bgmBuffer) return;
        if (!options.skipEnsure) {
            this.ensureContextSync();
        }
        this.stopBGM();

        this._bgmSourceVolume = volume;
        this.bgmSource = this.ctx.createBufferSource();
        this.bgmSource.buffer = this.bgmBuffer;
        this.bgmSource.playbackRate.value = this.playbackRate;

        const sourceGain = this.ctx.createGain();
        const safeVol = clampVolume(typeof volume === 'number' ? volume : this.bgmVolume, this.MAX_VOLUME_LIMIT);
        sourceGain.gain.value = safeVol;
        this.bgmSource.connect(sourceGain);
        sourceGain.connect(this.bgmGainNode);

        if (this._needsResume()) {
            this._resumeContext('playBGM');
        }

        this.bgmStartTime = this.ctx.currentTime;
        this.bgmOffset = Math.max(0, startTime);

        try {
            if (this.bgmBuffer && this.bgmOffset < this.bgmBuffer.duration) {
                this.bgmSource.start(0, this.bgmOffset);
            }
        } catch (e) {
            console.warn('[Audio] playBGM start failed:', e);
        }
    }

    /**
     * 停止背景音樂
     */
    stopBGM() {
        this.stopAllScheduledSounds();
        this.stopRenderedSfx();
        if (this.bgmSource) {
            try {
                this.bgmSource.stop();
            } catch (e) { }
            this.bgmSource = null;
        }
    }

    stopAllScheduledSounds() {
        for (const src of this.scheduledSources) {
            try {
                src.stop();
            } catch (e) { }
        }
        this.scheduledSources.clear();
    }

    /**
     * 取得目前 BGM 播放的精確秒數 (同步核心)
     */
    getBGMTime() {
        if (!this.bgmSource || !this.ctx || this.ctx.state !== 'running') return null;
        const elapsedContextTime = this.ctx.currentTime - this.bgmStartTime;
        return (elapsedContextTime * this.playbackRate) + this.bgmOffset;
    }

    getBGMDuration() {
        return this.bgmBuffer ? this.bgmBuffer.duration : 0;
    }

    /**
     * 切片並取得指定時間區間的 BGM AudioBuffer (可用於逐幀影片渲染匯出或片段編輯)
     * @param {number} startTime 起始時間 (秒)
     * @param {number} endTime 結束時間 (秒)
     * @param {number} volume 音量增益係數 (預設 1.0)
     * @returns {AudioBuffer|null} 切片後的 AudioBuffer
     */
    sliceBgmBuffer(startTime = 0, endTime = null, volume = 1.0) {
        if (!this.bgmBuffer) return null;
        const buf = this.bgmBuffer;
        const sr = buf.sampleRate;
        const totalDuration = buf.duration;
        const durationSec = (endTime !== null && endTime !== undefined)
            ? Math.max(0, endTime - startTime)
            : Math.max(0, totalDuration - startTime);

        const newLen = Math.max(1, Math.floor(durationSec * sr));
        const numChannels = buf.numberOfChannels;

        const newBuf = (this.ctx && typeof this.ctx.createBuffer === 'function')
            ? this.ctx.createBuffer(numChannels, newLen, sr)
            : new AudioBuffer({ length: newLen, numberOfChannels: numChannels, sampleRate: sr });

        const startSample = Math.floor(startTime * sr);
        const gain = typeof volume === 'number' && Number.isFinite(volume) ? volume : 1.0;

        for (let ch = 0; ch < numChannels; ch++) {
            const src = buf.getChannelData(ch);
            const dst = newBuf.getChannelData(ch);

            if (startSample >= 0 && startSample < src.length) {
                const available = Math.min(src.length - startSample, newLen);
                if (Math.abs(gain - 1.0) < 1e-4) {
                    dst.set(src.subarray(startSample, startSample + available));
                } else {
                    for (let i = 0; i < available; i++) {
                        dst[i] = src[startSample + i] * gain;
                    }
                }
            } else if (startSample < 0) {
                const padOffset = -startSample;
                const copyLen = Math.min(src.length, newLen - padOffset);
                if (copyLen > 0) {
                    if (Math.abs(gain - 1.0) < 1e-4) {
                        dst.set(src.subarray(0, copyLen), padOffset);
                    } else {
                        for (let i = 0; i < copyLen; i++) {
                            dst[padOffset + i] = src[i] * gain;
                        }
                    }
                }
            }
        }

        return newBuf;
    }

    /**
     * 動態調整全域音量 (限制在閾值內)
     */
    setGlobalVolume(value) {
        this.ensureContextSync();
        this.globalGain = clampVolume(value, this.MAX_VOLUME_LIMIT);
        this.masterGain.gain.setTargetAtTime(this.globalGain, this.ctx.currentTime, 0.05);
    }

    /**
     * 動態調整音效主音量 (限制在閾值內)
     */
    setSFXVolume(value) {
        this.ensureContextSync();
        this.sfxMasterVolume = clampVolume(value, this.MAX_VOLUME_LIMIT);
        this.sfxGainNode.gain.setTargetAtTime(this.sfxMasterVolume, this.ctx.currentTime, 0.05);
    }

    /**
     * 動態調整各個別音效音量表 (限制在閾值內)
     */
    setSFXVolumes(volumes) {
        if (!volumes || typeof volumes !== 'object') return;
        for (const [key, vol] of Object.entries(volumes)) {
            if (this.sfxVolumes[key] !== undefined) {
                this.sfxVolumes[key] = clampVolume(vol, this.MAX_VOLUME_LIMIT);
            }
        }
        // GREAT 與 GOOD 判定音統一連動至一般判定音 (judge) 音量
        this.sfxVolumes['judge_great'] = this.sfxVolumes['judge'];
        this.sfxVolumes['judge_good'] = this.sfxVolumes['judge'];
        if (volumes.judge !== undefined) {
            if (volumes.judge_ex === undefined) this.sfxVolumes['judge_ex'] = this.sfxVolumes['judge'];
        }
        // 若未顯式單獨指定 judge_break_slide，連動至 judge_break (或 judge)
        if (volumes.judge_break_slide === undefined) {
            if (volumes.judge_break !== undefined) {
                this.sfxVolumes['judge_break_slide'] = this.sfxVolumes['judge_break'];
            } else if (volumes.judge !== undefined) {
                this.sfxVolumes['judge_break_slide'] = this.sfxVolumes['judge'];
            }
        }
        // 若未顯式單獨指定 break_slide，同步連動至 judge_break_slide (或 break / slide)
        if (volumes.break_slide === undefined) {
            this.sfxVolumes['break_slide'] = this.sfxVolumes['judge_break_slide'] ?? this.sfxVolumes['break'] ?? this.sfxVolumes['slide'] ?? 0.4;
        }
        this._updateLongSoundGains();
        this.invalidateRenderedSfx();
    }

    /**
     * 初始化並預載入所有音效
     */
    async init(onProgress) {
        this.ensureContextSync();
        this.sfxBuffersReady = false;
        const keys = Object.keys(this.soundFiles);
        const total = keys.length;
        let loaded = 0;

        const loadTasks = Object.entries(this.soundFiles).map(async ([key, url]) => {
            try {
                // 自動清理老用戶舊版 wav 與損壞之 v2 快取
                idbDelete(`sfx_cache_${key}`).catch(() => { });
                idbDelete('sfx_cache_break_slide').catch(() => { });
                idbDelete('sfx_cache_v2_judge_great').catch(() => { });
                idbDelete('sfx_cache_v2_judge_good').catch(() => { });

                let arrayBuffer = await idbGet(`sfx_cache_v3_${key}`);

                if (!arrayBuffer) {
                    const response = await fetch(url);
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    const contentType = response.headers.get('content-type') || '';
                    if (contentType.includes('text/html')) {
                        throw new Error(`Invalid content-type: ${contentType} (404 fallback detected)`);
                    }
                    arrayBuffer = await response.arrayBuffer();
                    // 剝離可能存在的 ID3 標籤，確保音訊數據純淨
                    arrayBuffer = stripId3Tags(arrayBuffer);
                    await idbSet(`sfx_cache_v3_${key}`, arrayBuffer);
                }

                let audioBuffer;
                try {
                    audioBuffer = await this.ctx.decodeAudioData(arrayBuffer.slice(0));
                } catch (decodeErr) {
                    // 若解碼失敗，立即清理該快取，避免下次載入再次受阻
                    await idbDelete(`sfx_cache_v3_${key}`).catch(() => { });
                    throw decodeErr;
                }

                if (typeof this.onSoundLoaded === 'function') {
                    this.onSoundLoaded(key, audioBuffer);
                } else {
                    this.bufferMap.set(key, audioBuffer);
                }
            } catch (e) {
                console.error(`[Audio] ${key} 載入失敗:`, e);
            } finally {
                loaded++;
                if (onProgress) onProgress((loaded / total) * 100, key);
            }
        });

        await Promise.all(loadTasks);
        this.sfxBuffersReady = true;
        this.invalidateRenderedSfx();
        this.onSfxBuffersReady?.();
    }

    /**
     * 將外部音訊來源解碼為 AudioBuffer，供擴充介面覆寫音效使用
     * @param {AudioBuffer|ArrayBuffer|ArrayBufferView|Blob|string} source
     * @returns {Promise<AudioBuffer>}
     */
    async decodeAudioSource(source) {
        this.ensureContextSync();
        if (!this.ctx) {
            throw new Error('[Audio] AudioContext 尚未就緒');
        }

        if (typeof AudioBuffer !== 'undefined' && source instanceof AudioBuffer) {
            return source;
        }

        let arrayBuffer;
        if (source instanceof ArrayBuffer) {
            arrayBuffer = source.slice(0);
        } else if (ArrayBuffer.isView(source)) {
            arrayBuffer = source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);
        } else if (typeof Blob !== 'undefined' && source instanceof Blob) {
            arrayBuffer = await source.arrayBuffer();
        } else if (typeof source === 'string' && source.trim()) {
            const response = await fetch(source);
            if (!response.ok) {
                throw new Error(`[Audio] 音訊下載失敗: HTTP ${response.status}`);
            }
            arrayBuffer = await response.arrayBuffer();
        } else {
            throw new TypeError('[Audio] 不支援的音訊素材來源格式');
        }

        const cleanedBuffer = stripId3Tags(arrayBuffer);
        return await this.ctx.decodeAudioData(cleanedBuffer.slice(0));
    }

    queueSoundSingle(sample, targetTime, isMono = false, detune = 0) {
        const volKey = (sample === 'judge_great' || sample === 'judge_good') ? 'judge' : sample;
        const fallbackVol = (volKey === 'judge_break_slide')
            ? (this.sfxVolumes['judge_break'] ?? this.sfxVolumes['judge'] ?? 0.4)
            : (volKey === 'break_slide')
                ? (this.sfxVolumes['judge_break_slide'] ?? this.sfxVolumes['break'] ?? 0.4)
                : 1.0;
        const vol = clampVolume(this.sfxVolumes[volKey] ?? fallbackVol, this.MAX_VOLUME_LIMIT);
        this._checkAndPush(sample, targetTime, isMono, vol, detune);
    }

    queueSound(note, targetTime, options = {}) {
        const now = performance.now();
        if (note._lastQueued && (now - note._lastQueued < this.MIN_INTERVAL)) return;
        note._lastQueued = now;

        const events = this.getSfxEventsForNote(note, targetTime, options);
        for (const ev of events) {
            this._checkAndPush(ev.key, ev.time, ev.isMono, ev.volume, ev.detune || 0);
        }
    }

    /**
     * 切換音效模式 (false: 主編輯器模式, true: Play 遊戲模式)
     */
    setPlayMode(val) {
        const next = !!val;
        const changed = this.isPlayMode !== next;
        this.isPlayMode = next;
        if (changed || this.isPlayMode) {
            this.stopRenderedSfx();
            if (changed) {
                this.renderedSfxDirty = true;
                this._renderedSfxKey = null;
            }
        }
    }

    setMinePlayAnswer(enabled) {
        const next = Boolean(enabled);
        if (this.minePlayAnswer !== next) {
            this.minePlayAnswer = next;
            this.invalidateRenderedSfx();
        }
    }

    /**
     * 手動打擊命中專用音效 (僅播放判定反饋音效，排除 answer 提示音與 hanabi，避免打擊時間拉偏 answer 或重複播放 hanabi)
     * 支援依判定等級 grade (CRITICAL_PERFECT, PERFECT, GREAT, GOOD) 改變音高
     */
    queueHitSound(note, targetTime, grade = null) {
        const effectiveGrade = grade || note.judgeResult?.grade || note._headJudge?.grade || null;
        this.queueSound(note, targetTime, { includeAnswer: false, includeHanabi: false, isHitSound: true, grade: effectiveGrade, isPlayMode: true });
    }

    /**
     * Hold 結尾音效：正解音 + 依最終判定調整的判定音（MISS 不播判定音；地雷 Hold 不走此分支）
     */
    _getHoldEndSfxEvents(note, targetTime, { isPlay, includeAnswer, grade: optGrade, detune: optDetune }) {
        const events = [];
        const push = (key, isMono, detune = 0) => {
            const volKey = (key === 'judge_great' || key === 'judge_good') ? 'judge' : key;
            const volume = clampVolume(this.sfxVolumes[volKey] ?? 1, this.MAX_VOLUME_LIMIT);
            events.push({ key, time: targetTime, isMono, volume, detune });
        };

        if (includeAnswer) push('answer', false);

        // 編輯器模式沒有實際判定，視為 CRITICAL_PERFECT
        const grade = isPlay ? (optGrade || note.judgeResult?.grade || 'CRITICAL_PERFECT') : 'CRITICAL_PERFECT';
        if (grade === 'MISS') return events;

        const detune = !isPlay ? 0 : (typeof optDetune === 'number' ? optDetune : (this.GRADE_DETUNE[grade] ?? 0));
        // 無論 Ex 或 Break 尾判僅播放 judge 音效不含 break 或改為 judge_ex
        /* if (note.isBreak && grade === 'CRITICAL_PERFECT') {
            push('break', true);
        }
        if (note.isEx) {
            push('judge_ex', false, detune);
        } else {*/
        const key = (isPlay && grade === 'GREAT') ? 'judge_great' : (isPlay && grade === 'GOOD') ? 'judge_good' : 'judge';
        push(key, false, detune);
        //}
        return events;
    }

    getSfxEventsForNote(note, targetTime, options = {}) {
        const {
            includeAnswer = true,
            includeHanabi = true,
            isHitSound = false,
            grade: optGrade,
            detune: optDetune,
            isPlayMode: optPlayMode,
            startEffectPlayed: optStartEffectPlayed,
            minePlayAnswer: optMinePlayAnswer,
        } = options;
        const events = [];
        let key = '';
        let isMono = true;

        const isPlay = (optPlayMode !== undefined) ? !!optPlayMode : this.isPlayMode;
        const isStartEffectPlayed = (optStartEffectPlayed !== undefined) ? !!optStartEffectPlayed : !!note._startEffectPlayed;
        const allowMineAnswer = (optMinePlayAnswer !== undefined) ? Boolean(optMinePlayAnswer) : Boolean(this.minePlayAnswer);

        if (options.holdEnd && note.type === 'hold' && !note.isMine) {
            return this._getHoldEndSfxEvents(note, targetTime, { isPlay, includeAnswer, grade: optGrade, detune: optDetune });
        }

        // ========================================================
        // 1. 主編輯器模式 (不帶 detune)
        // ========================================================
        if (!isPlay) {
            switch (note.type) {
                case 'tap':
                    if (note.isMine) {
                        key = (includeAnswer && allowMineAnswer) ? 'answer' : '';
                        break;
                    }
                    if (note.isBreak) {
                        key = 'judge_break';
                        events.push({ key: 'break', time: targetTime, isMono: true, volume: clampVolume(this.sfxVolumes['break'], this.MAX_VOLUME_LIMIT) });
                    } else if (note.isEx) {
                        key = 'judge_ex';
                    } else {
                        key = 'judge';
                    }
                    if (includeAnswer) {
                        events.push({ key: 'answer', time: targetTime, isMono: false, volume: clampVolume(this.sfxVolumes['answer'], this.MAX_VOLUME_LIMIT) });
                    }
                    break;
                case 'hold':
                    if (note.isMine) {
                        key = (includeAnswer && allowMineAnswer) ? 'answer' : '';
                        break;
                    }
                    if (includeAnswer) {
                        events.push({ key: 'answer', time: targetTime, isMono: false, volume: clampVolume(this.sfxVolumes['answer'], this.MAX_VOLUME_LIMIT) });
                    }
                    if (!isStartEffectPlayed) {
                        if (note.isBreak) {
                            key = 'judge_break';
                            events.push({ key: 'break', time: targetTime, isMono: true, volume: clampVolume(this.sfxVolumes['break'], this.MAX_VOLUME_LIMIT) });
                        } else {
                            if (note.isEx) key = 'judge_ex';
                            else key = 'judge';
                        }
                        isMono = false;
                    } else {
                        return events;
                    }
                    break;
                case 'touch':
                    if (note.isMine) {
                        key = (includeAnswer && allowMineAnswer) ? 'answer' : '';
                        break;
                    }
                    key = 'touch';
                    isMono = false;
                    if (includeAnswer) {
                        events.push({ key: 'answer', time: targetTime, isMono: false, volume: clampVolume(this.sfxVolumes['answer'], this.MAX_VOLUME_LIMIT) });
                    }
                    if (note.isHanabi && includeHanabi) {
                        if (note.holdDuration >= 0) {
                            if (isStartEffectPlayed) {
                                key = 'hanabi';
                                isMono = true;
                            } else {
                                return events;
                            }
                        } else {
                            key = 'hanabi';
                            isMono = true;
                        }
                    }
                    if (isStartEffectPlayed && !(note.isHanabi && includeHanabi)) return events;
                    break;
                case 'slide':
                    if (note.isMine) {
                        key = '';
                        break;
                    }
                    if (!isStartEffectPlayed) {
                        if (note.isBreak) {
                            key = 'break_slide_start';
                        } else {
                            key = 'slide';
                        }
                        isMono = false;
                    } else {
                        if (note.isBreak) {
                            const breakSlideVol = clampVolume(
                                this.sfxVolumes['break_slide'] ?? this.sfxVolumes['judge_break_slide'] ?? this.sfxVolumes['judge_break'] ?? this.sfxVolumes['judge'] ?? 0.4,
                                this.MAX_VOLUME_LIMIT
                            );
                            events.push({ key: 'break_slide', time: targetTime, isMono: true, volume: breakSlideVol });
                            key = 'judge_break_slide';
                            isMono = false;
                        } else {
                            key = '';
                            return events;
                        }
                    }
                    break;
                default:
                    return events;
            }

            if (key) {
                const vol = clampVolume(
                    this.sfxVolumes[key] ?? (key === 'judge_break_slide' ? (this.sfxVolumes['judge_break'] ?? this.sfxVolumes['judge'] ?? 0.4) : 1),
                    this.MAX_VOLUME_LIMIT
                );
                events.push({ key, time: targetTime, isMono, volume: vol });
            }
            console.log(events);
            return events;
        }

        // ========================================================
        // 2. Play 遊戲模式 (支援判定音高、專屬音效、Break Slide 專屬邏輯)
        // ========================================================
        const grade = optGrade || note.judgeResult?.grade || note._headJudge?.grade || null;
        const getJudgeSampleKey = (g, isBreak = false) => {
            if (isBreak) {
                return 'judge_break';
            }
            if (g === 'GREAT') return 'judge_great';
            if (g === 'GOOD') return 'judge_good';
            return 'judge';
        };

        const judgeDetune = typeof optDetune === 'number' ? optDetune : (this.GRADE_DETUNE[grade] ?? 0);

        switch (note.type) {
            case 'tap':
                if (note.isMine) {
                    key = (includeAnswer && allowMineAnswer) ? 'answer' : '';
                    break;
                }
                if (note.isBreak) {
                    key = getJudgeSampleKey(grade, true);
                    if (grade === 'CRITICAL_PERFECT') events.push({
                        key: 'break',
                        time: targetTime,
                        isMono: true,
                        volume: clampVolume(this.sfxVolumes['break'], this.MAX_VOLUME_LIMIT),
                        detune: 0
                    });
                } else if (note.isEx) {
                    key = 'judge_ex';
                } else {
                    key = getJudgeSampleKey(grade, false);
                }
                if (includeAnswer) {
                    events.push({
                        key: 'answer',
                        time: targetTime,
                        isMono: false,
                        volume: clampVolume(this.sfxVolumes['answer'], this.MAX_VOLUME_LIMIT),
                        detune: 0
                    });
                }
                break;
            case 'hold':
                if (note.isMine) {
                    key = (includeAnswer && allowMineAnswer) ? 'answer' : '';
                    break;
                }
                if (includeAnswer) {
                    events.push({
                        key: 'answer',
                        time: targetTime,
                        isMono: false,
                        volume: clampVolume(this.sfxVolumes['answer'], this.MAX_VOLUME_LIMIT),
                        detune: 0
                    });
                }
                // 僅在打擊判定命中且尚未播放過開頭音效時播放起手打擊音（結尾音效另走 holdEnd 分支）
                if (isHitSound && !isStartEffectPlayed) {
                    if (note.isBreak) {
                        key = getJudgeSampleKey(grade, true);
                        if (grade === 'CRITICAL_PERFECT') events.push({
                            key: 'break',
                            time: targetTime,
                            isMono: true,
                            volume: clampVolume(this.sfxVolumes['break'], this.MAX_VOLUME_LIMIT),
                            detune: 0
                        });
                    } else {
                        if (note.isEx) key = 'judge_ex';
                        else key = getJudgeSampleKey(grade, false);
                    }
                    isMono = false;
                } else {
                    return events;
                }
                break;
            case 'touch':
                if (note.isMine) {
                    key = (includeAnswer && allowMineAnswer) ? 'answer' : '';
                    break;
                }
                key = 'touch';
                isMono = false;
                if (includeAnswer) {
                    events.push({
                        key: 'answer',
                        time: targetTime,
                        isMono: false,
                        volume: clampVolume(this.sfxVolumes['answer'], this.MAX_VOLUME_LIMIT),
                        detune: 0
                    });
                }
                if (note.isHanabi && includeHanabi) {
                    if (note.holdDuration >= 0) {
                        if (isStartEffectPlayed) {
                            key = 'hanabi';
                            isMono = true;
                        } else {
                            return events;
                        }
                    } else {
                        key = 'hanabi';
                        isMono = true;
                    }
                }
                if (!isHitSound && isStartEffectPlayed && !(note.isHanabi && includeHanabi)) return events;
                break;
            case 'slide':
                if (note.isMine) {
                    key = '';
                    break;
                }
                if (!isStartEffectPlayed) {
                    if (note.isBreak) {
                        key = 'break_slide_start';
                    } else {
                        key = 'slide';
                    }
                    isMono = false;
                } else {
                    if (note.isBreak) {
                        const breakSlideVol = clampVolume(
                            this.sfxVolumes['break_slide'] ?? this.sfxVolumes['judge_break_slide'] ?? this.sfxVolumes['judge_break'] ?? this.sfxVolumes['judge'] ?? 0.4,
                            this.MAX_VOLUME_LIMIT
                        );
                        events.push({
                            key: 'break_slide',
                            time: targetTime,
                            isMono: true,
                            volume: breakSlideVol,
                            detune: judgeDetune
                        });
                        key = 'judge_break_slide';
                        isMono = false;
                    } else {
                        // 一般 slide 結尾不應該要有 judge 音效
                        key = '';
                        return events;
                    }
                }
                break;
            default:
                return events;
        }

        if (key) {
            const isNonPitchKey = (key === 'answer' || key === 'hanabi' || key === 'clock');
            const volKey = (key === 'judge_great' || key === 'judge_good') ? 'judge' : key;
            const vol = clampVolume(
                this.sfxVolumes[volKey] ?? (volKey === 'judge_break_slide' ? (this.sfxVolumes['judge_break'] ?? this.sfxVolumes['judge'] ?? 0.4) : 1),
                this.MAX_VOLUME_LIMIT
            );
            events.push({
                key,
                time: targetTime,
                isMono,
                volume: vol,
                detune: isNonPitchKey ? 0 : judgeDetune
            });
        }
        return events;
    }

    /**
     * 內部檢查冷卻時間並使用二分插入佇列
     */
    _checkAndPush(key, targetTime, isMono, volume = 1, detune = 0) {
        const now = performance.now();
        const lastTime = this.lastQueuedTimes.get(key) || 0;

        if (now - lastTime < this.MIN_INTERVAL) return;

        this.lastQueuedTimes.set(key, now);
        const item = {
            key,
            targetTime,
            isMono,
            volume: clampVolume(volume, this.MAX_VOLUME_LIMIT),
            detune: Number(detune) || 0
        };

        // 使用 O(log N) 二分搜尋插入維持有序，取代 O(N log N) 排序
        const len = this.soundQueue.length;
        if (len === 0 || targetTime >= this.soundQueue[len - 1].targetTime) {
            this.soundQueue.push(item);
        } else {
            let low = 0, high = len;
            while (low < high) {
                const mid = (low + high) >>> 1;
                if (this.soundQueue[mid].targetTime <= targetTime) low = mid + 1;
                else high = mid;
            }
            this.soundQueue.splice(low, 0, item);
        }
    }

    /**
     * 在遊戲 Loop (requestAnimationFrame) 中呼叫，處理播放
     */
    update(globalTime) {
        const lookAhead = 0.1; // 100ms look-ahead
        while (this.soundQueue.length > 0 && globalTime + lookAhead >= this.soundQueue[0].targetTime) {
            const { key, isMono, volume, targetTime, detune = 0 } = this.soundQueue.shift();
            // 若音效落後超過 50ms（例如跳轉 seek 後殘留），果斷丟棄避免音爆與主線程卡頓
            if (targetTime < globalTime - 0.05) {
                continue;
            }
            const playTime = this.ctx.currentTime + (targetTime - globalTime) / this.playbackRate;
            this.play(key, isMono, volume, playTime, detune);
        }
    }

    /**
     * 執行最終播放 (Web Audio API 核心)
     */
    play(key, isMono = false, volume = 1, playTime = null, detune = 0) {
        this.ensureContextSync();
        const buffer = this.bufferMap.get(key);
        if (!buffer) return;

        if (isMono && this.playingSources.has(key)) {
            try {
                const oldSource = this.playingSources.get(key);
                const stopTime = playTime !== null ? Math.max(this.ctx.currentTime, playTime) : this.ctx.currentTime;
                oldSource.stop(stopTime);
            } catch (e) { }
        }

        const source = this.ctx.createBufferSource();
        source.buffer = buffer;

        // 設定音高 (detune 以音分為單位，100 cents = 1 半音；若瀏覽器不支援 detune 則回退至 playbackRate)
        if (detune !== 0) {
            if (source.detune) {
                source.detune.setValueAtTime(detune, this.ctx.currentTime);
            } else if (source.playbackRate) {
                source.playbackRate.setValueAtTime(Math.pow(2, detune / 1200), this.ctx.currentTime);
            }
        }

        const gainNode = this.ctx.createGain();
        gainNode.gain.value = clampVolume(volume, this.MAX_VOLUME_LIMIT);

        source.connect(gainNode);
        gainNode.connect(this.sfxGainNode);

        if (isMono) {
            this.playingSources.set(key, source);
            source.onended = () => {
                if (this.playingSources.get(key) === source) {
                    this.playingSources.delete(key);
                }
            };
        }

        if (playTime !== null) {
            const timeToPlay = Math.max(this.ctx.currentTime, playTime);
            source.start(timeToPlay);
            this.scheduledSources.add(source);
            const prevOnEnded = source.onended;
            source.onended = () => {
                this.scheduledSources.delete(source);
                if (prevOnEnded) prevOnEnded();
            };
        } else {
            source.start(0);
        }
    }

    startLongSound(id, key, offset = 0, volume = null) {
        const buffer = this.bufferMap.get(key);
        const loop = this.loopPoints[key];
        if (!buffer || this.activeLongSounds.has(id)) return;

        this.ensureContextSync();

        const source = this.ctx.createBufferSource();
        source.buffer = buffer;

        let startTimeWithinBuffer = offset;

        if (loop) {
            source.loop = true;
            source.loopStart = loop.start;
            source.loopEnd = loop.end;

            if (offset >= loop.end) {
                const loopDuration = loop.end - loop.start;
                const timeInsideLoop = (offset - loop.end) % loopDuration;
                startTimeWithinBuffer = loop.start + timeInsideLoop;
            }
        } else {
            if (offset >= buffer.duration) return;
        }

        const gainNode = this.ctx.createGain();
        const requestedVol = (volume !== null && volume !== undefined) ? volume : 1.0;
        this.activeLongSounds.set(id, { source, gainNode, key, volume: requestedVol });

        const keyVol = this.sfxVolumes[key] ?? 1.0;
        const baseVol = keyVol * requestedVol;

        let count = 0;
        for (const item of this.activeLongSounds.values()) {
            if (item.key === key) count++;
        }
        if (count === 0) count = 1;

        const initialGain = clampVolume(baseVol / count, this.MAX_VOLUME_LIMIT);
        gainNode.gain.setValueAtTime(initialGain, this.ctx.currentTime);

        source.connect(gainNode);
        gainNode.connect(this.longSoundGainNode);

        source.start(0, Math.max(0, startTimeWithinBuffer));
        this._updateLongSoundGains();
    }

    _updateLongSoundGains() {
        if (!this.ctx) return;
        const now = this.ctx.currentTime;

        const keyCounts = new Map();
        for (const item of this.activeLongSounds.values()) {
            keyCounts.set(item.key, (keyCounts.get(item.key) || 0) + 1);
        }

        for (const item of this.activeLongSounds.values()) {
            const count = keyCounts.get(item.key) || 1;
            const keyVol = this.sfxVolumes[item.key] ?? 1.0;
            const requestedVol = (item.volume !== null && item.volume !== undefined) ? item.volume : 1.0;
            const baseVol = keyVol * requestedVol;
            const targetGain = clampVolume(baseVol / count, this.MAX_VOLUME_LIMIT);

            item.gainNode.gain.setTargetAtTime(targetGain, now, 0.02);
        }
    }

    stopLongSound(id) {
        if (this.activeLongSounds.has(id)) {
            const { source, gainNode } = this.activeLongSounds.get(id);
            gainNode.gain.setTargetAtTime(0.001, this.ctx.currentTime, 0.01);
            try {
                source.stop(this.ctx.currentTime + 0.05);
            } catch (e) { }
            this.activeLongSounds.delete(id);
            this._updateLongSoundGains();
        }
    }

    stopAllLongSounds() {
        for (const id of Array.from(this.activeLongSounds.keys())) {
            this.stopLongSound(id);
        }
        this.activeLongSounds.clear();
    }

    /**
     * 設定是否啟用預渲染音效播放（非模擬模式渲染完整音效，模擬模式僅渲染 answer 音效）
     */
    setUseRenderedSfx(enabled) {
        const next = Boolean(enabled);
        this.useRenderedSfx = next;
        if (!next) {
            this.stopRenderedSfx();
            this.renderedSfxBuffer = null;
            this.renderedSfxDirty = true;
            this._renderedSfxKey = null;
            this._renderedSfxEmpty = false;
        }
    }

    /**
     * 標記預渲染音效已過期，下次播放或同步時重新渲染
     */
    invalidateRenderedSfx() {
        this._sfxVersion++;
        this.renderedSfxDirty = true;
        this._renderedSfxKey = null;
        this._renderedSfxEmpty = false;
        this.renderedSfxBuffer = null;
        this.stopRenderedSfx();
    }

    /**
     * 檢查目前是否可使用預渲染音效
     * @param {'full'|'answerOnly'|null} [expectedMode=null]
     */
    isRenderedSfxReady(expectedMode = null) {
        if (!Boolean(this.useRenderedSfx) || this.renderedSfxDirty) return false;
        if (this.renderedSfxBuffer === null && !this._renderedSfxEmpty) return false;
        if (expectedMode === 'answerOnly') {
            return this._renderedSfxMode === 'answerOnly';
        }
        return !this.isPlayMode && this._renderedSfxMode === 'full';
    }

    /**
     * 確保預渲染音效已針對當前譜面、設定與模式（full / answerOnly）完成混音
     */
    ensureRenderedSfx({ notes = [], settings = {}, clockBpm = 60, answerOnly = false } = {}) {
        const isAnswerOnly = Boolean(answerOnly);
        if ((!isAnswerOnly && this.isPlayMode) || !this.useRenderedSfx || !this.ctx) {
            return false;
        }
        if (!this.sfxBuffersReady && this.bufferMap.size === 0) {
            return false;
        }

        const safeNotes = Array.isArray(notes) ? notes : [];
        const playHoldEnd = settings?.playHoldEnd !== false;
        const readyBeat = isAnswerOnly ? false : Boolean(settings?.readyBeat);
        const effBpm = (!isAnswerOnly && readyBeat && clockBpm > 0) ? Number(clockBpm) : 0;
        const minePlayAnswer = Boolean(settings?.minePlayAnswer);
        const mode = isAnswerOnly ? 'answerOnly' : 'full';

        if (
            !this.renderedSfxDirty &&
            this._renderedSfxMode === mode &&
            this._renderedSfxKey &&
            this._renderedSfxKey.mode === mode &&
            this._renderedSfxKey.notes === safeNotes &&
            this._renderedSfxKey.noteCount === safeNotes.length &&
            this._renderedSfxKey.playHoldEnd === playHoldEnd &&
            this._renderedSfxKey.readyBeat === readyBeat &&
            this._renderedSfxKey.clockBpm === effBpm &&
            this._renderedSfxKey.minePlayAnswer === minePlayAnswer &&
            this._renderedSfxKey.sfxVersion === this._sfxVersion
        ) {
            return this.renderedSfxBuffer !== null || this._renderedSfxEmpty;
        }

        const result = renderNonPlayChartSfx({
            notes: safeNotes,
            settings,
            clockBpm,
            audioManager: this,
            sampleRate: this.ctx.sampleRate,
            answerOnly: isAnswerOnly,
            createBuffer: typeof this.ctx.createBuffer === 'function'
                ? (ch, len, sr) => this.ctx.createBuffer(ch, len, sr)
                : undefined,
        });

        this.renderedSfxBuffer = result.buffer;
        this.renderedSfxOriginTime = result.originTime || 0;
        this._renderedSfxMode = mode;
        this._renderedSfxEmpty = !result.buffer && result.eventCount === 0 && result.longEventCount === 0;
        this.renderedSfxDirty = false;
        this._renderedSfxKey = {
            mode,
            notes: safeNotes,
            noteCount: safeNotes.length,
            playHoldEnd,
            readyBeat,
            clockBpm: effBpm,
            minePlayAnswer,
            sfxVersion: this._sfxVersion,
        };

        return this.renderedSfxBuffer !== null || this._renderedSfxEmpty;
    }

    /**
     * 以指定 globalTime 播放預渲染音效（支援與 BGM 同 AudioContext 時間錨點樣本級對齊）
     */
    playRenderedSfx(globalTime = 0, { startAtCtxTime = null, allowInPlayMode = false } = {}) {
        this.stopRenderedSfx();
        const allowedInCurrentMode = !this.isPlayMode || (allowInPlayMode && this._renderedSfxMode === 'answerOnly');
        if (!allowedInCurrentMode || !this.useRenderedSfx || !this.ctx || !this.renderedSfxBuffer) {
            return;
        }

        this.ensureContextSync();
        if (this._needsResume()) {
            this._resumeContext('playRenderedSfx');
        }

        const offsetSec = (Number(globalTime) || 0) - (this.renderedSfxOriginTime || 0);
        const bufDuration = this.renderedSfxBuffer.duration;
        if (offsetSec >= bufDuration) {
            return;
        }

        const source = this.ctx.createBufferSource();
        source.buffer = this.renderedSfxBuffer;
        source.playbackRate.value = this.playbackRate || 1.0;
        source.connect(this.sfxGainNode);

        const nowCtx = this.ctx.currentTime;
        const anchorCtx = (startAtCtxTime !== null && Number.isFinite(startAtCtxTime))
            ? Math.max(nowCtx, startAtCtxTime)
            : nowCtx;

        this.renderedSfxSource = source;
        source.onended = () => {
            if (this.renderedSfxSource === source) {
                this.renderedSfxSource = null;
            }
        };

        try {
            if (offsetSec >= 0) {
                source.start(anchorCtx, offsetSec);
            } else {
                const rate = this.playbackRate || 1.0;
                const delayCtxSec = (-offsetSec) / rate;
                source.start(anchorCtx + delayCtxSec, 0);
            }
        } catch (e) {
            console.warn('[Audio] playRenderedSfx start failed:', e);
            if (this.renderedSfxSource === source) {
                this.renderedSfxSource = null;
            }
        }
    }

    stopRenderedSfx() {
        if (this.renderedSfxSource) {
            const src = this.renderedSfxSource;
            this.renderedSfxSource = null;
            try {
                src.onended = null;
                src.stop();
                src.disconnect();
            } catch (e) { }
        }
    }

    clearSoundQueue() {
        this.soundQueue = [];
        this.lastQueuedTimes.clear();
    }
}

export const audioManager = new AudioManager();
