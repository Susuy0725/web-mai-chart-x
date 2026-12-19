/**
 * autoDivision.js
 * VisualEditor 逗號拍點自動切分與 `{}` 時值推算清理模組
 */

const STANDARD_SUBDIVISIONS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192];
const COARSEN_CANDIDATES = [4, 3, 6, 8, 12, 16, 24, 32, 48, 64];
const EPS_TIME = 0.002;

/**
 * 在忽略註解 (`||...`, `|*...*|`)、中括號 `[...]` 與角括號 `<...>` 的前提下，
 * 解析單個逗號區塊內的 (BPM) 與 {SPLIT} 標籤及剩餘狀態。
 * @param {string} segment
 */
export function parseCommaTags(segment) {
    const str = typeof segment === 'string' ? segment : '';
    const len = str.length;
    const bpmTags = [];
    const splitTags = [];
    let leadingEndIdx = null;
    let i = 0;

    while (i < len) {
        const ch = str[i];
        const next = str[i + 1];

        // 空白字元
        if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
            i++;
            continue;
        }

        // 單行註解 || ...
        if (ch === '|' && next === '|') {
            i += 2;
            while (i < len && str[i] !== '\n') i++;
            if (i < len && str[i] === '\n') i++;
            continue;
        }

        // 多行註解 |* ... *|
        if (ch === '|' && next === '*') {
            i += 2;
            while (i < len) {
                if (str[i] === '*' && str[i + 1] === '|') {
                    i += 2;
                    break;
                }
                i++;
            }
            continue;
        }

        if (leadingEndIdx === null) {
            leadingEndIdx = i;
        }

        // 略過中括號 [...] 與角括號 <...> 內部內容
        if (ch === '[') {
            const closeIdx = str.indexOf(']', i + 1);
            i = closeIdx !== -1 ? closeIdx + 1 : len;
            continue;
        }
        if (ch === '<') {
            const closeIdx = str.indexOf('>', i + 1);
            i = closeIdx !== -1 ? closeIdx + 1 : len;
            continue;
        }

        // BPM 標籤 (...)
        if (ch === '(') {
            const closeIdx = str.indexOf(')', i + 1);
            if (closeIdx !== -1) {
                const rawVal = str.slice(i + 1, closeIdx).trim();
                const val = parseFloat(rawVal);
                if (isFinite(val) && val > 0) {
                    bpmTags.push({ start: i, end: closeIdx + 1, value: val, raw: rawVal });
                }
                i = closeIdx + 1;
                continue;
            }
        }

        // Split 標籤 {...}
        if (ch === '{') {
            const closeIdx = str.indexOf('}', i + 1);
            if (closeIdx !== -1) {
                const rawVal = str.slice(i + 1, closeIdx).trim();
                if (rawVal.startsWith('#')) {
                    const dur = parseFloat(rawVal.slice(1));
                    if (isFinite(dur) && dur > 0) {
                        splitTags.push({ start: i, end: closeIdx + 1, isOverride: true, value: dur, raw: rawVal });
                    }
                } else {
                    const splitVal = parseFloat(rawVal);
                    if (isFinite(splitVal) && splitVal > 0) {
                        splitTags.push({ start: i, end: closeIdx + 1, isOverride: false, value: splitVal, raw: rawVal });
                    }
                }
                i = closeIdx + 1;
                continue;
            }
        }

        i++;
    }

    if (leadingEndIdx === null) leadingEndIdx = len;

    return {
        leadingEndIdx,
        bpmTags,
        splitTags,
        lastBpm: bpmTags.length > 0 ? bpmTags[bpmTags.length - 1].value : null,
        lastSplit: splitTags.length > 0 ? splitTags[splitTags.length - 1] : null
    };
}

/**
 * 替換或移除單個逗號區塊中的 `{...}` 分拍標籤，完整保留前導空白/註解、`(bpm)`、`<...>` 與音符本體。
 * @param {string} segment
 * @param {string|number|null} newSplitVal - 如 8, "#0.25", 或 null/"" 表移除
 * @returns {string}
 */
