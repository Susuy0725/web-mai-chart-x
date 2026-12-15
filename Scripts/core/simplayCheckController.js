import { SimaiRenderer as PlaySimaiRenderer } from '../../_play/renderer.js';
import { SimulatedPlayController } from '../../_play/simplay.js';
import { renderOverlayRegistry } from './renderOverlayRegistry.js';
import { t } from '../i18n.js';
import { isSimplayVirtualFingerEnabled } from './settingNormalizers.js';
import {
    prepareChartForPlayJudge,
    resetNotesForSeek,
    triggerManualHit,
    updateManualPlayState,
    evaluatePlayFrameScoreAndBuckets,
    createSimplayScrubState,
    resetSimplayScrubState,
    computeSimplaySettingsSignature,
    syncSimplayScrubState,
} from '../../_play/judgeEngine.js';

/**
 * 主編輯器專用 SimPlay 檢查模式控制器：
 * 切換開啟時以 Play 渲染器 + SimulatedPlayController + 真實判定引擎執行譜面預覽，
 * 讓編譜者在不離開編輯器的情況下即時檢查 Slide 撞尾與感應區衝突配置（包含拖動進度條與暫停定格）。
 */
export class SimPlayCheckController {
    constructor() {
        this.simplay = new SimulatedPlayController();
        this.usedSensorsThisFrame = new Set();
        this.buckets = { slide: [], tapnhold: [], touch: [] };
        this.scrubState = createSimplayScrubState();
        this.datas = null;
        this.baseRenderer = null;
        this.playRenderer = null;
        this._preparedNotes = null;
        this.enabled = false;
    }

    setBaseRenderer(baseRenderer) {
        this.baseRenderer = baseRenderer;
    }

    getActiveRenderer() {
        return (this.enabled && this.playRenderer) ? this.playRenderer : this.baseRenderer;
    }

    syncImages(images) {
        if (this.baseRenderer && images) this.baseRenderer.setImages(images);
        if (this.playRenderer && images) this.playRenderer.setImages(images);
    }

    syncContext(ctx) {
        if (!ctx) return;
        if (this.baseRenderer && !this.enabled) {
            this.baseRenderer.setContext(ctx);
        }
        if (this.playRenderer && this.enabled) {
            this.playRenderer.setContext(ctx);
        }
    }

    invalidateCaches() {
        for (const r of [this.baseRenderer, this.playRenderer]) {
            if (!r) continue;
            r._sensorCacheParams = { w: 0, h: 0, scale: 0 };
            r._middleDisplayCacheParams = { w: 0, h: 0, scale: 0 };
        }
    }

    ensurePrepared(notes, currentGlobalTime = 0, audioManager = null) {
        if (!this.enabled) return;
        if (this._preparedNotes === notes && this.datas) return;

        this._preparedNotes = notes;
        this.datas = { notes: Array.isArray(notes) ? notes : [] };
        prepareChartForPlayJudge(this.datas);
        resetSimplayScrubState(this.scrubState);
        resetNotesForSeek(this.datas, currentGlobalTime, {
            usedSensorsThisFrame: this.usedSensorsThisFrame,
            audioManager,
            simplayController: this.simplay,
        });
        this.playRenderer?.clearJudgeEffects();
        this.playRenderer?.clearHitEffects();
    }

    invalidateNotes(notes, currentGlobalTime = 0, audioManager = null) {
        this._preparedNotes = null;
        this.datas = null;
        this.simplay.reset();
        this.usedSensorsThisFrame.clear();
        resetSimplayScrubState(this.scrubState);
        if (this.enabled && notes) {
            this.ensurePrepared(notes, currentGlobalTime, audioManager);
        }
    }

    onSeekOrReset(targetGlobalTime, audioManager = null, { forceReset = false } = {}) {
        if (!this.enabled || !this.datas) return;
        if (forceReset) {
            resetSimplayScrubState(this.scrubState);
            resetNotesForSeek(this.datas, targetGlobalTime, {
                usedSensorsThisFrame: this.usedSensorsThisFrame,
                audioManager,
                simplayController: this.simplay,
                forceResetPast: true,
            });
            this.playRenderer?.clearJudgeEffects();
            this.playRenderer?.clearHitEffects();
        }
    }

