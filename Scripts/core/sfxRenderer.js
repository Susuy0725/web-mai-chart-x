/**
 * @file sfxRenderer.js
 * @description 非遊玩模擬模式專用離線音效渲染器。
 * 預先收集譜面音符與節拍器（若啟用）的所有 SFX 觸發事件，
 * 混音輸出為單一 AudioBuffer 供播放引擎進行樣本級同步播放，取代即時 rAF 排程。
 */

const DEFAULT_MAX_RENDER_DURATION_SEC = 1800; // 安全上限：最長 30 分鐘，避免編譜輸入錯誤數字導致 OOM

function clampVolume(val, max = 1.0, min = 0.0) {
    const num = Number(val);
    if (!Number.isFinite(num)) return min;
    return Math.max(min, Math.min(max, num));
}

function buildBufferFallback(numChannels, length, sampleRate, createBuffer) {
    if (typeof createBuffer === 'function') {
        return createBuffer(numChannels, length, sampleRate);
    }
    if (typeof AudioBuffer === 'function') {
        return new AudioBuffer({ length, numberOfChannels: numChannels, sampleRate });
    }
    throw new Error('[SfxRenderer] 找不到可用的 AudioBuffer 建立函式');
}

/**
 * 將重疊的長音效區間切分為多段，每段附帶同時發聲數 activeCount，
 * 讓 mix 迴圈能以 O(1) 取得均分音量並與即時 _updateLongSoundGains 行為一致。
 */
function buildLongSoundSegments(longEventsForKey) {
    if (!longEventsForKey || longEventsForKey.length === 0) return [];
    const pointsSet = new Set();
    for (const ev of longEventsForKey) {
        if (Number.isFinite(ev.startSec) && Number.isFinite(ev.endSec) && ev.endSec > ev.startSec) {
            pointsSet.add(ev.startSec);
            pointsSet.add(ev.endSec);
        }
    }
    if (pointsSet.size < 2) return [];
    const points = Array.from(pointsSet).sort((a, b) => a - b);
    const segments = [];
    for (let i = 0; i < points.length - 1; i++) {
        const segStart = points[i];
        const segEnd = points[i + 1];
        if (segEnd <= segStart) continue;
        const mid = (segStart + segEnd) * 0.5;
        let activeCount = 0;
        for (const ev of longEventsForKey) {
            if (mid >= ev.startSec && mid < ev.endSec) {
                activeCount++;
            }
        }
        if (activeCount > 0) {
            segments.push({ startSec: segStart, endSec: segEnd, activeCount });
        }
    }
    return segments;
}

/**
 * 收集譜面音效事件與長音效事件（時間座標為譜面 globalTime）。
 * 支援一般模式（全音效）與模擬模式專用 answerOnly 模式（僅收集 answer 提示音）。
 * 不會修改任何傳入的 note 物件屬性。
 * @param {Object} params
 * @param {Array<Object>} params.notes
 * @param {Object} [params.settings]
 * @param {number} [params.clockBpm=60]
 * @param {Object} params.audioManager
 * @param {boolean} [params.answerOnly=false]
 * @returns {{ sfxEvents: Array<Object>, longSoundEvents: Array<Object> }}
 */
