import { noteRefPos, touchRefPos } from '../core/chartGeometry.js';
import { getSensorsInRadius } from '../core/sensorGeometry.js';
import { getSlideJudgeQueue, getSlideStepState, getSlideStepThresholds, getSlideBranchPath } from './slidetables.js';

/**
 * 確保 note 的判定隊列 (judgeQueues) 已正確建立
 * 與 main.js 統一結構，作為 Autoplay 與判定狀態機共通的單一資料來源
 */
function ensureSlideJudgeQueues(note) {
    if (!note.judgeQueue && !note.judgeQueues) {
        const baseQueue = getSlideJudgeQueue(note);
        note.tableConst = baseQueue.tableConst ?? (note.tableConst || 0.18);
        note._debugMeta = baseQueue._debugMeta || note._debugMeta;
        if (baseQueue.isWifi && baseQueue.branches) {
            note.isWifi = true;
            note.judgeQueues = [
                baseQueue.branches.left.map(a => a.clone()),
                baseQueue.branches.center.map(a => a.clone()),
                baseQueue.branches.right.map(a => a.clone())
            ];
            note.judgeQueue = note.judgeQueues[1];
            note._totalAreasCount = 4;
            note._fullJudgeQueue = baseQueue.branches.center.map(a => a.clone());
            note._fullJudgeQueues = [
                baseQueue.branches.left.map(a => a.clone()),
                baseQueue.branches.center.map(a => a.clone()),
                baseQueue.branches.right.map(a => a.clone())
            ];
        } else {
            note.isWifi = false;
            note.judgeQueue = baseQueue.map(a => a.clone());
            note.judgeQueues = [note.judgeQueue];
            note._totalAreasCount = note.judgeQueue.length;
            note._fullJudgeQueue = baseQueue.map(a => a.clone());
            note._fullJudgeQueues = [note._fullJudgeQueue];
        }
    } else if (!note._fullJudgeQueues) {
        note._fullJudgeQueues = note.judgeQueues
            ? note.judgeQueues.map(q => q.map(a => a.clone()))
            : (note.judgeQueue ? [note.judgeQueue.map(a => a.clone())] : []);
    }
    return note.judgeQueues || (note.judgeQueue ? [note.judgeQueue] : []);
}

export class SimulatedPlayController {
    constructor() {
        this.activeSensors = new Set();
        this.virtualFingers = [];
        this.slideQueue = [];
        this._slideAreasMap = new WeakMap();
        this._slideCircleSensorsMap = new WeakMap();
        this._slideCutoffCache = new WeakMap();
        this._slideOffsetMap = new WeakMap();
        this._slidePaceMap = new WeakMap();
        this._simulatTouchDuration = 0.06;
        this._notesRef = null;
        this._scanCursor = 0;
        this._activeHolds = [];
        this._activeHoldSet = new Set();
        this._activeSlides = [];
        this._activeSlideSet = new Set();
        this._holdingTouchSet = new Set();
        this._slideReleasedThisTick = new Set();
        this._pinnedSensorsThisTick = new Set();
        this._deferredSlides = [];
        this._lastGlobalTime = -Infinity;
    }

    reset() {
        this.activeSensors.clear();
        this.virtualFingers.length = 0;
        this.slideQueue.length = 0;
        this._slideAreasMap = new WeakMap();
        this._slideCircleSensorsMap = new WeakMap();
        this._slideCutoffCache = new WeakMap();
        this._slideOffsetMap = new WeakMap();
        this._slidePaceMap = new WeakMap();
        this._notesRef = null;
        this._scanCursor = 0;
        this._activeHolds.length = 0;
        this._activeHoldSet.clear();
        this._activeSlides.length = 0;
        this._activeSlideSet.clear();
        this._holdingTouchSet.clear();
        this._slideReleasedThisTick.clear();
        this._pinnedSensorsThisTick.clear();
        this._deferredSlides.length = 0;
        this._lastGlobalTime = -Infinity;
    }

