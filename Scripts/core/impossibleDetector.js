/**
 * impossibleDetector.js
 * 譜面無理自動檢測引擎（靜態衝突分析 + 無頭 60Hz 確定性模擬遊玩驗證）
 *
 * 設計重點：
 * 1. 全程操作淺拷貝後的獨立音符副本，絕不污染主編輯器與播放器使用中的 notes 狀態。
 * 2. 以固定 60Hz 整數格線 (SIMPLAY_TICK_SEC) 執行確定性模擬（assist: false 取得真實判定、randomOffset: 0），
 *    並自動跳過無音符的長靜音區間；同時以時間分片 (time-slicing) 非同步推進，避免阻塞輸入與渲染。
 * 3. 結合靜態配置分析（同鍵同拍重疊、Hold 鍵鎖、不合法滑星路徑）與真實判定結果（Slide 撞尾／提前觸發、
 *    Slide 無法完成、Mine 遭重疊觸發、Hold／Tap／Touch 漏判），精準定位每一處可能無理的 errpos 與時間點。
 */

import { SimulatedPlayController } from '../engine/simplay.js';
import {
    SIMPLAY_TICK_SEC,
    JUDGE_WINDOWS,
    prepareChartForPlayJudge,
    resetNotesForSeek,
    triggerManualHit,
    updateManualPlayState,
    getFrontmostLaneKey,
} from '../engine/judgeEngine.js';
import { isSimplayVirtualFingerEnabled } from './settingNormalizers.js';

const NOOP_SPAWN_FX = () => { };
const MAX_IMPOSSIBLE_ITEMS = 500;
const SAME_LANE_OVERLAP_EPS = 0.017; // 約 1 幀 (16.67ms)

const SIM_MUTABLE_KEYS = [
    'triggered', 'triggeredTime', 'headTriggered', 'unlocked',
    'isHolding', 'holdFinish', '_holdPressed', '_releaseDuration', '_waitReleaseSec',
    '_headJudge', '_headMiss', '_missReported', '_mineTouched', '_mineHeadPassed',
    '_mineBarsHidden', '_settledCommitted', '_simplayAutoCompleted', '_seekAutoCompleted',
    '_simplayUseButton', '_startEffectPlayed', '_endEffectPlayed', '_slideStartPlayed',
    '_answerSoundPlayed', '_holdEndAnswerPlayed', '_hanabiSoundPlayed', '_riserActive',
    'slideProgress', 'slideFinish', 'chainFinished', 'hideStar', '_slideJudged',
    '_judgeEffectSpawned', '_judgeSettleTime', 'judgeResult', '_lastSimStepIdx',
    '_singleAreaTriggered', 'judgeQueue', 'judgeQueues', '_fullJudgeQueue',
    '_fullJudgeQueues', '_totalAreasCount', 'prevSlide', 'nextSlide', 'chainLeader',
    'chainTail', 'chainList', 'headNote', 'touchGroup',
];

/**
 * 將時間（秒）格式化為 MM:SS.xx 供診斷清單顯示。
 * @param {number} sec
 * @returns {string}
 */
export function formatImpossibleTime(sec) {
    const safe = Number.isFinite(sec) ? Math.max(0, sec) : 0;
    const mins = Math.floor(safe / 60);
    const rem = safe - mins * 60;
    return `${mins}:${rem.toFixed(2).padStart(5, '0')}`;
}

/**
 * 產生精簡可讀的音符描述文字（例如 `1`, `1h`, `E1`, `1-5`, `1m`）。
 * @param {Object} note
 * @returns {string}
 */
