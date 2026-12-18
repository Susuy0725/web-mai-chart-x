import { getNoteBaseScores, resolvePlayScoreTotals, calcAchievement } from './noteScore.js';
import { buildBpmTimeline, beatWindowToTimeRange } from './chartGeometry.js';

function binarySearchLowerBound(arr, val) {
    let low = 0, high = arr.length;
    while (low < high) {
        const mid = (low + high) >>> 1;
        if (arr[mid] < val) low = mid + 1;
        else high = mid;
    }
    return low;
}

function binarySearchUpperBound(arr, val) {
    let low = 0, high = arr.length;
    while (low < high) {
        const mid = (low + high) >>> 1;
        if (arr[mid] <= val) low = mid + 1;
        else high = mid;
    }
    return low;
}

/**
 * 取得 Slide 的純幾何軌道識別鍵
 * @param {Object} s
 * @returns {string}
 */
export function getSlideTrackKey(s) {
    return `${s.pos}_${s.slideType}_${s.slideMid ?? ''}_${s.slideEnd}`;
}

function getSlideVisualTrackKey(s) {
    const flags = (s.isMine ? 1 : 0) | (s.isBreak ? 2 : 0) | (s.isDouble ? 4 : 0) | (s.isIllegal ? 8 : 0);
    return `${s.pos}_${s.slideType}_${s.slideMid ?? ''}_${s.slideEnd}_${flags}_${s.color || ''}`;
}

function isSlideStarActiveAt(s, globalTime) {
    const start = s.time + (s.slideDelay ?? 0);
    const end = start + (s.slideDuration ?? 0);
    if (globalTime >= start && globalTime < end) return true;
    if (!s.hideHead && globalTime >= s.time && globalTime < start) return true;
    if (s.lastSlide && !s.slideFinish && globalTime >= start) return true;
    return false;
}

/**
 * 依據 maxSlideCount 進行智慧型 Slide 剔除：
 * 1. 未超出上限時全部保留。
 * 2. 超出上限時，維持嚴格由早到晚且與 globalTime 無關的軌道保留順序：
 *    - 第一輪優先保留每條不同外觀與幾何軌道的最早出現項。
 *    - 第二輪由早到晚補滿剩餘名額，確保 Mine Slide 等軌道在播放期間完全不會因剔除變動而閃爍、跳層或突然消失。
 * 3. 若提供 globalTime，將「被剔除但當下正顯示星頭或待結算尾段 (`lastSlide`)」的分段單獨收集至
 *    `slideBucket._culledStars`，供渲染器僅繪製星頭與結算判定，不額外繪製軌道。
 * 4. 最終維持降序（時間靠後在前先畫、靠前在後蓋於頂層）的渲染順序。
 * @param {Array<Object>} slideBucket
 * @param {number} maxSlideCount
 * @param {number|null} [globalTime=null]
 */
export function cullSlideBucket(slideBucket, maxSlideCount, globalTime = null) {
    if (!Array.isArray(slideBucket)) return;
    if (slideBucket._culledStars) {
        slideBucket._culledStars.length = 0;
    }
    const limit = Math.max(0, Math.floor(maxSlideCount ?? 500));
    const len = slideBucket.length;
    if (len <= limit) return;
    if (limit === 0) {
        slideBucket.length = 0;
        return;
    }

    // 僅以獨立索引陣列依開始滑動時間 (note.time + slideDelay) 由早到晚排序作為「挑選優先序」，
    // 不更動 slideBucket 原本由後往前的圖層順序，避免超過／跌回 maxSlideCount 時整張畫面的圖層突然翻轉
    const order = new Int32Array(len);
    for (let i = 0; i < len; i++) order[i] = i;
    order.sort((ia, ib) => {
        const a = slideBucket[ia];
        const b = slideBucket[ib];
        const diff = (a.time + (a.slideDelay ?? 0)) - (b.time + (b.slideDelay ?? 0));
        return diff !== 0 ? diff : (ib - ia);
    });

    const keepFlags = new Uint8Array(len);
    const seenTracks = new Set();
    let kept = 0;

    // 第一輪：依開始時間由早到晚優先保留每條不同外觀與幾何軌道的最早出現項
    for (let k = 0; k < len; k++) {
        const idx = order[k];
        const key = getSlideVisualTrackKey(slideBucket[idx]);
        if (!seenTracks.has(key)) {
            seenTracks.add(key);
            keepFlags[idx] = 1;
            kept++;
            if (kept >= limit) break;
        }
    }

    // 第二輪：若名額尚有剩餘，依開始時間由早到晚補回重複項
    if (kept < limit) {
        for (let k = 0; k < len; k++) {
            const idx = order[k];
            if (!keepFlags[idx]) {
                keepFlags[idx] = 1;
                kept++;
                if (kept >= limit) break;
            }
        }
    }

    // 依原本的 slideBucket 圖層順序原地壓縮，並把被剔除但當下活躍星頭／尾段收集到 _culledStars
    const hasTime = typeof globalTime === 'number' && Number.isFinite(globalTime);
    const culledStars = hasTime
        ? (slideBucket._culledStars || (slideBucket._culledStars = []))
        : null;
    let writeIdx = 0;
    for (let i = 0; i < len; i++) {
        const s = slideBucket[i];
        if (keepFlags[i]) {
            slideBucket[writeIdx++] = s;
        } else if (culledStars && isSlideStarActiveAt(s, globalTime)) {
            culledStars.push(s);
        }
    }
    slideBucket.length = writeIdx;
}

const SLOW_HISPEED_THRESHOLD = 0.25;
const TIME_FUNC_VIS_X_LIMIT = 4.3;

function calcPiecewiseSpeed(x) {
    if (x >= 1) return x * 0.8833 + 0.8167;
    if (x <= -1) return x * 0.8833 - 0.8167;
    return x * 1.7;
}

function calcNoteMaxVisT(noteType, speedCoeff, touchSpeedCoeff) {
    const effCoeff = noteType === 'touch' ? Math.abs(touchSpeedCoeff) : Math.abs(speedCoeff);
    return effCoeff > 1e-4 ? (TIME_FUNC_VIS_X_LIMIT / effCoeff + 0.2) : Infinity;
}