    syncButtonUI(buttonEl, enabled) {
        if (!buttonEl) return;
        const active = Boolean(enabled);
        const mode = active ? 'simulate' : 'computer';
        buttonEl.dataset.autoplay = mode;
        buttonEl.classList.toggle('is-active', active);
        buttonEl.classList.toggle('active', active);
        buttonEl.setAttribute('aria-pressed', active ? 'true' : 'false');
        const iconEl = buttonEl.querySelector('.material-symbols-outlined') || buttonEl.firstElementChild;
        if (iconEl) {
            iconEl.textContent = active ? 'smart_toy' : 'computer';
        }
        const label = t(`settings.autoPlayOpts.${mode}`);
        buttonEl.title = label;
        buttonEl.setAttribute('aria-label', label);
    }

    setEnabled(enabled, {
        canvas,
        settings,
        images,
        notes,
        globalTime = 0,
        audioManager = null,
        secondCtx = null,
        playbackEngine = null,
        setRenderer = null,
        buttonEl = null,
        resize = null,
    } = {}) {
        const nextEnabled = Boolean(enabled);
        const prevEnabled = this.enabled;
        this.enabled = nextEnabled;
        this.syncButtonUI(buttonEl, nextEnabled);

        if (nextEnabled) {
            if (!this.playRenderer && canvas) {
                this.playRenderer = new PlaySimaiRenderer(canvas, settings, {
                    useEditorAuxiliaryHud: true,
                    overlayRegistry: renderOverlayRegistry,
                    outlineElementId: 'canvasOutline',
                });
            }
            if (this.playRenderer && images) {
                this.playRenderer.setImages(images);
            }
            if (this.playRenderer) {
                this.playRenderer.preserveJudgeEffectsWhenPaused = true;
                const targetCtx = secondCtx || canvas?.getContext('2d');
                if (targetCtx) this.playRenderer.setContext(targetCtx);
                this.playRenderer.clearJudgeEffects();
                this.playRenderer.clearHitEffects();
                setRenderer?.(this.playRenderer);
            }
            audioManager?.setPlayMode?.(true);
            this._preparedNotes = null;
            resetSimplayScrubState(this.scrubState);
            this.ensurePrepared(notes, globalTime, audioManager);
            if (prevEnabled !== nextEnabled) {
                resize?.(true);
            }
            return this.playRenderer || this.baseRenderer;
        }

        // 關閉 SimPlay 檢查模式：清理遊玩期暫存狀態並回復編輯器原渲染器與音效模式
        resetSimplayScrubState(this.scrubState);
        if (this.datas) {
            resetNotesForSeek(this.datas, -Infinity, {
                usedSensorsThisFrame: this.usedSensorsThisFrame,
                audioManager,
                simplayController: this.simplay,
            });
        } else {
            this.simplay.reset();
            this.usedSensorsThisFrame.clear();
        }
        this._preparedNotes = null;
        this.datas = null;

        if (this.playRenderer) {
            this.playRenderer.preserveJudgeEffectsWhenPaused = false;
            this.playRenderer.clearJudgeEffects();
            this.playRenderer.clearHitEffects();
        }

        if (this.baseRenderer) {
            this.baseRenderer.preserveJudgeEffectsWhenPaused = false;
            if (images) {
                this.baseRenderer.setImages(images);
            }
            const targetCtx = secondCtx || canvas?.getContext('2d');
            if (targetCtx) this.baseRenderer.setContext(targetCtx);
            this.baseRenderer.clearJudgeEffects();
            this.baseRenderer.clearHitEffects();
            setRenderer?.(this.baseRenderer);
        }
        audioManager?.setPlayMode?.(false);
        playbackEngine?.resetNotesPlaybackState?.(globalTime);
        if (prevEnabled !== nextEnabled) {
            resize?.(true);
        }
        return this.baseRenderer;
    }

