import { SimulatedPlayController } from '../../_play/simplay.js';
import { buildPlayScoreRes } from '../core/noteScore.js';
import { isSimplayVirtualFingerEnabled } from '../core/settingNormalizers.js';
import {
    upperBound,
    prepareChartForPlayJudge,
    resetNotesForSeek,
    triggerManualHit,
    updateManualPlayState,
    evaluatePlayFrameScoreAndBuckets,
} from '../../_play/judgeEngine.js';

const SKIP_NOTE_RUNTIME_KEYS = new Set([
    'prevSlide', 'nextSlide', 'chainLeader', 'chainTail', 'chainList', 'headNote', 'touchGroup',
    'judgeQueue', 'judgeQueues', '_fullJudgeQueue', '_fullJudgeQueues',
    'judgeResult', '_headJudge', '_settledCommitted', '_missReported', '_mineTouched',
    '_startEffectPlayed', '_endEffectPlayed', '_slideStartPlayed', '_answerSoundPlayed',
    '_holdEndAnswerPlayed', '_hanabiSoundPlayed', '_riserActive', '_judgeEffectSpawned',
    '_judgeSettleTime', '_slideJudged', '_simplayAutoCompleted', '_simplayUseButton',
    '_lastSimStepIdx', '_singleAreaTriggered', '_lastQueued',
    'triggered', 'triggeredTime', 'headTriggered', 'unlocked', 'slideFinish', 'chainFinished',
    'hideStar', 'slideProgress', 'isHolding', '_holdPressed', 'holdFinish',
    '_headMiss', '_releaseDuration', '_waitReleaseSec',
]);

/**
 * 安全深拷貝譜面音符陣列供離線模擬或預覽使用，避免污染編輯器即時資料與循環參照。
 * @param {Array} notes
 * @returns {Array}
 */
export function cloneNotesForSimulation(notes) {
    if (!Array.isArray(notes) || notes.length === 0) return [];
    const cloned = new Array(notes.length);
    for (let i = 0; i < notes.length; i++) {
        const src = notes[i];
        if (!src || typeof src !== 'object') {
            cloned[i] = src;
            continue;
        }
        const copy = {};
        const keys = Object.keys(src);
        for (let k = 0; k < keys.length; k++) {
            const key = keys[k];
            if (SKIP_NOTE_RUNTIME_KEYS.has(key)) continue;
            copy[key] = src[key];
        }
        cloned[i] = copy;
    }
    return cloned;
}

/**
 * 離線模擬音效事件錄製器：將 Play 判定引擎產生的命中／滑條／結束／長按 Risers 音效轉為可混音的時間軸事件，
 * 不依賴 wall-clock interval 節流，確保快於即時倍率的影片渲染不漏音。
 */
export function createSimplayAudioRecorder(audioManager, musicDelay = 0, { start = 0, end = Infinity } = {}) {
    const sfxEvents = [];
    const longSoundEvents = [];
    const dedupeSet = new Set();
    const activeLongs = new Map();
    const maxVol = audioManager?.MAX_VOLUME_LIMIT ?? 1.0;
    const sfxVolumes = audioManager?.sfxVolumes || {};
    let currentRealTime = start;

    const pushEvent = (ev) => {
        if (!ev || !ev.key) return;
        const evTime = ev.time + (musicDelay || 0);
        if (evTime < start || evTime > end) return;
        const detune = ev.detune || 0;
        const timeMs = Math.floor(evTime * 1000);
        const dedupeKey = `${timeMs}_${ev.key}_${detune}`;
        if (dedupeSet.has(dedupeKey)) return;
        dedupeSet.add(dedupeKey);
        sfxEvents.push({
            key: ev.key,
            time: evTime,
            isMono: Boolean(ev.isMono),
            volume: ev.volume ?? 1.0,
            detune,
        });
    };

    const proxy = {
        sfxVolumes,
        loopPoints: audioManager?.loopPoints || {},
        MAX_VOLUME_LIMIT: maxVol,
        setCurrentRealTime(realTime) {
            currentRealTime = realTime;
        },
        getSfxEventsForNote(note, targetTime, options = {}) {
            return audioManager?.getSfxEventsForNote?.(note, targetTime, options) || [];
        },
        queueSoundSingle(sample, targetTime, isMono = false, detune = 0) {
            const volKey = (sample === 'judge_great' || sample === 'judge_good') ? 'judge' : sample;
            const fallbackVol = (volKey === 'judge_break_slide')
                ? (sfxVolumes['judge_break'] ?? sfxVolumes['judge'] ?? 0.4)
                : (volKey === 'break_slide')
                    ? (sfxVolumes['judge_break_slide'] ?? sfxVolumes['break'] ?? 0.4)
                    : 1.0;
            const vol = Math.max(0, Math.min(sfxVolumes[volKey] ?? fallbackVol, maxVol));
            pushEvent({ key: sample, time: targetTime, isMono, volume: vol, detune });
        },
        queueSound(note, targetTime, options = {}) {
            const events = audioManager?.getSfxEventsForNote?.(note, targetTime, options) || [];
            for (let i = 0; i < events.length; i++) {
                pushEvent(events[i]);
            }
        },
        queueHitSound(note, targetTime, grade = null) {
            const effectiveGrade = grade || note?.judgeResult?.grade || note?._headJudge?.grade || null;
            this.queueSound(note, targetTime, {
                includeAnswer: false,
                includeHanabi: false,
                isHitSound: true,
                grade: effectiveGrade,
                isPlayMode: true,
            });
        },
        startLongSound(id, key, offset = 0) {
            if (!id || !key || activeLongs.has(id)) return;
            const startSec = Math.max(start, currentRealTime - (Number(offset) || 0));
            activeLongs.set(id, { key, startSec });
        },
        stopLongSound(id) {
            const entry = activeLongs.get(id);
            if (!entry) return;
            activeLongs.delete(id);
            const endSec = Math.min(end, currentRealTime);
            if (endSec > entry.startSec) {
                longSoundEvents.push({ key: entry.key, startSec: entry.startSec, endSec });
            }
        },
        finalize() {
            for (const [id, entry] of activeLongs.entries()) {
                const endSec = Math.min(end, Math.max(entry.startSec, currentRealTime));
                if (endSec > entry.startSec) {
                    longSoundEvents.push({ key: entry.key, startSec: entry.startSec, endSec });
                }
                activeLongs.delete(id);
            }
            sfxEvents.sort((a, b) => a.time - b.time);
            return { sfxEvents, longSoundEvents };
        },
    };

    return proxy;
}