export class SimaiLogicControler {
    constructor() {
        this._buckets = { slide: [], tapnhold: [], touch: [] };
        this._visualBuckets = { slide: [], tapnhold: [], touch: [], tags: [] };
        this._noteQuantity = { slide: 0, tap: 0, hold: 0, touch: 0, break: 0 };
        this._result = {
            buckets: this._buckets,
            playCombo: 0,
            playScore: 0,
            visualBuckets: this._visualBuckets,
            noteQuantity: this._noteQuantity,
            nowIndex: 0
        };

        this.useLegacyScan = false;
        this._canOptimize = false;
        this._isSorted = true;
        this._preparedNotes = null;
        this._preparedPlayScoreRes = null;
        this._lastGlobalTime = -99999;
        this._noteTimes = new Float64Array(0);
        this._nonSlideTimes = new Float64Array(0);
        this._nonSlideIndexes = new Int32Array(0);
        this._comboTimes = new Float64Array(0);
        this._prefixNormalScores = new Float64Array(0);
        this._prefixBonusScores = new Float64Array(0);
        this._allPerfectScore = 0;
        this._breakBonusScore = 0;
        this._prefixBreak = new Int32Array(0);
        this._prefixHold = new Int32Array(0);
        this._prefixTap = new Int32Array(0);
        this._prefixTouch = new Int32Array(0);
        this._prefixSlide = new Int32Array(0);
        this._maxRetain = 10;
        this._minAbsHispeed = 1;
        this._slowFutureNotes = [];
        this._slowRenderFutureNotes = [];
        this._hasRenderDedup = false;
        this._renderIndices = new Int32Array(0);
        this._renderTimes = new Float64Array(0);
        this._noteSkipT = new Float32Array(0);
        this._noteRenderSkipT = new Float32Array(0);
        this._winCtx = {
            renderer: null,
            globalTime: 0,
            playing: false,
            timeControlSliding: false,
            settings: null,
            audioManager: null,
            skipAudioQueue: false,
            V: 0,
            visualMinTime: 0,
            visualMaxTime: 0,
            effectDecayTime: 0,
            hanabiEffectDecayTime: 0,
            middleDistance: 0,
            baseSpeed: 1,
            baseTouchSpeed: 1,
            baseSpeedCoeff: 1,
            baseTouchSpeedCoeff: 1,
            baseMaxVisNormal: 0,
            baseMaxVisSlide: 0,
            baseMaxVisTouch: 0,
        };
        this._bpmTimeline = null;
        this._bpmTimelineTagsRef = null;
        this._bpmTimelineCount = -1;
        this._bpmTimelineFallback = 120;
    }

    _getVisualTimeRange(settings, globalTime, V, decodedTags, clockBpm = 120) {
        const safeV = Number.isFinite(V) ? Math.max(0, V) : 0;
        if (settings?.displayMode === 'visual') {
            const fallback = (Number.isFinite(clockBpm) && clockBpm > 0) ? clockBpm : 120;
            const count = Array.isArray(decodedTags) ? decodedTags.length : -1;
            if (this._bpmTimelineTagsRef !== decodedTags || this._bpmTimelineCount !== count || this._bpmTimelineFallback !== fallback) {
                this._bpmTimeline = buildBpmTimeline(decodedTags, fallback);
                this._bpmTimelineTagsRef = decodedTags;
                this._bpmTimelineCount = count;
                this._bpmTimelineFallback = fallback;
            }
            return beatWindowToTimeRange(this._bpmTimeline, globalTime, safeV);
        }
        return { minTime: globalTime - safeV, maxTime: globalTime + safeV };
    }

