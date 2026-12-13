/**
 * subdivision.js
 *
 * simai 譜面切分細分與轉換核心模組
 * 支援任意切分轉換 (Convert Division)、群組對齊、註解保護與安全雙打合併
 */

/**
 * 將數字格式化為簡潔的切分或秒數字串，整數直接取整，小數最多保留四位
 * @param {number} val
 * @returns {string}
 */
function formatDivisionNumber(val) {
    const rounded = Math.round(val);
    if (Math.abs(val - rounded) < 1e-6) {
        return String(rounded);
    }
    return String(Number(val.toFixed(4)));
}

/**
 * 移除 simai 字串中的單行與區塊註解
 * @param {string} str
 * @returns {string}
 */
function stripComments(str) {
    if (!str) return '';
    let out = '';
    let i = 0;
    const len = str.length;

    while (i < len) {
        if (str[i] === '|' && str[i + 1] === '|') {
            const end = str.indexOf('\n', i + 2);
            if (end === -1) break;
            out += '\n';
            i = end + 1;
            continue;
        }
        if ((str[i] === '/' && str[i + 1] === '*') || (str[i] === '|' && str[i + 1] === '*')) {
            const closeMarker = str[i] === '/' ? '*/' : '*|';
            const end = str.indexOf(closeMarker, i + 2);
            if (end === -1) break;
            i = end + 2;
            continue;
        }
        out += str[i];
        i++;
    }
    return out;
}

/**
 * 掃描註解與括號以外的語法層大括號 {...}
 * @param {string} text
 * @param {(content: string, startIdx: number, endIdx: number) => void} onBrace
 */
function scanOutsideComments(text, onBrace) {
    if (!text) return;
    let i = 0;
    const len = text.length;

    while (i < len) {
        if (text[i] === '|' && text[i + 1] === '|') {
            const end = text.indexOf('\n', i + 2);
            i = end === -1 ? len : end + 1;
            continue;
        }
        if ((text[i] === '/' && text[i + 1] === '*') || (text[i] === '|' && text[i + 1] === '*')) {
            const closeMarker = text[i] === '/' ? '*/' : '*|';
            const end = text.indexOf(closeMarker, i + 2);
            i = end === -1 ? len : end + 2;
            continue;
        }
        if (text[i] === '[') {
            const end = text.indexOf(']', i + 1);
            i = end === -1 ? len : end + 1;
            continue;
        }
        if (text[i] === '<') {
            const end = text.indexOf('>', i + 1);
            i = end === -1 ? len : end + 1;
            continue;
        }
        if (text[i] === '(') {
            const end = text.indexOf(')', i + 1);
            i = end === -1 ? len : end + 1;
            continue;
        }
        if (text[i] === '{') {
            const end = text.indexOf('}', i + 1);
            if (end === -1) {
                i = len;
                continue;
            }
            const content = text.slice(i + 1, end);
            onBrace(content, i, end + 1);
            i = end + 1;
            continue;
        }
        i++;
    }
}

/**
 * 替換註解與括號以外的 {D} 與 {#sec} 標籤
 * @param {string} raw
 * @param {(d: number) => number} transformDiv
 * @param {(sec: number) => number} [transformSec]
 * @returns {{ text: string, hasDivisionTag: boolean, lastDiv: number | null }}
 */