export function collectNonPlayChartSfxEvents({ notes = [], settings = {}, clockBpm = 60, audioManager, answerOnly = false }) {
    const sfxEvents = [];
    const longSoundEvents = [];
    if (!audioManager) {
        return { sfxEvents, longSoundEvents };
    }
    if (!answerOnly && typeof audioManager.getSfxEventsForNote !== 'function') {
        return { sfxEvents, longSoundEvents };
    }

    const sfxFrameSet = new Set();
    const maxVolLimit = audioManager.MAX_VOLUME_LIMIT ?? 1.0;
    const playHoldEnd = settings?.playHoldEnd !== false;
    const minePlayAnswer = Boolean(settings?.minePlayAnswer);

    const pushDeduped = (ev) => {
        if (!ev || !ev.key || !Number.isFinite(ev.time)) return;
        const timeMs = Math.round(ev.time * 1000);
        const dedupeKey = `${timeMs}_${ev.key}`;
        if (sfxFrameSet.has(dedupeKey)) return;
        sfxFrameSet.add(dedupeKey);
        sfxEvents.push({
            key: ev.key,
            time: ev.time,
            isMono: Boolean(ev.isMono),
            volume: clampVolume(ev.volume ?? 1.0, maxVolLimit),
            detune: Number(ev.detune) || 0,
        });
    };

    if (answerOnly) {
        const answerVol = clampVolume(audioManager.sfxVolumes?.answer ?? 1.0, maxVolLimit);
        for (let i = 0; i < notes.length; i++) {
            const note = notes[i];
            if (!note || !Number.isFinite(note.time)) continue;
            if (note.type === 'slide') continue;
            if (note.isMine && !minePlayAnswer) continue;

            pushDeduped({
                key: 'answer',
                time: note.time,
                isMono: false,
                volume: answerVol,
                detune: 0,
            });

            const isHoldNote = (note.holdDuration > 0 || note.isHold || note.type === 'hold');
            if (isHoldNote && (note.holdDuration ?? 0) > 0 && playHoldEnd) {
                pushDeduped({
                    key: 'answer',
                    time: note.time + note.holdDuration,
                    isMono: false,
                    volume: answerVol,
                    detune: 0,
                });
            }
        }
        sfxEvents.sort((a, b) => a.time - b.time);
        return { sfxEvents, longSoundEvents };
    }

    if (settings?.readyBeat) {
        const effectiveBpm = (clockBpm && clockBpm > 0) ? clockBpm : 60;
        const beatDuration = 240 / effectiveBpm;
        const clockVol = clampVolume(audioManager.sfxVolumes?.clock ?? 0.8, maxVolLimit);
        for (let i = 0; i < 4; i++) {
            pushDeduped({
                key: 'clock',
                time: (i / 4) * beatDuration,
                isMono: false,
                volume: clockVol,
                detune: 0,
            });
        }
    }

    for (let i = 0; i < notes.length; i++) {
        const note = notes[i];
        if (!note || !Number.isFinite(note.time)) continue;

        const skipT = (note.holdDuration ?? 0) + (note.slideDuration ?? 0) + (note.slideDelay ?? 0);
        const startTargetT = note.time + (note.slideDelay ?? 0);
        const endTargetT = note.time + skipT;

        if (!(note.type === 'slide' && !note.firstSlide)) {
            const startEvents = audioManager.getSfxEventsForNote(note, startTargetT, {
                isPlayMode: false,
                startEffectPlayed: false,
                minePlayAnswer,
            });
            for (const ev of startEvents) {
                pushDeduped(ev);
            }
        }

        const shouldPlayEndSound =
            (note.type === 'slide' && note.lastSlide && note.isBreak) ||
            note.isHanabi ||
            (note.holdDuration !== undefined && note.type !== 'tap' && playHoldEnd);

        if (shouldPlayEndSound) {
            const endEvents = audioManager.getSfxEventsForNote(note, endTargetT, {
                isPlayMode: false,
                startEffectPlayed: true,
                holdEnd: true,
                minePlayAnswer,
            });
            for (const ev of endEvents) {
                pushDeduped(ev);
            }
        }

        if (note.type === 'touch' && note.holdDuration > 0 && Number.isFinite(note.holdDuration)) {
            longSoundEvents.push({
                key: 'touchHold_riser',
                startSec: note.time,
                endSec: note.time + note.holdDuration,
            });
        }
    }

    sfxEvents.sort((a, b) => a.time - b.time);
    return { sfxEvents, longSoundEvents };
}