    prepare(notes, playScoreRes) {
        this._preparedNotes = notes;
        this._preparedPlayScoreRes = playScoreRes;
        const len = notes ? notes.length : 0;
        if (len === 0) {
            this._canOptimize = false;
            this._minAbsHispeed = 1;
            this._slowFutureNotes = [];
            this._slowRenderFutureNotes = [];
            this._longDurationNotes = [];
            this._longRenderDurationNotes = [];
            this._hasRenderDedup = false;
            this._renderIndices = new Int32Array(0);
            this._renderTimes = new Float64Array(0);
            this._noteSkipT = new Float32Array(0);
            this._noteRenderSkipT = new Float32Array(0);
            return;
        }

        const noteTimes = new Float64Array(len);
        const noteSkipT = new Float32Array(len);
        const noteRenderSkipT = new Float32Array(len);
        let maxRetain = 0;
        let isSorted = true;
        let minAbsHispeed = 1;
        const slowFutureNotes = [];
        const longDurationNotes = [];

        for (let i = 0; i < len; i++) {
            const n = notes[i];
            noteTimes[i] = n.time;
            if (i > 0 && n.time < notes[i - 1].time) isSorted = false;

            const skipT = (n.holdDuration ?? 0) + (n.slideDuration ?? 0) + (n.slideDelay ?? 0) + (n.isMine ? (n.cullSkipExtend ?? 0) : 0);
            const renderSkipT = n.type === 'slide' ? ((n.slideDelay ?? 0) + (n.slideDuration ?? 0) + (n.isMine ? (n.cullSkipExtend ?? 0) : 0)) : skipT;
            noteSkipT[i] = skipT;
            noteRenderSkipT[i] = renderSkipT;
            if (renderSkipT > maxRetain) maxRetain = renderSkipT;
            if (skipT > 2.0) {
                longDurationNotes.push(i);
            }

            const hs = Math.abs(n.hispeed ?? 1);
            if (hs < SLOW_HISPEED_THRESHOLD) {
                slowFutureNotes.push(i);
            } else if (hs < minAbsHispeed) {
                minAbsHispeed = hs;
            }
        }

        this._isSorted = isSorted;
        this._noteTimes = noteTimes;
        this._noteSkipT = noteSkipT;
        this._noteRenderSkipT = noteRenderSkipT;
        this._maxRetain = maxRetain + 3.0; // 包含 decay 緩衝
        this._minAbsHispeed = minAbsHispeed;
        this._slowFutureNotes = slowFutureNotes;
        this._longDurationNotes = longDurationNotes;

        // 針對高密度同時間戳完全重疊且不透明的相同音符建立渲染代表索引（不影響 Combo／分數／物量計算）
        // - 同時間音符數 <= 16 時完整保留（例如 1w5*w5*w5*w5 等蓄意疊加透明度的 gimmick 全部顯示）
        // - 超高密度同時間堆疊（> 16 顆）時，依類型保留上限：Slide 最多 8 層（保留漸顯與光暈疊加）、Touch 最多 4 層、Tap/Hold 保留 1 層
        if (isSorted && len > 16) {
            const renderIdxList = [];
            const slowRenderList = [];
            const longRenderList = [];
            const seenAtTime = new Map();
            let groupStart = 0;

            while (groupStart < len) {
                const groupTime = notes[groupStart].time;
                let groupEnd = groupStart + 1;
                while (groupEnd < len && notes[groupEnd].time === groupTime) {
                    groupEnd++;
                }
                const groupSize = groupEnd - groupStart;

                if (groupSize <= 16) {
                    for (let i = groupStart; i < groupEnd; i++) {
                        const n = notes[i];
                        n._renderDupCount = 1;
                        const rPos = renderIdxList.length;
                        renderIdxList.push(i);
                        if (Math.abs(n.hispeed ?? 1) < SLOW_HISPEED_THRESHOLD) {
                            slowRenderList.push(rPos);
                        }
                        if (noteSkipT[i] > 2.0) {
                            longRenderList.push(rPos);
                        }
                    }
                } else {
                    seenAtTime.clear();
                    for (let i = groupStart; i < groupEnd; i++) {
                        const n = notes[i];
                        n._renderDupCount = 1;
                        // 半透明 <COLOR*RRGGBBAA> 音符疊加會影響透明度，不合併
                        const color = n.color || '';
                        const isTranslucent = color.length === 9 && color.slice(7).toLowerCase() !== 'ff';
                        if (!isTranslucent) {
                            const maxStack = n.type === 'slide' ? 8 : (n.type === 'touch' ? 4 : 1);
                            const sizeKey = Array.isArray(n.size) ? `${n.size[0]},${n.size[1]}` : (n.size ?? '');
                            const flags =
                                (n.isStar ? 1 : 0) |
                                (n.isMultiple ? 2 : 0) |
                                (n.isBreak ? 4 : 0) |
                                (n.isDouble ? 8 : 0) |
                                (n.isMine ? 16 : 0) |
                                (n.isEx ? 32 : 0) |
                                (n.isHanabi ? 64 : 0) |
                                (n.noHead ? 128 : 0) |
                                (n.hideHead ? 256 : 0) |
                                (n.firstSlide ? 512 : 0) |
                                (n.lastSlide ? 1024 : 0) |
                                (n.isIllegal ? 2048 : 0);
                            const dedupKey = n.type === 'slide'
                                ? `s|${n.pos}|${n.slideType || ''}|${n.slideMid ?? ''}|${n.slideEnd ?? ''}|${n.slideDelay ?? ''}|${n.slideDuration ?? ''}|${n.hispeed ?? 1}|${sizeKey}|${color}|${flags}`
                                : `${n.type}|${n.pos}|${n.touchPos || ''}|${n.holdDuration ?? ''}|${n.slideDuration ?? ''}|${n.hispeed ?? 1}|${sizeKey}|${color}|${flags}`;
                            let entry = seenAtTime.get(dedupKey);
                            if (entry) {
                                entry.count++;
                                if (entry.count > maxStack) {
                                    notes[entry.repIdx]._renderDupCount = (notes[entry.repIdx]._renderDupCount || 1) + 1;
                                    continue;
                                }
                            } else {
                                seenAtTime.set(dedupKey, { repIdx: i, count: 1 });
                            }
                        }
                        const rPos = renderIdxList.length;
                        renderIdxList.push(i);
                        if (Math.abs(n.hispeed ?? 1) < SLOW_HISPEED_THRESHOLD) {
                            slowRenderList.push(rPos);
                        }
                        if (noteSkipT[i] > 2.0) {
                            longRenderList.push(rPos);
                        }
                    }
                }
                groupStart = groupEnd;
            }
            if (renderIdxList.length < len) {
                const rLen = renderIdxList.length;
                const renderIndices = new Int32Array(rLen);
                const renderTimes = new Float64Array(rLen);
                for (let r = 0; r < rLen; r++) {
                    const origIdx = renderIdxList[r];
                    renderIndices[r] = origIdx;
                    renderTimes[r] = noteTimes[origIdx];
                }
                this._hasRenderDedup = true;
                this._renderIndices = renderIndices;
                this._renderTimes = renderTimes;
                this._slowRenderFutureNotes = slowRenderList;
                this._longRenderDurationNotes = longRenderList;
            } else {
                this._hasRenderDedup = false;
                this._renderIndices = new Int32Array(0);
                this._renderTimes = new Float64Array(0);
                this._slowRenderFutureNotes = [];
                this._longRenderDurationNotes = [];
            }
        } else {
            for (let i = 0; i < len; i++) {
                notes[i]._renderDupCount = 1;
            }
            this._hasRenderDedup = false;
            this._renderIndices = new Int32Array(0);
            this._renderTimes = new Float64Array(0);
            this._slowRenderFutureNotes = [];
            this._longRenderDurationNotes = [];
        }

        // Non-slide 音符，用於快速二分搜尋 nowIndex
        const nsTimes = [];
        const nsIndexes = [];
        for (let i = 0; i < len; i++) {
            const n = notes[i];
            if (n.type !== 'slide' && n.index !== undefined && n.index !== null) {
                nsTimes.push(n.time);
                nsIndexes.push(n.index);
            }
        }
        this._nonSlideTimes = new Float64Array(nsTimes);
        this._nonSlideIndexes = new Int32Array(nsIndexes);

        // 前綴和陣列建構 (Combo / NoteScore 整數分數 / noteQuantity)
        const { allPerfectScore, breakBonusScore } = resolvePlayScoreTotals(playScoreRes);
        this._allPerfectScore = allPerfectScore;
        this._breakBonusScore = breakBonusScore;
        const comboEvents = [];

        for (let i = 0; i < len; i++) {
            const n = notes[i];
            const noteType = n.type;
            const skipT = (n.holdDuration ?? 0) + (n.slideDuration ?? 0) + (n.slideDelay ?? 0) + (n.isMine ? (n.cullSkipExtend ?? 0) : 0);

            let counts = false;
            let finishTime = n.time;

            if (noteType === 'slide') {
                if (n.lastSlide) {
                    counts = true;
                    finishTime = n.time + skipT;
                }
            } else if (noteType === 'hold') {
                counts = true;
                finishTime = n.time + skipT;
            } else if (noteType === 'touch' && n.holdDuration !== undefined) {
                counts = true;
                finishTime = n.time + skipT;
            } else {
                counts = true;
                finishTime = n.time;
            }

            if (counts) {
                const { normalMax, bonusMax } = getNoteBaseScores(n);
                comboEvents.push({
                    time: finishTime,
                    origIndex: i,
                    isBreak: !!n.isBreak,
                    isHold: !!n.isHold,
                    type: noteType,
                    normalInc: normalMax,
                    bonusInc: bonusMax,
                });
            }
        }

        comboEvents.sort((a, b) => a.time === b.time ? a.origIndex - b.origIndex : a.time - b.time);

        const evCount = comboEvents.length;
        this._comboTimes = new Float64Array(evCount);
        this._prefixNormalScores = new Float64Array(evCount + 1);
        this._prefixBonusScores = new Float64Array(evCount + 1);
        this._prefixBreak = new Int32Array(evCount + 1);
        this._prefixHold = new Int32Array(evCount + 1);
        this._prefixTap = new Int32Array(evCount + 1);
        this._prefixTouch = new Int32Array(evCount + 1);
        this._prefixSlide = new Int32Array(evCount + 1);

        let curNormalScore = 0;
        let curBonusScore = 0;
        let curBreak = 0, curHold = 0, curTap = 0, curTouch = 0, curSlide = 0;

        for (let i = 0; i < evCount; i++) {
            const ev = comboEvents[i];
            this._comboTimes[i] = ev.time;
            curNormalScore += ev.normalInc;
            curBonusScore += ev.bonusInc;
            if (ev.isBreak) curBreak++;
            else if (ev.isHold) curHold++;
            else if (ev.type === 'slide') curSlide++;
            else if (ev.type === 'touch') curTouch++;
            else curTap++;

            this._prefixNormalScores[i + 1] = curNormalScore;
            this._prefixBonusScores[i + 1] = curBonusScore;
            this._prefixBreak[i + 1] = curBreak;
            this._prefixHold[i + 1] = curHold;
            this._prefixTap[i + 1] = curTap;
            this._prefixTouch[i + 1] = curTouch;
            this._prefixSlide[i + 1] = curSlide;
        }

        this._canOptimize = isSorted;
    }