    _getFingerPos(note, useButton, isTouch) {
        if (isTouch) {
            const group = String(note.touchPos || 'C').toUpperCase();
            if (group === 'C') return { x: 0, y: 0 };
            const pt = touchRefPos[group]?.[(note.pos || 1) - 1];
            return pt ? { x: pt.x, y: pt.y } : { x: 0, y: 0 };
        }
        const idx = (note.pos || 1) - 1;
        if (!useButton) {
            const innerPt = touchRefPos.A?.[idx];
            if (innerPt) return { x: innerPt.x, y: innerPt.y };
        }
        const outerPt = noteRefPos[idx];
        return outerPt ? { x: outerPt.x * 1.15, y: outerPt.y * 1.15 } : { x: 0, y: 0 };
    }

    /**
     * 計算虛擬手指圓形擴張接觸最後一個感應區的路徑進度門檻 [pPreTail, pTailEnter]：
     * 從終點 p=1.0 往回掃描，找出展開半徑 radius 連續觸及最後一區感應器的起始位置 pTailEnter，
     * 並在其前方保留 pPreTail 作為「抵達前不提前觸發終點」的安全移動上限。
     */
    _getSlideTailProgressCutoffs(bPath, radius, fullQ) {
        const lastArea = (Array.isArray(fullQ) && fullQ.length > 0) ? fullQ[fullQ.length - 1] : null;
        const endAreas = (lastArea && Array.isArray(lastArea.areas)) ? lastArea.areas : null;
        if (!bPath || !endAreas || endAreas.length === 0 || !(bPath.totalLength > 0)) {
            return { pPreTail: 1, pTailEnter: 1 };
        }

        const endKey = endAreas.join(',');
        const cached = this._slideCutoffCache.get(bPath);
        if (cached && Math.abs(cached.radius - radius) < 1e-6 && cached.endKey === endKey) {
            return cached;
        }

        const samples = 64;
        let kEnter = samples;
        let foundAtEnd = false;
        for (let k = samples; k >= 0; k--) {
            const pt = bPath.getPointAt(k / samples);
            const covered = getSensorsInRadius(pt.x, pt.y, radius);
            let hitsEnd = false;
            if (covered) {
                for (let j = 0; j < endAreas.length; j++) {
                    if (covered.has(endAreas[j])) {
                        hitsEnd = true;
                        break;
                    }
                }
            }
            if (k === samples) {
                if (!hitsEnd) break;
                foundAtEnd = true;
                kEnter = samples;
            } else if (hitsEnd) {
                kEnter = k;
            } else {
                break;
            }
        }

        const res = foundAtEnd
            ? {
                radius,
                endKey,
                pTailEnter: kEnter / samples,
                pPreTail: Math.max(0, (kEnter - 1) / samples),
            }
            : { radius, endKey, pTailEnter: 1, pPreTail: 1 };
        this._slideCutoffCache.set(bPath, res);
        return res;
    }

    /**
     * 檢查滑星目前的隊首區是否不可跳過、尚未完成，且其感應區仍被非滑星音符（Tap／Touch／Hold／滑星頭）佔用。
     * @param {Array<Array<Object>>} queues
     * @returns {boolean}
     */
    _isSlideBlockedByPinnedSensor(queues) {
        for (let b = 0; b < queues.length; b++) {
            const queue = queues[b];
            if (!queue || queue.length < 2) continue;
            const first = queue[0];
            if (!first || first.isSkippable || first.isFinished || !first.areas) continue;
            for (let i = 0; i < first.areas.length; i++) {
                if (this._pinnedSensorsThisTick.has(first.areas[i])) {
                    return true;
                }
            }
        }
        return false;
    }

