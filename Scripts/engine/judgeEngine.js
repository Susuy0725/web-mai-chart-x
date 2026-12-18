import { cullSlideBucket } from '../core/simaiLogicControler.js';
import { getNoteBaseScores, getNoteJudgeScore, calcAchievement, calcAchievementMinus } from '../core/noteScore.js';
import { touchRefPos } from '../core/chartGeometry.js';
import { isSimplayVirtualFingerEnabled } from '../core/settingNormalizers.js';
import { getSlideJudgeQueue, getSlideStepState, getSlideBranchPath } from './slidetables.js';

export const FRAME_SEC = 1 / 60; // 0.0166667s (16.67ms)
export const SIMPLAY_TICK_SEC = FRAME_SEC; // 模擬遊玩固定邏輯步進週期 (60Hz 絕對格線，確保跨幀率／跨倍速完全可復現)
export const OFFSET_HEATMAP_BINS = 31;
export const OFFSET_HEATMAP_HALF_MS = 155; // 31 bins * 10ms = [-155, +155]，中心 bin 15 = [-5, +5)ms

/**
 * 依據固定模擬格線編號 tickIdx 產生可穩定復現的模擬偏移量（取代 Math.random）。
 * @param {number} tickIdx
 * @param {number} maxOffset
 * @returns {number}
 */
export function computeDeterministicRandomOffset(tickIdx, maxOffset) {
    const maxOff = Number(maxOffset) || 0;
    if (!(maxOff > 0)) return 0;
    let x = (Math.imul(tickIdx | 0, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
    x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) >>> 0;
    x = Math.imul(x ^ (x >>> 12), 0x297a2d39) >>> 0;
    const u = ((x ^ (x >>> 15)) >>> 0) / 4294967296;
    return (u - 0.5) * maxOff * 2;
}

export const JUDGE_WINDOWS = {
    TAP: {
        CRITICAL_PERFECT: 1 * FRAME_SEC,            // <= 16.67ms (嚴格 1 幀大P / CP)
        PERMISSIVE_CRITICAL_PERFECT: 2.5 * FRAME_SEC, // <= 41.67ms (寬鬆：補償 60fps / 行動裝置幀率誤差)
        PERFECT_2ND: 2 * FRAME_SEC,                 // <= 33.33ms (2nd Perfect，分 Fast/Late)
        PERFECT_3RD: 3 * FRAME_SEC,                 // <= 50.00ms (3rd Perfect，分 Fast/Late)
        GREAT_1ST: 4 * FRAME_SEC,                   // <= 66.67ms (1st Great，分 Fast/Late)
        GREAT_2ND: 5 * FRAME_SEC,                   // <= 83.33ms (2nd Great，分 Fast/Late)
        GREAT_3RD: 6 * FRAME_SEC,                   // <= 100.00ms (3rd Great，分 Fast/Late)
        GOOD: 9 * FRAME_SEC                         // <= 150.00ms (Good，分 Fast/Late)
    },
    TOUCH: {
        FAST_WINDOW: 9 * FRAME_SEC,                 // -9 至 0 幀 (-150ms) 起進入 Touch 判定窗口 (NoteJudge.GetNoteCheckStart(Touch) = -9f)
        CRITICAL_PERFECT: 9 * FRAME_SEC,            // -9 至 +9 幀 (±150ms) 均為 Critical Perfect
        PERMISSIVE_CRITICAL_PERFECT: 9 * FRAME_SEC, // Touch CP 已達 ±9 幀 (300ms)，維持 +9 幀以保留 +9~+10.5 幀 LatePerfect (Break 2550)
        PERFECT_LATE_2ND: 10.5 * FRAME_SEC,         // +9 至 +10.5 幀 (LatePerfect, Break 2550)
        PERFECT_LATE: 12 * FRAME_SEC,               // +10.5 至 +12 幀 (LatePerfect2nd, Break 2500, 200ms)
        GREAT_LATE_1ST: 13 * FRAME_SEC,        // +12 至 +13 幀 (LateGreat, Break 2000)
        GREAT_LATE_2ND: 14 * FRAME_SEC,        // +13 至 +14 幀 (LateGreat2nd, Break 1500)
        GREAT_LATE: 15 * FRAME_SEC,            // +14 至 +15 幀 (LateGreat3rd, Break 1250, 250ms)
        GOOD_LATE: 18 * FRAME_SEC              // +15 至 +18 幀 (LateGood, Break 1000, 300ms)
    },
    SLIDE: {
        BASE_3RD_PERFECT_SEC: 14 * FRAME_SEC,  // 基礎 ±14 幀
        FAST_GREAT_1ST_SEC: 18 * FRAME_SEC,    // Fast -14 ~ -18 幀
        FAST_GREAT_2ND_SEC: 22 * FRAME_SEC,    // Fast -18 ~ -22 幀
        FAST_GREAT_3RD_SEC: 26 * FRAME_SEC,    // Fast -22 ~ -26 幀
        LATE_GREAT_1ST_SEC: 16 * FRAME_SEC,    // Late +14 ~ +16 幀
        LATE_GREAT_2ND_SEC: 22 * FRAME_SEC,    // Late +16 ~ +22 幀
        LATE_GREAT_3RD_SEC: 26 * FRAME_SEC,    // Late +22 ~ +26 幀
        GOOD_AREA_SEC: 36 * FRAME_SEC          // ±36 幀 (600.00ms)
    },
    HOLD: {
        RELEASE_IGNORE_SEC: 3 * FRAME_SEC,     // 0.0500s (3 幀鬆開等待保護)
        HEAD_IGNORE_SEC: 6 * FRAME_SEC,        // 0.1000s (Hold 起始忽略 6 幀)
        TOUCH_HEAD_IGNORE_SEC: 15 * FRAME_SEC, // 0.2500s (Touch-Hold 起始忽略 15 幀)
        TAIL_IGNORE_SEC: 12 * FRAME_SEC        // 0.2000s (結尾提前放開忽略 12 幀)
    }
};

export function lowerBound(arr, val) {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (arr[mid] < val) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

export function upperBound(arr, val) {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (arr[mid] <= val) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

export function calcPiecewiseSpeed(x) {
    if (x >= 1) return x * 0.8833 + 0.8167;
    if (x <= -1) return x * 0.8833 - 0.8167;
    return x * 1.7;
}

function compareComboEvents(a, b) {
    if (a.time !== b.time) return a.time - b.time;
    if (a.isHit !== b.isHit) return a.isHit ? -1 : 1;
    return 0;
}

export function createFreshOffsetStats() {
    return {
        bins: new Int32Array(OFFSET_HEATMAP_BINS),
        eventsTime: [],
        eventsBin: [],
        hitCount: 0,
        fastCount: 0,
        lateCount: 0,
        missCount: 0,
        sumMs: 0,
        sumSqMs: 0,
        revision: 0,
    };
}

export function createFreshScoreState() {
    return {
        settledCursor: 0,
        pendingNotes: [],
        pendingSet: new Set(),
        committedNormalScore: 0,
        committedBonusScore: 0,
        committedLostNormalScore: 0,
        committedLostBonusScore: 0,
        committedQty: { tap: 0, hold: 0, slide: 0, touch: 0, break: 0 },
        committedGradeQty: {
            tap: { cp: 0, perfect: 0, great: 0, good: 0, miss: 0 },
            hold: { cp: 0, perfect: 0, great: 0, good: 0, miss: 0 },
            slide: { cp: 0, perfect: 0, great: 0, good: 0, miss: 0 },
            touch: { cp: 0, perfect: 0, great: 0, good: 0, miss: 0 },
            break: { cp: 0, perfect: 0, great: 0, good: 0, miss: 0 },
        },
        committedCombo: 0,
        pendingComboEvents: [],
        lastGlobalTime: -Infinity,
        offsetStats: createFreshOffsetStats(),
    };
}

function recordJudgeOffsetSample(scoreState, note, sampleTime) {
    const stats = scoreState?.offsetStats;
    if (!stats || !note || note.isMine || note._seekAutoCompleted) return;
    const diffMSec = note.judgeResult?.diffMSec;
    if (!Number.isFinite(diffMSec)) return;

    const binWidth = (OFFSET_HEATMAP_HALF_MS * 2) / OFFSET_HEATMAP_BINS;
    const rawBin = Math.floor((diffMSec + OFFSET_HEATMAP_HALF_MS) / binWidth);
    const binIdx = rawBin < 0 ? 0 : (rawBin >= OFFSET_HEATMAP_BINS ? OFFSET_HEATMAP_BINS - 1 : rawBin);

    stats.bins[binIdx]++;
    stats.eventsTime.push(Number.isFinite(sampleTime) ? sampleTime : (note.time || 0));
    stats.eventsBin.push(binIdx);
    stats.hitCount++;
    if (diffMSec < 0) stats.fastCount++;
    else if (diffMSec > 0) stats.lateCount++;
    stats.sumMs += diffMSec;
    stats.sumSqMs += diffMSec * diffMSec;
    stats.revision++;
}

function recordJudgeMiss(scoreState, note) {
    const stats = scoreState?.offsetStats;
    if (!stats || !note || note.isMine || note._seekAutoCompleted) return;
    stats.missCount++;
    stats.revision++;
}

function resolveJudgeGradeKey(note, isHit) {
    if (!isHit) return 'miss';
    const grade = note?.judgeResult?.grade;
    if (grade === 'CRITICAL_PERFECT') return 'cp';
    if (grade === 'PERFECT') return 'perfect';
    if (grade === 'GREAT') return 'great';
    if (grade === 'GOOD') return 'good';
    if (grade === 'MISS') return 'miss';
    return 'cp';
}

function commitNoteGradeQty(scoreState, category, note, isHit) {
    const bucket = scoreState?.committedGradeQty?.[category];
    if (!bucket) return;
    bucket[resolveJudgeGradeKey(note, isHit)]++;
}

export function linkChainSlides(notes) {
    if (!notes || !Array.isArray(notes)) return;
    let currentChain = [];

    const starMap = new Map();
    for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        if (n.type === 'tap' || n.type === 'touch') {
            const key = `${Math.round(n.time * 1000)}_${n.pos}`;
            if (!starMap.has(key)) {
                starMap.set(key, n);
            }
        }
    }

    const finalizeChain = (chain) => {
        if (!chain || chain.length === 0) return;
        const tail = chain[chain.length - 1];
        for (let j = 0; j < chain.length; j++) {
            chain[j].chainTail = tail;
            chain[j].chainList = chain;
        }
    };

    for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        if (n.type !== 'slide') continue;

        if (n.firstSlide) {
            finalizeChain(currentChain);
            currentChain = [n];
            n.prevSlide = null;
            n.chainLeader = n;

            const key = `${Math.round(n.time * 1000)}_${n.pos}`;
            if (starMap.has(key)) {
                n.headNote = starMap.get(key);
            }

            if (n.lastSlide) {
                finalizeChain(currentChain);
                currentChain = [];
            }
        } else if (currentChain.length > 0) {
            const prev = currentChain[currentChain.length - 1];
            n.prevSlide = prev;
            prev.nextSlide = n;
            n.chainLeader = currentChain[0];
            currentChain.push(n);

            if (n.lastSlide) {
                finalizeChain(currentChain);
                currentChain = [];
            }
        } else {
            n.chainLeader = n;
            n.chainTail = n;
            n.chainList = [n];
        }
    }
    finalizeChain(currentChain);
}

function areTouchNotesAdjacent(a, b) {
    if (a === b) return true;
    const typeA = a.touchPos;
    const typeB = b.touchPos;
    const posA = Number(a.pos) || 1;
    const posB = Number(b.pos) || 1;

    if (typeA === 'C' && typeB === 'C') return true;
    if (typeA === 'C') return typeB === 'B';
    if (typeB === 'C') return typeA === 'B';

    if (typeA === 'B' && typeB === 'B') {
        const diff = Math.abs(posA - posB);
        return diff === 1 || diff === 7;
    }

    if ((typeA === 'B' || typeA === 'A') && (typeB === 'E' || (typeA === 'A' && typeB === 'D'))) {
        return posB === posA || posB === (posA % 8) + 1;
    }
    if ((typeB === 'B' || typeB === 'A') && (typeA === 'E' || (typeB === 'A' && typeA === 'D'))) {
        return posA === posB || posA === (posB % 8) + 1;
    }

    if ((typeA === 'A' && typeB === 'B') || (typeA === 'B' && typeB === 'A')) return posA === posB;
    if ((typeA === 'D' && typeB === 'E') || (typeA === 'E' && typeB === 'D')) return posA === posB;

    return false;
}

export function linkTouchGroups(notes) {
    if (!notes || !Array.isArray(notes)) return;

    const timeBuckets = new Map();
    for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        if (n.type !== 'touch') continue;
        n.touchGroup = null;
        if (n.isMine || n.isHold || (n.holdDuration && n.holdDuration > 0)) continue;
        const timeKey = Math.round(n.time * 1000);
        if (!timeBuckets.has(timeKey)) {
            timeBuckets.set(timeKey, []);
        }
        timeBuckets.get(timeKey).push(n);
    }

    for (const [timeKey, groupNotes] of timeBuckets) {
        if (groupNotes.length === 1) {
            const grp = {
                id: `tg_${timeKey}_0`,
                notes: [groupNotes[0]],
                size: 1,
                lastJudgeResult: null,
                isResolved: false
            };
            groupNotes[0].touchGroup = grp;
            continue;
        }

        const visited = new Set();
        let subIndex = 0;

        for (let i = 0; i < groupNotes.length; i++) {
            const startNote = groupNotes[i];
            if (visited.has(startNote)) continue;

            const component = [];
            const queue = [startNote];
            visited.add(startNote);

            while (queue.length > 0) {
                const curr = queue.shift();
                component.push(curr);

                for (let j = 0; j < groupNotes.length; j++) {
                    const neighbor = groupNotes[j];
                    if (!visited.has(neighbor) && areTouchNotesAdjacent(curr, neighbor)) {
                        visited.add(neighbor);
                        queue.push(neighbor);
                    }
                }
            }

            const grp = {
                id: `tg_${timeKey}_${subIndex++}`,
                notes: component,
                size: component.length,
                lastJudgeResult: null,
                isResolved: false
            };

            for (const n of component) {
                n.touchGroup = grp;
            }
        }
    }
}

export function prepareChartForPlayJudge(dataObj) {
    if (!dataObj || !Array.isArray(dataObj.notes)) return;
    linkChainSlides(dataObj.notes);
    linkTouchGroups(dataObj.notes);
    preparePlayNotesIndex(dataObj);
}

export function preparePlayNotesIndex(dataObj) {
    if (!dataObj || !Array.isArray(dataObj.notes)) return;
    const notes = dataObj.notes;
    const len = notes.length;
    const noteTimes = new Float64Array(len);
    const nsTimes = [];
    const nsIndexes = [];
    const longNotes = [];
    const slowFutureNotes = [];
    let isSorted = true;
    let minAbsHispeed = 1;

    for (let i = 0; i < len; i++) {
        const n = notes[i];
        noteTimes[i] = n.time;
        if (i > 0 && n.time < notes[i - 1].time) {
            isSorted = false;
        }
        if (n.type === 'touch') {
            const tSensor = (n.touchPos === 'C') ? 'C' : (n.touchPos + n.pos);
            n._touchSensor = tSensor;
            n._laneKey = (n.touchPos === 'C') ? 'TOUCH_C' : ('TOUCH_' + n.touchPos + '_' + n.pos);
            n._slotKey = (n.touchPos === 'C') ? 'C' : ((n.touchPos === 'A') ? ('BTN_A_' + n.pos) : tSensor);
            if (n.holdDuration > 0) {
                n._riserId = 'riser_' + n.pos + '_' + n.time;
            }
        } else {
            n._kSensor = 'K' + n.pos;
            n._aSensor = 'A' + n.pos;
            n._laneKey = 'OUTER_' + n.pos;
            n._slotKey = 'BTN_A_' + n.pos;
        }
        if (n.type !== 'slide' && n.index !== undefined && n.index !== null) {
            nsTimes.push(n.time);
            nsIndexes.push(n.index);
        }
        const skipT = (n.holdDuration ?? 0) + (n.slideDuration ?? 0) + (n.slideDelay ?? 0) + (n.cullSkipExtend ?? 0);
        if (skipT + 1.0 > 3.5) {
            longNotes.push(i);
        }
        const hs = Math.abs(n.hispeed ?? 1);
        if (hs < 0.25) {
            slowFutureNotes.push(i);
        } else if (hs < minAbsHispeed) {
            minAbsHispeed = hs;
        }
    }

    dataObj._noteTimes = noteTimes;
    dataObj._nonSlideTimes = new Float64Array(nsTimes);
    dataObj._nonSlideIndexes = new Int32Array(nsIndexes);
    dataObj._longNotes = longNotes;
    dataObj._slowFutureNotes = slowFutureNotes;
    dataObj._isSorted = isSorted;
    dataObj._minAbsHispeed = minAbsHispeed;
    dataObj._playRuntime = {
        judgeCursor: 0,
        judgeActiveHolds: [],
        judgeHoldSet: new Set(),
        stateCursor: 0,
        stateActiveLongs: [],
        stateLongSet: new Set(),
        lastJudgeTime: -Infinity,
        lastStateTime: -Infinity,
        scoreState: createFreshScoreState(),
    };
}