export function replaceSegmentSplitTag(segment, newSplitVal) {
    const str = typeof segment === 'string' ? segment : '';
    const parsed = parseCommaTags(str);

    // 移除既有的 split 標籤（從後往前刪避免索引偏移）
    let cleaned = str;
    for (let k = parsed.splitTags.length - 1; k >= 0; k--) {
        const tag = parsed.splitTags[k];
        cleaned = cleaned.slice(0, tag.start) + cleaned.slice(tag.end);
    }

    if (newSplitVal === null || newSplitVal === undefined || newSplitVal === '') {
        return cleaned;
    }

    const reparsed = parseCommaTags(cleaned);
    let insertIdx = reparsed.leadingEndIdx;
    if (reparsed.bpmTags.length > 0) {
        insertIdx = reparsed.bpmTags[reparsed.bpmTags.length - 1].end;
    }

    const tagText = `{${newSplitVal}}`;
    return cleaned.slice(0, insertIdx) + tagText + cleaned.slice(insertIdx);
}

/**
 * 掃描所有逗號區塊的進出場時間、BPM 與切分狀態
 * @param {string[]} rawData
 * @param {number[]} dataIndexToTime
 * @param {number} defaultBpm
 */
export function scanCommaStates(rawData, dataIndexToTime, defaultBpm = 120) {
    let curBpm = (isFinite(defaultBpm) && defaultBpm > 0) ? defaultBpm : 120;
    let curSplit = 4;
    let curOverrideDur = null;
    let hasSeenExplicitSplit = false;
    let cursorTime = (dataIndexToTime && dataIndexToTime.length > 0 && isFinite(dataIndexToTime[0])) ? dataIndexToTime[0] : 0;
    const states = [];

    for (let i = 0; i < rawData.length; i++) {
        const seg = rawData[i] || '';
        const parsed = parseCommaTags(seg);
        const enterBpm = curBpm;
        const enterSplit = curSplit;
        const enterOverrideDur = curOverrideDur;
        const enterHasExplicitSplit = hasSeenExplicitSplit;

        if (parsed.lastBpm !== null) {
            curBpm = parsed.lastBpm;
        }
        if (parsed.lastSplit !== null) {
            hasSeenExplicitSplit = true;
            if (parsed.lastSplit.isOverride) {
                curOverrideDur = parsed.lastSplit.value;
            } else {
                curSplit = parsed.lastSplit.value;
                curOverrideDur = null;
            }
        }

        let startTime = (dataIndexToTime && i < dataIndexToTime.length && isFinite(dataIndexToTime[i]))
            ? dataIndexToTime[i]
            : cursorTime;
        const theoreticalDur = curOverrideDur !== null ? curOverrideDur : (240 / curBpm) / (curSplit || 4);
        let duration;
        if (dataIndexToTime && i + 1 < dataIndexToTime.length && isFinite(dataIndexToTime[i + 1])) {
            duration = Math.max(0, dataIndexToTime[i + 1] - startTime);
            // 若 decode 使用 baseOffset=1，首個 (bpm) 會在 comma 0 內推遲一小節才放第一個音符
            if (i === 0 && parsed.bpmTags.length > 0 && startTime === 0 && Math.abs(duration - ((240 / curBpm) + theoreticalDur)) < EPS_TIME) {
                startTime = dataIndexToTime[1] - theoreticalDur;
                duration = theoreticalDur;
            }
        } else {
            duration = theoreticalDur;
        }

        // 若本段實際持續時間為 0（極罕見註解段），給安全時長 fallback
        if (!isFinite(duration) || duration <= 0) {
            duration = theoreticalDur;
        }
        cursorTime = startTime + duration;

        const withoutTags = replaceSegmentSplitTag(seg, null);
        const bodyParsed = parseCommaTags(withoutTags);
        let checkIdx = bodyParsed.leadingEndIdx;
        if (bodyParsed.bpmTags.length > 0) {
            checkIdx = Math.max(checkIdx, bodyParsed.bpmTags[bodyParsed.bpmTags.length - 1].end);
        }
        const remainder = withoutTags.slice(checkIdx).trim();

        states.push({
            index: i,
            startTime,
            duration,
            enterBpm,
            enterSplit,
            enterOverrideDur,
            enterHasExplicitSplit,
            exitBpm: curBpm,
            exitSplit: curSplit,
            exitOverrideDur: curOverrideDur,
            hasBpmTag: parsed.bpmTags.length > 0,
            hasSplitTag: parsed.splitTags.length > 0,
            explicitSplit: parsed.lastSplit,
            hasNoteOrExtra: remainder.length > 0,
            isStrictlyEmpty: seg.trim() === ''
        });
    }

    return states;
}