function replaceDivisionsOutsideComments(raw, transformDiv, transformSec) {
    if (!raw) return { text: '', hasDivisionTag: false, lastDiv: null };

    let out = '';
    let lastPos = 0;
    let hasDivisionTag = false;
    let lastDiv = null;

    scanOutsideComments(raw, (content, startIdx, endIdx) => {
        const divMatch = content.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
        if (divMatch) {
            const d = parseFloat(divMatch[1]);
            if (!isNaN(d) && d > 0) {
                hasDivisionTag = true;
                lastDiv = d;
                out += raw.slice(lastPos, startIdx) + `{${formatDivisionNumber(transformDiv(d))}}`;
                lastPos = endIdx;
            }
            return;
        }

        const secMatch = content.match(/^\s*#\s*(\d+(?:\.\d+)?)\s*$/);
        if (secMatch && typeof transformSec === 'function') {
            const sec = parseFloat(secMatch[1]);
            if (!isNaN(sec) && sec > 0) {
                hasDivisionTag = true;
                out += raw.slice(lastPos, startIdx) + `{#${formatDivisionNumber(transformSec(sec))}}`;
                lastPos = endIdx;
            }
        }
    });

    out += raw.slice(lastPos);
    return { text: out, hasDivisionTag, lastDiv };
}

/**
 * 檢查拍點是否包含註解外的切分標籤 {D} 或 {#sec}
 * @param {string} raw
 * @returns {boolean}
 */
function hasDivisionTagOutsideComments(raw) {
    let found = false;
    scanOutsideComments(raw, (content) => {
        if (found) return;
        if (/^\s*(?:#\s*)?\d+(?:\.\d+)?\s*$/.test(content)) {
            const num = parseFloat(content.replace('#', '').trim());
            if (!isNaN(num) && num > 0) found = true;
        }
    });
    return found;
}

/**
 * 檢查拍點開頭（略過空白、註解與其他控制標籤）是否已有切分標籤
 * @param {string} raw
 * @returns {boolean}
 */
function hasLeadingDivisionTag(raw) {
    if (!raw) return false;
    let i = 0;
    const len = raw.length;

    while (i < len) {
        if (/\s/.test(raw[i])) {
            i++;
            continue;
        }
        if (raw[i] === '|' && raw[i + 1] === '|') {
            const end = raw.indexOf('\n', i + 2);
            i = end === -1 ? len : end + 1;
            continue;
        }
        if ((raw[i] === '/' && raw[i + 1] === '*') || (raw[i] === '|' && raw[i + 1] === '*')) {
            const closeMarker = raw[i] === '/' ? '*/' : '*|';
            const end = raw.indexOf(closeMarker, i + 2);
            i = end === -1 ? len : end + 2;
            continue;
        }
        if (raw[i] === '(' || raw[i] === '<') {
            const closeChar = raw[i] === '(' ? ')' : '>';
            const end = raw.indexOf(closeChar, i + 1);
            i = end === -1 ? len : end + 1;
            continue;
        }
        if (raw[i] === '{') {
            const end = raw.indexOf('}', i + 1);
            if (end === -1) return false;
            const content = raw.slice(i + 1, end);
            if (/^\s*(?:#\s*)?\d+(?:\.\d+)?\s*$/.test(content)) {
                return true;
            }
            i = end + 1;
            continue;
        }
        break;
    }

    return false;
}

/**
 * 檢查結尾未帶逗號的 trailing 是否含有實質音符
 * @param {string} trailing
 * @returns {boolean}
 */
function hasSubstantialTrailingNotes(trailing) {
    if (!trailing) return false;
    const noComments = stripComments(trailing);
    let cleaned = '';
    let i = 0;
    const len = noComments.length;

    while (i < len) {
        const ch = noComments[i];
        if (ch === '{' || ch === '(' || ch === '<') {
            const closeChar = ch === '{' ? '}' : ch === '(' ? ')' : '>';
            const end = noComments.indexOf(closeChar, i + 1);
            i = end === -1 ? len : end + 1;
            continue;
        }
        cleaned += ch;
        i++;
    }

    cleaned = cleaned.trim();
    if (!cleaned || cleaned === 'E') return false;
    return true;
}

/**
 * 將單拍文字拆分為前綴標籤與註解、主體音符、尾端空白與註解
 * @param {string} raw
 * @returns {{ prefix: string, body: string, suffix: string, hasControlTagsInPrefix: boolean }}
 */
function splitStepSegments(raw) {
    if (!raw) {
        return { prefix: '', body: '', suffix: '', hasControlTagsInPrefix: false };
    }

    const len = raw.length;
    let i = 0;
    let hasControlTagsInPrefix = false;

    // 掃描開頭空白、註解與 {...} / (...) / <...> 控制標籤
    while (i < len) {
        if (/\s/.test(raw[i])) {
            i++;
            continue;
        }
        if (raw[i] === '|' && raw[i + 1] === '|') {
            const end = raw.indexOf('\n', i + 2);
            i = end === -1 ? len : end + 1;
            continue;
        }
        if ((raw[i] === '/' && raw[i + 1] === '*') || (raw[i] === '|' && raw[i + 1] === '*')) {
            const closeMarker = raw[i] === '/' ? '*/' : '*|';
            const end = raw.indexOf(closeMarker, i + 2);
            i = end === -1 ? len : end + 2;
            continue;
        }
        if (raw[i] === '{' || raw[i] === '(' || raw[i] === '<') {
            const closeChar = raw[i] === '{' ? '}' : raw[i] === '(' ? ')' : '>';
            const end = raw.indexOf(closeChar, i + 1);
            if (raw[i] === '(' || raw[i] === '<') {
                hasControlTagsInPrefix = true;
            }
            i = end === -1 ? len : end + 1;
            continue;
        }
        break;
    }

    const prefixEnd = i;
    let lastContentEnd = prefixEnd;

    // 向後掃描實質音符範圍，將尾端空白與註解留在 suffix
    while (i < len) {
        if (/\s/.test(raw[i])) {
            i++;
            continue;
        }
        if (raw[i] === '|' && raw[i + 1] === '|') {
            const end = raw.indexOf('\n', i + 2);
            i = end === -1 ? len : end + 1;
            continue;
        }
        if ((raw[i] === '/' && raw[i + 1] === '*') || (raw[i] === '|' && raw[i + 1] === '*')) {
            const closeMarker = raw[i] === '/' ? '*/' : '*|';
            const end = raw.indexOf(closeMarker, i + 2);
            i = end === -1 ? len : end + 2;
            continue;
        }
        if (raw[i] === '[' || raw[i] === '<' || raw[i] === '(' || raw[i] === '{') {
            const closeChar = raw[i] === '[' ? ']' : raw[i] === '<' ? '>' : raw[i] === '(' ? ')' : '}';
            const end = raw.indexOf(closeChar, i + 1);
            i = end === -1 ? len : end + 1;
            lastContentEnd = i;
            continue;
        }
        i++;
        lastContentEnd = i;
    }

    return {
        prefix: raw.slice(0, prefixEnd),
        body: raw.slice(prefixEnd, lastContentEnd),
        suffix: raw.slice(lastContentEnd),
        hasControlTagsInPrefix
    };
}

/**
 * 合併去重警告陣列
 * @param {...Array} warningLists
 * @returns {Array<{ type: string }>}
 */
function mergeWarnings(...warningLists) {
    const seen = new Set();
    const merged = [];
    for (const list of warningLists) {
        if (!Array.isArray(list)) continue;
        for (const w of list) {
            if (!w || !w.type) continue;
            if (!seen.has(w.type)) {
                seen.add(w.type);
                merged.push(w);
            }
        }
    }
    return merged;
}

/**
 * 計算兩正整數的最大公因數（迭代版）
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
function gcd(a, b) {
    let x = Math.abs(a);
    let y = Math.abs(b);
    while (y !== 0) {
        const t = x % y;
        x = y;
        y = t;
    }
    return x || 1;
}

/**
 * 追蹤片段中最後一個生效的切分 {D}
 * @param {string} text
 * @param {number} initialDiv
 * @returns {number}
 */
function trackEndingDivision(text, initialDiv = 4) {
    let current = initialDiv;
    scanOutsideComments(text, (content) => {
        const divMatch = content.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
        if (divMatch) {
            const val = parseFloat(divMatch[1]);
            if (!isNaN(val) && val > 0) {
                current = val;
            }
        }
    });
    return current;
}

/**
 * 將 simai 文本解析為拍點步驟 (steps) 與結尾內容 (trailing)
 * 完整保護 || 註解、/* 區塊註解、[..] 括號與 <..> 屬性標籤內的逗號
 * @param {string} text
 * @returns {{ steps: Array<{ raw: string, comma: string, trailingSpace: string }>, trailing: string }}
 */
export function parseSimaiSteps(text) {
    if (!text || typeof text !== 'string') {
        return { steps: [], trailing: '' };
    }

    const steps = [];
    let current = '';
    let i = 0;
    const len = text.length;

    while (i < len) {
        // 1. 單行註解: || ...
        if (text[i] === '|' && text[i + 1] === '|') {
            let commentEnd = text.indexOf('\n', i + 2);
            if (commentEnd === -1) commentEnd = len;
            current += text.slice(i, commentEnd);
            i = commentEnd;
            continue;
        }

        // 2. 區塊註解: /* ... */ 或 |* ... *|
        if ((text[i] === '/' && text[i + 1] === '*') || (text[i] === '|' && text[i + 1] === '*')) {
            const closeMarker = text[i] === '/' ? '*/' : '*|';
            let commentEnd = text.indexOf(closeMarker, i + 2);
            if (commentEnd === -1) {
                current += text.slice(i);
                i = len;
            } else {
                current += text.slice(i, commentEnd + 2);
                i = commentEnd + 2;
            }
            continue;
        }

        // 3. 中括號: [...] (包含 Hold/Slide 時值參數)
        if (text[i] === '[') {
            let bracketEnd = text.indexOf(']', i + 1);
            if (bracketEnd === -1) bracketEnd = len;
            else bracketEnd += 1;
            current += text.slice(i, bracketEnd);
            i = bracketEnd;
            continue;
        }

        // 4. 尖括號: <...> (包含屬性標籤如 <SIZE*(1,2)>)
        if (text[i] === '<') {
            let angleEnd = text.indexOf('>', i + 1);
            if (angleEnd === -1) angleEnd = len;
            else angleEnd += 1;
            current += text.slice(i, angleEnd);
            i = angleEnd;
            continue;
        }

        // 5. 圓括號: (...) (包含 BPM 如 (140))
        if (text[i] === '(') {
            let parenEnd = text.indexOf(')', i + 1);
            if (parenEnd === -1) parenEnd = len;
            else parenEnd += 1;
            current += text.slice(i, parenEnd);
            i = parenEnd;
            continue;
        }

        // 6. 大括號: {...} (包含切分標籤如 {4})
        if (text[i] === '{') {
            let braceEnd = text.indexOf('}', i + 1);
            if (braceEnd === -1) braceEnd = len;
            else braceEnd += 1;
            current += text.slice(i, braceEnd);
            i = braceEnd;
            continue;
        }

        // 7. 拍點逗號: ,
        if (text[i] === ',') {
            let nextI = i + 1;
            let trailing = '';
            while (nextI < len && (text[nextI] === ' ' || text[nextI] === '\t' || text[nextI] === '\r' || text[nextI] === '\n')) {
                trailing += text[nextI];
                if (text[nextI] === '\n') {
                    nextI++;
                    break;
                }
                nextI++;
            }

            steps.push({
                raw: current,
                comma: ',',
                trailingSpace: trailing
            });
            current = '';
            i = nextI;
            continue;
        }

        current += text[i];
        i++;
    }

    return {
        steps,
        trailing: current
    };
}

/**
 * 偵測光標或選取範圍前最後一個生效的切分 {D}（略過註解與括號）
 * @param {string} fullText 完整譜面文字
 * @param {number} startIndex 選取開始位置
 * @returns {number} 偵測到的切分 (預設為 4)
 */
export function detectDivisionBefore(fullText, startIndex) {
    if (!fullText || startIndex <= 0) return 4;
    const prefix = fullText.slice(0, startIndex);
    let lastDiv = 4;
    scanOutsideComments(prefix, (content) => {
        const match = content.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
        if (match) {
            const val = parseFloat(match[1]);
            if (!isNaN(val) && val > 0) {
                lastDiv = val;
            }
        }
    });
    return lastDiv;
}

/**
 * 偵測文字片段中包含的所有有效切分標籤數值（略過註解與括號）
 * @param {string} text
 * @returns {number[]}
 */
export function detectDivisionsInText(text) {
    if (!text) return [];
    const divs = [];
    scanOutsideComments(text, (content) => {
        const match = content.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
        if (match) {
            const val = parseFloat(match[1]);
            if (!isNaN(val) && val > 0) {
                divs.push(val);
            }
        }
    });
    return divs;
}

/**
 * 倍化細分 (Subdivide)
 * 將每個拍點細分為 multiplier 個拍點 (在拍點後插入 multiplier - 1 個空白逗號)
 *
 * @param {string} text 欲轉換的譜面文字
 * @param {number} multiplier 倍數 (必須 >= 2)
 * @param {Object} [options]
 * @param {number} [options.activeDivision=4] 當前生效之切分數
 * @param {number} [options.restoreDivision] 結尾欲還原之原切分數（預設自動追蹤結尾切分）
 * @param {boolean} [options.insertHeader=false] 若開頭無切分標籤是否補上新切分標籤
 * @param {boolean} [options.restoreHeader=false] 結尾是否還原原切分標籤
 * @returns {{ result: string, changed: boolean, originalSteps: number, newSteps: number, conflicts: Array, warnings: Array }}
 */
export function subdivideSimaiText(text, multiplier = 2, options = {}) {
    multiplier = Math.max(1, Math.round(multiplier));
    if (!text || multiplier <= 1) {
        return { result: text, changed: false, originalSteps: 0, newSteps: 0, conflicts: [], warnings: [] };
    }

    const {
        activeDivision = 4,
        restoreDivision,
        insertHeader = false,
        restoreHeader = false,
    } = options;

    const { steps, trailing } = parseSimaiSteps(text);
    if (steps.length === 0) {
        return { result: text, changed: false, originalSteps: 0, newSteps: 0, conflicts: [], warnings: [] };
    }

    const warnings = [];
    if (hasSubstantialTrailingNotes(trailing)) {
        warnings.push({ type: 'trailingNotes' });
    }

    const hasExplicitHeaderAtStart = hasLeadingDivisionTag(steps[0].raw);
    let endingOriginalDivision = activeDivision;

    const newSteps = [];
    for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        const replaced = replaceDivisionsOutsideComments(
            step.raw,
            (d) => d * multiplier,
            (sec) => sec / multiplier
        );
        if (replaced.lastDiv !== null) {
            endingOriginalDivision = replaced.lastDiv;
        }

        const extraCommas = ','.repeat(multiplier - 1);
        newSteps.push(`${replaced.text},${extraCommas}${step.trailingSpace}`);
    }

    endingOriginalDivision = trackEndingDivision(trailing, endingOriginalDivision);

    let result = newSteps.join('');

    if (!hasExplicitHeaderAtStart && insertHeader) {
        const targetDiv = formatDivisionNumber(activeDivision * multiplier);
        result = `{${targetDiv}}` + result;
    }

    if (restoreHeader) {
        const targetRestoreDiv = restoreDivision !== undefined ? restoreDivision : endingOriginalDivision;
        const endsWithDiv = hasDivisionTagOutsideComments(trailing)
            || /\{\s*(?:#\s*)?\d+(?:\.\d+)?\s*\}\s*$/.test(stripComments(result));
        if (!endsWithDiv) {
            result = result + trailing + `{${formatDivisionNumber(targetRestoreDiv)}}`;
            return {
                result,
                changed: true,
                originalSteps: steps.length,
                newSteps: steps.length * multiplier,
                conflicts: [],
                warnings
            };
        }
    }

    result += trailing;

    return {
        result,
        changed: true,
        originalSteps: steps.length,
        newSteps: steps.length * multiplier,
        conflicts: [],
        warnings
    };
}

/**
 * 壓縮合併 (Compress)
 * 將連續 divisor 個拍點合併為 1 個拍點 (遇到新切分標籤自動對齊群組邊界)
 *
 * @param {string} text 欲轉換的譜面文字
 * @param {number} divisor 除數 (必須 >= 2)
 * @param {Object} [options]
 * @param {number} [options.activeDivision=8] 當前生效之切分數
 * @param {number} [options.restoreDivision] 結尾欲還原之原切分數（預設自動追蹤結尾切分）
 * @param {boolean} [options.insertHeader=false] 若開頭無切分標籤是否補上新切分標籤
 * @param {boolean} [options.restoreHeader=false] 結尾是否還原原切分標籤
 * @param {boolean} [options.mergeConflictNotes=false] 若非空拍點合併時是否以 '/' 結合
 * @returns {{ result: string, changed: boolean, originalSteps: number, newSteps: number, conflicts: Array, warnings: Array }}
 */
export function compressSimaiText(text, divisor = 2, options = {}) {
    divisor = Math.max(1, Math.round(divisor));
    if (!text || divisor <= 1) {
        return { result: text, changed: false, originalSteps: 0, newSteps: 0, conflicts: [], warnings: [] };
    }

    const {
        activeDivision = 8,
        restoreDivision,
        insertHeader = false,
        restoreHeader = false,
        mergeConflictNotes = false,
    } = options;

    const { steps, trailing } = parseSimaiSteps(text);
    if (steps.length === 0) {
        return { result: text, changed: false, originalSteps: 0, newSteps: 0, conflicts: [], warnings: [] };
    }

    const warnings = [];
    if (hasSubstantialTrailingNotes(trailing)) {
        warnings.push({ type: 'trailingNotes' });
    }

    const hasExplicitHeaderAtStart = hasLeadingDivisionTag(steps[0].raw);
    let endingOriginalDivision = activeDivision;

    // 依切分標籤邊界分段並切出每組最多 divisor 拍
    const groups = [];
    let currentGroup = [];
    for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        const hasDivTag = hasDivisionTagOutsideComments(step.raw);
        if (hasDivTag && currentGroup.length > 0) {
            groups.push(currentGroup);
            currentGroup = [];
        }
        currentGroup.push({ step, index: i });
        if (currentGroup.length === divisor) {
            groups.push(currentGroup);
            currentGroup = [];
        }
    }
    if (currentGroup.length > 0) {
        groups.push(currentGroup);
    }

    const newSteps = [];
    const conflicts = [];
    let hasImpreciseDivision = false;
    let hasIncompleteGroup = false;
    let hasControlConflict = false;

    for (const group of groups) {
        if (group.length < divisor) {
            hasIncompleteGroup = true;
        }

        // 追蹤此群組內的原切分演變
        for (const item of group) {
            endingOriginalDivision = trackEndingDivision(item.step.raw, endingOriginalDivision);
        }

        const primary = group[0].step;
        const replaced = replaceDivisionsOutsideComments(
            primary.raw,
            (d) => {
                const nextD = d / divisor;
                if (Math.abs(nextD - Math.round(nextD)) > 1e-6) {
                    hasImpreciseDivision = true;
                }
                return nextD;
            },
            (sec) => sec * divisor
        );
        const primaryRaw = replaced.text;

        const mergedNotes = [];
        for (let j = 1; j < group.length; j++) {
            const subItem = group[j];
            const segments = splitStepSegments(subItem.step.raw);
            if (segments.hasControlTagsInPrefix) {
                hasControlConflict = true;
            }
            const cleanBody = segments.body.trim();
            if (cleanBody.length > 0) {
                conflicts.push({
                    stepIndex: subItem.index,
                    content: cleanBody
                });
                mergedNotes.push(cleanBody);
            }
        }

        let finalRaw = primaryRaw;
        if (mergeConflictNotes && mergedNotes.length > 0) {
            const primarySeg = splitStepSegments(primaryRaw);
            const cleanPrimaryBody = primarySeg.body.trim();
            if (cleanPrimaryBody.length === 0) {
                finalRaw = `${primarySeg.prefix}${mergedNotes.join('/')}${primarySeg.suffix}`;
            } else {
                finalRaw = `${primarySeg.prefix}${primarySeg.body}/${mergedNotes.join('/')}${primarySeg.suffix}`;
            }
        }

        const lastStepInGroup = group[group.length - 1].step;
        newSteps.push(`${finalRaw},${lastStepInGroup.trailingSpace}`);
    }

    endingOriginalDivision = trackEndingDivision(trailing, endingOriginalDivision);

    if (hasImpreciseDivision) {
        warnings.push({ type: 'impreciseDivision' });
    }
    if (hasIncompleteGroup) {
        warnings.push({ type: 'incompleteGroup' });
    }
    if (hasControlConflict) {
        warnings.push({ type: 'controlConflict' });
    }

    let result = newSteps.join('');

    if (!hasExplicitHeaderAtStart && insertHeader) {
        const nextDiv = activeDivision / divisor;
        if (Math.abs(nextDiv - Math.round(nextDiv)) > 1e-6) {
            if (!warnings.some(w => w.type === 'impreciseDivision')) {
                warnings.push({ type: 'impreciseDivision' });
            }
        }
        result = `{${formatDivisionNumber(nextDiv)}}` + result;
    }

    if (restoreHeader) {
        const targetRestoreDiv = restoreDivision !== undefined ? restoreDivision : endingOriginalDivision;
        const endsWithDiv = hasDivisionTagOutsideComments(trailing)
            || /\{\s*(?:#\s*)?\d+(?:\.\d+)?\s*\}\s*$/.test(stripComments(result));
        if (!endsWithDiv) {
            result = result + trailing + `{${formatDivisionNumber(targetRestoreDiv)}}`;
            return {
                result,
                changed: true,
                originalSteps: steps.length,
                newSteps: newSteps.length,
                conflicts,
                warnings
            };
        }
    }

    result += trailing;

    return {
        result,
        changed: true,
        originalSteps: steps.length,
        newSteps: newSteps.length,
        conflicts,
        warnings
    };
}

/**
 * 任意切分指定轉換 (Convert from Division A to Division B)
 *
 * @param {string} text
 * @param {number} fromDiv 來源切分 (如 4)
 * @param {number} toDiv 目標切分 (如 8, 12, 16)
 * @param {Object} [options]
 * @returns {{ result: string, changed: boolean, originalSteps: number, newSteps: number, conflicts: Array, warnings: Array }}
 */
export function convertSimaiDivision(text, fromDiv, toDiv, options = {}) {
    fromDiv = parseFloat(fromDiv);
    toDiv = parseFloat(toDiv);

    const { steps } = parseSimaiSteps(text);
    const stepCount = steps.length;

    if (!Number.isFinite(fromDiv) || !Number.isFinite(toDiv) || fromDiv <= 0 || toDiv <= 0) {
        return { result: text, changed: false, originalSteps: stepCount, newSteps: stepCount, conflicts: [], warnings: [] };
    }

    if (Math.abs(fromDiv - toDiv) < 1e-6 || stepCount === 0) {
        return { result: text, changed: false, originalSteps: stepCount, newSteps: stepCount, conflicts: [], warnings: [] };
    }

    const ratio = toDiv / fromDiv;

    // 1. 純整數倍化細分 (例如 4 -> 8, 4 -> 12, 4 -> 16, 8 -> 16)
    if (ratio > 1 && Math.abs(ratio - Math.round(ratio)) < 1e-6) {
        return subdivideSimaiText(text, Math.round(ratio), { ...options, activeDivision: fromDiv });
    }

    // 2. 純整數壓縮 (例如 8 -> 4, 16 -> 8, 12 -> 4, 16 -> 4)
    if (ratio < 1 && Math.abs((1 / ratio) - Math.round(1 / ratio)) < 1e-6) {
        return compressSimaiText(text, Math.round(1 / ratio), { ...options, activeDivision: fromDiv });
    }

    // 3. 跨切分轉換 (例如 8 -> 12, 12 -> 8, 12 -> 16 等)
    // 先等比放大為整數再計算迭代 GCD
    const SCALE = 10000;
    const scaledFrom = Math.round(fromDiv * SCALE);
    const scaledTo = Math.round(toDiv * SCALE);
    const g = gcd(scaledFrom, scaledTo);
    const mul = Math.round(scaledTo / g);
    const div = Math.round(scaledFrom / g);

    // 防止極端互質比例展開過多拍點導致效能問題
    if (mul > 64) {
        return {
            result: text,
            changed: false,
            originalSteps: stepCount,
            newSteps: stepCount,
            conflicts: [],
            warnings: [{ type: 'ratioTooComplex' }]
        };
    }

    const endingOriginalDivision = trackEndingDivision(text, fromDiv);

    const subRes = subdivideSimaiText(text, mul, {
        ...options,
        activeDivision: fromDiv,
        insertHeader: false,
        restoreHeader: false
    });

    const compRes = compressSimaiText(subRes.result, div, {
        ...options,
        activeDivision: fromDiv * mul,
        restoreDivision: endingOriginalDivision
    });

    return {
        result: compRes.result,
        changed: compRes.changed,
        originalSteps: subRes.originalSteps,
        newSteps: compRes.newSteps,
        conflicts: compRes.conflicts,
        warnings: mergeWarnings(subRes.warnings, compRes.warnings)
    };
}

/**
 * 依整數分數倍率 (numerator / denominator) 縮放譜面切分
 *
 * @param {string} text
 * @param {number} numerator 倍率分子 (正整數)
 * @param {number} denominator 倍率分母 (正整數)
 * @param {Object} [options]
 * @returns {{ result: string, changed: boolean, originalSteps: number, newSteps: number, conflicts: Array, warnings: Array }}
 */
export function scaleSimaiDivision(text, numerator, denominator, options = {}) {
    const num = Math.round(parseFloat(numerator));
    const den = Math.round(parseFloat(denominator));
    const { steps } = parseSimaiSteps(text);
    const stepCount = steps.length;

    if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0 || stepCount === 0) {
        return { result: text, changed: false, originalSteps: stepCount, newSteps: stepCount, conflicts: [], warnings: [] };
    }

    const g = gcd(num, den);
    const mul = Math.round(num / g);
    const div = Math.round(den / g);

    if (mul === 1 && div === 1) {
        return { result: text, changed: false, originalSteps: stepCount, newSteps: stepCount, conflicts: [], warnings: [] };
    }

    if (mul > 64) {
        return {
            result: text,
            changed: false,
            originalSteps: stepCount,
            newSteps: stepCount,
            conflicts: [],
            warnings: [{ type: 'ratioTooComplex' }]
        };
    }

    const activeDiv = options.activeDivision || 4;

    if (div === 1) {
        return subdivideSimaiText(text, mul, { ...options, activeDivision: activeDiv });
    }

    if (mul === 1) {
        return compressSimaiText(text, div, { ...options, activeDivision: activeDiv });
    }

    const endingOriginalDivision = trackEndingDivision(text, activeDiv);

    const subRes = subdivideSimaiText(text, mul, {
        ...options,
        activeDivision: activeDiv,
        insertHeader: false,
        restoreHeader: false
    });

    const compRes = compressSimaiText(subRes.result, div, {
        ...options,
        activeDivision: activeDiv * mul,
        restoreDivision: endingOriginalDivision
    });

    return {
        result: compRes.result,
        changed: compRes.changed,
        originalSteps: subRes.originalSteps,
        newSteps: compRes.newSteps,
        conflicts: compRes.conflicts,
        warnings: mergeWarnings(subRes.warnings, compRes.warnings)
    };
}