export function resetPlayRuntimeCursors(dataObj) {
    if (!dataObj) return;
    if (Array.isArray(dataObj.notes)) {
        for (let i = 0; i < dataObj.notes.length; i++) {
            dataObj.notes[i]._settledCommitted = false;
        }
    }
    if (!dataObj._playRuntime) {
        preparePlayNotesIndex(dataObj);
        return;
    }
    const rt = dataObj._playRuntime;
    rt.judgeCursor = 0;
    rt.judgeActiveHolds.length = 0;
    rt.judgeHoldSet.clear();
    rt.stateCursor = 0;
    rt.stateActiveLongs.length = 0;
    rt.stateLongSet.clear();
    rt.lastJudgeTime = -Infinity;
    rt.lastStateTime = -Infinity;
    rt.scoreState = createFreshScoreState();
}

export function makeCriticalPerfectResult(note) {
    const isBreak = !!note?.isBreak;
    return {
        grade: 'CRITICAL_PERFECT',
        subGrade: '',
        isFast: false,
        diffMSec: 0,
        isBreak,
        scoreMultiplier: 1.0,
        breakMultiplier: 1.0,
        breakScoreValue: isBreak ? 2600 : 0,
    };
}

export function makeMineMissResult(note, { isTooFast = true, diffMSec = 0 } = {}) {
    const isBreak = !!note?.isBreak;
    return {
        grade: 'MISS',
        subGrade: isTooFast ? 'TOO_FAST' : '',
        isFast: !!isTooFast,
        diffMSec,
        isBreak,
        scoreMultiplier: 0,
        breakMultiplier: 0,
        breakScoreValue: 0,
        normalScore: 0,
        breakBonus: 0,
    };
}

function defaultSpawnJudgeEffect(renderer, note, judgeResult, time) {
    if (!renderer) return;
    renderer.spawnJudgeEffect(note, judgeResult, time);
}

/**
 * Touch-Group (同花色/相連區域群組) 容錯傳導判定
 */
export function resolveTouchGroup(group, lastResult, triggerSourceNote = null, {
    globalTime = 0,
    audioNow = globalTime,
    renderer = null,
    audioManager = null,
    spawnJudgeEffect = null,
} = {}) {
    if (!group || group.size < 3 || group.isResolved || !lastResult || lastResult.grade === 'MISS') return;
    group.lastJudgeResult = lastResult;

    const judgedCount = group.notes.filter(n => n.triggered || n === triggerSourceNote).length;

    if (judgedCount > group.size * 0.5) {
        group.isResolved = true;
        const resultTemplate = { ...group.lastJudgeResult };
        const emitJudgeFx = spawnJudgeEffect || ((n, res) => defaultSpawnJudgeEffect(renderer, n, res, globalTime));

        for (let i = 0; i < group.notes.length; i++) {
            const remainNote = group.notes[i];
            if (!remainNote.triggered) {
                remainNote.triggered = true;
                remainNote.triggeredTime = globalTime;
                remainNote.judgeResult = { ...resultTemplate };
                emitJudgeFx(remainNote, remainNote.judgeResult);
                audioManager?.queueHitSound?.(remainNote, audioNow, remainNote.judgeResult.grade);
                remainNote._startEffectPlayed = true;

                if (renderer && remainNote.judgeResult.grade !== 'MISS') {
                    const posInfo = touchRefPos[remainNote.touchPos]
                        ? touchRefPos[remainNote.touchPos][remainNote.touchPos === "C" ? 0 : remainNote.pos - 1]
                        : { x: 0, y: 0 };
                    if (remainNote.holdDuration > 0 || remainNote.isHold) {
                        renderer.queueHitEffect?.(null, 0, remainNote.judgeResult, posInfo.x, posInfo.y);
                    } else {
                        renderer.queueTouchEffect?.(0, remainNote.judgeResult, posInfo.x, posInfo.y);
                    }
                }

                if (remainNote.isHanabi && remainNote.judgeResult.grade !== 'MISS') {
                    audioManager?.queueSoundSingle?.('hanabi', audioNow);
                }

                if (remainNote.holdDuration > 0 || remainNote.isHold) {
                    remainNote._holdPressed = true;
                    remainNote.isHolding = true;
                    remainNote._headJudge = { ...remainNote.judgeResult };
                }
            }
        }
    }
}

export function evaluateHitGrade(diffSec, note, judgePolicy = 'permissive') {
    const isTouch = (note.type === 'touch');
    const isFast = diffSec < 0;
    const absDiff = Math.abs(diffSec);
    const diffMSec = Math.round(diffSec * 1000 * 10) / 10;
    const isStrict = (judgePolicy === 'strict');

    let grade = 'MISS';
    let subGrade = '';
    let scoreMultiplier = 0;
    let breakMultiplier = 0;
    let breakScoreValue = 0;

    if (isTouch) {
        const win = JUDGE_WINDOWS.TOUCH;
        if (isFast && absDiff > win.FAST_WINDOW) {
            return null;
        }
        const touchCPWindow = isStrict ? win.CRITICAL_PERFECT : win.PERMISSIVE_CRITICAL_PERFECT;

        if (isFast || diffSec <= touchCPWindow) {
            grade = 'CRITICAL_PERFECT';
            subGrade = '';
            scoreMultiplier = 1.0;
            breakMultiplier = 1.0;
            breakScoreValue = 2600;
        } else if (diffSec <= win.PERFECT_LATE_2ND) {
            grade = 'PERFECT';
            subGrade = 'LATE';
            scoreMultiplier = 1.0;
            breakMultiplier = 0.75;
            breakScoreValue = 2550;
        } else if (diffSec <= win.PERFECT_LATE) {
            grade = 'PERFECT';
            subGrade = 'LATE';
            scoreMultiplier = 1.0;
            breakMultiplier = 0.5;
            breakScoreValue = 2500;
        } else if (diffSec <= win.GREAT_LATE_1ST) {
            grade = 'GREAT';
            subGrade = 'LATE';
            scoreMultiplier = 0.8;
            breakMultiplier = 0.4;
            breakScoreValue = 2000;
        } else if (diffSec <= win.GREAT_LATE_2ND) {
            grade = 'GREAT';
            subGrade = 'LATE';
            scoreMultiplier = note.isBreak ? 0.6 : 0.8;
            breakMultiplier = 0.4;
            breakScoreValue = 1500;
        } else if (diffSec <= win.GREAT_LATE) {
            grade = 'GREAT';
            subGrade = 'LATE';
            scoreMultiplier = note.isBreak ? 0.5 : 0.8;
            breakMultiplier = 0.4;
            breakScoreValue = 1250;
        } else if (diffSec <= win.GOOD_LATE) {
            grade = 'GOOD';
            subGrade = 'LATE';
            scoreMultiplier = note.isBreak ? 0.4 : 0.5;
            breakMultiplier = 0.3;
            breakScoreValue = 1000;
        } else {
            grade = 'MISS';
            subGrade = '';
            scoreMultiplier = 0;
            breakMultiplier = 0;
            breakScoreValue = 0;
        }
    } else {
        const win = JUDGE_WINDOWS.TAP;
        const tapCPWindow = isStrict ? win.CRITICAL_PERFECT : win.PERMISSIVE_CRITICAL_PERFECT;
        if (absDiff <= tapCPWindow) {
            grade = 'CRITICAL_PERFECT';
            subGrade = '';
            scoreMultiplier = 1.0;
            breakMultiplier = 1.0;
            breakScoreValue = 2600;
        } else if (absDiff <= win.PERFECT_2ND) {
            grade = 'PERFECT';
            subGrade = isFast ? 'FAST' : 'LATE';
            scoreMultiplier = 1.0;
            breakMultiplier = 0.75;
            breakScoreValue = 2550;
        } else if (absDiff <= win.PERFECT_3RD) {
            grade = 'PERFECT';
            subGrade = isFast ? 'FAST' : 'LATE';
            scoreMultiplier = 1.0;
            breakMultiplier = 0.5;
            breakScoreValue = 2500;
        } else if (absDiff <= win.GREAT_1ST) {
            grade = 'GREAT';
            subGrade = isFast ? 'FAST' : 'LATE';
            scoreMultiplier = 0.8;
            breakMultiplier = 0.4;
            breakScoreValue = 2000;
        } else if (absDiff <= win.GREAT_2ND) {
            grade = 'GREAT';
            subGrade = isFast ? 'FAST' : 'LATE';
            scoreMultiplier = note.isBreak ? 0.6 : 0.8;
            breakMultiplier = 0.4;
            breakScoreValue = 1500;
        } else if (absDiff <= win.GREAT_3RD) {
            grade = 'GREAT';
            subGrade = isFast ? 'FAST' : 'LATE';
            scoreMultiplier = note.isBreak ? 0.5 : 0.8;
            breakMultiplier = 0.4;
            breakScoreValue = 1250;
        } else if (absDiff <= win.GOOD) {
            grade = 'GOOD';
            subGrade = isFast ? 'FAST' : 'LATE';
            scoreMultiplier = note.isBreak ? 0.4 : 0.5;
            breakMultiplier = 0.3;
            breakScoreValue = 1000;
        }
    }

    if (note.isEx && grade !== 'MISS') {
        grade = 'CRITICAL_PERFECT';
        subGrade = '';
        scoreMultiplier = 1.0;
        breakMultiplier = 1.0;
        breakScoreValue = 2600;
    }

    if (note.isMine) {
        const isTooFast = (grade === 'CRITICAL_PERFECT') || (grade !== 'MISS' && isFast);
        grade = 'MISS';
        subGrade = isTooFast ? 'TOO_FAST' : '';
        scoreMultiplier = 0;
        breakMultiplier = 0;
        breakScoreValue = 0;
    }

    const { normalScore, bonusScore } = getNoteJudgeScore(note, {
        grade,
        scoreMultiplier,
        breakMultiplier,
        breakScoreValue,
    });
    return { grade, subGrade, isFast, diffMSec, isBreak: !!note.isBreak, scoreMultiplier, breakMultiplier, breakScoreValue, normalScore, breakBonus: bonusScore };
}

export function evaluateSlideGrade(diffSec, note) {
    const win = JUDGE_WINDOWS.SLIDE;
    const isFast = diffSec < 0;
    const absDiff = Math.abs(diffSec);
    const diffMSec = Math.round(diffSec * 1000 * 10) / 10;

    const lastWaitSec = note.lastWaitTimeSec ?? (note.slideDuration * (note.tableConst || 0.18));
    const extSec = lastWaitSec / 4;
    const PERFECT_SEC = Math.min(win.GOOD_AREA_SEC, win.BASE_3RD_PERFECT_SEC + extSec);
    const great1st = isFast ? win.FAST_GREAT_1ST_SEC : win.LATE_GREAT_1ST_SEC;
    const great2nd = isFast ? win.FAST_GREAT_2ND_SEC : win.LATE_GREAT_2ND_SEC;
    const great3rd = isFast ? win.FAST_GREAT_3RD_SEC : win.LATE_GREAT_3RD_SEC;

    let grade = 'GOOD';
    let subGrade = isFast ? 'FAST' : 'LATE';
    let scoreMultiplier = note.isBreak ? 0.4 : 0.5;
    let breakMultiplier = 0.3;
    let breakScoreValue = 1000;

    if (absDiff <= PERFECT_SEC) {
        grade = 'CRITICAL_PERFECT';
        subGrade = '';
        scoreMultiplier = 1.0;
        breakMultiplier = 1.0;
        breakScoreValue = 2600;
    } else if (absDiff <= great1st) {
        grade = 'GREAT';
        subGrade = isFast ? 'FAST' : 'LATE';
        scoreMultiplier = 0.8;
        breakMultiplier = 0.4;
        breakScoreValue = 2000;
    } else if (absDiff <= great2nd) {
        grade = 'GREAT';
        subGrade = isFast ? 'FAST' : 'LATE';
        scoreMultiplier = note.isBreak ? 0.6 : 0.8;
        breakMultiplier = 0.4;
        breakScoreValue = 1500;
    } else if (absDiff <= great3rd) {
        grade = 'GREAT';
        subGrade = isFast ? 'FAST' : 'LATE';
        scoreMultiplier = note.isBreak ? 0.5 : 0.8;
        breakMultiplier = 0.4;
        breakScoreValue = 1250;
    }

    if (note.isEx && grade !== 'MISS') {
        grade = 'CRITICAL_PERFECT';
        subGrade = '';
        scoreMultiplier = 1.0;
        breakMultiplier = 1.0;
        breakScoreValue = 2600;
    }

    if (note.isMine) {
        const isTooFast = (grade === 'CRITICAL_PERFECT') || (grade !== 'MISS' && isFast);
        grade = 'MISS';
        subGrade = isTooFast ? 'TOO_FAST' : '';
        scoreMultiplier = 0;
        breakMultiplier = 0;
        breakScoreValue = 0;
    }

    const { normalScore, bonusScore } = getNoteJudgeScore(note, {
        grade,
        scoreMultiplier,
        breakMultiplier,
        breakScoreValue,
    });
    return { grade, subGrade, isFast, diffMSec, isBreak: !!note.isBreak, scoreMultiplier, breakMultiplier, breakScoreValue, normalScore, breakBonus: bonusScore };
}

export function evaluateHoldTotalGrade(note, headJudge, releaseDuration, holdDuration, bodyPressed, isTouchHold) {
    if (note?.isMine) {
        return makeMineMissResult(note);
    }

    const headIgnoreSec = isTouchHold
        ? JUDGE_WINDOWS.HOLD.TOUCH_HEAD_IGNORE_SEC
        : JUDGE_WINDOWS.HOLD.HEAD_IGNORE_SEC;
    const tailIgnoreSec = JUDGE_WINDOWS.HOLD.TAIL_IGNORE_SEC;
    const totalIgnoreSec = headIgnoreSec + tailIgnoreSec;

    const headGrade = headJudge?.grade || 'MISS';
    const headSub = headJudge?.subGrade || '';
    const isBreak = !!note.isBreak;

    const makeResult = (grade, subGrade = '', scoreMult = null, breakMult = null, breakScore = null) => {
        let sMult = scoreMult;
        if (sMult === null) {
            if (grade === 'CRITICAL_PERFECT' || grade === 'PERFECT') sMult = 1.0;
            else if (grade === 'GREAT') sMult = 0.8;
            else if (grade === 'GOOD') sMult = isBreak ? 0.4 : 0.5;
            else sMult = 0;
        }
        let bMult = 0;
        let bScore = 0;
        if (isBreak) {
            if (grade === 'CRITICAL_PERFECT') {
                bMult = 1.0;
                bScore = 2600;
            } else if (grade === 'PERFECT') {
                bMult = breakMult ?? headJudge?.breakMultiplier ?? 0.75;
                bScore = breakScore ?? (bMult === 0.5 ? 2500 : 2550);
            } else if (grade === 'GREAT') {
                bMult = breakMult ?? 0.4;
                bScore = breakScore ?? (sMult <= 0.5 ? 1250 : (sMult <= 0.6 ? 1500 : 2000));
            } else if (grade === 'GOOD') {
                bMult = 0.3;
                bScore = 1000;
            }
        }
        const { normalScore, bonusScore } = getNoteJudgeScore(note, {
            grade,
            scoreMultiplier: sMult,
            breakMultiplier: bMult,
            breakScoreValue: bScore,
        });
        const hasHeadTiming = headGrade !== 'MISS' && Number.isFinite(headJudge?.diffMSec);
        return {
            grade,
            subGrade: grade === 'CRITICAL_PERFECT' || grade === 'MISS' ? '' : subGrade,
            isFast: hasHeadTiming ? Boolean(headJudge.isFast) : false,
            diffMSec: hasHeadTiming ? headJudge.diffMSec : null,
            isBreak,
            scoreMultiplier: sMult,
            breakMultiplier: bMult,
            breakScoreValue: bScore,
            normalScore,
            breakBonus: bonusScore,
        };
    };

    if (holdDuration <= totalIgnoreSec) {
        return makeResult(
            headGrade,
            headSub,
            headJudge?.scoreMultiplier ?? null,
            headJudge?.breakMultiplier ?? null,
            headJudge?.breakScoreValue ?? null
        );
    }

    const realityHT = holdDuration - totalIgnoreSec;
    const fallbackSub = (headGrade === 'CRITICAL_PERFECT' || headGrade === 'MISS') ? 'LATE' : headSub;

    if (!bodyPressed) {
        return (headGrade === 'MISS') ? makeResult('MISS', '') : makeResult('GOOD', fallbackSub);
    }

    const releasePercent = Math.min(100, Math.ceil((Math.max(0, releaseDuration) / realityHT) * 100));

    if (releasePercent <= 0) {
        if (headGrade === 'MISS') return makeResult('GOOD', 'LATE');
        return makeResult(
            headGrade,
            headSub,
            headJudge?.scoreMultiplier ?? null,
            headJudge?.breakMultiplier ?? null,
            headJudge?.breakScoreValue ?? null
        );
    }

    if (releasePercent <= 33) {
        if (headGrade === 'CRITICAL_PERFECT') return makeResult('PERFECT', 'LATE', 1.0, 0.75, 2550);
        if (headGrade === 'MISS') return makeResult('GOOD', 'LATE');
        return makeResult(
            headGrade,
            headSub,
            headJudge?.scoreMultiplier ?? null,
            headJudge?.breakMultiplier ?? null,
            headJudge?.breakScoreValue ?? null
        );
    }

    if (releasePercent <= 67) {
        if (headGrade === 'CRITICAL_PERFECT') return makeResult('GREAT', 'LATE', 0.8, 0.4, 2000);
        if (headGrade === 'PERFECT') return makeResult('GREAT', headSub, 0.8, 0.4, 2000);
        if (headGrade === 'GREAT') {
            return makeResult(
                'GREAT',
                headSub,
                headJudge?.scoreMultiplier ?? 0.8,
                headJudge?.breakMultiplier ?? 0.4,
                headJudge?.breakScoreValue ?? 2000
            );
        }
        return makeResult('GOOD', fallbackSub);
    }

    if (releasePercent <= 95) {
        return makeResult('GOOD', fallbackSub);
    }

    return (headGrade === 'MISS') ? makeResult('MISS', '') : makeResult('GOOD', fallbackSub);
}