function gcdInt(a, b) {
    let x = Math.abs(Math.round(a));
    let y = Math.abs(Math.round(b));
    while (y !== 0) {
        const t = x % y;
        x = y;
        y = t;
    }
    return x || 1;
}

function lcmInt(a, b) {
    const x = Math.max(1, Math.round(a));
    const y = Math.max(1, Math.round(b));
    return Math.round((x * y) / gcdInt(x, y));
}

/**
 * 計算將長度 `dur` 的區塊在 `delta` 處一分為二時的最佳統一細分分母 `subDiv`
 * @returns {{ mode: 'div', subDiv: number, k1: number, totalSteps: number, stepDur: number } | { mode: 'override', dur1: number, dur2: number }}
 */
function resolveSplitPlan(bpm, curSplit, preferredGridDiv, dur, delta) {
    const wholeDur = 240 / (bpm || 120);
    const pref = (isFinite(preferredGridDiv) && preferredGridDiv > 0) ? Math.round(preferredGridDiv) : 4;
    const baseSplitInt = (isFinite(curSplit) && curSplit > 0) ? Math.round(curSplit) : 4;

    const candidates = [pref];
    if (baseSplitInt > 0) {
        candidates.push(lcmInt(baseSplitInt, pref));
    }
    for (const d of STANDARD_SUBDIVISIONS) {
        if (!candidates.includes(d)) candidates.push(d);
    }
    // 也加入 pref 的常見倍數
    for (const mul of [2, 3, 4, 6, 8]) {
        const v = pref * mul;
        if (v <= 384 && !candidates.includes(v)) candidates.push(v);
    }

    // 先檢查 preferredGridDiv，若不吻合再依從小到大測試候選分母
    const checkDiv = (d) => {
        const step = wholeDur / d;
        if (!isFinite(step) || step <= 0.0001) return null;
        const k1 = Math.round(delta / step);
        const totalSteps = Math.round(dur / step);
        if (k1 >= 1 && totalSteps > k1 && totalSteps <= 256) {
            if (Math.abs(k1 * step - delta) <= EPS_TIME && Math.abs(totalSteps * step - dur) <= EPS_TIME) {
                return { mode: 'div', subDiv: d, k1, totalSteps, stepDur: step };
            }
        }
        return null;
    };

    const prefResult = checkDiv(pref);
    if (prefResult) return prefResult;

    const sortedOthers = candidates.slice(1).filter(d => d >= 1 && d <= 384).sort((a, b) => a - b);
    for (const d of sortedOthers) {
        const res = checkDiv(d);
        if (res) return res;
    }

    return {
        mode: 'override',
        dur1: Number(delta.toFixed(6)),
        dur2: Number(Math.max(0.0005, dur - delta).toFixed(6))
    };
}

/**
 * 根據點擊/吸附時間 `targetTime`，在 `rawData` 中尋找對應逗號索引，
 * 若落於現有逗號區間中間或尾端之後，則自動切分並插入所需的 `{div}` 標籤。
 */
