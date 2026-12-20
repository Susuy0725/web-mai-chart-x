import {
    scaleBase,
    visualNoteRefPos,
    buildBpmTimeline,
    timeToBeatPos,
    beatPosToTime,
} from './core/chartGeometry.js';
import { renderOverlayRegistry } from './core/renderOverlayRegistry.js';
import { getSpectrogramChunkTiles } from './core/audioSpectrogram.js';
import {
    imgNotExists,
    drawImgAtcenter,
    exColor,
    clamp,
    parseNoteColor,
    getColoredImage,
    createWorkCanvas,
} from './render/renderPrimitives.js';
import {
    SimaiRenderer as CoreSimaiRenderer,
    isFlippedSlideJustKey,
    getFastSprite,
    memoizeTintedImage,
    memoizeBrightenedImage,
} from './render/simaiRenderer.js';

export { isFlippedSlideJustKey };

/**
 * 主編輯器相容圓盤渲染器：繼承獨立核心 CoreSimaiRenderer，預設注入編輯器外掛疊層與 DOM outline。
 */
export class SimaiRenderer extends CoreSimaiRenderer {
    constructor(canvas, settings, options = {}) {
        super(canvas, settings, {
            overlayRegistry: renderOverlayRegistry,
            outlineElementId: 'canvasOutline',
            ...options,
        });
    }
}


/**
 * 預計算並快取音訊緩衝區的波形峰值 (Waveform Peaks Cache)
 * 避免每幀遍歷數百萬個 Float32Array 原始音訊樣本造成的 CPU 阻塞與主線程掉幀。
 * 採樣率預設為每秒 200 個採樣點 (5ms 一個峰值)，一首 3 分鐘音訊僅需 36,000 個 float (約 144KB)，
 * 僅在音訊載入時計算一次 (約 1~2ms)，後續所有渲染幀均為 O(1) 查表。
 */
const WAVE_PEAKS_PER_SEC = 200;

export function getAudioWaveformPeaks(audioBuffer) {
    if (!audioBuffer) return null;
    if (audioBuffer._cachedWavePeaks && audioBuffer._cachedWavePeaks.rate === WAVE_PEAKS_PER_SEC) {
        return audioBuffer._cachedWavePeaks;
    }

    const channelData = audioBuffer.getChannelData
        ? audioBuffer.getChannelData(0)
        : (audioBuffer.data || audioBuffer);
    if (!channelData || channelData.length === 0) return null;

    const sampleRate = audioBuffer.sampleRate || 44100;
    const totalSamples = channelData.length;
    const duration = totalSamples / sampleRate;
    const totalBuckets = Math.ceil(duration * WAVE_PEAKS_PER_SEC);
    const peaks = new Float32Array(totalBuckets);

    const samplesPerBucket = sampleRate / WAVE_PEAKS_PER_SEC;
    // 每個 bucket 內部使用步進採樣，既能精準捕捉瞬態峰值又能在 2ms 內完成
    const step = Math.max(1, Math.floor(samplesPerBucket / 16));

    for (let b = 0; b < totalBuckets; b++) {
        const start = Math.floor(b * samplesPerBucket);
        const end = Math.min(totalSamples, Math.floor((b + 1) * samplesPerBucket));
        let maxVal = 0;
        for (let i = start; i < end; i += step) {
            const v = Math.abs(channelData[i]);
            if (v > maxVal) maxVal = v;
        }
        peaks[b] = maxVal;
    }

    const cacheObj = {
        rate: WAVE_PEAKS_PER_SEC,
        peaks,
        duration
    };
    audioBuffer._cachedWavePeaks = cacheObj;
    return cacheObj;
}

export class SimaiVisualEditor {
    constructor(canvas, settings) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.settings = settings;
        this.images = null;
        this.globalTime = 0;
        this.scaleBase = 114; // 視覺編輯器 9 軌基準寬度（適度保留左右 padding 避免截斷）
        this.dpr = 1;
        this._appliedScale = 0;
        this._bpmTimeline = [{ time: 0, bpm: 120, beatPos: 0 }];
        this._bpmTimelineTagsRef = null;
        this._bpmTimelineCount = -1;
        this._bpmTimelineFallback = 120;
        this._gtBeatPos = null;

        this.audioWaveformWidthRatio = 0.3;
        this.zoom = 200;

        this.passOpacity = 0.7;

        this.exColor = exColor;
        // marker state: 方塊表示現在游標位置（綠色），按下時變紅
        this.markerPressed = false;
        this.markerColors = { normal: '#00FF00', pressed: '#FF0000' };
        this.mouseX = 0;
        this.mouseY = 0;

        this.snappedTime = 0;

        this.editMode = settings.visualToolMode || 'edit'; // 'edit' 或 'select'
        this.selectedNotes = new Set();
        this.selectedTag = null;
        this.isSelectingBox = false;
        this.selectionStart = { x: 0, y: 0 };
        this.selectionEnd = { x: 0, y: 0 };

        this._tintCache = new Map();
        this._brightnessCache = new Map();
        this._slideTrackCache = new Map();
        this._middleGlyphCache = new Map();
        this._tempColorConfig = { colorCode: '' };

        // Callbacks & Snapping for editing
        this.onPlaceNote = null;
        this.onDeleteNote = null;
        this.onChangeNote = null;
        this.onPlaceHold = null;
        this.onUpdateHoldDuration = null;
        this.onUpdateSlideDelay = null;
        this.onMoveNotes = null;
        this.onApplyModifierToGroup = null;
        this.draggingHold = null;
        this.draggingNotes = null;
        this._pendingSelectionRemap = null;
        this._pendingRemapKeepMenu = false;
        this._boxMenuAnchor = null;
        this.isGroupMenuOpen = false;
        this._suppressAutoMenu = false;
        this.holdAnchor = null;
        this.placingHold = null;
        this._pendingHoldGesture = null;
        this._pendingHoldTailConfirm = null;
        this._pendingSelectGesture = null;
        this._pendingBoxGroupTap = null;
        this._longPressMs = 350;
        this.quantizeTime = null;
        this.hoverLane = null;
        this.onScrollTime = null;
        this.onCancelTrackScroll = null;
        this._autoScrollTimer = null;
        this._autoScrollSpeed = 0;
        this._lastPointerMoveEvent = null;

        // 綁定滑鼠事件以切換方塊顏色並更新位置
        if (this.canvas && this.canvas.addEventListener) {
            this._onPointerDown = this._onPointerDown.bind(this);
            this._onPointerUp = this._onPointerUp.bind(this);
            this._onPointerLeave = this._onPointerLeave.bind(this);
            this._onPointerCancel = this._onPointerCancel.bind(this);
            this._onPointerMove = this._onPointerMove.bind(this);
            this._onContextMenu = this._onContextMenu.bind(this);

            // use capture to ensure marker events are detected before other handlers
            this.canvas.addEventListener('pointerdown', this._onPointerDown, { capture: true, passive: false });
            this.canvas.addEventListener('pointerup', this._onPointerUp, { capture: true });
            this.canvas.addEventListener('pointercancel', this._onPointerCancel, { capture: true });
            this.canvas.addEventListener('pointerleave', this._onPointerLeave, { capture: true });
            this.canvas.addEventListener('pointermove', this._onPointerMove, { capture: true, passive: false });
            this.canvas.addEventListener('contextmenu', this._onContextMenu);
        }