export function resetNotesForSeek(datas, targetGlobalTime, {
    usedSensorsThisFrame = null,
    audioManager = null,
    simplayController = null,
    forceResetPast = false,
} = {}) {
    if (!datas || !datas.notes) return;
    usedSensorsThisFrame?.clear?.();
    simplayController?.reset?.();
    resetPlayRuntimeCursors(datas);

    for (let i = 0; i < datas.notes.length; i++) {
        const note = datas.notes[i];
        const skipT = (note.holdDuration ?? 0) + (note.slideDuration ?? 0) + (note.slideDelay ?? 0) + (note.cullSkipExtend ?? 0);
        const startTargetT = note.time + (note.slideDelay ?? 0);
        const endTargetT = note.time + skipT;
        const isHoldNote = (note.type === 'hold' || note.isHold || (note.type === 'touch' && ((note.holdDuration ?? 0) > 0 || note.isHold)));
        note._simplayUseButton = undefined;

        if (note.type === 'slide') {
            if (endTargetT < targetGlobalTime) {
                if (forceResetPast || (!note._slideJudged && !note.slideFinish)) {
                    note.triggered = true;
                    note.headTriggered = true;
                    note.triggeredTime = note.time;
                    note.unlocked = true;
                    note.slideFinish = true;
                    note.chainFinished = true;
                    note.hideStar = true;
                    note._slideJudged = true;
                    note._judgeEffectSpawned = true;
                    note._judgeSettleTime = endTargetT;
                    note.slideProgress = note.isMine ? 0 : 1;
                    note._startEffectPlayed = true;
                    note._slideStartPlayed = true;
                    note._endEffectPlayed = true;
                    note._simplayAutoCompleted = false;
                    note._seekAutoCompleted = true;
                    note._mineTouched = false;
                    note._mineBarsHidden = !!note.isMine;
                    note.judgeResult = makeCriticalPerfectResult(note);
                }
            } else {
                note._endEffectPlayed = false;
                note.slideFinish = false;
                note.chainFinished = false;
                note.hideStar = false;
                note._slideJudged = false;
                note._judgeEffectSpawned = false;
                note._judgeSettleTime = null;
                note.judgeResult = null;
                note._simplayAutoCompleted = false;
                note._seekAutoCompleted = false;
                note._mineTouched = false;
                note._mineBarsHidden = false;
                note.slideProgress = 0;
                note._lastSimStepIdx = undefined;
                note._singleAreaTriggered = false;
                note.judgeQueue = null;
                note.judgeQueues = null;
                note._fullJudgeQueue = null;
                note._fullJudgeQueues = null;
                note._totalAreasCount = 0;

                if (startTargetT >= targetGlobalTime) {
                    note._startEffectPlayed = false;
                    note._slideStartPlayed = false;
                    note.unlocked = false;
                } else {
                    note.unlocked = true;
                    note._startEffectPlayed = true;
                    note._slideStartPlayed = true;
                }

                if (note.time >= targetGlobalTime) {
                    note.triggered = false;
                    note.headTriggered = false;
                } else {
                    note.triggered = true;
                    note.headTriggered = true;
                    note.triggeredTime = note.time;
                }
            }
        } else if (isHoldNote) {
            if (endTargetT < targetGlobalTime) {
                if (forceResetPast || (!note.holdFinish && !note.judgeResult)) {
                    note.triggered = true;
                    note.triggeredTime = note.time;
                    note._holdPressed = !note.isMine;
                    note.isHolding = false;
                    note.holdFinish = true;
                    note._headMiss = false;
                    note._seekAutoCompleted = true;
                    note._mineTouched = false;
                    note._mineHeadPassed = !!note.isMine;
                    note._headJudge = makeCriticalPerfectResult(note);
                    note.judgeResult = makeCriticalPerfectResult(note);
                    note._startEffectPlayed = true;
                    note._endEffectPlayed = true;
                    note._answerSoundPlayed = true;
                    note._holdEndAnswerPlayed = true;
                    note._hanabiSoundPlayed = true;
                }
            } else {
                note._endEffectPlayed = false;
                note._hanabiSoundPlayed = false;
                note.holdFinish = false;
                note.isHolding = false;
                note._holdPressed = false;
                note._releaseDuration = 0;
                note._waitReleaseSec = 0;
                note._seekAutoCompleted = false;
                note._mineTouched = false;
                note._mineHeadPassed = false;
                note.judgeResult = null;

                if (note.time >= targetGlobalTime) {
                    note._startEffectPlayed = false;
                    note._answerSoundPlayed = false;
                    note._holdEndAnswerPlayed = false;
                    note.triggered = false;
                    note._headMiss = false;
                    note._headJudge = null;
                    if (note._riserActive) {
                        audioManager?.stopLongSound?.(note._riserId || `riser_${note.pos}_${note.time}`);
                        note._riserActive = false;
                    }
                } else if (!note.isMine) {
                    note.triggered = true;
                    note.triggeredTime = note.time;
                    note._headMiss = false;
                    note._headJudge = makeCriticalPerfectResult(note);
                    note._startEffectPlayed = true;
                    note._answerSoundPlayed = true;
                } else {
                    const headPassSec = (note.type === 'touch') ? 0 : JUDGE_WINDOWS.TAP.PERFECT_3RD;
                    if (targetGlobalTime - note.time > headPassSec) {
                        note._mineHeadPassed = true;
                        note.triggered = true;
                        note.triggeredTime = note.time + headPassSec;
                        note._headJudge = makeCriticalPerfectResult(note);
                    } else {
                        note.triggered = false;
                        note._headJudge = null;
                    }
                    note._headMiss = false;
                    note._startEffectPlayed = true;
                    note._answerSoundPlayed = true;
                }
            }
        } else {
            if (note.time < targetGlobalTime) {
                if (forceResetPast || !note.triggered) {
                    const cpRes = makeCriticalPerfectResult(note);
                    note.triggered = true;
                    note.triggeredTime = note.time;
                    note._judgeSettleTime = note.time;
                    note.judgeResult = cpRes;
                    note._missReported = false;
                    note._seekAutoCompleted = true;
                    note._mineTouched = false;
                    note._startEffectPlayed = true;
                    note._answerSoundPlayed = true;
                    note._hanabiSoundPlayed = true;
                    if (note.touchGroup) {
                        note.touchGroup.lastJudgeResult = cpRes;
                        note.touchGroup.isResolved = true;
                    }
                }
            } else {
                note._startEffectPlayed = false;
                note._endEffectPlayed = false;
                note._answerSoundPlayed = false;
                note._hanabiSoundPlayed = false;
                note.triggered = false;
                note.judgeResult = null;
                note._judgeSettleTime = null;
                note._missReported = false;
                note._seekAutoCompleted = false;
                note._mineTouched = false;
                if (note.touchGroup) {
                    note.touchGroup.isResolved = false;
                    note.touchGroup.lastJudgeResult = null;
                }
            }
        }
    }
}

export function getFrontmostLaneKey(note) {
    if (note._laneKey) return note._laneKey;
    if (note.type === 'touch') {
        return (note._laneKey = note.touchPos === 'C' ? 'TOUCH_C' : ('TOUCH_' + note.touchPos + '_' + note.pos));
    }
    return (note._laneKey = 'OUTER_' + note.pos);
}

export function getNoteTouchSensor(note) {
    return note._touchSensor || (note._touchSensor = (note.touchPos === 'C') ? 'C' : (note.touchPos + note.pos));
}

export function getFrameInputSlot(note) {
    if (note._slotKey) return note._slotKey;
    if (note.type === 'touch') {
        if (note.touchPos === 'C') return (note._slotKey = 'C');
        if (note.touchPos === 'A') return (note._slotKey = 'BTN_A_' + note.pos);
        return (note._slotKey = note.touchPos + note.pos);
    }
    return (note._slotKey = 'BTN_A_' + note.pos);
}

export function isPosOccupiedByHolding(note, activeHoldNotes, nowTime = 0) {
    const isTouch = (note.type === 'touch');
    const noteSensor = isTouch ? getNoteTouchSensor(note) : null;
    for (let k = 0; k < activeHoldNotes.length; k++) {
        const other = activeHoldNotes[k];
        if (other === note || !other.triggered || other.holdFinish || !other.isHolding) continue;
        if (nowTime >= other.time + (other.holdDuration ?? 0)) continue;
        if (isTouch) {
            if (other.type === 'touch' && getNoteTouchSensor(other) === noteSensor) return true;
        } else {
            const otherIsHold = (other.type !== 'touch') && (other.holdDuration > 0 || other.isHold || other.type === 'hold');
            if (otherIsHold && other.pos === note.pos) return true;
        }
    }
    return false;
}

const _triggerSingleSensorSet = new Set();
const _triggerBlockedLanes = new Set();
const _triggerUsedBatchLanes = new Set();
const _triggerUsedBatchSlots = new Set();
const _triggerFrameHolds = [];
const _candNotes = [];
const _candLanes = [];
const _candSlots = [];
const _candEvals = [];

export function triggerManualHit(sensorInput, forceDiffSec = null, {
    datas,
    globalTime = 0,
    judgeNow = globalTime,
    audioNow = globalTime,
    playing = false,
    usedSensorsThisFrame,
    renderer = null,
    audioManager = null,
    spawnJudgeEffect = null,
    judgePolicy = 'permissive',
    unlockHoldLock = false,
} = {}) {
    if (!datas || !datas.notes || !playing || !usedSensorsThisFrame) return;

    let sensorSet;
    if (sensorInput instanceof Set) {
        sensorSet = sensorInput;
    } else {
        _triggerSingleSensorSet.clear();
        if (Array.isArray(sensorInput)) {
            for (let i = 0; i < sensorInput.length; i++) {
                _triggerSingleSensorSet.add(sensorInput[i]);
            }
        } else {
            _triggerSingleSensorSet.add(sensorInput);
        }
        sensorSet = _triggerSingleSensorSet;
    }

    if (sensorSet.size === 0) return;

    const notes = datas.notes;
    const rt = datas._playRuntime;
    const activeHolds = rt ? rt.judgeActiveHolds : [];
    const activeHoldSet = rt ? rt.judgeHoldSet : null;

    if (rt) {
        if (judgeNow < (rt.lastJudgeTime ?? -Infinity) - 0.05) {
            rt.judgeCursor = 0;
            activeHolds.length = 0;
            activeHoldSet.clear();
        }
        rt.lastJudgeTime = judgeNow;
        for (let k = activeHolds.length - 1; k >= 0; k--) {
            const h = activeHolds[k];
            const hDur = h.holdDuration ?? 0;
            const lateWin = (h.type === 'touch') ? JUDGE_WINDOWS.TOUCH.GOOD_LATE : JUDGE_WINDOWS.TAP.GOOD;
            const mineHeadPass = (h.type === 'touch') ? 0 : JUDGE_WINDOWS.TAP.PERFECT_3RD;
            const isExpired = h.isMine
                ? (h.holdFinish || judgeNow >= Math.max(h.time + hDur, h.time + mineHeadPass))
                : (h.holdFinish || (h.triggered ? (judgeNow >= h.time + hDur) : (judgeNow - h.time > Math.max(hDur, lateWin))));
            if (isExpired) {
                activeHoldSet.delete(h);
                activeHolds.splice(k, 1);
            }
        }
    }

    const startIdx = (rt && datas._isSorted !== false) ? rt.judgeCursor : 0;
    _triggerBlockedLanes.clear();
    _triggerFrameHolds.length = 0;
    for (let k = 0; k < activeHolds.length; k++) {
        const h = activeHolds[k];
        _triggerFrameHolds.push(h);
        const hLateWin = (h.type === 'touch') ? JUDGE_WINDOWS.TOUCH.GOOD_LATE : JUDGE_WINDOWS.TAP.GOOD;
        const hMineHeadPass = (h.type === 'touch') ? 0 : JUDGE_WINDOWS.TAP.PERFECT_3RD;
        const hHeadEnded = h.isMine
            ? (!!h.triggered || !!h._mineHeadPassed || (judgeNow - h.time > hMineHeadPass))
            : (!!h.triggered || (judgeNow - h.time > hLateWin));
        if (!(h.isMine && hHeadEnded) && (!unlockHoldLock || !hHeadEnded)) {
            _triggerBlockedLanes.add(getFrontmostLaneKey(h));
        }
    }

    _candNotes.length = 0;
    _candLanes.length = 0;
    _candSlots.length = 0;
    _candEvals.length = 0;
    let bestNote = null;
    let minDiff = Infinity;
    let canAdvanceCursor = !!(rt && datas._isSorted !== false);

    for (let i = startIdx; i < notes.length; i++) {
        const note = notes[i];
        if (note.type === 'slide') {
            if (canAdvanceCursor) rt.judgeCursor = i + 1;
            continue;
        }

        const noteT = note.time - judgeNow;
        if (noteT > 0.65) break;

        const isTouch = (note.type === 'touch');
        const isHoldNoteType = (note.holdDuration > 0 || note.isHold || note.type === 'hold');
        const laneKey = getFrontmostLaneKey(note);
        const lateWin = isTouch ? JUDGE_WINDOWS.TOUCH.GOOD_LATE : JUDGE_WINDOWS.TAP.GOOD;

        const holdDuration = note.holdDuration ?? 0;
        const mineHeadPassSec = isTouch ? 0 : JUDGE_WINDOWS.TAP.PERFECT_3RD;
        const isEndedInLane = isHoldNoteType
            ? (note.isMine
                ? (!!note.holdFinish || judgeNow >= Math.max(note.time + holdDuration, note.time + mineHeadPassSec))
                : (!!note.holdFinish || (note.triggered ? (judgeNow >= note.time + holdDuration) : (-noteT > Math.max(holdDuration, lateWin)))))
            : (note.isMine
                ? (!!note.triggered || -noteT > (isTouch ? JUDGE_WINDOWS.TOUCH.GOOD_LATE : JUDGE_WINDOWS.TAP.PERFECT_3RD))
                : (!!note.triggered || -noteT > lateWin));

        if (canAdvanceCursor) {
            if (isEndedInLane && (!note.isHolding || judgeNow >= note.time + holdDuration)) {
                rt.judgeCursor = i + 1;
                continue;
            }
            if (isHoldNoteType && -noteT > 0.65) {
                if (!activeHoldSet.has(note)) {
                    activeHoldSet.add(note);
                    activeHolds.push(note);
                }
                rt.judgeCursor = i + 1;
            } else {
                canAdvanceCursor = false;
            }
        }

        if (isEndedInLane) continue;

        if (isHoldNoteType) {
            _triggerFrameHolds.push(note);
        }

        const isBlockedByEarlier = _triggerBlockedLanes.has(laneKey);
        const skipHoldBlock = isHoldNoteType && (note.isMine
            ? (!!note.triggered || !!note._mineHeadPassed || -noteT > mineHeadPassSec)
            : (unlockHoldLock && (!!note.triggered || -noteT > lateWin)));
        if (!skipHoldBlock) {
            _triggerBlockedLanes.add(laneKey);
        }
        if (isBlockedByEarlier) continue;
        if (note.triggered) continue;

        if (isTouch) {
            if (noteT > JUDGE_WINDOWS.TOUCH.FAST_WINDOW || noteT < -JUDGE_WINDOWS.TOUCH.GOOD_LATE) {
                continue;
            }
        } else {
            const tapWin = note.isMine ? JUDGE_WINDOWS.TAP.PERFECT_3RD : JUDGE_WINDOWS.TAP.GOOD;
            if (noteT > tapWin || noteT < -tapWin) {
                continue;
            }
        }

        const slotKey = getFrameInputSlot(note);
        if (usedSensorsThisFrame.has(slotKey)) continue;

        let matches = false;
        if (isTouch) {
            matches = sensorSet.has(getNoteTouchSensor(note));
        } else {
            const kKey = note._kSensor || (note._kSensor = 'K' + note.pos);
            const aKey = note._aSensor || (note._aSensor = 'A' + note.pos);
            matches = sensorSet.has(kKey) || sensorSet.has(aKey);
        }
        if (!matches) continue;

        if (!unlockHoldLock && !isHoldNoteType && isPosOccupiedByHolding(note, _triggerFrameHolds, judgeNow)) {
            continue;
        }

        const diffForEval = (forceDiffSec !== null) ? forceDiffSec : (judgeNow - note.time);
        const evalRes = evaluateHitGrade(diffForEval, note, judgePolicy);
        if (!evalRes || (evalRes.grade === 'MISS' && !note.isMine)) continue;

        const absDiff = Math.abs(diffForEval);
        _candNotes.push(note);
        _candLanes.push(laneKey);
        _candSlots.push(slotKey);
        _candEvals.push(evalRes);
        if (absDiff < minDiff) {
            minDiff = absDiff;
            bestNote = note;
        }
    }

    if (bestNote) {
        const targetTime = bestNote.time;
        _triggerUsedBatchLanes.clear();
        _triggerUsedBatchSlots.clear();
        const emitJudgeFx = spawnJudgeEffect || ((n, res) => defaultSpawnJudgeEffect(renderer, n, res, globalTime));

        for (let c = 0; c < _candNotes.length; c++) {
            const hn = _candNotes[c];
            const laneKey = _candLanes[c];
            const slotKey = _candSlots[c];
            const evalRes = _candEvals[c];
            if (hn !== bestNote && Math.abs(hn.time - targetTime) > 0.03) continue;
            if (_triggerUsedBatchLanes.has(laneKey) || _triggerUsedBatchSlots.has(slotKey) || usedSensorsThisFrame.has(slotKey)) continue;
            if (hn.triggered && hn.judgeResult) continue;

            _triggerUsedBatchLanes.add(laneKey);
            _triggerUsedBatchSlots.add(slotKey);
            usedSensorsThisFrame.add(slotKey);

            const isHoldNote = (hn.holdDuration > 0 || hn.isHold || hn.type === 'hold');

            hn.triggered = true;
            hn.triggeredTime = globalTime;

            if (hn.isMine) {
                hn._mineTouched = true;
                hn._headJudge = evalRes;
                hn.judgeResult = evalRes;
                if (isHoldNote) {
                    hn.isHolding = false;
                    hn.holdFinish = true;
                    hn._holdPressed = true;
                    if (activeHoldSet && activeHoldSet.has(hn)) {
                        activeHoldSet.delete(hn);
                        const activeIdx = activeHolds.indexOf(hn);
                        if (activeIdx >= 0) activeHolds.splice(activeIdx, 1);
                    }
                }
                emitJudgeFx(hn, evalRes);
            } else if (isHoldNote) {
                hn._holdPressed = true;
                hn.isHolding = true;
                hn._headJudge = evalRes;
                if (activeHoldSet && !activeHoldSet.has(hn)) {
                    activeHoldSet.add(hn);
                    activeHolds.push(hn);
                }
            } else {
                hn.judgeResult = evalRes;
                emitJudgeFx(hn, evalRes);
            }

            audioManager?.queueHitSound?.(hn, audioNow, evalRes.grade);
            hn._startEffectPlayed = true;

            if (hn.type === 'touch' && (!hn.holdDuration || hn.holdDuration <= 0) && hn.isHanabi && evalRes.grade !== 'MISS') {
                audioManager?.queueSoundSingle?.('hanabi', audioNow);
            }

            if (hn.type === 'touch' && hn.touchGroup && !hn.isMine) {
                resolveTouchGroup(hn.touchGroup, evalRes, hn, {
                    globalTime,
                    audioNow,
                    renderer,
                    audioManager,
                    spawnJudgeEffect: emitJudgeFx,
                });
            }

            if (hn.type !== 'touch' && !hn.isMine) {
                const chainSearchStart = Math.max(0, startIdx);
                for (let j = chainSearchStart; j < notes.length; j++) {
                    const sn = notes[j];
                    if (sn.time - hn.time > 0.06) break;
                    if (sn.type === 'slide' && sn.firstSlide && sn.pos === hn.pos && Math.abs(sn.time - hn.time) < 0.05) {
                        sn.headTriggered = true;
                        sn.unlocked = true;
                    }
                }
            }
        }
    }

    _triggerFrameHolds.length = 0;
    _candNotes.length = 0;
    _candLanes.length = 0;
    _candSlots.length = 0;
    _candEvals.length = 0;
    _triggerBlockedLanes.clear();
    _triggerUsedBatchLanes.clear();
    _triggerUsedBatchSlots.clear();
    _triggerSingleSensorSet.clear();
}