export function describeNoteShort(note) {
    if (!note) return '?';
    const isHold = (note.type === 'hold' || note.isHold || ((note.holdDuration ?? 0) > 0 && note.type === 'touch'));
    const mineSuffix = note.isMine ? 'm' : '';
    if (note.type === 'touch') {
        const zone = note.touchPos === 'C' ? 'C' : `${note.touchPos || ''}${note.pos ?? ''}`;
        return `${zone}${isHold ? 'h' : ''}${mineSuffix}`;
    }
    if (note.type === 'slide') {
        const leader = note.chainLeader || note;
        const tail = note.chainTail || note;
        const startPos = leader.pos ?? note.pos ?? '';
        const endPos = tail.slideEnd ?? note.slideEnd ?? '';
        const sType = note.slideType || '-';
        return `${startPos}${sType}${endPos}${mineSuffix}`;
    }
    if (isHold) {
        return `${note.pos ?? ''}h${mineSuffix}`;
    }
    return `${note.pos ?? ''}${mineSuffix}`;
}

/**
 * 淺拷貝音符陣列供無頭模擬使用，保留唯讀幾何屬性（path / wPaths），徹底隔離所有運行期狀態。
 * @param {Array<Object>} notes
 * @returns {Array<Object>}
 */
export function cloneNotesForImpossibleCheck(notes) {
    if (!Array.isArray(notes) || notes.length === 0) return [];
    const len = notes.length;
    const cloned = new Array(len);
    for (let i = 0; i < len; i++) {
        const src = notes[i];
        const copy = { ...src };
        for (let k = 0; k < SIM_MUTABLE_KEYS.length; k++) {
            delete copy[SIM_MUTABLE_KEYS[k]];
        }
        copy._origIdx = i;
        cloned[i] = copy;
    }
    return cloned;
}

/**
 * 靜態配置檢查：偵測同時間同位置音符重疊、Hold 鍵鎖衝突、不合法滑星路徑。
 * @param {Array<Object>} simNotes
 * @param {{ unlockHoldLock?: boolean }} options
 * @returns {{
 *   overlapSet: Set<Object>,
 *   holdLockSet: Set<Object>,
 *   illegalSlides: Array<Object>,
 *   staticIssues: Array<Object>
 * }}
 */
function runStaticImpossibleChecks(simNotes, { unlockHoldLock = false } = {}) {
    const overlapSet = new Set();
    const holdLockSet = new Set();
    const illegalSlides = [];
    const staticIssues = [];

    // 依軌道分組所有非 Slide 音符（已按時間排序）
    const laneNotes = new Map();

    for (let i = 0; i < simNotes.length; i++) {
        const note = simNotes[i];
        if (!note) continue;
        if (note.type === 'slide') {
            if (note.isIllegal) {
                illegalSlides.push(note);
            }
            continue;
        }
        const laneKey = getFrontmostLaneKey(note);
        let list = laneNotes.get(laneKey);
        if (!list) {
            list = [];
            laneNotes.set(laneKey, list);
        }
        list.push(note);
    }

    for (const [, list] of laneNotes) {
        if (list.length > 1) {
            list.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
        }
        // 追蹤當前軌道上最晚結束的非 Mine Hold
        let activeHoldEnd = -Infinity;
        let activeHoldStart = -Infinity;

        for (let i = 0; i < list.length; i++) {
            const note = list[i];
            const t = note.time ?? 0;
            const isHold = (note.type === 'hold' || note.isHold || (note.holdDuration ?? 0) > 0);

            // 1. 同時間同位置重疊（< 1 幀）
            if (i > 0) {
                const prev = list[i - 1];
                const dt = Math.abs(t - (prev.time ?? 0));
                if (dt < SAME_LANE_OVERLAP_EPS) {
                    // 兩顆皆為普通音符或一正一地雷疊在同一時間同一感應區
                    overlapSet.add(note);
                    staticIssues.push({
                        note,
                        reasonCode: 'impossible.reason.sameLaneOverlap',
                        grade: 'MISS',
                        subGrade: '',
                    });
                }
            }

            // 2. Hold 鍵鎖衝突（未開啟解除 Hold 鎖時，非 Mine Hold 持續期間同軌道出現新音符）
            if (!unlockHoldLock && activeHoldEnd > t + SAME_LANE_OVERLAP_EPS && t > activeHoldStart + SAME_LANE_OVERLAP_EPS) {
                holdLockSet.add(note);
                staticIssues.push({
                    note,
                    reasonCode: note.isMine ? 'impossible.reason.mineTriggered' : 'impossible.reason.holdLock',
                    grade: 'MISS',
                    subGrade: '',
                });
            }

            if (isHold && !note.isMine && (note.holdDuration ?? 0) > SAME_LANE_OVERLAP_EPS * 2) {
                const endT = t + (note.holdDuration ?? 0);
                if (endT > activeHoldEnd) {
                    activeHoldStart = t;
                    activeHoldEnd = endT;
                }
            }
        }
    }

    for (let i = 0; i < illegalSlides.length; i++) {
        const s = illegalSlides[i];
        staticIssues.push({
            note: s,
            reasonCode: 'impossible.reason.illegalSlidePath',
            grade: 'MISS',
            subGrade: '',
        });
    }

    return { overlapSet, holdLockSet, illegalSlides, staticIssues };
}