/**
 * 將音效事件與長音效離線混音至指定採樣率與時長之 AudioBuffer。
 * @param {Object} params
 * @param {Array<Object>} params.sfxEvents
 * @param {Array<Object>} params.longSoundEvents
 * @param {Object} params.audioManager
 * @param {number} params.sampleRate
 * @param {number} [params.originTime=0] 輸出緩衝第 0 樣本對應的譜面時間 (秒)
 * @param {number} params.durationSec 輸出緩衝時長 (秒)
 * @param {number} [params.sfxMasterScale=1.0] 額外乘上的主 SFX 音量倍率（即時播放由 sfxGainNode 控制，故預設為 1.0）
 * @param {number} [params.maxDurationSec=1800]
 * @param {Function} [params.createBuffer]
 * @returns {AudioBuffer|null}
 */
export function mixSfxEventsToBuffer({
    sfxEvents = [],
    longSoundEvents = [],
    audioManager,
    sampleRate,
    originTime = 0,
    durationSec,
    sfxMasterScale = 1.0,
    maxDurationSec = DEFAULT_MAX_RENDER_DURATION_SEC,
    createBuffer,
}) {
    if (!audioManager?.bufferMap || sfxEvents.length === 0 && longSoundEvents.length === 0) {
        return null;
    }

    const sr = (Number.isFinite(sampleRate) && sampleRate > 0) ? sampleRate : 48000;
    const clampedDurationSec = Math.min(Math.max(0, Number(durationSec) || 0), maxDurationSec);
    const outLen = Math.ceil(clampedDurationSec * sr);
    if (outLen <= 0) return null;

    let outCh = 1;
    const collectChannels = (key) => {
        const b = audioManager.bufferMap.get(key);
        if (b && b.numberOfChannels > outCh) {
            outCh = b.numberOfChannels;
        }
    };
    for (const ev of sfxEvents) collectChannels(ev.key);
    for (const lev of longSoundEvents) collectChannels(lev.key);

    const out = buildBufferFallback(outCh, outLen, sr, createBuffer);
    const channelData = [];
    for (let ch = 0; ch < outCh; ch++) {
        channelData.push(out.getChannelData(ch));
    }

    const maxRenderEndTime = originTime + clampedDurationSec;

    // 1. 混音長音效（touchHold_riser 等）
    if (longSoundEvents.length > 0) {
        const groupedLong = new Map();
        for (const lev of longSoundEvents) {
            if (!lev?.key || !(lev.endSec > lev.startSec)) continue;
            if (lev.endSec <= originTime || lev.startSec >= maxRenderEndTime) continue;
            let list = groupedLong.get(lev.key);
            if (!list) {
                list = [];
                groupedLong.set(lev.key, list);
            }
            list.push(lev);
        }

        for (const [key, list] of groupedLong.entries()) {
            const sfxBuf = audioManager.bufferMap.get(key);
            if (!sfxBuf) continue;

            const loop = audioManager.loopPoints?.[key] || null;
            const keyVol = clampVolume(audioManager.sfxVolumes?.[key] ?? 1.0, audioManager.MAX_VOLUME_LIMIT ?? 1.0);
            const sfxRate = sfxBuf.sampleRate || sr;
            const sfxDuration = sfxBuf.length / sfxRate;
            const srcChCount = sfxBuf.numberOfChannels;
            const segments = buildLongSoundSegments(list);

            for (const lev of list) {
                const clampedEnd = Math.min(lev.endSec, maxRenderEndTime);
                const fadeOutSec = Math.min(0.005, (clampedEnd - lev.startSec) * 0.5);
                const fadeStartSec = clampedEnd - fadeOutSec;

                for (const seg of segments) {
                    if (seg.endSec <= lev.startSec || seg.startSec >= clampedEnd) continue;
                    const s0Sec = Math.max(seg.startSec, lev.startSec, originTime);
                    const s1Sec = Math.min(seg.endSec, clampedEnd);
                    if (s0Sec >= s1Sec) continue;

                    const startIdx = Math.max(0, Math.floor((s0Sec - originTime) * sr));
                    const endIdx = Math.min(outLen, Math.floor((s1Sec - originTime) * sr));
                    if (startIdx >= endIdx) continue;

                    const finalVol = (keyVol / seg.activeCount) * sfxMasterScale;
                    if (finalVol <= 0) continue;

                    for (let ch = 0; ch < outCh; ch++) {
                        const src = sfxBuf.getChannelData(ch < srcChCount ? ch : 0);
                        const srcLen = src.length;
                        const dst = channelData[ch];

                        for (let idx = startIdx; idx < endIdx; idx++) {
                            const currentSec = originTime + idx / sr;
                            let sampleSec = currentSec - lev.startSec;
                            if (loop) {
                                if (sampleSec >= loop.end) {
                                    sampleSec = loop.start + ((sampleSec - loop.end) % (loop.end - loop.start));
                                }
                            } else if (sampleSec >= sfxDuration) {
                                break;
                            }

                            const srcPos = sampleSec * sfxRate;
                            const srcIdx0 = Math.floor(srcPos);
                            const srcIdx1 = srcIdx0 + 1 < srcLen ? srcIdx0 + 1 : srcIdx0;
                            const frac = srcPos - srcIdx0;
                            const v0 = src[srcIdx0] || 0;
                            const v1 = src[srcIdx1] || 0;
                            let val = (v0 * (1 - frac) + v1 * frac) * finalVol;

                            if (fadeOutSec > 0 && currentSec > fadeStartSec) {
                                val *= Math.max(0, (clampedEnd - currentSec) / fadeOutSec);
                            }

                            dst[idx] += val;
                        }
                    }
                }
            }
        }
    }

    // 2. 混音單發音效（已依 time 遞增排序）
    for (let i = 0; i < sfxEvents.length; i++) {
        const ev = sfxEvents[i];
        if (ev.time >= maxRenderEndTime) break;

        const sfxBuf = audioManager.bufferMap.get(ev.key);
        if (!sfxBuf) continue;

        const finalVol = (ev.volume ?? 1.0) * sfxMasterScale;
        if (finalVol <= 0) continue;

        const detune = ev.detune || 0;
        const srcRate = sfxBuf.sampleRate || sr;
        const pitchRatio = detune !== 0 ? Math.pow(2, detune / 1200) : 1.0;
        let maxEventDurSec = (sfxBuf.length / srcRate) / pitchRatio;
        let isTruncated = false;

        if (ev.isMono) {
            for (let j = i + 1; j < sfxEvents.length; j++) {
                if (sfxEvents[j].key === ev.key && sfxEvents[j].isMono) {
                    const cutoffDur = Math.max(0, sfxEvents[j].time - ev.time);
                    if (cutoffDur < maxEventDurSec) {
                        maxEventDurSec = cutoffDur;
                        isTruncated = true;
                    }
                    break;
                }
            }
        }

        const dstStart = Math.floor((ev.time - originTime) * sr);
        const maxDstSamples = Math.floor(maxEventDurSec * sr);
        if (maxDstSamples <= 0) continue;

        const clipStart = Math.max(0, -dstStart);
        const clipEnd = Math.min(maxDstSamples, outLen - dstStart);
        if (clipStart >= clipEnd) continue;

        const fadeSamples = isTruncated
            ? Math.min(Math.floor(0.005 * sr), Math.floor(maxDstSamples * 0.5))
            : 0;
        const fadeThreshold = maxDstSamples - fadeSamples;

        const srcChCount = sfxBuf.numberOfChannels;
        const isDirectRate = (srcRate === sr && detune === 0);

        if (isDirectRate) {
            for (let ch = 0; ch < outCh; ch++) {
                const src = sfxBuf.getChannelData(ch < srcChCount ? ch : 0);
                const dst = channelData[ch];
                const safeEnd = Math.min(clipEnd, src.length);

                if (fadeSamples <= 0 || safeEnd <= fadeThreshold) {
                    for (let n = clipStart; n < safeEnd; n++) {
                        dst[dstStart + n] += src[n] * finalVol;
                    }
                } else {
                    for (let n = clipStart; n < fadeThreshold; n++) {
                        dst[dstStart + n] += src[n] * finalVol;
                    }
                    for (let n = Math.max(clipStart, fadeThreshold); n < safeEnd; n++) {
                        const fadeFactor = (maxDstSamples - n) / fadeSamples;
                        dst[dstStart + n] += src[n] * finalVol * fadeFactor;
                    }
                }
            }
        } else {
            const ratio = (srcRate / sr) * pitchRatio;
            for (let ch = 0; ch < outCh; ch++) {
                const src = sfxBuf.getChannelData(ch < srcChCount ? ch : 0);
                const dst = channelData[ch];
                const srcLen = src.length;

                for (let n = clipStart; n < clipEnd; n++) {
                    const srcPos = n * ratio;
                    const idx0 = Math.floor(srcPos);
                    if (idx0 >= srcLen) break;
                    const idx1 = idx0 + 1 < srcLen ? idx0 + 1 : idx0;
                    const frac = srcPos - idx0;
                    let val = (src[idx0] * (1 - frac) + src[idx1] * frac) * finalVol;

                    if (fadeSamples > 0 && n >= fadeThreshold) {
                        val *= (maxDstSamples - n) / fadeSamples;
                    }
                    dst[dstStart + n] += val;
                }
            }
        }
    }

    return out;
}