    resetAudioFlags(notes, globalTime) {
        const lookAhead = 0.1;
        for (let i = 0; i < notes.length; i++) {
            const n = notes[i];
            const skipT = (n.holdDuration ?? 0) + (n.slideDuration ?? 0) + (n.slideDelay ?? 0) + (n.isMine ? (n.cullSkipExtend ?? 0) : 0);
            const startTargetT = n.time + (n.slideDelay ?? 0);
            n._startEffectPlayed = (startTargetT - globalTime <= lookAhead);
            const endTargetT = n.time + skipT;
            n._endEffectPlayed = (endTargetT - globalTime <= lookAhead);
            if (n.time - globalTime > 0 && n._riserActive) {
                n._riserActive = false;
            }
        }
    }

    get(params) {
        if (this.useLegacyScan || !this._canOptimize) {
            return this.getLegacy(params);
        }
        if (this._preparedNotes !== params.notes || this._preparedPlayScoreRes !== params.playScoreRes) {
            this.prepare(params.notes, params.playScoreRes);
            if (!this._canOptimize) {
                return this.getLegacy(params);
            }
        }
        return this.getOptimized(params);
    }

    getOptimized(params) {
        const {
            renderer,
            globalTime,
            realTime,
            musicDelay,
            playing,
            timeControlSliding,
            readyBeat,
            clockBpm = 60,
            playedClock,
            settings = {},
            visualHeight,
            notes = [],
            decodedTags,
            nowIndex,
            skipAudioQueue = false,
            audioManager,
        } = params;

        const validVisualHeight = (typeof visualHeight === 'number' && Number.isFinite(visualHeight)) ? Math.max(0, visualHeight) : 0;
        const zoom = (settings.visualZoom && Number.isFinite(settings.visualZoom) && settings.visualZoom > 0) ? settings.visualZoom : 1;
        const V = validVisualHeight / zoom;
        const effectDecayTime = settings.effectDecayTime;
        const hanabiEffectDecayTime = settings.hanabiEffectDecayTime;
        const maxSlideCount = settings.maxSlideCount;
        const middleDistance = settings.middleDistance;
        const notesLength = notes.length;

        let curNowIndex = nowIndex;
        if (notesLength > 0 && notes[0] && realTime < notes[0].time) {
            curNowIndex = 0;
        } else if (this._nonSlideTimes.length > 0) {
            const targetT = realTime - musicDelay;
            const idx = binarySearchUpperBound(this._nonSlideTimes, targetT) - 1;
            if (idx >= 0) {
                curNowIndex = this._nonSlideIndexes[idx];
            } else {
                curNowIndex = 0;
            }
        }

        // 節拍器邏輯
        if (playing && readyBeat) {
            const effectiveBpm = (clockBpm && clockBpm > 0) ? clockBpm : 60;
            const beatDuration = 240 / effectiveBpm;
            for (let i = 0; i < 4; i++) {
                const clockT = (i / 4) * beatDuration - globalTime;
                if (clockT > 0) {
                    playedClock[i] = false;
                } else if (!playedClock[i]) {
                    audioManager.queueSoundSingle('clock', clockT);
                    playedClock[i] = true;
                }
            }
        }

        // 清空桶子
        this._buckets.slide.length = 0;
        this._buckets.tapnhold.length = 0;
        this._buckets.touch.length = 0;

        this._visualBuckets.slide.length = 0;
        this._visualBuckets.tapnhold.length = 0;
        this._visualBuckets.touch.length = 0;
        this._visualBuckets.tags = decodedTags || [];

        // 二分搜尋取得 Combo / Score / noteQuantity (O(log N))
        const k = binarySearchLowerBound(this._comboTimes, globalTime);
        const playCombo = k;
        const playScore = calcAchievement(
            this._prefixNormalScores[k],
            this._prefixBonusScores[k],
            this._allPerfectScore,
            this._breakBonusScore
        );
        this._noteQuantity.break = this._prefixBreak[k];
        this._noteQuantity.hold = this._prefixHold[k];
        this._noteQuantity.tap = this._prefixTap[k];
        this._noteQuantity.touch = this._prefixTouch[k];
        this._noteQuantity.slide = this._prefixSlide[k];

        // 倒帶或跳轉時重置狀態
        const isSeekOrRewind = timeControlSliding || Math.abs(globalTime - this._lastGlobalTime) > 0.3 || globalTime < this._lastGlobalTime;
        if (isSeekOrRewind && !skipAudioQueue) {
            this.resetAudioFlags(notes, globalTime);
        }
        this._lastGlobalTime = globalTime;

        const baseSpeed = settings.speed || 1;
        const baseTouchSpeed = settings.touchSpeed || 1;
        const baseSpeedCoeff = calcPiecewiseSpeed(baseSpeed);
        const baseTouchSpeedCoeff = calcPiecewiseSpeed(baseTouchSpeed);
        const minBaseSpeedCoeff = Math.min(Math.abs(baseSpeedCoeff), Math.abs(baseTouchSpeedCoeff));
        const effMinNormalSpeed = Math.max(0.05, minBaseSpeedCoeff * (this._minAbsHispeed || 1));
        const maxFutureBySpeed = TIME_FUNC_VIS_X_LIMIT / effMinNormalSpeed + 0.2;

        // 二分搜尋可見音符視窗區間 [lo, hi)
        // 一般短時長音符僅掃描 [-baseRetain, +maxFutureBySpeed]，超長 Hold/Slide (>2s) 由專屬索引補充，避免單一長音符拖累全曲每幀掃描上萬顆音符
        const safeV = Number.isFinite(V) ? Math.max(0, V) : 0;
        const hasVisualWindow = safeV > 0;
        const visualRange = hasVisualWindow
            ? this._getVisualTimeRange(settings, globalTime, safeV, decodedTags, clockBpm)
            : { minTime: globalTime, maxTime: globalTime };
        const baseRetain = Math.max(2.0, Number(effectDecayTime) || 0.4, Number(hanabiEffectDecayTime) || 0.6) + 0.5;
        const baseFuture = Math.max(1.5, maxFutureBySpeed);
        const searchLo = hasVisualWindow
            ? Math.min(globalTime - baseRetain, visualRange.minTime - baseRetain)
            : (globalTime - baseRetain);
        const searchHi = hasVisualWindow
            ? Math.max(globalTime + baseFuture, visualRange.maxTime + 0.5)
            : (globalTime + baseFuture);
        const longActiveFloor = hasVisualWindow
            ? Math.min(globalTime - (Number(hanabiEffectDecayTime) || 0.6) - 0.5, visualRange.minTime)
            : (globalTime - Math.max(Number(effectDecayTime) || 0.4, Number(hanabiEffectDecayTime) || 0.6) - 0.5);
        const lo = binarySearchLowerBound(this._noteTimes, searchLo);
        const hi = binarySearchUpperBound(this._noteTimes, searchHi);

        const wctx = this._winCtx;
        wctx.renderer = renderer;
        wctx.globalTime = globalTime;
        wctx.playing = playing;
        wctx.timeControlSliding = timeControlSliding;
        wctx.settings = settings;
        wctx.audioManager = audioManager;
        wctx.skipAudioQueue = skipAudioQueue;
        wctx.V = V;
        wctx.visualMinTime = visualRange.minTime;
        wctx.visualMaxTime = visualRange.maxTime;
        wctx.effectDecayTime = effectDecayTime;
        wctx.hanabiEffectDecayTime = hanabiEffectDecayTime;
        wctx.middleDistance = middleDistance;
        wctx.baseSpeed = baseSpeed;
        wctx.baseTouchSpeed = baseTouchSpeed;
        wctx.baseSpeedCoeff = baseSpeedCoeff;
        wctx.baseTouchSpeedCoeff = baseTouchSpeedCoeff;
        wctx.baseMaxVisNormal = calcNoteMaxVisT('tap', baseSpeedCoeff, baseTouchSpeedCoeff);
        wctx.baseMaxVisSlide = wctx.baseMaxVisNormal;
        wctx.baseMaxVisTouch = calcNoteMaxVisT('touch', baseSpeedCoeff, baseTouchSpeedCoeff);

        const buckets = this._buckets;
        const visualBuckets = this._visualBuckets;

        const isVisualEditorMode = settings?.displayMode === 'visual';
        wctx.skipVisualPush = !hasVisualWindow || (this._hasRenderDedup && isVisualEditorMode);

        if (this._hasRenderDedup) {
            const renderIndices = this._renderIndices;
            const renderTimes = this._renderTimes;
            const rLo = binarySearchLowerBound(renderTimes, searchLo);
            const rHi = binarySearchUpperBound(renderTimes, searchHi);

            const slowRenderFuture = this._slowRenderFutureNotes;
            for (let s = slowRenderFuture.length - 1; s >= 0; s--) {
                const rPos = slowRenderFuture[s];
                if (rPos < rHi) break;
                const origIdx = renderIndices[rPos];
                this._processWindowNote(notes[origIdx], origIdx);
            }
            for (let r = rHi - 1; r >= rLo; r--) {
                const origIdx = renderIndices[r];
                this._processWindowNote(notes[origIdx], origIdx);
            }
            const longRenderNotes = this._longRenderDurationNotes;
            const noteSkipT = this._noteSkipT;
            for (let l = longRenderNotes.length - 1; l >= 0; l--) {
                const rPos = longRenderNotes[l];
                if (rPos >= rLo) continue;
                const origIdx = renderIndices[rPos];
                if (renderTimes[rPos] + noteSkipT[origIdx] >= longActiveFloor) {
                    this._processWindowNote(notes[origIdx], origIdx);
                }
            }

            // 視覺編輯器模式仍保留完整音符清單供點選／框選／刪除重疊音符使用（繪製去重交由視覺編輯器 drawFrame 處理）
            if (hasVisualWindow && isVisualEditorMode) {
                const vMin = visualRange.minTime;
                const vMax = visualRange.maxTime;
                const vSlide = visualBuckets.slide;
                const vTapHold = visualBuckets.tapnhold;
                const vTouch = visualBuckets.touch;
                for (let i = hi - 1; i >= lo; i--) {
                    const n = notes[i];
                    if (n.time <= vMax && (n.time + noteSkipT[i]) >= vMin) {
                        const nt = n.type;
                        if (nt === 'slide') vSlide.push(n);
                        else if (nt === 'hold' || nt === 'tap') vTapHold.push(n);
                        else if (nt === 'touch') vTouch.push(n);
                    }
                }
                const longNotes = this._longDurationNotes;
                for (let l = longNotes.length - 1; l >= 0; l--) {
                    const idx = longNotes[l];
                    if (idx >= lo) continue;
                    const n = notes[idx];
                    if (n.time <= vMax && (n.time + noteSkipT[idx]) >= vMin) {
                        const nt = n.type;
                        if (nt === 'slide') vSlide.push(n);
                        else if (nt === 'hold' || nt === 'tap') vTapHold.push(n);
                        else if (nt === 'touch') vTouch.push(n);
                    }
                }
            }
        } else {
            // 先走訪超過 searchHi 的極慢速 hi-speed 音符 (保持嚴格由後往前的渲染順序)
            const slowFutureNotes = this._slowFutureNotes;
            for (let s = slowFutureNotes.length - 1; s >= 0; s--) {
                const idx = slowFutureNotes[s];
                if (idx < hi) break;
                this._processWindowNote(notes[idx], idx);
            }

            // 僅走訪視窗內音符 (從後往前，維持完全相同的桶子順序)
            for (let i = hi - 1; i >= lo; i--) {
                this._processWindowNote(notes[i], i);
            }

            // 補充早於 lo 開始但仍處於有效時間內的長時長 Hold / Slide (>2s)
            const longNotes = this._longDurationNotes;
            const noteSkipT = this._noteSkipT;
            const noteTimes = this._noteTimes;
            for (let l = longNotes.length - 1; l >= 0; l--) {
                const idx = longNotes[l];
                if (idx >= lo) continue;
                if (noteTimes[idx] + noteSkipT[idx] >= longActiveFloor) {
                    this._processWindowNote(notes[idx], idx);
                }
            }
        }

        cullSlideBucket(buckets.slide, maxSlideCount, globalTime);

        this._visualBuckets.tags = decodedTags || [];

        this._result.playCombo = playCombo;
        this._result.playScore = playScore;
        this._result.nowIndex = curNowIndex;
        return this._result;
    }