/**
 * 彙整靜態檢查與模擬遊玩判定結果，產出去重且按時間排序的診斷項目清單。
 */
function buildImpossibleReport(simNotes, staticRes) {
    const items = [];
    const seen = new Set();

    const addIssue = (note, reasonCode, grade, subGrade = '', extraParams = {}) => {
        if (!note || items.length >= MAX_IMPOSSIBLE_ITEMS) return;
        const errpos = (typeof note.index === 'number' && Number.isFinite(note.index)) ? note.index : null;
        const time = Number.isFinite(note.time) ? note.time : 0;
        const noteLabel = describeNoteShort(note);
        const dedupKey = `${errpos ?? -1}|${note.type}|${note.pos ?? ''}|${note.touchPos ?? ''}|${reasonCode}`;
        if (seen.has(dedupKey)) return;
        seen.add(dedupKey);

        const gradeText = subGrade
            ? `${subGrade} ${grade}`
            : grade;

        items.push({
            code: 'impossible.itemFormat',
            params: {
                time: formatImpossibleTime(time),
                note: noteLabel,
                grade: gradeText,
                ...extraParams,
            },
            reasonCode,
            reasonParams: { grade: gradeText, ...extraParams },
            errpos,
            time,
            noteType: note.type,
            pos: note.pos,
            grade,
            subGrade,
        });
    };

    // 靜態偵測僅作為「原因標註」：必須模擬後實際判定未達 PERFECT 才算無理，
    // 避免模擬可正常完成的配置（例如極短間距仍以 CP 通過）被誤報。

    // 掃描所有模擬後的音符判定結果
    for (let i = 0; i < simNotes.length; i++) {
        const note = simNotes[i];
        if (!note) continue;

        if (note.type === 'slide') {
            const isGroupPartEnd = note.lastSlide || !note.nextSlide;
            if (!isGroupPartEnd) continue;
            const res = note.judgeResult;
            const grade = res?.grade || (note.slideFinish ? 'CRITICAL_PERFECT' : 'MISS');
            if (grade === 'CRITICAL_PERFECT' || grade === 'PERFECT') continue;

            const leader = note.chainLeader || note;
            const targetNote = (typeof leader.index === 'number') ? leader : note;
            if (note.isMine) {
                addIssue(targetNote, 'impossible.reason.mineSlideTriggered', grade, res?.subGrade || '');
            } else if (staticRes.illegalSlides.includes(note) || staticRes.illegalSlides.includes(leader)) {
                addIssue(targetNote, 'impossible.reason.illegalSlidePath', grade, res?.subGrade || '');
            } else if (grade === 'MISS') {
                addIssue(targetNote, 'impossible.reason.slideMiss', 'MISS', '');
            } else if (res?.subGrade === 'FAST') {
                addIssue(targetNote, 'impossible.reason.slideEarlyTrigger', grade, 'FAST');
            } else {
                addIssue(targetNote, 'impossible.reason.slideLateFinish', grade, res?.subGrade || 'LATE');
            }
            continue;
        }

        const res = note.judgeResult;
        const grade = res?.grade || 'MISS';
        if (grade === 'CRITICAL_PERFECT' || grade === 'PERFECT') continue;

        const isHold = (note.type === 'hold' || note.isHold || ((note.holdDuration ?? 0) > 0 && note.type === 'touch'));
        if (note.isMine) {
            addIssue(note, 'impossible.reason.mineTriggered', grade, res?.subGrade || '');
        } else if (staticRes.overlapSet.has(note)) {
            addIssue(note, 'impossible.reason.sameLaneOverlap', grade, res?.subGrade || '');
        } else if (staticRes.holdLockSet.has(note)) {
            addIssue(note, 'impossible.reason.holdLock', grade, res?.subGrade || '');
        } else if (isHold) {
            const reason = grade === 'MISS' ? 'impossible.reason.holdMiss' : 'impossible.reason.holdRelease';
            addIssue(note, reason, grade, res?.subGrade || '');
        } else {
            addIssue(note, 'impossible.reason.noteMiss', grade, res?.subGrade || '');
        }
    }


    items.sort((a, b) => {
        if (a.time !== b.time) return a.time - b.time;
        return (a.errpos ?? 0) - (b.errpos ?? 0);
    });

    const posSet = new Set();
    const positions = [];
    const markers = [];
    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.errpos !== null && !posSet.has(it.errpos)) {
            posSet.add(it.errpos);
            positions.push(it.errpos);
        }
        if (markers.length === 0 || Math.abs(it.time - markers[markers.length - 1].time) > 0.01) {
            markers.push({ time: it.time, errpos: it.errpos });
        }
    }

    return {
        items,
        positions,
        markers,
    };
}