export function forceFinishParentSlide(parent) {
    if (!parent) return;
    parent.slideFinish = true;
    parent.slideProgress = 1;
    if (parent.judgeQueues) {
        for (let i = 0; i < parent.judgeQueues.length; i++) {
            parent.judgeQueues[i].length = 0;
        }
    }
    parent.judgeQueue = [];
    if (parent.nextSlide) {
        parent.nextSlide.unlocked = true;
    }
    if (parent.prevSlide && !parent.prevSlide.slideFinish) {
        forceFinishParentSlide(parent.prevSlide);
    }
}

export function finishSlideNote(note) {
    note.slideFinish = true;
    note.slideProgress = 1;
    if (note.judgeQueues) {
        for (let i = 0; i < note.judgeQueues.length; i++) {
            note.judgeQueues[i].length = 0;
        }
    }
    note.judgeQueue = [];
    if (note.nextSlide) {
        note.nextSlide.unlocked = true;
    }
    if (note.prevSlide && !note.prevSlide.slideFinish) {
        forceFinishParentSlide(note.prevSlide);
    }
    if (note.lastSlide || !note.nextSlide) {
        note.hideStar = true;
        note.chainFinished = true;
        if (note.chainList) {
            for (let i = 0; i < note.chainList.length; i++) {
                const seg = note.chainList[i];
                seg.slideFinish = true;
                seg.hideStar = true;
                seg.chainFinished = true;
            }
        }
    }
}

export function isNoteFinishedForPlayState(note, globalTime) {
    const noteType = note.type;
    const isHold = (note.holdDuration > 0 || note.isHold || noteType === 'hold');
    if (noteType === 'slide') {
        const slideDelay = note.slideDelay ?? 0;
        const slideDuration = note.slideDuration ?? 0;
        const isGroupPartEnd = note.lastSlide || !note.nextSlide;
        const tooLateTiming = note.time + slideDelay + slideDuration + (note.isMine ? 0 : (JUDGE_WINDOWS.SLIDE?.GOOD_AREA_SEC ?? 0.6));
        if (isGroupPartEnd && note._slideJudged && (!note._judgeEffectSpawned || !note.slideFinish)) {
            return false;
        }
        return !!note.slideFinish && (globalTime > tooLateTiming || !isGroupPartEnd || note._judgeEffectSpawned);
    }
    if (isHold) {
        const mineHeadPassSec = (note.isMine && noteType !== 'touch') ? JUDGE_WINDOWS.TAP.PERFECT_3RD : 0;
        const holdEndSec = Math.max(note.holdDuration ?? 0, mineHeadPassSec);
        return !!note.holdFinish && globalTime > note.time + holdEndSec + 0.1;
    }
    const lateWin = note.isMine
        ? ((noteType === 'touch') ? 0 : JUDGE_WINDOWS.TAP.PERFECT_3RD)
        : ((noteType === 'touch') ? JUDGE_WINDOWS.TOUCH.GOOD_LATE : JUDGE_WINDOWS.TAP.GOOD);
    return !!note.triggered && globalTime > note.time + Math.max(0.1, lateWin) + 0.05;
}

export function ensureNoteSlideQueues(note, renderer, includeFull = false) {
    if (note.judgeQueues || note.judgeQueue) return;
    const baseQueue = getSlideJudgeQueue(note, renderer);
    note.tableConst = baseQueue.tableConst ?? (note.tableConst || 0.18);
    if (baseQueue._debugMeta) {
        note._debugMeta = baseQueue._debugMeta;
    }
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
        if (includeFull) {
            note._fullJudgeQueues = [
                baseQueue.branches.left.map(a => a.clone()),
                baseQueue.branches.center.map(a => a.clone()),
                baseQueue.branches.right.map(a => a.clone())
            ];
        }
    } else {
        note.isWifi = false;
        note.judgeQueue = baseQueue.map(a => a.clone());
        note.judgeQueues = [note.judgeQueue];
        note._totalAreasCount = note.judgeQueue.length;
        note._fullJudgeQueue = baseQueue.map(a => a.clone());
        if (includeFull) {
            note._fullJudgeQueues = [note._fullJudgeQueue];
        }
    }
}

export function hasAnyQueueRemaining(queues) {
    for (let i = 0; i < queues.length; i++) {
        if (queues[i].length > 0) return true;
    }
    return false;
}

export function getMaxQueueLength(queues) {
    let maxLen = 0;
    for (let i = 0; i < queues.length; i++) {
        if (queues[i].length > maxLen) maxLen = queues[i].length;
    }
    return maxLen;
}

export function havePrevQueuesReachedEnd(prevQueues) {
    if (!prevQueues || prevQueues.length === 0) return false;
    for (let i = 0; i < prevQueues.length; i++) {
        const q = prevQueues[i];
        if (q.length > 1) return false;
        if (q.length > 0 && !q[0]?.on) return false;
    }
    return true;
}

export function triggerSlideStartSound(slideNote, audioManager, audioNow) {
    const leader = slideNote.chainLeader || slideNote;
    if (!leader._slideStartPlayed && !leader.isMine) {
        leader._slideStartPlayed = true;
        leader._startEffectPlayed = false;
        audioManager?.queueSound?.(leader, audioNow, { includeAnswer: false });
        const chainList = leader.chainList || [leader];
        for (let k = 0; k < chainList.length; k++) {
            chainList[k]._slideStartPlayed = true;
            chainList[k]._startEffectPlayed = true;
        }
    }
}

const _finishedSlidesThisFrame = new Set();