export function resolveOrCreateCommaAtTime({
    rawData,
    dataIndexToTime,
    targetTime,
    gridDivision = 4,
    defaultBpm = 120
}) {
    let raw = Array.isArray(rawData) ? [...rawData] : [];
    let times = Array.isArray(dataIndexToTime) ? [...dataIndexToTime] : [];
    let initializedEmpty = false;

    if (times.length === 0 || raw.length === 0) {
        raw = [''];
        times = [0];
        initializedEmpty = true;
    }

    // 保證 raw 與 times 長度對齊
    while (raw.length < times.length) {
        raw.push('');
        initializedEmpty = true;
    }

    const prefDiv = (isFinite(gridDivision) && gridDivision > 0) ? Math.round(gridDivision) : 4;
    const states = scanCommaStates(raw, times, defaultBpm);
    // decode.js 在結尾有逗號時會省略最後一個結尾空槽的 indexToTime，此處補齊為完整時間軸
    while (times.length < states.length) {
        times.push(states[times.length].startTime);
    }

    // 1. 先檢查是否已對齊既有逗號起始時間點
    for (let i = 0; i < states.length; i++) {
        if (Math.abs(states[i].startTime - targetTime) <= EPS_TIME) {
            return { index: i, rawData: raw, dataIndexToTime: times, changed: initializedEmpty };
        }
    }

    // 2. 若目標時間早於起點，回傳 0
    if (targetTime < states[0].startTime - EPS_TIME) {
        return { index: 0, rawData: raw, dataIndexToTime: times, changed: initializedEmpty };
    }

    // 3. 檢查目標時間是否落於某一既有逗號區間內部 (times[i] < targetTime < times[i] + dur_i)
    for (let i = 0; i < states.length; i++) {
        const st = states[i];
        const blockStart = st.startTime;
        const blockEnd = (i + 1 < states.length) ? states[i + 1].startTime : (st.startTime + st.duration);
        const dur = blockEnd - blockStart;

        if (targetTime > blockStart + EPS_TIME && targetTime < blockEnd - EPS_TIME && dur > EPS_TIME * 2) {
            const delta = targetTime - blockStart;
            const plan = resolveSplitPlan(st.exitBpm, st.exitSplit, prefDiv, dur, delta);
            const isTrailingSentinel = (i === raw.length - 1 && raw[i].trim() === '' && raw.length >= 2);

            if (plan.mode === 'div') {
                const { subDiv, k1, totalSteps, stepDur } = plan;
                const replacements = new Array(totalSteps).fill('');
                const needOpenTag = st.enterOverrideDur !== null || st.enterSplit !== subDiv || (!st.enterHasExplicitSplit && i === 0);
                replacements[0] = needOpenTag
                    ? replaceSegmentSplitTag(raw[i], String(subDiv))
                    : replaceSegmentSplitTag(raw[i], null);

                const newTimes = [];
                for (let step = 0; step < totalSteps; step++) {
                    newTimes.push(blockStart + step * stepDur);
                }

                if (isTrailingSentinel) {
                    // 原先最後為結尾逗號後的空槽，保留一個結尾哨兵讓原本結尾逗號格式不遺失
                    replacements.push('');
                    newTimes.push(blockEnd);
                } else if (i + 1 < raw.length) {
                    const nextRaw = raw[i + 1];
                    const nextState = states[i + 1];
                    const isNextEofSentinel = (i + 1 === raw.length - 1 && nextRaw.trim() === '');
                    if (!isNextEofSentinel && !nextState.hasSplitTag) {
                        const restoreTag = st.exitOverrideDur !== null
                            ? `#${st.exitOverrideDur}`
                            : (st.exitSplit !== subDiv ? String(st.exitSplit) : null);
                        if (restoreTag !== null) {
                            raw[i + 1] = replaceSegmentSplitTag(nextRaw, restoreTag);
                        }
                    }
                }

                raw.splice(i, 1, ...replacements);
                times.splice(i, 1, ...newTimes);
                return { index: i + k1, rawData: raw, dataIndexToTime: times, changed: true };
            } else {
                // fallback: 任意非整除秒數使用 {#dur}
                const { dur1, dur2 } = plan;
                const slot0 = replaceSegmentSplitTag(raw[i], `#${dur1}`);
                const slot1 = `{#${dur2}}`;
                const replacements = isTrailingSentinel ? [slot0, slot1, ''] : [slot0, slot1];
                const newTimes = isTrailingSentinel
                    ? [blockStart, targetTime, blockEnd]
                    : [blockStart, targetTime];

                if (!isTrailingSentinel && i + 1 < raw.length) {
                    const nextRaw = raw[i + 1];
                    const nextState = states[i + 1];
                    const isNextEofSentinel = (i + 1 === raw.length - 1 && nextRaw.trim() === '');
                    if (!isNextEofSentinel && !nextState.hasSplitTag) {
                        const restoreTag = st.exitOverrideDur !== null
                            ? `#${st.exitOverrideDur}`
                            : String(st.exitSplit);
                        raw[i + 1] = replaceSegmentSplitTag(nextRaw, restoreTag);
                    }
                }

                raw.splice(i, 1, ...replacements);
                times.splice(i, 1, ...newTimes);
                return { index: i + 1, rawData: raw, dataIndexToTime: times, changed: true };
            }
        }
    }

    // 4. 目標時間落於譜面尾端之後：以現行尾端切分推進整拍，若有餘數再切分尾拍
    const lastIdx = states.length - 1;
    const lastState = states[lastIdx];
    const hasTrailingComma = (raw.length >= 2 && raw[lastIdx].trim() === '');
    const tailSplit = lastState.exitSplit || 4;
    const tailBpm = lastState.exitBpm || 120;
    const baseStep = lastState.exitOverrideDur !== null
        ? lastState.exitOverrideDur
        : (240 / tailBpm) / tailSplit;

    const tailEndTime = lastState.startTime + lastState.duration;
    let cursorTime = lastState.startTime;

    // 推進到距離 targetTime 最近的 <= targetTime 整 baseStep 位置
    // 注意：若 raw[lastIdx] 不是結尾逗號空槽 (例如 "{4}1")，索引 lastIdx 佔據 [lastState.startTime, tailEndTime)，新逗號從 tailEndTime 開始
    let fullSteps = Math.floor((targetTime - lastState.startTime + EPS_TIME) / baseStep);
    if (fullSteps < 1) fullSteps = 1;

    const appendedStartTime = lastState.startTime + fullSteps * baseStep;
    const rem = targetTime - appendedStartTime;

    if (hasTrailingComma) {
        // raw[lastIdx] 本身為 lastState.startTime 的空槽
        const numEmptiesBefore = Math.max(0, fullSteps - 1);
        for (let k = 0; k < numEmptiesBefore; k++) {
            raw.push('');
            times.push(lastState.startTime + (k + 1) * baseStep);
        }

        if (rem <= EPS_TIME) {
            raw.push('');
            times.push(appendedStartTime);
            const targetIndex = raw.length - 1;
            return { index: targetIndex, rawData: raw, dataIndexToTime: times, changed: true };
        }

        // 有餘數 rem > EPS_TIME，將 appendedStartTime 起的這格 baseStep 再細分
        const tailSlotIndex = raw.length;
        const plan = resolveSplitPlan(tailBpm, tailSplit, prefDiv, baseStep, rem);
        if (plan.mode === 'div') {
            const { subDiv, k1, totalSteps, stepDur } = plan;
            const segs = new Array(totalSteps).fill('');
            segs[0] = (tailSplit !== subDiv || lastState.exitOverrideDur !== null) ? `{${subDiv}}` : '';
            for (let s = 0; s < totalSteps; s++) {
                raw.push(segs[s]);
                times.push(appendedStartTime + s * stepDur);
            }
            raw.push('');
            times.push(appendedStartTime + baseStep);
            return { index: tailSlotIndex + k1, rawData: raw, dataIndexToTime: times, changed: true };
        } else {
            raw.push(`{#${plan.dur1}}`);
            times.push(appendedStartTime);
            raw.push(`{#${plan.dur2}}`);
            times.push(targetTime);
            raw.push('');
            times.push(appendedStartTime + baseStep);
            return { index: tailSlotIndex + 1, rawData: raw, dataIndexToTime: times, changed: true };
        }
    } else {
        // raw[lastIdx] 含有內容，下一個新逗號從 tailEndTime 開始
        const stepsAfterFirst = Math.max(0, fullSteps - 1);
        for (let k = 0; k < stepsAfterFirst; k++) {
            raw.push('');
            times.push(tailEndTime + k * baseStep);
        }
        cursorTime = tailEndTime + stepsAfterFirst * baseStep;

        if (rem <= EPS_TIME) {
            raw.push('');
            times.push(appendedStartTime);
            return { index: raw.length - 1, rawData: raw, dataIndexToTime: times, changed: true };
        }

        const tailSlotIndex = raw.length;
        const plan = resolveSplitPlan(tailBpm, tailSplit, prefDiv, baseStep, rem);
        if (plan.mode === 'div') {
            const { subDiv, k1, totalSteps, stepDur } = plan;
            const segs = new Array(totalSteps).fill('');
            segs[0] = (tailSplit !== subDiv || lastState.exitOverrideDur !== null) ? `{${subDiv}}` : '';
            for (let s = 0; s < totalSteps; s++) {
                raw.push(segs[s]);
                times.push(appendedStartTime + s * stepDur);
            }
            return { index: tailSlotIndex + k1, rawData: raw, dataIndexToTime: times, changed: true };
        } else {
            raw.push(`{#${plan.dur1}}`);
            times.push(appendedStartTime);
            raw.push(`{#${plan.dur2}}`);
            times.push(targetTime);
            return { index: tailSlotIndex + 1, rawData: raw, dataIndexToTime: times, changed: true };
        }
    }
}