/**
 * 準備無頭模擬執行環境（供同步與非同步時間分片共用）。
 */
function createImpossibleSimContext(notes, {
    renderer = null,
    settings = {},
    unlockHoldLock = false,
} = {}) {
    const simNotes = cloneNotesForImpossibleCheck(notes);
    if (simNotes.length === 0) {
        return null;
    }

    const simDatas = { notes: simNotes };
    prepareChartForPlayJudge(simDatas);

    const simplay = new SimulatedPlayController();
    const usedSensorsThisFrame = new Set();
    resetNotesForSeek(simDatas, -Infinity, {
        usedSensorsThisFrame,
        audioManager: null,
        simplayController: simplay,
        forceResetPast: true,
    });

    const staticRes = runStaticImpossibleChecks(simNotes, { unlockHoldLock });

    // 計算模擬起訖時間範圍
    let minTime = Infinity;
    let maxEndTime = -Infinity;
    for (let i = 0; i < simNotes.length; i++) {
        const n = simNotes[i];
        const t = Number(n.time) || 0;
        if (t < minTime) minTime = t;
        const span = (n.holdDuration ?? 0) + (n.slideDelay ?? 0) + (n.slideDuration ?? 0);
        const endT = t + span;
        if (endT > maxEndTime) maxEndTime = endT;
    }
    if (!Number.isFinite(minTime) || !Number.isFinite(maxEndTime)) {
        return null;
    }

    const safeStep = SIMPLAY_TICK_SEC;
    const startTick = Math.floor((minTime - 0.25) / safeStep);
    const endTick = Math.ceil((maxEndTime + (JUDGE_WINDOWS.SLIDE?.GOOD_AREA_SEC ?? 0.6) + 0.15) / safeStep);

    const touchFirst = ('simplayTouchFirst' in settings)
        ? Boolean(settings.simplayTouchFirst)
        : (settings.simplayUseButton === false);
    const virtualFinger = isSimplayVirtualFingerEnabled(settings.simplayVirtualFinger);
    const virtualFingerRadius = settings.simplayVirtualFingerRadius ?? 3.6;
    const judgePolicy = settings.judgePolicy ?? 'permissive';
    const simSettings = {
        ...settings,
        simplayPerfect: true,
        randomOffset: 0,
    };

    const stepTick = (tickIdx) => {
        const simT = tickIdx * safeStep;
        simplay.update({
            globalTime: simT,
            notes: simNotes,
            renderer,
            playing: true,
            timeControlSliding: false,
            onHit: (sensor, forceDiffSec = null) => {
                triggerManualHit(sensor, forceDiffSec, {
                    datas: simDatas,
                    globalTime: simT,
                    judgeNow: simT,
                    audioNow: simT,
                    playing: true,
                    usedSensorsThisFrame,
                    renderer,
                    audioManager: null,
                    spawnJudgeEffect: NOOP_SPAWN_FX,
                    judgePolicy,
                    unlockHoldLock,
                });
            },
            forcePerfect: true,
            randomOffset: 0,
            useButton: !touchFirst,
            virtualFinger,
            virtualFingerRadius,
            unlockHoldLock,
            assist: false,
        });

        updateManualPlayState({
            globalTime: simT,
            visualGlobalTime: simT,
            audioTime: simT,
            datas: simDatas,
            notes: simNotes,
            renderer,
            playing: true,
            timeControlSliding: false,
            dt: safeStep,
            sensors: simplay.activeSensors,
            audioManager: null,
            settings: simSettings,
            isAuto: true,
            simplayPerfect: false,
            spawnJudgeEffect: NOOP_SPAWN_FX,
        });

        usedSensorsThisFrame.clear();
    };

    // 若當前無活躍長音符／感應器且距離下一顆音符超過 1.2 秒，直接快轉略過空拍段以大幅加速長譜面檢測
    const trySkipIdleGap = (curTick) => {
        const rt = simDatas._playRuntime;
        if (!rt || simDatas._isSorted === false) return curTick;
        if (simplay.activeSensors.size > 0 || simplay._activeHolds.length > 0 || simplay._activeSlides.length > 0) {
            return curTick;
        }
        if (rt.stateActiveLongs.length > 0 || rt.judgeActiveHolds.length > 0) {
            return curTick;
        }
        const nextIdx = Math.min(rt.stateCursor, simplay._scanCursor);
        if (nextIdx >= simNotes.length) {
            return endTick + 1;
        }
        const nextNoteTime = simNotes[nextIdx]?.time ?? Infinity;
        const curTime = curTick * safeStep;
        if (nextNoteTime - curTime > 1.2) {
            const jumpTick = Math.floor((nextNoteTime - 0.35) / safeStep);
            if (jumpTick > curTick + 1) {
                return jumpTick;
            }
        }
        return curTick;
    };

    return {
        simNotes,
        staticRes,
        startTick,
        endTick,
        stepTick,
        trySkipIdleGap,
    };
}