/**
 * 離線／預覽共用的遊玩模擬步進會話，統一驅動 SimulatedPlayController 與 judgeEngine。
 */
export class SimplayVideoSession {
    constructor(notes, { playScoreRes = null, difficulty = 5, renderer = null } = {}) {
        this.simplay = new SimulatedPlayController();
        this.usedSensorsThisFrame = new Set();
        this.buckets = { slide: [], tapnhold: [], touch: [] };
        this.datas = { notes: cloneNotesForSimulation(notes) };
        this.playScoreRes = playScoreRes || buildPlayScoreRes();
        this.difficulty = difficulty;
        this.renderer = renderer;
        this.lastGlobalTime = -Infinity;
        prepareChartForPlayJudge(this.datas);
    }

    reset(targetGlobalTime = -Infinity, { renderer = null } = {}) {
        const activeRenderer = renderer || this.renderer;
        resetNotesForSeek(this.datas, targetGlobalTime, {
            usedSensorsThisFrame: this.usedSensorsThisFrame,
            simplayController: this.simplay,
        });
        this.lastGlobalTime = targetGlobalTime;
        activeRenderer?.clearJudgeEffects?.();
        activeRenderer?.clearHitEffects?.();
    }

    step(globalTime, dt = 1 / 60, {
        renderer = null,
        settings = {},
        audioManager = null,
        playing = true,
        spawnEffects = true,
        randomOffsetOverride = null,
    } = {}) {
        const activeRenderer = renderer || this.renderer;
        const notes = this.datas.notes;
        const safeDt = Math.max(0.001, Number(dt) || (1 / 60));

        if (activeRenderer) {
            activeRenderer.isPlaying = Boolean(playing);
        }

        const spawnJudgeEffect = spawnEffects
            ? ((note, res) => activeRenderer?.spawnJudgeEffect?.(note, res, globalTime))
            : (() => {});

        if (playing) {
            const forcePerfect = settings.simplayPerfect ?? true;
            const maxOffset = Number(settings.randomOffset) || 0;
            const touchFirst = ('simplayTouchFirst' in settings)
                ? Boolean(settings.simplayTouchFirst)
                : (settings.simplayUseButton === false);
            const unlockHoldLock = (Number(this.difficulty) === 7) || Boolean(settings.simplayUnlockHoldLock);

            const stepOffset = (!forcePerfect && maxOffset > 0)
                ? (typeof randomOffsetOverride === 'number'
                    ? randomOffsetOverride
                    : ((Math.random() - 0.5) * maxOffset * 2))
                : 0;

            this.simplay.update({
                globalTime,
                notes,
                renderer: activeRenderer,
                playing: true,
                timeControlSliding: false,
                onHit: (sensor, forceDiffSec = null) => {
                    triggerManualHit(sensor, forceDiffSec, {
                        datas: this.datas,
                        globalTime,
                        judgeNow: globalTime,
                        audioNow: globalTime,
                        playing: true,
                        usedSensorsThisFrame: this.usedSensorsThisFrame,
                        renderer: activeRenderer,
                        audioManager,
                        spawnJudgeEffect,
                        judgePolicy: settings.judgePolicy ?? 'permissive',
                        unlockHoldLock,
                    });
                },
                forcePerfect,
                randomOffset: stepOffset,
                useButton: !touchFirst,
                virtualFinger: isSimplayVirtualFingerEnabled(settings.simplayVirtualFinger),
                virtualFingerRadius: settings.simplayVirtualFingerRadius ?? 3.6,
                unlockHoldLock,
            });

            updateManualPlayState({
                globalTime,
                visualGlobalTime: globalTime,
                audioTime: globalTime,
                datas: this.datas,
                notes,
                renderer: activeRenderer,
                playing: true,
                timeControlSliding: false,
                dt: safeDt,
                sensors: this.simplay.activeSensors,
                audioManager,
                settings,
                isAuto: true,
                simplayPerfect: false,
                spawnJudgeEffect,
            });
        } else {
            this.simplay.activeSensors.clear();
            this.simplay.virtualFingers.length = 0;
        }

        const frameStats = evaluatePlayFrameScoreAndBuckets({
            datas: this.datas,
            globalTime,
            scoreNow: globalTime,
            audioNow: globalTime,
            playing: Boolean(playing),
            timeControlSliding: false,
            renderer: activeRenderer,
            audioManager,
            settings,
            playScoreRes: this.playScoreRes,
            buckets: this.buckets,
            maxSlideCount: settings.maxSlideCount ?? 500,
            spawnJudgeEffect,
        });

        this.usedSensorsThisFrame.clear();
        this.lastGlobalTime = globalTime;

        let nowIndex = 0;
        if (notes.length > 0 && notes[0] && globalTime < notes[0].time) {
            nowIndex = 0;
        } else if (this.datas._nonSlideTimes && this.datas._nonSlideTimes.length > 0) {
            const nsIdx = upperBound(this.datas._nonSlideTimes, globalTime) - 1;
            nowIndex = (nsIdx >= 0) ? this.datas._nonSlideIndexes[nsIdx] : 0;
        }

        return {
            buckets: this.buckets,
            playCombo: frameStats.playCombo,
            playScore: frameStats.playScore,
            playScoreMinus: frameStats.playScoreMinus,
            noteQuantity: frameStats.noteQuantity,
            nowIndex,
            activeSensors: playing ? this.simplay.activeSensors : null,
            virtualFingers: playing ? this.simplay.virtualFingers : null,
        };
    }