/**
 * 檢查一個逗號槽位是否可安全當作純空白休止槽移除合併
 */
function isCollapsibleBlankComma(seg) {
    return typeof seg === 'string' && seg.trim() === '' && !seg.includes('\n') && !seg.includes('\r');
}

/**
 * 檢查單個區段 [start .. end) 是否可依倍率 m 摺疊為較粗的切分
 */
function canCoarsenSlice(raw, start, end, m) {
    if (m < 2 || (end - start) <= 0 || ((end - start) % m) !== 0) return false;
    for (let g = start; g < end; g += m) {
        for (let k = 1; k < m; k++) {
            if (!isCollapsibleBlankComma(raw[g + k])) return false;
        }
    }
    return true;
}

/**
 * 清理並自動簡化冗餘或可向上合併的 `{div}` 標籤（例如 `{8}1,8,{8}2,7,` -> `{8}1,8,2,7,`，
 * 以及刪除細分音符後 `{8}1,,{4}2,` -> `{4}1,2,`）。
 * 會同時維護 `rawData` 與 `dataIndexToTime` 同步。
 */
export function cleanupSimaiDivisions(rawData, dataIndexToTime = null, defaultBpm = 120) {
    let raw = Array.isArray(rawData) ? [...rawData] : [];
    let times = Array.isArray(dataIndexToTime) ? [...dataIndexToTime] : null;
    if (raw.length === 0) return { rawData: raw, dataIndexToTime: times };

    for (let iter = 0; iter < 5; iter++) {
        let changed = false;

        // Pass A: 移除連續重複的 {div} 標籤（保留帶有 (bpm) 段落上的顯式標籤與開頭首標籤）
        let curDiv = null;
        let inOverride = false;
        for (let i = 0; i < raw.length; i++) {
            const parsed = parseCommaTags(raw[i]);
            const hasBpm = parsed.bpmTags.length > 0;
            const lastSplit = parsed.lastSplit;

            if (lastSplit) {
                if (lastSplit.isOverride) {
                    curDiv = null;
                    inOverride = true;
                } else {
                    if (!hasBpm && !inOverride && curDiv !== null && curDiv === lastSplit.value) {
                        raw[i] = replaceSegmentSplitTag(raw[i], null);
                        changed = true;
                    }
                    curDiv = lastSplit.value;
                    inOverride = false;
                }
            }
        }

        // Pass B: 將空白群組向上合併成較粗的切分 (例如 {8}1,,{4}2, -> {4}1,2,)
        const hasEofSentinel = (raw.length >= 2 && raw[raw.length - 1].trim() === '' && !raw[raw.length - 1].includes('\n'));
        const effectiveEnd = hasEofSentinel ? (raw.length - 1) : raw.length;
        const states = scanCommaStates(raw, times || [], defaultBpm);

        // 尋找同一固定數值切分、無中途 BPM/Split 變更之連續區段 [runStart .. runEnd)
        let i = 0;
        let collapsedThisPass = false;
        while (i < effectiveEnd && !collapsedThisPass) {
            const st = states[i];
            if (st.exitOverrideDur !== null || !st.exitSplit || st.exitSplit <= 1) {
                i++;
                continue;
            }

            const D = st.exitSplit;
            let runEnd = i + 1;
            while (runEnd < effectiveEnd) {
                const nextSt = states[runEnd];
                if (nextSt.hasBpmTag || nextSt.hasSplitTag || nextSt.exitOverrideDur !== null) break;
                runEnd++;
            }

            const runLen = runEnd - i;
            if (runLen >= 2) {
                const prevDiv = (i > 0 && states[i - 1].exitOverrideDur === null) ? states[i - 1].exitSplit : null;
                let nextDiv = null;
                if (runEnd < effectiveEnd && states[runEnd].hasSplitTag && !states[runEnd].hasBpmTag) {
                    const ns = states[runEnd].explicitSplit;
                    if (ns && !ns.isOverride) nextDiv = ns.value;
                }

                // 優先與鄰近現有分拍對齊的候選除數，避免產生多餘切換標籤
                const candidates = [];
                if (nextDiv && D % nextDiv === 0 && D / nextDiv >= 2) candidates.push(nextDiv);
                if (prevDiv && D % prevDiv === 0 && D / prevDiv >= 2 && !candidates.includes(prevDiv)) candidates.push(prevDiv);
                for (const c of COARSEN_CANDIDATES) {
                    if (D % c === 0 && D / c >= 2 && !candidates.includes(c)) candidates.push(c);
                }

                // 1. 嘗試整段向上合併
                for (const C of candidates) {
                    const m = D / C;
                    if (canCoarsenSlice(raw, i, runEnd, m)) {
                        const newSegs = [];
                        const newTimesSlice = times ? [] : null;
                        for (let g = i; g < runEnd; g += m) {
                            let segText = raw[g];
                            if (g === i) {
                                const needTag = (prevDiv !== C || states[i].hasBpmTag || (i === 0 && states[i].hasSplitTag));
                                segText = replaceSegmentSplitTag(segText, needTag ? String(C) : null);
                            }
                            newSegs.push(segText);
                            if (newTimesSlice && times[g] !== undefined) newTimesSlice.push(times[g]);
                        }
                        if (runEnd < effectiveEnd && !states[runEnd].hasSplitTag) {
                            raw[runEnd] = replaceSegmentSplitTag(raw[runEnd], String(D));
                        }
                        raw.splice(i, runLen, ...newSegs);
                        if (times) times.splice(i, runLen, ...newTimesSlice);
                        changed = true;
                        collapsedThisPass = true;
                        break;
                    }
                }
                if (collapsedThisPass) break;

                // 2. 嘗試將貼齊後鄰 {nextDiv} 的尾段向上合併（零額外標籤）
                if (nextDiv && D % nextDiv === 0 && D / nextDiv >= 2) {
                    const m = D / nextDiv;
                    let k = 0;
                    while ((k + 1) * m < runLen && canCoarsenSlice(raw, runEnd - (k + 1) * m, runEnd, m)) {
                        k++;
                    }
                    if (k > 0) {
                        const sliceStart = runEnd - k * m;
                        const newSegs = [];
                        const newTimesSlice = times ? [] : null;
                        for (let g = sliceStart; g < runEnd; g += m) {
                            let segText = raw[g];
                            if (g === sliceStart) {
                                segText = replaceSegmentSplitTag(segText, String(nextDiv));
                            }
                            newSegs.push(segText);
                            if (newTimesSlice && times[g] !== undefined) newTimesSlice.push(times[g]);
                        }
                        raw.splice(sliceStart, k * m, ...newSegs);
                        if (times) times.splice(sliceStart, k * m, ...newTimesSlice);
                        changed = true;
                        collapsedThisPass = true;
                        break;
                    }
                }

                // 3. 嘗試將貼齊前鄰 {prevDiv} 的頭段向上合併（零額外標籤）
                if (prevDiv && D % prevDiv === 0 && D / prevDiv >= 2) {
                    const m = D / prevDiv;
                    let k = 0;
                    while ((k + 1) * m < runLen && canCoarsenSlice(raw, i, i + (k + 1) * m, m)) {
                        k++;
                    }
                    if (k > 0) {
                        const sliceEnd = i + k * m;
                        const newSegs = [];
                        const newTimesSlice = times ? [] : null;
                        for (let g = i; g < sliceEnd; g += m) {
                            let segText = raw[g];
                            if (g === i) {
                                segText = replaceSegmentSplitTag(segText, states[i].hasBpmTag ? String(prevDiv) : null);
                            }
                            newSegs.push(segText);
                            if (newTimesSlice && times[g] !== undefined) newTimesSlice.push(times[g]);
                        }
                        // 剩餘後半段恢復原本的 {D}
                        raw[sliceEnd] = replaceSegmentSplitTag(raw[sliceEnd], String(D));
                        raw.splice(i, k * m, ...newSegs);
                        if (times) times.splice(i, k * m, ...newTimesSlice);
                        changed = true;
                        collapsedThisPass = true;
                        break;
                    }
                }
            }

            i = runEnd;
        }

        if (!changed) break;
    }

    return { rawData: raw, dataIndexToTime: times };
}