/**
 * 同步執行無理檢測（適用於單元測試或小型譜面）。
 * @param {Array<Object>} notes
 * @param {Object} [options={}]
 * @returns {{ items: Array<Object>, positions: Array<number>, markers: Array<{time:number,errpos:number|null}> }}
 */
export function analyzeChartImpossibleSync(notes, options = {}) {
    const ctx = createImpossibleSimContext(notes, options);
    if (!ctx) return { items: [], positions: [], markers: [] };

    for (let tick = ctx.startTick; tick <= ctx.endTick; tick++) {
        ctx.stepTick(tick);
        tick = ctx.trySkipIdleGap(tick);
    }
    return buildImpossibleReport(ctx.simNotes, ctx.staticRes);
}

/**
 * 以時間分片非同步執行無理檢測，不阻塞主線程渲染與編輯器打字。
 * @param {Array<Object>} notes
 * @param {Object} [options={}]
 * @param {number} [options.budgetMs=6]
 * @param {() => boolean} [options.isCancelled]
 * @returns {Promise<{ items: Array<Object>, positions: Array<number>, markers: Array<{time:number,errpos:number|null}>, cancelled: boolean }>}
 */
export function analyzeChartImpossibleAsync(notes, options = {}) {
    const budgetMs = Math.max(2, Number(options.budgetMs) || 6);
    const isCancelled = typeof options.isCancelled === 'function' ? options.isCancelled : () => false;

    return new Promise((resolve) => {
        if (isCancelled()) {
            resolve({ items: [], positions: [], markers: [], cancelled: true });
            return;
        }

        const ctx = createImpossibleSimContext(notes, options);
        if (!ctx) {
            resolve({ items: [], positions: [], markers: [], cancelled: false });
            return;
        }

        let tick = ctx.startTick;
        const scheduleNext = (fn) => {
            if (typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(fn);
            } else {
                setTimeout(fn, 0);
            }
        };

        const runSlice = () => {
            if (isCancelled()) {
                resolve({ items: [], positions: [], markers: [], cancelled: true });
                return;
            }
            const t0 = performance.now();
            while (tick <= ctx.endTick) {
                ctx.stepTick(tick);
                tick = ctx.trySkipIdleGap(tick) + 1;
                if ((tick & 15) === 0 && (performance.now() - t0) >= budgetMs) {
                    scheduleNext(runSlice);
                    return;
                }
            }
            if (isCancelled()) {
                resolve({ items: [], positions: [], markers: [], cancelled: true });
                return;
            }
            const report = buildImpossibleReport(ctx.simNotes, ctx.staticRes);
            resolve({ ...report, cancelled: false });
        };

        scheduleNext(runSlice);
    });
}