    /**
     * 無輔助模式的劃星步調：每格最多前進一個判定區，避免手指在兩次取樣之間跨過整區。
     * 跟不上星星時只會晚到，是否仍在容許範圍由判定引擎決定。
     * @param {boolean} [holdPos=false] 隊首不可跳區仍被非滑星佔用時，暫停推進並停在原區
     * @returns {number} 手指在該段星星上的時間位置（秒）
     */
    _paceSlideFinger(note, slideT, arriveEndTime, globalTime, holdPos = false) {
        const pace = this._slidePaceMap.get(note);
        if (!pace) {
            this._slidePaceMap.set(note, { fingerT: 0, globalTime, arrived: false, holdOneTick: false, pendingHit: false });
            return 0;
        }
        if (holdPos) {
            pace.globalTime = globalTime;
            return pace.fingerT;
        }
        if (pace.holdOneTick) {
            pace.holdOneTick = false;
            pace.globalTime = globalTime;
            return pace.fingerT;
        }
        const dt = Math.max(0, globalTime - pace.globalTime);
        if (pace.arrived) {
            pace.fingerT += dt;
        } else {
            const fullQ = note._fullJudgeQueue;
            const path = getSlideBranchPath(note);
            const { curIdx } = getSlideStepState(fullQ, path, pace.fingerT / arriveEndTime);
            const nextAreaProgress = getSlideStepThresholds(fullQ, path)[curIdx + 1] ?? 1;
            // 微量補正避免浮點誤差讓手指停在界線前
            pace.fingerT = Math.min(slideT, arriveEndTime, nextAreaProgress * arriveEndTime + 1e-9);
            pace.arrived = pace.fingerT >= arriveEndTime;
        }
        pace.globalTime = globalTime;
        return pace.fingerT;
    }