export function updateManualPlayState({
    globalTime,
    visualGlobalTime = globalTime,
    audioTime = globalTime,
    datas = null,
    notes,
    renderer,
    playing,
    timeControlSliding,
    dt = 0.016,
    sensors,
    audioManager = null,
    settings = {},
    isAuto = false,
    simplayPerfect = true,
    spawnJudgeEffect = null,
}) {
    if (!playing || timeControlSliding || !notes) return;

    const currentSensors = sensors;
    if (!currentSensors) return;

    _finishedSlidesThisFrame.clear();

    const audioNow = audioTime;
    const emitJudgeFx = spawnJudgeEffect || ((n, res) => defaultSpawnJudgeEffect(renderer, n, res, visualGlobalTime));
    const rt = datas?._playRuntime;
    if (rt && globalTime < rt.lastStateTime - 0.05) {
        rt.stateCursor = 0;
        rt.stateActiveLongs.length = 0;
        rt.stateLongSet.clear();
    }

    const handleNote = (note) => {
        if (isNoteFinishedForPlayState(note, globalTime)) return;

        const noteT = note.time - globalTime;
        const noteType = note.type;
        const isHold = (note.holdDuration > 0 || note.isHold || noteType === 'hold');

        if (isHold) {
            let isSensorPressed = false;
            if (noteType === 'touch') {
                const sensorId = note._touchSensor || (note._touchSensor = (note.touchPos === 'C') ? 'C' : (note.touchPos + note.pos));
                isSensorPressed = currentSensors.has(sensorId);
            } else {
                const kKey = note._kSensor || (note._kSensor = 'K' + note.pos);
                const aKey = note._aSensor || (note._aSensor = 'A' + note.pos);
                isSensorPressed = currentSensors.has(kKey) || currentSensors.has(aKey);
            }

            const headIgnoreSec = (noteType === 'touch')
                ? JUDGE_WINDOWS.HOLD.TOUCH_HEAD_IGNORE_SEC
                : JUDGE_WINDOWS.HOLD.HEAD_IGNORE_SEC;
            const tailIgnoreSec = JUDGE_WINDOWS.HOLD.TAIL_IGNORE_SEC;
            const elapsedHold = -noteT;

            if (note.isMine) {
                const holdDur = note.holdDuration ?? 0;
                const headPassSec = (noteType === 'touch') ? 0 : JUDGE_WINDOWS.TAP.PERFECT_3RD;
                if (!note.holdFinish) {
                    // 參照 MajdataPlay HoldDrop / TouchHoldDrop:
                    // 1. MineHeadCheck: 超過頭部判定視窗未點擊 -> 頭部過關，放行軌道佇列
                    if (!note._mineHeadPassed && elapsedHold > headPassSec) {
                        note._mineHeadPassed = true;
                        note.triggered = true;
                        note.triggeredTime = note.time + headPassSec;
                        note._headJudge = makeCriticalPerfectResult(note);
                    }
                    // 2. MineBodyCheck: 頭部過關後於結束前逐幀檢查按壓狀態，一旦按住立即 MISS 結束
                    if (note._mineHeadPassed) {
                        if (elapsedHold < holdDur && isSensorPressed) {
                            note._mineTouched = true;
                            note._holdPressed = true;
                            note.isHolding = false;
                            note.holdFinish = true;
                            note.triggeredTime = globalTime;
                            note.judgeResult = makeMineMissResult(note, {
                                isTooFast: false,
                                diffMSec: Math.round(elapsedHold * 1000 * 10) / 10,
                            });
                            emitJudgeFx(note, note.judgeResult);
                        } else if (elapsedHold >= holdDur) {
                            // 3. ForceEndCheck: 完整避開至結束 -> CRITICAL_PERFECT
                            note.isHolding = false;
                            note.holdFinish = true;
                            note.triggered = true;
                            note.triggeredTime = Math.max(note.time + holdDur, note.time + headPassSec);
                            note.judgeResult = makeCriticalPerfectResult(note);
                            emitJudgeFx(note, note.judgeResult);
                            if (note.isHanabi && !note._hanabiSoundPlayed) {
                                note._hanabiSoundPlayed = true;
                                audioManager?.queueSoundSingle?.('hanabi', audioNow);
                            }
                        }
                    }
                }
            } else if (noteT <= 0.05 && elapsedHold <= note.holdDuration) {
                if (isSensorPressed) {
                    note.isHolding = true;
                    note._holdPressed = true;
                    note._waitReleaseSec = 0;

                    if (note.triggered && noteT <= 0 && !note._startEffectPlayed) {
                        const headGrade = note._headJudge?.grade || 'CRITICAL_PERFECT';
                        audioManager?.queueHitSound?.(note, audioNow, headGrade);
                        note._startEffectPlayed = true;
                    }
                } else {
                    note.isHolding = false;
                    const inHoldBody = elapsedHold >= headIgnoreSec && elapsedHold <= (note.holdDuration - tailIgnoreSec);
                    if (inHoldBody) {
                        if (note._holdPressed) {
                            if ((note._waitReleaseSec || 0) <= JUDGE_WINDOWS.HOLD.RELEASE_IGNORE_SEC) {
                                note._waitReleaseSec = (note._waitReleaseSec || 0) + dt;
                            } else {
                                note._releaseDuration = (note._releaseDuration || 0) + dt;
                            }
                        } else {
                            note._releaseDuration = (note._releaseDuration || 0) + dt;
                        }
                    }
                }
            } else if (-noteT > note.holdDuration) {
                note.isHolding = false;
                if (!note.holdFinish) {
                    note.holdFinish = true;
                    if (note._holdPressed || note.triggered) {
                        const headJudge = note._headJudge || { grade: 'MISS', subGrade: '' };
                        note.judgeResult = evaluateHoldTotalGrade(
                            note,
                            headJudge,
                            note._releaseDuration || 0,
                            note.holdDuration,
                            !!note._holdPressed,
                            noteType === 'touch'
                        );
                        const finalGrade = note.judgeResult.grade;
                        emitJudgeFx(note, note.judgeResult);

                        // 結尾判定音需等最終判定確定後才能播放（正解音另由前瞻排程處理）
                        if (noteType === 'hold' && settings.playHoldEnd !== false) {
                            audioManager?.queueSound?.(note, audioNow, { holdEnd: true, includeAnswer: false, grade: finalGrade, isPlayMode: true });
                        }

                        if (note.isHanabi && finalGrade !== 'MISS' && !note._hanabiSoundPlayed) {
                            note._hanabiSoundPlayed = true;
                            audioManager?.queueSoundSingle?.('hanabi', audioNow);
                        }
                    } else {
                        note.judgeResult = { grade: 'MISS', subGrade: '', isBreak: !!note.isBreak, scoreMultiplier: 0, breakMultiplier: 0, breakScoreValue: 0 };
                        if (!note._missReported) {
                            note._missReported = true;
                            emitJudgeFx(note, note.judgeResult);
                        }
                    }
                }
            }
        }

        if (!isHold && noteType === 'tap' && !note.triggered) {
            if (note.isMine ? (-noteT > JUDGE_WINDOWS.TAP.PERFECT_3RD) : (-noteT > JUDGE_WINDOWS.TAP.GOOD)) {
                note.triggered = true;
                note.triggeredTime = note.isMine ? (note.time + JUDGE_WINDOWS.TAP.PERFECT_3RD) : globalTime;
                note.judgeResult = note.isMine
                    ? makeCriticalPerfectResult(note)
                    : {
                        grade: 'MISS',
                        subGrade: '',
                        isFast: false,
                        diffMSec: Math.round(-noteT * 1000 * 10) / 10,
                        isBreak: !!note.isBreak,
                        scoreMultiplier: 0,
                        breakMultiplier: 0,
                        breakScoreValue: 0
                    };
                emitJudgeFx(note, note.judgeResult);
            }
        }

        if (!isHold && noteType === 'touch' && !note.triggered) {
            if (note.isMine ? (-noteT > 0) : (-noteT > JUDGE_WINDOWS.TOUCH.GOOD_LATE)) {
                note.triggered = true;
                note.triggeredTime = note.isMine ? note.time : globalTime;
                note.judgeResult = note.isMine
                    ? makeCriticalPerfectResult(note)
                    : {
                        grade: 'MISS',
                        subGrade: '',
                        isFast: false,
                        diffMSec: Math.round(-noteT * 1000 * 10) / 10,
                        isBreak: !!note.isBreak,
                        scoreMultiplier: 0,
                        breakMultiplier: 0,
                        breakScoreValue: 0
                    };
                emitJudgeFx(note, note.judgeResult);
                if (note.isMine && note.isHanabi && !note._hanabiSoundPlayed) {
                    note._hanabiSoundPlayed = true;
                    audioManager?.queueSoundSingle?.('hanabi', audioNow);
                }
            }
        }

        if (noteType === 'slide') {
            const slideDelay = note.slideDelay ?? 0;
            const slideDuration = note.slideDuration ?? 0;
            const isConnPart = !!(note.prevSlide || note.nextSlide);
            const isGroupPartHead = note.firstSlide || !note.prevSlide;
            const isGroupPartEnd = note.lastSlide || !note.nextSlide;
            const startTiming = note.time + slideDelay;
            const endTiming = startTiming + slideDuration;

            ensureNoteSlideQueues(note, renderer, false);

            const tableConst = note.tableConst ?? 0.18;
            const lastWaitTimeSec = slideDuration * tableConst;
            const judgeTiming = startTiming + slideDuration * (1 - tableConst);
            note.lastWaitTimeSec = lastWaitTimeSec;
            note.judgeTiming = judgeTiming;

            let isCheckable = false;
            const isHeadTriggered = !!(note.headNote?.triggered || note.headTriggered);
            const isNoteTimeReached = (globalTime >= note.time - 0.05);
            const canSlideHead = (note.hideHead || note.noHead) ? isNoteTimeReached : (isHeadTriggered || isNoteTimeReached);

            if (isConnPart) {
                if (isGroupPartHead) {
                    if (canSlideHead || note.unlocked) {
                        isCheckable = true;
                        note.unlocked = true;
                    }
                } else {
                    const parentFinished = note.prevSlide ? !!note.prevSlide.slideFinish : true;
                    const prevQueues = note.prevSlide ? (note.prevSlide.judgeQueues || (note.prevSlide.judgeQueue ? [note.prevSlide.judgeQueue] : [])) : [];
                    const parentReachedEnd = havePrevQueuesReachedEnd(prevQueues);
                    if (parentFinished || parentReachedEnd || note.unlocked) {
                        isCheckable = true;
                        note.unlocked = true;
                    }
                }
            } else {
                if (canSlideHead || note.unlocked) {
                    isCheckable = true;
                    note.unlocked = true;
                }
            }

            const queues = note.judgeQueues || (note.judgeQueue ? [note.judgeQueue] : []);
            if (!isCheckable) {
                if (!note.slideFinish) {
                    note.slideProgress = 0;
                }
            } else {
                const hasRemaining = hasAnyQueueRemaining(queues);
                const prevFinishedSameFrame = Boolean(note.prevSlide && _finishedSlidesThisFrame.has(note.prevSlide));
                if (!note.slideFinish && !(note.isMine && note._slideJudged)) {
                    if (hasRemaining) {
                        for (let x = 0; x < queues.length; x++) {
                            const queue = queues[x];
                            if (queue.length === 0) continue;

                            const first = queue[0];
                            const second = queue.length >= 2 ? queue[1] : null;

                            first.check(currentSensors);

                            // 若前段於同一幀剛完成，僅讓後段起點記錄當前感應器按壓狀態 (on)，
                            // 禁止於同一幀立刻跳過或消耗後段區域，防止同時按下多區時單幀穿透整條連鎖 Slide
                            if (prevFinishedSameFrame) {
                                continue;
                            }

                            let consumed = 0;
                            if (first.isFinished) {
                                consumed = 1;
                                if (second) {
                                    second.check(currentSensors);
                                    if (second.isFinished) {
                                        consumed = 2;
                                    }
                                }
                            } else if (first.isSkippable && second) {
                                second.check(currentSensors);
                                if (second.isFinished) {
                                    consumed = 2;
                                } else if (second.on) {
                                    consumed = 1;
                                }
                            }

                            if (consumed > 0) {
                                triggerSlideStartSound(note, audioManager, audioNow);

                                queue.splice(0, consumed);
                                if (note.prevSlide && !note.prevSlide.slideFinish) {
                                    forceFinishParentSlide(note.prevSlide);
                                }
                            } else if (first.on) {
                                if (note.prevSlide && !note.prevSlide.slideFinish) {
                                    forceFinishParentSlide(note.prevSlide);
                                }
                            }
                        }
                    }

                    const queueRemaining = getMaxQueueLength(queues);

                    if (note._totalAreasCount > 0 && (!note.isMine || settings.majdataMineSlide)) {
                        const finishedCount = note._totalAreasCount - queueRemaining;
                        note.slideProgress = Math.min(1, Math.max(note.slideProgress || 0, finishedCount / note._totalAreasCount));
                    }

                    if (queueRemaining === 0) {
                        if (note._simplayAutoCompleted) {
                            note._simplayAutoCompleted = false;
                            triggerSlideStartSound(note, audioManager, audioNow);
                        }
                        finishSlideNote(note);
                        _finishedSlidesThisFrame.add(note);
                    }
                }
            }

            const minDelayTiming = (note.chainLeader || note).time + ((note.chainLeader || note).slideDelay ?? 0);
            const judgeCheckStart = minDelayTiming - JUDGE_WINDOWS.SLIDE.GOOD_AREA_SEC;
            if (isGroupPartEnd && note.slideFinish && !note._slideJudged && (note.isMine || globalTime >= judgeCheckStart)) {
                note._slideJudged = true;
                if (note.isMine) {
                    note._mineTouched = true;
                    note._mineBarsHidden = true;
                    note._judgeSettleTime = globalTime;
                    note.judgeResult = evaluateSlideGrade(globalTime - judgeTiming, note);
                    note._judgeEffectSpawned = true;
                    emitJudgeFx(note, note.judgeResult);
                } else {
                    note._judgeSettleTime = Math.max(globalTime, minDelayTiming);
                    const diffSec = (isAuto && simplayPerfect) ? 0 : (globalTime - judgeTiming);
                    note.judgeResult = evaluateSlideGrade(diffSec, note);
                }
            }

            if (!note.isMine && isGroupPartEnd && note._slideJudged && !note._judgeEffectSpawned) {
                if (globalTime >= minDelayTiming) {
                    note._judgeEffectSpawned = true;
                    emitJudgeFx(note, note.judgeResult);
                    if (note.isBreak && !note._endEffectPlayed && note.judgeResult && note.judgeResult.grade !== 'MISS') {
                        note._startEffectPlayed = true;
                        audioManager?.queueSound?.(note, audioNow, { includeAnswer: false, grade: note.judgeResult.grade });
                        note._endEffectPlayed = true;
                    }
                }
            }

            // 參照 MajdataPlay SlideBase.MineCheck + SingleSlideBase/WifiDrop.Autoplay：
            // Mine Slide 隨時間自動消耗前方判定區，若玩家在 JudgeTiming 前完成剩餘判定區則判為 TooFast/Miss；
            // 若成功避開至 JudgeTiming（非尾段則至該段結束）則鎖定 Perfect 並於尾段結束時結算。
            if (note.isMine && !note.slideFinish) {
                if (!note._slideJudged) {
                    if (isGroupPartEnd) {
                        if (globalTime >= judgeTiming) {
                            note._slideJudged = true;
                            note._mineBarsHidden = true;
                            note._judgeSettleTime = endTiming;
                            note.judgeResult = makeCriticalPerfectResult(note);
                            if (settings.majdataMineSlide) {
                                note.slideProgress = 1;
                            }
                            for (let q = 0; q < queues.length; q++) {
                                queues[q].length = 0;
                            }
                            note.judgeQueue = [];
                        } else if (globalTime > startTiming && slideDuration > 0) {
                            const process = Math.min(1, Math.max(0, (globalTime - startTiming) / slideDuration));
                            const totalAreas = note._totalAreasCount || 0;
                            if (totalAreas > 0) {
                                const areaIndex = note.isWifi
                                    ? (Math.floor(process * totalAreas) - 1)
                                    : Math.floor(process * totalAreas);
                                if (areaIndex >= 0) {
                                    const targetRemaining = Math.max(1, totalAreas - areaIndex);
                                    for (let q = 0; q < queues.length; q++) {
                                        const queue = queues[q];
                                        if (queue.length > targetRemaining) {
                                            queue.splice(0, queue.length - targetRemaining);
                                        }
                                    }
                                }
                            }
                            if (settings.majdataMineSlide) {
                                note.slideProgress = Math.min(1, Math.max(note.slideProgress || 0, process));
                            }
                        }
                    } else {
                        if (globalTime >= endTiming) {
                            note._slideJudged = true;
                            note._mineBarsHidden = true;
                            note.slideFinish = true;
                            if (settings.majdataMineSlide) {
                                note.slideProgress = 1;
                            }
                            for (let q = 0; q < queues.length; q++) {
                                queues[q].length = 0;
                            }
                            note.judgeQueue = [];
                            if (note.nextSlide) {
                                note.nextSlide.unlocked = true;
                            }
                        } else if (globalTime > startTiming && slideDuration > 0) {
                            const process = Math.min(1, Math.max(0, (globalTime - startTiming) / slideDuration));
                            const totalAreas = note._totalAreasCount || 0;
                            if (totalAreas > 0) {
                                const areaIndex = note.isWifi
                                    ? (Math.floor(process * totalAreas) - 1)
                                    : Math.floor(process * totalAreas);
                                if (areaIndex >= 0) {
                                    const targetRemaining = Math.max(1, totalAreas - areaIndex);
                                    for (let q = 0; q < queues.length; q++) {
                                        const queue = queues[q];
                                        if (queue.length > targetRemaining) {
                                            queue.splice(0, queue.length - targetRemaining);
                                        }
                                    }
                                }
                            }
                            if (settings.majdataMineSlide) {
                                note.slideProgress = Math.min(1, Math.max(note.slideProgress || 0, process));
                            }
                        }
                    }
                }

                if (isGroupPartEnd && note._slideJudged && globalTime >= endTiming) {
                    if (!note._judgeEffectSpawned) {
                        note._judgeEffectSpawned = true;
                        emitJudgeFx(note, note.judgeResult);
                    }
                    finishSlideNote(note);
                }
            }

            const chainTail = note.chainTail || note;
            const tailStartTiming = chainTail.time + (chainTail.slideDelay ?? 0);
            const tailDuration = chainTail.slideDuration ?? 0;
            const slideLateMargin = JUDGE_WINDOWS.SLIDE.GOOD_AREA_SEC;
            const ownTooLate = startTiming + slideDuration + slideLateMargin;
            const tailTooLate = tailStartTiming + tailDuration + slideLateMargin;
            const tooLateTiming = (chainTail === note || isGroupPartEnd) ? ownTooLate : Math.max(ownTooLate, tailTooLate);
            if (!note.isMine && globalTime > tooLateTiming && !note.slideFinish) {
                const tail = chainTail;
                const isTail = (note === tail || isGroupPartEnd);

                if (isTail) {
                    if (!note._slideJudged) {
                        note._slideJudged = true;
                        note._judgeSettleTime = tooLateTiming;
                        const queueRemaining = getMaxQueueLength(queues);
                        const allParentsFinished = !note.prevSlide || note.prevSlide.slideFinish;

                        if (allParentsFinished && queueRemaining === 1) {
                            note.judgeResult = {
                                grade: 'GOOD',
                                subGrade: 'LATE',
                                isFast: false,
                                diffMSec: 600,
                                isBreak: !!note.isBreak,
                                scoreMultiplier: note.isBreak ? 0.4 : 0.5,
                                breakMultiplier: note.isBreak ? 0.3 : 0,
                                breakScoreValue: note.isBreak ? 1000 : 0
                            };
                            if (note.isBreak && !note._endEffectPlayed) {
                                note._startEffectPlayed = true;
                                audioManager?.queueSound?.(note, audioNow, { includeAnswer: false, grade: 'GOOD' });
                                note._endEffectPlayed = true;
                            }
                        } else {
                            note.judgeResult = {
                                grade: 'MISS',
                                subGrade: 'TOO_LATE',
                                isFast: false,
                                diffMSec: 600,
                                isBreak: !!note.isBreak,
                                scoreMultiplier: 0,
                                breakMultiplier: 0,
                                breakScoreValue: 0
                            };
                        }
                        note._judgeEffectSpawned = true;
                        emitJudgeFx(note, note.judgeResult);
                    }
                    finishSlideNote(note);
                } else {
                    if (!tail._slideJudged) {
                        tail._slideJudged = true;
                        tail._judgeSettleTime = tooLateTiming;
                        tail.judgeResult = {
                            grade: 'MISS',
                            subGrade: 'TOO_LATE',
                            isFast: false,
                            diffMSec: 600,
                            isBreak: !!tail.isBreak,
                            scoreMultiplier: 0,
                            breakMultiplier: 0,
                            breakScoreValue: 0
                        };
                        tail._judgeEffectSpawned = true;
                        emitJudgeFx(tail, tail.judgeResult);
                    }
                    finishSlideNote(tail);
                    finishSlideNote(note);
                }

                if (note.judgeQueues) {
                    for (let i = 0; i < note.judgeQueues.length; i++) {
                        note.judgeQueues[i].length = 0;
                    }
                }
                note.judgeQueue = [];
            }
        }
    };

    if (rt && datas?._isSorted !== false) {
        // 必須正向遍歷 stateActiveLongs，確保連鎖 Slide 的前段 (prevSlide) 永遠先於後段處理，
        // 讓後段能在同幀內收到起點按壓狀態並維持順序一致
        let writeIdx = 0;
        for (let idx = 0; idx < rt.stateActiveLongs.length; idx++) {
            const ln = rt.stateActiveLongs[idx];
            if (isNoteFinishedForPlayState(ln, globalTime)) {
                rt.stateLongSet.delete(ln);
            } else {
                handleNote(ln);
                if (isNoteFinishedForPlayState(ln, globalTime)) {
                    rt.stateLongSet.delete(ln);
                } else {
                    rt.stateActiveLongs[writeIdx++] = ln;
                }
            }
        }
        rt.stateActiveLongs.length = writeIdx;

        let canAdvance = true;
        const notesLength = notes.length;
        for (let i = rt.stateCursor; i < notesLength; i++) {
            const note = notes[i];
            const noteT = note.time - globalTime;
            if (noteT > 0.65) break;

            handleNote(note);

            if (canAdvance) {
                if (isNoteFinishedForPlayState(note, globalTime)) {
                    rt.stateCursor = i + 1;
                } else if (noteT < -0.65) {
                    if (!rt.stateLongSet.has(note)) {
                        rt.stateLongSet.add(note);
                        rt.stateActiveLongs.push(note);
                    }
                    rt.stateCursor = i + 1;
                } else {
                    canAdvance = false;
                }
            }
        }
        rt.lastStateTime = globalTime;
    } else {
        for (let i = 0; i < notes.length; i++) {
            if (notes[i].time - globalTime > 0.65) break;
            handleNote(notes[i]);
        }
    }
    _finishedSlidesThisFrame.clear();
}

const _comboEvents = [];
const _noteQuantity = { slide: 0, tap: 0, hold: 0, touch: 0, break: 0 };

/**
 * 評估當前幀的累積分數、Combo、數量統計與可見音符桶／音效排程
 */
