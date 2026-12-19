import { SimaiRenderer as PlaySimaiRenderer } from '../render/playRenderer.js';
import { SimulatedPlayController } from '../engine/simplay.js';
import { renderOverlayRegistry } from './renderOverlayRegistry.js';
import { t } from '../i18n.js';
import {
    prepareChartForPlayJudge,
    resetNotesForSeek,
    evaluatePlayFrameScoreAndBuckets,
    createSimplayScrubState,
    resetSimplayScrubState,
    syncSimplayScrubState,
    stepSimplayLiveGrid,
} from '../engine/judgeEngine.js';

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
            if (typeof r.invalidateCaches === 'function') {
                r.invalidateCaches();
            } else {
                r._sensorCacheParams = { w: 0, h: 0, scale: 0 };
                r._middleDisplayCacheParams = { w: 0, h: 0, scale: 0 };
            }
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
        const spawnJudgeEffect = (note, res, t = globalTime) => {
            activeRenderer?.spawnJudgeEffect(note, res, t);
        };

        const unlockHoldLock = (Number(difficulty) === 7) || Boolean(settings.simplayUnlockHoldLock);
        const isLivePlayback = Boolean(playing && !timeControlSliding);

        if (isLivePlayback) {
            stepSimplayLiveGrid({
                datas: this.datas,
                simplayController: this.simplay,
                scrubState: this.scrubState,
                targetJudgeTime: globalTime,
                targetVisualTime: globalTime,
                targetAudioTime: globalTime,
                renderer: activeRenderer,
                settings,
                audioManager,
                usedSensorsThisFrame: this.usedSensorsThisFrame,
                unlockHoldLock,
                spawnJudgeEffect,
            });
        } else {
            // 拖動進度條、滾輪定位或暫停定格：使用與即時播放同相位的絕對 60Hz 格線模擬還原當下判定與無理狀態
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

        const scoreNow = this.scrubState.hasSimulated ? this.scrubState.lastSimTime : globalTime;
        const skipAnswerAudio = Boolean(audioManager?.useRenderedSfx && audioManager.isRenderedSfxReady?.('answerOnly'));

        const frameStats = evaluatePlayFrameScoreAndBuckets({
            datas: this.datas,
            globalTime,
            scoreNow,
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
            skipAnswerAudio,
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