    _processWindowNote(note, noteIdx) {
        const wctx = this._winCtx;
        const {
            renderer,
            globalTime,
            playing,
            timeControlSliding,
            settings,
            audioManager,
            skipAudioQueue,
            V,
            effectDecayTime,
            hanabiEffectDecayTime,
            middleDistance,
            baseSpeed,
            baseTouchSpeed,
            baseSpeedCoeff,
            baseTouchSpeedCoeff,
            baseMaxVisNormal,
            baseMaxVisTouch,
        } = wctx;
        const noteT = note.time - globalTime;
        const noteType = note.type;
        const skipT = this._noteSkipT[noteIdx];

        const noteHispeed = note.hispeed ?? 1;
        const speedCoeff = noteHispeed === 1 ? baseSpeedCoeff : calcPiecewiseSpeed(baseSpeed * noteHispeed);
        const touchSpeedCoeff = noteHispeed === 1 ? baseTouchSpeedCoeff : calcPiecewiseSpeed(baseTouchSpeed * noteHispeed);

        // 音效和狀態管理
        if (!skipAudioQueue) {
            const lookAhead = 0.1;
            const startTargetT = note.time + (note.slideDelay ?? 0);
            const startNoteT = startTargetT - globalTime;
            const endTargetT = note.time + skipT;
            const endNoteT = endTargetT - globalTime;

            if (playing && !timeControlSliding) {
                if (noteType === "touch" && note.holdDuration > 0) {
                    const isInsideHold = noteT <= 0 && -noteT < note.holdDuration;
                    const noteId = `riser_${note.pos}_${note.time}`;
                    if (isInsideHold && !note._riserActive) {
                        audioManager.startLongSound(noteId, 'touchHold_riser', -noteT);
                        note._riserActive = true;
                    } else if (!isInsideHold && note._riserActive) {
                        audioManager.stopLongSound(noteId);
                        note._riserActive = false;
                    }
                }

                if (startNoteT > lookAhead) {
                    note._startEffectPlayed = false;
                } else if (startNoteT >= -0.05) {
                    if (!note._startEffectPlayed) {
                        if (!(noteType === "slide" && !note.firstSlide)) {
                            audioManager.queueSound(note, startTargetT);
                        }
                        note._startEffectPlayed = true;
                    }
                } else {
                    note._startEffectPlayed = true;
                }

                if (endNoteT > lookAhead) {
                    note._endEffectPlayed = false;
                } else if (endNoteT >= -0.05) {
                    if (!note._endEffectPlayed) {
                        const shouldPlayEndSound =
                            (noteType === "slide" && note.lastSlide && note.isBreak) ||
                            note.isHanabi ||
                            (note.holdDuration !== undefined && noteType !== "tap" && settings.playHoldEnd !== false);
                        if (shouldPlayEndSound) {
                            audioManager.queueSound(note, endTargetT, { holdEnd: true });
                        }
                        note._endEffectPlayed = true;
                    }
                } else {
                    note._endEffectPlayed = true;
                }
            } else {
                if (startNoteT > lookAhead) {
                    note._startEffectPlayed = false;
                } else {
                    note._startEffectPlayed = true;
                }
                if (endNoteT > lookAhead) {
                    note._endEffectPlayed = false;
                } else {
                    note._endEffectPlayed = true;
                }
                if (note.time - globalTime > 0 && note._riserActive) {
                    audioManager.stopLongSound(`riser_${note.pos}_${note.time}`);
                    note._riserActive = false;
                }
            }
        }

        // 繪製可見性判斷（依各音符實際 speedCoeff / touchSpeedCoeff 推算出現視窗，避免慢速 hi-speed 突然閃現）
        const renderSkipT = (noteType === 'slide' && note.isMine && settings.majdataMineSlide)
            ? ((note.slideDelay ?? 0) + (note.slideDuration ?? 0))
            : this._noteRenderSkipT[noteIdx];
        const decay = note.isHanabi ? hanabiEffectDecayTime : (noteType === 'slide' ? (note.lastSlide ? effectDecayTime : 0.05) : effectDecayTime);
        const maxVisNoteT = noteHispeed === 1
            ? (noteType === 'touch' ? baseMaxVisTouch : baseMaxVisNormal)
            : calcNoteMaxVisT(noteType, speedCoeff, touchSpeedCoeff);

        let isVisible = false;
        if (-noteT <= renderSkipT + decay && noteT < maxVisNoteT) {
            if (noteType === 'touch') {
                const touchT = 1 - renderer.timeFunction(noteT * Math.abs(touchSpeedCoeff));
                isVisible = touchT >= -1;
            } else {
                const t = 1 - renderer.timeFunction(noteT * Math.abs(speedCoeff));
                isVisible = (noteType === 'slide') ? (t >= middleDistance) : (t >= -1);
            }
        }

        const isVisualVisible = !wctx.skipVisualPush && (note.time <= wctx.visualMaxTime) && ((note.time + skipT) >= wctx.visualMinTime);

        if (isVisible) {
            if (noteType === 'slide') {
                this._buckets.slide.push(note);
            } else if (noteType === 'hold' || noteType === 'tap') {
                this._buckets.tapnhold.push(note);
            } else if (noteType === 'touch') {
                this._buckets.touch.push(note);
            }
        }

        if (isVisualVisible) {
            if (noteType === 'slide') {
                this._visualBuckets.slide.push(note);
            } else if (noteType === 'hold' || noteType === 'tap') {
                this._visualBuckets.tapnhold.push(note);
            } else if (noteType === 'touch') {
                this._visualBuckets.touch.push(note);
            }
        }
    }