export function evaluatePlayFrameScoreAndBuckets({
    datas,
    globalTime,
    scoreNow = globalTime,
    audioNow = globalTime,
    getAudioGlobalTime = (t) => t,
    playing = false,
    timeControlSliding = false,
    renderer,
    audioManager = null,
    settings = {},
    playScoreRes,
    buckets,
    maxSlideCount = 500,
    spawnJudgeEffect = null,
    skipAnswerAudio = false,
}) {
    const notes = datas?.notes || [];
    const notesLength = notes.length;
    const effectDecayTime = settings.effectDecayTime ?? 0.2;
    const hanabiEffectDecayTime = settings.hanabiEffectDecayTime ?? 0.3;
    const middleDistance = settings.middleDistance ?? 0.25;
    const emitJudgeFx = spawnJudgeEffect || ((n, res) => defaultSpawnJudgeEffect(renderer, n, res, globalTime));

    buckets.slide.length = 0;
    buckets.tapnhold.length = 0;
    buckets.touch.length = 0;

    let playCombo = 0;
    let playScore = 0;
    _comboEvents.length = 0;
    const maxFutureJudgeWindow = Math.max(JUDGE_WINDOWS.TOUCH.FAST_WINDOW, JUDGE_WINDOWS.TAP.GOOD);

    const rt = datas?._playRuntime;
    const scoreState = rt ? rt.scoreState : null;
    if (scoreState && globalTime < scoreState.lastGlobalTime - 0.05) {
        resetPlayRuntimeCursors(datas);
    }
    const activeScoreState = rt ? rt.scoreState : createFreshScoreState();
    activeScoreState.lastGlobalTime = globalTime;

    let minUnsettledTime = Infinity;
    let firstFutureIdx = notesLength;

    const evaluateScoreNote = (note, commitAllowed) => {
        if (note._settledCommitted) return false;
        const noteT = note.time - scoreNow;
        const noteType = note.type;
        const isHold = (noteType === 'hold' || note.isHold || (noteType === 'touch' && ((note.holdDuration ?? 0) > 0 || note.isHold)));
        const holdDuration = note.holdDuration ?? 0;
        const slideDelay = note.slideDelay ?? 0;
        const slideDuration = note.slideDuration ?? 0;
        const isTouch = (noteType === 'touch');
        const lateJudgeWindow = isTouch ? JUDGE_WINDOWS.TOUCH.GOOD_LATE : JUDGE_WINDOWS.TAP.GOOD;

        if (noteT > lateJudgeWindow && !note.triggered) {
            if (note.time - maxFutureJudgeWindow < minUnsettledTime) {
                minUnsettledTime = note.time - maxFutureJudgeWindow;
            }
            return true;
        }

        if (noteType === 'slide') {
            const isGroupPartEnd = note.lastSlide || !note.nextSlide;
            if (!isGroupPartEnd) return false;

            const startTiming = note.time + slideDelay;
            const minDelayTiming = (note.chainLeader || note).time + ((note.chainLeader || note).slideDelay ?? 0);
            const tooLateTiming = startTiming + slideDuration + (note.isMine ? 0 : (JUDGE_WINDOWS.SLIDE?.GOOD_AREA_SEC ?? 0.6));

            if (note.isMine) {
                if (!note.slideFinish && scoreNow < tooLateTiming) {
                    if (note.time < minUnsettledTime) minUnsettledTime = note.time;
                    return true;
                }
            } else if (((!note.slideFinish && !note._slideJudged && scoreNow <= tooLateTiming) || (note.slideFinish && scoreNow < minDelayTiming))) {
                if (note.time < minUnsettledTime) minUnsettledTime = note.time;
                return true;
            }

            if (note.isMine && !note.slideFinish) {
                if (!note._slideJudged) {
                    note._slideJudged = true;
                    note._mineBarsHidden = true;
                    note._judgeSettleTime = tooLateTiming;
                    note.judgeResult = makeCriticalPerfectResult(note);
                }
                if (!note._judgeEffectSpawned) {
                    note._judgeEffectSpawned = true;
                    emitJudgeFx(note, note.judgeResult);
                }
                finishSlideNote(note);
            }

            const { normalMax, bonusMax } = getNoteBaseScores(note);
            const isHit = (note.judgeResult && note.judgeResult.grade !== 'MISS') || (note.slideFinish && (!note.judgeResult || note.judgeResult.grade !== 'MISS'));
            const settleTime = isHit
                ? (note._judgeSettleTime ?? Math.max(startTiming + slideDuration, minDelayTiming))
                : (note._judgeSettleTime ?? tooLateTiming);
            const earned = isHit ? getNoteJudgeScore(note, note.judgeResult) : { normalScore: 0, bonusScore: 0 };

            if (commitAllowed && !note._settledCommitted) {
                note._settledCommitted = true;
                activeScoreState.committedNormalScore += earned.normalScore;
                activeScoreState.committedBonusScore += earned.bonusScore;
                activeScoreState.committedLostNormalScore += (normalMax - earned.normalScore);
                activeScoreState.committedLostBonusScore += (bonusMax - earned.bonusScore);
                if (isHit) {
                    if (note.isBreak) activeScoreState.committedQty.break++;
                    else activeScoreState.committedQty.slide++;
                    recordJudgeOffsetSample(activeScoreState, note, settleTime);
                } else {
                    recordJudgeMiss(activeScoreState, note);
                }
                commitNoteGradeQty(activeScoreState, note.isBreak ? 'break' : 'slide', note, isHit);
                activeScoreState.pendingComboEvents.push({ time: settleTime, isHit: !!isHit });
            }
            return false;
        }

        if (isHold) {
            const holdEndT = holdDuration + noteT;
            const mineHoldEnd = note.isMine
                ? Math.max(holdDuration, isTouch ? 0 : JUDGE_WINDOWS.TAP.PERFECT_3RD)
                : holdDuration;

            if (note.isMine) {
                if (-noteT < mineHoldEnd && !note.holdFinish) {
                    if (note.time + mineHoldEnd < minUnsettledTime) minUnsettledTime = note.time + mineHoldEnd;
                    return true;
                }
                if (!note.holdFinish) {
                    note.isHolding = false;
                    note.holdFinish = true;
                    note.triggered = true;
                    note._mineHeadPassed = true;
                    note.triggeredTime = note.time + mineHoldEnd;
                    note.judgeResult = makeCriticalPerfectResult(note);
                    emitJudgeFx(note, note.judgeResult);
                }
            } else if (!note.triggered && !note._holdPressed && !note.isHolding) {
                if (noteT >= -lateJudgeWindow) {
                    if (note.time - maxFutureJudgeWindow < minUnsettledTime) minUnsettledTime = note.time - maxFutureJudgeWindow;
                    return true;
                }
                if (!note._headMiss) {
                    note._headMiss = true;
                    note._headJudge = { grade: 'MISS', subGrade: '', scoreMultiplier: 0, breakMultiplier: 0 };
                }
                if (holdEndT >= 0 && !note.holdFinish) {
                    _comboEvents.push({ time: note.time + lateJudgeWindow, isHit: false });
                    if (note.time + lateJudgeWindow < minUnsettledTime) minUnsettledTime = note.time + lateJudgeWindow;
                    return true;
                }
                const { normalMax, bonusMax } = getNoteBaseScores(note);
                if (commitAllowed && !note._settledCommitted) {
                    note._settledCommitted = true;
                    activeScoreState.committedLostNormalScore += normalMax;
                    activeScoreState.committedLostBonusScore += bonusMax;
                    recordJudgeMiss(activeScoreState, note);
                    commitNoteGradeQty(activeScoreState, note.isBreak ? 'break' : 'hold', note, false);
                    activeScoreState.pendingComboEvents.push({ time: note.time + holdDuration, isHit: false });
                }
                return false;
            } else if (holdEndT >= 0 && !note.holdFinish) {
                if (note.time + holdDuration < minUnsettledTime) minUnsettledTime = note.time + holdDuration;
                return true;
            }

            const { normalMax, bonusMax } = getNoteBaseScores(note);
            const isHit = (note.judgeResult && note.judgeResult.grade !== 'MISS') || (note.holdFinish && (!note.judgeResult || note.judgeResult.grade !== 'MISS'));
            const holdSettleTime = (note.isMine && note._mineTouched)
                ? (note.triggeredTime ?? note.time)
                : (note.time + mineHoldEnd);
            const earned = isHit ? getNoteJudgeScore(note, note.judgeResult) : { normalScore: 0, bonusScore: 0 };

            if (commitAllowed && !note._settledCommitted) {
                note._settledCommitted = true;
                activeScoreState.committedNormalScore += earned.normalScore;
                activeScoreState.committedBonusScore += earned.bonusScore;
                activeScoreState.committedLostNormalScore += (normalMax - earned.normalScore);
                activeScoreState.committedLostBonusScore += (bonusMax - earned.bonusScore);
                if (isHit) {
                    if (note.isBreak) activeScoreState.committedQty.break++;
                    else activeScoreState.committedQty.hold++;
                    recordJudgeOffsetSample(activeScoreState, note, note.triggeredTime ?? note.time);
                } else {
                    recordJudgeMiss(activeScoreState, note);
                }
                commitNoteGradeQty(activeScoreState, note.isBreak ? 'break' : 'hold', note, isHit);
                activeScoreState.pendingComboEvents.push({ time: holdSettleTime, isHit: !!isHit });
            }
            return false;
        }

        const { normalMax, bonusMax } = getNoteBaseScores(note);

        if (note.triggered) {
            const isHit = !(note.judgeResult && note.judgeResult.grade === 'MISS');
            const triggerSettleTime = note.triggeredTime ?? note.time;
            const earned = isHit ? getNoteJudgeScore(note, note.judgeResult) : { normalScore: 0, bonusScore: 0 };

            if (commitAllowed && !note._settledCommitted) {
                note._settledCommitted = true;
                activeScoreState.committedNormalScore += earned.normalScore;
                activeScoreState.committedBonusScore += earned.bonusScore;
                activeScoreState.committedLostNormalScore += (normalMax - earned.normalScore);
                activeScoreState.committedLostBonusScore += (bonusMax - earned.bonusScore);
                if (isHit) {
                    if (note.isBreak) activeScoreState.committedQty.break++;
                    else activeScoreState.committedQty[noteType]++;
                    recordJudgeOffsetSample(activeScoreState, note, triggerSettleTime);
                } else {
                    recordJudgeMiss(activeScoreState, note);
                }
                commitNoteGradeQty(activeScoreState, note.isBreak ? 'break' : noteType, note, isHit);
                activeScoreState.pendingComboEvents.push({ time: triggerSettleTime, isHit });
            }
            return false;
        }

        const minePassSec = isTouch ? 0 : JUDGE_WINDOWS.TAP.PERFECT_3RD;
        const mineExpired = note.isMine && (-noteT > minePassSec);
        if (mineExpired || noteT < -lateJudgeWindow) {
            const settleAt = note.isMine ? (note.time + minePassSec) : (note.time + lateJudgeWindow);
            if (!note._missReported) {
                note._missReported = true;
                note.triggered = true;
                note.triggeredTime = note.triggeredTime ?? settleAt;
                note.judgeResult = note.isMine
                    ? makeCriticalPerfectResult(note)
                    : { grade: 'MISS', subGrade: '', isBreak: !!note.isBreak, scoreMultiplier: 0, breakMultiplier: 0, breakScoreValue: 0 };
                emitJudgeFx(note, note.judgeResult);
            }
            const isHit = !!(note.judgeResult && note.judgeResult.grade !== 'MISS');
            if (commitAllowed && !note._settledCommitted) {
                note._settledCommitted = true;
                if (isHit) {
                    const earned = getNoteJudgeScore(note, note.judgeResult);
                    activeScoreState.committedNormalScore += earned.normalScore;
                    activeScoreState.committedBonusScore += earned.bonusScore;
                    activeScoreState.committedLostNormalScore += (normalMax - earned.normalScore);
                    activeScoreState.committedLostBonusScore += (bonusMax - earned.bonusScore);
                    if (note.isBreak) activeScoreState.committedQty.break++;
                    else activeScoreState.committedQty[noteType]++;
                    recordJudgeOffsetSample(activeScoreState, note, settleAt);
                    commitNoteGradeQty(activeScoreState, note.isBreak ? 'break' : noteType, note, true);
                    activeScoreState.pendingComboEvents.push({ time: settleAt, isHit: true });
                } else {
                    activeScoreState.committedLostNormalScore += normalMax;
                    activeScoreState.committedLostBonusScore += bonusMax;
                    recordJudgeMiss(activeScoreState, note);
                    commitNoteGradeQty(activeScoreState, note.isBreak ? 'break' : noteType, note, false);
                    activeScoreState.pendingComboEvents.push({ time: settleAt, isHit: false });
                }
            }
            return false;
        }

        if (note.time - maxFutureJudgeWindow < minUnsettledTime) {
            minUnsettledTime = note.time - maxFutureJudgeWindow;
        }
        return true;
    };

    for (let idx = activeScoreState.pendingNotes.length - 1; idx >= 0; idx--) {
        const pn = activeScoreState.pendingNotes[idx];
        const stillPending = evaluateScoreNote(pn, true);
        if (!stillPending) {
            activeScoreState.pendingSet.delete(pn);
            activeScoreState.pendingNotes.splice(idx, 1);
        }
    }

    let canAdvanceScoreCursor = (datas?._isSorted !== false);
    for (let i = activeScoreState.settledCursor; i < notesLength; i++) {
        const note = notes[i];
        const noteT = note.time - scoreNow;
        if (noteT > maxFutureJudgeWindow) {
            firstFutureIdx = i;
            break;
        }

        const stillPending = evaluateScoreNote(note, true);
        if (canAdvanceScoreCursor) {
            if (!stillPending) {
                activeScoreState.settledCursor = i + 1;
            } else if (noteT < -0.65) {
                if (!activeScoreState.pendingSet.has(note)) {
                    activeScoreState.pendingSet.add(note);
                    activeScoreState.pendingNotes.push(note);
                }
                activeScoreState.settledCursor = i + 1;
            } else {
                canAdvanceScoreCursor = false;
            }
        }
    }

    if (firstFutureIdx < notesLength) {
        const nextFutureEarliest = notes[firstFutureIdx].time - maxFutureJudgeWindow;
        if (nextFutureEarliest < minUnsettledTime) {
            minUnsettledTime = nextFutureEarliest;
        }
    }

    const pendingEvs = activeScoreState.pendingComboEvents;
    if (pendingEvs.length > 0) {
        if (pendingEvs.length > 1) {
            pendingEvs.sort(compareComboEvents);
        }

        let foldCount = 0;
        while (foldCount < pendingEvs.length && pendingEvs[foldCount].time < minUnsettledTime) {
            if (pendingEvs[foldCount].isHit) activeScoreState.committedCombo++;
            else activeScoreState.committedCombo = 0;
            foldCount++;
        }
        if (foldCount > 0) {
            pendingEvs.splice(0, foldCount);
        }
    }

    _noteQuantity.tap = activeScoreState.committedQty.tap;
    _noteQuantity.hold = activeScoreState.committedQty.hold;
    _noteQuantity.slide = activeScoreState.committedQty.slide;
    _noteQuantity.touch = activeScoreState.committedQty.touch;
    _noteQuantity.break = activeScoreState.committedQty.break;

    playCombo = activeScoreState.committedCombo;
    if (_comboEvents.length === 0) {
        for (let i = 0; i < pendingEvs.length; i++) {
            if (pendingEvs[i].isHit) playCombo++;
            else playCombo = 0;
        }
    } else {
        for (let i = 0; i < pendingEvs.length; i++) {
            _comboEvents.push(pendingEvs[i]);
        }
        if (_comboEvents.length > 1) {
            _comboEvents.sort(compareComboEvents);
        }
        for (let i = 0; i < _comboEvents.length; i++) {
            if (_comboEvents[i].isHit) playCombo++;
            else playCombo = 0;
        }
    }

    playScore = calcAchievement(
        activeScoreState.committedNormalScore,
        activeScoreState.committedBonusScore,
        playScoreRes.allPerfectScore,
        playScoreRes.breakBonusScore
    );
    const playScoreMinus = calcAchievementMinus(
        activeScoreState.committedLostNormalScore,
        activeScoreState.committedLostBonusScore,
        playScoreRes.allPerfectScore,
        playScoreRes.breakBonusScore
    );

    const baseSpeedCoeff = calcPiecewiseSpeed(settings.speed);
    const baseTouchSpeedCoeff = calcPiecewiseSpeed(settings.touchSpeed);
    const minBaseSpeedCoeff = Math.min(Math.abs(baseSpeedCoeff), Math.abs(baseTouchSpeedCoeff));
    const maxDecayTail = Math.max(effectDecayTime, hanabiEffectDecayTime, (JUDGE_WINDOWS.SLIDE?.GOOD_AREA_SEC ?? 0.6) + effectDecayTime, 0.5);
    const useBinaryRenderWindow = Boolean(datas?._isSorted && datas._noteTimes && minBaseSpeedCoeff >= 0.05);
    let visLo = 0;
    let visHi = notesLength;
    if (useBinaryRenderWindow) {
        const effMinSpeed = Math.max(0.05, minBaseSpeedCoeff * (datas._minAbsHispeed || 1));
        const maxFutureVisSec = Math.max(2.5, 4.3 / effMinSpeed + 0.2);
        visLo = lowerBound(datas._noteTimes, globalTime - (3.5 + maxDecayTail));
        visHi = upperBound(datas._noteTimes, globalTime + maxFutureVisSec);
    }

    const processVisibleAndAudioNote = (note) => {
        const noteT = note.time - globalTime;
        const noteType = note.type;
        const skipT = (note.holdDuration ?? 0) + (note.slideDuration ?? 0) + (note.slideDelay ?? 0) + (note.cullSkipExtend ?? 0);

        const noteHispeed = note.hispeed ?? 1;
        const speedCoeff = noteHispeed === 1 ? baseSpeedCoeff : calcPiecewiseSpeed(settings.speed * noteHispeed);
        const touchSpeedCoeff = noteHispeed === 1 ? baseTouchSpeedCoeff : calcPiecewiseSpeed(settings.touchSpeed * noteHispeed);

        if (playing && !timeControlSliding && audioManager) {
            if (noteType === "touch" && note.holdDuration > 0) {
                const isInsideHold = noteT <= 0 && -noteT < note.holdDuration;
                const noteId = note._riserId || (note._riserId = 'riser_' + note.pos + '_' + note.time);
                const isHolding = isInsideHold && note.isHolding;
                if (isHolding && !note._riserActive) {
                    audioManager.startLongSound(noteId, 'touchHold_riser', -noteT);
                    note._riserActive = true;
                } else if (!isHolding && note._riserActive) {
                    audioManager.stopLongSound(noteId);
                    note._riserActive = false;
                }
            }

            const lookAhead = 0.1;
            const allowMineAnswer = Boolean(settings.minePlayAnswer);

            const answerDiffT = note.time - audioNow;
            if (answerDiffT <= lookAhead && !note._answerSoundPlayed) {
                if (!skipAnswerAudio && (!note.isMine || allowMineAnswer) && noteType !== 'slide' && answerDiffT >= -0.1) {
                    audioManager.queueSoundSingle('answer', note.time);
                }
                note._answerSoundPlayed = true;
            }

            const isHoldNoteObj = (note.holdDuration > 0 || note.isHold || noteType === 'hold');
            if (isHoldNoteObj && (!note.isMine || allowMineAnswer) && (note.holdDuration ?? 0) > 0) {
                const holdEndTargetT = note.time + (note.holdDuration ?? 0);
                const holdEndDiffT = holdEndTargetT - audioNow;
                if (holdEndDiffT <= lookAhead && !note._holdEndAnswerPlayed) {
                    if (!skipAnswerAudio && settings.playHoldEnd !== false && holdEndDiffT >= -0.1) {
                        audioManager.queueSoundSingle('answer', holdEndTargetT);
                    }
                    note._holdEndAnswerPlayed = true;
                }
            }

            const endTargetT = note.time + skipT;
            const endNoteT = endTargetT - globalTime;
            if (endNoteT <= lookAhead && !note._endEffectPlayed) {
                const shouldPlayEndSound =
                    (noteType === "slide" && note.lastSlide && note.isBreak && (note.slideFinish || (note.slideProgress ?? 0) >= 0.5)) ||
                    (note.holdDuration !== undefined && noteType !== "tap" && settings.playHoldEnd !== false && (note._holdPressed || note.holdFinish) && (!note.judgeResult || note.judgeResult.grade !== 'MISS'));
                if (shouldPlayEndSound && endNoteT >= -0.1) {
                    const soundGrade = note.judgeResult?.grade || note._headJudge?.grade || null;
                    note._startEffectPlayed = true;
                    audioManager.queueSound(note, getAudioGlobalTime(endTargetT), { includeAnswer: false, grade: soundGrade });
                }
                note._endEffectPlayed = true;
            }
        } else {
            const lookAhead = 0.1;
            const startTargetT = note.time + (note.slideDelay ?? 0);
            const endTargetT = note.time + skipT;
            const isHoldNoteObj = (note.holdDuration > 0 || note.isHold || noteType === 'hold');
            if (note.time - audioNow > lookAhead) {
                note._answerSoundPlayed = false;
            }
            if (isHoldNoteObj && (note.time + (note.holdDuration ?? 0) - audioNow > lookAhead)) {
                note._holdEndAnswerPlayed = false;
            }
            if (startTargetT - globalTime > lookAhead) {
                note._slideStartPlayed = false;
                note._startEffectPlayed = false;
            }
            if (endTargetT - globalTime > lookAhead) {
                note._endEffectPlayed = false;
            }
            if (note.time - globalTime > 0 && note._riserActive) {
                audioManager?.stopLongSound?.(note._riserId || `riser_${note.pos}_${note.time}`);
                note._riserActive = false;
            }
        }

        const t = 1 - renderer.timeFunction(noteT * Math.abs(speedCoeff));
        const touchT = 1 - renderer.timeFunction(noteT * Math.abs(touchSpeedCoeff));

        const isVisible =
            (noteType === "slide" ? t >= middleDistance :
                noteType === "touch" ? touchT >= -1 :
                    t >= -1)
            && -noteT <= skipT + (noteType === "slide" ? (JUDGE_WINDOWS.SLIDE.GOOD_AREA_SEC + effectDecayTime) : (note.isHanabi ? hanabiEffectDecayTime : effectDecayTime));

        if (isVisible) {
            if (noteType === 'slide') {
                const tail = note.chainTail || note;
                const isMajdataMineDone = Boolean(note.isMine && settings.majdataMineSlide && globalTime >= note.time + (note.slideDelay ?? 0) + (note.slideDuration ?? 0));
                const isFinished = tail.slideFinish || note.chainFinished || isMajdataMineDone;
                if (!isFinished) {
                    buckets.slide.push(note);
                }
            } else if (noteType === 'hold' || noteType === 'tap') {
                buckets.tapnhold.push(note);
            } else if (noteType === 'touch') {
                buckets.touch.push(note);
            }
        }
    };

    if (useBinaryRenderWindow && datas._slowFutureNotes && datas._slowFutureNotes.length > 0) {
        const slowNotes = datas._slowFutureNotes;
        for (let k = slowNotes.length - 1; k >= 0; k--) {
            const idx = slowNotes[k];
            if (idx < visHi) break;
            processVisibleAndAudioNote(notes[idx]);
        }
    }
    for (let i = visHi - 1; i >= visLo; i--) {
        processVisibleAndAudioNote(notes[i]);
    }
    if (useBinaryRenderWindow && datas._longNotes && datas._longNotes.length > 0) {
        const longNotes = datas._longNotes;
        for (let k = longNotes.length - 1; k >= 0; k--) {
            const idx = longNotes[k];
            if (idx < visLo) {
                const ln = notes[idx];
                const skipT = (ln.holdDuration ?? 0) + (ln.slideDuration ?? 0) + (ln.slideDelay ?? 0) + (ln.cullSkipExtend ?? 0);
                if (globalTime <= ln.time + skipT + maxDecayTail + 0.2) {
                    processVisibleAndAudioNote(ln);
                }
            }
        }
    }

    cullSlideBucket(buckets.slide, maxSlideCount, globalTime);

    return {
        playCombo,
        playScore,
        playScoreMinus,
        noteQuantity: _noteQuantity,
        gradeQuantity: activeScoreState.committedGradeQty,
        offsetStats: activeScoreState.offsetStats,
    };
}