    /**
     * 供時間軸拖曳預覽使用：若時間回退或大幅跳躍，從目標前約 1.2 秒快速推進至目標時間，
     * 讓預覽畫面也能即時呈現虛擬手指、感應區高亮、長按／滑條進度與最近判定。
     */
    seekAndStepForPreview(globalTime, dt = 1 / 60, { renderer = null, settings = {} } = {}) {
        const activeRenderer = renderer || this.renderer;
        const delta = globalTime - this.lastGlobalTime;
        const isSmallForwardStep = delta >= 0 && delta <= 0.12 && this.lastGlobalTime !== -Infinity;

        if (isSmallForwardStep) {
            return this.step(globalTime, Math.max(1 / 120, delta || dt), {
                renderer: activeRenderer,
                settings,
                audioManager: null,
                playing: true,
                spawnEffects: true,
            });
        }

        const warmupLead = 1.2;
        const simStep = 1 / 60;
        const startSimTime = globalTime - warmupLead;
        this.reset(startSimTime - 0.05, { renderer: activeRenderer });

        let t = startSimTime;
        let lastFrame = null;
        let clearedWarmupFx = false;
        while (t < globalTime - 1e-4) {
            const spawnEffects = (globalTime - t) <= 0.45;
            if (spawnEffects && !clearedWarmupFx) {
                clearedWarmupFx = true;
                activeRenderer?.clearHitEffects?.();
            }
            lastFrame = this.step(t, simStep, {
                renderer: activeRenderer,
                settings,
                audioManager: null,
                playing: true,
                spawnEffects,
                randomOffsetOverride: 0,
            });
            t += simStep;
        }
        if (!clearedWarmupFx) {
            activeRenderer?.clearHitEffects?.();
        }
        return this.step(globalTime, simStep, {
            renderer: activeRenderer,
            settings,
            audioManager: null,
            playing: true,
            spawnEffects: true,
            randomOffsetOverride: 0,
        }) || lastFrame;
    }
}