    update({
        globalTime,
        notes = [],
        playing,
        timeControlSliding,
        onHit = null,
        forcePerfect = true,
        randomOffset = 0,
        useButton = true,
        virtualFinger = true,
        virtualFingerRadius = 3.6,
        unlockHoldLock = false,
        assist = true, // 示範用輔助：套用 Tap/Hold/Touch 的 forcePerfect / randomOffset；Slide 維持真實判定不強制補完
        slideGroups = null, // 相同的 Slide 共用一根手指，見 slideGroups.js
    }) {
        const hitDiffOverride = (lateSec) => (assist ? (forcePerfect ? 0 : lateSec + randomOffset) : null);
        this.activeSensors.clear();
        this._slideReleasedThisTick.clear();
        this._pinnedSensorsThisTick.clear();
        this._deferredSlides.length = 0;
        this.virtualFingers.length = 0;
        this.slideQueue.length = 0;
        if (!playing || timeControlSliding) return;

        if (this._notesRef !== notes || globalTime < this._lastGlobalTime - 0.05) {
            this._notesRef = notes;
            this._slideCircleSensorsMap = new WeakMap();
            this._slideOffsetMap = new WeakMap();
            this._slidePaceMap = new WeakMap();
            this._scanCursor = 0;
            this._activeHolds.length = 0;
            this._activeHoldSet.clear();
            this._activeSlides.length = 0;
            this._activeSlideSet.clear();
        }
        this._lastGlobalTime = globalTime;

        const touchDur = this._simulatTouchDuration;
        const vfEnabled = Boolean(virtualFinger);
        const vfRadius = Math.max(0, Number.isFinite(virtualFingerRadius) ? virtualFingerRadius : 3.6);
        const drawRadius = Math.max(1.2, vfRadius);

        let holdingOuterMask = 0;
        let holdingOuterKMask = 0;
        let holdingOuterAMask = 0;
        this._holdingTouchSet.clear();

        const pickOuterInputButton = (pos, defaultUseButton) => {
            if (!unlockHoldLock) return defaultUseButton;
            const bit = 1 << pos;
            const isKHeld = (holdingOuterKMask & bit) !== 0;
            const isAHeld = (holdingOuterAMask & bit) !== 0;
            if (defaultUseButton && isKHeld && !isAHeld) return false;
            if (!defaultUseButton && isAHeld && !isKHeld) return true;
            return defaultUseButton;
        };

        const simulateNote = (note) => {
            const noteT = note.time - globalTime;
            const noteType = note.type;
            const isHoldNote = (note.isHold || noteType === 'hold' || (note.holdDuration !== undefined && note.holdDuration > 0));
            const slideDelay = note.slideDelay ?? 0;
            const slideDuration = note.slideDuration ?? 0;

            // 1. Tap / Star / 普通 Touch：在擊中時刻產生感應器輸入並觸發判定
            if (!isHoldNote && (noteType === 'tap' || noteType === 'touch')) {
                const isTouch = (noteType === 'touch');
                const isOuterOccupied = !isTouch && ((holdingOuterMask & (1 << note.pos)) !== 0);
                const noteUseButton = isTouch ? false : (isOuterOccupied ? pickOuterInputButton(note.pos, useButton) : useButton);
                const sensorId = isTouch
                    ? (note._tSensor || (note._tSensor = (note.touchPos === 'C' ? 'C' : (note.touchPos + note.pos))))
                    : (noteUseButton ? (note._kSensor || (note._kSensor = 'K' + note.pos)) : (note._aSensor || (note._aSensor = 'A' + note.pos)));
                if (noteT <= 0 && -noteT <= touchDur) {
                    this.activeSensors.add(sensorId);
                    this._pinnedSensorsThisTick.add(sensorId);

                    if (vfEnabled) {
                        const pos = this._getFingerPos(note, noteUseButton, isTouch);
                        const isBtnFinger = !isTouch && noteUseButton;
                        this.virtualFingers.push({
                            x: pos.x,
                            y: pos.y,
                            radius: drawRadius,
                            kind: noteType,
                            isButton: isBtnFinger,
                        });
                        if (!isBtnFinger && vfRadius > 0) {
                            const covered = getSensorsInRadius(pos.x, pos.y, vfRadius);
                            if (covered) {
                                for (const s of covered) {
                                    this.activeSensors.add(s);
                                    this._pinnedSensorsThisTick.add(s);
                                }
                            }
                        }
                    }

                    if (!note.triggered && onHit) {
                        const isOccupiedByHolding = isTouch
                            ? this._holdingTouchSet.has(sensorId)
                            : isOuterOccupied;

                        if (!isOccupiedByHolding || unlockHoldLock) {
                            onHit(sensorId, hitDiffOverride(-noteT));
                        }
                    }
                }
            }

            // 2. Hold & TouchHold：在到達時刻觸發判定，並在長按期間持續產生感應器輸入
            if (isHoldNote) {
                const isTouch = (noteType === 'touch');
                if (!note.triggered) {
                    note._simplayUseButton = isTouch ? false : pickOuterInputButton(note.pos, useButton);
                }
                const holdUseButton = isTouch ? false : (note._simplayUseButton ?? useButton);
                const sensorId = isTouch
                    ? (note._tSensor || (note._tSensor = (note.touchPos === 'C' ? 'C' : (note.touchPos + note.pos))))
                    : (holdUseButton ? (note._kSensor || (note._kSensor = 'K' + note.pos)) : (note._aSensor || (note._aSensor = 'A' + note.pos)));
                const holdEnd = Math.max(note.holdDuration ?? 0, touchDur);

                if (noteT <= 0 && -noteT <= holdEnd) {
                    this.activeSensors.add(sensorId);
                    this._pinnedSensorsThisTick.add(sensorId);

                    if (vfEnabled) {
                        const pos = this._getFingerPos(note, holdUseButton, isTouch);
                        const isBtnFinger = !isTouch && holdUseButton;
                        this.virtualFingers.push({
                            x: pos.x,
                            y: pos.y,
                            radius: drawRadius,
                            kind: isTouch ? 'touchhold' : 'hold',
                            isButton: isBtnFinger,
                        });
                        if (!isBtnFinger && vfRadius > 0) {
                            const covered = getSensorsInRadius(pos.x, pos.y, vfRadius);
                            if (covered) {
                                for (const s of covered) {
                                    this.activeSensors.add(s);
                                    this._pinnedSensorsThisTick.add(s);
                                }
                            }
                        }
                    }
                }
                if (!note.triggered && noteT <= 0 && -noteT <= holdEnd && onHit) {
                    onHit(sensorId, hitDiffOverride(-noteT));
                }
                if (note.triggered && !note.holdFinish && note.isHolding && globalTime < note.time + (note.holdDuration ?? 0)) {
                    if (isTouch) {
                        this._holdingTouchSet.add(sensorId);
                    } else {
                        const bit = 1 << note.pos;
                        holdingOuterMask |= bit;
                        if (holdUseButton) {
                            holdingOuterKMask |= bit;
                        } else {
                            holdingOuterAMask |= bit;
                        }
                    }
                }
            }

            // 3. Slide：使用隊列與虛擬手指圓形採樣解決劃軌判定與感應區輸入
            if (noteType === 'slide') {
                // 頭部點擊感應：無頭 slide (? / !) 不在頭部位置點擊或顯示點擊手指
                const isHeadPart = (note.firstSlide || !note.prevSlide) && !note.hideHead && !note.noHead && !note.isHeadless;
                const slideT = -noteT - slideDelay;
                if (isHeadPart && noteT <= 0 && -noteT <= touchDur) {
                    const headSensorId = useButton ? (note._kSensor || (note._kSensor = 'K' + note.pos)) : (note._aSensor || (note._aSensor = 'A' + note.pos));
                    this.activeSensors.add(headSensorId);
                    this._pinnedSensorsThisTick.add(headSensorId);
                    if (vfEnabled && slideT <= 0) {
                        const headPos = this._getFingerPos(note, useButton, false);
                        this.virtualFingers.push({
                            x: headPos.x,
                            y: headPos.y,
                            radius: drawRadius,
                            kind: 'slideHead',
                            isButton: Boolean(useButton),
                        });
                        if (!useButton && vfRadius > 0) {
                            const covered = getSensorsInRadius(headPos.x, headPos.y, vfRadius);
                            if (covered) {
                                for (const s of covered) {
                                    this.activeSensors.add(s);
                                    this._pinnedSensorsThisTick.add(s);
                                }
                            }
                        }
                    }
                    if (!note.headTriggered && !note.triggered) {
                        note.headTriggered = true;
                        note.triggered = true;
                        note.triggeredTime = note.time;
                    }
                }

                // 劃軌判定感應模擬（虛擬手指圓形擴張採樣 / 隊列回退）
                if (slideDuration > 0) {
                    if (note.slideFinish) {
                        return;
                    }
                    // 只要手指已滑到前段終點就接續下一段，前段是否完成交由判定引擎決定
                    if (note.prevSlide && !note.prevSlide.slideFinish
                        && !this._slidePaceMap.get(note.prevSlide)?.arrived) {
                        return;
                    }

                    let slideOffset = 0;
                    if (!forcePerfect) {
                        const offsetKey = note.chainLeader || note;
                        if (this._slideOffsetMap.has(offsetKey)) {
                            slideOffset = this._slideOffsetMap.get(offsetKey);
                        } else {
                            slideOffset = randomOffset;
                            this._slideOffsetMap.set(offsetKey, slideOffset);
                        }
                    }

                    const queues = ensureSlideJudgeQueues(note);
                    const isGroupPartEnd = note.lastSlide || !note.nextSlide;
                    const tableConst = note.tableConst ?? 0.18;
                    const arriveEndTime = Math.max(0.001, isGroupPartEnd ? (slideDuration * (1 - tableConst)) : slideDuration);
                    const touchHoldEnd = isGroupPartEnd ? 0.08 : 0.02;
                    const starSlideT = slideT - slideOffset;
                    const waitOnPinned = vfEnabled && starSlideT >= 0 && this._isSlideBlockedByPinnedSensor(queues);
                    const effectiveSlideT = (starSlideT < 0)
                        ? starSlideT
                        : this._paceSlideFinger(note, starSlideT, arriveEndTime, globalTime, waitOnPinned);

                    if (effectiveSlideT >= 0 && effectiveSlideT <= arriveEndTime + touchHoldEnd) {
                        this.slideQueue.push(note);
                        const totalCount = note._totalAreasCount || 1;
                        const progress = Math.min(1, Math.max(0, effectiveSlideT / arriveEndTime));
                        const holdFrac = touchHoldEnd > 0
                            ? Math.min(1, Math.max(0, (effectiveSlideT - arriveEndTime) / touchHoldEnd))
                            : 1;
                        const branchCount = queues.length;

                        let handledByVirtualFinger = false;
                        if (vfEnabled) {
                            const sampledSensors = new Set();
                            let hasPath = false;

                            for (let b = 0; b < branchCount; b++) {
                                const bPath = getSlideBranchPath(note, b, branchCount);
                                if (!bPath || typeof bPath.getPointAt !== 'function') continue;
                                hasPath = true;
                                const branchRadius = (note.isWifi && branchCount === 3 && b !== 1)
                                    ? Math.max(0.5, vfRadius * 0.5)
                                    : vfRadius;
                                const fullQ = (note._fullJudgeQueues && note._fullJudgeQueues[b])
                                    ? note._fullJudgeQueues[b]
                                    : (note._fullJudgeQueue || queues[b]);
                                const { pPreTail, pTailEnter } = this._getSlideTailProgressCutoffs(bPath, branchRadius, fullQ);
                                const fingerProgress = (effectiveSlideT < arriveEndTime)
                                    ? (progress * pPreTail)
                                    : (pTailEnter + (1 - pTailEnter) * holdFrac);

                                const pt = bPath.getPointAt(fingerProgress);
                                this.virtualFingers.push({
                                    x: pt.x,
                                    y: pt.y,
                                    radius: Math.max(1.2, branchRadius),
                                    kind: note.isWifi ? 'wifi' : 'slide',
                                    isButton: false,
                                });
                                const covered = getSensorsInRadius(pt.x, pt.y, branchRadius);
                                if (covered) {
                                    for (const s of covered) sampledSensors.add(s);
                                }
                            }

                            if (hasPath && sampledSensors.size > 0) {
                                handledByVirtualFinger = true;
                                let prevSet = this._slideCircleSensorsMap.get(note);
                                if (!prevSet) {
                                    prevSet = new Set();
                                    this._slideCircleSensorsMap.set(note, prevSet);
                                }
                                for (const s of prevSet) {
                                    if (!sampledSensors.has(s)) {
                                        this._slideReleasedThisTick.add(s);
                                    }
                                }
                                for (const s of sampledSensors) {
                                    this.activeSensors.add(s);
                                    if (!prevSet.has(s) && onHit) {
                                        onHit(s);
                                    }
                                }
                                prevSet.clear();
                                for (const s of sampledSensors) {
                                    prevSet.add(s);
                                }

                                // 半徑為 0 時於終點補充確保末區完成
                                if (vfRadius === 0 && progress >= 1.0) {
                                    for (let b = 0; b < branchCount; b++) {
                                        const queue = queues[b];
                                        if (!queue || queue.length === 0) continue;
                                        const lastArea = queue[queue.length - 1];
                                        if (lastArea && lastArea.areas) {
                                            for (let s = 0; s < lastArea.areas.length; s++) {
                                                this.activeSensors.add(lastArea.areas[s]);
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        if (!handledByVirtualFinger) {
                            if (totalCount <= 1) {
                                if (progress >= 1.0) {
                                    for (let b = 0; b < queues.length; b++) {
                                        const q = queues[b];
                                        if (q.length > 0) {
                                            const area = q[0];
                                            if (area && area.areas) {
                                                for (let s = 0; s < area.areas.length; s++) {
                                                    this.activeSensors.add(area.areas[s]);
                                                }
                                                if (!note._singleAreaTriggered && onHit) {
                                                    note._singleAreaTriggered = true;
                                                    for (let s = 0; s < area.areas.length; s++) {
                                                        onHit(area.areas[s]);
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            } else {
                                const repBranchIdx = (branchCount === 3) ? 1 : 0;
                                const repQueue = queues[repBranchIdx];
                                const repFullQ = (note._fullJudgeQueues && note._fullJudgeQueues[repBranchIdx])
                                    ? note._fullJudgeQueues[repBranchIdx]
                                    : (note._fullJudgeQueue || repQueue);
                                const repPath = getSlideBranchPath(note, repBranchIdx, branchCount);
                                const repState = getSlideStepState(repFullQ, repPath, progress);
                                const pace = this._slidePaceMap.get(note);

                                // 跨區時空出一格放開上一區，避免交叉滑星互相按住對方的不可跳過感應區
                                if (note._lastSimStepIdx !== undefined && repState.curIdx > note._lastSimStepIdx) {
                                    const prevStepIdx = note._lastSimStepIdx;
                                    for (let b = 0; b < branchCount; b++) {
                                        const queue = queues[b];
                                        const fullQ = (note._fullJudgeQueues && note._fullJudgeQueues[b]) ? note._fullJudgeQueues[b] : (note._fullJudgeQueue || queue);
                                        const prevArea = fullQ?.[prevStepIdx];
                                        if (prevArea?.areas) {
                                            for (let s = 0; s < prevArea.areas.length; s++) {
                                                this._slideReleasedThisTick.add(prevArea.areas[s]);
                                            }
                                        }
                                    }
                                    note._lastSimStepIdx = repState.curIdx;
                                    if (pace) {
                                        pace.holdOneTick = true;
                                        pace.pendingHit = true;
                                    }
                                    return;
                                }

                                if (note._lastSimStepIdx !== repState.curIdx || pace?.pendingHit) {
                                    note._lastSimStepIdx = repState.curIdx;
                                    if (pace) pace.pendingHit = false;
                                    if (onHit) {
                                        for (let b = 0; b < branchCount; b++) {
                                            const queue = queues[b];
                                            const fullQ = (note._fullJudgeQueues && note._fullJudgeQueues[b]) ? note._fullJudgeQueues[b] : (note._fullJudgeQueue || queue);
                                            const bPath = getSlideBranchPath(note, b, branchCount);
                                            const bState = (b === repBranchIdx) ? repState : getSlideStepState(fullQ, bPath, progress);
                                            if (bState.curIdx < fullQ.length) {
                                                const stepArea = fullQ[bState.curIdx];
                                                if (stepArea && stepArea.areas) {
                                                    for (let s = 0; s < stepArea.areas.length; s++) {
                                                        onHit(stepArea.areas[s]);
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }

                                for (let b = 0; b < branchCount; b++) {
                                    const queue = queues[b];
                                    if (!queue || queue.length === 0) continue;

                                    const fullQ = (note._fullJudgeQueues && note._fullJudgeQueues[b]) ? note._fullJudgeQueues[b] : (note._fullJudgeQueue || queue);
                                    const branchTotal = fullQ.length;
                                    const processedCount = branchTotal - queue.length;
                                    const bPath = getSlideBranchPath(note, b, branchCount);
                                    const { curIdx } = (b === repBranchIdx)
                                        ? repState
                                        : getSlideStepState(fullQ, bPath, progress);

                                    if (curIdx >= processedCount && curIdx < branchTotal) {
                                        const currentArea = fullQ[curIdx];
                                        if (currentArea && currentArea.areas) {
                                            for (let s = 0; s < currentArea.areas.length; s++) {
                                                this.activeSensors.add(currentArea.areas[s]);
                                            }
                                        }
                                    }

                                    if (progress >= 1.0) {
                                        if (branchTotal - 1 >= processedCount) {
                                            const lastArea = fullQ[branchTotal - 1];
                                            if (lastArea && lastArea.areas) {
                                                for (let s = 0; s < lastArea.areas.length; s++) {
                                                    this.activeSensors.add(lastArea.areas[s]);
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        };

        /** 同組 Slide 的手指完全重疊，每一步只移動一次；同一個感應區一步內最多打中一個音符，重複觸碰沒有作用 */
        const processNote = (note) => {
            const group = (slideGroups && note.type === 'slide') ? note._slideGroup : null;
            if (!group) {
                simulateNote(note);
            } else if (group.fingerPass !== slideGroups.pass) {
                group.fingerPass = slideGroups.pass;
                simulateNote(group.rep);
            }
        };

        // 先處理已移出掃描游標的長 Hold（持續產生感應器輸入並彙整長按遮罩，避免中途放開）
        for (let hIdx = this._activeHolds.length - 1; hIdx >= 0; hIdx--) {
            const h = this._activeHolds[hIdx];
            const hEnd = Math.max(h.holdDuration ?? 0, touchDur);
            if (h.holdFinish || h.isMine || globalTime > h.time + hEnd + 0.1) {
                this._activeHoldSet.delete(h);
                this._activeHolds.splice(hIdx, 1);
            } else {
                processNote(h);
            }
        }

        // 先收集已移出掃描游標的長 Slide，待非滑星（Tap／Touch／Hold）皆登記完佔用感應區後再統一推進
        for (let sIdx = this._activeSlides.length - 1; sIdx >= 0; sIdx--) {
            const sn = this._activeSlides[sIdx];
            const paced = (slideGroups && sn._slideGroup) ? sn._slideGroup.rep : sn;
            const sOff = !forcePerfect ? Math.max(0, this._slideOffsetMap.get(paced.chainLeader || paced) || 0) : 0;
            const sEnd = sn.time + (sn.slideDelay ?? 0) + (sn.slideDuration ?? 0) + ((sn.lastSlide || !sn.nextSlide) ? 0.08 : 0.02) + sOff + 0.7; // 保留到判定窗結束，讓晚到的手指滑完
            if (sn.slideFinish || sn.isMine || globalTime > sEnd) {
                this._activeSlideSet.delete(sn);
                this._activeSlides.splice(sIdx, 1);
            } else {
                this._deferredSlides.push(sn);
            }
        }

        // 先收錄掃描視窗內將要遇到的 Hold / Slide 狀態（包含已觸發或即將在本幀觸發後供同幀其他音符檢查）
        let canAdvanceCursor = true;
        const notesLen = notes.length;

        for (let i = this._scanCursor; i < notesLen; i++) {
            const note = notes[i];
            const noteT = note.time - globalTime;

            // 若音符還在判定視窗未來的時間之後，後續音符都在更遠未來，提前結束檢查
            if (noteT > 0.5) break;

            // Mine 音符不需任何模擬按壓，直接放行游標
            if (note.isMine) {
                if (canAdvanceCursor) {
                    this._scanCursor = i + 1;
                }
                continue;
            }

            const noteType = note.type;
            const isHoldNote = (note.isHold || noteType === 'hold' || (note.holdDuration !== undefined && note.holdDuration > 0));
            const slideDelay = note.slideDelay ?? 0;
            const slideDuration = note.slideDuration ?? 0;
            const touchHoldEnd = (note.lastSlide || !note.nextSlide) ? 0.08 : 0.02;
            const slideSpanExt = (noteType === 'slide') ? 0.8 : 0.1;
            const maxActiveSpan = isHoldNote
                ? Math.max(note.holdDuration ?? 0, touchDur) + 0.1
                : (noteType === 'slide' ? (slideDelay + slideDuration + touchHoldEnd + slideSpanExt) : (touchDur + 0.1));

            const isPastDone = (globalTime > note.time + maxActiveSpan) &&
                (noteType === 'slide' ? (note.slideFinish || slideDuration <= 0) : (note.triggered || -noteT > touchDur));

            if (canAdvanceCursor) {
                if (isPastDone) {
                    this._scanCursor = i + 1;
                    continue;
                }
                if (isHoldNote && noteT < -0.5) {
                    if (!this._activeHoldSet.has(note)) {
                        this._activeHoldSet.add(note);
                        this._activeHolds.push(note);
                    }
                    this._scanCursor = i + 1;
                } else if (noteType === 'slide' && noteT < -0.5) {
                    if (!this._activeSlideSet.has(note)) {
                        this._activeSlideSet.add(note);
                        this._activeSlides.push(note);
                    }
                    this._scanCursor = i + 1;
                } else {
                    canAdvanceCursor = false;
                }
            }

            if (noteType === 'slide') {
                this._deferredSlides.push(note);
            } else {
                processNote(note);
            }
        }

        // 所有非滑星音符已登記 _pinnedSensorsThisTick，此時再執行滑星推進
        for (let sIdx = 0; sIdx < this._deferredSlides.length; sIdx++) {
            processNote(this._deferredSlides[sIdx]);
        }

        // 若有滑星在本格離開某個仍被其他滑星重疊按住的感應區，短暫放開一格再於下格恢復觸發，
        // 避免互相交叉的滑星彼此鎖死對方的不可跳過感應區（不影響 Hold／Tap／Touch）
        if (this._slideReleasedThisTick.size > 0) {
            for (const s of this._slideReleasedThisTick) {
                if (!this._pinnedSensorsThisTick.has(s)) {
                    this.activeSensors.delete(s);
                }
            }
        }
    }
}