const NOOP_SPAWN_FX = () => { };
const _liveCombinedSensors = new Set();

export function createSimplayScrubState() {
    return {
        lastSimTick: null,
        lastSimTime: -Infinity,
        lastVisualTime: -Infinity,
        lastSettingsSig: '',
        lastNotesRef: null,
        hasSimulated: false,
    };
}

export function resetSimplayScrubState(scrubState) {
    if (!scrubState) return;
    scrubState.lastSimTick = null;
    scrubState.lastSimTime = -Infinity;
    scrubState.lastVisualTime = -Infinity;
    scrubState.lastSettingsSig = '';
    scrubState.lastNotesRef = null;
    scrubState.hasSimulated = false;
}

export function computeSimplaySettingsSignature(settings = {}, unlockHoldLock = false) {
    const forcePerfect = settings.simplayPerfect ?? true;
    const touchFirst = ('simplayTouchFirst' in settings)
        ? Boolean(settings.simplayTouchFirst)
        : (settings.simplayUseButton === false);
    const virtualFinger = isSimplayVirtualFingerEnabled(settings.simplayVirtualFinger);
    const virtualFingerRadius = settings.simplayVirtualFingerRadius ?? 3.6;
    const judgePolicy = settings.judgePolicy ?? 'permissive';
    const judgeTiming = Number(settings.judgeTiming) || 0;
    const randomOffset = Number(settings.randomOffset) || 0;
    return `${forcePerfect ? 1 : 0}|${touchFirst ? 1 : 0}|${virtualFinger ? 1 : 0}|${virtualFingerRadius}|${unlockHoldLock ? 1 : 0}|${judgePolicy}|${judgeTiming}|${randomOffset}`;
}

/**
 * 計算拖動／回溯模擬所需的局部重演起點：
 * 從 targetTime 往回抓取至少 minLookbackSec 秒，並自動向前延伸以涵蓋所有在該區間內仍活躍的
 * 長 Hold、長 Slide 與連鎖 Slide 的起點，確保 Hold 鍵鎖與 Slide 撞尾無理狀態與真實播放一致。
 */
export function computeScrubLookbackStart(datas, targetTime, minLookbackSec = 2.5, maxLookbackSec = 12) {
    const notes = datas?.notes;
    if (!Array.isArray(notes) || notes.length === 0) {
        return targetTime - minLookbackSec;
    }

    const earliestLimit = targetTime - maxLookbackSec;
    const firstNoteStart = (notes[0]?.time ?? 0) - 0.25;
    let windowStart = Math.max(earliestLimit, targetTime - minLookbackSec);

    const expandForNote = (note) => {
        if (!note) return false;
        const leader = note.chainLeader || note;
        const headTime = Math.min(note.time ?? 0, leader.time ?? 0);
        if (headTime > targetTime + 0.2) return false;

        const tail = note.chainTail || note;
        const noteSpan = (note.holdDuration ?? 0) + (note.slideDelay ?? 0) + (note.slideDuration ?? 0);
        const tailSpan = (tail.holdDuration ?? 0) + (tail.slideDelay ?? 0) + (tail.slideDuration ?? 0);
        const lateMargin = (note.type === 'slide') ? (JUDGE_WINDOWS.SLIDE.GOOD_AREA_SEC + 0.1) : 0.3;
        const endTime = Math.max((note.time ?? 0) + noteSpan, (tail.time ?? 0) + tailSpan) + lateMargin;

        if (endTime >= windowStart && headTime - 0.25 < windowStart) {
            const nextStart = Math.max(earliestLimit, headTime - 0.25);
            if (nextStart < windowStart - 1e-4) {
                windowStart = nextStart;
                return true;
            }
        }
        return false;
    };

    const noteTimes = datas._isSorted ? datas._noteTimes : null;
    for (let pass = 0; pass < 2; pass++) {
        let expanded = false;
        if (noteTimes && noteTimes.length === notes.length) {
            const lo = lowerBound(noteTimes, Math.max(earliestLimit, windowStart - 4.0));
            const hi = upperBound(noteTimes, targetTime + 0.2);
            for (let i = lo; i < hi; i++) {
                if (expandForNote(notes[i])) expanded = true;
            }
            if (Array.isArray(datas._longNotes)) {
                for (let k = 0; k < datas._longNotes.length; k++) {
                    const idx = datas._longNotes[k];
                    if (idx < lo && expandForNote(notes[idx])) {
                        expanded = true;
                    }
                }
            }
        } else {
            for (let i = 0; i < notes.length; i++) {
                if (expandForNote(notes[i])) expanded = true;
            }
        }
        if (!expanded || windowStart <= earliestLimit + 1e-4) break;
    }

    return Math.max(firstNoteStart, windowStart);
}

function runFixedSimplayTick({
    tickIdx,
    safeStep,
    judgeOffset,
    audioOffset,
    datas,
    notes,
    simplayController,
    renderer,
    settings,
    audioManager,
    usedSensorsThisFrame,
    unlockHoldLock,
    forcePerfect,
    maxOffset,
    touchFirst,
    virtualFinger,
    virtualFingerRadius,
    judgePolicy,
    spawnFx,
    extraSensors = null,
}) {
    const simT = tickIdx * safeStep;
    const visualT = simT - judgeOffset;
    const audioT = visualT + audioOffset;
    const stepOffset = (!forcePerfect && maxOffset > 0)
        ? computeDeterministicRandomOffset(tickIdx, maxOffset)
        : 0;

    simplayController.update({
        globalTime: simT,
        notes,
        renderer,
        playing: true,
        timeControlSliding: false,
        onHit: (sensor, forceDiffSec = null) => {
            triggerManualHit(sensor, forceDiffSec, {
                datas,
                globalTime: visualT,
                judgeNow: simT,
                audioNow: audioT,
                playing: true,
                usedSensorsThisFrame,
                renderer,
                audioManager,
                spawnJudgeEffect: spawnFx,
                judgePolicy,
                unlockHoldLock,
            });
        },
        forcePerfect,
        randomOffset: stepOffset,
        useButton: !touchFirst,
        virtualFinger,
        virtualFingerRadius,
        unlockHoldLock,
    });

    let activeSensors = simplayController.activeSensors;
    if (extraSensors && extraSensors.size > 0) {
        _liveCombinedSensors.clear();
        for (const s of simplayController.activeSensors) _liveCombinedSensors.add(s);
        for (const s of extraSensors) _liveCombinedSensors.add(s);
        activeSensors = _liveCombinedSensors;
    }

    updateManualPlayState({
        globalTime: simT,
        visualGlobalTime: visualT,
        audioTime: audioT,
        datas,
        notes,
        renderer,
        playing: true,
        timeControlSliding: false,
        dt: safeStep,
        sensors: activeSensors,
        audioManager,
        settings,
        isAuto: true,
        // 保持 Slide 以真實完成時機判定，確保可真實偵測撞尾與提前觸發無理
        simplayPerfect: false,
        spawnJudgeEffect: spawnFx,
    });

    usedSensorsThisFrame?.clear?.();
    return { simT, visualT };
}

/**
 * 拖動進度條／滾輪／暫停定格專用的固定格線遊玩模擬器：
 * - 所有模擬步進一律對齊絕對 60Hz 整數格線 (tickIdx * safeStep)，與即時播放完全同相位。
 * - 停在同一格線：O(1) 保留既有判定文字、虛擬手指與感應區高亮。
 * - 往前短距離拖動：自上次格線編號增量推進。
 * - 往回拖動／大跳轉／切換設定：以局部回溯視窗靜音重演至目標格線，完整還原 Tap/Hold/Touch/Slide 判定與無理。
 */
export function syncSimplayScrubState({
    datas,
    simplayController,
    scrubState,
    targetJudgeTime,
    targetVisualTime = targetJudgeTime,
    renderer = null,
    settings = {},
    usedSensorsThisFrame,
    unlockHoldLock = false,
    stepSec = SIMPLAY_TICK_SEC,
    maxForwardIncrementalSec = 2.5,
    minLookbackSec = 2.5,
    maxLookbackSec = 12,
    forceRewind = false,
}) {
    if (!datas || !Array.isArray(datas.notes) || !simplayController || !scrubState) {
        return { mode: 'noop', steps: 0 };
    }

    const notes = datas.notes;
    const settingsSig = computeSimplaySettingsSignature(settings, unlockHoldLock);
    const sameNotes = (scrubState.lastNotesRef === notes);
    const sameSettings = (scrubState.lastSettingsSig === settingsSig);
    const safeStep = Math.max(0.004, Number(stepSec) || SIMPLAY_TICK_SEC);
    const targetTick = Math.floor((targetJudgeTime + 1e-9) / safeStep);

    if (renderer) {
        renderer.preserveJudgeEffectsWhenPaused = true;
    }

    if (!forceRewind && scrubState.hasSimulated && sameNotes && sameSettings && scrubState.lastSimTick === targetTick) {
        return { mode: 'hold', steps: 0, simTime: scrubState.lastSimTime };
    }

    const forcePerfect = settings.simplayPerfect ?? true;
    const maxOffset = Number(settings.randomOffset) || 0;
    const touchFirst = ('simplayTouchFirst' in settings)
        ? Boolean(settings.simplayTouchFirst)
        : (settings.simplayUseButton === false);
    const virtualFinger = isSimplayVirtualFingerEnabled(settings.simplayVirtualFinger);
    const virtualFingerRadius = settings.simplayVirtualFingerRadius ?? 3.6;
    const judgePolicy = settings.judgePolicy ?? 'permissive';
    const judgeOffset = targetJudgeTime - targetVisualTime;

    const maxForwardTicks = Math.max(1, Math.round(maxForwardIncrementalSec / safeStep));
    const canIncrementalForward = !forceRewind
        && scrubState.hasSimulated
        && sameNotes
        && sameSettings
        && scrubState.lastSimTick !== null
        && targetTick > scrubState.lastSimTick
        && (targetTick - scrubState.lastSimTick) <= maxForwardTicks;

    let startTick;
    let mode;

    if (canIncrementalForward) {
        startTick = scrubState.lastSimTick;
        mode = 'incremental';
    } else {
        mode = 'rewind';
        const windowStart = computeScrubLookbackStart(datas, targetTick * safeStep, minLookbackSec, maxLookbackSec);
        const resetTarget = Math.min(windowStart, targetTick * safeStep);
        startTick = Math.floor((resetTarget + 1e-9) / safeStep);
        resetNotesForSeek(datas, startTick * safeStep, {
            usedSensorsThisFrame,
            audioManager: null,
            simplayController,
            forceResetPast: !sameSettings || forceRewind,
        });
        renderer?.clearJudgeEffects?.();
        renderer?.clearHitEffects?.();
    }

    let steps = 0;
    const maxSteps = 900;
    if (targetTick > startTick) {
        const firstRunTick = (targetTick - startTick > maxSteps)
            ? (targetTick - maxSteps + 1)
            : (startTick + 1);
        for (let k = firstRunTick; k <= targetTick; k++) {
            const visualT = k * safeStep - judgeOffset;
            const allowSpawnFx = (targetVisualTime - visualT) <= 0.35;
            const spawnFx = (allowSpawnFx && renderer)
                ? ((note, res) => renderer.spawnJudgeEffect(note, res, visualT))
                : NOOP_SPAWN_FX;
            runFixedSimplayTick({
                tickIdx: k,
                safeStep,
                judgeOffset,
                audioOffset: 0,
                datas,
                notes,
                simplayController,
                renderer,
                settings,
                audioManager: null,
                usedSensorsThisFrame,
                unlockHoldLock,
                forcePerfect,
                maxOffset,
                touchFirst,
                virtualFinger,
                virtualFingerRadius,
                judgePolicy,
                spawnFx,
            });
            steps++;
        }
    } else {
        const visualT = targetTick * safeStep - judgeOffset;
        const spawnFx = renderer
            ? ((note, res) => renderer.spawnJudgeEffect(note, res, visualT))
            : NOOP_SPAWN_FX;
        runFixedSimplayTick({
            tickIdx: targetTick,
            safeStep,
            judgeOffset,
            audioOffset: 0,
            datas,
            notes,
            simplayController,
            renderer,
            settings,
            audioManager: null,
            usedSensorsThisFrame,
            unlockHoldLock,
            forcePerfect,
            maxOffset,
            touchFirst,
            virtualFinger,
            virtualFingerRadius,
            judgePolicy,
            spawnFx,
        });
        steps = 1;
    }

    // 清除步進過程中由 TouchGroup 等即時排入的暫時打擊特效，最終幀由 drawFrame 依音符 triggeredTime 精準繪製
    renderer?.clearHitEffects?.();

    const finalSimTime = targetTick * safeStep;
    scrubState.lastSimTick = targetTick;
    scrubState.lastSimTime = finalSimTime;
    scrubState.lastVisualTime = finalSimTime - judgeOffset;
    scrubState.lastSettingsSig = settingsSig;
    scrubState.lastNotesRef = notes;
    scrubState.hasSimulated = true;

    return { mode, steps, simTime: finalSimTime };
}