    stepFrame({
        globalTime,
        notes,
        playing,
        timeControlSliding,
        dt = 0.016,
        renderer,
        settings,
        audioManager,
        playScoreRes,
        difficulty = 5,
    }) {
        this.ensurePrepared(notes, globalTime, audioManager);

        const activeRenderer = renderer || this.playRenderer || this.baseRenderer;
        if (activeRenderer) {
            activeRenderer.isPlaying = Boolean(playing);
            activeRenderer.preserveJudgeEffectsWhenPaused = true;
        }
        const spawnJudgeEffect = (note, res) => {
            activeRenderer?.spawnJudgeEffect(note, res, globalTime);
        };

        const unlockHoldLock = (Number(difficulty) === 7) || Boolean(settings.simplayUnlockHoldLock);
        const settingsSig = computeSimplaySettingsSignature(settings, unlockHoldLock);
        const isLivePlayback = Boolean(playing && !timeControlSliding);

        if (isLivePlayback) {
            const needsSyncBeforeLive = !this.scrubState.hasSimulated
                || this.scrubState.lastNotesRef !== notes
                || this.scrubState.lastSettingsSig !== settingsSig
                || globalTime < this.scrubState.lastSimTime - 0.05
                || (globalTime - this.scrubState.lastSimTime) > 0.35;

            if (needsSyncBeforeLive) {
                syncSimplayScrubState({
                    datas: this.datas,
                    simplayController: this.simplay,
                    scrubState: this.scrubState,
                    targetJudgeTime: globalTime,
                    targetVisualTime: globalTime,
                    renderer: activeRenderer,
                    settings,
                    usedSensorsThisFrame: this.usedSensorsThisFrame,
                    unlockHoldLock,
                });
            } else {
                const forcePerfect = settings.simplayPerfect ?? true;
                const maxOffset = Number(settings.randomOffset) || 0;
                const touchFirst = ('simplayTouchFirst' in settings)
                    ? Boolean(settings.simplayTouchFirst)
                    : (settings.simplayUseButton === false);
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
                    randomOffset: (!forcePerfect && maxOffset > 0) ? ((Math.random() - 0.5) * maxOffset * 2) : 0,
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
                    dt,
                    sensors: this.simplay.activeSensors,
                    audioManager,
                    settings,
                    isAuto: true,
                    // 保持 Slide 以真實完成時機判定，避免撞尾提前觸發仍被強制洗為 CRITICAL_PERFECT
                    simplayPerfect: false,
                    spawnJudgeEffect,
                });

                this.scrubState.lastSimTime = globalTime;
                this.scrubState.lastVisualTime = globalTime;
                this.scrubState.lastSettingsSig = settingsSig;
                this.scrubState.lastNotesRef = notes;
                this.scrubState.hasSimulated = true;
            }
        } else {
            // 拖動進度條、滾輪定位或暫停定格：使用局部回溯／固定步進模擬還原當下判定與無理狀態
            syncSimplayScrubState({
                datas: this.datas,
                simplayController: this.simplay,
                scrubState: this.scrubState,
                targetJudgeTime: globalTime,
                targetVisualTime: globalTime,
                renderer: activeRenderer,
                settings,
                usedSensorsThisFrame: this.usedSensorsThisFrame,
                unlockHoldLock,
            });
        }

        const frameStats = evaluatePlayFrameScoreAndBuckets({
            datas: this.datas,
            globalTime,
            scoreNow: globalTime,
            audioNow: globalTime,
            playing: isLivePlayback,
            timeControlSliding: !isLivePlayback,
            renderer: activeRenderer,
            audioManager: isLivePlayback ? audioManager : null,
            settings,
            playScoreRes,
            buckets: this.buckets,
            maxSlideCount: settings.maxSlideCount,
            spawnJudgeEffect,
        });

        this.usedSensorsThisFrame.clear();

        return {
            buckets: this.buckets,
            playCombo: frameStats.playCombo,
            playScore: frameStats.playScore,
            playScoreMinus: frameStats.playScoreMinus,
            noteQuantity: frameStats.noteQuantity,
            activeSensors: this.simplay.activeSensors,
            virtualFingers: this.simplay.virtualFingers,
        };
    }
}