    getLegacy({
        renderer,
        globalTime,
        realTime,
        musicDelay,
        playing,
        timeControlSliding,
        readyBeat,
        clockBpm = 60,
        playedClock,
        settings = {},
        visualHeight,
        notes = [],
        decodedTags,
        playScoreRes,
        nowIndex,
        skipAudioQueue = false,
        audioManager,
    }) {
        const V = visualHeight / settings.visualZoom;
        const effectDecayTime = settings.effectDecayTime;
        const hanabiEffectDecayTime = settings.hanabiEffectDecayTime;
        const maxSlideCount = settings.maxSlideCount;
        const middleDistance = settings.middleDistance;
        const notesLength = notes.length;

        // 初始化 index
        if (notesLength > 0 && notes[0] && realTime < notes[0].time) {
            nowIndex = 0;
        }

        // 節拍器邏輯
        if (playing && readyBeat) {
            const effectiveBpm = (clockBpm && clockBpm > 0) ? clockBpm : 60;
            const beatDuration = 240 / effectiveBpm;
            for (let i = 0; i < 4; i++) {
                const clockT = (i / 4) * beatDuration - globalTime;
                if (clockT > 0) {
                    playedClock[i] = false;
                } else if (!playedClock[i]) {
                    audioManager.queueSoundSingle('clock', clockT);
                    playedClock[i] = true;
                }
            }
        }

        // Clear existing arrays without allocating new ones
        this._buckets.slide.length = 0;
        this._buckets.tapnhold.length = 0;
        this._buckets.touch.length = 0;

        this._visualBuckets.slide.length = 0;
        this._visualBuckets.tapnhold.length = 0;
        this._visualBuckets.touch.length = 0;
        this._visualBuckets.tags.length = 0;

        this._noteQuantity.slide = 0;
        this._noteQuantity.tap = 0;
        this._noteQuantity.hold = 0;
        this._noteQuantity.touch = 0;
        this._noteQuantity.break = 0;

        const buckets = this._buckets;
        const visualBuckets = this._visualBuckets;
        const noteQuantity = this._noteQuantity;

        let playCombo = 0;
        let earnedNormalScore = 0;
        let earnedBonusScore = 0;
        const { allPerfectScore, breakBonusScore } = resolvePlayScoreTotals(playScoreRes);
        let foundIndexForThisFrame = false;

        const baseSpeed = settings.speed || 1;
        const baseTouchSpeed = settings.touchSpeed || 1;
        const calcPiecewiseSpeed = (x) => {
            if (x >= 1) return x * 0.8833 + 0.8167;
            if (x <= -1) return x * 0.8833 - 0.8167;
            return x * 1.7;
        };
        const baseSpeedCoeff = calcPiecewiseSpeed(baseSpeed);
        const baseTouchSpeedCoeff = calcPiecewiseSpeed(baseTouchSpeed);
        const visualRange = this._getVisualTimeRange(settings, globalTime, V, decodedTags, clockBpm);

        // 核心音符迴圈
        for (let i = notesLength - 1; i >= 0; i--) {
            const note = notes[i];
            const noteT = note.time - globalTime;
            const noteType = note.type;
            const skipT = (note.holdDuration ?? 0) + (note.slideDuration ?? 0) + (note.slideDelay ?? 0) + (note.isMine ? (note.cullSkipExtend ?? 0) : 0);

            const noteHispeed = note.hispeed ?? 1;
            const speedCoeff = noteHispeed === 1 ? baseSpeedCoeff : calcPiecewiseSpeed(baseSpeed * noteHispeed);
            const touchSpeedCoeff = noteHispeed === 1 ? baseTouchSpeedCoeff : calcPiecewiseSpeed(baseTouchSpeed * noteHispeed);

            // 索引追蹤（早期完成以減少迴圈計算）
            if (!foundIndexForThisFrame && realTime >= (note.time + musicDelay) && noteType !== "slide") {
                nowIndex = note.index ?? nowIndex;
                foundIndexForThisFrame = true;
            }

            // Combo 計算：提前計算避免重複條件檢查
            if (noteT < 0) {
                const shouldCountCombo =
                    (noteType === "slide" ? (note.lastSlide && skipT + noteT < 0) :
                        noteType === "hold" ? (skipT + noteT < 0) :
                            noteType === "touch" && note.holdDuration !== undefined ? (skipT + noteT < 0) :
                                noteType !== "slide");
                if (shouldCountCombo) {
                    if (note.isBreak) {
                        noteQuantity.break++;
                    } else if (note.isHold) {
                        noteQuantity.hold++;
                    } else {
                        noteQuantity[noteType]++;
                    }
                    playCombo++;
                    const { normalMax, bonusMax } = getNoteBaseScores(note);
                    earnedNormalScore += normalMax;
                    earnedBonusScore += bonusMax;
                }
            }

            // 音效和狀態管理
            if (!skipAudioQueue) {
                const lookAhead = 0.1; // 100ms look-ahead
                const startTargetT = note.time + (note.slideDelay ?? 0);
                const startNoteT = startTargetT - globalTime;
                const endTargetT = note.time + skipT;
                const endNoteT = endTargetT - globalTime;

                if (playing && !timeControlSliding) {
                    // Riser 邏輯
                    if (noteType === "touch" && note.holdDuration > 0) {
                        const isInsideHold = noteT <= 0 && -noteT < note.holdDuration;
                        const noteId = `riser_${note.pos}_${note.time}`;
                        if (isInsideHold && !note._riserActive) {
                            audioManager.startLongSound(noteId, 'touchHold_riser', -noteT);
                            note._riserActive = true;
                        } else if (!isInsideHold && note._riserActive) {
                            audioManager.stopLongSound(noteId);
                            note._riserActive = false;
                        }
                    }

                    // 開始音效 (含前瞻，僅在 [-0.05, lookAhead] 視窗內發聲)
                    if (startNoteT > lookAhead) {
                        note._startEffectPlayed = false;
                    } else if (startNoteT >= -0.05) {
                        if (!note._startEffectPlayed) {
                            if (!(noteType === "slide" && !note.firstSlide)) {
                                audioManager.queueSound(note, startTargetT);
                            }
                            note._startEffectPlayed = true;
                        }
                    } else {
                        note._startEffectPlayed = true;
                    }

                    // 結束音效 (含前瞻，僅在 [-0.05, lookAhead] 視窗內發聲)
                    if (endNoteT > lookAhead) {
                        note._endEffectPlayed = false;
                    } else if (endNoteT >= -0.05) {
                        if (!note._endEffectPlayed) {
                            const shouldPlayEndSound =
                                (noteType === "slide" && note.lastSlide && note.isBreak) ||
                                note.isHanabi ||
                                (note.holdDuration !== undefined && noteType !== "tap" && settings.playHoldEnd !== false);
                            if (shouldPlayEndSound) {
                                audioManager.queueSound(note, endTargetT, { holdEnd: true });
                            }
                            note._endEffectPlayed = true;
                        }
                    } else {
                        note._endEffectPlayed = true;
                    }
                } else {
                    // 倒帶、拖動或暫停時重置狀態
                    if (startNoteT > lookAhead) {
                        note._startEffectPlayed = false;
                    } else {
                        note._startEffectPlayed = true;
                    }
                    if (endNoteT > lookAhead) {
                        note._endEffectPlayed = false;
                    } else {
                        note._endEffectPlayed = true;
                    }
                    if (note.time - globalTime > 0) {
                        if (note._riserActive) {
                            audioManager.stopLongSound(`riser_${note.pos}_${note.time}`);
                            note._riserActive = false;
                        }
                    }
                }
            }

            // 繪製可見性判斷（快速提前剔除過期或太遠的音符，避免不必要的 timeFunction 三次多項式計算）
            const renderSkipT = noteType === 'slide'
                ? ((note.slideDelay ?? 0) + (note.slideDuration ?? 0) + (note.isMine && !settings.majdataMineSlide ? (note.cullSkipExtend ?? 0) : 0))
                : skipT;
            const decay = note.isHanabi ? hanabiEffectDecayTime : (noteType === 'slide' ? (note.lastSlide ? effectDecayTime : 0.05) : effectDecayTime);

            const maxVisNoteT = calcNoteMaxVisT(noteType, speedCoeff, touchSpeedCoeff);

            let isVisible = false;
            if (-noteT <= renderSkipT + decay && noteT < maxVisNoteT) {
                const t = 1 - renderer.timeFunction(noteT * Math.abs(speedCoeff));
                const touchT = 1 - renderer.timeFunction(noteT * Math.abs(touchSpeedCoeff));

                isVisible =
                    (noteType === "slide" ? t >= middleDistance :
                        noteType === "touch" ? touchT >= -1 :
                            t >= -1);
            }

            const isVisualVisible = (note.time <= visualRange.maxTime) && ((note.time + skipT) >= visualRange.minTime);

            // 快速分類到桶子
            if (isVisible) {
                if (noteType === 'slide') {
                    buckets.slide.push(note);
                } else if (noteType === 'hold' || noteType === 'tap') {
                    buckets.tapnhold.push(note);
                } else if (noteType === 'touch') {
                    buckets.touch.push(note);
                }
            }

            if (isVisualVisible) {
                if (noteType === 'slide') {
                    visualBuckets.slide.push(note);
                } else if (noteType === 'hold' || noteType === 'tap') {
                    visualBuckets.tapnhold.push(note);
                } else if (noteType === 'touch') {
                    visualBuckets.touch.push(note);
                }
            }
        }

        cullSlideBucket(buckets.slide, maxSlideCount, globalTime);

        const tagsLength = decodedTags.length;
        for (let i = 0; i < tagsLength; i++) {
            const tag = decodedTags[i];
            visualBuckets.tags.push(tag);
            if (Math.abs(tag.time - globalTime) <= V) {
                // 標籤邏輯保留（如果需要額外處理）
            }
        }

        this._result.playCombo = playCombo;
        this._result.playScore = calcAchievement(earnedNormalScore, earnedBonusScore, allPerfectScore, breakBonusScore);
        this._result.nowIndex = nowIndex;
        return this._result;
    }
}