/**
 * 即時播放專用固定格線遊玩模擬推進器：
 * 與 syncSimplayScrubState 共用完全相同的絕對 60Hz 整數格線與可復現偏移量，
 * 確保不同刷新率（60/120/144Hz）、掉幀、倍速與重播皆穩定產生完全一致的模擬結果。
 */
export function stepSimplayLiveGrid({
    datas,
    simplayController,
    scrubState,
    targetJudgeTime,
    targetVisualTime = targetJudgeTime,
    targetAudioTime = targetVisualTime,
    renderer = null,
    settings = {},
    audioManager = null,
    usedSensorsThisFrame,
    unlockHoldLock = false,
    spawnJudgeEffect = null,
    extraSensors = null,
    stepSec = SIMPLAY_TICK_SEC,
}) {
    if (!datas || !Array.isArray(datas.notes) || !simplayController || !scrubState) {
        return { mode: 'noop', steps: 0, simTime: targetJudgeTime };
    }

    const notes = datas.notes;
    const settingsSig = computeSimplaySettingsSignature(settings, unlockHoldLock);
    const safeStep = Math.max(0.004, Number(stepSec) || SIMPLAY_TICK_SEC);
    const targetTick = Math.floor((targetJudgeTime + 1e-9) / safeStep);

    const needsSyncBeforeLive = !scrubState.hasSimulated
        || scrubState.lastNotesRef !== notes
        || scrubState.lastSettingsSig !== settingsSig
        || scrubState.lastSimTick === null
        || targetTick < scrubState.lastSimTick - 3
        || (targetTick - scrubState.lastSimTick) * safeStep > 0.35;

    if (needsSyncBeforeLive) {
        return syncSimplayScrubState({
            datas,
            simplayController,
            scrubState,
            targetJudgeTime,
            targetVisualTime,
            renderer,
            settings,
            usedSensorsThisFrame,
            unlockHoldLock,
            stepSec: safeStep,
        });
    }

    if (targetTick <= scrubState.lastSimTick) {
        return { mode: 'hold', steps: 0, simTime: scrubState.lastSimTime };
    }

    const forcePerfect = settings.simplayPerfect ?? true;
    const maxOffset = Number(settings.randomOffset) || 0;
    const touchFirst = ('simplayTouchFirst' in settings)
        ? Boolean(settings.simplayTouchFirst)
        : (settings.simplayUseButton === false);
    const virtualFinger = isSimplayVirtualFingerEnabled(settings.simplayVirtualFinger);
    const virtualFingerRadius = settings.simplayVirtualFingerRadius ?? 3.6;
    const judgePolicy = settings.judgePolicy ?? 'permissive';
    const judgeOffset = targetJudgeTime - targetVisualTime;
    const audioOffset = targetAudioTime - targetVisualTime;

    let steps = 0;
    for (let k = scrubState.lastSimTick + 1; k <= targetTick; k++) {
        const visualT = k * safeStep - judgeOffset;
        const spawnFx = spawnJudgeEffect
            ? ((note, res) => spawnJudgeEffect(note, res, visualT))
            : (renderer ? ((note, res) => renderer.spawnJudgeEffect(note, res, visualT)) : NOOP_SPAWN_FX);
        runFixedSimplayTick({
            tickIdx: k,
            safeStep,
            judgeOffset,
            audioOffset,
            datas,
            notes,
            simplayController,
            renderer,
            settings,
            audioManager,
            usedSensorsThisFrame,
            unlockHoldLock,
            forcePerfect,
            maxOffset,
            touchFirst,
            virtualFinger,
            virtualFingerRadius,
            judgePolicy,
            spawnFx,
            extraSensors,
        });
        steps++;
    }

    const finalSimTime = targetTick * safeStep;
    scrubState.lastSimTick = targetTick;
    scrubState.lastSimTime = finalSimTime;
    scrubState.lastVisualTime = finalSimTime - judgeOffset;
    scrubState.lastSettingsSig = settingsSig;
    scrubState.lastNotesRef = notes;
    scrubState.hasSimulated = true;

    return { mode: 'live', steps, simTime: finalSimTime };
}

/**
 * 電腦自動播放 (Computer Autoplay)
 * 就像譜面純播放展示一樣，無論如何全部音符結算為 CRITICAL_PERFECT (All Perfect)
 * 回傳自動播放時應高亮的感應區集合。
 */
export function updateComputerPlayState({
    globalTime,
    audioTime = null,
    datas,
    notes,
    renderer,
    playing,
    timeControlSliding,
    audioManager,
    settings = {},
    spawnJudgeEffect,
}) {
    const compSensors = new Set();
    if (!playing || timeControlSliding || !notes) return compSensors;

    const audioNow = (audioTime !== null && audioTime !== undefined) ? audioTime : globalTime;
    const rt = datas?._playRuntime;
    if (rt && globalTime < rt.lastStateTime - 0.05) {
        rt.stateCursor = 0;
        rt.stateActiveLongs.length = 0;
        rt.stateLongSet.clear();
    }

    const handleNote = (note) => {
        if (isNoteFinishedForPlayState(note, globalTime)) return;

        const noteT = note.time - globalTime;
        const noteType = note.type;
        const isHold = (noteType === 'hold' || note.isHold || (noteType === 'touch' && ((note.holdDuration ?? 0) > 0 || note.isHold)));
        const holdDuration = note.holdDuration ?? 0;
        const slideDelay = note.slideDelay ?? 0;
        const slideDuration = note.slideDuration ?? 0;

        // 1. Tap & Star 音符 (非 Hold, 非 Slide, 非 Touch)
        if (!isHold && noteType === 'tap') {
            const tapReached = note.isMine ? (-noteT > JUDGE_WINDOWS.TAP.PERFECT_3RD) : (noteT <= 0);
            if (tapReached) {
                if (!note.triggered) {
                    note.triggered = true;
                    note.triggeredTime = note.isMine ? (note.time + JUDGE_WINDOWS.TAP.PERFECT_3RD) : note.time;
                    note.judgeResult = makeCriticalPerfectResult(note);
                    spawnJudgeEffect(note, note.judgeResult);
                    if (!note.isMine) {
                        audioManager.queueHitSound(note, audioNow, 'CRITICAL_PERFECT');
                    }
                    note._startEffectPlayed = true;
                }
                if (!note.isMine && -noteT <= 0.06) {
                    compSensors.add(note._aSensor || (note._aSensor = 'A' + note.pos));
                }
            }
        }
        // 2. Touch 音符 (非 TouchHold)
        else if (!isHold && noteType === 'touch') {
            const touchReached = note.isMine ? (-noteT > 0) : (noteT <= 0);
            if (touchReached) {
                if (!note.triggered) {
                    note.triggered = true;
                    note.triggeredTime = note.time;
                    note.judgeResult = makeCriticalPerfectResult(note);
                    spawnJudgeEffect(note, note.judgeResult);
                    if (!note.isMine) {
                        audioManager.queueHitSound(note, audioNow, 'CRITICAL_PERFECT');
                    }
                    note._startEffectPlayed = true;

                    if (note.isHanabi && !note._hanabiSoundPlayed) {
                        note._hanabiSoundPlayed = true;
                        audioManager.queueSoundSingle('hanabi', audioNow);
                        //renderer.triggerHanabiEffect(note, globalTime);
                    }
                }
                if (!note.isMine && -noteT <= 0.06) {
                    const normSensor = note._touchSensor || (note._touchSensor = (note.touchPos === 'C') ? 'C' : (note.touchPos + note.pos));
                    compSensors.add(normSensor);
                }
            }
        }
        // 3. Hold & TouchHold 音符
        else if (isHold) {
            const rawSensor = noteType === 'touch' ? (note.touchPos + note.pos) : ('A' + note.pos);
            const sensorId = (rawSensor === 'C1' || rawSensor === 'C2') ? 'C' : rawSensor;

            if (note.isMine) {
                const headPassSec = (noteType === 'touch') ? 0 : JUDGE_WINDOWS.TAP.PERFECT_3RD;
                const mineEndTiming = Math.max(note.time + holdDuration, note.time + headPassSec);
                if (!note._mineHeadPassed && -noteT > headPassSec) {
                    note._mineHeadPassed = true;
                    note.triggered = true;
                    note.triggeredTime = note.time + headPassSec;
                    note._headJudge = makeCriticalPerfectResult(note);
                }
                if (globalTime >= mineEndTiming && !note.holdFinish) {
                    note.triggered = true;
                    note._mineHeadPassed = true;
                    note.triggeredTime = mineEndTiming;
                    note.isHolding = false;
                    note.holdFinish = true;
                    note.judgeResult = makeCriticalPerfectResult(note);
                    spawnJudgeEffect(note, note.judgeResult);
                    note._startEffectPlayed = true;
                    if (note.isHanabi && !note._hanabiSoundPlayed) {
                        note._hanabiSoundPlayed = true;
                        audioManager.queueSoundSingle('hanabi', audioNow);
                    }
                }
            } else if (noteT <= 0) {
                // 起手觸發
                if (!note.triggered) {
                    note.triggered = true;
                    note.triggeredTime = note.time;
                    note.isHolding = true;
                    note._holdPressed = true;
                    note._headJudge = makeCriticalPerfectResult(note);
                    audioManager.queueHitSound(note, audioNow, 'CRITICAL_PERFECT');
                    note._startEffectPlayed = true;
                }

                // 長按期間
                if (globalTime < note.time + holdDuration) {
                    note.isHolding = true;
                    compSensors.add(sensorId);
                } else {
                    note.isHolding = false;
                    // 結束結算
                    if (!note.holdFinish) {
                        note.holdFinish = true;
                        note.judgeResult = makeCriticalPerfectResult(note);
                        spawnJudgeEffect(note, note.judgeResult);

                        if (note.isHanabi && !note._hanabiSoundPlayed) {
                            note._hanabiSoundPlayed = true;
                            audioManager.queueSoundSingle('hanabi', audioNow);
                            //renderer.triggerHanabiEffect(note, globalTime);
                        }
                    }
                    if (-noteT - holdDuration <= 0.04) {
                        compSensors.add(sensorId);
                    }
                }
            }
        }
        // 4. Slide 音符
        else if (noteType === 'slide') {
            // A. 頭部 Tap/Star 點擊
            const isHead = note.firstSlide || !note.prevSlide;
            if (!note.isMine && isHead && noteT <= 0) {
                if (!note.triggered) {
                    note.triggered = true;
                    note.headTriggered = true;
                    note.triggeredTime = note.time;
                    note._startEffectPlayed = true;
                    audioManager.queueHitSound(note, audioNow, 'CRITICAL_PERFECT');
                }
                if (-noteT <= 0.06) {
                    compSensors.add(note._aSensor || (note._aSensor = 'A' + note.pos));
                }
            }

            // B. 劃軌軌跡推進與結算
            const startTiming = note.time + slideDelay;
            const endTiming = startTiming + slideDuration;

            if (note.isMine) {
                const isGroupPartEnd = note.lastSlide || !note.nextSlide;
                ensureNoteSlideQueues(note, renderer, false);
                const tableConst = note.tableConst ?? 0.18;
                const judgeTiming = startTiming + slideDuration * (1 - tableConst);

                if (!note.slideFinish) {
                    if (isGroupPartEnd) {
                        if (!note._slideJudged && globalTime >= judgeTiming) {
                            note._slideJudged = true;
                            note._mineBarsHidden = true;
                            note._judgeSettleTime = endTiming;
                            note.judgeResult = makeCriticalPerfectResult(note);
                            if (settings.majdataMineSlide) {
                                note.slideProgress = 1;
                            }
                        } else if (settings.majdataMineSlide && globalTime > startTiming && slideDuration > 0) {
                            note.slideProgress = Math.min(1, Math.max(0, (globalTime - startTiming) / slideDuration));
                        }
                        if (globalTime >= endTiming) {
                            finishSlideNote(note);
                            if (!settings.majdataMineSlide) {
                                note.slideProgress = 0;
                            }
                            if (!note._slideJudged) {
                                note._slideJudged = true;
                                note._mineBarsHidden = true;
                                note._judgeSettleTime = endTiming;
                                note.judgeResult = makeCriticalPerfectResult(note);
                            }
                            if (!note._judgeEffectSpawned) {
                                note._judgeEffectSpawned = true;
                                spawnJudgeEffect(note, note.judgeResult);
                            }
                        }
                    } else {
                        if (globalTime >= endTiming) {
                            note._slideJudged = true;
                            note._mineBarsHidden = true;
                            note.slideFinish = true;
                            note.slideProgress = settings.majdataMineSlide ? 1 : 0;
                            if (note.nextSlide) {
                                note.nextSlide.unlocked = true;
                            }
                        } else if (settings.majdataMineSlide && globalTime > startTiming && slideDuration > 0) {
                            note.slideProgress = Math.min(1, Math.max(0, (globalTime - startTiming) / slideDuration));
                        }
                    }
                }
            } else if (globalTime >= startTiming) {
                note.slideStart = true;
                const p = slideDuration > 0 ? Math.min(1, Math.max(0, (globalTime - startTiming) / slideDuration)) : 1;
                note.slideProgress = p;

                // Slide 啟動音效：第一個步驟剛完成時播放
                const leader = note.chainLeader || note;
                const firstStepRatio = 1 / Math.max(2, (note._totalAreasCount || 4));
                if (!leader._slideStartPlayed && !leader.isMine && (p >= firstStepRatio || slideDuration === 0)) {
                    leader._slideStartPlayed = true;
                    audioManager.queueSound(leader, audioNow, { includeAnswer: false });
                    const chainList = leader.chainList || [leader];
                    for (let k = 0; k < chainList.length; k++) {
                        chainList[k]._slideStartPlayed = true;
                        chainList[k]._startEffectPlayed = true;
                    }
                }

                // 滑動過程中的感應區反饋：僅在劃軌期間以及到達終點後的短暫停留窗口內高亮，逾期徹底放手不殘留
                const touchHoldEnd = (note.lastSlide || !note.nextSlide) ? 0.08 : 0.02;
                if (globalTime <= endTiming + touchHoldEnd) {
                    ensureNoteSlideQueues(note, renderer, true);
                    const fullQueues = note._fullJudgeQueues && note._fullJudgeQueues.length > 0
                        ? note._fullJudgeQueues
                        : (note._fullJudgeQueue ? [note._fullJudgeQueue] : []);
                    if (fullQueues.length > 0) {
                        const branchCount = fullQueues.length;
                        for (let b = 0; b < branchCount; b++) {
                            const fullQ = fullQueues[b];
                            if (!fullQ || fullQ.length === 0) continue;
                            const bPath = getSlideBranchPath(note, b, branchCount);
                            const { curIdx } = getSlideStepState(fullQ, bPath, p);
                            const curArea = fullQ[curIdx];
                            if (curArea && curArea.areas) {
                                for (let s = 0; s < curArea.areas.length; s++) {
                                    compSensors.add(curArea.areas[s]);
                                }
                            }
                        }
                    } else {
                        const currentPos = (p >= 1) ? (note.slideEnd || note.pos) : note.pos;
                        compSensors.add('A' + currentPos);
                    }
                }

                // 到達結尾時刻，結算劃軌
                if (globalTime >= endTiming) {
                    note.slideProgress = 1.0;
                    if (!note.slideFinish) {
                        finishSlideNote(note);
                        note._slideJudged = true;
                        note._judgeSettleTime = endTiming;
                        note.judgeResult = makeCriticalPerfectResult(note);
                        const isGroupPartEnd = note.lastSlide || !note.nextSlide;
                        if (isGroupPartEnd) {
                            spawnJudgeEffect(note, note.judgeResult);
                            if (note.isBreak && !note._endEffectPlayed) {
                                note._startEffectPlayed = true;
                                audioManager.queueSound(note, audioNow, { includeAnswer: false, grade: 'CRITICAL_PERFECT' });
                                note._endEffectPlayed = true;
                            }
                        }
                    }
                }
            }
        }
    };

    if (rt && datas?._isSorted !== false) {
        for (let idx = rt.stateActiveLongs.length - 1; idx >= 0; idx--) {
            const ln = rt.stateActiveLongs[idx];
            if (isNoteFinishedForPlayState(ln, globalTime)) {
                rt.stateLongSet.delete(ln);
                rt.stateActiveLongs.splice(idx, 1);
            } else {
                handleNote(ln);
            }
        }

        let canAdvance = true;
        const notesLength = notes.length;
        for (let i = rt.stateCursor; i < notesLength; i++) {
            const note = notes[i];
            const noteT = note.time - globalTime;
            if (noteT > 0.5) break;

            handleNote(note);

            if (canAdvance) {
                if (isNoteFinishedForPlayState(note, globalTime)) {
                    rt.stateCursor = i + 1;
                } else if (noteT < -0.65) {
                    if (!rt.stateLongSet.has(note)) {
                        rt.stateLongSet.add(note);
                        rt.stateActiveLongs.push(note);
                    }
                    rt.stateCursor = i + 1;
                } else {
                    canAdvance = false;
                }
            }
        }
        rt.lastStateTime = globalTime;
    } else {
        for (let i = 0; i < notes.length; i++) {
            if (notes[i].time - globalTime > 0.5) break;
            handleNote(notes[i]);
        }
    }

    return compSensors;
}