/**
 * 編輯器用無理自動檢測排程控制器（支援去抖、過期取消與結果回呼）。
 */
export class ImpossibleCheckController {
    /**
     * @param {(busy: boolean) => void} [onBusyChange] 排程中／執行中狀態改變時的回呼（供介面顯示解析中）
     */
    constructor(onBusyChange = null) {
        this._runId = 0;
        this._debounceTimer = null;
        this._running = false;
        this._busy = false;
        this._onBusyChange = typeof onBusyChange === 'function' ? onBusyChange : null;
    }

    _setBusy(busy) {
        if (this._busy === busy) return;
        this._busy = busy;
        this._onBusyChange?.(busy);
    }

    cancel() {
        this._runId++;
        this._running = false;
        this._setBusy(false);
        if (this._debounceTimer !== null) {
            clearTimeout(this._debounceTimer);
            this._debounceTimer = null;
        }
    }

    isRunning() {
        return this._running;
    }

    /**
     * 排程於譜面解析完成後執行非同步無理檢測。
     */
    schedule(notes, options = {}, onComplete = null) {
        this.cancel();
        const myRunId = this._runId;
        this._setBusy(true);
        const delayMs = Math.max(0, Number(options.delayMs) || 120);

        const startRun = () => {
            this._debounceTimer = null;
            if (myRunId !== this._runId) return;
            this._running = true;
            analyzeChartImpossibleAsync(notes, {
                ...options,
                isCancelled: () => myRunId !== this._runId,
            }).then((res) => {
                if (myRunId !== this._runId || res.cancelled) return;
                this._running = false;
                this._setBusy(false);
                if (typeof onComplete === 'function') {
                    onComplete(res);
                }
            }).catch((err) => {
                if (myRunId !== this._runId) return;
                this._running = false;
                this._setBusy(false);
                console.warn('[ImpossibleCheck] 檢測過程發生例外:', err);
            });
        };

        if (delayMs > 0) {
            this._debounceTimer = setTimeout(startRun, delayMs);
        } else {
            startRun();
        }
    }
}