/**
 * 一站式為非遊玩模擬模式譜面建立預渲染音效 AudioBuffer。
 * 緩衝時間範圍從最早音效起點開始，覆蓋至最後一個音效尾音結束（受安全上限保護）。
 */
export function renderNonPlayChartSfx({
    notes = [],
    settings = {},
    clockBpm = 60,
    audioManager,
    sampleRate,
    maxDurationSec = DEFAULT_MAX_RENDER_DURATION_SEC,
    createBuffer,
    answerOnly = false,
}) {
    const { sfxEvents, longSoundEvents } = collectNonPlayChartSfxEvents({
        notes,
        settings,
        clockBpm,
        audioManager,
        answerOnly,
    });

    if (sfxEvents.length === 0 && longSoundEvents.length === 0) {
        return { buffer: null, originTime: 0, eventCount: 0, longEventCount: 0 };
    }

    const sr = sampleRate || audioManager.ctx?.sampleRate || 48000;
    let minTime = Infinity;
    let maxTime = -Infinity;

    for (const ev of sfxEvents) {
        const buf = audioManager.bufferMap?.get(ev.key);
        if (!buf) continue;
        if (ev.time < minTime) minTime = ev.time;
        const pitchRatio = ev.detune ? Math.pow(2, ev.detune / 1200) : 1.0;
        const bufDur = Number.isFinite(buf.duration) ? buf.duration : (buf.length / (buf.sampleRate || sr));
        const endT = ev.time + (bufDur / pitchRatio);
        if (endT > maxTime) maxTime = endT;
    }

    for (const lev of longSoundEvents) {
        const buf = audioManager.bufferMap?.get(lev.key);
        if (!buf) continue;
        if (lev.startSec < minTime) minTime = lev.startSec;
        if (lev.endSec > maxTime) maxTime = lev.endSec;
    }

    if (!Number.isFinite(minTime) || !Number.isFinite(maxTime) || maxTime <= minTime) {
        return { buffer: null, originTime: 0, eventCount: 0, longEventCount: 0 };
    }

    // 保留極小前置安全邊界避免首音捨入誤差
    const originTime = minTime;
    const rawDuration = (maxTime - originTime) + 0.02;
    const durationSec = Math.min(rawDuration, maxDurationSec);

    const buffer = mixSfxEventsToBuffer({
        sfxEvents,
        longSoundEvents,
        audioManager,
        sampleRate: sr,
        originTime,
        durationSec,
        sfxMasterScale: 1.0,
        maxDurationSec,
        createBuffer,
    });

    return {
        buffer,
        originTime,
        eventCount: sfxEvents.length,
        longEventCount: longSoundEvents.length,
    };
}