        this.tb1 = 4;
        this.tb2 = 4;
        this.selectionRange = null;
        this.layerMode = 'note';
        this.touchGroup = 'A';
        this.onToggleTouchView = null;
        this._pendingTrackToggle = null;
        this._lastTopY = -120;
        this._lastBottomY = 120;
        this._appliedPlayheadRatio = 0.5;
        this.onPlaceTag = null;
        this.onDeleteTag = null;
        this.onEditTag = null;
        this.onSelectTag = null;
    }

    _clearInteractiveStatesForViewChange() {
        this.selectedNotes.clear();
        this.selectedTag = null;
        this.isSelectingBox = false;
        this.activeBoxRect = null;
        this._boxMenuAnchor = null;
        this.isGroupMenuOpen = false;
        this._suppressAutoMenu = false;
        this._boxBaseSelection = null;
        this._pendingTrackToggle = null;
        this._cancelPendingSelectGesture();
        this.cancelHoldPlacement();
        this._upd();
    }

    setLayerMode(layerMode) {
        this.layerMode = layerMode;
        this._clearInteractiveStatesForViewChange();
    }

    setTouchGroup(touchGroup) {
        const normalized = String(touchGroup || 'A').toUpperCase();
        this.touchGroup = ['A', 'B', 'C', 'D', 'E'].includes(normalized) ? normalized : 'A';
        this._clearInteractiveStatesForViewChange();
    }

    setToggleTouchViewCallback(onToggleTouchView) {
        this.onToggleTouchView = onToggleTouchView;
    }

    setTagEditCallbacks(onPlaceTag, onDeleteTag, onEditTag, onSelectTag) {
        this.onPlaceTag = onPlaceTag;
        this.onDeleteTag = onDeleteTag;
        this.onEditTag = onEditTag;
        this.onSelectTag = onSelectTag;
    }

    setTimeScrollCallback(onScrollTime) {
        this.onScrollTime = onScrollTime;
    }

    setCancelTrackScrollCallback(onCancelTrackScroll) {
        this.onCancelTrackScroll = onCancelTrackScroll;
    }

    setTimebase(tb1, tb2) {
        this.tb1 = tb1;
        this.tb2 = tb2;
    }

    _cancelPendingSelectGesture() {
        if (this._pendingSelectGesture?.timerId) {
            clearTimeout(this._pendingSelectGesture.timerId);
        }
        this._pendingSelectGesture = null;
        this._pendingBoxGroupTap = null;
    }

    cancelHoldPlacement() {
        if (this._pendingHoldGesture?.timerId) {
            clearTimeout(this._pendingHoldGesture.timerId);
        }
        const ptrId = this.placingHold?.pointerId;
        this._pendingHoldGesture = null;
        this._pendingHoldTailConfirm = null;
        this.holdAnchor = null;
        if (this.placingHold) {
            this.placingHold = null;
            this._stopAutoScroll();
            this._lastPointerMoveEvent = null;
            if (ptrId !== undefined && this.canvas?.releasePointerCapture) {
                try { this.canvas.releasePointerCapture(ptrId); } catch (_) { }
            }
        }
        if (this.canvas) {
            this.canvas.style.cursor = (this.editMode === 'edit' && this.hoverLane !== null) ? 'crosshair' : 'grab';
        }
        if (!this._isLoopActive()) this._upd();
    }

    setEditMode(mode, { preserveSelection = false } = {}) {
        this.editMode = mode;
        this.isSelectingBox = false;
        this._boxBaseSelection = null;
        this._cancelPendingSelectGesture();
        if (mode !== 'edit') {
            this.cancelHoldPlacement();
        }
        if ((mode === 'edit' && !preserveSelection) || mode === 'eraser') {
            this.selectedNotes.clear();
            this.selectedTag = null;
            this.activeBoxRect = null;
            this._boxMenuAnchor = null;
            this.isGroupMenuOpen = false;
            this._suppressAutoMenu = false;
            this._notifySelectionChange();
        } else if (mode === 'modifier' || (mode === 'edit' && preserveSelection)) {
            this.selectedTag = null;
            this.isGroupMenuOpen = false;
            this._suppressAutoMenu = true;
            this._notifySelectionChange();
        } else if (mode === 'select' && (this.activeBoxRect || this._boxMenuAnchor)) {
            this.activeBoxRect = null;
            this._boxMenuAnchor = null;
            this.isGroupMenuOpen = false;
            this._suppressAutoMenu = false;
            this._notifySelectionChange();
        }
        if (this.canvas) {
            this.canvas.style.cursor = mode === 'select' ? 'default' : 'crosshair';
        }
        this._upd();
    }

    getSelectedNotes() {
        return Array.from(this.selectedNotes);
    }

    clearSelection() {
        this.selectedNotes.clear();
        this.selectedTag = null;
        this.isSelectingBox = false;
        this.activeBoxRect = null;
        this._boxMenuAnchor = null;
        this.isGroupMenuOpen = false;
        this._suppressAutoMenu = false;
        this._boxBaseSelection = null;
        this._cancelPendingSelectGesture();
        this.cancelHoldPlacement();
        this._notifySelectionChange();
        this._upd();
    }

    setSelectedTag(tag) {
        this.selectedTag = tag;
        this._upd();
    }

    clearSelectedTag() {
        this.selectedTag = null;
        this._upd();
    }

    _getBoxLogicalBounds(overrideRect = null) {
        if (!overrideRect && this.isSelectingBox && this.selectionStart && this.selectionEnd) {
            const minX = Math.min(this.selectionStart.x, this.selectionEnd.x);
            const maxX = Math.max(this.selectionStart.x, this.selectionEnd.x);
            const startY = Number.isFinite(this.selectionStart.time)
                ? this.timeToY(this.selectionStart.time)
                : this.selectionStart.y;
            const endY = Number.isFinite(this.selectionEnd.time)
                ? this.timeToY(this.selectionEnd.time)
                : this.selectionEnd.y;
            const minTime = (Number.isFinite(this.selectionStart.time) && Number.isFinite(this.selectionEnd.time))
                ? Math.min(this.selectionStart.time, this.selectionEnd.time)
                : null;
            const maxTime = (Number.isFinite(this.selectionStart.time) && Number.isFinite(this.selectionEnd.time))
                ? Math.max(this.selectionStart.time, this.selectionEnd.time)
                : null;
            return {
                minX,
                maxX,
                minY: Math.min(startY, endY),
                maxY: Math.max(startY, endY),
                minTime,
                maxTime
            };
        }
        const rect = overrideRect || this.activeBoxRect;
        if (rect) {
            const { minX, maxX, minTime, maxTime } = rect;
            const minY = Number.isFinite(maxTime) ? this.timeToY(maxTime) : rect.minY;
            const maxY = Number.isFinite(minTime) ? this.timeToY(minTime) : rect.maxY;
            return {
                minX,
                maxX,
                minY: Math.min(minY, maxY),
                maxY: Math.max(minY, maxY),
                minTime: minTime ?? null,
                maxTime: maxTime ?? null
            };
        }
        return null;
    }

    _getSlideChain(note) {
        if (!note || note.type !== 'slide') return [];
        if (Array.isArray(note.chainGroup) && note.chainGroup.length > 0) {
            return note.chainGroup;
        }
        return [note];
    }

    _applyModifierToClickedNote(note) {
        if (!note) return;
        const mod = this.settings?.visualSelectedModifier || 'none';
        if (this._isOnCollapsedCrossTrack(note) && typeof this.onApplyModifierToGroup === 'function') {
            const targets = this._getCollapsedTrackNotes(note);
            this.onApplyModifierToGroup(targets, mod);
        } else if (typeof this.onChangeNote === 'function') {
            this.onChangeNote(note);
        }
    }

    _isOnCollapsedCrossTrack(note) {
        if (!note) return false;
        const isTouch = this._isTouchNote(note);
        return (this.layerMode === 'note' && isTouch) || (this.layerMode === 'touch' && !isTouch);
    }

    _getCollapsedTrackNotes(note, sourceNotes = null) {
        if (!note) return [];
        const hasSource = Array.isArray(sourceNotes);
        if (!hasSource && (!this._state || !this._state.visualBuckets)) {
            return [note];
        }
        const isTouch = this._isTouchNote(note);
        const hasIdx = (note.index !== undefined && note.index !== null);
        const isSameBeat = (candidate) => {
            if (!candidate) return false;
            if (hasIdx && candidate.index !== undefined && candidate.index !== null) {
                return candidate.index === note.index;
            }
            return Math.abs((candidate.time ?? 0) - (note.time ?? 0)) <= 1e-4;
        };

        const resultSet = new Set();
        if (hasSource) {
            for (const candidate of sourceNotes) {
                if (!candidate) continue;
                const candIsTouch = this._isTouchNote(candidate);
                if (isTouch !== candIsTouch) continue;
                if (!isSameBeat(candidate)) continue;
                if (!candIsTouch && candidate.type === 'slide') {
                    for (const seg of this._getSlideChain(candidate)) {
                        resultSet.add(seg);
                    }
                } else {
                    resultSet.add(candidate);
                }
            }
        } else if (isTouch) {
            for (const candidate of (this._state.visualBuckets.touch || [])) {
                if (isSameBeat(candidate)) {
                    resultSet.add(candidate);
                }
            }
        } else {
            for (const candidate of (this._state.visualBuckets.tapnhold || [])) {
                if (isSameBeat(candidate)) resultSet.add(candidate);
            }
            for (const candidate of (this._state.visualBuckets.slide || [])) {
                if (isSameBeat(candidate)) {
                    for (const seg of this._getSlideChain(candidate)) {
                        resultSet.add(seg);
                    }
                }
            }
        }
        if (resultSet.size === 0) {
            resultSet.add(note);
        }
        return Array.from(resultSet);
    }

    _getSelectionUnit(note, sourceNotes = null) {
        if (!note) return [];
        if (this._isOnCollapsedCrossTrack(note)) {
            return this._getCollapsedTrackNotes(note, sourceNotes);
        }
        if (note.type === 'slide') {
            return this._getSlideChain(note);
        }
        return [note];
    }

    _getNoteSpanTimes(note, baseTime = note?.time) {
        const isHold = (note?.type === 'hold' || (note?.holdDuration && note.holdDuration > 0));
        const isSlide = (note?.type === 'slide');
        const drag = this.draggingHold;
        const holdEntry = drag?.holdTargetsMap?.get(note);
        const activeDrag = Boolean(drag && (drag.note === note || drag.chainSet?.has(note) || holdEntry));

        if (isHold) {
            const dur = holdEntry ? holdEntry.currentDuration : (activeDrag ? drag.currentDuration : (note.holdDuration || 0));
            return { kind: 'hold', startTime: baseTime, endTime: baseTime + dur, duration: dur, delay: 0 };
        }
        if (isSlide) {
            let effDelay = note.slideDelay || 0;
            let effDur = note.slideDuration || 0;
            if (activeDrag) {
                if (drag.mode === 'delay') {
                    effDelay = Math.max(0, effDelay + (drag.currentDelay - drag.originalDelay));
                } else if (drag.chainRatios && drag.chainRatios.has(note)) {
                    const ratio = drag.chainRatios.get(note);
                    effDelay = drag.originalDelay + drag.currentDuration * ratio.startFrac;
                    effDur = drag.currentDuration * ratio.durFrac;
                } else {
                    effDur = drag.currentDuration;
                }
            }
            const start = baseTime + effDelay;
            return { kind: 'slide', startTime: start, endTime: start + effDur, duration: effDur, delay: effDelay };
        }
        return { kind: 'note', startTime: baseTime, endTime: baseTime, duration: 0, delay: 0 };
    }

    _parseTouchLaneToken(lane) {
        if (typeof lane !== 'string' || !lane.startsWith('TOUCH:')) return null;
        const parts = lane.split(':');
        const group = String(parts[1] || this.touchGroup || 'A').toUpperCase();
        const pos = Math.max(1, Math.min(8, parseInt(parts[2], 10) || 1));
        return { group, pos };
    }

    _isTouchNote(note) {
        return Boolean(note && (note.type === 'touch' || note.touchPos));
    }

    _getPlayheadYRatio() {
        const raw = Number(this.settings?.visualPlayheadPosition);
        if (!Number.isFinite(raw)) return 0.5;
        return Math.max(0.1, Math.min(0.9, raw / 100));
    }

    _getOrderedLanes() {
        const order = this.settings?.visualLaneOrder;
        if (order === '1-2-3-4-5-6-7-8') return [1, 2, 3, 4, 5, 6, 7, 8];
        if (order === '5-6-7-8-1-2-3-4') return [5, 6, 7, 8, 1, 2, 3, 4];
        return [8, 7, 6, 5, 4, 3, 2, 1];
    }

    _getButtonSlotX(laneNum) {
        const num = Math.max(1, Math.min(8, parseInt(laneNum, 10) || 1));
        const idx = this._getOrderedLanes().indexOf(num);
        const slotIdx = (idx !== -1) ? (7 - idx) : (num - 1);
        return visualNoteRefPos[slotIdx]?.x;
    }

    _getTouchSensorSlotX(laneNum) {
        const num = Math.max(1, Math.min(8, parseInt(laneNum, 10) || 1));
        const idx = this._getOrderedLanes().indexOf(num);
        const slotIdx = (idx !== -1) ? (8 - idx) : num;
        return visualNoteRefPos[slotIdx]?.x;
    }

    _getTouchCenterX() {
        return (visualNoteRefPos[1].x + visualNoteRefPos[8].x) / 2;
    }

    _getLaneX(lane, isTouch = false, touchPos = null) {
        const parsedTouch = this._parseTouchLaneToken(lane);
        if (this.layerMode === 'touch') {
            if (lane === 'BTN') return visualNoteRefPos[0]?.x;
            if (parsedTouch) {
                return (parsedTouch.group === 'C' || this.touchGroup === 'C')
                    ? this._getTouchCenterX()
                    : this._getTouchSensorSlotX(parsedTouch.pos);
            }
            if (lane === 'T' || isTouch) {
                if (this.touchGroup === 'C' || touchPos === 'C') {
                    return this._getTouchCenterX();
                }
                return this._getTouchSensorSlotX(lane);
            }
            return visualNoteRefPos[0]?.x;
        }
        if (parsedTouch || lane === 'T' || isTouch) {
            return visualNoteRefPos[8]?.x;
        }
        const laneNum = parseInt(lane, 10);
        return Number.isFinite(laneNum) ? this._getButtonSlotX(laneNum) : undefined;
    }

    _getNoteX(note, laneOverride = null) {
        if (!note) return undefined;
        const isTouch = this._isTouchNote(note);
        if (laneOverride !== null && laneOverride !== undefined) {
            return this._getLaneX(laneOverride, isTouch, note.touchPos);
        }
        if (this.layerMode === 'touch') {
            if (isTouch) {
                if (this.touchGroup === 'C' || note.touchPos === 'C') {
                    return this._getTouchCenterX();
                }
                return this._getTouchSensorSlotX(note.pos || 1);
            }
            return visualNoteRefPos[0]?.x;
        }
        return isTouch ? visualNoteRefPos[8]?.x : this._getButtonSlotX(note.pos || 1);
    }

    _isNoteVisibleInLayer(note) {
        if (!note || this.layerMode === 'bpm') return false;
        if (this.layerMode === 'touch') {
            if (this._isTouchNote(note)) {
                return String(note.touchPos || 'C').toUpperCase() === this.touchGroup;
            }
            return true;
        }
        return true;
    }

    _getNoteTightBox(note, drawTime = note?.time, drawLane = null, holdDurationOverride = null) {
        if (!note) return null;
        const bs = this.settings?.noteBaseSize || 11;
        const isTouch = this._isTouchNote(note);
        const noteX = this._getNoteX(note, drawLane);
        if (noteX === undefined) return null;

        const span = this._getNoteSpanTimes(note, drawTime);
        const effDuration = (holdDurationOverride !== null && holdDurationOverride !== undefined)
            ? holdDurationOverride
            : span.duration;
        const isWideCenterTouch = (this.layerMode === 'touch' && isTouch && this.touchGroup === 'C');
        const w = isWideCenterTouch ? bs * 8 : (isTouch ? bs * 0.9 : bs);
        const handleSpan = isTouch ? bs * 0.9 : bs;

        if (span.kind === 'hold' || (isTouch && note.holdDuration)) {
            const startY = this.timeToY(drawTime);
            const endY = this.timeToY(drawTime + effDuration);
            const topY = Math.min(startY, endY) - handleSpan / 2;
            const bottomY = Math.max(startY, endY) + handleSpan / 2;
            return {
                x: noteX - w / 2,
                y: topY,
                w,
                h: Math.max(handleSpan, bottomY - topY),
                noteX,
                startY,
                endY,
                isSpan: true
            };
        }

        const cy = this.timeToY(drawTime);
        return {
            x: noteX - w / 2,
            y: cy - handleSpan / 2,
            w,
            h: handleSpan,
            noteX,
            startY: cy,
            endY: cy,
            isSpan: false
        };
    }

    _getSlideChainBounds(chain, dragMap = null) {
        if (!Array.isArray(chain) || chain.length === 0) return null;
        const bs = this.settings?.noteBaseSize || 11;
        const size = Math.min(bs, 9.2);
        let minX = Infinity;
        let maxX = -Infinity;
        for (const seg of chain) {
            const dragItem = dragMap ? dragMap.get(seg) : null;
            const lx = this._getNoteX(seg, dragItem ? dragItem.targetLane : null);
            if (lx !== undefined) {
                if (lx < minX) minX = lx;
                if (lx > maxX) maxX = lx;
            }
        }
        if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null;

        const first = chain[0];
        const last = chain[chain.length - 1];
        const firstDrag = dragMap ? dragMap.get(first) : null;
        const lastDrag = dragMap ? dragMap.get(last) : null;
        const headX = this._getNoteX(first, firstDrag ? firstDrag.targetLane : null);
        const tailX = this._getNoteX(last, lastDrag ? lastDrag.targetLane : null);

        const headSpan = this._getNoteSpanTimes(first, firstDrag ? firstDrag.targetTime : first.time);
        const tailSpan = this._getNoteSpanTimes(last, lastDrag ? lastDrag.targetTime : last.time);
        const startY = this.timeToY(headSpan.startTime);
        const endY = this.timeToY(tailSpan.endTime);
        const topY = Math.min(startY, endY);
        const boxH = Math.max(size, Math.abs(endY - startY));

        return {
            minX: minX - size / 2,
            maxX: maxX + size / 2,
            boxW: (maxX - minX) + size,
            topY,
            boxH,
            startY,
            endY,
            headX,
            tailX,
            headSpan,
            tailSpan,
            totalDuration: Math.max(0, tailSpan.endTime - headSpan.startTime)
        };
    }

    _updateBoxSelection() {
        if (!this._state || !this._state.visualBuckets) return;
        const box = this._getBoxLogicalBounds();
        if (!box) return;

        const { minX, maxX, minY, maxY, minTime, maxTime } = box;
        const nextSelection = this._boxBaseSelection ? new Set(this._boxBaseSelection) : new Set();

        const candidates = Array.isArray(this._state.allNotes)
            ? this._state.allNotes
            : [
                ...(this._state.visualBuckets.tapnhold || []),
                ...(this._state.visualBuckets.slide || []),
                ...(this._state.visualBuckets.touch || [])
            ];

        for (const note of candidates) {
            if (!this._isNoteVisibleInLayer(note)) continue;
            const noteX = this._getNoteX(note);
            const hitHalfW = (this.layerMode === 'touch' && this._isTouchNote(note) && this.touchGroup === 'C')
                ? ((this.settings?.noteBaseSize || 11) * 4)
                : 0;
            if (noteX === undefined || (noteX + hitHalfW) < minX || (noteX - hitHalfW) > maxX) continue;

            const span = this._getNoteSpanTimes(note);
            let inRange = false;
            if (minTime !== null && maxTime !== null) {
                inRange = (span.endTime >= minTime - 1e-5 && span.startTime <= maxTime + 1e-5);
            } else {
                const startY = this.timeToY(span.startTime);
                const endY = this.timeToY(span.endTime);
                inRange = (Math.max(startY, endY) >= minY && Math.min(startY, endY) <= maxY);
            }

            if (inRange) {
                for (const u of this._getSelectionUnit(note)) {
                    nextSelection.add(u);
                }
            }
        }

        this.selectedNotes = nextSelection;
    }

    getMemoizedTintedImage(imgKeyOrImg, opacity, config) {
        return memoizeTintedImage(this.images, this._tintCache, imgKeyOrImg, opacity, config, false);
    }

    /**
     * 取得調整亮度後的快取圖片 (採用 0.05 粒度量化 Key)
     * @param {string|HTMLImageElement|HTMLCanvasElement|OffscreenCanvas} imgKeyOrImg
     * @param {number} [brightness=1] 亮度倍率 (0 = 全黑, 1 = 原圖, > 1 = 提亮)
     */
    getMemoizedBrightnessImage(imgKeyOrImg, brightness = 1) {
        return memoizeBrightenedImage(this.images, this._brightnessCache, imgKeyOrImg, brightness);
    }

    _getCssScale(cssWidth, cssHeight) {
        const minDim = Math.min(cssWidth || 0, cssHeight || 0);
        if (minDim <= 0) return 0;
        const baseScale = minDim / this.scaleBase;
        const maxMul = Number(this.settings?.visualTrackMaxScale);
        if (Number.isFinite(maxMul) && maxMul > 0) {
            const nb = Number(this.settings?.noteBaseSize) || 11;
            return Math.min(baseScale, nb * maxMul);
        }
        return baseScale;
    }

    _getCanvasScale(physWidth, physHeight, dpr = this.dpr || 1) {
        const safeDpr = (Number.isFinite(dpr) && dpr > 0) ? dpr : 1;
        return this._getCssScale((physWidth || 0) / safeDpr, (physHeight || 0) / safeDpr) * safeDpr;
    }

    getCanvasWH() {
        const w = this.canvas.clientWidth || 0;
        const h = this.canvas.clientHeight || 0;

        if (!this._canvasWH) {
            this._canvasWH = { width: 0, height: 0 };
        }
        const cssScale = this._getCssScale(w, h);
        if (cssScale <= 0) {
            this._canvasWH.width = 0;
            this._canvasWH.height = 0;
            return this._canvasWH;
        }
        const invP = 0.5 / cssScale;
        this._canvasWH.width = w * invP;
        this._canvasWH.height = h * invP;
        return this._canvasWH;
    }

    setZoom(zoom) {
        this.zoom = zoom;
    }

    _ensureBpmTimeline() {
        const tags = this._state?.visualBuckets?.tags || this.tags || null;
        const fallback = (Number.isFinite(this._state?.clockBpm) && this._state.clockBpm > 0)
            ? this._state.clockBpm
            : 120;
        const count = Array.isArray(tags) ? tags.length : -1;
        if (this._bpmTimelineTagsRef !== tags || this._bpmTimelineCount !== count || this._bpmTimelineFallback !== fallback) {
            this._bpmTimeline = buildBpmTimeline(tags, fallback);
            this._bpmTimelineTagsRef = tags;
            this._bpmTimelineCount = count;
            this._bpmTimelineFallback = fallback;
        }
        return this._bpmTimeline;
    }

    timeToBeatPos(time) {
        return timeToBeatPos(this._ensureBpmTimeline(), time);
    }

    beatPosToTime(beatPos) {
        return beatPosToTime(this._ensureBpmTimeline(), beatPos);
    }

    timeToY(time) {
        const gtBp = (this._gtBeatPos !== null && this._gtBeatPos !== undefined)
            ? this._gtBeatPos
            : this.timeToBeatPos(this.globalTime);
        return (this.timeToBeatPos(time) - gtBp) * -(this.zoom || 1);
    }

    yToTime(y) {
        const gtBp = (this._gtBeatPos !== null && this._gtBeatPos !== undefined)
            ? this._gtBeatPos
            : this.timeToBeatPos(this.globalTime);
        return this.beatPosToTime(gtBp - y / (this.zoom || 1));
    }

    shiftTimeByVisualPixels(baseTime, deltaPx) {
        const zoom = this.zoom || 100;
        const baseBp = this.timeToBeatPos(baseTime || 0);
        return this.beatPosToTime(baseBp + deltaPx / zoom);
    }

    setImages(images) {
        this.images = images;
        this._tintCache?.clear();
        this._brightnessCache?.clear();
    }

    invalidateCaches() {
        this._tintCache?.clear();
        this._brightnessCache?.clear();
        this._slideTrackCache?.clear();
        this._middleGlyphCache?.clear();
    }

    setContext(ctx) {
        this.ctx = ctx;
        if (ctx?.canvas) this.canvas = ctx.canvas;
    }

    resize(width, height, dpr = 1, force = false) {
        if (!this.canvas || !this.ctx) return false;
        this.dpr = dpr;
        const w = Math.round(width * dpr);
        const h = Math.round(height * dpr);
        const p = this._getCssScale(width, height) * dpr;
        const ratio = this._getPlayheadYRatio();

        const sizeChanged = this.canvas.width !== w || this.canvas.height !== h;
        const scaleChanged = Math.abs((this._appliedScale || 0) - p) > 1e-6;
        const ratioChanged = Math.abs((this._appliedPlayheadRatio ?? 0.5) - ratio) > 1e-6;
        if (!force && !sizeChanged && !scaleChanged && !ratioChanged) {
            return false;
        }

        if (sizeChanged) {
            this.canvas.width = w;
            this.canvas.height = h;
        }

        this.ctx.setTransform(p, 0, 0, p, w / 2, h * ratio);
        this._appliedScale = p;
        this._appliedPlayheadRatio = ratio;
        this._canvasWH = null;
        return true;
    }

    drawImgAtcenter(img, size, offsetX = 0, offsetY = 0, imgWidthMul = 1, imgHeightMul = 1) {
        return drawImgAtcenter(this.ctx, getFastSprite(img), size, offsetX, offsetY, imgWidthMul, imgHeightMul);
    }

    _resolveVisualColor(s) {
        if (!s || !s.color) return null;
        return parseNoteColor(s.color);
    }

    _getVisualColoredSprite(img, colorInfo) {
        const fast = getFastSprite(img);
        if (!colorInfo || !fast) return fast;
        return getColoredImage(fast, colorInfo) || fast;
    }

    _getVisualNoteAlpha(isPassed, colorInfo) {
        const base = isPassed ? this.passOpacity : 1;
        if (!colorInfo) return base;
        // 視覺編輯器中對完全透明音符保留 0.15 最低可見度，避免編輯時找不到可選取的物件
        return base * Math.max(0.15, colorInfo.alpha);
    }

    drawTap(s) {
        const { time: noteTime, pos, isBreak, isDouble, isMine } = s;
        const t = (noteTime - this.globalTime);

        const rawImg = this.images[isMine ? (isBreak ? "tap_break_mine" : "tap_mine") : (isBreak ? "tap_break" : (isDouble ? "tap_each" : "tap"))];
        if (imgNotExists(rawImg)) return;
        const size = this.settings.noteBaseSize;
        const x = this._getNoteX(s);
        if (x === undefined) return;
        const y = this.timeToY(noteTime);

        const colorInfo = this._resolveVisualColor(s);
        const img = this._getVisualColoredSprite(rawImg, colorInfo);
        const alpha = this._getVisualNoteAlpha(t <= 0, colorInfo);
        if (alpha !== 1) {
            this.ctx.globalAlpha = alpha;
        }
        this.drawImgAtcenter(img, size, x, y);
        if (s.isEx && !isMine) {
            this._tempColorConfig.colorCode = colorInfo ? colorInfo.hex : this.exColor[isBreak ? "break" : (isDouble ? "double" : "tap")];
            const ex = this.getMemoizedTintedImage("tap_ex", 0.6, this._tempColorConfig);
            this.drawImgAtcenter(ex, size, x, y);
        }
        if (alpha !== 1) {
            this.ctx.globalAlpha = 1;
        }
    }

    drawStar(s) {
        const { time: noteTime, pos, isBreak, isDouble, isMultiple, isMine } = s;
        const t = (noteTime - this.globalTime);

        const isPink = Boolean(this.settings.pinkStars);
        const rawImg = this.images[isMine ?
            (isMultiple ? (isBreak ? "star_break_double_mine" : "star_mine_double") : (isBreak ? "star_break_mine" : "star_mine"))
            : (isMultiple ? (isBreak ? "star_break_double" : (isDouble ? "star_each_double" : (isPink ? "star_pink_double" : "star_double")))
                : (isBreak ? "star_break" : (isDouble ? "star_each" : (isPink ? "star_pink" : "star"))))
        ];
        if (imgNotExists(rawImg)) return;
        const size = this.settings.noteBaseSize;
        const x = this._getNoteX(s);
        if (x === undefined) return;
        const y = this.timeToY(noteTime);

        const colorInfo = this._resolveVisualColor(s);
        const img = this._getVisualColoredSprite(rawImg, colorInfo);
        const alpha = this._getVisualNoteAlpha(t <= 0, colorInfo);
        if (alpha !== 1) {
            this.ctx.globalAlpha = alpha;
        }
        this.drawImgAtcenter(img, size, x, y);
        if (s.isEx && !isMine) {
            this._tempColorConfig.colorCode = colorInfo ? colorInfo.hex : this.exColor[isBreak ? "break" : (isDouble ? "double" : "star")];
            const ex = this.getMemoizedTintedImage(isMultiple ? "star_ex_double" : "star_ex", 0.4, this._tempColorConfig);
            this.drawImgAtcenter(ex, size * 0.95, x, y);
        }
        if (alpha !== 1) {
            this.ctx.globalAlpha = 1;
        }
    }

    drawTouch(s) {
        let { time: noteTime, isBreak, isDouble, isMine, holdDuration } = s;
        if (this.draggingHold) {
            const holdEntry = this.draggingHold.holdTargetsMap?.get(s);
            if (holdEntry) holdDuration = holdEntry.currentDuration;
            else if (this.draggingHold.note === s) holdDuration = this.draggingHold.currentDuration;
        }
        const t = (noteTime - this.globalTime);
        const touchX = this._getNoteX(s) ?? 0;
        const colorInfo = this._resolveVisualColor(s);

        if (holdDuration) {
            const imgs = [];
            for (let i = 0; i < 4; i++) {
                const rawImg = this.images[isMine ? ("touchhold_" + i + "_mine") : (isBreak ? ("touchhold_break_" + i) : ("touchhold_" + i))];
                if (imgNotExists(rawImg)) return;
                imgs.push(this._getVisualColoredSprite(rawImg, colorInfo));
            }
            const rawPoint = this.images[isMine ? (isBreak ? "touch_break_point_mine" : "touch_point_mine") : (isBreak ? "touch_break_point" : (isDouble ? "touch_point_each" : "touch_point"))];
            const touchPoint = this._getVisualColoredSprite(rawPoint, colorInfo);

            this.ctx.save();

            const size = this.settings.noteBaseSize * 0.6;
            const startY = this.timeToY(noteTime);
            const endY = this.timeToY(noteTime + holdDuration);

            this.ctx.translate(touchX, startY);
            this.ctx.lineWidth = size * 0.6;
            let hp = (endY - startY) / 4;

            if (colorInfo) {
                this.ctx.globalAlpha = 0.6 * Math.max(0.15, colorInfo.alpha);
                this.ctx.globalCompositeOperation = "source-over";
                this.ctx.strokeStyle = colorInfo.hex;
                this.ctx.beginPath();
                this.ctx.moveTo(0, 0);
                this.ctx.lineTo(0, hp * 4);
                this.ctx.stroke();
            } else if (isMine) {
                this.ctx.globalAlpha = 0.6;
                this.ctx.globalCompositeOperation = "source-over";
                this.ctx.strokeStyle = "#737373";
                this.ctx.beginPath();
                this.ctx.moveTo(0, 0);
                this.ctx.lineTo(0, hp * 4);
                this.ctx.closePath();
                this.ctx.stroke();
            } else {
                this.ctx.globalAlpha = 0.4;
                this.ctx.globalCompositeOperation = "lighter";
                for (let i = 0; i < 4; i++) {
                    this.ctx.beginPath();
                    this.ctx.moveTo(0, hp * i);
                    this.ctx.lineTo(0, hp * (i + 1));
                    this.ctx.closePath();
                    switch (i) {
                        case 0:
                            this.ctx.strokeStyle = "#EC4402";
                            break;
                        case 1:
                            this.ctx.strokeStyle = "#F6EE01";
                            break;
                        case 2:
                            this.ctx.strokeStyle = "#0CA163";
                            break;
                        case 3:
                            this.ctx.strokeStyle = "#0197F5";
                            break;
                    }
                    this.ctx.stroke();
                }
            }
            this.ctx.globalCompositeOperation = "source-over";
            this.ctx.globalAlpha = this._getVisualNoteAlpha(t <= 0, colorInfo);
            this.ctx.rotate(Math.PI * -0.75);
            for (let i = 0; i < 4; i++) {
                this.ctx.drawImage(imgs[i], -size * 1.365 * 0.5, 0, size * 1.365, size);
                this.ctx.rotate(Math.PI / 2);
            }
            this.drawImgAtcenter(touchPoint, size * 0.4);
            this.ctx.restore();
            return;
        }

        const rawImg = this.images[isMine ? (isBreak ? "touch_break_mine" : "touch_mine") : (isBreak ? "touch_break" : (isDouble ? "touch_each" : "touch"))];
        const rawPoint = this.images[isMine ? (isBreak ? "touch_break_point_mine" : "touch_point_mine") : (isBreak ? "touch_break_point" : (isDouble ? "touch_point_each" : "touch_point"))];
        if (imgNotExists(rawImg)) return;
        const img = this._getVisualColoredSprite(rawImg, colorInfo);
        const touchPoint = this._getVisualColoredSprite(rawPoint, colorInfo);

        this.ctx.save();

        const size = this.settings.noteBaseSize * 0.6;
        const a = 1.5;

        this.ctx.translate(touchX, this.timeToY(noteTime));
        this.ctx.globalAlpha = this._getVisualNoteAlpha(t <= 0, colorInfo);
        for (let i = 0; i < 4; i++) {
            this.ctx.drawImage(img, -size * 1.365 * 0.5, size * 0.15 * (a - 1.5), size * 1.365, size);
            this.ctx.rotate(Math.PI / 2);
        }
        this.drawImgAtcenter(touchPoint, size * 0.4);

        this.ctx.restore();
    }

    drawHold(s) {
        let { time: noteTime, pos, isBreak, isDouble, isMine, holdDuration } = s;
        if (this.draggingHold) {
            const holdEntry = this.draggingHold.holdTargetsMap?.get(s);
            if (holdEntry) holdDuration = holdEntry.currentDuration;
            else if (this.draggingHold.note === s) holdDuration = this.draggingHold.currentDuration;
        }
        const t = (noteTime - this.globalTime);
        const x = this._getNoteX(s);
        if (x === undefined) return;

        const rawImg = this.images[isMine ? (isBreak ? "hold_break_mine" : "hold_mine") : (isBreak ? "hold_break" : (isDouble ? "hold_each" : "hold"))];
        if (imgNotExists(rawImg)) return;

        const colorInfo = this._resolveVisualColor(s);
        const img = this._getVisualColoredSprite(rawImg, colorInfo);

        const size = this.settings.noteBaseSize;
        const startY = this.timeToY(noteTime);
        const beatDur = Math.max(0, this.timeToBeatPos(noteTime + holdDuration) - this.timeToBeatPos(noteTime));
        const sizeOffset = beatDur * 0.0555 * this.zoom;

        const ctx = this.ctx;
        ctx.save();
        ctx.translate(x, startY);
        ctx.rotate(Math.PI);
        ctx.globalAlpha = this._getVisualNoteAlpha(t <= -holdDuration, colorInfo);

        const halfW = -size * 0.5;
        const s164 = size * 1.64;
        ctx.drawImage(img, 0, 0, 122, 55, halfW, -s164 * 0.35, size, s164 * 0.275);
        ctx.drawImage(img, 0, 55, 122, 90, halfW, -s164 * 0.0785, size, s164 * (0.17 + sizeOffset));
        ctx.drawImage(img, 0, 145, 122, 55, halfW, s164 * (0.09 + sizeOffset), size, s164 * 0.275);

        if (s.isEx && !isMine) {
            this._tempColorConfig.colorCode = colorInfo ? colorInfo.hex : (isBreak ? this.exColor.break : (isDouble ? this.exColor.double : this.exColor.tap));
            const ex = getFastSprite(this.getMemoizedTintedImage("hold_ex", 0.6, this._tempColorConfig));
            if (ex) {
                ctx.drawImage(ex, 0, 0, 122, 55, halfW, -s164 * 0.35, size, s164 * 0.275);
                ctx.drawImage(ex, 0, 55, 122, 90, halfW, -s164 * 0.0785, size, s164 * (0.17 + sizeOffset));
                ctx.drawImage(ex, 0, 145, 122, 55, halfW, s164 * (0.09 + sizeOffset), size, s164 * 0.275);
            }
        }
        ctx.restore();
    }

    drawSlideChainLinks(slides) {
        if (!Array.isArray(slides) || slides.length === 0) return;
        const ctx = this.ctx;
        const visited = new Set();

        for (const s of slides) {
            const chain = this._getSlideChain(s);
            if (chain.length <= 1 || visited.has(chain[0])) continue;
            visited.add(chain[0]);

            const first = chain[0];
            const firstColor = this._resolveVisualColor(first);
            const linkColor = firstColor
                ? firstColor.hex
                : (first.isMine
                    ? 'rgba(170, 170, 170, 0.78)'
                    : (first.isBreak ? 'rgba(255, 100, 13, 0.85)' : (first.isDouble ? 'rgba(255, 223, 0, 0.85)' : 'rgba(0, 229, 255, 0.82)')));

            for (let k = 0; k < chain.length - 1; k++) {
                const segA = chain[k];
                const segB = chain[k + 1];
                const xA = this._getNoteX(segA);
                const xB = this._getNoteX(segB);
                if (xA === undefined || xB === undefined) continue;

                const spanA = this._getNoteSpanTimes(segA);
                const spanB = this._getNoteSpanTimes(segB);
                const yA = this.timeToY(spanA.endTime);
                const yB = this.timeToY(spanB.startTime);

                ctx.save();
                if (this.globalTime >= spanA.endTime) {
                    ctx.globalAlpha = this.passOpacity;
                }
                ctx.strokeStyle = linkColor;
                ctx.fillStyle = linkColor;
                ctx.lineWidth = 1.4;
                ctx.lineCap = 'round';
                ctx.setLineDash([3, 3]);
                ctx.beginPath();
                ctx.moveTo(xA, yA);
                ctx.lineTo(xB, yB);
                ctx.stroke();

                ctx.setLineDash([]);
                const dotR = 1.6;
                for (const [dx, dy] of [[xA, yA], [xB, yB]]) {
                    ctx.beginPath();
                    if (typeof ctx.arc === 'function') {
                        ctx.arc(dx, dy, dotR, 0, Math.PI * 2);
                    } else {
                        ctx.rect(dx - dotR, dy - dotR, dotR * 2, dotR * 2);
                    }
                    ctx.fill();
                }
                ctx.restore();
            }
        }
    }

    drawSlide(s) {
        const rawTarget = this.images[s.isMine ? (s.isBreak ? "slide_break_mine" : "slide_mine") : (s.isBreak ? "slide_break" : (s.isDouble ? "slide_each" : "slide"))];
        if (imgNotExists(rawTarget)) return;

        const { time: noteTime } = s;
        const span = this._getNoteSpanTimes(s);
        const slideDelay = span.delay;
        const slideDuration = span.duration;
        const t = noteTime - this.globalTime;
        const startY = this.timeToY(noteTime + slideDelay);
        const beatLen = Math.max(0, this.timeToBeatPos(noteTime + slideDelay + slideDuration) - this.timeToBeatPos(noteTime + slideDelay));

        const targetX = this._getNoteX(s);
        if (targetX === undefined) return;
        const colorInfo = this._resolveVisualColor(s);
        const target = this._getVisualColoredSprite(rawTarget, colorInfo);
        this.drawPathWithArrows(target, targetX, startY, beatLen, -(t + slideDelay) / slideDuration, undefined, colorInfo);
    }

    drawPathWithArrows(img, x, startY, beatLen, passT, config = { spacing: 4.36 }, colorInfo = null) {
        const spacing = config.spacing || 4.36;
        const arrowCount = Math.floor((beatLen * this.zoom) / spacing);
        if (arrowCount <= 0) return;

        // 僅繪製落在目前視口垂直範圍 [topY, bottomY] 內的箭頭，避免超長 Slide 在畫外重複繪製數千顆不可見箭頭
        let iMin = 1;
        let iMax = arrowCount;
        if (Number.isFinite(this._lastTopY) && Number.isFinite(this._lastBottomY)) {
            const margin = 12;
            iMax = Math.min(arrowCount, Math.ceil((startY - (this._lastTopY - margin)) / spacing));
            iMin = Math.max(1, Math.floor((startY - (this._lastBottomY + margin)) / spacing));
            if (iMin > iMax) return;
        }

        const fastImg = getFastSprite(img);
        if (!fastImg) return;
        const ctx = this.ctx;
        const colorAlpha = colorInfo ? Math.max(0.15, colorInfo.alpha) : 1;
        const activeAlpha = colorAlpha;
        const passedAlpha = this.passOpacity * colorAlpha;

        // 單次 translate + rotate(PI/2) 後，沿局部 -X 軸連續繪製所有可見箭頭（零逐箭頭 save/restore）
        ctx.save();
        ctx.translate(x, startY);
        ctx.rotate(Math.PI * 0.5);
        let lastAlpha = -1;
        for (let i = iMax; i >= iMin; i--) {
            const alpha = (passT >= i / arrowCount) ? passedAlpha : activeAlpha;
            if (alpha !== lastAlpha) {
                ctx.globalAlpha = alpha;
                lastAlpha = alpha;
            }
            drawImgAtcenter(ctx, fastImg, 1, -i * spacing, 0, 7 * 0.9, 9.4 * 0.9);
        }
        ctx.restore();
    }

    _drawRoundRect(ctx, x, y, w, h, r) {
        if (typeof ctx.roundRect === 'function') {
            ctx.beginPath();
            ctx.roundRect(x, y, w, h, r);
        } else {
            ctx.beginPath();
            ctx.moveTo(x + r, y);
            ctx.lineTo(x + w - r, y);
            ctx.quadraticCurveTo(x + w, y, x + w, y + r);
            ctx.lineTo(x + w, y + h - r);
            ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
            ctx.lineTo(x + r, y + h);
            ctx.quadraticCurveTo(x, y + h, x, y + h - r);
            ctx.lineTo(x, y + r);
            ctx.quadraticCurveTo(x, y, x + r, y);
            ctx.closePath();
        }
    }

    drawGlobalGrid() {
        const { ctx } = this;
        const { height: h } = this.getCanvasWH();
        if (!ctx || h <= 0) return;

        const zoom = this.zoom || 1;
        const bs = this.settings?.noteBaseSize || 11;
        const lineWidth = bs * 4.5; // 涵蓋 9 個軌道之總半寬 (中央 X=0，向左向右各 4.5 軌)
        const tb1 = Math.max(1, parseInt(this.tb1, 10) || 4);
        const tb2 = Math.max(1, parseInt(this.tb2, 10) || 4);
        const gridDiv = Math.max(1, parseInt(this.settings?.gridDivision, 10) || 4);

        const dpr = this.dpr || 1;
        const cssW = this.canvas?.clientWidth || ((this.canvas?.width || 0) / dpr);
        const cssH = this.canvas?.clientHeight || ((this.canvas?.height || 0) / dpr);
        const cssScale = this._getCssScale(cssW, cssH) || (this._appliedScale / dpr) || 1;
        const pxPerBp = zoom * cssScale;

        const beatBp = 2.0 / tb2;
        const measureBp = tb1 * beatBp;
        const subBp = 2.0 / gridDiv;

        const measurePx = measureBp * pxPerBp;
        const beatPx = beatBp * pxPerBp;
        const subPx = subBp * pxPerBp;

        const MIN_SUB_GAP_PX = 8;
        const MIN_BEAT_GAP_PX = 8;
        const MIN_MEASURE_GAP_PX = 6;

        const timeline = this._ensureBpmTimeline();
        const gtBp = (this._gtBeatPos !== null && this._gtBeatPos !== undefined)
            ? this._gtBeatPos
            : this.timeToBeatPos(this.globalTime);
        const scaleP = this._appliedScale || (cssScale * dpr) || 1;
        const ch = this.canvas?.height || (h * scaleP);
        const ratio = this._getPlayheadYRatio();
        const topY = -(ch * ratio) / scaleP;
        const bottomY = (ch * (1 - ratio)) / scaleP;
        const visMinBp = Math.max(0, gtBp - bottomY / zoom - 0.1);
        const visMaxBp = gtBp - topY / zoom + 0.1;

        const drawLinesForStep = (stepBp, segStartBp, startBp, endBp, strokeStyle, lineWidthPx) => {
            const firstIdx = Math.max(0, Math.ceil((startBp - segStartBp - 1e-6) / stepBp));
            const lastIdx = Math.floor((endBp - segStartBp + 1e-6) / stepBp);
            if (lastIdx < firstIdx || (lastIdx - firstIdx) > 2000) return;

            ctx.strokeStyle = strokeStyle;
            ctx.lineWidth = lineWidthPx;
            ctx.beginPath();
            for (let k = firstIdx; k <= lastIdx; k++) {
                const bp = segStartBp + k * stepBp;
                const y = (bp - gtBp) * -zoom;
                ctx.moveTo(-lineWidth, y);
                ctx.lineTo(lineWidth, y);
            }
            ctx.stroke();
        };

        ctx.save();
        ctx.setLineDash([]);

        for (let s = 0; s < timeline.length; s++) {
            const segStartBp = Math.max(0, timeline[s].beatPos);
            const segEndBp = (s + 1 < timeline.length) ? timeline[s + 1].beatPos : Infinity;
            if (segEndBp <= visMinBp || segStartBp > visMaxBp) continue;

            const drawStartBp = Math.max(segStartBp, visMinBp);
            const drawEndBp = Math.min(segEndBp - 1e-6, visMaxBp);
            if (drawEndBp < drawStartBp) continue;

            // 1. 全域切分細線（若螢幕間距過密則不渲染）
            if (subPx >= MIN_SUB_GAP_PX) {
                drawLinesForStep(subBp, segStartBp, drawStartBp, drawEndBp, 'rgba(255, 255, 255, 0.35)', 0.5);
            }

            // 2. 拍號節拍輔助線（依 tb2 拍號分母繪製；過密則不渲染）
            if (beatPx >= MIN_BEAT_GAP_PX && (gridDiv !== tb2 || tb1 > 1)) {
                drawLinesForStep(beatBp, segStartBp, drawStartBp, drawEndBp, 'rgba(255, 232, 101, 0.55)', 0.65);
            }

            // 3. 小節線（過密則不渲染）
            if (measurePx >= MIN_MEASURE_GAP_PX) {
                drawLinesForStep(measureBp, segStartBp, drawStartBp, drawEndBp, '#ffe865', 1.0);
            }
        }

        ctx.restore();
    }

    drawTagLabel(tag) {
        if (!tag) return;
        const { ctx } = this;
        const { height: h } = this.getCanvasWH();
        if (!ctx || h <= 0) return;

        const bs = this.settings.noteBaseSize;
        const lineWidth = bs * 4.5;
        const y = this.timeToY(tag.time);
        if (Math.abs(y) > h + 20) return;

        ctx.save();
        if (tag.type === 'bpm') {
            if (this.layerMode === 'bpm') {
                const capsuleH = Math.max(10, bs * 0.7);
                const capsuleY = y - capsuleH / 2;
                const capW = lineWidth - 1;
                const capX = -lineWidth;

                ctx.fillStyle = '#2952d4';
                this._drawRoundRect(ctx, capX, capsuleY, capW, capsuleH, 3);
                ctx.fill();

                ctx.fillStyle = '#ffffff';
                ctx.font = 'bold 4.5px Arial';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(`BPM ${tag.value}`, capX + capW / 2, y);
            } else {
                ctx.fillStyle = '#bdaa40';
                ctx.font = "5px Arial";
                ctx.textAlign = "left";
                ctx.translate(bs * -4 - 1.5, y - 1);
                ctx.rotate(-Math.PI / 2);
                ctx.fillText(tag.value.toString(), 0, 0);
            }
        } else if (tag.type === 'split') {
            if (this.layerMode === 'bpm') {
                if (!tag.synthetic) {
                    const capsuleH = Math.max(10, bs * 0.7);
                    const capsuleY = y - capsuleH / 2;
                    const capW = lineWidth - 1;
                    const capX = 1;

                    ctx.fillStyle = '#8a0014';
                    this._drawRoundRect(ctx, capX, capsuleY, capW, capsuleH, 3);
                    ctx.fill();

                    ctx.fillStyle = '#ffffff';
                    ctx.font = 'bold 4.5px Arial';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(`{ ${tag.value}} `, capX + capW / 2, y);
                }
            } else if (!tag.nohead) {
                ctx.fillStyle = '#9c9c9c';
                ctx.font = "5px Arial";
                ctx.textAlign = "right";
                ctx.translate(bs * 4 + 1.5, y - 1);
                ctx.rotate(Math.PI / 2);
                ctx.fillText(tag.value.toString(), 0, 0);
            }
        }
        ctx.restore();
    }


    drawAudioWaveform(audioBuffer, offset = 0) {
        if (!audioBuffer) return;
        const ctx = this.ctx;
        const { width: w, height: h } = this.getCanvasWH();
        if (!ctx || w <= 0 || h <= 0) return;

        const waveCache = getAudioWaveformPeaks(audioBuffer);
        if (!waveCache) return;

        const { peaks, rate: bucketRate, duration } = waveCache;
        const totalBuckets = peaks.length;

        const zoom = this.zoom || 1;
        const timeline = this._ensureBpmTimeline();
        const gtBp = (this._gtBeatPos !== null && this._gtBeatPos !== undefined)
            ? this._gtBeatPos
            : timeToBeatPos(timeline, this.globalTime);
        const waveHalfWidth = w * this.audioWaveformWidthRatio;
        const audioAmp = this.audioAmp || 1.0;

        ctx.save();
        ctx.lineWidth = 1;
        ctx.strokeStyle = this.settings?.previewWaveformColor || '#888888';
        ctx.globalAlpha = 0.8;

        const p = this._getCanvasScale(this.canvas?.width || w, this.canvas?.height || h) || 1;
        const ch = this.canvas?.height || (h * p);
        const ratio = this._getPlayheadYRatio();
        const minY = Math.floor(-(ch * ratio) / p) - 1;
        const maxY = Math.ceil((ch * (1 - ratio)) / p) + 1;
        const bpPerStep = 1 / zoom;

        ctx.beginPath();

        // 沿遞減 beatPos 單調推進 BPM 區段指標，將每幀 ~2400 次二分搜尋降為 O(1) 單次初始化 + 線性掃描，並重用相鄰行邊界時間
        const hasTimeline = Array.isArray(timeline) && timeline.length > 0;
        let segIdx = 0;
        const bpTop = gtBp - (minY - 0.5) * bpPerStep;
        let prevT;
        if (hasTimeline) {
            let lo = 0, hi = timeline.length - 1;
            while (lo <= hi) {
                const mid = (lo + hi) >> 1;
                if (timeline[mid].beatPos <= bpTop) lo = mid + 1;
                else hi = mid - 1;
            }
            segIdx = Math.max(0, hi);
            const seg0 = timeline[segIdx];
            prevT = seg0.time + (bpTop - seg0.beatPos) * (120 / seg0.bpm) + offset;
        } else {
            prevT = bpTop + offset;
        }

        for (let drawY = minY; drawY <= maxY; drawY++) {
            const bpLow = gtBp - (drawY + 0.5) * bpPerStep;
            let t0;
            if (hasTimeline) {
                while (segIdx > 0 && timeline[segIdx].beatPos > bpLow) {
                    segIdx--;
                }
                const seg = timeline[segIdx];
                t0 = seg.time + (bpLow - seg.beatPos) * (120 / seg.bpm) + offset;
            } else {
                t0 = bpLow + offset;
            }
            const t1 = prevT;
            prevT = t0;

            if (t1 < 0 || t0 > duration) continue;

            const clampedT0 = Math.max(0, t0);
            const clampedT1 = Math.min(duration, t1);
            const bStart = Math.max(0, Math.floor(clampedT0 * bucketRate));
            const bEnd = Math.min(totalBuckets, Math.max(bStart + 1, Math.ceil(clampedT1 * bucketRate)));

            let peak = 0;
            for (let b = bStart; b < bEnd; b++) {
                const v = peaks[b];
                if (v > peak) peak = v;
            }

            if (peak <= 0.002) continue;

            const amp = Math.min(1, peak * audioAmp);
            const pxW = amp * waveHalfWidth;
            if (pxW < 0.5) continue;

            ctx.moveTo(-pxW, drawY);
            ctx.lineTo(pxW, drawY);
        }

        ctx.stroke();
        ctx.restore();
    }

    setNoteEditCallbacks(onPlace, onDelete, onChange, onPlaceHold, onUpdateHoldDuration, onMoveNotes, onUpdateSlideDelay) {
        this.onPlaceNote = onPlace;
        this.onDeleteNote = onDelete;
        this.onChangeNote = onChange;
        this.onPlaceHold = onPlaceHold;
        if (onUpdateHoldDuration) {
            this.onUpdateHoldDuration = onUpdateHoldDuration;
        }
        if (onMoveNotes) {
            this.onMoveNotes = onMoveNotes;
        }
        if (onUpdateSlideDelay) {
            this.onUpdateSlideDelay = onUpdateSlideDelay;
        }
    }

    setPendingSelectionRemap(targets, { keepMenuOpen = false } = {}) {
        this._pendingSelectionRemap = Array.isArray(targets) && targets.length > 0 ? targets : null;
        this._pendingRemapKeepMenu = Boolean(keepMenuOpen);
    }

    remapSelection(newNotes) {
        if (!Array.isArray(newNotes)) return;
        const targets = this._pendingSelectionRemap
            || (this.selectedNotes.size > 0
                ? Array.from(this.selectedNotes).map(n => ({
                    time: n.time,
                    pos: n.pos,
                    touchPos: n.touchPos || null,
                    type: n.type,
                    hitPart: n.hitPart,
                    slideEnd: n.slideEnd,
                    slideMid: n.slideMid,
                    slideType: n.slideType,
                    slideDelay: n.slideDelay,
                    chainIndex: n.chainIndex
                }))
                : null);

        const hadPending = Boolean(this._pendingSelectionRemap);
        const keepMenuOpen = this._pendingRemapKeepMenu;
        this._pendingSelectionRemap = null;
        this._pendingRemapKeepMenu = false;
        if (!targets || targets.length === 0) return;

        const nextSelection = new Set();
        for (const t of targets) {
            let best = null;
            let bestScore = Infinity;
            for (const candidate of newNotes) {
                if (!candidate || candidate.type !== t.type) continue;
                if (t.touchPos) {
                    if (candidate.touchPos !== t.touchPos || (t.touchPos !== 'C' && candidate.pos !== t.pos)) continue;
                } else {
                    if (candidate.touchPos || candidate.pos !== t.pos) continue;
                }
                const dt = Math.abs(candidate.time - t.time);
                if (dt > 0.01) continue;
                let penalty = dt;
                if (t.type === 'slide') {
                    if (t.slideEnd !== undefined && candidate.slideEnd !== t.slideEnd) penalty += 1;
                    if (t.slideMid !== undefined && candidate.slideMid !== t.slideMid) penalty += 0.5;
                    if (t.slideType !== undefined && candidate.slideType !== t.slideType) penalty += 0.5;
                    if (t.chainIndex !== undefined && candidate.chainIndex !== t.chainIndex) penalty += 0.35;
                    if (t.slideDelay !== undefined && Math.abs((candidate.slideDelay || 0) - t.slideDelay) > 0.01) penalty += 0.25;
                }
                if (penalty < bestScore) {
                    bestScore = penalty;
                    best = candidate;
                }
            }
            if (best) {
                if (t.hitPart) best.hitPart = t.hitPart;
                else if (best.type === 'slide') best.hitPart = 'track';
                for (const u of this._getSelectionUnit(best, newNotes)) {
                    nextSelection.add(u);
                }
            }
        }

        if (hadPending || nextSelection.size > 0) {
            this.selectedNotes = nextSelection;
            if (hadPending) {
                this.isGroupMenuOpen = keepMenuOpen;
                this._suppressAutoMenu = (this.editMode === 'modifier' || this.editMode === 'edit');
                this._notifySelectionChange({ isRemap: true });
            }
            if (!this._isLoopActive()) this._upd();
        }
    }

    setSelectionCallback(cb) {
        this.onSelectionChange = cb;
    }

    setGroupMenuOpen(open) {
        this.isGroupMenuOpen = Boolean(open);
        this._suppressAutoMenu = false;
        this._notifySelectionChange();
        if (!this._isLoopActive()) this._upd();
    }

    _notifySelectionChange(extraMeta = {}) {
        if (typeof this.onSelectionChange === 'function') {
            this.onSelectionChange(this.selectedNotes, {
                groupMenuOpen: this.isGroupMenuOpen,
                suppressAutoMenu: this._suppressAutoMenu,
                ...extraMeta
            });
        }
    }

    _getRectScale(rect) {
        const w = this.canvas.width;
        const h = this.canvas.height;
        const fallback = this.dpr || (this.settings?.lowRes ? 1 : (window.devicePixelRatio || 1));
        return {
            w,
            h,
            scaleX: rect && rect.width > 0 ? (w / rect.width) : fallback,
            scaleY: rect && rect.height > 0 ? (h / rect.height) : fallback
        };
    }

    getNoteScreenPos(note) {
        if (!note) return null;
        let noteX = this._getNoteX(note);
        if (noteX === undefined) return null;

        let targetTime = note.time;
        if (note.type === 'slide' || note.hitPart === 'track') {
            const chain = (note.type === 'slide') ? this._getSlideChain(note) : [];
            if (chain.length > 1) {
                const bounds = this._getSlideChainBounds(chain);
                if (bounds) {
                    noteX = (bounds.minX + bounds.maxX) / 2;
                    targetTime = bounds.headSpan.startTime + bounds.totalDuration / 2;
                }
            } else {
                const span = this._getNoteSpanTimes(note);
                targetTime = span.startTime + span.duration / 2;
            }
        }
        const noteY = this.timeToY(targetTime);

        const rect = this.canvas.getBoundingClientRect();
        const { w, h, scaleX, scaleY } = this._getRectScale(rect);
        const dpr = this.dpr || (this.settings?.lowRes ? 1 : (window.devicePixelRatio || 1));
        const p = this._getCanvasScale(w, h, dpr) || 1;

        const physicalX = noteX * p + w / 2;
        const physicalY = noteY * p + h * this._getPlayheadYRatio();
        const clientX = rect.left + physicalX / scaleX;
        const clientY = rect.top + physicalY / scaleY;

        return { clientX, clientY };
    }

    setTimeQuantizer(quantizer) {
        this.quantizeTime = quantizer;
    }

    _hitTestLane(mouseX) {
        const laneW = this.settings.noteBaseSize;
        const orderedLanes = this._getOrderedLanes();
        if (this.layerMode === 'touch') {
            if (Math.abs(mouseX - visualNoteRefPos[0].x) <= laneW * 0.5) {
                return null;
            }
            if (this.touchGroup === 'C') {
                const minLeft = visualNoteRefPos[8].x - laneW * 0.5;
                const maxRight = visualNoteRefPos[1].x + laneW * 0.5;
                if (mouseX >= minLeft && mouseX <= maxRight) {
                    return 'TOUCH:C:1';
                }
                return null;
            }
            let closestSensor = null;
            let minDiff = Infinity;
            for (const sensorNum of orderedLanes) {
                const laneX = this._getTouchSensorSlotX(sensorNum);
                const diff = Math.abs(mouseX - laneX);
                if (diff < minDiff) {
                    minDiff = diff;
                    closestSensor = sensorNum;
                }
            }
            if (closestSensor !== null && minDiff <= laneW * 0.5) {
                return `TOUCH:${this.touchGroup}:${closestSensor}`;
            }
            return null;
        }

        let closestLane = null;
        let minDiff = Infinity;
        const touchDiff = Math.abs(mouseX - visualNoteRefPos[8].x);
        if (touchDiff < minDiff) {
            minDiff = touchDiff;
            closestLane = 'T';
        }
        for (const laneNum of orderedLanes) {
            const laneX = this._getButtonSlotX(laneNum);
            const diff = Math.abs(mouseX - laneX);
            if (diff < minDiff) {
                minDiff = diff;
                closestLane = laneNum;
            }
        }
        if (minDiff <= laneW * 0.5) {
            return closestLane;
        }
        return null;
    }

    _hitTestTrackToggle(mouseX, mouseY) {
        if (this.layerMode !== 'note' && this.layerMode !== 'touch') return null;
        const laneW = this.settings.noteBaseSize || 11;
        const topY = Number.isFinite(this._lastTopY) ? this._lastTopY : -120;
        const isHeader = (mouseY <= topY + 14);

        if (this.layerMode === 'note') {
            if (Math.abs(mouseX - visualNoteRefPos[8].x) <= laneW * 0.5) {
                return { targetMode: 'touch', isHeader };
            }
        } else if (this.layerMode === 'touch') {
            if (Math.abs(mouseX - visualNoteRefPos[0].x) <= laneW * 0.5) {
                return { targetMode: 'note', isHeader };
            }
        }
        return null;
    }

    _hitTestNote(mouseX, mouseY) {
        if (!this._state || !this._state.visualBuckets || this.layerMode === 'bpm') return null;
        const tolerance = this.settings.noteBaseSize * 0.7;
        const gridDiv = Math.max(1, parseInt(this.settings?.gridDivision, 10) || 4);
        const subStepY = (2.0 / gridDiv) * (this.zoom || 100);
        // 編輯模式下若切分線間距小於音符熱區，限縮垂直判定高度，避免鄰近切分點被現有音符吸附搶走
        const dyTolerance = (this.editMode === 'edit')
            ? Math.min(tolerance, Math.max(2.5, subStepY * 0.42))
            : tolerance;

        const getHitToleranceX = (note) => (
            this.layerMode === 'touch' && this._isTouchNote(note) && this.touchGroup === 'C'
                ? (this.settings.noteBaseSize * 4)
                : tolerance
        );

        // Helper check for a candidate note head
        const checkCandidate = (note, noteX) => {
            const noteY = this.timeToY(note.time);
            const dx = Math.abs(mouseX - noteX);
            const dy = Math.abs(mouseY - noteY);
            return dx <= getHitToleranceX(note) && dy <= dyTolerance;
        };

        const isTailHandleHit = (noteX, endY) => (
            Math.abs(mouseX - noteX) <= tolerance * 1.2 &&
            Math.abs(mouseY - endY) <= Math.max(tolerance * 0.7, 4)
        );

        const matchSlideHandle = (note) => {
            const noteX = this._getNoteX(note);
            if (noteX === undefined) return null;
            const span = this._getNoteSpanTimes(note);
            const startY = this.timeToY(span.startTime);
            const endY = this.timeToY(span.endTime);
            const hitTail = (note.lastSlide !== false) && isTailHandleHit(noteX, endY);
            const hitDelay = (note.firstSlide !== false) && isTailHandleHit(noteX, startY);
            if (hitTail && hitDelay) {
                return Math.abs(mouseY - endY) <= Math.abs(mouseY - startY) ? 'tail' : 'delay';
            }
            if (hitTail) return 'tail';
            if (hitDelay) return 'delay';
            return null;
        };

        // 若已選取的 Slide 起始點 / 尾端命中，優先允許抓取手把（含 delay=0 與同軌多分支重疊時）
        for (const note of this._state.visualBuckets.slide) {
            if (!this.selectedNotes.has(note) || !this._isNoteVisibleInLayer(note)) continue;
            const part = matchSlideHandle(note);
            if (part) {
                note.hitPart = part;
                return note;
            }
        }

        // 0. 在 Touch 視圖時優先檢查當前群組的 Touch / TouchHold（特別是尾端拖曳手把）
        if (this.layerMode === 'touch') {
            for (const note of this._state.visualBuckets.touch) {
                if (!this._isNoteVisibleInLayer(note)) continue;
                const noteX = this._getNoteX(note);
                if (noteX === undefined) continue;
                if (note.holdDuration !== undefined && note.holdDuration !== null) {
                    const span = this._getNoteSpanTimes(note);
                    const endY = this.timeToY(span.endTime);
                    if (isTailHandleHit(noteX, endY)) {
                        note.hitPart = 'tail';
                        return note;
                    }
                }
                if (checkCandidate(note, noteX)) {
                    note.hitPart = 'note';
                    return note;
                }
                if (note.holdDuration) {
                    const dx = Math.abs(mouseX - noteX);
                    if (dx <= getHitToleranceX(note)) {
                        const span = this._getNoteSpanTimes(note);
                        const startY = this.timeToY(span.startTime);
                        const endY = this.timeToY(span.endTime);
                        const minY = Math.min(startY, endY) - tolerance;
                        const maxY = Math.max(startY, endY) + tolerance;
                        if (mouseY >= minY && mouseY <= maxY) {
                            note.hitPart = 'body';
                            return note;
                        }
                    }
                }
            }
        }

        // 1. 檢查星星頭與普通音符頭部 (tapnhold)
        for (const note of this._state.visualBuckets.tapnhold) {
            if (!this._isNoteVisibleInLayer(note)) continue;
            const noteX = this._getNoteX(note);
            if (noteX !== undefined) {
                // 優先檢測 Hold 尾部膠囊狀手把 (Tail handle)
                if (note.type === 'hold' && (note.holdDuration !== undefined && note.holdDuration !== null)) {
                    const span = this._getNoteSpanTimes(note);
                    const endY = this.timeToY(span.endTime);
                    if (isTailHandleHit(noteX, endY)) {
                        note.hitPart = 'tail';
                        return note;
                    }
                }
                if (checkCandidate(note, noteX)) {
                    note.hitPart = note.isStar ? 'head' : 'note';
                    return note;
                }
                if (note.type === 'hold' && note.holdDuration) {
                    const dx = Math.abs(mouseX - noteX);
                    if (dx <= tolerance) {
                        const span = this._getNoteSpanTimes(note);
                        const startY = this.timeToY(span.startTime);
                        const endY = this.timeToY(span.endTime);
                        const minY = Math.min(startY, endY) - tolerance;
                        const maxY = Math.max(startY, endY) + tolerance;
                        if (mouseY >= minY && mouseY <= maxY) {
                            note.hitPart = 'body';
                            return note;
                        }
                    }
                }
            }
        }

        // 2a. 先掃描所有 Slide 的尾端拉桿與起點延遲點，避免同頭或同軌較長軌跡遮蔽短分支手把
        for (const note of this._state.visualBuckets.slide) {
            if (!this._isNoteVisibleInLayer(note)) continue;
            const part = matchSlideHandle(note);
            if (part) {
                note.hitPart = part;
                return note;
            }
        }

        // 2b. 再掃描滑星星星頭與軌跡區間 (已選取者優先)
        const slideCandidates = [
            ...this._state.visualBuckets.slide.filter(n => this.selectedNotes.has(n)),
            ...this._state.visualBuckets.slide.filter(n => !this.selectedNotes.has(n))
        ];
        for (const note of slideCandidates) {
            if (!this._isNoteVisibleInLayer(note)) continue;
            const noteX = this._getNoteX(note);
            if (noteX === undefined) continue;

            const dx = Math.abs(mouseX - noteX);
            if (dx <= tolerance) {
                const headY = this.timeToY(note.time);
                if (Math.abs(mouseY - headY) <= dyTolerance) {
                    note.hitPart = 'head';
                    return note;
                }

                const span = this._getNoteSpanTimes(note);
                const startY = this.timeToY(span.startTime);
                const endY = this.timeToY(span.endTime);
                const minY = Math.min(startY, endY) - tolerance;
                const maxY = Math.max(startY, endY) + tolerance;
                if (mouseY >= minY && mouseY <= maxY) {
                    note.hitPart = 'track';
                    return note;
                }
            }
        }

        // 3. 在普通音符視圖檢查 touch (位於 Touch 軌道，索引 8)
        if (this.layerMode === 'note') {
            for (const note of this._state.visualBuckets.touch) {
                const noteX = this._getNoteX(note);
                if (noteX !== undefined) {
                    if (note.holdDuration !== undefined && note.holdDuration !== null) {
                        const span = this._getNoteSpanTimes(note);
                        const endY = this.timeToY(span.endTime);
                        if (isTailHandleHit(noteX, endY)) {
                            note.hitPart = 'tail';
                            return note;
                        }
                    }
                    if (checkCandidate(note, noteX)) {
                        note.hitPart = 'note';
                        return note;
                    }
                }
            }
        }

        return null;
    }

    _hitTestTag(mouseX, mouseY) {
        if (!this._state || !this._state.visualBuckets || !this._state.visualBuckets.tags) return null;
        const zoom = this.zoom;
        const gt = this.globalTime;
        const bs = this.settings?.noteBaseSize || 11;
        const lineWidth = bs * 4.5;
        const capsuleH = Math.max(10, bs * 0.7);
        const halfH = capsuleH / 2;
        const tags = this._state.visualBuckets.tags;

        // 必須點擊在 9 個軌道的寬度範圍內 [-lineWidth, lineWidth]
        if (mouseX < -lineWidth || mouseX > lineWidth) return null;

        let bestTag = null;
        let minDy = Infinity;

        for (const tag of tags) {
            const tagY = this.timeToY(tag.time);
            const dy = Math.abs(mouseY - tagY);
            if (dy <= halfH) {
                // 左側明確點中 BPM 膠囊 [-lineWidth, 0]
                if (tag.type === 'bpm' && mouseX <= 0 && mouseX >= -lineWidth) {
                    if (dy < minDy) {
                        minDy = dy;
                        bestTag = tag;
                    }
                }
                // 右側明確點中 Split 時值膠囊 (0, lineWidth] (排除內部衍生之虛擬標籤)
                else if (tag.type === 'split' && !tag.synthetic && mouseX > 0 && mouseX <= lineWidth) {
                    if (dy < minDy) {
                        minDy = dy;
                        bestTag = tag;
                    }
                }
            }
        }
        return bestTag;
    }

    drawBackground(w, h) {
        const ctx = this.ctx;
        const p = this._getCanvasScale(w, h) || 1;
        const originY = h * this._getPlayheadYRatio();
        const topY = -originY / p;
        const bottomY = (h - originY) / p;
        const fullH = Math.max(h / p, bottomY - topY) + 40;
        this._lastTopY = topY;
        this._lastBottomY = bottomY;

        ctx.save();
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        const laneW = this.settings.noteBaseSize;
        const orderedLanes = this._getOrderedLanes();

        if (this.layerMode === 'touch') {
            // Touch 視圖：左側 8 欄為當前感應群組 (C 群合併為寬中央欄)，右側第 0 欄集中顯示 1-8 鍵音符
            if (this.touchGroup === 'C') {
                const minX = visualNoteRefPos[8].x - laneW / 2;
                const maxX = visualNoteRefPos[1].x + laneW / 2;
                const centerX = (minX + maxX) / 2;
                ctx.fillStyle = '#22202c';
                ctx.fillRect(minX, topY - 10, maxX - minX, fullH);
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
                ctx.lineWidth = 0.6;
                ctx.beginPath();
                ctx.moveTo(maxX, topY - 10);
                ctx.lineTo(maxX, bottomY + 10);
                ctx.stroke();

                ctx.fillStyle = "#d8d0ff";
                ctx.font = "bold 4.5px Arial";
                ctx.fillText("C", centerX, topY + 3);
            } else {
                for (let idx = 0; idx < 8; idx++) {
                    const laneNum = orderedLanes[idx];
                    const slotIdx = 8 - idx;
                    const laneX = visualNoteRefPos[slotIdx].x;
                    ctx.fillStyle = (slotIdx % 2 === 0) ? '#2a2738' : '#201e2a';
                    ctx.fillRect(laneX - laneW / 2, topY - 10, laneW, fullH);
                    ctx.fillStyle = "#c8c2e8";
                    ctx.font = "bold 3.8px Arial";
                    ctx.fillText(`${this.touchGroup}${laneNum}`, laneX, topY + 3);
                }
                const dividerX = visualNoteRefPos[1].x + laneW / 2;
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
                ctx.lineWidth = 0.6;
                ctx.beginPath();
                ctx.moveTo(dividerX, topY - 10);
                ctx.lineTo(dividerX, bottomY + 10);
                ctx.stroke();
            }

            const btnLaneX = visualNoteRefPos[0].x;
            ctx.fillStyle = '#4a4a4a';
            ctx.fillRect(btnLaneX - laneW / 2, topY - 10, laneW, fullH);
            ctx.fillStyle = "#e0e0e0";
            ctx.font = "bold 3.6px Arial";
            ctx.fillText("1-8", btnLaneX, topY + 3);
            ctx.restore();
            return;
        }

        const tohX = visualNoteRefPos[8].x;
        ctx.fillStyle = '#22202c';
        ctx.fillRect(tohX - laneW / 2, topY - 10, laneW, fullH);
        ctx.fillStyle = "#b0b0b0";
        ctx.font = "bold 3.8px Arial";
        ctx.fillText("TOH", tohX, topY + 3);

        for (let idx = 0; idx < 8; idx++) {
            const laneNum = orderedLanes[idx];
            const slotIdx = 7 - idx;
            const laneX = visualNoteRefPos[slotIdx].x;
            ctx.fillStyle = (slotIdx % 2 === 0) ? '#555' : '#333';
            ctx.fillRect(laneX - laneW / 2, topY - 10, laneW, fullH);
            ctx.fillStyle = "#b0b0b0";
            ctx.font = "bold 4.5px Arial";
            ctx.fillText(String(laneNum), laneX, topY + 3);
        }
        ctx.restore();
    }

    render(isForced = false, timestamp = null, state = null) {
        if (state) {
            this._state = state;
        }
        if (!this._state) return;

        const w = this.canvas.width;
        const h = this.canvas.height;
        const ctx = this.ctx;
        const ratio = this._getPlayheadYRatio();
        const scaleP = this._getCanvasScale(w, h) || 1;
        if (Math.abs((this._appliedPlayheadRatio ?? 0.5) - ratio) > 1e-6 && ctx) {
            ctx.setTransform(scaleP, 0, 0, scaleP, w / 2, h * ratio);
            this._appliedScale = scaleP;
            this._appliedPlayheadRatio = ratio;
        }

        const { globalTime, visualBuckets, audioBuffer, tags, offset } = this._state;
        this.globalTime = globalTime;
        this.tags = tags;
        this._gtBeatPos = this.timeToBeatPos(globalTime);

        const originY = h * ratio;
        const clearTopY = -originY / scaleP;
        const clearBottomY = (h - originY) / scaleP;
        ctx.clearRect(-w / scaleP - 20, clearTopY - 20, (w / scaleP) * 2 + 40, (clearBottomY - clearTopY) + 40);
        this.drawBackground(w, h);
        this.drawAudioWaveform(audioBuffer, offset);
        // 移除依附於個別 tag 的水平線，改為繪製全域目前切分線（過密時自動隱藏），僅保留 tag 標籤／膠囊
        this.drawGlobalGrid();
        const tagList = visualBuckets.tags || [];
        for (let i = 0; i < tagList.length; i++) {
            if (tagList[i].type === 'split') this.drawTagLabel(tagList[i]);
        }
        for (let i = 0; i < tagList.length; i++) {
            if (tagList[i].type !== 'split') this.drawTagLabel(tagList[i]);
        }
        ctx.strokeStyle = '#ff0000ce';
        ctx.beginPath();
        ctx.moveTo(-w, 0);
        ctx.lineTo(w, 0);
        ctx.stroke();

        const runVisualOverlay = (phase) => {
            if (!renderOverlayRegistry.hasOverlays('visual', phase)) return;
            renderOverlayRegistry.run('visual', phase, {
                ctx,
                width: w,
                height: h,
                scale: this.zoom || 1,
                scaleBase,
                unitPx: this.zoom || 1,
                globalTime,
                isPlaying: false,
                target: 'visual',
                phase
            });
        };

        runVisualOverlay('beforeNotes');
        // 在音符圖層與 Touch 視圖繪製音符物件（BPM 圖層不繪製任何音符）
        if (this.layerMode === 'note' || this.layerMode === 'touch') {
            this.drawSlideChainLinks(visualBuckets.slide);
            const slides = visualBuckets.slide;
            const tapnhold = visualBuckets.tapnhold;
            const touches = visualBuckets.touch;

            for (let i = 0; i < slides.length; i++) this.drawSlide(slides[i]);

            // 高密度重疊繪製期去重（絕不更動 visualBuckets，點選／框選／刪除重疊音符完全保留）
            if (tapnhold.length > 32) {
                const seen = this._visDrawDedupSet || (this._visDrawDedupSet = new Set());
                seen.clear();
                for (let i = 0; i < tapnhold.length; i++) {
                    const n = tapnhold[i];
                    const x = this._getNoteX(n);
                    if (x === undefined) continue;
                    const yQ = Math.round(this.timeToY(n.time) * 2);
                    const flags = (n.type === 'hold' ? 1 : 0) | (n.isStar ? 2 : 0) | (n.isMultiple ? 4 : 0) | (n.isBreak ? 8 : 0) | (n.isDouble ? 16 : 0) | (n.isMine ? 32 : 0) | (n.isEx ? 64 : 0);
                    const durQ = n.type === 'hold' ? Math.round((n.holdDuration || 0) * 100) : 0;
                    const key = `${x}|${yQ}|${flags}|${durQ}|${n.color || ''}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    if (n.type === "hold") this.drawHold(n);
                    else if (n.isStar) this.drawStar(n);
                    else this.drawTap(n);
                }
            } else {
                for (let i = 0; i < tapnhold.length; i++) {
                    const n = tapnhold[i];
                    if (n.type === "hold") this.drawHold(n);
                    else if (n.isStar) this.drawStar(n);
                    else this.drawTap(n);
                }
            }

            if (touches.length > 32) {
                const seen = this._visDrawDedupSet || (this._visDrawDedupSet = new Set());
                seen.clear();
                for (let i = 0; i < touches.length; i++) {
                    const n = touches[i];
                    if (!this._isNoteVisibleInLayer(n)) continue;
                    const x = this._getNoteX(n) ?? 0;
                    const yQ = Math.round(this.timeToY(n.time) * 2);
                    const flags = (n.isBreak ? 1 : 0) | (n.isDouble ? 2 : 0) | (n.isMine ? 4 : 0);
                    const durQ = n.holdDuration ? Math.round(n.holdDuration * 100) : 0;
                    const key = `t|${x}|${yQ}|${flags}|${durQ}|${n.color || ''}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    this.drawTouch(n);
                }
            } else {
                for (let i = 0; i < touches.length; i++) {
                    const n = touches[i];
                    if (this._isNoteVisibleInLayer(n)) this.drawTouch(n);
                }
            }
        }
        runVisualOverlay('afterNoteObjects');

        // 繪製選擇高亮與拉框
        this._drawSelection();

        // 若畫面捲動或切分設定變更後游標仍停留在畫布上，即時重算目前切分吸附時間
        if (this._lastPointerClientPos && this.editMode === 'edit' && !this.draggingHold && typeof this.quantizeTime === 'function' && this.zoom > 0) {
            const rawTime = this.yToTime(this.mouseY);
            if (Number.isFinite(rawTime)) {
                this.snappedTime = this.quantizeTime(rawTime);
            }
        }

        // 繪製 Ghost Note 預覽 (僅在編輯模式下且未處於拖曳中)
        if (this.editMode === 'edit' && !this.draggingHold) {
            this._drawMarker();
        }

        // 若正處於拖曳 Hold / Slide 長度或延遲狀態，繪製拉伸外框與拉桿
        if (this.draggingHold) {
            const isDelayDrag = (this.draggingHold.mode === 'delay');
            const span = this._getNoteSpanTimes(this.draggingHold.note);
            this._drawHoldBoxAndHandle(this.draggingHold.note, span.duration, !isDelayDrag, isDelayDrag);
        }

        runVisualOverlay('afterNotes');
    }

    _upd() {
        this.render(true, null, this._state);
    }

    _updMousePos(e) {
        if (!e) return;
        this._lastPointerClientPos = { clientX: e.clientX, clientY: e.clientY };
        const rect = this.canvas.getBoundingClientRect();
        const { w, h, scaleX, scaleY } = this._getRectScale(rect);
        const dpr = this.dpr || (this.settings?.lowRes ? 1 : (window.devicePixelRatio || 1));

        // 1. 取得相對於畫布左上角的「物理像素」座標
        const physicalX = (e.clientX - rect.left) * scaleX;
        const physicalY = (e.clientY - rect.top) * scaleY;

        // 2. 計算與渲染器一致的縮放比例 p
        const p = this._getCanvasScale(w, h, dpr) || 1;

        // 3. 逆向轉換：(物理座標 - 畫布基準點) / 縮放比例
        this.mouseX = (physicalX - w / 2) / p;
        this.mouseY = (physicalY - h * this._getPlayheadYRatio()) / p;

        if (!this.zoom || isNaN(this.zoom) || this.zoom <= 0 || typeof this.quantizeTime !== 'function') {
            this.snappedTime = null;
            return;
        }

        const rawTime = this.yToTime(this.mouseY);
        if (isNaN(rawTime) || !isFinite(rawTime)) {
            this.snappedTime = null;
            return;
        }

        this.snappedTime = this.quantizeTime(rawTime);
    }

    _drawSelectionBoxRect(x, y, w, h, options = {}) {
        const ctx = this.ctx;
        const {
            radius = 3,
            fill = '#fff2',
            stroke = '#fffc',
            lineWidth = 1,
            dash = [2, 2]
        } = options;

        ctx.save();
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lineWidth;
        ctx.setLineDash(dash);

        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(x, y, w, h, radius);
        } else {
            ctx.rect(x, y, w, h);
        }
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }

    _drawSelection() {
        const gt = this.globalTime;

        if (this.selectedNotes.size > 0) {
            const dragMap = (this.draggingNotes && this.draggingNotes.active)
                ? new Map(this.draggingNotes.notes.map(item => [item.note, item]))
                : null;

            const drawnChains = new Set();
            for (const note of this.selectedNotes) {
                const dragItem = dragMap ? dragMap.get(note) : null;
                const dragBoxOpts = dragItem ? {
                    radius: 2,
                    fill: 'rgba(0, 229, 255, 0.25)',
                    stroke: '#00E5FF'
                } : { radius: 2 };

                if (note.type === 'slide') {
                    const chain = this._getSlideChain(note);
                    const headSeg = chain[0];
                    if (drawnChains.has(headSeg)) continue;
                    drawnChains.add(headSeg);

                    const bounds = this._getSlideChainBounds(chain, dragMap);
                    if (!bounds) continue;
                    this._drawSelectionBoxRect(bounds.minX, bounds.topY, bounds.boxW, bounds.boxH, dragBoxOpts);
                    const isActiveChain = Boolean(this.draggingHold && (this.draggingHold.note === headSeg || this.draggingHold.chainSet?.has(headSeg)));
                    this._drawHoldCapsuleHandle(bounds.tailX, bounds.endY, isActiveChain && this.draggingHold.mode !== 'delay');
                    if (headSeg.firstSlide !== false) {
                        this._drawSlideDelayDotHandle(bounds.headX, bounds.startY, isActiveChain && this.draggingHold.mode === 'delay');
                    }
                    continue;
                }

                const drawLane = dragItem ? dragItem.targetLane : null;
                const drawTime = dragItem ? dragItem.targetTime : note.time;
                const box = this._getNoteTightBox(note, drawTime, drawLane);
                if (!box) continue;

                this._drawSelectionBoxRect(box.x, box.y, box.w, box.h, dragBoxOpts);

                // 若為選取中的 Hold 音符，於尾端繪製膠囊狀手把
                if (box.isSpan) {
                    const isActiveNote = (this.draggingHold?.note === note);
                    this._drawHoldCapsuleHandle(box.noteX, box.endY, isActiveNote && this.draggingHold.mode !== 'delay');
                }
            }
        }

        const boxToDraw = this.isSelectingBox ? this._getBoxLogicalBounds() : null;
        if ((this.editMode === 'select' || this.editMode === 'boxSelect') && boxToDraw) {
            const { minX, maxX, minY, maxY } = boxToDraw;
            this._drawSelectionBoxRect(minX, minY, maxX - minX, maxY - minY, { radius: 2 });
        } else if (!this.isSelectingBox && !(this.draggingNotes?.active) && this.selectedNotes.size > 1 && this.hasMultiGroupSelection()) {
            const groupBounds = this._getGroupLogicalBounds();
            if (groupBounds) {
                const { minX, maxX, minY, maxY } = groupBounds;
                this._drawSelectionBoxRect(minX, minY, maxX - minX, maxY - minY, {
                    radius: 2,
                    fill: this.isGroupMenuOpen ? 'rgba(68, 153, 238, 0.08)' : 'rgba(255, 255, 255, 0.03)',
                    stroke: this.isGroupMenuOpen ? 'rgba(68, 153, 238, 0.8)' : 'rgba(255, 255, 255, 0.5)',
                    lineWidth: 1,
                    dash: [4, 2]
                });
            }
        }

        // BPM 圖層：繪製選取標籤 (BPM / 時值膠囊) 的選取框
        if (this.layerMode === 'bpm' && this.selectedTag && !(this.selectedTag.type === 'split' && this.selectedTag.synthetic)) {
            const tag = this.selectedTag;
            const bs = this.settings?.noteBaseSize || 11;
            const lineWidth = bs * 4.5;
            const capsuleH = Math.max(10, bs * 0.7);
            const tagY = (tag.time - gt) * -this.zoom;
            const capX = (tag.type === 'bpm') ? -lineWidth : 1;
            const capW = lineWidth - 1;
            const pad = 2;
            this._drawSelectionBoxRect(capX - pad, tagY - capsuleH / 2 - pad, capW + pad * 2, capsuleH + pad * 2);
        }
    }

    _logicalRectToScreenRect({ minX, maxX, minY, maxY }) {
        const rect = this.canvas.getBoundingClientRect();
        const { w, h, scaleX, scaleY } = this._getRectScale(rect);
        const dpr = this.dpr || (this.settings?.lowRes ? 1 : (window.devicePixelRatio || 1));
        const p = this._getCanvasScale(w, h, dpr) || 1;

        const originY = h * this._getPlayheadYRatio();
        const leftPhys = minX * p + w / 2;
        const rightPhys = maxX * p + w / 2;
        const topPhys = minY * p + originY;
        const bottomPhys = maxY * p + originY;

        return {
            left: rect.left + leftPhys / scaleX,
            right: rect.left + rightPhys / scaleX,
            top: rect.top + topPhys / scaleY,
            bottom: rect.top + bottomPhys / scaleY,
            width: (rightPhys - leftPhys) / scaleX,
            height: (bottomPhys - topPhys) / scaleY
        };
    }

    _isSingleChainSelection() {
        if (!this.selectedNotes || this.selectedNotes.size <= 1) return false;
        const arr = Array.from(this.selectedNotes);
        const firstChain = arr[0]?.chainGroup;
        return Boolean(Array.isArray(firstChain) && firstChain.length > 1 && arr.every(n => n?.chainGroup === firstChain));
    }

    hasMultiGroupSelection() {
        if (!this.selectedNotes || this.selectedNotes.size === 0) return false;
        if (this._boxMenuAnchor) return true;
        return this.selectedNotes.size > 1 && !this._isSingleChainSelection();
    }

    _getSelectionLogicalBounds() {
        if (!this.selectedNotes || this.selectedNotes.size === 0) return null;
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;

        const seenChains = new Set();
        for (const note of this.selectedNotes) {
            if (!note) continue;
            if (note.type === 'slide') {
                const chain = this._getSlideChain(note);
                const head = chain[0];
                if (seenChains.has(head)) continue;
                seenChains.add(head);
                const bounds = this._getSlideChainBounds(chain);
                if (!bounds) continue;
                minX = Math.min(minX, bounds.minX);
                maxX = Math.max(maxX, bounds.minX + bounds.boxW);
                minY = Math.min(minY, bounds.topY);
                maxY = Math.max(maxY, bounds.topY + bounds.boxH);
                continue;
            }

            const box = this._getNoteTightBox(note);
            if (!box) continue;
            minX = Math.min(minX, box.x);
            maxX = Math.max(maxX, box.x + box.w);
            minY = Math.min(minY, box.y);
            maxY = Math.max(maxY, box.y + box.h);
        }

        if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
        return { minX, maxX, minY, maxY };
    }

    _getGroupLogicalBounds() {
        if (!this.hasMultiGroupSelection()) return null;
        return this._getSelectionLogicalBounds();
    }

    _hitTestSelectionGroup(x, y) {
        if (!this.hasMultiGroupSelection()) return false;
        const b = this._getGroupLogicalBounds();
        if (!b) return false;
        return x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY;
    }

    getBoxScreenRect() {
        if (!this.isSelectingBox && this._boxMenuAnchor && this.selectedNotes.size > 0) {
            const tightGroup = this._getGroupLogicalBounds();
            if (tightGroup) return this._logicalRectToScreenRect(tightGroup);
        }
        const box = (!this.isSelectingBox && this.activeBoxRect)
            ? this._getBoxLogicalBounds(this.activeBoxRect)
            : null;
        if (!box) return null;
        return this._logicalRectToScreenRect(box);
    }

    getSelectionScreenRect() {
        const bounds = this._getSelectionLogicalBounds();
        if (!bounds) return null;
        return this._logicalRectToScreenRect(bounds);
    }

    clearBoxAnchorOnly() {
        this.activeBoxRect = null;
        this._boxMenuAnchor = null;
    }

    clearActiveBox() {
        this.activeBoxRect = null;
        this._boxMenuAnchor = null;
        this.isGroupMenuOpen = false;
        this._suppressAutoMenu = false;
        this.selectedNotes.clear();
        this._notifySelectionChange();
        if (!this._isLoopActive()) this._upd();
    }

    _getCurrentBpmAt(time) {
        if (this._state && this._state.visualBuckets && this._state.visualBuckets.tags) {
            const bpmTag = this._state.visualBuckets.tags
                .filter(t => t.type === 'bpm' && t.time <= time + 0.001)
                .sort((a, b) => b.time - a.time)[0];
            if (bpmTag && bpmTag.value) return bpmTag.value;
        }
        return 120;
    }

    _drawHoldCapsuleHandle(noteX, endY, isHoveredTail = false) {
        const ctx = this.ctx;
        const size = this.settings?.noteBaseSize || 11;
        const boxW = size * 1.05;
        // 等比縮小膠囊，比例保持不變，且絕對不突出左右藍框 (寬度約佔藍框 62%)
        const capsuleW = Math.round(boxW * 0.62 * 10) / 10;
        const capsuleH = Math.round(capsuleW * 0.48 * 10) / 10;
        const capsuleR = capsuleH / 2;
        const capsuleX = noteX - capsuleW / 2;
        const capsuleY = endY - capsuleH / 2;

        ctx.save();
        ctx.shadowColor = isHoveredTail ? 'rgba(56, 189, 248, 0.8)' : 'rgba(0, 0, 0, 0.35)';
        ctx.shadowBlur = isHoveredTail ? 3 : 1;
        ctx.fillStyle = '#FFFFFF';

        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(capsuleX, capsuleY, capsuleW, capsuleH, capsuleR);
        } else {
            ctx.rect(capsuleX, capsuleY, capsuleW, capsuleH);
        }
        ctx.fill();
        ctx.restore();
    }

    _drawSlideDelayDotHandle(noteX, startY, isHoveredDelay = false) {
        const ctx = this.ctx;
        const size = this.settings?.noteBaseSize || 11;
        const dotR = Math.max(1.8, Math.round(size * 0.22 * 10) / 10);

        ctx.save();
        ctx.shadowColor = isHoveredDelay ? 'rgba(56, 189, 248, 0.9)' : 'rgba(0, 0, 0, 0.45)';
        ctx.shadowBlur = isHoveredDelay ? 3 : 1.5;
        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = isHoveredDelay ? '#38BDF8' : 'rgba(0, 0, 0, 0.45)';
        ctx.lineWidth = 0.8;

        ctx.beginPath();
        if (typeof ctx.arc === 'function') {
            ctx.arc(noteX, startY, dotR, 0, Math.PI * 2);
        } else {
            ctx.rect(noteX - dotR, startY - dotR, dotR * 2, dotR * 2);
        }
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }

    _drawHoldBoxAndHandle(note, holdDuration, isHoveredTail = false, isHoveredDelay = false) {
        const ctx = this.ctx;
        const size = (this.settings?.noteBaseSize || 11) * 1.1;

        if (note.type === 'slide') {
            const chain = this._getSlideChain(note);
            const bounds = this._getSlideChainBounds(chain);
            if (!bounds) return;
            const headSeg = chain[0];
            ctx.save();
            this._drawSelectionBoxRect(bounds.minX, bounds.topY, bounds.boxW, bounds.boxH, { dash: [] });
            this._drawHoldCapsuleHandle(bounds.tailX, bounds.endY, isHoveredTail);
            if (headSeg.firstSlide !== false) {
                this._drawSlideDelayDotHandle(bounds.headX, bounds.startY, isHoveredDelay);
            }
            if (this.draggingHold && (this.draggingHold.note === note || this.draggingHold.chainSet?.has(note))) {
                if (this.draggingHold.mode === 'delay') {
                    const headY = this.timeToY(headSeg.time);
                    const delayLabel = `${Math.round(bounds.headSpan.delay * 1000) / 1000}s`;
                    this._drawHoldGuideAndBadge(bounds.headX, headSeg.time, headY, bounds.startY, bounds.totalDuration, size, false, delayLabel);
                } else {
                    this._drawHoldGuideAndBadge(bounds.tailX, headSeg.time, bounds.startY, bounds.endY, bounds.totalDuration, size, false);
                }
            }
            ctx.restore();
            return;
        }

        const box = this._getNoteTightBox(note, note.time, null, holdDuration);
        if (!box) return;

        const span = this._getNoteSpanTimes(note);
        const effDuration = (holdDuration !== undefined && holdDuration !== null) ? holdDuration : span.duration;

        ctx.save();
        this._drawSelectionBoxRect(box.x, box.y, box.w, box.h, { radius: 2, dash: [] });
        this._drawHoldCapsuleHandle(box.noteX, box.endY, isHoveredTail);
        if (this.draggingHold && this.draggingHold.note === note) {
            this._drawHoldGuideAndBadge(box.noteX, note.time, box.startY, box.endY, effDuration, box.w, false);
        }

        ctx.restore();
    }

    _drawHoldGuideAndBadge(noteX, startTime, startY, endY, holdDuration, size, allowZeroTicks = false, labelOverride = null) {
        const ctx = this.ctx;
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
        ctx.lineWidth = 0.5;
        ctx.setLineDash([1, 1]);
        ctx.beginPath();
        ctx.moveTo(-this.canvas.width / 2, endY);
        ctx.lineTo(this.canvas.width / 2, endY);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-this.canvas.width / 2, startY);
        ctx.lineTo(this.canvas.width / 2, startY);
        ctx.stroke();
        ctx.restore();

        let labelText = labelOverride;
        if (!labelText) {
            const bpm = this._getCurrentBpmAt(startTime);
            const gridDiv = parseInt(this.settings?.gridDivision, 10) || 4;
            const tickPeriod = (240 / bpm) / gridDiv;
            const minTicks = allowZeroTicks ? 0 : 1;
            const numTicks = Math.max(minTicks, Math.round(holdDuration / tickPeriod));
            labelText = `${gridDiv}:${numTicks} `;
        }
        ctx.save();
        const fontSize = 6;
        ctx.font = `${fontSize}px "Plus Jakarta Sans", "Noto Sans TC", sans-serif`;
        ctx.translate(noteX, endY);
        const cltx = ctx.measureText(labelText);
        const cltxW = cltx.width;
        const boxW = Math.max(cltxW, size) + 4;
        const boxH = 10;

        ctx.fillStyle = '#000c';
        ctx.roundRect(-boxW / 2, boxH / 2 - 5, boxW, boxH, 3);
        ctx.fill();

        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(labelText, 0, 5);
        ctx.restore();
    }

    _drawHoldPlacementPreview(lane, startTime, endTime) {
        const ctx = this.ctx;
        const parsedTouch = this._parseTouchLaneToken(lane);
        const isTouchLane = (lane === 'T' || Boolean(parsedTouch));
        const noteX = this._getLaneX(lane, isTouchLane, parsedTouch?.group || null);
        if (noteX === undefined) return;

        const safeEnd = Math.max(startTime, endTime);
        const startY = this.timeToY(startTime);
        const endY = this.timeToY(safeEnd);
        const topY = Math.min(startY, endY);
        const bodyH = Math.max(0, Math.abs(startY - endY));
        const bs = this.settings?.noteBaseSize || 11;
        const isWideCenterTouch = (this.layerMode === 'touch' && isTouchLane && (parsedTouch?.group === 'C' || this.touchGroup === 'C'));
        const size = bs * 1.1;
        const boxW = isWideCenterTouch ? bs * 8 : size;

        ctx.save();
        ctx.fillStyle = isTouchLane ? 'rgba(238, 170, 51, 0.24)' : 'rgba(255, 110, 179, 0.28)';
        ctx.strokeStyle = isTouchLane ? '#ea3' : '#FF6EB3';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(noteX - boxW / 2, topY - size / 2, boxW, bodyH + size, 4);
        } else {
            ctx.rect(noteX - boxW / 2, topY - size / 2, boxW, bodyH + size);
        }
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(noteX - boxW / 2, startY - size / 2, boxW, size);
        this._drawHoldCapsuleHandle(noteX, endY, true);
        this._drawHoldGuideAndBadge(noteX, startTime, startY, endY, safeEnd - startTime, boxW, true);
        ctx.restore();
    }

    _drawMarker() {
        const ctx = this.ctx;
        const size = this.settings.noteBaseSize;

        if (this.layerMode === 'bpm') {
            // BPM 圖層不繪製跟隨游標之影子標籤，保持畫布乾淨並在點擊處直接放置
            return;
        }

        if (this.placingHold) {
            this._drawHoldPlacementPreview(this.placingHold.lane, this.placingHold.startTime, this.placingHold.endTime);
            return;
        }

        if (this.holdAnchor) {
            const targetEnd = (this.snappedTime !== null && this.snappedTime !== undefined)
                ? this.snappedTime
                : this.yToTime(this.mouseY);
            const previewEnd = Number.isFinite(targetEnd) ? Math.max(this.holdAnchor.startTime, targetEnd) : this.holdAnchor.startTime;
            this._drawHoldPlacementPreview(this.holdAnchor.lane, this.holdAnchor.startTime, previewEnd);
            return;
        }

        // 先檢查是否懸停在現有音符上 (_hitTestNote)
        const hoveredNote = this._hitTestNote(this.mouseX, this.mouseY);
        const isEditTrackPassThrough = (
            this.editMode === 'edit' &&
            hoveredNote &&
            hoveredNote.type === 'slide' &&
            hoveredNote.hitPart === 'track'
        );

        if (hoveredNote !== null && !isEditTrackPassThrough) {
            const span = this._getNoteSpanTimes(hoveredNote);
            const activeDrag = (this.draggingHold?.note === hoveredNote);
            const isTailHover = (hoveredNote.hitPart === 'tail' || (activeDrag && this.draggingHold.mode !== 'delay'));
            const isDelayHover = (hoveredNote.hitPart === 'delay' || (activeDrag && this.draggingHold.mode === 'delay'));
            // 若命中 Hold 或 Slide 軌跡/起點點/尾端，改為框覆與手把顯示
            if (span.kind === 'hold' || (span.kind === 'slide' && (hoveredNote.hitPart === 'track' || hoveredNote.hitPart === 'tail' || hoveredNote.hitPart === 'delay'))) {
                this._drawHoldBoxAndHandle(hoveredNote, span.duration, isTailHover, isDelayHover);
                return;
            }
            // 若命中現有音符，Marker 精確對齊該音符的位置與時間
            const noteX = this._getNoteX(hoveredNote);
            if (noteX !== undefined) {
                const isWideCenterTouch = (this.layerMode === 'touch' && this._isTouchNote(hoveredNote) && this.touchGroup === 'C');
                const markerW = isWideCenterTouch ? size * 8 : size;
                ctx.save();
                ctx.translate(noteX, this.timeToY(hoveredNote.time));
                this._drawSelectionBoxRect(-markerW / 2, -size / 2, markerW, size, { dash: [], fill: "#f004", stroke: "#fcc" });
                ctx.restore();
            }
        } else if (this.hoverLane !== null) {
            // 若為空白位置，顯示對齊網格的預覽標記
            const snappedTime = this.snappedTime;
            const parsedHoverTouch = this._parseTouchLaneToken(this.hoverLane);
            const isTouchHover = (this.hoverLane === 'T' || Boolean(parsedHoverTouch));
            const targetX = this._getLaneX(this.hoverLane, isTouchHover, parsedHoverTouch?.group || null);

            if (targetX !== undefined && snappedTime !== null && snappedTime !== undefined) {
                const isWideCenterTouch = (this.layerMode === 'touch' && isTouchHover && (parsedHoverTouch?.group === 'C' || this.touchGroup === 'C'));
                const markerW = isWideCenterTouch ? size * 8 : size;
                ctx.save();
                ctx.translate(targetX, this.timeToY(snappedTime));
                this._drawSelectionBoxRect(-markerW / 2, -size / 2, markerW, size, { dash: [], stroke: isTouchHover ? '#ea3' : '#FFFFFF' });
                ctx.restore();
            }
        }
    }

    _onContextMenu(e) {
        e.preventDefault();
    }

    _startBoxSelection(startX, startY, pointerId, preserveSelection, lastEvent) {
        this.isSelectingBox = true;
        this._boxMenuAnchor = null;
        this.activeBoxRect = null;
        this._boxBaseSelection = preserveSelection ? new Set(this.selectedNotes) : new Set();
        const startTime = Math.max(0, this.yToTime(startY));
        this.selectionStart = { x: startX, y: startY, time: startTime };
        this.selectionEnd = { x: startX, y: startY, time: startTime };
        this._boxPointerId = pointerId;
        this._lastPointerMoveEvent = lastEvent || null;
        if (this.canvas?.setPointerCapture && pointerId !== undefined) {
            try { this.canvas.setPointerCapture(pointerId); } catch (_) { }
        }
        if (this.canvas) this.canvas.style.cursor = 'crosshair';
        if (!this._isLoopActive()) this._upd();
    }

    _promotePendingHoldToDrag(gesture, currentEvent) {
        if (!gesture) return;
        if (gesture.timerId) clearTimeout(gesture.timerId);
        this._pendingHoldGesture = null;
        if (gesture.pointerType === 'touch' && typeof this.onCancelTrackScroll === 'function') {
            this.onCancelTrackScroll(gesture.pointerId);
        }
        const ev = currentEvent || gesture.lastEvent;
        if (ev) this._updMousePos(ev);
        const curTime = (this.snappedTime !== null && this.snappedTime !== undefined)
            ? this.snappedTime
            : this.yToTime(this.mouseY);
        const endTime = Number.isFinite(curTime) ? Math.max(gesture.startTime, curTime) : gesture.startTime;
        this.placingHold = {
            lane: gesture.lane,
            startTime: gesture.startTime,
            endTime,
            pointerId: gesture.pointerId
        };
        this._lastPointerMoveEvent = ev || null;
        if (this.canvas?.setPointerCapture && gesture.pointerId !== undefined) {
            try { this.canvas.setPointerCapture(gesture.pointerId); } catch (_) { }
        }
        if (this.canvas) this.canvas.style.cursor = 'ns-resize';
        if (!this._isLoopActive()) this._upd();
    }

    _onPointerDown(e) {
        this._updMousePos(e);
        const isTouch = e.pointerType === 'touch';

        if (this.layerMode === 'bpm') {
            const clickedTag = this._hitTestTag(this.mouseX, this.mouseY);
            const screenPos = { clientX: e.clientX, clientY: e.clientY };

            if (this.editMode === 'eraser') {
                if (e.button === 0 && clickedTag !== null) {
                    e.stopPropagation();
                    if (this.onDeleteTag) {
                        this.onDeleteTag(clickedTag);
                    }
                }
                if (!this._isLoopActive()) this._upd();
                return;
            }

            if (this.editMode === 'select') {
                if (e.button === 0) {
                    if (clickedTag !== null) {
                        e.stopPropagation();
                        this.selectedTag = clickedTag;
                        if (this.onSelectTag) {
                            this.onSelectTag(clickedTag, screenPos);
                        }
                    } else {
                        this.selectedTag = null;
                        if (this.onSelectTag) {
                            this.onSelectTag(null, null);
                        }
                    }
                }
                if (!this._isLoopActive()) this._upd();
                return;
            }

            // edit (placement) mode in BPM layer
            if (e.button === 0) {
                const bs = this.settings?.noteBaseSize || 11;
                const lineWidth = bs * 4.5;
                if (this.mouseX >= -lineWidth && this.mouseX <= lineWidth) {
                    const targetTime = (clickedTag ? clickedTag.time : null) ?? this.yToTime(this.mouseY);
                    if (targetTime !== null && targetTime !== undefined) {
                        const selectedTiming = this.settings?.visualSelectedTiming;
                        const tagType = (selectedTiming === 'bpm') ? 'bpm' : 'split';
                        if (isTouch) {
                            this.pendingPlace = {
                                kind: 'tag',
                                tagType,
                                time: targetTime,
                                pointerType: 'touch',
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                moved: false
                            };
                        } else {
                            e.stopPropagation();
                            if (this.onPlaceTag) {
                                this.onPlaceTag(tagType, targetTime);
                            }
                        }
                    }
                }
            } else if (e.button === 2) {
                if (clickedTag !== null) {
                    e.stopPropagation();
                    if (this.onDeleteTag) {
                        this.onDeleteTag(clickedTag);
                    }
                }
            }
            if (!this._isLoopActive()) this._upd();
            return;
        }

        const clickedNote = this._hitTestNote(this.mouseX, this.mouseY);
        const lane = this._hitTestLane(this.mouseX);
        const toggleHit = (e.button === 0 && !this.holdAnchor) ? this._hitTestTrackToggle(this.mouseX, this.mouseY) : null;

        if (toggleHit && toggleHit.isHeader) {
            e.stopPropagation();
            this._pendingTrackToggle = {
                targetMode: toggleHit.targetMode,
                startClientX: e.clientX,
                startClientY: e.clientY,
                pointerType: e.pointerType || 'mouse',
                moved: false
            };
            if (!this._isLoopActive()) this._upd();
            return;
        }

        // 若已設定 Hold 起點錨點且處於放置模式，優先完成尾端確認或右鍵取消
        if (this.editMode === 'edit' && this.holdAnchor) {
            if (e.button === 0) {
                const targetT = clickedNote
                    ? clickedNote.time
                    : ((this.snappedTime !== null && this.snappedTime !== undefined) ? this.snappedTime : this.yToTime(this.mouseY));
                const endTime = Number.isFinite(targetT) ? Math.max(this.holdAnchor.startTime, targetT) : this.holdAnchor.startTime;
                if (isTouch) {
                    this._pendingHoldTailConfirm = {
                        pointerId: e.pointerId,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        endTime,
                        moved: false
                    };
                } else {
                    e.stopPropagation();
                    const anchor = this.holdAnchor;
                    this.holdAnchor = null;
                    this.placingHold = {
                        lane: anchor.lane,
                        startTime: anchor.startTime,
                        endTime,
                        pointerId: e.pointerId
                    };
                    this._lastPointerMoveEvent = e;
                    if (this.canvas?.setPointerCapture && e.pointerId !== undefined) {
                        try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { }
                    }
                }
                if (!this._isLoopActive()) this._upd();
                return;
            } else if (e.button === 2) {
                e.stopPropagation();
                this.cancelHoldPlacement();
                return;
            }
        }

        // 優先檢查是否點擊在 Hold / TouchHold / Slide 尾部膠囊狀手把，或 Slide 起始延遲圓點手把上
        if (
            e.button === 0 &&
            this.editMode !== 'eraser' &&
            this.editMode !== 'modifier' &&
            clickedNote &&
            (
                ((clickedNote.type === 'hold' || clickedNote.type === 'slide' || (clickedNote.type === 'touch' && clickedNote.holdDuration !== undefined && clickedNote.holdDuration !== null)) && clickedNote.hitPart === 'tail') ||
                (clickedNote.type === 'slide' && clickedNote.hitPart === 'delay')
            )
        ) {
            e.stopPropagation();
            const isSlide = (clickedNote.type === 'slide');
            const mode = clickedNote.hitPart === 'delay' ? 'delay' : 'tail';
            const chain = isSlide ? this._getSlideChain(clickedNote) : null;
            const anchorNote = (chain && chain.length > 0) ? chain[0] : clickedNote;
            const origDur = isSlide
                ? chain.reduce((sum, s) => sum + (s.slideDuration || 0), 0)
                : (clickedNote.holdDuration || 0);
            const origDelay = isSlide ? (anchorNote.slideDelay || 0) : 0;

            let chainRatios = null;
            let chainSet = null;
            if (isSlide && chain && chain.length > 0) {
                chainSet = new Set(chain);
                chainRatios = new Map();
                const safeTotal = origDur > 1e-6 ? origDur : chain.length;
                let acc = 0;
                for (const seg of chain) {
                    const segDur = origDur > 1e-6 ? (seg.slideDuration || 0) : 1;
                    const durFrac = segDur / safeTotal;
                    chainRatios.set(seg, { startFrac: acc, durFrac });
                    acc += durFrac;
                }
            }

            let holdTargetsMap = null;
            if (!isSlide) {
                const selectedHolds = this.selectedNotes.has(clickedNote)
                    ? Array.from(this.selectedNotes).filter(n => n && (n.type === 'hold' || (n.type === 'touch' && n.holdDuration !== undefined && n.holdDuration !== null)))
                    : [clickedNote];
                const targets = selectedHolds.length > 0 ? selectedHolds : [clickedNote];
                holdTargetsMap = new Map();
                for (const h of targets) {
                    const { startTime: hStart, minEndTime: hMinEnd } = this._getMinResizeEndTime(h);
                    holdTargetsMap.set(h, {
                        origDuration: h.holdDuration || 0,
                        currentDuration: h.holdDuration || 0,
                        minDuration: Math.max(0.001, hMinEnd - hStart)
                    });
                }
            }

            this.draggingHold = {
                note: anchorNote,
                isSlide,
                mode,
                chain,
                chainSet,
                chainRatios,
                holdTargetsMap,
                originalDuration: origDur,
                currentDuration: origDur,
                originalDelay: origDelay,
                currentDelay: origDelay,
                pointerId: e.pointerId
            };
            this._lastPointerMoveEvent = e;
            if (this.canvas.setPointerCapture) {
                try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { }
            }
            if (!this._isLoopActive()) this._upd();
            return;
        }

        if (this.editMode === 'eraser') {
            if (e.button === 0 && clickedNote !== null) {
                e.stopPropagation();
                if (this.onDeleteNote) {
                    const deleteTarget = this._isOnCollapsedCrossTrack(clickedNote)
                        ? this._getCollapsedTrackNotes(clickedNote)
                        : clickedNote;
                    this.onDeleteNote(deleteTarget);
                }
            }
            if (!this._isLoopActive()) this._upd();
            return;
        }

        const handleNoteSelectionClick = (startDragAfterMod) => {
            const unit = this._getSelectionUnit(clickedNote);
            const wasSelected = unit.some(u => this.selectedNotes.has(u));
            const hadOtherSelected = Array.from(this.selectedNotes).some(n => !unit.includes(n));
            let didNarrowClick = false;
            let didGroupToggleClick = false;
            if (e.ctrlKey || e.shiftKey) {
                if (wasSelected) {
                    for (const u of unit) this.selectedNotes.delete(u);
                } else {
                    for (const u of unit) this.selectedNotes.add(u);
                }
                this.isGroupMenuOpen = false;
                this._suppressAutoMenu = true;
                if (!startDragAfterMod) {
                    this._notifySelectionChange();
                }
            } else {
                if (!wasSelected) {
                    this.selectedNotes.clear();
                    for (const u of unit) this.selectedNotes.add(u);
                    this._boxMenuAnchor = null;
                    this.isGroupMenuOpen = false;
                    this._suppressAutoMenu = false;
                } else if (this.hasMultiGroupSelection()) {
                    didGroupToggleClick = true;
                } else if (hadOtherSelected) {
                    didNarrowClick = true;
                }
            }
            if (startDragAfterMod) {
                if (this.selectedNotes.has(clickedNote)) {
                    this._beginDraggingNotes(e, clickedNote, didNarrowClick, didGroupToggleClick);
                } else {
                    this._notifySelectionChange();
                }
            } else if (!(e.ctrlKey || e.shiftKey)) {
                this._beginDraggingNotes(e, clickedNote, didNarrowClick, didGroupToggleClick);
            }
        };

        if (this.editMode === 'select') {
            if (e.button === 0) { // 左鍵在選擇模式
                this._cancelPendingSelectGesture();
                if (clickedNote !== null) {
                    e.stopPropagation(); // 點擊音符時阻斷事件，專注於選取或拖曳移動，不拖拽軌道
                    handleNoteSelectionClick(true);
                } else {
                    // 點擊空白處：不阻斷事件讓滑鼠/觸控能直接拖曳捲動；若長按未移動則啟動框選
                    const insideGroup = !e.ctrlKey && !e.shiftKey && this._hitTestSelectionGroup(this.mouseX, this.mouseY);
                    if (!insideGroup) {
                        this.activeBoxRect = null;
                        this._boxMenuAnchor = null;
                        if (toggleHit) {
                            this._pendingTrackToggle = {
                                targetMode: toggleHit.targetMode,
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                pointerType: e.pointerType || 'mouse',
                                moved: false
                            };
                        }
                    }
                    this.isSelectingBox = false;
                    const gesture = {
                        pointerId: e.pointerId,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        startMouseX: this.mouseX,
                        startMouseY: this.mouseY,
                        ctrlKey: Boolean(e.ctrlKey),
                        shiftKey: Boolean(e.shiftKey),
                        insideGroup,
                        lastEvent: e,
                        moved: false,
                        timerId: null
                    };
                    gesture.timerId = setTimeout(() => {
                        if (this._pendingSelectGesture !== gesture || gesture.moved) return;
                        this._pendingSelectGesture = null;
                        this._pendingTrackToggle = null;
                        if (typeof this.onCancelTrackScroll === 'function') {
                            this.onCancelTrackScroll(gesture.pointerId);
                        }
                        if (!gesture.ctrlKey && !gesture.shiftKey) {
                            this.selectedNotes.clear();
                        }
                        this._boxMenuAnchor = null;
                        this.activeBoxRect = null;
                        this.isGroupMenuOpen = false;
                        this._suppressAutoMenu = false;
                        this._notifySelectionChange();
                        this._startBoxSelection(
                            gesture.startMouseX,
                            gesture.startMouseY,
                            gesture.pointerId,
                            gesture.ctrlKey || gesture.shiftKey,
                            gesture.lastEvent
                        );
                    }, this._longPressMs || 350);
                    this._pendingSelectGesture = gesture;
                }
            } else if (e.button === 2) { // 右鍵在選擇模式：刪除選取音符，或無選取時取消殘留框選
                if (clickedNote !== null) {
                    for (const u of this._getSelectionUnit(clickedNote)) {
                        this.selectedNotes.add(u);
                    }
                }
                if (this.selectedNotes.size > 0) {
                    e.stopPropagation();
                    if (this.onDeleteNote) {
                        this.onDeleteNote(Array.from(this.selectedNotes));
                    }
                    this.selectedNotes.clear();
                    this.activeBoxRect = null;
                    this._boxMenuAnchor = null;
                    this.isGroupMenuOpen = false;
                    this._suppressAutoMenu = false;
                } else if (this.activeBoxRect || this._boxMenuAnchor) {
                    e.stopPropagation();
                    this.activeBoxRect = null;
                    this._boxMenuAnchor = null;
                    this.isGroupMenuOpen = false;
                    this._suppressAutoMenu = false;
                } else if (typeof this.onEmptyContextMenu === 'function') {
                    e.stopPropagation();
                    const clickTime = (this.snappedTime !== null && this.snappedTime !== undefined)
                        ? this.snappedTime
                        : this.yToTime(this.mouseY);
                    this.onEmptyContextMenu({ clientX: e.clientX, clientY: e.clientY, time: clickTime });
                    return;
                }
                this._notifySelectionChange();
            }
            if (!this._isLoopActive()) this._upd();
            return;
        }

        if (this.editMode === 'boxSelect') {
            if (e.button === 0) { // 左鍵在框選模式
                if (clickedNote !== null) {
                    handleNoteSelectionClick(false);
                } else if (!e.ctrlKey && !e.shiftKey && this._hitTestSelectionGroup(this.mouseX, this.mouseY)) {
                    this._pendingBoxGroupTap = {
                        pointerId: e.pointerId,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        startMouseX: this.mouseX,
                        startMouseY: this.mouseY
                    };
                } else {
                    if (toggleHit && !e.ctrlKey && !e.shiftKey && !this._hitTestSelectionGroup(this.mouseX, this.mouseY)) {
                        this._pendingTrackToggle = {
                            targetMode: toggleHit.targetMode,
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            pointerType: e.pointerType || 'mouse',
                            moved: false
                        };
                    }
                    if (!e.ctrlKey && !e.shiftKey) {
                        this.selectedNotes.clear();
                        this.activeBoxRect = null;
                        this._boxMenuAnchor = null;
                        this.isGroupMenuOpen = false;
                        this._suppressAutoMenu = false;
                        this._notifySelectionChange();
                    }
                    this._startBoxSelection(this.mouseX, this.mouseY, e.pointerId, e.ctrlKey || e.shiftKey, e);
                }
                e.stopPropagation();
            } else if (e.button === 2) { // 右鍵在框選模式：刪除選取音符
                if (clickedNote !== null) {
                    for (const u of this._getSelectionUnit(clickedNote)) {
                        this.selectedNotes.add(u);
                    }
                }
                if (this.selectedNotes.size > 0) {
                    e.stopPropagation();
                    if (this.onDeleteNote) {
                        this.onDeleteNote(Array.from(this.selectedNotes));
                    }
                    this.selectedNotes.clear();
                    this._boxMenuAnchor = null;
                    this.isGroupMenuOpen = false;
                    this._suppressAutoMenu = false;
                    this._notifySelectionChange();
                } else if (typeof this.onEmptyContextMenu === 'function') {
                    e.stopPropagation();
                    const clickTime = (this.snappedTime !== null && this.snappedTime !== undefined)
                        ? this.snappedTime
                        : this.yToTime(this.mouseY);
                    this.onEmptyContextMenu({ clientX: e.clientX, clientY: e.clientY, time: clickTime });
                    return;
                }
            }
            if (!this._isLoopActive()) this._upd();
            return;
        } else if (this.editMode === 'modifier') {
            if (e.button === 0) { // 左鍵套用效果
                const insideSelectedGroup = this.selectedNotes.size > 0
                    && this.hasMultiGroupSelection()
                    && (
                        this._hitTestSelectionGroup(this.mouseX, this.mouseY)
                        || (clickedNote !== null && this.selectedNotes.has(clickedNote))
                    );
                if (insideSelectedGroup) {
                    e.stopPropagation();
                    this.modifierClickedGroup = true;
                    this.modifierClickedNote = null;
                } else if (clickedNote !== null) {
                    e.stopPropagation();
                    this.modifierClickedGroup = false;
                    this.modifierClickedNote = clickedNote;
                }
            } else if (e.button === 2) { // 右鍵刪除音符
                if (clickedNote !== null) {
                    e.stopPropagation();
                    if (this.onDeleteNote) {
                        const deleteTarget = this._isOnCollapsedCrossTrack(clickedNote)
                            ? this._getCollapsedTrackNotes(clickedNote)
                            : clickedNote;
                        this.onDeleteNote(deleteTarget);
                    }
                }
            }
            if (!this._isLoopActive()) this._upd();
            return;
        } else { // 編輯模式 (Edit Mode)
            if (e.button === 0) { // 左鍵
                const selectedType = this.settings?.visualSelectedNoteType;
                const isTouchTool = (selectedType === 'touch' || selectedType === 'touchhold');
                if (toggleHit && clickedNote === null && (toggleHit.targetMode === 'note' || !isTouchTool)) {
                    if (!isTouch) e.stopPropagation();
                    this._pendingTrackToggle = {
                        targetMode: toggleHit.targetMode,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        pointerType: e.pointerType || 'mouse',
                        moved: false
                    };
                    if (!this._isLoopActive()) this._upd();
                    return;
                }
                const isDraggableEditNote = Boolean(clickedNote && !(clickedNote.type === 'slide' && clickedNote.hitPart === 'track'));
                const startT = (this.snappedTime !== null && this.snappedTime !== undefined) ? this.snappedTime : this.yToTime(this.mouseY);
                const clickedLane = clickedNote
                    ? (this._isTouchNote(clickedNote)
                        ? (this.layerMode === 'touch'
                            ? `TOUCH:${clickedNote.touchPos || this.touchGroup}:${(clickedNote.touchPos === 'C' || this.touchGroup === 'C') ? 1 : (clickedNote.pos || 1)}`
                            : 'T')
                        : (this.layerMode === 'touch' ? null : clickedNote.pos))
                    : null;
                const laneToUse = lane || clickedLane;
                const isTouchTargetLane = (laneToUse === 'T' || Boolean(this._parseTouchLaneToken(laneToUse)));
                const clickPlaceTime = (clickedNote && clickedNote.hitPart !== 'track' && clickedNote.hitPart !== 'body')
                    ? clickedNote.time
                    : startT;
                const isClickedSameHold = Boolean(
                    clickedNote && (
                        (selectedType === 'hold' && clickedNote.type === 'hold') ||
                        (selectedType === 'touchhold' && clickedNote.type === 'touch' && clickedNote.holdDuration)
                    )
                );
                const isHoldTool = Boolean(!isClickedSameHold && ((selectedType === 'hold' && !isTouchTargetLane) || (selectedType === 'touchhold' && isTouchTargetLane)));

                const activeMod = this.settings?.visualSelectedModifier || 'none';
                const insideSelectedGroup = this.selectedNotes.size > 0
                    && this.hasMultiGroupSelection()
                    && (
                        this._hitTestSelectionGroup(this.mouseX, this.mouseY)
                        || (clickedNote !== null && this.selectedNotes.has(clickedNote))
                    );
                if (insideSelectedGroup) {
                    e.stopPropagation();
                    this.modifierClickedGroup = true;
                    this.modifierClickedNote = null;
                } else if (isDraggableEditNote) {
                    e.stopPropagation();
                    this.markerPressed = true;
                    this._beginDraggingNotes(e, clickedNote, false, false, {
                        fromEditPlace: true,
                        placeLane: laneToUse,
                        placeTime: clickPlaceTime,
                        isHoldTool
                    });
                } else if (clickedNote !== null && (activeMod !== 'none' || (selectedType === 'slide' && clickedNote.type === 'slide' && clickedNote.hitPart === 'track'))) {
                    e.stopPropagation();
                    this.modifierClickedGroup = false;
                    this.modifierClickedNote = clickedNote;
                } else if (laneToUse !== null) {
                    this.markerPressed = true;
                    if (!isTouch) {
                        e.stopPropagation();
                    }
                    if (isHoldTool) {
                        const anchorTime = clickPlaceTime;
                        if (this._pendingHoldGesture?.timerId) {
                            clearTimeout(this._pendingHoldGesture.timerId);
                        }
                        const holdGesture = {
                            pointerId: e.pointerId,
                            pointerType: e.pointerType || 'mouse',
                            lane: laneToUse,
                            startTime: anchorTime,
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            lastEvent: e,
                            timerId: null
                        };
                        holdGesture.timerId = setTimeout(() => {
                            if (this._pendingHoldGesture !== holdGesture) return;
                            this._promotePendingHoldToDrag(holdGesture, holdGesture.lastEvent);
                        }, this._longPressMs || 350);
                        this._pendingHoldGesture = holdGesture;
                    } else {
                        this.pendingPlace = {
                            kind: 'note',
                            lane: laneToUse,
                            time: clickPlaceTime,
                            pointerType: e.pointerType || 'mouse',
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            moved: false
                        };
                    }
                }
            } else if (e.button === 2) { // 右鍵
                if (clickedNote !== null) {
                    e.stopPropagation();
                    if (this.onDeleteNote) {
                        const deleteTarget = this._isOnCollapsedCrossTrack(clickedNote)
                            ? this._getCollapsedTrackNotes(clickedNote)
                            : clickedNote;
                        this.onDeleteNote(deleteTarget);
                    }
                } else {
                    e.stopPropagation();
                    if (typeof this.onEmptyContextMenu === 'function') {
                        const clickTime = (this.snappedTime !== null && this.snappedTime !== undefined)
                            ? this.snappedTime
                            : this.yToTime(this.mouseY);
                        this.onEmptyContextMenu({ clientX: e.clientX, clientY: e.clientY, time: clickTime });
                        return;
                    }
                }
            }
        }

        if (!this._isLoopActive()) {
            this._upd();
        }
    }

    _onPointerUp(e) {
        if (e.button === 0) {
            this.markerPressed = false;

            if (this.placingHold) {
                e.stopPropagation();
                this._stopAutoScroll();
                const { lane, startTime, endTime, pointerId } = this.placingHold;
                this.placingHold = null;
                this._lastPointerMoveEvent = null;
                if (pointerId !== undefined && this.canvas.releasePointerCapture) {
                    try { this.canvas.releasePointerCapture(pointerId); } catch (_) { }
                }
                if (this.onPlaceHold) {
                    this.onPlaceHold(lane, startTime, Math.max(0, endTime - startTime));
                }
                this.canvas.style.cursor = this.hoverLane !== null ? 'crosshair' : 'grab';
                if (!this._isLoopActive()) this._upd();
                return;
            }

            if (this._pendingHoldTailConfirm) {
                const tc = this._pendingHoldTailConfirm;
                this._pendingHoldTailConfirm = null;
                if (!tc.moved && this.holdAnchor) {
                    e.stopPropagation();
                    if (typeof this.onCancelTrackScroll === 'function') {
                        this.onCancelTrackScroll(e.pointerId);
                    }
                    const anchor = this.holdAnchor;
                    this.holdAnchor = null;
                    if (this.onPlaceHold) {
                        this.onPlaceHold(anchor.lane, anchor.startTime, Math.max(0, tc.endTime - anchor.startTime));
                    }
                    if (!this._isLoopActive()) this._upd();
                    return;
                }
            }

            if (this._pendingHoldGesture) {
                const hg = this._pendingHoldGesture;
                this._pendingHoldGesture = null;
                if (hg.timerId) clearTimeout(hg.timerId);
                e.stopPropagation();
                if (hg.pointerType === 'touch' && typeof this.onCancelTrackScroll === 'function') {
                    this.onCancelTrackScroll(e.pointerId);
                }
                this.holdAnchor = { lane: hg.lane, startTime: hg.startTime };
                if (!this._isLoopActive()) this._upd();
                return;
            }

            if (this._pendingBoxGroupTap) {
                this._pendingBoxGroupTap = null;
                e.stopPropagation();
                const activeMod = this.settings?.visualSelectedModifier;
                if (this.editMode === 'modifier' && activeMod && activeMod !== 'none' && this.selectedNotes.size > 0 && typeof this.onApplyModifierToGroup === 'function') {
                    this.isGroupMenuOpen = false;
                    this._suppressAutoMenu = false;
                    this.onApplyModifierToGroup(Array.from(this.selectedNotes), activeMod);
                } else {
                    this.isGroupMenuOpen = !this.isGroupMenuOpen;
                    this._suppressAutoMenu = false;
                    this._notifySelectionChange();
                }
                if (!this._isLoopActive()) this._upd();
                return;
            }

            if (this._pendingSelectGesture) {
                const sg = this._pendingSelectGesture;
                this._pendingSelectGesture = null;
                if (sg.timerId) clearTimeout(sg.timerId);
                if (!sg.moved && !sg.ctrlKey && !sg.shiftKey && !this.isSelectingBox) {
                    if (sg.insideGroup) {
                        const activeMod = this.settings?.visualSelectedModifier;
                        if (this.editMode === 'modifier' && activeMod && activeMod !== 'none' && this.selectedNotes.size > 0 && typeof this.onApplyModifierToGroup === 'function') {
                            this.isGroupMenuOpen = false;
                            this._suppressAutoMenu = false;
                            this.onApplyModifierToGroup(Array.from(this.selectedNotes), activeMod);
                            if (!this._isLoopActive()) this._upd();
                            return;
                        }
                        this.isGroupMenuOpen = !this.isGroupMenuOpen;
                    } else {
                        this.selectedNotes.clear();
                        this._boxMenuAnchor = null;
                        this.activeBoxRect = null;
                        this.isGroupMenuOpen = false;
                    }
                    this._suppressAutoMenu = false;
                    this._notifySelectionChange();
                }
            }

            if (this._pendingTrackToggle) {
                const tt = this._pendingTrackToggle;
                this._pendingTrackToggle = null;
                if (!tt.moved && !this.isSelectingBox) {
                    e.stopPropagation();
                    if (typeof this.onCancelTrackScroll === 'function') {
                        this.onCancelTrackScroll(e.pointerId);
                    }
                    if (typeof this.onToggleTouchView === 'function') {
                        this.onToggleTouchView(tt.targetMode);
                    }
                    if (!this._isLoopActive()) this._upd();
                    return;
                }
            }

            if (this.draggingHold) {
                e.stopPropagation();
                this._stopAutoScroll();
                const { note, isSlide, mode, chain, chainRatios, holdTargetsMap, currentDuration, originalDuration, currentDelay, originalDelay, pointerId } = this.draggingHold;
                this.draggingHold = null;
                this._lastPointerMoveEvent = null;
                if (pointerId !== undefined && this.canvas.releasePointerCapture) {
                    try { this.canvas.releasePointerCapture(pointerId); } catch (_) { }
                }
                const isDelayDrag = (mode === 'delay');
                const holdEntries = (!isDelayDrag && !isSlide && holdTargetsMap) ? Array.from(holdTargetsMap.entries()) : null;
                const changed = isDelayDrag
                    ? (Math.abs(currentDelay - originalDelay) > 1e-4)
                    : (holdEntries
                        ? holdEntries.some(([, entry]) => Math.abs(entry.currentDuration - entry.origDuration) > 1e-4)
                        : (Math.abs(currentDuration - originalDuration) > 1e-4));
                if (changed) {
                    const affected = (isSlide && Array.isArray(chain) && chain.length > 0)
                        ? chain
                        : (holdEntries ? holdEntries.map(([h]) => h) : [note]);
                    if (isDelayDrag) {
                        const deltaDelay = currentDelay - originalDelay;
                        for (const s of affected) {
                            s.slideDelay = Math.max(0, (s.slideDelay || 0) + deltaDelay);
                        }
                    } else if (isSlide || note.type === 'slide') {
                        for (const s of affected) {
                            const ratio = chainRatios?.get(s);
                            if (ratio) {
                                s.slideDelay = originalDelay + currentDuration * ratio.startFrac;
                                s.slideDuration = currentDuration * ratio.durFrac;
                            } else {
                                s.slideDuration = currentDuration;
                            }
                        }
                    } else if (holdEntries) {
                        for (const [h, entry] of holdEntries) {
                            h.holdDuration = entry.currentDuration;
                        }
                    } else {
                        note.holdDuration = currentDuration;
                    }
                    const selectedAffected = affected.filter(n => this.selectedNotes.has(n));
                    if (selectedAffected.length > 0) {
                        this.setPendingSelectionRemap(selectedAffected.map(n => ({
                            time: n.time,
                            pos: n.pos,
                            touchPos: n.touchPos || null,
                            type: n.type,
                            hitPart: n.hitPart,
                            slideEnd: n.slideEnd,
                            slideMid: n.slideMid,
                            slideType: n.slideType,
                            chainIndex: n.chainIndex,
                            slideDelay: n.slideDelay
                        })));
                        this._notifySelectionChange();
                    }
                    if (isDelayDrag) {
                        this.onUpdateSlideDelay?.(note, currentDelay);
                    } else if (holdEntries && holdEntries.length > 1) {
                        this.onUpdateHoldDuration?.(holdEntries.map(([h, entry]) => ({ note: h, duration: entry.currentDuration })), currentDuration);
                    } else {
                        this.onUpdateHoldDuration?.(note, currentDuration);
                    }
                }
                if (!this._isLoopActive()) this._upd();
                return;
            }

            if (this.draggingNotes) {
                e.stopPropagation();
                this._stopAutoScroll();
                const dragState = this.draggingNotes;
                this.draggingNotes = null;
                this._lastPointerMoveEvent = null;
                if (dragState.pointerId !== undefined && this.canvas.releasePointerCapture) {
                    try { this.canvas.releasePointerCapture(dragState.pointerId); } catch (_) { }
                }
                if (dragState.active) {
                    const anyChanged = dragState.notes.some(item =>
                        Math.abs(item.targetTime - item.origTime) > 1e-4 || item.targetLane !== item.origLane
                    );
                    this.isGroupMenuOpen = false;
                    this._suppressAutoMenu = false;
                    if (anyChanged && typeof this.onMoveNotes === 'function') {
                        if (!dragState.fromEditPlace || dragState.hadClickedSelected) {
                            const targets = dragState.notes.map(item => {
                                const parsedTargetTouch = this._parseTouchLaneToken(item.targetLane);
                                const laneShift = item.isTouch ? 0 : (item.targetLane - item.origLane);
                                const rotLane = (l) => (l !== undefined && l !== null && !item.isTouch && laneShift !== 0)
                                    ? (((Number(l) - 1 + laneShift) % 8 + 8) % 8 + 1)
                                    : l;
                                return {
                                    time: item.targetTime,
                                    pos: item.isTouch ? (parsedTargetTouch ? parsedTargetTouch.pos : item.note.pos) : item.targetLane,
                                    touchPos: parsedTargetTouch ? parsedTargetTouch.group : (item.note.touchPos || null),
                                    type: item.note.type,
                                    hitPart: item.note.hitPart,
                                    slideEnd: rotLane(item.note.slideEnd),
                                    slideMid: rotLane(item.note.slideMid),
                                    slideType: item.note.slideType,
                                    chainIndex: item.note.chainIndex,
                                    slideDelay: item.note.slideDelay
                                };
                            });
                            this.setPendingSelectionRemap(targets);
                        } else {
                            this._pendingSelectionRemap = null;
                            this.selectedNotes.clear();
                            this._notifySelectionChange();
                        }
                        this.onMoveNotes(dragState.notes.map(item => ({
                            note: item.note,
                            targetLane: item.targetLane,
                            targetTime: item.targetTime
                        })));
                    } else {
                        if (dragState.fromEditPlace && !dragState.hadClickedSelected) {
                            this.selectedNotes.clear();
                        }
                        this._notifySelectionChange();
                    }
                } else if (dragState.fromEditPlace) {
                    if (typeof this.onCancelTrackScroll === 'function') {
                        this.onCancelTrackScroll(e.pointerId);
                    }
                    const activeMod = this.settings?.visualSelectedModifier || 'none';
                    if (dragState.anchorNote && activeMod !== 'none') {
                        this._applyModifierToClickedNote(dragState.anchorNote);
                    } else if (dragState.placeLane !== null) {
                        if (dragState.isHoldTool) {
                            this.holdAnchor = { lane: dragState.placeLane, startTime: dragState.placeTime };
                        } else if (this.onPlaceNote) {
                            this.onPlaceNote(dragState.placeLane, dragState.placeTime);
                        }
                    }
                } else {
                    if (dragState.didGroupToggleClick) {
                        const activeMod = this.settings?.visualSelectedModifier;
                        if (this.editMode === 'modifier' && activeMod && activeMod !== 'none' && this.selectedNotes.size > 0 && typeof this.onApplyModifierToGroup === 'function') {
                            this.isGroupMenuOpen = false;
                            this._suppressAutoMenu = false;
                            this.onApplyModifierToGroup(Array.from(this.selectedNotes), activeMod);
                            this.canvas.style.cursor = 'pointer';
                            if (!this._isLoopActive()) this._upd();
                            return;
                        }
                        this.isGroupMenuOpen = !this.isGroupMenuOpen;
                    } else if (dragState.didNarrowClick && dragState.anchorNote) {
                        this.selectedNotes.clear();
                        for (const u of this._getSelectionUnit(dragState.anchorNote)) {
                            this.selectedNotes.add(u);
                        }
                        this.isGroupMenuOpen = false;
                    }
                    this._suppressAutoMenu = Boolean(dragState.isModClick);
                    this._notifySelectionChange();
                }
                this.canvas.style.cursor = dragState.fromEditPlace
                    ? (this.hoverLane !== null ? 'crosshair' : 'grab')
                    : 'pointer';
                if (!this._isLoopActive()) this._upd();
                return;
            }

            if (this.isSelectingBox) {
                this._stopAutoScroll();
                if (this._boxPointerId !== undefined && this.canvas.releasePointerCapture) {
                    try { this.canvas.releasePointerCapture(this._boxPointerId); } catch (_) { }
                }
                this._boxPointerId = undefined;
                this._lastPointerMoveEvent = null;

                const box = this._getBoxLogicalBounds();
                this.isSelectingBox = false;
                this._boxBaseSelection = null;
                this.activeBoxRect = null;
                this.isGroupMenuOpen = false;
                this._suppressAutoMenu = false;
                if (box && (box.maxX - box.minX) > 8 && (box.maxY - box.minY) > 8 && this.selectedNotes.size > 0) {
                    this._boxMenuAnchor = {
                        minX: box.minX,
                        maxX: box.maxX,
                        minTime: box.minTime ?? 0,
                        maxTime: box.maxTime ?? 0,
                        minY: box.minY,
                        maxY: box.maxY
                    };
                } else {
                    this._boxMenuAnchor = null;
                }
                this._notifySelectionChange();
            }

            if (this.editMode === 'modifier') {
                if (this.modifierClickedGroup && this.selectedNotes.size > 0 && typeof this.onApplyModifierToGroup === 'function') {
                    this.onApplyModifierToGroup(Array.from(this.selectedNotes), this.settings?.visualSelectedModifier || 'none');
                } else if (this.modifierClickedNote) {
                    this._applyModifierToClickedNote(this.modifierClickedNote);
                }
                this.modifierClickedGroup = false;
                this.modifierClickedNote = null;
                if (!this._isLoopActive()) {
                    this._upd();
                }
                return;
            }

            if (this.editMode === 'edit' && (this.modifierClickedGroup || this.modifierClickedNote)) {
                if (this.modifierClickedGroup && this.selectedNotes.size > 0 && typeof this.onApplyModifierToGroup === 'function') {
                    this.onApplyModifierToGroup(Array.from(this.selectedNotes), this.settings?.visualSelectedModifier || 'none');
                } else if (this.modifierClickedNote) {
                    this._applyModifierToClickedNote(this.modifierClickedNote);
                }
                this.modifierClickedGroup = false;
                this.modifierClickedNote = null;
                if (!this._isLoopActive()) {
                    this._upd();
                }
                return;
            }

            if (this.pendingPlace) {
                const pp = this.pendingPlace;
                this.pendingPlace = null;
                if (!pp.moved) {
                    if (pp.pointerType === 'touch' && typeof this.onCancelTrackScroll === 'function') {
                        this.onCancelTrackScroll(e.pointerId);
                    }
                    if (pp.kind === 'tag') {
                        if (this.onPlaceTag) {
                            this.onPlaceTag(pp.tagType, pp.time);
                        }
                    } else if (this.onPlaceNote) {
                        this.onPlaceNote(pp.lane, pp.time);
                    }
                }
            }
        }

        if (!this._isLoopActive()) {
            this._upd();
        }
    }

    _onPointerLeave(e) {
        this.markerPressed = false;
        this._lastPointerClientPos = null;
        this._cancelPendingSelectGesture();
        if (this._pendingHoldGesture?.timerId) {
            clearTimeout(this._pendingHoldGesture.timerId);
        }
        this._pendingHoldGesture = null;
        if (!this.draggingHold && !this.draggingNotes && !this.placingHold && !this.isSelectingBox) {
            this.hoverLane = null;
            this.isSelectingBox = false;
            this.canvas.style.cursor = (this.editMode === 'boxSelect') ? 'crosshair' : ((this.editMode === 'eraser' || this.editMode === 'modifier') ? 'default' : 'grab');
            if (!this._isLoopActive()) {
                this._upd();
            }
        }
    }

    _onPointerCancel(e) {
        this._stopAutoScroll();
        this._cancelPendingSelectGesture();
        if (this._pendingHoldGesture?.timerId) {
            clearTimeout(this._pendingHoldGesture.timerId);
        }
        this._pendingHoldGesture = null;
        this._pendingHoldTailConfirm = null;
        this._pendingTrackToggle = null;
        this.pendingPlace = null;
        this.modifierClickedGroup = false;
        this.modifierClickedNote = null;
        if (this.placingHold) {
            const { pointerId } = this.placingHold;
            this.placingHold = null;
            this._lastPointerMoveEvent = null;
            if (pointerId !== undefined && this.canvas.releasePointerCapture) {
                try { this.canvas.releasePointerCapture(pointerId); } catch (_) { }
            }
        }
        if (this.draggingHold) {
            const { pointerId } = this.draggingHold;
            this.draggingHold = null;
            this._lastPointerMoveEvent = null;
            if (pointerId !== undefined && this.canvas.releasePointerCapture) {
                try { this.canvas.releasePointerCapture(pointerId); } catch (_) { }
            }
        }
        if (this.draggingNotes) {
            const { pointerId } = this.draggingNotes;
            this.draggingNotes = null;
            this._lastPointerMoveEvent = null;
            if (pointerId !== undefined && this.canvas.releasePointerCapture) {
                try { this.canvas.releasePointerCapture(pointerId); } catch (_) { }
            }
        }
        if (this.isSelectingBox) {
            this.isSelectingBox = false;
            this._boxBaseSelection = null;
            if (this._boxPointerId !== undefined && this.canvas.releasePointerCapture) {
                try { this.canvas.releasePointerCapture(this._boxPointerId); } catch (_) { }
            }
            this._boxPointerId = undefined;
            this._lastPointerMoveEvent = null;
        }
        this._onPointerLeave(e);
    }

    _hitTestButtonLaneClosest(mouseX) {
        const orderedLanes = this._getOrderedLanes();
        let best = orderedLanes[0];
        let minDiff = Infinity;
        for (const laneNum of orderedLanes) {
            const diff = Math.abs(mouseX - this._getButtonSlotX(laneNum));
            if (diff < minDiff) {
                minDiff = diff;
                best = laneNum;
            }
        }
        return best;
    }

    _hitTestTouchSensorLaneClosest(mouseX) {
        const orderedLanes = this._getOrderedLanes();
        let best = orderedLanes[0];
        let minDiff = Infinity;
        for (const sensorNum of orderedLanes) {
            const diff = Math.abs(mouseX - this._getTouchSensorSlotX(sensorNum));
            if (diff < minDiff) {
                minDiff = diff;
                best = sensorNum;
            }
        }
        return best;
    }

    _beginDraggingNotes(e, anchorNote, didNarrowClick = false, didGroupToggleClick = false, options = null) {
        const fromEditPlace = Boolean(options?.fromEditPlace);
        if (!anchorNote || (!fromEditPlace && this.selectedNotes.size === 0)) return;
        const hadClickedSelected = this.selectedNotes.has(anchorNote);
        const dragList = (fromEditPlace && !hadClickedSelected)
            ? this._getSelectionUnit(anchorNote)
            : Array.from(this.selectedNotes);
        const isTouchLayer = (this.layerMode === 'touch');
        const anchorIsTouch = this._isTouchNote(anchorNote);
        const isSpanGrab = (anchorNote.hitPart === 'body' || anchorNote.hitPart === 'track');
        const pointerGrabTime = (this.snappedTime !== null && this.snappedTime !== undefined)
            ? this.snappedTime
            : Math.max(0, this.yToTime(this.mouseY));
        const anchorGrabTime = (isSpanGrab && Number.isFinite(pointerGrabTime))
            ? pointerGrabTime
            : anchorNote.time;
        const anchorOrigLane = anchorIsTouch
            ? ((isTouchLayer && anchorNote.touchPos && anchorNote.touchPos !== 'C')
                ? `TOUCH:${anchorNote.touchPos}:${anchorNote.pos || 1}`
                : 'T')
            : anchorNote.pos;
        this.draggingNotes = {
            anchorNote,
            anchorTime: anchorNote.time,
            anchorBeatPos: this.timeToBeatPos(anchorGrabTime),
            anchorIsTouch,
            anchorTouchPos: anchorNote.touchPos || null,
            anchorPosNum: anchorNote.pos || 1,
            anchorLane: anchorOrigLane,
            isTouchLayer,
            fromEditPlace,
            hadClickedSelected,
            placeLane: options?.placeLane ?? null,
            placeTime: options?.placeTime ?? anchorNote.time,
            isHoldTool: Boolean(options?.isHoldTool),
            startClientX: e.clientX,
            startClientY: e.clientY,
            active: false,
            didNarrowClick,
            didGroupToggleClick,
            isModClick: Boolean(e.ctrlKey || e.shiftKey),
            pointerId: e.pointerId,
            notes: dragList.map(n => {
                const isTouch = this._isTouchNote(n);
                const origLane = isTouch
                    ? ((isTouchLayer && n.touchPos && n.touchPos !== 'C')
                        ? `TOUCH:${n.touchPos}:${n.pos || 1}`
                        : 'T')
                    : n.pos;
                return {
                    note: n,
                    isTouch,
                    origTouchPos: n.touchPos || null,
                    origPosNum: n.pos || 1,
                    origTime: n.time,
                    origBeatPos: this.timeToBeatPos(n.time),
                    origLane,
                    targetTime: n.time,
                    targetLane: origLane
                };
            })
        };
        this._lastPointerMoveEvent = e;
        if (this.canvas.setPointerCapture && e.pointerId !== undefined) {
            try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { }
        }
    }

    _updateDraggingNotes(e) {
        if (!this.draggingNotes) return;
        if (e) {
            this._updMousePos(e);
            if (!this.draggingNotes.active) {
                const dist = Math.hypot(e.clientX - this.draggingNotes.startClientX, e.clientY - this.draggingNotes.startClientY);
                if (dist < 4) return;
                this.draggingNotes.active = true;
                this.markerPressed = false;
                if (this.draggingNotes.fromEditPlace && !this.draggingNotes.hadClickedSelected) {
                    this.selectedNotes.clear();
                    for (const item of this.draggingNotes.notes) {
                        this.selectedNotes.add(item.note);
                    }
                }
                this.activeBoxRect = null;
                this.isGroupMenuOpen = false;
                this._notifySelectionChange();
                this._boxMenuAnchor = null;
                if (typeof this.onSelectionChange === 'function') {
                    this.onSelectionChange(new Set());
                }
            }
        }
        if (!this.draggingNotes.active) return;

        const targetAnchorTime = (this.snappedTime !== null && this.snappedTime !== undefined)
            ? this.snappedTime
            : Math.max(0, this.yToTime(this.mouseY));
        const targetAnchorBp = this.timeToBeatPos(targetAnchorTime);
        const deltaBp = targetAnchorBp - this.draggingNotes.anchorBeatPos;

        const orderedLanes = this._getOrderedLanes();
        let clampedButtonColDelta = 0;
        let clampedSensorColDelta = 0;
        if (this.draggingNotes.isTouchLayer) {
            if (this.draggingNotes.anchorIsTouch && this.draggingNotes.anchorTouchPos && this.draggingNotes.anchorTouchPos !== 'C') {
                const anchorCol = orderedLanes.indexOf(this.draggingNotes.anchorPosNum);
                const targetCol = orderedLanes.indexOf(this._hitTestTouchSensorLaneClosest(this.mouseX));
                const rawDelta = (anchorCol !== -1 && targetCol !== -1) ? (targetCol - anchorCol) : 0;
                let minDelta = -7;
                let maxDelta = 7;
                for (const item of this.draggingNotes.notes) {
                    if (!item.isTouch || !item.origTouchPos || item.origTouchPos === 'C') continue;
                    const itemCol = orderedLanes.indexOf(item.origPosNum);
                    if (itemCol === -1) continue;
                    minDelta = Math.max(minDelta, 0 - itemCol);
                    maxDelta = Math.min(maxDelta, 7 - itemCol);
                }
                clampedSensorColDelta = Math.max(minDelta, Math.min(maxDelta, rawDelta));
            }
        } else if (this.draggingNotes.anchorLane !== 'T') {
            const anchorCol = orderedLanes.indexOf(this.draggingNotes.anchorLane);
            const targetCol = orderedLanes.indexOf(this._hitTestButtonLaneClosest(this.mouseX));
            const rawDelta = (anchorCol !== -1 && targetCol !== -1) ? (targetCol - anchorCol) : 0;
            let minDelta = -7;
            let maxDelta = 7;
            for (const item of this.draggingNotes.notes) {
                if (item.isTouch) continue;
                const itemCol = orderedLanes.indexOf(item.origLane);
                if (itemCol === -1) continue;
                minDelta = Math.max(minDelta, 0 - itemCol);
                maxDelta = Math.min(maxDelta, 7 - itemCol);
            }
            clampedButtonColDelta = Math.max(minDelta, Math.min(maxDelta, rawDelta));
        }

        for (const item of this.draggingNotes.notes) {
            if (this.draggingNotes.isTouchLayer) {
                if (item.isTouch && item.origTouchPos && item.origTouchPos !== 'C') {
                    const origCol = orderedLanes.indexOf(item.origPosNum);
                    const nextPos = (origCol !== -1) ? orderedLanes[origCol + clampedSensorColDelta] : item.origPosNum;
                    item.targetLane = `TOUCH:${item.origTouchPos}:${nextPos}`;
                } else {
                    item.targetLane = item.origLane;
                }
            } else {
                if (item.isTouch) {
                    item.targetLane = 'T';
                } else {
                    const origCol = orderedLanes.indexOf(item.origLane);
                    item.targetLane = (origCol !== -1) ? orderedLanes[origCol + clampedButtonColDelta] : item.origLane;
                }
            }
            const rawT = Math.max(0, this.beatPosToTime(item.origBeatPos + deltaBp));
            item.targetTime = (typeof this.quantizeTime === 'function') ? (this.quantizeTime(rawT) ?? rawT) : rawT;
        }

        this.canvas.style.cursor = 'grabbing';
        if (!this._isLoopActive()) this._upd();
    }

    _getMinResizeEndTime(note) {
        const { startTime } = this._getNoteSpanTimes(note);
        const currentBpm = this._getCurrentBpmAt(note.time);
        const gridDiv = parseInt(this.settings?.gridDivision, 10) || 4;
        const tickPeriod = (240 / currentBpm) / gridDiv;

        // 計算離起點最近的第一個吸附點作為最小值下限
        let minEndTime = startTime + tickPeriod;
        if (typeof this.quantizeTime === 'function') {
            const candidate = this.quantizeTime(startTime + tickPeriod * 0.6);
            if (candidate !== null && candidate > startTime + 1e-4) {
                minEndTime = candidate;
            }
        }
        return {
            startTime,
            minEndTime: Math.max(minEndTime, startTime + 0.001)
        };
    }

    _updateDraggingHoldDuration(e) {
        if (!this.draggingHold) return;
        if (e) {
            this._updMousePos(e);
        }
        const note = this.draggingHold.note;
        const mouseTime = (this.snappedTime !== null && this.snappedTime !== undefined)
            ? this.snappedTime
            : this.yToTime(this.mouseY);

        if (this.draggingHold.mode === 'delay') {
            this.draggingHold.currentDelay = Math.max(0, mouseTime - note.time);
        } else {
            const { startTime, minEndTime: safeMinEndTime } = this._getMinResizeEndTime(note);
            const targetEndTime = Math.max(safeMinEndTime, mouseTime);
            const newDuration = Math.max(safeMinEndTime - startTime, targetEndTime - startTime);
            const deltaDuration = newDuration - this.draggingHold.originalDuration;
            this.draggingHold.currentDuration = newDuration;
            if (this.draggingHold.holdTargetsMap) {
                for (const [h, entry] of this.draggingHold.holdTargetsMap.entries()) {
                    entry.currentDuration = (h === note)
                        ? newDuration
                        : Math.max(entry.minDuration, entry.origDuration + deltaDuration);
                }
            }
        }
        this.canvas.style.cursor = 'ns-resize';
        if (!this._isLoopActive()) this._upd();
    }

    _updateDraggingBox(e) {
        if (!this.isSelectingBox) return;
        if (e) {
            this._updMousePos(e);
        }
        this.selectionEnd = {
            x: this.mouseX,
            y: this.mouseY,
            time: Math.max(0, this.yToTime(this.mouseY))
        };
        this._updateBoxSelection();
        if (!this._isLoopActive()) this._upd();
    }

    _updatePlacingHold(e) {
        if (!this.placingHold) return;
        if (e) {
            this._updMousePos(e);
        }
        const rawEnd = (this.snappedTime !== null && this.snappedTime !== undefined)
            ? this.snappedTime
            : this.yToTime(this.mouseY);
        if (Number.isFinite(rawEnd)) {
            this.placingHold.endTime = Math.max(this.placingHold.startTime, rawEnd);
        }
        if (this.canvas) this.canvas.style.cursor = 'ns-resize';
        if (!this._isLoopActive()) this._upd();
    }

    _checkAutoScroll(e) {
        const isMovingNotes = Boolean(this.draggingNotes && this.draggingNotes.active);
        const isBoxSelecting = Boolean(this.isSelectingBox);
        const isPlacingHold = Boolean(this.placingHold);
        if ((!this.draggingHold && !isPlacingHold && !isMovingNotes && !isBoxSelecting) || !this.onScrollTime) {
            this._stopAutoScroll();
            return;
        }
        const rect = this.canvas.getBoundingClientRect();
        const topEdge = rect.top + 45;
        const bottomEdge = rect.bottom - 45;

        let speed = 0;
        if (e.clientY < topEdge) {
            // 向上拖曳超出或靠近頂端：時間往前推進 (未來方向，deltaSec > 0)
            const dist = topEdge - e.clientY;
            const pxPerSec = Math.min(800, dist * 8 + 40);
            const curBpm = this._getCurrentBpmAt(this.globalTime);
            speed = (pxPerSec / (this.zoom || 100)) * (120 / curBpm);
        } else if (e.clientY > bottomEdge) {
            // 向下拖曳超出或靠近底端：時間往回倒退 (過去方向，deltaSec < 0)
            let stopReverse = false;
            if (this._pendingTrackToggle) {
                const tt = this._pendingTrackToggle;
                this._pendingTrackToggle = null;
                if (!tt.moved && !this.isSelectingBox) {
                    e.stopPropagation();
                    if (tt.pointerType === 'touch' && typeof this.onCancelTrackScroll === 'function') {
                        this.onCancelTrackScroll(e.pointerId);
                    }
                    if (typeof this.onToggleTouchView === 'function') {
                        this.onToggleTouchView(tt.targetMode);
                    }
                    if (!this._isLoopActive()) this._upd();
                    return;
                }
            }

            if (this.draggingHold) {
                const mouseTime = this.yToTime(this.mouseY);
                if (this.draggingHold.mode === 'delay') {
                    if (this.draggingHold.currentDelay <= 1e-4 && mouseTime <= this.draggingHold.note.time) {
                        stopReverse = true;
                    }
                } else {
                    const { startTime, minEndTime: safeMinEndTime } = this._getMinResizeEndTime(this.draggingHold.note);
                    if (this.draggingHold.currentDuration <= (safeMinEndTime - startTime) + 1e-4 && mouseTime <= safeMinEndTime) {
                        stopReverse = true;
                    }
                }
            } else if (this.placingHold) {
                const mouseTime = this.yToTime(this.mouseY);
                if (this.placingHold.endTime <= this.placingHold.startTime + 1e-4 && mouseTime <= this.placingHold.startTime) {
                    stopReverse = true;
                }
            }
            if (!stopReverse && this.globalTime > 0) {
                const dist = e.clientY - bottomEdge;
                const pxPerSec = Math.min(800, dist * 8 + 40);
                const curBpm = this._getCurrentBpmAt(this.globalTime);
                speed = -(pxPerSec / (this.zoom || 100)) * (120 / curBpm);
            }
        }

        if (speed !== 0) {
            this._autoScrollSpeed = speed;
            if (!this._autoScrollTimer) {
                this._startAutoScroll();
            }
        } else {
            this._stopAutoScroll();
        }
    }

    _startAutoScroll() {
        if (this._autoScrollTimer) return;
        let lastTime = performance.now();
        const step = (now) => {
            const isMovingNotes = Boolean(this.draggingNotes && this.draggingNotes.active);
            const isBoxSelecting = Boolean(this.isSelectingBox);
            const isPlacingHold = Boolean(this.placingHold);
            if ((!this.draggingHold && !isPlacingHold && !isMovingNotes && !isBoxSelecting) || !this._autoScrollSpeed) {
                this._stopAutoScroll();
                return;
            }
            const dt = (now - lastTime) / 1000;
            lastTime = now;
            const deltaSec = this._autoScrollSpeed * Math.min(0.1, dt);
            if (this.onScrollTime) {
                this.onScrollTime(deltaSec);
            }
            if (this.draggingHold && this._lastPointerMoveEvent) {
                this._updateDraggingHoldDuration(this._lastPointerMoveEvent);
                this._checkAutoScroll(this._lastPointerMoveEvent);
            } else if (isPlacingHold && this._lastPointerMoveEvent) {
                this._updatePlacingHold(this._lastPointerMoveEvent);
                this._checkAutoScroll(this._lastPointerMoveEvent);
            } else if (isMovingNotes && this._lastPointerMoveEvent) {
                this._updateDraggingNotes(this._lastPointerMoveEvent);
                this._checkAutoScroll(this._lastPointerMoveEvent);
            } else if (isBoxSelecting && this._lastPointerMoveEvent) {
                this._updateDraggingBox(this._lastPointerMoveEvent);
                this._checkAutoScroll(this._lastPointerMoveEvent);
            }
            this._autoScrollTimer = requestAnimationFrame(step);
        };
        this._autoScrollTimer = requestAnimationFrame(step);
    }

    _stopAutoScroll() {
        if (this._autoScrollTimer) {
            cancelAnimationFrame(this._autoScrollTimer);
            this._autoScrollTimer = null;
        }
        this._autoScrollSpeed = 0;
    }

    _onPointerMove(e) {
        this._updMousePos(e);
        this._lastPointerMoveEvent = e;

        if (this.placingHold) {
            e.stopPropagation();
            this._updatePlacingHold(e);
            this._checkAutoScroll(e);
            return;
        }

        if (this.draggingHold) {
            e.stopPropagation();
            this._updateDraggingHoldDuration(e);
            this._checkAutoScroll(e);
            return;
        }

        if (this.draggingNotes) {
            e.stopPropagation();
            this._updateDraggingNotes(e);
            if (this.draggingNotes.active) {
                this._checkAutoScroll(e);
            }
            return;
        }

        if ((this.editMode === 'select' || this.editMode === 'boxSelect') && this.isSelectingBox) {
            e.stopPropagation();
            this._updateDraggingBox(e);
            this._checkAutoScroll(e);
            return;
        }

        if (this._pendingHoldGesture) {
            const g = this._pendingHoldGesture;
            g.lastEvent = e;
            const dist = Math.hypot(e.clientX - g.startClientX, e.clientY - g.startClientY);
            if (dist > 6) {
                if (g.pointerType === 'touch') {
                    if (g.timerId) clearTimeout(g.timerId);
                    this._pendingHoldGesture = null;
                    this.markerPressed = false;
                } else {
                    e.stopPropagation();
                    this._promotePendingHoldToDrag(g, e);
                    this._checkAutoScroll(e);
                    return;
                }
            }
        }

        if (this._pendingHoldTailConfirm && !this._pendingHoldTailConfirm.moved) {
            const dist = Math.hypot(
                e.clientX - this._pendingHoldTailConfirm.startClientX,
                e.clientY - this._pendingHoldTailConfirm.startClientY
            );
            if (dist > 6) {
                this._pendingHoldTailConfirm.moved = true;
                this.markerPressed = false;
            }
        }

        if (this.pendingPlace && !this.pendingPlace.moved) {
            const dist = Math.hypot(e.clientX - this.pendingPlace.startClientX, e.clientY - this.pendingPlace.startClientY);
            if (dist > 6) {
                this.pendingPlace.moved = true;
                this.markerPressed = false;
            }
        }

        if (this._pendingBoxGroupTap) {
            const tap = this._pendingBoxGroupTap;
            const dist = Math.hypot(e.clientX - tap.startClientX, e.clientY - tap.startClientY);
            if (dist > 6) {
                this._pendingBoxGroupTap = null;
                this.selectedNotes.clear();
                this.activeBoxRect = null;
                this._boxMenuAnchor = null;
                this.isGroupMenuOpen = false;
                this._suppressAutoMenu = false;
                this._notifySelectionChange();
                this._startBoxSelection(tap.startMouseX, tap.startMouseY, tap.pointerId, false, e);
                return;
            }
        }

        if (this._pendingTrackToggle && !this._pendingTrackToggle.moved) {
            const dist = Math.hypot(e.clientX - this._pendingTrackToggle.startClientX, e.clientY - this._pendingTrackToggle.startClientY);
            if (dist > 6) {
                this._pendingTrackToggle.moved = true;
            }
        }

        if (this._pendingSelectGesture) {
            const sg = this._pendingSelectGesture;
            sg.lastEvent = e;
            if (!sg.moved && Math.hypot(e.clientX - sg.startClientX, e.clientY - sg.startClientY) > 6) {
                sg.moved = true;
                if (sg.timerId) {
                    clearTimeout(sg.timerId);
                    sg.timerId = null;
                }
            }
        }

        this.hoverLane = this._hitTestLane(this.mouseX);

        if (this.layerMode === 'bpm') {
            const hoveredTag = this._hitTestTag(this.mouseX, this.mouseY);
            if (this.editMode === 'eraser') {
                this.canvas.style.cursor = hoveredTag !== null ? 'pointer' : 'not-allowed';
            } else if (this.editMode === 'select') {
                this.canvas.style.cursor = hoveredTag !== null ? 'pointer' : 'grab';
            } else {
                this.canvas.style.cursor = 'crosshair';
            }
        } else {
            const hoveredNote = this._hitTestNote(this.mouseX, this.mouseY);
            if (hoveredNote && (
                ((hoveredNote.type === 'hold' || hoveredNote.type === 'slide' || (hoveredNote.type === 'touch' && hoveredNote.holdDuration !== undefined && hoveredNote.holdDuration !== null)) && hoveredNote.hitPart === 'tail') ||
                (hoveredNote.type === 'slide' && hoveredNote.hitPart === 'delay')
            )) {
                this.canvas.style.cursor = 'ns-resize';
                if (!this._isLoopActive()) this._upd();
                return;
            }

            const hoverToggle = this._hitTestTrackToggle(this.mouseX, this.mouseY);
            const selectedType = this.settings?.visualSelectedNoteType;
            const isTouchTool = (selectedType === 'touch' || selectedType === 'touchhold');
            const isTrackToggleHover = Boolean(
                hoverToggle && (
                    hoverToggle.isHeader ||
                    (hoveredNote === null && (
                        this.editMode === 'select' ||
                        this.editMode === 'boxSelect' ||
                        (this.editMode === 'edit' && (hoverToggle.targetMode === 'note' || !isTouchTool))
                    ))
                )
            );
            if (isTrackToggleHover) {
                this.hoverLane = null;
            }

            if (isTrackToggleHover) {
                this.canvas.style.cursor = 'pointer';
            } else if (this.editMode === 'boxSelect') {
                this.canvas.style.cursor = hoveredNote !== null
                    ? (this.selectedNotes.has(hoveredNote) ? 'move' : 'pointer')
                    : (this._hitTestSelectionGroup(this.mouseX, this.mouseY) ? 'pointer' : 'crosshair');
            } else if (this.editMode === 'select') {
                this.canvas.style.cursor = hoveredNote !== null
                    ? 'move'
                    : (this._hitTestSelectionGroup(this.mouseX, this.mouseY) ? 'pointer' : 'grab');
            } else if (this.editMode === 'eraser') {
                this.canvas.style.cursor = hoveredNote !== null ? 'pointer' : 'not-allowed';
            } else if (this.editMode === 'modifier') {
                this.canvas.style.cursor = (hoveredNote !== null || (this.hasMultiGroupSelection() && this._hitTestSelectionGroup(this.mouseX, this.mouseY))) ? 'pointer' : 'default';
            } else {
                const activeMod = this.settings?.visualSelectedModifier || 'none';
                const insideSelectedGroup = this.hasMultiGroupSelection() && this._hitTestSelectionGroup(this.mouseX, this.mouseY);
                const isDraggableHover = Boolean(hoveredNote && !(hoveredNote.type === 'slide' && hoveredNote.hitPart === 'track'));
                if (insideSelectedGroup) {
                    this.canvas.style.cursor = 'pointer';
                } else if (isDraggableHover) {
                    this.canvas.style.cursor = 'move';
                } else if (hoveredNote && (activeMod !== 'none' || (selectedType === 'slide' && hoveredNote.type === 'slide' && hoveredNote.hitPart === 'track'))) {
                    this.canvas.style.cursor = 'pointer';
                } else if (this.hoverLane !== null) {
                    this.canvas.style.cursor = 'crosshair';
                } else {
                    this.canvas.style.cursor = 'grab';
                }
            }
        }

        if (!this._isLoopActive()) {
            this._upd();
        }
    }

    /**
     * 輔助方法：檢查 main_4.js 的渲染循環是否正在執行
     */
    _isLoopActive() {
        // 檢查播放按鈕狀態
        const playButton = document.querySelector('[data-buttonAction="play/pause"]');
        const isPlaying = playButton && playButton.dataset.playing === 'true';

        // 檢查是否開啟了暫停時持續渲染 (假設此變數在 window 或 settings 中)
        const isKeepRendering = window.keepRenderingWhilePause || false;

        return isPlaying || isKeepRendering;
    }
}

const STAR_GEOMETRY = [];
for (let i = 0; i < 10; i++) {
    const angle = (i * Math.PI) / 5 - Math.PI / 2;
    const rRatio = (i % 2 === 0) ? 1.0 : 0.4;
    STAR_GEOMETRY.push({
        cos: Math.cos(angle) * rRatio,
        sin: Math.sin(angle) * rRatio
    });
}

const HEXAGON_GEOMETRY = [];
for (let i = 0; i < 6; i++) {
    const angle = i * (Math.PI / 3);
    HEXAGON_GEOMETRY.push({
        cos: Math.cos(angle),
        sin: Math.sin(angle),
        isRightSide: !(i < 5 && i > 1)
    });
}

export class SimaiPreviewRenderer {
    constructor(canvas, settings) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.settings = settings;
        this.globalTime = 0;

        this.zoom = 200;

        this.noteBaseSize = 0.1;

        this.color = {
            tap: '#EE5393',
            star: '#00B9F7',
            double: '#FFDF00',
            break: '#FF640D',
            slide: '#00FBFC',
            mine: '#737373',
        };
        this.RENDER_LIMET = 1000;

        this.tb1 = 4;
        this.tb2 = 4;
        this.selectionRange = null;

        this._slideDash = [0, 0];
        this._slideBatch = [[], [], [], []];
        this._tapBatch = [[], [], [], []];
        this._starBatch = [[], [], [], []];
        this._holdBatch = [[], [], [], []];
        this._coloredSlides = [];
        this._coloredTaps = [];
        this._coloredStars = [];
        this._coloredHolds = [];
        this._previewDedupSet = new Set();
        this._hanabiPreviewCanvas = null;
        this._noteTiles = new Map();
        this._noteTileParams = null;
        this._noteIdxRef = null;
        this._noteIdxLen = -1;
        this._noteIndex = null;
        this._tileBuckets = { slide: [], tapnhold: [], touch: [] };
    }

    invalidateNoteTiles() {
        this._noteTiles?.clear();
        this._noteTileParams = null;
    }

    invalidateCaches() {
        this.invalidateNoteTiles();
        this._waveformTiles?.clear();
        this._waveformTileParams = null;
        this._hanabiPreviewCanvas = null;
    }

    canUseNoteTiles(allNotes) {
        if (!Array.isArray(allNotes)) return false;
        const hasCanvasFactory = typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined' || typeof this._createCanvas === 'function';
        if (!hasCanvasFactory) return false;
        if (renderOverlayRegistry.hasOverlays('preview', 'beforeNotes')) return false;
        return true;
    }

    _ensurePreviewNoteIndex(allNotes) {
        const len = allNotes ? allNotes.length : 0;
        if (this._noteIdxRef === allNotes && this._noteIdxLen === len && this._noteIndex) {
            return this._noteIndex;
        }
        const times = new Float64Array(len);
        const spans = new Float32Array(len);
        const longIndices = [];
        let isSorted = true;
        for (let i = 0; i < len; i++) {
            const n = allNotes[i];
            const t = n.time;
            times[i] = t;
            if (i > 0 && t < times[i - 1]) isSorted = false;
            const span = (n.holdDuration ?? 0) + (n.slideDuration ?? 0) + (n.slideDelay ?? 0);
            spans[i] = span;
            if (span > 2.0) {
                longIndices.push(i);
            }
        }
        this._noteIdxRef = allNotes;
        this._noteIdxLen = len;
        this._noteIndex = { times, spans, longIndices, isSorted };
        return this._noteIndex;
    }

    _drawNoteTiles(allNotes, tags) {
        const w = this.w;
        const h = this.h;
        const hw = this.hw;
        const zoom = this.zoom || 1;
        const gt = this.globalTime;
        if (w <= 0 || h <= 0 || zoom <= 0) return false;

        const index = this._ensurePreviewNoteIndex(allNotes);
        if (!index.isSorted) return false;

        const rawChunkSec = zoom * 2 <= 1024 ? 2 : Math.max(0.5, Math.floor((1024 / zoom) * 4) / 4);
        const tileW = Math.max(64, Math.round(rawChunkSec * zoom));
        const chunkSec = tileW / zoom;

        const isLightTheme = typeof document !== 'undefined' && document.documentElement?.dataset?.theme === 'light';
        const splitOpacity = clamp(this.settings?.previewTagOpacity ?? 1, 0, 1);
        const bpmOpacity = clamp(this.settings?.previewBpmLineOpacity ?? 1, 0, 1);
        const settingsNoteSize = this.settings?.noteBaseSize ?? 11;
        const tp = this._noteTileParams;
        const cacheInvalid = !tp ||
            tp.allNotes !== allNotes ||
            tp.notesLen !== allNotes.length ||
            tp.tags !== tags ||
            tp.tagsLen !== (tags ? tags.length : 0) ||
            tp.h !== h ||
            tp.zoom !== zoom ||
            tp.tileW !== tileW ||
            tp.tb1 !== this.tb1 ||
            tp.tb2 !== this.tb2 ||
            tp.noteBaseSize !== this.noteBaseSize ||
            tp.settingsNoteSize !== settingsNoteSize ||
            tp.splitOpacity !== splitOpacity ||
            tp.bpmOpacity !== bpmOpacity ||
            tp.isLightTheme !== isLightTheme;

        if (cacheInvalid) {
            this._noteTiles.clear();
            this._noteTileParams = {
                allNotes,
                notesLen: allNotes.length,
                tags,
                tagsLen: tags ? tags.length : 0,
                h,
                zoom,
                tileW,
                tb1: this.tb1,
                tb2: this.tb2,
                noteBaseSize: this.noteBaseSize,
                settingsNoteSize,
                splitOpacity,
                bpmOpacity,
                isLightTheme,
            };
        }

        const leftTime = gt - hw / zoom;
        const rightTime = gt + hw / zoom;
        const startChunk = Math.floor(leftTime / chunkSec);
        const endChunk = Math.floor(rightTime / chunkSec);
        const baseTileX = hw + (startChunk * chunkSec - gt) * zoom;
        const mainCtx = this.ctx;
        const { times, spans, longIndices } = index;
        const noteLen = allNotes.length;
        const padSec = Math.max(0.25, (this.noteBaseSize * h * 5) / zoom);

        const lowerBound = (arr, target) => {
            let lo = 0, hi = arr.length;
            while (lo < hi) {
                const mid = (lo + hi) >>> 1;
                if (arr[mid] < target) lo = mid + 1;
                else hi = mid;
            }
            return lo;
        };
        const upperBound = (arr, target) => {
            let lo = 0, hi = arr.length;
            while (lo < hi) {
                const mid = (lo + hi) >>> 1;
                if (arr[mid] <= target) lo = mid + 1;
                else hi = mid;
            }
            return lo;
        };

        for (let cIdx = startChunk; cIdx <= endChunk; cIdx++) {
            let tile = this._noteTiles.get(cIdx);
            if (tile !== undefined) {
                // LRU refresh
                this._noteTiles.delete(cIdx);
                this._noteTiles.set(cIdx, tile);
            } else {
                const tileCanvas = createWorkCanvas(tileW, h, this._createCanvas);
                const tctx = tileCanvas ? tileCanvas.getContext('2d') : null;
                if (!tileCanvas || !tctx) return false;

                const chunkStart = cIdx * chunkSec;
                const chunkEnd = chunkStart + chunkSec;
                const qMin = chunkStart - padSec;
                const qMax = chunkEnd + padSec;

                const tb = this._tileBuckets;
                tb.slide.length = 0;
                tb.tapnhold.length = 0;
                tb.touch.length = 0;

                if (noteLen > 0) {
                    const lo = lowerBound(times, qMin - 2.0);
                    const hi = upperBound(times, qMax);
                    // 補充早於 lo 開始但橫跨進入此分塊的長時長 Hold / Slide
                    for (let li = 0; li < longIndices.length; li++) {
                        const idx = longIndices[li];
                        if (idx >= lo) break;
                        if (times[idx] + spans[idx] < qMin) continue;
                        const n = allNotes[idx];
                        const nt = n.type;
                        if (nt === 'slide') tb.slide.push(n);
                        else if (nt === 'hold' || nt === 'tap') tb.tapnhold.push(n);
                        else if (nt === 'touch') tb.touch.push(n);
                    }
                    // 由後往前推入分塊桶（維持與主邏輯相同的繪製順序）
                    for (let i = hi - 1; i >= lo; i--) {
                        if (times[i] + spans[i] < qMin) continue;
                        const n = allNotes[i];
                        const nt = n.type;
                        if (nt === 'slide') tb.slide.push(n);
                        else if (nt === 'hold' || nt === 'tap') tb.tapnhold.push(n);
                        else if (nt === 'touch') tb.touch.push(n);
                    }
                }

                const savedCtx = this.ctx;
                const savedW = this.w;
                const savedH = this.h;
                const savedHw = this.hw;
                const savedHh = this.hh;
                const savedGt = this.globalTime;

                try {
                    tctx.lineJoin = 'bevel';
                    this.ctx = tctx;
                    this.w = tileW;
                    this.h = h;
                    this.hw = tileW * 0.5;
                    this.hh = h * 0.5;
                    this.globalTime = chunkStart + chunkSec * 0.5;

                    this.drawTagsBatched(tags);
                    this.drawSlidesBatched(tb.slide);
                    this.drawTapHoldBatched(tb.tapnhold);
                    this.drawTouchBatched(tb.touch);
                } finally {
                    this.ctx = savedCtx;
                    this.w = savedW;
                    this.h = savedH;
                    this.hw = savedHw;
                    this.hh = savedHh;
                    this.globalTime = savedGt;
                    tb.slide.length = 0;
                    tb.tapnhold.length = 0;
                    tb.touch.length = 0;
                }

                tile = tileCanvas;
                this._noteTiles.set(cIdx, tile);
                if (this._noteTiles.size > 24) {
                    const oldestKey = this._noteTiles.keys().next().value;
                    this._noteTiles.delete(oldestKey);
                }
            }

            if (tile) {
                mainCtx.drawImage(tile, baseTileX + (cIdx - startChunk) * tileW, 0);
            }
        }
        return true;
    }

    _getHanabiPreviewCanvas() {
        if (this._hanabiPreviewCanvas !== null) return this._hanabiPreviewCanvas;
        const sz = 64;
        const c = createWorkCanvas(sz, sz);
        const hctx = c ? c.getContext('2d') : null;
        if (!c || !hctx) {
            this._hanabiPreviewCanvas = false;
            return false;
        }
        const grad = hctx.createLinearGradient(0, 0, sz, sz);
        grad.addColorStop(0, "#00D5FF");
        grad.addColorStop(0.4, "#FF00FF");
        grad.addColorStop(0.8, "#FFD823");
        grad.addColorStop(1, "#FFD823");
        hctx.fillStyle = grad;
        hctx.fillRect(0, 0, sz, sz);
        // 使用 destination-in 疊加水平淡出遮罩，取代原本每顆煙火數十次 fillRect 迴圈
        hctx.globalCompositeOperation = 'destination-in';
        const fade = hctx.createLinearGradient(0, 0, sz, 0);
        fade.addColorStop(0, 'rgba(0,0,0,1)');
        fade.addColorStop(1, 'rgba(0,0,0,0)');
        hctx.fillStyle = fade;
        hctx.fillRect(0, 0, sz, sz);
        this._hanabiPreviewCanvas = c;
        return c;
    }

    setZoom(zoom) {
        this.zoom = zoom;
    }

    resize(width, height, dpr = 1, force = false) {
        if (!this.canvas) return false;
        this.dpr = dpr;
        const w = Math.round(width * dpr);
        const h = Math.round(height * dpr);

        const sizeChanged = this.canvas.width !== w || this.canvas.height !== h;
        if (!force && !sizeChanged) {
            return false;
        }

        if (sizeChanged) {
            this.canvas.width = w;
            this.canvas.height = h;
        }
        this._canvasWH = null;
        return true;
    }

    getCanvasWH() {
        const w = this.canvas.width || 0;
        const h = this.canvas.height || 0;
        if (!this._canvasWH) {
            this._canvasWH = { width: 0, height: 0, halfWidth: 0, halfHeight: 0 };
        }
        this._canvasWH.width = w;
        this._canvasWH.height = h;
        this._canvasWH.halfWidth = w * 0.5;
        this._canvasWH.halfHeight = h * 0.5;
        return this._canvasWH;
    }

    setTimebase(tb1, tb2) {
        this.tb1 = tb1;
        this.tb2 = tb2;
    }

    drawLine(x1, y1, x2, y2, color = '#fff', width = 1) {
        this.ctx.save();
        this.ctx.strokeStyle = color;
        this.ctx.lineWidth = width;
        this.ctx.beginPath();
        this.ctx.moveTo(x1, y1);
        this.ctx.lineTo(x2, y2);
        this.ctx.stroke();
        this.ctx.restore();
    }

    drawTag(tag) {
        const { ctx } = this;
        const { width: w, height: h, halfWidth: hw, halfHeight: hh } = this.getCanvasWH();
        const zoom = this.zoom || 1;

        const period = (tag.type === 'bpm') ? ((60 * this.tb1) / tag.value) : ((240 / tag.bpm) * (1 / tag.value));
        const beatPeriod = (tag.type === 'bpm') ? ((240 / tag.value) / this.tb2) : 0;
        const delta = tag.time - this.globalTime;

        if (period <= 0) return;

        let minI = Math.ceil((-hw / zoom - delta) / period) - 1;
        let maxI = Math.floor((hw / zoom - delta) / period);
        minI = Math.max(0, minI);

        if (tag.type === 'bpm') {
            if (tag.nextTime) {
                const duration = tag.nextTime - tag.time;
                const maxLines = Math.floor((duration - 0.001) / period);
                maxI = Math.min(maxI, maxLines);
            }
        } else {
            maxI = Math.min(Math.floor(tag.renderTimes || 1) - 1, maxI);
        }
        maxI = minI + Math.min(maxI - minI, this.RENDER_LIMET);

        if (minI > maxI) return;

        const opacity = tag.type === 'bpm'
            ? clamp(this.settings?.previewBpmLineOpacity ?? 1, 0, 1)
            : clamp(this.settings?.previewTagOpacity ?? 1, 0, 1);
        if (opacity <= 0) return;

        const useAlpha = opacity < 0.999;
        if (useAlpha) {
            ctx.save();
            ctx.globalAlpha *= opacity;
        }

        const isLightTheme = typeof document !== 'undefined' && document.documentElement?.dataset?.theme === 'light';

        if (tag.type === 'bpm') {
            const parts = (this.tb1 * this.tb2) / 4;

            if (parts > 1) {
                ctx.strokeStyle = isLightTheme ? '#ca8a04' : '#ffe865';
                ctx.lineWidth = 1;
                ctx.beginPath();
                const midY1 = h / 3;
                const midY2 = (2 * h) / 3;
                for (let i = minI; i <= maxI; i++) {
                    for (let b = 1; b < parts; b++) {
                        const subTime = tag.time + i * period + b * beatPeriod;
                        if (tag.nextTime && subTime >= tag.nextTime - 0.001) continue;
                        const subPosX = (delta + i * period + b * beatPeriod) * zoom + hw;
                        ctx.moveTo(subPosX, midY1);
                        ctx.lineTo(subPosX, midY2);
                    }
                }
                ctx.stroke();
            }

            ctx.strokeStyle = isLightTheme ? '#d97706' : 'rgb(255, 217, 0)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            for (let i = minI; i <= maxI; i++) {
                const posx = (delta + i * period) * zoom + hw;
                ctx.moveTo(posx, 0);
                ctx.lineTo(posx, h);
            }
            ctx.stroke();
        } else {
            ctx.lineWidth = 1;
            ctx.strokeStyle = 'rgb(128, 128, 128)';
            ctx.beginPath();
            for (let i = minI; i <= maxI; i++) {
                if (i === 0) continue;
                const posx = (delta + i * period) * zoom + hw;
                ctx.moveTo(posx, 0);
                ctx.lineTo(posx, h);
            }
            ctx.stroke();

            if (minI <= 0 && maxI >= 0 && !tag.nohead) {
                ctx.strokeStyle = isLightTheme ? '#334155' : '#ffffff';
                ctx.beginPath();
                const posx = delta * zoom + hw;
                ctx.moveTo(posx, 0);
                ctx.lineTo(posx, h);
                ctx.stroke();
            }
        }

        if (useAlpha) {
            ctx.restore();
        }
    }

    /**
     * 批次繪製全部 Preview 切分線與 BPM 節拍線：
     * - 單幀只讀取一次 DOM 主題，避免高密譜面數百次查詢 dataset.theme
     * - 略過小於 2.5px 的次像素極密網格（如 830 BPM {240}/{69420}），並對重合像素去重
     * - 將全部切分線、切分起點線、BPM 子拍線、BPM 小節線分別合併為最多 4 次 ctx.stroke()
     */
    drawTagsBatched(tags) {
        if (!tags || tags.length === 0) return;
        const ctx = this.ctx;
        const w = this.w;
        const h = this.h;
        const hw = this.hw;
        const zoom = this.zoom || 1;
        const gt = this.globalTime;
        const limit = this.RENDER_LIMET;
        const isLightTheme = typeof document !== 'undefined' && document.documentElement?.dataset?.theme === 'light';

        const splitOpacity = clamp(this.settings?.previewTagOpacity ?? 1, 0, 1);
        const bpmOpacity = clamp(this.settings?.previewBpmLineOpacity ?? 1, 0, 1);
        const halfSpan = hw / zoom;

        // Pass 1: Split 切分線（先繪製，讓 BPM 黃線疊在上方）
        if (splitOpacity > 0) {
            const headSeen = this._tagHeadPixelSet || (this._tagHeadPixelSet = new Set());
            headSeen.clear();
            const headXs = this._tagHeadXs || (this._tagHeadXs = []);
            headXs.length = 0;

            const useAlpha = splitOpacity < 0.999;
            if (useAlpha) {
                ctx.save();
                ctx.globalAlpha *= splitOpacity;
            }

            let hasSplitLines = false;
            ctx.lineWidth = 1;
            ctx.strokeStyle = 'rgb(128, 128, 128)';
            ctx.beginPath();

            for (let t = 0; t < tags.length; t++) {
                const tag = tags[t];
                if (tag.type !== 'split') continue;
                const period = (240 / tag.bpm) * (1 / tag.value);
                if (period <= 0) continue;
                const delta = tag.time - gt;
                const maxPossibleI = Math.floor(tag.renderTimes || 1) - 1;
                if (delta > halfSpan || delta + maxPossibleI * period < -halfSpan) continue;

                let minI = Math.max(0, Math.ceil((-halfSpan - delta) / period) - 1);
                let maxI = Math.min(maxPossibleI, Math.floor((halfSpan - delta) / period));
                maxI = minI + Math.min(maxI - minI, limit);
                if (minI > maxI) continue;

                if (minI <= 0 && maxI >= 0 && !tag.nohead) {
                    const headX = delta * zoom + hw;
                    const px = Math.round(headX);
                    if (!headSeen.has(px)) {
                        headSeen.add(px);
                        headXs.push(headX);
                    }
                }

                // 切分格間距小於 2.5px（如 {240}/{69420}）時全部線條擠在同一像素內，直接略過次像素網格
                if (period * zoom < 2.5) continue;

                const startI = minI <= 0 ? 1 : minI;
                for (let i = startI; i <= maxI; i++) {
                    const posx = (delta + i * period) * zoom + hw;
                    if (posx < -2 || posx > w + 2) continue;
                    ctx.moveTo(posx, 0);
                    ctx.lineTo(posx, h);
                    hasSplitLines = true;
                }
            }
            if (hasSplitLines) {
                ctx.stroke();
            }

            if (headXs.length > 0) {
                ctx.strokeStyle = isLightTheme ? '#334155' : '#ffffff';
                ctx.beginPath();
                for (let i = 0; i < headXs.length; i++) {
                    const posx = headXs[i];
                    ctx.moveTo(posx, 0);
                    ctx.lineTo(posx, h);
                }
                ctx.stroke();
                headXs.length = 0;
            }

            if (useAlpha) {
                ctx.restore();
            }
        }

        // Pass 2: BPM 子拍線與小節主線
        if (bpmOpacity > 0) {
            const parts = (this.tb1 * this.tb2) / 4;
            const midY1 = h / 3;
            const midY2 = (2 * h) / 3;
            const measureSeen = this._bpmMeasurePixelSet || (this._bpmMeasurePixelSet = new Set());
            measureSeen.clear();
            const measureXs = this._bpmMeasureXs || (this._bpmMeasureXs = []);
            measureXs.length = 0;

            const useAlpha = bpmOpacity < 0.999;
            if (useAlpha) {
                ctx.save();
                ctx.globalAlpha *= bpmOpacity;
            }

            let hasSubLines = false;
            if (parts > 1) {
                ctx.strokeStyle = isLightTheme ? '#ca8a04' : '#ffe865';
                ctx.lineWidth = 1;
                ctx.beginPath();
            }

            for (let t = 0; t < tags.length; t++) {
                const tag = tags[t];
                if (tag.type !== 'bpm') continue;
                const period = (60 * this.tb1) / tag.value;
                if (period <= 0) continue;
                const delta = tag.time - gt;
                if (delta > halfSpan) continue;
                if (tag.nextTime && (tag.nextTime - gt) < -halfSpan) continue;

                let minI = Math.max(0, Math.ceil((-halfSpan - delta) / period) - 1);
                let maxI = Math.floor((halfSpan - delta) / period);
                if (tag.nextTime) {
                    const duration = tag.nextTime - tag.time;
                    const maxLines = Math.floor((duration - 0.001) / period);
                    maxI = Math.min(maxI, maxLines);
                }
                maxI = minI + Math.min(maxI - minI, limit);
                if (minI > maxI) continue;

                const beatPeriod = (240 / tag.value) / this.tb2;
                const drawSub = parts > 1 && (beatPeriod * zoom >= 2.5);
                const denseMeasure = (period * zoom) < 2;

                for (let i = minI; i <= maxI; i++) {
                    const baseDelta = delta + i * period;
                    const posx = baseDelta * zoom + hw;
                    if (posx >= -2 && posx <= w + 2) {
                        if (!denseMeasure) {
                            measureXs.push(posx);
                        } else {
                            const px = Math.round(posx);
                            if (!measureSeen.has(px)) {
                                measureSeen.add(px);
                                measureXs.push(posx);
                            }
                        }
                    }
                    if (drawSub) {
                        for (let b = 1; b < parts; b++) {
                            const subTime = tag.time + i * period + b * beatPeriod;
                            if (tag.nextTime && subTime >= tag.nextTime - 0.001) continue;
                            const subPosX = (baseDelta + b * beatPeriod) * zoom + hw;
                            if (subPosX < -2 || subPosX > w + 2) continue;
                            ctx.moveTo(subPosX, midY1);
                            ctx.lineTo(subPosX, midY2);
                            hasSubLines = true;
                        }
                    }
                }
            }

            if (hasSubLines) {
                ctx.stroke();
            }

            if (measureXs.length > 0) {
                ctx.strokeStyle = isLightTheme ? '#d97706' : 'rgb(255, 217, 0)';
                ctx.lineWidth = 2;
                ctx.beginPath();
                for (let i = 0; i < measureXs.length; i++) {
                    const posx = measureXs[i];
                    ctx.moveTo(posx, 0);
                    ctx.lineTo(posx, h);
                }
                ctx.stroke();
                measureXs.length = 0;
            }

            if (useAlpha) {
                ctx.restore();
            }
        }
    }

    drawTap(s) {
        const { time: noteTime, pos, isBreak, isDouble, isMine } = s;
        const t = (noteTime - this.globalTime);
        const ctx = this.ctx;

        const size = this.noteBaseSize * this.h;
        const y = (pos - 0.5) / 8 * this.h;
        const cx = this.hw + t * this.zoom;

        ctx.beginPath();
        ctx.arc(cx, y, size * 0.5, 0, Math.PI * 2);
        ctx.lineWidth = size * 0.35;
        ctx.strokeStyle = isMine ? this.color.mine : (isBreak ? this.color.break : (isDouble ? this.color.double : this.color.tap));
        ctx.stroke();
    }

    drawStar(s) {
        const { time: noteTime, pos, isBreak, isDouble, isMine } = s;
        const t = (noteTime - this.globalTime);
        const ctx = this.ctx;

        const size = this.noteBaseSize * this.h * 0.9;
        const y = (pos - 0.5) / 8 * this.h;
        const cx = this.hw + t * this.zoom;

        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
            const geom = STAR_GEOMETRY[i];
            const px = cx + geom.cos * size;
            const py = y + geom.sin * size;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.lineWidth = size * 0.35;
        ctx.strokeStyle = isMine ? this.color.mine : (isBreak ? this.color.break : (isDouble ? this.color.double : this.color.star));
        ctx.stroke();
    }

    drawHold(s) {
        const { time: noteTime, pos, isBreak, isDouble, isMine, holdDuration } = s;
        const ctx = this.ctx;
        const t = (noteTime - this.globalTime);

        const size = this.noteBaseSize * this.h * 0.01;
        const y = (pos - 0.5) / 8 * this.h;
        const cx = this.hw + t * this.zoom;
        const r = size * 0.5;
        const holdWidth = holdDuration * this.zoom;

        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
            const geom = HEXAGON_GEOMETRY[i];
            const of = geom.isRightSide ? holdWidth : 0;
            const px = cx + geom.cos * r + of;
            const py = y + geom.sin * r;

            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.lineWidth = size * 0.35;
        ctx.strokeStyle = isMine ? this.color.mine : (isBreak ? this.color.break : (isDouble ? this.color.double : this.color.tap));
        ctx.stroke();
    }

    drawSlide(s) {
        const { time: noteTime, pos, isBreak, isDouble, isMine, slideDelay, slideDuration } = s;
        if (slideDuration * this.zoom < 1e-4) return;
        const t = (noteTime + slideDelay - this.globalTime);
        const ctx = this.ctx;

        const size = this.noteBaseSize * this.h;
        const y = (pos - 0.5) / 8 * this.h;

        ctx.save();
        ctx.lineWidth = size;
        ctx.strokeStyle = isMine ? this.color.mine : (isBreak ? this.color.break : (isDouble ? this.color.double : this.color.slide));
        ctx.setLineDash([size * 0.4, size * 0.3]);
        ctx.translate(this.hw + t * this.zoom, y);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(slideDuration * this.zoom, 0);
        ctx.stroke();
        ctx.restore();
    }

    drawTouch(s) {
        const { time: noteTime, pos, touchPos, isBreak, isDouble, isMine, holdDuration, isHanabi } = s;
        const colorInfo = s.color ? parseNoteColor(s.color) : null;
        if (colorInfo && colorInfo.alpha <= 0) return;

        const t = (noteTime - this.globalTime);
        const ctx = this.ctx;

        const size = this.noteBaseSize * this.h;
        const y = touchPos === "C" ? this.hh : ((pos - 0.5 * !(touchPos === "E" || touchPos === "D")) / 8 * this.h);
        const colorAlpha = colorInfo ? colorInfo.alpha : 1;

        ctx.save();
        ctx.translate(this.hw + t * this.zoom, y);
        if (isHanabi) {
            const hDur = holdDuration ?? 0;
            const width = Math.round(size * 4);
            const height = this.h + y;
            const hanabiCanvas = this._getHanabiPreviewCanvas();
            if (hanabiCanvas && width > 0 && height > 0) {
                ctx.globalAlpha = colorAlpha;
                ctx.drawImage(hanabiCanvas, hDur * this.zoom, -y, width, height);
            }
        }
        if (holdDuration) {
            ctx.lineWidth = size * 0.8;
            if (colorInfo) {
                ctx.globalAlpha = colorAlpha;
                ctx.globalCompositeOperation = "source-over";
                ctx.strokeStyle = colorInfo.hex;
                const hp = Math.max(4, holdDuration * this.zoom);
                ctx.beginPath();
                ctx.moveTo(0, 0);
                ctx.lineTo(hp, 0);
                ctx.stroke();
            } else if (isMine) {
                ctx.globalAlpha = 1;
                ctx.globalCompositeOperation = "source-over";
                ctx.strokeStyle = this.color.mine;
                const hp = Math.max(4, holdDuration * this.zoom);
                ctx.beginPath();
                ctx.moveTo(0, 0);
                ctx.lineTo(hp, 0);
                ctx.stroke();
            } else {
                ctx.globalCompositeOperation = "lighter";
                ctx.globalAlpha = 0.8;
                const hp = Math.max(4, holdDuration * this.zoom) / 4;
                const segColors = ["#EC4402", "#F6EE01", "#0CA163", "#0197F5"];
                for (let i = 0; i < 4; i++) {
                    ctx.beginPath();
                    ctx.moveTo(hp * i, 0);
                    ctx.lineTo(hp * (i + 1), 0);
                    ctx.strokeStyle = segColors[i];
                    ctx.stroke();
                }
            }
        } else {
            ctx.globalAlpha = colorAlpha;
            ctx.lineWidth = size * 0.35;
            ctx.strokeStyle = colorInfo ? colorInfo.hex : (isMine ? this.color.mine : (isBreak ? this.color.break : (isDouble ? this.color.double : this.color.star)));
            ctx.strokeRect(-size * 0.5, -size * 0.5, size, size);
        }
        ctx.restore();
    }

    drawAudioWaveform(audioBuffer, offset = 0) {
        if (!audioBuffer) return;
        const ctx = this.ctx;
        const { width: w, height: h, halfWidth: hw, halfHeight: hh } = this.getCanvasWH();
        if (!ctx || w <= 0 || h <= 0) return;

        const waveCache = getAudioWaveformPeaks(audioBuffer);
        if (!waveCache) return;

        const { peaks, rate: bucketRate, duration } = waveCache;
        const totalBuckets = peaks.length;

        const zoom = this.zoom || 200;
        const gt = this.globalTime + offset;
        const heightRatio = this.settings.audioWaveformHeightRatio || 0.4;
        const waveMaxHeight = h * heightRatio;
        const audioAmp = this.settings.audioAmp || 1.0;
        const strokeColor = this.settings?.previewWaveformColor || '#888888';

        const leftTime = gt - (hw / zoom);
        const rightTime = gt + (hw / zoom);
        if (rightTime < 0 || leftTime > duration) return;

        const stepX = 2;
        const timePerStep = stepX / zoom;
        const bucketsPerStep = timePerStep * bucketRate;

        const canUseTiles = typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined';
        if (canUseTiles) {
            const chunkSec = zoom * 4 <= 2048 ? 4 : Math.max(0.5, Math.floor((2048 / zoom) * 4) / 4);
            const tileParams = this._waveformTileParams;
            const cacheInvalid = !this._waveformTiles || !tileParams ||
                tileParams.audioBuffer !== audioBuffer ||
                tileParams.zoom !== zoom ||
                tileParams.h !== h ||
                tileParams.heightRatio !== heightRatio ||
                tileParams.audioAmp !== audioAmp ||
                tileParams.strokeColor !== strokeColor ||
                tileParams.chunkSec !== chunkSec;

            if (cacheInvalid) {
                this._waveformTiles = new Map();
                this._waveformTileParams = { audioBuffer, zoom, h, heightRatio, audioAmp, strokeColor, chunkSec };
            }

            const startChunk = Math.max(0, Math.floor(Math.max(0, leftTime) / chunkSec));
            const endChunk = Math.min(Math.floor(duration / chunkSec), Math.floor(Math.min(duration, rightTime) / chunkSec));

            ctx.save();
            ctx.globalAlpha *= 0.32;
            for (let cIdx = startChunk; cIdx <= endChunk; cIdx++) {
                const chunkStart = cIdx * chunkSec;
                let tile = this._waveformTiles.get(cIdx);
                if (tile !== undefined) {
                    // LRU refresh
                    this._waveformTiles.delete(cIdx);
                    this._waveformTiles.set(cIdx, tile);
                } else {
                    const chunkEnd = Math.min(duration, chunkStart + chunkSec);
                    const rawTileW = Math.max(stepX, Math.ceil((chunkEnd - chunkStart) * zoom));
                    const tileCanvas = typeof document !== 'undefined'
                        ? document.createElement('canvas')
                        : new OffscreenCanvas(rawTileW, h);
                    if (tileCanvas.width !== rawTileW || tileCanvas.height !== h) {
                        tileCanvas.width = rawTileW;
                        tileCanvas.height = h;
                    }
                    const tctx = tileCanvas.getContext('2d');
                    if (tctx) {
                        tctx.lineWidth = 2;
                        tctx.strokeStyle = strokeColor;
                        tctx.beginPath();
                        for (let x = 0; x <= rawTileW; x += stepX) {
                            const t = chunkStart + (x / zoom);
                            if (t < 0 || t > duration) continue;
                            const bStart = Math.floor(t * bucketRate);
                            let peak = 0;
                            if (bucketsPerStep <= 1) {
                                if (bStart >= 0 && bStart < totalBuckets) {
                                    peak = peaks[bStart];
                                }
                            } else {
                                const bEnd = Math.min(totalBuckets, Math.floor((t + timePerStep) * bucketRate) + 1);
                                for (let b = Math.max(0, bStart); b < bEnd; b++) {
                                    const v = peaks[b];
                                    if (v > peak) peak = v;
                                }
                            }
                            if (peak <= 0.002) continue;
                            const amp = Math.min(1, peak * audioAmp);
                            const pxH = amp * waveMaxHeight;
                            if (pxH < 0.5) continue;
                            tctx.moveTo(x, hh - pxH);
                            tctx.lineTo(x, hh + pxH);
                        }
                        tctx.stroke();
                    }
                    tile = tileCanvas;
                    if (this._waveformTiles.size >= 24) {
                        const oldestKey = this._waveformTiles.keys().next().value;
                        this._waveformTiles.delete(oldestKey);
                    }
                    this._waveformTiles.set(cIdx, tile);
                }
                if (tile && tile.width > 0 && tile.height > 0) {
                    ctx.drawImage(tile, (chunkStart - leftTime) * zoom, 0);
                }
            }
            ctx.restore();
            return;
        }

        ctx.save();
        ctx.lineWidth = 2;
        ctx.strokeStyle = strokeColor;
        ctx.globalAlpha *= 0.32;
        ctx.beginPath();

        for (let x = 0; x <= w; x += stepX) {
            const t = leftTime + (x / zoom);
            if (t < 0 || t > duration) continue;

            const bStart = Math.floor(t * bucketRate);
            let peak = 0;

            if (bucketsPerStep <= 1) {
                if (bStart >= 0 && bStart < totalBuckets) {
                    peak = peaks[bStart];
                }
            } else {
                const bEnd = Math.min(totalBuckets, Math.floor((t + timePerStep) * bucketRate) + 1);
                for (let b = Math.max(0, bStart); b < bEnd; b++) {
                    const v = peaks[b];
                    if (v > peak) peak = v;
                }
            }

            if (peak <= 0.002) continue;

            const amp = Math.min(1, peak * audioAmp);
            const pxH = amp * waveMaxHeight;
            if (pxH < 0.5) continue;

            ctx.moveTo(x, hh - pxH);
            ctx.lineTo(x, hh + pxH);
        }

        ctx.stroke();
        ctx.restore();
    }

    drawAudioSpectrogram(audioBuffer, offset = 0) {
        if (!audioBuffer) return;
        const ctx = this.ctx;
        const { width: w, height: h, halfWidth: hw } = this.getCanvasWH();
        if (!ctx || w <= 0 || h <= 0) return;

        const zoom = this.zoom || 200;
        const gt = this.globalTime + offset;
        const leftTime = gt - (hw / zoom);
        const rightTime = gt + (hw / zoom);

        const brightness = clamp(this.settings?.previewSpectrogramBrightness ?? 1, 0, 2);
        if (brightness <= 0) return;

        const minFreq = this.settings?.previewSpectrogramMinFreq ?? 20;
        const maxFreq = this.settings?.previewSpectrogramMaxFreq ?? 16000;
        const audioAmp = this.settings?.audioAmp || 1.0;

        const tiles = getSpectrogramChunkTiles(audioBuffer, leftTime, rightTime, {
            minFreq,
            maxFreq,
            audioAmp,
            brightnessGain: brightness > 1 ? brightness : 1
        });
        if (!tiles || tiles.length === 0) return;

        ctx.save();
        ctx.globalAlpha *= Math.min(1, brightness);
        ctx.imageSmoothingEnabled = true;
        for (let i = 0; i < tiles.length; i++) {
            const tile = tiles[i];
            const visStart = Math.max(tile.chunkStartTime, leftTime);
            const visEnd = Math.min(tile.chunkEndTime, rightTime);
            if (visEnd <= visStart || tile.chunkDuration <= 0) continue;

            const srcX = ((visStart - tile.chunkStartTime) / tile.chunkDuration) * tile.tileWidth;
            const srcW = ((visEnd - visStart) / tile.chunkDuration) * tile.tileWidth;
            const dstX = (visStart - leftTime) * zoom;
            const dstW = (visEnd - visStart) * zoom;
            if (srcW <= 0 || dstW <= 0) continue;

            ctx.drawImage(
                tile.canvas,
                srcX, 0, srcW, tile.tileHeight,
                dstX, 0, dstW, h
            );
        }
        ctx.restore();
    }

    drawTriangle(x0, y0, x1, y1, x2, y2, color = '#fff', width = 1) {
        const ctx = this.ctx;
        ctx.save();
        ctx.lineWidth = width;
        ctx.fillStyle = color;
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }


    setSelectionRange(range) {
        this.selectionRange = range;
    }

    getSelectionRange() {
        return this.selectionRange;
    }

    drawSelectionRange() {
        if (!this.selectionRange) return;
        const { start, end } = this.selectionRange;
        if (typeof start !== 'number' || typeof end !== 'number') return;
        const startTime = Math.min(start, end);
        const endTime = Math.max(start, end);
        const duration = endTime - startTime;
        if (duration <= 0.001) return;

        const { width: w, height: h, halfWidth: hw } = this.getCanvasWH();
        const zoom = this.zoom || 1;
        const ctx = this.ctx;

        const x1 = hw + (startTime - this.globalTime) * zoom;
        const x2 = hw + (endTime - this.globalTime) * zoom;

        if (x2 < 0 || x1 > w) return;

        const drawLeft = Math.max(0, x1);
        const drawRight = Math.min(w, x2);
        const drawWidth = drawRight - drawLeft;

        ctx.save();

        // 1. 半透明選取底色 (Cyberpunk / Modern Neon 藍綠漸層)
        const grad = ctx.createLinearGradient(x1, 0, x2, 0);
        grad.addColorStop(0, 'rgba(0, 185, 247, 0.35)');
        grad.addColorStop(0.5, 'rgba(0, 229, 255, 0.22)');
        grad.addColorStop(1, 'rgba(0, 185, 247, 0.35)');
        ctx.fillStyle = grad;
        ctx.fillRect(drawLeft, 0, drawWidth, h);

        // 2. 邊界線
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#00e5ff';
        if (x1 >= 0 && x1 <= w) {
            ctx.beginPath();
            ctx.moveTo(x1, 0);
            ctx.lineTo(x1, h);
            ctx.stroke();
        }
        if (x2 >= 0 && x2 <= w) {
            ctx.beginPath();
            ctx.moveTo(x2, 0);
            ctx.lineTo(x2, h);
            ctx.stroke();
        }

        // 3. 頂部選取資訊標籤
        const labelText = startTime.toFixed(2) + 's ~ ' + endTime.toFixed(2) + 's (' + duration.toFixed(2) + 's)';
        ctx.font = 'bold 11px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        const textMetrics = ctx.measureText(labelText);
        const paddingX = 8;
        const textW = textMetrics.width + paddingX * 2;
        const textH = 20;
        let textX = (x1 + x2) * 0.5 - textW * 0.5;
        textX = Math.max(4, Math.min(w - textW - 4, textX));
        const textY = 4;

        ctx.fillStyle = 'rgba(10, 20, 35, 0.88)';
        ctx.strokeStyle = '#00e5ff';
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(textX, textY, textW, textH, 4);
        } else {
            ctx.rect(textX, textY, textW, textH);
        }
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#00e5ff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(labelText, textX + textW * 0.5, textY + textH * 0.5);

        ctx.restore();
    }

    drawSlidesBatched(slides) {
        if (!slides || slides.length === 0) return;
        const ctx = this.ctx;
        const size = this.noteBaseSize * this.h;
        const zoom = this.zoom;
        const hw = this.hw;
        const h = this.h;
        const gt = this.globalTime;

        const batches = this._slideBatch;
        const coloredSlides = this._coloredSlides;
        for (let b = 0; b < 4; b++) batches[b].length = 0;
        coloredSlides.length = 0;
        const w = this.w;

        for (let i = 0; i < slides.length; i++) {
            const s = slides[i];
            const durW = s.slideDuration * zoom;
            if (durW < 1e-4) continue;
            const x1 = hw + (s.time + s.slideDelay - gt) * zoom;
            if (x1 > w + size || (x1 + durW) < -size) continue;
            if (s.color) {
                const c = parseNoteColor(s.color);
                if (c) {
                    if (c.alpha > 0) coloredSlides.push(s);
                    continue;
                }
            }
            const bucketIdx = s.isMine ? 0 : (s.isBreak ? 1 : (s.isDouble ? 2 : 3));
            batches[bucketIdx].push(s);
        }

        const colors = [this.color.mine, this.color.break, this.color.double, this.color.slide];
        let didSave = false;
        const ensureSlideStyle = () => {
            if (!didSave) {
                ctx.save();
                ctx.lineWidth = size;
                this._slideDash[0] = size * 0.4;
                this._slideDash[1] = size * 0.3;
                ctx.setLineDash(this._slideDash);
                didSave = true;
            }
        };
        for (let b = 0; b < 4; b++) {
            const list = batches[b];
            if (list.length === 0) continue;
            ensureSlideStyle();
            ctx.strokeStyle = colors[b];
            ctx.beginPath();
            const dedup = list.length > 32 ? this._previewDedupSet : null;
            if (dedup) dedup.clear();
            for (let i = 0; i < list.length; i++) {
                const s = list[i];
                const x1 = hw + (s.time + s.slideDelay - gt) * zoom;
                const durW = s.slideDuration * zoom;
                if (dedup) {
                    const key = `${s.pos}|${Math.round(x1)}|${Math.round(durW)}`;
                    if (dedup.has(key)) continue;
                    dedup.add(key);
                }
                const y = (s.pos - 0.5) / 8 * h;
                ctx.moveTo(x1, y);
                ctx.lineTo(x1 + durW, y);
            }
            ctx.stroke();
            list.length = 0;
        }
        if (coloredSlides.length > 0) {
            ensureSlideStyle();
            for (let i = 0; i < coloredSlides.length; i++) {
                const s = coloredSlides[i];
                const c = parseNoteColor(s.color);
                if (!c || c.alpha <= 0) continue;
                ctx.globalAlpha = c.alpha;
                ctx.strokeStyle = c.hex;
                const x1 = hw + (s.time + s.slideDelay - gt) * zoom;
                const y = (s.pos - 0.5) / 8 * h;
                ctx.beginPath();
                ctx.moveTo(x1, y);
                ctx.lineTo(x1 + s.slideDuration * zoom, y);
                ctx.stroke();
            }
            coloredSlides.length = 0;
        }
        if (didSave) {
            ctx.restore();
        }
    }

    drawTapHoldBatched(notes) {
        if (!notes || notes.length === 0) return;
        const ctx = this.ctx;
        const h = this.h;
        const hw = this.hw;
        const gt = this.globalTime;
        const zoom = this.zoom;

        const tapBatches = this._tapBatch;
        const starBatches = this._starBatch;
        const holdBatches = this._holdBatch;
        const coloredTaps = this._coloredTaps;
        const coloredStars = this._coloredStars;
        const coloredHolds = this._coloredHolds;
        for (let b = 0; b < 4; b++) {
            tapBatches[b].length = 0;
            starBatches[b].length = 0;
            holdBatches[b].length = 0;
        }
        coloredTaps.length = 0;
        coloredStars.length = 0;
        coloredHolds.length = 0;

        const w = this.w;
        const tapMargin = this.noteBaseSize * h * 1.5;

        for (let i = 0; i < notes.length; i++) {
            const n = notes[i];
            const cx = hw + (n.time - gt) * zoom;
            if (n.type === 'hold') {
                if (cx > w + tapMargin || (cx + n.holdDuration * zoom) < -tapMargin) continue;
            } else {
                if (cx < -tapMargin || cx > w + tapMargin) continue;
            }
            if (n.color) {
                const c = parseNoteColor(n.color);
                if (c) {
                    if (c.alpha > 0) {
                        if (n.type === 'hold') coloredHolds.push(n);
                        else if (n.isStar) coloredStars.push(n);
                        else coloredTaps.push(n);
                    }
                    continue;
                }
            }
            const bucketIdx = n.isMine ? 0 : (n.isBreak ? 1 : (n.isDouble ? 2 : 3));
            if (n.type === 'hold') {
                holdBatches[bucketIdx].push(n);
            } else if (n.isStar) {
                starBatches[bucketIdx].push(n);
            } else {
                tapBatches[bucketIdx].push(n);
            }
        }

        // 1. Batched Holds
        const holdSize = this.settings.noteBaseSize * h * 0.01;
        const holdR = holdSize * 0.5;
        const holdColors = [this.color.mine, this.color.break, this.color.double, this.color.tap];
        let hasHold = false;
        for (let b = 0; b < 4; b++) {
            const list = holdBatches[b];
            if (list.length === 0) continue;
            if (!hasHold) {
                ctx.lineWidth = holdSize * 0.35;
                hasHold = true;
            }
            ctx.strokeStyle = holdColors[b];
            ctx.beginPath();
            const dedup = list.length > 32 ? this._previewDedupSet : null;
            if (dedup) dedup.clear();
            for (let i = 0; i < list.length; i++) {
                const n = list[i];
                const cx = hw + (n.time - gt) * zoom;
                const holdWidth = n.holdDuration * zoom;
                if (dedup) {
                    const key = `${n.pos}|${Math.round(cx)}|${Math.round(holdWidth)}`;
                    if (dedup.has(key)) continue;
                    dedup.add(key);
                }
                const y = (n.pos - 0.5) / 8 * h;
                for (let j = 0; j < 6; j++) {
                    const geom = HEXAGON_GEOMETRY[j];
                    const of = geom.isRightSide ? holdWidth : 0;
                    const px = cx + geom.cos * holdR + of;
                    const py = y + geom.sin * holdR;
                    if (j === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.closePath();
            }
            ctx.stroke();
            list.length = 0;
        }
        if (coloredHolds.length > 0) {
            if (!hasHold) ctx.lineWidth = holdSize * 0.35;
            for (let i = 0; i < coloredHolds.length; i++) {
                const n = coloredHolds[i];
                const c = parseNoteColor(n.color);
                if (!c || c.alpha <= 0) continue;
                ctx.globalAlpha = c.alpha;
                ctx.strokeStyle = c.hex;
                const y = (n.pos - 0.5) / 8 * h;
                const cx = hw + (n.time - gt) * zoom;
                const holdWidth = n.holdDuration * zoom;
                ctx.beginPath();
                for (let j = 0; j < 6; j++) {
                    const geom = HEXAGON_GEOMETRY[j];
                    const of = geom.isRightSide ? holdWidth : 0;
                    const px = cx + geom.cos * holdR + of;
                    const py = y + geom.sin * holdR;
                    if (j === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.closePath();
                ctx.stroke();
            }
            ctx.globalAlpha = 1;
            coloredHolds.length = 0;
        }

        // 2. Batched Stars
        const starSize = this.noteBaseSize * h * 0.9;
        const starColors = [this.color.mine, this.color.break, this.color.double, this.color.star];
        let hasStar = false;
        for (let b = 0; b < 4; b++) {
            const list = starBatches[b];
            if (list.length === 0) continue;
            if (!hasStar) {
                ctx.lineWidth = starSize * 0.35;
                hasStar = true;
            }
            ctx.strokeStyle = starColors[b];
            ctx.beginPath();
            const dedup = list.length > 32 ? this._previewDedupSet : null;
            if (dedup) dedup.clear();
            const qShift = list.length > 256 ? 1 : 0;
            for (let i = 0; i < list.length; i++) {
                const n = list[i];
                const cx = hw + (n.time - gt) * zoom;
                if (dedup) {
                    const key = (n.pos << 16) | ((Math.round(cx) >> qShift) & 0xFFFF);
                    if (dedup.has(key)) continue;
                    dedup.add(key);
                }
                const y = (n.pos - 0.5) / 8 * h;
                for (let j = 0; j < 10; j++) {
                    const geom = STAR_GEOMETRY[j];
                    const px = cx + geom.cos * starSize;
                    const py = y + geom.sin * starSize;
                    if (j === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.closePath();
            }
            ctx.stroke();
            list.length = 0;
        }
        if (coloredStars.length > 0) {
            if (!hasStar) ctx.lineWidth = starSize * 0.35;
            for (let i = 0; i < coloredStars.length; i++) {
                const n = coloredStars[i];
                const c = parseNoteColor(n.color);
                if (!c || c.alpha <= 0) continue;
                ctx.globalAlpha = c.alpha;
                ctx.strokeStyle = c.hex;
                const y = (n.pos - 0.5) / 8 * h;
                const cx = hw + (n.time - gt) * zoom;
                ctx.beginPath();
                for (let j = 0; j < 10; j++) {
                    const geom = STAR_GEOMETRY[j];
                    const px = cx + geom.cos * starSize;
                    const py = y + geom.sin * starSize;
                    if (j === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.closePath();
                ctx.stroke();
            }
            ctx.globalAlpha = 1;
            coloredStars.length = 0;
        }

        // 3. Batched Taps
        const tapSize = this.noteBaseSize * h;
        const tapR = tapSize * 0.5;
        const tapColors = [this.color.mine, this.color.break, this.color.double, this.color.tap];
        let hasTap = false;
        for (let b = 0; b < 4; b++) {
            const list = tapBatches[b];
            if (list.length === 0) continue;
            if (!hasTap) {
                ctx.lineWidth = tapSize * 0.35;
                hasTap = true;
            }
            ctx.strokeStyle = tapColors[b];
            ctx.beginPath();
            const dedup = list.length > 32 ? this._previewDedupSet : null;
            if (dedup) dedup.clear();
            const qShift = list.length > 256 ? 1 : 0;
            for (let i = 0; i < list.length; i++) {
                const n = list[i];
                const cx = hw + (n.time - gt) * zoom;
                if (dedup) {
                    const key = (n.pos << 16) | ((Math.round(cx) >> qShift) & 0xFFFF);
                    if (dedup.has(key)) continue;
                    dedup.add(key);
                }
                const y = (n.pos - 0.5) / 8 * h;
                ctx.moveTo(cx + tapR, y);
                ctx.arc(cx, y, tapR, 0, Math.PI * 2);
            }
            ctx.stroke();
            list.length = 0;
        }
        if (coloredTaps.length > 0) {
            if (!hasTap) ctx.lineWidth = tapSize * 0.35;
            for (let i = 0; i < coloredTaps.length; i++) {
                const n = coloredTaps[i];
                const c = parseNoteColor(n.color);
                if (!c || c.alpha <= 0) continue;
                ctx.globalAlpha = c.alpha;
                ctx.strokeStyle = c.hex;
                const y = (n.pos - 0.5) / 8 * h;
                const cx = hw + (n.time - gt) * zoom;
                ctx.beginPath();
                ctx.moveTo(cx + tapR, y);
                ctx.arc(cx, y, tapR, 0, Math.PI * 2);
                ctx.stroke();
            }
            ctx.globalAlpha = 1;
            coloredTaps.length = 0;
        }
    }

    /**
     * 批次繪製 Preview Touch 音符：視口裁切 + 整數像素去重 + 4 色批次 stroke，
     * 將高密 Touch 段落的數百次 save/translate/strokeRect/restore 降至最多 4 次 stroke()。
     */
    drawTouchBatched(touchList) {
        if (!touchList || touchList.length === 0) return;
        const ctx = this.ctx;
        const w = this.w;
        const h = this.h;
        const hw = this.hw;
        const hh = this.hh;
        const gt = this.globalTime;
        const zoom = this.zoom;
        const size = this.noteBaseSize * h;
        const half = size * 0.5;
        const margin = size * 4.5;

        const batches = this._touchBatch || (this._touchBatch = [[], [], [], []]);
        for (let b = 0; b < 4; b++) batches[b].length = 0;
        const special = this._touchSpecial || (this._touchSpecial = []);
        special.length = 0;
        const hanabiList = this._touchHanabi || (this._touchHanabi = []);
        hanabiList.length = 0;

        for (let i = 0; i < touchList.length; i++) {
            const s = touchList[i];
            const cx = hw + (s.time - gt) * zoom;
            const durW = s.holdDuration ? s.holdDuration * zoom : 0;
            if (cx > w + margin || (cx + durW) < -margin) continue;
            if (s.color || s.holdDuration) {
                special.push(s);
                continue;
            }
            if (s.isHanabi) {
                hanabiList.push(s);
            }
            const bucketIdx = s.isMine ? 0 : (s.isBreak ? 1 : (s.isDouble ? 2 : 3));
            batches[bucketIdx].push(s);
        }

        // 1. Hanabi 背景光暈（僅對具煙火屬性的普通 Touch 繪製）
        if (hanabiList.length > 0) {
            const hanabiCanvas = this._getHanabiPreviewCanvas();
            const hWidth = Math.round(size * 4);
            if (hanabiCanvas && hWidth > 0) {
                for (let i = 0; i < hanabiList.length; i++) {
                    const s = hanabiList[i];
                    const cx = hw + (s.time - gt) * zoom;
                    const y = s.touchPos === "C" ? hh : ((s.pos - 0.5 * !(s.touchPos === "E" || s.touchPos === "D")) / 8 * h);
                    const height = h + y;
                    if (height > 0) {
                        ctx.drawImage(hanabiCanvas, cx, 0, hWidth, height);
                    }
                }
            }
            hanabiList.length = 0;
        }

        // 2. 批次繪製普通 Touch 方框（4 色合併為最多 4 次 stroke）
        const colors = [this.color.mine, this.color.break, this.color.double, this.color.star];
        let hasRect = false;
        for (let b = 0; b < 4; b++) {
            const list = batches[b];
            if (list.length === 0) continue;
            if (!hasRect) {
                ctx.lineWidth = size * 0.35;
                hasRect = true;
            }
            ctx.strokeStyle = colors[b];
            ctx.beginPath();
            const dedup = list.length > 24 ? this._previewDedupSet : null;
            if (dedup) dedup.clear();
            for (let i = 0; i < list.length; i++) {
                const s = list[i];
                const cx = hw + (s.time - gt) * zoom;
                const y = s.touchPos === "C" ? hh : ((s.pos - 0.5 * !(s.touchPos === "E" || s.touchPos === "D")) / 8 * h);
                if (dedup) {
                    const key = (Math.round(y) << 16) | (Math.round(cx) & 0xFFFF);
                    if (dedup.has(key)) continue;
                    dedup.add(key);
                }
                ctx.rect(cx - half, y - half, size, size);
            }
            ctx.stroke();
            list.length = 0;
        }

        // 3. Touch Hold 或自訂 <COLOR> Touch 走完整繪製通道
        for (let i = 0; i < special.length; i++) {
            this.drawTouch(special[i]);
        }
        special.length = 0;
    }

    drawFrame(state) {
        const { width: w, height: h, halfWidth: hw, halfHeight: hh } = this.getCanvasWH();
        this.w = w;
        this.h = h;
        this.hw = hw;
        this.hh = hh;

        this.ctx.clearRect(0, 0, w, h);
        this.ctx.lineJoin = 'bevel';

        const { globalTime, visualBuckets, allNotes, tags, audioBuffer, offset, indexTime, cursorIndexTime, isPlaying } = state;
        this.globalTime = globalTime;
        this.indexTime = indexTime ?? 0;

        const runPreviewOverlay = (phase) => {
            if (!renderOverlayRegistry.hasOverlays('preview', phase)) return;
            renderOverlayRegistry.run('preview', phase, {
                ctx: this.ctx,
                width: w,
                height: h,
                scale: this.zoom || 1,
                scaleBase: h,
                unitPx: this.zoom || 1,
                globalTime,
                isPlaying: Boolean(isPlaying),
                target: 'preview',
                phase
            });
        };

        const audioVisualMode = this.settings.previewAudioVisualMode
            ?? (this.settings.enablePreviewWaveform === false ? 'off' : 'waveform');
        if (audioVisualMode === 'spectrogram') {
            this.drawAudioSpectrogram(audioBuffer, offset);
        } else if (audioVisualMode === 'waveform') {
            this.drawAudioWaveform(audioBuffer, offset);
        }

        const effectiveTags = tags || visualBuckets?.tags || [];
        const usedTiles = this.canUseNoteTiles(allNotes) && this._drawNoteTiles(allNotes, effectiveTags);
        if (!usedTiles) {
            // 回退模式（未傳入 allNotes 或外掛註冊 beforeNotes overlay）：使用批次即時繪製
            this.drawTagsBatched(effectiveTags);
            runPreviewOverlay('beforeNotes');
            this.drawSlidesBatched(visualBuckets.slide);
            this.drawTapHoldBatched(visualBuckets.tapnhold);
            this.drawTouchBatched(visualBuckets.touch);
        }
        runPreviewOverlay('afterNoteObjects');
        const ct = hw + (cursorIndexTime - globalTime) * this.zoom;
        this.drawTriangle(
            ct - h * 0.1, 0,
            ct, h * 0.1,
            ct + h * 0.1, 0,
            '#ffd11b', 1);
        const t = hw + (this.indexTime - globalTime) * this.zoom;
        this.drawTriangle(
            t - h * 0.1, 0,
            t, h * 0.1,
            t + h * 0.1, 0,
            '#ff0000ce', 1);
        this.drawLine(hw, 0, hw, h, '#ff0000ce', 1);
        this.drawSelectionRange();
        runPreviewOverlay('afterNotes');
    }
}
